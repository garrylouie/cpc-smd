// Small UI kit: element builder, bottom sheets, toasts, rings, bars and progress rows (SVG, no libraries).
import { esc } from "./util.js";

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "html") el.innerHTML = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(c));
  return el;
}

export function toast(msg, kind = "") {
  for (const old of document.querySelectorAll(".toast")) old.remove();
  const t = h("div", { class: `toast ${kind}` }, msg);
  document.body.append(t);
  setTimeout(() => t.classList.add("show"), 10);
  setTimeout(() => { t.classList.remove("show"); setTimeout(() => t.remove(), 300); }, 6000);   // long enough to read on a bright screen
}

/** bottom sheet; buttons: [{label, kind, value}] -> resolves with value (or null when closed) */
export const isWide = () => window.matchMedia("(min-width: 1024px)").matches;
const SIZES = "cpc_smd_sheet_sizes";
const sheetKey = (title) => String(title).replace(/\b[A-Z]{2}\d+\b/g, "SH#").replace(/\d+/g, "#").slice(0, 60);
const loadSizes = () => { try { return JSON.parse(localStorage.getItem(SIZES) || "{}"); } catch { return {}; } };

/** an alert opened this sheet: point at the field that needs the entry (matched by its label) */
let focusHint = null;
export const setFocusHint = (label) => { focusHint = label ? { label, until: Date.now() + 4000 } : null; };
function applyFocusHint(panel) {
  if (!focusHint || Date.now() > focusHint.until) return;
  const want = focusHint.label.toLowerCase();
  const lab = [...panel.querySelectorAll(".field > span, .step .nm")].find((x) => x.textContent.trim().toLowerCase().startsWith(want));
  if (!lab) return;
  focusHint = null;
  const box = lab.closest(".field") || lab.closest(".step");
  box.classList.add("need");
  const sec = box.closest("details");
  if (sec) sec.open = true;
  if (box.closest("[style*='display: none'], [style*='display:none']")) box.closest("[style*='display']").style.display = "";
  setTimeout(() => { box.scrollIntoView({ block: "center", behavior: "smooth" }); box.querySelector("input, select, textarea, button")?.focus({ preventScroll: true }); }, 280);
}

export function sheet(title, body, buttons = [{ label: "Close", value: null }], { width = null } = {}) {
  return new Promise((resolve) => {
    const key = sheetKey(title);
    let start = null;
    const close = (v) => {
      if (isWide() && start && (Math.abs(panel.offsetWidth - start[0]) > 4 || Math.abs(panel.offsetHeight - start[1]) > 4)) {
        const all = loadSizes(); all[key] = [panel.offsetWidth, panel.offsetHeight];        // the person resized it: keep that size
        try { localStorage.setItem(SIZES, JSON.stringify(all)); } catch { /* storage full */ }
      }
      document.removeEventListener("keydown", onKey);
      wrap.classList.add("closing"); wrap.classList.remove("open"); setTimeout(() => wrap.remove(), 250); resolve(v);
    };
    const onKey = (e) => {
      const all = document.querySelectorAll(".sheet-wrap:not(.closing)"); if (all[all.length - 1] !== wrap) return;   // top sheet, even mid-opening
      if (e.key === "Escape") { e.preventDefault(); close(null); }
      if (e.key === "Enter" && !e.shiftKey && e.target.tagName === "INPUT" && wrap.contains(e.target)) {
        const p = actions.querySelector(".btn.primary");
        if (p) { e.preventDefault(); p.click(); }
      }
    };
    document.addEventListener("keydown", onKey);
    const actions = h("div", { class: "sheet-actions" }, buttons.map((b) =>
      h("button", { class: `btn ${b.kind || ""}`, onclick: async () => {
        if (b.check) { const ok = await b.check(); if (!ok) return; }
        close(b.value);
      } }, b.label)));
    const panel = h("div", { class: "sheet" }, h("div", { class: "grab" }),
      h("div", { class: "sheet-head" }, h("h3", {}, title), h("button", { class: "x", "aria-label": "Close", onclick: () => close(null) }, "✕")),
      h("div", { class: "sheet-body" }, body), actions);
    const wrap = h("div", { class: "sheet-wrap", onclick: (e) => { if (e.target === wrap) close(null); } }, panel);
    if (isWide()) {
      const saved = loadSizes()[key];
      if (saved) { panel.style.width = `${saved[0]}px`; panel.style.height = `${saved[1]}px`; }
      else if (width) panel.style.width = `${width}px`;
    }
    document.body.append(wrap);
    requestAnimationFrame(() => {
      wrap.classList.add("open");
      start = [panel.offsetWidth, panel.offsetHeight];
      if (isWide()) panel.querySelector(".sheet-body input:not([disabled]), .sheet-body select:not([disabled]), .sheet-body textarea:not([disabled])")?.focus();
      applyFocusHint(panel);
    });
  });
}

export async function confirm(title, text, ok = "OK", kind = "primary") {
  return sheet(title, h("p", {}, text), [{ label: "Cancel", value: false }, { label: ok, kind, value: true }]);
}

export async function ask(title, label, { required = true, value = "" } = {}) {
  const inp = h("textarea", { rows: 3, placeholder: label });
  inp.value = value;
  const v = await sheet(title, h("label", { class: "field" }, h("span", {}, label), inp), [{ label: "Cancel", value: null },
    { label: "OK", kind: "primary", value: "ok", check: () => (!required || inp.value.trim() ? true : (toast("Required", "bad"), false)) }]);
  return v ? inp.value.trim() : null;
}

/** labelled form control */
export function field(label, control, hint = null) {
  return h("label", { class: "field" }, h("span", {}, label), control, hint ? h("small", {}, hint) : null);
}
export function select(options, value) {           // options: [[value, label]]
  const s = h("select", {}, options.map(([v, l]) => h("option", { value: v ?? "" }, l)));
  if (value !== undefined) s.value = value ?? "";
  if (s.selectedIndex < 0 && s.options.length) s.selectedIndex = 0;
  return s;
}

const NS = "http://www.w3.org/2000/svg";
function svg(tag, attrs) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}
let gid = 0;

/** progress ring: frac 0..1, big value, caption, colours (css var names) */
export function ring(frac, value, caption, c1 = "--accent", c2 = "--accent2", size = 132) {
  const r = 52, C = 2 * Math.PI * r, f = Math.max(0, Math.min(frac || 0, 1));
  const id = `g${gid++}`;
  const s = svg("svg", { viewBox: "0 0 128 128", width: size, height: size, class: "ring" });
  const defs = svg("defs", {});
  const lg = svg("linearGradient", { id, x1: "0", y1: "0", x2: "1", y2: "1" });
  lg.append(svg("stop", { offset: "0", "stop-color": `var(${c1})` }), svg("stop", { offset: "1", "stop-color": `var(${c2})` }));
  defs.append(lg);
  s.append(defs, svg("circle", { cx: 64, cy: 64, r, fill: "none", stroke: "var(--track)", "stroke-width": 11 }));
  if (f > 0) {
    s.append(svg("circle", { cx: 64, cy: 64, r, fill: "none", stroke: `url(#${id})`, "stroke-width": 11, "stroke-linecap": "round",
      "stroke-dasharray": `${C * f} ${C}`, transform: "rotate(-90 64 64)", class: "glow" }));
  }
  const t1 = svg("text", { x: 64, y: 62, "text-anchor": "middle", class: "ring-val" }); t1.textContent = value;
  const t2 = svg("text", { x: 64, y: 82, "text-anchor": "middle", class: "ring-cap" }); t2.textContent = caption;
  s.append(t1, t2);
  return s;
}

/** vertical bars [{label, value}] with the best one labelled */
/** column chart in plain HTML (text never stretches): fixed plot height, 3 gridlines, value on each bar, highest bar marked */
const compact = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M` : v >= 1e4 ? `${Math.round(v / 1e3)}k` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}k`
  : String(Math.round(v)));
function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v)), f = v / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}
export function bars(items, unit = "", { height = 150, empty = "No draft survey reports yet" } = {}) {
  if (!items.length) return h("div", { class: "empty" }, empty);
  const mx = niceMax(Math.max(...items.map((i) => i.value)));
  const best = items.reduce((b, it, i) => (it.value > items[b].value ? i : b), 0);
  const ticks = [1, 0.5, 0].map((f) => h("div", { class: "cc-tick", style: `bottom:${f * 100}%` }, h("span", {}, compact(mx * f))));
  const cols = items.map((it, i) => h("div", { class: `cc-col ${i === best && it.value ? "best" : ""}`.trim(),
    title: `${it.label}: ${Math.round(it.value).toLocaleString("en-US")}${unit}` },
    it.value ? h("span", { class: "cc-val" }, compact(it.value)) : null,
    h("div", { class: "cc-bar", style: `height:${(100 * it.value) / mx}%` })));
  return h("div", { class: "cchart", style: `--plot:${height}px` },
    h("div", { class: "cc-plot" }, ticks, h("div", { class: "cc-cols" }, cols)),
    h("div", { class: "cc-x" }, items.map((it, i) => h("span", { class: i === best && it.value ? "best" : "" }, it.label))));
}

/** label – bar – value rows: [{label, frac, value, color}] */
export function rows(items, empty = "Nothing to show yet") {
  if (!items.length) return h("div", { class: "empty" }, empty);
  return h("div", { class: "prow-list" }, items.map((r) => h("div", { class: "prow" },
    h("span", { class: "plabel" }, r.label),
    h("span", { class: "ptrack" }, h("i", { style: `width:${Math.max(4, Math.min(1, r.frac || 0) * 100)}%;background:var(--${r.color || "accent"})` })),
    h("b", {}, r.value))));
}

export function card(title, ...kids) {
  return h("section", { class: "card" }, title ? h("h2", {}, title) : null, ...kids);
}

export function chip(text, kind = "") { return h("span", { class: `chip ${kind}` }, text); }
export const statusChip = (st) => chip(({ draft: "Draft", submitted: "Submitted", approved: "Approved", locked: "Locked" })[st] || st, `st-${st}`);
export const raw = (html) => h("div", { html });
export { esc };
