// CPC-DIN — production incentive, computed from what MPD already records. Nothing new is keyed for it.
//   Drivers  : one payment per counted trip, at the long-haul rate when the route is 5 km or more, else the short-haul rate.
//              The distance comes from the enrolled haul route (source → destination); a route that is not enrolled is listed as unrated.
//   Operators: paid on operating hours. HRA keys those on the timekeeping screen (Operator hours); for a shift with none keyed
//              the older source still applies - the shift line-up plus EMD unit status.
// Rates live in Master data → Incentive rates (module H8), which only the HRA Head, OM and RMM can open.
import * as S from "./store.js";
import * as P from "./mpd.js";
import * as E from "./emd.js";
import * as HR from "./hra.js";

export const LONG_KM = 5;                                   // 5 km and over is a long haul
const norm = (x) => String(x || "").trim().toLowerCase();

export const routes = () => S.live("haul_route").filter((r) => r.active !== false);
/** the enrolled distance of a ticket's route, or null when the route is not enrolled */
export function routeKm(t) {
  const sid = t.source_kind === "pile" ? t.source_pile_id : t.block_id;
  const did = t.dest_kind === "pile" ? t.dest_pile_id : t.dest_dump_id;
  const r = routes().find((x) => x.source_id === sid && x.dest_id === did);
  return r ? r.distance_km : null;
}
export const haulClass = (km) => (km == null ? null : km >= LONG_KM ? "long" : "short");

/** the rate in force on a date: the newest one effective on or before it */
export function rateOf(kind, { haul_class = null, equip_type = null, activity = null } = {}, on = HR.today()) {
  const xs = S.live("incentive_rate").filter((r) => r.active !== false && r.kind === kind && (!r.effective_from || r.effective_from <= on))
    .sort((a, b) => String(b.effective_from || "").localeCompare(String(a.effective_from || "")));
  if (kind === "driver_trip") return xs.find((r) => r.haul_class === haul_class) || null;
  return xs.find((r) => r.equip_type === equip_type && norm(r.activity) === norm(activity))      // the exact activity first
      || xs.find((r) => r.equip_type === equip_type && !r.activity) || null;                      // then the catch-all for that equipment
}

/** driver incentive for a period: trips by haul class, per driver */
export function driverRows(d1, d2) {
  const by = new Map();
  for (const t of P.ticketsBetween(d1, d2).filter(P.counted)) {
    const name = String(t.driver || "").trim();
    if (!name) continue;
    const cls = haulClass(routeKm(t));
    if (!by.has(name)) by.set(name, { name, long: 0, short: 0, unrated: 0, amount: 0 });
    const row = by.get(name);
    if (!cls) { row.unrated++; continue; }
    row[cls]++;
    const r = rateOf("driver_trip", { haul_class: cls }, t.prod_date);
    row.amount += r ? r.rate_php : 0;
    if (!r) row.unrated++;
  }
  return [...by.values()].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
}

/** operating hours HRA keyed on the timekeeping screen, as incentive rows */
function keyedRows(d1, d2, by) {
  const keyed = new Set();
  for (const o of S.live("hr_op_hours").filter((o) => o.work_date >= d1 && o.work_date <= d2)) {
    const p = S.get("hr_person", o.person_id);
    const name = String(p?.full_name || "").trim();
    const hrs = Number(o.hours) || 0;
    if (!name || !(hrs > 0)) continue;
    keyed.add(`${o.work_date}|${o.shift || ""}`);                               // that shift is accounted for: skip its line-up
    const type = o.equip_type || S.get("equipment_unit", o.unit_id)?.equip_type || "";
    const task = P.TASKS.find((x) => x[0] === o.activity)?.[1] || o.activity || "";
    const key = `${name}|${type}|${o.activity || ""}`;
    if (!by.has(key)) by.set(key, { name, equip_type: type, task, hours: 0, amount: 0, rated: true });
    const row = by.get(key);
    row.hours += hrs;
    const r = rateOf("operator_hour", { equip_type: type, activity: o.activity }, o.work_date);
    if (r) row.amount += hrs * r.rate_php; else row.rated = false;
  }
  return keyed;
}

/** operator incentive for a period: operating hours by equipment type and task, per operator.
 *  Hours keyed by HRA win for a shift; any shift they have not keyed still falls back to the line-up and EMD unit status. */
export function operatorRows(d1, d2) {
  const by = new Map();
  const keyed = keyedRows(d1, d2, by);
  for (const l of S.live("shift_lineup").filter((l) => l.prod_date >= d1 && l.prod_date <= d2 && !keyed.has(`${l.prod_date}|${l.shift || ""}`))) {
    const [t0, t1] = HR.span(l.prod_date, l.shift);
    for (const u of P.J(l.units, [])) {
      const name = String(u.operator || "").trim();
      if (!name || !u.unit_id) continue;
      const unit = S.get("equipment_unit", u.unit_id);
      const hrs = E.hours(u.unit_id, t0, t1).ot;                                  // operating hours inside that shift
      if (!(hrs > 0)) continue;
      const task = P.TASKS.find((x) => x[0] === u.task)?.[1] || u.task || "";
      const key = `${name}|${unit?.equip_type || ""}|${u.task || ""}`;
      if (!by.has(key)) by.set(key, { name, equip_type: unit?.equip_type || "", task, hours: 0, amount: 0, rated: true });
      const row = by.get(key);
      row.hours += hrs;
      const r = rateOf("operator_hour", { equip_type: unit?.equip_type, activity: u.task }, l.prod_date);
      if (r) row.amount += hrs * r.rate_php; else row.rated = false;
    }
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name) || b.hours - a.hours);
}

/** everything a person earns in a period, matched to the manpower list by name */
export function perPerson(d1, d2) {
  const out = new Map();
  const add = (name, k, v) => { const key = norm(name); if (!out.has(key)) out.set(key, { name, trips: 0, hours: 0, amount: 0 }); const r = out.get(key); r[k] += v; return r; };
  for (const d of driverRows(d1, d2)) { const r = add(d.name, "trips", d.long + d.short); r.amount += d.amount; }
  for (const o of operatorRows(d1, d2)) { const r = add(o.name, "hours", o.hours); r.amount += o.amount; }
  for (const r of out.values()) {
    const p = HR.people({ all: true }).find((x) => norm(x.full_name) === norm(r.name));
    r.person = p || null;
    r.emp_no = p?.emp_no || null;
  }
  return [...out.values()].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
}
export const totalFor = (d1, d2) => perPerson(d1, d2).reduce((s, r) => s + r.amount, 0);
