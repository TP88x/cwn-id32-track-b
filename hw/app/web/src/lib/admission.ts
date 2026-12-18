// การรับชุดงาน · G1 G2 G3 G6 (DESIGN.md แทร็ก B 6.1 · 6.4)
// ฟังก์ชันตรวจเป็น pure function ทดสอบได้โดยไม่ต้องมีฐานข้อมูล · admitBatch() รับ client ของ pg
import type { PoolClient } from "pg";
import { bugMode } from "./config";

export const MAX_BATCH = 30; // G1: ชุดละ 1–30
export const MAX_FILE_BYTES = 5 * 1024 * 1024; // G2: 5,242,880 ไบต์
export const MAX_URGENT = 5; // G3: ชุดด่วนไม่เกิน 5
export const PENDING_CAP = 200; // G6: P + n ≤ 200
export const ADMISSION_LOCK_KEY = 6006; // pg_advisory_xact_lock(6006)

/** เพดาน G6 ที่ใช้ตัดสินรับ · BUG-3 (BUGS-SECRET.md): BUG_MODE=1 รับเมื่อ P + n <= 201 · สูตร Retry-After ใช้ 200 เสมอ */
export function pendingLimit(): number {
  return bugMode() ? PENDING_CAP + 1 : PENDING_CAP;
}

export type ImageKind = "jpeg" | "png";

export interface IncomingFile {
  name: string;
  bytes: Uint8Array;
}

export interface AcceptedFile extends IncomingFile {
  kind: ImageKind;
  width: number;
  height: number;
}

export type Rule = "G1" | "G2" | "G3";

export type ValidationResult =
  | { ok: true; files: AcceptedFile[] }
  | { ok: false; status: 400; rule: Rule; error: string };

/** ชนิดไฟล์จาก magic bytes เท่านั้น (JPEG FF D8 · PNG 89 50 4E 47) ไม่ดูนามสกุล */
export function detectImageKind(b: Uint8Array): ImageKind | null {
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xd8) return "jpeg";
  if (b.length >= 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  return null;
}

function u16(b: Uint8Array, o: number): number {
  return (b[o] << 8) | b[o + 1];
}
function u32(b: Uint8Array, o: number): number {
  return ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
}

/** PNG: chunk แรกต้องเป็น IHDR · width ที่ offset 16 · height ที่ offset 20 (big-endian) */
export function readPngSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 24) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) if (b[i] !== sig[i]) return null;
  if (b[12] !== 0x49 || b[13] !== 0x48 || b[14] !== 0x44 || b[15] !== 0x52) return null; // "IHDR"
  const width = u32(b, 16);
  const height = u32(b, 20);
  return width > 0 && height > 0 ? { width, height } : null;
}

/**
 * JPEG: ไล่ segment ทีละตัวจนเจอ SOF (C0–CF ยกเว้น C4 DHT · C8 JPG · CC DAC)
 * SOF: FF Cx len(2) precision(1) height(2) width(2) · ข้าม COM/APPn ขนาดใหญ่ได้ (TC-G2-1/2 เติม COM ราว 5 MB)
 */
export function readJpegSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let o = 2;
  while (o < b.length) {
    if (b[o] !== 0xff) return null; // โครงสร้างเสีย
    // ข้าม fill bytes FF FF ...
    while (o < b.length && b[o] === 0xff) o++;
    if (o >= b.length) return null;
    const m = b[o++];
    // marker ที่ไม่มีความยาว: TEM (01) · RSTn (D0–D7) · SOI (D8)
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) continue;
    if (m === 0xd9 || m === 0xda) return null; // EOI หรือ SOS ก่อนเจอ SOF
    if (o + 2 > b.length) return null;
    const len = u16(b, o);
    if (len < 2) return null;
    const isSof = m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
    if (isSof) {
      if (o + 7 > b.length) return null;
      const height = u16(b, o + 3);
      const width = u16(b, o + 5);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    o += len;
  }
  return null;
}

export function readImageSize(kind: ImageKind, b: Uint8Array): { width: number; height: number } | null {
  return kind === "png" ? readPngSize(b) : readJpegSize(b);
}

/** ตรวจตามลำดับ G1 → G3 → G2 (DESIGN.md 6.1 ข้อ 2) · ผิดข้อใดปฏิเสธทั้งชุด */
export function validateBatch(files: IncomingFile[], urgent: boolean): ValidationResult {
  const n = files.length;
  if (n < 1 || n > MAX_BATCH) {
    return {
      ok: false,
      status: 400,
      rule: "G1",
      error: `ชุดต้องมี 1–${MAX_BATCH} ภาพ (ส่งมา ${n} ภาพ)`,
    };
  }
  if (urgent && n > MAX_URGENT) {
    return {
      ok: false,
      status: 400,
      rule: "G3",
      error: `ชุดด่วนต้องมีไม่เกิน ${MAX_URGENT} ภาพ (ส่งมา ${n} ภาพ)`,
    };
  }
  const accepted: AcceptedFile[] = [];
  for (const f of files) {
    const size = f.bytes.length;
    if (size === 0) {
      return { ok: false, status: 400, rule: "G2", error: `ไฟล์ ${f.name} ว่างเปล่า` };
    }
    if (size > MAX_FILE_BYTES) {
      return {
        ok: false,
        status: 400,
        rule: "G2",
        error: `ไฟล์ ${f.name} ใหญ่เกิน 5 MB (${size} ไบต์ · สูงสุด ${MAX_FILE_BYTES} ไบต์)`,
      };
    }
    const kind = detectImageKind(f.bytes);
    if (!kind) {
      return { ok: false, status: 400, rule: "G2", error: `ไฟล์ ${f.name} ไม่ใช่ภาพ JPEG หรือ PNG` };
    }
    const dim = readImageSize(kind, f.bytes);
    if (!dim) {
      return { ok: false, status: 400, rule: "G2", error: `อ่านขนาดภาพของไฟล์ ${f.name} ไม่ได้` };
    }
    accepted.push({ ...f, kind, width: dim.width, height: dim.height });
  }
  return { ok: true, files: accepted };
}

/** G6: Retry-After = max(60, ⌈(P + n − 200) ÷ 8⌉ × 60) วินาที (คิดด้วยจำนวนเต็ม · ใช้ 200 เสมอ) */
export function retryAfterSeconds(p: number, n: number): number {
  const over = p + n - PENDING_CAP;
  const steps = over > 0 ? Math.floor((over + 7) / 8) : 0;
  return Math.max(60, steps * 60);
}

/** G6: ชุดปกติเกินเพดาน → คืนวินาทีที่ต้องรอ · ไม่เกิน → null · ชุดด่วนไม่ถูกตรวจ */
export function capacityCheck(p: number, n: number, urgent: boolean): { retryAfter: number } | null {
  if (urgent) return null;
  return p + n > pendingLimit() ? { retryAfter: retryAfterSeconds(p, n) } : null;
}

export type AdmitResult =
  | { status: 201; batchId: string; n: number }
  | { status: 429; retryAfter: number; p: number };

export interface Submitter {
  userId: number;
  unit: string;
}

/**
 * ต้องเรียกภายในทรานแซกชันเดียว (ใช้กับ tx() ของ lib/db.ts) · คืน 429 แล้วผู้เรียกต้อง ROLLBACK
 * pg_advisory_xact_lock(6) → (ปกติ) นับ P ตรวจ G6 → INSERT batches → INSERT items QUEUED ทั้งชุด
 */
export async function admitBatch(
  c: Pick<PoolClient, "query">,
  who: Submitter,
  files: AcceptedFile[],
  urgent: boolean,
): Promise<AdmitResult> {
  const n = files.length;
  await c.query("SELECT pg_advisory_xact_lock($1)", [ADMISSION_LOCK_KEY]);
  if (!urgent) {
    const r = await c.query(
      "SELECT count(*)::int AS p FROM items WHERE urgent = false AND status IN ('QUEUED','PROCESSING')",
    );
    const p = Number(r.rows[0]?.p ?? 0);
    const cap = capacityCheck(p, n, urgent);
    if (cap) return { status: 429, retryAfter: cap.retryAfter, p };
  }
  const b = await c.query(
    "INSERT INTO batches (user_id, unit, urgent, n_items) VALUES ($1, $2, $3, $4) RETURNING id",
    [who.userId, who.unit, urgent, n],
  );
  const batchId: string = b.rows[0].id;
  // ใส่ทีละแถวตามลำดับไฟล์ · created_at = now() เท่ากันทั้งทรานแซกชัน การหยิบจึงเรียงต่อด้วย item_label
  for (const f of files) {
    await c.query(
      `INSERT INTO items (batch_id, unit, urgent, item_label, file, width, height, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'QUEUED')`,
      [batchId, who.unit, urgent, f.name, Buffer.from(f.bytes.buffer, f.bytes.byteOffset, f.bytes.byteLength), f.width, f.height],
    );
  }
  return { status: 201, batchId, n };
}

/** ค่าในฟอร์ม urgent: true/1/on/yes = ด่วน */
export function parseUrgent(v: unknown): boolean {
  if (typeof v !== "string") return false;
  return ["true", "1", "on", "yes"].includes(v.trim().toLowerCase());
}

export type SubmitResult = Extract<ValidationResult, { ok: false }> | AdmitResult;

class Rollback429 extends Error {
  constructor(public result: Extract<AdmitResult, { status: 429 }>) {
    super("G6");
  }
}

/** ตรวจ G1–G3 นอกทรานแซกชัน แล้วรับชุดใน tx เดียว (ปฏิเสธ 429 = ROLLBACK ไม่บันทึกอะไร) */
export async function submitBatch(
  txFn: <T>(fn: (c: PoolClient) => Promise<T>) => Promise<T>,
  who: Submitter,
  files: IncomingFile[],
  urgent: boolean,
): Promise<SubmitResult> {
  const v = validateBatch(files, urgent);
  if (!v.ok) return v;
  try {
    return await txFn(async (c) => {
      const r = await admitBatch(c, who, v.files, urgent);
      if (r.status === 429) throw new Rollback429(r);
      return r;
    });
  } catch (e) {
    if (e instanceof Rollback429) return e.result;
    throw e;
  }
}
