/**
 * TEST-PLAN 3.2–3.5 · batch intake G1 G2 G3 · Dispatcher G4 G5 · queue ceiling 429 G6 (29 TC)
 *   group 3 (P-RESET once): TC-G1-1…5 · TC-G2-1…7 · TC-G3-1…4
 *   group 4 (P-RESET per TC): TC-G4-1 · TC-G4-2 · TC-G5-1 (→ G5-2 · G5-3 · G5-4 continue)
 *   group 5 (P-RESET + P-PAUSE · chained): TC-G6-1…7 — each TC re-checks its precondition P
 *     (ensureG6Pending) so a failure of one TC does not invalidate the next ones.
 * Large batches (G4 · G6 · 200 items) are prepared through the API; the video shows only results.
 * Run (from app/): npx playwright test -c test/e2e/playwright.config.ts test/e2e/dispatcher.spec.ts
 * GIF:            bash test/e2e/tools/to-gif.sh TC-G1-1 … (or all)
 */
import type { Page } from '@playwright/test';
import {
  test, expect, DEFAULT_USE, resetSystem, pauseDispatcher, resumeDispatcher, apiLogin, apiSubmit, uiSubmit,
  waitForFinal, readRow, resultRow, readAttrs, ROW_ATTRS, getResults, banner, evidenceCard, hold,
  type SubmitResult,
} from './helpers';
import {
  OKN, gFiles, okNames, base, apiSubmitAs, countExact, apiPending, loginAs, uiPending, uiSubmitMaybe,
  submitErrorText, ensureG6Pending, pageRowsBySeq, seqOverlay,
} from './helpers-g';

test.use(DEFAULT_USE);

const yes = (b: boolean) => (b ? 'ผ่าน' : 'ไม่ผ่าน');
const ra = (r: SubmitResult | null) => r?.headers['retry-after'] ?? '(ไม่มี)';
const bodyStr = (r: SubmitResult | null) => (r ? (typeof r.body === 'string' ? r.body : JSON.stringify(r.body)) : '(ไม่มีคำขอ)');

async function totalRows(): Promise<number> {
  return (await getResults()).length;
}

/** UI submit as staff1 and check the outcome · returns {res, err}. */
async function staffUiSubmit(page: Page, files: string[], urgent = false) {
  await loginAs(page, 'staff1');
  await page.goto('/submit');
  const res = await uiSubmitMaybe(page, files, urgent);
  await page.waitForTimeout(600);
  const err = await submitErrorText(page);
  return { res, err };
}

// ============================================================================ group 3 · G1 G2 G3
test.describe('รับชุด G1 · G2 · G3', () => {
  test.beforeAll(async () => {
    await resetSystem();
  });

  /** Shared body for "accepted" UI batches: 201 · no submit-error · Δ = n. */
  async function acceptCase(page: Page, id: string, label: string, names: string[], urgent: boolean, opts: { wait?: boolean; urgentAttr?: string } = {}) {
    const files = gFiles(names);
    const before = await countExact(names);
    const { res, err } = await staffUiSubmit(page, files, urgent);
    await banner(page, `${id} · ${label} · คาด: 201 · ไม่มี submit-error · Δ = ${names.length}\nพบ: HTTP ${res?.status} · submit-error="${err}"`);
    let finals: string[] = [];
    if (opts.wait) finals = (await waitForFinal(names, names.length)).map((r) => r.status);
    const delta = (await countExact(names)) - before;
    await page.goto('/results');
    const urgentVals: string[] = [];
    if (opts.urgentAttr !== undefined) {
      for (const n of names) urgentVals.push((await readRow(page, n))['data-urgent'] ?? 'null');
    } else {
      await readRow(page, names[0]);
    }
    const urgentOk = opts.urgentAttr === undefined || urgentVals.every((v) => v === opts.urgentAttr);
    const statusOk = !opts.wait || finals.every((s) => s === 'OK');
    const pass = res?.status === 201 && err === '' && delta === names.length && urgentOk && statusOk;
    await banner(page, `${id} · ${label}\nคาด: 201 · Δ=${names.length}${opts.urgentAttr !== undefined ? ` · data-urgent=${opts.urgentAttr}` : ''}${opts.wait ? ' · OK' : ''}`
      + ` · พบ: HTTP ${res?.status} · Δ=${delta}${urgentVals.length ? ` · data-urgent=[${urgentVals.join(',')}]` : ''}${finals.length ? ` · ${finals.join(',')}` : ''} · ${yes(pass)}`, pass);
    await hold(page, 1500);
    expect(res, 'POST /api/batches sent').not.toBeNull();
    expect(res!.status, bodyStr(res)).toBe(201);
    expect(err, 'submit-error').toBe('');
    expect(delta, 'Δ').toBe(names.length);
    if (opts.urgentAttr !== undefined) expect(urgentVals, 'data-urgent').toEqual(names.map(() => opts.urgentAttr));
    if (opts.wait) expect(finals, 'final status').toEqual(names.map(() => 'OK'));
  }

  /** Shared body for "rejected" UI batches: 400 · submit-error visible · Δ = 0. */
  async function rejectCase(page: Page, id: string, label: string, names: string[], urgent: boolean) {
    const files = gFiles(names);
    const before = await countExact(names);
    const { res, err } = await staffUiSubmit(page, files, urgent);
    await page.waitForTimeout(1500);
    const delta = (await countExact(names)) - before;
    const pass = res?.status === 400 && err !== '' && delta === 0;
    await banner(page, `${id} · ${label}\nคาด: 400 · submit-error · Δ=0 · พบ: HTTP ${res?.status} · Δ=${delta} · submit-error="${err.slice(0, 60)}" · ${yes(pass)}`, pass);
    await hold(page, 1500);
    expect(res, 'POST /api/batches sent').not.toBeNull();
    expect(res!.status, bodyStr(res)).toBe(400);
    expect(err, 'submit-error visible').not.toBe('');
    expect(delta, 'Δ (ไม่บันทึกรายการใด)').toBe(0);
  }

  test('TC-G1-1 G1 ชุดว่าง 0 ไฟล์ (API + UI)', async ({ page }) => {
    const before = await totalRows();
    // (ก) API multipart with no file
    const ctx = await apiLogin('staff1');
    const api = await apiSubmit(ctx, [], false);
    await ctx.dispose();
    await evidenceCard(page, 'TC-G1-1 (ก) POST /api/batches ไม่มีไฟล์ · staff1', [
      ['request', 'POST /api/batches · multipart: urgent=false · files[] = (ไม่มี)'],
      ['คาด', 'HTTP 400'], ['พบ', `HTTP ${api.status}`], ['body', bodyStr(api)],
    ], api.status === 400);
    await hold(page, 2000);
    // (ข) UI: click submit-send without selecting files
    await loginAs(page, 'staff1');
    await page.goto('/submit');
    const ui = await uiSubmitMaybe(page, [], false, 3000);
    await page.waitForTimeout(600);
    const err = await submitErrorText(page);
    const delta = (await totalRows()) - before;
    const pass = api.status === 400 && err !== '' && delta === 0 && (ui === null || ui.status === 400);
    await banner(page, `TC-G1-1 · ชุดว่าง · คาด: (ก) 400 (ข) submit-error · Δ=0\nพบ: (ก) HTTP ${api.status} · (ข) ${ui ? `HTTP ${ui.status}` : 'ไม่ส่งคำขอ'} submit-error="${err.slice(0, 50)}" · Δ=${delta} · ${yes(pass)}`, pass);
    await hold(page, 1500);
    expect(api.status, bodyStr(api)).toBe(400);
    if (ui) expect(ui.status, bodyStr(ui)).toBe(400);
    expect(err, 'submit-error visible').not.toBe('');
    expect(delta, 'Δ').toBe(0);
  });

  test('TC-G1-2 G1 ขอบล่าง 1 ไฟล์', async ({ page }) => {
    await acceptCase(page, 'TC-G1-2', 'ขอบล่าง 1 ไฟล์', [`${OKN}b01.jpg`], false, { wait: true });
  });

  test('TC-G1-3 G1 ต่ำกว่าเส้น 29 ไฟล์', async ({ page }) => {
    await acceptCase(page, 'TC-G1-3', 'ต่ำกว่าเส้น 29 ไฟล์', okNames('c', 1, 29), false);
  });

  test('TC-G1-4 G1 เท่ากับเส้น 30 ไฟล์ + เสร็จใน 60 วินาที', async ({ page }) => {
    test.setTimeout(180_000);
    const names = okNames('d', 1, 30);
    const files = gFiles(names);
    const before = await countExact(names);
    await loginAs(page, 'staff1');
    await page.goto('/submit');
    const t0 = Date.now();
    const res = await uiSubmitMaybe(page, files, false);
    await page.waitForTimeout(300);
    const err = await submitErrorText(page);
    await banner(page, `TC-G1-4 · 30 ไฟล์ · พบ HTTP ${res?.status} · กำลังรอสถานะสุดท้าย (≤ 60 วินาที)…`);
    let rows: Awaited<ReturnType<typeof waitForFinal>> = [];
    let waitErr = '';
    try {
      rows = await waitForFinal(names, 30, 60_000);
    } catch (e) {
      waitErr = (e as Error).message;
    }
    const secs = (Date.now() - t0) / 1000;
    const delta = (await countExact(names)) - before;
    await page.goto('/results');
    await readRow(page, names[29]);
    const pass = res?.status === 201 && err === '' && delta === 30 && !waitErr && secs <= 60;
    await banner(page, `TC-G1-4 · เท่ากับเส้น 30 ไฟล์\nคาด: 201 · Δ=30 · ครบ 30 ใน ≤ 60 วินาที · พบ: HTTP ${res?.status} · Δ=${delta} · สุดท้าย ${rows.length}/30 ใน ${secs.toFixed(1)} วินาที · ${yes(pass)}`, pass);
    await hold(page, 1500);
    expect(res!.status, bodyStr(res)).toBe(201);
    expect(err).toBe('');
    expect(delta).toBe(30);
    expect(waitErr, 'all 30 final within 60 s').toBe('');
    expect(secs).toBeLessThanOrEqual(60);
  });

  test('TC-G1-5 G1 สูงกว่าเส้น 31 ไฟล์', async ({ page }) => {
    await rejectCase(page, 'TC-G1-5', 'สูงกว่าเส้น 31 ไฟล์', okNames('e', 1, 31), false);
  });

  test('TC-G2-1 G2 ต่ำกว่าเส้น 5,242,879 ไบต์', async ({ page }) => {
    await acceptCase(page, 'TC-G2-1', '5,242,879 ไบต์', [`${OKN}s5242879.jpg`], false);
  });

  test('TC-G2-2 G2 เท่ากับเส้น 5,242,880 ไบต์', async ({ page }) => {
    await acceptCase(page, 'TC-G2-2', '5,242,880 ไบต์', [`${OKN}s5242880.jpg`], false, { wait: true });
  });

  test('TC-G2-3 G2 สูงกว่าเส้น 5,242,881 ไบต์ ปนไฟล์ปกติ', async ({ page }) => {
    await rejectCase(page, 'TC-G2-3', '5,242,881 ไบต์ + g01 + g02', [`${OKN}s5242881.jpg`, `${OKN}g01.jpg`, `${OKN}g02.jpg`], false);
  });

  test('TC-G2-4 G2 ชนิด PNG', async ({ page }) => {
    await acceptCase(page, 'TC-G2-4', 'PNG', [`${OKN}png.png`], false, { wait: true });
  });

  test('TC-G2-5 G2 GIF ปนในชุด', async ({ page }) => {
    await rejectCase(page, 'TC-G2-5', 'bad_type.gif + h01.jpg', ['bad_type.gif', `${OKN}h01.jpg`], false);
  });

  test('TC-G2-6 G2 PDF (API)', async ({ page }) => {
    const names = ['bad_type.pdf'];
    const before = await countExact(names);
    const res = await apiSubmitAs('staff1', gFiles(names), false);
    const delta = (await countExact(names)) - before;
    const pass = res.status === 400 && delta === 0;
    await evidenceCard(page, `TC-G2-6 · G2 PDF · คาด 400 · Δ=0 · ${yes(pass)}`, [
      ['request', 'POST /api/batches (staff1) · files[] = bad_type.pdf (%PDF-1.4) · urgent=false'],
      ['เหตุผลที่ใช้ API', 'submit-files มี accept=".jpg,.jpeg,.png" จึงส่งผ่าน API'],
      ['คาด', 'HTTP 400 · Δ = 0'], ['พบ', `HTTP ${res.status} · Δ = ${delta}`], ['body', bodyStr(res)],
    ], pass);
    await hold(page, 3000);
    expect(res.status, bodyStr(res)).toBe(400);
    expect(delta).toBe(0);
  });

  test('TC-G2-7 G2 ตรวจ magic bytes ไม่ใช่นามสกุล', async ({ page }) => {
    await rejectCase(page, 'TC-G2-7', 'fake_gif.jpg (เนื้อ GIF)', ['fake_gif.jpg'], false);
  });

  test('TC-G3-1 G3 ต่ำกว่าเส้น ด่วน 4', async ({ page }) => {
    await acceptCase(page, 'TC-G3-1', 'ด่วน 4', okNames('u', 1, 4), true, { urgentAttr: 'true' });
  });

  test('TC-G3-2 G3 เท่ากับเส้น ด่วน 5', async ({ page }) => {
    await acceptCase(page, 'TC-G3-2', 'ด่วน 5', okNames('v', 1, 5), true, { urgentAttr: 'true' });
  });

  test('TC-G3-3 G3 สูงกว่าเส้น ด่วน 6', async ({ page }) => {
    await rejectCase(page, 'TC-G3-3', 'ด่วน 6', okNames('w', 1, 6), true);
  });

  test('TC-G3-4 ชุดปกติ 6 ไม่ถูกจำกัดด้วย G3', async ({ page }) => {
    await acceptCase(page, 'TC-G3-4', 'ปกติ 6', okNames('x', 1, 6), false, { urgentAttr: 'false' });
  });
});

// ============================================================================ group 4 · G4 G5
test.describe('Dispatcher G4 · G5', () => {
  /** Verify the seq table on /results (reviewer1) against `expected` short names. */
  async function seqCase(page: Page, id: string, names: string[], expected: string[], extra: (seqs: number[], rows: { item: string; urgent: string }[]) => string[]) {
    await waitForFinal(names, names.length);
    await loginAs(page, 'reviewer1');
    await page.goto('/results');
    const rows = await pageRowsBySeq(page, names);
    await seqOverlay(page, rows, expected);
    const got = rows.map((r) => r.item.replace(OKN, '').replace(/\.jpg$/, ''));
    const seqs = rows.map((r) => Number(r.seq));
    const seqOk = seqs.join(',') === names.map((_, i) => i + 1).join(',');
    const orderOk = got.join(' ') === expected.join(' ');
    const problems = extra(seqs, rows);
    const pass = seqOk && orderOk && problems.length === 0;
    await banner(page, `${id} · คาด seq 1–${names.length}: ${expected.join(' ')}\nพบ: ${got.join(' ')} · seq ${seqOk ? 'ต่อเนื่อง' : `[${seqs.join(',')}]`}${problems.length ? ' · ' + problems.join(' · ') : ''} · ${yes(pass)}`, pass);
    await hold(page, 2500);
    expect(rows.length, 'rows on /results').toBe(names.length);
    expect(seqs, 'data-seq 1…n no gap / duplicate').toEqual(names.map((_, i) => i + 1));
    expect(got, 'order by data-seq').toEqual(expected);
    expect(problems).toEqual([]);
  }

  test('TC-G4-1 G4 มีปกติรอ ด่วนติดกันไม่เกิน 4 (4:1)', async ({ page }) => {
    await resetSystem();
    await pauseDispatcher();
    const N = okNames('N', 1, 10);
    const U1 = okNames('U', 1, 5);
    const U2 = okNames('U', 6, 10);
    try {
      expect((await apiSubmitAs('staff1', gFiles(N), false)).status).toBe(201);
      expect((await apiSubmitAs('staff1', gFiles(U1), true)).status).toBe(201);
      expect((await apiSubmitAs('staff1', gFiles(U2), true)).status).toBe(201);
    } finally {
      await resumeDispatcher();
    }
    const expected = ['U01', 'U02', 'U03', 'U04', 'N01', 'U05', 'U06', 'U07', 'U08', 'N02', 'U09', 'U10', 'N03',
      'N04', 'N05', 'N06', 'N07', 'N08', 'N09', 'N10'];
    await seqCase(page, 'TC-G4-1', [...N, ...U1, ...U2], expected, (seqs, rows) => {
      const p: string[] = [];
      // no run of > 4 urgent while normal items are still waiting (normal remain until the last normal seq)
      const lastNormal = Math.max(...rows.map((r, i) => (r.urgent === 'false' ? i : -1)));
      let run = 0;
      rows.forEach((r, i) => {
        run = r.urgent === 'true' ? run + 1 : 0;
        if (run > 4 && i < lastNormal) p.push(`ด่วนติดกัน ${run} ที่ seq ${seqs[i]}`);
      });
      const n03 = rows.find((r) => r.item.endsWith('N03.jpg'));
      const n03Seq = n03 ? seqs[rows.indexOf(n03)] : NaN;
      const maxU = Math.max(...rows.map((r, i) => (r.urgent === 'true' ? seqs[i] : -1)));
      if (!(maxU < n03Seq)) p.push(`seq ด่วนสูงสุด ${maxU} ไม่ < seq N03 ${n03Seq}`);
      return p;
    });
  });

  test('TC-G4-2 G4 ไม่มีปกติรอ ด่วนติดกันได้ไม่จำกัด', async ({ page }) => {
    await resetSystem();
    await pauseDispatcher();
    const A = okNames('A', 1, 10);
    try {
      expect((await apiSubmitAs('staff1', gFiles(A.slice(0, 5)), true)).status).toBe(201);
      expect((await apiSubmitAs('staff1', gFiles(A.slice(5)), true)).status).toBe(201);
    } finally {
      await resumeDispatcher();
    }
    await seqCase(page, 'TC-G4-2', A, A.map((n) => n.replace(OKN, '').replace('.jpg', '')), (_s, rows) =>
      rows.filter((r) => r.urgent !== 'true').map((r) => `${r.item} ไม่ใช่ด่วน`));
  });

  const G5 = { fail2: `${OKN}fail2.jpg`, poison: `${OKN}poison.jpg`, ok1: `${OKN}ok1.jpg` };
  const G5_ALL = [G5.fail2, G5.poison, G5.ok1];

  /** G5-2/3/4 continue from G5-1; rebuild the batch through the API if it is missing. */
  async function ensureG5() {
    const rows = (await getResults()).filter((r) => G5_ALL.includes(r.item));
    if (G5_ALL.every((n) => rows.some((r) => r.item === n))) {
      await waitForFinal(G5_ALL, 3);
      return;
    }
    await resetSystem();
    expect((await apiSubmitAs('staff1', gFiles(G5_ALL), false)).status).toBe(201);
    await waitForFinal(G5_ALL, 3);
  }

  async function g5Row(page: Page, id: string, item: string, expStatus: string, expAttempts: string) {
    await loginAs(page, 'staff1');
    await page.goto('/results');
    await banner(page, `${id} · ${item.replace(OKN, '')} · คาด: ${expStatus} · data-attempts=${expAttempts}`);
    return readRow(page, item);
  }

  test('TC-G5-1 G5 ล้มเหลว 2 ครั้ง ครั้งที่ 3 สำเร็จ', async ({ page }) => {
    await resetSystem();
    await loginAs(page, 'staff1');
    await page.goto('/submit');
    await banner(page, 'TC-G5-1 · ส่ง 3 ไฟล์ (fail2 · poison · ok1) ผ่าน /submit');
    const res = await uiSubmit(page, gFiles(G5_ALL), false);
    expect(res.status, bodyStr(res)).toBe(201);
    await waitForFinal(G5_ALL, 3);
    const row = await g5Row(page, 'TC-G5-1', G5.fail2, 'OK', '3');
    const pass = row['data-status'] === 'OK' && row['data-attempts'] === '3';
    await banner(page, `TC-G5-1 · fail2 · คาด: OK · attempts=3\nพบ: data-status=${row['data-status']} · data-attempts=${row['data-attempts']} · data-seq=${row['data-seq']} · ${yes(pass)}`, pass);
    await hold(page, 1500);
    expect(row['data-status']).toBe('OK');
    expect(row['data-attempts']).toBe('3');
  });

  test('TC-G5-2 G5 ล้มเหลว 3 ครั้ง ERROR ไม่มีครั้งที่ 4', async ({ page }) => {
    await ensureG5();
    const r1 = await g5Row(page, 'TC-G5-2', G5.poison, 'ERROR', '3');
    await banner(page, `TC-G5-2 · poison · อ่านครั้งแรก: ${r1['data-status']} attempts=${r1['data-attempts']} · รอเพิ่ม 5 วินาที…`);
    await page.waitForTimeout(5000);
    await page.reload();
    const r2 = await readRow(page, G5.poison);
    const seqOk = /^\d+$/.test(r2['data-seq'] ?? '') && r1['data-seq'] === r2['data-seq'];
    const pass = r1['data-status'] === 'ERROR' && r1['data-attempts'] === '3' && r2['data-status'] === 'ERROR' && r2['data-attempts'] === '3' && seqOk;
    await banner(page, `TC-G5-2 · poison · คาด: ERROR · attempts=3 และยัง 3 หลังรอ 5 วินาที · seq ค่าเดียว\nพบ: ${r1['data-status']}/${r1['data-attempts']} → ${r2['data-status']}/${r2['data-attempts']} · data-seq=${r1['data-seq']}→${r2['data-seq']} · ${yes(pass)}`, pass);
    await hold(page, 1500);
    expect(r1['data-status']).toBe('ERROR');
    expect(r1['data-attempts']).toBe('3');
    expect(r2['data-status']).toBe('ERROR');
    expect(r2['data-attempts'], 'no 4th attempt').toBe('3');
    expect(r2['data-seq'], 'single data-seq').toMatch(/^\d+$/);
    expect(r2['data-seq']).toBe(r1['data-seq']);
  });

  test('TC-G5-3 G5 รายการอื่นในชุดไม่ได้รับผลกระทบ', async ({ page }) => {
    await ensureG5();
    const row = await g5Row(page, 'TC-G5-3', G5.ok1, 'OK', '1');
    const pass = row['data-status'] === 'OK' && row['data-attempts'] === '1';
    await banner(page, `TC-G5-3 · ok1 (ชุดเดียวกับ fail2/poison) · คาด: OK · attempts=1\nพบ: data-status=${row['data-status']} · data-attempts=${row['data-attempts']} · ${yes(pass)}`, pass);
    await hold(page, 1500);
    expect(row['data-status']).toBe('OK');
    expect(row['data-attempts']).toBe('1');
  });

  test('TC-G5-4 G5 ผู้ส่งส่งรายการ ERROR ใหม่ได้', async ({ page }) => {
    await ensureG5();
    const old = (await getResults()).filter((r) => r.item === G5.poison);
    expect(old.length, 'original poison row').toBe(1);
    await loginAs(page, 'staff1');
    await page.goto('/submit');
    await banner(page, 'TC-G5-4 · ส่ง poison ซ้ำเป็นชุดใหม่');
    const res = await uiSubmit(page, gFiles([G5.poison]), false);
    expect(res.status, bodyStr(res)).toBe(201);
    await waitForFinal([G5.poison], 2);
    await page.goto('/results');
    const loc = resultRow(page, G5.poison);
    await expect(loc).toHaveCount(2);
    const ids = await loc.evaluateAll((els) => els.map((e) => e.getAttribute('data-id')));
    const top = await readAttrs(loc.nth(0), ROW_ATTRS);
    const bottom = await readAttrs(loc.nth(1), ROW_ATTRS);
    for (const i of [0, 1]) await loc.nth(i).evaluate((el: HTMLElement, k) => { el.style.outline = '3px solid #e91e63'; el.style.background = k ? '#e3f2fd' : '#fff3c4'; }, i);
    const newIsTop = ids[0] !== old[0].id && ids[1] === old[0].id;
    const pass = newIsTop && top['data-status'] === 'ERROR' && top['data-attempts'] === '3' && bottom['data-status'] === 'ERROR'
      && bottom['data-attempts'] === '3' && top['data-request-id'] !== bottom['data-request-id']
      && bottom['data-request-id'] === old[0].requestId;
    await banner(page, `TC-G5-4 · poison 2 แถว · คาด: แถวใหม่บนสุด ERROR/3 request-id ต่าง · แถวเดิม ERROR/3\nพบ: บน ${top['data-status']}/${top['data-attempts']} rid=${top['data-request-id']?.slice(0, 8)} · ล่าง ${bottom['data-status']}/${bottom['data-attempts']} rid=${bottom['data-request-id']?.slice(0, 8)} · ${yes(pass)}`, pass);
    await hold(page, 2000);
    expect(ids[0], 'new row on top').not.toBe(old[0].id);
    expect(ids[1], 'old row below').toBe(old[0].id);
    expect(top['data-status']).toBe('ERROR');
    expect(top['data-attempts']).toBe('3');
    expect(top['data-request-id']).not.toBe(bottom['data-request-id']);
    expect(bottom['data-status']).toBe('ERROR');
    expect(bottom['data-attempts']).toBe('3');
    expect(bottom['data-request-id'], 'old row unchanged').toBe(old[0].requestId);
  });
});

// ============================================================================ group 5 · G6 (429)
test.describe('เพดาน 429 G6', () => {
  /** API batch that must be rejected with 429 + Retry-After · evidence card. */
  async function tooMany(page: Page, id: string, user: 'staff1' | 'staff2', names: string[], expRA: string) {
    await ensureG6Pending(200);
    const p = await apiPending();
    const res = await apiSubmitAs(user, gFiles(names), false);
    const delta = await countExact(names);
    const pAfter = await apiPending();
    const pass = res.status === 429 && ra(res) === expRA && delta === 0 && pAfter === 200;
    await evidenceCard(page, `${id} · G6 P + n = ${p + names.length} · คาด 429 Retry-After: ${expRA} · ${yes(pass)}`, [
      ['request', `POST /api/batches (${user}) · ชุดปกติ n = ${names.length} (${base(names[0]).replace(OKN, '')} … ${base(names[names.length - 1]).replace(OKN, '')})`],
      ['P ก่อนส่ง (telemetry pending)', String(p)],
      ['คาด', `HTTP 429 · Retry-After: ${expRA} = max(60, ⌈(${p} + ${names.length} − 200) ÷ 8⌉ × 60) · Δ = 0`],
      ['พบ', `HTTP ${res.status} · Retry-After: ${ra(res)} · Δ = ${delta} · P หลังส่ง = ${pAfter}`],
      ['body', bodyStr(res)],
    ], pass);
    await hold(page, 3500);
    expect(p, 'P before').toBe(200);
    expect(res.status, bodyStr(res)).toBe(429);
    expect(ra(res), 'Retry-After').toBe(expRA);
    expect(delta, 'Δ').toBe(0);
    expect(pAfter).toBe(200);
  }

  test('TC-G6-1 G6 P + n = 199 รับ', async ({ page }) => {
    test.setTimeout(120_000);
    await ensureG6Pending(169);
    const names = okNames('q', 170, 199, 3);
    const res = await apiSubmitAs('staff1', gFiles(names), false);
    await evidenceCard(page, 'TC-G6-1 · P = 169 · ชุดปกติ n = 30 (q170…q199) · คาด 201', [
      ['request', 'POST /api/batches (staff1) · 30 ไฟล์ · urgent=false · Dispatcher หยุดอยู่'],
      ['คาด', 'HTTP 201 · telemetry-pending = 199'], ['พบ', `HTTP ${res.status}`], ['body', bodyStr(res)],
    ], res.status === 201);
    await hold(page, 2500);
    const pend = await uiPending(page);
    const pass = res.status === 201 && pend === 199;
    await banner(page, `TC-G6-1 · P + n = 199 · คาด: 201 · telemetry-pending = 199\nพบ: HTTP ${res.status} · telemetry-pending = ${pend} · ${yes(pass)}`, pass);
    await hold(page, 1500);
    expect(res.status, bodyStr(res)).toBe(201);
    expect(pend).toBe(199);
  });

  test('TC-G6-2 G6 P + n = 200 รับ', async ({ page }) => {
    test.setTimeout(120_000);
    await ensureG6Pending(199);
    const { res, err } = await staffUiSubmit(page, gFiles(okNames('q', 200, 200, 3)), false);
    await banner(page, `TC-G6-2 · P = 199 · ส่ง q200 · พบ HTTP ${res?.status} · submit-error="${err}"`);
    await hold(page, 1500);
    const pend = await uiPending(page);
    const pass = res?.status === 201 && err === '' && pend === 200;
    await banner(page, `TC-G6-2 · P + n = 200 · คาด: 201 · ไม่มี submit-error · telemetry-pending = 200\nพบ: HTTP ${res?.status} · submit-error="${err}" · telemetry-pending = ${pend} · ${yes(pass)}`, pass);
    await hold(page, 1500);
    expect(res!.status, bodyStr(res)).toBe(201);
    expect(err).toBe('');
    expect(pend).toBe(200);
  });

  test('TC-G6-3 G6 P + n = 201 ได้ 429 Retry-After 60', async ({ page }) => {
    test.setTimeout(120_000);
    await ensureG6Pending(200);
    const names = okNames('q', 201, 201, 3);
    const { res, err } = await staffUiSubmit(page, gFiles(names), false);
    const cnt = await countExact(names);
    const pass = res?.status === 429 && ra(res) === '60' && err !== '' && cnt === 0;
    await banner(page, `TC-G6-3 · P = 200 · ส่ง q201 · คาด: 429 · Retry-After: 60 · submit-error · P-COUNT(q201)=0\nพบ: HTTP ${res?.status} · Retry-After: ${ra(res)} · P-COUNT=${cnt} · submit-error="${err.slice(0, 60)}" · ${yes(pass)}`, pass);
    await hold(page, 2500);
    expect(res, 'POST /api/batches sent').not.toBeNull();
    expect(res!.status, bodyStr(res)).toBe(429);
    expect(ra(res), 'Retry-After').toBe('60');
    expect(err, 'submit-error visible').not.toBe('');
    expect(cnt, 'P-COUNT(q201)').toBe(0);
  });

  test('TC-G6-4 G6 Retry-After ที่ P + n = 208', async ({ page }) => {
    test.setTimeout(120_000);
    await tooMany(page, 'TC-G6-4', 'staff1', okNames('r', 1, 8), '60');
  });

  test('TC-G6-5 G6 Retry-After ที่ P + n = 209', async ({ page }) => {
    test.setTimeout(120_000);
    await tooMany(page, 'TC-G6-5', 'staff1', okNames('t', 1, 9), '120');
  });

  test('TC-G6-6 G6 Retry-After ที่ P + n = 217 ข้ามหน่วยงาน', async ({ page }) => {
    test.setTimeout(120_000);
    await tooMany(page, 'TC-G6-6', 'staff2', okNames('y', 1, 17), '180');
  });

  test('TC-G6-7 G6 ชุดด่วนไม่ถูกนับและไม่ถูกปฏิเสธ + คิวระบาย', async ({ page }) => {
    test.setTimeout(300_000);
    await ensureG6Pending(200);
    const urgent = okNames('qu', 1, 5, 1);
    const { res, err } = await staffUiSubmit(page, gFiles(urgent), true);
    const pendAfterUrgent = await uiPending(page);
    await banner(page, `TC-G6-7 · ชุดด่วน 5 ขณะ P = 200 · พบ HTTP ${res?.status} · telemetry-pending = ${pendAfterUrgent} (คาด 200) · กำลัง P-RESUME และรอคิวระบาย…`);
    await resumeDispatcher();
    const all = [...okNames('q', 1, 200, 3), ...urgent];
    let waitErr = '';
    let rows: Awaited<ReturnType<typeof waitForFinal>> = [];
    try {
      rows = await waitForFinal(all, all.length, 120_000);
    } catch (e) {
      waitErr = (e as Error).message;
    }
    const total = (await getResults()).length;
    const nOk = rows.filter((r) => r.status === 'OK').length;
    await loginAs(page, 'reviewer1');
    await page.goto('/results');
    const okBtn = page.locator('[data-testid="results-count"][data-status="OK"]');
    const okCount = await okBtn.getAttribute('data-count');
    await okBtn.evaluate((e: HTMLElement) => { e.style.outline = '3px solid #e91e63'; });
    await banner(page, `TC-G6-7 · /results · คาด 205 แถว OK ครบ · พบ: ทั้งหมด ${total} · OK ${nOk} (results-count OK = ${okCount})`);
    await hold(page, 2000);
    const pendEnd = await uiPending(page);
    const pass = res?.status === 201 && err === '' && pendAfterUrgent === 200 && !waitErr && total === 205 && nOk === 205 && pendEnd === 0;
    await banner(page, `TC-G6-7 · คาด: ด่วน 201 · pending ยัง 200 · 205 แถว OK ครบ · pending → 0\nพบ: HTTP ${res?.status} · pending หลังรับด่วน ${pendAfterUrgent} · แถวทั้งหมด ${total} · OK ${nOk} · pending ตอนนี้ ${pendEnd} · ${yes(pass)}`, pass);
    await hold(page, 2000);
    expect(res!.status, bodyStr(res)).toBe(201);
    expect(err).toBe('');
    expect(pendAfterUrgent, 'pending after urgent batch').toBe(200);
    expect(waitErr, 'all 205 final within 120 s').toBe('');
    expect(total, 'rows in system (429 batches have no rows)').toBe(205);
    expect(nOk, 'all OK').toBe(205);
    expect(pendEnd, 'pending drained').toBe(0);
  });
});
