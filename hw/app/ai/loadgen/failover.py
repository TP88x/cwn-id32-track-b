#!/usr/bin/env python3
"""InvoiceFlow · ai/loadgen/failover.py · B12 · Failover test on config c3 (README "การวัด Serving" -> Failover, track B).

Run ON THE RENTED NODE after the c3 ladder, with config c3 still up (start.sh c3 + start.sh nginx c3):

    echo failover > ~/hw/PHASE
    python3 ai/loadgen/failover.py            # N_f from the c3 capacity in loadgen_raw.jsonl
    python3 ai/loadgen/summarize.py

What it does (README table · DESIGN 9.3):
    users     N_f = max(1, floor(capacity of c3 x 0.5)) closed-loop streaming users, think time 0, same ORDER rule and
              the same request as loadgen.py (stream: true · include_usage · max_tokens 256 · temperature 0)
    time      90 s, no warm-up; second 0 = t0 = when the users start (= level_start of the records)
    stop      at second 30 the vLLM replica of GPU group 1 (127.0.0.1:8002) is stopped all at once:
              `bash ai/serve/start.sh kill gpu1` (B10: SIGKILL of the whole process group, API server + EngineCore,
              then it waits until GPU 1 memory is released) · it stays down until the 90 s are over
    restart   after the 90 s (and after the last in-flight request) `bash ai/serve/start.sh start 8002`
              (--no-restart to skip)
    records   appended to loadgen_raw.jsonl with config "failover", n = N_f (one line per request, as in loadgen.py;
              streams cut by the stop have stream_broken = true)
    timeline  failover_timeline.json: tag · t0_utc · stop_utc · restart_utc · stopped_upstreams · n_users (+ details);
              written at t0, right after the stop and again after the restart
    checks    errors and stream_broken by t_start in [0,30) · [30,40) · [40,90) (pass = 0 errors in [40,90)) ·
              whether nginx_error.log names 127.0.0.1:8002 within 10 s after stop_utc (K11) · GPU 1 memory from
              nvidia-smi once a second (when present) to show it dropped within 15 s of the stop
"""
from __future__ import annotations

import argparse
import asyncio
import calendar
import json
import math
import os
import re
import shutil
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import loadgen as lg  # noqa: E402

SRC = "failover"


def write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    os.replace(tmp, path)


async def port_open(port: int, timeout: float = 0.5) -> bool:
    try:
        _, w = await asyncio.wait_for(asyncio.open_connection("127.0.0.1", port), timeout)
        w.close()
        return True
    except (OSError, asyncio.TimeoutError):
        return False


async def run_cmd(cmd: str) -> tuple[int, str]:
    proc = await asyncio.create_subprocess_shell(cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
    out, _ = await proc.communicate()
    return proc.returncode, out.decode("utf-8", "replace").strip()


async def gpu_mem_sampler(stop: asyncio.Event, out: list, gpu: int = 1, every_s: float = 1.0) -> None:
    """[epoch_ms, memory.used MiB of GPU `gpu`] once a second (nothing when nvidia-smi is missing)."""
    if not shutil.which("nvidia-smi"):
        return
    cmd = ["nvidia-smi", f"--id={gpu}", "--query-gpu=memory.used", "--format=csv,noheader,nounits"]
    while not stop.is_set():
        t = lg.now_ms()
        try:
            proc = await asyncio.create_subprocess_exec(*cmd, stdout=asyncio.subprocess.PIPE,
                                                        stderr=asyncio.subprocess.DEVNULL)
            data, _ = await asyncio.wait_for(proc.communicate(), 5)
            out.append([t, int(float(data.decode().strip().splitlines()[0]))])
        except Exception:  # noqa: BLE001
            pass
        try:
            await asyncio.wait_for(stop.wait(), max(0.05, every_s - (lg.now_ms() - t) / 1000))
        except asyncio.TimeoutError:
            pass


def mem_drop(samples: list, stop_ms: int | None) -> dict:
    """Last GPU 1 sample before the stop vs the first sample after it that is below half of it."""
    if not samples or stop_ms is None:
        return {"samples": len(samples)}
    before = [m for t, m in samples if t <= stop_ms]
    res = {"samples": len(samples), "mem_before_stop_mib": before[-1] if before else None,
           "mem_min_after_stop_mib": min((m for t, m in samples if t > stop_ms), default=None)}
    if before:
        for t, m in samples:
            if t > stop_ms and m < before[-1] * 0.5:
                res.update(drop_utc=lg.iso_ms(t), drop_offset_s=round((t - stop_ms) / 1000, 3), drop_to_mib=m)
                break
    return res


def error_log_check(path: Path, stop_ms: int, addrs: list[str], tz: str) -> dict:
    """K11: a line of nginx_error.log that names a stopped upstream within 10 s after the stop (1 s slack because
    error_log has whole seconds). NGINX writes the local time of the node (set --nginx-tz utc when TZ is UTC)."""
    res = {"error_log": str(path), "found": False, "lines_in_window": 0, "first_line": None}
    if not path.exists():
        res["note"] = "file not found"
        return res
    pat = re.compile(r"^(\d{4}/\d{2}/\d{2} \d{2}:\d{2}:\d{2}) \[(\w+)\]")
    lo, hi = stop_ms - 1000, stop_ms + 10_000
    with open(path, encoding="utf-8", errors="replace") as f:
        for line in f:
            m = pat.match(line)
            if not m or not any(a in line for a in addrs):
                continue
            dt = datetime.strptime(m.group(1), "%Y/%m/%d %H:%M:%S")
            sec = (calendar.timegm(dt.timetuple()) if tz == "utc" else time.mktime(dt.timetuple()))
            ms = int(sec * 1000)
            if lo <= ms <= hi:
                res["lines_in_window"] += 1
                if not res["found"]:
                    res["found"] = True
                    res["first_line"] = line.strip()[:300]
                    res["first_offset_s"] = round((ms - stop_ms) / 1000, 3)
    return res


def n_users_from_capacity(raw: Path, kw: dict) -> tuple[int | None, int]:
    runs = lg.group_runs(r for r in lg.read_raw(raw) if r.get("config") == "c3")
    if not runs:
        return None, 1
    cap, _ = lg.capacity_of("c3", runs, **kw)
    return cap, max(1, math.floor(cap * 0.5))


async def run_failover(args, target, items, sink, n_users: int, run: int, gpu1_ports: list[int],
                       timeline: dict, timeline_path: Path, mem: list) -> tuple[int, list[dict], dict]:
    scale = args.time_scale
    stop_after_ms = int(round(lg.FAILOVER_STOP_S * scale * 1000))
    addrs = [f"127.0.0.1:{p}" for p in gpu1_ports]
    ports = " ".join(map(str, gpu1_ports))

    async def stopper(level_start: int) -> dict:
        timeline["t0_utc"] = lg.iso_ms(level_start)  # t0 = the moment the users start
        write_json(timeline_path, timeline)
        await asyncio.sleep(max(0.0, (level_start + stop_after_ms - lg.now_ms()) / 1000))
        cmd = args.stop_cmd.format(ports=ports, start_sh=args.start_sh)
        stop_ms = lg.now_ms()
        task = asyncio.create_task(run_cmd(cmd))
        timeline.update(stop_utc=lg.iso_ms(stop_ms), stop_offset_s=round((stop_ms - level_start) / 1000, 3),
                        stopped_upstreams=addrs, stop_cmd=cmd)
        write_json(timeline_path, timeline)
        lg.log("stop", src=SRC, stop_utc=timeline["stop_utc"], offset_s=timeline["stop_offset_s"], cmd=cmd)
        rc, output = await task
        done_ms = lg.now_ms()
        still = [p for p in gpu1_ports if await port_open(p)]
        timeline.update(stop_done_utc=lg.iso_ms(done_ms), stop_exit_code=rc, stop_output=output[-2000:],
                        still_up_after_stop=[f"127.0.0.1:{p}" for p in still])
        write_json(timeline_path, timeline)
        lg.log("stopped", src=SRC, done_utc=timeline["stop_done_utc"], took_ms=done_ms - stop_ms, exit_code=rc,
               still_up=timeline["still_up_after_stop"])
        if rc != 0 or still:
            lg.log("warn", src=SRC, msg=f"stop command exit {rc}; ports still accepting connections: {still}")
        return {"stop_ms": stop_ms}

    sampler_stop = asyncio.Event()
    sampler = asyncio.create_task(gpu_mem_sampler(sampler_stop, mem, gpu=1))
    try:
        return await lg.run_level(
            config="failover", n=n_users, run=run, duration_s=lg.FAILOVER_DURATION_S * scale, target=target,
            items=items, sink=sink, timeout_s=args.timeout, side_task=stopper,
        )
    finally:
        sampler_stop.set()
        await sampler


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0], formatter_class=argparse.RawDescriptionHelpFormatter)
    lg.common_args(p)
    lg.slo_args(p)  # the window / SLO used to recompute the c3 capacity
    p.add_argument("--n-users", type=int, default=None, help="override N_f (default max(1, floor(c3 capacity x 0.5)))")
    p.add_argument("--gpu1-ports", default=None, help="GPU 1 ports (default 8002)")
    p.add_argument("--start-sh", type=Path, default=lg.START_SH)
    p.add_argument("--stop-cmd", default="bash {start_sh} kill gpu1",
                   help="shell template run at second 30 ({start_sh} {ports}) (%(default)s)")
    p.add_argument("--restart-cmd", default="bash {start_sh} start {ports}", help="shell template ({ports})")
    p.add_argument("--no-restart", action="store_true", help="leave GPU 1 down after the test")
    p.add_argument("--nginx-error-log", type=Path, default=None, help="default <out-dir>/nginx_error.log")
    p.add_argument("--nginx-tz", choices=("local", "utc"), default="local", help="time zone of error_log lines")
    p.add_argument("--time-scale", type=float, default=1.0, help="90 s / 30 s x this (mock tests only)")
    args = p.parse_args(argv)

    out_dir: Path = args.out_dir
    raw = out_dir / lg.RAW_NAME
    timeline_path = out_dir / lg.TIMELINE_NAME
    if (args.time_scale != 1.0 or lg.off_protocol(args) or args.timeout != lg.TIMEOUT_S) \
            and lg.is_real_results(out_dir) and not args.force:
        lg.die("--time-scale/--warmup/--measure/--slo-*/--timeout are for mock tests: use --out-dir outside "
               "~/hw/results", SRC)
    if not args.no_phase_check:
        lg.check_phase("failover", SRC)

    cap, n_rule = n_users_from_capacity(raw, lg.slo_kw(args))
    if args.n_users is not None:
        n_users = args.n_users
        if cap is not None and n_users != n_rule:
            lg.log("warn", src=SRC, msg=f"--n-users {n_users} but the README rule gives {n_rule} (c3 capacity {cap})")
    elif cap is None:
        lg.die(f"no c3 records in {raw}: run the c3 ladder first, or pass --n-users", SRC)
    else:
        n_users = n_rule
    if n_users < 1:
        lg.die("n_users must be >= 1", SRC)

    old = lg.run_counter(raw)
    previous = sum(v for (cfg, _), v in old.items() if cfg == "failover")
    if previous and not args.force:
        lg.die(f"loadgen_raw.jsonl already has {previous} failover run(s); hw_checker uses the first one "
               "(--force to add another run anyway)", SRC)
    run = old.get(("failover", n_users), 0) + 1

    gpu1 = [int(x) for x in args.gpu1_ports.split(",")] if args.gpu1_ports else list(lg.GPU1_PORTS)
    gpu1_up = [port for port in gpu1 if lg.health(port)]
    gpu0_up = [port for port in lg.GPU0_PORTS if lg.health(port)]
    lg.log("upstreams", src=SRC, gpu0_up=gpu0_up, gpu1_up=gpu1_up)
    if (not gpu1_up or not gpu0_up) and not args.force:
        lg.die("failover needs config c3: 127.0.0.1:8001 and 127.0.0.1:8002 both up (start.sh c3)", SRC)

    loop_kind = lg.use_uvloop()
    target, items = lg.prepare(args, SRC)
    mem: list = []

    async def go():
        if not args.no_preflight:
            res = await lg.preflight(target, items, "c3", args.timeout)
            lg.log("preflight", src=SRC, ok=res["ok"], status=res["status"], request_id=res["request_id"],
                   upstreams_seen=res["upstreams_seen"], error=res["error"],
                   note="GET /v1/models through NGINX, not written to loadgen_raw.jsonl")
            if not res["ok"] and not args.force:
                lg.die("preflight through NGINX failed", SRC)
        timeline = {"tag": lg.TAG, "t0_utc": None, "stop_utc": None, "restart_utc": None,
                    "stopped_upstreams": [f"127.0.0.1:{p}" for p in gpu1], "n_users": n_users,
                    "config": "failover", "run": run, "capacity_c3": cap,
                    "n_users_rule": "max(1, floor(capacity_c3 * 0.5))", "model": items.model,
                    "duration_s": lg.FAILOVER_DURATION_S * args.time_scale,
                    "stop_at_s": lg.FAILOVER_STOP_S * args.time_scale}
        if args.time_scale != 1.0:
            timeline["time_scale"] = args.time_scale
        lg.log("start", src=SRC, n_users=n_users, run=run, url=args.url, loop=loop_kind,
               duration_s=timeline["duration_s"], stop_at_s=timeline["stop_at_s"], gpu1=gpu1)
        sink = lg.Sink(raw)
        try:
            t0, recs, info = await run_failover(args, target, items, sink, n_users, run, gpu1, timeline,
                                                timeline_path, mem)
        finally:
            sink.close()
        timeline["end_utc"] = lg.iso_ms(lg.now_ms())
        stop_ms = lg.parse_ms(timeline["stop_utc"])
        fc = lg.failover_counts(recs, t0, stop_ms, scale=args.time_scale)
        timeline["gpu1_memory"] = mem_drop(mem, stop_ms)
        timeline["counts"] = {k: v for k, v in fc.items()}
        lg.log("result", src=SRC, t0_utc=lg.iso_ms(t0), stop_utc=timeline["stop_utc"], n_users=n_users, **fc,
               loop_lag_max_ms=info["loop_lag_max_ms"], gpu1_memory=timeline["gpu1_memory"])
        write_json(timeline_path, timeline)
        return stop_ms

    stop_ms = asyncio.run(go())
    timeline = json.loads(timeline_path.read_text())

    if not args.no_restart:
        cmd = args.restart_cmd.format(ports=" ".join(map(str, gpu1)), start_sh=args.start_sh)
        restart_ms = lg.now_ms()
        timeline.update(restart_utc=lg.iso_ms(restart_ms), restart_cmd=cmd)
        write_json(timeline_path, timeline)
        lg.log("restart", src=SRC, restart_utc=timeline["restart_utc"], cmd=cmd)
        rc = subprocess.run(cmd, shell=True).returncode
        timeline.update(restart_exit_code=rc, restart_done_utc=lg.iso_ms(lg.now_ms()))
        write_json(timeline_path, timeline)
        lg.log("restarted", src=SRC, exit_code=rc, done_utc=timeline["restart_done_utc"])

    chk = error_log_check(args.nginx_error_log or (out_dir / "nginx_error.log"), stop_ms,
                          timeline["stopped_upstreams"], args.nginx_tz)
    lg.log("error_log_check", src=SRC, **chk)
    lg.log("done", src=SRC, timeline=str(timeline_path), next="python3 ai/loadgen/summarize.py")
    return 0


if __name__ == "__main__":
    sys.exit(main())
