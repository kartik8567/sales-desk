// Sliding-window rate limits kept in Postgres (rate_events), so every app instance shares the same counters.
import { one, q } from "../db/pool.js";

/** how many events this bucket had in the window */
export async function countRecent(bucket, windowMs) {
  const r = await one("SELECT count(*)::int AS n FROM rate_events WHERE bucket = $1 AND at > now() - make_interval(secs => $2)", [bucket, windowMs / 1000]);
  return r.n;
}
export const record = (bucket) => q("INSERT INTO rate_events(bucket) VALUES ($1)", [bucket]);

/** count this request and say whether it goes over max in the window */
export async function hit(bucket, windowMs, max) {
  const r = await one(`WITH ins AS (INSERT INTO rate_events(bucket) VALUES ($1))
    SELECT count(*)::int AS n FROM rate_events WHERE bucket = $1 AND at > now() - make_interval(secs => $2)`, [bucket, windowMs / 1000]);
  return r.n + 1 > max; // the CTE's own row is not visible to the SELECT
}
