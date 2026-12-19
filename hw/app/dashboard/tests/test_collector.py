"""Tests for sources.py, collector.py and fake_run.py."""

import base64
import json
import os
import socket
import subprocess
import sys
import threading
import time
import types
import urllib.error
import urllib.request

import pytest

from conftest import COLLECTOR, FAKE_RUN

import collector
import sources
from sources import LocalSource, ModalSource, SourceError


# -- sources -------------------------------------------------------------------

def test_local_source_probe_and_paths(fake_machine, tmp_path):
    src = LocalSource(fake_machine["hw"], fake_machine["ev"], nvidia_smi=fake_machine["smi"])
    out = src.probe()
    assert out["phase"] == "eval" and len(out["gpus"]) == 2
    assert src.map_path("/root/hw/PHASE") == os.path.join(fake_machine["hw"], "PHASE")
    assert src.map_path("~/evidence/a/b.jpg") == os.path.join(fake_machine["ev"], "a", "b.jpg")
    with pytest.raises(ValueError):
        src.map_path("/etc/passwd")
    with pytest.raises(ValueError):
        src.map_path("/root/hw/../../etc/passwd")
    remote = "/root/evidence/evidence/live/timelapse/frames/train_0002.jpg"
    src.put_file(b"\xff\xd8jpeg", remote)
    with open(src.map_path(remote), "rb") as fh:
        assert fh.read() == b"\xff\xd8jpeg"
    rc, out = src.run("cd /root/evidence/evidence/live/timelapse && ls frames && cat /root/hw/PHASE")
    assert rc == 0 and "train_0002.jpg" in out and "eval" in out
    rc, _ = src.run("exit 3")
    assert rc == 3


class FakeStream:
    def __init__(self, data=""):
        self.data = data
        self.written = []
        self.eof = False
        self.drained = False

    def read(self):
        return self.data

    def write(self, b):
        self.written.append(b)

    def write_eof(self):
        self.eof = True

    def drain(self):
        self.drained = True


class FakeProc:
    def __init__(self, stdout="", rc=0):
        self.stdout = FakeStream(stdout)
        self.stderr = FakeStream("")
        self.stdin = FakeStream()
        self.returncode = None
        self._rc = rc

    def wait(self):
        self.returncode = self._rc
        return self._rc


class FakeSandbox:
    object_id = "sb-fake123"

    def __init__(self, outputs):
        self.calls = []
        self.procs = []
        self.outputs = outputs

    def exec(self, *args, **kwargs):
        self.calls.append((args, kwargs))
        out, rc = self.outputs.pop(0) if self.outputs else ("", 0)
        p = FakeProc(out, rc)
        self.procs.append(p)
        return p


def fake_modal(sandbox, seen):
    class Sandbox:
        @staticmethod
        def from_name(app, name):
            seen.append((app, name))
            return sandbox
    return types.SimpleNamespace(Sandbox=Sandbox)


def test_modal_source_uses_goal_api():
    sb = FakeSandbox([('{"phase":"train","errors":[]}\n', 0), ("", 0), ("hello\n", 0)])
    seen = []
    src = ModalSource("hw-32a-2cab5t", "hw-32a-2cab5t", modal_module=fake_modal(sb, seen))
    assert src.probe() == {"phase": "train", "errors": []}
    assert seen == [("hw-32a-2cab5t", "hw-32a-2cab5t")]
    args, kw = sb.calls[0]
    assert args[0] == "python3" and args[1] == "-c" and "def probe(" in args[2]
    assert args[3:] == ("--hw-dir", "/root/hw", "--evidence-dir", "/root/evidence")
    assert kw == {"timeout": 30, "text": True}

    src.put_file(b"abc", "/root/evidence/evidence/live/timelapse/frames/train_0001.jpg")
    args, kw = sb.calls[1]
    assert args[:2] == ("bash", "-c")
    assert "mkdir -p /root/evidence/evidence/live/timelapse/frames" in args[2]
    assert "base64 -d >" in args[2]
    p = sb.procs[1]
    assert b"".join(p.stdin.written) == base64.b64encode(b"abc")
    assert p.stdin.eof and p.stdin.drained

    rc, out = src.run("echo hello")
    assert (rc, out) == (0, "hello\n")
    assert src.describe()["sandbox_id"] == "sb-fake123"
    assert len(seen) == 1  # sandbox handle cached


def test_modal_source_errors():
    sb = FakeSandbox([("boom", 1), ("", 0)])
    src = ModalSource("a", "b", modal_module=fake_modal(sb, []))
    with pytest.raises(SourceError):
        src.probe()
    sb2 = FakeSandbox([("", 7)])
    src2 = ModalSource("a", "b", modal_module=fake_modal(sb2, []))
    with pytest.raises(SourceError):
        src2.put_file(b"x", "/root/evidence/x.jpg")


def test_modal_import_is_lazy():
    code = "import sys; sys.path.insert(0, %r); import sources, collector; print('modal' in sys.modules)" % (
        os.path.dirname(sources.__file__))
    p = subprocess.run([sys.executable, "-c", code], stdout=subprocess.PIPE, universal_newlines=True)
    assert p.stdout.strip() == "False"


# -- collector -------------------------------------------------------------------

class FlakySource:
    kind = "test"

    def __init__(self):
        self.fail = False
        self.n = 0

    def probe(self):
        self.n += 1
        if self.fail:
            raise SourceError("sandbox gone #%d" % self.n)
        return {"utc": "x", "phase": "train", "gpus": [{"name": "NVIDIA L4"}, {"name": "NVIDIA L4"}],
                "train": [], "val": [], "eval": {}, "errors": [], "host": {"uptime_s": 9}}

    def describe(self):
        return {"source": "test", "app": "app1", "sandbox": "sb1", "sandbox_id": None}


def test_collector_stale_after_consecutive_failures(tmp_path):
    src = FlakySource()
    c = collector.Collector(src, {"tag": "hw-32a-2cab5t", "nonce": "2cab5tp5zu17", "label": "L"},
                            interval=1, run_dir=str(tmp_path), stale_after=2)
    s = c.snapshot()
    assert s["waiting"] is True and s["stale"] is False
    s = c.collect_once()
    assert s["ok"] and not s["stale"] and s["phase"] == "train"
    assert s["tag"] == "hw-32a-2cab5t" and s["nonce"] == "2cab5tp5zu17" and s["label"] == "L"
    assert isinstance(s["probe_ms"], int) and s["collected_utc"]
    assert s["machine"]["gpu"] == "2x NVIDIA L4" and s["machine"]["price_per_hour_est"] == 1.6
    good_ts = s["collected_ts"]
    src.fail = True
    s = c.collect_once()
    assert not s["ok"] and not s["stale"] and s["consecutive_failures"] == 1
    assert s["phase"] == "train"  # keeps last good data
    s = c.collect_once()
    assert s["stale"] is True and s["consecutive_failures"] == 2
    assert s["last_error"] == "sandbox gone #3"
    assert s["collected_ts"] == good_ts
    with open(os.path.join(str(tmp_path), "state.json")) as fh:
        assert json.load(fh)["stale"] is True
    src.fail = False
    s = c.collect_once()
    assert s["ok"] and not s["stale"] and s["last_error"] == "sandbox gone #3"


def get(url, timeout=5):
    with urllib.request.urlopen(url, timeout=timeout) as r:
        return r.status, r.headers, r.read()


def test_http_server(tmp_path):
    static = tmp_path / "static"
    static.mkdir()
    (static / "app.js").write_text("console.log(1)")
    (tmp_path / "secret.txt").write_text("nope")
    run = tmp_path / "run"
    c = collector.Collector(FlakySource(), {"tag": "t"}, run_dir=str(run))
    c.collect_once()
    srv = collector.make_server(c, 0, str(static), str(run))
    assert srv.server_address[0] == "127.0.0.1"
    port = srv.server_address[1]
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    base = "http://127.0.0.1:%d" % port
    try:
        code, hdr, body = get(base + "/")
        assert code == 200 and b"state.json" in body  # fallback page without index.html
        (static / "index.html").write_text("<h1>dash</h1>")
        assert get(base + "/")[2] == b"<h1>dash</h1>"
        code, hdr, body = get(base + "/app.js")
        assert "javascript" in hdr["Content-Type"]
        code, hdr, body = get(base + "/state.json?t=1")
        assert json.loads(body)["tag"] == "t" and "no-store" in hdr["Cache-Control"]
        with pytest.raises(urllib.error.HTTPError) as e:
            get(base + "/panel1.jpg")
        assert e.value.code == 404
        (run / "panel1.jpg").write_bytes(b"\xff\xd8\xff")
        code, hdr, body = get(base + "/panel1.jpg")
        assert body == b"\xff\xd8\xff" and hdr["Content-Type"] == "image/jpeg"
        for bad in ("/../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt"):
            with pytest.raises(urllib.error.HTTPError):
                get(base + bad)
    finally:
        srv.shutdown()
        srv.server_close()


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def wait_for(fn, timeout=20, step=0.2):
    end = time.time() + timeout
    last = None
    while time.time() < end:
        try:
            last = fn()
            if last:
                return last
        except Exception as exc:  # noqa: BLE001
            last = exc
        time.sleep(step)
    raise AssertionError("timeout waiting, last=%r" % (last,))


def test_end_to_end_fake_run_and_collector(tmp_path):
    root = tmp_path / "fake"
    run = tmp_path / "run"
    port = free_port()
    fr = subprocess.Popen([sys.executable, FAKE_RUN, "--root", str(root), "--phases",
                           "setup:1,train:4,eval:5,serve:0", "--tick", "0.3", "--commit-every", "2",
                           "--epoch-ticks", "3", "--hidden", "40", "--val", "10"],
                          stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    col = None
    try:
        wait_for(lambda: (root / "bin/nvidia-smi").exists() and (root / "hw/PHASE").exists())
        col = subprocess.Popen([sys.executable, COLLECTOR, "--source", "local", "--hw-dir", str(root / "hw"),
                                "--evidence-dir", str(root / "evidence"), "--nvidia-smi",
                                str(root / "bin/nvidia-smi"), "--track", "B", "--port", str(port),
                                "--interval", "1", "--run-dir", str(run)],
                               stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        url = "http://127.0.0.1:%d/state.json" % port
        s1 = wait_for(lambda: (lambda s: s if s.get("ok") else None)(json.loads(get(url)[2])))
        assert s1["tag"] == "hw-32b-xp4xcb" and s1["nonce"] == "xp4xcbpv3r5m"
        assert len(s1["gpus"]) == 2 and s1["evidence_sha"]
        s2 = wait_for(lambda: (lambda s: s if s["collected_ts"] > s1["collected_ts"] else None)(
            json.loads(get(url)[2])), timeout=5)
        assert s2["collected_ts"] - s1["collected_ts"] <= 5
        seen = set()

        def reached_serve():
            s = json.loads(get(url)[2])
            seen.add(s["phase"])
            return s if s["phase"] == "serve" and s["eval"]["predictions"]["done"] == 40 else None
        final = wait_for(reached_serve, timeout=25)
        assert {"train", "eval"} & seen
        assert final["train_rows"] > 0 and final["val_rows"] > 0
        assert final["eval"]["baseline"]["done"] == 40 and final["eval"]["baseline"]["total"] == 40
        assert final["eval"]["val"]["total"] == 10
        with open(run / "state.json") as fh:
            assert json.load(fh)["tag"] == "hw-32b-xp4xcb"
        assert get("http://127.0.0.1:%d/" % port)[0] == 200
    finally:
        for p in (col, fr):
            if p is not None:
                p.terminate()
                try:
                    p.wait(10)
                except subprocess.TimeoutExpired:
                    p.kill()


def test_fake_run_refuses_foreign_folder(tmp_path):
    (tmp_path / "keep.txt").write_text("user data")
    p = subprocess.run([sys.executable, FAKE_RUN, "--root", str(tmp_path), "--duration", "1"],
                       stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True, timeout=20)
    assert p.returncode != 0 and "refusing" in p.stderr
    assert (tmp_path / "keep.txt").read_text() == "user data"


def test_collector_once_cli(fake_machine, tmp_path):
    p = subprocess.run([sys.executable, COLLECTOR, "--source", "local", "--hw-dir", fake_machine["hw"],
                        "--evidence-dir", fake_machine["ev"], "--nvidia-smi", fake_machine["smi"],
                        "--track", "A", "--once", "--run-dir", str(tmp_path / "run")],
                       stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True, timeout=60)
    assert p.returncode == 0, p.stderr
    s = json.loads(p.stdout)
    assert s["nonce"] == "2cab5tp5zu17" and s["phase"] == "eval" and s["ok"]
    assert (tmp_path / "run/state.json").exists()
