// The hosted service's Worker: static files are served by Workers static assets without running this code
// (`/` aside); REST and /ws go to the caller's AccountObject, found from the credential itself (tokens
// `bt_<account>_…`, the deployment key → ACCOUNT_ID); public routes run here.
import { PUBLIC } from '../core/app.mjs';
import { TOKEN } from '../core/auth.mjs';
import { compareDigest, sha256 } from '../core/util.mjs';
import { UNAUTHORIZED, rateLimit, refuse, server, toResponse } from './ports.mjs';
import { createTable, indexObject } from './store.mjs';

export { AccountObject, IndexObject } from './account.mjs';

// Public routes (recover, claim) may replace a token: its sockets close in its account's object; ids carry the account.
const remote = (env) => {
  const object = (account) => env.ACCOUNT.get(env.ACCOUNT.idFromName(account));
  const call = (id, method, data) => { const [account, socket] = id.split(':'); return object(account).sockets(method, [null, socket, data]); };
  return { query: async (account, role, device) => (await object(account).sockets('query', [null, role, device]))
    .map((record) => ({ ...record, connectionId: `${account}:${record.connectionId}` })),
  get: (id) => { const [account, socket] = id.split(':'); return object(account).sockets('get', [socket]); },
  post: (_, id, data) => call(id, 'post', data), deleteConnection: (_, id) => call(id, 'deleteConnection'), handleDisconnect: async () => {},
  disconnectRemovedBridge: (account, endpoint, device) => object(account).sockets('disconnectRemovedBridge', [account, endpoint, device]) };
};
let publicServer;

function accountOf(credential, env) {
  if (credential.startsWith('bt_')) return TOKEN.exec(credential)?.[1] ?? null;
  return env.API_KEY && env.ACCOUNT_ID && credential && compareDigest(credential, env.API_KEY) ? env.ACCOUNT_ID : null;
}

// A made-up token still wakes an account's object (billed): an address with over 10 bad ones a minute is refused here for a
// minute, before any object. Kept per isolate; accounts that signed in here go on (others may share the address), and the
// relay's address, many users', is never refused.
const refusedUntil = new Map();
const signedIn = new Set();
async function refused(env, ip) {
  if ((env.RELAY_IPS ?? '').split(',').includes(ip) || await rateLimit(env, `auth#${ip}`, 10)) return;
  if (refusedUntil.size > 1000) refusedUntil.clear();
  refusedUntil.set(ip, Date.now() + 60_000);
}

const tooMany = () => Response.json({ error: 'rate_limited' }, { status: 429 });
const notFound = () => new Response('Not Found', { status: 404 });

// Hosts: API_URL serves REST, /ws and the Bridge package; WEB_URL the web app (`/`; files come from static
// assets on every host); /install and /install.ps1 answer anywhere (the install domain). One host may be both.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const api = new URL(env.API_URL);
    const entries = (env.API_ENTRIES ?? '').split(',').filter(Boolean).map((entry) => new URL(entry).host); // the relay's hosts
    const [onApi, onWeb] = [url.host === api.host || entries.includes(url.host), url.host === new URL(env.WEB_URL).host];
    if (onApi && /^\/v1(\/|$)/.test(url.pathname)) url.pathname = url.pathname.slice(3) || '/';
    if (url.pathname === '/install.ps1') {
      url.pathname = '/install';
      url.searchParams.set('platform', 'windows');
    }
    const path = url.pathname;
    if (path === '/') return onWeb ? env.ASSETS.fetch(new Request(new URL('/index.html', url), request)) : notFound();
    if (path === '/bridge.tar.gz' && onApi) {
      const [object, sig] = await Promise.all([env.FILES?.get('install/bridge.tar.gz'), env.FILES?.get('install/bridge.tar.gz.sig')]);
      return object ? new Response(object.body, { headers: { 'content-type': 'application/gzip', etag: object.httpEtag, 'cache-control': 'no-cache',
        'x-amz-meta-sig': sig ? await sig.text() : '' } }) : notFound();
    }
    if (!(path === '/install' || (onApi && /^\/(api\/|auth\/|ws$)/.test(path)))) return notFound();

    const headers = new Headers(request.headers);
    headers.delete('x-baton-account');
    const { country = '', continent = '', longitude } = request.cf ?? {};
    headers.set('cf-ipcountry', country);
    headers.set('x-baton-edge', JSON.stringify({ continent, lon: Number(longitude) })); // where to place a new account
    headers.delete('accept-encoding'); // the edge compresses; core's gzip would be compressed again
    // Install scripts name the server from these: always the API host, whichever host was asked.
    headers.set('host', api.host);
    headers.set('x-forwarded-proto', 'https');
    url.host = api.host;
    // As API Gateway: the address that connected comes last, so only a caller holding ORIGIN_SECRET picks another one.
    const ip = request.headers.get('cf-connecting-ip') ?? '';
    const hops = (headers.get('x-forwarded-for') ?? '').split(',').map((hop) => hop.trim()).filter(Boolean);
    if (hops.at(-1) !== ip) headers.set('x-forwarded-for', [...hops, ip].join(', '));

    const upgrade = request.headers.get('upgrade')?.toLowerCase() === 'websocket';
    publicServer ||= server(env, { table: createTable(env), sockets: remote(env), rpcInfo: async () => null,
      place: (account, hint) => env.ACCOUNT.get(env.ACCOUNT.idFromName(account), hint ? { locationHint: hint } : {}).colo() });
    if (path === '/api/pair/wait' && upgrade) {
      if (await publicServer.perIp('waiting', { headers, clientIp: ip }, 10).catch(() => true)) return tooMany();
      const pk = `PAIR#${await sha256(headers.get('x-pair-code') ?? '')}`;
      headers.set('x-pair-key', pk);
      return indexObject(env, pk).fetch(new Request(url, { headers }));
    }

    let account;
    if (path === '/ws') {
      if (!upgrade) return new Response('Expected a WebSocket upgrade', { status: 426 });
      const credential = url.searchParams.get('apiKey') ?? '';
      account = accountOf(credential, env);
      if (!account) return credential.startsWith('bt_') ? new Response('Unauthorized', { status: 401 }) : refuse(4401, 'unauthorized');
    } else if (path.startsWith('/api/') && !PUBLIC.has(path)) {
      account = accountOf(headers.get('x-api-key') ?? '', env);
    }
    if (account) headers.set('x-baton-account', account);
    const forwarded = new Request(url, { method: request.method, headers, body: request.body });
    if (account) {
      if (refusedUntil.get(ip) > Date.now() && !signedIn.has(account)) return tooMany();
      const response = await env.ACCOUNT.get(env.ACCOUNT.idFromName(account)).fetch(forwarded);
      if (response.status === 401 || response.headers.has(UNAUTHORIZED)) await refused(env, ip);
      else if (request.method !== 'OPTIONS' && signedIn.size < 10_000) signedIn.add(account);
      return response;
    }
    return toResponse(await publicServer.handle(forwarded, { path, clientIp: ip, scheme: 'https' }), request.method);
  },
};
