# PLAN · dashboard-32

**โจทย์:** สร้าง Live Training Dashboard + ตัวจับ timelapse + ตัวอัด GIF ที่ app/dashboard/ ใช้ร่วมกันทั้ง 2 แทร็กของเลขผู้สอบ 32 (แทร็ก A RoadCount · STUDENT_TAG hw-32a-2cab5t · nonce 2cab5tp5zu17 · แทร็ก B InvoiceFlow · STUDENT_TAG hw-32b-xp4xcb · nonce xp4xcbpv3r5m) ตาม README หัวข้อ ระบบหลักฐาน ขั้นที่ 4 (timelapse) และขั้นที่ 6 (ฉาก GPU) ที่ /workspace/ref/hw/README.md (ชนะทุกอย่างถ้าขัดกัน) · ความต่างจาก README: เครื่องเช่าไม่ใช่ Vast.ai แต่เป็น Modal Sandbox (gpu L4:2 · ไม่มี SSH · เปิดได้แค่พอร์ต 8080 ซึ่ง NGINX ใช้แล้ว) จึงอ่านข้อมูลจากเครื่องเช่าผ่าน Modal Python SDK 1.7.1 แทน SSH tunnel: modal.Sandbox.from_name(app_name, sandbox_name) · p = sb.exec('python3','-c',CODE, timeout=30, text=True) · p.stdout.read() · p.wait() · p.returncode · เขียนไฟล์ขึ้นเครื่องเช่าด้วย p = sb.exec('bash','-c','mkdir -p DIR && base64 -d > PATH') แล้ว p.stdin.write(b64bytes) · p.stdin.write_eof() · p.stdin.drain() · p.wait() · import modal แบบ lazy เฉพาะใน ModalSource (container นี้ไม่มีบัญชี Modal: ห้ามพยายามล็อกอิน · ทดสอบทุกอย่างด้วย LocalSource + ข้อมูลจำลอง) · ไฟล์บนเครื่องเช่า: /root/hw/PHASE (setup/train/eval/serve/load/failover/teardown) · /root/hw/results/train/train-log.csv (tag,ts_utc,step,epoch,train_loss,lr,gpu_mem_mb) · /root/hw/results/train/val-log.csv (tag,ts_utc,epoch,step,val_loss,val_metric) · /root/hw/results/train/val_predictions.jsonl · /root/hw/results/quality/baseline_predictions.jsonl และ predictions.jsonl (ระหว่างรันอาจเป็นไฟล์ชื่อเดียวกันต่อท้าย .partial · 1 บรรทัดต่อ 1 รายการ มี id · model · x_upstream · status · error) · /root/hw/hidden_eval/manifest.csv (หัว id,sha256 · นับจำนวนทั้งหมด) · /root/evidence (git repo ของ branch evidence-live · sha สั้นจาก git -C /root/evidence rev-parse --short HEAD) · nvidia-smi --query-gpu=index,name,utilization.gpu,memory.used,memory.total --format=csv,noheader,nounits · Python 3.11+ ไลบรารีมาตรฐาน + playwright (python) เท่านั้น · หน้าเว็บเป็น HTML/CSS/JS ล้วน ห้ามใช้ CDN หรือ build step · ffmpeg มีใน PATH (หรือรับ --ffmpeg) · ห้ามเขียน key/token/storage state ลงไฟล์ใน app/ หรือพิมพ์ลง log · ภาษาในโค้ดและ log เป็นอังกฤษ · README ของ dashboard เป็นภาษาไทย

วางแผนเมื่อ 19/12/2026 01:26 · MAX_AGENTS 6 · บัญชี cyolo1, cyolo2, yolo1, yolo2 · ตัวปรับเวลา k {"yolo": 0.7477, "review": 0.4846, "cyolo": 0.1804, "debate": 0.3463, "*": 0.6161, "best_of": 0.0872}

> แผนนี้ยังไม่ได้รันจริง — KC-QUEST เลือกบัญชีจากโควตา แล้วจำลองเวลาตาม dependency

## 1) โควตาของแต่ละบัญชี

| บัญชี | แพลน | ใช้ไป 5 ชม. | ใช้ไปสัปดาห์ | headroom | รีเซ็ต/หมดอายุ (ชม.) | U | slot | ที่มา |
|---|---|---|---|---|---|---|---|---|
| cyolo1 | free | 89% | 89% | **11%** | 168.0 | 0.125 | 1 | team.py quota |
| cyolo2 | free | 0% | 3% | **97%** | 716.1 | 0.032 | 3 | team.py quota |
| yolo1 | default | 0% | 10% | **90%** | 168.0 | 0.125 | 3 | team.py quota |
| yolo2 | default | 94% | 19% | **6%** | 168.0 | 0.125 | 1 | team.py quota |


## 2) DAG + สกิล + บัญชี

![DAG](dag.png)

**สายวิกฤต:** D01 → D02 → D06 · ยาว 4.5M tok

## 3) ตารางแจกงาน (เหตุผล KC-QUEST ทุกบล็อก)

| บล็อก | สกิล | ชื่อ | ขนาด · c | รอ | rank | บัญชี (บทบาท) | เริ่ม–จบ (นาที) | เหตุผล KC-QUEST |
|---|---|---|---|---|---|---|---|---|
| **D01** | 🧠 yolo | probe + sources + collector/server | M · 1.5 | – | 4.5 | yolo1 (ทำ) | 0.0–9.3 | ทำ: yolo1 34.5 (U=0.125 F=0.005 S=0.961 S=1.0 L=0.0) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% |
| **D02** | 🧠 yolo | หน้า dashboard 1280x720 4 ช่อง | M · 1.5 | D01 | 3 | yolo1 (ทำ) | 9.3–18.7 | ทำ: yolo1 28.9 (U=0.125 F=0.005 S=0.922 S=0.667 L=0.0) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% |
| D03 | 🔍 review | จับ timelapse ทุก 20 วินาที + ส่งขึ้นเครื่องเช่า + ทำ mp4 | M · 1.5 | D01 | 3 | yolo1 (ทำ), cyolo2 (ตรวจ) | 9.3–18.1 | ทำ: yolo1 25.0 (U=0.125 F=0.005 S=0.883 S=0.667 L=0.333) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% <br> ตรวจ: cyolo2 23.1 (U=0.032 F=0.002 S=0.988 S=0.467 L=0.0) · 0.45M ≈ 5ชม. 1.17% / สัปดาห์ 0.15% · อันดับ 2 cyolo1 13.7 |
| D04 | 🧠 yolo | ช่อง 1: ภาพหน้า Modal + เบลอข้อมูลส่วนตัว | S · 0.6 | D01 | 2.1 | yolo1 (ทำ) | 9.3–13.1 | ทำ: yolo1 18.4 (U=0.125 F=0.002 S=0.867 S=0.467 L=0.667) · 0.60M ≈ 5ชม. 1.56% / สัปดาห์ 0.2% · อันดับ 2 yolo2 12.7 |
| D05 | 🧠 yolo | อัดหน้าเว็บเป็น GIF (ฉาก GPU) | S · 0.6 | D01 | 2.1 | yolo2 (ทำ) | 9.3–13.1 | ทำ: yolo2 12.7 (U=0.125 F=0.002 S=0.044 S=0.467 L=0.0) · 0.60M ≈ 5ชม. 1.56% / สัปดาห์ 0.2% |
| **D06** | 🧠 yolo | ทดสอบรวม + คู่มือรันจริง | M · 1.5 | D02, D03, D04, D05 | 1.5 | yolo1 (ทำ) | 18.7–28.0 | ทำ: yolo1 22.5 (U=0.125 F=0.006 S=0.828 S=0.333 L=0.0) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% |

## 4) Gantt แผน

![Gantt](gantt-plan.png)

## 5) รอบแจกงาน

| นาทีที่ | บล็อกที่เริ่ม |
|---|---|
| 0 | D01→yolo1 |
| 9.3 | D02→yolo1, D03→yolo1+cyolo2, D04→yolo1, D05→yolo2 |
| 18.7 | D06→yolo1 |

## 6) สรุป

- บล็อก 6 · แจกได้ 6 · agent พร้อมกันสูงสุด 5/6
- เวลาประมาณ 28.0 นาที (แท่ง Gantt) · ไฟล์ผลของทีม: `/workspace/plans/dashboard-32/app/`

ต่อไป: `dagplan.py export dashboard-32` → `dagplan.py run dashboard-32` → `dagplan.py report dashboard-32`
