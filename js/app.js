// CPC-DIN — app shell: sign-in (online or offline), shipment picker, bottom navigation, auto sync.
import * as S from "./store.js";
import * as M from "./model.js";
import * as V from "./views.js";
import * as V2 from "./views2.js";
import * as V3 from "./views3.js";
import * as A from "./alerts.js";
import * as MV from "./mpdviews.js";
import * as EV from "./emdviews.js";
import * as HV from "./hraviews.js";
import * as Sync from "./sync.js";
import { Cloud, CloudError, Offline, rememberOffline, offlineCheck, offlineUser, forgetOffline } from "./cloud.js";
import { h, sheet, toast, confirm, field, isWide } from "./ui.js";
import { fmt } from "./util.js";
import * as EN from "./env.js";
import * as MPE from "./mpe.js";
import * as VV from "./vesselviews.js";

const VERSION = "3.9.2";
V.SUMMARY_CARDS.MPD = MV.summaryCard;
V.SUMMARY_CARDS.EMD = EV.emdSummaryCard;
V.SUMMARY_CARDS.SCM = EV.scmSummaryCard;
V.SUMMARY_CARDS.HRA = HV.hraSummaryCard;
V.SUMMARY_CARDS.ENV = EN.envSummaryCard;
V.SUMMARY_CARDS.MPE = MPE.mpeSummaryCard;
const ROUTES = {
  summary: ["Dashboard summary", V.summary], alerts: ["Alerts", V3.alertsView],
  mpd: ["MPD Dashboard", MV.mpdHome], lineup: ["Shift line-up & log", MV.lineup], tickets: ["Trip tickets", MV.tickets],
  stockyard: ["Stockyard", MV.stockyard], production: ["Production & shift lock", MV.production],
  emd: ["EMD Dashboard", EV.emdHome], fleet: ["Fleet status & SMR", EV.fleet], workorders: ["Work orders", EV.workorders], pm: ["Preventive maintenance", EV.pm],
  kpi: ["Equipment KPIs & reports", EV.kpi], efuel: ["Fuel (EMD)", EV.efuel], scm: ["SCM Dashboard", EV.scmHome], fuel: ["Fuel depot & dispensing", EV.fuel],
  hra: ["HRA Dashboard", HV.hraHome], timekeeping: ["Timekeeping", HV.timekeeping], rosters: ["Rosters", HV.rosters], otleave: ["OT & leave", HV.otleave],
  cutoff: ["Cut-off & payroll summary", HV.cutoff], agencies: ["Agencies & guards", HV.agencies],
  appraisals: ["Performance appraisal", HV.appraisals], incentives: ["Production incentive", HV.incentives],
  vperf: ["Vessel performance", VV.vesselPerf],
  paycost: ["Payroll cost by cut-off", HV.payrollCost],
  env: ["Environment Dashboard", EN.envHome], rainfall: ["Rainfall record", EN.rainfall], envrep: ["Rainfall report", EN.envReports],
  mpe: ["MPE Dashboard", MPE.mpeHome], plan: ["Plan & targets", MPE.planEntry], home: ["SMD Dashboard", V.home], sof: ["SOF events", V.sof], lct: ["LCT / barge trips", V.lct], shift: ["Shift", V.shift],
  more: ["More", V.more], anchorage: ["Anchorage & shifting", V.anchorage], approvals: ["Approvals", V.approvals],
  issues: ["Sync issues", V.issues], noms: ["Nominations", V2.noms], survey: ["Draft survey", V2.survey],
  reports: ["Reports", V2.reports], master: ["Master data", V2.master], users: ["Users & roles", V2.users], audit: ["Audit trail", V2.audit],
};
const ICONS = { timekeeping: "M12 8v4l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18", rosters: "M4 5h16v15H4zM4 9h16M9 5v15M8 3v4M16 3v4",
  otleave: "M4 12h4l2-6 4 12 2-6h4", cutoff: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6", agencies: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z", fleet: "M3 17h2l2-5h8l2 5h2M7 17a2 2 0 1 0 0 .1M17 17a2 2 0 1 0 0 .1M9 12V8h6v4", workorders: "M14 6l4 4-8 8H6v-4zM12 8l4 4",
  pm: "M12 8v4l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18", kpi: "M4 20V10M10 20V4M16 20v-8M22 20H2", fuel: "M5 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M4 21h12M15 8h2l2 2v8a1.5 1.5 0 0 1-3 0v-4h-1M8 7h4",
  efuel: "M5 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M4 21h12M15 8h2l2 2v8a1.5 1.5 0 0 1-3 0v-4h-1M8 7h4", tickets: "M4 7h16v4a2 2 0 0 0 0 4v4H4v-4a2 2 0 0 0 0-4zM10 7v12", lineup: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
  stockyard: "M2 19l6-9 4 5 3-3 7 7zM2 19h20", production: "M4 20V10M10 20V4M16 20v-8M22 20H2", alerts: "M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10.3 21a1.9 1.9 0 0 0 3.4 0", dept: "M4 18a8 8 0 1 1 16 0M12 18l4-5M4 18h16", summary: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z", home: "M3 12l9-8 9 8M5 10v10h5v-6h4v6h5V10", sof: "M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7",
  lct: "M3 16h18l-3 4H6zM6 16V9h8v7M14 11h4l2 5", shift: "M8 7a4 4 0 108 0 4 4 0 00-8 0M4 21c0-4 4-6 8-6s8 2 8 6",
  survey: "M4 20h16M6 20V10M10 20V4M14 20v-8M18 20v-5", noms: "M3 15l2 5h14l2-5zM6 15V8h12v7M12 8V3M9 5h6",
  approvals: "M4 12l5 5L20 6", reports: "M6 3h9l4 4v14H6zM9 12h6M9 16h6M9 8h3", more: "M4 6h16M4 12h16M4 18h16" };
const LABEL = { vperf: "Vessels", paycost: "Pay cost", rainfall: "Rain", appraisals: "Appraisal", incentives: "Incentive", envrep: "Report", plan: "Plan", timekeeping: "Time", rosters: "Roster", otleave: "OT/Leave", cutoff: "Cut-off", agencies: "Agencies", fleet: "Fleet", workorders: "WOs", pm: "PM", kpi: "KPIs", efuel: "Fuel", fuel: "Fuel", tickets: "Tickets", lineup: "Line-up", stockyard: "Stockyard", production: "Production", sof: "SOF", lct: "LCT", shift: "Shift", survey: "Survey", noms: "Noms", approvals: "Approve", reports: "Reports" };
// Module codes (M1, H2, P4 …) stay internal: they key the permissions and the server's policies, but a gap in the
// numbering means nothing to anyone reading a screen, so nothing on screen carries a code.
const MORE_TITLE = { sof: ["SOF events", "Events and live laytime"], lct: ["LCT / barge trips", "Trip tickets and cycle times"],
  shift: ["Shift attendance & turnover", "Per shift"], survey: ["Draft survey / daily update", "Daily reports and laytime update"],
  noms: ["Nominations", "Vessels, ETA, cargo and commercial terms"] };
/** department dashboards other than SMD: route d_<code> */
const DEPT_ROUTE = /^d_([A-Z]{3})$/;
const routeOk = (r) => !!ROUTES[r] || (DEPT_ROUTE.test(r) && V.myDepts().some((d) => d.code === r.slice(2)));
const routeTitle = (r) => ROUTES[r]?.[0] || (isWide() ? `${S.get("department", r.slice(2))?.name || r.slice(2)} Dashboard` : `${r.slice(2)} Dashboard`);
const routeView = (r) => ROUTES[r]?.[1] || ((root, a) => V.deptHome(root, a, r.slice(2)));
/** which department a screen belongs to (sidebar opens that department) */
const SMD_ROUTES = ["home", "noms", "sof", "survey", "lct", "anchorage", "shift", "vperf", "reports"];
const MPD_ROUTES = ["mpd", "lineup", "tickets", "stockyard", "production"];
const EMD_ROUTES = ["emd", "fleet", "workorders", "pm", "kpi", "efuel"];
const SCM_ROUTES = ["scm", "fuel"];
const HRA_ROUTES = ["hra", "timekeeping", "rosters", "otleave", "cutoff", "paycost", "agencies", "appraisals", "incentives"];
const ENV_ROUTES = ["env", "rainfall", "envrep"];
const MPE_ROUTES = ["mpe", "plan"];
const DEPT_HOME = { SMD: "home", MPD: "mpd", EMD: "emd", SCM: "scm", HRA: "hra", ENV: "env", MPE: "mpe" };
const DEPT_OF = Object.fromEntries([...SMD_ROUTES.map((r) => [r, "SMD"]), ...MPD_ROUTES.map((r) => [r, "MPD"]), ...EMD_ROUTES.map((r) => [r, "EMD"]), ...SCM_ROUTES.map((r) => [r, "SCM"]), ...HRA_ROUTES.map((r) => [r, "HRA"]), ...ENV_ROUTES.map((r) => [r, "ENV"]), ...MPE_ROUTES.map((r) => [r, "MPE"])]);
const LIVE_ROUTES = [...SMD_ROUTES, ...MPD_ROUTES, ...EMD_ROUTES, ...SCM_ROUTES, ...HRA_ROUTES, ...ENV_ROUTES, ...MPE_ROUTES];
const deptOfRoute = (r) => DEPT_OF[r] || (DEPT_ROUTE.test(r) ? r.slice(2) : null);
/** first screen: the summary for people in several departments, else their department's dashboard */
function homeRoute() {
  const ds = V.myDepts();
  if (ds.length !== 1) return "summary";
  return V.deptRoute(ds[0].code);
}
/** phone bottom bar follows the department in use:
 *  [Summary] · department home · its most-used screens for this person · More  (at most 5 buttons) */
let navDept = null;
function navRoutes() {
  const ds = V.myDepts();
  const multi = ds.length > 1;
  const here = deptOfRoute(app.route);
  if (here) navDept = here;
  if (!navDept || !ds.some((d) => d.code === navDept)) navDept = ds.some((d) => d.code === "SMD") ? "SMD" : ds[0]?.code || null;
  const out = multi ? ["summary"] : [];
  if (navDept === "SMD") {
    const mods = [["sof", ["M1"]], ["lct", ["M3"]], ["survey", ["M2"]], ["shift", ["M9", "M10"]], ["noms", ["M0"]]];
    const cand = M.isApprover() ? ["approvals"] : [];
    for (const [r, ms_] of mods) if (ms_.some((m) => M.canEdit(m))) cand.push(r);
    for (const [r, ms_] of mods) if (!cand.includes(r) && ms_.some((m) => M.canSee(m))) cand.push(r);
    cand.push("reports");
    out.push("home", ...cand.slice(0, multi ? 2 : 3));
  } else if (navDept === "MPD") {
    const mods = [["tickets", ["P2"]], ["lineup", ["P1"]], ["stockyard", ["P3"]], ["production", ["P4"]]];
    const cand = [];
    for (const [r, ms_] of mods) if (ms_.some((m) => M.canEdit(m))) cand.push(r);
    for (const [r, ms_] of mods) if (!cand.includes(r) && ms_.some((m) => M.canSee(m))) cand.push(r);
    out.push("mpd", ...cand.slice(0, multi ? 2 : 3));
  } else if (["EMD", "SCM", "HRA", "ENV", "MPE"].includes(navDept)) {
    const mods = { EMD: [["fleet", ["E1"]], ["workorders", ["E2"]], ["pm", ["E3"]], ["efuel", ["E4"]], ["kpi", ["E5"]]], SCM: [["fuel", ["S1"]]],
      HRA: [["timekeeping", ["H2"]], ["rosters", ["H1"]], ["otleave", ["H3"]], ["cutoff", ["H4"]], ["agencies", ["H5"]], ["paycost", ["H4"]], ["appraisals", ["H7"]], ["incentives", ["H8"]]],
      ENV: [["rainfall", ["V1"]], ["envrep", ["V2"]]], MPE: [["plan", ["Q1"]]] }[navDept];
    const cand = [];
    for (const [r, ms_] of mods) if (ms_.some((m) => M.canEdit(m))) cand.push(r);
    for (const [r, ms_] of mods) if (!cand.includes(r) && ms_.some((m) => M.canSee(m))) cand.push(r);
    out.push(DEPT_HOME[navDept], ...cand.slice(0, multi ? 2 : 3));
  } else if (navDept) {
    out.push(`d_${navDept}`, "alerts");
    if (M.isApprover()) out.push("approvals");
  }
  return [...out, "more"];
}

const app = {
  version: VERSION,
  nomId: localStorage.getItem("cpc_smd_nom") || null,
  route: "home",
  nom() { return this.nomId ? S.get("nomination", this.nomId) : null; },
  season: Number(localStorage.getItem("cpc_smd_season")) || null,
  seasons() { return [...new Set([new Date(Date.now() + 8 * 3600e3).getUTCFullYear(), ...M.nominations().map((n) => n.season)])].sort((a, b) => b - a); },
  curSeason() { return this.season || this.nom()?.season || this.seasons()[0]; },
  pickSeason(y) {
    this.season = y; localStorage.setItem("cpc_smd_season", String(y));
    if (this.nom()?.season !== y) {                       // jump to the shipment loading now in that season, else its latest
      const ns = M.nominations().filter((n) => n.season === y);
      this.nomId = (ns.find((n) => n.state === "loading") || ns[0])?.id || null;
      localStorage.setItem("cpc_smd_nom", this.nomId || "");
    }
    render();
  },
  pick(id) {
    this.nomId = id; localStorage.setItem("cpc_smd_nom", id || "");
    const n = this.nom();
    if (n && this.season && n.season !== this.season) { this.season = n.season; localStorage.setItem("cpc_smd_season", String(n.season)); }
    render();
  },
  go(r) { location.hash = r; },
  refresh(changed = false) { render(); if (changed) scheduleSync(); },
  syncNow: (loud) => doSync(loud),
  toggleTheme() {
    const light = document.documentElement.classList.toggle("light");
    localStorage.setItem("cpc_smd_theme", light ? "light" : "dark");
    render();
  },
  changePassword, signOut, exportBackup, importBackup, accountMenu,
  extraNav() {
    const inNav = navRoutes();
    const out = [];
    for (const [r, ok] of [["noms", M.canSee("M0")], ["sof", M.canSee("M1")], ["survey", M.canSee("M2")], ["lct", M.canSee("M3")],
      ["shift", M.canSee("M9") || M.canSee("M10")]]) if (ok && !inNav.includes(r)) out.push([r, ...MORE_TITLE[r]]);
    return out;
  },
};

// ------------------------------------------------------------------ boot
async function boot() {
  if (localStorage.getItem("cpc_smd_theme") === "light") document.documentElement.classList.add("light");
  M.ctx.device = localStorage.getItem("cpc_smd_device") || `phone-${Math.random().toString(36).slice(2, 10)}`;
  localStorage.setItem("cpc_smd_device", M.ctx.device);
  M.ctx.cloud = new Cloud();
  await S.open();
  if ("serviceWorker" in navigator && location.protocol === "https:") {
    const had = !!navigator.serviceWorker.controller;          // false on the very first visit: no reload needed then
    let done = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {   // a new release took over: load it now, instead of on the next launch
      if (had && !done) { done = true; location.reload(); }
    });
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
  // ask the browser not to clear this app's data under storage pressure (laptops and phones)
  if (navigator.storage?.persist) navigator.storage.persist().then((ok) => { M.ctx.persisted = ok; }).catch(() => {});
  let wasWide = isWide();
  window.addEventListener("resize", () => { if (isWide() !== wasWide) { wasWide = isWide(); render(); } });
  window.addEventListener("online", () => { M.ctx.online = true; doSync(false); paintTop(); });
  window.addEventListener("offline", () => { M.ctx.online = false; paintTop(); });
  window.addEventListener("hashchange", () => {
    for (const x of document.querySelectorAll(".sheet-wrap.open .sheet-head .x")) x.click();      // leaving the screen closes its forms
    const r = (location.hash || "").slice(1); app.route = routeOk(r) ? r : homeRoute(); pushRecent(app.route); render(); });
  const off = offlineUser();
  const me = off && S.get("app_user", off.user_id);
  if (M.ctx.cloud.session && me && me.active) return start(me);
  loginScreen();
}

function start(user) {
  M.ctx.user = user;
  M.ctx.site_id = user.site_id;
  app.route = (location.hash || "").slice(1);
  if (!routeOk(app.route)) app.route = homeRoute();
  pushRecent(app.route);
  document.body.innerHTML = "";
  document.body.append(h("aside", { class: "side", id: "side" }), h("header", { class: "top", id: "top" }),
    h("div", { class: "picker", id: "picker" }), h("main", { id: "main" }), nav());
  if (localStorage.getItem("cpc_smd_side") === "narrow") document.body.classList.add("narrow");
  navKey = navRoutes().join();
  render();
  doSync(false);
  setInterval(() => doSync(false), 3 * 60 * 1000);
}

// ------------------------------------------------------------------ sign-in
function loginScreen(msg = "") {
  const email = h("input", { type: "email", autocomplete: "username", placeholder: "name@company.com", value: offlineUser()?.email || "" });
  const pw = h("input", { type: "password", autocomplete: "current-password", placeholder: "Password" });
  const err = h("div", { class: "banner", style: msg ? "" : "display:none" }, msg);
  const btn = h("button", { class: "btn primary", type: "submit" }, "Sign in");
  const form = h("form", { onsubmit: async (e) => {
    e.preventDefault();
    btn.disabled = true; btn.textContent = "Signing in…"; err.style.display = "none";
    try { await signIn(email.value.trim(), pw.value); }
    catch (x) { err.textContent = x.message; err.style.display = ""; }
    finally { btn.disabled = false; btn.textContent = "Sign in"; }
  } }, field("Email", email), field("Password", pw), err, btn);
  document.body.innerHTML = "";
  document.body.append(h("div", { class: "login" }, h("div", { class: "box" },
    h("img", { src: "icons/icon-192.png", alt: "" }), h("h1", {}, "CPC-DIN"),
    h("div", { class: "muted" }, "CPC Dinagat Operations"), form,
    h("p", { class: "muted", style: "margin-top:18px" }, "Sign in with the email and password from your Admin. After the first sign-in with signal, you can sign in on this device without signal."))));
}

async function signIn(email, password) {
  if (!email || !password) throw new Error("Enter your email and password.");
  let userId;
  try {
    const s = await M.ctx.cloud.signIn(email, password);
    userId = s.user_id;
    const prev = await S.getState("owner_user_id");
    if (prev && prev !== userId) {
      const pend = await S.count("outbox");
      if (pend && !(await confirm("Another person's data", `This phone holds ${pend} unsent change(s) from another account. ` +
        "Signing in removes them from this phone. Ask that person to sign in and sync first if they are needed.", "Remove and continue", "danger"))) {
        M.ctx.cloud.forget(); throw new Error("Sign-in cancelled.");
      }
      await S.wipe(); forgetOffline();
    }
    await S.setState("owner_user_id", userId);
    M.ctx.user = { id: userId };
    toast("Downloading data…");
    await Sync.pull({ pulled: 0 });
    offlineCreds = null;
  } catch (e) {
    if (!(e instanceof Offline)) throw e;
    userId = await offlineCheck(email, password);
    if (!userId) throw new Error("No signal. Offline sign-in works only on a phone where you signed in before with signal.");
    offlineCreds = { email, password };
  }
  const me = S.get("app_user", userId);
  if (!me || !me.active) { M.ctx.cloud.forget(); throw new CloudError("Your account is not active. Ask the OM / RM.", 403); }
  if (me.must_change_password) {
    const ok = await changePassword(true);
    if (!ok) { M.ctx.cloud.forget(); throw new Error("Choose your own password to continue."); }
  }
  await rememberOffline(email, password, me);
  start(me);
}

async function changePassword(first = false) {
  const p1 = h("input", { type: "password", autocomplete: "new-password" });
  const p2 = h("input", { type: "password", autocomplete: "new-password" });
  const v = await sheet(first ? "Choose your password" : "Change password", h("div", {},
    h("p", { class: "muted" }, (first ? "You signed in with a temporary password. " : "") + "At least 10 characters, with letters and numbers."),
    field("New password", p1), field("Repeat", p2)), [{ label: "Cancel", value: null }, { label: "Save", kind: "primary", value: "ok",
      check: () => {
        const ok = p1.value.length >= 10 && /[A-Za-z]/.test(p1.value) && /\d/.test(p1.value) && p1.value === p2.value;
        if (!ok) toast(p1.value !== p2.value ? "The two entries differ" : "At least 10 characters with letters and numbers", "bad");
        return ok;
      } }]);
  if (v !== "ok") return false;
  try {
    await M.ctx.cloud.changePassword(p1.value);
    const off = offlineUser();
    if (off && M.ctx.user?.email) await rememberOffline(M.ctx.user.email, p1.value, M.ctx.user);
    toast("Password changed", "good");
    return true;
  } catch (e) {
    toast(e instanceof Offline ? "No signal – try again with signal" : e.message, "bad");
    return false;
  }
}

async function signOut() {
  const pend = await S.count("outbox");
  if (!(await confirm("Sign out", pend ? `${pend} change(s) are not sent yet. They stay on this phone and are sent when you sign in again with signal.` :
    "Sign out of CPC-DIN on this device?", "Sign out"))) return;
  M.ctx.cloud.forget();
  M.ctx.user = null;
  offlineCreds = null;
  location.hash = "";
  loginScreen();
}

// ------------------------------------------------------------------ sync
let syncTimer = null;
let offlineCreds = null;       // after a no-signal sign-in: kept in memory only, to reconnect when signal returns
let lastRes = null;
function scheduleSync() { clearTimeout(syncTimer); syncTimer = setTimeout(() => doSync(false), 5000); }
async function doSync(loud) {
  if (!M.ctx.user) return;
  if (!M.ctx.cloud.session && offlineCreds) {              // signed in without signal: connect now if we can
    try { await M.ctx.cloud.signIn(offlineCreds.email, offlineCreds.password); offlineCreds = null; }
    catch (e) {
      if (!(e instanceof Offline)) { offlineCreds = null; toast("Sign out and sign in again to sync: " + e.message, "bad"); }
      else if (loud) toast("No signal – changes are kept on this phone");
      return paintTop();
    }
  }
  paintTop("syncing");
  const res = await Sync.syncNow();
  lastRes = res;
  if (loud) toast(res.offline ? "No signal – changes are kept on this phone" : res.error ? res.error :
    `Synced: ${res.pushed} sent, ${res.pulled} received` + (res.refused.length ? `, ${res.refused.length} refused` : ""), res.error || res.refused.length ? "bad" : "good");
  else if (res.refused.length) toast(`${res.refused.length} change(s) refused by the server – see More → Sync issues`, "bad");
  if (!M.ctx.user) return;                                    // signed out while the sync ran
  const me = S.get("app_user", M.ctx.user.id);
  if (me && !me.active) { toast("Your account was deactivated.", "bad"); M.ctx.cloud.forget(); return loginScreen("Your account was deactivated."); }
  if (me) M.ctx.user = me;
  if (res.pulled || res.pushed) render(); else paintTop();
}

// ------------------------------------------------------------------ laptop sidebar (wide screens)
/** the screens (tabs) of each department; departments not yet live have their dashboard only */
const DEPT_TABS = {
  SMD: () => [["home", "Dashboard", "M7", true], ["noms", "Nominations", "M0", M.canSee("M0")], ["sof", "SOF events & laytime", "M1", M.canSee("M1")],
    ["survey", "Draft survey / daily update", "M2", M.canSee("M2")], ["lct", "LCT / barge trips", "M3", M.canSee("M3")],
    ["anchorage", "Anchorage & shifting", "M8", M.canSee("M8")], ["shift", M.HIDDEN_TABS.has("turnover") ? "Shift attendance" : "Attendance & turnover", "M9", M.canSee("M9") || M.canSee("M10")],
    ["vperf", "Vessel performance", "M4", M.canSee("M4")], ["reports", "Reports (PDF / Excel)", "", true]],
  MPD: () => [["mpd", "Dashboard", "", true], ["lineup", "Shift line-up & log", "P1", M.canSee("P1")], ["tickets", "Trip tickets", "P2", M.canSee("P2")],   // lineup: see HIDDEN_TABS
    ["stockyard", "Stockyard & reclaim", "P3", M.canSee("P3")], ["production", "Production & shift lock", "P4", M.canSee("P4")]],
  EMD: () => [["emd", "Dashboard", "", true], ["fleet", "Fleet status & SMR", "E1", M.canSee("E1")], ["workorders", "Work orders", "E2", M.canSee("E2")],
    ["pm", "Preventive maintenance", "E3", M.canSee("E3")], ["efuel", "Fuel accountability", "E4", M.canSee("E4")], ["kpi", "KPIs & reports", "E5", M.canSee("E5")]],
  SCM: () => [["scm", "Dashboard", "", true], ["fuel", "Fuel depot & dispensing", "S1", M.canSee("S1")]],
  HRA: () => [["hra", "Dashboard", "", true], ["timekeeping", "Timekeeping", "H2", M.canSee("H2")], ["rosters", "Rosters", "H1", M.canSee("H1")],
    ["otleave", "OT & leave", "H3", M.canSee("H3")], ["cutoff", "Cut-off & payroll summary", "H4", M.canSee("H4")], ["paycost", "Payroll cost", "H4", M.canSee("H4")], ["agencies", "Agencies & guards", "H5", M.canSee("H5")], ["appraisals", "Appraisal (heads)", "H7", M.canSee("H7")], ["incentives", "Incentive", "H8", M.canSee("H8")]],
  ENV: () => [["env", "Dashboard", "", true], ["rainfall", "Rainfall record", "V1", M.canSee("V1")], ["envrep", "Rainfall report", "V2", M.canSee("V2") || M.canSee("V1")]],
  MPE: () => [["mpe", "Actual vs Plan", "Q2", true], ["plan", "Plan & targets", "Q1", M.canSee("Q1")]],
};
const deptTabs = (code) => (DEPT_TABS[code] ? DEPT_TABS[code]() : [[`d_${code}`, "Dashboard", "", true]]).filter((t) => t[3] && !M.HIDDEN_TABS.has(t[0]));
// a dashboard-only role (General Manager, Executive) gets no approvals, no master data and no sync queue
const ADMIN = () => [["approvals", "Approvals", "", M.isApprover() || M.canEditAny()], ["master", "Master data", "", M.canManage() || M.canEditAny()],
  ["users", "Users & roles", "", M.canManage() || M.isApprover()],
  ["issues", "Sync issues", "", M.canEditAny()], ["audit", "Audit trail", "", M.seesAudit()]].filter((t) => t[3]);
let openDepts = (() => { try { return new Set(JSON.parse(localStorage.getItem("cpc_open_depts") || "[]")); } catch { return new Set(); } })();
/** divisions the person has folded away. Null until the first paint: only then is it known which division is theirs.
 *  With nothing remembered yet, every division but their own starts folded; after that their own choice is kept. */
let shutDivs = null;
const SHUT_KEY = "cpc_shut_divs";
/** the division of the person's own department, falling back to where they are now, then to the first one */
function homeDivision(mine) {
  const codes = M.deptsOf(M.ctx.user).filter((c) => c !== "*");
  const own = mine.find((d) => codes.includes(d.code)) || mine.find((d) => d.code === deptOfRoute(app.route)) || mine[0];
  return own?.division || null;
}
function initDivs(mine) {
  if (shutDivs) return;
  const saved = localStorage.getItem(SHUT_KEY);
  if (saved) { try { shutDivs = new Set(JSON.parse(saved)); return; } catch { /* unreadable: fall through to the default */ } }
  const home = homeDivision(mine);
  shutDivs = new Set(mine.map((d) => d.division).filter((v) => v && v !== home));
}
function toggleDiv(name) {
  shutDivs.has(name) ? shutDivs.delete(name) : shutDivs.add(name);
  try { localStorage.setItem(SHUT_KEY, JSON.stringify([...shutDivs])); } catch { /* storage off */ }
  paintSide();
}

// ---------------- recents: the screens last opened, so the usual four are one click away
const RECENT_KEY = "cpc_recent";
let recents = (() => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || "[]").filter((r) => typeof r === "string"); } catch { return []; } })();
function pushRecent(r) {
  if (!r || ["more", "summary", "alerts"].includes(r)) return;        // those two have their own buttons; More is a menu
  if (recents[0] === r) return;
  recents = [r, ...recents.filter((x) => x !== r)].slice(0, 6);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(recents)); } catch { /* storage off */ }
}
/** the short name of a screen, for the recents strip */
function recentLabel(r) {
  if (DEPT_ROUTE.test(r)) return S.get("department", r.slice(2))?.code || r.slice(2);
  return LABEL[r] || ROUTES[r]?.[0] || r;
}
function toggleDept(code) {
  openDepts.has(code) ? openDepts.delete(code) : openDepts.add(code);
  try { localStorage.setItem("cpc_open_depts", JSON.stringify([...openDepts])); } catch { /* storage off */ }
  paintSide();
}
/** a module code (M4, H2, PM) keys the permissions; it is never shown, so a tab's badge is an abbreviation of its name */
const isModCode = (c) => /^(MD|[MPESHVQ][0-9A-Z]{1,2})$/.test(c || "");
const sideBtn = ([r, label, code], cls = "") => h("button", { class: `${cls} ${app.route === r ? "on" : ""}`.trim(), title: label, "data-r": r,
  onclick: () => app.go(r) }, h("span", { class: code && !isModCode(code) ? "code" : "code abbr" }, (isModCode(code) ? "" : code) || label.slice(0, 2)),
h("span", { class: "lbl" }, label));
function sideNav() {
  const out = [h("div", { class: "sec" }, "Overview"), sideBtn(["summary", "Dashboard summary", "Σ"]),
    sideBtn(["alerts", alertCount ? `Alerts (${alertCount})` : "Alerts", "!"], alertCrit ? "crit" : "")];
  const here = deptOfRoute(app.route);
  const mine = V.myDepts();
  initDivs(mine);
  const rec = recents.filter((r) => r !== app.route && routeOk(r)).slice(0, 4);
  if (rec.length > 1) out.push(h("div", { class: "sec" }, "Recent"),
    h("div", { class: "recents" }, rec.map((r) => h("button", { class: "rec", title: ROUTES[r]?.[0] || recentLabel(r), onclick: () => app.go(r) }, recentLabel(r)))));
  let div = null;
  for (const d of mine) {
    if (d.division !== div) {
      div = d.division;
      const shut = shutDivs.has(div), n = mine.filter((x) => x.division === div).length;
      out.push(h("button", { class: `sec divsec ${shut ? "shut" : ""}`.trim(), title: `${div} – ${n} department(s)`, onclick: () => toggleDiv(div) },
        h("span", { class: "lbl" }, div), h("span", { class: "lbl chev" }, shut ? `▸ ${n}` : "▾")));
    }
    if (shutDivs.has(d.division) && here !== d.code) continue;         // folded away, unless you are in it
    const open = openDepts.has(d.code);
    out.push(h("button", { class: `dept ${here === d.code ? "here" : ""} ${open ? "open" : ""}`.trim(), title: d.name, "data-dept": d.code,
      onclick: () => toggleDept(d.code) },
      h("span", { class: "code" }, d.code), h("span", { class: "lbl" }, d.name), h("span", { class: "lbl chev" }, open ? "▾" : "▸")));
    if (open) out.push(h("div", { class: "tabs" }, deptTabs(d.code).map((t) => sideBtn(t, "sub"))));
  }
  const adm = ADMIN();
  if (adm.length) out.push(h("div", { class: "sec" }, "Admin"), adm.map((t) => sideBtn(t)));
  return out;
}

function paintSide() {
  const side = document.getElementById("side");
  if (!side) return;
  if (!isWide()) { side.replaceChildren(); return; }          // phones: bottom bar instead
  const u = M.ctx.user || {};
  const ini = (u.full_name || "?").split(" ").filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  side.replaceChildren(
    h("div", { class: "brand" }, h("img", { src: "icons/icon-192.png", alt: "" }),
      h("div", { class: "bt" }, h("b", {}, "CPC-DIN"), h("span", {}, "CPC Dinagat Operations"))),
    h("button", { class: "collapse", title: "Narrow / widen menu", onclick: () => {
      const n = document.body.classList.toggle("narrow"); localStorage.setItem("cpc_smd_side", n ? "narrow" : "wide");
    } }, "«"),
    h("nav", { class: "sidenav" }, sideNav()),
    h("button", { class: "me", onclick: () => accountMenu() }, h("span", { class: "av" }, ini),
      h("span", { class: "who" }, h("b", {}, u.full_name || ""), h("span", {}, M.roleName(u.role))), h("span", { class: "lbl" }, "▾")),
    h("div", { class: "ver" }, `v${VERSION} · CPC Dinagat Operations`));
}

async function accountMenu() {
  const light = document.documentElement.classList.contains("light");
  const v = await sheet(M.ctx.user.full_name, h("div", { class: "muted" }, `${M.roleName(M.ctx.user.role)} · ${M.ctx.user.email || ""}`), [
    { label: light ? "Dark mode" : "Light mode", value: "theme" }, { label: "Change password", value: "pw" },
    { label: "Export backup", value: "backup" }, { label: "Sign out", kind: "danger", value: "out" }]);
  if (v === "theme") app.toggleTheme();
  if (v === "pw") changePassword();
  if (v === "backup") exportBackup();
  if (v === "out") signOut();
}

// ------------------------------------------------------------------ backup (unsent changes are safe even if the browser is cleared)
async function exportBackup() {
  const data = await S.dump();
  const pend = data.outbox.length;
  const doc = { app: "CPC-DIN", version: VERSION, exported_at: new Date().toISOString(), user: M.ctx.user.email, device: M.ctx.device, ...data };
  const stamp = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 16).replace(/[-:T]/g, "");
  const blob = new Blob([JSON.stringify(doc)], { type: "application/json" });
  const a = h("a", { href: URL.createObjectURL(blob), download: `CPC-DIN_backup_${stamp}.json` });
  document.body.append(a); a.click(); a.remove();
  toast(pend ? `Backup saved – includes ${pend} unsent change(s)` : "Backup saved (everything is already on the server)", "good");
}

async function importBackup(file) {
  if (!file) return;
  let doc;
  try { doc = JSON.parse(await file.text()); } catch { return toast("Not a CPC-DIN backup file", "bad"); }
  if (!["CPC-DIN", "CPC_SMD"].includes(doc.app) || !Array.isArray(doc.outbox)) return toast("Not a CPC-DIN backup file", "bad");
  const have = new Set((await S.list("outbox")).map((o) => `${o.table}:${o.row_id}:${o.payload.row_version}`));
  const todo = doc.outbox.filter((o) => !have.has(`${o.table}:${o.row_id}:${o.payload.row_version}`));
  if (!todo.length) return toast("Nothing to restore – no unsent changes in that file");
  if (!(await confirm("Restore unsent changes", `${todo.length} unsent change(s) from ${doc.user} (${doc.exported_at.slice(0, 16).replace("T", " ")} UTC) ` +
    "will be sent to the server. Changes already sent are not repeated.", "Restore"))) return;
  for (const o of todo.sort((a, b) => a.seq - b.seq)) {
    await S.put(o.table, [o.payload]);
    await S.add("outbox", { table: o.table, row_id: o.row_id, payload: o.payload, queued_at: o.queued_at || Date.now() });
  }
  toast(`${todo.length} change(s) restored – sending`, "good");
  doSync(true);
}

// ------------------------------------------------------------------ rendering
let navKey = "";
function svgIcon(d) {
  const NS = "http://www.w3.org/2000/svg";
  const s = document.createElementNS(NS, "svg");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("fill", "none"); s.setAttribute("stroke", "currentColor");
  s.setAttribute("stroke-width", "1.8"); s.setAttribute("stroke-linecap", "round"); s.setAttribute("stroke-linejoin", "round");
  const p = document.createElementNS(NS, "path"); p.setAttribute("d", d); s.append(p);
  return s;
}
function nav() {
  return h("nav", { class: "nav", id: "nav" }, navRoutes().map((r) => {
    const label = r === "summary" ? "Summary" : r === "home" ? "SMD" : r === "mpd" ? "MPD" : r === "emd" ? "EMD" : r === "scm" ? "SCM" : r === "hra" ? "HRA" : r === "env" ? "ENV" : r === "mpe" ? "MPE" : r === "more" ? "More" : r === "alerts" ? "Alerts"
      : DEPT_ROUTE.test(r) ? r.slice(2) : LABEL[r];
    return h("button", { "data-r": r, onclick: () => app.go(r) }, h("span", { class: "pill" }, svgIcon(ICONS[DEPT_ROUTE.test(r) || ["mpd", "emd", "scm", "hra", "env", "mpe"].includes(r) ? "dept" : r] || ICONS.home),
      r === "alerts" ? h("span", { class: "nbadge", hidden: true }) : null), h("span", { class: "nl" }, label));
  }));
}

async function paintTop(state) {
  const top = document.getElementById("top");
  if (!top) return;
  const pend = await Sync.pendingCount();
  const outbox = pend ? await S.list("outbox") : [];
  const oldest = Math.min(...outbox.map((o) => o.queued_at || Date.now()));
  const stale = pend && Date.now() - oldest > 12 * 3600e3;
  const cls = state === "syncing" ? "pend" : !navigator.onLine ? "off" : lastRes?.error || lastRes?.refused?.length ? "err" : pend ? "pend" : "";
  const label = state === "syncing" ? "Syncing…" : !navigator.onLine ? `Offline${pend ? " · " + pend : ""}` : pend ? `${pend} to send` : "Synced";
  top.innerHTML = "";
  top.append(h("img", { class: "emb", src: "icons/icon-192.png", alt: "" }),
    h("div", { class: "tt" }, h("h1", {}, routeTitle(app.route)), h("div", { class: "sub" }, app.nom() && SMD_ROUTES.includes(app.route) ? M.nomLabel(app.nom())
      : DEPT_ROUTE.test(app.route) ? (S.get("department", app.route.slice(2))?.name || "") : MPD_ROUTES.includes(app.route) ? "Mine Production" : EMD_ROUTES.includes(app.route) ? "Equipment Maintenance" : SCM_ROUTES.includes(app.route) ? "Supply Chain" : HRA_ROUTES.includes(app.route) ? "HR and Admin" : ENV_ROUTES.includes(app.route) ? "Environment" : MPE_ROUTES.includes(app.route) ? "Mine Planning and Engineering" : "CPC Dinagat Operations")),
    h("button", { class: `bell ${alertCount ? "has" : ""} ${alertCrit ? "crit" : ""}`.trim(), title: "Alerts", "aria-label": `Alerts: ${alertCount}`,
      onclick: () => app.go("alerts") }, svgIcon("M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10.3 21a1.9 1.9 0 0 0 3.4 0"),
      alertCount ? h("span", { class: "n" }, alertCount > 99 ? "99+" : String(alertCount)) : null),
    h("button", { class: "syncbtn", onclick: () => doSync(true) }, h("span", { class: `dot ${cls}` }), label));
  document.getElementById("stale")?.remove();
  if (stale) top.after(h("div", { class: "banner stale", id: "stale" }, `${pend} change(s) not sent for over 12 hours. Connect to signal and press Sync, `,
    h("a", { href: "#", onclick: (e) => { e.preventDefault(); exportBackup(); } }, "or save a backup file"), "."));
}

function paintPicker() {
  const box = document.getElementById("picker");
  box.innerHTML = "";
  if (!["home", "sof", "lct", "anchorage", "shift", "survey"].includes(app.route)) return;    // SMD screens
  const season = app.curSeason();
  const noms = M.nominations().filter((n) => n.season === season);
  const y = h("select", { "aria-label": "Season", class: "season", onchange: () => app.pickSeason(Number(y.value)) },
    app.seasons().map((x) => h("option", { value: String(x) }, `Season ${x}`)));
  y.value = String(season);
  const s = h("select", { "aria-label": "Shipment", onchange: () => app.pick(s.value || null) },
    h("option", { value: "" }, noms.length ? "— choose shipment —" : `— no shipments in ${season} —`),
    noms.map((n) => h("option", { value: n.id }, M.nomLabel(n))));
  s.value = app.nomId || "";
  box.append(y, s);
}

let rendering = false, lastRoute = null, alertCount = 0, alertCrit = false, lastNotify = 0;
async function render() {
  if (!M.ctx.user || !document.getElementById("main") || rendering) return;
  rendering = true;
  try {
    if (app.nomId && !S.get("nomination", app.nomId)) app.nomId = null;
    if (!app.nomId) {                        // default: the shipment loading now, else the latest (in the chosen season)
      const pool = app.season ? M.nominations().filter((x) => x.season === app.season) : M.nominations();
      const n = pool.find((x) => x.state === "loading") || pool[0];
      if (n) app.nomId = n.id;
    }
    if (navRoutes().join() !== navKey) { navKey = navRoutes().join(); document.getElementById("nav").replaceWith(nav()); }   // role changed
    const inNav = navRoutes();
    const inMore = !inNav.includes(app.route) && !LIVE_ROUTES.includes(app.route) && !DEPT_ROUTE.test(app.route) && !["summary", "alerts"].includes(app.route);
    const owner = inNav.includes(app.route) ? app.route : DEPT_OF[app.route] ? DEPT_HOME[DEPT_OF[app.route]] : inMore ? "more" : null;
    for (const b of document.querySelectorAll("#nav button")) b.classList.toggle("on", b.dataset.r === owner);
    try {
      const list = A.alerts();
      alertCount = A.badgeCount(list); alertCrit = list.some((a) => a.level === "crit");
      if (Date.now() - lastNotify > 60e3) { lastNotify = Date.now(); V3.notifyNew(list); }
    } catch (e) { console.error(e); alertCount = 0; }
    const nb = document.querySelector("#nav .nbadge");
    if (nb) { nb.hidden = !alertCount; nb.textContent = alertCount > 9 ? "9+" : String(alertCount); }
    await paintTop();
    paintPicker();
    const dep = deptOfRoute(app.route);
    if (dep && app.route !== lastRoute) openDepts.add(dep);                // opening a screen opens its department in the sidebar
    lastRoute = app.route;
    paintSide();
    const main = document.getElementById("main");
    const fresh = h("div", {});
    await routeView(app.route)(fresh, app);
    main.replaceChildren(...fresh.childNodes);
    for (const f of document.querySelectorAll("body > .fab")) f.remove();
    for (const f of main.querySelectorAll(".fab")) document.body.append(f);
  } catch (e) {
    console.error(e);
    document.getElementById("main").append(h("div", { class: "banner" }, `Something went wrong: ${e.message}`));
  } finally {
    rendering = false;
  }
}

window.cpcApp = app;           // for tests
boot().catch((e) => {                 // the app could not start: say so and offer the repair, instead of sitting on "Loading…"
  console.error(e);
  const m = document.querySelector(".login .muted");
  if (!m) return;
  m.textContent = `The app could not start on this device: ${e?.message || e}`;
  const b = document.createElement("button");
  b.textContent = "Repair and reload";
  b.style.cssText = "margin-top:14px;padding:10px 18px;font-size:16px;border-radius:8px;border:0;background:#2d6cdf;color:#fff";
  b.onclick = async () => {
    try { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); } catch { /* ignore */ }
    try { for (const k of await caches.keys()) await caches.delete(k); } catch { /* ignore */ }
    location.reload();
  };
  m.parentNode.appendChild(b);
});
