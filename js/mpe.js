// CPC-DIN — Mine Planning and Engineering (MPE): Actual vs Plan dashboard. Plan = monthly targets (Annual Business Plan, F-015)
// entered once per year in Plan & targets (Q1). Actuals come from each department's records in the app; KPIs the app cannot measure
// yet (block-model reconciliation, cost, CAPEX, safety, community…) take a typed monthly actual.
// KPI groups follow the MPE list: 1 Production · 2 Planning compliance · 3 Geological reconciliation · 4 Equipment performance ·
// 5 Operational delays · 6 Weather · 7 Stockpile & inventory · 8 Other departments (F-015).
import * as S from "./store.js";
import * as M from "./model.js";
import * as P from "./mpd.js";
import * as E from "./emd.js";
import * as EN from "./env.js";
import { h, toast, card, chip, select, bars } from "./ui.js";
import { n0, n2, local, monthName } from "./util.js";
import { KV, Col, Table, Sig, psum } from "./reports.js";
import { importBar } from "./imports.js";
import { openReport } from "./views2.js";

const pad = (n) => String(n).padStart(2, "0");
const addDays = (...a) => EN.addDays(...a), dates = (...a) => EN.dates(...a), today = () => EN.today(), monthEnd = (m) => EN.monthEnd(m);   // lazy: env.js and imports.js import each other
const CLS_GROUP = () => Object.fromEntries(P.ORE_CLASSES.map(([c, g]) => [c, g]));
const T0 = (d) => Date.parse(`${d}T00:00:00+08:00`);
const pitTix = (d1, d2) => P.ticketsBetween(d1, d2).filter((t) => P.counted(t) && t.source_kind !== "pile");
const isOre = (t) => ["ore", "lowgrade"].includes(t.material);
const wmtOf = (xs) => psum(xs.map((t) => t.wmt || 0));
const pitOre = (d1, d2) => pitTix(d1, d2).filter(isOre);
// A month keyed in from the old reports (Production → Monthly production) is the figure of record for that month:
// the import answers first, and the tickets are consulted only for months it does not cover.
const CLS_COL = { Limonite: "limonite_wmt", Transition: "transition_wmt", Saprolite: "saprolite_wmt" };
const pitBy = (g) => (d1, d2) => {
  const imp = P.importedTotal(d1, d2, (r) => r[CLS_COL[g]]);
  return imp == null ? wmtOf(pitOre(d1, d2).filter((t) => CLS_GROUP()[t.ore_class] === g)) : imp;
};
const ore = (a, b) => P.importedTotal(a, b, P.oreOf) ?? wmtOf(pitOre(a, b));
const waste = (a, b) => P.importedTotal(a, b, P.wasteOf) ?? wmtOf(pitTix(a, b).filter((t) => !isOre(t)));
function shipped(d1, d2) {
  const out = [];
  for (const n of S.live("nomination").filter((x) => ["completed", "sailed"].includes(x.state))) {
    const last = S.live("draft_survey_report").filter((r) => r.nomination_id === n.id).map((r) => String(r.survey_as_of || "").slice(0, 10)).sort().pop();
    if (last && last >= d1 && last <= d2) out.push(n);
  }
  return out;
}
const win = (d1, d2) => [T0(d1), Math.min(Date.now(), T0(addDays(d2, 1)))];
/** fleet time-based KPIs over a window: PA (= mechanical availability), UoA, EU summed over all classes */
function fleet(d1, d2) {
  const [t0, t1] = win(d1, d2);
  const gs = E.kpiByClass(t0, t1);
  const ct = psum(gs.map((g) => g.ct)), mt = psum(gs.map((g) => g.mt)), ot = psum(gs.map((g) => g.ot));
  return { pa: ct ? (ct - mt) / ct : null, uoa: ct - mt ? ot / (ct - mt) : null, eu: ct ? ot / ct : null };
}
const paOf = (cls) => (d1, d2) => {
  const [t0, t1] = win(d1, d2);
  const gs = E.kpiByClass(t0, t1).filter((g) => cls.includes(g.cls));
  const ct = psum(gs.map((g) => g.ct)), mt = psum(gs.map((g) => g.mt));
  return ct ? (ct - mt) / ct : null;
};
function truckProd(d1, d2) {
  const [t0, t1] = win(d1, d2);
  const trucks = E.units().filter((u) => P.TRUCKS.includes(u.equip_type));
  const ot = psum(trucks.map((u) => E.hours(u.id, t0, t1).ot));
  const ts = P.ticketsBetween(d1, d2).filter(P.counted);
  return ot ? wmtOf(ts) / ot : null;
}
function tripsPerTruck(d1, d2) {
  const ts = P.ticketsBetween(d1, d2).filter(P.counted);
  const trucks = new Set(ts.map((t) => t.truck_id)), days = new Set(ts.map((t) => t.prod_date));
  return trucks.size && days.size ? ts.length / trucks.size / days.size : null;
}
const delay = (...codes) => (d1, d2) => { const [t0, t1] = win(d1, d2); const o = E.standbyByCode(t0, t1); return psum(codes.map((c) => o[c] || 0)); };
const NOT_DELAY = ["meal", "shift_change", "released"];
const lost = (d1, d2) => { const [t0, t1] = win(d1, d2); const o = E.standbyByCode(t0, t1); return psum(Object.entries(o).filter(([c]) => !NOT_DELAY.includes(c)).map(([, v]) => v)); };
/** stockyard / dump balances at the end date (all tickets up to then) */
const upTo = (end) => P.tickets().filter((t) => P.counted(t) && t.prod_date <= end);
const mineYardPiles = () => P.piles("mine", true);
function pileBal(p, end) {
  const ts = upTo(end);
  return wmtOf(ts.filter((t) => P.arrived(t) && t.dest_kind === "pile" && t.dest_pile_id === p.id)) - wmtOf(ts.filter((t) => t.source_kind === "pile" && t.source_pile_id === p.id));
}
const dumpIn = (kinds) => (end) => { const ids = new Set(S.live("dump").filter((d) => kinds.includes(d.kind)).map((d) => d.id)); return wmtOf(upTo(end).filter((t) => t.dest_kind === "dump" && ids.has(t.dest_dump_id))); };
function avgGrade(el) {
  return (end) => {
    let w = 0, a = 0;
    for (const p of P.piles(null, false)) { const b = pileBal(p, end); if (b > 0 && p[el] != null) { w += b; a += b * p[el]; } }
    return w ? a / w : null;
  };
}
/** KPI catalogue. agg: sum (quantity that accrues, plan prorated by day) | avg (rate or level; the monthly plan is compared as is) | snap (stock at the end date).
 *  dir: high | low | none (information only). auto: actual from the app's records for [d1, d2] (snap: auto(end)); no auto = typed monthly in Plan & targets. */
export const GROUPS = [["1", "1 · Production"], ["2", "2 · Planning compliance"], ["3", "3 · Geological and model reconciliation"], ["4", "4 · Equipment performance (planning)"],
  ["5", "5 · Operational delays (unit-hours)"], ["6", "6 · Weather"], ["7", "7 · Stockpile and inventory"], ["8", "8 · Other departments (F-015)"]];
export const KPIS = [
  // 1 Production
  { code: "MOVE_WMT", grp: "1", name: "Total material movement", unit: "WMT", agg: "sum", dir: "high",
    auto: (a, b) => P.importedTotal(a, b, (r) => P.oreOf(r) + P.wasteOf(r)) ?? wmtOf(pitTix(a, b)) },
  { code: "MOVE_BCM", grp: "1", name: "Total material movement", unit: "BCM", agg: "sum", dir: "high",
    auto: (a, b) => P.importedTotal(a, b, (r) => r.move_bcm) || psum(pitTix(a, b).map((t) => t.bcm || 0)) || null },
  { code: "PROD_ORE", grp: "1", name: "Ore production", unit: "WMT", agg: "sum", dir: "high", auto: ore },
  { code: "PROD_LIMO", grp: "1", name: "  Limonite", unit: "WMT", agg: "sum", dir: "high", auto: pitBy("Limonite") },
  { code: "PROD_TRANS", grp: "1", name: "  Transition", unit: "WMT", agg: "sum", dir: "high", auto: pitBy("Transition") },
  { code: "PROD_SAP", grp: "1", name: "  Saprolite", unit: "WMT", agg: "sum", dir: "high", auto: pitBy("Saprolite") },
  { code: "WASTE", grp: "1", name: "Waste production", unit: "WMT", agg: "sum", dir: "high", auto: waste },
  { code: "SR", grp: "1", name: "Strip ratio (waste : ore)", unit: "WMT/WMT", agg: "avg", dir: "none", auto: (a, b) => { const o = ore(a, b); return o ? waste(a, b) / o : null; } },
  // 2 Planning compliance (computed from group 1: plan vs actual per item)
  { code: "CMP_MOVE", grp: "2", name: "Compliance · material movement", unit: "%", agg: "avg", dir: "high", pct: true, comp: "MOVE_WMT" },
  { code: "CMP_ORE", grp: "2", name: "Compliance · ore production", unit: "%", agg: "avg", dir: "high", pct: true, comp: "PROD_ORE" },
  { code: "CMP_WASTE", grp: "2", name: "Compliance · waste production", unit: "%", agg: "avg", dir: "high", pct: true, comp: "WASTE" },
  { code: "CMP_SR", grp: "2", name: "Compliance · strip ratio", unit: "%", agg: "avg", dir: "high", pct: true, comp: "SR" },
  { code: "CMP_MINE", grp: "2", name: "Mine plan compliance (overall)", unit: "%", agg: "avg", dir: "high", pct: true, comp: "ALL" },
  // 3 Geological and model reconciliation: typed until the block model is integrated
  { code: "REC_TON", grp: "3", name: "Block model vs actual tonnage (actual / model)", unit: "%", agg: "avg", dir: "none", pct: true },
  { code: "REC_NI", grp: "3", name: "Grade reconciliation · Ni (actual − model)", unit: "% Ni", agg: "avg", dir: "none" },
  { code: "REC_FE", grp: "3", name: "Grade reconciliation · Fe (actual − model)", unit: "% Fe", agg: "avg", dir: "none" },
  { code: "TON_FACTOR", grp: "3", name: "Tonnage factor in use (recalibrated)", unit: "t/m³", agg: "avg", dir: "none" },
  // 4 Equipment performance
  { code: "MA", grp: "4", name: "Mechanical availability (PA, ORM-002)", unit: "%", agg: "avg", dir: "high", pct: true, auto: (a, b) => fleet(a, b).pa },
  { code: "PA_EXC", grp: "4", name: "  Hydraulic excavators", unit: "%", agg: "avg", dir: "high", pct: true, auto: paOf(["excavator"]) },
  { code: "PA_TRK", grp: "4", name: "  Dump trucks", unit: "%", agg: "avg", dir: "high", pct: true, auto: paOf(["truck"]) },
  { code: "UTIL", grp: "4", name: "Equipment utilization (UoA)", unit: "%", agg: "avg", dir: "high", pct: true, auto: (a, b) => fleet(a, b).uoa },
  { code: "PROD_WH", grp: "4", name: "Truck productivity", unit: "WMT/operating h", agg: "avg", dir: "high", auto: truckProd },
  { code: "TRIPS_TRK", grp: "4", name: "Average trips per truck per day", unit: "trips", agg: "avg", dir: "high", auto: tripsPerTruck },
  // 5 Operational delays (standby hours by cause, all units)
  { code: "DL_RAIN", grp: "5", name: "Rainfall delays", unit: "unit-h", agg: "sum", dir: "low", auto: delay("weather") },
  { code: "DL_SLOPE", grp: "5", name: "Slope instability delays", unit: "unit-h", agg: "sum", dir: "low", auto: delay("slope") },
  { code: "DL_ROAD", grp: "5", name: "Road maintenance delays", unit: "unit-h", agg: "sum", dir: "low", auto: delay("road") },
  { code: "DL_FUEL", grp: "5", name: "Fueling delays", unit: "unit-h", agg: "sum", dir: "low", auto: delay("fueling") },
  { code: "DL_EQUIP", grp: "5", name: "Waiting for equipment", unit: "unit-h", agg: "sum", dir: "low", auto: delay("wait_equip") },
  { code: "DL_DISP", grp: "5", name: "Dispatch delay", unit: "unit-h", agg: "sum", dir: "low", auto: delay("dispatch") },
  { code: "DL_TOTAL", grp: "5", name: "Total lost operating hours", unit: "unit-h", agg: "sum", dir: "low", auto: lost },
  // 6 Weather
  { code: "RAIN_MM", grp: "6", name: "Rainfall (monthly total, mean of gauges)", unit: "mm", agg: "sum", dir: "none", auto: (a, b) => EN.siteMm(a, b) },
  { code: "RAIN_DAYS", grp: "6", name: "Rain days (≥ 1 mm)", unit: "days", agg: "sum", dir: "none", auto: (a, b) => (EN.gauges().length ? dates(a, b).filter((d) => EN.gauges().some((g) => (EN.mm(g.id, d) ?? 0) >= EN.RAIN_DAY_MM)).length : null) },
  { code: "RAIN_MAX", grp: "6", name: "Heaviest day", unit: "mm", agg: "avg", dir: "none", auto: (a, b) => { const gs = EN.gauges().map((g) => EN.span(g.id, a, b).max).filter((v) => v != null); return gs.length ? Math.max(...gs) : null; } },
  // 7 Stockpile and inventory (balance at the end date)
  { code: "INV_ROM", grp: "7", name: "ROM ore inventory (mine stockyard)", unit: "WMT", agg: "snap", dir: "none", auto: (end) => psum(mineYardPiles().map((p) => pileBal(p, end))) },
  { code: "INV_PORT", grp: "7", name: "Port stockyard inventory", unit: "WMT", agg: "snap", dir: "none", auto: (end) => psum(P.piles("port", true).map((p) => pileBal(p, end))) },
  { code: "INV_WASTE", grp: "7", name: "Waste inventory (waste dumps and backfill)", unit: "WMT", agg: "snap", dir: "none", auto: dumpIn(["dump", "backfill"]) },
  { code: "INV_LG", grp: "7", name: "Low-grade stockpile", unit: "WMT", agg: "snap", dir: "none", auto: dumpIn(["lowgrade"]) },
  { code: "GRADE_NI", grp: "7", name: "Average stockpile grade · Ni", unit: "% Ni", agg: "snap", dir: "none", auto: avgGrade("ni") },
  { code: "GRADE_FE", grp: "7", name: "Average stockpile grade · Fe", unit: "% Fe", agg: "snap", dir: "none", auto: avgGrade("fe") },
  { code: "RESERVE", grp: "7", name: "Remaining mineable reserves (optional)", unit: "WMT", agg: "snap", dir: "none" },
  // 8 Other departments (Annual Business Plan, F-015)
  { code: "SHIP_WMT", grp: "8", name: "Ore shipped (SMD)", unit: "WMT", agg: "sum", dir: "high", auto: (a, b) => psum(shipped(a, b).map((n) => M.cargoQty(n) || 0)) },
  { code: "SHIP_N", grp: "8", name: "Shipments completed (SMD)", unit: "vessels", agg: "sum", dir: "high", auto: (a, b) => shipped(a, b).length },
  { code: "FUEL_LPW", grp: "8", name: "Fuel per WMT hauled, CPC fleet (SCM)", unit: "L/WMT", agg: "avg", dir: "low", auto: (a, b) => E.litresPerWmt(a, b).lpw },
  { code: "COST_WMT", grp: "8", name: "Cost per WMT, all-in (SCM)", unit: "PHP/WMT", agg: "avg", dir: "low" },
  { code: "CAPEX", grp: "8", name: "CAPEX spent (SCM)", unit: "PHP", agg: "sum", dir: "low" },
  { code: "HC", grp: "8", name: "Headcount, CPC direct (HRA)", unit: "people", agg: "avg", dir: "low" },
  { code: "ABSENT", grp: "8", name: "Absenteeism, absent + AWOL (HRA)", unit: "%", agg: "avg", dir: "low", pct: true },
  { code: "LTI", grp: "8", name: "Lost-time injuries (SHD)", unit: "cases", agg: "sum", dir: "low" },
  { code: "TRIFR", grp: "8", name: "Total recordable injuries (SHD)", unit: "cases", agg: "sum", dir: "low" },
  { code: "ENV_INC", grp: "8", name: "Environmental incidents / NOVs (ENV)", unit: "cases", agg: "sum", dir: "low" },
  { code: "SDMP", grp: "8", name: "SDMP / community programs delivered (CRD)", unit: "% of plan", agg: "avg", dir: "high" },
];
export const kpi = (c) => KPIS.find((k) => k.code === c);
const manual = (k) => !k.auto && !k.comp;
const fv = (k, v) => (v == null ? "–" : k.pct ? `${n2(v * 100)}%` : Math.abs(v) >= 1000 ? n0(v) : n2(v));
const target = (k, period) => S.live("plan_target").find((r) => r.kpi === k.code && r.period === period) || null;
/** 1 − |actual − plan| / plan, floored at 0: how closely the month follows the plan, above or below */
const closeness = (act, plan) => (plan ? Math.max(0, 1 - Math.abs(act - plan) / plan) : null);
/** one KPI for a month, as of `asOf` (today, or month end for a past month) */
export function monthRow(k, period, asOf = today()) {
  const d1 = `${period}-01`, dm = monthEnd(period);
  // A month keyed in from the old reports is a whole month's figure, whatever today is: it is read as the full month,
  // so the running month does not fall back to the tickets (there are none behind an imported month) and the
  // compliance comparison is against the whole month's plan rather than a prorated slice of it.
  const imported = P.monthIsImported(period);
  const end = imported || asOf >= dm ? dm : asOf;
  const days = Number(dm.slice(8)), el = imported ? days : asOf < d1 ? 0 : Number(end.slice(8)), pr = target(k, period);
  if (k.comp) {                                                           // planning compliance, computed from the production rows
    const items = (k.comp === "ALL" ? ["MOVE_WMT", "PROD_ORE", "WASTE"] : [k.comp]).map((c) => monthRow(kpi(c), period, asOf));
    const xs = items.filter((r) => r.planMtd != null && r.act != null).map((r) => closeness(r.act, r.planMtd));
    const act = xs.length ? psum(xs) / xs.length : null;
    return { k, plan: 1, planMtd: 1, act, fc: null, frac: act, rag: act == null ? "" : act >= 0.95 ? "good" : act >= 0.85 ? "warn" : "bad" };
  }
  let plan = pr?.target ?? null;
  if (plan == null && k.code === "SR") { const o = target(kpi("PROD_ORE"), period)?.target, w = target(kpi("WASTE"), period)?.target; if (o && w != null) plan = w / o; }   // plan strip ratio from the ore and waste plans
  const act = k.agg === "snap" ? (el ? (k.auto ? k.auto(end) : pr?.actual_manual ?? null) : null) : k.auto ? (el ? k.auto(d1, end) : null) : (pr?.actual_manual ?? null);
  const planMtd = plan == null ? null : k.agg === "sum" ? plan * el / days : plan;
  const fc = act == null ? null : k.agg === "sum" && k.auto && el ? act / el * days : act;
  const frac = planMtd && act != null ? (k.dir === "low" ? planMtd / (act || 1e-9) : k.dir === "none" && k.code === "SR" ? closeness(act, planMtd) : act / planMtd) : null;
  const rag = frac == null || (k.dir === "none" && k.code !== "SR") ? "" : frac >= 1 ? "good" : frac >= 0.9 ? "warn" : "bad";
  return { k, plan, planMtd, act, fc, frac, rag };
}
/** year to date: summed over the months for quantities, the average of the months with data for rates, the latest value for stock */
export function ytdRow(k, y, asOf = today()) {
  const rows = [];
  for (let m = 1; m <= 12; m++) { const p = `${y}-${pad(m)}`; if (`${p}-01` > asOf) break; rows.push(monthRow(k, p, asOf)); }
  const f = (xs) => xs.filter((v) => v != null);
  const A = f(rows.map((r) => r.act)), Pm = f(rows.map((r) => r.planMtd));
  const agg = (xs) => (!xs.length ? null : k.agg === "sum" ? psum(xs) : k.agg === "snap" ? xs[xs.length - 1] : psum(xs) / xs.length);
  return { act: agg(A), plan: agg(Pm) };
}

const notIn = (root) => root.append(card(null, h("div", { class: "muted" }, "You are not assigned to Mine Planning and Engineering. Ask an Admin.")));
const empty = (t) => h("div", { class: "empty" }, t);
const kvr = (k, v) => h("div", {}, h("span", {}, k), h("b", {}, v));

// ------------------------------------------------------------------ Q2 dashboard
const st = { month: null, trend: "daily" };
export function mpeHome(root, app) {
  if (!M.inDept("MPE") && !M.canSee("Q2")) return notIn(root);
  const nowM = today().slice(0, 7);
  st.month = st.month || nowM;
  const mp = h("input", { type: "month", value: st.month }); mp.onchange = () => { st.month = mp.value || nowM; app.refresh(); };
  root.append(h("div", { class: "inrow shiftbar span-all" }, mp));
  const y = st.month.slice(0, 4), asOf = st.month < nowM ? monthEnd(st.month) : st.month > nowM ? `${st.month}-01` : today();
  const all = KPIS.map((k) => ({ k, m: monthRow(k, st.month, asOf), y: ytdRow(k, y, asOf) }));
  const planned = all.filter((x) => x.m.plan != null && x.k.dir !== "none");
  const cnt = (r) => planned.filter((x) => x.m.rag === r).length;
  root.append(card(`Actual vs Plan · ${monthName(Number(st.month.slice(5)) - 1)} ${y}`, h("div", { class: "kv kpis" }, kvr("KPIs with a plan", String(planned.length)),
    kvr("On / above plan", h("span", { class: "good" }, String(cnt("good")))), kvr("Within 10%", h("span", { class: "warn" }, String(cnt("warn")))), kvr("Behind plan", h("span", { class: cnt("bad") ? "bad" : "good" }, String(cnt("bad"))))),
    !planned.length ? h("div", { class: "muted", style: "margin-top:6px" }, "No monthly plan entered for this month yet. Plan & targets: enter the annual plan or import it from Excel.") : null,
    h("div", { class: "inrow", style: "margin-top:8px" },
      h("button", { class: "btn", onclick: () => openReport(planReport(st.month, asOf, all)) }, "Actual vs Plan report (PDF / Excel)"),
      M.canSee("Q1") ? h("button", { class: "btn small", onclick: () => app.go("plan") }, "Plan & targets ›") : null)));
  for (const [gc, gname] of GROUPS) {
    const xs = all.filter((x) => x.k.grp === gc);
    root.append(card(gname, h("div", { style: "overflow:auto" }, h("table", { class: "access cyc" },
      h("tr", {}, ...["KPI", "Unit", "Plan (month)", "Plan MTD", "Actual MTD", "% of plan", "Month-end forecast", "YTD plan", "YTD actual"].map((t) => h("th", {}, t))),
      xs.map(({ k, m, y: yt }) => h("tr", {}, h("td", {}, k.name.trim(), manual(k) ? h("div", { class: "muted" }, "typed monthly") : null), h("td", {}, k.unit), h("td", {}, k.comp ? "100%" : fv(k, m.plan)), h("td", {}, k.comp ? "" : fv(k, m.planMtd)),
        h("td", {}, h("b", { class: m.rag }, fv(k, m.act))), h("td", {}, m.frac == null || k.comp ? "–" : h("span", { class: m.rag }, `${n0(m.frac * 100)}%`)),
        h("td", {}, k.agg === "sum" ? fv(k, m.fc) : "–"), h("td", {}, k.comp ? "" : fv(k, yt.plan)), h("td", {}, fv(k, yt.act)))))),
      gc === "3" ? h("div", { class: "muted", style: "margin-top:6px" }, "Typed monthly until the block model is integrated. Reconciliation by domain and by elevation follows once blocks and benches exist in the app.") : null,
      gc === "4" ? fleetNow() : null, gc === "1" ? areaTable(st.month) : null));
    if (gc === "1") root.append(trendCard());
    if (gc === "6") root.append(rainTrend());
  }
  root.append(h("div", { class: "dash" }, ...root.childNodes));
}
function planReport(month, asOf, all) {
  const rows = all.filter((x) => x.m.plan != null || x.m.act != null).map(({ k, m, y }) => [(GROUPS.find((g) => g[0] === k.grp) || [])[1] || "", k.name.trim(), k.unit, m.plan, m.planMtd, m.act, m.frac == null ? null : m.frac, k.agg === "sum" ? m.fc : null, y.plan, y.act]);
  return { title: "Actual vs Plan", subtitle: `${month} · as of ${asOf}`, landscape: true, dept: "Mine Planning and Engineering",
    blocks: [Table("KPIs by group", [Col("Group", 26), Col("KPI", 30), Col("Unit", 9), Col("Plan (month)", 13, "n1", "right"), Col("Plan MTD", 13, "n1", "right"), Col("Actual MTD", 13, "n1", "right"),
      Col("% of plan", 9, "pct", "right"), Col("Month-end forecast", 14, "n1", "right"), Col("YTD plan", 13, "n1", "right"), Col("YTD actual", 13, "n1", "right")], rows),
      "Quantities: plan MTD is the monthly plan prorated by days elapsed. Rates (availability, cost, fuel per WMT): the monthly plan is compared directly. Percentage-type KPIs are shown as fractions. KPIs marked typed monthly are entered in Plan & targets."],
    signatories: [Sig("Prepared by", S.all("app_user").find((u) => u.active && u.role === "mpe_officer")?.full_name || "", "MPE Engineer / Planner"),
      Sig("Approved by", S.all("app_user").find((u) => u.active && u.role === "mpe_head")?.full_name || "", "MPE Head"), Sig("Noted by", S.all("app_user").find((u) => u.active && u.role === "om")?.full_name || "", "Operations Manager")],
    status: "draft", stem: `MPE_ActualVsPlan_${month}` };
}

// ------------------------------------------------------------------ Q1 plan entry
const pl = { tab: "plan", year: null, month: null };
export function planEntry(root, app) {
  if (!M.inDept("MPE") && !M.canSee("Q1")) return notIn(root);
  const ed = M.canEdit("Q1");
  pl.year = pl.year || today().slice(0, 4); pl.month = pl.month || today().slice(0, 7);
  root.append(h("div", { class: "seg wrap span-all" }, [["plan", "Annual plan (targets)"], ["actual", "Monthly actuals (typed KPIs)"], ["import", "Import from Excel"]].map(([k, l]) =>
    h("button", { class: pl.tab === k ? "on" : "", onclick: () => { pl.tab = k; app.refresh(); } }, l))));
  if (pl.tab === "import") return root.append(card("Plan import", ...importBar(app, "plan_target", "One row per KPI and month: KPI (code or name), Month (YYYY-MM), Target, and Actual for typed KPIs. A KPI and month that already has a row is skipped; change those in the grid.")));
  if (pl.tab === "plan") {
    const yr = h("input", { type: "number", value: pl.year, min: "2020", max: "2100", style: "max-width:100px" }); yr.onchange = () => { pl.year = yr.value; app.refresh(); };
    const grid = [];
    const months = Array.from({ length: 12 }, (_, i) => `${pl.year}-${pad(i + 1)}`);
    const tbl = h("table", { class: "access cyc" }, h("tr", {}, h("th", {}, "KPI"), ...months.map((m) => h("th", {}, monthName(Number(m.slice(5)) - 1).slice(0, 3)))),
      KPIS.filter((k) => !k.comp).map((k) => h("tr", {}, h("td", {}, k.name.trim(), h("div", { class: "muted" }, k.unit)), ...months.map((m) => {
        const r = target(k, m), inp = h("input", { type: "number", step: "any", value: r?.target ?? "", disabled: !ed, style: "width:84px" });
        grid.push({ k, m, r, inp }); return h("td", {}, inp); }))));
    root.append(card(`Annual plan ${pl.year}`, h("div", { class: "inrow" }, h("span", { class: "muted" }, "Year"), yr),
      h("p", { class: "muted" }, "Monthly targets from the Annual Business Plan (F-015). Percentage KPIs are typed as a fraction, e.g. 0.88 for 88%."), h("div", { style: "overflow:auto" }, tbl),
      ed ? h("button", { class: "btn primary", style: "margin-top:10px", onclick: async () => {
        let n = 0;
        for (const { k, m, r, inp } of grid) {
          if (inp.value === "" && !r) continue;
          const v = inp.value === "" ? null : Number(inp.value);
          if (v !== null && Number.isNaN(v)) return toast(`${k.name.trim()} ${m}: not a number`, "bad");
          if (r) { if (r.target !== v) { await M.save("plan_target", { target: v }, r); n++; } } else { await M.save("plan_target", { kpi: k.code, period: m, target: v }); n++; }
        }
        toast(`${n} target(s) saved`, "good"); app.refresh(true);
      } }, "Save plan") : null));
    return;
  }
  const mp = h("input", { type: "month", value: pl.month }); mp.onchange = () => { pl.month = mp.value || pl.month; app.refresh(); };
  const ks = KPIS.filter(manual), rows = ks.map((k) => { const r = target(k, pl.month); return { k, r, inp: h("input", { type: "number", step: "any", value: r?.actual_manual ?? "", disabled: !ed, style: "max-width:130px" }) }; });
  root.append(card(`Monthly actuals · ${pl.month}`, h("div", { class: "inrow" }, mp), h("p", { class: "muted" }, "KPIs the app does not measure itself. Enter the month's figure (for a running month, the figure to date)."),
    h("table", { class: "access cyc" }, h("tr", {}, h("th", {}, "KPI"), h("th", {}, "Unit"), h("th", {}, "Actual")), rows.map(({ k, inp }) => h("tr", {}, h("td", {}, k.name.trim()), h("td", {}, k.unit), h("td", {}, inp)))),
    ed ? h("button", { class: "btn primary", style: "margin-top:10px", onclick: async () => {
      let n = 0;
      for (const { k, r, inp } of rows) {
        if (inp.value === "" && !r) continue;
        const v = inp.value === "" ? null : Number(inp.value);
        if (v !== null && Number.isNaN(v)) return toast(`${k.name.trim()}: not a number`, "bad");
        if (r) { if (r.actual_manual !== v) { await M.save("plan_target", { actual_manual: v }, r); n++; } } else { await M.save("plan_target", { kpi: k.code, period: pl.month, actual_manual: v }); n++; }
      }
      toast(`${n} actual(s) saved`, "good"); app.refresh(true);
    } }, "Save actuals") : null));
}

export function mpeSummaryCard(y, app) {
  const m = today().slice(0, 7), rows = KPIS.map((k) => monthRow(k, m)).filter((r) => r.plan != null && r.k.dir !== "none");
  const n = (g) => rows.filter((r) => r.rag === g).length;
  const c = card("Actual vs Plan (MPE)", h("div", { class: "kv kpis" }, kvr("KPIs with a plan", String(rows.length)), kvr("On plan", h("span", { class: "good" }, String(n("good")))),
    kvr("Within 10%", String(n("warn"))), kvr("Behind plan", h("span", { class: n("bad") ? "bad" : "good" }, String(n("bad"))))),
    h("button", { class: "btn small", style: "margin-top:10px", onclick: () => app.go("mpe") }, "Open MPE dashboard ›"));
  c.classList.add("smdsum", "span-all");
  return c;
}

/** fleet status now: available (not down), operating, down, standby */
function fleetNow() {
  const us = E.units(), now = us.map((u) => ({ u, st: E.statusAt(u.id), w: E.downWO(u.id) }));
  const down = now.filter((x) => x.w || E.DOWN.includes(x.st?.state)).length, op = now.filter((x) => !x.w && x.st?.state === "operating").length;
  const sb = now.filter((x) => !x.w && x.st?.state === "standby").length;
  return h("div", { class: "kv kpis", style: "margin-top:8px" }, kvr("Fleet status now", ""), kvr("Units", String(us.length)), kvr("Available", String(us.length - down)), kvr("Operating", String(op)), kvr("Standby", String(sb)), kvr("Down", h("span", { class: down ? "bad" : "good" }, String(down))));
}
/** production by tenement and by mining area / source for the month */
function areaTable(month) {
  const ts = pitTix(`${month}-01`, monthEnd(month));
  const by = (f) => { const m = {}; for (const t of ts) { const k = f(t) || "–"; (m[k] || (m[k] = { ore: 0, waste: 0 }))[isOre(t) ? "ore" : "waste"] += t.wmt || 0; } return Object.entries(m).sort((a, b) => b[1].ore + b[1].waste - a[1].ore - a[1].waste); };
  const tbl = (title, rows) => h("table", { class: "access cyc", style: "margin-top:8px" }, h("tr", {}, h("th", {}, title), h("th", {}, "Ore WMT"), h("th", {}, "Waste WMT"), h("th", {}, "Strip ratio")),
    rows.length ? rows.map(([k, v]) => h("tr", {}, h("td", {}, k), h("td", {}, n0(v.ore)), h("td", {}, n0(v.waste)), h("td", {}, v.ore ? n2(v.waste / v.ore) : "–"))) : h("tr", {}, h("td", { colspan: 4 }, "No tickets this month")));
  return h("div", {}, tbl("By tenement", by((t) => P.areaName(t.area_id))), tbl("By mining area", by((t) => P.blockLabel(S.get("mine_block", t.block_id)))));
}
/** ore / waste trend: daily (last 30 days), weekly (last 12 weeks) or monthly (this year) */
function trendCard() {
  const end = today();
  const buckets = st.trend === "daily" ? dates(addDays(end, -29), end).map((d) => [d.slice(8), d, d])
    : st.trend === "weekly" ? Array.from({ length: 12 }, (_, i) => { const e = addDays(end, -7 * (11 - i)), s0 = addDays(e, -6); return [`W${i + 1}`, s0, e]; })
    : Array.from({ length: Number(end.slice(5, 7)) }, (_, i) => { const m = `${end.slice(0, 4)}-${pad(i + 1)}`; return [monthName(i).slice(0, 3), `${m}-01`, monthEnd(m)]; });
  const seg = h("div", { class: "seg", style: "margin:6px 0" }, [["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"]].map(([k, l]) => h("button", { class: st.trend === k ? "on" : "", onclick: (e) => { st.trend = k; e.target.closest(".trendcard")?.replaceWith(trendCard()); } }, l)));
  const oreB = buckets.map(([l, a, b]) => ({ label: l, value: ore(a, b) })), wasteB = buckets.map(([l, a, b]) => ({ label: l, value: waste(a, b) }));
  const c = card("Production trend", seg, h("div", { class: "muted" }, "Ore (WMT)"), bars(oreB, " WMT", { height: 110, empty: "No tickets" }), h("div", { class: "muted", style: "margin-top:8px" }, "Waste (WMT)"), bars(wasteB, " WMT", { height: 110, empty: "No tickets" }));
  c.classList.add("trendcard");
  return c;
}
function rainTrend() {
  const end = today(), months = Array.from({ length: Number(end.slice(5, 7)) }, (_, i) => { const m = `${end.slice(0, 4)}-${pad(i + 1)}`; return { label: monthName(i).slice(0, 3), value: EN.siteMm(`${m}-01`, monthEnd(m) < end ? monthEnd(m) : end) || 0 }; });
  const days = dates(addDays(end, -29), end).map((d) => ({ label: d.slice(8), value: EN.siteMm(d, d) || 0 }));
  return card("Rainfall trend", h("div", { class: "muted" }, "Daily, last 30 days (mm)"), bars(days, " mm", { height: 100, empty: "No readings" }), h("div", { class: "muted", style: "margin-top:8px" }, "Monthly this year (mm)"), bars(months, " mm", { height: 100, empty: "No readings" }));
}
