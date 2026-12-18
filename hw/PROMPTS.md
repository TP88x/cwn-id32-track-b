# PROMPTS · แทร็ก B ข้อ 3 InvoiceFlow · เลขผู้สอบ 32

พรอมต์ที่ใช้จริงทุกขั้น เรียงตามเวลา · คำตอบของ AI แต่ละขั้นอยู่ใน [`results/answers/`](results/answers/)

| ขั้น | ผู้สั่ง → ผู้ทำ | เครื่องมือ |
|---|---|---|
| A1–A4 | ผู้สอบ → Claude Code (Opus 5.5) → ตัวช่วย fork 1 ตัวต่อ 1 แทร็ก ทำขนานกับแทร็ก A | Claude Code ใน VS Code · 18 ธ.ค. 2569 |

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
