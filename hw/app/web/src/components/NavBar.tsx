// แถบบนของทุกหน้า: ลิงก์ตามบทบาท (BR-G12) + ผู้ใช้ แผนก + ออกจากระบบ
import Link from "next/link";
import { currentUser, ROLE_NAMES, unitLabel, type SessionUser } from "@/lib/auth";
import LogoutButton from "./LogoutButton";

const LINKS: Record<string, Array<[string, string]>> = {
  staff: [["/submit", "ส่งใบแจ้งหนี้"], ["/results", "ผลการอ่าน"]],
  reviewer: [["/results", "ผลการอ่าน · แก้ผล"], ["/report", "รายงานรายวัน"]],
  admin: [["/telemetry", "สถานะระบบ"]],
};

export default async function NavBar() {
  let u: SessionUser | null = null;
  try {
    u = await currentUser();
  } catch {
    u = null; // ฐานข้อมูลยังไม่พร้อม → แสดงแถบแบบไม่ล็อกอิน
  }
  return (
    <header style={{ display: "flex", gap: 12, alignItems: "center", padding: "8px 0", borderBottom: "1px solid #ddd", marginBottom: 16 }}>
      <strong>InvoiceFlow</strong>
      {u ? (
        <>
          {(LINKS[u.role] ?? []).map(([href, label]) => (
            <Link key={href} href={href}>
              {label}
            </Link>
          ))}
          <span style={{ marginLeft: "auto" }} data-testid="nav-user" data-role={u.role} data-unit={u.unit ?? ""}>
            {u.username} ({ROLE_NAMES[u.role] ?? u.role}
            {u.unit ? ` · ${unitLabel(u.unit)}` : u.role === "reviewer" ? " · ทุกแผนก" : ""})
          </span>
          <LogoutButton />
        </>
      ) : (
        <Link href="/login" style={{ marginLeft: "auto" }}>
          เข้าสู่ระบบ
        </Link>
      )}
    </header>
  );
}
