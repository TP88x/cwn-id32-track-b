#!/usr/bin/env python3
"""InvoiceFlow · ai/loadgen/summarize.py · B12 · loadgen_raw.jsonl -> summary.json (README "การวัด Serving", track B).

    python3 ai/loadgen/summarize.py                       # ~/hw/results/serving/{loadgen_raw.jsonl, failover_timeline.json}
    python3 ai/loadgen/summarize.py --check-only          # print, do not write summary.json
    python3 ai/loadgen/summarize.py --nginx-log PATH      # + K7/K8 cross-check (default: <dir>/nginx_access.log if present)

Everything is computed from loadgen_raw.jsonl only, with the hw_checker definitions (same code as loadgen.py):
    counted request   t_start in [level_start + 10 s, level_start + 70 s)   (one that ends after the window still counts)
    error             status != 200 · timeout · cannot connect · stream cut before [DONE] · completion_tokens < 2
    error rate        counted errors / counted requests x 100
    ttft_ms           t_first - t_start                       (recomputed from the ISO millisecond times)
    speed_tps         (completion_tokens - 1) / max(t_end - t_first, 0.001), times in seconds
    percentiles       nearest rank on counted successful requests: xs[ceil(q x len(xs)) - 1] · p95 of ttft · p5 of speed
    throughput        counted successful requests / 60 · tokens_per_s = sum of their completion_tokens / 60
    pass              ttft p95 <= 3000 ms AND speed p5 >= 15.0 tok/s AND error rate < 1 %   (problem 03 section 8)
    capacity          largest N whose FIRST run (run = 1) passed; 0 when none passed
    failover          errors and stream_broken by t_start in [0,30) · [30,40) · [40,90) s from t0 (= level_start of
                      the failover run); a request that started before second 30 and was unfinished at stop_utc
                      counts in [30,40); pass = errors of [40,90) == 0. stop_utc comes from failover_timeline.json.

summary.json keys: tag · slo · c1 · c2 · c3 (capacity · levels[n, run, requests, errors, error_rate_pct,
throughput_rps, ttft_p95_ms, speed_p5_tps, tokens_per_s, pass, ...]) · failover (n_users · errors_0_30 · errors_30_40 ·
errors_40_90 · stream_broken_0_30 · stream_broken_30_40 · stream_broken_40_90 · pass, ...).
"""
from __future__ import annotations

import argparse
import gzip
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import loadgen as lg  # noqa: E402

SRC = "summarize"
ALLOWED_UPSTREAMS = {f"127.0.0.1:{p}" for p in lg.GPU0_PORTS + lg.GPU1_PORTS}


def pick_failover(runs: dict, timeline: dict | None):
    """The failover run hw_checker uses = the first one (earliest level_start among config 'failover')."""
    keys = sorted((k for k in runs if k[0] == "failover"), key=lambda k: (runs[k]["level_start"], k[2]))
    if not keys:
        return None, []
    warnings = []
    first = keys[0]
    if len(keys) > 1:
        warnings.append(f"{len(keys)} failover runs in loadgen_raw.jsonl; summary uses the first one {first}")
    if timeline and lg.parse_ms(timeline.get("t0_utc")) != runs[first]["level_start"]:
        warnings.append("failover_timeline.json t0_utc does not match the first failover run in loadgen_raw.jsonl")
    return first, warnings


def expected_levels(first_rows: list[dict]) -> list[int]:
    """The levels the ladder + stop rule should have run, given the pass/fail of the first runs."""
    expect, fails = [], 0
    for n in lg.LADDER:
        expect.append(n)
        hit = next((r for r in first_rows if r["n"] == n), None)
        fails = 0 if (hit and hit["pass"]) else fails + 1
        if fails >= 2:
            break
    return expect


def summarize(raw_path: Path, timeline_path: Path, kw: dict, time_scale: float) -> tuple[dict, list[str]]:
    runs = lg.group_runs(lg.read_raw(raw_path))
    warnings: list[str] = []
    out: dict = {
        "tag": lg.TAG,
        "slo": {
            "ttft_p95_ms": kw["slo_ttft_ms"],
            "speed_p5_tps": kw["slo_speed_tps"],
            "error_rate_pct_lt": float(lg.SLO_ERROR_PCT),
            "max_tokens": lg.MAX_TOKENS,
            "stream": True,
            "percentile": "nearest-rank xs[ceil(q*len(xs))-1] on counted successful requests",
            "ttft_ms": "t_first - t_start (first chunk with answer text)",
            "speed_tps": "(completion_tokens - 1) / max(t_end - t_first, 0.001 s)",
            "error": "status != 200 | timeout | cannot connect | stream cut before [DONE] | completion_tokens < 2",
            "warmup_s": kw["warmup_s"],
            "measure_s": kw["measure_s"],
            "timeout_s": lg.TIMEOUT_S,
            "ladder": list(lg.LADDER),
            "stop_rule": "2 levels in a row miss the SLO, or the ladder ends",
            "source": lg.RAW_NAME,
        },
    }
    for cfg in lg.CONFIGS:
        cap, rows = lg.capacity_of(cfg, runs, **kw)
        first = [r for r in rows if r["run"] == 1]
        # the order the levels ran in must follow the ladder and the stop rule (C3a)
        ran = [r["n"] for r in sorted(first, key=lambda r: r["level_start"])]
        expect = expected_levels(first)
        complete = ran == expect
        if not rows:
            warnings.append(f"{cfg}: no records")
        elif not complete:
            warnings.append(f"{cfg}: levels ran {ran}, the ladder + stop rule expects {expect}")
        best = max((r for r in first if r["pass"]), key=lambda r: r["n"], default=None)
        out[cfg] = {
            "capacity": cap,
            "levels": rows,
            "ladder_complete": complete,
            "levels_expected": expect,
            "at_capacity": {k: best[k] for k in ("n", "ttft_p95_ms", "speed_p5_tps", "throughput_rps", "tokens_per_s",
                                                 "error_rate_pct")} if best else None,
            "peak_throughput_rps": max((r["throughput_rps"] for r in first), default=0.0),
            "peak_tokens_per_s": max((r["tokens_per_s"] for r in first), default=0.0),
        }

    timeline = None
    if timeline_path.exists():
        timeline = json.loads(timeline_path.read_text())
    key, w = pick_failover(runs, timeline)
    warnings += w
    if key is None:
        out["failover"] = None
        warnings.append("failover: no records")
    else:
        g = runs[key]
        t0 = g["level_start"]
        stop = lg.parse_ms(timeline.get("stop_utc")) if timeline else None
        if stop is None:
            stop = t0 + int(lg.FAILOVER_STOP_S * time_scale * 1000)
            warnings.append("failover: no stop_utc in failover_timeline.json -> assumed t0 + 30 s")
        fc = lg.failover_counts(g["records"], t0, stop, scale=time_scale)
        out["failover"] = {
            "n_users": key[1],
            "run": key[2],
            "t0_utc": lg.iso_ms(t0),
            "stop_utc": lg.iso_ms(stop),
            "stop_offset_s": round((stop - t0) / 1000, 3),
            "restart_utc": timeline.get("restart_utc") if timeline else None,
            "stopped_upstreams": timeline.get("stopped_upstreams") if timeline else None,
            "errors_0_30": fc["errors_0_30"],
            "errors_30_40": fc["errors_30_40"],
            "errors_40_90": fc["errors_40_90"],
            "stream_broken_0_30": fc["stream_broken_0_30"],
            "stream_broken_30_40": fc["stream_broken_30_40"],
            "stream_broken_40_90": fc["stream_broken_40_90"],
            "requests_0_30": fc["requests_0_30"],
            "requests_30_40": fc["requests_30_40"],
            "requests_40_90": fc["requests_40_90"],
            "pass": fc["pass"],
        }
        if time_scale != 1.0:
            out["failover"]["time_scale"] = time_scale
        if timeline and timeline.get("n_users") not in (None, key[1]):
            warnings.append(f"failover_timeline.json n_users {timeline.get('n_users')} != records n {key[1]}")
    return out, warnings


# ───────────────────────── K7 / K8 cross-check with nginx_access.log ─────────────────────────


def read_access_log(path: Path) -> dict[str, list[tuple]]:
    """request_id -> [(msec_ms, upstream_addr, status, uri, tag)] from the hw log_format:
    $request_id|$msec|$upstream_addr|$upstream_response_time|$request_time|$status|$request_method|$uri|tag"""
    opener = gzip.open if path.suffix == ".gz" else open
    out: dict[str, list[tuple]] = {}
    with opener(path, "rt", encoding="utf-8", errors="replace") as f:
        for line in f:
            parts = line.rstrip("\n").split("|")
            if len(parts) < 9:
                continue
            rid, msec, addr, status, uri, tag = parts[0], parts[1], parts[2], parts[5], parts[7], parts[-1]
            try:
                ms = int(round(float(msec) * 1000))
            except ValueError:
                continue
            out.setdefault(rid, []).append((ms, addr, status, uri, tag))
    return out


def nginx_check(raw_path: Path, log_path: Path) -> dict:
    log = read_access_log(log_path)
    res = {
        "nginx_log": str(log_path), "records": 0, "with_request_id": 0, "without_request_id": 0,
        "missing_in_log": 0, "seen_more_than_once": 0, "duplicate_in_raw": 0, "x_upstream_mismatch": 0,
        "status_mismatch": 0, "uri_not_chat": 0, "t_end_vs_msec_over_2s": 0, "max_abs_t_end_minus_msec_ms": 0,
        "upstream_not_allowed": 0, "log_tag_mismatch": 0, "examples": [],
    }
    seen: set[str] = set()
    c3_groups: dict[str, int] = {}
    for r in lg.read_raw(raw_path):
        res["records"] += 1
        rid = r.get("request_id")
        if not rid:
            res["without_request_id"] += 1
            continue
        res["with_request_id"] += 1
        if rid in seen:
            res["duplicate_in_raw"] += 1
        seen.add(rid)
        hits = log.get(rid)
        if not hits:
            res["missing_in_log"] += 1
            if len(res["examples"]) < 5:
                res["examples"].append({"missing": rid})
            continue
        if len(hits) > 1:
            res["seen_more_than_once"] += 1
        ms, addr, status, uri, tag = hits[0]
        if tag != lg.TAG:
            res["log_tag_mismatch"] += 1
        if uri != "/v1/chat/completions":
            res["uri_not_chat"] += 1
        if (r.get("x_upstream") or "-") != addr:
            res["x_upstream_mismatch"] += 1
            if len(res["examples"]) < 5:
                res["examples"].append({"request_id": rid, "x_upstream": r.get("x_upstream"), "log": addr})
        if addr != "-" and any(a.strip() not in ALLOWED_UPSTREAMS for a in addr.split(",")):
            res["upstream_not_allowed"] += 1
        if r.get("status") and str(r["status"]) != status:
            res["status_mismatch"] += 1  # info only: a stream cut by NGINX can still be logged as 200
        te = lg.parse_ms(r.get("t_end"))
        if te is not None:
            d = abs(te - ms)
            res["max_abs_t_end_minus_msec_ms"] = max(res["max_abs_t_end_minus_msec_ms"], d)
            if d > 2000:
                res["t_end_vs_msec_over_2s"] += 1
        if r.get("config") == "c3" and status == "200":
            g = lg.upstream_group(addr)
            c3_groups[g] = c3_groups.get(g, 0) + 1
    tot = sum(c3_groups.values())
    res["c3_share_pct"] = {g: round(c * 100 / tot, 2) for g, c in sorted(c3_groups.items())} if tot else {}
    res["k7_ok"] = (res["missing_in_log"] == 0 and res["seen_more_than_once"] == 0 and res["duplicate_in_raw"] == 0
                    and res["x_upstream_mismatch"] == 0 and res["t_end_vs_msec_over_2s"] == 0)
    res["k8_ok"] = res["upstream_not_allowed"] == 0 and (
        not tot or all(res["c3_share_pct"].get(g, 0) >= 20 for g in ("gpu0", "gpu1")))
    return res


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--dir", type=Path, default=lg.DEFAULT_OUT_DIR, help="serving folder (%(default)s)")
    p.add_argument("--raw", type=Path, default=None, help="default <dir>/loadgen_raw.jsonl (.gz accepted)")
    p.add_argument("--timeline", type=Path, default=None, help="default <dir>/failover_timeline.json")
    p.add_argument("--out", type=Path, default=None, help="default <dir>/summary.json")
    lg.slo_args(p)
    p.add_argument("--time-scale", type=float, default=1.0, help="failover edges x this (shortened mock tests only)")
    p.add_argument("--nginx-log", type=Path, default=None, help="cross-check K7/K8 (default <dir>/nginx_access.log)")
    p.add_argument("--no-nginx-check", action="store_true")
    p.add_argument("--check-only", action="store_true", help="print the summary, do not write it")
    p.add_argument("--strict", action="store_true", help="exit 1 when a warning or a K7/K8 problem is found")
    args = p.parse_args(argv)

    raw = args.raw or (args.dir / lg.RAW_NAME)
    out_path = args.out or (args.dir / lg.SUMMARY_NAME)
    if (lg.off_protocol(args) or args.time_scale != 1.0) and lg.is_real_results(out_path.parent) and not args.check_only:
        lg.die("non-protocol --warmup/--measure/--slo-*/--time-scale may not write into ~/hw/results", SRC)
    if not raw.exists() and not raw.with_name(raw.name + ".gz").exists():
        lg.die(f"{raw} not found", SRC)

    summary, warnings = summarize(raw, args.timeline or (args.dir / lg.TIMELINE_NAME), lg.slo_kw(args),
                                  args.time_scale)
    for w in warnings:
        lg.log("warn", src=SRC, msg=w)
    for cfg in lg.CONFIGS:
        s = summary[cfg]
        lg.log("config", src=SRC, config=cfg, capacity=s["capacity"], ladder_complete=s["ladder_complete"],
               levels=[f"n={r['n']} run={r['run']} ttft_p95={r['ttft_p95_ms']} speed_p5={r['speed_p5_tps']} "
                       f"err%={r['error_rate_pct']} rps={r['throughput_rps']} tok/s={r['tokens_per_s']} "
                       f"{'PASS' if r['pass'] else 'FAIL'}" for r in s["levels"]])
    if summary["failover"]:
        lg.log("failover", src=SRC, **summary["failover"])

    bad = bool(warnings)
    log_path = args.nginx_log or (args.dir / "nginx_access.log")
    if not args.no_nginx_check:
        if log_path.exists() or log_path.with_name(log_path.name + ".gz").exists():
            if not log_path.exists():
                log_path = log_path.with_name(log_path.name + ".gz")
            chk = nginx_check(raw, log_path)
            lg.log("nginx_check", src=SRC, **chk)
            bad = bad or not (chk["k7_ok"] and chk["k8_ok"])
        else:
            lg.log("warn", src=SRC, msg=f"{log_path} not found: K7/K8 cross-check skipped")

    if not args.check_only:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = out_path.with_name(out_path.name + ".tmp")
        tmp.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n")
        os.replace(tmp, out_path)
        lg.log("written", src=SRC, path=str(out_path))
    return 1 if (args.strict and bad) else 0


if __name__ == "__main__":
    sys.exit(main())
