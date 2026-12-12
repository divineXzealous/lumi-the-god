// Counts who talks in each group (messages + last time), for .listactive / .listinactive / .kickinactive.
// Only people she SAW talking since she joined are known. Memory-light: counts only, saved every 30 seconds.
const { createStore } = require('./jsonStore');
const store = createStore('activity', { groups: {} });
let t = null;
const MAX_GROUPS = 60; const MAX_MEMBERS = 3000;
function record(jid, num) {
  if (!jid || !num) return;
  const g = (store.data.groups ||= {});
  if (!g[jid]) {
    const keys = Object.keys(g); // full: forget the group that has been quiet the longest, so new groups are still counted
    if (keys.length >= MAX_GROUPS) { const newest = (k) => Object.values(g[k]).reduce((m, v) => Math.max(m, v.last || 0), 0); delete g[keys.sort((x, y) => newest(x) - newest(y))[0]]; }
    g[jid] = {};
  }
  const m = g[jid];
  if (!m[num]) { if (Object.keys(m).length >= MAX_MEMBERS) return; m[num] = { n: 0, last: 0 }; }
  m[num].n++; m[num].last = Date.now();
  if (!t) { t = setTimeout(() => { t = null; store.save(); }, 30000); t.unref && t.unref(); }
}
const of = (jid) => (store.data.groups || {})[jid] || {};
module.exports = { record, of, init: () => store.load(), _store: store };
