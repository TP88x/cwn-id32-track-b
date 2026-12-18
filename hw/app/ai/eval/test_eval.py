"""InvoiceFlow · ai/eval/test_eval.py · B11 · offline tests for metrics.py + eval_quality.py (no GPU, no network).

    python3 ai/eval/test_eval.py          (or: pytest ai/eval/test_eval.py)

1. metrics.selftest(): problem 03 section 6 hand example -> 80.0 80.0 80.0 40.0 + DC-1..DC-4 edge cases
2. differential test: metrics.py vs web/src/lib/answer.ts on random replies (needs node >= 22.6; skipped without it)
3. end to end: a fake "NGINX + vLLM" on 127.0.0.1 (OpenAI chat reply with logprobs, X-Request-Id, X-Upstream)
   -> `eval_quality.py val`, `hidden`, `check`; checks ORDER, request body (DESIGN 5), schema, answer-from-raw,
   error lines (HTTP 500 · non-JSON content) and that nothing is re-sent. Uses the smoke data of
   ai/train/prepare_data.py --limit 4 when present, else generates tiny images (needs Pillow).
"""

from __future__ import annotations

import base64
import csv
import io
import json
import os
import random
import shutil
import subprocess
import sys
import tempfile
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
APP = HERE.parents[1]
sys.path.insert(0, str(HERE))
import metrics  # noqa: E402

ANSWER_TS = APP / "web" / "src" / "lib" / "answer.ts"


# ───────────────────────── 1 · selftest ─────────────────────────


def test_selftest():
    metrics.selftest()


# ───────────────────────── 2 · metrics.py == answer.ts ─────────────────────────

_PIECES = ['"$ 8 825,67"', '"$ 192,81"', '" $ -5,005 "', '"1.234,56"', '""', "null", "107", "8825.67", "1.0", "true",
           '"abc"', '"  40378170 "', '"\\u00a0X\\u3000"', '"10/15/2012"', '"Patel, Thompson and Montgomery"', "1e21",
           '"$ ,5"', '"\\ud83d\\ude00 emoji"', '"a\\"b"', "0", "-0", "12345678901234567890", '"$ 1 000 000,00"']


def _random_reply(rng: random.Random) -> dict:
    keys = list(metrics.MODEL_KEYS)
    if rng.random() < 0.1:
        keys.remove(rng.choice(keys))
    parts = [f'"{k}"{rng.choice([":", ": ", " :  "])}{rng.choice(_PIECES)}' for k in keys]
    text = "{" + ", ".join(parts) + "}"
    r = rng.random()
    if r < 0.05:
        text = "```json\n" + text + "\n```"
    elif r < 0.08:
        text = text[: rng.randrange(len(text))]
    elif r < 0.1:
        text = text.replace("null", "NaN")
    toks, i = [], 0
    while i < len(text):
        n = rng.randint(1, 5)
        toks.append({"token": text[i:i + n], "logprob": rng.choice([0.0, -1e-4, -0.05, -0.7, -3.0, -40.0])})
        i += n
    if rng.random() < 0.05:
        toks.append({"token": None, "logprob": -1.0})
    if rng.random() < 0.05 and toks:
        toks[0]["logprob"] = None
    body = {"choices": [{"message": {"content": text}, "logprobs": {"content": toks}}],
            "usage": {"completion_tokens": len(toks)}}
    if rng.random() < 0.03:
        body["choices"][0]["logprobs"] = None
    return body


def _node_ok() -> bool:
    if not shutil.which("node") or not ANSWER_TS.is_file():
        return False
    out = subprocess.run(["node", "--version"], capture_output=True, text=True).stdout.strip().lstrip("v")
    major, minor = (int(x) for x in out.split(".")[:2])
    return (major, minor) >= (22, 6)


def test_same_as_web():
    if not _node_ok():
        print("SKIP test_same_as_web (node >= 22.6 or web/src/lib/answer.ts missing)")
        return
    rng = random.Random(3764752060)
    bodies = [_random_reply(rng) for _ in range(600)]
    with tempfile.TemporaryDirectory() as td:
        ts = Path(td) / "answer.ts"
        shutil.copyfile(ANSWER_TS, ts)  # node strips types only for files outside node_modules
        (Path(td) / "package.json").write_text('{"type": "module"}')
        runner = Path(td) / "run.mjs"
        runner.write_text(
            "import { convertCompletion } from './answer.ts';\n"
            "import { readFileSync } from 'node:fs';\n"
            "const bodies = JSON.parse(readFileSync(process.argv[2], 'utf8'));\n"
            "const out = bodies.map((b) => { const r = convertCompletion(b);\n"
            "  return { answer: r.ok ? r.answer : null, raw: r.raw }; });\n"
            "process.stdout.write(JSON.stringify(out));\n")
        inp = Path(td) / "in.json"
        inp.write_text(json.dumps(bodies))
        res = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", str(runner), str(inp)],
                             capture_output=True, text=True, cwd=td)
        assert res.returncode == 0, res.stderr
        web = json.loads(res.stdout)
    n_ok = 0
    for i, (b, w) in enumerate(zip(bodies, web)):
        ans, raw, _ = metrics.convert_completion(b)
        # JSON round trip of the Python result = what would be written to predictions.jsonl
        ans, raw = json.loads(json.dumps(ans)), json.loads(json.dumps(raw, allow_nan=True).replace("-Infinity", "null"))
        w_raw = w["raw"]
        assert ans == w["answer"], (i, b["choices"][0]["message"]["content"], ans, w["answer"])
        assert [t["token"] for t in raw["logprobs"]] == [t["token"] for t in w_raw["logprobs"]], (i, raw, w_raw)
        assert raw["text"] == w_raw["text"] and raw["completion_tokens"] == w_raw["completion_tokens"]
        n_ok += ans is not None
    assert n_ok > 300, n_ok
    print(f"test_same_as_web: {len(bodies)} replies identical to answer.ts ({n_ok} answered)")


# ───────────────────────── 3 · end to end with a fake NGINX ─────────────────────────


class FakeNginx(BaseHTTPRequestHandler):
    """POST /v1/chat/completions like vLLM behind NGINX. Behaviour per X-Item-Id:
    in `fail500` -> 500 · in `garbage` -> 200 with non-JSON content · else a JSON answer from `answers`."""

    answers: dict = {}
    fail500: set = set()
    garbage: set = set()
    seen: list = []
    lock = threading.Lock()
    key = "test-key"

    def log_message(self, *a):  # quiet
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        iid = self.headers.get("X-Item-Id")
        with self.lock:
            self.seen.append((iid, body["model"], body, dict(self.headers)))
            up = "127.0.0.1:8001" if len(self.seen) % 2 else "127.0.0.1:8002"
        if self.headers.get("Authorization") != f"Bearer {self.key}":
            return self._send(401, b"{}", up)
        if iid in self.fail500:
            return self._send(500, b'{"error":"boom"}', up)
        fields = dict(self.answers[iid])
        if body["model"] == "Qwen/Qwen3-VL-2B-Instruct":  # baseline: wrong date format
            fields["invoice_date"] = "2012-10-15"
        text = "not json at all" if iid in self.garbage else json.dumps(fields, ensure_ascii=False)
        rng = random.Random(iid + body["model"])
        toks, i = [], 0
        while i < len(text):
            n = rng.randint(1, 4)
            toks.append({"token": text[i:i + n], "logprob": -rng.random() / 50, "top_logprobs": []})
            i += n
        reply = {"id": "chatcmpl-x", "model": body["model"],
                 "choices": [{"index": 0, "message": {"role": "assistant", "content": text},
                              "logprobs": {"content": toks}, "finish_reason": "stop"}],
                 "usage": {"prompt_tokens": 1000, "completion_tokens": len(toks), "total_tokens": 1000 + len(toks)}}
        self._send(200, json.dumps(reply).encode(), up)

    def _send(self, code, data, up):
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Request-Id", uuid.uuid4().hex)
        self.send_header("X-Upstream", up)
        self.end_headers()
        self.wfile.write(data)


def _make_images(folder: Path, n: int) -> dict[str, dict]:
    from PIL import Image, ImageDraw

    folder.mkdir(parents=True, exist_ok=True)
    out = {}
    for k in range(n):
        iid = f"invoice_9{k:02d}"
        im = Image.new("RGB", (2481, 3508), "white")
        ImageDraw.Draw(im).text((100, 100 + k * 10), f"Invoice no: {k}", fill="black")
        im.save(folder / f"{iid}.jpg", quality=80)
        out[iid] = {"invoice_no": f"{40000000 + k}", "invoice_date": f"10/{k + 1:02d}/2012", "seller": f"Seller {k}",
                    "client": f"Client {k}", "net": "$ 8 250,00", "vat": "$ 575,67", "gross": f"$ 8 82{k},67"}
    return out


def test_end_to_end():
    import eval_quality as ev

    smoke = APP / "ai" / "train" / ".smoke" / "data" / "invoices-donut"
    with tempfile.TemporaryDirectory() as td:
        td = Path(td)
        hw = td / "hw"
        data = hw / "data" / "invoices-donut"
        (data / "images" / "val").mkdir(parents=True)
        if (smoke / "val.jsonl").is_file():
            rows = metrics.read_jsonl(smoke / "val.jsonl")
            for r in rows:
                shutil.copyfile(smoke / r["image"], data / "images" / "val" / f"{r['id']}.jpg")
            fields = {r["id"]: r["fields"] for r in rows}
        else:
            fields = _make_images(data / "images" / "val", 4)
            rows = [{"id": i, "fields": f} for i, f in fields.items()]
        with open(data / "val.jsonl", "w") as f:
            for r in rows:
                f.write(json.dumps({"id": r["id"], "fields": r["fields"]}) + "\n")
        split = hw / "results" / "train" / "split.json"
        split.parent.mkdir(parents=True)
        split.write_text(json.dumps({"train": [], "val": [
            {"id": i, "sha256": metrics_sha(data / "images" / "val" / f"{i}.jpg")} for i in fields]}))
        # hidden set = the same pictures under random ids
        hidden = hw / "hidden_eval"
        hidden.mkdir()
        hid_fields = {}
        with open(hidden / "manifest.csv", "w", newline="") as f:
            w = csv.writer(f)
            w.writerow(["id", "sha256"])
            for k, (i, fl) in enumerate(fields.items()):
                hid = uuid.UUID(int=random.Random(k).getrandbits(128)).hex[:8]
                shutil.copyfile(data / "images" / "val" / f"{i}.jpg", hidden / f"{hid}.jpg")
                w.writerow([hid, metrics_sha(hidden / f"{hid}.jpg")])
                hid_fields[hid] = fl
        ids_val, ids_hid = list(fields), list(hid_fields)
        FakeNginx.answers = {**fields, **hid_fields}
        FakeNginx.fail500 = {ids_hid[0]}
        FakeNginx.garbage = {ids_hid[1]}
        FakeNginx.seen = []
        srv = ThreadingHTTPServer(("127.0.0.1", 0), FakeNginx)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{srv.server_port}/v1/chat/completions"
        os.environ["AI_API_KEY"] = FakeNginx.key
        ev.HW = hw  # partial files go under the temp ~/hw/run/eval
        common_args = ["--url", url, "--data", str(data), "--split", str(split), "--hidden-dir", str(hidden),
                       "--out-dir", str(hw / "results" / "quality"),
                       "--val-out", str(hw / "results" / "train" / "val_predictions.jsonl"),
                       "--train-config", str(hw / "results" / "train" / "train-config.json")]
        try:
            # --- validation
            assert ev.main(common_args + ["val"]) == 0
            vp = metrics.read_jsonl(hw / "results" / "train" / "val_predictions.jsonl")
            assert [r["model"] for r in vp] == ["baseline"] * len(ids_val) + ["trained"] * len(ids_val)
            assert [r["id"] for r in vp[: len(ids_val)]] == ev.order_of(ids_val)
            assert list(vp[0]) == [*ev.LINE_KEYS[:-1], "truth", "error"], list(vp[0])
            sc = {m: metrics.score_rows(ls) for m, ls in metrics.by_model(vp).items()}
            truth_has_date = sum(metrics.truth_from_fields(f)["invoice_date"] is not None for f in fields.values())
            assert sc["trained"]["acc_all"] == 100.0, sc
            assert sc["baseline"]["acc_invoice_date"] == metrics.round_1dp(len(ids_val) - truth_has_date, len(ids_val))
            # --- hidden set
            FakeNginx.seen = []
            rc = ev.main(common_args + ["hidden"])
            assert rc == 0, rc
            for m, name in ev.OUT_NAMES.items():
                lines = metrics.read_jsonl(hw / "results" / "quality" / name)
                assert [ln["id"] for ln in lines] == ev.order_of(ids_hid)
                by = {ln["id"]: ln for ln in lines}
                assert by[ids_hid[0]]["answer"] is None and by[ids_hid[0]]["status"] == 500 and "HTTP 500" in by[ids_hid[0]]["error"]
                assert by[ids_hid[1]]["answer"] is None and by[ids_hid[1]]["raw"]["text"] == "not json at all"
                ok = [ln for ln in lines if ln["answer"]]
                assert ok and all(metrics.answer_from_raw(ln["raw"]) == ln["answer"] for ln in ok)
                assert all(ln["raw"]["logprobs"] and ln["answer"]["conf_pct"] > 0 for ln in ok)
                assert all(len(ln["request_id"]) == 32 for ln in lines)
            # exactly 1 request per item per model, baseline first, ORDER, DESIGN 5 body
            sent = [(i, m) for i, m, _, _ in FakeNginx.seen]
            assert len(sent) == 2 * len(ids_hid) and len(set(sent)) == len(sent)
            assert {m for _, m in sent[: len(ids_hid)]} == {"Qwen/Qwen3-VL-2B-Instruct"}
            assert {m for _, m in sent[len(ids_hid):]} == {"invoiceflow-lora"}
            _, _, body, headers = FakeNginx.seen[0]
            assert (body["temperature"], body["max_tokens"], body["logprobs"], body["top_logprobs"], body["stream"]) == (0, 256, True, 1, False)
            assert body["messages"][0] == {"role": "system", "content": (APP / "ai" / "prompt" / "system.txt").read_text().strip()}
            img_part, txt_part = body["messages"][1]["content"]
            assert txt_part == {"type": "text", "text": "Read this invoice and return the JSON object."}
            assert img_part["image_url"]["url"].startswith("data:image/jpeg;base64,")
            from PIL import Image
            with Image.open(io.BytesIO(base64.b64decode(img_part["image_url"]["url"].split(",", 1)[1]))) as im:
                assert max(im.size) == 1280 and im.format == "JPEG", im.size
            assert headers["X-Attempt"] == "1" and headers["X-Item-Id"] in ids_hid
            # no silent re-run
            try:
                ev.main(common_args + ["hidden"])
                raise AssertionError("second run must refuse to overwrite")
            except SystemExit as exc:
                assert "forbids re-sending" in str(exc)
            # --- check + metrics CLI
            assert (hw / "results" / "quality" / "manifest.csv").is_file()
            assert ev.main(common_args + ["check"]) == 0
            assert metrics.main(["--recompute", str(hw / "results" / "quality" / "predictions.jsonl")]) == 0
            # a tampered answer is caught
            p = hw / "results" / "quality" / "predictions.jsonl"
            lines = metrics.read_jsonl(p)
            j = next(k for k, ln in enumerate(lines) if ln["answer"])
            lines[j]["answer"]["gross_c"] += 1
            p.write_text("".join(json.dumps(ln) + "\n" for ln in lines))
            assert ev.main(common_args + ["check"]) == 1
            # non-loopback URL refused before anything is read or sent
            try:
                ev.main(["--url", "http://8.8.8.8:8080/v1/chat/completions"] + common_args[2:] + ["hidden", "--force"])
                raise AssertionError("must refuse a non-loopback URL")
            except SystemExit as exc:
                assert "not loopback" in str(exc)
        finally:
            srv.shutdown()
            os.environ.pop("AI_API_KEY", None)
    print(f"test_end_to_end: val {len(ids_val)} + hidden {len(ids_hid)} items x 2 models OK")


def metrics_sha(p: Path) -> str:
    import hashlib
    return hashlib.sha256(p.read_bytes()).hexdigest()


if __name__ == "__main__":
    test_selftest()
    test_same_as_web()
    test_end_to_end()
    print("all tests passed")
