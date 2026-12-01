// SCREENSHOT MOCK (scratch branch only): answers every Bridge request from /_shots/data.json.
import { state } from '../state.js';

const data = await (await fetch('/_shots/data-' + (localStorage.getItem('shotsLang') || 'en') + '.json')).json();
window.__shots = data;
// The fixtures are dated 2026-11-29 09:41 UTC; shift them so that moment is now.
const shift = Date.now() - Date.parse('2026-11-29T09:41:40Z');
(function walk(node) {
  if (Array.isArray(node)) return node.forEach(walk);
  if (!node || typeof node !== 'object') return;
  for (const [k, v] of Object.entries(node)) {
    if (typeof v === 'string' && (k === 'lastActive' || k === 'timestamp' || k === 'lastConnected') && v > '2000') node[k] = new Date(Date.parse(v) + shift).toISOString();
    else walk(v);
  }
})(data);
const pushListeners = new Set();
const onlineListeners = new Set();
const streams = new Map();
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

window.__push = (event) => { for (const listener of pushListeners) listener(event); };
window.__stream = (id, message) => streams.get(id)?.(message);

const deviceOf = (name) => data.devices[name];
function answer(device, method, params) {
  const d = deviceOf(device);
  switch (method) {
    case 'home': return d.home;
    case 'projects': return d.projects;
    case 'sessions': return d.sessions[params.project] || { sessions: [], hasMore: false };
    case 'history': {
      const h = d.history[params.sessionId] || { messages: [], hasMore: false, status: 'completed', titles: [] };
      return { ...h, bridgeEpoch: 'mock', status: d.statusOf?.[params.sessionId] || h.status };
    }
    case 'tool_details': return { details: params.toolUseIds.map((id) => d.details[id]).filter(Boolean) };
    case 'threads': return { rootSessionId: params.sessionId, threads: [] };
    case 'ping': return { ok: true, runtimes: ['claude', 'codex', 'opencode', 'kiro', 'pi', 'hermes', 'dsh'] };
    case 'list_commands': return { commands: [], revision: 'mock' };
    default: return (window.__rpc?.[method]?.(params, device)) ?? { ok: true };
  }
}

export function onDeviceOnline(listener) { onlineListeners.add(listener); }
export function updateRoutes() {}
export function relayFrameBytes() { return 0; }
export function cachedOnlineDevices() { return Object.keys(data.devices); }
export function onPush(listener) { pushListeners.add(listener); }
export function onResync() {}
export function subscribe() {}
export function subscribed() {}
export function unsubscribe() {}
export function ping() { return Promise.resolve(); }
export function connect() {}
export async function openAlert() {}
export async function notifyKey() { return null; }
export function knownDeviceNames() { return Object.fromEntries(data.list.map((d) => [d.deviceName, d.deviceDisplayName])); }
export async function devices() {
  for (const d of data.list) state.deviceDisplayNameMap[d.deviceName] = d.deviceDisplayName;
  return { protocol: 2, devices: data.list, rpc: { bridges: data.list.map((d) => ({ device: d.deviceName })) } };
}
export async function storageAccess() { throw new Error('File storage is unavailable'); }
export function openStream(device, ch, id, onMessage) {
  streams.set(id, onMessage);
  window.__lastStream = { device, ch, id };
  return { send(message) { (window.__streamSent ||= []).push({ ch, id, message }); window.__onStream?.(ch, id, message); },
    get bufferedAmount() { return 0; }, close() { streams.delete(id); } };
}
export async function request(device, method, params = {}, { onAccepted } = {}) {
  await wait(5);
  onAccepted?.();
  // Native lab builds cannot reach live.mjs (tauri:// → http): a baked storefront tree for the Files panel.
  if (method === 'project_files' && params.operation === 'list' && location.protocol !== 'http:') {
    const root = '/Users/alex/code/storefront';
    const tree = {
      '': ['d:docs', 'd:public', 'd:src', 'f:.gitignore', 'f:index.html', 'f:package.json', 'f:README.md', 'f:tsconfig.json', 'f:vite.config.ts'],
      docs: ['f:payments.md', 'f:release-notes.md'],
      public: ['f:favicon.svg', 'f:robots.txt'],
      src: ['f:cart.ts', 'f:catalog.ts', 'f:checkout.test.ts', 'f:checkout.ts', 'f:coupons.test.ts', 'f:coupons.ts', 'f:search.ts', 'f:shipping.ts', 'f:tax.ts'],
    };
    const rel = String(params.path || '').replace(root, '').replace(/^\/+|\/+$/g, '');
    const entries = (tree[rel] || []).map((e) => ({ name: e.slice(2), type: e[0] === 'd' ? 'directory' : 'file' }));
    return { frames: [{ operation: 'list', requestId: params.requestId, ok: true, root, path: rel ? root + '/' + rel : root, entries }] };
  }
  if (method === 'project_files' || method === 'git_status') {
    const r = await fetch('http://localhost:' + (Number(location.port) + 1) + '/', { method: 'POST', body: JSON.stringify({ method, params }) });
    return r.json();
  }
  (window.__requests ||= []).push({ device, method, params });
  if (method === 'home') await wait(1500); // LAB: keep the web skeleton visible before Home
  return JSON.parse(JSON.stringify(answer(device, method, params)));
}
export function resetDirectTransport() {}
