// Grok Build (agent-host 2.x): ~/.grok/agent-host/sessions/<id>/{meta.json, session.sqlite}, plus legacy Cursor CLI
// chats (~/.cursor/chats/<md5(cwd)>/<id>/store.db) Grok has not migrated yet. Both hold the same Merkle store: a root
// blob whose protobuf field 1 lists the message blobs, each JSON {role, content}. Catalog, history and tool details;
// the index, history and tool-details workers load this module too.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { readPage } from './history-page.mjs';
import { lockHolder, lockHolders } from './dsh-locks.mjs';
import { previewText } from './session.mjs';
import { load, ReadOnlyDb } from './sqlite-ro.mjs';

export const HOME = path.join(os.homedir(), '.grok', 'agent-host');
export const SESSIONS = path.join(HOME, 'sessions');
export const LEASES = path.join(HOME, 'session-leases');
export const CHATS = path.join(os.homedir(), '.cursor', 'chats');
await load();

export const ls = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
const str = (v) => (typeof v === 'string' ? v : Buffer.from(v).toString());
export const hostFile = (id) => path.join(SESSIONS, id, 'session.sqlite');
// Grok's tool call ids hold a newline (`call-<uuid>-0\nfc_<uuid>_0`); the App uses ids in selectors.
export const toolId = (id) => String(id).replace(/\s/g, '_');

export function parse(file) {
  const p = path.relative(SESSIONS, file).split(path.sep);
  if (p.length === 2 && p[1] === 'session.sqlite') return { id: p[0], legacy: false };
  const q = path.relative(CHATS, file).split(path.sep);
  return q.length === 3 && q[2] === 'store.db' ? { id: q[1], legacy: true } : null;
}
// The session file a changed path belongs to.
export function recordFile(full) {
  const p = path.relative(SESSIONS, full).split(path.sep), q = path.relative(CHATS, full).split(path.sep);
  return p[0] !== '..' && p[0] ? hostFile(p[0]) : q[0] !== '..' && q.length > 1 ? path.join(CHATS, q[0], q[1], 'store.db') : null;
}
const files = () => [...ls(SESSIONS).map(hostFile), ...ls(CHATS).flatMap((h) => ls(path.join(CHATS, h)).map((id) => path.join(CHATS, h, id, 'store.db')))];

function varint(b, p) {
  let n = 0;
  for (let s = 1; ; s *= 128) { const c = b[p++]; n += (c & 0x7f) * s; if (c < 0x80) return [n, p]; }
}
// Field 1 of the root blob: the message ids in order (32 bytes each).
export function rootIds(b) {
  const ids = [];
  for (let p = 0, key, len; b && p < b.length;) {
    [key, p] = varint(b, p);
    if ((key & 7) === 2) { [len, p] = varint(b, p); if (key >> 3 === 1 && len === 32) ids.push(b.toString('hex', p, p + 32)); p += len; } else if ((key & 7) === 0) p = varint(b, p)[1];
    else if ((key & 7) === 1 || (key & 7) === 5) p += (key & 7) === 1 ? 8 : 4;
    else break;
  }
  return ids;
}

// One read of a store (closed after `fn`): its latest message ids, messages by id, and the head of its metadata.
function withStore(file, fn) {
  const db = new ReadOnlyDb(file), legacy = file.endsWith('store.db');
  const one = (sql, key) => db.all(sql, [key])[0]?.v;
  const blob = (id) => { const v = legacy ? one('SELECT data v FROM blobs WHERE id = ?', id) : one('SELECT value v FROM cursorDiskKV WHERE key = ?', `agentKv:blob:${id}`); return v && Buffer.from(v); };
  try {
    // A store being created has no head yet: no messages.
    const item = (key) => { try { return legacy ? JSON.parse(Buffer.from(str(one('SELECT value v FROM meta WHERE key = ?', key)), 'hex')) : JSON.parse(str(one('SELECT value v FROM ItemTable WHERE key = ?', key))); } catch { return {}; } };
    const head = item(legacy ? '0' : 'agentHost:sessionManifest'), model = legacy ? '' : item('agentHost:turnModel').modelId || '';
    const msg = (id) => { try { return JSON.parse(blob(id)); } catch { return null; } };
    const root = head.latestRootBlobIdHex || head.latestRootBlobId, ids = root ? rootIds(blob(root)) : [];
    // Entries before the first prompt (system prompt, <user_info>) are context Grok rewrites in place between processes.
    let start = 0;
    while (start < Math.min(ids.length, 8) && !(isPrompt.get(ids[start]) ?? isPrompt.set(ids[start], promptOf(msg(ids[start])) != null).get(ids[start]))) start++;
    return fn({ ids, start, msg, name: head.name, model });
  } finally {
    db.close();
  }
}

const isPrompt = new Map(); // message id (a content hash) → is a prompt
const parts = (content) => (typeof content === 'string' ? [{ type: 'text', text: content }] : content || []);
// A prompt is the text inside <user_query>; context rows (user_info, plan-mode reminders) have none.
const promptOf = (m) => (m?.role === 'user' ? parts(m.content).map((p) => /<user_query>\n?([\s\S]*?)\n?<\/user_query>/.exec(p.text || '')?.[1]).find((t) => t != null) : null) ?? null;

// Every change re-reads the head: titles and cwd from meta.json, the end of a turn from the last message.
function advance(file, id, state) {
  const meta = readJson(path.join(path.dirname(file), 'meta.json'));
  try {
    withStore(file, ({ ids, msg, name, model }) => {
      for (let i = 0; state.prompt == null && i < Math.min(ids.length, 8); i++) state.prompt = promptOf(msg(ids[i]));
      Object.assign(state, { lines: ids.length, open: ids.length > 0 && ['user', 'tool'].includes(msg(ids.at(-1))?.role), model, name: name === 'New Agent' ? '' : name });
    });
  } catch {} // busy or half-written: the next change reads it again
  let wal = 0;
  try { wal = fs.statSync(`${file}-wal`).mtimeMs; } catch {}
  return Object.assign(state, { title: meta.title || '', cwd: meta.workspacePaths?.[0] || meta.cwd || '', archived: !!meta.isArchived, ms: Math.max(wal, meta.updatedAtMs || 0) });
}
// offset 0: the index advances the record on every change (the database grows in its -wal).
const newState = () => ({ offset: 0, lines: 0, prompt: null });

function view(rec, index) {
  const s = rec.state;
  if (s.archived || !s.cwd || (s.prompt == null && !s.title) || (rec.legacy && fs.existsSync(hostFile(rec.id)))) return null;
  rec.ms = Math.max(rec.ms, s.ms); // session.sqlite's mtime moves only at a checkpoint
  return { project: index.cwdProject(s.cwd), preview: previewText(s.title || s.name || s.prompt) || 'New session', agentCount: 0 };
}

// A Grok host (TUI or ACP) flocks session-leases/<id>.lock while it holds the Session; the file stays after it exits.
export const leaseFiles = () => ls(LEASES).filter((n) => n.endsWith('.lock')).map((n) => path.join(LEASES, n));
export function leases() {
  const locks = lockHolders(leaseFiles), held = new Map();
  for (const file of leaseFiles()) {
    const holder = lockHolder(file, locks);
    if (holder) held.set(path.basename(file, '.lock'), holder);
  }
  return held;
}
const status = (rec, held) => (held?.has(rec.id) && rec.state?.open ? 'running' : 'completed');

// ---------- history: one message → at most one row, by its position in the root list ----------
export function mapTool(name, a = {}) {
  switch (name) {
    case 'Shell': return ['Bash', { command: a.command, description: a.description }];
    case 'Read': return ['Read', { file_path: a.path, offset: a.offset, limit: a.limit }];
    case 'Write': return ['Write', { file_path: a.path, content: a.contents }];
    case 'StrReplace': case 'Edit': return ['Edit', { file_path: a.path || a.file_path, old_string: a.old_string, new_string: a.new_string }];
    case 'Grep': return ['Grep', { pattern: a.pattern, path: a.path }];
    case 'Glob': return ['Glob', { pattern: a.glob_pattern || a.pattern, path: a.target_directory || a.path }];
    case 'TodoWrite': return ['TodoWrite', { todos: a.todos || [] }];
    case 'Task': return ['Agent', { description: a.description, subagent_type: a.subagent_type, prompt: a.prompt }];
    case 'AskQuestion': return ['AskUserQuestion', { questions: (a.questions || []).map((q) => ({ question: q.prompt, multiSelect: !!q.allow_multiple, options: (q.options || []).map((o) => ({ label: o.label })) })) }];
    case 'CreatePlan': return ['ExitPlanMode', { plan: a.plan }];
    case 'WebSearch': return ['WebSearch', { query: a.search_term || a.query }];
    case 'WebFetch': return ['WebFetch', { url: a.url }];
  }
  return [`mcp__grok__${name}`, a];
}

// Grok may store a reply before ACP has streamed all of it: the rest of a stored text is not streamed again.
// `turn.streamed`: the text of the current or last block; `turn.rest`: stored text ACP has yet to send.
export function stored(turn, text) {
  const shown = turn.streamed || '';
  if (!shown || !text?.startsWith(shown)) return; // only a message this turn started streaming
  turn.rest = text.slice(shown.length);
  turn.streamed = '';
}
export function unstreamed(turn, chunk) {
  const rest = turn.rest || '';
  if (rest && rest.startsWith(chunk)) { turn.rest = rest.slice(chunk.length); return ''; }
  turn.rest = '';
  const text = rest && chunk.startsWith(rest) ? chunk.slice(rest.length) : chunk;
  turn.streamed = (turn.block ? turn.streamed || '' : '') + text;
  return text;
}

// The tool a session/request_permission asks for; a subagent's (spawn_subagent) carries its Task input in `_meta`.
export function permissionTool(p) {
  const t = p.toolCall || {}, raw = t.rawInput || {};
  if (t.kind === 'execute') return ['Bash', { command: raw.command, description: raw.description }];
  if (t.kind === 'edit') return ['Edit', { file_path: raw.path || raw.file_path || t.locations?.[0]?.path }];
  return p._meta?.subagentInput ? mapTool('Task', p._meta.subagentInput) : [t.title || 'Tool', raw];
}

const STAMP = /<timestamp>(?:\w+, )?([^<]*?)\s*\(([^)]*)\)<\/timestamp>/;
export function messageRow(m, sid, i) {
  const base = { uuid: `${sid}:${i}` };
  if (m?.role === 'user') {
    const text = promptOf(m), t = parts(m.content).map((p) => STAMP.exec(p.text || '')).find(Boolean), ms = t && Date.parse(`${t[1]} ${t[2]}`);
    return text != null && { ...base, type: 'user', content: [{ type: 'text', text }], timestamp: ms ? new Date(ms).toISOString() : '' };
  }
  if (m?.role === 'assistant') {
    const content = parts(m.content).flatMap((b) => (b.type === 'text' && b.text ? [{ type: 'text', text: b.text }] : b.type === 'reasoning' && b.text ? [{ type: 'thinking', thinking: b.text }]
      : b.type === 'tool-call' ? [(([name, input]) => ({ type: 'tool_use', id: toolId(b.toolCallId), name, input }))(mapTool(b.toolName, b.args))] : []));
    return content.length > 0 && { ...base, type: 'assistant', content, stopReason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn' };
  }
  if (m?.role === 'tool') {
    const r = m.providerOptions?.cursor?.highLevelToolCallResult;
    return { ...base, type: 'user', content: parts(m.content).filter((b) => b.type === 'tool-result').map((b) => ({ type: 'tool_result', tool_use_id: toolId(b.toolCallId),
      content: String(b.result ?? ''), is_error: !!r?.isError || /^(Error|Rejected):|^exit: -?[1-9]/.test(String(b.result)) })) };
  }
  return null;
}

// The root list only grows while a session runs, except its context (rewritten in place) and a compaction, which
// rewrites the conversation from its first prompt: the epoch is a function of where and which that prompt is, so every
// reader agrees on it. Row ids carry it. `kept`: the entries a list that did not continue the last one kept.
const epochOf = (file, start, key) => crypto.createHash('sha1').update(`${file}|${start}|${key || ''}`).digest('hex').slice(0, 12);
// Grok moves Anthropic's prompt-cache marker to the newest messages, rewriting older blobs under new ids: a message
// is compared without it (an unreadable one by its id).
function keyOf(m, id) {
  if (!m) return id;
  if (m.providerOptions?.anthropic) {
    delete m.providerOptions.anthropic;
    if (!Object.keys(m.providerOptions).length) delete m.providerOptions;
  }
  return crypto.createHash('sha1').update(JSON.stringify(m)).digest('hex');
}
export class GrokReader {
  constructor(file) {
    Object.assign(this, { file, id: parse(file).id, ids: [], start: 0, prompt: [] });
    this.index = { count: 0, provisional: false, epoch: '' };
  }

  update() {
    const old = this.ids;
    const { ids, start, moved, prompt } = withStore(this.file, ({ ids, start, msg }) => {
      const key = (id) => id && keyOf(msg(id), id);
      const same = (a, b) => a === b || (!!a && !!b && key(a) === key(b));
      const moved = old.length ? (start !== this.start ? 0 : old.slice(start).findIndex((id, i) => !same(ids[start + i], id))) : -1;
      return { ids, start, moved, prompt: ids[start] === this.prompt[0] ? this.prompt : [ids[start], key(ids[start])] };
    });
    this.index.kept = moved < 0 ? undefined : Math.min(start, this.start) + moved;
    Object.assign(this, { ids, start, prompt });
    this.index.count = ids.length;
    this.index.epoch = epochOf(this.file, start, prompt[1]);
  }

  get epoch() { return this.index.epoch; }
  stableLine() { return Infinity; }
  page(range) { return readPage(this, range, 64, 64); }

  async rows(lo, hi) {
    const { extractForApp, nativeOrderKey } = await import('./extract.mjs');
    const rows = withStore(this.file, ({ msg }) => this.ids.slice(lo, hi).map((id, k) => messageRow(msg(id), `${this.id}:${this.epoch}`, lo + k)));
    const out = [];
    for (const [k, r] of rows.entries()) if (r) out.push({ ...(await extractForApp({ ...r, message: { content: r.content, stop_reason: r.stopReason } })), orderKey: nativeOrderKey(lo + k) });
    return out;
  }
}

function messages(file) {
  const { id } = parse(file);
  return withStore(file, ({ ids, start, msg }) => {
    const sid = `${id}:${epochOf(file, start, ids[start] && keyOf(msg(ids[start]), ids[start]))}`;
    return ids.map((x, i) => messageRow(msg(x), sid, i)).filter(Boolean);
  });
}

export default {
  runtime: 'grok',
  module: import.meta.url,
  catalog: { kind: 'file', files, match: parse, newState, advance, summarize: (file, id) => advance(file, id, newState()), view, status, running: leases },
  history: (target) => new GrokReader(target.file),
  messages,
};
