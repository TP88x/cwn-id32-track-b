// POST /api/batches · รับชุดงาน (DESIGN.md 6.1) · multipart: files[] (หรือ files) + urgent
// เป็น route handler ไม่ใช่ Server Action เพื่อไม่ติดเพดาน body 1 MB (TEST-DATA.md TC-G2-1)
import { requireApi } from "@/lib/auth";
import { tx } from "@/lib/db";
import { parseUrgent, submitBatch, type IncomingFile } from "@/lib/admission";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function bad(status: number, body: Record<string, unknown>, headers?: Record<string, string>) {
  return Response.json(body, { status, headers });
}

export async function POST(req: Request) {
  // G12: ผู้ส่งงานเท่านั้น · หน่วยงานของชุด = หน่วยงานของผู้ส่ง (B13: ใช้ตัวอ่านเซสชันเดียวกับ lib/auth)
  const a = await requireApi("staff");
  if (a.deny) return a.deny;
  const user = a.user;
  if (!user.unit) return bad(403, { error: "บทบาทนี้ส่งงานไม่ได้" });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    // body ว่างหรือไม่ใช่ multipart → นับเป็น 0 ไฟล์ (TC-G1-1)
    form = new FormData();
  }
  const entries = [...form.getAll("files[]"), ...form.getAll("files")];
  const files: IncomingFile[] = [];
  for (const e of entries) {
    if (typeof e === "string") continue;
    // ไฟล์ว่างจาก <input type=file> ที่ไม่ได้เลือก มีชื่อว่าง ขนาด 0 → ไม่นับ
    if (e.size === 0 && !e.name) continue;
    files.push({ name: e.name, bytes: new Uint8Array(await e.arrayBuffer()) });
  }
  const urgent = parseUrgent(form.get("urgent"));

  const r = await submitBatch(tx, { userId: user.id, unit: user.unit }, files, urgent);
  if (r.status === 400) return bad(400, { error: r.error, rule: r.rule });
  if (r.status === 429) {
    return bad(
      429,
      { error: "queue_full", retry_after: r.retryAfter, pending: r.p },
      { "Retry-After": String(r.retryAfter) },
    );
  }
  return Response.json({ batch_id: r.batchId, n: r.n }, { status: 201 });
}
