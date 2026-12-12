// Welcome and goodbye messages for groups. Owners and sub-owners control them, per group:
//   .welcome on | off          switch it on or off          .goodbye on | off
//   .welcome set <text>        any message you like         .goodbye set <text>
//   .welcome                   show state + current text    .welcome test    preview it right here
//   .welcome reset             back to the default text     .welcome noimage  drop the picture
// Send a picture with the caption ".welcome set <text>" (or reply to a picture with it) and the picture goes with the message.
// In the text you can use: {user} (tags the person), {group}, {count} (members now), {desc} (group description).
// Off by default. Works from WhatsApp's join/leave events (group-participants.update), wired up in connection.js.
const settings = require('./settings');
const log = require('./logger');
const { numberOf } = require('./jid');
const { createStore } = require('./jsonStore');
const { findMedia, download } = require('./helpers');

const store = createStore('greet', { groups: {} });
const DEFAULTS = {
  welcome: 'Welcome to *{group}*, {user}! 🎉\nYou are member #{count}. Say hi!',
  goodbye: 'Goodbye {user}. 👋',
};
const KINDS = { welcome: 'add', goodbye: 'remove' };
const MAX_IMAGE = 700 * 1024;
const MAX_TEXT = 1500;
const seen = new Map(); // dedupe: WhatsApp sometimes reports the same join twice

const slot = (jid, kind) => ((store.data.groups[jid] || {})[kind] || {});
const setSlot = (jid, kind, patch) => {
  const g = store.data.groups[jid] || (store.data.groups[jid] = {});
  g[kind] = { ...(g[kind] || {}), ...patch };
  store.save();
};
const textOf = (jid, kind) => slot(jid, kind).text || DEFAULTS[kind];

const jidOf = (p) => (typeof p === 'string' ? p : (p && (p.id || p.phoneNumber || p.jid)) || '');

function render(tpl, { users, group, count, desc }) {
  const tags = users.map((j) => `@${numberOf(j)}`).join(', ');
  return String(tpl)
    .replace(/\{user\}/gi, tags).replace(/\{group\}/gi, group || 'the group')
    .replace(/\{count\}/gi, String(count || '')).replace(/\{desc\}/gi, desc || '');
}

async function send(sock, jid, kind, users) {
  const s = slot(jid, kind);
  let meta = {};
  try { meta = await sock.groupMetadata(jid); } catch (_) {}
  const text = render(textOf(jid, kind), { users, group: meta.subject, count: (meta.participants || []).length, desc: meta.desc }).slice(0, 3000);
  if (s.image) {
    try { return await sock.sendMessage(jid, { image: Buffer.from(s.image, 'base64'), caption: text, mentions: users }); }
    catch (e) { log.warn('Greeting picture failed, sending text only:', e.message); }
  }
  return sock.sendMessage(jid, { text, mentions: users });
}

// Called from connection.js for every group-participants.update event.
async function onParticipants(sock, ev) {
  try {
    const kind = ev && ev.action === 'add' ? 'welcome' : ev && ev.action === 'remove' ? 'goodbye' : null;
    if (!kind || !ev.id || !ev.id.endsWith('@g.us') || !slot(ev.id, kind).on) return;
    const bots = [sock.user && sock.user.id, sock.user && sock.user.lid].filter(Boolean).map(numberOf);
    const users = (ev.participants || []).map(jidOf).filter((j) => j && !bots.includes(numberOf(j)));
    const fresh = users.filter((j) => {
      const key = `${ev.id}|${kind}|${numberOf(j)}`;
      if (Date.now() - (seen.get(key) || 0) < 15000) return false;
      seen.set(key, Date.now());
      return true;
    });
    if (seen.size > 500) for (const [k, t] of seen) if (Date.now() - t > 60000) seen.delete(k);
    if (!fresh.length) return;
    await send(sock, ev.id, kind, fresh.slice(0, 15)); // a big batch of joins gets one message, not fifty
  } catch (e) { log.warn('Greeting failed:', e.message); }
}

const make = (kind, names) => ({
  name: names[0], aliases: names.slice(1), category: 'GROUP TOOLS', menu: [`${names[0]} on`, `${names[0]} off`, `${names[0]} set <text>`],
  run: async (ctx) => {
    if (!ctx.isGroup) return ctx.reply(`${names[0]} is for groups.`);
    if (!ctx.isOwner) return ctx.reply('Only the owner and sub-owners can change that.');
    const p = settings.prefix();
    const sub = (ctx.args[0] || '').toLowerCase();
    const s = slot(ctx.jid, kind);
    if (!sub) return ctx.reply(`${kind === 'welcome' ? 'Welcome' : 'Goodbye'} message is *${s.on ? 'on' : 'off'}* here${s.image ? ' (with a picture)' : ''}.\n\n${textOf(ctx.jid, kind)}\n\nUse ${p}${names[0]} on | off | set <text> | test | reset\nYou can use {user} {group} {count} {desc} in the text.`);
    if (sub === 'on' || sub === 'off') { setSlot(ctx.jid, kind, { on: sub === 'on' }); return ctx.reply(`${kind === 'welcome' ? 'Welcome' : 'Goodbye'} message is ${sub}.`); }
    if (sub === 'reset') { setSlot(ctx.jid, kind, { text: null, image: null }); return ctx.reply('Back to the default message.'); }
    if (sub === 'noimage') { setSlot(ctx.jid, kind, { image: null }); return ctx.reply('Picture removed.'); }
    if (sub === 'test') { await send(ctx.sock, ctx.jid, kind, [ctx.msg.key.participant || `${ctx.senderNum}@s.whatsapp.net`]); return undefined; }
    if (sub === 'set') {
      const m = String(ctx.text || '').match(/^[^\n]*?\bset\b[ \t]*([\s\S]*)$/i);
      const text = (m ? m[1] : ctx.args.slice(1).join(' ')).trim();
      const media = findMedia(ctx.msg, ['image']);
      if (!text && !media) return ctx.reply(`Write the message after "set". Example:\n${p}${names[0]} set ${kind === 'welcome' ? 'Welcome {user} to {group}! Read the rules.' : 'Bye {user}, we will miss you.'}`);
      const patch = {};
      if (text) patch.text = text.slice(0, MAX_TEXT);
      if (media) {
        let buf;
        try { buf = await download(ctx.sock, media.source); } catch (_) { return ctx.reply("Couldn't download that picture."); }
        if (!buf || !buf.length || buf.length > MAX_IMAGE) return ctx.reply('That picture is too big (700 KB max). Send a smaller one.');
        patch.image = buf.toString('base64');
      }
      setSlot(ctx.jid, kind, patch);
      return ctx.reply(`Saved${media ? ' with the picture' : ''}. ${s.on ? '' : `It is still off, so use ${p}${names[0]} on. `}Use ${p}${names[0]} test to preview.`.trim());
    }
    return ctx.reply(`Use ${p}${names[0]} on | off | set <text> | test | reset`);
  },
});

module.exports = [make('welcome', ['welcome', 'greet']), make('goodbye', ['goodbye', 'bye', 'farewell'])];
module.exports.onParticipants = onParticipants;
module.exports.render = render;
module.exports.init = () => store.load();
module.exports._store = store;
