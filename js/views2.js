// Screens added for full desktop parity: M0 nominations, M2 draft survey, reports, master data,
// users & roles, audit trail. What each person can do follows their role (same role table as the laptops).
import * as S from "./store.js";
import * as M from "./model.js";
import * as R from "./reports.js";
import * as A from "./alerts.js";
import * as P from "./mpd.js";
import * as HR from "./hra.js";
import { toHtml, toPdf, toXlsx, deliver } from "./rwriter.js";
import { importBar } from "./imports.js";
import { editGrid, listBar, filterRows } from "./grid.js";
import { formSheet } from "./forms.js";
import { Offline } from "./cloud.js";
import { h, sheet, toast, confirm, ask, field, select, card, chip, statusChip } from "./ui.js";
import { currentShiftKey, fmt, fmtDate, fromLocal, iso, local, ms, n0, n2, n4, pct, toInput, dhm } from "./util.js";

const cap = (s) => (s || "").replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
const kvRow = (k, v) => h("div", { class: "kvr" }, h("span", {}, k), h("b", {}, v ?? "–"));
const needNom = (root, app) => {
  if (app.nom()) return false;
  root.append(card(null, h("p", { class: "empty" }, "Choose a shipment at the top first.")));
  return true;
};
const notEditable = (row) => toast(M.isImported(row) ? "Imported 2026 records can only be changed by Admin." : row.status === "locked" ? "This record is locked. Ask OM / RM to unlock it for correction."
  : "This record is " + row.status + ". Ask the reviewer to return it to draft.", "bad");

// ================================================================ reports: preview + files
export async function openReport(rep) {
  for (;;) {
    const v = await sheet(rep.title, h("div", { class: "paperwrap", html: toHtml(rep) }),
      [{ label: "Close", value: null }, { label: "Excel", value: "xlsx" }, { label: "PDF", kind: "primary", value: "pdf" }], { width: rep.landscape ? 1100 : 860 });
    if (!v) return;
    try {
      toast(v === "pdf" ? "Making the PDF…" : "Making the Excel file…");
      const blob = v === "pdf" ? await toPdf(rep) : await toXlsx(rep);
      const how = await deliver(blob, `${rep.stem}.${v}`);
      if (how !== "cancelled") toast(how === "shared" ? "File shared" : `Saved ${rep.stem}.${v} to Downloads`, "good");
    } catch (e) {
      console.error(e);
      toast(e.message || String(e), "bad");
    }
  }
}

// ================================================================ M0 nominations
function nomFields() {
  const S1 = "Shipment & cargo", P = "Vessel", C = "Commercial / laytime";
  return [
    { k: "shipment_no", label: "Shipment no.", req: true, section: S1, ph: "e.g. SH01" },
    { k: "season", label: "Season", type: "int", req: true, dflt: () => noms.season || local(Date.now()).y, section: S1 },
    { k: "voyage_no", label: "Voyage no.", section: S1 }, { k: "buyer", label: "Buyer", section: S1 },
    { k: "nomination_date", label: "Nomination date", type: "date", section: S1 },
    { k: "state", label: "Status", type: "choice", req: true, opts: M.STATES.map((s) => [s, cap(s)]), dflt: "nominated", section: S1 },
    { k: "eta", label: "ETA CPC loading anchorage", type: "dt", section: S1 },
    { k: "max_intake_mt", label: "Max cargo intake (MT)", type: "float", section: S1, hint: "Subject to master's final stowage plan" },
    { k: "stowage_plan_wmt", label: "Stowage plan (WMT)", type: "float", section: S1 },
    { k: "bl_qty_wmt", label: "BL quantity (WMT, final)", type: "float", section: S1 },
    { k: "vessel_id", label: "Vessel (enrolled in Master data → Vessels)", type: "choice", req: true, section: P,
      opts: () => S.live("vessel").filter((v) => v.active !== false).sort((a, b) => (a.name || "").localeCompare(b.name || ""))
        .map((v) => [v.id, `${v.name} · IMO ${v.imo_no}${v.vessel_state === "not_accepted" ? " – NOT ACCEPTED" : v.vessel_state === "review" ? " – for review" : ""}`]),
      hint: "Particulars come from the vessel record and are kept with this voyage" },
    { k: "cp_load_rate_wmt_day", label: "C/P load rate (WMT/day)", type: "float", req: true, section: C },
    { k: "dem_rate_usd_day", label: "Demurrage rate (USD PDPR)", type: "float", req: true, section: C },
    { k: "can_test_factor", label: "Can test count factor (per contract)", type: "float", req: true, dflt: 0.25, section: C, hint: "0.25 = can test counts 25%" },
    { k: "grace_hours", label: "Grace after 2nd NOR (h)", type: "float", req: true, dflt: 12, section: C },
    { k: "laytime_start_override", label: "Agreed laytime start (if later)", type: "dt", section: C, hint: "Only if agreed by all parties" },
    { k: "laytime_start_override_reason", label: "Reason / agreement ref.", type: "textarea", section: C },
    { k: "laytime_end_override", label: "Laytime end (if not completed loading)", type: "dt", section: C },
  ];
}

export function noms(root, app) {
  const all = M.nominations();
  const seasons = [...new Set([local(Date.now()).y, ...all.map((n) => n.season)])].sort((a, b) => b - a);
  if (!noms.season) noms.season = app.nom()?.season || seasons[0];
  root.append(h("div", { class: "seg", style: "margin:8px 0" }, seasons.slice(0, 4).map((s) =>
    h("button", { class: noms.season === s ? "on" : "", onclick: () => { noms.season = s; app.refresh(); } }, String(s)))));
  const list = h("div", { class: "list cols" });
  const ofSeason = all.filter((x) => x.season === noms.season).sort((a, b) => String(a.shipment_no).localeCompare(b.shipment_no));
  for (const n of [...ofSeason.filter((x) => x.state !== "cancelled"), ...ofSeason.filter((x) => x.state === "cancelled")]) {
    if (n.state === "cancelled" && !list.querySelector(".daygroup")) list.append(h("div", { class: "daygroup span-all" }, "Cancelled (not counted)"));
    list.append(h("div", { class: "item tap", onclick: () => nomSheet(app, n) },
      h("div", { class: "row1" }, h("span", { class: "t" }, M.nomShort(n)), chip(cap(n.state))),
      h("div", { class: "muted" }, [n.eta ? `ETA ${fmt(n.eta)}` : null, `${n0(M.cargoQty(n))} WMT`, n.voyage_no ? `Voy ${n.voyage_no}` : null].filter(Boolean).join(" · ")),
      h("div", {}, statusChip(n.status), n.migrated ? [" ", chip(M.isAdmin() ? "2026 · Admin can edit" : "2026 · Admin edits only")] : null)));
  }
  if (!list.childNodes.length) list.append(h("div", { class: "empty" }, `No nominations for ${noms.season}.`));
  root.append(list);
  if (M.canEdit("M0")) root.append(h("button", { class: "fab", "aria-label": "New nomination", onclick: () => editNomination(app, null) }, "+"));
}

async function nomSheet(app, n) {
  const v = M.vesselOf(n) || {};
  const r = M.laytimeFor(n);
  const etas = M.etaHistory(n.id);
  const body = h("div", {},
    h("div", { class: "kvlist" }, kvRow("Vessel", `${v.name || ""} (IMO ${v.imo_no || "–"})`), kvRow("Status", cap(n.state)),
      kvRow("Record", M.STATUS_LABEL[n.status]), kvRow("Voyage / buyer", `${n.voyage_no || "–"} / ${n.buyer || "–"}`),
      kvRow("ETA", n.eta ? fmt(n.eta) : "–"), kvRow("Cargo", `${n0(M.cargoQty(n))} WMT ${n.bl_qty_wmt ? "(BL)" : "(stowage plan)"}`),
      kvRow("C/P load rate", `${n0(n.cp_load_rate_wmt_day)} WMT/day`), kvRow("Demurrage", `USD ${n0(n.dem_rate_usd_day)} PDPR`),
      kvRow("Can test counts", pct(n.can_test_factor)), kvRow("Laytime allowed", `${n4(r.allowedDays)} d`),
      kvRow("Cranes / grabs", `${v.cranes_no ?? "–"} × ${v.crane_swl_t ?? "–"} t / ${v.grabs_no ?? "–"} × ${v.grab_cbm ?? "–"} m³`)),
    etas.length ? h("div", {}, h("div", { class: "daygroup" }, "ETA history"),
      etas.map((e) => h("div", { class: "muted" }, `${fmt(e.eta)} · received ${fmt(e.received_at)}${e.source ? " · " + e.source : ""}`))) : null);
  const canEd = M.canEdit("M0");
  const act = await sheet(M.nomShort(n), body, [...(M.canDelete() ? [{ label: "Delete", kind: "danger", value: "del" }] : []),
    { label: "Assessment", value: "assess" }, { label: "Open", value: "open" }, ...(canEd ? [{ label: "Edit", kind: "primary", value: "edit" }] : [])]);
  if (act === "del") return deleteNomination(app, n);
  if (act === "open") { app.pick(n.id); app.go("home"); }
  if (act === "assess") assessmentSheet(v);
  if (act === "edit") { if (!M.canChange(n)) return notEditable(n); editNomination(app, n); }
}

export async function editNomination(app, n) {
  if (!S.live("vessel").some((v) => v.active !== false)) {
    const go = await confirm("Enrol the vessel first", "A vessel is nominated from Master data → Vessels. Enrol it there with its IMO number and particulars.", "Open Vessels");
    if (go) { master.tab = "vessel"; app.go("master"); }
    return;
  }
  const vals = n ? { ...n } : {};
  const res = await formSheet(n ? `Edit ${n.shipment_no}` : "New nomination", nomFields(), vals, {
    validate: (x) => {
      const e = [];
      const v = S.get("vessel", x.vessel_id);
      if (!v) e.push("Choose the vessel (enrol it first in Master data → Vessels).");
      else if (v.vessel_state === "not_accepted" && (!n || n.vessel_id !== v.id)) e.push(`${v.name} is not accepted for nomination: ${v.accept_remarks || "see the vessel record"}.`);
      if (x.can_test_factor != null && !(x.can_test_factor >= 0 && x.can_test_factor <= 1)) e.push("Can test factor must be between 0 and 1.");
      if (x.laytime_start_override && !x.laytime_start_override_reason) e.push("Give the reason / agreement for the agreed laytime start.");
      if (S.live("nomination").some((o) => o.shipment_no === x.shipment_no && o.season === x.season && (!n || o.id !== n.id)))
        e.push(`Shipment ${x.shipment_no} already exists in ${x.season}.`);
      return e;
    },
  });
  if (!res || res.action !== "ok") return;
  const saved = await M.saveNomination(n, res.values);
  toast(n ? "Nomination saved" : "Nomination added", "good");
  if (!n) app.pick(saved.id);
  app.refresh(true);
}

/** reason box for every delete (kept in the audit trail) */
export async function deleteReason(title, text) {
  const r = await formSheet(title, [{ k: "reason", label: "Reason for delete (kept in the audit trail)", type: "textarea", req: true }], {},
    { intro: h("p", { class: "muted" }, text), okLabel: "Delete" });
  return r?.action === "ok" ? r.values.reason : null;
}
const TABLE_NAME = { sof_event: "SOF event", draft_survey_report: "draft survey / daily update", lct_trip: "LCT / barge trip", lct_trip_load: "LCT load",
  vessel_position: "anchorage position", turnover_report: "turnover report", shift_attendance: "attendance", nomination: "nomination", trip_ticket: "trip ticket",
  shift_lineup: "line-up", shift_log: "shift log", unit_status: "unit status", work_order: "work order", fuel_move: "fuel move", fuel_dip: "dip",
  smr_reading: "SMR reading", stock_pile: "stockpile", equipment_unit: "equipment unit", mine_block: "mining area", mine_area: "tenement", rain_gauge: "rain gauge", ticket_booklet: "booklet", reclaim_instruction: "reclaim instruction" };
const usedText = (used) => used.map(([t, k]) => `${k} ${TABLE_NAME[t] || t.replace(/_/g, " ")}${k > 1 ? "s" : ""}`).join(", ");
async function deleteNomination(app, n) {
  const used = M.usedBy(n.id, ["nomination_eta"]);
  if (used.length) {
    const c = await confirm("Cannot delete", `${M.nomShort(n)} already has ${usedText(used)}. Deleting it would orphan the laytime records – cancel the nomination instead (it leaves the active list and the shipment counts).`, "Set Cancelled");
    if (!c) return;
    if (!M.canChange(n)) return notEditable(n);
    await M.save("nomination", { state: "cancelled" }, n); toast(`${n.shipment_no} cancelled`, "good"); app.refresh(true);
    return;
  }
  const reason = await deleteReason(`Delete ${M.nomShort(n)}`, "The nomination and its ETA history leave every list and dashboard. The audit trail keeps the record.");
  if (!reason) return;
  for (const e of M.etaHistory(n.id)) await M.softDelete("nomination_eta", e, reason);
  await M.softDelete("nomination", n, reason);
  if (app.nom()?.id === n.id) app.pick(null);
  toast(`${n.shipment_no} deleted`, "good"); app.refresh(true);
}

async function assessmentSheet(v) {
  if (!v || !v.id) return toast("No vessel on record", "bad");
  const rows = M.vesselAssessment(v.id);
  const body = h("div", {}, h("div", { class: "muted" }, `${v.name} – past shipments (completed loading)`),
    rows.length ? h("div", { class: "tw" }, h("table", { class: "mini" }, h("tr", {}, ["Shipment", "Cargo", "Used d", "Saved d", "Lost d", "Net USD", "Rate/d"].map((t) => h("th", {}, t))),
      rows.map((r) => h("tr", {}, h("td", {}, `${r.shipment_no} (${r.season})`), h("td", {}, n0(r.cargo)), h("td", {}, n4(r.used)), h("td", {}, n4(r.saved)),
        h("td", {}, n4(r.lost)), h("td", {}, n2(r.despatch - r.demurrage)), h("td", {}, n0(r.rate_achieved))))))
      : h("p", { class: "empty" }, "No completed shipments on record for this vessel."));
  const a = await sheet("Vessel assessment", body, [{ label: "Close", value: null }, { label: "Report", kind: "primary", value: "rep" }]);
  if (a === "rep") openReport(R.vesselAssessment(v));
}

// ================================================================ M2 draft survey / daily update
export function survey(root, app) {
  if (needNom(root, app)) return;
  const nom = app.nom();
  const reps = M.reportsFor(nom.id).slice().reverse();
  const loaded = reps.reduce((s, r) => s + (r.loaded_today_wmt || 0), 0);
  const plan = M.cargoQty(nom) || 0;
  root.append(card(null, h("div", { class: "grid2" },
    h("div", {}, h("div", { class: "muted" }, "Loaded to date"), h("div", { class: "mid" }, `${n0(loaded)} WMT`)),
    h("div", {}, h("div", { class: "muted" }, "Balance"), h("div", { class: "mid" }, `${n0(plan - loaded)} WMT`)))));
  const list = h("div", { class: "list cols" });
  for (const r of reps) {
    list.append(h("div", { class: "item tap", onclick: () => surveySheet(app, nom, r) },
      h("div", { class: "row1" }, h("span", { class: "t" }, `Report ${r.report_no}`), h("span", { class: "when" }, fmt(r.survey_as_of))),
      h("div", { class: "muted" }, `${n0(r.loaded_today_wmt)} WMT loaded` + (r.truckloads_today != null ? ` · ${r.truckloads_today} TL` : "")),
      h("div", {}, statusChip(r.status))));
  }
  if (!reps.length) list.append(h("div", { class: "empty" }, "No draft survey reports yet."));
  root.append(list);
  if (M.canEdit("M2") && M.canAddTo(nom)) root.append(h("button", { class: "fab", "aria-label": "New report", onclick: () => editSurvey(app, nom, null) }, "+"));
}

const surveyFields = () => [
  { k: "report_no", label: "Report no.", type: "int", req: true },
  { k: "survey_as_of", label: "Survey as of", type: "dt", req: true },
  { k: "loaded_today_wmt", label: "Cargo loaded today (WMT)", type: "float", req: true },
  { k: "truckloads_today", label: "Truckloads today", type: "int", hint: "Leave blank to count them from the LCT trips" },
  { k: "weather", label: "Weather condition", type: "textarea" }, { k: "sea_condition", label: "Sea condition", type: "textarea" },
  { k: "etc_remarks", label: "ETC / remarks", type: "textarea" }];

export async function editSurvey(app, nom, rep) {
  let vals = rep;
  if (!rep) {
    const l = local(Date.now());
    let asOf = fromLocal(l.y, l.m, l.d, M.REPORT_CUTOFF_H, 0);
    if (Date.now() < asOf) asOf -= 864e5;
    vals = { report_no: M.nextReportNo(nom.id), survey_as_of: iso(asOf) };
  }
  const res = await formSheet(rep ? `Edit report ${rep.report_no}` : "New draft survey report", surveyFields(), vals, {
    validate: (x) => (M.reportsFor(nom.id).some((o) => o.report_no === x.report_no && (!rep || o.id !== rep.id)) ? [`Report no. ${x.report_no} already exists.`] : []),
  });
  if (!res || res.action !== "ok") return;
  if (rep) await M.save("draft_survey_report", res.values, rep);
  else await M.save("draft_survey_report", { ...res.values, nomination_id: nom.id });
  toast("Report saved", "good");
  app.refresh(true);
}

async function surveySheet(app, nom, rep) {
  const d = M.dailyUpdate(nom, rep);
  const cats = Object.fromEntries(S.all("activity_category").map((c) => [c.code, c.name]));
  const body = h("div", {},
    h("div", { class: "muted" }, `Coverage ${fmt(d.coverage_start)} – ${fmt(d.coverage_end)} · ${M.STATUS_LABEL[rep.status]}`),
    h("div", { class: "daygroup" }, "Cargo"),
    h("div", { class: "kvlist" }, kvRow("Loaded today", `${n0(d.loaded_today)} WMT`), kvRow("Previous", `${n0(d.previous_loaded)} WMT`),
      kvRow("Loaded to date", `${n0(d.loaded_to_date)} WMT`), kvRow("Balance", `${n0(d.balance)} WMT`), kvRow("% of plan", pct(d.pct_loaded, 1)),
      kvRow("Average / calendar day", `${n0(d.avg_per_day)} WMT`), kvRow("Running days", n4(d.running_days)),
      kvRow("Target / day before demurrage", d.target_per_day != null ? `${n0(d.target_per_day)} WMT` : "ON DEMURRAGE")),
    h("div", { class: "daygroup" }, "Laytime"),
    h("div", { class: "kvlist" }, kvRow("Allowed", `${n4(d.laytime_allowed)} d`), kvRow("Commenced", d.laytime_start ? fmt(d.laytime_start) : "–"),
      kvRow("Used today", `${n2(d.time_used_today_h)} h`), ...Object.entries(d.hours_by_category_today).sort((a, b) => b[1] - a[1])
        .map(([k, v]) => kvRow(`  ${cats[k] || k}`, `${n2(v)} h`)),
      kvRow("Used to date", `${n4(d.time_used_to_date)} d`), kvRow("Remaining", `${n4(d.time_remaining)} d`)),
    h("div", { class: "daygroup" }, "Barge monitoring"),
    h("div", { class: "kvlist" }, kvRow("Truckloads today", d.truckloads_today ?? 0), kvRow("Truck factor", d.truck_factor ? `${n2(d.truck_factor)} WMT/TL` : "–"),
      kvRow("Truckloads to date", d.truckloads_to_date ?? 0)),
    d.on_demurrage ? h("p", { class: "bad" }, `Laytime expired ${fmt(d.expiry_time)} – vessel on demurrage.`) : null);
  const ed = M.canEdit("M2") && M.canChange(rep);
  const a = await sheet(`Laytime update – report ${rep.report_no}`, body, [...(ed ? [{ label: "Delete", kind: "danger", value: "del" }, { label: "Edit", value: "edit" }] : []),
    { label: "Report", kind: "primary", value: "rep" }]);
  if (a === "rep") openReport(R.laytimeUpdate(nom, rep));
  if (a === "edit") editSurvey(app, nom, rep);
  if (a === "del" && await confirm("Delete report", `Delete report ${rep.report_no}?`, "Delete", "danger")) {
    await M.softDelete("draft_survey_report", rep); toast("Report deleted"); app.refresh(true);
  }
}

// ================================================================ reports
const REPORTS = [
  ["update", "Laytime Update", "Daily report per draft survey"], ["comp", "Laytime Computation", "Time sheet and despatch / demurrage"],
  ["draft", "Daily Draft Survey Tonnage", "All draft survey reports of a shipment"], ["desp", "Despatch Worksheet", "All completed shipments of a season"],
  ["lct", "LCT / TnB Movements", "Trip log with cycle times"], ["turn", "Shift Turnover Report", "Per shift and work area"],
  ["att", "Shift Attendance", "Per shift, with signature column"], ["assess", "Vessel Assessment", "Past shipments of a vessel"],
  ["vessels", "Vessel List", "All vessels on record: particulars, gear, shipments"],
  ["summary", "Completed Shipments Summary", "Loading performance, laytime, despatch / demurrage, rates"]];

export function reports(root, app) {
  root.append(card(null, h("div", { class: "muted" }, "A4 PDF and Excel, the same layout as the laptops. Records that are not approved print “DRAFT – NOT APPROVED”. Files are made on this phone – no signal needed.")));
  root.append(h("div", { class: "list cols" }, REPORTS.map(([k, t, sub]) => h("div", { class: "item tap", onclick: () => reportParams(app, k, t) },
    h("div", { class: "t" }, t), h("div", { class: "muted" }, sub)))));
}

async function reportParams(app, kind, title) {
  const noms = M.nominations();
  const nomOpts = noms.map((n) => [n.id, M.nomLabel(n)]);
  const cur = app.nomId || noms[0]?.id || "";
  let fields;
  if (["comp", "draft", "lct"].includes(kind)) fields = [{ k: "nom", label: "Shipment", type: "choice", req: true, opts: nomOpts, dflt: cur }];
  else if (kind === "update") {
    const nom = app.nom();
    if (!nom) return toast("Choose a shipment at the top first", "bad");
    const reps = M.reportsFor(nom.id);
    if (!reps.length) return toast("No draft survey reports for this shipment", "bad");
    fields = [{ k: "rep", label: `Report (${nom.shipment_no})`, type: "choice", req: true, opts: reps.map((r) => [r.id, `No. ${r.report_no} – ${fmt(r.survey_as_of)}`]), dflt: reps[reps.length - 1].id }];
  } else if (kind === "desp") {
    const seasons = [...new Set(noms.map((n) => n.season))].sort((a, b) => b - a);
    fields = [{ k: "season", label: "Season", type: "choice", req: true, opts: seasons.map((s) => [String(s), String(s)]), dflt: String(app.nom()?.season || seasons[0]) },
      { k: "fx", label: "PHP per USD (optional)", type: "float" }];
  } else if (kind === "turn" || kind === "att") {
    const k = currentShiftKey();
    fields = [{ k: "date", label: "Shift date", type: "date", req: true, dflt: k.date },
      { k: "code", label: "Shift", type: "choice", req: true, opts: [["day", "Day 0700-1900"], ["night", "Night 1900-0700"]], dflt: k.code }];
    if (kind === "turn") fields.push({ k: "area", label: "Vessel / work area", type: "choice", opts: nomOpts, dflt: cur, hint: "Blank = port / causeway" });
  } else if (kind === "summary") {
    const seasons = [...new Set(noms.map((n) => n.season))].sort((a, b) => b - a);
    fields = [{ k: "season", label: "Season", type: "choice", req: true, opts: [...seasons.map((x) => [String(x), String(x)]), ["all", "All seasons"]],
      dflt: String(app.curSeason ? app.curSeason() : seasons[0]) }];
  } else if (kind === "vessels") {
    fields = [];
  } else if (kind === "assess") {
    const vs = S.live("vessel").sort((a, b) => a.name.localeCompare(b.name));
    fields = [{ k: "v", label: "Vessel", type: "choice", req: true, opts: vs.map((v) => [v.id, `${v.name} (IMO ${v.imo_no})`]), dflt: M.vesselOf(app.nom())?.id || vs[0]?.id }];
  }
  let x = {};
  if (fields.length) {
    const res = await formSheet(title, fields, {}, { okLabel: "Show report" });
    if (!res || res.action !== "ok") return;
    x = res.values;
  }
  let rep;
  if (kind === "update") { const r = S.get("draft_survey_report", x.rep); rep = R.laytimeUpdate(S.get("nomination", r.nomination_id), r); }
  if (kind === "comp") rep = R.laytimeComputation(S.get("nomination", x.nom));
  if (kind === "draft") rep = R.draftSurvey(S.get("nomination", x.nom));
  if (kind === "lct") rep = R.lctTripLog(S.get("nomination", x.nom));
  if (kind === "desp") rep = R.despatchWorksheet(Number(x.season), x.fx || null);
  if (kind === "assess") rep = R.vesselAssessment(S.get("vessel", x.v));
  if (kind === "vessels") rep = R.vesselList();
  if (kind === "summary") rep = R.shipmentSummary(x.season === "all" ? null : Number(x.season));
  if (kind === "turn" || kind === "att") {
    const ws = M.findShift(x.date, x.code);
    if (!ws) return toast("Nothing recorded for that shift", "bad");
    if (kind === "att") rep = HR.dailyReport(ws.shift_date, ws.shift, "SMD");
    else {
      const tr = S.live("turnover_report").find((t) => t.work_shift_id === ws.id && (t.nomination_id || null) === (x.area || null));
      if (!tr) return toast("No turnover report for that shift and area", "bad");
      rep = R.turnover(tr);
    }
  }
  openReport(rep);
}

// ================================================================ master data
const CRAFT_TYPES = [["lct", "LCT"], ["barge", "Barge"], ["tug", "Tug"], ["tug_and_barge", "Tug & barge"]];
const dm = (deg, pos) => { const h_ = deg >= 0 ? pos : { N: "S", E: "W" }[pos]; const d = Math.abs(deg); return `${Math.floor(d)}° ${((d - Math.floor(d)) * 60).toFixed(3).padStart(6, "0")}'${h_}`; };
const MASTER = {
  // Mine Production (module PM)
  mine_area: { mod: "PM", label: "Tenements", fields: [{ k: "name", label: "Tenement name", req: true }, { k: "code", label: "Code" },
    { k: "remarks", label: "Remarks", type: "textarea" }, { k: "active", label: "Active", type: "bool", dflt: true }],
    sort: (a, b) => a.name.localeCompare(b.name), title: (r) => r.name, sub: (r) => r.code || "" },
  mpd_production: { mod: "P4", label: "Monthly production (keyed from the old reports)",
    fields: [{ k: "period", label: "Month (YYYY-MM)", req: true, hint: "One row per month per mining area. A month here is the production figure of record for that month, and trip tickets are not added to it." },
      { k: "block_id", label: "Mining area", type: "choice", opts: () => P.blocks().map((b) => [b.id, b.block_code]), hint: "Leave blank and choose a tenement, or leave both blank for a site-wide total" },
      { k: "area_id", label: "Tenement", type: "choice", opts: () => P.areas().map((a) => [a.id, a.name]) },
      { k: "limonite_wmt", label: "Limonite (WMT)", type: "number" }, { k: "transition_wmt", label: "Transition (WMT)", type: "number" },
      { k: "saprolite_wmt", label: "Saprolite (WMT)", type: "number" }, { k: "lowgrade_wmt", label: "Low grade (WMT)", type: "number" },
      { k: "ore_wmt", label: "Ore total (WMT)", type: "number", hint: "Blank: added up from the classes above" },
      { k: "waste_wmt", label: "Waste (WMT)", type: "number" }, { k: "topsoil_wmt", label: "Topsoil (WMT)", type: "number" }, { k: "move_bcm", label: "Movement (BCM)", type: "number" },
      { k: "ni_pct", label: "Ni (%)", type: "number", hint: "Weighted average for the month" }, { k: "fe_pct", label: "Fe (%)", type: "number" }, { k: "moisture_pct", label: "Moisture (%)", type: "number" },
      { k: "ore_trips", label: "Ore trips", type: "number" }, { k: "remarks", label: "Remarks", type: "textarea" }],
    sort: (a, b) => String(b.period || "").localeCompare(String(a.period || "")) || String(a.block_id || "").localeCompare(String(b.block_id || "")),
    title: (r) => `${r.period || "?"} \u00b7 ${P.prodWhere(r)}`,
    sub: (r) => [P.oreOf(r) ? `${Math.round(P.oreOf(r))} WMT ore` : null, P.wasteOf(r) ? `${Math.round(P.wasteOf(r))} WMT waste` : null,
      r.ni_pct != null ? `${r.ni_pct}% Ni` : null].filter(Boolean).join(" \u00b7 "),
    beforeSave: (x) => { const m = String(x.period || "").match(/^(\d{4})-(\d{1,2})$/); if (m) x.period = `${m[1]}-${String(m[2]).padStart(2, "0")}`; return x; },
    validate: (x, row) => {
      const errs = [];
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(x.period || ""))) errs.push("Month must be YYYY-MM.");
      if (x.block_id && x.area_id) errs.push("Choose a mining area or a tenement, not both.");
      if (S.live("mpd_production").some((o) => o.period === x.period && (o.block_id || null) === (x.block_id || null)
        && (o.area_id || null) === (x.area_id || null) && (!row || o.id !== row.id))) {
        errs.push("That month already has a row for this mining area or tenement.");
      }
      return errs;
    } },
  mine_block: { mod: "PM", label: "Mining areas", fields: [{ k: "block_code", label: "Mining area ID", req: true, hint: "A division of the tenement. Not a block-model block (the block model is not integrated yet)" },
    { k: "area_id", label: "Tenement", type: "choice", opts: () => P.areas().map((a) => [a.id, a.name]) },
    { k: "ore_class", label: "Ore class (optional – leave blank until the block model / bench plan is set)", type: "choice", opts: () => P.classOpts(true), hint: "The ore class is always chosen per hauling ticket; a value here only pre-fills the ticket" },
    { k: "block_state", label: "Status", type: "choice", req: true, opts: [["open", "Open"], ["partial", "Partial"], ["mined_out", "Mined out (GEO)"]], dflt: "open" },
    { k: "remarks", label: "Remarks", type: "textarea" }, { k: "active", label: "Active", type: "bool", dflt: true }],
    sort: (a, b) => (a.block_code || "").localeCompare(b.block_code || "", undefined, { numeric: true }), title: (r) => P.blockLabel(r),
    sub: (r) => [P.areaName(r.area_id), r.block_state === "mined_out" ? "mined out" : r.block_state].filter(Boolean).join(" · "),
    validate: (x, row) => (S.live("mine_block").some((o) => o.block_code === x.block_code && o.area_id === x.area_id && (!row || o.id !== row.id)) ? [`Mining area ${x.block_code} already exists in that tenement.`] : []) },
  equipment_unit: { mod: "PM", mods: ["PM", "EM"], label: "Equipment register", fields: [{ k: "unit_no", label: "Unit no.", req: true },
    { k: "equip_type", label: "Type", type: "choice", req: true, opts: P.EQUIP_TYPES, dflt: "dump_truck" },
    { k: "owner_contractor_id", label: "Owner (blank = CPC)", type: "choice", opts: () => M.contractors().map((c) => [c.id, c.name]) },
    { k: "truck_class", label: "Truck class (for truck factor)", dflt: "Standard" }, { k: "rated_payload_t", label: "Rated payload (t)", type: "float" },
    { k: "make", label: "Make", section: "EMD register (EMD-F-001)" }, { k: "model", label: "Model" }, { k: "serial_no", label: "Serial / plate no." },
    { k: "year_built", label: "Year", type: "int" }, { k: "commissioned_on", label: "Commissioned", type: "date" },
    { k: "warranty_until", label: "Warranty until", type: "date" }, { k: "warranty_by", label: "Warranty through (dealer, e.g. LTE)" },
    { k: "meter_type", label: "PM meter", type: "choice", opts: [["hours", "SMR hours (machines)"], ["km", "Odometer km (dump trucks, service vehicles)"], ["days", "No meter – PM by calendar days"]], dflt: "hours", hint: "Service vehicle without an odometer: calendar days (PM interval in days, last PM date below)" },
    { k: "pm_interval_h", label: "PM interval (hours, or km for dump trucks; decided by EMD Supt)", type: "float", hint: "Machines e.g. 250 h; dump trucks 5,000 km. Higher levels are 2x / 4x / 8x" },
    { k: "last_pm_smr", label: "Last PM done at meter (SMR h / odometer km) – starting value", type: "float" }, { k: "last_pm_on", label: "Last PM date", type: "date" },
    { k: "fuel_baseline_lph", label: "Fuel baseline (L/h, OEM) – blank = 3-month average", type: "float" },
    { k: "cpc_fuel", label: "Contractor unit on CPC fuel (contract provides)", type: "bool", dflt: false },
    { k: "accredit_sticker", label: "Accreditation sticker no. (contractor, F-032)" }, { k: "accredit_until", label: "Accreditation valid until", type: "date" },
    { k: "remarks", label: "Remarks", type: "textarea", section: "Other" }, { k: "active", label: "Active", type: "bool", dflt: true }],
    sort: (a, b) => (a.unit_no || "").localeCompare(b.unit_no || "", undefined, { numeric: true }), title: (r) => r.unit_no,
    sub: (r) => [P.EQUIP_TYPES.find((t) => t[0] === r.equip_type)?.[1], P.ownerName(r), P.TRUCKS.includes(r.equip_type) ? r.truck_class : null].filter(Boolean).join(" · "),
    validate: (x, row) => (S.live("equipment_unit").some((o) => o.unit_no.toLowerCase() === (x.unit_no || "").toLowerCase() && (!row || o.id !== row.id)) ? [`${x.unit_no} already exists.`] : []) },
  dump: { mod: "PM", label: "Dumps", fields: [{ k: "name", label: "Name", req: true }, { k: "kind", label: "Kind", type: "choice", req: true, opts: P.DUMP_KINDS, dflt: "dump" },
    { k: "area_id", label: "Tenement", type: "choice", opts: () => P.areas().map((a) => [a.id, a.name]) },
    { k: "remarks", label: "Remarks", type: "textarea" }, { k: "active", label: "Active", type: "bool", dflt: true }],
    sort: (a, b) => a.name.localeCompare(b.name), title: (r) => r.name, sub: (r) => [P.DUMP_KINDS.find((k) => k[0] === r.kind)?.[1], P.areaName(r.area_id)].filter(Boolean).join(" · ") },
  truck_factor: { mod: "PM", label: "Truck factors", fields: [{ k: "truck_class", label: "Truck class", req: true, dflt: "Standard" },
    { k: "source_kind", label: "Load source", type: "choice", req: true, opts: [["pit", "Pit"], ["mine_sy", "Mine stockyard"], ["port_sy", "Port stockyard"]], dflt: "pit" },
    { k: "material", label: "Material", type: "choice", req: true, opts: [["ore", "Ore"], ["waste", "Waste"], ["topsoil", "Topsoil"]], dflt: "ore" },
    { k: "wmt", label: "WMT per trip", type: "float", req: true },
    { k: "remarks", label: "Remarks (MPE validates monthly)", type: "textarea" }, { k: "active", label: "Active", type: "bool", dflt: true }],
    sort: (a, b) => `${a.truck_class}${a.source_kind}${a.material}`.localeCompare(`${b.truck_class}${b.source_kind}${b.material}`),
    title: (r) => `${r.truck_class} · ${({ pit: "Pit", mine_sy: "Mine SY", port_sy: "Port SY" })[r.source_kind]} · ${r.material}`,
    sub: (r) => (r.wmt != null ? `${n2(r.wmt)} WMT per trip` : "") },
  fuel_tank: { mod: "SM", label: "Fuel tanks & trucks", fields: [{ k: "name", label: "Name (tank / fuel truck / pump)", req: true },
    { k: "kind", label: "Kind", type: "choice", req: true, opts: [["depot_tank", "Depot tank"], ["fuel_truck", "Fuel truck"], ["pump", "Depot pump"]], dflt: "depot_tank" },
    { k: "depot", label: "Depot (e.g. Marayag, Port)" }, { k: "capacity_l", label: "Capacity (L)", type: "float" },
    { k: "unit_id", label: "Fuel truck unit (equipment register)", type: "choice", opts: () => P.units(["fuel_truck"]).map((u) => [u.id, u.unit_no]) },
    { k: "remarks", label: "Remarks", type: "textarea" }, { k: "active", label: "Active", type: "bool", dflt: true }],
    sort: (a, b) => (a.name || "").localeCompare(b.name || "", undefined, { numeric: true }), title: (r) => r.name,
    sub: (r) => [({ depot_tank: "Depot tank", fuel_truck: "Fuel truck", pump: "Depot pump" })[r.kind], r.depot, r.capacity_l ? `${n0(r.capacity_l)} L` : null].filter(Boolean).join(" · ") },
  hr_person: { dept: "HRA", mod: "HM", label: "Manpower", fields: [
    { k: "full_name", label: "Full name", req: true }, { k: "emp_no", label: "Employee / ID no." }, { k: "position", label: "Position", req: true },
    { k: "dept_code", label: "Department", type: "choice", req: true, opts: () => S.all("department").sort((a, b) => (a.sort_order ?? 99) - (b.sort_order ?? 99)).map((d) => [d.code, `${d.code} – ${d.name}`]) },
    { k: "employer_id", label: "Employer (blank = CPC direct hire)", type: "choice", opts: () => HR.contractors(["security", "manpower", "other", "services"]).map((c) => [c.id, c.name]),
      hint: "PGR workers: the manpower agency; guards: the security agency" },
    { k: "location", label: "Work location", type: "choice", opts: HR.LOCATIONS }, { k: "biometric_id", label: "Biometric ID" },
    { k: "roster_default", label: "Default roster", type: "choice", opts: HR.ROSTER_CODES.filter((c) => ["D", "N", "O"].includes(c[0])), hint: "Used when no monthly roster is set; Office rests on Sundays" },
    { k: "tour_scheme", label: "Roster scheme", type: "choice", opts: () => HR.tourSchemes().map((t) => [t.code, t.name]), hint: "CPC staff on a 42-day roster. Leave blank for a plain weekly roster" },
    { k: "tour_start", label: "Roster started on", type: "date", hint: "First day on site of the current cycle: the pattern is counted from here" },
    { k: "surname", label: "Surname", section: "201 file" }, { k: "first_name", label: "First name" }, { k: "middle_name", label: "Middle name" },
    { k: "area", label: "Area", hint: "Marayag, Rapid City, Surigao, MV" }, { k: "section", label: "Section (as the masterlist writes it)" },
    { k: "employment_status", label: "Employment status", type: "choice", opts: [["Regular", "Regular"], ["Probationary", "Probationary"], ["Project", "Project"], ["Seasonal", "Seasonal"]] },
    { k: "date_regularized", label: "Date of regularization", type: "date" }, { k: "reports_to", label: "Reporting to" },
    { k: "sex", label: "Sex", type: "choice", opts: [["MALE", "Male"], ["FEMALE", "Female"]] },
    { k: "civil_status", label: "Civil status" }, { k: "date_of_birth", label: "Date of birth", type: "date" },
    { k: "address", label: "Address", type: "textarea" }, { k: "home_location", label: "Home location" },
    { k: "skill_group", label: "Skills" }, { k: "level", label: "Level" },
    { k: "contact_no", label: "Contact number" }, { k: "email", label: "Email" },
    { k: "clearance_brgy", label: "Barangay clearance", section: "Requirements" }, { k: "clearance_police", label: "Police clearance" },
    { k: "clearance_mayor", label: "Mayor's clearance" }, { k: "medical_cert", label: "Medical certificate" },
    { k: "license_no", label: "License no. / code" }, { k: "skill_test", label: "Skill test result" },
    { k: "blood_type", label: "Blood type", section: "Emergency and sizing" }, { k: "emg_name", label: "In case of emergency, contact" },
    { k: "emg_contact", label: "Their contact number" }, { k: "emg_relation", label: "Relationship" },
    { k: "children", label: "No. of children", type: "int" }, { k: "height", label: "Height" }, { k: "weight", label: "Weight (kg)", type: "float" },
    { k: "date_hired", label: "Date hired / deployed", type: "date" }, { k: "separated_on", label: "Separated on", type: "date" },
    { k: "remarks", label: "Remarks", type: "textarea" }, { k: "active", label: "Active", type: "bool", dflt: true }],
    sort: (a, b) => (a.dept_code || "").localeCompare(b.dept_code || "") || a.full_name.localeCompare(b.full_name), title: (p) => p.full_name,
    sub: (p) => [p.emp_no, `${p.dept_code} · ${p.position}`, HR.employerName(p), HR.LOCATIONS.find((l) => l[0] === p.location)?.[1]].filter(Boolean).join(" · "),
    validate: (x, row) => (x.emp_no && S.live("hr_person").some((o) => o.emp_no === x.emp_no && (!row || o.id !== row.id)) ? [`ID no. ${x.emp_no} is already enrolled.`] : []) },
  hr_holiday: { dept: "HRA", mod: "HM", label: "Holidays", fields: [{ k: "hol_date", label: "Date", type: "date", req: true }, { k: "name", label: "Holiday", req: true },
    { k: "kind", label: "Kind", type: "choice", req: true, opts: [["regular", "Regular holiday"], ["special", "Special (non-working) day"]], dflt: "regular" },
    { k: "memo_ref", label: "Proclamation / memo", hint: "e.g. Proclamation 1427 s. 2026, or the CPC memo number" }],
    sort: (a, b) => b.hol_date.localeCompare(a.hol_date), title: (x) => `${x.hol_date} · ${x.name}`, sub: (x) => (x.kind === "special" ? "Special non-working day" : "Regular holiday"),
    validate: (x, row) => (S.live("hr_holiday").some((o) => o.hol_date === x.hol_date && (!row || o.id !== row.id)) ? ["That date is already a holiday."] : []) },
  anchorage_point: { dept: "SMD", label: "Anchorage", fields: [{ k: "point_no", label: "Point no.", type: "int", req: true }, { k: "name", label: "Name" },
    { k: "lat_deg", label: "Latitude (decimal °N)", type: "float", req: true }, { k: "lon_deg", label: "Longitude (decimal °E)", type: "float", req: true },
    { k: "depth_m", label: "Depth (m)", type: "float" }, { k: "distance_nm", label: "Distance (nm)", type: "float" }, { k: "remarks", label: "Remarks", type: "textarea" },
    { k: "active", label: "Active", type: "bool", dflt: true }],
    sort: (a, b) => a.point_no - b.point_no, title: (p) => M.pointLabel(p),
    sub: (p) => `${dm(p.lat_deg, "N")}  ${dm(p.lon_deg, "E")}${p.depth_m != null ? ` · ${p.depth_m} m` : ""}${p.distance_nm != null ? ` · ${p.distance_nm} nm` : ""}`,
    validate: (x, row) => (S.live("anchorage_point").some((o) => o.point_no === x.point_no && (!row || o.id !== row.id)) ? [`Point ${x.point_no} already exists.`] : []) },
  craft: { dept: "SMD", label: "LCT / barges", fields: [{ k: "name", label: "Name", req: true }, { k: "craft_type", label: "Type", type: "choice", req: true, opts: CRAFT_TYPES, dflt: "lct" },
    { k: "owner", label: "Owner / charterer" }, { k: "capacity_mt", label: "Capacity (MT)", type: "float" },
    { k: "idx_loading_h", label: "Index – loading (h)", type: "float" }, { k: "idx_travel_out_h", label: "Index – causeway → vessel (h)", type: "float" },
    { k: "idx_unloading_h", label: "Index – vessel unloading (h)", type: "float" }, { k: "idx_travel_back_h", label: "Index – vessel → causeway (h)", type: "float" },
    { k: "active", label: "Active", type: "bool", dflt: true }],
    sort: (a, b) => a.name.localeCompare(b.name), title: (c) => c.name,
    sub: (c) => `${CRAFT_TYPES.find((t) => t[0] === c.craft_type)?.[1] || c.craft_type}${c.capacity_mt ? ` · ${n0(c.capacity_mt)} MT` : ""}` +
      ([c.idx_loading_h, c.idx_travel_out_h, c.idx_unloading_h, c.idx_travel_back_h].every((v) => v != null) ? ` · index cycle ${n2(c.idx_loading_h + c.idx_travel_out_h + c.idx_unloading_h + c.idx_travel_back_h)} h` : "") },
  vessel: { dept: "SMD", mod: "M0", label: "Vessels", fields: [
    { k: "imo_no", label: "IMO number", req: true, section: "Vessel", hint: "7 digits with check digit; one record per IMO" },
    { k: "name", label: "Vessel name", req: true }, { k: "vessel_type", label: "Type", dflt: "Bulk carrier" }, { k: "flag", label: "Flag" },
    { k: "year_built", label: "Year built", type: "int" }, { k: "class_society", label: "Class" },
    { k: "dwt_mt", label: "DWT summer (MT)", type: "float", section: "Dimensions & tonnage" }, { k: "summer_draft_m", label: "Summer draft (m)", type: "float" },
    { k: "tpc_mt", label: "TPC at summer draft (MT)", type: "float" }, { k: "grt", label: "GRT (international)", type: "float" },
    { k: "nrt", label: "NRT (international)", type: "float" }, { k: "loa_m", label: "LOA (m)", type: "float" }, { k: "lbp_m", label: "LBP (m)", type: "float" },
    { k: "beam_m", label: "Beam, extreme (m)", type: "float" }, { k: "depth_moulded_m", label: "Depth moulded (m)", type: "float" },
    { k: "holds", label: "Holds", type: "int", section: "Holds & gear" }, { k: "hatches", label: "Hatches", type: "int" },
    { k: "cranes_no", label: "Cranes (no.)", type: "int", hint: "Used for the crane-breakdown count factor" }, { k: "crane_swl_t", label: "Crane SWL (t)", type: "float" },
    { k: "grabs_no", label: "Grabs (no.)", type: "int" }, { k: "grab_cbm", label: "Grab size (m³)", type: "float" },
    { k: "grab_type", label: "Grab type", ph: "e.g. electro-hydraulic" }, { k: "gear_notes", label: "Gear notes", type: "textarea" },
    { k: "vessel_state", label: "Acceptance for nomination", type: "choice", req: true, section: "Acceptance",
      opts: [["accepted", "Accepted"], ["review", "For review"], ["not_accepted", "Not accepted"]], dflt: "review",
      hint: "Based on the vessel's past performance at CPC; Not accepted blocks new nominations" },
    { k: "accept_remarks", label: "Acceptance remarks", type: "textarea" }, { k: "active", label: "Active", type: "bool", dflt: true }],
    sort: (a, b) => (a.name || "").localeCompare(b.name || ""), title: (v) => v.name,
    sub: (v) => [`IMO ${M.imoValid(v.imo_no) ? v.imo_no : `${v.imo_no || "–"} – enter the real IMO`}`, v.dwt_mt ? `${n0(v.dwt_mt)} DWT` : null,
      v.cranes_no != null ? `${v.cranes_no} cranes` : null, ({ accepted: "Accepted", review: "For review", not_accepted: "NOT ACCEPTED" })[v.vessel_state] || null].filter(Boolean).join(" · "),
    validate: (x, row) => {
      const e = [];
      if (!M.imoValid(x.imo_no)) e.push("IMO number must be 7 digits with a valid check digit.");
      if (S.live("vessel").some((o) => o.imo_no === x.imo_no && (!row || o.id !== row.id))) e.push(`IMO ${x.imo_no} is already enrolled.`);
      if (x.vessel_state === "not_accepted" && !x.accept_remarks) e.push("Give the reason the vessel is not accepted.");
      return e;
    },
    actions: [{ label: "Past performance", value: "assess", run: (row) => assessmentSheet(row) }] },
  hr_tour_scheme: { dept: "HRA", mod: "HM", label: "Roster schemes", fields: [{ k: "code", label: "Code", req: true, hint: "Short code, e.g. T42_7" },
    { k: "name", label: "Name", req: true }, { k: "days_on", label: "Days on site", type: "int", req: true, dflt: 42 },
    { k: "days_off", label: "Days off", type: "int", req: true, dflt: 7 },
    { k: "credit_days", label: "Break credit days per completed cycle", type: "float", dflt: 0, hint: "What one completed cycle earns. 0 for a plain weekly rest day" },
    { k: "remarks", label: "Remarks", type: "textarea" }, { k: "active", label: "Active", type: "bool", dflt: true }],
    sort: (a, b) => (a.code || "").localeCompare(b.code || ""), title: (r) => `${r.code} · ${r.name}`,
    sub: (r) => `${r.days_on} on / ${r.days_off} off · ${r.credit_days || 0} credit day(s) · off-days are ${HR.offCode(r) === "B" ? "a paid roster break" : "weekly rest"}`,
    validate: (x, row) => (S.live("hr_tour_scheme").some((o) => o.code === x.code && (!row || o.id !== row.id)) ? [`${x.code} already exists.`] : []) },
  hr_leave_rule: { dept: "HRA", mod: "HM", label: "Leave rules", fields: [
    { k: "leave_type", label: "Leave type", type: "choice", req: true, opts: () => HR.LEAVE_TYPES },
    { k: "days_per_year", label: "Days a year", type: "float", req: true, dflt: 0 },
    { k: "after_months", label: "Service needed (months)", type: "int", dflt: 0, hint: "SIL: 12 months (Labor Code Art. 95)" },
    { k: "statutory", label: "Required by law (always paid)", type: "bool", dflt: false },
    { k: "paid", label: "Paid when credits remain", type: "bool", dflt: true },
    { k: "remarks", label: "Remarks", type: "textarea" }, { k: "active", label: "Active", type: "bool", dflt: true }],
    sort: (a, b) => (a.leave_type || "").localeCompare(b.leave_type || ""), title: (r) => HR.LEAVE_TYPES.find((t) => t[0] === r.leave_type)?.[1] || r.leave_type,
    sub: (r) => [`${r.days_per_year} day(s) a year`, r.after_months ? `after ${r.after_months} month(s)` : null, r.statutory ? "statutory" : r.paid ? "paid from credits" : "unpaid"].filter(Boolean).join(" · "),
    validate: (x, row) => (S.live("hr_leave_rule").some((o) => o.leave_type === x.leave_type && (!row || o.id !== row.id)) ? ["That leave type already has a rule."] : []) },
  haul_route: { mod: "PM", label: "Haul routes", fields: [
    { k: "source_id", label: "From (mining area or pile)", type: "choice", req: true, opts: () => [...P.blocks().map((b) => [b.id, `Mining area – ${P.blockLabel(b)}`]), ...P.piles(null, true).map((p) => [p.id, `Pile – ${P.pileLabel(p)}`])] },
    { k: "dest_id", label: "To (pile or dump)", type: "choice", req: true, opts: () => [...P.piles(null, true).map((p) => [p.id, `Pile – ${P.pileLabel(p)}`]), ...P.dumps().map((d) => [d.id, `Dump – ${d.name}`])] },
    { k: "distance_km", label: "One-way distance (km)", type: "float", req: true, hint: "5 km and over counts as a long haul for the driver incentive" },
    { k: "remarks", label: "Remarks", type: "textarea" }, { k: "active", label: "Active", type: "bool", dflt: true }],
    beforeSave: (v) => ({ ...v, source_kind: S.get("mine_block", v.source_id) ? "block" : "pile", dest_kind: S.get("stock_pile", v.dest_id) ? "pile" : "dump" }),
    sort: (a, b) => (a.distance_km || 0) - (b.distance_km || 0), title: (r) => `${P.placeName(r.source_kind, r.source_id)} → ${P.placeName(r.dest_kind, r.dest_id)}`,
    sub: (r) => `${n2(r.distance_km)} km · ${r.distance_km >= 5 ? "long haul" : "short haul"}` },
  incentive_rate: { dept: "HRA", mod: "H8", label: "Incentive rates", fields: [
    { k: "kind", label: "Paid on", type: "choice", req: true, opts: [["driver_trip", "Driver – per trip"], ["operator_hour", "Operator – per operating hour"]], dflt: "driver_trip" },
    { k: "haul_class", label: "Haul class (drivers)", type: "choice", opts: [["long", "Long haul (5 km and over)"], ["short", "Short haul (under 5 km)"]] },
    { k: "equip_type", label: "Equipment type (operators)", type: "choice", opts: () => P.EQUIP_TYPES },
    { k: "activity", label: "Activity (operators)", hint: "Leave blank to cover every activity of that equipment type" },
    { k: "rate_php", label: "Rate (PHP)", type: "float", req: true },
    { k: "effective_from", label: "Effective from", type: "date" },
    { k: "remarks", label: "Remarks", type: "textarea" }, { k: "active", label: "Active", type: "bool", dflt: true }],
    sort: (a, b) => (a.kind || "").localeCompare(b.kind || "") || (a.equip_type || "").localeCompare(b.equip_type || ""),
    title: (r) => (r.kind === "driver_trip" ? `Driver – ${r.haul_class === "long" ? "long haul" : "short haul"}` : `Operator – ${P.EQUIP_TYPES.find((t) => t[0] === r.equip_type)?.[1] || r.equip_type || "any"}${r.activity ? ` · ${r.activity}` : ""}`),
    sub: (r) => `${n2(r.rate_php)} PHP ${r.kind === "driver_trip" ? "per trip" : "per hour"}${r.effective_from ? ` · from ${r.effective_from}` : ""}`,
    validate: (x) => { const e = []; if (x.kind === "driver_trip" && !x.haul_class) e.push("Choose the haul class."); if (x.kind === "operator_hour" && !x.equip_type) e.push("Choose the equipment type."); return e; } },
  rain_gauge: { mod: "V1", label: "Rain gauges", fields: [{ k: "name", label: "Gauge name", req: true }, { k: "area_id", label: "Tenement (one gauge per tenement)", type: "choice", opts: () => P.areas().map((a) => [a.id, a.name]) },
    { k: "location", label: "Location / description" }, { k: "remarks", label: "Remarks", type: "textarea" }, { k: "active", label: "Active", type: "bool", dflt: true }],
    sort: (a, b) => (a.name || "").localeCompare(b.name || ""), title: (r) => r.name, sub: (r) => (r.area_id ? P.areaName(r.area_id) : "") },
  contractor: { mods: ["MD", "HM"], label: "Agencies & contractors", fields: [{ k: "name", label: "Contractor / agency name", req: true },
    { k: "contractor_type", label: "Type", type: "choice", opts: HR.CONTRACTOR_TYPES, hint: "Security and manpower agencies are monitored by HRA; stevedoring and mining contractors by headcount" },
    { k: "contact_person", label: "Contact person" }, { k: "phone", label: "Phone" }, { k: "rate_php_per_tl", label: "Rate per truckload (PHP)", type: "float" },
    { k: "contract_no", label: "Contract no." }, { k: "contract_from", label: "Contract from", type: "date", section: "Licence, contract, accreditation" },
    { k: "contract_until", label: "Contract until", type: "date" }, { k: "licence_no", label: "Licence no. (security: RA 11917)" }, { k: "licence_until", label: "Licence valid until", type: "date" },
    { k: "accredited_until", label: "Accredited as contractor until (SHD-SOP-009)", type: "date" },
    { k: "guards_per_shift", label: "Guards required per shift (security)", type: "int" }, { k: "posts", label: "Guard posts (security)", ph: "e.g. Marayag gate, RC Camp gate" },
    { k: "remarks", label: "Remarks", type: "textarea", section: "Other" }, { k: "active", label: "Active", type: "bool", dflt: true }],
    sort: (a, b) => a.name.localeCompare(b.name), title: (c) => c.name,
    sub: (c) => [HR.CONTRACTOR_TYPES.find((t) => t[0] === c.contractor_type)?.[1], c.contact_person, c.phone, c.rate_php_per_tl != null ? `PHP ${n2(c.rate_php_per_tl)} / TL` : null,
      c.contract_no ? `contract ${c.contract_no}` : null, ...HR.agencyFlags(c).map((f) => f.text)].filter(Boolean).join(" · "),
    validate: (x, row) => (S.live("contractor").some((o) => o.name.toLowerCase() === (x.name || "").toLowerCase() && (!row || o.id !== row.id)) ? [`${x.name} is already enrolled.`] : []) },
  loading_point: { dept: "SMD", label: "Loading points", fields: [{ k: "name", label: "Name", req: true }, { k: "active", label: "Active", type: "bool", dflt: true }],
    sort: (a, b) => a.name.localeCompare(b.name), title: (l) => l.name, sub: () => "" },
};

export function master(root, app) {
  const modsOf = (v) => v.mods || [v.mod || "MD"];
  const vis = Object.entries(MASTER).filter(([, v]) => (modsOf(v).some((m) => M.canSee(m)) || M.canManage()) && (!v.dept || M.inDept(v.dept)));
  if (!master.tab || (master.tab !== "cats" && !vis.some(([k]) => k === master.tab))) master.tab = vis.some(([k]) => k === "hr_person") ? "hr_person" : vis.some(([k]) => k === "vessel") ? "vessel" : vis[0]?.[0] || "cats";
  const tabs = [...vis.map(([k, v]) => [k, v.label]), ...(M.inDept("SMD") ? [["cats", "Categories"]] : [])];
  root.append(h("div", { class: "seg wrap", style: "margin:8px 0" }, tabs.map(([k, l]) => h("button", { class: master.tab === k ? "on" : "", onclick: () => { master.tab = k; master.q = ""; app.refresh(); } }, l))));
  const ed = (MASTER[master.tab]?.mods || [MASTER[master.tab]?.mod || "MD"]).some((m) => M.canEdit(m));
  if (master.tab === "cats") {
    root.append(card(null, h("div", { class: "muted" }, "Laytime categories (spec v1.0). Count factors change per event by reviewers, per nomination for can test, and automatically for crane breakdown.")));
    root.append(h("div", { class: "list cols" }, M.categories().map((c) => h("div", { class: "item" },
      h("div", { class: "row1" }, h("span", { class: "t" }, c.name), chip(pct(c.default_factor), c.default_factor === 0 ? "f0" : c.default_factor < 1 ? "fp" : "")),
      h("div", { class: "muted" }, `${c.code}${c.is_deduction ? " · deduction" : ""}`)))));
    return;
  }
  const spec = MASTER[master.tab];
  const BARS = {
    hr_holiday: "Philippine regular holidays and special non-working days. They set the pay multipliers on the payroll workbook and the day type on attendance. Special WORKING days (e.g. the EDSA anniversary) are ordinary working days: do not enrol them.",
    hr_person: "Pay rates and government ID numbers (SSS, PhilHealth, Pag-IBIG, TIN) are not held here: keep those in the HRA local workbook. Everyone whose attendance HRA records: CPC employees, PGR and other service-provider workers, and security guards (no app sign-in needed). Employer blank = CPC. Enrol the agency under Agencies first. Stevedoring and mining contractors are counted by headcount (HRA → Agencies), not listed here.",
    equipment_unit: "Every unit of the fleet, CPC and contractor. Dump trucks run PM on the odometer (5,000 km); machines on SMR hours. Units beyond repair: Active = no.",
    contractor: "Security and manpower agencies, stevedoring, mining and other service providers. Licence, contract and accreditation dates feed the HRA alerts.",
    vessel: "Vessels that may be nominated. Particulars that belong to a voyage (ETA, cargo, draft survey) are entered on the nomination.",
  };
  if (BARS[master.tab] && ed) root.append(card(null, ...importBar(app, master.tab, BARS[master.tab])));
  const all = S.live(master.tab).sort(spec.sort);
  const rows = filterRows(spec, all, master.q);
  if (master.view === undefined) { try { master.view = localStorage.getItem("cpc_smd_master_view") || "cards"; } catch { master.view = "cards"; } }
  root.append(listBar(master, app, { count: all.length, shown: rows.length }));
  if (master.view === "table") root.append(editGrid(app, master.tab, spec, rows, ed, (r) => editMaster(app, master.tab, r)));
  else root.append(h("div", { class: "list cols" }, rows.length ? rows.map((r) => h("div", { class: "item tap", onclick: () => editMaster(app, master.tab, r) },
    h("div", { class: "row1" }, h("span", { class: "t" }, spec.title(r)), r.active === false ? chip("inactive", "f0") : null),
    spec.sub(r) ? h("div", { class: "muted" }, spec.sub(r)) : null)) : h("div", { class: "empty" }, all.length ? "Nothing matches the filter." : "None yet.")));
  if (ed) root.append(h("button", { class: "fab", "aria-label": "Add", onclick: () => editMaster(app, master.tab, null) }, "+"));
}

async function editMaster(app, table, row) {
  const spec = MASTER[table];
  const ed = (spec.mods || [spec.mod || "MD"]).some((m) => M.canEdit(m)) && (!row || M.canChange(row));
  const res = await formSheet(row ? spec.title(row) : `New – ${spec.label}`, spec.fields, row || {}, {
    readOnly: !ed, extra: [...(M.canDelete() && row ? [{ label: "Delete", kind: "danger", value: "del" }] : []),
      ...(row ? (spec.actions || []).map((x) => ({ label: x.label, value: x.value })) : [])],
    validate: spec.validate ? (x) => spec.validate(x, row) : null,
  });
  if (!res) return;
  const act = (spec.actions || []).find((x) => x.value === res.action);
  if (act) return act.run(row);
  if (res.action === "del") {
    const used = M.usedBy(row.id);
    if (used.length) {
      if ("active" in row || spec.fields.some((f) => f.k === "active")) {
        if (await confirm("Cannot delete", `${spec.title(row)} is used by ${usedText(used)}. Set it inactive instead: it leaves the pick lists and past records keep it.`, "Set inactive")) {
          await M.save(table, { active: false }, row); toast(`${spec.title(row)} set inactive`, "good"); app.refresh(true);
        }
      } else await confirm("Cannot delete", `${spec.title(row)} is used by ${usedText(used)}.`, "OK");
      return;
    }
    const reason = await deleteReason(`Delete ${spec.title(row)}`, `${spec.label}: the record leaves every list and dashboard. The audit trail keeps it.`);
    if (reason) { await M.softDelete(table, row, reason); toast("Deleted", "good"); app.refresh(true); }
    return;
  }
  if (res.action !== "ok") return;
  const vals = spec.beforeSave ? spec.beforeSave({ ...res.values }) : res.values;
  if (row) await M.save(table, vals, row); else await M.save(table, vals);
  toast("Saved", "good");
  app.refresh(true);
}

// ================================================================ users & roles
const LEVELS = [["N", "—  no access"], ["V", "View only"], ["R", "Review (read, return)"], ["E", "Encode (add / edit)"], ["A", "Approve & lock"]];
/** What a role or a person may do, in words: the screens they can work in, by department, and never a module code.
 *  Codes (M1, H2, P4 ...) key the permissions and the server's policies, so they stay internal to the app. */
function accessText(levelOf, own = null) {
  const WORK = { R: "review", E: "encode", A: "approve" };
  const byDept = new Map();
  let hidden = 0;
  for (const m of Object.keys(M.MODULES)) {
    const lv = levelOf(m);
    if (lv === "N") { hidden++; continue; }
    if (!WORK[lv]) continue;                                   // plain view is the default: not worth naming
    const d = M.moduleDept(m), key = d ? S.get("department", d)?.code || d : "shared";
    if (!byDept.has(key)) byDept.set(key, []);
    byDept.get(key).push(`${M.MODULES[m].replace(/\s*\(.*\)\s*/g, "")}${own && m in own ? "*" : ""} ${WORK[lv]}`);
  }
  const parts = [...byDept].map(([d, xs]) => `${d}: ${xs.join(", ")}`);
  if (!parts.length) parts.push(hidden >= Object.keys(M.MODULES).length ? "dashboards only" : "view only, everywhere");
  else if (hidden) parts.push("nothing elsewhere");
  return parts.join(" · ");
}
const LV_SHORT = { N: "none", "": "view", V: "view", R: "review", E: "encode", A: "approve" };
const FLAGS = [["can_approve", "Approve, lock and unlock records"], ["can_manage", "Admin – users, roles and access"], ["sees_audit", "See the audit trail"],
  ["laytime_alerts", "Receives laytime alerts"]];
const hasFlag = (u, k) => (k === "laytime_alerts" ? A.receivesLaytime(u) : M.flagOf(u, k));
const roleFlag = (r, k) => (k === "laytime_alerts" ? A.LAYTIME_ROLES.includes(r?.code) : !!r?.[k]);
const J = (x, d) => (typeof x === "string" ? (() => { try { return JSON.parse(x); } catch { return d; } })() : (x ?? d));
const depts = () => S.all("department").filter((d) => d.active !== false).sort((a, b) => a.sort_order - b.sort_order);
const deptText = (u) => { const d = M.deptsOf(u); return d.includes("*") ? "All departments" : d.join(", "); };
const admins = () => S.all("app_user").filter((u) => u.active && M.flagOf(u, "can_manage"));
export function users(root, app) {
  if (!users.tab) users.tab = "users";
  root.append(h("div", { class: "seg", style: "margin:8px 0" }, [["users", "Users"], ["roles", "Roles"]].map(([k, l]) =>
    h("button", { class: users.tab === k ? "on" : "", onclick: () => { users.tab = k; app.refresh(); } }, l))));
  const mg = M.canManage();
  root.append(card(null, h("div", { class: "muted" }, users.tab === "users"
    ? "Add people as they are hired; deactivate them when they leave (their records stay). Needs signal."
    : "What each role may do per module. Add a role for head office or other departments, then give it to a user. Needs signal.")));
  if (users.tab === "users") {
    const us = S.all("app_user").sort((a, b) => (b.active - a.active) || a.full_name.localeCompare(b.full_name));
    root.append(h("div", { class: "list cols" }, us.map((u) => h("div", { class: `item ${mg ? "tap" : ""}`, onclick: mg ? () => userSheet(app, u) : null },
      h("div", { class: "row1" }, h("span", { class: "t" }, u.full_name), u.active ? chip(M.roleName(u.role)) : chip("inactive", "f0")),
      h("div", { class: "muted" }, [u.position, u.email, deptText(u), M.flagOf(u, "can_manage") ? "Admin" : null,
        Object.keys(J(u.perms, {})).length ? "own access" : null, u.must_change_password ? "must change password" : null].filter(Boolean).join(" · "))))));
    if (mg) root.append(h("button", { class: "fab", "aria-label": "Add user", onclick: () => addUser(app) }, "+"));
  } else {
    const count = {};
    for (const u of S.all("app_user").filter((x) => x.active)) count[u.role] = (count[u.role] || 0) + 1;
    const short = { N: "–", "": "View", R: "Review", E: "Encode", A: "Approve" };
    root.append(h("div", { class: "list cols" }, M.roles().map((r) => h("div", { class: `item ${mg ? "tap" : ""}`, onclick: mg ? () => editRole(app, r) : null },
      h("div", { class: "row1" }, h("span", { class: "t" }, r.name), r.active === false ? chip("inactive", "f0") : chip(`${count[r.code] || 0} user(s)`)),
      h("div", { class: "muted" }, accessText((m) => r.perms[m] || "")),
      h("div", { class: "muted" }, [r.can_approve ? "approves" : null, r.can_manage ? "users & roles" : null, r.sees_audit ? "audit trail" : null].filter(Boolean).join(" · "))))));
    if (mg) root.append(h("button", { class: "fab", "aria-label": "New role", onclick: () => editRole(app, null) }, "+"));
  }
}

const roleOpts = () => M.roles().filter((r) => r.active !== false).map((r) => [r.code, r.name]);
export function tempPassword() {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz", D = "23456789";
  const rnd = (n) => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; };
  let s = "";
  for (let i = 0; i < 6; i++) s += A[rnd(A.length)];
  for (let i = 0; i < 4; i++) s += D[rnd(D.length)];
  return s;
}
async function callUsers(body) {
  try { return await M.ctx.cloud.manageUsers(body); }
  catch (e) { toast(e instanceof Offline ? "No signal – users can only be changed with signal" : e.message, "bad"); return null; }
}
async function afterUsers(app) { await app.syncNow(false); app.refresh(); }
async function showPassword(email, pw) {
  await sheet("Temporary password", h("div", {}, h("p", {}, `Sign-in: ${email}`), h("p", { class: "big", style: "font-family:monospace;letter-spacing:1px" }, pw),
    h("p", { class: "muted" }, "Hand it over privately. The user chooses their own password at first sign-in. This password is not shown again."),
    h("button", { class: "btn", onclick: () => navigator.clipboard?.writeText(pw).then(() => toast("Copied"), () => {}) }, "Copy")), [{ label: "Done", kind: "primary", value: 1 }]);
}

/** department chips; "All" means every department (head office, Admins) */
function deptPicker(initial) {
  let sel = new Set(initial);
  const box = h("div", { class: "chips" });
  const paint = () => {
    box.replaceChildren(h("button", { type: "button", class: sel.has("*") ? "on" : "", onclick: () => { sel = sel.has("*") ? new Set() : new Set(["*"]); paint(); } }, "All"),
      ...depts().map((d) => h("button", { type: "button", title: `${d.name} (${d.division})`, class: sel.has(d.code) || sel.has("*") ? "on" : "",
        onclick: () => { sel.delete("*"); sel.has(d.code) ? sel.delete(d.code) : sel.add(d.code); paint(); } }, d.code)));
  };
  paint();
  return { el: box, value: () => (sel.has("*") ? ["*"] : [...sel]) };
}

async function addUser(app) {
  let dp;
  const res = await formSheet("Add user", [{ k: "full_name", label: "Full name", req: true }, { k: "position", label: "Position" },
    { k: "role", label: "Role", type: "choice", req: true, opts: roleOpts }, { k: "email", label: "Email (sign-in)", req: true }], {},
    { validate: (x) => (/^[^@\s]+@[^@\s]+$/.test(x.email || "") ? (dp.value().length ? [] : ["Choose the department this person works in. An Admin can add more later."]) : ["Enter a valid email."]),
      onBuild: (f) => { dp = deptPicker([]); f.inputs.email.closest(".field").after(h("div", { class: "field" },
        h("span", {}, "Department(s) – their own only; an Admin can add more later"), dp.el)); } });
  if (!res || res.action !== "ok") return;
  const pw = tempPassword();
  const v = res.values;
  if (!(await callUsers({ action: "create", email: v.email, full_name: v.full_name, position: v.position, role: v.role, departments: dp.value(), temp_password: pw }))) return;
  await showPassword(v.email, pw);
  afterUsers(app);
}

async function userSheet(app, u) {
  const own = J(u.perms, {});
  const a = await sheet(u.full_name, h("div", { class: "kvlist" }, kvRow("Role", M.roleName(u.role)), kvRow("Position", u.position || "–"),
    kvRow("Email", u.email), kvRow("Department(s)", deptText(u)), kvRow("Active", u.active ? "Yes" : "No"),
    kvRow("Access", accessText((m) => M.levelOf(u, m), own)),
    kvRow("Rights", FLAGS.filter(([k]) => hasFlag(u, k)).map(([, l]) => l).join(" · ") || "–"),
    Object.keys(own).length ? h("p", { class: "muted" }, "* set for this person (differs from the role)") : null),
    [{ label: "Reset password", value: "reset" }, { label: u.active ? "Deactivate" : "Reactivate", kind: u.active ? "danger" : "good", value: "toggle" },
      { label: "Access", value: "access" }, { label: "Edit", kind: "primary", value: "edit" }]);
  if (a === "access") return accessSheet(app, u);
  if (a === "edit") {
    const res = await formSheet(`Edit ${u.full_name}`, [{ k: "full_name", label: "Full name", req: true }, { k: "position", label: "Position" },
      { k: "role", label: "Role", type: "choice", req: true, opts: roleOpts }], u);
    if (!res || res.action !== "ok") return;
    if (await callUsers({ action: "update", id: u.id, full_name: res.values.full_name, position: res.values.position || "", role: res.values.role })) afterUsers(app);
  }
  if (a === "toggle") {
    const verb = u.active ? "Deactivate" : "Reactivate";
    if (u.id === M.ctx.user.id && u.active) return toast("You cannot deactivate your own account", "bad");
    if (await confirm(verb, `${verb} ${u.full_name}?`, verb, u.active ? "danger" : "primary") && await callUsers({ action: "update", id: u.id, active: !u.active })) afterUsers(app);
  }
  if (a === "reset" && await confirm("Reset password", `Give ${u.full_name} a new temporary password?`, "Reset")) {
    const pw = tempPassword();
    if (await callUsers({ action: "reset_password", id: u.id, temp_password: pw })) { await showPassword(u.email, pw); afterUsers(app); }
  }
}

/** what this one person may see and do: departments, a level per module (role default or own), and rights */
async function accessSheet(app, u) {
  const own = J(u.perms, {}), flags = J(u.flags, {});
  const dp = deptPicker(M.deptsOf(u));
  const r = M.roleDef(u.role);
  const mods = Object.entries(M.MODULES).map(([m, name]) => {
    const def = r && r.active !== false ? (r.perms[m] || "") : "";
    const s = select([["~", `Role default (${LV_SHORT[def]})`], ...LEVELS], m in own ? own[m] : "~");
    return { m, name, s };
  });
  const fl = FLAGS.map(([k, l]) => ({ k, l, s: select([["~", `Role default (${roleFlag(r, k) ? "yes" : "no"})`], ["1", "Yes"], ["0", "No"]],
    typeof flags[k] === "boolean" ? (flags[k] ? "1" : "0") : "~") }));
  const body = h("div", {},
    h("p", { class: "muted" }, `Role: ${M.roleName(u.role)}. Leave "Role default" unless this person needs more or less than the role gives. The server enforces this and the audit trail records each change.`),
    h("div", { class: "field" }, h("span", {}, "Department(s) – which dashboards and records this person works in"), dp.el),
    h("div", { class: "fl" }, "Access per module"),
    h("table", { class: "access" }, mods.map((x) => h("tr", {}, h("td", {}, h("b", {}, x.m), " ", x.name), h("td", {}, x.s)))),
    h("div", { class: "fl", style: "margin-top:10px" }, "Rights"),
    h("table", { class: "access" }, fl.map((x) => h("tr", {}, h("td", {}, x.l), h("td", {}, x.s)))));
  if (await sheet(`Access – ${u.full_name}`, body, [{ label: "Cancel", value: null }, { label: "Save access", kind: "primary", value: "ok" }], { width: 640 }) !== "ok") return;
  const departments = dp.value();
  if (!departments.length) return toast("Choose at least one department", "bad");
  const perms = Object.fromEntries(mods.filter((x) => x.s.value !== "~").map((x) => [x.m, x.s.value]));
  const nflags = Object.fromEntries(fl.filter((x) => x.s.value !== "~").map((x) => [x.k, x.s.value === "1"]));
  const willManage = "can_manage" in nflags ? nflags.can_manage : !!r?.can_manage;
  if (u.id === M.ctx.user.id && !willManage) return toast("You cannot remove your own Admin right", "bad");
  if (Object.values(perms).includes("A") && !("can_approve" in nflags) && !r?.can_approve) nflags.can_approve = true;
  const nAdmins = admins().filter((x) => x.id !== u.id).length + (willManage && u.active ? 1 : 0);
  if (willManage && !M.flagOf(u, "can_manage") && nAdmins > 3 &&
    !(await confirm("More than 3 Admins", `This makes ${nAdmins} Admins. The plan is 2–3 (IDM Superintendent, OM, RM). Continue?`, "Continue"))) return;
  if (await callUsers({ action: "update", id: u.id, departments, perms, flags: nflags })) { toast("Access saved"); afterUsers(app); }
}

function roleCode(name) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 30) || "role";
  const taken = new Set(S.all("app_role_def").map((r) => r.code));
  let code = base, i = 2;
  while (taken.has(code)) code = `${base}_${i++}`;
  return code;
}

async function editRole(app, role) {
  const fields = [{ k: "name", label: "Role name", req: true, ph: "e.g. General Manager, VP Operations" },
    ...Object.entries(M.MODULES).map(([code, name]) => ({ k: `p_${code}`, label: name, type: "choice", req: true, opts: LEVELS, dflt: "V",
      section: `Access · ${M.moduleDept(code) ? S.get("department", M.moduleDept(code))?.name || M.moduleDept(code) : "shared"}` })),
    { k: "can_approve", label: "Can approve, lock and unlock records", type: "bool", dflt: false, section: "Rights" },
    { k: "can_manage", label: "Admin – users, roles and access", type: "bool", dflt: false, section: "Rights" },
    { k: "sees_audit", label: "Can see the audit trail", type: "bool", dflt: false, section: "Rights" },
    { k: "active", label: "Active (can be given to users)", type: "bool", dflt: true, section: "Rights" }];
  const vals = role ? { name: role.name, can_approve: role.can_approve, can_manage: role.can_manage, sees_audit: role.sees_audit, active: role.active !== false,
    ...Object.fromEntries(Object.keys(M.MODULES).map((m) => [`p_${m}`, role.perms[m] || "V"])) } : {};
  const holders = role ? S.all("app_user").filter((u) => u.role === role.code) : [];
  const res = await formSheet(role ? role.name : "New role", fields, vals, {
    extra: role && !role.built_in ? [{ label: "Delete role", value: "del", kind: "danger" }] : [],
    onBuild: (f) => {
      if (role?.code === "admin") { f.inputs.can_manage.disabled = true; f.inputs.active.disabled = true; }
      const quick = h("div", { class: "inrow", style: "margin:6px 0" }, [["All: view only", "V"], ["All: approve", "A"], ["Clear", "N"]].map(([t, lvl]) =>
        h("button", { class: "btn small", type: "button", onclick: () => { for (const m of Object.keys(M.MODULES)) f.inputs[`p_${m}`].value = lvl; } }, t)));
      f.inputs[`p_${Object.keys(M.MODULES)[0]}`].closest(".field").before(quick);
    },
    validate: (x) => (!role && S.all("app_role_def").some((r) => r.name.toLowerCase() === x.name.toLowerCase()) ? ["A role with this name already exists."] : []),
  });
  if (!res) return;
  if (res.action === "del") {
    if (role.code === M.ctx.user.role) return toast("You cannot delete your own role.", "bad");
    if (holders.length) return toast(`${holders.length} user(s) still have this role: ${holders.slice(0, 3).map((u) => u.full_name).join(", ")}${holders.length > 3 ? "…" : ""}. Move them to another role first.`, "bad");
    if (!(await confirm("Delete role", `Delete "${role.name}"? Nobody has it, so nothing else changes. This cannot be undone.`, "Delete"))) return;
    try { await M.ctx.cloud.del("app_role_def", "code", role.code); }
    catch (e) { return toast(e instanceof Offline ? "No signal – roles can only be changed with signal" : `The server refused the delete: ${e.message}`, "bad"); }
    await S.remove("app_role_def", [role.code]);
    toast("Role deleted", "good");
    return app.refresh();
  }
  if (res.action !== "ok") return;
  const x = res.values;
  const perms = Object.fromEntries(Object.keys(M.MODULES).map((m) => [m, x[`p_${m}`]]).filter(([, l]) => l && l !== "V"));   // view only is the default (not stored)
  let canApprove = x.can_approve;
  if (Object.values(perms).includes("A")) canApprove = true;          // approving in a module needs the approve right
  const row = { code: role ? role.code : roleCode(x.name), name: x.name, perms, can_approve: canApprove,
    can_manage: role?.code === "admin" ? true : x.can_manage, sees_audit: x.sees_audit, active: role?.code === "admin" ? true : x.active,
    sort_order: role ? role.sort_order : 80, built_in: role ? !!role.built_in : false, updated_by: M.ctx.user.id };
  if (role && role.code === M.ctx.user.role && !row.can_manage) return toast("You cannot remove the user-management right from your own role.", "bad");
  try {
    await M.ctx.cloud.upsert("app_role_def", [row], "code");
  } catch (e) {
    return toast(e instanceof Offline ? "No signal – roles can only be changed with signal" : `The server refused the change: ${e.message}`, "bad");
  }
  await S.put("app_role_def", [row]);
  toast("Role saved", "good");
  app.refresh();
}

// ================================================================ audit trail
export async function audit(root, app) {
  const q = h("input", { placeholder: "Filter: table, action, person, text…", value: audit.q || "" });
  root.append(card(null, h("div", { class: "muted" }, "Changes from every laptop and phone (newest first, last 300). Needs signal; without signal only this phone's own changes show."), q));
  const box = h("div", { class: "list" }, h("div", { class: "empty" }, "Loading…"));
  root.append(box);
  let rows, online = true;
  try { rows = await M.ctx.cloud.select("audit_log", { select: "*", order: "changed_at.desc", limit: "300" }); }
  catch (e) { online = false; rows = (await S.list("audit")).sort((a, b) => ms(b.changed_at) - ms(a.changed_at)).slice(0, 300); }
  const paint = () => {
    const f = q.value.trim().toLowerCase();
    audit.q = q.value;
    const show = rows.filter((r) => !f || `${r.table_name} ${r.action} ${M.userName(r.changed_by)} ${r.device_id} ${r.new_values}`.toLowerCase().includes(f));
    box.replaceChildren(...(show.length ? show.map((r) => h("div", { class: "item" },
      h("div", { class: "row1" }, h("span", { class: "t" }, `${r.table_name.replace(/_/g, " ")} · ${r.action}`), h("span", { class: "when" }, fmt(r.changed_at))),
      h("div", { class: "muted" }, `${M.userName(r.changed_by) || "?"} · ${r.device_id || "server"}`),
      r.new_values ? h("div", { class: "mono" }, String(r.new_values).slice(0, 220)) : null)) : [h("div", { class: "empty" }, online ? "No changes found." : "No signal – no changes on this phone.")]));
  };
  q.oninput = paint;
  paint();
}
