// GET /api/report/csv?date= · ไฟล์ CSV ของรายงานรายวัน (G11) · ค่ามาจาก getReport() เดียวกับ report-row
import { requireApi } from "@/lib/auth";
import { getReportCsv, isValidDate, todayBangkok } from "@/lib/report";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const a = await requireApi("reviewer");
  if (a.deny) return a.deny;
  const q = new URL(req.url).searchParams.get("date");
  if (q && !isValidDate(q)) return Response.json({ error: "วันที่ต้องเป็น YYYY-MM-DD" }, { status: 400 });
  const date = q || todayBangkok();
  return new Response(await getReportCsv(date), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="report-${date}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
