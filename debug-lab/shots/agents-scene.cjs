// The Mac's beat of the homepage film: from the Baton window, Claude Code hands a review to Codex and tests to OpenCode
// (`baton agent run --no-wait`), Codex asks Antigravity; the cards, the Agents list and the agent panel show them live.
const PROJECT = '-Users-alex-code-storefront';
const CWD = '/Users/alex/code/storefront';
const run = (rt, task, wait = false) => `baton agent run --runtime ${rt}${wait ? '' : ' --no-wait'} "${task}"`;
const started = (session, rt) => JSON.stringify({ session, runtime: rt, status: 'running', note: 'You will get its reply as a message when it ends.' });
const finished = (session, rt, reply) => JSON.stringify({ session, runtime: rt, status: 'completed', reply });
const wake = (rt, session, reply) => `[Baton] ${rt} finished (session ${session}; continue it with baton agent run --session ${session}).\n\n${reply}`;
const tool = (uuid, id, name, input, at) => ({ uuid, type: 'assistant', content: [{ type: 'tool_use', id, name, input }], timestamp: at, stopReason: 'tool_use' });
const out = (uuid, id, text, at) => ({ uuid, type: 'user', content: [{ tool_use_id: id, type: 'tool_result', content: text, is_error: false }], timestamp: at });
const say = (uuid, text, at) => ({ uuid, type: 'assistant', content: [{ type: 'text', text }], timestamp: at, stopReason: 'end_turn' });
const user = (uuid, text, at) => ({ uuid, type: 'user', content: text, timestamp: at });
const u = (n) => `a9e0c1d2-0000-4000-8000-${String(n).padStart(12, '0')}`;

// The Codex Session as the panel opens it (its run of Antigravity still going).
function codexRows(A, at) {
  return [
    user(u(101), A.codexTask, at(44)),
    tool(u(102), 'call_diff', 'Bash', { command: 'git diff main...fix/checkout', description: A.codexDiff }, at(45)),
    out(u(103), 'call_diff', 'src/checkout.ts | 5 +++--\n 1 file changed, 3 insertions(+), 2 deletions(-)', at(46)),
    tool(u(104), 'call_test', 'Bash', { command: 'npm test -- checkout', description: A.codexTest }, at(47)),
    out(u(105), 'call_test', 'Tests: 42 passed, 42 total', at(49)),
  ];
}
module.exports = async function scene({ page, A, T, SID, frame, until, settle, tap, mark, now, f: F, speed = 1 }) {
  const k = (n) => Math.max(1, Math.round(n * speed)); // the App Preview runs the same beat faster
  const iso = () => new Date(now()).toISOString();
  const thread = (sessionId, runtime, preview, parentSessionId, status = 'running') =>
    ({ sessionId, runtime, preview, parentSessionId, status, linked: true, threadKind: 'subagent', lastActive: iso(), canSend: true });
  const threads = [{ sessionId: SID, runtime: 'claude', preview: 'Fix the flaky checkout test', status: 'completed', lastActive: iso(), canSend: true }];
  const setThreads = async (fn) => { fn(threads); await page.evaluate((t) => { window.__threadsAll = t; }, threads);
    await page.evaluate((p) => window.__push({ action: 'session_threads_changed', roots: [{ rootSessionId: p.sid, projectHash: p.project }] }), { sid: SID, project: PROJECT }); };
  const setStatus = (id, status) => setThreads((t) => { t.find((x) => x.sessionId === id).status = status; });
  await page.evaluate((t) => { window.__threadsAll = t; window.__taken = true; }, threads);

  // One live turn per Session, in the main page or the agent panel's frame.
  const turns = {};
  const panel = () => page.frames().find((fr) => fr.url().includes('embed=1')) || (opened ? page : null);
  let opened = false;
  const send = async (target, sessionId, action, payload = {}) => {
    const tn = turns[sessionId] ||= { id: 'turn-' + sessionId.slice(-8), seq: 0 };
    const e = { ...payload, action, sessionId, turnId: tn.id, seq: tn.seq, executionId: tn.id, executionSeq: tn.seq++ };
    await (target === 'panel' ? panel() : page).evaluate((x) => window.__push(x), e);
  };
  const rows = (target, sessionId, messages) => (target === 'panel' ? panel() : page).evaluate((x) => window.__push(x), { action: 'messages', sessionId, messages });
  const stamp = (m) => ({ ...m, timestamp: iso() });
  const chunks = (s) => (/[一-鿿]/.test(s) ? s.match(/[`a-z/#0-9.*()]+`?|.{1,2}/gi) : s.match(/\S+\s*/g));
  async function streamText(sessionId, text, uuid, every = 1, per = 2) {
    await send('page', sessionId, 'stream_block_start', { kind: 'text', name: '' });
    const c = chunks(text);
    for (let i = 0; i < c.length; i += per) { await send('page', sessionId, 'stream_delta', { chunk: c.slice(i, i + per).join('') }); await until(F() + every); }
    await send('page', sessionId, 'messages', { messages: [stamp(say(uuid, text))] });
    await send('page', sessionId, 'stream_block_stop');
  }
  async function streamTool(sessionId, row) {
    const tu = row.content[0];
    await send('page', sessionId, 'stream_block_start', { kind: 'tool_use', name: tu.name });
    const json = JSON.stringify(tu.input);
    for (let i = 0; i < json.length; i += 24) await send('page', sessionId, 'stream_tool_input', { chunk: json.slice(i, i + 24) });
    await send('page', sessionId, 'messages', { messages: [stamp(row)] });
    await send('page', sessionId, 'stream_block_stop');
  }
  // A child's progress reaches the main page (its card and the Agents list) and, once open, the panel.
  const child = async (sessionId, messages, inPanel) => { await rows('page', sessionId, messages); if (inPanel && panel() && panel() !== page) await rows('panel', sessionId, messages); };

  const CX = codexRows(A, (s) => iso());
  const end = async (target, id) => (target === 'panel' ? panel() : page).evaluate((x) => window.__push({ action: 'stream_end', sessionId: x, continued: false }), id);
  const done = async (id, inPanel) => { await end('page', id); if (inPanel && panel() && panel() !== page) await end('panel', id); await setStatus(id, 'completed'); };
  // A `baton agent run` a child makes: its row in the child's Session, and the new Session in the thread list.
  const hand = async (from, id, rt, task, n, wait, inPanel) => {
    const row = tool(u(n), 'call_' + rt, 'Bash', { command: run(rt, task, wait), description: rt }, iso());
    await child(from, [stamp(row)], inPanel);
    if (!wait) await child(from, [stamp(out(u(n + 1), row.content[0].id, started(id, rt), iso()))], inPanel);
    await setThreads((t) => t.push(thread(id, rt, task, from)));
    return row;
  };
  await until(k(30), 25);
  // The question, typed in the Baton window.
  mark('compose'); await tap(page.locator('#msg-input'));
  await until(k(36));
  const ask = A.ask; for (let i = 0; i < ask.length; i += 5) { await page.keyboard.insertText(ask.slice(i, i + 5)); await until(F() + k(1)); }
  await until(Math.max(F() + 3, k(56)));
  mark('send'); await tap(page.locator('#send-btn'));
  await settle(60);
  const turnId = await page.evaluate(() => window.__requests.filter((r) => r.method === 'send_message').pop()?.params.turnId);
  turns[SID] = { id: turnId, seq: 0 };
  await until(k(60));
  await send('page', SID, 'stream_turn_start');
  await send('page', SID, 'messages', { messages: [{ uuid: turnId.slice(5), nativeId: `live:user:${turnId}`, type: 'user', content: ask, timestamp: iso() }] });
  await until(k(63)); await streamText(SID, A.handing, u(1), 1, 3);
  const calls = [[A.CODEX, 'codex', A.codexTask], [A.OPENCODE, 'opencode', A.openTask], [A.GROK, 'grok', A.grokTask]];
  for (const [j, [id, rt, task]] of calls.entries()) {
    const call = tool(u(2 + 2 * j), 'toolu_01hand' + rt.padEnd(12, '0'), 'Bash', { command: run(rt, task), description: rt }, iso());
    await until(F() + k(3)); await streamTool(SID, call);
    await setThreads((t) => t.push(thread(id, rt, task, SID)));
    await until(F() + k(2)); await send('page', SID, 'messages', { messages: [stamp(out(u(3 + 2 * j), call.content[0].id, started(id, rt)))] });
  }
  await until(F() + k(2)); await send('page', SID, 'stream_end', { continued: false });
  await setStatus(SID, 'completed');
  // The children start; each card follows its child.
  await until(F() + k(3));
  await child(A.CODEX, [stamp(CX[0])]); await child(A.OPENCODE, [stamp(user(u(201), A.openTask, iso()))]); await child(A.GROK, [stamp(user(u(401), A.grokTask, iso()))]);
  await until(F() + k(3)); await child(A.CODEX, [stamp(CX[1])]);
  await until(F() + k(3)); await child(A.GROK, [stamp(tool(u(402), 'r1', 'Read', { file_path: CWD + '/docs/payments.md' }, iso()))]);
  await until(F() + k(3)); await child(A.OPENCODE, [stamp(tool(u(202), 'w1', 'Read', { file_path: CWD + '/src/checkout.ts' }, iso()))]);
  await until(F() + k(8)); await child(A.CODEX, [stamp(CX[2]), stamp(CX[3])]);
  await until(F() + k(6)); await hand(A.OPENCODE, A.KIRO, 'kiro', A.kiroTask, 210, false);
  await until(F() + k(6)); await child(A.GROK, [stamp(tool(u(403), 'e1', 'Edit', { file_path: CWD + '/docs/payments.md', old_string: 'a', new_string: 'b' }, iso()))]);
  await until(F() + k(8)); await child(A.CODEX, [stamp(CX[4])]);
  await until(F() + k(4)); await hand(A.CODEX, A.AGY, 'agy', A.agyTask, 106, true);
  await until(F() + k(6)); await child(A.OPENCODE, [stamp(tool(u(203), 'w2', 'Write', { file_path: CWD + '/src/checkout.retry.test.ts', content: '' }, iso()))]);
  mark('cards');

  // The Agents list: who runs, under whom, doing what (the first level's commands; the levels below by status).
  await until(k(170), 20);
  mark('agents'); await tap(page.locator('.agent-thread-trigger').first());
  await settle(400);
  await until(F() + k(12)); await hand(A.GROK, A.DSH, 'dsh', A.dshTask, 410, false);
  await until(F() + k(14)); await child(A.AGY, [stamp(user(u(301), A.agyTask, iso()))]);
  await child(A.GROK, [stamp(tool(u(412), 'e2', 'Edit', { file_path: CWD + '/CHANGELOG.md', old_string: 'a', new_string: 'b' }, iso()))]);
  await until(F() + k(16)); await setThreads((t) => t.push(thread(A.PI, 'pi', A.piTask, A.AGY)));
  await child(A.OPENCODE, [stamp(tool(u(204), 'w3', 'Bash', { command: 'npm test -- checkout.retry', description: 'Run the retry tests' }, iso()))]);
  await until(F() + k(22)); await done(A.KIRO);
  await until(F() + k(14)); await child(A.GROK, [stamp(tool(u(413), 'b1', 'Bash', { command: 'npx markdownlint docs CHANGELOG.md', description: 'Lint the docs' }, iso()))]);
  await until(F() + k(16)); await done(A.DSH);
  await until(k(290), 20);

  // Codex in the agent panel: its card for Antigravity, live.
  mark('panel'); await tap(page.locator('#agentThreadsList .agent-thread-row').filter({ hasText: A.codexTask }).first()); opened = true;
  await settle(1500); await settle(800);
  const agyRun = tool(u(302), 'call_pi', 'Bash', { command: run('pi', A.piTask, true), description: 'pi' }, iso());
  await until(F() + k(8), 30); await rows('panel', A.AGY, [stamp(agyRun)]);
  await until(F() + k(22), 30); await done(A.PI);
  const grep = tool(u(304), 'g2', 'Grep', { pattern: 'retry', path: 'node_modules/@pay/gateway/docs' }, iso());
  await rows('panel', A.AGY, [stamp(out(u(303), 'call_pi', finished(A.PI, 'pi', A.piReply), iso())), stamp(grep)]);
  await until(F() + k(10)); await child(A.OPENCODE, [stamp(say(u(205), A.openReply, iso()))]); await done(A.OPENCODE);
  await until(F() + k(5)); await rows('page', SID, [stamp(user(u(8), wake('opencode', A.OPENCODE, A.openReply), iso()))]);
  await until(F() + k(12)); await rows('panel', A.AGY, [stamp(say(u(305), A.agyReply, iso()))]); await end('panel', A.AGY); await setStatus(A.AGY, 'completed');
  await until(F() + k(6)); await child(A.CODEX, [stamp(out(u(107), 'call_agy', finished(A.AGY, 'agy', A.agyReply), iso()))], true);
  await until(F() + k(6)); await child(A.GROK, [stamp(say(u(414), A.grokReply, iso()))]); await done(A.GROK);
  await until(F() + k(5)); await rows('page', SID, [stamp(user(u(9), wake('grok', A.GROK, A.grokReply), iso()))]);
  await until(F() + k(14)); await child(A.CODEX, [stamp(say(u(108), A.codexReply, iso()))], true); await done(A.CODEX, true);
  turns[SID] = { id: 'turn-wake', seq: 0 };
  await until(F() + k(6)); await setStatus(SID, 'running');
  await send('page', SID, 'stream_turn_start');
  await send('page', SID, 'messages', { messages: [stamp({ ...user(u(10), wake('codex', A.CODEX, A.codexReply)), nativeId: 'live:user:turn-wake' })] });
  await until(F() + k(4)); await streamText(SID, A.summary, u(11), 1, 3);
  await until(F() + k(2)); await send('page', SID, 'stream_end', { continued: false });
  await setStatus(SID, 'completed');
  await until(k(480), 25);
};
module.exports.fixtures = (data, A, fx) => {
  const d = data.devices['pc-mac'];
  const at = (s) => fx(s);
  d.history[A.CODEX] = { messages: codexRows(A, at).concat([tool(u(106), 'call_agy', 'Bash', { command: run('agy', A.agyTask, true), description: 'Antigravity' }, at(50))]),
    hasMore: false, status: 'running', titles: [], preview: A.codexTask };
  d.history[A.OPENCODE] = { messages: [user(u(201), A.openTask, at(44))], hasMore: false, status: 'running', titles: [], preview: A.openTask };
  d.history[A.AGY] = { messages: [user(u(301), A.agyTask, at(51))], hasMore: false, status: 'running', titles: [], preview: A.agyTask };
  d.statusOf ||= {};
  for (const [id, task] of [[A.GROK, A.grokTask], [A.PI, A.piTask], [A.KIRO, A.kiroTask], [A.DSH, A.dshTask]])
    d.history[id] = { messages: [user(u(900 + id.length), task, at(50))], hasMore: false, status: 'running', titles: [], preview: task };
  for (const id of [A.CODEX, A.OPENCODE, A.AGY, A.GROK, A.PI, A.KIRO, A.DSH]) d.statusOf[id] = 'running';
};
