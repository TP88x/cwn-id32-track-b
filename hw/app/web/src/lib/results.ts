// รายการผลของใบแจ้งหนี้ (FR-11 · US-07 · US-22 · US-23) และการแก้ผล (FR-12 · BR-G8 · US-14)
// ใช้ relative import เพื่อให้ vitest โหลดได้โดยไม่ต้องตั้ง alias
// เหตุผลของสถานะคำนวณจาก answer ตาม DESIGN.md หัวข้อ 7 (ค่าเส้นของ BUG_MODE=0) เพื่ออธิบายเท่านั้น
// สถานะจริงมาจาก items.status / items.model_status ที่ Dispatcher คิดด้วย rules.ts เสมอ
import { query, tx } from "./db";
import type { SessionUser } from "./auth";

export const ALL_STATUSES = ["QUEUED", "PROCESSING", "OK", "WARN", "ALERT", "INVALID", "ERROR"] as const;
export type ItemStatus = (typeof ALL_STATUSES)[number];
export const FINAL_STATUSES: readonly ItemStatus[] = ["OK", "WARN", "ALERT", "INVALID", "ERROR"];
/** ค่าใหม่ของการแก้ผล (BR-G8 · DESIGN.md หัวข้อ 4) */
export const OVERRIDE_STATUSES = ["OK", "WARN", "ALERT", "INVALID"] as const;
export const MIN_REASON_CHARS = 10;
/** R2: ยอดรวมตั้งแต่ $ 10 000,00 (1,000,000 เซนต์) */
export const R2_GROSS_C = 1_000_000;
export const HEADER_FIELDS = ["invoice_no", "invoice_date", "seller", "client"] as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(s: string): boolean {
  return UUID_RE.test(s);
}

/** BR-G8: จำนวนตัวอักษร = จำนวน Unicode code point หลังตัดช่องว่างหัวท้าย */
export function reasonLength(reason: string): number {
  return Array.from(reason.trim()).length;
}

export type OverrideCheck =
  | { ok: true; status: (typeof OVERRIDE_STATUSES)[number]; reason: string }
  | { ok: false; error: string };

/** ตรวจ body ของการแก้ผล (ไม่แตะฐานข้อมูล) */
export function checkOverrideInput(body: unknown): OverrideCheck {
  const b = (body ?? {}) as Record<string, unknown>;
  const status = typeof b.status === "string" ? b.status.trim() : "";
  const reason = typeof b.reason === "string" ? b.reason : "";
  if (!(OVERRIDE_STATUSES as readonly string[]).includes(status)) {
    return { ok: false, error: "สถานะใหม่ต้องเป็น OK WARN ALERT หรือ INVALID" };
  }
  const n = reasonLength(reason);
  if (n < MIN_REASON_CHARS) {
    return { ok: false, error: `เหตุผลต้องมีอย่างน้อย ${MIN_REASON_CHARS} ตัวอักษร (ตอนนี้ ${n})` };
  }
  return { ok: true, status: status as (typeof OVERRIDE_STATUSES)[number], reason: reason.trim() };
}

/** ค่าที่ระบบอ่านได้ (DESIGN.md หัวข้อ 5.2) · ช่องที่อ่านไม่ได้เป็น null */
export interface InvoiceAnswer {
  invoice_no: string | null;
  invoice_date: string | null;
  seller: string | null;
  client: string | null;
  net_c: number | null;
  vat_c: number | null;
  gross_c: number | null;
  conf_pct: number | null;
}

export interface ResultReason {
  rule: string;
  status: string;
  detail: string;
}

export interface OverrideInfo {
  by: string;
  at: string;
  reason: string;
  from: string;
  to: string;
}

export interface ResultRow {
  id: string;
  item: string;
  unit: string;
  urgent: boolean;
  status: ItemStatus;
  originalStatus: string;
  seq: string;
  attempts: number;
  upstream: string;
  requestId: string;
  createdAt: string;
  finishedAt: string;
  width: number;
  height: number;
  answer: InvoiceAnswer | null;
  /** D = |net_c + vat_c − gross_c| เมื่อทั้ง 3 ยอดไม่เป็น null · นอกนั้น null */
  d: number | null;
  /** ช่องหัวใบที่เป็น null (R3) */
  missing: string[];
  reasons: ResultReason[];
  error: string | null;
  override: OverrideInfo | null;
}

function strOrNull(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}
function intOrNull(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

export function toAnswer(a: unknown): InvoiceAnswer | null {
  if (!a || typeof a !== "object") return null;
  const o = a as Record<string, unknown>;
  return {
    invoice_no: strOrNull(o.invoice_no),
    invoice_date: strOrNull(o.invoice_date),
    seller: strOrNull(o.seller),
    client: strOrNull(o.client),
    net_c: intOrNull(o.net_c),
    vat_c: intOrNull(o.vat_c),
    gross_c: intOrNull(o.gross_c),
    conf_pct: intOrNull(o.conf_pct),
  };
}

/** เซนต์ → ข้อความรูปแบบเดียวกับใบ เช่น 882567 → "$ 8 825,67" · null → "-" */
export function formatCents(c: number | null | undefined): string {
  if (c == null) return "-";
  const neg = c < 0;
  const abs = Math.abs(Math.trunc(c));
  const whole = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const frac = String(abs % 100).padStart(2, "0");
  return `${neg ? "-" : ""}$ ${whole},${frac}`;
}

export function diffCents(a: InvoiceAnswer | null): number | null {
  if (!a || a.net_c == null || a.vat_c == null || a.gross_c == null) return null;
  return Math.abs(a.net_c + a.vat_c - a.gross_c);
}

export function missingFields(a: InvoiceAnswer | null): string[] {
  if (!a) return [...HEADER_FIELDS];
  return HEADER_FIELDS.filter((k) => a[k] == null);
}

/** เหตุผลของสถานะ (US-22): กติกาที่ติดจาก answer + ข้อมูลประกอบ (D · ช่องที่ขาด) */
export function reasonsFor(r: {
  status: string;
  answer: InvoiceAnswer | null;
  error: string | null;
  attempts: number;
}): ResultReason[] {
  if (r.status === "QUEUED") return [{ rule: "-", status: "QUEUED", detail: "รอในคิว" }];
  if (r.status === "PROCESSING") {
    return [{ rule: "-", status: "PROCESSING", detail: `กำลังอ่าน (ครั้งที่ ${Math.max(1, r.attempts)})` }];
  }
  const a = r.answer;
  if (!a) {
    return [
      {
        rule: "G5",
        status: "ERROR",
        detail: `G5 อ่านไม่สำเร็จ ${r.attempts} ครั้ง${r.error ? ` · ${r.error}` : ""} · ส่งไฟล์นี้เป็นชุดใหม่ได้`,
      },
    ];
  }
  const out: ResultReason[] = [];
  // R4: ยอดรวมใช้ไม่ได้ → INVALID (ตรวจก่อนเสมอ)
  if (a.gross_c == null) out.push({ rule: "R4", status: "INVALID", detail: "R4 อ่านยอดรวม (gross) ไม่ได้" });
  else if (a.gross_c <= 0) out.push({ rule: "R4", status: "INVALID", detail: `R4 ยอดรวม ${formatCents(a.gross_c)} ไม่มากกว่า 0` });
  else {
    // R1: ยอดก่อนภาษี + ภาษี ≠ ยอดรวม เกิน 1 เซนต์
    const d = diffCents(a);
    if (d != null && d > 1) {
      const signed = a.net_c! + a.vat_c! - a.gross_c;
      out.push({
        rule: "R1",
        status: "ALERT",
        detail: `R1 ต่าง ${d} เซนต์ (net + vat ${signed > 0 ? "เกิน" : "ขาด"} gross)`,
      });
    }
    // R2: ยอดรวมสูง
    if (a.gross_c >= R2_GROSS_C) {
      out.push({ rule: "R2", status: "WARN", detail: `R2 ยอดรวม ${formatCents(a.gross_c)} ≥ ${formatCents(R2_GROSS_C)}` });
    }
  }
  // R3: ช่องหัวใบที่ขาด
  const miss = missingFields(a);
  if (miss.length >= 2) out.push({ rule: "R3", status: "ALERT", detail: `R3 ขาด ${miss.length} ช่อง: ${miss.join(", ")}` });
  else if (miss.length === 1) out.push({ rule: "R3", status: "WARN", detail: `R3 ขาด 1 ช่อง: ${miss[0]}` });

  if (out.length === 0) {
    const d = diffCents(a);
    out.push({
      rule: "-",
      status: "OK",
      detail: `ไม่ติดกติกาใด${d != null ? ` · D = ${d} เซนต์` : ""} · หัวใบครบ 4 ช่อง`,
    });
  } else if (a.gross_c != null && a.gross_c > 0) {
    // ใส่ D ที่ไม่ติด R1 ไว้ด้วยเพื่อให้เห็นสมการครบ (US-22)
    const d = diffCents(a);
    if (d != null && d <= 1) out.push({ rule: "-", status: "OK", detail: `D = ${d} เซนต์ (ไม่ติด R1)` });
    else if (d == null) out.push({ rule: "-", status: "OK", detail: "อ่าน net หรือ vat ไม่ได้ จึงไม่ตรวจ R1" });
  }
  return out;
}

function iso(v: unknown): string {
  return v instanceof Date ? v.toISOString() : v ? String(v) : "";
}

const LIST_SQL = `
SELECT i.id, i.item_label, i.unit, i.urgent, i.status, i.seq, i.attempts, i.upstream, i.request_id,
       i.created_at, i.finished_at, i.width, i.height, i.answer, i.error,
       CASE WHEN i.model_status IS NOT NULL THEN i.model_status
            WHEN fo.old_status IS NOT NULL THEN fo.old_status
            WHEN i.status IN ('OK','WARN','ALERT','INVALID','ERROR') THEN i.status
            ELSE '' END AS original_status,
       lo.old_status AS lo_old, lo.new_status AS lo_new, lo.reason AS lo_reason, lo.at AS lo_at, lu.username AS lo_by
  FROM items i
  LEFT JOIN LATERAL (SELECT old_status FROM overrides o WHERE o.item_id = i.id ORDER BY o.id ASC LIMIT 1) fo ON true
  LEFT JOIN LATERAL (SELECT * FROM overrides o WHERE o.item_id = i.id ORDER BY o.id DESC LIMIT 1) lo ON true
  LEFT JOIN users lu ON lu.id = lo.user_id
`;

function toRow(r: any): ResultRow {
  const answer = toAnswer(r.answer);
  const attempts = Number(r.attempts ?? 0);
  return {
    id: r.id,
    item: r.item_label,
    unit: r.unit,
    urgent: !!r.urgent,
    status: r.status,
    originalStatus: r.original_status ?? "",
    seq: r.seq == null ? "" : String(r.seq),
    attempts,
    upstream: r.upstream ?? "",
    requestId: r.request_id ?? "",
    createdAt: iso(r.created_at),
    finishedAt: iso(r.finished_at),
    width: Number(r.width ?? 0),
    height: Number(r.height ?? 0),
    answer,
    d: diffCents(answer),
    missing: answer ? missingFields(answer) : [],
    reasons: reasonsFor({ status: r.status, answer, error: r.error ?? null, attempts }),
    error: r.error ?? null,
    override: r.lo_new
      ? { by: r.lo_by ?? "", at: iso(r.lo_at), reason: r.lo_reason, from: r.lo_old, to: r.lo_new }
      : null,
  };
}

/** WHERE ตามสิทธิ์ (BR-G12): ผู้ตรวจทานทุกแผนก · ผู้ส่งงานเฉพาะแผนกตัวเอง · บทบาทอื่นไม่เห็น */
function scope(u: SessionUser, params: unknown[]): string {
  if (u.role === "reviewer") return "true";
  if (u.role === "staff" && u.unit) {
    params.push(u.unit);
    return `i.unit = $${params.length}`;
  }
  return "false";
}

export function canSeeItem(u: SessionUser, unit: string): boolean {
  return u.role === "reviewer" || (u.role === "staff" && !!u.unit && u.unit === unit);
}

/** ทุกรายการที่ผู้ใช้เห็นได้ ไม่แบ่งหน้า ใหม่อยู่บน · counts นับทุกสถานะก่อนกรอง */
export async function listResults(
  u: SessionUser,
  status?: string | null,
): Promise<{ rows: ResultRow[]; counts: Record<string, number> }> {
  const params: unknown[] = [];
  const where = [scope(u, params)];
  const countWhere = where[0];
  const countParams = [...params];
  if (status && (ALL_STATUSES as readonly string[]).includes(status)) {
    params.push(status);
    where.push(`i.status = $${params.length}`);
  }
  const [list, cnt] = await Promise.all([
    query(`${LIST_SQL} WHERE ${where.join(" AND ")} ORDER BY i.qid DESC`, params),
    query(`SELECT i.status, count(*)::int AS n FROM items i WHERE ${countWhere} GROUP BY i.status`, countParams),
  ]);
  const counts: Record<string, number> = Object.fromEntries(ALL_STATUSES.map((s) => [s, 0]));
  for (const c of cnt.rows) counts[c.status] = Number(c.n);
  return { rows: list.rows.map(toRow), counts };
}

export interface HistoryEntry {
  from: string;
  to: string;
  reason: string;
  at: string;
  by: string;
}

export interface ResultDetail {
  row: ResultRow;
  raw: { text?: string; logprobs?: Array<{ token: string; logprob: number }>; completion_tokens?: number } | null;
  history: HistoryEntry[];
  attemptLog: Array<{ n: number; upstream: string; upstreamStatus: string; requestId: string; httpStatus: number; latencyMs: number | null; error: string | null; at: string }>;
}

/** รายการเดียว + raw (ข้อความที่โมเดลตอบ) + ประวัติการแก้ผล + การส่งแต่ละครั้ง · null เมื่อไม่มี */
export async function getResultDetail(u: SessionUser, id: string): Promise<ResultDetail | "forbidden" | null> {
  if (!isUuid(id)) return null;
  const r = await query(`${LIST_SQL} WHERE i.id = $1`, [id]);
  if (!r.rows[0]) return null;
  const row = toRow(r.rows[0]);
  if (!canSeeItem(u, row.unit)) return "forbidden";
  const [extra, hist, att] = await Promise.all([
    query("SELECT raw FROM items WHERE id = $1", [id]),
    query(
      `SELECT o.old_status, o.new_status, o.reason, o.at, us.username
         FROM overrides o JOIN users us ON us.id = o.user_id WHERE o.item_id = $1 ORDER BY o.id`,
      [id],
    ),
    query(
      `SELECT n, upstream, upstream_status, request_id, http_status, latency_ms, error, at
         FROM attempts WHERE item_id = $1 ORDER BY n, id`,
      [id],
    ),
  ]);
  return {
    row,
    raw: extra.rows[0]?.raw ?? null,
    history: hist.rows.map((h) => ({ from: h.old_status, to: h.new_status, reason: h.reason, at: iso(h.at), by: h.username })),
    attemptLog: att.rows.map((a) => ({
      n: Number(a.n),
      upstream: a.upstream ?? "",
      upstreamStatus: a.upstream_status ?? "",
      requestId: a.request_id ?? "",
      httpStatus: Number(a.http_status ?? 0),
      latencyMs: a.latency_ms == null ? null : Number(a.latency_ms),
      error: a.error ?? null,
      at: iso(a.at),
    })),
  };
}

export type OverrideResult =
  | { status: 200; row: { id: string; status: string; originalStatus: string } }
  | { status: 400 | 404; error: string };

/**
 * แก้ผล (BR-G8) ในทรานแซกชันเดียว: ล็อกแถว → ตรวจว่าเป็นสถานะสุดท้าย → บันทึก overrides
 * (สถานะเดิม สถานะใหม่ เหตุผล ผู้แก้ เวลา) → เปลี่ยน items.status · model_status ไม่เปลี่ยน
 */
export async function applyOverride(u: SessionUser, id: string, body: unknown): Promise<OverrideResult> {
  if (!isUuid(id)) return { status: 404, error: "ไม่พบรายการ" };
  const chk = checkOverrideInput(body);
  if (!chk.ok) return { status: 400, error: chk.error };
  return tx(async (c) => {
    const r = await c.query("SELECT id, status, model_status FROM items WHERE id = $1 FOR UPDATE", [id]);
    const it = r.rows[0];
    if (!it) return { status: 404 as const, error: "ไม่พบรายการ" };
    if (!FINAL_STATUSES.includes(it.status)) {
      return { status: 400 as const, error: "รายการนี้ยังไม่มีผลสุดท้ายให้แก้" };
    }
    await c.query(
      "INSERT INTO overrides (item_id, user_id, old_status, new_status, reason) VALUES ($1, $2, $3, $4, $5)",
      [id, u.id, it.status, chk.status, chk.reason],
    );
    const up = await c.query(
      `UPDATE items SET status = $2, model_status = COALESCE(model_status, $3)
        WHERE id = $1 RETURNING status, model_status`,
      [id, chk.status, it.status],
    );
    return { status: 200 as const, row: { id, status: up.rows[0].status, originalStatus: up.rows[0].model_status } };
  });
}

/** ไฟล์ภาพต้นฉบับ (US-23) · ตรวจสิทธิ์แผนก */
export async function getImage(
  u: SessionUser,
  id: string,
): Promise<{ bytes: Buffer; type: string; name: string } | "forbidden" | null> {
  if (!isUuid(id)) return null;
  const r = await query("SELECT unit, item_label, file FROM items WHERE id = $1", [id]);
  const it = r.rows[0];
  if (!it) return null;
  if (!canSeeItem(u, it.unit)) return "forbidden";
  const b: Buffer = it.file;
  const type = b[0] === 0x89 && b[1] === 0x50 ? "image/png" : "image/jpeg";
  return { bytes: b, type, name: String(it.item_label ?? "invoice") };
}
