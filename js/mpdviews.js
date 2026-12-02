// CPC-DIN — Mine Production screens: dashboard, shift line-up & log, trip tickets, stockyard, production (MPTS in CPC-DIN).
import * as S from "./store.js";
import * as M from "./model.js";
import * as P from "./mpd.js";
import * as E from "./emd.js";
import { h, sheet, toast, confirm, field, select, ring, bars, card, chip, isWide } from "./ui.js";
import { fmt, fmtDay, iso, ms, n0, n2, pct, monthName, local } from "./util.js";
import { formSheet } from "./forms.js";
import { openReport } from "./views2.js";
import { psum } from "./reports.js";
import { importBar } from "./imports.js";

const kv = (k, v) => h("div", {}, h("span", {}, k), h("b", {}, v));
const seg = (opts, cur, on) => h("div", { class: "seg wrap", style: "margin:6px 0 10px" }, opts.map(([k, l]) => h("button", { class: cur === k ? "on" : "", onclick: () => on(k) }, l)));
const item = (title, sub, right, onclick) => h("div", { class: `item ${onclick ? "tap" : ""}`.trim(), onclick },
  h("div", { class: "row1" }, h("span", { class: "t" }, title), right || null), sub ? h("div", { class: "muted" }, sub) : null);
const empty = (t) => h("div", { class: "empty" }, t);
const STATE_KIND = { BUILDING: "", "FOR SAMPLING": "fp", ASSAYED: "f0 good", RECLAIMING: "fp", DEPLETED: "f0" };
const TK_KIND = { loaded: "fp", received: "", misroute: "bad", void: "f0" };
const TK_LABEL = { loaded: "In transit", received: "Received", misroute: "Misroute", void: "Void" };
const users = (pred) => S.all("app_user").filter((u) => u.active && pred(u)).sort((a, b) => a.full_name.localeCompare(b.full_name));
const userName = (id) => S.get("app_user", id)?.full_name || "";
const notMpd = (root) => { root.append(card(null, h("div", { class: "muted" }, "You are not assigned to Mine Production. Ask an Admin."))); };

// ------------------------------------------------------------------ shift picker shared by the MPD screens
const view = { date: null, code: null };
function shiftBar(app) {
  if (!view.date) Object.assign(view, { date: P.shiftNow().date, code: P.shiftNow().code });
  const d = h("input", { type: "date", value: view.date, onchange: () => { view.date = d.value; app.refresh(); } });
  const c = select([["day", "Day 07–19"], ["night", "Night 19–07"]], view.code);
  c.onchange = () => { view.code = c.value; app.refresh(); };
  const now = h("button", { class: "btn small", onclick: () => { Object.assign(view, { date: P.shiftNow().date, code: P.shiftNow().code }); app.refresh(); } }, "Now");
  return h("div", { class: "inrow shiftbar span-all" }, d, c, now,
    P.isLocked(view.date, view.code) ? chip("Shift locked", "f0") : null);
}

// ------------------------------------------------------------------ dashboard
export function mpdHome(root, app) {
  if (!M.inDept("MPD")) return notMpd(root);
  const date = P.shiftNow().date;
  const k = P.kpis(date);
  const comp = k.plan.wmt ? k.mtd.oreWmt / k.plan.wmt : null;
  const sk = P.shiftNow();
  const rec = P.reconcile(sk.date, sk.code);
  const lu = P.lineupFor(sk.date, sk.code);
  const nowC = card(`Now · ${P.shiftName(sk.date, sk.code)}`, h("div", { class: "kv kpis" },
    kv("Line-up", lu.length ? (lu.every((l) => l.posted_at) ? "Posted" : "Not posted") : "None"),
    kv("Tickets this shift", `${rec.issued} (${rec.transit} in transit)`), kv("Misroutes this shift", String(rec.misroute)),
    kv("Ore this shift", `${n0(P.pitOutput(rec.tickets).oreWmt)} WMT`), kv("Waste this shift", `${n0(P.pitOutput(rec.tickets).wasteWmt)} WMT`)));
  nowC.classList.add("span-all");
  root.append(nowC);
  const c = card(`Month to date · ${monthName(Number(date.slice(5, 7)) - 1)} ${date.slice(0, 4)}`, h("div", { class: "ringrow" },
    ring(comp ?? 0, comp == null ? "–" : pct(comp), "ore vs line-up plan", "--good", "--accent", 112),
    h("div", { class: "kv kpis" }, kv("Ore today", `${n0(k.day.oreWmt)} WMT`), kv("Ore MTD", `${n0(k.mtd.oreWmt)} WMT`), kv("Ore YTD", `${n0(k.ytd.oreWmt)} WMT`),
      kv("Waste MTD", `${n0(k.mtd.wasteWmt)} WMT`), kv("Stripping ratio MTD", k.mtd.oreWmt ? n2(k.mtd.wasteWmt / k.mtd.oreWmt) : "–"), kv("Plan MTD (line-ups)", k.plan.wmt ? `${n0(k.plan.wmt)} WMT` : "–"),
      kv("Misroutes MTD", h("span", { class: k.misroutes ? "bad" : "good" }, String(k.misroutes))), kv("Shifts locked MTD", String(k.locked)),
      kv("Rain / TARP holds MTD", String(k.rainHolds)))));
  c.classList.add("span-all");
  root.append(c);
  const days = Object.keys(k.byDay).sort();
  root.append(card("Ore from pits per day (WMT)", bars(days.map((d) => ({ label: d.slice(8), value: k.byDay[d] })), " WMT", { height: 140, empty: "No ore tickets this month yet" })));
  const cls = Object.entries(k.clsMtd).sort((a, b) => b[1].wmt - a[1].wmt);
  root.append(card("Ore by class MTD (WMT)", bars(cls.map(([c2, v]) => ({ label: c2.replace("Limo ", "L-"), value: v.wmt })), " WMT", { height: 140, empty: "No ore tickets this month yet" })));
  const cyc = P.cycleSummary(P.ticketsBetween(k.mStart, date), "route").filter((r) => r.cycle != null).slice(0, 8);
  root.append(card("Ave cycle time by route MTD", cyc.length ? h("table", { class: "access cyc" }, h("tr", {}, h("th", {}, "Route"), h("th", {}, "Trips"), h("th", {}, "Ave travel"), h("th", {}, "Ave cycle")),
    cyc.map((r) => h("tr", {}, h("td", {}, r.key), h("td", {}, String(r.trips)), h("td", {}, mins(r.travel)), h("td", {}, h("b", {}, mins(r.cycle)))))) : empty("No cycles yet this month."),
    h("button", { class: "btn small", style: "margin-top:8px", onclick: () => { tkTab = "cycle"; app.go("tickets"); } }, "Cycle times ›")));
  const byState = {};
  for (const { p, bal } of k.inv) { const key = `${p.yard === "port" ? "Port" : "Mine"} SY · ${p.pile_state}`; byState[key] = (byState[key] || 0) + bal; }
  root.append(card("Stockyard inventory (book WMT)", Object.keys(byState).length ? h("div", { class: "kv kpis" },
    Object.entries(byState).sort().map(([s, w]) => kv(s, `${n0(w)} WMT`))) : empty("No piles yet"),
    h("button", { class: "btn small", style: "margin-top:8px", onclick: () => app.go("stockyard") }, "Open stockyard ›")));
  root.append(h("div", { class: "dash" }, ...root.childNodes));
}

/** YTD card for the Dashboard summary */
export function summaryCard(y, app) {
  const today = P.shiftNow().date;
  const end = String(y) === today.slice(0, 4) ? today : `${y}-12-31`;
  const ts = P.ticketsBetween(`${y}-01-01`, end);
  const po = P.pitOutput(ts);
  const cls = P.production(ts.filter((t) => t.source_kind !== "pile")).cls;
  const byM = Array(12).fill(0);
  for (const t of ts.filter((x) => P.counted(x) && x.source_kind !== "pile" && ["ore", "lowgrade"].includes(x.material))) byM[Number(t.prod_date.slice(5, 7)) - 1] += t.wmt || 0;
  const plan = P.planOf(S.live("shift_lineup").filter((l) => l.prod_date >= `${y}-01-01` && l.prod_date <= end));
  const c = card("Mine Production (MPD)", h("div", { class: "ringrow" },
    ring(plan.wmt ? po.oreWmt / plan.wmt : 0, plan.wmt ? pct(po.oreWmt / plan.wmt) : "–", "ore vs plan", "--good", "--accent", 112),
    h("div", { class: "kv kpis" }, kv("Ore from pits", `${n0(po.oreWmt)} WMT`), kv("Waste", `${n0(po.wasteWmt)} WMT`),
      kv("Ore trips", n0(po.oreTrips)), kv("Waste trips", n0(po.wasteTrips)), kv("Ore classes", String(Object.keys(cls).length)))),
    h("button", { class: "btn small", style: "margin-top:10px", onclick: () => app.go("mpd") }, "Open MPD dashboard ›"));
  c.classList.add("smdsum", "span-all");
  c.append(h("div", { class: "smdchart" }, h("div", { class: "fl" }, "Ore from pits per month (WMT)"),
    bars(byM.map((v, m) => ({ label: monthName(m), value: v })), " WMT", { height: 140, empty: "No ore tickets this year" })));
  return c;
}

// ------------------------------------------------------------------ shift line-up and shift log (SOP-001, F-001, F-002)
let luTab = "lineup";
export function lineup(root, app) {
  if (!M.inDept("MPD")) return notMpd(root);
  root.append(shiftBar(app));
  root.append(seg([["lineup", "Line-up (F-001)"], ["log", "Shift log (F-002)"]], luTab, (k) => { luTab = k; app.refresh(); }));
  const ed = M.canEdit("P1");
  if (luTab === "log") return shiftLog(root, app, ed);
  const ls = P.lineupFor(view.date, view.code);
  if (!ls.length) root.append(card(null, empty(ed ? "No line-up for this shift yet. Due by D-1 17:00 (SOP-001 §6.3)." : "No line-up for this shift yet.")));
  for (const l of ls) {
    const us = P.J(l.units, []);
    const plan = P.planOf([l]);
    const tpl = P.trucksPerLoader(l);
    root.append(h("div", { class: "list" }, item(`${P.areaName(l.area_id) || "All areas"} · ${us.length} units`,
      [`Foreman ${userName(l.foreman_id) || "–"}`, plan.wmt ? `${n0(plan.wmt)} WMT` : null, plan.waste ? `${n0(plan.waste)} WMT waste` : null,
        tpl != null ? `${n2(tpl)} trucks per loader` : null].filter(Boolean).join(" · "),
      l.posted_at ? chip("Posted", "f0 good") : chip("Not posted", "fp"), () => lineupSheet(app, l))));
  }
  if (ed) root.append(h("button", { class: "fab", "aria-label": "New line-up", onclick: () => lineupSheet(app, null) }, "+"));
}

function rowsEditor(cols, rowsIn, editable) {
  const box = h("div", { class: "rowsed" });
  const head = h("div", { class: "re-head" }, cols.map((c) => h("span", { style: `flex:${c.w || 1}` }, c.label)));
  const list = h("div", {});
  const rws = [];
  const addRow = (v = {}) => {
    const ins = cols.map((c) => {
      let el;
      if (c.opts) { el = select([["", "—"], ...(typeof c.opts === "function" ? c.opts() : c.opts)], v[c.k] ?? ""); }
      else el = h("input", { type: c.num ? "number" : "text", inputmode: c.num ? "decimal" : undefined, value: v[c.k] ?? "", placeholder: c.ph || "" });
      el.disabled = !editable;
      el.style.flex = String(c.w || 1);
      el.dataset.k = c.k;
      return el;
    });
    const rm = editable ? h("button", { class: "btn small", type: "button", onclick: () => { line.remove(); rws.splice(rws.indexOf(ins), 1); } }, "✕") : null;
    const line = h("div", { class: "re-row" }, ins, rm);
    rws.push(ins);
    list.append(line);
  };
  for (const r of rowsIn) addRow(r);
  if (!rowsIn.length && editable) addRow();
  box.append(head, list, editable ? h("button", { class: "btn small", type: "button", onclick: () => addRow() }, "+ Add row") : null);
  return { el: box, read: () => rws.map((ins) => Object.fromEntries(ins.map((el, i) => [cols[i].k, cols[i].num ? (el.value === "" ? null : Number(el.value)) : (el.value || null)])))
    .filter((r) => Object.values(r).some((x) => x != null && x !== "")) };
}

async function lineupSheet(app, l) {
  const ed = M.canEdit("P1") && (!l || M.canChange(l));
  const area = select([["", "All tenements"], ...P.areas().map((a) => [a.id, a.name])], l?.area_id || "");
  const fm = select([["", "—"], ...users((u) => ["mine_foreman", "mpd_superintendent"].includes(u.role)).map((u) => [u.id, u.full_name])], l?.foreman_id || "");
  area.disabled = fm.disabled = !ed;
  const unitsEd = rowsEditor([
    { k: "unit_id", label: "Unit", w: 1.4, opts: () => P.units().map((u) => [u.id, `${u.unit_no} ${P.EQUIP_TYPES.find((t) => t[0] === u.equip_type)?.[1] || ""} · ${P.ownerName(u)}${E.unitBlock(u.id) ? " – NOT RELEASED" : ""}`]) },
    { k: "operator", label: "Operator", w: 1.2 }, { k: "block_id", label: "Block / face", w: 1, opts: () => P.blocks().map((b) => [b.id, P.blockLabel(b)]) },
    { k: "task", label: "Task", w: 1, opts: P.TASKS }, { k: "destination", label: "Destination", w: 1 },
    { k: "target_wmt", label: "Target ore WMT", w: 0.7, num: true }, { k: "target_waste_wmt", label: "Target waste WMT", w: 0.7, num: true }], P.J(l?.units, []), ed);
  const tb = P.J(l?.toolbox, {});
  const tbF = [["time_started", "Toolbox started (06:30 / 18:30)"], ["targets", "Targets (WMT by ore class and waste)"], ["faces", "Faces and mining areas"],
    ["hazards", "Hazards discussed"], ["roads", "Haul road and dump conditions"], ["tarp", "TARP status (rainfall / geotech)"], ["other", "Other instructions"]]
    .map(([k2, lbl]) => { const el = h("input", { type: "text", value: tb[k2] || "", disabled: !ed }); return { k: k2, el, f: field(lbl, el) }; });
  const attEd = rowsEditor([{ k: "name", label: "Name", w: 1.5 }, { k: "position", label: "Position", w: 1.2 }, { k: "company", label: "Company / contractor", w: 1.2 }],
    P.J(l?.attendance, []), ed);
  const body = h("div", {}, h("div", { class: "inrow" }, field("Tenement", area), field("Mine Foreman", fm)),
    h("div", { class: "fl" }, "A. Units (only EMD-released units; match factor 0.9–1.1)"), unitsEd.el,
    h("details", { open: !!l }, h("summary", { class: "fl" }, "B. Toolbox meeting"), tbF.map((x) => x.f)),
    h("details", {}, h("summary", { class: "fl" }, "C. Attendance (Company and contractor crews)"), attEd.el));
  const btns = ed ? [{ label: "Cancel", value: null }, ...(l && !l.posted_at ? [{ label: "Post line-up", value: "post" }] : []), { label: "Save", kind: "primary", value: "ok" }]
    : [{ label: "Close", value: null }];
  const v = await sheet(l ? `Line-up · ${P.shiftName(l.prod_date, l.shift)}` : `New line-up · ${P.shiftName(view.date, view.code)}`, body, btns, { width: 980 });
  if (!v) return;
  const rec = { area_id: area.value || null, foreman_id: fm.value || null, units: unitsEd.read(), attendance: attEd.read(),
    toolbox: Object.fromEntries(tbF.map((x) => [x.k, x.el.value || null])) };
  if (rec.units.some((u) => !u.unit_id)) return toast("Choose the unit on each line", "bad");
  const dup = rec.units.map((u) => u.unit_id).filter((x, i, a) => a.indexOf(x) !== i);
  if (dup.length) return toast(`${S.get("equipment_unit", dup[0])?.unit_no} is on two lines`, "bad");
  const before = new Set(P.J(l?.units, []).map((u) => u.unit_id));           // EMD-SOP-003: only released units go on the line-up
  const blocked = rec.units.filter((u) => !before.has(u.unit_id)).map((u) => [u.unit_id, E.unitBlock(u.unit_id)]).filter(([, why]) => why);
  if (blocked.length) return toast(blocked.map(([id, why]) => `${S.get("equipment_unit", id)?.unit_no}: ${why}`).join(" · "), "bad");
  if (v === "post") rec.posted_at = iso(Date.now());
  if (l) await M.save("shift_lineup", rec, l);
  else await M.save("shift_lineup", { ...rec, prod_date: view.date, shift: view.code });
  toast(v === "post" ? "Line-up posted" : "Line-up saved", "good");
  app.refresh(true);
}

function shiftLog(root, app, ed) {
  const ls = S.live("shift_log").filter((l) => l.prod_date === view.date && l.shift === view.code).sort((a, b) => ms(b.log_time) - ms(a.log_time));
  root.append(h("div", { class: "list" }, ls.length ? ls.map((l) => item(`${fmt(l.log_time, false)} · ${P.LOG_KINDS.find((k) => k[0] === l.kind)?.[1] || l.kind}`,
    [l.unit_area, l.description, l.rain_1h_mm != null ? `1-h ${l.rain_1h_mm} mm` : null, l.rain_24h_mm != null ? `24-h ${l.rain_24h_mm} mm` : null].filter(Boolean).join(" · "),
    l.tarp_level ? chip(`TARP ${l.tarp_level}`, l.tarp_level === "normal" ? "f0" : "bad") : null, () => logSheet(app, l))) : empty("No entries this shift.")));
  if (ed) root.append(h("button", { class: "fab", "aria-label": "Add log entry", onclick: () => logSheet(app, null) }, "+"));
}
const LOG_FIELDS = [{ k: "log_time", label: "Time", type: "dt", req: true }, { k: "kind", label: "Type", type: "choice", req: true, opts: P.LOG_KINDS, dflt: "deviation" },
  { k: "unit_area", label: "Unit / area" }, { k: "description", label: "Description", type: "textarea" },
  { k: "rain_gauge_mm", label: "Rain gauge reading (mm)", type: "float" }, { k: "rain_1h_mm", label: "1-h rain (mm)", type: "float" },
  { k: "rain_24h_mm", label: "24-h rain (mm)", type: "float" }, { k: "tarp_level", label: "TARP level", type: "choice", opts: P.TARP },
  { k: "action_taken", label: "Action taken", type: "textarea" }, { k: "by_name", label: "By" }];
async function logSheet(app, l) {
  const ed = M.canEdit("P1") && (!l || M.canChange(l));
  const res = await formSheet(l ? "Shift log entry" : "New shift log entry", LOG_FIELDS, l || { log_time: iso(Date.now()), kind: "deviation", by_name: M.me()?.full_name },
    { readOnly: !ed, extra: ed && l ? [{ label: "Delete", kind: "danger", value: "del" }] : [] });
  if (!res) return;
  if (res.action === "del") { if (await confirm("Delete", "Delete this log entry?", "Delete", "danger")) { await M.softDelete("shift_log", l); app.refresh(true); } return; }
  if (res.action !== "ok") return;
  if (l) await M.save("shift_log", res.values, l); else await M.save("shift_log", { ...res.values, prod_date: view.date, shift: view.code });
  toast("Saved", "good");
  app.refresh(true);
}

// ------------------------------------------------------------------ trip tickets (SOP-005, F-008, F-009)
let tkTab = null;
const destKey = (t) => (t.dest_kind === "pile" ? `pile:${t.dest_pile_id}` : t.dest_kind === "dump" ? `dump:${t.dest_dump_id}` : "lct");
const srcKey = (t) => (t.source_kind === "pile" ? `pile:${t.source_pile_id}` : t.block_id ? `block:${t.block_id}` : "");
const mins = (x) => (x == null ? "–" : `${Math.round(x)} min`);

/** Paper tickets (F-008) are filled at the loading and dumping points; each is encoded here once the load has been
 *  received, with both times from the paper. The app works without signal and sends when back in coverage. */
export function tickets(root, app) {
  if (!M.inDept("MPD")) return notMpd(root);
  const ed = M.canEdit("P2");
  const tabs = [...(ed ? [["encode", "Encode tickets"]] : []), ["shift", "Shift tickets"], ["cycle", "Cycle times"], ...(ed ? [["booklets", "Booklets (F-009)"]] : [])];
  if (!tkTab || !tabs.some((t) => t[0] === tkTab)) tkTab = tabs[0][0];
  root.append(seg(tabs, tkTab, (k) => { tkTab = k; app.refresh(); }));
  if (tkTab === "encode") return encodeTab(root, app);
  if (tkTab === "booklets") return bookletsTab(root, app);
  if (tkTab === "cycle") return cycleTab(root, app);
  root.append(shiftBar(app));
  const r = P.reconcile(view.date, view.code);
  root.append(card("Reconciliation (F-009)", h("div", { class: "kv kpis" }, kv("Encoded", String(r.issued)), kv("Received", String(r.received)),
    kv("Misroute", h("span", { class: r.misroute ? "bad" : "" }, String(r.misroute))), kv("Void", String(r.void)),
    kv("Missing numbers", h("span", { class: r.gaps.length ? "bad" : "good" }, r.gaps.length ? r.gaps.join(", ") : "None"))),
    r.gaps.length ? h("p", { class: "muted" }, "Missing numbers between encoded tickets: encode them, or encode them as void with the reason.") : null));
  root.append(h("div", { class: "list" }, r.tickets.length ? r.tickets.map((t) => ticketItem(app, t)) : empty("No tickets in this shift.")));
}

function ticketItem(app, t) {
  const tr = S.get("equipment_unit", t.truck_id);
  const travel = t.time_received && t.time_loaded ? (ms(t.time_received) - ms(t.time_loaded)) / 60e3 : null;
  return item(`#${t.ticket_no} · ${tr?.unit_no || "?"} · ${P.MATERIALS.find((m) => m[0] === t.material)?.[1] || t.material}${t.ore_class ? ` ${t.ore_class}` : ""}`,
    t.ticket_state === "void" ? `Void – ${t.void_reason || ""}` :
      `${P.srcLabel(t)} → ${P.destLabel(t)} · ${fmt(t.time_loaded, false)}–${t.time_received ? fmt(t.time_received, false) : "?"}${travel != null ? ` (${Math.round(travel)} min)` : ""}${t.wmt ? ` · ${n0(t.wmt)} WMT` : ""}`,
    chip(TK_LABEL[t.ticket_state], TK_KIND[t.ticket_state]), () => ticketSheet(app, t));
}

async function ticketSheet(app, t) {
  const locked = P.isLocked(t.prod_date, t.shift, t.area_id);
  const ed = M.canEdit("P2") && !locked && M.canChange(t);
  const body = h("div", { class: "kvlist" }, ...[["Ticket no.", `#${t.ticket_no}`], ["Shift", P.shiftName(t.prod_date, t.shift)], ["Truck", P.unitLabel(S.get("equipment_unit", t.truck_id))],
    ["Driver", t.driver || "–"], ["Loading unit", P.unitLabel(S.get("equipment_unit", t.loader_id)) || "–"], ["Source", P.srcLabel(t)], ["Material / class", `${t.material} ${t.ore_class || ""}`],
    ["Destination", P.destLabel(t)], ["Time loaded", t.time_loaded ? fmt(t.time_loaded) : "–"], ["Time received", t.time_received ? fmt(t.time_received) : "–"],
    ["Loading Checker", userName(t.loaded_by) || "–"], ["Receiving Checker", userName(t.received_by) || "–"], ["Quantity", t.wmt ? `${n0(t.wmt)} WMT` : "–"],
    ["Status", TK_LABEL[t.ticket_state]], ...(t.misroute_note ? [["Misroute", t.misroute_note]] : []), ...(t.void_reason ? [["Void reason", t.void_reason]] : []),
    ["Encoded by", `${userName(t.created_by) || "–"} · ${fmt(t.created_at)}`]]
    .map(([k, v]) => h("div", { class: "kvr" }, h("span", {}, k), h("b", {}, v))), locked ? h("p", { class: "muted" }, "Shift is locked: corrections go through the MPD Superintendent (F-016).") : null);
  const v = await sheet(`Trip ticket #${t.ticket_no}`, body, [...(ed ? [{ label: "Edit", value: "edit" }] : []), { label: "Close", value: null }]);
  if (v === "edit") return t.ticket_state === "void" ? voidSheet(app, t) : encodeSheet(app, t);
}

/** the paper ticket, field for field (F-008), plus what happened at the dumping point */
function encodeTab(root, app) {
  root.append(h("div", { class: "inrow span-all", style: "flex-wrap:wrap" },
    h("button", { class: "btn primary big", style: "flex:2 1 220px", onclick: () => encodeSheet(app) }, "Encode a received ticket"),
    h("button", { class: "btn big", style: "flex:1 1 140px", onclick: () => voidSheet(app) }, "Void / spoiled ticket")));
  root.append(card(null, h("div", { class: "muted" }, "Encode from the paper ticket after the load is received at the dumping point. Loading and receiving times come from the ticket; the app computes the travel and cycle time of each truck. No signal needed – tickets are sent when the phone is back in coverage.")));
  const mine = P.tickets().filter((t) => t.created_by === M.ctx.user.id).sort((a, b) => (b.created_at || "").localeCompare(a.created_at || "")).slice(0, 30);
  root.append(h("div", { class: "fl" }, `Last encoded by me (${mine.length})`), h("div", { class: "list" }, mine.length ? mine.map((t) => ticketItem(app, t)) : empty("None yet.")));
}

async function encodeSheet(app, t = null, last = null) {
  const encoders = () => users((u) => M.flagOf(u, "can_manage") || ["E", "A"].includes(M.levelOf(u, "P2"))).map((u) => [u.id, u.full_name]);
  const srcOpts = () => [...P.blocks().map((b) => [`block:${b.id}`, `Pit · ${P.blockLabel(b)}`]),
    ...P.piles().filter((p) => ["ASSAYED", "RECLAIMING"].includes(p.pile_state)).map((p) => [`pile:${p.id}`, `Reclaim · ${P.pileLabel(p)}`])];
  const dstOpts = () => [...P.piles().filter((p) => p.pile_state === "BUILDING" || p.id === t?.dest_pile_id).map((p) => [`pile:${p.id}`, P.pileLabel(p)]),
    ...P.dumps().map((d) => [`dump:${d.id}`, `Dump · ${d.name}`]), ["lct", "LCT / barge loading point"]];
  const fields = [{ k: "ticket_no", label: "Ticket no. (printed)", type: "int", req: true },
    { k: "truck_id", label: "Truck", type: "choice", req: true, opts: () => P.units(P.TRUCKS).map((u) => [u.id, P.unitLabel(u)]) },
    { k: "driver", label: "Driver" }, { k: "loader_id", label: "Loading unit", type: "choice", opts: () => P.units(P.LOADERS).map((u) => [u.id, P.unitLabel(u)]) },
    { k: "src", label: "Mining area / source pile", type: "choice", req: true, opts: srcOpts },
    { k: "material", label: "Material", type: "choice", req: true, opts: P.MATERIALS, dflt: "ore" },
    { k: "ore_class", label: "Ore class (ribbon code)", type: "choice", opts: () => P.classOpts(true) },
    { k: "dst", label: "Destination pile / dump / LCT (as received)", type: "choice", req: true, opts: dstOpts },
    { k: "time_loaded", label: "Time loaded (from ticket)", type: "dt", req: true }, { k: "time_received", label: "Time received (from ticket)", type: "dt", req: true },
    { k: "loaded_by", label: "Loading Checker", type: "choice", opts: encoders }, { k: "received_by", label: "Receiving Checker", type: "choice", opts: encoders },
    { k: "misroute", label: "Misroute – load did not match the ticket (F-006)", type: "bool", dflt: false }, { k: "misroute_note", label: "What did not match", type: "textarea" }];
  const base = t || last;
  const init = base ? { ticket_no: t ? t.ticket_no : null, truck_id: base.truck_id, driver: base.driver, loader_id: base.loader_id, src: srcKey(base), material: base.material,
    ore_class: base.ore_class, dst: destKey(base), time_loaded: t ? t.time_loaded : null, time_received: t ? t.time_received : null,
    loaded_by: base.loaded_by, received_by: base.received_by || M.ctx.user.id, misroute: t?.ticket_state === "misroute", misroute_note: t?.misroute_note }
    : { material: "ore", received_by: M.ctx.user.id };
  const res = await formSheet(t ? `Ticket #${t.ticket_no}` : "Encode ticket (F-008)", fields, init, {
    okLabel: t ? "Save" : "Encode",
    onBuild: (f) => {
      f.inputs.src.addEventListener("change", () => {
        const [k, id] = (f.inputs.src.value || "").split(":");
        const cls = k === "block" ? S.get("mine_block", id)?.ore_class : k === "pile" ? S.get("stock_pile", id)?.ore_class : null;
        if (cls) { f.inputs.ore_class.value = cls; f.inputs.material.value = P.isWasteClass(cls) ? "waste" : "ore"; }
      });
    },
    validate: (x) => {
      const errs = [];
      const bad = P.checkTicketNo(x.ticket_no, t?.id);
      if (bad) errs.push(bad);
      const [dk, did] = (x.dst || "").split(":");
      if (["ore", "lowgrade"].includes(x.material) && !x.ore_class) errs.push("Choose the ore class (SOP-004: one class per truck).");
      if (x.material === "ore" && dk === "dump" && !x.misroute) errs.push("Ore cannot go to a dump – tick Misroute if it was dumped there.");
      if (["waste", "topsoil"].includes(x.material) && dk === "pile" && !x.misroute) errs.push("Waste goes to a dump or backfill, not an ore pile.");
      if (dk === "pile" && x.material === "ore" && !x.misroute) { const p = S.get("stock_pile", did); if (p?.ore_class && p.ore_class !== x.ore_class) errs.push(`${P.pileLabel(p)} holds ${p.ore_class} only.`); }
      if (x.time_loaded && x.time_received) {
        const m = (ms(x.time_received) - ms(x.time_loaded)) / 60e3;
        if (m < 0) errs.push("Time received is before time loaded.");
        else if (m > 360) errs.push(`Load to receive is ${Math.round(m / 60)} h – check the times on the ticket.`);
      }
      if (x.time_loaded && ms(x.time_loaded) > Date.now() + 10 * 60e3) errs.push("Time loaded is in the future.");
      if (x.misroute && !x.misroute_note) errs.push("Say what did not match.");
      return errs;
    } });
  if (!res || res.action !== "ok") return;
  const x = res.values;
  const [sk, sid] = x.src.split(":"), [dk, did] = x.dst.split(":");
  const blk = sk === "block" ? S.get("mine_block", sid) : null;
  const rec = { ticket_no: x.ticket_no, truck_id: x.truck_id, driver: x.driver || null, loader_id: x.loader_id || null, source_kind: sk, block_id: sk === "block" ? sid : null,
    source_pile_id: sk === "pile" ? sid : null, area_id: blk?.area_id || null, material: x.material, ore_class: x.ore_class || null,
    dest_kind: dk, dest_pile_id: dk === "pile" ? did : null, dest_dump_id: dk === "dump" ? did : null, time_loaded: x.time_loaded, time_received: x.time_received,
    loaded_by: x.loaded_by || null, received_by: x.received_by || null, ticket_state: x.misroute ? "misroute" : "received", misroute_note: x.misroute ? x.misroute_note : null };
  try {
    const saved = await P.encodeTicket(rec, t);
    toast(`Ticket #${saved.ticket_no} ${t ? "saved" : "encoded"}`, "good");
    app.refresh(true);
    if (!t && await confirm("Next ticket", "Encode the next ticket? Truck, source and destination are kept; enter the new number and times.", "Next ticket")) encodeSheet(app, null, saved);
  } catch (e) { toast(e.message, "bad"); }
}

async function voidSheet(app, t = null) {
  const res = await formSheet(t ? `Void ticket #${t.ticket_no}` : "Void / spoiled ticket (F-009)", [{ k: "ticket_no", label: "Ticket no. (printed)", type: "int", req: true },
    { k: "void_date", label: "Date", type: "date", req: true }, { k: "void_reason", label: "Reason (keep all copies in the booklet)", type: "textarea", req: true }],
    t ? { ticket_no: t.ticket_no, void_date: t.prod_date, void_reason: t.void_reason } : { void_date: P.shiftNow().date },
    { validate: (x) => { const b = P.checkTicketNo(x.ticket_no, t?.id); return b ? [b] : []; } });
  if (res?.action !== "ok") return;
  const x = res.values;
  const rec = { ticket_no: x.ticket_no, ticket_state: "void", void_reason: x.void_reason, prod_date: x.void_date, shift: t?.shift || "day",
    booklet_id: P.bookletOf(x.ticket_no)?.id || null, wmt: null };
  const saved = t ? await M.save("trip_ticket", rec, t) : await M.save("trip_ticket", rec);
  toast(`Ticket #${saved.ticket_no} recorded as void`);
  app.refresh(true);
}

/** average travel and cycle time per route and per dump truck (SOP: cycle time monitored per route) */
let cyRange = "shift";
function cycleTab(root, app) {
  root.append(shiftBar(app));
  root.append(seg([["shift", "This shift"], ["day", "Production day"], ["month", "Month to date"]], cyRange, (k) => { cyRange = k; app.refresh(); }));
  const d1 = cyRange === "month" ? `${view.date.slice(0, 8)}01` : view.date;
  const ts = cyRange === "shift" ? P.shiftTickets(view.date, view.code) : P.ticketsBetween(d1, view.date);
  const routes = P.cycleSummary(ts, "route"), trucks = P.cycleSummary(ts, "truck");
  const tbl = (rows, label) => rows.length ? h("table", { class: "access cyc" }, h("tr", {}, h("th", {}, label), h("th", {}, "Trips"), h("th", {}, "Ave travel"), h("th", {}, "Ave cycle")),
    rows.map((r) => h("tr", {}, h("td", {}, r.key), h("td", {}, String(r.trips)), h("td", {}, mins(r.travel)), h("td", {}, h("b", {}, mins(r.cycle)))))) : empty("No received tickets in this period.");
  root.append(card("Average cycle time by route", tbl(routes, "Route (source → destination)"),
    h("p", { class: "muted" }, `Travel = loaded → received (from the ticket). Cycle = a truck's load to its next load in the same shift (load, haul, dump, return, queue). Gaps over ${P.MAX_CYCLE_MIN} min are left out as breaks or breakdowns.`)));
  if (routes.some((r) => r.cycle != null)) root.append(card("Ave cycle by route (min)", bars(routes.filter((r) => r.cycle != null).slice(0, 12).map((r) => ({ label: r.key.split(" → ")[0].replace(/^Pit · /, "").slice(0, 10), value: r.cycle })), " min", { height: 130 })));
  root.append(card("Average cycle time by dump truck", tbl(trucks, "Truck")));
  root.append(h("button", { class: "btn", onclick: () => openReport(P.cycleReport(d1, view.date)) }, "Cycle time report (PDF / Excel)"));
}

function bookletsTab(root, app) {
  const bs = S.live("ticket_booklet").sort((a, b) => b.series_from - a.series_from);
  root.append(h("div", { class: "list" }, bs.length ? bs.map((b) => { const u = P.bookletUse(b);
    return item(`Booklet ${b.booklet_no} · #${b.series_from}–${b.series_to}`, `${userName(b.issued_to) || "Not issued"} · used ${u.used} of ${u.size}${u.voids.length ? ` · void ${u.voids.map((t) => t.ticket_no).join(", ")}` : ""}`,
      b.date_returned ? chip("Returned", "f0") : chip("Open", "fp"), () => bookletSheet(app, b)); }) : empty("No booklets yet.")));
  root.append(h("button", { class: "fab", "aria-label": "Issue booklet", onclick: () => bookletSheet(app, null) }, "+"));
}
async function bookletSheet(app, b) {
  const fields = [{ k: "booklet_no", label: "Booklet no.", req: true }, { k: "series_from", label: "Ticket series from", type: "int", req: true },
    { k: "series_to", label: "Ticket series to", type: "int", req: true },
    { k: "issued_to", label: "Issued to (Checker)", type: "choice", opts: () => users((u) => M.flagOf(u, "can_manage") || ["E", "A"].includes(M.levelOf(u, "P2"))).map((u) => [u.id, u.full_name]) },
    { k: "date_issued", label: "Date issued", type: "date" }, { k: "date_returned", label: "Date returned", type: "date" }, { k: "remarks", label: "Remarks", type: "textarea" }];
  const res = await formSheet(b ? `Booklet ${b.booklet_no}` : "Issue booklet (F-009)", fields, b || { date_issued: P.shiftNow().date }, {
    validate: (x) => {
      if (x.series_to < x.series_from) return ["Series to must be after series from."];
      const clash = S.live("ticket_booklet").find((o) => o.id !== b?.id && x.series_from <= o.series_to && x.series_to >= o.series_from);
      return clash ? [`Overlaps booklet ${clash.booklet_no} (#${clash.series_from}–${clash.series_to}).`] : [];
    } });
  if (res?.action !== "ok") return;
  if (b) await M.save("ticket_booklet", res.values, b); else await M.save("ticket_booklet", res.values);
  toast("Saved", "good");
  app.refresh(true);
}

// ------------------------------------------------------------------ stockyard (SOP-006/007, F-010, F-011)
let syTab = "piles", syYard = "mine";
export function stockyard(root, app) {
  if (!M.inDept("MPD")) return notMpd(root);
  root.append(seg([["piles", "Piles (F-010)"], ["reclaim", "Reclaim (F-011)"], ["inv", "Inventory"]], syTab, (k) => { syTab = k; app.refresh(); }));
  const ed = M.canEdit("P3");
  if (syTab === "reclaim") return reclaimTab(root, app, ed);
  if (syTab === "inv") {
    root.append(shiftBar(app));
    const inv = P.inventory(view.date);
    root.append(h("div", { class: "list" }, inv.length ? inv.map((r) => item(P.pileLabel(r.p), `open ${n0(r.open)} · in ${n0(r.inDay)} · out ${n0(r.outDay)} · close ${n0(r.close)} WMT`,
      chip(r.p.pile_state, STATE_KIND[r.p.pile_state]), () => pileSheet(app, r.p))) : empty("No piles.")));
    root.append(h("button", { class: "btn", onclick: () => openReport(P.inventoryReport(view.date)) }, "Inventory report (PDF / Excel)"));
    return;
  }
  root.append(seg([["mine", "Mine stockyard"], ["port", "Port stockyard"], ["all", "Depleted"]], syYard, (k) => { syYard = k; app.refresh(); }));
  const ps = syYard === "all" ? P.piles(null, true).filter((p) => p.pile_state === "DEPLETED") : P.piles(syYard);
  root.append(h("div", { class: "list cols" }, ps.length ? ps.map((p) => item(P.pileLabel(p),
    [`${n0(P.pileBalance(p))} WMT`, p.ni != null ? `Ni ${n2(p.ni)}% · Fe ${n2(p.fe)}%` : null, p.closed_on ? `closed ${p.closed_on}` : null].filter(Boolean).join(" · "),
    chip(p.pile_state, STATE_KIND[p.pile_state]), () => pileSheet(app, p))) : empty("No piles.")));
  if (ed || M.canEdit("P2")) root.append(h("button", { class: "fab", "aria-label": "New pile", onclick: () => newPile(app) }, "+"));
}

async function newPile(app) {
  const res = await formSheet("Open a pile", [{ k: "pile_no", label: "Pile no.", req: true }, { k: "yard", label: "Stockyard", type: "choice", req: true, opts: [["mine", "Mine SY"], ["port", "Port SY"]], dflt: syYard === "port" ? "port" : "mine" },
    { k: "ore_class", label: "Ore class (one class per pile)", type: "choice", req: true, opts: () => P.classOpts(false) },
    { k: "nomination_id", label: "Shipment (port shipment piles)", type: "choice", opts: () => M.nominations().filter((n) => !n.migrated).map((n) => [n.id, M.nomLabel(n)]) },
    { k: "opened_on", label: "Date opened", type: "date", req: true }, { k: "remarks", label: "Remarks", type: "textarea" }], { opened_on: P.shiftNow().date },
    { validate: (x) => (P.piles(x.yard).some((p) => p.pile_no.toLowerCase() === (x.pile_no || "").toLowerCase()) ? [`Pile ${x.pile_no} is already open in that stockyard.`] : []) });
  if (res?.action !== "ok") return;
  await M.save("stock_pile", { ...res.values, pile_state: "BUILDING" });
  toast("Pile opened", "good");
  app.refresh(true);
}

async function pileSheet(app, p) {
  const ed = M.canEdit("P3") && M.canChange(p);
  const m = P.pileMoves(p);
  const body = h("div", {}, h("div", { class: "kvlist" }, ...[["Stockyard", p.yard === "port" ? "Port SY" : "Mine SY"], ["Ore class", p.ore_class || "–"], ["Status", p.pile_state],
    ["Opened", p.opened_on || "–"], ["Closed", p.closed_on || "–"], ["Trips in / out", `${m.ins.length} / ${m.outs.length}`], ["Balance", `${n0(m.inWmt - m.outWmt)} WMT`],
    ["GEO sample no.", p.sample_no || "–"], ["Sampled", p.sampled_on || "–"], ["Assay released", p.assay_released_on || "–"],
    ["Assay", p.ni != null ? `Ni ${n2(p.ni)} · Fe ${n2(p.fe)} · Co ${n2(p.co)} · MgO ${n2(p.mgo)} · SiO₂ ${n2(p.sio2)} · H₂O ${n2(p.moisture)} %` : "–"]]
    .map(([k, v]) => h("div", { class: "kvr" }, h("span", {}, k), h("b", {}, v)))),
    p.pile_state === "FOR SAMPLING" && p.closed_on ? h("p", { class: "muted" }, "GEO samples within 24 h of closure; LAB releases results within 48 h (SOP-006 §6.5). No ore added or reclaimed before assay.") : null);
  const acts = [];
  if (ed && p.pile_state === "BUILDING") acts.push({ label: "Close pile", value: "close" });
  if (ed && p.pile_state === "FOR SAMPLING") acts.push({ label: "Record sample", value: "sample" }, { label: "Record assay", kind: "primary", value: "assay" });
  if (ed && ["ASSAYED", "RECLAIMING"].includes(p.pile_state)) acts.push({ label: "Mark depleted", value: "deplete" });
  const v = await sheet(P.pileLabel(p), body, [...acts, { label: "Close", value: null }]);
  if (v === "close" && await confirm("Close pile", `Close ${P.pileLabel(p)} at ${n0(m.inWmt)} WMT for GEO sampling?`, "Close pile")) {
    await M.save("stock_pile", { pile_state: "FOR SAMPLING", closed_on: P.shiftNow().date }, p);
  } else if (v === "sample") {
    const res = await formSheet("GEO stockpile sample", [{ k: "sample_no", label: "GEO sample no. (SP)", req: true }, { k: "sampled_on", label: "Date sampled", type: "date", req: true }], { ...p, sampled_on: p.sampled_on || P.shiftNow().date });
    if (res?.action === "ok") await M.save("stock_pile", res.values, p);
  } else if (v === "assay") {
    const res = await formSheet("Certified assay (LAB)", [{ k: "ni", label: "Ni %", type: "float", req: true }, { k: "fe", label: "Fe %", type: "float", req: true },
      { k: "co", label: "Co %", type: "float" }, { k: "mgo", label: "MgO %", type: "float" }, { k: "sio2", label: "SiO₂ %", type: "float" }, { k: "moisture", label: "Moisture %", type: "float" },
      { k: "assay_released_on", label: "Date released", type: "date", req: true },
      { k: "ore_class", label: "Ore class after assay (GEO re-designates if different)", type: "choice", req: true, opts: () => P.classOpts(true) }],
      { ...p, assay_released_on: p.assay_released_on || P.shiftNow().date });
    if (res?.action === "ok") {
      const changed = res.values.ore_class !== p.ore_class;
      await M.save("stock_pile", { ...res.values, pile_state: "ASSAYED", remarks: changed ? `${p.remarks ? `${p.remarks}; ` : ""}re-designated from ${p.ore_class} after assay` : p.remarks }, p);
      if (changed) toast(`Re-designated ${p.ore_class} → ${res.values.ore_class}`);
    }
  } else if (v === "deplete") {
    if (await confirm("Depleted", `Mark ${P.pileLabel(p)} depleted (book balance ${n0(P.pileBalance(p))} WMT)? Clean the floor before a new pile.`, "Depleted")) await M.save("stock_pile", { pile_state: "DEPLETED" }, p);
  }
  if (v) app.refresh(true);
}

function reclaimTab(root, app, ed) {
  const rs = S.live("reclaim_instruction").sort((a, b) => (b.issued_on || "").localeCompare(a.issued_on || ""));
  root.append(h("div", { class: "list" }, rs.length ? rs.map((r) => { const ls = P.J(r.lines, []);
    return item(`${r.instr_no} · ${r.nomination_id ? M.nomLabel(S.get("nomination", r.nomination_id)) : "No shipment"}`,
      `${ls.length} piles · ${n0(ls.reduce((s, l) => s + (Number(l.qty) || 0), 0))} WMT · issued ${r.issued_on}${r.valid_until ? ` · valid to ${r.valid_until}` : ""}`,
      chip(r.instr_state === "closed" ? "Closed" : "Issued", r.instr_state === "closed" ? "f0" : "fp"), () => reclaimSheet(app, r)); }) : empty("No reclaim instructions.")));
  if (ed) root.append(h("button", { class: "fab", "aria-label": "New reclaim instruction", onclick: () => reclaimSheet(app, null) }, "+"));
}

async function reclaimSheet(app, r) {
  const ed = M.canEdit("P3") && (!r || M.canChange(r));
  const y = P.shiftNow().date.slice(0, 4);
  const no = r?.instr_no || `RI-${y}-${String(S.live("reclaim_instruction").filter((x) => (x.instr_no || "").startsWith(`RI-${y}`)).length + 1).padStart(3, "0")}`;
  const head = h("div", {});
  const fields = [{ k: "nomination_id", label: "Vessel / shipment", type: "choice", opts: () => M.nominations().filter((n) => !n.migrated).map((n) => [n.id, M.nomLabel(n)]) },
    { k: "issued_on", label: "Date issued", type: "date", req: true }, { k: "valid_until", label: "Valid until", type: "date" },
    { k: "target_ni", label: "Target blend Ni %", type: "float" }, { k: "target_fe", label: "Target blend Fe %", type: "float" }, { k: "special", label: "Special instructions", type: "textarea" }];
  const linesEd = rowsEditor([{ k: "pile_id", label: "Pile (ASSAYED only)", w: 1.6, opts: () => P.piles().filter((p) => ["ASSAYED", "RECLAIMING"].includes(p.pile_state))
      .map((p) => [p.id, `${P.pileLabel(p)} · Ni ${n2(p.ni)} · ${n0(P.pileBalance(p))} WMT`]) },
    { k: "qty", label: "WMT", w: 0.7, num: true }, { k: "trips", label: "Trips", w: 0.6, num: true }, { k: "ratio", label: "Blend ratio", w: 0.7 }, { k: "seq", label: "Seq.", w: 0.5, num: true }], P.J(r?.lines, []), ed);
  const res = await formSheet(`Reclaim instruction ${no}`, fields, r || { issued_on: P.shiftNow().date }, {
    readOnly: !ed, extra: ed && r && r.instr_state !== "closed" ? [{ label: "Close instruction", value: "close" }] : [],
    onBuild: (f) => { f.body.append(h("div", { class: "fl" }, "B. Piles to reclaim"), linesEd.el); head.append(); },
    validate: () => (linesEd.read().some((l) => !l.pile_id) ? ["Choose the pile on each line."] : linesEd.read().length ? [] : ["Add at least one pile."]) });
  if (!res) return;
  if (res.action === "close") { await M.save("reclaim_instruction", { instr_state: "closed" }, r); app.refresh(true); return; }
  if (res.action !== "ok") return;
  const rec = { ...res.values, lines: linesEd.read(), instr_no: no };
  if (r) await M.save("reclaim_instruction", rec, r);
  else { await M.save("reclaim_instruction", { ...rec, issued_by: M.ctx.user.id, instr_state: "issued" });
    for (const l of rec.lines) { const p = S.get("stock_pile", l.pile_id); if (p?.pile_state === "ASSAYED") await M.save("stock_pile", { pile_state: "RECLAIMING" }, p); } }
  toast("Saved", "good");
  app.refresh(true);
}

// ------------------------------------------------------------------ production: shift lock and reports (SOP-011)
export function production(root, app) {
  if (!M.inDept("MPD")) return notMpd(root);
  root.append(shiftBar(app));
  const r = P.reconcile(view.date, view.code);
  const pr = P.production(r.tickets);
  const po = P.pitOutput(r.tickets);
  const plan = P.planOf(P.lineupFor(view.date, view.code));
  const lock = P.lockFor(view.date, view.code);
  const h3 = P.hoursAfterShift(view.date, view.code);
  root.append(card("Shift production", h("div", { class: "kv kpis" }, kv("Ore from pits", `${n0(po.oreWmt)} WMT`), kv("Plan", plan.wmt ? `${n0(plan.wmt)} WMT` : "–"),
    kv("Waste from pits", `${n0(po.wasteWmt)} WMT`), kv("Plan", plan.waste ? `${n0(plan.waste)} WMT` : "–"), kv("Trips", String(pr.all.trips)),
    kv("Tickets in transit", h("span", { class: r.transit ? "bad" : "" }, String(r.transit))), kv("Misroutes", String(r.misroute)),
    kv("Missing numbers", h("span", { class: r.gaps.length ? "bad" : "" }, r.gaps.length ? String(r.gaps.length) : "0")))));
  const cls = Object.entries(pr.cls).sort((a, b) => b[1].wmt - a[1].wmt);
  if (cls.length) root.append(card("Ore by class (WMT)", bars(cls.map(([c, v]) => ({ label: c.replace("Limo ", "L-"), value: v.wmt })), " WMT", { height: 120 })));
  const steps = h("div", { class: "kvlist" },
    h("div", { class: "kvr" }, h("span", {}, "Verified by Mine Foreman"), h("b", {}, lock?.verified_at ? `${userName(lock.verified_by)} · ${fmt(lock.verified_at)}` : "–")),
    h("div", { class: "kvr" }, h("span", {}, "Locked (within 3 h after shift)"), h("b", { class: !lock?.locked_at && h3 > 3 ? "bad" : "" }, lock?.locked_at ? `${userName(lock.locked_by)} · ${fmt(lock.locked_at)}` : h3 > 0 ? `Open · ${h3.toFixed(1)} h after shift end` : "Shift not ended")),
    h("div", { class: "kvr" }, h("span", {}, "Daily report approved (MPD Supt.)"), h("b", {}, lock?.approved_at ? `${userName(lock.approved_by)} · ${fmt(lock.approved_at)}` : "–")));
  const btns = [];
  if (M.canEdit("P4") && !lock?.verified_at && !lock?.locked_at) btns.push(h("button", { class: "btn", onclick: () => lockStep(app, "verify") }, "Verify shift"));
  if (M.canEdit("P4") && !lock?.locked_at) btns.push(h("button", { class: "btn primary", onclick: () => lockStep(app, "lock") }, "Lock shift"));
  if (M.canApproveIn("P4") && lock?.locked_at && !lock.approved_at) btns.push(h("button", { class: "btn primary", onclick: () => lockStep(app, "approve") }, "Approve"));
  if ((M.canManage() || M.canApproveIn("P4")) && lock?.locked_at) btns.push(h("button", { class: "btn danger", onclick: () => lockStep(app, "unlock") }, "Unlock for correction"));
  root.append(card("Shift close (SOP-011 §6.2)", steps, h("div", { class: "inrow", style: "margin-top:10px;flex-wrap:wrap" }, btns)));
  const y = Number(view.date.slice(0, 4)), mth = Number(view.date.slice(5, 7)) - 1;
  root.append(card("Reports", h("div", { class: "list" },
    item("Shift Production Report", P.shiftName(view.date, view.code), null, () => openReport(P.shiftReport(view.date, view.code))),
    item("Daily Production Report", `${view.date} · both shifts, month to date vs plan`, null, () => openReport(P.dailyReport(view.date))),
    item("Daily Stockyard Inventory", view.date, null, () => openReport(P.inventoryReport(view.date))),
    item("Contractor Trip Summary", `${monthName(mth)} ${y} · basis of hauling payment`, null, () => openReport(P.contractorSummary(y, mth))))));
  root.append(monthlyCard(app, y));
}

/** Monthly production keyed from the old reports: the 2026 season has no trip tickets behind it. */
function monthlyCard(app, y) {
  const all = P.prodImported();
  const rows = all.filter((r) => String(r.period || "").startsWith(String(y))).sort((a, b) => String(a.period).localeCompare(String(b.period)));
  const ore = psum(rows.map((r) => P.oreOf(r))), waste = psum(rows.map((r) => P.wasteOf(r)));
  const body = h("div", {},
    h("div", { class: "muted" }, rows.length
      ? `${rows.length} row(s) for ${y} · ${n0(ore)} WMT ore · ${n0(waste)} WMT waste. These months are the figure of record: dashboards and Actual vs Plan read them instead of the tickets.`
      : `No month keyed in for ${y}. Download the template, fill it in and import it — one row per month per mining area.`),
    rows.length ? bars(rows.map((r) => ({ label: r.period.slice(5), value: P.oreOf(r) })), " WMT ore", { height: 120 }) : null);
  const list = h("div", { class: "list" });
  for (const r of rows) {
    list.append(item(`${r.period} · ${P.prodWhere(r)}`,
      [`${n0(P.oreOf(r))} WMT ore`, P.wasteOf(r) ? `${n0(P.wasteOf(r))} WMT waste` : null, r.ni_pct != null ? `${n2(r.ni_pct)}% Ni` : null,
        r.fe_pct != null ? `${n2(r.fe_pct)}% Fe` : null, r.remarks].filter(Boolean).join(" · "),
      chip("imported", ""), M.canEdit("P4") ? () => app.go("master") : null));
  }
  const c = card("Monthly production (keyed from the old reports)", body,
    M.canEdit("P4") ? importBar(app, "mpd_production", "One row per month per mining area. Grades are the weighted average for the month.") : null,
    rows.length ? list : null);
  c.classList.add("span-all");
  return c;
}

async function lockStep(app, what) {
  const lock = P.lockFor(view.date, view.code);
  const now = iso(Date.now()), me = M.ctx.user.id;
  if (what === "lock") {
    const r = P.reconcile(view.date, view.code);
    if (P.hoursAfterShift(view.date, view.code) < 0) return toast("The shift has not ended yet", "bad");
    if ((r.transit || r.gaps.length) && !(await confirm("Lock with open items?", `${r.transit} load(s) still in transit and ${r.gaps.length} missing ticket number(s). Lock anyway? After the lock, changes need the MPD Superintendent.`, "Lock", "danger"))) return;
  }
  if (what === "unlock" && !(await confirm("Unlock shift", "Unlock this shift so tickets can be corrected? Record the correction on F-016.", "Unlock", "danger"))) return;
  const f = { verify: { verified_by: me, verified_at: now }, lock: { locked_by: me, locked_at: now, verified_by: lock?.verified_by || me, verified_at: lock?.verified_at || now },
    approve: { approved_by: me, approved_at: now }, unlock: { locked_at: null, locked_by: null, approved_at: null, approved_by: null } }[what];
  if (what === "lock") { const r = P.reconcile(view.date, view.code); f.summary = { ...P.pitOutput(r.tickets), issued: r.issued, transit: r.transit, misroute: r.misroute, void: r.void }; }
  if (lock) await M.save("shift_lock", f, lock); else await M.save("shift_lock", { prod_date: view.date, shift: view.code, area_id: null, ...f });
  toast({ verify: "Shift verified", lock: "Shift locked", approve: "Approved", unlock: "Shift unlocked" }[what], "good");
  app.refresh(true);
}
