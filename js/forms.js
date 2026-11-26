// Generic form in a bottom sheet (the phone's version of the desktop FormDialog / CrudPage).
// field: {k, label, type: text|textarea|int|float|bool|choice|date|dt, req, opts:[[v,l]], dflt, hint, section, ph}
import { h, sheet, toast, field, select } from "./ui.js";
import { fromInput, toInput } from "./util.js";

const nowBtn = (inp) => h("button", { class: "btn small now", type: "button", onclick: () => { inp.value = toInput(Date.now()); } }, "Now");

export function buildForm(fields, values = {}, readOnly = false) {
  const inputs = {};
  const body = h("div", {});
  let section = null;
  for (const f of fields) {
    if (f.section && f.section !== section) { body.append(h("div", { class: "daygroup" }, f.section)); section = f.section; }
    const v = values[f.k] !== undefined && values[f.k] !== null ? values[f.k] : (typeof f.dflt === "function" ? f.dflt() : f.dflt);
    let el, ctl;
    if (f.type === "bool") {
      el = h("input", { type: "checkbox", style: "width:auto;min-height:0" });
      el.checked = v == null ? true : !!v;
      ctl = h("label", { class: "field check" }, el, h("span", {}, f.label));
      body.append(ctl);
      inputs[f.k] = el;
      continue;
    }
    if (f.type === "choice") el = select([...(f.req ? [] : [["", "—"]]), ...(typeof f.opts === "function" ? f.opts() : f.opts)], v ?? "");
    else if (f.type === "textarea") { el = h("textarea", { rows: 2, placeholder: f.ph || "" }); el.value = v ?? ""; }
    else if (f.type === "dt") el = h("input", { type: "datetime-local", value: v ? toInput(v) : "" });
    else if (f.type === "date") el = h("input", { type: "date", value: v || "" });
    else if (f.type === "int" || f.type === "float") el = h("input", { type: "number", inputmode: f.type === "int" ? "numeric" : "decimal",
      step: f.type === "int" ? "1" : "any", value: v ?? "", placeholder: f.ph || "" });
    else el = h("input", { value: v ?? "", placeholder: f.ph || "" });
    inputs[f.k] = el;
    const control = f.type === "dt" ? h("div", { class: "inrow" }, el, nowBtn(el)) : el;
    body.append(field(f.label + (f.req ? " *" : ""), control, f.hint || null));
  }
  if (readOnly) for (const el of body.querySelectorAll("input,select,textarea,button")) el.disabled = true;
  const read = () => {
    const out = {};
    for (const f of fields) {
      const el = inputs[f.k];
      if (f.type === "bool") out[f.k] = el.checked;
      else if (f.type === "int") out[f.k] = el.value === "" ? null : Math.round(Number(el.value));
      else if (f.type === "float") out[f.k] = el.value === "" ? null : Number(el.value);
      else if (f.type === "dt") out[f.k] = fromInput(el.value);
      else { const s = String(el.value ?? "").trim(); out[f.k] = s === "" ? null : s; }
    }
    return out;
  };
  const check = (validate) => {
    const v = read();
    const missing = fields.filter((f) => f.req && (v[f.k] == null || v[f.k] === "")).map((f) => f.label);
    if (missing.length) { toast(`Required: ${missing.join(", ")}`, "bad"); return null; }
    const bad = fields.filter((f) => (f.type === "int" || f.type === "float") && v[f.k] != null && Number.isNaN(v[f.k]));
    if (bad.length) { toast(`Not a number: ${bad.map((f) => f.label).join(", ")}`, "bad"); return null; }
    const errs = validate ? validate(v) : [];
    if (errs.length) { toast(errs.join(" "), "bad"); return null; }
    return v;
  };
  return { body, inputs, read, check };
}

/** show a form; resolves {action, values} or null. buttons may add {label, kind, value} (e.g. delete). */
export async function formSheet(title, fields, values = {}, { validate = null, readOnly = false, extra = [], intro = null, onBuild = null,
  okLabel = "Save" } = {}) {
  const f = buildForm(fields, values, readOnly);
  if (onBuild) onBuild(f);
  let out = null;
  const body = h("div", {}, intro, f.body);
  const buttons = readOnly ? [...extra, { label: "Close", value: null }] : [...extra, { label: "Cancel", value: null },
    { label: okLabel, kind: "primary", value: "ok", check: () => { out = f.check(validate); return !!out; } }];
  const action = await sheet(title, body, buttons);
  if (!action) return null;
  return { action, values: action === "ok" ? out : f.read() };
}
