// Load test with autocannon against a running stack (docker compose up). Logs in once as the demo rep and the
// demo manager, then hammers the read paths the app hits most, and finally the call-saving write path.
//   BASE_URL=http://localhost:8201 DURATION=20 CONNECTIONS=50 node scripts/loadtest.js
import autocannon from "autocannon";

const BASE = process.env.BASE_URL || "http://localhost:8201";
const DURATION = Number(process.env.DURATION || 20), CONNECTIONS = Number(process.env.CONNECTIONS || 50);

async function login(username, password) {
  const r = await fetch(BASE + "/api/session", { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify({ username, password }) });
  if (!r.ok) throw new Error("login failed for " + username + ": " + r.status);
  return r.headers.get("set-cookie").split(";")[0];
}
const run = (opts) => new Promise((resolve, reject) => autocannon({ duration: DURATION, connections: CONNECTIONS, ...opts }, (e, r) => (e ? reject(e) : resolve(r))));
const row = (name, r) => ({ name, "req/s": Math.round(r.requests.average), "p50 ms": r.latency.p50, "p99 ms": r.latency.p99, errors: r.errors + r.non2xx, total: r.requests.total });

const sales = await login(process.env.SALES_USER || "asha", process.env.SALES_PASSWORD || "Desk-demo-2026");
const manager = await login(process.env.MANAGER_USER || "neha", process.env.MANAGER_PASSWORD || "Manager-demo-2026");
const q = await (await fetch(BASE + "/api/queue", { headers: { cookie: sales } })).json();
const ids = q.data.q.filter((x) => x.st !== "fix").slice(0, 40).map((x) => x.id);
const day = new Date(Date.now() + 86400000), follow = day.toISOString().slice(0, 10);

const results = [];
results.push(row("GET /healthz", await run({ url: BASE + "/healthz" })));
results.push(row("GET /api/queue (call list, 240 leads)", await run({ url: BASE + "/api/queue", headers: { cookie: sales } })));
let i = 0;
results.push(row("GET /api/leads/:id (lead brief)", await run({ url: BASE, headers: { cookie: sales }, requests: [{ method: "GET", setupRequest: (r) => ({ ...r, path: "/api/leads/" + ids[i++ % ids.length] }) }] })));
results.push(row("GET /api/reports (manager)", await run({ url: BASE + "/api/reports", headers: { cookie: manager }, connections: Math.min(CONNECTIONS, 10) })));
let k = 0;
results.push(row("POST /api/leads/:id/activities (save a call)", await run({
  url: BASE, connections: Math.min(CONNECTIONS, 20), duration: Math.min(DURATION, 10),
  headers: { cookie: sales, origin: BASE, "content-type": "application/json" },
  requests: [{ method: "POST", setupRequest: (r) => { const id = ids[k++ % ids.length];
    return { ...r, path: `/api/leads/${id}/activities`, headers: { ...r.headers, "idempotency-key": "load-" + Date.now() + "-" + k },
      body: JSON.stringify({ id, outcome: "no_answer", follow }) }; } }],
})));
console.table(results);
