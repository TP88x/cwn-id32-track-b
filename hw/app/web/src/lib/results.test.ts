// B06 · เหตุผลของสถานะ (US-22) · ตรวจเหตุผลแก้ผล (BR-G8) · รูปแบบยอดเงิน
import { describe, expect, it } from "vitest";
import { checkOverrideInput, formatCents, reasonsFor, toAnswer } from "./results";

const base = { invoice_no: "MOCK", invoice_date: "MOCK", seller: "MOCK", client: "MOCK", net_c: 10000, vat_c: 700, gross_c: 10700, conf_pct: 90 };
const rs = (over: Partial<typeof base> | Record<string, unknown>) =>
  reasonsFor({ status: "OK", answer: toAnswer({ ...base, ...over }), error: null, attempts: 1 }).map((r) => `${r.rule}:${r.detail}`);

describe("reasonsFor", () => {
  it("OK ไม่ติดกติกา", () => expect(rs({})[0]).toMatch(/^-:ไม่ติดกติกาใด · D = 0 เซนต์/));
  it("R1 ต่าง 2 เซนต์ ทั้งเกินและขาด", () => {
    expect(rs({ gross_c: 10702 })).toContain("R1:R1 ต่าง 2 เซนต์ (net + vat ขาด gross)");
    expect(rs({ gross_c: 10698 })).toContain("R1:R1 ต่าง 2 เซนต์ (net + vat เกิน gross)");
    expect(rs({ gross_c: 10701 }).some((x) => x.startsWith("R1"))).toBe(false);
  });
  it("R2 ที่ 1,000,000 เซนต์", () => {
    expect(rs({ net_c: 934579, vat_c: 65421, gross_c: 1000000 }).some((x) => x.startsWith("R2:R2 ยอดรวม $ 10 000,00"))).toBe(true);
    expect(rs({ net_c: 934578, vat_c: 65421, gross_c: 999999 }).some((x) => x.startsWith("R2"))).toBe(false);
  });
  it("R3 ขาด 1 และ 2 ช่อง", () => {
    expect(rs({ invoice_no: null })).toContain("R3:R3 ขาด 1 ช่อง: invoice_no");
    expect(rs({ invoice_no: null, invoice_date: "" })).toContain("R3:R3 ขาด 2 ช่อง: invoice_no, invoice_date");
  });
  it("R4 gross null หรือ ≤ 0", () => {
    expect(rs({ gross_c: null })[0]).toBe("R4:R4 อ่านยอดรวม (gross) ไม่ได้");
    expect(rs({ net_c: 0, vat_c: 0, gross_c: 0 })[0]).toMatch(/^R4:/);
  });
  it("ERROR ไม่มี answer", () => {
    const r = reasonsFor({ status: "ERROR", answer: null, error: "HTTP 500", attempts: 3 });
    expect(r[0].detail).toContain("3 ครั้ง");
  });
});

describe("checkOverrideInput (BR-G8)", () => {
  it("9 / 10 / 11 ตัวอักษรหลังตัดช่องว่าง", () => {
    expect(checkOverrideInput({ status: "OK", reason: "  123456789  " }).ok).toBe(false);
    expect(checkOverrideInput({ status: "OK", reason: " 1234567890 " }).ok).toBe(true);
    expect(checkOverrideInput({ status: "WARN", reason: "ตรวจแล้วถูกต้อง" }).ok).toBe(true);
  });
  it("สถานะใหม่ต้องเป็น OK WARN ALERT INVALID", () => {
    expect(checkOverrideInput({ status: "ERROR", reason: "1234567890" }).ok).toBe(false);
    expect(checkOverrideInput({ status: "QUEUED", reason: "1234567890" }).ok).toBe(false);
  });
});

describe("formatCents", () => {
  it("รูปแบบเดียวกับใบ", () => {
    expect(formatCents(882567)).toBe("$ 8 825,67");
    expect(formatCents(10700)).toBe("$ 107,00");
    expect(formatCents(1000000)).toBe("$ 10 000,00");
    expect(formatCents(null)).toBe("-");
  });
});
