// Chat games that pay coins: .trivia, .flagquiz, .scramble, .riddle, .wordle, plus .wyr .pickup .ship .truthdetector.
// One question per chat at a time. The first right answer typed in the chat wins; it expires after 60 seconds.
// Answers are plain messages in the chat (no prefix), caught by check() in the message handler.
const crypto = require('crypto');
const settings = require('./settings');
const http = require('./http');
const log = require('./logger');
const W = require('./wallet');
const { numberOf } = require('./jid');

const pick = (a) => a[crypto.randomInt(0, a.length)];
const p = () => settings.prefix();
const sessions = new Map(); // chat -> { kind, answers[], reward, expires, display, timer }
const TIME = 60000;
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

const WORDS = ['planet', 'garden', 'rocket', 'bridge', 'castle', 'dragon', 'guitar', 'island', 'jungle', 'kitten', 'laptop', 'mirror', 'orange', 'pencil', 'rabbit', 'silver', 'tunnel', 'window', 'yellow', 'blanket', 'chicken', 'diamond', 'elephant', 'fantasy', 'giraffe', 'harvest', 'journey', 'kingdom', 'lantern', 'monkey', 'network', 'octopus', 'penguin', 'rainbow', 'sunrise', 'thunder', 'umbrella', 'village', 'whisper', 'football', 'internet', 'keyboard', 'mountain', 'notebook', 'sandwich', 'treasure', 'universe', 'vacation', 'waterfall', 'adventure'];
const RIDDLES = [
  ['What has keys but cannot open locks?', 'piano'], ['What gets wetter the more it dries?', 'towel'], ['What has hands but cannot clap?', 'clock'],
  ['What can you catch but not throw?', 'cold'], ['The more you take, the more you leave behind. What am I?', 'footsteps'], ['What has a head and a tail but no body?', 'coin'],
  ['What runs but never walks?', 'river'], ['What has many teeth but cannot bite?', 'comb'], ['What goes up but never comes down?', 'age'],
  ['I speak without a mouth and hear without ears. What am I?', 'echo'], ['What has one eye but cannot see?', 'needle'], ['What can travel the world while staying in a corner?', 'stamp'],
  ['What is full of holes but still holds water?', 'sponge'], ['What belongs to you but others use it more than you?', 'name'], ['What breaks when you say its name?', 'silence'],
];
const WYR = ['be able to fly or be invisible?', 'have unlimited money or unlimited time?', 'never use social media again or never watch a movie again?', 'always speak your mind or never speak again?', 'live in the past or in the future?', 'be famous or be rich and unknown?', 'lose your phone or lose your wallet?', 'have no internet or no electricity for a month?', 'fight one horse-sized duck or 100 duck-sized horses?', 'always be 10 minutes late or always be 20 minutes early?'];
const PICKUP = ['Are you Wi-Fi? Because I feel a connection.', 'Do you have a map? I keep getting lost in your eyes.', 'Is your name Google? Because you have everything I have been searching for.', 'Are you a charger? Because without you I die.', 'If you were a vegetable, you would be a cute-cumber.', 'Do you believe in love at first sight, or should I walk by again?', 'Are you a magician? Whenever I look at you, everyone else disappears.', 'Is it hot in here or is it just you?'];
const FIVE = ['apple', 'brave', 'cabin', 'dance', 'eagle', 'flame', 'grape', 'house', 'ivory', 'jelly', 'knife', 'lemon', 'mango', 'night', 'ocean', 'pearl', 'queen', 'river', 'stone', 'tiger', 'urban', 'voice', 'water', 'youth', 'zebra', 'angel', 'beach', 'cloud', 'dream', 'earth', 'frost', 'ghost', 'heart', 'juice', 'light', 'music', 'nurse', 'olive', 'plant', 'quiet', 'robot', 'smile', 'train', 'unity', 'vivid', 'world', 'bread', 'candy', 'dizzy', 'fairy'];

function end(chat) { const s = sessions.get(chat); if (s && s.timer) clearTimeout(s.timer); sessions.delete(chat); }
function open(ctx, s) {
  s.expires = Date.now() + TIME;
  s.timer = setTimeout(() => {
    if (sessions.get(ctx.jid) !== s) return; sessions.delete(ctx.jid);
    ctx.sock.sendMessage(ctx.jid, { text: `⌛ Time is up. The answer was *${s.display}*.` }).catch(() => {});
  }, TIME); s.timer.unref && s.timer.unref();
  sessions.set(ctx.jid, s);
}
const busy = (ctx) => { const s = sessions.get(ctx.jid); if (s && s.expires > Date.now()) return `There is a game going on already. Answer it, or ${p()}skip to end it.`; if (s) end(ctx.jid); return null; };

async function check(ctx) {
  const s = sessions.get(ctx.jid);
  if (!s || ctx.msg.key.fromMe || !ctx.text || ctx.text.length > 120) return false;
  if (s.expires < Date.now()) { end(ctx.jid); return false; }
  const t = norm(ctx.text); if (!t) return false;
  const letter = s.letters && /^[abcd]$/.test(t) ? s.letters[t] : null;
  if (!(s.answers.includes(t) || (letter && s.answers.includes(norm(letter))))) return false;
  end(ctx.jid); const n = W.give(ctx.senderNum, s.reward);
  await ctx.reply(`✅ Correct, @${ctx.senderNum}! The answer was *${s.display}*.\n+🪙 ${s.reward} (wallet: 🪙 ${W.fmt(n)})`, { mentions: [ctx.sender] });
  return true;
}

let flagCache = null;
async function flags() {
  if (flagCache) return flagCache;
  const r = await http.request('https://restcountries.com/v3.1/all?fields=name,flag', { timeoutMs: 15000 });
  flagCache = r.filter((c) => c && c.flag && c.name && c.name.common);
  return flagCache;
}
const wordles = new Map(); // sender -> { word, tries[] }

module.exports = [
  {
    name: 'trivia', category: 'GAMES', menu: ['trivia'],
    run: async (ctx) => {
      const b = busy(ctx); if (b) return ctx.reply(b);
      const r = await http.request('https://opentdb.com/api.php?amount=1&type=multiple&encode=url3986', { timeoutMs: 12000 });
      const q = r.results && r.results[0]; if (!q) return ctx.reply('No question came back. Try again.');
      const d = (x) => decodeURIComponent(x); const correct = d(q.correct_answer);
      const opts = [...q.incorrect_answers.map(d), correct].sort(() => crypto.randomInt(0, 3) - 1);
      const letters = {}; opts.forEach((o, i) => { letters['abcd'[i]] = o; });
      open(ctx, { kind: 'trivia', answers: [norm(correct), ...Object.entries(letters).filter(([, v]) => v === correct).map(([k]) => k)].filter(Boolean), letters, reward: 150, display: `${Object.entries(letters).find(([, v]) => v === correct)[0].toUpperCase()}. ${correct}` });
      return ctx.reply(`🧠 *Trivia* (${d(q.category)}, ${d(q.difficulty)})\n\n${d(q.question)}\n\n${opts.map((o, i) => `${'ABCD'[i]}. ${o}`).join('\n')}\n\nType A, B, C or D. 60 seconds. Win 🪙 150`);
    },
  },
  {
    name: 'flagquiz', aliases: ['flag'], category: 'GAMES', menu: ['flagquiz'],
    run: async (ctx) => {
      const b = busy(ctx); if (b) return ctx.reply(b);
      const c = pick(await flags()); const names = [c.name.common, c.name.official].map(norm).filter(Boolean);
      open(ctx, { kind: 'flag', answers: names, reward: 120, display: c.name.common });
      return ctx.reply(`🏳️ *Flag quiz*\n\nWhich country is this?\n\n${c.flag}\n\nType the country name. 60 seconds. Win 🪙 120`);
    },
  },
  {
    name: 'scramble', category: 'GAMES', menu: ['scramble'],
    run: async (ctx) => {
      const b = busy(ctx); if (b) return ctx.reply(b);
      const w = pick(WORDS); let s = w; for (let i = 0; i < 10 && s === w; i++) s = [...w].sort(() => crypto.randomInt(0, 3) - 1).join('');
      open(ctx, { kind: 'scramble', answers: [w], reward: 100, display: w });
      return ctx.reply(`🔤 *Unscramble this word*\n\n*${s.toUpperCase()}*\n\n${w.length} letters. 60 seconds. Win 🪙 100`);
    },
  },
  {
    name: 'riddle', category: 'GAMES', menu: ['riddle'],
    run: async (ctx) => {
      const b = busy(ctx); if (b) return ctx.reply(b);
      const [q, a] = pick(RIDDLES);
      open(ctx, { kind: 'riddle', answers: [a, `a ${a}`, `the ${a}`], reward: 120, display: a });
      return ctx.reply(`🧩 *Riddle*\n\n${q}\n\nType your answer. 60 seconds. Win 🪙 120`);
    },
  },
  {
    name: 'skip', aliases: ['giveup'], category: 'GAMES', menu: ['skip'],
    run: async (ctx) => {
      const s = sessions.get(ctx.jid); if (!s) return ctx.reply('Nothing to skip.');
      if (!ctx.isOwner && Date.now() < s.expires - TIME + 10000) return ctx.reply('Give people at least 10 seconds.');
      end(ctx.jid); return ctx.reply(`Skipped. The answer was *${s.display}*.`);
    },
  },
  {
    name: 'wordle', category: 'GAMES', menu: ['wordle', 'wordle <guess>'],
    run: async (ctx) => {
      let g = wordles.get(ctx.senderNum);
      const guess = norm(ctx.args[0]);
      if (!g || guess === 'new') { g = { word: pick(FIVE), tries: [], at: Date.now() }; wordles.set(ctx.senderNum, g); if (wordles.size > 500) wordles.delete(wordles.keys().next().value); if (!guess || guess === 'new') return ctx.reply(`🟩 *Wordle*\nGuess the 5-letter word in 6 tries: ${p()}wordle <word>\n🟩 right spot, 🟨 wrong spot, ⬛ not in the word.`); }
      if (!/^[a-z]{5}$/.test(guess)) return ctx.reply(`Send a 5-letter word: ${p()}wordle <word>`);
      if (g.tries.includes(guess)) return ctx.reply('You already tried that one.');
      g.tries.push(guess);
      const res = Array(5).fill('⬛'); const left = [...g.word];
      for (let i = 0; i < 5; i++) if (guess[i] === g.word[i]) { res[i] = '🟩'; left[i] = null; }
      for (let i = 0; i < 5; i++) if (res[i] === '⬛') { const j = left.indexOf(guess[i]); if (j >= 0) { res[i] = '🟨'; left[j] = null; } }
      g.rows = [...(g.rows || []), `${res.join('')} ${guess.toUpperCase()}`];
      if (guess === g.word) { wordles.delete(ctx.senderNum); const prize = Math.max(60, 300 - (g.tries.length - 1) * 40); W.give(ctx.senderNum, prize); return ctx.reply(`${g.rows.join('\n')}\n\n🎉 You got it in ${g.tries.length}! +🪙 ${prize}`); }
      if (g.tries.length >= 6) { wordles.delete(ctx.senderNum); return ctx.reply(`${g.rows.join('\n')}\n\n💀 Out of tries. The word was *${g.word.toUpperCase()}*.`); }
      return ctx.reply(`${g.rows.join('\n')}\n\n${6 - g.tries.length} tries left.`);
    },
  },
  { name: 'wouldyourather', aliases: ['wyr'], category: 'GAMES', menu: ['wouldyourather'], run: async (ctx) => ctx.reply(`🤔 *Would you rather* ${pick(WYR)}\n\nReply with your answer!`) },
  { name: 'pickup', aliases: ['pickupline'], category: 'GAMES', menu: ['pickup'], run: async (ctx) => ctx.reply(`😏 ${pick(PICKUP)}`) },
  {
    name: 'ship', category: 'GAMES', menu: ['ship @a @b'],
    run: async (ctx) => {
      const t = [...new Set([...(ctx.taggedJids || []), ...(ctx.mentioned || [])])];
      const a = t[0] ? numberOf(t[0]) : ctx.senderNum; const b = t[1] ? numberOf(t[1]) : (t[0] ? ctx.senderNum : null);
      if (!b || a === b) return ctx.reply(`Tag two people: ${p()}ship @a @b`);
      const pair = [a, b].sort().join('|'); const pct = parseInt(crypto.createHash('sha1').update(pair).digest('hex').slice(0, 6), 16) % 101;
      const bar = '█'.repeat(Math.round(pct / 10)) + '░'.repeat(10 - Math.round(pct / 10));
      return ctx.reply(`💘 @${a} + @${b}\n${bar} ${pct}%\n${pct > 80 ? 'Soulmates.' : pct > 50 ? 'There is something there.' : pct > 25 ? 'Just friends, maybe.' : 'Not looking good.'}`, { mentions: [`${a}@s.whatsapp.net`, `${b}@s.whatsapp.net`] });
    },
  },
  {
    name: 'truthdetector', aliases: ['lie', 'liedetector'], category: 'GAMES', menu: ['truthdetector <statement>'],
    run: async (ctx) => { if (!ctx.argText) return ctx.reply(`Use ${p()}truthdetector <statement>`); const pct = crypto.randomInt(0, 101); return ctx.reply(`🕵️ "${ctx.argText.slice(0, 200)}"\n\nTruth level: *${pct}%* ${pct > 70 ? '✅' : pct > 35 ? '🤨' : '❌'}`); },
  },
];
module.exports.check = check;
module.exports._sessions = sessions;
