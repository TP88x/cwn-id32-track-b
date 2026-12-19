#!/usr/bin/env python3
"""Timelapse capture for the Live Training Dashboard (README evidence step 4).

capture (default subcommand)
    Keeps ONE headless Chromium page (1280x720) open on the dashboard and, every
    --interval seconds of wall-clock time (targets are t0 + interval*k, so the
    schedule never drifts), reads the phase from /state.json. In the phases
    listed in --phases (default train,eval) it saves a JPEG frame
    {phase}_{n:04d}.jpg into --frames-dir (n continues after frames already in
    that folder) at quality 70; if the file is over 150 KB the quality drops by
    5 down to 40. A separate uploader thread copies each frame to the rented
    machine with Source.put_file to
    /root/evidence/evidence/live/timelapse/frames/<name>, retrying until 60 s
    after the capture time; a frame that is not on the machine by then is marked
    late. Every frame gets one row in --log (CSV):
        name,phase,taken_utc,uploaded_utc,bytes,quality,upload_ok,late
    Ctrl-C stops capturing and waits for the upload queue to drain
    (press Ctrl-C again to abandon the queue).

videos
    Runs the README ffmpeg command on the rented machine through Source.run in
    /root/evidence/evidence/live/timelapse (train.mp4, eval.mp4; 1 fps, crf 28).
    A video over 10 MB is rebuilt with -crf 32. Phases with no frames are skipped.

Source selection uses the same flags as collector.py (--source local|modal ...).

Examples:
  python3 dashboard/capture.py --source local --hw-dir /tmp/fr/hw --evidence-dir /tmp/fr/evidence
  python3 dashboard/capture.py --source modal --app <app> --sandbox <sandbox>
  python3 dashboard/capture.py videos --source modal --app <app> --sandbox <sandbox>
"""

import argparse
import csv
import json
import logging
import math
import os
import posixpath
import re
import shlex
import signal
import sys
import tempfile
import threading
import time
import urllib.request
from datetime import datetime, timezone
from urllib.parse import urljoin

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

from sources import REMOTE_EVIDENCE, add_source_args, make_source  # noqa: E402

RUN_DIR = os.path.join(HERE, "run")
DEFAULT_URL = "http://127.0.0.1:8790/"
DEFAULT_FRAMES_DIR = os.path.join(RUN_DIR, "frames")
DEFAULT_LOG = os.path.join(RUN_DIR, "capture_log.csv")
TIMELAPSE_SUBDIR = "evidence/live/timelapse"
VIEW_W, VIEW_H = 1280, 720
LOG_FIELDS = ["name", "phase", "taken_utc", "uploaded_utc", "bytes", "quality", "upload_ok", "late"]
VIDEO_MAX_BYTES = 10 * 1000 * 1000
MAX_FRAMES_PER_VIDEO = 180  # 1 fps, <= 3 minutes
_NAME_RE = re.compile(r"^([a-z]+)_(\d{4,})\.jpg$")


# -- small helpers ---------------------------------------------------------

def utc_iso(ts=None, ms=True):
    ts = time.time() if ts is None else ts
    dt = datetime.fromtimestamp(ts, tz=timezone.utc)
    if ms:
        return dt.strftime("%Y-%m-%dT%H:%M:%S.") + "%03dZ" % (dt.microsecond // 1000)
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def log(msg):
    sys.stderr.write("%s capture: %s\n" % (utc_iso(ms=False), msg))
    sys.stderr.flush()


def parse_phases(text):
    out = []
    for p in (text or "").replace(" ", ",").split(","):
        p = p.strip().lower()
        if p and p not in out:
            if not re.match(r"^[a-z]+$", p):
                raise argparse.ArgumentTypeError("bad phase name: %r" % p)
            out.append(p)
    if not out:
        raise argparse.ArgumentTypeError("--phases is empty")
    return out


def next_index(frames_dir, phase):
    """1 + the highest n of {phase}_{n}.jpg already in frames_dir (1 if none)."""
    best = 0
    try:
        names = os.listdir(frames_dir)
    except OSError:
        return 1
    for name in names:
        m = _NAME_RE.match(name)
        if m and m.group(1) == phase:
            best = max(best, int(m.group(2)))
    return best + 1


def jpeg_size(data):
    """(width, height) from a JPEG's SOF marker, or None."""
    if not data or data[:2] != b"\xff\xd8":
        return None
    i, n = 2, len(data)
    while i + 4 <= n:
        if data[i] != 0xFF:
            i += 1
            continue
        marker = data[i + 1]
        if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7 or marker == 0xFF:
            i += 1 if marker == 0xFF else 2
            continue
        seglen = int.from_bytes(data[i + 2:i + 4], "big")
        if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
            if i + 9 <= n:
                h = int.from_bytes(data[i + 5:i + 7], "big")
                w = int.from_bytes(data[i + 7:i + 9], "big")
                return w, h
            return None
        i += 2 + seglen
    return None


def encode_with_limit(shoot, quality=70, min_quality=40, step=5, max_bytes=150 * 1024):
    """Call shoot(q) from `quality` down by `step` until <= max_bytes (floor min_quality).

    Returns (data, quality_used).
    """
    q = quality
    while True:
        data = shoot(q)
        if len(data) <= max_bytes or q - step < min_quality:
            return data, q
        q -= step


def atomic_write_bytes(path, data):
    d = os.path.dirname(path) or "."
    os.makedirs(d, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".frame-", suffix=".tmp", dir=d)
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def evidence_root(source):
    """Remote evidence root as understood by the source's put_file/run."""
    if getattr(source, "kind", None) == "modal":
        return getattr(source, "evidence_dir", None) or REMOTE_EVIDENCE
    return REMOTE_EVIDENCE  # LocalSource maps /root/evidence itself


def remote_timelapse_dir(source):
    return posixpath.join(evidence_root(source), TIMELAPSE_SUBDIR)


# -- capture log -----------------------------------------------------------

class CaptureLog:
    """Append-only CSV, one row per frame (thread safe)."""

    def __init__(self, path):
        self.path = path
        self._lock = threading.Lock()
        d = os.path.dirname(path)
        if d:
            os.makedirs(d, exist_ok=True)

    def write(self, row):
        with self._lock:
            new = not os.path.exists(self.path) or os.path.getsize(self.path) == 0
            with open(self.path, "a", newline="", encoding="utf-8") as fh:
                w = csv.DictWriter(fh, fieldnames=LOG_FIELDS)
                if new:
                    w.writeheader()
                w.writerow({k: row.get(k, "") for k in LOG_FIELDS})
                fh.flush()


# -- uploader --------------------------------------------------------------

class Uploader:
    """Background queue that copies frames to the rented machine.

    Fresh frames go first. A frame is retried (backoff 1,2,4,8 s) until
    taken + deadline; if it reaches the machine later than that it is logged
    late=1. A frame still not delivered is then retried only when nothing fresh
    is waiting, for up to late_retry more seconds, then logged upload_ok=0.
    Each frame produces exactly one log row, written when its outcome is known.
    """

    def __init__(self, source, remote_dir, capture_log, deadline=60.0, late_retry=300.0,
                 backoff=(1.0, 2.0, 4.0, 8.0), clock=time.time):
        self.source = source
        self.remote_dir = remote_dir
        self.log = capture_log
        self.deadline = float(deadline)
        self.late_retry = float(late_retry)
        self.backoff = tuple(backoff) or (1.0,)
        self.clock = clock
        self._items = []
        self._cond = threading.Condition()
        self._draining = False
        self._abort = False
        self._busy = False
        self._thread = threading.Thread(target=self._loop, name="uploader", daemon=True)
        self.stats = {"ok": 0, "late": 0, "failed": 0}

    def start(self):
        self._thread.start()
        return self

    def submit(self, name, phase, data, taken, quality):
        item = {"name": name, "phase": phase, "data": data, "taken": taken, "quality": quality,
                "attempts": 0, "next_try": 0.0, "last_error": None}
        with self._cond:
            self._items.append(item)
            self._cond.notify_all()

    def pending(self):
        with self._cond:
            return len(self._items) + (1 if self._busy else 0)

    def close(self, wait=True, timeout=None):
        """Stop accepting work; with wait=True block until the queue is empty."""
        with self._cond:
            self._draining = True
            self._cond.notify_all()
        if wait:
            self._thread.join(timeout)
        return not self._thread.is_alive()

    def abort(self):
        """Give up on everything still queued (logged as upload_ok=0)."""
        with self._cond:
            self._abort = True
            self._draining = True
            self._cond.notify_all()

    # -- internals --
    def _pick(self, now):
        ready = [it for it in self._items if it["next_try"] <= now]
        if not ready:
            return None
        fresh = [it for it in ready if now <= it["taken"] + self.deadline]
        pool = fresh or ready
        if not fresh and len(ready) < len(self._items):
            # only overdue frames are ready: let fresh ones that wait for backoff go first
            fresh_waiting = [it for it in self._items if now <= it["taken"] + self.deadline]
            if fresh_waiting:
                return None
        return min(pool, key=lambda it: it["taken"])

    def _row(self, it, uploaded_ts, ok):
        late = (not ok) or (uploaded_ts - it["taken"] > self.deadline)
        self.stats["ok" if ok else "failed"] += 1
        if late:
            self.stats["late"] += 1
        self.log.write({
            "name": it["name"], "phase": it["phase"], "taken_utc": utc_iso(it["taken"]),
            "uploaded_utc": utc_iso(uploaded_ts) if ok else "",
            "bytes": len(it["data"]), "quality": it["quality"],
            "upload_ok": 1 if ok else 0, "late": 1 if late else 0,
        })
        if ok and late:
            log("uploaded %s LATE (%.1fs after capture)" % (it["name"], uploaded_ts - it["taken"]))
        elif not ok:
            log("upload of %s abandoned after %d attempt(s): %s"
                % (it["name"], it["attempts"], it["last_error"]))

    def _loop(self):
        while True:
            with self._cond:
                while True:
                    if self._abort:
                        leftovers, self._items = self._items, []
                        break
                    if not self._items and self._draining:
                        return
                    now = self.clock()
                    it = self._pick(now)
                    if it is not None:
                        self._items.remove(it)
                        self._busy = True
                        leftovers = None
                        break
                    waits = [i["next_try"] - now for i in self._items]
                    self._cond.wait(max(0.05, min(waits)) if waits else None)
            if leftovers is not None:
                for lo in leftovers:
                    self._row(lo, self.clock(), False)
                return
            self._attempt(it)
            with self._cond:
                self._busy = False
                self._cond.notify_all()

    def _attempt(self, it):
        it["attempts"] += 1
        try:
            self.source.put_file(it["data"], posixpath.join(self.remote_dir, it["name"]))
        except Exception as exc:  # noqa: BLE001 - any failure is retried
            it["last_error"] = "%s: %s" % (type(exc).__name__, str(exc)[:200])
            now = self.clock()
            give_up_at = it["taken"] + self.deadline + max(0.0, self.late_retry)
            past_deadline = now > it["taken"] + self.deadline
            if now >= give_up_at or (self._draining and past_deadline):
                self._row(it, now, False)
                return
            wait = self.backoff[min(it["attempts"] - 1, len(self.backoff) - 1)]
            if it["attempts"] == 1:
                log("upload of %s failed (%s); retrying" % (it["name"], it["last_error"]))
            it["next_try"] = now + wait
            with self._cond:
                self._items.append(it)
                self._cond.notify_all()
            return
        self._row(it, self.clock(), True)


# -- scheduler -------------------------------------------------------------

class Scheduler:
    """Wall-clock ticks at t0 + interval*k (no accumulated drift).

    If a tick overruns, slots that are already more than `grace` seconds in
    the past are skipped (counted in .missed) instead of firing late in a burst.
    """

    def __init__(self, interval, t0=None, clock=time.time, grace=1.0):
        self.interval = float(interval)
        self.clock = clock
        self.t0 = clock() if t0 is None else t0
        self.k = 0
        self.grace = grace
        self.missed = 0

    def target(self):
        return self.t0 + self.k * self.interval

    def advance(self):
        self.k += 1
        now = self.clock()
        if now > self.target() + self.grace:
            k_new = int(math.ceil((now - self.grace - self.t0) / self.interval))
            self.missed += max(0, k_new - self.k)
            self.k = max(self.k, k_new)
        return self.target()


# -- capture loop ----------------------------------------------------------

class Capturer:
    """One tick: read phase, maybe take a frame, save it, queue the upload.

    `shoot(quality) -> bytes` and `get_phase() -> str|None` are injected so the
    logic is testable without a browser.
    """

    def __init__(self, shoot, get_phase, frames_dir, uploader, phases=("train", "eval"),
                 quality=70, min_quality=40, max_bytes=150 * 1024, clock=time.time):
        self.shoot = shoot
        self.get_phase = get_phase
        self.frames_dir = frames_dir
        self.uploader = uploader
        self.phases = list(phases)
        self.quality = quality
        self.min_quality = min_quality
        self.max_bytes = max_bytes
        self.clock = clock
        self.counters = {}
        self.taken = []
        os.makedirs(frames_dir, exist_ok=True)

    def _next_name(self, phase):
        n = self.counters.get(phase)
        if n is None:
            n = next_index(self.frames_dir, phase)
        while os.path.exists(os.path.join(self.frames_dir, "%s_%04d.jpg" % (phase, n))):
            n += 1
        self.counters[phase] = n + 1
        return "%s_%04d.jpg" % (phase, n)

    def tick(self):
        """Returns the frame name taken, or None."""
        phase = self.get_phase()
        if phase not in self.phases:
            return None
        taken = self.clock()
        data, q = encode_with_limit(self.shoot, self.quality, self.min_quality, 5, self.max_bytes)
        name = self._next_name(phase)
        atomic_write_bytes(os.path.join(self.frames_dir, name), data)
        if len(data) > self.max_bytes:
            log("warning: %s is %d KB even at quality %d" % (name, len(data) // 1024, q))
        if self.uploader is not None:
            self.uploader.submit(name, phase, data, taken, q)
        self.taken.append((name, taken))
        log("took %s q%d %d KB" % (name, q, len(data) // 1024))
        return name


def fetch_phase(state_url, timeout=5.0):
    """Phase string from the collector's /state.json, or None."""
    req = urllib.request.Request(state_url, headers={"Cache-Control": "no-cache"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310 - local URL
        state = json.loads(resp.read().decode("utf-8", errors="replace"))
    phase = state.get("phase") if isinstance(state, dict) else None
    return phase.strip().lower() if isinstance(phase, str) and phase.strip() else None


class BrowserPage:
    """One headless Chromium page kept open on the dashboard; reopened on errors."""

    def __init__(self, url, nav_timeout=20.0, settle=2.0):
        self.url = url
        self.nav_timeout = nav_timeout
        self.settle = settle
        self._pw = None
        self._browser = None
        self._page = None

    def open(self):
        from playwright.sync_api import sync_playwright  # lazy: tests can run without it
        self._pw = sync_playwright().start()
        self._browser = self._pw.chromium.launch(headless=True)
        self._new_page()

    def _new_page(self):
        if self._page is not None:
            try:
                self._page.context.close()
            except Exception:  # noqa: BLE001
                pass
        ctx = self._browser.new_context(viewport={"width": VIEW_W, "height": VIEW_H},
                                        device_scale_factor=1)
        self._page = ctx.new_page()
        self._page.goto(self.url, wait_until="load", timeout=int(self.nav_timeout * 1000))
        if self.settle > 0:
            self._page.wait_for_timeout(int(self.settle * 1000))

    def shoot(self, quality):
        try:
            if self._page is None or self._page.is_closed():
                self._new_page()
            return self._page.screenshot(type="jpeg", quality=int(quality), full_page=False,
                                         timeout=15000)
        except Exception as exc:  # noqa: BLE001
            log("screenshot failed (%s: %s); reopening page" % (type(exc).__name__, str(exc)[:160]))
            self._page = None
            self._new_page()
            return self._page.screenshot(type="jpeg", quality=int(quality), full_page=False,
                                         timeout=15000)

    def close(self):
        # On a terminal Ctrl-C the Playwright driver gets SIGINT too and dies;
        # its pending futures would then print a harmless asyncio traceback.
        logging.getLogger("asyncio").setLevel(logging.CRITICAL)
        for fn in (lambda: self._browser.close(), lambda: self._pw.stop()):
            try:
                fn()
            except Exception:  # noqa: BLE001
                pass


def run_capture(args):
    source = make_source(args)
    remote_dir = posixpath.join(remote_timelapse_dir(source), "frames")
    clog = CaptureLog(args.log)
    uploader = Uploader(source, remote_dir, clog, deadline=args.deadline,
                        late_retry=args.late_retry).start()
    state_url = args.state_url or urljoin(args.url, "/state.json")

    page = BrowserPage(args.url, settle=args.settle)
    page_ready = False
    stop = threading.Event()

    def _sigterm(_s, _f):
        raise KeyboardInterrupt
    try:
        signal.signal(signal.SIGTERM, _sigterm)
    except ValueError:
        pass

    def get_phase():
        try:
            return fetch_phase(state_url)
        except Exception as exc:  # noqa: BLE001
            log("state.json unavailable (%s: %s)" % (type(exc).__name__, str(exc)[:160]))
            return None

    def shoot(q):
        return page.shoot(q)

    cap = Capturer(shoot, get_phase, args.frames_dir, uploader, phases=args.phases,
                   quality=args.quality, min_quality=args.min_quality,
                   max_bytes=int(args.max_kb * 1024))
    log("capturing %s every %gs in phases %s -> %s (upload to %s via %s)"
        % (args.url, args.interval, ",".join(args.phases), args.frames_dir, remote_dir, source.kind))
    started = time.time()
    try:
        page.open()
        page_ready = True
    except KeyboardInterrupt:
        stop.set()
    except Exception as exc:  # noqa: BLE001
        log("could not open dashboard yet (%s: %s); will retry each tick"
            % (type(exc).__name__, str(exc)[:160]))
        page_ready = page._browser is not None
    sched = Scheduler(args.interval)
    try:
        while not stop.is_set():
            wait = sched.target() - time.time()
            if wait > 0:
                time.sleep(wait)
            if args.duration and time.time() - started >= args.duration:
                break
            try:
                if not page_ready:
                    page.close()
                    page = BrowserPage(args.url, settle=args.settle)
                    page.open()
                    page_ready = True
                cap.tick()
            except KeyboardInterrupt:
                raise
            except Exception as exc:  # noqa: BLE001
                log("tick failed: %s: %s" % (type(exc).__name__, str(exc)[:200]))
                if page._browser is None:
                    page_ready = False
            if args.count and len(cap.taken) >= args.count:
                break
            before = sched.missed
            sched.advance()
            if sched.missed > before:
                log("warning: missed %d slot(s) (tick overran)" % (sched.missed - before))
    except KeyboardInterrupt:
        log("stopping (Ctrl-C)")
    finally:
        page.close()
    log("waiting for %d upload(s) to finish (Ctrl-C again to abandon)" % uploader.pending())
    try:
        uploader.close(wait=True)
    except KeyboardInterrupt:
        uploader.abort()
        uploader.close(wait=True, timeout=10)
    log("done: %d frame(s), uploads ok=%d late=%d failed=%d, missed slots=%d"
        % (len(cap.taken), uploader.stats["ok"], uploader.stats["late"], uploader.stats["failed"],
           sched.missed))
    return 0 if uploader.stats["failed"] == 0 else 1


# -- videos ----------------------------------------------------------------

def ffmpeg_cmd(ffmpeg, phase, crf):
    return ("%s -y -framerate 1 -i frames/%s_%%04d.jpg -vf scale=1280:-2 -c:v libx264 -crf %d "
            "-preset slow -pix_fmt yuv420p %s.mp4" % (shlex.quote(ffmpeg), phase, crf, phase))


def make_videos(source, phases=("train", "eval"), ffmpeg="ffmpeg", max_bytes=VIDEO_MAX_BYTES,
                timeout=1800, out=None):
    """Build {phase}.mp4 on the rented machine. Returns {phase: result dict}."""
    out = out or (lambda s: print(s, flush=True))
    tl = remote_timelapse_dir(source)
    cd = "cd %s" % shlex.quote(tl)
    results = {}
    for phase in phases:
        rc, txt = source.run("%s && ls frames 2>/dev/null | grep -c -E '^%s_[0-9]{4}\\.jpg$' || true"
                             % (cd, phase), timeout=60)
        try:
            n = int((txt or "").strip().splitlines()[-1])
        except (ValueError, IndexError):
            n = 0
        if n == 0:
            out("%s: no frames, skipped" % phase)
            results[phase] = {"skipped": True, "frames": 0}
            continue
        rc, txt = source.run("%s && test -e frames/%s_0001.jpg && echo yes || echo no" % (cd, phase),
                             timeout=60)
        if "yes" not in (txt or ""):
            out("%s: warning: frames/%s_0001.jpg missing; ffmpeg starts at the lowest of 0000-0004"
                % (phase, phase))
        if n > MAX_FRAMES_PER_VIDEO:
            out("%s: warning: %d frames > %d (video longer than 3 min)" % (phase, n, MAX_FRAMES_PER_VIDEO))
        res = {"skipped": False, "frames": n}
        for crf in (28, 32):
            cmd = "%s && %s && stat -c %%s %s.mp4" % (cd, ffmpeg_cmd(ffmpeg, phase, crf), phase)
            out("%s: %s" % (phase, ffmpeg_cmd(ffmpeg, phase, crf)))
            rc, txt = source.run(cmd, timeout=timeout)
            size = None
            if rc == 0:
                try:
                    size = int((txt or "").strip().splitlines()[-1])
                except (ValueError, IndexError):
                    size = None
            res.update({"crf": crf, "rc": rc, "bytes": size})
            if rc != 0 or size is None:
                tail = "\n".join((txt or "").strip().splitlines()[-8:])
                out("%s: ffmpeg failed (rc=%s)\n%s" % (phase, rc, tail))
                res["ok"] = False
                break
            out("%s: %s.mp4 %.2f MB (crf %d, %d frames)" % (phase, phase, size / 1e6, crf, n))
            if size <= max_bytes:
                res["ok"] = True
                break
            if crf == 32:
                out("%s: warning: still over %.0f MB at crf 32" % (phase, max_bytes / 1e6))
                res["ok"] = False
            else:
                out("%s: over %.0f MB, rebuilding with -crf 32" % (phase, max_bytes / 1e6))
        results[phase] = res
    return results


def run_videos(args):
    source = make_source(args)
    results = make_videos(source, phases=args.phases, ffmpeg=args.ffmpeg, timeout=args.timeout)
    bad = [p for p, r in results.items() if not r.get("skipped") and not r.get("ok")]
    return 1 if bad else 0


# -- CLI -------------------------------------------------------------------

def build_capture_parser():
    ap = argparse.ArgumentParser(prog="capture.py",
                                 description="Timelapse of the Live Training Dashboard every 20 s "
                                             "(subcommands: capture [default], videos)")
    add_source_args(ap)
    ap.add_argument("--url", default=DEFAULT_URL, help="dashboard URL (default %(default)s)")
    ap.add_argument("--state-url", default=None, help="default: <url>/state.json")
    ap.add_argument("--interval", type=float, default=20.0, help="seconds between frames")
    ap.add_argument("--phases", type=parse_phases, default=["train", "eval"],
                    help="phases to capture, comma separated (default train,eval)")
    ap.add_argument("--frames-dir", default=DEFAULT_FRAMES_DIR)
    ap.add_argument("--log", default=DEFAULT_LOG, help="CSV log (default dashboard/run/capture_log.csv)")
    ap.add_argument("--quality", type=int, default=70)
    ap.add_argument("--min-quality", type=int, default=40)
    ap.add_argument("--max-kb", type=float, default=150.0)
    ap.add_argument("--deadline", type=float, default=60.0, help="seconds after capture before late")
    ap.add_argument("--late-retry", type=float, default=300.0,
                    help="keep retrying an overdue frame this many more seconds (0 = give up at deadline)")
    ap.add_argument("--settle", type=float, default=2.0, help="seconds to wait after opening the page")
    ap.add_argument("--duration", type=float, default=0, help="stop after N seconds (0 = until Ctrl-C)")
    ap.add_argument("--count", type=int, default=0, help="stop after N frames (0 = no limit)")
    return ap


def build_videos_parser():
    ap = argparse.ArgumentParser(prog="capture.py videos",
                                 description="Build train.mp4 / eval.mp4 on the rented machine")
    add_source_args(ap)
    ap.add_argument("--phases", type=parse_phases, default=["train", "eval"])
    ap.add_argument("--ffmpeg", default="ffmpeg", help="ffmpeg on the rented machine (default ffmpeg)")
    ap.add_argument("--timeout", type=float, default=1800.0)
    return ap


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv and argv[0] == "videos":
        return run_videos(build_videos_parser().parse_args(argv[1:]))
    if argv and argv[0] == "capture":
        argv = argv[1:]
    args = build_capture_parser().parse_args(argv)
    if args.interval <= 0:
        raise SystemExit("--interval must be > 0")
    if not (1 <= args.min_quality <= args.quality <= 100):
        raise SystemExit("need 1 <= --min-quality <= --quality <= 100")
    return run_capture(args)


if __name__ == "__main__":
    sys.exit(main())
