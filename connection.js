// WhatsApp connection (Baileys). Logs in with a PAIRING CODE so you can
// link it from the same iPhone (no QR scanning needed).
const fs = require('fs');
const path = require('path');
const baileys = require('./wa');
const pino = require('pino');
const config = require('./config');
const log = require('./logger');
const db = require('./db');
const { usePgAuthState } = require('./pgAuthState');

const { default: makeWASocket, useMultiFileAuthState, makeCacheableSignalKeyStore, DisconnectReason, fetchLatestBaileysVersion, Browsers } = baileys;

const state = { status: 'starting', startedAt: Date.now(), sock: null };
let retries = 0;

// A login that never finished (or that WhatsApp logged out) is useless and can make every restart fail with "logged out".
// Wipe Lumi's own login (never the paired numbers' logins) so the next start asks for a fresh pairing code.
async function wipeMainAuth(useDb) {
  try {
    if (useDb) { await db.delMainAuth(); return; }
    for (const name of fs.readdirSync(config.authDir)) {
      if (name === 'paired') continue; // linked friends' sessions live here
      fs.rmSync(path.join(config.authDir, name), { recursive: true, force: true });
    }
  } catch (e) { if (!e || e.code !== 'ENOENT') log.warn('Could not clear the old login:', e && e.message); }
}
// At most 10 automatic fresh starts an hour, so a real problem can't loop forever.
const repairs = [];
const canRepair = () => { const now = Date.now(); while (repairs.length && now - repairs[0] > 3600000) repairs.shift(); if (repairs.length >= 10) return false; repairs.push(now); return true; };

async function start(onMessage) {
  const useDb = db.enabled();
  const { state: auth, saveCreds } = useDb ? await usePgAuthState() : await useMultiFileAuthState(config.authDir);
  const silent = pino({ level: 'silent' });
  if (useDb) auth.keys = makeCacheableSignalKeyStore(auth.keys, silent);
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    auth,
    logger: silent,
    printQRInTerminal: false,
    browser: Browsers.ubuntu('Chrome'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
  });
  state.sock = sock;

  sock.ev.on('creds.update', saveCreds);

  let pairingRequested = false;
  sock.ev.on('connection.update', async (u) => {
    const { connection, lastDisconnect, qr } = u;

    if (qr && !sock.authState.creds.registered && !pairingRequested) {
      pairingRequested = true;
      if (!config.pairingNumber) {
        log.warn('Not linked yet. Add PAIRING_NUMBER (digits, with country code) to Secrets and restart.');
      } else {
        try {
          const code = await sock.requestPairingCode(config.pairingNumber);
          const n = String(config.pairingNumber); const shown = `+${n.slice(0, 3)}${'•'.repeat(Math.max(0, n.length - 6))}${n.slice(-3)}`;
          console.log(`\n=== PAIRING CODE: ${String(code).replace(/(.{4})(.+)/, '$1-$2')} ===`);
          console.log(`This code links the WhatsApp account ${shown} (the PAIRING_NUMBER setting). Type it into THAT account within a minute or two.`);
          console.log('WhatsApp > Settings > Linked Devices > Link a Device > "Link with phone number instead"\n');
        } catch (e) {
          log.error('Could not get pairing code:', e.message);
        }
      }
    }

    if (connection) state.status = connection;
    if (connection === 'open') {
      retries = 0;
      log.info('WhatsApp connected.');
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      const registered = Boolean(sock.authState && sock.authState.creds && sock.authState.creds.registered);
      if (code === DisconnectReason.connectionReplaced) {
        // Another copy of Lumi is using this login (e.g. during a redeploy). Don't fight it.
        state.status = 'replaced';
        log.error('Connection replaced: another Lumi instance is running with this login. Stopping this one.');
        return;
      }
      if (code === DisconnectReason.loggedOut || !registered) {
        // Logged out, or the pairing was never completed (code expired / not entered / rejected): start over with a fresh code.
        await wipeMainAuth(useDb);
        if (!canRepair()) {
          state.status = 'logged-out';
          log.error('Not linked. Too many tries in the last hour. Restart Lumi to get a new pairing code.');
          return;
        }
        state.status = 'pairing';
        log.warn(registered || code === DisconnectReason.loggedOut ? 'Logged out of WhatsApp. Getting a fresh pairing code in 5s...' : `Pairing was not completed (code ${code}). Getting a fresh pairing code in 3s...`);
        retries = 0;
        setTimeout(() => start(onMessage).catch((e) => log.error('Restart failed:', e.message)), registered ? 5000 : 3000);
        return;
      }
      const delay = Math.min(30000, 2000 * 2 ** Math.min(retries++, 4));
      log.warn(`Connection closed (code ${code}). Reconnecting in ${Math.round(delay / 1000)}s...`);
      setTimeout(() => start(onMessage).catch((e) => log.error('Reconnect failed:', e.message)), delay);
    }
  });

  require('./scheduler').setSock(sock);
  sock.ev.on('group-participants.update', (ev) => { require('./greet').onParticipants(sock, ev); });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      try { await onMessage(sock, msg); } catch (e) { log.error('Message handler error:', e.message); }
    }
  });
}

module.exports = { start, state };
