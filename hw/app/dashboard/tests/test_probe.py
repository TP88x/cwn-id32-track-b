"""Tests for probe.py (runs via python3 -c like on the rented machine)."""

import json
import subprocess
import sys

from conftest import PROBE

import probe

KEYS = ("utc", "phase", "evidence_sha", "gpus", "train", "val", "eval", "errors")


def run_probe(*args):
    src = open(PROBE, encoding="utf-8").read()
    p = subprocess.run([sys.executable, "-c", src] + list(args), stdout=subprocess.PIPE,
                       stderr=subprocess.PIPE, universal_newlines=True, timeout=30)
    assert p.returncode == 0, p.stderr
    lines = [ln for ln in p.stdout.splitlines() if ln.strip()]
    assert len(lines) == 1, "probe must print exactly one JSON line"
    return json.loads(lines[0])


def test_missing_everything_still_prints_json(tmp_path):
    out = run_probe("--hw-dir", str(tmp_path / "nope"), "--evidence-dir", str(tmp_path / "nope2"),
                    "--nvidia-smi", str(tmp_path / "no-nvidia-smi"))
    for k in KEYS:
        assert k in out
    for k in ("phase", "evidence_sha", "gpus", "train", "val"):
        assert out[k] is None
    assert set(out["eval"]) == {"val", "baseline", "predictions"}
    assert all(v["done"] is None for v in out["eval"].values())
    text = " | ".join(out["errors"])
    for part in ("phase", "evidence", "nvidia-smi", "train", "val"):
        assert part in text


def test_script_file_entrypoint(tmp_path):
    p = subprocess.run([sys.executable, PROBE, "--hw-dir", str(tmp_path), "--evidence-dir", str(tmp_path)],
                       stdout=subprocess.PIPE, universal_newlines=True, timeout=30)
    assert p.returncode == 0
    assert set(KEYS) <= set(json.loads(p.stdout))


def test_full_machine(fake_machine):
    out = run_probe("--hw-dir", fake_machine["hw"], "--evidence-dir", fake_machine["ev"],
                    "--nvidia-smi", fake_machine["smi"])
    assert out["phase"] == "eval"
    assert out["evidence_sha"] and len(out["evidence_sha"]) >= 7
    assert [g["util"] for g in out["gpus"]] == [97, 93]
    assert out["gpus"][0] == {"index": 0, "name": "NVIDIA L4", "util": 97, "mem_used": 17000, "mem_total": 23034}
    # train: 1000 rows + a half line -> 1000 parsed, downsampled to 400 keeping ends
    assert out["train_rows"] == 1000
    assert len(out["train"]) == 400
    assert out["train"][0]["step"] == 1 and out["train"][-1]["step"] == 1000
    steps = [r["step"] for r in out["train"]]
    assert steps == sorted(steps)
    assert out["val"][-1] == {"epoch": 1, "step": 200, "val_loss": 1.2, "val_metric": 0.55,
                              "ts_utc": "2026-12-19T00:01:00Z"}
    ev = out["eval"]
    assert ev["val"]["done"] == 3 and ev["val"]["total"] == 4 and ev["val"]["errors"] == 0
    assert ev["val"]["per_upstream"] == {"(none)": 3}
    b = ev["baseline"]
    assert b["file"] == "baseline_predictions.jsonl.partial" and b["partial"] is True
    assert b["done"] == 4          # h1..h4, duplicate h4 counted once, half line skipped
    assert b["errors"] == 2        # 502, and error text with status "200"
    assert b["bad_lines"] == 1
    assert b["per_upstream"] == {"a:1": 2, "b:1": 2}
    assert b["total"] == 7
    assert ev["predictions"]["done"] is None and ev["predictions"]["total"] == 7
    assert out["frames"] == {"train": 1, "eval": 0}
    assert not any("train" in e and "skipped" in e for e in out["errors"])


def test_final_file_wins_when_longer(fake_machine, tmp_path):
    q = tmp_path / "hw/results/quality"
    (q / "predictions.jsonl").write_text("".join('{"id":"h%d","status":200,"error":"","x_upstream":"u"}\n' % i
                                                  for i in range(5)))
    (q / "predictions.jsonl.partial").write_text('{"id":"h0","status":200}\n')
    out = probe.probe(fake_machine["hw"], fake_machine["ev"], fake_machine["smi"])
    assert out["eval"]["predictions"]["file"] == "predictions.jsonl"
    assert out["eval"]["predictions"]["partial"] is False
    assert out["eval"]["predictions"]["done"] == 5


def test_downsample():
    rows = list(range(1000))
    d = probe.downsample(rows, 400)
    assert len(d) == 400 and d[0] == 0 and d[-1] == 999
    assert d == sorted(set(d))
    gaps = [b - a for a, b in zip(d, d[1:])]
    assert max(gaps) - min(gaps) <= 1
    assert probe.downsample(rows[:10], 400) == rows[:10]
    assert probe.downsample([], 400) == []
    assert probe.downsample(rows, 2) == [0, 999]


def test_garbage_inputs_do_not_throw(tmp_path):
    hw = tmp_path / "hw"
    (hw / "results/train").mkdir(parents=True)
    (hw / "results/quality").mkdir(parents=True)
    (hw / "hidden_eval").mkdir(parents=True)
    (hw / "PHASE").write_text("")
    (hw / "results/train/train-log.csv").write_bytes(b"\xff\xfe garbage,,,\n1,2\n")
    (hw / "results/train/val-log.csv").write_text("")
    (hw / "results/train/split.json").write_text("{not json")
    (hw / "results/quality/predictions.jsonl").write_bytes(b"[1,2]\n\x00\x01\n{\"id\":1}\n")
    (hw / "hidden_eval/manifest.csv").write_text("id,sha256\n")
    (tmp_path / "ev").mkdir()  # not a git repo
    out = run_probe("--hw-dir", str(hw), "--evidence-dir", str(tmp_path / "ev"),
                    "--nvidia-smi", "/bin/false")
    assert out["phase"] is None
    assert out["evidence_sha"] is None
    assert out["gpus"] is None
    assert out["eval"]["predictions"]["done"] == 1
    assert out["eval"]["predictions"]["bad_lines"] == 2
    assert out["eval"]["predictions"]["total"] == 0
    assert out["eval"]["val"]["total"] is None
    assert out["errors"]
