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
