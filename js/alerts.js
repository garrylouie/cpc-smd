// CPC-DIN — alerts (roadmap A, B, C): laytime expiry & ETA changes, laytime forecast, missing entries, data checks.
// Worked out on the device from the synced records, so they also show offline. Each alert points to the exact screen
// and field that needs the entry (target), which the Alerts page opens.
import * as S from "./store.js";
import * as M from "./model.js";
import { ms, fmt, fmtDay, local, fromLocal, n0, shiftWindow } from "./util.js";
import * as P from "./mpd.js";
import * as E from "./emd.js";
import * as HR from "./hra.js";
import * as EN from "./env.js";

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
        detail: "Master data → Vessels", target: { kind: "route", route: "master" } });
      else if (!v.cranes_no) add({ id: `mn-${n.id}-cranes`, level: "info", kind: "missing", nomId: n.id, title: `${label}: number of cranes not entered`,
        detail: "Master data → Vessels · needed for the crane-breakdown factor", target: { kind: "route", route: "master" } });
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
  if (M.inDept("EMD")) emdAlerts(add, now);
  if (M.inDept("HRA")) hraAlerts(add, now);
  if (M.inDept("ENV") || M.inDept("MPD") || M.inDept("MPE")) envAlerts(add);
  if (M.inDept("SCM") || (M.inDept("EMD") && M.canSee("E4"))) fuelAlerts(add, now);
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

/** Equipment Maintenance: down units, P1 response, release pending, PM overdue, repeat failures, SMR (EMD-SOP-001, -002, -003) */
function emdAlerts(add, now) {
  const route = (r) => ({ kind: "route", route: r });
  for (const w of E.workOrders().filter(E.isOpen)) {
    const u = E.unitNo(w.unit_id), age = (now - ms(w.reported_at)) / H;
    if (w.kind === "breakdown" && w.priority === "P1" && !w.responded_at && age > 40 / 60)
      add({ id: `emd-p1-${w.id}`, level: "crit", kind: "missing", title: `${u}: no mechanic at the unit ${Math.round(age * 60)} min after the P1 call`, detail: `${w.wo_no} · SOP-002: rescue mechanic within 40 min`, target: route("workorders") });
    if (w.kind === "breakdown" && age > 24)
      add({ id: `emd-24-${w.id}`, level: "warn", kind: "check", title: `${u} down ${Math.round(age)} h – failure analysis due (F-009)`, detail: `${w.wo_no} · SOP-002 §6.5.2: within 7 days`, target: route("workorders") });
    if (w.wo_state === "for_release" && M.canApproveIn("E2"))
      add({ id: `emd-rel-${w.id}`, level: "info", kind: "missing", title: `${u}: repair done – release to service (F-011)`, detail: w.wo_no, target: route("workorders") });
    if (w.kind === "defect" && w.priority === "P2" && age > 72)
      add({ id: `emd-p2-${w.id}`, level: "warn", kind: "check", title: `${u}: P2 defect open over 72 h`, detail: `${w.wo_no} · ${w.symptom || ""}`, target: route("workorders") });
  }
  for (const u of E.units()) {
    const p = E.pmState(u);
    if (p.status === "overdue") add({ id: `emd-pm-${u.id}-${p.due}`, level: E.statusAt(u.id)?.state === "operating" ? "crit" : "warn", kind: "check",
      title: `${u.unit_no}: PM overdue (${Math.round(p.ratio * 100)}% of interval) – not dispatchable`, detail: `PM ${p.level} ${p.mu} was due ${p.mu === "d" ? "on" : "at"} ${E.at(p, p.due, true)} · SOP-001 §6.4.4`, target: route("pm") });
    const bd = E.breakdownsIn(u.id, now - 30 * DAY, now);
    const rep = {};
    for (const w of bd) if (w.cause_code) rep[w.cause_code] = (rep[w.cause_code] || 0) + 1;
    for (const [c, k] of Object.entries(rep)) if (k >= 3) add({ id: `emd-rep-${u.id}-${c}`, level: "warn", kind: "check", title: `${u.unit_no}: repeat failure – ${E.CAUSES.find((x) => x[0] === c)?.[1] || c} ×${k} in 30 days`,
      detail: "SOP-002 §6.5.2: failure analysis (F-009) within 7 days", target: route("workorders") });
    const chk = E.smrCheck(u.id);
    if (chk?.bad && M.canEdit("E1")) add({ id: `emd-smr-${u.id}-${E.smrNow(u.id)}`, level: "info", kind: "check", title: `${u.unit_no}: ${chk.msg}`, detail: "SOP-001 §6.3.2: > 10% difference is investigated", target: route("fleet") });
  }
  if (M.canEdit("E1")) {                                   // SMR for the shift just ended
    const sk = P.shiftNow();
    const prev = sk.code === "day" ? { date: new Date(Date.parse(`${sk.date}T00:00:00Z`) - DAY).toISOString().slice(0, 10), code: "night" } : { date: sk.date, code: "day" };
    const [a, b] = shiftWindow(prev.date, prev.code).map(ms);
    const worked = E.units().filter((u) => E.hours(u.id, a, b).ot > 0 && !E.readingFor(u.id, prev.date, prev.code));
    if (worked.length) add({ id: `emd-smrmiss-${prev.date}-${prev.code}`, level: "warn", kind: "missing", title: `${worked.length} unit(s) without end-of-shift SMR – ${P.shiftName(prev.date, prev.code)}`,
      detail: worked.slice(0, 8).map((u) => u.unit_no).join(", "), target: route("fleet") });
  }
}

/** Fuel: daily reconciliation > 0.5 %, issues without SMR, fuel rate off baseline (EMD-SOP-004, SCM-SOP-005) */
function fuelAlerts(add, now) {
  const route = M.inDept("SCM") ? "fuel" : "efuel";
  const y = E.addDays(E.today(), -1);
  for (const t of E.tanks()) {
    const r = E.recon(t.id, y);
    if (r.bad) add({ id: `fuel-var-${t.id}-${y}`, level: "warn", kind: "check", title: `${t.name}: fuel variance ${(r.pct * 100).toFixed(2)}% on ${y}`,
      detail: `Book ${n0(r.book)} L vs dip ${n0(r.close)} L – re-dip, check meters and issue records; report to EMD Supt and OM`, target: { kind: "route", route } });
    if (M.inDept("SCM") && !E.dipOf(t.id, E.today()) && local(now).H >= 8)
      add({ id: `fuel-dip-${t.id}-${E.today()}`, level: "warn", kind: "missing", title: `${t.name}: no morning dip today`, detail: "SCM-SOP-005 §6.4.1: dip before issues start", target: { kind: "route", route } });
  }
  const noSmr = E.moves(now - 2 * DAY, now).filter((m) => m.kind === "issue" && m.smr == null);
  if (noSmr.length) add({ id: `fuel-smr-${noSmr.length}-${noSmr[0].id}`, level: "info", kind: "missing", title: `${noSmr.length} fuel issue(s) without SMR`,
    detail: "SOP-004 §6.3.3: follow up with the EMD Dispatcher the same shift", target: { kind: "route", route } });
  if (M.inDept("EMD")) for (const f of E.fuelFlags(now)) add({ id: `fuel-rate-${f.u.id}`, level: "info", kind: "check",
    title: `${f.u.unit_no}: fuel rate ${f.r.lph.toFixed(1)} L/h, ${(f.d * 100).toFixed(0)}% vs baseline`, detail: `Baseline ${f.b.lph.toFixed(1)} L/h (${f.b.src}) · check for faults, recording errors or losses`, target: { kind: "route", route: "efuel" } });
}

/** HR and Admin: records missing, missed punch, AWOL streak, fatigue, OT not approved, roster due, cut-off due, agencies (HRA-SOP-003, -007, -010) */
function hraAlerts(add, now) {
  const route = (r) => ({ kind: "route", route: r });
  const d = HR.today(), y = HR.addDays(d, -1);
  const miss = HR.missing(y);
  if (miss.length) add({ id: `hra-miss-${y}-${miss.length}`, level: "warn", kind: "missing", title: `${miss.length} rostered person(s) without attendance on ${y}`,
    detail: miss.slice(0, 6).map((p) => p.full_name).join(", ") + (miss.length > 6 ? " …" : ""), target: route("timekeeping") });
  const ppl = HR.people();
  for (const p of ppl) {
    const k = HR.awolStreak(p, y);
    if (k >= 5) add({ id: `hra-awol-${p.id}-${k}`, level: "crit", kind: "check", title: `${p.full_name}: AWOL ${k} working days in a row`,
      detail: "SOP-003 §6.6.1: Notice to Explain to the last known address (SOP-004)", target: route("timekeeping") });
    for (const dd of [y, d]) {
      const a = HR.attFor(p.id, dd);
      if (!a) continue;
      const f = HR.fatigue(p, dd);
      if (f) add({ id: `hra-fat-${p.id}-${dd}`, level: "warn", kind: "check", title: `${p.full_name} ${dd}: fatigue – ${f}`, detail: "SOP-003 §6.8: ≤ 12 h a shift, ≥ 10 h rest", target: route("timekeeping") });
      if (a.unapproved_ot > 0) add({ id: `hra-ot-${p.id}-${dd}`, level: "info", kind: "check", title: `${p.full_name} ${dd}: ${a.unapproved_ot} h beyond 8 without OT authorisation`,
        detail: "SOP-003 §6.4.1: unapproved hours are not paid as OT – file F-013 or correct the time", target: route("otleave") });
      if (a.att_status === "present" && a.time_in && !a.time_out && now - ms(a.time_in) > 14 * 3600e3)
        add({ id: `hra-out-${p.id}-${dd}`, level: "warn", kind: "missing", title: `${p.full_name} ${dd}: missed time-out`, detail: "File a Timekeeping Correction (F-016) within 2 working days", target: route("timekeeping") });
    }
  }
  const l = local(now);
  if (l.d >= 25 && M.canEdit("H1")) {
    const next = HR.monthOf(HR.addDays(`${d.slice(0, 7)}-01`, 40));
    const none = ppl.filter((p) => !HR.HEADCOUNT_TYPES.includes(HR.employer(p)?.contractor_type) && !HR.rosterRow(p.id, next));
    if (none.length) add({ id: `hra-roster-${next}`, level: "warn", kind: "missing", title: `Roster for ${next}: ${none.length} person(s) without a roster`,
      detail: "SOP-003 §6.2.1: monthly roster by the 25th of the previous month (F-015)", target: route("rosters") });
  }
  const prev = HR.periodOf(HR.addDays(HR.periodOf(d)[0], -1));
  if (!HR.cutoffRow(prev[0])?.approved_at && M.canSee("H4")) {
    const due = HR.dueOf(prev[1]);
    add({ id: `hra-cut-${prev[0]}`, level: d > due ? "crit" : "info", kind: "missing", title: `Time summary ${prev[0]} – ${prev[1]} not yet approved`,
      detail: `Due to FIN / PGR by ${due} (2 working days after cut-off)`, target: route("cutoff") });
  }
  const lastM = HR.monthOf(HR.addDays(`${d.slice(0, 7)}-01`, -1));
  for (const c of HR.contractors()) {
    for (const f of HR.agencyFlags(c, now)) add({ id: `hra-ag-${c.id}-${f.text}`, level: f.level, kind: "check", title: `${c.name}: ${f.text}`, detail: "Master data → Contractors & agencies", target: route("agencies") });
    if (["security", "manpower"].includes(c.contractor_type) && !HR.compOk(HR.compliance(c.id, lastM)) && l.d >= 10)
      add({ id: `hra-comp-${c.id}-${lastM}`, level: "warn", kind: "missing", title: `${c.name}: ${lastM} statutory remittance not verified`, detail: "HRA-SOP-007 §6.2.3 (F-032)", target: route("agencies") });
  }
  const sh = l.H >= 7 && l.H < 19 ? { d, s: "day" } : { d: l.H < 7 ? y : d, s: "night" };
  for (const x of HR.guardCoverage(sh.d, sh.s)) if (x.required && x.present < x.required && (l.H % 12) >= 1)
    add({ id: `hra-guard-${x.c.id}-${sh.d}-${sh.s}`, level: "warn", kind: "check", title: `${x.c.name}: ${x.present} of ${x.required} guards on the ${sh.s} shift`, detail: "SOP-010 §6.8", target: route("agencies") });
}

/** number shown on the bell: urgent and warning alerts */
export const badgeCount = (list) => list.filter((a) => a.level !== "info").length;

/** rainfall: heavy rain on a gauge (all who work the pits and the plan), and gauges not read by the evening (Environment) */
function envAlerts(add) {
  const route = (r) => ({ kind: "route", route: r });
  const d = EN.today(), y = EN.addDays(d, -1);
  for (const g of EN.gauges()) for (const dd of [d, y]) {
    const v = EN.mm(g.id, dd);
    if (v != null && v >= EN.HEAVY_MM) add({ id: `env-rain-${g.id}-${dd}`, level: v >= EN.EXTREME_MM ? "crit" : "warn", kind: "check",
      title: `${g.name}: ${Math.round(v)} mm of rain on ${dd}`, detail: "Check haul roads, sediment ponds and the TARP level for the pits (MPD / ENV)", target: route(M.inDept("ENV") ? "rainfall" : "mpd") });
  }
  if (M.inDept("ENV") && local(Date.now()).H >= 17) {
    const miss = EN.notRecorded(d);
    if (miss.length) add({ id: `env-miss-${d}-${miss.length}`, level: "warn", kind: "missing", title: `${miss.length} rain gauge(s) not read today`, detail: miss.map((g) => g.name).join(", "), target: route("rainfall") });
  }
  const yy = EN.notRecorded(y);
  if (M.inDept("ENV") && yy.length && !EN.notRecorded(EN.addDays(y, -1)).length) add({ id: `env-miss-${y}-${yy.length}`, level: "warn", kind: "missing", title: `${yy.length} rain gauge(s) not read yesterday (${y})`, detail: yy.map((g) => g.name).join(", "), target: route("rainfall") });
}
