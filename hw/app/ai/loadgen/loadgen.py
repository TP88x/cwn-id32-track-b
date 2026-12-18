#!/usr/bin/env python3
"""InvoiceFlow · ai/loadgen/loadgen.py · B12 · Serving load test, track B (README "การวัด Serving").

Run ON THE RENTED NODE during phase `load`, always through NGINX (http://127.0.0.1:8080), never an upstream port:

    echo load > ~/hw/PHASE
    bash ai/serve/start.sh c1 && bash ai/serve/start.sh nginx c1 && python3 ai/loadgen/loadgen.py --config c1
    bash ai/serve/start.sh c2 && bash ai/serve/start.sh nginx c2 && python3 ai/loadgen/loadgen.py --config c2
    bash ai/serve/start.sh c3 && bash ai/serve/start.sh nginx c3 && python3 ai/loadgen/loadgen.py --config c3
    (or: python3 ai/loadgen/loadgen.py --config c1 --setup   -> runs the two start.sh commands first)
    echo failover > ~/hw/PHASE && python3 ai/loadgen/failover.py
    python3 ai/loadgen/summarize.py

Protocol (fixed by README track B; the SLO and max_tokens come from problem 03 sections 3 and 8):
    data         the real prompt of the system (ai/prompt/system.txt + DESIGN 5 user text) with the pictures of
                 hidden_eval/ in ORDER, repeated · user u, request j (both from 0) sends ORDER[(u + j) % len(ORDER)]
                 ORDER = sorted(ids of manifest.csv, key=sha256(f"{NONCE}:{id}").hexdigest())
                 picture = long side 1,280 px, JPEG quality 90, data URL (ai/train/common.py resize_jpeg, the same
                 image_size as training, eval and the web Dispatcher)
    request      POST /v1/chat/completions · model invoiceflow-lora (trained; --model baseline = the base model) ·
                 stream: true · stream_options {"include_usage": true} · temperature 0 · max_tokens 256
    users        closed loop: send -> read the stream to the end -> send the next one at once (think time 0)
    levels       N = 1, 2, 4, 8, 16, 32, 64, 128, 256, 512 in this order
    one level    warm-up 10 s (not counted) + measure 60 s; a user sends while now < level_start + 70 s, then the
                 level waits for every request still in flight before the next level starts
    stop rule    stop after 2 levels in a row miss the SLO, or after the last level
    timeout      60 s per request, counted up to the last chunk
    error        HTTP status != 200 · timeout · cannot connect · stream cut before [DONE] · completion_tokens < 2
    per request  ttft_ms = t_first - t_start · speed_tps = (completion_tokens - 1) / max(t_end - t_first, 0.001) (s)
    SLO          p95 of ttft_ms <= 3000 ms AND p5 of speed_tps >= 15.0 AND error rate < 1 %

loadgen_raw.jsonl (append only, one line per request, warm-up and errors included; written while running):
    tag config n run user item_id model level_start t_start t_first t_end ttft_ms speed_tps completion_tokens
    stream_broken status request_id x_upstream error
    · request_id / x_upstream = the X-Request-Id / X-Upstream headers exactly as NGINX sent them (null when no header
      came back) -> every request_id is one line of nginx_access.log (K7); the client never retries (a retry would
      be a second NGINX request_id for one record)
    · times: UTC ISO 8601 with milliseconds. t_start = just before the request is written · t_first = the first SSE
      chunk whose choices[0].delta.content is a non-empty string (the opening chunk with role / empty content does
      not count) · t_end = the [DONE] event (or the moment the failure / timeout was seen) · null when it did not happen
    · ttft_ms and speed_tps are computed from those millisecond values (summarize.py recomputes them the same way)
    · completion_tokens = usage.completion_tokens of the include_usage chunk; when a stream has no usage chunk, the
      number of content chunks received (vLLM sends one token per chunk)
    · stream_broken = HTTP 200 headers arrived but [DONE] never did (connection closed / reset / timeout mid-stream)
    · status = HTTP status of the answer (0 = no HTTP answer: cannot connect, timeout before headers, bad response)
    · error = null <=> the request counts as a success
    · run = 1 + the number of earlier runs of the same (config, n) in the file (hw_checker uses run 1)

HTTP client: Python stdlib asyncio, one keep-alive HTTP/1.1 connection per simulated user, chunked transfer and
SSE parsed incrementally (the time of each chunk is taken when it is read). uvloop is used when installed. The
statistics helpers below are shared by summarize.py and failover.py (one counting code everywhere).
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import calendar
import csv
import gzip
import hashlib
import http.client
import json
import math
import os
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

# ───────────────────────── fixed values ─────────────────────────

TAG = "hw-32b-xp4xcb"
NONCE = "xp4xcbpv3r5m"  # problem 03 · track B · examinee 32
SEED = int(hashlib.sha256(NONCE.encode()).hexdigest()[:8], 16)
assert SEED == 3764752060, SEED

LADDER = (1, 2, 4, 8, 16, 32, 64, 128, 256, 512)  # README track B
CONFIGS = ("c1", "c2", "c3")
WARMUP_S = 10
MEASURE_S = 60
TIMEOUT_S = 60
SLO_TTFT_P95_MS = 3000.0  # problem 03 section 8
SLO_SPEED_P5_TPS = 15.0  # problem 03 section 8
SLO_ERROR_PCT = 1  # error rate must be < 1 %
MAX_TOKENS = 256  # problem 03 sections 3 and 8
MIN_COMPLETION_TOKENS = 2  # README: completion_tokens < 2 = error

FAILOVER_DURATION_S = 90
FAILOVER_STOP_S = 30
FAILOVER_BUCKETS = ((0, 30), (30, 40), (40, 90))

GPU0_PORTS = (8001,)  # ai/serve/start.sh: GPU 0 -> 127.0.0.1:8001
GPU1_PORTS = (8002,)  # GPU 1 -> 127.0.0.1:8002

BASE_MODEL = "Qwen/Qwen3-VL-2B-Instruct"
LORA_NAME = "invoiceflow-lora"
MODELS = {"trained": LORA_NAME, "baseline": BASE_MODEL}
USER_TEXT = "Read this invoice and return the JSON object."  # DESIGN 5 (same text as ai/train/common.py)

HERE = Path(__file__).resolve().parent
AI_DIR = HERE.parent
START_SH = AI_DIR / "serve" / "start.sh"
PROMPT_FILE = AI_DIR / "prompt" / "system.txt"
TRAIN_DIR = AI_DIR / "train"
HW = Path(os.environ.get("HW_HOME", "~/hw")).expanduser()
HW_RESULTS = HW / "results"
RUN_DIR = Path(os.environ.get("RUN_DIR", str(HW / "run"))).expanduser()  # start.sh writes seqs_<port> here
DEFAULT_OUT_DIR = HW_RESULTS / "serving"
DEFAULT_EVAL_DIR = Path(os.environ.get("HIDDEN_EVAL_DIR", str(HW / "hidden_eval"))).expanduser()
DEFAULT_KEY_FILE = Path(os.environ.get("KEY_FILE", "/root/hw/secrets/ai_key.env"))  # same file as start.sh
DEFAULT_URL = "http://127.0.0.1:8080/v1/chat/completions"
RAW_NAME = "loadgen_raw.jsonl"
TIMELINE_NAME = "failover_timeline.json"
SUMMARY_NAME = "summary.json"


# ───────────────────────── logging (every line carries the tag) ─────────────────────────


def log(event: str, src: str = "loadgen", **fields) -> None:
    line = {"ts": iso_ms(now_ms()), "tag": TAG, "src": src, "event": event}
    line.update(fields)
    print(json.dumps(line, ensure_ascii=False), flush=True)


def die(msg: str, src: str = "loadgen", code: int = 2) -> None:
    log("error", src=src, error=msg)
    sys.exit(code)


# ───────────────────────── time ─────────────────────────


def now_ms() -> int:
    return time.time_ns() // 1_000_000


def iso_ms(ms: int) -> str:
    s, r = divmod(ms, 1000)
    return time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(s)) + f".{r:03d}Z"


def parse_ms(value: str | None) -> int | None:
    """ISO 8601 UTC string -> epoch milliseconds (exact integer arithmetic, no float rounding)."""
    if value is None:
        return None
    v = value.strip()
    if v.endswith("Z"):
        v = v[:-1] + "+00:00"
    dt = datetime.fromisoformat(v)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    dt = dt.astimezone(timezone.utc)
    return calendar.timegm(dt.utctimetuple()) * 1000 + dt.microsecond // 1000


# ───────────────────────── per-request values (README definitions) ─────────────────────────


def ttft_of(t_start: int | None, t_first: int | None) -> int | None:
    return None if t_start is None or t_first is None else t_first - t_start


def speed_of(completion_tokens, t_first: int | None, t_end: int | None) -> float | None:
    """(completion_tokens - 1) / max(t_end - t_first, 0.001), times in seconds."""
    if completion_tokens is None or t_first is None or t_end is None:
        return None
    return (completion_tokens - 1) / max((t_end - t_first) / 1000, 0.001)


# ───────────────────────── items: manifest + ORDER + request bodies ─────────────────────────


def make_order(ids, nonce: str = NONCE) -> list[str]:
    return sorted(ids, key=lambda i: hashlib.sha256(f"{nonce}:{i}".encode()).hexdigest())


def item_for(order: list[str], user: int, j: int) -> str:
    return order[(user + j) % len(order)]


def read_manifest(path: Path) -> list[dict]:
    with open(path, newline="", encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    if not rows or "id" not in rows[0]:
        raise ValueError(f"{path}: needs a header with column id (and sha256)")
    ids = [r["id"].strip() for r in rows]
    if len(set(ids)) != len(ids):
        raise ValueError(f"{path}: duplicate id")
    return [{"id": r["id"].strip(), "sha256": (r.get("sha256") or "").strip().lower()} for r in rows]


def find_files(eval_dir: Path, ids: list[str]) -> dict[str, Path]:
    by_stem: dict[str, set[Path]] = {}
    for p in eval_dir.iterdir():
        if p.is_file() and p.name != "manifest.csv":
            by_stem.setdefault(p.stem, set()).add(p)
            by_stem.setdefault(p.name, set()).add(p)
    out, missing = {}, []
    for i in ids:
        cands = sorted(by_stem.get(i, ()))
        if len(cands) == 1:
            out[i] = cands[0]
        elif not cands:
            missing.append(i)
        else:
            raise ValueError(f"id {i}: more than one file in {eval_dir}: {[c.name for c in cands]}")
    if missing:
        raise ValueError(f"{len(missing)} id(s) of manifest.csv have no file in {eval_dir}, e.g. {missing[:3]}")
    return out


def load_system_prompt(path: Path = PROMPT_FILE) -> str:
    """ai/prompt/system.txt (block B08) word for word; surrounding whitespace removed like ai/train/common.py."""
    text = path.read_text(encoding="utf-8").strip()
    if not text:
        raise ValueError(f"system prompt {path} is empty")
    return text


def _resize_jpeg():
    """ai/train/common.py resize_jpeg: the one image_size (1280) + JPEG q90 rule of training, eval and Serving."""
    sys.path.insert(0, str(TRAIN_DIR))
    try:
        import common  # type: ignore  # noqa: E402
    finally:
        sys.path.remove(str(TRAIN_DIR))
    if getattr(common, "TAG", TAG) != TAG or getattr(common, "USER_TEXT", USER_TEXT) != USER_TEXT:
        raise ValueError("ai/train/common.py TAG / USER_TEXT differ from loadgen.py")
    return common.resize_jpeg, getattr(common, "IMAGE_SIZE", None)


def chat_body(model: str, system_prompt: str, jpeg: bytes, max_tokens: int = MAX_TOKENS,
              logprobs: bool = False) -> dict:
    """DESIGN 5 request with the README track-B load settings (stream + include_usage)."""
    body = {
        "model": model,
        "temperature": 0,
        "max_tokens": max_tokens,
        "stream": True,
        "stream_options": {"include_usage": True},
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": [
                {"type": "image_url",
                 "image_url": {"url": "data:image/jpeg;base64," + base64.b64encode(jpeg).decode("ascii")}},
                {"type": "text", "text": USER_TEXT},
            ]},
        ],
    }
    if logprobs:  # the web Dispatcher asks for them; README's load settings do not (opt-in: --logprobs)
        body["logprobs"] = True
        body["top_logprobs"] = 1
    return body


class Target:
    def __init__(self, url: str):
        u = urlsplit(url)
        if u.scheme != "http" or not u.hostname:
            raise ValueError(f"url must be http://host:port/path, got {url!r}")
        self.url = url
        self.host = u.hostname
        self.port = u.port or 80
        self.path = u.path or "/v1/chat/completions"
        self.hostport = f"{self.host}:{self.port}" if u.port else self.host


def request_head(target: Target, key: str, body_len: int, item_id: str, method: str = "POST",
                 path: str | None = None) -> bytes:
    lines = [
        f"{method} {path or target.path} HTTP/1.1",
        f"Host: {target.hostport}",
        f"Authorization: Bearer {key}",
        "Accept: text/event-stream" if method == "POST" else "Accept: application/json",
        f"User-Agent: invoiceflow-loadgen/1 ({TAG})",
    ]
    if method == "POST":
        lines += ["Content-Type: application/json", f"Content-Length: {body_len}", f"X-Item-Id: {item_id}"]
    return ("\r\n".join(lines) + "\r\n\r\n").encode("latin-1")


class Items:
    """Request bytes for every id, built once: (head, body) per id. The key lives only in memory."""

    def __init__(self, order: list[str], reqs: dict[str, tuple[bytes, bytes]], body_bytes: int, model: str,
                 image_size, key: str):
        self.order = order
        self.reqs = reqs
        self.body_bytes = body_bytes
        self.model = model
        self.image_size = image_size
        self.key = key


def load_items(eval_dir: Path, manifest: Path, target: Target, key: str, model: str, verify: bool = True,
               prompt_file: Path = PROMPT_FILE, logprobs: bool = False, resize=None) -> Items:
    rows = read_manifest(manifest)
    ids = [r["id"] for r in rows]
    files = find_files(eval_dir, ids)
    system_prompt = load_system_prompt(prompt_file)
    image_size = None
    if resize is None:
        resize, image_size = _resize_jpeg()
    reqs, total = {}, 0
    for r in rows:
        data = files[r["id"]].read_bytes()
        if verify and r["sha256"] and hashlib.sha256(data).hexdigest() != r["sha256"]:
            raise ValueError(f"sha256 of {files[r['id']]} does not match manifest.csv")
        jpeg, _size = resize(data)
        body = json.dumps(chat_body(model, system_prompt, jpeg, logprobs=logprobs), ensure_ascii=False,
                          separators=(",", ":")).encode("utf-8")
        reqs[r["id"]] = (request_head(target, key, len(body), r["id"]), body)
        total += len(body)
    return Items(make_order(ids), reqs, total, model, image_size, key)


def load_key(key_file: Path) -> str:
    key = os.environ.get("AI_API_KEY", "").strip()
    if not key and key_file.is_file():
        for line in key_file.read_text().splitlines():
            line = line.strip()
            if line.startswith("export "):
                line = line[7:].strip()
            if line.startswith("AI_API_KEY="):
                key = line.split("=", 1)[1].strip().strip('"').strip("'")
    if not key:
        raise ValueError(f"no AI_API_KEY in the environment and none in {key_file}")
    if any(c in key for c in "\r\n "):
        raise ValueError("AI_API_KEY contains whitespace")
    return key


# ───────────────────────── HTTP/1.1 + SSE client (one keep-alive connection per user) ─────────────────────────


class Conn:
    __slots__ = ("reader", "writer")

    def __init__(self):
        self.reader = None
        self.writer = None

    def close(self) -> None:
        if self.writer is not None:
            try:
                self.writer.close()
            except Exception:
                pass
        self.reader = self.writer = None


class StreamError(Exception):
    """The answer started (HTTP 200) but the stream is not a valid SSE stream."""


async def _read_head(r: asyncio.StreamReader, st: dict) -> tuple[str, int, dict]:
    first = await r.readexactly(1)
    st["t_byte"] = now_ms()
    raw = first + await r.readuntil(b"\r\n\r\n")
    lines = raw.decode("latin-1").split("\r\n")
    parts = lines[0].split(" ", 2)
    if len(parts) < 2 or not parts[0].startswith("HTTP/") or not parts[1].isdigit():
        raise ValueError(f"bad status line {lines[0][:80]!r}")
    headers: dict[str, str] = {}
    for line in lines[1:]:
        if line:
            k, _, v = line.partition(":")
            k = k.strip().lower()
            headers[k] = f"{headers[k]}, {v.strip()}" if k in headers else v.strip()
    return parts[0], int(parts[1]), headers


async def _body_pieces(r: asyncio.StreamReader, headers: dict, code: int):
    """Yield the body in pieces as they arrive (chunked · content-length · until close). The generator ends after
    the whole body; it sets nothing on the connection (the caller decides keep-alive)."""
    if "chunked" in headers.get("transfer-encoding", "").lower():
        while True:
            line = await r.readuntil(b"\r\n")
            size = int(line.split(b";", 1)[0].strip(), 16)
            if size == 0:
                while await r.readuntil(b"\r\n") != b"\r\n":  # trailers
                    pass
                return
            data = await r.readexactly(size + 2)
            yield data[:-2]
    elif "content-length" in headers:
        left = int(headers["content-length"])
        while left > 0:
            data = await r.read(min(left, 1 << 16))
            if not data:
                raise asyncio.IncompleteReadError(b"", left)
            left -= len(data)
            yield data
    elif code in (204, 304) or 100 <= code < 200:
        return
    else:
        while True:
            data = await r.read(1 << 16)
            if not data:
                return
            yield data


def _sse_events(buf: bytearray):
    """Pop complete SSE events (separated by a blank line) from buf -> list of data strings."""
    out = []
    while True:
        i = buf.find(b"\n\n")
        j = buf.find(b"\r\n\r\n")
        if i < 0 and j < 0:
            return out
        if j >= 0 and (i < 0 or j < i):
            raw, cut = bytes(buf[:j]), j + 4
        else:
            raw, cut = bytes(buf[:i]), i + 2
        del buf[:cut]
        data = []
        for line in raw.replace(b"\r\n", b"\n").split(b"\n"):
            if line.startswith(b"data:"):
                v = line[5:]
                data.append(v[1:] if v.startswith(b" ") else v)
        if data:
            out.append(b"\n".join(data))


async def _exchange(conn: Conn, target: Target, head: bytes, body: bytes, st: dict) -> None:
    if conn.writer is None:
        st["phase"] = "connect"
        conn.reader, conn.writer = await asyncio.open_connection(target.host, target.port, limit=1 << 22)
    st["phase"] = "send"
    conn.writer.write(head)
    if body:
        conn.writer.write(body)
    await conn.writer.drain()
    st["phase"] = "wait"
    r = conn.reader
    version, code, headers = await _read_head(r, st)
    st["status"] = code
    st["request_id"] = headers.get("x-request-id")
    st["x_upstream"] = headers.get("x-upstream")
    conn_hdr = headers.get("connection", "").lower()
    st["must_close"] = "close" in conn_hdr or (version == "HTTP/1.0" and "keep-alive" not in conn_hdr)
    pieces = _body_pieces(r, headers, code)
    if code != 200:
        st["phase"] = "error-body"
        err = bytearray()
        async for p in pieces:
            if len(err) < 600:
                err += p
        st["t_end"] = now_ms()
        st["error_body"] = err[:300].decode("utf-8", "replace")
        return
    st["phase"] = "stream"
    st["headers_ok"] = True
    buf = bytearray()
    async for p in pieces:
        buf += p
        for data in _sse_events(buf):
            t = now_ms()
            if data.strip() == b"[DONE]":
                st["done"] = True
                st["t_end"] = t
                st["phase"] = "drain"
                continue
            if st.get("done"):
                continue
            try:
                ev = json.loads(data)
            except ValueError:
                raise StreamError(f"bad SSE data {data[:80]!r}")
            if not isinstance(ev, dict):
                raise StreamError(f"bad SSE data {data[:80]!r}")
            if ev.get("error"):
                e = ev["error"]
                st["stream_error"] = (e.get("message") if isinstance(e, dict) else str(e)) or "error event"
                continue
            usage = ev.get("usage")
            if isinstance(usage, dict) and usage.get("completion_tokens") is not None:
                st["usage_tokens"] = int(usage["completion_tokens"])
            for ch in ev.get("choices") or ():
                delta = ch.get("delta") or {}
                content = delta.get("content")
                if isinstance(content, str) and content:
                    st["content_chunks"] += 1
                    if st["t_first"] is None:
                        st["t_first"] = t
                if ch.get("finish_reason"):
                    st["finish_reason"] = ch["finish_reason"]
    if not st.get("done"):
        st["eof_before_done"] = True
        st["must_close"] = True


async def send_one(conn: Conn, target: Target, head: bytes, body: bytes, timeout_s: float) -> dict:
    """One streamed request; never raises (except cancellation). Returns the per-request fields (ms ints)."""
    st = {"phase": "connect", "t_byte": None, "t_first": None, "t_end": None, "request_id": None,
          "x_upstream": None, "status": 0, "content_chunks": 0, "usage_tokens": None, "must_close": False}
    error, close = None, False
    try:
        await asyncio.wait_for(_exchange(conn, target, head, body, st), timeout_s)
        close = st["must_close"]
    except asyncio.TimeoutError:
        error, close = f"timeout {timeout_s:g}s ({st['phase']})", True
    except asyncio.IncompleteReadError:
        error, close = f"connection closed by peer ({st['phase']})", True
    except (ConnectionError, OSError) as exc:
        error, close = f"{type(exc).__name__} ({st['phase']}): {exc}", True
    except StreamError as exc:
        error, close = f"bad stream ({st['phase']}): {exc}", True
    except (ValueError, asyncio.LimitOverrunError) as exc:
        error, close = f"bad response ({st['phase']}): {exc}", True
    done = bool(st.get("done"))
    if done and error is not None:  # [DONE] arrived; only the HTTP end of the body failed -> not an error
        error = None
    if st["t_end"] is None:
        st["t_end"] = now_ms()  # the moment the caller gave up / saw the failure
    status = st["status"]
    tokens = st["usage_tokens"] if st["usage_tokens"] is not None else (st["content_chunks"] if status == 200 else None)
    stream_broken = bool(st.get("headers_ok")) and not done
    if error is None:
        if status != 200:
            msg = st.get("error_body") or ""
            error = f"http {status}" + (f": {msg[:160]}" if msg else "")
        elif stream_broken:
            error = "stream_broken: connection closed before [DONE]"
        elif st.get("stream_error"):
            error = f"stream error event: {st['stream_error'][:160]}"
        elif tokens is None or tokens < MIN_COMPLETION_TOKENS:
            error = f"completion_tokens {tokens} < {MIN_COMPLETION_TOKENS}"
        elif st["t_first"] is None:
            error = "no chunk with answer text (t_first missing)"
    elif stream_broken:
        error = f"stream_broken: {error}"
    if close:
        conn.close()
    return {
        "status": status,
        "error": error,
        "t_first": st["t_first"],
        "t_end": st["t_end"],
        "request_id": st["request_id"],
        "x_upstream": st["x_upstream"],
        "completion_tokens": tokens,
        "stream_broken": stream_broken,
        "finish_reason": st.get("finish_reason"),
    }


def make_record(config, n, run, user, item_id, model, level_start_ms, t_start, res) -> dict:
    ttft = ttft_of(t_start, res["t_first"])
    spd = speed_of(res["completion_tokens"], res["t_first"], res["t_end"])
    return {
        "tag": TAG,
        "config": config,
        "n": n,
        "run": run,
        "user": user,
        "item_id": item_id,
        "model": model,
        "level_start": iso_ms(level_start_ms),
        "t_start": iso_ms(t_start),
        "t_first": iso_ms(res["t_first"]) if res["t_first"] is not None else None,
        "t_end": iso_ms(res["t_end"]) if res["t_end"] is not None else None,
        "ttft_ms": ttft,
        "speed_tps": round(spd, 4) if spd is not None else None,
        "completion_tokens": res["completion_tokens"],
        "stream_broken": res["stream_broken"],
        "status": res["status"],
        "request_id": res["request_id"],
        "x_upstream": res["x_upstream"],
        "error": res["error"],
    }


class Sink:
    """Appends records to loadgen_raw.jsonl while the test runs (line buffered: every line reaches the file)."""

    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        self.f = open(path, "a", encoding="utf-8", buffering=1)

    def write(self, rec: dict) -> None:
        self.f.write(json.dumps(rec, ensure_ascii=False, separators=(",", ":")) + "\n")

    def close(self) -> None:
        self.f.flush()
        os.fsync(self.f.fileno())
        self.f.close()


async def _loop_lag(stop: asyncio.Event, out: list) -> None:
    """Event-loop lag of the load generator itself (a saturated client would inflate TTFT)."""
    loop = asyncio.get_running_loop()
    while not stop.is_set():
        t = loop.time()
        await asyncio.sleep(0.1)
        out.append(max(0.0, (loop.time() - t - 0.1) * 1000))


async def run_level(
    *, config: str, n: int, run: int, duration_s: float, target: Target, items: Items, sink: Sink,
    timeout_s: float, side_task=None,
) -> tuple[int, list[dict], dict]:
    """n closed-loop users for duration_s from level_start. Returns (level_start_ms, records, info)."""
    level_start = now_ms()
    end_ms = level_start + int(round(duration_s * 1000))
    records: list[dict] = []
    order = items.order

    async def user_loop(u: int) -> None:
        conn = Conn()
        j = 0
        try:
            while True:
                item_id = item_for(order, u, j)
                head, body = items.reqs[item_id]
                t_start = now_ms()
                if t_start >= end_ms:
                    break
                j += 1
                res = await send_one(conn, target, head, body, timeout_s)
                rec = make_record(config, n, run, u, item_id, items.model, level_start, t_start, res)
                sink.write(rec)
                records.append(rec)
        finally:
            conn.close()

    lag: list[float] = []
    lag_stop = asyncio.Event()
    lag_task = asyncio.create_task(_loop_lag(lag_stop, lag))
    side = asyncio.create_task(side_task(level_start)) if side_task else None
    side_result = None
    try:
        await asyncio.gather(*(user_loop(u) for u in range(n)))
        side_result = await side if side else None
    finally:
        lag_stop.set()
        await lag_task
        if side and not side.done():
            side.cancel()
    lag.sort()
    info = {
        "loop_lag_p99_ms": round(lag[min(len(lag) - 1, math.ceil(0.99 * len(lag)) - 1)], 1) if lag else None,
        "loop_lag_max_ms": round(lag[-1], 1) if lag else None,
        "drain_ms": now_ms() - end_ms,
        "side": side_result,
    }
    return level_start, records, info


# ───────────────────────── statistics (the same code for loadgen, summarize and failover) ─────────────────────────


def is_error(rec: dict) -> bool:
    """README track B: HTTP != 200 · timeout · cannot connect · stream cut before [DONE] · completion_tokens < 2."""
    ct = rec.get("completion_tokens")
    return (
        rec.get("status") != 200
        or rec.get("error") is not None
        or bool(rec.get("stream_broken"))
        or ct is None
        or ct < MIN_COMPLETION_TOKENS
        or rec.get("t_first") is None
        or rec.get("t_end") is None
    )


def rec_ttft(rec: dict) -> int | None:
    return ttft_of(parse_ms(rec.get("t_start")), parse_ms(rec.get("t_first")))


def rec_speed(rec: dict) -> float | None:
    return speed_of(rec.get("completion_tokens"), parse_ms(rec.get("t_first")), parse_ms(rec.get("t_end")))


def nearest_rank(xs_sorted: list, q: float):
    """README: p(q) = xs[ceil(q * len(xs)) - 1] on ascending values (literal formula, as hw_checker writes it)."""
    if not xs_sorted:
        return None
    return xs_sorted[max(0, math.ceil(q * len(xs_sorted)) - 1)]


def upstream_group(addr: str | None) -> str:
    if not addr:
        return "none"
    last = addr.split(",")[-1].strip()  # NGINX retried -> "a, b": the last address answered
    port = last.rsplit(":", 1)[-1]
    if port.isdigit() and int(port) in GPU0_PORTS:
        return "gpu0"
    if port.isdigit() and int(port) in GPU1_PORTS:
        return "gpu1"
    return "other"


def _r(x, nd):
    return None if x is None else round(x, nd)


def level_stats(
    records: list[dict], level_start_ms: int, warmup_s: float = WARMUP_S, measure_s: float = MEASURE_S,
    slo_ttft_ms: float = SLO_TTFT_P95_MS, slo_speed_tps: float = SLO_SPEED_P5_TPS,
    slo_error_pct: float = SLO_ERROR_PCT,
) -> dict:
    lo = level_start_ms + int(round(warmup_s * 1000))
    hi = lo + int(round(measure_s * 1000))
    counted = [r for r in records if lo <= parse_ms(r["t_start"]) < hi]
    errs = [r for r in counted if is_error(r)]
    ok = [r for r in counted if not is_error(r)]
    ttft = sorted(rec_ttft(r) for r in ok)
    speed = sorted(rec_speed(r) for r in ok)
    p95 = nearest_rank(ttft, 0.95)
    p5 = nearest_rank(speed, 0.05)
    n_req, n_err = len(counted), len(errs)
    err_pct = (n_err * 100 / n_req) if n_req else 0.0
    tokens = sum(int(r["completion_tokens"]) for r in ok)
    passed = bool(ok) and p95 <= slo_ttft_ms and p5 >= slo_speed_tps and n_err * 100 < slo_error_pct * n_req
    groups: dict[str, int] = {}
    addrs: dict[str, int] = {}
    for r in ok:
        g = upstream_group(r.get("x_upstream"))
        groups[g] = groups.get(g, 0) + 1
        a = r.get("x_upstream") or "none"
        addrs[a] = addrs.get(a, 0) + 1
    err_kinds: dict[str, int] = {}
    for r in errs:
        k = (r.get("error") or f"status {r.get('status')}").split(" (")[0].split(":")[0]
        err_kinds[k] = err_kinds.get(k, 0) + 1
    return {
        "requests": n_req,
        "errors": n_err,
        "ok": len(ok),
        "stream_broken": sum(1 for r in counted if r.get("stream_broken")),
        "error_rate_pct": round(err_pct, 4),
        "throughput_rps": round(len(ok) / measure_s, 4),
        "tokens_per_s": round(tokens / measure_s, 3),
        "ttft_p95_ms": p95,
        "speed_p5_tps": _r(p5, 3),
        "ttft_p50_ms": nearest_rank(ttft, 0.50),
        "ttft_max_ms": ttft[-1] if ttft else None,
        "speed_p50_tps": _r(nearest_rank(speed, 0.50), 3),
        "completion_tokens_mean": round(tokens / len(ok), 2) if ok else None,
        "pass": passed,
        "sent_total": len(records),
        "per_gpu_ok": dict(sorted(groups.items())),
        "per_upstream_ok": dict(sorted(addrs.items())),
        "error_kinds": err_kinds,
    }


def failover_counts(records: list[dict], t0_ms: int, stop_ms: int | None, scale: float = 1.0) -> dict:
    """README Failover: errors (and stream_broken) by t_start in [0,30) · [30,40) · [40,90) s from t0. A request that
    started before second 30 and had not finished when the upstream was stopped belongs to [30,40).
    scale != 1 only for shortened mock tests (every edge is multiplied by it)."""
    edges = [(a * scale, b * scale) for a, b in FAILOVER_BUCKETS]
    names = [f"{a}_{b}" for a, b in FAILOVER_BUCKETS]
    out = {f"errors_{x}": 0 for x in names}
    out.update({f"stream_broken_{x}": 0 for x in names})
    out.update({f"requests_{x}": 0 for x in names})
    out["requests_outside"] = 0
    for r in records:
        ts = parse_ms(r["t_start"])
        off = ts - t0_ms
        bucket = None
        for (a, b), name in zip(edges, names):
            if a * 1000 <= off < b * 1000:
                bucket = name
                break
        if bucket is None:
            out["requests_outside"] += 1
            continue
        if bucket == names[0] and stop_ms is not None and ts <= stop_ms:
            te = parse_ms(r.get("t_end"))
            if te is None or te > stop_ms:
                bucket = names[1]
        out[f"requests_{bucket}"] += 1
        if is_error(r):
            out[f"errors_{bucket}"] += 1
        if r.get("stream_broken"):
            out[f"stream_broken_{bucket}"] += 1
    out["pass"] = out[f"errors_{names[2]}"] == 0
    return out


def read_raw(path: Path):
    """Yield records of loadgen_raw.jsonl (or .jsonl.gz)."""
    if not path.exists() and path.with_name(path.name + ".gz").exists():
        path = path.with_name(path.name + ".gz")
    if not path.exists():
        return
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rt", encoding="utf-8") as f:
        for no, line in enumerate(f, 1):
            line = line.strip()
            if not line:
                continue
            try:
                yield json.loads(line)
            except json.JSONDecodeError:
                log("warn", bad_line=no, file=str(path))


def group_runs(records) -> dict:
    """(config, n, run) -> {"level_start": ms, "records": [...]}"""
    runs: dict[tuple, dict] = {}
    for r in records:
        key = (r["config"], int(r["n"]), int(r["run"]))
        g = runs.get(key)
        if g is None:
            g = runs[key] = {"level_start": parse_ms(r["level_start"]), "records": []}
        g["records"].append(r)
    return runs


def capacity_of(config: str, runs: dict, **kw) -> tuple[int, list[dict]]:
    """Capacity = largest N whose FIRST run passed the SLO (0 when none). Returns (capacity, per-run level rows)."""
    rows, cap = [], 0
    keys = sorted((k for k in runs if k[0] == config), key=lambda k: (k[1], k[2]))
    for _, n, run in keys:
        g = runs[(config, n, run)]
        st = level_stats(g["records"], g["level_start"], **kw)
        rows.append({"n": n, "run": run, "level_start": iso_ms(g["level_start"]), **st})
        if run == 1 and st["pass"]:
            cap = max(cap, n)
    return cap, rows


# ───────────────────────── checks before a run ─────────────────────────


def health(port: int, timeout: float = 2.0) -> bool:
    """GET /health of one vLLM replica directly (vLLM leaves /health open; no chat request goes to an upstream)."""
    try:
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
        c.request("GET", "/health")
        resp = c.getresponse()
        resp.read()
        c.close()
        return resp.status == 200
    except Exception:
        return False


def max_num_seqs(port: int) -> int | None:
    """--max-num-seqs the replica was started with (ai/serve/start.sh writes $RUN_DIR/seqs_<port>)."""
    try:
        return int((RUN_DIR / f"seqs_{port}").read_text().strip())
    except (OSError, ValueError):
        return None


def check_upstreams(config: str) -> tuple[bool, dict]:
    ports = GPU0_PORTS + GPU1_PORTS
    alive = [p for p in ports if health(p)]
    seqs = {p: max_num_seqs(p) for p in alive}
    problems = []
    if config in ("c1", "c2"):
        if 8001 not in alive:
            problems.append("127.0.0.1:8001 (GPU 0) is not up")
        elif seqs.get(8001) is not None:
            if config == "c1" and seqs[8001] != 1:
                problems.append(f"c1 needs --max-num-seqs 1 on 8001, start.sh recorded {seqs[8001]}")
            if config == "c2" and seqs[8001] < 2:
                problems.append(f"c2 needs --max-num-seqs >= 2 on 8001, start.sh recorded {seqs[8001]}")
    elif config == "c3":
        for p in ports:
            if p not in alive:
                problems.append(f"127.0.0.1:{p} (GPU {0 if p in GPU0_PORTS else 1}) is not up")
            elif seqs.get(p) is not None and seqs[p] < 2:
                problems.append(f"c3 needs continuous batching on {p}, start.sh recorded --max-num-seqs {seqs[p]}")
    return not problems, {"alive": alive, "max_num_seqs": seqs, "problems": problems}


async def preflight(target: Target, items: Items, config: str, timeout_s: float) -> dict:
    """GET /v1/models through NGINX before the first level: checks the key (401), that NGINX is on the right config
    (X-Upstream) and that the replica serves the model name. It is NOT a chat completion, so it adds no load request
    outside loadgen_raw.jsonl (README: that file holds every load request). c1/c2: 2 GETs, all answered by
    127.0.0.1:8001 · c3: up to 6 GETs until both GPU groups answered (least_conn rotates on ties)."""
    conn = Conn()
    seen: list[str] = []
    res: dict = {"ok": None, "status": 0, "error": None, "request_id": None}
    head = request_head(target, items.key, 0, "", method="GET", path="/v1/models")
    count = 2 if config in ("c1", "c2") else 6

    async def get_models() -> tuple[int, dict, bytes]:
        if conn.writer is None:
            conn.reader, conn.writer = await asyncio.open_connection(target.host, target.port)
        conn.writer.write(head)
        await conn.writer.drain()
        _v, code, headers = await _read_head(conn.reader, {})
        body = bytearray()
        async for piece in _body_pieces(conn.reader, headers, code):
            body += piece
        return code, headers, bytes(body)

    for _ in range(count):
        try:
            code, headers, body = await asyncio.wait_for(get_models(), timeout_s)
        except Exception as exc:  # noqa: BLE001
            res.update(ok=False, error=f"{type(exc).__name__}: {exc}")
            break
        res.update(status=code, request_id=headers.get("x-request-id"))
        if code != 200:
            res.update(ok=False, error=f"GET /v1/models -> http {code}" + (" (wrong API key?)" if code == 401 else ""))
            break
        if not res["request_id"] or not headers.get("x-upstream"):
            res.update(ok=False, error="no X-Request-Id / X-Upstream header (is this NGINX of ai/serve/nginx?)")
            break
        try:
            served = {m.get("id") for m in json.loads(body).get("data", [])}
        except ValueError:
            served = set()
        if items.model not in served:
            res.update(ok=False, error=f"model {items.model!r} is not served (got {sorted(x for x in served if x)})")
            break
        seen.append(headers["x-upstream"])
        if "close" in headers.get("connection", "").lower():
            conn.close()
        if config == "c3" and {"gpu0", "gpu1"} <= {upstream_group(a) for a in seen}:
            break
    conn.close()
    res["upstreams_seen"] = sorted(set(seen))
    if res["ok"] is None:
        if config in ("c1", "c2"):
            res["ok"] = set(seen) == {"127.0.0.1:8001"}
            if not res["ok"]:
                res["error"] = f"{config} must be served by 127.0.0.1:8001 only (start.sh nginx {config}); saw {sorted(set(seen))}"
        else:
            res["ok"] = {"gpu0", "gpu1"} <= {upstream_group(a) for a in seen}
            if not res["ok"]:
                res["error"] = f"c3 must reach 8001 and 8002 through NGINX (start.sh nginx c3); saw {sorted(set(seen))}"
    return res


def check_phase(expect: str, src: str) -> None:
    pf = HW / "PHASE"
    if not pf.exists():
        log("warn", src=src, msg=f"{pf} does not exist (fine for a mock test; on the rented node write it first)")
        return
    cur = pf.read_text().strip()
    if cur != expect:
        die(f"~/hw/PHASE is {cur!r}, expected {expect!r} (echo {expect} > ~/hw/PHASE) or pass --no-phase-check", src)


def is_real_results(out_dir: Path) -> bool:
    try:
        out_dir.resolve().relative_to(HW_RESULTS.resolve())
        return True
    except ValueError:
        return False


def run_counter(raw_path: Path) -> dict:
    """(config, n) -> number of runs already in the file."""
    seen: dict[tuple, int] = {}
    for r in read_raw(raw_path):
        k = (r.get("config"), int(r.get("n", 0)))
        seen[k] = max(seen.get(k, 0), int(r.get("run", 0)))
    return seen


def common_args(p: argparse.ArgumentParser) -> None:
    p.add_argument("--url", default=os.environ.get("LOADGEN_URL", DEFAULT_URL), help="NGINX chat URL (%(default)s)")
    p.add_argument("--eval-dir", type=Path, default=DEFAULT_EVAL_DIR, help="hidden_eval/ folder (%(default)s)")
    p.add_argument("--manifest", type=Path, default=None, help="manifest.csv (default <eval-dir>/manifest.csv)")
    p.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR, help="results folder (%(default)s)")
    p.add_argument("--key-file", type=Path, default=DEFAULT_KEY_FILE, help="AI_API_KEY=... file (env AI_API_KEY wins)")
    p.add_argument("--model", default="trained", choices=sorted(MODELS),
                   help="trained = invoiceflow-lora (what the system serves) · baseline = the base model")
    p.add_argument("--prompt-file", type=Path, default=PROMPT_FILE, help="system prompt (%(default)s)")
    p.add_argument("--logprobs", action="store_true", help="also ask logprobs/top_logprobs 1 like the web Dispatcher")
    p.add_argument("--timeout", type=float, default=TIMEOUT_S, help="seconds per request (%(default)s)")
    p.add_argument("--no-verify", action="store_true", help="skip sha256 check of the pictures against manifest.csv")
    p.add_argument("--no-preflight", action="store_true", help="skip GET /v1/models through NGINX before starting")
    p.add_argument("--no-health-check", action="store_true", help="skip GET /health of 8001 / 8002")
    p.add_argument("--no-phase-check", action="store_true", help="do not compare ~/hw/PHASE")
    p.add_argument("--force", action="store_true", help="run even when a check fails")


def prepare(args, src: str) -> tuple[Target, Items]:
    target = Target(args.url)
    if target.host not in ("127.0.0.1", "localhost") or target.port != 8080:
        log("warn", src=src, msg=f"README: loadgen must call http://127.0.0.1:8080 (NGINX); url is {args.url}")
    manifest = args.manifest or (args.eval_dir / "manifest.csv")
    try:
        key = load_key(args.key_file)
        items = load_items(args.eval_dir, manifest, target, key, MODELS[args.model], verify=not args.no_verify,
                           prompt_file=args.prompt_file, logprobs=args.logprobs)
    except (OSError, ValueError, ImportError) as exc:
        die(str(exc), src)
    log("items", src=src, count=len(items.order), body_mb=round(items.body_bytes / 1e6, 2), model=items.model,
        image_size=items.image_size, order_first=items.order[:3], manifest=str(manifest),
        prompt_sha256=hashlib.sha256(load_system_prompt(args.prompt_file).encode()).hexdigest())
    return target, items


def use_uvloop() -> str:
    try:
        import uvloop  # type: ignore

        asyncio.set_event_loop_policy(uvloop.EventLoopPolicy())
        return "uvloop"
    except ImportError:
        return "asyncio"


# ───────────────────────── the ladder ─────────────────────────


def slo_kw(args) -> dict:
    return dict(warmup_s=args.warmup, measure_s=args.measure, slo_ttft_ms=args.slo_ttft_ms,
                slo_speed_tps=args.slo_speed_tps)


async def run_ladder(args, target: Target, items: Items) -> int:
    out_dir: Path = args.out_dir
    raw_path = out_dir / RAW_NAME
    levels = [int(x) for x in args.levels.split(",")] if args.levels else list(LADDER)
    runs_before = run_counter(raw_path)
    done_first: dict[int, bool] = {}
    if args.resume:
        old = group_runs(r for r in read_raw(raw_path) if r.get("config") == args.config and int(r.get("run", 0)) == 1)
        for (_, n, _), g in old.items():
            done_first[n] = level_stats(g["records"], g["level_start"], **slo_kw(args))["pass"]

    if not args.no_preflight:
        res = await preflight(target, items, args.config, args.timeout)
        log("preflight", ok=res["ok"], status=res["status"], request_id=res["request_id"],
            upstreams_seen=res["upstreams_seen"], error=res["error"],
            note="GET /v1/models through NGINX, not a load request, not written to loadgen_raw.jsonl")
        if not res["ok"] and not args.force:
            die("preflight through NGINX failed; fix the system first (or --force)")

    sink = Sink(raw_path)
    fails, stopped_by, capacity = 0, "ladder complete", 0
    try:
        for n in levels:
            if n in done_first:
                passed = done_first[n]
                log("level_skip", config=args.config, n=n, first_run_pass=passed, reason="--resume: run 1 exists")
            else:
                run = runs_before.get((args.config, n), 0) + 1
                if run > 1:
                    log("warn", msg=f"({args.config}, n={n}) already has {run - 1} run(s); this is run {run}, "
                                    "hw_checker uses run 1")
                log("level_start", config=args.config, n=n, run=run, warmup_s=args.warmup, measure_s=args.measure)
                start, recs, info = await run_level(
                    config=args.config, n=n, run=run, duration_s=args.warmup + args.measure, target=target,
                    items=items, sink=sink, timeout_s=args.timeout,
                )
                st = level_stats(recs, start, **slo_kw(args))
                passed = st["pass"]
                log("level_done", config=args.config, n=n, run=run, level_start=iso_ms(start), **st, **{
                    k: v for k, v in info.items() if k != "side"})
            if passed:
                fails = 0
                capacity = max(capacity, n)
            else:
                fails += 1
            if fails >= 2:
                stopped_by = f"2 levels in a row missed the SLO (last n={n})"
                break
    finally:
        sink.close()
    log("config_done", config=args.config, capacity=capacity, stopped_by=stopped_by, raw=str(raw_path))
    return capacity


def setup_config(config: str, start_sh: Path) -> None:
    for cmd in (["bash", str(start_sh), config], ["bash", str(start_sh), "nginx", config]):
        log("setup", cmd=" ".join(cmd))
        if subprocess.run(cmd).returncode != 0:
            die(f"{' '.join(cmd)} failed")


def slo_args(p: argparse.ArgumentParser) -> None:
    p.add_argument("--warmup", type=float, default=WARMUP_S, help="seconds (%(default)s; other values = tests only)")
    p.add_argument("--measure", type=float, default=MEASURE_S, help="seconds (%(default)s; other values = tests only)")
    p.add_argument("--slo-ttft-ms", type=float, default=SLO_TTFT_P95_MS, help="p95 TTFT limit (%(default)s ms)")
    p.add_argument("--slo-speed-tps", type=float, default=SLO_SPEED_P5_TPS, help="p5 speed floor (%(default)s tok/s)")


def off_protocol(args) -> bool:
    return ((args.warmup, args.measure, args.slo_ttft_ms, args.slo_speed_tps) !=
            (WARMUP_S, MEASURE_S, SLO_TTFT_P95_MS, SLO_SPEED_P5_TPS))


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0], formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--config", required=True, choices=CONFIGS)
    common_args(p)
    slo_args(p)
    p.add_argument("--levels", default=None, help="comma list instead of the README ladder (tests only)")
    p.add_argument("--resume", action="store_true", help="skip levels whose run 1 is already in loadgen_raw.jsonl")
    p.add_argument("--setup", action="store_true", help="first run start.sh <config> and start.sh nginx <config>")
    p.add_argument("--start-sh", type=Path, default=START_SH)
    args = p.parse_args(argv)

    if ((args.levels is not None or off_protocol(args) or args.timeout != TIMEOUT_S)
            and is_real_results(args.out_dir) and not args.force):
        die(f"--levels/--warmup/--measure/--slo-*/--timeout differ from the protocol: write to a test folder "
            f"with --out-dir, not {args.out_dir} (recorder.py hashes ~/hw/results)")
    if not args.no_phase_check:
        check_phase("load", "loadgen")
    if args.setup:
        setup_config(args.config, args.start_sh)
    if not args.no_health_check:
        ok, info = check_upstreams(args.config)
        log("upstreams", config=args.config, ok=ok, **info)
        if not ok and not args.force:
            die(f"upstreams do not look like {args.config}: {info['problems']} (start.sh {args.config}; or --force)")
    loop_kind = use_uvloop()
    target, items = prepare(args, "loadgen")
    log("start", config=args.config, url=args.url, loop=loop_kind, out=str(args.out_dir / RAW_NAME),
        levels=args.levels or ",".join(map(str, LADDER)), max_tokens=MAX_TOKENS, stream=True,
        slo={"ttft_p95_ms": args.slo_ttft_ms, "speed_p5_tps": args.slo_speed_tps, "error_rate_pct_lt": SLO_ERROR_PCT},
        python=sys.version.split()[0])
    asyncio.run(run_ladder(args, target, items))
    return 0


if __name__ == "__main__":
    sys.exit(main())
