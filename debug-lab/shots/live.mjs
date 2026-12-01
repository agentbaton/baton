// Answers the App's project_files / git_status requests with the real Bridge handlers on the fake HOME
// (HOME=h-mac). Paths are mapped between /Users/alex/code (what the App sees) and the fake HOME.
import http from 'node:http';
const HOME = process.env.HOME;
const SHOWN = '/Users/alex/code';
const hash = (p) => p.replace(/[^A-Za-z0-9]/g, '-');
const toFake = (s) => s.replaceAll(hash(SHOWN), hash(HOME)).replaceAll(SHOWN, HOME);
const toShown = (s) => s.replaceAll(HOME, SHOWN).replaceAll(hash(HOME), hash(SHOWN));
const { handleProjectFilesMessage } = await import('../../bridge/project/files.mjs');
const { handleGitStatusMessage } = await import('../../bridge/project/git.mjs');
http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', async () => {
    const { method, params } = JSON.parse(toFake(body));
    const frames = [];
    const send = (frame) => { const { action, ...rest } = frame; if (!rest.progress && !rest.pending) frames.push(rest); };
    try {
      if (method === 'project_files') await handleProjectFilesMessage({ ...params, action: 'project_files' }, { send });
      else if (method === 'git_status') await handleGitStatusMessage({ ...params, action: 'git_status' }, { send });
    } catch (e) { frames.push({ ok: false, error: e.message }); }
    res.setHeader('content-type', 'application/json');
    res.setHeader('access-control-allow-origin', '*');
    res.end(toShown(JSON.stringify({ frames })));
  });
}).listen(Number(process.env.PORT || 5181), () => console.log('live on', process.env.PORT || 5181));
