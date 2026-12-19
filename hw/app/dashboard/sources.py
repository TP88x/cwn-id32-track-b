"""Data sources for the dashboard: where probe.py runs and where files go.

Both sources expose the same interface:

    probe()                      -> dict   (parsed probe.py JSON; raises SourceError)
    put_file(data, remote_path)  -> None   (write bytes to a path on the rented machine)
    run(cmd, timeout=...)        -> (rc, stdout)   (bash -c on the rented machine)
    describe()                   -> dict   (safe metadata for state.machine)

Remote paths are always written as on the rented machine (``/root/hw/...``,
``/root/evidence/...``). LocalSource maps them onto local directories.

ModalSource imports ``modal`` lazily so nothing else needs the SDK.
"""

import base64
import json
import os
import posixpath
import math
import re
import shlex
import subprocess
import sys
import tempfile
import threading

HERE = os.path.dirname(os.path.abspath(__file__))
PROBE_PATH = os.path.join(HERE, "probe.py")
REMOTE_HW = "/root/hw"
REMOTE_EVIDENCE = "/root/evidence"
PROBE_TIMEOUT = 30

_REMOTE_RE = re.compile(r"(?<![\w./-])(?:/root|~)/(hw|evidence)(?=/|\s|$|['\";&|)])")


class SourceError(RuntimeError):
    """Probe/exec failed. Message is safe to log (no secrets)."""


def probe_source():
    with open(PROBE_PATH, "r", encoding="utf-8") as fh:
        return fh.read()


def parse_probe_output(text):
    text = (text or "").strip()
    if not text:
        raise SourceError("probe printed nothing")
    # Use the last non-empty line that parses (probe prints one JSON line).
    for line in reversed(text.splitlines()):
        line = line.strip()
        if line.startswith("{"):
            try:
                return json.loads(line)
            except ValueError:
                break
    try:
        return json.loads(text)
    except ValueError as exc:
        raise SourceError("probe output is not JSON (%s): %r" % (exc, text[:200]))


def _short(text, n=300):
    text = (text or "").strip()
    return text[-n:]


class LocalSource:
    """Runs probe.py as a subprocess against local directories (tests, fake_run)."""

    kind = "local"

    def __init__(self, hw_dir, evidence_dir, nvidia_smi=None, python=None):
        self.hw_dir = os.path.abspath(hw_dir)
        self.evidence_dir = os.path.abspath(evidence_dir)
        self.nvidia_smi = nvidia_smi
        self.python = python or sys.executable

    # -- path mapping -------------------------------------------------
    def map_path(self, remote_path):
        p = remote_path
        if p.startswith("~/"):
            p = "/root/" + p[2:]
        p = posixpath.normpath(p)
        for prefix, local in ((REMOTE_HW, self.hw_dir), (REMOTE_EVIDENCE, self.evidence_dir)):
            if p == prefix or p.startswith(prefix + "/"):
                rest = p[len(prefix):].lstrip("/")
                return os.path.join(local, *rest.split("/")) if rest else local
        raise ValueError("path outside /root/hw or /root/evidence: %s" % remote_path)

    def map_command(self, cmd):
        def sub(m):
            return self.hw_dir if m.group(1) == "hw" else self.evidence_dir
        return _REMOTE_RE.sub(lambda m: sub(m), cmd)

    # -- interface ----------------------------------------------------
    def probe_args(self):
        args = ["--hw-dir", self.hw_dir, "--evidence-dir", self.evidence_dir]
        if self.nvidia_smi:
            args += ["--nvidia-smi", self.nvidia_smi]
        return args

    def probe(self):
        argv = [self.python, "-c", probe_source()] + self.probe_args()
        try:
            p = subprocess.run(argv, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                               timeout=PROBE_TIMEOUT, universal_newlines=True, check=False)
        except subprocess.TimeoutExpired:
            raise SourceError("probe timed out after %ds" % PROBE_TIMEOUT)
        except OSError as exc:
            raise SourceError("probe could not start: %s" % exc)
        if p.returncode != 0:
            raise SourceError("probe exit %d: %s" % (p.returncode, _short(p.stderr)))
        return parse_probe_output(p.stdout)

    def put_file(self, data, remote_path):
        path = self.map_path(remote_path)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        fd, tmp = tempfile.mkstemp(prefix=".put-", dir=os.path.dirname(path))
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

    def run(self, cmd, timeout=600):
        local_cmd = self.map_command(cmd)
        try:
            p = subprocess.run(["bash", "-c", local_cmd], stdout=subprocess.PIPE,
                               stderr=subprocess.STDOUT, timeout=timeout,
                               universal_newlines=True, check=False)
        except subprocess.TimeoutExpired as exc:
            out = exc.output if isinstance(exc.output, str) else ""
            return 124, (out or "") + "\n[timeout after %ss]" % timeout
        return p.returncode, p.stdout

    def describe(self):
        return {"source": "local", "app": None, "sandbox": None, "sandbox_id": None,
                "hw_dir": self.hw_dir, "evidence_dir": self.evidence_dir}


class ModalSource:
    """Talks to a Modal Sandbox through the Modal Python SDK (1.7.x).

    Uses only: modal.Sandbox.from_name(app, name) · sb.exec(...) ·
    p.stdout.read() · p.stdin.write/write_eof/drain · p.wait() · p.returncode.
    Credentials come from the user's normal Modal config/env; nothing is
    read, stored or printed here.
    """

    kind = "modal"

    def __init__(self, app_name, sandbox_name, hw_dir=REMOTE_HW, evidence_dir=REMOTE_EVIDENCE,
                 nvidia_smi=None, modal_module=None):
        if not app_name or not sandbox_name:
            raise ValueError("ModalSource needs app_name and sandbox_name")
        self.app_name = app_name
        self.sandbox_name = sandbox_name
        self.hw_dir = hw_dir
        self.evidence_dir = evidence_dir
        self.nvidia_smi = nvidia_smi
        self._modal = modal_module
        self._sb = None
        self._lock = threading.Lock()

    def _get_modal(self):
        if self._modal is None:
            try:
                import modal  # noqa: WPS433 - lazy on purpose
            except ImportError as exc:
                raise SourceError("modal SDK not installed (pip install modal==1.7.1): %s" % exc)
            self._modal = modal
        return self._modal

    def sandbox(self):
        with self._lock:
            if self._sb is None:
                modal = self._get_modal()
                try:
                    self._sb = modal.Sandbox.from_name(self.app_name, self.sandbox_name)
                except Exception as exc:  # noqa: BLE001
                    raise SourceError("Sandbox.from_name(%r, %r) failed: %s: %s"
                                      % (self.app_name, self.sandbox_name, type(exc).__name__,
                                         _short(str(exc), 200)))
            return self._sb

    def _reset(self):
        with self._lock:
            self._sb = None

    def _exec(self, args, timeout, text=None):
        sb = self.sandbox()
        kwargs = {"timeout": max(1, int(math.ceil(timeout)))}  # Modal 1.7 รับเฉพาะ int
        if text is not None:
            kwargs["text"] = text
        try:
            return sb.exec(*args, **kwargs)
        except Exception as exc:  # noqa: BLE001
            self._reset()
            raise SourceError("sandbox exec failed: %s: %s" % (type(exc).__name__, _short(str(exc), 200)))

    def probe_args(self):
        args = ["--hw-dir", self.hw_dir, "--evidence-dir", self.evidence_dir]
        if self.nvidia_smi:
            args += ["--nvidia-smi", self.nvidia_smi]
        return args

    def probe(self):
        p = self._exec(["python3", "-c", probe_source()] + self.probe_args(), PROBE_TIMEOUT, text=True)
        try:
            out = p.stdout.read()
            p.wait()
            rc = p.returncode
        except Exception as exc:  # noqa: BLE001
            self._reset()
            raise SourceError("probe read failed: %s: %s" % (type(exc).__name__, _short(str(exc), 200)))
        if isinstance(out, bytes):
            out = out.decode("utf-8", errors="replace")
        if rc != 0:
            err = ""
            try:
                err = p.stderr.read()
                if isinstance(err, bytes):
                    err = err.decode("utf-8", errors="replace")
            except Exception:  # noqa: BLE001
                pass
            raise SourceError("probe exit %s: %s" % (rc, _short(err or out)))
        return parse_probe_output(out)

    def put_file(self, data, remote_path, timeout=120):
        if remote_path.startswith("~/"):
            remote_path = "/root/" + remote_path[2:]
        if not remote_path.startswith("/"):
            raise ValueError("remote_path must be absolute: %s" % remote_path)
        d = posixpath.dirname(remote_path)
        tmp = remote_path + ".part"
        script = "mkdir -p %s && base64 -d > %s && mv -f %s %s" % (
            shlex.quote(d), shlex.quote(tmp), shlex.quote(tmp), shlex.quote(remote_path))
        p = self._exec(["bash", "-c", script], timeout)
        try:
            p.stdin.write(base64.b64encode(data))
            p.stdin.write_eof()
            p.stdin.drain()
            p.wait()
            rc = p.returncode
        except Exception as exc:  # noqa: BLE001
            self._reset()
            raise SourceError("put_file %s failed: %s: %s" % (remote_path, type(exc).__name__,
                                                              _short(str(exc), 200)))
        if rc != 0:
            raise SourceError("put_file %s: remote exit %s" % (remote_path, rc))

    def run(self, cmd, timeout=600):
        p = self._exec(["bash", "-c", "{ %s\n} 2>&1" % cmd], timeout, text=True)
        try:
            out = p.stdout.read()
            p.wait()
            rc = p.returncode
        except Exception as exc:  # noqa: BLE001
            self._reset()
            return 1, "run failed: %s: %s" % (type(exc).__name__, _short(str(exc), 200))
        if isinstance(out, bytes):
            out = out.decode("utf-8", errors="replace")
        return rc, out

    def describe(self):
        sid = None
        sb = self._sb
        if sb is not None:
            sid = getattr(sb, "object_id", None)
        return {"source": "modal", "app": self.app_name, "sandbox": self.sandbox_name,
                "sandbox_id": sid, "hw_dir": self.hw_dir, "evidence_dir": self.evidence_dir}


# -- shared CLI helpers (collector.py, capture.py, ...) -------------------

def add_source_args(parser):
    """Add --source/--hw-dir/--evidence-dir/--app/--sandbox/--nvidia-smi."""
    g = parser.add_argument_group("source")
    g.add_argument("--source", choices=("local", "modal"), default="local")
    g.add_argument("--hw-dir", default=None,
                   help="local: folder standing in for /root/hw · modal: remote hw dir (default /root/hw)")
    g.add_argument("--evidence-dir", default=None,
                   help="local: folder standing in for /root/evidence · modal: remote (default /root/evidence)")
    g.add_argument("--app", default=None, help="modal: app name")
    g.add_argument("--sandbox", default=None, help="modal: sandbox name")
    g.add_argument("--nvidia-smi", default=None, help="nvidia-smi executable (default: nvidia-smi)")
    return parser


def make_source(args):
    if args.source == "modal":
        if not args.app or not args.sandbox:
            raise SystemExit("--source modal needs --app and --sandbox")
        return ModalSource(args.app, args.sandbox,
                           hw_dir=args.hw_dir or REMOTE_HW,
                           evidence_dir=args.evidence_dir or REMOTE_EVIDENCE,
                           nvidia_smi=args.nvidia_smi)
    if not args.hw_dir or not args.evidence_dir:
        raise SystemExit("--source local needs --hw-dir and --evidence-dir")
    return LocalSource(args.hw_dir, args.evidence_dir, nvidia_smi=args.nvidia_smi)
