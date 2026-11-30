// Antigravity interaction, watcher and adapter. A Baton turn runs `agy acp` on the conversation's app data dir and
// ends it once the conversation is Done (session/close, then EOF). Text streams from ACP; every row comes from the
// transcript, so a live turn and its history match.
import fs from 'node:fs';
import path from 'node:path';
import agy, { APPS, HOME, AgyReader, cwdOf, holders, mapTool, parse, presenceFiles, summaries, transcript } from './agy.mjs';
import { refreshLocks } from './dsh-locks.mjs';
import { RpcStdio } from './rpc-stdio.mjs';
import { finishProcess, sessionProcess } from './turn-process.mjs';
import { StreamFramer } from './stream-framer.mjs';
import { findRuntimeBin } from './runtime-bin.mjs';
import { BRIDGE_VERSION } from './version.mjs';
import { defineRuntimeAdapter } from './runtime-adapter.mjs';
import { defineInteractionAdapter } from './interaction-adapter.mjs';
import { defineRuntimeWatcher } from './watcher-adapter.mjs';
import { sessionIndex } from './session-index.mjs';
import { storageSessionId } from './session-identity.mjs';
import { lastKnownStatus, reportSessions } from './sync.mjs';
import { publishMessages } from './ws.mjs';
import { batonSessions, localIdleSec } from './presence.mjs';
import { recentKeys } from './transfer-store.mjs';

const conns = new Map(); // conversation id → { key, app, cwd, id, rpc, ready, loaded, turn }
const drains = new Map(); // transcript → { reader, from, busy, again }
const commands = new Map(); // cwd → ACP available commands
const cancels = recentKeys(); // last row before a Baton cancel agy stored nothing for
const promptIds = recentKeys(); // prompt row → the App's turn id of a prompt Baton sent (the live drain sets it, history pages read it)
let bin = null;
let config = null;
let spawned = 0;
const watches = {};

const sid = (id) => storageSessionId('agy', id);
// Holders plus Baton's own turns (agy acp takes no lock), so a Baton turn's subagents run too.
const held = () => { const h = holders(); for (const c of conns.values()) if (c.turn) h.set(`${c.app}/${c.id}`, { pid: process.pid, since: c.turn.at }); return h; };
// The copy the lists show: the newest transcript of that id.
const recOf = (id) => APPS.map((app) => sessionIndex.records.get(transcript(app, id))).filter((r) => r?.state).sort((a, b) => b.ms - a.ms)[0];
const agyBin = () => (bin && fs.existsSync(bin) ? bin : (bin = findRuntimeBin('agy')?.bin || '')) || Promise.reject(new Error('agy was not found on this device.'));

function connect(app, cwd) {
  const c = { key: `agy:${++spawned}`, app, cwd };
  c.ready = (async () => {
    const child = await sessionProcess(c.key, await agyBin(), ['acp', ...(app === APPS[0] ? [] : ['--app-data-dir', app])], { cwd });
    c.rpc = new RpcStdio(child, { onNotify: (method, params) => notified(c, method, params), onRequest: (method, params) => requested(c, method, params) });
    child.once('exit', () => {
      if (conns.get(c.id) === c) conns.delete(c.id);
      if (c.turn) endTurn(c, c.turn, 'error', 'Antigravity exited');
    });
    await c.rpc.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false,
      elicitation: { form: {} } }, clientInfo: { name: 'baton-bridge', version: BRIDGE_VERSION } }, { timeoutMs: 60_000 });
  })();
  return c;
}

// A dir that is not signed in answers -32000 (each app dir has its own login); GEMINI_API_KEY signs this process in.
async function call(c, method, params, timeoutMs = 60_000) {
  await c.ready;
  try {
    return await c.rpc.request(method, params, { timeoutMs });
  } catch (error) {
    if (error.rpc?.code !== -32000 || !/Authentication required/.test(error.message)) throw error;
    if (!process.env.GEMINI_API_KEY) throw new Error(`Antigravity is not signed in: run \`agy acp${c.app === APPS[0] ? '' : ` --app-data-dir ${c.app}`} --login\` on the computer.`);
    await c.rpc.request('authenticate', { methodId: 'gemini-api-key' }, { timeoutMs: 60_000 });
    return c.rpc.request(method, params, { timeoutMs });
  }
}

function close(c) {
  if (conns.get(c.id) === c) conns.delete(c.id);
  return finishProcess(c.key, c.id && c.rpc && (() => c.rpc.request('session/close', { sessionId: c.id }, { timeoutMs: 5000 })));
}

function newTurn(c, sessionId, callbacks) {
  const turn = { sessionId, callbacks, at: Date.now(), tags: [], prompts: 0, block: null, blocks: 0, asks: new Map() };
  turn.ended = new Promise((resolve) => { turn.end = resolve; });
  const on = { start: callbacks.onBlockStart, delta: callbacks.onDelta, input: callbacks.onInputDelta, stop: callbacks.onBlockStop };
  turn.framer = new StreamFramer((f) => on[f.t]?.(sessionId, ...(f.t === 'start' ? [f.blockId, f.kind, f.name] : f.chunk === undefined ? [f.blockId] : [f.chunk, f.blockId])));
  return (c.turn = turn);
}

const stopBlock = (turn) => {
  if (turn.block) turn.framer.stop(turn.block);
  turn.block = null;
};

// One prompt (attached images as ACP image blocks). A prompt sent during the turn steers it: agy answers the
// earlier one at once and the rest of the turn belongs to the new one, so the turn ends when the last returns.
function prompt(c, turn, text, streamId) {
  turn.prompts++;
  turn.tags.push(streamId);
  const images = [];
  const rest = text.replace(/!\[[^\]]*\]\(([^)]+\.(png|jpe?g|gif|webp))\)/gi, (match, file, ext) => {
    try { images.push({ type: 'image', mimeType: `image/${ext.toLowerCase().replace('jpg', 'jpeg')}`, data: fs.readFileSync(file, 'base64') }); return ''; } catch { return match; }
  });
  call(c, 'session/prompt', { sessionId: c.id, prompt: [{ type: 'text', text: rest.trim() || text }, ...images] }, 0)
    .then((result) => --turn.prompts || endTurn(c, turn, result.stopReason), (error) => endTurn(c, turn, 'error', error.message));
}

async function endTurn(c, turn, stop, error) {
  if (c.turn !== turn || turn.ending) return;
  turn.ending = true;
  stopBlock(turn);
  turn.framer.finish();
  await drain(transcript(c.app, c.id));
  const d = drains.get(transcript(c.app, c.id));
  if (stop === 'cancelled' && d?.last && !d.reader.tail()) cancels.set(d.last, true);
  if (error) console.error(`[agy] turn failed: ${error}`);
  c.turn = null;
  turn.callbacks.onResult(turn.sessionId, { is_error: stop !== 'end_turn', subtype: stop === 'cancelled' ? 'interrupted' : stop === 'end_turn' ? undefined : 'error' });
  const closing = close(c);
  turn.end();
  await closing;
  void reportStatus(recOf(c.id));
}

function notified(c, method, p) {
  if (method !== 'session/update') return;
  const u = p.update;
  const turn = c.turn;
  if (u.sessionUpdate === 'available_commands_update') commands.set(c.cwd, u.availableCommands);
  if (!turn) return;
  if (u.sessionUpdate === 'tool_call') stopBlock(turn);
  else if (u.sessionUpdate === 'agent_message_chunk' && u.content.type === 'text') {
    if (!turn.block) turn.framer.start(turn.block = `t${++turn.blocks}`, 'text');
    turn.framer.delta(turn.block, u.content.text);
  }
  void drain(transcript(c.app, c.id));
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
  const turn = c.turn;
  if (method === 'elicitation/create') {
    if (!turn) return { action: 'cancel' };
    const questions = askRequest(p.requestedSchema);
    return new Promise((resolve) => {
      turn.asks.set(p.toolCallId, { resolve, answer: (reply) => askReply(questions, reply), cancelled: { action: 'cancel' } });
      turn.callbacks.onControlRequest({ request_id: p.toolCallId, request: { tool_name: 'AskUserQuestion', requires_user_interaction: true,
        input: { questions: questions.map(({ id, question, multiSelect, options }) => ({ id, question, multiSelect, options: options.map(({ label }) => ({ label })) })) } } });
    });
  }
  if (method !== 'session/request_permission') throw Object.assign(new Error(`${method} not supported`), { code: -32601 });
  if (!turn) return { outcome: { outcome: 'cancelled' } };
  const pick = (kind) => ({ outcome: { outcome: 'selected', optionId: p.options.find((o) => o.kind === kind)?.optionId } });
  const [name, input] = mapTool(p.toolCall.name, p.toolCall.rawInput);
  return new Promise((resolve) => {
    turn.asks.set(p.toolCall.toolCallId, { resolve, pick });
    turn.callbacks.onControlRequest({ request_id: p.toolCall.toolCallId, request: { tool_name: name, input } });
  });
}

// New rows of a transcript: into the Baton turn that owns the conversation, else to its subscribers.
function drain(file, from = sessionIndex.records.get(file)?.state?.lines ?? 0) {
  let d = drains.get(file);
  if (!d) {
    drains.set(file, d = { reader: new AgyReader(file), from });
    if (drains.size > 64) drains.delete(drains.keys().next().value);
  }
  if (d.busy) { d.again = true; return d.busy; }
  d.busy = (async () => {
    do {
      d.again = false;
      try { d.reader.update(); } catch { return; }
      const end = d.reader.index.count - (d.reader.index.provisional ? 1 : 0);
      const { id } = parse(file);
      const rows = settle(id, await d.reader.rows(d.from, end), end);
      d.from = Math.max(d.from, end);
      d.last = rows.findLast((row) => !row.uuid.includes('#'))?.uuid || d.last;
      const turn = conns.get(id)?.turn;
      for (const row of turn ? rows : []) {
        // The App's bubble of each prompt Baton sent is that prompt's row.
        if (row.type === 'user' && !row.uuid.includes('#') && row.content[0]?.type === 'text' && turn.tags.length) promptIds.set(row.uuid, row.nativeId = `live:user:${turn.tags.shift()}`);
        if (row.type === 'assistant') stopBlock(turn);
        // The App draws a live tool card from a stream block; the stored row then fills it in.
        for (const block of row.content.filter?.((b) => b.type === 'tool_use') || []) {
          turn.framer.start(block.id, 'tool_use', block.name);
          turn.framer.input(block.id, JSON.stringify(block.input));
          turn.framer.stop(block.id);
        }
        turn.callbacks.onMessage(turn.sessionId, row, { normalized: true });
      }
      if (!turn) publishMessages(sid(id), rows);
    } while (d.again);
  })().catch((error) => console.error(`[agy] ${error.message}`)).finally(() => { d.busy = null; });
  return d.busy;
}

// Rows as Baton knows them: a running conversation's interrupted rows after the last of `lines` or for a background
// task are dropped; a Baton cancel gets its row.
function settle(id, rows, lines) {
  const rec = id && recOf(id);
  const tail = `${id}:L${(lines ?? rec?.state.lines) - 1}#cut`;
  const live = conns.get(id)?.turn || (rec && agy.catalog.status(rec, held()) === 'running');
  for (let i = rows.length - 1; i >= 0; i--) {
    if (live && (rows[i].uuid.startsWith(tail) || rows[i].uuid.includes('#cutb'))) rows.splice(i, 1);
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
  void drain(file, before);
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
  runtime: 'agy',
  owns: (id) => conns.has(id),
  isBusy: (id) => !!conns.get(id)?.turn,

  async sendExisting({ sessionId, nativeSessionId: id, streamId, text, callbacks }) {
    const rec = recOf(id);
    const row = rec && summaries(rec.app).get(id);
    if (!row) throw new Error('Antigravity conversation not found on this device.');
    const cwd = cwdOf(row) || path.join(HOME, rec.app, 'brain', id, 'scratch');
    let c = conns.get(id);
    while (c?.turn?.ending) c = await c.turn.ended.then(() => conns.get(id));
    if (c?.turn) {
      await c.turn.sent;
      return prompt(c, c.turn, text, streamId);
    }
    if (!c) {
      conns.set(id, c = connect(rec.app, cwd));
      c.id = id;
      // History comes from the transcript, so the conversation is resumed without a replay.
      c.loaded = call(c, 'session/resume', { sessionId: id, cwd, mcpServers: [] });
    }
    const turn = newTurn(c, sessionId, callbacks);
    if (!drains.has(rec.file)) {
      sessionIndex.touch(rec.file);
      drain(rec.file);
    }
    await (turn.sent = c.loaded.then(() => { prompt(c, turn, text, streamId); callbacks.onAccepted(); }, (error) => {
      c.turn = null;
      close(c);
      throw error;
    }));
  },

  async create({ cwd, text, streamId, onCreated }) {
    const c = connect(APPS[0], cwd);
    try {
      const result = await call(c, 'session/new', { cwd, mcpServers: [] });
      Object.assign(c, { id: result.sessionId, loaded: Promise.resolve() });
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
    for (const ask of turn.asks.values()) ask.resolve(ask.cancelled || { outcome: { outcome: 'cancelled' } });
    turn.asks.clear();
    // Still starting: cancel once the prompt is written (its call writes one microtask after turn.sent).
    if (await turn.sent.then(() => c.ready, () => true)) return;
    if (c.turn === turn) c.rpc.notify('session/cancel', { sessionId: id });
  },

  replyControl(id, requestId, reply) {
    const turn = conns.get(id)?.turn;
    const ask = turn?.asks.get(requestId);
    if (!ask) return false;
    turn.asks.delete(requestId);
    ask.resolve(ask.answer ? ask.answer(reply) : ask.pick(reply.decision === 'allow' ? 'allow_once' : 'reject_once'));
    return true;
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
    return { commands: (commands.get(cwd) || []).map((c) => ({ name: c.name, source: 'runtime', description: c.description, behavior: 'compose' })), skills: [] };
  },

  shutdown: () => Promise.all([...conns.values()].map(close)),
});

export default defineRuntimeAdapter({
  ...agy,
  catalog: { ...agy.catalog, running: held },
  displayName: 'Antigravity',
  features: { create: true, send: true, interrupt: true, statusPolling: true },
  interaction: agyInteraction,
  watcher: defineRuntimeWatcher({
    runtime: 'agy',
    // Each app dir (its summaries database) and its brain/ (recursive); ~/.gemini until an app dir exists.
    start(next) {
      config = next;
      const watch = (key, ...args) => fs.watch(...args).on('error', (error) => {
        console.error(`[agy] watch ${key}: ${error.message}`);
        watches[key]?.close();
        watches[key] = null;
        setTimeout(arm, 1000).unref();
      });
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
