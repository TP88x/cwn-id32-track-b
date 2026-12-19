# DATA-CARD · InvoiceFlow (โจทย์ 3 · แทร็ก B)

- tag: `hw-32b-xp4xcb` · seed: `3764752060` · สร้างเมื่อ (UTC): `2026-12-19T05:48:13.338Z` · สร้างโดย `ai/train/prepare_data.py`

## 1. แหล่งข้อมูล

- Dataset: [`katanaml-org/invoices-donut-data-v1`](https://huggingface.co/datasets/katanaml-org/invoices-donut-data-v1) · revision `d2cde298e79c94fb05bc320999deb4b7889b0464` · สัญญาอนุญาต MIT
- ดาวน์โหลดเฉพาะ 2 ไฟล์ด้านล่าง · **split `test` ไม่ถูกดาวน์โหลดและไม่ถูกอ่าน** (ห้ามใช้ตามโจทย์ข้อ 3 หัวข้อ 2)

| split | ไฟล์ใน repo | แถวใน parquet | bytes | sha256 |
|---|---|---:|---:|---|
| `train` | `data/train-00000-of-00001-a5c51039eab2980a.parquet` | 425 | 167,160,443 | `2c2bf65b7fcb9c21edce09c56fac7d247ea453cf86c29d59c45bd95a043b2985` |
| `validation` | `data/validation-00000-of-00001-b8a5c4a6237baf25.parquet` | 50 | 19,910,632 | `dcc1d76abc7a779c0a6724359ccabd4e384162a7d6ef3d73ed473b4eb4ee76b4` |

## 2. จำนวนรายการ

| split | ใบ | โจทย์กำหนด | ตรง | ใช้เทรน (เฉลยสมบูรณ์) | เฉลยมีปัญหา |
|---|---:|---:|:---:|---:|---:|
| `train` | 425 | 425 | ✓ | 414 | 11 |
| `val` | 50 | 50 | ✓ | 50 | 0 |

- `id` = ชื่อไฟล์ภาพใน Dataset ไม่มีนามสกุล (เช่น `invoice_106`) · ไม่ซ้ำข้าม split · `split.json` เก็บ sha256 ของไฟล์ภาพต้นฉบับ
- split `validation` ใช้เลือก checkpoint (ค่า `acc_all`) เท่านั้น ไม่ใช้เทรน · ไม่ได้สุ่มแบ่งข้อมูลใหม่

## 3. จำนวนใบที่มีค่าในแต่ละช่อง (7 ช่องของคำตอบ)

| ช่องคำตอบ | key ใน `gt_parse` | `train` มีค่า | `val` มีค่า | `train` ว่าง | `val` ว่าง |
|---|---|---:|---:|---:|---:|
| `invoice_no` | `invoice_no` | 424 | 50 | 1 | 0 |
| `invoice_date` | `invoice_date` | 425 | 50 | 0 | 0 |
| `seller` | `seller` | 423 | 50 | 2 | 0 |
| `client` | `client` | 424 | 50 | 1 | 0 |
| `net` | `total_net_worth` | 423 | 50 | 2 | 0 |
| `vat` | `total_vat` | 423 | 50 | 2 | 0 |
| `gross` | `total_gross_worth` | 423 | 50 | 2 | 0 |

ยอดเงิน (`gross` แปลงตาม DC-1 เป็นดอลลาร์):

- `train`: min 1.71 · มัธยฐาน 711.17 · max 194,521.70 · `gross` ที่ไม่มีเครื่องหมาย `$` ในเฉลย 20 ใบ (ค่าเซนต์ยังถูก จึงเก็บไว้)
- `val`: min 21.52 · มัธยฐาน 588.99 · max 69,138.73 · `gross` ที่ไม่มีเครื่องหมาย `$` ในเฉลย 2 ใบ (ค่าเซนต์ยังถูก จึงเก็บไว้)

## 4. การกระจายสถานะจากเฉลย (R1–R4 + G7)

| split | `OK` | `WARN` | `ALERT` | `INVALID` |
|---|---:|---:|---:|---:|
| `train` | 346 (81.4%) | 74 (17.4%) | 0 (0.0%) | 5 (1.2%) |
| `val` | 42 (84.0%) | 8 (16.0%) | 0 (0.0%) | 0 (0.0%) |

## 5. คุณภาพเฉลยและการทำความสะอาด

รูปแบบของ `gt_parse` ใน Dataset มี 3 แบบ (สคริปต์อ่านได้ทุกแบบ):

- `train`: `nested` 417 · `flat` 7 · `wrapped:None` 1
- `val`: `nested` 48 · `flat` 1 · `wrapped:None` 1

ใบที่เฉลยมีปัญหา (ยังอยู่ใน `split.json` แต่ **ไม่ใช้เทรน** เพื่อไม่ให้โมเดลเรียนคำตอบผิด เช่น ใบ `invoice_105` พิมพ์เลขที่ใบ
`11158119` แต่เฉลยไม่มี `invoice_no` · ใบ `invoice_240` พิมพ์ยอดรวม `$ 79,13` แต่เฉลย `gross` เป็น `Total`):

| split | id | ปัญหา |
|---|---|---|
| `train` | `invoice_105` | `missing:invoice_no` |
| `train` | `invoice_163` | `missing:gross` |
| `train` | `invoice_240` | `not_money:gross` |
| `train` | `invoice_27` | `missing:net` |
| `train` | `invoice_277` | `not_money:gross` |
| `train` | `invoice_294` | `not_money:gross` |
| `train` | `invoice_439` | `missing:vat` |
| `train` | `invoice_440` | `missing:client` |
| `train` | `invoice_467` | `missing:net` · `missing:vat` · `missing:gross` |
| `train` | `invoice_54` | `missing:seller` |
| `train` | `invoice_67` | `missing:seller` |

ใบใน `val` ที่เฉลยมีปัญหายังนับใน `acc_all` บน validation ตามเดิม (วัดผลกับเฉลยตามที่ Dataset ให้มา)

- ภาพซ้ำ (sha256 เดียวกัน) ภายใน `train`: 0 · ภายใน `val`: 0 · ข้าม `train` ↔ `val`: 0

## 6. ภาพที่ส่งให้โมเดล

- `train`: ต้นฉบับ 2481×3508 (425) → ย่อเป็น 905×1280 (425)
- `val`: ต้นฉบับ 2481×3508 (50) → ย่อเป็น 905×1280 (50)
- ย่อให้ด้านยาว 1280 px คงสัดส่วน (Lanczos) แล้วเข้ารหัส JPEG quality 90 ตาม DESIGN หัวข้อ 5 · ค่า `image_size` เดียวกันใช้ตอนเทรน วัดผล และ Serving

## 7. เป้าหมายการเทรน

JSON 1 ก้อน 7 ช่องเรียงตาม system prompt ของ B08 (`ai/prompt/system.txt`) ค่าคัดลอกจากเฉลยตามที่พิมพ์ ช่องว่างเป็น `null` ตัวอย่าง:

```json
{"invoice_no": "40378170", "invoice_date": "10/15/2012", "seller": "Patel, Thompson and Montgomery 356 Kyle Vista New James, MA 46228", "client": "Jackson, Odonnell and Jackson 267 John Track Suite 841 Jenniferville, PA 98601", "net": "$7,50", "vat": "$0,75", "gross": "$8,25"}
```
