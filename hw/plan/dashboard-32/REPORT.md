# REPORT · dashboard-32

**run:** `dashboard-32-20261219-012721` · `/workspace/.agent-team/dashboard-32-20261219-012721` · โจทย์: สร้าง Live Training Dashboard + ตัวจับ timelapse + ตัวอัด GIF ที่ app/dashboard/ ใช้ร่วมกันทั้ง 2 แทร็กของเลขผู้สอบ 32 (แทร็ก A RoadCount · STUDENT_TAG hw-32a-2cab5t · nonce 2cab5tp5zu17 · แทร็ก B InvoiceFlow · STUDENT_TAG hw-32b-xp4xcb · nonce xp4xcbpv3r5m) ตาม README หัวข้อ ระบบหลักฐาน ขั้นที่ 4 (timelapse) และขั้นที่ 6 (ฉาก GPU) ที่ /workspace/ref/hw/README.md (ชนะทุกอย่างถ้าขัดกัน) · ความต่างจาก README: เครื่องเช่าไม่ใช่ Vast.ai แต่เป็น Modal Sandbox (gpu L4:2 · ไม่มี SSH · เปิดได้แค่พอร์ต 8080 ซึ่ง NGINX ใช้แล้ว) จึงอ่านข้อมูลจากเครื่องเช่าผ่าน Modal Python SDK 1.7.1 แทน SSH tunnel: modal.Sandbox.from_name(app_name, sandbox_name) · p = sb.exec('python3','-c',CODE, timeout=30, text=True) · p.stdout.read() · p.wait() · p.returncode · เขียนไฟล์ขึ้นเครื่องเช่าด้วย p = sb.exec('bash','-c','mkdir -p DIR && base64 -d > PATH') แล้ว p.stdin.write(b64bytes) · p.stdin.write_eof() · p.stdin.drain() · p.wait() · import modal แบบ lazy เฉพาะใน ModalSource (container นี้ไม่มีบัญชี Modal: ห้ามพยายามล็อกอิน · ทดสอบทุกอย่างด้วย LocalSource + ข้อมูลจำลอง) · ไฟล์บนเครื่องเช่า: /root/hw/PHASE (setup/train/eval/serve/load/failover/teardown) · /root/hw/results/train/train-log.csv (tag,ts_utc,step,epoch,train_loss,lr,gpu_mem_mb) · /root/hw/results/train/val-log.csv (tag,ts_utc,epoch,step,val_loss,val_metric) · /root/hw/results/train/val_predictions.jsonl · /root/hw/results/quality/baseline_predictions.jsonl และ predictions.jsonl (ระหว่างรันอาจเป็นไฟล์ชื่อเดียวกันต่อท้าย .partial · 1 บรรทัดต่อ 1 รายการ มี id · model · x_upstream · status · error) · /root/hw/hidden_eval/manifest.csv (หัว id,sha256 · นับจำนวนทั้งหมด) · /root/evidence (git repo ของ branch evidence-live · sha สั้นจาก git -C /root/evidence rev-parse --short HEAD) · nvidia-smi --query-gpu=index,name,utilization.gpu,memory.used,memory.total --format=csv,noheader,nounits · Python 3.11+ ไลบรารีมาตรฐาน + playwright (python) เท่านั้น · หน้าเว็บเป็น HTML/CSS/JS ล้วน ห้ามใช้ CDN หรือ build step · ffmpeg มีใน PATH (หรือรับ --ffmpeg) · ห้ามเขียน key/token/storage state ลงไฟล์ใน app/ หรือพิมพ์ลง log · ภาษาในโค้ดและ log เป็นอังกฤษ · README ของ dashboard เป็นภาษาไทย

## ตารางบล็อก (แผน vs จริง)

| บล็อก | สกิล | บัญชีแผน | บัญชีจริง | นาทีแผน | นาทีจริง | tokens (ไม่รวม cache read) | ครั้ง | สถานะ | ไฟล์ผล |
|---|---|---|---|---|---|---|---|---|---|
| **D01** | 🧠 yolo | yolo1(ทำ) | yolo1(ทำ) | 9.35 | 7.92 | 134,334 | 1 | ok | ✅ dashboard/collector.py |
| **D02** | 🧠 yolo | yolo1(ทำ) | yolo1(ทำ) | 9.35 | 1.93 | 51,947 | 1 | ok | ✅ dashboard/static/index.html |
| D03 | 🔍 review | yolo1(ทำ), cyolo2(ตรวจ) | yolo1(ทำ), cyolo2(ตรวจ) | 8.78 | 13.68 | 160,104 | 2 | ok | ✅ dashboard/capture.py |
| D04 | 🧠 yolo | yolo1(ทำ) | yolo1(ทำ) | 3.74 | 1.28 | 41,307 | 1 | ok | ✅ dashboard/panel1.py |
| D05 | 🧠 yolo | yolo2(ทำ) | yolo1(ทำ) | 3.74 | 4.28 | 32,352 | 1 | ok | ✅ dashboard/gifrec.py |
| **D06** | 🧠 yolo | yolo1(ทำ) | yolo1(ทำ) | 9.35 | 387.17 | 77,688 | 1 | ok | ✅ dashboard/README.md |

- tokens รวมของบล็อก **497,732** = ผลรวมจาก ledger ของ run (7 การเรียก) **497,732** ✅ ตรงกัน
- การเรียกที่ไม่ใช่บล็อก (ตรวจความพร้อม ฯลฯ): 0 ครั้ง · 0 tokens (ไม่นับในตาราง)
- เวลารวม: แผน 28.0 นาที · จริง 408.8 นาที
- บล็อกเสร็จ 6/6

## ภาพ

![Gantt จริง](gantt-actual.png)

![แผน vs จริง](compare.png)

## ความต่างระหว่างแผนกับของจริง

- D05: แผน yolo2(ทำ) → จริง yolo1(ทำ)
- (export ส่งเป็นฝั่ง yolo/cyolo ไม่ผูกบัญชี เพื่อให้ failover ของ agent-team ทำงาน → agent-team เลือกบัญชีในฝั่งเองตามโหลด/โควตา ดู references/run.md)

## ตัวปรับเวลา k (calib.json)

`/workspace/plans/calib.json`: {"yolo": 8.4772, "review": 0.7549}

k = นาทีจริง ÷ นาทีแผน (ก่อนคูณ k) แยกตามสกิล · `plan` ครั้งถัดไปคูณเวลาแต่ละบล็อกด้วย k ของสกิลนั้น

## หมายเหตุของผู้ควบคุม (เพิ่มหลัง report)

เวลาจริงของ D06 (23,230 วินาที) รวมช่วงที่เครื่องผู้ควบคุม (Windows) เข้า Modern Standby ระหว่าง 02:10–08:12 (ประมาณ 363 นาที) ซึ่ง container หยุดทั้งตัว · เวลาทำงานจริงของ D06 จึงประมาณ 20 นาที · ผู้ควบคุมแก้ `calib.json` ให้ k ของ yolo เป็นค่าหลังหักช่วงหลับ (0.836 แทน 8.477) เพื่อไม่ให้แผนถัดไปประเมินเวลาเกินจริง · Gantt ของจริงข้างบนยังแสดงแท่ง D06 ยาวตามเวลานาฬิกา

หลัง run ผู้ควบคุมทดสอบกับ Modal sandbox จริง (ไม่มี GPU · fake_run ใน sandbox) พบและแก้ 1 จุด: `ModalSource._exec` ต้องส่ง `timeout` เป็น int (เดิม `capture.py videos` ล้มด้วย TypeError) · ผลทดสอบอยู่ใน `dashboard/README.md` หัวข้อ "รันบน Windows"
