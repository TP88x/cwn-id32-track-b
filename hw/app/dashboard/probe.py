#!/usr/bin/env python3
"""Probe the rented machine and print one JSON object to stdout.

Runs ON the rented machine (Modal Sandbox) or locally against a fake root.
Standard library only. Designed to be shipped as a whole file via
``python3 -c <source> [args...]`` so it must not rely on ``__file__``.

Never raises: every unreadable part becomes ``null`` and a message is
appended to ``errors[]``.

Output keys:
  utc, phase, phase_since_utc, evidence_sha, evidence_commit_utc,
  gpus[], train[], val[], train_rows, val_rows, eval{}, frames{},
  host{}, errors[]
"""

import argparse
import csv
import io
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timezone

PROBE_VERSION = 1
GPU_QUERY = "index,name,utilization.gpu,memory.used,memory.total"
TRAIN_NUM = ("step", "epoch", "train_loss", "lr", "gpu_mem_mb")
VAL_NUM = ("epoch", "step", "val_loss", "val_metric")
# key -> (relative path under hw dir, which total to use)
EVAL_FILES = (
    ("val", "results/train/val_predictions.jsonl", "val"),
    ("baseline", "results/quality/baseline_predictions.jsonl", "hidden"),
    ("predictions", "results/quality/predictions.jsonl", "hidden"),
)


def utc_iso(ts=None):
    if ts is None:
        ts = time.time()
    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def downsample(rows, max_points):
    """Keep first and last, spread the rest evenly. Returns a new list."""
    n = len(rows)
    if max_points is None or max_points <= 0 or n <= max_points:
        return list(rows)
    if max_points == 1:
        return [rows[-1]]
    idx = sorted({round(i * (n - 1) / (max_points - 1)) for i in range(max_points)})
    return [rows[i] for i in idx]


def _num(v):
    if v is None:
        return None
    v = str(v).strip()
    if v == "" or v.lower() in ("nan", "none", "null"):
        return None
    try:
        f = float(v)
    except ValueError:
        return None
    if f != f or f in (float("inf"), float("-inf")):
        return None
    if f.is_integer() and "." not in v and "e" not in v.lower():
        return int(f)
    return f


def read_csv_log(path, numeric, errors, label):
    """Read a CSV log into a list of dicts. Tolerates a half-written last line."""
    try:
        with open(path, "r", encoding="utf-8", errors="replace", newline="") as fh:
            text = fh.read()
    except FileNotFoundError:
        errors.append("%s: file not found (%s)" % (label, path))
        return None
    except OSError as exc:
        errors.append("%s: cannot read (%s)" % (label, exc))
        return None
    # Drop a trailing partial line (writer has not flushed the newline yet).
    if text and not text.endswith("\n"):
        cut = text.rfind("\n")
        text = text[: cut + 1] if cut >= 0 else ""
    rows = []
    bad = 0
    try:
        reader = csv.DictReader(io.StringIO(text))
        fields = reader.fieldnames or []
        missing = [k for k in numeric if k not in fields]
        if fields and missing:
            errors.append("%s: missing columns %s" % (label, ",".join(missing)))
        for raw in reader:
            row = {}
            for k in numeric:
                row[k] = _num(raw.get(k))
            ts = raw.get("ts_utc")
            row["ts_utc"] = ts.strip() if isinstance(ts, str) else None
            if all(row[k] is None for k in numeric):
                bad += 1
                continue
            rows.append(row)
    except csv.Error as exc:
        errors.append("%s: csv error (%s)" % (label, exc))
    if bad:
        errors.append("%s: skipped %d unparsable rows" % (label, bad))
    return rows


def count_jsonl(path):
    """Count one predictions file. Returns dict (never raises on content)."""
    done_ids = set()
    no_id = 0
    errs = 0
    bad = 0
    per_upstream = {}
    lines = 0
    with open(path, "rb") as fh:
        data = fh.read()
    for raw in data.split(b"\n"):
        raw = raw.strip()
        if not raw:
            continue
        lines += 1
        try:
            obj = json.loads(raw.decode("utf-8", errors="replace"))
        except ValueError:
            bad += 1  # half-written line or garbage
            continue
        if not isinstance(obj, dict):
            bad += 1
            continue
        rid = obj.get("id")
        if rid is None:
            no_id += 1
        else:
            key = str(rid)
            if key in done_ids:
                continue  # duplicate id: count once
            done_ids.add(key)
        status = obj.get("status")
        err = obj.get("error")
        is_err = False
        if status is not None and str(status).strip() != "":
            try:
                is_err = int(float(str(status).strip())) != 200
            except ValueError:
                is_err = True
        if err not in (None, "", False) and str(err).strip() != "":
            is_err = True
        if is_err:
            errs += 1
        up = obj.get("x_upstream")
        up = str(up).strip() if up not in (None, "") else "(none)"
        per_upstream[up] = per_upstream.get(up, 0) + 1
    return {
        "lines": lines,
        "done": len(done_ids) + no_id,
        "errors": errs,
        "bad_lines": bad,
        "per_upstream": dict(sorted(per_upstream.items())),
    }


def pick_eval_file(base):
    """Return (path, is_partial, line_count) for the candidate with more lines."""
    best = None
    for path, partial in ((base, False), (base + ".partial", True)):
        try:
            with open(path, "rb") as fh:
                n = sum(1 for ln in fh if ln.strip())
        except OSError:
            continue
        if best is None or n > best[2]:
            best = (path, partial, n)
    return best


def read_val_total(hw_dir, errors):
    path = os.path.join(hw_dir, "results/train/split.json")
    try:
        with open(path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
    except FileNotFoundError:
        errors.append("val total: split.json not found")
        return None
    except (OSError, ValueError) as exc:
        errors.append("val total: cannot read split.json (%s)" % exc)
        return None
    if isinstance(data, dict):
        for key in ("val", "validation", "val_ids", "valid", "n_val", "val_count"):
            if key in data:
                v = data[key]
                if isinstance(v, (list, dict)):
                    return len(v)
                if isinstance(v, (int, float)) and not isinstance(v, bool):
                    return int(v)
        counts = data.get("counts")
        if isinstance(counts, dict) and isinstance(counts.get("val"), int):
            return counts["val"]
    errors.append("val total: no val entry in split.json")
    return None


def read_hidden_total(hw_dir, errors):
    path = os.path.join(hw_dir, "hidden_eval/manifest.csv")
    try:
        with open(path, "r", encoding="utf-8", errors="replace", newline="") as fh:
            rows = [r for r in csv.reader(fh) if r and any(c.strip() for c in r)]
    except FileNotFoundError:
        errors.append("hidden total: manifest.csv not found")
        return None
    except (OSError, csv.Error) as exc:
        errors.append("hidden total: cannot read manifest.csv (%s)" % exc)
        return None
    if rows and rows[0] and rows[0][0].strip().lower() == "id":
        rows = rows[1:]
    return len(rows)


def read_eval(hw_dir, errors):
    totals = {"val": read_val_total(hw_dir, errors), "hidden": read_hidden_total(hw_dir, errors)}
    out = {}
    for key, rel, total_key in EVAL_FILES:
        base = os.path.join(hw_dir, rel)
        entry = {
            "file": None,
            "partial": None,
            "done": None,
            "errors": None,
            "per_upstream": None,
            "bad_lines": None,
            "total": totals[total_key],
            "mtime_utc": None,
        }
        try:
            picked = pick_eval_file(base)
            if picked is not None:
                path, partial, _n = picked
                entry.update(count_jsonl(path))
                entry.pop("lines", None)
                entry["file"] = os.path.basename(path)
                entry["partial"] = partial
                entry["mtime_utc"] = utc_iso(os.path.getmtime(path))
            else:
                errors.append("eval %s: no file yet (%s[.partial])" % (key, rel))
        except Exception as exc:  # noqa: BLE001 - probe must never throw
            errors.append("eval %s: %s: %s" % (key, type(exc).__name__, exc))
        out[key] = entry
    return out


def read_phase(hw_dir, errors):
    path = os.path.join(hw_dir, "PHASE")
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as fh:
            phase = fh.read().strip().splitlines()
        since = utc_iso(os.path.getmtime(path))
    except FileNotFoundError:
        errors.append("phase: PHASE file not found")
        return None, None
    except OSError as exc:
        errors.append("phase: cannot read (%s)" % exc)
        return None, None
    phase = phase[0].strip() if phase else ""
    if not phase:
        errors.append("phase: PHASE file empty")
        return None, since
    return phase, since


def run_cmd(argv, timeout):
    return subprocess.run(
        argv, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout,
        universal_newlines=True, check=False,
    )


def read_evidence(ev_dir, errors):
    if not os.path.isdir(ev_dir):
        errors.append("evidence: directory not found (%s)" % ev_dir)
        return None, None
    base = ["git", "-c", "safe.directory=*", "-C", ev_dir]
    try:
        p = run_cmd(base + ["rev-parse", "--short", "HEAD"], 10)
    except FileNotFoundError:
        errors.append("evidence: git not installed")
        return None, None
    except subprocess.TimeoutExpired:
        errors.append("evidence: git timed out")
        return None, None
    except OSError as exc:
        errors.append("evidence: git failed (%s)" % exc)
        return None, None
    if p.returncode != 0:
        msg = (p.stderr or "").strip().splitlines()
        errors.append("evidence: git rev-parse failed (%s)" % (msg[-1] if msg else p.returncode))
        return None, None
    sha = p.stdout.strip() or None
    when = None
    try:
        q = run_cmd(base + ["log", "-1", "--format=%ct"], 10)
        if q.returncode == 0 and q.stdout.strip():
            when = utc_iso(int(q.stdout.strip()))
    except (OSError, subprocess.TimeoutExpired, ValueError):
        pass
    return sha, when


def read_gpus(nvidia_smi, errors):
    argv = [nvidia_smi, "--query-gpu=" + GPU_QUERY, "--format=csv,noheader,nounits"]
    try:
        p = run_cmd(argv, 10)
    except FileNotFoundError:
        errors.append("gpus: nvidia-smi not found")
        return None
    except subprocess.TimeoutExpired:
        errors.append("gpus: nvidia-smi timed out")
        return None
    except OSError as exc:
        errors.append("gpus: nvidia-smi failed (%s)" % exc)
        return None
    if p.returncode != 0:
        msg = (p.stderr or p.stdout or "").strip().splitlines()
        errors.append("gpus: nvidia-smi exit %d (%s)" % (p.returncode, msg[-1] if msg else ""))
        return None
    gpus = []
    for line in p.stdout.splitlines():
        parts = [x.strip() for x in line.split(",")]
        if len(parts) < 5:
            continue
        gpus.append({
            "index": _num(parts[0]),
            "name": ",".join(parts[1:-3]).strip(),
            "util": _num(parts[-3]),
            "mem_used": _num(parts[-2]),
            "mem_total": _num(parts[-1]),
        })
    if not gpus:
        errors.append("gpus: nvidia-smi returned no rows")
    return gpus


def count_frames(ev_dir):
    d = os.path.join(ev_dir, "evidence/live/timelapse/frames")
    out = {"train": 0, "eval": 0}
    try:
        names = os.listdir(d)
    except OSError:
        return None
    for n in names:
        if n.endswith(".jpg"):
            for ph in out:
                if n.startswith(ph + "_"):
                    out[ph] += 1
    return out


def read_host():
    host = {"hostname": None, "uptime_s": None}
    try:
        import socket
        host["hostname"] = socket.gethostname()
    except Exception:  # noqa: BLE001
        pass
    try:
        with open("/proc/uptime", "r") as fh:
            host["uptime_s"] = int(float(fh.read().split()[0]))
    except (OSError, ValueError, IndexError):
        pass
    return host


def probe(hw_dir, evidence_dir, nvidia_smi="nvidia-smi", max_points=400):
    errors = []
    result = {
        "probe_version": PROBE_VERSION,
        "utc": utc_iso(),
        "phase": None,
        "phase_since_utc": None,
        "evidence_sha": None,
        "evidence_commit_utc": None,
        "gpus": None,
        "train": None,
        "val": None,
        "train_rows": None,
        "val_rows": None,
        "eval": None,
        "frames": None,
        "host": None,
        "errors": errors,
    }

    def guard(name, fn):
        try:
            fn()
        except Exception as exc:  # noqa: BLE001 - probe must never throw
            errors.append("%s: unexpected %s: %s" % (name, type(exc).__name__, exc))

    def do_phase():
        result["phase"], result["phase_since_utc"] = read_phase(hw_dir, errors)

    def do_evidence():
        result["evidence_sha"], result["evidence_commit_utc"] = read_evidence(evidence_dir, errors)

    def do_gpus():
        result["gpus"] = read_gpus(nvidia_smi, errors)

    def do_train():
        rows = read_csv_log(os.path.join(hw_dir, "results/train/train-log.csv"), TRAIN_NUM, errors, "train")
        if rows is not None:
            result["train_rows"] = len(rows)
            result["train"] = downsample(rows, max_points)

    def do_val():
        rows = read_csv_log(os.path.join(hw_dir, "results/train/val-log.csv"), VAL_NUM, errors, "val")
        if rows is not None:
            result["val_rows"] = len(rows)
            result["val"] = downsample(rows, max_points)

    def do_eval():
        result["eval"] = read_eval(hw_dir, errors)

    def do_frames():
        result["frames"] = count_frames(evidence_dir)

    def do_host():
        result["host"] = read_host()

    for name, fn in (("phase", do_phase), ("evidence", do_evidence), ("gpus", do_gpus),
                     ("train", do_train), ("val", do_val), ("eval", do_eval),
                     ("frames", do_frames), ("host", do_host)):
        guard(name, fn)
    return result


def main(argv=None):
    ap = argparse.ArgumentParser(prog="probe.py", description="Print rented-machine state as JSON.")
    ap.add_argument("--hw-dir", default="/root/hw")
    ap.add_argument("--evidence-dir", default="/root/evidence")
    ap.add_argument("--nvidia-smi", default="nvidia-smi", help="nvidia-smi executable")
    ap.add_argument("--max-points", type=int, default=400)
    ap.add_argument("--indent", type=int, default=None)
    try:
        args = ap.parse_args(argv)
        out = probe(args.hw_dir, args.evidence_dir, args.nvidia_smi, args.max_points)
        indent = args.indent
    except SystemExit:
        raise
    except Exception as exc:  # noqa: BLE001 - last-resort guard, still print JSON
        out = {"probe_version": PROBE_VERSION, "utc": utc_iso(), "phase": None,
               "evidence_sha": None, "gpus": None, "train": None, "val": None,
               "eval": None, "errors": ["probe: fatal %s: %s" % (type(exc).__name__, exc)]}
        indent = None
    sys.stdout.write(json.dumps(out, indent=indent, separators=None if indent else (",", ":")))
    sys.stdout.write("\n")
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
