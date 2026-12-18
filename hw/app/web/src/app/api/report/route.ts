// GET /api/report?date=YYYY-MM-DD · ผู้ตรวจทานเท่านั้น (G9 G10 · G12) · ไม่ระบุวัน = วันนี้ตาม Asia/Bangkok
import { requireApi } from "@/lib/auth";
import { getReport, isValidDate, todayBangkok } from "@/lib/report";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const a = await requireApi("reviewer");
  if (a.deny) return a.deny;
  const q = new URL(req.url).searchParams.get("date");
  if (q && !isValidDate(q)) return Response.json({ error: "วันที่ต้องเป็น YYYY-MM-DD" }, { status: 400 });
  const date = q || todayBangkok();
  const rows = await getReport(date);
  return Response.json({ date, rows }, { headers: { "Cache-Control": "no-store" } });
}
