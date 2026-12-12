// Everyday tools and small fun commands. Free web services only, no keys needed (CRYPTO uses CoinGecko, weather uses Open-Meteo).
// Every web call has a timeout and a friendly failure message, so a slow or dead site can never hang or crash her.
const crypto = require('crypto');
const settings = require('./settings');
const http = require('./http');
const log = require('./logger');
const scheduler = require('./scheduler');
const { getText, unwrap, getContext } = require('./helpers');
const { numberOf } = require('./jid');

const p = () => settings.prefix();
const pick = (a) => a[crypto.randomInt(0, a.length)];
const enc = encodeURIComponent;
const FAIL = "Couldn't get that right now. Try again in a moment.";
const get = (url, o = {}) => http.request(url, { timeoutMs: 12000, ...o });
const need = (ctx, usage) => (ctx.argText ? null : ctx.reply(`Use ${p()}${usage}`));
// Text to work on: what was typed, or the text of the message replied to.
function inputText(ctx) {
  if (ctx.argText) return ctx.argText;
  const q = ctx.ctxInfo && ctx.ctxInfo.quotedMessage; return q ? getText(unwrap(q)).trim() : '';
}
async function sendImage(ctx, url, caption = '') {
  try {
    const buf = await http.request(url, { as: 'buffer', timeoutMs: 20000 });
    if (!buf.length || buf.length > 12 * 1024 * 1024) throw new Error('bad size');
    return await ctx.sock.sendMessage(ctx.jid, { image: buf, caption }, { quoted: ctx.msg });
  } catch (e) { log.warn('Image fetch failed:', e.message); return ctx.reply(`${caption ? `${caption}\n` : ''}${url}`); }
}

const WMO = { 0: 'Clear sky ☀️', 1: 'Mostly clear 🌤️', 2: 'Partly cloudy ⛅', 3: 'Overcast ☁️', 45: 'Fog 🌫️', 48: 'Fog 🌫️', 51: 'Light drizzle 🌦️', 53: 'Drizzle 🌦️', 55: 'Heavy drizzle 🌧️', 61: 'Light rain 🌧️', 63: 'Rain 🌧️', 65: 'Heavy rain 🌧️', 71: 'Light snow 🌨️', 73: 'Snow 🌨️', 75: 'Heavy snow ❄️', 80: 'Rain showers 🌦️', 81: 'Rain showers 🌧️', 82: 'Violent showers ⛈️', 95: 'Thunderstorm ⛈️', 96: 'Thunderstorm with hail ⛈️', 99: 'Thunderstorm with hail ⛈️' };
async function geocode(name) {
  const g = await get(`https://geocoding-api.open-meteo.com/v1/search?name=${enc(name)}&count=1`);
  return g.results && g.results[0];
}

// ---- fancy text
const range = (s, a, b, off) => { const o = {}; for (let i = 0; i < b.charCodeAt(0) - a.charCodeAt(0) + 1; i++) o[String.fromCharCode(a.charCodeAt(0) + i)] = String.fromCodePoint(off + i); return o; };
const mapper = (...maps) => { const m = Object.assign({}, ...maps); return (t) => [...t].map((c) => m[c] || c).join(''); };
const STYLES = {
  bold: mapper(range(0, 'A', 'Z', 0x1D400), range(0, 'a', 'z', 0x1D41A), range(0, '0', '9', 0x1D7CE)),
  italic: mapper(range(0, 'A', 'Z', 0x1D434), { ...range(0, 'a', 'z', 0x1D44E), h: 'ℎ' }),
  mono: mapper(range(0, 'A', 'Z', 0x1D670), range(0, 'a', 'z', 0x1D68A), range(0, '0', '9', 0x1D7F6)),
  bubble: mapper(range(0, 'A', 'Z', 0x24B6), range(0, 'a', 'z', 0x24D0)),
  script: mapper(range(0, 'A', 'Z', 0x1D4D0), range(0, 'a', 'z', 0x1D4EA)),
  gothic: mapper(range(0, 'A', 'Z', 0x1D56C), range(0, 'a', 'z', 0x1D586)),
  wide: (t) => [...t].map((c) => (c === ' ' ? '　' : c.charCodeAt(0) > 32 && c.charCodeAt(0) < 127 ? String.fromCharCode(c.charCodeAt(0) + 0xFEE0) : c)).join(''),
  upside: (t) => [...t.toLowerCase()].reverse().map((c) => ({ a: 'ɐ', b: 'q', c: 'ɔ', d: 'p', e: 'ǝ', f: 'ɟ', g: 'ƃ', h: 'ɥ', i: 'ᴉ', j: 'ɾ', k: 'ʞ', l: 'l', m: 'ɯ', n: 'u', r: 'ɹ', t: 'ʇ', v: 'ʌ', w: 'ʍ', y: 'ʎ', '?': '¿', '!': '¡', '.': '˙', ',': "'" }[c] || c)).join(''),
};

const crypt = { btc: 'bitcoin', eth: 'ethereum', bnb: 'binancecoin', sol: 'solana', xrp: 'ripple', doge: 'dogecoin', ada: 'cardano', usdt: 'tether', ltc: 'litecoin', trx: 'tron', ton: 'the-open-network' };
const LANGS = { english: 'en', spanish: 'es', french: 'fr', german: 'de', italian: 'it', portuguese: 'pt', arabic: 'ar', hindi: 'hi', chinese: 'zh', japanese: 'ja', korean: 'ko', russian: 'ru', turkish: 'tr', yoruba: 'yo', igbo: 'ig', hausa: 'ha', swahili: 'sw', dutch: 'nl', polish: 'pl', indonesian: 'id', greek: 'el', urdu: 'ur', bengali: 'bn', thai: 'th', vietnamese: 'vi' };
const TRUTHS = ["What's the most embarrassing thing you've done in public?", "What's a secret talent nobody knows you have?", 'Who was your first crush?', "What's the biggest lie you've ever told?", "What's your most irrational fear?", "What's the worst gift you've ever received?", 'What app do you waste the most time on?', "What's one thing you'd change about yourself?"];
const DARES = ['Send a voice note singing your favourite song.', 'Change your profile picture to a funny face for an hour.', "Text the 5th person in your chat list 'I miss you'.", 'Do 15 jumping jacks right now.', 'Speak in Pidgin for the next 10 minutes.', 'Tell a joke so bad it makes someone groan.', 'Send a selfie making the silliest face you can.'];

const cmds = [
  { name: 'qr', category: 'TOOLS', menu: ['qr <text>'], run: async (ctx) => { const t = inputText(ctx); if (!t) return ctx.reply(`Use ${p()}qr <text or link>`); return sendImage(ctx, `https://api.qrserver.com/v1/create-qr-code/?size=500x500&data=${enc(t.slice(0, 900))}`, 'QR code'); } },
  { name: 'tiny', aliases: ['shorten', 'short'], category: 'TOOLS', menu: ['tiny <link>'], run: async (ctx) => { const u = inputText(ctx); if (!/^https?:\/\/\S+$/i.test(u)) return ctx.reply(`Use ${p()}tiny <link starting with http>`); const r = await get(`https://tinyurl.com/api-create.php?url=${enc(u)}`, { as: 'text' }); return ctx.reply(`🔗 ${r.trim()}`); } },
  { name: 'reverse', category: 'TOOLS', menu: ['reverse <text>'], run: async (ctx) => { const t = inputText(ctx); if (!t) return ctx.reply(`Use ${p()}reverse <text>`); return ctx.reply([...t].reverse().join('').slice(0, 2000)); } },
  { name: 'fancy', aliases: ['font', 'style'], category: 'TOOLS', menu: ['fancy <text>'], run: async (ctx) => { const t = inputText(ctx).slice(0, 200); if (!t) return ctx.reply(`Use ${p()}fancy <text>`); return ctx.reply(Object.entries(STYLES).map(([k, f]) => `*${k}*\n${f(t)}`).join('\n\n')); } },
  { name: 'genpass', aliases: ['password'], category: 'TOOLS', menu: ['genpass [length]'], run: async (ctx) => { const n = Math.min(64, Math.max(8, parseInt(ctx.args[0], 10) || 16)); const set = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%&*?'; let s = ''; for (let i = 0; i < n; i++) s += set[crypto.randomInt(0, set.length)]; return ctx.reply(`🔐 \`${s}\`\n_Made on the spot, not stored anywhere. Keep it safe._`); } },
  {
    name: 'weather', category: 'TOOLS', menu: ['weather <city>'],
    run: async (ctx) => {
      if (need(ctx, 'weather <city>')) return undefined;
      const g = await geocode(ctx.argText); if (!g) return ctx.reply("I couldn't find that place.");
      const w = await get(`https://api.open-meteo.com/v1/forecast?latitude=${g.latitude}&longitude=${g.longitude}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto`);
      const c = w.current; const d = w.daily;
      return ctx.reply(`🌍 *${g.name}${g.country ? `, ${g.country}` : ''}*\n${WMO[c.weather_code] || 'Weather'}\n🌡️ ${c.temperature_2m}°C (feels ${c.apparent_temperature}°C)\n💧 Humidity ${c.relative_humidity_2m}%\n💨 Wind ${c.wind_speed_10m} km/h\n📈 Today: ${d.temperature_2m_min[0]}° to ${d.temperature_2m_max[0]}°C, rain chance ${d.precipitation_probability_max[0] ?? 0}%`);
    },
  },
  {
    name: 'time', aliases: ['clock'], category: 'TOOLS', menu: ['time <city>'],
    run: async (ctx) => {
      if (need(ctx, 'time <city>')) return undefined;
      const g = await geocode(ctx.argText); if (!g || !g.timezone) return ctx.reply("I couldn't find that place.");
      const now = new Date();
      return ctx.reply(`🕒 *${g.name}${g.country ? `, ${g.country}` : ''}*\n${now.toLocaleString('en-GB', { timeZone: g.timezone, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hour12: false })}\n_${g.timezone}_`);
    },
  },
  {
    name: 'define', aliases: ['dictionary', 'meaning'], category: 'TOOLS', menu: ['define <word>'],
    run: async (ctx) => {
      if (need(ctx, 'define <word>')) return undefined;
      let r; try { r = await get(`https://api.dictionaryapi.dev/api/v2/entries/en/${enc(ctx.args[0])}`); } catch (e) { if (e.status === 404) return ctx.reply(`No definition for "${ctx.args[0]}".`); throw e; }
      const e = r[0]; const lines = (e.meanings || []).slice(0, 3).map((m) => `_${m.partOfSpeech}_: ${m.definitions[0].definition}${m.definitions[0].example ? `\n   e.g. ${m.definitions[0].example}` : ''}`);
      return ctx.reply(`📖 *${e.word}* ${e.phonetic || ''}\n${lines.join('\n')}`);
    },
  },
  {
    name: 'translate', aliases: ['tr'], category: 'TOOLS', menu: ['translate <language> <text>'],
    run: async (ctx) => {
      const lang = (ctx.args[0] || '').toLowerCase(); const code = LANGS[lang] || (/^[a-z]{2}$/.test(lang) ? lang : null);
      const text = ctx.args.slice(1).join(' ') || (() => { const q = ctx.ctxInfo && ctx.ctxInfo.quotedMessage; return q ? getText(unwrap(q)).trim() : ''; })();
      if (!code || !text) return ctx.reply(`Use ${p()}translate <language> <text> (or reply to a message).\nExample: ${p()}translate french good morning`);
      const r = await get(`https://api.mymemory.translated.net/get?q=${enc(text.slice(0, 450))}&langpair=Autodetect|${code}`);
      const out = r && r.responseData && r.responseData.translatedText;
      if (!out || /INVALID|MYMEMORY WARNING/i.test(out)) return ctx.reply(FAIL);
      return ctx.reply(`🌐 ${out}`);
    },
  },
  {
    name: 'github', aliases: ['gh'], category: 'TOOLS', menu: ['github <user>'],
    run: async (ctx) => {
      if (need(ctx, 'github <username>')) return undefined;
      let u; try { u = await get(`https://api.github.com/users/${enc(ctx.args[0])}`); } catch (e) { if (e.status === 404) return ctx.reply('No such GitHub user.'); throw e; }
      return ctx.reply(`🐙 *${u.login}*${u.name ? ` (${u.name})` : ''}\n${u.bio ? `${u.bio}\n` : ''}📦 Repos: ${u.public_repos}  👥 Followers: ${u.followers}  ➡️ Following: ${u.following}\n${u.location ? `📍 ${u.location}\n` : ''}🔗 ${u.html_url}`);
    },
  },
  {
    name: 'npm', category: 'TOOLS', menu: ['npm <package>'],
    run: async (ctx) => {
      if (need(ctx, 'npm <package>')) return undefined;
      let r; try { r = await get(`https://registry.npmjs.org/${enc(ctx.args[0]).replace('%40', '@')}/latest`); } catch (e) { if (e.status === 404) return ctx.reply('No such package.'); throw e; }
      return ctx.reply(`📦 *${r.name}* v${r.version}\n${r.description || ''}\n${r.license ? `License: ${r.license}\n` : ''}${r.homepage || `https://www.npmjs.com/package/${r.name}`}`);
    },
  },
  { name: 'ss', aliases: ['screenshot'], category: 'TOOLS', menu: ['ss <link>'], run: async (ctx) => { const u = inputText(ctx); if (!/^https?:\/\/\S+$/i.test(u)) return ctx.reply(`Use ${p()}ss <link starting with http>`); return sendImage(ctx, `https://image.thum.io/get/width/1280/${u}`, u); } },
  {
    name: 'crypto', aliases: ['price'], category: 'TOOLS', menu: ['crypto <coin>'],
    run: async (ctx) => {
      const k = (ctx.args[0] || 'btc').toLowerCase(); const id = crypt[k] || k;
      const r = await get(`https://api.coingecko.com/api/v3/simple/price?ids=${enc(id)}&vs_currencies=usd,ngn&include_24hr_change=true`);
      const d = r[id]; if (!d) return ctx.reply(`I don't know "${k}". Try btc, eth, sol, bnb, xrp, doge...`);
      return ctx.reply(`💹 *${k.toUpperCase()}*\n$${d.usd.toLocaleString('en-US')}\n₦${(d.ngn || 0).toLocaleString('en-US')}\n24h: ${(d.usd_24h_change || 0).toFixed(2)}%`);
    },
  },
  {
    name: 'rate', aliases: ['convert', 'currency'], category: 'TOOLS', menu: ['rate 100 usd ngn'],
    run: async (ctx) => {
      const a = ctx.args.map((x) => x.toLowerCase()).filter((x) => x !== 'to'); const amt = parseFloat(a[0]); const from = (a[1] || '').toUpperCase(); const to = (a[2] || '').toUpperCase();
      if (!Number.isFinite(amt) || !/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) return ctx.reply(`Use ${p()}rate <amount> <from> <to>\nExample: ${p()}rate 100 usd ngn`);
      const r = await get(`https://open.er-api.com/v6/latest/${from}`); const x = r.rates && r.rates[to];
      if (!x) return ctx.reply("I don't know one of those currencies.");
      return ctx.reply(`💱 ${amt.toLocaleString('en-US')} ${from} = *${(amt * x).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${to}*`);
    },
  },
  { name: 'quote', category: 'FUN', menu: ['quote'], run: async (ctx) => { const r = await get('https://zenquotes.io/api/random'); const q = r && r[0]; if (!q) return ctx.reply(FAIL); return ctx.reply(`💬 “${q.q}”\n— ${q.a}`); } },
  {
    name: 'bible', category: 'TOOLS', menu: ['bible <verse>'],
    run: async (ctx) => { if (need(ctx, 'bible John 3:16')) return undefined; let r; try { r = await get(`https://bible-api.com/${enc(ctx.argText)}`); } catch (e) { if (e.status === 404) return ctx.reply('Verse not found.'); throw e; } return ctx.reply(`📖 *${r.reference}*\n${String(r.text).trim().slice(0, 1500)}`); },
  },
  {
    name: 'quran', category: 'TOOLS', menu: ['quran <surah:verse>'],
    run: async (ctx) => { if (!/^\d{1,3}:\d{1,3}$/.test(ctx.args[0] || '')) return ctx.reply(`Use ${p()}quran <surah>:<verse>, like ${p()}quran 2:255`); const r = await get(`https://api.alquran.cloud/v1/ayah/${ctx.args[0]}/en.asad`); if (!r.data) return ctx.reply('Verse not found.'); return ctx.reply(`📖 *${r.data.surah.englishName}* ${r.data.surah.number}:${r.data.numberInSurah}\n${r.data.text}`); },
  },
  {
    name: 'memegen', aliases: ['drake'], category: 'FUN', menu: ['memegen top | bottom'],
    run: async (ctx) => {
      const [top, bottom] = ctx.argText.split('|').map((s) => s.trim()); if (!top || !bottom) return ctx.reply(`Use ${p()}memegen top text | bottom text`);
      const clean = (s) => enc(s.slice(0, 80).replace(/[\/\\?#%]/g, ' ').replace(/ /g, '_').replace(/-/g, '--'));
      return sendImage(ctx, `https://api.memegen.link/images/drake/${clean(top)}/${clean(bottom)}.png`);
    },
  },
  { name: 'joke', category: 'FUN', menu: ['joke'], run: async (ctx) => { const j = await get('https://official-joke-api.appspot.com/random_joke'); return ctx.reply(`😂 ${j.setup}\n\n${j.punchline}`); } },
  { name: 'fact', category: 'FUN', menu: ['fact'], run: async (ctx) => { const f = await get('https://uselessfacts.jsph.pl/api/v2/facts/random?language=en'); return ctx.reply(`💡 ${f.text}`); } },
  { name: 'cat', category: 'FUN', menu: ['cat'], run: async (ctx) => { const r = await get('https://api.thecatapi.com/v1/images/search'); return sendImage(ctx, r[0].url, '🐱'); } },
  { name: 'dog', category: 'FUN', menu: ['dog'], run: async (ctx) => { const r = await get('https://dog.ceo/api/breeds/image/random'); return sendImage(ctx, r.message, '🐶'); } },
  { name: 'truth', category: 'FUN', menu: ['truth'], run: async (ctx) => ctx.reply(`🧠 Truth: ${pick(TRUTHS)}`) },
  { name: 'dare', category: 'FUN', menu: ['dare'], run: async (ctx) => ctx.reply(`🔥 Dare: ${pick(DARES)}`) },
  {
    name: 'couple', category: 'FUN', menu: ['couple <name> <name>'],
    run: async (ctx) => { if (ctx.args.length < 2) return ctx.reply(`Use ${p()}couple <name 1> <name 2>`); const a = ctx.args[0].slice(0, 30); const b = ctx.args[1].slice(0, 30); const pct = parseInt(crypto.createHash('sha1').update([a, b].map((s) => s.toLowerCase()).sort().join('|')).digest('hex').slice(0, 6), 16) % 101; return ctx.reply(`💘 ${a} + ${b} = *${pct}%* match`); },
  },
  {
    name: 'remind', aliases: ['reminder'], category: 'TOOLS', menu: ['remind <time> <text>'],
    run: async (ctx) => {
      const ms = scheduler.parseDuration(ctx.args[0]); const text = ctx.args.slice(1).join(' ').trim();
      if (!ms || !text) return ctx.reply(`Use ${p()}remind <time> <what>\nExample: ${p()}remind 30m call mum  (also 2h, 1d, 1h30m)`);
      if (ms < 10000 || ms > 30 * 86400000) return ctx.reply('Pick a time between 10 seconds and 30 days.');
      const mine = scheduler._store.data.reminders.filter((r) => r.num === ctx.senderNum);
      if (mine.length >= 20) return ctx.reply('You already have 20 reminders. Delete some with ' + p() + 'delremind <number>.');
      const id = scheduler.addReminder({ jid: ctx.jid, who: ctx.sender, num: ctx.senderNum, at: Date.now() + ms, text: text.slice(0, 300) });
      return ctx.reply(`⏰ Okay. I'll remind you in ${scheduler.human(ms)}. (#${id})`);
    },
  },
  {
    name: 'reminders', category: 'TOOLS', menu: ['reminders'],
    run: async (ctx) => { const mine = scheduler._store.data.reminders.filter((r) => r.num === ctx.senderNum); if (!mine.length) return ctx.reply('You have no reminders.'); return ctx.reply(`⏰ *Your reminders*\n${mine.map((r) => `#${r.id} in ${scheduler.human(Math.max(0, r.at - Date.now()))}: ${r.text}`).join('\n')}`); },
  },
  {
    name: 'delremind', aliases: ['unremind'], category: 'TOOLS', menu: ['delremind <number>'],
    run: async (ctx) => { const id = parseInt((ctx.args[0] || '').replace('#', ''), 10); const d = scheduler._store.data; const r = d.reminders.find((x) => x.id === id && (x.num === ctx.senderNum || ctx.isOwner)); if (!r) return ctx.reply(`I can't find that one. See ${p()}reminders`); d.reminders = d.reminders.filter((x) => x !== r); scheduler._store.save(); return ctx.reply('Deleted.'); },
  },
];
// A failed web call must read as one friendly line, never as a crash.
for (const c of cmds) {
  const run = c.run;
  c.run = async (ctx) => {
    try { return await run(ctx); }
    catch (e) { log.warn(`${c.name} failed:`, e.message); return ctx.reply(e.status === 'timeout' ? 'That site is too slow right now. Try again later.' : FAIL); }
  };
}
module.exports = cmds;
