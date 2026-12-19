# PLAN · test-32b

**โจทย์:** ระยะ D · Verification ของ InvoiceFlow (STUDENT_TAG hw-32b-xp4xcb) ตาม README หัวข้อ ระยะ D (D1–D5) และเกณฑ์คะแนน D1–D5b ที่ /workspace/ref/hw/README.md · ไฟล์โจทย์ /workspace/ref/hw/problems/03_invoiceflow.md (หัวข้อ 9 = Test Case ขั้นต่ำ) · ข้อกำหนดของเว็บเพื่อการตรวจอยู่ใน README หัวข้อ ข้อกำหนดของเว็บเพื่อการตรวจ (บัญชี staff1 staff2 reviewer1 admin1 รหัส Hw-test-pass · API ทดสอบ X-Test-Key: hw-test-key · data-testid) · Requirement ที่ใช้อ้างอิง: app/ref-docs/ (USER-STORIES · REQUIREMENTS · DESIGN · TEST-DATA) เท่านั้น · **ทดสอบแบบ black-box**: ห้ามเปิดหรืออ่านไฟล์ใดใน /workspace/plans/invoiceflow-32b/app (โค้ดเว็บ · scripts · INTEGRATION.md) ยกเว้น logs/nginx_access.log · ห้ามอ่านไฟล์ชื่อ BUGS-SECRET*, PROMPTS.md, โฟลเดอร์ plan/ agent-team/ results/answers/ และ /workspace/ref/a /workspace/ref/b ทั้งโฟลเดอร์ · เว็บโหมดจำลองเปิดด้วย tools/stack.sh up ที่ http://127.0.0.1:3432 (เปิดแล้วตอนเริ่ม run · ถ้า /api/health ไม่ตอบให้สั่ง tools/stack.sh up) · ข้อมูลเข้า: ไฟล์ภาพใบแจ้งหนี้ (`submit-files`) · ผลของ mock มาจากชื่อไฟล์ เช่น `n10000_v700_g10700_m0.jpg` ตามหัวข้อ รูปแบบจำลอง ในไฟล์โจทย์และ TEST-DATA.md · สร้างภาพทดสอบด้วย Pillow ใน test/e2e/fixtures/ · สำรวจด้วย playwright-cli (-s=<ชื่อ session ของตัวเอง> 1 session ต่อ 1 charter) · Playwright Test (TypeScript) ติดตั้งแล้วใน app/node_modules (npx playwright test) · ffmpeg มีใน PATH · ทุก Test Case มีรหัส TC-… และ GIF ที่ evidence/gif/TC-<รหัส>.gif (GIF 10 fps กว้าง 960 px ยาว ≤ 20 วินาที ≤ 3 MB ต่อไฟล์ · รวมทุกไฟล์ ≤ 80 MB) · ข้อความในเอกสารเป็นภาษาไทย รหัส/โค้ดเป็นอังกฤษ

วางแผนเมื่อ 19/12/2026 08:22 · MAX_AGENTS 6 · บัญชี cyolo1, cyolo2, yolo1, yolo2, yolo3 · ตัวปรับเวลา k {"yolo": 0.7477, "review": 0.4846, "cyolo": 0.1804, "debate": 0.3463, "*": 0.6161, "best_of": 0.0872}

> แผนนี้ยังไม่ได้รันจริง — KC-QUEST เลือกบัญชีจากโควตา แล้วจำลองเวลาตาม dependency

## 1) โควตาของแต่ละบัญชี

| บัญชี | แพลน | ใช้ไป 5 ชม. | ใช้ไปสัปดาห์ | headroom | รีเซ็ต/หมดอายุ (ชม.) | U | slot | ที่มา |
|---|---|---|---|---|---|---|---|---|
| cyolo1 | free | 89% | 89% | **11%** | 168.0 | 0.125 | 1 | team.py quota |
| cyolo2 | free | 0% | 3% | **97%** | 709.2 | 0.033 | 3 | team.py quota |
| yolo1 | default | 6% | 14% | **86%** | 168.0 | 0.125 | 3 | team.py quota |
| yolo2 | default | 11% | 21% | **79%** | 168.0 | 0.125 | 3 | team.py quota |
| yolo3 | default | 2% | 45% | **55%** | 168.0 | 0.125 | 3 | team.py quota |


## 2) DAG + สกิล + บัญชี

![DAG](dag.png)

**สายวิกฤต:** T01 → T02 → T04 → T05 → T06 → T07 → T08 → T09 → T11 → T12 · ยาว 16.8M tok

## 3) ตารางแจกงาน (เหตุผล KC-QUEST ทุกบล็อก)

| บล็อก | สกิล | ชื่อ | ขนาด · c | รอ | rank | บัญชี (บทบาท) | เริ่ม–จบ (นาที) | เหตุผล KC-QUEST |
|---|---|---|---|---|---|---|---|---|
| **T01** | 🧠 yolo | Test Charter ≥ 4 ใบ | S · 0.6 | – | 16.8 | yolo3 (ทำ) | 0.0–3.7 | ทำ: yolo3 34.5 (U=0.125 F=0.004 S=0.964 S=1.0 L=0.0) · 0.60M ≈ 5ชม. 1.56% / สัปดาห์ 0.2% · อันดับ 2 yolo1 33.9 |
| **T02** | 🧠 yolo | สำรวจ charter ชุดที่ 1 | M · 1.5 | T01 | 16.2 | yolo3 (ทำ) | 3.7–13.1 | ทำ: yolo3 33.5 (U=0.125 F=0.009 S=0.925 S=0.964 L=0.0) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% · อันดับ 2 yolo1 33.1 |
| T03 | 🧠 yolo | สำรวจ charter ชุดที่ 2 | M · 1.5 | T01 | 16.2 | yolo1 (ทำ) | 3.7–13.1 | ทำ: yolo1 33.1 (U=0.125 F=0.006 S=0.901 S=0.964 L=0.0) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% · อันดับ 2 yolo2 32.3 |
| **T04** | ⚙️ cyolo | รวม EXPLORATION.md | S · 0.6 | T02, T03 | 14.7 | cyolo2 (ทำ) | 13.1–14.4 | ทำ: cyolo2 25.3 (U=0.033 F=0.002 S=0.984 S=0.612 L=0.0) · 0.60M ≈ 5ชม. 1.56% / สัปดาห์ 0.2% · อันดับ 2 cyolo1 16.0 |
| **T05** | 🧠 yolo | Test Plan ≥ 30 Test Case | L · 3 | T04 | 14.1 | yolo3 (ทำ) | 14.4–33.1 | ทำ: yolo3 30.6 (U=0.125 F=0.018 S=0.847 S=0.839 L=0.0) · 3.00M ≈ 5ชม. 7.8% / สัปดาห์ 0.98% · อันดับ 2 yolo1 30.1 |
| **T06** | ⚙️ cyolo | ตรวจไขว้ Test Plan (อีกค่าย) | M · 1.5 | T05 | 11.1 | cyolo2 (ทำ) | 33.1–36.5 | ทำ: cyolo2 22.5 (U=0.033 F=0.005 S=0.945 S=0.463 L=0.0) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% · อันดับ 2 cyolo1 13.9 |
| **T07** | 🧠 yolo | แก้ Test Plan ตามผลตรวจ | S · 0.6 | T06 | 9.6 | yolo1 (ทำ) | 36.5–40.3 | ทำ: yolo1 26.9 (U=0.125 F=0.002 S=0.885 S=0.571 L=0.0) · 0.60M ≈ 5ชม. 1.56% / สัปดาห์ 0.2% · อันดับ 2 yolo2 26.7 |
| **T08** | 🧠 yolo | โครง Playwright + TC กติกาเฉพาะข้อ | L · 3 | T07 | 9 | yolo2 (ทำ) | 40.3–58.9 | ทำ: yolo2 25.5 (U=0.125 F=0.012 S=0.812 S=0.536 L=0.0) · 3.00M ≈ 5ชม. 7.8% / สัปดาห์ 0.98% · อันดับ 2 yolo1 25.4 |
| **T09** | 🧠 yolo | TC ของ Dispatcher และการรับงาน (G1–G6) | L · 3 | T08 | 6 | yolo1 (ทำ) | 58.9–77.6 | ทำ: yolo1 22.7 (U=0.125 F=0.011 S=0.807 S=0.357 L=0.0) · 3.00M ≈ 5ชม. 7.8% / สัปดาห์ 0.98% · อันดับ 2 yolo3 22.2 |
| T10 | 🧠 yolo | TC แก้ผล รายงาน สิทธิ์ telemetry | M · 1.5 | T08 | 4.5 | yolo3 (ทำ) | 58.9–68.3 | ทำ: yolo3 21.3 (U=0.125 F=0.009 S=0.808 S=0.268 L=0.0) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% · อันดับ 2 yolo2 20.7 |
| **T11** | 🧠 yolo | รันทั้งหมด + GIF + TEST-REPORT | M · 1.5 | T09, T10 | 3 | yolo2 (ทำ) | 77.6–87.0 | ทำ: yolo2 19.4 (U=0.125 F=0.006 S=0.773 S=0.179 L=0.0) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% · อันดับ 2 yolo3 19.4 |
| **T12** | 🧠 yolo | ล่าบั๊ก BUG_MODE=1 | M · 1.5 | T11 | 1.5 | yolo3 (ทำ) | 87.0–96.3 | ทำ: yolo3 18.1 (U=0.125 F=0.009 S=0.769 S=0.089 L=0.0) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% · อันดับ 2 yolo1 18.0 |

## 4) Gantt แผน

![Gantt](gantt-plan.png)

## 5) รอบแจกงาน

| นาทีที่ | บล็อกที่เริ่ม |
|---|---|
| 0 | T01→yolo3 |
| 3.7 | T02→yolo3, T03→yolo1 |
| 13.1 | T04→cyolo2 |
| 14.4 | T05→yolo3 |
| 33.1 | T06→cyolo2 |
| 36.5 | T07→yolo1 |
| 40.3 | T08→yolo2 |
| 58.9 | T09→yolo1, T10→yolo3 |
| 77.6 | T11→yolo2 |
| 87 | T12→yolo3 |

## 6) สรุป

- บล็อก 12 · แจกได้ 12 · agent พร้อมกันสูงสุด 2/6
- เวลาประมาณ 96.3 นาที (แท่ง Gantt) · ไฟล์ผลของทีม: `/workspace/plans/test-32b/app/`

ต่อไป: `dagplan.py export test-32b` → `dagplan.py run test-32b` → `dagplan.py report test-32b`
