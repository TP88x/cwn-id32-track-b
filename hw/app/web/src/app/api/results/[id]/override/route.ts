// POST /api/results/:id/override {"status","reason"} · ผู้ตรวจทานเท่านั้น (G8 · G12) · 200 / 400 / 403
import { requireApi } from "@/lib/auth";
import { applyOverride } from "@/lib/results";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireApi("reviewer");
  if (a.deny) return a.deny;
  const { id } = await ctx.params;
  let body: unknown = null;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const r = await applyOverride(a.user, id, body);
  if (r.status !== 200) return Response.json({ error: r.error }, { status: r.status });
  return Response.json(r.row);
}
