// GET /api/auth/me · ผู้ใช้ปัจจุบัน หรือ 401
import { currentUser, homeFor } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const u = await currentUser();
  if (!u) return Response.json({ error: "ยังไม่ได้เข้าสู่ระบบ" }, { status: 401 });
  return Response.json({ id: u.id, username: u.username, role: u.role, unit: u.unit, home: homeFor(u.role) });
}
