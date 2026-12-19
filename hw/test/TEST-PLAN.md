# Test Plan · InvoiceFlow (ระยะ D2)

โครงการ `hw-32b-xp4xcb` · แทร็ก B ข้อ 3 · เขียน 2026-12-19 · ผู้เขียน: บล็อก T05 (Claude · yolo2)

อ้างอิง Requirement เฉพาะ `ref-docs/` (USER-STORIES · REQUIREMENTS · DESIGN · TEST-DATA) · ไฟล์โจทย์ `problems/03_invoiceflow.md` หัวข้อ 9 · โจทย์กลาง README หัวข้อ "ข้อกำหนดของเว็บเพื่อการตรวจ" (V1–V17) · ผลสำรวจ `test/EXPLORATION.md` (C1–C7: 0 ❌ · ข้อสังเกต ⚠️ ถูกแปลงเป็น Test Case ในแผนนี้แล้ว)

**สรุปตัวเลข:** Test Case ทั้งหมด **93 ข้อ** (รหัส `TC-…`) · Test Case ขั้นต่ำหัวข้อ 9 ของไฟล์โจทย์ **16/16** ใช้รหัสเดิม · FR ที่มีรหัส TC อ้างอิง (trace link) **24/24** · BR ที่มีรหัส TC อ้างอิง **16/16** (G1–G12 · R1–R4) — ตัวเลขนี้นับ “มี TC ผูกไว้” ไม่ใช่ “รันและยืนยันผลแล้ว” ผล PASS/FAIL/BLOCKED ดูตาม E1–E8 และหัวข้อ 8 · ครอบคลุม V1–V17 ของ README ครบ · TC ที่ต้องใช้ `tools/stack.sh stop-mock1` = **TC-SYS-4** (ข้อเดียว) · TC ที่ต้องใช้ `tools/stack.sh bug` = **TC-BUG-1** (ข้อเดียว)

---

## 1. ขอบเขตและวัตถุประสงค์

| เรื่อง | ค่า |
|---|---|
| ระบบที่ทดสอบ | เว็บ InvoiceFlow โหมดจำลอง `http://127.0.0.1:3432` (`AI_MODE=mock` · `MOCK_DELAY_MS=200` · `BUG_MODE=0`) เปิดด้วย `tools/stack.sh up` |
| วิธีทดสอบ | **black-box** ผ่านหน้าเว็บ (`data-testid`) และ HTTP API ที่ประกาศใน DESIGN หัวข้อ 8 · ห้ามอ่านโค้ดใน `/workspace/plans/invoiceflow-32b/app` ยกเว้น `logs/nginx_access.log` |
| เครื่องมือ | Playwright Test (TypeScript) ใน `app/node_modules` (`npx playwright test`) · Pillow สร้างภาพทดสอบ · ffmpeg แปลงวิดีโอเป็น GIF |
| ที่เก็บชุดทดสอบ | `test/e2e/` (spec) · `test/e2e/fixtures/` (สคริปต์ Pillow + ไฟล์ภาพ) · GIF `evidence/gif/TC-<รหัส>.gif` |
| ระดับความสำคัญ | **P1** = กติกาที่ชุดตรวจของผู้สอนให้คะแนน (V1–V17) หรือ Test Case ขั้นต่ำหัวข้อ 9 · **P2** = ขอบเขตเพิ่มจาก Requirement/ผลสำรวจ · **P3** = ตรวจหลักฐานนอกโหมดจำลอง |
| วัตถุประสงค์ | (1) ยืนยันว่าเว็บทำตาม BR-G1–G12 · BR-R1–R4 ที่ค่าขอบทุกจุด (2) ให้ชุดเดียวกันจับข้อบกพร่องเมื่อเปิด `BUG_MODE=1` ได้ (ระยะ D5) (3) ทุก TC มีหลักฐาน GIF |

## 2. สภาพแวดล้อมและข้อมูลทดสอบ

### 2.1 บัญชีและค่าคงที่

| ค่า | ใช้ |
|---|---|
| `staff1` (`U1`) · `staff2` (`U2`) · `reviewer1` · `admin1` | รหัสผ่าน `Hw-test-pass` ทุกบัญชี · รหัสผิดที่ใช้ทดสอบ `wrong-pass` |
| `X-Test-Key: hw-test-key` | `POST /api/test/reset` · `POST /api/test/dispatcher` |
| `STUDENT_TAG` | `hw-32b-xp4xcb` (ต้องเห็นใน `build-stamp` และท้ายทุกบรรทัดของ `nginx_access.log`) |
| ล็อก NGINX | `/workspace/plans/invoiceflow-32b/app/logs/nginx_access.log` (ได้ path จาก `tools/stack.sh nginx-log`) · รูปแบบ `request_id|msec|upstream_addr|upstream_response_time|request_time|status|method|uri|hw-32b-xp4xcb` |

### 2.2 ไฟล์ภาพทดสอบ (สร้างด้วย Pillow)

- สคริปต์ `test/e2e/fixtures/make_fixtures.py` สร้างไฟล์ลง `test/e2e/fixtures/files/` · สร้างซ้ำได้ผลเดิมทุกครั้ง
- ภาพฐาน: JPEG ขาว 64 × 64 px (quality 90) · PNG ขาว 64 × 64 px · เนื้อภาพเหมือนกันได้เพราะผลของ mock มาจากชื่อไฟล์
- ไฟล์ขนาดพอดี: ภาพฐาน JPEG แล้วเติมไบต์ `0x00` หลัง marker EOI (`FF D9`) จนได้ขนาดตรง 5,242,879 · 5,242,880 · 5,242,881 ไบต์ (ตรวจด้วย `os.path.getsize` ในสคริปต์)
- ไฟล์ผิดชนิด: `bad_type.gif` (Pillow บันทึก GIF ขึ้นต้น `GIF89a`) · `bad_type.pdf` (ไบต์ขึ้นต้น `%PDF-1.4`) · `fake_gif.jpg` (เนื้อ GIF นามสกุล `.jpg`)
- **กติกาตั้งชื่อ (จากผลสำรวจ):** รูปแบบจำลองต้องอยู่**ต้นชื่อ** แล้วต่อด้วยส่วนต่อท้าย เช่น `n10000_v700_g10702_m0_k001.jpg` · ห้ามใส่คำนำหน้า (`t05_n…` จะถูกอ่านเป็นค่าเริ่มต้น `OK`) · ห้ามมีคำว่า `poison` หรือ `fail2` ในชื่อไฟล์ที่ไม่ได้ตั้งใจทดสอบ G5
- ชื่อไฟล์ตามสถานะที่ต้องการ (ใช้ในรายงาน): `OK` = `n10000_v700_g10700_m0_<tag>` · `WARN` = `n10000_v700_g10700_m1_<tag>` · `ALERT` = `n10000_v700_g10702_m0_<tag>` · `INVALID` = `n0_v0_g0_m0_<tag>` · `ERROR` = `n10000_v700_g10700_m0_poison_<tag>`

### 2.3 ขั้นตอนร่วม (อ้างในคอลัมน์ "ขั้นตอน" ของทุก TC)

| รหัส | ขั้นตอน |
|---|---|
| **P-RESET** | `POST /api/test/reset` header `X-Test-Key: hw-test-key` → คาด 200 · ล้างรายการ ผล รายงาน ตั้ง Dispatcher ทำงาน และ `data-seq` เริ่มใหม่ที่ 1 · **ประกาศเวลาที่จะ reset บนกระดานก่อน** เพราะเว็บใช้ร่วมกับ agent อื่น |
| **P-PAUSE / P-RESUME** | `POST /api/test/dispatcher` body `{"paused": true}` / `{"paused": false}` header `X-Test-Key` → 200 |
| **P-LOGIN(u)** | เปิด `/login` → กรอก `login-username` = u · `login-password` = `Hw-test-pass` → คลิก `login-submit` → รอออกจากหน้า `/login` |
| **P-UI-SUBMIT(u, files, urgent)** | P-LOGIN(u) → `/submit` → `setInputFiles` ที่ `submit-files` ด้วยรายการไฟล์ → ติ๊ก `submit-urgent` เมื่อ urgent → คลิก `submit-send` → เก็บ response ของ `POST /api/batches` (status · header `Retry-After`) ด้วย `page.waitForResponse` |
| **P-API-SUBMIT(u, files, urgent)** | ใช้ `request` context ของ Playwright ที่ล็อกอินเป็น u (`POST /api/auth/login`) → `POST /api/batches` แบบ multipart (ฟิลด์ไฟล์และฟิลด์ด่วนชื่อเดียวกับที่หน้า `/submit` ส่ง · TEST-DATA ระบุ `files[]`) → คืน status code · header · body · ใช้กับชุดใหญ่เพื่อไม่ให้ GIF ยาว |
| **P-WAIT(tag, n)** | poll `GET /api/results` ในนาม `reviewer1` ทุก 0.5 วินาที จนรายการที่ชื่อมี `tag` ครบ n รายการและไม่มีสถานะ `QUEUED`/`PROCESSING` · เกิน 60 วินาที (P-WAIT ของ G6 = 120 วินาที) → ไม่ผ่าน |
| **P-ROW(item)** | ในหน้า `/results` หา `[data-testid=result-row][data-item="<item>"]` → อ่านแอตทริบิวต์ `data-unit` `data-urgent` `data-status` `data-original-status` `data-seq` `data-attempts` `data-upstream` `data-request-id` → เลื่อนแถวเข้าจอและไฮไลต์ |
| **P-REPORT(u, unit)** | P-LOGIN(`reviewer1`) → `/report` (วันนี้ตามเวลา Asia/Bangkok) → อ่าน `[data-testid=report-row][data-unit=<unit>]` แอตทริบิวต์ `data-ok-rate` `data-alert` `data-total` `data-n-ok` `data-n-warn` `data-n-alert` `data-n-invalid` `data-n-error` |
| **P-COUNT(tag)** | นับรายการที่ชื่อมี `tag` จาก `GET /api/results` (`reviewer1`) → ใช้ยืนยันว่า "ไม่บันทึกรายการใดในชุดที่ถูกปฏิเสธ" (Δ = 0) |

### 2.4 การบันทึก GIF (ทุก TC)

- Playwright `recordVideo` ขนาด 960 × 540 เฉพาะ browser context ของช่วง "ตรวจผล" · ส่วนเตรียมข้อมูลจำนวนมากทำด้วย P-API-SUBMIT นอกวิดีโอ
- แปลงด้วย `ffmpeg -i in.webm -vf "fps=10,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse" -t 20 evidence/gif/TC-<รหัส>.gif`
- เพดาน: **10 fps · กว้าง 960 px · ยาว ≤ 20 วินาที · ≤ 3 MB ต่อไฟล์ · รวม ≤ 80 MB** → 93 ไฟล์ ต้องเฉลี่ย ≤ 0.86 MB · เป้า TC แถวเดียว 4–8 วินาที
- ทุก GIF แสดงแถบซ้อนบนหน้า (inject `div` fixed ด้านบน) ข้อความ `TC-<รหัส> · คาด: … · พบ: …` เพื่อให้ดูผลจาก GIF ได้โดยไม่ต้องอ่าน log
- ผลที่เป็น HTTP อย่างเดียว (status · `Retry-After` · CSV · ล็อก NGINX) ให้แสดงเป็น "การ์ดหลักฐาน" ด้วย `page.setContent()` (ตาราง request/response) แล้วถ่ายรวมกับหน้าเว็บที่เกี่ยว
- **TC ใช้เวลานาน ที่ออกแบบให้ GIF ≤ 20 วินาที:** TC-G4-1/2 · TC-G6-1…7 · TC-G10-1/3 · TC-RES-2 · TC-SYS-3/4 · TC-BUG-1 → เตรียมข้อมูลผ่าน API (ไม่ถ่าย) · ถ่ายเฉพาะหน้าผล/การ์ดหลักฐานหลังได้สถานะสุดท้าย

### 2.5 ลำดับการรันและการแยกข้อมูล

รัน serial (`workers: 1`) เพราะ reset และ Dispatcher เป็นทรัพยากรทั้งระบบ · กลุ่มที่ขึ้นต้นด้วย P-RESET ห้ามสลับกลางกลุ่ม

| ลำดับ | กลุ่ม | TC | เริ่มด้วย |
|---|---|---|---|
| 1 | ระบบและบัญชี | TC-SYS-1 · 2 · 5 · 6 · 8 | — |
| 2 | กติกาสถานะ | TC-R1-* · TC-R2-* · TC-R3-* · TC-R4-* · TC-PRI-* · TC-MOCK-1 · TC-G7-* (ชุดเดียว 19 ไฟล์) | P-RESET |
| 3 | รับชุด | TC-G1-* · TC-G2-* · TC-G3-* | P-RESET |
| 4 | Dispatcher | TC-G4-1 · TC-G4-2 · TC-G5-* | P-RESET ต่อ TC |
| 5 | เพดาน 429 | TC-G6-1 … 7 (ต่อเนื่องกัน) | P-RESET + P-PAUSE |
| 6 | แก้ผล | TC-G8-* | P-RESET |
| 7 | รายงาน | TC-G9-* · TC-G10-* · TC-G11-1 | P-RESET ต่อ TC (ยกเว้น G10-1+G10-2 ใช้ร่วมกัน) |
| 8 | สิทธิ์และหน้าผล | TC-G12-* · TC-RES-* | P-RESET |
| 9 | upstream | TC-SYS-3 → TC-SYS-7 | P-RESET (mock ทั้ง 2 ตัวต้อง up) |
| 10 | Failover | TC-SYS-4 (`tools/stack.sh stop-mock1` → ทดสอบ → `tools/stack.sh start-mock1`) | P-RESET |
| 11 | Bug hunt | TC-BUG-1 (`tools/stack.sh bug` → รันกลุ่ม 2–8 → `tools/stack.sh up`) | ระยะ D5 |
| 12 | หลักฐานนอกโหมดจำลอง | TC-GPU-1 … 3 | — |

---

## 3. Test Case

รูปแบบทุกข้อ: **ข้อมูลเข้า** = ไฟล์/ค่า/บัญชีที่ใช้ · **ขั้นตอน** = ลำดับการทำ (อ้าง P-xx ในหัวข้อ 2.3) · **ผลที่คาด** = เงื่อนไขที่ตรวจด้วย assertion · ทุกข้อมี GIF `evidence/gif/TC-<รหัส>.gif`

### 3.1 กติกาสถานะ R1–R4 · G7 · รูปแบบจำลอง (Test Case ขั้นต่ำหัวข้อ 9 + G7)

**ขั้นตอนร่วมของกลุ่ม (ทำครั้งเดียว ไม่ถ่าย):** P-RESET → P-API-SUBMIT(`staff1`, 19 ไฟล์ในตารางนี้, ปกติ) → P-WAIT(19 ไฟล์) · ขั้นตอนเฉพาะข้อ (ถ่าย GIF): P-LOGIN(`staff1`) → `/results` → P-ROW(ไฟล์ของข้อนั้น) → ตรวจ `data-status` และ `data-original-status`

| รหัส | ทดสอบ | ข้อมูลเข้า | ขั้นตอน | ผลที่คาด | V · ระดับ |
|---|---|---|---|---|---|
| TC-R1-1 | R1 ต่ำกว่าเส้น D = 0 | `n10000_v700_g10700_m0.jpg` | ขั้นตอนร่วม → P-ROW(ไฟล์) | `data-status="OK"` · `data-original-status="OK"` | V2 · P1 |
| TC-R1-2 | R1 เท่ากับเส้น D = 1 (เกิน) | `n10000_v700_g10701_m0.jpg` | ขั้นตอนร่วม → P-ROW(ไฟล์) | `OK` (D = 1 ไม่เกิน 1) | V2 · P1 |
| TC-R1-3 | R1 สูงกว่าเส้น D = 2 (เกิน) | `n10000_v700_g10702_m0.jpg` | ขั้นตอนร่วม → P-ROW(ไฟล์) | `ALERT` | V2 · P1 |
| TC-R1-4 | R1 D = 2 ทางขาด | `n10000_v700_g10698_m0.jpg` | ขั้นตอนร่วม → P-ROW(ไฟล์) | `ALERT` | V2 · P1 |
| TC-R2-1 | R2 ต่ำกว่าเส้น `gross_c` 999,999 | `n934579_v65420_g999999_m0.jpg` | ขั้นตอนร่วม → P-ROW(ไฟล์) | `OK` | V3 · P1 |
| TC-R2-2 | R2 เท่ากับเส้น 1,000,000 | `n934579_v65421_g1000000_m0.jpg` | ขั้นตอนร่วม → P-ROW(ไฟล์) | `WARN` | V3 · P1 |
| TC-R2-3 | R2 สูงกว่าเส้น 1,000,001 | `n934579_v65422_g1000001_m0.jpg` | ขั้นตอนร่วม → P-ROW(ไฟล์) | `WARN` | V3 · P1 |
| TC-R3-1 | R3 M = 0 | `n10000_v700_g10700_m0_r3.jpg` | ขั้นตอนร่วม → P-ROW(ไฟล์) | `OK` | V4 · P1 |
| TC-R3-2 | R3 M = 1 | `n10000_v700_g10700_m1.jpg` | ขั้นตอนร่วม → P-ROW(ไฟล์) → ตรวจ `GET /api/results` ของรายการนี้ | `WARN` · `invoice_no` = `null` · `invoice_date` `seller` `client` = `MOCK` (DC-2) | V4 · P1 |
| TC-R3-3 | R3 M = 2 | `n10000_v700_g10700_m2.jpg` | ขั้นตอนร่วม → P-ROW(ไฟล์) | `ALERT` | V4 · P1 |
| TC-R4-1 | R4 `gross_c` = `null` | `n0_v0_g0_m0.jpg` | ขั้นตอนร่วม → P-ROW(ไฟล์) | `INVALID` | V5 · P1 |
| TC-R4-2 | R4 เท่ากับเส้น `gross_c` = 1 | `n1_v0_g1_m0.jpg` | ขั้นตอนร่วม → P-ROW(ไฟล์) | `OK` | V5 · P1 |
| TC-R4-3 | R4 สูงกว่าเส้น `gross_c` = 2 | `n2_v0_g2_m0.jpg` | ขั้นตอนร่วม → P-ROW(ไฟล์) | `OK` | V5 · P1 |
| TC-PRI-1 | G7 R2 (`WARN`) + R3 M=2 (`ALERT`) | `n934579_v65421_g1000000_m2.jpg` | ขั้นตอนร่วม → P-ROW(ไฟล์) | `ALERT` | V6 · P1 |
| TC-PRI-2 | G7 R4 (`INVALID`) + R3 M=2 | `n10000_v700_g0_m2.jpg` | ขั้นตอนร่วม → P-ROW(ไฟล์) | `INVALID` | V6 · P1 |
| TC-MOCK-1 | ชื่อไม่ตรงรูปแบบ → ค่าเริ่มต้น | `scan.jpg` | ขั้นตอนร่วม → P-ROW(`scan.jpg`) | `OK` (= `n10000_v700_g10700_m0`) | V1 · P1 |
| TC-G7-3 | G7 R1 (`ALERT`) + R3 M=1 (`WARN`) | `n10000_v700_g10702_m1.jpg` | ขั้นตอนร่วม → P-ROW(ไฟล์) | `ALERT` | V6 · P2 |
| TC-G7-4 | G7 R2 + R3 M=1 (`WARN` + `WARN`) | `n934579_v65421_g1000000_m1.jpg` | ขั้นตอนร่วม → P-ROW(ไฟล์) | `WARN` | V6 · P2 |
| TC-G7-5 | G7 R4 + R3 M=4 | `n0_v0_g0_m4.jpg` | ขั้นตอนร่วม → P-ROW(ไฟล์) | `INVALID` | V6 · P2 |

### 3.2 G1 · G2 · ขนาดชุดและไฟล์

ทุกไฟล์ใช้ชื่อที่ได้ `OK` · ทุกข้อเริ่มด้วย P-COUNT ก่อนส่ง และตรวจ Δ หลังส่ง · ผู้ส่ง `staff1` · กลุ่มเริ่มด้วย P-RESET ครั้งเดียว

| รหัส | ทดสอบ | ข้อมูลเข้า | ขั้นตอน | ผลที่คาด | V · ระดับ |
|---|---|---|---|---|---|
| TC-G1-1 | G1 ชุดว่าง 0 ไฟล์ | API multipart ไม่มีไฟล์ · UI ไม่เลือกไฟล์ | (ก) P-API-SUBMIT ไม่มีไฟล์ (ข) P-LOGIN(`staff1`) → `/submit` → คลิก `submit-send` โดยไม่เลือกไฟล์ | (ก) HTTP 400 (ข) `submit-error` มองเห็น · Δ = 0 | V7 · P2 |
| TC-G1-2 | G1 ขอบล่าง 1 ไฟล์ | `n10000_v700_g10700_m0_b01.jpg` | P-UI-SUBMIT(`staff1`, 1 ไฟล์) → P-WAIT(`_b01`, 1) | 201 · ไม่มี `submit-error` · Δ = 1 · สถานะ `OK` | V7 · P2 |
| TC-G1-3 | G1 ต่ำกว่าเส้น 29 | `n10000_v700_g10700_m0_c01` … `_c29.jpg` | P-UI-SUBMIT(`staff1`, 29 ไฟล์) | 201 · Δ = 29 | V7 · P2 |
| TC-G1-4 | G1 เท่ากับเส้น 30 + เวลา 60 วินาที | `n10000_v700_g10700_m0_d01` … `_d30.jpg` | P-UI-SUBMIT(`staff1`, 30 ไฟล์) → จับเวลา → P-WAIT(`_d`, 30) | 201 · Δ = 30 · ทั้ง 30 ได้สถานะสุดท้ายภายใน **60 วินาที** (NFR-08) | V7 · P1 |
| TC-G1-5 | G1 สูงกว่าเส้น 31 | `n10000_v700_g10700_m0_e01` … `_e31.jpg` | P-UI-SUBMIT(`staff1`, 31 ไฟล์) | 400 · `submit-error` มองเห็น · Δ(`_e`) = 0 | V7 · P1 |
| TC-G2-1 | G2 ต่ำกว่าเส้น 5,242,879 ไบต์ | `n10000_v700_g10700_m0_s5242879.jpg` | P-UI-SUBMIT(`staff1`, 1 ไฟล์) | 201 · Δ = 1 | V7 · P2 |
| TC-G2-2 | G2 เท่ากับเส้น 5,242,880 ไบต์ | `n10000_v700_g10700_m0_s5242880.jpg` | P-UI-SUBMIT(`staff1`, 1 ไฟล์) → P-WAIT | 201 · Δ = 1 · สถานะ `OK` | V7 · P1 |
| TC-G2-3 | G2 สูงกว่าเส้น 5,242,881 ไบต์ ปนไฟล์ปกติ | `n10000_v700_g10700_m0_s5242881.jpg` + `n10000_v700_g10700_m0_g01.jpg` + `_g02.jpg` | P-UI-SUBMIT(`staff1`, 3 ไฟล์) | 400 · `submit-error` · Δ(`_s5242881` และ `_g0`) = 0 (ปฏิเสธทั้งชุด 3 ไฟล์) | V7 · P1 |
| TC-G2-4 | G2 ชนิด PNG | `n10000_v700_g10700_m0_png.png` | P-UI-SUBMIT(`staff1`, 1 ไฟล์) → P-WAIT | 201 · สถานะ `OK` | — · P2 |
| TC-G2-5 | G2 GIF ปนในชุด | `bad_type.gif` + `n10000_v700_g10700_m0_h01.jpg` | P-UI-SUBMIT(`staff1`, 2 ไฟล์) | 400 · `submit-error` · Δ = 0 ทั้ง 2 ไฟล์ | — · P2 |
| TC-G2-6 | G2 PDF | `bad_type.pdf` | P-API-SUBMIT(`staff1`, 1 ไฟล์) (UI จำกัด accept จึงส่งผ่าน API) + การ์ดหลักฐาน | 400 · Δ = 0 | — · P2 |
| TC-G2-7 | G2 ตรวจ magic bytes ไม่ใช่นามสกุล | `fake_gif.jpg` (เนื้อ GIF) | P-UI-SUBMIT(`staff1`, 1 ไฟล์) | 400 · `submit-error` · Δ = 0 | — · P2 |

### 3.3 G3 · ชุดด่วน

ผู้ส่ง `staff1` · ติ๊ก `submit-urgent` เว้นแต่ระบุ

| รหัส | ทดสอบ | ข้อมูลเข้า | ขั้นตอน | ผลที่คาด | V · ระดับ |
|---|---|---|---|---|---|
| TC-G3-1 | G3 ต่ำกว่าเส้น ด่วน 4 | `n10000_v700_g10700_m0_u01` … `_u04.jpg` | P-UI-SUBMIT(`staff1`, 4 ไฟล์, ด่วน) → `/results` → P-ROW ทั้ง 4 | 201 · Δ = 4 · ทุกแถว `data-urgent="true"` | V8 · P2 |
| TC-G3-2 | G3 เท่ากับเส้น ด่วน 5 | `n10000_v700_g10700_m0_v01` … `_v05.jpg` | P-UI-SUBMIT(`staff1`, 5 ไฟล์, ด่วน) → P-ROW ทั้ง 5 | 201 · Δ = 5 · ทุกแถว `data-urgent="true"` | V8 · P1 |
| TC-G3-3 | G3 สูงกว่าเส้น ด่วน 6 | `n10000_v700_g10700_m0_w01` … `_w06.jpg` | P-UI-SUBMIT(`staff1`, 6 ไฟล์, ด่วน) | 400 · `submit-error` · Δ(`_w`) = 0 | V8 · P1 |
| TC-G3-4 | ชุดปกติ 6 ไม่ถูกจำกัดด้วย G3 | `n10000_v700_g10700_m0_x01` … `_x06.jpg` (ไม่ติ๊ก) | P-UI-SUBMIT(`staff1`, 6 ไฟล์, ปกติ) → P-ROW ทั้ง 6 | 201 · Δ = 6 · ทุกแถว `data-urgent="false"` | V8 · P1 |

### 3.4 G4 · ลำดับ 4 : 1 และ G5 · ลองซ้ำ

| รหัส | ทดสอบ | ข้อมูลเข้า | ขั้นตอน | ผลที่คาด | V · ระดับ |
|---|---|---|---|---|---|
| TC-G4-1 | G4 มีปกติรอ (ด่วนติดกัน 3 → ด่วนต่อได้ · ติดกัน 4 → ต้องเป็นปกติ) | ปกติ 10: `n10000_v700_g10700_m0_N01` … `_N10.jpg` · ด่วน 5: `_U01` … `_U05` · ด่วน 5: `_U06` … `_U10` | P-RESET → P-PAUSE → P-API-SUBMIT(`staff1`, ปกติ 10) → P-API-SUBMIT(ด่วน 5) → P-API-SUBMIT(ด่วน 5) → P-RESUME → P-WAIT(20) → (ถ่าย) P-LOGIN(`reviewer1`) → `/results` → ตารางซ้อนเรียงตาม `data-seq` | `data-seq` 1–20 ไม่ซ้ำไม่ข้าม · ลำดับ U01 U02 U03 U04 **N01** U05 U06 U07 U08 **N02** U09 U10 **N03** N04–N10 · ไม่มีด่วนติดกันเกิน 4 ขณะมีปกติรอ · seq ของ U01–U10 ทุกตัว < seq ของ N03 (= 13) · ในกลุ่มเดียวกันเรียงตามลำดับรับ | V9 · P1 |
| TC-G4-2 | G4 ไม่มีปกติรอ → ด่วนติดกันได้ไม่จำกัด | ด่วน 5 + 5: `n10000_v700_g10700_m0_A01` … `_A10.jpg` | P-RESET → P-PAUSE → P-API-SUBMIT(ด่วน 5) ×2 → P-RESUME → P-WAIT(10) → (ถ่าย) `/results` เรียงตาม `data-seq` | `data-seq` 1–10 เป็นด่วนทั้งหมดตามลำดับ A01…A10 | V9 · P2 |
| TC-G5-1 | G5 ล้มเหลว 2 ครั้ง ครั้งที่ 3 สำเร็จ | `n10000_v700_g10700_m0_fail2.jpg` (ชุดเดียวกับ G5-2 · G5-3) | P-RESET → P-UI-SUBMIT(`staff1`, 3 ไฟล์ของ G5-1/2/3) → P-WAIT(3) → P-ROW(ไฟล์) | `data-status="OK"` · `data-attempts="3"` | V10 · P1 |
| TC-G5-2 | G5 ล้มเหลว 3 ครั้ง → `ERROR` ไม่มีครั้งที่ 4 | `n10000_v700_g10700_m0_poison.jpg` | ต่อจาก G5-1 → P-ROW(ไฟล์) → รอเพิ่ม 5 วินาที แล้วอ่านซ้ำ | `data-status="ERROR"` · `data-attempts="3"` และยังเป็น 3 หลังรอ (ไม่มีครั้งที่ 4) · `data-seq` มีค่าเดียว | V10 · P1 |
| TC-G5-3 | G5 รายการอื่นในชุดไม่ได้รับผลกระทบ | `n10000_v700_g10700_m0_ok1.jpg` | ต่อจาก G5-1 → P-ROW(ไฟล์) | `data-status="OK"` · `data-attempts="1"` | V10 · P1 |
| TC-G5-4 | G5 ผู้ส่งส่งรายการ `ERROR` ใหม่ได้ | `n10000_v700_g10700_m0_poison.jpg` ซ้ำเป็นชุดใหม่ | ต่อจาก G5-2 → P-UI-SUBMIT(`staff1`, 1 ไฟล์) → P-WAIT → `/results` | มี 2 แถว `data-item` เดียวกัน · แถวใหม่ (บนสุด) `ERROR` `data-attempts="3"` `data-request-id` ต่างจากแถวเดิม · แถวเดิมยัง `ERROR` attempts 3 ไม่เปลี่ยน | — · P2 |

### 3.5 G6 · เพดาน 429 (ต่อเนื่องกัน · GIF ถ่ายเฉพาะช่วงตรวจ)

**เตรียม (ไม่ถ่าย):** P-RESET → P-PAUSE → P-API-SUBMIT(`staff1`, ชุดปกติ 30 ×5 แล้ว 19 ×1) ไฟล์ `n10000_v700_g10700_m0_q001` … `_q169.jpg` → ตรวจ `telemetry-pending` = 169 · TC-G6-1…7 ทำต่อกันตามลำดับ (P ในตารางคือค่าก่อนส่ง)

| รหัส | ทดสอบ | ข้อมูลเข้า | ขั้นตอน | ผลที่คาด | V · ระดับ |
|---|---|---|---|---|---|
| TC-G6-1 | P + n = 199 → รับ | P = 169 · ชุดปกติ 30 (`_q170` … `_q199`) | P-API-SUBMIT(`staff1`, 30) → (ถ่าย) การ์ดหลักฐาน + `/telemetry` (`admin1`) | 201 · `telemetry-pending` = 199 | V11 · P2 |
| TC-G6-2 | P + n = 200 → รับ | P = 199 · ชุดปกติ 1 (`_q200`) | P-UI-SUBMIT(`staff1`, 1) → (ถ่าย) `/telemetry` | 201 · ไม่มี `submit-error` · `telemetry-pending` = **200** | V11 · P1 |
| TC-G6-3 | P + n = 201 → 429 | P = 200 · ชุดปกติ 1 (`_q201`) | P-UI-SUBMIT(`staff1`, 1) จับ response | HTTP **429** · header `Retry-After: 60` · `submit-error` มองเห็น (บอกให้รอ) · P-COUNT(`_q201`) = 0 | V11 · P1 |
| TC-G6-4 | Retry-After ที่ P + n = 208 | P = 200 · ชุดปกติ 8 (`_r01`…`_r08`) | P-API-SUBMIT(`staff1`, 8) → การ์ดหลักฐาน | 429 · `Retry-After: 60` · Δ = 0 | — · P2 |
| TC-G6-5 | Retry-After ที่ P + n = 209 | P = 200 · ชุดปกติ 9 | P-API-SUBMIT(`staff1`, 9) → การ์ดหลักฐาน | 429 · `Retry-After: 120` · Δ = 0 | — · P2 |
| TC-G6-6 | Retry-After ที่ P + n = 217 · ข้ามหน่วยงาน | P = 200 · ชุดปกติ 17 ส่งโดย `staff2` | P-API-SUBMIT(`staff2`, 17) → การ์ดหลักฐาน | 429 · `Retry-After: 180` (P นับทั้งระบบ) · Δ = 0 | — · P2 |
| TC-G6-7 | ชุดด่วนไม่ถูกนับและไม่ถูกปฏิเสธ + คิวระบาย | P = 200 · ชุดด่วน 5 (`_qu1`…`_qu5`) | P-UI-SUBMIT(`staff1`, 5, ด่วน) → `/telemetry` → P-RESUME → P-WAIT(205, 120 วินาที) → `/results` | 201 · `telemetry-pending` ยัง 200 หลังรับด่วน · ทั้งหมด **205** แถว (ชุดที่ได้ 429 ไม่มีแถว) ได้ `OK` ครบ · `telemetry-pending` ลดเป็น 0 | V11 · P1 |

### 3.6 G8 · การแก้ผล

**เตรียม:** P-RESET → P-API-SUBMIT(`staff1`, `n10000_v700_g10702_m0_ov.jpg` และ `n10000_v700_g10700_m0_poison_g8.jpg`) → P-WAIT(2) (ได้ `ALERT` และ `ERROR`) · แก้เป็นผ่านกล่องโต้ตอบ: คลิก `override-open` ในแถว → เลือก `override-status` → พิมพ์ `override-reason` → คลิก `override-submit`

| รหัส | ทดสอบ | ข้อมูลเข้า | ขั้นตอน | ผลที่คาด | V · ระดับ |
|---|---|---|---|---|---|
| TC-G8-1 | เหตุผล 9 ตัวอักษร → ปฏิเสธ | `reviewer1` · แถว `_ov` · สถานะ `OK` · เหตุผล `ยอดรวมผิด` (9) | P-LOGIN(`reviewer1`) → `/results` → เปิดกล่องแก้ของแถว `_ov` → กรอก → ส่ง | `override-error` มองเห็น · แถวยัง `data-status="ALERT"` | V12 · P1 |
| TC-G8-2 | เหตุผล 10 ตัวอักษร → รับ · เก็บสถานะเดิม | `reviewer1` · `OK` · `ยอดรวมผิดๆ` (10) | ต่อจาก G8-1 → กรอกใหม่ → ส่ง → reload `/results` | ไม่มี `override-error` · `data-status="OK"` · `data-original-status="ALERT"` | V12 · P1 |
| TC-G8-3 | เหตุผล 11 ตัวอักษร → รับ · แก้ซ้ำ | `reviewer1` · `WARN` · `เลขที่ใบผิด` (11) | ต่อจาก G8-2 → แก้แถวเดิมอีกครั้ง | `data-status="WARN"` · `data-original-status` ยังเป็น `ALERT` | V12 · P1 |
| TC-G8-4 | ตัดช่องว่างหัวท้ายก่อนนับ | `reviewer1` · `OK` · `"  ยอดรวมผิด  "` (ยาว 13 · หลังตัด 9) | ต่อจาก G8-3 → กรอก → ส่ง | `override-error` · สถานะยัง `WARN` | V12 · P2 |
| TC-G8-5 | ผู้ส่งงานแก้ผลไม่ได้ | `staff1` · body `{"status":"OK","reason":"ยอดรวมผิดๆ"}` | P-LOGIN(`staff1`) → `/results` → ตรวจแถว `_ov` → เรียก `POST /api/results/{id}/override` ด้วยคุกกี้ `staff1` → การ์ดหลักฐาน | ไม่มีปุ่ม `override-open` ในแถว (count = 0) · API ตอบ **403** · สถานะไม่เปลี่ยน | V12 V14 · P1 |
| TC-G8-6 | ผู้ดูแลระบบแก้ผลไม่ได้ | `admin1` · body เดียวกับ G8-5 | ล็อกอิน `admin1` ผ่าน API → `POST /api/results/{id}/override` → การ์ดหลักฐาน | **403** · สถานะไม่เปลี่ยน | V12 V14 · P1 |
| TC-G8-7 | ประวัติการแก้ครบและตัวเลือกสถานะจำกัด | แถว `_ov` หลัง G8-2/G8-3 | `reviewer1` เปิดกล่องแก้ → อ่าน `option` ของ `override-status` → `GET /api/results/{id}` ดู `history` → การ์ดหลักฐาน | ตัวเลือกเป็น `OK` `WARN` `ALERT` `INVALID` เท่านั้น · `history` มี 2 รายการ (G8-2 · G8-3) แต่ละรายการมีสถานะเดิม สถานะใหม่ เหตุผล ผู้แก้ = `reviewer1` เวลา · ไม่มีรายการของ G8-1/G8-4/G8-5/G8-6 | — · P2 |
| TC-G8-8 | แก้รายการ `ERROR` ได้ | แถว `_poison_g8` · `OK` · `แก้เป็นปกติแล้ว` (15) | `reviewer1` เปิดกล่องแก้แถว `_poison_g8` → ส่ง | `data-status="OK"` · `data-original-status="ERROR"` · `data-attempts` ยัง 3 | — · P2 |

### 3.7 G9 · G10 · G11 · รายงานรายวัน

ทุกข้อ: P-RESET → P-API-SUBMIT ตามข้อมูลเข้า (ชุดละ ≤ 30 · ชื่อต่อท้าย `_k###`) → P-WAIT → (ถ่าย) P-REPORT · ห้ามรันช่วง 16:55–17:05 UTC (เปลี่ยนวันของ Asia/Bangkok) · อัตราที่คาดคำนวณด้วยจำนวนเต็ม `tenths = floor((ok × 2000 + d) ÷ (2 × d))`

| รหัส | ทดสอบ | ข้อมูลเข้า | ขั้นตอน | ผลที่คาด | V · ระดับ |
|---|---|---|---|---|---|
| TC-G10-1 | G10 ต่ำกว่าเกณฑ์ 0.1 → แดง | `staff1` (`U1`): OK 107 · WARN 20 · ALERT 7 (134 รายการ · 5 ชุด) | ทุกข้อร่วม → P-REPORT(`U1`) | `data-ok-rate="79.9"` · `data-alert="red"` · `data-total="134"` | V13 · P1 |
| TC-G10-2 | G10 เท่ากับเกณฑ์ → ไม่แดง | `staff2` (`U2`): OK 4 · WARN 1 (วันเดียวกับ G10-1 · ไม่ reset ระหว่างกัน) | ต่อจาก G10-1 → P-REPORT(`U2`) | `data-ok-rate="80.0"` · `data-alert="none"` · `data-total="5"` | V13 · P1 |
| TC-G10-3 | G10 สูงกว่าเกณฑ์ 0.1 → ไม่แดง | `staff1`: OK 109 · WARN 20 · ALERT 7 (136 รายการ) | ทุกข้อร่วม → P-REPORT(`U1`) | `data-ok-rate="80.1"` · `data-alert="none"` | V13 · P1 |
| TC-G10-4 | ชุดเร็ว 75.0 | `staff1`: OK 3 · WARN 1 | ทุกข้อร่วม → P-REPORT(`U1`) | `75.0` · `red` | V13 · P2 |
| TC-G10-5 | ชุดเร็ว 80.0 | `staff1`: OK 4 · WARN 1 | ทุกข้อร่วม → P-REPORT(`U1`) | `80.0` · `none` | V13 · P2 |
| TC-G10-6 | ชุดเร็ว 83.3 | `staff1`: OK 5 · WARN 1 | ทุกข้อร่วม → P-REPORT(`U1`) | `83.3` · `none` | V13 · P2 |
| TC-G9-1 | G9 ไม่นับ `INVALID` `ERROR` ในตัวหาร · `total` | `staff1`: OK 4 · WARN 1 · INVALID 2 · ERROR 1 | ทุกข้อร่วม → P-REPORT(`U1`) | `data-ok-rate="80.0"` · `data-total="8"` · `data-n-ok="4"` `data-n-warn="1"` `data-n-alert="0"` `data-n-invalid="2"` `data-n-error="1"` · `none` | V13 · P1 |
| TC-G9-2 | G9 ใช้สถานะหลังแก้ผล | `staff1`: OK 3 · WARN 2 → `reviewer1` แก้ WARN 1 รายการเป็น `OK` เหตุผล `ปรับตามต้นฉบับ` | ทุกข้อร่วม → P-REPORT(`U1`) (ก่อน) → แก้ผลตาม G8 → reload `/report` (หลัง) | ก่อน `60.0` `red` → หลัง `80.0` `none` · `data-n-ok` 3 → 4 | V13 · P1 |
| TC-G9-3 | G9 ตัวหาร 0 → `NA` · หน่วยงานไม่มีรายการ | `staff1`: INVALID 1 · ERROR 1 · `U2` ไม่ส่ง | ทุกข้อร่วม → P-REPORT(`U1`, `U2`) | `U1`: `NA` · `none` · `data-total="2"` · `U2`: แถวยังแสดง `NA` · `data-total="0"` | V13 · P2 |
| TC-G9-4 | `report-date` เริ่มที่วันนี้ Asia/Bangkok · เปลี่ยนวันได้ | ข้อมูลของ G9-3 · วันก่อนหน้า | P-LOGIN(`reviewer1`) → `/report` → อ่านค่า `report-date` → เปลี่ยนเป็นวันก่อนหน้า | ค่าเริ่มต้น = วันที่ปัจจุบันตาม Asia/Bangkok (คำนวณจากนาฬิกาเครื่องทดสอบ) · วันก่อนหน้า: `U1` `U2` `data-total="0"` `NA` | — · P2 |
| TC-G9-5 | G9 ปัดครึ่งขึ้นที่ x.x5 พอดี | `staff1`: OK 1 · WARN 15 (ชุดเดียว 16) | ทุกข้อร่วม → P-REPORT(`U1`) | 1 ÷ 16 = 6.25 → **`6.3`** · `red` | — · P2 |
| TC-G9-6 | G9 ทศนิยมไม่รู้จบ | `staff1`: OK 2 · WARN 1 | ทุกข้อร่วม → P-REPORT(`U1`) | 2 ÷ 3 = 66.666… → **`66.7`** · `red` | — · P2 |
| TC-G11-1 | G11 ไฟล์ CSV คอลัมน์และตัวเลขตรง `report-row` | ข้อมูลของ TC-G9-1 (`U2` ไม่มีรายการ) | ต่อจาก G9-1 → คลิก `report-export-csv` → `page.waitForEvent('download')` → อ่านไฟล์ → การ์ดหลักฐานแสดง CSV คู่กับแอตทริบิวต์ `report-row` | บรรทัดแรก `date,unit,total,ok,warn,alert,invalid,error,ok_rate` ตรงลำดับ · `<วันนี้>,U1,8,4,1,0,2,1,80.0` · `<วันนี้>,U2,0,0,0,0,0,0,NA` · ทุกค่าตรงกับ `report-row` ของหน่วยเดียวกัน · `date` = ค่า `report-date` | V13 · P1 |

### 3.8 G12 · สิทธิ์ และหน้าผล

**เตรียม:** P-RESET → P-API-SUBMIT(`staff1`, `n10000_v700_g10700_m0_u1only.jpg`) · P-API-SUBMIT(`staff2`, `n10000_v700_g10700_m0_u2only.jpg`) → P-WAIT(2)

| รหัส | ทดสอบ | ข้อมูลเข้า | ขั้นตอน | ผลที่คาด | V · ระดับ |
|---|---|---|---|---|---|
| TC-G12-1 | ผู้ส่งงานเห็นเฉพาะหน่วยงานตัวเอง | `staff2` | P-LOGIN(`staff2`) → `/results` → นับแถว `data-unit="U1"` · `GET /api/results` | ไม่มีแถว `U1` (count = 0) · เห็น `_u2only` `data-unit="U2"` · API ไม่มีรายการ `U1` | V14 · P1 |
| TC-G12-2 | ผู้ตรวจทานเห็นทุกหน่วยงาน | `reviewer1` | P-LOGIN(`reviewer1`) → `/results` | เห็นทั้ง `_u1only` (`U1`) และ `_u2only` (`U2`) · มีปุ่ม `override-open` | V14 · P1 |
| TC-G12-3 | ผู้ดูแลระบบส่งงานไม่ได้ | `admin1` · ไฟล์ `n10000_v700_g10700_m0_adm.jpg` | P-LOGIN(`admin1`) → เปิด `/submit` · `POST /api/batches` ด้วยคุกกี้ `admin1` | หน้า `/submit` พากลับ `/login` (หรือ 403) · API **403** · P-COUNT(`_adm`) = 0 | V14 · P1 |
| TC-G12-4 | ผู้ดูแลระบบแก้ผลไม่ได้ (UI) | `admin1` | P-LOGIN(`admin1`) → เปิด `/results` · เรียก `POST /api/results/{id}/override` ของ `_u1only` | `/results` พากลับ `/login` · API **403** | V14 · P1 |
| TC-G12-5 | ผู้ส่งงานเปิด `/telemetry` และ `/report` ไม่ได้ | `staff1` | P-LOGIN(`staff1`) → เปิด `/telemetry` → เปิด `/report` · `GET /api/telemetry` | ทั้ง 2 หน้าพากลับ `/login` · API 401/403 | V14 · P1 |
| TC-G12-6 | ผู้ดูแลระบบเห็น `/telemetry` | `admin1` | P-LOGIN(`admin1`) → `/telemetry` | เห็น `telemetry-pending` (ตัวเลข ≥ 0) และ `upstream-row` 2 แถว แต่ละแถวมี `data-upstream` `data-state` (`up`/`down`) `data-count` | — · P1 |
| TC-G12-7 | ไม่ล็อกอินเข้าหน้าใดไม่ได้ | ไม่มีคุกกี้ | เปิด `/results` `/submit` `/report` `/telemetry` · `GET /api/results` | ทุกหน้าพากลับ `/login` · API 401 | — · P2 |
| TC-G12-8 | ผู้ตรวจทานส่งงานและดู `/telemetry` ไม่ได้ | `reviewer1` | P-LOGIN(`reviewer1`) → `/submit` → `/telemetry` · `POST /api/batches` | ทั้ง 2 หน้าพากลับ `/login` · API 403 · เปิด `/report` ได้ | — · P2 |
| TC-G12-9 | ผู้ดูแลระบบดูผลและรายงานไม่ได้ | `admin1` | P-LOGIN(`admin1`) → `/report` · `GET /api/results` · `GET /api/report` | `/report` พากลับ `/login` · API 403 | — · P2 |
| TC-RES-1 | แอตทริบิวต์ `result-row` ครบ · ค่าที่อ่าน (DC-1) · D · กติกา · `conf_pct` | `staff1`: `n934579_v65421_g1000000_m0_res.jpg` · `n10000_v700_g10702_m1_res.jpg` | P-API-SUBMIT → P-WAIT → (ถ่าย) P-LOGIN(`staff1`) → `/results` → P-ROW ทั้ง 2 → เปิดรายละเอียดแถว · `GET /api/results` | ทุกแถวมีแอตทริบิวต์ครบ 9 ตัว: `data-item` = ชื่อไฟล์ · `data-unit="U1"` · `data-urgent="false"` · `data-status` = `data-original-status` (`WARN` · `ALERT`) · `data-seq` เลขจำนวนเต็ม ≥ 1 · `data-attempts="1"` · `data-upstream` ไม่ว่างและตรงกับ `data-upstream` ของ `upstream-row` หนึ่งแถว · `data-request-id` ไม่ว่างไม่ซ้ำ · หน้าแสดงยอด 934579 / 65421 / 1000000 เซนต์ (จาก `"$ 9 345,79"` ฯลฯ) · D = 0 และ 2 · กติกาที่ติด R2 · R1+R3 · `conf_pct` = 90 | V1 · P2 |
| TC-RES-2 | `/results` ≥ 300 แถวหน้าเดียว ใหม่อยู่บน | `staff1`: 10 ชุด × 30 `n10000_v700_g10700_m0_p001` … `_p300.jpg` + `_newest.jpg` | P-RESET → ส่งทีละชุดและ P-WAIT ก่อนชุดถัดไป (กัน G6) → P-UI-SUBMIT(`_newest`) → (ถ่าย) P-LOGIN(`reviewer1`) → `/results` → เลื่อนลงล่างสุด | `result-row` = **301** แถวในหน้าเดียว · ไม่มีตัวแบ่งหน้า/ปุ่มโหลดเพิ่ม · แถวแรก `data-item` = `_newest` · แถวสุดท้าย = `_p001` | — · P2 |
| TC-RES-3 | ภาพต้นฉบับตามสิทธิ์ (US-23) | id ของ `_u1only` | `reviewer1` เปิด `GET /api/results/{id}/image` ในแท็บ · `staff2` และผู้ไม่ล็อกอินเรียก URL เดียวกัน → การ์ดหลักฐาน | `reviewer1` 200 `Content-Type: image/jpeg` แสดงภาพ · `staff2` 403 หรือ 404 · ไม่ล็อกอิน 401 | — · P2 |

### 3.9 ระบบ · upstream · Failover · บัญชี

| รหัส | ทดสอบ | ข้อมูลเข้า | ขั้นตอน | ผลที่คาด | V · ระดับ |
|---|---|---|---|---|---|
| TC-SYS-1 | `/api/health` | — | `tools/stack.sh status` → `GET /api/health` → การ์ดหลักฐาน | 200 · body `{"status":"ok"}` (ถ้าเพิ่งเปิดระบบ: ภายใน 600 วินาทีหลัง `tools/stack.sh up`) | V1 · P1 |
| TC-SYS-2 | ล็อกอินครบ 4 บัญชี · รหัสผิดเข้าไม่ได้ | `staff1` `staff2` `reviewer1` `admin1` / `Hw-test-pass` · `staff1` / `wrong-pass` | P-LOGIN แต่ละบัญชี → ตรวจหน้าปลายทาง → ออกจากระบบ · ล็อกอิน `staff1` ด้วย `wrong-pass` | 4 บัญชีออกจาก `/login` ได้ · รหัสผิด: ยังอยู่ `/login` และ `login-error` มองเห็น · ไม่มีคุกกี้เซสชัน | V1 · P1 |
| TC-SYS-3 | 2 upstream รับงาน (least_conn) + ล็อก NGINX | P-RESET (mock ทั้ง 2 up) · `staff1` ส่ง 30 รายการ `n10000_v700_g10700_m0_t01` … `_t30.jpg` | จดจำนวนบรรทัดของ `nginx_access.log` → P-API-SUBMIT(30) → P-WAIT(30) → (ถ่าย) P-LOGIN(`admin1`) → `/telemetry` → การ์ดหลักฐานแสดงบรรทัดล็อกใหม่ | `upstream-row` = **2** แถว · `data-count` > 0 ทั้งคู่ · ผลรวม `data-count` ≥ 30 · ทั้ง 30 รายการ `OK` · บรรทัดใหม่ในล็อกมี `$upstream_addr` ≥ 2 ค่าต่างกัน | V15 · P1 |
| TC-SYS-4 | **หยุด `mock-ai-1`** → Failover | `tools/stack.sh stop-mock1` · `staff1` ส่ง 20 รายการ `n10000_v700_g10700_m0_f01` … `_f20.jpg` | P-RESET → `tools/stack.sh stop-mock1` → รอ **10 วินาที** → P-API-SUBMIT(20) → P-WAIT(20) → (ถ่าย) `/results` + `/telemetry` (`admin1`) → **`tools/stack.sh start-mock1`** (ทำใน `finally` เสมอ) | ทั้ง 20 รายการได้สถานะสุดท้ายที่ไม่ใช่ `ERROR` (`OK` ครบ) · `upstream-row` ของ upstream ที่หยุด `data-state="down"` · อีกแถว `up` | V16 · P1 |
| TC-SYS-5 | `build-stamp` ทุกหน้า | หน้า `/login` `/submit` `/results` `/report` `/telemetry` (ล็อกอินตามสิทธิ์) | เปิดทุกหน้า → อ่านข้อความ `build-stamp` | ทุกหน้ามี `build-stamp` ที่มี `hw-32b-xp4xcb` · `mock` · รหัส commit สั้น (ตรวจ `[0-9a-f]{7,12}`) · เวลา UTC (ห่างนาฬิกาเครื่องทดสอบ ≤ 120 วินาที) · หมายเหตุ: ผลสำรวจ C7-19 พบ commit = `dev` ให้บันทึกผลตามจริงและจัดสาเหตุในรายงาน | — · P2 |
| TC-SYS-6 | ออกจากระบบ | `staff1` | P-LOGIN(`staff1`) → ออกจากระบบ (ปุ่มหรือ `POST /api/auth/logout`) → เปิด `/results` | ไปที่ `/login` · คุกกี้เซสชันถูกลบจากเบราว์เซอร์ · หมายเหตุ: ผลสำรวจ C7-17 พบคุกกี้เดิมที่คัดลอกไว้ยังใช้ API ได้ → บันทึกเป็นข้อสังเกต (Requirement กำหนดเพียง "ลบคุกกี้") | — · P2 |
| TC-SYS-7 | ล็อก NGINX 1 : 1 กับ `data-request-id` · รูปแบบ `hw` | บรรทัดล็อกใหม่จาก TC-SYS-3 · `result-row` 30 แถว | ต่อจาก TC-SYS-3 → แยกบรรทัดด้วย `|` → เทียบ `request_id` กับ `data-request-id` · เทียบ `upstream_addr` กับ `data-upstream` | ทุกบรรทัดมี 9 ช่อง · ช่องสุดท้าย = `hw-32b-xp4xcb` · `uri` = `/v1/chat/completions` · ทุก `data-request-id` ของ 30 แถวพบในล็อก 1 ครั้งและ `status` = 200 · `upstream_addr` ตรงกับ `data-upstream` | — · P2 |
| TC-SYS-8 | API ทดสอบต้องมี key · reset ตั้ง seq ใหม่ | ไม่มี header · key ผิด `x` · key ถูก | `POST /api/test/reset` ไม่มี key และ key ผิด → `POST /api/test/dispatcher` ไม่มี key → P-RESET → ส่ง 1 รายการ `n10000_v700_g10700_m0_sq.jpg` → P-ROW | ไม่มี key/key ผิด: 403 (ไม่ล้างข้อมูล: P-COUNT ก่อน = หลัง) · หลัง P-RESET รายการแรก `data-seq="1"` | — · P2 |

### 3.10 Bug hunt (ระยะ D5)

| รหัส | ทดสอบ | ข้อมูลเข้า | ขั้นตอน | ผลที่คาด | V · ระดับ |
|---|---|---|---|---|---|
| TC-BUG-1 | ชุดทดสอบจับข้อบกพร่องเมื่อ `BUG_MODE=1` | `tools/stack.sh bug` · ชุด spec กลุ่ม 2–8 (ไม่เปิด `BUGS-SECRET*`) | `tools/stack.sh bug` → รอ health → `npx playwright test` กลุ่ม 2–8 เก็บผลที่ `test/evidence/bughunt/` → `tools/stack.sh up` (คืน `BUG_MODE=0`) → (ถ่าย) การ์ดหลักฐานสรุปข้อที่ไม่ผ่านจัดตามกติกา | มี TC ที่ไม่ผ่านใน **≥ 3 กติกาต่างกัน** ในกลุ่ม R1–R4 และ G3–G6 · หลังคืน `BUG_MODE=0` TC-SYS-1 ผ่าน | V17 · P1 |

### 3.11 หลักฐานนอกโหมดจำลอง (ระยะ M/C · ใช้ปิด Traceability ของ FR-22 ถึง FR-24)

ตรวจจากไฟล์ผลที่เผยแพร่ใน Release/repository ที่ส่ง (ไม่ใช่โค้ด) · ถ้าเข้าถึงไม่ได้โดยไม่ละเมิดกติกา black-box ของรอบนี้ ให้บันทึกผล **BLOCKED** พร้อมเหตุผล (ไม่ใช่ FAIL) และ GIF เป็นการ์ดหลักฐานแสดงเหตุผล

| รหัส | ทดสอบ | ข้อมูลเข้า | ขั้นตอน | ผลที่คาด | V · ระดับ |
|---|---|---|---|---|---|
| TC-GPU-1 | สคริปต์เทรน (FR-22 · NFR-10) | `results/train/train-config.json` · `train-log.csv` · `val-log.csv` | เปิดไฟล์ → ตรวจช่อง → การ์ดหลักฐาน | `seed` = 3764752060 · มี `lora_rank` epoch `batch_size` `learning_rate` `image_size` · `train-log.csv` มีทุก step · `val-log.csv` มีทุก epoch · ช่วง `train` ≤ 60 นาที | — · P3 |
| TC-GPU-2 | สคริปต์วัดผล (FR-23 · NFR-04) | `baseline_predictions.jsonl` · `predictions.jsonl` | นับบรรทัด → ตรวจลำดับตาม `ORDER` → คำนวณ `acc_all` ด้วย DC-1 | บรรทัดละ 1 รายการ 26 บรรทัดต่อไฟล์ · ลำดับตรง `ORDER` · `request_id` พบใน `nginx_access.log` ของระยะ C | — · P3 |
| TC-GPU-3 | `loadgen` และ Failover (FR-21 · FR-24 · NFR-01–03 · NFR-06) | `loadgen_raw.jsonl` · `summary.json` · `failover_timeline.json` | เปิดไฟล์ → อ่านค่า → การ์ดหลักฐาน | มีขั้น c1 c2 c3 และ Failover · p95 `ttft_ms` ≤ 3,000 · p5 `speed_tps` ≥ 15.0 · error rate < 1% · error ช่วง [40, 90) วินาทีของ Failover = 0 | — · P3 |

---

## 4. TC ที่ต้องใช้คำสั่ง `tools/stack.sh`

| TC | คำสั่ง | ผลต่อผู้อื่น | การคืนสภาพ |
|---|---|---|---|
| **TC-SYS-4** | `tools/stack.sh stop-mock1` (= `docker compose stop mock-ai-1` ตาม V16) | upstream เหลือ 1 ตัว → TC อื่นที่รันพร้อมกันได้ `data-count` ผิด · ประกาศบนกระดานก่อนหยุด | `tools/stack.sh start-mock1` ใน `afterAll`/`finally` เสมอ แล้ว `tools/stack.sh status` ต้องเห็น `mock-ai-1 running` |
| **TC-BUG-1** | `tools/stack.sh bug` (`BUG_MODE=1`) | กติกาผิดทั้งระบบ · ห้ามรัน TC อื่นที่คาดผล `BUG_MODE=0` ในช่วงนี้ | `tools/stack.sh up` แล้ว TC-SYS-1 ผ่าน |
| TC-SYS-1 | `tools/stack.sh up` (เมื่อ `/api/health` ไม่ตอบ) | — | — |
| TC-SYS-3 · TC-SYS-7 | `tools/stack.sh nginx-log` (ได้ path ล็อก) | อ่านอย่างเดียว | — |

## 5. Traceability

### 5.1 FR → Test Case (24/24)

| FR | ความต้องการ (ย่อ) | Test Case |
|---|---|---|
| FR-01 | ล็อกอิน · คุกกี้เซสชัน · ออกจากระบบ · `login-error` | TC-SYS-2 · TC-SYS-6 |
| FR-02 | สิทธิ์ทุกหน้าและ API ตาม BR-G12 | TC-G12-1 … 9 · TC-G8-5 · TC-G8-6 · TC-RES-3 |
| FR-03 | หน้า `/submit` หลายไฟล์ · ด่วน · ผูกหน่วยงาน | TC-G1-2 · TC-G3-1 · TC-G3-2 · TC-G12-1 |
| FR-04 | ตรวจ G1 G2 G3 G6 ก่อนบันทึก · ปฏิเสธทั้งชุด · 429 | TC-G1-1 · TC-G1-5 · TC-G2-3 · TC-G2-5 … 7 · TC-G3-3 · TC-G6-3 … 6 |
| FR-05 | บันทึก Outbox สถานะ `QUEUED` | TC-G1-2 … 4 · TC-G6-1 · TC-G6-2 · TC-G4-1 |
| FR-06 | Dispatcher หยิบตาม G4 · ให้ `seq` ครั้งแรก | TC-G4-1 · TC-G4-2 · TC-G5-2 · TC-SYS-8 |
| FR-07 | ส่ง 1 ใบต่อคำขอ · เก็บ `X-Request-Id` `X-Upstream` | TC-RES-1 · TC-SYS-3 · TC-SYS-7 |
| FR-08 | แปลงคำตอบเป็น `answer` (DC-1–3) · เก็บ `raw` | TC-RES-1 · TC-R3-2 |
| FR-09 | คิดสถานะ R1–R4 + G7 · เก็บ `model_status` | TC-R1-1 … 4 · TC-R2-1 … 3 · TC-R3-1 … 3 · TC-R4-1 … 3 · TC-PRI-1 · TC-PRI-2 · TC-G7-3 … 5 |
| FR-10 | ลองซ้ำ G5 · ครบ 3 ครั้ง → `ERROR` | TC-G5-1 … 4 |
| FR-11 | `/results` หน้าเดียว ≥ 300 แถว · แอตทริบิวต์ครบ · ค่าที่อ่าน | TC-RES-1 · TC-RES-2 · TC-RES-3 |
| FR-12 | แก้ผลผ่านกล่องโต้ตอบ · ประวัติ | TC-G8-1 … 8 |
| FR-13 | `/report` · วันที่ Asia/Bangkok · G9 G10 | TC-G9-1 … 6 · TC-G10-1 … 6 |
| FR-14 | ปุ่ม CSV ตาม G11 | TC-G11-1 |
| FR-15 | `/telemetry` · `telemetry-pending` · `upstream-row` | TC-G12-6 · TC-G6-2 · TC-G6-7 · TC-SYS-3 · TC-SYS-4 |
| FR-16 | `build-stamp` ทุกหน้า | TC-SYS-5 |
| FR-17 | `/api/health` | TC-SYS-1 |
| FR-18 | API ทดสอบ reset · dispatcher + `X-Test-Key` | TC-SYS-8 · TC-G4-1 · TC-G6-7 |
| FR-19 | mock-ai-0/1 · รูปแบบจำลอง · `poison` · `fail2` | TC-MOCK-1 · TC-G5-1 · TC-G5-2 · TC-SYS-3 |
| FR-20 | `BUG_MODE=1` ทำให้กติกาผิด 3 ข้อ | TC-BUG-1 |
| FR-21 | NGINX `least_conn` + Failover + `log_format hw` | **หลัก (ขอบเขต GPU/NGINX จริง): TC-GPU-3** · เสริมเฉพาะโหมดจำลอง: TC-SYS-3 · TC-SYS-4 · TC-SYS-7 (ไม่ยืนยันพฤติกรรม GPU · ถ้า TC-GPU-3 BLOCKED ให้บันทึก BLOCKED พร้อมเหตุผล ห้ามสรุป PASS จาก TC โหมดจำลอง) |
| FR-22 | สคริปต์เทรน LoRA | TC-GPU-1 |
| FR-23 | สคริปต์วัดผลชุดลับ | TC-GPU-2 |
| FR-24 | `loadgen` c1 c2 c3 · Failover | **หลัก: TC-GPU-3** · เสริม: TC-SYS-4 (ครอบคลุมเฉพาะ failover ของ mock ไม่ใช่ `loadgen`/GPU · ถ้า TC-GPU-3 BLOCKED = FR-24 สถานะ BLOCKED) |

### 5.2 BR → Test Case (16/16)

| BR | กติกา | ค่าขอบที่ครอบคลุม | Test Case |
|---|---|---|---|
| BR-G1 | ชุด 1–30 | 0 · 1 · 29 · 30 · 31 | TC-G1-1 … 5 |
| BR-G2 | JPG/PNG ≤ 5,242,880 ไบต์ · magic bytes | 5,242,879 · 5,242,880 · 5,242,881 · PNG · GIF · PDF · GIF นามสกุล .jpg | TC-G2-1 … 7 |
| BR-G3 | ด่วน ≤ 5 | 4 · 5 · 6 · ปกติ 6 | TC-G3-1 … 4 |
| BR-G4 | 4 : 1 | ด่วนติดกัน 3 · 4 · ไม่มีปกติรอ | TC-G4-1 · TC-G4-2 |
| BR-G5 | ลองซ้ำ ≤ 3 | ล้มเหลว 2 แล้วสำเร็จ · ล้มเหลว 3 · ส่งใหม่ | TC-G5-1 … 4 |
| BR-G6 | P + n ≤ 200 · 429 · `Retry-After` | 199 · 200 · 201 · 208 · 209 · 217 · ด่วน | TC-G6-1 … 7 |
| BR-G7 | `INVALID` > `ALERT` > `WARN` > `OK` | R2+R3 · R4+R3 · R1+R3 · R2+R3(M1) · R4+R3(M4) | TC-PRI-1 · TC-PRI-2 · TC-G7-3 … 5 |
| BR-G8 | ผู้ตรวจทานเท่านั้น · เหตุผล ≥ 10 · เก็บสถานะเดิม | 9 · 10 · 11 · ตัดช่องว่าง · staff · admin · ประวัติ · `ERROR` | TC-G8-1 … 8 |
| BR-G9 | อัตราปกติ · ไม่นับ INVALID ERROR · หลังแก้ · NA · ปัดครึ่งขึ้น | 80.0 · หลังแก้ · NA · 6.25 → 6.3 · 66.7 · วันที่ | TC-G9-1 … 6 |
| BR-G10 | < 80.0 → แดง | 79.9 · 80.0 · 80.1 · 75.0 · 83.3 | TC-G10-1 … 6 |
| BR-G11 | CSV คอลัมน์ตามลำดับ | หัวคอลัมน์ · ค่าเทียบ `report-row` · NA | TC-G11-1 |
| BR-G12 | สิทธิ์ตามบทบาท/หน่วยงาน | 4 บทบาท + ไม่ล็อกอิน | TC-G12-1 … 9 · TC-G8-5 · TC-G8-6 · TC-RES-3 |
| BR-R1 | D > 1 → `ALERT` | D 0 · 1 · 2 · 2 ทางขาด | TC-R1-1 … 4 |
| BR-R2 | `gross_c` ≥ 1,000,000 → `WARN` | 999,999 · 1,000,000 · 1,000,001 | TC-R2-1 … 3 |
| BR-R3 | M = 1 `WARN` · M ≥ 2 `ALERT` | M 0 · 1 · 2 | TC-R3-1 … 3 |
| BR-R4 | `gross_c` `null` หรือ ≤ 0 → `INVALID` | `null` · 1 · 2 | TC-R4-1 … 3 |

### 5.3 DC และ NFR → Test Case

| รหัส | Test Case | หมายเหตุ |
|---|---|---|
| DC-1 | TC-RES-1 · TC-R2-1 … 3 | ยอด `"$ 9 345,79"` `"$ 10 000,00"` แปลงกลับได้ค่าเดิม (ถ้าแปลงผิด R2 จะผิด) |
| DC-2 | TC-R3-2 | ช่องที่ mock ตอบ `null` ต้องเป็น `null` |
| DC-3 | TC-RES-1 | `conf_pct` = 90 |
| DC-4 | TC-G5-2 (ผลของการล้มเหลวครบ 3 ครั้ง) | mock ตอบข้อความไม่ใช่ JSON ไม่ได้ → ดูหัวข้อ 8 |
| NFR-06 | TC-SYS-4 · TC-GPU-3 | |
| NFR-07 | TC-SYS-1 | |
| NFR-08 | TC-G1-4 · TC-SYS-3 | 30 รายการ ≤ 60 วินาที |
| NFR-11 | TC-RES-2 · TC-G9-4 | |
| NFR-12 | TC-SYS-7 · TC-G8-7 | |
| NFR-01 … 05 · 10 | TC-GPU-1 … 3 | ระยะ M/C |

### 5.4 V1–V17 ของ README → Test Case

| V | สิ่งที่ตรวจ | Test Case |
|---|---|---|
| V1 | health · 4 บัญชี · รหัสผิด · รายการปกติ `OK` | TC-SYS-1 · TC-SYS-2 · TC-MOCK-1 · TC-R1-1 |
| V2 · V3 · V4 · V5 | R1 · R2 · R3 · R4 ค่าขอบ 3 จุด | TC-R1-1 … 4 · TC-R2-1 … 3 · TC-R3-1 … 3 · TC-R4-1 … 3 |
| V6 | G7 | TC-PRI-1 · TC-PRI-2 · TC-G7-3 … 5 |
| V7 | G1 30/31 · G2 พอดี/เกิน | TC-G1-4 · TC-G1-5 · TC-G2-2 · TC-G2-3 |
| V8 | G3 5/6 · `data-urgent` | TC-G3-2 · TC-G3-3 · TC-G3-4 |
| V9 | G4 `data-seq` | TC-G4-1 |
| V10 | G5 `fail2` · `poison` · รายการอื่น | TC-G5-1 · TC-G5-2 · TC-G5-3 |
| V11 | G6 200 · 201 + `Retry-After: 60` · ด่วนยังรับ | TC-G6-2 · TC-G6-3 · TC-G6-7 |
| V12 | G8 สิทธิ์ · 9/10/11 · สถานะเดิม | TC-G8-1 … 6 |
| V13 | G9 G10 ค่าขอบ · ไม่นับ INVALID · หลังแก้ · CSV | TC-G10-1 … 3 · TC-G9-1 · TC-G9-2 · TC-G11-1 |
| V14 | G12 | TC-G12-1 · TC-G12-3 · TC-G12-4 · TC-G12-5 |
| V15 | 2 upstream + ล็อก NGINX | TC-SYS-3 |
| V16 | หยุด `mock-ai-1` | TC-SYS-4 |
| V17 | `BUG_MODE=1` ไม่ผ่าน ≥ 3 กติกา | TC-BUG-1 |

### 5.5 ข้อสังเกตจาก EXPLORATION.md → Test Case

| ข้อสังเกต (⚠️) | Test Case ที่เพิ่ม |
|---|---|
| C6-5 ยังไม่ทดสอบปัดครึ่งพอดี | TC-G9-5 (6.25 → 6.3) · TC-G9-6 |
| C6-13 วันรายงาน Asia/Bangkok | TC-G9-4 (ค่าเริ่มต้นวันนี้ · เปลี่ยนวัน) |
| C5-16 ปุ่ม override ใน UI ของ staff/admin | TC-G8-5 · TC-G12-4 |
| C7-17 คุกกี้หลัง logout | TC-SYS-6 |
| C7-19 commit ใน `build-stamp` เป็น `dev` | TC-SYS-5 |
| C2-31 / board: ชื่อไฟล์ต้องขึ้นต้นด้วยรูปแบบ | กติกาตั้งชื่อหัวข้อ 2.2 |

## 6. เกณฑ์เริ่ม · หยุดชั่วคราว · ออก

### 6.1 Entry Criteria

1. `GET /api/health` ตอบ 200 `{"status":"ok"}` และ `tools/stack.sh status` เห็น `web` `db` `nginx` `mock-ai-0` `mock-ai-1` running ครบ 5 service
2. เว็บเปิดด้วย `tools/stack.sh up` (`BUG_MODE=0`) · ยกเว้น TC-BUG-1
3. `make_fixtures.py` สร้างไฟล์ครบ และไฟล์ขอบ G2 มีขนาด 5,242,879 · 5,242,880 · 5,242,881 ไบต์ตรงตัว
4. ประกาศช่วงเวลาที่จะ reset บนกระดานแล้ว และไม่มี agent อื่นใช้เว็บพร้อมกัน

### 6.2 Suspension / Resumption

- หยุดเมื่อ `/api/health` ไม่ตอบ 200 ติดต่อกัน 3 ครั้ง (ห่าง 5 วินาที) → `tools/stack.sh up` → รันกลุ่มที่ค้างใหม่ทั้งกลุ่ม
- จำนวนแถวใน `/results` ลดลงระหว่างกลุ่ม (มีผู้อื่น reset) → ผลของกลุ่มนั้นเป็นโมฆะ → รันกลุ่มใหม่ตั้งแต่ P-RESET
- หลัง TC-SYS-4 หรือ TC-BUG-1 ต้องคืนสภาพตามหัวข้อ 4 ก่อนรัน TC อื่น

### 6.3 Exit Criteria (ตัวเลข · ต้องผ่านทุกข้อ)

| # | เงื่อนไข | เกณฑ์ |
|---|---|---|
| E1 | TC ที่รันแล้วมีผล PASS/FAIL ใน `TEST-REPORT.md` | **90/90** ของ TC โหมดจำลอง (= 100%) · TC-GPU-1…3 มีผล PASS/FAIL/BLOCKED ครบ **3/3** |
| E2 | Test Case ขั้นต่ำหัวข้อ 9 (16 ข้อ) ผ่านเมื่อ `BUG_MODE=0` | **16/16** (100%) |
| E3 | TC ระดับ P1 ผ่านเมื่อ `BUG_MODE=0` | **≥ 95%** และ TC ที่ไม่ผ่านทุกข้อจัดสาเหตุ เว็บผิด / แผนผิด / สคริปต์ผิด **100%** |
| E4 | ข้อบกพร่อง "เว็บผิด" ระดับรุนแรงสูง (กระทบ V1–V16) ที่ยังไม่ได้รายงาน | **0** ข้อ |
| E5 | GIF | **93/93** ไฟล์ `evidence/gif/TC-<รหัส>.gif` · ทุกไฟล์ 10 fps · กว้าง 960 px · ≤ 20 วินาที · ≤ 3 MB · รวม **≤ 80 MB** |
| E6 | Traceability (นับ trace link ไม่ใช่ผลรัน) | FR **24/24** · BR **16/16** มี TC ≥ 1 · สถานะ PASS/FAIL/BLOCKED ของ FR-21–24 ตามผล TC-GPU-3 แยกจาก E1 |
| E7 | เวลารันชุดเต็ม (กลุ่ม 1–10) | **≤ 20 นาที** · ความไม่นิ่ง (flaky): รันซ้ำ 2 รอบได้ผลเหมือนกัน **100%** |
| E8 | Bug hunt (D5) | TC-BUG-1 พบ TC ไม่ผ่านใน **≥ 3** กติกาของ R1–R4 · G3–G6 หรือ `BUG-HUNT.md` มีสาเหตุของข้อที่จับไม่ได้ทุกข้อ |

## 7. ความเสี่ยงของการทดสอบ

| ความเสี่ยง | ผลกระทบ | การลด |
|---|---|---|
| เว็บใช้ร่วมกับ agent อื่น · reset ล้างทั้งระบบ | ผลของกลุ่มผิด/หาย | ประกาศบนกระดาน · รัน serial · ตรวจจำนวนแถวไม่ลดระหว่างกลุ่ม (6.2) |
| ตั้งชื่อไฟล์ผิดรูปแบบ (คำนำหน้า) | mock ตอบค่าเริ่มต้น `OK` ทำให้ TC ผ่าน/ไม่ผ่านผิด | กติกาหัวข้อ 2.2 · TC-MOCK-1 ยืนยันพฤติกรรม |
| `fail2` ไม่สนตัวพิมพ์ (C3-13) | ชื่อที่มี `FAIL2` โดยไม่ตั้งใจจะล้มเหลว 2 ครั้ง | ห้ามใช้คำนี้ในชื่อไฟล์อื่น |
| TC-SYS-4 ลืม `start-mock1` | TC-SYS-3 และ V15 ไม่ผ่านในรอบถัดไป | `finally` + ตรวจ `tools/stack.sh status` |
| รันข้ามเที่ยงคืน Asia/Bangkok (17:00 UTC) | รายงานแยกวัน ตัวเลขไม่ตรง | ห้ามรันกลุ่ม 7 ช่วง 16:55–17:05 UTC |
| GIF รวมเกิน 80 MB | ไม่ผ่าน E5 | palette 64 สี · TC แถวเดียว ≤ 8 วินาที · ตรวจขนาดหลังแปลงทุกไฟล์ |

## 8. นอกขอบเขต (ทดสอบแบบ black-box ในโหมดจำลองไม่ได้)

| เรื่อง | เหตุผล | ทางเลือก |
|---|---|---|
| R4 ที่ `gross_c` = 0 หรือติดลบ (TC-R4-U1/U2 ใน TEST-DATA) | รูปแบบจำลอง `g0` = `null` จึงสร้าง 0 หรือติดลบไม่ได้ | unit test ของทีมพัฒนา |
| R1 เมื่อ `net_c`/`vat_c` เป็น `null` (TC-R1-U1) · DC-1 ปัดครึ่งขึ้น (TC-DC-1) · DC-4 คำตอบไม่ใช่ JSON (TC-DC-4) | mock ตอบค่าเหล่านี้ไม่ได้ · black-box ห้ามเรียกฟังก์ชันภายใน | unit test |
| G5 ล้มเหลว 1 ครั้ง · timeout > 60 วินาที (TC-G5-U1/U2) | mock มีเฉพาะ `fail2` และ `poison` | unit test |
| ขอบวัน UTC/Asia/Bangkok ของรายการ (TC-G9-U3) | ตั้งเวลาเซิร์ฟเวอร์ไม่ได้ | TC-G9-4 ทดสอบค่าเริ่มต้นแทน |
| โหมด GPU จริง (vLLM · API key ของ NGINX) | ไม่มีเครื่องเช่าในระยะ D | TC-GPU-1 … 3 ตรวจหลักฐาน |

## 9. สรุปจำนวน Test Case

| กลุ่ม | จำนวน | รหัส |
|---|---:|---|
| ขั้นต่ำหัวข้อ 9 | 16 | TC-R1-1…4 · TC-R2-1…3 · TC-R3-1…3 · TC-R4-1…3 · TC-PRI-1 · TC-PRI-2 · TC-MOCK-1 |
| G7 เพิ่ม | 3 | TC-G7-3…5 |
| G1 · G2 | 12 | TC-G1-1…5 · TC-G2-1…7 |
| G3 | 4 | TC-G3-1…4 |
| G4 · G5 | 6 | TC-G4-1 · TC-G4-2 · TC-G5-1…4 |
| G6 | 7 | TC-G6-1…7 |
| G8 | 8 | TC-G8-1…8 |
| G9 · G10 · G11 | 13 | TC-G9-1…6 · TC-G10-1…6 · TC-G11-1 |
| G12 · หน้าผล | 12 | TC-G12-1…9 · TC-RES-1…3 |
| ระบบ | 8 | TC-SYS-1…8 |
| Bug hunt | 1 | TC-BUG-1 |
| หลักฐานนอกโหมดจำลอง | 3 | TC-GPU-1…3 |
| **รวม** | **93** | โหมดจำลอง 90 · นอกโหมดจำลอง 3 |
