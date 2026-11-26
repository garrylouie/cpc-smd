// Laytime engine — line-for-line port of app/laytime.py (desktop). Must give the same figures:
// tests/laytime_parity.mjs checks it against the Python engine on all twelve 2026 shipments.
// Times here are epoch milliseconds.
const DAY_MS = 86400e3;

export function allowedDays(cargo, rate) {
  if (!cargo || !rate) return 0;
  return cargo / rate;
}

/** Laytime start: agreed override, else the earlier of 2nd NOR + grace and loading start. */
export function commencement(nor2, commencedLoading, graceHours = 12, override = null) {
  if (override != null) return override;
  const c = [];
  if (nor2 != null) c.push(nor2 + graceHours * 3600e3);
  if (commencedLoading != null) c.push(commencedLoading);
  return c.length ? Math.min(...c) : null;
}

/** Gear breakdown counts in proportion to cranes still working (1 of 4 down -> 0.75). */
export function craneFactor(total, down) {
  if (!total || total <= 0) return 1.0;
  const d = Math.min(Math.max(down || 0, 0), total);
  return (total - d) / total;
}

/**
 * events: [{time, factor, category, description, milestone}] (time in ms)
 * returns the same fields as the Python LaytimeResult (+ saved/lost/remaining/despatch/demurrage)
 */
export function compute(events, allowed, start, end, demRate = 0, despatchPct = 0.5) {
  const res = { allowedDays: allowed, laytimeStart: start, laytimeEnd: end, usedDays: 0, expiryTime: null,
                intervals: [], hoursByCategory: {}, countedHoursByCategory: {}, demRate, despatchPct };
  const finish = () => {
    res.savedDays = Math.max(res.allowedDays - res.usedDays, 0);
    res.lostDays = Math.max(res.usedDays - res.allowedDays, 0);
    res.remainingDays = res.allowedDays - res.usedDays;
    res.despatchUsd = Math.round(res.savedDays * demRate * despatchPct * 100) / 100;
    res.demurrageUsd = Math.round(res.lostDays * demRate * 100) / 100;
    return res;
  };
  if (start == null || end == null || end <= start || !events.length) return finish();
  const evs = [...events].sort((a, b) => a.time - b.time);
  let used = 0;
  let expired = allowed <= 0;

  const add = (p0, p1, f, after, e) => {
    const el = (p1 - p0) / DAY_MS;
    const cnt = el * f;
    used += cnt;
    res.intervals.push({ from: p0, to: p1, factor: f, category: e.category, description: e.description,
                         elapsedDays: el, countedDays: cnt, afterExpiry: after });
    res.hoursByCategory[e.category] = (res.hoursByCategory[e.category] || 0) + el * 24;
    res.countedHoursByCategory[e.category] = (res.countedHoursByCategory[e.category] || 0) + cnt * 24;
  };

  for (let i = 0; i < evs.length; i++) {
    const e = evs[i];
    const t1 = i + 1 < evs.length ? evs[i + 1].time : end;
    const a = Math.max(e.time, start), b = Math.min(t1, end);
    if (b <= a) continue;
    if (expired) { add(a, b, 1.0, true, e); continue; }
    const span = (b - a) / DAY_MS;
    const left = allowed - used;
    if (e.factor > 0 && span * e.factor >= left) {
      // Python truncates timedelta to whole microseconds; keep ms precision (well inside 0.0001 day)
      const cut = a + (left / e.factor) * DAY_MS;
      if (cut > a) add(a, cut, e.factor, false, e);
      res.expiryTime = cut;
      expired = true;
      if (b > cut) add(cut, b, 1.0, true, e);
    } else {
      add(a, b, e.factor, false, e);
    }
  }
  if (allowed <= 0 && res.expiryTime == null) res.expiryTime = start;
  res.usedDays = used;
  return finish();
}

/** Counted days within [t0, t1) and elapsed hours by category. */
export function usedBetween(result, t0, t1) {
  let total = 0;
  const byCat = {};
  for (const iv of result.intervals) {
    const a = Math.max(iv.from, t0), b = Math.min(iv.to, t1);
    if (b <= a) continue;
    const el = (b - a) / DAY_MS;
    total += el * iv.factor;
    byCat[iv.category] = (byCat[iv.category] || 0) + el * 24;
  }
  return [total, byCat];
}
