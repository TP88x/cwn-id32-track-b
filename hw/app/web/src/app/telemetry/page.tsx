// หน้า /telemetry · ผู้ดูแลระบบเท่านั้น (G12) · ดึง /api/telemetry ทุก 1 วินาที (DESIGN.md 8) · B13 คัดลอกจากแทร็ก A
import { requirePage } from "@/lib/auth";
import { getTelemetry } from "@/lib/report";
import TelemetryView from "@/components/TelemetryView";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function TelemetryPage() {
  await requirePage("admin");
  const t = await getTelemetry();
  return (
    <main>
      <h1>สถานะระบบ</h1>
      <TelemetryView initial={t} />
    </main>
  );
}
