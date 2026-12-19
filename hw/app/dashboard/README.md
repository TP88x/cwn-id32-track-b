# Live Training Dashboard + timelapse + GIF (เลขผู้สอบ 32)

ใช้ร่วมกันทั้งแทร็ก A (RoadCount · `hw-32a-2cab5t`) และแทร็ก B (InvoiceFlow · `hw-32b-xp4xcb`)
ตาม README ข้อสอบ หัวข้อ ระบบหลักฐาน ขั้นที่ 4 (timelapse) และขั้นที่ 6 (ฉาก GPU)

เครื่องเช่าเป็น **Modal Sandbox** (GPU L4:2 · ไม่มี SSH · เปิดได้เฉพาะพอร์ต 8080 ที่ NGINX ใช้อยู่)
จึงอ่านข้อมูลและส่งภาพขึ้นเครื่องผ่าน Modal Python SDK (`sb.exec`) ไม่ใช้ SSH tunnel

## ไฟล์

| ไฟล์ | หน้าที่ |
|---|---|
| `collector.py` | อ่านสถานะเครื่องเช่าทุก ≤5 วินาที เขียน `run/state.json` และเปิดหน้าเว็บที่ `http://127.0.0.1:8790/` |
| `static/` | หน้า dashboard 1280x720 4 ช่อง (HTML/CSS/JS ล้วน ไม่มี CDN) |
| `panel1.py` | ช่อง 1: ภาพหน้า Modal (เบลอข้อมูลส่วนตัว) หรือการ์ดสำรองถ้าไม่มี storage state → `run/panel1.jpg` |
| `capture.py` | จับภาพหน้า dashboard ทุก 20 วินาที ส่งขึ้นเครื่องเช่า และรวมเป็น mp4 (`videos`) |
| `gifrec.py` | อัดหน้าเว็บเป็น GIF (ฉาก GPU ขั้นที่ 6) |
| `login_state.py` | เปิดเบราว์เซอร์ให้ผู้ใช้ล็อกอิน Modal เองแล้วเก็บ storage state |
| `fake_run.py` | จำลองเครื่องเช่าในเครื่องเรา (ใช้ทดสอบเท่านั้น) |
| `tests/` | pytest |

## ติดตั้ง

```bash
python3 --version                  # ต้อง 3.11 ขึ้นไป
pip install playwright modal       # modal ใช้เฉพาะตอน --source modal
playwright install chromium
ffmpeg -version                    # ต้องมี ffmpeg ใน PATH (หรือส่ง --ffmpeg)
```

ใช้ไลบรารีมาตรฐาน + playwright เท่านั้น `modal` ถูก import เฉพาะเมื่อใช้ `--source modal`

## ข้อห้ามเรื่อง secret

- ห้ามเขียน key / token / storage state ลงไฟล์ใน `app/` และห้ามพิมพ์ลง log
- ไฟล์ storage state ของ Modal เก็บที่ `_private/` **นอก** repository เช่น `~/_private/modal_state.json` (สิทธิ์ 600) และห้าม commit
- รหัสผ่านส่งผ่านตัวแปรสภาพแวดล้อมเท่านั้น (`gifrec.py --password-env`) ไม่ใส่ใน argv
- login Modal ในเครื่องตัวเองด้วย `modal token new` ล่วงหน้า (ไม่ทำในโค้ดชุดนี้) · ชื่อ app/sandbox ไม่ใช่ secret
- โฟลเดอร์ `run/` อยู่ใน `.gitignore` ห้ามนำภาพ/สถานะใน `run/` ไปใส่ใน repository ส่งงานโดยไม่ตรวจก่อน

## ทดสอบในเครื่อง (ไม่ใช้ Modal)

```bash
python3 dashboard/fake_run.py --root /tmp/fr --fresh --phases "setup:20,train:110,eval:100,serve:0" &
S="--source local --hw-dir /tmp/fr/hw --evidence-dir /tmp/fr/evidence --nvidia-smi /tmp/fr/bin/nvidia-smi"
python3 dashboard/collector.py $S --track A &
python3 dashboard/capture.py $S &
python3 dashboard/panel1.py --interval 20 &
# หลังจบ eval: Ctrl-C capture แล้ว
python3 dashboard/capture.py videos $S
python3 -m pytest dashboard/tests -q
```

ถ้าเริ่มจากเชลล์ที่อาจถูกปิด ให้ใช้ `setsid nohup ... < /dev/null &` เพื่อไม่ให้โปรเซสพื้นหลังถูกฆ่า

## รันกับ Modal จริง ทีละขั้น

แทนที่ `<APP>` และ `<SANDBOX>` ด้วยป้ายเครื่อง (app name / sandbox name) ของเครื่องที่เช่า
ทุกคำสั่งรันที่โฟลเดอร์ `app/` ในเครื่องของเรา (ไม่ใช่ในเครื่องเช่า)

```bash
cd /workspace/plans/dashboard-32/app
M="--source modal --app <APP> --sandbox <SANDBOX>"
```

**1) ตรวจว่าต่อเครื่องเช่าได้** (ก่อนเข้า phase `train`)

```bash
python3 dashboard/collector.py $M --track A --once      # แทร็ก B ใช้ --track B
```
ต้องได้ JSON ที่มี `phase`, `gpus` 2 ตัว (L4) และ `evidence_sha`

**2) เปิด collector** (หน้าเว็บที่ http://127.0.0.1:8790/)

```bash
setsid nohup python3 dashboard/collector.py $M --track A </dev/null >/tmp/collector.log 2>&1 &
```

**3) ช่อง 1 (panel1)** — ล็อกอิน Modal ด้วยตัวเอง 1 ครั้ง แล้วเปิดตัวจับภาพ

```bash
python3 dashboard/login_state.py --out ~/_private/modal_state.json
setsid nohup python3 dashboard/panel1.py --url https://modal.com/apps/<WORKSPACE>/main/deployed/<APP> \
    --storage-state ~/_private/modal_state.json --interval 60 </dev/null >/tmp/panel1.log 2>&1 &
```
ถ้าไม่มี storage state ให้ตัด `--url --storage-state` ออก จะได้การ์ดสำรองจาก `run/state.json`
เพิ่ม `--blur-selector CSS` เพื่อเบลอส่วนอื่นที่เป็นข้อมูลส่วนตัว

**4) เปิด capture** (จับเฉพาะ phase `train` และ `eval` ทุก 20 วินาที)

```bash
setsid nohup python3 dashboard/capture.py $M </dev/null >/tmp/capture.log 2>&1 &
```

**5) เมื่อ eval จบ (ก่อนเข้า `teardown`)** หยุด capture แล้วสั่ง videos

```bash
pkill -INT -f "dashboard/capture.py"      # รอจนคิวอัปโหลดหมด (ดู /tmp/capture.log)
python3 dashboard/capture.py videos $M    # ได้ train.mp4 และ eval.mp4 บนเครื่องเช่า
```

**6) ฉาก GPU (GIF ขั้นที่ 6)**

```bash
python3 dashboard/gifrec.py --url http://127.0.0.1:8790/ --seconds 15 --out /tmp/gpu_scene.gif
```
GIF ใหญ่เกิน 3 MB จะถูกลดสี/fps อัตโนมัติ คืนค่า 2 ถ้ายังเกิน

**7) ปิดงาน** — ปิด collector และ panel1 (`pkill -f "dashboard/collector.py"` · `pkill -f "dashboard/panel1.py"`) หลังสั่ง videos เสร็จ

### รันบน Windows (เครื่องของเลขผู้สอบ 32 · ทดสอบจริงกับ Modal sandbox แบบไม่มี GPU 19 ธ.ค.)

ผู้ควบคุมทดสอบชุดนี้จาก Git Bash บน Windows กับ sandbox จริง (fake_run อยู่ใน sandbox) ได้ภาพ `train_` 10 ภาพ
`upload_ok=1 late=0` ทุกภาพ · `train.mp4` 0.17 MB · `eval.mp4` 0.07 MB สร้างบนเครื่องเช่า · GIF 8 วินาที 960 px 2.4 MB
ข้อที่ต่างจากขั้นตอนข้างบน:

- `export MSYS_NO_PATHCONV=1` ก่อนเสมอ ไม่งั้น Git Bash แปลง `/root/...` เป็น `C:/Program Files/Git/root/...` และใช้ path แบบ `D:/...` แทน `/d/...`
- Modal key โหลดจากไฟล์ส่วนตัวนอก repo ด้วยตัวห่อ (ไม่พิมพ์ค่า): `python <ที่เก็บ>/_tools/modalenv.py dashboard/collector.py ...`
- Windows ไม่มี ffmpeg ใน PATH ให้ส่ง `--ffmpeg <ffmpeg.exe>` ให้ `panel1.py` และ `gifrec.py` (`capture.py videos` ใช้ ffmpeg บนเครื่องเช่า ไม่ต้องส่ง)
- ไม่มี `setsid` / `pkill -f` ใช้ `nohup ... &` แล้วปิดด้วย PID (`kill <pid>`)
- เครื่องเราต้องไม่หลับระหว่าง `train` / `eval` (ถ้าหลับ ภาพจะขาดช่วงและ capture เตือน `missed N slot(s)`)
- แก้หลังทดสอบจริง: `ModalSource._exec` ส่ง `timeout` เป็น `int` (Modal 1.7 ไม่รับ float · เดิม `capture.py videos` ล้ม)

### ลำดับเวลา

| เวลา | ทำอะไร |
|---|---|
| ก่อนเข้า `train` (ช่วง `setup`) | ขั้น 1–4: เปิด collector · panel1 · capture |
| ช่วง `train` และ `eval` | ปล่อยรัน capture จับภาพ `train_NNNN.jpg` / `eval_NNNN.jpg` ทุก 20 วินาที |
| หลังจบ `eval` | หยุด capture (Ctrl-C/SIGINT) · สั่ง `capture.py videos` · ทำ GIF ขั้นที่ 6 |
| **ก่อน** `teardown` | ต้องได้ `train.mp4` / `eval.mp4` แล้ว (หลัง teardown เครื่องหาย อัดไม่ได้) |
| หลัง `teardown` | ปิด collector และ panel1 |

### วิธีตรวจว่าภาพไปถึงเครื่องเช่า

```bash
tail -5 dashboard/run/capture_log.csv           # ทุกแถวต้อง upload_ok=1 และ late=0
ls dashboard/run/frames | wc -l                  # จำนวนภาพในเครื่องเรา
```
ตรวจบนเครื่องเช่า (ผ่าน Modal SDK):

```python
import modal
sb = modal.Sandbox.from_name("<APP>", "<SANDBOX>")
p = sb.exec("bash", "-c", "ls /root/evidence/evidence/live/timelapse/frames | wc -l; "
            "ls -l /root/evidence/evidence/live/timelapse/*.mp4; git -C /root/evidence rev-parse --short HEAD",
            timeout=30, text=True)
print(p.stdout.read()); p.wait()
```
จำนวนไฟล์ฝั่งเครื่องเช่าต้องเท่ากับจำนวนแถว `upload_ok=1` ในล็อก · ภาพที่ไปถึงช้ากว่า 60 วินาทีหลังเวลาในภาพ (`late=1`) ถือว่าไม่อยู่ในโซ่หลักฐาน
sha256 ของภาพจะถูก recorder บนเครื่องเช่าบันทึกลง heartbeat และ push ไปกับรอบถัดไป

## ผลทดสอบรวม (วัดจริงเมื่อ 2026-12-19, LocalSource + fake_run)

รัน `fake_run` (setup 20 วินาที → train 110 → eval 100) + collector + capture + panel1 (การ์ดสำรอง) พร้อมกันประมาณ 4 นาที

| รายการ | ผล |
|---|---|
| ภาพ `train_` | 6 ภาพ (`train_0001`–`train_0006`) |
| ภาพ `eval_` | 5 ภาพ (`eval_0001`–`eval_0005`) |
| ช่วงห่างระหว่างภาพ | 19.997–20.002 วินาที (เกณฑ์ 20±5) |
| ขนาดภาพ | 71–77 KB ต่อภาพ ที่ JPEG quality 70 กว้าง 1280 px (เพดาน 150 KB) |
| อัปโหลด | ทุกภาพ `upload_ok=1`, `late=0`, ใช้เวลา <0.1 วินาทีต่อภาพ |
| `train.mp4` | 0.12 MB (6 ภาพ, crf 28) |
| `eval.mp4` | 0.07 MB (5 ภาพ, crf 28) · ทั้งสองไฟล์ ≤ 10 MB |
| `panel1.jpg` | 12.9 KB (การ์ดสำรอง) |
| pytest | 38 passed |

หมายเหตุ: ผลนี้ทดสอบกับข้อมูลจำลอง ไม่ได้ทดสอบกับ Modal จริง (container นี้ไม่มีบัญชี Modal) ตัวรันจริงให้ใช้ขั้นตอนข้างบนและตรวจด้วยวิธีตรวจภาพถึงเครื่องเช่า
ถ้ารัน pytest ขณะมีโปรเซสทดสอบอื่นกินเครื่องอยู่ `test_capture_cli_end_to_end` (เช็คช่วงห่าง 2 วินาที) อาจล้มเพราะโหลดสูง ให้รันใหม่เมื่อเครื่องว่าง
