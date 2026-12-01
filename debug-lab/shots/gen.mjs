// Writes Claude Code transcripts into a fake HOME, then asks the real Bridge index/history code for
// the answers the App receives. Output: fixtures.json (per device: home, projects, sessions, history).
// Run: HOME=<dir>/home node gen.mjs <device> <out.json>
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const HOME = process.env.HOME;
const [device, out] = process.argv.slice(2);
const spec = JSON.parse(fs.readFileSync(new URL(process.env.CONTENT || './content.json', import.meta.url)))[device];
const base = Date.parse('2026-11-29T09:41:00Z');

const projDir = (cwd) => path.join(HOME, '.claude/projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
fs.rmSync(path.join(HOME, '.claude'), { recursive: true, force: true });

for (const project of spec.projects) {
  const cwd = path.join(HOME, project.name);
  fs.mkdirSync(cwd, { recursive: true });
  fs.mkdirSync(path.join(cwd, '.git'), { recursive: true });
  for (const [i, s] of project.sessions.entries()) {
    const id = s.id || crypto.randomUUID();
    s.id = id;
    let t = base - (s.agoMin ?? (i * 37 + 3)) * 60000 - (s.turns?.length || 1) * 40000;
    let parent = null;
    const lines = [];
    const push = (type, message, extra = {}) => {
      const uuid = crypto.randomUUID();
      t += extra.dt ?? 4000;
      lines.push({ parentUuid: parent, isSidechain: false, type, message, uuid, timestamp: new Date(t).toISOString(),
        sessionId: id, cwd, version: '2.1.330', userType: 'external', ...(extra.toolUseResult ? { toolUseResult: extra.toolUseResult } : {}) });
      parent = uuid;
    };
    const msgId = () => 'msg_' + crypto.randomBytes(8).toString('hex');
    for (const turn of s.turns || [{ user: s.title }]) {
      push('user', { role: 'user', content: turn.user });
      for (const step of turn.steps || []) {
        if (step.text) push('assistant', { id: msgId(), type: 'message', role: 'assistant', model: 'claude-opus-5-5',
          content: [{ type: 'text', text: step.text }], stop_reason: step.last ? 'end_turn' : 'tool_use' });
        if (step.thinking) push('assistant', { id: msgId(), type: 'message', role: 'assistant', model: 'claude-opus-5-5',
          content: [{ type: 'thinking', thinking: step.thinking, signature: 'x' }], stop_reason: null });
        if (step.tool) {
          const tid = 'toolu_' + crypto.randomBytes(10).toString('hex');
          push('assistant', { id: msgId(), type: 'message', role: 'assistant', model: 'claude-opus-5-5',
            content: [{ type: 'tool_use', id: tid, name: step.tool, input: step.input }], stop_reason: 'tool_use' });
          if (step.result !== undefined) push('user', { role: 'user', content: [{ tool_use_id: tid, type: 'tool_result', content: step.result, is_error: !!step.error }] },
            { toolUseResult: step.toolUseResult, dt: step.dt });
        }
      }
    }
    if (s.title) lines.push({ type: 'custom-title', customTitle: s.title, sessionId: id });
    const file = path.join(projDir(cwd), id + '.jsonl');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    fs.utimesSync(file, new Date(t), new Date(t));
  }
}

const { sessionIndex } = await import('../../bridge/session-index.mjs');
const { historyService } = await import('../../bridge/history-service.mjs');
await sessionIndex.warm();
const result = { home: await sessionIndex.home(), projects: await sessionIndex.projects({ limit: 50 }), sessions: {}, history: {} };
for (const p of result.projects.projects) result.sessions[p.projectHash] = await sessionIndex.sessions({ project: p.projectHash, limit: 50 });
for (const project of spec.projects) for (const s of project.sessions) if (s.turns) result.history[s.id] = await historyService.history({ sessionId: s.id, limit: 200 });
const { toolDetails } = await import('../../bridge/tool-details.mjs');
result.details = {};
for (const [sid, h] of Object.entries(result.history)) {
  const ids = [];
  for (const m of h.messages) for (const b of Array.isArray(m.content) ? m.content : []) {
    if (b.type === 'tool_use') ids.push(b.id);
    if (b.type === 'thinking') ids.push('thinking:' + m.uuid);
  }
  for (const id of ids) {
    try {
      const full = await toolDetails({ sessionId: sid, toolUseIds: [id] }, (x) => historyService.resolve(x));
      for (const item of full.details || []) result.details[item.toolUse?.id || id] = item;
    } catch (e) { console.error('details', id, e.message); }
  }
}
// Statuses the screenshots show (no live processes here): applied by session id.
result.status = Object.fromEntries(spec.projects.flatMap((p) => p.sessions.filter((s) => s.status).map((s) => [s.id, s])));
const hash = (p) => p.replace(/[^A-Za-z0-9]/g, '-');
let text = JSON.stringify(result, null, 1).replaceAll(HOME, spec.home).replaceAll(hash(HOME), hash(spec.home));
// Other runtimes appear in the lists under their storage id (the icon follows the prefix).
for (const p of spec.projects) for (const s of p.sessions) if (s.runtime) text = text.replaceAll(`"${s.id}"`, `"${s.runtime}:${s.id}"`);
fs.writeFileSync(out, text);
process.exit(0);
