// Baton's own app-server per CODEX_HOME while the user runs no Codex daemon: every Session shares it,
// it outlives Bridge restarts and stops once idle (docs/codex.md).
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { BRIDGE_HOME } from './config.mjs';
import { spawnExecutable } from './platform.mjs';
import { procStart } from './turn-process.mjs';

const IDLE_MS = 60_000;
const RETRY_MS = 10 * 60_000;
const servers = new Map(); // resolved home → { users, timer, starting, stopping, failed, checked }

// Codex refuses a socket whose folder other users may write to.
const DIR = path.join(BRIDGE_HOME, 'codex-server');
const base = (home) => path.join(DIR, crypto.createHash('sha256').update(path.resolve(home)).digest('hex').slice(0, 12));
export const privateSocketPath = (home) => `${base(home)}.sock`;
const recordPath = (home) => `${base(home)}.json`;
const binStamp = (bin) => { try { const real = fs.realpathSync(bin); return `${real}:${fs.statSync(real).mtimeMs}`; } catch { return String(bin); } };
// A changed CLI or PATH (a Bridge update moves its private Node) restarts the server once it is idle.
const stampOf = ({ bin, env }) => `${binStamp(bin)}|${(env || process.env).PATH}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const kill = (pid) => { try { process.kill(pid, 'SIGTERM'); } catch {} };

function state(home) {
  const key = path.resolve(home);
  if (!servers.has(key)) servers.set(key, { users: 0, timer: null, starting: null, stopping: null, failed: null, checked: '' });
  return servers.get(key);
}

function readRecord(file) {
  try {
    const record = JSON.parse(fs.readFileSync(file, 'utf8'));
    return record.pid && record.start && procStart(record.pid) === record.start ? record : null;
  } catch { return null; }
}

const records = () => {
  try { return fs.readdirSync(DIR).filter((name) => /^[0-9a-f]{12}\.json$/.test(name)).map((name) => path.join(DIR, name)); } catch { return []; }
};

function parentPid(pid) {
  try {
    if (process.platform === 'linux') { const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); return Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]); }
    return Number(execFileSync('ps', ['-o', 'ppid=', '-p', String(pid)], { encoding: 'utf8' }).trim());
  } catch { return 0; }
}

// The npm `codex` shim (macOS, or Node < 23.11) stays the parent of the native app-server.
export function isPrivateServerPid(pid) {
  const pids = new Set(records().map((file) => readRecord(file)?.pid).filter(Boolean));
  return !!pid && pids.size > 0 && (pids.has(pid) || pids.has(parentPid(pid)));
}

// Codex links the socket to a short path under /tmp; connecting there avoids the sun_path limit.
export function connectable(socketPath) {
  let target;
  try { target = fs.realpathSync(socketPath); } catch { return Promise.resolve(false); }
  return new Promise((resolve) => {
    const socket = net.connect(target).once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

// The caller has already counted itself with acquirePrivateServer; `start: false` only joins a running one.
export async function ensurePrivateServer(home, options = {}) {
  const socketPath = privateSocketPath(home);
  const current = state(home);
  const stamp = stampOf(options);
  await current.stopping;
  if (await connectable(socketPath)) {
    if (current.checked === stamp || options.start === false) return socketPath;
    // An updated Codex CLI takes over once the server is idle, as each stdio process did per turn.
    const record = readRecord(recordPath(home));
    if (!record || record.bin === stamp) { current.checked = stamp; return socketPath; }
    if (!(await stopIfIdle(home, 1))) return socketPath;
  }
  if (options.start === false) return '';
  // Codex creates a missing default home only when CODEX_HOME is unset: stdio does that first run.
  if (!fs.existsSync(home)) throw new Error(`${home} does not exist yet`);
  if (current.failed?.stamp === stamp && Date.now() - current.failed.at < RETRY_MS) throw current.failed.error;
  current.starting ||= start(home, socketPath, options).finally(() => { current.starting = null; });
  return current.starting;
}

async function start(home, socketPath, options) {
  const { bin, env, spawnFn } = options;
  if (!bin) throw new Error('Codex CLI not found');
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  fs.chmodSync(DIR, 0o700);
  const stale = readRecord(recordPath(home)); // alive but no longer reachable through its socket
  if (stale) kill(stale.pid);
  const logPath = `${base(home)}.log`;
  const log = fs.openSync(logPath, 'w');
  // Unloading a thread 1 s after its last subscriber releases its writer lock for the TUI.
  const child = spawnExecutable(bin, ['-c', 'thread_unload_delay_secs=1', 'app-server', '--listen', `unix://${socketPath}`], {
    cwd: home, env: { ...(env || process.env), CODEX_HOME: home }, detached: true, stdio: ['ignore', 'ignore', log],
  }, spawnFn);
  fs.closeSync(log);
  let exited = false;
  child.once('exit', () => { exited = true; }).once('error', () => { exited = true; }).unref();
  for (const deadline = Date.now() + 10_000; Date.now() < deadline && !exited;) {
    await sleep(100);
    if (!(await connectable(socketPath))) continue;
    if (exited) break; // another server answered
    state(home).checked = stampOf(options);
    fs.writeFileSync(recordPath(home), JSON.stringify({ home, pid: child.pid, start: procStart(child.pid), bin: stampOf(options) }));
    console.log(`[codex] started a private app-server for ${home} (pid ${child.pid})`);
    return socketPath;
  }
  if (!exited) kill(child.pid);
  if (await connectable(socketPath)) return socketPath; // another server answered
  let reason = exited ? 'exited' : 'timed out';
  try { reason = fs.readFileSync(logPath, 'utf8').trim().slice(-300) || reason; } catch {}
  const error = new Error(`private app-server did not start: ${reason}`);
  state(home).failed = { at: Date.now(), stamp: stampOf(options), error };
  throw error;
}

// Counts a client from choosing the private socket until its connection ends.
export function acquirePrivateServer(home) {
  const current = state(home);
  current.users++;
  clearTimeout(current.timer);
  current.timer = null;
}

export function releasePrivateServer(home) {
  if (--state(home).users <= 0) scheduleIdleStop(home);
}

function scheduleIdleStop(home) {
  const current = state(home);
  clearTimeout(current.timer);
  current.timer = setTimeout(() => { stopIfIdle(home).catch(() => {}); }, IDLE_MS);
  current.timer.unref?.();
}

// Idle = no Baton client and no loaded thread (a turn keeps its thread loaded after a Bridge restart).
export async function stopIfIdle(home, self = 0) {
  const current = state(home);
  if (current.users > self || current.starting) return false;
  const record = readRecord(recordPath(home));
  if (record) {
    let busy = true;
    try {
      const { CodexAppServerClient } = await import('./codex-app-server.mjs');
      const client = new CodexAppServerClient({ socketPath: privateSocketPath(home), managedOnly: true, requestTimeout: 3000 });
      try { busy = (await client.request('thread/loaded/list'))?.data?.length > 0; } finally { await client.stop(); }
    } catch (error) {
      busy = !/ECONNREFUSED|ENOENT/.test(error.message); // only a server that no longer answers is idle
    }
    if (busy) { scheduleIdleStop(home); return false; }
    if (current.users > self) return false; // a client arrived during the probe
    kill(record.pid);
    console.log(`[codex] stopped the idle private app-server for ${home}`);
    // New clients wait until it is gone instead of joining a server that is exiting.
    current.stopping = (async () => { for (let i = 0; i < 100 && (readRecord(recordPath(home)) || await connectable(privateSocketPath(home))); i++) await sleep(100); })();
    await current.stopping;
    current.stopping = null;
    if (readRecord(recordPath(home))) return false; // still exiting: the next check retries
  }
  fs.rmSync(recordPath(home), { force: true });
  return !!record;
}

const liveHomes = () => records().map(readRecord).filter(Boolean).map((record) => record.home);

// Bridge start: servers an earlier Bridge left (a turn was running) stop once idle.
export function sweepPrivateServers() {
  for (const home of liveHomes()) scheduleIdleStop(home);
}

// Bridge exit: threads its clients just closed unload after 1 s; a running turn keeps its server.
export async function stopIdlePrivateServers() {
  const homes = liveHomes();
  if (!homes.length) return;
  await sleep(1500);
  await Promise.allSettled(homes.map((home) => stopIfIdle(home)));
}

export function stopPrivateServers() {
  for (const file of records()) {
    const record = readRecord(file);
    if (record) kill(record.pid);
    fs.rmSync(file, { force: true });
  }
}
