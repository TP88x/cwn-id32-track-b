# TEST-REPORT · InvoiceFlow ระยะ D (T11)

โครงการ `hw-32b-xp4xcb` · เว็บโหมดจำลอง `http://127.0.0.1:3432` · รันเมื่อ 2026-12-19 (UTC 03:44–04:10) · `BUG_MODE=0` ยกเว้น TC-BUG-1 · ทดสอบแบบ black-box (ไม่เปิดโค้ดเว็บ) · อ้างอิงเฉพาะ `ref-docs/` และ `test/TEST-PLAN.md`

## 1. สรุป

| ตัวเลข | ค่า |
|---|---|
| TC ในแผน (ไม่รวม TC-DC-1/DC-4 ที่หัวข้อ 8 ระบุว่านอกขอบเขต) | **93** |
| TC โหมดจำลอง 90 ข้อ | PASS **89** · FAIL **1** (TC-SYS-5) |
| TC-GPU-1…3 | **BLOCKED 3/3** (ไฟล์ผลระยะ M/C อยู่ในโฟลเดอร์ที่ห้ามเปิด) |
| Test Case ขั้นต่ำหัวข้อ 9 (16 ข้อ) | **16/16 PASS** |
| P1 (52 ข้อ) | **52/52 PASS** · P2 37/38 (SYS-5 FAIL) · P3 BLOCKED 3 |
| ข้อที่ไม่ผ่าน | 1 ข้อ: **เว็บผิด** (ความรุนแรงต่ำ) |
| รันชุดเต็ม 2 รอบ (BUG_MODE=0) | ผลเหมือนกัน 92/92 TC ที่รัน (ครั้งที่ 1: rules+dispatcher+ops 81/81 ผ่านใน 5.8 นาที + sys 10/11 · ครั้งที่ 2: 91/92 ผ่านใน 8.5 นาที) |
| GIF | 93 ไฟล์ · 46.6 MB รวม · ใหญ่สุด 1.58 MB · 10 fps · กว้าง 960 px · ยาวสุด 20.0 วินาที |

## 2. สิ่งที่รัน

| ไฟล์ | ผู้เขียน | TC | หมายเหตุ |
|---|---|---|---|
| `test/e2e/rules.spec.ts` | T08 | 19 (R1–R4 · PRI · MOCK · G7-3…5) | |
| `test/e2e/dispatcher.spec.ts` | T09 | G1–G6 | |
| `test/e2e/ops.spec.ts` | T10 | G8–G12 · SYS-3/4/7 | |
| `test/e2e/sys.spec.ts` | T11 (ใหม่) | RES-1…3 · SYS-1/2/5/6/8 · GPU-1…3 | TC ที่ยังไม่มี spec |
| `test/e2e/bug1.spec.ts` | T11 (ใหม่) | BUG-1 | การ์ดหลักฐานจากผล `BUG_MODE=1` |

คำสั่ง: `PW_OUTPUT_DIR=/tmp/<ชื่อ> npx playwright test -c test/e2e/playwright.config.ts` (workers 1 · serial) แล้ว `bash test/e2e/tools/to-gif.sh`
ผลดิบ: `test/evidence/run-normal/` (`run1.log` `results-run1.json` · `run-sys*.log` `results-sys.json` · `run2.log` `results-run2.json`) · Bug hunt: `test/evidence/bughunt/`

## 3. ผลรายข้อ (รอบที่ 2 = รอบสุดท้าย · รอบที่ 1 ผลเหมือนกัน)

| TC | ทดสอบ | ระดับ | spec | ผล | GIF |
|---|---|---|---|---|---|
| TC-BUG-1 | ชุดทดสอบจับข้อบกพร่องเมื่อ `BUG_MODE=1` | P1 | bug1.spec.ts | PASS | evidence/gif/TC-BUG-1.gif |
| TC-G1-1 | G1 ชุดว่าง 0 ไฟล์ | P2 | dispatcher.spec.ts | PASS | evidence/gif/TC-G1-1.gif |
| TC-G1-2 | G1 ขอบล่าง 1 ไฟล์ | P2 | dispatcher.spec.ts | PASS | evidence/gif/TC-G1-2.gif |
| TC-G1-3 | G1 ต่ำกว่าเส้น 29 | P2 | dispatcher.spec.ts | PASS | evidence/gif/TC-G1-3.gif |
| TC-G1-4 | G1 เท่ากับเส้น 30 + เวลา 60 วินาที | P1 | dispatcher.spec.ts | PASS | evidence/gif/TC-G1-4.gif |
| TC-G1-5 | G1 สูงกว่าเส้น 31 | P1 | dispatcher.spec.ts | PASS | evidence/gif/TC-G1-5.gif |
| TC-G2-1 | G2 ต่ำกว่าเส้น 5,242,879 ไบต์ | P2 | dispatcher.spec.ts | PASS | evidence/gif/TC-G2-1.gif |
| TC-G2-2 | G2 เท่ากับเส้น 5,242,880 ไบต์ | P1 | dispatcher.spec.ts | PASS | evidence/gif/TC-G2-2.gif |
| TC-G2-3 | G2 สูงกว่าเส้น 5,242,881 ไบต์ ปนไฟล์ปกติ | P1 | dispatcher.spec.ts | PASS | evidence/gif/TC-G2-3.gif |
| TC-G2-4 | G2 ชนิด PNG | P2 | dispatcher.spec.ts | PASS | evidence/gif/TC-G2-4.gif |
| TC-G2-5 | G2 GIF ปนในชุด | P2 | dispatcher.spec.ts | PASS | evidence/gif/TC-G2-5.gif |
| TC-G2-6 | G2 PDF | P2 | dispatcher.spec.ts | PASS | evidence/gif/TC-G2-6.gif |
| TC-G2-7 | G2 ตรวจ magic bytes ไม่ใช่นามสกุล | P2 | dispatcher.spec.ts | PASS | evidence/gif/TC-G2-7.gif |
| TC-G3-1 | G3 ต่ำกว่าเส้น ด่วน 4 | P2 | dispatcher.spec.ts | PASS | evidence/gif/TC-G3-1.gif |
| TC-G3-2 | G3 เท่ากับเส้น ด่วน 5 | P1 | dispatcher.spec.ts | PASS | evidence/gif/TC-G3-2.gif |
| TC-G3-3 | G3 สูงกว่าเส้น ด่วน 6 | P1 | dispatcher.spec.ts | PASS | evidence/gif/TC-G3-3.gif |
| TC-G3-4 | ชุดปกติ 6 ไม่ถูกจำกัดด้วย G3 | P1 | dispatcher.spec.ts | PASS | evidence/gif/TC-G3-4.gif |
| TC-G4-1 | G4 มีปกติรอ (ด่วนติดกัน 3 → ด่วนต่อได้ · ติดกัน 4 → ต้องเป็น | P1 | dispatcher.spec.ts | PASS | evidence/gif/TC-G4-1.gif |
| TC-G4-2 | G4 ไม่มีปกติรอ → ด่วนติดกันได้ไม่จำกัด | P2 | dispatcher.spec.ts | PASS | evidence/gif/TC-G4-2.gif |
| TC-G5-1 | G5 ล้มเหลว 2 ครั้ง ครั้งที่ 3 สำเร็จ | P1 | dispatcher.spec.ts | PASS | evidence/gif/TC-G5-1.gif |
| TC-G5-2 | G5 ล้มเหลว 3 ครั้ง → `ERROR` ไม่มีครั้งที่ 4 | P1 | dispatcher.spec.ts | PASS | evidence/gif/TC-G5-2.gif |
| TC-G5-3 | G5 รายการอื่นในชุดไม่ได้รับผลกระทบ | P1 | dispatcher.spec.ts | PASS | evidence/gif/TC-G5-3.gif |
| TC-G5-4 | G5 ผู้ส่งส่งรายการ `ERROR` ใหม่ได้ | P2 | dispatcher.spec.ts | PASS | evidence/gif/TC-G5-4.gif |
| TC-G6-1 | P + n = 199 → รับ | P2 | dispatcher.spec.ts | PASS | evidence/gif/TC-G6-1.gif |
| TC-G6-2 | P + n = 200 → รับ | P1 | dispatcher.spec.ts | PASS | evidence/gif/TC-G6-2.gif |
| TC-G6-3 | P + n = 201 → 429 | P1 | dispatcher.spec.ts | PASS | evidence/gif/TC-G6-3.gif |
| TC-G6-4 | Retry-After ที่ P + n = 208 | P2 | dispatcher.spec.ts | PASS | evidence/gif/TC-G6-4.gif |
| TC-G6-5 | Retry-After ที่ P + n = 209 | P2 | dispatcher.spec.ts | PASS | evidence/gif/TC-G6-5.gif |
| TC-G6-6 | Retry-After ที่ P + n = 217 · ข้ามหน่วยงาน | P2 | dispatcher.spec.ts | PASS | evidence/gif/TC-G6-6.gif |
| TC-G6-7 | ชุดด่วนไม่ถูกนับและไม่ถูกปฏิเสธ + คิวระบาย | P1 | dispatcher.spec.ts | PASS | evidence/gif/TC-G6-7.gif |
| TC-G7-3 | G7 R1 (`ALERT`) + R3 M=1 (`WARN`) | P2 | rules.spec.ts | PASS | evidence/gif/TC-G7-3.gif |
| TC-G7-4 | G7 R2 + R3 M=1 (`WARN` + `WARN`) | P2 | rules.spec.ts | PASS | evidence/gif/TC-G7-4.gif |
| TC-G7-5 | G7 R4 + R3 M=4 | P2 | rules.spec.ts | PASS | evidence/gif/TC-G7-5.gif |
| TC-G8-1 | เหตุผล 9 ตัวอักษร → ปฏิเสธ | P1 | ops.spec.ts | PASS | evidence/gif/TC-G8-1.gif |
| TC-G8-2 | เหตุผล 10 ตัวอักษร → รับ · เก็บสถานะเดิม | P1 | ops.spec.ts | PASS | evidence/gif/TC-G8-2.gif |
| TC-G8-3 | เหตุผล 11 ตัวอักษร → รับ · แก้ซ้ำ | P1 | ops.spec.ts | PASS | evidence/gif/TC-G8-3.gif |
| TC-G8-4 | ตัดช่องว่างหัวท้ายก่อนนับ | P2 | ops.spec.ts | PASS | evidence/gif/TC-G8-4.gif |
| TC-G8-5 | ผู้ส่งงานแก้ผลไม่ได้ | P1 | ops.spec.ts | PASS | evidence/gif/TC-G8-5.gif |
| TC-G8-6 | ผู้ดูแลระบบแก้ผลไม่ได้ | P1 | ops.spec.ts | PASS | evidence/gif/TC-G8-6.gif |
| TC-G8-7 | ประวัติการแก้ครบและตัวเลือกสถานะจำกัด | P2 | ops.spec.ts | PASS | evidence/gif/TC-G8-7.gif |
| TC-G8-8 | แก้รายการ `ERROR` ได้ | P2 | ops.spec.ts | PASS | evidence/gif/TC-G8-8.gif |
| TC-G9-1 | G9 ไม่นับ `INVALID` `ERROR` ในตัวหาร · `total` | P1 | ops.spec.ts | PASS | evidence/gif/TC-G9-1.gif |
| TC-G9-2 | G9 ใช้สถานะหลังแก้ผล | P1 | ops.spec.ts | PASS | evidence/gif/TC-G9-2.gif |
| TC-G9-3 | G9 ตัวหาร 0 → `NA` · หน่วยงานไม่มีรายการ | P2 | ops.spec.ts | PASS | evidence/gif/TC-G9-3.gif |
| TC-G9-4 | `report-date` เริ่มที่วันนี้ Asia/Bangkok · เปลี่ยนวันได้ | P2 | ops.spec.ts | PASS | evidence/gif/TC-G9-4.gif |
| TC-G9-5 | G9 ปัดครึ่งขึ้นที่ x.x5 พอดี | P2 | ops.spec.ts | PASS | evidence/gif/TC-G9-5.gif |
| TC-G9-6 | G9 ทศนิยมไม่รู้จบ | P2 | ops.spec.ts | PASS | evidence/gif/TC-G9-6.gif |
| TC-G10-1 | G10 ต่ำกว่าเกณฑ์ 0.1 → แดง | P1 | ops.spec.ts | PASS | evidence/gif/TC-G10-1.gif |
| TC-G10-2 | G10 เท่ากับเกณฑ์ → ไม่แดง | P1 | ops.spec.ts | PASS | evidence/gif/TC-G10-2.gif |
| TC-G10-3 | G10 สูงกว่าเกณฑ์ 0.1 → ไม่แดง | P1 | ops.spec.ts | PASS | evidence/gif/TC-G10-3.gif |
| TC-G10-4 | ชุดเร็ว 75.0 | P2 | ops.spec.ts | PASS | evidence/gif/TC-G10-4.gif |
| TC-G10-5 | ชุดเร็ว 80.0 | P2 | ops.spec.ts | PASS | evidence/gif/TC-G10-5.gif |
| TC-G10-6 | ชุดเร็ว 83.3 | P2 | ops.spec.ts | PASS | evidence/gif/TC-G10-6.gif |
| TC-G11-1 | G11 ไฟล์ CSV คอลัมน์และตัวเลขตรง `report-row` | P1 | ops.spec.ts | PASS | evidence/gif/TC-G11-1.gif |
| TC-G12-1 | ผู้ส่งงานเห็นเฉพาะหน่วยงานตัวเอง | P1 | ops.spec.ts | PASS | evidence/gif/TC-G12-1.gif |
| TC-G12-2 | ผู้ตรวจทานเห็นทุกหน่วยงาน | P1 | ops.spec.ts | PASS | evidence/gif/TC-G12-2.gif |
| TC-G12-3 | ผู้ดูแลระบบส่งงานไม่ได้ | P1 | ops.spec.ts | PASS | evidence/gif/TC-G12-3.gif |
| TC-G12-4 | ผู้ดูแลระบบแก้ผลไม่ได้ (UI) | P1 | ops.spec.ts | PASS | evidence/gif/TC-G12-4.gif |
| TC-G12-5 | ผู้ส่งงานเปิด `/telemetry` และ `/report` ไม่ได้ | P1 | ops.spec.ts | PASS | evidence/gif/TC-G12-5.gif |
| TC-G12-6 | ผู้ดูแลระบบเห็น `/telemetry` | P1 | ops.spec.ts | PASS | evidence/gif/TC-G12-6.gif |
| TC-G12-7 | ไม่ล็อกอินเข้าหน้าใดไม่ได้ | P2 | ops.spec.ts | PASS | evidence/gif/TC-G12-7.gif |
| TC-G12-8 | ผู้ตรวจทานส่งงานและดู `/telemetry` ไม่ได้ | P2 | ops.spec.ts | PASS | evidence/gif/TC-G12-8.gif |
| TC-G12-9 | ผู้ดูแลระบบดูผลและรายงานไม่ได้ | P2 | ops.spec.ts | PASS | evidence/gif/TC-G12-9.gif |
| TC-GPU-1 | สคริปต์เทรน (FR-22 · NFR-10) | P3 | sys.spec.ts | BLOCKED | evidence/gif/TC-GPU-1.gif |
| TC-GPU-2 | สคริปต์วัดผล (FR-23 · NFR-04) | P3 | sys.spec.ts | BLOCKED | evidence/gif/TC-GPU-2.gif |
| TC-GPU-3 | `loadgen` และ Failover (FR-21 · FR-24 · NFR-01–03 · NFR-06) | P3 | sys.spec.ts | BLOCKED | evidence/gif/TC-GPU-3.gif |
| TC-MOCK-1 | ชื่อไม่ตรงรูปแบบ → ค่าเริ่มต้น | P1 | rules.spec.ts | PASS | evidence/gif/TC-MOCK-1.gif |
| TC-PRI-1 | G7 R2 (`WARN`) + R3 M=2 (`ALERT`) | P1 | rules.spec.ts | PASS | evidence/gif/TC-PRI-1.gif |
| TC-PRI-2 | G7 R4 (`INVALID`) + R3 M=2 | P1 | rules.spec.ts | PASS | evidence/gif/TC-PRI-2.gif |
| TC-R1-1 | R1 ต่ำกว่าเส้น D = 0 | P1 | rules.spec.ts | PASS | evidence/gif/TC-R1-1.gif |
| TC-R1-2 | R1 เท่ากับเส้น D = 1 (เกิน) | P1 | rules.spec.ts | PASS | evidence/gif/TC-R1-2.gif |
| TC-R1-3 | R1 สูงกว่าเส้น D = 2 (เกิน) | P1 | rules.spec.ts | PASS | evidence/gif/TC-R1-3.gif |
| TC-R1-4 | R1 D = 2 ทางขาด | P1 | rules.spec.ts | PASS | evidence/gif/TC-R1-4.gif |
| TC-R2-1 | R2 ต่ำกว่าเส้น `gross_c` 999,999 | P1 | rules.spec.ts | PASS | evidence/gif/TC-R2-1.gif |
| TC-R2-2 | R2 เท่ากับเส้น 1,000,000 | P1 | rules.spec.ts | PASS | evidence/gif/TC-R2-2.gif |
| TC-R2-3 | R2 สูงกว่าเส้น 1,000,001 | P1 | rules.spec.ts | PASS | evidence/gif/TC-R2-3.gif |
| TC-R3-1 | R3 M = 0 | P1 | rules.spec.ts | PASS | evidence/gif/TC-R3-1.gif |
| TC-R3-2 | R3 M = 1 | P1 | rules.spec.ts | PASS | evidence/gif/TC-R3-2.gif |
| TC-R3-3 | R3 M = 2 | P1 | rules.spec.ts | PASS | evidence/gif/TC-R3-3.gif |
| TC-R4-1 | R4 `gross_c` = `null` | P1 | rules.spec.ts | PASS | evidence/gif/TC-R4-1.gif |
| TC-R4-2 | R4 เท่ากับเส้น `gross_c` = 1 | P1 | rules.spec.ts | PASS | evidence/gif/TC-R4-2.gif |
| TC-R4-3 | R4 สูงกว่าเส้น `gross_c` = 2 | P1 | rules.spec.ts | PASS | evidence/gif/TC-R4-3.gif |
| TC-RES-1 | แอตทริบิวต์ `result-row` ครบ · ค่าที่อ่าน (DC-1) · D · กติกา | P2 | sys.spec.ts | PASS | evidence/gif/TC-RES-1.gif |
| TC-RES-2 | `/results` ≥ 300 แถวหน้าเดียว ใหม่อยู่บน | P2 | sys.spec.ts | PASS | evidence/gif/TC-RES-2.gif |
| TC-RES-3 | ภาพต้นฉบับตามสิทธิ์ (US-23) | P2 | sys.spec.ts | PASS | evidence/gif/TC-RES-3.gif |
| TC-SYS-1 | `/api/health` | P1 | bug1.spec.ts | PASS | evidence/gif/TC-SYS-1.gif |
| TC-SYS-2 | ล็อกอินครบ 4 บัญชี · รหัสผิดเข้าไม่ได้ | P1 | sys.spec.ts | PASS | evidence/gif/TC-SYS-2.gif |
| TC-SYS-3 | 2 upstream รับงาน (least_conn) + ล็อก NGINX | P1 | ops.spec.ts | PASS | evidence/gif/TC-SYS-3.gif |
| TC-SYS-4 | **หยุด `mock-ai-1`** → Failover | P1 | ops.spec.ts | PASS | evidence/gif/TC-SYS-4.gif |
| TC-SYS-5 | `build-stamp` ทุกหน้า | P2 | sys.spec.ts | FAIL | evidence/gif/TC-SYS-5.gif |
| TC-SYS-6 | ออกจากระบบ | P2 | sys.spec.ts | PASS | evidence/gif/TC-SYS-6.gif |
| TC-SYS-7 | ล็อก NGINX 1 : 1 กับ `data-request-id` · รูปแบบ `hw` | P2 | ops.spec.ts | PASS | evidence/gif/TC-SYS-7.gif |
| TC-SYS-8 | API ทดสอบต้องมี key · reset ตั้ง seq ใหม่ | P2 | sys.spec.ts | PASS | evidence/gif/TC-SYS-8.gif |

## 4. ข้อที่ไม่ผ่าน และข้อสังเกต

| TC | ผล | จัดสาเหตุ | เหตุผล |
|---|---|---|---|
| TC-SYS-5 | FAIL | **เว็บผิด** (ต่ำ · P2 · ไม่กระทบ V1–V17) | `build-stamp` ทุกหน้าแสดง `hw-32b-xp4xcb · mock · dev · 2026-12-19T03:55:14.231Z` ส่วนรหัส commit เป็น `dev` ไม่ใช่รหัสสั้น hex 7–12 ตัวตาม README หัวข้อ data-testid ("รหัส commit แบบสั้น") · tag · mode · เวลา UTC ถูกต้อง (ห่างนาฬิกา < 120 วินาที) · ตรงกับผลสำรวจ C7-19 · ไม่ใช่แผนผิด (ผลที่คาดตรงกับ README) ไม่ใช่สคริปต์ผิด (อ่านข้อความจริงของ `build-stamp`) |
| TC-GPU-1…3 | BLOCKED | ไม่ใช่ FAIL | ไฟล์ `train-config.json` · `predictions.jsonl` · `loadgen_raw.jsonl` อยู่ใน `/workspace/ref/a` `/ref/b` และ `invoiceflow-32b/results` ซึ่งห้ามเปิด · GIF เป็นการ์ดหลักฐานเหตุผล · FR-21/22/23/24 = **BLOCKED** (ห้ามสรุป PASS จาก TC-SYS-*) |
| TC-SYS-6 | PASS + ข้อสังเกต | — | หลัง logout ถูกพากลับ `/login` และคุกกี้ถูกลบ (ตรงตาม Requirement) · แต่คุกกี้เดิมที่คัดลอกไว้ยังเรียก `/api/results` ได้ 200 (C7-17) บันทึกเป็นข้อสังเกต ไม่ใช่ TC ที่ต้องผ่าน |

ไม่พบความล้มเหลวที่เป็น "แผนผิด" ใน run นี้ · ไม่แก้ผลที่คาดใน TEST-PLAN.md

## 5. Bug hunt (TC-BUG-1 · D5)

ขั้นตอน: `tools/stack.sh bug` (BUG_MODE=1) → รัน rules · dispatcher (G1–G6) · ops → `tools/stack.sh up` (BUG_MODE=0) → รัน TC-SYS-1 ผ่าน (200 `{"status":"ok"}`)

| กติกา | TC ที่ไม่ผ่านเมื่อ BUG_MODE=1 | พฤติกรรมที่พบ (black-box) |
|---|---|---|
| **R1** | TC-R1-2 | D = 1 (เท่ากับเส้น) ควรได้ `OK` แต่ได้ `ALERT` → ขอบเปรียบเทียบ R1 ผิด (สันนิษฐานจากพฤติกรรม ไม่ได้ดูโค้ด) |
| **R3** | TC-R3-2 · TC-G7-4 | M = 1 ควรได้ `WARN` แต่ได้ `ALERT` → R3 ปฏิบัติต่อ M=1 เหมือน M=2 |
| **G6** | TC-G6-3 | P + n = 201 ควรได้ 429 + `Retry-After: 60` แต่ได้ 201 → เพดานคิว 200 ไม่ทำงานที่ค่าขอบ (สันนิษฐานจากพฤติกรรม) |
| (ผลต่อเนื่อง) | TC-G9-1 | `data-n-warn` = 0 แทน 1 เพราะข้อบกพร่อง R3 ทำให้ WARN กลายเป็น ALERT |

รวม **3 กติกาต่างกัน** (R1 · R3 · G6) ในกลุ่ม R1–R4 · G3–G6 ≥ เกณฑ์ 3 · TC ที่ผ่านทั้งสองโหมด: R2 · R4 · G3 · G4 · G5 (ไม่พบข้อบกพร่องตรงกติกาเหล่านี้) · กลุ่มรายงาน/แก้ผล (ops) ในรอบแรกหยุดที่ G9-1 เพราะ serial — กติกาที่เกี่ยวข้องถูกจับได้แล้วจาก R1/R3/G6 จึงไม่ได้ทำซ้ำ · ไม่มีข้อบกพร่องที่ "จับไม่ได้" ที่ต้องอธิบายใน `BUG-HUNT.md` (จำนวนกติกาผิดที่พบ = 3 ตรงกับ FR-20)

## 6. Exit Criteria (หัวข้อ 6.3)

| # | เกณฑ์ | ผลจริง | สถานะ |
|---|---|---|---|
| E1 | ผลครบ 90/90 · GPU 3/3 มีผล | 90/90 (PASS 89 · FAIL 1) · GPU 3/3 (BLOCKED) | ผ่าน |
| E2 | ขั้นต่ำหัวข้อ 9 16/16 | **16/16** | ผ่าน |
| E3 | P1 ≥ 95% · ข้อที่ไม่ผ่านจัดสาเหตุ 100% | P1 52/52 = **100%** · ข้อที่ไม่ผ่าน 1/1 จัดสาเหตุแล้ว | ผ่าน |
| E4 | เว็บผิดรุนแรงสูง (V1–V16) ที่ยังไม่รายงาน = 0 | **0** (พบเว็บผิดเดียว = SYS-5 ต่ำ) | ผ่าน |
| E5 | GIF 93/93 · 10 fps · 960 px · ≤ 20 s · ≤ 3 MB · รวม ≤ 80 MB | 93/93 · ทุกไฟล์ 10 fps/960 px · ยาวสุด 20.0 s · ใหญ่สุด 1.58 MB · รวม **46.6 MB** | ผ่าน |
| E6 | FR 24/24 · BR 16/16 มี TC · FR-21–24 ตาม TC-GPU-3 | trace link ตามแผน 24/24 · 16/16 · FR-21/24 = BLOCKED (TC-GPU-3) · FR-22/23 = BLOCKED (TC-GPU-1/2) | ผ่านตามเกณฑ์ (สถานะ FR-21–24 = BLOCKED แยกจาก E1) |
| E7 | ชุดเต็ม ≤ 20 นาที · flaky: 2 รอบเหมือนกัน 100% | 8.5 นาที (ชุดเต็ม 92 TC) · 2 รอบเหมือนกัน **92/92 = 100%** (ไม่รวม TC-BUG-1 ซึ่งรันครั้งเดียว) | ผ่าน |
| E8 | BUG-1 พบ ≥ 3 กติกา | **3** (R1 · R3 · G6) | ผ่าน |

สรุป: E1–E8 ผ่านทั้งหมด · สิ่งที่เหลือ: เว็บผิด 1 ข้อ (SYS-5, commit = `dev`) และ FR-21–24 สถานะ BLOCKED

## 7. สิ่งที่แก้ในสคริปต์ (บันทึกตามข้อกำหนด)

| ไฟล์ | แก้อะไร | เหตุผล |
|---|---|---|
| `test/e2e/rules.spec.ts` | `mode: 'serial'` → `'default'` | แต่ละ TC reset และส่งไฟล์ของตัวเอง เป็นอิสระต่อกัน · เมื่อ BUG_MODE=1 ข้อที่ล้มทำให้ข้อที่เหลือถูกข้าม (30 ข้อ did not run) · ผลที่คาดไม่เปลี่ยน · workers = 1 ยังคงเป็น serial จริง |
| `test/e2e/sys.spec.ts` (ใหม่) | เขียนเพิ่ม 11 TC | spec ของ T08–T10 ไม่ครอบ RES · SYS-1/2/5/6/8 · GPU · ในรอบแรก TC-RES-3 ล้มเพราะสคริปต์ผิด (`evidenceCard` หลัง `goto` ภาพค้าง `setContent`) → เพิ่ม `goto('about:blank')` ก่อนวาดการ์ด (สคริปต์ผิด ไม่ใช่เว็บผิด) และเอา `serial` ออกเพื่อให้ข้อหนึ่งล้มไม่ข้ามข้ออื่น |
| `test/e2e/bug1.spec.ts` (ใหม่) | การ์ดหลักฐาน TC-BUG-1 | อ่านผล `test/evidence/bughunt/*.json` + ตรวจ health หลังคืน BUG_MODE=0 |

spec ของ T08/T09/T10 รันได้โดยไม่ต้องแก้ ผ่าน 81/81 ทั้ง 2 รอบ

## 8. ข้อควรรู้ในการรันซ้ำ

- ตั้ง `PW_OUTPUT_DIR` ทุกครั้ง · วิดีโอเก็บที่ `test/e2e/test-results/videos/` แปลง GIF ด้วย `bash test/e2e/tools/to-gif.sh [TC-id…]` → `evidence/gif/`
- TC-SYS-4 หยุด mock-ai-1 ประมาณ 30 วินาที และ `start-mock1` คืนเสมอ (ตรวจแล้ว `tools/stack.sh status` ครบ 5 service หลังรัน)
- TC-SYS-4 และ TC-RES-2 ถูกตัด GIF ให้เหลือ 20 วินาทีท้าย (เกณฑ์ ≤ 20 วินาที)
- หลังเสร็จงาน เว็บอยู่ในโหมด `BUG_MODE=0` และ Dispatcher ทำงานปกติ

## 9. หมายเหตุผู้ควบคุม (Claude Code · 19 ธ.ค. 2569 12:35 · หลัง run จบ)

- **TC-SYS-5 จัดสาเหตุใหม่: สภาพแวดล้อมของการทดสอบ ไม่ใช่เว็บผิด** · เว็บอ่าน `GIT_COMMIT` จาก environment ตอนรัน (ค่าตั้งต้น `dev` เมื่อไม่ได้ตั้ง) และ `tools/stack.sh` ของชุดทดสอบไม่ได้ส่งค่านี้ให้ docker compose
- ผู้ควบคุมแก้ `tools/stack.sh` ให้ตั้ง `GIT_COMMIT=f82f000` (commit ของ `main` ที่มี `hw/app`) → `tools/stack.sh up` → รันซ้ำเฉพาะ TC-SYS-5: **ผ่าน** (`build-stamp` = `hw-32b-xp4xcb · mock · f82f000 · <เวลา UTC>` ทุกหน้า · ผลดิบ `test/evidence/run-normal/controller-SYS-5/`) · สร้าง GIF ใหม่ด้วย `test/e2e/tools/to-gif.sh TC-SYS-5` (ของเดิมเก็บไว้ที่ `test/evidence/run-normal/TC-SYS-5.before-GIT_COMMIT.gif`)
- ผลรวมหลังแก้: 90/90 มีผล · **PASS 90 · FAIL 0** · GPU 3 ข้อ BLOCKED (ตรวจในระยะ C บนเครื่องเช่า) · GIF รวม 46.5 MB
- ข้อสังเกต TC-SYS-6 (คุกกี้เดิมยังเรียก `/api/results` ได้หลัง logout) ยังเป็นจริง · ไม่อยู่ใน Requirement ที่ต้องผ่าน จึงไม่แก้เว็บในรอบนี้
