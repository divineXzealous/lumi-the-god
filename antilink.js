// Anti-link: Lumi deletes every link sent in a group where it is switched on.
//   .antilink on        delete links, warn the sender, and remove them on the 3rd strike (.antilink limit <n> changes 3)
//   .antilink silent    delete links only: no warnings, no removals
//   .antilink off       let links through again                      .antilink          show the current state here
// Group admins and owners can switch it and are never touched. She must be a group admin herself, because
// WhatsApp only lets admins delete other people's messages (if she isn't, she says so once and doesn't pretend).
// ANTILINK_DEFAULT=on switches it on in every group that hasn't been set (default off).
const settings = require('./settings');
const log = require('./logger');
const { numberOf } = require('./jid');
const { groupInfo } = require('./groupTools');
const { createStore } = require('./jsonStore');
const { getText, unwrap } = require('./helpers');

const store = createStore('antilink', { groups: {}, strikes: {}, limits: {} });
const limitOf = (jid) => (store.data.limits || {})[jid] || Number(process.env.ANTILINK_STRIKES) || 3;
const TLDS = 'com|net|org|io|me|co|ng|xyz|info|link|ly|gg|app|dev|tv|cc|to|in|uk|us|biz|site|online|shop|store|live|club|top|vip|ru|de|fr|es|br|za|gh|ke|click|page|pro|ai|fun|cloud|tech|world|win|bid|icu';
const LINK = new RegExp(`(?:https?:\\/\\/|www\\.|wa\\.me\\/|chat\\.whatsapp\\.com\\/|t\\.me\\/)\\S+|\\b[a-z0-9][a-z0-9-]*(?:\\.[a-z0-9-]+)*\\.(?:${TLDS})\\b(?:\\/\\S*)?`, 'i');
const noticeAt = new Map(); // group -> last "no links" notice
const adminWarnAt = new Map(); // group -> last "make me admin" warning

// All the text a message could hold a link in: body, caption, and the link preview's own address.
function textsOf(msg) {
  const m = unwrap(msg.message) || {};
  const ext = m.extendedTextMessage || {};
  return [getText(m), ext.matchedText, ext.canonicalUrl, ext.title, m.documentMessage && m.documentMessage.caption, m.buttonsResponseMessage && m.buttonsResponseMessage.selectedDisplayText]
    .filter(Boolean).join(' ');
}
const hasLink = (msg) => LINK.test(textsOf(msg).replace(/[​-‍⁠﻿]/g, '')); // zero-width tricks don't hide it

const defaultMode = () => (/^(on|1|true|yes)$/i.test(process.env.ANTILINK_DEFAULT || '') ? 'on' : 'off');
const modeOf = (jid) => (store.data.groups[jid] || defaultMode());
const senderIds = (msg) => [...new Set([msg.key.participant, msg.key.participantAlt, msg.key.participantPn].filter(Boolean).map(numberOf))];

// Mode "on": every deleted link is a strike. Strike 1 and 2 get a warning, strike 3 gets the person removed (she is an admin here, since the delete worked).
async function strike(ctx) {
  const who = ctx.msg.key.participant || `${ctx.senderNum}@s.whatsapp.net`; const tag = `@${numberOf(who)}`;
  const all = (store.data.strikes ||= {}); const g = (all[ctx.jid] ||= {}); const lim = limitOf(ctx.jid);
  g[ctx.senderNum] = (g[ctx.senderNum] || 0) + 1; const n = g[ctx.senderNum];
  if (Object.keys(g).length > 500) for (const k of Object.keys(g).slice(0, 100)) delete g[k];
  try {
    if (n < lim) { store.save(); await ctx.sock.sendMessage(ctx.jid, { text: `⚠️ No links in here, ${tag}. Warning ${n}/${lim}. At ${lim} you are removed.`, mentions: [who] }); return; }
    delete g[ctx.senderNum]; store.save();
    try {
      await ctx.sock.groupParticipantsUpdate(ctx.jid, [who], 'remove');
      await ctx.sock.sendMessage(ctx.jid, { text: `🚫 ${tag} sent links ${lim} times and has been removed.`, mentions: [who] });
    } catch (e) {
      log.warn('Anti-link kick failed:', e.message);
      await ctx.sock.sendMessage(ctx.jid, { text: `⚠️ ${tag} reached ${lim} link warnings but I couldn't remove them.`, mentions: [who] }).catch(() => {});
    }
  } catch (e) { log.warn('Anti-link warning failed:', e.message); }
}

// Called for every group message. true = it was a link and it has been dealt with (nothing else should run for it).
async function check(ctx) {
  if (!ctx.isGroup || ctx.paired || ctx.msg.key.fromMe) return false;
  const mode = modeOf(ctx.jid);
  if (mode === 'off') return false;
  if (ctx.isOwner || settings.isOwner(ctx.senderNum)) return false;
  if (!hasLink(ctx.msg)) return false;
  let info;
  try { info = await groupInfo(ctx.sock, ctx.jid); } catch (_) { return false; }
  if (senderIds(ctx.msg).some((n) => info.admins.has(n)) || info.botNumbers.includes(ctx.senderNum)) return false; // admins may post links
  if (!info.botIsAdmin) {
    if (Date.now() - (adminWarnAt.get(ctx.jid) || 0) > 3600000) {
      adminWarnAt.set(ctx.jid, Date.now());
      await ctx.sock.sendMessage(ctx.jid, { text: "Anti-link is on, but I'm not an admin here, so I can't delete links. Make me an admin." }).catch(() => {});
    }
    return false;
  }
  try { await ctx.sock.sendMessage(ctx.jid, { delete: ctx.msg.key }); }
  catch (e) { log.warn('Anti-link delete failed:', e.message); return false; }
  if (mode === 'on') await strike(ctx);
  return true;
}

module.exports = [
  {
    name: 'antilink', aliases: ['nolinks'], category: 'GROUP TOOLS', menu: ['antilink on', 'antilink off'],
    run: async (ctx) => {
      if (!ctx.isGroup) return ctx.reply('Anti-link is for groups.');
      const info = await groupInfo(ctx.sock, ctx.jid);
      const a = (ctx.args[0] || '').toLowerCase();
      if (!a) return ctx.reply(`Anti-link is *${modeOf(ctx.jid)}* here.${modeOf(ctx.jid) !== 'off' && !info.botIsAdmin ? " (I'm not an admin yet, so I can't delete anything.)" : ''}\nUse ${settings.prefix()}antilink on | silent | off`);
      if (!ctx.isOwner && !info.admins.has(ctx.senderNum)) return ctx.reply('Admins only.');
      if (a === 'limit') { const n = parseInt(ctx.args[1], 10); if (!Number.isInteger(n) || n < 1 || n > 10) return ctx.reply(`Use ${settings.prefix()}antilink limit <1 to 10>. It is ${limitOf(ctx.jid)} now.`); (store.data.limits ||= {})[ctx.jid] = n; store.save(); return ctx.reply(`Link strikes before removal: ${n}.`); }
      if (a === 'reset') { delete (store.data.strikes || {})[ctx.jid]; store.save(); return ctx.reply('All link warnings in this group are cleared.'); }
      if (!['on', 'off', 'silent'].includes(a)) return ctx.reply(`Use ${settings.prefix()}antilink on | silent | off | limit <n> | reset`);
      store.data.groups[ctx.jid] = a; store.save();
      if (a === 'off') return ctx.reply('Anti-link is off. Links are allowed again.');
      return ctx.reply(`${info.botIsAdmin ? '' : "Anti-link is on, but make me an admin or I can't delete anything.\n"}Anti-link is on${a === 'silent' ? ' (silent)' : ''}. I delete every link from non-admins${a === 'silent' ? '' : `, warn them, and remove them after ${limitOf(ctx.jid)} strikes`}. Admins and owners can still post them.`.trim());
    },
  },
];
module.exports.check = check;
module.exports.hasLink = hasLink;
module.exports.init = () => store.load();
module.exports._store = store;
