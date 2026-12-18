# INTEGRATION · InvoiceFlow (แทร็ก B · ข้อ 3) · บล็อก B13

รวมระบบและทดสอบ V1–V17 แบบอัตโนมัติตาม README หัวข้อ "ข้อกำหนดของเว็บเพื่อการตรวจ" ข้อ 5 และ DESIGN.md 11.5
STUDENT_TAG = `hw-32b-xp4xcb` · ทดสอบเมื่อ 2026-12-18 (UTC 16:40) · Docker 29.10.2 · Node 22 บนเครื่องทดสอบ · Node 20 ใน container

## ผลสรุป (เกณฑ์เสร็จของ B13)

| เกณฑ์ | ผล |
|---|---|
| `cp .env.example .env && docker compose up -d --build` แล้ว `/api/health` ตอบ 200 | **ผ่าน** · build ใหม่ทั้งหมดหลัง `down -v` ใช้ 113 วินาที · health ตอบ `{"status":"ok"}` ภายใน 1 วินาทีหลัง compose จบ (เพดาน 600 วินาที) |
| `scripts/smoke.sh` ตรวจ V1–V16 ผ่านกับ `BUG_MODE=0` | **ผ่าน 16/16** |
| `BUG_MODE=1` ไม่ผ่าน ≥ 3 กติกา (V17) | **ผ่าน** · ไม่ผ่าน 3 กติกา: R1 (V2) · R3 (V4 และ V6) · G6 (V11) ตรงกับ BUG-1 · BUG-2 · BUG-3 ใน BUGS-SECRET.md |
| `npx tsc --noEmit` (ใน `web/`) | **ผ่าน** (ไม่มี error) |
| `npx vitest run` (ใน `web/`) | **ผ่าน** · 6 ไฟล์ · 185 ผ่าน · 2 ข้าม (2 เทสต์ของ dispatcher ที่ต้องมี PostgreSQL จริงผ่าน env `TEST_DATABASE_URL` · B04 รันกับ postgres:16 แล้วผ่าน) |

ผลดิบ: `logs/smoke-run.txt` (ข้อความ) · `logs/smoke-bug0.json` · `logs/smoke-bug1.json` (JSON ต่อข้อ) · ทั้ง 3 ไฟล์ถูก `.gitignore` (`logs/*`)

## วิธีรัน

```bash
cd app
cp .env.example .env
docker compose up -d --build
scripts/smoke.sh              # V1–V16 (BUG_MODE=0) แล้ว V17 (เปิด web ใหม่ด้วย BUG_MODE=1 แล้วคืนเป็น 0)
scripts/smoke.sh --no-v17     # เฉพาะ V1–V16
scripts/smoke.sh --v17-only   # เฉพาะ V17
SMOKE_ONLY=V9,V11 node scripts/smoke.mjs   # รันบางข้อกับระบบที่เปิดอยู่
```

`smoke.mjs` ใช้ Node ≥ 20 ไม่มี dependency · ส่งงานผ่าน `POST /api/batches` (multipart `files[]`) ด้วยคุกกี้ของแต่ละบัญชี · ตรวจค่าจาก HTML ที่เซิร์ฟเวอร์เรนเดอร์ (`data-testid` และ `data-*` ของ `result-row` · `report-row` · `upstream-row` · `telemetry-pending` · `build-stamp`) แบบเดียวกับที่ Playwright ของผู้สอนอ่าน · ทุกข้อเริ่มด้วย `POST /api/test/reset` · ภาพทดสอบเป็น JPEG/PNG ขาว 64×64 ฝังในสคริปต์ และไฟล์ขนาดพอดีขีดจำกัดสร้างโดยต่อ `0x00` หลัง EOI (TEST-DATA.md 1)

## ผลรายข้อ (`BUG_MODE=0`)

| รหัส | กติกา | สิ่งที่ smoke ตรวจ (อ้าง TEST-DATA.md) | ผล | เวลา |
|---|---|---|---|---|
| V1 | — | health 200 `{"status":"ok"}` · ล็อกอิน 4 บัญชีได้ 200 · `staff1` + `wrong-pass` ได้ 401 · `/login` มี testid ครบ (`login-error` อยู่ใน JS chunk) · `build-stamp` = `hw-32b-xp4xcb · mock · <commit> · <UTC>` · `scan.jpg` → `OK` attempts 1 · `data-request-id` hex 32 · `data-upstream` ลงท้าย `:8001`/`:8002` | ผ่าน | 1.5 s |
| V2 | R1 | TC-R1-1..4: g10700 `OK` · g10701 `OK` · g10702 `ALERT` · g10698 `ALERT` (ทั้ง `data-status` และ `data-original-status`) | ผ่าน | — |
| V3 | R2 | TC-R2-1..3: 999,999 `OK` · 1,000,000 `WARN` · 1,000,001 `WARN` | ผ่าน | — |
| V4 | R3 | TC-R3-1..3: m0 `OK` · m1 `WARN` · m2 `ALERT` | ผ่าน | — |
| V5 | R4 | TC-R4-1..3: `n0_v0_g0_m0` `INVALID` · `n1_v0_g1_m0` `OK` · `n2_v0_g2_m0` `OK` | ผ่าน | — |
| V6 | G7 | TC-PRI-1 `ALERT` · TC-PRI-2 `INVALID` · TC-G7-3 `ALERT` · TC-G7-4 `WARN` · TC-G7-5 `INVALID` | ผ่าน | — |
| V7 | G1 · G2 | 0 ไฟล์ 400 · 30 ไฟล์ 201 และได้สถานะสุดท้ายครบใน 1.2 s · 31 ไฟล์ 400 ไม่มีแถว · 5,242,879 และ 5,242,880 ไบต์รับ · 5,242,881 + 2 ไฟล์ 400 ทั้งชุด · PNG รับ · GIF+jpg · PDF · `fake_gif.jpg` 400 · ไม่มีแถวของชุดที่ถูกปฏิเสธ (รวม 33 แถว) | ผ่าน | 2.2 s |
| V8 | G3 | ด่วน 4 และ 5 รับ · ด่วน 6 ได้ 400 ไม่มีแถว · ปกติ 6 รับ · `data-urgent` true/false ถูกทุกแถว | ผ่าน | 0.8 s |
| V9 | G4 | หยุด → ปกติ N01–N10 → ด่วน U01–U05 + U06–U10 → `data-seq` ว่างก่อนหยิบ → เปิด → ลำดับ seq = U01 U02 U03 U04 N01 U05 U06 U07 U08 N02 U09 U10 N03 N04…N10 ตรงตาราง TC-G4-1 · seq 1–20 ไม่ซ้ำไม่ข้าม · ด่วนไม่ติดกันเกิน 4 ขณะมีปกติรอ · ด่วนทุกตัว < seq ของ N03 | ผ่าน | 1.1 s |
| V10 | G5 | `fail2` → `OK` attempts 3 · `poison` → `ERROR`/`ERROR` attempts 3 · ตาราง `attempts` มี 3 แถว (psql) · `ok1` `ok2` → `OK` attempts 1 · ส่ง `poison` ใหม่ได้รายการใหม่ `ERROR` รายการเดิมไม่เปลี่ยน (TC-G5-4) | ผ่าน | 4.1 s |
| V11 | G6 | หยุด → 5×30 + 19 + 30 (199) + 1 (200) รับ · `telemetry-pending` = 200 · 1 → 429 `Retry-After: 60` · 8 → 60 · 9 → 120 · 17 → 180 · body `queue_full` · ด่วน 5 รับ และ pending ยัง 200 · `/results` 205 แถว · เปิดแล้วทั้ง 205 ได้ `OK` | ผ่าน | 6.4 s |
| V12 | G8 | `_ov` ได้ `ALERT` · `reviewer1` เห็น `override-open` · `staff1` ไม่เห็นปุ่มและ API 403 · `admin1` API 403 · เหตุผล 9 ตัว 400 สถานะไม่เปลี่ยน · ช่องว่างหัวท้ายเหลือ 9 ได้ 400 · 10 ตัว → `OK` (original `ALERT`) · 11 ตัว → `WARN` (original ยัง `ALERT`) · ประวัติมีผู้แก้และเหตุผล | ผ่าน | 0.6 s |
| V13 | G9 · G10 · G11 | TC-G9-1: U1 `80.0`/`none` total 8 invalid 2 error 1 · U2 `NA` · `report-date` = วันนี้ Asia/Bangkok · CSV หัวคอลัมน์ตรง + ทุกค่าตรง `report-row` · TC-G9-3 `NA`/`none` · TC-G10-4..6: 75.0 `red` · 80.0 `none` · 83.3 `none` · TC-G10-1/3 ชุดเต็ม 107/20/7 → 79.9 `red` · +OK 2 → 80.1 `none` · TC-G9-2: 60.0 `red` → แก้ WARN→OK → 80.0 `none` | ผ่าน | 10.9 s |
| V14 | G12 | `staff2` เห็นเฉพาะ U2 (HTML และ API) · `reviewer1` เห็น U1 และ U2 · `admin1` เปิด `/submit` `/results` · `staff1` เปิด `/telemetry` `/report` · ไม่ล็อกอินเปิด `/results` → กลับ `/login` · `admin1` POST `/api/batches` 403 · override 403 · `staff1` GET `/api/telemetry` 403 · `admin1` เห็น `telemetry-pending` และ `upstream-row` | ผ่าน | 0.5 s |
| V15 | — | 30 รายการ `_t01`–`_t30` ครบใน 1.2 s · `upstream-row` 2 แถว `:8001` count 16 · `:8002` count 14 · `logs/nginx_access.log` มี 2 upstream และทุกบรรทัดใหม่ลงท้ายด้วย `hw-32b-xp4xcb` | ผ่าน | 1.4 s |
| V16 | — | `docker compose stop mock-ai-1` → รอ 10 s → 20 รายการ `_f01`–`_f20` ได้ `OK` ครบ 20 ใน 2.8 s ไม่มี `ERROR` · `:8002` `data-state="down"` · `:8001` `up` · สคริปต์ `start mock-ai-1` คืนเองใน `finally` | ผ่าน | 26.2 s |

## V17 (`BUG_MODE=1`)

`smoke.sh` เปิด web ใหม่ด้วย `BUG_MODE=1 docker compose up -d web` แล้วรัน V2–V6 และ V8–V11:

| ข้อ | ผล | รายละเอียด |
|---|---|---|
| V2 (R1) | **ไม่ผ่าน** | `n10000_v700_g10701_m0` ได้ `ALERT` แทน `OK` (BUG-1 · D = 1) |
| V3 (R2) · V5 (R4) | ผ่าน | ไม่เกี่ยวกับบั๊ก |
| V4 (R3) | **ไม่ผ่าน** | `n10000_v700_g10700_m1` ได้ `ALERT` แทน `WARN` (BUG-2 · M = 1) |
| V6 (G7) | ไม่ผ่าน | `n934579_v65421_g1000000_m1` (TC-G7-4) ได้ `ALERT` (ผลตามมาของ BUG-2) |
| V8 (G3) · V9 (G4) · V10 (G5) | ผ่าน | ไม่เกี่ยวกับบั๊ก |
| V11 (G6) | **ไม่ผ่าน** | P + n = 201 ได้ 201 แทน 429 (BUG-3) · ผลตามมา: pending 201 · 206 แถว · 208 ได้ `Retry-After: 120` |

กติกาที่ไม่ผ่านในกลุ่ม R1–R4 และ G3–G6 = **R1 · R3 · G6 (3 กติกา)** → V17 ผ่าน · หลังจบสคริปต์คืน web เป็น `BUG_MODE=0` ตาม `.env` แล้วตรวจ `printenv BUG_MODE` = 0

## สิ่งที่ B13 เขียนหรือแก้

| ไฟล์ | ใหม่/แก้ | เหตุผล |
|---|---|---|
| `web/src/instrumentation.ts` | ใหม่ | เรียก `initDatabase()` (migrate + seed) แล้ว `startDispatcher()` ตอน process เริ่ม · import ภายใน block `nodejs` เท่านั้นเพื่อไม่ให้ bundle ของ edge ดึง `pg` |
| `web/src/app/api/health/route.ts` | ใหม่ (จากแทร็ก A) | `GET /api/health` → 200 `{"status":"ok"}` เมื่อ DB พร้อมและ seed แล้ว · 503 ระหว่างเริ่ม |
| `web/src/app/api/report/route.ts` · `web/src/app/api/report/csv/route.ts` | ใหม่ (จากแทร็ก A) | ผู้ตรวจทานเท่านั้น · CSV ใช้ `getReportCsv()` ของ B07 ค่าเดียวกับ `report-row` |
| `web/src/app/api/telemetry/route.ts` | ใหม่ (จากแทร็ก A) | ผู้ดูแลระบบเท่านั้น · `getTelemetry()` ของ B07 |
| `web/src/app/report/page.tsx` · `web/src/components/ReportView.tsx` | ใหม่ (จากแทร็ก A) | `report-date` · `report-row` (U1 แผนกจัดซื้อ · U2 แผนกคลังสินค้า เสมอ) · `report-export-csv` · เกณฑ์สีแดงมาจาก `report.ts` (< 80.0) · ไม่ import `lib/auth` ในฝั่ง client |
| `web/src/app/telemetry/page.tsx` · `web/src/components/TelemetryView.tsx` | ใหม่ (จากแทร็ก A) | `telemetry-pending` · `upstream-row` · รีเฟรชทุก 2 วินาทีตาม DESIGN 8 |
| `web/src/lib/report.ts` (B07) | แก้ | `computeUpstreams` ให้ตรง DESIGN 8: `data-count` = จำนวนคำตอบ HTTP ที่ได้จาก upstream นั้น (ไม่ใช่เฉพาะ 200) · `down` เมื่อคำขอล่าสุดล้มเหลว รวมกรณี upstream ตอบไม่ใช่ 200 · เทสต์เดิม 10 ข้อยังผ่าน |
| `web/src/lib/config.ts` (B01) | แก้ | `bugMode()` เป็นจริงเฉพาะ `AI_MODE=mock` (BUGS-SECRET: โหมด GPU บังคับ 0) |
| `web/src/lib/migrate.ts` (B01) | แก้ | บรรทัดล็อก `migrated` เป็น JSON ที่มีช่อง `tag` (ทุกบรรทัดของล็อกมี tag) |
| `web/.dockerignore` | ใหม่ | กันไม่ให้ `node_modules` / `.next` ของเครื่องทับของ `npm ci` ใน image |
| `docker-compose.yml` (B01) | แก้ | web mount `../..:/repo:ro` เพื่อให้ `build-stamp` อ่าน commit จาก `/repo/.git` ของ repository ที่ส่ง (`hw/app` → `../../.git`) |
| `scripts/smoke.sh` · `scripts/smoke.mjs` | ใหม่ | smoke V1–V17 ตามด้านบน |
| `.env` | คัดลอกจาก `.env.example` | ตามขั้นตอน 11.1 (ถูก `.gitignore`) |

ตรวจเพิ่ม: `sharp` อยู่ใน `.next/standalone/node_modules` ของ image (มี `@img/sharp-linux-x64`) → ภาพถูกย่อเป็น JPEG q90 จริง ไม่พบ `image_passthrough` ในล็อก · `logs/nginx_access.log` ทุกบรรทัดลงท้ายด้วย `hw-32b-xp4xcb` · ล็อกของ Dispatcher เป็น JSON ที่มี `tag` ทุกบรรทัด

## ข้อสังเกตและความเสี่ยงที่เหลือ

- `build-stamp` แสดง commit เป็น `dev` ใน workspace นี้ เพราะ `/workspace/plans` ไม่ใช่ git repository · เมื่ออยู่ใน repository ที่ส่ง (`hw/app`) mount `../..` จะเห็น `.git` และแสดง commit สั้นจริง · ถ้าต้องการตั้งเองใช้ env `GIT_COMMIT`
- ที่อยู่ upstream ใน `/telemetry` ได้จาก DNS ของ `mock-ai-0`/`mock-ai-1` แล้วจำไว้ตลอดอายุ process ของ web · ถ้า container mock ได้ IP ใหม่หลัง stop/start (ปกติ Docker คืน IP เดิม) จะมีแถวเกิน 2 จนกว่า web จะเริ่มใหม่ · V16 อยู่ท้ายชุดของผู้สอน จึงไม่กระทบ V15
- NGINX resolve ชื่อ upstream ครั้งเดียวตอนเริ่ม · ถ้า IP ของ mock-ai-1 เปลี่ยนหลัง `start` ให้ `docker compose restart nginx`
- `login-error` เรนเดอร์ฝั่ง client เมื่อรหัสผิด (smoke ตรวจว่ามีใน JS chunk ของ `/login` และ API ได้ 401) · ยังไม่ได้รันเบราว์เซอร์จริง (Playwright) ในบล็อกนี้
- เทสต์ 2 ข้อใน `dispatcher.test.ts` ข้ามเมื่อไม่มี `TEST_DATABASE_URL` (ต้องใช้ PostgreSQL จริง)
