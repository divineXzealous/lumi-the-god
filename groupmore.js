// More group tools. Admins and owners run them; she needs to be a group admin for anything that changes the group.
//   .tagadmin  .warn @user [reason]  .checkwarn @user  .resetwarn @user  .setwarn <n>
//   .closetime <time>  .opentime <time>  (close/open now, and flip back automatically)
//   .approvejoin on|off  .listrequests  .approveall  .disapproveall   .invite <number>   .gjid
//   .delete (reply)  .exit  .join <link> (owner)   .rules  .setrules <text>   .groupstats
//   .listactive  .listinactive [days]  .kickinactive <days> confirm   .kickall confirm
const settings = require('./settings');
const log = require('./logger');
const { numberOf } = require('./jid');
const { groupInfo } = require('./groupTools');
const { createStore } = require('./jsonStore');
const scheduler = require('./scheduler');
const activity = require('./activity');

const store = createStore('groupmore', { warns: {}, limit: {}, rules: {} });
const p = () => settings.prefix();
const idsOf = (x) => [x.id, x.lid, x.phoneNumber, x.jid].filter(Boolean).map(numberOf);
const targets = (ctx) => [...new Set((ctx.taggedJids && ctx.taggedJids.length ? ctx.taggedJids : ctx.mentioned && ctx.mentioned.length ? ctx.mentioned : (ctx.ctxInfo && ctx.ctxInfo.participant ? [ctx.ctxInfo.participant] : [])))];
const limitOf = (jid) => store.data.limit[jid] || 3;

// who may run it. Returns group info or null (and says why).
async function guard(ctx, { botAdmin = false } = {}) {
  if (!ctx.isGroup) { await ctx.reply('Groups only.'); return null; }
  const info = await groupInfo(ctx.sock, ctx.jid);
  if (!ctx.isOwner && !info.admins.has(ctx.senderNum)) { await ctx.reply('Admins only.'); return null; }
  if (botAdmin && !info.botIsAdmin) { await ctx.reply('Make me an admin first.'); return null; }
  return info;
}
const isProtected = (info, ctx, id) => info.admins.has(id) || info.botNumbers.includes(id) || settings.isOwner(id);
// every member as { jid, ids[] }
const members = (info) => info.meta.participants.map((x) => ({ jid: x.id, ids: idsOf(x), admin: Boolean(x.admin) }));
async function removeMany(ctx, jids) {
  let ok = 0;
  for (let i = 0; i < jids.length; i += 5) {
    try { const r = await ctx.sock.groupParticipantsUpdate(ctx.jid, jids.slice(i, i + 5), 'remove'); ok += (r || []).filter((x) => String(x.status) === '200').length || (r ? 0 : jids.slice(i, i + 5).length); } catch (e) { log.warn('Remove failed:', e.message); }
    await new Promise((r) => setTimeout(r, 1200));
  }
  return ok;
}
const days = (raw) => { const n = parseFloat(raw); return Number.isFinite(n) && n > 0 && n <= 365 ? n : null; };

module.exports = [
  {
    name: 'tagadmin', aliases: ['admintag', 'tagadmins'], category: 'GROUP TOOLS', menu: ['tagadmin'],
    run: async (ctx) => {
      if (!ctx.isGroup) return ctx.reply('Groups only.');
      const info = await groupInfo(ctx.sock, ctx.jid); const adm = info.meta.participants.filter((x) => x.admin).map((x) => x.id);
      if (!adm.length) return ctx.reply('No admins found.');
      return ctx.reply(`📣 *Admins*${ctx.argText ? `: ${ctx.argText.slice(0, 300)}` : ''}\n${adm.map((j) => `@${numberOf(j)}`).join(' ')}`, { mentions: adm });
    },
  },
  {
    name: 'warn', category: 'GROUP TOOLS', menu: ['warn @user [reason]'],
    run: async (ctx) => {
      const info = await guard(ctx); if (!info) return undefined;
      const t = targets(ctx)[0]; if (!t) return ctx.reply(`Use ${p()}warn @user [reason]`);
      const id = numberOf(t); if (isProtected(info, ctx, id)) return ctx.reply("I can't warn an admin, an owner or myself.");
      const w = (store.data.warns[ctx.jid] ||= {}); w[id] = (w[id] || 0) + 1; const lim = limitOf(ctx.jid);
      const reason = ctx.args.filter((x) => !x.startsWith('@')).join(' ').slice(0, 150);
      if (w[id] >= lim) {
        delete w[id]; store.save();
        if (info.botIsAdmin) { const ok = await removeMany(ctx, [t]); return ctx.reply(ok ? `🚫 @${id} reached ${lim} warnings and was removed.` : `⚠️ @${id} reached ${lim} warnings but I couldn't remove them.`, { mentions: [t] }); }
        return ctx.reply(`⚠️ @${id} reached ${lim} warnings. Make me an admin and I will remove people automatically.`, { mentions: [t] });
      }
      store.save();
      return ctx.reply(`⚠️ @${id} has been warned (${w[id]}/${lim}).${reason ? `\nReason: ${reason}` : ''}`, { mentions: [t] });
    },
  },
  {
    name: 'checkwarn', aliases: ['warns'], category: 'GROUP TOOLS', menu: ['checkwarn @user'],
    run: async (ctx) => {
      if (!ctx.isGroup) return ctx.reply('Groups only.');
      const t = targets(ctx)[0] || ctx.sender; const id = numberOf(t);
      return ctx.reply(`⚠️ @${id} has ${(store.data.warns[ctx.jid] || {})[id] || 0}/${limitOf(ctx.jid)} warnings.`, { mentions: [t] });
    },
  },
  {
    name: 'resetwarn', category: 'GROUP TOOLS', menu: ['resetwarn @user'],
    run: async (ctx) => { const info = await guard(ctx); if (!info) return undefined; const t = targets(ctx)[0]; if (!t) return ctx.reply(`Use ${p()}resetwarn @user`); delete (store.data.warns[ctx.jid] || {})[numberOf(t)]; store.save(); return ctx.reply(`✅ Cleared @${numberOf(t)}'s warnings.`, { mentions: [t] }); },
  },
  {
    name: 'setwarn', category: 'GROUP TOOLS', menu: ['setwarn <number>'],
    run: async (ctx) => { const info = await guard(ctx); if (!info) return undefined; const n = parseInt(ctx.args[0], 10); if (!Number.isInteger(n) || n < 1 || n > 20) return ctx.reply(`Use ${p()}setwarn <1 to 20>. It is ${limitOf(ctx.jid)} now.`); store.data.limit[ctx.jid] = n; store.save(); return ctx.reply(`✅ People are removed after ${n} warnings.`); },
  },
  {
    name: 'closetime', category: 'GROUP TOOLS', menu: ['closetime <time>'],
    run: async (ctx) => {
      const info = await guard(ctx, { botAdmin: true }); if (!info) return undefined;
      const ms = scheduler.parseDuration(ctx.args[0]); if (!ms || ms < 30000 || ms > 7 * 86400000) return ctx.reply(`Use ${p()}closetime <time>, like 30m or 2h (30 seconds to 7 days).`);
      await ctx.sock.groupSettingUpdate(ctx.jid, 'announcement'); scheduler.addGroupTimer({ jid: ctx.jid, mode: 'not_announcement', at: Date.now() + ms });
      return ctx.reply(`🔒 Group closed. It opens again in ${scheduler.human(ms)}.`);
    },
  },
  {
    name: 'opentime', category: 'GROUP TOOLS', menu: ['opentime <time>'],
    run: async (ctx) => {
      const info = await guard(ctx, { botAdmin: true }); if (!info) return undefined;
      const ms = scheduler.parseDuration(ctx.args[0]); if (!ms || ms < 30000 || ms > 7 * 86400000) return ctx.reply(`Use ${p()}opentime <time>, like 30m or 2h (30 seconds to 7 days).`);
      await ctx.sock.groupSettingUpdate(ctx.jid, 'not_announcement'); scheduler.addGroupTimer({ jid: ctx.jid, mode: 'announcement', at: Date.now() + ms });
      return ctx.reply(`🔓 Group open. It closes again in ${scheduler.human(ms)}.`);
    },
  },
  {
    name: 'approvejoin', category: 'GROUP TOOLS', menu: ['approvejoin on', 'approvejoin off'],
    run: async (ctx) => {
      const info = await guard(ctx, { botAdmin: true }); if (!info) return undefined;
      const a = (ctx.args[0] || '').toLowerCase(); if (!['on', 'off'].includes(a)) return ctx.reply(`Use ${p()}approvejoin on | off`);
      await ctx.sock.groupJoinApprovalMode(ctx.jid, a); return ctx.reply(`Join approval is ${a}.`);
    },
  },
  {
    name: 'listrequests', aliases: ['requests'], category: 'GROUP TOOLS', menu: ['listrequests'],
    run: async (ctx) => {
      const info = await guard(ctx, { botAdmin: true }); if (!info) return undefined;
      const r = await ctx.sock.groupRequestParticipantsList(ctx.jid);
      if (!r || !r.length) return ctx.reply('No join requests.');
      return ctx.reply(`📨 *Join requests (${r.length})*\n${r.slice(0, 40).map((x) => `• +${numberOf(x.phone_number || x.jid)}`).join('\n')}\n\n${p()}approveall or ${p()}disapproveall`);
    },
  },
  {
    name: 'approveall', category: 'GROUP TOOLS', menu: ['approveall'],
    run: async (ctx) => { const info = await guard(ctx, { botAdmin: true }); if (!info) return undefined; const r = await ctx.sock.groupRequestParticipantsList(ctx.jid); if (!r || !r.length) return ctx.reply('No join requests.'); await ctx.sock.groupRequestParticipantsUpdate(ctx.jid, r.map((x) => x.jid), 'approve'); return ctx.reply(`✅ Approved ${r.length}.`); },
  },
  {
    name: 'disapproveall', aliases: ['rejectall'], category: 'GROUP TOOLS', menu: ['disapproveall'],
    run: async (ctx) => { const info = await guard(ctx, { botAdmin: true }); if (!info) return undefined; const r = await ctx.sock.groupRequestParticipantsList(ctx.jid); if (!r || !r.length) return ctx.reply('No join requests.'); await ctx.sock.groupRequestParticipantsUpdate(ctx.jid, r.map((x) => x.jid), 'reject'); return ctx.reply(`🚫 Rejected ${r.length}.`); },
  },
  {
    name: 'invite', category: 'GROUP TOOLS', menu: ['invite <number>'],
    run: async (ctx) => {
      const info = await guard(ctx, { botAdmin: true }); if (!info) return undefined;
      const n = (ctx.args[0] || '').replace(/\D/g, ''); if (n.length < 8 || n.length > 15) return ctx.reply(`Use ${p()}invite <number with country code>`);
      const code = await ctx.sock.groupInviteCode(ctx.jid);
      await ctx.sock.sendMessage(`${n}@s.whatsapp.net`, { text: `You have been invited to join *${info.meta.subject}*:\nhttps://chat.whatsapp.com/${code}` });
      return ctx.reply(`📨 Invite sent to +${n}.`);
    },
  },
  { name: 'gjid', category: 'GROUP TOOLS', menu: ['gjid'], run: async (ctx) => (ctx.isGroup ? ctx.reply(ctx.jid) : ctx.reply('Groups only.')) },
  {
    name: 'delete', aliases: ['del'], category: 'GROUP TOOLS', menu: ['delete'],
    run: async (ctx) => {
      const ci = ctx.ctxInfo; if (!ci || !ci.stanzaId) return ctx.reply(`Reply to the message with ${p()}delete`);
      const mine = ctx.isLumiMessage(ci.stanzaId, ci.participant);
      if (ctx.isGroup && !ctx.isOwner) { const info = await groupInfo(ctx.sock, ctx.jid); if (!info.admins.has(ctx.senderNum)) return ctx.reply('Admins only.'); }
      else if (!ctx.isGroup && !mine) return ctx.reply('I can only delete my own messages here.');
      if (!mine && ctx.isGroup) { const info = await groupInfo(ctx.sock, ctx.jid); if (!info.botIsAdmin) return ctx.reply("Make me an admin first, or I can only delete my own messages."); }
      await ctx.sock.sendMessage(ctx.jid, { delete: { remoteJid: ctx.jid, id: ci.stanzaId, participant: ci.participant, fromMe: mine } });
      await ctx.sock.sendMessage(ctx.jid, { delete: ctx.msg.key }).catch(() => {});
      return undefined;
    },
  },
  {
    name: 'exit', aliases: ['leavegc', 'leavegroup'], category: 'GROUP TOOLS', menu: ['exit'],
    run: async (ctx) => { const info = await guard(ctx); if (!info) return undefined; await ctx.reply('Bye everyone. 👋'); await ctx.sock.groupLeave(ctx.jid); return undefined; },
  },
  {
    name: 'join', category: 'OWNER', ownerOnly: true, menu: ['join <group link>'],
    run: async (ctx) => {
      const m = String(ctx.argText).match(/chat\.whatsapp\.com\/([A-Za-z0-9]{10,})/); if (!m) return ctx.reply(`Use ${p()}join <group invite link>`);
      await ctx.sock.groupAcceptInvite(m[1]); return ctx.reply('✅ Joined.');
    },
  },
  { name: 'rules', category: 'GROUP TOOLS', menu: ['rules'], run: async (ctx) => { if (!ctx.isGroup) return ctx.reply('Groups only.'); const r = store.data.rules[ctx.jid]; return ctx.reply(r ? `📜 *Group rules*\n\n${r}` : `No rules set yet. Admins: ${p()}setrules <text>`); } },
  {
    name: 'setrules', category: 'GROUP TOOLS', menu: ['setrules <text>'],
    run: async (ctx) => {
      const info = await guard(ctx); if (!info) return undefined;
      const m = String(ctx.text || '').match(/^[^\n]*?\bsetrules\b[ \t]*([\s\S]*)$/i); const t = (m ? m[1] : ctx.argText).trim();
      if (!t) return ctx.reply(`Use ${p()}setrules <the rules>`); if (/^(off|clear|none)$/i.test(t)) { delete store.data.rules[ctx.jid]; store.save(); return ctx.reply('Rules cleared.'); }
      store.data.rules[ctx.jid] = t.slice(0, 2000); store.save(); return ctx.reply(`✅ Rules saved. Everyone can read them with ${p()}rules`);
    },
  },
  {
    name: 'groupstats', aliases: ['gstats'], category: 'GROUP TOOLS', menu: ['groupstats'],
    run: async (ctx) => {
      if (!ctx.isGroup) return ctx.reply('Groups only.');
      const info = await groupInfo(ctx.sock, ctx.jid); const act = activity.of(ctx.jid);
      const top = Object.entries(act).sort((a, b) => b[1].n - a[1].n).slice(0, 5);
      return ctx.reply(`📊 *${info.meta.subject}*\n👥 Members: ${info.meta.participants.length}\n👑 Admins: ${info.meta.participants.filter((x) => x.admin).length}\n${top.length ? `\n🔥 *Most active (since I joined)*\n${top.map(([n, v], i) => `${i + 1}. @${n}: ${v.n} messages`).join('\n')}` : ''}`, { mentions: top.map(([n]) => `${n}@s.whatsapp.net`) });
    },
  },
  {
    name: 'listactive', category: 'GROUP TOOLS', menu: ['listactive'],
    run: async (ctx) => {
      if (!ctx.isGroup) return ctx.reply('Groups only.');
      const info = await groupInfo(ctx.sock, ctx.jid); const act = activity.of(ctx.jid);
      const rows = members(info).map((m) => ({ m, v: m.ids.map((i) => act[i]).find(Boolean) })).filter((r) => r.v).sort((a, b) => b.v.n - a.v.n).slice(0, 20);
      if (!rows.length) return ctx.reply("I haven't seen anyone talk yet. I only count messages from after I joined.");
      return ctx.reply(`🔥 *Active members*\n${rows.map((r, i) => `${i + 1}. @${numberOf(r.m.jid)}: ${r.v.n}`).join('\n')}`, { mentions: rows.map((r) => r.m.jid) });
    },
  },
  {
    name: 'listinactive', category: 'GROUP TOOLS', menu: ['listinactive [days]'],
    run: async (ctx) => {
      const info = await guard(ctx); if (!info) return undefined;
      const d = days(ctx.args[0]) || 7; const act = activity.of(ctx.jid); const cut = Date.now() - d * 86400000;
      const rows = members(info).filter((m) => !m.admin && !m.ids.some((i) => info.botNumbers.includes(i)) && !m.ids.some((i) => (act[i] || { last: 0 }).last > cut));
      if (!rows.length) return ctx.reply(`Everyone talked in the last ${d} days.`);
      return ctx.reply(`😴 *Quiet for ${d}+ days (${rows.length})*\n_I can only count messages from after I joined._\n${rows.slice(0, 40).map((m) => `• @${numberOf(m.jid)}`).join('\n')}${rows.length > 40 ? `\n…and ${rows.length - 40} more` : ''}`, { mentions: rows.slice(0, 40).map((m) => m.jid) });
    },
  },
  {
    name: 'kickinactive', category: 'GROUP TOOLS', menu: ['kickinactive <days> confirm'],
    run: async (ctx) => {
      const info = await guard(ctx, { botAdmin: true }); if (!info) return undefined;
      const d = days(ctx.args[0]); if (!d || (ctx.args[1] || '').toLowerCase() !== 'confirm') return ctx.reply(`This removes everyone who hasn't talked for that many days (counting only since I joined).\nSee who first: ${p()}listinactive <days>\nThen: ${p()}kickinactive <days> confirm`);
      if (d < 3) return ctx.reply('Use at least 3 days.');
      const act = activity.of(ctx.jid); const cut = Date.now() - d * 86400000;
      const rows = members(info).filter((m) => !m.admin && !m.ids.some((i) => info.botNumbers.includes(i) || settings.isOwner(i)) && !m.ids.some((i) => (act[i] || { last: 0 }).last > cut));
      if (!rows.length) return ctx.reply('Nobody to remove.');
      const ok = await removeMany(ctx, rows.map((m) => m.jid)); return ctx.reply(`🧹 Removed ${ok} quiet member${ok === 1 ? '' : 's'}.`);
    },
  },
  {
    name: 'kickall', category: 'GROUP TOOLS', menu: ['kickall confirm'],
    run: async (ctx) => {
      const info = await guard(ctx, { botAdmin: true }); if (!info) return undefined;
      if ((ctx.args[0] || '').toLowerCase() !== 'confirm') return ctx.reply(`⚠️ This removes EVERY non-admin from the group.\nIf you are sure: ${p()}kickall confirm`);
      const rows = members(info).filter((m) => !m.admin && !m.ids.some((i) => info.botNumbers.includes(i) || settings.isOwner(i)));
      if (!rows.length) return ctx.reply('Only admins are left.');
      await ctx.reply(`Removing ${rows.length} people…`); const ok = await removeMany(ctx, rows.map((m) => m.jid)); return ctx.reply(`Done. Removed ${ok}.`);
    },
  },
];
module.exports.init = () => store.load();
module.exports._store = store;
