// Coins for the economy and the quiz games. One account per phone number, created on first use.
// Every amount is a whole number, never negative, and capped, so nothing can overflow or go NaN.
const { createStore } = require('./jsonStore');

const store = createStore('economy', { users: {} });
const CAP = 1e12;
const MAX_USERS = 20000;

const num = (v) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? n : 0; };
function acct(id) {
  const users = (store.data.users ||= {});
  let a = users[id];
  if (!a) {
    if (Object.keys(users).length >= MAX_USERS) throw new Error('economy full');
    a = users[id] = { coins: 0, bank: 0, inv: {}, cd: {}, streak: 0, lastDaily: 0, won: 0, lost: 0 };
  }
  a.coins = Math.min(CAP, Math.max(0, num(a.coins))); a.bank = Math.min(CAP, Math.max(0, num(a.bank)));
  a.inv ||= {}; a.cd ||= {};
  return a;
}
const give = (id, n) => { const a = acct(id); a.coins = Math.min(CAP, a.coins + Math.max(0, num(n))); store.save(); return a.coins; };
const take = (id, n) => { const a = acct(id); const t = Math.min(a.coins, Math.max(0, num(n))); a.coins -= t; store.save(); return t; };
// true if cooling down (and says how long), else starts the cooldown
function cooldown(id, key, ms) {
  const a = acct(id); const left = (a.cd[key] || 0) + ms - Date.now();
  if (left > 0) return left;
  a.cd[key] = Date.now(); store.save(); return 0;
}
const wait = (ms) => { const s = Math.ceil(ms / 1000); return s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`; };
const fmt = (n) => Number(n).toLocaleString('en-US');
// "100", "1k", "2.5m", "all", "half" -> whole number or null
function amount(raw, max) {
  const s = String(raw || '').toLowerCase().replace(/,/g, '').trim();
  if (s === 'all' || s === 'max') return max;
  if (s === 'half') return Math.floor(max / 2);
  const m = s.match(/^(\d+(?:\.\d+)?)([kmb]?)$/); if (!m) return null;
  const n = Math.floor(parseFloat(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[m[2]] || 1));
  return Number.isFinite(n) && n > 0 ? Math.min(n, CAP) : null;
}
module.exports = { acct, give, take, cooldown, wait, fmt, amount, init: () => store.load(), _store: store };
