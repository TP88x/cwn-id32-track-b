# Design · InvoiceFlow (แทร็ก B · ข้อ 3)

ที่มา: [REQUIREMENTS.md](REQUIREMENTS.md) · [USER-STORIES.md](USER-STORIES.md) · ป้ายเครื่อง `STUDENT_TAG` = `hw-32b-xp4xcb` · seed = 3764752060

## 1. ภาพรวม

ระบบมี 2 ฝั่งที่คุยกันด้วย HTTP โดยตรง ไม่มีโบรกเกอร์ข้อความ

- **เครื่องเรา** (`docker compose` ใน `hw/app/`): เว็บ Next.js ที่มี Dispatcher อยู่ใน process เดียวกัน · PostgreSQL ที่เป็นทั้งฐานข้อมูลและคิวงาน (Outbox) · โหมดจำลองมี NGINX และ mock-ai 2 ตัวด้วย
- **เครื่องที่เช่า** (Modal Sandbox 1 เครื่อง · NVIDIA L4 2 ใบ ใบละ 24 GB): NGINX พอร์ต 8080 และ vLLM 1 replica ต่อ GPU · เปิดพอร์ต 8080 ออกมาด้วย tunnel แบบ HTTPS ของ Modal
- เครื่องที่เช่าเรียกกลับมาหาเครื่องเราไม่ได้ Dispatcher จึงเป็นฝ่ายเรียก NGINX เสมอ · **กติกาคิดที่เว็บ** ฝั่ง GPU ส่งกลับเฉพาะคำตอบของโมเดล

```mermaid
flowchart LR
    subgraph LOCAL["เครื่องเรา docker compose"]
        BR["เบราว์เซอร์"] -->|"HTTP 3430"| WEB["web Next.js พอร์ต 3430"]
        WEB --> DB[("db PostgreSQL Outbox")]
        DSP["Dispatcher ใน process ของ web"] --> DB
        NGM["nginx โหมดจำลอง least_conn"]
        MK0["mock-ai-0 พอร์ต 8001"]
        MK1["mock-ai-1 พอร์ต 8002"]
        NGM --> MK0
        NGM --> MK1
    end
    subgraph RENT["เครื่องที่เช่า Modal Sandbox L4 x 2"]
        NGG["NGINX พอร์ต 8080 ตรวจ API key least_conn"]
        V0["vLLM GPU 0 พอร์ต 8001"]
        V1["vLLM GPU 1 พอร์ต 8002"]
        NGG --> V0
        NGG --> V1
    end
    DSP -->|"AI_MODE=mock"| NGM
    DSP -->|"AI_MODE=gpu ผ่าน tunnel HTTPS พร้อม API key"| NGG
```

### 1.1 ส่วนประกอบ

| ส่วน | ที่อยู่ | หน้าที่ |
|---|---|---|
| `web` | container Node 20 · Next.js 15 App Router · พอร์ต 3430 | หน้าจอทั้งหมด · API · ตรวจ G1 G2 G3 G6 · แปลงคำตอบเป็น `answer` · คิดสถานะ R1–R4 G7 · รายงาน · `/telemetry` |
| Dispatcher | ใน process ของ `web` เริ่มจาก `instrumentation.ts` | worker `DISPATCH_CONCURRENCY` ตัว (ค่าเริ่มต้น 8) หยิบงานตาม G4 · ส่ง HTTP · ลองซ้ำ G5 · บันทึกผล |
| `db` | `postgres:16` | ตาราง `users` `batches` `items` `attempts` `overrides` `dispatcher_state` · migrate และ seed ตอนเว็บเริ่ม |
| `nginx` (โหมดจำลอง) | `nginx:1.27-alpine` พอร์ตภายใน 8080 | `least_conn` · Passive Failover · `log_format hw` · ล็อกที่ `hw/app/logs/` |
| `mock-ai-0` · `mock-ai-1` | Node 20 http server พอร์ต 8001 · 8002 | ตอบตาม API contract เดียวกับ vLLM โดยใช้ชื่อไฟล์ |
| NGINX (เครื่องเช่า) | พอร์ต 8080 (พอร์ตเดียวที่เปิดออก) | ตรวจ API key · `least_conn` · Passive Failover · `X-Request-Id` · `X-Upstream` · ล็อกลง `/root/hw/results/serving/` |
| vLLM ×2 | GPU 0 พอร์ต 8001 (`CUDA_VISIBLE_DEVICES=0`) · GPU 1 พอร์ต 8002 (`CUDA_VISIBLE_DEVICES=1`) | `Qwen/Qwen3-VL-2B-Instruct` + LoRA `invoiceflow-lora` · Continuous Batching |

NGINX ถือว่าพอร์ต 8001 เป็นกลุ่ม GPU 0 และพอร์ต 8002 เป็นกลุ่ม GPU 1 ทั้งโหมดจำลองและโหมด GPU หน้า `/telemetry` จึงจับกลุ่มจากพอร์ตได้แบบเดียวกัน

## 2. ข้อมูล (PostgreSQL)

```mermaid
erDiagram
    users ||--o{ batches : "ส่ง"
    batches ||--|{ items : "มี"
    items ||--o{ attempts : "ส่งไปอ่าน"
    items ||--o{ overrides : "ถูกแก้"
    users ||--o{ overrides : "แก้ผล"
    users {
        int id PK
        text username UK
        text password_hash
        text role "staff reviewer admin"
        text unit "U1 U2 หรือว่าง"
    }
    batches {
        uuid id PK
        int user_id FK
        text unit
        boolean urgent
        int n_items
        timestamptz created_at
    }
    items {
        uuid id PK
        bigint qid UK "ลำดับที่รับ"
        uuid batch_id FK
        text unit
        boolean urgent
        text item_label "data-item"
        bytea file
        int width
        int height
        text status
        text model_status "data-original-status"
        bigint seq "data-seq"
        int attempts "0 ถึง 3"
        text upstream "data-upstream"
        text request_id "data-request-id"
        jsonb raw
        jsonb answer
        text error
        timestamptz created_at
        timestamptz picked_at
        timestamptz finished_at
    }
    attempts {
        bigint id PK
        uuid item_id FK
        int n "ครั้งที่ 1 ถึง 3"
        text upstream "ค่า X-Upstream"
        text upstream_status "ค่า X-Upstream-Status"
        text request_id
        int http_status "0 เมื่อเชื่อมต่อไม่ได้"
        int latency_ms
        text error
        timestamptz at
    }
    overrides {
        bigint id PK
        uuid item_id FK
        text old_status
        text new_status
        text reason
        int user_id FK
        timestamptz at
    }
    dispatcher_state {
        int id PK "แถวเดียว id 1"
        boolean paused
        int consecutive_urgent
        bigint next_seq
    }
```

- `status`: `QUEUED` · `PROCESSING` · `OK` · `WARN` · `ALERT` · `INVALID` · `ERROR` · `status` คือสถานะหลังแก้ (`data-status`) · `model_status` คือสถานะแรกที่ระบบคิดและไม่เปลี่ยนอีก (`data-original-status`)
- `qid` (`bigserial`) ให้ลำดับการรับที่แน่นอนแม้รายการในชุดเดียวกันมี `created_at` เท่ากัน
- ดัชนี: `items(status, urgent, qid)` สำหรับการหยิบ · `items(unit, created_at)` สำหรับหน้าผลและรายงาน
- seed 4 บัญชี (`staff1` U1 · `staff2` U2 · `reviewer1` · `admin1`) รหัสผ่าน `Hw-test-pass` เก็บเป็น bcrypt · seed เฉพาะเมื่อ `AI_MODE=mock`

## 3. ลำดับการทำงานของ 1 ชุด

```mermaid
sequenceDiagram
    actor S as ผู้ส่งงาน
    participant W as เว็บ Next.js
    participant DB as PostgreSQL Outbox
    participant D as Dispatcher
    participant N as NGINX least_conn
    participant G as vLLM GPU 0 หรือ GPU 1
    S->>W: POST /api/batches ภาพ 1-30 ไฟล์ และธงด่วน
    W->>W: ตรวจ G1 G2 G3
    W->>DB: advisory lock แล้วนับ P ตรวจ G6
    alt ผิดกติกา
        W-->>S: 400 หรือ 429 พร้อม Retry-After และไม่บันทึกรายการใด
    else ผ่าน
        W->>DB: INSERT batches และ items สถานะ QUEUED
        W-->>S: 201 รับแล้ว
    end
    loop จนคิวว่าง
        D->>DB: ล็อก dispatcher_state เลือกกลุ่มตาม G4 แล้วหยิบด้วย SKIP LOCKED
        DB-->>D: รายการถัดไป สถานะ PROCESSING พร้อม seq
        D->>N: POST /v1/chat/completions พร้อม API key
        N->>G: ส่งต่อด้วย least_conn
        G-->>N: ข้อความ JSON และ logprobs
        N-->>D: 200 พร้อม X-Request-Id และ X-Upstream
        Note over D,N: ไม่สำเร็จลองซ้ำได้รวม 3 ครั้งตาม G5
        D->>D: แปลงเป็น answer แล้วคิด R1-R4 และ G7
        D->>DB: บันทึก answer raw status attempts
    end
    S->>W: เปิด /results
    W->>DB: อ่านรายการของหน่วยงานตัวเอง
    W-->>S: result-row พร้อม data-status
```

## 4. สถานะของรายการ

```mermaid
stateDiagram-v2
    [*] --> QUEUED : รับชุดที่ผ่าน G1 G2 G3 G6
    QUEUED --> PROCESSING : Dispatcher หยิบตาม G4 และได้ seq
    PROCESSING --> PROCESSING : ล้มเหลว ลองใหม่เมื่อ attempts น้อยกว่า 3
    PROCESSING --> INVALID : R4
    PROCESSING --> ALERT : R1 หรือ R3 ขาดตั้งแต่ 2 ช่อง
    PROCESSING --> WARN : R2 หรือ R3 ขาด 1 ช่อง
    PROCESSING --> OK : ไม่ติดกติกาใด
    PROCESSING --> ERROR : ล้มเหลวครบ 3 ครั้ง
    state "แก้ผลโดยผู้ตรวจทาน G8" as OVERRIDE
    OK --> OVERRIDE
    WARN --> OVERRIDE
    ALERT --> OVERRIDE
    INVALID --> OVERRIDE
    ERROR --> OVERRIDE
    OVERRIDE --> OK : สถานะใหม่
    OVERRIDE --> WARN : สถานะใหม่
    OVERRIDE --> ALERT : สถานะใหม่
    OVERRIDE --> INVALID : สถานะใหม่
```

- ลูกศรจาก `PROCESSING` ไปสถานะสุดท้ายใช้ลำดับ G7 (`INVALID` > `ALERT` > `WARN` > `OK`) เมื่อเข้าหลายกติกา
- การแก้ผลเปลี่ยนเฉพาะ `status` · `model_status` คงเดิม · สถานะใหม่เลือกได้ `OK` `WARN` `ALERT` `INVALID`
- รายการ `ERROR` ส่งใหม่ได้โดยผู้ส่งงานส่งไฟล์นั้นเป็นชุดใหม่ (เกิดรายการใหม่)

## 5. API contract · Dispatcher ↔ NGINX

ใช้ชุดเดียวกันทั้งโหมดจำลองและโหมด GPU · ต่างกันที่ `AI_BASE_URL` เท่านั้น

| เรื่อง | ค่า |
|---|---|
| ปลายทาง | `POST {AI_BASE_URL}/v1/chat/completions` (OpenAI-compatible ของ vLLM) · โหมดจำลอง `AI_BASE_URL=http://nginx:8080` · โหมด GPU = URL ของ tunnel ของ Modal |
| header ขาไป | `Authorization: Bearer <AI_API_KEY>` · `Content-Type: application/json` · `X-Item-Id: <uuid ของรายการ>` · `X-Item-Name: <ชื่อไฟล์เดิม>` · `X-Attempt: <1–3>` (vLLM ไม่ใช้ 3 header หลัง · mock ใช้) |
| body | ดูตัวอย่างด้านล่าง · `model` = `invoiceflow-lora` (โมเดลที่เทรน) หรือ `Qwen/Qwen3-VL-2B-Instruct` (Baseline) |
| ภาพ | ย่อให้ด้านยาว 1,280 px คงสัดส่วน (`image_size` = 1280) แล้วเข้ารหัส JPEG quality 90 เป็น data URL · ใช้ค่าเดียวกันตอนเทรน ตอนวัดผล และตอน Serving |
| timeout | 60 วินาทีต่อครั้ง |
| header ขากลับ | `X-Request-Id` (32 ตัวอักษรฐาน 16 ของ NGINX) · `X-Upstream` (`$upstream_addr` เช่น `127.0.0.1:8002` หรือ `127.0.0.1:8002, 127.0.0.1:8001` เมื่อ NGINX ลองตัวถัดไป) · `X-Upstream-Status` (`$upstream_status`) |
| สำเร็จ | HTTP 200 และ `choices[0].message.content` แปลงเป็น JSON ที่มี 7 ช่องได้ |
| ไม่สำเร็จ | HTTP ไม่ใช่ 200 · เกิน 60 วินาที · เชื่อมต่อไม่ได้ · JSON แปลงไม่ได้ → นับเป็น 1 ครั้งที่ล้มเหลวของ G5 |

ตัวอย่างคำขอ (ย่อ data URL)

```json
{
  "model": "invoiceflow-lora",
  "temperature": 0,
  "max_tokens": 256,
  "logprobs": true,
  "top_logprobs": 1,
  "stream": false,
  "messages": [
    {"role": "system", "content": "<system prompt จาก results/train/prompt.md>"},
    {"role": "user", "content": [
      {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64,/9j/4AAQ..."}},
      {"type": "text", "text": "Read this invoice and return the JSON object."}
    ]}
  ]
}
```

ตัวอย่างคำตอบ (ย่อ)

```json
{
  "id": "chatcmpl-7c1e",
  "model": "invoiceflow-lora",
  "choices": [{
    "index": 0,
    "message": {"role": "assistant", "content": "{\"invoice_no\": \"40378170\", \"invoice_date\": \"10/15/2012\", \"seller\": \"Patel, Thompson and Montgomery\", \"client\": \"Jackson, Odonnell and Jackson\", \"net\": \"$ 8 250,00\", \"vat\": \"$ 575,67\", \"gross\": \"$ 8 825,67\"}"},
    "logprobs": {"content": [{"token": "{\"", "logprob": -0.0001, "top_logprobs": [{"token": "{\"", "logprob": -0.0001}]}]},
    "finish_reason": "stop"
  }],
  "usage": {"prompt_tokens": 1187, "completion_tokens": 96, "total_tokens": 1283}
}
```

### 5.1 system prompt (ร่าง · ฉบับจริงอยู่ที่ `results/train/prompt.md`)

```text
You read invoice images. Return exactly one JSON object and nothing else, with these keys in this order:
invoice_no, invoice_date, seller, client, net, vat, gross.
Copy each value exactly as printed on the invoice. net, vat and gross are the summary totals
(total net worth, total VAT, total gross worth) copied as printed, including the $ sign.
Use null for a value you cannot read.
```

### 5.2 การแปลงคำตอบเป็น `answer` (ทำที่เว็บ และใช้กติกาเดียวกันในสคริปต์วัดผล)

1. `text` = `choices[0].message.content` · แปลงเป็น JSON ไม่ได้ หรือขาดช่องใดใน 7 ช่อง → ครั้งนั้นล้มเหลว (DC-4)
2. `invoice_no` `invoice_date` `seller` `client`: ตัดช่องว่างหัวท้าย · ว่างหรือ `null` → `null` (DC-2)
3. `net` `vat` `gross` → `net_c` `vat_c` `gross_c` ตาม DC-1: ตัด `$` และช่องว่าง → `,` เป็นจุด → คูณ 100 ปัดครึ่งขึ้น (คำนวณจากข้อความด้วยจำนวนเต็ม) · แปลงไม่ได้ → `null`
4. `conf_pct` (DC-3): ต่อ `logprobs.content[*].token` เป็นข้อความเดียว · หาช่วงตัวอักษรของค่า `gross` ด้วย regex `"gross"\s*:\s*("(?:[^"\\]|\\.)*"|null)` (ค่าที่เป็นข้อความใช้เฉพาะตัวอักษรในเครื่องหมายคำพูด) · เลือก token ที่ทับช่วงนั้น · `raw.logprobs` = รายการ `{token, logprob}` ของ token เหล่านั้นตามลำดับ · `conf_pct` = ⌊exp(Σ logprob) × 100⌋
5. `raw` = `{"text", "logprobs", "completion_tokens"}` · `answer` = `{"invoice_no", "invoice_date", "seller", "client", "net_c", "vat_c", "gross_c", "conf_pct"}`

## 6. Outbox และ Dispatcher

### 6.1 การรับชุดและ G3 (ชุดด่วน ≤ 5)

`POST /api/batches` (multipart: `files[]` · `urgent`) ตรวจตามลำดับ แล้วปฏิเสธทั้งชุดเมื่อผิดข้อแรกที่เจอ โดยยังไม่เขียนฐานข้อมูล

1. G12: ต้องเป็นผู้ส่งงาน (ผู้ตรวจทานและผู้ดูแลระบบได้ 403)
2. G1: จำนวนไฟล์ 1–30 → ไม่ผ่านตอบ 400
3. **G3: `urgent=true` และจำนวนไฟล์ > 5 → 400** (`BUG_MODE` ไม่แตะข้อนี้)
4. G2: ทุกไฟล์ ≤ 5,242,880 ไบต์ และ magic bytes เป็น JPEG (`FF D8 FF`) หรือ PNG (`89 50 4E 47`) → ไม่ผ่านตอบ 400 · อ่านกว้างและสูงจาก header ของภาพเก็บไว้
5. G6 (หัวข้อ 6.4) แล้ว INSERT ใน transaction เดียวกัน

ชุดด่วนบันทึก `urgent = true` ทุกรายการ จึงแสดง `data-urgent="true"` และเข้าคิวกลุ่มด่วนของ G4

### 6.2 G4 · การหยิบงาน 4 : 1

worker ทุกตัวหยิบงานผ่านฟังก์ชันเดียวที่ทำใน transaction เดียว และล็อกแถว `dispatcher_state` ไว้ตลอด การหยิบจึงเรียงกันทีละรายการแม้มีหลาย worker และ `seq` ไม่ซ้ำและไม่ข้าม

```sql
BEGIN;
SELECT paused, consecutive_urgent, next_seq FROM dispatcher_state WHERE id = 1 FOR UPDATE;
-- paused = true → COMMIT แล้วไม่หยิบ
SELECT EXISTS (SELECT 1 FROM items WHERE status = 'QUEUED' AND urgent)     AS has_u,
       EXISTS (SELECT 1 FROM items WHERE status = 'QUEUED' AND NOT urgent) AS has_n;
-- กลุ่มที่หยิบ = ด่วน เมื่อ has_u และ (consecutive_urgent < 4 หรือ ไม่ has_n)
--             = ปกติ เมื่อ has_n และไม่ตรงเงื่อนไขข้างบน · ไม่มีทั้งคู่ → ไม่หยิบ
SELECT id FROM items WHERE status = 'QUEUED' AND urgent = :pick_urgent
 ORDER BY qid LIMIT 1 FOR UPDATE SKIP LOCKED;
UPDATE items SET status = 'PROCESSING', seq = :next_seq, picked_at = now() WHERE id = :id;
UPDATE dispatcher_state
   SET next_seq = next_seq + 1,
       consecutive_urgent = CASE WHEN :pick_urgent THEN consecutive_urgent + 1 ELSE 0 END
 WHERE id = 1;
COMMIT;
```

- ด่วนติดกัน 3 → `consecutive_urgent` = 3 < 4 → หยิบด่วนต่อได้ · ด่วนติดกัน 4 และมีปกติรอ → หยิบปกติ แล้วตัวนับกลับเป็น 0 · ไม่มีปกติรอ → หยิบด่วนต่อได้ไม่จำกัด
- กลุ่มเดียวกันเรียงตาม `qid` (ลำดับที่รับ)
- ตัวอย่าง V9 (หยุด Dispatcher → ปกติ 10 · ด่วน 5 + 5 → เปิด): ลำดับ `seq` = ด 1–4 · ป 5 · ด 6–9 · ป 10 · ด 11–12 · ป 13 เป็นต้นไป → ไม่มีด่วนติดกันเกิน 4 และด่วนทั้ง 10 รายการถูกหยิบก่อนปกติรายการที่ 3
- `seq` ให้ครั้งเดียวตอนหยิบครั้งแรก การลองซ้ำของ G5 ทำในการหยิบครั้งเดียวกัน จึงไม่ได้ `seq` ใหม่
- `POST /api/test/dispatcher {"paused": true|false}` เปลี่ยน `dispatcher_state.paused` · worker ที่กำลังส่งอยู่ทำรายการนั้นจนจบ

### 6.3 G5 · ลองซ้ำรวมไม่เกิน 3 ครั้ง

worker ที่หยิบรายการได้เป็นผู้ส่งจนจบ

```text
for n in 1..3:
    ส่งคำขอ (timeout 60 s · header X-Attempt: n) → บันทึกแถว attempts และ items.attempts = n
    สำเร็จ (HTTP 200 และแปลง JSON ได้) → เก็บ raw answer upstream request_id
                                         → คิด R1–R4 + G7 → status = model_status = ผล · หยุด
    ไม่สำเร็จ → รอ 500 ms แล้วลองครั้งถัดไป
ครบ 3 ครั้ง → status = model_status = ERROR · answer = null · error = สาเหตุของครั้งสุดท้าย
```

- ไม่มีครั้งที่ 4 เพราะวงวนจบที่ 3 และ `items.attempts` มีข้อจำกัด `CHECK (attempts BETWEEN 0 AND 3)`
- ถ้าเว็บถูกปิดระหว่างที่รายการเป็น `PROCESSING` ตอนเริ่มใหม่ รายการที่ `attempts` < 3 กลับเป็น `QUEUED` · ที่ครบ 3 เป็น `ERROR`
- mock ใช้ `X-Attempt` ตัดสิน `fail2` จึงได้ผลเหมือนกันไม่ว่า NGINX ส่งครั้งไหนไป mock ตัวไหน · HTTP 500 จาก upstream ไม่ทำให้ NGINX ลองตัวถัดไป (`proxy_next_upstream` มีแค่ `error timeout`) จึงนับ 1 ครั้งต่อ 1 คำขอของ Dispatcher

### 6.4 G6 · เพดาน 429

```sql
BEGIN;
SELECT pg_advisory_xact_lock(6006);           -- ชุดปกติที่ส่งพร้อมกันนับ P ทีละชุด
SELECT count(*) AS p FROM items WHERE NOT urgent AND status IN ('QUEUED', 'PROCESSING');
-- p + n > 200 → ROLLBACK · ตอบ 429 · Retry-After = max(60, ceil((p + n - 200) / 8) * 60)
INSERT INTO batches ...; INSERT INTO items ...;   -- status = 'QUEUED'
COMMIT;
```

- ชุดด่วนข้ามขั้นนี้ทั้งหมด (ไม่นับและไม่ถูกปฏิเสธ)
- คำตอบ 429: header `Retry-After: <วินาที>` และ body `{"error": "queue_full", "retry_after": 60, "pending": p}` · หน้า `/submit` แสดงใน `submit-error` ว่าให้รอกี่วินาที
- `telemetry-pending` แสดงค่า P เดียวกัน

## 7. กติกาสถานะ (ฟังก์ชันเดียว ใช้ทั้ง 2 โหมด)

```text
evaluate(answer):
    if gross_c is null or gross_c <= 0: return INVALID                     # R4
    level = OK
    if net_c, vat_c, gross_c ไม่เป็น null และ |net_c + vat_c - gross_c| > 1: level = ALERT      # R1
    if gross_c >= 1_000_000: level = max(level, WARN)                       # R2
    M = จำนวน null ใน invoice_no invoice_date seller client
    if M >= 2: level = ALERT elif M == 1: level = max(level, WARN)          # R3
    return level                                                            # G7: INVALID > ALERT > WARN > OK
```

ผลจากฟังก์ชันนี้ใช้กับทั้งหน้าเว็บ (`data-status`) และสคริปต์วัดผล · หน้า `/results` แสดงเหตุผลที่ติด เช่น "R1 ต่าง 2 เซนต์" · "R3 ขาด 1 ช่อง: invoice_no"

`BUG_MODE=1` เปลี่ยนเฉพาะ 3 จุดใน [BUGS-SECRET.md](BUGS-SECRET.md)

## 8. หน้าเว็บและ API ภายใน

| Method | Path | สิทธิ์ | ทำอะไร |
|---|---|---|---|
| POST | `/api/auth/login` | ทุกคน | ตรวจรหัสผ่าน ตั้งคุกกี้เซสชัน |
| POST | `/api/auth/logout` | ผู้ที่เข้าสู่ระบบ | ลบคุกกี้ |
| POST | `/api/batches` | ผู้ส่งงาน | รับชุดตามหัวข้อ 6.1 · 201 / 400 / 403 / 429 |
| GET | `/api/results` | ผู้ส่งงาน (เฉพาะหน่วยงาน) · ผู้ตรวจทาน | รายการทั้งหมด ใหม่อยู่บน |
| GET | `/api/results/{id}/image` | ผู้ที่เห็นรายการนั้น | ภาพต้นฉบับ |
| POST | `/api/results/{id}/override` | ผู้ตรวจทาน | แก้ผลตาม G8 · 200 / 400 / 403 |
| GET | `/api/report?date=YYYY-MM-DD` | ผู้ตรวจทาน | แถวต่อหน่วยงาน |
| GET | `/api/report/csv?date=YYYY-MM-DD` | ผู้ตรวจทาน | ไฟล์ CSV ตาม G11 |
| GET | `/api/telemetry` | ผู้ดูแลระบบ | P และแถว upstream |
| GET | `/api/health` | ทุกคน | `{"status":"ok"}` |
| POST | `/api/test/reset` · `/api/test/dispatcher` | `X-Test-Key` | หัวข้อ 11.3 |

- เซสชัน: คุกกี้ httpOnly · SameSite=Lax · ลงลายเซ็น HMAC ด้วย `SESSION_SECRET` (ไม่กำหนดใน `.env` จะสุ่มตอนเริ่ม)
- หน้า: `/login` · `/submit` (ผู้ส่งงาน) · `/results` (ผู้ส่งงาน · ผู้ตรวจทาน) · `/report` (ผู้ตรวจทาน) · `/telemetry` (ผู้ดูแลระบบ) · เข้าหน้าที่ไม่มีสิทธิ์ → redirect `/login`
- `/report`: วันของรายการ = `(created_at AT TIME ZONE 'Asia/Bangkok')::date` · นับเฉพาะสถานะสุดท้าย · อัตราปกติด้วยจำนวนเต็ม `tenths = floor((ok × 2000 + d) ÷ (2 × d))` เมื่อ d = OK + WARN + ALERT > 0 · `data-alert = red` เมื่อ `tenths < 800` · แสดง `U1` และ `U2` เสมอแม้ไม่มีรายการ (`NA`)
- `/telemetry`: แถว upstream มาจากตาราง `attempts` ตั้งแต่ reset · ค่าใน `X-Upstream` ที่คั่นด้วยจุลภาค ตัวท้ายคือตัวที่ตอบ ตัวก่อนหน้าคือตัวที่ NGINX ติดต่อไม่ได้ · `data-count` = จำนวนคำตอบ HTTP ที่ได้จาก upstream นั้นตั้งแต่ reset · `data-state = down` เมื่อคำขอล่าสุดที่ส่งไป upstream นั้นล้มเหลว (ติดต่อไม่ได้ · NGINX ตอบ 502/504 แทน · หรือ upstream ตอบไม่ใช่ 200) หรือไม่มีคำตอบจาก upstream นั้นใน 30 วินาทีล่าสุดขณะที่ upstream อื่นมี · นอกนั้น `up` · หน้า refresh ทุก 2 วินาที
- `build-stamp`: `STUDENT_TAG` · `AI_MODE` · รหัส commit แบบสั้น (อ่านจาก `.git` ของ repository ที่ mount แบบอ่านอย่างเดียว) · เวลา UTC ของเซิร์ฟเวอร์ · โหมด GPU เพิ่ม `AI_INSTANCE_ID` (sandbox id ของ Modal)

## 9. ฝั่งเครื่องที่เช่า (Modal)

### 9.1 การเปิดบริการ (แบบที่ 3)

```bash
# GPU 0
CUDA_VISIBLE_DEVICES=0 vllm serve Qwen/Qwen3-VL-2B-Instruct --port 8001 \
  --enable-lora --lora-modules invoiceflow-lora=/root/hw/results/train/weights/adapter --max-lora-rank 16 \
  --max-num-seqs 256 --gpu-memory-utilization 0.90 --max-model-len 4096 --limit-mm-per-prompt '{"image":1}'
# GPU 1 เหมือนกัน แต่ CUDA_VISIBLE_DEVICES=1 และ --port 8002
```

| แบบ | upstream | ค่าที่ต่าง |
|---|---|---|
| c1 | `127.0.0.1:8001` ตัวเดียว | `--max-num-seqs 1` |
| c2 | `127.0.0.1:8001` ตัวเดียว | `--max-num-seqs 256` (Continuous Batching) |
| c3 | `127.0.0.1:8001` และ `127.0.0.1:8002` | `--max-num-seqs 256` ทั้ง 2 ตัว |

### 9.2 NGINX (โหมด GPU · ค่า API key อยู่ในไฟล์ `apikey.conf` ที่ `include` และไม่ commit)

```nginx
log_format hw '$request_id|$msec|$upstream_addr|$upstream_response_time|$request_time|$status|$request_method|$uri|hw-32b-xp4xcb';
upstream vlm {
    least_conn;
    server 127.0.0.1:8001 max_fails=1 fail_timeout=30s;
    server 127.0.0.1:8002 max_fails=1 fail_timeout=30s;
}
server {
    listen 8080;
    access_log /root/hw/results/serving/nginx_access.log hw;
    error_log  /root/hw/results/serving/nginx_error.log warn;
    client_max_body_size 32m;
    include /root/hw/secrets/apikey.conf;      # set $expected_key "Bearer <AI_API_KEY>";
    location / {
        if ($http_authorization != $expected_key) { return 401; }
        proxy_pass http://vlm;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_buffering off;
        proxy_connect_timeout 2s;                  # upstream ที่หยุดไปถูกข้ามเร็ว ไม่ค้างรอ
        proxy_read_timeout 120s;
        proxy_next_upstream error timeout non_idempotent;
        add_header X-Request-Id $request_id always;
        add_header X-Upstream $upstream_addr always;
        add_header X-Upstream-Status $upstream_status always;
    }
}
```

โหมดจำลองใช้ไฟล์เดียวกันแต่ upstream เป็น `mock-ai-0:8001` และ `mock-ai-1:8002` · `max_fails=1 fail_timeout=10s` · ล็อกที่ `/var/log/hw/` ซึ่ง mount ออกมาเป็น `hw/app/logs/`

### 9.3 เทรน วัดผล ยิงโหลด

| ขั้น | ออกแบบ |
|---|---|
| ข้อมูล | `katanaml-org/invoices-donut-data-v1` split `train` 425 ใบ · `validation` 50 ใบ · ไม่แตะ split `test` · `split.json` เก็บ `id` และ sha256 ของไฟล์ภาพ |
| เป้าหมายการเทรน | ข้อความ JSON 7 ช่องเรียงตามหัวข้อ 5.1 สร้างจาก `gt_parse.header` และ `gt_parse.summary` ของเฉลย · prompt และ `image_size` ชุดเดียวกับ Serving |
| LoRA | rank 16 · alpha 32 · dropout 0.05 · target ชั้น attention และ MLP ของส่วนภาษา · ไม่เทรนส่วนภาพ · bf16 · seed 3764752060 ทุกไลบรารี · ค่าจริงบันทึกใน `train-config.json` |
| เวลา | ช่วง `train` ≤ 60 นาที · บันทึก `train-log.csv` ทุก optimizer step และ `val-log.csv` (`val_loss` · `acc_all` บน validation) ทุก epoch · เลือก checkpoint จาก `acc_all` บน validation |
| วัดผล | ยิงผ่าน `http://127.0.0.1:8080` ตามลำดับ `ORDER` พร้อมกัน 4 คำขอ · 1 คำขอต่อ 1 ใบ · Baseline แล้วตามด้วยโมเดลที่เทรน · ไม่ส่งซ้ำ · ไม่สำเร็จบันทึก `error` และ `answer` = `null` |
| ยิงโหลด | closed-loop · think time 0 · `stream: true` · `stream_options: {"include_usage": true}` · `max_tokens` 256 · ขั้น N = 1, 2, 4, 8, 16, 32, 64, 128, 256, 512 · warm-up 10 s + วัด 60 s · หยุดเมื่อไม่ผ่าน SLO 2 ขั้นติดกัน |
| Failover | N_f = max(1, ⌊ความจุ c3 × 0.5⌋) · 90 วินาที · วินาทีที่ 30 หยุด vLLM พอร์ต 8002 · นับ error และ `stream_broken` 3 ช่วง |

### 9.4 เครื่องเช่าและหลักฐาน

ผู้สอนอนุญาตให้ใช้ผู้ให้บริการอื่นแทน Vast.ai ได้ (เงื่อนไขคือเทรนแบบ Multi GPU บนเครื่องเช่า) จึงใช้ Modal

| โจทย์ระบุ | ที่ใช้ |
|---|---|
| label ของเครื่อง = ป้ายเครื่อง | ชื่อ App และ Sandbox ของ Modal = `hw-32b-xp4xcb` |
| instance id | sandbox id (`sb-…`) ส่งให้ `recorder.py` ด้วย `--instance-id` · แสดงใน `build-stamp` |
| GPU 2 ใบ ≥ 24 GB รุ่นเดียวกัน | `gpu="L4:2"` · `nvidia-smi` อยู่ที่ `/usr/bin/nvidia-smi` |
| `vast_instance_start.json` · `vast_instance_end.json` · `instances_empty.txt` · บิล · วิดีโอย้อนตรวจ | ข้อมูลเทียบเท่าจาก Modal (สถานะ sandbox · รายการ container ว่าง · หน้า Usage) |

`recorder.py` (ไม่แก้) เป็นงานแรกบนเครื่อง · เขียนผลลง `~/hw/results/` ขณะรัน · เปลี่ยน `~/hw/PHASE` ตามช่วง `setup` → `train` → `eval` → `serve` → `load` → `failover` → `teardown`

## 10. ความปลอดภัย

- API key ตรวจที่ NGINX ทุกคำขอ · ค่าอยู่ใน `.env` (เว็บ) และ `apikey.conf` (เครื่องเช่า) ที่ไม่ commit · `nginx.conf` ที่ commit ใช้ `<AI_API_KEY>`
- `.gitignore` กัน `.env` · storage state ของ Playwright · ไฟล์ input ของชุดวัดผลลับ · weights
- ภาพชุดวัดผลลับแตกและอ่านบนเครื่องเช่าเท่านั้น · ภาพหน้าจอและวิดีโอเบลออีเมล ยอดเงิน และ key ก่อนบันทึก
- รหัสผ่านทดสอบใช้ได้เฉพาะโหมดจำลอง (seed เฉพาะ `AI_MODE=mock`)

## 11. ข้อกำหนดของเว็บเพื่อการตรวจ

ชุดทดสอบ Playwright ของผู้สอนรันกับเว็บโหมดจำลองใน GitHub Actions · เว็บนี้ทำตามทุกข้อด้านล่าง

### 11.1 การเปิดระบบ

```bash
cd hw/app
cp .env.example .env
docker compose up -d --build
```

- หลังคำสั่งที่ 3 จบ `GET http://127.0.0.1:3430/api/health` ตอบ 200 พร้อม `{"status":"ok"}` ภายใน 600 วินาที โดยไม่ต้องแก้ไฟล์ใด
- `.env.example`: `AI_MODE=mock` · `ENABLE_TEST_API=1` · `TEST_KEY=hw-test-key` · `BUG_MODE=0` · `MOCK_DELAY_MS=200` · `STUDENT_TAG=hw-32b-xp4xcb` · `AI_BASE_URL=http://nginx:8080` · `AI_API_KEY=mock-key`
- service ใน `docker-compose.yml`: `web` · `db` · `nginx` · `mock-ai-0` · `mock-ai-1`
- NGINX โหมดจำลองใช้ `least_conn` + Failover และ `log_format hw` เดียวกับโหมด GPU เขียนล็อกที่ `hw/app/logs/nginx_access.log`
- ชุด 30 รายการได้สถานะสุดท้ายครบภายใน 60 วินาที (mock หน่วง 200 ms · Dispatcher 8 worker)

### 11.2 บัญชีทดสอบ

รหัสผ่านทุกบัญชี `Hw-test-pass` (เฉพาะโหมดจำลอง)

| ชื่อผู้ใช้ | บทบาท | หน่วยงาน |
|---|---|---|
| `staff1` | ผู้ส่งงาน | `U1` แผนกจัดซื้อ |
| `staff2` | ผู้ส่งงาน | `U2` แผนกคลังสินค้า |
| `reviewer1` | ผู้ตรวจทาน | ทุกหน่วยงาน |
| `admin1` | ผู้ดูแลระบบ | — |

### 11.3 ตัวประมวลผลจำลองและ API สำหรับทดสอบ

- `mock-ai-0` และ `mock-ai-1` ใช้ API contract ในหัวข้อ 5 · หน่วง `MOCK_DELAY_MS` มิลลิวินาทีต่อคำขอ
- ผลมาจาก `X-Item-Name` รูปแบบ `n<net_c>_v<vat_c>_g<gross_c>_m<M>` (มีข้อความต่อท้ายได้ เช่น `_a` ก่อนนามสกุล) · `g0` = `gross` เป็น `null` · M ช่องแรกตามลำดับ `invoice_no` → `invoice_date` → `seller` → `client` เป็น `null` ช่องที่เหลือเป็น `"MOCK"` · ชื่อแบบอื่น = `n10000_v700_g10700_m0`
- ยอดเงินตอบเป็นข้อความรูปแบบเดียวกับ Dataset: `$ <จำนวนเต็มคั่นหลักพันด้วยช่องว่าง>,<ทศนิยม 2 หลัก>` เช่น 10700 → `"$ 107,00"` · 1000000 → `"$ 10 000,00"` ซึ่ง DC-1 แปลงกลับได้ค่าเดิมทุกค่า
- `logprobs` ของ token ในค่า `gross` รวมกันเป็น ln(0.905) → `conf_pct` = 90
- ชื่อมีคำว่า `poison` → HTTP 500 ทุกครั้ง · มีคำว่า `fail2` → HTTP 500 เมื่อ `X-Attempt` ≤ 2 แล้วตอบปกติในครั้งที่ 3
- API ทดสอบ (เปิดเมื่อ `ENABLE_TEST_API=1` · ต้องมี header `X-Test-Key: hw-test-key` · ไม่ตรงได้ 403)

| API | ผล |
|---|---|
| `POST /api/test/reset` | ล้าง `items` `attempts` `overrides` `batches` · คงบัญชีผู้ใช้ · ตั้ง Dispatcher เป็นทำงาน · ตัวนับ `data-seq` กลับเป็น 0 (รายการถัดไปได้ 1) · `consecutive_urgent` = 0 |
| `POST /api/test/dispatcher` body `{"paused": true}` หรือ `{"paused": false}` | หยุดหรือเปิด Dispatcher |

### 11.4 หน้าเว็บและ data-testid

| หน้า | เส้นทาง | `data-testid` |
|---|---|---|
| เข้าสู่ระบบ | `/login` | `login-username` · `login-password` · `login-submit` · `login-error` |
| ส่งงาน | `/submit` | `submit-files` (input type=file multiple accept=".jpg,.jpeg,.png") · `submit-urgent` (checkbox) · `submit-send` · `submit-error` |
| ผล | `/results` | `result-row` 1 แถวต่อ 1 รายการ · ในแถวมีปุ่ม `override-open` เฉพาะผู้ตรวจทาน |
| แก้ผล | กล่องโต้ตอบ | `override-status` (select) · `override-reason` · `override-submit` · `override-error` |
| รายงานรายวัน | `/report` | `report-date` (input type=date) · `report-row` 1 แถวต่อหน่วยงาน · `report-export-csv` |
| สถานะระบบ | `/telemetry` | `telemetry-pending` · `upstream-row` 1 แถวต่อ upstream |
| ทุกหน้า | — | `build-stamp` ท้ายหน้า |

| องค์ประกอบ | แอตทริบิวต์ |
|---|---|
| `result-row` | `data-item` (ชื่อไฟล์) · `data-unit` · `data-urgent` (`true`/`false`) · `data-status` · `data-original-status` · `data-seq` (ว่างเมื่อยังไม่ถูกหยิบ) · `data-attempts` (0–3) · `data-upstream` · `data-request-id` |
| `report-row` | `data-unit` · `data-ok-rate` (เช่น `90.0` หรือ `NA`) · `data-alert` (`red`/`none`) · `data-total` · `data-n-ok` · `data-n-warn` · `data-n-alert` · `data-n-invalid` · `data-n-error` |
| `upstream-row` | `data-upstream` (ค่าเดียวกับ `X-Upstream`) · `data-state` (`up`/`down`) · `data-count` |

- `/results` แสดงทุกรายการที่มีสิทธิ์เห็นในหน้าเดียว ไม่แบ่งหน้า (อย่างน้อย 300 แถว) ใหม่อยู่บน
- `/report` เปิดมาเป็นวันนี้ตามเวลา Asia/Bangkok · `data-total` = OK + WARN + ALERT + INVALID + ERROR
- คำขอที่ถูกปฏิเสธแสดงข้อความใน `submit-error` หรือ `override-error` และไม่บันทึกรายการใดในชุดนั้น · G6 ตอบ HTTP 429 พร้อม `Retry-After` ที่ `POST /api/batches`
- ผู้ใช้ที่ไม่มีสิทธิ์เข้าหน้าใดถูกพากลับ `/login` หรือได้ 403

### 11.5 สิ่งที่ชุดทดสอบของผู้สอนตรวจ (หมวด V · 22 คะแนน)

| รหัส | ทดสอบ | กติกา | ข้อมูลในข้อนี้ | คะแนน |
|---|---|---|---|---|
| V1 | เปิดระบบ · `/api/health` · ล็อกอิน 4 บัญชี · รหัสผิดเข้าไม่ได้ · รายการปกติได้ `OK` | — | `scan.jpg` → `OK` | 1 |
| V2 | ค่าขอบ 3 จุดของ R1 | R1 | `g10700` · `g10701` · `g10702` | 2 |
| V3 | ค่าขอบ 3 จุดของ R2 | R2 | `g999999` · `g1000000` · `g1000001` | 2 |
| V4 | ค่าขอบ 3 จุดของ R3 | R3 | `m0` · `m1` · `m2` | 2 |
| V5 | ค่าขอบ 3 จุดของ R4 | R4 | `n0_v0_g0_m0` · `n1_v0_g1_m0` · `n2_v0_g2_m0` | 2 |
| V6 | หลายเงื่อนไขได้สถานะตามลำดับ | G7 | `n934579_v65421_g1000000_m2` · `n10000_v700_g0_m2` | 1 |
| V7 | ชุด 30 และ 31 · ขนาดพอดีขีดจำกัดและเกิน | G1 · G2 | 5,242,880 / 5,242,881 ไบต์ | 1 |
| V8 | ชุดด่วน 5 รับ · 6 ปฏิเสธ · `data-urgent` ถูก | G3 | — | 1 |
| V9 | หยุด Dispatcher → ปกติ 10 + ด่วน 5 + 5 → เปิด → ตรวจ `data-seq` | G4 | หัวข้อ 6.2 | 1 |
| V10 | `fail2` ได้ผลปกติ `data-attempts` = 3 · `poison` ได้ `ERROR` `data-attempts` = 3 · รายการอื่นครบ | G5 | หัวข้อ 6.3 | 1 |
| V11 | หยุด Dispatcher → ค้าง 200 รับ · รายการที่ 201 ได้ 429 + `Retry-After: 60` · ชุดด่วนยังรับ | G6 | หัวข้อ 6.4 | 1 |
| V12 | แก้ผล: สิทธิ์ · เหตุผล 9 · 10 · 11 ตัวอักษร · สถานะเดิมยังอยู่ | G8 | — | 1 |
| V13 | อัตราปกติและสีแดงที่ค่าขอบ · ไม่นับ `INVALID` · เปลี่ยนตามการแก้ผล · CSV ตรงกับ `report-row` | G9 · G10 · G11 | เกณฑ์ 80.0 | 2 |
| V14 | `staff2` ไม่เห็นของ `U1` · `admin1` ส่งงานและแก้ผลไม่ได้ · `staff1` เปิด `/telemetry` ไม่ได้ | G12 | — | 1 |
| V15 | ส่ง 30 รายการ → `upstream-row` 2 แถว `data-count` > 0 และ `nginx_access.log` มี upstream 2 ที่อยู่ | — | — | 1 |
| V16 | `docker compose stop mock-ai-1` → รอ 10 วินาที → ส่ง 20 รายการ → ไม่มี `ERROR` | — | NGINX ลองตัวถัดไปเมื่อเชื่อมต่อไม่ได้ | 1 |
| V17 | `BUG_MODE=1` แล้วชุดทดสอบไม่ผ่านอย่างน้อย 3 กติกา | R1 · R3 · G6 | [BUGS-SECRET.md](BUGS-SECRET.md) | 1 |
