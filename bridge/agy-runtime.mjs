// Antigravity interaction, watcher and adapter. A Baton turn runs `agy acp` on the conversation's app data dir
// (acp-session.mjs); every row comes from the transcript, so a live turn and its history match.
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import agy, { APPS, HOME, AgyReader, cwdOf, holders, ls, mapTool, parse, presenceFiles, summaries, transcript } from './agy.mjs';
import { refreshLocks } from './dsh-locks.mjs';
import { acpPrompt, acpSessions, picker, matchOption } from './acp-session.mjs';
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
import { BRIDGE_HOME } from './config.mjs';
import { agySkillArgs } from './agent-skill.mjs';
import { SessionGrants } from './session-grants.mjs';
import { projectHashToPath } from './session.mjs';

const cancels = recentKeys(); // last row before a Baton cancel agy stored nothing for
const promptIds = recentKeys(); // prompt row → the App's turn id of a prompt Baton sent (the live drain sets it, history pages read it)
let bin = null;
let config = null;
const watches = {};

const sid = (id) => storageSessionId('agy', id);
// Holders plus Baton's own turns (agy acp takes no lock), so a Baton turn's subagents run too.
const held = () => { const h = holders(); for (const c of conns.values()) if (c.turn) h.set(`${c.app}/${c.id}`, { pid: process.pid, since: c.turn.at }); return h; };
// The copy the lists show: the newest transcript of that id.
const recOf = (id) => APPS.map((app) => sessionIndex.records.get(transcript(app, id))).filter((r) => r?.state).sort((a, b) => b.ms - a.ms)[0];
const cwdFor = (rec) => cwdOf(summaries(rec.app).get(rec.id) || {}) || path.join(HOME, rec.app, 'brain', rec.id, 'scratch');
const agyBin = () => (bin && fs.existsSync(bin) ? bin : (bin = findRuntimeBin('agy')?.bin || '')) || Promise.reject(new Error('agy was not found on this device.'));

// agy signs in silently only with the method its app dir last authenticated (cache/acp-auth-state.json); otherwise it
// answers -32000. Then GEMINI_API_KEY signs this process in, else the CLI login: oauth-personal opens a browser when
// nothing is stored, so only after `agy models` (the CLI dir's login, never a browser) worked.
// configOptions are kept from session/resume|new (the dir's default) and model changes (that model's levels).
const signedOut = (app) => new Error(`Antigravity is not signed in: run \`agy acp${app === APPS[0] ? '' : ` --app-data-dir ${app}`} --login\` on the computer.`);
async function call(c, method, params, timeoutMs = 60_000) {
  await c.ready;
  const result = await c.rpc.request(method, params, { timeoutMs }).catch(async (error) => {
    if (error.rpc?.code !== -32000 || !/Authentication required/.test(error.message)) throw error;
    const methodId = process.env.GEMINI_API_KEY ? 'gemini-api-key' : c.app === APPS[0] && await listModels().then(() => 'oauth-personal', () => '');
    if (!methodId) throw signedOut(c.app);
    await c.rpc.request('authenticate', { methodId }, { timeoutMs: 60_000 });
    return c.rpc.request(method, params, { timeoutMs });
  });
  const model = params.configId !== 'thought_level' && result?.configOptions?.find((o) => o.id === 'model')?.currentValue;
  if (model) for (const key of [`${c.app}:${model}`, !params.configId && c.app].filter(Boolean)) configs.set(key, result.configOptions);
  return result;
}

const acp = acpSessions('agy', {
  name: 'Antigravity', bin: agyBin, Reader: AgyReader, parse,
  file: (c) => transcript(c.app, c.id),
  update(turn, u) {
    if (u.sessionUpdate === 'agent_message_chunk' && u.content.type === 'text') {
      if (!turn.block) turn.framer.start(turn.block = `t${++turn.blocks}`, 'text');
      turn.framer.delta(turn.block, u.content.text);
    }
  },
  request: requested,
  // Rows as Baton knows them (settle); the App's bubble of each prompt Baton sent is that prompt's row.
  rows(id, rows, end, d) {
    settle(id, rows, end);
    d.last = rows.findLast((row) => !row.uuid.includes('#'))?.uuid || d.last;
  },
  row(turn, row) {
    if (row.type === 'user' && !row.uuid.includes('#') && row.content[0]?.type === 'text' && turn.tags.length) promptIds.set(row.uuid, row.nativeId = `live:user:${turn.tags.shift()}`);
    if (row.type === 'assistant') acp.stopBlock(turn);
  },
  result(stop, c) {
    const d = acp.drains.get(transcript(c.app, c.id));
    if (stop === 'cancelled' && d?.last && !d.reader.tail()) cancels.set(d.last, true);
    return { is_error: stop !== 'end_turn', subtype: stop === 'cancelled' ? 'interrupted' : stop === 'end_turn' ? undefined : 'error' };
  },
  report: (id) => reportStatus(recOf(id)),
});
const { conns, drains, commands, close } = acp;

// /model and /effort: a choice per Session (`new:<folder>`: that folder's next new Sessions), set on every process
// before its prompt (agy keeps it only in the process). Options: the configOptions agy returned in that app dir (or
// the CLI dir), per model (thinking levels depend on it).
const choices = new SessionGrants(path.join(BRIDGE_HOME, 'agy-config.json'));
const chosen = (key) => choices.grants[key] || {};
const configs = new Map();
const CONFIG = { model: 'model', effort: 'thought_level' };
const configure = async (c, key) => { for (const configId of Object.values(CONFIG)) if (chosen(key)[configId]) await call(c, 'session/set_config_option', { sessionId: c.id, configId, value: chosen(key)[configId] }).catch((error) => console.error(`[agy] ${configId}: ${error.message}`)); };
let probe = null; // one at a time; a send waits for it
// Nothing cached: one prompt-less process resumes the newest CLI conversation nothing holds whose folder exists (agy
// cannot start in a missing one), sets the chosen model and leaves by EOF (session/close would stop that conversation's
// subagents). None there: `agy models` (lines `<model>-<level>\t<Name> (<Level>)`); it names no default, so /effort
// lists and accepts levels once a model is chosen. With GEMINI_API_KEY it needs `--settings` naming that provider.
async function probeOptions(key) {
  await refreshLocks(presenceFiles);
  const h = held(), rec = [...sessionIndex.records.values()].filter((r) => r.runtime === 'agy' && r.app === APPS[0] && r.state && !h.has(`${r.app}/${r.id}`))
    .sort((a, b) => b.ms - a.ms).find((r) => fs.existsSync(cwdFor(r)));
  if (!rec) return listModels().catch((error) => { throw /sign in/.test(error.message) ? signedOut(APPS[0]) : error; });
  const c = Object.assign(connect(APPS[0], cwdFor(rec)), { id: rec.id });
  await call(c, 'session/resume', { sessionId: rec.id, cwd: cwdFor(rec), mcpServers: [] }).then(() => configure(c, key)).finally(() => close(Object.assign(c, { id: '' })));
}
async function listModels() {
  const bin = await agyBin(), models = new Map(), rank = (o) => ['low', 'medium', 'high', 'xhigh'].indexOf(o.value);
  const out = await new Promise((resolve, reject) => execFile(bin, [...(process.env.GEMINI_API_KEY ? ['--settings', '{"modelProvider":"gemini"}'] : []), 'models'], executableOptions(bin, { timeout: 15_000 }), (e, stdout) => (e ? reject(e) : resolve(stdout))));
  for (const [, value, level, name, label] of out.matchAll(/^(\S+)-([a-z]+)\t(.+) \((.+)\)\r?$/gm)) (models.get(value) || models.set(value, { value, name, levels: [] }).get(value)).levels.push({ value: level, name: label });
  const model = { id: 'model', options: [...models.values()].map(({ value, name }) => ({ value, name })) };
  if (models.size) configs.set(APPS[0], [model]);
  for (const m of models.values()) configs.set(`${APPS[0]}:${m.value}`, [model, { id: 'thought_level', options: m.levels.sort((a, b) => rank(a) - rank(b)) }]);
}
const newTurn = (c, sessionId, callbacks) => acp.newTurn(c, sessionId, callbacks, { at: Date.now(), tags: [], prompts: 0, blocks: 0 });
const connect = (app, cwd) => acp.connect(cwd, (b) => ['acp', ...(app === APPS[0] ? [] : ['--app-data-dir', app]), ...agySkillArgs(b)], { app });

// One prompt (attached images as ACP image blocks). A prompt sent during the turn steers it: agy answers the
// earlier one at once and the rest of the turn belongs to the new one, so the turn ends when the last returns.
function prompt(c, turn, text, streamId) {
  turn.prompts++;
  turn.tags.push(streamId);
  call(c, 'session/prompt', { sessionId: c.id, prompt: acpPrompt(text) }, 0)
    .then((result) => --turn.prompts || acp.endTurn(c, turn, result.stopReason), (error) => acp.endTurn(c, turn, 'error', error.message));
}

// ask_question arrives as a form: per question `qN` (oneOf options, or an array of them) and a free-text `qN_other`.
function askRequest({ properties }) {
  return Object.entries(properties).filter(([key]) => !key.endsWith('_other')).map(([id, p]) => {
    const multi = p.type === 'array';
    return { id, question: p.title, multiSelect: multi, options: (multi ? p.items.anyOf : p.oneOf).map((o) => ({ label: o.title, value: o.const })) };
  });
}

function askReply(questions, { decision, answers }) {
  if (decision !== 'answer' || !answers) return { action: 'cancel' };
  const content = {};
  for (const q of questions) {
    const labels = answers[q.id] || [];
    const values = labels.map((label) => q.options.find((o) => o.label === label)?.value).filter(Boolean);
    if (values.length) content[q.id] = q.multiSelect ? values : values[0];
    else if (labels.length) content[`${q.id}_other`] = labels.join(', ');
  }
  return { action: 'accept', content };
}

async function requested(c, method, p) {
  if (method === 'elicitation/create') {
    const questions = c.turn ? askRequest(p.requestedSchema) : [];
    return acp.ask(c, p.toolCallId, { tool_name: 'AskUserQuestion', requires_user_interaction: true,
      input: { questions: questions.map(({ id, question, multiSelect, options }) => ({ id, question, multiSelect, options: options.map(({ label }) => ({ label })) })) } },
    { answer: (reply) => askReply(questions, reply), cancelled: { action: 'cancel' } });
  }
  if (method !== 'session/request_permission') throw Object.assign(new Error(`${method} not supported`), { code: -32601 });
  if (!c.turn) return { outcome: { outcome: 'cancelled' } };
  const [name, input] = mapTool(p.toolCall.name, p.toolCall.rawInput);
  return acp.ask(c, p.toolCall.toolCallId, { tool_name: name, input }, { pick: picker(p.options) });
}

// Rows as Baton knows them: a running conversation's interrupted rows after the last of `lines` are dropped, and
// those for a background task while a process holds it (a TUI's row is IDLE while its task runs); a Baton cancel
// gets its row.
function settle(id, rows, lines) {
  const rec = id && recOf(id);
  const tail = `${id}:L${(lines ?? rec?.state.lines) - 1}#cut`;
  const h = held();
  const live = conns.get(id)?.turn || (rec && agy.catalog.status(rec, h) === 'running');
  const holds = live || (rec && h.has(`${rec.app}/${id}`));
  for (let i = rows.length - 1; i >= 0; i--) {
    if ((live && rows[i].uuid.startsWith(tail)) || (holds && rows[i].uuid.includes('#cutb'))) rows.splice(i, 1);
    else if (cancels.get(rows[i].uuid)) {
      rows.splice(i + 1, 0, { uuid: `${rows[i].uuid}#cut0`, type: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }],
        timestamp: rows[i].timestamp, orderKey: rows[i].orderKey.replace(/\d+$/, '0001') });
    }
  }
  return rows;
}

function sessionRow(rec, status) {
  const view = sessionIndex.view(rec);
  return view && !view.parent && { id: rec.id, nativeSessionId: rec.id, runtime: 'agy', project: view.project, projectName: sessionIndex.projectPath(view.project),
    lastActive: new Date(rec.ms).toISOString(), size: rec.size, preview: view.preview, status };
}

// Status from the summary row and a live holder; a Baton turn reports its own (running, if its row came only later).
async function reportStatus(rec) {
  if (!rec || !config) return;
  const status = conns.get(rec.id)?.turn ? lastKnownStatus.get(sid(rec.id)) || 'running' : agy.catalog.status(rec, held());
  const old = lastKnownStatus.get(sid(rec.id));
  const row = old !== status && sessionRow(rec, status);
  if (!row) return;
  if (old === 'running' && !batonSessions.has(rec.id)) row.localIdleSec = await localIdleSec();
  reportSessions(config, [row]);
}

function changed(file) {
  if (!parse(file)) return;
  const before = sessionIndex.records.get(file)?.state?.lines ?? 0;
  sessionIndex.touch(file);
  const rec = sessionIndex.records.get(file);
  if (!rec?.state) return; // not warmed yet: warm-up reads it
  void acp.drain(file, before);
  void reportStatus(rec);
}

// A summary commit: views and statuses of the rows it changed since the watcher last looked.
const seen = {};
function summariesChanged(app) {
  const old = seen[app];
  const rows = (seen[app] = summaries(app));
  if (rows === old) return;
  for (const [id, row] of rows) {
    if (JSON.stringify(row) === JSON.stringify(old?.get(id))) continue;
    const rec = sessionIndex.records.get(transcript(app, id));
    if (!rec) continue;
    rec.view = undefined;
    void reportStatus(rec);
  }
  sessionIndex.markDirty();
}

const agyInteraction = defineInteractionAdapter({
  ...acp.interaction,

  async sendExisting({ sessionId, nativeSessionId: id, streamId, text, callbacks }) {
    await probe?.catch(() => {});
    const rec = recOf(id);
    if (!rec || !summaries(rec.app).has(id)) throw new Error('Antigravity conversation not found on this device.');
    const cwd = cwdFor(rec);
    let c = conns.get(id);
    // Read after the wait: the first waiter opens the next connection, the others steer into it.
    while (c?.turn?.ending) c = (await c.turn.ended) ?? conns.get(id);
    if (c?.turn) {
      await c.turn.sent;
      return prompt(c, c.turn, text, streamId);
    }
    if (!c) {
      conns.set(id, c = connect(rec.app, cwd));
      c.id = id;
      // History comes from the transcript, so the conversation is resumed without a replay.
      c.loaded = call(c, 'session/resume', { sessionId: id, cwd, mcpServers: [] }).then(() => configure(c, sid(id)));
    }
    const turn = newTurn(c, sessionId, callbacks);
    await acp.begin(c, turn, rec.file, () => { prompt(c, turn, text, streamId); callbacks.onAccepted(); });
  },

  async create({ cwd, text, streamId, onCreated, settings }) {
    // `baton agent run --model/--effort`: checked like /model then /effort (the levels of that model), kept for this Session only.
    const check = `check:${streamId}`;
    try {
      for (const [commandName, given] of Object.entries(settings || {})) {
        const offered = await this.listCommandOptions({ cwd, commandName, key: settings.model ? check : undefined });
        const value = settings[commandName] = matchOption(offered, given, `Antigravity ${commandName === 'model' ? 'model' : 'thinking level'}`);
        if ((offered.length || commandName === 'effort') && !offered.some((o) => o.value === value)) throw new Error(`Antigravity offers no ${commandName === 'model' ? 'model' : 'thinking level'} "${value}" here.`);
        if (commandName === 'model') choices.grants[check] = { model: value };
      }
    } finally { delete choices.grants[check]; }
    const c = connect(APPS[0], cwd);
    try {
      const result = await call(c, 'session/new', { cwd, mcpServers: [] });
      Object.assign(c, { id: result.sessionId, loaded: Promise.resolve() });
      const own = settings && { ...(settings.model ? { model: settings.model } : chosen(`new:${cwd}`)), ...(settings.effort ? { thought_level: settings.effort } : {}) };
      if (own) { choices.grants[sid(c.id)] = own; choices.save(); }
      await configure(c, own ? sid(c.id) : `new:${cwd}`);
      if (!own && choices.grants[`new:${cwd}`]) { choices.grants[sid(c.id)] = chosen(`new:${cwd}`); choices.save(); }
      conns.set(c.id, c);
      drains.set(transcript(c.app, c.id), { reader: new AgyReader(transcript(c.app, c.id)), from: 0 });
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
    acp.cancelAsks(turn);
    // Still starting: cancel once the prompt is written (its call writes one microtask after turn.sent).
    if (await turn.sent.then(() => c.ready, () => true)) return;
    if (c.turn === turn) c.rpc.notify('session/cancel', { sessionId: id });
  },

  // A terminal holding the conversation may be stopped; the desktop app or IDE is left open (Send anyway).
  async heldElsewhere(id) {
    const rec = recOf(id);
    await refreshLocks(presenceFiles);
    const held = holders(), holder = rec && held.get(`${rec.app}/${id}`);
    if (!holder) return null;
    return rec.app === APPS[0] ? { pid: holder.pid, status: agy.catalog.status(rec, held) === 'running' ? 'running' : 'idle', canTerminate: true, label: 'An Antigravity terminal' }
      : { pid: 0, status: 'idle', canTerminate: false, sendAnyway: true, label: 'The Antigravity app' };
  },

  // agy's commands and Skills, as the last turn in this folder received them (they name no arguments).
  listCommands({ cwd }) {
    return { commands: [...[['model', 'Choose the model'], ['effort', 'Choose the thinking level']].map(([name, description]) => ({ name, source: 'builtin', description, behavior: 'picker', optionsRemote: true })),
      ...(commands.get(cwd) || []).map((c) => ({ name: c.name, source: 'runtime', description: c.description, behavior: 'compose' }))], skills: [] };
  },
  // /model and /effort options for the chosen model; Current: the choice, else agy's default.
  async listCommandOptions({ nativeSessionId: id, cwd, commandName, key: asKey }) {
    const app = id ? recOf(id)?.app : APPS[0], key = asKey || (id ? sid(id) : `new:${cwd}`), model = chosen(key).model;
    const cached = (m) => [app, APPS[0]].map((a) => configs.get(m ? `${a}:${m}` : a)).find(Boolean);
    while (app && !cached(model) && probe && probe.model !== model) await probe.catch(() => {}); // another Session's probe sets only its model
    if (app && !cached(model)) await (probe ||= Object.assign(probeOptions(key).finally(() => { probe = null; }), { model }));
    const option = (cached(model) || cached())?.find((o) => o.id === CONFIG[commandName]), current = chosen(key)[CONFIG[commandName]] || option?.currentValue;
    return (option?.options || []).map((o) => ({ name: o.value, label: o.name, value: o.value, description: o.value === current ? 'Current' : o.description || '' }));
  },

  // `/model <value>` and `/effort <value>` are kept for the Session (or the folder's next new Sessions) and set from its
  // next process on; a model choice drops the thinking level (each model offers its own); a value agy does not offer is refused.
  async localCommand({ nativeSessionId: id, cwd, text }) {
    let [, commandName, value] = text.match(/^\/(model|effort)\s+(\S.*?)\s*$/) || [];
    if (!commandName) return null;
    const key = id ? sid(id) : `new:${cwd}`, offered = await this.listCommandOptions({ nativeSessionId: id, cwd, commandName });
    value = matchOption(offered, value, `Antigravity ${commandName === 'model' ? 'model' : 'thinking level'}`);
    if ((offered.length || commandName === 'effort') && !offered.some((o) => o.value === value)) throw new Error(`Antigravity offers no ${commandName === 'model' ? 'model' : 'thinking level'} "${value}" here.`);
    choices.grants[key] = commandName === 'model' ? { model: value } : { ...chosen(key), thought_level: value }; choices.save();
    return `${commandName === 'model' ? 'Model' : 'Thinking level'}: **${value}**${conns.get(id)?.turn ? ' (from the next turn)' : ''}`;
  },

  shutdown: () => Promise.all([...conns.values()].map(close)),
});

// ---------- rename and delete, as Antigravity itself does them ----------
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
// The dirs holding a copy of the conversation: Baton renames and deletes every copy.
const copies = (id) => (UUID.test(id) ? APPS.filter((app) => fs.existsSync(path.join(HOME, app, 'brain', id))) : []);
function replaceFile(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, data, { mode: fs.existsSync(file) ? fs.statSync(file).mode & 0o777 : 0o644 });
  fs.renameSync(tmp, file);
}

// One short transaction on the dir's summaries database (older dirs lack some tables).
async function writeDb(app, statements) {
  const file = path.join(HOME, app, 'conversation_summaries.db');
  if (!fs.existsSync(file)) return;
  const db = new (await import('node:sqlite')).DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE');
    for (const [sql, ...args] of statements) try { db.prepare(sql).run(...args); } catch (error) { if (!/no such table/.test(error.message)) throw error; }
    db.exec('COMMIT');
  } finally {
    db.close(); // rolls back an unfinished transaction
  }
}

// Refused while a presence lock (the desktop app, the IDE, a TUI) or a Baton turn holds the conversation.
async function refuseHeld(app, ids) {
  await refreshLocks(presenceFiles);
  const h = held(), holder = [...ids].map((x) => h.get(`${app}/${x}`)).find(Boolean);
  if (holder) throw new Error(holder.pid === process.pid ? 'A Baton turn is running in this Antigravity conversation; try again when it has ended.' : 'Antigravity has this conversation open; close it there first.');
}

// Antigravity's title is annotations/<id>.pbtxt (Go text proto); the summary row and its search entry follow it.
const TITLE = /(?<!\w)title:"(?:[^"\\]|\\.)*"/;
export const retitle = (pbtxt, name, t = `title:${JSON.stringify(name.toWellFormed())}`) => (TITLE.test(pbtxt) ? pbtxt.replace(TITLE, () => t) : [t, pbtxt.trim()].filter(Boolean).join('  '));
async function rename(id, name, project) {
  const rec = recOf(id);
  if (!rec || sessionIndex.view(rec)?.project !== project) throw new Error('Antigravity conversation not found on this device.');
  for (const app of copies(id)) await refuseHeld(app, [id]);
  for (const app of copies(id)) {
    const file = path.join(HOME, app, 'annotations', `${id}.pbtxt`);
    replaceFile(file, retitle(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '', name));
    await writeDb(app, [['UPDATE conversation_summaries SET title = ?, preview = ? WHERE conversation_id = ?', name, name, id],
      ['UPDATE conversations_fts SET title = ? WHERE conversation_id = ? AND chunk_index = -1', name, id]]);
  }
  return name;
}

// Both summary caches (agyhub: the desktop app's, jetbox: the CLI's) give back a row the database lacks. Each entry
// is a length-delimited message whose field 1 is a conversation id (36 bytes).
function stripCache(file, ids) {
  const b = fs.existsSync(file) ? fs.readFileSync(file) : Buffer.alloc(0), kept = [];
  let p = 0;
  const varint = () => { let n = 0; for (let s = 0; ; s += 7) { const c = b[p++]; if (c === undefined) throw new Error(`Unexpected Antigravity cache format: ${file}`); n += (c & 0x7f) * 2 ** s; if (c < 0x80) return n; } };
  for (let start = 0, end; p < b.length; p = start = end) {
    if ((varint() & 7) !== 2 || (end = varint() + p) > b.length) throw new Error(`Unexpected Antigravity cache format: ${file}`);
    if (!(b[p] === 10 && ids.has(b.toString('utf8', p + 2, p + 2 + b[p + 1])))) kept.push(b.subarray(start, end));
  }
  const out = Buffer.concat(kept);
  return () => out.length < b.length && replaceFile(file, out);
}

// The conversation and its subagents in every dir holding a copy: files, summary rows, search entries, parents and
// both caches. Refused while held, and in the desktop app's or the IDE's dir while it runs (it writes back what it knows).
// Every refusal, and a cache that cannot be read, comes before the first change.
async function deleteConversations(roots) {
  const work = new Map();
  for (const id of roots) for (const app of copies(id)) {
    const ids = new Set([id]);
    for (const x of ids) {
      ls(path.join(HOME, app, 'brain', x, '.system_generated', 'subagents')).map((n) => n.slice(0, -5)).filter((c) => UUID.test(c)).forEach((c) => ids.add(c));
      for (const [c, row] of summaries(app)) if (row.parent === x) ids.add(c);
    }
    await refuseHeld(app, ids);
    const arg = new RegExp(`language_server.*--app_data_dir[ =]${app}(\\s|$)`);
    if (app !== APPS[0] && (process.platform === 'win32' || (() => { try { return arg.test(execFileSync('ps', ['-axo', 'command='], { encoding: 'utf8', timeout: 5000 })); } catch { return true; } })())) {
      throw new Error('Close Antigravity first, or delete the conversation in Antigravity.');
    }
    work.set(app, (work.get(app) || new Set()).union(ids));
  }
  const plan = [...work].map(([app, ids]) => [app, [...ids], ['agyhub_summaries_proto.pb', 'jetbox_summaries_proto.pb'].map((c) => stripCache(path.join(HOME, app, c), ids))]);
  for (const [app, ids, caches] of plan) {
    const dir = path.join(HOME, app), q = ids.map(() => '?').join();
    caches.forEach((write) => write());
    await writeDb(app, [[`DELETE FROM conversation_summaries WHERE conversation_id IN (${q})`, ...ids], [`DELETE FROM conversations_fts WHERE conversation_id IN (${q})`, ...ids],
      [`DELETE FROM conversation_parents WHERE conversation_id IN (${q}) OR parent_id IN (${q})`, ...ids, ...ids]]);
    ids.forEach((x) => choices.forget(sid(x)));
    for (const x of ids) for (const f of ['annotations/*.pbtxt', 'chapter_titles/*.pb', 'conversations/*.db', 'conversations/*.db-wal', 'conversations/*.db-shm', 'brain/*', 'voice_chats/*.json', 'presence/*.lock']) {
      fs.rmSync(path.join(dir, f.replace('*', x)), { recursive: true, force: true });
    }
  }
  return true;
}

export default defineRuntimeAdapter({
  ...agy,
  catalog: { ...agy.catalog, running: held },
  displayName: 'Antigravity',
  features: { create: true, send: true, interrupt: true, deleteHistory: true, statusPolling: true },
  rename,
  deleteSessionHistory: (id) => deleteConversations([id]),
  deleteProjectHistory: (hash) => deleteConversations(new Set([...sessionIndex.records.values()].filter((rec) => rec.runtime === 'agy' && sessionIndex.view(rec)?.project === hash).map((rec) => rec.id)))
    .then((ok) => (choices.forget(`new:${projectHashToPath(hash)}`), ok)),
  interaction: agyInteraction,
  watcher: defineRuntimeWatcher({
    runtime: 'agy',
    // Each app dir (its summaries database) and its brain/ (recursive); ~/.gemini until an app dir exists.
    start(next) {
      config = next;
      const watch = acp.watcher(watches, () => arm());
      const arm = () => {
        for (const app of APPS) {
          const dir = path.join(HOME, app);
          if (!watches[app] && fs.existsSync(dir)) {
            seen[app] = summaries(app);
            watches[app] = watch(app, dir, (_event, name) => (name?.startsWith('conversation_summaries.db') ? summariesChanged(app) : name === 'brain' && arm()));
          }
          if (!watches[`${app}/brain`] && fs.existsSync(path.join(dir, 'brain'))) {
            watches[`${app}/brain`] = watch(`${app}/brain`, path.join(dir, 'brain'), { recursive: true }, (_event, name) => name && changed(path.join(dir, 'brain', name)));
            agy.catalog.files().filter((file) => file.startsWith(dir + path.sep)).forEach(changed); // written before the watch existed
          }
        }
        watches.home ||= watch('home', HOME, arm);
      };
      arm();
    },
  }),
  discover: () => ({ sessions: [] }),
  findSessionFile: (id) => recOf(id)?.file || null,
  withImages: (rows) => { for (const row of rows) row.nativeId ||= promptIds.get(row.uuid); return settle(rows[0]?.uuid.split(':')[0], rows); },
  baselineToEnd() {},
  createStatusContext: () => ({ held: held() }),
  inspectActiveSession(active, { held }) {
    const rec = recOf(active.nativeSessionId);
    if (!rec || conns.get(rec.id)?.turn) return null;
    const row = sessionRow(rec, agy.catalog.status(rec, held));
    return row && row.status !== active.status ? { session: row } : null;
  },
  updateSessionStatus(next, id, filePath, _project, status, detail, context) {
    config = next;
    sessionIndex.touch(filePath);
    const row = recOf(id) && sessionRow(recOf(id), status);
    if (row) context.report(next, [{ ...row, agentDetail: status === 'needs_input' ? detail : '' }]);
  },
});
