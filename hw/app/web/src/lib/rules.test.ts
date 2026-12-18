import { afterEach, describe, expect, it } from "vitest";
import { computeStatus, evaluate, highestStatus, reasonText, type Answer, type Status } from "./rules";
import { convertAnswer } from "./answer";

// จำลองคำตอบตามรูปแบบชื่อไฟล์ของ mock (โจทย์ข้อหัวข้อ 4 · TEST-DATA.md 1.1)
// ยอดเงินเป็นข้อความแบบ Dataset แล้วแปลงกลับด้วย DC-1 ผ่าน convertAnswer (ทดสอบทั้งเส้นทาง)
function money(c: number): string {
  const whole = String(Math.trunc(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `$ ${whole},${String(c % 100).padStart(2, "0")}`;
}
function fromName(name: string): Answer {
  const m = /^n(\d+)_v(\d+)_g(\d+)_m(\d+)/.exec(name) ?? ["", "10000", "700", "10700", "0"];
  const [net, vat, gross, miss] = m.slice(1).map(Number);
  const keys = ["invoice_no", "invoice_date", "seller", "client"] as const;
  const obj: Record<string, string | null> = {};
  keys.forEach((k, i) => (obj[k] = i < miss ? null : "MOCK"));
  obj.net = money(net);
  obj.vat = money(vat);
  obj.gross = gross === 0 ? null : money(gross);
  const r = convertAnswer(JSON.stringify(obj));
  if (!r.ok) throw new Error(r.error);
  return r.answer;
}
function ans(p: Partial<Answer>): Answer {
  return {
    invoice_no: "1", invoice_date: "1/1/2020", seller: "S", client: "C",
    net_c: 10000, vat_c: 700, gross_c: 10700, conf_pct: 90, ...p,
  };
}

type Row = [id: string, file: string, ok: Status, bug: Status];
// คอลัมน์สุดท้าย = ผลที่คาดเมื่อ BUG_MODE=1 (BUGS-SECRET.md BUG-1 · BUG-2)
const CASES: Row[] = [
  ["TC-R1-1", "n10000_v700_g10700_m0.jpg", "OK", "OK"],
  ["TC-R1-2", "n10000_v700_g10701_m0.jpg", "OK", "ALERT"], // BUG-1
  ["TC-R1-3", "n10000_v700_g10702_m0.jpg", "ALERT", "ALERT"],
  ["TC-R1-4", "n10000_v700_g10698_m0.jpg", "ALERT", "ALERT"],
  ["TC-R2-1", "n934579_v65420_g999999_m0.jpg", "OK", "OK"],
  ["TC-R2-2", "n934579_v65421_g1000000_m0.jpg", "WARN", "WARN"],
  ["TC-R2-3", "n934579_v65422_g1000001_m0.jpg", "WARN", "WARN"],
  ["TC-R3-1", "n10000_v700_g10700_m0_r3.jpg", "OK", "OK"],
  ["TC-R3-2", "n10000_v700_g10700_m1.jpg", "WARN", "ALERT"], // BUG-2
  ["TC-R3-3", "n10000_v700_g10700_m2.jpg", "ALERT", "ALERT"],
  ["TC-R4-1", "n0_v0_g0_m0.jpg", "INVALID", "INVALID"],
  ["TC-R4-2", "n1_v0_g1_m0.jpg", "OK", "OK"],
  ["TC-R4-3", "n2_v0_g2_m0.jpg", "OK", "OK"],
  ["TC-PRI-1", "n934579_v65421_g1000000_m2.jpg", "ALERT", "ALERT"],
  ["TC-PRI-2", "n10000_v700_g0_m2.jpg", "INVALID", "INVALID"],
  ["TC-G7-3", "n10000_v700_g10702_m1.jpg", "ALERT", "ALERT"],
  ["TC-G7-4", "n934579_v65421_g1000000_m1.jpg", "WARN", "ALERT"], // BUG-2
  ["TC-G7-5", "n0_v0_g0_m4.jpg", "INVALID", "INVALID"],
  ["TC-MOCK-1", "scan.jpg", "OK", "OK"],
];

const saved = process.env.BUG_MODE;
afterEach(() => {
  if (saved === undefined) delete process.env.BUG_MODE;
  else process.env.BUG_MODE = saved;
});

describe("BUG_MODE=0 · ผลถูกทุกค่าขอบ (TEST-DATA.md หัวข้อ 2)", () => {
  it.each(CASES)("%s %s → %s", (_id, file, ok) => {
    process.env.BUG_MODE = "0";
    expect(computeStatus(fromName(file))).toBe(ok);
  });

  it("ไม่ตั้ง BUG_MODE = ทำงานถูก", () => {
    delete process.env.BUG_MODE;
    expect(computeStatus(fromName("n10000_v700_g10701_m0.jpg"))).toBe("OK");
    expect(computeStatus(fromName("n10000_v700_g10700_m1.jpg"))).toBe("WARN");
  });

  it("TC-R4-U1 gross_c = 0 → INVALID · TC-R4-U2 gross_c = −500 → INVALID", () => {
    expect(computeStatus(ans({ net_c: 0, vat_c: 0, gross_c: 0 }))).toBe("INVALID");
    const r = convertAnswer(JSON.stringify({
      invoice_no: "1", invoice_date: "d", seller: "s", client: "c", net: "$ -5,00", vat: "$ 0,00", gross: "$ -5,00",
    }));
    expect(r.ok && r.answer.gross_c).toBe(-500);
    if (r.ok) expect(computeStatus(r.answer)).toBe("INVALID");
    expect(computeStatus(ans({ gross_c: -500 }))).toBe("INVALID");
  });

  it("TC-R1-U1 net_c = null → ไม่ตรวจ R1", () => {
    expect(computeStatus(ans({ net_c: null, vat_c: 700, gross_c: 10702 }))).toBe("OK");
    expect(computeStatus(ans({ vat_c: null, gross_c: 99999 }))).toBe("OK");
  });

  it("R3 นับข้อความว่างที่แปลงแล้วเป็น null · M = 3 และ 4 → ALERT", () => {
    expect(computeStatus(ans({ seller: null, client: null, invoice_no: null }))).toBe("ALERT");
    expect(computeStatus(ans({ seller: null, client: null, invoice_no: null, invoice_date: null }))).toBe("ALERT");
    expect(computeStatus(ans({ client: null }))).toBe("WARN");
  });

  it("เหตุผลบนหน้า /results", () => {
    const r = evaluate(fromName("n10000_v700_g10702_m1.jpg"));
    expect(r.d).toBe(2);
    expect(r.m).toBe(1);
    expect(r.missing).toEqual(["invoice_no"]);
    expect(r.hits.map((h) => h.rule)).toEqual(["R1", "R3"]);
    expect(reasonText(r)).toContain("R1 ต่าง 2 เซนต์");
    expect(reasonText(r)).toContain("R3 ขาด 1 ช่อง: invoice_no");
    expect(evaluate(fromName("n10000_v700_g0_m2.jpg")).d).toBeNull();
    expect(evaluate(fromName("scan.jpg")).hits).toEqual([]);
    expect(reasonText(evaluate(fromName("n934579_v65421_g1000000_m0.jpg")))).toContain("10,000.00");
  });

  it("G7 highestStatus", () => {
    expect(highestStatus([])).toBe("OK");
    expect(highestStatus(["WARN", "ALERT", "OK"])).toBe("ALERT");
    expect(highestStatus(["ALERT", "INVALID", "WARN"])).toBe("INVALID");
  });
});

describe("BUG_MODE=1 · ผิดเฉพาะ BUG-1 (D = 1) และ BUG-2 (M = 1)", () => {
  it.each(CASES)("%s %s → %s/%s", (_id, file, _ok, bug) => {
    process.env.BUG_MODE = "1";
    expect(computeStatus(fromName(file))).toBe(bug);
  });

  it("ต่างจาก BUG_MODE=0 เพียง TC-R1-2 · TC-R3-2 · TC-G7-4", () => {
    const diff = CASES.filter(([, , ok, bug]) => ok !== bug).map(([id]) => id);
    expect(diff).toEqual(["TC-R1-2", "TC-R3-2", "TC-G7-4"]);
  });

  it("R2 · R4 ไม่เปลี่ยน", () => {
    process.env.BUG_MODE = "1";
    expect(computeStatus(ans({ net_c: 934579, vat_c: 65420, gross_c: 999999 }))).toBe("OK");
    expect(computeStatus(ans({ net_c: 1, vat_c: 0, gross_c: 1 }))).toBe("OK");
    expect(computeStatus(ans({ net_c: 0, vat_c: 0, gross_c: 0 }))).toBe("INVALID");
  });
});
