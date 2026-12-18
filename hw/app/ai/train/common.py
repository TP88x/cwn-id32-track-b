"""Shared constants and helpers for ai/train (prepare_data.py · train.py) · InvoiceFlow track B.

Plain Python + Pillow only (no torch / transformers import), so prepare_data.py and
`train.py --dry-run` run on any machine. Sources:
- /workspace/ref/hw/README.md: nonce -> SEED, result-file formats
- /workspace/ref/hw/problems/03_invoiceflow.md: dataset, splits, DC-1 money rule, metrics (section 6)
- /workspace/ref/b/DESIGN.md 5 / 5.2 / 9.3: request format, image_size 1280 + JPEG q90, answer parsing, LoRA plan
- ai/prompt/system.txt (block B08): the system prompt used word for word by Baseline, training, eval and Serving
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import random
import re
import sys
from datetime import datetime, timezone
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

# ---------------------------------------------------------------- identity (README: ค่าที่ได้จาก nonce)
TAG = "hw-32b-xp4xcb"
NONCE = "xp4xcbpv3r5m"
SEED = int(hashlib.sha256(NONCE.encode()).hexdigest()[:8], 16)
assert SEED == 3764752060, SEED  # REQUIREMENTS.md FR-22 / NFR-10

# ---------------------------------------------------------------- model + request (problem 03 section 3 · DESIGN 5)
BASE_MODEL = "Qwen/Qwen3-VL-2B-Instruct"
BASE_MODEL_REVISION = "89644892e4d85e24eaac8bacfd4f463576704203"  # HF commit, checked 2026-12-18
ADAPTER_NAME = "invoiceflow-lora"  # vLLM --lora-modules name (DESIGN 9.1)
MAX_TOKENS = 256  # problem 03 section 3
IMAGE_SIZE = 1280  # DESIGN 5: long side 1,280 px, aspect kept
JPEG_QUALITY = 90  # DESIGN 5: re-encoded as JPEG quality 90 before it goes into the data URL
USER_TEXT = "Read this invoice and return the JSON object."  # DESIGN 5 user message (B08 board note)
MAX_LORA_RANK = 16  # vLLM is started with --max-lora-rank 16 (DESIGN 9.1)

# ---------------------------------------------------------------- dataset (problem 03 section 2)
DATASET = "katanaml-org/invoices-donut-data-v1"
DATASET_REVISION = "d2cde298e79c94fb05bc320999deb4b7889b0464"  # HF commit, checked 2026-12-18
# (short name used in split.json / on disk, HF split, parquet file in the repo at DATASET_REVISION)
SPLITS = (
    ("train", "train", "data/train-00000-of-00001-a5c51039eab2980a.parquet"),
    ("val", "validation", "data/validation-00000-of-00001-b8a5c4a6237baf25.parquet"),
)
FORBIDDEN_SPLIT = "test"  # never downloaded, never read (problem 03 section 2)
EXPECTED_ROWS = {"train": 425, "val": 50}

# The 7 answer keys in order (problem 03 section 4 · B08) and where each one lives in ground_truth.gt_parse
FIELDS = ("invoice_no", "invoice_date", "seller", "client", "net", "vat", "gross")
TEXT_FIELDS = FIELDS[:4]
MONEY_FIELDS = FIELDS[4:]
GT_KEY = {
    "invoice_no": "invoice_no",
    "invoice_date": "invoice_date",
    "seller": "seller",
    "client": "client",
    "net": "total_net_worth",
    "vat": "total_vat",
    "gross": "total_gross_worth",
}

# ---------------------------------------------------------------- paths
TRAIN_DIR = Path(__file__).resolve().parent  # app/ai/train
APP_DIR = TRAIN_DIR.parents[1]  # app/
PROMPT_FILE = APP_DIR / "ai" / "prompt" / "system.txt"  # block B08
HW_HOME = Path(os.environ.get("HW_HOME", "~/hw")).expanduser()
DEFAULT_OUT = HW_HOME / "results" / "train"  # watched by recorder.py on the rented machine
DEFAULT_DATA = HW_HOME / "data" / "invoices-donut"  # images + jsonl (NOT under results/)
DEFAULT_RUNS = HW_HOME / "runs" / ADAPTER_NAME  # per-epoch adapters (NOT under results/)
# --limit / --smoke / --dry-run never touch ~/hw/results: recorder.py hashes everything there.
SMOKE_ROOT = TRAIN_DIR / ".smoke"
SMOKE_OUT = SMOKE_ROOT / "results" / "train"
SMOKE_DATA = SMOKE_ROOT / "data" / "invoices-donut"
SMOKE_RUNS = SMOKE_ROOT / "runs" / ADAPTER_NAME


def check_tag() -> None:
    """Refuse to run with a different STUDENT_TAG in the environment (K2: tag of every log line)."""
    env_tag = os.environ.get("STUDENT_TAG")
    if env_tag and env_tag != TAG:
        sys.exit(f"[{TAG}] STUDENT_TAG={env_tag!r} in environment does not match {TAG!r}; refusing to run")


def utc_now() -> str:
    """UTC timestamp with milliseconds, e.g. 2026-12-18T21:40:01.123Z."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def log(msg: str) -> None:
    print(f"[{TAG}] {utc_now()} {msg}", flush=True)


def warn_phase(expected: str) -> None:
    phase_file = HW_HOME / "PHASE"
    if phase_file.is_file():
        phase = phase_file.read_text().strip()
        if phase != expected:
            log(f"WARNING ~/hw/PHASE is {phase!r}, expected {expected!r} for this step")


def sha256_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def sha256_text(s: str) -> str:
    return hashlib.sha256(s.encode("utf-8")).hexdigest()


def sha256_file(path: Path, chunk: int = 1 << 20) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(chunk), b""):
            h.update(block)
    return h.hexdigest()


def write_json(path: Path, obj) -> None:
    """Write JSON atomically (tmp file + rename) so a watcher never hashes a half-written file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(obj, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def read_jsonl(path: Path) -> list[dict]:
    with open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def seed_everything(seed: int = SEED) -> None:
    """Seed python, numpy, torch and transformers (whichever are installed)."""
    os.environ["PYTHONHASHSEED"] = str(seed)  # inherited by DDP / dataloader subprocesses
    random.seed(seed)
    try:
        import numpy as np

        np.random.seed(seed)  # SEED < 2**32, accepted by numpy
    except ImportError:
        pass
    try:
        import torch

        torch.manual_seed(seed)
        if torch.cuda.is_available():
            torch.cuda.manual_seed_all(seed)
    except ImportError:
        pass
    try:
        from transformers import set_seed

        set_seed(seed)
    except ImportError:
        pass


def pct_1dp(num: int | float, den: int | float) -> float | None:
    """num / den x 100, half-up to 1 decimal (problem 03 section 6). None when den == 0."""
    if not den:
        return None
    value = Decimal(str(num)) * Decimal(100) / Decimal(str(den))
    return float(value.quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


# ---------------------------------------------------------------- system prompt (block B08)
def load_system_prompt(path: str | Path | None = None) -> tuple[str, Path]:
    """Return (system message content, source file).

    The content is system.txt with leading/trailing whitespace removed (the file ends with a newline).
    Its sha256 goes into train-config.json as `system_prompt_sha256`, so eval and Serving can prove
    they send the very same text.
    """
    src = Path(path).expanduser() if path else PROMPT_FILE
    if not src.is_file():
        sys.exit(f"[{TAG}] system prompt not found: {src} (block B08 writes ai/prompt/system.txt)")
    text = src.read_text(encoding="utf-8").strip()
    if not text:
        sys.exit(f"[{TAG}] system prompt {src} is empty")
    return text, src


def chat_messages(system_prompt: str) -> list[dict]:
    """Messages exactly as DESIGN 5 sends them (the image is the first part of the user turn)."""
    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": [{"type": "image"}, {"type": "text", "text": USER_TEXT}]},
    ]


# ---------------------------------------------------------------- DC-1 / DC-2 (REQUIREMENTS.md · DESIGN 5.2)
_MONEY_RE = re.compile(r"([+-]?)([0-9]+)(?:\.([0-9]*))?")


def to_cents(value) -> int | None:
    """DC-1: drop `$` and every whitespace -> `,` becomes the decimal point -> x100, half-up, integer math.

    "$ 192,81" -> 19281 · "$ 8 825,67" -> 882567 · "$ -5,00" -> -500 · "abc" / None -> None
    """
    if value is None or isinstance(value, bool):
        return None
    s = re.sub(r"\s+", "", str(value).replace("$", "")).replace(",", ".")
    m = _MONEY_RE.fullmatch(s)
    if not m:
        return None
    sign, whole, frac = m.group(1), m.group(2), m.group(3) or ""
    cents = int(whole) * 100 + int((frac + "00")[:2])
    if len(frac) > 2 and frac[2] >= "5":  # half-up on the magnitude
        cents += 1
    return -cents if sign == "-" else cents


def norm_text(value) -> str | None:
    """DC-2: trim; empty or null -> None. Non-string JSON scalars are kept as their text."""
    if value is None or isinstance(value, (dict, list)):
        return None
    s = str(value).strip()
    return s or None


def parse_answer(text: str | None) -> dict | None:
    """DESIGN 5.2 steps 1-3 (no conf_pct: that needs logprobs, see ai/eval).

    Not a JSON object or any of the 7 keys missing -> None (DC-4).
    """
    if text is None:
        return None
    try:
        obj = json.loads(text)
    except (ValueError, TypeError):
        return None
    if not isinstance(obj, dict) or any(k not in obj for k in FIELDS):
        return None
    ans = {k: norm_text(obj[k]) for k in TEXT_FIELDS}
    ans.update({f"{k}_c": to_cents(obj[k]) for k in MONEY_FIELDS})
    return ans


# ---------------------------------------------------------------- ground truth -> 7 fields + training target
def gt_shape(gt_parse: dict) -> str:
    if "header" in gt_parse or "summary" in gt_parse:
        return "nested"
    if len(gt_parse) == 1 and isinstance(next(iter(gt_parse.values())), dict):
        return "wrapped:" + next(iter(gt_parse))  # e.g. {"None": {...flat keys...}}
    return "flat"


def _find_key(node, key: str):
    """Depth-first search for a scalar `key` anywhere in gt_parse except inside line items."""
    if isinstance(node, dict):
        if key in node and not isinstance(node[key], (dict, list)):
            return node[key]
        for k, v in node.items():
            if k in ("items", "item"):
                continue
            found = _find_key(v, key)
            if found is not None:
                return found
    return None


def extract_fields(ground_truth: str) -> tuple[dict, str]:
    """ground_truth JSON text -> ({7 fields: str | None}, shape).

    The dataset stores gt_parse in 3 shapes (checked on all 475 train + validation rows):
    nested header/summary · flat · {"None": {flat}}. Values are copied as printed (DC-2 trim only);
    seller / client keep the address that follows the name (B08 note).
    """
    gt_parse = json.loads(ground_truth)["gt_parse"]
    fields = {k: norm_text(_find_key(gt_parse, GT_KEY[k])) for k in FIELDS}
    return fields, gt_shape(gt_parse)


def target_text(fields: dict) -> str:
    """Training target: one JSON object, 7 keys in order, null for a missing value (format of problem 03 section 4)."""
    return json.dumps({k: fields[k] for k in FIELDS}, ensure_ascii=False)


def label_issues(fields: dict) -> list[str]:
    """Reasons a ground-truth row looks wrong. Rows with issues are kept in split.json but not trained on.

    Checked by eye on the images: e.g. invoice_105 prints "Invoice no: 11158119" but its label has no
    invoice_no; invoice_240 prints "$ 79,13" but its gross label is "Total".
    """
    issues = [f"missing:{k}" for k in FIELDS if fields[k] is None]
    cents = {k: to_cents(fields[k]) for k in MONEY_FIELDS}
    issues += [f"not_money:{k}" for k in MONEY_FIELDS if fields[k] is not None and cents[k] is None]
    if None not in cents.values() and abs(cents["net"] + cents["vat"] - cents["gross"]) > 1:
        issues.append("net+vat!=gross")
    return issues


def gt_answer(fields: dict) -> dict:
    """Ground truth in the `answer` shape (DC-1 / DC-2), for metrics."""
    ans = {k: norm_text(fields[k]) for k in TEXT_FIELDS}
    ans.update({f"{k}_c": to_cents(fields[k]) for k in MONEY_FIELDS})
    return ans


def score(answers: list[dict | None], truths: list[dict]) -> dict:
    """Problem 03 section 6: acc_invoice_no · acc_invoice_date · acc_gross · acc_all (1 dp).

    A null answer counts as wrong on every field. Text compares exactly after trimming, money in cents.
    """
    n = len(truths)
    hit = {"invoice_no": 0, "invoice_date": 0, "gross": 0, "all": 0}
    for a, t in zip(answers, truths):
        if a is None:
            continue
        ok_no = a["invoice_no"] == t["invoice_no"]
        ok_date = a["invoice_date"] == t["invoice_date"]
        ok_gross = a["gross_c"] == t["gross_c"]
        hit["invoice_no"] += ok_no
        hit["invoice_date"] += ok_date
        hit["gross"] += ok_gross
        hit["all"] += ok_no and ok_date and ok_gross
    return {"n": n, **{f"acc_{k}": pct_1dp(v, n) for k, v in hit.items()}}


# ---------------------------------------------------------------- image (DESIGN 5: same in training, eval and Serving)
def resize_jpeg(img_bytes: bytes, image_size: int = IMAGE_SIZE, quality: int = JPEG_QUALITY) -> tuple[bytes, tuple[int, int]]:
    """Long side -> image_size px (aspect kept, never upscaled) -> RGB JPEG `quality`.

    2481 x 3508 -> 905 x 1280. Returns (jpeg bytes, (width, height)).
    """
    from PIL import Image, ImageOps

    with Image.open(io.BytesIO(img_bytes)) as im:
        im = ImageOps.exif_transpose(im).convert("RGB")
        w, h = im.size
        if max(w, h) > image_size:
            scale = image_size / max(w, h)
            size = (image_size, max(1, round(h * scale))) if w >= h else (max(1, round(w * scale)), image_size)
            im = im.resize(size, Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, format="JPEG", quality=quality)
        return buf.getvalue(), im.size
