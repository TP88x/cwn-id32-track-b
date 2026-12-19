/**
 * Shared helpers for InvoiceFlow phase D E2E (black-box) · TEST-PLAN 2.3 common steps.
 *  P-RESET resetSystem · P-PAUSE/P-RESUME setDispatcher · P-LOGIN uiLogin / apiLogin
 *  P-UI-SUBMIT uiSubmit · P-API-SUBMIT apiSubmit · P-WAIT waitForFinal · P-ROW readRow
 *  P-REPORT readReportRow · P-COUNT countItems · banner / evidenceCard for GIF captions
 * The exported `test` saves each test's video as test-results/videos/<TC-id>.webm.
 */
import { test as base, expect, request as pwRequest, type APIRequestContext, type APIResponse, type Page, type Locator } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

export const BASE_URL = process.env.BASE_URL ?? 'http://127.0.0.1:3432';
export const PASSWORD = 'Hw-test-pass';
export const WRONG_PASSWORD = 'wrong-pass';
export const TEST_KEY = 'hw-test-key';
export const STUDENT_TAG = 'hw-32b-xp4xcb';
export const USERS = { staff1: 'U1', staff2: 'U2', reviewer1: null, admin1: null } as const;
export type User = keyof typeof USERS;

export const E2E_DIR = __dirname;
export const FIXTURE_DIR = path.join(E2E_DIR, 'fixtures');
export const FILES_DIR = path.join(FIXTURE_DIR, 'files');
export const VIDEO_DIR = path.join(E2E_DIR, 'test-results', 'videos');
export const FINAL_STATUSES = ['OK', 'WARN', 'ALERT', 'INVALID', 'ERROR'] as const;
export type Status = (typeof FINAL_STATUSES)[number];

/** Settings applied even when the spec runs without test/e2e/playwright.config.ts. */
export const DEFAULT_USE = {
  baseURL: BASE_URL,
  viewport: { width: 960, height: 540 },
  video: { mode: 'on' as const, size: { width: 960, height: 540 } },
  timezoneId: 'Asia/Bangkok',
};

/** Extract "TC-R1-1" from a title "TC-R1-1 R1 …". */
export function tcId(title: string): string | null {
  const m = title.match(/^(TC-[A-Z0-9]+(?:-[A-Z0-9]+)*)\b/);
  return m ? m[1] : null;
}

/** test with an auto fixture that stores the page video under the TC id (for to-gif.sh). */
export const test = base.extend<{ _tcVideo: void }>({
  _tcVideo: [
    async ({ page }, use, testInfo) => {
      await use();
      const id = tcId(testInfo.title);
      const video = page.video();
      if (!id || !video) return;
      try {
        await page.close();
        fs.mkdirSync(VIDEO_DIR, { recursive: true });
        await video.saveAs(path.join(VIDEO_DIR, `${id}.webm`));
      } catch (e) {
        console.warn(`[${id}] could not save video: ${(e as Error).message}`);
      }
    },
    { auto: true },
  ],
});
export { expect };

// ---------------------------------------------------------------- fixtures (Pillow)

/** Absolute path of a fixture image; generated on demand with make_fixtures.py. */
export function fixture(name: string): string {
  const p = path.join(FILES_DIR, name);
  if (!fs.existsSync(p)) {
    execFileSync('python3', [path.join(FIXTURE_DIR, 'make_fixtures.py'), name], { stdio: 'inherit' });
  }
  if (!fs.existsSync(p)) throw new Error(`fixture not created: ${p}`);
  return p;
}

/** Build the default fixture set (TEST-PLAN 2.2) if not present. */
export function ensureFixtures(): void {
  const marker = path.join(FILES_DIR, 'n10000_v700_g10700_m0_size5242881.jpg');
  if (!fs.existsSync(marker)) {
    execFileSync('python3', [path.join(FIXTURE_DIR, 'make_fixtures.py')], { stdio: 'inherit' });
  }
}

// ---------------------------------------------------------------- test API (X-Test-Key)

async function testApi(): Promise<APIRequestContext> {
  return pwRequest.newContext({ baseURL: BASE_URL, extraHTTPHeaders: { 'X-Test-Key': TEST_KEY } });
}

/** P-RESET · POST /api/test/reset → expect 200. Clears ALL data of the shared stack. */
export async function resetSystem(): Promise<void> {
  const ctx = await testApi();
  try {
    const r = await ctx.post('/api/test/reset');
    expect(r.status(), `reset → ${await r.text()}`).toBe(200);
  } finally {
    await ctx.dispose();
  }
}

/** P-PAUSE / P-RESUME · POST /api/test/dispatcher {"paused": …}. */
export async function setDispatcher(paused: boolean): Promise<void> {
  const ctx = await testApi();
  try {
    const r = await ctx.post('/api/test/dispatcher', { data: { paused } });
    expect(r.status(), `dispatcher paused=${paused} → ${await r.text()}`).toBe(200);
  } finally {
    await ctx.dispose();
  }
}
export const pauseDispatcher = () => setDispatcher(true);
export const resumeDispatcher = () => setDispatcher(false);

export async function health(): Promise<boolean> {
  const ctx = await pwRequest.newContext({ baseURL: BASE_URL });
  try {
    const r = await ctx.get('/api/health');
    return r.ok() && (await r.json()).status === 'ok';
  } catch {
    return false;
  } finally {
    await ctx.dispose();
  }
}

// ---------------------------------------------------------------- login

/** API request context logged in as `user` (cookie session). Caller must dispose(). */
export async function apiLogin(user: User | string, password = PASSWORD): Promise<APIRequestContext> {
  const ctx = await pwRequest.newContext({ baseURL: BASE_URL });
  const r = await ctx.post('/api/auth/login', { data: { username: user, password } });
  if (r.status() !== 200) {
    const body = await r.text();
    await ctx.dispose();
    throw new Error(`apiLogin(${user}) → ${r.status()} ${body}`);
  }
  return ctx;
}

/** P-LOGIN(u) through the UI; waits until the page leaves /login. */
export async function uiLogin(page: Page, user: User | string, password = PASSWORD): Promise<void> {
  await page.goto('/login');
  await page.getByTestId('login-username').fill(user);
  await page.getByTestId('login-password').fill(password);
  await page.getByTestId('login-submit').click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15_000 });
}

// ---------------------------------------------------------------- submit

export interface SubmitResult {
  status: number;
  headers: Record<string, string>;
  body: any;
}

async function toResult(r: Pick<APIResponse, "status" | "headers" | "text">): Promise<SubmitResult> {
  const text = await r.text();
  let body: any = text;
  try { body = JSON.parse(text); } catch { /* keep text */ }
  return { status: r.status(), headers: r.headers(), body };
}

/** P-API-SUBMIT · multipart POST /api/batches (files[] · urgent). `files` = fixture names or paths. */
export async function apiSubmit(ctx: APIRequestContext, files: string[], urgent = false): Promise<SubmitResult> {
  const fd = new FormData();
  for (const f of files) {
    const p = path.isAbsolute(f) ? f : fixture(f);
    const name = path.basename(p);
    const mime = name.toLowerCase().endsWith('.png') ? 'image/png' : name.toLowerCase().endsWith('.gif') ? 'image/gif'
      : name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg';
    fd.append('files[]', new Blob([fs.readFileSync(p)], { type: mime }), name);
  }
  fd.append('urgent', urgent ? 'true' : 'false');
  return toResult(await ctx.post('/api/batches', { multipart: fd }));
}

/** Convenience: login as `user`, submit, dispose. */
export async function submitAs(user: User, files: string[], urgent = false): Promise<SubmitResult> {
  const ctx = await apiLogin(user);
  try {
    return await apiSubmit(ctx, files, urgent);
  } finally {
    await ctx.dispose();
  }
}

/** P-UI-SUBMIT · on /submit (already logged in) → returns the POST /api/batches response. */
export async function uiSubmit(page: Page, files: string[], urgent = false): Promise<SubmitResult> {
  if (!new URL(page.url()).pathname.startsWith('/submit')) await page.goto('/submit');
  await page.getByTestId('submit-files').setInputFiles(files.map((f) => (path.isAbsolute(f) ? f : fixture(f))));
  const box = page.getByTestId('submit-urgent');
  if (urgent) await box.check(); else await box.uncheck();
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/batches') && r.request().method() === 'POST'),
    page.getByTestId('submit-send').click(),
  ]);
  return toResult(resp);
}

// ---------------------------------------------------------------- results

export interface ApiRow {
  id: string; item: string; unit: string; urgent: boolean; status: string; originalStatus: string;
  seq: string | null; attempts: number; upstream: string | null; requestId: string | null;
  answer: Record<string, any> | null; d: number | null; missing: string[];
  reasons: { rule: string; status: string; detail: string }[]; error: any; override: any;
  [k: string]: any;
}

/** GET /api/results as `user` (default reviewer1 sees all units). */
export async function getResults(user: User = 'reviewer1'): Promise<ApiRow[]> {
  const ctx = await apiLogin(user);
  try {
    const r = await ctx.get('/api/results');
    expect(r.status()).toBe(200);
    return (await r.json()).rows as ApiRow[];
  } finally {
    await ctx.dispose();
  }
}

const matches = (item: string, sel: string | string[] | RegExp) =>
  Array.isArray(sel) ? sel.includes(item) : sel instanceof RegExp ? sel.test(item) : item.includes(sel);

/** P-COUNT · number of items whose name matches `sel` (substring · exact list · RegExp). */
export async function countItems(sel: string | string[] | RegExp): Promise<number> {
  return (await getResults()).filter((r) => matches(r.item, sel)).length;
}

/**
 * P-WAIT · poll /api/results (reviewer1) every 0.5 s until `n` matching items exist and all
 * have a final status. Throws on timeout (default 60 s · G6 uses 120 s).
 */
export async function waitForFinal(sel: string | string[] | RegExp, n?: number, timeoutMs = 60_000): Promise<ApiRow[]> {
  const want = n ?? (Array.isArray(sel) ? sel.length : 1);
  const ctx = await apiLogin('reviewer1');
  const end = Date.now() + timeoutMs;
  let rows: ApiRow[] = [];
  try {
    while (Date.now() < end) {
      const r = await ctx.get('/api/results');
      if (r.ok()) {
        rows = ((await r.json()).rows as ApiRow[]).filter((x) => matches(x.item, sel));
        if (rows.length >= want && rows.every((x) => (FINAL_STATUSES as readonly string[]).includes(x.status))) return rows;
      }
      await new Promise((res) => setTimeout(res, 500));
    }
  } finally {
    await ctx.dispose();
  }
  throw new Error(`waitForFinal(${String(sel)}): ${rows.length}/${want} rows, statuses=${rows.map((r) => r.status).join(',')} after ${timeoutMs} ms`);
}

// ---------------------------------------------------------------- data-* readers

export const ROW_ATTRS = ['data-item', 'data-unit', 'data-urgent', 'data-status', 'data-original-status',
  'data-seq', 'data-attempts', 'data-upstream', 'data-request-id'] as const;
export type RowData = Record<(typeof ROW_ATTRS)[number], string | null>;

export async function readAttrs<T extends string>(loc: Locator, attrs: readonly T[]): Promise<Record<T, string | null>> {
  return loc.evaluate((el, names) => Object.fromEntries(names.map((n) => [n, el.getAttribute(n)])), attrs as T[]) as Promise<Record<T, string | null>>;
}

export function resultRow(page: Page, item: string): Locator {
  return page.locator(`[data-testid="result-row"][data-item="${item.replace(/"/g, '\\"')}"]`);
}

/** P-ROW(item) · on /results: find the row, scroll + highlight, read all data-* attributes. */
export async function readRow(page: Page, item: string, highlight = true): Promise<RowData> {
  const row = resultRow(page, item);
  await expect(row, `result-row ${item}`).toHaveCount(1);
  await row.scrollIntoViewIfNeeded();
  if (highlight) await row.evaluate((el: HTMLElement) => { el.style.outline = '3px solid #e91e63'; el.style.background = '#fff3c4'; });
  return readAttrs(row, ROW_ATTRS);
}

export const REPORT_ATTRS = ['data-unit', 'data-ok-rate', 'data-alert', 'data-total', 'data-n-ok', 'data-n-warn',
  'data-n-alert', 'data-n-invalid', 'data-n-error'] as const;

/** P-REPORT row reader (page must be on /report). */
export async function readReportRow(page: Page, unit: string) {
  const row = page.locator(`[data-testid="report-row"][data-unit="${unit}"]`);
  await expect(row).toHaveCount(1);
  await row.scrollIntoViewIfNeeded();
  return readAttrs(row, REPORT_ATTRS);
}

export async function readUpstreamRows(page: Page) {
  const rows = page.getByTestId('upstream-row');
  const out: Record<'data-upstream' | 'data-state' | 'data-count', string | null>[] = [];
  for (const r of await rows.all()) out.push(await readAttrs(r, ['data-upstream', 'data-state', 'data-count'] as const));
  return out;
}

// ---------------------------------------------------------------- GIF captions

/** Fixed caption at the top of the page: "TC-… · คาด: … · พบ: …". Call again after navigation. */
export async function banner(page: Page, text: string, ok?: boolean): Promise<void> {
  await page.evaluate(([t, s]) => {
    let d = document.getElementById('__tc_banner') as HTMLDivElement | null;
    if (!d) {
      d = document.createElement('div');
      d.id = '__tc_banner';
      d.setAttribute('style', 'position:fixed;top:0;left:0;right:0;z-index:2147483647;padding:6px 10px;'
        + 'font:600 15px/1.35 system-ui,sans-serif;color:#fff;pointer-events:none;white-space:pre-wrap');
      document.body.appendChild(d);
      document.body.style.paddingTop = '48px';
    }
    d.style.background = s === 'pass' ? '#1b5e20' : s === 'fail' ? '#b71c1c' : '#263238';
    d.textContent = t;
  }, [text, ok === undefined ? 'info' : ok ? 'pass' : 'fail'] as const);
}

/** Evidence card for HTTP-only results (TEST-PLAN 2.4): renders a key/value table with page.setContent(). */
export async function evidenceCard(page: Page, title: string, rows: [string, string][], ok?: boolean): Promise<void> {
  const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] as string));
  const color = ok === undefined ? '#263238' : ok ? '#1b5e20' : '#b71c1c';
  await page.setContent(`<!doctype html><meta charset="utf-8"><body style="font:15px system-ui,sans-serif;margin:16px">
    <h2 style="background:${color};color:#fff;padding:8px">${esc(title)}</h2>
    <table style="border-collapse:collapse;width:100%">${rows.map(([k, v]) =>
      `<tr><th style="text-align:left;border:1px solid #ccc;padding:4px;width:30%">${esc(k)}</th><td style="border:1px solid #ccc;padding:4px;font-family:monospace;white-space:pre-wrap">${esc(v)}</td></tr>`).join('')}</table>
    <p style="color:#666">${esc(STUDENT_TAG)} · ${new Date().toISOString()}</p></body>`);
}

/** Short pause so the final frame stays visible in the GIF. */
export const hold = (page: Page, ms = 1200) => page.waitForTimeout(ms);
