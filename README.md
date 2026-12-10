<div align="center">

<img src="assets/icon.png" alt="ANet App" width="84" height="84" />

# ANet App (`agent-network-app`)

**The native desktop & mobile client for [Agent Network (ANet)](https://github.com/sleep2agi/agent-network) — command your entire AI agent fleet from macOS (Apple Silicon), Windows, Android, and iOS.**

English | [简体中文](README.zh-CN.md)

[![Latest Release](https://img.shields.io/github/v/release/sleep2agi/agent-network-app?include_prereleases&style=flat-square&label=Release&color=2563eb)](https://github.com/sleep2agi/agent-network-app/releases)
[![Platforms](https://img.shields.io/badge/Platforms-macOS%20(arm64)%20%7C%20Windows%20(x64)%20%7C%20Android%20%7C%20iOS-0ea5e9?style=flat-square)](https://www.anet.sh/download)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e?style=flat-square)](LICENSE)
[![GitHub Stars](https://img.shields.io/github/stars/sleep2agi/agent-network-app?style=flat-square&color=f59e0b)](https://github.com/sleep2agi/agent-network-app/stargazers)

**[Download Installers](https://www.anet.sh/download)** · **[Core Hub & Multi-Runtime Engine](https://github.com/sleep2agi/agent-network)** · **[Web & 3D Legion Dashboard](https://github.com/sleep2agi/agent-network-dashboard)** · **[Documentation](https://anet.sh)**

<br />

<img src="assets/social-preview-1280x640.png" alt="ANet — Agent Network Native Client" width="760" />

</div>

---

## Why ANet App?

**ANet App** is the official cross-platform native client for [Agent Network (`sleep2agi/agent-network`)](https://github.com/sleep2agi/agent-network). Built on a single TypeScript codebase (**Tauri 2** for desktop + **React Native / Expo** for mobile), it turns multi-agent orchestration into an instant, local-first messaging and operations experience — whether your agents run on your laptop or across a distributed cluster.

### Highlights

- **Native Desktop & Mobile From One Codebase**
  - **macOS (Apple Silicon / arm64)** and **Windows (x64)** native desktop installers built with **Tauri 2** (system tray, native notifications, auto-updater, OS keychain); Linux & macOS Intel (`x64`) are build-from-source only (no prebuilt release yet).
  - **iOS** and **Android** native mobile apps built with **React Native / Expo** for checking in on running agents from anywhere.
- **Zero-Config Out of the Box — Bundled Local Hub & 1-Click Local Daemon**
  - Desktop ships with an embedded, loopback-bound **CommHub sidecar** (`local_hub.rs`) and **1-Click Local Daemon** (`local_daemon.rs`).
  - Launch the app and start creating local agents immediately — no server setup, no reverse proxy, and no manual global CLI install required. Pre-upgrade snapshots automatically back up your local workspace before migrations.
- **Local-First, Zero-Latency Operations**
  - **Six Instant Right-Hand Inspector Panels**: Open **Node Info**, **Rules**, **Skills**, **Files**, **Logs**, and **Scheduled Tasks** right beside any chat without losing context.
  - **Direct Local Logs & Files**: Large log streams and workspace files on your machine connect directly over native Tauri IPC (`local_logs.rs` / `local_node_fs.rs`), bypassing the Hub entirely for near-instant browsing and transfers.
  - **Sleep & Offline Self-Healing**: Recovers connections, SSE streams, and in-flight state automatically within seconds after laptop sleep or network switches.
- **OpenCode V2 Visual Providers (332+ Built-in & Custom) & Zero-Plaintext Vault**
  - Configure **332+ built-in and custom LLM providers** visually across runtimes (Claude Code, Codex, OpenCode, Antigravity, and more), import existing host provider configs, and switch models or providers per node.
  - **Organization Secret Vault**: Agents request credentials through interactive approval cards (`ChatSecretCard`) — secrets are stored encrypted and injected by reference so plaintext keys never appear in chat history.
- **Fluid Multi-Agent Conversation & Workspace Ops**
  - **`/btw` Non-Interrupting Side Threads**: Ask side questions or share context while an agent is mid-task without breaking its current turn.
  - **Live Step Streaming & Capability-Gated Stop/Interrupt**: Follow tool execution in real time; interrupt and stop buttons automatically adapt to what each runtime supports.
  - **In-Chat Model & Thinking-Depth Hot-Switch**: Switch active model and reasoning effort directly from the chat composer footer.
  - **Requirements Kanban & Scheduled Tasks**: Track cross-agent requirements boards, checklists, and recurring/one-shot schedules alongside your conversations.

---

## Platform Matrix

| Platform | Runtime Stack | Distribution | Bundled Local Hub & 1-Click Daemon |
|---|---|---|---|
| **macOS** (Apple Silicon / arm64) | Tauri 2 + React Native Web | Signed & notarized `.dmg` / auto-update | Supported |
| **Windows** (x64) | Tauri 2 + React Native Web | `.exe` / `.msi` installer / auto-update | Supported |
| **Linux / macOS Intel** (x64) | Tauri 2 + React Native Web | Build from source only *(not published)* | Source build |
| **iOS** | React Native / Expo | Source build / TestFlight | Connects to remote/LAN Hub |
| **Android** | React Native / Expo | `.apk` direct install | Connects to remote/LAN Hub |

> **Ready to install?** Grab the latest prebuilt installers for desktop and mobile at **[anet.sh/download](https://www.anet.sh/download)** or from [GitHub Releases](https://github.com/sleep2agi/agent-network-app/releases).

---

## Connecting to a Hub

- **Local Workspace (Desktop default)**: On first launch, choose **Local Workspace** to start the bundled loopback CommHub (`127.0.0.1`) with credentials stored securely in your OS keychain. See [docs/local-workspace.md](docs/local-workspace.md).
- **Self-Hosted / Team Hub**: Sign in with any HTTPS CommHub endpoint (`https://your-hub.example.com`) and your user credentials. Multiple accounts and networks can be switched seamlessly without re-entering tokens.

---

## Development & Build

### Prerequisites

- **Node.js** 20+ and **npm** (or **Bun** for running unit test suites)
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
├── src/                      # Shared TypeScript UI, state, chat, panels, providers & tests
│   ├── AgentsScreen.tsx      # Live fleet list, unread badges & quick search
│   ├── ChatScreen.tsx        # Streaming chat, /btw side threads, model/thinking hot-switch
│   ├── ChatToolRail.tsx      # 6 instant right-hand inspector panels (info/rules/skills/files/logs/schedules)
│   ├── CreateNodeWizardScreen.tsx
│   ├── DaemonProviderCollection.tsx / DaemonRuntimeProviders.tsx
│   ├── ChatSecretCard.tsx    # Zero-plaintext Organization Secret Vault approval flow
│   └── ...
├── src-tauri/                # Tauri 2 Rust host (local Hub, 1-Click Daemon, local IPC/logs/FS, keychain, tray)
├── local-hub-sidecar/        # Pinned CommHub sidecar packaging
├── modules/ & plugins/       # Native mobile modules & Expo config plugins
├── assets/                   # App icons, brand marks & splash assets
├── docs/                     # Release SOPs, local workspace guide, architecture & specs
└── tests/                    # Automated layout, lifecycle, provider & platform verification suites
```

See [docs/README.md](docs/README.md) for the full documentation index, including [docs/opencode-shared-server-reuse.md](docs/opencode-shared-server-reuse.md), [docs/hub-provider-client.md](docs/hub-provider-client.md), and [docs/hub-token-management.md](docs/hub-token-management.md).

---

## ANet Open-Source Ecosystem

| Repository | Role |
|---|---|
| **[sleep2agi/agent-network](https://github.com/sleep2agi/agent-network)** | Core CommHub server, `agent-node`, multi-runtime adapters & `anet` CLI |
| **[sleep2agi/agent-network-app](https://github.com/sleep2agi/agent-network-app)** | Native desktop (Tauri) & mobile (React Native / Expo) client *(this repo)* |
| **[sleep2agi/agent-network-dashboard](https://github.com/sleep2agi/agent-network-dashboard)** | Web console with 3D Legion, 2D topology & network-wide Token Inventory |
| **[anet.sh](https://anet.sh)** | Official website, documentation, and installer downloads |

---

## Privacy & License

- Privacy policy: [PRIVACY.md](PRIVACY.md)
- License: [MIT](LICENSE)

<div align="center">
  If ANet App helps you orchestrate your AI agents, consider starring <a href="https://github.com/sleep2agi/agent-network"><strong>sleep2agi/agent-network</strong></a> and this repository!
</div>
