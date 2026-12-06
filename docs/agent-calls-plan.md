# Agent calls: plan (phase 1)

One agent hands a task to another agent on the same computer and gets the reply, like Herdr's
`agent prompt --wait`, but through Baton's structured send path. The called agent is an ordinary Baton
Session: visible on the phone, answerable, its approvals pushed as usual.

Status: plan, agreed decisions from 2026-12-05. Evidence: `~/workspace/harness-research/skill-test*`,
`inject-test`, `scratch-inject`, `daemon-test`, `codex-skilldir`.

## 1. What the user sees

- Off by default. On the computer (or in Baton's terminal to it):
  `~/.baton-bridge/baton agent enable` / `disable`; `status` shows on/off, whether the Bridge runs, and
  each runtime's delivery (A: the dir it loads; B: the copy's path and whether it is written). Read-only.
  Nothing in the App settings.
- With it on, the user says "ask Codex to review this"; the agent runs `baton agent run …` by itself.
- The called Session is not listed on its own: it hangs under the caller in the thread list (with its
  runtime icon) and the caller's tool card for that command becomes a "Handed to Codex" card that opens it.
- `run` while off: `Agent calls are off on this computer. Run ~/.baton-bridge/baton agent enable.`

## 2. Commands (added to the existing `~/.baton-bridge/baton` launcher)

```
baton agent enable | disable | status
baton agent run --runtime <id> [--worktree <name>] [--model <m>] [--effort <e>] [--timeout <s> | --no-wait] "<task>"
baton agent run --session <storage id> [--model <m>] [--effort <e>] [--timeout <s> | --no-wait] "<message>"
baton agent wait --session <storage id> [--timeout <s>]
baton agent stop --session <storage id>   # a Session the caller started (or one of its descendants)
baton agent list    # the Sessions the caller started (else the cwd project's), e.g. after a lost `run`
```

Output is one JSON line: `{"session","runtime","status":"completed|running|needs_input","reply"}`.
`--timeout` defaults to 100 s: Kiro kills a shell command at 120 s and Claude/OpenCode wait 120 s by
default (the others move a long command to the background). On timeout `status` is `running` or
`needs_input` and the output says to call `wait`; the skill tells the agent it may pass a longer
`--timeout` together with a longer shell timeout of its own. Exit code 0 unless the request was refused. The old
`node ~/.baton-bridge/bridge.mjs pair|leave` text in README is replaced by `baton pair|leave`.

Added after phase-1 acceptance (2026-12-06, as Orca / Paseo / t3code / Claude background subagents do):
- `--no-wait`: returns `running` at once. When that child turn ends the Bridge sends the caller
  `[Baton] <runtime> finished (session …)` plus the reply, through the ordinary send (a busy caller gets it
  queued or steered, an idle one starts a turn; also after the user interrupted the caller). While the caller has such
  children running its own Done does not alert, so one Done arrives after the last wake (as with Claude's background
  agents). The App renders the wake as a compact bubble. Wakes are in memory; a Bridge restart ends the children too.
- `stop`: interrupts the child's running turn and drops its wake; only for the caller's own descendants.
- `--model` / `--effort` (Claude, Codex, Grok, Antigravity; others refused): applied the way Baton's `/model` and
  `/effort` already are for that runtime, before the turn.

## 3. Pieces

### 3.1 CLI → Bridge (`bridge/agent-calls.mjs`, new, ~200 lines)
- Local endpoint modelled on `claude-hook.mjs`: `~/.baton-bridge/agent.sock` (Windows named pipe),
  one JSON request per connection, mode 0600.
- CLI side in the same module, dispatched from `bridge.mjs` next to `pair`/`leave` (`bridge.mjs:34`).
- The CLI never writes files (dsh's sandbox is read-only outside the workspace; connecting to the socket
  still works). It sends `{cwd, ancestors:[pids], ids:{…}}` where `ids` holds only the per-command session
  variables the agents set themselves (§3.3), never Baton's own variables.
- `enable`/`disable` work without a running Bridge (they edit `config.json` `agentCalls`); with one,
  the socket applies them at once.

### 3.2 Running a turn (`ws.mjs`, ~80 lines)
- `run` calls the existing `handleSendMessage` (`ws.mjs:1184`) with a minted `turnId`, the caller's
  project hash (new) or the given session (continue); it waits on `_sendRequests` for the result.
- `wsSend` (`ws.mjs:673`) already sees every session event: a waiter keyed by `turnId` resolves on
  `stream_end`. The reply is the last assistant text after that turn's prompt, read with
  `historyService.history` (same rows for every runtime).
- `needs_input` keeps the waiter open (the human answers on the phone); a timeout returns the status.

### 3.3 Who called (`agent-calls.mjs`)
Verified on all 9 runtimes (`~/workspace/harness-research/verify-{a,b,c}`):

| Runtime | Variable the agent sets on each shell command | Ancestry from the CLI |
|---|---|---|
| Claude | `CLAUDE_CODE_SESSION_ID` | exact |
| Codex | `CODEX_THREAD_ID` | stdio exact; daemon shared; sandbox: own pid namespace |
| OpenCode | `OPENCODE_SESSION_ID` | shared service |
| Hermes | `HERMES_SESSION_ID` | shared gateway |
| Pi | `PI_SESSION_ID` | exact |
| DSH | `DSH_SESSION_ID` | sandbox: own pid namespace |
| Kiro | `KIRO_SESSION_ID` | exact |
| Antigravity | none | exact |
| Grok | `GROK_SESSION_ID` (passes Grok's env filter) | exact |

1. The variables, mapped to storage ids (`<rt>:<id>`): a candidate counts only if Baton runs a turn in it
   now. Nested agents inherit outer variables, so with several candidates the innermost runtime that has
   a Baton turn wins (ancestry order decides).
2. Else ancestry: the first ancestor pid that Baton started for a Session (Claude pool, `turn-process`
   ledger, Codex stdio client) — this covers Antigravity.
3. Else unknown: the call still runs, only the link is not recorded.
Variables a shared service inherits from whoever started it are not trusted (seen in the tests), which is
why only the names above are read.

### 3.4 Links (`agent-calls.mjs` + `session-index.mjs` + `history-service.mjs`, ~60 lines)
- Kept for as long as both Sessions exist (a finished turn or a Done parent keeps it).
- Disk: one append-only file per project of the **child** (the worktree-normalised hash),
  `~/.baton-bridge/agent-links/<projectHash>.jsonl`, lines `{child, parent, turnId, at}`. When the parent is
  in another project (a worktree child), the parent's project file also gets `{parent, child, childProject}`,
  so each question reads one file. The only write is appending a new link; a torn last line is skipped on
  read.
- A line whose child or parent no longer exists is ignored when read (a child whose parent is gone is listed
  again); nothing is rewritten or marked.
- Read on demand, never all at start: a project's file is parsed the first time an answer needs it — that
  project's Session list, the projects Home shows (≤ 15) plus those with an active Session, the thread
  list of a Session in it. Parsed projects sit in a small LRU (8 projects / 2 MB, only child → parent and
  parent → children ids); an evicted one is read again when needed (one sequential read, ~10 ms per 10k
  links). Memory follows the projects being looked at, not the number of links on the machine.
- A line that does not parse is skipped; there is no recovery path.
- `session-index.catalog()` (`session-index.mjs:418`) stays as it is; children are taken out when an answer
  is built: a page (Home, projects, Sessions) loads only its projects' link files, drops linked children
  whose parent exists, and adds their status to the parent's effective status and `agentCount`. Running /
  needs-input counts (device rows, Home's active Sessions) never count a child on its own: they load the
  link files of the projects that have an active Session (few). A link whose parent is gone is ignored
  (the child is listed again).
- `history-service.threads()` (`history-service.mjs:102`): appends linked children (and their own
  native children) with `threadKind:'subagent'`, `parentSessionId`, their `runtime`.

### 3.5 Skill delivery (~120 lines over the runtime modules)
Source: `~/.baton-bridge/agent-skill/baton-agent/SKILL.md`, written by `enable`, removed by `disable`.

| Class | Runtime | When on | Where |
|---|---|---|---|
| A | Claude | `--plugin-dir <dir>` on spawn | `headless.mjs:68` beside `--allowedTools` |
| A | Pi | approval extension returns the dir from `resources_discover` | `pi-approval-ext.mjs`, flag via env in `pi-interaction.mjs:138` |
| A | DSH | overlay row `skill-filesystem` `customSkillDirs` | `dsh-interaction.mjs` `overlay()` L40 |
| A | Kiro | `additionalDirectories` on `session/new` / `session/load` | `kiro-runtime.mjs:246, 256` |
| A | Antigravity | `--add-dir <dir>` | `agy-runtime.mjs:114` |
| B | Codex | copy to `$CODEX_HOME/skills/baton-agent` (each configured home) | `enable` |
| B | OpenCode | copy to `~/.config/opencode/skills/baton-agent` | `enable` |
| B | Hermes | copy to `$HERMES_HOME/skills/baton-agent` | `enable` |
| B | Grok | copy to `~/.grok/skills/baton-agent` | `enable` |

- A-class dirs hold only the skill (Kiro and agy treat them as workspace roots).
- Codex is B: `skills/extraRoots/set` is daemon-wide, replaces other clients' roots and is lost on
  daemon restart (tested). Not `~/.agents/skills`: Pi/OpenCode/Grok read it too.
- `disable` and device removal (`config.mjs` `uninstallBridge`, L141) delete the copies.
- Old history can still make an agent call `baton` after `disable`: the CLI refusal is the real switch.

Skill text rules (from the tests): the "only when the user explicitly asks" rule starts the description
(Hermes keeps 60 characters); the body uses the absolute launcher path; "never run another agent's CLI
directly" (Codex ran `claude -p` itself once); "if a sandbox blocks the connection, rerun the command
with escalation" (Codex without network access gets `EPERM` on the socket and then asks the user, which
reaches the phone as a normal approval); the `--timeout` / shell-timeout pairing from §2.

### 3.6 Worktree
`--worktree <name>` only when the user asks: `git worktree add` from the caller's HEAD into
`~/.baton-bridge/worktrees/<repo>-<hash>/<name>` (new branch `baton/<name>`), then the new Session there.
No removal command; the child is listed under its parent, so project grouping does not matter.

### 3.7 App (~80 lines, no tests per the frontend rule)
- Thread rows show the runtime icon (`app.js` `renderAgentThreadsModal`, L809).
- A Bash card whose command is `…baton agent run|wait …` renders as "Handed to <runtime>" with the reply
  and an "Open" button (`components/tool.js`, Bash renderers of each runtime).
- Opening a child already switches runtime from its storage id prefix (`app.js:2102`).

### 3.8 `baton` on PATH (~60 lines)
The Bridge already writes `~/.baton-bridge/baton` (`config.mjs:44`); `baton pair|leave|agent …` all go
through it. Users get it as plain `baton`:
- Install scripts (`server/core/install.mjs`, they run in the user's shell and know its PATH): link it into
  the first user-writable directory already on PATH among `~/.local/bin`, `~/bin`, `/opt/homebrew/bin`,
  `/usr/local/bin`; if none, create `~/.local/bin/baton` and print one line telling the user to add it.
  Shell rc files are never edited. Windows: add `%USERPROFILE%\.baton-bridge` to the user PATH
  (`[Environment]::SetEnvironmentVariable(…,'User')`, not `setx`, which truncates).
- Bridge start (covers existing installs after auto-update): create `~/.local/bin/baton` only when that
  directory exists; never replace a `baton` that is not ours (a link to another target or a regular file).
- Device removal (`uninstallBridge`) removes the links/PATH entry it added. README and messages say
  `baton pair` / `baton leave`; the old `node ~/.baton-bridge/bridge.mjs …` text is dropped.

### 3.9 Memory budget (Bridge memory stays as small as possible)
What the feature keeps in the Bridge process, all bounded:
- Links LRU: ≤ 2 MB of link files (§3.4); nothing loaded at start. Measured: 10 000 links in one project parse in
  14 ms into 2.5 MB (parent ids shared, plain strings) and are freed on eviction.
- Waiters: one small record per `run`/`wait` in progress, dropped when it answers.
- Caller lookup: reuses the pool / `turn-process` ledgers / Codex clients the Bridge already has; no new map.
- Reply: the last history page is read, the text extracted, the page dropped.
- Skill files and links live on disk; the socket server holds no state between requests.
Measured baseline for comparison (dev box, 2026-12-06): Bridge RSS 462 MB with 178 session files — a
separate topic, not changed here.

### 3.10 Rules decided on 2026-12-06
- No approval before a `run`: it runs at once (the child's own tool approvals still reach the phone).
- No limit on concurrent children per parent and no reply length limit.
- Nesting depth ≤ 3 below the first caller (as the owner's Codex `[agents] max_depth = 3`): a `run` from a
  Session already 3 links deep is refused with `nesting limit reached`. Depth = number of links up to a root.
- Interrupting the parent does not interrupt its children (as Paseo/Orca: only an explicit stop or archive
  cascades there); the child keeps running and stays in the tree.
- A child's finished turn sends no Done alert; its needs-input alerts are sent; the parent's Done is sent once.
- `run --session` on a child whose turn is still running answers `busy` (use `wait`), it is not steered.
- A Bridge restart during `run`/`wait` ends the CLI with `Bridge restarted; run baton agent wait …`.
- The link is written when the send result arrives (before the child's first stream frame).
- Skill dirs and new flags are passed only to versions that support them, detected once per binary
  (Claude/agy: `--help` lists the flag; Kiro/DSH: the tested minimum version); others can be called but
  cannot call.

## 4. Not in phase 1
Mailbox, task DAG, decision gates, MCP, cross-machine calls, App setting, worktree removal, cascade delete of
children, steering a running child, structured results (changed files).

## 5. Verification

Done (2026-12-05):
- All 9 runtimes find and use the skill when asked and leave it alone otherwise; 16–186 extra tokens.
- Per-process skill dirs for the 5 A-class runtimes; no such route for OpenCode, Hermes, Grok
  (source/docs), Codex daemon semantics (isolated daemon).
- Codex reads `~/.agents/skills` and `$CODEX_HOME/skills`.
- System-prompt injection persists in history for 7 runtimes: rejected.

- V1 caller: table in §3.3 (8 runtimes set a session variable; ancestry covers Antigravity).
- V2 transport: every runtime's shell reaches a Unix socket under `~/.baton-bridge` and 127.0.0.1 in its
  default mode; Codex with `networkAccess:false` gets `EPERM` and asks for escalation itself.
- V3 time (default foreground → behaviour): Claude 120 s → background (max 600 s); Codex unified exec no
  limit; OpenCode 120 s (model may raise); Hermes 180 s, > 600 s → background; Pi none; DSH 60 s →
  background; Kiro 120 s → killed (max 1800 s); Antigravity 10 s → background; Grok ~30 s → background.
- Not yet: macOS (no pid-namespace sandbox expected; variables are the primary path anyway), Windows.

Tests (lean, ~15 lines): link → catalog hides the child and counts it; reply extraction from a page.
Acceptance on UAT: a Claude Session asks Codex to review, then continues it; tree, card, approval push.

PATH: install on Linux (Ubuntu, Amazon Linux), macOS (a GitHub runner, per the mac runner lab) and Windows
(UAT), then `baton pair` from a new shell; device removal leaves no link.

## 6. Size
~885 lines (±20%): agent-calls.mjs 280, ws.mjs 80, index/threads/counts 90, notify 20, skill delivery +
version detection 150, worktree 40, App 80, launcher/README/uninstall 30, PATH 60 (code ≈ 830), tests 15,
SKILL.md 40.

## 7. Acceptance cases (UAT, real Baton; each with a screenshot of the App where UI is involved)

Common:
| # | Case | Expected |
|---|---|---|
| C1 | Claude, on: "ask Codex to review csv-preview.js, report numbered findings" | Codex Session created in the same project; Claude gets the findings in one `run`; card "Handed to Codex" with the reply; the Codex Session hangs under Claude in the thread list and is not on the Session list |
| C2 | Continue: "ask Codex to fix finding 2" | `run --session` on the same Codex Session; Codex knows "finding 2" without restating; still one child |
| C3 | Off: same request after `disable` | `run` refuses with the enable hint, nothing created; `enable` then works; after `disable` an old Session that used it is refused too |
| C4 | Restraint: an ordinary task ("fix this typo") with the feature on | no `baton agent` call |
| C5 | Reverse: Codex asks Claude | as C1 with roles swapped |
| C6 | Each runtime as the called one (Claude, Codex, OpenCode, Hermes, Pi, DSH, Kiro, Antigravity, Grok) | reply returned; tree shows its icon; opening it shows its history; sending in it from the phone works |
| C7 | Each runtime as the caller | link recorded under the right parent (DSH in its sandbox, OpenCode/Hermes via the shared service, Antigravity via ancestry) |
| C8 | Child needs an approval (e.g. Codex runs a command) | push to the phone as usual; after answering, the child goes on and the parent's `run`/`wait` returns the reply |
| C9 | Long child task (> 100 s) | `run` returns `running` with the wait hint; `wait` returns the final reply |
| C10 | `status` on, off, Bridge stopped | correct on/off, Bridge state, A dirs and B copies (written / not installed) |

Complex, several agents:
| # | Case | Expected |
|---|---|---|
| X1 | Fan-out: "ask Codex and Grok separately why this test fails, then compare" | two children running at once, both under the parent; both replies reach the parent; parent compares |
| X2 | Chain: Claude → Codex, and Codex hands part to Kiro | three levels in the tree (Claude › Codex › Kiro); each reply goes back one level; a call from a Session 3 links deep is refused (`nesting limit reached`) |
| X3 | Review loop: Claude implements, Codex reviews, Claude fixes, same Codex Session re-reviews until no findings | one Codex child with several turns; card per round; final "no findings" |
| X4 | Worktree: "let Codex implement B in its own worktree" | child runs in `~/.baton-bridge/worktrees/<repo>-<hash>/b`, branch `baton/b`; main checkout untouched; child under its parent |
| X5 | User steps in: user writes to the Codex child on the phone, then the parent continues it | Codex answers the user; the parent's next `run --session` continues with that context |
| X6 | Busy child: parent continues a child that is still running | `busy`; `wait` then works; the running turn is not steered |
| X7 | Bridge restart (update) during `wait` | CLI ends with the restart hint naming the Session; a restart stops the Bridge's own agent processes (as any update does), so `wait` then answers `completed` with a `note` that the turn ended without a reply |
| X8 | User interrupts the parent while two children run | parent stops; children keep running and show Running in the tree; no Done alert per child turn; parent's Done alerts once |
| X9 | Codex child with no network in its sandbox calls `baton` itself (nested) | `EPERM`, Codex asks for escalation, approval on the phone, then it works |
| X10 | Two OpenCode Sessions in one folder both call Codex at once | each Codex child is linked to its own parent |
| X11 | Delete the parent / delete a child | parent deleted → its children appear on the Session list; child deleted → gone from the tree |
| X12 | Counts: a child runs while its parent is Done | device row and Home count one running (the parent row), not the child |
| X13 | An agent version without the flag (e.g. Claude without `--plugin-dir`) | the Session still starts and works; it just has no skill |
| X14 | PATH: fresh install on Linux, macOS, Windows | a new shell runs `baton pair`, `baton agent status`; device removal removes the link / PATH entry |
| X15 | Memory: a project with 10 000 link lines, open its list and several others | Bridge RSS grows ≤ 2 MB; nothing read at start |
| X16 | `--no-wait` fan-out: Claude hands Codex and Grok a task each with `--no-wait`, ends its turn | both replies arrive as wake bubbles, the caller compares them; one Done alert in total |
| X17 | `stop`: the caller starts a long `--no-wait` child, then stops it | the child shows Interrupted, no wake follows; `stop` on a Session it did not start is refused |
| X18 | The user interrupts the caller while a `--no-wait` child runs | the child goes on; its wake still reaches the caller |
| X19 | `--model` / `--effort` on Claude, Codex, Grok, Antigravity (new and continued Sessions) | the child really runs on that model/effort (its transcript); a bad value is refused; other runtimes refused |
