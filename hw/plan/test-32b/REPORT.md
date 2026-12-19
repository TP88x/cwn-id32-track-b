# REPORT · test-32b

**run:** `test-32b-20261219-082227` · `/workspace/.agent-team/test-32b-20261219-082227` · โจทย์: ระยะ D · Verification ของ InvoiceFlow (STUDENT_TAG hw-32b-xp4xcb) ตาม README หัวข้อ ระยะ D (D1–D5) และเกณฑ์คะแนน D1–D5b ที่ /workspace/ref/hw/README.md · ไฟล์โจทย์ /workspace/ref/hw/problems/03_invoiceflow.md (หัวข้อ 9 = Test Case ขั้นต่ำ) · ข้อกำหนดของเว็บเพื่อการตรวจอยู่ใน README หัวข้อ ข้อกำหนดของเว็บเพื่อการตรวจ (บัญชี staff1 staff2 reviewer1 admin1 รหัส Hw-test-pass · API ทดสอบ X-Test-Key: hw-test-key · data-testid) · Requirement ที่ใช้อ้างอิง: app/ref-docs/ (USER-STORIES · REQUIREMENTS · DESIGN · TEST-DATA) เท่านั้น · **ทดสอบแบบ black-box**: ห้ามเปิดหรืออ่านไฟล์ใดใน /workspace/plans/invoiceflow-32b/app (โค้ดเว็บ · scripts · INTEGRATION.md) ยกเว้น logs/nginx_access.log · ห้ามอ่านไฟล์ชื่อ BUGS-SECRET*, PROMPTS.md, โฟลเดอร์ plan/ agent-team/ results/answers/ และ /workspace/ref/a /workspace/ref/b ทั้งโฟลเดอร์ · เว็บโหมดจำลองเปิดด้วย tools/stack.sh up ที่ http://127.0.0.1:3432 (เปิดแล้วตอนเริ่ม run · ถ้า /api/health ไม่ตอบให้สั่ง tools/stack.sh up) · ข้อมูลเข้า: ไฟล์ภาพใบแจ้งหนี้ (`submit-files`) · ผลของ mock มาจากชื่อไฟล์ เช่น `n10000_v700_g10700_m0.jpg` ตามหัวข้อ รูปแบบจำลอง ในไฟล์โจทย์และ TEST-DATA.md · สร้างภาพทดสอบด้วย Pillow ใน test/e2e/fixtures/ · สำรวจด้วย playwright-cli (-s=<ชื่อ session ของตัวเอง> 1 session ต่อ 1 charter) · Playwright Test (TypeScript) ติดตั้งแล้วใน app/node_modules (npx playwright test) · ffmpeg มีใน PATH · ทุก Test Case มีรหัส TC-… และ GIF ที่ evidence/gif/TC-<รหัส>.gif (GIF 10 fps กว้าง 960 px ยาว ≤ 20 วินาที ≤ 3 MB ต่อไฟล์ · รวมทุกไฟล์ ≤ 80 MB) · ข้อความในเอกสารเป็นภาษาไทย รหัส/โค้ดเป็นอังกฤษ

## ตารางบล็อก (แผน vs จริง)

| บล็อก | สกิล | บัญชีแผน | บัญชีจริง | นาทีแผน | นาทีจริง | tokens (ไม่รวม cache read) | ครั้ง | สถานะ | ไฟล์ผล |
|---|---|---|---|---|---|---|---|---|---|
| **T01** | 🧠 yolo | yolo3(ทำ) | yolo1(ทำ) | 3.74 | 1.07 | 44,075 | 1 | ok | ✅ test/CHARTERS.md |
| **T02** | 🧠 yolo | yolo3(ทำ) | yolo2(ทำ) | 9.35 | 112.00 | 122,180 | 1 | ok | ✅ test/exploration/part1.md |
| T03 | 🧠 yolo | yolo1(ทำ) | yolo1(ทำ) | 9.35 | 113.15 | 127,283 | 1 | ok | ✅ test/exploration/part2.md |
| **T04** | ⚙️ cyolo | cyolo2(ทำ) | cyolo2(ทำ) | 1.35 | 1.57 | 40,833 | 1 | ok | ✅ test/EXPLORATION.md |
| **T05** | 🧠 yolo | yolo3(ทำ) | yolo2(ทำ) | 18.69 | 6.77 | 183,684 | 1 | ok | ✅ test/TEST-PLAN.md |
| **T06** | ⚙️ cyolo | cyolo2(ทำ) | cyolo2(ทำ) | 3.38 | 1.23 | 49,947 | 1 | ok | ✅ test/PLAN-REVIEW.md |
| **T07** | 🧠 yolo | yolo1(ทำ) | yolo1(ทำ) | 3.74 | 0.43 | 26,446 | 1 | ok | ✅ test/PLAN-CHANGES.md |
| **T08** | 🧠 yolo | yolo2(ทำ) | yolo3(ทำ) | 18.69 | 5.15 | 91,118 | 1 | ok | ✅ test/e2e/rules.spec.ts |
| **T09** | 🧠 yolo | yolo1(ทำ) | yolo2(ทำ) | 18.69 | 7.92 | 132,933 | 1 | ok | ✅ test/e2e/dispatcher.spec.ts |
| T10 | 🧠 yolo | yolo3(ทำ) | yolo1(ทำ) | 9.35 | 11.57 | 111,987 | 1 | ok | ✅ test/e2e/ops.spec.ts |
| **T11** | 🧠 yolo | yolo2(ทำ) | yolo3(ทำ) | 9.35 | 31.43 | 122,031 | 1 | ok | ✅ test/TEST-REPORT.md |
| **T12** | 🧠 yolo | yolo3(ทำ) | yolo2(ทำ) | 9.35 | 10.02 | 36,229 | 1 | ok | ✅ test/BUG-HUNT.md |

- tokens รวมของบล็อก **1,088,746** = ผลรวมจาก ledger ของ run (12 การเรียก) **1,088,746** ✅ ตรงกัน
- การเรียกที่ไม่ใช่บล็อก (ตรวจความพร้อม ฯลฯ): 0 ครั้ง · 0 tokens (ไม่นับในตาราง)
- เวลารวม: แผน 96.3 นาที · จริง 182.5 นาที
- บล็อกเสร็จ 12/12

## ภาพ

![Gantt จริง](gantt-actual.png)

![แผน vs จริง](compare.png)

## ความต่างระหว่างแผนกับของจริง

- T01: แผน yolo3(ทำ) → จริง yolo1(ทำ)
- T02: แผน yolo3(ทำ) → จริง yolo2(ทำ)
- T05: แผน yolo3(ทำ) → จริง yolo2(ทำ)
- T08: แผน yolo2(ทำ) → จริง yolo3(ทำ)
- T09: แผน yolo1(ทำ) → จริง yolo2(ทำ)
- T10: แผน yolo3(ทำ) → จริง yolo1(ทำ)
- T11: แผน yolo2(ทำ) → จริง yolo3(ทำ)
- T12: แผน yolo3(ทำ) → จริง yolo2(ทำ)
- (export ส่งเป็นฝั่ง yolo/cyolo ไม่ผูกบัญชี เพื่อให้ failover ของ agent-team ทำงาน → agent-team เลือกบัญชีในฝั่งเองตามโหลด/โควตา ดู references/run.md)

## ตัวปรับเวลา k (calib.json)

`/workspace/plans/calib.json`: {"yolo": 2.0306, "cyolo": 0.1067}

k = นาทีจริง ÷ นาทีแผน (ก่อนคูณ k) แยกตามสกิล · `plan` ครั้งถัดไปคูณเวลาแต่ละบล็อกด้วย k ของสกิลนั้น

## หมายเหตุผู้ควบคุม · เวลาที่เครื่องหลับ

T02 และ T03 เริ่ม 08:23:37 และจบ 10:15–10:16 แต่เครื่องของผู้ควบคุม (Windows Modern Standby) หลับช่วง 08:22–10:10 ระหว่างนั้น process ใน container หยุดทั้งหมด · เวลาทำงานจริงของ T02 ≈ 5.0 นาที และ T03 ≈ 6.2 นาที (ไม่ใช่ 112.0 และ 113.15) · เวลารวมจริงโดยหักช่วงหลับ ≈ 74 นาที (แผน 96.3 นาที) · ผู้ควบคุมแก้ k ใน `calib.json` เป็น yolo 0.5801 · `*` 0.5085 (ค่าดิบที่ report คำนวณคือ 2.0306 · 1.7399) · หลังจากนั้นตัวกันหลับกดปุ่ม F15 ทุก 50 วินาทีด้วย
