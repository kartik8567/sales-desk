// The brand: one JSON file (config/brand.json) holds every name, link, colour, course and template the app shows.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import { config } from "./config.js";

const course = z.object({
  key: z.string().regex(/^[A-Z0-9_]+$/), tab: z.string().min(1), name: z.string().min(1), short: z.string().min(1),
  priority: z.number().default(2), score: z.number().default(0), scoreLabel: z.string().default(""), match: z.string().default(""),
  webinarTabs: z.array(z.string()).default([]), weeks: z.number().optional(), exams: z.string().default(""), projects: z.string().default(""),
  placement: z.boolean().default(false), coding: z.enum(["none", "some"]).default("some"), startsFrom: z.string().default(""),
  fee: z.record(z.string(), z.string()).default({}), batch: z.string().default(""), classes: z.string().default("weekend"),
  syllabus: z.string().default(""), capstone: z.string().default(""), page: z.string().default(""),
});
const schema = z.object({
  name: z.string(), shortName: z.string(), appName: z.string(), tagline: z.string(), website: z.string(), supportEmail: z.string(),
  alertsFrom: z.string(), address: z.string(), timezone: z.string(), tzLabel: z.string(), locale: z.string(), country: z.string(),
  phonePrefix: z.string(), phonePlaceholder: z.string(), cityPlaceholder: z.string(), currencySymbol: z.string(),
  colors: z.object(Object.fromEntries(["brand", "brandDark", "tint", "tintSoft", "theme", "background"].map((k) => [k, z.string().regex(/^#[0-9a-fA-F]{3,8}$/, "colours are #hex")]))),
  logo: z.string(), mark: z.string(),
  shift: z.object({ start: z.tuple([z.number(), z.number()]), end: z.tuple([z.number(), z.number()]), days: z.array(z.number()), label: z.string() }),
  links: z.record(z.string(), z.string()), facts: z.record(z.string(), z.union([z.string(), z.number()])),
  stages: z.array(z.string()).min(2), lostReasons: z.array(z.string()), grades: z.array(z.string()), addTab: z.string(), beginnerCourse: z.string(),
  courses: z.array(course).min(1), webinars: z.array(z.any()).default([]), offer: z.any().optional(),
  templates: z.array(z.object({ key: z.string(), name: z.string(), when: z.string(), text: z.string() })),
});

let cached;
export function loadBrand(file = config().BRAND_FILE) {
  const raw = JSON.parse(readFileSync(resolve(file), "utf8"));
  const b = schema.parse(raw);
  // derived lookups used all over the backend
  b.courseByTab = {};
  b.tabPriority = {};
  for (const c of b.courses) {
    b.courseByTab[c.tab] = c;
    b.tabPriority[c.tab] = c.priority;
    for (const w of c.webinarTabs) { b.courseByTab[w] = c; b.tabPriority[w] = Math.max(1, c.priority - 2); }
  }
  b.tabs = Object.keys(b.courseByTab);
  b.courseNames = Object.fromEntries(Object.entries(b.courseByTab).map(([t, c]) => [t, c.name]));
  b.addCourses = b.courses.map((c) => c.tab);
  if (b.timezone !== config().TZ) throw new Error(`config/brand.json timezone (${b.timezone}) and TZ (${config().TZ}) must be the same`);
  b.fingerprint = createHash("sha256").update(JSON.stringify(raw)).digest("hex").slice(0, 8);
  return b;
}
export function brand() {
  if (!cached) cached = loadBrand();
  return cached;
}
/** what the browser gets: the JSON minus nothing secret (the file holds no secrets) */
export function publicBrand() {
  const { courseByTab: _a, tabPriority: _b, ...rest } = brand();
  return rest;
}
