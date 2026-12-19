```text
แบบทดสอบจบการศึกษา Teaching CWN

ชื่อ-นามสกุล: ถาวร จตุวัฒน์
รหัสพนักงาน: 33761
เลขผู้สอบ: 32
repository นี้: แทร็ก B ข้อ 3 InvoiceFlow

แทร็ก A: ข้อ 1 RoadCount
github.com/TP88x/cwn-id32-track-a

แทร็ก B: ข้อ 3 InvoiceFlow
github.com/TP88x/cwn-id32-track-b
```

| | repository | |
|---|---|---|
| **แทร็ก A** · ข้อ 1 RoadCount | [github.com/TP88x/cwn-id32-track-a](https://github.com/TP88x/cwn-id32-track-a) | |
| **แทร็ก B** · ข้อ 3 InvoiceFlow | [github.com/TP88x/cwn-id32-track-b](https://github.com/TP88x/cwn-id32-track-b) | 📍 repository นี้ |

---

## 🧾 InvoiceFlow · อ่านใบแจ้งหนี้และตรวจยอด

อัปโหลดภาพใบแจ้งหนี้เป็นชุด → โมเดลอ่านเลขที่ วันที่ ผู้ขาย ผู้ซื้อ และยอดเงิน → เว็บตรวจว่ายอดลงตัว `OK` · `WARN` · `ALERT` · `INVALID` → ผู้จัดการบัญชีแก้ผลได้ → รายงานรายวันแยกแผนก

| เรื่อง | ค่า |
|---|---|
| โมเดล | `Qwen/Qwen3-VL-2B-Instruct` + LoRA (Baseline = โมเดลเดียวกันที่ไม่ใส่ adapter) |
| Dataset | [`katanaml-org/invoices-donut-data-v1`](https://huggingface.co/datasets/katanaml-org/invoices-donut-data-v1) · train 425 · validation 50 · ไม่ใช้ split `test` |
| ป้ายเครื่อง · SEED | `hw-32b-xp4xcb` · `3764752060` |
| เครื่องเช่า | Modal · 1 เครื่อง × NVIDIA L4 2 ใบ (ใบละ 24 GB) |
| Serving | vLLM 1 replica ต่อ GPU + Continuous Batching หลัง NGINX `least_conn` + Failover |
| ตัวชี้วัดหลัก | `acc_all` บนชุดวัดผลลับ 26 ใบ · เป้าหมาย ≥ 80.0 และดีกว่า Baseline ≥ 5.0 |
| SLO | p95 ของ `ttft_ms` ≤ 3,000 ms · p5 ของ `speed_tps` ≥ 15.0 · error rate < 1% |

## 🧭 ภาพรวมระบบ

```mermaid
flowchart LR
  subgraph local["เครื่องเรา · docker compose"]
    U["เบราว์เซอร์"] --> W["เว็บ Next.js :3430"]
    W <--> DB[("PostgreSQL · Outbox")]
    DB <--> D["Dispatcher"]
  end
  subgraph gpu["Modal Sandbox · hw-32b-xp4xcb"]
    N["NGINX :8080 · least_conn"]
    N --> G0["GPU 0 · vLLM :8001"]
    N --> G1["GPU 1 · vLLM :8002"]
  end
  D -- "HTTP + API key" --> N
```

## 📋 สถานะงาน

| ระยะ | งาน | สถานะ |
|---|---|---|
| A | Requirement และ Design | ✅ เสร็จ · [docs/](hw/docs/) |
| B | Planning และ Build (ทีม AI) | ✅ เสร็จ · 13 บล็อก · [plan/](hw/plan/) · [app/](hw/app/) |
| M | เทรนโมเดลบนเครื่องเช่า | ✅ เสร็จ · [results/train/](hw/results/train/) · [COMPARE](hw/results/train/COMPARE.md) |
| C | Deploy และวัดผลบน GPU จริง | ✅ เสร็จ · [E2E](hw/results/deploy/E2E.md) · [SERVING](hw/results/serving/SERVING.md) |
| D | Verification (โหมดจำลอง) | ✅ เสร็จ · [TEST-REPORT](hw/test/TEST-REPORT.md) · [BUG-HUNT](hw/test/BUG-HUNT.md) |
| E | ปิดงาน | ✅ เสร็จ · [DELIVERY](hw/DELIVERY.md) · [cost.md](hw/results/cost.md) |

## 📂 เอกสาร

| ระยะ | ไฟล์ |
|---|---|
| A | [User Stories](hw/docs/USER-STORIES.md) · [Requirements](hw/docs/REQUIREMENTS.md) · [Design](hw/docs/DESIGN.md) · [Test Data](hw/docs/TEST-DATA.md) |
| B | [แผน](hw/plan/PLAN.md) · [รายงานแผนเทียบของจริง](hw/plan/REPORT.md) · [blocks.json](hw/plan/blocks.json) · [ทีม AI](hw/agent-team/board.md) · [ผลรวมระบบ](hw/app/INTEGRATION.md) |
| M · C | [COMPARE](hw/results/train/COMPARE.md) · [E2E](hw/results/deploy/E2E.md) · [SERVING](hw/results/serving/SERVING.md) · [summary.json](hw/results/serving/summary.json) · [คำตอบรายขั้น](hw/results/answers/) |
| D | [Charters](hw/test/CHARTERS.md) · [Exploration](hw/test/EXPLORATION.md) · [Test Plan](hw/test/TEST-PLAN.md) · [Plan Review](hw/test/PLAN-REVIEW.md) · [Test Report](hw/test/TEST-REPORT.md) · [Bug Hunt](hw/test/BUG-HUNT.md) |
| E | [รายงานส่งมอบ](hw/DELIVERY.md) · [ค่าใช้จ่าย](hw/results/cost.md) · [พรอมต์ทั้งหมด](hw/PROMPTS.md) |
| หลักฐานสด | branch [`evidence-live`](https://github.com/TP88x/cwn-id32-track-b/tree/evidence-live) |

## 🖥️ เปิดระบบโหมดจำลอง (ไม่ต้องใช้ GPU)

```bash
cd hw/app
cp .env.example .env
docker compose up -d --build
```

เปิด http://127.0.0.1:3430 · บัญชีทดสอบ `staff1` · `staff2` · `reviewer1` · `admin1` รหัสผ่าน `Hw-test-pass`

## ℹ️ หมายเหตุเรื่องเครื่องเช่า

งานนี้เช่า GPU บน **Modal** แทน Vast.ai ตามที่ผู้สอนอนุญาต (เงื่อนไขคือเทรนแบบ Multi GPU บนเครื่องเช่า) · หลักฐานที่โจทย์เขียนไว้สำหรับ Vast.ai ใช้ของ Modal ที่เทียบเท่ากัน ตามตารางนี้ (ชื่อไฟล์คงตามโจทย์)

| โจทย์ (Vast.ai) | ที่ใช้จริง (Modal) |
|---|---|
| label ของ instance | ชื่อ App และชื่อ Sandbox = `hw-32b-xp4xcb` |
| instance id | Sandbox id (`sb-…`) · `recorder.py` รันด้วย `--instance-id <sandbox id>` โดยไม่แก้ไฟล์ |
| เครื่อง 1 เครื่อง GPU 2 ใบ | Sandbox 1 ตัว `gpu="L4:2"` เปิดต่อเนื่องครั้งเดียวตั้งแต่ระยะ M ถึงจบระยะ C |
| `vast_instance_start.json` · `vast_instance_end.json` | ข้อมูล Sandbox จาก Modal API ตอนเปิดและก่อนปิด (ไม่มี token หรือ key) |
| `instances_empty.txt` | รายการ Sandbox ที่ยังทำงานของ App หลังปิด (ว่าง) |
| `vast_billing.csv` | `modal billing report` รายชั่วโมงของ App นี้ (กรองเฉพาะ App ของข้อนี้ เพราะ workspace ใช้ร่วมกับผู้อื่น) |
| `vast_backcheck.mp4` | วิดีโอหน้า Usage (ค่าใช้จ่ายของ App นี้) และหน้า Apps ที่ไม่มีเครื่องทำงาน · เบลออีเมลและยอดเครดิต |
| `/proc/driver/nvidia` ใน heartbeat | Sandbox ไม่มีไฟล์นี้ recorder จึงบันทึก `{}` · ข้อมูล GPU มาจาก `nvidia-smi` |

`submission.json` อ้าง `hw_final_commit` เป็น commit งานล่าสุดก่อน commit ที่เพิ่ม `submission.json` เอง (ไฟล์ใส่รหัส commit ของตัวเองไม่ได้) · commit ของ tag `hw-final` ต่างจากค่านั้นเพียงไฟล์ `submission.json`
