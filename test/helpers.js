// Shared test setup. Import this FIRST in every test file: it fixes the environment before any module reads it.
// Tests run against a real PostgreSQL (TEST_DATABASE_URL, default: the compose database on 127.0.0.1:5641, database
// "salesdesk_test", created when missing). Object storage, mail, WhatsApp, push and Claude use their in-memory mocks.
import pg from "pg";

export const ORIGIN = "http://desk.test";
const url = process.env.TEST_DATABASE_URL || "postgres://salesdesk:salesdesk@127.0.0.1:5641/salesdesk_test";
Object.assign(process.env, {
  NODE_ENV: "test", TZ: "Asia/Kolkata", LOG_LEVEL: "silent", APP_ORIGIN: ORIGIN, DATABASE_URL: url, DATABASE_POOL_MAX: "5",
  SESSION_SECRET: "test-session-secret-0123456789-abcdefghij", WEBHOOK_SECRET: "test-webhook-secret", COOKIE_SECURE: "false",
});
for (const k of ["S3_ENDPOINT", "S3_ACCESS_KEY_ID", "SMTP_HOST", "ANTHROPIC_API_KEY", "WHATSAPP_TOKEN", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "CORS_ORIGINS"]) delete process.env[k];

/** create the test database if it is missing (needs a role that may CREATE DATABASE; CI creates it up front) */
async function ensureDatabase() {
  const u = new URL(url), name = u.pathname.slice(1);
  const probe = new pg.Client({ connectionString: url });
  try { await probe.connect(); await probe.end(); return; } catch (e) { if (e.code !== "3D000") throw e; }
  u.pathname = "/postgres";
  const admin = new pg.Client({ connectionString: u.toString() });
  await admin.connect();
  try { await admin.query(`CREATE DATABASE "${name.replace(/"/g, "")}"`); } catch (e) { if (e.code !== "42P04") throw e; } finally { await admin.end(); }
}

/** a clean schema with migrations, the demo seed and a built call list */
export async function freshDb({ seed = true } = {}) {
  await ensureDatabase();
  const { q } = await import("../src/db/pool.js");
  await q("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  const { migrate } = await import("../src/db/migrate.js");
  await migrate({ info() {} });
  const { clearSettingsCache } = await import("../src/domain/settings.js");
  clearSettingsCache();
  if (seed) {
    const { seedDemo } = await import("../scripts/seed.js");
    await seedDemo({ log: { info() {} } });
    const { rebuildSnapshot } = await import("../src/domain/snapshot.js");
    await rebuildSnapshot();
  }
}

export async function closeAll() {
  const { closeDb } = await import("../src/db/pool.js");
  await closeDb();
}

/** a supertest agent logged in as the given demo user (cookies kept between requests) */
export async function loginAs(app, username) {
  const { default: request } = await import("supertest");
  const { DEMO_USERS } = await import("../scripts/seed.js");
  const u = DEMO_USERS.find((x) => x.username === username);
  const agent = request.agent(app);
  const r = await agent.post("/api/session").set("Origin", ORIGIN).send({ username: u.username, password: u.password });
  if (r.status !== 200) throw new Error("login failed: " + r.status + " " + JSON.stringify(r.body));
  return agent;
}

/** tomorrow as YYYY-MM-DD (team time zone) */
export function tomorrow() {
  const d = new Date(); d.setDate(d.getDate() + 1);
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
