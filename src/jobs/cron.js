// A small 5-field cron parser ("m h dom mon dow"), evaluated in the process time zone (TZ = the team's time zone).
// Supports *, numbers, ranges (1-5), lists (1,3,5) and steps (*/10, 9-17/2). Enough for every schedule this app has.
const FIELDS = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]];

function field(spec, [lo, hi]) {
  const out = new Set();
  for (const part of spec.split(",")) {
    const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part.trim());
    if (!m) throw new Error("Bad cron field: " + spec);
    let a = lo, b = hi;
    if (m[2] !== undefined) { a = +m[2]; b = m[3] !== undefined ? +m[3] : m[4] ? hi : a; }
    const step = m[4] ? +m[4] : 1;
    if (a < lo || b > hi || a > b || step < 1) throw new Error("Cron value out of range: " + spec);
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return out;
}
export function parseCron(expr) {
  const parts = String(expr).trim().split(/\s+/);
  if (parts.length !== 5) throw new Error("A cron needs 5 fields: " + expr);
  const [min, hour, dom, mon, dow] = parts.map((p, i) => field(p, FIELDS[i]));
  return { min, hour, dom, mon, dow, domAny: parts[2] === "*", dowAny: parts[4] === "*" };
}
const matches = (c, d) => c.min.has(d.getMinutes()) && c.hour.has(d.getHours()) && c.mon.has(d.getMonth() + 1) &&
  // classic cron: when both day fields are restricted, either may match
  (c.domAny || c.dowAny ? c.dom.has(d.getDate()) && c.dow.has(d.getDay()) : c.dom.has(d.getDate()) || c.dow.has(d.getDay()));

/** the first minute strictly after `from` that matches */
export function nextRun(expr, from = new Date()) {
  const c = typeof expr === "string" ? parseCron(expr) : expr;
  const d = new Date(from.getTime()); d.setSeconds(0, 0); d.setMinutes(d.getMinutes() + 1);
  for (let i = 0; i < 366 * 24 * 60; i++) {
    if (matches(c, d)) return d;
    d.setMinutes(d.getMinutes() + 1);
  }
  throw new Error("No run time within a year for " + expr);
}
