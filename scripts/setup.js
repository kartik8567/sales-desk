// One-shot setup, run before the app and worker start (docker compose "setup" service, or `npm run setup`):
//   1. apply migrations   2. create the recordings bucket   3. seed the demo data into an empty database
//   4. development only: generate a VAPID key pair for phone notifications into the settings table, unless
//      VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY are set (never committed, never printed)   5. build the first call list
import { config } from "../src/config.js";
import { migrate } from "../src/db/migrate.js";
import { closeDb, one, waitForDb } from "../src/db/pool.js";
import { storage } from "../src/services/storage.js";
import { generateVapidKeys } from "../src/services/webpush.js";
import { setSetting } from "../src/domain/settings.js";
import { rebuildSnapshot } from "../src/domain/snapshot.js";
import { seedDemo } from "./seed.js";

const c = config(), log = { info: (m) => console.log(typeof m === "string" ? m : JSON.stringify(m)) };
try {
  await waitForDb({ warn: (o, m) => console.log(m, o.err) });
  await migrate(log);
  await storage().ensureBucket();
  if (process.env.SEED_DEMO !== "false") await seedDemo({ log });
  if (!c.VAPID_PUBLIC_KEY && c.NODE_ENV !== "production" && !(await one("SELECT 1 FROM settings WHERE key = 'dev_vapid'"))) {
    await setSetting("dev_vapid", generateVapidKeys());
    console.log("setup: generated a development VAPID key pair (stored in the database, not in the repo)");
  }
  const { snap } = await rebuildSnapshot();
  console.log(`setup: call list ready (${snap.q.length} rows, ${snap.all.length} leads)`);
} catch (e) {
  console.error("setup failed:", e);
  process.exitCode = 1;
} finally {
  await closeDb();
}
