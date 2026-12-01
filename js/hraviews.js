// CPC-DIN — HR and Admin screens: dashboard, timekeeping (encode or tick), rosters, OT & leave, cut-off & payroll summary,
// agencies (guards, contractor headcount, compliance, incidents). All attendance is recorded by HRA (timekeepers / HR Officer).
import * as S from "./store.js";
import * as M from "./model.js";
import * as HR from "./hra.js";
import * as PR from "./payroll.js";
import * as AP from "./appraisal.js";
import * as IN from "./incentive.js";
import { importBar } from "./imports.js";
import * as P from "./mpd.js";
import { h, sheet, toast, confirm, field, select, ring, card, chip, bars } from "./ui.js";
import { fmt, iso, ms, n0, n2, pct, local, toInput, fromInput } from "./util.js";
import { formSheet } from "./forms.js";
import { openReport } from "./views2.js";
import { KV, Col, Table, Sig } from "./reports.js";

const kv = (k, v) => h("div", {}, h("span", {}, k), h("b", {}, v));
const seg = (opts, cur, on) => h("div", { class: "seg wrap", style: "margin:6px 0 10px" }, opts.map(([k, l]) => h("button", { class: cur === k ? "on" : "", onclick: () => on(k) }, l)));
const item = (title, sub, right, onclick) => h("div", { class: `item ${onclick ? "tap" : ""}`.trim(), onclick },
  h("div", { class: "row1" }, h("span", { class: "t" }, title), right || null), sub ? h("div", { class: "muted" }, sub) : null);
const empty = (t) => h("div", { class: "empty" }, t);
const notIn = (root) => root.append(card(null, h("div", { class: "muted" }, "You are not assigned to HR and Admin. Ask an Admin.")));
const deptOpts = () => S.all("department").sort((a, b) => (a.sort_order ?? 99) - (b.sort_order ?? 99)).map((d) => [d.code, `${d.code} – ${d.name}`]);
const personOpts = (f = {}) => () => HR.people(f).map((p) => [p.id, `${p.full_name} · ${p.dept_code} · ${p.position}`]);
const h1 = (x) => (x == null ? "–" : n2(x));
const ST_KIND = (st) => (st === "present" ? "f0 good" : st === "awol" ? "bad" : st === "absent" ? "bad" : st?.startsWith("leave_") ? "fp" : "");

/** headcount by division and department, for print */
function headcountReport(hc) {
  const rows = [];
  for (const dv of hc.divisions) {
    rows.push([dv.division, "", dv.cpc, dv.agency, dv.total]);
    for (const r of dv.rows) rows.push(["", `${r.code} – ${r.name}`, r.cpc, r.agency, r.total]);
  }
  return { title: "Headcount by Division and Department", subtitle: `As of ${HR.today()}`, landscape: false, dept: "HR and Admin Department",
    blocks: [Table(null, [Col("Division", 26), Col("Department", 32), Col("CPC direct", 12, "n0", "right"), Col("Agency", 10, "n0", "right"), Col("Total", 10, "n0", "right")], rows,
      ["Site total", "", hc.cpc, hc.agency, hc.total]),
      "People on strength on the date shown. Stevedoring and mining contractors are counted by headcount per position and are not listed here."],
    signatories: [Sig("Prepared by", "", "HR Officer"), Sig("Approved by", "", "HR and Admin Head")], status: "draft", stem: `HRA_Headcount_${HR.today()}` };
}
/** one OT authorisation as a printable F-013 */
export function otReport(o) {
  const p = S.get("hr_person", o.person_id);
  const kvs = [["OT no.", o.ot_no || "—", ""], ["Name", p?.full_name || "?", ""], ["Department", HR.deptName(p?.dept_code), ""], ["Position", p?.position || "", ""],
    ["Date", o.date_from === o.date_to ? o.date_from : `${o.date_from} to ${o.date_to}`, ""], ["Shift", HR.SHIFTS[o.shift]?.label || o.shift || "", ""],
    ["OT period", `${o.time_from || "—"} to ${o.time_to || "—"}`, ""], ["Total OT time", `${n2((o.hours_per_day || 0) * HR.dates(o.date_from, o.date_to).length)} h (${n2(o.hours_per_day)} h/day)`, ""],
    ["Activity", o.activity || o.reason || "", ""], ["Emergency OT", o.emergency ? "Yes – verbal approval, documented the next working day" : "No", ""]];
  return { title: "Overtime Authorization", subtitle: `CPC-DIN-HRA-F-013 · ${o.date_from}`, landscape: false, dept: "HR and Admin Department",
    blocks: [KV(null, kvs), "Only overtime approved before it is worked is paid as overtime (SOP-003 §6.4.1). No employee shall work more than 12 hours in a shift or two consecutive shifts, and each shall have at least 10 hours of rest between shifts (§6.1.4)."],
    signatories: [Sig("Filed by", o.filed_by || "", "Department Head"), Sig("Approved by", o.div_approved_by || "", "Division Manager"), Sig("Approved by", o.rmm_approved_by || "", "Resident Mine Manager")],
    status: o.ot_state === "approved" ? "approved" : "draft", stem: `HRA_F013_OT_${o.date_from}_${(p?.full_name || "").replace(/\W+/g, "_")}` };
}
/** leave that the roster does not cover, split into paid and unpaid */
function unrosteredReport(d1, d2, xs) {
  const rows = xs.map((x) => [x.p.full_name, x.p.dept_code, HR.LEAVE_TYPES.find((t) => t[0] === x.leave.leave_type)?.[1] || x.leave.leave_type,
    `${x.from} to ${x.to}`, x.days, x.statutory ? "Statutory" : x.paid ? "Company credit" : "Unpaid", x.unpaidDays]);
  return { title: "Leave Outside the Roster", subtitle: `${d1} to ${d2}`, landscape: true, dept: "HR and Admin Department",
    blocks: [Table(null, [Col("Name", 26), Col("Dept", 8), Col("Leave type", 26), Col("Dates", 22), Col("Working days", 12, "n0", "right"), Col("Basis", 16), Col("Unpaid days", 11, "n0", "right")], rows,
      ["Total", "", "", "", rows.reduce((a, b) => a + b[4], 0), "", rows.reduce((a, b) => a + b[6], 0)]),
      "Only days the person was rostered to work are counted. Statutory leave is paid as the law requires; other leave is paid from earned credits and the excess is unpaid."],
    signatories: [Sig("Prepared by", "", "HR Officer"), Sig("Approved by", "", "HR and Admin Head")], status: "draft", stem: `HRA_UnrosteredLeave_${d1}_${d2}` };
}

// ------------------------------------------------------------------ dashboard
export function hraHome(root, app) {
  if (!M.inDept("HRA")) return notIn(root);
  const d = HR.today(), y = HR.addDays(d, -1);
  const ps = HR.people().filter((p) => !HR.HEADCOUNT_TYPES.includes(HR.employer(p)?.contractor_type));
  const todayCnt = (shift) => { const xs = ps.filter((p) => HR.shiftOf(p, d) === shift && (HR.CODE_SHIFT[HR.rosterCode(p, d)] || HR.attFor(p.id, d)));
    const st = (k) => xs.filter((p) => HR.attFor(p.id, d)?.att_status === k).length;
    return [xs.length, st("present"), xs.filter((p) => !HR.attFor(p.id, d)).length, st("absent") + st("awol"), xs.filter((p) => HR.attFor(p.id, d)?.att_status?.startsWith("leave_")).length]; };
  const c1 = card(`Today ${d}`, h("table", { class: "access cyc" }, h("tr", {}, ...["Shift", "Expected", "Present", "Not recorded", "Absent / AWOL", "Leave"].map((t) => h("th", {}, t))),
    ["day", "night", "office"].map((sh) => { const [n, pr, nr, ab, lv] = todayCnt(sh); return h("tr", {}, h("td", {}, HR.SHIFTS[sh].label), h("td", {}, String(n)), h("td", {}, h("b", { class: "good" }, String(pr))),
      h("td", {}, h("span", { class: nr ? "bad" : "" }, String(nr))), h("td", {}, String(ab)), h("td", {}, String(lv))); })),
  h("div", { class: "muted", style: "margin-top:6px" }, `${HR.missing(y).length} person-day(s) not recorded yesterday (${y})`),
  M.canEdit("H2") ? h("button", { class: "btn small", style: "margin-top:8px", onclick: () => app.go("timekeeping") }, "Timekeeping ›") : null);
  c1.classList.add("span-all");
  root.append(c1);
  // headcount by division and department (item 1)
  const hc = HR.headcount();
  const hcTable = h("table", { class: "access cyc" }, h("tr", {}, ...["Division / department", "CPC direct", "Agency", "Total"].map((t) => h("th", {}, t))),
    hc.divisions.flatMap((dv) => [
      h("tr", { class: "divrow" }, h("td", {}, h("b", {}, dv.division)), h("td", {}, h("b", {}, String(dv.cpc))), h("td", {}, h("b", {}, String(dv.agency))), h("td", {}, h("b", {}, String(dv.total)))),
      ...dv.rows.map((r) => h("tr", {}, h("td", { style: "padding-left:18px" }, `${r.code} – ${r.name}`), h("td", {}, String(r.cpc)), h("td", {}, String(r.agency)), h("td", {}, String(r.total)))),
    ]),
    h("tr", { class: "divrow" }, h("td", {}, h("b", {}, "SITE TOTAL")), h("td", {}, h("b", {}, String(hc.cpc))), h("td", {}, h("b", {}, String(hc.agency))), h("td", {}, h("b", {}, String(hc.total)))));
  root.append(card("Headcount by division and department", hc.total ? hcTable : empty("No people enrolled yet."),
    h("p", { class: "muted" }, "People on strength today: hired on or before today and not separated. Stevedoring and mining contractors are counted by headcount under Agencies, not here."),
    hc.total ? h("button", { class: "btn small", onclick: () => openReport(headcountReport(hc)) }, "Headcount report (PDF / Excel)") : null));
  // cut-off
  const [p0, p1] = HR.periodOf(d), prev = HR.periodOf(HR.addDays(p0, -1));
  const pc = HR.cutoffRow(prev[0]);
  const due = HR.dueOf(prev[1]);
  root.append(card("Payroll cut-off", h("div", { class: "kv kpis" }, kv("Current period", `${p0} – ${p1}`), kv("Previous period", `${prev[0]} – ${prev[1]}`),
    kv("Time summary", pc?.approved_at ? h("span", { class: "good" }, `approved ${String(pc.approved_at).slice(0, 10)}`) : h("span", { class: d > due ? "bad" : "" }, `due ${due}`))),
  M.canSee("H4") ? h("button", { class: "btn small", style: "margin-top:8px", onclick: () => app.go("cutoff") }, "Cut-off ›") : null));
  // MTD
  const md = `${d.slice(0, 7)}-01`;
  let ab = 0, aw = 0, late = 0, ot = 0, un = 0;
  for (const p of ps) { const s = HR.summary(p, md, d); ab += s.absent; aw += s.awol; late += s.late; ot += Object.values(s.ot).reduce((a, b) => a + b, 0); un += s.unapproved; }
  root.append(card("Month to date", h("div", { class: "kv kpis" }, kv("Absences", String(ab)), kv("AWOL", h("span", { class: aw ? "bad" : "good" }, String(aw))), kv("Late", `${n2(late / 60)} h`),
    kv("Approved OT", `${n2(ot)} h`), kv("OT not approved", h("span", { class: un ? "bad" : "good" }, `${n2(un)} h`))),
  M.canSee("H6") ? h("button", { class: "btn small", style: "margin-top:8px", onclick: () => openReport(HR.monthlyReport(d.slice(0, 7))) }, "Monthly report to RMM") : null));
  // guards and agencies
  const cur = (() => { const l = local(Date.now()); return l.H >= 7 && l.H < 19 ? { d, sh: "day" } : { d: l.H < 7 ? y : d, sh: "night" }; })();
  const cov = HR.guardCoverage(cur.d, cur.sh);
  const ag = HR.contractors(["security", "manpower"]);
  const lastM = HR.monthOf(HR.addDays(`${d.slice(0, 7)}-01`, -1));
  root.append(card("Security & agencies", cov.length ? h("div", { class: "list" }, cov.map((x) => item(`${x.c.name} – guards ${x.present} of ${x.required} required`,
    `${HR.SHIFTS[cur.sh].label} ${cur.d}${x.names.length ? ` · ${x.names.join(", ")}` : ""}`, chip(x.present >= x.required ? "Covered" : "Short", x.present >= x.required ? "f0 good" : "bad")))) : empty("No security agency enrolled."),
  ag.length ? h("div", { class: "list", style: "margin-top:8px" }, ag.map((c) => { const fl = HR.agencyFlags(c); const ok = HR.compOk(HR.compliance(c.id, lastM));
    return item(c.name, [fl.map((f) => f.text).join(" · "), `${lastM} statutory check ${ok ? "verified" : "not verified"}`].filter(Boolean).join(" · "), chip(fl.length || !ok ? "Check" : "OK", fl.some((f) => f.level === "crit") || !ok ? "bad" : fl.length ? "fp" : "f0 good")); })) : null,
  M.canSee("H5") ? h("button", { class: "btn small", style: "margin-top:8px", onclick: () => app.go("agencies") }, "Agencies ›") : null));
  root.append(h("div", { class: "dash" }, ...root.childNodes));
}
export function hraSummaryCard(y, app) {
  y = Number(y);
  const d1 = `${y}-01-01`, d2 = HR.today() < `${y}-12-31` ? HR.today() : `${y}-12-31`;
  let days = 0, abs = 0, ot = 0;
  for (const p of HR.people({ all: true })) { const s = HR.summary(p, d1, d2); days += s.days; abs += s.absent + s.awol; ot += Object.values(s.ot).reduce((a, b) => a + b, 0); }
  const rate = days + abs ? days / (days + abs) : null;
  const c = card("HR and Admin (HRA)", h("div", { class: "ringrow" }, ring(rate || 0, rate == null ? "–" : pct(rate, 1), "attendance YTD", "--good", "--accent", 112),
    h("div", { class: "kv kpis" }, kv("Active people", String(HR.people().length)), kv("Absences + AWOL YTD", String(abs)), kv("Approved OT YTD", `${n0(ot)} h`))),
  h("button", { class: "btn small", style: "margin-top:10px", onclick: () => app.go("hra") }, "Open HRA dashboard ›"));
  c.classList.add("smdsum", "span-all");
  return c;
}

// ------------------------------------------------------------------ timekeeping (H2): encode times or tick present
const tk = { date: null, shift: "day", dept: "", loc: "", all: false, tab: "att" };
export function timekeeping(root, app) {
  if (!M.inDept("HRA")) return notIn(root);
  if (!tk.date) { const l = local(Date.now()); tk.date = HR.today(); tk.shift = l.H >= 7 && l.H < 19 ? "day" : "night"; if (l.H < 7) tk.date = HR.addDays(tk.date, -1); }
  const d = h("input", { type: "date", value: tk.date, onchange: () => { tk.date = d.value; app.refresh(); } });
  const dp = select([["", "All departments"], ...deptOpts()], tk.dept); dp.onchange = () => { tk.dept = dp.value; app.refresh(); };
  const lc = select([["", "All locations"], ...HR.LOCATIONS], tk.loc); lc.onchange = () => { tk.loc = lc.value; app.refresh(); };
  root.append(h("div", { class: "inrow shiftbar span-all" }, d, dp, lc));
  root.append(seg(Object.entries(HR.SHIFTS).map(([k, v]) => [k, v.label]), tk.shift, (k) => { tk.shift = k; app.refresh(); }));
  root.append(seg([["att", "Attendance"], ["ops", "Operator hours"]], tk.tab, (k) => { tk.tab = k; app.refresh(); }));
  if (tk.tab === "ops") return opHours(root, app);
  const locked = HR.isLocked(tk.date);
  const ed = M.canEdit("H2") && (!locked || M.canManage());
  const hol = HR.holiday(tk.date);
  const ps = HR.people({ dept: tk.dept || null, location: tk.loc || null }).filter((p) => !HR.HEADCOUNT_TYPES.includes(HR.employer(p)?.contractor_type)
    && (!p.date_hired || p.date_hired <= tk.date) && (tk.all || HR.attFor(p.id, tk.date)?.shift === tk.shift || (!HR.attFor(p.id, tk.date) && HR.CODE_SHIFT[HR.rosterCode(p, tk.date)] === tk.shift)));
  const rows = [];
  const list = h("div", { class: "list" });
  for (const p of ps) {
    const a = HR.attFor(p.id, tk.date);
    const code = HR.rosterCode(p, tk.date);
    const tick = h("input", { type: "checkbox", style: "width:22px;height:22px;min-height:0", checked: a?.att_status === "present", disabled: !ed });
    const tin = h("input", { value: HR.hhmmOf(a?.time_in), placeholder: "In HHMM", inputmode: "numeric", disabled: !ed, style: "max-width:92px" });
    const tout = h("input", { value: HR.hhmmOf(a?.time_out), placeholder: "Out HHMM", inputmode: "numeric", disabled: !ed, style: "max-width:92px" });
    const st = select([["", "—"], ...HR.STATUSES], a?.att_status || ""); st.disabled = !ed; st.style.maxWidth = "170px";
    tick.onchange = () => { st.value = tick.checked ? "present" : (st.value === "present" ? "" : st.value); };
    st.onchange = () => { tick.checked = st.value === "present"; };
    const fat = HR.fatigue(p, tk.date);
    rows.push({ p, a, tick, tin, tout, st });
    list.append(h("div", { class: "item att-row" }, h("div", { class: "row1" }, h("label", { style: "display:flex;gap:10px;align-items:center;flex:1" }, tick,
      h("span", { class: "t" }, p.full_name)), chip(code ? `Roster ${code}` : "No roster", code ? "" : "f0")),
    h("div", { class: "muted" }, [`${p.dept_code} · ${p.position}`, HR.employerName(p), a?.hours_worked != null && a.att_status === "present" ? `${a.hours_worked} h` : null,
      a?.unapproved_ot ? `${a.unapproved_ot} h OT not approved` : null, a?.source && a.source !== "tick" ? a.source : null].filter(Boolean).join(" · ")),
    fat ? h("div", { class: "bad" }, `Fatigue: ${fat}`) : null,
    h("div", { class: "inrow", style: "margin-top:6px" }, tin, tout, st)));
  }
  const head = card(null, h("div", { class: "muted" }, [`${ps.length} ${tk.all ? "people" : "rostered / recorded"} on ${HR.SHIFTS[tk.shift].label}`, hol ? `${hol.kind === "special" ? "Special" : "Regular"} holiday: ${hol.name}` : null,
    locked ? "Cut-off approved – locked" : null].filter(Boolean).join(" · ")),
  h("div", { class: "inrow", style: "margin-top:8px" },
    ed ? h("button", { class: "btn", onclick: () => { for (const r of rows) if (!r.st.value) { r.tick.checked = true; r.st.value = "present"; } } }, "Tick all present") : null,
    h("button", { class: "btn", onclick: () => { tk.all = !tk.all; app.refresh(); } }, tk.all ? "Rostered only" : "Show everyone"),
    h("button", { class: "btn", onclick: () => openReport(HR.dailyReport(tk.date, tk.shift, tk.dept || null)) }, "Daily sheet"),
    ed ? h("button", { class: "btn primary", onclick: () => saveRows(app, rows) }, "Save") : null));
  head.classList.add("span-all");
  root.append(head);
  root.append(ps.length ? list : card(null, empty(HR.people().length ? "Nobody rostered on this shift. Use Show everyone, or set rosters." : "No people enrolled: Master data → People.")));
}
async function saveRows(app, rows) {
  const todo = [], errs = [];
  for (const r of rows) {
    const status = r.st.value;
    if (!status) { if (r.a) errs.push(`${r.p.full_name}: choose a status (records are corrected, not cleared)`); continue; }
    let tin, tout;
    try { tin = HR.hhmm(r.tin.value, tk.date, tk.shift); tout = HR.hhmm(r.tout.value, tk.date, tk.shift); } catch (e) { errs.push(`${r.p.full_name}: ${e.message}`); continue; }
    if (status !== "present" && (tin || tout)) { errs.push(`${r.p.full_name}: times only for Present`); continue; }
    if (tin && tout && ms(tout) <= ms(tin)) { errs.push(`${r.p.full_name}: time out is not after time in`); continue; }
    const f = { shift: tk.shift, att_status: status, time_in: tin, time_out: tout, source: tin || tout ? "manual" : status === "present" ? "tick" : "manual" };
    const a = r.a;
    if (a && a.att_status === f.att_status && (a.time_in || null) === (f.time_in || null) && (a.time_out || null) === (f.time_out || null) && a.shift === f.shift) continue;
    todo.push({ r, f });
  }
  if (errs.length) return toast(errs.slice(0, 3).join(" · "), "bad");
  if (!todo.length) return toast("Nothing changed", "");
  let corr = null;
  if (todo.some((x) => x.r.a)) {                                      // F-016: a change to a saved record is a correction
    const res = await formSheet("Timekeeping correction (F-016)", [{ k: "corr_reason", label: "Reason (missed punch, wrong status …)", type: "textarea", req: true },
      { k: "corr_approved_by", label: "Approved by (Department Head)", req: true }], {},
    { intro: h("p", { class: "muted" }, `${todo.filter((x) => x.r.a).length} saved record(s) change. Corrections are filed within 2 working days (SOP-003 §6.3.2).`) });
    if (res?.action !== "ok") return;
    corr = res.values;
  }
  for (const { r, f } of todo) await HR.saveAtt(r.p, tk.date, r.a ? { ...f, ...corr } : f, r.a);
  toast(`${todo.length} record(s) saved`, "good");
  app.refresh(true);
}

/** Operator hours for one date and shift: the source for the operator half of the incentive scheme.
 *  Keyed here by HRA from the operators\u2019 own sheets, now that the shift line-up is off the menu. */
function opHours(root, app) {
  const ed = M.canEdit("H2") && (!HR.isLocked(tk.date) || M.canManage());
  const rows = S.live("hr_op_hours").filter((o) => o.work_date === tk.date && o.shift === tk.shift)
    .map((o) => ({ o, p: S.get("hr_person", o.person_id) }))
    .filter((x) => !tk.dept || x.p?.dept_code === tk.dept)
    .sort((a, b) => String(a.p?.full_name || "").localeCompare(String(b.p?.full_name || "")));
  const units = S.live("equipment_unit").filter((u) => u.active !== false);
  const types = [...new Set(units.map((u) => u.equip_type).filter(Boolean))].sort();
  const hours = rows.reduce((t, x) => t + (Number(x.o.hours) || 0), 0);
  const rated = rows.filter((x) => IN.rateOf("operator_hour", { equip_type: x.o.equip_type, activity: x.o.activity }, tk.date));
  const open = async (o) => {
    const res = await formSheet(o ? "Edit operator hours" : "Operator hours", [
      { k: "person_id", label: "Operator", type: "select", req: true,
        options: [["", "\u2014"], ...HR.people({ dept: tk.dept || null }).map((p) => [p.id, `${p.full_name} \u00b7 ${p.dept_code}`])] },
      { k: "unit_id", label: "Unit (optional)", type: "select",
        options: [["", "\u2014"], ...units.map((u) => [u.id, `${u.unit_no || u.id} \u00b7 ${u.equip_type || ""}`])] },
      { k: "equip_type", label: "Equipment type", type: "select", req: true, options: [["", "\u2014"], ...types.map((t) => [t, t])] },
      { k: "activity", label: "Activity", type: "select", req: true, options: [["", "\u2014"], ...P.TASKS.map(([k, l]) => [k, l])] },
      { k: "hours", label: "Operating hours", type: "number", req: true },
      { k: "remarks", label: "Remarks", type: "textarea" },
    ], o || { shift: tk.shift }, {
      intro: h("p", { class: "muted" }, `${HR.SHIFTS[tk.shift].label} on ${tk.date}. Hours keyed here replace the shift line-up for this shift when the incentive is computed.`),
      validate: (x) => {
        const errs = [];
        const hrs = Number(x.hours);
        if (!(hrs > 0) || hrs > 24) errs.push("Operating hours must be between 0 and 24.");
        const clash = S.live("hr_op_hours").find((y) => y.work_date === tk.date && y.shift === tk.shift && y.person_id === x.person_id
          && y.activity === x.activity && y.equip_type === x.equip_type && (!o || y.id !== o.id));
        if (clash) errs.push("That operator already has hours for this equipment type and activity on this shift.");
        const sum = S.live("hr_op_hours").filter((y) => y.work_date === tk.date && y.shift === tk.shift && y.person_id === x.person_id && (!o || y.id !== o.id))
          .reduce((t, y) => t + (Number(y.hours) || 0), 0);
        if (sum + hrs > 24) errs.push(`That operator would have ${n2(sum + hrs)} h on one shift.`);
        return errs;
      },
      extra: o && ed ? [{ label: "Remove", kind: "danger", value: "del" }] : [],
    });
    if (res?.action === "del") {
      if (!await confirm("Remove these hours?", `${S.get("hr_person", o.person_id)?.full_name || ""} \u00b7 ${n2(o.hours)} h. The audit trail keeps the record.`)) return;
      await M.softDelete("hr_op_hours", o);
      toast("Removed", "good");
      return app.refresh(true);
    }
    if (res?.action !== "ok") return;
    const v = res.values;
    const type = v.equip_type || S.get("equipment_unit", v.unit_id)?.equip_type || null;
    await M.save("hr_op_hours", { ...v, equip_type: type, hours: Number(v.hours), work_date: tk.date, shift: tk.shift }, o);
    toast("Saved", "good");
    app.refresh(true);
  };
  const head = card(null, h("div", { class: "muted" }, [`${rows.length} record(s)`, `${n2(hours)} operating hours`,
    rows.length && rated.length < rows.length ? `${rows.length - rated.length} with no rate enrolled` : null].filter(Boolean).join(" \u00b7 ")),
  h("div", { class: "inrow", style: "margin-top:8px" },
    ed ? h("button", { class: "btn primary", onclick: () => open(null) }, "Add hours") : null,
    h("button", { class: "btn", onclick: () => app.go("incentives") }, "Incentive summary")));
  head.classList.add("span-all");
  root.append(head);
  if (!rows.length) return root.append(card(null, empty(ed ? "No operator hours keyed for this shift. Add hours, or leave it to the shift line-up if one was filed."
    : "No operator hours keyed for this shift.")));
  const list = h("div", { class: "list" });
  for (const { o, p } of rows) {
    const r = IN.rateOf("operator_hour", { equip_type: o.equip_type, activity: o.activity }, tk.date);
    const task = P.TASKS.find((x) => x[0] === o.activity)?.[1] || o.activity || "";
    list.append(item(p?.full_name || "(person removed)",
      [`${o.equip_type || "no type"} \u00b7 ${task}`, o.unit_id ? S.get("equipment_unit", o.unit_id)?.unit_no : null, o.remarks].filter(Boolean).join(" \u00b7 "),
      h("span", {}, chip(`${n2(o.hours)} h`, ""), r ? chip(`\u20b1 ${n0(o.hours * r.rate_php)}`, "ok") : chip("No rate", "f0")),
      ed ? () => open(o) : null));
  }
  root.append(list);
}

// ------------------------------------------------------------------ rosters (H1)
const ro = { month: null, dept: "" };
export function rosters(root, app) {
  if (!M.inDept("HRA")) return notIn(root);
  if (!ro.month) ro.month = HR.monthOf(HR.addDays(HR.today(), 10));
  const m = h("input", { type: "month", value: ro.month, onchange: () => { ro.month = m.value; app.refresh(); } });
  const dp = select([["", "All departments"], ...deptOpts()], ro.dept); dp.onchange = () => { ro.dept = dp.value; app.refresh(); };
  root.append(h("div", { class: "inrow shiftbar span-all" }, m, dp));
  const ed = M.canEdit("H1");
  const ds = HR.monthDates(ro.month);
  const ps = HR.people({ dept: ro.dept || null }).filter((p) => !HR.HEADCOUNT_TYPES.includes(HR.employer(p)?.contractor_type));
  const edits = new Map();
  const CYCLE = ["D", "N", "O", "R", "L", ""];
  const cellOf = (p, d) => { const r = HR.rosterRow(p.id, ro.month); return (edits.get(p.id) || (r ? { ...(typeof r.days === "string" ? JSON.parse(r.days) : r.days) } : {}))[d.slice(8)] || ""; };
  const setCell = (p, d, c) => { const r = HR.rosterRow(p.id, ro.month); const cur = edits.get(p.id) || (r ? { ...(typeof r.days === "string" ? JSON.parse(r.days) : r.days) } : {}); if (c) cur[d.slice(8)] = c; else delete cur[d.slice(8)]; edits.set(p.id, cur); };
  const tbl = h("table", { class: "roster" }, h("tr", {}, h("th", {}, "Name"), ...ds.map((d) => h("th", { class: HR.holiday(d) ? "hol" : HR.wd(d) === 0 ? "sun" : "" }, `${Number(d.slice(8))}`, h("br"), "SMTWTFS"[HR.wd(d)]))),
    ps.map((p) => h("tr", {}, h("td", { class: "nm", onclick: ed ? () => fillSheet(app, p, ds, setCell, () => app.refresh()) : null }, `${p.full_name}`, h("div", { class: "muted" }, `${p.dept_code} · ${p.position}`)),
      ...ds.map((d) => { const td = h("td", { class: `rc c${cellOf(p, d) || "x"}` }, cellOf(p, d));
        if (ed) td.onclick = () => { const nx = CYCLE[(CYCLE.indexOf(cellOf(p, d)) + 1) % CYCLE.length]; setCell(p, d, nx); td.textContent = nx; td.className = `rc c${nx || "x"}`; saveBtn.disabled = false; };
        return td; }))));
  const issued = ps.filter((p) => HR.rosterRow(p.id, ro.month)).length;
  const saveBtn = h("button", { class: "btn primary", disabled: true, onclick: async () => {
    for (const [pid, days] of edits) { const r = HR.rosterRow(pid, ro.month); if (r) await M.save("hr_roster", { days }, r); else await M.save("hr_roster", { person_id: pid, month: ro.month, days }); }
    toast(`Roster saved for ${edits.size} person(s)`, "good"); edits.clear(); app.refresh(true);
  } }, "Save roster");
  const c = card(`Roster ${ro.month} (F-015) – ${issued} of ${ps.length} issued`, h("p", { class: "muted" },
    `Due by the 25th of the previous month (SOP-003 §6.2.1). Tap a cell to cycle D → N → O → R → L → blank; tap a name to fill a range. Blank days follow the person's default roster.`),
  h("div", { class: "tw" }, tbl), ed ? h("div", { class: "inrow", style: "margin-top:8px" }, saveBtn) : null);
  c.classList.add("span-all");
  root.append(c);
}
async function fillSheet(app, p, ds, setCell, redraw) {
  const res = await formSheet(`Fill roster · ${p.full_name}`, [{ k: "code", label: "Code", type: "choice", req: true, opts: HR.ROSTER_CODES, dflt: p.roster_default || "D" },
    { k: "from", label: "From day", type: "int", req: true, dflt: 1 }, { k: "to", label: "To day", type: "int", req: true, dflt: ds.length },
    { k: "pattern", label: "Pattern", type: "choice", req: true, opts: [["all", "Every day"], ["sun", "Sundays rest"], ["on_off", "Days on / days off"]], dflt: "all" },
    { k: "on", label: "Days on (for days on / off)", type: "int", dflt: 14 }, { k: "off", label: "Days off", type: "int", dflt: 7 }], {},
  { validate: (x) => (x.from < 1 || x.to > ds.length || x.from > x.to ? ["Day range is outside the month."] : []) });
  if (res?.action !== "ok") return;
  const x = res.values;
  for (let i = x.from; i <= x.to; i++) {
    const d = ds[i - 1];
    let c = x.code;
    if (x.pattern === "sun" && HR.wd(d) === 0) c = "R";
    if (x.pattern === "on_off" && ((i - x.from) % ((x.on || 1) + (x.off || 0))) >= (x.on || 1)) c = "R";
    setCell(p, d, c);
  }
  const r = HR.rosterRow(p.id, ro.month);
  const days = {};
  for (const d of ds) { const c0 = (r ? (typeof r.days === "string" ? JSON.parse(r.days) : r.days) : {})[d.slice(8)]; if (c0) days[d.slice(8)] = c0; }
  // apply the filled range on top of what is saved, then save at once
  for (let i = x.from; i <= x.to; i++) { const d = ds[i - 1]; let c = x.code; if (x.pattern === "sun" && HR.wd(d) === 0) c = "R";
    if (x.pattern === "on_off" && ((i - x.from) % ((x.on || 1) + (x.off || 0))) >= (x.on || 1)) c = "R"; days[d.slice(8)] = c; }
  if (r) await M.save("hr_roster", { days }, r); else await M.save("hr_roster", { person_id: p.id, month: ro.month, days });
  toast("Roster filled", "good"); app.refresh(true); void redraw;
}

// ------------------------------------------------------------------ OT, leave, balances (H3)
let olTab = "ot";
export function otleave(root, app) {
  if (!M.inDept("HRA")) return notIn(root);
  root.append(seg([["ot", "OT authorisations (F-013)"], ["leave", "Leave (F-014)"], ["bal", "Leave balances"], ["unros", "Leave outside the roster"]], olTab, (k) => { olTab = k; app.refresh(); }));
  const ed = M.canEdit("H3");
  const pn = (id) => S.get("hr_person", id)?.full_name || "?";
  if (olTab === "ot") {
    const xs = S.live("hr_ot").sort((a, b) => b.date_from.localeCompare(a.date_from));
    const ST = { draft: ["Draft", ""], filed: ["Filed – awaiting Division Manager", "fp"], div_approved: ["Division Manager approved – awaiting RMM", "fp"], approved: ["Approved", "f0 good"], rejected: ["Rejected", "bad"] };
    root.append(h("div", { class: "list" }, xs.length ? xs.map((o) => {
      const [lbl, kind] = ST[o.ot_state] || ST.draft;
      return item(`${pn(o.person_id)} · ${n2(o.hours_per_day)} h/day`,
        [`${o.date_from}${o.date_to !== o.date_from ? ` – ${o.date_to}` : ""}`, HR.SHIFTS[o.shift]?.label || o.shift, o.time_from && o.time_to ? `${o.time_from}–${o.time_to}` : null,
          o.activity || o.reason, o.emergency ? "emergency (verbal, documented next day)" : null].filter(Boolean).join(" · "),
        chip(lbl, kind), () => otSheet(app, o));
    }) : empty("No OT authorisation filed.")));
    if (ed) root.append(h("button", { class: "fab", "aria-label": "New OT authorisation", onclick: () => otSheet(app, null) }, "+"));
  } else if (olTab === "leave") {
    const xs = S.live("hr_leave").sort((a, b) => b.date_from.localeCompare(a.date_from));
    root.append(h("div", { class: "list" }, xs.length ? xs.map((l) => item(`${pn(l.person_id)} · ${HR.LEAVE_TYPES.find((t) => t[0] === l.leave_type)?.[1]}`,
      [`${l.date_from} – ${l.date_to} (${l.days} day${l.days === 1 ? "" : "s"})`, l.approved_by_name ? `approved by ${l.approved_by_name}` : "not approved", l.reason].filter(Boolean).join(" · "),
      l.leave_type === "sl" && l.days > 2 && !l.med_cert ? chip("Med. cert. needed", "bad") : null, ed ? () => leaveSheet(app, l) : null)) : empty("No leave filed.")));
    if (ed) root.append(h("button", { class: "fab", "aria-label": "File leave", onclick: () => leaveSheet(app, null) }, "+"));
  } else if (olTab === "bal") {
    const y = Number(HR.today().slice(0, 4));
    const ps = HR.people().filter((p) => !p.employer_id);
    root.append(card(`Leave credits ${y}`, ps.length ? h("div", { style: "overflow:auto" }, h("table", { class: "access cyc" },
      h("tr", {}, ...["Name", "Dept", "Scheme", "Type", "Earned", "Used", "Left", "How it was earned"].map((t) => h("th", {}, t))),
      ps.flatMap((p) => { const rows = HR.creditBalance(p, y);
        return rows.length ? rows.map((b, i) => h("tr", { class: M.canEdit("HM") ? "tap" : "", onclick: M.canEdit("HM") ? () => creditSheet(app, p, y) : null },
          h("td", {}, i ? "" : p.full_name), h("td", {}, i ? "" : p.dept_code), h("td", {}, i ? "" : (HR.tourScheme(p.tour_scheme)?.code || "—")),
          h("td", {}, b.label), h("td", {}, n2(b.earned)), h("td", {}, n2(b.used)), h("td", {}, h("b", { class: b.left < 0 ? "bad" : "" }, n2(b.left))), h("td", { class: "muted" }, b.note)))
          : [h("tr", {}, h("td", {}, p.full_name), h("td", {}, p.dept_code), h("td", {}, HR.tourScheme(p.tour_scheme)?.code || "—"), h("td", { colspan: 5, class: "muted" }, "nothing earned yet"))]; }))) : empty("No CPC direct hires enrolled."),
    h("p", { class: "muted" }, "Earned from attendance: a completed cycle (days actually worked) earns the break days of the scheme; SIL and VL come from the enrolled leave rules once the service is in. Tap a row to key a manual adjustment. Set the roster schemes and leave rules in Master data.")));
  } else {
    const [d1, d2] = HR.periodOf(HR.today());
    const m0 = `${HR.today().slice(0, 7)}-01`;
    const xs = HR.unrosteredLeave(m0, d2);
    const unpaid = xs.reduce((a, b) => a + b.unpaidDays, 0);
    root.append(card("Leave outside the roster", h("div", { class: "kv kpis" }, kv("Leave spells this month", String(xs.length)),
      kv("Working days on leave", String(xs.reduce((a, b) => a + b.days, 0))), kv("Unpaid days", h("span", { class: unpaid ? "bad" : "good" }, String(unpaid)))),
    h("p", { class: "muted", style: "margin-top:6px" }, "Only days the person was rostered to work. Statutory leave is paid as the law requires; other leave draws on earned credits and anything beyond them is unpaid."),
    xs.length ? h("button", { class: "btn", style: "margin-top:8px", onclick: () => openReport(unrosteredReport(m0, d2, xs)) }, "Report (PDF / Excel)") : null));
    root.append(h("div", { class: "list" }, xs.length ? xs.map((x) => item(`${x.p.full_name} · ${HR.LEAVE_TYPES.find((t) => t[0] === x.leave.leave_type)?.[1] || x.leave.leave_type}`,
      [`${x.from} – ${x.to}`, `${x.days} working day(s)`, x.leave.ref_no ? `F-014 ${x.leave.ref_no}` : null].filter(Boolean).join(" · "),
      chip(x.statutory ? "Paid (law)" : x.unpaidDays ? `${n2(x.unpaidDays)} unpaid` : "Paid (credits)", x.statutory ? "f0 good" : x.unpaidDays ? "bad" : "fp"),
      M.canEdit("H3") ? () => leaveSheet(app, x.leave) : null)) : empty("No leave outside the roster this month.")));
  }
}
async function otSheet(app, o) {
  const canDiv = M.isApprover() || M.canManage();                       // Division Manager / RMM / Admin
  const canRmm = M.canManage() || M.me()?.role === "rm";
  const st = o?.ot_state || "draft";
  const acts = [];
  if (o) acts.push({ label: "Print F-013", value: "print" });
  if (o && st === "draft" && M.canEdit("H3")) acts.push({ label: "File it", value: "file" });
  if (o && st === "filed" && canDiv) acts.push({ label: "Approve (Division Manager)", value: "div", kind: "good" });
  if (o && st === "div_approved" && canRmm) acts.push({ label: "Approve (RMM)", value: "rmm", kind: "good" });
  if (o && ["filed", "div_approved"].includes(st) && (canDiv || canRmm)) acts.push({ label: "Reject", value: "rej", kind: "danger" });
  const res = await formSheet(o ? `OT authorisation · ${({ draft: "Draft", filed: "Awaiting Division Manager", div_approved: "Awaiting RMM", approved: "Approved", rejected: "Rejected" })[st]}` : "New OT authorisation (F-013)",
    [{ k: "person_id", label: "Person", type: "choice", req: true, opts: personOpts() },
      { k: "date_from", label: "Date (from)", type: "date", req: true, dflt: HR.today() }, { k: "date_to", label: "Date (to)", type: "date", req: true, dflt: HR.today() },
      { k: "shift", label: "Shift", type: "choice", req: true, opts: [["day", "Day 07–19"], ["night", "Night 19–07"], ["office", "Office 07–16"]], dflt: "day" },
      { k: "time_from", label: "OT period from (HH:MM)", req: true, ph: "19:00" }, { k: "time_to", label: "OT period to (HH:MM)", req: true, ph: "22:00" },
      { k: "hours_per_day", label: "Total OT time per day (hours)", type: "float", req: true, hint: "A 12-h shift with a 1-h meal break is 3 h beyond 8" },
      { k: "activity", label: "Activity", type: "textarea", req: true, hint: "What the overtime is for" },
      { k: "filed_by", label: "Filed by (Department Head)", req: true }, { k: "filed_on", label: "Filed on", type: "date", req: true, dflt: HR.today() },
      { k: "emergency", label: "Emergency OT (verbal, documented the next working day)", type: "bool", dflt: false },
      { k: "ot_no", label: "OT no. (hard copy)", section: "Approval" },
      { k: "div_approved_by", label: "Division Manager" }, { k: "div_approved_on", label: "Approved on", type: "date" },
      { k: "rmm_approved_by", label: "Resident Mine Manager" }, { k: "rmm_approved_on", label: "Approved on", type: "date" }], o || {},
    { readOnly: !M.canEdit("H3") && !canDiv, extra: acts,
      validate: (x) => {
        const e = [];
        if (x.date_to < x.date_from) e.push("To is before From.");
        if (!(x.hours_per_day > 0 && x.hours_per_day <= 4)) e.push("OT per day must be more than 0 and at most 4 h (12-h shift limit, SOP-003 §6.1.4).");
        for (const k of ["time_from", "time_to"]) if (x[k] && !/^([01]\d|2[0-3]):[0-5]\d$/.test(x[k])) e.push(`${k === "time_from" ? "From" : "To"} must be HH:MM.`);
        return e;
      } });
  if (!res) return;
  if (res.action === "print") return openReport(otReport(o));
  const now = HR.today(), me = M.me()?.full_name || "";
  const patch = res.action === "file" ? { ot_state: "filed" }
    : res.action === "div" ? { ot_state: "div_approved", div_approved_by: o.div_approved_by || me, div_approved_on: o.div_approved_on || now }
    : res.action === "rmm" ? { ot_state: "approved", rmm_approved_by: o.rmm_approved_by || me, rmm_approved_on: o.rmm_approved_on || now, approved_by_name: o.div_approved_by || me, approved_on: now }
    : res.action === "rej" ? { ot_state: "rejected" } : null;
  if (!patch && res.action !== "ok") return;
  const r = o ? await M.save("hr_ot", { ...(res.action === "ok" ? res.values : {}), ...(patch || {}) }, o)
    : await M.save("hr_ot", { ...res.values, ot_state: "filed" });
  await recompute(r.person_id, r.date_from, r.date_to);
  toast(patch ? "OT authorisation updated" : "OT authorisation saved", "good");
  app.refresh(true);
}
/** OT approval changed: recompute the time records it covers */
async function recompute(pid, d1, d2) {
  const p = S.get("hr_person", pid);
  for (const d of HR.dates(d1, d2)) { const a = HR.attFor(pid, d); if (a && !HR.isLocked(d)) await HR.saveAtt(p, d, { shift: a.shift }, a); }
}
async function leaveSheet(app, l) {
  const res = await formSheet(l ? "Leave" : "File leave (F-014)", [{ k: "person_id", label: "Person", type: "choice", req: true, opts: personOpts() },
    { k: "leave_type", label: "Leave type", type: "choice", req: true, opts: HR.LEAVE_TYPES, dflt: "vl" }, { k: "date_from", label: "From", type: "date", req: true },
    { k: "date_to", label: "To", type: "date", req: true }, { k: "reason", label: "Reason", type: "textarea" },
    { k: "ref_no", label: "F-014 reference no. (hard copy)", section: "From the signed hard copy" },
    { k: "approved_by_name", label: "Approved by (Department Head)", req: true }, { k: "approved_on", label: "Approved on", type: "date" },
    { k: "filed_on", label: "Filed on", type: "date" }, { k: "med_cert", label: "Medical certificate submitted", type: "bool", dflt: false }], l || {},
  { validate: (x) => {
    const e = [];
    if (x.date_to < x.date_from) e.push("To is before From.");
    const p = S.get("hr_person", x.person_id);
    const days = p ? HR.dates(x.date_from, x.date_to).filter((d) => HR.rosterCode(p, d) !== "R").length : 0;
    if (x.leave_type === "sl" && days > 2 && !x.med_cert) e.push("Sick leave of more than 2 days needs a medical certificate (SOP-003 §6.5.1).");
    if (p && !p.employer_id) {
      const y = Number(x.date_from.slice(0, 4));
      const b = HR.creditBalance(p, y).find((r) => r.type === x.leave_type);
      if (b && b.earned > 0) {
        const used = b.used - (l && l.leave_type === x.leave_type ? l.days : 0);
        if (used + days > b.earned) e.push(`Exceeds the ${b.label} balance (${n2(b.earned - used)} day(s) left). File it as unpaid if that is intended.`);
      }
    }
    if (HR.dates(x.date_from, x.date_to).some((d) => HR.isLocked(d))) e.push("Part of the leave falls in an approved (locked) cut-off.");
    return e;
  } });
  if (res?.action !== "ok") return;
  await HR.saveLeave({ ...res.values, entered_by: l?.entered_by || M.me()?.full_name || null }, l);
  toast("Leave recorded – attendance marked", "good"); app.refresh(true);
}
async function creditSheet(app, p, y) {
  const types = ["break", ...HR.leaveRules().map((r) => r.leave_type), "sl"].filter((t, i, a) => a.indexOf(t) === i);
  const lbl = (t) => (t === "break" ? "Roster break" : HR.LEAVE_TYPES.find((x) => x[0] === t)?.[1] || t.toUpperCase());
  const cur = (t) => S.live("hr_leave_credit").find((c) => c.person_id === p.id && c.year === y && c.leave_type === t);
  const res = await formSheet(`Credit adjustment ${y} · ${p.full_name}`,
    [...types.map((t) => ({ k: t, label: `${lbl(t)} – days to add or take off`, type: "float" })), { k: "remarks", label: "Reason for the adjustment", type: "textarea" }],
    { ...Object.fromEntries(types.map((t) => [t, cur(t)?.days ?? null])), remarks: null },
    { hint: "What the person earns from attendance is worked out automatically. Use this only to add or take off days on top of that, e.g. a carry-over or an encashment." });
  if (res?.action !== "ok") return;
  for (const t of types) { const v = res.values[t]; if (v == null) continue; const c = cur(t);
    if (c) await M.save("hr_leave_credit", { days: v, remarks: res.values.remarks }, c);
    else await M.save("hr_leave_credit", { person_id: p.id, year: y, leave_type: t, days: v, source: "manual", remarks: res.values.remarks }); }
  toast("Adjustment saved", "good"); app.refresh(true);
}

// ------------------------------------------------------------------ cut-off and payroll time summary (H4)
const co = { start: null, key: "CPC", dept: "" };
export function cutoff(root, app) {
  if (!M.inDept("HRA")) return notIn(root);
  const ps = HR.periods(6);
  if (!co.start) co.start = HR.periodOf(HR.addDays(HR.periodOf(HR.today())[0], -1))[0];       // the period just ended
  const per = ps.find((p) => p[0] === co.start) || ps[1];
  const pick = select(ps.map(([a, b]) => [a, `${a} – ${b}`]), per[0]); pick.onchange = () => { co.start = pick.value; app.refresh(); };
  const keys = HR.payGroups();
  if (!keys.includes(co.key)) co.key = "CPC";
  const gk = select(keys.map((k) => [k, HR.payBy(k)]), co.key); gk.onchange = () => { co.key = gk.value; app.refresh(); };
  const dp = select([["", "All departments"], ...deptOpts()], co.dept); dp.onchange = () => { co.dept = dp.value; app.refresh(); };
  root.append(h("div", { class: "inrow shiftbar span-all" }, pick, gk, dp));
  const [d1, d2] = per;
  const c = HR.cutoffRow(d1);
  const rows = HR.groupRows(d1, d2, co.key, co.dept || null);
  const exc = [];
  for (const { p, s } of rows) {
    if (s.missing.length) exc.push(`${p.full_name}: ${s.missing.length} rostered day(s) not recorded (${s.missing.slice(0, 3).join(", ")}${s.missing.length > 3 ? " …" : ""})`);
    if (s.noOut.length) exc.push(`${p.full_name}: missing time-out ${s.noOut.join(", ")}`);
    if (s.unapproved) exc.push(`${p.full_name}: ${n2(s.unapproved)} h beyond 8 without OT authorisation`);
    for (const d of HR.dates(d1, d2)) { const f = HR.fatigue(p, d); if (f) exc.push(`${p.full_name} ${d}: ${f}`); }
  }
  const signs = c ? (typeof c.signoffs === "string" ? JSON.parse(c.signoffs) : c.signoffs) || {} : {};
  const depts = [...new Set(rows.map((r) => r.p.dept_code))].sort();
  const due = HR.dueOf(d2);
  const head = card(`Cut-off ${d1} – ${d2} · ${HR.payBy(co.key)}`, h("div", { class: "kv kpis" }, kv("People", String(rows.length)), kv("Exceptions", h("span", { class: exc.length ? "bad" : "good" }, String(exc.length))),
    kv("Due to FIN / agency", due), kv("Status", c?.approved_at ? h("span", { class: "good" }, `Approved & locked ${String(c.approved_at).slice(0, 10)}`) : "Open")),
  h("div", { class: "list", style: "margin-top:8px" }, depts.map((dc) => item(`Department Head sign-off – ${HR.deptName(dc)}`, signs[dc] ? `${signs[dc].name} · ${signs[dc].date}` : "not yet signed",
    chip(signs[dc] ? "Signed" : "Pending", signs[dc] ? "f0 good" : "fp"), M.canEdit("H4") && !c?.approved_at ? () => signSheet(app, d1, d2, dc, c) : null))),
  h("div", { class: "inrow", style: "margin-top:8px" }, h("button", { class: "btn", onclick: () => openReport(HR.timeSummaryReport(d1, d2, co.key, co.dept || null)) }, "Time summary F-012 (PDF / Excel)"),
    M.canSee("H4") ? h("button", { class: "btn", onclick: async () => { try { toast("Making the payroll workbook…"); const how = await PR.downloadPayroll(d1, d2, co.dept || null); if (how !== "cancelled") toast("Payroll workbook saved. Type the rates on its Rates sheet; they stay on your computer.", "good"); } catch (e) { console.error(e); toast(e.message || String(e), "bad"); } } }, "Payroll workbook (Excel)") : null,
    M.canApproveIn("H4") && !c?.approved_at ? h("button", { class: "btn primary", onclick: async () => {
      const unsigned = HR.payGroups().flatMap((k) => HR.groupRows(d1, d2, k)).map((r) => r.p.dept_code).filter((dc, i, a) => a.indexOf(dc) === i && !signs[dc]);
      if (!(await confirm("Approve and lock the cut-off", `${d1} – ${d2}: the time records of every payroll group are locked; later corrections go through an Admin.${unsigned.length ? ` Not signed yet: ${unsigned.join(", ")}.` : ""}${exc.length ? ` ${exc.length} exception(s) in this group.` : ""}`, "Approve & lock"))) return;
      const cur = HR.cutoffRow(d1);
      const f = { approved_by: M.ctx.user.id, approved_at: iso(Date.now()) };
      if (cur) await M.save("hr_cutoff", f, cur); else await M.save("hr_cutoff", { period_start: d1, period_end: d2, ...f });
      toast("Cut-off approved and locked", "good"); app.refresh(true);
    } }, "Approve & lock") : null,
    c?.approved_at && M.canManage() ? h("button", { class: "btn", onclick: async () => {
      if (!(await confirm("Unlock the cut-off", "Time records of this period can be corrected again. Approve again when done.", "Unlock", "danger"))) return;
      await M.save("hr_cutoff", { approved_at: null, approved_by: null }, c); toast("Unlocked", ""); app.refresh(true);
    } }, "Unlock") : null));
  head.classList.add("span-all");
  root.append(head);
  if (exc.length) root.append(card("Exceptions to clear before approval", h("div", { class: "list" }, exc.slice(0, 40).map((t) => h("div", { class: "muted" }, `• ${t}`)))));
  root.append(card("Time summary", rows.length ? h("div", { class: "tw" }, h("table", { class: "access cyc" },
    h("tr", {}, ...["Name", "Dept", "Days", "Abs", "AWOL", "Late min", "Hours", "ND h", "OT ord.", "OT rest/hol.", "Leave", "Not rec."].map((t) => h("th", {}, t))),
    rows.map(({ p, s }) => h("tr", {}, h("td", {}, p.full_name), h("td", {}, p.dept_code), h("td", {}, String(s.days)), h("td", {}, String(s.absent)),
      h("td", {}, h("span", { class: s.awol ? "bad" : "" }, String(s.awol))), h("td", {}, n0(s.late)), h("td", {}, h1(s.hours)), h("td", {}, h1(s.nd)), h("td", {}, h1(s.ot.ordinary)),
      h("td", {}, h1(s.ot.rest + s.ot.special + s.ot.regular)), h("td", {}, Object.entries(s.leave).map(([t, k]) => `${t.toUpperCase()} ${k}`).join(", ") || "–"),
      h("td", {}, h("span", { class: s.missing.length ? "bad" : "" }, String(s.missing.length))))))) : empty("Nobody in this payroll group.")));
}
async function signSheet(app, d1, d2, dc, c) {
  const res = await formSheet(`Sign-off ${HR.deptName(dc)}`, [{ k: "name", label: "Department Head who signed the time records", req: true }, { k: "date", label: "Signed on", type: "date", req: true, dflt: HR.today() }], {},
    { intro: h("p", { class: "muted" }, "Record the signature on the printed F-012 (SOP-003 §6.7.1).") });
  if (res?.action !== "ok") return;
  const cur = HR.cutoffRow(d1);
  const signs = { ...((cur && (typeof cur.signoffs === "string" ? JSON.parse(cur.signoffs) : cur.signoffs)) || {}), [dc]: res.values };
  if (cur) await M.save("hr_cutoff", { signoffs: signs }, cur); else await M.save("hr_cutoff", { period_start: d1, period_end: d2, signoffs: signs });
  toast("Sign-off recorded", "good"); app.refresh(true); void c;
}

// ------------------------------------------------------------------ agencies, guards, contractor headcount, incidents (H5)
const ag = { tab: "guards", date: null, shift: "day" };
export function agencies(root, app) {
  if (!M.inDept("HRA")) return notIn(root);
  root.append(seg([["guards", "Guards"], ["hc", "Contractor headcount"], ["comp", "Agencies & compliance"], ["inc", "Incidents (F-042)"]], ag.tab, (k) => { ag.tab = k; app.refresh(); }));
  const ed = M.canEdit("H5");
  if (!ag.date) { const l = local(Date.now()); ag.date = HR.today(); ag.shift = l.H >= 7 && l.H < 19 ? "day" : "night"; if (l.H < 7) ag.date = HR.addDays(ag.date, -1); }
  const bar = () => { const d = h("input", { type: "date", value: ag.date, onchange: () => { ag.date = d.value; app.refresh(); } });
    const s = select([["day", "Day 07–19"], ["night", "Night 19–07"]], ag.shift); s.onchange = () => { ag.shift = s.value; app.refresh(); };
    return h("div", { class: "inrow shiftbar span-all" }, d, s); };
  if (ag.tab === "guards") {
    root.append(bar());
    const cov = HR.guardCoverage(ag.date, ag.shift);
    root.append(h("div", { class: "list" }, cov.length ? cov.map((x) => item(`${x.c.name}: ${x.present} of ${x.required} guards`, `${x.c.posts ? `posts: ${x.c.posts} · ` : ""}${x.names.join(", ") || "none recorded"} · ${x.listed} enrolled`,
      chip(x.present >= x.required ? "Covered" : "Short", x.present >= x.required ? "f0 good" : "bad"), M.canEdit("H2") ? () => { Object.assign(tk, { date: ag.date, shift: ag.shift, dept: "", loc: "", all: false }); app.go("timekeeping"); } : null))
      : empty("No security agency: Master data → Contractors & agencies (type Security agency), then enrol the guards under People.")));
    root.append(card(null, h("p", { class: "muted" }, "Guards' attendance is recorded by HRA in Timekeeping like everyone else; required guards per shift come from the agency record (SOP-010 §6.8: 2 per shift at Marayag and RC Camp gates).")));
    return;
  }
  if (ag.tab === "hc") {
    root.append(bar());
    const xs = HR.headcounts(ag.date, ag.shift);
    const tot = xs.reduce((s, x) => s + x.headcount, 0);
    root.append(card(`Contractor headcount – ${tot} on ${ag.shift} shift`, h("div", { class: "list" }, xs.length ? xs.map((x) => item(`${S.get("contractor", x.contractor_id)?.name || "?"} · ${x.position}: ${x.headcount}`,
      x.remarks || "", null, ed ? () => hcSheet(app, x) : null)) : empty("Nothing recorded for this shift.")),
    ed ? h("div", { class: "inrow", style: "margin-top:8px" }, h("button", { class: "btn", onclick: async () => {
      const prevD = ag.shift === "day" ? HR.addDays(ag.date, -1) : ag.date, prevS = ag.shift === "day" ? "night" : "day";
      const src = HR.headcounts(prevD, prevS).length ? HR.headcounts(prevD, prevS) : HR.headcounts(HR.addDays(ag.date, -1), ag.shift);
      if (!src.length) return toast("Nothing to copy from the previous shift", "");
      for (const x of src) if (!xs.some((y) => y.contractor_id === x.contractor_id && y.position === x.position)) await M.save("hr_headcount", { work_date: ag.date, shift: ag.shift, contractor_id: x.contractor_id, position: x.position, headcount: x.headcount });
      toast("Copied – adjust the numbers", "good"); app.refresh(true);
    } }, "Copy previous shift")) : null));
    if (ed) root.append(h("button", { class: "fab", "aria-label": "Add headcount", onclick: () => hcSheet(app, null) }, "+"));
    return;
  }
  if (ag.tab === "comp") {
    const lastM = HR.monthOf(HR.addDays(`${HR.today().slice(0, 7)}-01`, -1));
    const cs = HR.contractors();
    root.append(h("div", { class: "list" }, cs.length ? cs.map((c) => { const fl = HR.agencyFlags(c); const x = HR.compliance(c.id, lastM); const needs = ["security", "manpower"].includes(c.contractor_type);
      return item(`${c.name} · ${HR.CONTRACTOR_TYPES.find((t) => t[0] === c.contractor_type)?.[1] || "type not set"}`,
        [c.licence_no ? `licence ${c.licence_no}${c.licence_until ? ` to ${c.licence_until}` : ""}` : null, c.contract_until ? `contract to ${c.contract_until}` : null,
          c.accredited_until ? `accredited to ${c.accredited_until}` : null, ...fl.map((f) => f.text), needs ? `${lastM} statutory: ${HR.compOk(x) ? "verified" : "not verified"}` : null].filter(Boolean).join(" · "),
        chip(fl.length || (needs && !HR.compOk(x)) ? "Check" : "OK", fl.some((f) => f.level === "crit") || (needs && !HR.compOk(x)) ? "bad" : fl.length ? "fp" : "f0 good"), ed && needs ? () => compSheet(app, c, lastM) : null); })
      : empty("No contractors: Master data → Contractors & agencies.")));
    root.append(card(null, h("p", { class: "muted" }, "Licence, contract and accreditation dates are kept on the contractor record (Master data). Agencies' monthly SSS / PhilHealth / Pag-IBIG remittance and wage payment are checked here (HRA-SOP-007 §6.2.3, F-032).")));
    return;
  }
  const xs = S.live("hr_incident").sort((a, b) => ms(b.occurred_at) - ms(a.occurred_at));
  root.append(h("div", { class: "list" }, xs.length ? xs.map((x) => item(`${fmt(x.occurred_at)} · ${HR.INCIDENT_KINDS.find((k) => k[0] === x.kind)?.[1]}`, [x.location, x.description, x.action_taken].filter(Boolean).join(" · "),
    chip(x.inc_state === "open" ? "Open" : "Closed", x.inc_state === "open" ? "bad" : "f0 good"), ed ? () => incSheet(app, x) : null)) : empty("No incidents.")));
  if (ed) root.append(h("button", { class: "fab", "aria-label": "Report incident", onclick: () => incSheet(app, null) }, "+"));
}
async function hcSheet(app, x) {
  const res = await formSheet(x ? "Headcount" : "Contractor headcount", [{ k: "contractor_id", label: "Contractor", type: "choice", req: true,
    opts: () => HR.contractors().filter((c) => !["security", "manpower"].includes(c.contractor_type)).map((c) => [c.id, c.name]) },
  { k: "position", label: "Position (e.g. Stevedore, Hatchman, Operator, Driver)", req: true }, { k: "headcount", label: "Headcount", type: "int", req: true }, { k: "remarks", label: "Remarks" }], x || {},
  { validate: (v) => (v.headcount < 0 ? ["Headcount cannot be negative."] : HR.headcounts(ag.date, ag.shift).some((y) => y.contractor_id === v.contractor_id && y.position === v.position && (!x || y.id !== x.id)) ? ["Already recorded – edit that line."] : []) });
  if (res?.action !== "ok") return;
  if (x) await M.save("hr_headcount", res.values, x); else await M.save("hr_headcount", { ...res.values, work_date: ag.date, shift: ag.shift });
  toast("Headcount saved", "good"); app.refresh(true);
}
async function compSheet(app, c, month) {
  const x = HR.compliance(c.id, month);
  const res = await formSheet(`${c.name} · ${month} (F-032)`, [{ k: "sss", label: "SSS contributions remitted", type: "bool" }, { k: "philhealth", label: "PhilHealth remitted", type: "bool" },
    { k: "pagibig", label: "Pag-IBIG remitted", type: "bool" }, { k: "wages", label: "Wages paid on time", type: "bool" }, { k: "thirteenth", label: "13th month pay (December)", type: "bool" },
    { k: "verified_by_name", label: "Verified by", req: true, dflt: M.me()?.full_name || "" }, { k: "notes", label: "Gaps found / proof seen", type: "textarea" }], x || {});
  if (res?.action !== "ok") return;
  if (x) await M.save("hr_compliance", res.values, x); else await M.save("hr_compliance", { ...res.values, contractor_id: c.id, month });
  toast("Compliance check saved", "good"); app.refresh(true);
}
async function incSheet(app, x) {
  const res = await formSheet(x ? "Security incident" : "Security incident report (F-042)", [{ k: "occurred_at", label: "When", type: "dt", req: true, dflt: () => iso(Date.now()) },
    { k: "location", label: "Where" }, { k: "kind", label: "Kind", type: "choice", req: true, opts: HR.INCIDENT_KINDS }, { k: "description", label: "What happened", type: "textarea", req: true },
    { k: "persons", label: "Persons involved" }, { k: "reported_by", label: "Reported by (guard / person)" }, { k: "action_taken", label: "Action taken / investigation", type: "textarea" },
    { k: "inc_state", label: "Status", type: "choice", req: true, opts: [["open", "Open"], ["closed", "Closed"]], dflt: "open" }], x || {});
  if (res?.action !== "ok") return;
  if (x) await M.save("hr_incident", res.values, x); else await M.save("hr_incident", res.values);
  toast("Incident saved", "good"); app.refresh(true);
}
export { tk as timekeepingView };
void toInput; void fromInput; void field; void sheet;

// ------------------------------------------------------------------ performance appraisal of heads (H7, SOP-005)
let apTab = "due";
export function appraisals(root, app) {
  if (!M.inDept("HRA") && !M.canSee("H7")) return notIn(root);
  const ed = M.canEdit("H7");
  root.append(seg([["due", "Heads"], ["done", "Completed appraisals"]], apTab, (k) => { apTab = k; app.refresh(); }));
  if (apTab === "done") {
    const xs = S.live("hr_appraisal").sort((a, b) => String(b.period_to).localeCompare(String(a.period_to)));
    root.append(h("div", { class: "list" }, xs.length ? xs.map((a) => {
      const p = S.get("hr_person", a.person_id);
      return item(`${p?.full_name || "?"} · ${a.period_from} to ${a.period_to}`,
        [a.position, a.overall != null ? `${n2(a.overall)} / 5 · ${AP.BAND(a.overall)}` : "not rated", a.rater ? `rated by ${a.rater}` : null].filter(Boolean).join(" · "),
        chip(a.ap_state === "final" ? "Final" : "Draft", a.ap_state === "final" ? "f0 good" : ""), () => apSheet(app, p, a));
    }) : empty("No appraisal recorded yet.")));
    return;
  }
  const hs = AP.heads();
  root.append(card("Department and division heads", hs.length ? h("table", { class: "access cyc" },
    h("tr", {}, ...["Name", "Dept", "Position", "Last appraisal", "Score", "Next due"].map((t) => h("th", {}, t))),
    hs.map((p) => {
      const last = AP.forPerson(p.id)[0];
      const due = p.date_hired ? `${Number(HR.today().slice(0, 4)) + (HR.today().slice(5) >= p.date_hired.slice(5) ? 1 : 0)}-${p.date_hired.slice(5)}` : "—";
      return h("tr", { class: ed ? "tap" : "", onclick: ed ? () => apSheet(app, p, null) : null }, h("td", {}, p.full_name), h("td", {}, p.dept_code), h("td", {}, p.position),
        h("td", {}, last ? `${last.period_from} – ${last.period_to}` : h("span", { class: "muted" }, "none")),
        h("td", {}, last?.overall != null ? h("b", { class: AP.needsPip(last.overall) ? "bad" : "" }, `${n2(last.overall)} / 5`) : "–"),
        h("td", {}, due));
    })) : empty("No heads found. A person counts as a head when the position says Manager, Superintendent, Head or OIC."),
  h("p", { class: "muted" }, "Anniversary-based for direct hires (SOP-005 §6.4). Ratings must rest on evidence: KPI results, records and observed behaviour, not personal relationships (§6.1.4).")));
}
async function apSheet(app, p, a) {
  const kpis = AP.kpisFor(p);
  const scores = a?.scores || {};
  const fields = [
    { k: "period_from", label: "Period from", type: "date", req: true, dflt: a?.period_from || `${Number(HR.today().slice(0, 4)) - 1}-${HR.today().slice(5)}` },
    { k: "period_to", label: "Period to", type: "date", req: true, dflt: a?.period_to || HR.today() },
    { k: "position", label: "Position", dflt: a?.position || p.position },
    ...AP.CRITERIA.map((c) => ({ k: `s_${c.k}`, label: `${c.label} (${c.w}%)`, type: "choice", req: true, opts: AP.SCALE.map(([v, l]) => [String(v), l]), hint: c.hint, section: "Rating (SOP-005 scale)" })),
    { k: "kpi_notes", label: `KPI results · ${p.dept_code}`, type: "textarea", section: "Evidence", hint: kpis.join(" · ") },
    { k: "strengths", label: "Strengths" }, { k: "development", label: "Development needs (feeds the training plan, SOP-006)" },
    { k: "rater", label: "Rated by", req: true, section: "Sign-off", hint: "Division Manager for a Department Head; RMM for a Division Manager" },
    { k: "reviewer", label: "Reviewed by" }, { k: "acknowledged_on", label: "Acknowledged by the employee on", type: "date" },
  ];
  const vals = { ...(a || {}), ...Object.fromEntries(AP.CRITERIA.map((c) => [`s_${c.k}`, scores[c.k] != null ? String(scores[c.k]) : null])), kpi_notes: (a?.kpis || []).join("\n") };
  const res = await formSheet(`${a ? "Appraisal" : "New appraisal"} · ${p.full_name}`, fields, vals,
    { readOnly: !M.canEdit("H7"), extra: [...(a ? [{ label: "Print", value: "print" }] : []), ...(a && a.ap_state !== "final" ? [{ label: "Mark final", value: "final", kind: "good" }] : [])] });
  if (!res) return;
  if (res.action === "print") return openReport(apReport(p, a));
  if (res.action !== "ok" && res.action !== "final") return;
  const sc = Object.fromEntries(AP.CRITERIA.map((c) => [c.k, Number(res.values[`s_${c.k}`]) || null]));
  const patch = { person_id: p.id, period_from: res.values.period_from, period_to: res.values.period_to, position: res.values.position,
    scores: sc, kpis: String(res.values.kpi_notes || "").split("\n").filter(Boolean), overall: AP.overallOf(sc),
    strengths: res.values.strengths, development: res.values.development, rater: res.values.rater, reviewer: res.values.reviewer,
    acknowledged_on: res.values.acknowledged_on, ap_state: res.action === "final" ? "final" : (a?.ap_state || "draft") };
  const row = a ? await M.save("hr_appraisal", patch, a) : await M.save("hr_appraisal", patch);
  toast(AP.needsPip(row.overall) ? "Saved – below standard: a 90-day PIP is required (SOP-005 §6.5)" : "Appraisal saved", AP.needsPip(row.overall) ? "bad" : "good");
  app.refresh(true);
}
function apReport(p, a) {
  const sc = a.scores || {};
  const rows = AP.CRITERIA.map((c) => [c.label, `${c.w}%`, sc[c.k] ?? "", AP.SCALE.find(([v]) => v === sc[c.k])?.[1].split(" – ")[1] || ""]);
  return { title: "Performance Appraisal – Department / Division Head", subtitle: `${p.full_name} · ${a.position || p.position} · ${a.period_from} to ${a.period_to}`,
    landscape: false, dept: "HR and Admin Department",
    blocks: [KV(null, [["Name", p.full_name, ""], ["Department", HR.deptName(p.dept_code), ""], ["Position", a.position || p.position, ""],
      ["Period", `${a.period_from} to ${a.period_to}`, ""], ["Overall", a.overall != null ? `${n2(a.overall)} / 5 – ${AP.BAND(a.overall)}` : "not rated", ""]]),
      Table("Rating", [Col("Criterion", 38), Col("Weight", 10, "text", "right"), Col("Score", 10, "text", "right"), Col("Band", 22)], rows),
      Table("KPI results", [Col("Evidence", 80)], (a.kpis || []).map((x) => [x])),
      `Strengths: ${a.strengths || "—"}`, `Development needs: ${a.development || "—"}`,
      AP.needsPip(a.overall) ? "Below standard: a 90-day Performance Improvement Plan is required on CPC-DIN-HRA-F-023 (SOP-005 §6.5)." : "",
      "Ratings rest on evidence — KPI results, records and observed behaviour — not on personal relationships (SOP-005 §6.1.4)."].filter(Boolean),
    signatories: [Sig("Rated by", a.rater || "", "Division Manager / RMM"), Sig("Reviewed by", a.reviewer || "", "Reviewer"), Sig("Acknowledged by", p.full_name, a.position || p.position)],
    status: a.ap_state === "final" ? "approved" : "draft", stem: `HRA_Appraisal_${p.full_name.replace(/\W+/g, "_")}_${a.period_to}` };
}

// ------------------------------------------------------------------ incentive (H8, rates restricted)
const inc = { start: null };
export function incentives(root, app) {
  if (!M.canSee("H8")) return root.append(card(null, h("div", { class: "muted" }, "Incentive rates are restricted to the HR and Admin Head, the Operations Manager and the Resident Mine Manager.")));
  const ps = HR.periods(6);
  inc.start = inc.start && ps.some((p) => p[0] === inc.start) ? inc.start : ps[0][0];   // the period running now
  const [d1, d2] = ps.find((p) => p[0] === inc.start);
  const sel = select(ps.map((p) => [p[0], `${p[0]} – ${p[1]}`]), inc.start);
  sel.onchange = () => { inc.start = sel.value; app.refresh(); };
  root.append(h("div", { class: "inrow shiftbar span-all" }, sel));
  const dr = IN.driverRows(d1, d2), op = IN.operatorRows(d1, d2), pp = IN.perPerson(d1, d2);
  const noRate = !S.live("incentive_rate").filter((r) => r.active !== false).length;
  root.append(card(`Production incentive · ${d1} to ${d2}`, h("div", { class: "kv kpis" },
    kv("People", String(pp.length)), kv("Driver trips", String(dr.reduce((a, b) => a + b.long + b.short, 0))),
    kv("Operator hours", n2(op.reduce((a, b) => a + b.hours, 0))), kv("Total", `₱ ${n2(IN.totalFor(d1, d2))}`)),
  noRate ? h("div", { class: "muted bad", style: "margin-top:6px" }, "No incentive rate enrolled yet: Master data → Incentive rates.") : null,
  h("p", { class: "muted", style: "margin-top:6px" }, `Drivers are paid per counted trip, long haul at ${IN.LONG_KM} km and over. Operators are paid on operating hours from the equipment status, at the rate for the equipment type and the task on the line-up. Enrol the haul routes under Master data so each trip gets a distance.`),
  pp.length ? h("button", { class: "btn", style: "margin-top:8px", onclick: () => openReport(incReport(d1, d2, dr, op, pp)) }, "Incentive report (PDF / Excel)") : null));
  const unr = dr.reduce((a, b) => a + b.unrated, 0);
  if (unr) root.append(card(null, h("div", { class: "muted bad" }, `${unr} trip(s) could not be rated: the haul route is not enrolled, or there is no rate for its class. They are left out of the total.`)));
  root.append(card("Drivers", dr.length ? h("table", { class: "access cyc" }, h("tr", {}, ...["Driver", "Long haul", "Short haul", "Unrated", "Amount"].map((t) => h("th", {}, t))),
    dr.map((r) => h("tr", {}, h("td", {}, r.name), h("td", {}, String(r.long)), h("td", {}, String(r.short)),
      h("td", {}, r.unrated ? h("span", { class: "bad" }, String(r.unrated)) : "0"), h("td", {}, h("b", {}, n2(r.amount)))))) : empty("No trips with a driver named in this period.")));
  root.append(card("Operators", op.length ? h("table", { class: "access cyc" }, h("tr", {}, ...["Operator", "Equipment", "Task", "Operating hours", "Amount"].map((t) => h("th", {}, t))),
    op.map((r) => h("tr", {}, h("td", {}, r.name), h("td", {}, P.EQUIP_TYPES.find((t) => t[0] === r.equip_type)?.[1] || r.equip_type), h("td", {}, r.task),
      h("td", {}, n2(r.hours)), h("td", {}, r.rated ? h("b", {}, n2(r.amount)) : h("span", { class: "bad" }, "no rate"))))) : empty("No operating hours on the line-ups in this period.")));
}
function incReport(d1, d2, dr, op, pp) {
  return { title: "Production Incentive", subtitle: `${d1} to ${d2}`, landscape: true, dept: "HR and Admin Department",
    blocks: [Table("Per person", [Col("Name", 28), Col("Employee no.", 14), Col("Trips", 10, "n0", "right"), Col("Operating hours", 14, "n1", "right"), Col("Amount (PHP)", 14, "n2", "right")],
      pp.map((r) => [r.name, r.emp_no || "", r.trips, r.hours, r.amount]), ["Total", "", pp.reduce((a, b) => a + b.trips, 0), pp.reduce((a, b) => a + b.hours, 0), pp.reduce((a, b) => a + b.amount, 0)]),
      Table("Drivers, by haul class", [Col("Driver", 28), Col("Long haul trips", 14, "n0", "right"), Col("Short haul trips", 14, "n0", "right"), Col("Unrated trips", 12, "n0", "right"), Col("Amount (PHP)", 14, "n2", "right")],
        dr.map((r) => [r.name, r.long, r.short, r.unrated, r.amount])),
      Table("Operators, by equipment and task", [Col("Operator", 24), Col("Equipment", 18), Col("Task", 18), Col("Operating hours", 14, "n1", "right"), Col("Amount (PHP)", 14, "n2", "right")],
        op.map((r) => [r.name, P.EQUIP_TYPES.find((t) => t[0] === r.equip_type)?.[1] || r.equip_type, r.task, r.hours, r.amount])),
      `Drivers: one payment per counted trip, long haul at ${IN.LONG_KM} km and over, from the enrolled haul route. Operators: operating hours from the equipment status, at the rate for the equipment type and the task on the shift line-up. Rates are held in the app and visible only to the HR and Admin Head, the Operations Manager and the Resident Mine Manager.`],
    signatories: [Sig("Prepared by", "", "HR Officer"), Sig("Checked by", "", "HR and Admin Head"), Sig("Approved by", "", "Operations Manager")],
    status: "draft", stem: `HRA_Incentive_${d1}_${d2}` };
}

// ------------------------------------------------------------------ payroll cost per cut-off (H4)
const pc = { year: null };
export function payrollCost(root, app) {
  if (!M.inDept("HRA") && !M.canSee("H4")) return notIn(root);
  const ed = M.canEdit("H4");
  const all = S.live("hr_payroll_summary");
  const years = [...new Set(all.map((r) => String(r.period_from).slice(0, 4)))].sort().reverse();
  pc.year = pc.year && years.includes(pc.year) ? pc.year : (years[0] || HR.today().slice(0, 4));
  if (years.length) {
    const sel = select(years.map((y) => [y, y]), pc.year);
    sel.onchange = () => { pc.year = sel.value; app.refresh(); };
    root.append(h("div", { class: "inrow shiftbar span-all" }, sel));
  }
  const rows = all.filter((r) => String(r.period_from).startsWith(pc.year));
  const periods = [...new Set(rows.map((r) => `${r.period_from}|${r.period_to}`))].sort();
  const depts = [...new Set(rows.map((r) => r.section))].sort();
  const cell = (sec, p) => rows.filter((r) => r.section === sec && `${r.period_from}|${r.period_to}` === p);
  const sum = (xs, k) => xs.reduce((s, r) => s + (r[k] || 0), 0);
  const total = sum(rows, "amount_php"), peak = Math.max(0, ...periods.map((p) => sum(rows.filter((r) => `${r.period_from}|${r.period_to}` === p), "amount_php")));

  root.append(card(`Payroll cost ${pc.year}`, h("div", { class: "kv kpis" },
    kv("Cut-offs recorded", String(periods.length)), kv("Total", `₱ ${n0(total)}`),
    kv("Average a cut-off", periods.length ? `₱ ${n0(total / periods.length)}` : "–"),
    kv("Highest cut-off", peak ? `₱ ${n0(peak)}` : "–")),
  h("p", { class: "muted", style: "margin-top:6px" }, "Totals by section and cut-off, as the agency bills them. No individual pay rate is held in the app."),
  rows.length ? h("button", { class: "btn", style: "margin-top:8px", onclick: () => openReport(payrollCostReport(pc.year, rows, periods, depts)) }, "Payroll cost report (PDF / Excel)") : null));

  if (ed) root.append(card("Import", ...importBar(app, "hr_payroll_summary", "One row per section and cut-off: period from, period to, section, headcount and amount. A section and cut-off already recorded is skipped.")));
  if (!rows.length) return root.append(card(null, empty("No payroll cost recorded yet. Import the agency's payroll comparison workbook above.")));

  root.append(card("By cut-off", bars(periods.map((p) => ({ label: p.slice(5, 10), value: sum(rows.filter((r) => `${r.period_from}|${r.period_to}` === p), "amount_php") })), " PHP", { height: 150 })));
  root.append(card("Section by cut-off", h("div", { style: "overflow:auto" }, h("table", { class: "grid" },
    h("thead", {}, h("tr", {}, h("th", { class: "rowhead" }, "Section"), ...periods.map((p) => h("th", {}, p.slice(5, 10).replace("-", "/"))), h("th", { class: "act" }, "Total"))),
    h("tbody", {}, ...depts.map((d) => h("tr", {}, h("td", { class: "rowhead" }, d),
        ...periods.map((p) => { const xs = cell(d, p); const a = sum(xs, "amount_php");
          return h("td", { title: xs.length ? `${sum(xs, "headcount")} people` : "" }, a ? n0(a) : h("span", { class: "muted" }, "–")); }),
        h("td", { class: "act" }, h("b", {}, n0(sum(rows.filter((r) => r.section === d), "amount_php")))))),
      h("tr", {}, h("td", { class: "rowhead" }, h("b", {}, "TOTAL")),
        ...periods.map((p) => h("td", {}, h("b", {}, n0(sum(rows.filter((r) => `${r.period_from}|${r.period_to}` === p), "amount_php"))))),
        h("td", { class: "act" }, h("b", {}, n0(total))))))),
    h("p", { class: "muted" }, "Hover a figure for the headcount behind it.")));
  root.append(h("div", { class: "dash" }, ...root.childNodes));
}
function payrollCostReport(y, rows, periods, depts) {
  const sum = (xs, k) => xs.reduce((s, r) => s + (r[k] || 0), 0);
  const body = depts.map((d) => [d, ...periods.map((p) => sum(rows.filter((r) => r.section === d && `${r.period_from}|${r.period_to}` === p), "amount_php")),
    sum(rows.filter((r) => r.section === d), "amount_php")]);
  return { title: "Payroll Cost by Cut-off", subtitle: `${y} · ${periods.length} cut-off(s) · total PHP ${n0(sum(rows, "amount_php"))}`, landscape: true, dept: "HR and Admin Department",
    blocks: [Table(null, [Col("Section", 28), ...periods.map((p) => Col(p.slice(5, 10), 11, "n0", "right")), Col("Total", 14, "n0", "right")], body,
      ["TOTAL", ...periods.map((p) => sum(rows.filter((r) => `${r.period_from}|${r.period_to}` === p), "amount_php")), sum(rows, "amount_php")]),
      "Totals as the agency bills them, by section and cut-off. Individual pay rates are not held in the app: they stay in the HRA local workbook."],
    signatories: [Sig("Prepared by", "", "HR Officer"), Sig("Checked by", "", "HR and Admin Head"), Sig("Approved by", "", "Operations Manager")],
    status: "draft", stem: `HRA_PayrollCost_${y}` };
}
