// GET /api/results?status= · รายการตามสิทธิ์ (G12) ใหม่อยู่บน ไม่แบ่งหน้า
import { requireApi } from "@/lib/auth";
import { listResults } from "@/lib/results";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const a = await requireApi("staff", "reviewer");
  if (a.deny) return a.deny;
  const status = new URL(req.url).searchParams.get("status");
  const r = await listResults(a.user, status);
  return Response.json(r, { headers: { "Cache-Control": "no-store" } });
}
