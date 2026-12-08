// The `baton-agent` skill and the agent-calls switch (`baton agent enable|disable|status`). Node built-ins only:
// the light CLI uses it when no Bridge runs. Design: docs/agent-calls-plan.md §3.5.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { BRIDGE_HOME, CONFIG_PATH } from './config.mjs';

const MARK = '<!-- baton-bridge agent skill -->';
// The Bridge's local endpoint for `baton agent` (a named pipe on Windows, like claude-hook.mjs).
export const agentEndpoint = () => (process.platform === 'win32'
  ? `\\\\.\\pipe\\baton-agent-${Buffer.from(BRIDGE_HOME).toString('hex').slice(-24)}`
  : path.join(BRIDGE_HOME, 'agent.sock'));
export const SKILL_ROOT = path.join(BRIDGE_HOME, 'agent-skill');
const launcher = () => path.join(BRIDGE_HOME, process.platform === 'win32' ? 'baton.cmd' : 'baton');

// Quoted (JSON is valid YAML): a bare `: ` in a frontmatter value makes strict parsers (DSH) drop the skill.
// The rule comes first; Hermes keeps 60 characters of it.
const DESCRIPTION = 'Only when the user explicitly asks for another coding agent - Codex, Claude Code, Grok, OpenCode, Kiro, Pi, '
  + 'DeepSeek (dsh), Hermes or Antigravity (agy) - hand it a task through Baton and get its reply. Your own subagent tool cannot reach them.';

export function skillText(cli = launcher()) {
  return `---
name: baton-agent
description: ${JSON.stringify(DESCRIPTION)}
---
${MARK}
# Hand a task to another agent (Baton)

Use this only when the user asks for another agent. Never on your own initiative. The agents named above are
separate programs on this computer: your own subagent or task tool cannot reach them, and you must not run
their CLIs (such as \`codex\` or \`claude -p\`) yourself. Always use this command.

\`\`\`
"${cli}" agent run --runtime <id> "<self-contained task: goal, files, constraints, what to report>"
"${cli}" agent run --session <session> "<follow-up for the same agent>"
"${cli}" agent wait --session <session>
"${cli}" agent stop --session <session>
"${cli}" agent list
\`\`\`

Run each of these as its own command, written out as above (no shell variables, nothing chained before or after it),
so the user sees each hand-off in Baton.

- Runtime ids: claude, codex, opencode, hermes, pi, dsh, kiro, agy, grok.
- \`list\` shows the Sessions you started (session, runtime, status, title): use it when you lost a session id.
- Add \`--worktree <name>\` only when the user asks for a separate worktree.
- Output is one JSON line \`{"session","runtime","status","reply"}\`. \`completed\`: use the reply.
  \`running\` or \`needs_input\` (the user may be answering an approval on their phone) or \`busy\`: run \`wait\`
  (after \`--no-wait\`, end your turn instead).
- A call waits up to \`--timeout\` seconds (default 100). To wait longer pass e.g. \`--timeout 590\` and give
  your shell command a timeout of at least that long.
- Long tasks, or several agents at once: add \`--no-wait\` to each \`run\`, then end your turn. Each one's reply
  comes to you as a message starting with \`[Baton]\` when it ends. \`stop\` ends a run you no longer need.
- \`--model <m>\` / \`--effort <e>\` pick the other agent's model (claude, codex, grok, agy) only when the user asks;
  a short name the user said (e.g. haiku) is fine: an unknown one is refused with the values on offer.
- If a sandbox blocks the command (EPERM, EACCES, connection refused), run it again with escalated permissions.
- The other agent's Session is visible to the user in Baton. Check its findings before acting on them.
`;
}

const home = os.homedir();
const codexHomes = () => [...new Set([process.env.CODEX_HOME, path.join(home, '.codex')].filter(Boolean).map((p) => path.resolve(p)))];
// B class: runtimes without a per-process skill directory get a copy in their own user skill dir, if installed.
export function userSkillDirs() {
  return [
    ...codexHomes().map((dir) => ({ runtime: 'codex', base: dir })),
    { runtime: 'opencode', base: path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode') },
    { runtime: 'hermes', base: process.env.HERMES_HOME || path.join(home, '.hermes') },
    { runtime: 'grok', base: process.env.GROK_HOME || path.join(home, '.grok') },
  ].map((entry) => ({ ...entry, dir: path.join(entry.base, 'skills', 'baton-agent') }));
}

// A class: the Baton-owned directory each runtime is given per process.
export const skillDirs = {
  claude: path.join(SKILL_ROOT, 'claude'), // plugin root: .claude-plugin/plugin.json + skills/
  pi: path.join(SKILL_ROOT, 'shared', 'baton-agent'),
  dsh: path.join(SKILL_ROOT, 'shared'),
  kiro: path.join(SKILL_ROOT, 'kiro'), // workspace root: .kiro/skills/
  agy: path.join(SKILL_ROOT, 'agy'), // workspace root: .agents/skills/
};
const ownFiles = () => [
  [path.join(skillDirs.claude, 'skills', 'baton-agent', 'SKILL.md')],
  [path.join(skillDirs.claude, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'baton', description: 'Baton agent calls' })],
  [path.join(skillDirs.pi, 'SKILL.md')],
  [path.join(skillDirs.kiro, '.kiro', 'skills', 'baton-agent', 'SKILL.md')],
  [path.join(skillDirs.agy, '.agents', 'skills', 'baton-agent', 'SKILL.md')],
];

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return;
  fs.writeFileSync(`${file}.tmp`, text);
  fs.renameSync(`${file}.tmp`, file);
}
const ours = (dir) => { try { return fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8').includes(MARK); } catch { return false; } };

export function readConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')); } catch { return null; }
}
export const enabled = () => readConfig()?.agentCalls === true;

// Writes (or removes) every copy and the switch. Returns the status lines.
export function setEnabled(on) {
  const config = readConfig();
  if (!config) throw new Error('No Bridge config; run the install command first.');
  if (on) {
    const text = skillText();
    for (const [file, content] of ownFiles()) write(file, content ?? text);
    // Only into a runtime that is installed, and never over a skill of the same name the user wrote.
    for (const entry of userSkillDirs()) {
      if (fs.existsSync(entry.base) && (!fs.existsSync(entry.dir) || ours(entry.dir))) write(path.join(entry.dir, 'SKILL.md'), text);
    }
  } else {
    removeSkills();
  }
  if ((config.agentCalls === true) !== on) {
    config.agentCalls = on;
    fs.writeFileSync(`${CONFIG_PATH}.tmp`, JSON.stringify(config, null, 2), { mode: 0o600 });
    fs.renameSync(`${CONFIG_PATH}.tmp`, CONFIG_PATH);
  }
  return statusLines();
}

// `disable` and device removal: the Baton-owned dirs (agy keeps an added dir per conversation) and our copies.
export function removeSkills() {
  fs.rmSync(SKILL_ROOT, { recursive: true, force: true });
  for (const entry of userSkillDirs()) if (ours(entry.dir)) fs.rmSync(entry.dir, { recursive: true, force: true });
}

export function statusLines(bridgeRunning) {
  const on = enabled();
  const lines = [`Agent calls: ${on ? 'on' : 'off'}`];
  if (bridgeRunning !== undefined) lines.push(`Bridge: ${bridgeRunning ? 'running' : 'not running (applies when it starts)'}`);
  if (!on) return lines;
  lines.push(`Claude, Pi, DSH, Kiro, Antigravity: load ${SKILL_ROOT} per process`);
  for (const entry of userSkillDirs()) {
    const state = !fs.existsSync(entry.base) ? 'not installed' : ours(entry.dir) ? 'written' : fs.existsSync(entry.dir) ? 'skipped (a skill of that name exists)' : 'missing';
    lines.push(`${entry.runtime.padEnd(9)} ${entry.dir}  ${state}`);
  }
  return lines;
}

// ---------- skill delivery to A-class runtimes (docs §3.5), only to versions that support it ----------
// Off the event loop: until a binary's --help has answered, its spawns go without the flag (probeFlags runs at
// `enable` and Bridge start, so that is at most the first one).
const flagSupport = new Map(); // `${bin}\0${flag}` → boolean | Promise
export function probeFlag(bin, args, flag) {
  const key = `${bin}\0${flag}`;
  if (!flagSupport.has(key)) {
    flagSupport.set(key, new Promise((resolve) => execFile(bin, args, { encoding: 'utf8', timeout: 10_000 }, (error, stdout) => {
      const ok = String(stdout || error?.stdout || '').includes(flag);
      flagSupport.set(key, ok);
      resolve(ok);
    })));
  }
  return flagSupport.get(key);
}
function supports(bin, args, flag) {
  const known = flagSupport.get(`${bin}\0${flag}`);
  if (known === undefined) void probeFlag(bin, args, flag);
  return known === true;
}
export const CLAUDE_FLAG = [['--help'], '--plugin-dir'];
export const AGY_FLAG = [['acp', '--help'], '--add-dir'];
export const claudeSkillArgs = (bin) => (enabled() && supports(bin, ...CLAUDE_FLAG) ? ['--plugin-dir', skillDirs.claude] : []);
export const agySkillArgs = (bin) => (enabled() && supports(bin, ...AGY_FLAG) ? ['--add-dir', skillDirs.agy] : []);
export const kiroSkillDirs = () => (enabled() ? [skillDirs.kiro] : []);
export const piSkillEnv = () => (enabled() ? { BATON_PI_SKILLS: skillDirs.pi } : {});
export const dshSkillOverlay = () => (enabled() ? `- id: skill-filesystem\n  config:\n    customSkillDirs:\n      - ${JSON.stringify(skillDirs.dsh)}\n` : '');
