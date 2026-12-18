import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { config } from "./config";

const g = globalThis as unknown as { __ifPool?: Pool };

export const pool: Pool =
  g.__ifPool ?? (g.__ifPool = new Pool({ connectionString: config.databaseUrl, max: 20 }));

export async function query<T extends QueryResultRow = any>(text: string, params: unknown[] = []) {
  return pool.query<T>(text, params as any[]);
}

/** รันในทรานแซกชันเดียว: COMMIT เมื่อสำเร็จ ROLLBACK เมื่อ throw */
export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const r = await fn(c);
    await c.query("COMMIT");
    return r;
  } catch (e) {
    try {
      await c.query("ROLLBACK");
    } catch {}
    throw e;
  } finally {
    c.release();
  }
}
