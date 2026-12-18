// GET /api/telemetry · ผู้ดูแลระบบเท่านั้น (G12) · pending (ปกติ QUEUED+PROCESSING) + upstream (DESIGN.md 8) · B13 คัดลอกจากแทร็ก A
import { requireApi } from "@/lib/auth";
import { getTelemetry } from "@/lib/report";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const a = await requireApi("admin");
  if (a.deny) return a.deny;
  return Response.json(await getTelemetry(), { headers: { "Cache-Control": "no-store" } });
}
