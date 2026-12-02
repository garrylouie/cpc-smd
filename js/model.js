// Business rules on the phone — the same rules as the desktop app (app/services.py, app/config.py).
import * as S from "./store.js";
import * as L from "./laytime.js";
import { DEFAULT_GRACE_H, DESPATCH_PCT, fmt, iso, ms, nowIso, shiftWindow, uuid, uuid5 } from "./util.js";

export const ctx = { user: null, device: null, site_id: null, cloud: null, online: navigator.onLine };

// ------------------------------------------------------------------ roles
/** screens kept out of the menu for now, to keep it short. Take a code out of this list and the screen is back. */
export const HIDDEN_TABS = new Set(["lineup", "turnover"]);
export const MODULES = { M0: "Nominations", M1: "SOF Events", M2: "Draft Survey / Daily Update", M3: "LCT / Barge Trips",
  M4: "Vessel Performance", M8: "Anchorage & Shifting", M9: "Shift Attendance", M10: "Shift Turnover", MD: "Master Data (shared)",
  PM: "MPD Master Data", P1: "Shift Line-up & Log", P2: "Trip Tickets", P3: "Stockyard & Reclaim", P4: "Shift Lock & Production Reports",
  EM: "EMD Master Data (register, PM intervals)", E1: "Unit Status & SMR", E2: "Breakdowns & Work Orders", E3: "PM Planning & Extensions",
  E4: "Fuel Accountability (EMD)", E5: "EMD KPIs & Reports", SM: "SCM Master Data (tanks, fuel trucks)", S1: "Fuel Depot & Dispensing",
  HM: "HRA Master Data (people, holidays, leave credits)", H1: "Rosters (F-015)", H2: "Timekeeping & Attendance", H3: "Overtime, Leave & Corrections",
  H4: "Cut-off & Payroll Time Summary", H5: "Agencies, Guards & Contractor Headcount", H6: "HRA Reports", H7: "Performance Appraisal (heads)", H8: "Incentive Rates (restricted)",
  V1: "Rainfall Record (rain gauges)", V2: "Environment Reports", Q1: "Plan & Targets (monthly KPI plan)", Q2: "MPE Dashboard (actual vs plan)" };
const ALL_A = Object.fromEntries(Object.keys(MODULES).map((m) => [m, "A"]));
/** which department a module belongs to (migration 013 module_dept): M* SMD, P* MPD, E* EMD, S* SCM, MD every department */
export const moduleDept = (m) => (m === "MD" ? null : ({ M: "SMD", P: "MPD", E: "EMD", S: "SCM", H: "HRA", V: "ENV", Q: "MPE" })[m[0]] || null);
const BUILT_IN = [   // used only until the first sync brings the server's role table
  ["shipment_clerk", "Shipment Clerk", { M4: "R", M0: "E", M1: "R", M2: "R", M3: "E", M8: "R", M9: "R", M10: "R" }, 0, 0, 0],
  ["vessel_monitoring", "Vessel Monitoring", { M1: "E", M3: "E", M8: "E", M9: "E", M10: "E" }, 0, 0, 0],
  ["draft_surveyor", "Draft Surveyor", { M4: "R", M0: "E", M1: "E", M2: "E", M8: "E", M9: "E", M10: "E" }, 0, 0, 0],
  ["sdm_supervisor_foreman", "SDM Supervisor / Foreman", { M1: "E", M3: "E", M8: "E", M9: "E", M10: "E" }, 0, 0, 0],
  ["smd_superintendent", "SMD Superintendent", { M4: "A", M0: "E", M1: "R", M2: "R", M3: "R", M8: "R", M9: "R", M10: "R" }, 0, 0, 1],
  ["om", "Operations Manager", ALL_A, 1, 1, 1], ["rm", "Resident Mine Manager", ALL_A, 1, 1, 1], ["admin", "Admin", ALL_A, 1, 1, 1],
  ["mpd_superintendent", "Mine Production Superintendent", { PM: "E", P1: "A", P2: "A", P3: "A", P4: "A", MD: "E" }, 0, 0, 1],
  ["mine_foreman", "Mine Foreman", { P1: "E", P2: "E", P3: "R", P4: "E" }, 0, 0, 0],
  ["sy_foreman", "SY Foreman (mine + port)", { P2: "E", P3: "E", P4: "R" }, 0, 0, 0],
  ["pit_checker", "Pit Checker (loading, dump spotting)", { P1: "N", P2: "E", P3: "N", P4: "N" }, 0, 0, 0],
  ["sy_checker", "SY Checker (receiving, LCT bays)", { P1: "N", P2: "E", P3: "N", P4: "N" }, 0, 0, 0],
  ["dispatcher", "Dispatcher (EMD)", { P1: "E", P2: "E", P3: "E", P4: "E", E1: "E", E2: "E", E3: "", E4: "E", E5: "" }, 0, 0, 0],
  ["emd_superintendent", "Equipment Maintenance Superintendent", { EM: "E", E1: "A", E2: "A", E3: "A", E4: "A", E5: "A", MD: "E" }, 0, 0, 1],
  ["rm_supervisor", "Repair & Maintenance Supervisor", { EM: "", E1: "E", E2: "A", E3: "E", E4: "", E5: "" }, 0, 0, 0],
  ["emd_planner", "Equipment Maintenance Planner", { EM: "E", E1: "E", E2: "E", E3: "E", E4: "E", E5: "R" }, 0, 0, 0],
  ["chief_mechanic", "Chief Mechanic", { E1: "E", E2: "A", E3: "E", E4: "" }, 0, 0, 0],
  ["emd_clerk", "EMD Clerk (records, work orders)", { E1: "E", E2: "E", E3: "E", E4: "E" }, 0, 0, 0],
  ["mechanic", "Mechanic / Auto-electrician / Welder", { E1: "", E2: "E", E3: "E", E4: "N", E5: "N" }, 0, 0, 0],
  ["scm_superintendent", "SCM Superintendent", { SM: "E", S1: "A", MD: "" }, 0, 0, 1],
  ["warehouseman", "Warehouseman / Depot Storekeeper", { SM: "", S1: "E" }, 0, 0, 0],
  ["fuelman", "Fuelman (depot)", { SM: "", S1: "E" }, 0, 0, 0],
  ["fuel_tender", "Fuel Tender", { SM: "", S1: "E" }, 0, 0, 0],
  ["hra_head", "HR and Admin Head", { HM: "E", H1: "A", H2: "A", H3: "A", H4: "A", H5: "A", H6: "A", MD: "E" }, 0, 0, 1],
  ["hr_officer", "HR Officer", { HM: "E", H1: "E", H2: "E", H3: "E", H4: "E", H5: "E", H6: "R", MD: "E" }, 0, 0, 0],
  ["timekeeper", "Timekeeper", { HM: "", H1: "", H2: "E", H3: "E", H4: "", H5: "E", H6: "" }, 0, 0, 0],
  ["env_supt", "Environment Superintendent / Officer", { V1: "A", V2: "A", MD: "R" }, 0, 0, 1],
  ["env_recorder", "Environment Staff (rain gauge reader)", { V1: "E", V2: "R" }, 0, 0, 0],
  ["mpe_head", "Mine Planning and Engineering Head", { Q1: "A", Q2: "A", P1: "R", P2: "R", P3: "R", P4: "R", E1: "R", E5: "R", S1: "R", H4: "R", V1: "R", MD: "R" }, 0, 0, 1],
  ["mpe_officer", "MPE Engineer / Planner", { Q1: "E", Q2: "R", P1: "R", P2: "R", P3: "R", P4: "R", E1: "R", E5: "R", S1: "R", V1: "R", MD: "R" }, 0, 0, 0],
];

function roleDef(code) {
  const r = S.get("app_role_def", code);
  if (r) return { ...r, perms: typeof r.perms === "string" ? JSON.parse(r.perms || "{}") : (r.perms || {}) };
  const b = BUILT_IN.find((x) => x[0] === code);
  return b ? { code, name: b[1], perms: b[2], can_approve: !!b[3], can_manage: !!b[4], sees_audit: !!b[5], active: true } : null;
}
export const roleName = (code) => roleDef(code)?.name || code || "";
const J = (x, d) => (typeof x === "string" ? (() => { try { return JSON.parse(x); } catch { return d; } })() : (x ?? d));
/** the signed-in person's current record (rights may change on the server while signed in) */
export const me = () => (ctx.user ? S.get("app_user", ctx.user.id) || ctx.user : null);
/** access levels: N none · "" view · R review · E encode · A approve. A person's own override wins over the role. */
export function levelOf(u, module) {
  if (!u) return "N";
  const p = J(u.perms, {});
  if (module in p) return p[module] === "V" ? "" : p[module];
  const r = roleDef(u.role);
  return r && r.active !== false ? (r.perms[module] || "") : "";       // same rule as the server's user_level()
}
export function flagOf(u, k) {
  if (!u) return false;
  const f = J(u.flags, {});
  if (typeof f[k] === "boolean") return f[k];
  const r = roleDef(u.role);
  return !!(r && r.active !== false && r[k]);
}
export const deptsOf = (u) => J(u?.departments, ["SMD"]);
export const inDept = (code, u = me()) => { const d = deptsOf(u); return d.includes("*") || d.includes(code); };
export const perm = (module) => levelOf(me(), module);
const deptOk = (module) => { const d = moduleDept(module); return !d || inDept(d); };
export const canEdit = (module) => deptOk(module) && ["E", "A"].includes(perm(module));
export const canSee = (module) => deptOk(module) && perm(module) !== "N";
export const canReview = (module) => deptOk(module) && ["R", "A"].includes(perm(module));
export const canApproveIn = (module) => deptOk(module) && perm(module) === "A";
const flag = (k) => flagOf(me(), k);
export const isApprover = () => flag("can_approve");
/** true if the role may enter data anywhere: a dashboard-only role (every module "N") gets no entry screens */
export const canEditAny = () => Object.keys(MODULES).some((m) => canEdit(m));
export const canManage = () => flag("can_manage");
export const seesAudit = () => flag("sees_audit");
export const roles = () => S.all("app_role_def").map((r) => roleDef(r.code)).sort((a, b) => (a.sort_order - b.sort_order) || a.name.localeCompare(b.name));
export { roleDef };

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
  vessel: { imo_no: "", name: "", vessel_type: null, flag: null, year_built: null, class_society: null, dwt_mt: null,
    summer_draft_m: null, tpc_mt: null, grt: null, nrt: null, loa_m: null, lbp_m: null, beam_m: null, depth_moulded_m: null,
    holds: null, hatches: null, cranes_no: null, crane_swl_t: null, grabs_no: null, grab_cbm: null, grab_type: null, gear_notes: null,
    vessel_state: "review", accept_remarks: null, active: true },
  nomination: { shipment_no: "", season: null, vessel_id: null, voyage_no: null, buyer: null, nomination_date: null,
    state: "nominated", eta: null, max_intake_mt: null, stowage_plan_wmt: null, bl_qty_wmt: null, cp_load_rate_wmt_day: null,
    dem_rate_usd_day: null, despatch_pct: 0.5, can_test_factor: 0.25, grace_hours: 12, laytime_start_override: null,
    laytime_start_override_reason: null, laytime_end_override: null, migrated: false, approved_by: null, approved_at: null, vessel_snapshot: null },
  nomination_eta: { nomination_id: null, eta: null, received_at: null, source: null },
  draft_survey_report: { nomination_id: null, report_no: null, survey_as_of: null, loaded_today_wmt: 0, truckloads_today: null,
    weather: null, sea_condition: null, etc_remarks: null },
  personnel: { full_name: "", position: "", grp: "stevedore", employer: null, active: true },
  anchorage_point: { point_no: null, name: null, lat_deg: null, lon_deg: null, depth_m: null, distance_nm: null, remarks: null, active: true },
  craft: { name: "", craft_type: "lct", owner: null, capacity_mt: null, idx_loading_h: null, idx_travel_out_h: null,
    idx_unloading_h: null, idx_travel_back_h: null, active: true },
  loading_point: { name: "", active: true },
  contractor: { name: "", contact_person: null, phone: null, rate_php_per_tl: null, contract_no: null, remarks: null, active: true,
    contractor_type: null, licence_no: null, licence_until: null, contract_from: null, contract_until: null, accredited_until: null, guards_per_shift: null, posts: null },
  lct_trip_load: { nomination_id: null, lct_trip_id: null, contractor_id: null, truckloads: 0 },
  // Mine Production (migration 012)
  mine_area: { code: null, name: "", remarks: null, active: true },
  mine_block: { area_id: null, block_code: "", ore_class: null, block_state: "open", remarks: null, active: true },
  // monthly production keyed from the old reports, one row per month per mining area. Where a month is here it is
  // the figure of record for that month: the 2026 season was run on paper, so there are no trip tickets behind it.
  mpd_production: { period: null, block_id: null, area_id: null, limonite_wmt: null, transition_wmt: null, saprolite_wmt: null, lowgrade_wmt: null,
    ore_wmt: null, waste_wmt: null, topsoil_wmt: null, move_bcm: null, ni_pct: null, fe_pct: null, moisture_pct: null, ore_trips: null, remarks: null },
  equipment_unit: { unit_no: "", equip_type: "dump_truck", owner_contractor_id: null, truck_class: "Standard", rated_payload_t: null, remarks: null, active: true,
    make: null, model: null, serial_no: null, year_built: null, commissioned_on: null, warranty_until: null, warranty_by: null, pm_interval_h: null,
    last_pm_smr: null, last_pm_on: null, fuel_baseline_lph: null, meter_type: "hours", cpc_fuel: false, accredit_sticker: null, accredit_until: null },
  dump: { name: "", kind: "dump", area_id: null, remarks: null, active: true },
  truck_factor: { truck_class: "Standard", source_kind: "pit", material: "ore", wmt: null, bcm: null, remarks: null, active: true },
  stock_pile: { pile_no: "", yard: "mine", ore_class: null, pile_state: "BUILDING", opened_on: null, closed_on: null, sample_no: null, sampled_on: null,
    assay_released_on: null, ni: null, fe: null, co: null, mgo: null, sio2: null, moisture: null, nomination_id: null, composite_of: null, remarks: null },
  shift_lineup: { prod_date: null, shift: "day", area_id: null, foreman_id: null, units: [], toolbox: {}, attendance: [], posted_at: null, remarks: null },
  shift_log: { prod_date: null, shift: "day", area_id: null, log_time: null, kind: "deviation", unit_area: null, description: null, rain_gauge_mm: null,
    rain_1h_mm: null, rain_24h_mm: null, tarp_level: null, action_taken: null, by_name: null },
  ticket_booklet: { booklet_no: "", series_from: 0, series_to: 0, issued_to: null, date_issued: null, date_returned: null, remarks: null },
  trip_ticket: { ticket_no: 0, booklet_id: null, prod_date: null, shift: "day", area_id: null, truck_id: null, driver: null, loader_id: null, source_kind: "block",
    block_id: null, source_pile_id: null, material: "ore", ore_class: null, dest_kind: "pile", dest_pile_id: null, dest_dump_id: null, lct_trip_id: null,
    nomination_id: null, time_loaded: null, time_received: null, loaded_by: null, received_by: null, ticket_state: "loaded", void_reason: null,
    misroute_note: null, wmt: null, bcm: null, remarks: null },
  shift_lock: { prod_date: null, shift: "day", area_id: null, verified_by: null, verified_at: null, locked_by: null, locked_at: null, approved_by: null,
    approved_at: null, summary: null, remarks: null },
  // Equipment Maintenance and SCM fuel (migration 013)
  unit_status: { unit_id: null, at: null, state: "operating", code: null, wo_id: null, note: null, by_name: null },
  smr_reading: { unit_id: null, prod_date: null, shift: "day", smr: 0, estimated: false, note: null },
  work_order: { wo_no: "", unit_id: null, kind: "breakdown", priority: "P1", reported_at: null, reported_by: null, location: null, symptom: null,
    responded_at: null, repair_started_at: null, repair_ended_at: null, released_at: null, released_by: null, mechanics: null, labour_h: null,
    parts: null, cause_code: null, work_done: null, pm_level: null, smr: null, checklist: null, wo_state: "open", remarks: null },
  pm_extension: { unit_id: null, due_smr: 0, extend_to_smr: 0, pct: 0, reason: "", approved_by: null, approved_at: null },
  fuel_tank: { name: "", kind: "depot_tank", depot: null, capacity_l: null, unit_id: null, remarks: null, active: true },
  fuel_move: { moved_at: null, kind: "issue", tank_id: null, to_tank_id: null, unit_id: null, litres: 0, meter_before: null, meter_after: null, smr: null,
    tender: null, operator: null, seal_no: null, ref: null, remarks: null },
  fuel_dip: { tank_id: null, dip_date: null, dip_l: 0, meter: null, note: null },
  // HR and Admin (migration 015)
  hr_person: { emp_no: null, full_name: "", position: "", dept_code: "", employer_id: null, location: null, biometric_id: null, roster_default: null, tour_scheme: null, tour_start: null,
    surname: null, first_name: null, middle_name: null, area: null, section: null, date_regularized: null, reports_to: null,
    employment_status: null, sex: null, civil_status: null, date_of_birth: null, address: null, home_location: null,
    skill_group: null, level: null, contact_no: null, email: null, clearance_brgy: null, clearance_police: null,
    clearance_mayor: null, medical_cert: null, license_no: null, skill_test: null, blood_type: null,
    emg_name: null, emg_contact: null, emg_relation: null, children: null, height: null, weight: null,
    date_hired: null, separated_on: null, remarks: null, active: true },
  hr_holiday: { hol_date: null, name: "", kind: "regular", memo_ref: null },
  hr_leave_credit: { person_id: null, year: null, leave_type: "sil", days: 0, source: null, remarks: null },
  hr_payroll_summary: { period_from: null, period_to: null, section: "", dept_code: null, employer: null, headcount: null, amount_php: null, remarks: null },
  // operating hours keyed by HRA on the timekeeping screen: the source for the operator incentive now the shift line-up is off the menu
  hr_op_hours: { person_id: null, work_date: null, shift: "day", unit_id: null, equip_type: null, activity: null, hours: 0, remarks: null },
  hr_tour_scheme: { code: "", name: "", days_on: 42, days_off: 7, credit_days: 0, remarks: null, active: true },
  hr_leave_rule: { leave_type: "", days_per_year: 0, after_months: 0, statutory: false, paid: true, remarks: null, active: true },
  hr_appraisal: { person_id: null, period_from: null, period_to: null, position: null, scores: {}, kpis: [], overall: null,
    strengths: null, development: null, rater: null, reviewer: null, acknowledged_on: null, ap_state: "draft" },
  haul_route: { source_kind: "block", source_id: null, dest_kind: "pile", dest_id: null, distance_km: 0, remarks: null, active: true },
  incentive_rate: { kind: "driver_trip", haul_class: null, equip_type: null, activity: null, rate_php: 0, effective_from: null, remarks: null, active: true },
  hr_roster: { person_id: null, month: null, days: {} },
  hr_attendance: { person_id: null, work_date: null, shift: "day", att_status: "present", time_in: null, time_out: null, source: "tick", late_min: null,
    undertime_min: null, hours_worked: null, night_hours: null, ot_hours: null, unapproved_ot: null, day_type: null, remarks: null, corr_reason: null, corr_approved_by: null },
  hr_ot: { person_id: null, date_from: null, date_to: null, hours_per_day: 0, reason: null, approved_by_name: "", approved_on: null, emergency: false,
    ot_no: null, shift: "day", time_from: null, time_to: null, activity: null, filed_by: null, filed_on: null,
    div_approved_by: null, div_approved_on: null, rmm_approved_by: null, rmm_approved_on: null, ot_state: "draft" },
  hr_leave: { person_id: null, leave_type: "vl", date_from: null, date_to: null, days: 0, reason: null, approved_by_name: null, med_cert: false,
    ref_no: null, filed_on: null, approved_on: null, entered_by: null },
  hr_cutoff: { period_start: null, period_end: null, signoffs: {}, approved_by: null, approved_at: null, sent_at: null, remarks: null },
  hr_headcount: { work_date: null, shift: "day", contractor_id: null, position: "", headcount: 0, remarks: null },
  hr_compliance: { contractor_id: null, month: null, sss: false, philhealth: false, pagibig: false, wages: false, thirteenth: false, verified_by_name: null, notes: null },
  rain_gauge: { name: "", area_id: null, location: null, remarks: null, active: true },
  rain_log: { gauge_id: null, log_date: null, rain_mm: 0, read_at: null, remarks: null },
  plan_target: { kpi: "", period: "", target: null, actual_manual: null, remarks: null },
  hr_incident: { occurred_at: null, location: null, kind: "other", description: "", persons: null, action_taken: null, reported_by: null, inc_state: "open" },
  reclaim_instruction: { instr_no: "", issued_on: null, valid_until: null, nomination_id: null, target_ni: null, target_fe: null, lines: [], special: null,
    issued_by: null, received_by: null, instr_state: "issued" },
};

/** create (no id) or update a row: stamps it, queues it for upload and writes the audit trail */
export async function save(table, fields, existing = null, note = null) {
  const now = nowIso();
  const u = ctx.user?.id || null;
  let row, action;
  if (existing) {
    row = { ...existing, ...fields, row_version: (existing.row_version || 1) + 1, updated_at: now, updated_by: u,
            device_id: ctx.device };
    action = fields.deleted_at ? "delete" : "update";
  } else {
    const imp = fields.nomination_id && S.get("nomination", fields.nomination_id)?.migrated;   // added to an imported shipment: locked like the rest
    row = { ...(DEFAULTS[table] || {}), ...fields, id: fields.id || uuid(), site_id: ctx.site_id, status: imp ? "locked" : (fields.status || "draft"),
            row_version: 1, created_at: now, created_by: u, updated_at: now, updated_by: u, deleted_at: null, device_id: ctx.device };
    action = "insert";
  }
  delete row.server_updated_at;
  const changed = existing ? Object.fromEntries(Object.keys(fields).map((k) => [k, existing[k]])) : null;
  const audit = { site_id: ctx.site_id, table_name: table, row_id: row.id, action,
                  old_values: changed ? JSON.stringify(changed) : null, new_values: JSON.stringify(note ? { ...fields, ...note } : fields),
                  changed_by: u, device_id: ctx.device, changed_at: now };
  await S.writeLocal(table, row, audit);
  return row;
}
export const softDelete = (table, row, reason = null) => save(table, { deleted_at: nowIso() }, row, reason ? { delete_reason: reason } : null);
/** OM, RM and IT Supervisor (the Admins) delete nominations and master data (migration 014) */
export const canDelete = () => canManage();
/** live records that point at row id `id` (any *_id field, or inside a JSON list), grouped by table */
export function usedBy(id, skip = []) {
  const out = [];
  for (const t of S.SYNCED) {
    if (skip.includes(t)) continue;
    let k = 0;
    for (const r of S.live(t)) {
      if (r.id === id) continue;
      for (const [f, v] of Object.entries(r)) {
        if (f === "id" || f === "site_id" || f.endsWith("_by")) continue;
        if (v === id || (v && typeof v === "object" && JSON.stringify(v).includes(`"${id}"`)) || (typeof v === "string" && v.length > 40 && v.includes(`"${id}"`))) { k++; break; }
      }
    }
    if (k) out.push([t, k]);
  }
  return out;
}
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
/** the vessel of a nomination; a completed or sailed shipment keeps the particulars it had on that voyage (014 vessel_snapshot) */
export const FROZEN_STATES = ["completed", "sailed"];
export const vesselOf = (n) => {
  const v = S.get("vessel", n?.vessel_id);
  const snap = n?.vessel_snapshot ? J(n.vessel_snapshot, null) : null;
  return snap && FROZEN_STATES.includes(n.state) ? { ...(v || {}), ...snap, id: v?.id ?? n.vessel_id } : v;
};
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
export const tlTotal = (t) => (t.tl_cpc || 0) + (t.tl_mmo || 0);       // tl_mmo holds the contractors' total
export const MMO_ID = "5cfaa0fc-4a75-5711-a395-f8a98e83792f";
export const contractors = (all = false) => S.live("contractor").filter((c) => all || c.active !== false).sort((a, b) => a.name.localeCompare(b.name));
export const loadsFor = (tripId) => S.live("lct_trip_load").filter((l) => l.lct_trip_id === tripId);
/** truckloads per contractor on a trip; trips entered before contractors were enrolled count as MMO */
export function contractorLoads(t) {
  const ls = loadsFor(t.id);
  if (ls.length) { const out = {}; for (const l of ls) out[l.contractor_id] = (out[l.contractor_id] || 0) + (l.truckloads || 0); return out; }
  return t.tl_mmo ? { [MMO_ID]: t.tl_mmo } : {};
}
/** save the contractor truckloads of a trip (rows added, changed, removed) and keep the trip's total in step */
export async function saveLoads(trip, list) {
  const want = {};
  for (const x of list) if (x.contractor_id && x.truckloads) want[x.contractor_id] = (want[x.contractor_id] || 0) + Number(x.truckloads);
  const have = loadsFor(trip.id);
  for (const l of have) {
    if (!(l.contractor_id in want)) await softDelete("lct_trip_load", l);
    else if (want[l.contractor_id] !== l.truckloads) await save("lct_trip_load", { truckloads: want[l.contractor_id] }, l);
  }
  for (const [cid, n] of Object.entries(want)) {
    if (!have.some((l) => l.contractor_id === cid)) await save("lct_trip_load", { nomination_id: trip.nomination_id, lct_trip_id: trip.id, contractor_id: cid, truckloads: n });
  }
  const total = Object.values(want).reduce((a, b) => a + b, 0);
  const cur = S.get("lct_trip", trip.id);
  return cur.tl_mmo === total ? cur : save("lct_trip", { tl_mmo: total }, cur);
}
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

/** turnover text: SMD staff and stevedore headcount for the shift, from HRA's records (migration 015) */
export function attendanceSummary(ws) {
  if (!ws) return "No attendance recorded.";
  const ps = S.live("hr_person").filter((p) => p.dept_code === "SMD" && p.active !== false);
  const att = S.live("hr_attendance").filter((a) => a.work_date === ws.shift_date && a.shift === ws.shift && ps.some((p) => p.id === a.person_id));
  const hc = S.live("hr_headcount").filter((x) => x.work_date === ws.shift_date && x.shift === ws.shift);
  const out = [];
  if (att.length) {
    const cnt = (f) => att.filter(f).length;
    const pos = {};
    for (const a of att.filter((x) => x.att_status === "present")) { const p = S.get("hr_person", a.person_id).position; pos[p] = (pos[p] || 0) + 1; }
    out.push(`SMD staff: ${cnt((a) => a.att_status === "present")} present / ${att.length} recorded (absent ${cnt((a) => ["absent", "awol"].includes(a.att_status))}, `
      + `leave ${cnt((a) => a.att_status.startsWith("leave_"))})` + (Object.keys(pos).length ? " – " + Object.keys(pos).sort().map((p) => `${p} ${pos[p]}`).join(", ") : ""));
  }
  if (hc.length) out.push(`Stevedores: ${hc.reduce((s, x) => s + x.headcount, 0)} – ` + hc.map((x) => `${x.position} ${x.headcount}`).join(", "));
  return out.length ? out.join("\n") : "No attendance recorded.";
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
export const isAdmin = () => canManage();          // the Admins: IDM Superintendent, OM, RM (users with the manage right)
/** part of the 2026 shipments brought in from the Excel workbooks */
export const isImported = (row) => (!row ? false : "migrated" in row && "shipment_no" in row ? !!row.migrated
  : !!(row.nomination_id && S.get("nomination", row.nomination_id)?.migrated));
/** encoders change drafts; OM/RM also submitted/approved; nobody locked. Imported 2026 records: Admin only, directly. */
export const canChange = (row) => (isImported(row) ? isAdmin()
  : row.status === "draft" || (isApprover() && ["submitted", "approved"].includes(row.status)));
/** may new records be added under this shipment? */
export const canAddTo = (nom) => (isImported(nom) ? isAdmin() : nom.status !== "locked");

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

// ------------------------------------------------------------ M0 nominations
export const STATES = ["nominated", "accepted", "arrived", "loading", "completed", "sailed", "cancelled"];
export const VESSEL_FIELDS = ["imo_no", "name", "vessel_type", "flag", "year_built", "class_society", "dwt_mt", "summer_draft_m",
  "tpc_mt", "grt", "nrt", "loa_m", "lbp_m", "beam_m", "depth_moulded_m", "holds", "hatches", "cranes_no", "crane_swl_t",
  "grabs_no", "grab_cbm", "grab_type", "gear_notes"];

export function imoValid(imo) {
  if (!imo || !/^\d{7}$/.test(imo)) return false;
  let s = 0;
  for (let i = 0; i < 6; i++) s += Number(imo[i]) * (7 - i);
  return s % 10 === Number(imo[6]);
}
export const vesselByImo = (imo) => S.live("vessel").find((v) => v.imo_no === imo) || null;

/** new or edited nomination: the vessel comes from Master data (014); its particulars are copied onto the nomination
 *  and stay frozen once the shipment is completed or sailed; ETA history as before */
export const pickVessel = (v) => Object.fromEntries(VESSEL_FIELDS.map((k) => [k, v?.[k] ?? null]));
export async function saveNomination(nom, vals) {
  const v = S.get("vessel", vals.vessel_id);
  if (!v) throw new Error("Choose an enrolled vessel");
  const nf = {};
  for (const [k, x] of Object.entries(vals)) if (!VESSEL_FIELDS.includes(k)) nf[k] = x;
  const frozen = nom && FROZEN_STATES.includes(nom.state) && nom.vessel_snapshot && nom.vessel_id === v.id;
  if (!frozen) nf.vessel_snapshot = pickVessel(v);
  nf.despatch_pct = DESPATCH_PCT;
  const oldEta = nom ? nom.eta : null;
  const n = nom ? await save("nomination", nf, nom) : await save("nomination", nf);
  if (vals.eta && ms(vals.eta) !== ms(oldEta)) {
    await save("nomination_eta", { nomination_id: n.id, eta: vals.eta, received_at: nowIso(), source: "M0 entry" });
  }
  return n;
}

export const etaHistory = (nomId) => S.live("nomination_eta").filter((e) => e.nomination_id === nomId)
  .sort((a, b) => ms(b.received_at) - ms(a.received_at));

/** past completed shipments of a vessel (desktop: services.vessel_assessment) */
export function vesselAssessment(vesselId) {
  const out = [];
  for (const n of S.live("nomination").filter((x) => x.vessel_id === vesselId).sort((a, b) => a.season - b.season)) {
    const [, end] = laytimeWindow(n, eventsFor(n.id));
    if (end == null) continue;
    const r = laytimeFor(n);
    const ded = {};
    for (const [k, v] of Object.entries(r.hoursByCategory)) if (["rain", "swell", "rain_swell", "shift_charterer", "holds_inspection"].includes(k)) ded[k] = v;
    out.push({ shipment_no: n.shipment_no, season: n.season, cargo: cargoQty(n), allowed: r.allowedDays, used: r.usedDays,
      saved: r.savedDays, lost: r.lostDays, despatch: r.despatchUsd, demurrage: r.demurrageUsd,
      rate_achieved: r.usedDays ? cargoQty(n) / r.usedDays : null, cp_rate: n.cp_load_rate_wmt_day, deduction_h: ded,
      crane_breakdown_h: r.hoursByCategory.crane_breakdown || 0 });
  }
  return out;
}

// ------------------------------------------------------ M2 daily update
export const REPORT_CUTOFF_H = 8;
export const nextReportNo = (nomId) => { const r = reportsFor(nomId); return r.length ? r[r.length - 1].report_no + 1 : 1; };

export function truckloadsBetween(nomId, t0, t1) {
  let total = 0;
  for (const t of S.live("lct_trip").filter((x) => x.nomination_id === nomId)) {
    const ref = ms(t.cast_off || t.alongside_mv);
    if (ref != null && t0 <= ref && ref < t1) total += tlTotal(t);
  }
  return total;
}

/** all figures of the 'Laytime Update' report (desktop: services.daily_update); times in ms */
export function dailyUpdate(nom, rep) {
  const reps = reportsFor(nom.id);
  const prev = reps.filter((r) => r.report_no < rep.report_no);
  const previous = prev.reduce((s, r) => s + (r.loaded_today_wmt || 0), 0);
  const toDate = previous + (rep.loaded_today_wmt || 0);
  const plan = cargoQty(nom) || 0;
  const events = eventsFor(nom.id);
  const asOf = ms(rep.survey_as_of);
  const arrival = milestoneTime(events, "arrival_pilot_station") ?? (events.length ? ms(events[0].event_time) : null);
  const res = laytimeFor(nom, asOf);
  const covStart = prev.length ? ms(prev[prev.length - 1].survey_as_of) : (res.laytimeStart ?? asOf - 864e5);
  const [usedToday, catsToday] = L.usedBetween(res, covStart, asOf);
  const runDays = arrival != null ? (asOf - arrival) / 864e5 : 0;
  const remaining = res.remainingDays;
  const balance = plan - toDate;
  const tlToday = rep.truckloads_today != null ? rep.truckloads_today : truckloadsBetween(nom.id, covStart, asOf);
  const tlToDate = prev.reduce((s, r) => s + (r.truckloads_today || 0), 0) + (tlToday || 0);
  return { report_no: rep.report_no, as_of: asOf, coverage_start: covStart, coverage_end: asOf, vessel: vesselOf(nom)?.name || "",
    shipment_no: nom.shipment_no, voyage_no: nom.voyage_no, stowage_plan: plan, laytime_allowed: res.allowedDays, arrival,
    commenced_loading: milestoneTime(events, "commenced_loading"), laytime_start: res.laytimeStart,
    loaded_today: rep.loaded_today_wmt, previous_loaded: previous, loaded_to_date: toDate, balance,
    pct_loaded: plan ? toDate / plan : 0, running_days: runDays, avg_per_day: runDays > 0 ? toDate / runDays : 0,
    time_used_today_h: usedToday * 24, hours_by_category_today: catsToday, time_used_to_date: res.usedDays,
    time_remaining: remaining, target_per_day: remaining > 0 ? balance / remaining : null, truckloads_today: tlToday,
    truckloads_to_date: tlToDate, truck_factor: tlToday ? rep.loaded_today_wmt / tlToday : null,
    on_demurrage: res.expiryTime != null, expiry_time: res.expiryTime, result: res };
}

// ---------------------------------------------------------- labels
export const shiftLabel = (ws) => { const [y, m, d] = ws.shift_date.split("-"); return `${d}-${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][Number(m) - 1]}-${y} ${ws.shift === "day" ? "Day 0700-1900" : "Night 1900-0700"}`; };
export const nomShort = (n) => `${n.shipment_no} – ${vesselOf(n)?.name || ""}`;
export const userName = (id) => S.get("app_user", id)?.full_name || "";

export { iso, ms };
