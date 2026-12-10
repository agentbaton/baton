import fs from 'node:fs';
import { Worker } from 'node:worker_threads';
import { extractCodexMessages } from './codex-extract.mjs';
import { runtimeDescriptor, runtimeModules } from './session-identity.mjs';
import { compactToolFields, toolPreview, toolResultStats } from './tool-preview.mjs';
import { withImageKeys } from './extract.mjs';

// History pages leave thinking text out; it is fetched like a tool, under this id.
function thinkingDetailId(messageUuid, blockIndex) {
  return `thinking:${messageUuid}:${blockIndex}`;
}

// Lines that may hold a tool block or thinking; the rest are never parsed.
const DETAIL_KEYS = ['"tool_use"', '"tool_result"', '"thinking"'].map((key) => Buffer.from(key));

// Claude transcript lines, one at a time, without holding the whole file.
function forEachClaudeMessage(filePath, onMessage) {
  const fd = fs.openSync(filePath, 'r');
  try {
    let buf = Buffer.allocUnsafe(1 << 20);
    let base = 0;
    const line = (s, e) => {
      const view = buf.subarray(s, e);
      if (!DETAIL_KEYS.some((key) => view.includes(key))) return;
      let message;
      try {
        const raw = JSON.parse(view.toString('utf8'));
        message = { uuid: raw.uuid, content: raw.message?.content || raw.content, toolUseResult: raw.toolUseResult || raw.tool_use_result };
      } catch { return; }
      onMessage(message);
    };
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, base);
      if (!n) break;
      let s = 0;
      for (let e = buf.indexOf(10); e !== -1 && e < n; e = buf.indexOf(10, s)) { line(s, e); s = e + 1; }
      if (n < buf.length) { if (s < n) line(s, n); break; }
      if (s === 0) { buf = Buffer.allocUnsafe(buf.length * 2); continue; } // one line longer than the buffer
      base += s;
    }
  } finally {
    fs.closeSync(fd);
  }
}

export function readToolIndex(filePath, nativeSessionId, runtime) {
  const tools = new Map();
  const add = (message) => addToolBlocks(tools, message);
  if (runtimeDescriptor(runtime)) runtimeDescriptor(runtime).messages(filePath, nativeSessionId).forEach(add);
  else if (runtime === 'codex') extractCodexMessages(filePath, nativeSessionId).messages.forEach(add);
  else forEachClaudeMessage(filePath, add);
  return tools;
}

function addToolBlocks(tools, message) {
  for (const [index, block] of (Array.isArray(message.content) ? message.content : []).entries()) {
    if (block?.type === 'thinking' && message.uuid) {
      const id = thinkingDetailId(message.uuid, index);
      tools.set(id, { toolUse: { id, type: 'thinking', thinking: block.thinking || '' }, toolResult: null });
      continue;
    }
    if (!block || !['tool_use', 'tool_result'].includes(block.type)) continue;
    const id = block.type === 'tool_use' ? block.id : block.tool_use_id;
    if (!id) continue;
    if (!tools.has(id)) tools.set(id, { toolUse: null, toolResult: null });
    if (block.type === 'tool_use') {
      tools.get(id).toolUse = compactToolFields(block);
    } else if (!block.codexSuperseded) {
      const stats = toolResultStats(message.toolUseResult);
      tools.get(id).toolResult = compactToolFields({
        ...block,
        ...(stats ? { _agentMeta: stats } : {}),
      });
    }
  }
}

// With `preview`, each tool is cut to its 500-character preview, as in a history row.
export function readToolDetails(filePath, nativeSessionId, runtime, toolUseIds, index, preview) {
  const tools = index || readToolIndex(filePath, nativeSessionId, runtime);
  const details = toolUseIds.map(id => tools.get(id));
  if (details.some(entry => !entry?.toolUse)) {
    throw new Error('Original tool details are not available yet.');
  }
  if (!preview) return { details };
  return { details: details.map(({ toolUse, toolResult }) => {
    const [use, result] = toolPreview({ content: [toolUse, ...(toolResult ? [toolResult] : [])] }).content;
    return { toolUse: use, toolResult: result || null };
  }) };
}

export function createToolDetailsReader(readIndex = readToolIndex) {
  let cached;
  return (filePath, nativeSessionId, runtime, toolUseIds, preview) => {
    // Rows sources (SQLite) have no file to version the cached index by.
    if (filePath.startsWith('rows:')) return readToolDetails(filePath, nativeSessionId, runtime, toolUseIds, null, preview);
    const stat = fs.statSync(filePath);
    const key = JSON.stringify([filePath, nativeSessionId, runtime, stat.size, stat.mtimeMs, stat.ctimeMs]);
    if (cached?.key !== key) cached = { key, index: readIndex(filePath, nativeSessionId, runtime) };
    return readToolDetails(filePath, nativeSessionId, runtime, toolUseIds, cached.index, preview);
  };
}

let readerWorker;
let requestSequence = 0;

export function readToolDetailsAsync(filePath, nativeSessionId, runtime, toolUseIds, preview) {
  // A runtime registered since the worker started: a new worker imports it; the old one finishes its requests.
  if (readerWorker && readerWorker.modules !== runtimeModules().length) {
    readerWorker.retired = true;
    if (!readerWorker.pending.size) readerWorker.terminate();
    readerWorker = null;
  }
  if (!readerWorker) {
    const worker = readerWorker = Object.assign(new Worker(new URL('./tool-details-worker.mjs', import.meta.url), { workerData: { runtimeModules: runtimeModules() } }),
      { pending: new Map(), modules: runtimeModules().length });
    const fail = error => {
      if (readerWorker === worker) readerWorker = null;
      for (const request of worker.pending.values()) request.reject(error);
      worker.pending.clear();
    };
    worker.on('error', fail);
    worker.on('exit', () => fail(new Error('Tool details reader stopped.')));
    worker.on('message', ({ id, result, error }) => {
      const request = worker.pending.get(id);
      if (!request) return;
      worker.pending.delete(id);
      if (error) request.reject(new Error(error));
      else request.resolve(result);
      if (!worker.pending.size) worker.retired ? worker.terminate() : worker.unref();
    });
    worker.unref();
  }
  const worker = readerWorker;
  worker.ref();
  return new Promise((resolve, reject) => {
    const id = ++requestSequence;
    worker.pending.set(id, { resolve, reject });
    worker.postMessage({ id, filePath, nativeSessionId, runtime, toolUseIds, preview });
  });
}

// The `tool_details` direct RPC: full tool bodies (or, with `preview`, their previews) and thinking
// text from the original transcript. `resolve` maps a Session id to its file, as for `history`.
export async function toolDetails({ sessionId, toolUseIds, preview } = {}, resolve) {
  if (!Array.isArray(toolUseIds) || !toolUseIds.length || toolUseIds.length > 128
    || toolUseIds.some((id) => typeof id !== 'string' || !id || id.length > 512)) throw new Error('invalid toolUseIds');
  const target = resolve(String(sessionId || ''));
  if (!target) throw new Error('Original session file is unavailable.');
  const result = await readToolDetailsAsync(target.file, target.nativeSessionId, target.runtime, toolUseIds, !!preview);
  await Promise.all(result.details.map(async (entry) => { if (entry.toolResult) [entry.toolResult] = await withImageKeys([entry.toolResult]); }));
  return result;
}
