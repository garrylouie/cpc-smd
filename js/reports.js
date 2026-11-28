// The eight reports, built on the phone from the same data and rules as the desktop (app/reports/builders.py).
// A report is {title, subtitle, landscape, blocks, signatories, status, stem}; blocks are
// KV {kv, title, rows:[[label, value, unit]], fmt:{i:f}, bold:[i]}, Table {table, title, cols:[{t,w,f,a}], rows, total, note}
// or a paragraph string. Date-times are DT values (shown in site time, like the desktop's L()).
import * as S from "./store.js";
import * as M from "./model.js";
import * as Lt from "./laytime.js";
import { local, ms } from "./util.js";

export const LOAD_PORT = "CPC Loreto Loading Anchorage, Dinagat Islands, Surigao, Philippines";
export class DT { constructor(t) { this.t = t; } }
const L = (x) => (x == null ? null : new DT(ms(x)));
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n) => String(n).padStart(2, "0");
export const pyRound = (x) => { const f = Math.floor(x); const d = x - f; return d === 0.5 ? (f % 2 === 0 ? f : f + 1) : Math.round(x); };
export const dhm = (days) => {
  const sign = days < 0 ? "-" : "";
  const m = pyRound(Math.abs(days) * 1440);
  return `${sign}${pad(Math.floor(m / 1440))}d ${pad(Math.floor((m % 1440) / 60))}h ${pad(m % 60)}m`;
};
/** sum like Python's built-in sum() (3.12+: compensated), so totals round the same as on the laptops */
export function psum(xs) {
  let s = 0, c = 0;
  for (const x of xs) { const t = s + x; c += Math.abs(s) >= Math.abs(x) ? (s - t) + x : (x - t) + s; s = t; }
  return s + c;
}
const hm = (hours) => { const m = pyRound(hours * 60); return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; };
const longDate = (t) => { const l = local(t); return `${MONTH[l.m]} ${pad(l.d)}, ${l.y} ${pad(l.H)}${pad(l.M)}H`; };
const shortDT = (t) => { const l = local(t); return `${pad(l.d)}-${MON[l.m]}-${l.y} ${pad(l.H)}${pad(l.M)}H`; };
const hhmm = (t) => { const l = local(t); return `${pad(l.H)}${pad(l.M)}`; };
const title = (s) => String(s || "").replace(/_/g, " ").replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
const txt = (x) => (typeof x === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(x) ? x.replace("T", " ") : x);   // a date kept as text
const cats = () => Object.fromEntries(S.all("activity_category").map((c) => [c.code, c.name]));
const vname = (n) => M.vesselOf(n)?.name || "";
const stem = (n, what) => `${n.shipment_no}_${vname(n).replace(/ /g, "_").replace(/\//g, "-")}_${what}`;
export const KV = (t, rows, fmt = {}, bold = []) => ({ kv: true, title: t, rows, fmt, bold });
export const Col = (t, w = 12, f = "text", a = "") => ({ t, w, f, a });
export const Table = (t, cols, rows, total = null, note = null) => ({ table: true, title: t, cols, rows, total, note });
export const Sig = (caption, name, position) => ({ caption, name, position });

export function signatories() {
  const users = S.all("app_user").filter((u) => u.active);
  const find = (role, words) => {
    const u = users.find((x) => x.role === role) || users.find((x) => words.some((w) => (x.position || "").toLowerCase().includes(w)));
    return u ? u.full_name : "";
  };
  return [Sig("Prepared by", find("smd_superintendent", ["smd superintendent"]), "SMD Superintendent"),
    Sig("Verified by", find("om", ["operations manager"]), "Operations Manager"),
    Sig("Approved by", find("rm", ["resident mine manager", "resident manager"]), "Resident Mine Manager")];
}

// ---------------------------------------------------------------- laytime update
export function laytimeUpdate(nom, rep) {
  const d = M.dailyUpdate(nom, rep);
  const cn = cats();
  const res = d.result;
  const counting = {}, stoppage = {};
  for (const iv of res.intervals) {
    const a = Math.max(iv.from, d.coverage_start), b = Math.min(iv.to, d.coverage_end);
    if (b > a) {
      const hrs = (b - a) / 3600e3;
      counting[iv.category] = (counting[iv.category] || 0) + hrs * iv.factor;
      stoppage[iv.category] = (stoppage[iv.category] || 0) + hrs * (1 - iv.factor);
    }
  }
  const sortRows = (o) => Object.entries(o).sort((x, y) => y[1] - x[1]).filter(([, v]) => v > 1e-9).map(([k, v]) => [`   ${cn[k] || k}`, v, "HRS"]);
  const countRows = sortRows(counting), stopRows = sortRows(stoppage);
  const head = KV(null, [["Report No.", d.report_no, ""], ["Vessel Name", d.vessel, ""], ["Shipment No.", d.shipment_no, ""],
    ["Stowage Plan", d.stowage_plan, "WMT"], ["Laytime Allowed", d.laytime_allowed, "DAYS"], ["Voyage No.", d.voyage_no || "", ""],
    ["Arrival", L(d.arrival), ""], ["Commenced Loading", L(d.commenced_loading), ""], ["Laytime Commenced", L(d.laytime_start), ""]],
    { 0: "n0", 3: "n0", 4: "n4" });
  const cargo = KV(`COVERAGE: ${longDate(d.coverage_start)} – ${longDate(d.coverage_end)}`, [
    ["Cargo Loaded Today", d.loaded_today, "WMT"], ["Previous Loaded", d.previous_loaded, "WMT"], ["Loaded to date", d.loaded_to_date, "WMT"],
    ["Balance Cargo", d.balance, "WMT"], ["Average Cargo Loaded per Calendar Day", d.avg_per_day, "WMT"],
    ["Target Load Before Demurrage", d.target_per_day != null ? d.target_per_day : "ON DEMURRAGE", "WMT"],
    ["Running Calendar Days", d.running_days, "DAYS"]], { 0: "n0", 1: "n0", 2: "n0", 3: "n0", 4: "n0", 5: "n0", 6: "n4" }, [2, 3]);
  const shiftH = (d.coverage_end - d.coverage_start) / 3600e3;
  const usedH = psum(Object.values(counting));
  const stopH = psum(Object.values(stoppage));
  const lay = [["Shift hours", shiftH, "HRS"], ["Time Used Today", usedH, "HRS"], ...countRows, ["Time Stoppage Today", stopH, "HRS"], ...stopRows,
    ["Time Used to date", d.time_used_to_date, "DAYS"], ["Time Remaining", d.time_remaining, "DAYS"]];
  const n = lay.length;
  const fmt = {}; lay.forEach((r, i) => { fmt[i] = "n2"; }); fmt[n - 2] = "n4"; fmt[n - 1] = "n4";
  const blocks = [head, cargo, KV("LAYTIME CALCULATION", lay, fmt, [1, 2 + countRows.length, n - 2, n - 1]),
    KV("BARGE MONITORING", [["Truck Loads Today", d.truckloads_today || 0, "TL"], ["Truck Factor", d.truck_factor ? d.truck_factor : "-", "WMT/TL"],
      ["Truck Loads to date", d.truckloads_to_date || 0, "TL"]], { 0: "n0", 1: "n2", 2: "n0" })];
  if (d.on_demurrage) blocks.push(`Laytime expired ${shortDT(d.expiry_time)} – vessel on demurrage.`);
  const cond = [["Weather", txt(rep.weather)], ["Sea condition", txt(rep.sea_condition)], ["ETC / remarks", txt(rep.etc_remarks)]].filter((x) => x[1]);
  if (cond.length) blocks.push(KV("OPERATIONAL CONDITIONS", cond.map(([a, b]) => [a, b, ""])));
  const l = local(d.as_of);
  return { title: "Laytime Update", subtitle: `as of ${MONTH[l.m]} ${pad(l.d)}, ${l.y} @ ${pad(l.H)}${pad(l.M)}H`, landscape: false, blocks,
    signatories: signatories(), status: rep.status, stem: stem(nom, `Laytime_Update_${pad(rep.report_no)}`) };
}

// ----------------------------------------------------------- laytime computation
function splitLocal(a, b) {                     // split at site-time 0000 and 0800, as the 2026 time sheets do
  const cuts = [];
  const off = 8 * 3600e3;
  let day = Math.floor((a + off) / 864e5) * 864e5 - off;
  while (day < b + 864e5) {
    for (const hh of [0, 8]) { const t = day + hh * 3600e3; if (a < t && t < b) cuts.push(t); }
    day += 864e5;
  }
  const pts = [a, ...cuts.sort((x, y) => x - y), b];
  return pts.slice(0, -1).map((p, i) => [p, pts[i + 1]]);
}

export function laytimeComputation(nom) {
  const events = M.eventsFor(nom.id);
  const [, end] = M.laytimeWindow(nom, events);
  const res = M.laytimeFor(nom);
  const cn = cats();
  const m = (code) => L(M.milestoneTime(events, code));
  const qty = M.cargoQty(nom) || 0;
  const head = KV(null, [["VESSEL / VOYAGE", `${vname(nom)} / ${nom.voyage_no || ""}`, ""], ["Buyer", nom.buyer || "", ""],
    ["LOAD PORT", LOAD_PORT, ""], ["CARGO QUANTITY (WMT)", qty, ""]], { 3: "n0" });
  const mile = KV(null, [["Arrived at Pilot Station", m("arrival_pilot_station"), ""], ["Notice of Readiness Tendered (2nd)", m("nor2_tendered"), ""],
    ["Arrived at Loading Position / Anchored", m("anchored"), ""], ["Laytime Commenced", L(res.laytimeStart), ""],
    ["Notice of Readiness Accepted", m("nor_accepted"), ""], ["Commenced Loading", m("commenced_loading"), ""],
    ["Completed Loading", m("completed_loading"), ""], ["Laytime Completed", end != null ? L(end) : "in progress", ""]]);
  const basis = KV(null, [[nom.bl_qty_wmt ? "BOL Cargo Quantity (WMT)" : "Stowage Plan Quantity (WMT)", qty, ""],
    ["Contractual Load Rate (WMT per day)", nom.cp_load_rate_wmt_day, ""], ["Laytime Allowed (days)", res.allowedDays, ""],
    ["Laytime Allowed (DD:HH:MM)", dhm(res.allowedDays), ""]], { 0: "n0", 1: "n0", 2: "n4" });
  const rows = [];
  let cum = 0;
  for (const iv of res.intervals) {
    splitLocal(iv.from, iv.to).forEach(([a, b], k) => {
      const hrs = (b - a) / 3600e3;
      const cnt = hrs * iv.factor;
      cum += cnt;
      const lb = local(b);
      const desc = iv.description + (k ? " (cont.)" : "") + (iv.afterExpiry ? " [after expiry – counts 100%]" : "");
      rows.push([new DT(a), hhmm(a), lb.H === 0 && lb.M === 0 ? "2400" : hhmm(b), iv.factor, desc, cn[iv.category] || iv.category,
        hm(cnt), dhm(cum / 24), hrs, cnt, hrs - cnt]);
    });
  }
  const el = psum(rows.map((r) => r[8])), ct = psum(rows.map((r) => r[9]));
  const sheetT = Table("TIME SHEET", [Col("Date", 11, "date"), Col("From", 6, "text", "center"), Col("To", 6, "text", "center"),
    Col("% Count", 7, "pct"), Col("Activity", 46), Col("Category", 18), Col("Time Used", 8, "text", "center"),
    Col("Total Time", 12, "text", "center"), Col("Elapsed h", 8, "n2"), Col("Counting h", 8, "n2"), Col("Stoppage h", 8, "n2")], rows,
    ["TOTAL", "", "", null, "", "", hm(ct), dhm(ct / 24), el, ct, el - ct]);
  const dem = nom.dem_rate_usd_day || 0, dp = nom.despatch_pct || 0.5;
  const result = KV("RESULT", [["Laytime Allowed", res.allowedDays, `days (${dhm(res.allowedDays)})`],
    ["Actual Time Used", res.usedDays, `days (${dhm(res.usedDays)})`], ["TIME SAVED", res.savedDays, "days"], ["TIME LOST", res.lostDays, "days"],
    ["Demurrage rate", dem, "USD per day pro rata"], ["Despatch rate (50% of demurrage)", dem * dp, "USD per day pro rata"],
    [res.savedDays > 0 ? "DESPATCH EARNED" : "DEMURRAGE PAYABLE", res.savedDays > 0 ? res.despatchUsd : res.demurrageUsd, "USD"]],
    { 0: "n4", 1: "n4", 2: "n4", 3: "n4", 4: "n2", 5: "n2", 6: "n2" }, [2, 3, 6]);
  const blocks = [head, mile, basis, sheetT, result];
  if (res.expiryTime != null) blocks.push(`Laytime expired ${shortDT(res.expiryTime)}. No deductions after expiry.`);
  const reps = M.reportsFor(nom.id);
  const r = reps[reps.length - 1];
  if (r && (r.weather || r.sea_condition || r.etc_remarks)) {
    blocks.push(KV("OPERATIONAL CONDITIONS / FORECAST", [["Weather Condition", txt(r.weather) || "", ""], ["Sea Condition", txt(r.sea_condition) || "", ""],
      ["ETC/D", txt(r.etc_remarks) || "", ""]]));
  }
  blocks.push("Operational record of actual events (CPC-DIN). The official Statement of Facts is issued separately.");
  return { title: "Laytime Computation", subtitle: `${nom.shipment_no} – ${vname(nom)}`, landscape: true, blocks,
    signatories: signatories(), status: nom.status, stem: stem(nom, "Laytime_Computation") };
}

// ----------------------------------------------------------------- draft survey
export function draftSurvey(nom) {
  const plan = M.cargoQty(nom) || 0;
  const rows = [];
  let prev = 0;
  for (const r of M.reportsFor(nom.id)) {
    const d = M.dailyUpdate(nom, r);
    const toDate = prev + (r.loaded_today_wmt || 0);
    const tl = d.truckloads_today;
    const a = local(d.coverage_start), b = local(ms(r.survey_as_of));
    rows.push([r.report_no, `${MON[a.m]} ${pad(a.d)} – ${MON[b.m]} ${pad(b.d)}, ${b.y}`, L(r.survey_as_of), r.loaded_today_wmt, prev, toDate,
      plan - toDate, tl || null, tl ? r.loaded_today_wmt / tl : "-", plan ? toDate / plan : 0]);
    prev = toDate;
  }
  const t = Table(null, [Col("Report No.", 8, "int", "center"), Col("Report Period", 24), Col("Survey As Of", 18, "dt"),
    Col("Loaded Today (WMT)", 12, "n0"), Col("Previous (WMT)", 12, "n0"), Col("Loaded To Date (WMT)", 13, "n0"), Col("Balance (WMT)", 12, "n0"),
    Col("Truckloads", 10, "n0"), Col("Truck Factor", 10, "n2"), Col("% of Plan Loaded", 10, "pct")], rows,
    ["TOTAL", "", "", prev, null, prev, plan - prev, psum(rows.map((r) => r[7] || 0)), null, plan ? prev / plan : 0]);
  return { title: "Daily Draft Survey Tonnage", subtitle: `${vname(nom)} — VOY. NO. ${nom.voyage_no || ""}`, landscape: true,
    blocks: [`${LOAD_PORT}. Plan / final quantity: ${Math.round(plan).toLocaleString("en-US")} WMT` + (nom.bl_qty_wmt ? " (BL)" : " (stowage plan)"), t],
    signatories: signatories(), status: nom.status, stem: stem(nom, "Draft_Survey") };
}

// ------------------------------------------------------------ despatch worksheet
export function despatchWorksheet(season, fx = null) {
  const noms = S.live("nomination").filter((n) => n.season === season).sort((a, b) => String(a.shipment_no).localeCompare(b.shipment_no));
  const rows = [];
  const tot = { qty: 0, desp: 0, dem: 0, net: 0 };
  for (const n of noms) {
    const [start, end] = M.laytimeWindow(n, M.eventsFor(n.id));
    if (end == null) continue;
    const r = M.laytimeFor(n);
    const net = r.despatchUsd - r.demurrageUsd;
    rows.push([n.shipment_no, vname(n), n.voyage_no, L(start), L(end), M.cargoQty(n), n.cp_load_rate_wmt_day, r.allowedDays, r.usedDays,
      r.savedDays, r.lostDays, n.dem_rate_usd_day, n.dem_rate_usd_day * n.despatch_pct, r.despatchUsd, r.demurrageUsd, net,
      fx ? net * fx : null, dhm(r.savedDays), title(n.status)]);
    tot.qty += M.cargoQty(n) || 0; tot.desp += r.despatchUsd; tot.dem += r.demurrageUsd; tot.net += net;
  }
  const cols = [Col("No.", 6), Col("Vessel", 16), Col("Voyage", 7), Col("Laytime Commenced", 11, "dt"), Col("Laytime Completed", 11, "dt"),
    Col("BL Qty (WMT)", 9, "n0"), Col("C/P Rate", 7, "n0"), Col("Allowed (d)", 8, "n4"), Col("Used (d)", 8, "n4"), Col("Saved (d)", 8, "n4"),
    Col("Lost (d)", 8, "n4"), Col("Dem Rate USD/d", 9, "n0"), Col("Desp Rate USD/d", 9, "n0"), Col("Despatch USD", 11, "n2"),
    Col("Demurrage USD", 10, "n2"), Col("Net Despatch USD", 11, "n2"), Col("Net PHP", 13, "n0"), Col("Saved d hh:mm", 11, "text", "center"), Col("Status", 7)];
  const t = Table(null, cols, rows, ["TOTAL", "", "", null, null, tot.qty, null, null, null, null, null, null, null, tot.desp, tot.dem, tot.net,
    fx ? tot.net * fx : null, "", ""], "Despatch = 50% of demurrage rate × all time saved. No deductions after laytime expiry."
    + (fx ? ` FX: PHP ${fx.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} per USD.` : ""));
  return { title: `${season} Despatch Worksheet`, subtitle: "Completed shipments", landscape: true, blocks: [t], signatories: signatories(),
    status: rows.length && rows.every((r) => r[r.length - 1] === "Locked") ? "approved" : "draft", stem: `${season}_Despatch_Worksheet` };
}

// ------------------------------------------------------------------ LCT trip log
export function lctTripLog(nom) {
  const trips = S.live("lct_trip").filter((t) => t.nomination_id === nom.id)
    .sort((a, b) => ((ms(a.loading_start) ?? -Infinity) - (ms(b.loading_start) ?? -Infinity)) || String(a.trip_date).localeCompare(String(b.trip_date)));
  // one truckload column per contractor that loaded on this shipment
  const ids = [...new Set(trips.flatMap((t) => Object.keys(M.contractorLoads(t))))]
    .sort((a, b) => (S.get("contractor", a)?.name || "").localeCompare(S.get("contractor", b)?.name || ""));
  const rows = trips.map((t, i) => {
    const m = M.tripMetrics(t);
    const cl = M.contractorLoads(t);
    return [i + 1, t.trip_ticket_no, S.get("craft", t.craft_id)?.name || "", t.tl_cpc, ...ids.map((c) => cl[c] || null), M.tlTotal(t), L(t.arrival_causeway),
      L(t.loading_start), L(t.loading_end), m.loading_h, L(t.departure_causeway), L(t.alongside_mv), m.travel_out_h, L(t.unloading_start),
      L(t.unloading_end), m.unloading_h, L(t.cast_off), m.cycle_h, m.index_cycle_h ?? null, m.variance_h ?? null];
  });
  const nC = ids.length;
  const cyc = rows.map((r) => r[16 + nC]).filter((x) => x != null);
  const t = Table(null, [Col("Seq", 5, "int", "center"), Col("Ticket", 8), Col("LCT/TnB", 14), Col("CPC", 6, "n0"),
    ...ids.map((c) => Col(S.get("contractor", c)?.name || "Contractor", 7, "n0")), Col("TL", 6, "n0"), Col("Arrival", 12, "dt"), Col("Loading Start", 12, "dt"), Col("Loading End", 12, "dt"), Col("Load h", 7, "n2"),
    Col("Causeway Departure", 12, "dt"), Col("Vessel Alongside", 12, "dt"), Col("To MV h", 7, "n2"), Col("Start Unloading", 12, "dt"),
    Col("End Unloading", 12, "dt"), Col("Unload h", 7, "n2"), Col("Cast Off", 12, "dt"), Col("Cycle h", 7, "n2"), Col("Index h", 7, "n2"),
    Col("Var h", 7, "n2")], rows, ["", "", "TOTAL", ...Array.from({ length: nC + 2 }, (_, k) => psum(rows.map((r) => r[3 + k] || 0))),
    ...Array(11).fill(null), cyc.length ? psum(cyc) / cyc.length : null, null, null],
    "Cycle = loading + causeway→vessel + unloading + vessel→causeway. Total row shows average cycle." +
    ids.map((c, k) => { const ct = S.get("contractor", c); const n = psum(rows.map((r) => r[4 + k] || 0));
      return ct?.rate_php_per_tl ? ` ${ct.name}: ${n} TL × PHP ${ct.rate_php_per_tl.toLocaleString("en-US", { minimumFractionDigits: 2 })} = PHP ${(n * ct.rate_php_per_tl).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.` : ""; }).join(""));
  return { title: "LCT / TnB Movements", subtitle: `${nom.shipment_no} – ${vname(nom)}`, landscape: true, blocks: [t],
    signatories: signatories(), status: nom.status, stem: stem(nom, "LCT_Trip_Log") };
}

// ----------------------------------------------------------------------- shifts
const fmtLocal = (x) => (x ? shortDT(ms(x)) : "");
export function turnover(tr) {
  const ws = S.get("work_shift", tr.work_shift_id);
  const nom = tr.nomination_id ? S.get("nomination", tr.nomination_id) : null;
  const prep = S.get("app_user", tr.prepared_by);
  const ack = tr.acknowledged_by ? S.get("app_user", tr.acknowledged_by) : null;
  const blocks = [KV(null, [["Shift", M.shiftLabel(ws), ""], ["Vessel / work area", nom ? M.nomShort(nom) : "Port / causeway", ""],
    ["Prepared by (outgoing)", `${prep ? prep.full_name : ""}  ${fmtLocal(tr.prepared_at)}`, ""],
    ["Acknowledged by (incoming)", ack ? `${ack.full_name}  ${fmtLocal(tr.acknowledged_at)}` : "NOT YET ACKNOWLEDGED", ""],
    ["Cargo this shift (est.)", tr.cargo_this_shift_wmt || 0, "WMT"], ["Cargo to date", tr.cargo_to_date_wmt || 0, "WMT"]], { 4: "n0", 5: "n0" })];
  for (const [t, txt] of [["VESSEL STATUS AT HANDOVER", tr.vessel_status], ["LCT / BARGE STATUS", tr.lct_status],
    ["DELAYS & STOPPAGES THIS SHIFT", tr.delays_summary], ["WEATHER & SEA", tr.weather_sea], ["EQUIPMENT / VESSEL GEAR ISSUES", tr.equipment_issues],
    ["SAFETY & ENVIRONMENT", tr.safety_environment], ["PENDING INSTRUCTIONS FOR INCOMING SHIFT", tr.pending_instructions],
    ["ATTENDANCE", tr.attendance_summary]]) { blocks.push(KV(t, [])); blocks.push(txt || "—"); }
  return { title: "Shift Turnover Report", subtitle: M.shiftLabel(ws), landscape: false, blocks,
    signatories: [Sig("Prepared by", prep ? prep.full_name : "", "SDM Supervisor / Foreman (outgoing)"),
      Sig("Received by", ack ? ack.full_name : "", "SDM Supervisor / Foreman (incoming)")],
    status: tr.status, stem: `Turnover_${ws.shift_date.replace(/-/g, "")}_${ws.shift}` };
}

export function attendance(ws) {
  const all = S.live("shift_attendance").filter((a) => a.work_shift_id === ws.id);
  const blocks = [];
  for (const [grp, t] of [["stevedore", "STEVEDORES"], ["smd_staff", "SMD STAFF"]]) {
    const rs = all.map((a) => [a, S.get("personnel", a.personnel_id)]).filter(([, p]) => p && p.grp === grp)
      .sort(([, p], [, q]) => (p.position.localeCompare(q.position)) || p.full_name.localeCompare(q.full_name));
    if (!rs.length) continue;
    const rows = rs.map(([a, p], i) => [i + 1, p.full_name, p.position, p.employer || "", title(a.attendance),
      a.time_in ? hhmm(ms(a.time_in)) : "", a.time_out ? hhmm(ms(a.time_out)) : "", a.hatch_gang || "", a.remarks || "", ""]);
    const present = rs.filter(([a]) => M.PRESENT.includes(a.attendance)).length;
    blocks.push(Table(`${t} – ${present} present of ${rs.length}`, [Col("No.", 5, "int", "center"), Col("Name", 24), Col("Position", 16),
      Col("Employer", 14), Col("Status", 9), Col("In", 6, "text", "center"), Col("Out", 6, "text", "center"), Col("Hatch / Gang", 10),
      Col("Remarks", 16), Col("Signature", 14)], rows));
  }
  if (!blocks.length) blocks.push("No attendance recorded for this shift.");
  return { title: "Shift Attendance", subtitle: M.shiftLabel(ws), landscape: false, blocks,
    signatories: [signatories()[0], Sig("Checked by", "", "SDM Supervisor / Foreman")], status: ws.status,
    stem: `Attendance_${ws.shift_date.replace(/-/g, "")}_${ws.shift}` };
}

// ------------------------------------------------------------- vessel assessment
export function vesselAssessment(v) {
  const rows = M.vesselAssessment(v.id);
  const t = Table(null, [Col("Shipment", 10), Col("Cargo WMT", 10, "n0"), Col("Allowed d", 9, "n4"), Col("Used d", 9, "n4"), Col("Saved d", 9, "n4"),
    Col("Lost d", 9, "n4"), Col("Despatch USD", 11, "n2"), Col("Demurrage USD", 11, "n2"), Col("Rate achieved WMT/d", 11, "n0"),
    Col("C/P rate", 8, "n0"), Col("Deduction h", 9, "n2"), Col("Crane breakdown h", 9, "n2")],
    rows.map((r) => [r.shipment_no, r.cargo, r.allowed, r.used, r.saved, r.lost, r.despatch, r.demurrage, r.rate_achieved, r.cp_rate,
      psum(Object.values(r.deduction_h)), r.crane_breakdown_h]));
  const s = (x) => (x == null ? "" : String(x));
  const f = (x) => (x == null ? "" : Number.isInteger(x) ? x.toFixed(1) : String(x));      // float columns print like Python (30.0)
  const part = KV("SHIP PARTICULARS", [["Vessel / IMO", `${v.name} / ${v.imo_no}`, ""],
    ["Type / Flag / Built", `${s(v.vessel_type)} / ${s(v.flag)} / ${s(v.year_built)}`, ""],
    ["DWT / Summer draft", `${f(v.dwt_mt)} MT / ${f(v.summer_draft_m)} m`, ""], ["Holds / Hatches", `${s(v.holds)} / ${s(v.hatches)}`, ""],
    ["Cranes", `${s(v.cranes_no)} × ${f(v.crane_swl_t)} t`, ""], ["Grabs", `${s(v.grabs_no)} × ${f(v.grab_cbm)} m³ ${s(v.grab_type)}`, ""]]);
  return { title: "Vessel Assessment", subtitle: `${v.name} (IMO ${v.imo_no})`, landscape: true,
    blocks: [part, rows.length ? t : "No completed shipments on record for this vessel."], signatories: signatories(), status: "draft",
    stem: `Vessel_Assessment_${v.imo_no}` };
}

// --------------------------------------------------------------- vessel list (all vessels on record)
export function vesselList() {
  const noms = S.live("nomination");
  const vs = S.live("vessel").sort((a, b) => a.name.localeCompare(b.name));
  const f1 = (x) => (x == null ? null : Number(x));
  const rows = vs.map((v, i) => {
    const ns = noms.filter((n) => n.vessel_id === v.id).sort((a, b) => (a.season - b.season) || String(a.shipment_no).localeCompare(b.shipment_no));
    const done = ns.filter((n) => M.laytimeWindow(n, M.eventsFor(n.id))[1] != null);
    return [i + 1, v.name, M.imoValid(v.imo_no) ? v.imo_no : "not recorded", v.vessel_type || "", v.flag || "", v.year_built ?? null,
      f1(v.dwt_mt), f1(v.summer_draft_m), f1(v.loa_m), f1(v.beam_m), v.holds != null || v.hatches != null ? `${v.holds ?? "–"} / ${v.hatches ?? "–"}` : "",
      v.cranes_no != null ? `${v.cranes_no} × ${v.crane_swl_t ?? "–"} t` : "", v.grabs_no != null ? `${v.grabs_no} × ${v.grab_cbm ?? "–"} m³` : "",
      ns.length, done.length, ns.map((n) => `${n.shipment_no}/${String(n.season).slice(2)}`).join(", ")];
  });
  const t = Table(null, [Col("No.", 4, "int", "center"), Col("Vessel", 16), Col("IMO", 8), Col("Type", 10), Col("Flag", 8), Col("Built", 5, "int", "center"),
    Col("DWT (MT)", 8, "n0"), Col("Summer draft (m)", 7, "n2"), Col("LOA (m)", 6, "n2"), Col("Beam (m)", 6, "n2"), Col("Holds / hatches", 7, "text", "center"),
    Col("Cranes", 9, "text", "center"), Col("Grabs", 9, "text", "center"), Col("Shipments", 6, "int", "center"), Col("Completed", 6, "int", "center"),
    Col("Shipment nos.", 16)], rows, ["", `${rows.length} vessels`, "", "", "", null, null, null, null, null, "", "", "",
    psum(rows.map((r) => r[13])), psum(rows.map((r) => r[14])), ""]);
  return { title: "Vessel List", subtitle: `Vessels on record as of ${shortDT(Date.now())}`, landscape: true,
    blocks: [t, "Shipment nos. are shown as SHxx/yy (season). IMO 'not recorded' = placeholder from the 2026 import – enter the real IMO in the nomination."],
    signatories: signatories(), status: "draft", stem: "Vessel_List" };
}

// ------------------------------------------------- completed shipments: loading performance and laytime
export function shipmentSummary(season = null) {
  const noms = S.live("nomination").filter((n) => season == null || n.season === season)
    .sort((a, b) => (a.season - b.season) || String(a.shipment_no).localeCompare(b.shipment_no));
  const perf = [], lay = [];
  const T = { qty: 0, used: 0, saved: 0, lost: 0, desp: 0, dem: 0, net: 0, loadDays: 0, wx: 0, oth: 0, tl: 0, qtyLoad: 0, qtyTl: 0 };
  let k = 0;
  const statuses = [];
  for (const n of noms) {
    const ev = M.eventsFor(n.id);
    const [start, end] = M.laytimeWindow(n, ev);
    if (end == null) continue;
    k++;
    const r = M.laytimeFor(n);
    const qty = M.cargoQty(n) || 0;
    const stop = (c) => (r.hoursByCategory[c] || 0) - (r.countedHoursByCategory[c] || 0);
    const wx = psum(["rain", "swell", "rain_swell"].map(stop));
    const all = psum(Object.keys(r.hoursByCategory).map(stop));
    const cl = M.milestoneTime(ev, "commenced_loading"), co = M.milestoneTime(ev, "completed_loading");
    const loadDays = cl != null && co != null ? (co - cl) / 864e5 : null;
    const reps = M.reportsFor(n.id);
    const tl = psum(reps.map((x) => x.truckloads_today || 0)) || psum(M.tripsFor(n.id).map(M.tlTotal));
    const net = r.despatchUsd - r.demurrageUsd;
    const no = season == null ? `${n.shipment_no}/${String(n.season).slice(2)}` : n.shipment_no;
    perf.push([no, vname(n), n.voyage_no || "", n.buyer || "", L(M.milestoneTime(ev, "arrival_pilot_station")), L(M.milestoneTime(ev, "nor2_tendered")),
      L(cl), L(co), qty, n.bl_qty_wmt ? "BL" : "Plan", loadDays, loadDays ? qty / loadDays : null, r.usedDays ? qty / r.usedDays : null,
      n.cp_load_rate_wmt_day, wx, all - wx, tl || null, tl ? qty / tl : null]);
    lay.push([no, vname(n), L(start), L(end), r.allowedDays, r.usedDays, r.savedDays, r.lostDays, dhm(r.savedDays > 0 ? r.savedDays : -r.lostDays),
      n.dem_rate_usd_day, n.dem_rate_usd_day * n.despatch_pct, n.can_test_factor, r.despatchUsd, r.demurrageUsd, net, title(n.status)]);
    statuses.push(n.status);
    T.qty += qty; T.used += r.usedDays; T.saved += r.savedDays; T.lost += r.lostDays; T.desp += r.despatchUsd; T.dem += r.demurrageUsd;
    T.net += net; T.loadDays += loadDays || 0; T.wx += wx; T.oth += all - wx; T.tl += tl || 0;
    if (loadDays) T.qtyLoad += qty;                    // averages only over shipments that have the figure
    if (tl) T.qtyTl += qty;
  }
  const scope = season == null ? "All seasons" : `Season ${season}`;
  const tPerf = Table("LOADING PERFORMANCE", [Col("Shipment", 7), Col("Vessel", 14), Col("Voyage", 6), Col("Buyer", 9), Col("Arrived pilot stn", 10, "dt"),
    Col("NOR 2 tendered", 10, "dt"), Col("Commenced loading", 10, "dt"), Col("Completed loading", 10, "dt"), Col("Cargo (WMT)", 8, "n0"), Col("Basis", 4, "text", "center"),
    Col("Loading days", 6, "n2"), Col("Gross rate WMT/d", 8, "n0"), Col("Rate on laytime WMT/d", 8, "n0"), Col("C/P rate WMT/d", 7, "n0"),
    Col("Weather stop h", 7, "n1"), Col("Other stop h", 7, "n1"), Col("Truck-loads", 6, "n0"), Col("WMT / TL", 6, "n2")], perf,
    ["TOTAL", `${k} shipment(s)`, "", "", null, null, null, null, T.qty, "", T.loadDays, T.loadDays ? T.qtyLoad / T.loadDays : null, T.used ? T.qty / T.used : null,
      null, T.wx, T.oth, T.tl || null, T.tl ? T.qtyTl / T.tl : null],
    "Gross rate = cargo ÷ (completed − commenced loading). Rate on laytime = cargo ÷ laytime used. Stoppage hours are the non-counting part of each category. " +
    "Total-row rates average only the shipments that have the figure.");
  const tLay = Table("LAYTIME, DESPATCH & DEMURRAGE", [Col("Shipment", 7), Col("Vessel", 14), Col("Laytime commenced", 10, "dt"), Col("Laytime completed", 10, "dt"),
    Col("Allowed (d)", 7, "n4"), Col("Used (d)", 7, "n4"), Col("Saved (d)", 7, "n4"), Col("Lost (d)", 7, "n4"), Col("Saved / lost d hh:mm", 9, "text", "center"),
    Col("Dem rate USD/d", 7, "n0"), Col("Desp rate USD/d", 7, "n0"), Col("Can test", 5, "pct"), Col("Despatch USD", 9, "n2"), Col("Demurrage USD", 9, "n2"),
    Col("Net USD", 9, "n2"), Col("Status", 6)], lay,
    ["TOTAL", "", null, null, null, T.used, T.saved, T.lost, "", null, null, null, T.desp, T.dem, T.net, ""],
    "Despatch = 50% of the demurrage rate × all time saved. No deductions after laytime expiry.");
  return { title: "Completed Shipments Summary", subtitle: scope, landscape: true,
    blocks: k ? [tPerf, tLay] : [`No completed shipments in ${scope.toLowerCase()}.`], signatories: signatories(),
    status: statuses.length && statuses.every((x) => ["approved", "locked"].includes(x)) ? "approved" : "draft",
    stem: season == null ? "Completed_Shipments_All" : `${season}_Completed_Shipments` };
}

export const watermark = (rep) => (["approved", "locked"].includes(rep.status) ? "" : "DRAFT – NOT APPROVED");
export { Lt };
