// หน้า /submit · ผู้ส่งงานเท่านั้น (BR-G12) · บทบาทอื่นพากลับ /login
import { requirePage, unitLabel } from "@/lib/auth";
import SubmitForm from "@/components/SubmitForm";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function SubmitPage() {
  const u = await requirePage("staff");
  return (
    <main>
      <h1>ส่งใบแจ้งหนี้ · {unitLabel(u.unit)}</h1>
      <p style={{ color: "#555" }}>
        ใบแจ้งหนี้ 1 ใบ = รูป 1 ไฟล์ · ชุดละ 1–30 ใบ · ชุดด่วนไม่เกิน 5 ใบ · ผลดูได้ที่หน้า <a href="/results">ผลการอ่าน</a>
      </p>
      <SubmitForm />
    </main>
  );
}
