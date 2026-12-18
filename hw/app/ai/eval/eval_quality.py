"""InvoiceFlow · ai/eval/eval_quality.py · B11 · quality run on the hidden eval set + validation (track B).

README "การวัดคุณภาพบนชุดวัดผลลับ" · problem 03 sections 2-6 · DESIGN 5 / 5.2 / 9.3 · REQUIREMENTS FR-23:
  * runs ON THE RENTED MACHINE in phase `eval`; every request goes to NGINX http://127.0.0.1:8080 (config 3),
    never to an upstream port, never to a host outside this machine (hidden invoices never leave it:
    the URL host must resolve to loopback only, otherwise the script refuses to start)
  * order = ORDER = ids sorted by sha256(f"{NONCE}:{id}") · 1 request per item · 4 requests in flight · no retry
  * 2 runs, Baseline first: model `Qwen/Qwen3-VL-2B-Instruct` (no adapter) -> baseline_predictions.jsonl,
    model `invoiceflow-lora` (trained) -> predictions.jsonl
  * the request is the Dispatcher's (DESIGN 5), identical for both runs: system prompt = ai/prompt/system.txt
    (B08, word for word) · user = [image_url (data URL), "Read this invoice and return the JSON object."] ·
    image = long side image_size (1280) + JPEG q90 with the very same function as training (ai/train/common.py
    resize_jpeg) · temperature 0 · max_tokens 256 · logprobs true · top_logprobs 1 · stream false · timeout 60 s
  * one line per id of manifest.csv, no duplicates, schema of README "schema ของ predictions.jsonl" (track B):
      raw = {text, logprobs (top-1 {token, logprob} of the gross value tokens, in order), completion_tokens}
      answer = {invoice_no, invoice_date, seller, client, net_c, vat_c, gross_c, conf_pct} or null
    `answer` is built by metrics.convert_completion, a port of web/src/lib/answer.ts, so it can be
    recomputed from `raw` (metrics.answer_from_raw == answer · checked before writing and by `check`)
  * a failed item (HTTP != 200 · > 60 s · no connection · reply not JSON with all 7 keys) keeps a line with
    `error` and `answer: null` — never dropped, never re-sent
  * request_id / x_upstream are copied from the X-Request-Id / X-Upstream headers NGINX returns, never invented
  * validation (M3): split.json `val` (50 invoices) for both models with `truth` -> results/train/val_predictions.jsonl
    and acc_invoice_no / acc_invoice_date / acc_gross / acc_all per model (problem 03 section 6)

Commands (on the rented machine, `echo eval > ~/hw/PHASE` first)
  python3 eval_quality.py val    [--model both|baseline|trained]   -> ~/hw/results/train/val_predictions.jsonl
  python3 eval_quality.py hidden [--model both|baseline|trained]   -> ~/hw/results/quality/{baseline_,}predictions.jsonl
  python3 eval_quality.py check                                    schema · completeness · answer-from-raw · metrics
  python3 eval_quality.py order  [--limit 10] [--val]              print ORDER (e.g. the 10 ids of step C1)

Inputs (defaults, all overridable)
  --hidden-dir   ~/hw/hidden_eval                 images named <id>.<ext> + manifest.csv (id, sha256)
  --data         ~/hw/data/invoices-donut         images/val/<id>.jpg + val.jsonl (written by ai/train/prepare_data.py)
  --split        ~/hw/results/train/split.json
  --train-config ~/hw/results/train/train-config.json   image_size / max_tokens / prompt sha must match (if present)
  --url          http://127.0.0.1:8080/v1/chat/completions
  API key        env AI_API_KEY, else --key-file (~/hw/secrets/ai_key.env, line AI_API_KEY=...) — never printed

Lines finished so far are appended to ~/hw/run/eval/<file>.partial (outside results/) so a crash loses nothing;
`--resume` sends only the ids that have no line yet (an item that was in flight at the crash has no line and is
sent once more — check nginx_access.log for it first). Python 3.11 standard library + Pillow (for the resize).
"""

from __future__ import annotations

import argparse
import base64
import concurrent.futures as cf
import csv
import hashlib
import http.client
import ipaddress
import json
import os
import re
import shutil
import socket
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

EVAL_DIR = Path(__file__).resolve().parent
APP_DIR = EVAL_DIR.parents[1]
sys.path.insert(0, str(EVAL_DIR))
sys.path.insert(1, str(APP_DIR / "ai" / "train"))
import metrics  # noqa: E402  (same folder)
import common  # noqa: E402  (ai/train/common.py · B09: prompt, image resize, constants shared with training)

TAG = "hw-32b-xp4xcb"
NONCE = "xp4xcbpv3r5m"
SEED = int(hashlib.sha256(NONCE.encode()).hexdigest()[:8], 16)
assert SEED == 3764752060, SEED
assert metrics.TAG == TAG == common.TAG and common.NONCE == NONCE

MODELS = ("baseline", "trained")  # README step 3 order: Baseline first
MODEL_NAME = {"baseline": common.BASE_MODEL, "trained": common.ADAPTER_NAME}  # vLLM served names (DESIGN 5 · 9.1)
CONCURRENCY = 4
TIMEOUT_S = 60.0
TEMPERATURE = 0
MAX_TOKENS = common.MAX_TOKENS  # 256 · problem 03 section 3
IMAGE_SIZE = common.IMAGE_SIZE  # 1280 · DESIGN 5
JPEG_QUALITY = common.JPEG_QUALITY  # 90
USER_TEXT = common.USER_TEXT
HIDDEN_COUNT = 26  # problem 03 section 2
VAL_COUNT = 50
REQUEST_ID_RE = re.compile(r"^[0-9a-f]{32}$")
ISO_MS_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$")
UPSTREAM_RE = re.compile(r"^127\.0\.0\.1:(8001|8002)$")  # track B port table (DESIGN 9.1)
IMAGE_EXTS = (".jpg", ".jpeg", ".png", ".JPG", ".JPEG", ".PNG")
LINE_KEYS = ("tag", "id", "model", "request_id", "x_upstream", "t_send", "t_recv", "status", "raw", "answer", "error")

HW = Path(os.environ.get("HW_HOME", "~/hw")).expanduser()
OUT_NAMES = {"baseline": "baseline_predictions.jsonl", "trained": "predictions.jsonl"}


# ───────────────────────── small helpers ─────────────────────────


def utc_ms(ts: float | None = None) -> str:
    dt = datetime.fromtimestamp(time.time() if ts is None else ts, tz=timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{dt.microsecond // 1000:03d}Z"


_print_lock = threading.Lock()


def log(msg: str) -> None:
    with _print_lock:
        print(f"[{TAG}] {utc_ms()} {msg}", flush=True)


def die(msg: str):
    raise SystemExit(f"[{TAG}] {utc_ms()} ERROR {msg}")


def order_of(ids: list[str], nonce: str = NONCE) -> list[str]:
    """README "ค่าที่ได้จาก nonce": ORDER = sorted(IDS, key=sha256(f"{NONCE}:{id}"))."""
    return sorted(ids, key=lambda i: hashlib.sha256(f"{nonce}:{i}".encode()).hexdigest())


def sha256_file(path: Path) -> str:
    return common.sha256_file(path)


def find_image(folder: Path, item_id: str) -> Path:
    for ext in ("", *IMAGE_EXTS):
        p = folder / f"{item_id}{ext}"
        if p.is_file():
            return p
    die(f"image for id {item_id!r} not found in {folder}")


def check_phase(expected: str = "eval") -> None:
    phase_file = HW / "PHASE"
    if phase_file.is_file():
        phase = phase_file.read_text(encoding="utf-8").strip()
        if phase != expected:
            log(f"WARNING ~/hw/PHASE is {phase!r}, README expects {expected!r} for this step")
    else:
        log(f"WARNING {phase_file} not found (run `echo {expected} > ~/hw/PHASE` on the rented machine)")


def load_api_key(key_file: Path) -> str:
    key = (os.environ.get("AI_API_KEY") or "").strip()
    if not key and key_file.is_file():
        for line in key_file.read_text(encoding="utf-8").splitlines():
            k, _, v = line.strip().partition("=")
            if k.strip() == "AI_API_KEY":
                key = v.strip().strip('"').strip("'")
    if not key:
        die(f"no AI_API_KEY in the environment and none in {key_file}")
    return key


def check_local_url(url: str) -> tuple[str, int, str]:
    """Only loopback NGINX on this machine: hidden invoices must never leave the rented machine."""
    u = urlsplit(url)
    if u.scheme != "http" or not u.hostname:
        die(f"--url must be http://127.0.0.1:<port>/..., got {url!r}")
    host = u.hostname
    try:
        addrs = {ai[4][0] for ai in socket.getaddrinfo(host, None)}
    except socket.gaierror as exc:
        die(f"cannot resolve {host!r}: {exc}")
    if not addrs or not all(ipaddress.ip_address(a.split("%")[0]).is_loopback for a in addrs):
        die(f"--url host {host!r} -> {sorted(addrs)} is not loopback; refusing to send invoices off this machine")
    port = u.port or 80
    if port != 8080:
        log(f"WARNING --url port {port} is not 8080 (README: NGINX of config 3 on 127.0.0.1:8080, never an upstream)")
    return host, port, (u.path or "/") + (f"?{u.query}" if u.query else "")


# ───────────────────────── the request (= Dispatcher, DESIGN 5) ─────────────────────────


class Settings:
    """Everything that must be identical in both runs (README step 3) and equal to training / Serving."""

    def __init__(self, prompt_path: Path | None, image_size: int):
        self.system_prompt, self.prompt_file = common.load_system_prompt(prompt_path)
        self.prompt_sha256 = common.sha256_text(self.system_prompt)
        self.image_size = image_size

    def describe(self) -> str:
        return (f"prompt {self.prompt_file} (sha256 {self.prompt_sha256[:12]}…) · image_size {self.image_size} · "
                f"JPEG q{JPEG_QUALITY} · temperature {TEMPERATURE} · max_tokens {MAX_TOKENS} · logprobs top 1")

    def body(self, model: str, jpeg: bytes) -> bytes:
        url = "data:image/jpeg;base64," + base64.b64encode(jpeg).decode("ascii")
        return json.dumps({
            "model": MODEL_NAME[model],
            "temperature": TEMPERATURE,
            "max_tokens": MAX_TOKENS,
            "logprobs": True,
            "top_logprobs": 1,
            "stream": False,
            "messages": [
                {"role": "system", "content": self.system_prompt},
                {"role": "user", "content": [
                    {"type": "image_url", "image_url": {"url": url}},
                    {"type": "text", "text": USER_TEXT},
                ]},
            ],
        }, ensure_ascii=False).encode("utf-8")


def check_train_config(path: Path, s: Settings) -> list[str]:
    """image_size · max_tokens · system prompt in train-config.json (B09) must equal what this run sends."""
    if not path.is_file():
        log(f"WARNING {path} not found; cannot cross-check image_size / prompt with training")
        return []
    try:
        tc = json.loads(path.read_text(encoding="utf-8"))
    except ValueError as exc:
        return [f"{path} is not JSON: {exc}"]
    probs = []
    if tc.get("image_size") is not None and int(tc["image_size"]) != s.image_size:
        probs.append(f"image_size {s.image_size} != {tc['image_size']} in {path}")
    if tc.get("max_tokens") is not None and int(tc["max_tokens"]) != MAX_TOKENS:
        probs.append(f"max_tokens {MAX_TOKENS} != {tc['max_tokens']} in {path}")
    want = tc.get("system_prompt_sha256")
    if want and want not in (s.prompt_sha256, common.sha256_file(s.prompt_file)):
        probs.append(f"system prompt sha256 {s.prompt_sha256[:12]}… != {str(want)[:12]}… in {path}")
    return probs


EMPTY_RAW = {"text": "", "logprobs": [], "completion_tokens": None}


def ask_one(conn_info: tuple[str, int, str], key: str, s: Settings, item_id: str, image: Path, model: str) -> dict:
    """Send ONE request through NGINX and build ONE predictions line. Never retries."""
    host, port, path = conn_info
    line = {"tag": TAG, "id": item_id, "model": model, "request_id": None, "x_upstream": None,
            "t_send": None, "t_recv": None, "status": 0, "raw": dict(EMPTY_RAW), "answer": None, "error": None}
    try:
        jpeg, _ = common.resize_jpeg(image.read_bytes(), s.image_size, JPEG_QUALITY)
    except Exception as exc:  # noqa: BLE001 — unreadable picture: record it, never drop the id
        line["error"] = f"image not readable, not sent: {type(exc).__name__}: {exc}"[:300]
        return line
    body = s.body(model, jpeg)
    headers = {
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
        "Connection": "close",  # fresh connection per item: no stale keep-alive -> no silent re-send by a client
        "X-Item-Id": item_id,
        "X-Item-Name": image.name,
        "X-Attempt": "1",
    }
    conn = http.client.HTTPConnection(host, port, timeout=TIMEOUT_S)
    t0 = time.time()
    line["t_send"] = utc_ms(t0)
    try:
        conn.request("POST", path, body=body, headers=headers)
        resp = conn.getresponse()
        data = resp.read()
        t1 = time.time()
        line["t_recv"] = utc_ms(t1)
        line["status"] = resp.status
        line["request_id"] = resp.getheader("X-Request-Id")
        line["x_upstream"] = resp.getheader("X-Upstream")
        if resp.status != 200:
            msg = data[:200].decode("utf-8", "replace").strip()
            line["error"] = f"HTTP {resp.status}" + (f": {msg}" if msg else "")
            return line
        try:
            reply = json.loads(data)
        except (ValueError, UnicodeDecodeError) as exc:
            line["error"] = f"unparsable reply: body is not JSON ({type(exc).__name__})"
            return line
        answer, raw, err = metrics.convert_completion(reply)
        line["raw"] = raw
        if t1 - t0 > TIMEOUT_S:
            line["error"] = f"timeout: reply after {t1 - t0:.3f} s (> {TIMEOUT_S:.0f} s)"
        elif err:
            line["error"] = err
        else:
            line["answer"] = answer
        return line
    except (socket.timeout, TimeoutError):
        line["t_recv"] = utc_ms()
        line["status"] = 0
        line["error"] = f"timeout: no reply within {TIMEOUT_S:.0f} s"
        return line
    except (OSError, http.client.HTTPException) as exc:
        line["t_recv"] = utc_ms()
        line["status"] = 0
        line["error"] = f"connection failed: {type(exc).__name__}: {exc}"[:300]
        return line
    finally:
        conn.close()


# ───────────────────────── one model over one set ─────────────────────────


def partial_path(out_file: Path, model: str) -> Path:
    return HW / "run" / "eval" / f"{out_file.name}.{model}.partial"


def run_model(conn_info, key: str, s: Settings, items: list[tuple[str, Path]], model: str,
              partial: Path, resume: bool, truth: dict | None = None) -> list[dict]:
    """All items in the given order, CONCURRENCY in flight, results returned in the same order."""
    done_lines: dict[str, dict] = {}
    if resume and partial.is_file():
        for ln in metrics.read_jsonl(partial):
            done_lines[ln["id"]] = ln
        log(f"{model}: resume · {len(done_lines)} lines already in {partial}")
    elif partial.exists():
        partial.unlink()
    partial.parent.mkdir(parents=True, exist_ok=True)
    todo = [(i, p) for i, p in items if i not in done_lines]
    log(f"{model} ({MODEL_NAME[model]}): sending {len(todo)} of {len(items)} items · {CONCURRENCY} in flight · "
        "1 request per item · no retry")
    done = errors = 0
    t_start = time.time()
    lock = threading.Lock()
    with open(partial, "a", encoding="utf-8") as pf, cf.ThreadPoolExecutor(max_workers=CONCURRENCY) as pool:
        # submitted in ORDER; 4 workers pick them up in that order
        futs = {pool.submit(ask_one, conn_info, key, s, iid, img, model): iid for iid, img in todo}
        for fut in cf.as_completed(futs):
            line = fut.result()
            if truth is not None:
                line["truth"] = truth[line["id"]]
            with lock:
                pf.write(json.dumps(line, ensure_ascii=False) + "\n")
                pf.flush()
                os.fsync(pf.fileno())
            done_lines[line["id"]] = line
            done += 1
            if line["error"]:
                errors += 1
                log(f"{model}: {line['id']} FAILED status {line['status']} · {line['error'][:160]}")
            if done % 10 == 0 or done == len(todo):
                log(f"{model}: {done}/{len(todo)} done · errors {errors} · {time.time() - t_start:.1f} s")
    return [done_lines[i] for i, _ in items]


# ───────────────────────── output + checks ─────────────────────────


def ordered_line(line: dict) -> dict:
    out = {k: line[k] for k in LINE_KEYS if k != "error"}
    if "truth" in line:
        out["truth"] = line["truth"]
    out["error"] = line["error"]
    return out


def write_jsonl(path: Path, lines: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        for line in lines:
            f.write(json.dumps(ordered_line(line), ensure_ascii=False) + "\n")
    os.replace(tmp, path)
    log(f"wrote {path} ({len(lines)} lines · sha256 {sha256_file(path)[:16]}…)")


def refuse_overwrite(paths: list[Path], force: bool, resume: bool) -> None:
    existing = [p for p in paths if p.exists()]
    if existing and not (force or resume):
        die(f"{', '.join(map(str, existing))} already exist; README forbids re-sending items. "
            "Use --resume to finish a broken run, or --force only if the earlier run never reached NGINX.")


def _is_int(v) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def answer_problem(ans) -> str | None:
    if not isinstance(ans, dict) or tuple(ans) != metrics.ANSWER_KEYS:
        return f"answer keys {list(ans) if isinstance(ans, dict) else ans!r} != {list(metrics.ANSWER_KEYS)}"
    for k in metrics.HEADER_KEYS:
        v = ans[k]
        if v is not None and (not isinstance(v, str) or v != v.strip() or v == ""):
            return f"answer.{k} {v!r} is not a trimmed non-empty string or null"
    for k in ("net_c", "vat_c", "gross_c"):
        if ans[k] is not None and not _is_int(ans[k]):
            return f"answer.{k} {ans[k]!r} is not an integer or null"
    if not _is_int(ans["conf_pct"]) or not 0 <= ans["conf_pct"] <= 100:
        return f"answer.conf_pct {ans['conf_pct']!r} is not an integer 0-100"
    return None


def raw_problem(raw) -> str | None:
    if not isinstance(raw, dict) or tuple(raw) != metrics.RAW_KEYS:
        return f"raw keys {list(raw) if isinstance(raw, dict) else raw!r} != {list(metrics.RAW_KEYS)}"
    if not isinstance(raw["text"], str):
        return "raw.text is not a string"
    if not isinstance(raw["logprobs"], list) or not all(
            isinstance(t, dict) and set(t) == {"token", "logprob"} and isinstance(t["token"], str)
            and isinstance(t["logprob"], (int, float)) and not isinstance(t["logprob"], bool) for t in raw["logprobs"]):
        return "raw.logprobs is not a list of {token, logprob}"
    if raw["completion_tokens"] is not None and not _is_int(raw["completion_tokens"]):
        return "raw.completion_tokens is not an integer or null"
    return None


def check_lines(lines: list[dict], ids: list[str], model: str, need_truth: bool) -> list[str]:
    """Problems of one model's lines: schema, one line per id, answer recomputable from raw (K9)."""
    probs = []
    seen: dict[str, int] = {}
    for n, ln in enumerate(lines, 1):
        where = f"line {n} ({ln.get('id')})"
        for k in LINE_KEYS:
            if k not in ln:
                probs.append(f"{where}: missing {k}")
        if need_truth and not isinstance(ln.get("truth"), dict):
            probs.append(f"{where}: missing truth")
        if not need_truth and "truth" in ln:
            probs.append(f"{where}: truth must only appear in val_predictions.jsonl")
        if ln.get("tag") != TAG:
            probs.append(f"{where}: tag {ln.get('tag')!r} != {TAG}")
        if ln.get("model") != model:
            probs.append(f"{where}: model {ln.get('model')!r} != {model}")
        seen[ln.get("id")] = seen.get(ln.get("id"), 0) + 1
        st = ln.get("status")
        if not _is_int(st):
            probs.append(f"{where}: status is not an integer")
        for k in ("t_send", "t_recv"):
            if ln.get(k) is not None and not ISO_MS_RE.match(str(ln.get(k))):
                probs.append(f"{where}: {k} {ln.get(k)!r} is not ISO 8601 UTC with ms")
        rid = ln.get("request_id")
        if st and (rid is None or not REQUEST_ID_RE.match(str(rid))):
            probs.append(f"{where}: request_id {rid!r} is not 32 hex chars")
        up = ln.get("x_upstream")
        if st and (not isinstance(up, str) or not all(UPSTREAM_RE.match(a.strip()) for a in up.split(","))):
            probs.append(f"{where}: x_upstream {up!r} is not 127.0.0.1:8001/8002")
        rp = raw_problem(ln.get("raw"))
        if rp:
            probs.append(f"{where}: {rp}")
        ans, err = ln.get("answer"), ln.get("error")
        if ans is None:
            if not err:
                probs.append(f"{where}: answer is null but error is empty")
            continue
        if err:
            probs.append(f"{where}: answer is set but error is {err!r}")
        if st != 200:
            probs.append(f"{where}: answer is set but status is {st}")
        ap = answer_problem(ans)
        if ap:
            probs.append(f"{where}: {ap}")
            continue
        again = metrics.answer_from_raw(ln.get("raw"))
        if again != ans:
            probs.append(f"{where}: answer {ans} != recomputed from raw {again}")
    dup = [i for i, c in seen.items() if c > 1]
    if dup:
        probs.append(f"{len(dup)} ids appear more than once (first {dup[0]})")
    missing = sorted(set(ids) - set(seen))
    extra = sorted(set(seen) - set(ids))
    if missing:
        probs.append(f"{len(missing)} ids of the set have no line (first {missing[0]})")
    if extra:
        probs.append(f"{len(extra)} lines have ids outside the set (first {extra[0]})")
    return probs


def evidence_notes(lines: list[dict], model: str) -> None:
    """K9: conf and logprobs must not be constant · K7: answers spread over both GPUs (informational)."""
    ok = [ln for ln in lines if ln.get("answer")]
    confs = {ln["answer"]["conf_pct"] for ln in ok}
    lps = {json.dumps(ln["raw"]["logprobs"]) for ln in ok}
    if len(ok) > 1 and (len(confs) < 2 or len(lps) < 2):
        log(f"{model}: WARNING conf_pct / logprobs are constant over {len(ok)} answers (K9 flags this)")
    if any(not ln["raw"]["logprobs"] for ln in ok):
        log(f"{model}: WARNING {sum(not ln['raw']['logprobs'] for ln in ok)} answers have no gross logprobs")
    ups: dict[str, int] = {}
    for ln in lines:
        if ln.get("x_upstream"):
            last = ln["x_upstream"].split(",")[-1].strip()
            ups[last] = ups.get(last, 0) + 1
    log(f"{model}: answers per upstream {dict(sorted(ups.items()))}")


# ───────────────────────── sets ─────────────────────────


def read_manifest(path: Path) -> list[dict]:
    if not path.is_file():
        die(f"manifest not found: {path}")
    with open(path, newline="", encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    if not rows or "id" not in rows[0]:
        die(f"{path} has no `id` column")
    ids = [r["id"].strip() for r in rows]
    if len(set(ids)) != len(ids):
        die(f"{path} has duplicate ids")
    return rows


def hidden_items(hidden_dir: Path, verify_sha: bool) -> tuple[list[tuple[str, Path]], Path]:
    manifest = hidden_dir / "manifest.csv"
    rows = read_manifest(manifest)
    if len(rows) != HIDDEN_COUNT:
        log(f"WARNING manifest has {len(rows)} ids, problem 03 says {HIDDEN_COUNT}")
    paths, bad = {}, []
    for r in rows:
        iid = r["id"].strip()
        p = find_image(hidden_dir, iid)
        paths[iid] = p
        if verify_sha and r.get("sha256") and sha256_file(p) != r["sha256"].strip().lower():
            bad.append(iid)
    if bad:
        die(f"{len(bad)} hidden images do not match manifest sha256 (first {bad[0]})")
    return [(i, paths[i]) for i in order_of(list(paths))], manifest


def val_items(split: Path, data: Path) -> tuple[list[tuple[str, Path]], dict]:
    """split.json `val` ids in ORDER, original images, truth from <data>/val.jsonl `fields` (prepare_data.py)."""
    if not split.is_file():
        die(f"split.json not found: {split}")
    val = json.loads(split.read_text(encoding="utf-8"))["val"]
    ids = [e["id"] for e in val]
    if len(ids) != VAL_COUNT:
        log(f"WARNING split.json val has {len(ids)} ids, problem 03 says {VAL_COUNT}")
    if len(set(ids)) != len(ids):
        die(f"{split} val has duplicate ids")
    jl = data / "val.jsonl"
    if not jl.is_file():
        die(f"answer key not found: {jl} (written by ai/train/prepare_data.py)")
    truth, wanted = {}, set(ids)
    for r in metrics.read_jsonl(jl):
        if r["id"] in wanted:
            truth[r["id"]] = metrics.truth_from_fields(r["fields"])
    missing = [i for i in ids if i not in truth]
    if missing:
        die(f"{len(missing)} val ids have no answer key in {jl} (first {missing[0]})")
    want_sha = {e["id"]: e.get("sha256") for e in val}
    items, bad = [], []
    for iid in order_of(ids):
        p = find_image(data / "images" / "val", iid)
        if want_sha.get(iid) and sha256_file(p) != want_sha[iid]:
            bad.append(iid)
        items.append((iid, p))
    if bad:
        die(f"{len(bad)} val images do not match split.json sha256 (first {bad[0]})")
    return items, truth


# ───────────────────────── commands ─────────────────────────


def pick_models(arg: str) -> list[str]:
    return list(MODELS) if arg == "both" else [arg]


def prepare(a) -> tuple[tuple, str, Settings]:
    common.check_tag()
    check_phase("eval")
    conn = check_local_url(a.url)
    key = load_api_key(a.key_file)
    s = Settings(a.prompt, a.image_size)
    probs = check_train_config(a.train_config, s)
    if probs and not a.allow_mismatch:
        die("; ".join(probs) + " (README step 3: the same prompt / image size as training and Serving)")
    for p in probs:
        log(f"WARNING {p}")
    log(s.describe())
    return conn, key, s


def cmd_hidden(a) -> int:
    conn, key, s = prepare(a)
    items, manifest = hidden_items(a.hidden_dir, not a.no_sha)
    ids = [i for i, _ in items]
    models = pick_models(a.model)
    out_dir = a.out_dir
    refuse_overwrite([out_dir / OUT_NAMES[m] for m in models], a.force, a.resume)
    out_dir.mkdir(parents=True, exist_ok=True)
    dst = out_dir / "manifest.csv"  # README step 1: commit manifest.csv (only) to results/quality/
    if not dst.exists() or sha256_file(dst) != sha256_file(manifest):
        shutil.copyfile(manifest, dst)
        log(f"copied {manifest} -> {dst}")
    log(f"hidden set: {len(ids)} ids · ORDER[0:3] = {ids[:3]} · url {a.url}")
    bad = 0
    for m in models:
        out = out_dir / OUT_NAMES[m]
        lines = run_model(conn, key, s, items, m, partial_path(out, m), a.resume)
        probs = check_lines(lines, ids, m, need_truth=False)
        for p in probs:
            log(f"{m}: CHECK {p}")
        bad += len(probs)
        write_jsonl(out, lines)
        evidence_notes(lines, m)
        n_err = sum(1 for ln in lines if ln["answer"] is None)
        log(f"{m}: {len(lines)} lines · answered {len(lines) - n_err} · errors {n_err}")
    log("hidden run done · metrics come from hw_checker with the hidden answer key"
        + ("" if not bad else f" · {bad} CHECK problems above"))
    return 0 if not bad else 1


def cmd_val(a) -> int:
    conn, key, s = prepare(a)
    items, truth = val_items(a.split, a.data)
    ids = [i for i, _ in items]
    out = a.val_out
    models = pick_models(a.model)
    refuse_overwrite([out], a.force, a.resume)
    kept: list[dict] = []
    if out.exists() and a.resume:
        kept = [ln for ln in metrics.read_jsonl(out) if ln.get("model") not in models]
    log(f"validation: {len(ids)} ids · url {a.url}")
    groups, bad = {}, 0
    for m in models:
        lines = run_model(conn, key, s, items, m, partial_path(out, m), a.resume, truth=truth)
        probs = check_lines(lines, ids, m, need_truth=True)
        for p in probs:
            log(f"{m}: CHECK {p}")
        bad += len(probs)
        groups[m] = lines
        evidence_notes(lines, m)
    # file order: baseline lines (ORDER) then trained lines (ORDER); a single-model run keeps the other model's lines
    all_lines = [ln for m in MODELS for ln in (groups.get(m) or [x for x in kept if x.get("model") == m])]
    write_jsonl(out, all_lines)
    for m, lines in metrics.by_model(all_lines).items():
        r = metrics.score_rows(lines)
        log(f"{m}: validation n={r['n']} · " + " · ".join(f"{k} {r[k]}" for k in metrics.METRIC_KEYS))
    return 0 if not bad else 1


def cmd_check(a) -> int:
    probs_total = 0
    manifest = a.out_dir / "manifest.csv"
    if manifest.is_file():
        ids = [r["id"].strip() for r in read_manifest(manifest)]
        for m, name in OUT_NAMES.items():
            p = a.out_dir / name
            if not p.is_file():
                log(f"{p}: not found")
                probs_total += 1
                continue
            lines = metrics.read_jsonl(p)
            probs = check_lines(lines, ids, m, need_truth=False)
            for q in probs:
                log(f"{p}: {q}")
            probs_total += len(probs)
            evidence_notes(lines, m)
            log(f"{p}: {len(lines)} lines · {'OK' if not probs else f'{len(probs)} problems'}")
    else:
        log(f"{manifest} not found; skipping the hidden-set files")
    if a.val_out.is_file():
        rows = metrics.read_jsonl(a.val_out)
        val_ids = [e["id"] for e in json.loads(a.split.read_text())["val"]] if a.split.is_file() else None
        for m, lines in metrics.by_model(rows).items():
            probs = check_lines(lines, val_ids if val_ids is not None else [ln["id"] for ln in lines], m, True)
            if m not in MODELS:
                probs.append(f"model {m!r} is not baseline/trained")
            for q in probs:
                log(f"{a.val_out} [{m}]: {q}")
            probs_total += len(probs)
            r = metrics.score_rows(lines)
            log(f"{a.val_out} [{m}]: {len(lines)} lines · " + " · ".join(f"{k} {r[k]}" for k in metrics.METRIC_KEYS))
    else:
        log(f"{a.val_out} not found; skipping validation")
    log("check " + ("PASS" if probs_total == 0 else f"FAIL · {probs_total} problems"))
    return 0 if probs_total == 0 else 1


def cmd_order(a) -> int:
    if a.split_val:
        ids = [e["id"] for e in json.loads(a.split.read_text())["val"]]
    else:
        ids = [r["id"].strip() for r in read_manifest(a.manifest or (a.hidden_dir / "manifest.csv"))]
    for i in order_of(ids)[: a.limit or None]:
        print(i)
    return 0


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(description=f"[{TAG}] InvoiceFlow quality run through NGINX (README · problem 03 §6)")
    ap.add_argument("--url", default=os.environ.get("EVAL_URL", "http://127.0.0.1:8080/v1/chat/completions"))
    ap.add_argument("--key-file", type=Path, default=HW / "secrets" / "ai_key.env")
    ap.add_argument("--hidden-dir", type=Path, default=HW / "hidden_eval")
    ap.add_argument("--out-dir", type=Path, default=HW / "results" / "quality")
    ap.add_argument("--data", type=Path, default=common.DEFAULT_DATA)
    ap.add_argument("--split", type=Path, default=HW / "results" / "train" / "split.json")
    ap.add_argument("--val-out", type=Path, default=HW / "results" / "train" / "val_predictions.jsonl")
    ap.add_argument("--train-config", type=Path, default=HW / "results" / "train" / "train-config.json")
    ap.add_argument("--prompt", type=Path, default=None, help="system prompt file (default ai/prompt/system.txt)")
    ap.add_argument("--image-size", type=int, default=IMAGE_SIZE, help="long side px (DESIGN 5: 1280)")
    ap.add_argument("--allow-mismatch", action="store_true", help="only warn when train-config.json differs")
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("hidden", "val"):
        p = sub.add_parser(name)
        p.add_argument("--model", choices=("both", *MODELS), default="both")
        p.add_argument("--force", action="store_true", help="overwrite existing output (only if nothing was sent)")
        p.add_argument("--resume", action="store_true", help="send only ids without a line in the .partial file")
        if name == "hidden":
            p.add_argument("--no-sha", action="store_true", help="skip the manifest sha256 check")
    sub.add_parser("check")
    p = sub.add_parser("order")
    p.add_argument("--limit", type=int, default=0)
    p.add_argument("--manifest", type=Path)
    p.add_argument("--val", dest="split_val", action="store_true", help="ORDER of split.json val ids")
    return ap


def main(argv: list[str] | None = None) -> int:
    env_tag = os.environ.get("STUDENT_TAG")
    if env_tag and env_tag != TAG:
        die(f"STUDENT_TAG={env_tag!r} does not match {TAG!r}")
    a = build_parser().parse_args(argv)
    return {"hidden": cmd_hidden, "val": cmd_val, "check": cmd_check, "order": cmd_order}[a.cmd](a)


if __name__ == "__main__":
    sys.exit(main())
