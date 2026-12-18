#!/usr/bin/env bash
# InvoiceFlow · ai/serve/start.sh · B10 · start / stop the vLLM replicas and NGINX on the rented node (DESIGN 9.1 · 9.2)
#
#   start.sh [c3]              2 replicas: GPU 0 -> 127.0.0.1:8001 (CUDA_VISIBLE_DEVICES=0)
#                                          GPU 1 -> 127.0.0.1:8002 (CUDA_VISIBLE_DEVICES=1)   --max-num-seqs 256 both
#   start.sh c1                1 replica on GPU 0 port 8001 · --max-num-seqs 1
#   start.sh c2                1 replica on GPU 0 port 8001 · --max-num-seqs 256 (Continuous Batching)
#   start.sh start <port>..    start single replicas (8001 -> GPU 0 · 8002 -> GPU 1) · MAX_NUM_SEQS (256)
#   start.sh stop [all|gpu0|gpu1|8001|8002]   SIGTERM the process group (API server + EngineCore), SIGKILL after
#                              STOP_GRACE s, then wait until the GPU memory is released
#   start.sh kill [gpu1|8002|..]  sudden stop (SIGKILL at once) · failover test at second 30: start.sh kill gpu1
#   start.sh wait [port..]     healthcheck: wait until /health = 200 and /v1/models lists both model names
#   start.sh status            process · /health · served models of 8001 and 8002 · nvidia-smi
#   start.sh nginx <c1|c2|c3>  write the key include from KEY_FILE, nginx -t, then start NGINX or reload it
#                              (the running master always reads $RUN_DIR/nginx_active.conf -> switching c1/c2/c3 is a
#                              reload and the access log stays one continuous file)
#   start.sh nginx-stop
#   start.sh check             through NGINX :8080 -> no key 401 · key 200 · 1 short chat with the base model name
#                              (Baseline) and 1 with invoiceflow-lora (trained) · prints X-Upstream of each
#
# Every replica serves 2 model names (one process, same weights):
#   Qwen/Qwen3-VL-2B-Instruct  base model without adapter = Baseline (no --served-model-name -> the HF id is the name)
#   invoiceflow-lora           base model + LoRA adapter   (--enable-lora --lora-modules invoiceflow-lora=$ADAPTER)
#
# Environment (all optional):
#   KEY_FILE (/root/hw/secrets/ai_key.env, chmod 600, never committed) - one line AI_API_KEY=<key>  (or AI_API_KEY in env)
#   BASE_MODEL (Qwen/Qwen3-VL-2B-Instruct) · ADAPTER (/root/hw/results/train/weights/adapter) · LORA_NAME (invoiceflow-lora)
#   MAX_LORA_RANK (16) · MAX_NUM_SEQS (256) · GPU_MEM_UTIL (0.90) · MAX_MODEL_LEN (4096) · VLLM_EXTRA_ARGS
#   VLLM_BIN (vllm) · VLLM_REQUIRE_KEY (1: replicas also check the key, given via env VLLM_API_KEY, never on argv)
#   HW_DIR (/root/hw) · RUN_DIR ($HW_DIR/run) · LOG_DIR ($HW_DIR/logs/serve) · HEALTH_TIMEOUT (1200 s) · STOP_GRACE (5 s)
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HW="${HW_DIR:-/root/hw}"
KEY_FILE="${KEY_FILE:-$HW/secrets/ai_key.env}"
KEY_CONF="$HW/secrets/apikey.conf"                 # path is fixed inside nginx*.conf (DESIGN 9.2)
RUN_DIR="${RUN_DIR:-$HW/run}"
LOG_DIR="${LOG_DIR:-$HW/logs/serve}"
SERVING_DIR="$HW/results/serving"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-1200}"
STOP_GRACE="${STOP_GRACE:-5}"
VLLM_BIN="${VLLM_BIN:-vllm}"
VLLM_REQUIRE_KEY="${VLLM_REQUIRE_KEY:-1}"
BASE_MODEL="${BASE_MODEL:-Qwen/Qwen3-VL-2B-Instruct}"
LORA_NAME="${LORA_NAME:-invoiceflow-lora}"
ADAPTER="${ADAPTER:-$HW/results/train/weights/adapter}"
MAX_LORA_RANK="${MAX_LORA_RANK:-16}"
GPU_MEM_UTIL="${GPU_MEM_UTIL:-0.90}"
MAX_MODEL_LEN="${MAX_MODEL_LEN:-4096}"
NGINX_URL="${NGINX_URL:-http://127.0.0.1:8080}"
TAG="hw-32b-xp4xcb"
ALL_PORTS="8001 8002"

say() { printf '{"ts":"%s","tag":"%s","src":"start.sh","msg":"%s"}\n' "$(date -u +%Y-%m-%dT%H:%M:%S.%3NZ)" "$TAG" "$*"; }
die() { say "ERROR $*"; exit 1; }

load_key() {
  if [ -z "${AI_API_KEY:-}" ]; then
    [ -f "$KEY_FILE" ] || die "no AI_API_KEY in env and no key file $KEY_FILE (one line AI_API_KEY=...; chmod 600)"
    set -a; . "$KEY_FILE"; set +a
    [ -n "${AI_API_KEY:-}" ] || die "$KEY_FILE has no AI_API_KEY"
  fi
  # the key is written into an NGINX string -> no quotes, $, spaces or ; allowed
  [[ "$AI_API_KEY" =~ ^[A-Za-z0-9._~+/=-]+$ ]] || die "AI_API_KEY may only use A-Z a-z 0-9 . _ ~ + / = -"
  export AI_API_KEY
}

gpu_of_port() {
  case "$1" in
    8001) echo 0 ;;
    8002) echo 1 ;;
    *) die "port $1 is not in the fixed table (8001 GPU 0 · 8002 GPU 1)" ;;
  esac
}

ports_of() {  # all | gpu0 | gpu1 | port.. -> ports
  case "${1:-all}" in
    all) echo $ALL_PORTS ;;
    gpu0) echo 8001 ;;
    gpu1) echo 8002 ;;
    *) local p; for p in "$@"; do gpu_of_port "$p" >/dev/null; echo "$p"; done ;;
  esac
}

pid_of() { cat "$RUN_DIR/vllm_$1.pid" 2>/dev/null || true; }
running() { [ -n "$1" ] && kill -0 "$1" 2>/dev/null && ! grep -q '^[^)]*) Z' "/proc/$1/stat" 2>/dev/null; }   # zombie = gone
alive() { running "$(pid_of "$1")"; }

gpu_busy_pids() {  # gpu index -> pids of compute apps on that GPU (empty without nvidia-smi)
  command -v nvidia-smi >/dev/null || return 0
  local uuid
  uuid="$(nvidia-smi --query-gpu=index,uuid --format=csv,noheader 2>/dev/null | awk -F', ' -v g="$1" '$1==g {print $2}')"
  [ -n "$uuid" ] || return 0
  nvidia-smi --query-compute-apps=gpu_uuid,pid --format=csv,noheader 2>/dev/null | awk -F', ' -v u="$uuid" '$1==u {print $2}'
}

wait_gpu_free() {  # gpu index · VLLM::EngineCore can stay behind after the API server is gone (README · track B)
  local g=$1 i pids p
  for i in $(seq 1 30); do
    pids="$(gpu_busy_pids "$g")"
    [ -z "$pids" ] && return 0
    if [ "$i" -eq 15 ]; then
      for p in $pids; do
        grep -qai vllm "/proc/$p/cmdline" 2>/dev/null && { kill -9 "$p" 2>/dev/null || true; say "killed leftover vLLM pid=$p on GPU $g"; }
      done
    fi
    sleep 1
  done
  say "WARNING GPU $g still has compute apps: $(echo $pids)"
}

stop_port() {  # port signal(TERM|KILL)
  local port=$1 sig=$2 pid gpu i
  gpu="$(gpu_of_port "$port")"
  pid="$(pid_of "$port")"
  if running "$pid"; then
    kill -"$sig" -- "-$pid" 2>/dev/null || kill -"$sig" "$pid" 2>/dev/null || true   # setsid -> pgid = pid
    say "sent SIG$sig port=$port gpu=$gpu pgid=$pid"
    if [ "$sig" = TERM ]; then
      for i in $(seq 1 $((STOP_GRACE * 10))); do running "$pid" || break; sleep 0.1; done
      kill -KILL -- "-$pid" 2>/dev/null || true
    fi
  fi
  # anything else still listening as this replica (e.g. started by hand)
  pkill -"$sig" -f "vllm serve .*--port $port( |\$)" 2>/dev/null || true
  rm -f "$RUN_DIR/vllm_$port.pid" "$RUN_DIR/ready_$port.s"
  wait_gpu_free "$gpu"
  say "stopped port=$port gpu=$gpu"
}

check_adapter() {
  [ -f "$ADAPTER/adapter_config.json" ] || die "LoRA adapter not found: $ADAPTER/adapter_config.json (set ADAPTER=...)"
  local r
  r="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("r",""))' "$ADAPTER/adapter_config.json" 2>/dev/null || true)"
  if [ -n "$r" ] && [ "$r" -gt "$MAX_LORA_RANK" ] 2>/dev/null; then die "adapter rank $r > MAX_LORA_RANK $MAX_LORA_RANK"; fi
}

launch_port() {  # port max_num_seqs
  local port=$1 seqs=$2 gpu pid
  gpu="$(gpu_of_port "$port")"
  alive "$port" && stop_port "$port" TERM
  mkdir -p "$LOG_DIR" "$RUN_DIR"
  date +%s > "$RUN_DIR/start_$port.t"
  (
    export CUDA_VISIBLE_DEVICES="$gpu" STUDENT_TAG="$TAG"
    if [ "$VLLM_REQUIRE_KEY" = 1 ]; then export VLLM_API_KEY="$AI_API_KEY"; else unset VLLM_API_KEY; fi   # env, not argv
    # shellcheck disable=SC2086
    setsid nohup "$VLLM_BIN" serve "$BASE_MODEL" --host 127.0.0.1 --port "$port" \
      --enable-lora --lora-modules "$LORA_NAME=$ADAPTER" --max-lora-rank "$MAX_LORA_RANK" \
      --max-num-seqs "$seqs" --gpu-memory-utilization "$GPU_MEM_UTIL" --max-model-len "$MAX_MODEL_LEN" \
      --limit-mm-per-prompt '{"image":1}' ${VLLM_EXTRA_ARGS:-} \
      >> "$LOG_DIR/vllm_$port.log" 2>&1 < /dev/null &
    echo $! > "$RUN_DIR/vllm_$port.pid"
  )
  pid="$(pid_of "$port")"
  echo "$seqs" > "$RUN_DIR/seqs_$port"
  say "launched port=$port gpu=$gpu max_num_seqs=$seqs gpu_mem_util=$GPU_MEM_UTIL lora=$LORA_NAME pid=$pid log=$LOG_DIR/vllm_$port.log"
}

models_of() {  # port -> served model ids, one per line ("" when not ready)
  local auth=()
  [ "$VLLM_REQUIRE_KEY" = 1 ] && [ -n "${AI_API_KEY:-}" ] && auth=(-H "Authorization: Bearer $AI_API_KEY")
  curl -fsS -m 3 "${auth[@]}" "http://127.0.0.1:$1/v1/models" 2>/dev/null \
    | python3 -c 'import json,sys; [print(m["id"]) for m in json.load(sys.stdin).get("data", [])]' 2>/dev/null || true
}

wait_ready() {  # ports... -> healthcheck until /health 200 and /v1/models has both names
  local t0 port pending=("$@") left models
  t0=$(date +%s)
  while [ ${#pending[@]} -gt 0 ]; do
    left=()
    for port in "${pending[@]}"; do
      if ! alive "$port"; then
        tail -n 30 "$LOG_DIR/vllm_$port.log" >&2 2>/dev/null || true
        die "vLLM on port $port is not running (log $LOG_DIR/vllm_$port.log)"
      fi
      if [ "$(curl -s -o /dev/null -m 2 -w '%{http_code}' "http://127.0.0.1:$port/health" 2>/dev/null)" = 200 ]; then
        models="$(models_of "$port")"
        if grep -qxF "$BASE_MODEL" <<<"$models" && grep -qxF "$LORA_NAME" <<<"$models"; then
          echo $(( $(date +%s) - $(cat "$RUN_DIR/start_$port.t" 2>/dev/null || echo "$t0") )) > "$RUN_DIR/ready_$port.s"
          say "ready port=$port gpu=$(gpu_of_port "$port") models=$(echo $models | tr ' ' ',') after $(cat "$RUN_DIR/ready_$port.s")s"
          continue
        fi
      fi
      left+=("$port")
    done
    pending=("${left[@]+"${left[@]}"}")
    [ ${#pending[@]} -eq 0 ] && break
    [ $(( $(date +%s) - t0 )) -lt "$HEALTH_TIMEOUT" ] || die "timeout ${HEALTH_TIMEOUT}s waiting for ports ${pending[*]}"
    sleep 2
  done
}

start_ports() {  # max_num_seqs ports...
  local seqs=$1; shift
  [[ "$seqs" =~ ^[0-9]+$ ]] && [ "$seqs" -ge 1 ] || die "max-num-seqs must be a positive integer"
  command -v "$VLLM_BIN" >/dev/null || die "$VLLM_BIN not found (pip install -r $HERE/requirements.txt)"
  check_adapter
  local p
  for p in "$@"; do launch_port "$p" "$seqs"; done
  wait_ready "$@"
}

cmd_status() {
  local port st h
  for port in $ALL_PORTS; do
    alive "$port" && st="running pid=$(pid_of "$port") max_num_seqs=$(cat "$RUN_DIR/seqs_$port" 2>/dev/null)" || st=down
    h="$(curl -s -o /dev/null -m 2 -w '%{http_code}' "http://127.0.0.1:$port/health" 2>/dev/null || true)"
    echo "port $port gpu $(gpu_of_port "$port"): $st · /health ${h:-000} · models: $(models_of "$port" | tr '\n' ' ')"
  done
  nginx_running && echo "nginx: running ($(head -1 "$RUN_DIR/nginx_active.mode" 2>/dev/null))" || echo "nginx: not running"
  command -v nvidia-smi >/dev/null && nvidia-smi --query-gpu=index,memory.used,utilization.gpu --format=csv,noheader | sed 's/^/gpu /' || true
}

nginx_running() {  # pid file exists AND that pid really is an nginx master
  local pid
  pid="$(cat "$RUN_DIR/nginx.pid" 2>/dev/null)" || return 1
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && grep -q nginx "/proc/$pid/cmdline" 2>/dev/null
}

cmd_nginx() {
  local cfg=${1:-c3} src active="$RUN_DIR/nginx_active.conf"
  case "$cfg" in
    c3) src="$HERE/nginx/nginx.conf" ;;
    c1|c2) src="$HERE/nginx/nginx_$cfg.conf" ;;
    *) die "nginx config must be c1, c2 or c3" ;;
  esac
  command -v nginx >/dev/null || die "nginx is not installed (apt-get install -y nginx)"
  load_key
  mkdir -p "$(dirname "$KEY_CONF")" "$RUN_DIR" "$SERVING_DIR"
  chmod 700 "$(dirname "$KEY_CONF")"
  ( umask 077; printf 'set $expected_key "Bearer %s";\n' "$AI_API_KEY" > "$KEY_CONF" )
  # the 3 committed configs go to results/serving as they are (no key inside: the key is only in $KEY_CONF)
  cp "$HERE/nginx/nginx.conf" "$HERE/nginx/nginx_c1.conf" "$HERE/nginx/nginx_c2.conf" "$SERVING_DIR/"
  cp "$src" "$active.new"
  nginx -t -q -c "$active.new" || die "nginx -t failed for $src"
  mv "$active.new" "$active"
  echo "$cfg" > "$RUN_DIR/nginx_active.mode"
  if nginx_running; then
    nginx -c "$active" -s reload
    say "nginx reloaded with $cfg ($src)"
  else
    rm -f "$RUN_DIR/nginx.pid"
    nginx -c "$active"
    say "nginx started with $cfg ($src) on :8080"
  fi
}

cmd_nginx_stop() {
  if nginx_running; then nginx -c "$RUN_DIR/nginx_active.conf" -s quit; say "nginx stopped"; else say "nginx not running"; fi
}

cmd_check() {  # end-to-end through NGINX (never prints the key)
  load_key
  local c model body hdr fail=0
  c="$(curl -s -o /dev/null -m 5 -w '%{http_code}' "$NGINX_URL/v1/models")"
  say "check no key -> $c (want 401)"; [ "$c" = 401 ] || fail=1
  c="$(curl -s -o /dev/null -m 5 -w '%{http_code}' -H "Authorization: Bearer wrong-key" "$NGINX_URL/v1/models")"
  say "check wrong key -> $c (want 401)"; [ "$c" = 401 ] || fail=1
  c="$(curl -s -o /dev/null -m 5 -w '%{http_code}' -H "Authorization: Bearer $AI_API_KEY" "$NGINX_URL/v1/models")"
  say "check key /v1/models -> $c (want 200)"; [ "$c" = 200 ] || fail=1
  for model in "$BASE_MODEL" "$LORA_NAME"; do
    body="$(printf '{"model":"%s","temperature":0,"max_tokens":8,"messages":[{"role":"user","content":"Reply with OK."}]}' "$model")"
    hdr="$(curl -s -D - -o /dev/null -m 60 -H "Authorization: Bearer $AI_API_KEY" -H 'Content-Type: application/json' \
            -d "$body" "$NGINX_URL/v1/chat/completions" | tr -d '\r')"
    c="$(awk 'NR==1{print $2}' <<<"$hdr")"
    say "check chat model=$model -> $c upstream=$(awk -F': ' 'tolower($1)=="x-upstream"{print $2}' <<<"$hdr") request_id=$(awk -F': ' 'tolower($1)=="x-request-id"{print $2}' <<<"$hdr")"
    [ "$c" = 200 ] || fail=1
  done
  [ "$fail" = 0 ] && say "check OK" || die "check FAILED"
}

cmd=${1:-c3}; shift || true
case "$cmd" in c1|c2|c3|start|wait|check) load_key ;; esac   # no key -> start nothing
case "$cmd" in status) ( load_key >/dev/null 2>&1 ) && load_key || true ;; esac   # status works without a key too
case "$cmd" in
  c3)
    for p in $ALL_PORTS; do alive "$p" && stop_port "$p" TERM; done
    start_ports "${MAX_NUM_SEQS:-256}" 8001 8002
    ;;
  c1)
    for p in $ALL_PORTS; do alive "$p" && stop_port "$p" TERM; done
    start_ports 1 8001
    ;;
  c2)
    for p in $ALL_PORTS; do alive "$p" && stop_port "$p" TERM; done
    start_ports "${MAX_NUM_SEQS:-256}" 8001
    ;;
  start)
    [ $# -gt 0 ] || die "usage: start.sh start <port>..."
    start_ports "${MAX_NUM_SEQS:-256}" $(ports_of "$@")
    ;;
  stop) for p in $(ports_of "$@"); do stop_port "$p" TERM; done ;;
  kill) for p in $(ports_of "${@:-gpu1}"); do stop_port "$p" KILL; done ;;
  wait)
    if [ $# -gt 0 ]; then wait_ready $(ports_of "$@"); else
      ps_=(); for p in $ALL_PORTS; do alive "$p" && ps_+=("$p"); done
      [ ${#ps_[@]} -gt 0 ] || die "no replica is running"
      wait_ready "${ps_[@]}"
    fi
    ;;
  status) cmd_status ;;
  nginx) cmd_nginx "${1:-c3}" ;;
  nginx-stop) cmd_nginx_stop ;;
  check) cmd_check ;;
  *) sed -n '2,30p' "$0"; exit 2 ;;
esac
