import { describe, it, expect } from "vitest";
import {
  okRateTenths, formatTenths, isRed, buildRow, buildRows, toCsv, todayBangkok, computeUpstreams, gpuGroup,
} from "./report";

describe("ok_rate", () => {
  it("rounds half up to 1 decimal", () => {
    expect(formatTenths(okRateTenths(1, 2, 0))).toBe("33.3");
    expect(formatTenths(okRateTenths(2, 1, 0))).toBe("66.7");
    expect(formatTenths(okRateTenths(1, 7, 0))).toBe("12.5");
    expect(formatTenths(okRateTenths(1, 15, 0))).toBe("6.3"); // 6.25 → 6.3
    expect(formatTenths(okRateTenths(9, 1, 0))).toBe("90.0");
    expect(formatTenths(okRateTenths(0, 3, 0))).toBe("0.0");
  });
  it("NA when denominator 0 (INVALID/ERROR not counted)", () => {
    expect(okRateTenths(0, 0, 0)).toBeNull();
    const r = buildRow({ unit: "U1", total: 4, invalid: 2, error: 2 });
    expect(r.okRate).toBe("NA");
    expect(r.alertRed).toBe(false);
  });
  it("red when < 80.0 at 79.9/80.0/80.1", () => {
    expect(isRed(799)).toBe(true);
    expect(isRed(800)).toBe(false);
    expect(isRed(801)).toBe(false);
    expect(isRed(null)).toBe(false);
    // 799/1000 → 79.9 ; 800/1000 ; 801/1000
    expect(buildRow({ unit: "U1", ok: 799, warn: 201 }).alertRed).toBe(true);
    expect(buildRow({ unit: "U1", ok: 800, warn: 200 }).alertRed).toBe(false);
    expect(buildRow({ unit: "U1", ok: 801, warn: 199 }).okRate).toBe("80.1");
  });
});

describe("rows & csv", () => {
  it("always shows U1 and U2", () => {
    const rows = buildRows([{ unit: "U2", total: 1, ok: 1 }]);
    expect(rows.map((r) => r.unit)).toEqual(["U1", "U2"]);
    expect(rows[0].okRate).toBe("NA");
    expect(rows[1].okRate).toBe("100.0");
  });
  it("csv columns", () => {
    const csv = toCsv("2026-12-18", buildRows([{ unit: "U1", total: 10, ok: 9, warn: 1 }]));
    const lines = csv.trim().split(/\r?\n/);
    expect(lines[0]).toBe("date,unit,total,ok,warn,alert,invalid,error,ok_rate");
    expect(lines[1]).toBe("2026-12-18,U1,10,9,1,0,0,0,90.0");
    expect(lines[2]).toBe("2026-12-18,U2,0,0,0,0,0,0,NA");
  });
  it("Bangkok day", () => {
    expect(todayBangkok(new Date("2026-12-18T17:30:00Z"))).toBe("2026-12-19");
    expect(todayBangkok(new Date("2026-12-18T16:59:00Z"))).toBe("2026-12-18");
  });
});

describe("telemetry", () => {
  it("groups GPU by port", () => {
    expect(gpuGroup("10.0.0.2:8001")).toBe(0);
    expect(gpuGroup("10.0.0.3:8002")).toBe(1);
    expect(gpuGroup("10.0.0.3:9999")).toBeNull();
  });
  const now = 1_000_000;
  it("shows known addresses with 0 at start", () => {
    const u = computeUpstreams([], ["10.0.0.2:8000", "10.0.0.3:8000"], now);
    expect(u).toEqual([
      { upstream: "10.0.0.2:8000", state: "up", count: 0 },
      { upstream: "10.0.0.3:8000", state: "up", count: 0 },
    ]);
  });
  it("counts 200 on last address; failed earlier address is down", () => {
    const ev = [
      { upstream: "A:1", http_status: 200, t: now - 1000 },
      { upstream: "B:1, A:1", http_status: 200, t: now - 500 },
    ];
    const u = computeUpstreams(ev, ["A:1", "B:1"], now);
    expect(u.find((x) => x.upstream === "A:1")).toMatchObject({ count: 2, state: "up" });
    expect(u.find((x) => x.upstream === "B:1")).toMatchObject({ count: 0, state: "down" });
  });
  it("502 → down; silent 30s while other answers → down", () => {
    const u = computeUpstreams(
      [{ upstream: "B:1", http_status: 502, t: now - 100 }, { upstream: "A:1", http_status: 200, t: now - 50 }],
      ["A:1", "B:1"], now);
    expect(u.find((x) => x.upstream === "B:1")!.state).toBe("down");
    const v = computeUpstreams(
      [{ upstream: "B:1", http_status: 200, t: now - 40_000 }, { upstream: "A:1", http_status: 200, t: now - 1000 }],
      [], now);
    expect(v.find((x) => x.upstream === "B:1")!.state).toBe("down");
    expect(v.find((x) => x.upstream === "A:1")!.state).toBe("up");
  });
});
