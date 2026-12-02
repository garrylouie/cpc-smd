// CPC-DIN — bulk enrolment from Excel / CSV for Master data: Manpower, Equipment, Agencies (contractors) and Vessels.
// Each import has a downloadable template. A file is read, checked row by row and PREVIEWED (new / already enrolled / errors)
// before anything is saved; nothing is written until the person taps Import.
import * as S from "./store.js";
import * as M from "./model.js";
import * as P from "./mpd.js";
import * as HR from "./hra.js";
import * as MP from "./mpe.js";
import { loadExcelLib, deliver } from "./rwriter.js";
import { h, sheet, toast } from "./ui.js";

const pad = (x) => String(x).padStart(2, "0");
const isoDate = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** first sheet of an .xlsx / .csv as rows of strings (dates become YYYY-MM-DD) */
export async function readTable(file) {
  if (/\.csv$/i.test(file.name)) {
    const text = (await file.text()).replace(/^﻿/, "");
    const rows = [];
    let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
      else if (c === '"') q = true;
      else if (c === ",") { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }
  const ExcelJS = await loadExcelLib();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const ws = wb.worksheets[0];
  const rows = [];
  ws.eachRow({ includeEmpty: false }, (r) => {
    const out = [];
    for (let c = 1; c <= r.cellCount; c++) {
      const v = r.getCell(c).value;
      out.push(v == null ? "" : v instanceof Date ? isoDate(v) : typeof v === "object" ? String(v.text ?? v.result ?? "") : String(v));
    }
    rows.push(out);
  });
  return rows;
}

// ---- value readers: return [value, error]
const norm = (s) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
/** a masterlist writes "NONE", "NA" or "-" where it means nothing: for a number column those are blank, not an error */
const BLANK = (v) => { const s = String(v ?? "").trim(); return ["none", "na", "n/a", "-", "--", "n.a.", "nil"].includes(s.toLowerCase()) ? "" : s; };
const T = {
  text: (v) => [String(v ?? "").trim() || null, null],
  int: (v) => { const s = BLANK(v); if (!s) return [null, null]; const n = Math.round(Number(s.replace(/,/g, ""))); return Number.isFinite(n) ? [n, null] : [null, `"${s}" is not a whole number`]; },
  float: (v) => { const s = BLANK(v); if (!s) return [null, null]; const n = Number(s.replace(/,/g, "")); return Number.isFinite(n) ? [n, null] : [null, `"${s}" is not a number`]; },
  date: (v) => {
    const s = String(v ?? "").trim(); if (!s) return [null, null];
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return [s.slice(0, 10), null];
    const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);                       // m/d/yyyy
    if (m) return [`${m[3]}-${pad(m[1])}-${pad(m[2])}`, null];
    if (/^\d{5}$/.test(s)) return [isoDate(new Date(Date.UTC(1899, 11, 30) + Number(s) * 864e5)), null];
    return [null, `"${s}" is not a date (use YYYY-MM-DD)`];
  },
  bool: (v) => { const s = norm(v); if (!s) return [null, null]; if (["yes", "y", "true", "1", "active"].includes(s)) return [true, null]; if (["no", "n", "false", "0", "inactive"].includes(s)) return [false, null]; return [null, `"${v}" – use yes or no`]; },
};
/** choice from [[key, label]] by key or label */
const base = (l) => norm(String(l).replace(/\s*\(.*\)\s*/g, ""));
const choice = (opts) => (v) => { const s = norm(v); if (!s) return [null, null]; const o = opts.find(([k, l]) => norm(k) === s || norm(l) === s || base(l) === s); return o ? [o[0], null] : [null, `"${v}" – use one of: ${opts.map(([, l]) => l).join(", ")}`]; };

const deptOf = (v) => { const s = norm(v); return S.all("department").find((d) => norm(d.code) === s || norm(d.name) === s) || null; };
const contractorOf = (v) => { const s = norm(v); return s ? S.live("contractor").find((c) => norm(c.name) === s) || null : null; };

// ---- the four imports. cols: header (and aliases), field key, type reader, req, example for the template
export const IMPORTS = {
  hr_person: {
    label: "Manpower", file: "CPC-DIN_Manpower_template",
    cols: [
      { h: "Name", al: ["full name"], k: "full_name", t: T.text, req: true, ex: "Dela Cruz, Juan" },
      { h: "ID no.", al: ["id no", "emp no", "employee no.", "id"], k: "emp_no", t: T.text, ex: "CPC-0001" },
      { h: "Position", k: "position", t: T.text, req: true, ex: "Dispatcher" },
      { h: "Department", al: ["dept"], k: "dept_code", req: true, ex: "MPD", note: "Code or name: " + "SMD, MPD, EMD, SCM, HRA, GEO, MPE, ENV, SHD, FIN, LAB, GSD, IDM, CRD" },
      { h: "Employer", al: ["agency", "contractor"], k: "employer_id", ex: "CPC", note: "Blank or CPC = CPC employee. Otherwise the agency / service provider exactly as enrolled under Agencies (enrol it first)" },
      { h: "Location", k: "location", t: T.text, ex: "Marayag", note: "Work location" },
      { h: "Default roster", al: ["roster"], k: "roster_default", ex: "D", note: "D = day, N = night, O = office" },
      { h: "Date hired", al: ["hired"], k: "date_hired", t: T.date, ex: "2026-02-01" },
      { h: "Separated on", al: ["separated", "end of contract"], k: "separated_on", t: T.date, note: "End of contract / separation date (leave blank if still working)" },
      { h: "Active", k: "active", t: T.bool, ex: "yes" },
      { h: "Remarks", k: "remarks", t: T.text },
      // --- 201 file. Pay rates and government ID numbers (SSS, PhilHealth, Pag-IBIG, TIN) are deliberately not held here.
      { h: "Surname", k: "surname", t: T.text }, { h: "First name", k: "first_name", t: T.text }, { h: "Middle name", k: "middle_name", t: T.text },
      { h: "Roster scheme", al: ["scheme", "tour scheme"], k: "tour_scheme", t: T.text, note: "Code from Master data → Roster schemes, e.g. T42_7" },
      { h: "Roster started on", al: ["tour start"], k: "tour_start", t: T.date },
      { h: "Area", k: "area", t: T.text, note: "Marayag, Rapid City, Surigao, MV" },
      { h: "Section", al: ["department/section"], k: "section", t: T.text, note: "The section as the masterlist writes it" },
      { h: "Employment status", al: ["employment statusf"], k: "employment_status", t: T.text, note: "Regular, Probationary, Project" },
      { h: "Date of regularization", al: ["regularized"], k: "date_regularized", t: T.date },
      { h: "Reporting to", al: ["reports to"], k: "reports_to", t: T.text },
      { h: "Sex", al: ["gender"], k: "sex", t: T.text }, { h: "Civil status", k: "civil_status", t: T.text },
      { h: "Date of birth", al: ["birth date", "dob"], k: "date_of_birth", t: T.date },
      { h: "Address", k: "address", t: T.text }, { h: "Home location", k: "home_location", t: T.text },
      { h: "Skills", al: ["skill group"], k: "skill_group", t: T.text }, { h: "Level", k: "level", t: T.text },
      { h: "Contact number", al: ["contact no", "mobile"], k: "contact_no", t: T.text }, { h: "Email", k: "email", t: T.text },
      { h: "Brgy clearance", k: "clearance_brgy", t: T.text }, { h: "Police clearance", k: "clearance_police", t: T.text },
      { h: "Mayor clearance", k: "clearance_mayor", t: T.text }, { h: "Medical certificate", k: "medical_cert", t: T.text },
      { h: "License no. / code", al: ["licensed no./code", "license"], k: "license_no", t: T.text },
      { h: "Skill test result", k: "skill_test", t: T.text }, { h: "Blood type", k: "blood_type", t: T.text },
      { h: "In case of emergency", al: ["emergency contact"], k: "emg_name", t: T.text },
      { h: "Emergency contact no.", al: ["contact no."], k: "emg_contact", t: T.text },
      { h: "Relationship", k: "emg_relation", t: T.text },
      { h: "No. children", al: ["children"], k: "children", t: T.int },
      { h: "Height", k: "height", t: T.text }, { h: "Weight", k: "weight", t: T.float },
    ],
    prep(r, e) {
      const d = deptOf(r.dept_code); if (!d) e.push(`department "${r.dept_code}" not found`); else r.dept_code = d.code;
      if (r.tour_scheme) { const t = S.live("hr_tour_scheme").find((x) => norm(x.code) === norm(r.tour_scheme)); if (!t) e.push(`roster scheme "${r.tour_scheme}" is not enrolled`); else r.tour_scheme = t.code; }
      if (!r.full_name && (r.surname || r.first_name)) r.full_name = `${r.surname || ""}, ${r.first_name || ""}`.trim();
      for (const k of ["employment_status", "civil_status", "sex", "level", "skill_group", "area", "home_location"]) if (r[k]) r[k] = String(r[k]).trim();
      const ev = norm(r.employer_id);
      if (ev && !["cpc", "direct"].includes(ev)) { const c = contractorOf(r.employer_id); if (!c) e.push(`employer "${r.employer_id}" is not enrolled under Agencies`); else r.employer_id = c.id; } else r.employer_id = null;
      const ro = String(r.roster_default || "").trim().toUpperCase(); r.roster_default = ["D", "N", "O"].includes(ro) ? ro : null;
      const lv = norm(r.location); if (r.location) r.location = HR.LOCATIONS.find((l) => norm(l[1]) === lv || norm(l[0]) === lv)?.[0] || r.location;
      if (r.active == null) r.active = !r.separated_on;
      if (r.separated_on && r.active == null) r.active = false;
    },
    key: (r) => (r.emp_no ? `no|${norm(r.emp_no)}` : `n|${norm(r.full_name)}|${r.dept_code}`),
    existing: () => S.live("hr_person").flatMap((p) => [p.emp_no ? `no|${norm(p.emp_no)}` : null, `n|${norm(p.full_name)}|${p.dept_code}`]).filter(Boolean),
    label1: (r) => r.full_name,
  },
  equipment_unit: {
    label: "Equipment", file: "CPC-DIN_Equipment_template",
    cols: [
      { h: "Unit no.", al: ["unit", "code", "new code"], k: "unit_no", t: T.text, req: true, ex: "DT-01", note: "Code painted on the unit" },
      { h: "Type", k: "equip_type", req: true, ex: "Dump truck", note: P.EQUIP_TYPES.map((x) => x[1]).join(", ") },
      { h: "Make", k: "make", t: T.text, ex: "Sinotruk" }, { h: "Model", k: "model", t: T.text, ex: "HOWO 371" },
      { h: "Serial / chassis", al: ["serial", "serial no.", "vin"], k: "serial_no", t: T.text },
      { h: "Year", k: "year_built", t: T.int, ex: "2022" },
      { h: "Owner", al: ["owner (blank = cpc)", "contractor"], k: "owner_contractor_id", note: "Blank = CPC. Otherwise the contractor exactly as enrolled under Agencies" },
      { h: "Meter", al: ["meter (hours / km)"], k: "meter_type", ex: "km", note: "hours (SMR), km (odometer) or none (no meter: PM by calendar days). Blank: km for dump trucks and light / service vehicles, hours for the rest" },
      { h: "PM interval", al: ["pm interval (h or km)"], k: "pm_interval_h", t: T.float, ex: "5000", note: "In the unit's meter (hours, km, or days when there is no meter). Blank: 5,000 km for dump trucks" },
      { h: "Last PM at meter", k: "last_pm_smr", t: T.float, note: "Meter reading at the last PM (starting value)" },
      { h: "Last PM date", k: "last_pm_on", t: T.date },
      { h: "Remarks", k: "remarks", t: T.text, note: "Engine model / serial, location, asset no. …" },
      { h: "Active", k: "active", t: T.bool, ex: "yes", note: "no for units beyond repair" },
    ],
    prep(r, e) {
      const ty = choice(P.EQUIP_TYPES)(r.equip_type); if (ty[1]) e.push(`type ${ty[1]}`); r.equip_type = ty[0];
      if (r.owner_contractor_id) { const c = contractorOf(r.owner_contractor_id); if (!c) e.push(`owner "${r.owner_contractor_id}" is not enrolled under Agencies`); else r.owner_contractor_id = c.id; }
      const mt = norm(r.meter_type);
      r.meter_type = ["km", "odometer", "odo"].includes(mt) ? "km" : ["h", "hr", "hrs", "hours", "smr"].includes(mt) ? "hours" : ["none", "calendar", "days", "no meter", "no odometer"].includes(mt) ? "days"
        : (P.TRUCKS.includes(r.equip_type) || r.equip_type === "light_vehicle" ? "km" : "hours");
      if (r.pm_interval_h == null && r.meter_type === "km" && P.TRUCKS.includes(r.equip_type)) r.pm_interval_h = 5000;
      if (r.active == null) r.active = true;
      r.truck_class = r.truck_class || "Standard";
    },
    key: (r) => `u|${norm(r.unit_no)}`,
    existing: () => S.live("equipment_unit").map((u) => `u|${norm(u.unit_no)}`),
    label1: (r) => r.unit_no,
  },
  contractor: {
    label: "Agencies and contractors", file: "CPC-DIN_Agencies_template",
    cols: [
      { h: "Name", k: "name", t: T.text, req: true, ex: "Sample Security Agency" },
      { h: "Type", k: "contractor_type", ex: "Security agency", note: HR.CONTRACTOR_TYPES.map((x) => x[1]).join(", ") },
      { h: "Contact person", k: "contact_person", t: T.text }, { h: "Phone", k: "phone", t: T.text },
      { h: "Contract no.", k: "contract_no", t: T.text }, { h: "Contract from", k: "contract_from", t: T.date }, { h: "Contract until", k: "contract_until", t: T.date },
      { h: "Licence no.", k: "licence_no", t: T.text }, { h: "Licence until", k: "licence_until", t: T.date },
      { h: "Accredited until", k: "accredited_until", t: T.date },
      { h: "Guards per shift", k: "guards_per_shift", t: T.int, note: "Security agency only" }, { h: "Posts", k: "posts", t: T.text, note: "Security agency only" },
      { h: "Rate per truckload (PHP)", al: ["rate"], k: "rate_php_per_tl", t: T.float },
      { h: "Remarks", k: "remarks", t: T.text },
    ],
    prep(r, e) { const ty = choice(HR.CONTRACTOR_TYPES)(r.contractor_type); if (ty[1]) e.push(`type ${ty[1]}`); r.contractor_type = ty[0]; r.active = true; },
    key: (r) => `c|${norm(r.name)}`,
    existing: () => S.live("contractor").map((c) => `c|${norm(c.name)}`),
    label1: (r) => r.name,
  },
  hr_payroll_summary: {
    label: "Payroll summary", file: "CPC-DIN_PayrollSummary_template",
    cols: [
      { h: "Period from", al: ["from", "cut-off from"], k: "period_from", t: T.date, req: true, ex: "2026-01-06" },
      { h: "Period to", al: ["to", "cut-off to"], k: "period_to", t: T.date, req: true, ex: "2026-01-20" },
      { h: "Section", al: ["department/section"], k: "section", t: T.text, req: true, ex: "FLEET OPERATIONS", note: "The section as the payroll writes it" },
      { h: "Department", al: ["dept"], k: "dept_code", t: T.text, note: "Code or name. Blank is allowed when the section maps to none" },
      { h: "Employer", al: ["agency"], k: "employer", t: T.text, ex: "Paragon Global Recruitment" },
      { h: "Headcount", al: ["hc"], k: "headcount", t: T.int },
      { h: "Amount (PHP)", al: ["amount", "total payroll"], k: "amount_php", t: T.float, note: "Total for the section in that cut-off. No individual rate is held" },
      { h: "Remarks", k: "remarks", t: T.text },
    ],
    prep(r, e) {
      if (r.period_to < r.period_from) e.push("Period to is before Period from");
      if (r.dept_code) { const d = deptOf(r.dept_code); if (!d) e.push(`department "${r.dept_code}" not found`); else r.dept_code = d.code; }
      if (r.headcount == null && r.amount_php == null) e.push("needs a headcount or an amount");
    },
    key: (r) => `p|${r.period_from}|${norm(r.section)}|${norm(r.employer)}`,
    existing: () => S.live("hr_payroll_summary").map((x) => `p|${x.period_from}|${norm(x.section)}|${norm(x.employer)}`),
    label1: (r) => `${r.period_from} ${r.section}`,
  },
  hr_holiday: {
    label: "Holidays", file: "CPC-DIN_Holidays_template",
    cols: [
      { h: "Date", k: "hol_date", t: T.date, req: true, ex: "2027-01-01", note: "YYYY-MM-DD" },
      { h: "Holiday", k: "name", t: T.text, req: true, ex: "New Year's Day" },
      { h: "Kind", k: "kind", t: T.text, req: true, ex: "Regular", note: "Regular, or Special for a special non-working day. A special WORKING day is an ordinary working day: leave it out" },
    ],
    prep(r, e) {
      const k = norm(r.kind);
      r.kind = ["regular", "regular holiday", "rh"].includes(k) ? "regular" : ["special", "special non-working", "special (non-working)", "snw", "sh"].includes(k) ? "special" : null;
      if (!r.kind) e.push(`Kind "${r.kind ?? ""}" must be Regular or Special`);
    },
    key: (r) => `h|${r.hol_date}`,
    existing: () => S.live("hr_holiday").map((x) => `h|${x.hol_date}`),
    label1: (r) => `${r.hol_date} ${r.name}`,
  },
  plan_target: {
    label: "Plan and targets", file: "CPC-DIN_Plan_template",
    cols: [
      { h: "KPI", k: "kpi", t: T.text, req: true, ex: "PROD_ORE", note: "KPI code or name: " + "see the Annual plan grid" },
      { h: "Month", k: "period", t: T.text, req: true, ex: "2027-01", note: "YYYY-MM" },
      { h: "Target", k: "target", t: T.float, al: ["plan"] },
      { h: "Actual (typed KPIs only)", k: "actual_manual", t: T.float, al: ["actual"] },
      { h: "Remarks", k: "remarks", t: T.text },
    ],
    prep(r, e) {
      const q = norm(r.kpi), k = MP.KPIS.find((x) => norm(x.code) === q || norm(x.name) === q);
      if (!k) e.push(`KPI "${r.kpi}" is not in the catalogue (${MP.KPIS.map((x) => x.code).join(", ")})`); else r.kpi = k.code;
      const m = String(r.period || "").match(/^(\d{4})-(\d{1,2})/);
      if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) e.push("Month must be YYYY-MM"); else r.period = `${m[1]}-${pad(m[2])}`;
      if (r.target == null && r.actual_manual == null) e.push("needs a Target or an Actual");
    },
    key: (r) => `p|${r.kpi}|${r.period}`,
    existing: () => S.live("plan_target").map((x) => `p|${x.kpi}|${x.period}`),
    label1: (r) => `${r.kpi} ${r.period}`,
  },
  mpd_production: {
    label: "Monthly production", file: "CPC-DIN_MonthlyProduction_template",
    cols: [
      { h: "Month", k: "period", t: T.text, req: true, ex: "2026-01", note: "YYYY-MM. One row per month per mining area." },
      { h: "Mining area or tenement", al: ["area", "block", "mining area", "tenement"], k: "block_id", ex: "Casiguran",
        note: "A mining area ID, or a tenement name (Casiguran, Parcel 2). Leave blank for a site-wide total." },
      { h: "Limonite (WMT)", al: ["limonite", "limo"], k: "limonite_wmt", t: T.float, ex: "42500" },
      { h: "Transition (WMT)", al: ["transition", "trans"], k: "transition_wmt", t: T.float },
      { h: "Saprolite (WMT)", al: ["saprolite", "sap"], k: "saprolite_wmt", t: T.float },
      { h: "Low grade (WMT)", al: ["low grade", "lowgrade"], k: "lowgrade_wmt", t: T.float },
      { h: "Ore total (WMT)", al: ["ore", "total ore"], k: "ore_wmt", t: T.float, note: "Leave blank and it is added up from the classes above. Filled in, it must agree with them within 1%." },
      { h: "Waste (WMT)", al: ["waste"], k: "waste_wmt", t: T.float, ex: "96000" },
      { h: "Topsoil (WMT)", al: ["topsoil"], k: "topsoil_wmt", t: T.float },
      { h: "Movement (BCM)", al: ["bcm", "total bcm"], k: "move_bcm", t: T.float, note: "Total material moved in BCM, if the old reports carry it" },
      { h: "Ni (%)", al: ["ni", "ni%", "grade ni"], k: "ni_pct", t: T.float, ex: "1.05", note: "Weighted average for the month" },
      { h: "Fe (%)", al: ["fe", "fe%", "grade fe"], k: "fe_pct", t: T.float, ex: "48.2" },
      { h: "Moisture (%)", al: ["moisture", "mc"], k: "moisture_pct", t: T.float },
      { h: "Ore trips", al: ["trips"], k: "ore_trips", t: T.int, note: "Trip count, if the old reports carry it" },
      { h: "Remarks", k: "remarks", t: T.text },
    ],
    prep(r, e) {
      const mm = String(r.period || "").match(/^(\d{4})-(\d{1,2})/);
      if (!mm || Number(mm[2]) < 1 || Number(mm[2]) > 12) e.push("Month must be YYYY-MM"); else r.period = `${mm[1]}-${pad(mm[2])}`;
      if (r.block_id) {                                        // blank stays blank: a site-wide total
        const q = norm(r.block_id);
        const b = S.live("mine_block").find((x) => norm(x.block_code) === q);
        const a = b ? null : S.live("mine_area").find((x) => norm(x.name) === q || norm(x.code) === q);
        if (b) { r.block_id = b.id; r.area_id = null; }
        else if (a) { r.area_id = a.id; r.block_id = null; }     // no mining area enrolled yet: the tenement is as fine as it gets
        else e.push(`"${r.block_id}" is neither an enrolled mining area nor a tenement`);
      } else { r.block_id = null; r.area_id = null; }
      const cls = ["limonite_wmt", "transition_wmt", "saprolite_wmt", "lowgrade_wmt"].map((k) => r[k] || 0).reduce((t, v) => t + v, 0);
      if (r.ore_wmt == null) r.ore_wmt = cls || null;
      else if (cls && Math.abs(cls - r.ore_wmt) / r.ore_wmt > 0.01) e.push(`Ore total ${r.ore_wmt} does not agree with the classes (${Math.round(cls)})`);
      for (const k of ["ni_pct", "fe_pct", "moisture_pct"]) if (r[k] != null && (r[k] < 0 || r[k] > 100)) e.push(`${k.replace("_pct", "")} must be a percentage`);
      for (const k of ["limonite_wmt", "transition_wmt", "saprolite_wmt", "lowgrade_wmt", "ore_wmt", "waste_wmt", "topsoil_wmt", "move_bcm"]) {
        if (r[k] != null && r[k] < 0) e.push(`${k} cannot be negative`);
      }
      if (!r.ore_wmt && !r.waste_wmt && !r.topsoil_wmt) e.push("needs ore, waste or topsoil");
    },
    key: (r) => `mp|${r.period}|${r.block_id || "-"}|${r.area_id || "-"}`,
    existing: () => S.live("mpd_production").map((x) => `mp|${x.period}|${x.block_id || "-"}|${x.area_id || "-"}`),
    label1: (r) => `${r.period} \u00b7 ${r.block_id ? S.get("mine_block", r.block_id)?.block_code
      : r.area_id ? S.get("mine_area", r.area_id)?.name : "whole site"}`,
  },
  vessel: {
    label: "Vessels", file: "CPC-DIN_Vessels_template",
    cols: [
      { h: "IMO number", al: ["imo", "imo no."], k: "imo_no", t: T.text, req: true, ex: "9876543", note: "7 digits; one record per IMO" },
      { h: "Vessel name", al: ["name"], k: "name", t: T.text, req: true, ex: "MV SAMPLE" },
      { h: "Type", k: "vessel_type", t: T.text, ex: "Bulk carrier" }, { h: "Flag", k: "flag", t: T.text }, { h: "Year built", k: "year_built", t: T.int },
      { h: "Class", k: "class_society", t: T.text },
      { h: "DWT (MT)", al: ["dwt"], k: "dwt_mt", t: T.float }, { h: "Summer draft (m)", k: "summer_draft_m", t: T.float }, { h: "TPC (MT)", al: ["tpc"], k: "tpc_mt", t: T.float },
      { h: "GRT", k: "grt", t: T.float }, { h: "NRT", k: "nrt", t: T.float }, { h: "LOA (m)", k: "loa_m", t: T.float }, { h: "LBP (m)", k: "lbp_m", t: T.float },
      { h: "Beam (m)", k: "beam_m", t: T.float }, { h: "Depth (m)", k: "depth_moulded_m", t: T.float },
      { h: "Holds", k: "holds", t: T.int }, { h: "Hatches", k: "hatches", t: T.int }, { h: "Cranes", k: "cranes_no", t: T.int }, { h: "Crane SWL (t)", k: "crane_swl_t", t: T.float },
      { h: "Grabs", k: "grabs_no", t: T.int }, { h: "Grab size (m3)", k: "grab_cbm", t: T.float }, { h: "Grab type", k: "grab_type", t: T.text },
      { h: "Acceptance", k: "vessel_state", ex: "For review", note: "Accepted, For review or Not accepted" },
    ],
    prep(r, e) {
      const st = choice([["accepted", "Accepted"], ["review", "For review"], ["not_accepted", "Not accepted"]])(r.vessel_state); if (st[1]) e.push(`acceptance ${st[1]}`);
      r.vessel_state = st[0] || "review"; r.active = true;
      if (r.imo_no && !/^\d{7}$/.test(r.imo_no)) e.push(`IMO "${r.imo_no}" must be 7 digits`);
    },
    key: (r) => `i|${norm(r.imo_no)}`,
    existing: () => S.live("vessel").map((v) => `i|${norm(v.imo_no)}`),
    label1: (r) => r.name,
  },
};

// ---- template download
export async function downloadTemplate(table) {
  const spec = IMPORTS[table];
  const ExcelJS = await loadExcelLib();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(spec.label);
  ws.addRow(spec.cols.map((c) => c.h));
  ws.addRow(spec.cols.map((c) => c.ex ?? ""));
  ws.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F3A6E" } };
  ws.getRow(2).font = { italic: true, color: { argb: "FF888888" } };
  spec.cols.forEach((c, i) => { ws.getColumn(i + 1).width = Math.max(14, c.h.length + 4); });
  ws.views = [{ state: "frozen", ySplit: 1 }];
  const n = wb.addWorksheet("Notes");
  n.addRow(["Column", "Required", "Notes"]); n.getRow(1).font = { bold: true };
  spec.cols.forEach((c) => n.addRow([c.h, c.req ? "yes" : "", c.note || ""]));
  n.addRow([]); n.addRow(["Row 2 of the first sheet is an example – delete it. The first row must keep these headings. Nothing is saved until you check the preview and tap Import."]);
  n.getColumn(1).width = 26; n.getColumn(3).width = 110;
  const buf = await wb.xlsx.writeBuffer();
  await deliver(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `${spec.file}.xlsx`);
}

// ---- read, check, preview, save
export function parse(table, rows) {
  const spec = IMPORTS[table];
  if (!rows.length) return { error: "The file is empty." };
  const head = rows[0].map(norm);
  const idx = spec.cols.map((c) => head.findIndex((x) => x === norm(c.h) || (c.al || []).map(norm).includes(x)));
  const missing = spec.cols.filter((c, i) => c.req && idx[i] < 0).map((c) => c.h);
  if (missing.length) return { error: `The first row must have these columns: ${missing.join(", ")}.` };
  const have = new Set(spec.existing());
  const seen = new Set();
  const out = { fresh: [], dup: [], bad: [] };
  rows.slice(1).forEach((row, n) => {
    if (!row.some((x) => String(x ?? "").trim())) return;
    const r = {}, e = [];
    spec.cols.forEach((c, i) => {
      const raw = idx[i] < 0 ? "" : row[idx[i]];
      const [v, err] = c.t ? c.t(raw) : T.text(raw);
      r[c.k] = v; if (err) e.push(`${c.h}: ${err}`);
      if (c.req && !String(raw ?? "").trim()) e.push(`${c.h} is empty`);
    });
    if (!e.length) spec.prep?.(r, e);
    const label = spec.label1(r) || `row ${n + 2}`;
    if (e.length) return out.bad.push({ row: n + 2, label, e });
    const keys = [spec.key(r), ...(table === "hr_person" && r.emp_no ? [`n|${norm(r.full_name)}|${r.dept_code}`] : [])];
    if (keys.some((k) => have.has(k) || seen.has(k))) return out.dup.push({ row: n + 2, label });
    keys.forEach((k) => seen.add(k));
    out.fresh.push({ row: n + 2, label, values: r });
  });
  return out;
}

export async function runImport(app, table, file) {
  const spec = IMPORTS[table];
  if (!file) return;
  let res;
  try { res = parse(table, await readTable(file)); } catch (e) { return toast(`Could not read the file: ${e.message || e}`, "bad"); }
  if (res.error) return toast(res.error, "bad");
  const { fresh, dup, bad } = res;
  const list = (xs, f) => h("ul", { class: "muted", style: "margin:4px 0 10px 18px;max-height:160px;overflow:auto" }, xs.slice(0, 40).map((x) => h("li", {}, f(x))), xs.length > 40 ? h("li", {}, `… and ${xs.length - 40} more`) : null);
  const body = h("div", {},
    h("p", {}, h("b", {}, `${fresh.length} new`), ` · ${dup.length} already enrolled (skipped) · `, h("b", { class: bad.length ? "bad" : "" }, `${bad.length} with errors (skipped)`)),
    fresh.length ? h("div", {}, h("div", { class: "muted" }, "Will be enrolled:"), list(fresh, (x) => x.label)) : null,
    bad.length ? h("div", {}, h("div", { class: "muted" }, "Fix these rows in the file and import again:"), list(bad, (x) => `row ${x.row} ${x.label}: ${x.e.join("; ")}`)) : null,
    dup.length ? h("div", { class: "muted" }, `Already enrolled: ${dup.slice(0, 12).map((x) => x.label).join(", ")}${dup.length > 12 ? " …" : ""}`) : null);
  const go = await sheet(`Import ${spec.label.toLowerCase()} – preview`, body, fresh.length
    ? [{ label: "Cancel", value: null }, { label: `Import ${fresh.length}`, kind: "primary", value: "go" }] : [{ label: "Close", value: null }]);
  if (go !== "go") return;
  let n = 0;
  for (const x of fresh) { await M.save(table, x.values); n++; }
  toast(`${n} ${spec.label.toLowerCase()} record(s) enrolled${bad.length ? ` · ${bad.length} skipped` : ""}`, "good");
  app.refresh(true);
}

/** the buttons shown above a Master data list */
export function importBar(app, table, intro) {
  const inp = h("input", { type: "file", class: "import-file", accept: ".csv,.xlsx", style: "display:none", onchange: () => { runImport(app, table, inp.files[0]); inp.value = ""; } });
  return [h("div", { class: "muted" }, intro),
    h("div", { class: "sheet-actions", style: "margin-top:8px;justify-content:flex-start" },
      h("button", { class: "btn small", onclick: () => downloadTemplate(table) }, "Download template"),
      h("button", { class: "btn small", onclick: () => inp.click() }, "Import from Excel / CSV"), inp)];
}
