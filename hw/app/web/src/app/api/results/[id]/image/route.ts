// GET /api/results/:id/image · ภาพต้นฉบับ (US-23) · ผู้ส่งงาน (แผนกตัวเอง) · ผู้ตรวจทาน · อื่น 403 (BR-G12)
import { requireApi } from "@/lib/auth";
import { getImage } from "@/lib/results";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireApi("staff", "reviewer");
  if (a.deny) return a.deny;
  const { id } = await ctx.params;
  const r = await getImage(a.user, id);
  if (r === "forbidden") return Response.json({ error: "ไม่มีสิทธิ์" }, { status: 403 });
  if (!r) return Response.json({ error: "ไม่พบรายการ" }, { status: 404 });
  return new Response(new Uint8Array(r.bytes), {
    headers: {
      "Content-Type": r.type,
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(r.name)}`,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
