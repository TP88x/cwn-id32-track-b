"""Tests for D03 capture.py (timelapse capture, uploader, videos)."""

import csv
import json
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

DASH = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if DASH not in sys.path:
    sys.path.insert(0, DASH)

import capture  # noqa: E402
from sources import LocalSource  # noqa: E402

CAPTURE = os.path.join(DASH, "capture.py")
HAVE_FFMPEG = shutil.which("ffmpeg") is not None


def _jpeg(w=1280, h=720, pad=0):
    """Minimal JPEG-shaped bytes with an SOF0 marker (enough for jpeg_size)."""
    sof = b"\xff\xc0\x00\x11\x08" + h.to_bytes(2, "big") + w.to_bytes(2, "big") + b"\x03" + b"\x00" * 9
    return b"\xff\xd8" + b"\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00" + sof + b"\x00" * pad + b"\xff\xd9"


class FakeClock:
    def __init__(self, t=1000.0):
        self.t = t

    def __call__(self):
        return self.t


def _rows(path):
    with open(path, newline="") as fh:
        return list(csv.DictReader(fh))


# -- helpers -----------------------------------------------------------------

def test_next_index_continues_after_existing(tmp_path):
    d = tmp_path / "frames"
    assert capture.next_index(str(d), "train") == 1  # missing dir
    d.mkdir()
    for n in ("train_0001.jpg", "train_0007.jpg", "eval_0003.jpg", "train_x.jpg", "notes.txt"):
        (d / n).write_bytes(b"x")
    assert capture.next_index(str(d), "train") == 8
    assert capture.next_index(str(d), "eval") == 4
    assert capture.next_index(str(d), "serve") == 1


def test_parse_phases():
    assert capture.parse_phases("train,eval") == ["train", "eval"]
    assert capture.parse_phases(" Train , eval,train") == ["train", "eval"]
    with pytest.raises(Exception):
        capture.parse_phases("")


def test_jpeg_size():
    assert capture.jpeg_size(_jpeg(1280, 720)) == (1280, 720)
    assert capture.jpeg_size(b"not a jpeg") is None


def test_quality_steps_down_by_5_to_40():
    calls = []

    def shoot(q):
        calls.append(q)
        return b"x" * (q * 3000)  # q70 -> 210 KB, q50 -> 150000 B

    data, q = capture.encode_with_limit(shoot, 70, 40, 5, 150 * 1024)
    assert calls == [70, 65, 60, 55, 50]
    assert q == 50 and len(data) <= 150 * 1024

    calls.clear()
    data, q = capture.encode_with_limit(lambda q: calls.append(q) or b"x" * 999999, 70, 40, 5, 150 * 1024)
    assert calls == [70, 65, 60, 55, 50, 45, 40] and q == 40

    calls.clear()
    data, q = capture.encode_with_limit(lambda q: calls.append(q) or b"x" * 1000, 70, 40, 5, 150 * 1024)
    assert calls == [70] and q == 70


# -- scheduler: no drift ------------------------------------------------------

def test_scheduler_targets_do_not_drift():
    clk = FakeClock(5000.0)
    s = capture.Scheduler(20, clock=clk)
    targets = [s.target()]
    for _ in range(200):
        clk.t = s.target() + 3.7  # each tick "works" for 3.7 s after its slot
        targets.append(s.advance())
    assert targets[-1] == 5000.0 + 200 * 20  # exactly t0 + 20k
    assert all(b - a == 20 for a, b in zip(targets, targets[1:]))
    assert s.missed == 0


def test_scheduler_skips_overrun_slots():
    clk = FakeClock(0.0)
    s = capture.Scheduler(20, clock=clk)
    clk.t = 47.0  # tick 0 took 47 s: slots 20 and 40 are gone
    assert s.advance() == 60.0
    assert s.missed == 2


# -- capturer ----------------------------------------------------------------

class ListUploader:
    def __init__(self):
        self.items = []

    def submit(self, name, phase, data, taken, quality):
        self.items.append((name, phase, len(data), taken, quality))


def test_capturer_names_phases_and_restart(tmp_path):
    frames = tmp_path / "frames"
    frames.mkdir()
    (frames / "train_0003.jpg").write_bytes(b"old")
    phases = iter(["setup", "train", "train", None, "eval", "serve", "train"])
    up = ListUploader()
    clk = FakeClock()
    cap = capture.Capturer(lambda q: _jpeg(), lambda: next(phases), str(frames), up, clock=clk)
    names = [cap.tick() for _ in range(7)]
    assert names == [None, "train_0004.jpg", "train_0005.jpg", None, "eval_0001.jpg", None, "train_0006.jpg"]
    assert (frames / "train_0003.jpg").read_bytes() == b"old"  # never overwritten
    assert [i[0] for i in up.items] == ["train_0004.jpg", "train_0005.jpg", "eval_0001.jpg", "train_0006.jpg"]
    assert all(i[4] == 70 for i in up.items)
    assert capture.jpeg_size((frames / "eval_0001.jpg").read_bytes()) == (1280, 720)


# -- uploader ----------------------------------------------------------------

class FlakySource:
    kind = "local"

    def __init__(self, fail_times=0, always_fail=False, delay=0.0):
        self.fail_times = fail_times
        self.always_fail = always_fail
        self.delay = delay
        self.calls = []
        self.files = {}

    def put_file(self, data, remote_path):
        self.calls.append(remote_path)
        if self.delay:
            time.sleep(self.delay)
        if self.always_fail or len(self.calls) <= self.fail_times:
            raise OSError("simulated network error")
        self.files[remote_path] = data


def test_uploader_ok_and_retry(tmp_path):
    src = FlakySource(fail_times=2)
    clog = capture.CaptureLog(str(tmp_path / "log.csv"))
    up = capture.Uploader(src, "/root/evidence/evidence/live/timelapse/frames", clog,
                          deadline=60, backoff=(0.05,)).start()
    now = time.time()
    up.submit("train_0001.jpg", "train", b"abc", now, 70)
    up.submit("train_0002.jpg", "train", b"defg", now, 65)
    assert up.close(wait=True, timeout=10)
    rows = _rows(str(tmp_path / "log.csv"))
    assert sorted(r["name"] for r in rows) == ["train_0001.jpg", "train_0002.jpg"]
    assert all(r["upload_ok"] == "1" and r["late"] == "0" for r in rows)
    assert list(rows[0].keys()) == capture.LOG_FIELDS
    assert set(src.files) == {"/root/evidence/evidence/live/timelapse/frames/train_0001.jpg",
                              "/root/evidence/evidence/live/timelapse/frames/train_0002.jpg"}
    r2 = [r for r in rows if r["name"] == "train_0002.jpg"][0]
    assert r2["bytes"] == "4" and r2["quality"] == "65" and r2["uploaded_utc"].endswith("Z")


def test_uploader_late_when_after_deadline(tmp_path):
    src = FlakySource()
    clog = capture.CaptureLog(str(tmp_path / "log.csv"))
    up = capture.Uploader(src, "/r/frames", clog, deadline=60, backoff=(0.05,)).start()
    up.submit("train_0001.jpg", "train", b"x", time.time() - 61, 70)  # captured 61 s ago
    assert up.close(wait=True, timeout=10)
    (row,) = _rows(str(tmp_path / "log.csv"))
    assert row["upload_ok"] == "1" and row["late"] == "1"


def test_uploader_gives_up_and_logs_failed(tmp_path):
    src = FlakySource(always_fail=True)
    clog = capture.CaptureLog(str(tmp_path / "log.csv"))
    up = capture.Uploader(src, "/r/frames", clog, deadline=0.3, late_retry=0.3, backoff=(0.05,)).start()
    up.submit("eval_0001.jpg", "eval", b"x", time.time(), 70)
    assert up.close(wait=True, timeout=10)
    (row,) = _rows(str(tmp_path / "log.csv"))
    assert row["upload_ok"] == "0" and row["late"] == "1" and row["uploaded_utc"] == ""
    assert len(src.calls) >= 3  # retried within the deadline


def test_slow_upload_does_not_block_capture(tmp_path):
    src = FlakySource(delay=0.5)
    clog = capture.CaptureLog(str(tmp_path / "log.csv"))
    up = capture.Uploader(src, "/r/frames", clog).start()
    cap = capture.Capturer(lambda q: _jpeg(), lambda: "train", str(tmp_path / "f"), up)
    t = time.time()
    for _ in range(4):
        cap.tick()
    assert time.time() - t < 0.4  # 4 uploads x 0.5 s happen in the background
    assert up.close(wait=True, timeout=10)
    assert len(_rows(str(tmp_path / "log.csv"))) == 4


# -- end to end with a real browser --------------------------------------------

def _free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def _have_chromium():
    try:
        from playwright.sync_api import sync_playwright
        with sync_playwright() as p:
            p.chromium.launch(headless=True).close()
        return True
    except Exception:  # noqa: BLE001
        return False


class _StateHandler(BaseHTTPRequestHandler):
    phase = "train"

    def log_message(self, *a):
        pass

    def do_GET(self):  # noqa: N802
        if self.path.startswith("/state.json"):
            body = json.dumps({"phase": _StateHandler.phase}).encode()
            ctype = "application/json"
        else:
            # noisy page so JPEG size is realistic
            cells = "".join("<span style='color:#%06x'>%d loss %.4f </span>" % ((i * 7919) % 0xFFFFFF, i, 1.0 / (i + 1))
                            for i in range(1500))
            body = ("<html><body style='background:#111;color:#eee;margin:0'>%s</body></html>" % cells).encode()
            ctype = "text/html"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


@pytest.mark.skipif(not _have_chromium(), reason="playwright chromium not installed")
def test_capture_cli_end_to_end(tmp_path):
    port = _free_port()
    srv = ThreadingHTTPServer(("127.0.0.1", port), _StateHandler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    hw, ev = tmp_path / "hw", tmp_path / "ev"
    hw.mkdir()
    ev.mkdir()
    frames, logp = tmp_path / "frames", tmp_path / "capture_log.csv"
    frames.mkdir()
    (frames / "train_0002.jpg").write_bytes(b"from an earlier run")
    try:
        r = subprocess.run([sys.executable, CAPTURE, "--source", "local", "--hw-dir", str(hw),
                            "--evidence-dir", str(ev), "--url", "http://127.0.0.1:%d/" % port,
                            "--interval", "2", "--count", "3", "--settle", "0.2",
                            "--frames-dir", str(frames), "--log", str(logp)],
                           capture_output=True, text=True, timeout=120)
    finally:
        srv.shutdown()
    assert r.returncode == 0, r.stderr
    names = ["train_0003.jpg", "train_0004.jpg", "train_0005.jpg"]
    rows = _rows(str(logp))
    assert [x["name"] for x in rows] == names
    remote = ev / "evidence" / "live" / "timelapse" / "frames"
    for n in names:
        data = (frames / n).read_bytes()
        assert capture.jpeg_size(data)[0] == 1280
        assert len(data) <= 150 * 1024
        assert (remote / n).read_bytes() == data
    assert all(x["upload_ok"] == "1" and x["late"] == "0" and int(x["quality"]) <= 70 for x in rows)
    # spacing follows the 2 s schedule
    from datetime import datetime
    ts = [datetime.strptime(x["taken_utc"], "%Y-%m-%dT%H:%M:%S.%fZ").timestamp() for x in rows]
    gaps = [b - a for a, b in zip(ts, ts[1:])]
    assert all(abs(g - 2.0) < 0.6 for g in gaps), gaps
    assert "token" not in r.stderr.lower()


# -- videos --------------------------------------------------------------------

def _make_frames(dirpath, phase, n):
    os.makedirs(dirpath, exist_ok=True)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=1280x720:rate=1",
                    "-frames:v", str(n), "-q:v", "5", "-start_number", "1",
                    os.path.join(dirpath, "%s_%%04d.jpg" % phase)], check=True)


@pytest.mark.skipif(not HAVE_FFMPEG, reason="ffmpeg not installed")
def test_videos_local_builds_train_and_skips_missing(tmp_path):
    hw, ev = tmp_path / "hw", tmp_path / "ev"
    hw.mkdir()
    tl = ev / "evidence" / "live" / "timelapse"
    _make_frames(str(tl / "frames"), "train", 4)
    r = subprocess.run([sys.executable, CAPTURE, "videos", "--source", "local", "--hw-dir", str(hw),
                        "--evidence-dir", str(ev)], capture_output=True, text=True, timeout=300)
    assert r.returncode == 0, r.stdout + r.stderr
    assert (tl / "train.mp4").stat().st_size > 0
    assert not (tl / "eval.mp4").exists()
    assert "eval: no frames, skipped" in r.stdout
    assert "-framerate 1 -i frames/train_%04d.jpg -vf scale=1280:-2 -c:v libx264 -crf 28 -preset slow" in r.stdout
    out = subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "stream=width,height,nb_frames",
                                   "-of", "csv=p=0", str(tl / "train.mp4")], text=True).strip()
    assert out.startswith("1280,720")


class RecordingSource:
    kind = "modal"
    evidence_dir = "/root/evidence"

    def __init__(self, sizes):
        self.sizes = list(sizes)
        self.cmds = []

    def run(self, cmd, timeout=600):
        self.cmds.append(cmd)
        if "grep -c" in cmd:
            return 0, "12\n" if "train_" in cmd else "0\n"
        if "test -e" in cmd:
            return 0, "yes\n"
        return 0, "frame= 12\n%d\n" % self.sizes.pop(0)


def test_videos_rebuilds_with_crf32_when_over_10mb():
    src = RecordingSource([11 * 1000 * 1000, 4 * 1000 * 1000])
    out = []
    res = capture.make_videos(src, out=out.append)
    ff = [c for c in src.cmds if "libx264" in c]
    assert len(ff) == 2
    assert ff[0].startswith("cd /root/evidence/evidence/live/timelapse && ffmpeg -y -framerate 1 "
                            "-i frames/train_%04d.jpg -vf scale=1280:-2 -c:v libx264 -crf 28 "
                            "-preset slow -pix_fmt yuv420p train.mp4")
    assert "-crf 32" in ff[1]
    assert res["train"]["ok"] and res["train"]["crf"] == 32
    assert res["eval"]["skipped"]


# -- Modal path (fake SDK module; no account needed) -----------------------------

class _FakeStdin:
    def __init__(self, sink):
        self.sink = sink

    def write(self, b):
        self.sink.append(b)

    def write_eof(self):
        self.sink.append(b"<EOF>")

    def drain(self):
        pass


class _FakeProc:
    def __init__(self, sink):
        self.stdin = _FakeStdin(sink)
        self.returncode = None

    def wait(self):
        self.returncode = 0


class _FakeSandbox:
    def __init__(self):
        self.execs = []
        self.stdin = []

    def exec(self, *args, **kw):
        self.execs.append((args, kw))
        return _FakeProc(self.stdin)


class _FakeModal:
    def __init__(self):
        self.sb = _FakeSandbox()
        self.names = []
        modal = self

        class Sandbox:
            @staticmethod
            def from_name(app, name):
                modal.names.append((app, name))
                return modal.sb
        self.Sandbox = Sandbox


def test_uploader_via_modal_source_put_file(tmp_path):
    import base64
    from sources import ModalSource
    fm = _FakeModal()
    src = ModalSource("hw-app", "hw-sb", modal_module=fm)
    remote = capture.posixpath.join(capture.remote_timelapse_dir(src), "frames")
    assert remote == "/root/evidence/evidence/live/timelapse/frames"
    up = capture.Uploader(src, remote, capture.CaptureLog(str(tmp_path / "log.csv"))).start()
    up.submit("train_0001.jpg", "train", b"\xff\xd8jpeg", time.time(), 70)
    assert up.close(wait=True, timeout=10)
    assert fm.names == [("hw-app", "hw-sb")]
    (args, kw), = fm.sb.execs
    assert args[:2] == ("bash", "-c") and "base64 -d >" in args[2]
    assert "/root/evidence/evidence/live/timelapse/frames/train_0001.jpg" in args[2]
    assert fm.sb.stdin == [base64.b64encode(b"\xff\xd8jpeg"), b"<EOF>"]
    (row,) = _rows(str(tmp_path / "log.csv"))
    assert row["upload_ok"] == "1"
