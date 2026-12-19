/** T10 helpers · override dialog · report seeding · telemetry · nginx log · stack.sh (extends helpers.ts, which is not modified). */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { expect, apiLogin, apiSubmit, waitForFinal, fixture, type Page, type User } from './helpers';

export const STACK_SH = path.resolve(__dirname, '../../tools/stack.sh');
export const sh = (...args: string[]) => execFileSync('bash', [STACK_SH, ...args], { encoding: 'utf8' });
export const nginxLogPath = () => sh('nginx-log').trim();
export function nginxLines(): string[] {
  const p = nginxLogPath();
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8').split('\n').filter(Boolean) : [];
}

export type Counts = { OK?: number; WARN?: number; ALERT?: number; INVALID?: number; ERROR?: number };
const PATTERN: Record<keyof Counts, string> = {
  OK: 'n10000_v700_g10700_m0', WARN: 'n10000_v700_g10700_m1', ALERT: 'n10000_v700_g10702_m0',
  INVALID: 'n0_v0_g0_m0', ERROR: 'n10000_v700_g10700_m0_poison',
};

/** Submit `counts` as `user` in batches of ≤ 30 (names end `_<tag>k###`), wait for all final. Returns item names. */
export async function seedStatuses(user: User, counts: Counts, tag: string): Promise<string[]> {
  const names: string[] = [];
  let k = 0;
  for (const st of Object.keys(PATTERN) as (keyof Counts)[]) {
    for (let i = 0; i < (counts[st] ?? 0); i++) {
      k++;
      const suffix = `${tag}k${String(k).padStart(3, '0')}`;
      names.push(st === 'ERROR' ? `${PATTERN[st]}_${suffix}.jpg` : `${PATTERN[st]}_${suffix}.jpg`);
    }
  }
  const ctx = await apiLogin(user);
  try {
    for (let i = 0; i < names.length; i += 30) {
      const chunk = names.slice(i, i + 30);
      for (const n of chunk) fixture(n);
      const r = await apiSubmit(ctx, chunk, false);
      expect(r.status, `submit ${JSON.stringify(r.body)}`).toBe(201);
      await waitForFinal(chunk, chunk.length, 180_000);
    }
  } finally {
    await ctx.dispose();
  }
  return names;
}

/** Today in Asia/Bangkok as YYYY-MM-DD. */
export function bangkokDate(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/** Expected normal rate string from BR-G9: tenths = floor((ok*2000 + d) / (2d)). */
export function expectedRate(ok: number, warn: number, alert: number): { rate: string; red: boolean } {
  const d = ok + warn + alert;
  if (d === 0) return { rate: 'NA', red: false };
  const t = Math.floor((ok * 2000 + d) / (2 * d));
  return { rate: `${Math.floor(t / 10)}.${t % 10}`, red: t < 800 };
}

/** Open override dialog of a row on /results, fill and submit. Does not wait for the result. */
export async function uiOverride(page: Page, item: string, status: string, reason: string): Promise<void> {
  const row = page.locator(`[data-testid="result-row"][data-item="${item}"]`);
  await expect(row).toHaveCount(1);
  await row.getByTestId('override-open').click();
  await page.getByTestId('override-status').selectOption(status);
  await page.getByTestId('override-reason').fill(reason);
  await page.getByTestId('override-submit').click();
}

/** Expect that navigating to `p` ends on /login. */
export async function expectRedirectLogin(page: Page, p: string): Promise<void> {
  await page.goto(p);
  await page.waitForURL((u) => u.pathname.startsWith('/login'), { timeout: 10_000 });
}

export function parseCsv(text: string): string[][] {
  return text.replace(/\r/g, '').split('\n').filter(Boolean).map((l) => l.split(','));
}
