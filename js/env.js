// CPC-DIN — Environment (ENV): rainfall monitoring. One rain gauge per tenement, read and recorded by the Environment team each day
// (V1). Rain is shown against ore and waste moved (V2 report) and feeds the MPD / MPE dashboards and the heavy-rain alert.
import * as S from "./store.js";
import * as M from "./model.js";
import * as P from "./mpd.js";
import { h, toast, card, chip, select, bars } from "./ui.js";
import { n0, n2, local, monthName } from "./util.js";
import { KV, Col, Table, Sig, psum } from "./reports.js";
import { openReport } from "./views2.js";

export const HEAVY_MM = 50, EXTREME_MM = 100, RAIN_DAY_MM = 1;      // mm in a day: heavy, extreme; a "rain day" is ≥ 1 mm
const DAY = 864e5;
const pad = (n) => String(n).padStart(2, "0");
export const today = () => { const l = local(Date.now()); return `${l.y}-${pad(l.m + 1)}-${pad(l.d)}`; };
export const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const monthOf = (d) => d.slice(0, 7);
export const monthEnd = (m) => { const [y, mo] = m.split("-").map(Number); return `${m}-${pad(new Date(Date.UTC(y, mo, 0)).getUTCDate())}`; };
export const dates = (d1, d2) => { const out = []; for (let d = d1; d <= d2; d = addDays(d, 1)) out.push(d); return out; };

export const gauges = () => S.live("rain_gauge").filter((g) => g.active !== false).sort((a, b) => (a.name || "").localeCompare(b.name || ""));
export const gaugeLabel = (g) => (g ? `${g.name}${g.area_id ? ` · ${S.get("mine_area", g.area_id)?.name || ""}` : ""}` : "");
const logs = () => S.indexBy("rain_log", "gd", (r) => `${r.gauge_id}|${r.log_date}`);
export const logOf = (gid, d) => logs().get(`${gid}|${d}`)?.[0] || null;
export const mm = (gid, d) => logOf(gid, d)?.rain_mm ?? null;
/** total, rain days and recorded days of one gauge between two dates */
export function span(gid, d1, d2) {
  const xs = dates(d1, d2).map((d) => mm(gid, d)).filter((v) => v != null);
  return { total: psum(xs), days: xs.length, rainy: xs.filter((v) => v >= RAIN_DAY_MM).length, max: xs.length ? Math.max(...xs) : null };
}
/** site rainfall for a period: the average of the gauges that recorded (each tenement has its own) */
export function siteMm(d1, d2) {
  const gs = gauges().map((g) => span(g.id, d1, d2)).filter((s) => s.days);
  return gs.length ? psum(gs.map((s) => s.total)) / gs.length : null;
}
export const level = (v) => (v == null ? "" : v >= EXTREME_MM ? "crit" : v >= HEAVY_MM ? "warn" : "");
export function notRecorded(d = today()) { return gauges().filter((g) => mm(g.id, d) == null); }

const notIn = (root) => root.append(card(null, h("div", { class: "muted" }, "You are not assigned to Environment. Ask an Admin.")));
const kv = (k, v) => h("div", {}, h("span", {}, k), h("b", {}, v));
const empty = (t) => h("div", { class: "empty" }, t);

// ------------------------------------------------------------------ dashboard
export function envHome(root, app) {
  if (!M.inDept("ENV")) return notIn(root);
  const d = today(), m = monthOf(d), gs = gauges();
  if (!gs.length) root.append(card("Rain gauges", empty("No rain gauge yet. Master data → Rain gauges: add one gauge per tenement."), h("button", { class: "btn small", onclick: () => app.go("master") }, "Master data ›")));
  else {
    root.append(card(`Rainfall today · ${d}`, h("table", { class: "access cyc" }, h("tr", {}, ...["Gauge", "Today", "MTD mm", "Rain days", "Max / day"].map((t) => h("th", {}, t))),
      gs.map((g) => { const v = mm(g.id, d), s = span(g.id, `${m}-01`, d);
        return h("tr", {}, h("td", {}, gaugeLabel(g)), h("td", {}, v == null ? h("span", { class: "bad" }, "not recorded") : h("b", { class: level(v) === "crit" ? "bad" : level(v) ? "warn" : "" }, `${n2(v)} mm`)),
          h("td", {}, n2(s.total)), h("td", {}, String(s.rainy)), h("td", {}, s.max == null ? "–" : `${n2(s.max)} mm`)); })),
      M.canEdit("V1") ? h("button", { class: "btn small", style: "margin-top:8px", onclick: () => app.go("rainfall") }, "Record rainfall ›") : null));
    const last = dates(addDays(d, -29), d).map((x) => ({ label: x.slice(8), value: siteMm(x, x) || 0 }));
    root.append(card("Last 30 days (mm, average of gauges)", bars(last, " mm", { height: 120, empty: "No readings yet" })));
  }
  root.append(h("div", { class: "dash" }, ...root.childNodes));
}

// ------------------------------------------------------------------ V1 record
const rec = { date: null };
export function rainfall(root, app) {
  if (!M.inDept("ENV") && !M.canSee("V1")) return notIn(root);
  const ed = M.canEdit("V1");
  rec.date = rec.date || today();
  const dp = h("input", { type: "date", value: rec.date, max: today() }); dp.onchange = () => { rec.date = dp.value || today(); app.refresh(); };
  root.append(h("div", { class: "inrow shiftbar span-all" }, dp));
  const gs = gauges();
  if (!gs.length) return root.append(card(null, empty("Enrol the rain gauges first: Master data → Rain gauges (one per tenement).")));
  const inputs = gs.map((g) => { const r = logOf(g.id, rec.date);
    return { g, r, v: h("input", { type: "number", step: "0.1", min: "0", inputmode: "decimal", value: r?.rain_mm ?? "", disabled: !ed, style: "max-width:110px", placeholder: "mm" }),
      note: h("input", { type: "text", value: r?.remarks || "", disabled: !ed, placeholder: "remarks (optional)" }) }; });
  root.append(card(`Rain gauge readings · ${rec.date}`, h("p", { class: "muted" }, "24-hour rainfall in mm read from the gauge. Enter 0 for a dry day so the day shows as recorded."),
    h("table", { class: "access cyc" }, h("tr", {}, h("th", {}, "Gauge"), h("th", {}, "Rain (mm)"), h("th", {}, "Remarks")),
      inputs.map((x) => h("tr", {}, h("td", {}, gaugeLabel(x.g)), h("td", {}, x.v), h("td", {}, x.note)))),
    ed ? h("button", { class: "btn primary", style: "margin-top:10px", onclick: async () => {
      const errs = [], todo = [];
      for (const x of inputs) {
        if (x.v.value === "") continue;
        const v = Number(x.v.value);
        if (Number.isNaN(v) || v < 0 || v > 1000) { errs.push(`${x.g.name}: not a valid reading`); continue; }
        if (!x.r || x.r.rain_mm !== v || (x.r.remarks || "") !== x.note.value) todo.push({ x, v });
      }
      if (errs.length) return toast(errs.join(" · "), "bad");
      for (const { x, v } of todo) {
        if (x.r) await M.save("rain_log", { rain_mm: v, remarks: x.note.value || null }, x.r);
        else await M.save("rain_log", { gauge_id: x.g.id, log_date: rec.date, rain_mm: v, remarks: x.note.value || null, read_at: new Date().toISOString().slice(0, 19) });
      }
      toast(`${todo.length} reading(s) saved`, "good"); app.refresh(true);
    } }, "Save readings") : null));
  const days = dates(addDays(rec.date, -13), rec.date).reverse();
  root.append(card("Last 14 days", h("table", { class: "access cyc" }, h("tr", {}, h("th", {}, "Date"), ...gs.map((g) => h("th", {}, g.name))),
    days.map((d) => h("tr", {}, h("td", {}, d.slice(5)), ...gs.map((g) => { const v = mm(g.id, d); return h("td", {}, v == null ? "–" : h("span", { class: level(v) ? "bad" : "" }, n2(v))); }))))));
}

// ------------------------------------------------------------------ V2 report
const rep = { month: null };
export function envReports(root, app) {
  if (!M.inDept("ENV") && !M.canSee("V2")) return notIn(root);
  rep.month = rep.month || monthOf(today());
  const mp = h("input", { type: "month", value: rep.month }); mp.onchange = () => { rep.month = mp.value || monthOf(today()); app.refresh(); };
  root.append(h("div", { class: "inrow shiftbar span-all" }, mp));
  const r = monthlyReport(rep.month);
  root.append(card(`Rainfall report · ${rep.month}`, h("div", { class: "kv kpis" }, ...r.kv.map(([k, v]) => kv(k, v))),
    h("button", { class: "btn", style: "margin-top:10px", onclick: () => openReport(r.report) }, "Monthly rainfall report (PDF / Excel)")));
}
export function monthlyReport(month) {
  const d1 = `${month}-01`, d2 = monthEnd(month), gs = gauges(), ds = dates(d1, d2);
  const pit = (d) => P.pitOutput(P.ticketsBetween(d, d));
  const rows = ds.map((d) => { const o = pit(d); return [d, ...gs.map((g) => mm(g.id, d)), o.oreWmt || 0, o.wasteWmt || 0]; });
  const tot = gs.map((g) => span(g.id, d1, d2));
  const rainy = ds.filter((d) => gs.some((g) => (mm(g.id, d) ?? 0) >= RAIN_DAY_MM));
  const wet = psum(rainy.map((d) => pit(d).oreWmt)), dry = psum(ds.filter((d) => !rainy.includes(d)).map((d) => pit(d).oreWmt));
  const kvs = [["Total rainfall (avg of gauges)", `${n2(siteMm(d1, d2) || 0)} mm`], ["Rain days (≥ 1 mm)", String(rainy.length)], ["Heaviest day", `${n2(Math.max(0, ...tot.map((t) => t.max || 0)))} mm`],
    ["Ore on rain days", `${n0(wet)} WMT`], ["Ore on dry days", `${n0(dry)} WMT`]];
  const report = { title: "Monthly Rainfall Report", subtitle: `${monthName(Number(month.slice(5)) - 1)} ${month.slice(0, 4)} · one gauge per tenement`, landscape: false, dept: "Environment Department",
    blocks: [KV(null, kvs.map(([k, v]) => [k, v, ""])),
      Table("Daily rainfall and production", [Col("Date", 11), ...gs.map((g) => Col(`${g.name} (mm)`, 12, "n1", "right")), Col("Ore WMT", 12, "n0", "right"), Col("Waste WMT", 12, "n0", "right")], rows,
        ["Total", ...tot.map((t) => t.total), psum(rows.map((x) => x[x.length - 2])), psum(rows.map((x) => x[x.length - 1]))]),
      ],
    signatories: [Sig("Prepared by", S.all("app_user").find((u) => u.active && u.role === "env_recorder")?.full_name || "", "Environment staff"),
      Sig("Noted by", S.all("app_user").find((u) => u.active && u.role === "env_supt")?.full_name || "", "Environment Officer")], status: "draft", stem: `ENV_Rainfall_${month}` };
  return { kv: kvs, report };
}

export function envSummaryCard(y, app) {
  const d = today(), m = monthOf(d), gs = gauges();
  const c = card("Environment (ENV)", h("div", { class: "kv kpis" }, kv("Rain gauges", String(gs.length)), kv("Rainfall MTD", gs.length ? `${n2(siteMm(`${m}-01`, d) || 0)} mm` : "–"),
    kv("Gauges not read today", h("span", { class: notRecorded(d).length ? "bad" : "good" }, String(notRecorded(d).length)))),
    h("button", { class: "btn small", style: "margin-top:10px", onclick: () => app.go("env") }, "Open ENV dashboard ›"));
  c.classList.add("smdsum", "span-all");
  return c;
}
