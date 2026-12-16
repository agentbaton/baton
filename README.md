<h1 align="center"><picture><source media="(max-width: 600px)" srcset="docs/assets/logo.svg" width="72" height="72"><img src="docs/assets/logo.svg" width="96" height="96" alt=""></picture><br>Baton</h1>
<p align="center"><b>English</b> · <a href="README.zh-CN.md">中文</a> · <a href="README.es-ES.md">Español</a></p>
<p align="center">Pick up your coding-agent tasks on your phone, right where you left off on your computer.</p>

https://github.com/user-attachments/assets/50b82f39-cb9b-46d1-8744-2f7634f6034a

Baton provides non-intrusive, real-time streaming and rendering of your coding-agent sessions across your devices. Everything is end-to-end encrypted and your conversations stay on your own computer.

<p align="center">
  <picture><source media="(max-width: 600px)" srcset="docs/assets/agents/works-with-mobile.svg" width="460"><img src="docs/assets/agents/works-with.svg" width="100%" alt="Works with Claude Code, Codex, DeepSeek Harness, Kiro, Antigravity, Pi, OpenCode, Hermes and Grok Build"></picture>
</p>


## Quick Start

### Option A: Baton-hosted relay

#### 1. Install Bridge on your computer

```bash
curl -fsSL https://agentbaton.app/install | bash
```

<details>
<summary>Windows</summary>

In PowerShell, using **Run as administrator**:

```powershell
irm https://agentbaton.app/install.ps1 | iex
```

</details>

#### 2. Get the App and connect

<!-- One line, no spaces: cards and gap images add up to the full width (first card at the left edge, last at the right). -->
<p align="center"><a href="https://apps.apple.com/app/id6801868004"><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/ios.svg?v=a2e0562c" width="31%"><img src="docs/assets/downloads/ios.svg?v=a2e0562c" width="15%" alt="iOS: App Store"></picture></a><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/gap.svg" width="3.45%"><img src="docs/assets/downloads/gap.svg" width="1.98%" alt=""></picture><a href="https://dl.agentbaton.app/Baton.apk"><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/android.svg?v=a2e0562c" width="31%"><img src="docs/assets/downloads/android.svg?v=a2e0562c" width="15%" alt="Android: Baton.apk"></picture></a><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/gap.svg" width="3.45%"><img src="docs/assets/downloads/gap.svg" width="1.98%" alt=""></picture><a href="harmony/README.md"><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/harmonyos-en.svg?v=a2e0562c" width="31%"><img src="docs/assets/downloads/harmonyos-en.svg?v=a2e0562c" width="15%" alt="HarmonyOS: Build guide"></picture></a><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/gap.svg" width="0%"><img src="docs/assets/downloads/gap.svg" width="1.98%" alt=""></picture><a href="https://dl.agentbaton.app/Baton.dmg"><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/macos.svg?v=a2e0562c" width="31%"><img src="docs/assets/downloads/macos.svg?v=a2e0562c" width="15%" alt="macOS: Baton.dmg"></picture></a><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/gap.svg" width="3.45%"><img src="docs/assets/downloads/gap.svg" width="1.98%" alt=""></picture><a href="https://dl.agentbaton.app/Baton.exe"><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/windows.svg?v=a2e0562c" width="31%"><img src="docs/assets/downloads/windows.svg?v=a2e0562c" width="15%" alt="Windows: Baton.exe"></picture></a><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/gap.svg" width="3.45%"><img src="docs/assets/downloads/gap.svg" width="1.98%" alt=""></picture><a href="https://dl.agentbaton.app/Baton.deb"><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/linux.svg?v=a2e0562c" width="31%"><img src="docs/assets/downloads/linux.svg?v=a2e0562c" width="15%" alt="Linux: Baton.deb"></picture></a></p>

Scan the QR code shown by Bridge, or paste its **Start URL**.

### Option B: Self-hosted relay on AWS

<details>
<summary>Deployment steps</summary>

**1. Deploy Server**

Requires [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) with permissions to create CloudFormation stacks, plus `git`, `zip` and `openssl`.

```bash
curl -fsSL https://raw.githubusercontent.com/agentbaton/baton/main/server/install.sh | bash
```

Takes ~6-8 minutes. Prints a **Start URL** (and a QR code when Node.js is installed) on success. Supports `--region`, `--stack`, `--profile` options (pass after `bash -s --`).

**2. Install Bridge**

1. Open the **Start URL** in your browser (this is also the web viewer)
2. Copy the one-line **Install bridge** command from the Setup page
3. Run it on the computer where you use your coding agent.

On native Windows, run the install command in PowerShell using **Run as administrator**.

Then get the App above and scan the QR code or input the Start URL.

</details>

---

## How Baton compares

<p align="center">
  <picture><source media="(max-width: 600px)" srcset="docs/assets/compare/compare-en-mobile.svg" width="460"><img src="docs/assets/compare/compare-en.svg" width="100%" alt="Baton compared with Orca, t3code, Herdr, Paseo and Happy: Baton supports live session sync, auto-discovery of all sessions, phone ⇄ computer handoff, approvals on the phone, push notifications, file preview, localhost preview, end-to-end encryption and no sign-up; macOS installer 5.7 MB for Baton, 26.4–266 MB for the others"></picture>
</p>

Full comparison and the evidence for each cell at [agentbaton.app](https://agentbaton.app/#compare) (checked 2026-12).

---

## Features

### Core

- **Popular agents** — Claude Code, Codex, DeepSeek Harness, Antigravity, OpenCode, Hermes, Kiro, Pi and Grok Build, all in one list.
- **Two-way handoff** — sessions on your computer stream live to your phone, so you see at a glance which are running, which need you and which are done; sessions you start on your phone carry on at your computer.
- **Approvals on your phone** — approve or deny what an agent wants to do, answer its questions and confirm its plans without going back to your desk.
- **Alerts when done** — get a notification when a task finishes or needs you; tap to open that session.
- **Agents run agents** — let one agent hand a task to another, e.g. Claude Code writes the code and Codex reviews it, and the result comes back on its own.
- **Security first** — end-to-end encrypted; your conversations stay on your computer, and the relay forwards them without storing them or seeing their content.

### Developer tools

<p align="center">
  <picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/project-files.avif" width="48%"><img src="docs/assets/showcase/project-files.avif" alt="Project files" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/empty.svg" width="2%" height="0"><img src="docs/assets/showcase/empty.svg" alt="" width="1%" height="0"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/git.avif" width="48%"><img src="docs/assets/showcase/git.avif" alt="Git changes" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/tools-mobile.svg" width="100%"><img src="docs/assets/showcase/empty.svg" alt="" width="1%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/terminal.avif" width="48%"><img src="docs/assets/showcase/terminal.avif" alt="Mobile terminal" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/empty.svg" width="2%" height="0"><img src="docs/assets/showcase/empty.svg" alt="" width="1%" height="0"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/remote-preview.avif" width="48%"><img src="docs/assets/showcase/remote-preview.avif" alt="Remote preview" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/tools-mobile-second.svg"><img src="docs/assets/showcase/tools-desktop.svg" alt="" width="100%"></picture>
</p>

- **Project files** — browse source on your phone, download or share files, and send files to your computer.
- **Git** — see what changed, stage, commit and push, and browse branch history.
- **Terminals** — run commands right from your phone. Up to five per project, the same terminal on phone and computer, with a mobile keybar.
- **Localhost previews** — open pages running on your computer, such as `localhost:3000`, on your phone, with no SSH, port forwarding or public exposure.

### Rich rendering

<p align="center">
  <picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/permissions.avif" width="48%"><img src="docs/assets/showcase/permissions.avif" alt="Permission approvals" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/empty.svg" width="2%" height="0"><img src="docs/assets/showcase/empty.svg" alt="" width="1%" height="0"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/mermaid.avif" width="48%"><img src="docs/assets/showcase/mermaid.avif" alt="Mermaid diagrams" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/rendering-mobile.svg" width="100%"><img src="docs/assets/showcase/empty.svg" alt="" width="1%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/inline-html.avif" width="48%"><img src="docs/assets/showcase/inline-html.avif" alt="Inline HTML preview" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/empty.svg" width="2%" height="0"><img src="docs/assets/showcase/empty.svg" alt="" width="1%" height="0"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/file-preview.avif" width="48%"><img src="docs/assets/showcase/file-preview.avif" alt="File preview" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/rendering-mobile-second.svg"><img src="docs/assets/showcase/rendering-desktop.svg" alt="" width="100%"></picture>
</p>

- **Every step in view** — see which tools the agent called and what came back; long output opens on tap.
- **Diffs, diagrams and math** — code diffs, Mermaid diagrams and LaTeX render as they stream; copy them or save them as images.
- **Web pages that work in chat** — HTML the agent writes is interactive right in the conversation and opens full screen.
- **File previews** — Markdown, HTML, PDF, Office, images and video open right on your phone.

### Fast, stable, lightweight

- **Opens instantly** — lists and history show at once; replies and thinking appear as they are generated.
- **Nothing lost on a bad network** — with patchy signal on the subway, or after switching away and back, messages stay complete and unsent ones go out on their own.
- **Small Apps** — the macOS installer is about 6 MB; Apps for phones, computers and HarmonyOS.
- **Set up once** — Bridge starts with macOS, Linux and Windows, updates itself, and connects several computers to one account.
- **Big screens and multitasking** — on computers, iPads and foldables, Terminal, Files and Git sit beside the chat; tabs on macOS; light and dark themes and adjustable font size.

### More

- **Slash commands and Skills** — type `/` to complete each agent's commands, Skills and saved prompts.
- **Subagents and background agents** — subagents sit under their main session with live progress; start and follow Claude background agents from your phone.
- **Files, images and voice** — attach files and images, dictate on iOS; unsent messages and attachments are kept as drafts. While your Bridge is online, it saves staged images so you can send them later.
- **Claude usage** — rate limits, token usage and usage per model.
- **Nine languages** — English, 简体中文, 繁體中文, 日本語, 한국어, Español, Português (Brasil), Deutsch and Français; follows the system language, or pick one in Settings.

---

## Architecture

<p align="center">
  <picture><source media="(max-width: 600px)" srcset="docs/assets/architecture-mobile.svg" width="460"><img src="docs/assets/architecture.svg" width="100%" alt="Bridge (local hosts) ⇄ WS ⇄ Relay (API Gateway + Lambda) ⇄ WS ⇄ App/Web (phone/desktop)"></picture>
</p>

- **Bridge** runs on your computer: it reads each agent's sessions and carries out messages, approvals, files, Git and terminals for you.
- **Relay** only forwards encrypted messages between your devices; apart from account and device records it stores nothing, and files only pass through it.
- **App/Web** shows your sessions, sends your actions, and keeps a local cache so it opens faster next time.

---

## Why Baton?

Named after both a relay baton and a conductor's baton, Baton lets you pick up work on another device and direct your agents remotely.

---

## Uninstall

### Hosted relay

- **Move a computer to another account**: run `baton leave` on it (or `~/.baton-bridge/baton leave`).
- **Remove a computer**: long-press it on the App's home page and choose **Remove**; its Bridge stops and turns off autostart.
- **Delete the account**: **Settings** → **Delete account**.

### Self-hosted relay

Remove every computer, then delete the CloudFormation stack.

To delete Bridge's files as well, see the [uninstall guide](scripts/uninstall/README.md).

---

## License

MIT
