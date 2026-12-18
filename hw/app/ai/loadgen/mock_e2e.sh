#!/usr/bin/env bash
# InvoiceFlow · ai/loadgen/mock_e2e.sh · B12 · end-to-end test of loadgen.py + failover.py + summarize.py with mocks.
#
#   bash ai/loadgen/mock_e2e.sh            (root · docker with image nginx:1.27 · node 20+ · python 3.11+ with Pillow · ~4 min)
#   KEEP=1 bash ai/loadgen/mock_e2e.sh     keep the work folder (/tmp/b12-e2e.*) for inspection
#
# Real NGINX = docker nginx:1.27 running B10's ai/serve/nginx/nginx*.conf UNCHANGED (the work folder is mounted at
# /root/hw, the paths inside those files). The container has its own network namespace (--network none) and the
# streaming mock replicas (ai/loadgen/mock_vllm.js) and loadgen run inside it with nsenter, so 127.0.0.1:8080 / 8001 /
# 8002 never clash with anything else on this machine. Pid files follow ai/serve/start.sh (RUN_DIR/vllm_<port>.pid,
# RUN_DIR/seqs_<port>), so stopping replicas and the failover stop use the real `start.sh stop|kill`.
# Windows are shortened (warm-up 2 s + measure 4 s per level, failover x0.2 = 18 s, stop at 6 s) and everything is
# written to the work folder, never to ~/hw/results. The README ladder and the SLO (TTFT p95 <= 3000 ms, speed p5 >=
# 15 tok/s, errors < 1 %) are NOT changed. Mock: 16 tokens (short answers keep several requests inside the short
# window), prefill 40 ms, token time 15 ms x (1 + running / 64):
#   c1   8001 --max-num-seqs 1   -> queueing: n=16 and n=32 miss the TTFT SLO (~4 s) -> stop rule -> capacity 8
#   c2   8001 --max-num-seqs 256 -> n=256 / 512 run at ~12.5 tok/s < 15 -> capacity 128 (whole ladder)
#   c3   8001 + 8002, 256 each   -> n=512 fails, capacity 256 -> failover N_f = 128, 8002 killed at 6 s
# Then summarize.py --strict (K7 request_id 1:1 + x_upstream + |t_end - $msec| <= 2 s · K8 ports and >= 20 % per GPU)
# and the assertions at the end (ORDER rule per user, capacities, failover buckets + stream_broken, timeline,
# nginx_error.log).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP="$(cd "$HERE/../.." && pwd)"
PY="${PYTHON:-python3}"
TAG="hw-32b-xp4xcb"
WORK="$(mktemp -d /tmp/b12-e2e.XXXXXX)"
HWD="$WORK/hw"
SERV="$HWD/results/serving"
export HW_DIR="$HWD" RUN_DIR="$HWD/run" LOG_DIR="$HWD/logs/serve"   # read by ai/serve/start.sh and loadgen.py
NGX="b12-e2e-nginx-$$"
W=2; M=4; SCALE=0.2
export MOCK_TOKENS=16 MOCK_TPOT_MS=15 MOCK_SLOWDOWN_AT=64 MOCK_PREFILL_MS=40   # read by mock_vllm.js
NPID=""

say() { printf '{"ts":"%s","tag":"%s","src":"mock_e2e","msg":"%s"}\n' "$(date -u +%Y-%m-%dT%H:%M:%S.%3NZ)" "$TAG" "$*"; }

cleanup() {
  for f in "$RUN_DIR"/vllm_*.pid; do [ -f "$f" ] && kill -9 -- "-$(cat "$f")" 2>/dev/null || true; done
  docker rm -f "$NGX" >/dev/null 2>&1 || true
  if [ "${KEEP:-0}" = 1 ]; then say "kept $WORK"; else rm -rf "$WORK"; fi
}
trap cleanup EXIT

[ "$(id -u)" = 0 ] || { say "needs root (nsenter into the NGINX container network namespace)"; exit 2; }
docker image inspect nginx:1.27 >/dev/null 2>&1 || { say "docker image nginx:1.27 not found (docker pull nginx:1.27)"; exit 2; }

mkdir -p "$SERV" "$HWD/secrets" "$RUN_DIR" "$LOG_DIR" "$HWD/hidden_eval"
KEY="e2e-$(head -c 9 /dev/urandom | od -An -tx1 | tr -d ' \n')"   # throw-away key of this test only
printf 'AI_API_KEY=%s\n' "$KEY" > "$HWD/secrets/ai_key.env"
printf 'set $expected_key "Bearer %s";\n' "$KEY" > "$HWD/secrets/apikey.conf"   # what start.sh nginx writes
chmod 600 "$HWD/secrets/"*
export E2E_KEY="$KEY"

# fake hidden_eval: 26 JPEG pages + manifest.csv (sha256 checked; loadgen resizes them to long side 1280)
"$PY" - "$HWD/hidden_eval" <<'EOF'
import hashlib, io, os, sys
from PIL import Image, ImageDraw
d = sys.argv[1]
rows = []
for i in range(26):
    iid = hashlib.sha256(f"e2e{i}".encode()).hexdigest()[:8]
    im = Image.new("RGB", (1240, 1754), "white")
    ImageDraw.Draw(im).text((100, 100 + 20 * i), f"Invoice no: {40000000 + i}", fill="black")
    buf = io.BytesIO(); im.save(buf, "JPEG", quality=85); data = buf.getvalue()
    open(os.path.join(d, iid + ".jpg"), "wb").write(data)
    rows.append(f"{iid},{hashlib.sha256(data).hexdigest()}")
open(os.path.join(d, "manifest.csv"), "w").write("id,sha256\n" + "\n".join(rows) + "\n")
EOF

innet() { nsenter -t "$NPID" -n "$@"; }

nginx_use() {  # c1|c2|c3 -> as start.sh nginx <cfg>: copy to nginx_active.conf, nginx -t, start or reload (one log file)
  local src="$APP/ai/serve/nginx/nginx.conf"
  [ "$1" = c3 ] || src="$APP/ai/serve/nginx/nginx_$1.conf"
  cp "$src" "$RUN_DIR/nginx_active.conf"
  if [ -n "$NPID" ]; then
    docker exec "$NGX" nginx -t -q -c /root/hw/run/nginx_active.conf
    docker exec "$NGX" nginx -c /root/hw/run/nginx_active.conf -s reload
  else
    docker run -d --name "$NGX" --network none -v "$HWD:/root/hw" nginx:1.27 \
      nginx -g 'daemon off;' -c /root/hw/run/nginx_active.conf >/dev/null
    NPID="$(docker inspect -f '{{.State.Pid}}' "$NGX")"
  fi
  sleep 1.5
  say "nginx $1 ($(basename "$src"))"
}

start_mock() {  # port max_num_seqs -> one mock replica in the NGINX netns, pid file like start.sh (pgid = pid)
  local port=$1 seqs=$2 i
  echo "$seqs" > "$RUN_DIR/seqs_$port"
  rm -f "$RUN_DIR/vllm_$port.pid"
  PORT=$port MOCK_API_KEY="$KEY" MOCK_MAX_SEQS=$seqs MOCK_PID_FILE="$RUN_DIR/vllm_$port.pid" \
    nsenter -t "$NPID" -n setsid node "$HERE/mock_vllm.js" >> "$LOG_DIR/mock_$port.log" 2>&1 < /dev/null &
  for i in $(seq 1 50); do
    [ -f "$RUN_DIR/vllm_$port.pid" ] && [ "$(innet curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/health")" = 200 ] && break
    sleep 0.1
  done
  [ -f "$RUN_DIR/vllm_$port.pid" ] || { say "mock on $port did not start"; exit 1; }
  say "mock replica 127.0.0.1:$port max_num_seqs=$seqs pid=$(cat "$RUN_DIR/vllm_$port.pid")"
}

nginx_use c1   # the container (and its network namespace) exists from here on
LG=(nsenter -t "$NPID" -n "$PY" "$HERE/loadgen.py" --eval-dir "$HWD/hidden_eval" --out-dir "$SERV"
    --key-file "$HWD/secrets/ai_key.env" --warmup "$W" --measure "$M" --no-phase-check)

# ── c1: 1 replica, --max-num-seqs 1
start_mock 8001 1
# negative: wrong key -> preflight 401 -> nothing written
if AI_API_KEY=wrong-key "${LG[@]}" --config c1 > "$WORK/neg_key.log" 2>&1; then say "FAIL: ran with a wrong key"; exit 1; fi
grep -q '401' "$WORK/neg_key.log" || { say "FAIL: wrong key not reported as 401"; cat "$WORK/neg_key.log"; exit 1; }
[ ! -s "$SERV/loadgen_raw.jsonl" ] || { say "FAIL: wrong-key run wrote records"; exit 1; }
"${LG[@]}" --config c1
# ── c2: 1 replica, --max-num-seqs 256
bash "$APP/ai/serve/start.sh" stop 8001 > /dev/null
start_mock 8001 256
nginx_use c2
"${LG[@]}" --config c2
# ── c3: 2 replicas
start_mock 8002 256
# negative: NGINX still on c2 -> the c3 preflight must refuse and write nothing
before=$(wc -l < "$SERV/loadgen_raw.jsonl")
if "${LG[@]}" --config c3 > "$WORK/neg_c3.log" 2>&1; then say "FAIL: c3 ran while NGINX was on c2"; exit 1; fi
[ "$(wc -l < "$SERV/loadgen_raw.jsonl")" = "$before" ] || { say "FAIL: refused c3 run wrote records"; exit 1; }
nginx_use c3
"${LG[@]}" --config c3
# ── failover: N_f from the c3 capacity · real `start.sh kill gpu1` at 6 s · restart after 18 s
RESTART="PORT=8002 MOCK_API_KEY=\"\$E2E_KEY\" MOCK_MAX_SEQS=256 MOCK_PID_FILE=$RUN_DIR/vllm_8002.pid \
setsid node $HERE/mock_vllm.js >> $LOG_DIR/mock_8002.log 2>&1 < /dev/null & sleep 1"
innet "$PY" "$HERE/failover.py" --eval-dir "$HWD/hidden_eval" --out-dir "$SERV" --key-file "$HWD/secrets/ai_key.env" \
  --warmup "$W" --measure "$M" --time-scale "$SCALE" --no-phase-check --nginx-tz utc --restart-cmd "$RESTART"
# negative: a second failover run is refused (hw_checker uses the first one)
if innet "$PY" "$HERE/failover.py" --eval-dir "$HWD/hidden_eval" --out-dir "$SERV" --key-file "$HWD/secrets/ai_key.env" \
     --warmup "$W" --measure "$M" --time-scale "$SCALE" --no-phase-check > "$WORK/neg_fo.log" 2>&1; then
  say "FAIL: a second failover run was allowed"; exit 1
fi
# ── summary + K7/K8 cross-check against the real nginx_access.log
"$PY" "$HERE/summarize.py" --dir "$SERV" --warmup "$W" --measure "$M" --time-scale "$SCALE" --strict

"$PY" - "$HERE" "$SERV" "$HWD/hidden_eval/manifest.csv" "$SCALE" <<'EOF'
import csv, json, re, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import loadgen as lg
serv, manifest, scale = Path(sys.argv[2]), Path(sys.argv[3]), float(sys.argv[4])
fails = []
def check(ok, msg):
    print(("PASS " if ok else "FAIL ") + msg, flush=True)
    if not ok:
        fails.append(msg)

recs = list(lg.read_raw(serv / "loadgen_raw.jsonl"))
order = lg.make_order([r["id"] for r in csv.DictReader(open(manifest))])
seq = {}
for r in recs:
    seq.setdefault((r["config"], r["n"], r["run"], r["user"]), []).append(r)
bad = 0
for (cfg, n, run, u), rs in seq.items():
    rs.sort(key=lambda r: r["t_start"])
    bad += sum(1 for j, r in enumerate(rs) if r["item_id"] != order[(u + j) % len(order)])
check(bad == 0, f"user u request j sends ORDER[(u + j) % len] ({len(recs)} records, {len(seq)} user runs)")
check(all(r["tag"] == lg.TAG for r in recs), "every record has tag hw-32b-xp4xcb")
check(all(r["request_id"] and re.fullmatch(r"[0-9a-f]{32}", r["request_id"]) for r in recs if r["status"]),
      "request_id = 32 hex whenever NGINX answered")
check(len({r["request_id"] for r in recs if r["request_id"]}) == sum(1 for r in recs if r["request_id"]), "request_id unique")
check(all((r["error"] is None) == (not lg.is_error(r)) for r in recs), "error is null <=> success (README track B rule)")
check(all(r["ttft_ms"] == lg.rec_ttft(r) for r in recs), "ttft_ms = t_first - t_start on the stored times")
check(all(r["speed_tps"] is None or abs(r["speed_tps"] - lg.rec_speed(r)) < 1e-3 for r in recs), "speed_tps recomputes")
check(all(r["model"] == "invoiceflow-lora" for r in recs), "model invoiceflow-lora")
ok = [r for r in recs if not lg.is_error(r)]
check(ok and all(r["completion_tokens"] == 16 for r in ok), "completion_tokens from the usage chunk (16)")

s = json.load(open(serv / "summary.json"))
caps = {c: s[c]["capacity"] for c in lg.CONFIGS}
check(caps == {"c1": 8, "c2": 128, "c3": 256}, f"capacities {caps} == c1 8 · c2 128 · c3 256")
check([l["n"] for l in s["c1"]["levels"]] == [1, 2, 4, 8, 16, 32], "c1: 2 failing levels (16, 32) -> stop rule")
check(len(s["c2"]["levels"]) == 10 and len(s["c3"]["levels"]) == 10, "c2 / c3: whole ladder 1..512")
check(all(s[c]["ladder_complete"] for c in lg.CONFIGS), "ladder + stop rule respected for c1 c2 c3")
c1_16 = s["c1"]["levels"][4]
check(c1_16["ttft_p95_ms"] > 3000 and c1_16["speed_p5_tps"] > 15, f"c1 n=16 fails on TTFT ({c1_16['ttft_p95_ms']} ms)")
c2_256 = s["c2"]["levels"][8]
check(c2_256["speed_p5_tps"] < 15 and c2_256["ttft_p95_ms"] < 3000, f"c2 n=256 fails on speed ({c2_256['speed_p5_tps']} tok/s)")
c3_256 = s["c3"]["levels"][8]
check(c3_256["pass"] and c3_256["per_gpu_ok"].get("gpu0", 0) > 0 and c3_256["per_gpu_ok"].get("gpu1", 0) > 0,
      f"c3 n=256 passes on both GPU groups {c3_256['per_gpu_ok']}")
fo = s["failover"]
check(fo and fo["n_users"] == 128, "failover N_f = max(1, floor(256 x 0.5)) = 128")
check(fo["pass"] and fo["errors_40_90"] == 0 and fo["stream_broken_40_90"] == 0,
      f"failover errors 0-30/30-40/40-90 = {fo['errors_0_30']}/{fo['errors_30_40']}/{fo['errors_40_90']}")
check(fo["stream_broken_30_40"] > 0 and fo["errors_0_30"] == 0,
      f"streams cut by the kill are stream_broken in [30,40): {fo['stream_broken_30_40']}")
tl = json.load(open(serv / "failover_timeline.json"))
for k in ("tag", "t0_utc", "stop_utc", "restart_utc", "stopped_upstreams", "n_users"):
    check(tl.get(k) is not None, f"failover_timeline.json has {k}")
off = (lg.parse_ms(tl["stop_utc"]) - lg.parse_ms(tl["t0_utc"])) / 1000
check(abs(off - 30 * scale) <= 2 * scale, f"stop at {off:.3f} s (30 s x {scale} +- 2 s x {scale})")
check(lg.parse_ms(tl["restart_utc"]) >= lg.parse_ms(tl["t0_utc"]) + 90_000 * scale, "restart only after the 90 s")
check(tl["stopped_upstreams"] == ["127.0.0.1:8002"] and not tl["still_up_after_stop"] and tl["stop_exit_code"] == 0,
      "start.sh kill gpu1 stopped 127.0.0.1:8002")
check(tl["n_users"] == fo["n_users"] and tl["t0_utc"] == fo["t0_utc"], "timeline n_users / t0 = records")
after = [r for r in recs if r["config"] == "failover" and lg.parse_ms(r["t_start"]) > lg.parse_ms(tl["stop_done_utc"]) + 200]
check(after and all(lg.upstream_group(r["x_upstream"]) == "gpu0" for r in after if not lg.is_error(r)),
      f"after the stop only GPU 0 answers ({len(after)} requests)")
retried = [r["x_upstream"] for r in recs if r["x_upstream"] and "," in r["x_upstream"]]
print(f"INFO X-Upstream with a retry (kept as sent): {len(retried)} e.g. {retried[:1]} "
      "(0 is normal: max_fails=1 marks 8002 down at the first cut stream, fail_timeout 30 s > the 18 s test)")
err_lines = [l for l in open(serv / "nginx_error.log") if "127.0.0.1:8002" in l]
check(bool(err_lines), f"nginx_error.log names 127.0.0.1:8002 ({len(err_lines)} lines), e.g. {err_lines[0][:150] if err_lines else ''}")
print("RESULT", "PASS" if not fails else f"FAIL {len(fails)}")
sys.exit(1 if fails else 0)
EOF
say "mock e2e PASS"
