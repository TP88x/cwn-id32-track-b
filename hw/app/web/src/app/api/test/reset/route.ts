// POST /api/test/reset (DESIGN.md 11.3) · ต้องมี ENABLE_TEST_API=1 และ header X-Test-Key (ไม่ตรง → 403)
// ล้าง items attempts overrides batches · คงบัญชี · Dispatcher ทำงาน · data-seq ถัดไป = 1 · consecutive_urgent = 0
// import แบบ relative เพื่อให้ vitest เรียก route นี้ได้โดยไม่ต้องมี alias @/
import { handleTestReset } from "../../../../lib/dispatcher";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  return handleTestReset(req);
}
