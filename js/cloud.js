// Supabase REST + Auth with plain fetch (same calls as the desktop app's cloud.py).
// The publishable key is safe to ship: every row is protected by sign-in and row-level security.
export const SERVER = {
  url: "https://czswfeqihlhualzlhrvp.supabase.co",
  key: "sb_publishable_qqQUjeoNRseL40QKHv651g_EEs37au3",
};

export class Offline extends Error {}
export class CloudError extends Error {
  constructor(msg, status, code) { super(msg); this.status = status; this.code = code; }
}

/** refused change kind, like sync.classify() on the desktop */
export function classify(e) {
  const m = `${e.message || ""} ${e.code || ""}`;
  if (m.includes("CPC_SMD_CONFLICT") || e.code === "P0002") return "conflict";
  if (m.includes("CPC_SMD_LOCKED") || e.code === "P0001") return "locked";
  if (m.includes("CPC_SMD_DENIED") || e.code === "P0003" || e.code === "42501" || e.status === 403) return "denied";
  return "error";
}

const SESSION_KEY = "cpc_smd_session";

export class Cloud {
  constructor(fetchFn = (...a) => fetch(...a)) {
    this.fetch = fetchFn;
    try { this.session = JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch { this.session = null; }
  }

  async _call(method, path, { params, body, headers = {}, auth = true } = {}) {
    const q = params ? "?" + new URLSearchParams(params).toString() : "";
    const h = { apikey: SERVER.key, "Content-Type": "application/json", ...headers };
    if (auth) h.Authorization = `Bearer ${this.session.access_token}`;
    let r;
    try {
      r = await this.fetch(`${SERVER.url}${path}${q}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
    } catch (e) {
      throw new Offline("No connection");
    }
    const text = await r.text();
    let d = null;
    try { d = text ? JSON.parse(text) : null; } catch { d = text; }
    return [r.status, d];
  }

  _save(d) {
    this.session = { user_id: d.user.id, email: d.user.email || "", access_token: d.access_token,
                     refresh_token: d.refresh_token, expires_at: Date.now() + (Number(d.expires_in || 3600) - 60) * 1000 };
    localStorage.setItem(SESSION_KEY, JSON.stringify(this.session));
    return this.session;
  }

  forget() {
    this.session = null;
    localStorage.removeItem(SESSION_KEY);
  }

  async signIn(email, password) {
    const [st, d] = await this._call("POST", "/auth/v1/token", { params: { grant_type: "password" },
      body: { email, password }, auth: false });
    if (st !== 200) throw new CloudError(st === 400 || st === 401 ? "Wrong email or password." : (d?.msg || "Sign-in failed."), st);
    return this._save(d);
  }

  async refresh() {
    if (!this.session?.refresh_token) throw new CloudError("Sign in again while online.", 401);
    const [st, d] = await this._call("POST", "/auth/v1/token", { params: { grant_type: "refresh_token" },
      body: { refresh_token: this.session.refresh_token }, auth: false });
    if (st !== 200) throw new CloudError("Session expired – sign in again while online.", st);
    return this._save(d);
  }

  async ensure() {
    if (!this.session) throw new CloudError("Not signed in.", 401);
    if (!this.session.access_token || Date.now() >= this.session.expires_at) await this.refresh();
  }

  async select(table, params) {
    await this.ensure();
    const [st, d] = await this._call("GET", `/rest/v1/${table}`, { params });
    if (st !== 200) throw err(st, d);
    return d || [];
  }

  async upsert(table, rows, onConflict = "id", ignoreDuplicates = false) {
    await this.ensure();
    const pref = ignoreDuplicates ? "resolution=ignore-duplicates" : "resolution=merge-duplicates";
    const [st, d] = await this._call("POST", `/rest/v1/${table}`, { params: { on_conflict: onConflict },
      body: rows, headers: { Prefer: `${pref},return=minimal` } });
    if (![200, 201, 204].includes(st)) throw err(st, d);
  }

  /** delete the rows of `table` where `col` equals `value` (the server's own rules still decide whether it may go) */
  async del(table, col, value) {
    return this._call("DELETE", `/rest/v1/${table}`, { params: { [col]: `eq.${value}` } });
  }

  async rpc(fn, args = {}) {
    await this.ensure();
    const [st, d] = await this._call("POST", `/rest/v1/rpc/${fn}`, { body: args });
    if (st !== 200 && st !== 204) throw err(st, d);
    return d;
  }

  /** users are added / changed only through the server's manage-users function (same as the desktop) */
  async manageUsers(body) {
    await this.ensure();
    const [st, d] = await this._call("POST", "/functions/v1/manage-users", { body });
    if (st !== 200) throw new CloudError((d && (d.error || d.message)) || `Server error ${st}`, st);
    return d;
  }

  async changePassword(pw) {
    await this.ensure();
    const [st, d] = await this._call("PUT", "/auth/v1/user", { body: { password: pw } });
    if (st !== 200) throw new CloudError(d?.msg || "Password change failed.", st);
    await this.rpc("password_changed");
  }
}

function err(st, d) {
  const msg = (d && (d.message || d.msg || d.error)) || `Server error ${st}`;
  return new CloudError(msg, st, d && d.code);
}

// ---- offline sign-in: a salted PBKDF2 hash of the password, never the password itself
const OFFLINE_KEY = "cpc_smd_offline";

async function pbkdf2(password, saltB64) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const salt = Uint8Array.from(atob(saltB64), (c) => c.charCodeAt(0));
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 150000 }, key, 256);
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}

export async function rememberOffline(email, password, user) {
  const salt = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  const rec = { email: email.toLowerCase(), salt, hash: await pbkdf2(password, salt), user_id: user.id };
  localStorage.setItem(OFFLINE_KEY, JSON.stringify(rec));
}

export async function offlineCheck(email, password) {
  let rec;
  try { rec = JSON.parse(localStorage.getItem(OFFLINE_KEY) || "null"); } catch { rec = null; }
  if (!rec || rec.email !== email.toLowerCase()) return null;
  return (await pbkdf2(password, rec.salt)) === rec.hash ? rec.user_id : null;
}

export function offlineUser() {
  try { return JSON.parse(localStorage.getItem(OFFLINE_KEY) || "null"); } catch { return null; }
}
export function forgetOffline() { localStorage.removeItem(OFFLINE_KEY); }
