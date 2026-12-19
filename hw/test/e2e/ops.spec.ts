/**
 * TEST-PLAN 3.6–3.8 + TC-SYS-3/4/7 · T10 · override G8 · report G9–G11 · access G12 · telemetry/NGINX/failover
 * Run: npx playwright test -c test/e2e/playwright.config.ts test/e2e/ops.spec.ts
 * Resets the whole system (shared stack) · TC-SYS-4 stops mock-ai-1 and always starts it again.
 */
import {
  test, expect, DEFAULT_USE, ensureFixtures, resetSystem, apiLogin, apiSubmit, submitAs, waitForFinal, getResults,
  uiLogin, readRow, readReportRow, readUpstreamRows, banner, evidenceCard, hold, countItems, resultRow,
} from './helpers';
import { seedStatuses, bangkokDate, expectedRate, uiOverride, expectRedirectLogin, parseCsv, sh, nginxLines } from './helpers-ops';

test.use(DEFAULT_USE);
test.describe.configure({ mode: 'serial' });
test.beforeAll(() => ensureFixtures());

const OV = 'n10000_v700_g10702_m0_ov.jpg';
const POI = 'n10000_v700_g10700_m0_poison_g8.jpg';
const U1 = 'n10000_v700_g10700_m0_u1only.jpg';
const U2 = 'n10000_v700_g10700_m0_u2only.jpg';
const j = (o: unknown) => JSON.stringify(o);

async function idOf(item: string): Promise<string> {
  const r = (await getResults()).filter((x) => x.item === item);
  expect(r.length, `row ${item}`).toBe(1);
  return r[0].id;
}

// ================================================================ G8
test.describe('G8 override', () => {
  let ovId = '';
  test.beforeAll(async () => {
    await resetSystem();
    const r = await submitAs('staff1', [OV, POI]);
    expect(r.status).toBe(201);
    const rows = await waitForFinal([OV, POI], 2, 90_000);
    expect(rows.find((x) => x.item === OV)!.status).toBe('ALERT');
    expect(rows.find((x) => x.item === POI)!.status).toBe('ERROR');
    ovId = rows.find((x) => x.item === OV)!.id;
  });

  async function reviewerRow(page: import('@playwright/test').Page) {
    await uiLogin(page, 'reviewer1');
    await page.goto('/results');
  }
  async function showRow(page: import('@playwright/test').Page, tc: string, exp: string) {
    await page.reload();
    const row = await readRow(page, OV);
    const ok = row['data-status'] === exp.split('/')[0] && (exp.split('/')[1] ? row['data-original-status'] === exp.split('/')[1] : true);
    await banner(page, `${tc} · คาด: ${exp} · พบ: ${row['data-status']}/${row['data-original-status']} · ${ok ? 'ผ่าน' : 'ไม่ผ่าน'}`, ok);
    await hold(page);
    return row;
  }

  test('TC-G8-1 เหตุผล 9 ตัวอักษร → ปฏิเสธ', async ({ page }) => {
    await reviewerRow(page);
    await uiOverride(page, OV, 'OK', 'ยอดรวมผิด');
    await expect(page.getByTestId('override-error')).toBeVisible();
    const msg = await page.getByTestId('override-error').innerText();
    await banner(page, `TC-G8-1 · คาด: override-error + ALERT · พบ: "${msg}"`, true);
    await hold(page);
    const r = (await getResults()).find((x) => x.item === OV)!;
    expect(r.status).toBe('ALERT');
    await page.keyboard.press('Escape');
    await showRow(page, 'TC-G8-1', 'ALERT');
  });

  test('TC-G8-2 เหตุผล 10 ตัวอักษร → รับ · เก็บสถานะเดิม', async ({ page }) => {
    await reviewerRow(page);
    await uiOverride(page, OV, 'OK', 'ยอดรวมผิดๆ');
    await expect(page.getByTestId('override-error')).toHaveCount(0);
    await expect.poll(async () => (await getResults()).find((x) => x.item === OV)!.status).toBe('OK');
    await page.reload();
    const row = await showRow(page, 'TC-G8-2', 'OK/ALERT');
    expect(row['data-status']).toBe('OK');
    expect(row['data-original-status']).toBe('ALERT');
  });

  test('TC-G8-3 เหตุผล 11 ตัวอักษร → รับ · แก้ซ้ำ', async ({ page }) => {
    await reviewerRow(page);
    await uiOverride(page, OV, 'WARN', 'เลขที่ใบผิด');
    await expect.poll(async () => (await getResults()).find((x) => x.item === OV)!.status).toBe('WARN');
    const row = await showRow(page, 'TC-G8-3', 'WARN/ALERT');
    expect(row['data-status']).toBe('WARN');
    expect(row['data-original-status']).toBe('ALERT');
  });

  test('TC-G8-4 ตัดช่องว่างหัวท้ายก่อนนับ', async ({ page }) => {
    await reviewerRow(page);
    await uiOverride(page, OV, 'OK', '  ยอดรวมผิด  ');
    await expect(page.getByTestId('override-error')).toBeVisible();
    await banner(page, 'TC-G8-4 · คาด: override-error · สถานะยัง WARN', true);
    await hold(page);
    expect((await getResults()).find((x) => x.item === OV)!.status).toBe('WARN');
    await page.keyboard.press('Escape');
    await showRow(page, 'TC-G8-4', 'WARN');
  });

  test('TC-G8-5 ผู้ส่งงานแก้ผลไม่ได้', async ({ page }) => {
    await uiLogin(page, 'staff1');
    await page.goto('/results');
    await expect(resultRow(page, OV)).toHaveCount(1);
    const btn = await resultRow(page, OV).getByTestId('override-open').count();
    const ctx = await apiLogin('staff1');
    const r = await ctx.post(`/api/results/${ovId}/override`, { data: { status: 'OK', reason: 'ยอดรวมผิดๆ' } });
    const status = r.status();
    await ctx.dispose();
    const after = (await getResults()).find((x) => x.item === OV)!.status;
    await evidenceCard(page, 'TC-G8-5 staff1 override', [['ปุ่ม override-open ในแถว', String(btn)], ['POST override', String(status)], ['สถานะหลัง', after]],
      btn === 0 && status === 403 && after === 'WARN');
    await hold(page, 2000);
    expect(btn).toBe(0);
    expect(status).toBe(403);
    expect(after).toBe('WARN');
  });

  test('TC-G8-6 ผู้ดูแลระบบแก้ผลไม่ได้', async ({ page }) => {
    const ctx = await apiLogin('admin1');
    const r = await ctx.post(`/api/results/${ovId}/override`, { data: { status: 'OK', reason: 'ยอดรวมผิดๆ' } });
    const status = r.status();
    await ctx.dispose();
    const after = (await getResults()).find((x) => x.item === OV)!.status;
    await evidenceCard(page, 'TC-G8-6 admin1 override', [['POST override', String(status)], ['สถานะหลัง', after]], status === 403 && after === 'WARN');
    await hold(page, 2000);
    expect(status).toBe(403);
    expect(after).toBe('WARN');
  });

  test('TC-G8-7 ประวัติการแก้ครบ · ตัวเลือกสถานะจำกัด', async ({ page }) => {
    await reviewerRow(page);
    await resultRow(page, OV).getByTestId('override-open').click();
    const opts = (await page.getByTestId('override-status').locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))).filter(Boolean);
    const ctx = await apiLogin('reviewer1');
    const d = await (await ctx.get(`/api/results/${ovId}`)).json();
    await ctx.dispose();
    const hist: any[] = d.history ?? d.row?.history ?? [];
    await evidenceCard(page, 'TC-G8-7 ประวัติ + ตัวเลือก', [['option', opts.join(',')], ['history', j(hist)]],
      hist.length === 2 && [...opts].sort().join() === 'ALERT,INVALID,OK,WARN');
    await hold(page, 2500);
    expect([...opts].sort()).toEqual(['ALERT', 'INVALID', 'OK', 'WARN']);
    expect(hist.length).toBe(2);
    expect(hist.map((h) => h.reason)).toEqual(['ยอดรวมผิดๆ', 'เลขที่ใบผิด']);
    expect(hist.map((h) => h.to)).toEqual(['OK', 'WARN']);
    expect(hist.map((h) => h.from)).toEqual(['ALERT', 'OK']);
    for (const h of hist) { expect(h.by).toBe('reviewer1'); expect(h.at).toBeTruthy(); }
  });

  test('TC-G8-8 แก้รายการ ERROR ได้', async ({ page }) => {
    await reviewerRow(page);
    await uiOverride(page, POI, 'OK', 'แก้เป็นปกติแล้ว');
    await expect.poll(async () => (await getResults()).find((x) => x.item === POI)!.status).toBe('OK');
    await page.reload();
    const row = await readRow(page, POI);
    const ok = row['data-status'] === 'OK' && row['data-original-status'] === 'ERROR' && row['data-attempts'] === '3';
    await banner(page, `TC-G8-8 · คาด: OK/ERROR attempts=3 · พบ: ${row['data-status']}/${row['data-original-status']} attempts=${row['data-attempts']}`, ok);
    await hold(page);
    expect(row['data-status']).toBe('OK');
    expect(row['data-original-status']).toBe('ERROR');
    expect(row['data-attempts']).toBe('3');
  });
});

// ================================================================ G9 · G10 · G11
interface RC { id: string; title: string; user?: 'staff1' | 'staff2'; counts: Record<string, number>; rate: string; red: boolean; total: number }
const RC_CASES: RC[] = [
  { id: 'TC-G10-3', title: 'G10 สูงกว่าเกณฑ์ 0.1 → ไม่แดง', counts: { OK: 109, WARN: 20, ALERT: 7 }, rate: '80.1', red: false, total: 136 },
  { id: 'TC-G10-4', title: 'ชุดเร็ว 75.0', counts: { OK: 3, WARN: 1 }, rate: '75.0', red: true, total: 4 },
  { id: 'TC-G10-5', title: 'ชุดเร็ว 80.0', counts: { OK: 4, WARN: 1 }, rate: '80.0', red: false, total: 5 },
  { id: 'TC-G10-6', title: 'ชุดเร็ว 83.3', counts: { OK: 5, WARN: 1 }, rate: '83.3', red: false, total: 6 },
  { id: 'TC-G9-5', title: 'G9 ปัดครึ่งขึ้น 6.25 → 6.3', counts: { OK: 1, WARN: 15 }, rate: '6.3', red: true, total: 16 },
  { id: 'TC-G9-6', title: 'G9 ทศนิยมไม่รู้จบ 66.7', counts: { OK: 2, WARN: 1 }, rate: '66.7', red: true, total: 3 },
];

test.describe('G9/G10 รายงาน', () => {
  test('TC-G10-1 G10 ต่ำกว่าเกณฑ์ 0.1 → แดง (staff1 134 รายการ · staff2 5 รายการ วันเดียวกันกับ G10-2)', async ({ page }) => {
    test.setTimeout(240_000);
    await resetSystem();
    await seedStatuses('staff1', { OK: 107, WARN: 20, ALERT: 7 }, 'a');
    await seedStatuses('staff2', { OK: 4, WARN: 1 }, 'b');
    await uiLogin(page, 'reviewer1');
    await page.goto('/report');
    const u1 = await readReportRow(page, 'U1');
    const u2 = await readReportRow(page, 'U2');
    const e1 = expectedRate(107, 20, 7), e2 = expectedRate(4, 1, 0);
    const okAll = u1['data-ok-rate'] === '79.9' && u1['data-alert'] === 'red' && u1['data-total'] === '134'
      && u2['data-ok-rate'] === '80.0' && u2['data-alert'] === 'none' && u2['data-total'] === '5';
    await banner(page, `TC-G10-1/2 · U1 ${u1['data-ok-rate']} ${u1['data-alert']} total=${u1['data-total']} · U2 ${u2['data-ok-rate']} ${u2['data-alert']} total=${u2['data-total']} · ${okAll ? 'ผ่าน' : 'ไม่ผ่าน'}`, okAll);
    await hold(page, 2500);
    expect(e1.rate).toBe('79.9'); expect(e2.rate).toBe('80.0');
    expect([u1['data-ok-rate'], u1['data-alert'], u1['data-total']]).toEqual(['79.9', 'red', '134']);
    expect([u2['data-ok-rate'], u2['data-alert'], u2['data-total']]).toEqual(['80.0', 'none', '5']);
  });
  // The GIF of TC-G10-2 is the same page, so reuse as a separate recorded check without reseeding.
  test('TC-G10-2 G10 เท่ากับเกณฑ์ → ไม่แดง (ต่อจาก G10-1)', async ({ page }) => {
    await uiLogin(page, 'reviewer1');
    await page.goto('/report');
    const u2 = await readReportRow(page, 'U2');
    const ok = u2['data-ok-rate'] === '80.0' && u2['data-alert'] === 'none' && u2['data-total'] === '5';
    await banner(page, `TC-G10-2 · คาด: 80.0 none total=5 · พบ: ${u2['data-ok-rate']} ${u2['data-alert']} ${u2['data-total']}`, ok);
    await hold(page);
    expect([u2['data-ok-rate'], u2['data-alert'], u2['data-total']]).toEqual(['80.0', 'none', '5']);
  });

  for (const c of RC_CASES) {
    test(`${c.id} ${c.title}`, async ({ page }) => {
      test.setTimeout(240_000);
      await resetSystem();
      await seedStatuses('staff1', c.counts, 'c');
      await uiLogin(page, 'reviewer1');
      await page.goto('/report');
      const u1 = await readReportRow(page, 'U1');
      const ok = u1['data-ok-rate'] === c.rate && u1['data-alert'] === (c.red ? 'red' : 'none') && u1['data-total'] === String(c.total);
      await banner(page, `${c.id} · คาด: ${c.rate} ${c.red ? 'red' : 'none'} total=${c.total} · พบ: ${u1['data-ok-rate']} ${u1['data-alert']} total=${u1['data-total']} · ${ok ? 'ผ่าน' : 'ไม่ผ่าน'}`, ok);
      await hold(page, 2000);
      expect(u1['data-ok-rate']).toBe(c.rate);
      expect(u1['data-alert']).toBe(c.red ? 'red' : 'none');
      expect(u1['data-total']).toBe(String(c.total));
    });
  }

  test('TC-G9-1 G9 ไม่นับ INVALID ERROR ในตัวหาร · total', async ({ page }) => {
    await resetSystem();
    await seedStatuses('staff1', { OK: 4, WARN: 1, INVALID: 2, ERROR: 1 }, 'd');
    await uiLogin(page, 'reviewer1');
    await page.goto('/report');
    const u = await readReportRow(page, 'U1');
    const exp = { 'data-ok-rate': '80.0', 'data-total': '8', 'data-n-ok': '4', 'data-n-warn': '1', 'data-n-alert': '0', 'data-n-invalid': '2', 'data-n-error': '1', 'data-alert': 'none' } as Record<string, string>;
    const ok = Object.entries(exp).every(([k, v]) => (u as any)[k] === v);
    await banner(page, `TC-G9-1 · คาด: 80.0 total=8 4/1/0/2/1 none · พบ: ${u['data-ok-rate']} total=${u['data-total']} ${u['data-n-ok']}/${u['data-n-warn']}/${u['data-n-alert']}/${u['data-n-invalid']}/${u['data-n-error']} ${u['data-alert']}`, ok);
    await hold(page, 2500);
    for (const [k, v] of Object.entries(exp)) expect((u as any)[k], k).toBe(v);
  });

  test('TC-G11-1 CSV ตรงกับ report-row (ต่อจาก G9-1)', async ({ page }) => {
    await uiLogin(page, 'reviewer1');
    await page.goto('/report');
    const date = await page.getByTestId('report-date').inputValue();
    const u1 = await readReportRow(page, 'U1');
    const u2 = await readReportRow(page, 'U2');
    // The browser reports the saved download as "canceled" in this headless setup, so the click is
    // verified through the download event (filename) and the body is fetched from the link's href with the session.
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('report-export-csv').click()]);
    const href = await page.getByTestId('report-export-csv').getAttribute('href');
    const resp = await page.request.get(href!);
    expect(resp.status()).toBe(200);
    expect(resp.headers()['content-type']).toContain('text/csv');
    expect(dl.suggestedFilename()).toBe(`report-${date}.csv`);
    const text = await resp.text();
    const lines = parseCsv(text);
    const cols = (u: typeof u1) => ['data-total', 'data-n-ok', 'data-n-warn', 'data-n-alert', 'data-n-invalid', 'data-n-error', 'data-ok-rate'].map((k) => (u as any)[k]);
    const today = bangkokDate();
    await evidenceCard(page, 'TC-G11-1 CSV เทียบ report-row', [
      ['CSV', text.trim()], ['report-date', date], ['report-row U1', cols(u1).join(',')], ['report-row U2', cols(u2).join(',')],
    ], j(lines[0]) === j('date,unit,total,ok,warn,alert,invalid,error,ok_rate'.split(',')));
    await hold(page, 3000);
    expect(lines[0]).toEqual('date,unit,total,ok,warn,alert,invalid,error,ok_rate'.split(','));
    expect(lines.length).toBe(3);
    expect(date).toBe(today);
    expect(lines[1]).toEqual([date, 'U1', ...cols(u1)]);
    expect(lines[2]).toEqual([date, 'U2', ...cols(u2)]);
    expect(lines[1].join(',')).toBe(`${today},U1,8,4,1,0,2,1,80.0`);
    expect(lines[2].join(',')).toBe(`${today},U2,0,0,0,0,0,0,NA`);
  });

  test('TC-G9-2 G9 ใช้สถานะหลังแก้ผล', async ({ page }) => {
    await resetSystem();
    const names = await seedStatuses('staff1', { OK: 3, WARN: 2 }, 'e');
    const warn = names.find((n) => n.startsWith('n10000_v700_g10700_m1'))!;
    await uiLogin(page, 'reviewer1');
    await page.goto('/report');
    const before = await readReportRow(page, 'U1');
    await page.goto('/results');
    await uiOverride(page, warn, 'OK', 'ปรับตามต้นฉบับ');
    await expect.poll(async () => (await getResults()).find((x) => x.item === warn)!.status).toBe('OK');
    await page.goto('/report');
    const after = await readReportRow(page, 'U1');
    const ok = before['data-ok-rate'] === '60.0' && before['data-alert'] === 'red' && after['data-ok-rate'] === '80.0' && after['data-alert'] === 'none' && before['data-n-ok'] === '3' && after['data-n-ok'] === '4';
    await banner(page, `TC-G9-2 · ก่อน ${before['data-ok-rate']} ${before['data-alert']} ok=${before['data-n-ok']} → หลัง ${after['data-ok-rate']} ${after['data-alert']} ok=${after['data-n-ok']} · ${ok ? 'ผ่าน' : 'ไม่ผ่าน'}`, ok);
    await hold(page, 2500);
    expect([before['data-ok-rate'], before['data-alert'], before['data-n-ok']]).toEqual(['60.0', 'red', '3']);
    expect([after['data-ok-rate'], after['data-alert'], after['data-n-ok']]).toEqual(['80.0', 'none', '4']);
  });

  test('TC-G9-3 ตัวหาร 0 → NA · หน่วยงานไม่มีรายการ', async ({ page }) => {
    await resetSystem();
    await seedStatuses('staff1', { INVALID: 1, ERROR: 1 }, 'f');
    await uiLogin(page, 'reviewer1');
    await page.goto('/report');
    const u1 = await readReportRow(page, 'U1');
    const u2 = await readReportRow(page, 'U2');
    const ok = u1['data-ok-rate'] === 'NA' && u1['data-alert'] === 'none' && u1['data-total'] === '2' && u2['data-ok-rate'] === 'NA' && u2['data-total'] === '0';
    await banner(page, `TC-G9-3 · U1 ${u1['data-ok-rate']} ${u1['data-alert']} total=${u1['data-total']} · U2 ${u2['data-ok-rate']} total=${u2['data-total']} · ${ok ? 'ผ่าน' : 'ไม่ผ่าน'}`, ok);
    await hold(page, 2500);
    expect([u1['data-ok-rate'], u1['data-alert'], u1['data-total']]).toEqual(['NA', 'none', '2']);
    expect([u2['data-ok-rate'], u2['data-total']]).toEqual(['NA', '0']);
  });

  test('TC-G9-4 report-date เริ่มวันนี้ Asia/Bangkok · เปลี่ยนวันได้ (ต่อจาก G9-3)', async ({ page }) => {
    await uiLogin(page, 'reviewer1');
    await page.goto('/report');
    const def = await page.getByTestId('report-date').inputValue();
    const prev = bangkokDate(-1);
    await page.getByTestId('report-date').fill(prev);
    await expect.poll(async () => (await readReportRow(page, 'U1'))['data-total']).toBe('0');
    const u1 = await readReportRow(page, 'U1');
    const u2 = await readReportRow(page, 'U2');
    const ok = def === bangkokDate() && u1['data-ok-rate'] === 'NA' && u2['data-total'] === '0';
    await banner(page, `TC-G9-4 · ค่าเริ่มต้น ${def} (คาด ${bangkokDate()}) · วัน ${prev}: U1 total=${u1['data-total']} ${u1['data-ok-rate']} U2 total=${u2['data-total']} · ${ok ? 'ผ่าน' : 'ไม่ผ่าน'}`, ok);
    await hold(page, 2500);
    expect(def).toBe(bangkokDate());
    expect([u1['data-total'], u1['data-ok-rate'], u2['data-total'], u2['data-ok-rate']]).toEqual(['0', 'NA', '0', 'NA']);
  });
});

// ================================================================ G12
test.describe('G12 สิทธิ์', () => {
  test.beforeAll(async () => {
    await resetSystem();
    expect((await submitAs('staff1', [U1])).status).toBe(201);
    expect((await submitAs('staff2', [U2])).status).toBe(201);
    await waitForFinal([U1, U2], 2);
  });

  test('TC-G12-1 ผู้ส่งงานเห็นเฉพาะหน่วยงานตัวเอง', async ({ page }) => {
    await uiLogin(page, 'staff2');
    await page.goto('/results');
    await expect(resultRow(page, U2)).toHaveCount(1);
    const u1rows = await page.locator('[data-testid="result-row"][data-unit="U1"]').count();
    const ctx = await apiLogin('staff2');
    const rows = (await (await ctx.get('/api/results')).json()).rows as any[];
    await ctx.dispose();
    const apiU1 = rows.filter((r) => r.unit === 'U1').length;
    await banner(page, `TC-G12-1 · staff2: แถว U1 = ${u1rows} (คาด 0) · API U1 = ${apiU1} · เห็น _u2only`, u1rows === 0 && apiU1 === 0);
    await hold(page);
    expect(u1rows).toBe(0);
    expect(apiU1).toBe(0);
    expect((await readRow(page, U2))['data-unit']).toBe('U2');
  });

  test('TC-G12-2 ผู้ตรวจทานเห็นทุกหน่วยงาน', async ({ page }) => {
    await uiLogin(page, 'reviewer1');
    await page.goto('/results');
    const a = await readRow(page, U1, false);
    const b = await readRow(page, U2, false);
    const btns = await page.getByTestId('override-open').count();
    await banner(page, `TC-G12-2 · เห็น ${a['data-unit']} และ ${b['data-unit']} · override-open=${btns}`, a['data-unit'] === 'U1' && b['data-unit'] === 'U2' && btns > 0);
    await hold(page);
    expect([a['data-unit'], b['data-unit']]).toEqual(['U1', 'U2']);
    expect(btns).toBeGreaterThan(0);
  });

  test('TC-G12-3 ผู้ดูแลระบบส่งงานไม่ได้', async ({ page }) => {
    const adm = 'n10000_v700_g10700_m0_adm.jpg';
    await uiLogin(page, 'admin1');
    await page.goto('/submit');
    await page.waitForURL((u) => !u.pathname.startsWith('/submit'), { timeout: 10_000 });
    const landed = new URL(page.url()).pathname;
    const ctx = await apiLogin('admin1');
    const r = await apiSubmit(ctx, [adm]);
    await ctx.dispose();
    const n = await countItems('_adm');
    await evidenceCard(page, 'TC-G12-3 admin1 ส่งงาน', [['/submit → ', landed], ['POST /api/batches', String(r.status)], ['P-COUNT(_adm)', String(n)]], r.status === 403 && n === 0);
    await hold(page, 2000);
    expect(landed).toMatch(/^\/login/);
    expect(r.status).toBe(403);
    expect(n).toBe(0);
  });

  test('TC-G12-4 ผู้ดูแลระบบแก้ผลไม่ได้ (UI)', async ({ page }) => {
    const id = await idOf(U1);
    await uiLogin(page, 'admin1');
    await page.goto('/results');
    await page.waitForURL((u) => u.pathname.startsWith('/login'), { timeout: 10_000 });
    const ctx = await apiLogin('admin1');
    const r = await ctx.post(`/api/results/${id}/override`, { data: { status: 'OK', reason: 'ยอดรวมผิดๆ' } });
    const st = r.status();
    await ctx.dispose();
    await banner(page, `TC-G12-4 · admin1 /results → ${new URL(page.url()).pathname} · override API ${st} (คาด /login · 403)`, st === 403);
    await hold(page);
    expect(st).toBe(403);
  });

  test('TC-G12-5 ผู้ส่งงานเปิด /telemetry /report ไม่ได้', async ({ page }) => {
    await uiLogin(page, 'staff1');
    await expectRedirectLogin(page, '/telemetry');
    await uiLogin(page, 'staff1');
    await expectRedirectLogin(page, '/report');
    const ctx = await apiLogin('staff1');
    const r = await ctx.get('/api/telemetry');
    await ctx.dispose();
    await banner(page, `TC-G12-5 · staff1: /telemetry และ /report → /login · GET /api/telemetry = ${r.status()}`, [401, 403].includes(r.status()));
    await hold(page);
    expect([401, 403]).toContain(r.status());
  });

  test('TC-G12-6 ผู้ดูแลระบบเห็น /telemetry', async ({ page }) => {
    await uiLogin(page, 'admin1');
    await page.goto('/telemetry');
    await expect(page.getByTestId('telemetry-pending')).toBeVisible();
    const pend = Number((await page.getByTestId('telemetry-pending').innerText()).replace(/\D/g, ''));
    await expect(page.getByTestId('upstream-row')).toHaveCount(2);
    const rows = await readUpstreamRows(page);
    await banner(page, `TC-G12-6 · pending=${pend} · upstream-row=${rows.length} · ${rows.map((r) => `${r['data-upstream']}:${r['data-state']}:${r['data-count']}`).join(' ')}`, true);
    await hold(page, 2000);
    expect(pend).toBeGreaterThanOrEqual(0);
    for (const r of rows) {
      expect(r['data-upstream']).toBeTruthy();
      expect(['up', 'down']).toContain(r['data-state']);
      expect(Number.isInteger(Number(r['data-count']))).toBe(true);
    }
  });

  test('TC-G12-7 ไม่ล็อกอินเข้าหน้าใดไม่ได้', async ({ page }) => {
    for (const p of ['/results', '/submit', '/report', '/telemetry']) await expectRedirectLogin(page, p);
    const ctx = await (await import('@playwright/test')).request.newContext({ baseURL: DEFAULT_USE.baseURL });
    const r = await ctx.get('/api/results');
    await ctx.dispose();
    await banner(page, `TC-G12-7 · 4 หน้า → /login · GET /api/results (ไม่มีคุกกี้) = ${r.status()}`, r.status() === 401);
    await hold(page);
    expect(r.status()).toBe(401);
  });

  test('TC-G12-8 ผู้ตรวจทานส่งงานและดู /telemetry ไม่ได้', async ({ page }) => {
    await uiLogin(page, 'reviewer1');
    await expectRedirectLogin(page, '/submit');
    await uiLogin(page, 'reviewer1');
    await expectRedirectLogin(page, '/telemetry');
    await uiLogin(page, 'reviewer1');
    await page.goto('/report');
    await expect(page).toHaveURL(/\/report/);
    const ctx = await apiLogin('reviewer1');
    const r = await apiSubmit(ctx, ['n10000_v700_g10700_m0_rv.jpg']);
    await ctx.dispose();
    await banner(page, `TC-G12-8 · reviewer1: /submit /telemetry → /login · POST /api/batches = ${r.status} · /report เปิดได้`, r.status === 403);
    await hold(page);
    expect(r.status).toBe(403);
  });

  test('TC-G12-9 ผู้ดูแลระบบดูผลและรายงานไม่ได้', async ({ page }) => {
    await uiLogin(page, 'admin1');
    await expectRedirectLogin(page, '/report');
    const ctx = await apiLogin('admin1');
    const a = await ctx.get('/api/results');
    const b = await ctx.get('/api/report');
    await ctx.dispose();
    await banner(page, `TC-G12-9 · admin1: /report → /login · GET /api/results=${a.status()} · GET /api/report=${b.status()}`, a.status() === 403 && b.status() === 403);
    await hold(page);
    expect(a.status()).toBe(403);
    expect(b.status()).toBe(403);
  });
});

// ================================================================ telemetry · NGINX · failover
test.describe('Telemetry / NGINX', () => {
  const names = Array.from({ length: 30 }, (_, i) => `n10000_v700_g10700_m0_t${String(i + 1).padStart(2, '0')}.jpg`);
  let newLines: string[] = [];

  test('TC-SYS-3 2 upstream รับงาน (least_conn) + ล็อก NGINX', async ({ page }) => {
    test.setTimeout(150_000);
    await resetSystem();
    const before = nginxLines().length;
    const t0 = Date.now();
    const r = await submitAs('staff1', names);
    expect(r.status).toBe(201);
    const rows = await waitForFinal(names, 30, 60_000);
    const secs = (Date.now() - t0) / 1000;
    newLines = nginxLines().slice(before);
    await uiLogin(page, 'admin1');
    await page.goto('/telemetry');
    await expect(page.getByTestId('upstream-row')).toHaveCount(2);
    await expect.poll(async () => (await readUpstreamRows(page)).reduce((s, x) => s + Number(x['data-count']), 0)).toBeGreaterThanOrEqual(30);
    const up = await readUpstreamRows(page);
    const ids = new Set(rows.map((x) => x.requestId));
    const mine = newLines.filter((l) => ids.has(l.split('|')[0]));
    const addrs = new Set(mine.map((l) => l.split('|')[2]));
    await banner(page, `TC-SYS-3 · ${up.map((x) => `${x['data-upstream']} count=${x['data-count']} ${x['data-state']}`).join(' · ')} · ${secs.toFixed(1)}s`, true);
    await hold(page, 2000);
    await evidenceCard(page, 'TC-SYS-3 ล็อก NGINX ใหม่', [
      ['บรรทัดใหม่ (ทั้งหมด/ของ 30 รายการ)', `${newLines.length}/${mine.length}`], ['upstream_addr ต่างกัน', [...addrs].join(' , ')],
      ['ตัวอย่าง', mine.slice(0, 4).join('\n')], ['เวลา 30 รายการ (NFR-08 ≤ 60 s)', `${secs.toFixed(1)} s`],
    ], addrs.size >= 2);
    await hold(page, 3000);
    expect(up.length).toBe(2);
    for (const u of up) expect(Number(u['data-count'])).toBeGreaterThan(0);
    expect(rows.every((x) => x.status === 'OK')).toBe(true);
    expect(mine.length).toBe(30);
    expect(addrs.size).toBeGreaterThanOrEqual(2);
    expect(secs).toBeLessThanOrEqual(60);
  });

  test('TC-SYS-7 ล็อก NGINX 1:1 กับ data-request-id (ต่อจาก SYS-3)', async ({ page }) => {
    const rows = (await getResults()).filter((x) => names.includes(x.item));
    expect(rows.length).toBe(30);
    await uiLogin(page, 'reviewer1');
    await page.goto('/results');
    const uiRows = [];
    for (const n of names) uiRows.push(await readRow(page, n, false));
    const bad: string[] = [];
    for (const u of uiRows) {
      const rid = u['data-request-id']!;
      const m = newLines.filter((l) => l.split('|')[0] === rid);
      if (m.length !== 1) { bad.push(`${rid}: ${m.length} บรรทัด`); continue; }
      const f = m[0].split('|');
      if (f.length !== 9) bad.push(`${rid}: ${f.length} ช่อง`);
      else if (f[8] !== 'hw-32b-xp4xcb' || f[7] !== '/v1/chat/completions' || f[5] !== '200') bad.push(`${rid}: ${f.slice(5).join('|')}`);
      else if (f[2] !== u['data-upstream']) bad.push(`${rid}: upstream_addr ${f[2]} ≠ data-upstream ${u['data-upstream']}`);
    }
    await banner(page, `TC-SYS-7 · 30 แถวเทียบล็อก · ไม่ตรง ${bad.length} · ${bad.slice(0, 1).join('')}`, bad.length === 0);
    await hold(page, 2500);
    expect(bad).toEqual([]);
  });

  test('TC-SYS-4 หยุด mock-ai-1 → Failover (ไม่ใช่ ERROR)', async ({ page }) => {
    test.setTimeout(240_000);
    const fo = Array.from({ length: 20 }, (_, i) => `n10000_v700_g10700_m0_f${String(i + 1).padStart(2, '0')}.jpg`);
    await resetSystem();
    let rows: Awaited<ReturnType<typeof waitForFinal>> = [];
    let up: Awaited<ReturnType<typeof readUpstreamRows>> = [];
    try {
      console.log(sh('stop-mock1'));
      await page.waitForTimeout(10_000);
      const r = await submitAs('staff1', fo);
      expect(r.status).toBe(201);
      rows = await waitForFinal(fo, 20, 120_000);
      await uiLogin(page, 'admin1');
      await page.goto('/telemetry');
      await expect(page.getByTestId('upstream-row')).toHaveCount(2);
      await expect.poll(async () => (await readUpstreamRows(page)).filter((x) => x['data-state'] === 'down').length, { timeout: 15_000 }).toBe(1);
      up = await readUpstreamRows(page);
      const nonErr = rows.filter((x) => x.status !== 'ERROR').length;
      await banner(page, `TC-SYS-4 · ไม่ใช่ ERROR ${nonErr}/20 · ${up.map((x) => `${x['data-upstream']}=${x['data-state']}(${x['data-count']})`).join(' ')}`, nonErr === 20);
      await hold(page, 2500);
    } finally {
      console.log(sh('start-mock1'));
    }
    expect(rows.length).toBe(20);
    expect(rows.filter((x) => x.status === 'ERROR').length).toBe(0);
    expect(rows.every((x) => x.status === 'OK')).toBe(true);
    expect(up.filter((x) => x['data-state'] === 'down').length).toBe(1);
    expect(up.filter((x) => x['data-state'] === 'up').length).toBe(1);
  });

  test.afterAll(async () => {
    // safety net: mock-ai-1 must always be running again
    sh('start-mock1');
    await new Promise((r) => setTimeout(r, 5000));
    console.log(sh('status'));
  });
});
