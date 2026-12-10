<div align="center">

<img src="assets/icon.png" alt="ANet App" width="84" height="84" />

# ANet App (`agent-network-app`)

**[Agent Network (ANet)](https://github.com/sleep2agi/agent-network) 官方全端原生客户端 —— 用 macOS（Apple Silicon）、Windows、Android 与 iOS 随时随地指挥你的 AI Agent 军团。**

[English](README.md) | 简体中文

[![Latest Release](https://img.shields.io/github/v/release/sleep2agi/agent-network-app?include_prereleases&style=flat-square&label=Release&color=2563eb)](https://github.com/sleep2agi/agent-network-app/releases)
[![Platforms](https://img.shields.io/badge/Platforms-macOS%20(arm64)%20%7C%20Windows%20(x64)%20%7C%20Android%20%7C%20iOS-0ea5e9?style=flat-square)](https://www.anet.sh/download)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e?style=flat-square)](LICENSE)
[![GitHub Stars](https://img.shields.io/github/stars/sleep2agi/agent-network-app?style=flat-square&color=f59e0b)](https://github.com/sleep2agi/agent-network-app/stargazers)

**[下载安装包](https://www.anet.sh/download)** · **[核心枢纽与多运行时主仓](https://github.com/sleep2agi/agent-network)** · **[Web 与 3D 军团大屏](https://github.com/sleep2agi/agent-network-dashboard)** · **[官方文档](https://anet.sh)**

<br />

<img src="assets/social-preview-1280x640.png" alt="ANet — Agent Network 全端原生客户端" width="760" />

</div>

---

## 为什么选择 ANet App？

**ANet App** 是 [Agent Network (`sleep2agi/agent-network`)](https://github.com/sleep2agi/agent-network) 的官方跨平台原生客户端。基于同一套 TypeScript 代码库（桌面端 **Tauri 2** + 移动端 **React Native / Expo**），把多 Agent 编排打造成即时通信般丝滑、本地优先的协作与运维工作台——无论是本机单机使用，还是跨多台服务器组建 Agent 网络，都能即开即用。

### 核心能力亮点（`v0.2.681`）

- **全端原生覆盖，一套代码多端交付**
  - **macOS（Apple Silicon / arm64）** 与 **Windows（x64）** 桌面端基于 **Tauri 2** 构建并提供官方安装包（原生系统托盘、系统通知、静默自动更新与系统钥匙串存储）；Linux 与 macOS Intel（`x64`）目前仅支持源码构建，暂无预构建发布包。
  - **iOS** 与 **Android** 移动端基于 **React Native / Expo** 构建，外出也能随时收发任务、审阅结果与查看进度。
- **开箱即用零配置 —— 内置本地 Hub + 一键 Local Daemon**
  - 桌面端内置钉住版本的本地 **CommHub Sidecar**（`local_hub.rs`）与 **一键 Local Daemon**（`local_daemon.rs`）。
  - 无需自建远程服务器、无需配置反向代理、无需手工安装全局 CLI，首次打开即可在本地回环（`127.0.0.1`）创建并运行 Agent；版本升级前自动备份本地数据目录。
- **Local-First 极速体验**
  - **右侧六大面板秒开**：在任意对话右侧一键展开 **节点信息、规则、技能、文件、日志、定时任务** 六大检查面板（`ChatToolRail`），不中断当前会话上下文。
  - **本机日志与文件零 Hub 直连**：本机海量日志流与工作区文件通过 Tauri 原生 IPC（`local_logs.rs` / `local_node_fs.rs`）直连读写，零 Hub 中转延迟。
  - **断网 / 休眠秒级自愈**：电脑合盖休眠、切网或瞬断后自动重连 SSE 并恢复在途状态。
- **OpenCode V2 332+ Providers 可视化配置 & 组织密钥金库 Vault**
  - 支持 **332+ 内置与自定义 LLM Providers** 可视化配置与管理，支持收编主机已有配置、按节点快速切换 Provider 与模型（覆盖 Claude Code、Codex、OpenCode、Antigravity 等多运行时）。
  - **组织密钥金库（Vault）零明文引用**：Agent 通过交互式安全卡片（`ChatSecretCard`）申请密钥授权，凭据加密托管并按引用注入，聊天记录中绝不出现明文 Key。
- **丝滑的多 Agent 对话与协同运维**
  - **`/btw` 无打断插话**：在 Agent 正在执行长任务时发起旁路追问或补充上下文，不打断主轮次推理。
  - **实时步骤流 & 按能力门控的打断/停止**：实时流式呈现工具调用与推理步骤，停止/打断按钮严格按节点运行时实际能力门控。
  - **对话底部模型与思考深度热切**：在输入框底部一键切换当前模型与思考/推理深度（`ComposerModelPalette`）。
  - **需求看板与定时任务管理**：在客户端内直接管理多 Agent 需求看板、Checklist 以及周期/一次性定时任务。

---

## 全端支持矩阵

| 平台 | 技术栈 | 分发方式 | 内置本地 Hub & 一键 Daemon |
|---|---|---|---|
| **macOS**（Apple Silicon / arm64） | Tauri 2 + React Native Web | 签名公证 `.dmg` / 自动更新 | 支持 |
| **Windows**（x64） | Tauri 2 + React Native Web | `.exe` / `.msi` 安装包 / 自动更新 | 支持 |
| **Linux / macOS Intel**（x64） | Tauri 2 + React Native Web | 仅支持源码构建（未发布安装包） | 源码构建 |
| **iOS** | React Native / Expo | TestFlight / App Store 构建 | 连接远程 / 局域网 Hub |
| **Android** | React Native / Expo | `.apk` 直装包 | 连接远程 / 局域网 Hub |

> **立即体验**：前往 **[anet.sh/download](https://www.anet.sh/download)** 或 [GitHub Releases](https://github.com/sleep2agi/agent-network-app/releases) 下载对应平台最新安装包。

---

## 连接方式

- **本地工作区（桌面端默认）**：首次启动选择「本地工作区」，即可拉起绑定 `127.0.0.1` 的内置 CommHub，凭据安全写入操作系统凭据库。详见 [docs/local-workspace.md](docs/local-workspace.md)。
- **连接自建 / 团队 Hub**：输入 HTTPS 地址（`https://your-hub.example.com`）与账号密码登录；支持多账号与多网络快速切换。

---

## 开发与构建指南

### 环境依赖

- **Node.js** 20+ 与 **npm**（单测运行需要 **Bun**）
- **Rust 工具链**（构建 Tauri 桌面端）
- **Xcode**（iOS 构建）或 **JDK 17 + Android SDK API 35**（Android 本地构建）

### 本地开发与校验

```bash
git clone https://github.com/sleep2agi/agent-network-app.git
cd agent-network-app
npm ci

# 类型检查与单元测试
npm run typecheck
npm test

# 启动 Expo 开发服务（移动 / Web）
npm start
npm run web
```

### 桌面端构建（Tauri 2）

```bash
# 打包内置本地 CommHub Sidecar
npm run build:local-hub-sidecar

# 启动桌面开发或打包发布
npx tauri dev
npx tauri build
```

桌面端签名、公证与发布门禁详见 [docs/desktop-release-sop.md](docs/desktop-release-sop.md)。

### 移动端构建（Android / iOS）

```bash
# Android 本地构建 arm64-v8a Release APK
npx expo prebuild --platform android --no-install
cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
```

iOS 无 GUI 的 IPA / TestFlight / App Store 流程详见 [docs/ios-release-runbook.md](docs/ios-release-runbook.md)。

---

## 仓库目录结构

```text
agent-network-app/
├── App.tsx                   # 应用入口与根导航壳
├── src/                      # 跨端共享 TypeScript UI、状态、对话、面板、Provider 与单测
│   ├── AgentsScreen.tsx      # 实时 Agent 舰队列表、未读角标与检索
│   ├── ChatScreen.tsx        # 流式对话、/btw 旁路插话、底部模型与思考深度热切
│   ├── ChatToolRail.tsx      # 右侧六大检查面板（节点信息/规则/技能/文件/日志/定时任务）
│   ├── CreateNodeWizardScreen.tsx
│   ├── DaemonProviderCollection.tsx / DaemonRuntimeProviders.tsx
│   ├── ChatSecretCard.tsx    # 组织密钥金库零明文审批卡片
│   └── ...
├── src-tauri/                # Tauri 2 Rust 原生宿主页（本地 Hub/Daemon、IPC/日志/文件直连、钥匙串、托盘）
├── local-hub-sidecar/        # 钉住版本的 CommHub Sidecar 打包脚本
├── modules/ & plugins/       # 原生移动模块与 Expo 配置插件
├── assets/                   # 应用图标、品牌标识与启动图资源
├── docs/                     # 发布 SOP、本地工作区指南、架构方案与契约文档
└── tests/                    # 布局、生命周期、Provider 与多端自动化验证套件
```

完整文档目录请查阅 [docs/README.md](docs/README.md)（含 [docs/opencode-shared-server-reuse.md](docs/opencode-shared-server-reuse.md)、[docs/hub-provider-client.md](docs/hub-provider-client.md)、[docs/hub-token-management.md](docs/hub-token-management.md)）。

---

## ANet 开源生态矩阵

| 仓库 | 定位 |
|---|---|
| **[sleep2agi/agent-network](https://github.com/sleep2agi/agent-network)** | 核心 CommHub 枢纽、`agent-node`、多运行时适配器与 `anet` CLI |
| **[sleep2agi/agent-network-app](https://github.com/sleep2agi/agent-network-app)** | 桌面端（Tauri）与移动端（React Native / Expo）全端原生客户端 *（本仓库）* |
| **[sleep2agi/agent-network-dashboard](https://github.com/sleep2agi/agent-network-dashboard)** | Web 控制台：3D 军团全景、2D 实时拓扑与全网 Token 30d 热力墙盘点大屏 |
| **[anet.sh](https://anet.sh)** | 官方网站、文档中心与全端安装包下载站 |

---

## 隐私与开源协议

- 隐私政策：[PRIVACY.md](PRIVACY.md)
- 开源协议：[MIT](LICENSE)

<div align="center">
  如果 ANet App 对你的多 Agent 协作有帮助，欢迎给主仓 <a href="https://github.com/sleep2agi/agent-network"><strong>sleep2agi/agent-network</strong></a> 和本仓库点一颗 Star！
</div>
