// Screens. Each view(root, app) renders into root; app = {nomId, nom(), go(route), refresh()}.
import * as S from "./store.js";
import * as M from "./model.js";
import * as HR from "./hra.js";
import * as L from "./laytime.js";
import * as A from "./alerts.js";
import { h, sheet, toast, confirm, ask, field, select, ring, bars, rows, card, chip, statusChip, isWide } from "./ui.js";
import { currentShiftKey, dhm, fmt, fmtDate, fmtDay, fromInput, greeting, local, ms, n0, n2, n4, nowIso, pct, toInput,
         monthName, dayName, iso } from "./util.js";
import * as Sync from "./sync.js";
import * as R from "./reports.js";
import { openReport } from "./views2.js";
import { dashCompare } from "./vesselviews.js";
import { buildForm } from "./forms.js";

const needNom = (root, app) => {
  if (app.nom()) return false;
  root.append(card(null, h("p", { class: "empty" }, "Choose a shipment at the top first.")));
  return true;
};
const nowBtn = (inp) => h("button", { class: "btn small now", type: "button", onclick: () => { inp.value = toInput(Date.now()); } }, "Now");
const dtInput = (v) => h("input", { type: "datetime-local", value: toInput(v || Date.now()) });

// ================================================================ HOME (M7)
/** the screen that opens a department; departments not yet live open a placeholder dashboard */
export const deptRoute = (code) => ({ SMD: "home", MPD: "mpd", EMD: "emd", SCM: "scm", HRA: "hra", ENV: "env", MPE: "mpe" })[code] || `d_${code}`;
/** YTD cards on the Dashboard summary, registered by each live department's screens */
export const SUMMARY_CARDS = {};
/** departments this person works in (TO CPC-DIN-ORM-001 order) */
export function myDepts() {
  const all = S.all("department").filter((d) => d.active !== false && d.in_nav !== false).sort((a, b) => a.sort_order - b.sort_order);
  const mine = M.deptsOf(M.me());
  return mine.includes("*") ? all : all.filter((d) => mine.includes(d.code));
}
export function curDept() {
  const ds = myDepts();
  let c = null;
  try { c = localStorage.getItem("cpc_dept"); } catch { /* storage off */ }
  return ds.find((d) => d.code === c) || ds.find((d) => d.code === "SMD") || ds[0] || null;
}

/** Admins: how full the free database and file store are (warns at 70 %) */
function storageCard(root) {
  const box = card("Storage (free plan)", h("div", { class: "muted" }, "Checking…"));
  root.append(box);
  M.ctx.cloud.rpc("storage_usage").then((u) => {
    if (!u) throw new Error("no data");
    const line = (label, used, lim) => {
      const f = lim ? used / lim : 0;
      return h("div", {}, h("div", { class: "meterrow" }, h("span", {}, label), h("b", {}, `${(used / 1048576).toFixed(1)} MB of ${(lim / 1048576).toFixed(0)} MB · ${pct(f)}`)),
        h("div", { class: "meter" }, h("div", { class: f >= 0.9 ? "bad" : f >= 0.7 ? "warn" : "", style: `width:${Math.min(100, f * 100).toFixed(1)}%` })));
    };
    const warn = u.db_bytes / u.db_limit >= 0.7 || u.file_bytes / u.file_limit >= 0.7;
    box.querySelector(".muted").replaceWith(h("div", {}, line("Database", u.db_bytes, u.db_limit), line("Photos / files", u.file_bytes, u.file_limit),
      warn ? h("p", { class: "bad" }, "Above 70 %. Export a backup, clear old photos, or plan the upgrade (Supabase Pro US$25/month).") : null));
  }).catch(() => { box.querySelector(".muted").textContent = "Needs signal to check storage."; });
}

/** dashboard of a department not yet live: what it will show */
export function deptHome(root, app, code) {
  const d = S.get("department", code);
  root.append(card(`${d?.name || code} (${code})`, h("div", { class: "muted" },
    `${d?.division || ""}. This department's dashboard and screens come next in the rollout, in the order of TO CPC-DIN-ORM-001. Its KPIs will follow the department SOP §7.0.`)));
}

/** year-to-date figures of Shipping and Marine for one year (season = calendar year) */
export function smdYtd(year) {
  const today = Date.now();
  const noms = S.live("nomination").filter((n) => n.season === year);
  let done = 0, active = 0, qty = 0, used = 0, desp = 0, dem = 0;
  const byMonth = Array(12).fill(0);
  for (const n of noms) {
    const [a, b] = M.laytimeWindow(n, M.eventsFor(n.id));
    if (a == null) continue;
    if (b == null) { active++; continue; }
    if (b > today) continue;
    const r = M.laytimeFor(n);
    const q = M.cargoQty(n) || 0;
    done++; qty += q; used += r.usedDays || 0; desp += r.despatchUsd || 0; dem += r.demurrageUsd || 0;
    byMonth[local(b).m] += q;
  }
  const ids = new Set(noms.map((n) => n.id));
  const trips = S.live("lct_trip").filter((t) => ids.has(t.nomination_id));
  const tlCpc = trips.reduce((s, t) => s + (t.tl_cpc || 0), 0), tlCon = trips.reduce((s, t) => s + (t.tl_mmo || 0), 0);
  return { nominated: noms.length, done, active, qty, rate: used > 0 ? qty / used : 0, desp, dem, trips: trips.length, tlCpc, tlCon, byMonth };
}

/** one page for all departments: year-to-date summary of every dashboard, with a year filter */
export function summary(root, app) {
  const years = app.seasons();
  const thisYear = new Date(Date.now() + 8 * 3600e3).getUTCFullYear();
  let y = Number(localStorage.getItem("cpc_sum_year")) || thisYear;
  if (!years.includes(y)) y = years.includes(thisYear) ? thisYear : years[0];
  const sel = h("select", { class: "season", "aria-label": "Year", onchange: () => { localStorage.setItem("cpc_sum_year", sel.value); app.refresh(); } },
    years.map((x) => h("option", { value: String(x) }, String(x))));
  sel.value = String(y);
  root.append(h("div", { class: "span-all sumbar" }, h("label", { class: "muted" }, "Year"), sel,
    h("span", { class: "muted" }, y === thisYear ? `Year to date – 1 Jan to ${fmtDay(Date.now())}` : y < thisYear ? `Full year ${y}` : `Year ${y} – nominations so far`)));
  if (M.canManage() && navigator.onLine && M.ctx.cloud) storageCard(root);
  const later = [];
  for (const d of myDepts()) {
    const go = () => app.go(deptRoute(d.code));
    if (SUMMARY_CARDS[d.code]) { root.append(SUMMARY_CARDS[d.code](y, app)); continue; }
    if (d.code !== "SMD") { later.push(d); continue; }
    {
      const k = smdYtd(y);
      const net = k.desp - k.dem;
      const c = card(`${d.name} (SMD)`, h("div", { class: "ringrow" },
        ring(k.nominated ? k.done / k.nominated : 0, `${k.done}/${k.nominated}`, "shipments done", "--good", "--accent", 112),
        h("div", { class: "kv kpis" }, kv("Cargo loaded", `${n0(k.qty)} WMT`), kv("Avg loading rate", k.rate ? `${n0(k.rate)} WMT/day` : "–"),
          kv("Loading now", String(k.active)), kv("Despatch earned", h("span", { class: "good" }, `USD ${n0(k.desp)}`)),
          kv("Demurrage", h("span", { class: k.dem ? "bad" : "" }, `USD ${n0(k.dem)}`)),
          kv("Net despatch", h("span", { class: net >= 0 ? "good" : "bad" }, `USD ${n0(net)}`)),
          kv("LCT trips", n0(k.trips)), kv("Truckloads", `${n0(k.tlCpc + k.tlCon)} (CPC ${n0(k.tlCpc)} · contr. ${n0(k.tlCon)})`))),
        h("button", { class: "btn small", style: "margin-top:10px", onclick: go }, "Open SMD dashboard ›"));
      c.classList.add("smdsum");
      c.append(h("div", { class: "smdchart" }, h("div", { class: "fl" }, "Cargo loaded per month (WMT)"),
        bars(k.byMonth.map((v, m) => ({ label: monthName(m), value: v })), " WMT", { height: 140, empty: "No completed shipments this year" })));
      c.classList.add("span-all");
      root.append(c);
    }
  }
  if (later.length) {
    const c = card("Other departments", h("div", { class: "muted" }, "Not live yet – each joins this summary when its dashboard is rolled out (TO CPC-DIN-ORM-001 order)."),
      h("div", { class: "chips" }, later.map((d) => h("button", { title: d.name, onclick: () => app.go(deptRoute(d.code)) }, `${d.code} · ${d.name}`))));
    c.classList.add("span-all");
    root.append(c);
  }
  const dash = h("div", { class: "dash" }, ...root.childNodes);
  root.append(dash);
}

export function home(root, app) {
  if (!M.inDept("SMD")) { root.append(card(null, h("div", { class: "muted" }, "You are not assigned to Shipping and Marine. Ask an Admin."))); return; }
  const nom = app.nom();
  const name = (M.ctx.user?.full_name || "").split(" ")[0];
  const reps = nom ? M.reportsFor(nom.id) : [];
  root.append(card(null, h("div", { class: "mid" }, `${greeting()}${name ? ", " + name : ""}`),
    h("div", { class: "muted" }, nom ? `${M.nomLabel(nom)} · ${cap(nom.state)}` : "Choose a shipment at the top to see laytime, cargo and stoppages.")));
  if (nom) {
    const r = M.laytimeFor(nom);
    const usedF = r.allowedDays ? r.usedDays / r.allowedDays : 0;
    const bal = r.remainingDays;
    const final = ["completed", "sailed"].includes(nom.state) || nom.migrated;
    root.append(card("Laytime", h("div", { class: "ringrow" },
      ring(usedF, pct(usedF), "of laytime used", usedF <= 1 ? "--accent" : "--warm", usedF <= 1 ? "--accent2" : "--bad"),
      h("div", { class: "kv" }, kv("Time used", `${n4(r.usedDays)} d`), kv("Allowed", `${n4(r.allowedDays)} d`),
        kv("Balance", h("span", { class: bal >= 0 ? "good" : "bad" }, `${bal >= 0 ? "+" : ""}${n4(bal)} d`))))));
    root.append(card(final ? "Laytime result" : "Time to laytime expiry", h("div", { class: "ringrow" },
      bal >= 0 ? ring(r.allowedDays ? bal / r.allowedDays : 0, dhm(bal).slice(0, 7), final ? "time saved" : "remaining", "--warm", "--amber")
               : ring(1, dhm(-bal).slice(0, 7), "ON DEMURRAGE", "--bad", "--warm"),
      h("div", { class: "kv" }, bal >= 0 ? kv(final ? "Despatch earned" : "Despatch so far", h("span", { class: "good" }, `USD ${n0(r.despatchUsd)}`))
                                         : kv("Demurrage", h("span", { class: "bad" }, `USD ${n0(r.demurrageUsd)}`)),
        kv("Laytime started", r.laytimeStart ? fmt(r.laytimeStart) : "–"),
        r.expiryTime != null ? kv("Expired", fmt(r.expiryTime)) : null))));
    const fc = !final ? A.forecast(nom, r) : null;
    if (fc) root.append(card("Laytime forecast", h("div", { class: "kv kpis" },
      kv("Recent rate", `${n0(fc.rate)} WMT/day`), kv("Cargo left", `${n0(fc.left)} WMT`), kv("Forecast completion", fmt(fc.finish)),
      kv("Laytime expiry", fc.expiry ? fmt(fc.expiry) : "–"),
      fc.marginDays == null ? null : fc.marginDays >= 0 ? kv("Forecast despatch", h("span", { class: "good" }, `USD ${n0(fc.despatchUsd)}`))
        : kv("Forecast demurrage", h("span", { class: "bad" }, `USD ${n0(fc.demurrageUsd)}`))),
      h("p", { class: "muted", style: "margin:8px 0 0" }, "Average of the last 3 daily updates; stoppages ahead (rain, swell) are not known, so treat as an estimate.")));
    const loaded = reps.reduce((s, x) => s + (x.loaded_today_wmt || 0), 0);
    const plan = M.cargoQty(nom) || 0;
    const runDays = reps.length && r.laytimeStart ? (ms(reps[reps.length - 1].survey_as_of) - r.laytimeStart) / 864e5 : 0;
    const avg = runDays > 0 ? loaded / runDays : 0;
    const need = bal > 0 && plan > loaded ? (plan - loaded) / bal : 0;
    const cp = nom.cp_load_rate_wmt_day || 1;
    root.append(card("Cargo loaded", h("div", { class: "big" }, n0(loaded)),
      h("div", { class: "muted" }, `WMT of ${n0(plan)} ${nom.bl_qty_wmt ? "(BL)" : "(stowage plan)"}`), h("div", { style: "height:10px" }),
      rows([{ label: "Loaded vs plan", frac: plan ? loaded / plan : 0, value: plan ? pct(loaded / plan) : "–", color: "accent" },
            { label: "Average per day", frac: avg / cp / 1.5, value: n0(avg), color: "accent2" },
            { label: "Needed per day", frac: need / cp / 1.5, value: need ? n0(need) : (loaded >= plan && plan ? "done" : "–"), color: "warm" }])));
    const cats = Object.fromEntries(S.all("activity_category").map((c) => [c.code, c.name]));
    const stops = Object.entries(r.hoursByCategory).map(([k, hrs]) => [cats[k] || k, hrs - (r.countedHoursByCategory[k] || 0)])
      .filter(([, v]) => v > 0.01).sort((a, b) => b[1] - a[1]).slice(0, 6);
    const mx = Math.max(1, ...stops.map((x) => x[1]));
    const colors = ["bad", "warm", "amber", "accent2", "accent", "muted"];
    root.append(card("Stoppages", rows(stops.map(([n, v], i) => ({ label: n, frac: v / mx, value: `${v.toFixed(1)} h`, color: colors[i] })), "No stoppages")));
    root.append(card("Daily loading (WMT)", bars(reps.slice(-8).map((x) => ({ label: fmtDay(x.survey_as_of), value: x.loaded_today_wmt || 0 })))));
  }
  const season = seasonCard(app.curSeason());
  season.classList.add("span2");
  root.append(season);
  const cmpc = dashCompare(app); if (cmpc) root.append(cmpc);
  root.append(upcomingCard(app));
  const dash = h("div", { class: "dash" }, ...root.childNodes);      // laptops: cards side by side
  dash.querySelector(".mid")?.closest(".card")?.classList.add("span-all");
  root.append(dash);
}

const kv = (k, v) => h("div", {}, h("span", {}, k), h("b", {}, v));
const cap = (s) => (s || "").replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

function seasonCard(season) {
  const noms = S.live("nomination").filter((n) => n.season === season).sort((a, b) => String(a.shipment_no).localeCompare(b.shipment_no));
  const rowsData = [];
  let done = 0, net = 0, qty = 0;
  for (const n of noms) {
    const [a, b] = M.laytimeWindow(n, M.eventsFor(n.id));
    if (a == null) continue;
    const r = M.laytimeFor(n);
    rowsData.push({ no: n.shipment_no, a, b: b ?? Date.now(), rem: r.remainingDays, active: b == null });
    if (b != null) { done++; net += r.despatchUsd - r.demurrageUsd; qty += M.cargoQty(n) || 0; }
  }
  const body = h("div", {});
  body.append(h("div", { class: "ringrow" }, ring(noms.length ? done / noms.length : 0, `${done}/${noms.length}`, "completed", "--good", "--accent", 112),
    h("div", { class: "kv" }, kv("Cargo loaded", `${n0(qty)} WMT`), kv("Net despatch", h("span", { class: net >= 0 ? "good" : "bad" }, `USD ${n0(net)}`)))));
  if (rowsData.length) body.append(gantt(rowsData));
  return card(`Season ${season}`, body);
}

function gantt(rs) {
  const NS = "http://www.w3.org/2000/svg";
  const mk = (t, a) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); return e; };
  const W = isWide() ? 1000 : 340, lab = 40, top = 16, rh = 16;
  const H = top + rs.length * rh + 6;
  const m0 = local(Math.min(...rs.map((r) => r.a))), m1 = local(Math.max(...rs.map((r) => r.b)));
  const t0 = Date.UTC(m0.y, m0.m, 1) - 8 * 3600e3;
  let ey = m1.y, em = m1.m + 1;
  if (em > 11) { em = 0; ey++; }
  let t1 = Date.UTC(ey, em, 1) - 8 * 3600e3;
  t1 = Math.max(t1, t0 + 90 * 864e5);
  const X = (t) => lab + ((W - lab - 4) * (t - t0)) / (t1 - t0);
  const s = mk("svg", { viewBox: `0 0 ${W} ${H}`, class: "gantt" });
  for (let y = m0.y, m = m0.m, k = 0; ; k++) {
    const a = Date.UTC(y, m, 1) - 8 * 3600e3;
    if (a >= t1) break;
    let ny = y, nm = m + 1; if (nm > 11) { nm = 0; ny++; }
    const b = Date.UTC(ny, nm, 1) - 8 * 3600e3;
    if (k % 2 === 0) s.append(mk("rect", { x: X(a), y: top - 2, width: X(Math.min(b, t1)) - X(a), height: H - top, fill: "var(--track)", opacity: .5 }));
    const tx = mk("text", { x: (X(a) + X(Math.min(b, t1))) / 2, y: 10, "text-anchor": "middle" });
    tx.textContent = monthName(m);
    s.append(tx);
    y = ny; m = nm;
  }
  rs.forEach((r, i) => {
    const y = top + i * rh;
    const t = mk("text", { x: 0, y: y + 11, class: "gl" }); t.textContent = r.no; s.append(t);
    s.append(mk("rect", { x: X(r.a), y: y + 3, width: Math.max(X(r.b) - X(r.a), 3), height: rh - 6, rx: 4,
      fill: r.active ? "var(--warm)" : r.rem >= 0 ? "var(--accent)" : "var(--bad)" }));
  });
  const now = Date.now();
  if (now > t0 && now < t1) s.append(mk("line", { x1: X(now), x2: X(now), y1: top - 4, y2: H, stroke: "var(--warm)", "stroke-dasharray": "3 3" }));
  return s;
}

function upcomingCard(app) {
  const noms = S.live("nomination").filter((n) => ["nominated", "accepted", "arrived"].includes(n.state))
    .sort((a, b) => (ms(a.eta) || 9e15) - (ms(b.eta) || 9e15)).slice(0, 4);
  return card("Upcoming vessels", noms.length ? h("div", { class: "list" }, noms.map((n) => h("div", { class: "item tap", onclick: () => app.pick(n.id) },
    h("div", { class: "row1" }, h("span", { class: "t" }, `${n.shipment_no} – ${M.vesselOf(n)?.name || ""}`), chip(cap(n.state))),
    h("div", { class: "muted" }, `${n.eta ? "ETA " + fmt(n.eta) + " · " : ""}${n0(M.cargoQty(n))} WMT`)))) : h("div", { class: "empty" }, "No vessels nominated ahead"));
}

// ================================================================ M1 SOF
export function sof(root, app) {
  if (needNom(root, app)) return;
  const nom = app.nom();
  const r = M.laytimeFor(nom);
  const [, lend] = M.laytimeWindow(nom, M.eventsFor(nom.id));
  const det = h("div", { class: "kvlist", style: sof.open ? "" : "display:none" },
    kvl("Laytime allowed", `${n4(r.allowedDays)} d (${dhm(r.allowedDays)})`), kvl("Laytime commenced", r.laytimeStart ? fmt(r.laytimeStart) : "–"),
    kvl(lend != null ? "Laytime completed" : "As of", fmt(lend ?? Date.now())), kvl("Saved / lost", r.savedDays > 0 ? `saved ${n4(r.savedDays)} d` : `lost ${n4(r.lostDays)} d`),
    kvl(r.savedDays > 0 ? "Despatch" : "Demurrage", `USD ${n2(r.savedDays > 0 ? r.despatchUsd : r.demurrageUsd)}`),
    kvl("Laytime expiry", r.expiryTime != null ? fmt(r.expiryTime) : "–"));
  root.append(card(null, h("div", { class: "grid2" },
    h("div", {}, h("div", { class: "muted" }, `Laytime used (of ${n4(r.allowedDays)} d)`), h("div", { class: "mid" }, `${n4(r.usedDays)} d`)),
    h("div", {}, h("div", { class: "muted" }, r.remainingDays >= 0 ? "Remaining" : "On demurrage"),
      h("div", { class: `mid ${r.remainingDays >= 0 ? "good" : "bad"}` }, dhm(Math.abs(r.remainingDays))))), det,
    h("div", { class: "inrow", style: "margin-top:8px" },
      h("button", { class: "btn small", onclick: () => { sof.open = !sof.open; det.style.display = sof.open ? "" : "none"; } }, "Details"),
      h("button", { class: "btn small", onclick: () => openReport(R.laytimeComputation(nom)) }, "Laytime computation"))));
  const evs = M.eventsFor(nom.id).slice().reverse();
  const list = h("div", { class: "list" });
  let day = null;
  for (const e of evs) {
    const d = fmtDate(e.event_time);
    if (d !== day) { list.append(h("div", { class: "daygroup" }, d)); day = d; }
    const c = M.catById(e.category_id);
    list.append(h("div", { class: "item tap", onclick: () => eventSheet(app, nom, e) },
      h("div", { class: "row1" }, h("span", { class: "t" }, e.description), h("span", { class: "when" }, fmt(e.event_time, false))),
      h("div", {}, chip(c?.name || "?"), " ", chip(pct(e.factor), e.factor === 0 ? "f0" : e.factor < 1 ? "fp" : ""),
        e.milestone ? [" ", chip(M.MILESTONES[e.milestone] || e.milestone, "ms")] : null, " ", statusChip(e.status))));
  }
  if (!evs.length) list.append(h("div", { class: "empty" }, "No events yet."));
  root.append(list);
  if (M.canEdit("M1") && M.canAddTo(nom)) root.append(h("button", { class: "fab", "aria-label": "New event", onclick: () => eventSheet(app, nom) }, "+"));
}

export async function eventSheet(app, nom, e = null, preset = {}) {
  const editable = M.canEdit("M1") && (!e || M.canChange(e));
  const cats = M.categories();
  const tIn = dtInput(e ? e.event_time : null);
  const cat = select(cats.map((c) => [c.id, c.name]), e ? e.category_id : (M.category("loading")?.id));
  const desc = h("input", { value: e ? e.description : "", placeholder: "e.g. Commenced loading H1/H3" });
  const mile = select([["", "—"], ...Object.entries(M.MILESTONES)], e?.milestone || preset.milestone || "");
  const down = h("input", { type: "number", min: 0, max: 8, value: e?.cranes_down ?? 1, inputmode: "numeric" });
  const downIds = h("input", { value: e?.cranes_down_ids || "", placeholder: "e.g. crane 2" });
  const holds = h("input", { value: e?.holds_cranes || "", placeholder: "e.g. H1, H3 / C1, C3" });
  const gangs = h("input", { type: "number", min: 0, value: e?.gangs ?? "", inputmode: "numeric" });
  const trip = select([["", "—"], ...M.tripsFor(nom.id).map((t) => [t.id, `${S.get("craft", t.craft_id)?.name || "?"} · ${t.trip_ticket_no}`])], e?.lct_trip_id || "");
  const factor = h("input", { type: "number", min: 0, max: 100, step: 5, inputmode: "decimal" });
  const factorInfo = h("small", {});
  const craneBox = h("div", {}, field("Cranes down", down), field("Which cranes", downIds));
  const auto = () => M.resolveFactor(nom, M.catById(cat.value), Number(down.value || 0));
  const upd = () => {
    const c = M.catById(cat.value);
    craneBox.style.display = c?.code === "crane_breakdown" ? "" : "none";
    const a = auto();
    if (!M.canReview("M1") || !factor.dataset.touched) factor.value = Math.round(a * 1000) / 10;
    factor.disabled = !M.canReview("M1") || c?.code === "crane_breakdown";
    factorInfo.textContent = `Default for this category: ${pct(a, 1)}` + (factor.disabled ? "" : " – a different value needs a reason");
    if (!desc.value.trim() || desc.dataset.auto) { desc.value = c?.name || ""; desc.dataset.auto = "1"; }
  };
  desc.oninput = () => { delete desc.dataset.auto; };
  factor.oninput = () => { factor.dataset.touched = "1"; };
  cat.onchange = upd; down.oninput = upd;
  if (e) factor.value = Math.round(e.factor * 1000) / 10;
  upd();
  if (e) { factor.value = Math.round(e.factor * 1000) / 10; delete desc.dataset.auto; }
  if (!e && preset.milestone) { desc.value = M.MILESTONES[preset.milestone]; delete desc.dataset.auto; }
  const tRow = h("div", { class: "inrow" }, tIn, nowBtn(tIn));
  const body = h("div", {}, field("Time (site time)", tRow), field("Category", cat), field("Description", desc),
    field("Count factor (%)", factor, null), factorInfo, craneBox, field("Milestone", mile),
    h("div", { class: "inrow" }, field("Holds / cranes working", holds), field("Gangs", gangs)), field("LCT / barge trip", trip),
    e ? h("div", { class: "muted" }, `Status: ${M.STATUS_LABEL[e.status]}${e.late_entry_reason ? " · late entry: " + e.late_entry_reason : ""}` +
      `${e.factor_change_reason ? " · factor reason: " + e.factor_change_reason : ""}`) : null);
  if (!editable) for (const el of body.querySelectorAll("input,select,button")) el.disabled = true;
  const buttons = editable ? [...(e ? [{ label: "Delete", kind: "danger", value: "delete" }] : []), { label: "Cancel", value: null },
    { label: e ? "Save" : "Add event", kind: "primary", value: "save" }] : [{ label: "Close", value: null }];
  const v = await sheet(e ? "SOF event" : "New SOF event", body, buttons);
  if (v === "delete") {
    if (await confirm("Delete event", "Delete this event? It stays in the audit trail.", "Delete", "danger")) {
      await M.softDelete("sof_event", e); toast("Event deleted"); app.refresh();
    }
    return;
  }
  if (v !== "save") return;
  const t = fromInput(tIn.value);
  const c = M.catById(cat.value);
  if (!t || !desc.value.trim()) return toast("Time and description are required", "bad");
  const evs = M.eventsFor(nom.id).filter((x) => !e || x.id !== e.id);
  const fields = { event_time: t, category_id: c.id, description: desc.value.trim(), milestone: mile.value || null,
    holds_cranes: holds.value.trim() || null, gangs: gangs.value ? Number(gangs.value) : null,
    cranes_down: c.code === "crane_breakdown" ? Number(down.value || 0) : null,
    cranes_down_ids: c.code === "crane_breakdown" ? (downIds.value.trim() || null) : null, lct_trip_id: trip.value || null };
  if (!e && evs.length && ms(t) < Math.max(...evs.map((x) => ms(x.event_time)))) {
    const why = await ask("Late entry", "Earlier than the last recorded event – reason:");
    if (!why) return;
    fields.late_entry_reason = why;
  }
  if (fields.milestone && fields.milestone !== "anchored" && evs.some((x) => x.milestone === fields.milestone)) {
    if (!(await confirm("Milestone", `'${M.MILESTONES[fields.milestone]}' is already recorded. Record again?`, "Record again"))) return;
  }
  const a = auto();
  const f = Math.round(Number(factor.value) * 10) / 1000;
  fields.factor = factor.disabled ? a : f;
  if (Math.abs(fields.factor - a) > 1e-9) {
    const why = await ask("Count factor", `Factor ${pct(fields.factor, 1)} for '${c.name}'. Reason:`, { value: e?.factor_change_reason || "" });
    if (!why) return;
    fields.factor_change_reason = why;
  }
  if (e) await M.save("sof_event", fields, e); else await M.addEvent(nom, fields);
  toast(e ? "Event saved" : "Event added", "good");
  app.refresh(true);
}

// ================================================================ M3 LCT
export function lct(root, app) {
  if (needNom(root, app)) return;
  const nom = app.nom();
  const trips = M.tripsFor(nom.id);
  const tl = trips.reduce((s, t) => s + M.tlTotal(t), 0), cpc = trips.reduce((s, t) => s + (t.tl_cpc || 0), 0);
  const cyc = trips.map((t) => M.tripMetrics(t).cycle_h).filter((x) => x != null);
  root.append(card(null, h("div", { class: "grid2" },
    h("div", {}, h("div", { class: "muted" }, `${trips.length} trip(s) · truckloads`), h("div", { class: "mid" }, `${tl}`), h("div", { class: "muted" }, `CPC ${cpc} · contractors ${tl - cpc}`)),
    h("div", {}, h("div", { class: "muted" }, "Average cycle"), h("div", { class: "mid" }, cyc.length ? `${n2(cyc.reduce((a, b) => a + b, 0) / cyc.length)} h` : "–"))),
    h("button", { class: "btn small", style: "margin-top:8px", onclick: () => openReport(R.lctTripLog(nom)) }, "Trip log report")));
  const list = h("div", { class: "list cols" });
  for (const t of trips) {
    const m = M.tripMetrics(t);
    const next = M.TRIP_STEPS.find(([k]) => !t[k]);
    list.append(h("div", { class: "item tap", onclick: () => tripSheet(app, nom, t) },
      h("div", { class: "row1" }, h("span", { class: "t" }, `${S.get("craft", t.craft_id)?.name || "?"} · ${t.trip_ticket_no}`),
        h("span", { class: "when" }, `${M.tlTotal(t)} TL`)),
      h("div", { class: "muted" }, next ? `Next: ${next[1]}` : `Cycle ${n2(m.cycle_h)} h` + (m.index_cycle_h ? ` (index ${n2(m.index_cycle_h)} h)` : "")),
      h("div", {}, statusChip(t.status))));
  }
  if (!trips.length) list.append(h("div", { class: "empty" }, "No LCT / barge trips yet."));
  root.append(list);
  if (M.canEdit("M3") && M.canAddTo(nom)) root.append(h("button", { class: "fab", "aria-label": "New trip", onclick: () => newTrip(app, nom) }, "+"));
}

/** CPC truckloads + any number of contractors, each with its truckloads (contractors come from Master data) */
function loadsEditor(t, editable) {
  const box = h("div", { class: "loads" });
  const rows = [];
  const opts = () => M.contractors().map((c) => [c.id, c.name]);
  const addRow = (cid = "", n = "") => {
    const sel = select([["", "— contractor —"], ...opts()], cid);
    if (cid && !opts().some((o) => o[0] === cid)) sel.append(h("option", { value: cid }, S.get("contractor", cid)?.name || "?"));
    sel.value = cid;
    const tl = h("input", { type: "number", min: 0, inputmode: "numeric", value: n, placeholder: "TL" });
    const rm = h("button", { class: "btn small", type: "button", onclick: () => { line.remove(); rows.splice(rows.indexOf(r), 1); } }, "✕");
    const line = h("div", { class: "inrow loadrow" }, sel, tl, editable ? rm : null);
    const r = { sel, tl };
    rows.push(r);
    if (!editable) { sel.disabled = true; tl.disabled = true; }
    list.append(line);
  };
  const cpc = h("input", { type: "number", min: 0, inputmode: "numeric", value: t ? (t.tl_cpc || 0) : 0, disabled: !editable });
  const list = h("div", {});
  if (t) for (const [cid, n] of Object.entries(M.contractorLoads(t))) addRow(cid, n);
  if (!rows.length && editable) addRow();
  box.append(field("Truckloads – CPC", cpc), h("div", { class: "fl" }, "Truckloads – contractors"), list,
    editable ? h("button", { class: "btn small", type: "button", onclick: () => addRow() }, "+ Add contractor") : null);
  return {
    el: box,
    cpc: () => Number(cpc.value || 0),
    read: () => rows.map((r) => ({ contractor_id: r.sel.value, truckloads: Number(r.tl.value || 0) })).filter((x) => x.contractor_id && x.truckloads > 0),
    check: () => rows.some((r) => !r.sel.value && Number(r.tl.value || 0) > 0) ? "Choose the contractor for each truckload line" : null,
  };
}

async function newTrip(app, nom) {
  const crafts = S.live("craft").filter((c) => c.active !== false);
  const lps = S.live("loading_point").filter((c) => c.active !== false);
  const no = h("input", { placeholder: "Trip ticket no." });
  const dt = h("input", { type: "date", value: toInput(Date.now()).slice(0, 10) });
  const craft = select(crafts.map((c) => [c.id, c.name]));
  const lp = select([["", "—"], ...lps.map((c) => [c.id, c.name])]);
  const loads = loadsEditor(null, true);
  const v = await sheet("New LCT / barge trip", h("div", {}, field("Trip ticket no.", no), field("Date", dt), field("LCT / TnB", craft),
    field("Loading point", lp), loads.el),
    [{ label: "Cancel", value: null }, { label: "Create trip", kind: "primary", value: "ok" }]);
  if (v !== "ok") return;
  if (!no.value.trim() || !craft.value) return toast("Ticket no. and craft are required", "bad");
  if (loads.check()) return toast(loads.check(), "bad");
  if (M.tripsFor(nom.id).some((x) => x.trip_ticket_no === no.value.trim())) return toast("Trip ticket number already exists for this shipment", "bad");
  let t = await M.save("lct_trip", { nomination_id: nom.id, trip_ticket_no: no.value.trim(), trip_date: dt.value, craft_id: craft.value,
    loading_point_id: lp.value || null, tl_cpc: loads.cpc(), tl_mmo: 0 });
  t = await M.saveLoads(t, loads.read());
  app.refresh(true);
  tripSheet(app, nom, t);
}

export async function tripSheet(app, nom, t) {
  const editable = M.canEdit("M3") && M.canChange(t);
  const steps = h("div", { class: "steps" });
  const render = () => {
    steps.innerHTML = "";
    for (const [k, label] of M.TRIP_STEPS) {
      const done = !!t[k];
      steps.append(h("div", { class: `step ${done ? "done" : ""}` },
        h("div", {}, h("div", { class: "nm" }, label), h("div", { class: "tm" }, done ? fmt(t[k]) : "—")),
        editable ? h("div", { class: "inrow" },
          h("button", { class: "btn small", onclick: () => setStepTime(k, label) }, done ? "Edit" : "Set"),
          done ? null : h("button", { class: "btn small primary", onclick: () => setStep(k, nowIso()) }, "Now")) : null));
    }
  };
  const setStep = async (k, value) => {
    const trial = { ...t, [k]: value };
    const errs = M.checkTripTimes(trial);
    if (errs.length && !(await confirm("Check times", errs.join(" ") + " Save anyway?", "Save"))) return;
    t = await M.save("lct_trip", { [k]: value }, t);
    render();
    app.refresh(true);
  };
  const setStepTime = async (k, label) => {
    const inp = dtInput(t[k]);
    const v = await sheet(label, field("Time (site time)", h("div", { class: "inrow" }, inp, nowBtn(inp))),
      [...(t[k] ? [{ label: "Clear", kind: "danger", value: "clear" }] : []), { label: "Cancel", value: null }, { label: "Save", kind: "primary", value: "ok" }]);
    if (v === "clear") return setStep(k, null);
    if (v === "ok") return setStep(k, fromInput(inp.value));
  };
  render();
  const m = M.tripMetrics(t);
  const loads = loadsEditor(t, editable);
  const notes = h("textarea", { rows: 2, disabled: !editable }); notes.value = t.field_notes || "";
  const crafts = S.live("craft").filter((c) => c.active !== false || c.id === t.craft_id || c.id === t.tug_id);
  const det = buildForm(tripDetailFields(crafts), t, !editable);
  const detBox = h("div", { style: "display:none" }, det.body);
  const body = h("div", {}, h("div", { class: "muted" }, `${S.get("craft", t.craft_id)?.name || "?"} · ticket ${t.trip_ticket_no} · ${M.STATUS_LABEL[t.status]}`),
    h("div", { style: "height:8px" }), steps,
    loads.el, field("Field notes", notes),
    h("button", { class: "btn small", type: "button", onclick: () => { detBox.style.display = detBox.style.display ? "" : "none"; } }, "Ticket details (craft, tug, ore, weather…)"), detBox,
    m.cycle_h != null ? h("div", { class: "muted" }, `Cycle ${n2(m.cycle_h)} h · loading ${n2(m.loading_h)} · to MV ${n2(m.travel_out_h)} · unloading ${n2(m.unloading_h)} · back ${n2(m.travel_back_h)}`) : null);
  const v = await sheet("LCT / barge trip", body, editable ? [{ label: "Delete", kind: "danger", value: "delete" }, { label: "Close", value: null },
    { label: "Save", kind: "primary", value: "save" }] : [{ label: "Close", value: null }]);
  if (v === "delete") {
    if (await confirm("Delete trip", "Delete this trip?", "Delete", "danger")) { await M.softDelete("lct_trip", t); toast("Trip deleted"); app.refresh(); }
    return;
  }
  if (v === "save") {
    const d = det.check((x) => (M.tripsFor(nom.id).some((o) => o.id !== t.id && o.trip_ticket_no === x.trip_ticket_no) ? ["Trip ticket number already exists for this shipment."] : []));
    if (!d) return;
    if (loads.check()) return toast(loads.check(), "bad");
    t = await M.save("lct_trip", { ...d, tl_cpc: loads.cpc(), field_notes: notes.value.trim() || null }, t);
    await M.saveLoads(t, loads.read());
    toast("Trip saved", "good");
    app.refresh(true);
  }
}

function tripDetailFields(crafts) {
  const opts = crafts.map((c) => [c.id, c.name]);
  return [{ k: "trip_ticket_no", label: "Trip ticket no.", req: true }, { k: "trip_date", label: "Date", type: "date", req: true },
    { k: "craft_id", label: "LCT / barge", type: "choice", req: true, opts }, { k: "tug_id", label: "Tug (if any)", type: "choice", opts },
    { k: "ore_type", label: "Ore type", type: "choice", opts: [["Saprolite", "Saprolite"], ["Limonite", "Limonite"], ["Mixed", "Mixed"]] },
    { k: "weather", label: "Weather condition" },
    { k: "loading_point_id", label: "Loading point / causeway", type: "choice", opts: S.live("loading_point").filter((l) => l.active !== false).map((l) => [l.id, l.name]) },
    { k: "tx_operator", label: "TX operator onboard" }, { k: "equipment_id", label: "TX / equipment ID" },
    { k: "assigned_to", label: "Assigned to", type: "choice", opts: () => [["CPC", "CPC"], ...M.contractors().map((c) => [c.name, c.name]),
      ["CPC & contractor(s)", "CPC & contractor(s)"]] }];
}
const kvl = (k, v) => h("div", { class: "kvr" }, h("span", {}, k), h("b", {}, v));

// ================================================================ M8 anchorage
export function anchorage(root, app) {
  if (needNom(root, app)) return;
  const nom = app.nom();
  const pos = M.currentPosition(nom.id);
  const pts = S.live("anchorage_point").filter((p) => p.active !== false).sort((a, b) => a.point_no - b.point_no);
  root.append(card("Current position", pos ? h("div", {}, h("div", { class: "big" }, M.pointLabel(S.get("anchorage_point", pos.anchorage_point_id))),
    h("div", { class: "muted" }, `since ${fmt(pos.anchored_at)}`)) : h("div", { class: "empty" }, "Not recorded yet.")));
  if (M.canEdit("M8") && M.canAddTo(nom)) {
    root.append(h("div", { class: "inrow" },
      h("button", { class: "btn", onclick: () => posSheet(app, nom, pts, null) }, "Record arrival"),
      h("button", { class: "btn primary", disabled: !pos, onclick: () => posSheet(app, nom, pts, pos) }, "Record shifting")));
  }
  const hist = S.live("vessel_position").filter((v) => v.nomination_id === nom.id).sort((a, b) => ms(b.anchored_at) - ms(a.anchored_at));
  root.append(card("History", hist.length ? h("div", { class: "list" }, hist.map((v) => h("div", { class: "item" },
    h("div", { class: "row1" }, h("span", { class: "t" }, (v.from_point_id ? M.pointLabel(S.get("anchorage_point", v.from_point_id)) + " → " : "") +
      M.pointLabel(S.get("anchorage_point", v.anchorage_point_id))), h("span", { class: "when" }, fmt(v.anchored_at))),
    v.reason ? h("div", { class: "muted" }, M.SHIFT_REASONS[v.reason] + (v.requested_by ? ` · requested by ${v.requested_by}` : "")) : null))) : h("div", { class: "empty" }, "—")));
}

async function posSheet(app, nom, pts, from) {
  const pt = select(pts.map((p) => [p.id, M.pointLabel(p)]));
  const at = dtInput(null);
  const st = dtInput(null);
  const reason = select(Object.entries(M.SHIFT_REASONS), "charterer_buyer_request");
  const by = h("input", { placeholder: "name / party" });
  const body = from ? h("div", {}, h("div", { class: "muted" }, `From ${M.pointLabel(S.get("anchorage_point", from.anchorage_point_id))}`),
      field("Shifting started", h("div", { class: "inrow" }, st, nowBtn(st))), field("To point", pt),
      field("Anchored at", h("div", { class: "inrow" }, at, nowBtn(at))), field("Reason", reason), field("Requested by", by),
      h("small", { class: "muted" }, "Charterer/buyer request counts 0%; other reasons count 100% (shipper). The SOF event is written automatically."))
    : h("div", {}, field("Point", pt), field("Anchored at", h("div", { class: "inrow" }, at, nowBtn(at))));
  const v = await sheet(from ? "Vessel shifting" : "Arrival at anchorage", body, [{ label: "Cancel", value: null }, { label: "Save", kind: "primary", value: "ok" }]);
  if (v !== "ok") return;
  await M.recordPosition(nom, { pointId: pt.value, anchoredAt: fromInput(at.value), fromPointId: from ? from.anchorage_point_id : null,
    shiftStart: from ? fromInput(st.value) : null, reason: from ? reason.value : null, requestedBy: from ? (by.value.trim() || null) : null });
  toast("Position recorded", "good");
  app.refresh(true);
}

// ================================================================ M9 / M10 shift
const shiftSel = { date: null, code: null, tab: "att" };
const shiftTab = () => (M.HIDDEN_TABS.has("turnover") ? "att" : shiftSel.tab);
export function shift(root, app) {
  if (!shiftSel.date) Object.assign(shiftSel, currentShiftKey());
  const d = h("input", { type: "date", value: shiftSel.date, onchange: () => { shiftSel.date = d.value; app.refresh(); } });
  const seg = (opts, cur, on) => h("div", { class: "seg" }, opts.map(([k, l]) => h("button", { class: cur === k ? "on" : "", onclick: () => on(k) }, l)));
  root.append(card(null, h("div", { class: "inrow" }, d, seg([["day", "Day"], ["night", "Night"]], shiftSel.code, (k) => { shiftSel.code = k; app.refresh(); })),
    M.HIDDEN_TABS.has("turnover") ? null                                      // off the menu for now: see HIDDEN_TABS in app.js
      : h("div", {}, h("div", { style: "height:8px" }), seg([["att", "Attendance"], ["to", "Turnover"]], shiftSel.tab, (k) => { shiftSel.tab = k; app.refresh(); }))));
  const ws = M.findShift(shiftSel.date, shiftSel.code);
  if (shiftTab() === "att") attendance(root, app, ws); else turnover(root, app, ws);
}

const ATT = [["present", "P"], ["late", "Late"], ["half_shift", "½"], ["absent", "Abs"], ["leave", "Lv"]];
const ATT_FULL = { present: "Present", absent: "Absent", late: "Late", half_shift: "Half shift", leave: "Leave" };
function parseHHMM(text, date, code) {
  const t = text.trim().replace(":", "");
  if (!t) return null;
  if (!/^\d{4}$/.test(t) || Number(t.slice(0, 2)) > 23 || Number(t.slice(2)) > 59) throw new Error(`Time '${text}' – use HHMM, e.g. 0700`);
  let [y, m, d] = date.split("-").map(Number);
  const H = Number(t.slice(0, 2)), Mi = Number(t.slice(2));
  if (code === "night" && H < 12) { const nx = new Date(Date.UTC(y, m - 1, d + 1)); y = nx.getUTCFullYear(); m = nx.getUTCMonth() + 1; d = nx.getUTCDate(); }
  return iso(Date.UTC(y, m - 1, d, H, Mi) - 8 * 3600e3);
}
const hhmmOf = (v) => { if (!v) return ""; const l = local(ms(v)); return `${String(l.H).padStart(2, "0")}${String(l.M).padStart(2, "0")}`; };

async function personSheet(app, p, a, editable) {
  const st = select([["", "— not recorded"], ...Object.entries(ATT_FULL)], a?.attendance || "present");
  const tin = h("input", { value: hhmmOf(a?.time_in), placeholder: "HHMM", inputmode: "numeric" });
  const tout = h("input", { value: hhmmOf(a?.time_out), placeholder: "HHMM", inputmode: "numeric" });
  const hg = h("input", { value: a?.hatch_gang || "", placeholder: "e.g. H2 gang 1" });
  const rm = h("input", { value: a?.remarks || "" });
  const body = h("div", {}, h("div", { class: "muted" }, `${p.position}${p.employer ? " · " + p.employer : ""}`), field("Status", st),
    h("div", { class: "inrow" }, field("Time in", tin), field("Time out", tout)), field("Hatch / gang", hg), field("Remarks", rm));
  if (!editable) for (const el of body.querySelectorAll("input,select")) el.disabled = true;
  const v = await sheet(p.full_name, body, editable ? [{ label: "Cancel", value: null }, { label: "Save", kind: "primary", value: "ok" }] : [{ label: "Close", value: null }]);
  if (v !== "ok") return;
  let f;
  try { f = { time_in: parseHHMM(tin.value, shiftSel.date, shiftSel.code), time_out: parseHHMM(tout.value, shiftSel.date, shiftSel.code) }; }
  catch (e) { return toast(e.message, "bad"); }
  Object.assign(f, { hatch_gang: hg.value.trim() || null, remarks: rm.value.trim() || null });
  if (!st.value) { if (a) await M.softDelete("shift_attendance", a); app.refresh(true); return; }
  const w = await M.getOrCreateShift(shiftSel.date, shiftSel.code);
  if (a) await M.save("shift_attendance", { ...f, attendance: st.value, deleted_at: null }, a);
  else await M.save("shift_attendance", { ...f, work_shift_id: w.id, personnel_id: p.id, attendance: st.value, nomination_id: app.nomId });
  app.refresh(true);
}
/** M9 now reads HRA's records: SMD staff attendance and the stevedore headcount for the shift (HRA records them) */
function attendance(root, app, ws) {
  const d = shiftSel.date, sh = shiftSel.code;
  const ps = HR.people({ dept: "SMD" }).filter((p) => !HR.HEADCOUNT_TYPES.includes(HR.employer(p)?.contractor_type));
  const onShift = ps.filter((p) => { const a = HR.attFor(p.id, d); return a ? a.shift === sh : HR.CODE_SHIFT[HR.rosterCode(p, d)] === sh; });
  const present = onShift.filter((p) => HR.attFor(p.id, d)?.att_status === "present").length;
  const hc = HR.headcounts(d, sh);
  const tot = hc.reduce((x, y) => x + y.headcount, 0);
  root.append(card(null, h("div", { class: "row1", style: "display:flex;justify-content:space-between;align-items:center" },
    h("div", {}, h("div", { class: "big" }, String(present)), h("div", { class: "muted" }, `SMD staff present of ${onShift.length} on shift · stevedores ${tot}`)),
    h("button", { class: "btn small", onclick: () => openReport(HR.dailyReport(d, sh, "SMD")) }, "Report")),
  h("p", { class: "muted", style: "margin-top:6px" }, "Attendance is recorded by HR and Admin (timekeepers). Report corrections to HRA on the Timekeeping Correction Form (F-016).")));
  const box = card("SMD staff");
  for (const p of onShift.sort((a, b) => a.position.localeCompare(b.position) || a.full_name.localeCompare(b.full_name))) {
    const a = HR.attFor(p.id, d);
    box.append(h("div", { class: "att" }, h("div", { class: "who" }, h("b", {}, p.full_name),
      h("span", {}, [p.position, a?.time_in ? `in ${HR.hhmmOf(a.time_in)}` : null, a?.time_out ? `out ${HR.hhmmOf(a.time_out)}` : null].filter(Boolean).join(" · "))),
    chip(a ? HR.STATUS_LABEL[a.att_status] : "Not recorded", a?.att_status === "present" ? "f0 good" : a ? "" : "fp")));
  }
  if (!onShift.length) box.append(h("div", { class: "empty" }, "No SMD staff on this shift in HRA's records."));
  root.append(box);
  root.append(card("Stevedores (headcount by HRA)", hc.length ? h("div", {}, hc.map((x) => h("div", { class: "att" }, h("div", { class: "who" }, h("b", {}, x.position),
    h("span", {}, S.get("contractor", x.contractor_id)?.name || "")), h("b", {}, String(x.headcount))))) : h("div", { class: "empty" }, "No headcount recorded for this shift.")));
  void ws; void app;
}

/** what is typed in the turnover form but not saved yet, kept per shift so a sync or a redraw does not wipe it */
const toDraft = new Map();
function turnover(root, app, ws) {
  const reports = ws ? S.live("turnover_report").filter((t) => t.work_shift_id === ws.id) : [];
  const nomId = app.nomId || null;
  const tr = reports.find((t) => (t.nomination_id || null) === nomId) || null;
  const editable = M.canEdit("M10") && (!tr || M.canChange(tr));
  const F = [["vessel_status", "Vessel status at handover"], ["lct_status", "LCT / barge status"], ["delays_summary", "Delays & stoppages this shift"],
    ["weather_sea", "Weather & sea"], ["equipment_issues", "Equipment / vessel gear issues"], ["safety_environment", "Safety & environment"],
    ["pending_instructions", "Pending instructions for incoming shift *"], ["attendance_summary", "Attendance"]];
  const dkey = `${shiftSel.date}|${shiftSel.code}|${nomId || ""}`;
  const draft = toDraft.get(dkey) || {};
  const keep = (k, el) => { el.oninput = () => { const d = toDraft.get(dkey) || {}; d[k] = el.value; toDraft.set(dkey, d); }; };
  const inputs = {};
  const body = h("div", {});
  for (const [k, l] of F) {
    const ta = h("textarea", { rows: k === "pending_instructions" ? 3 : 2, disabled: !editable });
    ta.value = draft[k] !== undefined ? draft[k] : (tr?.[k] || "");
    keep(k, ta);
    inputs[k] = ta;
    body.append(field(l, ta));
  }
  const cs = h("input", { type: "number", inputmode: "numeric", value: draft.cargo_this_shift_wmt ?? tr?.cargo_this_shift_wmt ?? "", disabled: !editable });
  const ct = h("input", { type: "number", inputmode: "numeric", value: draft.cargo_to_date_wmt ?? tr?.cargo_to_date_wmt ?? "", disabled: !editable });
  keep("cargo_this_shift_wmt", cs); keep("cargo_to_date_wmt", ct);
  body.append(h("div", { class: "inrow" }, field("Cargo this shift (WMT)", cs), field("Cargo to date (WMT)", ct)));
  const ack = tr?.acknowledged_by ? S.get("app_user", tr.acknowledged_by) : null;
  root.append(card(`Turnover – ${app.nom() ? app.nom().shipment_no : "port / causeway"}`,
    h("div", { class: "muted" }, tr ? `${M.STATUS_LABEL[tr.status]} · prepared by ${S.get("app_user", tr.prepared_by)?.full_name || "?"}` +
      (ack ? ` · received by ${ack.full_name} ${fmt(tr.acknowledged_at)}` : " · not yet acknowledged") : "Not written yet for this shift."),
    editable ? h("button", { class: "btn small", style: "margin-top:8px", onclick: async () => {
      const w = ws || await M.getOrCreateShift(shiftSel.date, shiftSel.code);
      const d = M.turnoverPrefill(w, app.nom());
      const dr = toDraft.get(dkey) || {};
      for (const [k, v] of Object.entries(d)) { if (inputs[k] && !inputs[k].value.trim()) { inputs[k].value = v ?? ""; dr[k] = inputs[k].value; } }
      if (d.cargo_this_shift_wmt != null && !cs.value) { cs.value = d.cargo_this_shift_wmt; dr.cargo_this_shift_wmt = cs.value; }
      if (d.cargo_to_date_wmt != null && !ct.value) { ct.value = d.cargo_to_date_wmt; dr.cargo_to_date_wmt = ct.value; }
      toDraft.set(dkey, dr);
      toast("Filled from SOF, LCT, anchorage and attendance – check and edit");
    } }, "Fill from today's records") : null, body,
    h("div", { class: "inrow" },
      editable ? h("button", { class: "btn primary", onclick: async () => {
        if (!inputs.pending_instructions.value.trim()) return toast("Pending instructions are required", "bad");
        const w = ws || await M.getOrCreateShift(shiftSel.date, shiftSel.code);
        const f = Object.fromEntries(F.map(([k]) => [k, inputs[k].value.trim() || (k === "pending_instructions" ? "" : null)]));
        f.cargo_this_shift_wmt = cs.value ? Number(cs.value) : null; f.cargo_to_date_wmt = ct.value ? Number(ct.value) : null;
        if (tr) await M.save("turnover_report", f, tr);
        else await M.save("turnover_report", { ...f, work_shift_id: w.id, nomination_id: nomId, prepared_by: M.ctx.user.id, prepared_at: nowIso() });
        toDraft.delete(dkey);
        toast("Turnover saved", "good"); app.refresh(true);
      } }, "Save turnover") : null,
      tr && !tr.acknowledged_by && M.canEdit("M10") && tr.prepared_by !== M.ctx.user.id ? h("button", { class: "btn good", onclick: async () => {
        await M.save("turnover_report", { acknowledged_by: M.ctx.user.id, acknowledged_at: nowIso() }, tr);
        toast("Received – handover acknowledged", "good"); app.refresh(true);
      } }, "Acknowledge (incoming)") : null,
      tr ? h("button", { class: "btn", onclick: () => openReport(R.turnover(tr)) }, "Report") : null)));
}

// ================================================================ approvals
// Same rules as the desktop approval bar: encoders submit; reviewers (R/A) return; approvers approve, lock, unlock.
export function approvals(root, app) {
  const approver = M.isApprover();
  if (!approvals.tab) approvals.tab = "ship";
  if (approvals.done == null) approvals.done = false;
  root.append(card(null, h("div", { class: "muted" }, approver ?
    "Approve, lock or return records. Returning and unlocking need a reason, kept in the audit trail." :
    "Submit your finished records for approval. OM / RM approve and lock them."),
    h("div", { class: "seg", style: "margin-top:8px" }, [["ship", "Shipments"], ["lct", "LCT trips"], ["shift", "Shifts"]].map(([k, l]) =>
      h("button", { class: approvals.tab === k ? "on" : "", onclick: () => { approvals.tab = k; app.refresh(); } }, l))),
    h("label", { class: "field check", style: "margin:8px 0 0" }, h("input", { type: "checkbox", style: "width:auto;min-height:0", checked: approvals.done || null,
      onchange: (e) => { approvals.done = e.target.checked; app.refresh(); } }), h("span", {}, "Show locked records"))));
  const units = [];
  const noms = M.nominations().filter((n) => !n.migrated);
  if (approvals.tab === "ship") for (const n of noms) units.push({ kind: "Shipment", module: "M1", title: M.nomLabel(n), recs: M.shipmentRecords(n.id) });
  if (approvals.tab === "lct") for (const n of noms) for (const t of M.tripsFor(n.id)) units.push({ kind: "LCT trip", module: "M3",
    title: `${n.shipment_no} · ${S.get("craft", t.craft_id)?.name || "?"} ${t.trip_ticket_no}`, recs: [["lct_trip", t]] });
  if (approvals.tab === "shift") for (const w of S.live("work_shift").sort((a, b) => ms(b.starts_at) - ms(a.starts_at)).slice(0, 60))
    units.push({ kind: "Shift", module: "M9", title: M.shiftLabel(w), recs: M.shiftRecords(w) });
  const list = h("div", { class: "list cols" });
  let shown = 0;
  for (const u of units) {
    const st = M.unitStatus(u.recs);
    if (st === "locked" && !approvals.done) continue;
    if (shown++ > 80) break;
    const mods = u.module === "M1" ? ["M0", "M1", "M2", "M8"] : u.module === "M9" ? ["M9", "M10"] : [u.module];
    const acts = [];
    if (st === "draft" && mods.some((m) => M.canEdit(m)) && !approver) acts.push(["Submit", "submitted", "primary"]);
    if (approver && ["draft", "submitted"].includes(st)) acts.push(["Approve", "approved", "primary"]);
    if (approver && st !== "locked") acts.push(["Lock", "locked", ""]);
    if (["submitted", "approved"].includes(st) && (approver || mods.some((m) => M.canReview(m)))) acts.push(["Return", "draft", "danger"]);
    if (approver && st === "locked") acts.push(["Unlock", "draft", "danger"]);
    list.append(h("div", { class: "item" }, h("div", { class: "row1" }, h("span", { class: "t" }, u.title), statusChip(st)),
      h("div", { class: "muted" }, `${u.kind} · ${u.recs.length} record(s)`),
      acts.length ? h("div", { class: "inrow" }, acts.map(([l, next, kind]) => h("button", { class: `btn small ${kind}`, onclick: async () => {
        let reason = null;
        if (l === "Unlock" || l === "Return") { reason = await ask(l, "Reason (recorded in the audit trail):"); if (!reason) return; }
        else if (!(await confirm(l, l === "Lock" ? `Lock ${u.title}? Locked records can only be changed after OM / RM unlock them for correction.` : `${l} ${u.title}?`, l))) return;
        const n = await M.setStatus(u.recs, next, reason);
        toast(n ? `${n} record(s) ${M.STATUS_LABEL[next].toLowerCase()}` : "Nothing to change", "good"); app.refresh(true);
      } }, l))) : null));
  }
  if (!shown) list.append(h("div", { class: "empty" }, "Nothing here."));
  root.append(list);
}

// ================================================================ more / account
export async function more(root, app) {
  const pend = await Sync.pendingCount();
  const iss = await Sync.conflicts();
  const last = await Sync.lastSync();
  const u = M.ctx.user;
  const item = (t, sub, on, right = "›") => h("div", { class: "item tap", onclick: on }, h("div", {}, h("div", { class: "t" }, t), sub ? h("div", { class: "muted" }, sub) : null), h("span", { class: "muted" }, right));
  root.append(card(null, h("div", { class: "mid" }, u?.full_name || ""), h("div", { class: "muted" }, `${M.roleName(u?.role)} · ${u?.email || ""}`)));
  const items = [];
  const ds = myDepts();
  if (ds.length > 1) items.push(item("Dashboard summary", "Year to date, all your departments", () => app.go("summary")));
  for (const d of ds) items.push(item(`${d.code} – ${d.name}`, d.code === "SMD" ? "Department dashboard and screens" : "Department dashboard",
    () => app.go(deptRoute(d.code))));
  if (M.canSee("M8")) items.push(item("Anchorage & shifting", "Arrival and shifting between anchorage points", () => app.go("anchorage")));
  for (const [r, t, sub] of app.extraNav()) items.push(item(t, sub, () => app.go(r)));
  items.push(item("Reports (PDF / Excel)", "Laytime, draft survey, despatch, LCT, shifts, vessel", () => app.go("reports")));
  items.push(item("Approvals", M.isApprover() ? "Approve, lock, return" : "Submit for approval", () => app.go("approvals")));
  items.push(item("Master data", M.canEdit("MD") ? "Personnel, anchorage points, LCT / barges, loading points" : "View lists", () => app.go("master")));
  if (M.canManage() || M.isApprover()) items.push(item("Users & roles", M.canManage() ? "Add people, reset passwords, set roles" : "View", () => app.go("users")));
  if (M.seesAudit()) items.push(item("Audit trail", "Every change, by whom and when", () => app.go("audit")));
  items.push(item("Sync", `${pend} waiting to send · last sync ${last ? fmt(last) : "never"}`, () => app.syncNow(true), "⟳"),
    item("Sync issues", iss.length ? `${iss.length} change(s) refused by the server` : "None", () => app.go("issues")),
    item(document.documentElement.classList.contains("light") ? "Dark mode" : "Light mode", null, () => app.toggleTheme(), ""),
    item("Change password", "Needs signal", () => app.changePassword()),
    item("Export backup", "Save this device's data and unsent changes to a file", () => app.exportBackup()),
    item("Restore unsent changes", "From a backup file, e.g. after the browser data was cleared", () => {
      const inp = h("input", { type: "file", accept: ".json,application/json", style: "display:none", onchange: () => { app.importBackup(inp.files[0]); inp.remove(); } });
      document.body.append(inp); inp.click();
    }),
    item("Sign out", "Your unsent changes stay on this phone", () => app.signOut(), ""));
  root.append(h("div", { class: "list menu" }, items));
  root.append(h("p", { class: "muted", style: "text-align:center;margin-top:18px" }, `CPC-DIN ${app.version} · device ${M.ctx.device}`));
}

export async function issues(root) {
  const iss = (await Sync.conflicts()).reverse();
  const why = { conflict: "Changed on another device first", locked: "Record is locked", denied: "Your role may not change this", error: "Server error" };
  root.append(h("div", { class: "list" }, iss.length ? iss.map((c) => h("div", { class: "item" },
    h("div", { class: "row1" }, h("span", { class: "t" }, `${c.table.replace(/_/g, " ")}`), h("span", { class: "when" }, fmt(c.at))),
    h("div", {}, chip(why[c.kind] || c.kind, "f0")), h("div", { class: "muted" }, c.message))) : h("div", { class: "empty" }, "No sync issues.")));
  if (iss.length) root.append(h("button", { class: "btn", style: "margin-top:12px;width:100%", onclick: async () => {
    if (await confirm("Clear list", "Clear the list of refused changes? (The server copy is already back on this phone.)", "Clear")) {
      await S.del("conflicts", iss.map((c) => c.id)); location.reload();
    } } }, "Clear list"));
}
