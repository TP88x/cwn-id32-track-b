"use client";

export default function LogoutButton() {
  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    window.location.assign("/login");
  }
  return (
    <button type="button" data-testid="logout" onClick={logout}>
      ออกจากระบบ
    </button>
  );
}
