// node mobile/tests/laytime_parity.mjs  — the phone engine must match the desktop engine.
import { readFileSync } from "node:fs";
import { compute, craneFactor } from "../js/laytime.js";
import { ms } from "../js/util.js";

const cases = JSON.parse(readFileSync(new URL("./laytime_cases.json", import.meta.url)));
let bad = 0;
for (const c of cases) {
  const evs = c.events.map((e) => ({ time: ms(e.t), factor: e.f, category: e.c, description: "" }));
  const r = compute(evs, c.allowed, ms(c.start), ms(c.end), c.dem, c.pct);
  const dExp = c.expiry ? Math.abs(r.expiryTime - ms(c.expiry)) : (r.expiryTime == null ? 0 : 1e9);
  const ok = Math.abs(r.usedDays - c.used) < 1e-9 && Math.abs(r.despatchUsd - c.despatch) < 0.005 &&
    Math.abs(r.demurrageUsd - c.demurrage) < 0.005 && r.intervals.length === c.n_intervals && dExp < 1000 &&
    Object.entries(c.hours_by_cat).every(([k, v]) => Math.abs((r.hoursByCategory[k] || 0) - v) < 1e-6);
  if (!ok) { bad++; console.log("MISMATCH", c.name, r.usedDays, c.used, r.despatchUsd, c.despatch, r.demurrageUsd, c.demurrage); }
}
if (craneFactor(4, 1) !== 0.75) { bad++; console.log("crane factor"); }
console.log(`${cases.length - bad}/${cases.length} laytime cases match the desktop engine`);
process.exit(bad ? 1 : 0);
