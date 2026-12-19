# PROMPTS · แทร็ก B ข้อ 3 InvoiceFlow · เลขผู้สอบ 32

พรอมต์ที่ใช้จริงทุกขั้น เรียงตามเวลา · คำตอบของ AI แต่ละขั้นอยู่ใน [`results/answers/`](results/answers/)

| ขั้น | ผู้สั่ง → ผู้ทำ | เครื่องมือ |
|---|---|---|
| A1–A4 | ผู้สอบ → Claude Code (Opus 5.5) → ตัวช่วย fork 1 ตัวต่อ 1 แทร็ก ทำขนานกับแทร็ก A | Claude Code ใน VS Code · 18 ธ.ค. 2569 |
| B1–B3 | ผู้สอบ → Claude Code (Opus 5.5) → `dag-planner` + `agent-team` → ลูกทีม yolo1–3 (Claude) และ cyolo1–2 (Codex) | container `multi-account` · 18 ธ.ค. 2569 |

---

## ระยะ A · A1–A4 (18 ธ.ค. 2569)

### พรอมต์ของผู้สอบ

```text
เริ่มระยะ A เลย repo README ทำสวยๆด้วยนะ แล้ว มันทำเป็น link ได้นิ
```

ก่อนหน้านั้นผู้สอบตัดสินใจว่า "เราออกแบบใหม่เลยนะแค่เอา คอนเซบมา เพื่อทำโจท" คือเขียนเอกสารและโค้ดใหม่ทั้งหมด ไม่คัดลอกจากคู่มือของกลุ่ม

### พรอมต์ที่ Claude ส่งให้ตัวช่วยเขียนเอกสารแทร็ก B

```text
You are the fork writing Phase A (A1–A4) documents for TRACK B · ข้อ 3 InvoiceFlow of examinee 32.
Write them fresh, in Thai (technical terms/identifiers in English), into
D:\CWN32_FinalHW\cwn-id32-track-b\hw\docs\: USER-STORIES.md · REQUIREMENTS.md · DESIGN.md · TEST-DATA.md · BUGS-SECRET.md.
Sources of truth: 05_Final_Homework\README.md (โจทย์กลาง) and problems\03_invoiceflow.md.
Do NOT copy text from D:\CWN_AI_By_Problem or from 05_Final_Homework\example\ (structure only).
Do not touch the track-a folder, do not git commit/push, do not edit README.md.

Must satisfy the grading rows exactly
- A1 (2): ≥ 15 stories (aim 18), every story has Must/Should/Could, user is one of the 3 roles
  (staff1 จัดซื้อ U1 / staff2 คลังสินค้า U2 · reviewer1 ผู้จัดการบัญชี · admin1 ไอที), quote the interview line
  with file + line number, Given/When/Then. Include out-of-scope items (PDF, line items) as excluded.
- A2a (2): BR has all 16 rules G1–G12 and R1–R4; every numeric rule has 3 boundary points matching the spec
  (G1 0/1/30/31, G2 5×1024×1024 bytes ±1, G3 5/6, G4 3/4 consecutive, G5 2 fails then success / 3 fails,
  G6 P+n 199/200/201 + Retry-After = max(60, ⌈(P+n−200)÷8⌉×60), G8 9/10/11, G9 half-up + NA,
  G10 79.9/80.0/80.1, R1 D 0/1/2 + g10698, R2 999999/1000000/1000001, R3 M 0/1/2, R4 null/1/2), cents rule.
- A2b (1): NFR ≥ 6 incl. p95 ttft_ms ≤ 3,000 ms, p5 speed_tps ≥ 15.0, error < 1%, max_tokens 256,
  acc_all ≥ 80.0 and ≥ +5.0 over Baseline, /api/health within 600 s, batch of 30 within 60 s, security, training ≤ 60 min.
- A2c (1): FR list + traceability User Story → FR/BR/NFR; every Must story maps to ≥ 1 requirement.
- A3a (1): GitHub-renderable Mermaid: Architecture, ER, Sequence, State.
- A3b (1): API contract Dispatcher ↔ NGINX + Outbox/Dispatcher design for G3, G4, G5, G6.
- A3c (1): the 5 parts of "ข้อกำหนดของเว็บเพื่อการตรวจ" restated completely.
- A4 (1): TEST-DATA.md for every boundary of R1–R4 (TC-R1-1…TC-R4-3, TC-PRI-1/2, TC-MOCK-1) + G1–G12,
  fail2/poison; BUGS-SECRET.md exactly 3 bugs with the wrong boundary.

Shared design decisions (fixed — code will follow these)
- docker compose: web (Next.js 15, port 3430, Dispatcher in-process via instrumentation.ts), db (postgres:16),
  nginx (least_conn + passive failover, log_format hw, tag hw-32b-xp4xcb, logs to hw/app/logs/), mock-ai-0, mock-ai-1.
- GPU side: Modal Sandbox, 1 machine × 2× NVIDIA L4 (instructor allows providers other than Vast.ai):
  vLLM 1 replica per GPU (8001 / 8002) with LoRA adapter invoiceflow-lora; NGINX :8080 least_conn,
  proxy_buffering off, proxy_next_upstream error timeout non_idempotent, max_fails=1 fail_timeout=30s,
  client_max_body_size 32m, API key check, X-Request-Id + X-Upstream.
- API contract: OpenAI-compatible POST /v1/chat/completions, headers Authorization Bearer, X-Item-Id, X-Item-Name;
  one fixed system prompt (results/train/prompt.md), image data URI with long side 1280 px (= image_size),
  temperature 0, max_tokens 256, logprobs true, top_logprobs 1, stream false for the Dispatcher.
  The web parses the JSON → answer (cents rule) and conf_pct = ⌊exp(Σ logprob of gross tokens) × 100⌋,
  then R1–R4 + G7. Non-200 / 60 s timeout / connection error / unparseable JSON = failed attempt.
- mock-ai: filename pattern n<net_c>_v<vat_c>_g<gross_c>_m<M>, logprobs summing to ln(0.905) (conf_pct 90),
  poison → 500 always, fail2 → 500 for the first 2 attempts of that X-Item-Id, delay MOCK_DELAY_MS.
- DB = Outbox: users, batches, items, attempts, overrides, dispatcher_state.
- Dispatcher: pick in one transaction that locks dispatcher_state FOR UPDATE, urgent if any urgent QUEUED and
  (consecutive_urgent < 4 or no normal QUEUED), oldest of that class FOR UPDATE SKIP LOCKED, seq on first pick;
  up to 3 attempts inline (60 s each); 3 failures → ERROR. /api/test/reset resets everything but users.
- G6 at submit: pg_advisory_xact_lock, P = normal QUEUED+PROCESSING, 429 + Retry-After when P+n > 200.
- Auth: signed httpOnly cookie; 4 seeded users only when AI_MODE=mock.
- /telemetry upstream-row from recorded attempts; build-stamp with STUDENT_TAG · AI_MODE · short commit · UTC · AI_INSTANCE_ID.
- Report: Asia/Bangkok today, G9 integer half-up, G10 red if ok_rate×10 < 800, CSV columns as specified.
- BUG_MODE=1: BUG-1 R1 uses D ≥ 1; BUG-2 R3 ALERT already at M = 1; BUG-3 G6 accepts while P+n ≤ 201.

Finish: report files + sizes, counts, money text format of the mock, spec ambiguities;
write hw/results/answers/A1-A4.md with a short summary.
```

ผลของขั้นนี้: [`results/answers/A1-A4.md`](results/answers/A1-A4.md)

---

## ระยะ B · B1–B3 (18 ธ.ค. 2569)

ผู้ควบคุมคือ Claude Code (Opus 5.5) ใน VS Code ทีมลูกทีมรันใน container `multi-account` บนเครื่องนี้ (ชุดเดียวกับแทร็ก A) · บัญชี Claude Team 3 บัญชี (yolo1 · yolo2 · yolo3) และ ChatGPT ฟรี 2 บัญชี (cyolo1 · cyolo2) · รันหลังแทร็ก A เพราะบล็อกของแทร็กนี้เริ่มจากโค้ดส่วนกลางของแทร็ก A

### พรอมต์ของผู้สอบ

ต่อจากระยะ B ของแทร็ก A (ผู้สอบวางข้อความสรุปจาก session ก่อนหน้าซึ่งลงท้ายว่า "อ่าน CLAUDE.md แล้วทำระยะ B ต่อ") · ระหว่างรันแทร็ก A ผู้สอบล็อกอิน ChatGPT ฟรีบัญชีที่ 2 เป็น `cyolo2` หลัง Claude แจ้งว่าโควตา Codex บัญชีเดียวไม่พอ:

```text
ล็อกอิน cyolo2 แล้ว
```

หลังแทร็ก A เสร็จและ Claude สรุปแผนแทร็ก B ให้ดู ผู้สอบสั่ง

```text
รันแทร็ก B เลย เสร็จแล้วบอก แแล้วเราไม่เอา docker ไปรันบน gpu หรอ
```

### คำสั่งที่ Claude Code ใช้

```bash
python3 dagplan.py dag    invoiceflow-32b      # หลังจัดบล็อกใหม่ให้ใช้ Codex น้อยลง (ดูด้านล่าง)
python3 dagplan.py plan   invoiceflow-32b      # KC-QUEST จากโควตาจริง · ตัวปรับเวลา k จาก run แทร็ก A
python3 dagplan.py plan   invoiceflow-32b-whatif-nocyolo1 --accounts yolo1,yolo2,yolo3,cyolo1:0,cyolo2
python3 dagplan.py plan   invoiceflow-32b-whatif-noyolo2  --accounts yolo1,yolo2:0,yolo3,cyolo1,cyolo2
python3 dagplan.py export invoiceflow-32b      # → graph.json แล้วแก้บรรทัดขอบเขตไฟล์ (ข้อความเดียวกับแทร็ก A)
python3 dagplan.py run    invoiceflow-32b --detach
python3 dagplan.py report invoiceflow-32b
```

ก่อน `plan` Claude แก้ `blocks.json` ร่างแรก 2 เรื่อง: (1) ย้ายบล็อก B01 B03 B07 B10 B11 B13 จาก `cyolo` เป็น `yolo` เหลือ Codex ทำ B05 · ตรวจ B02 B04 · B08 (เพราะแทร็ก A ใช้โควตา Codex ฟรีไปเกือบครึ่งในบล็อกไม่กี่บล็อก) และใส่ `timeout` ทุกบล็อก (2) เพิ่มใน B01 ว่า `docker-compose.yml` ต้องมี `name: invoiceflow` เพราะของแทร็ก A ชื่อ `roadcount` และใช้ docker ตัวเดียวกัน

ข้อความที่ Claude เขียนลง board ของทีมระหว่างรัน (ดู `agent-team/board.md`):

```text
ai/prompt/system.txt เขียนแล้วจากผลของ B08 (คำตอบ B ที่ผู้ตัดสินเลือก · ตรงตัว) · B04 B09 B10 B11 ใช้ไฟล์นี้เป็น system prompt ชุดเดียว ห้ามแก้เนื้อหา
```

```text
ช่องว่างของแผน: หน้า /report /telemetry และ API ของ 2 หน้านี้ (CSV · upstream-row) ยังไม่มีบล็อกใดเขียน · B07 ทำเฉพาะ web/src/lib/report.ts · B06 ยกเว้น 2 หน้านี้ · ถ้า B06 ยังไม่ทำ ให้ B13 เขียนเพิ่มโดยเริ่มจากหน้าและ route ของแทร็ก A (/workspace/plans/roadcount-32a/app/web/src/app/report และ telemetry) ปรับเกณฑ์ 80.0 และ unit เป็นแผนก · V13 V15 ต้องผ่าน
```

### พรอมต์ที่ส่งให้ลูกทีมแต่ละบล็อก

สร้างจาก [`plan/blocks.json`](plan/blocks.json) ด้วย `dagplan.py export invoiceflow-32b` (แก้บรรทัดขอบเขตไฟล์ตามที่อธิบายข้างบน) · `team.py` ต่อท้ายผลของบล็อกที่ต้องรอ (handoff) และคำสั่งรูปแบบคำตอบให้เองตอนส่ง

<details><summary>เป้าหมายรวม (goal) ที่ส่งไปกับทุกบล็อก</summary>

```text
สร้างระบบ InvoiceFlow (โจทย์ 3 · แทร็ก B · เลขผู้สอบ 32 · STUDENT_TAG=hw-32b-xp4xcb · SEED=3764752060 · nonce xp4xcbpv3r5m) ให้ครบตามเอกสารระยะ A ที่ /workspace/ref/b/ (USER-STORIES.md · REQUIREMENTS.md · DESIGN.md · TEST-DATA.md · BUGS-SECRET.md) ซึ่งเป็นแหล่งอ้างอิงหลัก · โจทย์กลาง /workspace/ref/hw/README.md และโจทย์ข้อ /workspace/ref/hw/problems/03_invoiceflow.md ชนะทุกอย่างถ้าขัดกัน · โค้ดส่วนกลาง (ล็อกอิน · Outbox · Dispatcher G1–G12 · NGINX · รายงาน · /telemetry) ให้เริ่มจากระบบแทร็ก A ที่ทำเสร็จแล้วใน /workspace/plans/roadcount-32a/app/ (อ่านอย่างเดียว · คัดลอกมาแล้วปรับให้ตรง DESIGN ของแทร็ก B) · บทเรียนอ้างอิง (ดูแนวคิด) /workspace/ref/week03/02_VastAi_Application/ (lab2_vlm · lab3_qlora · lab7_llm_serving_lb) · stack: Next.js 15 App Router + TypeScript + Node 20 + PostgreSQL 16 + docker compose (พอร์ตเว็บ 3430) · NGINX · mock-ai เป็น Node 20 · ฝั่ง GPU เป็น Python 3.11 (transformers · peft · vLLM) · โค้ดเว็บอยู่ที่ web/src/ · ห้ามแก้ไฟล์ใน /workspace/ref และใน /workspace/plans/roadcount-32a · ห้ามใส่ key/token จริงในไฟล์ใด · ทุกบรรทัดของล็อกมีช่อง tag = hw-32b-xp4xcb
```
</details>

<details><summary>B01 · โครงโปรเจกต์จากแกนกลางของแทร็ก A + schema ของใบแจ้งหนี้ · yolo</summary>

```text
เป้าหมายรวมของโปรเจกต์: สร้างระบบ InvoiceFlow (โจทย์ 3 · แทร็ก B · เลขผู้สอบ 32 · STUDENT_TAG=hw-32b-xp4xcb · SEED=3764752060 · nonce xp4xcbpv3r5m) ให้ครบตามเอกสารระยะ A ที่ /workspace/ref/b/ (USER-STORIES.md · REQUIREMENTS.md · DESIGN.md · TEST-DATA.md · BUGS-SECRET.md) ซึ่งเป็นแหล่งอ้างอิงหลัก · โจทย์กลาง /workspace/ref/hw/README.md และโจทย์ข้อ /workspace/ref/hw/problems/03_invoiceflow.md ชนะทุกอย่างถ้าขัดกัน · โค้ดส่วนกลาง (ล็อกอิน · Outbox · Dispatcher G1–G12 · NGINX · รายงาน · /telemetry) ให้เริ่มจากระบบแทร็ก A ที่ทำเสร็จแล้วใน /workspace/plans/roadcount-32a/app/ (อ่านอย่างเดียว · คัดลอกมาแล้วปรับให้ตรง DESIGN ของแทร็ก B) · บทเรียนอ้างอิง (ดูแนวคิด) /workspace/ref/week03/02_VastAi_Application/ (lab2_vlm · lab3_qlora · lab7_llm_serving_lb) · stack: Next.js 15 App Router + TypeScript + Node 20 + PostgreSQL 16 + docker compose (พอร์ตเว็บ 3430) · NGINX · mock-ai เป็น Node 20 · ฝั่ง GPU เป็น Python 3.11 (transformers · peft · vLLM) · โค้ดเว็บอยู่ที่ web/src/ · ห้ามแก้ไฟล์ใน /workspace/ref และใน /workspace/plans/roadcount-32a · ห้ามใส่ key/token จริงในไฟล์ใด · ทุกบรรทัดของล็อกมีช่อง tag = hw-32b-xp4xcb
คุณรับผิดชอบบล็อก B01 (1 ใน 13 บล็อก): โครงโปรเจกต์จากแกนกลางของแทร็ก A + schema ของใบแจ้งหนี้
รายละเอียดงาน: คัดลอก docker-compose.yml · .env.example · web/ (package.json tsconfig next.config Dockerfile config.ts db.ts) จากแทร็ก A แล้วปรับตาม DESIGN.md แทร็ก B หัวข้อ 1 2 11.1 11.2 · migration ตาม ER หัวข้อ 2 (ช่อง answer ของใบแจ้งหนี้ · conf_pct) · mock-ai-0/1 ฟังพอร์ต 8001/8002 · ห้ามเขียนกติกา หน้าเว็บ หรือ Dispatcher (เป็นของบล็อกอื่น) · docker-compose.yml ต้องมี `name: invoiceflow` (ของแทร็ก A คือ roadcount ห้ามซ้ำ เพราะใช้ docker ตัวเดียวกัน)
ไฟล์ผลที่ต้องเขียน: /workspace/plans/invoiceflow-32b/app/docker-compose.yml (โฟลเดอร์ทำงานร่วมของทีม = /workspace/plans/invoiceflow-32b/app)
เกณฑ์เสร็จ (ต้องตรวจได้): docker compose config -q ผ่าน · มี service web db nginx mock-ai-0 mock-ai-1 · cd web && npm install && npx tsc --noEmit ผ่าน · STUDENT_TAG · ชื่อ project `invoiceflow` และพอร์ต mock เป็นของแทร็ก B
ห้ามแก้หรือลบไฟล์ของบล็อกอื่น · บล็อกนี้เขียนได้เฉพาะ docker-compose.yml และไฟล์อื่นที่รายละเอียดงานหรือเกณฑ์เสร็จของบล็อกนี้ระบุ (เช่นไฟล์ test route หรือสคริปต์ของบล็อกนี้) · ห้ามแก้ web/package.json และ lockfile (ถ้าต้องการ dependency เพิ่ม ให้ใส่บรรทัด BOARD: ขอ dependency ... ในคำตอบ ให้บล็อกรวม B13 เพิ่ม) · Python ของ ai/ ใส่ใน requirements.txt ของโฟลเดอร์ตัวเอง
ห้ามทำงานนอกโฟลเดอร์ app/ ของแผนนี้
เมื่อเสร็จ ตอบสั้น ๆ 1–2 บรรทัดว่าเขียนไฟล์อะไร (path) และผ่านเกณฑ์เสร็จหรือไม่
```
</details>

<details><summary>B02 · แปลงคำตอบ DC-1 + กติกา R1–R4 + G7 + BUG_MODE · review</summary>

```text
เป้าหมายรวมของโปรเจกต์: สร้างระบบ InvoiceFlow (โจทย์ 3 · แทร็ก B · เลขผู้สอบ 32 · STUDENT_TAG=hw-32b-xp4xcb · SEED=3764752060 · nonce xp4xcbpv3r5m) ให้ครบตามเอกสารระยะ A ที่ /workspace/ref/b/ (USER-STORIES.md · REQUIREMENTS.md · DESIGN.md · TEST-DATA.md · BUGS-SECRET.md) ซึ่งเป็นแหล่งอ้างอิงหลัก · โจทย์กลาง /workspace/ref/hw/README.md และโจทย์ข้อ /workspace/ref/hw/problems/03_invoiceflow.md ชนะทุกอย่างถ้าขัดกัน · โค้ดส่วนกลาง (ล็อกอิน · Outbox · Dispatcher G1–G12 · NGINX · รายงาน · /telemetry) ให้เริ่มจากระบบแทร็ก A ที่ทำเสร็จแล้วใน /workspace/plans/roadcount-32a/app/ (อ่านอย่างเดียว · คัดลอกมาแล้วปรับให้ตรง DESIGN ของแทร็ก B) · บทเรียนอ้างอิง (ดูแนวคิด) /workspace/ref/week03/02_VastAi_Application/ (lab2_vlm · lab3_qlora · lab7_llm_serving_lb) · stack: Next.js 15 App Router + TypeScript + Node 20 + PostgreSQL 16 + docker compose (พอร์ตเว็บ 3430) · NGINX · mock-ai เป็น Node 20 · ฝั่ง GPU เป็น Python 3.11 (transformers · peft · vLLM) · โค้ดเว็บอยู่ที่ web/src/ · ห้ามแก้ไฟล์ใน /workspace/ref และใน /workspace/plans/roadcount-32a · ห้ามใส่ key/token จริงในไฟล์ใด · ทุกบรรทัดของล็อกมีช่อง tag = hw-32b-xp4xcb
คุณรับผิดชอบบล็อก B02 (1 ใน 13 บล็อก): แปลงคำตอบ DC-1 + กติกา R1–R4 + G7 + BUG_MODE
รายละเอียดงาน: web/src/lib/answer.ts แปลง raw.text (JSON 7 ช่อง) เป็น answer ตามโจทย์ข้อหัวข้อ 2 และ 4 และ DESIGN.md หัวข้อ 5.2 · conf_pct = floor(exp(ผลรวม logprob ของ token ในค่า gross)*100) ห้ามให้โมเดลพิมพ์ความมั่นใจ · rules.ts ตามโจทย์ข้อหัวข้อ 5 และ DESIGN.md หัวข้อ 7 · bugMode() จาก config.ts
ไฟล์ผลที่ต้องเขียน: /workspace/plans/invoiceflow-32b/app/web/src/lib/rules.ts (โฟลเดอร์ทำงานร่วมของทีม = /workspace/plans/invoiceflow-32b/app)
เกณฑ์เสร็จ (ต้องตรวจได้): cd web && npx vitest run src/lib/rules.test.ts src/lib/answer.test.ts ผ่าน · ครบทุกค่าขอบ R1–R4 · TC-R1-4 · TC-PRI-1 · TC-PRI-2 ใน TEST-DATA.md เมื่อ BUG_MODE=0 · เมื่อ BUG_MODE=1 ผิดตรงตาม BUGS-SECRET.md เพียง 2 จุดของ rules.ts · แปลง "$ 192,81"→19281 และ "$ 8 825,67"→882567 ด้วยเลขจำนวนเต็ม
ไฟล์ของบล็อกก่อนหน้าที่ต้องอ่านก่อนเริ่ม (อ่านเองจากไฟล์ ไม่ต้องให้ใครส่งเนื้อหามา):
- /workspace/plans/invoiceflow-32b/app/docker-compose.yml (ผลของ B01: โครงโปรเจกต์จากแกนกลางของแทร็ก A + schema ของใบแจ้งหนี้)
ห้ามแก้หรือลบไฟล์ของบล็อกอื่น · บล็อกนี้เขียนได้เฉพาะ web/src/lib/rules.ts และไฟล์อื่นที่รายละเอียดงานหรือเกณฑ์เสร็จของบล็อกนี้ระบุ (เช่นไฟล์ test route หรือสคริปต์ของบล็อกนี้) · ห้ามแก้ web/package.json และ lockfile (ถ้าต้องการ dependency เพิ่ม ให้ใส่บรรทัด BOARD: ขอ dependency ... ในคำตอบ ให้บล็อกรวม B13 เพิ่ม) · Python ของ ai/ ใส่ใน requirements.txt ของโฟลเดอร์ตัวเอง
ห้ามทำงานนอกโฟลเดอร์ app/ ของแผนนี้
เมื่อเสร็จ ตอบสั้น ๆ 1–2 บรรทัดว่าเขียนไฟล์อะไร (path) และผ่านเกณฑ์เสร็จหรือไม่

เกณฑ์ที่ผู้ตรวจใช้ (criteria):
cd web && npx vitest run src/lib/rules.test.ts src/lib/answer.test.ts ผ่าน · ครบทุกค่าขอบ R1–R4 · TC-R1-4 · TC-PRI-1 · TC-PRI-2 ใน TEST-DATA.md เมื่อ BUG_MODE=0 · เมื่อ BUG_MODE=1 ผิดตรงตาม BUGS-SECRET.md เพียง 2 จุดของ rules.ts · แปลง "$ 192,81"→19281 และ "$ 8 825,67"→882567 ด้วยเลขจำนวนเต็ม · ไฟล์ /workspace/plans/invoiceflow-32b/app/web/src/lib/rules.ts มีอยู่จริงและตรงโจทย์ (เปิดไฟล์ตรวจเอง)
```
</details>

<details><summary>B03 · รับชุดงาน G1 G2 G3 G6 + API ส่งชุด · yolo</summary>

```text
เป้าหมายรวมของโปรเจกต์: สร้างระบบ InvoiceFlow (โจทย์ 3 · แทร็ก B · เลขผู้สอบ 32 · STUDENT_TAG=hw-32b-xp4xcb · SEED=3764752060 · nonce xp4xcbpv3r5m) ให้ครบตามเอกสารระยะ A ที่ /workspace/ref/b/ (USER-STORIES.md · REQUIREMENTS.md · DESIGN.md · TEST-DATA.md · BUGS-SECRET.md) ซึ่งเป็นแหล่งอ้างอิงหลัก · โจทย์กลาง /workspace/ref/hw/README.md และโจทย์ข้อ /workspace/ref/hw/problems/03_invoiceflow.md ชนะทุกอย่างถ้าขัดกัน · โค้ดส่วนกลาง (ล็อกอิน · Outbox · Dispatcher G1–G12 · NGINX · รายงาน · /telemetry) ให้เริ่มจากระบบแทร็ก A ที่ทำเสร็จแล้วใน /workspace/plans/roadcount-32a/app/ (อ่านอย่างเดียว · คัดลอกมาแล้วปรับให้ตรง DESIGN ของแทร็ก B) · บทเรียนอ้างอิง (ดูแนวคิด) /workspace/ref/week03/02_VastAi_Application/ (lab2_vlm · lab3_qlora · lab7_llm_serving_lb) · stack: Next.js 15 App Router + TypeScript + Node 20 + PostgreSQL 16 + docker compose (พอร์ตเว็บ 3430) · NGINX · mock-ai เป็น Node 20 · ฝั่ง GPU เป็น Python 3.11 (transformers · peft · vLLM) · โค้ดเว็บอยู่ที่ web/src/ · ห้ามแก้ไฟล์ใน /workspace/ref และใน /workspace/plans/roadcount-32a · ห้ามใส่ key/token จริงในไฟล์ใด · ทุกบรรทัดของล็อกมีช่อง tag = hw-32b-xp4xcb
คุณรับผิดชอบบล็อก B03 (1 ใน 13 บล็อก): รับชุดงาน G1 G2 G3 G6 + API ส่งชุด
รายละเอียดงาน: เริ่มจาก admission.ts และ route ของแทร็ก A แล้วปรับตาม DESIGN.md แทร็ก B หัวข้อ 6.1 6.4 (ตัวแปร limit ที่ BUG_MODE เปลี่ยนใช้เฉพาะตอนตัดสินรับ · สูตร Retry-After ใช้ 200 เสมอ)
ไฟล์ผลที่ต้องเขียน: /workspace/plans/invoiceflow-32b/app/web/src/lib/admission.ts (โฟลเดอร์ทำงานร่วมของทีม = /workspace/plans/invoiceflow-32b/app)
เกณฑ์เสร็จ (ต้องตรวจได้): cd web && npx vitest run src/lib/admission.test.ts ผ่าน: ขนาดชุด 0/30/31 · 5 MB พอดีและเกิน · magic bytes · ด่วน 5/6 · P+n 199/200/201 กับ Retry-After=60 · BUG-3 ตาม BUGS-SECRET.md · route POST /api/batches
ไฟล์ของบล็อกก่อนหน้าที่ต้องอ่านก่อนเริ่ม (อ่านเองจากไฟล์ ไม่ต้องให้ใครส่งเนื้อหามา):
- /workspace/plans/invoiceflow-32b/app/docker-compose.yml (ผลของ B01: โครงโปรเจกต์จากแกนกลางของแทร็ก A + schema ของใบแจ้งหนี้)
ห้ามแก้หรือลบไฟล์ของบล็อกอื่น · บล็อกนี้เขียนได้เฉพาะ web/src/lib/admission.ts และไฟล์อื่นที่รายละเอียดงานหรือเกณฑ์เสร็จของบล็อกนี้ระบุ (เช่นไฟล์ test route หรือสคริปต์ของบล็อกนี้) · ห้ามแก้ web/package.json และ lockfile (ถ้าต้องการ dependency เพิ่ม ให้ใส่บรรทัด BOARD: ขอ dependency ... ในคำตอบ ให้บล็อกรวม B13 เพิ่ม) · Python ของ ai/ ใส่ใน requirements.txt ของโฟลเดอร์ตัวเอง
ห้ามทำงานนอกโฟลเดอร์ app/ ของแผนนี้
เมื่อเสร็จ ตอบสั้น ๆ 1–2 บรรทัดว่าเขียนไฟล์อะไร (path) และผ่านเกณฑ์เสร็จหรือไม่
```
</details>

<details><summary>B04 · Outbox + Dispatcher G4 G5 ด้วย chat completions · review</summary>

```text
เป้าหมายรวมของโปรเจกต์: สร้างระบบ InvoiceFlow (โจทย์ 3 · แทร็ก B · เลขผู้สอบ 32 · STUDENT_TAG=hw-32b-xp4xcb · SEED=3764752060 · nonce xp4xcbpv3r5m) ให้ครบตามเอกสารระยะ A ที่ /workspace/ref/b/ (USER-STORIES.md · REQUIREMENTS.md · DESIGN.md · TEST-DATA.md · BUGS-SECRET.md) ซึ่งเป็นแหล่งอ้างอิงหลัก · โจทย์กลาง /workspace/ref/hw/README.md และโจทย์ข้อ /workspace/ref/hw/problems/03_invoiceflow.md ชนะทุกอย่างถ้าขัดกัน · โค้ดส่วนกลาง (ล็อกอิน · Outbox · Dispatcher G1–G12 · NGINX · รายงาน · /telemetry) ให้เริ่มจากระบบแทร็ก A ที่ทำเสร็จแล้วใน /workspace/plans/roadcount-32a/app/ (อ่านอย่างเดียว · คัดลอกมาแล้วปรับให้ตรง DESIGN ของแทร็ก B) · บทเรียนอ้างอิง (ดูแนวคิด) /workspace/ref/week03/02_VastAi_Application/ (lab2_vlm · lab3_qlora · lab7_llm_serving_lb) · stack: Next.js 15 App Router + TypeScript + Node 20 + PostgreSQL 16 + docker compose (พอร์ตเว็บ 3430) · NGINX · mock-ai เป็น Node 20 · ฝั่ง GPU เป็น Python 3.11 (transformers · peft · vLLM) · โค้ดเว็บอยู่ที่ web/src/ · ห้ามแก้ไฟล์ใน /workspace/ref และใน /workspace/plans/roadcount-32a · ห้ามใส่ key/token จริงในไฟล์ใด · ทุกบรรทัดของล็อกมีช่อง tag = hw-32b-xp4xcb
คุณรับผิดชอบบล็อก B04 (1 ใน 13 บล็อก): Outbox + Dispatcher G4 G5 ด้วย chat completions
รายละเอียดงาน: เริ่มจาก dispatcher.ts ของแทร็ก A แล้วเปลี่ยน API contract เป็น OpenAI-compatible ตาม DESIGN.md แทร็ก B หัวข้อ 5 และ 6.2 6.3 · system prompt อ่านจากไฟล์ ai/prompt/system.txt (ถ้ายังไม่มี ใช้ร่างใน DESIGN.md หัวข้อ 5.1) · DISPATCH_CONCURRENCY ค่าเริ่มต้น 8 · API ทดสอบ /api/test/reset และ /api/test/dispatcher
ไฟล์ผลที่ต้องเขียน: /workspace/plans/invoiceflow-32b/app/web/src/lib/dispatcher.ts (โฟลเดอร์ทำงานร่วมของทีม = /workspace/plans/invoiceflow-32b/app)
เกณฑ์เสร็จ (ต้องตรวจได้): cd web && npx vitest run src/lib/dispatcher.test.ts ผ่าน: ลำดับ 4:1 ตามตัวอย่าง V9 · ลองซ้ำรวม 3 ครั้งส่ง X-Attempt 1-3 · fail2 ได้ผลครั้งที่ 3 · poison เป็น ERROR attempts=3 · JSON แปลงไม่ได้เป็น ERROR · body ไป POST /v1/chat/completions ตรง DESIGN.md หัวข้อ 5 (logprobs · temperature 0 · max_tokens 256 · ภาพย่อด้านยาว 1280 JPEG q90)
ไฟล์ของบล็อกก่อนหน้าที่ต้องอ่านก่อนเริ่ม (อ่านเองจากไฟล์ ไม่ต้องให้ใครส่งเนื้อหามา):
- /workspace/plans/invoiceflow-32b/app/docker-compose.yml (ผลของ B01: โครงโปรเจกต์จากแกนกลางของแทร็ก A + schema ของใบแจ้งหนี้)
- /workspace/plans/invoiceflow-32b/app/web/src/lib/rules.ts (ผลของ B02: แปลงคำตอบ DC-1 + กติกา R1–R4 + G7 + BUG_MODE)
ห้ามแก้หรือลบไฟล์ของบล็อกอื่น · บล็อกนี้เขียนได้เฉพาะ web/src/lib/dispatcher.ts และไฟล์อื่นที่รายละเอียดงานหรือเกณฑ์เสร็จของบล็อกนี้ระบุ (เช่นไฟล์ test route หรือสคริปต์ของบล็อกนี้) · ห้ามแก้ web/package.json และ lockfile (ถ้าต้องการ dependency เพิ่ม ให้ใส่บรรทัด BOARD: ขอ dependency ... ในคำตอบ ให้บล็อกรวม B13 เพิ่ม) · Python ของ ai/ ใส่ใน requirements.txt ของโฟลเดอร์ตัวเอง
ห้ามทำงานนอกโฟลเดอร์ app/ ของแผนนี้
เมื่อเสร็จ ตอบสั้น ๆ 1–2 บรรทัดว่าเขียนไฟล์อะไร (path) และผ่านเกณฑ์เสร็จหรือไม่

เกณฑ์ที่ผู้ตรวจใช้ (criteria):
cd web && npx vitest run src/lib/dispatcher.test.ts ผ่าน: ลำดับ 4:1 ตามตัวอย่าง V9 · ลองซ้ำรวม 3 ครั้งส่ง X-Attempt 1-3 · fail2 ได้ผลครั้งที่ 3 · poison เป็น ERROR attempts=3 · JSON แปลงไม่ได้เป็น ERROR · body ไป POST /v1/chat/completions ตรง DESIGN.md หัวข้อ 5 (logprobs · temperature 0 · max_tokens 256 · ภาพย่อด้านยาว 1280 JPEG q90) · ไฟล์ /workspace/plans/invoiceflow-32b/app/web/src/lib/dispatcher.ts มีอยู่จริงและตรงโจทย์ (เปิดไฟล์ตรวจเอง)
```
</details>

<details><summary>B05 · mock-ai แบบ OpenAI-compatible + NGINX โหมดจำลอง · cyolo</summary>

```text
เป้าหมายรวมของโปรเจกต์: สร้างระบบ InvoiceFlow (โจทย์ 3 · แทร็ก B · เลขผู้สอบ 32 · STUDENT_TAG=hw-32b-xp4xcb · SEED=3764752060 · nonce xp4xcbpv3r5m) ให้ครบตามเอกสารระยะ A ที่ /workspace/ref/b/ (USER-STORIES.md · REQUIREMENTS.md · DESIGN.md · TEST-DATA.md · BUGS-SECRET.md) ซึ่งเป็นแหล่งอ้างอิงหลัก · โจทย์กลาง /workspace/ref/hw/README.md และโจทย์ข้อ /workspace/ref/hw/problems/03_invoiceflow.md ชนะทุกอย่างถ้าขัดกัน · โค้ดส่วนกลาง (ล็อกอิน · Outbox · Dispatcher G1–G12 · NGINX · รายงาน · /telemetry) ให้เริ่มจากระบบแทร็ก A ที่ทำเสร็จแล้วใน /workspace/plans/roadcount-32a/app/ (อ่านอย่างเดียว · คัดลอกมาแล้วปรับให้ตรง DESIGN ของแทร็ก B) · บทเรียนอ้างอิง (ดูแนวคิด) /workspace/ref/week03/02_VastAi_Application/ (lab2_vlm · lab3_qlora · lab7_llm_serving_lb) · stack: Next.js 15 App Router + TypeScript + Node 20 + PostgreSQL 16 + docker compose (พอร์ตเว็บ 3430) · NGINX · mock-ai เป็น Node 20 · ฝั่ง GPU เป็น Python 3.11 (transformers · peft · vLLM) · โค้ดเว็บอยู่ที่ web/src/ · ห้ามแก้ไฟล์ใน /workspace/ref และใน /workspace/plans/roadcount-32a · ห้ามใส่ key/token จริงในไฟล์ใด · ทุกบรรทัดของล็อกมีช่อง tag = hw-32b-xp4xcb
คุณรับผิดชอบบล็อก B05 (1 ใน 13 บล็อก): mock-ai แบบ OpenAI-compatible + NGINX โหมดจำลอง
รายละเอียดงาน: ตาม DESIGN.md แทร็ก B หัวข้อ 11.3 และหัวข้อ 5 (ไม่มี state · หน่วง MOCK_DELAY_MS) · NGINX ตาม DESIGN.md หัวข้อ 9.2 แต่ upstream เป็น mock-ai-0:8001 mock-ai-1:8002 · proxy_buffering off · log_format hw เดียวกับแทร็ก A
ไฟล์ผลที่ต้องเขียน: /workspace/plans/invoiceflow-32b/app/mock-ai/server.js (โฟลเดอร์ทำงานร่วมของทีม = /workspace/plans/invoiceflow-32b/app)
เกณฑ์เสร็จ (ต้องตรวจได้): mock ตอบ /v1/chat/completions จาก X-Item-Name: n10000_v700_g10700_m0 ได้ยอด "$ 107,00" · m2 ทำให้ invoice_no และ invoice_date เป็น null · g0 ทำให้ gross เป็น null · logprobs ของ token ใน gross รวมเป็น ln(0.905) · poison 500 เสมอ · fail2 500 เมื่อ X-Attempt<=2 · nginx/nginx.conf ผ่าน nginx -t
ไฟล์ของบล็อกก่อนหน้าที่ต้องอ่านก่อนเริ่ม (อ่านเองจากไฟล์ ไม่ต้องให้ใครส่งเนื้อหามา):
- /workspace/plans/invoiceflow-32b/app/docker-compose.yml (ผลของ B01: โครงโปรเจกต์จากแกนกลางของแทร็ก A + schema ของใบแจ้งหนี้)
ห้ามแก้หรือลบไฟล์ของบล็อกอื่น · บล็อกนี้เขียนได้เฉพาะ mock-ai/server.js และไฟล์อื่นที่รายละเอียดงานหรือเกณฑ์เสร็จของบล็อกนี้ระบุ (เช่นไฟล์ test route หรือสคริปต์ของบล็อกนี้) · ห้ามแก้ web/package.json และ lockfile (ถ้าต้องการ dependency เพิ่ม ให้ใส่บรรทัด BOARD: ขอ dependency ... ในคำตอบ ให้บล็อกรวม B13 เพิ่ม) · Python ของ ai/ ใส่ใน requirements.txt ของโฟลเดอร์ตัวเอง
ห้ามทำงานนอกโฟลเดอร์ app/ ของแผนนี้
เมื่อเสร็จ ตอบสั้น ๆ 1–2 บรรทัดว่าเขียนไฟล์อะไร (path) และผ่านเกณฑ์เสร็จหรือไม่
```
</details>

<details><summary>B06 · หน้าเว็บ + ล็อกอิน + สิทธิ์ + แก้ผล ของใบแจ้งหนี้ · yolo</summary>

```text
เป้าหมายรวมของโปรเจกต์: สร้างระบบ InvoiceFlow (โจทย์ 3 · แทร็ก B · เลขผู้สอบ 32 · STUDENT_TAG=hw-32b-xp4xcb · SEED=3764752060 · nonce xp4xcbpv3r5m) ให้ครบตามเอกสารระยะ A ที่ /workspace/ref/b/ (USER-STORIES.md · REQUIREMENTS.md · DESIGN.md · TEST-DATA.md · BUGS-SECRET.md) ซึ่งเป็นแหล่งอ้างอิงหลัก · โจทย์กลาง /workspace/ref/hw/README.md และโจทย์ข้อ /workspace/ref/hw/problems/03_invoiceflow.md ชนะทุกอย่างถ้าขัดกัน · โค้ดส่วนกลาง (ล็อกอิน · Outbox · Dispatcher G1–G12 · NGINX · รายงาน · /telemetry) ให้เริ่มจากระบบแทร็ก A ที่ทำเสร็จแล้วใน /workspace/plans/roadcount-32a/app/ (อ่านอย่างเดียว · คัดลอกมาแล้วปรับให้ตรง DESIGN ของแทร็ก B) · บทเรียนอ้างอิง (ดูแนวคิด) /workspace/ref/week03/02_VastAi_Application/ (lab2_vlm · lab3_qlora · lab7_llm_serving_lb) · stack: Next.js 15 App Router + TypeScript + Node 20 + PostgreSQL 16 + docker compose (พอร์ตเว็บ 3430) · NGINX · mock-ai เป็น Node 20 · ฝั่ง GPU เป็น Python 3.11 (transformers · peft · vLLM) · โค้ดเว็บอยู่ที่ web/src/ · ห้ามแก้ไฟล์ใน /workspace/ref และใน /workspace/plans/roadcount-32a · ห้ามใส่ key/token จริงในไฟล์ใด · ทุกบรรทัดของล็อกมีช่อง tag = hw-32b-xp4xcb
คุณรับผิดชอบบล็อก B06 (1 ใน 13 บล็อก): หน้าเว็บ + ล็อกอิน + สิทธิ์ + แก้ผล ของใบแจ้งหนี้
รายละเอียดงาน: เริ่มจากหน้าของแทร็ก A แล้วปรับข้อความ บทบาท แผนก และช่องข้อมูลตาม USER-STORIES.md และ DESIGN.md แทร็ก B หัวข้อ 8 และ 11 · data-testid ตรงทุกตัวอักษร
ไฟล์ผลที่ต้องเขียน: /workspace/plans/invoiceflow-32b/app/web/src/app/results/page.tsx (โฟลเดอร์ทำงานร่วมของทีม = /workspace/plans/invoiceflow-32b/app)
เกณฑ์เสร็จ (ต้องตรวจได้): ทุกหน้าและทุก data-testid ใน DESIGN.md แทร็ก B หัวข้อ 11.4 มีครบ (ยกเว้น report และ telemetry) · หน้าผลแสดงค่าที่อ่านได้ทุกช่องและเหตุผลของสถานะ · เปิดภาพต้นฉบับได้ · npx tsc --noEmit ผ่าน
ไฟล์ของบล็อกก่อนหน้าที่ต้องอ่านก่อนเริ่ม (อ่านเองจากไฟล์ ไม่ต้องให้ใครส่งเนื้อหามา):
- /workspace/plans/invoiceflow-32b/app/docker-compose.yml (ผลของ B01: โครงโปรเจกต์จากแกนกลางของแทร็ก A + schema ของใบแจ้งหนี้)
- /workspace/plans/invoiceflow-32b/app/web/src/lib/admission.ts (ผลของ B03: รับชุดงาน G1 G2 G3 G6 + API ส่งชุด)
ห้ามแก้หรือลบไฟล์ของบล็อกอื่น · บล็อกนี้เขียนได้เฉพาะ web/src/app/results/page.tsx และไฟล์อื่นที่รายละเอียดงานหรือเกณฑ์เสร็จของบล็อกนี้ระบุ (เช่นไฟล์ test route หรือสคริปต์ของบล็อกนี้) · ห้ามแก้ web/package.json และ lockfile (ถ้าต้องการ dependency เพิ่ม ให้ใส่บรรทัด BOARD: ขอ dependency ... ในคำตอบ ให้บล็อกรวม B13 เพิ่ม) · Python ของ ai/ ใส่ใน requirements.txt ของโฟลเดอร์ตัวเอง
ห้ามทำงานนอกโฟลเดอร์ app/ ของแผนนี้
เมื่อเสร็จ ตอบสั้น ๆ 1–2 บรรทัดว่าเขียนไฟล์อะไร (path) และผ่านเกณฑ์เสร็จหรือไม่
```
</details>

<details><summary>B07 · รายงานรายวัน CSV + /telemetry · yolo</summary>

```text
เป้าหมายรวมของโปรเจกต์: สร้างระบบ InvoiceFlow (โจทย์ 3 · แทร็ก B · เลขผู้สอบ 32 · STUDENT_TAG=hw-32b-xp4xcb · SEED=3764752060 · nonce xp4xcbpv3r5m) ให้ครบตามเอกสารระยะ A ที่ /workspace/ref/b/ (USER-STORIES.md · REQUIREMENTS.md · DESIGN.md · TEST-DATA.md · BUGS-SECRET.md) ซึ่งเป็นแหล่งอ้างอิงหลัก · โจทย์กลาง /workspace/ref/hw/README.md และโจทย์ข้อ /workspace/ref/hw/problems/03_invoiceflow.md ชนะทุกอย่างถ้าขัดกัน · โค้ดส่วนกลาง (ล็อกอิน · Outbox · Dispatcher G1–G12 · NGINX · รายงาน · /telemetry) ให้เริ่มจากระบบแทร็ก A ที่ทำเสร็จแล้วใน /workspace/plans/roadcount-32a/app/ (อ่านอย่างเดียว · คัดลอกมาแล้วปรับให้ตรง DESIGN ของแทร็ก B) · บทเรียนอ้างอิง (ดูแนวคิด) /workspace/ref/week03/02_VastAi_Application/ (lab2_vlm · lab3_qlora · lab7_llm_serving_lb) · stack: Next.js 15 App Router + TypeScript + Node 20 + PostgreSQL 16 + docker compose (พอร์ตเว็บ 3430) · NGINX · mock-ai เป็น Node 20 · ฝั่ง GPU เป็น Python 3.11 (transformers · peft · vLLM) · โค้ดเว็บอยู่ที่ web/src/ · ห้ามแก้ไฟล์ใน /workspace/ref และใน /workspace/plans/roadcount-32a · ห้ามใส่ key/token จริงในไฟล์ใด · ทุกบรรทัดของล็อกมีช่อง tag = hw-32b-xp4xcb
คุณรับผิดชอบบล็อก B07 (1 ใน 13 บล็อก): รายงานรายวัน CSV + /telemetry
รายละเอียดงาน: เริ่มจาก report.ts และหน้า /report /telemetry ของแทร็ก A · เปลี่ยนเกณฑ์เป็น 80.0 และ unit เป็นแผนก ตาม DESIGN.md แทร็ก B
ไฟล์ผลที่ต้องเขียน: /workspace/plans/invoiceflow-32b/app/web/src/lib/report.ts (โฟลเดอร์ทำงานร่วมของทีม = /workspace/plans/invoiceflow-32b/app)
เกณฑ์เสร็จ (ต้องตรวจได้): cd web && npx vitest run src/lib/report.test.ts ผ่าน: สีแดงเมื่อ < 80.0 ที่ 79.9/80.0/80.1 · NA เมื่อตัวหาร 0 · CSV คอลัมน์ date,unit,total,ok,warn,alert,invalid,error,ok_rate · /telemetry จับกลุ่ม GPU จากพอร์ต 8001/8002
ไฟล์ของบล็อกก่อนหน้าที่ต้องอ่านก่อนเริ่ม (อ่านเองจากไฟล์ ไม่ต้องให้ใครส่งเนื้อหามา):
- /workspace/plans/invoiceflow-32b/app/docker-compose.yml (ผลของ B01: โครงโปรเจกต์จากแกนกลางของแทร็ก A + schema ของใบแจ้งหนี้)
ห้ามแก้หรือลบไฟล์ของบล็อกอื่น · บล็อกนี้เขียนได้เฉพาะ web/src/lib/report.ts และไฟล์อื่นที่รายละเอียดงานหรือเกณฑ์เสร็จของบล็อกนี้ระบุ (เช่นไฟล์ test route หรือสคริปต์ของบล็อกนี้) · ห้ามแก้ web/package.json และ lockfile (ถ้าต้องการ dependency เพิ่ม ให้ใส่บรรทัด BOARD: ขอ dependency ... ในคำตอบ ให้บล็อกรวม B13 เพิ่ม) · Python ของ ai/ ใส่ใน requirements.txt ของโฟลเดอร์ตัวเอง
ห้ามทำงานนอกโฟลเดอร์ app/ ของแผนนี้
เมื่อเสร็จ ตอบสั้น ๆ 1–2 บรรทัดว่าเขียนไฟล์อะไร (path) และผ่านเกณฑ์เสร็จหรือไม่
```
</details>

<details><summary>B08 · system prompt ที่ใช้ทั้ง Baseline เทรน และ Serving · best_of</summary>

```text
เป้าหมายรวมของโปรเจกต์: สร้างระบบ InvoiceFlow (โจทย์ 3 · แทร็ก B · เลขผู้สอบ 32 · STUDENT_TAG=hw-32b-xp4xcb · SEED=3764752060 · nonce xp4xcbpv3r5m) ให้ครบตามเอกสารระยะ A ที่ /workspace/ref/b/ (USER-STORIES.md · REQUIREMENTS.md · DESIGN.md · TEST-DATA.md · BUGS-SECRET.md) ซึ่งเป็นแหล่งอ้างอิงหลัก · โจทย์กลาง /workspace/ref/hw/README.md และโจทย์ข้อ /workspace/ref/hw/problems/03_invoiceflow.md ชนะทุกอย่างถ้าขัดกัน · โค้ดส่วนกลาง (ล็อกอิน · Outbox · Dispatcher G1–G12 · NGINX · รายงาน · /telemetry) ให้เริ่มจากระบบแทร็ก A ที่ทำเสร็จแล้วใน /workspace/plans/roadcount-32a/app/ (อ่านอย่างเดียว · คัดลอกมาแล้วปรับให้ตรง DESIGN ของแทร็ก B) · บทเรียนอ้างอิง (ดูแนวคิด) /workspace/ref/week03/02_VastAi_Application/ (lab2_vlm · lab3_qlora · lab7_llm_serving_lb) · stack: Next.js 15 App Router + TypeScript + Node 20 + PostgreSQL 16 + docker compose (พอร์ตเว็บ 3430) · NGINX · mock-ai เป็น Node 20 · ฝั่ง GPU เป็น Python 3.11 (transformers · peft · vLLM) · โค้ดเว็บอยู่ที่ web/src/ · ห้ามแก้ไฟล์ใน /workspace/ref และใน /workspace/plans/roadcount-32a · ห้ามใส่ key/token จริงในไฟล์ใด · ทุกบรรทัดของล็อกมีช่อง tag = hw-32b-xp4xcb
คุณรับผิดชอบบล็อก B08 (1 ใน 13 บล็อก): system prompt ที่ใช้ทั้ง Baseline เทรน และ Serving
รายละเอียดงาน: ตอบเนื้อหาไฟล์ทั้งไฟล์ในคำตอบ · อ้างโจทย์ข้อหัวข้อ 4 และร่างใน DESIGN.md แทร็ก B หัวข้อ 5.1 · ห้ามดูหรือปรับตาม split test
ผลของบล็อกนี้คือเนื้อหาของไฟล์ /workspace/plans/invoiceflow-32b/app/ai/prompt/system.txt — ตอบเป็นเนื้อหาไฟล์ฉบับเต็มในคำตอบ ไม่ต้องเขียนไฟล์เอง (ระบบบันทึกคำตอบที่ชนะลงไฟล์นี้ให้)
เกณฑ์เสร็จ (ต้องตรวจได้): prompt ภาษาอังกฤษสั่งให้ตอบ JSON 1 ก้อน 7 ช่องเรียง invoice_no invoice_date seller client net vat gross · ช่องที่อ่านไม่ได้เป็น null · ยอดเงินคัดลอกตามที่พิมพ์ในใบ · ไม่มีข้อความอื่นนอก JSON · ไม่ขอให้โมเดลบอกความมั่นใจ · สั้นพอสำหรับ max_tokens 256
ห้ามแก้หรือลบไฟล์ใด ๆ ใน app/
ตอบเนื้อหาไฟล์ฉบับเต็มเท่านั้น

เกณฑ์ที่ผู้ตรวจใช้ (criteria):
prompt ภาษาอังกฤษสั่งให้ตอบ JSON 1 ก้อน 7 ช่องเรียง invoice_no invoice_date seller client net vat gross · ช่องที่อ่านไม่ได้เป็น null · ยอดเงินคัดลอกตามที่พิมพ์ในใบ · ไม่มีข้อความอื่นนอก JSON · ไม่ขอให้โมเดลบอกความมั่นใจ · สั้นพอสำหรับ max_tokens 256
```
</details>

<details><summary>B09 · เตรียมข้อมูล + สคริปต์เทรน LoRA Qwen3-VL-2B · yolo</summary>

```text
เป้าหมายรวมของโปรเจกต์: สร้างระบบ InvoiceFlow (โจทย์ 3 · แทร็ก B · เลขผู้สอบ 32 · STUDENT_TAG=hw-32b-xp4xcb · SEED=3764752060 · nonce xp4xcbpv3r5m) ให้ครบตามเอกสารระยะ A ที่ /workspace/ref/b/ (USER-STORIES.md · REQUIREMENTS.md · DESIGN.md · TEST-DATA.md · BUGS-SECRET.md) ซึ่งเป็นแหล่งอ้างอิงหลัก · โจทย์กลาง /workspace/ref/hw/README.md และโจทย์ข้อ /workspace/ref/hw/problems/03_invoiceflow.md ชนะทุกอย่างถ้าขัดกัน · โค้ดส่วนกลาง (ล็อกอิน · Outbox · Dispatcher G1–G12 · NGINX · รายงาน · /telemetry) ให้เริ่มจากระบบแทร็ก A ที่ทำเสร็จแล้วใน /workspace/plans/roadcount-32a/app/ (อ่านอย่างเดียว · คัดลอกมาแล้วปรับให้ตรง DESIGN ของแทร็ก B) · บทเรียนอ้างอิง (ดูแนวคิด) /workspace/ref/week03/02_VastAi_Application/ (lab2_vlm · lab3_qlora · lab7_llm_serving_lb) · stack: Next.js 15 App Router + TypeScript + Node 20 + PostgreSQL 16 + docker compose (พอร์ตเว็บ 3430) · NGINX · mock-ai เป็น Node 20 · ฝั่ง GPU เป็น Python 3.11 (transformers · peft · vLLM) · โค้ดเว็บอยู่ที่ web/src/ · ห้ามแก้ไฟล์ใน /workspace/ref และใน /workspace/plans/roadcount-32a · ห้ามใส่ key/token จริงในไฟล์ใด · ทุกบรรทัดของล็อกมีช่อง tag = hw-32b-xp4xcb
คุณรับผิดชอบบล็อก B09 (1 ใน 13 บล็อก): เตรียมข้อมูล + สคริปต์เทรน LoRA Qwen3-VL-2B
รายละเอียดงาน: prepare_data.py: katanaml-org/invoices-donut-data-v1 ใช้เฉพาะ train 425 และ validation 50 (ห้าม test) · เป้าหมายคือ JSON 7 ช่องจาก ground_truth ตามรูปแบบใน prompt จาก {{file:B08}} · ย่อภาพด้วย image_size เดียวกับ Dispatcher · train.py: LoRA ด้วย peft · seed=SEED · bf16 บน L4 · หยุดเองก่อน 55 นาที · ใช้ GPU 1 ใบหรือ DDP 2 ใบตาม flag · บันทึก adapter + adapter.tar.gz · val ทุก epoch · ดูแนวคิดจาก lab3_qlora
ไฟล์ผลที่ต้องเขียน: /workspace/plans/invoiceflow-32b/app/ai/train/train.py (โฟลเดอร์ทำงานร่วมของทีม = /workspace/plans/invoiceflow-32b/app)
เกณฑ์เสร็จ (ต้องตรวจได้): python ai/train/prepare_data.py --limit 4 รันจบ · python ai/train/train.py --smoke --dry-run ตรวจ config และ dataset ได้โดยไม่ต้องมี GPU · เขียน split.json train-config.json (seed lora_rank epoch batch_size learning_rate image_size) train-log.csv (ts_utc ทุก step) val-log.csv curves.png model-card.json ตามรูปแบบใน README หัวข้อรูปแบบของไฟล์ผล
ไฟล์ของบล็อกก่อนหน้าที่ต้องอ่านก่อนเริ่ม (อ่านเองจากไฟล์ ไม่ต้องให้ใครส่งเนื้อหามา):
- {{file:B08}} (ผลของ B08: system prompt ที่ใช้ทั้ง Baseline เทรน และ Serving)
ห้ามแก้หรือลบไฟล์ของบล็อกอื่น · บล็อกนี้เขียนได้เฉพาะ ai/train/train.py และไฟล์อื่นที่รายละเอียดงานหรือเกณฑ์เสร็จของบล็อกนี้ระบุ (เช่นไฟล์ test route หรือสคริปต์ของบล็อกนี้) · ห้ามแก้ web/package.json และ lockfile (ถ้าต้องการ dependency เพิ่ม ให้ใส่บรรทัด BOARD: ขอ dependency ... ในคำตอบ ให้บล็อกรวม B13 เพิ่ม) · Python ของ ai/ ใส่ใน requirements.txt ของโฟลเดอร์ตัวเอง
ห้ามทำงานนอกโฟลเดอร์ app/ ของแผนนี้
เมื่อเสร็จ ตอบสั้น ๆ 1–2 บรรทัดว่าเขียนไฟล์อะไร (path) และผ่านเกณฑ์เสร็จหรือไม่
```
</details>

<details><summary>B10 · Serving vLLM 2 replica + NGINX ฝั่ง GPU · yolo</summary>

```text
เป้าหมายรวมของโปรเจกต์: สร้างระบบ InvoiceFlow (โจทย์ 3 · แทร็ก B · เลขผู้สอบ 32 · STUDENT_TAG=hw-32b-xp4xcb · SEED=3764752060 · nonce xp4xcbpv3r5m) ให้ครบตามเอกสารระยะ A ที่ /workspace/ref/b/ (USER-STORIES.md · REQUIREMENTS.md · DESIGN.md · TEST-DATA.md · BUGS-SECRET.md) ซึ่งเป็นแหล่งอ้างอิงหลัก · โจทย์กลาง /workspace/ref/hw/README.md และโจทย์ข้อ /workspace/ref/hw/problems/03_invoiceflow.md ชนะทุกอย่างถ้าขัดกัน · โค้ดส่วนกลาง (ล็อกอิน · Outbox · Dispatcher G1–G12 · NGINX · รายงาน · /telemetry) ให้เริ่มจากระบบแทร็ก A ที่ทำเสร็จแล้วใน /workspace/plans/roadcount-32a/app/ (อ่านอย่างเดียว · คัดลอกมาแล้วปรับให้ตรง DESIGN ของแทร็ก B) · บทเรียนอ้างอิง (ดูแนวคิด) /workspace/ref/week03/02_VastAi_Application/ (lab2_vlm · lab3_qlora · lab7_llm_serving_lb) · stack: Next.js 15 App Router + TypeScript + Node 20 + PostgreSQL 16 + docker compose (พอร์ตเว็บ 3430) · NGINX · mock-ai เป็น Node 20 · ฝั่ง GPU เป็น Python 3.11 (transformers · peft · vLLM) · โค้ดเว็บอยู่ที่ web/src/ · ห้ามแก้ไฟล์ใน /workspace/ref และใน /workspace/plans/roadcount-32a · ห้ามใส่ key/token จริงในไฟล์ใด · ทุกบรรทัดของล็อกมีช่อง tag = hw-32b-xp4xcb
คุณรับผิดชอบบล็อก B10 (1 ใน 13 บล็อก): Serving vLLM 2 replica + NGINX ฝั่ง GPU
รายละเอียดงาน: ตาม README หัวข้อ 2 แทร็ก และ DESIGN.md แทร็ก B หัวข้อ 9.1 9.2 · --max-num-seqs 256 --gpu-memory-utilization 0.90 · API key อยู่ใน include ที่ไม่ commit · ดูแนวคิดจาก lab7_llm_serving_lb
ไฟล์ผลที่ต้องเขียน: /workspace/plans/invoiceflow-32b/app/ai/serve/start.sh (โฟลเดอร์ทำงานร่วมของทีม = /workspace/plans/invoiceflow-32b/app)
เกณฑ์เสร็จ (ต้องตรวจได้): start.sh เปิด vLLM 2 ตัว GPU 0 พอร์ต 8001 และ GPU 1 พอร์ต 8002 ด้วย --enable-lora --lora-modules invoiceflow-lora=<adapter> · baseline เรียกด้วยชื่อโมเดลตั้งต้น · ai/serve/nginx/nginx.conf nginx_c1.conf nginx_c2.conf ผ่าน nginx -t และใช้ log_format เดียวกับ B05 · healthcheck รอจนพร้อม
ไฟล์ของบล็อกก่อนหน้าที่ต้องอ่านก่อนเริ่ม (อ่านเองจากไฟล์ ไม่ต้องให้ใครส่งเนื้อหามา):
- /workspace/plans/invoiceflow-32b/app/mock-ai/server.js (ผลของ B05: mock-ai แบบ OpenAI-compatible + NGINX โหมดจำลอง)
ห้ามแก้หรือลบไฟล์ของบล็อกอื่น · บล็อกนี้เขียนได้เฉพาะ ai/serve/start.sh และไฟล์อื่นที่รายละเอียดงานหรือเกณฑ์เสร็จของบล็อกนี้ระบุ (เช่นไฟล์ test route หรือสคริปต์ของบล็อกนี้) · ห้ามแก้ web/package.json และ lockfile (ถ้าต้องการ dependency เพิ่ม ให้ใส่บรรทัด BOARD: ขอ dependency ... ในคำตอบ ให้บล็อกรวม B13 เพิ่ม) · Python ของ ai/ ใส่ใน requirements.txt ของโฟลเดอร์ตัวเอง
ห้ามทำงานนอกโฟลเดอร์ app/ ของแผนนี้
เมื่อเสร็จ ตอบสั้น ๆ 1–2 บรรทัดว่าเขียนไฟล์อะไร (path) และผ่านเกณฑ์เสร็จหรือไม่
```
</details>

<details><summary>B11 · วัดคุณภาพบนชุดวัดผลลับ + validation · yolo</summary>

```text
เป้าหมายรวมของโปรเจกต์: สร้างระบบ InvoiceFlow (โจทย์ 3 · แทร็ก B · เลขผู้สอบ 32 · STUDENT_TAG=hw-32b-xp4xcb · SEED=3764752060 · nonce xp4xcbpv3r5m) ให้ครบตามเอกสารระยะ A ที่ /workspace/ref/b/ (USER-STORIES.md · REQUIREMENTS.md · DESIGN.md · TEST-DATA.md · BUGS-SECRET.md) ซึ่งเป็นแหล่งอ้างอิงหลัก · โจทย์กลาง /workspace/ref/hw/README.md และโจทย์ข้อ /workspace/ref/hw/problems/03_invoiceflow.md ชนะทุกอย่างถ้าขัดกัน · โค้ดส่วนกลาง (ล็อกอิน · Outbox · Dispatcher G1–G12 · NGINX · รายงาน · /telemetry) ให้เริ่มจากระบบแทร็ก A ที่ทำเสร็จแล้วใน /workspace/plans/roadcount-32a/app/ (อ่านอย่างเดียว · คัดลอกมาแล้วปรับให้ตรง DESIGN ของแทร็ก B) · บทเรียนอ้างอิง (ดูแนวคิด) /workspace/ref/week03/02_VastAi_Application/ (lab2_vlm · lab3_qlora · lab7_llm_serving_lb) · stack: Next.js 15 App Router + TypeScript + Node 20 + PostgreSQL 16 + docker compose (พอร์ตเว็บ 3430) · NGINX · mock-ai เป็น Node 20 · ฝั่ง GPU เป็น Python 3.11 (transformers · peft · vLLM) · โค้ดเว็บอยู่ที่ web/src/ · ห้ามแก้ไฟล์ใน /workspace/ref และใน /workspace/plans/roadcount-32a · ห้ามใส่ key/token จริงในไฟล์ใด · ทุกบรรทัดของล็อกมีช่อง tag = hw-32b-xp4xcb
คุณรับผิดชอบบล็อก B11 (1 ใน 13 บล็อก): วัดคุณภาพบนชุดวัดผลลับ + validation
รายละเอียดงาน: ตาม README หัวข้อ การวัดคุณภาพบนชุดวัดผลลับ · schema ของ predictions.jsonl · ค่าที่ได้จาก nonce · ห้ามส่งภาพชุดวัดผลลับออกนอกเครื่องที่เช่า · ใช้ prompt image_size temperature 0 max_tokens 256 ชุดเดียวกับ Dispatcher · เขียนลง ~/hw/results/quality และ val_predictions.jsonl ลง ~/hw/results/train
ไฟล์ผลที่ต้องเขียน: /workspace/plans/invoiceflow-32b/app/ai/eval/eval_quality.py (โฟลเดอร์ทำงานร่วมของทีม = /workspace/plans/invoiceflow-32b/app)
เกณฑ์เสร็จ (ต้องตรวจได้): eval_quality.py ส่งทุกใบตาม ORDER ผ่าน NGINX ทั้ง baseline และ trained เขียน predictions.jsonl ตาม schema แทร็ก B (raw.text logprobs answer) · metrics.py คำนวณ acc_invoice_no acc_invoice_date acc_gross acc_all ได้ตรงตัวอย่างในโจทย์ข้อหัวข้อ 6 (80.0 80.0 80.0 40.0) · answer คำนวณซ้ำจาก raw ได้ด้วยฟังก์ชันแปลงเดียวกับเว็บ
ไฟล์ของบล็อกก่อนหน้าที่ต้องอ่านก่อนเริ่ม (อ่านเองจากไฟล์ ไม่ต้องให้ใครส่งเนื้อหามา):
- /workspace/plans/invoiceflow-32b/app/ai/serve/start.sh (ผลของ B10: Serving vLLM 2 replica + NGINX ฝั่ง GPU)
ห้ามแก้หรือลบไฟล์ของบล็อกอื่น · บล็อกนี้เขียนได้เฉพาะ ai/eval/eval_quality.py และไฟล์อื่นที่รายละเอียดงานหรือเกณฑ์เสร็จของบล็อกนี้ระบุ (เช่นไฟล์ test route หรือสคริปต์ของบล็อกนี้) · ห้ามแก้ web/package.json และ lockfile (ถ้าต้องการ dependency เพิ่ม ให้ใส่บรรทัด BOARD: ขอ dependency ... ในคำตอบ ให้บล็อกรวม B13 เพิ่ม) · Python ของ ai/ ใส่ใน requirements.txt ของโฟลเดอร์ตัวเอง
ห้ามทำงานนอกโฟลเดอร์ app/ ของแผนนี้
เมื่อเสร็จ ตอบสั้น ๆ 1–2 บรรทัดว่าเขียนไฟล์อะไร (path) และผ่านเกณฑ์เสร็จหรือไม่
```
</details>

<details><summary>B12 · ยิงโหลด 3 แบบ + Failover + summary (streaming TTFT) · yolo</summary>

```text
เป้าหมายรวมของโปรเจกต์: สร้างระบบ InvoiceFlow (โจทย์ 3 · แทร็ก B · เลขผู้สอบ 32 · STUDENT_TAG=hw-32b-xp4xcb · SEED=3764752060 · nonce xp4xcbpv3r5m) ให้ครบตามเอกสารระยะ A ที่ /workspace/ref/b/ (USER-STORIES.md · REQUIREMENTS.md · DESIGN.md · TEST-DATA.md · BUGS-SECRET.md) ซึ่งเป็นแหล่งอ้างอิงหลัก · โจทย์กลาง /workspace/ref/hw/README.md และโจทย์ข้อ /workspace/ref/hw/problems/03_invoiceflow.md ชนะทุกอย่างถ้าขัดกัน · โค้ดส่วนกลาง (ล็อกอิน · Outbox · Dispatcher G1–G12 · NGINX · รายงาน · /telemetry) ให้เริ่มจากระบบแทร็ก A ที่ทำเสร็จแล้วใน /workspace/plans/roadcount-32a/app/ (อ่านอย่างเดียว · คัดลอกมาแล้วปรับให้ตรง DESIGN ของแทร็ก B) · บทเรียนอ้างอิง (ดูแนวคิด) /workspace/ref/week03/02_VastAi_Application/ (lab2_vlm · lab3_qlora · lab7_llm_serving_lb) · stack: Next.js 15 App Router + TypeScript + Node 20 + PostgreSQL 16 + docker compose (พอร์ตเว็บ 3430) · NGINX · mock-ai เป็น Node 20 · ฝั่ง GPU เป็น Python 3.11 (transformers · peft · vLLM) · โค้ดเว็บอยู่ที่ web/src/ · ห้ามแก้ไฟล์ใน /workspace/ref และใน /workspace/plans/roadcount-32a · ห้ามใส่ key/token จริงในไฟล์ใด · ทุกบรรทัดของล็อกมีช่อง tag = hw-32b-xp4xcb
คุณรับผิดชอบบล็อก B12 (1 ใน 13 บล็อก): ยิงโหลด 3 แบบ + Failover + summary (streaming TTFT)
รายละเอียดงาน: เริ่มจาก loadgen ของแทร็ก A แล้วเปลี่ยนเป็น streaming chat completions · request_id ตรงกับ nginx_access.log 1:1 · ผู้ใช้ u ครั้ง j ใช้ ORDER[(u+j)%len] · เขียนลง ~/hw/results/serving
ไฟล์ผลที่ต้องเขียน: /workspace/plans/invoiceflow-32b/app/ai/loadgen/loadgen.py (โฟลเดอร์ทำงานร่วมของทีม = /workspace/plans/invoiceflow-32b/app)
เกณฑ์เสร็จ (ต้องตรวจได้): loadgen.py ยิงแบบ stream ทั้ง 3 แบบตาม README หัวข้อ การวัด Serving บันทึก ttft_ms และ speed_tps ต่อคำขอลง loadgen_raw.jsonl · summarize.py คำนวณ p95 ttft p5 speed error ความจุลง summary.json · failover.py บันทึก failover_timeline.json · ทดสอบกับ mock ผ่าน
ไฟล์ของบล็อกก่อนหน้าที่ต้องอ่านก่อนเริ่ม (อ่านเองจากไฟล์ ไม่ต้องให้ใครส่งเนื้อหามา):
- /workspace/plans/invoiceflow-32b/app/ai/serve/start.sh (ผลของ B10: Serving vLLM 2 replica + NGINX ฝั่ง GPU)
ห้ามแก้หรือลบไฟล์ของบล็อกอื่น · บล็อกนี้เขียนได้เฉพาะ ai/loadgen/loadgen.py และไฟล์อื่นที่รายละเอียดงานหรือเกณฑ์เสร็จของบล็อกนี้ระบุ (เช่นไฟล์ test route หรือสคริปต์ของบล็อกนี้) · ห้ามแก้ web/package.json และ lockfile (ถ้าต้องการ dependency เพิ่ม ให้ใส่บรรทัด BOARD: ขอ dependency ... ในคำตอบ ให้บล็อกรวม B13 เพิ่ม) · Python ของ ai/ ใส่ใน requirements.txt ของโฟลเดอร์ตัวเอง
ห้ามทำงานนอกโฟลเดอร์ app/ ของแผนนี้
เมื่อเสร็จ ตอบสั้น ๆ 1–2 บรรทัดว่าเขียนไฟล์อะไร (path) และผ่านเกณฑ์เสร็จหรือไม่
```
</details>

<details><summary>B13 · รวมระบบ + ทดสอบ V1–V17 แบบอัตโนมัติ · yolo</summary>

```text
เป้าหมายรวมของโปรเจกต์: สร้างระบบ InvoiceFlow (โจทย์ 3 · แทร็ก B · เลขผู้สอบ 32 · STUDENT_TAG=hw-32b-xp4xcb · SEED=3764752060 · nonce xp4xcbpv3r5m) ให้ครบตามเอกสารระยะ A ที่ /workspace/ref/b/ (USER-STORIES.md · REQUIREMENTS.md · DESIGN.md · TEST-DATA.md · BUGS-SECRET.md) ซึ่งเป็นแหล่งอ้างอิงหลัก · โจทย์กลาง /workspace/ref/hw/README.md และโจทย์ข้อ /workspace/ref/hw/problems/03_invoiceflow.md ชนะทุกอย่างถ้าขัดกัน · โค้ดส่วนกลาง (ล็อกอิน · Outbox · Dispatcher G1–G12 · NGINX · รายงาน · /telemetry) ให้เริ่มจากระบบแทร็ก A ที่ทำเสร็จแล้วใน /workspace/plans/roadcount-32a/app/ (อ่านอย่างเดียว · คัดลอกมาแล้วปรับให้ตรง DESIGN ของแทร็ก B) · บทเรียนอ้างอิง (ดูแนวคิด) /workspace/ref/week03/02_VastAi_Application/ (lab2_vlm · lab3_qlora · lab7_llm_serving_lb) · stack: Next.js 15 App Router + TypeScript + Node 20 + PostgreSQL 16 + docker compose (พอร์ตเว็บ 3430) · NGINX · mock-ai เป็น Node 20 · ฝั่ง GPU เป็น Python 3.11 (transformers · peft · vLLM) · โค้ดเว็บอยู่ที่ web/src/ · ห้ามแก้ไฟล์ใน /workspace/ref และใน /workspace/plans/roadcount-32a · ห้ามใส่ key/token จริงในไฟล์ใด · ทุกบรรทัดของล็อกมีช่อง tag = hw-32b-xp4xcb
คุณรับผิดชอบบล็อก B13 (1 ใน 13 บล็อก): รวมระบบ + ทดสอบ V1–V17 แบบอัตโนมัติ
รายละเอียดงาน: บล็อกรวม แก้ไฟล์ของบล็อกอื่นได้ · ใช้ docker ใน container · ตรวจตาม README หัวข้อ ข้อกำหนดของเว็บเพื่อการตรวจ ข้อ 5 · ทำให้ npx tsc --noEmit และ npx vitest run ผ่านทั้งหมด
ไฟล์ผลที่ต้องเขียน: /workspace/plans/invoiceflow-32b/app/INTEGRATION.md (โฟลเดอร์ทำงานร่วมของทีม = /workspace/plans/invoiceflow-32b/app)
เกณฑ์เสร็จ (ต้องตรวจได้): docker compose up -d --build แล้ว /api/health ตอบ 200 · scripts/smoke.sh ตรวจ V1 V2-V5 V6-V16 ผ่านกับ BUG_MODE=0 และพบไม่ผ่าน ≥ 3 กติกาเมื่อ BUG_MODE=1 · INTEGRATION.md บันทึกผลทุกข้อและสิ่งที่แก้
ไฟล์ของบล็อกก่อนหน้าที่ต้องอ่านก่อนเริ่ม (อ่านเองจากไฟล์ ไม่ต้องให้ใครส่งเนื้อหามา):
- /workspace/plans/invoiceflow-32b/app/web/src/lib/rules.ts (ผลของ B02: แปลงคำตอบ DC-1 + กติกา R1–R4 + G7 + BUG_MODE)
- /workspace/plans/invoiceflow-32b/app/web/src/lib/admission.ts (ผลของ B03: รับชุดงาน G1 G2 G3 G6 + API ส่งชุด)
- /workspace/plans/invoiceflow-32b/app/web/src/lib/dispatcher.ts (ผลของ B04: Outbox + Dispatcher G4 G5 ด้วย chat completions)
- /workspace/plans/invoiceflow-32b/app/mock-ai/server.js (ผลของ B05: mock-ai แบบ OpenAI-compatible + NGINX โหมดจำลอง)
- /workspace/plans/invoiceflow-32b/app/web/src/app/results/page.tsx (ผลของ B06: หน้าเว็บ + ล็อกอิน + สิทธิ์ + แก้ผล ของใบแจ้งหนี้)
- /workspace/plans/invoiceflow-32b/app/web/src/lib/report.ts (ผลของ B07: รายงานรายวัน CSV + /telemetry)
บล็อกนี้เป็นบล็อกรวมระบบ/ทดสอบสุดท้าย (รันคนเดียว) แก้ไฟล์ของบล็อกอื่นได้เท่าที่จำเป็นเพื่อรวมและทดสอบ
ห้ามทำงานนอกโฟลเดอร์ app/ ของแผนนี้
เมื่อเสร็จ ตอบสั้น ๆ 1–2 บรรทัดว่าเขียนไฟล์อะไร (path) และผ่านเกณฑ์เสร็จหรือไม่
```
</details>

ผลของขั้นนี้: [`results/answers/B1-B3.md`](results/answers/B1-B3.md) · [`plan/`](plan/) · [`agent-team/`](agent-team/)

## ซ้อมบน GPU ก่อนระยะ M (19 ธ.ค. 2569 00:42–01:05)

### การตัดสินใจของผู้สอบ

Claude Code ถามว่าจะเปิดเครื่องจริงเลย หรือซ้อมบน GPU สั้น ๆ ก่อน · ผู้สอบเลือก **"ซ้อมบน GPU สั้นๆ ก่อน (แนะนำ)"**:
เขียนสคริปต์คุมเครื่อง แล้วเปิด sandbox ซ้อมคนละชื่อกับป้ายเครื่อง ราว 20–30 นาที ลองเทรนแบบ DDP และเปิด serve แก้จนผ่าน แล้วค่อยเปิดเครื่องจริง

### สิ่งที่ Claude Code ทำ

- เครื่องซ้อม: Modal Sandbox `rh-32b` ใน app `hw-probe` (ไม่ใช่ป้ายเครื่อง) · `L4:2` · ปิดตัวเองใน 1.5 ชั่วโมง · ใช้ภาพ validation 50 ใบเป็นชุดแทนชุดวัดผลลับ (ชุดลับไม่ขึ้นเครื่องซ้อม) · ไม่มี recorder · ผลซ้อมไม่อยู่ใน `results/`
- คำสั่งที่รันบนเครื่องซ้อม:
  - `python3 -c "import torch, vllm, transformers, peft"` → torch 2.14.0+cu130 · `True 2` · vLLM 0.35.0 · transformers 5.25.1 · peft 0.22.0
  - `python3 ai/train/prepare_data.py` → ราว 2 นาที · train 425 (ใช้เทรน 414 · label เสีย 11) · val 50 · โหลด Qwen3-VL-2B 4.2 GB
  - `python3 ai/train/train.py --gpus 2 --epochs 1 --max-steps 8 --budget-min 20` → DDP 2 ใบ bf16 · ราว 6 วินาทีต่อ step · 52 step ต่อ epoch · val 75 วินาที · ได้ `adapter.tar.gz`
  - `bash ai/serve/start.sh c3` → vLLM 2 replica พร้อมใน 232 วินาที (ครั้งแรก) · `start.sh nginx c3` · `start.sh check` → ไม่มี key 401 · key ผิด 401 · ทั้ง 2 ชื่อโมเดลตอบ 200 ผ่าน NGINX
  - `eval_quality.py val` → 87 วินาที · `eval_quality.py --hidden-dir <ชุดแทน> --out-dir /root/rh_q hidden` → 81 วินาที · 50/50 ไม่มี error · มี `logprobs`
  - `loadgen.py --config c3 --levels 8,32,128 --warmup 5 --measure 20 --out-dir /root/rh_out` → 0 error · 128 คนพร้อมกัน 25 คำขอ/วินาที · กระจาย 2 GPU เท่ากัน
  - `failover.py --n-users 16 --time-scale 0.5 --out-dir /root/rh_out` → `start.sh kill gpu1` · error [0,30) 0 · [30,40) 8 · [40,90) 0 · pass · เปิด replica กลับใน 105 วินาที

### ผล

ไม่ต้องแก้โค้ดของแทร็ก B · ข้อสังเกตสำหรับระยะ M: เทรน 4 epoch ใช้ราว 26 นาที (อยู่ในงบ 55 นาที) · การสลับ c1 → c2 → c3 ในระยะ `load` ต้องเผื่อเวลาเปิด vLLM ใหม่ครั้งละราว 2 นาที

## Live Training Dashboard + timelapse (19 ธ.ค. 2569 01:27–10:20)

### การตัดสินใจของผู้สอบ

Claude Code ถามว่าจะให้ทีม AI เขียน Dashboard + ตัวจับ timelapse ก่อนเปิดเครื่องจริงไหม · ผู้สอบตอบ **"ไปต่อ"** แล้วสั่ง **"โอเค เสร็จแล้วบอก ทำต่อยาวๆ"**

### พรอมต์ที่ใช้

ผู้ควบคุม (Claude Code) เขียนแผน `dashboard-32` 6 บล็อก (D01–D06) ให้ dag-planner + agent-team รันใน container `multi-account`
พรอมต์เต็มของทุกบล็อก (รวมบรรทัด "เขียนเฉพาะ" ที่ผู้ควบคุมเติมหลัง export) อยู่ใน [`plan/dashboard-32/graph.json`](plan/dashboard-32/graph.json) · เป้าหมายรวมของแผน (ช่อง `goal` ใน [`plan/dashboard-32/blocks.json`](plan/dashboard-32/blocks.json)):

<details><summary>goal ของแผน dashboard-32</summary>

```text
สร้าง Live Training Dashboard + ตัวจับ timelapse + ตัวอัด GIF ที่ app/dashboard/ ใช้ร่วมกันทั้ง 2 แทร็กของเลขผู้สอบ 32 (แทร็ก A RoadCount · STUDENT_TAG hw-32a-2cab5t · nonce 2cab5tp5zu17 · แทร็ก B InvoiceFlow · STUDENT_TAG hw-32b-xp4xcb · nonce xp4xcbpv3r5m) ตาม README หัวข้อ ระบบหลักฐาน ขั้นที่ 4 (timelapse) และขั้นที่ 6 (ฉาก GPU) ที่ /workspace/ref/hw/README.md (ชนะทุกอย่างถ้าขัดกัน) · ความต่างจาก README: เครื่องเช่าไม่ใช่ Vast.ai แต่เป็น Modal Sandbox (gpu L4:2 · ไม่มี SSH · เปิดได้แค่พอร์ต 8080 ซึ่ง NGINX ใช้แล้ว) จึงอ่านข้อมูลจากเครื่องเช่าผ่าน Modal Python SDK 1.7.1 แทน SSH tunnel ... (ต่อในไฟล์ blocks.json)
```
</details>

| บล็อก | งาน | บัญชี | ผล |
|---|---|---|---|
| D01 | probe + sources + collector/server | yolo1 (opus/high) | ok |
| D02 | หน้า dashboard 1280x720 4 ช่อง | yolo1 (sonnet/medium) | ok |
| D03 | จับ timelapse ทุก 20 วินาที + ส่งขึ้นเครื่องเช่า + ทำ mp4 | yolo1 เขียน · **cyolo2 (Codex) ตรวจ** | APPROVED รอบ 1 |
| D04 | ช่อง 1: ภาพหน้า Modal + เบลอข้อมูลส่วนตัว | yolo1 | ok |
| D05 | อัดหน้าเว็บเป็น GIF (ฉาก GPU) | yolo1 | ok |
| D06 | ทดสอบรวม + คู่มือรันจริง | yolo1 | ok · pytest 38 ผ่าน |

ระหว่าง D03 ผู้ควบคุมส่งข้อความบนบอร์ดถึง D06: "ไฟล์ชั่วคราว `.part` ต้องไม่อยู่ในโฟลเดอร์ evidence ให้ย้ายไป `/root/.dash_tmp/` และเพิ่ม test"

### สิ่งที่ผู้ควบคุมทำหลัง run

- เวลาจริงของ D06 รวมช่วงที่เครื่องผู้ควบคุมเข้า Modern Standby 02:10–08:12 · แก้ k ของ yolo ใน calib.json ให้หักช่วงหลับ (บันทึกท้าย `plan/dashboard-32/REPORT.md`)
- ทดสอบกับ **Modal sandbox จริงแบบไม่มี GPU** (app `hw-probe` ชื่อ `dash-test` · รัน `fake_run.py` ใน sandbox · ปิดแล้ว): collector อ่าน phase/GPU/evidence sha ได้ · จับภาพ `train_` 10 ภาพ `eval_` 3 ภาพ อัปโหลดครบ `late=0` · `capture.py videos` **ล้ม** `TypeError: 'float' object cannot be interpreted as an integer` → แก้ `ModalSource._exec` ให้ส่ง `timeout` เป็น int → ได้ `train.mp4` 0.17 MB · `eval.mp4` 0.07 MB บนเครื่องเช่า · GIF 8 วินาที 960 px 2.4 MB
- เพิ่มหัวข้อ "รันบน Windows" ใน `app/dashboard/README.md` · คัดลอกโค้ดเข้า `app/dashboard/` ของทั้ง 2 repo · แผน/ผล run ที่ `plan/dashboard-32/` และ `agent-team/dashboard-32/`

## ระยะ D · Verification (19 ธ.ค. 2569 08:22–11:25 · เวลาไทย)

### การตัดสินใจของผู้สอบ

ผู้สอบสั่งให้ทำงานต่อยาว ๆ โดยไม่ต้องรอถาม (**"โอเค เสร็จแล้วบอก ทำต่อยาวๆ"** · **"ทำยาว เลยถ้า token หมดก็รอ re แล้วทำต่อ"**) · Claude Code จึงวางแผน `test-32b` 12 บล็อก (T01–T12) แล้วให้ dag-planner + agent-team รันใน container `multi-account`

### พรอมต์ที่ใช้

พรอมต์เต็มของทุกบล็อกอยู่ใน [`plan/test-32b/graph.json`](plan/test-32b/graph.json) · ทุกบล็อกมีข้อห้ามแบบ black-box เหมือนกัน: อ้าง Requirement จาก `hw/docs/` (USER-STORIES · REQUIREMENTS · DESIGN · TEST-DATA) เท่านั้น · **ห้ามเปิด** โค้ดเว็บ · `scripts/` · `INTEGRATION.md` · `BUGS-SECRET*` · `PROMPTS.md` · `plan/` · `agent-team/` · `results/answers/` · container ไม่ได้ mount ไฟล์เหล่านี้ให้โฟลเดอร์ทำงานของทีมทดสอบ (โฟลเดอร์ `ref-docs/` มีแค่ 4 เอกสาร)

| บล็อก | งาน | บัญชี | ผล |
|---|---|---|---|
| T01 | Test Charter ≥ 4 ใบ | yolo1 | `test/CHARTERS.md` |
| T02 · T03 | สำรวจ charter ด้วย playwright-cli | yolo2 · yolo1 | `test/exploration/` |
| T04 | รวม EXPLORATION.md | cyolo2 (Codex) | `test/EXPLORATION.md` |
| T05 | Test Plan ≥ 30 Test Case | yolo2 | `test/TEST-PLAN.md` (90 TC + GPU 3) |
| T06 | ตรวจไขว้ Test Plan (อีกค่าย) | **cyolo2 (Codex)** | `test/PLAN-REVIEW.md` |
| T07 | แก้ Test Plan ตามผลตรวจ | yolo1 | `test/PLAN-CHANGES.md` |
| T08–T10 | Playwright spec (กติกาเฉพาะข้อ · Dispatcher G1–G6 · แก้ผล/รายงาน/สิทธิ์/telemetry) | yolo3 · yolo2 · yolo1 | `test/e2e/*.spec.ts` |
| T11 | รันทั้งหมด 2 รอบ + GIF + TEST-REPORT | yolo3 | `test/TEST-REPORT.md` · `evidence/gif/TC-*.gif` 93 ไฟล์ 46.5 MB |
| T12 | ล่าบั๊ก `BUG_MODE=1` | yolo2 | `test/BUG-HUNT.md` · จับได้ **3 กติกา (R1 · R3 · G6)** |

### สิ่งที่ผู้ควบคุมทำหลัง run

- ตรวจ BUG-HUNT เทียบ `docs/BUGS-SECRET.md` (ผู้ควบคุมเปิดได้ · ทีมทดสอบเปิดไม่ได้): บั๊กที่ฝัง 3 ข้อ R1 (D ≥ 1) · R3 (M = 1 → ALERT) · G6 (รับถึง 201) **จับได้ครบ 3/3** ไม่มีกติกาที่จับผิด
- TC-SYS-5 (build-stamp) ไม่ผ่านเพราะ `tools/stack.sh` ไม่ส่ง `GIT_COMMIT` ให้เว็บ จึงแสดง `dev` · แก้ให้ stack ตั้ง `GIT_COMMIT=f82f000` แล้วรันซ้ำเฉพาะข้อนี้ → ผ่าน · สร้าง GIF ใหม่ · บันทึกเป็นหัวข้อ 9 ของ `test/TEST-REPORT.md` (ไม่แก้ข้อความของทีม)
- เครื่องของผู้ควบคุมหลับ 08:22–10:10 ระหว่าง T02/T03 (process หยุด ไม่เสียงาน) · แก้ k ใน `calib.json` และบันทึกท้าย `plan/test-32b/REPORT.md`
- ไม่ commit ภาพ fixture ที่สร้างได้ใหม่ (`test/e2e/fixtures/make_fixtures.py` · `g_make.py` สร้างซ้ำได้) และวิดีโอดิบ/trace ของ Playwright (GIF คือหลักฐาน) · คัดลอกแผนไป `plan/test-32b/` และไฟล์ของ run ไป `agent-team/test-32b/` · คำตอบของแต่ละบล็อกอยู่ใน [`results/answers/D1-D5.md`](results/answers/D1-D5.md)

## ระยะ M + C บน GPU จริง (19 ธ.ค. 2569 12:45–14:08 เวลาไทย · 05:45–07:08 UTC)

### การตัดสินใจของผู้สอบ

- ผู้สอบตอบ **"ทำเลย"** เมื่อถูกถามว่า "อนุมัติให้ผมเปิดเครื่อง GPU แทร็ก B (`hw-32b-xp4xcb`) ไหมครับ" (อนุมัติเปิด Modal Sandbox ที่ใช้ GPU ของแทร็กนี้) · เปิดหลังแทร็ก A ปิดเครื่องแล้ว ตามที่ผู้สอบตัดสินใจ **"ได้ทำทีละข้อ"**
- ระหว่างรัน ผู้สอบสั่ง **"โอเค ทำต่อเลย เสร็จแล้วบอก"** · ถามเรื่องที่เพื่อนใช้ Modal แบบ Function (`modal run`) ต่างจากเรา (Sandbox) และเรื่องงบที่ผู้สอนประเมินไว้ $5 · ไม่ได้เปลี่ยนแผน
- ไม่เทรนรอบที่ 2: `acc_all` บน validation ได้ 100.0 ตั้งแต่ epoch 1 และเทรนซ้ำจะเขียนทับ `train-log.csv` ที่ heartbeat บันทึกแล้ว

### สิ่งที่ Claude Code ทำบนเครื่องเช่า (ตาม runbook · ทุกคำสั่งผ่าน `_tools/hwbox.py sh` ของ Modal SDK)

เครื่อง: Modal Sandbox `sb-W4gOBDeRLNmMPFIv5ZNvhn` · App `hw-32b-xp4xcb` · `gpu="L4:2"` · CPU 12 · RAM 48 GB · key (`GH_EVIDENCE_TOKEN` · `HF_TOKEN` · `AI_API_KEY`) ส่งเข้า sandbox ตอนสั่งงานจาก `_private/.env` ไม่ใช้ Modal Secret แบบมีชื่อ และไม่พิมพ์ลง log

| phase (UTC) | คำสั่ง | ผล |
|---|---|---|
| `setup` 05:45:23 | `sha256sum /root/recorder.py` (= `954d3c36…4f3a`) แล้ว `setsid nohup python3 recorder.py --nonce xp4xcbpv3r5m --examinee 32b --repo ~/evidence --watch ~/hw/results --phase-file ~/hw/PHASE --instance-id sb-W4gOBDeRLNmMPFIv5ZNvhn` เป็นงานแรก (PID 24) | push แรก 05:45:48Z · push ทุก 600 วินาที |
| `setup` | `python3 ai/train/prepare_data.py` (2 นาที 15 วินาที) · เขียน `results/train/prompt.md` จาก `ai/prompt/system.txt` | train 425 (ใช้ 414) · val 50 · `split.json` `DATA-CARD.md` · sha256 ของ prompt `19f82db1…` ตรงกับ `train-config.json` |
| `train` 05:49:36 | `python3 ai/train/train.py --gpus 2 --epochs 4 --budget-min 50` | DDP 2 ใบ bf16 · 4.1 วินาทีต่อ step · 208 step · `train_seconds` 1173.4 · เลือก `epoch-4` · ภาพ timelapse 64 ภาพ |
| `eval` 06:11:01 | แตก zip ชุดลับ (ตรวจ sha256 กับ manifest: `SHA_OK`) · เขียน `secrets/ai_key.env` (chmod 600) · `start.sh c3` (vLLM 2 ตัวพร้อมใน 236 วินาที) · `start.sh nginx c3` · `eval_quality.py val` · `eval_quality.py hidden --model both` · `capture.py videos` | val: Baseline 100.0 · เทรน 100.0 · ชุดลับ 26/26 ทั้ง 2 โมเดล error 0 · ภาพ eval 22 ภาพ · `train.mp4` 0.48 MB `eval.mp4` 0.12 MB สร้างบนเครื่องเช่า |
| `serve` 06:19:24 | `eval_quality.py order --limit 10` · `hwbox.py tunnel` พอร์ต 8080 · เว็บบนเครื่องผู้สอบ `AI_MODE=gpu` (`GIT_COMMIT=6a20326`) · ส่ง 10 รายการแรกของ `ORDER` ด้วย staff1 · อัด `gpu-e2e.gif` · เขียน `E2E.md` บนเครื่องเช่าจาก `GET /api/results` | สถานะครบ 10/10 (OK 8 · WARN 2) · `request_id` พบใน `nginx_access.log` 10/10 · ตอบจากทั้ง 2 กลุ่ม GPU |
| `load` 06:22:31 | `loadgen.py --config c1 --setup` · `c2 --setup` · `c3 --setup` (สลับ vLLM ทุกแบบ) · อัด `gpu-load.gif` อัตโนมัติเมื่อ c3 ถึงขั้น N 16 (เว็บส่งชุดละ 5 ใบทุก 3 วินาทีคู่กันให้ตัวนับขยับ) | ความจุ 2 · 64 · 128 · error 0 ทุกขั้น |
| `failover` 06:57:54 | `failover.py` (64 คน · หยุด 8002 ที่วินาที 30) · `summarize.py` · อัด `gpu-failover.gif` วินาที 25–45 | error 0 · 31 · 0 (31 = สตรีมที่กำลังวิ่งบน 8002) · ผ่าน |
| `teardown` 07:06:12 | tar `~/hw/results` + `~/hw/logs` กลับ (sha256 ตรง 25 ไฟล์) · `vast_instance_end.json` (ข้อมูล sandbox ไม่มีค่าลับ) · `kill -TERM 24` → `exit on signal 15 final_push=ok lines=664` (07:07:38Z) · ปิด sandbox 07:07:51Z | `instances_empty.txt` (07:08:00Z · ไม่มี sandbox ทำงาน) · วิดีโอย้อนตรวจอัด 07:08–07:09Z (ภายใน 2 นาทีหลังปิด · 53.4 วินาที) |

### ปัญหาที่เจอและการแก้

| ปัญหา | แก้ |
|---|---|
| `failover.py` ครั้งแรก (06:57:55Z) หยุดเองที่ preflight ก่อนส่งคำขอโหลด เพราะสคริปต์ของผู้ควบคุมเปิดงานจากเว็บก่อน 4 วินาที งานเว็บค้างบน 8001 `least_conn` จึงส่ง `GET /v1/models` ทั้ง 6 ครั้งไป 8002 | เก็บ log ไว้เป็น `failover_attempt1_preflight_fail.log` · รอคิวงานเว็บว่าง แล้วสั่งใหม่ 07:01:39Z โดยเปิดงานเว็บหลัง preflight ผ่าน · ครั้งแรกไม่มีคำขอใน `loadgen_raw.jsonl` และไม่ได้หยุด GPU (รายละเอียดใน `SERVING.md` หัวข้อ 4) |
| `eval_quality.py` เตือนว่า `conf_pct` ของ Baseline คงที่ 99 ทุกใบ (K9) | ตรวจ `raw.logprobs`: logprob ของ token ยอดรวมแทบเป็น 0 ทุกตัว เป็นค่าจริงจาก vLLM · โมเดลที่เทรนกระจาย 31–98 · บันทึกใน `COMPARE.md` |
| `hwbox.py sh` ล้มเมื่อตัดข้อความไทยด้วย `cut -c` (ตัดกลาง UTF-8) | แสดงไฟล์โดยไม่ตัด |

### หลังปิดเครื่อง (บนเครื่องผู้สอบ)

- แตก `results_b.tar.gz` · ตรวจ sha256 ทั้ง 25 ไฟล์ (รวม `adapter.tar.gz`) กับค่าล่าสุดใน `heartbeat.jsonl` ของ `evidence-live` → ตรงทุกไฟล์ · คัดลอกลง `hw/results/` ไม่แก้ไฟล์ · `weights/` ไม่ commit (แนบ Release `hw-final`) · `loadgen_raw.jsonl` 6.7 MB ไม่ต้องบีบอัด
- คำนวณซ้ำจากข้อมูลดิบด้วยสคริปต์อิสระ: ตัวชี้วัดบน validation และค่าทุกขั้นใน `summary.json` ตรงทั้งหมด · จำนวน error ของ failover ตรง
- ผู้ควบคุมดูภาพชุดลับครบ 26 ใบด้วยตา (อ่านเลขที่ วันที่ ยอดรวมจากภาพ เทียบกับ `predictions.jsonl`) ไม่พบใบที่ตอบผิด จึงไม่ระบุ `id` ใน `COMPARE.md` (ไม่เดาให้ครบ 3 `id`) · ภาพชุดลับไม่ commit
- เขียน `results/train/COMPARE.md` (M4) · `results/serving/SERVING.md` (C5) · `results/answers/M1-M4.md` · `C1-C5.md` · เว็บบนเครื่องผู้สอบกลับเป็นโหมดจำลอง
- ค่าเช่าจากหน้า Usage ของ Modal ตอนอัดวิดีโอย้อนตรวจ: **$3.34** (ยอดจริงจาก `modal billing report` export หลังปิดเครื่อง ≥ 1 ชั่วโมง ไปอยู่ใน `results/cost.md`)

## ระยะ E · ปิดงาน (19 ธ.ค. 2569 · หลังปิดเครื่องเช่า)

### คำสั่งของผู้สอบ

- **"เราต้องทำให้คะแนนผ่านนะ"** → ผู้ควบคุม (Claude Code) อธิบายว่าคะแนนที่ขึ้นกับตัวเลขของโมเดลแก้ไม่ได้โดยไม่ปลอมผล จึงเน้นทำรายการที่ต้องครบทุกข้อของระยะ E ให้ครบ และตรวจตามรายการ "ตรวจตัวเองก่อนส่ง" ทีละข้อ
- **"ทำเลย"** (อนุมัติ push หลักฐานปิดงานของแทร็ก B ขึ้น `evidence-live` ใน commit เดียวหลัง export บิล) · **"ต่อ"**

### สิ่งที่ Claude Code ทำ

| งาน | วิธี | ผล |
|---|---|---|
| `DELIVERY.md` (E3) | สคริปต์อ่านตาราง traceability ของ `docs/REQUIREMENTS.md` (User Story → FR/BR/NFR) · ตาราง Traceability ของ `test/TEST-PLAN.md` (FR/BR → TC) · ผลรายข้อของ `test/TEST-REPORT.md` แล้วสร้างตาราง User Story → Requirement → Test Case → ผล · ผู้ควบคุมตรวจด้วยตาและแก้เพิ่ม TC ของ `/telemetry` ในเรื่องหน้าสถานะระบบ · เรื่องความแม่นใช้ผลระยะ M/C | ครบทุกเรื่อง Must · ข้อสรุปส่งมอบตาม Exit Criteria |
| README | ตารางสถานะ M · C · D · E · ลิงก์เอกสารทุกระยะ · ตารางเทียบหลักฐาน Vast.ai กับ Modal | — |
| ตรวจตัวเอง (E2) | clone ใหม่จาก GitHub ลงโฟลเดอร์ชั่วคราว → `cp .env.example .env` → `docker compose build --no-cache` + `up -d` → วน `curl /api/health` · เทียบ sha256 ไฟล์ใน `results/` บน `origin/main` กับค่าล่าสุดใน `heartbeat.jsonl` · นับบรรทัด predictions เทียบ `manifest.csv` และหา `request_id` ใน `nginx_access.log` · คำนวณช่วงห่างของ heartbeat commit | ผ่านทุกข้อ (ตัวเลขใน `results/answers/E1-E3.md`) |
| สแกนความลับ | อ่านค่าจริงของทุก key ใน `.env` ของเครื่องผู้สอบ (ไม่พิมพ์ค่า) แล้ว `git grep -F` ทุก commit ของทุก branch · ค้นรูปแบบ `github_pat_` · `ghp_` · `hf_` · `ak-` · `as-` · `sk-` · ค้นชื่อไฟล์ `.env` · credentials · storage state ในประวัติ | ไม่พบ (พบเฉพาะชื่อ-นามสกุลและ nonce ซึ่งต้องเปิดเผยตามโจทย์) |
| บิลและ `cost.md` (E1) | 08:09:10Z (หลังปิดเครื่อง 1 ชั่วโมง 1 นาที) `python _tools/modalenv.py _tools/modalcli.py billing report --start 2026-12-19T05:00 --end 2026-12-19T09:00 --resolution h --show-resources --csv` → เก็บเฉพาะแถว `hw-32b-xp4xcb` (12 แถว · LF) → สคริปต์สร้าง `results/cost.md` จาก CSV และ `phase_start_utc` | ยอด **$3.3410** = ผลรวม CSV · ตรงหน้า Usage $3.34 |
| push ปิดงาน `evidence-live` | `git worktree add` ของ `origin/evidence-live` → คัดลอก `instances_empty.txt` · `vast_billing.csv` · `vast_backcheck.mp4` → commit เดียว → `git push origin evidence-live` (ไม่ force) | `32e8626` |
