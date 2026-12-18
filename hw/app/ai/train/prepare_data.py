"""Phase `setup` (M1): download katanaml-org/invoices-donut-data-v1 (train 425 + validation 50 only),
resize every image the way the Dispatcher does, and build the 7-field JSON training targets.

    echo setup > ~/hw/PHASE
    python ai/train/prepare_data.py              # full: 425 + 50 -> ~/hw/data/invoices-donut, ~/hw/results/train
    python ai/train/prepare_data.py --limit 4    # smoke: first 4 rows of each split -> ai/train/.smoke/ (never ~/hw/results)

What it does
- Downloads ONLY the train and validation parquet files at a pinned revision. The test parquet is
  never requested (problem 03 section 2: split `test` is forbidden for training, checkpoint choice and prompt work).
- id = image file name in the dataset without extension (e.g. invoice_106) · split.json sha256 = sha256 of
  the original image bytes as stored in the dataset (README "รูปแบบของไฟล์ผล").
- Resizes with common.resize_jpeg: long side --image-size (default 1280, DESIGN 5) + JPEG quality 90,
  the same as the Dispatcher, eval and Serving. train.py checks that its image_size matches.
- Target = JSON with 7 keys in the order of B08's prompt, values copied as printed from
  gt_parse (3 shapes handled: nested header/summary, flat, {"None": {...}}). Rows whose label is
  broken (missing value, gross "Total", net + vat != gross) stay in split.json but are marked
  use_for_training=false; train.py skips them and records which ones.
- Outputs
    <data>/images/{train,val}/<id>.jpg           original bytes
    <data>/images_<size>/{train,val}/<id>.jpg    resized model input
    <data>/{train,val}.jsonl · <data>/dataset.json · <data>/split.json (copy)
    <out>/split.json · <out>/DATA-CARD.md
- Full mode also pre-downloads Qwen/Qwen3-VL-2B-Instruct at the pinned revision (skip with --no-model).
"""
from __future__ import annotations

import argparse
import io
import json
import shutil
import statistics
import sys
from collections import Counter
from pathlib import Path

from common import (
    BASE_MODEL,
    BASE_MODEL_REVISION,
    DATASET,
    DATASET_REVISION,
    DEFAULT_DATA,
    DEFAULT_OUT,
    EXPECTED_ROWS,
    FIELDS,
    FORBIDDEN_SPLIT,
    GT_KEY,
    IMAGE_SIZE,
    JPEG_QUALITY,
    SEED,
    SMOKE_DATA,
    SMOKE_OUT,
    SPLITS,
    TAG,
    check_tag,
    extract_fields,
    label_issues,
    log,
    pct_1dp,
    sha256_bytes,
    sha256_file,
    target_text,
    to_cents,
    utc_now,
    warn_phase,
    write_json,
    write_text,
)

DATA_MARKER = ".invoiceflow-data"  # only directories carrying this marker are ever wiped


def parse_args() -> argparse.Namespace:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", help=f"result dir (default {DEFAULT_OUT}; with --limit: {SMOKE_OUT})")
    ap.add_argument("--data", help=f"dataset dir (default {DEFAULT_DATA}; with --limit: {SMOKE_DATA})")
    ap.add_argument("--limit", type=int, help="smoke mode: keep only the first N rows of each split")
    ap.add_argument("--image-size", type=int, default=IMAGE_SIZE, help="long side in px (DESIGN 5: 1280)")
    ap.add_argument("--revision", default=DATASET_REVISION, help="HF dataset revision (default: pinned commit)")
    ap.add_argument("--hf-cache", help="huggingface_hub cache dir (default: HF_HOME / ~/.cache/huggingface)")
    ap.add_argument("--no-model", action="store_true", help="full mode: skip pre-downloading the base model (done by default in phase setup)")
    return ap.parse_args()


def download_parquets(revision: str, cache_dir: str | None) -> dict[str, dict]:
    """Download the train and validation parquet files only. {short: {path, repo_file, sha256, bytes}}."""
    from huggingface_hub import hf_hub_download

    out = {}
    for short, hf_split, repo_file in SPLITS:
        assert FORBIDDEN_SPLIT not in Path(repo_file).name, repo_file  # never touch the test split
        log(f"download {DATASET}@{revision[:12]} {repo_file}")
        path = Path(hf_hub_download(DATASET, repo_file, repo_type="dataset", revision=revision, cache_dir=cache_dir))
        out[short] = {"hf_split": hf_split, "path": path, "repo_file": repo_file, "sha256": sha256_file(path), "bytes": path.stat().st_size}
    return out


def prepare_data_dir(data: Path, image_size: int) -> None:
    """Create (or safely reset) the dataset dir. Refuses to wipe a non-empty dir we did not create."""
    if data.exists() and any(data.iterdir()) and not (data / DATA_MARKER).exists():
        sys.exit(f"[{TAG}] {data} is not empty and has no {DATA_MARKER} marker; pass another --data")
    data.mkdir(parents=True, exist_ok=True)
    (data / DATA_MARKER).write_text(f"{TAG} {DATASET}\n")
    for old in data.glob("images*"):
        if old.is_dir():
            shutil.rmtree(old)
    for short, _, _ in SPLITS:
        (data / "images" / short).mkdir(parents=True)
        (data / f"images_{image_size}" / short).mkdir(parents=True)


def status_of(fields: dict) -> str:
    """Problem 03 section 5 (R1-R4 + G7) on the ground truth, for the DATA-CARD distribution only."""
    net, vat, gross = (to_cents(fields[k]) for k in ("net", "vat", "gross"))
    m = sum(fields[k] is None for k in ("invoice_no", "invoice_date", "seller", "client"))
    if gross is None or gross <= 0:
        return "INVALID"
    if (None not in (net, vat) and abs(net + vat - gross) > 1) or m >= 2:
        return "ALERT"
    if gross >= 1_000_000 or m == 1:
        return "WARN"
    return "OK"


def convert_split(meta: dict, short: str, data: Path, image_size: int, limit: int | None) -> list[dict]:
    import pyarrow.parquet as pq
    from PIL import Image

    from common import resize_jpeg

    table = pq.read_table(meta["path"], columns=["image", "ground_truth"])
    meta["rows_in_parquet"] = table.num_rows
    if limit is not None:
        table = table.slice(0, limit)
    rows = []
    for batch in table.to_batches(max_chunksize=32):
        for r in batch.to_pylist():
            img_bytes, name = r["image"]["bytes"], r["image"]["path"]
            iid = Path(name).stem
            with Image.open(io.BytesIO(img_bytes)) as im:
                fmt, (w, h) = im.format, im.size
            if fmt != "JPEG":
                sys.exit(f"[{TAG}] {short}/{name}: unexpected image format {fmt}")
            small, (sw, sh) = resize_jpeg(img_bytes, image_size, JPEG_QUALITY)
            orig_rel = Path("images") / short / f"{iid}.jpg"
            small_rel = Path(f"images_{image_size}") / short / f"{iid}.jpg"
            (data / orig_rel).write_bytes(img_bytes)
            (data / small_rel).write_bytes(small)
            fields, shape = extract_fields(r["ground_truth"])
            issues = label_issues(fields)
            rows.append(
                {
                    "id": iid,
                    "split": short,
                    "file": name,
                    "sha256": sha256_bytes(img_bytes),
                    "width": w,
                    "height": h,
                    "image": str(orig_rel),
                    "image_model": str(small_rel),
                    "model_width": sw,
                    "model_height": sh,
                    "model_sha256": sha256_bytes(small),
                    "gt_shape": shape,
                    "fields": fields,
                    "target": target_text(fields),
                    "label_issues": issues,
                    "use_for_training": not issues,
                    "status": status_of(fields),
                }
            )
    return rows


def write_jsonl(path: Path, rows: list[dict]) -> None:
    tmp = path.with_name(path.name + ".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    tmp.replace(path)


def money_stats(rows: list[dict]) -> str:
    vals = [c / 100 for c in (to_cents(r["fields"]["gross"]) for r in rows) if c is not None]
    if not vals:
        return "—"
    return f"min {min(vals):,.2f} · มัธยฐาน {statistics.median(vals):,.2f} · max {max(vals):,.2f}"


def data_card(meta: dict, rows: dict[str, list[dict]], smoke: bool) -> str:
    L = []
    L.append("# DATA-CARD · InvoiceFlow (โจทย์ 3 · แทร็ก B)")
    L.append("")
    L.append(f"- tag: `{TAG}` · seed: `{SEED}` · สร้างเมื่อ (UTC): `{meta['generated_utc']}` · สร้างโดย `ai/train/prepare_data.py`")
    if smoke:
        L.append(f"- **โหมด SMOKE (`--limit {meta['limit']}`)** · ใช้ทดสอบสคริปต์เท่านั้น ไม่ใช่ไฟล์สำหรับส่ง")
    L.append("")
    L.append("## 1. แหล่งข้อมูล")
    L.append("")
    L.append(f"- Dataset: [`{DATASET}`](https://huggingface.co/datasets/{DATASET}) · revision `{meta['revision']}` · สัญญาอนุญาต MIT")
    L.append(f"- ดาวน์โหลดเฉพาะ 2 ไฟล์ด้านล่าง · **split `{FORBIDDEN_SPLIT}` ไม่ถูกดาวน์โหลดและไม่ถูกอ่าน** (ห้ามใช้ตามโจทย์ข้อ 3 หัวข้อ 2)")
    L.append("")
    L.append("| split | ไฟล์ใน repo | แถวใน parquet | bytes | sha256 |")
    L.append("|---|---|---:|---:|---|")
    for short, _, _ in SPLITS:
        p = meta["parquet"][short]
        L.append(f"| `{p['hf_split']}` | `{p['repo_file']}` | {p['rows_in_parquet']} | {p['bytes']:,} | `{p['sha256']}` |")
    L.append("")
    L.append("## 2. จำนวนรายการ")
    L.append("")
    L.append("| split | ใบ | โจทย์กำหนด | ตรง | ใช้เทรน (เฉลยสมบูรณ์) | เฉลยมีปัญหา |")
    L.append("|---|---:|---:|:---:|---:|---:|")
    for short, _, _ in SPLITS:
        rs = rows[short]
        ok = "✓" if len(rs) == EXPECTED_ROWS[short] else ("— (smoke)" if smoke else "✗")
        used = sum(r["use_for_training"] for r in rs)
        L.append(f"| `{short}` | {len(rs)} | {EXPECTED_ROWS[short]} | {ok} | {used} | {len(rs) - used} |")
    L.append("")
    L.append("- `id` = ชื่อไฟล์ภาพใน Dataset ไม่มีนามสกุล (เช่น `invoice_106`) · ไม่ซ้ำข้าม split · `split.json` เก็บ sha256 ของไฟล์ภาพต้นฉบับ")
    L.append("- split `validation` ใช้เลือก checkpoint (ค่า `acc_all`) เท่านั้น ไม่ใช้เทรน · ไม่ได้สุ่มแบ่งข้อมูลใหม่")
    L.append("")
    L.append("## 3. จำนวนใบที่มีค่าในแต่ละช่อง (7 ช่องของคำตอบ)")
    L.append("")
    L.append("| ช่องคำตอบ | key ใน `gt_parse` | " + " | ".join(f"`{s}` มีค่า" for s, _, _ in SPLITS) + " | " + " | ".join(f"`{s}` ว่าง" for s, _, _ in SPLITS) + " |")
    L.append("|---|---|" + "---:|" * (2 * len(SPLITS)))
    for k in FIELDS:
        have = [sum(r["fields"][k] is not None for r in rows[s]) for s, _, _ in SPLITS]
        miss = [len(rows[s]) - h for (s, _, _), h in zip(SPLITS, have)]
        L.append(f"| `{k}` | `{GT_KEY[k]}` | " + " | ".join(map(str, have)) + " | " + " | ".join(map(str, miss)) + " |")
    L.append("")
    L.append("ยอดเงิน (`gross` แปลงตาม DC-1 เป็นดอลลาร์):")
    L.append("")
    for short, _, _ in SPLITS:
        rs = rows[short]
        no_dollar = sum(1 for r in rs if r["fields"]["gross"] and "$" not in r["fields"]["gross"])
        L.append(f"- `{short}`: {money_stats(rs)} · `gross` ที่ไม่มีเครื่องหมาย `$` ในเฉลย {no_dollar} ใบ (ค่าเซนต์ยังถูก จึงเก็บไว้)")
    L.append("")
    L.append("## 4. การกระจายสถานะจากเฉลย (R1–R4 + G7)")
    L.append("")
    L.append("| split | `OK` | `WARN` | `ALERT` | `INVALID` |")
    L.append("|---|---:|---:|---:|---:|")
    for short, _, _ in SPLITS:
        rs = rows[short]
        sc = Counter(r["status"] for r in rs)
        L.append(f"| `{short}` | " + " | ".join(f"{sc[s]} ({pct_1dp(sc[s], len(rs))}%)" for s in ("OK", "WARN", "ALERT", "INVALID")) + " |")
    L.append("")
    L.append("## 5. คุณภาพเฉลยและการทำความสะอาด")
    L.append("")
    L.append("รูปแบบของ `gt_parse` ใน Dataset มี 3 แบบ (สคริปต์อ่านได้ทุกแบบ):")
    L.append("")
    for short, _, _ in SPLITS:
        sh = Counter(r["gt_shape"] for r in rows[short])
        L.append(f"- `{short}`: " + " · ".join(f"`{k}` {v}" for k, v in sh.most_common()))
    L.append("")
    L.append("ใบที่เฉลยมีปัญหา (ยังอยู่ใน `split.json` แต่ **ไม่ใช้เทรน** เพื่อไม่ให้โมเดลเรียนคำตอบผิด เช่น ใบ `invoice_105` พิมพ์เลขที่ใบ")
    L.append("`11158119` แต่เฉลยไม่มี `invoice_no` · ใบ `invoice_240` พิมพ์ยอดรวม `$ 79,13` แต่เฉลย `gross` เป็น `Total`):")
    L.append("")
    bad = [r for s, _, _ in SPLITS for r in rows[s] if r["label_issues"]]
    if bad:
        L.append("| split | id | ปัญหา |")
        L.append("|---|---|---|")
        for r in bad:
            L.append(f"| `{r['split']}` | `{r['id']}` | " + " · ".join(f"`{i}`" for i in r["label_issues"]) + " |")
    else:
        L.append("- ไม่พบ")
    L.append("")
    L.append("ใบใน `val` ที่เฉลยมีปัญหายังนับใน `acc_all` บน validation ตามเดิม (วัดผลกับเฉลยตามที่ Dataset ให้มา)")
    L.append("")
    sha = {s: Counter(r["sha256"] for r in rows[s]) for s, _, _ in SPLITS}
    L.append(
        f"- ภาพซ้ำ (sha256 เดียวกัน) ภายใน `train`: {sum(v - 1 for v in sha['train'].values() if v > 1)} · ภายใน `val`: "
        f"{sum(v - 1 for v in sha['val'].values() if v > 1)} · ข้าม `train` ↔ `val`: {len(set(sha['train']) & set(sha['val']))}"
    )
    L.append("")
    L.append("## 6. ภาพที่ส่งให้โมเดล")
    L.append("")
    for short, _, _ in SPLITS:
        rs = rows[short]
        src = Counter(f"{r['width']}×{r['height']}" for r in rs)
        dst = Counter(f"{r['model_width']}×{r['model_height']}" for r in rs)
        L.append(f"- `{short}`: ต้นฉบับ " + " · ".join(f"{k} ({v})" for k, v in src.most_common()) + " → ย่อเป็น " + " · ".join(f"{k} ({v})" for k, v in dst.most_common()))
    L.append(
        f"- ย่อให้ด้านยาว {meta['image_size']} px คงสัดส่วน (Lanczos) แล้วเข้ารหัส JPEG quality {JPEG_QUALITY} "
        "ตาม DESIGN หัวข้อ 5 · ค่า `image_size` เดียวกันใช้ตอนเทรน วัดผล และ Serving"
    )
    L.append("")
    L.append("## 7. เป้าหมายการเทรน")
    L.append("")
    L.append("JSON 1 ก้อน 7 ช่องเรียงตาม system prompt ของ B08 (`ai/prompt/system.txt`) ค่าคัดลอกจากเฉลยตามที่พิมพ์ ช่องว่างเป็น `null` ตัวอย่าง:")
    L.append("")
    ex = next((r for r in rows["train"] if r["use_for_training"]), None)
    if ex:
        L.append("```json")
        L.append(ex["target"])
        L.append("```")
    L.append("")
    return "\n".join(L)


def main() -> None:
    args = parse_args()
    check_tag()
    smoke = args.limit is not None
    if smoke and args.limit < 1:
        sys.exit("--limit must be >= 1")
    if args.image_size != IMAGE_SIZE:
        log(f"WARNING --image-size {args.image_size} differs from DESIGN 5 ({IMAGE_SIZE}); Dispatcher and eval must use the same value")
    out = (Path(args.out).expanduser() if args.out else (SMOKE_OUT if smoke else DEFAULT_OUT)).resolve()
    data = (Path(args.data).expanduser() if args.data else (SMOKE_DATA if smoke else DEFAULT_DATA)).resolve()
    if not smoke:
        warn_phase("setup")
    log(f"prepare_data mode={'SMOKE limit=' + str(args.limit) if smoke else 'FULL'} image_size={args.image_size} out={out} data={data}")

    parquets = download_parquets(args.revision, args.hf_cache)
    prepare_data_dir(data, args.image_size)
    rows = {}
    for short, _, _ in SPLITS:
        rows[short] = convert_split(parquets[short], short, data, args.image_size, args.limit)
        rs = rows[short]
        log(f"{short}: {len(rs)} rows (parquet {parquets[short]['rows_in_parquet']}) · use_for_training {sum(r['use_for_training'] for r in rs)} · label issues {sum(not r['use_for_training'] for r in rs)}")

    ids = [r["id"] for s, _, _ in SPLITS for r in rows[s]]
    if len(ids) != len(set(ids)):
        dups = sorted(k for k, v in Counter(ids).items() if v > 1)
        sys.exit(f"[{TAG}] image ids are not unique across splits: {dups[:10]}")
    if not smoke:
        bad = {s: len(rows[s]) for s in EXPECTED_ROWS if len(rows[s]) != EXPECTED_ROWS[s]}
        if bad:
            sys.exit(f"[{TAG}] row counts {bad} != expected {EXPECTED_ROWS}; split.json NOT written")

    split = {s: [{"id": r["id"], "sha256": r["sha256"]} for r in rows[s]] for s, _, _ in SPLITS}
    meta = {
        "tag": TAG,
        "dataset": DATASET,
        "revision": args.revision,
        "generated_utc": utc_now(),
        "limit": args.limit,
        "image_size": args.image_size,
        "jpeg_quality": JPEG_QUALITY,
        "fields": list(FIELDS),
        "counts": {s: len(rows[s]) for s, _, _ in SPLITS},
        "use_for_training": {s: sum(r["use_for_training"] for r in rows[s]) for s, _, _ in SPLITS},
        "parquet": {s: {k: (str(v) if isinstance(v, Path) else v) for k, v in p.items()} for s, p in parquets.items()},
    }
    for short, _, _ in SPLITS:
        write_jsonl(data / f"{short}.jsonl", rows[short])
    write_json(data / "dataset.json", meta)
    write_json(data / "split.json", split)  # train.py compares this with <out>/split.json
    write_json(out / "split.json", split)
    write_text(out / "DATA-CARD.md", data_card({**meta, "parquet": parquets}, rows, smoke))
    log(f"wrote {out / 'split.json'} (train {len(split['train'])} · val {len(split['val'])}) · {out / 'DATA-CARD.md'}")
    log(f"dataset ready: {data} (train.jsonl · val.jsonl · images_{args.image_size}/)")
    if not smoke and not args.no_model:
        # phase setup also fetches the base model, so the 60-minute `train` phase does not spend time downloading
        from huggingface_hub import snapshot_download

        log(f"download base model {BASE_MODEL}@{BASE_MODEL_REVISION[:12]} (train.py and vLLM read the same HF cache)")
        path = snapshot_download(BASE_MODEL, revision=BASE_MODEL_REVISION, cache_dir=args.hf_cache)
        log(f"base model ready: {path}")


if __name__ == "__main__":
    main()
