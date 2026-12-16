// Applies migrations/*.sql in order, each once, inside a transaction, under an advisory lock (safe when app and worker start together).
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { db, closeDb, one } from "./pool.js";

const DIR = fileURLToPath(new URL("../../migrations/", import.meta.url));
const list = () => readdirSync(DIR).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
/** the newest migration this code ships, and the newest one applied to the database (shown on Reports as a schema check) */
export const codeMigration = () => list().slice(-1)[0].replace(/\.sql$/, "");
export async function latestMigration() {
  const r = await one("SELECT name FROM schema_migrations ORDER BY name DESC LIMIT 1").catch(() => null);
  return r ? r.name.replace(/\.sql$/, "") : "none";
}

export async function migrate(log = console) {
  const dir = DIR, files = list();
  const client = await db().connect();
  try {
    await client.query("SELECT pg_advisory_lock(424242)");
    await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const done = new Set((await client.query("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
    for (const f of files) {
      if (done.has(f)) continue;
      await client.query("BEGIN");
      try {
        await client.query(readFileSync(resolve(dir, f), "utf8"));
        await client.query("INSERT INTO schema_migrations(name) VALUES ($1)", [f]);
        await client.query("COMMIT");
        log.info ? log.info({ migration: f }, "migration applied") : log.log("applied " + f);
      } catch (e) { await client.query("ROLLBACK"); throw e; }
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock(424242)").catch(() => {});
    client.release();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  migrate().then(() => closeDb()).then(() => console.log("migrations up to date"), (e) => { console.error(e); process.exit(1); });
}
