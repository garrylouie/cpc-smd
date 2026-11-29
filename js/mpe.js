// CPC-DIN — Mine Planning and Engineering (MPE): Actual vs Plan dashboard. Plan = monthly targets (Annual Business Plan, HRA-style F-015
// "Annual Business Plan and Targets") entered once per year in Plan & targets (Q1). Actuals come from each department's records in the
// app; KPIs the app does not measure (cost, CAPEX, safety, community…) take a manual monthly actual.
import * as S from "./store.js";
import * as M from "./model.js";
import * as P from "./mpd.js";
import * as E from "./emd.js";
import * as EN from "./env.js";
import { h, toast, card, chip, select } from "./ui.js";
import { n0, n2, local, monthName } from "./util.js";
import { KV, Col, Table, Sig, psum } from "./reports.js";
import { importBar } from "./imports.js";
import { openReport } from "./views2.js";

const pad = (n) => String(n).padStart(2, "0");
const DAY = 864e5;
const addDays = (...a) => EN.addDays(...a), dates = (...a) => EN.dates(...a), today = () => EN.today(), monthEnd = (m) => EN.monthEnd(m);   // lazy: env.js and imports.js import each other
const CLS_GROUP = () => Object.fromEntries(P.ORE_CLASSES.map(([c, g]) => [c, g]));
const pitOre = (d1, d2) => P.ticketsBetween(d1, d2).filter((t) => P.counted(t) && t.source_kind !== "pile" && ["ore", "lowgrade"].includes(t.material));
const pitBy = (g) => (d1, d2) => psum(pitOre(d1, d2).filter((t) => CLS_GROUP()[t.ore_class] === g).map((t) => t.wmt || 0));
function shipped(d1, d2) {
  const out = [];
  for (const n of S.live("nomination").filter((x) => ["completed", "sailed"].includes(x.state))) {
    const last = S.live("draft_survey_report").filter((r) => r.nomination_id === n.id).map((r) => String(r.survey_as_of || "").slice(0, 10)).sort().pop();
    if (last && last >= d1 && last <= d2) out.push(n);
  }
  return out;
}
const paOf = (cls) => (d1, d2) => {
  const t0 = Date.parse(`${d1}T00:00:00+08:00`), t1 = Math.min(Date.now(), Date.parse(`${addDays(d2, 1)}T00:00:00+08:00`));
  const gs = E.kpiByClass(t0, t1).filter((g) => !cls || cls.includes(g.cls));
  const ct = psum(gs.map((g) => g.ct)), mt = psum(gs.map((g) => g.mt));
  return ct ? (ct - mt) / ct : null;
};
/** KPI catalogue. agg: sum (a quantity that accrues, plan prorated by day), avg (a rate or level, plan is the monthly target), dir: high good / low good.
 *  auto: computes the actual from the app's records for [d1, d2]; no auto = typed monthly in Plan & targets. */
export const KPIS = [
  // Mine Production
  { code: "PROD_ORE", dept: "MPD", name: "Ore mined from pits", unit: "WMT", agg: "sum", dir: "high", auto: (a, b) => psum(pitOre(a, b).map((t) => t.wmt || 0)) },
  { code: "PROD_LIMO", dept: "MPD", name: "  Limonite", unit: "WMT", agg: "sum", dir: "high", auto: pitBy("Limonite") },
  { code: "PROD_TRANS", dept: "MPD", name: "  Transition", unit: "WMT", agg: "sum", dir: "high", auto: pitBy("Transition") },
  { code: "PROD_SAP", dept: "MPD", name: "  Saprolite", unit: "WMT", agg: "sum", dir: "high", auto: pitBy("Saprolite") },
  { code: "WASTE", dept: "MPD", name: "Waste stripped", unit: "WMT", agg: "sum", dir: "high", auto: (a, b) => P.pitOutput(P.ticketsBetween(a, b)).wasteWmt },
  { code: "BCM", dept: "MPD", name: "BCM moved (ore + waste)", unit: "BCM", agg: "sum", dir: "high" },
  // Shipping and Marine
  { code: "SHIP_WMT", dept: "SMD", name: "Ore shipped", unit: "WMT", agg: "sum", dir: "high", auto: (a, b) => psum(shipped(a, b).map((n) => M.cargoQty(n) || 0)) },
  { code: "SHIP_N", dept: "SMD", name: "Shipments completed", unit: "vessels", agg: "sum", dir: "high", auto: (a, b) => shipped(a, b).length },
  // Equipment
  { code: "PA_EXC", dept: "EMD", name: "Excavator physical availability", unit: "%", agg: "avg", dir: "high", pct: true, auto: paOf(["excavator"]) },
  { code: "PA_TRK", dept: "EMD", name: "Dump truck physical availability", unit: "%", agg: "avg", dir: "high", pct: true, auto: paOf(["truck"]) },
  // Supply chain
  { code: "FUEL_LPW", dept: "SCM", name: "Fuel per WMT hauled (CPC fleet)", unit: "L/WMT", agg: "avg", dir: "low", auto: (a, b) => E.litresPerWmt(a, b).lpw },
  { code: "COST_WMT", dept: "SCM", name: "Cost per WMT (all-in)", unit: "PHP/WMT", agg: "avg", dir: "low" },
  { code: "CAPEX", dept: "SCM", name: "CAPEX spent", unit: "PHP", agg: "sum", dir: "low" },
  // HR and Admin
  { code: "HC", dept: "HRA", name: "Headcount (CPC direct)", unit: "people", agg: "avg", dir: "low" },
  { code: "ABSENT", dept: "HRA", name: "Absenteeism (absent + AWOL)", unit: "%", agg: "avg", dir: "low", pct: true },
  // Safety, environment, community
  { code: "LTI", dept: "SHD", name: "Lost-time injuries", unit: "cases", agg: "sum", dir: "low" },
  { code: "TRIFR", dept: "SHD", name: "Total recordable injuries", unit: "cases", agg: "sum", dir: "low" },
  { code: "ENV_INC", dept: "ENV", name: "Environmental incidents / NOVs", unit: "cases", agg: "sum", dir: "low" },
  { code: "RAIN_MM", dept: "ENV", name: "Rainfall (info; plan = expected)", unit: "mm", agg: "sum", dir: "none", auto: (a, b) => EN.siteMm(a, b) },
  { code: "SDMP", dept: "CRD", name: "SDMP / community programs delivered", unit: "% of plan", agg: "avg", dir: "high" },
];
export const kpi = (c) => KPIS.find((k) => k.code === c);
const DEPT_ORDER = ["MPD", "SMD", "EMD", "SCM", "HRA", "SHD", "ENV", "CRD"];
const DEPT_NAME = { MPD: "Mine Production", SMD: "Shipping and Marine", EMD: "Equipment Maintenance", SCM: "Supply Chain", HRA: "HR and Admin", SHD: "Safety and Health", ENV: "Environment", CRD: "Community Relations" };
const manual = (k) => !k.auto;
const fv = (k, v) => (v == null ? "–" : k.pct ? `${n2(v * 100)}%` : Math.abs(v) >= 1000 ? n0(v) : n2(v));
const target = (k, period) => S.live("plan_target").find((r) => r.kpi === k.code && r.period === period) || null;
/** one KPI for a month, as of `asOf` (today, or month end for a past month) */
export function monthRow(k, period, asOf = today()) {
  const d1 = `${period}-01`, dm = monthEnd(period), end = asOf < dm ? asOf : dm;
  const days = Number(dm.slice(8)), el = asOf < d1 ? 0 : Number(end.slice(8)), pr = target(k, period);
  const plan = pr?.target ?? null;
  const act = k.auto ? (el ? k.auto(d1, end) : null) : (pr?.actual_manual ?? null);
  const planMtd = plan == null ? null : k.agg === "sum" ? plan * el / days : plan;
  const fc = act == null ? null : k.agg === "sum" && k.auto && el ? act / el * days : act;
  const frac = planMtd && act != null ? (k.dir === "low" ? planMtd / (act || 1e-9) : act / planMtd) : null;
  const rag = frac == null || k.dir === "none" ? "" : frac >= 1 ? "good" : frac >= 0.9 ? "warn" : "bad";
  return { k, plan, planMtd, act, fc, frac, rag };
}
/** year to date: summed over the months for quantities, the average of the months that have data for rates */
export function ytdRow(k, y, asOf = today()) {
  const rows = [];
  for (let m = 1; m <= 12; m++) { const p = `${y}-${pad(m)}`; if (`${p}-01` > asOf) break; rows.push(monthRow(k, p, asOf)); }
  const f = (xs) => xs.filter((v) => v != null);
  const A = f(rows.map((r) => r.act)), Pm = f(rows.map((r) => r.planMtd));
  const agg = (xs) => (!xs.length ? null : k.agg === "sum" ? psum(xs) : psum(xs) / xs.length);
  return { act: agg(A), plan: agg(Pm) };
}

const notIn = (root) => root.append(card(null, h("div", { class: "muted" }, "You are not assigned to Mine Planning and Engineering. Ask an Admin.")));
const empty = (t) => h("div", { class: "empty" }, t);
const kvr = (k, v) => h("div", {}, h("span", {}, k), h("b", {}, v));

// ------------------------------------------------------------------ Q2 dashboard
const st = { month: null };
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
  for (const dc of DEPT_ORDER) {
    const xs = all.filter((x) => x.k.dept === dc);
    if (!xs.length) continue;
    root.append(card(DEPT_NAME[dc], h("table", { class: "access cyc" },
      h("tr", {}, ...["KPI", "Unit", "Plan (month)", "Plan MTD", "Actual MTD", "% of plan", "Month-end forecast", "YTD plan", "YTD actual"].map((t) => h("th", {}, t))),
      xs.map(({ k, m, y: yt }) => h("tr", {}, h("td", {}, k.name.trim(), manual(k) ? h("div", { class: "muted" }, "typed monthly") : null), h("td", {}, k.unit), h("td", {}, fv(k, m.plan)), h("td", {}, fv(k, m.planMtd)),
        h("td", {}, h("b", { class: m.rag }, fv(k, m.act))), h("td", {}, m.frac == null ? "–" : h("span", { class: m.rag }, `${n0(m.frac * 100)}%`)),
        h("td", {}, k.agg === "sum" ? fv(k, m.fc) : "–"), h("td", {}, fv(k, yt.plan)), h("td", {}, fv(k, yt.act)))))));
  }
  root.append(h("div", { class: "dash" }, ...root.childNodes));
}
function planReport(month, asOf, all) {
  const rows = all.filter((x) => x.m.plan != null || x.m.act != null).map(({ k, m, y }) => [DEPT_NAME[k.dept], k.name.trim(), k.unit, m.plan, m.planMtd, m.act, m.frac == null ? null : m.frac, k.agg === "sum" ? m.fc : null, y.plan, y.act]);
  return { title: "Actual vs Plan", subtitle: `${month} · as of ${asOf}`, landscape: true, dept: "Mine Planning and Engineering",
    blocks: [Table("KPIs by department", [Col("Department", 18), Col("KPI", 30), Col("Unit", 9), Col("Plan (month)", 13, "n1", "right"), Col("Plan MTD", 13, "n1", "right"), Col("Actual MTD", 13, "n1", "right"),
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
      KPIS.filter((k) => k.dir !== "none" || true).map((k) => h("tr", {}, h("td", {}, k.name.trim(), h("div", { class: "muted" }, k.unit)), ...months.map((m) => {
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
