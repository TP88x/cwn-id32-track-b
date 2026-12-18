import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { config } from "./config";
import { pool } from "./db";

const SEED_USERS: Array<[string, string, string | null]> = [
  ["staff1", "staff", "U1"],
  ["staff2", "staff", "U2"],
  ["reviewer1", "reviewer", null],
  ["admin1", "admin", null],
];

export async function runMigrations(): Promise<void> {
  const dir = path.join(process.cwd(), "db", "migrations");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const c = await pool.connect();
  try {
    await c.query("SELECT pg_advisory_lock(7)");
    await c.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, at timestamptz NOT NULL DEFAULT now())");
    for (const f of files) {
      const done = await c.query("SELECT 1 FROM schema_migrations WHERE name=$1", [f]);
      if (done.rowCount) continue;
      await c.query("BEGIN");
      try {
        await c.query(fs.readFileSync(path.join(dir, f), "utf8"));
        await c.query("INSERT INTO schema_migrations(name) VALUES ($1)", [f]);
        await c.query("COMMIT");
      } catch (e) {
        await c.query("ROLLBACK");
        throw e;
      }
    }
    await c.query("SELECT pg_advisory_unlock(7)");
  } finally {
    c.release();
  }
}

/** seed 4 บัญชี เฉพาะ AI_MODE=mock (DESIGN.md 2 · 11.2) */
export async function seedUsers(): Promise<void> {
  if (config.aiMode !== "mock") return;
  const hash = bcrypt.hashSync("Hw-test-pass", 10);
  for (const [u, role, unit] of SEED_USERS) {
    await pool.query(
      "INSERT INTO users(username,password_hash,role,unit) VALUES ($1,$2,$3,$4) ON CONFLICT (username) DO NOTHING",
      [u, hash, role, unit],
    );
  }
}

/** ลองต่อ DB ซ้ำจนพร้อม แล้ว migrate + seed */
export async function initDatabase(): Promise<void> {
  let last: unknown;
  for (let i = 0; i < 60; i++) {
    try {
      await runMigrations();
      await seedUsers();
      console.log(JSON.stringify({ ts: new Date().toISOString(), tag: config.studentTag, src: "db", evt: "migrated" }));
      return;
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  throw last;
}
