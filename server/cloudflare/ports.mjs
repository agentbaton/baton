// What server/core needs on Cloudflare, shared by the Worker (public routes) and AccountObject (everything
// authenticated): core's env from Worker variables, the deployment key, the Bridge package, the push relay.
import { createServer } from '../core/app.mjs';
import { createAuth } from '../core/auth.mjs';
import { createDevices } from '../core/devices.mjs';
import { createNotifications } from '../core/notifications.mjs';

export const MAX_FRAME_BYTES = 1048576;
const NO_BODY = new Set([101, 204, 205, 304]);
const envs = new WeakMap();

export function coreEnv(env) {
  if (!envs.has(env)) {
    envs.set(env, { OPEN_REGISTRATION: env.OPEN_REGISTRATION, WEB_URL: env.WEB_URL, API_URL: env.API_URL, INSTALL_URL: env.INSTALL_URL, APP_VERSION: env.APP_VERSION,
      BRIDGE_VERSION: env.BRIDGE_VERSION, ACCOUNT_ID: env.ACCOUNT_ID, API_KEY_NAME: env.API_KEY_NAME, ORIGIN_SECRET: env.ORIGIN_SECRET,
      WS_API_ENDPOINT: `${env.API_URL}/ws`, CONNECTIONS_TABLE: 'relay', PUSH_RELAY_URL: env.PUSH ? 'https://push/' : '',
      NOTIFICATION_FEED: 'off', TOKENS_BY_ACCOUNT: '1', API_ENTRIES: env.API_ENTRIES, RELAY_IPS: env.RELAY_IPS,
      IP_TOKEN_KEY: env.IP_TOKEN_KEY, LAST_SEEN: 'off', PAIR_PUSH: '1' });
  }
  return envs.get(env);
}

// The push relay Worker over its service binding: same body and reply as the Lambda relay.
async function relayPost(env, body, timeoutSec) {
  const reply = await env.PUSH.fetch('https://push/', { method: 'POST', headers: { 'content-type': 'application/json' }, body,
    signal: AbortSignal.timeout(Math.max(1, timeoutSec * 1000)) });
  return { status: reply.status, data: await reply.text() };
}

// 3 or 10 a minute, whichever core's `max` allows. A failing limiter lets the request through (no key or address logged).
async function rateLimit(env, key, max) {
  try {
    return (await (max >= 10 ? env.RATE_LIMIT_10 : env.RATE_LIMIT).limit({ key })).success;
  } catch (error) {
    console.log(`rate limit unavailable: ${error.name}`);
    return true;
  }
}

// ports: table, sockets, rpcInfo (the caller's).
// Also core's auth, device rows and notifications, for sockets and alerts.
export function server(env, ports) {
  const all = { env: coreEnv(env), log: console.log, currentKey: async () => env.API_KEY ?? '',
    presign: async () => (env.FILES ? `${env.API_URL}/bridge.tar.gz` : null),
    relayPost: (url, body, timeoutSec) => relayPost(env, body, timeoutSec),
    limit: env.RATE_LIMIT ? (key, max) => rateLimit(env, key, max) : undefined, ...ports };
  return { ...createServer(all), auth: createAuth(all), devices: createDevices(all.table), notifications: createNotifications(all) };
}

// Hosted per-account limits (Worker vars MAX_APPS, MAX_BRIDGES, MAX_DAY): sockets, and a day's incoming frames (account.mjs spend).
export const limits = (env) => ({ apps: Number(env.MAX_APPS) || 20, bridges: Number(env.MAX_BRIDGES) || 5, day: Number(env.MAX_DAY) || 600_000 });
// The `[ws, attachment]` Apps beyond `max`, least recently active first: closed to admit a new one.
export const leastActive = (apps, max) => [...apps].sort(([, a], [, b]) => (a.activeAt ?? a.connectedAt) - (b.activeAt ?? b.connectedAt))
  .slice(0, Math.max(0, apps.length - max));
// A Bridge of another device than `max` online ones is refused; one of the same device replaces its old socket.
export const bridgesFull = (bridges, device, max) => bridges.filter(([, a]) => !device || a.device !== device).length >= max;

export const toResponse = (out, method) => new Response(method === 'HEAD' || NO_BODY.has(out.status) ? null : out.body,
  { status: out.status, headers: out.headers });

// Accepted, then closed: browsers and Node cannot read an upgrade's status (4401 bad credential, 4403 wrong role).
export function refuse(code, reason = '') {
  const [client, socket] = Object.values(new WebSocketPair());
  socket.accept();
  socket.close(code, reason);
  return new Response(null, { status: 101, webSocket: client });
}

// An object's refusal, turned into refuse() by the Worker: a socket accepted in the object, or a body it waits for, would keep the
// object awake (billed) for as long as the client likes.
export const refusal = (code, reason = '') => new Response(null, { status: 403, headers: { 'x-baton-refuse': `${code} ${reason}` } });
export function answer(response) {
  const [code, reason] = (response.headers.get('x-baton-refuse') ?? '').split(' ');
  return code ? refuse(Number(code), reason) : response;
}
