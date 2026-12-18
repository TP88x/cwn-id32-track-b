// หน้า /report · ผู้ตรวจทานเท่านั้น (G9 G10 G11 · G12) · เปิดมาเป็นวันนี้ตาม Asia/Bangkok
import { requirePage } from "@/lib/auth";
import { getReport, isValidDate, todayBangkok } from "@/lib/report";
import ReportView from "@/components/ReportView";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function ReportPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  await requirePage("reviewer");
  const sp = await searchParams;
  const date = sp.date && isValidDate(sp.date) ? sp.date : todayBangkok();
  const rows = await getReport(date);
  return (
    <main>
      <h1>รายงานรายวัน</h1>
      <ReportView initialDate={date} initialRows={rows} />
    </main>
  );
}
