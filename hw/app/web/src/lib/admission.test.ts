import { afterEach, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  admitBatch,
  capacityCheck,
  detectImageKind,
  MAX_FILE_BYTES,
  parseUrgent,
  readJpegSize,
  readPngSize,
  retryAfterSeconds,
  submitBatch,
  pendingLimit,
  validateBatch,
  type AcceptedFile,
  type IncomingFile,
} from "./admission";

// ---------- ตัวสร้างไฟล์ทดสอบ ----------
function u16be(n: number) {
  return [(n >> 8) & 0xff, n & 0xff];
}
/** JPEG ขั้นต่ำ: SOI · APP0 · COM เติมจนได้ขนาด total ไบต์พอดี · SOF0 อยู่หลัง COM (TEST-DATA.md 2.2) */
function makeJpeg(w: number, h: number, total?: number): Uint8Array {
  const soi = [0xff, 0xd8];
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00];
  const sof0 = [0xff, 0xc0, 0x00, 0x11, 0x08, ...u16be(h), ...u16be(w), 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01];
  const sos = [0xff, 0xda, 0x00, 0x0c, 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00, 0x00, 0x00];
  const eoi = [0xff, 0xd9];
  const base = soi.length + app0.length + sof0.length + sos.length + eoi.length;
  const coms: number[][] = [];
  if (total !== undefined) {
    let pad = total - base;
    if (pad < 0 || (pad > 0 && pad < 4)) throw new Error("bad total");
    while (pad > 0) {
      let seg = Math.min(pad, 65535 + 2); // FF FE + len(2) + data ≤ 65533
      if (pad - seg > 0 && pad - seg < 4) seg -= 4; // เศษน้อยกว่า 4 → ลด segment ก่อนหน้า
      coms.push([seg - 2]);
      pad -= seg;
    }
  }
  const out = new Uint8Array(total ?? base);
  let o = 0;
  const put = (a: number[]) => {
    out.set(a, o);
    o += a.length;
  };
  put(soi);
  put(app0);
  for (const [len] of coms) {
    put([0xff, 0xfe, ...u16be(len)]);
    out.fill(0x41, o, o + len - 2);
    o += len - 2;
  }
  put(sof0);
  put(sos);
  put(eoi);
  if (o !== out.length) throw new Error(`size mismatch ${o} != ${out.length}`);
  return out;
}
function makePng(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33 + 12);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  b.set([8, 2, 0, 0, 0], 24);
  return b;
}
const gif = () => new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x80, 0x02, 0x80, 0x02, 0, 0, 0]);
const bmp = () => new Uint8Array([0x42, 0x4d, 0x36, 0xc0, 0x12, 0, 0, 0, 0, 0, 0x36, 0, 0, 0]);
const txt = () => new TextEncoder().encode("hello");

const jpg = (name: string, w = 640, h = 640): IncomingFile => ({ name, bytes: makeJpeg(w, h) });
const many = (n: number, prefix = "c5_b0_t0_") =>
  Array.from({ length: n }, (_, i) => jpg(`${prefix}${String(i + 1).padStart(2, "0")}.jpg`));

afterEach(() => {
  delete process.env.BUG_MODE;
});

// ---------- G1 ----------
describe("G1 ขนาดชุด 1–30", () => {
  it("0 ไฟล์ → 400 G1", () => {
    const r = validateBatch([], false);
    expect(r.ok).toBe(false);
    if (!r.ok) expect([r.status, r.rule]).toEqual([400, "G1"]);
  });
  it.each([1, 2, 29, 30])("%i ไฟล์ → รับ", (n) => {
    const r = validateBatch(many(n), false);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.files).toHaveLength(n);
  });
  it("31 ไฟล์ → 400 G1", () => {
    const r = validateBatch(many(31), false);
    expect(r).toMatchObject({ ok: false, status: 400, rule: "G1" });
  });
});

// ---------- G2 ----------
describe("G2 ขนาดและชนิดไฟล์", () => {
  it("ตัวสร้าง JPEG ได้ขนาดพอดีทุกไบต์", () => {
    expect(makeJpeg(640, 640, 5_242_880).length).toBe(5_242_880);
    expect(MAX_FILE_BYTES).toBe(5_242_880);
  });
  it("5,242,879 ไบต์ → รับ และอ่าน SOF หลัง COM ราว 5 MB ได้ 640×640", () => {
    const r = validateBatch([{ name: "c5_b0_t0_5242879.jpg", bytes: makeJpeg(640, 640, 5_242_879) }], false);
    expect(r.ok).toBe(true);
    if (r.ok) expect([r.files[0].width, r.files[0].height]).toEqual([640, 640]);
  });
  it("5,242,880 ไบต์ (5 MB พอดี) → รับ", () => {
    const r = validateBatch([{ name: "c5_b0_t0_5242880.jpg", bytes: makeJpeg(640, 640, 5_242_880) }], false);
    expect(r.ok).toBe(true);
    if (r.ok) expect([r.files[0].width, r.files[0].height]).toEqual([640, 640]);
  });
  it("5,242,881 ไบต์ (เกิน 1 ไบต์) → 400 G2", () => {
    const r = validateBatch([{ name: "c5_b0_t0_5242881.jpg", bytes: makeJpeg(640, 640, 5_242_881) }], false);
    expect(r).toMatchObject({ ok: false, status: 400, rule: "G2" });
  });
  it("ชุดผสม 3 ถูก + 1 เกินขนาด → ปฏิเสธทั้งชุด (TC-G2-10)", () => {
    const r = validateBatch(
      [...many(3), { name: "c5_b0_t0_5242881.jpg", bytes: makeJpeg(640, 640, 5_242_881) }],
      false,
    );
    expect(r).toMatchObject({ ok: false, rule: "G2" });
  });
  it("magic bytes: JPEG FF D8 · PNG 89 50 4E 47 · อื่นเป็น null", () => {
    expect(detectImageKind(makeJpeg(10, 10))).toBe("jpeg");
    expect(detectImageKind(makePng(10, 10))).toBe("png");
    expect(detectImageKind(gif())).toBeNull();
    expect(detectImageKind(bmp())).toBeNull();
    expect(detectImageKind(txt())).toBeNull();
    expect(detectImageKind(new Uint8Array())).toBeNull();
  });
  it("PNG 640×640 → รับ อ่านขนาดจาก IHDR", () => {
    const r = validateBatch([{ name: "c5_b0_t0.png", bytes: makePng(640, 640) }], false);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.files[0]).toMatchObject({ kind: "png", width: 640, height: 640 });
  });
  it.each([
    ["c5_b0_t0.gif", gif()],
    ["c5_b0_t0.bmp", bmp()],
    ["notes.txt", txt()],
    ["c5_b0_t0_fake.jpg", gif()],
    ["c5_b0_t0_empty.jpg", new Uint8Array()],
  ])("%s → 400 G2", (name, bytes) => {
    expect(validateBatch([{ name, bytes }], false)).toMatchObject({ ok: false, status: 400, rule: "G2" });
  });
  it("JPEG ที่ไม่มี SOF → 400 G2 (อ่านขนาดไม่ได้)", () => {
    expect(validateBatch([{ name: "x.jpg", bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) }], false)).toMatchObject({
      ok: false,
      rule: "G2",
    });
  });
  it("อ่านกว้าง/สูงจาก header จริง ไม่สลับกัน (640×319 · 319×640)", () => {
    expect(readJpegSize(makeJpeg(640, 319))).toEqual({ width: 640, height: 319 });
    expect(readJpegSize(makeJpeg(319, 640))).toEqual({ width: 319, height: 640 });
    expect(readPngSize(makePng(1920, 1080))).toEqual({ width: 1920, height: 1080 });
  });
});

// ---------- G3 + BUG-3 ----------
describe("G3 ชุดด่วนไม่เกิน 5", () => {
  it.each([4, 5])("ด่วน %i → รับ", (n) => {
    expect(validateBatch(many(n, "c5_b0_t0_u"), true).ok).toBe(true);
  });
  it("ด่วน 6 → 400 G3", () => {
    expect(validateBatch(many(6, "c5_b0_t0_u"), true)).toMatchObject({ ok: false, status: 400, rule: "G3" });
  });
  it("ไม่ด่วน 6 → รับ (TC-G3-4)", () => {
    expect(validateBatch(many(6, "c5_b0_t0_u"), false).ok).toBe(true);
  });
  it("ตรวจ G3 ก่อน G2: ด่วน 6 ที่มีไฟล์ผิดชนิด → G3", () => {
    const files = [...many(5), { name: "notes.txt", bytes: txt() }];
    expect(validateBatch(files, true)).toMatchObject({ rule: "G3" });
  });
  it("BUG_MODE=1 ไม่เปลี่ยน G3: ด่วน 6 ยังถูกปฏิเสธ", () => {
    process.env.BUG_MODE = "1";
    expect(validateBatch(many(6), true)).toMatchObject({ ok: false, rule: "G3" });
  });
  it("parseUrgent", () => {
    expect(["true", "1", "on", "TRUE"].map(parseUrgent)).toEqual([true, true, true, true]);
    expect(["false", "0", "", null, undefined].map(parseUrgent)).toEqual([false, false, false, false, false]);
  });
});

// ---------- G6 ----------
describe("G6 เพดาน 429 · Retry-After", () => {
  it("P+n 199 / 200 → รับ · 201 → 429 Retry-After 60", () => {
    expect(capacityCheck(170, 29, false)).toBeNull(); // 199
    expect(capacityCheck(199, 1, false)).toBeNull(); // 200
    expect(capacityCheck(200, 1, false)).toEqual({ retryAfter: 60 }); // 201
  });
  it("ตัวอย่างเพิ่ม: 209 → 120 · 230 → 240 · 208 → 60 · 216 → 120 · 217 → 180", () => {
    expect(retryAfterSeconds(200, 9)).toBe(120);
    expect(retryAfterSeconds(200, 30)).toBe(240);
    expect(retryAfterSeconds(200, 8)).toBe(60);
    expect(retryAfterSeconds(186, 30)).toBe(120);
    expect(retryAfterSeconds(187, 30)).toBe(180);
  });
  it("BUG-3 (BUG_MODE=1): เพดานรับ 201 · 202 ได้ 429 · Retry-After คิดจาก 200 เสมอ", () => {
    process.env.BUG_MODE = "1";
    expect(pendingLimit()).toBe(201);
    expect(capacityCheck(200, 1, false)).toBeNull(); // 201 รับ
    expect(capacityCheck(200, 2, false)).toEqual({ retryAfter: 60 }); // 202
    expect(capacityCheck(200, 9, false)).toEqual({ retryAfter: 120 }); // 209 → ⌈9/8⌉×60
    process.env.BUG_MODE = "0";
    expect(pendingLimit()).toBe(200);
  });
  it("ชุดด่วนไม่ถูกปฏิเสธแม้ P = 200", () => {
    expect(capacityCheck(200, 5, true)).toBeNull();
  });
});

// ---------- ทรานแซกชันกับ client ปลอม ----------
type Call = { sql: string; params: unknown[] };
function fakeClient(p: number) {
  const calls: Call[] = [];
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (/count\(\*\)/.test(sql)) return { rows: [{ p }] };
      if (/INSERT INTO batches/.test(sql)) return { rows: [{ id: "b-1" }] };
      return { rows: [] };
    },
  };
  return { client: client as any, calls };
}
const accepted = (n: number): AcceptedFile[] =>
  many(n).map((f) => ({ ...f, kind: "jpeg", width: 640, height: 319 }));

describe("admitBatch / submitBatch", () => {
  const who = { userId: 1, unit: "U1" };

  it("ล็อก advisory 6006 ก่อนนับ P · ชุดปกติ P+n=200 → INSERT batches + items QUEUED ครบ พร้อม width/height", async () => {
    const { client, calls } = fakeClient(199);
    const r = await admitBatch(client, who, accepted(1), false);
    expect(r).toEqual({ status: 201, batchId: "b-1", n: 1 });
    expect(calls[0].sql).toMatch(/pg_advisory_xact_lock/);
    expect(calls[0].params).toEqual([6006]);
    expect(calls[1].sql).toMatch(/urgent = false AND status IN \('QUEUED','PROCESSING'\)/);
    expect(calls[2].params).toEqual([1, "U1", false, 1]);
    const item = calls[3];
    expect(item.sql).toMatch(/'QUEUED'/);
    expect(item.params[3]).toBe("c5_b0_t0_01.jpg");
    expect(Buffer.isBuffer(item.params[4])).toBe(true);
    expect(item.params.slice(5)).toEqual([640, 319]);
  });

  it("ชุดปกติ P+n=201 → 429 Retry-After 60 และไม่ INSERT", async () => {
    const { client, calls } = fakeClient(200);
    const r = await admitBatch(client, who, accepted(1), false);
    expect(r).toEqual({ status: 429, retryAfter: 60, p: 200 });
    expect(calls.some((c) => /INSERT/.test(c.sql))).toBe(false);
  });

  it("ชุดด่วนไม่นับ P · INSERT items urgent=true ทุกแถว", async () => {
    const { client, calls } = fakeClient(200);
    const r = await admitBatch(client, who, accepted(5), true);
    expect(r.status).toBe(201);
    expect(calls.some((c) => /count\(\*\)/.test(c.sql))).toBe(false);
    const items = calls.filter((c) => /INSERT INTO items/.test(c.sql));
    expect(items).toHaveLength(5);
    expect(items.every((c) => c.params[2] === true)).toBe(true);
  });

  it("submitBatch: 429 ทำให้ tx ROLLBACK (fn throw) แล้วคืน 429", async () => {
    const { client } = fakeClient(200);
    let committed = false;
    const tx = async <T,>(fn: (c: any) => Promise<T>) => {
      const r = await fn(client);
      committed = true;
      return r;
    };
    const r = await submitBatch(tx, who, many(1), false);
    expect(r).toMatchObject({ status: 429, retryAfter: 60 });
    expect(committed).toBe(false);
  });

  it("submitBatch: ผิด G1 ไม่เปิดทรานแซกชันเลย", async () => {
    let opened = false;
    const tx = async <T,>(_fn: (c: any) => Promise<T>): Promise<T> => {
      opened = true;
      throw new Error("ไม่ควรถูกเรียก");
    };
    expect(await submitBatch(tx, who, many(31), false)).toMatchObject({ status: 400, rule: "G1" });
    expect(opened).toBe(false);
  });
});

describe("route POST /api/batches", () => {
  it("มีไฟล์ route และ export POST ที่ใช้ submitBatch + Retry-After", () => {
    const p = join(__dirname, "..", "app", "api", "batches", "route.ts");
    expect(existsSync(p)).toBe(true);
    const src = readFileSync(p, "utf8");
    expect(src).toMatch(/export async function POST\(/);
    expect(src).toMatch(/submitBatch/);
    expect(src).toMatch(/"Retry-After"/);
  });
});
