// CPC-DIN — Alerts screen: laytime (A, B), missing entries and data checks (C). Each alert opens the exact screen and field.
import * as S from "./store.js";
import * as M from "./model.js";
import * as A from "./alerts.js";
import { eventSheet, tripSheet } from "./views.js";
import { editNomination, editSurvey } from "./views2.js";
import { h, card, toast, setFocusHint } from "./ui.js";

const KINDS = [["all", "All"], ["laytime", "Laytime"], ["missing", "Missing entries"], ["check", "Data checks"]];
const ICON = { crit: "●", warn: "▲", info: "○" };

/** open the screen and field an alert points to */
export async function openTarget(app, t) {
  if (t.kind === "route") return app.go(t.route);
  const nom = S.get("nomination", t.nomId);
  if (!nom) return toast("That shipment is no longer on this device", "bad");
  if (app.nomId !== nom.id) app.pick(nom.id);
  const route = { nom: "noms", event: "sof", sof: "sof", survey: "survey", trip: "lct", home: "home" }[t.kind];
  app.go(route);
  await new Promise((r) => setTimeout(r, 120));                 // let the screen draw first
  setFocusHint(t.field || (t.kind === "event" && t.milestone ? "Milestone" : null));
  if (t.kind === "nom") return editNomination(app, nom);
  if (t.kind === "event") return eventSheet(app, nom, t.eventId ? S.get("sof_event", t.eventId) : null, { milestone: t.milestone });
  if (t.kind === "survey") return editSurvey(app, nom, null);
  if (t.kind === "trip") { const tr = S.get("lct_trip", t.tripId); return tr ? tripSheet(app, nom, tr) : null; }
}

let filter = "all";
export function alertsView(root, app) {
  const list = A.alerts();
  const count = (k) => (k === "all" ? list.length : list.filter((a) => a.kind === k).length);
  root.append(h("div", { class: "chips span-all" }, KINDS.map(([k, l]) => h("button", { class: filter === k ? "on" : "",
    onclick: () => { filter = k; app.refresh(); } }, `${l} (${count(k)})`))));
  if ("Notification" in window && Notification.permission === "default") {
    root.append(card(null, h("div", { class: "meterrow", style: "align-items:center" }, h("span", { class: "muted" }, "Show urgent alerts as notifications on this device while CPC-DIN is open."),
      h("button", { class: "btn small primary", onclick: async () => { await Notification.requestPermission(); app.refresh(); } }, "Turn on"))));
  }
  const shown = list.filter((a) => filter === "all" || a.kind === filter);
  if (!shown.length) {
    root.append(card(null, h("div", { class: "empty" }, list.length ? "Nothing in this group." : "No alerts. Everything that should be entered is in.")));
    return;
  }
  const groups = [["laytime", "Laytime"], ["missing", "Missing entries – tap to enter"], ["check", "Data checks – tap to review"]];
  for (const [k, title] of groups) {
    const xs = shown.filter((a) => a.kind === k);
    if (!xs.length) continue;
    root.append(card(title, h("div", { class: "alist" }, xs.map((a) => h("button", { class: `alert ${a.level}`, onclick: () => openTarget(app, a.target) },
      h("span", { class: "ic" }, ICON[a.level]), h("span", { class: "tx" }, h("b", {}, a.title), h("small", {}, a.detail)), h("span", { class: "go" }, "›"))))));
  }
  if (!A.receivesLaytime() && filter !== "missing" && filter !== "check")
    root.append(h("p", { class: "muted" }, "Laytime alerts go to the OM, RM, GM and SMD Superintendent; an Admin can add others under Users → Access."));
}

/** laptop/phone notification for urgent alerts not yet shown on this device (only while the app is open) */
export async function notifyNew(list) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  let seen = {};
  try { seen = JSON.parse(localStorage.getItem("cpc_alerts_seen") || "{}"); } catch { /* reset */ }
  const fresh = list.filter((a) => a.level === "crit" || (a.level === "warn" && a.kind === "laytime")).filter((a) => !seen[a.id]);
  if (!fresh.length) return;
  const reg = await navigator.serviceWorker?.getRegistration?.();
  for (const a of fresh.slice(0, 3)) {
    const opts = { body: a.detail, tag: a.id, icon: "icons/icon-192.png", badge: "icons/icon-192.png", data: { hash: "alerts" } };
    try { reg ? await reg.showNotification(a.title, opts) : new Notification(a.title, opts); } catch { /* not allowed here */ }
    seen[a.id] = Date.now();
  }
  for (const [k, t] of Object.entries(seen)) if (Date.now() - t > 14 * 864e5) delete seen[k];
  try { localStorage.setItem("cpc_alerts_seen", JSON.stringify(seen)); } catch { /* storage full */ }
}
