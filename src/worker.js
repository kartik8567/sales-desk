// The background process: runs the scheduled jobs (src/jobs/definitions.js). Several replicas may run; the job table's
// row locks make sure each due job runs once. `node src/worker.js --once <job>` runs one job now and exits.
import { config } from "./config.js";
import { logger } from "./logger.js";
import { closeDb, one, waitForDb } from "./db/pool.js";
import { brand } from "./brand.js";
import { initPush } from "./services/webpush.js";
import { JOBS } from "./jobs/definitions.js";
import { registerJobs, runOne, runNow } from "./jobs/scheduler.js";

const c = config();
const log = logger();
brand();
await waitForDb(log);
await initPush(async (k) => (await one("SELECT value FROM settings WHERE key = $1", [k]))?.value);

const i = process.argv.indexOf("--once");
if (i > 0) {
  const name = process.argv[i + 1];
  try { console.log(JSON.stringify(await runNow(JOBS, name), null, 2)); } finally { await closeDb(); }
  process.exit(0);
}

await registerJobs(JOBS);
log.info({ worker: c.WORKER_ID, jobs: Object.keys(JOBS) }, "worker started");

let stopping = false, busy = null;
async function loop() {
  while (!stopping) {
    try {
      busy = runOne(JOBS, c.WORKER_ID, log);
      const ran = await busy;
      busy = null;
      if (ran) continue; // more may be due
    } catch (e) { busy = null; log.error({ err: e }, "worker loop error"); }
    await new Promise((r) => { const t = setTimeout(r, c.WORKER_POLL_MS); stopWait = () => { clearTimeout(t); r(); }; });
  }
}
let stopWait = () => {};
async function shutdown(sig) {
  if (stopping) return;
  stopping = true;
  log.info({ sig }, "worker stopping after the current job");
  stopWait();
  const force = setTimeout(() => process.exit(1), 25000); force.unref();
  if (busy) await busy.catch(() => {});
  await closeDb().catch(() => {});
  process.exit(0);
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
loop();
