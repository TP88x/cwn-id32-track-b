#!/usr/bin/env bash
# B13 · smoke test ของเว็บโหมดจำลอง (README "ข้อกำหนดของเว็บเพื่อการตรวจ" ข้อ 5 · DESIGN.md 11.5)
#   scripts/smoke.sh             V1–V16 กับ BUG_MODE=0 แล้ว V17 (เปิด web ใหม่ด้วย BUG_MODE=1 → ต้องไม่ผ่าน ≥ 3 กติกา → คืน BUG_MODE=0)
#   scripts/smoke.sh --no-v17    เฉพาะ V1–V16
#   scripts/smoke.sh --v17-only  เฉพาะ V17
# ต้องเปิดระบบก่อน: cp .env.example .env && docker compose up -d --build · ต้องมี node ≥ 20 และ docker compose
# ผล JSON: logs/smoke-bug0.json · logs/smoke-bug1.json
set -uo pipefail
cd "$(dirname "$0")/.."
BASE_URL="${BASE_URL:-http://127.0.0.1:3430}"
export BASE_URL
MODE="${1:-all}"

wait_health() {
  local t0=$SECONDS
  until [ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE_URL/api/health")" = "200" ]; do
    if (( SECONDS - t0 > 600 )); then echo "health ไม่ตอบ 200 ภายใน 600 วินาที"; return 1; fi
    sleep 2
  done
  echo "health 200 ($(curl -s "$BASE_URL/api/health")) หลัง $((SECONDS - t0)) วินาที"
}
web_bug_mode() { docker compose exec -T web printenv BUG_MODE 2>/dev/null | tr -d '\r'; }

rc0=0; rc1=0
wait_health || exit 2

if [ "$MODE" != "--v17-only" ]; then
  if [ "$(web_bug_mode)" != "0" ]; then
    echo "web ไม่ได้รันด้วย BUG_MODE=0 → เปิดใหม่"; BUG_MODE=0 docker compose up -d web >/dev/null 2>&1; sleep 3; wait_health || exit 2
  fi
  echo "=== V1–V16 · BUG_MODE=$(web_bug_mode) ==="
  SMOKE_OUT=logs/smoke-bug0.json node scripts/smoke.mjs; rc0=$?
fi

if [ "$MODE" != "--no-v17" ]; then
  echo; echo "=== V17 · เปิด web ใหม่ด้วย BUG_MODE=1 ==="
  BUG_MODE=1 docker compose up -d web >/dev/null 2>&1; sleep 3; wait_health || exit 2
  echo "web BUG_MODE=$(web_bug_mode)"
  SMOKE_EXPECT=bug SMOKE_ONLY=V2,V3,V4,V5,V6,V8,V9,V10,V11 SMOKE_OUT=logs/smoke-bug1.json node scripts/smoke.mjs; rc1=$?
  echo; echo "=== คืน web เป็นค่าใน .env (BUG_MODE=0) ==="
  docker compose up -d web >/dev/null 2>&1; sleep 3; wait_health
  echo "web BUG_MODE=$(web_bug_mode)"
fi

echo; echo "ผล: V1–V16 rc=$rc0 · V17 rc=$rc1 (0 = ผ่าน)"
exit $(( rc0 != 0 || rc1 != 0 ))
