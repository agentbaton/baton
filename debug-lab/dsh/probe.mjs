// Lab probe: drives Baton's own dsh code (findDsh, DshInteraction) and a raw ACP client that
// spawns dsh exactly like dsh-interaction.mjs does (node + bin, --profile acp --patch, 4 stdio).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const B = (f) => path.join(REPO, 'bridge', f);
const [mode, ...rest] = process.argv.slice(2);
const log = (...a) => console.log(`[probe:${mode}]`, ...a);

if (mode === 'find') {
  const { findDsh } = await import(B('dsh-interaction.mjs'));
  log('findDsh() =', JSON.stringify(findDsh()));
  process.exit(0);
}

if (mode === 'adapter') {
  // The real adapter's create() (prewarm/send path): discovery error, or the prompt's outcome.
  const { dshInteraction } = await import(B('dsh-interaction.mjs'));
  const cwd = rest[0] || os.homedir();
  const done = new Promise((resolve) => {
    const callbacks = {
      onAccepted: (t) => log('accepted', t),
      onDelta: (sid, chunk) => process.stdout.write(chunk),
      onMessage: (sid, row) => log('row', JSON.stringify(row).slice(0, 400)),
      onResult: (sid, r) => { log('result', JSON.stringify(r)); resolve(); },
    };
    dshInteraction.create({ cwd, text: 'Reply with exactly: OK', streamId: 'lab-turn-1', onCreated: async (ids) => { log('created', JSON.stringify(ids)); return callbacks; } })
      .catch((e) => { log('create threw:', e.message); resolve(); });
  });
  await Promise.race([done, new Promise((r) => setTimeout(() => { log('timeout 120s'); r(); }, 120_000))]);
  process.exit(0);
}

if (mode === 'defaultModel') {
  // Same regex and profile order as dsh-interaction.mjs defaultModel(), plus what desktop would give.
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  const re = /- id: agent-default-model\s+config:\s+provider:\s*(\S+)\s+model:\s*(\S+)/;
  for (const profile of ['web', 'acp', 'desktop']) {
    let text = null;
    try { text = fs.readFileSync(path.join(home, 'profiles', profile, 'cordis.patch.yml'), 'utf8'); } catch {}
    const m = text && re.exec(text);
    log(profile, text == null ? 'no file' : m ? `match ${m[1]}/${m[2]}` : 'file present, regex NO match');
  }
  process.exit(0);
}

// Raw ACP: acp-new <outfile-for-sid> | acp-resume <sid>
const overlayFile = path.join(os.homedir(), '.baton-bridge-lab', 'dsh-baton.patch.yml');
fs.mkdirSync(path.dirname(overlayFile), { recursive: true });
fs.writeFileSync(overlayFile, `- id: approval\n  config:\n    policy: ask\n- insert:\n    - id: tool-ask-user\n      name: '@deepseek-ai/dsh-tool-ask-user'\n    - id: baton-ask\n      name: ${JSON.stringify(B('dsh-ask.mjs'))}\n`);
const { findDsh } = await import(B('dsh-interaction.mjs'));
// DSH_LAUNCHER: spawn the Desktop launcher itself (no node, no shim), the way the dsh command runs.
const dsh = process.env.DSH_LAUNCHER ? { node: process.env.DSH_LAUNCHER, bin: null } : findDsh();
if (!dsh) { log('findDsh() = null, cannot spawn'); process.exit(0); }
log('spawn', dsh.node, dsh.bin || '(launcher direct)');
const child = spawn(dsh.node, [...(dsh.bin ? [dsh.bin] : []), '--profile', 'acp', '--patch', overlayFile], { cwd: os.homedir(), stdio: ['pipe', 'pipe', 'pipe', 'pipe'] });
let qbuf = '';
child.stdio[3].setEncoding('utf8');
child.stdio[3].on('data', (t) => { // baton-ask over fd 3: answer with each question's first option
  qbuf += t;
  for (let i; (i = qbuf.indexOf('\n')) >= 0;) {
    const m = JSON.parse(qbuf.slice(0, i)); qbuf = qbuf.slice(i + 1);
    log('fd3 question', JSON.stringify(m).slice(0, 400));
    if (m.questions) child.stdio[3].write(JSON.stringify({ id: m.id, answers: m.questions.map((q) => ({ id: q.id, selected: [q.options?.[0]?.label].filter(Boolean) })) }) + '\n');
  }
});
child.stderr.on('data', (d) => process.stdout.write(`[dsh stderr] ${d}`));
child.on('exit', (code, sig) => log('dsh exit', code, sig));
let buf = '', id = 0;
const pending = new Map();
child.stdout.on('data', (d) => {
  buf += d;
  for (let i; (i = buf.indexOf('\n')) >= 0;) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    let msg; try { msg = JSON.parse(line); } catch { log('non-json', line.slice(0, 300)); continue; }
    if (msg.id != null && pending.has(msg.id) && !msg.method) { pending.get(msg.id)(msg); pending.delete(msg.id); continue; }
    if (msg.method && msg.id != null) { // agent → client request (approval etc.): cancel
      log('agent request', msg.method);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { outcome: { outcome: 'cancelled' } } }) + '\n');
      continue;
    }
    const u = msg.params?.update;
    log('notify', msg.method, u?.sessionUpdate || '', JSON.stringify(u?.content ?? u ?? msg.params).slice(0, 300));
  }
});
const req = (method, params, ms = 90_000) => new Promise((resolve) => {
  const n = ++id;
  pending.set(n, resolve);
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n');
  setTimeout(() => pending.has(n) && (pending.delete(n), resolve({ error: { message: `timeout ${ms}ms` } })), ms);
});
const show = (label, r) => log(label, JSON.stringify(r.error ? { error: r.error } : r.result).slice(0, 1500));
const modelOf = (r) => JSON.stringify(r.result?.configOptions?.find((o) => o.id === 'model')?.currentValue);

const init = await req('initialize', { protocolVersion: 1, clientCapabilities: {} });
show('initialize', init);
let sid;
if (mode === 'acp-new') {
  const r = await req('session/new', { cwd: os.homedir(), mcpServers: [] });
  show('session/new', r);
  sid = r.result?.sessionId;
  log('session/new model currentValue =', modelOf(r));
  if (rest[1]) { // optional: set the model Baton's defaultModel() would set
    show('set_config_option', await req('session/set_config_option', { sessionId: sid, configId: 'model', value: rest[1] }));
  }
  if (sid && rest[0]) fs.writeFileSync(rest[0], sid);
} else if (mode === 'acp-resume') {
  sid = rest[0];
  const r = await req('session/resume', { sessionId: sid, cwd: os.homedir(), mcpServers: [] });
  show('session/resume', r);
  log('session/resume model currentValue =', modelOf(r));
}
const text = process.env.ASK ? 'Call the ask_user_question tool exactly once: ask me to choose between options "Red" and "Blue". Then reply with only the option I chose.' : 'Reply with exactly: OK';
if (sid) show('session/prompt', await req('session/prompt', { sessionId: sid, prompt: [{ type: 'text', text }] }, 180_000));
child.stdin.end();
setTimeout(() => { child.kill('SIGTERM'); process.exit(0); }, 3000);
