"use client";
// ตารางรายงานรายวัน: report-date · report-row (1 แถวต่อแผนก U1 U2) · เกณฑ์สีแดง อัตราปกติ < 80.0 · report-export-csv
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReportRow } from "@/lib/report";

const UNIT_NAMES: Record<string, string> = { U1: "แผนกจัดซื้อ", U2: "แผนกคลังสินค้า" };
const unitLabel = (u: string) => (UNIT_NAMES[u] ? `${u} ${UNIT_NAMES[u]}` : u);

export default function ReportView({ initialDate, initialRows }: { initialDate: string; initialRows: ReportRow[] }) {
  const [date, setDate] = useState(initialDate);
  const [rows, setRows] = useState<ReportRow[]>(initialRows);
  const [error, setError] = useState("");
  const current = useRef(initialDate); // ตอบกลับของวันเก่าที่มาช้าไม่ทับแถวของวันใหม่
  current.current = date;

  const load = useCallback(async (d: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    try {
      const r = await fetch(`/api/report?date=${encodeURIComponent(d)}`, { cache: "no-store" });
      const j = await r.json();
      if (current.current !== d) return;
      if (!r.ok) {
        setError(j.error ?? `HTTP ${r.status}`);
        return;
      }
      setError("");
      setRows(j.rows);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  useEffect(() => {
    void load(date);
    const t = setInterval(() => void load(date), 2000);
    return () => clearInterval(t);
  }, [date, load]);

  return (
    <section>
      <label>
        วันที่ (Asia/Bangkok){" "}
        <input data-testid="report-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>{" "}
      <a data-testid="report-export-csv" href={`/api/report/csv?date=${date}`} download={`report-${date}.csv`}>
        ส่งออก CSV
      </a>
      {error ? <p style={{ color: "crimson" }}>{error}</p> : null}
      <table style={{ borderCollapse: "collapse", marginTop: 12, minWidth: 700 }}>
        <thead>
          <tr style={{ textAlign: "left", borderBottom: "2px solid #333" }}>
            <th>แผนก</th>
            <th>ทั้งหมด</th>
            <th>OK</th>
            <th>WARN</th>
            <th>ALERT</th>
            <th>INVALID</th>
            <th>ERROR</th>
            <th>อัตราปกติ (%)</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.unit}
              data-testid="report-row"
              data-unit={r.unit}
              data-ok-rate={r.okRate}
              data-alert={r.alertRed ? "red" : "none"}
              data-total={r.total}
              data-n-ok={r.ok}
              data-n-warn={r.warn}
              data-n-alert={r.alert}
              data-n-invalid={r.invalid}
              data-n-error={r.error}
              style={{ borderBottom: "1px solid #eee", background: r.alertRed ? "#fdd" : undefined }}
            >
              <td>{unitLabel(r.unit)}</td>
              <td>{r.total}</td>
              <td>{r.ok}</td>
              <td>{r.warn}</td>
              <td>{r.alert}</td>
              <td>{r.invalid}</td>
              <td>{r.error}</td>
              <td style={{ color: r.alertRed ? "crimson" : undefined, fontWeight: r.alertRed ? 700 : 400 }}>{r.okRate}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
