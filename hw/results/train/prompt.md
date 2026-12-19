# prompt.md · InvoiceFlow (โจทย์ 3 · แทร็ก B) · `hw-32b-xp4xcb`

เขียนบนเครื่องที่เช่าช่วง `setup` เมื่อ 2026-12-19T05:48:35Z จากไฟล์ที่โค้ดใช้ส่งคำขอจริง (`ai/prompt/system.txt` · `ai/train/common.py`)

ชุดเดียวกันนี้ใช้ทั้ง **Baseline** (`Qwen/Qwen3-VL-2B-Instruct` ไม่ใส่ adapter) · **โมเดลที่เทรน** (`invoiceflow-lora` = base + LoRA adapter) · **การวัด Serving** (`loadgen`) · และ Dispatcher ของเว็บ

## 1. System prompt

- ไฟล์ `ai/prompt/system.txt` · 606 ไบต์ · sha256 ของไฟล์ `5adc0c1cba2ac0a3b10e8b2730794a928ee4b51ef38ebb16a4ed8d86a4339cc0`
- ข้อความที่ส่งจริง = ไฟล์นี้ตัดช่องว่างหัวท้าย (`load_system_prompt`) · sha256 `19f82db1a373ef02813a85d07f07f3520c7b86ee98d5eb3be0ad8464b082fa5a` (= `system_prompt_sha256` ใน `train-config.json`)

````text
You read invoice images. Return exactly one JSON object and nothing else: no markdown, no code fences, no explanation.
The object must have exactly these 7 keys in this order:
invoice_no, invoice_date, seller, client, net, vat, gross.
Copy each value exactly as printed on the invoice, as a JSON string.
net, vat and gross are the summary totals (total net worth, total VAT, total gross worth). Copy them exactly as printed, including the $ sign, spaces and decimal comma, for example "$ 8 825,67". Do not calculate, convert or reformat any amount.
Use null (without quotes) for any value you cannot read.
````

## 2. User message

เนื้อหา 2 ส่วนตามลำดับ (OpenAI Chat Completions ของ vLLM):

1. `image_url` = data URL `data:image/jpeg;base64,…` ของภาพใบแจ้งหนี้ที่ย่อให้ด้านยาว 1280 พิกเซล (คงสัดส่วน · ไม่ขยายภาพเล็ก) แล้วเข้ารหัส JPEG quality 90 ด้วยฟังก์ชัน `resize_jpeg` ใน `ai/train/common.py` (ฟังก์ชันเดียวกับตอนเทรน)
2. `text` = `Read this invoice and return the JSON object.`

```json
{"role": "system", "content": "<system prompt ข้อ 1 ทั้งไฟล์>"}
{"role": "user", "content": [{"type": "image_url", "image_url": {"url": "data:image/jpeg;base64,..."}}, {"type": "text", "text": "Read this invoice and return the JSON object."}]}
```

## 3. ค่าการสร้างข้อความ

| ค่า | วัดคุณภาพ (`eval_quality.py`) · เว็บ | Serving (`loadgen.py`) |
|---|---|---|
| `model` | `Qwen/Qwen3-VL-2B-Instruct` (Baseline) · `invoiceflow-lora` (โมเดลที่เทรน) | `invoiceflow-lora` |
| `temperature` | 0 | 0 |
| `max_tokens` | 256 | 256 |
| `logprobs` · `top_logprobs` | true · 1 | — |
| `stream` | false | true · `stream_options: {"include_usage": true}` |
| timeout | 60 วินาที | 60 วินาที (ถึง chunk สุดท้าย) |

## 4. ตอนเทรน

ข้อความชุดเดียวกัน (system ข้อ 1 + user ข้อ 2 · ภาพด้านยาว 1280 · JPEG q90) ตามด้วยคำตอบเฉลยในรูป JSON object ของโจทย์ข้อ 3 เป็นข้อความของ assistant · loss คิดเฉพาะส่วนคำตอบ (token ของ prompt ได้ label -100) · sha256 ของ system prompt ถูกบันทึกใน `train-config.json` และ `eval_quality.py` ตรวจว่าตรงกันก่อนวัด
