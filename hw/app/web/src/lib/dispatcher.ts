// B04 · Outbox + Dispatcher (G4 · G5) + API ทดสอบ · InvoiceFlow แทร็ก B
// เริ่มจาก dispatcher.ts ของแทร็ก A แล้วเปลี่ยน API contract เป็น OpenAI-compatible
// DESIGN.md หัวข้อ 5 (POST /v1/chat/completions) · 5.2 (แปลงคำตอบ → answer.ts) · 6.2 (หยิบ G4) · 6.3 (ลองซ้ำ G5) · 11.3 (API ทดสอบ)
//
// - worker DISPATCH_CONCURRENCY ตัว (ค่าเริ่มต้น 8) ใน process ของ web (src/instrumentation.ts → startDispatcher())
// - หยิบ 1 รายการต่อ 1 ทรานแซกชัน: ล็อกแถว dispatcher_state (FOR UPDATE) → เลือกกลุ่มตาม 4:1
//   → SELECT … ORDER BY qid FOR UPDATE SKIP LOCKED → PROCESSING + seq (ตั้งครั้งเดียวตอนหยิบครั้งแรก)
// - worker ที่หยิบเป็นผู้ลองซ้ำเอง ไม่เกิน 3 ครั้ง (X-Attempt 1–3) · ระหว่างครั้งรอ 500 ms · 60 วินาทีต่อครั้ง
// - ภาพ: ย่อด้านยาว 1,280 px คงสัดส่วน (ไม่ขยาย) → JPEG quality 90 → data URL (เหมือน ai/train/common.py resize_jpeg)
// - system prompt = ai/prompt/system.txt ตัดช่องว่างหัวท้าย (เหมือน common.load_system_prompt) · ไม่พบไฟล์ใช้สำเนาในไฟล์นี้
// - บันทึก attempts 1 แถวต่อ 1 คำขอ HTTP (upstream = X-Upstream · upstream_status = X-Upstream-Status · request_id = X-Request-Id)
// - แปลงคำตอบด้วย answer.ts (convertCompletion) แล้วคิดสถานะด้วย rules.ts (computeStatus · R1–R4 + G7)
//
// ใช้ import แบบ relative เท่านั้น (vitest ไม่มี alias @/) · ไม่เรียก bugMode() ในไฟล์นี้ (BUGS-SECRET: Dispatcher ไม่เปลี่ยน)
import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { config } from "./config";
import { convertCompletion, type Answer, type Raw } from "./answer";
import { computeStatus, type Status } from "./rules";

// ───────────────────────── ค่าคงที่ ─────────────────────────

export const MAX_ATTEMPTS = 3; // G5: ส่งรวมไม่เกิน 3 ครั้ง
export const ATTEMPT_TIMEOUT_MS = 60_000; // G5: เกิน 60 วินาที = ล้มเหลว 1 ครั้ง
export const RETRY_DELAY_MS = 500; // DESIGN 6.3: ไม่สำเร็จ → รอ 500 ms แล้วลองครั้งถัดไป
export const PAUSED_POLL_MS = 250; // paused → COMMIT แล้วรอ 250 ms
export const IDLE_POLL_MS = 250; // คิวว่าง → รอแล้วลองใหม่
export const MAX_URGENT_STREAK = 4; // G4: เมื่อมีปกติรอ ด่วนติดกันได้ไม่เกิน 4
export const DEFAULT_CONCURRENCY = 8; // DISPATCH_CONCURRENCY ค่าเริ่มต้น

/** DESIGN 5: model = invoiceflow-lora (โมเดลที่เทรน) · Baseline ตั้ง AI_MODEL=Qwen/Qwen3-VL-2B-Instruct */
export const DEFAULT_MODEL = "invoiceflow-lora";
export const IMAGE_SIZE = 1280; // ด้านยาว (px) · ใช้ค่าเดียวกันตอนเทรน วัดผล และ Serving
export const JPEG_QUALITY = 90;
export const TEMPERATURE = 0;
export const MAX_TOKENS = 256;
export const USER_TEXT = "Read this invoice and return the JSON object.";

/**
 * สำเนาของ ai/prompt/system.txt (B08 · ตัดช่องว่างหัวท้าย) ใช้เมื่อหาไฟล์ไม่พบ
 * (container ของ web build จาก web/ จึงไม่มีโฟลเดอร์ ai/) · dispatcher.test.ts ตรวจว่าตรงกับไฟล์ทุกตัวอักษร
 */
export const SYSTEM_PROMPT_FALLBACK = [
  "You read invoice images. Return exactly one JSON object and nothing else: no markdown, no code fences, no explanation.",
  "The object must have exactly these 7 keys in this order:",
  "invoice_no, invoice_date, seller, client, net, vat, gross.",
  "Copy each value exactly as printed on the invoice, as a JSON string.",
  'net, vat and gross are the summary totals (total net worth, total VAT, total gross worth). Copy them exactly as printed, including the $ sign, spaces and decimal comma, for example "$ 8 825,67". Do not calculate, convert or reformat any amount.',
  "Use null (without quotes) for any value you cannot read.",
].join("\n");

// ───────────────────────── ชนิดข้อมูล ─────────────────────────

export interface Queryable {
  query(text: string, params?: unknown[]): Promise<{ rows: any[]; rowCount?: number | null }>;
}
export type TxRunner = <T>(fn: (c: Queryable) => Promise<T>) => Promise<T>;
export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface PreparedImage {
  /** data:image/jpeg;base64,… */
  dataUrl: string;
  mime: string;
  width: number | null;
  height: number | null;
  /** true = ย่อ/เข้ารหัสใหม่สำเร็จ · false = ถอดรหัสภาพไม่ได้ ส่งไฟล์เดิม */
  resized: boolean;
  error?: string;
}

export interface DispatcherDeps {
  /** คำสั่งเดี่ยว (auto-commit) */
  db: Queryable;
  /** ทรานแซกชันเดียว: COMMIT เมื่อสำเร็จ ROLLBACK เมื่อ throw */
  tx: TxRunner;
  fetch: FetchLike;
  baseUrl: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  prepareImage: (file: Buffer | Uint8Array) => Promise<PreparedImage>;
  timeoutMs: number;
  retryDelayMs: number;
  pausedPollMs: number;
  idlePollMs: number;
  concurrency: number;
  sleep: (ms: number) => Promise<void>;
  log: (evt: string, fields?: Record<string, unknown>) => void;
}

export type PickClass = "urgent" | "normal";

export interface PickedItem {
  id: string;
  item_label: string;
  file: Buffer | Uint8Array;
  urgent: boolean;
  seq: number;
  attempts: number;
}

export type PickResult =
  | { kind: "paused" }
  | { kind: "empty" }
  | { kind: "picked"; item: PickedItem; cls: PickClass };

export interface AttemptOutcome {
  ok: boolean;
  /** 0 เมื่อเชื่อมต่อไม่ได้หรือหมดเวลาก่อนได้ header */
  httpStatus: number;
  upstream: string | null;
  upstreamStatus: string | null;
  requestId: string | null;
  error: string | null;
  raw: Raw | null;
  answer: Answer | null;
  latencyMs: number;
}

export type FinalStatus = Status | "ERROR";

export interface ProcessResult {
  status: FinalStatus | "GONE";
  attempts: number;
  answer: Answer | null;
}

// ───────────────────────── SQL (ชื่อคงที่ ใช้ทั้งโค้ดจริงและ fake ใน unit test) ─────────────────────────

export const SQL = {
  /** ล็อกแถว dispatcher_state → การหยิบเรียงกันทีละครั้ง seq จึงไม่ซ้ำไม่ข้าม */
  lockState: `SELECT paused, consecutive_urgent, next_seq FROM dispatcher_state WHERE id = 1 FOR UPDATE`,
  queueFlags: `SELECT EXISTS (SELECT 1 FROM items WHERE status = 'QUEUED' AND urgent)     AS has_u,
       EXISTS (SELECT 1 FROM items WHERE status = 'QUEUED' AND NOT urgent) AS has_n`,
  /** กลุ่มเดียวกันเรียงตาม qid (ลำดับที่รับ) */
  selectNext: `SELECT id, seq FROM items WHERE status = 'QUEUED' AND urgent = $1
 ORDER BY qid LIMIT 1 FOR UPDATE SKIP LOCKED`,
  /** seq ตั้งครั้งเดียวตอนหยิบครั้งแรก (COALESCE) */
  markProcessing: `UPDATE items SET status = 'PROCESSING', seq = COALESCE(seq, $2), picked_at = now()
 WHERE id = $1
 RETURNING id, item_label, file, urgent, seq, attempts`,
  advanceState: `UPDATE dispatcher_state
   SET next_seq = next_seq + $1,
       consecutive_urgent = CASE WHEN $2::boolean THEN consecutive_urgent + 1 ELSE 0 END
 WHERE id = 1`,
  /** items.attempts = n ก่อนส่ง (CHECK 0–3 · กันครั้งที่ 4 ด้วย attempts < 3) */
  beginAttempt: `UPDATE items SET attempts = attempts + 1
 WHERE id = $1 AND status = 'PROCESSING' AND attempts < ${MAX_ATTEMPTS}
 RETURNING attempts`,
  /** 1 แถวต่อ 1 คำขอ HTTP · at = เวลาที่ได้ผล (หน้า /telemetry ใช้) · รายการถูกลบ (reset) → ไม่ได้แถว */
  insertAttempt: `INSERT INTO attempts (item_id, n, upstream, upstream_status, request_id, http_status, latency_ms, error)
SELECT id, $2, $3, $4, $5, $6, $7, $8 FROM items WHERE id = $1
RETURNING id`,
  finishOk: `UPDATE items SET status = $2, model_status = $2, upstream = $3, request_id = $4,
       raw = $5::jsonb, answer = $6::jsonb, error = NULL, finished_at = now()
 WHERE id = $1 AND status = 'PROCESSING'`,
  finishError: `UPDATE items SET status = 'ERROR', model_status = 'ERROR', upstream = $2, request_id = $3,
       raw = $4::jsonb, answer = NULL, error = $5, finished_at = now()
 WHERE id = $1 AND status = 'PROCESSING'`,
  /** web เริ่มใหม่: PROCESSING ที่ attempts < 3 → QUEUED (คง seq และ attempts) · ครบ 3 → ERROR */
  recoverItems: `UPDATE items SET
       status       = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN 'ERROR' ELSE 'QUEUED' END,
       model_status = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN 'ERROR' ELSE model_status END,
       answer       = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN NULL ELSE answer END,
       error        = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN COALESCE(error, 'web เริ่มใหม่ระหว่างครั้งที่ 3') ELSE error END,
       finished_at  = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN now() ELSE finished_at END
 WHERE status = 'PROCESSING'
 RETURNING id, status`,
  /** reset ล็อกตามลำดับเดียวกับ worker (dispatcher_state → items → attempts) กัน deadlock */
  resetLockState: `SELECT 1 FROM dispatcher_state WHERE id = 1 FOR UPDATE`,
  resetTruncate: `TRUNCATE attempts, overrides, items, batches RESTART IDENTITY`,
  resetState: `UPDATE dispatcher_state SET paused = false, consecutive_urgent = 0, next_seq = 1 WHERE id = 1`,
  setPaused: `UPDATE dispatcher_state SET paused = $1 WHERE id = 1 RETURNING paused, consecutive_urgent, next_seq`,
  getState: `SELECT paused, consecutive_urgent, next_seq FROM dispatcher_state WHERE id = 1`,
} as const;

// ───────────────────────── G4 · เลือกกลุ่ม ─────────────────────────

/**
 * กลุ่มที่หยิบ = ด่วน เมื่อ has_u และ (consecutive_urgent < 4 หรือ ไม่ has_n) · = ปกติ เมื่อ has_n · ไม่มีทั้งคู่ → null
 * ด่วนติดกัน 3 → ด่วนต่อได้ · ด่วนติดกัน 4 และมีปกติรอ → ปกติ · ไม่มีปกติรอ → ด่วนต่อได้ไม่จำกัด
 */
export function choosePickClass(hasUrgent: boolean, hasNormal: boolean, consecutiveUrgent: number): PickClass | null {
  if (hasUrgent && (consecutiveUrgent < MAX_URGENT_STREAK || !hasNormal)) return "urgent";
  if (hasNormal) return "normal";
  return null;
}

/** หยิบ 1 รายการ (ต้องเรียกภายในทรานแซกชันเดียว · ดู pickNextTx) */
export async function pickNext(c: Queryable): Promise<PickResult> {
  const st = (await c.query(SQL.lockState)).rows[0];
  if (!st) return { kind: "empty" };
  if (st.paused) return { kind: "paused" };

  const flags = (await c.query(SQL.queueFlags)).rows[0] ?? {};
  const cls = choosePickClass(!!flags.has_u, !!flags.has_n, Number(st.consecutive_urgent));
  if (!cls) return { kind: "empty" };
  const pickUrgent = cls === "urgent";

  const row = (await c.query(SQL.selectNext, [pickUrgent])).rows[0];
  if (!row) return { kind: "empty" }; // ถูกทรานแซกชันอื่นล็อกอยู่ (SKIP LOCKED) → รอบหน้า

  const firstPick = row.seq === null || row.seq === undefined;
  const upd = (await c.query(SQL.markProcessing, [row.id, Number(st.next_seq)])).rows[0];
  if (!upd) return { kind: "empty" };
  await c.query(SQL.advanceState, [firstPick ? 1 : 0, pickUrgent]);

  return {
    kind: "picked",
    cls,
    item: {
      id: String(upd.id),
      item_label: String(upd.item_label),
      file: upd.file,
      urgent: !!upd.urgent,
      seq: Number(upd.seq),
      attempts: Number(upd.attempts),
    },
  };
}

export function pickNextTx(deps: Pick<DispatcherDeps, "tx">): Promise<PickResult> {
  return deps.tx((c) => pickNext(c));
}

// ───────────────────────── system prompt ─────────────────────────

let promptCache: { text: string; source: string } | null = null;

/** ที่ที่หา ai/prompt/system.txt ตามลำดับ (SYSTEM_PROMPT_FILE ก่อน) */
export function systemPromptCandidates(cwd = process.cwd()): string[] {
  const out: string[] = [];
  if (process.env.SYSTEM_PROMPT_FILE) out.push(resolve(process.env.SYSTEM_PROMPT_FILE));
  out.push(resolve(cwd, "../ai/prompt/system.txt"), resolve(cwd, "ai/prompt/system.txt"), "/app/ai/prompt/system.txt");
  return out;
}

/** อ่าน system prompt ครั้งเดียวต่อ process · ตัดช่องว่างหัวท้าย (เหมือน Python .strip()) · ไม่พบไฟล์ → สำเนาในไฟล์นี้ */
export function loadSystemPrompt(refresh = false): { text: string; source: string } {
  if (promptCache && !refresh) return promptCache;
  for (const p of systemPromptCandidates()) {
    try {
      const text = readFileSync(p, "utf8").trim();
      if (text) return (promptCache = { text, source: p });
    } catch {
      // ไม่มีไฟล์ที่ตำแหน่งนี้ → ลองตำแหน่งถัดไป
    }
  }
  return (promptCache = { text: SYSTEM_PROMPT_FALLBACK, source: "embedded" });
}

// ───────────────────────── ภาพ: ย่อด้านยาว 1280 → JPEG q90 ─────────────────────────

/** Python round(): ปัดครึ่งไปหาเลขคู่ (ให้ขนาดตรงกับ ai/train/common.py resize_jpeg) */
export function roundHalfEven(x: number): number {
  const f = Math.floor(x);
  const d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

/** ขนาดหลังย่อ: ด้านยาว = size คงสัดส่วน · ไม่ขยายภาพเล็ก · null = ไม่ต้องย่อ */
export function targetSize(w: number, h: number, size = IMAGE_SIZE): { width: number; height: number } | null {
  if (!(w > 0 && h > 0) || Math.max(w, h) <= size) return null;
  const scale = size / Math.max(w, h);
  return w >= h
    ? { width: size, height: Math.max(1, roundHalfEven(h * scale)) }
    : { width: Math.max(1, roundHalfEven(w * scale)), height: size };
}

export function sniffMime(buf: Uint8Array): string {
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  return "image/jpeg";
}

type SharpFactory = (typeof import("sharp"))["default"];
let sharpLoad: Promise<SharpFactory | null> | null = null;

/** sharp เป็น optionalDependency ของ next (อยู่ใน package-lock แล้ว) · โหลดไม่ได้ → null */
function loadSharp(): Promise<SharpFactory | null> {
  if (!sharpLoad) {
    sharpLoad = import("sharp")
      .then((m) => ((m as unknown as { default?: SharpFactory }).default ?? (m as unknown as SharpFactory)))
      .catch((e) => {
        logLine("sharp_unavailable", { error: errText(e) });
        return null;
      });
  }
  return sharpLoad;
}

/**
 * DESIGN 5: ย่อให้ด้านยาว 1,280 px คงสัดส่วน (ไม่ขยาย) → RGB → JPEG quality 90 → data URL
 * ทำตาม resize_jpeg ของ Python: หมุนตาม EXIF ก่อน · Lanczos · ปัดขนาดแบบ round()
 * ถอดรหัสภาพไม่ได้ (เช่นไฟล์ทดสอบที่มีแค่ magic bytes) → ส่งไฟล์เดิม ไม่นับเป็นความล้มเหลวของ Dispatcher
 */
export async function prepareImage(file: Buffer | Uint8Array): Promise<PreparedImage> {
  const buf = Buffer.isBuffer(file) ? file : Buffer.from(file);
  const fallback = (error: string): PreparedImage => {
    const mime = sniffMime(buf);
    return { dataUrl: `data:${mime};base64,${buf.toString("base64")}`, mime, width: null, height: null, resized: false, error };
  };
  const sharp = await loadSharp();
  if (!sharp) return fallback("sharp โหลดไม่ได้");
  try {
    const meta = await sharp(buf).metadata();
    let w = Number(meta.width ?? 0);
    let h = Number(meta.height ?? 0);
    if ((meta.orientation ?? 1) >= 5) [w, h] = [h, w]; // EXIF หมุน 90°/270° → กว้างและสูงสลับกัน
    const size = targetSize(w, h);
    let img = sharp(buf).rotate();
    if (size) img = img.resize(size.width, size.height, { fit: "fill", kernel: "lanczos3" });
    const { data, info } = await img
      .removeAlpha()
      .toColourspace("srgb")
      .jpeg({ quality: JPEG_QUALITY })
      .toBuffer({ resolveWithObject: true });
    return {
      dataUrl: `data:image/jpeg;base64,${data.toString("base64")}`,
      mime: "image/jpeg",
      width: info.width,
      height: info.height,
      resized: true,
    };
  } catch (e) {
    return fallback(errText(e));
  }
}

// ───────────────────────── API contract (DESIGN.md หัวข้อ 5) ─────────────────────────

/** U+FFFD (replacement character) ในรูป UTF-8 percent-encode · ใช้แทน surrogate ที่ไม่มีคู่ */
const REPLACEMENT_PCT = "%EF%BF%BD";

/**
 * header ต้องเป็น ByteString ที่พิมพ์ได้ · ชื่อไฟล์ที่มีอักขระนอก ASCII ถูก percent-encode (UTF-8) เฉพาะตัวนั้น
 * วนทีละ code point · surrogate ไม่มีคู่ → %EF%BF%BD · ผลมีเฉพาะ 0x20–0x7e เสมอ
 */
export function headerSafe(v: string): string {
  let out = "";
  for (const ch of v) {
    const cp = ch.codePointAt(0)!;
    if (cp >= 0x20 && cp <= 0x7e) out += ch;
    else if (cp >= 0xd800 && cp <= 0xdfff) out += REPLACEMENT_PCT;
    else out += encodeURIComponent(ch);
  }
  return out;
}

/** body ของ POST /v1/chat/completions ตาม DESIGN 5 (ลำดับ key ตามตัวอย่าง) */
export function buildChatBody(dataUrl: string, model: string, systemPrompt: string) {
  return {
    model,
    temperature: TEMPERATURE,
    max_tokens: MAX_TOKENS,
    logprobs: true,
    top_logprobs: 1,
    stream: false,
    messages: [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: [
          { type: "image_url", image_url: { url: dataUrl } },
          { type: "text", text: USER_TEXT },
        ],
      },
    ],
  };
}

export function chatUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/v1/chat/completions`;
}

function isAbort(e: unknown): boolean {
  return !!e && typeof e === "object" && (e as { name?: string }).name === "AbortError";
}

function errText(e: unknown): string {
  if (e && typeof e === "object") {
    const any = e as { message?: string; cause?: { code?: string; message?: string } };
    const cause = any.cause?.code ?? any.cause?.message;
    return cause ? `${any.message ?? "error"} (${cause})` : String(any.message ?? e);
  }
  return String(e);
}

/**
 * ส่ง 1 คำขอ (= 1 ครั้งของ G5) ไป POST {AI_BASE_URL}/v1/chat/completions
 * สำเร็จ = HTTP 200 และ choices[0].message.content แปลงเป็น JSON ที่มีครบ 7 ช่อง
 * ล้มเหลว = HTTP ไม่ใช่ 200 · เกิน 60 วินาที (AbortController ครอบทั้งการอ่าน body) · เชื่อมต่อไม่ได้ (http_status 0) · JSON แปลงไม่ได้
 */
export async function callModel(
  item: Pick<PickedItem, "id" | "item_label">,
  attempt: number,
  body: string,
  deps: Pick<DispatcherDeps, "fetch" | "baseUrl" | "apiKey" | "timeoutMs">,
): Promise<AttemptOutcome> {
  const ac = new AbortController();
  const t0 = Date.now();
  const timer = setTimeout(() => ac.abort(), deps.timeoutMs);
  let httpStatus = 0;
  let upstream: string | null = null;
  let upstreamStatus: string | null = null;
  let requestId: string | null = null;
  const done = (o: Partial<AttemptOutcome>): AttemptOutcome => ({
    ok: false,
    httpStatus,
    upstream,
    upstreamStatus,
    requestId,
    error: null,
    raw: null,
    answer: null,
    latencyMs: Math.max(0, Date.now() - t0),
    ...o,
  });
  try {
    const res = await deps.fetch(chatUrl(deps.baseUrl), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${deps.apiKey}`,
        "Content-Type": "application/json",
        "X-Item-Id": item.id,
        "X-Item-Name": headerSafe(item.item_label),
        "X-Attempt": String(attempt),
      },
      body,
      signal: ac.signal,
    });
    httpStatus = res.status;
    upstream = res.headers.get("x-upstream") || null;
    upstreamStatus = res.headers.get("x-upstream-status") || null;
    requestId = res.headers.get("x-request-id") || null;
    const text = await res.text(); // ยังอยู่ใต้ตัวจับเวลา 60 วินาที
    if (res.status !== 200) return done({ error: `HTTP ${res.status}` });
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return done({ error: "คำตอบ HTTP ไม่ใช่ JSON" });
    }
    const conv = convertCompletion(json);
    if (!conv.ok) return done({ error: conv.error, raw: conv.raw });
    return done({ ok: true, raw: conv.raw, answer: conv.answer });
  } catch (e) {
    if (ac.signal.aborted || isAbort(e)) {
      return done({ error: `หมดเวลา ${Math.round(deps.timeoutMs / 1000)} วินาที` });
    }
    return done({ error: `เชื่อมต่อไม่ได้: ${errText(e)}` });
  } finally {
    clearTimeout(timer);
  }
}

// ───────────────────────── G5 · ลองซ้ำในการหยิบครั้งเดียวกัน ─────────────────────────

/**
 * ประมวลผล 1 รายการที่หยิบแล้ว (สถานะ PROCESSING)
 * ทุกครั้ง: items.attempts = n → ส่ง X-Attempt n → บันทึก 1 แถวใน attempts
 * สำเร็จ → answer + สถานะจาก rules.ts (status = model_status) · ครบ 3 ครั้งไม่สำเร็จ → ERROR (ไม่มีครั้งที่ 4)
 */
export async function processItem(
  item: PickedItem,
  deps: Pick<
    DispatcherDeps,
    | "db"
    | "fetch"
    | "baseUrl"
    | "apiKey"
    | "model"
    | "systemPrompt"
    | "prepareImage"
    | "timeoutMs"
    | "retryDelayMs"
    | "sleep"
    | "log"
  >,
): Promise<ProcessResult> {
  let n = item.attempts;
  let last: AttemptOutcome | null = null;

  if (n >= MAX_ATTEMPTS) {
    await deps.db.query(SQL.finishError, [item.id, null, null, null, `ประมวลผลไม่สำเร็จครบ ${MAX_ATTEMPTS} ครั้ง`]);
    return { status: "ERROR", attempts: n, answer: null };
  }

  // ภาพเตรียมครั้งเดียวต่อรายการ ใช้ซ้ำทุกครั้งที่ลอง
  const img = await deps.prepareImage(item.file);
  if (!img.resized) deps.log("image_passthrough", { item_id: item.id, item: item.item_label, reason: img.error });
  const body = JSON.stringify(buildChatBody(img.dataUrl, deps.model, deps.systemPrompt));

  while (n < MAX_ATTEMPTS) {
    const begun = (await deps.db.query(SQL.beginAttempt, [item.id])).rows[0];
    if (!begun) {
      // รายการหายไป (reset) หรือไม่ได้อยู่ใน PROCESSING แล้ว → เลิกทำ
      deps.log("item_gone", { item_id: item.id, item: item.item_label });
      return { status: "GONE", attempts: n, answer: null };
    }
    n = Number(begun.attempts);
    const out = await callModel(item, n, body, deps);
    last = out;
    const ins = await deps.db.query(SQL.insertAttempt, [
      item.id,
      n,
      out.upstream,
      out.upstreamStatus,
      out.requestId,
      out.httpStatus,
      out.latencyMs,
      out.error,
    ]);
    deps.log("attempt", {
      item_id: item.id,
      item: item.item_label,
      seq: item.seq,
      n,
      ok: out.ok,
      http_status: out.httpStatus,
      upstream: out.upstream,
      upstream_status: out.upstreamStatus,
      request_id: out.requestId,
      ms: out.latencyMs,
      error: out.error,
    });
    if (!ins.rows[0]) {
      deps.log("item_gone", { item_id: item.id, item: item.item_label });
      return { status: "GONE", attempts: n, answer: null };
    }

    if (out.ok && out.answer) {
      const status = computeStatus(out.answer);
      await deps.db.query(SQL.finishOk, [
        item.id,
        status,
        out.upstream,
        out.requestId,
        JSON.stringify(out.raw),
        JSON.stringify(out.answer),
      ]);
      deps.log("done", { item_id: item.id, item: item.item_label, seq: item.seq, status, attempts: n, conf_pct: out.answer.conf_pct });
      return { status, attempts: n, answer: out.answer };
    }
    if (n < MAX_ATTEMPTS) await deps.sleep(deps.retryDelayMs);
  }

  const reason = `ไม่สำเร็จครบ ${MAX_ATTEMPTS} ครั้ง · ครั้งสุดท้าย: ${last?.error ?? "ไม่ทราบสาเหตุ"}`;
  await deps.db.query(SQL.finishError, [
    item.id,
    last?.upstream ?? null,
    last?.requestId ?? null,
    last?.raw ? JSON.stringify(last.raw) : null,
    reason,
  ]);
  deps.log("done", { item_id: item.id, item: item.item_label, seq: item.seq, status: "ERROR", attempts: n, error: reason });
  return { status: "ERROR", attempts: n, answer: null };
}

// ───────────────────────── worker ─────────────────────────

/** 1 รอบของ worker: หยิบ → ประมวลผล · คืนชนิดผลการหยิบ */
export async function runOnce(deps: DispatcherDeps): Promise<PickResult["kind"]> {
  const r = await pickNextTx(deps);
  if (r.kind === "picked") await processItem(r.item, deps);
  return r.kind;
}

/** ทำจนคิวว่างหรือ paused (ใช้ใน unit test) · คืนจำนวนรายการที่ทำ */
export async function drain(deps: DispatcherDeps, concurrency = deps.concurrency): Promise<number> {
  let count = 0;
  const one = async () => {
    for (;;) {
      const k = await runOnce(deps);
      if (k !== "picked") return;
      count++;
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, one));
  return count;
}

async function workerLoop(id: number, deps: DispatcherDeps, h: DispatcherHandle): Promise<void> {
  while (!h.stopped) {
    try {
      const k = await runOnce(deps);
      if (k === "picked") continue;
      await deps.sleep(k === "paused" ? deps.pausedPollMs : deps.idlePollMs);
    } catch (e) {
      deps.log("worker_error", { worker: id, error: errText(e) });
      await deps.sleep(1000);
    }
  }
}

/** web เริ่มใหม่ขณะมี PROCESSING → QUEUED (คง seq/attempts) · attempts = 3 → ERROR */
export async function recoverProcessing(deps: Pick<DispatcherDeps, "tx">): Promise<{ requeued: number; errored: number }> {
  return deps.tx(async (c) => {
    const rows = (await c.query(SQL.recoverItems)).rows;
    const errored = rows.filter((r) => r.status === "ERROR").length;
    return { requeued: rows.length - errored, errored };
  });
}

// ───────────────────────── ค่าเริ่มต้น + startDispatcher ─────────────────────────

/** ล็อก 1 บรรทัด JSON · ทุกบรรทัดมีช่อง tag = STUDENT_TAG */
export function logLine(evt: string, fields: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ ts: new Date().toISOString(), tag: config.studentTag, src: "dispatcher", evt, ...fields }));
}

const sleepReal = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** DISPATCH_CONCURRENCY (ค่าเริ่มต้น 8) · ค่าที่ไม่ใช่จำนวนเต็มบวกใช้ 8 */
export function resolveConcurrency(v: unknown = config.dispatchConcurrency): number {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 ? n : DEFAULT_CONCURRENCY;
}

export async function defaultDeps(over: Partial<DispatcherDeps> = {}): Promise<DispatcherDeps> {
  // import ./db เฉพาะเมื่อไม่ได้ส่ง db/tx มา (unit test ไม่ต้องสร้าง pg Pool)
  const dbm = !over.db || !over.tx ? await import("./db") : null;
  return {
    db: (over.db ?? dbm?.pool) as Queryable,
    tx: (over.tx ?? dbm?.tx) as TxRunner,
    fetch: (u, i) => fetch(u, i),
    baseUrl: config.aiBaseUrl,
    apiKey: config.aiApiKey,
    model: process.env.AI_MODEL || DEFAULT_MODEL,
    systemPrompt: over.systemPrompt ?? loadSystemPrompt().text,
    prepareImage,
    timeoutMs: ATTEMPT_TIMEOUT_MS,
    retryDelayMs: RETRY_DELAY_MS,
    pausedPollMs: PAUSED_POLL_MS,
    idlePollMs: IDLE_POLL_MS,
    concurrency: resolveConcurrency(),
    sleep: sleepReal,
    log: logLine,
    ...over,
  };
}

export interface DispatcherHandle {
  stopped: boolean;
  workers: Promise<void>[];
  stop: () => Promise<void>;
}

const G = globalThis as unknown as { __ifDispatcher?: DispatcherHandle };

/**
 * เริ่ม Dispatcher (เรียกจาก src/instrumentation.ts หลัง initDatabase())
 * เรียกซ้ำได้ มี worker ชุดเดียวต่อ process
 */
export async function startDispatcher(over: Partial<DispatcherDeps> = {}): Promise<DispatcherHandle> {
  if (G.__ifDispatcher && !G.__ifDispatcher.stopped) return G.__ifDispatcher;
  const deps = await defaultDeps(over);
  const h: DispatcherHandle = {
    stopped: false,
    workers: [],
    stop: async () => {
      h.stopped = true;
      await Promise.allSettled(h.workers);
      if (G.__ifDispatcher === h) G.__ifDispatcher = undefined;
    },
  };
  G.__ifDispatcher = h;

  for (let i = 0; ; i++) {
    try {
      deps.log("recover", await recoverProcessing(deps));
      break;
    } catch (e) {
      deps.log("recover_error", { error: errText(e), try: i + 1 });
      if (i >= 29) break;
      await deps.sleep(1000);
    }
  }

  for (let i = 0; i < deps.concurrency; i++) h.workers.push(workerLoop(i, deps, h));
  const prompt = over.systemPrompt ? { source: "override" } : loadSystemPrompt();
  deps.log("start", {
    concurrency: deps.concurrency,
    ai_mode: config.aiMode,
    base_url: deps.baseUrl,
    model: deps.model,
    system_prompt: prompt.source,
    image_size: IMAGE_SIZE,
    jpeg_quality: JPEG_QUALITY,
  });
  return h;
}

export async function stopDispatcher(): Promise<void> {
  await G.__ifDispatcher?.stop();
}

// ───────────────────────── API ทดสอบ (DESIGN.md 11.3) ─────────────────────────

/** reset: ล้าง items attempts overrides batches (คงบัญชี) · Dispatcher ทำงาน · next_seq = 1 · consecutive_urgent = 0 */
export async function resetAll(deps: Pick<DispatcherDeps, "tx">): Promise<void> {
  await deps.tx(async (c) => {
    // ล็อก dispatcher_state ก่อน (ลำดับเดียวกับ worker) แล้ว TRUNCATE (ACCESS EXCLUSIVE) กัน deadlock
    await c.query(SQL.resetLockState);
    await c.query(SQL.resetTruncate);
    await c.query(SQL.resetState);
  });
}

export interface DispatcherState {
  paused: boolean;
  consecutive_urgent: number;
  next_seq: number;
}

function toState(r: any): DispatcherState {
  return { paused: !!r?.paused, consecutive_urgent: Number(r?.consecutive_urgent ?? 0), next_seq: Number(r?.next_seq ?? 1) };
}

/** หยุด/เปิด Dispatcher · worker ที่กำลังส่งอยู่ทำรายการนั้นจนจบ แต่ไม่หยิบรายการใหม่ */
export async function setPaused(paused: boolean, deps: Pick<DispatcherDeps, "db">): Promise<DispatcherState> {
  return toState((await deps.db.query(SQL.setPaused, [paused])).rows[0]);
}

export async function getDispatcherState(deps: Pick<DispatcherDeps, "db">): Promise<DispatcherState> {
  return toState((await deps.db.query(SQL.getState)).rows[0]);
}

function sameKey(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** 404 เมื่อ ENABLE_TEST_API ไม่ใช่ 1 · 403 เมื่อ X-Test-Key ไม่ตรง TEST_KEY · ผ่าน → null (อ่าน env สดทุกครั้ง) */
export function testApiGuard(req: Request): Response | null {
  if (process.env.ENABLE_TEST_API !== "1") return Response.json({ error: "not found" }, { status: 404 });
  const want = process.env.TEST_KEY ?? config.testKey;
  const got = req.headers.get("x-test-key") ?? "";
  if (!want || !sameKey(got, want)) return Response.json({ error: "X-Test-Key ไม่ถูกต้อง" }, { status: 403 });
  return null;
}

/** POST /api/test/reset */
export async function handleTestReset(req: Request, over: Partial<DispatcherDeps> = {}): Promise<Response> {
  const g = testApiGuard(req);
  if (g) return g;
  const deps = await defaultDeps(over);
  await resetAll(deps);
  deps.log("test_reset", {});
  return Response.json({ ok: true, paused: false, consecutive_urgent: 0, next_seq: 1 });
}

/** POST /api/test/dispatcher body {"paused": true|false} */
export async function handleTestDispatcher(req: Request, over: Partial<DispatcherDeps> = {}): Promise<Response> {
  const g = testApiGuard(req);
  if (g) return g;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const paused = (body as { paused?: unknown } | null)?.paused;
  if (typeof paused !== "boolean") {
    return Response.json({ error: 'body ต้องเป็น {"paused": true} หรือ {"paused": false}' }, { status: 400 });
  }
  const deps = await defaultDeps(over);
  const st = await setPaused(paused, deps);
  deps.log("test_dispatcher", { paused: st.paused });
  return Response.json({ ok: true, ...st });
}

/** GET /api/test/dispatcher → สถานะปัจจุบัน (ช่วยตรวจ) */
export async function handleTestDispatcherGet(req: Request, over: Partial<DispatcherDeps> = {}): Promise<Response> {
  const g = testApiGuard(req);
  if (g) return g;
  const deps = await defaultDeps(over);
  return Response.json(await getDispatcherState(deps));
}
