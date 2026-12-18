// หน้าแรก: เข้าสู่ระบบแล้วไปหน้าหลักของบทบาท · ยังไม่เข้าสู่ระบบไป /login
import { redirect } from "next/navigation";
import { currentUser, homeFor } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function Home() {
  let home = "/login";
  try {
    const u = await currentUser();
    if (u) home = homeFor(u.role);
  } catch {
    home = "/login";
  }
  redirect(home);
}
