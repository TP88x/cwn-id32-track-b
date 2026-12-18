// B04 · unit test ของ lib/dispatcher.ts (G4 · G5 · API contract chat completions · API ทดสอบ)
// - ส่วนหลักใช้ฐานข้อมูลปลอมในหน่วยความจำ (ตีความ SQL ตามชื่อใน SQL.*) + fetch ปลอมที่ทำตัวเหมือน mock-ai หลัง NGINX
// - ส่วนท้าย "PostgreSQL จริง" รันเมื่อมี env TEST_DATABASE_URL (ฐานทดสอบที่ทิ้งได้ · ถูกสร้างตารางและ TRUNCATE)
import { readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  ATTEMPT_TIMEOUT_MS,
  DEFAULT_CONCURRENCY,
  DEFAULT_MODEL,
  IMAGE_SIZE,
  JPEG_QUALITY,
  MAX_ATTEMPTS,
  RETRY_DELAY_MS,
  SQL,
  SYSTEM_PROMPT_FALLBACK,
  USER_TEXT,
  buildChatBody,
  choosePickClass,
  drain,
  handleTestDispatcher,
  handleTestDispatcherGet,
  handleTestReset,
  headerSafe,
  loadSystemPrompt,
  pickNextTx,
  prepareImage,
  processItem,
  recoverProcessing,
  resetAll,
  resolveConcurrency,
  roundHalfEven,
  targetSize,
  testApiGuard,
  type DispatcherDeps,
  type FetchLike,
  type PickedItem,
  type Queryable,
} from "./dispatcher";

const APP_DIR = join(__dirname, "..", "..", "..");
const SYSTEM_TXT = readFileSync(join(APP_DIR, "ai", "prompt", "system.txt"), "utf8");

// ───────────────────────── ฐานข้อมูลปลอม ─────────────────────────

type FItem = {
  id: string;
  qid: number;
  urgent: boolean;
  item_label: string;
  file: Buffer;
  status: string;
  model_status: string | null;
  seq: number | null;
  attempts: number;
  upstream: string | null;
  request_id: string | null;
  raw: unknown;
  answer: unknown;
  error: string | null;
  picked_at: number | null;
  finished_at: number | null;
};
type FAttempt = {
  id: number;
  item_id: string;
  n: number;
  upstream: string | null;
  upstream_status: string | null;
  request_id: string | null;
  http_status: number;
  latency_ms: number;
  error: string | null;
};

class FakeDb implements Queryable {
  items: FItem[] = [];
  attempts: FAttempt[] = [];
  state = { paused: false, consecutive_urgent: 0, next_seq: 1 };
  executed: string[] = [];
  private qid = 0;
  private clock = 0;
  private attemptId = 0;
  private lock: Promise<void> = Promise.resolve();

  addBatch(labels: string[], urgent: boolean, file?: (l: string) => Buffer): FItem[] {
    return labels.map((l) => {
      const q = ++this.qid;
      const it: FItem = {
        id: `00000000-0000-4000-8000-${String(q).padStart(12, "0")}`,
        qid: q,
        urgent,
        item_label: l,
        file: file ? file(l) : Buffer.from(`img:${l}`),
        status: "QUEUED",
        model_status: null,
        seq: null,
        attempts: 0,
        upstream: null,
        request_id: null,
        raw: null,
        answer: null,
        error: null,
        picked_at: null,
        finished_at: null,
      };
      this.items.push(it);
      return it;
    });
  }

  byLabel(l: string): FItem {
    const it = this.items.find((x) => x.item_label === l);
    if (!it) throw new Error(`no item ${l}`);
    return it;
  }

  attemptsOf(l: string): FAttempt[] {
    const id = this.byLabel(l).id;
    return this.attempts.filter((a) => a.item_id === id);
  }

  /** ทรานแซกชัน: ทำทีละรายการ (เทียบเท่าล็อกแถว dispatcher_state) · throw → ROLLBACK */
  tx = async <T,>(fn: (c: Queryable) => Promise<T>): Promise<T> => {
    const prev = this.lock;
    let release!: () => void;
    this.lock = new Promise<void>((r) => (release = r));
    await prev;
    const snap = { items: this.items.map((x) => ({ ...x })), state: { ...this.state }, attempts: this.attempts.map((a) => ({ ...a })) };
    try {
      return await fn(this);
    } catch (e) {
      Object.assign(this, snap);
      throw e;
    } finally {
      release();
    }
  };

  async query(sql: string, p: unknown[] = []): Promise<{ rows: any[]; rowCount: number }> {
    const name = (Object.keys(SQL) as (keyof typeof SQL)[]).find((k) => SQL[k] === sql);
    if (!name) throw new Error(`FakeDb: SQL ที่ไม่รู้จัก: ${sql.slice(0, 80)}`);
    this.executed.push(name);
    const R = (rows: any[]) => ({ rows, rowCount: rows.length });
    const find = (id: unknown) => this.items.find((x) => x.id === id);
    switch (name) {
      case "lockState":
      case "getState":
        return R([{ ...this.state }]);
      case "queueFlags":
        return R([
          {
            has_u: this.items.some((x) => x.status === "QUEUED" && x.urgent),
            has_n: this.items.some((x) => x.status === "QUEUED" && !x.urgent),
          },
        ]);
      case "selectNext": {
        const c = this.items.filter((x) => x.status === "QUEUED" && x.urgent === p[0]).sort((a, b) => a.qid - b.qid);
        return R(c.length ? [{ id: c[0].id, seq: c[0].seq }] : []);
      }
      case "markProcessing": {
        const it = find(p[0]);
        if (!it) return R([]);
        it.status = "PROCESSING";
        it.picked_at = ++this.clock;
        it.seq = it.seq ?? Number(p[1]);
        return R([{ ...it }]);
      }
      case "advanceState":
        this.state.next_seq += Number(p[0]);
        this.state.consecutive_urgent = p[1] ? this.state.consecutive_urgent + 1 : 0;
        return R([]);
      case "beginAttempt": {
        const it = find(p[0]);
        if (!it || it.status !== "PROCESSING" || it.attempts >= 3) return R([]);
        it.attempts += 1;
        if (it.attempts > 3) throw new Error("CHECK attempts BETWEEN 0 AND 3");
        return R([{ attempts: it.attempts }]);
      }
      case "insertAttempt": {
        const it = find(p[0]);
        if (!it) return R([]);
        const n = Number(p[1]);
        if (n < 1 || n > 3) throw new Error("CHECK n BETWEEN 1 AND 3");
        const a: FAttempt = {
          id: ++this.attemptId,
          item_id: it.id,
          n,
          upstream: p[2] as string | null,
          upstream_status: p[3] as string | null,
          request_id: p[4] as string | null,
          http_status: Number(p[5]),
          latency_ms: Number(p[6]),
          error: p[7] as string | null,
        };
        this.attempts.push(a);
        return R([{ id: a.id }]);
      }
      case "finishOk": {
        const it = find(p[0]);
        if (!it || it.status !== "PROCESSING") return R([]);
        Object.assign(it, {
          status: p[1],
          model_status: p[1],
          upstream: p[2],
          request_id: p[3],
          raw: JSON.parse(String(p[4])),
          answer: JSON.parse(String(p[5])),
          error: null,
          finished_at: ++this.clock,
        });
        return R([]);
      }
      case "finishError": {
        const it = find(p[0]);
        if (!it || it.status !== "PROCESSING") return R([]);
        Object.assign(it, {
          status: "ERROR",
          model_status: "ERROR",
          upstream: p[1],
          request_id: p[2],
          raw: p[3] === null ? null : JSON.parse(String(p[3])),
          answer: null,
          error: p[4],
          finished_at: ++this.clock,
        });
        return R([]);
      }
      case "recoverItems": {
        const rows = [];
        for (const it of this.items.filter((x) => x.status === "PROCESSING")) {
          if (it.attempts >= 3) Object.assign(it, { status: "ERROR", model_status: "ERROR", answer: null, finished_at: ++this.clock });
          else it.status = "QUEUED";
          rows.push({ id: it.id, status: it.status });
        }
        return R(rows);
      }
      case "resetLockState":
        return R([{ "?column?": 1 }]);
      case "resetTruncate":
        this.items = [];
        this.attempts = [];
        return R([]);
      case "resetState":
        this.state = { paused: false, consecutive_urgent: 0, next_seq: 1 };
        return R([]);
      case "setPaused":
        this.state.paused = !!p[0];
        return R([{ ...this.state }]);
    }
  }
}

// ───────────────────────── fetch ปลอม (ทำตัวเหมือน mock-ai/server.js หลัง NGINX) ─────────────────────────

type Call = { url: string; method: string; headers: Record<string, string>; body: any };
const UPS = ["172.18.0.5:8001", "172.18.0.6:8002"];

function formatAmount(cents: number): string {
  const whole = Math.floor(cents / 100);
  return `$ ${String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, " ")},${String(cents % 100).padStart(2, "0")}`;
}

/** คำตอบแบบ mock-ai: ชื่อ n<net>_v<vat>_g<gross>_m<M> · logprob ของค่า gross = ln(0.905) */
function completionFor(name: string) {
  const m = /^n(\d+)_v(\d+)_g(\d+)_m(\d+)(?:_|\.|$)/i.exec(name);
  const [net, vat, gross, miss] = m ? m.slice(1).map(Number) : [10000, 700, 10700, 0];
  const f: Record<string, string | null> = {};
  ["invoice_no", "invoice_date", "seller", "client"].forEach((k, i) => (f[k] = i < miss ? null : "MOCK"));
  f.net = formatAmount(net);
  f.vat = formatAmount(vat);
  f.gross = gross === 0 ? null : formatAmount(gross);
  const content = JSON.stringify(f);
  const gv = JSON.stringify(f.gross);
  const s = content.lastIndexOf(`"gross":${gv}`) + '"gross":'.length;
  const tokens = [
    { token: content.slice(0, s), logprob: 0 },
    { token: content.slice(s, s + gv.length), logprob: Math.log(0.905) },
    { token: content.slice(s + gv.length), logprob: 0 },
  ].filter((t) => t.token.length > 0);
  return {
    id: "chatcmpl-mock",
    object: "chat.completion",
    model: "invoiceflow-lora",
    choices: [
      {
        index: 0,
        message: { role: "assistant", content },
        logprobs: { content: tokens.map((t) => ({ ...t, top_logprobs: [t] })) },
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 1, completion_tokens: tokens.length, total_tokens: tokens.length + 1 },
  };
}

function mockAi(opts: { status?: (name: string, attempt: number) => number; content?: (name: string, attempt: number) => string | null } = {}) {
  const calls: Call[] = [];
  let k = 0;
  const fetch: FetchLike = async (url, init) => {
    new Headers(init.headers); // undici โยน TypeError ถ้า header ไม่ใช่ ByteString
    const headers = { ...(init.headers as Record<string, string>) };
    const body = JSON.parse(String(init.body));
    calls.push({ url, method: String(init.method), headers, body });
    const name = headers["X-Item-Name"];
    const attempt = Number(headers["X-Attempt"]);
    const up = UPS[k++ % 2];
    const rid = (k.toString(16).padStart(4, "0") + "ab".repeat(16)).slice(0, 32);
    let st = 200;
    if (opts.status) st = opts.status(name, attempt);
    else if (name.toLowerCase().includes("poison") || (name.toLowerCase().includes("fail2") && attempt <= 2)) st = 500;
    const h = { "content-type": "application/json", "X-Upstream": up, "X-Upstream-Status": String(st), "X-Request-Id": rid };
    if (st !== 200) return new Response(JSON.stringify({ error: { message: "mock failure" } }), { status: st, headers: h });
    const resp = completionFor(name);
    const c = opts.content?.(name, attempt);
    if (c !== undefined && c !== null) resp.choices[0].message.content = c;
    return new Response(JSON.stringify(resp), { status: 200, headers: h });
  };
  return { fetch, calls };
}

const stubImage = async (file: Buffer | Uint8Array) => ({
  dataUrl: `data:image/jpeg;base64,${Buffer.from(file).toString("base64")}`,
  mime: "image/jpeg",
  width: 1,
  height: 1,
  resized: true,
});

function makeDeps(db: FakeDb, fetch: FetchLike, over: Partial<DispatcherDeps> = {}): DispatcherDeps & { sleeps: number[]; logs: any[] } {
  const sleeps: number[] = [];
  const logs: any[] = [];
  return {
    db,
    tx: db.tx,
    fetch,
    baseUrl: "http://nginx:8080/",
    apiKey: "mock-key",
    model: DEFAULT_MODEL,
    systemPrompt: SYSTEM_TXT.trim(),
    prepareImage: stubImage,
    timeoutMs: ATTEMPT_TIMEOUT_MS,
    retryDelayMs: RETRY_DELAY_MS,
    pausedPollMs: 1,
    idlePollMs: 1,
    concurrency: 4,
    sleep: async (ms: number) => {
      sleeps.push(ms);
    },
    log: (evt: string, f?: Record<string, unknown>) => logs.push({ evt, ...f }),
    ...over,
    sleeps,
    logs,
  };
}

const range = <T = string,>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i + 1));
const seqOrder = (db: FakeDb) => [...db.items].filter((x) => x.seq !== null).sort((a, b) => a.seq! - b.seq!);
const short = (l: string) => l.replace(/^n10000_v700_g10700_m0_/, "").replace(/\.jpg$/, "");
const L = (s: string) => `n10000_v700_g10700_m0_${s}.jpg`;

/** ขณะมีปกติรอ (ยังมีปกติที่ seq มากกว่า) ไม่มีด่วนติดกันเกิน 4 */
function maxUrgentRunWhileNormalWaiting(order: FItem[]): number {
  let run = 0;
  let worst = 0;
  order.forEach((it, i) => {
    if (it.urgent) {
      run++;
      if (order.slice(i + 1).some((x) => !x.urgent)) worst = Math.max(worst, run);
    } else run = 0;
  });
  return worst;
}

// ───────────────────────── G4 · ลำดับ 4:1 ─────────────────────────

describe("G4 · choosePickClass (ค่าขอบ)", () => {
  it("ด่วนติดกัน 3 → ถัดไปเป็นด่วนได้", () => expect(choosePickClass(true, true, 3)).toBe("urgent"));
  it("ด่วนติดกัน 4 และมีปกติรอ → ถัดไปต้องเป็นปกติ", () => expect(choosePickClass(true, true, 4)).toBe("normal"));
  it("ไม่มีปกติรอ → ด่วนติดกันกี่รายการก็ได้", () => {
    expect(choosePickClass(true, false, 4)).toBe("urgent");
    expect(choosePickClass(true, false, 10)).toBe("urgent");
  });
  it("ไม่มีด่วน → ปกติ · คิวว่าง → null", () => {
    expect(choosePickClass(false, true, 0)).toBe("normal");
    expect(choosePickClass(false, true, 7)).toBe("normal");
    expect(choosePickClass(false, false, 0)).toBeNull();
  });
});

describe("G4 · ตัวอย่าง V9 (DESIGN 6.2) ด้วย 4 worker", () => {
  it("หยุด → ปกติ 10 + ด่วน 5 + ด่วน 5 → เปิด → seq = ด 1–4 · ป 5 · ด 6–9 · ป 10 · ด 11–12 · ป 13…", async () => {
    const db = new FakeDb();
    const deps = makeDeps(db, mockAi().fetch);

    db.state.paused = true; // POST /api/test/dispatcher {"paused": true}
    db.addBatch(range(10, (i) => L(`n${String(i).padStart(2, "0")}`)), false);
    db.addBatch(range(5, (i) => L(`ua${i}`)), true);
    db.addBatch(range(5, (i) => L(`ub${i}`)), true);

    expect((await pickNextTx(deps)).kind).toBe("paused");
    expect(db.items.every((x) => x.seq === null && x.status === "QUEUED")).toBe(true);

    db.state.paused = false; // {"paused": false}
    expect(await drain(deps, 4)).toBe(20);

    const order = seqOrder(db);
    expect(order.map((x) => x.seq)).toEqual(range(20, (i) => i)); // 1–20 ไม่ซ้ำไม่ข้าม
    expect(order.map((x) => (x.urgent ? "ด" : "ป")).join("")).toBe("ดดดดปดดดดปดดปปปปปปปป");
    expect(order.map((x) => short(x.item_label))).toEqual([
      "ua1", "ua2", "ua3", "ua4", "n01", "ua5", "ub1", "ub2", "ub3", "n02", "ub4", "ub5",
      "n03", "n04", "n05", "n06", "n07", "n08", "n09", "n10",
    ]);
    expect(maxUrgentRunWhileNormalWaiting(order)).toBeLessThanOrEqual(4);
    // ด่วนทั้ง 10 รายการถูกหยิบก่อนปกติรายการที่ 3
    const n03 = db.byLabel(L("n03")).seq!;
    expect(n03).toBe(13);
    expect(order.filter((x) => x.urgent).every((x) => x.seq! < n03)).toBe(true);
    expect(db.items.every((x) => x.status === "OK" && x.attempts === 1)).toBe(true);
    expect(db.state.next_seq).toBe(21);
  });

  it("ไม่มีปกติรอ: ด่วน 10 ติดกันได้ · เรียงตาม qid", async () => {
    const db = new FakeDb();
    const deps = makeDeps(db, mockAi().fetch);
    db.addBatch(range(5, (i) => L(`ux${i}`)), true);
    db.addBatch(range(5, (i) => L(`uy${i}`)), true);
    await drain(deps, 4);
    expect(seqOrder(db).map((x) => short(x.item_label))).toEqual(["ux1", "ux2", "ux3", "ux4", "ux5", "uy1", "uy2", "uy3", "uy4", "uy5"]);
  });

  it("กลุ่มเดียวกันเรียงตาม qid (ลำดับที่รับ) ไม่ใช่ชื่อ", async () => {
    const db = new FakeDb();
    const deps = makeDeps(db, mockAi().fetch);
    db.addBatch([L("zz1"), L("zz2"), L("zz3")], false);
    db.addBatch([L("aa1"), L("aa2"), L("aa3")], false);
    await drain(deps, 3);
    expect(seqOrder(db).map((x) => short(x.item_label))).toEqual(["zz1", "zz2", "zz3", "aa1", "aa2", "aa3"]);
  });

  it("1 worker · ปกติ 3 + ด่วน 10 → UUUUNUUUUNUUN", async () => {
    const db = new FakeDb();
    const deps = makeDeps(db, mockAi().fetch);
    db.addBatch(range(3, (i) => L(`n${i}`)), false);
    db.addBatch(range(5, (i) => L(`u${i}`)), true);
    db.addBatch(range(5, (i) => L(`v${i}`)), true);
    await drain(deps, 1);
    const order = seqOrder(db);
    expect(order.map((x) => (x.urgent ? "U" : "N")).join("")).toBe("UUUUNUUUUNUUN");
    expect(maxUrgentRunWhileNormalWaiting(order)).toBe(4);
  });

  it("paused → ไม่หยิบ ไม่ตั้ง seq ไม่เปลี่ยนตัวนับ", async () => {
    const db = new FakeDb();
    const deps = makeDeps(db, mockAi().fetch);
    db.addBatch([L("a")], true);
    db.state.paused = true;
    expect(await drain(deps, 4)).toBe(0);
    expect(db.items[0]).toMatchObject({ status: "QUEUED", seq: null });
    expect(db.state).toEqual({ paused: true, consecutive_urgent: 0, next_seq: 1 });
    expect(db.executed).not.toContain("selectNext");
  });

  it("seq ตั้งครั้งเดียวตอนหยิบครั้งแรก: หยิบซ้ำหลังเริ่มใหม่คง seq และไม่เลื่อน next_seq", async () => {
    const db = new FakeDb();
    const deps = makeDeps(db, mockAi().fetch);
    db.addBatch([L("a"), L("b")], false);
    const r1 = await pickNextTx(deps);
    expect(r1.kind === "picked" && r1.item.seq).toBe(1);
    expect(db.state.next_seq).toBe(2);
    db.byLabel(L("a")).attempts = 1;
    expect(await recoverProcessing(deps)).toEqual({ requeued: 1, errored: 0 });
    expect(db.byLabel(L("a"))).toMatchObject({ status: "QUEUED", seq: 1, attempts: 1 });
    const r2 = await pickNextTx(deps);
    expect(r2.kind === "picked" && [r2.item.item_label, r2.item.seq, r2.item.attempts]).toEqual([L("a"), 1, 1]);
    expect(db.state.next_seq).toBe(2);
    const r3 = await pickNextTx(deps);
    expect(r3.kind === "picked" && r3.item.seq).toBe(2);
    expect(db.state.next_seq).toBe(3);
  });

  it("เริ่มใหม่ขณะ PROCESSING ที่ attempts = 3 → ERROR", async () => {
    const db = new FakeDb();
    const deps = makeDeps(db, mockAi().fetch);
    db.addBatch([L("a")], false);
    await pickNextTx(deps);
    db.items[0].attempts = 3;
    expect(await recoverProcessing(deps)).toEqual({ requeued: 0, errored: 1 });
    expect(db.items[0]).toMatchObject({ status: "ERROR", model_status: "ERROR" });
  });

  it("SQL ตาม DESIGN 6.2: ล็อก dispatcher_state · ORDER BY qid · FOR UPDATE SKIP LOCKED · COALESCE(seq", () => {
    expect(SQL.lockState).toMatch(/FROM dispatcher_state WHERE id = 1 FOR UPDATE$/);
    expect(SQL.selectNext).toMatch(/ORDER BY qid LIMIT 1 FOR UPDATE SKIP LOCKED/);
    expect(SQL.markProcessing).toMatch(/seq = COALESCE\(seq, \$2\)/);
    expect(SQL.advanceState).toMatch(/consecutive_urgent = CASE WHEN \$2::boolean THEN consecutive_urgent \+ 1 ELSE 0 END/);
    expect(SQL.beginAttempt).toMatch(/attempts < 3/);
  });
});

// ───────────────────────── API contract ─────────────────────────

describe("API contract · POST /v1/chat/completions (DESIGN.md หัวข้อ 5)", () => {
  it("url · header · body ครบ: model · temperature 0 · max_tokens 256 · logprobs · top_logprobs 1 · stream false · system + image_url + text", async () => {
    const db = new FakeDb();
    const { fetch, calls } = mockAi();
    const deps = makeDeps(db, fetch, { prepareImage });
    const png = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: { r: 200, g: 30, b: 90 } } }).png().toBuffer();
    const [it] = db.addBatch(["n10000_v700_g10700_m0.png"], false, () => png);
    await drain(deps, 1);

    expect(calls).toHaveLength(1);
    const c = calls[0];
    expect(c.url).toBe("http://nginx:8080/v1/chat/completions");
    expect(c.method).toBe("POST");
    expect(c.headers).toEqual({
      Authorization: "Bearer mock-key",
      "Content-Type": "application/json",
      "X-Item-Id": it.id,
      "X-Item-Name": "n10000_v700_g10700_m0.png",
      "X-Attempt": "1",
    });
    const b = c.body;
    expect(Object.keys(b)).toEqual(["model", "temperature", "max_tokens", "logprobs", "top_logprobs", "stream", "messages"]);
    expect(b).toMatchObject({ model: "invoiceflow-lora", temperature: 0, max_tokens: 256, logprobs: true, top_logprobs: 1, stream: false });
    expect(b.messages).toHaveLength(2);
    expect(b.messages[0]).toEqual({ role: "system", content: SYSTEM_TXT.trim() });
    expect(b.messages[1].role).toBe("user");
    expect(b.messages[1].content).toHaveLength(2);
    expect(b.messages[1].content[0].type).toBe("image_url");
    expect(b.messages[1].content[1]).toEqual({ type: "text", text: "Read this invoice and return the JSON object." });

    // ภาพ: data URL JPEG · ด้านยาว 1280 คงสัดส่วน · quality 90
    const url: string = b.messages[1].content[0].image_url.url;
    expect(url.startsWith("data:image/jpeg;base64,")).toBe(true);
    const jpg = Buffer.from(url.slice("data:image/jpeg;base64,".length), "base64");
    expect([jpg[0], jpg[1], jpg[2]]).toEqual([0xff, 0xd8, 0xff]);
    const meta = await sharp(jpg).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["jpeg", 1280, 640]);
    const expected = await sharp(png).resize(1280, 640, { fit: "fill", kernel: "lanczos3" }).jpeg({ quality: 90 }).toBuffer();
    expect(jpg.equals(expected)).toBe(true);
    const q75 = await sharp(png).resize(1280, 640, { fit: "fill", kernel: "lanczos3" }).jpeg({ quality: 75 }).toBuffer();
    expect(jpg.equals(q75)).toBe(false);

    expect(db.items[0]).toMatchObject({ status: "OK", model_status: "OK", attempts: 1 });
  });

  it("buildChatBody ตรงตัวอย่าง DESIGN 5 ทุกช่อง", () => {
    expect(buildChatBody("data:image/jpeg;base64,/9j/4AAQ", "invoiceflow-lora", "SYS")).toEqual({
      model: "invoiceflow-lora",
      temperature: 0,
      max_tokens: 256,
      logprobs: true,
      top_logprobs: 1,
      stream: false,
      messages: [
        { role: "system", content: "SYS" },
        {
          role: "user",
          content: [
            { type: "image_url", image_url: { url: "data:image/jpeg;base64,/9j/4AAQ" } },
            { type: "text", text: USER_TEXT },
          ],
        },
      ],
    });
    expect([IMAGE_SIZE, JPEG_QUALITY, DEFAULT_MODEL]).toEqual([1280, 90, "invoiceflow-lora"]);
  });

  it("system prompt = ai/prompt/system.txt ตัดช่องว่างหัวท้าย · สำเนาในโค้ดตรงกับไฟล์ทุกตัวอักษร", () => {
    expect(SYSTEM_PROMPT_FALLBACK).toBe(SYSTEM_TXT.trim());
    const saved = process.env.SYSTEM_PROMPT_FILE;
    try {
      process.env.SYSTEM_PROMPT_FILE = join(APP_DIR, "ai", "prompt", "system.txt");
      const p = loadSystemPrompt(true);
      expect(p.text).toBe(SYSTEM_TXT.trim());
      expect(p.source).toBe(process.env.SYSTEM_PROMPT_FILE);
    } finally {
      if (saved === undefined) delete process.env.SYSTEM_PROMPT_FILE;
      else process.env.SYSTEM_PROMPT_FILE = saved;
      loadSystemPrompt(true);
    }
  });

  it("ภาพแนวตั้ง 2481×3508 → 905×1280 (เท่ากับ resize_jpeg ของ Python) · ภาพเล็กไม่ขยาย", async () => {
    expect(targetSize(2481, 3508)).toEqual({ width: 905, height: 1280 });
    expect(targetSize(3508, 2481)).toEqual({ width: 1280, height: 905 });
    expect(targetSize(1280, 900)).toBeNull();
    expect(targetSize(800, 600)).toBeNull();
    expect([roundHalfEven(2.5), roundHalfEven(3.5), roundHalfEven(2.4), roundHalfEven(2.6)]).toEqual([2, 4, 2, 3]);

    const tall = await sharp({ create: { width: 2481, height: 3508, channels: 3, background: "#ffffff" } }).jpeg().toBuffer();
    const a = await prepareImage(tall);
    expect([a.resized, a.mime, a.width, a.height]).toEqual([true, "image/jpeg", 905, 1280]);

    const small = await sharp({ create: { width: 800, height: 600, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0.5 } } }).png().toBuffer();
    const s = await prepareImage(small);
    expect([s.resized, s.mime, s.width, s.height]).toEqual([true, "image/jpeg", 800, 600]);
    const sm = await sharp(Buffer.from(s.dataUrl.split(",")[1], "base64")).metadata();
    expect([sm.format, sm.channels]).toEqual(["jpeg", 3]);
  });

  it("ไฟล์ที่ถอดรหัสภาพไม่ได้ (มีแค่ magic bytes) → ส่งไฟล์เดิมตาม mime จริง ไม่ทำให้รายการล้มเหลว", async () => {
    const fakePng = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(64, 7)]);
    const p = await prepareImage(fakePng);
    expect(p.resized).toBe(false);
    expect(p.dataUrl).toBe(`data:image/png;base64,${fakePng.toString("base64")}`);

    const db = new FakeDb();
    const { fetch, calls } = mockAi();
    const deps = makeDeps(db, fetch, { prepareImage });
    db.addBatch(["n10000_v700_g10700_m1_junk.jpg"], false, () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(100)]));
    await drain(deps, 1);
    expect(calls[0].body.messages[1].content[0].image_url.url.startsWith("data:image/jpeg;base64,/9j/")).toBe(true);
    expect(db.items[0]).toMatchObject({ status: "WARN", attempts: 1 });
    expect(deps.logs.some((l) => l.evt === "image_passthrough")).toBe(true);
  });

  it("บันทึก X-Upstream · X-Upstream-Status · X-Request-Id · latency ต่อครั้งในตาราง attempts และของครั้งสุดท้ายใน items", async () => {
    const db = new FakeDb();
    const deps = makeDeps(db, mockAi().fetch);
    db.addBatch(["n10000_v700_g10700_m0_fail2.jpg"], false);
    await drain(deps, 1);
    const rows = db.attemptsOf("n10000_v700_g10700_m0_fail2.jpg");
    expect(rows.map((a) => a.upstream)).toEqual([UPS[0], UPS[1], UPS[0]]);
    expect(rows.map((a) => a.upstream_status)).toEqual(["500", "500", "200"]);
    expect(rows.map((a) => a.http_status)).toEqual([500, 500, 200]);
    expect(rows.every((a) => /^[0-9a-f]{32}$/.test(a.request_id ?? ""))).toBe(true);
    expect(new Set(rows.map((a) => a.request_id)).size).toBe(3);
    expect(rows.every((a) => Number.isInteger(a.latency_ms) && a.latency_ms >= 0)).toBe(true);
    const item = db.byLabel("n10000_v700_g10700_m0_fail2.jpg");
    expect(item.upstream).toBe(rows[2].upstream);
    expect(item.request_id).toBe(rows[2].request_id);
  });

  it("แปลงคำตอบด้วย answer.ts + สถานะด้วย rules.ts: ค่าขอบ V2–V6 · conf_pct 90 · raw = {text, logprobs, completion_tokens}", async () => {
    const db = new FakeDb();
    const deps = makeDeps(db, mockAi().fetch);
    const cases: Record<string, string> = {
      "n10000_v700_g10700_m0.jpg": "OK",
      "n10000_v700_g10701_m0.jpg": "OK",
      "n10000_v700_g10702_m0.jpg": "ALERT",
      "n934579_v65420_g999999_m0.jpg": "OK",
      "n934579_v65421_g1000000_m0.jpg": "WARN",
      "n934579_v65422_g1000001_m0.jpg": "WARN",
      "n10000_v700_g10700_m1.jpg": "WARN",
      "n10000_v700_g10700_m2.jpg": "ALERT",
      "n0_v0_g0_m0.jpg": "INVALID",
      "n1_v0_g1_m0.jpg": "OK",
      "n934579_v65421_g1000000_m2.jpg": "ALERT",
      "n10000_v700_g0_m2.jpg": "INVALID",
      "scan.jpg": "OK",
    };
    db.addBatch(Object.keys(cases), false);
    await drain(deps, 4);
    for (const [l, st] of Object.entries(cases)) {
      expect([l, db.byLabel(l).status, db.byLabel(l).model_status]).toEqual([l, st, st]);
    }
    const ok = db.byLabel("n10000_v700_g10700_m0.jpg");
    expect(ok.answer).toEqual({
      invoice_no: "MOCK",
      invoice_date: "MOCK",
      seller: "MOCK",
      client: "MOCK",
      net_c: 10000,
      vat_c: 700,
      gross_c: 10700,
      conf_pct: 90,
    });
    expect(ok.raw).toEqual({
      text: completionFor("n10000_v700_g10700_m0.jpg").choices[0].message.content,
      logprobs: [{ token: '"$ 107,00"', logprob: Math.log(0.905) }],
      completion_tokens: 3,
    });
    expect(db.byLabel("n10000_v700_g10700_m2.jpg").answer).toMatchObject({ invoice_no: null, invoice_date: null, seller: "MOCK" });
    expect(db.byLabel("n934579_v65421_g1000000_m0.jpg").answer).toMatchObject({ gross_c: 1000000 });
  });

  it("ชื่อไฟล์นอก ASCII ส่งใน header ได้ (percent-encode เฉพาะตัวนั้น) และได้ผลตั้งแต่ครั้งแรก", async () => {
    expect(headerSafe("n1_v0_g1_m0_ใบแจ้งหนี้.jpg")).toBe(`n1_v0_g1_m0_${encodeURIComponent("ใบแจ้งหนี้")}.jpg`);
    expect(headerSafe("a\ud83db.jpg")).toBe("a%EF%BF%BDb.jpg");
    expect(headerSafe("a\tb.jpg")).toBe("a%09b.jpg");
    const db = new FakeDb();
    const ai = mockAi();
    const deps = makeDeps(db, ai.fetch);
    db.addBatch(["n1_v0_g1_m0_🧾.jpg"], false);
    await drain(deps, 1);
    expect(ai.calls[0].headers["X-Item-Name"]).toBe("n1_v0_g1_m0_%F0%9F%A7%BE.jpg");
    expect(db.items[0]).toMatchObject({ status: "OK", attempts: 1 });
  });
});

// ───────────────────────── G5 · ลองซ้ำ ─────────────────────────

describe("G5 · ลองซ้ำรวมไม่เกิน 3 ครั้ง (DESIGN 6.3)", () => {
  it("ชุดเดียว 5 ไฟล์: fail2 → ได้ผลครั้งที่ 3 · poison → ERROR attempts=3 · อื่น ๆ attempts=1 · X-Attempt 1–3", async () => {
    const db = new FakeDb();
    const { fetch, calls } = mockAi();
    const deps = makeDeps(db, fetch);
    const F2 = "n10000_v700_g10700_m0_fail2.jpg";
    const PO = "n10000_v700_g10700_m0_poison.jpg";
    const others = ["n10000_v700_g10700_m0_a.jpg", "n10000_v700_g10702_m0_b.jpg", "n10000_v700_g10700_m1_c.jpg"];
    db.addBatch([F2, PO, ...others], false);
    await drain(deps, 4);

    const att = (l: string) => calls.filter((c) => c.headers["X-Item-Name"] === l).map((c) => c.headers["X-Attempt"]);
    expect(att(F2)).toEqual(["1", "2", "3"]);
    expect(db.byLabel(F2)).toMatchObject({ status: "OK", model_status: "OK", attempts: 3, error: null });
    expect((db.byLabel(F2).answer as any).gross_c).toBe(10700);
    expect(db.attemptsOf(F2).map((a) => [a.n, a.http_status])).toEqual([
      [1, 500],
      [2, 500],
      [3, 200],
    ]);

    expect(att(PO)).toEqual(["1", "2", "3"]);
    expect(db.byLabel(PO)).toMatchObject({ status: "ERROR", model_status: "ERROR", attempts: 3, answer: null });
    expect(db.attemptsOf(PO).map((a) => [a.n, a.http_status])).toEqual([
      [1, 500],
      [2, 500],
      [3, 500],
    ]);
    expect(db.byLabel(PO).error).toMatch(/HTTP 500/);

    for (const l of others) {
      expect(att(l)).toEqual(["1"]);
      expect(db.byLabel(l).attempts).toBe(1);
    }
    expect(others.map((l) => db.byLabel(l).status)).toEqual(["OK", "ALERT", "WARN"]);
    expect(calls).toHaveLength(9); // ไม่มีครั้งที่ 4
    // ไม่สำเร็จ → รอ 500 ms (fail2 2 ครั้ง + poison 2 ครั้ง · ไม่รอหลังครั้งที่ 3)
    expect(deps.sleeps).toEqual([500, 500, 500, 500]);
  });

  it("ลองซ้ำใช้ body เดียวกันทุกครั้ง (ภาพเตรียมครั้งเดียว) ต่างกันแค่ X-Attempt", async () => {
    const db = new FakeDb();
    const { fetch, calls } = mockAi();
    let prepared = 0;
    const deps = makeDeps(db, fetch, {
      prepareImage: async (f) => {
        prepared++;
        return stubImage(f);
      },
    });
    db.addBatch(["n1_v0_g1_m0_poison.jpg"], false);
    await drain(deps, 1);
    expect(prepared).toBe(1);
    expect(calls).toHaveLength(3);
    expect(new Set(calls.map((c) => JSON.stringify(c.body))).size).toBe(1);
    expect(calls.map((c) => c.headers["X-Attempt"])).toEqual(["1", "2", "3"]);
  });

  it("content ไม่ใช่ JSON ทุกครั้ง → ERROR attempts=3 · เก็บ raw.text ของครั้งสุดท้ายเป็นหลักฐาน", async () => {
    const db = new FakeDb();
    const { fetch, calls } = mockAi({ content: () => "Sure! Here is the JSON: {invoice_no: 1}" });
    const deps = makeDeps(db, fetch);
    db.addBatch(["n10000_v700_g10700_m0_bad.jpg"], false);
    await drain(deps, 1);
    expect(calls).toHaveLength(3);
    expect(db.items[0]).toMatchObject({ status: "ERROR", model_status: "ERROR", attempts: 3, answer: null });
    expect(db.attempts.map((a) => [a.http_status, a.error])).toEqual([
      [200, expect.stringMatching(/DC-4/)],
      [200, expect.stringMatching(/DC-4/)],
      [200, expect.stringMatching(/DC-4/)],
    ]);
    expect((db.items[0].raw as any).text).toBe("Sure! Here is the JSON: {invoice_no: 1}");
    expect(db.items[0].error).toMatch(/ครบ 3 ครั้ง/);
  });

  it("JSON ขาดช่อง หรือมี code fence ครั้งแรก แล้วครั้งที่ 2 ถูก → ได้ผล attempts=2", async () => {
    const db = new FakeDb();
    const good = completionFor("x").choices[0].message.content;
    const { fetch } = mockAi({ content: (_n, a) => (a === 1 ? "```json\n" + good + "\n```" : null) });
    const deps = makeDeps(db, fetch);
    db.addBatch(["n10000_v700_g10700_m0_fence.jpg"], false);
    const db2 = new FakeDb();
    const deps2 = makeDeps(
      db2,
      mockAi({ content: (_n, a) => (a === 1 ? JSON.stringify({ invoice_no: "1", invoice_date: null, seller: null, client: null, net: null, vat: null }) : null) }).fetch,
    );
    db2.addBatch(["n10000_v700_g10700_m0_nogross.jpg"], false);
    await drain(deps, 1);
    await drain(deps2, 1);
    expect(db.items[0]).toMatchObject({ status: "OK", attempts: 2 });
    expect(db2.items[0]).toMatchObject({ status: "OK", attempts: 2 });
    expect(db2.attempts[0].error).toMatch(/7 ช่อง/);
  });

  it("502 จาก NGINX · body HTTP ไม่ใช่ JSON · ไม่มี choices · เชื่อมต่อไม่ได้ (http_status 0) นับเป็นล้มเหลว", async () => {
    const seq: Array<() => Promise<Response>> = [
      async () =>
        new Response("bad gateway", { status: 502, headers: { "X-Upstream": "172.18.0.5:8001, 172.18.0.6:8002", "X-Upstream-Status": "502, 502" } }),
      async () => new Response("{not json", { status: 200 }),
      async () => new Response(JSON.stringify({ object: "chat.completion" }), { status: 200 }),
    ];
    const db = new FakeDb();
    let i = 0;
    const deps = makeDeps(db, async () => seq[i++]());
    db.addBatch(["n1_v0_g1_m0_x.jpg"], false);
    await drain(deps, 1);
    expect(db.items[0]).toMatchObject({ status: "ERROR", attempts: 3, answer: null });
    expect(db.attempts.map((a) => a.http_status)).toEqual([502, 200, 200]);
    expect(db.attempts[0]).toMatchObject({ error: "HTTP 502", upstream: "172.18.0.5:8001, 172.18.0.6:8002", upstream_status: "502, 502" });
    expect(db.attempts[1].error).toBe("คำตอบ HTTP ไม่ใช่ JSON");
    expect(db.attempts[2].error).toMatch(/DC-4/);

    const db2 = new FakeDb();
    const deps2 = makeDeps(db2, async () => {
      throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
    });
    db2.addBatch(["n1_v0_g1_m0_down.jpg"], false);
    await drain(deps2, 1);
    expect(db2.items[0]).toMatchObject({ status: "ERROR", attempts: 3, upstream: null });
    expect(db2.attempts.map((a) => [a.n, a.http_status])).toEqual([
      [1, 0],
      [2, 0],
      [3, 0],
    ]);
    expect(db2.attempts[0].error).toMatch(/เชื่อมต่อไม่ได้.*ECONNREFUSED/);
  });

  it("ไม่มีครั้งที่ 4 แม้เรียก processItem กับรายการที่ attempts = 3", async () => {
    const db = new FakeDb();
    const { fetch, calls } = mockAi();
    const deps = makeDeps(db, fetch);
    const [it] = db.addBatch([L("a")], false);
    it.status = "PROCESSING";
    it.attempts = MAX_ATTEMPTS;
    const item: PickedItem = { ...it, seq: 1 };
    expect(await processItem(item, deps)).toMatchObject({ status: "ERROR", attempts: 3 });
    expect(calls).toHaveLength(0);
    expect(db.attempts).toHaveLength(0);
  });

  it("รายการถูกลบระหว่างลองซ้ำ (reset) → เลิกทำ ไม่ throw", async () => {
    const db = new FakeDb();
    let n = 0;
    const deps = makeDeps(db, async () => {
      n++;
      db.items = [];
      db.attempts = [];
      return new Response("x", { status: 500 });
    });
    db.addBatch([L("a")], false);
    const r = await pickNextTx(deps);
    expect(r.kind).toBe("picked");
    if (r.kind === "picked") expect(await processItem(r.item, deps)).toMatchObject({ status: "GONE" });
    expect(n).toBe(1);
    expect(db.attempts).toHaveLength(0);
  });
});

describe("G5 · หมดเวลา 60 วินาที (fake timer)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("upstream ไม่ตอบ → ตัดที่ 60 วินาที นับ 1 ครั้ง · ครบ 3 ครั้ง → ERROR", async () => {
    vi.useFakeTimers();
    const db = new FakeDb();
    const starts: number[] = [];
    const aborts: number[] = [];
    const hang: FetchLike = (_u, init) =>
      new Promise<Response>((_res, rej) => {
        starts.push(Date.now());
        init.signal!.addEventListener("abort", () => {
          aborts.push(Date.now());
          rej(new DOMException("This operation was aborted", "AbortError"));
        });
      });
    const deps = makeDeps(db, hang);
    db.addBatch([L("slow")], false);
    const p = drain(deps, 1);
    await vi.advanceTimersByTimeAsync(ATTEMPT_TIMEOUT_MS * 3 + 5_000);
    await p;
    expect(aborts.map((t, i) => t - starts[i])).toEqual([60_000, 60_000, 60_000]);
    expect(db.items[0]).toMatchObject({ status: "ERROR", attempts: 3 });
    expect(db.attempts.map((a) => [a.http_status, a.error])).toEqual([
      [0, "หมดเวลา 60 วินาที"],
      [0, "หมดเวลา 60 วินาที"],
      [0, "หมดเวลา 60 วินาที"],
    ]);
  });
});

// ───────────────────────── API ทดสอบ + ค่าตั้งต้น ─────────────────────────

describe("API ทดสอบ /api/test/reset · /api/test/dispatcher (DESIGN 11.3)", () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });
  const req = (path: string, body?: unknown, key: string | null = "hw-test-key", method = "POST") =>
    new Request(`http://web:3430${path}`, {
      method,
      headers: { "content-type": "application/json", ...(key === null ? {} : { "x-test-key": key }) },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });

  it("ENABLE_TEST_API ไม่ใช่ 1 → 404 · X-Test-Key ไม่ตรงหรือไม่มี → 403", async () => {
    process.env.TEST_KEY = "hw-test-key";
    process.env.ENABLE_TEST_API = "0";
    expect(testApiGuard(req("/api/test/reset"))?.status).toBe(404);
    process.env.ENABLE_TEST_API = "1";
    expect(testApiGuard(req("/api/test/reset", undefined, "wrong"))?.status).toBe(403);
    expect(testApiGuard(req("/api/test/reset", undefined, null))?.status).toBe(403);
    expect(testApiGuard(req("/api/test/reset"))).toBeNull();
    const db = new FakeDb();
    expect((await handleTestReset(req("/api/test/reset", undefined, "nope"), { db, tx: db.tx, log: () => {} })).status).toBe(403);
  });

  it("dispatcher {paused:true} → ไม่หยิบ · {paused:false} → หยิบต่อ · body ผิด → 400 · GET คืนสถานะ", async () => {
    process.env.ENABLE_TEST_API = "1";
    process.env.TEST_KEY = "hw-test-key";
    const db = new FakeDb();
    const over = { db, tx: db.tx, log: () => {} };
    const r1 = await handleTestDispatcher(req("/api/test/dispatcher", { paused: true }), over);
    expect(r1.status).toBe(200);
    expect(await r1.json()).toMatchObject({ ok: true, paused: true });
    db.addBatch([L("a")], false);
    const deps = makeDeps(db, mockAi().fetch);
    expect(await drain(deps, 2)).toBe(0);
    expect((await handleTestDispatcher(req("/api/test/dispatcher", { paused: "no" }), over)).status).toBe(400);
    expect((await handleTestDispatcher(req("/api/test/dispatcher", "{bad"), over)).status).toBe(400);
    const g = await handleTestDispatcherGet(req("/api/test/dispatcher", undefined, "hw-test-key", "GET"), over);
    expect(await g.json()).toEqual({ paused: true, consecutive_urgent: 0, next_seq: 1 });
    await handleTestDispatcher(req("/api/test/dispatcher", { paused: false }), over);
    expect(await drain(deps, 2)).toBe(1);
    expect(db.items[0]).toMatchObject({ status: "OK", seq: 1 });
  });

  it("reset → ล้างรายการและ attempts · ทำงานต่อ · seq ถัดไป = 1 · consecutive_urgent = 0", async () => {
    process.env.ENABLE_TEST_API = "1";
    process.env.TEST_KEY = "hw-test-key";
    const db = new FakeDb();
    const deps = makeDeps(db, mockAi().fetch);
    db.addBatch(range(3, (i) => L(`u${i}`)), true);
    db.addBatch([L("n1")], false);
    await drain(deps, 1);
    db.state.paused = true;
    expect(db.state).toMatchObject({ next_seq: 5 });
    const r = await handleTestReset(req("/api/test/reset"), { db, tx: db.tx, log: () => {} });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, paused: false, consecutive_urgent: 0, next_seq: 1 });
    expect(db.items).toHaveLength(0);
    expect(db.attempts).toHaveLength(0);
    expect(db.state).toEqual({ paused: false, consecutive_urgent: 0, next_seq: 1 });
    expect(db.executed.slice(-3)).toEqual(["resetLockState", "resetTruncate", "resetState"]);
    db.addBatch([L("after")], false);
    await drain(deps, 1);
    expect(db.items[0].seq).toBe(1);
    expect(SQL.resetTruncate).toMatch(/TRUNCATE attempts, overrides, items, batches/);
  });

  it("DISPATCH_CONCURRENCY ค่าเริ่มต้น 8 · ค่าที่ใช้ไม่ได้กลับเป็น 8", () => {
    expect(DEFAULT_CONCURRENCY).toBe(8);
    expect(resolveConcurrency(undefined)).toBe(8);
    expect(resolveConcurrency("abc")).toBe(8);
    expect(resolveConcurrency(0)).toBe(8);
    expect(resolveConcurrency(16)).toBe(16);
    expect(resolveConcurrency()).toBe(Number(process.env.DISPATCH_CONCURRENCY || 8));
  });

  it("ทุกบรรทัดล็อกมี tag = hw-32b-xp4xcb", async () => {
    const { logLine } = await import("./dispatcher");
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    logLine("x", { a: 1 });
    expect(JSON.parse(String(spy.mock.calls[0][0]))).toMatchObject({ tag: "hw-32b-xp4xcb", evt: "x", a: 1 });
    spy.mockRestore();
  });
});

// ───────────────────────── PostgreSQL จริง (เมื่อมี TEST_DATABASE_URL) ─────────────────────────

const PG_URL = process.env.TEST_DATABASE_URL;

describe.skipIf(!PG_URL)("PostgreSQL จริง · SQL ทุกคำสั่งรันได้กับ 001_init.sql", () => {
  let pool: any;
  let deps: DispatcherDeps & { sleeps: number[]; logs: any[] };
  let fetchCalls: Call[];

  beforeAll(async () => {
    const { Pool } = await import("pg");
    pool = new Pool({ connectionString: PG_URL, max: 12 });
    await pool.query("DROP TABLE IF EXISTS overrides, attempts, items, batches, dispatcher_state, users CASCADE");
    await pool.query(readFileSync(join(__dirname, "..", "..", "db", "migrations", "001_init.sql"), "utf8"));
    await pool.query("INSERT INTO users (username, password_hash, role, unit) VALUES ('staff1', 'x', 'staff', 'U1')");
    const tx = async <T,>(fn: (c: Queryable) => Promise<T>): Promise<T> => {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        const r = await fn(c);
        await c.query("COMMIT");
        return r;
      } catch (e) {
        await c.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    };
    const ai = mockAi();
    fetchCalls = ai.calls;
    deps = makeDeps({} as FakeDb, ai.fetch, { db: pool, tx, prepareImage, retryDelayMs: 5 });
  });

  afterAll(async () => {
    await pool?.end();
  });

  async function addBatch(labels: string[], urgent: boolean): Promise<void> {
    const b = await pool.query("INSERT INTO batches (user_id, unit, urgent, n_items) VALUES (1, 'U1', $1, $2) RETURNING id", [urgent, labels.length]);
    for (const l of labels) {
      await pool.query(
        "INSERT INTO items (batch_id, unit, urgent, item_label, file, width, height) VALUES ($1, 'U1', $2, $3, $4, 1, 1)",
        [b.rows[0].id, urgent, l, Buffer.from(`img:${l}`)],
      );
    }
  }

  it("V9 กับ 8 worker บน PostgreSQL: seq 1–20 ตามลำดับ 4:1 · fail2/poison · reset", async () => {
    await resetAll(deps);
    await pool.query("UPDATE dispatcher_state SET paused = true");
    await addBatch(range(10, (i) => L(`n${String(i).padStart(2, "0")}`)), false);
    await addBatch(range(5, (i) => L(`ua${i}`)), true);
    await addBatch(range(5, (i) => L(`ub${i}`)), true);
    expect(await drain(deps, 8)).toBe(0);
    await pool.query("UPDATE dispatcher_state SET paused = false");
    expect(await drain(deps, 8)).toBe(20);
    const rows = (await pool.query("SELECT item_label, urgent, seq, status, attempts FROM items ORDER BY seq")).rows;
    expect(rows.map((r: any) => Number(r.seq))).toEqual(range(20, (i) => i));
    expect(rows.map((r: any) => (r.urgent ? "ด" : "ป")).join("")).toBe("ดดดดปดดดดปดดปปปปปปปป");
    expect(rows.every((r: any) => r.status === "OK" && r.attempts === 1)).toBe(true);

    await addBatch(["n10000_v700_g10700_m0_fail2.jpg", "n10000_v700_g10700_m0_poison.jpg"], false);
    await drain(deps, 8);
    const f2 = (await pool.query("SELECT status, model_status, attempts, answer, upstream, request_id FROM items WHERE item_label LIKE '%fail2%'")).rows[0];
    expect(f2).toMatchObject({ status: "OK", model_status: "OK", attempts: 3 });
    expect(f2.answer).toMatchObject({ gross_c: 10700, conf_pct: 90 });
    const po = (await pool.query("SELECT id, status, attempts, answer, error FROM items WHERE item_label LIKE '%poison%'")).rows[0];
    expect(po).toMatchObject({ status: "ERROR", attempts: 3, answer: null });
    const at = (await pool.query("SELECT n, http_status, upstream_status, latency_ms FROM attempts WHERE item_id = $1 ORDER BY n", [po.id])).rows;
    expect(at.map((a: any) => [a.n, a.http_status, a.upstream_status])).toEqual([
      [1, 500, "500"],
      [2, 500, "500"],
      [3, 500, "500"],
    ]);
    expect(fetchCalls.length).toBeGreaterThan(20);

    // เริ่มใหม่ระหว่าง PROCESSING
    await addBatch([L("r1"), L("r2")], false);
    await pickNextTx(deps);
    await pickNextTx(deps);
    await pool.query("UPDATE items SET attempts = 3 WHERE item_label = $1", [L("r2")]);
    expect(await recoverProcessing(deps)).toEqual({ requeued: 1, errored: 1 });

    await resetAll(deps);
    expect((await pool.query("SELECT count(*)::int AS n FROM items")).rows[0].n).toBe(0);
    expect((await pool.query("SELECT count(*)::int AS n FROM attempts")).rows[0].n).toBe(0);
    expect((await pool.query("SELECT paused, consecutive_urgent, next_seq FROM dispatcher_state")).rows[0]).toEqual({
      paused: false,
      consecutive_urgent: 0,
      next_seq: "1",
    });
    expect((await pool.query("SELECT count(*)::int AS n FROM users")).rows[0].n).toBe(1);
  });

  it("reset ระหว่างที่ 8 worker กำลังส่ง → ไม่ deadlock ไม่ throw · รายการที่ค้างเลิกทำ (GONE) · seq เริ่ม 1 ใหม่", async () => {
    await resetAll(deps);
    const slow = mockAi();
    const slowFetch: FetchLike = async (u, i) => {
      await new Promise((r) => setTimeout(r, 15));
      return slow.fetch(u, i);
    };
    const d2 = { ...deps, fetch: slowFetch, logs: [] as any[], log: (evt: string, f?: Record<string, unknown>) => d2.logs.push({ evt, ...f }) };
    await addBatch(range(30, (i) => L(`s${i}_fail2`)), false);
    const run = drain(d2, 8);
    await new Promise((r) => setTimeout(r, 40));
    await resetAll(d2);
    await expect(run).resolves.toBeTypeOf("number");
    expect(d2.logs.some((l) => l.evt === "item_gone")).toBe(true);
    expect((await pool.query("SELECT count(*)::int AS n FROM items")).rows[0].n).toBe(0);
    expect((await pool.query("SELECT count(*)::int AS n FROM attempts")).rows[0].n).toBe(0);
    await addBatch([L("fresh")], false);
    await drain(deps, 2);
    expect((await pool.query("SELECT seq, status FROM items")).rows[0]).toEqual({ seq: "1", status: "OK" });
  });
});
