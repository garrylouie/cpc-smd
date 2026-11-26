// Time, numbers and ids. All stored times are naive UTC ISO strings ("2026-07-31T02:20:00"), the same as the
// desktop app and the server. Local time is fixed UTC+8 (Asia/Manila, no daylight saving) on every phone.
export const LOCAL_OFFSET_H = 8;
export const DAY_SHIFT_START_H = 7;
export const NIGHT_SHIFT_START_H = 19;
export const DESPATCH_PCT = 0.5;
export const DEFAULT_GRACE_H = 12;

const pad = (n, w = 2) => String(n).padStart(w, "0");
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** naive UTC ISO string -> epoch ms */
export function ms(iso) {
  if (!iso) return null;
  if (typeof iso === "number") return iso;
  const s = String(iso).replace(" ", "T").replace(/(\.\d{3})\d+/, "$1").replace(/Z$|[+-]00:?00$/, "");
  return Date.parse(s + "Z");
}

/** epoch ms -> naive UTC ISO string (seconds precision) */
export function iso(t) {
  if (t == null) return null;
  return new Date(t).toISOString().slice(0, 19);
}

export const nowIso = () => iso(Date.now());

/** epoch ms -> {y,m,d,H,M,wd} in site local time */
export function local(t) {
  if (t == null) return null;
  const d = new Date(t + LOCAL_OFFSET_H * 3600e3);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), H: d.getUTCHours(), M: d.getUTCMinutes(),
           wd: d.getUTCDay() };
}

/** site-local parts -> epoch ms */
export function fromLocal(y, m, d, H = 0, M = 0) {
  return Date.UTC(y, m, d, H, M) - LOCAL_OFFSET_H * 3600e3;
}

/** "26-Nov-2026 1430H" like the desktop app */
export function fmt(isoOrMs, withDate = true) {
  const t = ms(isoOrMs);
  if (t == null) return "";
  const l = local(t);
  const hm = `${pad(l.H)}${pad(l.M)}H`;
  return withDate ? `${pad(l.d)}-${MON[l.m]}-${l.y} ${hm}` : hm;
}

export const fmtDate = (isoOrMs) => { const l = local(ms(isoOrMs)); return l ? `${pad(l.d)} ${MON[l.m]} ${l.y}` : ""; };
export const fmtDay = (isoOrMs) => { const l = local(ms(isoOrMs)); return l ? `${pad(l.d)} ${MON[l.m]}` : ""; };
export const monthName = (m) => MON[m];
export const dayName = (wd) => DAYS[wd];

/** value for <input type="datetime-local"> in site local time */
export function toInput(isoOrMs) {
  const t = ms(isoOrMs);
  if (t == null) return "";
  const l = local(t);
  return `${l.y}-${pad(l.m + 1)}-${pad(l.d)}T${pad(l.H)}:${pad(l.M)}`;
}

/** <input type="datetime-local"> value (site local) -> naive UTC ISO */
export function fromInput(v) {
  if (!v) return null;
  const [d, tm] = v.split("T");
  const [y, m, dd] = d.split("-").map(Number);
  const [H, M] = (tm || "00:00").split(":").map(Number);
  return iso(fromLocal(y, m - 1, dd, H, M));
}

/** "07d 20h 14m" like the desktop app */
export function dhm(days) {
  const sign = days < 0 ? "-" : "";
  const m = Math.round(Math.abs(days) * 1440);
  return `${sign}${pad(Math.floor(m / 1440))}d ${pad(Math.floor((m % 1440) / 60))}h ${pad(m % 60)}m`;
}

export const n0 = (v) => (v == null || isNaN(v) ? "–" : Math.round(v).toLocaleString("en-US"));
export const n2 = (v) => (v == null || isNaN(v) ? "–" : Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
export const n4 = (v) => (v == null || isNaN(v) ? "–" : Number(v).toFixed(4));
export const pct = (v, dp = 0) => (v == null || isNaN(v) ? "–" : `${(v * 100).toFixed(dp)}%`);

export function uuid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** current shift (site local): {date:"YYYY-MM-DD", code:"day"|"night"} */
export function currentShiftKey(t = Date.now()) {
  const l = local(t);
  if (l.H >= DAY_SHIFT_START_H && l.H < NIGHT_SHIFT_START_H) return { date: ymd(l), code: "day" };
  if (l.H >= NIGHT_SHIFT_START_H) return { date: ymd(l), code: "night" };
  const y = local(t - 86400e3);
  return { date: ymd(y), code: "night" };
}
const ymd = (l) => `${l.y}-${pad(l.m + 1)}-${pad(l.d)}`;

/** UTC start/end (ISO) of a shift */
export function shiftWindow(dateStr, code) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const h = code === "day" ? DAY_SHIFT_START_H : NIGHT_SHIFT_START_H;
  const a = fromLocal(y, m - 1, d, h);
  return [iso(a), iso(a + 12 * 3600e3)];
}

export function greeting(t = Date.now()) {
  const h = local(t).H;
  return h >= 5 && h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

const NS_SEED = "6f1c2d3e-0000-4000-8000-c0c5d0000001";      // same namespace as the desktop's seed_id()
/** RFC 4122 name-based UUID (v5, SHA-1) – identical to Python uuid.uuid5 */
export async function uuid5(name, ns = NS_SEED) {
  const nsBytes = Uint8Array.from(ns.replace(/-/g, "").match(/../g).map((x) => parseInt(x, 16)));
  const data = new Uint8Array([...nsBytes, ...new TextEncoder().encode(name)]);
  const hb = new Uint8Array(await crypto.subtle.digest("SHA-1", data)).slice(0, 16);
  hb[6] = (hb[6] & 0x0f) | 0x50;
  hb[8] = (hb[8] & 0x3f) | 0x80;
  const hx = [...hb].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hx.slice(0, 8)}-${hx.slice(8, 12)}-${hx.slice(12, 16)}-${hx.slice(16, 20)}-${hx.slice(20)}`;
}
