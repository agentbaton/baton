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
import { startedMs } from './turn-process.mjs';
import { open } from './sqlite-ro.mjs';

export const HOME = path.join(os.homedir(), '.gemini');
export const APPS = ['antigravity-cli', 'antigravity', 'antigravity-ide'];
const LOG = path.join('.system_generated', 'logs', 'transcript_full.jsonl');
const HEAD = /^\{"step_index":(\d+),"source":"(\w+)","type":"(\w+)"(?:,"status":"(\w*)")?(?:,"created_at":"[^"]*")?(?:,"model":"([^"]+)")?/;
const BUF = Buffer.allocUnsafe(1 << 16);
const dbs = Object.fromEntries(await Promise.all(APPS.map(async (app) => [app, await open(path.join(HOME, app, 'conversation_summaries.db'))])));
const meta = new Map(); // app → { version, rows: Map(id → summary row) }

export const ls = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
export const transcript = (app, id) => path.join(HOME, app, 'brain', id, LOG);

export function parse(file) {
  const p = path.relative(HOME, file).split(path.sep);
  return p.length === 6 && APPS.includes(p[0]) && p[1] === 'brain' && path.join(...p.slice(3)) === LOG ? { id: p[2], app: p[0] } : null;
}

const files = () => APPS.flatMap((app) => ls(path.join(HOME, app, 'brain')).map((id) => transcript(app, id)));

// Any `agy acp` session call (resume/new/list) rewrites its dir's RUNNING rows: IDLE with the same time, then ''. A
// turn's own end writes IDLE with a new time. So a run is a RUNNING row, or one that only such a rewrite changed.
const running = (row, old) => row.status === 'CASCADE_RUN_STATUS_RUNNING'
  || (!!old?.run && (row.status === '' || (row.status === 'CASCADE_RUN_STATUS_IDLE' && !(row.at > old.at))));

// The app's summary rows, re-read when another connection committed (a missing database has none).
export function summaries(app) {
  const m = meta.get(app) || meta.set(app, { version: null, rows: new Map() }).get(app);
  try {
    const version = dbs[app].dataVersion();
    if (version !== m.version) {
      m.rows = new Map(dbs[app].all('SELECT conversation_id id, title, preview, workspace_uris uris, status, parent_conversation_id parent, last_modified_time at FROM conversation_summaries')
        .map((row) => [row.id, { ...row, run: running(row, m.rows.get(row.id)) }]));
      m.version = version;
    }
  } catch {}
  return m.rows;
}

// A desktop conversation without a folder runs in its own scratch dir; it is listed in one virtual project.
const APP_PROJECT = 'agy:app';
export const cwdOf = (row) => { try { return fileURLToPath(JSON.parse(row.uris)[0]); } catch { return ''; } };

// Only complete lines are counted (the watcher pushes what follows them); the model is the last planner step's (read
// from the line head); titles and status are the summary row's.
function advance(file, id, state) {
  const fd = fs.openSync(file, 'r');
  try {
    let head = ''; // the start of a line an earlier read began
    for (let pos = state.offset, n, s, i; (n = fs.readSync(fd, BUF, 0, BUF.length, pos)) > 0; pos += n) {
      for (s = 0, i = BUF.indexOf(10); i !== -1 && i < n; s = i + 1, i = BUF.indexOf(10, s)) {
        state.model = HEAD.exec(head + BUF.latin1Slice(s, Math.min(i, s + 200)))?.[5] || state.model;
        head = '';
        Object.assign(state, { lines: state.lines + 1, offset: pos + i + 1 });
      }
      if (head.length < 200) head += BUF.latin1Slice(s, Math.min(n, s + 200 - head.length));
    }
  } finally {
    fs.closeSync(fd);
  }
  return state;
}
const newState = () => ({ offset: 0, lines: 0, model: '' });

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
let starts = new Map(); // pid → its start, fixed while it lives (on macOS a `ps` each)
export function holders() {
  const locks = lockHolders(presenceFiles), held = new Map(), was = starts; // `<app>/<id>` → { pid, since: its start }
  starts = new Map();
  for (const file of presenceFiles()) {
    const holder = lockHolder(file, locks);
    if (!holder) continue;
    const since = starts.get(holder.pid) ?? was.get(holder.pid) ?? startedMs(holder.pid);
    starts.set(holder.pid, since);
    held.set(`${path.basename(path.dirname(path.dirname(file)))}/${path.basename(file, '.lock')}`, { ...holder, since });
  }
  return held;
}

// The last stored step is a reply without tool calls.
function replied(rec) {
  const end = rec.state?.offset || 0;
  const n = Math.min(end, 1 << 20);
  const buf = Buffer.allocUnsafe(n);
  const fd = fs.openSync(rec.file, 'r');
  try { fs.readSync(fd, buf, 0, n, end - n); } finally { fs.closeSync(fd); }
  try {
    const s = JSON.parse(buf.toString('utf8', buf.lastIndexOf(10, n - 2) + 1, n - 1));
    return s.type === 'PLANNER_RESPONSE' && !s.tool_calls?.length;
  } catch { return false; }
}

// A run counts only while a holder (of it or its parent) lives: agy keeps RUNNING after its process was killed. A
// rewritten run lasts until its turn ends (or its last step is a reply). A child last written before its parent's
// holder started (or its Baton turn: `since`) died earlier.
function status(rec, held) {
  const row = summaries(rec.app).get(rec.id), p = held.get(`${rec.app}/${row?.parent}`);
  if (!held.has(`${rec.app}/${rec.id}`) && !(p && !(rec.ms < p.since))) return 'completed';
  return row?.run && (row.status === 'CASCADE_RUN_STATUS_RUNNING' || !replied(rec)) ? 'running' : 'completed';
}

// ---------- history: one step → at most one row, by line (steps may be written out of order) ----------
export function mapTool(name, a) {
  switch (name) {
    case 'run_command': return ['Bash', { command: a.CommandLine, description: a.toolSummary }];
    case 'read_file': return ['Read', { file_path: a.Path }];
    case 'write_file': return ['Write', { file_path: a.Path, content: a.Content }];
    case 'edit_file': return ['Edit', { file_path: a.Path, old_string: a.Target, new_string: a.Replacement }];
    case 'search_web': return ['WebSearch', { query: a.query }];
    case 'invoke_subagent': return ['Agent', { description: a.Role, subagent_type: a.TypeName, prompt: a.Prompt }];
    case 'ask_question': return ['AskUserQuestion', { questions: a.questions.map((q) => ({ question: q.question, multiSelect: !!q.is_multi_select, options: q.options.map((label) => ({ label })) })) }];
    case 'update_steps': return ['TodoWrite', { todos: a.steps.map((s) => ({ content: s.title, status: s.status === 'done' ? 'completed' : s.status })) }];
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

function stepRow(s, id, calls, line) {
  const base = { uuid: `${id}:L${line}`, timestamp: s.created_at };
  switch (s.type) {
    case 'USER_INPUT': {
      const t = /<USER_REQUEST>\n?([\s\S]*?)\n?<\/USER_REQUEST>/.exec(s.content)?.[1];
      return { ...base, type: 'user', content: [...(t ? text(t) : []), ...images(s)] };
    }
    case 'PLANNER_RESPONSE': {
      if (s.tool_calls?.length) calls.set(s.step_index, [line, s.tool_calls.length]);
      const content = [...(s.thinking ? [{ type: 'thinking', thinking: s.thinking }] : []), ...(s.content ? text(s.content) : []), ...(s.tool_calls || []).map((c, i) => {
        const [name, input] = mapTool(c.name, c.args);
        return { type: 'tool_use', id: `${line}#${i}`, name, input };
      })];
      return { ...base, type: 'assistant', content, stopReason: s.tool_calls?.length ? 'tool_use' : 'end_turn' };
    }
    case 'GENERIC': {
      const call = callOf(s.step_index, calls);
      const out = s.content.replace(RESULT_HEAD, '');
      return call && { ...base, type: 'user', content: [{ type: 'tool_result', tool_use_id: call,
        content: s.media ? [...text(out), ...images(s)] : out, is_error: s.status === 'INVALID' || !!s.error || /^Command exited with code -?[1-9]/.test(out) }] };
    }
    case 'ERROR_MESSAGE': return { ...base, type: 'system_event', content: s.error };
  }
}

// agy stores nothing for a cancelled, denied or killed step. A turn whose last planner step has a call without a
// result, ended by the next prompt (or the end of a turn no longer running), gets error results for its open calls
// and an interrupted row, after the line before that prompt (or the last line). A command agy moved to a background
// task (result RUNNING) stays open until its task reports back (a cancelled task does not count); its rows (`#cutb`)
// wait while the conversation runs, and a reply meanwhile ("started in the background") does not end the turn.
const TASK_END = /Task id \\"[^"\\]*\/task-(\d+)\\" (?!was canceled)/;
const cutRows = (id, line, ids, timestamp, bg) => [...ids.map((tool_use_id) => ({ type: 'user', content: [{ type: 'tool_result', tool_use_id,
  content: 'The tool use was rejected or interrupted.', is_error: true }] })), { type: 'user', content: text('[Request interrupted by user for tool use]') }]
  .map((row, k) => ({ ...row, uuid: `${id}:L${line}#cut${bg ? 'b' : ''}${k}`, timestamp }));

export class AgyReader {
  constructor(file) {
    this.id = parse(file).id;
    this.calls = new Map(); // planner step → [line, tool call count]
    this.cuts = new Map(); // line → open tool ids of the turn a prompt after it ended
    this.bg = new Map(); // background task step → tool id
    const turn = (start = -1) => ({ open: new Set(), last: -1, start });
    this.turn = turn();
    this.index = new LineIndex(file, {
      onLine: (buf, s, e, line) => {
        const [, step, source, type, status] = HEAD.exec(buf.latin1Slice(s, Math.min(e, s + 200))) || [];
        if (type === 'PLANNER_RESPONSE') {
          try { stepRow(JSON.parse(buf.utf8Slice(s, e)), this.id, this.calls, line); } catch {}
          const [at, n] = this.calls.get(+step) || [];
          this.turn.last = at === line ? line : -1;
          for (let i = 0; at === line && i < n; i++) this.turn.open.add(`${line}#${i}`);
        } else if (type === 'GENERIC' || (type === 'SYSTEM_MESSAGE' && this.bg.size)) {
          const call = type === 'GENERIC' ? callOf(+step, this.calls) : this.bg.get(TASK_END.exec(buf.utf8Slice(s, e))?.[1]);
          if (status === 'RUNNING') { this.bg.set(step, call); return; }
          this.turn.open.delete(call);
          for (const [at, ids] of this.cuts) if (ids.includes(call)) ids.length > 1 ? ids.splice(ids.indexOf(call), 1) : this.cuts.delete(at);
        } else if (source === 'USER_EXPLICIT') {
          if (this.tail()) this.cuts.set(line - 1, this.tail());
          this.turn = turn(line);
        }
      },
      onReset: () => { this.calls.clear(); this.cuts.clear(); this.bg.clear(); this.turn = turn(); },
    });
  }

  tail() {
    const ids = [...this.turn.open];
    return ids.some((id) => id.startsWith(`${this.turn.last}#`) || this.background(id)) ? ids : null;
  }

  background(id) { return [...this.bg.values()].includes(id); }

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
    const last = this.index.count - (this.index.provisional ? 2 : 1);
    const waits = [...this.turn.open].some((c) => this.background(c)) ? this.turn.start : Infinity;
    for (let line = lo; line < hi; line++) {
      let s, row;
      try { row = stepRow(s = JSON.parse(buf.utf8Slice(starts[line] - starts[lo], ends[line] - starts[lo])), this.id, this.calls, line); } catch {}
      if (line > waits && row?.stopReason === 'end_turn') row.stopReason = 'tool_use';
      const cut = this.cuts.get(line) || (line === last && this.tail());
      for (const [k, r] of [row, ...(cut ? cutRows(this.id, line, cut, s?.created_at, cut.some((c) => this.background(c))) : [])].entries()) {
        if (r) out.push({ ...(await extractForApp({ ...r, message: { content: r.content, stop_reason: r.stopReason } })), orderKey: nativeOrderKey(line, k) });
      }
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

export default {
  runtime: 'agy',
  module: import.meta.url,
  catalog: { virtualProjects: { [APP_PROJECT]: 'Antigravity' }, kind: 'file', files, match: parse, newState, advance, summarize: (file, id) => advance(file, id, newState()), view, status, running: holders },
  history: (target) => new AgyReader(target.file),
  messages,
};
