globalThis.window = globalThis;
// Firebase falso, em memória (banco + login), para testar a página.
const DB = (globalThis.__DB ||= JSON.parse(process.env.DB_FALSO ? (await import("node:fs")).readFileSync(process.env.DB_FALSO, "utf8") : "{}"));
const USERS = (globalThis.__USERS ||= { "claude@rede2b.app": "senha-teste-123" });
const listeners = [];
const getPath = (p) => p.split('/').filter(Boolean).reduce((o, k) => (o == null ? undefined : o[k]), DB);
const clone = (v) => v === undefined ? null : JSON.parse(JSON.stringify(v));
const resolver = (v) => {
  if (v && typeof v === 'object') {
    if (v['.sv'] === 'timestamp') return Date.now();
    const o = Array.isArray(v) ? [] : {};
    for (const k of Object.keys(v)) { const r = resolver(v[k]); if (r !== null && r !== undefined) o[k] = r; }
    return o;
  }
  return v;
};
function setPath(p, v) {
  const ks = p.split('/').filter(Boolean); let o = DB;
  for (let i = 0; i < ks.length - 1; i++) { if (o[ks[i]] == null || typeof o[ks[i]] !== 'object') o[ks[i]] = {}; o = o[ks[i]]; }
  if (v === null || v === undefined) delete o[ks.at(-1)]; else o[ks.at(-1)] = clone(resolver(v));
}
function avaliar(q) {
  let v = clone(getPath(q.path));
  if (v && typeof v === 'object' && (q.cons.length || q.child)) {
    let ks = Object.keys(v);
    const chave = (k) => q.child ? v[k]?.[q.child] : k;
    for (const c of q.cons) {
      if (c.t === 'eq') ks = ks.filter(k => chave(k) === c.v);
      if (c.t === 'sa') ks = ks.filter(k => chave(k) != null && chave(k) >= c.v);
      if (c.t === 'ea') ks = ks.filter(k => chave(k) != null && chave(k) <= c.v);
    }
    ks.sort((a, b) => (chave(a) > chave(b) ? 1 : chave(a) < chave(b) ? -1 : 0));
    const lim = q.cons.find(c => c.t === 'ltl'); if (lim) ks = ks.slice(-lim.n);
    const r = {}; ks.forEach(k => r[k] = v[k]);
    v = ks.length ? r : null;
  }
  return { val: () => v, exists: () => v != null, key: q.path.split('/').filter(Boolean).at(-1) || null };
}
const avisar = () => listeners.forEach(l => l.cb(avaliar(l.q)));
let seq = 0;
export const initializeApp = (_c, nome) => ({ nome });
export const deleteApp = async () => {};
export const getDatabase = () => ({});
export const ref = (_db, path = '') => ({ path, cons: [], key: path.split('/').filter(Boolean).at(-1) || null });
export const orderByChild = (c) => ({ t: 'obc', c });
export const orderByKey = () => ({ t: 'obk' });
export const equalTo = (v) => ({ t: 'eq', v });
export const startAt = (v) => ({ t: 'sa', v });
export const endAt = (v) => ({ t: 'ea', v });
export const limitToLast = (n) => ({ t: 'ltl', n });
export const serverTimestamp = () => ({ '.sv': 'timestamp' });
export function query(r, ...cs) {
  const q = { path: r.path, cons: [] };
  for (const c of cs) { if (c.t === 'obc') q.child = c.c; else if (c.t !== 'obk') q.cons.push(c); }
  return q;
}
export async function set(r, v) { setPath(r.path, v); avisar(); }
export async function update(r, obj) { for (const [k, v] of Object.entries(obj)) setPath((r.path ? r.path + '/' : '') + k, v); avisar(); }
export function push(r, v) {
  const key = '-N' + (Date.now().toString(36) + (++seq).toString(36).padStart(4, '0'));
  const nr = ref(null, r.path + '/' + key);
  if (v !== undefined) setPath(nr.path, v), avisar();
  return nr;
}
export async function get(r) { return avaliar(r); }
export function onValue(r, cb) {
  const l = { q: r, cb }; listeners.push(l); setTimeout(() => cb(avaliar(r)), 0);
  return () => { const i = listeners.indexOf(l); if (i >= 0) listeners.splice(i, 1); };
}
// login
let authCb = null;
const auth = { currentUser: null };
export const getAuth = () => auth;
export const setPersistence = async () => {};
export const browserSessionPersistence = {};
export const inMemoryPersistence = {};
export const initializeAuth = () => ({ secundario: true, currentUser: null });
export async function signInWithEmailAndPassword(_a, email, senha) {
  if (USERS[email] !== senha) { const e = new Error('bad'); e.code = 'auth/invalid-credential'; throw e; }
  auth.currentUser = { email }; authCb && authCb(auth.currentUser);
}
export async function signOut(a) { if (a && a.secundario) { a.currentUser = null; return; } auth.currentUser = null; authCb && authCb(null); }
export function onAuthStateChanged(_a, cb) { authCb = cb; setTimeout(() => cb(auth.currentUser), 0); }
export async function createUserWithEmailAndPassword(a, email, senha) {
  if (USERS[email]) { const e = new Error('existe'); e.code = 'auth/email-already-in-use'; throw e; }
  if (String(senha).length < 6) { const e = new Error('fraca'); e.code = 'auth/weak-password'; throw e; }
  USERS[email] = senha; a.currentUser = { email };
}
export async function updatePassword(u, nova) { USERS[u.email] = nova; }
