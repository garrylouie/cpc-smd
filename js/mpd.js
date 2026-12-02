// CPC-DIN — Mine Production (MPD) rules: MPTS rebuilt inside CPC-DIN.
// CPC-DIN-MPD-SOP-001 (line-up), -004 (ore classes), -005 (trip tickets), -006/-007 (stockyards), -011 (shift lock, reports);
// CPC-DIN-ORM-002 (units: WMT for ore and – by OM instruction, 28 Nov 2026 – waste too, at 22 WMT/TL; production day starts 07:00; Day 07–19, Night 19–07).
import * as S from "./store.js";
import * as M from "./model.js";
import { ms, iso, local, fromLocal, currentShiftKey, shiftWindow } from "./util.js";
import { KV, Col, Table, Sig, DT, psum } from "./reports.js";

// ------------------------------------------------------------------ reference lists
/** SOP-004 §6.2 ore classes: [class, material, ribbon code] (grade limits stay in the SOP) */
export const ORE_CLASSES = [
  ["Limo A", "Limonite", "3 Blue"], ["Limo B", "Limonite", "2 Blue"], ["Limo C", "Limonite", "1 Blue"], ["Limo D", "Limonite", "1 White"],
  ["Limo E", "Limonite", "2 White"], ["Limo SA", "Transition", "1 Blue 1 Yellow"], ["Limo SB", "Transition", "1 Blue 1 Green"],
  ["Limo SC", "Transition", "1 Blue 1 Red"], ["S1", "Transition", "1 Yellow"], ["S2", "Transition", "2 Yellow"], ["S3", "Transition", "3 Yellow"],
  ["S4", "Saprolite", "1 Green"], ["S5", "Saprolite", "2 Green"], ["S6", "Saprolite", "3 Green"], ["S7", "Saprolite", "1 Red"],
  ["S8", "Saprolite", "2 Red"], ["S9", "Saprolite", "3 Red"], ["Waste Limo", "Waste", "3 White"], ["Waste Sap", "Waste", "3 White"]];
export const ORE_ONLY = ORE_CLASSES.filter((c) => c[1] !== "Waste");
export const classOpts = (withWaste = true) => (withWaste ? ORE_CLASSES : ORE_ONLY).map(([c, , r]) => [c, `${c} – ${r}`]);
export const isWasteClass = (c) => /^Waste/.test(c || "");
export const MATERIALS = [["ore", "Ore"], ["lowgrade", "Low grade"], ["waste", "Waste"], ["topsoil", "Topsoil"]];
export const TASKS = [["ore", "Ore digging / hauling"], ["waste", "Waste stripping"], ["topsoil", "Topsoil stripping"], ["reclaim", "Stockyard reclaim"],
  ["road", "Road / drainage"], ["dump", "Dump construction"], ["standby", "Standby"]];
export const EQUIP_TYPES = [["excavator", "Excavator"], ["dump_truck", "Dump truck"], ["adt", "Articulated truck"], ["dozer", "Bulldozer"],
  ["grader", "Grader"], ["roller", "Roller"], ["water_truck", "Water truck"], ["loader", "Wheel loader"], ["fuel_truck", "Fuel truck"],
  ["service_truck", "Service truck"], ["light_vehicle", "Light vehicle"], ["lowbed", "Low-bed / prime mover"], ["other", "Other"]];
export const TRUCKS = ["dump_truck", "adt"];
export const LOADERS = ["excavator", "loader"];
export const PILE_STATES = ["BUILDING", "FOR SAMPLING", "ASSAYED", "RECLAIMING", "DEPLETED"];
export const LOG_KINDS = [["deviation", "Deviation"], ["reallocation", "Re-allocation"], ["rain", "Rain reading"], ["tarp", "TARP level"],
  ["sic", "Short-interval control"], ["delay", "Delay"], ["incident", "Incident"]];
export const TARP = [["normal", "Normal"], ["alert", "Alert"], ["alarm", "Alarm"], ["emergency", "Emergency"]];
export const DUMP_KINDS = [["dump", "Waste dump"], ["backfill", "Backfill"], ["lowgrade", "Low-grade stockpile"], ["topsoil", "Topsoil stockpile"]];
export const SHIFT_LABEL = { day: "Day 07:00–19:00", night: "Night 19:00–07:00" };

// ------------------------------------------------------------------ records
export const areas = () => S.live("mine_area").filter((a) => a.active !== false).sort((a, b) => (a.name || "").localeCompare(b.name || ""));
export const blocks = (areaId = null) => S.live("mine_block").filter((b) => b.active !== false && b.block_state !== "mined_out" && (!areaId || b.area_id === areaId))
  .sort((a, b) => (a.block_code || "").localeCompare(b.block_code || ""));
export const units = (types = null) => S.live("equipment_unit").filter((u) => u.active !== false && (!types || types.includes(u.equip_type)))
  .sort((a, b) => (a.unit_no || "").localeCompare(b.unit_no || "", undefined, { numeric: true }));
export const dumps = () => S.live("dump").filter((d) => d.active !== false).sort((a, b) => (a.name || "").localeCompare(b.name || ""));
export const piles = (yard = null, all = false) => S.live("stock_pile").filter((p) => (all || p.pile_state !== "DEPLETED") && (!yard || p.yard === yard))
  .sort((a, b) => (a.pile_no || "").localeCompare(b.pile_no || "", undefined, { numeric: true }));
export const ownerName = (u) => (u?.owner_contractor_id ? S.get("contractor", u.owner_contractor_id)?.name || "Contractor" : "CPC");
export const unitLabel = (u) => (u ? `${u.unit_no} · ${ownerName(u)}` : "");
export const blockLabel = (b) => (b ? `${b.block_code}${b.ore_class ? ` (${b.ore_class})` : ""}` : "");
export const pileLabel = (p) => (p ? `${p.yard === "port" ? "Port" : "Mine"} SY ${p.pile_no}${p.ore_class ? ` – ${p.ore_class}` : ""}` : "");
export const areaName = (id) => S.get("mine_area", id)?.name || "";

/** current shift: {date (production day), code: day|night} */
export const shiftNow = () => currentShiftKey();
export const shiftName = (date, code) => `${date} · ${code === "day" ? "Day" : "Night"}`;

// ------------------------------------------------------------------ tonnage (ORM-002 §4; F-012 nominal truck factors)
export const sourceKind = (t) => (t.source_kind === "pile" ? (S.get("stock_pile", t.source_pile_id)?.yard === "port" ? "port_sy" : "mine_sy") : "pit");
export function factorFor(truck, srcKind, material) {
  const mat = material === "lowgrade" ? "ore" : material === "topsoil" ? "waste" : material;
  const fs = S.live("truck_factor").filter((f) => f.active !== false && f.source_kind === srcKind && f.material === mat);
  return fs.find((f) => truck && f.truck_class === truck.truck_class) || fs.find((f) => f.truck_class === "Standard") || fs[0] || null;
}
/** WMT of one load from the truck factor: ore by source (18 pit / mine SY, 22 port SY), waste and topsoil 22 WMT/TL */
export function loadQty(t) {
  const f = factorFor(S.get("equipment_unit", t.truck_id), sourceKind(t), t.material);
  return { wmt: f?.wmt ?? (["waste", "topsoil"].includes(t.material) ? 22 : null), bcm: null };
}

// ------------------------------------------------------------------ trip tickets (SOP-005)
export const tickets = () => S.live("trip_ticket");
export const shiftTickets = (date, code, areaId = null) => tickets().filter((t) => t.prod_date === date && t.shift === code && (!areaId || t.area_id === areaId))
  .sort((a, b) => a.ticket_no - b.ticket_no);
export const counted = (t) => t.ticket_state !== "void";
export const arrived = (t) => ["received", "misroute"].includes(t.ticket_state);
export const destLabel = (t) => (t.dest_kind === "pile" ? pileLabel(S.get("stock_pile", t.dest_pile_id))
  : t.dest_kind === "dump" ? (S.get("dump", t.dest_dump_id)?.name || "Dump") : t.dest_kind === "lct" ? "LCT / barge" : "");
/** a place on a haul route, whatever kind it is */
export const placeName = (kind, id) => (kind === "block" ? blockLabel(S.get("mine_block", id)) : kind === "pile" ? pileLabel(S.get("stock_pile", id)) : S.get("dump", id)?.name || "?");
export const srcLabel = (t) => (t.source_kind === "pile" ? pileLabel(S.get("stock_pile", t.source_pile_id)) : blockLabel(S.get("mine_block", t.block_id)));

export function bookletUse(b) {
  const ts = tickets().filter((t) => t.ticket_no >= b.series_from && t.ticket_no <= b.series_to);
  const size = b.series_to - b.series_from + 1;
  const voids = ts.filter((t) => t.ticket_state === "void");
  return { size, used: ts.length, voids, left: size - ts.length };
}

/** the booklet a paper ticket number belongs to (F-009) */
export const bookletOf = (no) => S.live("ticket_booklet").find((b) => no >= b.series_from && no <= b.series_to) || null;
/** production day and shift of a moment (production day starts 07:00) */
export const shiftOf = (t) => currentShiftKey(ms(t));

/** encode a completed paper ticket (F-008) after the load reached its destination: both times come from the paper */
export async function encodeTicket(f, existing = null) {
  const sk = shiftOf(f.time_loaded);
  const b = bookletOf(f.ticket_no);
  const t = { ...f, prod_date: sk.date, shift: sk.code, booklet_id: b?.id || null };
  if (t.ticket_state !== "void") Object.assign(t, loadQty(t));
  return existing ? M.save("trip_ticket", t, existing) : M.save("trip_ticket", t);
}
export function checkTicketNo(no, id = null) {
  if (!Number.isInteger(no) || no <= 0) return "Enter the printed ticket number.";
  if (!bookletOf(no)) return `#${no} is not in any issued booklet (F-009). Ask the Dispatcher to record the booklet.`;
  const dup = tickets().find((t) => t.ticket_no === no && t.id !== id);
  return dup ? `#${no} is already encoded (${dup.prod_date}, ${dup.shift}).` : null;
}

// ------------------------------------------------------------------ cycle times (ORM-002 §6: load + haul + dump + return + queue)
/** a gap longer than this between two loads of the same truck is a break or breakdown, not a cycle */
export const MAX_CYCLE_MIN = 180;
export const routeOf = (t) => `${srcLabel(t) || "?"} → ${destLabel(t) || "?"}`;
/** per ticket: travel = loaded → received (min); cycle = this load → the same truck's next load in the shift (min) */
export function cycleRows(ts) {
  const byTruck = {};
  for (const t of ts.filter((x) => counted(x) && x.time_loaded)) (byTruck[`${t.truck_id}|${t.prod_date}|${t.shift}`] ||= []).push(t);
  const out = [];
  for (const list of Object.values(byTruck)) {
    list.sort((a, b) => ms(a.time_loaded) - ms(b.time_loaded));
    list.forEach((t, i) => {
      const nx = list[i + 1];
      const travel = t.time_received ? (ms(t.time_received) - ms(t.time_loaded)) / 60e3 : null;
      let cycle = nx ? (ms(nx.time_loaded) - ms(t.time_loaded)) / 60e3 : null;
      if (cycle != null && (cycle <= 0 || cycle > MAX_CYCLE_MIN)) cycle = null;
      out.push({ t, route: routeOf(t), truck: S.get("equipment_unit", t.truck_id)?.unit_no || "?", travel: travel != null && travel >= 0 ? travel : null, cycle });
    });
  }
  return out;
}
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
/** average travel and cycle per route (or per truck): {key, trips, travel, cycle, n} */
export function cycleSummary(ts, by = "route") {
  const g = {};
  for (const r of cycleRows(ts)) (g[r[by]] ||= []).push(r);
  return Object.entries(g).map(([key, rs]) => ({ key, trips: rs.length, travel: avg(rs.map((r) => r.travel).filter((x) => x != null)),
    cycle: avg(rs.map((r) => r.cycle).filter((x) => x != null)), n: rs.filter((r) => r.cycle != null).length,
    wmt: rs.reduce((a, r) => a + (r.t.wmt || 0), 0) })).sort((a, b) => b.trips - a.trips);
}

/** shift reconciliation (SOP-005 §6.6, F-009): issued = received + void + in transit; misroutes; gaps in the series */
export function reconcile(date, code, areaId = null) {
  const ts = shiftTickets(date, code, areaId);
  const nos = ts.map((t) => t.ticket_no).sort((a, b) => a - b);
  const gaps = [];
  for (let i = 1; i < nos.length; i++) for (let n = nos[i - 1] + 1; n < nos[i] && gaps.length < 30; n++) {
    if (S.live("ticket_booklet").some((b) => n >= b.series_from && n <= b.series_to) && !tickets().some((t) => t.ticket_no === n)) gaps.push(n);
  }
  return { issued: ts.length, received: ts.filter((t) => t.ticket_state === "received").length, misroute: ts.filter((t) => t.ticket_state === "misroute").length,
    void: ts.filter((t) => t.ticket_state === "void").length, transit: ts.filter((t) => t.ticket_state === "loaded").length, gaps, tickets: ts };
}

// ------------------------------------------------------------------ production totals
function add(map, k, t) {
  const o = map[k] || (map[k] = { trips: 0, wmt: 0, bcm: 0 });
  o.trips++; o.wmt += t.wmt || 0; o.bcm += t.bcm || 0;
}
/** totals of counted loads, by material, ore class, source, destination, truck owner and truck */
export function production(ts) {
  const out = { all: { trips: 0, wmt: 0, bcm: 0 }, material: {}, cls: {}, source: {}, dest: {}, owner: {}, truck: {}, area: {} };
  for (const t of ts.filter(counted)) {
    add(out, "all", t);
    add(out.material, t.material, t);
    if (["ore", "lowgrade"].includes(t.material)) add(out.cls, t.ore_class || "–", t);
    add(out.source, srcLabel(t) || "–", t);
    add(out.dest, destLabel(t) || "–", t);
    const tr = S.get("equipment_unit", t.truck_id);
    add(out.owner, ownerName(tr), t);
    add(out.truck, tr?.unit_no || "–", t);
    add(out.area, areaName(t.area_id) || "–", t);
  }
  return out;
}
/** ore WMT and waste WMT moved from the pits (reclaim and port deliveries are not production) */
export function pitOutput(ts) {
  const pit = ts.filter((t) => counted(t) && t.source_kind !== "pile");
  return { oreWmt: psum(pit.filter((t) => ["ore", "lowgrade"].includes(t.material)).map((t) => t.wmt || 0)),
    wasteWmt: psum(pit.filter((t) => ["waste", "topsoil"].includes(t.material)).map((t) => t.wmt || 0)),
    oreTrips: pit.filter((t) => ["ore", "lowgrade"].includes(t.material)).length, wasteTrips: pit.filter((t) => ["waste", "topsoil"].includes(t.material)).length };
}
export const ticketsBetween = (d1, d2) => tickets().filter((t) => t.prod_date >= d1 && t.prod_date <= d2);

// ---------------------------------------------------------------- monthly production keyed from the old reports
// The 2026 season was run on paper, so there are no tickets behind it. Where a month has imported rows, those rows
// ARE the production figure for that month and the tickets are not consulted: that keeps the two from being added up.
export const prodImported = () => S.live("mpd_production");
export const prodMonths = () => [...new Set(prodImported().map((r) => r.period))].sort();
const lastDay = (period) => { const [y, m] = period.split("-").map(Number); return `${period}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`; };
/** the whole months a window covers, or null when it does not start on a 1st and end on a month end */
export function wholeMonths(d1, d2) {
  if (!/^\d{4}-\d{2}-01$/.test(d1) || d2 !== lastDay(d2.slice(0, 7))) return null;
  const out = [];
  for (let p = d1.slice(0, 7); p <= d2.slice(0, 7); ) {
    out.push(p);
    const [y, m] = p.split("-").map(Number);
    p = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  }
  return out;
}
/** ore for a row: the typed total, else the classes added up */
export const oreOf = (r) => (r.ore_wmt != null ? r.ore_wmt : psum([r.limonite_wmt, r.transition_wmt, r.saprolite_wmt, r.lowgrade_wmt].map((x) => x || 0)));
export const wasteOf = (r) => psum([r.waste_wmt, r.topsoil_wmt].map((x) => x || 0));
/** the imported figure for a window, or null when the window is not made of imported whole months */
export function importedTotal(d1, d2, pick) {
  const ms = wholeMonths(d1, d2);
  if (!ms) return null;
  const rows = prodImported();
  const have = new Set(rows.map((r) => r.period));
  if (!ms.every((p) => have.has(p))) return null;                     // a part-imported window would mix sources
  const inWin = rows.filter((r) => ms.includes(r.period));
  const v = psum(inWin.map((r) => pick(r) || 0));
  return Number.isFinite(v) ? v : null;
}
/** weighted average grade over the imported months of a window (weighted by ore), or null */
export function importedGrade(d1, d2, el) {
  const ms = wholeMonths(d1, d2);
  if (!ms) return null;
  const rows = prodImported().filter((r) => ms.includes(r.period) && r[el] != null && oreOf(r) > 0);
  if (!rows.length) return null;
  const w = psum(rows.map((r) => oreOf(r)));
  return w ? psum(rows.map((r) => oreOf(r) * r[el])) / w : null;
}
/** does this month come from the import rather than from tickets? (for the "where this came from" note) */
export const monthIsImported = (period) => prodImported().some((r) => r.period === period);
/** what a monthly row is reported against: a mining area, else its tenement, else the whole site */
export const prodWhere = (r) => (r.block_id ? S.get("mine_block", r.block_id)?.block_code || "?"
  : r.area_id ? S.get("mine_area", r.area_id)?.name || "?" : "whole site");

// ------------------------------------------------------------------ line-up (SOP-001, F-001) and plan
export const lineups = () => S.live("shift_lineup").sort((a, b) => (b.prod_date + b.shift).localeCompare(a.prod_date + a.shift));
export const lineupFor = (date, code, areaId = null) => S.live("shift_lineup").filter((l) => l.prod_date === date && l.shift === code && (!areaId || l.area_id === areaId));
export const J = (x, d) => (typeof x === "string" ? (() => { try { return JSON.parse(x); } catch { return d; } })() : (x ?? d));
/** planned ore WMT and waste WMT from the line-up targets */
export function planOf(ls) {
  let wmt = 0, waste = 0;
  for (const l of ls) for (const u of J(l.units, [])) { wmt += Number(u.target_wmt || 0); waste += Number(u.target_waste_wmt ?? u.target_bcm ?? 0); }
  return { wmt, waste };
}
/** trucks per loading unit in a line-up (match factor needs cycle times; this is the count the Foreman balances) */
export function trucksPerLoader(l) {
  const us = J(l.units, []);
  const loaders = us.filter((u) => LOADERS.includes(S.get("equipment_unit", u.unit_id)?.equip_type)).length;
  const trucks = us.filter((u) => TRUCKS.includes(S.get("equipment_unit", u.unit_id)?.equip_type)).length;
  return loaders ? trucks / loaders : null;
}

// ------------------------------------------------------------------ shift lock (SOP-011 §6.2)
export const lockFor = (date, code, areaId = null) => S.live("shift_lock").find((l) => l.prod_date === date && l.shift === code && (l.area_id || null) === (areaId || null)) || null;
export const isLocked = (date, code, areaId = null) => S.live("shift_lock").some((l) => l.prod_date === date && l.shift === code && l.locked_at && (!l.area_id || l.area_id === areaId));
/** hours after shift end (the SOP allows 3 h for encoding and lock) */
export const hoursAfterShift = (date, code) => (Date.now() - ms(shiftWindow(date, code)[1])) / 3600e3;

// ------------------------------------------------------------------ stockyard (SOP-006/007, F-010)
export function pileMoves(p) {
  const ins = tickets().filter((t) => arrived(t) && t.dest_kind === "pile" && t.dest_pile_id === p.id);
  const outs = tickets().filter((t) => counted(t) && t.source_kind === "pile" && t.source_pile_id === p.id);
  return { ins, outs, inWmt: psum(ins.map((t) => t.wmt || 0)), outWmt: psum(outs.map((t) => t.wmt || 0)) };
}
export const pileBalance = (p) => { const m = pileMoves(p); return m.inWmt - m.outWmt; };
/** daily stockyard inventory (MPTS Daily Stockyard Inventory Report): opening, in, out, closing per pile */
export function inventory(date) {
  return piles(null, true).map((p) => {
    const m = pileMoves(p);
    const inBefore = psum(m.ins.filter((t) => t.prod_date < date).map((t) => t.wmt || 0)), outBefore = psum(m.outs.filter((t) => t.prod_date < date).map((t) => t.wmt || 0));
    const inDay = psum(m.ins.filter((t) => t.prod_date === date).map((t) => t.wmt || 0)), outDay = psum(m.outs.filter((t) => t.prod_date === date).map((t) => t.wmt || 0));
    const open = inBefore - outBefore;
    return { p, open, inDay, outDay, close: open + inDay - outDay };
  }).filter((r) => Math.abs(r.open) > 0.01 || r.inDay || r.outDay || r.p.pile_state !== "DEPLETED");
}

// ------------------------------------------------------------------ reports (MPTS formats, SOP-011)
const n = (x) => (x == null ? null : Math.round(x));
function sigs() {
  const users = S.all("app_user").filter((u) => u.active);
  const by = (role) => users.find((u) => u.role === role)?.full_name || "";
  return [Sig("Prepared by", by("dispatcher"), "Dispatcher"), Sig("Verified by", by("mine_foreman"), "Mine Foreman"),
    Sig("Approved by", by("mpd_superintendent"), "Mine Production Superintendent")];
}
const groupTable = (title, map) => Table(title, [Col("Item", 36), Col("Trips", 10, "n0", "right"), Col("WMT", 12, "n0", "right")],
  Object.entries(map).sort((a, b) => b[1].trips - a[1].trips).map(([k, v]) => [k, v.trips, n(v.wmt) || null]),
  ["TOTAL", psum(Object.values(map).map((v) => v.trips)), n(psum(Object.values(map).map((v) => v.wmt))) || null]);

export function shiftReport(date, code, areaId = null) {
  const r = reconcile(date, code, areaId);
  const p = production(r.tickets);
  const po = pitOutput(r.tickets);
  const plan = planOf(lineupFor(date, code, areaId));
  const lock = lockFor(date, code, areaId);
  const logs = S.live("shift_log").filter((l) => l.prod_date === date && l.shift === code && (!areaId || !l.area_id || l.area_id === areaId))
    .sort((a, b) => ms(a.log_time) - ms(b.log_time));
  const blocks = [
    KV(null, [["Production day", date, ""], ["Shift", SHIFT_LABEL[code], ""], ["Tenement", areaId ? areaName(areaId) : "All tenements", ""],
      ["Ore from pits", n(po.oreWmt), "WMT"], ["Plan (line-up)", n(plan.wmt) || null, "WMT"],
      ["Waste from pits", n(po.wasteWmt), "WMT"], ["Plan (line-up)", n(plan.waste) || null, "WMT"],
      ["Tickets issued / received / misroute / void / in transit", `${r.issued} / ${r.received} / ${r.misroute} / ${r.void} / ${r.transit}`, ""],
      ["Shift locked", lock?.locked_at ? new DT(ms(lock.locked_at)) : "Not yet", ""]]),
    groupTable("By ore class", p.cls), groupTable("By material", Object.fromEntries(Object.entries(p.material).map(([k, v]) => [MATERIALS.find((m) => m[0] === k)?.[1] || k, v]))),
    groupTable("By source", p.source), groupTable("By destination", p.dest), groupTable("By truck owner", p.owner)];
  const cyc = cycleSummary(r.tickets, "route");
  if (cyc.length) blocks.push(cycleTable("Cycle times by route", cyc, "Route (source → destination)"));
  if (logs.length) blocks.push(Table("Shift log (F-002)", [Col("Time", 12, "dt"), Col("Type", 14), Col("Unit / area", 14), Col("Description", 40), Col("TARP", 9)],
    logs.map((l) => [new DT(ms(l.log_time)), LOG_KINDS.find((k) => k[0] === l.kind)?.[1] || l.kind, l.unit_area || "", l.description || "", l.tarp_level || ""])));
  return { title: "Shift Production Report", subtitle: `${shiftName(date, code)}${areaId ? ` · ${areaName(areaId)}` : ""}`, landscape: false, blocks,
    signatories: sigs(), status: lock?.approved_at ? "approved" : "draft", stem: `MPD_Shift_${date}_${code}` };
}

export function dailyReport(date) {
  const day = tickets().filter((t) => t.prod_date === date);
  const mStart = `${date.slice(0, 8)}01`;
  const mtd = ticketsBetween(mStart, date);
  const pd = pitOutput(day), pm = pitOutput(mtd);
  const plD = planOf(S.live("shift_lineup").filter((l) => l.prod_date === date));
  const plM = planOf(S.live("shift_lineup").filter((l) => l.prod_date >= mStart && l.prod_date <= date));
  const pc = (a, b) => (b ? (100 * a) / b : null);
  const byClass = (ts) => production(ts.filter((t) => t.source_kind !== "pile")).cls;
  const cd = byClass(day), cm = byClass(mtd);
  const classes = [...new Set([...Object.keys(cd), ...Object.keys(cm)])].sort();
  const locks = ["day", "night"].map((c) => lockFor(date, c));
  const approved = locks.every((l) => l?.approved_at);
  const blocks = [
    KV(null, [["Production day", date, ""], ["Day shift", locks[0]?.locked_at ? "Locked" : "Open", ""], ["Night shift", locks[1]?.locked_at ? "Locked" : "Open", ""]]),
    Table("Production against plan", [Col("Item", 26), Col("Day actual", 11, "n0", "right"), Col("Day plan", 11, "n0", "right"), Col("Day %", 8, "n1", "right"),
      Col("MTD actual", 12, "n0", "right"), Col("MTD plan", 12, "n0", "right"), Col("MTD %", 8, "n1", "right")],
      [["Ore (WMT)", n(pd.oreWmt), n(plD.wmt) || null, pc(pd.oreWmt, plD.wmt), n(pm.oreWmt), n(plM.wmt) || null, pc(pm.oreWmt, plM.wmt)],
        ["Waste (WMT)", n(pd.wasteWmt), n(plD.waste) || null, pc(pd.wasteWmt, plD.waste), n(pm.wasteWmt), n(plM.waste) || null, pc(pm.wasteWmt, plM.waste)],
        ["Total material (WMT)", n(pd.oreWmt + pd.wasteWmt), n(plD.wmt + plD.waste) || null, pc(pd.oreWmt + pd.wasteWmt, plD.wmt + plD.waste),
          n(pm.oreWmt + pm.wasteWmt), n(plM.wmt + plM.waste) || null, pc(pm.oreWmt + pm.wasteWmt, plM.wmt + plM.waste)],
        ["Stripping ratio (waste ÷ ore, WMT)", pd.oreWmt ? +(pd.wasteWmt / pd.oreWmt).toFixed(2) : null, null, null, pm.oreWmt ? +(pm.wasteWmt / pm.oreWmt).toFixed(2) : null, null, null],
        ["Ore trips", pd.oreTrips, null, null, pm.oreTrips, null, null], ["Waste trips", pd.wasteTrips, null, null, pm.wasteTrips, null, null]]),
    Table("Ore by class (WMT)", [Col("Class", 20), Col("Day", 12, "n0", "right"), Col("MTD", 12, "n0", "right")],
      classes.map((c) => [c, n(cd[c]?.wmt) || null, n(cm[c]?.wmt) || null]),
      ["TOTAL", n(psum(classes.map((c) => cd[c]?.wmt || 0))), n(psum(classes.map((c) => cm[c]?.wmt || 0)))]),
  ];
  const inv = inventory(date);
  blocks.push(Table("Stockyard closing (WMT)", [Col("Pile", 26), Col("Class", 12), Col("Status", 14), Col("Closing", 12, "n0", "right")],
    inv.filter((r) => Math.abs(r.close) > 0.5).map((r) => [pileLabel(r.p), r.p.ore_class || "", r.p.pile_state, n(r.close)]),
    ["TOTAL", "", "", n(psum(inv.map((r) => r.close)))]));
  return { title: "Daily Production Report", subtitle: date, landscape: false, blocks, signatories: sigs(), status: approved ? "approved" : "draft", stem: `MPD_Daily_${date}` };
}

export function inventoryReport(date) {
  const inv = inventory(date);
  const t = Table(null, [Col("Pile", 24), Col("Class", 11), Col("Status", 13), Col("Opening", 11, "n0", "right"), Col("In", 10, "n0", "right"),
    Col("Out", 10, "n0", "right"), Col("Closing", 11, "n0", "right"), Col("Ni %", 7, "n2", "right"), Col("Fe %", 7, "n2", "right")],
    inv.map((r) => [pileLabel(r.p), r.p.ore_class || "", r.p.pile_state, n(r.open), n(r.inDay) || null, n(r.outDay) || null, n(r.close), r.p.ni ?? null, r.p.fe ?? null]),
    ["TOTAL", "", "", n(psum(inv.map((r) => r.open))), n(psum(inv.map((r) => r.inDay))), n(psum(inv.map((r) => r.outDay))), n(psum(inv.map((r) => r.close))), null, null],
    "Book inventory from trip tickets (truck factors); adjusted to the monthly MPE survey.");
  return { title: "Daily Stockyard Inventory", subtitle: date, landscape: true, blocks: [t], signatories: sigs(), status: "draft", stem: `MPD_Inventory_${date}` };
}

export function contractorSummary(y, m) {
  const d1 = `${y}-${String(m + 1).padStart(2, "0")}-01`, d2 = `${y}-${String(m + 1).padStart(2, "0")}-31`;
  const ts = ticketsBetween(d1, d2).filter(counted);
  const rows = {};
  for (const t of ts) {
    const tr = S.get("equipment_unit", t.truck_id);
    const k = [ownerName(tr), tr?.unit_no || "–", MATERIALS.find((x) => x[0] === t.material)?.[1] || t.material, destLabel(t)].join("\u0001");
    add(rows, k, t);
  }
  const list = Object.entries(rows).map(([k, v]) => [...k.split("\u0001"), v.trips, n(v.wmt) || null]).sort((a, b) => a.join().localeCompare(b.join()));
  const t = Table(null, [Col("Owner", 16), Col("Truck", 10), Col("Material", 11), Col("Destination", 24), Col("Trips", 8, "n0", "right"),
    Col("WMT", 12, "n0", "right")], list,
    ["TOTAL", "", "", "", psum(list.map((r) => r[4])), n(psum(list.map((r) => r[5] || 0)))],
    "Trips without a signed ticket are not paid (SOP-005 §6.7). Countersigned by the contractor; tonnage verified by MPE against the monthly survey.");
  return { title: "Contractor Trip Summary", subtitle: `${["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m]} ${y}`,
    landscape: true, blocks: [t], signatories: [Sig("Prepared by", "", "Dispatcher"), Sig("Countersigned by", "", "Contractor Supervisor"),
      Sig("Approved by", S.all("app_user").find((u) => u.role === "mpd_superintendent")?.full_name || "", "Mine Production Superintendent")],
    status: "draft", stem: `MPD_Contractor_Trips_${y}_${m + 1}` };
}

const m1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
const cycleTable = (title, rows, label) => Table(title, [Col(label, 40), Col("Trips", 8, "n0", "right"), Col("WMT", 10, "n0", "right"),
  Col("Ave travel min (load→receive)", 14, "n1", "right"), Col("Ave cycle min", 12, "n1", "right"), Col("Cycles", 8, "n0", "right")],
  rows.map((r) => [r.key, r.trips, n(r.wmt) || null, m1(r.travel), m1(r.cycle), r.n]), null,
  `Cycle = from a truck's load to its next load in the same shift (load + haul + dump + return + queue); gaps over ${MAX_CYCLE_MIN} min are breaks or breakdowns and are left out.`);
export function cycleReport(d1, d2) {
  const ts = ticketsBetween(d1, d2);
  return { title: "Haul Cycle Times", subtitle: d1 === d2 ? d1 : `${d1} to ${d2}`, landscape: true,
    blocks: [cycleTable("By route", cycleSummary(ts, "route"), "Route (source → destination)"), cycleTable("By dump truck", cycleSummary(ts, "truck"), "Truck")],
    signatories: sigs(), status: "draft", stem: `MPD_Cycle_Times_${d1}_${d2}` };
}

// ------------------------------------------------------------------ dashboard figures
export function kpis(date) {
  const mStart = `${date.slice(0, 8)}01`, yStart = `${date.slice(0, 4)}-01-01`;
  const day = tickets().filter((t) => t.prod_date === date), mtd = ticketsBetween(mStart, date), ytd = ticketsBetween(yStart, date);
  const plM = planOf(S.live("shift_lineup").filter((l) => l.prod_date >= mStart && l.prod_date <= date));
  const miss = mtd.filter((t) => t.ticket_state === "misroute").length;
  const recShifts = []; for (const l of S.live("shift_lock")) if (l.prod_date >= mStart && l.locked_at) recShifts.push(l);
  const inv = piles(null, false).map((p) => ({ p, bal: pileBalance(p) }));
  const rainH = S.live("shift_log").filter((l) => l.prod_date >= mStart && l.kind === "tarp" && ["alert", "alarm", "emergency"].includes(l.tarp_level)).length;
  const byDay = {};
  for (const t of mtd.filter((x) => counted(x) && x.source_kind !== "pile" && ["ore", "lowgrade"].includes(x.material))) byDay[t.prod_date] = (byDay[t.prod_date] || 0) + (t.wmt || 0);
  return { day: pitOutput(day), mtd: pitOutput(mtd), ytd: pitOutput(ytd), plan: plM, misroutes: miss, locked: recShifts.length,
    clsMtd: production(mtd.filter((t) => t.source_kind !== "pile")).cls, inv, rainHolds: rainH, byDay, mStart };
}
