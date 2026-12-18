import { describe, expect, it } from "vitest";
import {
  cleanText, confPct, convertAnswer, convertCompletion, grossValueSpan, parseCents, parseModelJson, selectGrossTokens,
} from "./answer";

describe("DC-1 parseCents (จำนวนเต็มจากข้อความ)", () => {
  it.each([
    ["$ 192,81", 19281],
    ["$ 8 825,67", 882567],
    ["$ 1,005", 101], // ปัดครึ่งขึ้น
    ["$ 1,004", 100],
    ["$ 1,0049", 100],
    ["$ 0,00", 0],
    ["$ 0,01", 1],
    ["$ 7,00", 700],
    ["$ 100,00", 10000],
    ["$ 9 345,79", 934579],
    ["$ 9 999,99", 999999],
    ["$ 10 000,00", 1000000],
    ["$ 10 000,01", 1000001],
    ["$ 1 234 567,89", 123456789],
    ["$ -5,00", -500],
    ["$\u00a01\u00a0000,5", 100050],
    ["$ 12", 1200],
    ["$ 12,", 1200],
    ["$ ,5", 50],
    ["$ 0,295", 30], // float จะได้ 29.4999… → ต้องได้ 30
    ["$ 1,115", 112],
  ])("%j → %d", (s, c) => {
    expect(parseCents(s)).toBe(c);
  });

  it.each([["abc"], [""], ["$"], ["$ ,"], ["$ 1,234,56"], ["$ 1.234,56"], ["12a"], ["--1"], [null], [undefined], [{}], [true]])(
    "%j → null",
    (s) => {
      expect(parseCents(s)).toBeNull();
    },
  );

  it("ใหญ่เกิน safe integer → null · ไม่คืน -0", () => {
    expect(parseCents("$ 999999999999999999,00")).toBeNull();
    expect(Object.is(parseCents("$ -0,00"), 0)).toBe(true);
  });
});

describe("DC-2 cleanText", () => {
  it("ตัดช่องว่างหัวท้าย · ว่างหรือ null → null", () => {
    expect(cleanText("  40378170 ")).toBe("40378170");
    expect(cleanText("")).toBeNull();
    expect(cleanText("   ")).toBeNull();
    expect(cleanText(null)).toBeNull();
    expect(cleanText(40378170)).toBe("40378170");
    expect(cleanText({})).toBeNull();
  });
});

// แบ่ง token แบบที่ vLLM ส่งคืน (logprobs.content[*])
function tokens(parts: Array<[string, number]>) {
  return parts.map(([token, logprob]) => ({ token, logprob, top_logprobs: [{ token, logprob }] }));
}
const TEXT =
  '{"invoice_no": "40378170", "invoice_date": "10/15/2012", "seller": "Patel, Thompson and Montgomery", "client": "Jackson, Odonnell and Jackson", "net": "$ 8 250,00", "vat": "$ 575,67", "gross": "$ 8 825,67"}';
const PREFIX = TEXT.slice(0, TEXT.indexOf('"gross"'));
const LP = tokens([
  [PREFIX, -0.5], // ไม่นับ
  ['"gross', -0.3], // ไม่นับ
  ['": "', -0.2], // ไม่นับ (มีแต่คำพูดเปิด)
  ["$", -0.04],
  [" 8", -0.03],
  [" 825", -0.02],
  [",67", -0.0098],
  ['"}', -0.7], // ไม่นับ (คำพูดปิด)
]);

describe("DC-3 conf_pct จาก logprobs ของค่า gross", () => {
  it("ช่วงของค่า gross = เฉพาะตัวอักษรในเครื่องหมายคำพูด", () => {
    const span = grossValueSpan(TEXT)!;
    expect(TEXT.slice(span.start, span.end)).toBe("$ 8 825,67");
    const n = grossValueSpan('{"gross" :  null}')!;
    expect('{"gross" :  null}'.slice(n.start, n.end)).toBe("null");
    expect(grossValueSpan('{"gross": "a\\"b"}')).toEqual({ start: 11, end: 15 });
    expect(grossValueSpan('{"net": "1"}')).toBeNull();
  });

  it("เลือก token ที่ทับช่วงตามลำดับ · Σ = −0.0998 → 90", () => {
    const picked = selectGrossTokens(LP);
    expect(picked.map((t) => t.token)).toEqual(["$", " 8", " 825", ",67"]);
    expect(picked.every((t) => Object.keys(t).join() === "token,logprob")).toBe(true);
    expect(confPct(picked)).toBe(90);
  });

  it("token ที่คร่อมขอบ (มีคำพูดปนกับค่า) ถูกนับ", () => {
    const lp = tokens([[PREFIX + '"gross": "$', -0.1], [" 8 825,67", -0.2], ['"}', -5]]);
    expect(selectGrossTokens(lp).map((t) => t.token)).toEqual([PREFIX + '"gross": "$', " 8 825,67"]);
    expect(confPct(selectGrossTokens(lp))).toBe(Math.floor(Math.exp(-0.3) * 100));
  });

  it("gross = null ใช้ token ของคำว่า null", () => {
    const lp = tokens([['{"gross": ', -1], ["null", -0.6931471805599453], ["}", -1]]);
    expect(selectGrossTokens(lp).map((t) => t.token)).toEqual(["null"]);
    expect(confPct(selectGrossTokens(lp))).toBe(50);
  });

  it("ขอบเขต 0–100 · ไม่มี logprobs → 0", () => {
    expect(confPct([{ token: "x", logprob: 0 }])).toBe(100);
    expect(confPct([{ token: "x", logprob: 0.5 }])).toBe(100);
    expect(confPct([{ token: "x", logprob: -1000 }])).toBe(0);
    expect(confPct([])).toBe(0);
    expect(selectGrossTokens(undefined)).toEqual([]);
  });
});

describe("DC-4 + convertAnswer", () => {
  it("ตัวอย่างที่ 1 ของโจทย์ข้อหัวข้อ 4", () => {
    const r = convertAnswer(TEXT, LP, 96);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.answer).toEqual({
      invoice_no: "40378170", invoice_date: "10/15/2012",
      seller: "Patel, Thompson and Montgomery", client: "Jackson, Odonnell and Jackson",
      net_c: 825000, vat_c: 57567, gross_c: 882567, conf_pct: 90,
    });
    expect(Object.keys(r.answer)).toEqual([
      "invoice_no", "invoice_date", "seller", "client", "net_c", "vat_c", "gross_c", "conf_pct",
    ]);
    expect(r.raw.text).toBe(TEXT);
    expect(r.raw.completion_tokens).toBe(96);
    expect(r.raw.logprobs.map((t) => t.token)).toEqual(["$", " 8", " 825", ",67"]);
  });

  it("ตัวอย่างที่ 2: ช่อง null และข้อความว่าง", () => {
    const text = JSON.stringify({
      invoice_no: "61356291", invoice_date: null, seller: "Chapman, Kim and Green", client: " ",
      net: "$ 192,81", vat: "$ 19,28", gross: null,
    });
    const r = convertAnswer(text);
    expect(r.ok && r.answer).toEqual({
      invoice_no: "61356291", invoice_date: null, seller: "Chapman, Kim and Green", client: null,
      net_c: 19281, vat_c: 1928, gross_c: null, conf_pct: 0,
    });
  });

  it.each([
    ["I cannot read"],
    [""],
    ["[1,2]"],
    ["null"],
    ['{"invoice_no": "1"}'],
    ['{"invoice_no":"1","invoice_date":"d","seller":"s","client":"c","net":"$ 1,00","vat":"$ 0,00"}'],
  ])("TC-DC-4 %j → ล้มเหลว", (text) => {
    const r = convertAnswer(text);
    expect(r.ok).toBe(false);
    expect(r.raw.text).toBe(text);
  });

  it("ไม่ใช่ข้อความ → ล้มเหลว · parseModelJson ยอมให้ค่าเป็น null แต่ต้องมีกุญแจครบ", () => {
    expect(convertAnswer(undefined).ok).toBe(false);
    const all = '{"invoice_no":null,"invoice_date":null,"seller":null,"client":null,"net":null,"vat":null,"gross":null}';
    expect(parseModelJson(all)).not.toBeNull();
  });

  it("convertCompletion รับ body ของ /v1/chat/completions", () => {
    const body = {
      choices: [{ index: 0, message: { role: "assistant", content: TEXT }, logprobs: { content: LP }, finish_reason: "stop" }],
      usage: { prompt_tokens: 1187, completion_tokens: 96, total_tokens: 1283 },
    };
    const r = convertCompletion(body);
    expect(r.ok && r.answer.gross_c).toBe(882567);
    expect(r.ok && r.answer.conf_pct).toBe(90);
    expect(r.raw.completion_tokens).toBe(96);
    expect(convertCompletion({ choices: [] }).ok).toBe(false);
    expect(convertCompletion(null).ok).toBe(false);
  });
});
