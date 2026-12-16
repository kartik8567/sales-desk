// Job runner on Postgres. Each job is a row in "jobs" with its cron and next run time. A worker claims a due job with
// SELECT ... FOR UPDATE SKIP LOCKED and a lease (locked_until), so two worker replicas never run the same job at once
// and a crashed worker's lease simply runs out. Each run is recorded in job_runs.
import { db, q, many } from "../db/pool.js";
import { nextRun } from "./cron.js";

export async function registerJobs(defs) {
  for (const [name, d] of Object.entries(defs)) {
    // keep a manual "enabled = false"; reset the next run when the cron changed
    await q(`INSERT INTO jobs(name, cron, next_run_at) VALUES ($1, $2, $3)
      ON CONFLICT (name) DO UPDATE SET cron = EXCLUDED.cron, next_run_at = CASE WHEN jobs.cron = EXCLUDED.cron THEN jobs.next_run_at ELSE EXCLUDED.next_run_at END`,
    [name, d.cron, d.runOnStart ? new Date() : nextRun(d.cron)]);
  }
}

/** claim one due job (or null) */
export async function claim(workerId, leaseMs) {
  const c = await db().connect();
  try {
    await c.query("BEGIN");
    const r = await c.query(`SELECT name, cron FROM jobs WHERE enabled AND next_run_at <= now() AND (locked_until IS NULL OR locked_until < now())
      ORDER BY next_run_at LIMIT 1 FOR UPDATE SKIP LOCKED`);
    if (!r.rows.length) { await c.query("COMMIT"); return null; }
    const j = r.rows[0];
    await c.query("UPDATE jobs SET locked_by = $2, locked_until = now() + make_interval(secs => $3) WHERE name = $1", [j.name, workerId, leaseMs / 1000]);
    await c.query("COMMIT");
    return j;
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
}

export async function runOne(defs, workerId, log, leaseMs = 10 * 60000) {
  const j = await claim(workerId, leaseMs);
  if (!j) return false;
  const def = defs[j.name], t0 = Date.now();
  const run = (await q("INSERT INTO job_runs(job, status) VALUES ($1, 'running') RETURNING id", [j.name])).rows[0];
  let status = "ok", result = null, error = null;
  try {
    if (!def) throw new Error("No code for job " + j.name);
    result = (await def.run(new Date())) ?? null;
  } catch (e) { status = "error"; error = e.message; log.error({ job: j.name, err: e }, "job failed"); }
  const ms = Date.now() - t0;
  await q("UPDATE job_runs SET finished_at = now(), status = $2, result = $3::jsonb, error = $4 WHERE id = $1", [run.id, status, JSON.stringify(result), error]);
  await q(`UPDATE jobs SET locked_by = NULL, locked_until = NULL, last_run_at = now(), last_status = $2, last_error = $3, last_ms = $4, next_run_at = $5 WHERE name = $1`,
    [j.name, status, error, ms, nextRun(j.cron)]);
  log[status === "ok" ? "info" : "warn"]({ job: j.name, ms, result }, "job " + status);
  return true;
}

/** run a job now, by hand (npm run job -- <name>) */
export async function runNow(defs, name) {
  if (!defs[name]) throw new Error("No such job: " + name + ". Jobs: " + Object.keys(defs).join(", "));
  return defs[name].run(new Date());
}
export const jobStatus = () => many("SELECT name, cron, enabled, next_run_at, last_run_at, last_status, last_error, last_ms FROM jobs ORDER BY name");
