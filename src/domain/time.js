// Working time and date helpers. The process runs in the brand's time zone (TZ), so local Date methods
// mean the team's local time, exactly as the Apps Script project (script time zone) did.
import { brand } from "../brand.js";

const shift = () => brand().shift;
export const MON3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const DAY3 = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function inWork(d) {
  const w = shift();
  if (!w.days.includes(d.getDay())) return false;
  const s = new Date(d); s.setHours(w.start[0], w.start[1], 0, 0);
  const e = new Date(d); e.setHours(w.end[0], w.end[1], 0, 0);
  return d >= s && d < e;
}
/** the first working moment at or after d */
export function workStart(d) {
  const w = shift();
  d = new Date(d.getTime());
  for (let i = 0; i < 10; i++) {
    const s = new Date(d); s.setHours(w.start[0], w.start[1], 0, 0);
    const e = new Date(d); e.setHours(w.end[0], w.end[1], 0, 0);
    if (w.days.includes(d.getDay())) { if (d < s) return s; if (d < e) return d; }
    d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0);
  }
  return d;
}
/** d + mins of working time (the clock stops at night and on days off) */
export function workAdd(d, mins) {
  const w = shift();
  d = workStart(d);
  for (let i = 0; i < 30 && mins > 0; i++) {
    const e = new Date(d); e.setHours(w.end[0], w.end[1], 0, 0);
    const left = (e - d) / 60000;
    if (mins <= left) return new Date(d.getTime() + mins * 60000);
    mins -= left; d = workStart(new Date(e.getTime() + 60000));
  }
  return d;
}
export const day0 = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes());
const p2 = (n) => String(n).padStart(2, "0");
/** yyyy-MM-dd in local time */
export const dayKey = (d) => d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate());
/** "h:mm am" */
export const hm = (d) => (d.getHours() % 12 || 12) + ":" + p2(d.getMinutes()) + " " + (d.getHours() < 12 ? "am" : "pm");
export const hmUp = (d) => hm(d).replace("am", "AM").replace("pm", "PM");
/** "dd MMM" */
export const ddMMM = (d) => p2(d.getDate()) + " " + MON3[d.getMonth()];
/** "EEE d MMM, h:mm a" (scFmt_) */
export const fmt = (d) => (d ? DAY3[d.getDay()] + " " + d.getDate() + " " + MON3[d.getMonth()] + ", " + hmUp(d) : "");
/** "EEE d" */
export const dayLabel = (d) => DAY3[d.getDay()] + " " + d.getDate();
/** "EEE d MMM yyyy" */
export const prettyDay = (d) => DAY3[d.getDay()] + " " + d.getDate() + " " + MON3[d.getMonth()] + " " + d.getFullYear();
/** "dd MMM yy, h:mm am" */
export const stampTime = (d) => p2(d.getDate()) + " " + MON3[d.getMonth()] + " " + String(d.getFullYear()).slice(2) + ", " + hm(d);
/** a "YYYY-MM-DD" date column -> local noon Date (the sheet stored dates at noon) */
export const fromYmd = (s) => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(String(s || "")); return m ? new Date(+m[1], +m[2] - 1, +m[3], 12, 0, 0) : null; };
export const toYmd = (d) => (d ? dayKey(d) : null);
