// Paths in assistant text become links once the Bridge says they exist (`project_files` stat).
import { state } from '../state.js';
import { currentProjectHash } from '../project/project-hash.js';
import { requestProjectFiles } from '../project/rpc.js';

const MISSING_MS = 60_000;
const RETRY_MS = 10_000;
const known = new Map();   // context \0 path → { kind: 'file' | 'dir' | null, at }
const queued = new Map();  // context → { device, projectHash, paths }
const legacy = new Set();  // contexts whose Bridge has no stat
const failed = new Map();  // context → time of the last failed request
let timer = 0;

function current() {
  const device = state.appState.device || '';
  const projectHash = currentProjectHash();
  return { key: JSON.stringify([state.SERVER, device, projectHash]), device, projectHash };
}

// 'file' | 'dir' | null (missing) | undefined (being checked) | 'legacy' (Bridge cannot check).
export function localPathKind(path) {
  const ctx = current();
  if (!ctx.projectHash) return 'legacy';
  if (legacy.has(ctx.key)) return 'legacy';
  const hit = known.get(ctx.key + '\0' + path);
  if (hit && (hit.kind || Date.now() - hit.at < MISSING_MS)) return hit.kind;
  if (Date.now() - (failed.get(ctx.key) || 0) < RETRY_MS) return undefined;
  if (!queued.has(ctx.key)) queued.set(ctx.key, { device: ctx.device, projectHash: ctx.projectHash, paths: new Set() });
  queued.get(ctx.key).paths.add(path);
  if (!timer) timer = setTimeout(flush, 100);
  return undefined;
}

function flush() {
  timer = 0;
  const batches = [...queued.entries()];
  queued.clear();
  for (const [key, batch] of batches) {
    const paths = [...batch.paths];
    for (let i = 0; i < paths.length; i += 200) check(key, batch, paths.slice(i, i + 200));
  }
}

async function check(key, batch, paths) {
  try {
    const reply = await requestProjectFiles('stat', { projectHash: batch.projectHash, device: batch.device, paths });
    const entries = reply.entries || {};
    for (const path of paths) known.set(key + '\0' + path, { kind: entries[path] || null, at: Date.now() });
  } catch (error) {
    if (error.message !== 'unsupported operation') { failed.set(key, Date.now()); return; }
    legacy.add(key);
  }
  if (current().key === key) apply(new Set(paths));
}

function apply(paths) {
  document.querySelectorAll('code[data-local-path]').forEach((code) => {
    const path = code.dataset.localPath;
    if (!paths.has(path)) return;
    let kind = localPathKind(path);
    if (kind === 'legacy') kind = window.localPathTarget?.(code.textContent) ? '' : null;
    if (kind === undefined) return;
    code.removeAttribute('data-local-path');
    if (kind === null) return;
    code.className = 'file-link';
    code.dataset.path = path;
    code.dataset.kind = kind;
    code.setAttribute('onclick', 'event.stopPropagation();openLocalPath(this.dataset.path,this.dataset.line,this.dataset.kind)');
  });
}

window.localPathKind = localPathKind;
