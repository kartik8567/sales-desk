// One connection pool per process. Parameterised queries only; tx() wraps a function in a transaction.
import pg from "pg";
import { config } from "../config.js";

// dates come back as JS Dates; "date" columns stay "YYYY-MM-DD" strings (no time zone shift)
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(1700, (v) => (v == null ? null : Number(v)));
pg.types.setTypeParser(20, (v) => Number(v));

let pool;
export function db() {
  if (!pool) {
    const c = config();
    pool = new pg.Pool({ connectionString: c.DATABASE_URL, max: c.DATABASE_POOL_MAX, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000,
      application_name: process.argv[1] && /worker/.test(process.argv[1]) ? "sales-desk-worker" : "sales-desk-app" });
    pool.on("error", () => { /* idle client errors are logged by the caller's next query */ });
  }
  return pool;
}
export const q = (text, params) => db().query(text, params);
export async function one(text, params) { const r = await db().query(text, params); return r.rows[0] || null; }
export async function many(text, params) { const r = await db().query(text, params); return r.rows; }

export async function tx(fn) {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally { client.release(); }
}
export async function closeDb() { if (pool) { const p = pool; pool = undefined; await p.end(); } }

/** at start-up: wait for the database (it may still be starting, or busy), up to `tries` attempts, then give up loudly */
export async function waitForDb(log, tries = 15) {
  for (let i = 1; ; i++) {
    try { await db().query("SELECT 1"); return; } catch (e) {
      if (i >= tries) throw e;
      log.warn({ attempt: i, err: e.message }, "database not ready, retrying");
      await new Promise((r) => setTimeout(r, Math.min(1000 * i, 5000)));
    }
  }
}
