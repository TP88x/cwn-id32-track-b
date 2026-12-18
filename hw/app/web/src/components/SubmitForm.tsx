"use client";
// ฟอร์มส่งชุดใบแจ้งหนี้ (US-02 · US-03 · US-06): submit-files · submit-urgent · submit-send · submit-error
import { useRef, useState, type FormEvent } from "react";

export default function SubmitForm() {
  const formRef = useRef<HTMLFormElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const input = form.elements.namedItem("files[]") as HTMLInputElement;
    const urgent = (form.elements.namedItem("urgent") as HTMLInputElement).checked;
    const fd = new FormData();
    for (const f of Array.from(input.files ?? [])) fd.append("files[]", f, f.name);
    fd.append("urgent", urgent ? "true" : "false");
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      const res = await fetch("/api/batches", { method: "POST", body: fd });
      const j = await res.json().catch(() => ({}));
      if (res.status === 201) {
        setOk(`รับชุดแล้ว ${j.n} ใบ${urgent ? " (ด่วน)" : ""}`);
        form.reset();
      } else if (res.status === 429) {
        const wait = j.retry_after ?? res.headers.get("Retry-After") ?? "?";
        setError(`คิวงานปกติเต็ม${j.pending != null ? ` (ค้าง ${j.pending} ใบ)` : ""} · กรุณารอ ${wait} วินาทีแล้วส่งใหม่ (G6)`);
      } else if (res.status === 401 || res.status === 403) {
        setError(j.error ?? "ไม่มีสิทธิ์ส่งงาน");
      } else {
        setError(`${j.error ?? "ส่งไม่สำเร็จ"}${j.rule ? ` (${j.rule})` : ""}`);
      }
    } catch {
      setError("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} style={{ display: "grid", gap: 12, maxWidth: 480 }}>
      <label>
        ภาพใบแจ้งหนี้ (1 ใบ = 1 ไฟล์ · JPG หรือ PNG · 1–30 ไฟล์ · ไม่เกิน 5 MB ต่อไฟล์)
        <input type="file" name="files[]" data-testid="submit-files" multiple accept=".jpg,.jpeg,.png" style={{ display: "block" }} />
      </label>
      <label>
        <input type="checkbox" name="urgent" data-testid="submit-urgent" /> ด่วนทั้งชุด (ไม่เกิน 5 ใบ)
      </label>
      <button type="submit" data-testid="submit-send" disabled={busy}>
        ส่ง
      </button>
      {error && (
        <p data-testid="submit-error" role="alert" style={{ color: "#b00020" }}>
          {error}
        </p>
      )}
      {ok && (
        <p data-testid="submit-ok" style={{ color: "#1b5e20" }}>
          {ok} · <a href="/results">ดูผล</a>
        </p>
      )}
    </form>
  );
}
