// The web process: config check, database check, then HTTP. SIGTERM/SIGINT: stop taking requests (readyz -> 503),
// let in-flight requests finish (up to 10 s), close the pool, exit. ECS/ALB drain the task in that window.
import { config } from "./config.js";
import { logger } from "./logger.js";
import { createApp, markShuttingDown } from "./app.js";
import { closeDb, one, waitForDb } from "./db/pool.js";
import { brand } from "./brand.js";
import { initPush } from "./services/webpush.js";

const c = config(); // throws (and exits) on a bad environment
const log = logger();
brand(); // a broken config/brand.json stops the start here, not on the first request

await waitForDb(log);
await initPush(async (k) => (await one("SELECT value FROM settings WHERE key = $1", [k]))?.value);

const server = createApp().listen(c.PORT, () => log.info({ port: c.PORT, origin: c.APP_ORIGIN }, "sales desk listening"));
server.keepAliveTimeout = 65000; // longer than the ALB idle timeout (60 s)
server.headersTimeout = 66000;

let stopping = false;
async function shutdown(sig) {
  if (stopping) return;
  stopping = true;
  log.info({ sig }, "shutting down");
  markShuttingDown();
  const force = setTimeout(() => { log.warn("forced exit"); process.exit(1); }, 10000);
  force.unref();
  server.close(async () => {
    await closeDb().catch(() => {});
    log.info("bye");
    process.exit(0);
  });
  server.closeIdleConnections?.();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("unhandledRejection", (e) => log.error({ err: e }, "unhandled rejection"));
