#!/usr/bin/env python3
"""Live Training Dashboard collector + local HTTP server.

Polls probe.py on the rented machine (or a local fake) every --interval
seconds in a background thread, keeps the latest state in memory, writes it
atomically to dashboard/run/state.json and serves:

  /               dashboard/static/index.html (built-in fallback if missing)
  /<file>         dashboard/static/<file>
  /state.json     latest state (no-cache)
  /panel1.jpg     dashboard/run/panel1.jpg if present (404 otherwise)

The server binds 127.0.0.1 only.

Examples:
  python3 dashboard/collector.py --source local --hw-dir /tmp/fakerun/hw \
      --evidence-dir /tmp/fakerun/evidence --nvidia-smi /tmp/fakerun/bin/nvidia-smi --track A
  python3 dashboard/collector.py --source modal --app <app> --sandbox <sandbox> --track B
"""

import argparse
import copy
import json
import mimetypes
import os
import posixpath
import sys
import tempfile
import threading
import time
import traceback
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

from sources import SourceError, add_source_args, make_source  # noqa: E402

STATIC_DIR = os.path.join(HERE, "static")
RUN_DIR = os.path.join(HERE, "run")
BIND_HOST = "127.0.0.1"
TRACKS = {
    "A": {"tag": "hw-32a-2cab5t", "nonce": "2cab5tp5zu17", "label": "hw-32a-2cab5t"},
    "B": {"tag": "hw-32b-xp4xcb", "nonce": "xp4xcbpv3r5m", "label": "hw-32b-xp4xcb"},
}
# Modal list price for one L4 is about $0.80/h (USD 0.000222/s). Estimate only.
DEFAULT_GPU_HOURLY = 0.80

FALLBACK_HTML = """<!doctype html>
<html><head><meta charset="utf-8"><title>Live Training Dashboard (fallback)</title>
<style>body{background:#111;color:#ddd;font:14px monospace;margin:16px}pre{white-space:pre-wrap}</style>
</head><body><h3>dashboard/static/index.html not found - raw state</h3><pre id="s">loading</pre>
<script>
async function t(){try{const r=await fetch('/state.json',{cache:'no-store'});
document.getElementById('s').textContent=JSON.stringify(await r.json(),null,1);}catch(e){}}
t();setInterval(t,2000);
</script></body></html>
"""


def utc_iso(ts=None):
    ts = time.time() if ts is None else ts
    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def log(msg):
    sys.stderr.write("%s collector: %s\n" % (utc_iso(), msg))
    sys.stderr.flush()


def atomic_write_json(path, obj):
    d = os.path.dirname(path)
    os.makedirs(d, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".state-", suffix=".json", dir=d)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(obj, fh, separators=(",", ":"))
        os.chmod(tmp, 0o644)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


class Collector:
    """Background poller. Thread-safe snapshot() for the HTTP server."""

    def __init__(self, source, meta=None, interval=5.0, run_dir=RUN_DIR, stale_after=2,
                 gpu_hourly=DEFAULT_GPU_HOURLY, price_per_hour=None, write_file=True):
        self.source = source
        self.meta = dict(meta or {})
        self.interval = float(interval)
        self.run_dir = run_dir
        self.state_path = os.path.join(run_dir, "state.json")
        self.stale_after = max(1, int(stale_after))
        self.gpu_hourly = gpu_hourly
        self.price_per_hour = price_per_hour
        self.write_file = write_file
        self.started = time.time()
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._thread = None
        self.failures = 0
        self.last_error = None
        self.last_error_utc = None
        self.last_ok_utc = None
        self.attempts = 0
        self._data = None  # last successful probe output
        self._state = self._compose(None, None, None)

    # -- state -------------------------------------------------------------
    def _machine(self, data):
        desc = {}
        try:
            desc = self.source.describe() or {}
        except Exception:  # noqa: BLE001
            pass
        gpus = (data or {}).get("gpus") or []
        names = sorted({g.get("name") for g in gpus if g.get("name")})
        count = len(gpus) if gpus else None
        price = self.price_per_hour
        if price is None and count:
            price = round(count * self.gpu_hourly, 2)
        host = (data or {}).get("host") or {}
        return {
            "source": desc.get("source"),
            "app": desc.get("app"),
            "sandbox": desc.get("sandbox"),
            "sandbox_id": desc.get("sandbox_id"),
            "hostname": host.get("hostname"),
            "uptime_s": host.get("uptime_s"),
            "gpu_count": count,
            "gpu": ("%dx %s" % (count, " / ".join(names))) if count and names else None,
            "price_per_hour_est": price,
            "price_note": "estimate" if price is not None else None,
            "collector_started_utc": utc_iso(self.started),
        }

    def _compose(self, data, collected_ts, probe_ms):
        state = copy.deepcopy(data) if data else {
            "utc": None, "phase": None, "evidence_sha": None, "gpus": None,
            "train": None, "val": None, "eval": None, "errors": [],
        }
        state.update({
            "tag": self.meta.get("tag"),
            "nonce": self.meta.get("nonce"),
            "label": self.meta.get("label"),
            "track": self.meta.get("track"),
            "collected_utc": utc_iso(collected_ts) if collected_ts else None,
            "collected_ts": round(collected_ts, 3) if collected_ts else None,
            "probe_ms": probe_ms,
            "attempt_utc": utc_iso(),
            "attempts": self.attempts,
            "interval_s": self.interval,
            "ok": self.failures == 0 and data is not None,
            "waiting": data is None and self.failures == 0,
            "stale": self.failures >= self.stale_after or (data is None and self.failures > 0),
            "consecutive_failures": self.failures,
            "last_error": self.last_error,
            "last_error_utc": self.last_error_utc,
            "last_ok_utc": self.last_ok_utc,
            "machine": self._machine(data),
        })
        return state

    def snapshot(self):
        with self._lock:
            return self._state

    def snapshot_json(self):
        return json.dumps(self.snapshot(), separators=(",", ":")).encode("utf-8")

    def collect_once(self):
        """One probe round. Never raises. Returns the new state."""
        self.attempts += 1
        t0 = time.time()
        data = None
        err = None
        try:
            data = self.source.probe()
            if not isinstance(data, dict):
                raise SourceError("probe returned %s, not an object" % type(data).__name__)
        except SourceError as exc:
            err = str(exc)
        except Exception as exc:  # noqa: BLE001
            err = "%s: %s" % (type(exc).__name__, exc)
        probe_ms = int(round((time.time() - t0) * 1000))
        now = time.time()
        with self._lock:
            if err is None:
                self.failures = 0
                self.last_ok_utc = utc_iso(now)
                self._data = data
                self._collected_ts = now
                self._probe_ms = probe_ms
            else:
                self.failures += 1
                if err != self.last_error or self.failures in (1, self.stale_after):
                    log("probe failed (%d in a row): %s" % (self.failures, err))
                self.last_error = err
                self.last_error_utc = utc_iso(now)
            state = self._compose(self._data, getattr(self, "_collected_ts", None),
                                  probe_ms if err is None else getattr(self, "_probe_ms", None))
            if err is not None:
                state["last_probe_ms"] = probe_ms
            self._state = state
        if self.write_file:
            try:
                atomic_write_json(self.state_path, state)
            except OSError as exc:
                log("cannot write %s: %s" % (self.state_path, exc))
        return state

    # -- thread ------------------------------------------------------------
    def _loop(self):
        t0 = time.time()
        k = 0
        while not self._stop.is_set():
            try:
                self.collect_once()
            except Exception:  # noqa: BLE001 - keep the loop alive no matter what
                log("collector loop error:\n" + traceback.format_exc(limit=3))
            k += 1
            target = t0 + k * self.interval
            now = time.time()
            if target < now:  # probe slower than interval: skip missed slots, no drift
                k = int((now - t0) // self.interval) + 1
                target = t0 + k * self.interval
            self._stop.wait(max(0.0, target - now))

    def start(self):
        if self._thread is None:
            self._thread = threading.Thread(target=self._loop, name="collector", daemon=True)
            self._thread.start()
        return self

    def stop(self, timeout=5):
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout)


def make_handler(collector, static_dir=STATIC_DIR, run_dir=RUN_DIR):
    static_root = os.path.realpath(static_dir)

    class Handler(BaseHTTPRequestHandler):
        server_version = "LiveDashboard/1"
        sys_version = ""

        def log_message(self, fmt, *args):  # quiet: only errors are logged
            pass

        def _send(self, code, body, ctype, cache=False):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            if cache:
                self.send_header("Cache-Control", "max-age=5")
            else:
                self.send_header("Cache-Control", "no-store, max-age=0")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def _not_found(self):
            self._send(404, b"not found\n", "text/plain; charset=utf-8")

        def _file(self, path, cache=False):
            try:
                with open(path, "rb") as fh:
                    body = fh.read()
            except OSError:
                return self._not_found()
            ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
            if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
                ctype += "; charset=utf-8"
            return self._send(200, body, ctype, cache=cache)

        def do_GET(self):  # noqa: N802
            try:
                path = unquote(urlsplit(self.path).path)
                if path == "/state.json":
                    return self._send(200, collector.snapshot_json(), "application/json; charset=utf-8")
                if path == "/panel1.jpg":
                    return self._file(os.path.join(run_dir, "panel1.jpg"))
                if path in ("", "/"):
                    path = "/index.html"
                rel = posixpath.normpath(path).lstrip("/")
                if rel.startswith("..") or "\x00" in rel:
                    return self._not_found()
                full = os.path.realpath(os.path.join(static_root, *rel.split("/")))
                if not (full == static_root or full.startswith(static_root + os.sep)):
                    return self._not_found()
                if os.path.isfile(full):
                    return self._file(full)
                if rel == "index.html":
                    return self._send(200, FALLBACK_HTML.encode("utf-8"), "text/html; charset=utf-8")
                return self._not_found()
            except (BrokenPipeError, ConnectionResetError):
                pass
            except Exception as exc:  # noqa: BLE001
                log("http error on %s: %s: %s" % (self.path, type(exc).__name__, exc))
                try:
                    self._send(500, b"internal error\n", "text/plain; charset=utf-8")
                except OSError:
                    pass

        def do_HEAD(self):  # noqa: N802
            return self.do_GET()

    return Handler


def make_server(collector, port=8790, static_dir=STATIC_DIR, run_dir=RUN_DIR):
    """HTTP server bound to 127.0.0.1 only. port=0 picks a free port."""
    server = ThreadingHTTPServer((BIND_HOST, port), make_handler(collector, static_dir, run_dir))
    server.daemon_threads = True
    return server


def build_parser():
    ap = argparse.ArgumentParser(description="Live Training Dashboard collector + server (127.0.0.1)")
    add_source_args(ap)
    ap.add_argument("--track", choices=sorted(TRACKS), default=None,
                    help="preset tag/nonce/label for track A (RoadCount) or B (InvoiceFlow)")
    ap.add_argument("--tag", default=None, help="STUDENT_TAG")
    ap.add_argument("--nonce", default=None)
    ap.add_argument("--label", default=None, help="machine label shown on the page (default = tag)")
    ap.add_argument("--port", type=int, default=8790)
    ap.add_argument("--interval", type=float, default=5.0, help="seconds between probes (<= 5)")
    ap.add_argument("--stale-after", type=int, default=2, help="consecutive failures before stale=true")
    ap.add_argument("--gpu-hourly", type=float, default=DEFAULT_GPU_HOURLY,
                    help="USD per GPU-hour for the price estimate")
    ap.add_argument("--price-per-hour", type=float, default=None, help="override total USD/h estimate")
    ap.add_argument("--run-dir", default=RUN_DIR, help="where state.json lives and panel1.jpg is read")
    ap.add_argument("--static-dir", default=STATIC_DIR)
    ap.add_argument("--once", action="store_true", help="probe once, print state JSON, exit")
    return ap


def meta_from_args(args):
    preset = TRACKS.get(args.track or "", {})
    tag = args.tag or preset.get("tag")
    return {
        "track": args.track,
        "tag": tag,
        "nonce": args.nonce or preset.get("nonce"),
        "label": args.label or preset.get("label") or tag,
    }


def main(argv=None):
    args = build_parser().parse_args(argv)
    if args.interval <= 0:
        raise SystemExit("--interval must be > 0")
    source = make_source(args)
    collector = Collector(source, meta_from_args(args), interval=args.interval, run_dir=args.run_dir,
                          stale_after=args.stale_after, gpu_hourly=args.gpu_hourly,
                          price_per_hour=args.price_per_hour)
    if args.once:
        state = collector.collect_once()
        sys.stdout.write(json.dumps(state, indent=1) + "\n")
        return 0 if state.get("ok") else 1

    server = make_server(collector, args.port, args.static_dir, args.run_dir)
    collector.start()
    host, port = server.server_address[:2]
    log("source=%s interval=%ss state=%s" % (source.kind, args.interval, collector.state_path))
    log("serving http://%s:%d/ (Ctrl-C to stop)" % (host, port))
    try:
        server.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        collector.stop()
        log("stopped")
    return 0


if __name__ == "__main__":
    sys.exit(main())
