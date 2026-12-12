// Coins: earn (daily, work, beg, fish, hunt, mine, crime, rob), keep safe (bank), spend (shop), gamble (gamble, dd, roulette, blackjack).
// No signing up: an account is made the first time someone uses a coin command.
const crypto = require('crypto');
const settings = require('./settings');
const { numberOf } = require('./jid');
const W = require('./wallet');
const social = require('./social');

const rnd = (a, b) => a + crypto.randomInt(0, Math.max(1, b - a + 1));
const chance = (p) => crypto.randomInt(0, 10000) < p * 10000;
const pick = (arr) => arr[crypto.randomInt(0, arr.length)];
const p = () => settings.prefix();
const coin = (n) => `🪙 ${W.fmt(n)}`;
const target = (ctx) => (ctx.taggedJids && ctx.taggedJids[0]) || (ctx.mentioned && ctx.mentioned[0]) || (ctx.ctxInfo && ctx.ctxInfo.participant) || null;
const MAX_BET = 5e7;

const ITEMS = {
  rod: { price: 1500, desc: 'fishing pays 50% more' },
  rifle: { price: 2000, desc: 'hunting pays 50% more' },
  pickaxe: { price: 2500, desc: 'mining pays 50% more' },
  laptop: { price: 4000, desc: 'work pays 50% more' },
  padlock: { price: 1200, desc: 'blocks ONE robbery, then breaks' },
};
const has = (a, k) => (a.inv[k] || 0) > 0;

const job = (name, key, ms, lo, hi, tool, lines) => ({
  name, category: 'ECONOMY', menu: [name],
  run: async (ctx) => {
    const a = W.acct(ctx.senderNum);
    const left = W.cooldown(ctx.senderNum, key, ms); if (left) return ctx.reply(`⏳ Try ${name} again in ${W.wait(left)}.`);
    let n = rnd(lo, hi); if (tool && has(a, tool)) n = Math.floor(n * 1.5);
    W.give(ctx.senderNum, n);
    return ctx.reply(`${pick(lines)} You got ${coin(n)}.${tool && has(a, tool) ? ` (${tool} bonus)` : ''}`);
  },
});

function blackjackValue(hand) {
  let t = hand.reduce((s, c) => s + (c.r === 'A' ? 11 : ['J', 'Q', 'K'].includes(c.r) ? 10 : Number(c.r)), 0);
  let aces = hand.filter((c) => c.r === 'A').length;
  while (t > 21 && aces-- > 0) t -= 10;
  return t;
}
const deck = () => { const d = []; for (const s of ['♠', '♥', '♦', '♣']) for (const r of ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']) d.push({ r, s }); for (let i = d.length - 1; i > 0; i--) { const j = crypto.randomInt(0, i + 1); [d[i], d[j]] = [d[j], d[i]]; } return d; };
const show = (h) => h.map((c) => `${c.r}${c.s}`).join(' ');
const bj = new Map(); // sender -> game

async function bjFinish(ctx, g, stood) {
  let dv = blackjackValue(g.dealer);
  while (dv < 17) { g.dealer.push(g.deck.pop()); dv = blackjackValue(g.dealer); }
  const pv = blackjackValue(g.player); bj.delete(g.id);
  let out; let delta;
  if (pv > 21) { out = 'Bust. You lose.'; delta = -g.bet; }
  else if (dv > 21 || pv > dv) { out = 'You win!'; delta = g.bet; }
  else if (pv === dv) { out = 'Push. Bet returned.'; delta = 0; }
  else { out = 'Dealer wins.'; delta = -g.bet; }
  if (pv === 21 && g.player.length === 2 && delta > 0) { delta = Math.floor(g.bet * 1.5); out = 'Blackjack! 🎉'; }
  const a = W.acct(g.id);
  if (delta > 0) W.give(g.id, g.bet + delta); else if (delta === 0) W.give(g.id, g.bet);
  return ctx.reply(`🃏 You: ${show(g.player)} (${pv})\nDealer: ${show(g.dealer)} (${dv})\n\n${out} ${delta > 0 ? `+${coin(delta)}` : delta < 0 ? `-${coin(-delta)}` : ''}\nWallet: ${coin(a.coins)}`);
}

const ensureBet = (ctx, raw) => {
  const a = W.acct(ctx.senderNum);
  const bet = W.amount(raw, a.coins);
  if (!bet) return { err: `Use ${p()}${ctx.commandName || 'gamble'} <amount|all>` };
  if (bet > a.coins) return { err: `You only have ${coin(a.coins)} in your wallet.` };
  if (bet > MAX_BET) return { err: `The most you can bet is ${coin(MAX_BET)}.` };
  return { bet, a };
};

module.exports = [
  {
    name: 'balance', aliases: ['bal', 'wallet', 'coins'], category: 'ECONOMY', menu: ['balance'],
    run: async (ctx) => {
      const t = target(ctx); const id = t ? numberOf(t) : ctx.senderNum; const a = W.acct(id);
      return ctx.reply(`💰 *${t ? `@${id}` : social.displayName(id, ctx.pushName || id)}*\nWallet: ${coin(a.coins)}\nBank: ${coin(a.bank)}\nTotal: ${coin(a.coins + a.bank)}`, t ? { mentions: [t] } : {});
    },
  },
  {
    name: 'daily', category: 'ECONOMY', menu: ['daily'],
    run: async (ctx) => {
      const a = W.acct(ctx.senderNum); const now = Date.now();
      if (now - a.lastDaily < 20 * 3600000) return ctx.reply(`⏳ Come back in ${W.wait(a.lastDaily + 20 * 3600000 - now)}.`);
      a.streak = now - a.lastDaily < 48 * 3600000 ? Math.min(a.streak + 1, 30) : 1; a.lastDaily = now;
      const n = 500 + (a.streak - 1) * 50; W.give(ctx.senderNum, n);
      return ctx.reply(`🎁 Daily reward: ${coin(n)}\n🔥 Streak: ${a.streak} day${a.streak > 1 ? 's' : ''}`);
    },
  },
  job('work', 'work', 3600000, 120, 320, 'laptop', ['You worked a shift.', 'You fixed some phones.', 'You delivered food all afternoon.']),
  job('beg', 'beg', 600000, 5, 90, null, ['Someone felt sorry for you.', 'A stranger tossed you some change.', 'You sang on the street.']),
  job('fish', 'fish', 2700000, 60, 220, 'rod', ['You caught a big one. 🐟', 'You sold a bucket of fish.', 'The river was kind today.']),
  job('hunt', 'hunt', 2700000, 70, 240, 'rifle', ['You hunted in the forest. 🦌', 'You brought home a good catch.', 'A long walk, a good result.']),
  job('mine', 'mine', 2700000, 80, 260, 'pickaxe', ['You dug up some gems. ⛏️', 'You struck a vein of ore.', 'Dusty work, shiny reward.']),
  {
    name: 'crime', category: 'ECONOMY', menu: ['crime'],
    run: async (ctx) => {
      const a = W.acct(ctx.senderNum);
      const left = W.cooldown(ctx.senderNum, 'crime', 2 * 3600000); if (left) return ctx.reply(`⏳ Lie low for ${W.wait(left)}.`);
      if (chance(0.5)) { const n = rnd(300, 900); W.give(ctx.senderNum, n); return ctx.reply(`🕶️ You pulled it off and got away with ${coin(n)}.`); }
      const f = W.take(ctx.senderNum, Math.min(a.coins, rnd(200, 500)));
      return ctx.reply(`🚔 You got caught and paid a ${coin(f)} fine.`);
    },
  },
  {
    name: 'rob', aliases: ['steal'], category: 'ECONOMY', menu: ['rob @user'],
    run: async (ctx) => {
      const t = target(ctx); if (!t) return ctx.reply(`Tag someone: ${p()}rob @user`);
      const id = numberOf(t); if (id === ctx.senderNum) return ctx.reply("You can't rob yourself.");
      if (settings.isOwner(id)) return ctx.reply("I'm not letting you rob the owner. 🙄");
      const me = W.acct(ctx.senderNum); const him = W.acct(id);
      if (me.coins < 200) return ctx.reply('You need at least 🪙 200 in your wallet to try it.');
      if (him.coins < 200) return ctx.reply('They have almost nothing in their wallet. Not worth it.');
      const left = W.cooldown(ctx.senderNum, 'rob', 3 * 3600000); if (left) return ctx.reply(`⏳ Wait ${W.wait(left)} before your next robbery.`);
      if (has(him, 'padlock')) { him.inv.padlock -= 1; W.give(ctx.senderNum, 0); return ctx.reply('🔒 They had a padlock. It broke and you got nothing.'); }
      if (chance(0.4)) {
        const n = Math.max(1, Math.floor(him.coins * (rnd(10, 30) / 100))); const got = W.take(id, n); W.give(ctx.senderNum, got);
        return ctx.reply(`💸 You robbed @${id} and ran off with ${coin(got)}!`, { mentions: [t] });
      }
      const fine = W.take(ctx.senderNum, Math.max(1, Math.floor(me.coins * 0.2)));
      return ctx.reply(`🚨 You got caught and paid ${coin(fine)}.`);
    },
  },
  {
    name: 'deposit', aliases: ['dep'], category: 'ECONOMY', menu: ['deposit <amount>'],
    run: async (ctx) => {
      const a = W.acct(ctx.senderNum); const n = W.amount(ctx.args[0], a.coins);
      if (!n) return ctx.reply(`Use ${p()}deposit <amount|all>`); if (n > a.coins) return ctx.reply(`You only have ${coin(a.coins)}.`);
      a.coins -= n; a.bank += n; W._store.save(); return ctx.reply(`🏦 Deposited ${coin(n)}. Bank: ${coin(a.bank)}`);
    },
  },
  {
    name: 'withdraw', aliases: ['wd'], category: 'ECONOMY', menu: ['withdraw <amount>'],
    run: async (ctx) => {
      const a = W.acct(ctx.senderNum); const n = W.amount(ctx.args[0], a.bank);
      if (!n) return ctx.reply(`Use ${p()}withdraw <amount|all>`); if (n > a.bank) return ctx.reply(`Your bank only has ${coin(a.bank)}.`);
      a.bank -= n; a.coins += n; W._store.save(); return ctx.reply(`🏦 Withdrew ${coin(n)}. Wallet: ${coin(a.coins)}`);
    },
  },
  {
    name: 'give', aliases: ['pay', 'transfer'], category: 'ECONOMY', menu: ['give @user <amount>'],
    run: async (ctx) => {
      const t = target(ctx); if (!t) return ctx.reply(`Use ${p()}give @user <amount>`);
      const id = numberOf(t); if (id === ctx.senderNum) return ctx.reply("You can't pay yourself.");
      const a = W.acct(ctx.senderNum); const raw = ctx.args.find((x) => W.amount(x, a.coins));
      const n = W.amount(raw, a.coins); if (!n) return ctx.reply(`Use ${p()}give @user <amount>`);
      if (n > a.coins) return ctx.reply(`You only have ${coin(a.coins)}.`);
      W.acct(id); W.take(ctx.senderNum, n); W.give(id, n);
      return ctx.reply(`✅ You gave @${id} ${coin(n)}.`, { mentions: [t] });
    },
  },
  {
    name: 'richest', aliases: ['rich', 'baltop'], category: 'ECONOMY', menu: ['richest'],
    run: async (ctx) => {
      const rows = Object.entries(W._store.data.users || {}).map(([id, a]) => [id, (a.coins || 0) + (a.bank || 0)]).filter((r) => r[1] > 0).sort((x, y) => y[1] - x[1]).slice(0, 10);
      if (!rows.length) return ctx.reply('Nobody has any coins yet. Try daily.');
      return ctx.reply(`🏆 *Richest people*\n${rows.map(([id, n], i) => `${i + 1}. @${id}: ${coin(n)}`).join('\n')}`, { mentions: rows.map(([id]) => `${id}@s.whatsapp.net`) });
    },
  },
  {
    name: 'shop', category: 'ECONOMY', menu: ['shop'],
    run: async (ctx) => ctx.reply(`🛒 *Shop*\n${Object.entries(ITEMS).map(([k, v]) => `• ${k}: ${coin(v.price)}, ${v.desc}`).join('\n')}\n\nBuy: ${p()}buy <item> | Sell back (half price): ${p()}sell <item>`),
  },
  {
    name: 'buy', category: 'ECONOMY', menu: ['buy <item>'],
    run: async (ctx) => {
      const k = (ctx.args[0] || '').toLowerCase(); const it = ITEMS[k]; if (!it) return ctx.reply(`Pick an item from ${p()}shop`);
      const q = Math.min(20, Math.max(1, parseInt(ctx.args[1], 10) || 1)); const a = W.acct(ctx.senderNum);
      if (k !== 'padlock' && (a.inv[k] || 0) + q > 1) return ctx.reply(`You already have a ${k}.`);
      const cost = it.price * q; if (a.coins < cost) return ctx.reply(`That costs ${coin(cost)}. You have ${coin(a.coins)}.`);
      a.coins -= cost; a.inv[k] = (a.inv[k] || 0) + q; W._store.save(); return ctx.reply(`✅ Bought ${q} ${k} for ${coin(cost)}.`);
    },
  },
  {
    name: 'sell', category: 'ECONOMY', menu: ['sell <item>'],
    run: async (ctx) => {
      const k = (ctx.args[0] || '').toLowerCase(); const it = ITEMS[k]; const a = W.acct(ctx.senderNum);
      if (!it || !has(a, k)) return ctx.reply(`You don't have that. See ${p()}inventory`);
      a.inv[k] -= 1; const n = Math.floor(it.price / 2); a.coins += n; W._store.save(); return ctx.reply(`💵 Sold 1 ${k} for ${coin(n)}.`);
    },
  },
  {
    name: 'inventory', aliases: ['inv', 'bag'], category: 'ECONOMY', menu: ['inventory'],
    run: async (ctx) => {
      const a = W.acct(ctx.senderNum); const rows = Object.entries(a.inv).filter(([, v]) => v > 0);
      return ctx.reply(rows.length ? `🎒 *Your items*\n${rows.map(([k, v]) => `• ${k} x${v}`).join('\n')}` : `🎒 Empty. See ${p()}shop`);
    },
  },
  {
    name: 'gamble', aliases: ['bet'], category: 'ECONOMY', menu: ['gamble <amount>'],
    run: async (ctx) => {
      ctx.commandName = 'gamble'; const r = ensureBet(ctx, ctx.args[0]); if (r.err) return ctx.reply(r.err);
      const left = W.cooldown(ctx.senderNum, 'gamble', 5000); if (left) return ctx.reply('Slow down a little.');
      if (chance(0.45)) { W.give(ctx.senderNum, r.bet * 2); return ctx.reply(`🎰 You won ${coin(r.bet)}! Wallet: ${coin(W.acct(ctx.senderNum).coins)}`); }
      W.take(ctx.senderNum, r.bet); return ctx.reply(`🎰 You lost ${coin(r.bet)}. Wallet: ${coin(W.acct(ctx.senderNum).coins)}`);
    },
  },
  {
    name: 'dd', aliases: ['doubleornothing'], category: 'ECONOMY', menu: ['dd <amount>'],
    run: async (ctx) => {
      ctx.commandName = 'dd'; const r = ensureBet(ctx, ctx.args[0]); if (r.err) return ctx.reply(r.err);
      const left = W.cooldown(ctx.senderNum, 'gamble', 5000); if (left) return ctx.reply('Slow down a little.');
      if (chance(0.4)) { W.give(ctx.senderNum, r.bet); return ctx.reply(`🎲 Double! +${coin(r.bet)}`); }
      W.take(ctx.senderNum, r.bet); return ctx.reply(`🎲 Nothing. -${coin(r.bet)}`);
    },
  },
  {
    name: 'roulette', category: 'ECONOMY', menu: ['roulette <amount> <red|black|green|0-36>'],
    run: async (ctx) => {
      ctx.commandName = 'roulette'; const r = ensureBet(ctx, ctx.args[0]); if (r.err) return ctx.reply(r.err);
      const pickd = String(ctx.args[1] || '').toLowerCase();
      const isNum = /^\d+$/.test(pickd) && Number(pickd) >= 0 && Number(pickd) <= 36;
      if (!isNum && !['red', 'black', 'green'].includes(pickd)) return ctx.reply(`Use ${p()}roulette <amount> <red|black|green|0-36>`);
      const left = W.cooldown(ctx.senderNum, 'gamble', 5000); if (left) return ctx.reply('Slow down a little.');
      const spin = crypto.randomInt(0, 37); const reds = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
      const colour = spin === 0 ? 'green' : reds.has(spin) ? 'red' : 'black';
      let mult = 0; if (isNum) mult = Number(pickd) === spin ? 35 : 0; else if (pickd === colour) mult = colour === 'green' ? 14 : 1;
      W.take(ctx.senderNum, r.bet); if (mult) W.give(ctx.senderNum, r.bet * (mult + 1));
      return ctx.reply(`🎡 The ball landed on *${spin} ${colour}*.\n${mult ? `You won ${coin(r.bet * mult)}! 🎉` : `You lost ${coin(r.bet)}.`}\nWallet: ${coin(W.acct(ctx.senderNum).coins)}`);
    },
  },
  {
    name: 'blackjack', aliases: ['bj'], category: 'ECONOMY', menu: ['blackjack <amount>', 'hit', 'stand'],
    run: async (ctx) => {
      ctx.commandName = 'blackjack'; if (bj.has(ctx.senderNum)) return ctx.reply(`You have a game going. ${p()}hit or ${p()}stand`);
      const r = ensureBet(ctx, ctx.args[0]); if (r.err) return ctx.reply(r.err);
      W.take(ctx.senderNum, r.bet);
      const d = deck(); const g = { id: ctx.senderNum, bet: r.bet, deck: d, player: [d.pop(), d.pop()], dealer: [d.pop(), d.pop()], at: Date.now() };
      bj.set(ctx.senderNum, g);
      if (blackjackValue(g.player) === 21) return bjFinish(ctx, g, true);
      return ctx.reply(`🃏 You: ${show(g.player)} (${blackjackValue(g.player)})\nDealer: ${g.dealer[0].r}${g.dealer[0].s} ?\n\n${p()}hit or ${p()}stand`);
    },
  },
  {
    name: 'hit', category: 'ECONOMY', hidden: true,
    run: async (ctx) => {
      const g = bj.get(ctx.senderNum); if (!g) return ctx.reply(`No game. Start: ${p()}blackjack <amount>`);
      g.player.push(g.deck.pop()); const v = blackjackValue(g.player);
      if (v >= 21) return bjFinish(ctx, g, false);
      return ctx.reply(`🃏 You: ${show(g.player)} (${v})\nDealer: ${g.dealer[0].r}${g.dealer[0].s} ?\n\n${p()}hit or ${p()}stand`);
    },
  },
  {
    name: 'stand', category: 'ECONOMY', hidden: true,
    run: async (ctx) => { const g = bj.get(ctx.senderNum); if (!g) return ctx.reply(`No game. Start: ${p()}blackjack <amount>`); return bjFinish(ctx, g, true); },
  },
  // owner tools
  {
    name: 'addcoins', category: 'OWNER', ownerOnly: true, menu: ['addcoins @user <amount>'],
    run: async (ctx) => { const t = target(ctx); const n = W.amount(ctx.args.find((x) => W.amount(x, 0)), 0); if (!t || !n) return ctx.reply(`Use ${p()}addcoins @user <amount>`); W.give(numberOf(t), n); return ctx.reply(`Added ${coin(n)} to @${numberOf(t)}.`, { mentions: [t] }); },
  },
  {
    name: 'takecoins', category: 'OWNER', ownerOnly: true, menu: ['takecoins @user <amount>'],
    run: async (ctx) => { const t = target(ctx); const n = W.amount(ctx.args.find((x) => W.amount(x, 0)), 0); if (!t || !n) return ctx.reply(`Use ${p()}takecoins @user <amount>`); const got = W.take(numberOf(t), n); return ctx.reply(`Took ${coin(got)} from @${numberOf(t)}.`, { mentions: [t] }); },
  },
  {
    name: 'resetuser', category: 'OWNER', ownerOnly: true, menu: ['resetuser @user'],
    run: async (ctx) => { const t = target(ctx); if (!t) return ctx.reply(`Use ${p()}resetuser @user`); delete W._store.data.users[numberOf(t)]; W._store.save(); return ctx.reply(`Reset @${numberOf(t)}'s coins and items.`, { mentions: [t] }); },
  },
];
