// `bridge.mjs pair` (docs/v2-accounts-design.md §5): a computer without K joins the account of the App that
// scans its code; one with K shows a code that adds a new App. The QR codes carry the secret K is sealed
// under, so they are printed only to an interactive terminal, never to the service's logs.
import { randomBytes } from 'crypto';
import fs from 'fs';
import { createInterface } from 'readline/promises';
import qrcode from 'qrcode-terminal';
import WebSocket from 'ws';
import { BRIDGE_HOME, CONFIG_PATH, bridgeCommand, saveConfig } from './config.mjs';
import { deviceNameTag, fingerprint, openPair, pairCode, recoveryOf, sealPair } from './e2ee-node.mjs';
import { pickEntry, vouched } from './entry.mjs';
import { runningBridgePid } from './instance-lock.mjs';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(config, path, body, fetchImpl = fetch) {
  try { return await request(config.entry || config.server, config, path, body, fetchImpl); } catch (error) {
    // The relay's one shared address may have used up a per-address limit: this computer's own address then.
    if (error.status !== 429 || !config.entry || config.entry === config.server) throw error;
    return request(config.server, config, path, body, fetchImpl);
  }
}

async function request(base, config, path, body, fetchImpl) {
  const res = await fetchImpl(`${base}${path}`, {
    method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), signal: AbortSignal.timeout(15_000),
    headers: { 'Content-Type': 'application/json', ...(config.apiKey ? { 'x-api-key': config.apiKey } : {}),
      ...(base !== config.server && vouched.token ? { 'x-baton-ip': vouched.token } : {}) },
  });
  const reply = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(reply.detail || `HTTP ${res.status}`), { status: res.status });
  return reply;
}

// One secret per link (`p`): the server sees only pairCode(p), and K is sealed under p. `web` (the server's reply)
// is where the App is served; that page knows its API server, so the link needs only the fragment.
// A computer's link also names it (`n`): the fragment never reaches the server, which knows the computer by a random ID.
const link = (kind, p, web, server, name = '') => `${web || server}/#${kind}=${p.toString('base64url')}${name ? `&n=${encodeURIComponent(name)}` : ''}`;
const sealed = (config, t, code) => sealPair(t, Buffer.from(config.accountKey, 'base64'), code);

function show(print, url) {
  qrcode.generate(url, { small: true }, (qr) => print(qr));
  print(`Start URL: ${url}`);
}

// One socket on which the server says that an App approved the code: 'approved', 'expired', a refused upgrade's status, or 'closed'.
const listen = (base, { code, poll }, end) => new Promise((resolve) => {
  const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/api/pair/wait`, { handshakeTimeout: 15_000,
    headers: { 'x-pair-code': code, 'x-pair-poll': poll, ...(vouched.token ? { 'x-baton-ip': vouched.token } : {}) } });
  let heard = true, timer;
  ws.on('open', () => { timer = setInterval(() => {
    if (!heard || Date.now() > end) return ws.terminate(); // a dead network may never close it
    heard = false;
    ws.send('{"action":"realtime_ping"}');
  }, 10_000); });
  const done = (result) => { clearInterval(timer); resolve(result); ws.terminate(); };
  ws.on('message', (data) => { heard = true; if (String(data).includes('"approved"')) done('approved'); });
  ws.on('unexpected-response', (_request, response) => done(response.statusCode));
  ws.on('close', (code) => done(code === 4404 ? 'expired' : 'closed'));
  ws.on('error', () => {}); // close follows
});

// Waits on that socket, reconnecting (a new one hears of an approval made meanwhile); false once the code expired.
async function approval(config, pair, end, sleep) {
  let base = config.entry || config.server;
  for (let delay = 1000; Date.now() < end; delay = Math.min(delay * 2, 30_000)) {
    const since = Date.now();
    const result = await listen(base, pair, end);
    if (result === 'approved' || result === 'expired') return result === 'approved';
    if (result === 429) base = config.server; // as call(): the relay's shared address may be over the limit
    if (Date.now() - since > 60_000) delay = 1000;
    await sleep(delay * (0.5 + Math.random() / 2));
  }
  return false;
}

// Resolves with the config to save once an App approved this computer; rejects when the code expires (12 hours). A server with
// `push` (Cloudflare) tells it of the approval, so an unused code costs nothing; a self-hosted AWS one is asked.
export async function join(config, { print = console.log, sleep = pause, fetchImpl = fetch } = {}) {
  const original = config;
  // The account is placed near this computer's entry. The host name stays the display name, sealed (ws.mjs).
  config = { ...config, entry: await pickEntry(config.server, fetchImpl),
    deviceDisplayName: [...(config.deviceDisplayName || config.deviceName || '')].slice(0, 64).join(''), deviceName: `pc-${randomBytes(4).toString('hex')}` };
  const t = randomBytes(16);
  const { code, poll, expiresIn, web, push } = await call(config, '/api/pair/start', { deviceName: config.deviceName, code: pairCode(t) }, fetchImpl);
  print('\nScan with the Baton app on your phone to add this computer:');
  show(print, link('j', t, web, config.server, config.deviceDisplayName));
  const expired = new Error('This code has expired. Run the same command again for a new one.');
  // Until the server calls the code expired (RFC 8628), not by this clock: an approval made at the end is collected.
  const start = Date.now(), end = start + (expiresIn + 120) * 1000;
  if (push && !(await approval(config, { code, poll }, end, sleep))) throw expired;
  let failed = 0; // the last request's error status (-1: no reply)
  for (; Date.now() < end; await sleep(failed === 429 || (!push && Date.now() - start > 600_000) ? 10_000 : 2000)) {
    // Approved but refused (409: the account has no room) is final; anything else is asked again.
    const reply = await call(config, '/api/pair/wait', { code, poll }, fetchImpl)
      .catch((error) => ({ error }));
    const status = reply.error && (reply.error.status ?? -1);
    // The token is given once: a reply lost on its way needs a new code.
    if (status === 404 && failed && failed !== 429) { print('\nThe connection dropped while joining; scan once more.'); return join(original, { print, sleep, fetchImpl }); }
    if (status === 404) throw expired;
    if (status === 409) throw reply.error;
    failed = status ?? 0;
    if (reply.error || reply.pending) continue;
    const k = openPair(t, reply.sealed, code);
    // The server names the account's current key (`head`, a fingerprint): K must be that key.
    if (k?.length !== 32 || (reply.head && fingerprint(k) !== reply.head)) throw new Error('the key received is not the account\'s; not joining');
    // An App names itself; a computer that approved for one is known by its random ID only.
    print(/^pc-[0-9a-f]{8}$/.test(reply.approvedBy ?? '') ? 'Joined' : `Joined, approved by ${reply.approvedBy}`);
    return { ...config, apiKey: reply.token, accountKey: k.toString('base64'), accountKeyAt: Date.now(), accounts: true };
  }
  throw expired;
}

// A link that adds new Apps to this computer's account until it expires (`pair`, the App's `pair_invite`).
export async function createInvite(config) {
  const t = randomBytes(16);
  const code = pairCode(t);
  const { expiresIn, web } = await call(config, '/api/pair/create', { code, sealed: sealed(config, t, code) });
  return { link: link('c', t, web, config.server), expiresIn };
}

// Adds the computer that printed `url` to this computer's account (`pair <link>`, the App's `pair_approve`).
export function approveJoin(config, url) {
  const params = new URLSearchParams(String(url).split('#')[1] || '');
  if (!params.get('j')) throw new Error('not a computer\'s join code');
  // Older links: `j` is the code itself and `t` the secret.
  const t = Buffer.from(params.get('t') || params.get('j'), 'base64url');
  const code = params.get('t') ? params.get('j') : pairCode(t);
  const name = params.get('n') || '';
  const nameTag = name ? deviceNameTag(Buffer.from(config.accountKey, 'base64'), name) : '';
  return call(config, '/api/pair/approve', { code, sealed: sealed(config, t, code), nameTag })
    .then((reply) => ({ ...reply, displayName: name || reply.deviceName }));
}

// A device left (`recovery_reset`) while this computer was away or just now: a new recovery key R, which the first
// computer to send it sets (the server keeps the first). Returns whether this one did.
export async function renewRecovery(config) {
  const { hosted, phraseSealed } = await call(config, '/api/bridge/devices');
  if (!hosted || phraseSealed) return false;
  return (await call(config, '/api/account/recovery', recoveryOf(randomBytes(32), Buffer.from(config.accountKey, 'base64')))).ok;
}

// `leave`: joins another account with the same server and device fields. config.json is written, and the
// old one backed up, only once the join succeeded; an abort or a failure leaves the old account in place.
export async function leave(config, options) {
  const credentials = ['apiKey', 'accountKey', 'accountKeyAt', 'accounts'];
  const next = await join(Object.fromEntries(Object.entries(config).filter(([k]) => !credentials.includes(k))), options);
  fs.writeFileSync(`${CONFIG_PATH}.bak-${Date.now()}`, JSON.stringify(config, null, 2), { mode: 0o600 });
  saveConfig(next);
  // Only then the old account forgets this computer (the running Bridge restarts into the new one, ws.mjs); if this
  // fails it stays listed there, offline, until removed in the App.
  await call(config, '/api/tokens/revoke', {}, options?.fetchImpl).catch((error) => console.error(`Not removed from the old account: ${error.message}`));
  return next;
}

export async function runPair() {
  const leaving = process.argv[2] === 'leave';
  const target = leaving ? undefined : process.argv[3];
  let config;
  try { config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8')); } catch {
    console.error('No Bridge config; run the install command first.');
    return 1;
  }
  if (config.accountKey && target) {
    console.log(`Added ${(await approveJoin(config, target)).displayName}`);
    return 0;
  }
  if (!process.stdout.isTTY) {
    console.error(`Run \`${bridgeCommand(leaving ? 'leave' : 'pair')}\` in a terminal: its QR code is shown only there.`);
    return 1;
  }
  if (leaving && config.apiKey) {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    const asking = new AbortController();
    prompt.on('SIGINT', () => asking.abort());
    const answer = await prompt.question('Move this computer out of its current account? [y/N] ', asking).catch(() => '');
    prompt.close();
    if (!/^y(es)?$/i.test(answer.trim())) return 0;
    await leave(config);
    // Like after an update, the service manager restarts a Bridge that exits non-zero: SIGHUP makes it do so
    // (Windows has no SIGHUP; SIGTERM there terminates it with code 1, which bridge-launcher.mjs restarts).
    const pid = await runningBridgePid(BRIDGE_HOME).catch(() => 0);
    if (pid) process.kill(pid, process.platform === 'win32' ? 'SIGTERM' : 'SIGHUP');
    console.log(pid ? 'The Bridge is restarting in the new account.' : 'The Bridge uses the new account when it starts.');
    return 0;
  }
  if (!config.accountKey && config.apiKey) {
    console.error('This computer has no account key yet; open the Baton app once, then try again.');
    return 1;
  }
  if (!config.accountKey) {
    saveConfig(await join(config));
    return 0;
  }
  const { link: invite, expiresIn } = await createInvite(config);
  console.log(`\nScan with the Baton app on a new phone, or open the link in a browser, to add it (valid ${Math.round(expiresIn / 60)} minutes):`);
  show(console.log, invite);
  console.log(`To move this computer to another account, run: ${bridgeCommand('leave')}`);
  return 0;
}
