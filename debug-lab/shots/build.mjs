// Merges the generated fixtures, applies the statuses the screenshots show, writes web/public/_shots/data.json.
import fs from 'node:fs';
const here = new URL('.', import.meta.url);
const lang = process.argv[2] || 'en';
const devices = [
  { key: 'mac', deviceName: 'pc-mac', deviceDisplayName: 'MacBook Pro', os: 'darwin' },
  { key: 'server', deviceName: 'pc-server', deviceDisplayName: 'Build Server', os: 'linux' },
  { key: 'windows', deviceName: 'pc-win', deviceDisplayName: 'Gaming PC', os: 'win32' },
];
const out = { list: [], devices: {} };
for (const d of devices) {
  const fx = JSON.parse(fs.readFileSync(new URL(`fx-${d.key}-${lang}.json`, here)));
  const statusOf = {};
  const detail = {};
  for (const [id, s] of Object.entries(fx.status)) { const sid = id; statusOf[sid] = s.status; if (s.agentDetail) detail[sid] = s.agentDetail; }
  const fix = (row) => { if (statusOf[row.sessionId]) row.status = statusOf[row.sessionId]; if (detail[row.sessionId] && row.status === 'needs_input') row.agentDetail = detail[row.sessionId]; return row; };
  const home = fx.home;
  home.device.os = d.os;
  home.sessions = [];
  for (const p of home.recentProjects) for (const s of p.sessions) {
    fix(s);
    if (s.status !== 'completed') home.sessions.push({ ...s, projectHash: p.projectHash, projectName: p.projectName });
  }
  home.device.runningCount = home.sessions.filter((s) => s.status === 'running').length;
  home.device.needsInputCount = home.sessions.filter((s) => s.status === 'needs_input').length;
  for (const p of fx.projects.projects) {
    const rows = fx.sessions[p.projectHash].sessions.map(fix);
    p.runningCount = rows.filter((s) => s.status === 'running').length;
    p.needsInputCount = rows.filter((s) => s.status === 'needs_input').length;
  }
  out.list.push({ deviceName: d.deviceName, deviceDisplayName: d.deviceDisplayName, online: true, os: d.os, lastConnected: home.device.lastActive });
  out.devices[d.deviceName] = { home, projects: fx.projects, sessions: fx.sessions, history: fx.history, details: fx.details, statusOf };
}
fs.mkdirSync('web/public/_shots', { recursive: true });
fs.writeFileSync(`web/public/_shots/data-${lang}.json`, JSON.stringify(out));
console.log('devices', out.list.length, 'active', Object.values(out.devices).map((d) => d.home.sessions.length));
