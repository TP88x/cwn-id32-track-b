'use strict';

const http = require('node:http');

const port = Number(process.env.PORT || 8001);
const delayMs = Math.max(0, Number(process.env.MOCK_DELAY_MS || 200));
const STUDENT_TAG = process.env.STUDENT_TAG || 'hw-32b-xp4xcb';
const grossLogprob = Math.log(0.905);

function formatAmount(cents) {
  const whole = Math.floor(cents / 100);
  const integer = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `$ ${integer},${String(cents % 100).padStart(2, '0')}`;
}

function parseItemName(name) {
  const match = /^n(\d+)_v(\d+)_g(\d+)_m(\d+)(?:_|\.|$)/i.exec(name);
  if (!match) return { net: 10000, vat: 700, gross: 10700, missing: 0 };
  return {
    net: Number(match[1]),
    vat: Number(match[2]),
    gross: Number(match[3]),
    missing: Number(match[4]),
  };
}

function responseFor(name) {
  const input = parseItemName(name);
  const keys = ['invoice_no', 'invoice_date', 'seller', 'client'];
  const fields = {};
  for (let i = 0; i < keys.length; i += 1) {
    fields[keys[i]] = i < input.missing ? null : 'MOCK';
  }
  fields.net = formatAmount(input.net);
  fields.vat = formatAmount(input.vat);
  fields.gross = input.gross === 0 ? null : formatAmount(input.gross);
  const content = JSON.stringify(fields);

  // Keep the serialized JSON intact while assigning all gross confidence to
  // the token carrying its value. Its logprob is exactly ln(0.905).
  const grossValue = JSON.stringify(fields.gross);
  const marker = `"gross":${grossValue}`;
  const markerStart = content.lastIndexOf(marker);
  const valueStart = markerStart + '"gross":'.length;
  const valueEnd = valueStart + grossValue.length;
  const tokens = [
    { token: content.slice(0, valueStart), logprob: 0 },
    { token: content.slice(valueStart, valueEnd), logprob: grossLogprob },
    { token: content.slice(valueEnd), logprob: 0 },
  ].filter((entry) => entry.token.length > 0);

  return {
    id: `chatcmpl-mock-${port}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'invoiceflow-lora',
    choices: [{
      index: 0,
      message: { role: 'assistant', content },
      logprobs: {
        content: tokens.map(({ token, logprob }) => ({
          token,
          logprob,
          top_logprobs: [{ token, logprob }],
        })),
      },
      finish_reason: 'stop',
    }],
    usage: { prompt_tokens: 1, completion_tokens: tokens.length, total_tokens: tokens.length + 1 },
  };
}

const server = http.createServer((req, res) => {
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found', tag: STUDENT_TAG }));
    return;
  }

  let body = '';
  req.setEncoding('utf8');
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    const name = req.headers['x-item-name'] || '';
    const attempt = Number(req.headers['x-attempt'] || 0);
    setTimeout(() => {
      if (name.toLowerCase().includes('poison') || (name.toLowerCase().includes('fail2') && attempt <= 2)) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'mock failure', tag: STUDENT_TAG } }));
        return;
      }

      try {
        JSON.parse(body);
      } catch {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'invalid JSON', tag: STUDENT_TAG } }));
        return;
      }

      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(responseFor(name)));
    }, delayMs);
  });
});

server.listen(port, '0.0.0.0');
