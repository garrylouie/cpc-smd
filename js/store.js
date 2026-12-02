// Offline store: every table lives in IndexedDB and in memory (a season is a few thousand rows).
// Same tables and columns as the desktop app and the server.
const DB_NAME = "cpc_smd";
const DB_VERSION = 10;                        // 5: Mine Production (MPTS) · 6: HRA, ENV rainfall, MPE plan · 7: roster schemes, leave rules, appraisal, haul routes, incentive rates · 8: payroll summary · 9: operator hours · 10: monthly production
// Bump DB_VERSION whenever a table is added to SYNCED: without it an existing database keeps the old stores and the new table is missing.

export const REFERENCE = ["site", "activity_category", "app_role_def", "app_user", "department"];
export const SYNCED = ["anchorage_point", "loading_point", "craft", "personnel", "vessel", "work_shift", "nomination",
  "nomination_eta", "draft_survey_report", "lct_trip", "vessel_position", "shift_attendance", "turnover_report",
  "sof_event", "contractor", "lct_trip_load",
  "mine_area", "mine_block", "equipment_unit", "dump", "truck_factor", "stock_pile", "shift_lineup", "shift_log", "ticket_booklet",
  "trip_ticket", "shift_lock", "reclaim_instruction",
  "unit_status", "smr_reading", "work_order", "pm_extension", "fuel_tank", "fuel_move", "fuel_dip",
  "hr_person", "hr_holiday", "hr_leave_credit", "hr_roster", "hr_attendance", "hr_ot", "hr_leave", "hr_cutoff", "hr_headcount", "hr_compliance", "hr_incident",
  "rain_gauge", "rain_log", "plan_target",
  "hr_tour_scheme", "hr_leave_rule", "hr_appraisal", "haul_route", "incentive_rate", "hr_payroll_summary", "hr_op_hours", "mpd_production"];
const KEY = { app_role_def: "code", department: "code" };
const EXTRA = ["outbox", "audit", "conflicts", "state"];

let idb = null;
export const mem = {};          // table -> Map(id -> row)
export const rev = {};          // table -> change counter (for memoised indexes)
const bump = (t) => { rev[t] = (rev[t] || 0) + 1; };

function req(r) {
  return new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
}

export async function open(name = DB_NAME) {
  idb = await new Promise((ok, no) => {
    const r = indexedDB.open(name, DB_VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      for (const t of [...REFERENCE, ...SYNCED]) if (!d.objectStoreNames.contains(t)) d.createObjectStore(t, { keyPath: KEY[t] || "id" });
      if (!d.objectStoreNames.contains("outbox")) d.createObjectStore("outbox", { keyPath: "seq", autoIncrement: true });
      if (!d.objectStoreNames.contains("audit")) d.createObjectStore("audit", { keyPath: "local_id", autoIncrement: true });
      if (!d.objectStoreNames.contains("conflicts")) d.createObjectStore("conflicts", { keyPath: "id", autoIncrement: true });
      if (!d.objectStoreNames.contains("state")) d.createObjectStore("state", { keyPath: "k" });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  for (const t of [...REFERENCE, ...SYNCED]) {
    // a store can be missing if a release added the table without bumping DB_VERSION: carry on empty rather than failing to start
    const rows = idb.objectStoreNames.contains(t) ? await req(idb.transaction(t).objectStore(t).getAll()) : [];
    mem[t] = new Map(rows.map((r) => [r[KEY[t] || "id"], r])); bump(t);
  }
}

/** close the database connection (an upgrade in another tab, or a test rebuilding the database) */
export function close() { idb?.close(); idb = null; }

export const keyOf = (t) => KEY[t] || "id";
export const all = (t) => [...(mem[t]?.values() || [])];
export const live = (t) => all(t).filter((r) => !r.deleted_at);
export const get = (t, id) => (id == null ? null : mem[t]?.get(id) || null);

/** write rows into a table (memory + disk) */
export async function put(t, rows) {
  if (!rows.length) return;
  const tx = idb.transaction(t, "readwrite");
  const st = tx.objectStore(t);
  for (const r of rows) { st.put(r); mem[t].set(r[keyOf(t)], r); }
  bump(t);
  await new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = () => no(tx.error); });
}

export async function remove(t, ids) {
  const tx = idb.transaction(t, "readwrite");
  for (const id of ids) { tx.objectStore(t).delete(id); mem[t]?.delete(id); }
  bump(t);
  await new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = () => no(tx.error); });
}

/** a row change plus its outbox entry and audit entry, in one transaction */
export async function writeLocal(t, row, auditRow) {
  const tx = idb.transaction([t, "outbox", "audit"], "readwrite");
  tx.objectStore(t).put(row);
  tx.objectStore("outbox").add({ table: t, row_id: row.id, payload: row, queued_at: Date.now() });
  if (auditRow) tx.objectStore("audit").add(auditRow);
  await new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = () => no(tx.error); });
  mem[t].set(row.id, row);
  bump(t);
}
/** index of live rows by key(row), rebuilt only when the table changed */
const idx = {};
export function indexBy(t, name, key) {
  const k = `${t}:${name}`, cur = idx[k];
  if (cur && cur.rev === (rev[t] || 0) && cur.size === (mem[t]?.size || 0)) return cur.map;
  const map = new Map();
  for (const r of live(t)) { const kk = key(r); const a = map.get(kk); if (a) a.push(r); else map.set(kk, [r]); }
  idx[k] = { rev: rev[t] || 0, size: mem[t]?.size || 0, map };
  return map;
}

export async function list(store) {
  return req(idb.transaction(store).objectStore(store).getAll());
}
export async function count(store) {
  return req(idb.transaction(store).objectStore(store).count());
}
export async function del(store, keys) {
  const tx = idb.transaction(store, "readwrite");
  for (const k of keys) tx.objectStore(store).delete(k);
  await new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = () => no(tx.error); });
}
export async function add(store, v) {
  const tx = idb.transaction(store, "readwrite");
  tx.objectStore(store).add(v);
  await new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = () => no(tx.error); });
}
export async function getState(k, dflt = null) {
  const r = await req(idb.transaction("state").objectStore("state").get(k));
  return r ? r.v : dflt;
}
export async function setState(k, v) {
  const tx = idb.transaction("state", "readwrite");
  tx.objectStore("state").put({ k, v });
  await new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = () => no(tx.error); });
}

/** everything on this device, for a backup file */
export async function dump() {
  const out = { tables: {}, outbox: await list("outbox"), conflicts: await list("conflicts") };
  for (const t of [...REFERENCE, ...SYNCED]) out.tables[t] = all(t);
  return out;
}

/** forget everything on this phone (used when a different person signs in) */
export async function wipe() {
  for (const t of [...REFERENCE, ...SYNCED, ...EXTRA]) {
    const tx = idb.transaction(t, "readwrite");
    tx.objectStore(t).clear();
    await new Promise((ok) => { tx.oncomplete = ok; });
    if (mem[t]) mem[t].clear();
  }
}
