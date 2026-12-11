// Links between a Session and the Sessions it started with `baton agent run` (agent-calls.mjs): one append-only JSONL
// per project of the child, parsed on demand into a small LRU (docs/agent-calls-plan.md §3.4, §3.9).
import fs from 'node:fs';
import path from 'node:path';
import { BRIDGE_HOME } from './config.mjs';

const LINKS_DIR = path.join(BRIDGE_HOME, 'agent-links');
// Per project: child → parent (a string; [parent, parentProject] across projects) and parent → children (strings;
// `child\nchildProject` across projects). Plain strings keep 10 000 links near 2 MB.
const EMPTY = Object.freeze({ up: new Map(), down: new Map(), bytes: 0 });
const merge = (a, b) => (a === 'needs_input' || b === 'needs_input' ? 'needs_input' : a === 'running' || b === 'running' ? 'running' : 'completed');

// {child, parent, parentProject, turnId, at}; the parent's project gets {ref: child, childProject, parent} when
// it differs. Lines whose Sessions are gone are ignored when read; nothing is rewritten.
export class AgentLinks {
  constructor(dir = LINKS_DIR, { maxProjects = 8, maxBytes = 2 << 20 } = {}) {
    Object.assign(this, { dir, maxProjects, maxBytes, cache: new Map() });
  }

  file(project) { return path.join(this.dir, `${String(project).replace(/[^\w.-]/g, '_')}.jsonl`); }

  // Most projects have no file: one directory listing (re-read when the directory changes) says which do.
  has(project) {
    let mtime = 0;
    try { mtime = fs.statSync(this.dir).mtimeMs; } catch {}
    if (mtime !== this.listed?.mtime) {
      let names = [];
      try { names = fs.readdirSync(this.dir); } catch {}
      this.listed = { mtime, names: new Set(names) };
    }
    return this.listed.names.has(path.basename(this.file(project)));
  }

  project(project) {
    if (!this.has(project)) return EMPTY;
    let entry = this.cache.get(project);
    if (entry) { this.cache.delete(project); this.cache.set(project, entry); return entry; }
    entry = { up: new Map(), down: new Map(), bytes: 0 };
    let text = '';
    try { text = fs.readFileSync(this.file(project), 'utf8'); } catch {}
    entry.bytes = text.length;
    const intern = new Map(); // one copy of each parent id while parsing
    for (const line of text.split('\n')) {
      let link;
      try { link = line && JSON.parse(line); } catch { continue; } // a torn or damaged line is skipped
      if (link) this.#add(entry, project, link, intern);
    }
    this.cache.set(project, entry);
    let total = 0;
    for (const e of this.cache.values()) total += e.bytes;
    for (const [key, e] of this.cache) {
      if (this.cache.size <= this.maxProjects && total <= this.maxBytes) break;
      if (key === project) continue;
      this.cache.delete(key);
      total -= e.bytes;
    }
    return entry;
  }

  #add(entry, project, link, intern) {
    const parentProject = link.parentProject || project;
    const parent = intern ? intern.get(link.parent) ?? (intern.set(link.parent, link.parent), link.parent) : link.parent;
    if (link.child) entry.up.set(link.child, parentProject === project ? parent : [parent, parentProject]);
    const child = link.child || link.ref;
    if (!child || !link.parent || (!link.child && !link.childProject)) return;
    const childProject = link.childProject || project;
    const item = childProject === project ? child : `${child}\n${childProject}`;
    const list = entry.down.get(parent) || [];
    if (!list.includes(item)) list.push(item);
    entry.down.set(parent, list);
  }

  // { parent, parentProject } of a child in `project`, else null.
  parentOf(project, id) {
    const up = this.project(project).up.get(id);
    return up === undefined ? null : typeof up === 'string' ? { parent: up, parentProject: project } : { parent: up[0], parentProject: up[1] };
  }

  // [{ child, childProject }] of a parent in `project`.
  childrenOf(project, id) {
    return (this.project(project).down.get(id) || []).map((item) => {
      const i = item.indexOf('\n');
      return i === -1 ? { child: item, childProject: project } : { child: item.slice(0, i), childProject: item.slice(i + 1) };
    });
  }

  add({ child, childProject, parent, parentProject, turnId }) {
    const lines = [[childProject, { child, parent, parentProject, turnId, at: Date.now() }]];
    if (parentProject !== childProject) lines.push([parentProject, { ref: child, childProject, parent }]);
    fs.mkdirSync(this.dir, { recursive: true });
    for (const [project, link] of lines) {
      const text = `${JSON.stringify(link)}\n`;
      fs.appendFileSync(this.file(project), text);
      this.listed?.names.add(path.basename(this.file(project)));
      const entry = this.cache.get(project);
      if (entry) { entry.bytes += text.length; this.#add(entry, project, link); }
    }
  }
}

export const agentLinks = new AgentLinks();

// Rows of one project as an answer shows them: linked children whose parent exists are left out; a parent gets
// its children's count and status. rowOf(project, id) finds a root row.
export function withLinks(links, project, rows, rowOf) {
  const entry = links.project(project);
  if (!entry.up.size && !entry.down.size) return rows;
  const out = [];
  for (const row of rows) {
    const up = links.parentOf(project, row.sessionId);
    if (up && rowOf(up.parentProject, up.parent)) continue;
    const kids = links.childrenOf(project, row.sessionId).map((c) => rowOf(c.childProject, c.child)).filter(Boolean);
    out.push(kids.length ? { ...row, agentCount: (row.agentCount || 0) + kids.length,
      status: kids.reduce((s, k) => merge(s, k.status), row.status) } : row);
  }
  return out;
}
