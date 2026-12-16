// The worker: job claiming with SKIP LOCKED and leases, run history, and the scheduled jobs themselves
// (call list + attendees + SLA alerts, recordings matcher, call-outcome mails, daily report) against the demo seed.
import { freshDb, closeAll } from "./helpers.js";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { one, many, q } from "../src/db/pool.js";
import { registerJobs, claim, runOne } from "../src/jobs/scheduler.js";
import { JOBS } from "../src/jobs/definitions.js";
import { sentMail } from "../src/services/mail.js";

process.env.REPORT_TO = "manager@brightpath.example";
process.env.ALERT_TO = "manager@brightpath.example";
const quiet = { info() {}, warn() {}, error() {} };

before(() => freshDb());
after(closeAll);

test("two workers never claim the same job (FOR UPDATE SKIP LOCKED + lease)", async () => {
  await registerJobs({ a: { cron: "* * * * *" }, b: { cron: "* * * * *" } });
  await q("UPDATE jobs SET next_run_at = now() - interval '1 minute' WHERE name IN ('a', 'b')");
  await q("UPDATE jobs SET enabled = false WHERE name NOT IN ('a', 'b')");
  const got = await Promise.all([claim("w1", 60000), claim("w2", 60000), claim("w3", 60000)]);
  const names = got.filter(Boolean).map((j) => j.name).sort();
  assert.deepEqual(names, ["a", "b"]);
  // a held lease keeps the job away from others; an expired lease frees it
  assert.equal(await claim("w4", 60000), null);
  await q("UPDATE jobs SET locked_until = now() - interval '1 second' WHERE name = 'a'");
  assert.equal((await claim("w4", 60000)).name, "a");
  await q("DELETE FROM jobs WHERE name IN ('a', 'b')");
  await q("UPDATE jobs SET enabled = true");
});

test("runOne records the run and schedules the next one; a failing job is recorded too", async () => {
  const defs = { good: { cron: "*/5 * * * *", run: async () => ({ fine: 1 }) }, bad: { cron: "*/5 * * * *", run: async () => { throw new Error("boom"); } } };
  await registerJobs(defs);
  await q("UPDATE jobs SET enabled = (name IN ('good', 'bad')), next_run_at = now() - interval '1 minute'");
  assert.equal(await runOne(defs, "w1", quiet), true);
  assert.equal(await runOne(defs, "w1", quiet), true);
  assert.equal(await runOne(defs, "w1", quiet), false);
  const jobs = await many("SELECT name, last_status, last_error, next_run_at > now() AS later, locked_by FROM jobs WHERE name IN ('good', 'bad') ORDER BY name");
  assert.deepEqual(jobs, [
    { name: "bad", last_status: "error", last_error: "boom", later: true, locked_by: null },
    { name: "good", last_status: "ok", last_error: null, later: true, locked_by: null },
  ]);
  const runs = await many("SELECT job, status, result FROM job_runs WHERE job IN ('good', 'bad') ORDER BY job");
  assert.equal(runs.length, 2);
  assert.deepEqual(runs[1].result, { fine: 1 });
  await q("DELETE FROM jobs WHERE name IN ('good', 'bad')");
  await q("UPDATE jobs SET enabled = true");
});

test("snapshot job: rebuilds the call list and adds webinar attendees who are not leads yet, once", async () => {
  const before = await one("SELECT count(*)::int AS n FROM leads");
  const r = await JOBS.snapshot.run(new Date());
  assert.ok(r.rows > 50);
  assert.ok(r.added >= 1, "attendees not in the CRM become leads");
  const after = await one("SELECT count(*)::int AS n FROM leads");
  assert.equal(after.n, before.n + r.added);
  const again = await JOBS.snapshot.run(new Date());
  assert.equal(again.added, 0);
});

test("recordings job: files in the inbox are matched to leads by the phone number in the file name", async () => {
  const r = await JOBS.recordings.run(new Date());
  assert.equal(r.files, 2);
  assert.equal(r.matched, 2, JSON.stringify(r));
  const rows = await many("SELECT lead_id, how FROM recordings WHERE source = 'inbox' AND status = 'matched'");
  assert.ok(rows.length >= 2 && rows.every((x) => /^L\d+$/.test(x.lead_id)));
  const again = await JOBS.recordings.run(new Date());
  assert.equal(again.files, 0);
});

test("call-mails job: approved mails go out through the mailer, and a second run sends nothing new", async () => {
  await q("UPDATE call_mails SET status = 'queued', send_after = now() - interval '1 minute' WHERE status = 'awaiting_ok' AND email <> ''");
  const n0 = sentMail.length;
  const r = await JOBS["call-mails"].run(new Date());
  assert.ok(r.sent >= 1, JSON.stringify(r));
  assert.equal(sentMail.length - n0, r.sent);
  const r2 = await JOBS["call-mails"].run(new Date());
  assert.equal(r2.sent, 0);
});

test("daily report: built from yesterday's work, stored once per day and mailed to the manager", async () => {
  const n0 = sentMail.length;
  const r = await JOBS["daily-report"].run(new Date());
  assert.ok(r.id && r.mailed, JSON.stringify(r));
  assert.equal(sentMail.length, n0 + 1);
  assert.match(sentMail.at(-1).html, /<table|<p/);
  const again = await JOBS["daily-report"].run(new Date());
  assert.equal(again.already, true);
  assert.equal(sentMail.length, n0 + 1);
});

test("cleanup job removes expired sessions and stale rate-limit rows", async () => {
  await q("INSERT INTO rate_events(bucket, at) VALUES ('x', now() - interval '2 days')");
  const r = await JOBS.cleanup.run(new Date());
  assert.ok(r.rate >= 1);
});
