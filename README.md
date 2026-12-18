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
| M | เทรนโมเดลบนเครื่องเช่า | ⬜ |
| C | Deploy และวัดผลบน GPU จริง | ⬜ |
| D | Verification (โหมดจำลอง) | ⬜ |
| E | ปิดงาน | ⬜ |

## 📂 เอกสาร

| ระยะ | ไฟล์ |
|---|---|
| A | [User Stories](hw/docs/USER-STORIES.md) · [Requirements](hw/docs/REQUIREMENTS.md) · [Design](hw/docs/DESIGN.md) · [Test Data](hw/docs/TEST-DATA.md) |
| B | [แผน](hw/plan/PLAN.md) · [รายงานแผนเทียบของจริง](hw/plan/REPORT.md) · [blocks.json](hw/plan/blocks.json) · [ทีม AI](hw/agent-team/board.md) · [ผลรวมระบบ](hw/app/INTEGRATION.md) |
| หลักฐานสด | branch [`evidence-live`](https://github.com/TP88x/cwn-id32-track-b/tree/evidence-live) |

## 🖥️ เปิดระบบโหมดจำลอง (ไม่ต้องใช้ GPU)

```bash
cd hw/app
cp .env.example .env
docker compose up -d --build
```

เปิด http://127.0.0.1:3430 · บัญชีทดสอบ `staff1` · `staff2` · `reviewer1` · `admin1` รหัสผ่าน `Hw-test-pass`

## ℹ️ หมายเหตุเรื่องเครื่องเช่า

งานนี้เช่า GPU บน **Modal** แทน Vast.ai ตามที่ผู้สอนอนุญาต (เงื่อนไขคือเทรนแบบ Multi GPU บนเครื่องเช่า) · หลักฐานที่โจทย์เขียนไว้สำหรับ Vast.ai ใช้ของ Modal ที่เทียบเท่ากัน รายละเอียดอยู่ในเอกสารระยะ E
