// Runs things later: reminders (.remind) and timed group open/close (.closetime / .opentime).
// Saved, so they survive a restart. Checks every 15 seconds using the current WhatsApp connection.
const { createStore } = require('./jsonStore');
const log = require('./logger');

const store = createStore('schedule', { reminders: [], groupTimers: [], seq: 1 });
let sock = null; let timer = null;
const setSock = (s) => { sock = s; };

// "90", "10m", "2h", "1d", "1h30m" -> ms (null if not a duration). Bare numbers are minutes.
function parseDuration(raw) {
  const s = String(raw || '').toLowerCase().replace(/\s+/g, '');
  if (/^\d+$/.test(s)) return Math.min(Number(s), 1e6) * 60000;
  const re = /(\d+(?:\.\d+)?)(d|h|m|s)/g; let ms = 0; let used = 0; let m;
  while ((m = re.exec(s))) { ms += parseFloat(m[1]) * { d: 864e5, h: 36e5, m: 6e4, s: 1e3 }[m[2]]; used += m[0].length; }
  return used === s.length && s && ms > 0 ? Math.floor(ms) : null;
}
const human = (ms) => { const m = Math.round(ms / 60000); return m >= 1440 ? `${Math.round(m / 144) / 10} days` : m >= 60 ? `${Math.round(m / 6) / 10} hours` : m >= 1 ? `${m} min` : `${Math.round(ms / 1000)} sec`; };

function addReminder(r) { const d = store.data; r.id = d.seq++; d.reminders.push(r); store.save(); return r.id; }
function addGroupTimer(t) { const d = store.data; d.groupTimers = d.groupTimers.filter((x) => x.jid !== t.jid); d.groupTimers.push(t); store.save(); }

async function tick() {
  if (!sock) return;
  const d = store.data; const now = Date.now(); let changed = false;
  for (const r of d.reminders.filter((x) => x.at <= now)) {
    d.reminders = d.reminders.filter((x) => x !== r); changed = true;
    try { await sock.sendMessage(r.jid, { text: `⏰ @${r.num}, reminder: ${r.text}`, mentions: [r.who] }); } catch (e) { log.warn('Reminder failed:', e.message); }
  }
  for (const t of d.groupTimers.filter((x) => x.at <= now)) {
    d.groupTimers = d.groupTimers.filter((x) => x !== t); changed = true;
    try { await sock.groupSettingUpdate(t.jid, t.mode); await sock.sendMessage(t.jid, { text: t.mode === 'announcement' ? '🔒 Time is up. The group is closed for members.' : '🔓 Time is up. The group is open again.' }); } catch (e) { log.warn('Group timer failed:', e.message); }
  }
  if (changed) store.save();
}
function start() {
  if (timer) return;
  timer = setInterval(() => { tick().catch((e) => log.warn('Scheduler error:', e.message)); }, 15000);
  timer.unref && timer.unref();
}
module.exports = { setSock, parseDuration, human, addReminder, addGroupTimer, tick, init: async () => { await store.load(); start(); }, _store: store };
