/**
 * TEST-PLAN 3.1 · status rules R1–R4 · priority G7 · mock pattern (19 TC)
 * TC-R1-1…4 · TC-R2-1…3 · TC-R3-1…3 · TC-R4-1…3 · TC-PRI-1/2 · TC-MOCK-1 · TC-G7-3…5
 *
 * Each TC is independent (T08 brief: reset before every TC):
 *   P-RESET → P-API-SUBMIT(staff1, [file], normal) → P-WAIT(file)        (not recorded)
 *   P-LOGIN(staff1) → /results → P-ROW(file) → check data-status / data-original-status (recorded → GIF)
 * Run: npx playwright test -c test/e2e/playwright.config.ts test/e2e/rules.spec.ts   (or: npm run e2e:rules)
 */
import {
  test, expect, DEFAULT_USE, ensureFixtures, resetSystem, submitAs, waitForFinal, uiLogin, readRow,
  banner, hold, type ApiRow,
} from './helpers';

test.use(DEFAULT_USE);
test.describe.configure({ mode: 'default' }); // T11: independent TCs (each resets) so a failure in bug hunt does not skip the rest

interface RuleCase {
  id: string;
  title: string;
  file: string;
  expected: 'OK' | 'WARN' | 'ALERT' | 'INVALID';
  extra?: (row: ApiRow) => void;
}

const CASES: RuleCase[] = [
  { id: 'TC-R1-1', title: 'R1 ต่ำกว่าเส้น D = 0', file: 'n10000_v700_g10700_m0.jpg', expected: 'OK' },
  { id: 'TC-R1-2', title: 'R1 เท่ากับเส้น D = 1', file: 'n10000_v700_g10701_m0.jpg', expected: 'OK' },
  { id: 'TC-R1-3', title: 'R1 สูงกว่าเส้น D = 2', file: 'n10000_v700_g10702_m0.jpg', expected: 'ALERT' },
  { id: 'TC-R1-4', title: 'R1 D = 2 ทางขาด', file: 'n10000_v700_g10698_m0.jpg', expected: 'ALERT' },
  { id: 'TC-R2-1', title: 'R2 ต่ำกว่าเส้น gross_c 999,999', file: 'n934579_v65420_g999999_m0.jpg', expected: 'OK' },
  { id: 'TC-R2-2', title: 'R2 เท่ากับเส้น gross_c 1,000,000', file: 'n934579_v65421_g1000000_m0.jpg', expected: 'WARN' },
  { id: 'TC-R2-3', title: 'R2 สูงกว่าเส้น gross_c 1,000,001', file: 'n934579_v65422_g1000001_m0.jpg', expected: 'WARN' },
  { id: 'TC-R3-1', title: 'R3 M = 0', file: 'n10000_v700_g10700_m0_r3.jpg', expected: 'OK' },
  {
    id: 'TC-R3-2', title: 'R3 M = 1 (invoice_no null · DC-2)', file: 'n10000_v700_g10700_m1.jpg', expected: 'WARN',
    extra: (row) => {
      expect(row.answer, 'answer').not.toBeNull();
      expect(row.answer!.invoice_no, 'invoice_no').toBeNull();
      expect(row.answer!.invoice_date, 'invoice_date').toBe('MOCK');
      expect(row.answer!.seller, 'seller').toBe('MOCK');
      expect(row.answer!.client, 'client').toBe('MOCK');
    },
  },
  { id: 'TC-R3-3', title: 'R3 M = 2', file: 'n10000_v700_g10700_m2.jpg', expected: 'ALERT' },
  { id: 'TC-R4-1', title: 'R4 gross_c = null', file: 'n0_v0_g0_m0.jpg', expected: 'INVALID' },
  { id: 'TC-R4-2', title: 'R4 เท่ากับเส้น gross_c = 1', file: 'n1_v0_g1_m0.jpg', expected: 'OK' },
  { id: 'TC-R4-3', title: 'R4 สูงกว่าเส้น gross_c = 2', file: 'n2_v0_g2_m0.jpg', expected: 'OK' },
  { id: 'TC-PRI-1', title: 'G7 R2 WARN + R3 M=2 ALERT', file: 'n934579_v65421_g1000000_m2.jpg', expected: 'ALERT' },
  { id: 'TC-PRI-2', title: 'G7 R4 INVALID + R3 M=2', file: 'n10000_v700_g0_m2.jpg', expected: 'INVALID' },
  { id: 'TC-MOCK-1', title: 'ชื่อไม่ตรงรูปแบบ → ค่าเริ่มต้น', file: 'scan.jpg', expected: 'OK' },
  { id: 'TC-G7-3', title: 'G7 R1 ALERT + R3 M=1 WARN', file: 'n10000_v700_g10702_m1.jpg', expected: 'ALERT' },
  { id: 'TC-G7-4', title: 'G7 R2 + R3 M=1 (WARN + WARN)', file: 'n934579_v65421_g1000000_m1.jpg', expected: 'WARN' },
  { id: 'TC-G7-5', title: 'G7 R4 + R3 M=4', file: 'n0_v0_g0_m4.jpg', expected: 'INVALID' },
];

test.beforeAll(() => ensureFixtures());

for (const c of CASES) {
  test(`${c.id} ${c.title}`, async ({ page }) => {
    // ---- preparation (API · not part of the GIF content)
    await resetSystem();
    const sub = await submitAs('staff1', [c.file], false);
    expect(sub.status, `POST /api/batches → ${JSON.stringify(sub.body)}`).toBe(201);
    const [apiRow] = await waitForFinal([c.file], 1);

    // ---- recorded check: staff1 → /results → P-ROW
    await uiLogin(page, 'staff1');
    await page.goto('/results');
    await banner(page, `${c.id} · ${c.title} · ${c.file} · คาด: ${c.expected}`);
    const row = await readRow(page, c.file);
    const pass = row['data-status'] === c.expected && row['data-original-status'] === c.expected;
    let extraNote = '';
    if (c.extra) {
      const a = apiRow.answer ?? {};
      extraNote = ` · API: invoice_no=${JSON.stringify(a.invoice_no)} date=${a.invoice_date} seller=${a.seller} client=${a.client}`;
    }
    await banner(page,
      `${c.id} · ${c.file}\nคาด: ${c.expected} · พบ: data-status=${row['data-status']} data-original-status=${row['data-original-status']}${extraNote} · ${pass ? 'ผ่าน' : 'ไม่ผ่าน'}`,
      pass);
    await hold(page, 1500);

    expect(row['data-unit']).toBe('U1');
    expect(row['data-status'], 'data-status').toBe(c.expected);
    expect(row['data-original-status'], 'data-original-status').toBe(c.expected);
    expect(apiRow.status, 'API status').toBe(c.expected);
    c.extra?.(apiRow);
  });
}
