// CPC-DIN — HR and Admin rules: people, rosters, timekeeping, OT, leave, payroll cut-off, agencies and contractors.
// CPC-DIN-HRA-SOP-003: shifts 07–19 / 19–07 (office per roster), OT = work beyond 8 h approved in advance (F-013), leave (F-014),
// corrections (F-016), semi-monthly cut-off 6th–20th and 21st–5th, time summary (F-012) to FIN (direct hires) and PGR / agencies
// within 2 working days; fatigue ≤ 12 h a shift, ≥ 10 h rest. Night differential window 22:00–06:00 (Labor Code Art. 86).
// No pay rates are kept: FIN / PGR compute pay from the approved time data.
import * as S from "./store.js";
import * as M from "./model.js";
import { ms, iso, local } from "./util.js";
import { KV, Col, Table, Sig } from "./reports.js";

const H = 3600e3, DAY = 864e5;
// ------------------------------------------------------------------ reference lists
export const LOCATIONS = [["marayag", "Marayag"], ["rc_camp", "RC Camp"], ["casiguran", "Casiguran"], ["port", "Port"], ["other", "Other"]];
export const CONTRACTOR_TYPES = [["security", "Security agency"], ["manpower", "Manpower agency (e.g. PGR)"], ["stevedoring", "Stevedoring contractor"],
  ["mining", "Mining / hauling contractor"], ["lct", "LCT / barge operator"], ["services", "Services"], ["other", "Other"]];
export const HEADCOUNT_TYPES = ["stevedoring", "mining"];                       // headcount per position, not names
export const ROSTER_CODES = [["D", "Day 07–19"], ["N", "Night 19–07"], ["O", "Office 07–16"], ["R", "Rest day"], ["B", "Roster break (paid)"], ["L", "Leave"]];
export const CODE_SHIFT = { D: "day", N: "night", O: "office" };
export const SHIFTS = { day: { label: "Day 07–19", start: 7, hours: 12 }, night: { label: "Night 19–07", start: 19, hours: 12 }, office: { label: "Office 07–16", start: 7, hours: 9 } };
export const LEAVE_TYPES = [["break", "Roster break (paid)"], ["sil", "Service incentive leave"], ["vl", "Vacation leave"], ["sl", "Sick leave"], ["maternity", "Maternity (RA 11210)"],
  ["paternity", "Paternity (RA 8187)"], ["solo_parent", "Solo parent (RA 11861)"], ["vawc", "VAWC (RA 9262)"], ["women", "Special leave for women (RA 9710)"], ["other", "Other / unpaid"]];
export const STATUSES = [["present", "Present"], ["absent", "Absent (with notice)"], ["awol", "AWOL (no notice)"], ["rest_day", "Rest day"],
  ["holiday", "Holiday (not worked)"], ["suspended", "Suspended"], ...LEAVE_TYPES.map(([k, l]) => [`leave_${k}`, `Leave – ${l}`])];
export const STATUS_LABEL = Object.fromEntries(STATUSES);
export const INCIDENT_KINDS = [["theft", "Theft / loss"], ["trespass", "Trespass / illegal entry"], ["damage", "Damage"], ["threat", "Threat / armed group"],
  ["fight", "Fight / disorder"], ["id_loss", "Lost ID or keys"], ["protest", "Protest / blockade"], ["other", "Other"]];
export const MEAL_H = 1;                 // meal break inside a shift longer than 5 h (SOP-003 §4: shifts include the meal break)
export const NORMAL_H = 8;               // OT = work beyond 8 h (Labor Code Art. 87)

// ------------------------------------------------------------------ dates (site local, Asia/Manila)
const pad = (x) => String(x).padStart(2, "0");
export const today = () => { const l = local(Date.now()); return `${l.y}-${pad(l.m + 1)}-${pad(l.d)}`; };
export const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const dates = (d1, d2) => { const out = []; for (let d = d1; d <= d2; d = addDays(d, 1)) out.push(d); return out; };
export const at = (d, h) => Date.parse(`${d}T00:00:00+08:00`) + h * H;
export const wd = (d) => new Date(Date.parse(`${d}T00:00:00Z`)).getUTCDay();
export const monthOf = (d) => d.slice(0, 7);
export const monthDates = (m) => { const [y, mo] = m.split("-").map(Number); const n = new Date(Date.UTC(y, mo, 0)).getUTCDate(); return dates(`${m}-01`, `${m}-${pad(n)}`); };
/** semi-monthly payroll period containing date d: 6th–20th, or 21st–5th */
export function periodOf(d) {
  const [y, m, day] = d.split("-").map(Number);
  if (day >= 6 && day <= 20) return [`${y}-${pad(m)}-06`, `${y}-${pad(m)}-20`];
  if (day >= 21) { const nx = new Date(Date.UTC(y, m, 5)); return [`${y}-${pad(m)}-21`, nx.toISOString().slice(0, 10)]; }
  const pv = new Date(Date.UTC(y, m - 2, 21)); return [pv.toISOString().slice(0, 10), `${y}-${pad(m)}-05`];
}
export const periods = (n = 6, from = today()) => { const out = []; let d = from; for (let i = 0; i < n; i++) { const p = periodOf(d); out.push(p); d = addDays(p[0], -1); } return out; };
/** due date of the time summary: 2 working days (Mon–Sat) after the cut-off */
export function dueOf(periodEnd) { let d = periodEnd, k = 0; while (k < 2) { d = addDays(d, 1); if (wd(d) !== 0 && !holiday(d)) k++; } return d; }

// ------------------------------------------------------------------ people, employers, holidays
export const people = (f = {}) => S.live("hr_person").filter((p) => (f.all || p.active !== false) && (!f.dept || p.dept_code === f.dept)
  && (!f.employer || employerKey(p) === f.employer) && (!f.location || p.location === f.location))
  .sort((a, b) => (a.dept_code || "").localeCompare(b.dept_code || "") || (a.full_name || "").localeCompare(b.full_name || ""));
export const employer = (p) => (p?.employer_id ? S.get("contractor", p.employer_id) : null);
export const employerKey = (p) => p?.employer_id || "CPC";
export const employerName = (p) => employer(p)?.name || "CPC (direct)";
export const isGuard = (p) => employer(p)?.contractor_type === "security";
/** who computes the pay: FIN for direct hires, else the agency */
export const payBy = (key) => (key === "CPC" ? "FIN (direct hires)" : S.get("contractor", key)?.name || "?");
export const deptName = (c) => S.get("department", c)?.name || c;
export const contractors = (types = null) => S.live("contractor").filter((c) => c.active !== false && (!types || types.includes(c.contractor_type)))
  .sort((a, b) => a.name.localeCompare(b.name));
export const holiday = (d) => S.indexBy("hr_holiday", "d", (x) => x.hol_date).get(d)?.[0] || null;

// ------------------------------------------------------------------ rosters (F-015)
export const rosterRow = (pid, month) => S.indexBy("hr_roster", "pm", (r) => `${r.person_id}|${r.month}`).get(`${pid}|${month}`)?.[0] || null;
const J = (x, d) => (typeof x === "string" ? (() => { try { return JSON.parse(x); } catch { return d; } })() : (x ?? d));
// ---- roster schemes (CPC staff): 42 days on with 7, 10 or 14 days off, or a plain 1 rest day a week
export const tourSchemes = () => S.live("hr_tour_scheme").filter((t) => t.active !== false).sort((a, b) => (a.code || "").localeCompare(b.code || ""));
export const tourScheme = (code) => (code ? S.live("hr_tour_scheme").find((t) => t.code === code) || null : null);
/** a scheme with a long stretch on site runs in cycles: its off-days are a paid break (B). A short one is just a weekly rest day (R). */
export const offCode = (t) => (t && t.days_on >= 14 ? "B" : "R");
/** where a date falls in the person's tour: "on" (working) or "off" (break), or null when they are not on a tour */
export function tourAt(p, d) {
  const t = tourScheme(p.tour_scheme);
  if (!t || !p.tour_start || d < p.tour_start) return null;
  const len = (t.days_on || 0) + (t.days_off || 0);
  if (len <= 0) return null;
  const n = Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${p.tour_start}T00:00:00Z`)) / 864e5);
  return n % len < t.days_on ? "on" : "off";
}
/** roster code of a person on a date: the month's roster, then the tour pattern, else the person's default */
export function rosterCode(p, d) {
  const r = rosterRow(p.id, monthOf(d));
  const c = r ? J(r.days, {})[d.slice(8)] : null;
  if (c) return c;
  const t = tourAt(p, d);
  if (t === "off") return offCode(tourScheme(p.tour_scheme));
  if (t === "on" && p.roster_default && p.roster_default !== "O") return p.roster_default;
  if (t === "on" && p.roster_default === "O") return wd(d) === 0 && tourScheme(p.tour_scheme)?.days_on < 14 ? "R" : "O";
  if (!p.roster_default) return null;
  if (p.roster_default === "O" && wd(d) === 0) return "R";
  return p.roster_default;
}
export const rosterIssued = (month, dept = null) => people({ dept }).every((p) => rosterRow(p.id, month));

// ------------------------------------------------------------------ timekeeping
export const attFor = (pid, d) => S.indexBy("hr_attendance", "pd", (a) => `${a.person_id}|${a.work_date}`).get(`${pid}|${d}`)?.[0] || null;
export const span = (d, shift) => { const s = SHIFTS[shift] || SHIFTS.day; return [at(d, s.start), at(d, s.start + s.hours)]; };
export const otApproved = (pid, d) => (S.indexBy("hr_ot", "p", (o) => o.person_id).get(pid) || []).filter((o) => d >= o.date_from && d <= o.date_to).reduce((s, o) => s + (o.hours_per_day || 0), 0);
export function dayType(p, d) {
  const rc = rosterCode(p, d);
  if (rc === "R") return "rest";
  if (rc === "B") return "offtour";                       // paid break: no premium, and no work expected
  const hol = holiday(d);
  return hol ? (hol.kind === "special" ? "special" : "regular") : "ordinary";
}
const overlap = (a0, a1, b0, b1) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
/** night differential hours: time worked between 22:00 and 06:00 */
export function nightHours(t0, t1, d) {
  let h = 0;
  for (const k of [-1, 0, 1]) { const dd = addDays(d, k); h += overlap(t0, t1, at(dd, 22), at(dd, 30)); }
  return h / H;
}
/** derived time fields of one attendance record (late, undertime, hours, night, OT within approval, unapproved beyond 8 h) */
export function compute(rec, p) {
  const out = { late_min: 0, undertime_min: 0, hours_worked: 0, night_hours: 0, ot_hours: 0, unapproved_ot: 0, day_type: dayType(p, rec.work_date) };
  if (rec.att_status !== "present") return out;
  const [w0, w1] = span(rec.work_date, rec.shift);
  const t0 = rec.time_in ? ms(rec.time_in) : w0;
  if (rec.time_in && !rec.time_out) return { ...out, hours_worked: null };          // missed punch: corrected through F-016
  const t1 = rec.time_out ? ms(rec.time_out) : w1;
  const spanH = Math.max(0, t1 - t0) / H;
  const worked = Math.max(0, spanH - (spanH > 5 ? MEAL_H : 0));
  const beyond = Math.max(0, worked - NORMAL_H);
  const ot = Math.min(beyond, otApproved(p.id, rec.work_date));
  return { ...out, late_min: rec.time_in ? Math.max(0, (t0 - w0) / 60e3) : 0, undertime_min: rec.time_out ? Math.max(0, (w1 - t1) / 60e3) : 0,
    hours_worked: Math.round(worked * 100) / 100, night_hours: Math.round(nightHours(t0, t1, rec.work_date) * 100) / 100,
    ot_hours: Math.round(ot * 100) / 100, unapproved_ot: Math.round((beyond - ot) * 100) / 100 };
}
/** "0715" on the work date (night shift: before noon = next morning) -> ISO */
export function hhmm(text, d, shift) {
  const t = String(text || "").trim().replace(":", "");
  if (!t) return null;
  if (!/^\d{4}$/.test(t) || Number(t.slice(0, 2)) > 23 || Number(t.slice(2)) > 59) throw new Error(`Time '${text}' – use HHMM, e.g. 0700`);
  const hh = Number(t.slice(0, 2)) + Number(t.slice(2)) / 60;
  return iso(at(shift === "night" && hh < 12 ? addDays(d, 1) : d, hh));
}
export const hhmmOf = (v) => { if (!v) return ""; const l = local(ms(v)); return `${pad(l.H)}${pad(l.M)}`; };
export async function saveAtt(p, d, f, existing = attFor(p.id, d)) {
  const rec = { ...(existing || {}), person_id: p.id, work_date: d, ...f };
  const vals = { ...f, person_id: p.id, work_date: d, ...compute(rec, p) };
  return existing ? M.save("hr_attendance", vals, existing) : M.save("hr_attendance", vals);
}
/** a person's shift on a date: roster code, else today's attendance, else the default */
export const shiftOf = (p, d) => CODE_SHIFT[rosterCode(p, d)] || attFor(p.id, d)?.shift || CODE_SHIFT[p.roster_default] || "day";

// ------------------------------------------------------------------ leave (F-014)
export async function saveLeave(f, existing = null) {
  const p = S.get("hr_person", f.person_id);
  const ds = dates(f.date_from, f.date_to).filter((d) => !["R", "B"].includes(rosterCode(p, d)));
  const row = existing ? await M.save("hr_leave", { ...f, days: ds.length }, existing) : await M.save("hr_leave", { ...f, days: ds.length });
  for (const d of ds) await saveAtt(p, d, { shift: shiftOf(p, d), att_status: `leave_${f.leave_type}`, source: "leave", time_in: null, time_out: null, remarks: `Leave form ${f.date_from}` });
  return row;
}
export const leaveUsed = (pid, year, type) => S.live("hr_leave").filter((l) => l.person_id === pid && l.leave_type === type && l.date_from.startsWith(String(year))).reduce((s, l) => s + l.days, 0);
export const leaveCredit = (pid, year, type) => S.live("hr_leave_credit").filter((c) => c.person_id === pid && c.year === year && c.leave_type === type).reduce((s, c) => s + c.days, 0);

// ------------------------------------------------------------------ leave credits earned from attendance
export const leaveRules = () => S.live("hr_leave_rule").filter((r) => r.active !== false);
export const leaveRule = (type) => S.live("hr_leave_rule").find((r) => r.leave_type === type) || null;
const monthsOfService = (p, upto) => (!p.date_hired ? 0 : Math.max(0, Math.floor((Date.parse(`${upto}T00:00:00Z`) - Date.parse(`${p.date_hired}T00:00:00Z`)) / 864e5 / 30.4375)));
/** days actually worked in the year, from attendance: what the tour credits are earned on */
export function daysWorked(pid, year, upto = today()) {
  const end = `${year}-12-31` < upto ? `${year}-12-31` : upto;
  return dates(`${year}-01-01`, end).filter((d) => attFor(pid, d)?.att_status === "present").length;
}
/**
 * What a person has earned this year, by leave type:
 *  · break — the paid roster break: one completed tour (days_on days actually worked) earns the scheme's credit days
 *  · the enrolled rules (SIL, VL …) — the annual entitlement once the required service is in
 *  · plus any manual adjustment keyed on hr_leave_credit
 */
export function creditsEarned(p, year, upto = today()) {
  const out = {};
  const t = tourScheme(p.tour_scheme);
  if (t && t.credit_days > 0 && t.days_on > 0) {
    const tours = Math.floor(daysWorked(p.id, year, upto) / t.days_on);
    out.break = { earned: tours * t.credit_days, note: `${tours} completed tour(s) × ${t.credit_days} day(s)` };
  }
  const svc = monthsOfService(p, upto);
  for (const r of leaveRules()) {
    if (!r.days_per_year) continue;
    out[r.leave_type] = { earned: svc >= (r.after_months || 0) ? r.days_per_year : 0,
      note: svc >= (r.after_months || 0) ? `${r.days_per_year} day(s) a year` : `needs ${r.after_months} month(s) of service (has ${svc})` };
  }
  for (const c of S.live("hr_leave_credit").filter((c) => c.person_id === p.id && c.year === year)) {
    const k = c.leave_type;
    out[k] = out[k] || { earned: 0, note: "" };
    out[k].earned += c.days;
    out[k].adjusted = true;
  }
  return out;
}
/** earned, used and the balance left, by leave type */
export function creditBalance(p, year, upto = today()) {
  const earned = creditsEarned(p, year, upto), rows = [];
  const types = new Set([...Object.keys(earned), ...S.live("hr_leave").filter((l) => l.person_id === p.id && String(l.date_from).startsWith(String(year))).map((l) => l.leave_type)]);
  for (const t of types) {
    const e = earned[t]?.earned || 0, u = leaveUsed(p.id, year, t);
    rows.push({ type: t, label: t === "break" ? "Roster break" : LEAVE_TYPES.find((x) => x[0] === t)?.[1] || t, earned: e, used: u, left: e - u, note: earned[t]?.note || "" });
  }
  return rows.sort((a, b) => a.label.localeCompare(b.label));
}

// ------------------------------------------------------------------ leave outside the roster (SOP-003 §6.5)
/**
 * Leave days that the roster does not cover — days the person was due to work but is on leave — split by whether the law
 * or the enrolled rule makes them paid. A leave type with no rule, or a rule marked unpaid, is unpaid.
 */
export function unrosteredLeave(d1, d2, f = {}) {
  const out = [];
  for (const p of people(f)) {
    if (isHeadcountOnly(p)) continue;
    for (const l of S.live("hr_leave").filter((l) => l.person_id === p.id && l.date_to >= d1 && l.date_from <= d2)) {
      const ds = dates(l.date_from < d1 ? d1 : l.date_from, l.date_to > d2 ? d2 : l.date_to);
      const working = ds.filter((d) => CODE_SHIFT[rosterCode(p, d)]);
      if (!working.length) continue;
      const rule = leaveRule(l.leave_type);
      const bal = creditBalance(p, Number(String(l.date_from).slice(0, 4)));
      const credit = bal.find((b) => b.type === l.leave_type);
      const covered = Math.max(0, Math.min(working.length, (credit?.earned || 0) - Math.max(0, (credit?.used || 0) - working.length)));
      const paid = rule?.paid !== false && (rule?.statutory || covered > 0);
      out.push({ p, leave: l, days: working.length, from: working[0], to: working[working.length - 1],
        statutory: !!rule?.statutory, paid, unpaidDays: paid ? Math.max(0, working.length - (rule?.statutory ? working.length : covered)) : working.length });
    }
  }
  return out.sort((a, b) => a.from.localeCompare(b.from) || a.p.full_name.localeCompare(b.p.full_name));
}

// ------------------------------------------------------------------ headcount by division and department
/** people on strength now, grouped by division then department, split into CPC direct hires and agency workers */
export function headcount(upto = today()) {
  const divs = new Map();
  for (const p of people({ all: true })) {
    if (isHeadcountOnly(p)) continue;
    if (p.separated_on && p.separated_on < upto) continue;
    if (p.date_hired && p.date_hired > upto) continue;
    const dept = S.get("department", p.dept_code);
    const dv = dept?.division || "—", code = p.dept_code || "—";
    if (!divs.has(dv)) divs.set(dv, { division: dv, cpc: 0, agency: 0, total: 0, depts: new Map() });
    const D = divs.get(dv);
    if (!D.depts.has(code)) D.depts.set(code, { code, name: dept?.name || code, cpc: 0, agency: 0, total: 0 });
    const row = D.depts.get(code), k = p.employer_id ? "agency" : "cpc";
    row[k]++; row.total++; D[k]++; D.total++;
  }
  const out = [...divs.values()].sort((a, b) => a.division.localeCompare(b.division));
  for (const d of out) d.rows = [...d.depts.values()].sort((a, b) => (S.get("department", a.code)?.sort_order ?? 99) - (S.get("department", b.code)?.sort_order ?? 99));
  return { divisions: out, cpc: out.reduce((s, d) => s + d.cpc, 0), agency: out.reduce((s, d) => s + d.agency, 0), total: out.reduce((s, d) => s + d.total, 0) };
}

// ------------------------------------------------------------------ checks (fatigue, AWOL, missing)
/** SOP-003 §6.8: ≤ 12 h a shift, no double shift, ≥ 10 h rest */
export function fatigue(p, d) {
  const a = attFor(p.id, d);
  if (!a || a.att_status !== "present") return null;
  if (a.hours_worked > 12) return `worked ${a.hours_worked} h (> 12 h)`;
  const prev = attFor(p.id, addDays(d, -1));
  if (prev?.att_status === "present") {
    const end = prev.time_out ? ms(prev.time_out) : span(prev.work_date, prev.shift)[1];
    const start = a.time_in ? ms(a.time_in) : span(d, a.shift)[0];
    const rest = (start - end) / H;
    if (rest < 10) return `only ${Math.max(0, rest).toFixed(1)} h rest after the previous shift (< 10 h)`;
  }
  return null;
}
export function awolStreak(p, upto = today()) {
  let k = 0;
  for (let d = upto, i = 0; i < 40; d = addDays(d, -1), i++) {
    const a = attFor(p.id, d);
    const rc0 = rosterCode(p, d);
    if (rc0 === "R" || rc0 === "B" || a?.att_status === "rest_day" || a?.att_status === "holiday") continue;
    if (a?.att_status === "awol") k++; else if (a) break;
  }
  return k;
}
/** person-days that should have a record: rostered to work (D/N/O) or with a default roster, and no attendance */
export function missing(d, f = {}) {
  return people(f).filter((p) => !isHeadcountOnly(p) && CODE_SHIFT[rosterCode(p, d)] && !attFor(p.id, d) && (!p.date_hired || p.date_hired <= d));
}
const isHeadcountOnly = (p) => HEADCOUNT_TYPES.includes(employer(p)?.contractor_type);

// ------------------------------------------------------------------ cut-off summary (F-012)
export const cutoffRow = (start) => S.live("hr_cutoff").find((c) => c.period_start === start) || null;
export const isLocked = (d) => S.live("hr_cutoff").some((c) => d >= c.period_start && d <= c.period_end && c.approved_at);
export function summary(p, d1, d2) {
  const s = { days: 0, absent: 0, awol: 0, suspended: 0, rest: 0, offtour: 0, holiday: 0, leave: {}, late: 0, ut: 0, hours: 0, nd: 0,
    ot: { ordinary: 0, rest: 0, special: 0, regular: 0 }, worked_on: { rest: 0, special: 0, regular: 0 }, unapproved: 0, regHolidayOff: 0, missing: [], noOut: [] };
  for (const d of dates(d1, d2)) {
    const a = attFor(p.id, d), code = rosterCode(p, d), dt = dayType(p, d);
    if (code === "B") s.offtour++;                                           // paid break between tours
    if (!a) { if (CODE_SHIFT[code] && (!p.date_hired || p.date_hired <= d) && d <= today()) s.missing.push(d); if (dt === "regular" && !["R", "B"].includes(code)) s.regHolidayOff++; continue; }
    const st = a.att_status;
    if (st === "present") {
      s.days++; s.late += a.late_min || 0; s.ut += a.undertime_min || 0; s.hours += a.hours_worked || 0; s.nd += a.night_hours || 0;
      s.ot[a.day_type || dt] = (s.ot[a.day_type || dt] || 0) + (a.ot_hours || 0); s.unapproved += a.unapproved_ot || 0;
      if ((a.day_type || dt) !== "ordinary") s.worked_on[a.day_type || dt] += Math.min(a.hours_worked || 0, NORMAL_H);
      if (a.time_in && !a.time_out) s.noOut.push(d);
    } else if (st === "absent") s.absent++;
    else if (st === "awol") s.awol++;
    else if (st === "suspended") s.suspended++;
    else if (st === "rest_day") s.rest++;
    else if (st === "holiday") { s.holiday++; if (dt === "regular") s.regHolidayOff++; }
    else if (st.startsWith("leave_")) { const t = st.slice(6); s.leave[t] = (s.leave[t] || 0) + 1; }
  }
  return s;
}
/** one row per person of a payroll group (CPC → FIN, or one agency) */
export function groupRows(d1, d2, key, dept = null) {
  return people({ employer: key, dept, all: true }).filter((p) => !isHeadcountOnly(p) && (!p.separated_on || p.separated_on >= d1) && (!p.date_hired || p.date_hired <= d2))
    .map((p) => ({ p, s: summary(p, d1, d2) }));
}
export const payGroups = () => ["CPC", ...new Set(people({ all: true }).filter((p) => p.employer_id && !isHeadcountOnly(p)).map((p) => p.employer_id))];

// ------------------------------------------------------------------ agencies and contractors
const DAYS30 = 30 * DAY;
export function agencyFlags(c, now = Date.now()) {
  const out = [];
  for (const [k, l] of [["licence_until", "licence"], ["contract_until", "contract"], ["accredited_until", "accreditation"]]) {
    if (!c[k]) continue;
    const t = Date.parse(`${c[k]}T00:00:00+08:00`);
    if (t < now) out.push({ level: "crit", text: `${l} expired ${c[k]}` });
    else if (t - now < DAYS30) out.push({ level: "warn", text: `${l} expires ${c[k]}` });
  }
  return out;
}
export const compliance = (cid, month) => S.live("hr_compliance").find((x) => x.contractor_id === cid && x.month === month) || null;
export const compOk = (x) => !!(x && x.sss && x.philhealth && x.pagibig && x.wages);
/** guards present on a date/shift per security agency vs required per shift (SOP-010 §6.8: 2 per gate per shift) */
export function guardCoverage(d, shift) {
  return contractors(["security"]).map((c) => {
    const gs = people({ employer: c.id });
    const present = gs.filter((p) => { const a = attFor(p.id, d); return a?.att_status === "present" && a.shift === shift; });
    return { c, required: c.guards_per_shift || 0, present: present.length, names: present.map((p) => p.full_name), listed: gs.length };
  });
}
export const headcounts = (d, shift) => S.live("hr_headcount").filter((x) => x.work_date === d && x.shift === shift);

// ------------------------------------------------------------------ reports
function sigs(dept = null) {
  const us = S.all("app_user").filter((u) => u.active);
  const by = (role) => us.find((u) => u.role === role)?.full_name || "";
  return [Sig("Prepared by", by("hr_officer"), "HR Officer / Timekeeper"), Sig("Checked by", "", dept ? `Department Head, ${deptName(dept)}` : "Department Head"),
    Sig("Approved by", by("hra_head"), "HR and Admin Head")];
}
const h1 = (x) => (x ? Math.round(x * 100) / 100 : 0);
/** F-012 Attendance and Time Summary for one payroll group and period (to FIN for CPC, to the agency for its workers) */
export function timeSummaryReport(d1, d2, key, dept = null) {
  const rows = groupRows(d1, d2, key, dept);
  const lv = (s) => Object.entries(s.leave).map(([t, n]) => `${t.toUpperCase()} ${n}`).join(", ");
  const c = cutoffRow(d1);
  return { title: "Attendance and Time Summary (HRA-F-012)", subtitle: `${d1} to ${d2} · ${payBy(key)}${dept ? ` · ${deptName(dept)}` : ""}`, landscape: true, dept: "HR and Admin Department",
    blocks: [KV(null, [["Payroll period", `${d1} – ${d2}`, ""], ["Pay computed by", payBy(key), ""], ["People", String(rows.length), ""],
      ["Cut-off status", c?.approved_at ? `Approved ${String(c.approved_at).slice(0, 10)}` : "Not yet approved", ""]]),
    Table("Time summary", [Col("Emp. no.", 8), Col("Name", 22), Col("Dept", 6), Col("Position", 14), Col("Days", 5, "n0", "right"), Col("Abs", 4, "n0", "right"),
      Col("AWOL", 5, "n0", "right"), Col("Late min", 7, "n0", "right"), Col("UT min", 6, "n0", "right"), Col("Hours", 7, "n1", "right"), Col("ND h", 6, "n1", "right"),
      Col("OT ord.", 6, "n1", "right"), Col("OT rest", 6, "n1", "right"), Col("OT SH", 6, "n1", "right"), Col("OT RH", 6, "n1", "right"),
      Col("Rest day worked h", 7, "n1", "right"), Col("SH worked h", 6, "n1", "right"), Col("RH worked h", 6, "n1", "right"), Col("RH not worked", 6, "n0", "right"),
      Col("Leave", 12), Col("Remarks", 14)],
    rows.map(({ p, s }) => [p.emp_no || "", p.full_name, p.dept_code, p.position, s.days, s.absent, s.awol, s.late, s.ut, h1(s.hours), h1(s.nd), h1(s.ot.ordinary), h1(s.ot.rest),
      h1(s.ot.special), h1(s.ot.regular), h1(s.worked_on.rest), h1(s.worked_on.special), h1(s.worked_on.regular), s.regHolidayOff, lv(s),
      [s.unapproved ? `${h1(s.unapproved)} h OT not approved` : null, s.missing.length ? `${s.missing.length} day(s) not recorded` : null, s.noOut.length ? `${s.noOut.length} missing time-out` : null].filter(Boolean).join("; ")])),
    "OT = hours beyond 8 approved in advance (F-013); unapproved hours are not paid as OT (SOP-003 §6.4.1). ND = hours worked 22:00–06:00. SH / RH = special / regular holiday."],
    signatories: sigs(dept), status: c?.approved_at ? "approved" : "draft", stem: `HRA_F012_${d1}_${key === "CPC" ? "CPC" : (S.get("contractor", key)?.name || "agency").replace(/\W+/g, "_")}` };
}
/** monthly attendance report to the RMM (SOP-003 §6.7.2): absence, AWOL, OT and lates by department */
export function monthlyReport(month) {
  const ds = monthDates(month), d1 = ds[0], d2 = ds[ds.length - 1];
  const by = {};
  for (const p of people({ all: true }).filter((x) => !isHeadcountOnly(x))) {
    const s = summary(p, d1, d2);
    const g = by[p.dept_code] || (by[p.dept_code] = { n: 0, days: 0, absent: 0, awol: 0, late: 0, ot: 0, unapproved: 0, leave: 0 });
    g.n++; g.days += s.days; g.absent += s.absent; g.awol += s.awol; g.late += s.late; g.ot += Object.values(s.ot).reduce((a, b) => a + b, 0); g.unapproved += s.unapproved;
    g.leave += Object.values(s.leave).reduce((a, b) => a + b, 0);
  }
  const rows = Object.entries(by).sort().map(([d, g]) => [deptName(d), g.n, g.days, g.absent, g.awol, h1(g.late / 60), h1(g.ot), h1(g.unapproved), g.leave,
    g.days + g.absent + g.awol ? g.days / (g.days + g.absent + g.awol) : null]);
  return { title: "Monthly Attendance Report (HRA-SOP-003 §6.7.2)", subtitle: month, landscape: true, dept: "HR and Admin Department",
    blocks: [Table("By department", [Col("Department", 24), Col("People", 7, "n0", "right"), Col("Days worked", 9, "n0", "right"), Col("Absent", 7, "n0", "right"),
      Col("AWOL", 6, "n0", "right"), Col("Late h", 7, "n1", "right"), Col("OT h", 7, "n1", "right"), Col("Unapproved OT h", 9, "n1", "right"), Col("Leave days", 8, "n0", "right"),
      Col("Attendance", 9, "pct", "right")], rows)],
    signatories: [sigs()[0], sigs()[2], Sig("Noted by", S.all("app_user").find((u) => u.role === "rm" && u.active)?.full_name || "", "Resident Mine Manager")],
    status: "draft", stem: `HRA_Attendance_${month}` };
}
/** daily attendance sheet of a date and shift */
export function dailyReport(d, shift, dept = null) {
  const ps = people({ dept }).filter((p) => !isHeadcountOnly(p) && (attFor(p.id, d)?.shift === shift || (!attFor(p.id, d) && shiftOf(p, d) === shift && CODE_SHIFT[rosterCode(p, d)])));
  const rows = ps.map((p, i) => { const a = attFor(p.id, d); return [i + 1, p.full_name, p.dept_code, p.position, employerName(p), a ? STATUS_LABEL[a.att_status] : "Not recorded",
    hhmmOf(a?.time_in), hhmmOf(a?.time_out), a?.hours_worked ?? "", a?.remarks || ""]; });
  const hc = headcounts(d, shift).map((x) => [S.get("contractor", x.contractor_id)?.name || "?", x.position, x.headcount, x.remarks || ""]);
  return { title: "Daily Attendance", subtitle: `${d} · ${SHIFTS[shift]?.label || shift}${dept ? ` · ${deptName(dept)}` : ""}`, landscape: true, dept: dept === "SMD" ? "Shipping & Marine Department" : "HR and Admin Department",
    blocks: [Table(`People – ${rows.filter((r) => r[5] === "Present").length} present of ${rows.length}`, [Col("No.", 4, "int", "center"), Col("Name", 22), Col("Dept", 6), Col("Position", 14),
      Col("Employer", 14), Col("Status", 12), Col("In", 5, "text", "center"), Col("Out", 5, "text", "center"), Col("Hours", 6, "n1", "right"), Col("Remarks", 14)], rows),
    ...(hc.length ? [Table("Contractor headcount", [Col("Contractor", 22), Col("Position", 18), Col("Headcount", 9, "n0", "right"), Col("Remarks", 18)], hc)] : [])],
    signatories: sigs(dept), status: "draft", stem: `HRA_Daily_${d}_${shift}` };
}
