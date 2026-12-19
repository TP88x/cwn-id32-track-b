#!/usr/bin/env python3
"""Simulate the rented machine inside a local folder (for testing every block).

Layout under --root (maps to the real machine as shown):
  hw/            -> /root/hw        PHASE · results/train/* · results/quality/* · hidden_eval/manifest.csv
  evidence/      -> /root/evidence  git repo (branch evidence-live) committed every --commit-every s
  bin/nvidia-smi                    fake nvidia-smi (2 GPUs, util follows PHASE)

Use with:
  python3 dashboard/fake_run.py --root /tmp/fakerun --fresh &
  python3 dashboard/collector.py --source local --hw-dir /tmp/fakerun/hw \
      --evidence-dir /tmp/fakerun/evidence --nvidia-smi /tmp/fakerun/bin/nvidia-smi --track A

Phases follow --phases "name:seconds,..." (0 seconds = stay forever).
Every --tick seconds train-log/val-log grow (train) or predictions grow (eval).
JSONL/CSV writers deliberately leave a half-written last line between ticks
so readers are exercised against partial writes.
"""

import argparse
import json
import math
import os
import random
import shutil
import signal
import stat
import subprocess
import sys
import time
from datetime import datetime, timezone

MARKER = ".fake_run"
TRACKS = {"A": "hw-32a-2cab5t", "B": "hw-32b-xp4xcb"}

FAKE_SMI = r'''#!/usr/bin/env python3
# Fake nvidia-smi written by fake_run.py. Ignores arguments, prints the
# --query-gpu=index,name,utilization.gpu,memory.used,memory.total csv format.
import random, sys
PHASE_FILE = %(phase)r
N = %(n)d
try:
    phase = open(PHASE_FILE).read().strip()
except OSError:
    phase = ""
lo, hi, mem = {"train": (88, 99, 17800), "eval": (35, 75, 15200), "serve": (5, 30, 15200),
               "load": (70, 98, 15600), "failover": (20, 90, 15600)}.get(phase, (0, 2, 300))
for i in range(N):
    u = random.randint(lo, hi)
    m = mem + random.randint(-300, 300) if mem > 1000 else mem
    print("%%d, NVIDIA L4, %%d, %%d, 23034" %% (i, u, max(0, m)))
'''


def utc_iso(ts=None):
    ts = time.time() if ts is None else ts
    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def atomic_write(path, text):
    tmp = path + ".tmp-fake"
    with open(path + ".tmp-fake", "w", encoding="utf-8") as fh:
        fh.write(text)
    os.replace(tmp, path)


def parse_phases(spec):
    out = []
    for part in spec.split(","):
        part = part.strip()
        if not part:
            continue
        name, _, secs = part.partition(":")
        out.append((name.strip(), float(secs or 0)))
    if not out:
        raise SystemExit("--phases is empty")
    return out


class HalfLineWriter:
    """Appends lines but keeps the tail of the last line pending until next tick."""

    def __init__(self, path, header=None):
        self.path = path
        self.pending = b""
        if header is not None and not os.path.exists(path):
            with open(path, "wb") as fh:
                fh.write(header.encode() + b"\n")

    def write(self, lines, leave_half=True):
        data = self.pending + b"".join(ln.encode() + b"\n" for ln in lines)
        self.pending = b""
        if leave_half and lines and len(data) > 4:
            last = lines[-1].encode() + b"\n"
            cut = len(data) - len(last) // 2
            data, self.pending = data[:cut], data[cut:]
        with open(self.path, "ab") as fh:
            fh.write(data)

    def flush(self):
        if self.pending:
            with open(self.path, "ab") as fh:
                fh.write(self.pending)
            self.pending = b""


class FakeRun:
    def __init__(self, args):
        self.a = args
        self.root = os.path.abspath(args.root)
        self.hw = os.path.join(self.root, "hw")
        self.ev = os.path.join(self.root, "evidence")
        self.bin = os.path.join(self.root, "bin")
        self.rng = random.Random(args.seed)
        self.phases = parse_phases(args.phases)
        self.phase = None
        self.step = 0
        self.epoch = 0
        self.ticks_in_train = 0
        self.eval_stage = 0  # 0 baseline, 1 predictions, 2 done
        self.eval_done = 0
        self.last_commit = 0.0
        self.seq = 0
        self.eval_w = None

    # -- setup ---------------------------------------------------------
    def prepare(self):
        if os.path.exists(self.root) and os.listdir(self.root):
            if not os.path.exists(os.path.join(self.root, MARKER)):
                raise SystemExit("refusing to use non-empty folder without %s marker: %s"
                                 % (MARKER, self.root))
            if not self.a.fresh:
                raise SystemExit("%s already has a fake run; pass --fresh to reset it" % self.root)
            for sub in ("hw", "evidence", "bin"):
                shutil.rmtree(os.path.join(self.root, sub), ignore_errors=True)
        os.makedirs(self.root, exist_ok=True)
        open(os.path.join(self.root, MARKER), "w").close()
        for d in ("results/train", "results/quality", "hidden_eval"):
            os.makedirs(os.path.join(self.hw, d), exist_ok=True)
        os.makedirs(os.path.join(self.ev, "evidence/live/timelapse/frames"), exist_ok=True)
        os.makedirs(self.bin, exist_ok=True)

        rows = ["id,sha256"]
        for i in range(self.a.hidden):
            rows.append("h%04d,%064x" % (i, self.rng.getrandbits(256)))
        atomic_write(os.path.join(self.hw, "hidden_eval/manifest.csv"), "\n".join(rows) + "\n")
        split = {"train": ["t%04d" % i for i in range(self.a.val * 8)],
                 "val": ["v%04d" % i for i in range(self.a.val)]}
        atomic_write(os.path.join(self.hw, "results/train/split.json"), json.dumps(split))

        smi = os.path.join(self.bin, "nvidia-smi")
        atomic_write(smi, FAKE_SMI % {"phase": os.path.join(self.hw, "PHASE"), "n": self.a.gpus})
        os.chmod(smi, os.stat(smi).st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)

        self.train_w = HalfLineWriter(os.path.join(self.hw, "results/train/train-log.csv"),
                                      "tag,ts_utc,step,epoch,train_loss,lr,gpu_mem_mb")
        self.val_w = HalfLineWriter(os.path.join(self.hw, "results/train/val-log.csv"),
                                    "tag,ts_utc,epoch,step,val_loss,val_metric")
        self.git("init", "-q")
        self.git("checkout", "-q", "-b", "evidence-live")
        atomic_write(os.path.join(self.ev, "README.md"), "fake evidence-live branch\n")
        self.commit("init")

    def git(self, *args):
        cmd = ["git", "-c", "user.name=fake-run", "-c", "user.email=fake-run@localhost",
               "-c", "commit.gpgsign=false", "-C", self.ev] + list(args)
        return subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                              universal_newlines=True, check=False)

    def commit(self, why):
        self.seq += 1
        hb = {"seq": self.seq, "ts_utc": utc_iso(), "phase": self.phase, "why": why}
        with open(os.path.join(self.ev, "heartbeat.jsonl"), "a", encoding="utf-8") as fh:
            fh.write(json.dumps(hb) + "\n")
        self.git("add", "-A")
        p = self.git("commit", "-q", "-m", "heartbeat %d %s" % (self.seq, self.phase))
        if p.returncode != 0:
            print("fake_run: git commit failed: %s" % p.stderr.strip(), file=sys.stderr)
        self.last_commit = time.time()

    # -- phases ------------------------------------------------------------
    def phase_at(self, elapsed):
        t = 0.0
        for name, secs in self.phases:
            if secs <= 0 or elapsed < t + secs:
                return name, t
            t += secs
        return self.phases[-1][0], t

    def set_phase(self, name):
        if name == self.phase:
            return
        if self.phase == "train":
            self.train_w.flush()
            self.val_w.flush()
        self.phase = name
        atomic_write(os.path.join(self.hw, "PHASE"), name + "\n")
        print("fake_run: %s phase -> %s" % (utc_iso(), name), flush=True)

    # -- train -------------------------------------------------------------
    def tick_train(self):
        a = self.a
        rows = []
        for _ in range(a.steps_per_tick):
            self.step += 1
            loss = 2.4 * math.exp(-self.step / 180.0) + 0.25 + self.rng.uniform(-0.05, 0.05)
            lr = 3e-4 * max(0.05, 1 - self.step / 2000.0)
            rows.append("%s,%s,%d,%d,%.4f,%.6g,%d" % (a.tag, utc_iso(), self.step, self.epoch,
                                                      loss, lr, 17800 + self.rng.randint(-200, 200)))
        self.train_w.write(rows)
        self.ticks_in_train += 1
        if self.ticks_in_train % a.epoch_ticks == 0:
            vloss = 2.2 * math.exp(-self.step / 200.0) + 0.32 + self.rng.uniform(-0.03, 0.03)
            metric = min(0.99, 0.35 + 0.6 * (1 - math.exp(-self.step / 250.0)))
            self.val_w.write(["%s,%s,%d,%d,%.4f,%.4f" % (a.tag, utc_iso(), self.epoch, self.step,
                                                         vloss, metric)], leave_half=False)
            self.write_val_predictions()
            self.epoch += 1

    def write_val_predictions(self):
        lines = []
        for i in range(self.a.val):
            ok = self.rng.random() > self.a.error_rate
            lines.append(json.dumps({"id": "v%04d" % i, "model": "trained-ep%d" % self.epoch,
                                     "x_upstream": "local", "status": 200 if ok else 500,
                                     "error": "" if ok else "decode failed"}))
        atomic_write(os.path.join(self.hw, "results/train/val_predictions.jsonl"),
                     "\n".join(lines) + "\n")

    # -- eval --------------------------------------------------------------
    def eval_rate(self):
        secs = dict(self.phases).get("eval", 0) or 120
        ticks = max(1.0, secs / self.a.tick * 0.85)
        return max(1, int(math.ceil(2 * self.a.hidden / ticks)))

    def tick_eval(self):
        if self.eval_stage >= 2:
            return
        name = ("baseline_predictions.jsonl", "predictions.jsonl")[self.eval_stage]
        model = ("baseline", "trained")[self.eval_stage]
        final = os.path.join(self.hw, "results/quality", name)
        if self.eval_w is None:
            self.eval_w = HalfLineWriter(final + ".partial")
        n = min(self.eval_rate(), self.a.hidden - self.eval_done)
        lines = []
        for _ in range(n):
            i = self.eval_done
            self.eval_done += 1
            ok = self.rng.random() > self.a.error_rate
            lines.append(json.dumps({
                "id": "h%04d" % i, "model": model,
                "x_upstream": self.rng.choice(("10.0.0.1:9000", "10.0.0.2:9000")),
                "status": 200 if ok else 502, "error": "" if ok else "upstream timeout"}))
        done = self.eval_done >= self.a.hidden
        self.eval_w.write(lines, leave_half=not done)
        if done:
            self.eval_w.flush()
            os.replace(final + ".partial", final)
            print("fake_run: %s finished %s" % (utc_iso(), name), flush=True)
            self.eval_w = None
            self.eval_done = 0
            self.eval_stage += 1

    # -- main loop -----------------------------------------------------------
    def run(self):
        self.prepare()
        t0 = time.time()
        k = 0
        while True:
            now = time.time()
            elapsed = now - t0
            if self.a.duration and elapsed >= self.a.duration:
                break
            name, _start = self.phase_at(elapsed)
            self.set_phase(name)
            if name == "train":
                self.tick_train()
            elif name == "eval":
                self.tick_eval()
            if now - self.last_commit >= self.a.commit_every:
                self.commit("tick")
            k += 1
            time.sleep(max(0.0, t0 + k * self.a.tick - time.time()))
        self.train_w.flush()
        self.val_w.flush()


def main(argv=None):
    ap = argparse.ArgumentParser(description="Simulate the rented machine in a local folder.")
    ap.add_argument("--root", required=True, help="folder to create (hw/, evidence/, bin/)")
    ap.add_argument("--fresh", action="store_true", help="reset a previous fake run in --root")
    ap.add_argument("--track", choices=sorted(TRACKS), default="A")
    ap.add_argument("--tag", default=None, help="STUDENT_TAG for log rows (default from --track)")
    ap.add_argument("--phases", default="setup:6,train:120,eval:120,serve:0",
                    help="name:seconds list; 0 = stay forever")
    ap.add_argument("--tick", type=float, default=2.0, help="seconds between writes")
    ap.add_argument("--commit-every", type=float, default=30.0)
    ap.add_argument("--steps-per-tick", type=int, default=5)
    ap.add_argument("--epoch-ticks", type=int, default=8, help="ticks per epoch (val row)")
    ap.add_argument("--hidden", type=int, default=200, help="manifest.csv rows")
    ap.add_argument("--val", type=int, default=50, help="validation items in split.json")
    ap.add_argument("--gpus", type=int, default=2)
    ap.add_argument("--error-rate", type=float, default=0.03)
    ap.add_argument("--seed", type=int, default=32)
    ap.add_argument("--duration", type=float, default=0, help="stop after N seconds (0 = run until Ctrl-C)")
    args = ap.parse_args(argv)
    args.tag = args.tag or TRACKS[args.track]

    def _stop(_sig, _frm):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, _stop)
    fr = FakeRun(args)
    try:
        fr.run()
    except KeyboardInterrupt:
        pass
    print("fake_run: stopped", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
