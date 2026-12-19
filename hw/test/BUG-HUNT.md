# BUG-HUNT · ล่าบั๊ก BUG_MODE=1 (T12 · D5)

ขั้นตอน: `tools/stack.sh bug` → รันชุดเดิมทั้งหมด (rules · dispatcher · ops · sys รวม 92 TC ยกเว้น TC-BUG-1) → เทียบกับ `test/evidence/run-normal/results-run2.json` (BUG_MODE=0) → `tools/stack.sh up`
ตัดสินจากผลทดสอบเท่านั้น (black-box · ไม่เปิดโค้ด/BUGS-SECRET) · ปรับ `ops.spec.ts` เป็น `default` ชั่วคราวตอนรัน (เดิม serial ทำให้ข้อหลัง G9-1 ถูกข้าม) แล้วคืนเป็น serial
ผลดิบ: `test/evidence/bughunt/results-full.json` · `bughunt-full.log` · `diff-vs-normal.txt` (ของ T11: `results.json` `results-rules.json`)

## กติกาที่สงสัยว่าผิด

| กติกา | TC ที่จับได้ | ค่าขอบที่ผิด | พฤติกรรมที่พบ (คาด → ได้) |
|---|---|---|---|
| **R1** (D เทียบเส้น) | TC-R1-2 | D = 1 (เท่ากับเส้น) | `OK` → `ALERT` · เปรียบเทียบขอบใช้ ≥ แทน > (สันนิษฐานจากพฤติกรรม) |
| **R3** (M จำนวนฟิลด์ขาด) | TC-R3-2 · TC-G7-4 | M = 1 (invoice_no null) | `WARN` → `ALERT` · M=1 ถูกปฏิบัติเหมือน M=2 |
| **G6** (เพดานคิว 200) | TC-G6-3 | P + n = 201 | 429 + Retry-After 60 → ได้ 201 (รับเกินเพดาน 1) |

TC ต่อเนื่อง (ไม่นับเป็นกติกาใหม่): TC-G9-1 (`data-n-warn` 1 → 0) · TC-G11-1 (CSV warn/alert `1,0` → `0,1`) เกิดจากบั๊ก R3

กติกาที่ไม่พบความต่าง (ผ่านทั้งสองโหมด): R2 · R4 · G1 · G2 · G3 · G4 · G5 · PRI · MOCK · G8 · G10 · G12 · SYS-3/4/7 · RES · ข้อสังเกต: อาจมีบั๊กที่ชุดนี้จับไม่ได้ ถ้าค่าขอบไม่ถูกทดสอบ
TC-SYS-5 ล้มทั้งสองโหมด (commit = `dev`) จึงไม่นับเป็นผลของ BUG_MODE

## สรุป

**จับได้ 3 กติกา (R1 · R3 · G6)** · TC ที่ผลต่างจากรอบ BUG_MODE=0 รวม 6 ข้อ (R1-2 · R3-2 · G7-4 · G6-3 · G9-1 · G11-1) · ผ่านเกณฑ์ ≥ 3 กติกา
