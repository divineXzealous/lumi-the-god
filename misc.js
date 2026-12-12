// Keyword auto-replies and a few owner utilities.
//   .filter <word> | <reply>   when someone says the word, she sends the reply (admins/owners set it, per chat)
//   .filters  .delfilter <word>      .jid   .uptime   .stats (owner)
const settings = require('./settings');
const { createStore } = require('./jsonStore');
const { groupInfo } = require('./groupTools');
const { numberOf } = require('./jid');
const W = require('./wallet');

const store = createStore('filters', { chats: {} });
const p = () => settings.prefix();
const cool = new Map(); // chat|word -> last time, so a filter can't be used to flood
const started = Date.now();
const MAX_PER_CHAT = 40;
const span = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h ${Math.floor((s % 3600) / 60)}m`; };

async function canEdit(ctx) {
  if (ctx.isOwner) return true;
  if (!ctx.isGroup) return false;
  try { return (await groupInfo(ctx.sock, ctx.jid)).admins.has(ctx.senderNum); } catch (_) { return false; }
}

// Called for every non-command message. true = a filter answered.
async function check(ctx) {
  const f = store.data.chats[ctx.jid]; if (!f || !ctx.text || ctx.msg.key.fromMe || ctx.text.length > 300) return false;
  const t = ctx.text.toLowerCase();
  for (const [word, reply] of Object.entries(f)) {
    if (!new RegExp(`(^|[^\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u').test(t)) continue;
    const k = `${ctx.jid}|${word}`; if (Date.now() - (cool.get(k) || 0) < 20000) return false;
    cool.set(k, Date.now()); if (cool.size > 1000) cool.clear();
    await ctx.reply(reply); return true;
  }
  return false;
}

module.exports = [
  {
    name: 'filter', category: 'GROUP TOOLS', menu: ['filter <word> | <reply>'],
    run: async (ctx) => {
      if (!(await canEdit(ctx))) return ctx.reply('Only the owner, sub-owners and group admins can set filters.');
      const m = String(ctx.text || '').match(/^[^\n]*?\bfilter\b[ \t]*([\s\S]*)$/i); const raw = (m ? m[1] : ctx.argText).trim();
      const i = raw.indexOf('|'); const word = (i > 0 ? raw.slice(0, i) : '').trim().toLowerCase(); const reply = (i > 0 ? raw.slice(i + 1) : '').trim();
      if (!word || !reply || word.length > 30) return ctx.reply(`Use ${p()}filter <word> | <what I should say>\nExample: ${p()}filter rules | Read the group rules before posting.`);
      const f = (store.data.chats[ctx.jid] ||= {});
      if (!f[word] && Object.keys(f).length >= MAX_PER_CHAT) return ctx.reply('This chat has too many filters already.');
      f[word] = reply.slice(0, 1000); store.save(); return ctx.reply(`✅ When someone says "${word}", I will reply.`);
    },
  },
  {
    name: 'filters', category: 'GROUP TOOLS', menu: ['filters'],
    run: async (ctx) => { const f = Object.keys(store.data.chats[ctx.jid] || {}); return ctx.reply(f.length ? `🔎 *Filters here*\n${f.map((w) => `• ${w}`).join('\n')}` : `No filters. Add one: ${p()}filter <word> | <reply>`); },
  },
  {
    name: 'delfilter', aliases: ['unfilter'], category: 'GROUP TOOLS', menu: ['delfilter <word>'],
    run: async (ctx) => { if (!(await canEdit(ctx))) return ctx.reply('Only the owner, sub-owners and group admins can do that.'); const w = ctx.argText.toLowerCase(); const f = store.data.chats[ctx.jid] || {}; if (!f[w]) return ctx.reply(`No filter called "${w}".`); delete f[w]; store.save(); return ctx.reply('Deleted.'); },
  },
  { name: 'jid', category: 'GENERAL', menu: ['jid'], run: async (ctx) => ctx.reply(`Chat: ${ctx.jid}\nYou: ${ctx.sender}`) },
  { name: 'uptime', category: 'GENERAL', menu: ['uptime'], run: async (ctx) => ctx.reply(`⏱️ Up for ${span(Date.now() - started)}`) },
  {
    name: 'stats', category: 'OWNER', ownerOnly: true, menu: ['stats'],
    run: async (ctx) => {
      const m = process.memoryUsage(); const users = Object.keys(W._store.data.users || {}).length;
      return ctx.reply(`📊 *Stats*\n⏱️ Uptime: ${span(Date.now() - started)}\n🧠 Memory: ${Math.round(m.rss / 1048576)} MB\n💰 Coin accounts: ${users}\n🔎 Filters: ${Object.values(store.data.chats).reduce((n, c) => n + Object.keys(c).length, 0)}\n⏰ Reminders waiting: ${require('./scheduler')._store.data.reminders.length}`);
    },
  },
];
module.exports.check = check;
module.exports.init = () => store.load();
module.exports._store = store;
