// CPC-DIN — editable list (table) view for master data: one row per record, one column per detail, edited in place.
// Each cell saves on its own as soon as it is changed, through the same M.save the form sheet uses, so the access rules,
// the audit trail and the outbox behave exactly as they do on the form. A cell that fails a check is put back as it was.
import * as M from "./model.js";
import { h, toast, select } from "./ui.js";
import { toInput, fromInput } from "./util.js";

const optsOf = (f) => (typeof f.opts === "function" ? f.opts() : f.opts) || [];
const labelOf = (f, v) => (optsOf(f).find((o) => String(o[0]) === String(v)) || [, v ?? ""])[1];
/** the width of a column, by what it holds */
const W = { bool: 64, date: 136, int: 92, float: 104, choice: 170, textarea: 220 };
const widthOf = (f) => `${f.w || W[f.type] || 150}px`;

/** read a cell's editor the way buildForm reads a form field, so a value saved here matches one saved on the form */
function readCell(f, el) {
  if (f.type === "bool") return el.checked;
  if (f.type === "int") return el.value === "" ? null : Math.round(Number(el.value));
  if (f.type === "float") return el.value === "" ? null : Number(el.value);
  if (f.type === "dt") return fromInput(el.value);
  const s = String(el.value ?? "").trim();
  return s === "" ? null : s;
}
function writeCell(f, el, v) {
  if (f.type === "bool") el.checked = v == null ? true : !!v;
  else if (f.type === "dt") el.value = v ? toInput(v) : "";
  else el.value = v ?? "";
}
function editorFor(f, v) {
  if (f.type === "bool") { const el = h("input", { type: "checkbox", style: "width:auto;min-height:0" }); el.checked = v == null ? true : !!v; return el; }
  if (f.type === "choice") return select([...(f.req ? [] : [["", "—"]]), ...optsOf(f)], v ?? "");
  if (f.type === "dt") return h("input", { type: "datetime-local", value: v ? toInput(v) : "" });
  if (f.type === "date") return h("input", { type: "date", value: v || "" });
  if (f.type === "int" || f.type === "float") return h("input", { type: "number", inputmode: f.type === "int" ? "numeric" : "decimal", step: f.type === "int" ? "1" : "any", value: v ?? "" });
  return h("input", { value: v ?? "" });                    // text and textarea: one line is enough in a grid
}
/** read-only cell text, for a record this user may not change */
const showCell = (f, v) => (f.type === "bool" ? (v === false ? "no" : "yes") : f.type === "choice" ? labelOf(f, v) : v == null || v === "" ? "–" : String(v));

/** everything in the row as plain text, for the filter box */
const rowText = (spec, r) => [spec.title(r), spec.sub ? spec.sub(r) : "", ...spec.fields.map((f) => (f.type === "choice" ? labelOf(f, r[f.k]) : r[f.k]))].join(" ").toLowerCase();

/**
 * Editable table of master-data records.
 * @param app     the app shell (refresh)
 * @param table   table name, e.g. "equipment_unit"
 * @param spec    its MASTER entry (fields, title, sub, validate)
 * @param rows    the records to show, already sorted
 * @param ed      true when this user may edit the table at all (each row is still checked with M.canChange)
 * @param open    called with a record to open it on the full form (sections, hints, delete)
 */
export function editGrid(app, table, spec, rows, ed, open) {
  const cols = spec.fields;
  const head = h("tr", {}, h("th", { class: "rowhead" }, spec.label), ...cols.map((f) => h("th", { style: `min-width:${widthOf(f)}` }, f.label.replace(/\s*\(.*\)\s*$/, ""))), h("th", { class: "act" }, ""));
  const body = h("tbody", {});
  const tbl = h("table", { class: "grid" }, h("thead", {}, head), body);

  for (const r of rows) {
    const mine = ed && M.canChange(r);
    const tr = h("tr", {}, h("td", { class: "rowhead" }, h("span", { class: "t" }, spec.title(r)), r.active === false ? h("span", { class: "chip f0" }, "inactive") : null));
    for (const f of cols) {
      const td = h("td", {});
      if (!mine) { td.append(h("span", { class: "ro" }, showCell(f, r[f.k]))); tr.append(td); continue; }
      const el = editorFor(f, r[f.k]);
      let before = r[f.k] ?? null;
      const revert = () => { writeCell(f, el, before); td.classList.add("bad"); setTimeout(() => td.classList.remove("bad"), 1200); };
      const save = async () => {
        const v = readCell(f, el);
        if ((v ?? null) === (before ?? null)) return;                                  // nothing changed
        if (f.req && (v == null || v === "")) { toast(`${f.label} is required`, "bad"); return revert(); }
        if ((f.type === "int" || f.type === "float") && v != null && Number.isNaN(v)) { toast(`${f.label}: not a number`, "bad"); return revert(); }
        const errs = spec.validate ? spec.validate({ ...r, [f.k]: v }, r) : [];
        if (errs.length) { toast(errs.join(" "), "bad"); return revert(); }
        try {
          await M.save(table, { [f.k]: v }, r);
          r[f.k] = v; before = v;
          td.dataset.saved = "1";                                 // stays: shows at a glance what was changed in this sitting
          td.classList.add("flash"); setTimeout(() => td.classList.remove("flash"), 900);
          if (f.k === "active" || f.k === spec.fields[0].k) app.refresh(true);          // the row's own heading changed
        } catch (e) { toast(e?.message || String(e), "bad"); revert(); }
      };
      if (["bool", "choice", "date", "dt"].includes(f.type)) el.onchange = save; else el.onblur = save;
      el.onkeydown = (ev) => { if (ev.key === "Enter") el.blur(); if (ev.key === "Escape") { writeCell(f, el, before); el.blur(); } };
      td.append(el);
      tr.append(td);
    }
    tr.append(h("td", { class: "act" }, h("button", { class: "btn small", title: "Open the full form", onclick: () => open(r) }, "Open")));
    body.append(tr);
  }
  if (!rows.length) body.append(h("tr", {}, h("td", { class: "empty", colspan: cols.length + 2 }, "Nothing to show.")));
  return h("div", { class: "grid-wrap" }, tbl);
}

/** the toolbar above the list: Cards / Table, and a filter box. `state` keeps the choice while the app is open. */
export function listBar(state, app, { count, shown }) {
  const q = h("input", { type: "search", value: state.q || "", placeholder: "Filter…", style: "max-width:260px" });
  let t = null;
  q.oninput = () => { clearTimeout(t); t = setTimeout(() => { state.q = q.value; app.refresh(); }, 250); };
  const seg = h("div", { class: "seg" }, [["cards", "Cards"], ["table", "Table"]].map(([k, l]) =>
    h("button", { class: (state.view || "cards") === k ? "on" : "", onclick: () => { state.view = k; try { localStorage.setItem("cpc_smd_master_view", k); } catch { /* ignore */ } app.refresh(); } }, l)));
  return h("div", { class: "inrow shiftbar listbar" }, seg, q, h("span", { class: "muted" }, shown === count ? `${count} record(s)` : `${shown} of ${count}`));
}
export const filterRows = (spec, rows, q) => { const s = (q || "").trim().toLowerCase(); return s ? rows.filter((r) => rowText(spec, r).includes(s)) : rows; };
