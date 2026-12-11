// `baton agent …`: a light client of the Bridge's agent endpoint (Node built-ins only, writes nothing, so it runs
// inside agents' sandboxes). The launcher starts it directly. Design: docs/agent-calls-plan.md.
import fs from 'node:fs';
import net from 'node:net';
import { execFileSync } from 'node:child_process';
import { agentEndpoint, setEnabled, statusLines } from './agent-skill.mjs';

// The per-command session variables the agents set themselves (verified on every runtime); nothing else.
const ID_VARS = ['CLAUDE_CODE_SESSION_ID', 'CODEX_THREAD_ID', 'OPENCODE_SESSION_ID', 'HERMES_SESSION_ID', 'PI_SESSION_ID',
  'DSH_SESSION_ID', 'KIRO_SESSION_ID', 'GROK_SESSION_ID'];

const USAGE = `Usage:
  baton agent enable | disable | status
  baton agent run --runtime <id> [--worktree <name>] [--model <m>] [--effort <e>] [--timeout <s> | --no-wait] "<task>"
  baton agent run --session <session> [--model <m>] [--effort <e>] [--timeout <s> | --no-wait] "<message>"
  baton agent wait --session <session> [--timeout <s>]
  baton agent stop --session <session>
  baton agent list            # the Sessions you started (from an agent), else this folder's
Are you an AI agent? Use this only when the user explicitly asks for another agent; the baton-agent skill has the rules.`;

function ancestors() {
  const pids = [];
  let pid = process.ppid;
  try {
    for (let i = 0; i < 32 && pid > 1; i++) {
      pids.push(pid);
      pid = process.platform === 'linux'
        ? Number(fs.readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /s, '').split(' ')[1])
        : process.platform === 'darwin' ? Number(execFileSync('ps', ['-o', 'ppid=', '-p', String(pid)], { encoding: 'utf8' }).trim()) : 0;
    }
  } catch {}
  return pids;
}

function parse(argv) {
  const [cmd, ...rest] = argv;
  const opts = {};
  const text = [];
  for (let i = 0; i < rest.length; i++) {
    const m = /^--(runtime|session|worktree|timeout|model|effort)$/.exec(rest[i]);
    if (rest[i] === '--no-wait') opts.noWait = true;
    else if (m && rest[i + 1] !== undefined) opts[m[1]] = rest[++i];
    else text.push(rest[i]);
  }
  if (text.length) opts.text = text.join(' ');
  return { cmd, opts };
}

// One request; the Bridge first sends {started} lines (the Session it works on), then the result line.
function request(body) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(agentEndpoint());
    let buffer = '';
    let session = '';
    let result = null;
    socket.setEncoding('utf8');
    socket.on('connect', () => socket.write(`${JSON.stringify(body)}\n`));
    socket.on('data', (chunk) => {
      buffer += chunk;
      for (let i; (i = buffer.indexOf('\n')) !== -1;) {
        const line = JSON.parse(buffer.slice(0, i));
        buffer = buffer.slice(i + 1);
        if (line.started) session = line.started;
        else result = line;
      }
    });
    socket.on('error', (error) => (result ? resolve(result) : reject(error)));
    socket.on('close', () => (result ? resolve(result) : reject(Object.assign(new Error('closed'), { code: 'BRIDGE_CLOSED', session }))));
  });
}

export async function main(argv) {
  const { cmd, opts } = parse(argv);
  if (!['enable', 'disable', 'status', 'run', 'wait', 'list', 'stop'].includes(cmd)) { console.log(USAGE); return cmd ? 2 : 0; }
  const ids = Object.fromEntries(ID_VARS.filter((name) => process.env[name]).map((name) => [name, process.env[name]]));
  try {
    const result = await request({ cmd, ...opts, cwd: process.cwd(), ids, ancestors: ancestors() });
    if (result.lines) console.log(result.lines.join('\n'));
    else console.log(JSON.stringify(result));
    return result.error ? 1 : 0;
  } catch (error) {
    if (error.code === 'BRIDGE_CLOSED') {
      console.log(JSON.stringify({ error: `The Bridge restarted.${error.session ? ` Run: baton agent wait --session ${error.session}` : ''}`, session: error.session || undefined }));
      return 1;
    }
    const down = error.code === 'ENOENT' || error.code === 'ECONNREFUSED';
    if (!down) { console.log(JSON.stringify({ error: `${error.message} (a sandbox? run this command again with escalated permissions)` })); return 1; }
    if (!['enable', 'disable', 'status'].includes(cmd)) { console.log(JSON.stringify({ error: 'The Baton Bridge is not running on this computer.' })); return 1; }
    // No Bridge: the switch and the files are changed here; the Bridge reads them when it starts.
    try {
      console.log((cmd === 'status' ? statusLines(false) : setEnabled(cmd === 'enable')).join('\n'));
      return 0;
    } catch (failure) { console.error(failure.message); return 1; }
  }
}

const args = process.argv.slice(2);
process.exitCode = await main(args[0] === 'agent' ? args.slice(1) : args);
