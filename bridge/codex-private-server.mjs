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
const servers = new Map(); // home → { users, timer, starting, failed }

// Codex refuses a socket whose folder other users may write to.
const DIR = path.join(BRIDGE_HOME, 'codex-server');
const base = (home) => path.join(DIR, `${crypto.createHash('sha256').update(path.resolve(home)).digest('hex').slice(0, 12)}`);
export const privateSocketPath = (home) => `${base(home)}.sock`;
const recordPath = (home) => `${base(home)}.json`;
const binStamp = (bin) => { try { const real = fs.realpathSync(bin); return `${real}:${fs.statSync(real).mtimeMs}`; } catch { return String(bin); } };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function state(home) {
  const key = path.resolve(home);
  if (!servers.has(key)) servers.set(key, { users: 0, timer: null, starting: null, failed: null, checked: '', holding: 0 });
  return servers.get(key);
}

function readRecord(file) {
  try {
    const record = JSON.parse(fs.readFileSync(file, 'utf8'));
    return record.pid && procStart(record.pid) === record.start ? record : null;
  } catch { return null; }
}

const records = () => {
  try { return fs.readdirSync(DIR).filter((name) => /^[0-9a-f]{12}\.json$/.test(name)).map((name) => path.join(DIR, name)); } catch { return []; }
};

function parentPid(pid) {
  try {
    if (process.platform === 'linux') return Number(fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ')[1]);
    return Number(execFileSync('ps', ['-o', 'ppid=', '-p', String(pid)], { encoding: 'utf8' }).trim());
  } catch { return 0; }
}

// With a Node older than 23.11 the npm `codex` shim stays the parent of the native app-server.
export function isPrivateServerPid(pid) {
  if (!pid) return false;
  const pids = new Set(records().map((file) => readRecord(file)?.pid).filter(Boolean));
  return pids.has(pid) || pids.has(parentPid(pid));
}

// Codex links the socket to a short path under /tmp; connecting there avoids the sun_path limit.
export function connectable(socketPath) {
  let target;
  try { target = fs.realpathSync(socketPath); } catch { return Promise.resolve(false); }
  return new Promise((resolve) => {
    const socket = net.connect(target);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

export async function ensurePrivateServer(home, options = {}) {
  const socketPath = privateSocketPath(home);
  const current = state(home);
  const stamp = binStamp(options.bin);
  if (await connectable(socketPath)) {
    // An updated Codex CLI takes over once the server is idle, as each stdio process did per turn.
    if (current.checked !== stamp) {
      const record = readRecord(recordPath(home));
      if (!record || record.bin === stamp) current.checked = stamp;
      else if (await stopIfIdle(home, { holding: 1 })) for (let i = 0; i < 30 && await connectable(socketPath); i++) await sleep(100);
    }
    if (await connectable(socketPath)) return socketPath;
  }
  if (current.failed?.bin === options.bin && Date.now() - current.failed.at < RETRY_MS) throw current.failed.error;
  current.starting ||= start(home, socketPath, options).finally(() => { current.starting = null; });
  return current.starting;
}

async function start(home, socketPath, { bin, env, spawnFn }) {
  if (!bin) throw new Error('Codex CLI not found');
  const logPath = `${base(home)}.log`;
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  fs.chmodSync(DIR, 0o700);
  const log = fs.openSync(logPath, 'w');
  let child;
  try {
    // Unloading a thread 1 s after its last subscriber releases its writer lock for the TUI.
    child = spawnExecutable(bin, ['-c', 'thread_unload_delay_secs=1', 'app-server', '--listen', `unix://${socketPath}`], {
      cwd: home,
      env: { ...(env || process.env), CODEX_HOME: home },
      detached: true,
      stdio: ['ignore', 'ignore', log],
    }, spawnFn);
  } finally {
    fs.closeSync(log);
  }
  let exited = false;
  child.once('exit', () => { exited = true; });
  child.once('error', () => { exited = true; });
  child.unref();
  for (const deadline = Date.now() + 10_000; Date.now() < deadline && !exited;) {
    await sleep(100);
    if (await connectable(socketPath)) {
      if (exited) break; // another server answered
      state(home).checked = binStamp(bin);
      fs.writeFileSync(recordPath(home), JSON.stringify({ home, pid: child.pid, start: procStart(child.pid), bin: binStamp(bin) }));
      console.log(`[codex] started a private app-server for ${home} (pid ${child.pid})`);
      return socketPath;
    }
  }
  if (!exited) try { process.kill(child.pid, 'SIGTERM'); } catch {}
  if (await connectable(socketPath)) return socketPath; // another server answered
  let reason = exited ? 'exited' : 'timed out';
  try { reason = fs.readFileSync(logPath, 'utf8').trim().slice(-300) || reason; } catch {}
  const error = new Error(`private app-server did not start: ${reason}`);
  state(home).failed = { at: Date.now(), bin, error };
  throw error;
}

// A client between choosing the socket and connecting to it: the idle stop must wait for it.
export function holdPrivateServer(home, delta) {
  state(home).holding += delta;
}

export function acquirePrivateServer(home) {
  const current = state(home);
  current.users++;
  clearTimeout(current.timer);
  current.timer = null;
}

export function releasePrivateServer(home) {
  if (--state(home).users <= 0) scheduleIdleStop(home);
}

function scheduleIdleStop(home, ms = IDLE_MS) {
  const current = state(home);
  clearTimeout(current.timer);
  current.timer = setTimeout(() => { stopIfIdle(home).catch(() => {}); }, ms);
  current.timer.unref?.();
}

// Idle = no Baton connection and no loaded thread (a turn keeps its thread loaded after a Bridge restart).
export async function stopIfIdle(home, { holding = 0 } = {}) {
  const current = state(home);
  if (current.users > 0 || current.holding > holding || current.starting) return false;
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
    if (current.users > 0 || current.holding > holding) return false; // a client arrived during the probe
    try { process.kill(record.pid, 'SIGTERM'); } catch {}
    console.log(`[codex] stopped the idle private app-server for ${home}`);
  }
  fs.rmSync(recordPath(home), { force: true });
  return !!record;
}

const recordHomes = () => records().map((file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).home; } catch { return null; } }).filter(Boolean);

// Bridge start: servers an earlier Bridge left (a turn was running) stop once idle.
export function sweepPrivateServers() {
  for (const home of recordHomes()) scheduleIdleStop(home);
}

// Bridge exit: threads its clients just closed unload after 1 s; a running turn keeps its server.
export async function stopIdlePrivateServers() {
  const homes = recordHomes();
  if (!homes.length) return;
  await sleep(1500);
  await Promise.allSettled(homes.map((home) => stopIfIdle(home)));
}

export function stopPrivateServers() {
  for (const file of records()) {
    const record = readRecord(file);
    if (record) try { process.kill(record.pid, 'SIGTERM'); } catch {}
    fs.rmSync(file, { force: true });
  }
}
