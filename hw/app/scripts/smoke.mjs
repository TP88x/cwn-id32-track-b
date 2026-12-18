// B13 · smoke test V1–V16 ของ InvoiceFlow (README "ข้อกำหนดของเว็บเพื่อการตรวจ" ข้อ 5 · DESIGN.md 11.5 · TEST-DATA.md)
// รันกับเว็บโหมดจำลองที่เปิดอยู่ (docker compose up -d --build) · ใช้ Node 20+ (fetch · FormData · Blob) ไม่มี dependency
// ตรวจค่าจาก HTML ที่เซิร์ฟเวอร์เรนเดอร์ (data-testid / data-*) เหมือนชุด Playwright ของผู้สอน + API ตรง
//
// env: BASE_URL (ค่าเริ่มต้น http://127.0.0.1:3430) · TEST_KEY (hw-test-key) · SMOKE_ONLY="V1,V2,..." · SMOKE_OUT=ไฟล์ JSON ผล
//      SMOKE_EXPECT=bug → โหมด V17: รายงานกติกาที่ไม่ผ่าน (R1–R4 · G3–G6) และ exit 0 เมื่อไม่ผ่าน ≥ 3 กติกา
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, statSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const APP = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3430").replace(/\/+$/, "");
const TEST_KEY = process.env.TEST_KEY ?? "hw-test-key";
const PASS = "Hw-test-pass";
const TAG = "hw-32b-xp4xcb";
const ONLY = (process.env.SMOKE_ONLY ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const EXPECT_BUG = process.env.SMOKE_EXPECT === "bug";

// ภาพฐาน 64×64 ขาว (JPEG q90 · PNG) · mock ตอบจากชื่อไฟล์เท่านั้น (TEST-DATA.md 1)
const JPEG = Buffer.from(
  "/9j/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCABAAEADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKpgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//9k=",
  "base64",
);
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAeklEQVRogdXOQREAAAyDMPybZiL62BEFwTiMwziMwziMwziMwziMwziMwziMwziMwziMwziMwziMwziMwziMwziMwziMwziMwziMwziMwziMwziMwziMwziMwziMwziMwziMwziMwziMwziMwziMwziMwziMwzi+A6sDylPSwurF5TQAAAAASUVORK5CYII=",
  "base64",
);
/** JPEG ขนาดตรงตัว: ภาพฐานแล้วต่อ 0x00 หลัง EOI */
const padded = (size) => Buffer.concat([JPEG, Buffer.alloc(size - JPEG.length)]);
const jpg = (name, bytes = JPEG) => ({ name, bytes });
const OKN = "n10000_v700_g10700_m0";

// ───────────────────────── HTTP ─────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function http(path, { cookie, method = "GET", body, headers = {}, redirect = "manual" } = {}) {
  const h = { ...headers };
  if (cookie) h.cookie = cookie;
  const res = await fetch(BASE + path, { method, body, headers: h, redirect });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, headers: res.headers, text, json };
}

const testHdr = { "X-Test-Key": TEST_KEY, "Content-Type": "application/json" };
async function reset() {
  const r = await http("/api/test/reset", { method: "POST", headers: testHdr, body: "{}" });
  if (r.status !== 200) throw new Error(`reset ${r.status} ${r.text}`);
}
async function pause(paused) {
  const r = await http("/api/test/dispatcher", { method: "POST", headers: testHdr, body: JSON.stringify({ paused }) });
  if (r.status !== 200) throw new Error(`dispatcher ${r.status} ${r.text}`);
}

const cookies = {};
async function login(username, password = PASS) {
  const r = await http("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  const sc = r.headers.get("set-cookie") ?? "";
  return { status: r.status, cookie: sc.split(";")[0], json: r.json };
}
async function as(user) {
  if (!cookies[user]) {
    const r = await login(user);
    if (r.status !== 200) throw new Error(`login ${user} → ${r.status}`);
    cookies[user] = r.cookie;
  }
  return cookies[user];
}

async function submit(user, files, urgent = false) {
  const fd = new FormData();
  for (const f of files) fd.append("files[]", new Blob([f.bytes]), f.name);
  fd.append("urgent", urgent ? "true" : "false");
  return http("/api/batches", { cookie: await as(user), method: "POST", body: fd });
}

// ───────────────────────── อ่าน data-* จาก HTML ─────────────────────────
function decode(s) {
  return s.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
function attrs(tag) {
  const o = {};
  for (const m of tag.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:="([^"]*)")?/g)) o[m[1]] = m[2] === undefined ? "" : decode(m[2]);
  return o;
}
/** ทุก element ที่มี data-testid = id */
function byTestId(html, id) {
  const out = [];
  for (const m of html.matchAll(/<[a-z]+\s[^>]*data-testid="([^"]+)"[^>]*>/g)) if (m[1] === id) out.push(attrs(m[0]));
  return out;
}
function textOf(html, id) {
  const m = new RegExp(`data-testid="${id}"[^>]*>([^<]*)<`).exec(html);
  return m ? decode(m[1]) : null;
}
async function page(user, path) {
  return http(path, { cookie: user ? await as(user) : undefined });
}
async function rows(user = "reviewer1") {
  const r = await page(user, "/results");
  return byTestId(r.text, "result-row");
}
const isFinal = (s) => ["OK", "WARN", "ALERT", "INVALID", "ERROR"].includes(s);

/** รอจนทุกรายการได้สถานะสุดท้าย (อ่านจาก /api/results ของ reviewer1) · คืนเวลา ms */
async function waitFinal(timeoutMs = 60_000, expectN = null) {
  const t0 = Date.now();
  for (;;) {
    const r = await http("/api/results", { cookie: await as("reviewer1") });
    const list = r.json?.rows ?? [];
    if ((expectN === null || list.length === expectN) && list.every((x) => isFinal(x.status))) return Date.now() - t0;
    if (Date.now() - t0 > timeoutMs) {
      const pend = list.filter((x) => !isFinal(x.status)).length;
      throw new Error(`ยังไม่ได้สถานะสุดท้าย ${pend}/${list.length} รายการหลัง ${timeoutMs} ms`);
    }
    await sleep(300);
  }
}
const byItem = (rs) => Object.fromEntries(rs.map((r) => [r["data-item"], r]));

// ───────────────────────── ตัวช่วยบันทึกผล ─────────────────────────
const results = [];
class Check {
  constructor(id, rule) {
    this.id = id;
    this.rule = rule;
    this.fails = [];
    this.notes = [];
  }
  ok(cond, msg) {
    if (!cond) this.fails.push(msg);
    return !!cond;
  }
  eq(got, want, msg) {
    return this.ok(got === want, `${msg}: ได้ ${JSON.stringify(got)} คาด ${JSON.stringify(want)}`);
  }
  note(s) {
    this.notes.push(s);
  }
}
async function V(id, rule, title, fn) {
  if (ONLY.length && !ONLY.includes(id)) return;
  const c = new Check(id, rule);
  const t0 = Date.now();
  try {
    await fn(c);
  } catch (e) {
    c.fails.push(`exception: ${e?.message ?? e}`);
  }
  const pass = c.fails.length === 0;
  results.push({ id, rule, title, pass, ms: Date.now() - t0, fails: c.fails, notes: c.notes });
  console.log(`${pass ? "PASS" : "FAIL"} ${id} ${rule ? `[${rule}] ` : ""}${title} (${Date.now() - t0} ms)`);
  for (const f of c.fails) console.log(`     ✗ ${f}`);
  for (const n of c.notes) console.log(`     · ${n}`);
}

function expectStatuses(c, map, cases) {
  for (const [file, want] of cases) {
    const r = map[file];
    if (!c.ok(r, `ไม่พบแถว ${file}`)) continue;
    c.eq(r["data-status"], want, `${file} data-status`);
    c.eq(r["data-original-status"], want, `${file} data-original-status`);
  }
}

function compose(...args) {
  return execFileSync("docker", ["compose", ...args], { cwd: APP, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}
function psql(sql) {
  return compose("exec", "-T", "db", "psql", "-U", "invoiceflow", "-d", "invoiceflow", "-tAc", sql).trim();
}

// ───────────────────────── ชุดทดสอบ ─────────────────────────
const R_CASES = {
  V2: [
    ["n10000_v700_g10700_m0.jpg", "OK"],
    ["n10000_v700_g10701_m0.jpg", "OK"],
    ["n10000_v700_g10702_m0.jpg", "ALERT"],
    ["n10000_v700_g10698_m0.jpg", "ALERT"],
  ],
  V3: [
    ["n934579_v65420_g999999_m0.jpg", "OK"],
    ["n934579_v65421_g1000000_m0.jpg", "WARN"],
    ["n934579_v65422_g1000001_m0.jpg", "WARN"],
  ],
  V4: [
    ["n10000_v700_g10700_m0_r3.jpg", "OK"],
    ["n10000_v700_g10700_m1.jpg", "WARN"],
    ["n10000_v700_g10700_m2.jpg", "ALERT"],
  ],
  V5: [
    ["n0_v0_g0_m0.jpg", "INVALID"],
    ["n1_v0_g1_m0.jpg", "OK"],
    ["n2_v0_g2_m0.jpg", "OK"],
  ],
  V6: [
    ["n934579_v65421_g1000000_m2.jpg", "ALERT"],
    ["n10000_v700_g0_m2.jpg", "INVALID"],
    ["n10000_v700_g10702_m1.jpg", "ALERT"],
    ["n934579_v65421_g1000000_m1.jpg", "WARN"],
    ["n0_v0_g0_m4.jpg", "INVALID"],
  ],
};

async function main() {
  console.log(`smoke · ${BASE} · ${new Date().toISOString()} · ${EXPECT_BUG ? "คาด BUG_MODE=1" : "คาด BUG_MODE=0"}`);

  await V("V1", "", "health · login 4 บัญชี · รหัสผิด · scan.jpg → OK · build-stamp", async (c) => {
    const h = await http("/api/health");
    c.eq(h.status, 200, "/api/health status");
    c.eq(h.json?.status, "ok", "/api/health body.status");
    for (const u of ["staff1", "staff2", "reviewer1", "admin1"]) {
      const r = await login(u);
      c.eq(r.status, 200, `login ${u}`);
      if (r.status === 200) cookies[u] = r.cookie;
    }
    c.eq((await login("staff1", "wrong-pass")).status, 401, "login staff1 รหัสผิด");
    const lp = await page(null, "/login");
    for (const id of ["login-username", "login-password", "login-submit"]) c.ok(byTestId(lp.text, id).length === 1, `/login ไม่มี ${id}`);
    // login-error เรนเดอร์ฝั่ง client เมื่อรหัสผิด → หาใน JS chunk ที่หน้า /login โหลด
    let hasErr = lp.text.includes("login-error");
    for (const m of lp.text.matchAll(/src="(\/_next\/static\/[^"]+\.js)"/g)) {
      if (hasErr) break;
      hasErr = (await http(m[1])).text.includes("login-error");
    }
    c.ok(hasErr, "/login ไม่มี login-error (ทั้งใน HTML และ JS chunk)");
    const stamp = textOf(lp.text, "build-stamp") ?? "";
    c.ok(stamp.includes(TAG) && stamp.includes("mock") && /\d{4}-\d\d-\d\dT/.test(stamp), `build-stamp ไม่ครบ: ${stamp}`);
    c.note(`build-stamp = ${stamp}`);
    await reset();
    c.eq((await submit("staff1", [jpg("scan.jpg")])).status, 201, "ส่ง scan.jpg");
    await waitFinal(30_000, 1);
    const r = byItem(await rows("staff1"))["scan.jpg"];
    c.eq(r?.["data-status"], "OK", "scan.jpg data-status");
    c.eq(r?.["data-attempts"], "1", "scan.jpg data-attempts");
    c.ok(/^[0-9a-f]{32}$/.test(r?.["data-request-id"] ?? ""), `data-request-id ไม่ใช่ hex 32: ${r?.["data-request-id"]}`);
    c.ok(/:800[12]$/.test(r?.["data-upstream"] ?? ""), `data-upstream: ${r?.["data-upstream"]}`);
  });

  // V2–V6 ส่งชุดเดียว (TEST-DATA 2 + 2.1) แล้วแยกตรวจ
  let rmap = null;
  const needR = !ONLY.length || ["V2", "V3", "V4", "V5", "V6"].some((v) => ONLY.includes(v));
  if (needR) {
    try {
      await reset();
      const files = Object.values(R_CASES).flat().map(([f]) => jpg(f)).concat([jpg("scan.jpg")]);
      const s = await submit("staff1", files);
      if (s.status !== 201) throw new Error(`ส่งชุด R ได้ ${s.status} ${s.text}`);
      await waitFinal(60_000, files.length);
      rmap = byItem(await rows("staff1"));
    } catch (e) {
      rmap = { __error: String(e) };
    }
  }
  const rv = (id, rule, title) =>
    V(id, rule, title, async (c) => {
      if (rmap?.__error) throw new Error(rmap.__error);
      expectStatuses(c, rmap, R_CASES[id]);
    });
  await rv("V2", "R1", "D = 0 · 1 · 2 (และ 2 ทางขาด)");
  await rv("V3", "R2", "gross 999,999 · 1,000,000 · 1,000,001");
  await rv("V4", "R3", "M = 0 · 1 · 2");
  await rv("V5", "R4", "gross null · 1 · 2");
  await rv("V6", "G7", "หลายกติกา INVALID > ALERT > WARN > OK");

  await V("V7", "G1/G2", "ชุด 0 · 30 · 31 · ไฟล์ 5,242,880 / 5,242,881 · ชนิดไฟล์", async (c) => {
    await reset();
    const b = (n, tag) => Array.from({ length: n }, (_, i) => jpg(`${OKN}_${tag}${String(i + 1).padStart(2, "0")}.jpg`));
    c.eq((await submit("staff1", [])).status, 400, "0 ไฟล์ (TC-G1-1)");
    const r30 = await submit("staff1", b(30, "b"));
    c.eq(r30.status, 201, "30 ไฟล์ (TC-G1-4)");
    const ms = await waitFinal(60_000, 30);
    c.ok(ms <= 60_000, `30 รายการใช้ ${ms} ms`);
    c.note(`30 รายการได้สถานะสุดท้ายใน ${ms} ms`);
    const r31 = await submit("staff1", b(31, "c"));
    c.eq(r31.status, 400, "31 ไฟล์ (TC-G1-5)");
    c.ok(r31.json?.error, "31 ไฟล์ไม่มีข้อความ error");
    c.eq((await rows("staff1")).filter((r) => /_c\d\d\.jpg$/.test(r["data-item"])).length, 0, "แถวของชุด 31");
    c.eq((await submit("staff1", [jpg(`${OKN}_s5242879.jpg`, padded(5242879))])).status, 201, "ไฟล์ 5,242,879 ไบต์");
    c.eq((await submit("staff1", [jpg(`${OKN}_s5242880.jpg`, padded(5242880))])).status, 201, "ไฟล์ 5,242,880 ไบต์ (TC-G2-2)");
    const big = await submit("staff1", [jpg(`${OKN}_s5242881.jpg`, padded(5242881)), jpg(`${OKN}_x1.jpg`), jpg(`${OKN}_x2.jpg`)]);
    c.eq(big.status, 400, "ไฟล์ 5,242,881 ไบต์ + 2 ไฟล์ (TC-G2-3)");
    c.eq((await submit("staff1", [jpg(`${OKN}_png.png`, PNG)])).status, 201, "PNG (TC-G2-4)");
    const gif = Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(64)]);
    c.eq((await submit("staff1", [jpg("bad_type.gif", gif), jpg(`${OKN}_y1.jpg`)])).status, 400, "GIF + jpg (TC-G2-5)");
    c.eq((await submit("staff1", [jpg("bad_type.pdf", Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(64)]))])).status, 400, "PDF (TC-G2-6)");
    c.eq((await submit("staff1", [jpg("fake_gif.jpg", gif)])).status, 400, "fake_gif.jpg (TC-G2-7)");
    await waitFinal(60_000);
    const names = (await rows("staff1")).map((r) => r["data-item"]);
    for (const bad of ["_s5242881.jpg", "_x1.jpg", "_x2.jpg", "_y1.jpg", "bad_type", "fake_gif"]) c.ok(!names.some((n) => n.includes(bad)), `มีแถวของชุดที่ถูกปฏิเสธ (${bad})`);
    c.eq(names.length, 33, "จำนวนแถวรวม (30 + 3)");
  });

  await V("V8", "G3", "ชุดด่วน 5 รับ · 6 ปฏิเสธ · data-urgent", async (c) => {
    await reset();
    const u = (n, tag) => Array.from({ length: n }, (_, i) => jpg(`${OKN}_${tag}${String(i + 1).padStart(2, "0")}.jpg`));
    c.eq((await submit("staff1", u(4, "a"), true)).status, 201, "ด่วน 4 (TC-G3-1)");
    c.eq((await submit("staff1", u(5, "u"), true)).status, 201, "ด่วน 5 (TC-G3-2)");
    const r6 = await submit("staff1", u(6, "w"), true);
    c.eq(r6.status, 400, "ด่วน 6 (TC-G3-3)");
    c.eq((await submit("staff1", u(6, "n"), false)).status, 201, "ปกติ 6 (TC-G3-4)");
    await waitFinal(30_000, 15);
    const rs = await rows("staff1");
    c.eq(rs.filter((r) => /_w\d\d\.jpg$/.test(r["data-item"])).length, 0, "แถวของชุดด่วน 6");
    for (const r of rs) {
      const want = /_n\d\d\.jpg$/.test(r["data-item"]) ? "false" : "true";
      c.eq(r["data-urgent"], want, `${r["data-item"]} data-urgent`);
    }
  });

  await V("V9", "G4", "หยุด → ปกติ 10 + ด่วน 5 + 5 → เปิด → data-seq 4:1", async (c) => {
    await reset();
    await pause(true);
    const nm = (p, i) => `${OKN}_${p}${String(i).padStart(2, "0")}.jpg`;
    c.eq((await submit("staff1", Array.from({ length: 10 }, (_, i) => jpg(nm("N", i + 1))))).status, 201, "ปกติ 10");
    c.eq((await submit("staff1", Array.from({ length: 5 }, (_, i) => jpg(nm("U", i + 1))), true)).status, 201, "ด่วน U01–U05");
    c.eq((await submit("staff1", Array.from({ length: 5 }, (_, i) => jpg(nm("U", i + 6))), true)).status, 201, "ด่วน U06–U10");
    const before = await rows("staff1");
    c.ok(before.every((r) => r["data-seq"] === ""), "data-seq ต้องว่างก่อนถูกหยิบ");
    await pause(false);
    await waitFinal(60_000, 20);
    const rs = await rows("staff1");
    const bySeq = [...rs].sort((a, b) => Number(a["data-seq"]) - Number(b["data-seq"]));
    const order = bySeq.map((r) => /_([NU]\d\d)\.jpg$/.exec(r["data-item"])?.[1]);
    c.eq(bySeq.map((r) => r["data-seq"]).join(","), Array.from({ length: 20 }, (_, i) => String(i + 1)).join(","), "data-seq 1–20 ไม่ซ้ำไม่ข้าม");
    const want = ["U01", "U02", "U03", "U04", "N01", "U05", "U06", "U07", "U08", "N02", "U09", "U10", "N03", "N04", "N05", "N06", "N07", "N08", "N09", "N10"];
    c.eq(order.join(","), want.join(","), "ลำดับตาม data-seq (TC-G4-1)");
    let streak = 0;
    let normalLeft = 10;
    for (const o of order) {
      if (o.startsWith("U")) {
        streak++;
        c.ok(!(streak > 4 && normalLeft > 0), `ด่วนติดกันเกิน 4 ขณะมีปกติรอ ที่ ${o}`);
      } else {
        streak = 0;
        normalLeft--;
      }
    }
    const seqOf = Object.fromEntries(rs.map((r) => [/_([NU]\d\d)\.jpg$/.exec(r["data-item"])?.[1], Number(r["data-seq"])]));
    const maxU = Math.max(...want.filter((x) => x[0] === "U").map((x) => seqOf[x]));
    c.ok(maxU < seqOf.N03, `ด่วนทุกรายการต้องถูกหยิบก่อน N03 (max U = ${maxU} · N03 = ${seqOf.N03})`);
  });

  await V("V10", "G5", "fail2 → OK attempts 3 · poison → ERROR attempts 3 · รายการอื่นครบ", async (c) => {
    await reset();
    const files = [`${OKN}_fail2.jpg`, `${OKN}_poison.jpg`, `${OKN}_ok1.jpg`, `${OKN}_ok2.jpg`].map((f) => jpg(f));
    c.eq((await submit("staff1", files)).status, 201, "ส่งชุด G5");
    await waitFinal(60_000, 4);
    const m = byItem(await rows("staff1"));
    c.eq(m[`${OKN}_fail2.jpg`]?.["data-status"], "OK", "fail2 data-status");
    c.eq(m[`${OKN}_fail2.jpg`]?.["data-attempts"], "3", "fail2 data-attempts");
    c.eq(m[`${OKN}_poison.jpg`]?.["data-status"], "ERROR", "poison data-status");
    c.eq(m[`${OKN}_poison.jpg`]?.["data-original-status"], "ERROR", "poison data-original-status");
    c.eq(m[`${OKN}_poison.jpg`]?.["data-attempts"], "3", "poison data-attempts");
    c.eq(m[`${OKN}_ok1.jpg`]?.["data-status"], "OK", "ok1 data-status");
    c.eq(m[`${OKN}_ok1.jpg`]?.["data-attempts"], "1", "ok1 data-attempts");
    c.eq(m[`${OKN}_ok2.jpg`]?.["data-status"], "OK", "ok2 data-status");
    try {
      c.eq(psql(`SELECT count(*) FROM attempts a JOIN items i ON i.id=a.item_id WHERE i.item_label='${OKN}_poison.jpg'`), "3", "แถว attempts ของ poison (ไม่มีครั้งที่ 4)");
    } catch (e) {
      c.note(`ข้าม psql: ${e.message.split("\n")[0]}`);
    }
    // TC-G5-4: ส่ง poison ใหม่ → รายการใหม่ ERROR · รายการเดิมไม่เปลี่ยน
    c.eq((await submit("staff1", [jpg(`${OKN}_poison.jpg`)])).status, 201, "ส่ง poison ใหม่");
    await waitFinal(30_000, 5);
    const ps = (await rows("staff1")).filter((r) => r["data-item"] === `${OKN}_poison.jpg`);
    c.eq(ps.length, 2, "poison 2 รายการ");
    c.ok(ps.every((r) => r["data-status"] === "ERROR" && r["data-attempts"] === "3"), "poison ทั้ง 2 รายการ ERROR attempts 3");
  });

  await V("V11", "G6", "หยุด → ค้าง 200 รับ · 201 → 429 Retry-After 60 · ด่วนยังรับ", async (c) => {
    await reset();
    await pause(true);
    let q = 0;
    const batch = (n) => Array.from({ length: n }, () => jpg(`${OKN}_q${String(++q).padStart(3, "0")}.jpg`));
    for (let i = 0; i < 5; i++) c.eq((await submit("staff1", batch(30))).status, 201, `ชุดที่ ${i + 1} × 30`);
    c.eq((await submit("staff1", batch(19))).status, 201, "ชุด 19 (P = 169)");
    c.eq((await submit("staff1", batch(30))).status, 201, "TC-G6-1 P + n = 199");
    c.eq((await submit("staff1", batch(1))).status, 201, "TC-G6-2 P + n = 200");
    const tp = await page("admin1", "/telemetry");
    c.eq(textOf(tp.text, "telemetry-pending"), "200", "telemetry-pending");
    const chk = async (n, ra, label) => {
      const r = await submit("staff1", batch(n));
      c.eq(r.status, 429, `${label} status`);
      c.eq(r.headers.get("retry-after"), ra, `${label} Retry-After`);
      if (r.status === 429) c.eq(r.json?.error, "queue_full", `${label} body.error`);
    };
    await chk(1, "60", "TC-G6-3 P + n = 201");
    await chk(8, "60", "TC-G6-4 P + n = 208");
    await chk(9, "120", "TC-G6-5 P + n = 209");
    await chk(17, "180", "TC-G6-6 P + n = 217");
    c.eq((await submit("staff1", Array.from({ length: 5 }, (_, i) => jpg(`${OKN}_qu${i + 1}.jpg`)), true)).status, 201, "TC-G6-7 ด่วน 5");
    c.eq(textOf((await page("admin1", "/telemetry")).text, "telemetry-pending"), "200", "telemetry-pending หลังชุดด่วน");
    c.eq((await rows("staff1")).length, 205, "จำนวนแถว (ชุดที่ได้ 429 ไม่ถูกบันทึก)");
    await pause(false);
    await waitFinal(120_000);
    const rs = await rows("staff1");
    c.ok(rs.length === 205 && rs.every((r) => r["data-status"] === "OK"), "ทั้ง 205 รายการต้องได้ OK");
  });

  await V("V12", "G8", "แก้ผล: สิทธิ์ · เหตุผล 9 · 10 · 11 · สถานะเดิมยังอยู่", async (c) => {
    await reset();
    const f = "n10000_v700_g10702_m0_ov.jpg";
    c.eq((await submit("staff1", [jpg(f)])).status, 201, "ส่ง _ov");
    await waitFinal(30_000, 1);
    const id = (await http("/api/results", { cookie: await as("reviewer1") })).json?.rows?.[0]?.id;
    const ov = async (user, status, reason) =>
      http(`/api/results/${id}/override`, {
        cookie: await as(user),
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, reason }),
      });
    const row = async () => byItem(await rows("reviewer1"))[f];
    c.eq((await row())?.["data-status"], "ALERT", "เริ่มต้น ALERT");
    const rv = await page("reviewer1", "/results");
    c.ok(byTestId(rv.text, "override-open").length >= 1, "reviewer1 ต้องเห็น override-open");
    const st = await page("staff1", "/results");
    c.eq(byTestId(st.text, "override-open").length, 0, "staff1 ต้องไม่เห็น override-open (TC-G8-5)");
    c.eq((await ov("staff1", "OK", "ยอดรวมผิดๆ")).status, 403, "staff1 API (TC-G8-5)");
    c.eq((await ov("admin1", "OK", "ยอดรวมผิดๆ")).status, 403, "admin1 API (TC-G8-6)");
    c.eq((await ov("reviewer1", "OK", "ยอดรวมผิด")).status, 400, "เหตุผล 9 ตัวอักษร (TC-G8-1)");
    c.eq((await row())?.["data-status"], "ALERT", "หลังเหตุผล 9 สถานะไม่เปลี่ยน");
    c.eq((await ov("reviewer1", "OK", "  ยอดรวมผิด  ")).status, 400, "ช่องว่างหัวท้าย เหลือ 9 (TC-G8-4)");
    c.eq((await ov("reviewer1", "OK", "ยอดรวมผิดๆ")).status, 200, "เหตุผล 10 ตัวอักษร (TC-G8-2)");
    let r = await row();
    c.eq(r?.["data-status"], "OK", "หลังแก้ data-status");
    c.eq(r?.["data-original-status"], "ALERT", "หลังแก้ data-original-status");
    c.eq((await ov("reviewer1", "WARN", "เลขที่ใบผิด")).status, 200, "เหตุผล 11 ตัวอักษร (TC-G8-3)");
    r = await row();
    c.eq(r?.["data-status"], "WARN", "แก้ซ้ำ data-status");
    c.eq(r?.["data-original-status"], "ALERT", "แก้ซ้ำ data-original-status");
    const d = await http(`/api/results/${id}`, { cookie: await as("reviewer1") });
    const hist = JSON.stringify(d.json ?? {});
    c.ok(hist.includes("reviewer1") && hist.includes("ยอดรวมผิดๆ") && hist.includes("เลขที่ใบผิด"), "ประวัติการแก้ต้องมีผู้แก้และเหตุผล");
  });

  await V("V13", "G9/G10/G11", "อัตราปกติ · สีแดงที่ 80.0 · ไม่นับ INVALID · แก้ผล · CSV", async (c) => {
    let k = 0;
    const mk = (base, n) => Array.from({ length: n }, () => jpg(`${base}_k${String(++k).padStart(3, "0")}.jpg`));
    const OKF = OKN, WARNF = "n10000_v700_g10700_m1", INVF = "n0_v0_g0_m0", ERRF = `${OKN}_poison`;
    const report = async () => {
      const p = await page("reviewer1", "/report");
      return { rows: Object.fromEntries(byTestId(p.text, "report-row").map((r) => [r["data-unit"], r])), html: p.text };
    };
    const expectRow = (r, unit, rate, alert, extra = {}) => {
      const x = r[unit];
      if (!c.ok(x, `ไม่มี report-row ${unit}`)) return;
      c.eq(x["data-ok-rate"], rate, `${unit} data-ok-rate`);
      c.eq(x["data-alert"], alert, `${unit} data-alert`);
      for (const [kk, v] of Object.entries(extra)) c.eq(x[kk], String(v), `${unit} ${kk}`);
    };
    // TC-G9-1 + TC-G9-3 + TC-G11-1
    await reset();
    await submit("staff1", [...mk(OKF, 4), ...mk(WARNF, 1), ...mk(INVF, 2), ...mk(ERRF, 1)]);
    await waitFinal(60_000, 8);
    let { rows: r, html } = await report();
    expectRow(r, "U1", "80.0", "none", { "data-total": 8, "data-n-ok": 4, "data-n-warn": 1, "data-n-alert": 0, "data-n-invalid": 2, "data-n-error": 1 });
    expectRow(r, "U2", "NA", "none", { "data-total": 0 });
    const date = byTestId(html, "report-date")[0]?.value;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
    c.eq(date, today, "report-date = วันนี้ Asia/Bangkok");
    c.ok(byTestId(html, "report-export-csv").length === 1, "ไม่มี report-export-csv");
    const csv = await http(`/api/report/csv?date=${date}`, { cookie: await as("reviewer1") });
    c.eq(csv.status, 200, "CSV status");
    const lines = csv.text.trim().split(/\r?\n/);
    c.eq(lines[0], "date,unit,total,ok,warn,alert,invalid,error,ok_rate", "CSV header");
    for (const line of lines.slice(1)) {
      const [d0, unit, total, ok, warn, alert, invalid, error, rate] = line.split(",");
      const x = r[unit];
      c.eq(d0, date, `CSV ${unit} date`);
      if (!c.ok(x, `CSV มีหน่วยงาน ${unit} ที่ไม่มีใน report-row`)) continue;
      c.eq(
        [total, ok, warn, alert, invalid, error, rate].join(","),
        ["data-total", "data-n-ok", "data-n-warn", "data-n-alert", "data-n-invalid", "data-n-error", "data-ok-rate"].map((a) => x[a]).join(","),
        `CSV ${unit} ตรงกับ report-row`,
      );
    }
    c.eq(lines.length, 3, "CSV 1 หัว + 2 หน่วยงาน");
    // TC-G9-3: INVALID 1 · ERROR 1 → NA
    await reset();
    await submit("staff2", [...mk(INVF, 1), ...mk(ERRF, 1)]);
    await waitFinal(30_000, 2);
    expectRow((await report()).rows, "U2", "NA", "none", { "data-total": 2 });
    // TC-G10-4..6: 3/1 → 75.0 red · 4/1 → 80.0 none · 5/1 → 83.3 none
    await reset();
    await submit("staff2", [...mk(OKF, 3), ...mk(WARNF, 1)]);
    await waitFinal(30_000, 4);
    expectRow((await report()).rows, "U2", "75.0", "red");
    await submit("staff2", mk(OKF, 1));
    await waitFinal(30_000, 5);
    expectRow((await report()).rows, "U2", "80.0", "none");
    await submit("staff2", mk(OKF, 1));
    await waitFinal(30_000, 6);
    expectRow((await report()).rows, "U2", "83.3", "none");
    // TC-G10-1 / TC-G10-3 (ชุดเต็ม): U1 107/20/7 → 79.9 red · เพิ่ม OK 2 → 109/136 = 80.1 none
    await reset();
    const full = [...mk(OKF, 107), ...mk(WARNF, 20), ...mk("n10000_v700_g10702_m0", 7)];
    for (let i = 0; i < full.length; i += 30) await submit("staff1", full.slice(i, i + 30));
    await waitFinal(120_000, 134);
    expectRow((await report()).rows, "U1", "79.9", "red", { "data-total": 134 });
    await submit("staff1", mk(OKF, 2));
    await waitFinal(30_000, 136);
    expectRow((await report()).rows, "U1", "80.1", "none");
    // TC-G9-2: OK 3 · WARN 2 → 60.0 red · แก้ WARN 1 → OK → 80.0 none
    await reset();
    await submit("staff1", [...mk(OKF, 3), ...mk(WARNF, 2)]);
    await waitFinal(30_000, 5);
    expectRow((await report()).rows, "U1", "60.0", "red");
    const w = (await http("/api/results", { cookie: await as("reviewer1") })).json.rows.find((x) => x.status === "WARN");
    const o = await http(`/api/results/${w.id}/override`, {
      cookie: await as("reviewer1"),
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "OK", reason: "ตรวจแล้วถูกต้องครบ" }),
    });
    c.eq(o.status, 200, "override WARN → OK");
    expectRow((await report()).rows, "U1", "80.0", "none");
  });

  await V("V14", "G12", "staff2 ไม่เห็น U1 · admin1 ส่งงาน/แก้ผลไม่ได้ · staff1 เปิด /telemetry ไม่ได้", async (c) => {
    await reset();
    c.eq((await submit("staff1", [jpg(`${OKN}_u1only.jpg`)])).status, 201, "staff1 ส่ง");
    c.eq((await submit("staff2", [jpg(`${OKN}_u2only.jpg`)])).status, 201, "staff2 ส่ง");
    await waitFinal(30_000, 2);
    const s2 = await rows("staff2");
    c.ok(s2.length === 1 && s2.every((r) => r["data-unit"] === "U2"), `staff2 เห็น ${s2.map((r) => r["data-unit"]).join(",")}`);
    const s2api = (await http("/api/results", { cookie: await as("staff2") })).json?.rows ?? [];
    c.ok(s2api.every((r) => r.unit === "U2"), "API ของ staff2 มี U1");
    const rv = await rows("reviewer1");
    c.ok(new Set(rv.map((r) => r["data-unit"])).size === 2, "reviewer1 ต้องเห็น U1 และ U2");
    const isLogin = (r) => (r.status >= 300 && r.status < 400 && /\/login/.test(r.headers.get("location") ?? "")) || r.status === 403 || /NEXT_REDIRECT[^"]*\/login/.test(r.text);
    const chk = async (user, path) => {
      const r = await page(user, path);
      c.ok(isLogin(r), `${user ?? "ไม่ล็อกอิน"} เปิด ${path} ได้ ${r.status} (ต้องกลับ /login หรือ 403)`);
    };
    await chk("admin1", "/submit");
    await chk("staff1", "/telemetry");
    await chk("staff1", "/report");
    await chk("admin1", "/results");
    await chk(null, "/results");
    c.eq((await submit("admin1", [jpg(`${OKN}_adm.jpg`)])).status, 403, "admin1 POST /api/batches");
    const id = rv[0]?.["data-id"];
    const o = await http(`/api/results/${id}/override`, {
      cookie: await as("admin1"),
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "OK", reason: "ยอดรวมผิดๆ" }),
    });
    c.eq(o.status, 403, "admin1 override");
    c.eq((await http("/api/telemetry", { cookie: await as("staff1") })).status, 403, "staff1 GET /api/telemetry");
    const tp = await page("admin1", "/telemetry");
    c.ok(byTestId(tp.text, "telemetry-pending").length === 1 && byTestId(tp.text, "upstream-row").length >= 1, "admin1 /telemetry ต้องเห็น telemetry-pending และ upstream-row");
  });

  await V("V15", "", "30 รายการ → upstream-row 2 แถว count > 0 · nginx_access.log มี 2 upstream", async (c) => {
    const logPath = join(APP, "logs", "nginx_access.log");
    const start = existsSync(logPath) ? statSync(logPath).size : 0;
    await reset();
    const files = Array.from({ length: 30 }, (_, i) => jpg(`${OKN}_t${String(i + 1).padStart(2, "0")}.jpg`));
    c.eq((await submit("staff1", files)).status, 201, "ส่ง 30");
    const ms = await waitFinal(60_000, 30);
    c.note(`30 รายการใน ${ms} ms`);
    const up = byTestId((await page("admin1", "/telemetry")).text, "upstream-row");
    c.eq(up.length, 2, "จำนวน upstream-row");
    for (const u of up) c.ok(Number(u["data-count"]) > 0, `${u["data-upstream"]} data-count = ${u["data-count"]}`);
    c.note(up.map((u) => `${u["data-upstream"]} ${u["data-state"]} ${u["data-count"]}`).join(" · "));
    const tail = readFileSync(logPath).subarray(start).toString("utf8").split("\n").filter(Boolean);
    const addrs = new Set(tail.flatMap((l) => (l.split("|")[2] ?? "").split(",").map((s) => s.trim())).filter((s) => /:\d+$/.test(s)));
    c.ok(addrs.size >= 2, `nginx_access.log มี upstream ${[...addrs].join(" ")}`);
    c.ok(tail.length >= 30 && tail.every((l) => l.trimEnd().endsWith(TAG)), `บรรทัดล็อกใหม่ ${tail.length} บรรทัด ต้องลงท้ายด้วย ${TAG}`);
  });

  await V("V16", "", "stop mock-ai-1 → รอ 10 วินาที → 20 รายการไม่มี ERROR", async (c) => {
    await reset();
    compose("stop", "mock-ai-1");
    try {
      await sleep(10_000);
      const files = Array.from({ length: 20 }, (_, i) => jpg(`${OKN}_f${String(i + 1).padStart(2, "0")}.jpg`));
      c.eq((await submit("staff1", files)).status, 201, "ส่ง 20");
      const ms = await waitFinal(90_000, 20);
      c.note(`20 รายการใน ${ms} ms`);
      const rs = await rows("staff1");
      c.eq(rs.filter((r) => r["data-status"] === "ERROR").length, 0, "จำนวน ERROR");
      c.eq(rs.filter((r) => r["data-status"] === "OK").length, 20, "จำนวน OK");
      await sleep(2500);
      const up = byTestId((await page("admin1", "/telemetry")).text, "upstream-row");
      const r1 = up.find((u) => u["data-upstream"].endsWith(":8002"));
      c.eq(r1?.["data-state"], "down", "upstream :8002 (mock-ai-1) data-state");
      const r0 = up.find((u) => u["data-upstream"].endsWith(":8001"));
      c.eq(r0?.["data-state"], "up", "upstream :8001 (mock-ai-0) data-state");
      c.note(up.map((u) => `${u["data-upstream"]} ${u["data-state"]} ${u["data-count"]}`).join(" · "));
    } finally {
      compose("start", "mock-ai-1");
    }
  });

  // ───────────── สรุป ─────────────
  const ruleOf = { V2: "R1", V3: "R2", V4: "R3", V5: "R4", V8: "G3", V9: "G4", V10: "G5", V11: "G6" };
  const failedRules = results.filter((r) => !r.pass && ruleOf[r.id]).map((r) => ruleOf[r.id]);
  const passN = results.filter((r) => r.pass).length;
  const summary = {
    at: new Date().toISOString(),
    base: BASE,
    expect: EXPECT_BUG ? "BUG_MODE=1" : "BUG_MODE=0",
    passed: passN,
    total: results.length,
    failed_rules_R1_R4_G3_G6: failedRules,
    results,
  };
  if (process.env.SMOKE_OUT) writeFileSync(process.env.SMOKE_OUT, JSON.stringify(summary, null, 2));
  console.log(`\nสรุป: ผ่าน ${passN}/${results.length} · กติกาที่ไม่ผ่าน (R1–R4 · G3–G6): ${failedRules.join(" ") || "-"}`);
  if (EXPECT_BUG) {
    const ok = failedRules.length >= 3;
    console.log(`V17: ${ok ? "PASS" : "FAIL"} · BUG_MODE=1 ทำให้ไม่ผ่าน ${failedRules.length} กติกา (ต้อง ≥ 3)`);
    process.exit(ok ? 0 : 1);
  }
  process.exit(passN === results.length ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
