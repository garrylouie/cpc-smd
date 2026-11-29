// CPC-DIN — HR and Admin screens: dashboard, timekeeping (encode or tick), rosters, OT & leave, cut-off & payroll summary,
// agencies (guards, contractor headcount, compliance, incidents). All attendance is recorded by HRA (timekeepers / HR Officer).
import * as S from "./store.js";
import * as M from "./model.js";
import * as HR from "./hra.js";
import * as PR from "./payroll.js";
import { h, sheet, toast, confirm, field, select, ring, card, chip } from "./ui.js";
import { fmt, iso, ms, n0, n2, pct, local, toInput, fromInput } from "./util.js";
import { formSheet } from "./forms.js";
import { openReport } from "./views2.js";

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
  // headcount by department and employer
  const all = HR.people();
  const depts = [...new Set(all.map((p) => p.dept_code))].sort();
  const grp = (p) => (!p.employer_id ? "cpc" : HR.isGuard(p) ? "guard" : HR.HEADCOUNT_TYPES.includes(HR.employer(p)?.contractor_type) ? "hc" : "agency");
  root.append(card("Headcount (active)", depts.length ? h("table", { class: "access cyc" }, h("tr", {}, ...["Department", "CPC", "Agency", "Guards", "Total"].map((t) => h("th", {}, t))),
    depts.map((dc) => { const xs = all.filter((p) => p.dept_code === dc); const k = (g) => String(xs.filter((p) => grp(p) === g).length);
      return h("tr", {}, h("td", {}, HR.deptName(dc)), h("td", {}, k("cpc")), h("td", {}, k("agency")), h("td", {}, k("guard")), h("td", {}, h("b", {}, String(xs.length)))); })) : empty("No people enrolled yet: Master data → People.")));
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
const tk = { date: null, shift: "day", dept: "", loc: "", all: false };
export function timekeeping(root, app) {
  if (!M.inDept("HRA")) return notIn(root);
  if (!tk.date) { const l = local(Date.now()); tk.date = HR.today(); tk.shift = l.H >= 7 && l.H < 19 ? "day" : "night"; if (l.H < 7) tk.date = HR.addDays(tk.date, -1); }
  const d = h("input", { type: "date", value: tk.date, onchange: () => { tk.date = d.value; app.refresh(); } });
  const dp = select([["", "All departments"], ...deptOpts()], tk.dept); dp.onchange = () => { tk.dept = dp.value; app.refresh(); };
  const lc = select([["", "All locations"], ...HR.LOCATIONS], tk.loc); lc.onchange = () => { tk.loc = lc.value; app.refresh(); };
  root.append(h("div", { class: "inrow shiftbar span-all" }, d, dp, lc));
  root.append(seg(Object.entries(HR.SHIFTS).map(([k, v]) => [k, v.label]), tk.shift, (k) => { tk.shift = k; app.refresh(); }));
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
  root.append(seg([["ot", "OT authorisations (F-013)"], ["leave", "Leave (F-014)"], ["bal", "Leave balances"]], olTab, (k) => { olTab = k; app.refresh(); }));
  const ed = M.canEdit("H3");
  const pn = (id) => S.get("hr_person", id)?.full_name || "?";
  if (olTab === "ot") {
    const xs = S.live("hr_ot").sort((a, b) => b.date_from.localeCompare(a.date_from));
    root.append(h("div", { class: "list" }, xs.length ? xs.map((o) => item(`${pn(o.person_id)} · ${o.hours_per_day} h/day`, [`${o.date_from}${o.date_to !== o.date_from ? ` – ${o.date_to}` : ""}`,
      o.reason, `approved by ${o.approved_by_name}`, o.emergency ? "emergency (verbal, documented next day)" : null].filter(Boolean).join(" · "), null, ed ? () => otSheet(app, o) : null)) : empty("No OT authorisations.")));
    if (ed) root.append(h("button", { class: "fab", "aria-label": "New OT authorisation", onclick: () => otSheet(app, null) }, "+"));
  } else if (olTab === "leave") {
    const xs = S.live("hr_leave").sort((a, b) => b.date_from.localeCompare(a.date_from));
    root.append(h("div", { class: "list" }, xs.length ? xs.map((l) => item(`${pn(l.person_id)} · ${HR.LEAVE_TYPES.find((t) => t[0] === l.leave_type)?.[1]}`,
      [`${l.date_from} – ${l.date_to} (${l.days} day${l.days === 1 ? "" : "s"})`, l.approved_by_name ? `approved by ${l.approved_by_name}` : "not approved", l.reason].filter(Boolean).join(" · "),
      l.leave_type === "sl" && l.days > 2 && !l.med_cert ? chip("Med. cert. needed", "bad") : null, ed ? () => leaveSheet(app, l) : null)) : empty("No leave filed.")));
    if (ed) root.append(h("button", { class: "fab", "aria-label": "File leave", onclick: () => leaveSheet(app, null) }, "+"));
  } else {
    const y = Number(HR.today().slice(0, 4));
    const types = ["sil", "vl", "sl"];
    root.append(card(`Leave balances ${y}`, h("table", { class: "access cyc" }, h("tr", {}, h("th", {}, "Name"), ...types.map((t) => h("th", {}, `${t.toUpperCase()} credit / used / left`))),
      HR.people().filter((p) => !p.employer_id).map((p) => h("tr", { class: M.canEdit("HM") ? "tap" : "", onclick: M.canEdit("HM") ? () => creditSheet(app, p, y) : null }, h("td", {}, p.full_name),
        ...types.map((t) => { const c = HR.leaveCredit(p.id, y, t), u = HR.leaveUsed(p.id, y, t); return h("td", {}, `${n2(c)} / ${n2(u)} / `, h("b", { class: c - u < 0 ? "bad" : "" }, n2(c - u))); })))),
    h("p", { class: "muted" }, "CPC direct hires. SIL 5 days a year after 1 year of service (Labor Code Art. 95); VL / SL per Head Office policy. PGR workers per PGR policy. Tap a name to set credits.")));
  }
}
async function otSheet(app, o) {
  const res = await formSheet(o ? "OT authorisation" : "New OT authorisation (F-013)", [{ k: "person_id", label: "Person", type: "choice", req: true, opts: personOpts() },
    { k: "date_from", label: "From", type: "date", req: true, dflt: HR.today() }, { k: "date_to", label: "To", type: "date", req: true, dflt: HR.today() },
    { k: "hours_per_day", label: "Approved OT hours per day", type: "float", req: true, hint: "A 12-h shift with a 1-h meal break is 3 h beyond 8" },
    { k: "reason", label: "Reason", type: "textarea", req: true }, { k: "approved_by_name", label: "Approved by (Department Head)", req: true },
    { k: "approved_on", label: "Approved on", type: "date", req: true, dflt: HR.today() }, { k: "emergency", label: "Emergency OT (verbal, documented next working day)", type: "bool", dflt: false }], o || {},
  { validate: (x) => { const e = []; if (x.date_to < x.date_from) e.push("To is before From."); if (!(x.hours_per_day > 0 && x.hours_per_day <= 4)) e.push("OT per day must be more than 0 and at most 4 h (12-h shift limit)."); if (!x.emergency && x.approved_on > x.date_from) e.push("OT is approved before it is worked; tick Emergency if it was verbal."); return e; } });
  if (res?.action !== "ok") return;
  const r = o ? await M.save("hr_ot", res.values, o) : await M.save("hr_ot", res.values);
  await recompute(r.person_id, r.date_from, r.date_to);
  toast("OT authorisation saved", "good"); app.refresh(true);
}
/** OT approval changed: recompute the time records it covers */
async function recompute(pid, d1, d2) {
  const p = S.get("hr_person", pid);
  for (const d of HR.dates(d1, d2)) { const a = HR.attFor(pid, d); if (a && !HR.isLocked(d)) await HR.saveAtt(p, d, { shift: a.shift }, a); }
}
async function leaveSheet(app, l) {
  const res = await formSheet(l ? "Leave" : "File leave (F-014)", [{ k: "person_id", label: "Person", type: "choice", req: true, opts: personOpts() },
    { k: "leave_type", label: "Leave type", type: "choice", req: true, opts: HR.LEAVE_TYPES, dflt: "vl" }, { k: "date_from", label: "From", type: "date", req: true },
    { k: "date_to", label: "To", type: "date", req: true }, { k: "reason", label: "Reason", type: "textarea" }, { k: "approved_by_name", label: "Approved by (Department Head)", req: true },
    { k: "med_cert", label: "Medical certificate submitted", type: "bool", dflt: false }], l || {},
  { validate: (x) => {
    const e = [];
    if (x.date_to < x.date_from) e.push("To is before From.");
    const p = S.get("hr_person", x.person_id);
    const days = p ? HR.dates(x.date_from, x.date_to).filter((d) => HR.rosterCode(p, d) !== "R").length : 0;
    if (x.leave_type === "sl" && days > 2 && !x.med_cert) e.push("Sick leave of more than 2 days needs a medical certificate (SOP-003 §6.5.1).");
    if (p && !p.employer_id && ["sil", "vl", "sl"].includes(x.leave_type)) {
      const y = Number(x.date_from.slice(0, 4)), cr = HR.leaveCredit(p.id, y, x.leave_type);
      const used = HR.leaveUsed(p.id, y, x.leave_type) - (l && l.leave_type === x.leave_type ? l.days : 0);
      if (cr && used + days > cr) e.push(`Exceeds the ${x.leave_type.toUpperCase()} balance (${n2(cr - used)} day(s) left).`);
    }
    if (HR.dates(x.date_from, x.date_to).some((d) => HR.isLocked(d))) e.push("Part of the leave falls in an approved (locked) cut-off.");
    return e;
  } });
  if (res?.action !== "ok") return;
  await HR.saveLeave(res.values, l);
  toast("Leave filed – attendance marked", "good"); app.refresh(true);
}
async function creditSheet(app, p, y) {
  const cur = (t) => S.live("hr_leave_credit").find((c) => c.person_id === p.id && c.year === y && c.leave_type === t);
  const res = await formSheet(`Leave credits ${y} · ${p.full_name}`, ["sil", "vl", "sl"].map((t) => ({ k: t, label: `${t.toUpperCase()} days`, type: "float" })),
    Object.fromEntries(["sil", "vl", "sl"].map((t) => [t, cur(t)?.days ?? null])));
  if (res?.action !== "ok") return;
  for (const t of ["sil", "vl", "sl"]) { const v = res.values[t]; if (v == null) continue; const c = cur(t);
    if (c) await M.save("hr_leave_credit", { days: v }, c); else await M.save("hr_leave_credit", { person_id: p.id, year: y, leave_type: t, days: v }); }
  toast("Credits saved", "good"); app.refresh(true);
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
