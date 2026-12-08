// Agent calls: `baton agent run|wait|list|stop|enable|disable|status` (agent-cli.mjs) reach the Bridge here. A run is an
// ordinary Baton send; the new Session is linked to its caller. Design: docs/agent-calls-plan.md.
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { BRIDGE_HOME, CLAUDE_PROJECTS } from './config.mjs';
import { AGY_FLAG, CLAUDE_FLAG, agentEndpoint, enabled, probeFlag, setEnabled, statusLines } from './agent-skill.mjs';
import { findRuntimeBin } from './runtime-bin.mjs';
import { resolveClaudeBin } from './session.mjs';
import { agentLinks } from './agent-links.mjs';
import { runtimeAdapters } from './runtime-registry.mjs';
import { parseStorageSessionId, projectHashFromCwd, storageSessionId } from './session-identity.mjs';
import { dropHeldDone, releaseHeldDone } from './notify.mjs';

const WORKTREES_DIR = path.join(BRIDGE_HOME, 'worktrees');
const VAR_RUNTIME = { CLAUDE_CODE_SESSION_ID: 'claude', CODEX_THREAD_ID: 'codex', OPENCODE_SESSION_ID: 'opencode',
  HERMES_SESSION_ID: 'hermes', PI_SESSION_ID: 'pi', DSH_SESSION_ID: 'dsh', KIRO_SESSION_ID: 'kiro', GROK_SESSION_ID: 'grok' };
const MAX_DEPTH = 3;
const DEFAULT_TIMEOUT_S = 100;
const ACTIVE = new Set(['running', 'needs_input']);
const statusOf = (s) => (s === 'needs_input' || s === 'running' ? s : 'completed');
// --model / --effort: the runtimes whose model Baton sets per Session.
const SETTINGS_RUNTIMES = new Set(['claude', 'codex', 'grok', 'agy']);

// ---------- run / wait ----------
let deps = null; // { index, send(msg) → result, interrupt(msg), drives(sessionId), history(params), threadsChanged(parentId, project) }
const turnWaiters = new Map(); // turnId → Set(resolve)
const sessionWaiters = new Map(); // sessionId → Set(resolve)
// `run --no-wait`: the child's turn end wakes its caller; until then the caller's Done does not alert. Kept in a small
// file too: a Bridge restart does not end every child (Codex's app-server outlives it), so the status check still wakes.
const WAKES_FILE = path.join(BRIDGE_HOME, 'agent-wakes.json');
const WAKE_CHECK_MS = 15_000;
const wakes = new Map(); // child turnId → { caller: { sessionId, project }, session, at, waking? }
let wakeTimer = null;
function saveWakes() {
  try {
    // Only wakes whose child is known: one whose send had not answered is dropped by a restart.
    const known = [...wakes].filter(([, w]) => w.session).map(([turnId, { caller, session, at }]) => ({ turnId, caller, session, at }));
    if (!known.length) fs.rmSync(WAKES_FILE, { force: true });
    else fs.writeFileSync(WAKES_FILE, JSON.stringify(known));
  } catch {}
  if (wakes.size && !wakeTimer) { wakeTimer = setInterval(checkWakes, WAKE_CHECK_MS); wakeTimer.unref?.(); }
  if (!wakes.size && wakeTimer) { clearInterval(wakeTimer); wakeTimer = null; }
}
function loadWakes() {
  try { for (const { turnId, ...w } of JSON.parse(fs.readFileSync(WAKES_FILE, 'utf8'))) if (w.session) wakes.set(turnId, w); } catch {}
  saveWakes();
}
// A missed stream_end (restart, a turn the Bridge did not run): the child is no longer active.
function checkWakes() {
  for (const [turnId, w] of wakes) if (w.session && Date.now() - w.at > WAKE_CHECK_MS && !ACTIVE.has(liveStatus(w.session))) void wake(turnId);
}
export const holdsDone = (sessionId) => [...wakes.values()].some((w) => w.caller.sessionId === sessionId);
function settle(turnId) {
  const w = wakes.get(turnId);
  if (wakes.delete(turnId)) saveWakes();
  return w;
}

export function configureAgentCalls(next) { deps = next; loadWakes(); }

// A child is listed only once its runtime writes it: then its caller's pages re-read their thread list (ws.mjs onDirty).
const unlisted = new Map(); // child sessionId → { caller, until }
export function publishListed() {
  for (const [child, { caller, until }] of unlisted) {
    const listed = !!rootRow(child);
    if (!listed && Date.now() < until) continue;
    unlisted.delete(child);
    if (listed) deps.threadsChanged?.(caller.sessionId, caller.project);
  }
}

// A send steered into a running turn (a grandchild's wake) ends a segment `continued`: only the last end counts.
export const finalEnd = (data) => data?.action === 'stream_end' && !(data.continued && data.executionId);

// From wsSend: the end of a turn wakes whoever waits for it.
export function agentCallEvent(data) {
  if (!finalEnd(data)) return;
  // Claude's turn events name the sent turn `sent-<id>`; its execution id is the id the send carried.
  const turnId = turnWaiters.has(data.executionId) || wakes.has(data.executionId) ? data.executionId : data.turnId;
  if (wakes.has(turnId)) void wake(turnId);
  for (const map of [[turnWaiters, turnId], [sessionWaiters, data.sessionId]]) {
    const set = map[1] && map[0].get(map[1]);
    if (set) { map[0].delete(map[1]); for (const resolve of set) resolve(true); }
  }
}

function waitFor(map, key, ms, onClose) {
  return new Promise((resolve) => {
    const set = map.get(key) || new Set();
    map.set(key, set);
    const done = (ended) => { clearTimeout(timer); set.delete(done); if (!set.size && map.get(key) === set) map.delete(key); resolve(ended); };
    const timer = setTimeout(() => done(false), ms);
    set.add(done);
    onClose(() => done(false));
  });
}

const rootRow = (id) => deps.index.snapshot().catalog.roots.find((row) => row.sessionId === id) || null;
const rowIn = (project, id) => (deps.index.snapshot().catalog.byProject.get(project) || []).find((row) => row.sessionId === id) || null;
const liveStatus = (id) => statusOf(deps.index.statuses.get(id));

// The calling Session: a session variable of a Session Baton runs a turn in (innermost = most recently
// written), else the first ancestor pid a runtime started for a Session.
export function callerOf(req) {
  const candidates = Object.entries(req.ids || {}).map(([name, value]) => VAR_RUNTIME[name] && value && storageSessionId(VAR_RUNTIME[name], value))
    .filter((id) => id && ACTIVE.has(liveStatus(id))).map(rootRow).filter(Boolean).sort((a, b) => b.ms - a.ms);
  if (candidates[0]) return candidates[0];
  for (const pid of req.ancestors || []) {
    for (const adapter of runtimeAdapters) {
      const id = adapter.interaction?.pidSession?.(pid);
      const row = id && rootRow(storageSessionId(adapter.runtime, id));
      if (row) return row;
    }
  }
  return null;
}

function depthOf(row) {
  let depth = 0;
  for (let id = row.sessionId, project = row.project; depth <= MAX_DEPTH; depth++) {
    const up = agentLinks.parentOf(project, id);
    if (!up || !rowIn(up.parentProject, up.parent)) break;
    ({ parent: id, parentProject: project } = up);
  }
  return depth;
}

const blockText = (content) => (Array.isArray(content)
  ? content.filter((b) => b?.type === 'text').map((b) => String(b.text ?? '')).join('\n')
  : typeof content === 'string' ? content : '').trim();

// The turn's final answer: assistant text after its last tool call (the turn's prompt found by its turn id where the
// runtime keeps it, else the last prompt); a turn that ends on a tool call gives its last text.
export function replyFrom(messages, turnId) {
  let start = messages.findLastIndex((m) => m.type === 'user' && turnId && JSON.stringify([m.uuid, m.nativeId]).includes(turnId));
  if (start === -1) start = messages.findLastIndex((m) => m.type === 'user' && blockText(m.content));
  const turn = messages.slice(start + 1);
  const tool = turn.findLastIndex((m) => Array.isArray(m.content) && m.content.some((b) => b?.type === 'tool_use' || b?.type === 'tool_result'));
  const texts = (rows) => rows.filter((m) => m.type === 'assistant').map((m) => blockText(m.content)).filter(Boolean);
  return texts(turn.slice(tool + 1)).join('\n\n') || texts(turn).at(-1) || '';
}

const NO_REPLY = 'The turn ended without a reply (it may have been interrupted, e.g. by a Bridge restart).';
const finished = (session, runtime, reply) => ({ session, runtime, status: 'completed', reply, ...(reply ? {} : { note: NO_REPLY }) });

async function replyOf(sessionId, turnId) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 1000)); // the stored reply can land after stream_end
    try {
      const text = replyFrom((await deps.history({ sessionId, limit: 40 })).messages || [], turnId);
      if (text) return text;
    } catch {}
  }
  return '';
}

// The caller is woken with the reply as a message, also after the user interrupted it (the result is not lost).
// The caller stays held until its wake is handed over, so a turn ending meanwhile does not alert twice.
async function wake(turnId) {
  const w = wakes.get(turnId);
  if (!w?.session || w.waking) return;
  w.waking = true;
  const caller = w.caller.sessionId;
  let result = { error: 'its Session is gone' };
  if (rootRow(caller)) {
    const reply = await replyOf(w.session, turnId);
    const label = parseStorageSessionId(w.session).runtime;
    const text = `[Baton] ${label} finished (session ${w.session}; continue it with baton agent run --session ${w.session}).\n\n${reply || NO_REPLY}`;
    result = await deps.send({ sessionId: caller, runtime: parseStorageSessionId(caller).runtime,
      text, turnId: crypto.randomUUID(), requestId: crypto.randomUUID() }).catch((error) => ({ error: error.message }));
  }
  settle(turnId);
  if (result?.ok) return void dropHeldDone(caller); // the woken turn alerts
  console.error(`[agent] could not wake ${caller}: ${result?.error || 'send failed'}`);
  if (!holdsDone(caller)) releaseHeldDone(caller); // its last reply alerts after all
}

async function worktree(cwd, name) {
  if (!/^[\w.-]{1,64}$/.test(name)) throw new Error('--worktree takes a short name (letters, digits, . _ -).');
  const git = async (args) => (await promisify(execFile)('git', ['-C', cwd, ...args], { encoding: 'utf8', timeout: 300_000 })).stdout.trim();
  const top = await git(['rev-parse', '--show-toplevel']);
  const dir = path.join(WORKTREES_DIR, `${path.basename(top)}-${crypto.createHash('sha256').update(top).digest('hex').slice(0, 8)}`, name);
  if (!fs.existsSync(dir)) {
    // The branch outlives a removed checkout: reuse it.
    const branch = `baton/${name}`;
    const exists = await git(['branch', '--list', branch]);
    if (exists) await git(['worktree', 'prune']);
    await git(['worktree', 'add', ...(exists ? [dir, branch] : ['-b', branch, dir, 'HEAD'])]);
  }
  return path.join(dir, path.relative(top, cwd));
}

// The --help probes behind the skill flags, before the first spawn needs them.
export function probeSkillFlags() {
  if (!enabled()) return;
  const claude = resolveClaudeBin();
  if (claude) void probeFlag(claude, ...CLAUDE_FLAG);
  const agy = findRuntimeBin('agy')?.bin;
  if (agy) void probeFlag(agy, ...AGY_FLAG);
}

async function run(req, onStarted, onClose) {
  if (!enabled()) return { error: 'Agent calls are off on this computer. Run: baton agent enable' };
  const caller = callerOf(req);
  if (caller && depthOf(caller) >= MAX_DEPTH) return { error: `nesting limit reached (${MAX_DEPTH} levels)` };
  const timeoutMs = Math.max(1, Number(req.timeout) || DEFAULT_TIMEOUT_S) * 1000;
  if (!req.text) return { error: 'No task text.' };
  const turnId = crypto.randomUUID();
  const runtime = req.session ? parseStorageSessionId(req.session).runtime : req.runtime;
  const settings = Object.fromEntries(['model', 'effort'].filter((k) => req[k]).map((k) => [k, String(req[k])]));
  if (Object.keys(settings).length && !SETTINGS_RUNTIMES.has(runtime)) {
    return { error: `--model and --effort are not supported for ${runtime} (only ${[...SETTINGS_RUNTIMES].join(', ')}).` };
  }
  let msg;
  if (req.session) {
    const target = parseStorageSessionId(req.session);
    if (!rootRow(target.sessionId)) return { error: `Unknown session ${req.session}` };
    if (ACTIVE.has(liveStatus(target.sessionId))) return { session: target.sessionId, runtime: target.runtime, status: 'busy' };
    msg = { sessionId: target.sessionId, runtime: target.runtime };
  } else {
    if (!req.runtime) return { error: '--runtime or --session is required.' };
    const cwd = req.worktree ? await worktree(req.cwd, req.worktree) : req.cwd;
    // The child starts in this exact folder: the project hash folds a worktree into its main checkout.
    msg = { projectHash: projectHashFromCwd(cwd, CLAUDE_PROJECTS), runtime: req.runtime, cwd, workCwd: cwd };
  }
  let closed = false;
  onClose(() => { closed = true; });
  // Only a turn Baton runs can be woken (a terminal's Claude, say, cannot take a message from the Bridge).
  const wakeCaller = req.noWait && caller && deps.drives(caller.sessionId);
  if (wakeCaller) { wakes.set(turnId, { caller: { sessionId: caller.sessionId, project: caller.project }, session: msg.sessionId || null, at: Date.now() }); saveWakes(); }
  const ended = req.noWait ? Promise.resolve(false) : waitFor(turnWaiters, turnId, timeoutMs, onClose);
  const result = await deps.send({ ...msg, settings: Object.keys(settings).length ? settings : undefined, text: req.text, turnId, requestId: turnId });
  if (!result?.ok) { settle(turnId); return { error: result?.error || 'The send failed.' }; }
  const session = result.sessionId || msg.sessionId;
  if (wakes.has(turnId)) { wakes.get(turnId).session = session; saveWakes(); }
  const linked = !msg.sessionId && caller;
  if (linked) {
    // Claude files a Session under its own folder's project, worktree or not; the others under the folded one.
    const childProject = parseStorageSessionId(session).runtime === 'claude'
      ? projectHashFromCwd(msg.cwd, CLAUDE_PROJECTS, false) : deps.index.cwdProject(msg.cwd);
    agentLinks.add({ child: session, childProject, parent: caller.sessionId, parentProject: caller.project, turnId });
    deps.threadsChanged?.(caller.sessionId, caller.project);
    if (!rootRow(session)) unlisted.set(session, { caller, until: Date.now() + 10 * 60_000 });
  }
  if (!closed) onStarted(session);
  const done = await ended;
  if (linked) deps.threadsChanged?.(caller.sessionId, caller.project); // the child is in the index by now
  const childRuntime = parseStorageSessionId(session).runtime;
  if (req.noWait) {
    return { session, runtime: childRuntime, status: 'running', reply: '',
      note: wakeCaller ? 'You will get its reply as a message when it ends.' : 'Baton cannot message this Session: use wait to get the reply.' };
  }
  if (!done) return { session, runtime: childRuntime, status: ACTIVE.has(liveStatus(session)) ? liveStatus(session) : 'running', reply: '' };
  return finished(session, childRuntime, await replyOf(session, turnId));
}

// Stops the running turn of a Session the caller started (or one of theirs); no wake follows it.
async function stop(req) {
  if (!enabled()) return { error: 'Agent calls are off on this computer. Run: baton agent enable' };
  const target = req.session && parseStorageSessionId(req.session);
  const row = target && rootRow(target.sessionId);
  if (!row) return { error: `Unknown session ${req.session || ''}`.trim() };
  const caller = callerOf(req);
  let up = caller && { parent: row.sessionId, parentProject: row.project };
  for (let depth = 0; up && up.parent !== caller.sessionId && depth <= MAX_DEPTH; depth++) up = agentLinks.parentOf(up.parentProject, up.parent);
  if (!caller || up?.parent !== caller.sessionId) return { error: `stop works only on a Session this Session started (${row.sessionId} is not one).` };
  // Neither its own wake nor one its children would send it (that would start it again).
  for (const [turnId, w] of wakes) if (w.session === row.sessionId || w.caller.sessionId === row.sessionId) settle(turnId);
  if (!holdsDone(caller.sessionId)) dropHeldDone(caller.sessionId);
  if (!ACTIVE.has(liveStatus(row.sessionId))) return { session: row.sessionId, runtime: target.runtime, status: 'completed' };
  await deps.interrupt({ sessionId: row.sessionId, runtime: target.runtime });
  return { session: row.sessionId, runtime: target.runtime, status: 'stopped' };
}

async function wait(req, onClose) {
  if (!enabled()) return { error: 'Agent calls are off on this computer. Run: baton agent enable' };
  const session = req.session && parseStorageSessionId(req.session).sessionId;
  if (!session || !rootRow(session)) return { error: `Unknown session ${req.session || ''}`.trim() };
  const runtime = parseStorageSessionId(session).runtime;
  if (ACTIVE.has(liveStatus(session))) {
    const done = await waitFor(sessionWaiters, session, Math.max(1, Number(req.timeout) || DEFAULT_TIMEOUT_S) * 1000, onClose);
    if (!done) return { session, runtime, status: liveStatus(session) === 'needs_input' ? 'needs_input' : 'running', reply: '' };
  }
  return finished(session, runtime, await replyOf(session, ''));
}

// The Sessions the caller started, else every linked Session of the cwd's project: what a lost `run` started.
function list(req) {
  if (!enabled()) return { error: 'Agent calls are off on this computer. Run: baton agent enable' };
  const caller = callerOf(req);
  const project = caller ? caller.project : deps.index.cwdProject(req.cwd);
  const links = caller ? agentLinks.childrenOf(caller.project, caller.sessionId)
    : [...agentLinks.project(project).up.keys()].map((child) => ({ child, childProject: project }));
  const rows = links.map((l) => rowIn(l.childProject, l.child)).filter(Boolean).sort((a, b) => b.ms - a.ms);
  return { sessions: rows.map((row) => ({ session: row.sessionId, runtime: parseStorageSessionId(row.sessionId).runtime,
    status: statusOf(row.status), title: row.preview, lastActive: new Date(row.ms).toISOString() })) };
}

async function handle(req, send, onClose) {
  switch (req.cmd) {
    case 'enable': case 'disable': { const lines = setEnabled(req.cmd === 'enable'); probeSkillFlags(); return { lines }; }
    case 'status': return { lines: statusLines(true) };
    case 'run': return run(req, (session) => send({ started: session }), onClose);
    case 'wait': return wait(req, onClose);
    case 'list': return list(req);
    case 'stop': return stop(req);
    default: return { error: `Unknown command ${req.cmd}` };
  }
}

export function startAgentServer() {
  const endpoint = agentEndpoint();
  if (process.platform !== 'win32') { try { fs.unlinkSync(endpoint); } catch {} }
  const server = net.createServer((socket) => {
    let buffer = '';
    const closers = [];
    socket.setEncoding('utf8');
    socket.on('error', () => {});
    socket.on('close', () => closers.splice(0).forEach((fn) => fn()));
    socket.on('data', (chunk) => {
      if (buffer === null) return;
      buffer += chunk;
      const i = buffer.indexOf('\n');
      if (i === -1) { if (buffer.length > 1 << 20) socket.destroy(); return; }
      let req;
      try { req = JSON.parse(buffer.slice(0, i)); } catch { return void socket.end('{"error":"Bad request"}\n'); }
      buffer = null;
      const send = (line) => !socket.destroyed && socket.write(`${JSON.stringify(line)}\n`);
      handle(req, send, (fn) => closers.push(fn))
        .catch((error) => ({ error: error.message }))
        .then((result) => !socket.destroyed && socket.end(`${JSON.stringify(result)}\n`));
    });
  });
  server.on('error', (error) => console.error(`[agent] endpoint unavailable: ${error.message}`));
  server.listen(endpoint, () => { if (process.platform !== 'win32') try { fs.chmodSync(endpoint, 0o600); } catch {} });
  return server;
}
