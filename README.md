<div align="center">

<img src="assets/icon.png" alt="ANet App" width="84" height="84" />

# ANet App (`agent-network-app`)

**The native desktop & mobile client for [Agent Network (ANet)](https://github.com/sleep2agi/agent-network) — Studio War Room, real-time voice calls, org OKR alignment, and local-first speed across macOS (Apple Silicon), Windows, Android, and iOS.**

English | [简体中文](README.zh-CN.md)

[![Latest Release](https://img.shields.io/github/v/release/sleep2agi/agent-network-app?include_prereleases&style=flat-square&label=Release&color=2563eb)](https://github.com/sleep2agi/agent-network-app/releases)
[![Platforms](https://img.shields.io/badge/Platforms-macOS%20(arm64)%20%7C%20Windows%20(x64)%20%7C%20Android%20%7C%20iOS-0ea5e9?style=flat-square)](https://www.anet.sh/en/download)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e?style=flat-square)](LICENSE)
[![GitHub Stars](https://img.shields.io/github/stars/sleep2agi/agent-network-app?style=flat-square&color=f59e0b)](https://github.com/sleep2agi/agent-network-app/stargazers)

**[Download Installers](https://www.anet.sh/en/download)** · **[Core Hub & Multi-Runtime Engine](https://github.com/sleep2agi/agent-network)** · **[Web & 3D Legion Dashboard](https://github.com/sleep2agi/agent-network-dashboard)** · **[Documentation](https://www.anet.sh/en/guide/getting-started)** · **[Enterprise Self-Hosting](https://www.anet.sh/en/enterprise)**

<br />

<img src="assets/social-preview-1280x640.png" alt="ANet — Agent Network Native Client" width="760" />

</div>

---

## Why ANet App?

**ANet App** is the official cross-platform native client for [Agent Network (`sleep2agi/agent-network`)](https://github.com/sleep2agi/agent-network). Built on a single TypeScript codebase (**Tauri 2** for desktop + **React Native / Expo** for mobile), it turns multi-agent orchestration into an instant, local-first command center — from a panoramic war room and live voice calls to org-wide OKR alignment and zero-cloud local file transfers.

### Highlights

- **Studio War Room (`StudioScreen`)**
  - Command **500+ digital teammates** across a panoramic star-map, org-chart hierarchy, and real-time collaboration pulse flow.
  - Monitor live activity and dispatch tasks inline from the right-hand HUD, track execution on the bottom project board, toggle Chrome-style **`F11` / `⌃⌘F` borderless immersive fullscreen**, and enjoy desktop-class integrated layouts on **unfolded foldables and widescreen tablets**.
- **Real-Time Two-Way Voice Call & In-Call Dispatch (`AgentCall`)**
  - Start a real-time two-way voice call with any agent, complete with **streaming live transcripts** and **barge-in interruption** at any moment.
  - Make decisions mid-call and dispatch tasks directly on the spot — structured task receipts land right back in the original chat thread.
- **Org Recent Goals & Human Member OKRs (`OrgGoalCard` / `UserGoalOkrEditor`)**
  - Keep every team aligned with a permanent **Recent Goal** banner card at the top of the **Organization** view — featuring automatic parent-goal inheritance, expandable Markdown focus notes, one-click sync to online agents in the department, and quick left-sidebar right-click / long-press editing.
  - Pair organizational goals with dual quick-entry **human member OKRs** right inside **Settings → Account** and **Organization → Members**.
- **Local-First Zero-Cloud Speed**
  - **`0600` Private Local IPC (`local_ipc.rs`)**: Same-machine desktop sessions stream real-time thinking steps and direct local chat over OS-protected local IPC with near-zero latency.
  - **Direct Local Logs & `>12 MB` Large Files (`local_logs.rs` / `local_node_fs.rs`)**: Browse huge logs directly, transfer and open **`>12 MB` files** locally both ways with zero Hub/S3 hop (plus one-click reveal in folder), and stream large attachments over **Tauri Raw IPC without OOM**.
  - **Zero-Bloat Native HTML Preview & Cache-Aware Token Ring**: Render HTML deliverables safely inside a native WebKit sandbox (`HtmlPreviewView`) with zero bundle bloat, and inspect **cache-hit-aware 3-segment Token usage rings** alongside multi-dimensional cost breakdowns (`TokenUsageCard`).
  - **Six Instant Right-Hand Inspector Panels & Sleep Self-Healing**: Open **Node Info**, **Rules**, **Skills**, **Files**, **Logs**, and **Scheduled Tasks** beside any chat without losing context; connections, SSE streams, and in-flight state self-heal within seconds after lid-sleep or network switches.
- **Zero-Config Desktop Launch — Bundled Local Hub & 1-Click Local Daemon**
  - Desktop ships with an embedded, loopback-bound **CommHub sidecar** (`local_hub.rs`) and **1-Click Local Daemon** (`local_daemon.rs`) — start creating local agents immediately with no server setup, reverse proxy, or manual global CLI install. Pre-upgrade snapshots automatically back up your local workspace before migrations.
- **OpenCode V2 Visual Providers (332+ Built-in & Custom) & Zero-Plaintext Vault**
  - Configure **332+ built-in and custom LLM providers** visually across runtimes (Claude Code, Codex, OpenCode, Antigravity, Grok, and more), import existing host provider configs, and switch models or providers per node.
  - **Organization Secret Vault (`ChatSecretCard`)**: Agents request credentials through interactive approval cards — secrets stay encrypted and are injected by reference so plaintext keys never appear in chat history.
- **Fluid Multi-Agent Conversation & Workspace Ops**
  - **`/btw` Non-Interrupting Side Threads**, **live step streaming**, **capability-gated stop/interrupt**, **in-chat model & thinking-depth hot-switch**, plus built-in **Requirements Kanban** and **Scheduled Tasks** right alongside your conversations.

---

## Platform Matrix

| Platform | Runtime Stack | Distribution | Bundled Local Hub & 1-Click Daemon |
|---|---|---|---|
| **macOS** (Apple Silicon / arm64) | Tauri 2 + React Native Web | Signed & notarized `.dmg` / auto-update | Supported |
| **Windows** (x64) | Tauri 2 + React Native Web | `.exe` / `.msi` installer / auto-update | Supported |
| **Linux / macOS Intel** (x64) | Tauri 2 + React Native Web | Build from source only *(not published)* | Source build |
| **iOS** | React Native / Expo | Source build / TestFlight | Connects to remote/LAN Hub |
| **Android** *(incl. foldables & tablets)* | React Native / Expo | `.apk` direct install | Connects to remote/LAN Hub |

> **Ready to install?** Grab the latest prebuilt installers for desktop and mobile at **[anet.sh/en/download](https://www.anet.sh/en/download)** or from [GitHub Releases](https://github.com/sleep2agi/agent-network-app/releases).

---

## Connecting to a Hub

- **Local Workspace (Desktop default)**: On first launch, choose **Local Workspace** to start the bundled loopback CommHub (`127.0.0.1`) with credentials stored securely in your OS keychain. See [docs/local-workspace.md](docs/local-workspace.md).
- **Self-Hosted / Team Hub**: Sign in with any HTTPS CommHub endpoint (`https://your-hub.example.com`) and your user credentials. Multiple accounts and networks can be switched seamlessly without re-entering tokens.

---

## Development & Build

### Prerequisites

- **Node.js** 20+ and **npm** (plus **Bun** for running unit test suites)
- **Rust toolchain** (for Tauri desktop builds)
- **Xcode** (macOS/iOS) or **JDK 17 + Android SDK API 35** (Android)

### Local Development

```bash
git clone https://github.com/sleep2agi/agent-network-app.git
cd agent-network-app
npm ci

# Typecheck & unit tests
npm run typecheck
npm test

# Start Expo dev server (mobile / web)
npm start
npm run web
```

### Desktop Builds (Tauri 2)

```bash
# Bundle the local CommHub sidecar (when building with local workspace support)
npm run build:local-hub-sidecar

# Run or build Tauri desktop app
npx tauri dev
npx tauri build
```

Release signing, notarization, and acceptance gates are documented in [docs/desktop-release-sop.md](docs/desktop-release-sop.md).

### Mobile Builds (Android / iOS)

```bash
# Android local release APK (arm64-v8a)
npx expo prebuild --platform android --no-install
cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
```

For headless iOS IPA / TestFlight / App Store builds, see [docs/ios-release-runbook.md](docs/ios-release-runbook.md).

---

## Repository Structure

```text
agent-network-app/
├── App.tsx                   # Application entry & root navigation shell
├── src/                      # Shared TypeScript UI, state, chat, studio, voice, OKR & tests
│   ├── StudioScreen.tsx      # Panoramic Studio War Room (500+ agents, pulse flow, F11 fullscreen, foldable/tablet layout)
│   ├── AgentCall.tsx         # Real-time two-way voice call, streaming transcripts & in-call dispatch
│   ├── AgentsScreen.tsx      # Live fleet list, unread badges & quick search
│   ├── ChatScreen.tsx        # Streaming chat, /btw side threads, model/thinking hot-switch
│   ├── ChatToolRail.tsx      # 6 instant right-hand inspector panels (info/rules/skills/files/logs/schedules)
│   ├── OrgGoalCard.tsx       # Org/department recent goals banner, ancestor inheritance & agent sync
│   ├── UserGoalOkrEditor.tsx # Human member OKR editor (Settings -> Account & Org -> Members)
│   ├── HtmlPreviewView.tsx   # Zero-bloat native WebKit sandboxed HTML preview
│   ├── TokenUsageCard.tsx    # Cache-aware 3-segment Token ring & multi-dimensional cost breakdown
│   ├── CreateNodeWizardScreen.tsx
│   ├── DaemonProviderCollection.tsx / DaemonRuntimeProviders.tsx
│   ├── ChatSecretCard.tsx    # Zero-plaintext Organization Secret Vault approval flow
│   └── ...
├── src-tauri/                # Tauri 2 Rust host (local Hub, 1-Click Daemon, 0600 local IPC, Raw IPC, local logs/FS, keychain, tray)
├── local-hub-sidecar/        # Pinned CommHub sidecar packaging
├── modules/ & plugins/       # Native mobile modules & Expo config plugins
├── assets/                   # App icons, brand marks & splash assets
├── docs/                     # Release SOPs, local workspace guide, architecture & specs
└── tests/                    # Automated layout, lifecycle, provider & platform verification suites
```

See [docs/README.md](docs/README.md) for the full documentation index, including [docs/opencode-shared-server-reuse.md](docs/opencode-shared-server-reuse.md), [docs/hub-provider-client.md](docs/hub-provider-client.md), and [docs/hub-token-management.md](docs/hub-token-management.md).

---

## ANet Open-Source Ecosystem

| Repository / Link | Role |
|---|---|
| **[sleep2agi/agent-network](https://github.com/sleep2agi/agent-network)** | Core CommHub server, `agent-node`, multi-runtime adapters & `anet` CLI |
| **[sleep2agi/agent-network-app](https://github.com/sleep2agi/agent-network-app)** | Native desktop (Tauri) & mobile (React Native / Expo) client *(this repo)* |
| **[sleep2agi/agent-network-dashboard](https://github.com/sleep2agi/agent-network-dashboard)** | Web console with 3D Legion, 2D topology & network-wide Token Inventory |
| **[anet.sh/en/download](https://www.anet.sh/en/download)** | Official website, documentation, and installer downloads |
| **[anet.sh/en/enterprise](https://www.anet.sh/en/enterprise)** | Enterprise self-hosting, security governance & rollout consulting |

---

## Privacy & License

- Privacy policy: [PRIVACY.md](PRIVACY.md)
- License: [MIT](LICENSE)

<div align="center">
  If ANet App helps you orchestrate your AI agents, consider starring <a href="https://github.com/sleep2agi/agent-network"><strong>sleep2agi/agent-network</strong></a> and this repository!
</div>
