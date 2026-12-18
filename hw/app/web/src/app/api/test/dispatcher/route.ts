// POST /api/test/dispatcher body {"paused": true|false} (DESIGN.md 6.2 · 11.3)
// หยุด/เปิด Dispatcher · worker ที่กำลังส่งอยู่ทำรายการนั้นจนจบ แต่ไม่หยิบรายการใหม่
// GET คืนสถานะ {paused, consecutive_urgent, next_seq} (ช่วยตรวจ) · ทั้งคู่ต้องมี ENABLE_TEST_API=1 และ X-Test-Key
import { handleTestDispatcher, handleTestDispatcherGet } from "../../../../lib/dispatcher";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  return handleTestDispatcher(req);
}

export async function GET(req: Request) {
  return handleTestDispatcherGet(req);
}
