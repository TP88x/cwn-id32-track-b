# DELIVERY · InvoiceFlow (แทร็ก B · ข้อ 3 · `hw-32b-xp4xcb`)

รายงานส่งมอบขั้น E3 · ผู้สอบเลข 32 · ทุกตัวเลขอ้างจากไฟล์ใน repository นี้ (ลิงก์อยู่ในแต่ละหัวข้อ) · เขียนวันที่ 19 ธ.ค. 2569 หลังปิดเครื่องเช่า

## 1. สรุปผู้บริหาร

- **ระบบเว็บ InvoiceFlow ส่งมอบได้**: ส่งใบแจ้งหนี้เป็นชุด → คิว Outbox → Dispatcher → AI อ่านเลขที่ วันที่ ผู้ขาย ผู้ซื้อ ยอดเงิน → ตัดสินสถานะตามกติกา R1–R4 → ผู้ตรวจทานแก้ผลได้ → รายงานรายวันและ CSV · ชุดทดสอบ black-box **90 Test Case ผ่าน 90** ในโหมดจำลอง และ Exit Criteria E1–E8 ผ่านครบ ([TEST-REPORT](test/TEST-REPORT.md))
- **เรื่อง Must ครบ 19/19 เรื่องมี Test Case และผลผ่าน** (ตารางหัวข้อ 2) · ยกเว้นเกณฑ์ข้อหนึ่งของ US-20 (ความแม่น "ดีกว่า Baseline ≥ 5.0 จุด") ที่คาดว่าไม่ผ่าน เพราะ Baseline อ่าน 3 ช่องที่ให้คะแนนถูกอยู่แล้ว (หัวข้อ 3)
- **โมเดล**: Qwen3-VL-2B + LoRA เทรนบน L4 2 ใบ (DDP · bf16) 4 epoch ใน 19.6 นาที · validation `acc_all` 100.0 (Baseline 100.0) · ชุดวัดผลลับ 26 ใบดูด้วยตาไม่พบใบที่ตอบผิด
- **Serving บน GPU จริง**: ความจุที่ผ่าน SLO = **2 / 64 / 128** ผู้ใช้ (c1 / c2 / c3) · error 0 ทุกขั้น · Failover ผ่าน (error ช่วง [40, 90) = 0) · E2E ผ่านเว็บโหมด GPU 10/10 รายการ
- **ค่าใช้จ่าย** $3.3410 ตาม [cost.md](results/cost.md) · เครื่องเช่าเปิดครั้งเดียว 82.5 นาที ปิดแล้ว

## 2. ตาราง User Story → Requirement → Test Case → ผล

ที่มา: User Story และคอลัมน์ Requirement จาก [REQUIREMENTS.md](docs/REQUIREMENTS.md) หัวข้อ traceability · Test Case จากตาราง Traceability ของ [TEST-PLAN.md](test/TEST-PLAN.md) หัวข้อ 5 (เรื่องที่มีกติกา BR ใช้ TC ของกติกานั้น · เรื่องที่ไม่มี BR ใช้ TC ของ FR/NFR/DC) · ผลจาก [TEST-REPORT.md](test/TEST-REPORT.md) รอบสุดท้าย (TC-SYS-5 ผ่านหลังตั้ง `GIT_COMMIT` ตามหัวข้อ 9 ของรายงาน) · TC-GPU-1…3 เดิม BLOCKED ในระยะ D เพราะผู้ทดสอบห้ามเปิดไฟล์ผล ปิดผลในหัวข้อ 3–4 ด้วยไฟล์ผลจริงของระยะ M/C

Must **19 เรื่อง** (US-01 ถึง US-17 · US-19 · US-20) · Should 3 · Could 2

| User Story | ลำดับ | Requirement | Test Case | ผล |
|---|---|---|---|---|
| US-01 เข้าสู่ระบบ เห็นเฉพาะแผนก | **Must** | FR-01 · FR-02 · BR-G12 | TC-G12-1 … 9 · TC-G8-5 · TC-G8-6 · TC-RES-3 | ✅ ผ่าน 12/12 |
| US-02 ส่งเป็นชุด 1–30 | **Must** | FR-03 · FR-04 · FR-05 · BR-G1 · NFR-08 | TC-G1-1 … 5 | ✅ ผ่าน 5/5 |
| US-03 ชนิดและขนาดไฟล์ | **Must** | FR-04 · BR-G2 | TC-G2-1 … 7 | ✅ ผ่าน 7/7 |
| US-04 ชุดด่วน ≤ 5 | **Must** | FR-03 · FR-04 · BR-G3 | TC-G3-1 … 4 | ✅ ผ่าน 4/4 |
| US-05 ด่วนก่อน 4 : 1 | **Must** | FR-06 · FR-18 · BR-G4 | TC-G4-1 · TC-G4-2 | ✅ ผ่าน 2/2 |
| US-06 งานล้น 429 | **Must** | FR-04 · FR-18 · BR-G6 | TC-G6-1 … 7 | ✅ ผ่าน 7/7 |
| US-07 ติดตามทุกใบ | **Must** | FR-05 · FR-11 · NFR-11 | TC-G1-2 … 4 · TC-G4-1 · TC-G6-1 · TC-G6-2 · TC-RES-1 … 3 | ✅ ผ่าน 9/9 |
| US-08 อ่านหัวใบและยอด | **Must** | FR-07 · FR-08 · DC-1 · DC-2 · DC-3 · NFR-05 | TC-R3-2 · TC-RES-1 · TC-SYS-3 · TC-SYS-7 | ✅ ผ่าน 4/4 |
| US-09 ยอดไม่ลงตัว | **Must** | FR-09 · BR-R1 · BR-G7 | TC-G7-3 … 5 · TC-PRI-1 · TC-PRI-2 · TC-R1-1 … 4 | ✅ ผ่าน 9/9 |
| US-10 ยอดสูง | **Must** | FR-09 · BR-R2 · BR-G7 | TC-G7-3 … 5 · TC-PRI-1 · TC-PRI-2 · TC-R2-1 … 3 | ✅ ผ่าน 8/8 |
| US-11 หัวใบไม่ครบ | **Must** | FR-09 · BR-R3 · BR-G7 | TC-G7-3 … 5 · TC-PRI-1 · TC-PRI-2 · TC-R3-1 … 3 | ✅ ผ่าน 8/8 |
| US-12 ยอดรวมใช้ไม่ได้ · ลำดับสถานะ | **Must** | FR-09 · BR-R4 · BR-G7 | TC-G7-3 … 5 · TC-PRI-1 · TC-PRI-2 · TC-R4-1 … 3 | ✅ ผ่าน 8/8 |
| US-13 ลองซ้ำ 3 ครั้ง | **Must** | FR-10 · FR-19 · BR-G5 · DC-4 · NFR-03 | TC-G5-1 … 4 | ✅ ผ่าน 4/4 |
| US-14 แก้ผลพร้อมเหตุผล | **Must** | FR-12 · FR-02 · BR-G8 · BR-G12 · NFR-12 | TC-G12-1 … 9 · TC-G8-1 … 8 · TC-RES-3 | ✅ ผ่าน 18/18 |
| US-15 รายงานรายวัน | **Must** | FR-13 · BR-G9 · BR-G10 · NFR-11 | TC-G10-1 … 6 · TC-G9-1 … 6 | ✅ ผ่าน 12/12 |
| US-16 CSV | **Must** | FR-14 · BR-G11 | TC-G11-1 | ✅ ผ่าน 1/1 |
| US-17 ไอทีดู `/telemetry` | **Must** | FR-15 · FR-02 · FR-17 · BR-G12 | TC-G12-1 … 9 · TC-G8-5 · TC-G8-6 · TC-RES-3 · TC-SYS-1 · TC-SYS-3 · TC-SYS-4 · TC-G6-2 · TC-G6-7 | ✅ ผ่าน 17/17 |
| US-18 2 GPU รับงานแทนกัน | Should | FR-15 · FR-19 · FR-21 · FR-24 · NFR-06 | TC-G12-6 · TC-G5-1 · TC-G5-2 · TC-G6-2 · TC-G6-7 · TC-GPU-3 · TC-MOCK-1 · TC-SYS-3 · TC-SYS-4 · TC-SYS-7 | ✅ ผ่าน 9/9 · TC-GPU 1 ข้อ ✅ ผ่านด้วยผลระยะ M/C |
| US-19 ความปลอดภัย | **Must** | FR-07 · FR-16 · FR-21 · NFR-09 | TC-GPU-3 · TC-RES-1 · TC-SYS-3 … 5 · TC-SYS-7 | ✅ ผ่าน 5/5 · TC-GPU 1 ข้อ ✅ ผ่านด้วยผลระยะ M/C |
| US-20 ความแม่นผ่านเกณฑ์ | **Must** | FR-22 · FR-23 · DC-1 · NFR-04 · NFR-05 · NFR-10 | TC-GPU-1 · TC-GPU-2 | ✅ TC-GPU-1 · TC-GPU-2 ผ่านตามผลที่คาด · ⚠️ เกณฑ์ "สูงกว่า Baseline ≥ 5.0" คาดว่าไม่ผ่าน (หัวข้อ 3) |
| US-21 เริ่มตอบเร็ว | Should | FR-21 · FR-24 · NFR-01 · NFR-02 · NFR-03 | TC-GPU-3 · TC-SYS-3 · TC-SYS-4 · TC-SYS-7 | ✅ ผ่าน 3/3 · TC-GPU 1 ข้อ ✅ ผ่านด้วยผลระยะ M/C |
| US-22 เห็นค่าที่อ่านและเหตุผล | Should | FR-08 · FR-11 · DC-3 | TC-R3-2 · TC-RES-1 … 3 | ✅ ผ่าน 4/4 |
| US-23 ดูภาพต้นฉบับ | Could | FR-11 · FR-02 · BR-G12 | TC-G12-1 … 9 · TC-G8-5 · TC-G8-6 · TC-RES-3 | ✅ ผ่าน 12/12 |
| US-24 ปิดเครื่องและค่าใช้จ่าย | Could | NFR-10 | — | ตรวจด้วยหลักฐานระยะ M/C (หัวข้อ 3–4) |

## 3. ผลของโมเดล (ระยะ M · C2)

| ตรวจ | ผลที่คาด (TEST-PLAN) | ผลจริง | ที่มา |
|---|---|---|---|
| TC-GPU-1 สคริปต์เทรน | `seed` 3764752060 · มี `lora_rank` epoch `batch_size` `learning_rate` `image_size` · log ทุก step/epoch · `train` ≤ 60 นาที | `seed` 3764752060 · `lora_rank` 16 · epoch 4 · batch 8 · lr 2e-4 · `image_size` 1280 · `gpus` 2 · `train-log.csv` 208 step (1–208) · `val-log.csv` 4 epoch · `train_seconds` 1,173.4 (19.6 นาที) | [train-config.json](results/train/train-config.json) · [train-log.csv](results/train/train-log.csv) · [val-log.csv](results/train/val-log.csv) · [model-card.json](results/train/model-card.json) |
| TC-GPU-2 สคริปต์วัดผล | 26 บรรทัดต่อไฟล์ · `request_id` พบใน `nginx_access.log` | `baseline_predictions.jsonl` 26 บรรทัด · `predictions.jsonl` 26 บรรทัด · `id` ไม่ซ้ำและครบตาม `manifest.csv` · `request_id` พบใน log 26/26 ทั้ง 2 ไฟล์ · error 0 · (ยิงตามลำดับ `ORDER` พร้อมกัน 4 คำขอ บรรทัดในไฟล์จึงเรียงตามเวลาที่ตอบเสร็จ) | [quality/](results/quality/) · [nginx_access.log](results/serving/nginx_access.log) |

| ตัวชี้วัด | Baseline | โมเดลที่เทรน | เป้าหมาย (US-20) |
|---|---:|---:|---|
| `acc_all` บน validation 50 ใบ | 100.0 | 100.0 | — |
| ชุดวัดผลลับ 26 ใบ | ผู้สอนคำนวณจากเฉลย | ผู้สอนคำนวณจากเฉลย | ≥ 80.0 และสูงกว่า Baseline ≥ 5.0 |

- ผู้ควบคุมเปิดภาพชุดลับทั้ง 26 ใบเทียบกับคำตอบด้วยตา: โมเดลที่เทรนตอบ 3 ช่องที่ให้คะแนนถูกทุกใบ และ Baseline ตอบ 3 ช่องนี้เหมือนกันทุกใบ ([COMPARE.md](results/train/COMPARE.md) หัวข้อ 2) → คาดว่าเกณฑ์ "≥ 80.0" ผ่าน แต่ "สูงกว่า Baseline ≥ 5.0" **ไม่ผ่าน** (ต่างกัน 0)
- ผลของการเทรนอยู่ที่ส่วนที่ไม่ให้คะแนน: `seller` ตรง 0 → 47/50 · `client` 0 → 48/50 · token ที่ตอบลดจาก 197 เป็น 128 · เวลาตอบลดจาก 3.68 เป็น 2.67 วินาที · `conf_pct` ใช้แยกใบที่น่าสงสัยได้ (Baseline ให้ 99 ทุกใบ)
- ไม่ปรับแต่งผลให้ดูดีกว่าความจริง · รายละเอียดและข้อเสนอรอบถัดไปอยู่ใน [COMPARE.md](results/train/COMPARE.md)

## 4. ผล Serving (ระยะ C · TC-GPU-3)

ที่มา: [summary.json](results/serving/summary.json) (คำนวณจาก [loadgen_raw.jsonl](results/serving/loadgen_raw.jsonl)) · รายละเอียดและคอขวดใน [SERVING.md](results/serving/SERVING.md) · E2E ใน [E2E.md](results/deploy/E2E.md)

SLO: p95 `ttft_ms` ≤ 3,000 ms · p5 `speed_tps` ≥ 15.0 token/วินาที · error rate < 1%

| แบบ | การตั้งค่า | ความจุ | ที่ความจุ: TTFT p95 · speed p5 · throughput · error |
|---|---|---:|---|
| c1 | vLLM 1 replica · GPU 0 · `--max-num-seqs 1` | **2** | 2,516 ms · 58.85 tok/s · 0.45 rps · 0% |
| c2 | vLLM 1 replica · GPU 0 · Continuous Batching `--max-num-seqs 256` | **64** | 165 ms · 23.33 tok/s · 11.98 rps · 0% |
| c3 | vLLM 2 replica (GPU 0 + GPU 1) · NGINX `least_conn` | **128** | 167 ms · 22.89 tok/s · 23.95 rps · 0% |

- อัตราส่วนความจุ c2 ÷ c1 = 32.0 · c3 ÷ c2 = 2.0 · ทุกขั้นของทุกแบบ error 0
- **Failover** (64 ผู้ใช้ · หยุด vLLM ของ GPU 1 ที่วินาที 30.0 · เปิดกลับวินาที 93.9): error ช่วง [0, 30) = 0 · [30, 40) = 31 (stream ขาดของคำขอที่ค้างบน GPU 1 ตอนหยุด) · [40, 90) = **0** → `pass: true` ([failover_timeline.json](results/serving/failover_timeline.json))
- **E2E** (C1): เว็บบนเครื่องผู้สอบโหมด GPU ส่ง 10 รายการแรกของ `ORDER` ได้สถานะครบ 10/10 (OK 8 · WARN 2) · `request_id` พบใน `nginx_access.log` 10/10 · ตอบจากทั้ง 2 GPU · [gpu-e2e.gif](evidence/gif/gpu-e2e.gif)
- ตรง TC-GPU-3: มีขั้น c1 c2 c3 และ Failover · ที่ความจุผ่านทั้ง 3 เงื่อนไขของ SLO · error [40, 90) = 0 → **ผ่าน**

## 5. สิ่งที่ยังไม่ผ่าน / ข้อจำกัด

| เรื่อง | ผลกระทบ | สถานะ |
|---|---|---|
| US-20 เกณฑ์ "สูงกว่า Baseline ≥ 5.0 จุด" บนชุดลับ | Baseline อ่าน 3 ช่องถูกอยู่แล้ว (validation 100.0 ทั้งคู่) การเทรนจึงเพิ่ม `acc_all` ไม่ได้ | คาดว่าไม่ผ่าน · ไม่แก้ด้วยการเลือกข้อมูลหรือแต่งผล · ข้อเสนอใน COMPARE.md |
| ระบุ `id` ที่โมเดลตอบผิด 3 ใบ (M4b) | ดูด้วยตาแล้วไม่พบใบที่ผิด | รายงานตามจริงว่าระบุไม่ได้ · ไม่เดา `id` |
| c1 ความจุ 2 | `--max-num-seqs 1` ทำให้คำขอที่ 3 ขึ้นไปต้องรอคิว TTFT จึงเกิน 3 วินาทีที่ N 4 | เป็นแบบอ้างอิงตามโจทย์ · c2/c3 แก้แล้ว |
| Failover ครั้งแรก (06:57 UTC) | หยุดที่ preflight เพราะเว็บยิงงานเข้ามาก่อน ทำให้ `least_conn` ส่งคำขอตรวจไป upstream เดียว · ไม่มีคำขอของการวัดถูกส่ง | รันใหม่ครั้งเดียวและผ่าน · บันทึกใน SERVING.md และ PROMPTS.md |
| ข้อสังเกต TC-SYS-6 | คุกกี้ที่คัดลอกไว้ก่อน logout ยังเรียก `/api/results` ได้ (JWT ไม่มีรายการเพิกถอน) | ไม่อยู่ใน Requirement ที่ต้องผ่าน · บันทึกไว้เป็นงานรอบถัดไป |

## 6. ข้อสรุปการส่งมอบ

ตาม Exit Criteria หัวข้อ 6.3 ของ [TEST-PLAN.md](test/TEST-PLAN.md) และผลใน [TEST-REPORT.md](test/TEST-REPORT.md) หัวข้อ 6 และ 9:

| # | เกณฑ์ | ผลจริง | ผล |
|---|---|---|---|
| E1 | ผลครบ 90/90 · TC-GPU 3/3 มีผล | 90/90 (PASS 90 หลังแก้สภาพแวดล้อม) · TC-GPU-1…3 = ผ่าน (หัวข้อ 3–4 ของเอกสารนี้) | ผ่าน |
| E2 | TC ขั้นต่ำหัวข้อ 9 ผ่าน 16/16 | 16/16 | ผ่าน |
| E3 | P1 ≥ 95% · ข้อไม่ผ่านจัดสาเหตุ 100% | P1 52/52 · ข้อไม่ผ่าน 1/1 จัดสาเหตุแล้ว | ผ่าน |
| E4 | เว็บผิดรุนแรงสูงที่ยังไม่รายงาน = 0 | 0 | ผ่าน |
| E5 | GIF 93/93 ตามเพดาน | 93/93 · ใหญ่สุด 1.58 MB · รวม 46.5 MB | ผ่าน |
| E6 | FR 24/24 · BR 16/16 มี TC | 24/24 · 16/16 · FR-21–24 ผ่านด้วย TC-GPU-1…3 | ผ่าน |
| E7 | ชุดเต็ม ≤ 20 นาที · 2 รอบเหมือนกัน 100% | 8.5 นาที · 92/92 | ผ่าน |
| E8 | BUG_MODE=1 จับได้ ≥ 3 กติกา | 3 (R1 · R3 · G6) | ผ่าน |

**ข้อสรุป: ส่งมอบระบบได้** · Exit Criteria ผ่านครบ 8/8 · เรื่อง Must มี Test Case ที่ผ่านครบทุกเรื่อง · Serving บน GPU ผ่าน SLO ที่ความจุที่รายงานและ Failover ผ่าน (`summary.json`)

**เงื่อนไขที่ผู้ใช้ต้องรับทราบ:** เกณฑ์ความแม่น US-20 ข้อ "สูงกว่า Baseline ≥ 5.0 จุด" คาดว่าไม่ผ่าน (ผลจริงขึ้นกับเฉลยของผู้สอน) · ระบบใช้งานได้ถูกต้องเท่ากันไม่ว่าใช้ Baseline หรือโมเดลที่เทรน · โมเดลที่เทรนให้ประโยชน์ด้านชื่อผู้ขาย/ผู้ซื้อ ความเร็ว และค่าความมั่นใจที่ใช้กับกติกาได้จริง
