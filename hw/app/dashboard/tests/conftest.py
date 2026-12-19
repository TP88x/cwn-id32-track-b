"""Shared fixtures for D01 tests (probe / sources / collector / fake_run)."""

import json
import os
import subprocess
import sys

import pytest

DASH = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if DASH not in sys.path:
    sys.path.insert(0, DASH)

PROBE = os.path.join(DASH, "probe.py")
COLLECTOR = os.path.join(DASH, "collector.py")
FAKE_RUN = os.path.join(DASH, "fake_run.py")


def write(path, text, mode="w"):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, mode) as fh:
        fh.write(text)


def git(ev, *args):
    subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@localhost",
                    "-c", "commit.gpgsign=false", "-C", ev] + list(args),
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


@pytest.fixture
def fake_machine(tmp_path):
    """A static fake rented machine: hw/, evidence/ (git), bin/nvidia-smi."""
    hw = tmp_path / "hw"
    ev = tmp_path / "evidence"
    bindir = tmp_path / "bin"
    write(str(hw / "PHASE"), "eval\n")
    lines = ["tag,ts_utc,step,epoch,train_loss,lr,gpu_mem_mb"]
    for s in range(1, 1001):
        lines.append("hw-32a-2cab5t,2026-12-19T00:00:00Z,%d,%d,%.4f,0.0003,17000" % (s, s // 100, 3.0 / s))
    write(str(hw / "results/train/train-log.csv"), "\n".join(lines) + "\nhw-32a-2cab5t,2026-12-19T0")
    write(str(hw / "results/train/val-log.csv"),
          "tag,ts_utc,epoch,step,val_loss,val_metric\n"
          "hw-32a-2cab5t,2026-12-19T00:00:00Z,0,100,1.5,0.4\n"
          "hw-32a-2cab5t,2026-12-19T00:01:00Z,1,200,1.2,0.55\n")
    write(str(hw / "results/train/split.json"), json.dumps({"train": ["a"] * 10, "val": ["v1", "v2", "v3", "v4"]}))
    write(str(hw / "results/train/val_predictions.jsonl"),
          "".join(json.dumps({"id": "v%d" % i, "model": "m", "status": 200, "error": ""}) + "\n" for i in range(3)))
    # baseline: final file shorter than .partial -> .partial wins
    write(str(hw / "results/quality/baseline_predictions.jsonl"),
          json.dumps({"id": "h1", "x_upstream": "a:1", "status": 200, "error": ""}) + "\n")
    part = [
        {"id": "h1", "x_upstream": "a:1", "status": 200, "error": ""},
        {"id": "h2", "x_upstream": "b:1", "status": 502, "error": "upstream timeout"},
        {"id": "h3", "x_upstream": "a:1", "status": "200", "error": "bad json"},
        {"id": "h4", "x_upstream": "b:1", "status": 200, "error": None},
        {"id": "h4", "x_upstream": "b:1", "status": 200, "error": None},  # duplicate id
    ]
    write(str(hw / "results/quality/baseline_predictions.jsonl.partial"),
          "".join(json.dumps(o) + "\n" for o in part) + '{"id": "h5", "x_ups')
    manifest = "id,sha256\n" + "".join("h%d,%064d\n" % (i, i) for i in range(7))
    write(str(hw / "hidden_eval/manifest.csv"), manifest)
    os.makedirs(str(ev))
    git(str(ev), "init", "-q")
    write(str(ev / "heartbeat.jsonl"), "{}\n")
    write(str(ev / "evidence/live/timelapse/frames/train_0001.jpg"), "x")
    git(str(ev), "add", "-A")
    git(str(ev), "commit", "-q", "-m", "hb")
    smi = bindir / "nvidia-smi"
    write(str(smi), "#!/bin/sh\necho '0, NVIDIA L4, 97, 17000, 23034'\necho '1, NVIDIA L4, 93, 16900, 23034'\n")
    os.chmod(str(smi), 0o755)
    return {"root": tmp_path, "hw": str(hw), "ev": str(ev), "smi": str(smi)}
