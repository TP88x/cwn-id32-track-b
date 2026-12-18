// อ่าน env ทั้งหมดที่เดียว (DESIGN.md หัวข้อ 11.1) · InvoiceFlow แทร็ก B
function int(v: string | undefined, d: number): number {
  const n = Number.parseInt(v ?? "", 10);
  return Number.isFinite(n) ? n : d;
}
function list(v: string | undefined, d: string): string[] {
  return (v ?? d).split(",").map((s) => s.trim()).filter(Boolean);
}

export const config = {
  studentTag: process.env.STUDENT_TAG ?? "hw-32b-xp4xcb",
  aiMode: (process.env.AI_MODE ?? "mock") as "mock" | "gpu",
  aiBaseUrl: process.env.AI_BASE_URL ?? "http://nginx:8080",
  aiApiKey: process.env.AI_API_KEY ?? "",
  aiInstanceId: process.env.AI_INSTANCE_ID ?? "",
  enableTestApi: process.env.ENABLE_TEST_API === "1",
  testKey: process.env.TEST_KEY ?? "hw-test-key",
  mockDelayMs: int(process.env.MOCK_DELAY_MS, 200),
  dispatchConcurrency: int(process.env.DISPATCH_CONCURRENCY, 8),
  databaseUrl:
    process.env.DATABASE_URL ?? "postgres://invoiceflow:invoiceflow-local@localhost:5432/invoiceflow",
  sessionSecret: process.env.SESSION_SECRET ?? "dev-only-session-secret-change-me-0123456789",
  gitCommit: process.env.GIT_COMMIT ?? "dev",
  // mock-ai-0 = พอร์ต 8001 (กลุ่ม GPU 0) · mock-ai-1 = พอร์ต 8002 (กลุ่ม GPU 1)
  mockUpstreamHosts: list(process.env.MOCK_UPSTREAM_HOSTS, "mock-ai-0,mock-ai-1"),
  mockUpstreamPorts: list(process.env.MOCK_UPSTREAM_PORTS, "8001,8002").map((p) => int(p, 8001)),
} as const;

/** BUG_MODE=1 → เปิดบั๊กจงใจตาม BUGS-SECRET.md (อ่านสดทุกครั้ง) · ใช้ได้เฉพาะ AI_MODE=mock · โหมด GPU เป็น 0 เสมอ */
export function bugMode(): boolean {
  return process.env.BUG_MODE === "1" && (process.env.AI_MODE ?? "mock") === "mock";
}
