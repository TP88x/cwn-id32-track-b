// GET /api/results/:id · รายการเดียว + raw (ข้อความที่โมเดลตอบ) + ประวัติการแก้ผล + การส่งแต่ละครั้ง
import { requireApi } from "@/lib/auth";
import { getResultDetail } from "@/lib/results";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireApi("staff", "reviewer");
  if (a.deny) return a.deny;
  const { id } = await ctx.params;
  const r = await getResultDetail(a.user, id);
  if (r === "forbidden") return Response.json({ error: "ไม่มีสิทธิ์" }, { status: 403 });
  if (!r) return Response.json({ error: "ไม่พบรายการ" }, { status: 404 });
  return Response.json(r, { headers: { "Cache-Control": "no-store" } });
}
