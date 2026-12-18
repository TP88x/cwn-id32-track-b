// แปลงคำตอบของโมเดล (raw.text = JSON 7 ช่อง) เป็น answer
// โจทย์ข้อ 3 หัวข้อ 2 และ 4 · REQUIREMENTS.md DC-1 ถึง DC-4 · DESIGN.md หัวข้อ 5.2
// ใช้กติกาเดียวกันทั้งเว็บ (Dispatcher) และสคริปต์วัดผล · BUG_MODE ไม่มีผลกับไฟล์นี้
// ใช้ import แบบ relative เท่านั้น (vitest ไม่มี alias @/)

/** 7 ช่องของ raw.text ตามลำดับในโจทย์ข้อหัวข้อ 4 */
export const MODEL_KEYS = ["invoice_no", "invoice_date", "seller", "client", "net", "vat", "gross"] as const;
export const HEADER_KEYS = ["invoice_no", "invoice_date", "seller", "client"] as const;
export type HeaderKey = (typeof HEADER_KEYS)[number];

/** schema ของ answer (โจทย์ข้อหัวข้อ 4) */
export interface Answer {
  invoice_no: string | null;
  invoice_date: string | null;
  seller: string | null;
  client: string | null;
  net_c: number | null;
  vat_c: number | null;
  gross_c: number | null;
  conf_pct: number;
}

export interface TokenLogprob {
  token: string;
  logprob: number;
}

/** raw ที่เก็บในฐานข้อมูล / predictions.jsonl (DESIGN.md 5.2 ข้อ 5) */
export interface Raw {
  text: string;
  /** {token, logprob} ของ token ที่ทับค่าของช่อง gross ตามลำดับ */
  logprobs: TokenLogprob[];
  completion_tokens: number | null;
}

export type ConvertResult =
  | { ok: true; answer: Answer; raw: Raw }
  | { ok: false; error: string; raw: Raw };

// ---------------------------------------------------------------------------
// DC-1 · ยอดเงิน → จำนวนเต็มหน่วยเซนต์ (ทำจากข้อความด้วยจำนวนเต็มทั้งหมด ไม่ผ่าน float)
// ---------------------------------------------------------------------------

const AMOUNT_RE = /^([+-]?)(\d*)(?:\.(\d*))?$/;

/**
 * ตัด `$` และช่องว่างทุกตัว → `,` เป็นจุดทศนิยม → ×100 ปัดครึ่งขึ้น (ครึ่งออกจากศูนย์ เหมือน Python Decimal ROUND_HALF_UP)
 * `"$ 192,81"` → 19281 · `"$ 8 825,67"` → 882567 · `"$ 1,005"` → 101 · `"abc"` → null · null → null
 */
export function parseCents(value: unknown): number | null {
  let s: string;
  if (typeof value === "string") s = value;
  else if (typeof value === "number" && Number.isFinite(value)) s = String(value);
  else return null;

  s = s.replace(/\$/g, "").replace(/\s+/g, "").replace(/,/g, ".");
  const m = AMOUNT_RE.exec(s);
  if (!m) return null; // เช่น "abc" · "1.234.56" (มีจุดหลายตัว)
  const [, sign, intDigits, fracDigits = ""] = m;
  if (intDigits === "" && fracDigits === "") return null; // "" · "." · "-"

  const whole = BigInt(intDigits === "" ? "0" : intDigits);
  const frac2 = BigInt((fracDigits + "00").slice(0, 2));
  let cents = whole * 100n + frac2;
  const third = fracDigits.charCodeAt(2) - 48; // หลักที่ 3 หลังจุด (NaN ถ้าไม่มี)
  if (third >= 5) cents += 1n;
  if (sign === "-") cents = -cents;

  const n = Number(cents);
  if (!Number.isSafeInteger(n)) return null;
  return n === 0 ? 0 : n; // ไม่คืน -0
}

// ---------------------------------------------------------------------------
// DC-2 · ช่องข้อความ
// ---------------------------------------------------------------------------

/** ตัดช่องว่างหัวท้าย · ว่างหรือ null → null · ตัวเลข (เช่น invoice_no ที่โมเดลตอบไม่มีคำพูด) แปลงเป็นข้อความ */
export function cleanText(value: unknown): string | null {
  let s: string;
  if (typeof value === "string") s = value;
  else if (typeof value === "number" && Number.isFinite(value)) s = String(value);
  else return null;
  s = s.trim();
  return s === "" ? null : s;
}

// ---------------------------------------------------------------------------
// DC-3 · conf_pct จาก logprobs ของ token ที่ประกอบเป็นค่า gross
// ---------------------------------------------------------------------------

/** DESIGN.md 5.2 ข้อ 4 */
export const GROSS_VALUE_RE = /"gross"\s*:\s*("(?:[^"\\]|\\.)*"|null)/;

/** ช่วงตัวอักษร [start, end) ของค่า gross ในข้อความ (ค่าข้อความ = เฉพาะตัวอักษรในเครื่องหมายคำพูด) */
export function grossValueSpan(text: string): { start: number; end: number } | null {
  const m = GROSS_VALUE_RE.exec(text);
  if (!m) return null;
  const value = m[1];
  let start = m.index + m[0].length - value.length;
  let end = start + value.length;
  if (value.startsWith('"')) {
    start += 1;
    end -= 1;
  }
  return { start, end };
}

function toTokenLogprobs(content: unknown): TokenLogprob[] {
  if (!Array.isArray(content)) return [];
  const out: TokenLogprob[] = [];
  for (const c of content) {
    if (!c || typeof c !== "object") continue;
    const { token, logprob } = c as { token?: unknown; logprob?: unknown };
    if (typeof token !== "string") continue;
    const lp = typeof logprob === "number" && Number.isFinite(logprob) ? logprob : Number.NEGATIVE_INFINITY;
    out.push({ token, logprob: lp });
  }
  return out;
}

/**
 * ต่อ token ทั้งหมดเป็นข้อความเดียว → หาช่วงของค่า gross → เลือก token ที่ทับช่วงนั้นตามลำดับ
 * (ช่วงว่าง เช่น `"gross": ""` → เลือก token ที่ครอบตำแหน่งนั้น)
 */
export function selectGrossTokens(content: unknown): TokenLogprob[] {
  const tokens = toTokenLogprobs(content);
  const joined = tokens.map((t) => t.token).join("");
  const span = grossValueSpan(joined);
  if (!span) return [];
  const picked: TokenLogprob[] = [];
  let pos = 0;
  for (const t of tokens) {
    const ts = pos;
    const te = pos + t.token.length;
    pos = te;
    const overlaps =
      span.end > span.start ? ts < span.end && te > span.start : ts <= span.start && te > span.start;
    if (overlaps) picked.push({ token: t.token, logprob: t.logprob });
  }
  return picked;
}

/** conf_pct = ⌊exp(Σ logprob) × 100⌋ ตัดให้อยู่ใน 0–100 · ไม่มี token → 0 */
export function confPct(picked: readonly TokenLogprob[]): number {
  if (picked.length === 0) return 0;
  let sum = 0;
  for (const t of picked) sum += t.logprob;
  const pct = Math.floor(Math.exp(sum) * 100);
  if (!Number.isFinite(pct) || pct < 0) return 0;
  return Math.min(100, pct);
}

// ---------------------------------------------------------------------------
// DC-4 + รวมทุกขั้น
// ---------------------------------------------------------------------------

/** JSON.parse แล้วต้องเป็น object ที่มีครบ 7 ช่อง (ค่าเป็น null ได้) · ไม่ผ่าน = null (DC-4) */
export function parseModelJson(text: unknown): Record<(typeof MODEL_KEYS)[number], unknown> | null {
  if (typeof text !== "string") return null;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  for (const k of MODEL_KEYS) if (!Object.prototype.hasOwnProperty.call(v, k)) return null;
  return v as Record<(typeof MODEL_KEYS)[number], unknown>;
}

/** M = จำนวนช่อง null ใน invoice_no · invoice_date · seller · client */
export function missingHeaders(a: Pick<Answer, HeaderKey>): HeaderKey[] {
  return HEADER_KEYS.filter((k) => a[k] === null);
}

/**
 * แปลง raw.text + logprobs.content (จาก choices[0]) เป็น answer
 * ok=false = ครั้งนั้นล้มเหลวตาม G5 (DC-4) · raw คืนเสมอเพื่อเก็บหลักฐาน
 */
export function convertAnswer(
  text: unknown,
  logprobsContent?: unknown,
  completionTokens?: unknown,
): ConvertResult {
  const picked = selectGrossTokens(logprobsContent);
  const raw: Raw = {
    text: typeof text === "string" ? text : "",
    logprobs: picked,
    completion_tokens:
      typeof completionTokens === "number" && Number.isFinite(completionTokens) ? completionTokens : null,
  };
  const obj = parseModelJson(text);
  if (!obj) {
    return { ok: false, error: "คำตอบไม่ใช่ JSON ที่มีครบ 7 ช่อง (DC-4)", raw };
  }
  const answer: Answer = {
    invoice_no: cleanText(obj.invoice_no),
    invoice_date: cleanText(obj.invoice_date),
    seller: cleanText(obj.seller),
    client: cleanText(obj.client),
    net_c: parseCents(obj.net),
    vat_c: parseCents(obj.vat),
    gross_c: parseCents(obj.gross),
    conf_pct: confPct(picked),
  };
  return { ok: true, answer, raw };
}

/** รับ body ของ POST /v1/chat/completions (DESIGN.md หัวข้อ 5) */
export function convertCompletion(body: unknown): ConvertResult {
  const b = (body && typeof body === "object" ? body : {}) as {
    choices?: Array<{ message?: { content?: unknown }; logprobs?: { content?: unknown } | null }>;
    usage?: { completion_tokens?: unknown };
  };
  const choice = Array.isArray(b.choices) ? b.choices[0] : undefined;
  return convertAnswer(choice?.message?.content, choice?.logprobs?.content, b.usage?.completion_tokens);
}
