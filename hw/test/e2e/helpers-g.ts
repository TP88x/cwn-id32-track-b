/**
 * Extra helpers for T09 · TEST-PLAN 3.2–3.5 (G1–G6 · batch intake / Dispatcher / 429).
 * Builds on helpers.ts (T08 · not modified). Fixtures live in fixtures/g_files/ (g_make.py).
 */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { type Page } from '@playwright/test';
import {
  expect, FIXTURE_DIR, apiLogin, apiSubmit, uiLogin, resetSystem, pauseDispatcher,
  getResults, type SubmitResult, type ApiRow, type User,
} from './helpers';

export const G_FILES_DIR = path.join(FIXTURE_DIR, 'g_files');
/** File-name prefix of a plain OK invoice (TEST-PLAN 2.2). */
export const OKN = 'n10000_v700_g10700_m0_';

/** Absolute paths of fixture images (fixtures/g_files/), building missing ones in one Pillow call. */
export function gFiles(names: string[]): string[] {
  const missing = names.filter((n) => !fs.existsSync(path.join(G_FILES_DIR, n)));
  if (missing.length) {
    execFileSync('python3', [path.join(FIXTURE_DIR, 'g_make.py'), ...missing], { stdio: 'inherit' });
  }
  return names.map((n) => {
    const p = path.join(G_FILES_DIR, n);
    if (!fs.existsSync(p)) throw new Error(`fixture not created: ${p}`);
    return p;
  });
}

/** OK-invoice names `n10000_v700_g10700_m0_<tag><NN>.jpg` for NN = from…to (zero padded). */
export function okNames(tag: string, from: number, to: number, width = 2): string[] {
  const out: string[] = [];
  for (let i = from; i <= to; i++) out.push(`${OKN}${tag}${String(i).padStart(width, '0')}.jpg`);
  return out;
}

export const base = (p: string) => path.basename(p);

/** P-API-SUBMIT as `user` with absolute fixture paths. */
export async function apiSubmitAs(user: User, files: string[], urgent = false): Promise<SubmitResult> {
  const ctx = await apiLogin(user);
  try {
    return await apiSubmit(ctx, files, urgent);
  } finally {
    await ctx.dispose();
  }
}

/** Number of result rows (reviewer1 · all units) whose item is in `names`. */
export async function countExact(names: string[]): Promise<number> {
  const set = new Set(names.map(base));
  return (await getResults()).filter((r) => set.has(r.item)).length;
}

/** P (telemetry pending) through GET /api/telemetry as admin1. */
export async function apiPending(): Promise<number> {
  const ctx = await apiLogin('admin1');
  try {
    const r = await ctx.get('/api/telemetry');
    expect(r.status()).toBe(200);
    return Number((await r.json()).pending);
  } finally {
    await ctx.dispose();
  }
}

/** Switch the recorded page to another account (clear cookies → P-LOGIN). */
export async function loginAs(page: Page, user: User): Promise<void> {
  await page.context().clearCookies();
  await uiLogin(page, user);
}

/** admin1 → /telemetry → read and highlight `telemetry-pending` (number). */
export async function uiPending(page: Page, relogin = true): Promise<number> {
  if (relogin) await loginAs(page, 'admin1');
  await page.goto('/telemetry');
  const el = page.getByTestId('telemetry-pending');
  await expect(el).toBeVisible();
  await el.evaluate((e: HTMLElement) => { e.style.outline = '3px solid #e91e63'; e.style.background = '#fff3c4'; e.style.fontSize = '28px'; });
  return Number((await el.innerText()).trim());
}

/**
 * P-UI-SUBMIT without assuming a request is sent (the page may reject on the client side,
 * e.g. no file selected). Returns the POST /api/batches response or null if none within `waitMs`.
 */
export async function uiSubmitMaybe(page: Page, files: string[], urgent = false, waitMs = 5000): Promise<SubmitResult | null> {
  if (!new URL(page.url()).pathname.startsWith('/submit')) await page.goto('/submit');
  if (files.length) await page.getByTestId('submit-files').setInputFiles(files);
  const box = page.getByTestId('submit-urgent');
  if (urgent) await box.check(); else await box.uncheck();
  const respP = page.waitForResponse((r) => r.url().includes('/api/batches') && r.request().method() === 'POST', { timeout: waitMs })
    .catch(() => null);
  await page.getByTestId('submit-send').click();
  const resp = await respP;
  if (!resp) return null;
  const text = await resp.text();
  let body: any = text;
  try { body = JSON.parse(text); } catch { /* keep text */ }
  return { status: resp.status(), headers: resp.headers(), body };
}

/** Highlight + read the `submit-error` text ('' when not visible). */
export async function submitErrorText(page: Page): Promise<string> {
  const el = page.getByTestId('submit-error');
  if (!(await el.isVisible().catch(() => false))) return '';
  await el.evaluate((e: HTMLElement) => { e.style.outline = '3px solid #e91e63'; });
  return (await el.innerText()).trim();
}

/**
 * G6 precondition: dispatcher paused and P = `target` made of q001…q<target> (normal, staff1).
 * If the current state does not match (fresh run or a previous TC failed) → reset and rebuild.
 * Returns true if the state was rebuilt.
 */
export async function ensureG6Pending(target: number): Promise<boolean> {
  await pauseDispatcher();
  const want = okNames('q', 1, target, 3);
  const p = await apiPending();
  if (p === target) {
    const have = new Set((await getResults()).map((r) => r.item));
    if (want.every((n) => have.has(n))) return false;
  }
  await resetSystem();
  await pauseDispatcher();
  const paths = gFiles(want);
  for (let i = 0; i < paths.length; i += 30) {
    const r = await apiSubmitAs('staff1', paths.slice(i, i + 30), false);
    expect(r.status, `G6 prep batch ${i / 30 + 1} → ${JSON.stringify(r.body)}`).toBe(201);
  }
  expect(await apiPending(), 'G6 prep: telemetry pending').toBe(target);
  return true;
}

/** Rows (reviewer1) for exact names, sorted by numeric data-seq (null last). */
export async function rowsBySeq(names: string[]): Promise<ApiRow[]> {
  const set = new Set(names);
  return (await getResults()).filter((r) => set.has(r.item))
    .sort((a, b) => (a.seq == null ? 1e12 : Number(a.seq)) - (b.seq == null ? 1e12 : Number(b.seq)));
}

/** Read every visible result-row's data-seq / data-item / data-urgent from the /results page, sorted by seq. */
export async function pageRowsBySeq(page: Page, names: string[]) {
  const set = new Set(names);
  const all = await page.locator('[data-testid="result-row"]').evaluateAll((els) => els.map((e) => ({
    item: e.getAttribute('data-item') ?? '',
    seq: e.getAttribute('data-seq') ?? '',
    urgent: e.getAttribute('data-urgent') ?? '',
    status: e.getAttribute('data-status') ?? '',
    attempts: e.getAttribute('data-attempts') ?? '',
  })));
  return all.filter((r) => set.has(r.item)).sort((a, b) => Number(a.seq || 1e12) - Number(b.seq || 1e12));
}

/**
 * Overlay table (fixed, right side) of rows sorted by data-seq with the expected order;
 * mismatching lines are red. Used as GIF evidence for G4.
 */
export async function seqOverlay(page: Page, rows: { item: string; seq: string; urgent: string }[], expected: string[]): Promise<void> {
  await page.evaluate(([rs, exp]) => {
    document.getElementById('__seq_overlay')?.remove();
    const d = document.createElement('div');
    d.id = '__seq_overlay';
    d.setAttribute('style', 'position:fixed;top:56px;right:8px;z-index:2147483646;background:#fff;border:2px solid #263238;'
      + 'font:12px/1.25 monospace;padding:4px;max-height:470px;overflow:hidden');
    const st = document.createElement('style');
    st.textContent = '#__seq_overlay td,#__seq_overlay th{padding:0 5px;text-align:left}';
    d.appendChild(st);
    const lines = rs.map((r, i) => {
      const short = r.item.replace(/^n10000_v700_g10700_m0_/, '').replace(/\.jpg$/, '');
      const ok = exp[i] === short;
      return `<tr style="background:${ok ? (r.urgent === 'true' ? '#fff3c4' : '#e3f2fd') : '#ffcdd2'}">`
        + `<td>${r.seq}</td><td>${short}</td><td>${r.urgent === 'true' ? 'ด่วน' : 'ปกติ'}</td><td>คาด ${exp[i] ?? '-'}</td></tr>`;
    }).join('');
    d.insertAdjacentHTML('beforeend', `<table style="border-collapse:collapse"><tr><th>seq</th><th>item</th><th>กลุ่ม</th><th></th></tr>${lines}</table>`);
    document.body.appendChild(d);
  }, [rows, expected] as const);
}
