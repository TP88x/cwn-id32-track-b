"use client";
// ตารางผลใบแจ้งหนี้ (FR-11 · US-07 · US-22 · US-23) + กล่องแก้ผล (FR-12 · BR-G8 · US-14)
// data-testid และ data-* ตาม DESIGN.md หัวข้อ 11.4 · อัปเดตเองทุก 1.5 วินาทีระหว่างมีรายการค้าง
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import type { InvoiceAnswer, ResultDetail, ResultRow } from "@/lib/results";

const STATUSES = ["QUEUED", "PROCESSING", "OK", "WARN", "ALERT", "INVALID", "ERROR"] as const;
const OVERRIDE_TO = ["OK", "WARN", "ALERT", "INVALID"] as const;
const FINAL = new Set(["OK", "WARN", "ALERT", "INVALID", "ERROR"]);
const COLORS: Record<string, string> = {
  QUEUED: "#9e9e9e",
  PROCESSING: "#1976d2",
  OK: "#2e7d32",
  WARN: "#ef6c00",
  ALERT: "#c62828",
  INVALID: "#6a1b9a",
  ERROR: "#424242",
};
const STATUS_TH: Record<string, string> = {
  QUEUED: "รอคิว",
  PROCESSING: "กำลังอ่าน",
  OK: "ปกติ",
  WARN: "เตือน",
  ALERT: "ต้องจัดการทันที",
  INVALID: "ใช้ไม่ได้",
  ERROR: "อ่านไม่สำเร็จ",
};
const UNIT_TH: Record<string, string> = { U1: "จัดซื้อ", U2: "คลังสินค้า" };

type Data = { rows: ResultRow[]; counts: Record<string, number> };

/** เซนต์ → "$ 8 825,67" (รูปแบบเดียวกับใบ) */
function money(c: number | null | undefined): string {
  if (c == null) return "-";
  const neg = c < 0;
  const abs = Math.abs(Math.trunc(c));
  const whole = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${neg ? "-" : ""}$ ${whole},${String(abs % 100).padStart(2, "0")}`;
}

function Badge({ s }: { s: string }) {
  if (!s) return <span>-</span>;
  return (
    <span
      title={STATUS_TH[s] ?? s}
      style={{ background: COLORS[s] ?? "#777", color: "#fff", padding: "1px 6px", borderRadius: 4, fontSize: 12, whiteSpace: "nowrap" }}
    >
      {s}
    </span>
  );
}

function Val({ v }: { v: string | null | undefined }) {
  return v == null ? <em style={{ color: "#c62828" }}>null</em> : <>{v}</>;
}

function fmtTime(iso: string): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("th-TH", { timeZone: "Asia/Bangkok", hour12: false });
}

export default function ResultsView({ initial, canOverride }: { initial: Data; canOverride: boolean }) {
  const [data, setData] = useState<Data>(initial);
  const [filter, setFilter] = useState<string>("");
  const [overrideRow, setOverrideRow] = useState<ResultRow | null>(null);
  const [viewId, setViewId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const res = await fetch("/api/results", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) {
        window.location.assign("/login");
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      setData(await res.json());
      setLoadError(null);
    } catch {
      setLoadError("โหลดผลล่าสุดไม่สำเร็จ จะลองใหม่");
    } finally {
      busy.current = false;
    }
  }, []);

  const pending = (data.counts.QUEUED ?? 0) + (data.counts.PROCESSING ?? 0);
  useEffect(() => {
    // มีรายการค้าง → ทุก 1.5 วินาที · ไม่มี → ทุก 5 วินาที (เผื่อมีชุดใหม่จากที่อื่น)
    const t = setInterval(refresh, pending > 0 ? 1500 : 5000);
    return () => clearInterval(t);
  }, [refresh, pending]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const rows = useMemo(() => (filter ? data.rows.filter((x) => x.status === filter) : data.rows), [data.rows, filter]);

  return (
    <section>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
        <label>
          กรองสถานะ{" "}
          <select data-testid="results-filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">ทั้งหมด</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s} · {STATUS_TH[s]}
              </option>
            ))}
          </select>
        </label>
        {STATUSES.map((s) => (
          <button
            key={s}
            type="button"
            data-testid="results-count"
            data-status={s}
            data-count={data.counts[s] ?? 0}
            onClick={() => setFilter(filter === s ? "" : s)}
            style={{ border: filter === s ? "2px solid #000" : "1px solid #ccc", background: "#fff", padding: "2px 6px" }}
          >
            <Badge s={s} /> {data.counts[s] ?? 0}
          </button>
        ))}
        <span data-testid="results-shown" style={{ marginLeft: "auto", color: "#555" }}>
          แสดง {rows.length} ใบ
        </span>
      </div>
      {loadError && <p style={{ color: "#b00020" }}>{loadError}</p>}

      <div style={{ overflowX: "auto" }}>
        <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 13 }}>
          <thead>
            <tr style={{ textAlign: "left", borderBottom: "2px solid #333" }}>
              <th>seq</th>
              <th>ไฟล์</th>
              <th>แผนก</th>
              <th>ด่วน</th>
              <th>สถานะ</th>
              <th>สถานะเดิม</th>
              <th>เลขที่ใบ</th>
              <th>วันที่</th>
              <th>ผู้ขาย</th>
              <th>ผู้ซื้อ</th>
              <th style={{ textAlign: "right" }}>ก่อนภาษี (net)</th>
              <th style={{ textAlign: "right" }}>ภาษี (vat)</th>
              <th style={{ textAlign: "right" }}>ยอดรวม (gross)</th>
              <th style={{ textAlign: "right" }}>D (เซนต์)</th>
              <th style={{ textAlign: "right" }}>conf_pct</th>
              <th>เหตุผลของสถานะ</th>
              <th>ครั้งที่ส่ง</th>
              <th>upstream</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <ResultTr
                key={r.id}
                r={r}
                canOverride={canOverride}
                onView={() => setViewId(r.id)}
                onOverride={() => setOverrideRow(r)}
              />
            ))}
          </tbody>
        </table>
      </div>
      {rows.length === 0 && <p data-testid="results-empty">ยังไม่มีรายการ</p>}

      {overrideRow && (
        <OverrideDialog
          row={overrideRow}
          onClose={() => setOverrideRow(null)}
          onDone={(id, status, original) => {
            setData((d) => ({
              ...d,
              rows: d.rows.map((x) => (x.id === id ? { ...x, status: status as ResultRow["status"], originalStatus: original } : x)),
            }));
            setOverrideRow(null);
            void refresh();
          }}
        />
      )}
      {viewId && <DetailDialog id={viewId} onClose={() => setViewId(null)} />}
    </section>
  );
}

function ResultTr({
  r,
  canOverride,
  onView,
  onOverride,
}: {
  r: ResultRow;
  canOverride: boolean;
  onView: () => void;
  onOverride: () => void;
}) {
  const a: InvoiceAnswer | null = r.answer;
  const num: CSSProperties = { textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };
  return (
    <tr
      data-testid="result-row"
      data-id={r.id}
      data-item={r.item}
      data-unit={r.unit}
      data-urgent={r.urgent ? "true" : "false"}
      data-status={r.status}
      data-original-status={r.originalStatus}
      data-seq={r.seq}
      data-attempts={String(r.attempts)}
      data-upstream={r.upstream}
      data-request-id={r.requestId}
      style={{ borderBottom: "1px solid #eee", verticalAlign: "top" }}
    >
      <td>{r.seq || "-"}</td>
      <td style={{ wordBreak: "break-all", maxWidth: 220 }}>{r.item}</td>
      <td title={UNIT_TH[r.unit] ?? ""}>
        {r.unit} {UNIT_TH[r.unit] ? <span style={{ color: "#666" }}>{UNIT_TH[r.unit]}</span> : null}
      </td>
      <td>{r.urgent ? "ด่วน" : ""}</td>
      <td>
        <Badge s={r.status} />
      </td>
      <td>
        {r.override ? (
          <span title={`${r.override.by} · ${fmtTime(r.override.at)} · ${r.override.reason}`}>
            <Badge s={r.originalStatus} /> <span style={{ fontSize: 11, color: "#555" }}>แก้โดย {r.override.by}</span>
          </span>
        ) : (
          <Badge s={r.originalStatus} />
        )}
      </td>
      <td data-field="invoice_no">{a ? <Val v={a.invoice_no} /> : "-"}</td>
      <td data-field="invoice_date">{a ? <Val v={a.invoice_date} /> : "-"}</td>
      <td data-field="seller" style={{ maxWidth: 200 }}>{a ? <Val v={a.seller} /> : "-"}</td>
      <td data-field="client" style={{ maxWidth: 200 }}>{a ? <Val v={a.client} /> : "-"}</td>
      <td data-field="net_c" data-value={a?.net_c ?? ""} style={num}>
        {a ? (a.net_c == null ? <Val v={null} /> : money(a.net_c)) : "-"}
      </td>
      <td data-field="vat_c" data-value={a?.vat_c ?? ""} style={num}>
        {a ? (a.vat_c == null ? <Val v={null} /> : money(a.vat_c)) : "-"}
      </td>
      <td data-field="gross_c" data-value={a?.gross_c ?? ""} style={num}>
        {a ? (a.gross_c == null ? <Val v={null} /> : money(a.gross_c)) : "-"}
      </td>
      <td data-field="d" data-value={r.d ?? ""} style={{ ...num, color: r.d != null && r.d > 1 ? "#c62828" : undefined }}>
        {r.d ?? "-"}
      </td>
      <td data-field="conf_pct" data-value={a?.conf_pct ?? ""} style={num}>
        {a?.conf_pct != null ? `${a.conf_pct}%` : "-"}
      </td>
      <td data-testid="result-reasons">
        {r.reasons.map((x, i) => (
          <div key={i} data-rule={x.rule}>
            {x.detail}
          </div>
        ))}
        {r.override && (
          <div style={{ color: "#555" }}>
            <strong>G8</strong> แก้เป็น {r.override.to} โดย {r.override.by}: {r.override.reason}
          </div>
        )}
      </td>
      <td>{r.attempts}</td>
      <td style={{ fontFamily: "monospace", fontSize: 12 }}>{r.upstream || "-"}</td>
      <td style={{ whiteSpace: "nowrap" }}>
        <button type="button" data-testid="result-view" onClick={onView}>
          ดูรายละเอียด
        </button>{" "}
        <a data-testid="result-image" href={`/api/results/${r.id}/image`} target="_blank" rel="noopener noreferrer">
          ภาพต้นฉบับ
        </a>{" "}
        {canOverride && (
          <button
            type="button"
            data-testid="override-open"
            disabled={!FINAL.has(r.status)}
            title={FINAL.has(r.status) ? "แก้ผล" : "ยังไม่มีผลสุดท้าย"}
            onClick={onOverride}
          >
            แก้ผล
          </button>
        )}
      </td>
    </tr>
  );
}

const overlay: CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(0,0,0,0.45)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  zIndex: 50,
};
const panel: CSSProperties = { background: "#fff", padding: 20, borderRadius: 8, maxWidth: "92vw", maxHeight: "92vh", overflow: "auto" };

function OverrideDialog({
  row,
  onClose,
  onDone,
}: {
  row: ResultRow;
  onClose: () => void;
  onDone: (id: string, status: string, original: string) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const defaultTo = (OVERRIDE_TO as readonly string[]).includes(row.status) ? row.status : "OK";
  const a = row.answer;

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/results/${row.id}/override`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: f.get("status"), reason: f.get("reason") ?? "" }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(j.error ?? `แก้ผลไม่สำเร็จ (${res.status})`);
        return;
      }
      onDone(row.id, j.status, j.originalStatus ?? row.originalStatus);
    } catch {
      setError("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={overlay} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form
        role="dialog"
        aria-modal="true"
        aria-label="แก้ผล"
        data-testid="override-dialog"
        onSubmit={onSubmit}
        style={{ ...panel, display: "grid", gap: 10, minWidth: 380 }}
      >
        <h2 style={{ margin: 0 }}>แก้ผล · {row.item}</h2>
        <div>
          สถานะปัจจุบัน <Badge s={row.status} /> · สถานะที่ระบบตัดสิน <Badge s={row.originalStatus} />
        </div>
        {a && (
          <div style={{ fontSize: 13, color: "#333" }}>
            ผลที่ระบบอ่าน: เลขที่ <Val v={a.invoice_no} /> · วันที่ <Val v={a.invoice_date} /> · net {money(a.net_c)} + vat{" "}
            {money(a.vat_c)} = gross {money(a.gross_c)} {row.d != null ? `(D = ${row.d} เซนต์)` : ""} · conf_pct{" "}
            {a.conf_pct ?? "-"}
          </div>
        )}
        <div style={{ fontSize: 13 }}>
          {row.reasons.map((x, i) => (
            <div key={i}>{x.detail}</div>
          ))}
        </div>
        <label>
          สถานะใหม่{" "}
          <select name="status" data-testid="override-status" defaultValue={defaultTo}>
            {OVERRIDE_TO.map((s) => (
              <option key={s} value={s}>
                {s} · {STATUS_TH[s]}
              </option>
            ))}
          </select>
        </label>
        <label>
          เหตุผล (อย่างน้อย 10 ตัวอักษร)
          <textarea name="reason" data-testid="override-reason" rows={3} style={{ display: "block", width: "100%" }} />
        </label>
        {error && (
          <p data-testid="override-error" role="alert" style={{ color: "#b00020", margin: 0 }}>
            {error}
          </p>
        )}
        <div style={{ display: "flex", gap: 8 }}>
          <button type="submit" data-testid="override-submit" disabled={busy}>
            บันทึก
          </button>
          <button type="button" data-testid="override-cancel" onClick={onClose}>
            ยกเลิก
          </button>
        </div>
      </form>
    </div>
  );
}

function DetailDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const [d, setD] = useState<ResultDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/api/results/${id}`, { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((j) => alive && setD(j))
      .catch((e) => alive && setErr(`โหลดรายละเอียดไม่สำเร็จ (${e.message})`));
    return () => {
      alive = false;
    };
  }, [id]);

  const a = d?.row.answer ?? null;
  const fields: Array<[string, string, ReactNode]> = a
    ? [
        ["invoice_no", "เลขที่ใบ", <Val key="n" v={a.invoice_no} />],
        ["invoice_date", "วันที่", <Val key="d" v={a.invoice_date} />],
        ["seller", "ผู้ขาย", <Val key="s" v={a.seller} />],
        ["client", "ผู้ซื้อ", <Val key="c" v={a.client} />],
        ["net_c", "ยอดก่อนภาษี", a.net_c == null ? <Val key="nc" v={null} /> : `${money(a.net_c)} (${a.net_c} เซนต์)`],
        ["vat_c", "ภาษี", a.vat_c == null ? <Val key="vc" v={null} /> : `${money(a.vat_c)} (${a.vat_c} เซนต์)`],
        ["gross_c", "ยอดรวม", a.gross_c == null ? <Val key="gc" v={null} /> : `${money(a.gross_c)} (${a.gross_c} เซนต์)`],
        ["d", "D = |net + vat − gross|", d?.row.d == null ? "-" : `${d.row.d} เซนต์`],
        ["conf_pct", "conf_pct", a.conf_pct == null ? "-" : `${a.conf_pct}%`],
      ]
    : [];

  return (
    <div style={overlay} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" data-testid="image-dialog" style={panel}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}>
          <h2 style={{ margin: 0 }}>{d?.row.item ?? "ใบแจ้งหนี้"}</h2>
          <button type="button" onClick={onClose}>
            ปิด
          </button>
        </div>
        {err && <p style={{ color: "#b00020" }}>{err}</p>}
        {d && (
          <div style={{ display: "flex", gap: 20, flexWrap: "wrap", alignItems: "flex-start" }}>
            <div>
              <p style={{ margin: "8px 0" }}>
                <Badge s={d.row.status} /> · ภาพ {d.row.width} × {d.row.height} px ·{" "}
                <a href={`/api/results/${id}/image`} target="_blank" rel="noopener noreferrer">
                  เปิดภาพต้นฉบับในแท็บใหม่
                </a>
              </p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                data-testid="result-image-full"
                src={`/api/results/${id}/image`}
                alt={d.row.item}
                style={{ display: "block", maxWidth: "55vw", maxHeight: "75vh", border: "1px solid #ddd" }}
              />
            </div>
            <div style={{ minWidth: 320, maxWidth: 520, fontSize: 13 }}>
              <h3>ค่าที่ระบบอ่าน</h3>
              {a ? (
                <table style={{ borderCollapse: "collapse" }}>
                  <tbody>
                    {fields.map(([k, label, v]) => (
                      <tr key={k} data-field={k}>
                        <th style={{ textAlign: "left", paddingRight: 12 }}>{label}</th>
                        <td>{v}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p>ยังไม่มีผลการอ่าน{d.row.error ? ` · ${d.row.error}` : ""}</p>
              )}
              <h3>เหตุผลของสถานะ</h3>
              <ul>
                {d.row.reasons.map((x, i) => (
                  <li key={i}>
                    <Badge s={x.status} /> {x.detail}
                  </li>
                ))}
              </ul>
              {d.history.length > 0 && (
                <>
                  <h3>ประวัติการแก้ผล</h3>
                  <ul data-testid="override-history">
                    {d.history.map((h, i) => (
                      <li key={i} data-testid="override-history-row" data-old-status={h.from} data-new-status={h.to} data-by={h.by} data-at={h.at}>
                        {fmtTime(h.at)} · {h.by}: <Badge s={h.from} /> → <Badge s={h.to} /> · {h.reason}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {d.attemptLog.length > 0 && (
                <>
                  <h3>การส่งไปอ่าน</h3>
                  <ul>
                    {d.attemptLog.map((t, i) => (
                      <li key={i} style={{ fontFamily: "monospace", fontSize: 12 }}>
                        #{t.n} · HTTP {t.httpStatus || "-"} · {t.upstream || "-"} · {t.latencyMs ?? "-"} ms
                        {t.requestId ? ` · ${t.requestId}` : ""}
                        {t.error ? ` · ${t.error}` : ""}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {d.raw?.text && (
                <>
                  <h3>ข้อความที่โมเดลตอบ</h3>
                  <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-all", background: "#f6f6f6", padding: 8 }}>{d.raw.text}</pre>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
