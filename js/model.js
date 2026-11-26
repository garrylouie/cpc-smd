// Business rules on the phone — the same rules as the desktop app (app/services.py, app/config.py).
import * as S from "./store.js";
import * as L from "./laytime.js";
import { DEFAULT_GRACE_H, DESPATCH_PCT, fmt, iso, ms, nowIso, shiftWindow, uuid, uuid5 } from "./util.js";

export const ctx = { user: null, device: null, site_id: null, cloud: null, online: navigator.onLine };

// ------------------------------------------------------------------ roles
export const MODULES = { M0: "Nominations", M1: "SOF Events", M2: "Draft Survey / Daily Update", M3: "LCT / Barge Trips",
  M8: "Anchorage & Shifting", M9: "Shift Attendance", M10: "Shift Turnover", MD: "Master Data" };
const ALL_A = { M0: "A", M1: "A", M2: "A", M3: "A", M8: "A", M9: "A", M10: "A", MD: "A" };
const BUILT_IN = [   // used only until the first sync brings the server's role table
  ["shipment_clerk", "Shipment Clerk", { M0: "E", M1: "R", M2: "R", M3: "E", M8: "R", M9: "R", M10: "R" }, 0, 0, 0],
  ["vessel_monitoring", "Vessel Monitoring", { M1: "E", M3: "E", M8: "E", M9: "E", M10: "E" }, 0, 0, 0],
  ["draft_surveyor", "Draft Surveyor", { M0: "E", M1: "E", M2: "E", M8: "E", M9: "E", M10: "E" }, 0, 0, 0],
  ["sdm_supervisor_foreman", "SDM Supervisor / Foreman", { M1: "E", M3: "E", M8: "E", M9: "E", M10: "E" }, 0, 0, 0],
  ["smd_superintendent", "SMD Superintendent", { M0: "E", M1: "R", M2: "R", M3: "R", M8: "R", M9: "R", M10: "R" }, 0, 0, 1],
  ["om", "Operations Manager", ALL_A, 1, 1, 1], ["rm", "Resident Mine Manager", ALL_A, 1, 1, 1], ["admin", "Admin", ALL_A, 1, 1, 1],
];

function roleDef(code) {
  const r = S.get("app_role_def", code);
  if (r) return { ...r, perms: typeof r.perms === "string" ? JSON.parse(r.perms || "{}") : (r.perms || {}) };
  const b = BUILT_IN.find((x) => x[0] === code);
  return b ? { code, name: b[1], perms: b[2], can_approve: !!b[3], can_manage: !!b[4], sees_audit: !!b[5], active: true } : null;
}
export const roleName = (code) => roleDef(code)?.name || code || "";
export const perm = (module, role = ctx.user?.role) => { const r = roleDef(role); return r && r.active !== false ? (r.perms[module] || "") : ""; };
export const canEdit = (module) => ["E", "A"].includes(perm(module));
export const canSee = (module) => ["R", "E", "A"].includes(perm(module));
export const isApprover = () => { const r = roleDef(ctx.user?.role); return !!(r && r.active !== false && r.can_approve); };

// --------------------------------------------------------------- writing
const SYNC_COLS = ["id", "site_id", "status", "row_version", "created_at", "created_by", "updated_at", "updated_by",
  "deleted_at", "device_id"];
const DEFAULTS = {
  sof_event: { nomination_id: null, event_time: null, description: "", category_id: null, factor: 1, factor_change_reason: null,
    milestone: null, holds_cranes: null, cranes_down: null, cranes_down_ids: null, gangs: null, lct_trip_id: null,
    late_entry_reason: null },
  lct_trip: { nomination_id: null, trip_ticket_no: "", trip_date: null, craft_id: null, tug_id: null, ore_type: null, weather: null,
    loading_point_id: null, tx_operator: null, equipment_id: null, arrival_causeway: null, loading_start: null, loading_end: null,
    departure_causeway: null, alongside_mv: null, unloading_start: null, unloading_end: null, cast_off: null,
    return_arrival: null, tl_cpc: 0, tl_mmo: 0, assigned_to: null, field_notes: null },
  vessel_position: { nomination_id: null, anchorage_point_id: null, from_point_id: null, shift_start: null, anchored_at: null,
    reason: null, requested_by: null, sof_event_id: null },
  work_shift: { shift_date: null, shift: null, starts_at: null, ends_at: null },
  shift_attendance: { work_shift_id: null, personnel_id: null, nomination_id: null, attendance: "present", time_in: null,
    time_out: null, hatch_gang: null, remarks: null },
  turnover_report: { work_shift_id: null, nomination_id: null, prepared_by: null, prepared_at: null, vessel_status: null,
    cargo_this_shift_wmt: null, cargo_to_date_wmt: null, lct_status: null, delays_summary: null, weather_sea: null,
    equipment_issues: null, safety_environment: null, pending_instructions: "", attendance_summary: null,
    acknowledged_by: null, acknowledged_at: null },
};

/** create (no id) or update a row: stamps it, queues it for upload and writes the audit trail */
export async function save(table, fields, existing = null) {
  const now = nowIso();
  const u = ctx.user?.id || null;
  let row, action;
  if (existing) {
    row = { ...existing, ...fields, row_version: (existing.row_version || 1) + 1, updated_at: now, updated_by: u,
            device_id: ctx.device };
    action = fields.deleted_at ? "delete" : "update";
  } else {
    row = { ...(DEFAULTS[table] || {}), ...fields, id: fields.id || uuid(), site_id: ctx.site_id, status: fields.status || "draft",
            row_version: 1, created_at: now, created_by: u, updated_at: now, updated_by: u, deleted_at: null, device_id: ctx.device };
    action = "insert";
  }
  delete row.server_updated_at;
  const changed = existing ? Object.fromEntries(Object.keys(fields).map((k) => [k, existing[k]])) : null;
  const audit = { site_id: ctx.site_id, table_name: table, row_id: row.id, action,
                  old_values: changed ? JSON.stringify(changed) : null, new_values: JSON.stringify(fields),
                  changed_by: u, device_id: ctx.device, changed_at: now };
  await S.writeLocal(table, row, audit);
  return row;
}
export const softDelete = (table, row) => save(table, { deleted_at: nowIso() }, row);
export const payloadColumns = (table, row) => {
  const cols = new Set([...SYNC_COLS, ...Object.keys(DEFAULTS[table] || {}), ...Object.keys(row)]);
  cols.delete("server_updated_at");
  return Object.fromEntries([...cols].map((k) => [k, row[k] ?? null]));
};

// ------------------------------------------------------------- shipments
export const MILESTONES = { arrival_pilot_station: "Arrived at pilot station", nor1_tendered: "1st NOR tendered",
  nor2_tendered: "2nd NOR tendered", anchored: "Anchored at loading position", nor_accepted: "NOR accepted",
  commenced_loading: "Commenced loading", completed_loading: "Completed loading", documents_on_board: "Documents on board",
  sailed: "Sailed" };
export const SHIFT_REASONS = { charterer_buyer_request: "Charterer / buyer request", weather_sea: "Weather / sea condition",
  master_decision: "Master's decision", port_authority: "Port / authority", other: "Other" };

export const cargoQty = (n) => n.bl_qty_wmt || n.stowage_plan_wmt;
export const vesselOf = (n) => S.get("vessel", n?.vessel_id);
export const nomLabel = (n) => `${n.shipment_no} – ${vesselOf(n)?.name || "?"} (${n.season})`;
export const categories = () => S.all("activity_category").filter((c) => c.active !== false).sort((a, b) => a.sort_order - b.sort_order);
export const category = (code) => S.all("activity_category").find((c) => c.code === code);
export const catById = (id) => S.get("activity_category", id);

export function nominations() {
  return S.live("nomination").sort((a, b) => (b.season - a.season) || String(b.shipment_no).localeCompare(a.shipment_no));
}

export function eventsFor(nomId) {
  return S.live("sof_event").filter((e) => e.nomination_id === nomId).sort((a, b) => ms(a.event_time) - ms(b.event_time));
}

export function milestoneTime(events, code, first = true) {
  const ts = events.filter((e) => e.milestone === code).map((e) => ms(e.event_time));
  return ts.length ? (first ? Math.min(...ts) : Math.max(...ts)) : null;
}

export function laytimeWindow(nom, events) {
  const start = L.commencement(milestoneTime(events, "nor2_tendered"), milestoneTime(events, "commenced_loading"),
    nom.grace_hours || DEFAULT_GRACE_H, ms(nom.laytime_start_override));
  const end = ms(nom.laytime_end_override) ?? milestoneTime(events, "completed_loading", false);
  return [start, end];
}

export function laytimeFor(nom, asOf = null) {
  const events = eventsFor(nom.id);
  const [start, end] = laytimeWindow(nom, events);
  let liveEnd = end ?? asOf ?? Date.now();
  if (asOf != null && end != null) liveEnd = Math.min(end, asOf);
  const evs = events.map((e) => ({ time: ms(e.event_time), factor: e.factor, category: catById(e.category_id)?.code || "",
    description: e.description, milestone: e.milestone }));
  return L.compute(evs, L.allowedDays(cargoQty(nom), nom.cp_load_rate_wmt_day), start, liveEnd,
    nom.dem_rate_usd_day || 0, nom.despatch_pct || DESPATCH_PCT);
}

export function resolveFactor(nom, cat, cranesDown = null) {
  if (cat.code === "can_test") return nom.can_test_factor ?? 0.25;
  if (cat.code === "crane_breakdown") return L.craneFactor(vesselOf(nom)?.cranes_no, cranesDown);
  return cat.default_factor;
}

export function reportsFor(nomId) {
  return S.live("draft_survey_report").filter((r) => r.nomination_id === nomId).sort((a, b) => a.report_no - b.report_no);
}

/** new SOF event, with the nomination state moves the desktop makes */
export async function addEvent(nom, fields) {
  const ev = await save("sof_event", { nomination_id: nom.id, ...fields });
  const m = fields.milestone;
  let state = null;
  if (m === "commenced_loading" && ["nominated", "accepted", "arrived"].includes(nom.state)) state = "loading";
  else if (m === "completed_loading") state = "completed";
  else if (m === "arrival_pilot_station" && ["nominated", "accepted"].includes(nom.state)) state = "arrived";
  if (state && nom.status === "draft") await save("nomination", { state }, nom);
  return ev;
}

// ------------------------------------------------------------------- LCT
export const tlTotal = (t) => (t.tl_cpc || 0) + (t.tl_mmo || 0);
const hrs = (a, b) => (a && b ? (ms(b) - ms(a)) / 3600e3 : null);
export const TRIP_STEPS = [["arrival_causeway", "Arrival at causeway"], ["loading_start", "Loading start"],
  ["loading_end", "Loading end"], ["departure_causeway", "Departure from causeway"], ["alongside_mv", "Alongside MV"],
  ["unloading_start", "Start unloading"], ["unloading_end", "End unloading"], ["cast_off", "Cast off"],
  ["return_arrival", "Return arrival"]];

export function tripMetrics(t) {
  const m = { loading_h: hrs(t.loading_start, t.loading_end), travel_out_h: hrs(t.departure_causeway, t.alongside_mv),
    unloading_h: hrs(t.unloading_start || t.alongside_mv, t.unloading_end || t.cast_off),
    travel_back_h: hrs(t.cast_off, t.return_arrival), wait_at_port_h: hrs(t.arrival_causeway, t.loading_start) };
  const parts = [m.loading_h, m.travel_out_h, m.unloading_h, m.travel_back_h];
  m.cycle_h = parts.every((p) => p != null) ? parts.reduce((a, b) => a + b, 0) : null;
  const c = S.get("craft", t.craft_id);
  if (c) {
    const idx = [c.idx_loading_h, c.idx_travel_out_h, c.idx_unloading_h, c.idx_travel_back_h];
    m.index_cycle_h = idx.every((i) => i != null) ? idx.reduce((a, b) => a + b, 0) : null;
    m.variance_h = m.cycle_h != null && m.index_cycle_h ? m.cycle_h - m.index_cycle_h : null;
  }
  return m;
}

export function checkTripTimes(t) {
  const known = TRIP_STEPS.filter(([k]) => t[k]).map(([k, n]) => [n, ms(t[k])]);
  const errs = [];
  for (let i = 1; i < known.length; i++) if (known[i][1] < known[i - 1][1]) errs.push(`${known[i][0]} is earlier than ${known[i - 1][0]}.`);
  return errs;
}

export const tripsFor = (nomId) => S.live("lct_trip").filter((t) => t.nomination_id === nomId)
  .sort((a, b) => (ms(b.loading_start || b.arrival_causeway || b.created_at) - ms(a.loading_start || a.arrival_causeway || a.created_at)));

// ------------------------------------------------------------- anchorage
export const pointLabel = (p) => (p ? `P${p.point_no}${p.name ? " – " + p.name : ""}` : "?");
export function currentPosition(nomId) {
  return S.live("vessel_position").filter((v) => v.nomination_id === nomId)
    .sort((a, b) => ms(b.anchored_at) - ms(a.anchored_at))[0] || null;
}

/** arrival at, or shift to, an anchorage point; a shift also writes the M1 event (like the desktop) */
export async function recordPosition(nom, { pointId, anchoredAt, fromPointId = null, shiftStart = null, reason = null, requestedBy = null }) {
  let evId = null;
  if (fromPointId && shiftStart) {
    const cat = category(reason === "charterer_buyer_request" ? "shift_charterer" : "shift_other");
    const desc = `Vessel shifting ${pointLabel(S.get("anchorage_point", fromPointId))} → ${pointLabel(S.get("anchorage_point", pointId))} ` +
      `(${SHIFT_REASONS[reason || "other"]})` + (requestedBy ? `, requested by ${requestedBy}` : "");
    const ev = await save("sof_event", { nomination_id: nom.id, event_time: shiftStart, category_id: cat.id,
      factor: resolveFactor(nom, cat), description: desc });
    evId = ev.id;
  }
  return save("vessel_position", { nomination_id: nom.id, anchorage_point_id: pointId, from_point_id: fromPointId,
    shift_start: shiftStart, anchored_at: anchoredAt, reason, requested_by: requestedBy, sof_event_id: evId });
}

// ---------------------------------------------------------------- shifts
export function findShift(date, code) {
  return S.live("work_shift").find((w) => w.shift_date === date && w.shift === code) || null;
}
export async function getOrCreateShift(date, code) {
  const ws = findShift(date, code);
  if (ws) return ws;
  const [a, b] = shiftWindow(date, code);
  const id = await uuid5(`work_shift:${ctx.site_id}:${date}:${code}`);     // same id as on the laptops
  return save("work_shift", { id, shift_date: date, shift: code, starts_at: a, ends_at: b });
}
export const attendanceFor = (wsId) => S.live("shift_attendance").filter((a) => a.work_shift_id === wsId);
export const PRESENT = ["present", "late", "half_shift"];

export function attendanceSummary(ws) {
  const rows = ws ? attendanceFor(ws.id) : [];
  if (!rows.length) return "No attendance recorded.";
  const out = [];
  for (const [grp, label] of [["stevedore", "Stevedores"], ["smd_staff", "SMD staff"]]) {
    const g = rows.filter((r) => S.get("personnel", r.personnel_id)?.grp === grp);
    if (!g.length) continue;
    const cnt = (k) => g.filter((r) => r.attendance === k).length;
    const pos = {};
    for (const r of g) if (PRESENT.includes(r.attendance)) { const p = S.get("personnel", r.personnel_id).position; pos[p] = (pos[p] || 0) + 1; }
    const posTxt = Object.keys(pos).sort().map((p) => `${p} ${pos[p]}`).join(", ");
    out.push(`${label}: ${cnt("present") + cnt("late") + cnt("half_shift")} present / ${g.length} listed ` +
      `(absent ${cnt("absent")}, leave ${cnt("leave")})` + (posTxt ? " – " + posTxt : ""));
  }
  return out.join("\n");
}

/** auto text for the turnover report (same as the desktop) */
export function turnoverPrefill(ws, nom) {
  const d = { attendance_summary: attendanceSummary(ws) };
  if (!nom) return d;
  const a = ms(ws.starts_at), b = ms(ws.ends_at);
  const events = eventsFor(nom.id);
  const inShift = events.filter((e) => ms(e.event_time) >= a && ms(e.event_time) < b);
  const last = events.filter((e) => ms(e.event_time) < b);
  const pos = currentPosition(nom.id);
  const status = [];
  if (pos) status.push(`Anchorage: ${pointLabel(S.get("anchorage_point", pos.anchorage_point_id))} (since ${fmt(pos.anchored_at)})`);
  if (last.length) {
    const e = last[last.length - 1];
    status.push(`Last event ${fmt(e.event_time)}: ${e.description}`);
    if (e.holds_cranes) status.push(`Holds/cranes working: ${e.holds_cranes}` + (e.gangs ? `, ${e.gangs} gangs` : ""));
  }
  const now = Date.now();
  const upto = now >= a && now < b ? now : b;
  const res = laytimeFor(nom, upto);
  status.push(`Laytime used ${res.usedDays.toFixed(4)} d of ${res.allowedDays.toFixed(4)} d ` +
    `(${res.expiryTime != null ? "ON DEMURRAGE" : res.remainingDays.toFixed(4) + " d remaining"})`);
  d.vessel_status = status.join("\n");
  const [, cats] = L.usedBetween(res, a, upto);
  const stops = Object.entries(cats).filter(([k]) => !["loading", "can_test_concurrent", "barge_shifting"].includes(k))
    .sort((x, y) => y[1] - x[1]);
  const title = (k) => k.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  d.delays_summary = stops.map(([k, v]) => `${title(k)}: ${v.toFixed(2)} h`).join("\n") || "No stoppages.";
  const lines = [];
  let tlShift = 0;
  for (const t of tripsFor(nom.id)) {
    const name = S.get("craft", t.craft_id)?.name || "?";
    if (t.alongside_mv && ms(t.alongside_mv) < b && (!t.cast_off || ms(t.cast_off) >= b)) lines.push(`${name}: ALONGSIDE MV since ${fmt(t.alongside_mv, false)} (${tlTotal(t)} TL)`);
    else if (t.departure_causeway && ms(t.departure_causeway) < b && !t.alongside_mv) lines.push(`${name}: EN ROUTE to MV (${tlTotal(t)} TL)`);
    else if (t.loading_start && ms(t.loading_start) < b && !t.departure_causeway) lines.push(`${name}: LOADING at causeway`);
    if (t.cast_off && ms(t.cast_off) >= a && ms(t.cast_off) < b) tlShift += tlTotal(t);
  }
  d.lct_status = lines.join("\n") || "No LCT/barge in progress.";
  const reps = reportsFor(nom.id).filter((r) => ms(r.survey_as_of) <= b);
  const loaded = reps.reduce((s, r) => s + (r.loaded_today_wmt || 0), 0);
  const tls = reps.reduce((s, r) => s + (r.truckloads_today || 0), 0);
  const factor = tls ? loaded / tls : null;
  d.cargo_to_date_wmt = loaded || null;
  d.cargo_this_shift_wmt = factor ? Math.round(tlShift * factor) : null;
  d.delays_summary += `\nEvents this shift: ${inShift.length}; TL discharged to MV: ${tlShift}`;
  return d;
}

// ------------------------------------------------------------- approvals
export const STATUS_LABEL = { draft: "Draft", submitted: "Submitted", approved: "Approved", locked: "Locked" };

export function shipmentRecords(nomId) {
  const out = [["nomination", S.get("nomination", nomId)]];
  for (const t of ["sof_event", "draft_survey_report", "vessel_position", "nomination_eta"]) {
    for (const r of S.live(t)) if (r.nomination_id === nomId) out.push([t, r]);
  }
  return out;
}
export function shiftRecords(ws) {
  const out = [["work_shift", ws]];
  for (const t of ["shift_attendance", "turnover_report"]) for (const r of S.live(t)) if (r.work_shift_id === ws.id) out.push([t, r]);
  return out;
}

/** Encoders change drafts only; approvers may also change submitted/approved; nobody changes locked. */
export const canChange = (row) => row.status === "draft" || (isApprover() && ["submitted", "approved"].includes(row.status));

export async function setStatus(records, next, reason = null) {
  const from = { submitted: ["draft"], approved: ["draft", "submitted"], locked: ["draft", "submitted", "approved"],
                 draft: ["submitted", "approved", "locked"] }[next];
  let n = 0;
  for (const [t, r] of records) {
    if (r && from.includes(r.status)) {
      const extra = next === "approved" && t === "nomination" ? { approved_by: ctx.user.id, approved_at: nowIso() } : {};
      await save(t, { status: next, ...extra }, r);
      n++;
    }
  }
  if (n && reason) {
    const [t, head] = records[0];
    await S.add("audit", { site_id: ctx.site_id, table_name: t, row_id: head.id, action: "note",
      old_values: null, new_values: JSON.stringify({ status: next, reason }), changed_by: ctx.user.id,
      device_id: ctx.device, changed_at: nowIso() });
  }
  return n;
}

/** a unit's overall status: the least advanced status among its records */
export function unitStatus(records) {
  const order = ["draft", "submitted", "approved", "locked"];
  const sts = records.filter(([, r]) => r).map(([, r]) => r.status || "draft");
  return sts.length ? order[Math.min(...sts.map((s) => order.indexOf(s)))] : "draft";
}

export { iso, ms };
