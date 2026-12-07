// An ACP agent as a Baton harness (Kiro, Antigravity): one process per Baton turn, ended once the session is Done
// (session/close, then EOF). Text streams from ACP; every row comes from the session's stored rows file.
import fs from 'node:fs';
import { RpcStdio } from './rpc-stdio.mjs';
import { finishProcess, sessionProcess } from './turn-process.mjs';
import { StreamFramer } from './stream-framer.mjs';
import { BRIDGE_VERSION } from './version.mjs';
import { sessionIndex } from './session-index.mjs';
import { storageSessionId } from './session-identity.mjs';
import { _grants as grants, publishMessages } from './ws.mjs';

const CANCELLED = { outcome: { outcome: 'cancelled' } };

// Attached images go to the agent as ACP image blocks.
export function acpPrompt(text) {
  const images = [];
  const rest = text.replace(/!\[[^\]]*\]\(([^)]+\.(png|jpe?g|gif|webp))\)/gi, (match, file, ext) => {
    try { images.push({ type: 'image', mimeType: `image/${ext.toLowerCase().replace('jpg', 'jpeg')}`, data: fs.readFileSync(file).toString('base64') }); return ''; } catch { return match; }
  });
  return [{ type: 'text', text: rest.trim() || text }, ...images];
}

// The permission option of a kind (else of its family: allow/reject).
export const picker = (options) => (kind) => ({ outcome: { outcome: 'selected', optionId: (options.find((o) => o.kind === kind)
  || options.find((o) => o.kind.startsWith(kind.split('_')[0])))?.optionId } });

// o: name, bin(), capabilities (initialize), Reader + parse (rows file), file(c), update(turn, u, p, c) (a session/update
// in a turn), request(c, method, params), rows?(id, rows, end, d) (adjusts drained rows in place), row(turn, row) (before
// a row goes to the turn), result(stop, c) (onResult), report(id) (status after the turn).
export function acpSessions(rt, o) {
  const conns = new Map(); // native id → { key, cwd, id, rpc, ready, loaded, turn, … }
  const drains = new Map(); // rows file → { reader, from, busy, again }
  const commands = new Map(); // cwd → ACP available commands
  let spawned = 0;

  function connect(cwd, args, fields) {
    const c = { key: `${rt}:${++spawned}`, ...fields, cwd };
    c.ready = (async () => {
      const bin = await o.bin();
      const child = await sessionProcess(c.key, bin, typeof args === 'function' ? args(bin) : args, { cwd });
      c.pid = child.pid;
      c.rpc = new RpcStdio(child, { onNotify: (method, params) => notified(c, method, params), onRequest: (method, params) => o.request(c, method, params) });
      child.once('exit', () => {
        if (conns.get(c.id) === c) conns.delete(c.id);
        if (c.turn) endTurn(c, c.turn, 'error', `${o.name} exited`);
      });
      await c.rpc.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false,
        elicitation: { form: {} }, ...o.capabilities }, clientInfo: { name: 'baton-bridge', version: BRIDGE_VERSION } }, { timeoutMs: 60_000 });
    })();
    return c;
  }

  // session/close releases the session at once; the process leaves a few seconds after EOF.
  function close(c) {
    if (conns.get(c.id) === c) conns.delete(c.id);
    return finishProcess(c.key, c.id && c.rpc && (() => c.rpc.request('session/close', { sessionId: c.id }, { timeoutMs: 5000 })));
  }

  function newTurn(c, sessionId, callbacks, fields) {
    const turn = { sessionId, callbacks, block: null, asks: new Map(), ...fields };
    turn.started = new Promise((resolve) => { turn.start = resolve; });
    turn.ended = new Promise((resolve) => { turn.end = resolve; });
    const on = { start: callbacks.onBlockStart, delta: callbacks.onDelta, input: callbacks.onInputDelta, stop: callbacks.onBlockStop };
    turn.framer = new StreamFramer((f) => on[f.t]?.(sessionId, ...(f.t === 'start' ? [f.blockId, f.kind, f.name] : f.chunk === undefined ? [f.blockId] : [f.chunk, f.blockId])));
    return (c.turn = turn);
  }

  const stopBlock = (turn) => {
    if (turn.block) turn.framer.stop(turn.block);
    turn.block = null;
  };

  // The turn's prompt goes out once the session is loaded; a failed load ends the connection.
  function begin(c, turn, file, run) {
    if (file && !drains.has(file)) {
      sessionIndex.touch(file);
      drain(file);
    }
    return (turn.sent = c.loaded.then(run, (error) => {
      c.turn = null;
      close(c);
      throw error;
    }));
  }

  async function endTurn(c, turn, stop, error) {
    if (c.turn !== turn || turn.ending) return;
    turn.ending = true;
    stopBlock(turn);
    turn.framer.finish();
    const file = o.file(c);
    if (file) await drain(file);
    if (error) console.error(`[${rt}] turn failed: ${error}`);
    c.turn = null;
    turn.callbacks.onResult?.(turn.sessionId, o.result(stop, c));
    const closing = close(c);
    turn.end();
    await closing;
    void o.report(c.id);
  }

  function notified(c, method, p) {
    if (method !== 'session/update') return;
    const u = p.update;
    const turn = c.turn;
    if (u.sessionUpdate === 'available_commands_update') commands.set(c.cwd, u.availableCommands);
    if (!turn) return;
    if (u.sessionUpdate === 'tool_call') stopBlock(turn);
    o.update(turn, u, p, c);
    const file = o.file(c);
    if (file) void drain(file);
  }

  // A prompt of the App's; `handler` is { answer(reply), cancelled } or { pick, grant }.
  function ask(c, requestId, request, handler) {
    if (!c.turn) return handler.cancelled || CANCELLED;
    return new Promise((resolve) => {
      c.turn.asks.set(requestId, { resolve, ...handler });
      c.turn.callbacks.onControlRequest({ request_id: requestId, request });
    });
  }

  function cancelAsks(turn) {
    for (const ask of turn.asks.values()) ask.resolve(ask.cancelled || CANCELLED);
    turn.asks.clear();
  }

  function replyControl(id, requestId, reply) {
    const { decision, scope } = reply;
    const turn = conns.get(id)?.turn;
    const ask = turn?.asks.get(requestId);
    if (!ask) return false;
    turn.asks.delete(requestId);
    if (ask.answer) return (ask.resolve(ask.answer(reply)), true);
    const session = decision === 'allow' && scope === 'session' && ask.grant;
    if (session) grants.add(storageSessionId(rt, id), [ask.grant]);
    // 'always': the harness's own lasting grant ("Always allow", offered with alwaysScope).
    ask.resolve(ask.pick(decision !== 'allow' ? 'reject_once' : scope === 'always' ? 'always' : session ? 'allow_always' : 'allow_once'));
    return true;
  }

  // New rows of a session: into the Baton turn that owns it, else to its subscribers.
  // A session Baton just created is drained from its first line, however far the index has read it.
  function drain(file, from = conns.get(o.parse(file)?.id)?.created ? 0 : sessionIndex.records.get(file)?.state?.lines ?? 0) {
    let d = drains.get(file);
    if (!d) {
      drains.set(file, d = { reader: new o.Reader(file), from });
      if (drains.size > 64) drains.delete(drains.keys().next().value);
    }
    if (d.busy) { d.again = true; return d.busy; }
    d.busy = (async () => {
      do {
        d.again = false;
        try { d.reader.update(); } catch { return; }
        const end = d.reader.index.count - (d.reader.index.provisional ? 1 : 0);
        d.from = Math.min(d.from, d.reader.index.kept ?? Infinity); // a rewritten list (Grok compaction): from what it kept
        const { id } = o.parse(file);
        const rows = await d.reader.rows(d.from, end);
        o.rows?.(id, rows, end, d);
        d.from = Math.max(d.from, end);
        const turn = conns.get(id)?.turn;
        for (const row of turn ? rows : []) {
          o.row(turn, row);
          // The App draws a live tool card from a stream block; the stored row then fills it in.
          for (const block of row.content.filter?.((b) => b.type === 'tool_use') || []) {
            stopBlock(turn);
            turn.framer.start(block.id, 'tool_use', block.name);
            turn.framer.input(block.id, JSON.stringify(block.input));
            turn.framer.stop(block.id);
          }
          turn.callbacks.onMessage(turn.sessionId, row, { normalized: true });
        }
        if (!turn) publishMessages(storageSessionId(rt, id), rows);
      } while (d.again);
    })().catch((error) => console.error(`[${rt}] ${error.message}`)).finally(() => { d.busy = null; });
    return d.busy;
  }

  // Node's recursive watcher errors when a dir vanishes mid-scan: drop the watch, arm again.
  const watcher = (watches, arm) => (key, ...args) => fs.watch(...args).on('error', (error) => {
    console.error(`[${rt}] watch ${key}: ${error.message}`);
    watches[key]?.close();
    watches[key] = null;
    setTimeout(arm, 1000).unref();
  });

  return { conns, drains, commands, connect, close, newTurn, stopBlock, begin, endTurn, ask, cancelAsks, drain, watcher,
    interaction: { runtime: rt, owns: (id) => conns.has(id), isBusy: (id) => !!conns.get(id)?.turn, replyControl,
      pidSession: (pid) => [...conns.values()].find((c) => c.pid === pid)?.id } };
}

// A value for /model or /effort (`baton agent run --model haiku`): exact, else the one option whose value or label
// contains it. None or several: the error lists what the runtime offers. No list known: the value as given.
export function matchOption(options, value, what) {
  if (!options?.length || options.some((o) => o.value === value)) return value;
  const v = String(value).toLowerCase();
  const same = options.find((o) => o.value.toLowerCase() === v || (o.label || '').toLowerCase() === v); // "High" is high
  if (same) return same.value;
  const hits = options.filter((o) => `${o.value} ${o.label || ''}`.toLowerCase().includes(v));
  if (hits.length === 1) return hits[0].value;
  throw new Error(`${what} "${value}" is ${hits.length ? 'ambiguous' : 'not offered'}; choose one of: ${options.map((o) => o.value).join(', ')}`);
}
