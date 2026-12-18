"""Phase `train` (M2): LoRA on Qwen/Qwen3-VL-2B-Instruct -> 7-field invoice JSON, checkpoint chosen on validation.

    echo train > ~/hw/PHASE
    python ai/train/train.py                       # 1 GPU (cuda:0) · results -> ~/hw/results/train
    python ai/train/train.py --gpus 2              # DDP on GPU 0,1 (re-launches itself with torch.distributed.run)
    python ai/train/train.py --smoke               # real model, data from `prepare_data.py --limit 4`, -> ai/train/.smoke/
    python ai/train/train.py --smoke --dry-run     # no GPU, no model download: checks config + dataset, then runs
                                                   # the same loop with a tiny CPU stand-in model to write every file

Inputs   <data> from prepare_data.py (default ~/hw/data/invoices-donut): train.jsonl · val.jsonl · images_<size>/ ·
         dataset.json · split.json · system prompt ai/prompt/system.txt (block B08)
Outputs  (--out, default ~/hw/results/train, written while the run is going; README "รูปแบบของไฟล์ผล")
    train-config.json   tag · base_model · method · seed · epochs · batch_size · learning_rate · image_size ·
                        lora_rank · gpus · selected_checkpoint + extras (alpha, targets, prompt sha256, skipped rows ...)
    train-log.csv       tag,ts_utc,step,epoch,train_loss,lr,gpu_mem_mb      one row per optimizer step
    val-log.csv         tag,ts_utc,epoch,step,val_loss,val_metric           one row per epoch (val_metric = acc_all)
    curves.png          loss per step / per epoch · validation acc_all · learning rate
    model-card.json     tag · base_model · train_seconds · best_epoch · files[{name, sha256, bytes}] (+ per-epoch table)
    weights/adapter/    selected LoRA adapter (vLLM: --lora-modules invoiceflow-lora=<out>/weights/adapter)
    weights/adapter.tar.gz   Release asset (deterministic tar: sorted, mtime 0)
Per-epoch adapters and validation generations go to --runs-dir (default ~/hw/runs/invoiceflow-lora), not results/.

Rules followed (problem 03 section 3 · DESIGN 9.3 · REQUIREMENTS FR-22 / NFR-05 / NFR-10)
- seed = SEED (3764752060) for python / numpy / torch / transformers; data order from torch.Generator(SEED + epoch).
- LoRA rank 16 · alpha 32 · dropout 0.05 on q/k/v/o/gate/up/down of the language model only (the vision
  tower uses other module names and is checked to carry no LoRA) · bf16 · gradient checkpointing.
- Same system prompt (ai/prompt/system.txt, stripped), user text, image_size 1280 + JPEG q90 as the Dispatcher.
  Loss only on the assistant answer (JSON + <|im_end|>), exactly the tokens vLLM generates after the prompt.
- Train rows with broken labels (prepare_data.py `use_for_training=false`) are skipped and listed in train-config.json.
- Validation every epoch: val_loss + acc_all (problem 03 section 6) from greedy decoding, max_new_tokens 256.
  Checkpoint = max acc_all, then min val_loss, then the earlier epoch. The test split is never touched.
- Stops itself before --budget-min (55) minutes from launch: before every step it checks that the step, a
  validation pass and --reserve-min still fit; an epoch only starts if at least half of it fits.
"""
from __future__ import annotations

import argparse
import contextlib
import csv
import gzip
import importlib.util
import json
import math
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import time
from datetime import timedelta
from pathlib import Path

from common import (
    ADAPTER_NAME,
    BASE_MODEL,
    BASE_MODEL_REVISION,
    DATASET,
    DATASET_REVISION,
    DEFAULT_DATA,
    DEFAULT_OUT,
    DEFAULT_RUNS,
    EXPECTED_ROWS,
    FIELDS,
    IMAGE_SIZE,
    JPEG_QUALITY,
    MAX_LORA_RANK,
    MAX_TOKENS,
    SEED,
    SMOKE_DATA,
    SMOKE_OUT,
    SMOKE_ROOT,
    SMOKE_RUNS,
    TAG,
    USER_TEXT,
    chat_messages,
    check_tag,
    gt_answer,
    load_system_prompt,
    log,
    parse_answer,
    read_jsonl,
    score,
    seed_everything,
    sha256_file,
    sha256_text,
    utc_now,
    warn_phase,
    write_json,
)

T0 = float(os.environ.get("B09_T0") or time.time())  # wall clock of the launch (the DDP launcher passes it on)
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")  # dataloader workers fork after the tokenizer is used

LORA_TARGETS = ["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"]
TRAIN_LOG_COLS = ["tag", "ts_utc", "step", "epoch", "train_loss", "lr", "gpu_mem_mb"]
VAL_LOG_COLS = ["tag", "ts_utc", "epoch", "step", "val_loss", "val_metric"]
RESULT_FILES = ("train-config.json", "train-log.csv", "val-log.csv", "curves.png", "model-card.json")
RELEASE_ASSET = "adapter.tar.gz"


# ====================================================================== arguments
def parse_args() -> argparse.Namespace:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--smoke", action="store_true", help="tiny run on the --limit data of prepare_data.py, results under ai/train/.smoke/")
    ap.add_argument("--dry-run", action="store_true", help="no GPU / no model: check config + dataset, rehearse the loop with a CPU stand-in")
    ap.add_argument("--data", help=f"dataset dir from prepare_data.py (default {DEFAULT_DATA}; smoke: {SMOKE_DATA})")
    ap.add_argument("--out", help=f"result dir (default {DEFAULT_OUT}; smoke: {SMOKE_OUT}; dry-run without smoke: {SMOKE_ROOT}/dry-run/results/train)")
    ap.add_argument("--runs-dir", help=f"per-epoch adapters (default {DEFAULT_RUNS}; smoke: {SMOKE_RUNS})")
    ap.add_argument("--gpus", type=int, choices=(1, 2), default=1, help="1 = cuda:0 · 2 = DDP on GPU 0,1")
    ap.add_argument("--device", help="override the device of a 1-GPU run (cuda, cuda:1, cpu)")
    ap.add_argument("--model", default=BASE_MODEL)
    ap.add_argument("--model-revision", default=BASE_MODEL_REVISION)
    ap.add_argument("--system-prompt", help="system prompt file (default ai/prompt/system.txt from block B08)")
    ap.add_argument("--epochs", type=int, default=4, help="planned epochs (fewer if the time budget runs out)")
    ap.add_argument("--batch-size", type=int, default=8, help="samples per optimizer step over all GPUs")
    ap.add_argument("--micro-batch", type=int, default=2, help="samples per forward pass per GPU (grad accumulation fills the rest)")
    ap.add_argument("--lr", type=float, default=2e-4)
    ap.add_argument("--warmup-ratio", type=float, default=0.05)
    ap.add_argument("--weight-decay", type=float, default=0.0)
    ap.add_argument("--max-grad-norm", type=float, default=1.0)
    ap.add_argument("--lora-rank", type=int, default=16)
    ap.add_argument("--lora-alpha", type=int, default=32)
    ap.add_argument("--lora-dropout", type=float, default=0.05)
    ap.add_argument("--image-size", type=int, default=IMAGE_SIZE, help="must equal the value prepare_data.py used (DESIGN 5: 1280)")
    ap.add_argument("--max-new-tokens", type=int, default=MAX_TOKENS)
    ap.add_argument("--dtype", choices=("auto", "bfloat16", "float32"), default="auto",
                    help="auto = bfloat16 on CUDA (L4), float32 on CPU (CPUs without bf16 units emulate it very slowly)")
    ap.add_argument("--val-batch", type=int, default=8, help="images per generate() call during validation")
    ap.add_argument("--workers", type=int, default=4, help="dataloader workers per GPU")
    ap.add_argument("--max-steps", type=int, help="debug: stop after N optimizer steps in total")
    ap.add_argument("--include-bad-labels", action="store_true", help="also train on rows whose label prepare_data.py flagged")
    ap.add_argument("--budget-min", type=float, default=55.0, help="hard wall-clock budget from launch to the last file")
    ap.add_argument("--reserve-min", type=float, default=3.0, help="minutes kept for copying, tar, card and plot")
    ap.add_argument("--overwrite", action="store_true", help="replace train-log.csv etc. of an earlier run in --out")
    args = ap.parse_args()
    if args.smoke:
        args.epochs = min(args.epochs, 2)
        args.batch_size, args.micro_batch, args.val_batch = 2, 1, 2
        args.workers = 0
        args.budget_min, args.reserve_min = min(args.budget_min, 30.0), 1.0
    if args.dry_run:
        args.workers = 0
    return args


def resolve_paths(args) -> tuple[Path, Path, Path]:
    if args.smoke:
        data, out, runs = SMOKE_DATA, SMOKE_OUT, SMOKE_RUNS
    elif args.dry_run:
        data, out, runs = DEFAULT_DATA, SMOKE_ROOT / "dry-run" / "results" / "train", SMOKE_ROOT / "dry-run" / "runs"
    else:
        data, out, runs = DEFAULT_DATA, DEFAULT_OUT, DEFAULT_RUNS
    pick = lambda given, default: (Path(given).expanduser() if given else default).resolve()  # noqa: E731
    return pick(args.data, data), pick(args.out, out), pick(args.runs_dir, runs)


# ====================================================================== distributed helpers
class Dist:
    """rank / world and the few collectives the loop needs (no-ops on 1 process)."""

    def __init__(self, args):
        self.rank, self.world, self.local_rank = 0, 1, 0
        self.ddp = int(os.environ.get("WORLD_SIZE", "1")) > 1
        if self.ddp:
            import torch
            import torch.distributed as dist

            self.local_rank = int(os.environ["LOCAL_RANK"])
            if args.dry_run:  # --dry-run --gpus 2: same DDP code path, gloo on CPU around the stand-in model
                dist.init_process_group("gloo", timeout=timedelta(minutes=30))
                self.device = torch.device("cpu")
            else:
                torch.cuda.set_device(self.local_rank)
                dist.init_process_group("nccl", timeout=timedelta(minutes=30))
                self.device = torch.device("cuda", self.local_rank)
            self.rank, self.world = dist.get_rank(), dist.get_world_size()
        elif args.dry_run:
            self.device = "cpu"
        else:
            import torch

            if args.device:
                self.device = torch.device(args.device)
            elif torch.cuda.is_available():
                self.device = torch.device("cuda", 0)
            elif args.smoke:
                log("WARNING no CUDA device: smoke run on CPU (slow, bf16 on CPU)")
                self.device = torch.device("cpu")
            else:
                sys.exit(f"[{TAG}] no CUDA device; the real run needs a GPU (use --smoke --dry-run to check without one)")

    @property
    def main(self) -> bool:
        return self.rank == 0

    def sum(self, values: list[float]) -> list[float]:
        if not self.ddp:
            return values
        import torch
        import torch.distributed as dist

        t = torch.tensor(values, dtype=torch.float64, device=self.device)
        dist.all_reduce(t)
        return t.tolist()

    def any(self, flag: bool) -> bool:
        return self.sum([1.0 if flag else 0.0])[0] > 0 if self.ddp else flag

    def gather(self, obj) -> list:
        if not self.ddp:
            return [obj]
        import torch.distributed as dist

        out = [None] * self.world
        dist.all_gather_object(out, obj)
        return out

    def barrier(self) -> None:
        if self.ddp:
            import torch.distributed as dist

            dist.barrier()

    def close(self) -> None:
        if self.ddp:
            import torch.distributed as dist

            dist.destroy_process_group()


def relaunch_ddp(args) -> None:
    """--gpus 2 from a plain `python train.py`: start torch.distributed.run with 2 processes and wait."""
    if importlib.util.find_spec("torch") is None:
        sys.exit(f"[{TAG}] --gpus 2 needs torch")
    import torch

    if not args.dry_run and torch.cuda.device_count() < args.gpus:
        sys.exit(f"[{TAG}] --gpus {args.gpus} but only {torch.cuda.device_count()} CUDA device(s) visible")
    cmd = [sys.executable, "-m", "torch.distributed.run", "--standalone", "--nnodes=1", f"--nproc_per_node={args.gpus}", str(Path(__file__).resolve()), *sys.argv[1:]]
    log(f"DDP launch ({'gloo on CPU, dry-run' if args.dry_run else 'nccl'}): " + " ".join(cmd))
    sys.exit(subprocess.call(cmd, env={**os.environ, "B09_T0": repr(T0)}))


# ====================================================================== checks (also the whole of --dry-run's first half)
class Checks:
    def __init__(self):
        self.items: list[tuple[str, str, str]] = []

    def add(self, level: str, what: str, detail: str = "") -> None:
        self.items.append((level, what, detail))

    def ok(self, cond: bool, what: str, detail: str = "", level: str = "FAIL") -> bool:
        self.add("PASS" if cond else level, what, detail)
        return cond

    @property
    def failed(self) -> list:
        return [i for i in self.items if i[0] == "FAIL"]

    def report(self) -> None:
        for level, what, detail in self.items:
            log(f"check {level:4} {what}" + (f" · {detail}" if detail else ""))


def check_config(args, world: int, ck: Checks) -> None:
    ck.ok(SEED == 3764752060, "seed = SEED from the nonce", str(SEED))
    ck.ok(1 <= args.lora_rank <= MAX_LORA_RANK, f"lora_rank in 1..{MAX_LORA_RANK} (vLLM --max-lora-rank {MAX_LORA_RANK})", str(args.lora_rank))
    ck.ok(args.lora_alpha > 0 and 0 <= args.lora_dropout < 1, "lora_alpha > 0 and 0 <= lora_dropout < 1", f"{args.lora_alpha} · {args.lora_dropout}")
    ck.ok(args.epochs >= 1, "epochs >= 1", str(args.epochs))
    ck.ok(0 < args.lr <= 1e-2, "0 < learning_rate <= 1e-2", str(args.lr))
    per_step = args.micro_batch * world
    ck.ok(args.batch_size % per_step == 0 and args.batch_size >= per_step, "batch_size divisible by micro_batch x GPUs",
          f"{args.batch_size} = {args.micro_batch} x {world} x {args.batch_size // max(per_step, 1)}")
    ck.ok(args.image_size == IMAGE_SIZE, f"image_size = {IMAGE_SIZE} (DESIGN 5, same as Dispatcher / eval / Serving)", str(args.image_size),
          level="FAIL" if not args.smoke else "WARN")
    ck.ok(args.max_new_tokens == MAX_TOKENS, f"max_new_tokens = {MAX_TOKENS} (problem 03 section 3)", str(args.max_new_tokens), level="WARN")
    ck.ok(args.budget_min <= 55.0, "budget_min <= 55 (phase `train` must stay under 60 min)", str(args.budget_min))
    ck.ok(args.reserve_min < args.budget_min, "reserve_min < budget_min", f"{args.reserve_min} < {args.budget_min}")
    ck.ok(0 <= args.warmup_ratio < 1, "0 <= warmup_ratio < 1", str(args.warmup_ratio))


def check_dataset(args, data: Path, out: Path, ck: Checks, deep: bool) -> dict:
    """Validate what prepare_data.py wrote. deep=True also re-hashes every image (dry-run)."""
    from PIL import Image

    meta_path = data / "dataset.json"
    if not ck.ok(meta_path.is_file(), "dataset.json present", str(meta_path)):
        ck.add("FAIL", "run prepare_data.py first", f"python ai/train/prepare_data.py{' --limit 4' if args.smoke else ''}")
        return {}
    meta = json.loads(meta_path.read_text())
    ck.ok(meta.get("dataset") == DATASET and meta.get("revision") == DATASET_REVISION, "dataset + pinned revision",
          f"{meta.get('dataset')}@{str(meta.get('revision'))[:12]}", level="WARN")
    ck.ok(meta.get("image_size") == args.image_size, "image_size of prepared images = --image-size", f"{meta.get('image_size')} vs {args.image_size}")
    ck.ok(meta.get("jpeg_quality") == JPEG_QUALITY, f"JPEG quality {JPEG_QUALITY}", str(meta.get("jpeg_quality")))
    ck.ok(set(meta.get("counts", {})) == {"train", "val"}, "only train + validation prepared (no test split)", str(sorted(meta.get("counts", {}))))
    split_data = json.loads((data / "split.json").read_text()) if (data / "split.json").is_file() else None
    split_out_path = out / "split.json"
    if not split_out_path.is_file() and args.dry_run and split_data is not None:
        write_json(split_out_path, split_data)  # dry-run result dir is a scratch copy
        ck.add("INFO", "split.json copied into the dry-run result dir", str(split_out_path))
    split_out = json.loads(split_out_path.read_text()) if split_out_path.is_file() else None
    ck.ok(split_out is not None, "split.json in the result dir (written in phase setup)", str(split_out_path))
    ck.ok(split_out is not None and split_out == split_data, "split.json in result dir = split.json of the dataset")
    rows = {}
    for short in ("train", "val"):
        path = data / f"{short}.jsonl"
        if not ck.ok(path.is_file(), f"{short}.jsonl present", str(path)):
            return {}
        rows[short] = read_jsonl(path)
        n_exp = EXPECTED_ROWS[short]
        limited = meta.get("limit") is not None
        ck.ok(len(rows[short]) == n_exp or (limited and (args.smoke or args.dry_run)), f"{short}: {n_exp} rows (problem 03 section 2)",
              f"{len(rows[short])}" + (f" (--limit {meta['limit']})" if limited else ""))
        if limited and not args.smoke and not args.dry_run:
            ck.add("FAIL", f"{short}: dataset was prepared with --limit; the real run needs the full split")
        listed = [(e["id"], e["sha256"]) for e in (split_out or {}).get(short, [])]
        ck.ok(listed == [(r["id"], r["sha256"]) for r in rows[short]], f"{short}: ids + sha256 match split.json")
        missing = [r["id"] for r in rows[short] if not (data / r["image_model"]).is_file()]
        ck.ok(not missing, f"{short}: resized images present", f"missing {missing[:5]}" if missing else f"{len(rows[short])} files")
        bad_target, bad_size, bad_hash = [], [], []
        for r in rows[short]:
            try:
                obj = json.loads(r["target"])
                good = list(obj) == list(FIELDS) and parse_answer(r["target"]) == gt_answer(r["fields"])
            except ValueError:
                good = False
            if not good:
                bad_target.append(r["id"])
            if deep and r["id"] not in missing:
                with Image.open(data / r["image_model"]) as im:
                    if max(im.size) != min(args.image_size, max(r["width"], r["height"])) or im.format != "JPEG":
                        bad_size.append(r["id"])
                if sha256_file(data / r["image"]) != r["sha256"] or sha256_file(data / r["image_model"]) != r["model_sha256"]:
                    bad_hash.append(r["id"])
        ck.ok(not bad_target, f"{short}: targets are 7-key JSON in prompt order and round-trip through DC-1/DC-2", ", ".join(bad_target[:5]))
        if deep:
            ck.ok(not bad_size, f"{short}: model images are JPEG with long side {args.image_size}", ", ".join(bad_size[:5]))
            ck.ok(not bad_hash, f"{short}: image files match their sha256", ", ".join(bad_hash[:5]))
    train_used = [r for r in rows["train"] if r["use_for_training"] or args.include_bad_labels]
    skipped = [{"id": r["id"], "issues": r["label_issues"]} for r in rows["train"] if r not in train_used]
    ck.ok(len(train_used) > 0, "train rows used", f"{len(train_used)} of {len(rows['train'])} · skipped (broken labels) {len(skipped)}")
    ids_train, ids_val = {r["id"] for r in rows["train"]}, {r["id"] for r in rows["val"]}
    ck.ok(not ids_train & ids_val, "no image in both train and val", str(sorted(ids_train & ids_val)[:5]))
    return {"meta": meta, "train": train_used, "train_all": rows["train"], "val": rows["val"], "skipped": skipped}


def check_runtime(args, ck: Checks) -> dict:
    versions = {"python": platform.python_version()}
    for mod in ("torch", "transformers", "peft", "accelerate", "PIL", "matplotlib"):
        spec = importlib.util.find_spec(mod)
        if spec is None:
            versions[mod] = None
            continue
        try:
            versions[mod] = __import__(mod).__version__
        except Exception as e:  # pragma: no cover - broken install
            versions[mod] = f"import error: {e}"
    need = ("torch", "transformers", "peft", "PIL", "matplotlib")
    level = "WARN" if args.dry_run else "FAIL"
    for mod in need:
        ck.ok(bool(versions.get(mod)) and "error" not in str(versions[mod]), f"{mod} installed (real run)", str(versions.get(mod)), level=level)
    if versions.get("transformers") and "error" not in str(versions["transformers"]):
        import transformers

        ck.ok(hasattr(transformers, "Qwen3VLForConditionalGeneration"), "transformers knows Qwen3-VL (>= 4.57)", versions["transformers"], level=level)
    if versions.get("torch") and not args.dry_run:
        import torch

        if torch.cuda.is_available():
            names = [torch.cuda.get_device_name(i) for i in range(torch.cuda.device_count())]
            versions["gpus"] = names
            ck.ok(torch.cuda.device_count() >= args.gpus, f"{args.gpus} CUDA device(s) visible", " · ".join(names))
            ck.ok(torch.cuda.is_bf16_supported(), "bf16 supported", names[0], level="WARN")
    return versions


# ====================================================================== backends
class QwenBackend:
    """Qwen3-VL-2B-Instruct + LoRA (peft) on the language model."""

    name = "qwen3-vl-lora"

    def __init__(self, args, device, data: Path, system_prompt: str):
        import torch
        from peft import LoraConfig, get_peft_model
        from transformers import AutoModelForImageTextToText, AutoProcessor

        self.torch, self.args, self.device, self.data = torch, args, device, data
        self.processor = AutoProcessor.from_pretrained(args.model, revision=args.model_revision)
        self.tok = self.processor.tokenizer
        self.prompt_text = self.processor.apply_chat_template(chat_messages(system_prompt), tokenize=False, add_generation_prompt=True)
        self.end_text = "<|im_end|>"  # chat template closes the assistant turn with it; vLLM stops on it
        is_cuda = getattr(device, "type", str(device)) == "cuda"
        self.dtype = args.dtype if args.dtype != "auto" else ("bfloat16" if is_cuda else "float32")
        model = AutoModelForImageTextToText.from_pretrained(
            args.model, revision=args.model_revision, dtype=getattr(torch, self.dtype), attn_implementation="sdpa"
        )
        model.config.use_cache = False
        model.to(device)
        if hasattr(model, "activation_checkpointing_enable"):  # transformers >= 5 name; the old one is deprecated
            model.activation_checkpointing_enable(activation_checkpointing_kwargs={"use_reentrant": False})
        else:
            model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
        with contextlib.suppress(AttributeError, NotImplementedError):
            model.enable_input_require_grads()
        self.lora_config = LoraConfig(
            r=args.lora_rank, lora_alpha=args.lora_alpha, lora_dropout=args.lora_dropout, bias="none",
            task_type="CAUSAL_LM", target_modules=LORA_TARGETS,
        )
        self.model = get_peft_model(model, self.lora_config)
        lora_mods = [n for n, _ in self.model.named_modules() if n.endswith(".lora_A")]
        on_vision = [n for n in lora_mods if "visual" in n]
        if on_vision or not lora_mods:
            sys.exit(f"[{TAG}] LoRA must sit on the language model only: {len(lora_mods)} modules, vision {on_vision[:3]}")
        self.n_lora_modules = len(lora_mods)
        self.model_class = type(model).__name__

    # ---- data
    def encode(self, row: dict) -> dict:
        from PIL import Image

        torch = self.torch
        with Image.open(self.data / row["image_model"]) as im:
            img = im.convert("RGB")
        enc = self.processor(text=[self.prompt_text], images=[img], return_tensors="pt")
        tgt = self.tok(row["target"] + self.end_text, add_special_tokens=False, return_tensors="pt")["input_ids"][0]
        n_prompt = enc["input_ids"].shape[1]
        item = {
            "input_ids": torch.cat([enc["input_ids"][0], tgt]),
            "attention_mask": torch.ones(n_prompt + len(tgt), dtype=torch.long),
            "labels": torch.cat([torch.full((n_prompt,), -100, dtype=torch.long), tgt]),
        }
        if "mm_token_type_ids" in enc:  # per-token: image tokens 1, text 0
            item["mm_token_type_ids"] = torch.cat([enc["mm_token_type_ids"][0], torch.zeros(len(tgt), dtype=enc["mm_token_type_ids"].dtype)])
        item["pixel_values"] = enc["pixel_values"]
        item["image_grid_thw"] = enc["image_grid_thw"]
        return item

    def collate(self, rows: list[dict]) -> dict:
        torch = self.torch
        items = [self.encode(r) for r in rows]
        n = max(len(i["input_ids"]) for i in items)
        pad = {"input_ids": self.tok.pad_token_id, "attention_mask": 0, "labels": -100, "mm_token_type_ids": 0}
        batch = {}
        for key, value in pad.items():
            if key in items[0]:
                batch[key] = torch.stack([torch.nn.functional.pad(i[key], (0, n - len(i[key])), value=value) for i in items])
        batch["pixel_values"] = torch.cat([i["pixel_values"] for i in items])
        batch["image_grid_thw"] = torch.cat([i["image_grid_thw"] for i in items])
        batch["n_tok"] = int((batch["labels"][:, 1:] != -100).sum())
        return batch

    # ---- compute
    def forward_loss(self, module, batch: dict):
        inputs = {k: v.to(self.device, non_blocking=True) for k, v in batch.items() if k != "n_tok"}
        out = module(**inputs, use_cache=False)
        return out.loss, batch["n_tok"]

    def generate(self, rows: list[dict], batch_size: int) -> list[str]:
        from PIL import Image

        texts = []
        self.tok.padding_side = "left"
        try:
            for i in range(0, len(rows), batch_size):
                chunk = rows[i : i + batch_size]
                imgs = []
                for r in chunk:
                    with Image.open(self.data / r["image_model"]) as im:
                        imgs.append(im.convert("RGB"))
                enc = self.processor(text=[self.prompt_text] * len(chunk), images=imgs, padding=True, return_tensors="pt").to(self.device)
                with self.torch.no_grad():
                    out = self.model.generate(
                        **enc, max_new_tokens=self.args.max_new_tokens, do_sample=False, temperature=None, top_p=None,
                        top_k=None, use_cache=True, pad_token_id=self.tok.pad_token_id,
                    )
                texts += self.tok.batch_decode(out[:, enc["input_ids"].shape[1] :], skip_special_tokens=True)
        finally:
            self.tok.padding_side = "right"
        return texts

    def trainable(self):
        return [p for p in self.model.parameters() if p.requires_grad]

    def save(self, path: Path) -> None:
        # LoRA tensors only (no embedding copies); vLLM loads adapter_config.json + adapter_model.safetensors
        self.model.save_pretrained(path, save_embedding_layers=False)

    def describe(self) -> dict:
        n_train = sum(p.numel() for p in self.trainable())
        n_all = sum(p.numel() for p in self.model.parameters())
        return {"backend": self.name, "model_class": self.model_class, "lora_modules": self.n_lora_modules,
                "trainable_params": n_train, "total_params": n_all, "dtype": self.dtype}


class StandInBackend:
    """--dry-run only: a tiny byte-level GRU conditioned on a 16x16 thumbnail, trained for real on CPU.

    It runs the very same loop (sampling, accumulation, logging, budget, validation, selection, tar, card,
    plot) so every result file is produced and checked without a GPU or the Qwen weights. Its numbers
    say nothing about the real model; train-config.json and model-card.json carry dry_run=true.
    """

    name = "dry-run-stand-in-gru"
    BOS, EOS, VOCAB = 256, 257, 258

    def __init__(self, args, data: Path):
        import torch
        from torch import nn

        torch.manual_seed(SEED)
        self.torch, self.args, self.data, self.device = torch, args, data, torch.device("cpu")

        class Net(nn.Module):
            def __init__(s):
                super().__init__()
                s.img = nn.Linear(256, 96)
                s.emb = nn.Embedding(self.VOCAB, 48)
                s.gru = nn.GRU(48, 96, batch_first=True)
                s.head = nn.Linear(96, self.VOCAB)

            def forward(s, thumbs, ids, h=None):
                h = torch.tanh(s.img(thumbs)).unsqueeze(0) if h is None else h
                y, h = s.gru(s.emb(ids), h)
                return s.head(y), h

        self.model = Net()

    def thumb(self, row):
        from PIL import Image

        with Image.open(self.data / row["image_model"]) as im:
            px = im.convert("L").resize((16, 16)).tobytes()
        return self.torch.tensor(list(px), dtype=self.torch.float32) / 255.0

    def collate(self, rows):
        torch = self.torch
        seqs = [[self.BOS, *row["target"].encode("utf-8"), self.EOS] for row in rows]
        n = max(map(len, seqs))
        ids = torch.full((len(rows), n), self.EOS, dtype=torch.long)
        labels = torch.full((len(rows), n), -100, dtype=torch.long)
        for k, s in enumerate(seqs):
            ids[k, : len(s)] = torch.tensor(s)
            labels[k, 1 : len(s)] = torch.tensor(s[1:])
        return {"thumbs": torch.stack([self.thumb(r) for r in rows]), "input_ids": ids, "labels": labels,
                "n_tok": int((labels[:, 1:] != -100).sum())}

    def forward_loss(self, module, batch):
        logits, _ = module(batch["thumbs"], batch["input_ids"][:, :-1])
        loss = self.torch.nn.functional.cross_entropy(logits.reshape(-1, self.VOCAB), batch["labels"][:, 1:].reshape(-1), ignore_index=-100)
        return loss, batch["n_tok"]

    def generate(self, rows, batch_size):
        torch, texts = self.torch, []
        with torch.no_grad():
            for row in rows:
                out, h = [], None
                tok = torch.tensor([[self.BOS]])
                thumbs = self.thumb(row).unsqueeze(0)
                for _ in range(self.args.max_new_tokens):
                    logits, h = self.model(thumbs, tok, h)
                    nxt = int(logits[0, -1].argmax())
                    if nxt >= 256:
                        break
                    out.append(nxt)
                    tok = torch.tensor([[nxt]])
                texts.append(bytes(out).decode("utf-8", errors="replace"))
        return texts

    def trainable(self):
        return list(self.model.parameters())

    def save(self, path: Path) -> None:
        path.mkdir(parents=True, exist_ok=True)
        self.torch.save(self.model.state_dict(), path / "standin_model.pt")
        write_json(path / "adapter_config.json", {"dry_run": True, "backend": self.name, "note": "not a LoRA adapter; --dry-run rehearsal only"})

    def describe(self) -> dict:
        n = sum(p.numel() for p in self.model.parameters())
        return {"backend": self.name, "trainable_params": n, "total_params": n}


# ====================================================================== result writers
class CsvLog:
    def __init__(self, path: Path, cols: list[str]):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.f = open(path, "w", newline="", encoding="utf-8")
        self.w = csv.writer(self.f)
        self.w.writerow(cols)
        self.f.flush()

    def row(self, values: list) -> None:
        self.w.writerow([TAG, utc_now(), *values])
        self.f.flush()
        os.fsync(self.f.fileno())

    def close(self) -> None:
        self.f.close()


def deterministic_tar(src: Path, dst: Path, arcname: str = "adapter") -> None:
    """tar.gz with sorted entries, mtime 0, uid/gid 0: same adapter -> same sha256."""
    tmp = dst.with_name(dst.name + ".tmp")
    with open(tmp, "wb") as raw, gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0) as gz, tarfile.open(fileobj=gz, mode="w", format=tarfile.GNU_FORMAT) as tar:
        for p in [src, *sorted(src.rglob("*"))]:
            info = tar.gettarinfo(p, arcname=arcname if p == src else f"{arcname}/{p.relative_to(src).as_posix()}")
            info.mtime, info.uid, info.gid, info.uname, info.gname = 0, 0, 0, "", ""
            info.mode = 0o755 if p.is_dir() else 0o644
            if p.is_file():
                with open(p, "rb") as fh:
                    tar.addfile(info, fh)
            else:
                tar.addfile(info)
    os.replace(tmp, dst)


def file_entry(path: Path, name: str | None = None) -> dict:
    return {"name": name or path.name, "sha256": sha256_file(path), "bytes": path.stat().st_size}


def plot_curves(path: Path, steps: list[dict], epochs: list[dict], best_epoch: int | None, title: str) -> None:
    """3 small panels on one row (no dual axis): loss · validation acc_all · learning rate."""
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    blue, orange = "#257de0", "#f47230"  # categorical slots 1-2 (validated default palette)
    ink, ink2, grid, axis = "#191919", "#666666", "#e7e7e7", "#c2c2c2"
    plt.rcParams.update({"font.size": 9, "axes.edgecolor": axis, "axes.labelcolor": ink2, "xtick.color": ink2, "ytick.color": ink2,
                         "axes.titlecolor": ink, "axes.titlesize": 10, "axes.titleweight": "bold"})
    fig, axes = plt.subplots(1, 3, figsize=(15, 4.4), dpi=130)
    for ax in axes:
        ax.set_facecolor("#ffffff")
        ax.grid(True, color=grid, linewidth=0.8)
        ax.set_axisbelow(True)
        for side in ("top", "right"):
            ax.spines[side].set_visible(False)
        ax.set_xlabel("optimizer step")
    xs = [s["step"] for s in steps]
    ax = axes[0]
    ax.plot(xs, [s["train_loss"] for s in steps], color=blue, linewidth=1.5, label="train loss (per step)")
    ex = [e["step"] for e in epochs]
    ax.plot(ex, [e["val_loss"] for e in epochs], color=orange, linewidth=2, marker="o", markersize=8,
            markeredgecolor="#ffffff", markeredgewidth=2, label="validation loss (per epoch)")
    for e in epochs:
        ax.annotate(f"ep {e['epoch']}\n{e['val_loss']:.3f}", (e["step"], e["val_loss"]), textcoords="offset points",
                    xytext=(0, 10), ha="center", fontsize=8, color=ink2)
    ax.set_title("Loss on answer tokens")
    ax.set_ylabel("cross-entropy")
    ax.legend(frameon=False, labelcolor=ink2, loc="upper right")
    ax = axes[1]
    ax.plot(ex, [e["acc_all"] or 0.0 for e in epochs], color=blue, linewidth=2, marker="o", markersize=8, markeredgecolor="#ffffff", markeredgewidth=2)
    for e in epochs:
        if e["epoch"] != best_epoch:
            ax.annotate(f"ep {e['epoch']}: {e['acc_all']}", (e["step"], e["acc_all"] or 0.0), textcoords="offset points",
                        xytext=(0, 9), ha="center", fontsize=8, color=ink2)
    best = next((e for e in epochs if e["epoch"] == best_epoch), None)
    if best:
        ax.scatter([best["step"]], [best["acc_all"] or 0.0], s=320, facecolors="none", edgecolors=ink, linewidths=1.5, zorder=5)
        ax.annotate(f"selected: epoch {best['epoch']} · {best['acc_all']}", (best["step"], best["acc_all"] or 0.0), textcoords="offset points",
                    xytext=(0, 13), ha="center", fontsize=8, color=ink, fontweight="bold")
    ax.axhline(80.0, color=axis, linewidth=1, linestyle="--")
    ax.annotate("target 80.0", (0, 80.0), xycoords=("axes fraction", "data"), xytext=(4, 3), textcoords="offset points", fontsize=8, color=ink2)
    ax.set_ylim(0, 115)
    ax.set_yticks(range(0, 101, 20))
    ax.set_title("Validation acc_all (%)")
    ax.set_ylabel("acc_all")
    ax = axes[2]
    ax.plot(xs, [s["lr"] for s in steps], color=blue, linewidth=2)
    ax.set_title("Learning rate")
    ax.set_ylabel("lr")
    ax.ticklabel_format(axis="y", style="sci", scilimits=(0, 0))
    for ax in axes:
        if xs:
            ax.set_xlim(0, max(xs) * 1.04 + 1)
    fig.suptitle(title, color=ink2, fontsize=9, x=0.01, ha="left")
    fig.tight_layout(rect=(0, 0, 1, 0.95))
    tmp = path.with_name(path.stem + ".tmp.png")
    fig.savefig(tmp, facecolor="#ffffff")
    plt.close(fig)
    os.replace(tmp, path)


# ====================================================================== the loop
def epoch_batches(n: int, epoch: int, dist: Dist, micro: int, accum: int) -> list[list[list[int]]]:
    """Deterministic shuffle (SEED + epoch), equal shard per rank, grouped as [step][micro-batch][index]."""
    import torch

    g = torch.Generator().manual_seed(SEED + epoch)
    perm = torch.randperm(n, generator=g).tolist()
    per_rank = math.ceil(n / dist.world)
    perm += perm[: per_rank * dist.world - n]  # pad like DistributedSampler so every rank runs the same steps
    shard = perm[dist.rank :: dist.world]
    mbs = [shard[i : i + micro] for i in range(0, len(shard), micro)]
    return [mbs[i : i + accum] for i in range(0, len(mbs), accum)]


def lr_lambda_factory(warmup: int, total: int):
    def f(step: int) -> float:
        if step < warmup:
            return (step + 1) / warmup
        progress = (step - warmup) / max(1, total - warmup)
        return 0.5 * (1.0 + math.cos(math.pi * min(1.0, progress)))

    return f


def validate(backend, val_rows: list[dict], args, dist: Dist) -> dict:
    """val_loss (token-weighted) + acc_all from greedy generation, sharded over ranks."""
    torch = backend.torch
    model = backend.model
    model.eval()
    t = time.time()
    idx = list(range(dist.rank, len(val_rows), dist.world))
    rows = [val_rows[i] for i in idx]
    loss_sum, tok_sum = 0.0, 0
    with torch.no_grad():
        for i in range(0, len(rows), args.micro_batch):
            batch = backend.collate(rows[i : i + args.micro_batch])
            loss, n_tok = backend.forward_loss(model, batch)
            loss_sum += float(loss) * n_tok
            tok_sum += n_tok
    texts = backend.generate(rows, args.val_batch)
    model.train()
    parts = dist.gather({"idx": idx, "texts": texts, "loss_sum": loss_sum, "tok_sum": tok_sum})
    by_idx = {i: tx for p in parts for i, tx in zip(p["idx"], p["texts"])}
    texts_all = [by_idx[i] for i in range(len(val_rows))]
    answers = [parse_answer(tx) for tx in texts_all]
    metrics = score(answers, [gt_answer(r["fields"]) for r in val_rows])
    total_loss, total_tok = sum(p["loss_sum"] for p in parts), sum(p["tok_sum"] for p in parts)
    return {"val_loss": total_loss / max(total_tok, 1), "metrics": metrics, "texts": texts_all, "answers": answers,
            "json_fail": sum(a is None for a in answers), "seconds": time.time() - t}


def run(args, backend, ds: dict, cfg: dict, paths: tuple[Path, Path, Path], dist: Dist) -> int:
    import torch

    data, out, runs = paths
    train_rows, val_rows = ds["train"], ds["val"]
    accum = args.batch_size // (args.micro_batch * dist.world)
    steps_per_epoch = len(epoch_batches(len(train_rows), 1, dist, args.micro_batch, accum))
    total_planned = steps_per_epoch * args.epochs
    if args.max_steps:
        total_planned = min(total_planned, args.max_steps)
    warmup = max(1, round(args.warmup_ratio * total_planned))
    cfg.update({"grad_accum_steps": accum, "steps_per_epoch": steps_per_epoch, "total_steps_planned": total_planned, "warmup_steps": warmup})

    on_cuda = getattr(dist.device, "type", str(dist.device)) == "cuda"
    module = backend.model
    if dist.ddp:
        from torch.nn.parallel import DistributedDataParallel as DDP

        ids = [dist.local_rank] if on_cuda else None
        module = DDP(backend.model, device_ids=ids, output_device=ids[0] if ids else None, find_unused_parameters=False)
    params = backend.trainable()
    optim = torch.optim.AdamW(params, lr=args.lr, weight_decay=args.weight_decay, betas=(0.9, 0.999))
    sched = torch.optim.lr_scheduler.LambdaLR(optim, lr_lambda_factory(warmup, total_planned))

    deadline = T0 + args.budget_min * 60
    reserve = args.reserve_min * 60
    val_est = 30.0 + 2.0 * math.ceil(len(val_rows) / dist.world)  # replaced by the measured time after epoch 1
    step_times: list[float] = []
    train_log = val_log = None
    if dist.main:
        out.mkdir(parents=True, exist_ok=True)
        train_log, val_log = CsvLog(out / "train-log.csv", TRAIN_LOG_COLS), CsvLog(out / "val-log.csv", VAL_LOG_COLS)
        write_json(out / "train-config.json", cfg)
        log(f"train {len(train_rows)} rows · val {len(val_rows)} · {steps_per_epoch} steps/epoch x {args.epochs} · batch {args.batch_size} "
            f"= micro {args.micro_batch} x accum {accum} x gpus {dist.world} · warmup {warmup} · budget {args.budget_min} min "
            f"(already used {(time.time() - T0) / 60:.1f})")

    module.train()
    step = 0
    steps_hist, epochs_hist = [], []
    stop_reason = None
    t_train = time.time()
    loader_kw = {"num_workers": args.workers, "collate_fn": backend.collate, "pin_memory": on_cuda}
    if args.workers > 0:
        loader_kw.update(prefetch_factor=2, persistent_workers=False)
    for epoch in range(1, args.epochs + 1):
        if epoch > 1 and step_times:
            need = 0.5 * steps_per_epoch * (sum(step_times[-20:]) / len(step_times[-20:])) + val_est + reserve
            if dist.any(time.time() + need > deadline):
                stop_reason = f"budget: less than half of epoch {epoch} + validation would fit"
                break
        plan = epoch_batches(len(train_rows), epoch, dist, args.micro_batch, accum)
        flat = [mb for st in plan for mb in st]
        loader = torch.utils.data.DataLoader(train_rows, batch_sampler=flat, **loader_kw)
        it = iter(loader)
        trained_this_epoch = 0
        for k, step_mbs in enumerate(plan):
            est = max(step_times[-20:]) if step_times else 0.0
            if dist.any(time.time() + est + val_est + reserve > deadline):
                stop_reason = f"budget: stopped inside epoch {epoch} after {trained_this_epoch} of {steps_per_epoch} steps"
                break
            if args.max_steps and step >= args.max_steps:
                stop_reason = f"--max-steps {args.max_steps}"
                break
            ts = time.time()
            if on_cuda:
                torch.cuda.reset_peak_memory_stats(dist.device)
            batches = [next(it) for _ in step_mbs]
            n_tok_global = dist.sum([float(sum(b["n_tok"] for b in batches))])[0]
            lr_used = optim.param_groups[0]["lr"]
            loss_sum = 0.0
            for j, b in enumerate(batches):
                sync = contextlib.nullcontext() if (not dist.ddp or j == len(batches) - 1) else module.no_sync()
                with sync:
                    loss, n_tok = backend.forward_loss(module, b)
                    (loss * (n_tok * dist.world / n_tok_global)).backward()
                loss_sum += float(loss.detach()) * n_tok
            if args.max_grad_norm:
                torch.nn.utils.clip_grad_norm_(params, args.max_grad_norm)
            optim.step()
            sched.step()
            optim.zero_grad(set_to_none=True)
            step += 1
            trained_this_epoch += 1
            train_loss = dist.sum([loss_sum])[0] / n_tok_global
            mem = round(torch.cuda.max_memory_allocated(dist.device) / 2**20) if on_cuda else 0
            step_times.append(time.time() - ts)
            ep_f = round(epoch - 1 + (k + 1) / steps_per_epoch, 4)
            steps_hist.append({"step": step, "epoch": ep_f, "train_loss": train_loss, "lr": lr_used})
            if dist.main:
                train_log.row([step, f"{ep_f:.4f}", f"{train_loss:.6f}", f"{lr_used:.6e}", mem])
                if step == 1 or step % 10 == 0:
                    log(f"epoch {epoch} step {step}/{total_planned} loss {train_loss:.4f} lr {lr_used:.2e} mem {mem} MB {step_times[-1]:.1f}s/step")
        del it, loader
        if trained_this_epoch == 0:
            break
        v = validate(backend, val_rows, args, dist)
        val_est = max(val_est * 0.5, v["seconds"] * 1.2)
        m = v["metrics"]
        ep_losses = [s["train_loss"] for s in steps_hist if s["epoch"] > epoch - 1]
        rec = {"epoch": epoch, "step": step, "partial": trained_this_epoch < steps_per_epoch, "steps_in_epoch": trained_this_epoch,
               "train_loss_mean": sum(ep_losses) / len(ep_losses), "train_loss_last": ep_losses[-1], "val_loss": v["val_loss"],
               "acc_all": m["acc_all"], "acc_invoice_no": m["acc_invoice_no"], "acc_invoice_date": m["acc_invoice_date"],
               "acc_gross": m["acc_gross"], "json_fail": v["json_fail"], "val_seconds": round(v["seconds"], 1)}
        epochs_hist.append(rec)
        if dist.main:
            val_log.row([epoch, step, f"{v['val_loss']:.6f}", "" if m["acc_all"] is None else f"{m['acc_all']:.1f}"])
            ckpt = runs / f"epoch-{epoch}"
            if ckpt.exists():
                shutil.rmtree(ckpt)
            backend.save(ckpt)
            with open(ckpt / "val_generations.jsonl", "w", encoding="utf-8") as f:
                for r, tx, a in zip(val_rows, v["texts"], v["answers"]):
                    f.write(json.dumps({"tag": TAG, "id": r["id"], "text": tx, "answer": a, "truth": gt_answer(r["fields"])}, ensure_ascii=False) + "\n")
            log(f"epoch {epoch} val_loss {v['val_loss']:.4f} acc_all {m['acc_all']} (no {m['acc_invoice_no']} · date {m['acc_invoice_date']} · "
                f"gross {m['acc_gross']}) json_fail {v['json_fail']} · {v['seconds']:.0f}s · saved {ckpt}")
        dist.barrier()
        if stop_reason:
            break
    train_seconds = time.time() - t_train

    rc = 0
    if dist.main:
        train_log.close()
        val_log.close()
        rc = finish(args, backend, cfg, out, runs, steps_hist, epochs_hist, stop_reason, train_seconds)
    dist.barrier()
    return rc


def finish(args, backend, cfg, out, runs, steps_hist, epochs_hist, stop_reason, train_seconds) -> int:
    """Pick the checkpoint on validation, publish weights + tar, write card / config / plot."""
    cfg.update({"epochs": len(epochs_hist), "epochs_completed": len(epochs_hist), "steps_completed": steps_hist[-1]["step"] if steps_hist else 0,
                "stopped_early": stop_reason is not None and not stop_reason.startswith("--max-steps"), "stop_reason": stop_reason,
                "finished_utc": utc_now(), "train_seconds": round(train_seconds, 1)})
    if not epochs_hist:
        cfg["selected_checkpoint"] = None
        write_json(out / "train-config.json", cfg)
        log(f"ERROR no epoch finished ({stop_reason}); nothing to select")
        return 1
    best = sorted(epochs_hist, key=lambda e: (-(e["acc_all"] or 0.0), e["val_loss"], e["epoch"]))[0]
    weights = out / "weights"
    adapter = weights / "adapter"
    if adapter.exists():
        shutil.rmtree(adapter)
    weights.mkdir(parents=True, exist_ok=True)
    shutil.copytree(runs / f"epoch-{best['epoch']}", adapter, ignore=shutil.ignore_patterns("val_generations.jsonl"))
    deterministic_tar(adapter, weights / RELEASE_ASSET)
    cfg["selected_checkpoint"] = f"epoch-{best['epoch']}"
    cfg["selected_checkpoint_path"] = str(adapter)
    write_json(out / "train-config.json", cfg)
    plot_curves(out / "curves.png", steps_hist, epochs_hist, best["epoch"],
                f"{TAG} · {cfg['base_model']} + LoRA r{cfg['lora_rank']} · seed {SEED} · batch {cfg['batch_size']} · lr {cfg['learning_rate']} · "
                f"image_size {cfg['image_size']} · gpus {cfg['gpus']}" + (" · DRY-RUN stand-in" if cfg.get("dry_run") else ""))
    card = {
        "tag": TAG,
        "base_model": cfg["base_model"],
        "train_seconds": round(train_seconds, 1),
        "best_epoch": best["epoch"],
        "files": [file_entry(weights / RELEASE_ASSET)],
        "base_model_revision": cfg["base_model_revision"],
        "method": cfg["method"],
        "adapter_name": ADAPTER_NAME,
        "selected_checkpoint": cfg["selected_checkpoint"],
        "selection": cfg["selection"],
        "val_best": {k: best[k] for k in ("epoch", "step", "val_loss", "acc_all", "acc_invoice_no", "acc_invoice_date", "acc_gross", "json_fail")},
        "epochs": epochs_hist,
        "adapter_files": [file_entry(p, p.relative_to(adapter).as_posix()) for p in sorted(adapter.rglob("*")) if p.is_file()],
        "image_size": cfg["image_size"],
        "max_tokens": cfg["max_tokens"],
        "system_prompt_sha256": cfg["system_prompt_sha256"],
        "gpus": cfg["gpus"],
        "stopped_early": cfg["stopped_early"],
        "stop_reason": stop_reason,
        "script_seconds": round(time.time() - T0, 1),
        "created_utc": utc_now(),
        "dry_run": cfg.get("dry_run", False),
    }
    write_json(out / "model-card.json", card)
    log(f"selected epoch {best['epoch']} (acc_all {best['acc_all']} · val_loss {best['val_loss']:.4f}) -> {adapter}")
    log(f"{RELEASE_ASSET} sha256 {card['files'][0]['sha256']} · {card['files'][0]['bytes']:,} bytes · script {card['script_seconds']:.0f}s "
        f"(budget {args.budget_min * 60:.0f}s)")
    return 0


# ====================================================================== main
def build_config(args, ds, system_prompt, prompt_src, versions, dist, backend_info) -> dict:
    return {
        "tag": TAG,
        "base_model": args.model,
        "method": "lora",
        "seed": SEED,
        "epochs": args.epochs,
        "batch_size": args.batch_size,
        "learning_rate": args.lr,
        "image_size": args.image_size,
        "lora_rank": args.lora_rank,
        "gpus": args.gpus,
        "selected_checkpoint": None,
        "base_model_revision": args.model_revision,
        "adapter_name": ADAPTER_NAME,
        "lora_alpha": args.lora_alpha,
        "lora_dropout": args.lora_dropout,
        "lora_target_modules": LORA_TARGETS,
        "lora_on_vision_tower": False,
        "micro_batch_size": args.micro_batch,
        "optimizer": "AdamW",
        "betas": [0.9, 0.999],
        "weight_decay": args.weight_decay,
        "lr_scheduler": "linear warmup + cosine",
        "warmup_ratio": args.warmup_ratio,
        "max_grad_norm": args.max_grad_norm,
        "dtype": backend_info.get("dtype", "float32 (stand-in)"),
        "gradient_checkpointing": True,
        "attn_implementation": "sdpa",
        "loss": "cross-entropy on the assistant answer only (7-key JSON + <|im_end|>), token-weighted over the step",
        "max_tokens": args.max_new_tokens,
        "temperature": 0,
        "jpeg_quality": JPEG_QUALITY,
        "system_prompt_file": str(prompt_src),
        "system_prompt_sha256": sha256_text(system_prompt),
        "user_text": USER_TEXT,
        "selection": "validation only: max acc_all, then min val_loss, then earlier epoch",
        "val_metric": "acc_all (problem 03 section 6) on split validation, greedy decoding",
        "dataset": DATASET,
        "dataset_revision": ds["meta"].get("revision"),
        "train_rows": len(ds["train_all"]),
        "train_rows_used": len(ds["train"]),
        "train_rows_skipped": ds["skipped"],
        "val_rows": len(ds["val"]),
        "epochs_planned": args.epochs,
        "budget_min": args.budget_min,
        "reserve_min": args.reserve_min,
        "world_size": dist.world,
        "device": str(dist.device),
        "versions": versions,
        "backend": backend_info,
        "smoke": args.smoke,
        "dry_run": args.dry_run,
        "started_utc": utc_now(),
    }


def prepare_out(args, out: Path, dist: Dist) -> None:
    existing = [n for n in RESULT_FILES if (out / n).exists()] + (["weights/"] if (out / "weights").exists() else [])
    if existing and not (args.overwrite or args.smoke or args.dry_run):
        sys.exit(f"[{TAG}] {out} already has {existing} from an earlier run; pass --overwrite to replace them")
    if dist.main:
        for n in RESULT_FILES:
            (out / n).unlink(missing_ok=True)
        if (out / "weights").exists():
            shutil.rmtree(out / "weights")


def main() -> int:
    args = parse_args()
    check_tag()
    if args.gpus == 2 and "LOCAL_RANK" not in os.environ:
        relaunch_ddp(args)
    data, out, runs = resolve_paths(args)
    if not args.smoke and not args.dry_run:
        warn_phase("train")
    dist = Dist(args)
    ck = Checks()
    system_prompt, prompt_src = load_system_prompt(args.system_prompt)
    ck.ok(True, "system prompt", f"{prompt_src} · sha256 {sha256_text(system_prompt)[:16]} · {len(system_prompt)} chars")
    check_config(args, dist.world, ck)
    versions = check_runtime(args, ck)
    ds = check_dataset(args, data, out, ck, deep=args.dry_run)
    if dist.main:
        ck.report()
    if ck.failed:
        log(f"{len(ck.failed)} check(s) FAILED: " + " · ".join(w for _, w, _ in ck.failed))
        return 1
    if dist.main:
        log(f"mode={'DRY-RUN ' if args.dry_run else ''}{'SMOKE' if args.smoke else 'FULL'} data={data} out={out} runs={runs} device={dist.device} world={dist.world}")
    prepare_out(args, out, dist)

    if args.dry_run:
        if importlib.util.find_spec("torch") is None:
            cfg = build_config(args, ds, system_prompt, prompt_src, versions, dist, {"backend": None})
            cfg["note"] = "torch not installed: loop rehearsal skipped"
            write_json(out / "train-config.json", cfg)
            log("dry-run: config + dataset OK; torch not installed so the loop rehearsal was skipped")
            return 0
        seed_everything(SEED)
        backend = StandInBackend(args, data)
        args.workers = 0
    else:
        seed_everything(SEED)
        t = time.time()
        backend = QwenBackend(args, dist.device, data, system_prompt)
        if dist.main:
            log(f"loaded {args.model}@{args.model_revision[:12]} + LoRA in {time.time() - t:.0f}s · {backend.describe()}")
    cfg = build_config(args, ds, system_prompt, prompt_src, versions, dist, backend.describe())
    rc = run(args, backend, ds, cfg, (data, out, runs), dist)
    dist.close()
    if dist.main and rc == 0:
        log(f"done · {out} · {' · '.join(n for n in RESULT_FILES if (out / n).exists())} · weights/{RELEASE_ASSET}")
    return rc


if __name__ == "__main__":
    sys.exit(main())
