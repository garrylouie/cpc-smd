// Report writers on the phone: on-screen preview, A4 PDF (jsPDF) and Excel (ExcelJS) — the same layout as the
// desktop's PDF and Excel files (app/reports/pdf.py, xlsx.py). The two libraries load only when a file is made.
import { DT, watermark } from "./reports.js";
import { local, esc } from "./util.js";

export const COMPANY = "CENTURY PEAK CORPORATION";
export const SITE_LINE = "Dinagat Operations · Shipping & Marine Department";
/** header line names the department that issues the report (rep.dept, else from the report's file stem) */
const DEPT_LINE = { MPD: "Mine Production Department", EMD: "Equipment Maintenance Department", SCM: "Supply Chain Department", HRA: "HR and Admin Department" };
export const siteLine = (rep) => `Dinagat Operations · ${rep?.dept || DEPT_LINE[String(rep?.stem || "").split("_")[0]] || "Shipping & Marine Department"}`;
const NAVY = "1F3A6E";
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n) => String(n).padStart(2, "0");

// ---------------------------------------------------------------- formatting (desktop fmt_value)
function fixed(v, dp) {                          // Python format rounding (half-even on exact ties)
  const p = 10 ** dp, x = v * p, f = Math.floor(x);
  if (x - f === 0.5) return ((f % 2 === 0 ? f : f + 1) / p);
  return v;
}
const num = (v, dp) => fixed(v, dp).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
export function fmtValue(v, f) {
  if (v == null || v === "") return "";
  if (typeof v === "string") return v;
  if (v instanceof DT) {
    const l = local(v.t);
    if (f === "date") return `${pad(l.d)}-${MON[l.m]}-${l.y}`;
    if (f === "time") return `${pad(l.H)}${pad(l.M)}H`;
    return `${pad(l.d)}-${MON[l.m]}-${l.y} ${pad(l.H)}${pad(l.M)}H`;
  }
  if (f === "pct") return v <= 1.0001 ? `${num(v * 100, 1).replace(/,/g, "")}%` : `${num(v, 0)}%`;
  if (f === "n0" || f === "int") return num(v, 0);
  if (f === "n1") return num(v, 1);
  if (f === "n2" || f === "money") return num(v, 2);
  if (f === "n4") return num(v, 4);
  return num(v, 2);
}
const kvFmt = (b, i, v) => b.fmt[i] || (v instanceof DT ? "dt" : typeof v === "number" ? "n2" : "text");

// ---------------------------------------------------------------- preview (HTML)
export function toHtml(rep) {
  const o = [`<div class="paper ${rep.landscape ? "land" : ""}">`,
    `<div class="phead"><img src="icons/cpc_logo.png" alt=""><div><b>${COMPANY}</b><br><span>${esc(siteLine(rep))}</span></div></div>`,
    `<h1>${esc(rep.title.toUpperCase())}</h1>`];
  if (rep.subtitle) o.push(`<p class="sub">${esc(rep.subtitle)}</p>`);
  const wm = watermark(rep);
  if (wm) o.push(`<p class="wm">${wm}</p>`);
  for (const b of rep.blocks) {
    if (typeof b === "string") o.push(`<p>${esc(b).replace(/\n/g, "<br>")}</p>`);
    else if (b.kv) {
      if (b.title) o.push(`<p class="sec">${esc(b.title)}</p>`);
      if (b.rows.length) {
        o.push("<table class='kvt'>");
        b.rows.forEach(([label, value, unit], i) => {
          const bo = b.bold.includes(i) ? " class='b'" : "";
          const txt = typeof value === "string" && value.length > 14;
          o.push(`<tr${bo}><td>${esc(label)}</td><td>:</td><td class='${txt ? "" : "r"}'>${esc(fmtValue(value, kvFmt(b, i, value)))}</td><td>${esc(unit)}</td></tr>`);
        });
        o.push("</table>");
      }
    } else if (b.table) {
      if (b.title) o.push(`<p class="sec">${esc(b.title)}</p>`);
      o.push("<div class='tw'><table class='grid'><tr>" + b.cols.map((c) => `<th>${esc(c.t)}</th>`).join("") + "</tr>");
      for (const row of [...b.rows, ...(b.total ? [b.total] : [])]) {
        o.push(`<tr${row === b.total ? " class='total'" : ""}>` + b.cols.map((c, i) => {
          const v = row[i];
          const right = c.a === "right" || (!c.a && typeof v !== "string" && v != null);
          let t = esc(fmtValue(v, c.f));
          if (c.f === "dt") t = t.replace(" ", "<br>");
          return `<td class='${right ? "r" : c.a === "center" ? "c" : ""}'>${t}</td>`;
        }).join("") + "</tr>");
      }
      o.push("</table></div>");
      if (b.note) o.push(`<p class="note">${esc(b.note)}</p>`);
    }
  }
  if (rep.signatories.length) {
    o.push("<div class='sigs'>" + rep.signatories.map((s) => `<div>${esc(s.caption)}:<br><br><b>${esc(s.name || "_".repeat(26))}</b><br><span>${esc(s.position)}</span></div>`).join("") + "</div>");
  }
  o.push("</div>");
  return o.join("");
}

// ---------------------------------------------------------------- libraries
const loaded = {};
function loadScript(src) {
  if (!loaded[src]) loaded[src] = new Promise((ok, no) => {
    const s = document.createElement("script");
    s.src = src; s.onload = ok; s.onerror = () => { delete loaded[src]; no(new Error("Could not load " + src + " – open the app once with signal")); };
    document.head.append(s);
  });
  return loaded[src];
}
export async function loadExcelLib() { await loadScript("lib/exceljs.min.js"); return window.ExcelJS; }
let logoCache = null;
async function logo() {
  if (!logoCache) {
    const r = await fetch("icons/cpc_logo.png");
    const buf = await r.arrayBuffer();
    let s = ""; const u = new Uint8Array(buf);
    for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192));
    logoCache = { buf, b64: btoa(s) };
  }
  return logoCache;
}

// ---------------------------------------------------------------- PDF
export async function toPdf(rep) {
  await loadScript("lib/jspdf.umd.min.js");
  await loadScript("lib/jspdf.plugin.autotable.min.js");
  const { jsPDF } = window.jspdf;
  const autoTable = window.autoTable || ((d, o) => d.autoTable(o));
  const doc = new jsPDF({ orientation: rep.landscape ? "landscape" : "portrait", unit: "mm", format: "a4" });
  doc.setProperties({ title: rep.title, creator: "CPC-DIN" });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  const ml = 10, mr = 10, mt = 10, mb = 14, cw = W - ml - mr;
  const navy = [0x1f, 0x3a, 0x6e];
  let y = mt;
  const lg = await logo();
  doc.addImage("data:image/png;base64," + lg.b64, "PNG", ml, y, 12 * 1024 / 356, 12);
  doc.setFont("helvetica", "bold"); doc.setFontSize(11); doc.setTextColor(...navy);
  doc.text(COMPANY, W - mr, y + 5, { align: "right" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(17);
  doc.text(siteLine(rep).replace("·", "-"), W - mr, y + 9.5, { align: "right" });
  y += 17;
  doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.setTextColor(...navy);
  doc.text(rep.title.toUpperCase(), W / 2, y, { align: "center" }); y += 5.5;
  doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(17);
  if (rep.subtitle) { doc.text(clean(rep.subtitle), W / 2, y, { align: "center" }); y += 4.5; }
  const wm = watermark(rep);
  if (wm) { doc.setFont("helvetica", "bold"); doc.setTextColor(0xb4, 0x23, 0x18); doc.text(clean(wm), W / 2, y, { align: "center" }); y += 4.5; }
  doc.setTextColor(17);
  const room = (need) => { if (y + need > H - mb) { doc.addPage(); y = mt; } };
  const section = (t) => { room(8); doc.setFont("helvetica", "bold"); doc.setFontSize(8.5); doc.setTextColor(...navy); doc.text(clean(t), ml, y + 4); doc.setTextColor(17); y += 5.5; };
  for (const b of rep.blocks) {
    if (typeof b === "string") {
      doc.setFont("helvetica", "normal"); doc.setFontSize(8.5);
      const lines = doc.splitTextToSize(clean(b), cw);
      for (const ln of lines) { room(4); doc.text(ln, ml, y + 3.5); y += 3.8; }
      y += 2;
    } else if (b.kv) {
      if (b.title) section(b.title);
      if (!b.rows.length) continue;
      const body = b.rows.map(([label, value, unit], i) => {
        const txt = typeof value === "string" && value.length > 14;
        const st = b.bold.includes(i) ? { fontStyle: "bold" } : {};
        return [{ content: clean(label), styles: st }, ":", { content: clean(fmtValue(value, kvFmt(b, i, value))), styles: { ...st, halign: txt ? "left" : "right" } },
          { content: clean(unit), styles: st }];
      });
      autoTable(doc, { startY: y, body, theme: "plain", margin: { left: ml, right: mr }, tableWidth: Math.min(cw, 175),
        styles: { fontSize: 8.5, cellPadding: { top: 0.5, bottom: 0.5, left: 1, right: 1 }, textColor: 17, overflow: "linebreak" },
        columnStyles: { 0: { cellWidth: 70 }, 1: { cellWidth: 4 }, 2: { cellWidth: 45 }, 3: { cellWidth: "auto" } } });
      y = doc.lastAutoTable.finalY + 3;
    } else if (b.table) {
      if (b.title) section(b.title);
      const tw = b.cols.reduce((s, c) => s + c.w, 0) || 1;
      const fs = b.cols.length > 14 ? 6.5 : 7.5;
      const colStyles = {};
      b.cols.forEach((c, i) => { colStyles[i] = { cellWidth: (c.w / tw) * cw }; });
      const cell = (c, v, total) => {
        const right = c.a === "right" || (!c.a && typeof v !== "string" && v != null);
        let t = fmtValue(v, c.f);
        if (c.f === "dt") t = t.replace(" ", "\n");
        return { content: clean(t), styles: { halign: c.a === "center" ? "center" : right ? "right" : "left", ...(total ? { fontStyle: "bold", fillColor: [0xe8, 0xed, 0xf5] } : {}) } };
      };
      const body = b.rows.map((r) => b.cols.map((c, i) => cell(c, r[i], false)));
      if (b.total) body.push(b.cols.map((c, i) => cell(c, b.total[i], true)));
      autoTable(doc, { startY: y, head: [b.cols.map((c) => clean(c.t))], body, theme: "grid", margin: { left: ml, right: mr, bottom: mb },
        styles: { fontSize: fs, cellPadding: 0.8, lineColor: [0x9a, 0xa5, 0xb8], lineWidth: 0.15, textColor: 17, overflow: "linebreak" },
        headStyles: { fillColor: navy, textColor: 255, halign: "center", valign: "middle", fontStyle: "bold" }, columnStyles: colStyles });
      y = doc.lastAutoTable.finalY + 2;
      if (b.note) { doc.setFont("helvetica", "normal"); doc.setFontSize(7); doc.setTextColor(0x44);
        for (const ln of doc.splitTextToSize(clean(b.note), cw)) { room(3.5); doc.text(ln, ml, y + 3); y += 3.2; }
        doc.setTextColor(17); y += 2; }
    }
  }
  if (rep.signatories.length) {
    room(26);
    y += 6;
    const colw = cw / 3;
    doc.setFontSize(8.5);
    rep.signatories.forEach((s, i) => {
      const x = ml + i * colw;
      doc.setFont("helvetica", "normal"); doc.text(clean(s.caption) + ":", x, y);
      doc.setFont("helvetica", "bold"); doc.text(clean(s.name || "_".repeat(26)), x, y + 12);
      doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.text(clean(s.position), x, y + 16); doc.setFontSize(8.5);
    });
  }
  const n = doc.getNumberOfPages();
  for (let p = 1; p <= n; p++) {
    doc.setPage(p); doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(0x55);
    doc.text(`Page ${p} of ${n}`, W / 2, H - 6, { align: "center" });
    doc.text(clean(rep.title), ml, H - 6);
  }
  return new Blob([doc.output("arraybuffer")], { type: "application/pdf" });
}
// standard PDF fonts have no "–", "→", "×", "³", "·": use plain equivalents
function clean(s) {
  return String(s ?? "").replace(/[–—]/g, "-").replace(/→/g, "->").replace(/×/g, "x").replace(/³/g, "3").replace(/·/g, "-")
    .replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[^\x00-\xFF\n]/g, "?");
}

// ---------------------------------------------------------------- Excel
const NUMFMT = { int: "#,##0", n0: "#,##0", n1: "#,##0.0", n2: "#,##0.00", n4: "#,##0.0000", money: "#,##0.00", pct: "0.0%",
  dt: 'dd-mmm-yyyy hhmm"H"', date: "dd-mmm-yyyy", time: 'hhmm"H"' };
const colL = (n) => { let s = ""; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

export async function toXlsx(rep) {
  await loadScript("lib/exceljs.min.js");
  const wb = new window.ExcelJS.Workbook();
  wb.creator = "CPC-DIN";
  const ws = wb.addWorksheet(rep.title.slice(0, 31).replace(/\//g, "-"));
  const tables = rep.blocks.filter((b) => b && b.table);
  let ncols = Math.max(5, ...tables.map((b) => b.cols.length));
  let widths = Array(ncols).fill(12);
  for (const b of tables) b.cols.forEach((c, i) => { widths[i] = Math.max(widths[i], c.w); });
  if (!tables.length) { widths = [38, 2, 18, 10, 12]; ncols = 5; }
  widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  const thin = { style: "thin", color: { argb: "FF9AA5B8" } };
  const box = { left: thin, right: thin, top: thin, bottom: thin };
  const put = (r, c, v, { fmt = "text", bold = false, align = null, border = false, fill = null, color = null, size = null } = {}) => {
    const cell = ws.getCell(r, c);
    let val = v;
    if (v instanceof DT) { const l = local(v.t); val = new Date(Date.UTC(l.y, l.m, l.d, l.H, l.M)); if (fmt === "text") fmt = "dt"; }
    cell.value = val == null ? null : val;
    if (NUMFMT[fmt] && typeof v !== "string") cell.numFmt = NUMFMT[fmt];
    cell.font = { name: "Calibri", bold, size: size || 10, ...(color ? { color: { argb: "FF" + color } } : {}) };
    const hz = align || (fmt !== "text" && typeof v !== "string" ? "right" : "left");
    cell.alignment = { horizontal: hz, vertical: "top", wrapText: true };
    if (border) cell.border = box;
    if (fill) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF" + fill } };
    return cell;
  };
  const last = colL(ncols);
  let r = 1;
  const lg = await logo();
  const img = wb.addImage({ base64: lg.b64, extension: "png" });
  ws.addImage(img, { tl: { col: 0, row: 0 }, ext: { width: Math.round(48 * 1024 / 356), height: 48 } });
  for (const [text, size, bold] of [[COMPANY, 12, true], [siteLine(rep), 9, false]]) {
    ws.mergeCells(`C${r}:${last}${r}`); put(r, 3, text, { bold, size, color: NAVY, align: "right" }); r++;
  }
  r++;
  ws.mergeCells(`A${r}:${last}${r}`); put(r, 1, rep.title.toUpperCase(), { bold: true, size: 14, color: NAVY, align: "center" }); r++;
  if (rep.subtitle) { ws.mergeCells(`A${r}:${last}${r}`); put(r, 1, rep.subtitle, { align: "center" }); r++; }
  const wm = watermark(rep);
  if (wm) { ws.mergeCells(`A${r}:${last}${r}`); put(r, 1, wm, { bold: true, color: "B42318", align: "center" }); r++; }
  r++;
  for (const b of rep.blocks) {
    if (typeof b === "string") {
      ws.mergeCells(`A${r}:${last}${r}`); put(r, 1, b);
      ws.getRow(r).height = Math.max(15, 15 * (Math.floor(b.length / 110) + 1)); r += 2;
    } else if (b.kv) {
      if (b.title) { put(r, 1, b.title, { bold: true, color: NAVY }); r++; }
      b.rows.forEach(([label, value, unit], i) => {
        const bold = b.bold.includes(i);
        put(r, 1, label, { bold }); put(r, 2, ":", { align: "center" });
        const fmt = value instanceof DT ? (b.fmt[i] || "dt") : (b.fmt[i] || (typeof value === "number" ? "n2" : "text"));
        put(r, 3, value, { fmt, bold, align: typeof value !== "string" ? "right" : "left" });
        put(r, 4, unit); r++;
      });
      r++;
    } else if (b.table) {
      if (b.title) { put(r, 1, b.title, { bold: true, color: NAVY }); r++; }
      b.cols.forEach((c, i) => put(r, i + 1, c.t, { bold: true, color: "FFFFFF", fill: NAVY, border: true, align: "center" }));
      ws.getRow(r).height = 30; r++;
      for (const row of b.rows) { b.cols.forEach((c, i) => put(r, i + 1, row[i], { fmt: c.f, border: true, align: c.a || null })); r++; }
      if (b.total) { b.cols.forEach((c, i) => put(r, i + 1, b.total[i], { fmt: c.f, bold: true, border: true, fill: "E8EDF5", align: c.a || null })); r++; }
      if (b.note) { ws.mergeCells(`A${r}:${last}${r}`); put(r, 1, b.note, { size: 9 }); r++; }
      r++;
    }
  }
  if (rep.signatories.length) {
    r++;
    const span = Math.max(1, Math.floor(ncols / rep.signatories.length));
    rep.signatories.forEach((s, i) => {
      const c = 1 + i * span;
      put(r, c, s.caption + ":", { size: 9 }); put(r + 3, c, s.name || "_".repeat(24), { bold: true }); put(r + 4, c, s.position, { size: 9 });
    });
    r += 6;
  }
  ws.pageSetup = { paperSize: 9, orientation: rep.landscape ? "landscape" : "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0,
    horizontalCentered: true, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.3, footer: 0.3 } };
  ws.headerFooter = { oddFooter: `&L&8${rep.title.replace(/&/g, "&&")}&C&8Page &P of &N` };
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

// ---------------------------------------------------------------- hand the file to the person
export async function deliver(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return "shared"; }
    catch (e) { if (e.name === "AbortError") return "cancelled"; }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  return "downloaded";
}
