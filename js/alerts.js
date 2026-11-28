// CPC-DIN — alerts (roadmap A, B, C): laytime expiry & ETA changes, laytime forecast, missing entries, data checks.
// Worked out on the device from the synced records, so they also show offline. Each alert points to the exact screen
// and field that needs the entry (target), which the Alerts page opens.
import * as S from "./store.js";
import * as M from "./model.js";
import { ms, fmt, fmtDay, local, fromLocal, n0, shiftWindow } from "./util.js";
import * as P from "./mpd.js";

const H = 3600e3, DAY = 864e5;
/** roles that receive laytime alerts by default; an Admin can add others (right "laytime_alerts") or turn it off per person */
export const LAYTIME_ROLES = ["om", "rm", "gm", "smd_superintendent", "admin"];
export function receivesLaytime(u = M.me()) {
  if (!u) return false;
  const f = typeof u.flags === "string" ? JSON.parse(u.flags || "{}") : (u.flags || {});
  if (typeof f.laytime_alerts === "boolean") return f.laytime_alerts;
  return LAYTIME_ROLES.includes(u.role);
}

/** shipments worth checking: this season and last, not imported, not locked */
function shipments() {
  const y = local(Date.now()).y;
  return S.live("nomination").filter((n) => !n.migrated && n.season >= y - 1 && n.status !== "locked");
}

/** loaded so far (draft surveys) and the recent daily rate, for the forecast */
export function forecast(n, r = M.laytimeFor(n)) {
  const reps = M.reportsFor(n.id);
  const loaded = reps.reduce((s, x) => s + (x.loaded_today_wmt || 0), 0);
  const plan = n.stowage_plan_wmt || n.bl_qty_wmt || 0;
  const recent = reps.slice(-3).map((x) => x.loaded_today_wmt || 0).filter((x) => x > 0);
  const rate = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : null;
  if (!plan || !rate || r.laytimeStart == null) return null;
  const left = Math.max(plan - loaded, 0);
  const finish = Date.now() + (left / rate) * DAY;
  const exp = r.expiryTime;
  const dem = n.dem_rate_usd_day || 0, pctD = n.despatch_pct ?? 0.5;
  const marginDays = exp ? (exp - finish) / DAY : null;
  return { loaded, plan, left, rate, finish, expiry: exp, marginDays,
    despatchUsd: marginDays != null && marginDays > 0 ? marginDays * dem * pctD : 0,
    demurrageUsd: marginDays != null && marginDays < 0 ? -marginDays * dem : 0 };
}

const NOM_NEEDS = [
  ["eta", "ETA CPC loading anchorage", (n) => ["nominated", "accepted"].includes(n.state)],
  ["stowage_plan_wmt", "Stowage plan (WMT)", () => true],
  ["cp_load_rate_wmt_day", "C/P load rate (WMT/day)", () => true],
  ["dem_rate_usd_day", "Demurrage rate (USD PDPR)", () => true],
  ["buyer", "Buyer", () => true],
  ["voyage_no", "Voyage no.", () => true],
  ["bl_qty_wmt", "BL quantity (WMT, final)", (n) => ["completed", "sailed"].includes(n.state)],
];
const TRIP_SEQ = M.TRIP_STEPS;

/** all alerts this person should see, most urgent first */
export function alerts() {
  const out = [];
  const now = Date.now();
  const add = (a) => out.push(a);
  const seeLay = receivesLaytime();
  const fixNom = M.canEdit("M0") || M.canManage(), fixSof = M.canEdit("M1"), fixSurvey = M.canEdit("M2"), fixLct = M.canEdit("M3");
  for (const n of shipments()) {
    const label = M.nomShort ? M.nomShort(n) : n.shipment_no;
    const ev = M.eventsFor(n.id);
    const [start, end] = M.laytimeWindow(n, ev);
    // ---- A: laytime expiry and ETA changes
    if (seeLay && start != null && end == null) {
      const r = M.laytimeFor(n);
      const exp = r.expiryTime;
      if (exp != null) {
        const left = (exp - now) / H;
        if (left <= 0) add({ id: `lt-dem-${n.id}`, level: "crit", kind: "laytime", nomId: n.id, title: `${label}: on demurrage`,
          detail: `Laytime expired ${fmt(exp)}. Demurrage USD ${n0(n.dem_rate_usd_day)}/day is running.`, target: { kind: "sof", nomId: n.id } });
        else if (left <= 6) add({ id: `lt-6-${n.id}`, level: "crit", kind: "laytime", nomId: n.id, title: `${label}: laytime expires in ${left.toFixed(1)} h`,
          detail: `Expiry ${fmt(exp)}.`, target: { kind: "sof", nomId: n.id } });
        else if (left <= 24) add({ id: `lt-24-${n.id}`, level: "warn", kind: "laytime", nomId: n.id, title: `${label}: laytime expires in ${Math.round(left)} h`,
          detail: `Expiry ${fmt(exp)}.`, target: { kind: "sof", nomId: n.id } });
      }
      // ---- B: forecast
      const f = forecast(n, r);
      if (f && f.marginDays != null) {
        if (f.marginDays < 0) add({ id: `fc-${n.id}`, level: "warn", kind: "laytime", nomId: n.id, title: `${label}: forecast to finish after laytime`,
          detail: `At ${n0(f.rate)} WMT/day, ${n0(f.left)} WMT left → completes about ${fmt(f.finish)}, ${(-f.marginDays * 24).toFixed(0)} h past expiry. Est. demurrage USD ${n0(f.demurrageUsd)}.`,
          target: { kind: "home", nomId: n.id } });
        else add({ id: `fc-${n.id}`, level: "info", kind: "laytime", nomId: n.id, title: `${label}: forecast despatch USD ${n0(f.despatchUsd)}`,
          detail: `At ${n0(f.rate)} WMT/day, ${n0(f.left)} WMT left → completes about ${fmt(f.finish)}, ${(f.marginDays * 24).toFixed(0)} h before expiry.`,
          target: { kind: "home", nomId: n.id } });
      }
    }
    if (seeLay && start == null) {
      const etas = S.live("nomination_eta").filter((e) => e.nomination_id === n.id).sort((a, b) => ms(a.received_at) - ms(b.received_at));
      const last = etas[etas.length - 1], prev = etas[etas.length - 2];
      if (last && prev && now - ms(last.received_at) < 72 * H && ms(last.eta) !== ms(prev.eta)) {
        const later = ms(last.eta) > ms(prev.eta);
        add({ id: `eta-${last.id}`, level: later ? "warn" : "info", kind: "laytime", nomId: n.id, title: `${label}: ETA ${later ? "moved later" : "moved earlier"}`,
          detail: `${fmt(prev.eta)} → ${fmt(last.eta)}${last.source ? ` (${last.source})` : ""}.`, target: { kind: "nom", nomId: n.id, field: "ETA CPC loading anchorage" } });
      }
    }
    // ---- C: missing entries
    if (fixNom) {
      for (const [k, lbl, when] of NOM_NEEDS) if (when(n) && (n[k] == null || n[k] === "")) {
        add({ id: `mn-${n.id}-${k}`, level: k === "bl_qty_wmt" || k === "dem_rate_usd_day" || k === "cp_load_rate_wmt_day" ? "warn" : "info",
          kind: "missing", nomId: n.id, title: `${label}: ${lbl} not entered`, detail: "Nomination", target: { kind: "nom", nomId: n.id, field: lbl } });
      }
      const v = M.vesselOf(n);
      if (!v || !M.imoValid(v.imo_no)) add({ id: `mn-${n.id}-imo`, level: "info", kind: "missing", nomId: n.id, title: `${label}: IMO number not entered`,
        detail: "Ship particulars", target: { kind: "nom", nomId: n.id, field: "IMO number" } });
      else if (!v.cranes_no) add({ id: `mn-${n.id}-cranes`, level: "info", kind: "missing", nomId: n.id, title: `${label}: number of cranes not entered`,
        detail: "Needed for the crane-breakdown factor", target: { kind: "nom", nomId: n.id, field: "Cranes (no.)" } });
    }
    if (fixSof) {
      const has = (m) => ev.some((e) => e.milestone === m);
      const need = [];
      if (["arrived", "loading", "completed", "sailed"].includes(n.state) && !has("arrival_pilot_station")) need.push("arrival_pilot_station");
      if (has("commenced_loading") && !has("nor2_tendered") && !n.laytime_start_override) need.push("nor2_tendered");
      if (has("completed_loading") && !has("commenced_loading")) need.push("commenced_loading");
      const done = M.milestoneTime(ev, "completed_loading", false);
      if (done && now - done > 12 * H && !has("documents_on_board")) need.push("documents_on_board");
      if (done && now - done > 24 * H && !has("sailed")) need.push("sailed");
      for (const m of need) add({ id: `ms-${n.id}-${m}`, level: m === "nor2_tendered" ? "warn" : "info", kind: "missing", nomId: n.id,
        title: `${label}: "${M.MILESTONES[m]}" not recorded`, detail: "SOF milestone", target: { kind: "event", nomId: n.id, milestone: m } });
      // ---- C: data checks on the SOF
      const order = [["nor1_tendered", "nor2_tendered"], ["arrival_pilot_station", "commenced_loading"], ["commenced_loading", "completed_loading"],
        ["completed_loading", "documents_on_board"], ["documents_on_board", "sailed"]];
      for (const [a, b] of order) {
        const ta = M.milestoneTime(ev, a), tb = M.milestoneTime(ev, b);
        if (ta != null && tb != null && tb < ta) {
          const e = ev.find((x) => x.milestone === b);
          add({ id: `ck-ord-${n.id}-${b}`, level: "warn", kind: "check", nomId: n.id, title: `${label}: "${M.MILESTONES[b]}" is before "${M.MILESTONES[a]}"`,
            detail: `${fmt(tb)} vs ${fmt(ta)} – check the times.`, target: { kind: "event", nomId: n.id, eventId: e?.id, field: "Date & time" } });
        }
      }
      for (const m of Object.keys(M.MILESTONES)) {
        const xs = ev.filter((e) => e.milestone === m);
        if (xs.length > 1 && !["nor1_tendered", "nor2_tendered"].includes(m)) add({ id: `ck-dup-${n.id}-${m}`, level: "info", kind: "check", nomId: n.id,
          title: `${label}: "${M.MILESTONES[m]}" recorded ${xs.length} times`, detail: "Keep one, or clear the milestone on the others.",
          target: { kind: "event", nomId: n.id, eventId: xs[xs.length - 1].id, field: "Milestone" } });
      }
      for (const e of ev) if (ms(e.event_time) > now + 15 * 60e3) add({ id: `ck-fut-${e.id}`, level: "warn", kind: "check", nomId: n.id,
        title: `${label}: event in the future`, detail: `${fmt(e.event_time)} – ${e.description || ""}`, target: { kind: "event", nomId: n.id, eventId: e.id, field: "Date & time" } });
      for (let i = 1; i < ev.length; i++) {
        const gap = (ms(ev[i].event_time) - ms(ev[i - 1].event_time)) / H;
        if (start != null && ms(ev[i].event_time) > start && (end == null || ms(ev[i].event_time) <= end) && gap > 24)
          add({ id: `ck-gap-${ev[i].id}`, level: "info", kind: "check", nomId: n.id, title: `${label}: ${Math.round(gap)} h without an SOF entry`,
            detail: `${fmt(ev[i - 1].event_time)} → ${fmt(ev[i].event_time)} during laytime.`, target: { kind: "sof", nomId: n.id } });
      }
    }
    if (fixSurvey && n.state === "loading") {
      const reps = M.reportsFor(n.id);
      const l = local(now);
      let due = fromLocal(l.y, l.m, l.d, M.REPORT_CUTOFF_H, 0);
      if (now < due) due -= DAY;
      const lastAsOf = reps.length ? ms(reps[reps.length - 1].survey_as_of) : null;
      const began = M.milestoneTime(ev, "commenced_loading");
      if (began != null && began < due && (lastAsOf == null || lastAsOf < due - 60e3))
        add({ id: `mn-ds-${n.id}-${due}`, level: "warn", kind: "missing", nomId: n.id, title: `${label}: daily update for ${fmtDay(due)} not entered`,
          detail: `Cut-off ${String(M.REPORT_CUTOFF_H).padStart(2, "0")}00H.`, target: { kind: "survey", nomId: n.id, field: "Cargo loaded today" } });
    }
    if (fixLct) {
      for (const t of M.tripsFor(n.id)) {
        if (t.status === "locked") continue;
        const filled = TRIP_SEQ.map(([k]) => t[k] != null && t[k] !== "");
        const lastIdx = filled.lastIndexOf(true);
        const gapIdx = filled.findIndex((x, i) => !x && i < lastIdx);
        if (gapIdx >= 0) add({ id: `mn-trip-${t.id}-${TRIP_SEQ[gapIdx][0]}`, level: "info", kind: "missing", nomId: n.id,
          title: `${label} trip ${t.trip_ticket_no}: ${TRIP_SEQ[gapIdx][1]} not entered`, detail: "LCT / barge trip",
          target: { kind: "trip", nomId: n.id, tripId: t.id, field: TRIP_SEQ[gapIdx][1] } });
        if (t.unloading_end && !M.tlTotal(t)) add({ id: `mn-trip-${t.id}-tl`, level: "warn", kind: "missing", nomId: n.id,
          title: `${label} trip ${t.trip_ticket_no}: truckloads not entered`, detail: "Unloaded, but no truckloads.",
          target: { kind: "trip", nomId: n.id, tripId: t.id, field: "Truckloads – CPC" } });
        for (let i = 1; i < TRIP_SEQ.length; i++) {
          const a = ms(t[TRIP_SEQ[i - 1][0]]), b = ms(t[TRIP_SEQ[i][0]]);
          if (a != null && b != null && b < a) {
            add({ id: `ck-trip-${t.id}-${i}`, level: "warn", kind: "check", nomId: n.id, title: `${label} trip ${t.trip_ticket_no}: ${TRIP_SEQ[i][1]} is before ${TRIP_SEQ[i - 1][1]}`,
              detail: `${fmt(b)} vs ${fmt(a)}.`, target: { kind: "trip", nomId: n.id, tripId: t.id, field: TRIP_SEQ[i][1] } });
            break;
          }
        }
      }
    }
  }
  if (M.inDept("MPD")) mpdAlerts(add, now);
  const rank = { crit: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

/** Mine Production: open loads, unlocked shifts, line-ups, pile sampling and assays (SOP-001, -005, -006, -011) */
function mpdAlerts(add, now) {
  const sk = P.shiftNow();
  if (M.canEdit("P2")) {                                   // ticket numbers skipped between encoded tickets (F-009)
    const prev = sk.code === "day" ? { date: new Date(Date.parse(`${sk.date}T00:00:00Z`) - DAY).toISOString().slice(0, 10), code: "night" } : { date: sk.date, code: "day" };
    for (const s2 of [prev, sk]) {
      const g = P.reconcile(s2.date, s2.code).gaps;
      if (g.length) add({ id: `mpd-gap-${s2.date}-${s2.code}-${g.join(".")}`, level: "warn", kind: "missing", title: `${g.length} ticket number(s) not encoded – ${P.shiftName(s2.date, s2.code)}`,
        detail: `#${g.slice(0, 8).join(", #")}${g.length > 8 ? "…" : ""}: encode them, or record them as void.`, target: { kind: "route", route: "tickets" } });
    }
  }
  if (M.canEdit("P4")) {
    const prev = sk.code === "day" ? { date: new Date(Date.parse(`${sk.date}T00:00:00Z`) - DAY).toISOString().slice(0, 10), code: "night" } : { date: sk.date, code: "day" };
    if (P.shiftTickets(prev.date, prev.code).length && !P.isLocked(prev.date, prev.code) && P.hoursAfterShift(prev.date, prev.code) > 3)
      add({ id: `mpd-lock-${prev.date}-${prev.code}`, level: "warn", kind: "missing", title: `Shift ${P.shiftName(prev.date, prev.code)} not locked`,
        detail: "SOP-011: lock MPTS within 3 h after the shift.", target: { kind: "route", route: "production" } });
  }
  if (M.canEdit("P1") && !P.lineupFor(sk.date, sk.code).length && now > ms(shiftWindow(sk.date, sk.code)[0]))
    add({ id: `mpd-lu-${sk.date}-${sk.code}`, level: "warn", kind: "missing", title: `No line-up for ${P.shiftName(sk.date, sk.code)}`,
      detail: "SOP-001 §6.3: line-up by D-1 17:00 on F-001.", target: { kind: "route", route: "lineup" } });
  if (M.canEdit("P3")) {
    for (const p of P.piles()) {
      if (p.pile_state === "FOR SAMPLING" && !p.sample_no && p.closed_on && now - ms(`${p.closed_on}T19:00:00`) > 24 * H)
        add({ id: `mpd-smp-${p.id}`, level: "warn", kind: "missing", title: `${P.pileLabel(p)}: not sampled 24 h after closure`, detail: "SOP-006 §6.5.1", target: { kind: "route", route: "stockyard" } });
      if (p.pile_state === "FOR SAMPLING" && p.sampled_on && now - ms(`${p.sampled_on}T19:00:00`) > 48 * H)
        add({ id: `mpd-asy-${p.id}`, level: "warn", kind: "missing", title: `${P.pileLabel(p)}: assay overdue (48 h)`, detail: "SOP-006 §6.5.2 · LAB", target: { kind: "route", route: "stockyard" } });
    }
  }
}

/** number shown on the bell: urgent and warning alerts */
export const badgeCount = (list) => list.filter((a) => a.level !== "info").length;
