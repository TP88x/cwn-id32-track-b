// หน้า /results (FR-11 · FR-12 · US-07 · US-14 · US-22 · US-23 · BR-G8 · BR-G12)
// ผู้ส่งงานเห็นเฉพาะแผนกตัวเอง · ผู้ตรวจทานเห็นทุกแผนกและมีปุ่ม override-open · บทบาทอื่นพากลับ /login
// แสดงทุกรายการในหน้าเดียว ไม่แบ่งหน้า ใหม่อยู่บน · result-row มี data-* ตาม DESIGN.md หัวข้อ 11.4
// แต่ละแถวแสดงค่าที่อ่านได้ 7 ช่อง · D · conf_pct · เหตุผลของสถานะ · ลิงก์ภาพต้นฉบับ
import { requirePage, unitLabel } from "@/lib/auth";
import { listResults } from "@/lib/results";
import ResultsView from "@/components/ResultsView";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function ResultsPage() {
  const u = await requirePage("staff", "reviewer");
  const initial = await listResults(u);
  return (
    <main>
      <h1>ผลการอ่านใบแจ้งหนี้{u.role === "staff" ? ` · ${unitLabel(u.unit)}` : " · ทุกแผนก"}</h1>
      <p style={{ color: "#555", fontSize: 13 }}>
        ยอดเงินแสดงตามรูปแบบในใบ · D = |net + vat − gross| เป็นเซนต์ · R1 D เกิน 1 เซนต์ → ALERT · R2 ยอดรวม ≥ $ 10 000,00 → WARN ·
        R3 หัวใบขาด 1 ช่อง → WARN, ตั้งแต่ 2 ช่อง → ALERT · R4 ยอดรวมอ่านไม่ได้หรือ ≤ 0 → INVALID
        {u.role === "reviewer" ? " · แก้ผลได้เมื่อรายการมีผลสุดท้ายแล้ว (เหตุผลอย่างน้อย 10 ตัวอักษร)" : ""}
      </p>
      <ResultsView initial={initial} canOverride={u.role === "reviewer"} />
    </main>
  );
}
