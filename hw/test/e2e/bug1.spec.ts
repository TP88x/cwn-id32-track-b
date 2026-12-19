/**
 * TC-BUG-1 · การ์ดหลักฐาน (T11): อ่านผล BUG_MODE=1 จาก test/evidence/bughunt/results*.json
 * (รันจริงด้วย tools/stack.sh bug → rules/dispatcher/ops → tools/stack.sh up) แล้วตรวจว่าคืน BUG_MODE=0 (TC-SYS-1)
 */
import fs from 'fs';
import path from 'path';
import { test, expect, DEFAULT_USE, evidenceCard, hold, health } from './helpers';
test.use(DEFAULT_USE);

function failed(file: string): string[] {
  const out: string[] = [];
  const walk = (s: any) => {
    for (const t of s.specs ?? []) if (t.tests?.some((x: any) => x.results?.some((r: any) => r.status === 'failed' || r.status === 'timedOut'))) out.push(t.title.split(' ')[0]);
    for (const c of s.suites ?? []) walk(c);
  };
  for (const s of JSON.parse(fs.readFileSync(file, 'utf8')).suites) walk(s);
  return out;
}

test('TC-BUG-1 ชุดทดสอบจับข้อบกพร่องเมื่อ BUG_MODE=1', async ({ page }) => {
  const dir = path.resolve(__dirname, '../evidence/bughunt');
  const ids = [...new Set([...failed(path.join(dir, 'results.json')), ...failed(path.join(dir, 'results-rules.json'))])].sort();
  const rule = (id: string) => (id.match(/^TC-(R\d|G\d+)/) ?? [])[1];
  const rules = [...new Set(ids.map(rule).filter((r) => r && /^(R[1-4]|G[3-6])$/.test(r)))];
  const healthy = await health();
  const ok = rules.length >= 3 && healthy;
  await evidenceCard(page, `TC-BUG-1 · พบ TC ไม่ผ่านใน ${rules.length} กติกา (${rules.join(' · ')})`, [
    ['TC ที่ไม่ผ่านเมื่อ BUG_MODE=1', ids.join(' · ')],
    ['กติกาใน R1–R4 · G3–G6 ที่จับได้', `${rules.join(' · ')} (เกณฑ์ ≥ 3)`],
    ['คืน BUG_MODE=0 · /api/health', healthy ? '200 ok' : 'ไม่ตอบ'],
  ], ok);
  await hold(page, 6000);
  expect(rules.length).toBeGreaterThanOrEqual(3);
  expect(healthy).toBe(true);
});
