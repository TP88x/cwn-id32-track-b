#!/usr/bin/env bash
# Web stack of InvoiceFlow for phase D tests (mock mode) · http://127.0.0.1:3432
#   tools/stack.sh up            BUG_MODE=0 (normal)          tools/stack.sh bug   BUG_MODE=1 (bug hunt D5 only)
#   tools/stack.sh stop-mock1    docker compose stop mock-ai-1 (V16)   tools/stack.sh start-mock1
#   tools/stack.sh status · down · nginx-log (prints the path of nginx_access.log)
# GIT_COMMIT: build-stamp shows this short commit (main of cwn-id32-track-b that holds hw/app) · default f82f000 (set by the controller 19 Dec after TC-SYS-5 failed on "dev")
# Do not open files under /workspace/plans/invoiceflow-32b/app except logs/nginx_access.log (black-box testing).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
APP="/workspace/plans/invoiceflow-32b/app"; P="d32b"; PORT=3432
dc() { (cd "$APP" && GIT_COMMIT="${GIT_COMMIT:-f82f000}" docker compose -p "$P" -f docker-compose.yml -f "$HERE/stack.override.yml" "$@"); }
wait_health() {
  for i in $(seq 1 120); do
    if curl -fs "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then echo "health ok :$PORT BUG_MODE=$1"; return 0; fi
    sleep 5
  done
  echo "health timeout :$PORT"; return 1
}
case "${1:-status}" in
  up)          BUG_MODE=0 dc up -d --build >/dev/null 2>&1; wait_health 0 ;;
  bug)         BUG_MODE=1 dc up -d --build >/dev/null 2>&1; wait_health 1 ;;
  stop-mock1)  dc stop mock-ai-1 ;;
  start-mock1) dc start mock-ai-1 ;;
  down)        dc down ;;
  status)      dc ps --format '{{.Service}} {{.State}}'; curl -s "http://127.0.0.1:$PORT/api/health"; echo ;;
  nginx-log)   echo "$APP/logs/nginx_access.log" ;;
  *) echo "usage: stack.sh up|bug|stop-mock1|start-mock1|status|down|nginx-log"; exit 2 ;;
esac
