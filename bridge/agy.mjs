// Google Antigravity (agy): each app data dir (CLI, desktop app, IDE) has conversation_summaries.db (titles, cwd,
// status) and brain/<id>/.system_generated/logs/transcript_full.jsonl, one step per line. Catalog, history and tool
// details; the index, history and tool-details workers load this module too.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LineIndex } from './history-line-index.mjs';
import { readPage } from './history-page.mjs';
import { lockHolder, lockHolders } from './dsh-locks.mjs';
import { previewText } from './session.mjs';
import { open } from './sqlite-ro.mjs';
import { recentKeys } from './transfer-store.mjs';

export const HOME = path.join(os.homedir(), '.gemini');
export const APPS = ['antigravity-cli', 'antigravity', 'antigravity-ide'];
const LOG = path.join('.system_generated', 'logs', 'transcript_full.jsonl');
const HEAD = /^\{"step_index":(\d+),"source":"\w+","type":"(\w+)"/;
const BUF = Buffer.allocUnsafe(1 << 16);
const dbs = Object.fromEntries(await Promise.all(APPS.map(async (app) => [app, await open(path.join(HOME, app, 'conversation_summaries.db'))])));
const meta = new Map(); // app → { version, rows: Map(id → summary row) }

const ls = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
export const transcript = (app, id) => path.join(HOME, app, 'brain', id, LOG);

export function parse(file) {
  const p = path.relative(HOME, file).split(path.sep);
  return p.length === 6 && APPS.includes(p[0]) && p[1] === 'brain' && path.join(...p.slice(3)) === LOG ? { id: p[2], app: p[0] } : null;
}

const files = () => APPS.flatMap((app) => ls(path.join(HOME, app, 'brain')).map((id) => transcript(app, id)));

// The app's summary rows, re-read when another connection committed (a missing database has none).
export function summaries(app) {
  const m = meta.get(app) || meta.set(app, { version: null, rows: new Map() }).get(app);
  try {
    const version = dbs[app].dataVersion();
    if (version !== m.version) {
      m.rows = new Map(dbs[app].all('SELECT conversation_id id, title, preview, workspace_uris uris, status, parent_conversation_id parent FROM conversation_summaries')
        .map((row) => [row.id, row]));
      m.version = version;
    }
  } catch {}
  return m.rows;
}

// A desktop conversation without a folder runs in its own scratch dir; it is listed in one virtual project.
const APP_PROJECT = 'agy:app';
export const cwdOf = (row) => { try { return fileURLToPath(JSON.parse(row.uris)[0]); } catch { return ''; } };

// Only complete lines are counted (the watcher pushes what follows them); titles and status are the summary row's.
function advance(file, id, state) {
  const fd = fs.openSync(file, 'r');
  try {
    for (let pos = state.offset, n; (n = fs.readSync(fd, BUF, 0, BUF.length, pos)) > 0; pos += n) {
      for (let i = BUF.indexOf(10); i !== -1 && i < n; i = BUF.indexOf(10, i + 1)) Object.assign(state, { lines: state.lines + 1, offset: pos + i + 1 });
    }
  } finally {
    fs.closeSync(fd);
  }
  return state;
}
const newState = () => ({ offset: 0, lines: 0 });

function view(rec, index) {
  const row = summaries(rec.app).get(rec.id);
  if (!row) return null;
  const preview = previewText(row.title || row.preview) || 'New conversation';
  if (row.parent) return { project: '', preview, parent: row.parent, visible: true };
  const cwd = cwdOf(row);
  // `agy --conversation` opens CLI conversations only.
  return { project: cwd ? index.cwdProject(cwd) : APP_PROJECT, preview, agentCount: 0, ...(rec.app === APPS[0] ? {} : { resumable: false }) };
}

// The agy TUI and the desktop app flock presence/<id>.lock while a conversation is open; `agy acp` takes none.
export const presenceFiles = () => APPS.flatMap((app) => ls(path.join(HOME, app, 'presence')).filter((n) => n.endsWith('.lock')).map((n) => path.join(HOME, app, 'presence', n)));
export function holders(locks = lockHolders(presenceFiles)) {
  const held = new Map(); // `<app>/<id>` → { pid }
  for (const file of presenceFiles()) {
    const holder = lockHolder(file, locks);
    if (holder) held.set(`${path.basename(path.dirname(path.dirname(file)))}/${path.basename(file, '.lock')}`, holder);
  }
  return held;
}

// agy keeps RUNNING after its process was killed, so a run counts only while a holder (of it or its parent) lives.
function status(rec, held) {
  const row = summaries(rec.app).get(rec.id);
  return row?.status === 'CASCADE_RUN_STATUS_RUNNING' && (held?.has(`${rec.app}/${rec.id}`) || held?.has(`${rec.app}/${row.parent}`)) ? 'running' : 'completed';
}

// ---------- history: one step → at most one row, by line (steps may be written out of order) ----------
export function mapTool(name, a = {}) {
  switch (name) {
    case 'run_command': return ['Bash', { command: a.CommandLine ?? '', description: a.toolSummary }];
    case 'read_file': return ['Read', { file_path: a.Path ?? '' }];
    case 'write_file': return ['Write', { file_path: a.Path ?? '', content: a.Content ?? '' }];
    case 'edit_file': return ['Edit', { file_path: a.Path ?? '', old_string: a.Target ?? '', new_string: a.Replacement ?? '' }];
    case 'search_web': return ['WebSearch', { query: a.query ?? '' }];
    case 'invoke_subagent': return ['Agent', { description: a.Role ?? '', subagent_type: a.TypeName ?? '', prompt: a.Prompt ?? '' }];
    case 'ask_question': return ['AskUserQuestion', { questions: (a.questions || []).map((q) => ({ question: q.question, multiSelect: !!q.is_multi_select, options: (q.options || []).map((label) => ({ label })) })) }];
    case 'update_steps': return ['TodoWrite', { todos: (a.steps || []).map((s) => ({ content: s.title, status: s.status === 'done' ? 'completed' : s.status })) }];
  }
  return [`mcp__agy__${name}`, a];
}

const text = (t) => [{ type: 'text', text: t }];
// Uploaded images and tool screenshots are files (a file:// URI or a path); the main thread uploads them.
const images = (s) => (s.media || []).map((m) => ({ type: 'image', path: m.uri.startsWith('file:') ? fileURLToPath(m.uri) : m.uri }));
const RESULT_HEAD = /^(?:(?:Created|Completed) At: \S+\n)+/;

// Tool results carry no call id: step k answers call k-P-1 of the nearest planner step P before it. Rows and tool
// ids are keyed by line: two processes writing one conversation repeat step numbers.
function callOf(k, calls) {
  for (let p = k - 1; p >= 0; p--) if (calls.has(p)) return k - p - 1 < calls.get(p)[1] ? `${calls.get(p)[0]}#${k - p - 1}` : null;
  return null;
}

export function stepRow(s, id, calls, line) {
  const base = { uuid: `${id}:L${line}`, timestamp: s.created_at };
  switch (s.type) {
    case 'USER_INPUT': {
      const t = /<USER_REQUEST>\n?([\s\S]*?)\n?<\/USER_REQUEST>/.exec(s.content || '')?.[1] ?? s.content;
      return s.source === 'USER_EXPLICIT' && (t || s.media) ? { ...base, type: 'user', content: [...(t ? text(t) : []), ...images(s)] } : null;
    }
    case 'PLANNER_RESPONSE': {
      if (s.tool_calls?.length) calls.set(s.step_index, [line, s.tool_calls.length]);
      const content = [...(s.thinking ? [{ type: 'thinking', thinking: s.thinking }] : []), ...(s.content ? text(s.content) : []), ...(s.tool_calls || []).map((c, i) => {
        const [name, input] = mapTool(c.name, c.args);
        return { type: 'tool_use', id: `${line}#${i}`, name, input };
      })];
      return content.length ? { ...base, type: 'assistant', content } : null;
    }
    case 'GENERIC': {
      const call = callOf(s.step_index, calls);
      const out = String(s.content ?? '').replace(RESULT_HEAD, '');
      return call && { ...base, type: 'user', content: [{ type: 'tool_result', tool_use_id: call,
        content: s.media ? [...text(out), ...images(s)] : out, is_error: s.status === 'INVALID' || !!s.error }] };
    }
    case 'ERROR_MESSAGE': return { ...base, type: 'system_event', content: s.error || 'Error' };
    default: return null;
  }
}

export class AgyReader {
  constructor(file) {
    this.id = parse(file).id;
    this.calls = new Map(); // planner step → tool call count
    this.index = new LineIndex(file, {
      onLine: (buf, s, e, line) => {
        if (HEAD.exec(buf.latin1Slice(s, Math.min(e, s + 120)))?.[2] !== 'PLANNER_RESPONSE') return;
        try { stepRow(JSON.parse(buf.utf8Slice(s, e)), this.id, this.calls, line); } catch {}
      },
      onReset: () => this.calls.clear(),
    });
  }

  update() { return this.index.update(); }
  get epoch() { return this.index.epoch; }
  stableLine() { return Infinity; }
  page(range) { return readPage(this, range, 64, 64); }

  async rows(lo, hi) {
    const { extractForApp, nativeOrderKey } = await import('./extract.mjs');
    if (hi <= lo) return [];
    const { starts, ends } = this.index;
    const buf = this.index.read(lo, hi);
    const out = [];
    for (let line = lo; line < hi; line++) {
      let row;
      try { row = stepRow(JSON.parse(buf.utf8Slice(starts[line] - starts[lo], ends[line] - starts[lo])), this.id, this.calls, line); } catch { continue; }
      if (!row) continue;
      const msg = await extractForApp({ ...row, message: { content: row.content } });
      out.push({ ...msg, orderKey: nativeOrderKey(line) });
    }
    return out;
  }
}

function messages(file) {
  const { id } = parse(file);
  const calls = new Map();
  return fs.readFileSync(file, 'utf8').split('\n').flatMap((raw, line) => {
    try { return stepRow(JSON.parse(raw), id, calls, line) || []; } catch { return []; }
  });
}

// A prompt Baton sent keeps the App's turn id (main thread: the live drain sets it, history pages read it).
export const promptIds = recentKeys();
export async function withImages(rows) {
  for (const row of rows) row.nativeId ||= promptIds.get(row.uuid);
  return rows;
}

export default {
  runtime: 'agy',
  module: import.meta.url,
  catalog: { virtualProjects: { [APP_PROJECT]: 'Antigravity' }, kind: 'file', files, match: parse, newState, advance, summarize: (file, id) => advance(file, id, newState()), view, status, running: holders },
  history: (target) => new AgyReader(target.file),
  messages,
  withImages,
};
