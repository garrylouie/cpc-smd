// CPC-DIN — Vessel performance screen (M4): one line per shipment so a season reads at a glance, then a drill-down per vessel.
import * as S from "./store.js";
import * as M from "./model.js";
import * as V from "./vessel.js";
import { h, card, chip, select, bars, toast } from "./ui.js";
import { n0, n2, fmt, monthName } from "./util.js";
import { KV, Col, Table, Sig } from "./reports.js";
import { openReport } from "./views2.js";

const st = { season: null, open: null, month: null };
const DAY = 864e5;
const d1 = (x) => (x == null ? "–" : n2(x));
const day = (t) => (t ? new Date(t).toISOString().slice(0, 10) : "–");
const kv = (k, v) => h("div", {}, h("span", {}, k), h("b", {}, v));
const empty = (t) => h("div", { class: "empty" }, t);
/** green when at or above plan, amber within 10%, red below */
const rag = (x, good = 1, warn = 0.9) => (x == null ? "" : x >= good ? "good" : x >= warn ? "warn" : "bad");

export function vesselPerf(root, app) {
  if (!M.canSee("M4")) return root.append(card(null, h("div", { class: "muted" }, "Vessel performance is open to Shipping and Marine, the Operations Manager and the Resident Mine Manager.")));
  const ys = app.seasons ? app.seasons() : [...new Set(M.nominations().map((n) => String(n.season)).filter(Boolean))].sort().reverse();
  st.season = st.season && ys.includes(st.season) ? st.season : (ys[0] || String(new Date().getFullYear()));
  const sel = select(ys.map((y) => [y, `Season ${y}`]), st.season);
  sel.onchange = () => { st.season = sel.value; st.open = null; app.refresh(); };
  root.append(h("div", { class: "inrow shiftbar span-all" }, sel));

  const rows = V.season(st.season), fin = V.done(rows), f = V.fleet(rows);
  if (!rows.length) return root.append(card(null, empty("No shipment in this season yet.")));

  // ---- season summary
  root.append(card(`Season ${st.season}`, h("div", { class: "kv kpis" },
    kv("Shipments loaded", String(f.n)), kv("Total WMT", n0(f.wmt)),
    kv("Average rate", f.rate ? `${n0(f.rate)} WMT/day` : "–"),
    kv("On demurrage", h("span", { class: f.onDem ? "bad" : "good" }, `${f.onDem} of ${f.n}`)),
    kv("Demurrage / despatch", f.money == null ? "–" : h("span", { class: f.money < 0 ? "bad" : "good" }, `${f.money < 0 ? "−" : "+"} USD ${n0(Math.abs(f.money))}`)),
    kv("Average port stay", f.portDays ? `${d1(f.portDays)} d` : "–")),
  h("p", { class: "muted", style: "margin-top:6px" }, "Rate is cargo over laytime used, the basis the charter party pays on. A minus figure is demurrage owed; a plus is despatch earned."),
  fin.length ? h("button", { class: "btn", style: "margin-top:8px", onclick: () => openReport(seasonReport(st.season, rows, f)) }, "Season report (PDF / Excel)") : null));

  // ---- fleet comparison
  root.append(card("Shipment by shipment", h("div", { style: "overflow:auto" }, h("table", { class: "access cyc" },
    h("tr", {}, ...["Vessel", "Shipment", "Completed", "B/L WMT", "% of plan", "Rate WMT/day", "vs CP", "Laytime used / allowed", "Dem. / desp.", "Stoppages", "Port stay"].map((t) => h("th", {}, t))),
    rows.map((r) => h("tr", { class: "tap", onclick: () => { st.open = st.open === r.nom.id ? null : r.nom.id; app.refresh(); } },
      h("td", {}, h("b", {}, r.vessel), r.state !== "sailed" && r.state !== "completed" ? h("div", { class: "muted" }, M.STATE_LABEL?.[r.state] || r.state) : null),
      h("td", {}, r.shipment), h("td", {}, day(r.completed)),
      h("td", {}, r.loaded ? n0(r.loaded) : "–"),
      h("td", {}, r.fill == null ? "–" : h("span", { class: rag(r.fill, 0.98, 0.95) }, `${n0(r.fill * 100)}%`)),
      h("td", {}, r.rate ? n0(r.rate) : "–"),
      h("td", {}, r.rateVsCp == null ? "–" : h("b", { class: rag(r.rateVsCp) }, `${n0(r.rateVsCp * 100)}%`)),
      h("td", {}, r.allowed == null ? "–" : `${d1(r.used)} / ${d1(r.allowed)} d`),
      h("td", {}, r.money == null ? "–" : h("b", { class: r.money < 0 ? "bad" : "good" }, `${r.money < 0 ? "−" : "+"}${n0(Math.abs(r.money))}`)),
      h("td", {}, r.stopHours ? `${n0(r.stopHours)} h` : "–"),
      h("td", {}, r.portDays ? `${d1(r.portDays)} d` : "–"))))),
    h("p", { class: "muted" }, "Tap a shipment for its timeline and stoppages.")));

  // ---- vessel against vessel
  root.append(compareCard(rows, app));

  // ---- one vessel
  const one = rows.find((r) => r.nom.id === st.open);
  if (one) root.append(vesselCard(one, f));

  // ---- what costs the season its time
  const cs = V.causes(rows);
  if (cs.length) root.append(card("Where the time went this season", bars(cs.slice(0, 10).map(([k, v]) => ({ label: V.title(k), value: v })), " h", { height: 150, empty: "No stoppages recorded" }),
    h("p", { class: "muted" }, "Hours counted against laytime, biggest cause first. Loading, concurrent can tests and barge shifting are not stoppages.")));
  root.append(h("div", { class: "dash" }, ...root.childNodes));
}

/** One tile per KPI, the vessels in the same order in every tile, best bar green and worst red.
 *  Each KPI keeps its own scale: hours, days, WMT and USD never share an axis. */
/** shipment number first: one vessel can serve several shipments in a season */
const tag = (r) => `${r.shipment || ""} ${String(r.vessel || "").replace(/^M[.\/]?V\.?\s+/i, "")}`.trim();

function tile(m, cmp, sc) {
  const xs = sc[m.k];
  const vals = xs.map((x) => x.v).filter((v) => v != null && Number.isFinite(v));
  const span = Math.max(...vals.map((v) => Math.abs(v)), 0) || 1;
  const bestI = xs.reduce((b, x, i) => (x.score != null && (b < 0 || x.score > xs[b].score) ? i : b), -1);
  const worstI = xs.reduce((b, x, i) => (x.score != null && (b < 0 || x.score < xs[b].score) ? i : b), -1);
  const fmtV = (v) => (v == null ? "–" : m.pct ? `${n0(v * 100)}%` : Math.abs(v) >= 100 ? n0(v) : n2(v));
  return h("div", { class: "cmptile" },
    h("div", { class: "cmph" }, m.name, h("span", { class: "muted" }, m.pct ? "" : ` ${m.unit}`)),
    h("div", { class: "muted cmpdir" }, m.dir === "high" ? "more is better" : "less is better"),
    ...cmp.map((r, i) => h("div", { class: "cmprow" },
      h("span", { class: "cmpn", title: `${r.vessel} · ${r.shipment}` }, tag(r)),
      h("span", { class: "cmptrack" }, h("span", { class: `cmpfill ${i === bestI ? "good" : i === worstI ? "bad" : ""}`.trim(),
        style: `width:${xs[i].v == null ? 0 : Math.max(2, (100 * Math.abs(xs[i].v)) / span)}%` })),
      h("b", { class: "cmpv" }, fmtV(xs[i].v)))));
}

function compareCard(rows, app) {
  const ms = V.monthsOf(rows);
  const opts = [["", `Whole season ${st.season}`], ...ms.map((p) => [p, monthName(Number(p.slice(5, 7)) - 1) + " " + p.slice(0, 4)])];
  if (st.month && !ms.includes(st.month)) st.month = null;
  const pick = select(opts, st.month || "");
  pick.onchange = () => { st.month = pick.value || null; app.refresh(); };
  const cmp = V.compare(rows, st.month);
  if (cmp.length < 1) {
    return card("Vessel against vessel", h("div", { class: "inrow" }, pick),
      empty("No shipment finished loading in this period, so there is nothing to compare."));
  }
  const sc = V.scores(cmp);
  const live = V.METRICS.filter((m) => sc[m.k].some((x) => x.v != null));
  const ld = V.leaders(cmp);
  const rate = ld.find((x) => x.m.k === "rate");
  const heat = (score) => (score == null ? "" : score >= 0.75 ? "background:rgba(44,160,90,.20)"
    : score >= 0.55 ? "background:rgba(44,160,90,.10)" : score <= 0.25 ? "background:rgba(205,70,60,.18)"
    : score <= 0.45 ? "background:rgba(205,70,60,.09)" : "");
  const fmtV = (m, v) => (v == null ? "–" : m.pct ? `${n0(v * 100)}%` : Math.abs(v) >= 100 ? n0(v) : n2(v));
  const table = h("div", { style: "overflow:auto" }, h("table", { class: "access cyc" },
    h("tr", {}, h("th", {}, "KPI"), h("th", {}, ""), ...cmp.map((r) => h("th", { title: `${r.vessel} · ${r.shipment}` }, tag(r)))),
    live.map((m) => h("tr", {},
      h("td", {}, m.name), h("td", { class: "muted" }, m.pct ? "%" : m.unit),
      ...sc[m.k].map((x) => h("td", { style: heat(x.score) }, fmtV(m, x.v)))))));
  const c = card(`Vessel against vessel${st.month ? "" : ` · season ${st.season}`}`,
    h("div", { class: "inrow" }, pick),
    h("div", { class: "muted" }, `${cmp.length} of ${rows.length} shipment(s) compared${rows.length > cmp.length && !st.month ? ` (not yet finished loading: ${rows.filter((r) => !r.completed).map((r) => r.shipment).join(", ")})` : ""}, best loading rate first.${rate
      ? ` ${rate.best.r.vessel} leads on loading rate at ${n0(rate.best.v)} WMT/day${cmp.length > 1 ? `, ${rate.worst.r.vessel} trails at ${n0(rate.worst.v)}` : ""}.` : ""}`),
    h("div", { class: "cmpgrid" }, live.map((m) => tile(m, cmp, sc))),
    h("h4", {}, "Every KPI, scored against this set"),
    table,
    h("p", { class: "muted" }, "Green is the better end of this set and red the poorer, per KPI, so a column that is green most of the way down "
      + "is the vessel that cost the least time. A KPI with one shipment only is left unshaded. Laytime saved is days under the allowance: "
      + "a minus figure means the shipment ran onto demurrage."));
  c.classList.add("span-all");
  return c;
}

function vesselCard(r, f) {
  const steps = [["Arrived", r.arrival], ["Commenced loading", r.commenced], ["Completed loading", r.completed], ["Sailed", r.sailed]];
  const cmp = (label, v, avg, unit, good = true) => h("tr", {}, h("td", {}, label), h("td", {}, v == null ? "–" : `${n0(v)} ${unit}`),
    h("td", { class: "muted" }, avg == null ? "–" : `${n0(avg)} ${unit}`),
    h("td", {}, v == null || avg == null ? "–" : h("span", { class: (good ? v >= avg : v <= avg) ? "good" : "bad" }, `${v >= avg ? "+" : "−"}${n0(Math.abs(v - avg))}`)));
  return card(`${r.vessel} · ${r.shipment}${r.voyage ? ` · voyage ${r.voyage}` : ""}`,
    h("div", { class: "kv kpis" }, kv("Buyer", r.buyer || "–"), kv("B/L", r.loaded ? `${n0(r.loaded)} WMT` : "–"),
      kv("Plan", r.plan ? `${n0(r.plan)} WMT` : "–"), kv("Laytime", r.allowed == null ? "–" : `${d1(r.used)} / ${d1(r.allowed)} d`),
      kv(r.over > 0 ? "Demurrage" : "Despatch", r.money == null ? "–" : h("span", { class: r.money < 0 ? "bad" : "good" }, `USD ${n0(Math.abs(r.money))}`)),
      kv("Best day", r.bestDay ? `${n0(r.bestDay)} WMT` : "–")),
    h("h4", {}, "Timeline"),
    h("table", { class: "access cyc" }, h("tr", {}, h("th", {}, "Milestone"), h("th", {}, "When"), h("th", {}, "Elapsed")),
      steps.map(([l, t], i) => h("tr", {}, h("td", {}, l), h("td", {}, t ? fmt(t) : h("span", { class: "muted" }, "not yet")),
        h("td", {}, i && t && steps[i - 1][1] ? `${d1((t - steps[i - 1][1]) / DAY)} d` : "")))),
    h("h4", {}, "Against the season average"),
    h("table", { class: "access cyc" }, h("tr", {}, ...["", "This vessel", "Season average", "Difference"].map((t) => h("th", {}, t))),
      [cmp("Loading rate (WMT/day)", r.rate, f.rate, ""), cmp("Port stay (days)", r.portDays, f.portDays, "", false),
       cmp("Waiting before loading (days)", r.waitDays, f.waitDays, "", false), cmp("Stoppages (hours)", r.stopHours, f.stopHours / (f.n || 1), "", false)]),
    r.stops.length ? h("div", {}, h("h4", {}, "Stoppages"), bars(r.stops.map(([k, v]) => ({ label: V.title(k), value: v })), " h", { height: 130 })) : null,
    h("p", { class: "muted" }, `${r.reports} draft survey report(s) · ${r.trips} LCT trip(s)${r.tripAvg ? ` · ${n0(r.tripAvg)} WMT average a trip` : ""}`),
    h("button", { class: "btn", style: "margin-top:8px", onclick: () => openReport(vesselReport(r, f)) }, "Vessel report (PDF / Excel)"));
}

function rowsFor(rows) {
  return rows.map((r) => [r.vessel, r.shipment, r.buyer || "", day(r.completed), r.loaded, r.plan, r.fill, r.rate, r.cp, r.rateVsCp,
    r.used, r.allowed, r.over, r.money, r.stopHours, r.portDays]);
}
const COLS = [Col("Vessel", 22), Col("Shipment", 14), Col("Buyer", 16), Col("Completed", 12), Col("B/L WMT", 12, "n0", "right"),
  Col("Plan WMT", 12, "n0", "right"), Col("% of plan", 10, "pct", "right"), Col("Rate WMT/day", 13, "n0", "right"),
  Col("CP rate", 10, "n0", "right"), Col("% of CP", 9, "pct", "right"), Col("Laytime used (d)", 13, "n2", "right"),
  Col("Allowed (d)", 11, "n2", "right"), Col("Over / under (d)", 13, "n2", "right"), Col("Dem. (−) / desp. (+) USD", 16, "n0", "right"),
  Col("Stoppages (h)", 12, "n1", "right"), Col("Port stay (d)", 11, "n2", "right")];

function seasonReport(y, rows, f) {
  return { title: "Vessel Performance", subtitle: `Season ${y} · ${f.n} shipment(s) loaded`, landscape: true, dept: "Shipping and Marine Department",
    blocks: [KV(null, [["Shipments loaded", String(f.n), ""], ["Total cargo", `${n0(f.wmt)} WMT`, ""],
      ["Average rate", f.rate ? `${n0(f.rate)} WMT/day` : "–", "cargo ÷ laytime used"],
      ["Shipments on demurrage", `${f.onDem} of ${f.n}`, ""],
      ["Demurrage / despatch", f.money == null ? "–" : `${f.money < 0 ? "−" : "+"} USD ${n0(Math.abs(f.money))}`, "minus is owed"],
      ["Average port stay", f.portDays ? `${n2(f.portDays)} days` : "–", "arrival to sailing"]]),
      Table("Shipment by shipment", COLS, rowsFor(rows)),
      Table("Where the time went", [Col("Cause", 40), Col("Hours", 12, "n1", "right")], V.causes(rows).map(([k, v]) => [V.title(k), v])),
      "Rate is cargo over laytime used, the basis the charter party pays on. Loading, concurrent can tests and barge shifting are working time, not stoppages."],
    signatories: [Sig("Prepared by", "", "Shipment Clerk"), Sig("Checked by", "", "SMD Superintendent"), Sig("Approved by", "", "Operations Manager")],
    status: "draft", stem: `SMD_VesselPerformance_${y}` };
}
function vesselReport(r, f) {
  return { title: "Vessel Performance", subtitle: `${r.vessel} · ${r.shipment}${r.voyage ? ` · voyage ${r.voyage}` : ""}`, landscape: true, dept: "Shipping and Marine Department",
    blocks: [KV(null, [["Vessel", r.vessel, ""], ["Buyer", r.buyer || "–", ""], ["Arrived", r.arrival ? fmt(r.arrival) : "–", ""],
      ["Commenced loading", r.commenced ? fmt(r.commenced) : "–", ""], ["Completed loading", r.completed ? fmt(r.completed) : "–", ""],
      ["Sailed", r.sailed ? fmt(r.sailed) : "–", ""], ["B/L quantity", r.loaded ? `${n0(r.loaded)} WMT` : "–", r.plan ? `plan ${n0(r.plan)} WMT` : ""],
      ["Loading rate", r.rate ? `${n0(r.rate)} WMT/day` : "–", r.cp ? `charter party ${n0(r.cp)}` : ""],
      ["Laytime", r.allowed == null ? "–" : `${n2(r.used)} of ${n2(r.allowed)} days`, r.over == null ? "" : r.over > 0 ? `${n2(r.over)} d on demurrage` : `${n2(-r.over)} d saved`],
      ["Demurrage / despatch", r.money == null ? "–" : `${r.money < 0 ? "−" : "+"} USD ${n0(Math.abs(r.money))}`, ""]]),
      Table("Stoppages", [Col("Cause", 40), Col("Hours", 12, "n1", "right")], r.stops.map(([k, v]) => [V.title(k), v]), ["Total", r.stopHours]),
      Table("Against the season average", [Col("", 30), Col("This vessel", 14, "n1", "right"), Col("Season average", 14, "n1", "right")],
        [["Loading rate (WMT/day)", r.rate, f.rate], ["Port stay (days)", r.portDays, f.portDays],
         ["Waiting before loading (days)", r.waitDays, f.waitDays], ["Stoppages (hours)", r.stopHours, f.n ? f.stopHours / f.n : null]])],
    signatories: [Sig("Prepared by", "", "Shipment Clerk"), Sig("Checked by", "", "SMD Superintendent"), Sig("Approved by", "", "Operations Manager")],
    status: "draft", stem: `SMD_Vessel_${r.vessel.replace(/\W+/g, "_")}_${r.shipment}` };
}

/** The same vessel-against-vessel card for the SMD Dashboard, on the current season. */
export function dashCompare(app) {
  if (!M.canSee("M4")) return null;
  const season = String(app.curSeason());
  const rows = V.season(season);
  if (!rows.length) return null;
  st.season = season;
  const c = compareCard(rows, app);
  c.classList.add("span-all");
  return c;
}
