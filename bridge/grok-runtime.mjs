// Grok Build interaction, watcher and adapter. A Baton turn runs `agent-host agent --no-leader stdio`
// (acp-session.mjs): session/resume (no replay) or session/new, then the prompt; every row comes from the
// session's Merkle store, so a live turn and its history match.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import grok, { CHATS, HOME, LEASES, SESSIONS, GrokReader, hostFile, leaseFiles, leases, parse, permissionTool, recordFile, stored, toolId, unstreamed } from './grok.mjs';
import { refreshLocks } from './dsh-locks.mjs';
import { acpPrompt, acpSessions, matchOption } from './acp-session.mjs';
import { findRuntimeBin } from './runtime-bin.mjs';
import { executableOptions } from './platform.mjs';
import { defineRuntimeAdapter } from './runtime-adapter.mjs';
import { defineInteractionAdapter } from './interaction-adapter.mjs';
import { defineRuntimeWatcher } from './watcher-adapter.mjs';
import { sessionIndex } from './session-index.mjs';
import { storageSessionId } from './session-identity.mjs';
import { lastKnownStatus, reportSessions } from './sync.mjs';
import { batonSessions, localIdleSec } from './presence.mjs';
import { recentKeys } from './transfer-store.mjs';
import { sessionRule } from './session-grants.mjs';
import { _grants as grants, publishNotice } from './ws.mjs';

const promptIds = recentKeys(); // prompt row → the App's turn id of a prompt Baton sent
const mine = new Set(); // pids of Baton's own hosts: they hold the Session's lease too
const configs = new Map(); // Session id ('' = the last seen) → ACP configOptions
const modes = new Map(); // Session id → current mode
const newChoices = new Map(); // folder → { mode, model, effort } for its next new Session
const MODES = [['default', 'Agent'], ['plan', 'Plan'], ['ask', 'Ask']];
const HIDDEN = new Set(['statusline', 'feedback', 'memory']); // TUI screens
let bin = null;
let config = null;
const watches = {};

const sid = (id) => storageSessionId('grok', id);
// The agent-host copy, else an unmigrated legacy chat.
function recOf(id) {
  const rec = sessionIndex.records.get(hostFile(id));
  if (rec?.state) return rec;
  for (const r of sessionIndex.records.values()) if (r.state && r.runtime === 'grok' && r.id === id) return r;
  return null;
}
// Cursor's switch installs ~/.grok/bin/agent-host, x.ai's installer ~/.grok/bin/{grok,agent}; only the unified 2.x host.
function grokBin() {
  if (bin && fs.existsSync(bin)) return bin;
  const dirs = [process.env.GROK_BIN_DIR, path.join(os.homedir(), '.grok', 'bin')].filter(Boolean);
  const found = ['agent-host', 'grok', 'agent'].reduce((f, name) => f || [findRuntimeBin(name, [], '2.0.0', dirs)].find((r) => /\[unified\]|^grok /.test(r?.version)), null);
  return (bin = found?.bin || '') || Promise.reject(new Error('Grok Build (agent-host 2.x) was not found on this device.'));
}

const signedOut = () => new Error('Grok Build is not signed in: run `~/.grok/bin/agent-host login` on the computer.');
async function call(c, method, params, timeoutMs = 60_000) {
  await c.ready;
  const result = await c.rpc.request(method, params, { timeoutMs }).catch((error) => { throw error.rpc && /auth/i.test(error.message) ? Object.assign(signedOut(), { rpc: error.rpc }) : error; });
  const key = result?.sessionId || params.sessionId;
  if (result?.configOptions) for (const k of [key, '']) configs.set(k, result.configOptions);
  if (result?.modes) modes.set(key, result.modes.currentModeId);
  return result;
}
const optionOf = (options, name) => options?.find((o) => (name === 'model' ? o.id === 'model' : o.category === 'thought_level' || o.id === 'reasoning_effort'));
// Grok keeps mode, model and effort per Session itself.
// `strict`: a refusal is the command's error (else it is logged and the new Session starts with Grok's default).
async function configure(c, choice = {}, strict = false) {
  const fail = (name) => (e) => { if (strict) throw new Error(`Grok Build refused ${name} "${choice[name]}": ${e.message}`); console.error(`[grok] ${name}: ${e.message}`); };
  if (choice.mode) await call(c, 'session/set_mode', { sessionId: c.id, modeId: choice.mode }).then(() => modes.set(c.id, choice.mode), fail('mode'));
  for (const name of ['model', 'effort']) {
    if (choice[name]) await call(c, 'session/set_config_option', { sessionId: c.id, configId: optionOf(configs.get(c.id), name)?.id || name, value: choice[name] }).catch(fail(name));
  }
}

const acp = acpSessions('grok', {
  name: 'Grok Build', bin: grokBin, Reader: GrokReader, parse,
  file: (c) => hostFile(c.id),
  update(turn, u, p, c) {
    if (u.sessionUpdate === 'current_mode_update') modes.set(c.id, u.currentModeId);
    // A subagent's updates come on its own session id.
    if (u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text' && p.sessionId === c.id) {
      const text = unstreamed(turn, u.content.text);
      if (!text) return;
      if (!turn.block) turn.framer.start(turn.block = `t${++turn.blocks}`, 'text');
      turn.framer.delta(turn.block, text);
    }
  },
  request: requested,
  // The App's bubble of each prompt Baton sent is that prompt's row, in order.
  row(turn, row) {
    if (row.type === 'user' && row.content[0]?.type === 'text' && turn.tags.length) promptIds.set(row.uuid, row.nativeId = `live:user:${turn.tags.shift()}`);
    if (row.type === 'assistant') { stored(turn, row.content.filter((b) => b.type === 'text').map((b) => b.text).join('')); acp.stopBlock(turn); }
  },
  result: (stop) => ({ is_error: stop !== 'end_turn', subtype: stop === 'cancelled' ? 'interrupted' : stop === 'end_turn' ? undefined : 'error' }),
  // The lock snapshot may predate the exit of the turn's own host.
  report: (id) => refreshLocks(leaseFiles).then(() => reportStatus(recOf(id))),
});
const { conns, close } = acp;
const newTurn = (c, sessionId, callbacks) => acp.newTurn(c, sessionId, callbacks, { tags: [], blocks: 0 });
function connect(cwd) {
  const c = acp.connect(cwd, ['agent', '--no-leader', 'stdio']);
  c.ready.then(() => { const { child } = c.rpc; mine.add(child.pid); child.once('exit', () => mine.delete(child.pid)); }, () => {});
  return c;
}

function prompt(c, turn, text, streamId) {
  turn.tags.push(streamId);
  call(c, 'session/prompt', { sessionId: c.id, prompt: acpPrompt(text), _meta: { promptId: streamId, requestId: streamId } }, 0)
    .then((result) => acp.endTurn(c, turn, result.stopReason), (error) => {
      // A turn Grok refused (rate limit, …), not cancelled, says why; Grok's `data` is the reason for the user.
      const why = [/^Grok Build/.test(error.message) ? error.message : `Grok Build: ${error.message}`, typeof error.rpc?.data === 'string' && error.rpc.data];
      if (error.rpc && !turn.cancelled) publishNotice(sid(c.id), why.filter(Boolean).join(' — ').slice(0, 300), turn.callbacks.liveTurn);
      acp.endTurn(c, turn, 'error', error.message);
    });
}

// A short process on an existing Session (no turn): reads its options or changes its settings.
async function withSession(id, fn) {
  const { cwd } = recOf(id).state, c = Object.assign(connect(cwd), { id });
  try {
    await call(c, 'session/resume', { sessionId: id, cwd, mcpServers: [] });
    return await fn(c);
  } finally {
    close(c);
  }
}

async function requested(c, method, p) {
  if (method.endsWith('ask_user_question')) {
    const qs = p.questions || [];
    return acp.ask(c, toolId(p.toolCallId), { tool_name: 'AskUserQuestion', requires_user_interaction: true, input: { questions: qs.map((q) => ({ question: q.question, multiSelect: !!q.multiSelect,
      options: (q.options || []).map((o) => ({ label: o.label, description: o.description || '' })) })) } }, {
      answer: ({ decision, answers }) => (decision === 'answer' && answers
        ? { outcome: 'accepted', answers: Object.fromEntries(qs.map((q) => [q.question, q.multiSelect ? answers[q.question] || [] : answers[q.question]?.[0] ?? ''])) } : { outcome: 'cancelled' }),
      cancelled: { outcome: 'cancelled' } });
  }
  if (method.endsWith('exit_plan_mode')) {
    return acp.ask(c, toolId(p.toolCallId), { tool_name: 'ExitPlanMode', requires_user_interaction: true, input: { plan: String(p.planContent || '').replace(/^---\n[\s\S]*?\n---\n+/, '') } }, {
      answer: ({ decision, answerText }) => (decision === 'allow' ? { outcome: 'approved' } : decision === 'answer' && answerText ? { outcome: 'request_changes', feedback: answerText } : { outcome: 'abandoned' }),
      cancelled: { outcome: 'abandoned' } });
  }
  if (method !== 'session/request_permission') throw Object.assign(new Error(`${method} not supported`), { code: -32601 });
  if (!c.turn) return { outcome: { outcome: 'cancelled' } };
  const t = p.toolCall || {}, edits = p.options.some((o) => o.optionId === 'allow-edits-session');
  const [name, input] = permissionTool(p);
  // "Yes, for this session": Grok's own for edits; for a command a Bridge grant, as DSH and Pi keep (never with shell syntax).
  const rule = edits ? { toolName: 'Edit' } : name === 'Bash' ? sessionRule({ name, input }) : null;
  const grant = rule && (rule.ruleContent ? `${rule.toolName}(${rule.ruleContent})` : rule.toolName);
  const option = { always: 'always-allow', allow_always: edits ? 'allow-edits-session' : 'allow-once', allow_once: 'allow-once', reject_once: 'reject-once' };
  const pick = (kind) => ({ outcome: { outcome: 'selected', optionId: option[kind] } });
  if (grant && grants.get(sid(c.id)).includes(grant)) return pick('allow_always');
  // "Always allow" is Grok's lasting grant for the project; reject-always is not offered.
  const always = p.options.find((o) => o.optionId === 'always-allow');
  return acp.ask(c, toolId(t.toolCallId), { tool_name: name, input, permission_suggestions: rule ? [{ type: 'addRules', behavior: 'allow', rules: [rule] }] : [],
    ...(always ? { always_scope: { label: always.name } } : {}) }, { pick, grant });
}

function sessionRow(rec, status) {
  const view = sessionIndex.view(rec);
  return view && { id: rec.id, nativeSessionId: rec.id, runtime: 'grok', project: view.project, projectName: sessionIndex.projectPath(view.project),
    lastActive: new Date(rec.ms).toISOString(), size: rec.size, preview: view.preview, model: rec.state.model, status };
}

// Sessions outside a Baton turn: running while a host holds the lease and the last message leaves the turn open.
async function reportStatus(rec) {
  if (!rec?.state || conns.get(rec.id)?.turn || !config) return;
  const status = grok.catalog.status(rec, leases());
  const old = lastKnownStatus.get(sid(rec.id));
  const row = old !== status && sessionRow(rec, status);
  if (!row) return;
  if (old === 'running' && !batonSessions.has(rec.id)) row.localIdleSec = await localIdleSec();
  reportSessions(config, [row]);
}

function changed(full) {
  const file = recordFile(full);
  if (!file || full.endsWith('-shm')) return;
  const before = sessionIndex.records.get(file)?.state?.lines ?? 0;
  sessionIndex.touch(file);
  const rec = sessionIndex.records.get(file);
  if (!rec?.state) return; // not warmed yet: warm-up reads it
  void acp.drain(file, before);
  void reportStatus(rec);
}

const grokInteraction = defineInteractionAdapter({
  ...acp.interaction,

  async sendExisting({ sessionId, nativeSessionId: id, streamId, text, callbacks }) {
    const rec = recOf(id);
    if (!rec) throw new Error('Grok Build session not found on this device.');
    let c = conns.get(id);
    // Read after the wait: the first waiter opens the next connection, the others interject into it.
    while (c?.turn?.ending) c = (await c.turn.ended) ?? conns.get(id);
    if (c?.turn) {
      // Grok lets the running tool finish and reads an interjection at its next step.
      await c.turn.sent;
      // Grok may answer only once the running tool ends; any answer but an error means taken.
      const tags = c.turn.tags;
      tags.push(streamId);
      return void await call(c, '_x.ai/interject', { sessionId: id, text }, 0).catch((error) => { tags.splice(tags.indexOf(streamId), 1); throw error; });
    }
    if (!c) {
      conns.set(id, c = connect(rec.state.cwd));
      c.id = id;
      c.loaded = call(c, 'session/resume', { sessionId: id, cwd: rec.state.cwd, mcpServers: [] });
    }
    // Resuming a legacy chat migrates it under the same id: its rows continue in the agent-host copy.
    if (rec.legacy) acp.drains.set(hostFile(id), { reader: new GrokReader(hostFile(id)), from: rec.state.lines });
    const turn = newTurn(c, sessionId, callbacks);
    await acp.begin(c, turn, hostFile(id), () => { prompt(c, turn, text, streamId); callbacks.onAccepted(); });
  },

  async create({ cwd, text, streamId, onCreated, settings }) {
    const c = connect(cwd);
    try {
      const result = await call(c, 'session/new', { cwd, mcpServers: [] });
      Object.assign(c, { id: result.sessionId, loaded: Promise.resolve(), created: true });
      // `baton agent run --model/--effort`: this Session only, matched to the options session/new returned.
      const offers = (name) => (optionOf(configs.get(c.id) || configs.get(''), name)?.options || []).map((o) => ({ value: o.value, label: o.name }));
      if (settings) settings = Object.fromEntries(Object.entries(settings).map(([name, v]) => [name, matchOption(offers(name), v, `Grok Build ${name}`)]));
      await configure(c, { ...newChoices.get(cwd), ...settings }, !!settings);
      conns.set(c.id, c);
      const callbacks = await onCreated({ nativeSessionId: c.id, sessionId: sid(c.id) });
      const turn = newTurn(c, sid(c.id), callbacks);
      turn.sent = Promise.resolve(prompt(c, turn, text, streamId));
    } catch (error) {
      close(c);
      throw error;
    }
  },

  async interrupt(id) {
    const c = conns.get(id);
    const turn = c?.turn;
    if (!turn) return;
    turn.cancelled = true;
    acp.cancelAsks(turn);
    if (await turn.sent.then(() => false, () => true)) return;
    if (c.turn === turn) c.rpc.notify('session/cancel', { sessionId: id });
  },

  // A terminal (or another ACP client) holding the Session's lease.
  async heldElsewhere(id) {
    await refreshLocks(leaseFiles);
    const holder = leases().get(id);
    return holder && !mine.has(holder.pid) ? { pid: holder.pid, status: recOf(id)?.state?.open ? 'running' : 'idle', canTerminate: true, label: 'A Grok Build terminal' } : null;
  },

  // Baton's /mode, /model and /effort pickers, then Grok's commands and Skills as the last process in this folder received them.
  listCommands({ cwd }) {
    const pickers = [['mode', 'Choose the mode (Agent, Plan, Ask)'], ['model', 'Choose the model'], ...(optionOf(configs.get(''), 'effort') ? [['effort', 'Choose the reasoning effort']] : [])];
    return { commands: [...pickers.map(([name, description]) => ({ name, source: 'builtin', description, behavior: 'picker', optionsRemote: true })),
      ...(acp.commands.get(cwd) || []).filter((x) => !HIDDEN.has(x.name)).map((x) => ({ name: x.name, source: 'runtime', description: x.description || '',
        argumentHint: x.input?.hint || '', behavior: x.input?.hint ? 'compose' : 'send' }))], skills: [] };
  },
  // Options from the Session's last configOptions (one prompt-less resume reads them), else the last seen; Current: its value.
  async listCommandOptions({ nativeSessionId: id, cwd, commandName }) {
    if (id && !configs.has(id) && !conns.has(id) && !recOf(id)?.legacy && !(await this.heldElsewhere(id))) await withSession(id, () => {}).catch(() => {});

    const chosen = id ? {} : newChoices.get(cwd) || {};
    const option = optionOf(configs.get(id) || configs.get(''), commandName);
    const [list, current] = commandName === 'mode' ? [MODES.map(([value, name]) => ({ value, name })), chosen.mode || modes.get(id) || 'default']
      : [option?.options || [], chosen[commandName] || option?.currentValue];
    return list.map((o) => ({ name: o.value, label: o.name, value: o.value, description: o.value === current ? 'Current' : o.description || '' }));
  },
  // `/mode|/model|/effort <value>`: set on the Session now (Grok keeps it), or kept for the folder's next new Session.
  async localCommand({ nativeSessionId: id, cwd, text }) {
    let [, name, value] = text.match(/^\/(mode|model|effort)\s+(\S.*?)\s*$/) || [];
    if (!name) return null;
    // Checked and set on one process: the running one, else one prompt-less resume (it also reads the options).
    const apply = async (s) => {
      const list = await this.listCommandOptions({ nativeSessionId: id, cwd, commandName: name });
      value = matchOption(list, value, `Grok Build ${name}`);
      const offered = list.find((o) => o.value === value);
      if (!offered) throw new Error(`Grok Build offers no ${name} "${value}" here.`);
      if (s) await configure(s, { [name]: value }, true);
      else newChoices.set(cwd, { ...newChoices.get(cwd), [name]: value });
      return `${name[0].toUpperCase()}${name.slice(1)}: **${offered.label}**`;
    };
    const c = conns.get(id);
    if (!id) return apply();
    if (c) return c.loaded.then(() => apply(c));
    if (await this.heldElsewhere(id)) throw new Error('Grok Build has this session open elsewhere; change it there.');
    return withSession(id, apply);
  },

  shutdown: () => Promise.all([...conns.values()].map(close)),
});

// meta.json's title and the listing projection, as Grok's /rename keeps them; refused while a host holds the Session.
async function rename(id, name, project) {
  const rec = recOf(id);
  if (!rec || sessionIndex.view(rec)?.project !== project) throw new Error('Grok Build session not found on this device.');
  if (conns.has(id) || await grokInteraction.heldElsewhere(id)) throw new Error('The Grok Build session is in use; rename it once it has been closed.');
  const meta = path.join(path.dirname(rec.file), 'meta.json'), tmp = `${meta}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ ...JSON.parse(fs.readFileSync(meta, 'utf8')), title: name }), { mode: fs.statSync(meta).mode & 0o777 });
  fs.renameSync(tmp, meta);
  if (!rec.legacy) {
    const db = new (await import('node:sqlite')).DatabaseSync(rec.file);
    try {
      db.exec('PRAGMA busy_timeout = 5000');
      const row = db.prepare("SELECT value FROM ItemTable WHERE key = 'agentHost:listingProjection'").get();
      db.prepare("INSERT INTO ItemTable (key, value) VALUES ('agentHost:listingProjection', ?)").run(JSON.stringify({ ...(row && JSON.parse(Buffer.from(row.value).toString())), title: name }));
    } finally {
      db.close();
    }
  }
  changed(rec.file);
  return name;
}

// Grok's own delete; a legacy copy goes too (else it is listed again).
async function deleteSession(id) {
  if (!/^[\da-f][\da-f-]+$/.test(id)) return false;
  if (fs.existsSync(hostFile(id))) await promisify(execFile)(await grokBin(), ['sessions', 'delete', id], executableOptions(await grokBin(), { timeout: 30_000 }));
  for (const r of sessionIndex.records.values()) if (r.runtime === 'grok' && r.id === id && r.legacy) fs.rmSync(path.dirname(r.file), { recursive: true, force: true });
  return true;
}

export default defineRuntimeAdapter({
  ...grok,
  displayName: 'Grok Build',
  features: { create: true, send: true, interrupt: true, deleteHistory: true, statusPolling: true },
  rename,
  deleteSessionHistory: deleteSession,
  async deleteProjectHistory(hash) {
    const ids = (sessionIndex.catalog().byProject.get(hash) || []).filter((row) => row.rec.runtime === 'grok').map((row) => row.rec.id);
    for (const id of ids) if (conns.has(id) || await grokInteraction.heldElsewhere(id)) throw new Error('a Session is in use');
    for (const id of ids) await deleteSession(id);
    return true;
  },
  interaction: grokInteraction,
  watcher: defineRuntimeWatcher({
    runtime: 'grok',
    // sessions/ and ~/.cursor/chats (recursive), session-leases/; the agent-host dir until they exist.
    start(next) {
      config = next;
      const watch = acp.watcher(watches, () => arm());
      const arm = () => {
        for (const [key, dir] of [['sessions', SESSIONS], ['chats', CHATS]]) {
          if (watches[key] || !fs.existsSync(dir)) continue;
          watches[key] = watch(key, dir, { recursive: true }, (_event, name) => name && changed(path.join(dir, name)));
          grok.catalog.files().filter((f) => f.startsWith(dir + path.sep) && !sessionIndex.records.has(f)).forEach(changed); // written before the watch existed
        }
        watches.leases ||= fs.existsSync(LEASES) && watch('leases', LEASES, (_event, name) => name?.endsWith('.lock') && void reportStatus(recOf(name.slice(0, -5))));
        watches.home ||= watch('home', HOME, arm);
      };
      arm();
    },
  }),
  discover: () => ({ sessions: [] }),
  findSessionFile: (id) => recOf(id)?.file || null,
  withImages: (rows) => { for (const row of rows) row.nativeId ||= promptIds.get(row.uuid); },
  baselineToEnd() {},
  createStatusContext: () => ({ held: leases() }),
  inspectActiveSession(active, { held }) {
    const rec = recOf(active.nativeSessionId);
    if (!rec || conns.get(rec.id)?.turn) return null;
    const row = sessionRow(rec, grok.catalog.status(rec, held));
    return row && row.status !== active.status ? { session: row } : null;
  },
  updateSessionStatus(next, id, filePath, _project, status, detail, context) {
    config = next;
    sessionIndex.touch(filePath);
    const row = recOf(id) && sessionRow(recOf(id), status);
    if (row) context.report(next, [{ ...row, agentDetail: status === 'needs_input' ? detail : '' }]);
  },
});
