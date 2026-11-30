// Antigravity interaction, watcher and adapter. A Baton turn runs `agy acp` on the conversation's app data dir
// (acp-session.mjs); every row comes from the transcript, so a live turn and its history match.
import fs from 'node:fs';
import path from 'node:path';
import agy, { APPS, HOME, AgyReader, cwdOf, holders, mapTool, parse, presenceFiles, summaries, transcript } from './agy.mjs';
import { refreshLocks } from './dsh-locks.mjs';
import { acpPrompt, acpSessions, picker } from './acp-session.mjs';
import { findRuntimeBin } from './runtime-bin.mjs';
import { defineRuntimeAdapter } from './runtime-adapter.mjs';
import { defineInteractionAdapter } from './interaction-adapter.mjs';
import { defineRuntimeWatcher } from './watcher-adapter.mjs';
import { sessionIndex } from './session-index.mjs';
import { storageSessionId } from './session-identity.mjs';
import { lastKnownStatus, reportSessions } from './sync.mjs';
import { batonSessions, localIdleSec } from './presence.mjs';
import { recentKeys } from './transfer-store.mjs';

const cancels = recentKeys(); // last row before a Baton cancel agy stored nothing for
const promptIds = recentKeys(); // prompt row → the App's turn id of a prompt Baton sent (the live drain sets it, history pages read it)
let bin = null;
let config = null;
const watches = {};

const sid = (id) => storageSessionId('agy', id);
const KEEP = 'Antigravity conversations are not deleted from Baton; delete them in Antigravity.';
// Holders plus Baton's own turns (agy acp takes no lock), so a Baton turn's subagents run too.
const held = () => { const h = holders(); for (const c of conns.values()) if (c.turn) h.set(`${c.app}/${c.id}`, { pid: process.pid, since: c.turn.at }); return h; };
// The copy the lists show: the newest transcript of that id.
const recOf = (id) => APPS.map((app) => sessionIndex.records.get(transcript(app, id))).filter((r) => r?.state).sort((a, b) => b.ms - a.ms)[0];
const agyBin = () => (bin && fs.existsSync(bin) ? bin : (bin = findRuntimeBin('agy')?.bin || '')) || Promise.reject(new Error('agy was not found on this device.'));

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
const newTurn = (c, sessionId, callbacks) => acp.newTurn(c, sessionId, callbacks, { at: Date.now(), tags: [], prompts: 0, blocks: 0 });
const connect = (app, cwd) => acp.connect(cwd, ['acp', ...(app === APPS[0] ? [] : ['--app-data-dir', app])], { app });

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
    const rec = recOf(id);
    const row = rec && summaries(rec.app).get(id);
    if (!row) throw new Error('Antigravity conversation not found on this device.');
    const cwd = cwdOf(row) || path.join(HOME, rec.app, 'brain', id, 'scratch');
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
      c.loaded = call(c, 'session/resume', { sessionId: id, cwd, mcpServers: [] });
    }
    const turn = newTurn(c, sessionId, callbacks);
    await acp.begin(c, turn, rec.file, () => { prompt(c, turn, text, streamId); callbacks.onAccepted(); });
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
    return { commands: (commands.get(cwd) || []).map((c) => ({ name: c.name, source: 'runtime', description: c.description, behavior: 'compose' })), skills: [] };
  },

  shutdown: () => Promise.all([...conns.values()].map(close)),
});

export default defineRuntimeAdapter({
  ...agy,
  catalog: { ...agy.catalog, running: held },
  displayName: 'Antigravity',
  features: { create: true, send: true, interrupt: true, deleteHistory: true, statusPolling: true },
  // Baton deletes no Antigravity conversation; a project without one deletes as before.
  deleteSessionHistory() { throw new Error(KEEP); },
  deleteProjectHistory(hash) {
    if ([...sessionIndex.records.values()].some((rec) => rec.runtime === 'agy' && sessionIndex.view(rec)?.project === hash)) throw new Error(KEEP);
    return true;
  },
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
