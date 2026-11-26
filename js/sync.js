// Two-way sync with the server — same rules as the desktop (app/sync.py):
// push queued changes in order (runs of one table together, retried row by row if refused),
// then pull reference tables in full and the rest by server_updated_at cursor.
import * as S from "./store.js";
import { Offline, CloudError, classify } from "./cloud.js";
import { ctx, payloadColumns } from "./model.js";
import { nowIso } from "./util.js";

let running = null;

export function syncNow(onDone) {
  if (running) return running;
  running = (async () => {
    const res = { pushed: 0, pulled: 0, refused: [], error: null, offline: false };
    try {
      if (!ctx.cloud?.session) throw new CloudError("Sign in online to sync.", 401);
      await push(res);
      await pushAudit();
      await pull(res);
      await S.setState("last_sync", nowIso());
    } catch (e) {
      if (e instanceof Offline) res.offline = true; else res.error = e.message || String(e);
    } finally {
      running = null;
    }
    onDone?.(res);
    return res;
  })();
  return running;
}

export async function push(res, batch = 200) {
  const pending = (await S.list("outbox")).sort((a, b) => a.seq - b.seq);
  let i = 0;
  while (i < pending.length) {
    const first = pending[i];
    const run = [first];
    const seen = new Set([first.row_id]);
    while (i + run.length < pending.length && run.length < batch && pending[i + run.length].table === first.table &&
           !seen.has(pending[i + run.length].row_id)) {
      seen.add(pending[i + run.length].row_id);
      run.push(pending[i + run.length]);
    }
    if (run.length > 1) {
      try {
        await ctx.cloud.upsert(first.table, run.map((o) => payloadColumns(o.table, o.payload)));
        await S.del("outbox", run.map((o) => o.seq));
        res.pushed += run.length;
        i += run.length;
        continue;
      } catch (e) {
        if (e instanceof Offline) throw e;
        if (e.status >= 500 && classify(e) === "error") throw e;
      }
    }
    const gone = new Set();
    for (const o of run) {
      if (gone.has(o.seq)) continue;
      await pushOne(o, res, pending, gone);
    }
    i += run.length;
  }
}

async function pushOne(o, res, pending, gone) {
  try {
    await ctx.cloud.upsert(o.table, [payloadColumns(o.table, o.payload)]);
    res.pushed++;
  } catch (e) {
    if (e instanceof Offline) throw e;
    const kind = classify(e);
    if (kind === "error" && e.status >= 500) throw e;
    if (kind === "conflict" && o.table === "work_shift" && o.payload.row_version === 1) {   // same shift opened elsewhere
      await S.del("outbox", [o.seq]);
      return;
    }
    await S.add("conflicts", { table: o.table, row_id: o.row_id, kind, message: String(e.message).slice(0, 500),
                               payload: o.payload, at: nowIso() });
    res.refused.push([o.table, o.row_id, kind, e.message]);
    const later = pending.filter((p) => p.row_id === o.row_id && p.seq > o.seq);   // later edits would fail too
    for (const p of later) gone.add(p.seq);
    await S.del("outbox", later.map((p) => p.seq));
    await S.setState(`cursor:${o.table}`, "");          // the server copy comes back on pull
  }
  await S.del("outbox", [o.seq]);
}

export async function pushAudit() {
  const last = Number(await S.getState("audit_pushed", 0));
  const rows = (await S.list("audit")).filter((a) => a.local_id > last).sort((a, b) => a.local_id - b.local_id).slice(0, 500);
  if (!rows.length) return;
  await ctx.cloud.upsert("audit_log", rows.map((r) => ({ local_id: r.local_id, site_id: r.site_id, table_name: r.table_name,
    row_id: r.row_id, action: r.action, old_values: r.old_values, new_values: r.new_values, changed_by: r.changed_by,
    device_id: r.device_id, changed_at: r.changed_at })), "device_id,local_id", true);
  await S.setState("audit_pushed", rows[rows.length - 1].local_id);
}

export async function pull(res) {
  for (const t of S.REFERENCE) {
    const rows = await ctx.cloud.select(t, { select: "*" });
    await S.put(t, rows);
    res.pulled += rows.length;
    if (t === "app_user") {                    // users removed on the server disappear here too
      const keep = new Set(rows.map((r) => r.id));
      await S.remove(t, S.all(t).filter((u) => !keep.has(u.id)).map((u) => u.id));
    }
  }
  const unsent = new Set((await S.list("outbox")).map((o) => o.row_id));
  for (const t of S.SYNCED) {
    let cursor = await S.getState(`cursor:${t}`, "");
    for (;;) {
      const params = { select: "*", order: "server_updated_at.asc", limit: "1000" };
      if (cursor) params.server_updated_at = `gt.${cursor}`;
      const rows = await ctx.cloud.select(t, params);
      const keep = rows.filter((r) => !unsent.has(r.id));
      await S.put(t, keep);
      res.pulled += keep.length;
      const stamps = rows.map((r) => r.server_updated_at).filter(Boolean).sort();
      if (stamps.length) { cursor = stamps[stamps.length - 1]; await S.setState(`cursor:${t}`, cursor); }
      if (rows.length < 1000) break;
    }
  }
}

export async function pendingCount() { return S.count("outbox"); }
export async function conflicts() { return S.list("conflicts"); }
export async function lastSync() { return S.getState("last_sync", null); }
