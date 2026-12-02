// CPC-DIN — Vessel performance (M4). A read-only view over what SMD already records: nominations, SOF events, draft
// surveys and LCT trips. Nothing new is keyed. One row per shipment, so a season can be compared vessel by vessel.
import * as S from "./store.js";
import * as M from "./model.js";
import * as L from "./laytime.js";

const H = 36e5, DAY = 864e5;
const ms = (x) => (x ? Date.parse(x) : null);
/** stoppages are everything that is not productive loading */
const WORKING = ["loading", "can_test_concurrent", "barge_shifting"];

/** every metric for one shipment, from arrival to sailing */
export function perf(nom) {
  const ev = M.eventsFor(nom.id), reps = M.reportsFor(nom.id);
  const at = (c) => M.milestoneTime(ev, c);
  const arrival = at("arrival_pilot_station") ?? (ev.length ? ms(ev[0].event_time) : null);
  const commenced = at("commenced_loading"), completed = at("completed_loading"), sailed = at("sailed");
  const plan = nom.stowage_plan_wmt || null, bl = nom.bl_qty_wmt || null;
  const loaded = bl || reps.reduce((s, r) => s + (r.loaded_today_wmt || 0), 0) || null;
  const end = completed ?? Date.now();
  const res = M.laytimeFor(nom, completed ?? null);
  const [, cats] = L.usedBetween(res, res.laytimeStart ?? arrival ?? end, end);
  const stops = Object.entries(cats).filter(([k]) => !WORKING.includes(k)).sort((a, b) => b[1] - a[1]);
  const loadingDays = commenced && completed ? (completed - commenced) / DAY : null;
  const portDays = arrival && (sailed ?? completed) ? ((sailed ?? completed) - arrival) / DAY : null;
  const rate = loaded && res.usedDays > 0 ? loaded / res.usedDays : null;          // on laytime used, the charter's basis
  const cp = nom.cp_load_rate_wmt_day || null;
  const over = res.allowedDays != null ? res.usedDays - res.allowedDays : null;     // + on demurrage, − on despatch
  const money = over == null || !nom.dem_rate_usd_day ? null
    : over > 0 ? -over * nom.dem_rate_usd_day : -over * nom.dem_rate_usd_day * (nom.despatch_pct ?? 0.5);
  const trips = S.live("lct_trip").filter((t) => t.nomination_id === nom.id);
  const best = reps.reduce((m, r) => ((r.loaded_today_wmt || 0) > (m?.loaded_today_wmt || 0) ? r : m), null);
  return {
    nom, vessel: M.vesselOf(nom)?.name || "—", shipment: nom.shipment_no, voyage: nom.voyage_no, buyer: nom.buyer,
    season: nom.season, state: nom.state, arrival, commenced, completed, sailed,
    plan, bl, loaded, fill: plan && loaded ? loaded / plan : null,
    allowed: res.allowedDays, used: res.usedDays, over, money, onDem: res.expiryTime != null,
    rate, cp, rateVsCp: rate && cp ? rate / cp : null,
    loadingDays, portDays, waitDays: arrival && commenced ? (commenced - arrival) / DAY : null,
    stops, stopHours: stops.reduce((s, [, v]) => s + v, 0),
    reports: reps.length, bestDay: best?.loaded_today_wmt || null, bestDayOn: best?.survey_as_of || null,
    trips: trips.length, tripAvg: trips.length && loaded ? loaded / trips.length : null,
  };
}
/** one row per shipment of a season, newest first */
export const season = (y) => M.nominations().filter((n) => !y || String(n.season) === String(y)).map(perf)
  .sort((a, b) => (b.completed || b.arrival || 0) - (a.completed || a.arrival || 0));
/** only the ones that finished loading: the fleet comparison is about completed shipments */
export const done = (rows) => rows.filter((r) => r.completed);

/** season totals and the averages worth comparing a single vessel against */
export function fleet(rows) {
  const d = done(rows);
  const sum = (f) => d.reduce((s, r) => s + (f(r) || 0), 0);
  const avg = (f) => { const xs = d.map(f).filter((x) => x != null); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; };
  return { n: d.length, wmt: sum((r) => r.loaded), rate: avg((r) => r.rate), used: sum((r) => r.used), allowed: sum((r) => r.allowed),
    money: sum((r) => r.money), onDem: d.filter((r) => r.over > 0).length, stopHours: sum((r) => r.stopHours),
    portDays: avg((r) => r.portDays), waitDays: avg((r) => r.waitDays), fill: avg((r) => r.fill) };
}
/** stoppage hours by cause across a season, biggest first */
export function causes(rows) {
  const m = {};
  for (const r of done(rows)) for (const [k, v] of r.stops) m[k] = (m[k] || 0) + v;
  return Object.entries(m).sort((a, b) => b[1] - a[1]);
}
export const title = (k) => String(k).replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

// ---------------------------------------------------------------- comparing the vessels
// The KPIs are in different units (days, hours, WMT, WMT/day, USD), so they are never drawn on one shared axis:
// each gets its own little chart with the vessels in the same order, and the table scores each vessel per KPI.
// dir high: more is better. dir low: less is better.
export const METRICS = [
  { k: "rate", name: "Loading rate", unit: "WMT/day", dir: "high", get: (r) => r.rate },
  { k: "rateVsCp", name: "Rate against CP", unit: "%", dir: "high", pct: true, get: (r) => r.rateVsCp },
  { k: "saved", name: "Laytime saved", unit: "days", dir: "high", get: (r) => (r.over == null ? null : -r.over) },
  { k: "loadingDays", name: "Loading duration", unit: "days", dir: "low", get: (r) => r.loadingDays },
  { k: "portDays", name: "Port stay", unit: "days", dir: "low", get: (r) => r.portDays },
  { k: "waitDays", name: "Waiting before loading", unit: "days", dir: "low", get: (r) => r.waitDays },
  { k: "stopHours", name: "Stoppages", unit: "h", dir: "low", get: (r) => r.stopHours },
  { k: "trips", name: "LCT / barge trips used", unit: "trips", dir: "low", get: (r) => r.trips || null },
  { k: "tripAvg", name: "Average a trip", unit: "WMT", dir: "high", get: (r) => r.tripAvg },
  { k: "fill", name: "Cargo against plan", unit: "%", dir: "high", pct: true, get: (r) => r.fill },
  { k: "loaded", name: "Cargo loaded", unit: "WMT", dir: "high", get: (r) => r.loaded },
  { k: "money", name: "Despatch earned / demurrage owed", unit: "USD", dir: "high", get: (r) => r.money },
];
export const metric = (k) => METRICS.find((m) => m.k === k) || null;
/** the months of a season that have a completed shipment, oldest first */
export const monthsOf = (rows) => [...new Set(done(rows).map((r) => new Date(r.completed).toISOString().slice(0, 7)))].sort();
/** the shipments to compare: completed ones, in a month or across the whole season, best loading rate first */
export function compare(rows, month = null) {
  return done(rows).filter((r) => !month || new Date(r.completed).toISOString().slice(0, 7) === month)
    .sort((a, b) => (b.rate || 0) - (a.rate || 0) || String(a.vessel).localeCompare(String(b.vessel)));
}
/** per metric: each shipment's value, and a 0..1 score where 1 is the best of this set (null when nothing to compare) */
export function scores(cmp) {
  const out = {};
  for (const m of METRICS) {
    const vals = cmp.map((r) => m.get(r));
    const nums = vals.filter((v) => v != null && Number.isFinite(v));
    const lo = Math.min(...nums), hi = Math.max(...nums), span = hi - lo;
    out[m.k] = cmp.map((r, i) => {
      const v = vals[i];
      if (v == null || !Number.isFinite(v) || nums.length < 2) return { v, score: null };
      const up = span ? (v - lo) / span : 0.5;                        // 1 = highest value
      return { v, score: m.dir === "high" ? up : 1 - up };
    });
  }
  return out;
}
/** who leads and who trails on each metric, for the one-line summary */
export function leaders(cmp) {
  const sc = scores(cmp);
  return METRICS.map((m) => {
    const xs = sc[m.k].map((x, i) => ({ ...x, r: cmp[i] })).filter((x) => x.score != null);
    if (!xs.length) return null;
    const best = xs.reduce((a, b) => (b.score > a.score ? b : a));
    const worst = xs.reduce((a, b) => (b.score < a.score ? b : a));
    return { m, best, worst };
  }).filter(Boolean);
}
