"use client";
import { useState, type FormEvent } from "react";

export default function LoginForm() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: f.get("username"), password: f.get("password") }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(j.error ?? "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง");
        return;
      }
      window.location.assign(j.home ?? "/");
    } catch {
      setError("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} style={{ display: "grid", gap: 8, maxWidth: 320 }}>
      <label>
        ชื่อผู้ใช้
        <input name="username" data-testid="login-username" autoComplete="username" required style={{ display: "block", width: "100%" }} />
      </label>
      <label>
        รหัสผ่าน
        <input name="password" type="password" data-testid="login-password" autoComplete="current-password" required style={{ display: "block", width: "100%" }} />
      </label>
      <button type="submit" data-testid="login-submit" disabled={busy}>
        เข้าสู่ระบบ
      </button>
      {error && (
        <p data-testid="login-error" role="alert" style={{ color: "#b00020" }}>
          {error}
        </p>
      )}
    </form>
  );
}
