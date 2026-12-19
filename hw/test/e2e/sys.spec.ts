/**
 * TEST-PLAN 3.9–3.10 · T11 (integration) · TC ที่ไม่มีใน rules/dispatcher/ops:
 * TC-RES-1…3 · TC-SYS-1 · TC-SYS-2 · TC-SYS-5 · TC-SYS-6 · TC-SYS-8 · TC-GPU-1…3 (BLOCKED card)
 * Run: npx playwright test -c test/e2e/playwright.config.ts sys.spec.ts   (reset ทั้งระบบ · ห้ามรันพร้อม spec อื่น)
 */
import { request as pwRequest } from '@playwright/test';
import {
  test, expect, DEFAULT_USE, ensureFixtures, resetSystem, apiLogin, apiSubmit, submitAs, waitForFinal, getResults,
  uiLogin, uiSubmit, readRow, banner, evidenceCard, hold, countItems, fixture, readUpstreamRows,
  BASE_URL, PASSWORD, TEST_KEY, STUDENT_TAG,
} from './helpers';
import { sh } from './helpers-ops';

test.use(DEFAULT_USE);
test.beforeAll(() => ensureFixtures());

const j = (o: unknown) => JSON.stringify(o);

test.describe('RES', () => {
  test('TC-RES-1 แอตทริบิวต์ result-row ครบ + ค่าที่อ่าน', async ({ page }) => {
    const A = 'n934579_v65421_g1000000_m0_res.jpg';
    const B = 'n10000_v700_g10702_m1_res.jpg';
    await resetSystem();
    expect((await submitAs('staff1', [A, B])).status).toBe(201);
    await waitForFinal([A, B], 2, 60_000);
    await uiLogin(page, 'staff1');
    await page.goto('/results');
    const ra = await readRow(page, A);
    const rb = await readRow(page, B, false);
    const rows = (await getResults()).filter((x) => [A, B].includes(x.item));
    const ups = new Set<string>();
    const issues: string[] = [];
    for (const [n, r] of [[A, ra], [B, rb]] as [string, typeof ra][]) {
      if (r['data-item'] !== n) issues.push(`${n}: data-item`);
      if (r['data-unit'] !== 'U1') issues.push(`${n}: unit ${r['data-unit']}`);
      if (r['data-urgent'] !== 'false') issues.push(`${n}: urgent`);
      if (r['data-status'] !== r['data-original-status']) issues.push(`${n}: status≠original`);
      if (!/^\d+$/.test(r['data-seq'] ?? '') || Number(r['data-seq']) < 1) issues.push(`${n}: seq ${r['data-seq']}`);
      if (r['data-attempts'] !== '1') issues.push(`${n}: attempts ${r['data-attempts']}`);
      if (!r['data-upstream']) issues.push(`${n}: upstream ว่าง`); else ups.add(r['data-upstream']!);
      if (!r['data-request-id']) issues.push(`${n}: request-id ว่าง`);
    }
    if (ra['data-request-id'] === rb['data-request-id']) issues.push('request-id ซ้ำ');
    if (ra['data-status'] !== 'WARN') issues.push(`A status ${ra['data-status']} (คาด WARN)`);
    if (rb['data-status'] !== 'ALERT') issues.push(`B status ${rb['data-status']} (คาด ALERT)`);
    const tbl = await page.locator('body').innerText();
    const show = ['9 345,79', '654,21'].filter((s) => tbl.includes(s));
    const apiA = rows.find((x) => x.item === A)!;
    const apiB = rows.find((x) => x.item === B)!;
    await page.goto('/results');
    await readRow(page, A);
    await banner(page, `TC-RES-1 · attrs ${issues.length === 0 ? 'ครบ' : 'ผิด ' + issues.join('; ')} · A=${ra['data-status']} B=${rb['data-status']} · reasons B=${j(apiB.reasons)} · D A=${j(apiA.d)} B=${j(apiB.d)}`, issues.length === 0);
    await hold(page, 3000);
    console.log('RES-1 amounts shown:', show.join(','));
    expect(issues).toEqual([]);
    expect(Number(apiA.d)).toBe(0);
    expect(Number(apiB.d)).toBe(2);
    // ต้อง upstream ตรงกับ upstream-row
    await page.context().clearCookies();
    await uiLogin(page, 'admin1');
    await page.goto('/telemetry');
    const up = (await readUpstreamRows(page)).map((x) => x['data-upstream']);
    for (const u of ups) expect(up, `upstream ${u}`).toContain(u);
  });

  test('TC-RES-2 /results ≥ 300 แถวหน้าเดียว ใหม่อยู่บน', async ({ page }) => {
    test.setTimeout(420_000);
    await resetSystem();
    const pad = (i: number) => String(i).padStart(3, '0');
    const all = Array.from({ length: 300 }, (_, i) => `n10000_v700_g10700_m0_p${pad(i + 1)}.jpg`);
    const ctx = await apiLogin('staff1');
    try {
      for (let b = 0; b < 10; b++) {
        const chunk = all.slice(b * 30, b * 30 + 30);
        const r = await apiSubmit(ctx, chunk.map((n) => fixture(n)));
        expect(r.status, `batch ${b}`).toBe(201);
        await waitForFinal(chunk, 30, 90_000);
      }
    } finally { await ctx.dispose(); }
    await uiLogin(page, 'staff1');
    const NEW = 'n10000_v700_g10700_m0_newest.jpg';
    const r = await uiSubmit(page, [fixture(NEW)]);
    expect(r.status).toBe(201);
    await waitForFinal(NEW, 1, 60_000);
    await page.context().clearCookies();
    await uiLogin(page, 'reviewer1');
    await page.goto('/results');
    await expect(page.getByTestId('result-row').first()).toBeVisible();
    await page.waitForTimeout(1500);
    const n = await page.getByTestId('result-row').count();
    const first = await page.getByTestId('result-row').first().getAttribute('data-item');
    const last = await page.getByTestId('result-row').last().getAttribute('data-item');
    await page.getByTestId('result-row').last().scrollIntoViewIfNeeded();
    const pager = await page.locator('button:has-text("โหลดเพิ่ม"), button:has-text("ถัดไป"), [data-testid*="page"], nav[aria-label*="page" i]').count();
    const ok = n === 301 && first === NEW && last === all[0] && pager === 0;
    await banner(page, `TC-RES-2 · คาด 301 แถว/แรก=_newest/สุดท้าย=_p001 · พบ ${n} แถว · แรก=${first} · สุดท้าย=${last} · ตัวแบ่งหน้า ${pager}`, ok);
    await hold(page, 2500);
    expect(n).toBe(301);
    expect(first).toBe(NEW);
    expect(last).toBe(all[0]);
    expect(pager).toBe(0);
  });

  test('TC-RES-3 ภาพต้นฉบับตามสิทธิ์ (US-23)', async ({ page }) => {
    const U1 = 'n10000_v700_g10700_m0_u1only.jpg';
    await resetSystem();
    expect((await submitAs('staff1', [U1])).status).toBe(201);
    const rows = await waitForFinal(U1, 1, 60_000);
    const id = rows[0].id;
    const url = `/api/results/${id}/image`;
    const call = async (user: string | null) => {
      const ctx = user ? await apiLogin(user) : await pwRequest.newContext({ baseURL: BASE_URL });
      try { const r = await ctx.get(url); return { s: r.status(), ct: r.headers()['content-type'] ?? '', n: (await r.body()).length }; }
      finally { await ctx.dispose(); }
    };
    const rv = await call('reviewer1');
    const s2 = await call('staff2');
    const an = await call(null);
    // แสดงภาพที่ reviewer1 เปิดได้
    await uiLogin(page, 'reviewer1');
    await page.goto(url);
    await hold(page, 1500);
    await page.goto('about:blank');
    await evidenceCard(page, 'TC-RES-3 ภาพต้นฉบับตามสิทธิ์', [
      ['reviewer1', `${rv.s} ${rv.ct} ${rv.n} B`], ['staff2', `${s2.s} ${s2.ct}`], ['ไม่ล็อกอิน', `${an.s}`],
    ], rv.s === 200 && [403, 404].includes(s2.s) && an.s === 401);
    await hold(page, 3000);
    expect(rv.s).toBe(200);
    expect(rv.ct).toContain('image/jpeg');
    expect([403, 404]).toContain(s2.s);
    expect(an.s).toBe(401);
  });
});

test.describe('SYS', () => {
  test('TC-SYS-1 /api/health', async ({ page }) => {
    const st = sh('status');
    const ctx = await pwRequest.newContext({ baseURL: BASE_URL });
    const r = await ctx.get('/api/health');
    const body = await r.text();
    await ctx.dispose();
    const svc = ['web', 'db', 'nginx', 'mock-ai-0', 'mock-ai-1'].filter((s) => new RegExp(`^${s} running`, 'm').test(st));
    await evidenceCard(page, 'TC-SYS-1 /api/health', [['stack.sh status', st.trim()], ['GET /api/health', `${r.status()} ${body}`], ['service running', `${svc.length}/5`]],
      r.status() === 200 && body.trim() === '{"status":"ok"}' && svc.length === 5);
    await hold(page, 4000);
    expect(r.status()).toBe(200);
    expect(JSON.parse(body)).toEqual({ status: 'ok' });
    expect(svc.length).toBe(5);
  });

  test('TC-SYS-2 ล็อกอิน 4 บัญชี · รหัสผิดเข้าไม่ได้', async ({ page }) => {
    const out: string[] = [];
    for (const u of ['staff1', 'staff2', 'reviewer1', 'admin1']) {
      await page.context().clearCookies();
      await uiLogin(page, u);
      out.push(`${u} → ${new URL(page.url()).pathname}`);
      await banner(page, `TC-SYS-2 · ${u} เข้าสำเร็จ → ${new URL(page.url()).pathname}`, true);
      await page.waitForTimeout(500);
      await page.request.post('/api/auth/logout');
    }
    await page.context().clearCookies();
    await page.goto('/login');
    await page.getByTestId('login-username').fill('staff1');
    await page.getByTestId('login-password').fill('wrong-pass');
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('login-error')).toBeVisible();
    const cookies = (await page.context().cookies()).filter((c) => /session/i.test(c.name));
    const stay = new URL(page.url()).pathname.startsWith('/login');
    await banner(page, `TC-SYS-2 · รหัสผิด: อยู่ /login=${stay} · login-error เห็น · คุกกี้เซสชัน ${cookies.length}`, stay && cookies.length === 0);
    await hold(page, 2500);
    expect(stay).toBe(true);
    expect(cookies.length).toBe(0);
    expect(out.every((s) => !s.endsWith('/login'))).toBe(true);
  });

  test('TC-SYS-5 build-stamp ทุกหน้า', async ({ page }) => {
    const seen: string[] = [];
    const bad: string[] = [];
    const check = async (p: string, tag: string) => {
      await page.goto(p);
      const t = (await page.getByTestId('build-stamp').first().innerText()).trim();
      seen.push(`${tag}: ${t}`);
      if (!t.includes(STUDENT_TAG)) bad.push(`${tag}: ไม่มี STUDENT_TAG`);
      if (!/mock/.test(t)) bad.push(`${tag}: ไม่มี mock`);
      const ts = t.match(/\d{4}-\d\d-\d\dT[\d:.]+Z/);
      if (!ts) bad.push(`${tag}: ไม่มีเวลา UTC`); else if (Math.abs(Date.now() - Date.parse(ts[0])) > 120_000) bad.push(`${tag}: เวลาห่าง >120s`);
      const commit = t.split(/\s*·\s*/)[2] ?? '';
      if (!/^[0-9a-f]{7,12}$/.test(commit)) bad.push(`${tag}: commit="${commit}" ไม่ใช่ hex 7–12 (ผลสำรวจ C7-19)`);
    };
    await check('/login', 'login');
    await uiLogin(page, 'staff1'); await check('/submit', 'submit'); await check('/results', 'results');
    await page.context().clearCookies(); await uiLogin(page, 'reviewer1'); await check('/report', 'report');
    await page.context().clearCookies(); await uiLogin(page, 'admin1'); await check('/telemetry', 'telemetry');
    await banner(page, `TC-SYS-5 · ${bad.length === 0 ? 'ครบ' : 'ไม่ผ่าน: ' + bad.slice(0, 2).join(' | ')}`, bad.length === 0);
    await hold(page, 2500);
    console.log('SYS-5 stamps:\n' + seen.join('\n') + '\nissues: ' + bad.join(' | '));
    expect(bad).toEqual([]);
  });

  test('TC-SYS-6 ออกจากระบบ', async ({ page }) => {
    await uiLogin(page, 'staff1');
    const oldCookie = (await page.context().cookies()).find((c) => /session/i.test(c.name));
    const lo = await page.request.post('/api/auth/logout');
    await page.goto('/results');
    await page.waitForURL(/\/login/, { timeout: 10_000 }).catch(() => {});
    const onLogin = new URL(page.url()).pathname.startsWith('/login');
    const left = (await page.context().cookies()).filter((c) => /session/i.test(c.name));
    // ข้อสังเกต C7-17: คุกกี้เดิมยังใช้ได้หรือไม่
    let replay = -1;
    if (oldCookie) {
      const c2 = await pwRequest.newContext({ baseURL: BASE_URL, extraHTTPHeaders: { Cookie: `${oldCookie.name}=${oldCookie.value}` } });
      replay = (await c2.get('/api/results')).status(); await c2.dispose();
    }
    await banner(page, `TC-SYS-6 · logout ${lo.status()} · ไป /login=${onLogin} · คุกกี้เหลือ ${left.length} · [ข้อสังเกต] คุกกี้เดิม replay → ${replay}`, onLogin && left.length === 0);
    await hold(page, 3000);
    console.log(`SYS-6 observation: replay old cookie /api/results → ${replay}`);
    expect(onLogin).toBe(true);
    expect(left.length).toBe(0);
  });

  test('TC-SYS-8 API ทดสอบต้องมี key · reset ตั้ง seq ใหม่', async ({ page }) => {
    await resetSystem();
    expect((await submitAs('staff1', ['n10000_v700_g10700_m0_pre.jpg'])).status).toBe(201);
    await waitForFinal('_pre', 1, 60_000);
    const before = await countItems('_pre');
    const mk = (h: Record<string, string>) => pwRequest.newContext({ baseURL: BASE_URL, extraHTTPHeaders: h });
    const res: [string, number][] = [];
    for (const [label, h, path, data] of [
      ['reset ไม่มี key', {}, '/api/test/reset', undefined],
      ['reset key ผิด', { 'X-Test-Key': 'x' }, '/api/test/reset', undefined],
      ['dispatcher ไม่มี key', {}, '/api/test/dispatcher', { paused: true }],
    ] as [string, Record<string, string>, string, unknown][]) {
      const c = await mk(h); const r = await c.post(path, data ? { data } : {}); res.push([label, r.status()]); await c.dispose();
    }
    const after = await countItems('_pre');
    await resetSystem();
    const SQ = 'n10000_v700_g10700_m0_sq.jpg';
    expect((await submitAs('staff1', [SQ])).status).toBe(201);
    await waitForFinal(SQ, 1, 60_000);
    await uiLogin(page, 'reviewer1');
    await page.goto('/results');
    const row = await readRow(page, SQ);
    const ok = res.every(([, s]) => s === 403) && before === after && row['data-seq'] === '1';
    await banner(page, `TC-SYS-8 · ${res.map(([l, s]) => `${l}=${s}`).join(' · ')} · แถวก่อน/หลัง ${before}/${after} · seq หลัง reset=${row['data-seq']}`, ok);
    await hold(page, 3000);
    for (const [l, s] of res) expect(s, l).toBe(403);
    expect(after).toBe(before);
    expect(row['data-seq']).toBe('1');
  });
});

test.describe('GPU (หลักฐานนอกโหมดจำลอง)', () => {
  const why = 'ไฟล์ผลระยะ M/C (results/train · predictions · loadgen) อยู่ใน /workspace/ref/a · /workspace/ref/b และ plans/invoiceflow-32b/results ซึ่งห้ามเปิดตามข้อกำหนด black-box ของระยะ D → ตรวจไม่ได้';
  const cards: [string, string, string[]][] = [
    ['TC-GPU-1', 'สคริปต์เทรน (FR-22 · NFR-10)', ['train-config.json (seed=3764752060 · lora_rank · epoch · batch_size · learning_rate · image_size)', 'train-log.csv ทุก step · val-log.csv ทุก epoch', 'ช่วง train ≤ 60 นาที']],
    ['TC-GPU-2', 'สคริปต์วัดผล (FR-23 · NFR-04)', ['baseline_predictions.jsonl และ predictions.jsonl 26 บรรทัด', 'ลำดับตรง ORDER · request_id พบใน nginx_access.log ระยะ C', 'คำนวณ acc_all ด้วย DC-1']],
    ['TC-GPU-3', 'loadgen และ Failover (FR-21 · FR-24)', ['ขั้น c1 c2 c3 และ Failover', 'p95 ttft_ms ≤ 3,000 · p5 speed_tps ≥ 15.0 · error rate < 1%', 'error ช่วง [40,90) วินาทีของ Failover = 0']],
  ];
  for (const [id, title, expect_] of cards) {
    test(`${id} ${title}`, async ({ page }) => {
      await evidenceCard(page, `${id} · BLOCKED`, [['หัวข้อ', title], ['ที่ต้องตรวจ', expect_.join('\n')], ['ผล', 'BLOCKED (ไม่ใช่ FAIL)'], ['เหตุผล', why],
        ['ผลต่อ Traceability', id === 'TC-GPU-3' ? 'FR-21/FR-24 = BLOCKED (ห้ามสรุป PASS จาก TC-SYS-*)' : 'FR-22/23 = BLOCKED']]);
      await hold(page, 5000);
      test.info().annotations.push({ type: 'BLOCKED', description: why });
    });
  }
});
