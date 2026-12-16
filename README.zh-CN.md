<h1 align="center"><picture><source media="(max-width: 600px)" srcset="docs/assets/logo.svg" width="72" height="72"><img src="docs/assets/logo.svg" width="96" height="96" alt=""></picture><br>Baton</h1>
<p align="center"><a href="README.md">English</a> · <b>中文</b> · <a href="README.es-ES.md">Español</a></p>
<p align="center">在手机上接着处理电脑上的编程 Agent 任务，无缝延续工作进度。</p>

https://github.com/user-attachments/assets/8971e00a-7ca8-4ce2-b6c6-55fc9a8447bd

Baton 以无侵入的方式，在多个设备上实时同步和渲染你的编程 Agent Session。所有内容均端到端加密，对话始终保存在你自己的电脑上。

<p align="center">
  <picture><source media="(max-width: 600px)" srcset="docs/assets/agents/works-with-mobile.svg" width="460"><img src="docs/assets/agents/works-with.svg" width="100%" alt="Works with Claude Code, Codex, DeepSeek Harness, Kiro, Antigravity, Pi, OpenCode, Hermes and Grok Build"></picture>
</p>


## 快速开始

### 方案 A：Baton 官方中继

#### 1. 在电脑上安装 Bridge

```bash
curl -fsSL https://agentbaton.app/install | bash
```

<details>
<summary>Windows</summary>

以**管理员身份运行** PowerShell，然后执行：

```powershell
irm https://agentbaton.app/install.ps1 | iex
```

</details>

#### 2. 下载 App 并连接

<!-- One line, no spaces: cards and gap images add up to the full width (first card at the left edge, last at the right). -->
<p align="center"><a href="https://apps.apple.com/app/id6801868004"><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/ios.svg?v=a2e0562c" width="31%"><img src="docs/assets/downloads/ios.svg?v=a2e0562c" width="15%" alt="iOS：App Store"></picture></a><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/gap.svg" width="3.45%"><img src="docs/assets/downloads/gap.svg" width="1.98%" alt=""></picture><a href="https://dl.agentbaton.app/Baton.apk"><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/android.svg?v=a2e0562c" width="31%"><img src="docs/assets/downloads/android.svg?v=a2e0562c" width="15%" alt="Android：Baton.apk"></picture></a><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/gap.svg" width="3.45%"><img src="docs/assets/downloads/gap.svg" width="1.98%" alt=""></picture><a href="harmony/README.zh-CN.md"><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/harmonyos-zh.svg?v=a2e0562c" width="31%"><img src="docs/assets/downloads/harmonyos-zh.svg?v=a2e0562c" width="15%" alt="HarmonyOS：构建与安装"></picture></a><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/gap.svg" width="0%"><img src="docs/assets/downloads/gap.svg" width="1.98%" alt=""></picture><a href="https://dl.agentbaton.app/Baton.dmg"><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/macos.svg?v=a2e0562c" width="31%"><img src="docs/assets/downloads/macos.svg?v=a2e0562c" width="15%" alt="macOS：Baton.dmg"></picture></a><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/gap.svg" width="3.45%"><img src="docs/assets/downloads/gap.svg" width="1.98%" alt=""></picture><a href="https://dl.agentbaton.app/Baton.exe"><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/windows.svg?v=a2e0562c" width="31%"><img src="docs/assets/downloads/windows.svg?v=a2e0562c" width="15%" alt="Windows：Baton.exe"></picture></a><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/gap.svg" width="3.45%"><img src="docs/assets/downloads/gap.svg" width="1.98%" alt=""></picture><a href="https://dl.agentbaton.app/Baton.deb"><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/linux.svg?v=a2e0562c" width="31%"><img src="docs/assets/downloads/linux.svg?v=a2e0562c" width="15%" alt="Linux：Baton.deb"></picture></a></p>

扫描 Bridge 显示的二维码，或粘贴 **Start URL** 连接。

### 方案 B：AWS 自建中继

<details>
<summary>查看部署步骤</summary>

**1. 部署服务器**

需要安装 [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html)，并具备创建 CloudFormation 堆栈的权限；另需 `git`、`zip` 和 `openssl`。

```bash
curl -fsSL https://raw.githubusercontent.com/agentbaton/baton/main/server/install.sh | bash
```

部署约需 6–8 分钟，成功后会输出 **Start URL**（装有 Node.js 时还会输出二维码）。支持 `--region`、`--stack`、`--profile` 选项（通过 `bash -s --` 传入）。

**2. 安装 Bridge**

1. 在浏览器中打开 **Start URL**（也可直接作为 Web 查看器使用）。
2. 在 Setup 页面复制 **Install bridge** 提供的一行安装命令。
3. 在你使用编程助手的电脑上执行该命令。

如果直接在 Windows 上安装，请以**管理员身份运行** PowerShell，再执行安装命令。

然后下载上方的 App，扫描二维码或输入 Start URL。

</details>

---

## 与同类工具对比

<p align="center">
  <picture><source media="(max-width: 600px)" srcset="docs/assets/compare/compare-zh-mobile.svg" width="460"><img src="docs/assets/compare/compare-zh.svg" width="100%" alt="Baton 与 Orca、t3code、Herdr、Paseo、Happy 对比：会话实时同步、自动发现所有会话、手机 ⇄ 电脑接力、手机审批、推送通知、文件预览、本地端口预览、端到端加密、免注册，Baton 全部支持；macOS 安装包 Baton 5.7 MB，其他为 26.4–266 MB"></picture>
</p>

完整对比及每项依据见 [agentbaton.app](https://agentbaton.app/#compare)（2026-12 核对）。

---

## 功能

### 核心功能

- **主流 Agent** — Claude Code、Codex、DeepSeek Harness、Antigravity、OpenCode、Hermes、Kiro、Pi、Grok Build，统一在一个列表里。
- **双向接力** — 电脑上的 Session 实时同步到手机，哪个在跑、哪个在等你、哪个已完成，一眼就能看到；在手机上开的 Session，回到电脑也能接着用。
- **手机上审批** — 批准或拒绝 Agent 的操作，回答它的提问，确认它的计划，不用回到电脑前。
- **完成就提醒** — 任务跑完或需要你处理时推送通知，点开直接进入那个 Session。
- **Agent 互相派活** — 让一个 Agent 把任务交给另一个，比如 Claude Code 写完后交给 Codex 审查，结果自动交回。
- **数据安全优先** — 端到端加密，对话只存在你的电脑上，中继只转发不保存，服务器看不到内容。

### 开发工具

<p align="center">
  <picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/project-files.avif" width="48%"><img src="docs/assets/showcase/project-files.avif" alt="项目文件" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/empty.svg" width="2%" height="0"><img src="docs/assets/showcase/empty.svg" alt="" width="1%" height="0"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/git.avif" width="48%"><img src="docs/assets/showcase/git.avif" alt="Git 变更" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/tools-mobile.svg" width="100%"><img src="docs/assets/showcase/empty.svg" alt="" width="1%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/terminal.avif" width="48%"><img src="docs/assets/showcase/terminal.avif" alt="移动端终端" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/empty.svg" width="2%" height="0"><img src="docs/assets/showcase/empty.svg" alt="" width="1%" height="0"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/remote-preview.avif" width="48%"><img src="docs/assets/showcase/remote-preview.avif" alt="远程预览" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/tools-mobile-second.svg"><img src="docs/assets/showcase/tools-desktop.svg" alt="" width="100%"></picture>
</p>

- **项目文件** — 在手机上翻看源码，下载或分享文件，也能把文件传到电脑上。
- **Git** — 看改了什么，暂存、提交、推送，翻看分支历史。
- **终端** — 在手机上直接敲命令。每个项目最多开 5 个终端，手机和电脑看到的是同一个，带手机快捷键栏。
- **本地网页预览** — 在手机上打开电脑上运行的 `localhost:3000` 等页面，无需 SSH、端口转发或暴露公网。

### 丰富的内容展示

<p align="center">
  <picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/permissions.avif" width="48%"><img src="docs/assets/showcase/permissions.avif" alt="权限审批" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/empty.svg" width="2%" height="0"><img src="docs/assets/showcase/empty.svg" alt="" width="1%" height="0"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/mermaid.avif" width="48%"><img src="docs/assets/showcase/mermaid.avif" alt="Mermaid 图表" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/rendering-mobile.svg" width="100%"><img src="docs/assets/showcase/empty.svg" alt="" width="1%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/inline-html.avif" width="48%"><img src="docs/assets/showcase/inline-html.avif" alt="内嵌 HTML 预览" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/empty.svg" width="2%" height="0"><img src="docs/assets/showcase/empty.svg" alt="" width="1%" height="0"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/file-preview.avif" width="48%"><img src="docs/assets/showcase/file-preview.avif" alt="文件预览" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/rendering-mobile-second.svg"><img src="docs/assets/showcase/rendering-desktop.svg" alt="" width="100%"></picture>
</p>

- **看清每一步** — Agent 调用了哪些工具、得到什么结果，一目了然，长输出点开再看。
- **代码改动、图表和公式** — 代码差异、Mermaid 图、LaTeX 公式边生成边显示，可以复制或保存为图片。
- **对话里的网页直接能用** — Agent 写的 HTML 在对话里就能交互，也可以全屏查看。
- **文件预览** — Markdown、HTML、PDF、Office、图片、视频，在手机上直接打开。

### 快速、稳定、轻量

- **打开就能看** — 列表和历史记录立即显示，回复和思考过程边生成边显示。
- **网络差也不丢消息** — 在地铁里信号时断时续，或者 App 切到后台再回来，消息都完整，没发出去的会自动补发。
- **小巧的 App** — macOS 安装包约 6 MB，手机、电脑、鸿蒙都能用。
- **装好就不用管** — Bridge 在 macOS、Linux、Windows 上开机常驻、自动更新，多台电脑可以连到同一个账户。
- **适配大屏和多任务** — 在电脑、iPad 和折叠屏上，终端、文件、Git 并排显示在对话旁边；macOS 上可以开多个标签页；支持浅色、深色主题，字号可调。

### 更多功能

- **斜杠命令与 Skills** — 输入 `/` 补全各 Agent 的命令、Skills 和常用提示词。
- **子代理和后台代理** — 子代理归在主 Session 下，实时看到进度；Claude 后台代理也能在手机上启动和跟进。
- **发文件、图片和语音** — 可以附加文件和图片，iOS 上可以语音输入；没发出的消息和附件自动保存为草稿。Bridge 在线时会先保存你选好的图片，晚点发送也能用。
- **Claude 用量** — 查看速率限制、Token 用量和各模型的使用情况。
- **九种语言** — English、简体中文、繁體中文、日本語、한국어、Español、Português (Brasil)、Deutsch 和 Français；默认跟随系统语言，也可以在设置里切换。

---

## 架构

<p align="center">
  <picture><source media="(max-width: 600px)" srcset="docs/assets/architecture-mobile.svg" width="460"><img src="docs/assets/architecture.svg" width="100%" alt="Bridge (local hosts) ⇄ WS ⇄ Relay (API Gateway + Lambda) ⇄ WS ⇄ App/Web (phone/desktop)"></picture>
</p>

- **Bridge** 运行在你的电脑上，读取各 Agent 的会话，替你执行发消息、审批、文件、Git 和终端操作。
- **Relay（中继）** 只在你的设备之间转发加密消息，除了账户和设备记录不保存任何内容，文件也只是临时中转。
- **App/Web** 显示会话、发送你的操作，并在本地缓存，下次打开更快。

---

## 为什么叫 Baton？

Baton 既是接力棒，也是指挥棒：你可以在另一台设备上接着工作，也可以远程指挥你的代理。

---

## 卸载

### 托管中继

- **把电脑换到另一个账户**：在这台电脑上运行 `baton leave`（或 `~/.baton-bridge/baton leave`）。
- **移除一台电脑**：在 App 首页长按这台电脑，选择 **Remove**；它的 Bridge 会停止运行并关闭开机自启。
- **删除账户**：**Settings** → **Delete account**。

### 自建中继

先移除所有电脑，再删除 CloudFormation 堆栈。

如需同时删除 Bridge 的文件，参见[卸载指南](scripts/uninstall/README.md)。

---

## 许可证

MIT
