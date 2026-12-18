#!/usr/bin/env node
// InvoiceFlow · ai/loadgen/mock_vllm.js · B12 · streaming stand-in for ONE vLLM replica (tests of loadgen only).
//
// Not part of the web system (that is mock-ai/server.js of B05, which does not stream). This file only lets
// ai/loadgen/mock_e2e.sh drive loadgen.py / failover.py / summarize.py through the real NGINX configs of B10 without
// a GPU. It speaks the subset of the vLLM OpenAI API that loadgen uses:
//   GET  /health               200 (no key, like vLLM)
//   GET  /v1/models            both served names (Qwen/Qwen3-VL-2B-Instruct · invoiceflow-lora)
//   POST /v1/chat/completions  stream: true -> SSE: role chunk with empty content, one chunk per token,
//                              finish chunk, usage chunk (stream_options.include_usage), "data: [DONE]"
//                              stream: false -> one chat.completion JSON
// A tiny scheduler imitates continuous batching: at most MOCK_MAX_SEQS sequences run at once (the rest wait in a
// FIFO queue = longer TTFT) and each token takes MOCK_TPOT_MS x (1 + running / MOCK_SLOWDOWN_AT) ms.
//
// env: PORT (8001) · MOCK_API_KEY (when set, /v1/* needs "Authorization: Bearer <key>", like VLLM_API_KEY)
//      MOCK_MAX_SEQS (256) · MOCK_PREFILL_MS (40) · MOCK_TPOT_MS (10) · MOCK_SLOWDOWN_AT (32) · MOCK_TOKENS (all)
//      MOCK_PID_FILE (write process.pid there) · STUDENT_TAG (hw-32b-xp4xcb, in every log line)
'use strict';
const http = require('http');
const fs = require('fs');

const PORT = Number(process.env.PORT || 8001);
const KEY = process.env.MOCK_API_KEY || '';
const MAX_SEQS = Math.max(1, Number(process.env.MOCK_MAX_SEQS || 256));
const PREFILL_MS = Math.max(0, Number(process.env.MOCK_PREFILL_MS || 40));
const TPOT_MS = Math.max(0, Number(process.env.MOCK_TPOT_MS || 10));
const SLOW_AT = Math.max(1, Number(process.env.MOCK_SLOWDOWN_AT || 32));
const TAG = process.env.STUDENT_TAG || 'hw-32b-xp4xcb';
const MODELS = ['Qwen/Qwen3-VL-2B-Instruct', 'invoiceflow-lora'];
const ANSWER = '{"invoice_no": "40378170", "invoice_date": "10/15/2012", "seller": "Patel, Thompson and Montgomery", ' +
  '"client": "Jackson, Odonnell and Jackson", "net": "$ 8 250,00", "vat": "$ 575,67", "gross": "$ 8 825,67"}';
const ALL_TOKENS = ANSWER.match(/.{1,4}/gs);
const TOKENS = process.env.MOCK_TOKENS ? ALL_TOKENS.slice(0, Math.max(0, Number(process.env.MOCK_TOKENS))) : ALL_TOKENS;

function log(msg, extra) {
  process.stdout.write(JSON.stringify({ ts: new Date().toISOString(), tag: TAG, src: 'mock_vllm', port: PORT, msg, ...extra }) + '\n');
}

let running = 0;
const queue = [];
function acquire(cb) { if (running < MAX_SEQS) { running++; cb(); } else queue.push(cb); }
function release() { const next = queue.shift(); if (next) next(); else running--; }

function json(res, code, obj) {
  const b = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(b) });
  res.end(b);
}

function chat(req, res, body) {
  let p;
  try { p = JSON.parse(body); } catch (e) { return json(res, 400, { error: { message: 'bad json', code: 400 } }); }
  if (!MODELS.includes(p.model)) return json(res, 404, { error: { message: `model ${p.model} does not exist`, code: 404 } });
  const id = `chatcmpl-mock-${PORT}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const created = Math.floor(Date.now() / 1000);
  const toks = TOKENS.slice(0, Math.max(0, Number(p.max_tokens || 256)));
  const usage = { prompt_tokens: 1187, completion_tokens: toks.length, total_tokens: 1187 + toks.length };
  let finished = false;
  let timer = null;
  let holding = false;
  const done = () => { if (holding) { holding = false; release(); } finished = true; if (timer) clearTimeout(timer); };
  res.on('close', () => { if (!finished) done(); });

  acquire(() => {
    holding = true;
    if (finished || res.destroyed) { done(); return; }
    if (!p.stream) {
      timer = setTimeout(() => {
        done();
        json(res, 200, { id, object: 'chat.completion', created, model: p.model,
          choices: [{ index: 0, message: { role: 'assistant', content: toks.join('') }, finish_reason: 'stop' }], usage });
      }, PREFILL_MS + toks.length * TPOT_MS);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
    const send = (choices, extra) => res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model: p.model, choices, ...extra })}\n\n`);
    send([{ index: 0, delta: { role: 'assistant', content: '' }, logprobs: null, finish_reason: null }]);
    let i = 0;
    const step = () => {
      if (finished) return;
      if (i < toks.length) {
        send([{ index: 0, delta: { content: toks[i] }, logprobs: null, finish_reason: null }]);
        i++;
        timer = setTimeout(step, TPOT_MS * (1 + running / SLOW_AT));
        return;
      }
      send([{ index: 0, delta: {}, logprobs: null, finish_reason: toks.length >= Number(p.max_tokens || 256) ? 'length' : 'stop' }]);
      if (p.stream_options && p.stream_options.include_usage) send([], { usage });
      res.write('data: [DONE]\n\n');
      done();
      res.end();
    };
    timer = setTimeout(step, PREFILL_MS);
  });
}

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (req.method === 'GET' && url === '/health') { res.writeHead(200, { 'Content-Length': 0 }); return res.end(); }
  if (url.startsWith('/v1/') && KEY && req.headers.authorization !== `Bearer ${KEY}`) {
    return json(res, 401, { error: 'Unauthorized' });
  }
  if (req.method === 'GET' && url === '/v1/models') {
    return json(res, 200, { object: 'list', data: MODELS.map((m) => ({ id: m, object: 'model', owned_by: 'vllm' })) });
  }
  if (req.method === 'POST' && url === '/v1/chat/completions') {
    const parts = [];
    req.on('data', (c) => parts.push(c));
    req.on('end', () => chat(req, res, Buffer.concat(parts).toString('utf8')));
    return undefined;
  }
  return json(res, 404, { error: { message: 'not found', code: 404 } });
});
server.keepAliveTimeout = 75000;
server.headersTimeout = 80000;
server.requestTimeout = 0;
server.listen(PORT, '127.0.0.1', () => {
  if (process.env.MOCK_PID_FILE) fs.writeFileSync(process.env.MOCK_PID_FILE, `${process.pid}\n`);
  log('listening', { max_seqs: MAX_SEQS, prefill_ms: PREFILL_MS, tpot_ms: TPOT_MS, slowdown_at: SLOW_AT, tokens: TOKENS.length });
});
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { log('stop', { signal: s }); process.exit(0); });
