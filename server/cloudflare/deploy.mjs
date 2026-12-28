#!/usr/bin/env node
// Development deploy of the hosted service through the Cloudflare API (no wrangler). Idempotent.
//   node server/cloudflare/deploy.mjs --name pr2-baton --bucket pr2-baton-files --api-domain api.agentbaton.app \
//     [--bucket-regions apac,enam,weur] [--web-domain web.agentbaton.app] [--install-domain agentbaton.app] [--zone <zone id>] [--secrets <json file>]
//     [--relay] [--skip-build] [--rate-limit [--rate-limit-hosts <host,...>]] [--rate-limit-namespace 1001] [--max-apps 20] [--max-bridges 5] [--max-day 600000] [--relay-domain <host> --relay-ips <ip,...>] [--zero-rtt]
// The API host serves REST, /ws and the Bridge package. A web host of its own gets the web app from <name>-web, a Worker of
// static files only, whose requests (missing files too) are free; the install domain's routes /install and /install.ps1 (the
// scripts always name the API host) go there as well, the rest of that host stays someone else's (the homepage).
// env: CF_ACCOUNT_ID, CF_API_TOKEN. --secrets: { API_KEY, API_KEY_NAME, ORIGIN_SECRET?, R2_API_TOKEN?, R2_PARENT_KEY_ID? }.
// --rate-limit adds the zone's rate-limiting rule for the API hosts and --rate-limit-hosts (others of the zone that run Workers; the plan has one rule); --rate-limit-namespace: the RATE_LIMIT binding's id (Workers on one id share their counts). --relay-domain: the mainland-China relay's host (docs/v2-cn-relay.md),
// a DNS-only record per --relay-ips address, answered only from those. --zero-rtt turns on the zone's TLS 0-RTT. --max-apps / --max-bridges / --max-day: an account's sockets and daily frames (defaults in ports.mjs).
// --relay first deploys push-relay/worker.mjs as <name>-push with the APNs key read from stdin (the relay's SSM JSON).
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { PUBLIC } from '../core/app.mjs';
import { installScript } from '../core/install.mjs';
import { releaseKeyModule, releaseKeys, sha256, sign, verify } from '../../scripts/sign-bridge.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const { values: flags } = parseArgs({ options: { name: { type: 'string', default: 'pr2-baton' }, bucket: { type: 'string', default: 'pr2-baton-files' }, 'bucket-regions': { type: 'string', default: '' },
  'api-domain': { type: 'string' }, 'web-domain': { type: 'string' }, 'install-domain': { type: 'string' }, zone: { type: 'string', default: '387d3d961b05753a9bb536e6545f817b' }, secrets: { type: 'string' },
  relay: { type: 'boolean', default: false }, 'skip-build': { type: 'boolean', default: false }, 'rate-limit': { type: 'boolean', default: false },
  'rate-limit-hosts': { type: 'string', default: '' }, 'max-apps': { type: 'string' }, 'max-day': { type: 'string' }, 'max-bridges': { type: 'string' }, 'rate-limit-namespace': { type: 'string', default: '1001' }, 'relay-domain': { type: 'string' },
  'relay-ips': { type: 'string', default: '' }, 'zero-rtt': { type: 'boolean', default: false } } });
const { CF_ACCOUNT_ID: ACCOUNT, CF_API_TOKEN: TOKEN } = process.env;
if (!ACCOUNT || !TOKEN) throw new Error('CF_ACCOUNT_ID and CF_API_TOKEN are required');
const API_HOST = flags['api-domain'];
const WEB_HOST = flags['web-domain'] ?? API_HOST;
const INSTALL_HOST = flags['install-domain'];
const RELAY_HOST = flags['relay-domain'];
const RELAY_IPS = flags['relay-ips'].split(',').filter(Boolean);
if (RELAY_HOST && !RELAY_IPS.length) throw new Error('--relay-domain needs --relay-ips');
const API_HOSTS = [API_HOST, RELAY_HOST].filter(Boolean).map((host) => `"${host}"`).join(' ');
const API_RULE = `baton_routes_${(API_HOST ?? '').replace(/\W/g, '_')}`;
// --bucket-regions: a bucket `<bucket>-<region>` in each, accounts use the nearest; the first is the default and holds the Bridge package.
const REGIONS = flags['bucket-regions'].split(',').filter(Boolean);
const BUCKET = REGIONS.length ? `${flags.bucket}-${REGIONS[0]}` : flags.bucket;
const domains = [...new Set([API_HOST, WEB_HOST])];
if (!API_HOST || [...domains, INSTALL_HOST ?? 'x.y'].some((d) => !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d))) throw new Error('--api-domain (and valid hostnames) required');
const API = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}`;
const DATE = '2026-04-07';
const RELAY = `${flags.name}-push`;
const WEB = WEB_HOST === API_HOST ? flags.name : `${flags.name}-web`;
// Tokens travel in WebSocket URL queries: logs must never record them. Not persisted (live tail only): nothing about users is kept.
const OBSERVABILITY = { enabled: true, redact_query_string: true, logs: { enabled: true, invocation_logs: false, persist: false, head_sampling_rate: 1 } };
const sh = (cmd, args, opts = {}) => (execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', ...opts }) ?? '').trim();

async function cf(method, route, body, { auth = TOKEN, ok404 = false } = {}) {
  const form = body instanceof FormData;
  const res = await fetch(route.startsWith('https:') ? route : API + route, { method, headers: { authorization: `Bearer ${auth}`,
    ...(body && !form && typeof body !== 'string' ? { 'content-type': 'application/json' } : {}) },
  body: body && !form && typeof body !== 'string' && !(body instanceof Uint8Array) ? JSON.stringify(body) : body });
  if (ok404 && res.status === 404) return null;
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) throw new Error(`${method} ${route}: ${res.status} ${JSON.stringify(json.errors ?? json).slice(0, 400)}`);
  return json.result;
}

const exists = async (name) => !!(await cf('GET', `/workers/scripts/${name}/settings`, undefined, { ok404: true }));
const module = (form, name, file) => form.append(name, new Blob([fs.readFileSync(path.join(ROOT, file))],
  { type: file.endsWith('.html') ? 'text/plain' : 'application/javascript+module' }), name);

// A new script is created with its migrations (PUT); later code goes up as a version that is then deployed and checked,
// because a plain re-upload can silently leave the previous version live.
async function upload(name, metadata, modules, migrations) {
  const form = () => {
    const f = new FormData();
    for (const [file, as] of modules) module(f, as, file);
    return f;
  };
  let version;
  if (!(await exists(name))) {
    const f = form();
    f.append('metadata', new Blob([JSON.stringify({ ...metadata, migrations })], { type: 'application/json' }));
    await cf('PUT', `/workers/scripts/${name}`, f);
  } else {
    const f = form();
    f.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
    version = (await cf('POST', `/workers/scripts/${name}/versions`, f)).id;
    await cf('POST', `/workers/scripts/${name}/deployments`, { strategy: 'percentage', versions: [{ version_id: version, percentage: 100 }] });
  }
  // Cloudflare can answer with the previous state for a few seconds (seen right after creating a Worker).
  for (let attempt = 1; ; attempt++) {
    const live = (await cf('GET', `/workers/scripts/${name}/deployments`)).deployments[0]?.versions ?? [];
    version ??= live[0]?.version_id; // a new script's first version
    if (live.length === 1 && live[0].version_id === version && live[0].percentage === 100) break;
    if (attempt === 6) throw new Error(`${name}: version ${version} is not live`);
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  await cf('POST', `/workers/scripts/${name}/subdomain`, { enabled: false, previews_enabled: false });
  // A version upload does not apply `observability` to a live script; its settings do.
  if (metadata.observability) await cf('PATCH', `/workers/scripts/${name}/script-settings`, { observability: metadata.observability });
  console.log(`${name}: version ${version} live`);
}

async function deployRelay() {
  const key = fs.readFileSync(0, 'utf8').trim();
  if (!key) throw new Error('--relay needs the APNs key on stdin');
  await upload(RELAY, { main_module: 'worker.mjs', compatibility_date: DATE, observability: OBSERVABILITY,
    bindings: [{ type: 'durable_object_namespace', name: 'APNS_TOKEN', class_name: 'ApnsToken' }, { type: 'secret_text', name: 'APNS_KEY', text: key }] },
  [['push-relay/worker.mjs', 'worker.mjs']], { new_tag: 'v1', new_sqlite_classes: ['ApnsToken'] });
}

// Routes need a proxied record; a placeholder one if the host has none yet.
async function installRoutes() {
  const zone = `https://api.cloudflare.com/client/v4/zones/${flags.zone}`;
  if (!(await cf('GET', `${zone}/dns_records?name=${INSTALL_HOST}`)).length) {
    await cf('POST', `${zone}/dns_records`, { type: 'AAAA', name: INSTALL_HOST, content: '100::', proxied: true });
  }
  await routes([`${INSTALL_HOST}/install`, `${INSTALL_HOST}/install.ps1`], WEB);
}

// IP_TOKEN_KEY signs the relay's address tokens: the file's, else the live one (inherit), else a new one.
async function ipTokenKey() {
  if (secrets.IP_TOKEN_KEY) return { type: 'secret_text', name: 'IP_TOKEN_KEY', text: secrets.IP_TOKEN_KEY };
  const live = (await cf('GET', `/workers/scripts/${flags.name}/settings`, undefined, { ok404: true }))?.bindings ?? [];
  return live.some((b) => b.name === 'IP_TOKEN_KEY') ? { type: 'inherit', name: 'IP_TOKEN_KEY' }
    : { type: 'secret_text', name: 'IP_TOKEN_KEY', text: randomBytes(32).toString('base64url') };
}

async function routes(patterns, script = flags.name) {
  const zone = `https://api.cloudflare.com/client/v4/zones/${flags.zone}`;
  const existing = await cf('GET', `${zone}/workers/routes`);
  for (const pattern of patterns) {
    const route = existing.find((r) => r.pattern === pattern);
    if (!route) await cf('POST', `${zone}/workers/routes`, { pattern, script });
    else if (route.script !== script) await cf('PUT', `${zone}/workers/routes/${route.id}`, { pattern, script });
  }
}

// DNS-only records point the host at the relays, which pass TLS through unopened; a custom rule refuses everyone else, so
// the relay's address is the only way in (the rate-limiting rule cannot exempt an address on the Free plan).
async function relayDomain() {
  const zone = `https://api.cloudflare.com/client/v4/zones/${flags.zone}`;
  const want = RELAY_IPS.map((ip) => ({ type: ip.includes(':') ? 'AAAA' : 'A', content: ip }));
  const have = await cf('GET', `${zone}/dns_records?name=${RELAY_HOST}`);
  const same = (a, b) => a.type === b.type && a.content === b.content && !a.proxied;
  for (const r of have) if (!want.some((w) => same(r, w))) await cf('DELETE', `${zone}/dns_records/${r.id}`);
  for (const w of want) if (!have.some((r) => same(r, w))) await cf('POST', `${zone}/dns_records`, { ...w, name: RELAY_HOST, ttl: 300, proxied: false });
  await routes([`${RELAY_HOST}/*`]);
  await zoneRule('http_request_firewall_custom', { ref: `baton_${RELAY_HOST.replace(/\W/g, '_')}`, description: `Baton relay entry ${RELAY_HOST}`,
    expression: `(http.host eq "${RELAY_HOST}" and not ip.src in {${RELAY_IPS.join(' ')}})`, action: 'block' });
  console.log(`relay domain: ${RELAY_HOST} -> ${RELAY_IPS.join(', ')}`);
}

// Refused before the Worker, so not counted against the plan: on the API hosts, everything but the routes clients use, which
// carry an account token unless public (core/app.mjs PUBLIC). A new public route or /auth path belongs here too.
async function apiRule() {
  const both = (...paths) => `{${paths.flatMap((p) => [`"${p}"`, `"/v1${p}"`]).join(' ')}}`;
  const [method, uri] = ['http.request.method', 'http.request.uri.path'];
  const rest = `(starts_with(${uri}, "/api/") or starts_with(${uri}, "/v1/api/"))`;
  await zoneRule('http_request_firewall_custom', { ref: API_RULE, description: `Baton API routes ${API_HOST}`, action: 'block',
    expression: `(http.host in {${API_HOSTS}} and not (`
      + `(${method} eq "OPTIONS" and ${rest})`
      + ` or (${method} in {"GET" "POST"} and ${rest} and any(http.request.headers["x-api-key"][*] contains "bt_"))`
      + ` or (${method} eq "GET" and ${uri} in ${both('/ws')} and http.request.uri.query contains "apiKey=bt_")`
      + ` or (${method} eq "GET" and ${uri} in ${both('/api/version', '/api/pair/wait', '/bridge.tar.gz', '/install', '/install.ps1')})`
      + ` or (${method} eq "POST" and ${uri} in ${both(...[...PUBLIC].filter((p) => p !== '/api/version'))})))` });
}

// A deployment that takes other keys, or serves pages on the API host, must not keep the rule of an earlier one.
async function dropApiRule() {
  const zone = `https://api.cloudflare.com/client/v4/zones/${flags.zone}/rulesets`;
  const entry = await cf('GET', `${zone}/phases/http_request_firewall_custom/entrypoint`, undefined, { ok404: true })
    .catch((error) => console.log(`API routes rule not checked: ${error.message}`));
  const old = entry?.rules?.find((r) => r.ref === API_RULE);
  if (old) await cf('DELETE', `${zone}/${entry.id}/rules/${old.id}`);
}

// `_headers` also apply to the 404 of an assets-only Worker, and right after a deploy some locations miss the new files: a
// browser would keep that 404 for a year. So only a found file gets the long lifetime here.
async function assetsRule() {
  await zoneRule('http_response_headers_transform', { ref: `baton_assets_${WEB_HOST.replace(/\W/g, '_')}`, description: `Baton hashed files ${WEB_HOST}`,
    expression: `(http.host eq "${WEB_HOST}" and starts_with(http.request.uri.path, "/assets/") and http.request.uri.path.extension in {"js" "css"} and http.response.code in {200 206 304})`,
    action: 'rewrite', action_parameters: { headers: { 'Cache-Control': { operation: 'set', value: IMMUTABLE } } } });
}

// One rule (the Free plan allows one per zone), not for the relay entry: its users share the relay's address, and it limits them itself. Over 60 requests in 10 s from one IP → 429 for 10 s.
// WebSocket frames are no requests; only upgrades count.
async function rateLimit() {
  await zoneRule('http_ratelimit', { ref: `baton_${API_HOST.replace(/\W/g, '_')}`, description: `Baton API ${API_HOST}`,
    expression: `(http.host in {${[`"${API_HOST}"`, ...flags['rate-limit-hosts'].split(',').filter(Boolean).map((h) => `"${h}"`)].join(' ')}})`, action: 'block',
    action_parameters: { response: { status_code: 429, content_type: 'application/json', content: '{"error":"rate_limited"}' } },
    ratelimit: { characteristics: ['cf.colo.id', 'ip.src'], period: 10, requests_per_period: 60, mitigation_timeout: 10 } });
  console.log(`rate limit: ${API_HOST}`);
}

// Adds or updates the rule with this ref in the zone's entrypoint ruleset of a phase.
async function zoneRule(phase, rule) {
  const zone = `https://api.cloudflare.com/client/v4/zones/${flags.zone}/rulesets`;
  const entry = await cf('GET', `${zone}/phases/${phase}/entrypoint`, undefined, { ok404: true });
  const old = entry?.rules?.find((r) => r.ref === rule.ref);
  if (!entry) await cf('PUT', `${zone}/phases/${phase}/entrypoint`, { rules: [rule] });
  else if (old) await cf('PATCH', `${zone}/${entry.id}/rules/${old.id}`, rule);
  else await cf('POST', `${zone}/${entry.id}/rules`, rule);
}

// A bucket's place is fixed when it is created.
async function bucket(name, locationHint) {
  if (!(await cf('GET', `/r2/buckets/${name}`, undefined, { ok404: true }))) await cf('POST', '/r2/buckets', { name, ...(locationHint && { locationHint }) });
  await cf('PUT', `/r2/buckets/${name}/cors`, { rules: [{ allowed: { origins: ['*'], methods: ['GET', 'PUT', 'HEAD', 'POST', 'DELETE'], headers: ['*'] },
    exposeHeaders: ['ETag', 'Content-Length', 'Content-Type', 'x-amz-checksum-sha256', 'x-amz-meta-filename', 'x-amz-meta-content-type',
      'x-amz-meta-sealed'], maxAgeSeconds: 3600 }] });
  // Transfer objects live an hour (reused for 30 min, bridge/transfer-store.mjs); unfinished multipart uploads a day.
  await cf('PUT', `/r2/buckets/${name}/lifecycle`, { rules: [{ id: 'transfers-1-hour', enabled: true, conditions: { prefix: 't/' },
    deleteObjectsTransition: { condition: { type: 'Age', maxAge: 3600 } },
    abortMultipartUploadsTransition: { condition: { type: 'Age', maxAge: 86400 } } }] });
  // The parent key may belong to another bucket: stop here, not with every transfer failing.
  if (secrets.R2_API_TOKEN) await cf('POST', '/r2/temp-access-credentials', { bucket: name, parentAccessKeyId: secrets.R2_PARENT_KEY_ID,
    permission: 'object-read-only', ttlSeconds: 900, prefixes: ['t/deploy-check/'] }, { auth: secrets.R2_API_TOKEN });
}

// $BATON_SIGNING_KEY or ~/.baton-signing/<name>.pem signs here; without one, sign-bridge.yml does once its environment
// approves the run.
async function signBridge(version, digest) {
  const file = path.join(os.homedir(), '.baton-signing', `${flags.name}.pem`);
  const local = process.env.BATON_SIGNING_KEY || (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
  if (local) return sign(local, version, digest);
  const request = randomBytes(6).toString('hex');
  const repo = ['-R', 'agentbaton/baton'];
  sh('gh', ['workflow', 'run', 'sign-bridge.yml', ...repo, '-f', `target=${flags.name}`, '-f', `version=${version}`, '-f', `sha256=${digest}`,
    '-f', `request=${request}`]);
  console.log(`[sign] approve "Sign Bridge ${version}" (${request}, sha256 ${digest}) in GitHub Actions`);
  let run;
  for (let i = 0; !run && i < 40; i++, await new Promise((resolve) => setTimeout(resolve, 3000))) {
    run = JSON.parse(sh('gh', ['run', 'list', ...repo, '--workflow', 'sign-bridge.yml', '-L', '20', '--json', 'databaseId,displayTitle']))
      .find((r) => r.displayTitle.includes(request))?.databaseId;
  }
  if (!run) throw new Error('the signing run did not start');
  sh('gh', ['run', 'watch', String(run), ...repo, '--exit-status'], { stdio: ['ignore', 'ignore', 'inherit'] });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baton-sig-'));
  try {
    sh('gh', ['run', 'download', String(run), ...repo, '-n', 'signature', '-D', dir]);
    return fs.readFileSync(path.join(dir, 'signature.txt'), 'utf8').trim();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// As server/install.sh builds it. Its version is the last commit that changed bridge/, not this deploy's: a deploy that
// leaves the Bridge unchanged must not make every Bridge restart (they update when they see another version).
async function bridgePackage() {
  const semantic = JSON.parse(fs.readFileSync(path.join(ROOT, 'bridge/package.json'), 'utf8')).version;
  const sources = ['bridge', 'scripts/release-keys.json']; // a new key is a new version, so Bridges take it
  const dirty = sh('git', ['status', '--porcelain', '--', ...sources]) ? `-${Date.now().toString(36)}` : '';
  const version = `${semantic}-${sh('git', ['log', '-1', '--format=%h', '--', ...sources])}${dirty}`;
  // The deploy time, signed with the package: Bridges refuse an older package served again, any later deploy is newer.
  const built = Math.floor(Date.now() / 1000);
  const online = await fetch(`https://${API_HOST}/api/version`, { signal: AbortSignal.timeout(10_000) }).then((r) => r.json()).catch(() => ({}));
  const stored = await cf('GET', `/r2/buckets/${BUCKET}/objects?prefix=install/bridge.tar.gz.sig`);
  if (online.bridgeVersion === version && stored.length) return version; // unchanged: nothing to sign or upload
  const publicKey = releaseKeys()[flags.name]; // none: unsigned, its Bridges take any package
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'baton-bridge-'));
  try {
    if (publicKey) fs.writeFileSync(path.join(stage, 'release-key.mjs'), releaseKeyModule(publicKey));
    for (const file of fs.readdirSync(path.join(ROOT, 'bridge'))) {
      if (file.endsWith('.mjs') || file === 'package.json' || file === 'package-lock.json') fs.copyFileSync(path.join(ROOT, 'bridge', file), path.join(stage, file));
    }
    fs.cpSync(path.join(ROOT, 'bridge/project'), path.join(stage, 'project'), { recursive: true });
    fs.writeFileSync(path.join(stage, 'project-files.mjs'), fs.readFileSync(path.join(ROOT, 'bridge/project/files.mjs'), 'utf8')
      .replaceAll("from '../", "from './").replaceAll("from './ws-frames.mjs'", "from './project/ws-frames.mjs'"));
    fs.writeFileSync(path.join(stage, 'version.mjs'), `// Generated by server/install.sh\nexport const BRIDGE_VERSION = '${version}';\nexport const BRIDGE_BUILT = ${built};\n`);
    const files = fs.readdirSync(stage).filter((f) => f.endsWith('.mjs'));
    sh('tar', ['czf', path.join(stage, 'bridge.tar.gz'), ...files, 'project', 'package.json', 'package-lock.json'], { cwd: stage });
    const archive = fs.readFileSync(path.join(stage, 'bridge.tar.gz'));
    const signature = publicKey ? await signBridge(version, sha256(archive)) : '';
    if (publicKey && !verify(publicKey, version, sha256(archive), signature)) throw new Error(`the signature does not match ${flags.name}'s release key`);
    await cf('PUT', `/r2/buckets/${BUCKET}/objects/install/bridge.tar.gz`, new Uint8Array(archive));
    await cf('PUT', `/r2/buckets/${BUCKET}/objects/install/bridge.tar.gz.sig`, signature);
    return version;
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

// Workers static assets: every file with its own MIME type, `_headers` as #191's cache rules.
const MIME = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8', svg: 'image/svg+xml', json: 'application/json', webmanifest: 'application/manifest+json', png: 'image/png',
  ico: 'image/vnd.microsoft.icon', wasm: 'application/wasm', woff2: 'font/woff2', webp: 'image/webp', jpg: 'image/jpeg', gif: 'image/gif',
  txt: 'text/plain; charset=utf-8', map: 'application/json' };
// HTML may be read from any origin: a native App learns the API server of a link's page from its <meta name="baton-api">.
// Files without an extension (`/`, /install) keep Cloudflare's default, revalidated on each load.
const HEADERS = Object.keys(MIME).map((ext) => `/*.${ext}\n  ! Cache-Control\n`).join('') + '/*.html\n  Cache-Control: no-cache\n  Access-Control-Allow-Origin: *\n';
const IMMUTABLE = 'public, max-age=31536000, immutable';
const HASHED = `/assets/*.js\n  Cache-Control: ${IMMUTABLE}\n/assets/*.css\n  Cache-Control: ${IMMUTABLE}\n`;

async function assets(name, extra = {}, config = {}) {
  const dist = path.join(ROOT, 'dist');
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const files = {};
  const manifest = {};
  for (const file of walk(dist)) {
    let bytes = fs.readFileSync(file);
    // The web app's default server, when it is not the page's own origin.
    if (file.endsWith('.html') && WEB_HOST !== API_HOST) {
      bytes = Buffer.from(bytes.toString('utf8').replaceAll('<meta name="baton-api" content="">', `<meta name="baton-api" content="https://${API_HOST}">`));
    }
    const b64 = bytes.toString('base64');
    const hash = createHash('sha256').update(b64 + path.extname(file).slice(1)).digest('hex').slice(0, 32);
    files[hash] = { b64, type: MIME[path.extname(file).slice(1)] ?? 'application/octet-stream' };
    manifest[`/${path.relative(dist, file).split(path.sep).join('/')}`] = { hash, size: bytes.length };
  }
  for (const [file, text] of Object.entries(extra)) {
    const b64 = Buffer.from(text).toString('base64');
    const hash = createHash('sha256').update(b64 + file).digest('hex').slice(0, 32);
    files[hash] = { b64, type: MIME.txt };
    manifest[file] = { hash, size: Buffer.byteLength(text) };
  }
  const session = await cf('POST', `/workers/scripts/${name}/assets-upload-session`, { manifest });
  let jwt = session.jwt;
  for (const group of session.buckets ?? []) {
    const form = new FormData();
    for (const hash of group) form.append(hash, new Blob([files[hash].b64], { type: files[hash].type }), hash);
    jwt = (await cf('POST', '/workers/assets/upload?base64=true', form, { auth: jwt }))?.jwt ?? jwt;
  }
  console.log(`assets: ${Object.keys(manifest).length} files, ${(session.buckets ?? []).flat().length} uploaded`);
  return { jwt, config: { html_handling: 'none', not_found_handling: 'none', _headers: HEADERS + HASHED, ...config } };
}

// Static files only: no code runs, so no request counts against the plan (with code, `/` and every missing file would).
async function deployWeb() {
  const script = async (platform) => (await installScript({ headers: new Headers({ host: API_HOST, 'x-forwarded-proto': 'https' }) }, '', null, platform,
    async () => `https://${API_HOST}/bridge.tar.gz`)).text;
  await upload(WEB, { compatibility_date: DATE, assets: await assets(WEB, { '/install': await script(''), '/install.ps1': await script('windows') },
    { _redirects: '/ /index.html 200\n', _headers: `${HEADERS}/\n  Cache-Control: no-cache\n  Access-Control-Allow-Origin: *\n` }) }, []);
}

const secrets = flags.secrets ? JSON.parse(fs.readFileSync(flags.secrets, 'utf8')) : {};
const semantic = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const version = `${semantic}-${sh('git', ['rev-parse', '--short', 'HEAD'])}${sh('git', ['status', '--porcelain']) ? `-${Date.now().toString(36)}` : ''}`;

if (flags.relay) await deployRelay();
if (!flags['skip-build']) sh('npm', ['run', 'build'], { stdio: 'inherit' });
for (const region of REGIONS) await bucket(`${flags.bucket}-${region}`, region);
if (!REGIONS.length) await bucket(BUCKET);
const bridgeVersion = await bridgePackage();
const accountId = secrets.API_KEY ? createHash('sha256').update(secrets.API_KEY).digest('hex').slice(0, 16) : '';
const vars = { API_URL: `https://${API_HOST}`, WEB_URL: `https://${WEB_HOST}`, APP_VERSION: version, BRIDGE_VERSION: bridgeVersion, OPEN_REGISTRATION: 'true',
  CF_ACCOUNT_ID: ACCOUNT, R2_BUCKET: flags.bucket, R2_REGIONS: REGIONS.join(), ACCOUNT_ID: secrets.ACCOUNT_ID ?? accountId, API_KEY_NAME: secrets.API_KEY_NAME ?? '',
  R2_PARENT_KEY_ID: secrets.R2_PARENT_KEY_ID ?? '', MAX_APPS: flags['max-apps'], MAX_BRIDGES: flags['max-bridges'], MAX_DAY: flags['max-day'], ...(INSTALL_HOST && { INSTALL_URL: `https://${INSTALL_HOST}` }),
  ...(RELAY_HOST && { API_ENTRIES: `https://${RELAY_HOST}`, RELAY_IPS: RELAY_IPS.join(',') }) };
const bindings = [{ type: 'assets', name: 'ASSETS' }, { type: 'r2_bucket', name: 'FILES', bucket_name: BUCKET },
  { type: 'durable_object_namespace', name: 'ACCOUNT', class_name: 'AccountObject' },
  { type: 'durable_object_namespace', name: 'INDEX', class_name: 'IndexObject' },
  // Per-address limits of sign-in and pairing (accounts.mjs perIp), counted per Cloudflare location; no rows.
  { type: 'ratelimit', name: 'RATE_LIMIT', namespace_id: flags['rate-limit-namespace'], simple: { limit: 3, period: 60 } }, // a sign-in through the relay may take 3 (placement retries)
  { type: 'ratelimit', name: 'RATE_LIMIT_10', namespace_id: String(Number(flags['rate-limit-namespace']) + 100), simple: { limit: 10, period: 60 } }, // pairing, start tokens
  ...((await exists(RELAY)) ? [{ type: 'service', name: 'PUSH', service: RELAY }] : []),
  ...Object.entries(vars).filter(([, v]) => v).map(([name, text]) => ({ type: 'plain_text', name, text })),
  ...['API_KEY', 'ORIGIN_SECRET', 'R2_API_TOKEN'].filter((n) => secrets[n]).map((name) => ({ type: 'secret_text', name, text: secrets[name] })),
  ...(RELAY_HOST ? [await ipTokenKey()] : [])];
const modules = [...fs.readdirSync(path.join(ROOT, 'server/core')).filter((f) => f.endsWith('.mjs')).map((f) => `server/core/${f}`),
  ...['worker', 'account', 'store', 'ports', 'r2'].map((f) => `server/cloudflare/${f}.mjs`)].map((f) => [f, f]);
await upload(flags.name, { main_module: 'server/cloudflare/worker.mjs', compatibility_date: DATE, bindings, assets: await assets(flags.name),
  observability: OBSERVABILITY }, modules, { new_tag: 'v1', new_sqlite_classes: ['AccountObject', 'IndexObject'] });
if (WEB !== flags.name) {
  await assetsRule();
  await deployWeb();
}
for (const hostname of domains) await cf('PUT', '/workers/domains', { hostname, service: hostname === WEB_HOST ? WEB : flags.name, zone_id: flags.zone, environment: 'production',
  override_existing_origin: true }); // a web host that was the service's moves to <name>-web
if (INSTALL_HOST) await installRoutes();
// Not with a deployment key (it may look like anything), nor where the API host serves the web app too.
if (!secrets.API_KEY && WEB !== flags.name) await apiRule();
else await dropApiRule();
if (flags['rate-limit']) await rateLimit();
if (RELAY_HOST) await relayDomain();
if (flags['zero-rtt']) await cf('PATCH', `https://api.cloudflare.com/client/v4/zones/${flags.zone}/settings/0rtt`, { value: 'on' });
console.log(`deployed ${[...domains, ...(INSTALL_HOST ? [`${INSTALL_HOST}/install(.ps1)`] : [])].join(', ')} (version ${version}${bindings.some((b) => b.name === 'PUSH') ? ', push relay bound' : ''})`);
