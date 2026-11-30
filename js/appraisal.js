// CPC-DIN — performance appraisal of department and division heads (CPC-DIN-HRA-SOP-005).
// One rating form for every head, with a KPI section that follows the position: the department's own SOP KPIs are listed so the
// rater scores against what that department is actually measured on. Ratings are evidence-based (SOP-005 §6.1.4).
import * as S from "./store.js";
import * as HR from "./hra.js";

/** the five common criteria every head is rated on, with their weight */
export const CRITERIA = [
  { k: "safety", label: "Safety, health and environment", w: 25, hint: "Zero-harm leadership, TARP and permit discipline, incident close-out, environmental compliance in their area" },
  { k: "delivery", label: "Delivery against plan", w: 30, hint: "The department's own KPI results against the Annual Business Plan (F-015)" },
  { k: "cost", label: "Cost and resource control", w: 15, hint: "Budget, fuel, spares, manpower and contractor cost against plan" },
  { k: "people", label: "People and capability", w: 15, hint: "Rosters and attendance, training, discipline handled fairly, succession" },
  { k: "compliance", label: "Systems and compliance", w: 15, hint: "SOPs followed and kept current, records and reports on time, audit findings closed" },
];
export const SCALE = [[5, "5 – Outstanding"], [4, "4 – Exceeds"], [3, "3 – Meets"], [2, "2 – Needs improvement"], [1, "1 – Below standard"]];

/** the KPIs a head is measured on, by department, from their SOP (short titles; the figures come from each department's own reports) */
export const DEPT_KPIS = {
  MPD: ["Ore mined against plan (WMT)", "Waste stripped against plan", "Strip ratio against plan", "Trip ticket accuracy", "Haul road availability"],
  MPE: ["Mine plan compliance (%)", "Survey and volume reconciliation on time", "3YDWP and progress reports submitted", "Plan vs actual variance explained"],
  GEO: ["Grade reconciliation against the block model", "Ore/waste delineation accuracy", "Drilling metres against plan", "Stockpile grade tracking current"],
  LAB: ["Assay turnaround time", "QA/QC pass rate (CRMs, duplicates, blanks)", "Chain of custody complete", "Re-assay rate"],
  SMD: ["Shipments completed against plan", "Laytime and demurrage control", "Loading rate against the charter", "SOF and draft survey on time"],
  EMD: ["Physical availability (PA)", "Utilisation of availability (UoA)", "MTBF and MTTR", "PM compliance within the ±10% window", "Fuel reconciliation variance"],
  SHD: ["Lost-time injuries", "Total recordable injuries", "Inspections and TARP declarations done", "Incident investigations closed on time", "OSH training completion"],
  ENV: ["Environmental incidents / NOVs", "Monitoring submissions on time", "Rehabilitation area against plan", "Siltation control effective"],
  CRD: ["SDMP programs delivered (% of plan)", "Grievances closed on time", "IEC activities held", "Host community commitments met"],
  HRA: ["Attendance rate", "Unapproved overtime (%)", "Time data to FIN on time", "Appraisals completed on time", "Recruitment lead time"],
  FIN: ["Cost per WMT against budget", "Payroll on time and accurate", "Cost reports issued on time", "Tax and statutory filings on time"],
  SCM: ["PR to PO lead time", "Stock-out incidents", "Fuel depot reconciliation variance", "Savings against canvass"],
  GSD: ["Power and water availability", "Facility work orders closed", "Light vehicle availability", "Waste and sanitation compliance"],
  IDM: ["System uptime", "Backup and recovery tested", "User access reviews done", "Data quality issues closed"],
  OPS: ["Division KPIs against the Annual Business Plan", "Cost per WMT (all-in)", "Safety performance of the division", "Department SOPs current and followed"],
};
export const kpisFor = (p) => DEPT_KPIS[p?.dept_code] || DEPT_KPIS.OPS;

/** weighted overall score out of 5, from the criterion scores */
export function overallOf(scores) {
  let w = 0, t = 0;
  for (const c of CRITERIA) { const v = Number(scores?.[c.k]); if (v > 0) { w += c.w; t += c.w * v; } }
  return w ? Math.round((t / w) * 100) / 100 : null;
}
export const BAND = (x) => (x == null ? "" : x >= 4.5 ? "Outstanding" : x >= 3.5 ? "Exceeds" : x >= 2.5 ? "Meets" : x >= 1.5 ? "Needs improvement" : "Below standard");
/** below standard: SOP-005 §6.5 puts the person on a 90-day PIP */
export const needsPip = (x) => x != null && x < 2.5;

/** heads only: the people an appraisal is for */
export const heads = () => HR.people().filter((p) => /manager|superintendent|head|officer-in-charge|oic/i.test(p.position || ""))
  .sort((a, b) => (a.dept_code || "").localeCompare(b.dept_code || "") || a.full_name.localeCompare(b.full_name));
export const forPerson = (pid) => S.live("hr_appraisal").filter((a) => a.person_id === pid).sort((a, b) => String(b.period_to).localeCompare(String(a.period_to)));
