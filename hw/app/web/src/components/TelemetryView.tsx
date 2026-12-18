"use client";
// telemetry-pending + upstream-row (data-upstream · data-state · data-count) · รีเฟรชทุก 2 วินาที (DESIGN.md 8)
import { useEffect, useState } from "react";
import type { UpstreamInfo } from "@/lib/report";

type T = { pending: number; upstreams: UpstreamInfo[] };

export default function TelemetryView({ initial }: { initial: T }) {
  const [t, setT] = useState<T>(initial);
  useEffect(() => {
    const tick = async () => {
      try {
        const r = await fetch("/api/telemetry", { cache: "no-store" });
        if (r.ok) setT(await r.json());
      } catch {}
    };
    const h = setInterval(tick, 2000);
    return () => clearInterval(h);
  }, []);
  return (
    <section>
      <p>
        รายการปกติที่รอ + กำลังประมวลผล: <strong data-testid="telemetry-pending">{t.pending}</strong>
      </p>
      <table style={{ borderCollapse: "collapse", minWidth: 500 }}>
        <thead>
          <tr style={{ textAlign: "left", borderBottom: "2px solid #333" }}>
            <th>upstream</th>
            <th>สถานะ</th>
            <th>คำตอบสำเร็จ</th>
          </tr>
        </thead>
        <tbody>
          {t.upstreams.map((u) => (
            <tr key={u.upstream} data-testid="upstream-row" data-upstream={u.upstream} data-state={u.state} data-count={u.count}>
              <td>{u.upstream}</td>
              <td style={{ color: u.state === "down" ? "crimson" : "green" }}>{u.state}</td>
              <td>{u.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
