#!/usr/bin/env python3
"""InvoiceFlow · ai/loadgen/test_loadgen.py · B12 · unit tests (stdlib unittest; pytest also collects them).

    python3 ai/loadgen/test_loadgen.py -v

The streaming client is tested against a small in-process HTTP server that writes exact bytes (chunk boundaries,
role chunk, usage chunk, cut streams, timeouts). The end-to-end test with the real NGINX configs of B10 and the
streaming mock is ai/loadgen/mock_e2e.sh.
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import io
import json
import socket
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import loadgen as lg  # noqa: E402
import summarize  # noqa: E402

T0 = lg.parse_ms("2026-12-20T08:00:00.000Z")
RID = "5b1e0c7a9d2f4e6b8a1c3d5e7f901234"


def rec(cfg="c1", n=1, run=1, t=0, ttft=100, gen_ms=2000, tokens=41, status=200, level_start=None, rid=None,
        up="127.0.0.1:8001", broken=False, error=None, start=T0):
    """A loadgen_raw.jsonl line: t_start = start + t; speed = (tokens - 1) / gen_ms s (41 tokens / 2 s = 20 tok/s)."""
    ls = T0 if level_start is None else level_start
    ts = start + t
    tf = None if ttft is None else ts + ttft
    te = None if (tf is None or gen_ms is None) else tf + gen_ms
    if error is None and (status != 200 or broken):
        error = "stream_broken" if broken else f"http {status}"
    return {
        "tag": lg.TAG, "config": cfg, "n": n, "run": run, "user": 0, "item_id": "x", "model": lg.LORA_NAME,
        "level_start": lg.iso_ms(ls), "t_start": lg.iso_ms(ts), "t_first": lg.iso_ms(tf) if tf else None,
        "t_end": lg.iso_ms(te) if te else lg.iso_ms(ts + 5), "ttft_ms": ttft,
        "speed_tps": lg.speed_of(tokens, tf, te), "completion_tokens": tokens, "stream_broken": broken,
        "status": status, "request_id": rid, "x_upstream": up, "error": error,
    }


# ───────────────────────── identity, ORDER, time ─────────────────────────


class Identity(unittest.TestCase):
    def test_seed_tag(self):
        self.assertEqual(lg.SEED, 3764752060)
        self.assertEqual(lg.TAG, "hw-32b-xp4xcb")
        self.assertEqual(lg.LADDER, (1, 2, 4, 8, 16, 32, 64, 128, 256, 512))
        self.assertEqual((lg.SLO_TTFT_P95_MS, lg.SLO_SPEED_P5_TPS, lg.MAX_TOKENS), (3000, 15.0, 256))
        self.assertEqual((lg.GPU0_PORTS, lg.GPU1_PORTS), ((8001,), (8002,)))

    def test_order_formula(self):
        ids = [f"id{i:03d}" for i in range(26)]
        want = sorted(ids, key=lambda i: hashlib.sha256(f"xp4xcbpv3r5m:{i}".encode()).hexdigest())
        self.assertEqual(lg.make_order(ids), want)
        self.assertEqual(lg.make_order(list(reversed(ids))), want)

    def test_item_for_wraps(self):
        order = ["a", "b", "c"]
        self.assertEqual([lg.item_for(order, 0, j) for j in range(4)], ["a", "b", "c", "a"])
        self.assertEqual(lg.item_for(order, 2, 2), "b")  # ORDER[(2+2) % 3]


class Time(unittest.TestCase):
    def test_roundtrip(self):
        for s in ("2026-12-20T08:15:30.123Z", "2026-12-20T08:15:30.000Z", "2026-12-31T23:59:59.999Z"):
            self.assertEqual(lg.iso_ms(lg.parse_ms(s)), s)
        self.assertEqual(lg.parse_ms("2026-12-20T08:15:30.123Z") - lg.parse_ms("2026-12-20T08:15:29.999Z"), 124)
        self.assertIsNone(lg.parse_ms(None))

    def test_speed_formula(self):
        self.assertEqual(lg.speed_of(41, 1000, 3000), 20.0)  # (41 - 1) / 2 s
        self.assertEqual(lg.speed_of(2, 1000, 1000), 1000.0)  # max(0, 0.001 s)
        self.assertIsNone(lg.speed_of(None, 1, 2))
        self.assertEqual(lg.ttft_of(1000, 1250), 250)


# ───────────────────────── request body + items ─────────────────────────


class Items(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from PIL import Image

        cls.tmp = tempfile.TemporaryDirectory()
        d = Path(cls.tmp.name)
        rows = []
        for i in range(3):
            buf = io.BytesIO()
            Image.new("RGB", (2481, 3508), (250, 250, 240 + i)).save(buf, "JPEG", quality=70)
            data = buf.getvalue()
            iid = f"f{i:07d}"
            (d / f"{iid}.jpg").write_bytes(data)
            rows.append(f"{iid},{hashlib.sha256(data).hexdigest()}")
        (d / "manifest.csv").write_text("id,sha256\n" + "\n".join(rows) + "\n")
        cls.dir = d
        cls.target = lg.Target("http://127.0.0.1:8080/v1/chat/completions")
        cls.items = lg.load_items(d, d / "manifest.csv", cls.target, "k-test", lg.LORA_NAME)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def body(self, iid):
        head, body = self.items.reqs[iid]
        return head.decode("latin-1"), json.loads(body)

    def test_body_follows_readme_track_b(self):
        head, b = self.body("f0000000")
        self.assertEqual(b["model"], "invoiceflow-lora")
        self.assertIs(b["stream"], True)
        self.assertEqual(b["stream_options"], {"include_usage": True})
        self.assertEqual(b["temperature"], 0)
        self.assertEqual(b["max_tokens"], 256)
        self.assertNotIn("logprobs", b)
        sysmsg, user = b["messages"]
        self.assertEqual(sysmsg, {"role": "system", "content": lg.PROMPT_FILE.read_text(encoding="utf-8").strip()})
        self.assertEqual(user["content"][1], {"type": "text", "text": "Read this invoice and return the JSON object."})
        self.assertIn("POST /v1/chat/completions HTTP/1.1\r\n", head)
        self.assertIn("Authorization: Bearer k-test\r\n", head)
        self.assertIn("X-Item-Id: f0000000\r\n", head)
        self.assertIn(f"Content-Length: {len(self.items.reqs['f0000000'][1])}\r\n", head)

    def test_picture_is_resized_to_image_size(self):
        from PIL import Image

        url = self.body("f0000001")[1]["messages"][1]["content"][0]["image_url"]["url"]
        self.assertTrue(url.startswith("data:image/jpeg;base64,"))
        with Image.open(io.BytesIO(base64.b64decode(url.split(",", 1)[1]))) as im:
            self.assertEqual((im.format, im.size), ("JPEG", (905, 1280)))  # 2481 x 3508 -> long side 1280
        self.assertEqual(self.items.image_size, 1280)

    def test_order_and_sha_check(self):
        self.assertEqual(self.items.order, lg.make_order(["f0000000", "f0000001", "f0000002"]))
        bad = Path(self.tmp.name) / "bad.csv"
        bad.write_text("id,sha256\nf0000000," + "0" * 64 + "\n")
        with self.assertRaises(ValueError):
            lg.load_items(self.dir, bad, self.target, "k", lg.LORA_NAME)

    def test_logprobs_opt_in(self):
        b = lg.chat_body("m", "s", b"\xff\xd8", logprobs=True)
        self.assertEqual((b["logprobs"], b["top_logprobs"]), (True, 1))


# ───────────────────────── streaming client against exact server bytes ─────────────────────────


def chunk(data: bytes) -> bytes:
    return f"{len(data):x}\r\n".encode() + data + b"\r\n"


def sse(obj) -> bytes:
    return b"data: " + (obj if isinstance(obj, bytes) else json.dumps(obj).encode()) + b"\n\n"


def delta(text=None, role=None, finish=None):
    d = {}
    if role:
        d["role"] = role
    if text is not None:
        d["content"] = text
    return {"id": "c", "object": "chat.completion.chunk", "choices": [{"index": 0, "delta": d, "finish_reason": finish}]}


HEAD200 = (b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n"
           b"Connection: keep-alive\r\nX-Request-Id: " + RID.encode() + b"\r\nX-Upstream: 127.0.0.1:8002\r\n\r\n")


class Server:
    """One scenario per connection request: script(writer) writes the answer after the request was read."""

    def __init__(self, script):
        self.script = script
        self.connections = 0
        self.requests = 0

    async def handle(self, r: asyncio.StreamReader, w: asyncio.StreamWriter):
        self.connections += 1
        try:
            while True:
                head = await r.readuntil(b"\r\n\r\n")
                length = 0
                for line in head.decode("latin-1").split("\r\n"):
                    if line.lower().startswith("content-length:"):
                        length = int(line.split(":", 1)[1])
                await r.readexactly(length)
                self.requests += 1
                keep = await self.script(w, self.requests)
                if not keep:
                    break
        except (asyncio.IncompleteReadError, ConnectionError):
            pass
        finally:
            w.close()

    async def __aenter__(self):
        self.srv = await asyncio.start_server(self.handle, "127.0.0.1", 0)
        self.port = self.srv.sockets[0].getsockname()[1]
        self.target = lg.Target(f"http://127.0.0.1:{self.port}/v1/chat/completions")
        return self

    async def __aexit__(self, *exc):
        self.srv.close()
        await self.srv.wait_closed()


async def normal_stream(w, _n, usage=7, crlf=False, pieces=False, content_delay=0.12):
    w.write(HEAD200)
    w.write(chunk(sse(delta("", role="assistant"))))  # opening chunk: role, empty content -> not t_first
    await w.drain()
    await asyncio.sleep(content_delay)
    body = b"".join(sse(delta(t)) for t in ('{"invoice_no"', ': "1"', ', "gross": null}'))
    body += sse(delta(finish="stop"))
    if usage is not None:
        body += sse({"id": "c", "choices": [], "usage": {"prompt_tokens": 9, "completion_tokens": usage}})
    body += sse(b"[DONE]")
    if crlf:
        body = body.replace(b"\n", b"\r\n")
    if pieces:  # event boundaries inside HTTP chunks, one byte at a time for the first part
        for i in range(0, 60):
            w.write(chunk(body[i:i + 1]))
            await w.drain()
        w.write(chunk(body[60:]))
    else:
        w.write(chunk(body))
    w.write(b"0\r\n\r\n")
    await w.drain()
    return True


def run(coro):
    return asyncio.run(coro)


class Client(unittest.TestCase):
    def go(self, script, timeout=5.0, requests=1):
        async def main():
            async with Server(script) as srv:
                conn = lg.Conn()
                head = lg.request_head(srv.target, "k", 2, "id1")
                out = [await lg.send_one(conn, srv.target, head, b"{}", timeout) for _ in range(requests)]
                conn.close()
                return out, srv
        return run(main())

    def test_normal_stream(self):
        t0 = lg.now_ms()
        (res,), srv = self.go(normal_stream)
        self.assertEqual(res["status"], 200)
        self.assertIsNone(res["error"])
        self.assertFalse(res["stream_broken"])
        self.assertEqual(res["completion_tokens"], 7)  # usage chunk wins over the 3 content chunks
        self.assertEqual((res["request_id"], res["x_upstream"]), (RID, "127.0.0.1:8002"))
        self.assertGreaterEqual(res["t_first"] - t0, 110)  # the empty role chunk did not set t_first
        self.assertGreaterEqual(res["t_end"], res["t_first"])
        self.assertEqual(res["finish_reason"], "stop")

    def test_keep_alive_reuses_one_connection(self):
        out, srv = self.go(normal_stream, requests=3)
        self.assertTrue(all(r["error"] is None for r in out))
        self.assertEqual((srv.connections, srv.requests), (1, 3))

    def test_crlf_events_and_split_chunks(self):
        (a,), _ = self.go(lambda w, n: normal_stream(w, n, crlf=True))
        (b,), _ = self.go(lambda w, n: normal_stream(w, n, pieces=True))
        for r in (a, b):
            self.assertIsNone(r["error"])
            self.assertEqual(r["completion_tokens"], 7)

    def test_no_usage_chunk_counts_content_chunks(self):
        (res,), _ = self.go(lambda w, n: normal_stream(w, n, usage=None))
        self.assertEqual(res["completion_tokens"], 3)
        self.assertIsNone(res["error"])

    def test_completion_tokens_below_2_is_error(self):
        (res,), _ = self.go(lambda w, n: normal_stream(w, n, usage=1))
        self.assertEqual(res["status"], 200)
        self.assertFalse(res["stream_broken"])
        self.assertTrue(res["error"].startswith("completion_tokens 1"))

    def test_stream_cut_before_done(self):
        async def cut(w, _n):
            w.write(HEAD200)
            w.write(chunk(sse(delta("", role="assistant")) + sse(delta("ab")) + sse(delta("cd"))))
            await w.drain()
            await asyncio.sleep(0.05)
            return False  # connection closed without [DONE] and without the 0 chunk

        (res,), _ = self.go(cut)
        self.assertEqual(res["status"], 200)
        self.assertTrue(res["stream_broken"])
        self.assertTrue(res["error"].startswith("stream_broken"))
        self.assertEqual(res["completion_tokens"], 2)
        self.assertIsNotNone(res["t_first"])
        self.assertTrue(lg.is_error({**lg.make_record("c3", 1, 1, 0, "x", "m", T0, T0, res)}))

    def test_timeout_mid_stream(self):
        async def stall(w, _n):
            w.write(HEAD200 + chunk(sse(delta("", role="assistant")) + sse(delta("ab"))))
            await w.drain()
            await asyncio.sleep(2)
            return False

        t0 = lg.now_ms()
        (res,), _ = self.go(stall, timeout=0.4)
        self.assertTrue(res["error"].startswith("stream_broken: timeout 0.4s"))
        self.assertTrue(res["stream_broken"])
        self.assertLess(res["t_end"] - t0, 1500)

    def test_timeout_before_headers(self):
        async def silent(w, _n):
            await asyncio.sleep(2)
            return False

        (res,), _ = self.go(silent, timeout=0.3)
        self.assertEqual(res["status"], 0)
        self.assertFalse(res["stream_broken"])
        self.assertIsNone(res["request_id"])
        self.assertTrue(res["error"].startswith("timeout 0.3s (wait)"))

    def test_http_401_with_body_keeps_connection(self):
        async def deny(w, _n):
            b = b'{"error":"Unauthorized"}'
            w.write(b"HTTP/1.1 401 Unauthorized\r\nContent-Length: " + str(len(b)).encode()
                    + b"\r\nX-Request-Id: " + RID.encode() + b"\r\nX-Upstream: \r\n\r\n" + b)
            await w.drain()
            return True

        out, srv = self.go(deny, requests=2)
        self.assertEqual([r["status"] for r in out], [401, 401])
        self.assertTrue(out[0]["error"].startswith("http 401"))
        self.assertFalse(out[0]["stream_broken"])
        self.assertIsNone(out[0]["completion_tokens"])
        self.assertEqual(srv.connections, 1)

    def test_stream_until_close_without_chunked(self):
        async def eof_body(w, _n):
            w.write(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n")
            w.write(sse(delta("", role="assistant")) + sse(delta("ab")) + sse(delta("cd"))
                    + sse({"choices": [], "usage": {"completion_tokens": 2}}) + sse(b"[DONE]"))
            await w.drain()
            return False

        (res,), _ = self.go(eof_body)
        self.assertIsNone(res["error"])
        self.assertEqual(res["completion_tokens"], 2)
        self.assertIsNone(res["request_id"])

    def test_connection_refused(self):
        s = socket.socket()
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
        s.close()
        target = lg.Target(f"http://127.0.0.1:{port}/v1/chat/completions")
        res = run(lg.send_one(lg.Conn(), target, lg.request_head(target, "k", 0, "i"), b"", 2))
        self.assertEqual((res["status"], res["request_id"], res["stream_broken"]), (0, None, False))
        self.assertIn("(connect)", res["error"])

    def test_record_fields(self):
        (res,), _ = self.go(normal_stream)
        r = lg.make_record("c2", 4, 1, 3, "abc", lg.LORA_NAME, T0, res["t_first"] - 150, res)
        for k in ("tag", "config", "n", "run", "user", "item_id", "level_start", "t_start", "t_first", "t_end",
                  "completion_tokens", "stream_broken", "status", "request_id", "x_upstream", "error", "ttft_ms",
                  "speed_tps"):
            self.assertIn(k, r)
        self.assertEqual(r["ttft_ms"], 150)
        self.assertEqual(r["ttft_ms"], lg.rec_ttft(r))
        self.assertAlmostEqual(r["speed_tps"], lg.rec_speed(r), places=3)
        self.assertFalse(lg.is_error(r))


# ───────────────────────── statistics ─────────────────────────


class Stats(unittest.TestCase):
    def test_nearest_rank_readme_example(self):
        xs = list(range(1, 21))  # 20 values -> p95 = 19th, p5 = 1st
        self.assertEqual(lg.nearest_rank(xs, 0.95), 19)
        self.assertEqual(lg.nearest_rank(xs, 0.05), 1)
        self.assertIsNone(lg.nearest_rank([], 0.95))

    def test_window_and_pass(self):
        recs = [rec(t=9_999), rec(t=70_000, ttft=99_999)]  # both outside [10 s, 70 s)
        recs += [rec(t=10_000 + i * 100, ttft=100 + i) for i in range(100)]
        st = lg.level_stats(recs, T0)
        self.assertEqual((st["requests"], st["errors"], st["ok"]), (100, 0, 100))
        self.assertEqual(st["ttft_p95_ms"], 194)
        self.assertEqual(st["speed_p5_tps"], 20.0)
        self.assertEqual(st["throughput_rps"], round(100 / 60, 4))
        self.assertEqual(st["tokens_per_s"], round(100 * 41 / 60, 3))
        self.assertTrue(st["pass"])

    def test_fail_on_ttft_speed_or_errors(self):
        base = [rec(t=10_000 + i * 10) for i in range(100)]
        slow_first = base[:94] + [rec(t=20_000 + i, ttft=3001) for i in range(6)]
        self.assertFalse(lg.level_stats(slow_first, T0)["pass"])  # p95 = 3001 > 3000
        ok_edge = base[:95] + [rec(t=20_000 + i, ttft=3001) for i in range(5)]
        self.assertTrue(lg.level_stats(ok_edge, T0)["pass"])  # p95 = 95th value = 100
        slow_tok = [rec(t=20_000 + i, gen_ms=4000) for i in range(5)] + base[:95]  # 10 tok/s in 5 % -> p5 = 10
        self.assertFalse(lg.level_stats(slow_tok, T0)["pass"])
        one_err_in_100 = base[:99] + [rec(t=30_000, status=502, ttft=None)]
        self.assertFalse(lg.level_stats(one_err_in_100, T0)["pass"])  # 1.0 % is not < 1 %
        one_err_in_101 = base + [rec(t=30_000, broken=True)]
        st = lg.level_stats(one_err_in_101, T0)
        self.assertTrue(st["pass"])
        self.assertEqual((st["errors"], st["stream_broken"]), (1, 1))

    def test_errors_by_readme_rule(self):
        self.assertTrue(lg.is_error(rec(tokens=1)))
        self.assertTrue(lg.is_error(rec(broken=True)))
        self.assertTrue(lg.is_error(rec(status=0, ttft=None)))
        self.assertFalse(lg.is_error(rec(tokens=2)))

    def test_capacity_uses_first_run(self):
        recs = []
        for n, ttft in ((1, 100), (2, 100), (4, 5000), (8, 5000)):
            ls = T0 + n * 100_000
            recs += [rec("c1", n, 1, t=10_000 + i, ttft=ttft, level_start=ls, start=ls) for i in range(20)]
        ls = T0 + 900_000
        recs += [rec("c1", 4, 2, t=10_000 + i, level_start=ls, start=ls) for i in range(20)]  # run 2 passes: ignored
        cap, rows = lg.capacity_of("c1", lg.group_runs(recs))
        self.assertEqual(cap, 2)
        self.assertEqual([(r["n"], r["run"], r["pass"]) for r in rows],
                         [(1, 1, True), (2, 1, True), (4, 1, False), (4, 2, True), (8, 1, False)])

    def test_failover_buckets(self):
        stop = T0 + 30_200
        recs = [
            rec("failover", t=1_000, gen_ms=500),  # [0,30) ok
            rec("failover", t=5_000, status=502, ttft=None),  # [0,30) error
            rec("failover", t=29_000, ttft=100, gen_ms=5_000, broken=True),  # unfinished at stop -> [30,40)
            rec("failover", t=29_500, ttft=100, gen_ms=100),  # finished before the stop -> [0,30)
            rec("failover", t=31_000, ttft=100, gen_ms=100, up="127.0.0.1:8002, 127.0.0.1:8001"),  # retried, ok
            rec("failover", t=45_000, broken=True),  # [40,90) error
            rec("failover", t=91_000),  # outside
        ]
        fc = lg.failover_counts(recs, T0, stop)
        self.assertEqual((fc["errors_0_30"], fc["errors_30_40"], fc["errors_40_90"]), (1, 1, 1))
        self.assertEqual((fc["stream_broken_0_30"], fc["stream_broken_30_40"], fc["stream_broken_40_90"]), (0, 1, 1))
        self.assertEqual((fc["requests_0_30"], fc["requests_30_40"], fc["requests_40_90"]), (3, 2, 1))
        self.assertEqual(fc["requests_outside"], 1)
        self.assertFalse(fc["pass"])
        self.assertEqual(lg.upstream_group("127.0.0.1:8002, 127.0.0.1:8001"), "gpu0")


class Summary(unittest.TestCase):
    def test_summary_file(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            lines = []
            for cfg, fail_from in (("c1", 4), ("c2", 1024), ("c3", 1024)):
                for k, n in enumerate(lg.LADDER):
                    ls = T0 + (lg.CONFIGS.index(cfg) * 20 + k) * 100_000
                    ttft = 5000 if n >= fail_from else 200
                    lines += [rec(cfg, n, 1, t=10_000 + i * 10, ttft=ttft, level_start=ls, start=ls) for i in range(30)]
                    if n >= fail_from and n >= fail_from * 2:
                        break
            f0 = T0 + 9_000_000
            lines += [rec("failover", 256, 1, t=i * 1_000, level_start=f0, start=f0) for i in range(90)]
            (d / lg.RAW_NAME).write_text("".join(json.dumps(x) + "\n" for x in lines))
            (d / lg.TIMELINE_NAME).write_text(json.dumps({
                "tag": lg.TAG, "t0_utc": lg.iso_ms(f0), "stop_utc": lg.iso_ms(f0 + 30_100),
                "restart_utc": lg.iso_ms(f0 + 95_000), "stopped_upstreams": ["127.0.0.1:8002"], "n_users": 256}))
            rc = summarize.main(["--dir", str(d), "--no-nginx-check", "--strict"])
            self.assertEqual(rc, 0)
            s = json.loads((d / lg.SUMMARY_NAME).read_text())
            self.assertEqual((s["c1"]["capacity"], s["c2"]["capacity"], s["c3"]["capacity"]), (2, 512, 512))
            self.assertEqual([r["n"] for r in s["c1"]["levels"]], [1, 2, 4, 8])
            self.assertTrue(all(s[c]["ladder_complete"] for c in lg.CONFIGS))
            lv = s["c2"]["levels"][0]
            for k in ("n", "run", "requests", "error_rate_pct", "throughput_rps", "pass", "ttft_p95_ms",
                      "speed_p5_tps", "tokens_per_s"):
                self.assertIn(k, lv)
            fo = s["failover"]
            self.assertEqual((fo["n_users"], fo["errors_40_90"], fo["stream_broken_30_40"], fo["pass"]),
                             (256, 0, 0, True))
            self.assertEqual(s["slo"]["ttft_p95_ms"], 3000)
            self.assertEqual(s["slo"]["speed_p5_tps"], 15.0)

    def test_refuses_shortened_windows_in_real_results(self):
        with self.assertRaises(SystemExit):
            summarize.main(["--dir", str(lg.DEFAULT_OUT_DIR), "--warmup", "1"])


if __name__ == "__main__":
    unittest.main()
