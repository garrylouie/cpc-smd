// CPC-DIN — Equipment Maintenance (EMD) and SCM fuel screens: dashboards, fleet status & SMR, work orders, PM, KPIs, fuel.
import * as S from "./store.js";
import * as M from "./model.js";
import * as P from "./mpd.js";
import * as E from "./emd.js";
import { h, sheet, toast, confirm, field, select, ring, bars, card, chip } from "./ui.js";
import { fmt, iso, ms, n0, n2, pct, monthName, local, toInput, fromInput, shiftWindow } from "./util.js";
import { formSheet } from "./forms.js";
import { openReport } from "./views2.js";

const kv = (k, v) => h("div", {}, h("span", {}, k), h("b", {}, v));
const seg = (opts, cur, on) => h("div", { class: "seg wrap", style: "margin:6px 0 10px" }, opts.map(([k, l]) => h("button", { class: cur === k ? "on" : "", onclick: () => on(k) }, l)));
const item = (title, sub, right, onclick) => h("div", { class: `item ${onclick ? "tap" : ""}`.trim(), onclick },
  h("div", { class: "row1" }, h("span", { class: "t" }, title), right || null), sub ? h("div", { class: "muted" }, sub) : null);
const empty = (t) => h("div", { class: "empty" }, t);
const userName = (id) => S.get("app_user", id)?.full_name || "";
const notIn = (root, d) => root.append(card(null, h("div", { class: "muted" }, `You are not assigned to ${d}. Ask an Admin.`)));
const ST_KIND = { operating: "f0 good", standby: "", breakdown: "bad", pm: "fp" };
const WO_KIND = { open: "bad", in_repair: "fp", for_release: "fp", released: "f0 good", cancelled: "f0" };
const typeName = (u) => P.EQUIP_TYPES.find((t) => t[0] === u.equip_type)?.[1] || u.equip_type;
const uLabel = (u) => `${u.unit_no} · ${typeName(u)} · ${P.ownerName(u)}`;
const hrs = (x) => (x == null ? "–" : `${n2(x)} h`);
const DAY = 864e5;
const thisMonth = () => { const l = local(Date.now()); return { y: l.y, m: l.m }; };
const statusText = (st) => (st ? `${E.STATE_LABEL[st.state]}${st.code ? ` – ${E.STANDBY_CODES.find((c) => c[0] === st.code)?.[1] || st.code}` : ""}` : "Not recorded");

// ------------------------------------------------------------------ EMD dashboard
export function emdHome(root, app) {
  if (!M.inDept("EMD")) return notIn(root, "Equipment Maintenance");
  const us = E.units();
  const now = us.map((u) => ({ u, st: E.statusAt(u.id), w: E.downWO(u.id) }));
  const cnt = (s) => now.filter((x) => (s ? x.st?.state === s : !x.st)).length;
  const down = now.filter((x) => x.w || E.DOWN.includes(x.st?.state));
  const c1 = card("Fleet now", h("div", { class: "kv kpis" }, kv("Units on register", String(us.length)), kv("Operating", String(cnt("operating"))),
    kv("Standby / released", String(cnt("standby"))), kv("Breakdown", h("span", { class: cnt("breakdown") ? "bad" : "good" }, String(cnt("breakdown")))),
    kv("PM", String(cnt("pm"))), kv("Not recorded", String(cnt(null)))),
    down.length ? h("div", { class: "list", style: "margin-top:8px" }, down.map(({ u, st, w }) => item(`${u.unit_no} · ${typeName(u)}`,
      [st ? `since ${fmt(st.at)}` : null, w ? `${w.wo_no} · ${w.priority} · ${E.WO_STATE_LABEL[w.wo_state]}` : null, w?.remarks ? `expected: ${w.remarks}` : null].filter(Boolean).join(" · "),
      chip(st ? E.STATE_LABEL[st.state] : "Down", "bad"), w ? () => woSheet(app, w) : null))) : null,
    h("button", { class: "btn small", style: "margin-top:8px", onclick: () => app.go("fleet") }, "Fleet status ›"));
  c1.classList.add("span-all");
  root.append(c1);
  const mt = thisMonth(), b = E.monthBounds(mt.y, mt.m);
  const cls = E.kpiByClass(b.t0, b.t1);
  root.append(card(`Physical availability MTD · ${monthName(mt.m)} ${mt.y}`, cls.length ? h("table", { class: "access cyc" },
    h("tr", {}, h("th", {}, "Class"), h("th", {}, "Units"), h("th", {}, "PA"), h("th", {}, "Target"), h("th", {}, "MTBF"), h("th", {}, "MTTR")),
    cls.map((g) => h("tr", {}, h("td", {}, E.className(g.cls)), h("td", {}, String(g.units)), h("td", {}, h("b", { class: g.pa >= g.target ? "good" : "bad" }, pct(g.pa, 1))),
      h("td", {}, pct(g.target)), h("td", {}, hrs(g.mtbf)), h("td", {}, hrs(g.mttr))))) : empty("No unit status recorded this month yet."),
    M.canSee("E5") ? h("button", { class: "btn small", style: "margin-top:8px", onclick: () => app.go("kpi") }, "KPIs & reports ›") : null));
  const open = E.workOrders().filter(E.isOpen);
  root.append(card("Work orders", h("div", { class: "kv kpis" }, kv("Open P1", h("span", { class: open.some((w) => w.priority === "P1") ? "bad" : "good" }, String(open.filter((w) => w.priority === "P1").length))),
    kv("Open P2", String(open.filter((w) => w.priority === "P2").length)), kv("Open P3", String(open.filter((w) => w.priority === "P3").length)),
    kv("For release", String(open.filter((w) => w.wo_state === "for_release").length))),
    h("button", { class: "btn small", style: "margin-top:8px", onclick: () => app.go("workorders") }, "Work orders ›")));
  const pms = us.map((u) => E.pmState(u));
  root.append(card("Preventive maintenance", h("div", { class: "kv kpis" }, kv("Due now (±10%)", String(pms.filter((p) => p.status === "due").length)),
    kv("Overdue – not dispatchable", h("span", { class: pms.some((p) => p.status === "overdue") ? "bad" : "good" }, String(pms.filter((p) => p.status === "overdue").length))),
    kv("Extended", String(pms.filter((p) => p.status === "extended").length)), kv("No interval / SMR", String(pms.filter((p) => p.status === "nodata").length))),
    h("button", { class: "btn small", style: "margin-top:8px", onclick: () => app.go("pm") }, "PM forecast ›")));
  if (M.canSee("E4")) {
    const fr = E.fuelReport(mt.y, mt.m).blocks[0].rows.slice(1);
    root.append(card("Fuel MTD", h("div", { class: "kv kpis" }, ...fr.map(([k, v, u]) => kv(k, v == null ? "–" : `${typeof v === "number" ? (u === "L/WMT" ? n2(v) : n0(v)) : v} ${u}`))),
      h("div", { class: "muted", style: "margin-top:6px" }, `${E.fuelFlags().length} unit(s) with fuel rate > 15% off baseline this week`),
      h("button", { class: "btn small", style: "margin-top:8px", onclick: () => app.go("efuel") }, "Fuel ›")));
  }
  root.append(h("div", { class: "dash" }, ...root.childNodes));
}

/** YTD card for the Dashboard summary */
export function emdSummaryCard(y, app) {
  y = Number(y);
  const t0 = Date.parse(`${y}-01-01T07:00:00+08:00`), t1 = Math.min(Date.parse(`${y + 1}-01-01T07:00:00+08:00`), Date.now());
  const cls = E.kpiByClass(t0, t1);
  const ct = cls.reduce((s, g) => s + g.ct, 0), mt = cls.reduce((s, g) => s + g.mt, 0);
  const bd = E.workOrders().filter((w) => w.kind === "breakdown" && ms(w.reported_at) >= t0 && ms(w.reported_at) < t1).length;
  const c = card("Equipment Maintenance (EMD)", h("div", { class: "ringrow" }, ring(ct ? (ct - mt) / ct : 0, ct ? pct((ct - mt) / ct, 1) : "–", "fleet PA YTD", "--good", "--accent", 112),
    h("div", { class: "kv kpis" }, kv("Breakdowns YTD", String(bd)), ...cls.map((g) => kv(`PA ${E.className(g.cls)}`, `${pct(g.pa, 1)} (target ${pct(g.target)})`)))),
    h("button", { class: "btn small", style: "margin-top:10px", onclick: () => app.go("emd") }, "Open EMD dashboard ›"));
  c.classList.add("smdsum", "span-all");
  return c;
}

// ------------------------------------------------------------------ fleet status and end-of-shift SMR (E1)
let flTab = "status";
const view = { date: null, code: null };
function shiftBar(app) {
  if (!view.date) Object.assign(view, E.shiftNow());
  const d = h("input", { type: "date", value: view.date, onchange: () => { view.date = d.value; app.refresh(); } });
  const c = select([["day", "Day 07–19"], ["night", "Night 19–07"]], view.code);
  c.onchange = () => { view.code = c.value; app.refresh(); };
  return h("div", { class: "inrow shiftbar span-all" }, d, c, h("button", { class: "btn small", onclick: () => { Object.assign(view, E.shiftNow()); app.refresh(); } }, "Now"));
}
export function fleet(root, app) {
  if (!M.inDept("EMD")) return notIn(root, "Equipment Maintenance");
  root.append(seg([["status", "Unit status"], ["smr", "End-of-shift SMR (F-002)"], ["log", "Status log"]], flTab, (k) => { flTab = k; app.refresh(); }));
  const ed = M.canEdit("E1");
  if (flTab === "smr") return smrTab(root, app, ed);
  if (flTab === "log") return logTab(root, app);
  if (ed) root.append(h("div", { class: "inrow span-all" }, h("button", { class: "btn", onclick: () => lineupOperating(app) }, "Line-up units → Operating (start of shift)")));
  const groups = [["breakdown", "Breakdown"], ["pm", "PM"], ["operating", "Operating"], ["standby", "Standby / released"], [null, "Not recorded"]];
  for (const [s, label] of groups) {
    const xs = E.units().map((u) => ({ u, st: E.statusAt(u.id) })).filter((x) => (s ? x.st?.state === s : !x.st));
    if (!xs.length) continue;
    root.append(h("div", { class: "daygroup" }, `${label} (${xs.length})`));
    root.append(h("div", { class: "list" }, xs.map(({ u, st }) => {
      const w = E.downWO(u.id), blk = !w && !E.DOWN.includes(st?.state) ? E.unitBlock(u.id) : null;
      return item(uLabel(u), [st ? `${statusText(st)} since ${fmt(st.at)}` : null, w ? `${w.wo_no} · ${w.priority}` : null, blk].filter(Boolean).join(" · "),
        chip(st ? E.STATE_LABEL[st.state] : "–", ST_KIND[st?.state] || "f0"), ed ? () => statusSheet(app, u) : null);
    })));
  }
  if (!E.units().length) root.append(card(null, empty("No units yet. Enrol them under Master data → Equipment register.")));
}

async function statusSheet(app, u) {
  const st = E.statusAt(u.id), w = E.downWO(u.id);
  const res = await formSheet(`${u.unit_no} · status`, [
    { k: "state", label: "New status", type: "choice", req: true, opts: E.STATES, dflt: st?.state === "operating" ? "standby" : "operating" },
    { k: "at", label: "From (time)", type: "dt", req: true, dflt: () => iso(Date.now()) },
    { k: "code", label: "Standby reason", type: "choice", opts: E.STANDBY_CODES.filter((c) => c[0] !== "released") },
    { k: "priority", label: "Breakdown priority", type: "choice", opts: E.PRIORITIES, dflt: "P1" }, { k: "location", label: "Breakdown location" },
    { k: "symptom", label: "Breakdown symptom / PM level", type: "textarea" }, { k: "note", label: "Note" }], {},
  { intro: h("p", { class: "muted" }, `Now: ${statusText(st)}${st ? ` since ${fmt(st.at)}` : ""}${w ? ` · ${w.wo_no} open` : ""}. A breakdown opens a work order; only EMD's release puts a down unit back (SOP-003).`),
    validate: (x) => {
      const e = [];
      if (ms(x.at) > Date.now() + 10 * 60e3) e.push("Time is in the future.");
      if (st && ms(x.at) < ms(st.at)) e.push(`Time is before the current status (${fmt(st.at)}).`);
      if ((w || E.DOWN.includes(st?.state)) && ["operating", "standby"].includes(x.state)) e.push(`${u.unit_no} is down${w ? ` on ${w.wo_no}` : ""} – EMD releases it from the work order.`);
      if (x.state === "standby" && !x.code) e.push("Choose the standby reason.");
      if (x.state === "breakdown" && !x.symptom) e.push("Describe the breakdown symptom.");
      if (x.state === "breakdown" && w) e.push(`${w.wo_no} is already open for this unit.`);
      if (x.state === "pm" && !u.pm_interval_h) e.push("No PM interval on the register for this unit.");
      return e;
    } });
  if (!res || res.action !== "ok") return;
  const x = res.values;
  if (x.state === "breakdown") {
    const wo = await E.openWorkOrder({ unit_id: u.id, kind: "breakdown", priority: x.priority || "P1", reported_at: x.at, reported_by: M.me()?.full_name || null,
      location: x.location, symptom: x.symptom });
    toast(`${u.unit_no} down · ${wo.wo_no} opened`, "good");
  } else if (x.state === "pm") {
    const pm = E.pmState(u);
    const wo = await E.openWorkOrder({ unit_id: u.id, kind: "pm", priority: "P2", reported_at: x.at, reported_by: M.me()?.full_name || null, symptom: x.symptom || `PM ${pm.level || ""} ${E.mu(u)}`,
      pm_level: pm.level || null, smr: E.smrNow(u.id) });
    toast(`${u.unit_no} on PM · ${wo.wo_no}`, "good");
  } else {
    await E.logStatus(u.id, x.state, x.at, { code: x.state === "standby" ? x.code : null, note: x.note });
    toast(`${u.unit_no}: ${E.STATE_LABEL[x.state]}`, "good");
  }
  app.refresh(true);
}

/** start of shift: every line-up unit that is not down goes Operating at the shift start (or now) */
async function lineupOperating(app) {
  const sk = E.shiftNow();
  const ids = [...new Set(P.lineupFor(sk.date, sk.code).flatMap((l) => P.J(l.units, []).map((x) => x.unit_id)).filter(Boolean))];
  if (!ids.length) return toast(`No line-up for ${P.shiftName(sk.date, sk.code)}`, "bad");
  const start = Math.max(ms(shiftWindow(sk.date, sk.code)[0]), 0);
  const todo = ids.filter((id) => { const st = E.statusAt(id); return !E.downWO(id) && !E.DOWN.includes(st?.state) && st?.state !== "operating"; });
  const skip = ids.length - todo.length;
  if (!todo.length) return toast("All line-up units are already operating or down", "");
  if (!(await confirm("Line-up units → Operating", `${todo.length} unit(s) set Operating from ${fmt(Math.max(start, ...todo.map((id) => ms(E.statusAt(id)?.at || 0))))}.${skip ? ` ${skip} skipped (down or already operating).` : ""}`, "Set Operating"))) return;
  for (const id of todo) { const st = E.statusAt(id); await E.logStatus(id, "operating", iso(Math.max(start, st ? ms(st.at) + 60e3 : start))); }
  toast(`${todo.length} unit(s) operating`, "good");
  app.refresh(true);
}

function smrTab(root, app, ed) {
  root.append(shiftBar(app));
  const us = E.units().filter((u) => u.meter_type !== "days");           // calendar-PM units have no meter to read
  if (!us.length) return root.append(empty("No units on the register."));
  const inputs = [];
  const tbl = h("table", { class: "access cyc" }, h("tr", {}, h("th", {}, "Unit"), h("th", {}, "Last reading"), h("th", {}, `Meter, end of ${view.code} shift`), h("th", {}, "Check")),
    us.map((u) => {
      const cur = E.readingFor(u.id, view.date, view.code);
      const prev = E.readings(u.id).filter((r) => r !== cur && (r.prod_date < view.date || (r.prod_date === view.date && view.code === "night" && r.shift === "day"))).pop();
      const inp = h("input", { type: "number", step: "0.1", inputmode: "decimal", value: cur?.smr ?? "", disabled: !ed, style: "max-width:120px" });
      inputs.push({ u, inp, cur, prev });
      const chk = E.smrCheck(u.id);
      return h("tr", {}, h("td", {}, u.unit_no, h("div", { class: "muted" }, E.meterName(u) + " " + E.mu(u))), h("td", {}, prev ? `${n2(prev.smr)} ${E.mu(u)} (${prev.prod_date} ${prev.shift})` : "–"), h("td", {}, inp),
        h("td", {}, cur && chk?.bad ? h("span", { class: "bad" }, chk.msg) : cur && chk ? h("span", { class: "muted" }, chk.msg) : ""));
    }));
  root.append(card(`Service meter readings · ${P.shiftName(view.date, view.code)}`, h("p", { class: "muted" }, "Read at the end of each shift through the Dispatcher (SOP-001 §6.3.1). Machines: SMR in hours. Dump trucks and service vehicles: odometer in km (the basis of their PM). Units with no meter run PM by calendar and are not listed."),
    tbl, ed ? h("button", { class: "btn primary", style: "margin-top:10px", onclick: async () => {
      const errs = [], todo = [];
      for (const { u, inp, cur, prev } of inputs) {
        if (inp.value === "") continue;
        const v = Number(inp.value);
        if (Number.isNaN(v) || v < 0) { errs.push(`${u.unit_no}: not a number`); continue; }
        if (prev && v < prev.smr) { errs.push(`${u.unit_no}: ${v} is below the last reading ${prev.smr}`); continue; }
        if (!cur || cur.smr !== v) todo.push({ u, v, cur });
      }
      if (errs.length) return toast(errs.join(" · "), "bad");
      for (const { u, v, cur } of todo) {
        if (cur) await M.save("smr_reading", { smr: v }, cur); else await M.save("smr_reading", { unit_id: u.id, prod_date: view.date, shift: view.code, smr: v });
      }
      toast(`${todo.length} reading(s) saved`, "good");
      app.refresh(true);
    } }, "Save readings") : null));
}

function logTab(root, app) {
  root.append(shiftBar(app));
  const [a, b] = shiftWindow(view.date, view.code).map(ms);
  const ev = S.live("unit_status").filter((e) => ms(e.at) >= a && ms(e.at) < b).sort((x, y) => ms(x.at) - ms(y.at));
  root.append(h("div", { class: "list" }, ev.length ? ev.map((e) => item(`${fmt(e.at, false)} · ${E.unitNo(e.unit_id)} → ${statusText(e)}`,
    [e.by_name, e.note, e.wo_id ? S.get("work_order", e.wo_id)?.wo_no : null].filter(Boolean).join(" · "), chip(E.STATE_LABEL[e.state], ST_KIND[e.state]))) : empty("No status changes this shift.")));
}

// ------------------------------------------------------------------ work orders (E2: SOP-002, -003)
let woTab = "open";
export function workorders(root, app) {
  if (!M.inDept("EMD")) return notIn(root, "Equipment Maintenance");
  root.append(seg([["open", "Open (down units)"], ["backlog", "Backlog P2/P3 (F-010)"], ["closed", "Released this month"]], woTab, (k) => { woTab = k; app.refresh(); }));
  const all = E.workOrders();
  const mt = thisMonth(), b = E.monthBounds(mt.y, mt.m);
  const xs = woTab === "open" ? all.filter((w) => E.isOpen(w) && w.kind !== "defect")
    : woTab === "backlog" ? all.filter((w) => E.isOpen(w) && w.kind === "defect")
      : all.filter((w) => w.wo_state === "released" && ms(w.released_at) >= b.t0);
  const order = { P1: 0, P2: 1, P3: 2 };
  xs.sort((x, y) => (order[x.priority] - order[y.priority]) || ms(x.reported_at) - ms(y.reported_at));
  root.append(h("div", { class: "list" }, xs.length ? xs.map((w) => woItem(app, w)) : empty(woTab === "backlog" ? "No open defects." : "Nothing here.")));
  if (M.canEdit("E2") || M.canEdit("E1")) root.append(h("button", { class: "fab", "aria-label": "New work order", onclick: () => newWoSheet(app) }, "+"));
}
function woItem(app, w) {
  const u = S.get("equipment_unit", w.unit_id);
  const down = w.released_at ? (ms(w.released_at) - ms(w.reported_at)) / 3600e3 : (Date.now() - ms(w.reported_at)) / 3600e3;
  return item(`${w.wo_no} · ${u?.unit_no || "?"} · ${E.WO_KINDS.find((k) => k[0] === w.kind)?.[1]}`,
    [`${w.priority}`, w.symptom, `${w.released_at ? "down" : "open"} ${n2(down)} h`, w.mechanics].filter(Boolean).join(" · "),
    chip(E.WO_STATE_LABEL[w.wo_state], WO_KIND[w.wo_state]), () => woSheet(app, w));
}
async function newWoSheet(app, preset = {}) {
  const res = await formSheet("New work order (F-007)", [
    { k: "unit_id", label: "Unit", type: "choice", req: true, opts: () => E.units().map((u) => [u.id, uLabel(u)]) },
    { k: "kind", label: "Type", type: "choice", req: true, opts: E.WO_KINDS.filter((k) => k[0] !== "pm"), dflt: "breakdown" },
    { k: "priority", label: "Priority", type: "choice", req: true, opts: E.PRIORITIES, dflt: "P1" },
    { k: "reported_at", label: "Reported (time)", type: "dt", req: true, dflt: () => iso(Date.now()) },
    { k: "reported_by", label: "Reported by (operator / Mine Foreman)" }, { k: "location", label: "Location" },
    { k: "symptom", label: "Symptom / defect", type: "textarea", req: true }, { k: "safety", label: "Safety-related (brakes, steering, lights, horn, alarms, seat belt, ROPS/FOPS, fire suppression)", type: "bool", dflt: false }],
  preset, { validate: (x) => {
    const e = [];
    if (ms(x.reported_at) > Date.now() + 10 * 60e3) e.push("Reported time is in the future.");
    if (x.kind === "breakdown" && E.downWO(x.unit_id)) e.push(`${E.downWO(x.unit_id).wo_no} is already open for this unit.`);
    if (x.safety && x.priority !== "P1") e.push("Safety-related defects are always P1 and the unit stays tagged out (SOP-002 §6.3.2).");
    if (x.kind === "breakdown" && x.priority === "P3") e.push("A breakdown stops the unit: P1 or P2.");
    return e;
  } });
  if (!res || res.action !== "ok") return;
  const x = res.values;
  const kind = x.safety && x.kind === "defect" ? "breakdown" : x.kind;           // safety defect: unit tagged out = down
  const wo = await E.openWorkOrder({ unit_id: x.unit_id, kind, priority: x.priority, reported_at: x.reported_at, reported_by: x.reported_by, location: x.location,
    symptom: x.symptom, remarks: x.safety ? "Safety-related – tagged out" : null });
  toast(`${wo.wo_no} opened`, "good");
  app.refresh(true);
}

export async function woSheet(app, w) {
  const u = S.get("equipment_unit", w.unit_id);
  const ed = M.canEdit("E2") && E.isOpen(w);
  const rel = M.canApproveIn("E2") && E.isOpen(w) && w.wo_state !== "open";
  const resp = w.responded_at ? (ms(w.responded_at) - ms(w.reported_at)) / 60e3 : null;
  const body = h("div", { class: "kvlist" }, ...[["Unit", u ? uLabel(u) : "?"], ["Type / priority", `${E.WO_KINDS.find((k) => k[0] === w.kind)?.[1]} · ${w.priority}`],
    ["Status", E.WO_STATE_LABEL[w.wo_state]], ["Reported", `${fmt(w.reported_at)}${w.reported_by ? ` · ${w.reported_by}` : ""}`], ["Location", w.location || "–"],
    ["Symptom", w.symptom || "–"], ["Mechanic at unit", w.responded_at ? `${fmt(w.responded_at)} (${Math.round(resp)} min${w.priority === "P1" && resp > 40 ? " – over 40 min" : ""})` : "–"],
    ["Repair", w.repair_started_at ? `${fmt(w.repair_started_at)} – ${w.repair_ended_at ? fmt(w.repair_ended_at) : "…"}` : "–"],
    ["Mechanics / labour", `${w.mechanics || "–"}${w.labour_h ? ` · ${n2(w.labour_h)} h` : ""}`], ["Parts (from SCM)", w.parts || "–"],
    ["Cause", E.CAUSES.find((c) => c[0] === w.cause_code)?.[1] || "–"], ["Work done", w.work_done || "–"], ["Expected return / notes", w.remarks || "–"],
    ...(w.kind === "pm" ? [["PM level / meter", `${w.pm_level ? `${n0(w.pm_level)} ${E.mu(S.get("equipment_unit", w.unit_id))}` : "–"} · ${w.smr != null ? n2(w.smr) : "–"}`]] : []),
    ["Released", w.released_at ? `${fmt(w.released_at)} · ${userName(w.released_by)}` : "–"]]
    .map(([k, v]) => h("div", { class: "kvr" }, h("span", {}, k), h("b", {}, v))));
  const btns = [];
  if (ed && !w.responded_at && w.kind === "breakdown") btns.push({ label: "Mechanic at unit", value: "resp" });
  if (ed && w.wo_state === "open") btns.push({ label: "Start repair", value: "start" });
  if (ed && ["open", "in_repair"].includes(w.wo_state)) btns.push({ label: w.kind === "pm" ? "PM done…" : "Repair done…", value: "done" });
  if (ed) btns.push({ label: "Expected return", value: "eta" });
  if (rel) btns.push({ label: "Release to service", kind: "primary", value: "release" });
  if (ed && w.wo_state === "open") btns.push({ label: "Cancel WO", value: "cancel" });
  btns.push({ label: "Close", value: null });
  const v = await sheet(`${w.wo_no}`, body, btns);
  if (!v) return;
  const now = iso(Date.now());
  if (v === "resp") await M.save("work_order", { responded_at: now }, w);
  if (v === "start") await M.save("work_order", { wo_state: "in_repair", repair_started_at: now, responded_at: w.responded_at || now }, w);
  if (v === "eta") {
    const r = await formSheet("Expected return", [{ k: "remarks", label: "Expected return / notes (shown on the EAR to MPD)", req: true }], { remarks: w.remarks });
    if (r?.action === "ok") await M.save("work_order", { remarks: r.values.remarks }, w);
  }
  if (v === "cancel") {
    if (!(await confirm("Cancel work order", `${w.wo_no} is cancelled${w.kind !== "defect" ? " and the unit goes back to standby" : ""}. Use only for an entry made by mistake.`, "Cancel WO", "danger"))) return;
    await M.save("work_order", { wo_state: "cancelled" }, w);
    if (w.kind !== "defect") await E.logStatus(w.unit_id, "standby", now, { code: "other", wo_id: w.id, note: "WO cancelled" });
  }
  if (v === "done") {
    const r = await formSheet(w.kind === "pm" ? "PM done (F-004)" : "Repair done (F-007)", [
      { k: "work_done", label: w.kind === "pm" ? "Service done, readings, fluids, findings" : "Work done", type: "textarea", req: true },
      ...(w.kind === "pm" ? [{ k: "smr", label: "Meter at service (SMR h / odometer km)", type: "float", req: true }, { k: "pm_level", label: "PM level (h or km)", type: "float", req: true }]
        : [{ k: "cause_code", label: "Failure cause", type: "choice", req: true, opts: E.CAUSES }]),
      { k: "mechanics", label: "Mechanics", req: true }, { k: "labour_h", label: "Labour hours", type: "float" }, { k: "parts", label: "Parts used (drawn from SCM)", type: "textarea" },
      { k: "repair_ended_at", label: "Repair ended", type: "dt", req: true, dflt: () => now }], w,
    { validate: (x) => (ms(x.repair_ended_at) < ms(w.reported_at) ? ["Repair end is before the report time."] : ms(x.repair_ended_at) > Date.now() + 10 * 60e3 ? ["Repair end is in the future."] : []) });
    if (r?.action !== "ok") return;
    await M.save("work_order", { ...r.values, wo_state: "for_release", repair_started_at: w.repair_started_at || w.reported_at }, w);
    toast(`${w.wo_no}: for release – R&M Supervisor signs F-011`, "good");
  }
  if (v === "release") {
    const boxes = E.RELEASE_CHECKS.map((t) => { const el = h("input", { type: "checkbox", style: "width:auto;min-height:0" }); return { t, el }; });
    const at = h("input", { type: "datetime-local", value: toInput(Date.now()) });
    const r = await sheet(`Release to service · ${u?.unit_no}`, h("div", {}, h("p", { class: "muted" }, "F-011: every item must pass. A unit that fails stays tagged and returns to repair."),
      ...boxes.map((b2) => h("label", { class: "field check" }, b2.el, h("span", {}, b2.t))), field("Released at", at)),
    [{ label: "Cancel", value: null }, { label: "Sign release", kind: "primary", value: "ok", check: () => {
      if (!boxes.every((b2) => b2.el.checked)) { toast("Every checklist item must pass", "bad"); return false; }
      if (!w.work_done) { toast("Record the work done first", "bad"); return false; }
      return true;
    } }]);
    if (r !== "ok") return;
    await E.releaseWO(w, fromInput(at.value) || now, Object.fromEntries(E.RELEASE_CHECKS.map((t) => [t, true])));
    toast(`${u?.unit_no} released – back on the line-up`, "good");
  }
  app.refresh(true);
}

// ------------------------------------------------------------------ PM forecast and extensions (E3: SOP-001)
let pmTab = "forecast";
export function pm(root, app) {
  if (!M.inDept("EMD")) return notIn(root, "Equipment Maintenance");
  root.append(seg([["forecast", "PM forecast (F-003)"], ["ext", "Extensions (F-006)"]], pmTab, (k) => { pmTab = k; app.refresh(); }));
  if (pmTab === "ext") return extTab(root, app);
  const rank = { overdue: 0, due: 1, extended: 2, ok: 3, nodata: 4 };
  const xs = E.units().map((u) => ({ u, p: E.pmState(u) })).sort((a, b) => (rank[a.p.status] - rank[b.p.status]) || ((b.p.ratio || 0) - (a.p.ratio || 0)));
  root.append(card("PM due ±10% of interval; at +10% the unit is not dispatched (SOP-001 §6.4)", h("table", { class: "access cyc" },
    h("tr", {}, ...["Unit", "Interval", "Last PM", "Meter now", "Used", "Next service", "Forecast", "Status"].map((t) => h("th", {}, t))),
    xs.map(({ u, p }) => h("tr", { class: "tap", onclick: () => pmSheet(app, u) }, h("td", {}, u.unit_no), h("td", {}, p.interval ? `${n0(p.interval)} ${p.mu}` : "–"),
      h("td", {}, E.at(p, p.last)), h("td", {}, E.at(p, p.now)), h("td", {}, p.ratio != null ? pct(p.ratio) : "–"),
      h("td", {}, p.due != null ? `PM ${n0(p.level)} ${p.mu} at ${E.at(p, p.due)}` : "–"), h("td", {}, p.forecast ? fmt(p.forecast).slice(0, 11) : "–"),
      h("td", {}, chip(E.PM_LABEL[p.status], E.PM_KIND[p.status])))))));
  root.append(h("button", { class: "btn", onclick: () => openReport(E.earReport()) }, "Equipment Availability Report (F-005)"));
}
async function pmSheet(app, u) {
  const p = E.pmState(u);
  const body = h("div", { class: "kvlist" }, ...[["Unit", uLabel(u)], ["Interval", p.interval ? `${n0(p.interval)} ${p.mu}` : "Not set (Master data → Equipment register)"],
    ["Last PM", p.last != null ? `${E.at(p, p.last, true)}${p.lastAt && p.mu !== "d" ? ` · ${String(p.lastAt).slice(0, 10)}` : ""}` : "–"], [E.meterName(u) + " now", p.now != null ? E.at(p, p.now, true) : "–"],
    ["Next service", p.due != null ? `PM ${n0(p.level)} ${p.mu} at ${E.at(p, p.due)} (window ${E.at(p, p.window[0])} – ${E.at(p, p.window[1])})` : "–"],
    [`Average per day`, p.avg && p.mu !== "d" ? `${n2(p.avg)} ${p.mu}` : "–"], ["Forecast date", p.forecast ? fmt(p.forecast) : "–"], ["Status", E.PM_LABEL[p.status]],
    ["Extension", p.ext ? `to ${E.at(p, p.ext.extend_to_smr, true)} (approved)` : p.pend ? `to ${E.at(p, p.pend.extend_to_smr, true)} – awaiting approval` : "–"]]
    .map(([k, v]) => h("div", { class: "kvr" }, h("span", {}, k), h("b", {}, v))));
  const can = M.canEdit("E2") || M.canEdit("E3");
  const btns = [];
  if (can && p.interval && !E.downWO(u.id)) btns.push({ label: "Start PM service", kind: "primary", value: "start" });
  if (M.canEdit("E3") && ["due", "overdue"].includes(p.status) && !p.pend && !p.ext) btns.push({ label: "Request extension", value: "ext" });
  btns.push({ label: "Close", value: null });
  const v = await sheet(`PM · ${u.unit_no}`, body, btns);
  if (v === "start") {
    const r = await formSheet(`Start PM · ${u.unit_no}`, [{ k: "at", label: "Unit in for PM (time)", type: "dt", req: true, dflt: () => iso(Date.now()) },
      ...(p.mu === "d" ? [] : [{ k: "smr", label: `Meter at service (${p.mu})`, type: "float", req: true }]), { k: "pm_level", label: `PM level (${p.mu === "d" ? "days" : p.mu})`, type: "float", req: true }, { k: "mechanics", label: "Mechanics" }],
    { smr: p.now, pm_level: p.level });
    if (r?.action !== "ok") return;
    const wo = await E.openWorkOrder({ unit_id: u.id, kind: "pm", priority: "P2", reported_at: r.values.at, reported_by: M.me()?.full_name || null,
      symptom: `PM ${n0(r.values.pm_level)} ${p.mu}`, pm_level: r.values.pm_level, smr: p.mu === "d" ? p.now : r.values.smr, mechanics: r.values.mechanics });
    toast(`${u.unit_no} on PM · ${wo.wo_no}`, "good");
  }
  if (v === "ext") {
    const r = await formSheet(`PM extension · ${u.unit_no} (F-006)`, [{ k: "extend_to_smr", label: p.mu === "d" ? "Extend the PM due date by (days)" : `Extend to meter (${p.mu})`, type: "float", req: true },
      { k: "reason", label: "Reason (parts not available, critical production need)", type: "textarea", req: true }], { extend_to_smr: p.mu === "d" ? Math.round(0.15 * p.interval) : Math.round(p.due + 0.15 * p.interval) },
    { intro: h("p", { class: "muted" }, `Due ${p.mu === "d" ? "on" : "at"} ${E.at(p, p.due, true)}; +10% = ${E.at(p, p.window[1], true)}. First extension ≤ 5% more by the EMD Superintendent; beyond that the Operations Manager. None on warranty units unless the OEM allows.`),
      validate: (x) => ((p.mu === "d" ? p.due + x.extend_to_smr : x.extend_to_smr) <= p.window[1] ? ["Extension must go past the +10% limit."] : (u.warranty_until && u.warranty_until >= iso(Date.now()).slice(0, 10)) ? ["Unit is under warranty: no extension unless the OEM allows (attach OEM approval in the reason)."].filter(() => !/OEM/i.test(x.reason || "")) : []) });
    if (r?.action !== "ok") return;
    const to = p.mu === "d" ? Math.round(p.due + r.values.extend_to_smr) : r.values.extend_to_smr;
    const pctOver = ((to - p.due) / p.interval) * 100 - 10;
    await M.save("pm_extension", { unit_id: u.id, due_smr: p.due, extend_to_smr: to, pct: Math.round(pctOver * 10) / 10, reason: r.values.reason });
    toast(`Extension requested (+${n2(pctOver)}% beyond the window)`, "good");
  }
  app.refresh(true);
}
function extTab(root, app) {
  const xs = S.live("pm_extension").sort((a, b) => ms(b.created_at) - ms(a.created_at));
  root.append(h("div", { class: "list" }, xs.length ? xs.map((x) => item(`${E.unitNo(x.unit_id)} · due ${n0(x.due_smr)} → ${E.at({ mu: E.mu(S.get("equipment_unit", x.unit_id)) }, x.extend_to_smr, true)} (+${n2(x.pct)}%)`,
    [x.reason, x.approved_at ? `approved ${fmt(x.approved_at)} · ${userName(x.approved_by)}` : x.pct > 5 ? "needs the Operations Manager (> 5%)" : "EMD Superintendent"].filter(Boolean).join(" · "),
    x.approved_at ? chip("Approved", "f0 good") : chip("Pending", "fp"), !x.approved_at && M.canApproveIn("E3") ? async () => {
      if (x.pct > 5 && !M.isApprover()) return toast("Over 5%: the Operations Manager approves this extension", "bad");
      if (!(await confirm("Approve PM extension", `${E.unitNo(x.unit_id)} may run to ${E.at({ mu: E.mu(S.get("equipment_unit", x.unit_id)) }, x.extend_to_smr, true)}.`, "Approve"))) return;
      await M.save("pm_extension", { approved_by: M.ctx.user.id, approved_at: iso(Date.now()) }, x);
      toast("Extension approved", "good"); app.refresh(true);
    } : null)) : empty("No extensions.")));
}

// ------------------------------------------------------------------ KPIs and reports (E5: SOP-008)
let kpiMonth = null;
export function kpi(root, app) {
  if (!M.inDept("EMD")) return notIn(root, "Equipment Maintenance");
  if (!kpiMonth) kpiMonth = thisMonth();
  const inp = h("input", { type: "month", value: `${kpiMonth.y}-${String(kpiMonth.m + 1).padStart(2, "0")}`, onchange: () => { const [y, m] = inp.value.split("-").map(Number); kpiMonth = { y, m: m - 1 }; app.refresh(); } });
  root.append(h("div", { class: "inrow shiftbar span-all" }, inp,
    h("button", { class: "btn small", onclick: () => openReport(E.earReport()) }, "EAR now (F-005)"),
    h("button", { class: "btn small", onclick: () => openReport(E.kpiReport(kpiMonth.y, kpiMonth.m)) }, "Monthly KPI report (F-030)"),
    M.canSee("E4") ? h("button", { class: "btn small", onclick: () => openReport(E.fuelReport(kpiMonth.y, kpiMonth.m)) }, "Monthly fuel report (F-018)") : null));
  const b = E.monthBounds(kpiMonth.y, kpiMonth.m);
  const cls = E.kpiByClass(b.t0, b.t1);
  root.append(card("By equipment class", cls.length ? h("table", { class: "access cyc" }, h("tr", {}, ...["Class", "Units", "PA", "Target", "UoA", "EU", "Breakdowns", "MTBF", "MTTR"].map((t) => h("th", {}, t))),
    cls.map((g) => h("tr", {}, h("td", {}, E.className(g.cls)), h("td", {}, String(g.units)), h("td", {}, h("b", { class: g.pa >= g.target ? "good" : "bad" }, pct(g.pa, 1))),
      h("td", {}, pct(g.target)), h("td", {}, pct(g.uoa, 1)), h("td", {}, pct(g.eu, 1)), h("td", {}, String(g.n)), h("td", {}, hrs(g.mtbf)), h("td", {}, hrs(g.mttr))))) : empty("No unit status recorded this month."),
  h("p", { class: "muted" }, "PA = AT ÷ CT · UoA = OT ÷ AT · EU = OT ÷ CT · MTBF = OT ÷ breakdowns · MTTR = breakdown h ÷ breakdowns (ORM-002). Hours before a unit's first recorded status are left out.")));
  const us = E.units().map((u) => ({ u, k: E.kpiUnit(u.id, b.t0, b.t1) })).filter((x) => x.k.ct);
  if (us.length) root.append(card("By unit", h("table", { class: "access cyc" }, h("tr", {}, ...["Unit", "CT", "MT", "ST", "OT", "PA", "BD", "MTTR"].map((t) => h("th", {}, t))),
    us.map(({ u, k }) => h("tr", {}, h("td", {}, u.unit_no), h("td", {}, n0(k.ct)), h("td", {}, n0(k.mt)), h("td", {}, n0(k.st)), h("td", {}, n0(k.ot)),
      h("td", {}, h("b", { class: k.pa >= E.paTarget(E.classOf(u)) ? "good" : "bad" }, pct(k.pa, 1))), h("td", {}, String(k.n)), h("td", {}, hrs(k.mttr)))))));
}

// ------------------------------------------------------------------ SCM dashboard
export function scmHome(root, app) {
  if (!M.inDept("SCM")) return notIn(root, "Supply Chain");
  const ts = E.tanks();
  const t1 = Date.now(), t0 = t1 - 7 * DAY;
  const daily = (E.moves(t0, t1).filter((m) => m.kind === "issue").reduce((s, m) => s + m.litres, 0)) / 7;
  const depotStock = ts.filter((t) => t.kind === "depot_tank").map((t) => E.stockNow(t.id)).filter((x) => x != null).reduce((a, b2) => a + b2, 0);
  const cover = daily ? depotStock / daily : null;
  const c = card("Fuel stock (book)", ts.length ? h("table", { class: "access cyc" }, h("tr", {}, ...["Tank / truck", "Depot", "Book stock L", "Capacity L", "Fill"].map((t) => h("th", {}, t))),
    ts.map((t) => { const sN = E.stockNow(t.id); return h("tr", {}, h("td", {}, t.name), h("td", {}, t.depot || "–"), h("td", {}, sN == null ? "no dip yet" : n0(sN)),
      h("td", {}, t.capacity_l ? n0(t.capacity_l) : "–"), h("td", {}, sN != null && t.capacity_l ? pct(sN / t.capacity_l) : "–")); })) : empty("No tanks yet: Master data → Fuel tanks & trucks."),
  h("div", { class: "kv kpis", style: "margin-top:8px" }, kv("Average issue per day (7 d)", `${n0(daily)} L`),
    kv("Days of cover (depot tanks)", h("span", { class: cover != null && cover < 10 ? "bad" : "good" }, cover == null ? "–" : `${n2(cover)} days`)), kv("Minimum", "10 days (SCM-SOP-005 §6.2.1)")));
  c.classList.add("span-all");
  root.append(c);
  const y = E.addDays(E.today(), -1);
  const rec = ts.map((t) => ({ t, r: E.recon(t.id, y) }));
  root.append(card(`Reconciliation ${y} (F-016)`, h("div", { class: "list" }, rec.map(({ t, r }) => item(t.name,
    r.variance == null ? "Dips missing (opening or next morning)" : `book ${n0(r.book)} L · dip ${n0(r.close)} L · variance ${n0(r.variance)} L (${pct(r.pct, 2)})`,
    r.variance == null ? chip("Open", "f0") : chip(r.bad ? "> 0.5%" : "OK", r.bad ? "bad" : "f0 good")))),
  h("button", { class: "btn small", style: "margin-top:8px", onclick: () => { fuTab = "depot"; app.go("fuel"); } }, "Depot & trucks ›")));
  const todayIss = E.moves(Date.parse(`${E.today()}T00:00:00+08:00`)).filter((m) => m.kind === "issue");
  root.append(card("Issues today (F-014)", h("div", { class: "kv kpis" }, kv("Issues", String(todayIss.length)), kv("Litres", n0(todayIss.reduce((s, m) => s + m.litres, 0))),
    kv("Without SMR", h("span", { class: todayIss.some((m) => m.smr == null) ? "bad" : "good" }, String(todayIss.filter((m) => m.smr == null).length)))),
  h("button", { class: "btn small", style: "margin-top:8px", onclick: () => { fuTab = "issue"; app.go("fuel"); } }, "Issues ›")));
  root.append(h("div", { class: "dash" }, ...root.childNodes));
}
export function scmSummaryCard(y, app) {
  y = Number(y);
  const t0 = Date.parse(`${y}-01-01T00:00:00+08:00`), t1 = Date.parse(`${y + 1}-01-01T00:00:00+08:00`);
  const ms_ = E.moves(t0, t1);
  const c = card("Supply Chain – fuel (SCM)", h("div", { class: "kv kpis" }, kv("Fuel received YTD", `${n0(ms_.filter((m) => m.kind === "receipt").reduce((s, m) => s + m.litres, 0))} L`),
    kv("Fuel issued YTD", `${n0(ms_.filter((m) => m.kind === "issue").reduce((s, m) => s + m.litres, 0))} L`), kv("Issues YTD", String(ms_.filter((m) => m.kind === "issue").length))),
  h("button", { class: "btn small", style: "margin-top:10px", onclick: () => app.go("scm") }, "Open SCM dashboard ›"));
  c.classList.add("smdsum", "span-all");
  return c;
}

// ------------------------------------------------------------------ fuel: SCM (route fuel) and EMD (route efuel)
let fuTab = null, fuDate = null;
export const fuel = (root, app) => fuelView(root, app, "scm");
export const efuel = (root, app) => fuelView(root, app, "emd");
function fuelView(root, app, mode) {
  if (mode === "scm" ? !M.inDept("SCM") : !M.inDept("EMD")) return notIn(root, mode === "scm" ? "Supply Chain" : "Equipment Maintenance");
  const tabs = mode === "scm" ? [["issue", "Issues (F-014)"], ["depot", "Depot & trucks"], ["rates", "Fuel rates"]]
    : [["rates", "Fuel rates"], ["own", "Contractors' own fuel"], ["issue", "Issues (F-014)"]];
  if (!tabs.some((t) => t[0] === fuTab)) fuTab = tabs[0][0];
  if (!fuDate) fuDate = E.today();
  root.append(seg(tabs, fuTab, (k) => { fuTab = k; app.refresh(); }));
  if (fuTab === "rates") return ratesTab(root, app);
  const d = h("input", { type: "date", value: fuDate, onchange: () => { fuDate = d.value; app.refresh(); } });
  root.append(h("div", { class: "inrow shiftbar span-all" }, d, h("button", { class: "btn small", onclick: () => { fuDate = E.today(); app.refresh(); } }, "Today"),
    h("button", { class: "btn small", onclick: () => { const l = local(Date.now()); openReport(E.fuelReport(Number(fuDate.slice(0, 4)) || l.y, (Number(fuDate.slice(5, 7)) || l.m + 1) - 1)); } }, "Monthly fuel report")));
  const t0 = Date.parse(`${fuDate}T00:00:00+08:00`), t1 = t0 + DAY;
  if (fuTab === "issue") {
    const xs = E.moves(t0, t1).filter((m) => m.kind === "issue");
    root.append(card(`Issues ${fuDate}: ${xs.length} · ${n0(xs.reduce((s, m) => s + m.litres, 0))} L`, h("div", { class: "list" }, xs.length ? xs.map((m) => item(`${fmt(m.moved_at, false)} · ${E.unitNo(m.unit_id)} · ${n0(m.litres)} L`,
      [S.get("fuel_tank", m.tank_id)?.name, m.smr != null ? `SMR ${n2(m.smr)}` : null, m.tender, m.operator].filter(Boolean).join(" · "),
      m.smr == null ? chip("No SMR", "bad") : null, M.canEdit("S1") ? () => issueSheet(app, m) : null)) : empty("No issues on this day."))));
    if (M.canEdit("S1")) root.append(h("button", { class: "fab", "aria-label": "New fuel issue", onclick: () => issueSheet(app, null) }, "+"));
    return;
  }
  if (fuTab === "own") {
    const xs = E.moves(Date.parse(`${fuDate.slice(0, 8)}01T00:00:00+08:00`), t1).filter((m) => m.kind === "own");
    root.append(card(`Contractors' own fuel – ${fuDate.slice(0, 7)} (kept out of CPC fuel rates and stock)`, h("div", { class: "list" }, xs.length ? xs.map((m) => item(`${fmt(m.moved_at)} · ${E.unitNo(m.unit_id)} · ${n0(m.litres)} L`,
      [P.ownerName(S.get("equipment_unit", m.unit_id)), m.smr != null ? `SMR ${n2(m.smr)}` : null, m.ref].filter(Boolean).join(" · "), null, M.canEdit("E4") ? () => ownSheet(app, m) : null)) : empty("Nothing logged this month."))));
    if (M.canEdit("E4")) root.append(h("button", { class: "fab", "aria-label": "Log contractor's own fuel", onclick: () => ownSheet(app, null) }, "+"));
    return;
  }
  // depot & trucks: per tank reconciliation for the day, dips, receipts and truck fills
  const ed = M.canEdit("S1");
  if (ed) root.append(h("div", { class: "inrow span-all" }, h("button", { class: "btn", onclick: () => dipSheet(app) }, "Enter dips (F-013)"),
    h("button", { class: "btn", onclick: () => receiptSheet(app) }, "Bulk receipt (F-012)"), h("button", { class: "btn", onclick: () => fillSheet(app) }, "Fuel truck fill")));
  const ts = E.tanks();
  if (!ts.length) root.append(card(null, empty("No tanks yet: Master data → Fuel tanks & trucks.")));
  for (const t of ts) {
    const r = E.recon(t.id, fuDate);
    root.append(card(`${t.name} · ${E.TANK_KINDS.find((k) => k[0] === t.kind)?.[1]}${t.depot ? ` · ${t.depot}` : ""}`, h("div", { class: "kv kpis" },
      kv("Opening dip", r.open == null ? "–" : `${n0(r.open)} L`), kv("In", `${n0(r.inL)} L`), kv("Out", `${n0(r.outL)} L`), kv("Book closing", r.book == null ? "–" : `${n0(r.book)} L`),
      kv("Next-morning dip", r.close == null ? "–" : `${n0(r.close)} L`),
      kv("Variance", r.variance == null ? "–" : h("span", { class: r.bad ? "bad" : "good" }, `${n0(r.variance)} L (${pct(r.pct, 2)})`))),
    r.bad ? h("p", { class: "bad" }, "Above 0.5%: re-dip, check meters and missing issue records; if unresolved report to the EMD Superintendent and OM next morning (SOP-004 §6.6.2).") : null));
  }
  const xs = E.moves(t0, t1).filter((m) => ["receipt", "fill"].includes(m.kind));
  if (xs.length) root.append(card("Receipts and truck fills", h("div", { class: "list" }, xs.map((m) => item(`${fmt(m.moved_at, false)} · ${E.MOVE_KINDS.find((k) => k[0] === m.kind)?.[1]} · ${n0(m.litres)} L`,
    m.kind === "fill" ? `${S.get("fuel_tank", m.tank_id)?.name} → ${S.get("fuel_tank", m.to_tank_id)?.name}${m.seal_no ? ` · seals ${m.seal_no}` : ""}` : `${S.get("fuel_tank", m.tank_id)?.name}${m.ref ? ` · ${m.ref}` : ""}`)))));
}

function ratesTab(root, app) {
  const end = Date.now(), t0 = end - 7 * DAY;
  const rows = E.units().map((u) => ({ u, r: E.fuelRate(u.id, t0, end), b: E.baseline(u, end) })).filter((x) => x.r.litres || x.r.ot);
  root.append(card("Fuel rate – last 7 days (SOP-004 §6.8.1: > 15% from baseline is checked)", rows.length ? h("table", { class: "access cyc" },
    h("tr", {}, ...["Unit", "Owner", "Litres", "OT h", "L/h", "Baseline", "Var"].map((t) => h("th", {}, t))),
    rows.map(({ u, r, b }) => { const d = r.lph && b?.lph ? (r.lph - b.lph) / b.lph : null;
      return h("tr", {}, h("td", {}, u.unit_no), h("td", {}, P.ownerName(u)), h("td", {}, n0(r.litres)), h("td", {}, n2(r.ot)), h("td", {}, r.lph ? n2(r.lph) : "–"),
        h("td", {}, b ? `${n2(b.lph)} (${b.src})` : "–"), h("td", {}, d == null ? "–" : h("b", { class: Math.abs(d) > 0.15 ? "bad" : "good" }, pct(d, 1)))); })) : empty("No fuel or operating hours in the last 7 days.")));
  const mt = thisMonth(), b = E.monthBounds(mt.y, mt.m);
  const pw = E.litresPerWmt(b.d1, E.today());
  root.append(card("Company fuel per WMT MTD", h("div", { class: "kv kpis" }, kv("CPC fuel to CPC units", `${n0(pw.litres)} L`), kv("WMT by CPC trucks", n0(pw.wmt)),
    kv("L/WMT", pw.lpw == null ? "–" : n2(pw.lpw))), h("p", { class: "muted" }, "Contractor fuel and contractor tonnage are left out (SOP-004 §6.4.3, §6.8.2).")));
}

async function issueSheet(app, m) {
  const trucks = E.tanks().filter((t) => ["fuel_truck", "pump"].includes(t.kind));
  const res = await formSheet(m ? "Fuel issue" : "New fuel issue (F-014)", [
    { k: "moved_at", label: "Time", type: "dt", req: true, dflt: () => iso(Date.now()) },
    { k: "tank_id", label: "From (fuel truck / depot pump)", type: "choice", req: true, opts: trucks.map((t) => [t.id, E.tankLabel(t)]) },
    { k: "unit_id", label: "Unit", type: "choice", req: true, opts: () => E.units().map((u) => [u.id, uLabel(u)]) },
    { k: "smr", label: "SMR / odometer", type: "float" }, { k: "meter_before", label: "Meter before", type: "float" }, { k: "meter_after", label: "Meter after", type: "float" },
    { k: "litres", label: "Litres issued", type: "float", req: true }, { k: "tender", label: "Fuel tender", dflt: M.me()?.full_name || "" },
    { k: "operator", label: "Operator / driver (signed)", req: true }, { k: "remarks", label: "Remarks" }], m || {},
  { validate: (x) => {
    const e = [];
    const u = S.get("equipment_unit", x.unit_id);
    if (u && E.isContractor(u) && !u.cpc_fuel) e.push(`${u.unit_no} is a contractor unit not on CPC fuel – needs the OM's written authorisation (SOP-004 §6.3.2).`);
    if (!(x.litres > 0)) e.push("Litres must be more than 0.");
    if (x.meter_before != null && x.meter_after != null) {
      if (x.meter_after < x.meter_before) e.push("Meter after is below meter before.");
      else if (Math.abs(x.meter_after - x.meter_before - (x.litres || 0)) > 1) e.push(`Meters give ${n2(x.meter_after - x.meter_before)} L, not ${n2(x.litres)} L.`);
    }
    const last = E.smrNow(x.unit_id);
    if (x.smr != null && last != null && x.smr < last - 0.5) e.push(`SMR ${x.smr} is below the last reading ${last}.`);
    if (ms(x.moved_at) > Date.now() + 10 * 60e3) e.push("Time is in the future.");
    return e;
  } });
  if (!res || res.action !== "ok") return;
  const x = res.values;
  if (m) await M.save("fuel_move", x, m); else await M.save("fuel_move", { ...x, kind: "issue" });
  toast(`${n0(x.litres)} L to ${E.unitNo(x.unit_id)}${x.smr == null ? " – SMR missing: follow up with the Dispatcher" : ""}`, x.smr == null ? "" : "good");
  app.refresh(true);
}
async function ownSheet(app, m) {
  const res = await formSheet("Contractor's own fuel", [{ k: "moved_at", label: "Time", type: "dt", req: true, dflt: () => iso(Date.now()) },
    { k: "unit_id", label: "Contractor unit", type: "choice", req: true, opts: () => E.units().filter(E.isContractor).map((u) => [u.id, uLabel(u)]) },
    { k: "litres", label: "Litres", type: "float", req: true }, { k: "smr", label: "SMR", type: "float" }, { k: "ref", label: "Contractor's fuel log ref." },
    { k: "remarks", label: "Remarks" }], m || {}, { validate: (x) => (x.litres > 0 ? [] : ["Litres must be more than 0."]) });
  if (!res || res.action !== "ok") return;
  if (m) await M.save("fuel_move", res.values, m); else await M.save("fuel_move", { ...res.values, kind: "own" });
  toast("Logged", "good"); app.refresh(true);
}
async function dipSheet(app) {
  const ts = E.tanks();
  const rows = ts.map((t) => { const cur = E.dipOf(t.id, fuDate); const el = h("input", { type: "number", step: "1", value: cur?.dip_l ?? "", style: "max-width:140px" }); return { t, cur, el }; });
  const v = await sheet(`Morning dips · ${fuDate} (F-013)`, h("div", {}, h("p", { class: "muted" }, "Every tank before issues start; fuel trucks by dip or meter at the start of the day."),
    ...rows.map((r) => field(`${r.t.name}${r.t.depot ? ` · ${r.t.depot}` : ""} (L)`, r.el))), [{ label: "Cancel", value: null }, { label: "Save dips", kind: "primary", value: "ok" }]);
  if (v !== "ok") return;
  let k = 0;
  for (const r of rows) {
    if (r.el.value === "") continue;
    const val = Number(r.el.value);
    if (r.cur) { if (r.cur.dip_l !== val) { await M.save("fuel_dip", { dip_l: val }, r.cur); k++; } } else { await M.save("fuel_dip", { tank_id: r.t.id, dip_date: fuDate, dip_l: val }); k++; }
  }
  toast(`${k} dip(s) saved`, "good"); app.refresh(true);
}
async function receiptSheet(app) {
  const res = await formSheet("Bulk fuel receipt (SCM-F-012)", [{ k: "moved_at", label: "Discharge completed", type: "dt", req: true, dflt: () => iso(Date.now()) },
    { k: "tank_id", label: "Receiving tank", type: "choice", req: true, opts: E.tanks("depot_tank").map((t) => [t.id, E.tankLabel(t)]) },
    { k: "meter_before", label: "Shore dip before (L)", type: "float", req: true }, { k: "meter_after", label: "Shore dip after 30 min settling (L)", type: "float", req: true },
    { k: "ref", label: "Tanker vessel / DR no.", req: true }, { k: "remarks", label: "Vessel figure / sample kept (1 L, 30 days)", type: "textarea" }], {},
  { validate: (x) => (x.meter_after > x.meter_before ? [] : ["Dip after must be above dip before."]) });
  if (!res || res.action !== "ok") return;
  const x = res.values;
  await M.save("fuel_move", { ...x, kind: "receipt", litres: x.meter_after - x.meter_before });
  toast(`${n0(x.meter_after - x.meter_before)} L received`, "good"); app.refresh(true);
}
async function fillSheet(app) {
  const res = await formSheet("Fuel truck fill at the depot", [{ k: "moved_at", label: "Time", type: "dt", req: true, dflt: () => iso(Date.now()) },
    { k: "tank_id", label: "From (depot tank / pump)", type: "choice", req: true, opts: E.tanks().filter((t) => t.kind !== "fuel_truck").map((t) => [t.id, E.tankLabel(t)]) },
    { k: "to_tank_id", label: "Fuel truck", type: "choice", req: true, opts: E.tanks("fuel_truck").map((t) => [t.id, E.tankLabel(t)]) },
    { k: "meter_before", label: "Depot meter before", type: "float" }, { k: "meter_after", label: "Depot meter after", type: "float" },
    { k: "litres", label: "Litres", type: "float", req: true }, { k: "seal_no", label: "Seal nos. (opened / closed)" }, { k: "tender", label: "Fuel tender", dflt: M.me()?.full_name || "" }], {},
  { validate: (x) => (x.litres > 0 ? (x.meter_before != null && x.meter_after != null && Math.abs(x.meter_after - x.meter_before - x.litres) > 1 ? ["Meters do not match the litres."] : []) : ["Litres must be more than 0."]) });
  if (!res || res.action !== "ok") return;
  await M.save("fuel_move", { ...res.values, kind: "fill" });
  toast("Fill recorded", "good"); app.refresh(true);
}
