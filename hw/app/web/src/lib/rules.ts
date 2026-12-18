// กติกาสถานะ R1–R4 + G7 (โจทย์ข้อ 3 หัวข้อ 5 · DESIGN.md หัวข้อ 7)
// เทียบด้วยจำนวนเต็มหน่วยเซนต์ทั้งหมด · ฟังก์ชันเดียวใช้ทั้ง AI_MODE=mock และ gpu และสคริปต์วัดผล
// BUG_MODE=1 เปลี่ยน 2 จุดในไฟล์นี้เท่านั้น (BUGS-SECRET.md BUG-1 · BUG-2) ค้นได้ด้วยคำว่า bugMode()
// ใช้ import แบบ relative เท่านั้น (vitest ไม่มี alias @/)
import { bugMode } from "./config";
import { HEADER_KEYS, type Answer, type HeaderKey } from "./answer";

export type { Answer, HeaderKey } from "./answer";
// การแปลงคำตอบ (DC-1 ถึง DC-4) อยู่ใน answer.ts · export ซ้ำที่นี่ให้เรียกจากที่เดียวได้
export { parseCents, cleanText, convertAnswer, convertCompletion, missingHeaders } from "./answer";

export type Status = "INVALID" | "ALERT" | "WARN" | "OK";
export type RuleCode = "R1" | "R2" | "R3" | "R4";

export interface RuleHit {
  rule: RuleCode;
  status: Exclude<Status, "OK">;
  /** เหตุผลที่แสดงบนหน้า /results เช่น "R1 ต่าง 2 เซนต์" · "R3 ขาด 1 ช่อง: invoice_no" */
  detail: string;
}

export interface StatusResult {
  status: Status;
  hits: RuleHit[];
  /** D = |net_c + vat_c − gross_c| · null เมื่อมีค่าใดเป็น null */
  d: number | null;
  /** M = จำนวนช่อง null ในหัวใบ 4 ช่อง */
  m: number;
  missing: HeaderKey[];
}

/** G7: INVALID > ALERT > WARN > OK */
export const STATUS_RANK: Record<Status, number> = { INVALID: 3, ALERT: 2, WARN: 1, OK: 0 };

/** R2: gross_c ≥ 1,000,000 เซนต์ (10,000.00 ดอลลาร์) */
export const R2_GROSS_C = 1_000_000;

/** เลือกสถานะที่สำคัญที่สุดตาม G7 · รายการว่าง → OK */
export function highestStatus(list: readonly Status[]): Status {
  let best: Status = "OK";
  for (const s of list) if (STATUS_RANK[s] > STATUS_RANK[best]) best = s;
  return best;
}

function cents(v: unknown): number | null {
  return typeof v === "number" && Number.isSafeInteger(v) ? v : null;
}

/** จัดรูปเงินเซนต์เป็นดอลลาร์สำหรับข้อความเหตุผล เช่น 1000000 → "10,000.00" */
function dollars(c: number): string {
  const sign = c < 0 ? "-" : "";
  const a = Math.abs(c);
  const whole = Math.trunc(a / 100).toLocaleString("en-US");
  return `${sign}${whole}.${String(a % 100).padStart(2, "0")}`;
}

/** คิดสถานะจาก answer (DESIGN.md หัวข้อ 7) พร้อมเหตุผลทุกกติกาที่เข้า */
export function evaluate(answer: Answer): StatusResult {
  const net = cents(answer.net_c);
  const vat = cents(answer.vat_c);
  const gross = cents(answer.gross_c);
  const hits: RuleHit[] = [];

  // R4 อ่านยอดรวมไม่ได้: gross_c เป็น null หรือ ≤ 0 → INVALID
  if (gross === null) {
    hits.push({ rule: "R4", status: "INVALID", detail: "R4 อ่านยอดรวมไม่ได้ (gross เป็น null)" });
  } else if (gross <= 0) {
    hits.push({ rule: "R4", status: "INVALID", detail: `R4 ยอดรวม ${gross} เซนต์ ≤ 0` });
  }

  // R1 ยอดไม่ลงตัว: ทั้ง 3 ค่าไม่เป็น null และ D > 1 → ALERT
  let d: number | null = null;
  if (net !== null && vat !== null && gross !== null) {
    d = Math.abs(net + vat - gross);
    const r1 = bugMode() ? d >= 1 : d > 1;
    if (r1) hits.push({ rule: "R1", status: "ALERT", detail: `R1 ต่าง ${d} เซนต์` });
  }

  // R2 ยอดสูง: gross_c ≥ 1,000,000 → อย่างน้อย WARN
  if (gross !== null && gross >= R2_GROSS_C) {
    hits.push({ rule: "R2", status: "WARN", detail: `R2 ยอดรวม ${dollars(gross)} ≥ ${dollars(R2_GROSS_C)}` });
  }

  // R3 ข้อมูลหัวใบไม่ครบ: M = 1 → อย่างน้อย WARN · M ≥ 2 → ALERT
  const missing = HEADER_KEYS.filter((k) => answer[k] === null || answer[k] === undefined);
  const m = missing.length;
  const r3Alert = bugMode() ? m >= 1 : m >= 2;
  if (m >= 1) {
    hits.push({ rule: "R3", status: r3Alert ? "ALERT" : "WARN", detail: `R3 ขาด ${m} ช่อง: ${missing.join(", ")}` });
  }

  // G7: เลือกระดับสูงสุด
  return { status: highestStatus(hits.map((h) => h.status)), hits, d, m, missing };
}

/** ทางลัด: คืนเฉพาะสถานะ (ใช้กับ data-status และสคริปต์วัดผล) */
export function computeStatus(answer: Answer): Status {
  return evaluate(answer).status;
}

/** ข้อความเหตุผลรวมสำหรับหน้า /results · ไม่มีกติกาใดเข้า → "" */
export function reasonText(result: StatusResult): string {
  return result.hits.map((h) => h.detail).join(" · ");
}
