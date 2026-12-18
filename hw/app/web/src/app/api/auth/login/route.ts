// POST /api/auth/login · {username,password} (JSON หรือ form) → ตั้ง cookie เซสชัน (FR-01)
import { cookies } from "next/headers";
import { homeFor, sessionCookie, signSession, verifyLogin } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  let username = "";
  let password = "";
  const ct = req.headers.get("content-type") ?? "";
  try {
    if (ct.includes("application/json")) {
      const b = (await req.json()) as Record<string, unknown>;
      username = typeof b.username === "string" ? b.username.trim() : "";
      password = typeof b.password === "string" ? b.password : "";
    } else {
      const f = await req.formData();
      username = String(f.get("username") ?? "").trim();
      password = String(f.get("password") ?? "");
    }
  } catch {
    // body ผิดรูป → ถือว่าว่าง
  }
  const u = await verifyLogin(username, password);
  if (!u) return Response.json({ error: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง" }, { status: 401 });
  (await cookies()).set(sessionCookie(await signSession(u)));
  return Response.json({ username: u.username, role: u.role, unit: u.unit, home: homeFor(u.role) });
}
