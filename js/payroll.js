// CPC-DIN — HRA payroll workbook (Excel). The app supplies the time data; the RATES stay in the workbook (sheet "Rates") on the
// person's own computer and are never stored in the app or on the server. Incentive scheme: pending, so the incentive column is an input.
import * as S from "./store.js";
import * as HR from "./hra.js";
import * as IN from "./incentive.js";
import { loadExcelLib, deliver } from "./rwriter.js";

const NAVY = "FF1F3A6E", INPUT = "FFFFF2CC", GREY = "FFEEF1F6";
const keyOf = (p) => p.emp_no || p.full_name;
/** DOLE premium multipliers (Labor Code Arts. 87, 93, 94): editable on the Parameters sheet */
const PARAMS = [
  ["Working hours per day", 8, "Hourly rate = daily rate / this"],
  ["OT, ordinary day", 1.25, "Hourly rate × this × OT hours"],
  ["Rest day worked (first 8 h)", 1.3, "Extra over the basic day = (this − 1)"],
  ["OT, rest day", 1.69, "= 1.30 × 1.30"],
  ["Special holiday worked (first 8 h)", 1.3, "Extra over the basic day"],
  ["OT, special holiday", 1.69, ""],
  ["Regular holiday worked (first 8 h)", 2, "Extra over the basic day = (this − 1)"],
  ["OT, regular holiday", 2.6, "= 2.00 × 1.30"],
  ["Regular holiday not worked (paid)", 1, "× daily rate"],
  ["Night differential", 0.1, "Hourly rate × this × ND hours (22:00–06:00)"],
];
const P = (i) => `Parameters!$B$${i + 4}`;                  // parameter i (0-based) lives on row i + 4

export async function payrollWorkbook(d1, d2, dept = null) {
  const X = await loadExcelLib();
  const wb = new X.Workbook(); wb.creator = "CPC-DIN";
  const head = (ws, r, labels, widths) => {
    labels.forEach((t, i) => { const c = ws.getCell(r, i + 1); c.value = t; c.font = { bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } }; c.alignment = { wrapText: true, vertical: "middle", horizontal: "center" }; ws.getColumn(i + 1).width = widths[i]; });
    ws.getRow(r).height = 34;
  };
  const title = (ws, t, sub) => { ws.getCell(1, 1).value = t; ws.getCell(1, 1).font = { bold: true, size: 13, color: { argb: NAVY } }; ws.getCell(2, 1).value = sub; ws.getCell(2, 1).font = { italic: true, color: { argb: "FF555555" } }; };
  const sub = `${d1} to ${d2} · time data from CPC-DIN · rates, incentives and deductions are typed here and stay on this computer`;

  const people = HR.payGroups().flatMap((k) => HR.groupRows(d1, d2, k, dept).map((r) => ({ ...r, key: k })));
  // production incentive worked out by the app from MPD records (drivers per trip, operators per operating hour)
  const incRows = IN.perPerson(d1, d2);
  const incBy = new Map(incRows.map((r) => [String(r.name).trim().toLowerCase(), r.amount]));
  const incOf = (p) => incBy.get(String(p.full_name).trim().toLowerCase()) || 0;

  // ---- Parameters
  const wp = wb.addWorksheet("Parameters");
  title(wp, "Payroll parameters", "Change the multipliers if your policy or CBA differs. Yellow cells are inputs.");
  head(wp, 3, ["Item", "Value", "Note"], [38, 12, 56]);
  PARAMS.forEach(([a, v, n], i) => { wp.getCell(i + 4, 1).value = a; const c = wp.getCell(i + 4, 2); c.value = v; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: INPUT } }; wp.getCell(i + 4, 3).value = n; });

  // ---- Rates (kept locally: paste the same table into next period's workbook)
  const wr = wb.addWorksheet("Rates");
  title(wr, "Rates (local only)", "Type the daily rate per person. Keep this sheet in your own copy; paste it into the next period's workbook. Key = Emp. no., or the name when there is no number.");
  head(wr, 3, ["Key (Emp. no. / name)", "Name", "Daily rate (₱)"], [26, 30, 16]);
  const seen = new Set();
  let rr = 4;
  for (const { p } of people) { const k = keyOf(p); if (seen.has(k)) continue; seen.add(k);
    wr.getCell(rr, 1).value = k; wr.getCell(rr, 2).value = p.full_name; const c = wr.getCell(rr, 3); c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: INPUT } }; c.numFmt = "#,##0.00"; rr++; }
  wr.views = [{ state: "frozen", ySplit: 3 }];

  // ---- Payroll
  const ws = wb.addWorksheet("Payroll");
  title(ws, "Payroll computation", sub);
  const H = ["Key", "Pay computed by", "Name", "Dept", "Position", "Days worked", "Absent", "AWOL", "Late min", "UT min", "Hours", "ND h", "OT ordinary h", "OT rest day h", "OT special hol. h", "OT regular hol. h",
    "Rest day worked h", "Special hol. worked h", "Regular hol. worked h", "Reg. holiday not worked (days)",
    "Daily rate", "Basic pay", "Holiday / rest-day premium", "Overtime pay", "Night differential", "Regular holiday (not worked)", "Late / undertime deduction",
    "Incentive (from the app)", "Other additions", "Other deductions", "Gross pay", "Net pay (before SSS / PhilHealth / Pag-IBIG / tax)", "Remarks"];
  head(ws, 4, H, [14, 20, 26, 7, 18, 8, 7, 7, 8, 8, 8, 7, 8, 8, 8, 8, 9, 9, 9, 10, 11, 12, 12, 12, 11, 12, 12, 12, 11, 11, 13, 16, 30]);
  const num = (x) => Math.round((x || 0) * 100) / 100;
  let r = 5;
  for (const { p, s, key } of people) {
    const v = [keyOf(p), HR.payBy(key), p.full_name, p.dept_code, p.position, s.days, s.absent, s.awol, s.late, s.ut, num(s.hours), num(s.nd), num(s.ot.ordinary), num(s.ot.rest), num(s.ot.special), num(s.ot.regular),
      num(s.worked_on.rest), num(s.worked_on.special), num(s.worked_on.regular), s.regHolidayOff];
    v.forEach((x, i) => { ws.getCell(r, i + 1).value = x; });
    const hr = `(U${r}/${P(0)})`;                                                // hourly rate
    ws.getCell(r, 21).value = { formula: `IFERROR(VLOOKUP(A${r},Rates!$A:$C,3,FALSE),0)` };
    ws.getCell(r, 22).value = { formula: `F${r}*U${r}` };                       // basic = days × rate
    ws.getCell(r, 23).value = { formula: `${hr}*(Q${r}*(${P(2)}-1)+R${r}*(${P(4)}-1)+S${r}*(${P(6)}-1))` };
    ws.getCell(r, 24).value = { formula: `${hr}*(M${r}*${P(1)}+N${r}*${P(3)}+O${r}*${P(5)}+P${r}*${P(7)})` };
    ws.getCell(r, 25).value = { formula: `${hr}*${P(9)}*L${r}` };
    ws.getCell(r, 26).value = { formula: `T${r}*U${r}*${P(8)}` };
    ws.getCell(r, 27).value = { formula: `${hr}/60*(I${r}+J${r})` };
    const incAmt = incOf(p);
    for (const c of [28, 29, 30]) { const cell = ws.getCell(r, c); cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: INPUT } }; cell.value = null; }
    if (incAmt) { const cell = ws.getCell(r, 28); cell.value = incAmt; cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: GREY } }; }
    ws.getCell(r, 31).value = { formula: `V${r}+W${r}+X${r}+Y${r}+Z${r}+AB${r}+AC${r}-AA${r}` };
    ws.getCell(r, 32).value = { formula: `AE${r}-AD${r}` };
    ws.getCell(r, 33).value = [s.unapproved ? `${num(s.unapproved)} h OT not approved (not paid)` : "", s.missing.length ? `${s.missing.length} day(s) not recorded` : "", s.noOut.length ? `${s.noOut.length} missing time-out` : ""].filter(Boolean).join("; ");
    for (let c = 21; c <= 32; c++) ws.getCell(r, c).numFmt = "#,##0.00";
    r++;
  }
  const last = r - 1;
  ws.getCell(r, 5).value = "TOTAL"; ws.getCell(r, 5).font = { bold: true };
  for (let c = 6; c <= 32; c++) { if (c === 21) continue; const L = ws.getColumn(c).letter; const cell = ws.getCell(r, c); cell.value = { formula: `SUM(${L}5:${L}${Math.max(5, last)})` }; cell.font = { bold: true }; cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: GREY } }; if (c >= 22) cell.numFmt = "#,##0.00"; }
  ws.views = [{ state: "frozen", xSplit: 3, ySplit: 4 }];
  ws.getCell(r + 2, 1).value = "Only OT approved in advance (F-013) is counted. Rest-day and holiday premiums are paid on the first 8 h; hours beyond 8 are overtime. Statutory contributions and withholding tax are not computed here.";
  ws.getCell(r + 2, 1).font = { italic: true, color: { argb: "FF555555" } };

  // ---- Daily grid
  const wg = wb.addWorksheet("Daily grid");
  title(wg, "Daily attendance", "P present · A absent · W AWOL · R rest day · H holiday · L leave · S suspended · – not recorded. Hours worked in the next row block of the Payroll sheet.");
  const ds = HR.dates(d1, d2);
  head(wg, 4, ["Name", "Dept", ...ds.map((d) => d.slice(5)), "P", "A", "W"], [26, 7, ...ds.map(() => 5), 5, 5, 5]);
  const CODE = { present: "P", absent: "A", awol: "W", rest_day: "R", holiday: "H", suspended: "S" };
  r = 5;
  for (const { p } of people) {
    wg.getCell(r, 1).value = p.full_name; wg.getCell(r, 2).value = p.dept_code;
    ds.forEach((d, i) => { const a = HR.attFor(p.id, d); const st = a?.att_status; wg.getCell(r, 3 + i).value = !a ? "–" : CODE[st] || (st?.startsWith("leave_") ? "L" : "?"); wg.getCell(r, 3 + i).alignment = { horizontal: "center" }; });
    const c0 = wg.getColumn(3).letter, c1 = wg.getColumn(2 + ds.length).letter;
    ["P", "A", "W"].forEach((k, j) => { wg.getCell(r, 3 + ds.length + j).value = { formula: `COUNTIF(${c0}${r}:${c1}${r},"${k}")` }; });
    r++;
  }
  wg.views = [{ state: "frozen", xSplit: 2, ySplit: 4 }];

  // ---- Exceptions
  const we = wb.addWorksheet("Exceptions");
  title(we, "Exceptions to clear before paying", sub);
  head(we, 4, ["Name", "Dept", "Issue"], [26, 7, 90]);
  r = 5;
  const issue = (p, t) => { we.getCell(r, 1).value = p.full_name; we.getCell(r, 2).value = p.dept_code; we.getCell(r, 3).value = t; r++; };
  for (const { p, s } of people) {
    if (s.missing.length) issue(p, `${s.missing.length} rostered day(s) not recorded: ${s.missing.join(", ")}`);
    if (s.noOut.length) issue(p, `Missing time-out: ${s.noOut.join(", ")}`);
    if (s.unapproved) issue(p, `${num(s.unapproved)} h beyond 8 without OT authorisation (not paid as OT)`);
    for (const d of ds) { const f = HR.fatigue(p, d); if (f) issue(p, `${d}: ${f}`); }
  }
  if (r === 5) we.getCell(5, 1).value = "None.";

  // ---- Agency headcount (stevedoring / mining contractors are paid by headcount per position)
  const wh = wb.addWorksheet("Agency headcount");
  title(wh, "Contractor headcount (stevedoring / mining)", "Recorded per position and shift; the contractor invoices on these numbers.");
  head(wh, 4, ["Date", "Shift", "Contractor", "Position", "Headcount"], [12, 8, 28, 24, 11]);
  r = 5;
  for (const x of S.live("hr_headcount").filter((x) => x.work_date >= d1 && x.work_date <= d2).sort((a, b) => a.work_date.localeCompare(b.work_date))) {
    wh.getCell(r, 1).value = x.work_date; wh.getCell(r, 2).value = x.shift; wh.getCell(r, 3).value = S.get("contractor", x.contractor_id)?.name || "";
    wh.getCell(r, 4).value = x.position; wh.getCell(r, 5).value = x.headcount; r++;
  }
  // ---- Incentive detail
  const wi = wb.addWorksheet("Incentive");
  title(wi, "Production incentive", "Worked out by CPC-DIN from the trip tickets and the equipment status. Rates are held in the app (Master data → Incentive rates).");
  head(wi, 3, ["Name", "Employee no.", "Trips", "Operating hours", "Amount (PHP)"], [28, 16, 10, 16, 16]);
  let ir = 4;
  for (const x of incRows) { wi.getCell(ir, 1).value = x.name; wi.getCell(ir, 2).value = x.emp_no || ""; wi.getCell(ir, 3).value = x.trips;
    wi.getCell(ir, 4).value = num(x.hours); const c = wi.getCell(ir, 5); c.value = num(x.amount); c.numFmt = "#,##0.00"; ir++; }
  if (incRows.length) { wi.getCell(ir, 1).value = "TOTAL"; wi.getCell(ir, 1).font = { bold: true };
    const c = wi.getCell(ir, 5); c.value = { formula: `SUM(E4:E${ir - 1})` }; c.font = { bold: true }; c.numFmt = "#,##0.00"; }
  else wi.getCell(4, 1).value = "No incentive earned in this period.";
  wb.views = [{ firstSheet: 0, activeTab: 2 }];
  const ORDER = ["Payroll", "Rates", "Parameters", "Incentive", "Daily grid", "Exceptions", "Agency headcount"];
  wb.worksheets.sort((a, b) => ORDER.indexOf(a.name) - ORDER.indexOf(b.name));
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
export async function downloadPayroll(d1, d2, dept = null) {
  const blob = await payrollWorkbook(d1, d2, dept);
  return deliver(blob, `HRA_Payroll_${d1}_to_${d2}.xlsx`);
}
