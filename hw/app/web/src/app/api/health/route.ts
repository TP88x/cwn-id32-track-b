// GET /api/health · 200 {"status":"ok"} เมื่อฐานข้อมูลพร้อม (migrate + seed เสร็จ) (DESIGN.md 8 · 11.1) · B13 คัดลอกจากแทร็ก A
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    await query("SELECT 1 FROM users LIMIT 1");
    return Response.json({ status: "ok" });
  } catch {
    return Response.json({ status: "starting" }, { status: 503 });
  }
}
