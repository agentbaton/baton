# Codex: one shared app-server instead of one per Session (plan + results)

Branch `feat/codex-managed-daemon`. Decided 2026-12-06: minimal change, Baton's own private app-server,
detached from the Bridge. Final behaviour is documented in `docs/codex.md`; this file keeps the evidence.

## Why

Without a user daemon every Codex client spawned its own `codex app-server --stdio` (~120 MB after
`initialize`, ~200 MB after a turn): three Sessions in use cost ~600 MB. Functionality was fine.

## Options considered

| | A: `codex app-server daemon start` | B: Baton daemon at the default socket | Chosen: private socket |
|---|---|---|---|
| Version | managed copy, auto-updates (0.166 → 0.174 in 10 min) | user's CLI | user's CLI |
| Disk | ~391–436 MB per `CODEX_HOME` | none | none |
| TUI | joins it (Bridge env for TUI turns) | joins it; blocks Codex's own managed daemon | never joins (its own daemon/in-process) |
| Lifetime owner | Codex (updater process stays) | Baton, but shared with the TUI | Baton only: it alone knows its connections |

Codex's own TUI already starts the managed daemon (A) by default (`daemon_auto_start`, Stable, on in 0.166),
so machines where the user runs the TUI already use path ① today. Competitors (Happy, vibe-kanban,
CodexMonitor, Remodex, …) spawn their own app-server; none checks the control socket.

## Design

See `docs/codex.md` (Interaction). Files: `bridge/codex-private-server.mjs` (new), `codex-app-server.mjs`
(transport choice, real-path connect, connection counting), `codex-interaction.mjs` (no takeover of the
private server; steer into an adopted turn reads its id), `codex-writer.mjs` (private server not
terminable), `ws.mjs` (stop at device removal), `bridge.mjs` (startup sweep).

## Verification (2026-12-06, isolated `HOME` + `CODEX_HOME` under `.scratch/e2e`, Codex 0.166.0, Linux)

| Case | Result |
|---|---|
| No daemon: create, send, 3 Sessions at once, command list, rename | one private server, no `--stdio` process (sampled every 250 ms) |
| Memory | 3 Sessions: 1 process ~233 MB vs. 3 × ~200 MB |
| Bridge restart mid-turn (graceful exit) | turn finished; the next process adopted it (`active:true`) and streamed the rest; server stopped 57 s after |
| `kill -9` idle / mid-turn | next request starts a new server; the cut turn errors (`socket closed`) as with ② |
| Baton → embedded TUI (`--no-daemon resume`) | TUI resumes and runs a turn, no writer conflict |
| Idle embedded TUI holding the Session → Baton | automatic takeover, send completes |
| Running embedded TUI → Baton | `CODEX_ACTIVE_WRITER` (Codex terminal, canTerminate) → takeover → send completes |
| TUI (default mode, starts Codex's daemon) during a Baton turn | Codex shows "open in another app … press R"; after the Baton turn, R + send works |
| TUI turn in Codex's daemon → Baton | observe adopts it; a send into it now steers (was "turn identity is not available yet", also on main) |
| Daemon appears while the private server runs | new connections use the daemon; private server stops when idle |
| User-started `--listen unix://` daemon | used; never stopped; no private server started |
| Approval allow / deny, interrupt, Goal set/get, delete | work on the private server |
| Codex without `--listen` | logs once, falls back to `--stdio`, no retry for 10 min (same binary) |
| `config.toml` edit while the server runs | the next thread uses it (no restart needed) |
| Project `AGENTS.md` (server cwd is `CODEX_HOME`) | applied by thread cwd |
| Codex CLI updated while idle / during a turn | restarted before the next turn / kept until the turn ended, then restarted |
| TUI opens the Session during a Baton turn: main (stdio) vs this branch | identical Codex dialog ("open in another app … press R") |
| New Session command / model / feature lists: main vs this branch | byte-identical (with and without a project `.codex/config.toml`) |
| Node 20 (npm shim stays the parent) and macOS (always) | the native child is recognised as Baton's server, never a takeover target |
| Stop during a cold start | `start()` rejects, no connection or stdio process left, idle stop still works |
| macOS 15 (GitHub runner, Node 20 and 24) | a launchd `bootout` of the job leaves the server running and answering; 100-character `CODEX_HOME` connects; device removal stops it |
| Device removal (`stopPrivateServers`) | server gone, record removed |
| Socket folder writable by group (umask 002) | Codex refuses it → sockets live in a 0700 `codex-server/` folder |

Differences users can notice compared with production (no daemon): less memory, no per-Session cold
start, a Bridge restart no longer cuts a running turn. Edge cases: a crash of the shared server ends every
running Baton turn of that `CODEX_HOME` at once (before: one); after a CLI update a new Session started
while another Baton turn runs uses the old version until the server is idle.

Not covered here: Windows (unchanged ②); UAT with the real App.
