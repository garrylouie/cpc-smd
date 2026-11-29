// CPC-DIN — Equipment Maintenance (EMD) and SCM fuel rules.
// CPC-DIN-EMD-SOP-001 (register, SMR, PM ±10%), -002 (breakdowns, work orders, P1/P2/P3), -003 (release to service),
// -004 (fuel issue, reconciliation ≤0.5%, fuel rate ±15%), -008 (KPIs, EAR, reports), -009 (contractor accreditation);
// CPC-DIN-SCM-SOP-005 (depot dips, receiving); CPC-DIN-ORM-002 time model: CT, MT, AT = CT − MT, ST, OT = AT − ST.
import * as S from "./store.js";
import * as M from "./model.js";
import * as P from "./mpd.js";
import { ms, iso, local, fromLocal, currentShiftKey, shiftWindow } from "./util.js";
import { KV, Col, Table, Sig, DT, psum } from "./reports.js";

const H = 3600e3, DAY = 864e5;
// ------------------------------------------------------------------ reference lists
export const STATES = [["operating", "Operating"], ["standby", "Standby"], ["breakdown", "Breakdown"], ["pm", "PM / scheduled maintenance"]];
export const STATE_LABEL = Object.fromEntries(STATES);
export const DOWN = ["breakdown", "pm"];
/** standby codes are MPD's (ORM-002: no operator, weather, waiting on face, meal break, shift change); "released" is EMD's */
export const STANDBY_CODES = [["released", "Released by EMD, awaiting assignment"], ["no_operator", "No operator"], ["weather", "Weather / rain"],
  ["slope", "Slope instability / geotech stop"], ["road", "Road maintenance"], ["fueling", "Fueling"], ["wait_equip", "Waiting for equipment (loader / truck)"], ["dispatch", "Dispatch delay"],
  ["waiting_face", "Waiting on face"], ["meal", "Meal break"], ["shift_change", "Shift change"], ["no_work", "No assignment"], ["other", "Other"]];
export const PRIORITIES = [["P1", "P1 – Critical: unit down / unsafe"], ["P2", "P2 – Urgent: repair within 72 h"], ["P3", "P3 – Planned: next PM / planned stop"]];
export const WO_KINDS = [["breakdown", "Breakdown"], ["defect", "Defect (job request)"], ["pm", "Preventive maintenance"]];
export const CAUSES = [["engine", "Engine"], ["hydraulic", "Hydraulics / hoses"], ["electrical", "Electrical / auto-electrical"], ["drivetrain", "Transmission / drive train"],
  ["brakes", "Brakes / steering"], ["undercarriage", "Undercarriage / tyres"], ["structure", "Structure / welding"], ["cooling", "Cooling / aircon"],
  ["operator", "Operator damage / abuse"], ["accident", "Accident"], ["other", "Other"]];
export const WO_STATE_LABEL = { open: "Open", in_repair: "In repair", for_release: "For release", released: "Released", cancelled: "Cancelled" };
/** F-011 release to service checklist (SOP-003 §6.2.1) */
export const RELEASE_CHECKS = ["Engine and systems run-up at operating temperature", "No leaks", "Gauges and warning lights", "Brakes", "Steering",
  "Lights, horn and reverse alarm", "Seat belt", "Fire extinguisher / fire suppression", "Function test of the repaired system"];
/** SOP-008 §6.4.1 PA targets by equipment class (2027, confirmed by the OM each year) */
export const CLASSES = [["excavator", "Hydraulic excavators", 0.90], ["truck", "Dump trucks", 0.88], ["dozer", "Bulldozers", 0.85],
  ["grader", "Motor graders and rollers", 0.85], ["fuelwater", "Fuel and water trucks", 0.90], ["light", "Light and service vehicles", 0.92], ["other", "Other equipment", 0.85]];
const TYPE_CLASS = { excavator: "excavator", dump_truck: "truck", adt: "truck", dozer: "dozer", grader: "grader", roller: "grader", water_truck: "fuelwater",
  fuel_truck: "fuelwater", light_vehicle: "light", service_truck: "light" };
export const classOf = (u) => TYPE_CLASS[u?.equip_type] || "other";
export const className = (c) => CLASSES.find((x) => x[0] === c)?.[1] || c;
export const paTarget = (c) => CLASSES.find((x) => x[0] === c)?.[2] ?? 0.85;
export const TANK_KINDS = [["depot_tank", "Depot tank"], ["fuel_truck", "Fuel truck"], ["pump", "Depot pump"]];
export const MOVE_KINDS = [["receipt", "Bulk receipt (F-012)"], ["fill", "Fuel truck fill at depot"], ["issue", "Issue to unit (F-014)"], ["own", "Contractor's own fuel"]];

// ------------------------------------------------------------------ units and status
export const units = () => P.units();
export const unitNo = (id) => S.get("equipment_unit", id)?.unit_no || "?";
export const isContractor = (u) => !!u?.owner_contractor_id;
export const statusLog = (unitId) => S.live("unit_status").filter((e) => e.unit_id === unitId).sort((a, b) => ms(a.at) - ms(b.at));
/** the unit's status at time t (last change at or before t), or null if none recorded */
export function statusAt(unitId, t = Date.now()) {
  let cur = null;
  for (const e of statusLog(unitId)) { if (ms(e.at) <= t) cur = e; else break; }
  return cur;
}
export const workOrders = () => S.live("work_order").sort((a, b) => ms(b.reported_at) - ms(a.reported_at));
export const isOpen = (w) => !["released", "cancelled"].includes(w.wo_state);
/** open breakdown or PM work order that keeps the unit down */
export const downWO = (unitId) => workOrders().find((w) => w.unit_id === unitId && isOpen(w) && w.kind !== "defect") || null;

/** reason the unit may not be dispatched (line-up), or null */
export function unitBlock(unitId, t = Date.now()) {
  const u = S.get("equipment_unit", unitId);
  if (!u) return null;
  const w = downWO(unitId);
  if (w) return `down (${w.kind === "pm" ? "PM" : "breakdown"}, ${w.wo_no}) – not released by EMD`;
  const st = statusAt(unitId, t);
  if (st && DOWN.includes(st.state)) return `down (${STATE_LABEL[st.state]}) – not released by EMD`;
  const pm = pmState(u);
  if (pm.status === "overdue") return `PM overdue (${Math.round(pm.ratio * 100 - 100)}% past interval) – EMD extension needed (SOP-001 §6.4.4)`;
  if (isContractor(u) && u.accredit_until && u.accredit_until < iso(t).slice(0, 10)) return "accreditation sticker expired (EMD-SOP-009)";
  return null;
}

/** hours by ORM-002 time code for [t0, t1); time before the first recorded status is "not recorded" and left out of CT */
export function hours(unitId, t0, t1) {
  const out = { ct: 0, mt: 0, bd: 0, pmh: 0, st: 0, ot: 0, nr: 0 };
  const ev = statusLog(unitId);
  let cur = null, t = t0;
  for (const e of ev) { if (ms(e.at) <= t0) cur = e; }
  const add = (state, a, b) => {
    const d = Math.max(0, b - a) / H;
    if (!state) out.nr += d;
    else if (state === "operating") out.ot += d;
    else if (state === "standby") out.st += d;
    else if (state === "breakdown") { out.bd += d; out.mt += d; }
    else if (state === "pm") { out.pmh += d; out.mt += d; }
  };
  for (const e of ev) {
    const at = ms(e.at);
    if (at <= t0) continue;
    if (at >= t1) break;
    add(cur?.state, t, at); cur = e; t = at;
  }
  add(cur?.state, t, Math.max(t, Math.min(t1, Date.now())));
  out.ct = out.mt + out.st + out.ot;
  return out;
}
/** standby hours (unit-hours) between t0 and t1 by delay code: the operational-delay KPIs of the MPE dashboard */
export function standbyByCode(t0, t1) {
  const out = {};
  for (const u of units()) {
    const ev = statusLog(u.id);
    let cur = null, t = t0;
    for (const e of ev) if (ms(e.at) <= t0) cur = e;
    const add = (s, a, b) => { if (s?.state === "standby") { const c = s.code || "other"; out[c] = (out[c] || 0) + Math.max(0, b - a) / H; } };
    for (const e of ev) { const at = ms(e.at); if (at <= t0) continue; if (at >= t1) break; add(cur, t, at); cur = e; t = at; }
    add(cur, t, Math.max(t, Math.min(t1, Date.now())));
  }
  return out;
}
export const breakdownsIn = (unitId, t0, t1) => workOrders().filter((w) => w.unit_id === unitId && w.kind === "breakdown" && w.wo_state !== "cancelled"
  && ms(w.reported_at) >= t0 && ms(w.reported_at) < t1);
/** PA, UoA, EU, MTBF, MTTR for one unit (ORM-002) */
export function kpiUnit(unitId, t0, t1) {
  const hh = hours(unitId, t0, t1);
  const n = breakdownsIn(unitId, t0, t1).length;
  const at = hh.ct - hh.mt;
  return { ...hh, at, n, pa: hh.ct ? at / hh.ct : null, uoa: at ? hh.ot / at : null, eu: hh.ct ? hh.ot / hh.ct : null,
    mtbf: n ? hh.ot / n : null, mttr: n ? hh.bd / n : null };
}
export function kpiByClass(t0, t1, owner = "all") {
  const by = {};
  for (const u of units().filter((x) => owner === "all" || (owner === "cpc" ? !isContractor(x) : isContractor(x)))) {
    const k = kpiUnit(u.id, t0, t1);
    if (!k.ct) continue;
    const c = classOf(u);
    const g = by[c] || (by[c] = { cls: c, units: 0, ct: 0, mt: 0, st: 0, ot: 0, bd: 0, n: 0 });
    g.units++; for (const f of ["ct", "mt", "st", "ot", "bd", "n"]) g[f] += k[f];
  }
  return CLASSES.map(([c]) => by[c]).filter(Boolean).map((g) => ({ ...g, pa: g.ct ? (g.ct - g.mt) / g.ct : null, uoa: g.ct - g.mt ? g.ot / (g.ct - g.mt) : null,
    eu: g.ct ? g.ot / g.ct : null, mtbf: g.n ? g.ot / g.n : null, mttr: g.n ? g.bd / g.n : null, target: paTarget(g.cls) }));
}

// ------------------------------------------------------------------ service meter readings (F-002) and PM (SOP-001)
const SH = { day: 0, night: 1 };
/** The meter that drives PM: SMR hours for machines, odometer km for dump trucks (meter_type = "km") */
export const mu = (u) => ({ km: "km", days: "d" })[u?.meter_type] || "h";
export const meterName = (u) => ({ km: "Odometer", days: "Calendar" })[u?.meter_type] || "SMR";
/** units with no meter (some service vehicles) run PM by calendar days: the "meter" is the day number since 2026-01-01 */
const EPOCH = Date.parse("2026-01-01T00:00:00Z");
export const dayNo = (t) => Math.floor((t - EPOCH) / DAY);
const num = (x) => Math.round(x).toLocaleString("en-US");
/** a meter value for display: a date for calendar units, a number for the rest (with the unit when `withUnit`) */
export const at = (p, x, withUnit = false) => (x == null ? "–" : p.mu === "d" ? new Date(EPOCH + x * DAY).toISOString().slice(0, 10) : `${num(x)}${withUnit ? ` ${p.mu}` : ""}`);
export const readings = (unitId) => S.live("smr_reading").filter((r) => r.unit_id === unitId)
  .sort((a, b) => (a.prod_date === b.prod_date ? SH[a.shift] - SH[b.shift] : a.prod_date.localeCompare(b.prod_date)));
export const smrNow = (unitId) => { const r = readings(unitId); return r.length ? r[r.length - 1].smr : null; };
export const readingFor = (unitId, date, code) => S.live("smr_reading").find((r) => r.unit_id === unitId && r.prod_date === date && r.shift === code) || null;
/** average SMR hours per day over the last 30 days of readings */
export function avgDailySmr(unitId) {
  const r = readings(unitId);
  if (r.length < 2) return null;
  const last = r[r.length - 1];
  const cut = new Date(Date.parse(`${last.prod_date}T00:00:00Z`) - 30 * DAY).toISOString().slice(0, 10);
  const first = r.find((x) => x.prod_date >= cut) || r[0];
  const days = (Date.parse(`${last.prod_date}T00:00:00Z`) - Date.parse(`${first.prod_date}T00:00:00Z`)) / DAY + (SH[last.shift] - SH[first.shift]) / 2;
  return days > 0 ? (last.smr - first.smr) / days : null;
}
/** SOP-001 §6.3.2: SMR gain between the last two readings vs operating hours logged; > 10 % is investigated */
export function smrCheck(unitId) {
  const r = readings(unitId);
  if (r.length < 2) return null;
  const a = r[r.length - 2], b = r[r.length - 1];
  if (S.get("equipment_unit", unitId)?.meter_type === "km") {          // odometer: no operating-hour comparison
    const gain = b.smr - a.smr;
    return gain < 0 ? { gain, ot: 0, diff: null, bad: true, msg: "Odometer went down – wrong entry or meter replaced" } : { gain, ot: 0, diff: 0, bad: false, msg: `+${gain.toFixed(0)} km` };
  }
  const t0 = ms(shiftWindow(a.prod_date, a.shift)[1]), t1 = ms(shiftWindow(b.prod_date, b.shift)[1]);
  const ot = hours(unitId, t0, t1).ot;
  const gain = b.smr - a.smr;
  if (gain < 0) return { gain, ot, diff: null, bad: true, msg: "SMR went down – faulty meter or wrong entry" };
  if (!ot && !gain) return { gain, ot, diff: 0, bad: false };
  const diff = ot ? (gain - ot) / ot : 1;
  return { gain, ot, diff, bad: Math.abs(diff) > 0.1 && Math.abs(gain - ot) > 0.5, msg: `SMR +${gain.toFixed(1)} h vs ${ot.toFixed(1)} h operating` };
}
const pmWOs = (unitId) => workOrders().filter((w) => w.unit_id === unitId && w.kind === "pm" && w.wo_state === "released" && w.smr != null)
  .sort((a, b) => ms(a.released_at) - ms(b.released_at));
export function lastPm(u) {
  const w = pmWOs(u.id);
  if (w.length) return { smr: w[w.length - 1].smr, at: w[w.length - 1].released_at, level: w[w.length - 1].pm_level };
  if (u.meter_type === "days") return u.last_pm_on ? { smr: dayNo(Date.parse(`${String(u.last_pm_on).slice(0, 10)}T00:00:00Z`)), at: u.last_pm_on, level: null } : null;
  return u.last_pm_smr != null ? { smr: u.last_pm_smr, at: u.last_pm_on, level: null } : null;
}
/** PM service level of the service due at `due` SMR hours: largest of 8×, 4×, 2×, 1× interval that divides it */
export function pmLevel(interval, due) {
  const n = Math.max(1, Math.round(due / interval));
  for (const k of [8, 4, 2, 1]) if (n % k === 0) return interval * k;
  return interval;
}
export const extensions = (unitId) => S.live("pm_extension").filter((x) => x.unit_id === unitId).sort((a, b) => ms(b.created_at) - ms(a.created_at));
/** PM position of a unit: ok · due (within ±10 %) · overdue (past +10 %, not dispatchable) · extended · nodata */
export function pmState(u) {
  const interval = u.pm_interval_h, last = lastPm(u), now = u.meter_type === "days" ? dayNo(Date.now()) : smrNow(u.id);
  if (!interval || !last || now == null) return { mu: mu(u), status: "nodata", interval, last: last?.smr ?? null, now };
  const due = last.smr + interval, used = now - last.smr, ratio = used / interval;
  const ext = extensions(u.id).find((x) => x.approved_at && x.due_smr === due && x.extend_to_smr >= now) || null;
  const pend = extensions(u.id).find((x) => !x.approved_at && x.due_smr === due) || null;
  const status = ratio > 1.1 ? (ext ? "extended" : "overdue") : ratio >= 0.9 ? "due" : "ok";
  const avg = u.meter_type === "days" ? 1 : avgDailySmr(u.id);
  const left = due - now;
  const forecast = avg && avg > 0 ? Date.now() + Math.max(0, left / avg) * DAY : null;
  return { mu: mu(u), status, interval, last: last.smr, lastAt: last.at, now, due, used, ratio, level: pmLevel(interval, due), avg, forecast, ext, pend,
    window: [due - 0.1 * interval, due + 0.1 * interval] };
}
export const PM_LABEL = { ok: "OK", due: "Due now (±10%)", overdue: "Overdue – not dispatchable", extended: "Extended", nodata: "No SMR / interval" };
export const PM_KIND = { ok: "f0 good", due: "fp", overdue: "bad", extended: "fp", nodata: "f0" };

// ------------------------------------------------------------------ writing
export const shiftNow = () => currentShiftKey();
const stamp = (t) => { const l = local(t); const p = (x) => String(x).padStart(2, "0"); return `${String(l.y).slice(2)}${p(l.m + 1)}${p(l.d)}-${p(l.H)}${p(l.M)}`; };
export const newWoNo = (u, t) => `WO-${stamp(t)}-${u?.unit_no || "X"}`;
export async function logStatus(unitId, state, at, { code = null, wo_id = null, note = null } = {}) {
  return M.save("unit_status", { unit_id: unitId, at, state, code, wo_id, note, by_name: M.me()?.full_name || null });
}
/** breakdown or PM: work order + the unit goes down at the reported time (SOP-002 §6.2.2) */
export async function openWorkOrder(f) {
  const u = S.get("equipment_unit", f.unit_id);
  const wo = await M.save("work_order", { ...f, wo_no: f.wo_no || newWoNo(u, ms(f.reported_at)), wo_state: f.kind === "pm" ? "in_repair" : "open",
    repair_started_at: f.kind === "pm" ? f.reported_at : null });
  if (f.kind !== "defect") await logStatus(f.unit_id, f.kind === "pm" ? "pm" : "breakdown", f.reported_at, { wo_id: wo.id, note: f.symptom || null });
  return wo;
}
/** SOP-003 §6.2: release to service ends maintenance time; the unit is available (standby, released) */
export async function releaseWO(w, at, checklist) {
  const r = await M.save("work_order", { released_at: at, released_by: M.ctx.user.id, wo_state: "released", checklist,
    repair_ended_at: w.repair_ended_at || at }, w);
  if (w.kind !== "defect") await logStatus(w.unit_id, "standby", at, { code: "released", wo_id: w.id });
  return r;
}

// ------------------------------------------------------------------ fuel (EMD-SOP-004, SCM-SOP-005)
export const tanks = (kind = null) => S.live("fuel_tank").filter((t) => t.active !== false && (!kind || t.kind === kind))
  .sort((a, b) => (a.name || "").localeCompare(b.name || "", undefined, { numeric: true }));
export const tankLabel = (t) => (t ? `${t.name}${t.depot ? ` · ${t.depot}` : ""}` : "");
export const moves = (t0 = -Infinity, t1 = Infinity) => S.live("fuel_move").filter((m) => ms(m.moved_at) >= t0 && ms(m.moved_at) < t1)
  .sort((a, b) => ms(b.moved_at) - ms(a.moved_at));
const dayBounds = (date) => [Date.parse(`${date}T00:00:00+08:00`), Date.parse(`${date}T00:00:00+08:00`) + DAY];
export const today = () => { const l = local(Date.now()); const p = (x) => String(x).padStart(2, "0"); return `${l.y}-${p(l.m + 1)}-${p(l.d)}`; };
export const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const dipOf = (tankId, date) => S.live("fuel_dip").find((d) => d.tank_id === tankId && d.dip_date === date) || null;
/** F-016 / F-013: opening dip (date) + in − out vs next morning's dip; variance as % of litres moved out (≤ 0.5 %) */
export function recon(tankId, date) {
  const [t0, t1] = dayBounds(date);
  const ms_ = moves(t0, t1);
  const inL = psum(ms_.filter((m) => (m.kind === "receipt" && m.tank_id === tankId) || (m.kind === "fill" && m.to_tank_id === tankId)).map((m) => m.litres)) || 0;
  const outL = psum(ms_.filter((m) => ["issue", "fill"].includes(m.kind) && m.tank_id === tankId).map((m) => m.litres)) || 0;
  const open = dipOf(tankId, date), close = dipOf(tankId, addDays(date, 1));
  const book = open ? open.dip_l + inL - outL : null;
  const variance = book != null && close ? close.dip_l - book : null;
  const base = outL || inL || open?.dip_l || 0;
  const pct = variance != null && base ? Math.abs(variance) / base : null;
  return { open: open?.dip_l ?? null, inL, outL, book, close: close?.dip_l ?? null, variance, pct, bad: pct != null && pct > 0.005,
    issuesNoSmr: ms_.filter((m) => m.kind === "issue" && m.tank_id === tankId && m.smr == null).length };
}
/** book stock now: latest dip + moves since */
export function stockNow(tankId) {
  const ds = S.live("fuel_dip").filter((d) => d.tank_id === tankId).sort((a, b) => b.dip_date.localeCompare(a.dip_date));
  if (!ds.length) return null;
  const t0 = dayBounds(ds[0].dip_date)[0];
  const ms_ = moves(t0);
  const inL = psum(ms_.filter((m) => (m.kind === "receipt" && m.tank_id === tankId) || (m.kind === "fill" && m.to_tank_id === tankId)).map((m) => m.litres)) || 0;
  const outL = psum(ms_.filter((m) => ["issue", "fill"].includes(m.kind) && m.tank_id === tankId).map((m) => m.litres)) || 0;
  return ds[0].dip_l + inL - outL;
}
export const unitLitres = (unitId, t0, t1, kinds = ["issue", "own"]) => psum(moves(t0, t1).filter((m) => m.unit_id === unitId && kinds.includes(m.kind)).map((m) => m.litres)) || 0;
/** fuel rate L/h over operating time; baseline = OEM figure on the register, else the unit's 3-month average */
export function fuelRate(unitId, t0, t1) {
  const l = unitLitres(unitId, t0, t1), ot = hours(unitId, t0, t1).ot;
  return { litres: l, ot, lph: ot ? l / ot : null };
}
export function baseline(u, before = Date.now()) {
  if (u.fuel_baseline_lph) return { lph: u.fuel_baseline_lph, src: "OEM / register" };
  const r = fuelRate(u.id, before - 90 * DAY, before - 7 * DAY);
  return r.lph ? { lph: r.lph, src: "3-month average" } : null;
}
/** SOP-004 §6.8.1: weekly fuel rate vs baseline, > 15 % flagged */
export function fuelFlags(end = Date.now()) {
  const out = [];
  for (const u of units()) {
    const r = fuelRate(u.id, end - 7 * DAY, end), b = baseline(u, end);
    if (r.lph && b?.lph && r.ot >= 8) { const d = (r.lph - b.lph) / b.lph; if (Math.abs(d) > 0.15) out.push({ u, r, b, d }); }
  }
  return out;
}
/** company fuel per WMT: CPC fuel issued to CPC units ÷ WMT hauled by CPC trucks (contractor fuel and tonnage excluded, §6.4.3) */
export function litresPerWmt(d1, d2) {
  const t0 = Date.parse(`${d1}T07:00:00+08:00`), t1 = Date.parse(`${addDays(d2, 1)}T07:00:00+08:00`);
  const cpcIds = new Set(units().filter((u) => !isContractor(u)).map((u) => u.id));
  const litres = psum(moves(t0, t1).filter((m) => m.kind === "issue" && cpcIds.has(m.unit_id)).map((m) => m.litres)) || 0;
  const wmt = psum(P.ticketsBetween(d1, d2).filter((t) => P.counted(t) && cpcIds.has(t.truck_id)).map((t) => t.wmt || 0)) || 0;
  return { litres, wmt, lpw: wmt ? litres / wmt : null };
}

// ------------------------------------------------------------------ reports (SOP-008 §6.5)
const n = (v) => (v == null || Number.isNaN(v) ? null : Math.round(v * 10) / 10);
function sigs() {
  const us = S.all("app_user").filter((u) => u.active);
  const by = (role) => us.find((u) => u.role === role)?.full_name || "";
  return [Sig("Prepared by", by("emd_planner"), "Equipment Maintenance Planner"), Sig("Approved by", by("emd_superintendent"), "Equipment Maintenance Superintendent"),
    Sig("Noted by", by("om"), "Operations Manager")];
}
export const monthBounds = (y, m) => { const d1 = `${y}-${String(m + 1).padStart(2, "0")}-01`; const d2 = m === 11 ? `${y + 1}-01-01` : `${y}-${String(m + 2).padStart(2, "0")}-01`;
  return { d1, d2last: addDays(d2, -1), t0: Date.parse(`${d1}T07:00:00+08:00`), t1: Math.min(Date.parse(`${d2}T07:00:00+08:00`), Date.now()) }; };

/** Equipment Availability Report (F-005): released, down, PM due in 24 h */
export function earReport(t = Date.now()) {
  const rows = units().map((u) => {
    const st = statusAt(u.id, t), w = downWO(u.id), pm = pmState(u);
    const pmSoon = pm.status === "due" || pm.status === "overdue" || (pm.forecast && pm.forecast - t < DAY);
    return [u.unit_no, className(classOf(u)), P.ownerName(u), st ? STATE_LABEL[st.state] : "Not recorded", st ? new DT(ms(st.at)) : "",
      w ? `${w.wo_no} ${w.priority}` : "", w?.remarks || "", pmSoon ? `${PM_LABEL[pm.status]} · PM ${pm.level} h at ${n(pm.due)}` : ""];
  });
  const down = rows.filter((r) => ["Breakdown", "PM / scheduled maintenance"].includes(r[3])).length;
  return { title: "Equipment Availability Report (EMD-F-005)", subtitle: `As of ${new Date(t).toISOString().slice(0, 16).replace("T", " ")} UTC`, landscape: true,
    blocks: [KV(null, [["Units on register", String(units().length), ""], ["Down (breakdown / PM)", String(down), ""], ["Released / available", String(units().length - down), ""]]),
      Table("Units", [Col("Unit", 10), Col("Class", 18), Col("Owner", 10), Col("Status", 14), Col("Since", 13, "dt"), Col("Work order", 20), Col("Expected return / notes", 22), Col("PM", 26)], rows)],
    signatories: sigs(), status: "draft", stem: `EMD_EAR_${iso(t).slice(0, 10)}` };
}

/** Monthly Maintenance KPI Report (F-030) */
export function kpiReport(y, m) {
  const b = monthBounds(y, m);
  const cls = kpiByClass(b.t0, b.t1);
  const us = units().map((u) => ({ u, k: kpiUnit(u.id, b.t0, b.t1) })).filter((x) => x.k.ct);
  const causes = {};
  for (const w of workOrders().filter((x) => x.kind === "breakdown" && ms(x.reported_at) >= b.t0 && ms(x.reported_at) < b.t1)) {
    const c = CAUSES.find((x) => x[0] === w.cause_code)?.[1] || "Not coded";
    const hrs = ((w.released_at ? ms(w.released_at) : b.t1) - ms(w.reported_at)) / H;
    const g = causes[c] || (causes[c] = { n: 0, h: 0 }); g.n++; g.h += hrs;
  }
  const pmc = pmCompliance(b.t0, b.t1);
  return { title: "Monthly Maintenance KPI Report (EMD-F-030)", subtitle: `${b.d1.slice(0, 7)}`, landscape: true, blocks: [
    KV(null, [["Month", b.d1.slice(0, 7), ""], ["PM compliance (within ±10%)", pmc.done ? `${Math.round((100 * pmc.within) / pmc.done)}%` : "–", ""], ["PMs done", String(pmc.done), ""],
      ["Open work orders (backlog)", String(workOrders().filter(isOpen).length), ""]]),
    Table("PA by equipment class vs target", [Col("Class", 26), Col("Units", 7, "n0", "right"), Col("CT h", 9, "n0", "right"), Col("MT h", 9, "n0", "right"),
      Col("OT h", 9, "n0", "right"), Col("PA", 8, "pct", "right"), Col("Target", 8, "pct", "right"), Col("UoA", 8, "pct", "right"), Col("EU", 8, "pct", "right"),
      Col("Breakdowns", 10, "n0", "right"), Col("MTBF h", 9, "n1", "right"), Col("MTTR h", 9, "n1", "right")],
    cls.map((g) => [className(g.cls), g.units, n(g.ct), n(g.mt), n(g.ot), g.pa, g.target, g.uoa, g.eu, g.n, n(g.mtbf), n(g.mttr)])),
    Table("By unit", [Col("Unit", 10), Col("Class", 20), Col("Owner", 10), Col("CT h", 8, "n0", "right"), Col("MT h", 8, "n0", "right"), Col("ST h", 8, "n0", "right"),
      Col("OT h", 8, "n0", "right"), Col("PA", 7, "pct", "right"), Col("UoA", 7, "pct", "right"), Col("EU", 7, "pct", "right"), Col("BD", 5, "n0", "right"),
      Col("MTBF", 7, "n1", "right"), Col("MTTR", 7, "n1", "right"), Col("Fuel L/h", 8, "n1", "right")],
    us.map(({ u, k }) => [u.unit_no, className(classOf(u)), P.ownerName(u), n(k.ct), n(k.mt), n(k.st), n(k.ot), k.pa, k.uoa, k.eu, k.n, n(k.mtbf), n(k.mttr),
      n(fuelRate(u.id, b.t0, b.t1).lph)])),
    Table("Top downtime causes (Pareto)", [Col("Cause", 30), Col("Breakdowns", 12, "n0", "right"), Col("Hours", 10, "n1", "right")],
      Object.entries(causes).sort((a, c) => c[1].h - a[1].h).slice(0, 10).map(([c, g]) => [c, g.n, n(g.h)]))],
  signatories: sigs(), status: "draft", stem: `EMD_KPI_${b.d1.slice(0, 7)}` };
}
/** PMs released in the period and how many were done within ±10 % of the interval */
export function pmCompliance(t0, t1) {
  let done = 0, within = 0;
  for (const u of units()) {
    if (!u.pm_interval_h) continue;
    const ws = pmWOs(u.id);
    ws.forEach((w, i) => {
      if (ms(w.released_at) < t0 || ms(w.released_at) >= t1) return;
      const prev = i ? ws[i - 1].smr : u.last_pm_smr;
      if (prev == null) return;
      done++; if (Math.abs(w.smr - (prev + u.pm_interval_h)) <= 0.1 * u.pm_interval_h) within++;
    });
  }
  return { done, within };
}

/** Monthly Fuel and Lubricant Report (F-018, fuel part) + contractor fuel statement for FIN (SOP-004 §6.4.2) */
export function fuelReport(y, m) {
  const b = monthBounds(y, m);
  const rows = units().map((u) => { const r = fuelRate(u.id, b.t0, b.t1); const own = unitLitres(u.id, b.t0, b.t1, ["own"]); const bl = baseline(u, b.t1);
    return { u, r, own, cpc: r.litres - own, bl }; }).filter((x) => x.r.litres);
  const pw = litresPerWmt(b.d1, b.d2last);
  const byC = {};
  for (const x of rows.filter((x) => isContractor(x.u) && x.cpc > 0)) { const c = P.ownerName(x.u); (byC[c] = byC[c] || []).push(x); }
  const blocks = [
    KV(null, [["Month", b.d1.slice(0, 7), ""], ["CPC fuel to CPC units", n(psum(rows.filter((x) => !isContractor(x.u)).map((x) => x.cpc))), "L"],
      ["CPC fuel to contractor units (charge-back)", n(psum(rows.filter((x) => isContractor(x.u)).map((x) => x.cpc))), "L"],
      ["Contractors' own fuel (logged)", n(psum(rows.map((x) => x.own))), "L"], ["Company tonnage (CPC trucks)", n(pw.wmt), "WMT"],
      ["Company fuel per WMT", pw.lpw != null ? Math.round(pw.lpw * 1000) / 1000 : null, "L/WMT"]]),
    Table("Fuel by unit", [Col("Unit", 10), Col("Class", 20), Col("Owner", 10), Col("CPC fuel L", 11, "n0", "right"), Col("Own fuel L", 10, "n0", "right"),
      Col("OT h", 8, "n0", "right"), Col("L/h", 7, "n1", "right"), Col("Baseline L/h", 10, "n1", "right"), Col("Var %", 7, "pct", "right")],
    rows.map((x) => [x.u.unit_no, className(classOf(x.u)), P.ownerName(x.u), n(x.cpc), n(x.own), n(x.r.ot), n(x.r.lph), n(x.bl?.lph),
      x.r.lph && x.bl?.lph ? (x.r.lph - x.bl.lph) / x.bl.lph : null])),
    ...Object.entries(byC).map(([c, xs]) => Table(`Contractor fuel statement – ${c} (to FIN for charge-back)`, [Col("Unit", 12), Col("Litres", 12, "n0", "right")],
      xs.map((x) => [x.u.unit_no, n(x.cpc)]), ["TOTAL", n(psum(xs.map((x) => x.cpc)))], "Acknowledged by the contractor's representative: ____________________"))];
  return { title: "Monthly Fuel Report (EMD-F-018)", subtitle: b.d1.slice(0, 7), landscape: false, blocks, signatories: sigs(), status: "draft", stem: `EMD_Fuel_${b.d1.slice(0, 7)}` };
}
