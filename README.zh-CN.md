<div align="center">

<img src="assets/icon.png" alt="ANet App" width="84" height="84" />

# ANet App (`agent-network-app`)

**[Agent Network (ANet)](https://github.com/sleep2agi/agent-network) 官方全端原生客户端 —— 集全景作战室、实时双向语音通话、组织 OKR 对齐与本机零上云极速体验于一体，覆盖 macOS（Apple Silicon）、Windows、Android 与 iOS。**

[English](README.md) | 简体中文

[![Latest Release](https://img.shields.io/github/v/release/sleep2agi/agent-network-app?include_prereleases&style=flat-square&label=Release&color=2563eb)](https://github.com/sleep2agi/agent-network-app/releases)
[![Platforms](https://img.shields.io/badge/Platforms-macOS%20(arm64)%20%7C%20Windows%20(x64)%20%7C%20Android%20%7C%20iOS-0ea5e9?style=flat-square)](https://www.anet.sh/download)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e?style=flat-square)](LICENSE)
[![GitHub Stars](https://img.shields.io/github/stars/sleep2agi/agent-network-app?style=flat-square&color=f59e0b)](https://github.com/sleep2agi/agent-network-app/stargazers)

**[下载安装包](https://www.anet.sh/download)** · **[核心枢纽与多运行时主仓](https://github.com/sleep2agi/agent-network)** · **[Web 与 3D 军团大屏](https://github.com/sleep2agi/agent-network-dashboard)** · **[官方文档](https://www.anet.sh/guide/getting-started)** · **[企业私有化](https://www.anet.sh/enterprise)**

<br />

<img src="assets/social-preview-1280x640.png" alt="ANet — Agent Network 全端原生客户端" width="760" />

</div>

---

## 为什么选择 ANet App？

**ANet App** 是 [Agent Network (`sleep2agi/agent-network`)](https://github.com/sleep2agi/agent-network) 的官方跨平台原生客户端。基于同一套 TypeScript 代码库（桌面端 **Tauri 2** + 移动端 **React Native / Expo**），把多 Agent 编排打造成即时通信般丝滑、本地优先的协作与运维工作台——无论是全景作战室统筹数百名数字员工、语音通话直接拍板派单，还是本机大文件零上云直传，都能即开即用。

### 核心能力亮点

- **全景作战室（Studio War Room · `StudioScreen`）**
  - 在全景星图、组织架构与实时协作脉冲流中统筹 **500+ 数字员工**，一眼看清跨部门实时协作链路。
  - 支持右侧实时动态与内嵌派单、底栏项目看板、Chrome 式 **`F11` / `⌃⌘F` 无边框沉浸全屏**，并在**折叠屏展开态与平板宽屏**上自动对齐桌面端一体化布局。
- **实时双向语音通话与通话直派（Real-Time Voice Call · `AgentCall`）**
  - 与任意 Agent 发起实时双向语音通话，支持**流式实时字幕**与**随时打断插话**。
  - 通话内拍板可直接派单，结构化任务回执自动落回原会话上下文，口头决策秒变可追踪交付。
- **组织近期大目标与人类成员 OKR（`OrgGoalCard` / `UserGoalOkrEditor`）**
  - 「组织」页头部常驻**近期大目标**横幅卡，支持上级目标自动继承、按需展开 Markdown 阶段纲领、一键同步给本部门在线 Agent，并在左栏部门树右键（桌面）/ 长按（手机）菜单直达编辑。
  - 搭配「**设置 → 账号**」与「**组织 → 成员**」人类成员 OKR 双快捷入口，让人类主理人与数字员工围绕同一套目标协同推进。
- **Local-First 零上云再进化**
  - **`0600` 本机私有 IPC（`local_ipc.rs`）**：同机桌面端直连本机节点实时思考流与直连对话，摆脱公网往返延迟。
  - **本机日志直读与 `>12 MB` 大文件零 Hub/S3 双向直传（`local_logs.rs` / `local_node_fs.rs`）**：海量日志直连浏览，**`>12 MB` 大文件**零 Hub/S3 本机双向直传、直接打开并一键定位文件夹；大附件走 **Tauri Raw IPC 无 OOM 直传**。
  - **全端零膨胀原生 HTML 沙箱预览 & 缓存命中 Token 三段色环**：基于各端原生 WebKit 安全沙箱零体积膨胀渲染 HTML 产物（`HtmlPreviewView`），并提供**含缓存命中的 Token 用量三段色环**与多维成本盘点（`TokenUsageCard`）。
  - **右侧六大面板秒开 & 断网/休眠秒级自愈**：对话右侧一键展开 **节点信息、规则、技能、文件、日志、定时任务**（`ChatToolRail`），合盖休眠或切网后自动重连 SSE 并恢复在途状态。
- **开箱即用零配置 —— 内置本地 Hub + 一键 Local Daemon**
  - 桌面端内置钉住版本的本地 **CommHub Sidecar**（`local_hub.rs`）与 **一键 Local Daemon**（`local_daemon.rs`），无需服务器、反代或手工安装全局 CLI，首次打开即可在本地回环（`127.0.0.1`）拉起 Agent；升级前自动备份本地数据目录。
- **OpenCode V2 332+ Providers 可视化配置 & 组织密钥金库 Vault**
  - 支持 **332+ 内置与自定义 LLM Providers** 可视化配置与管理，支持收编主机已有配置、按节点热切 Provider 与模型（覆盖 Claude Code、Codex、OpenCode、Antigravity、Grok 等多运行时）。
  - **组织密钥金库（Vault · `ChatSecretCard`）**：Agent 通过交互式安全卡片申请授权，凭据加密托管并按引用注入，聊天记录中绝不出现明文 Key。
- **丝滑的多 Agent 对话与协同运维**
  - 支持 **`/btw` 无打断旁路插话**、**实时步骤流**、**按能力门控的打断/停止**、**对话底部模型与思考深度热切**，并在客户端内集成**需求看板**与**定时任务管理**。

---

## 全端支持矩阵

| 平台 | 技术栈 | 分发方式 | 内置本地 Hub & 一键 Daemon |
|---|---|---|---|
| **macOS**（Apple Silicon / arm64） | Tauri 2 + React Native Web | 签名公证 `.dmg` / 自动更新 | 支持 |
| **Windows**（x64） | Tauri 2 + React Native Web | `.exe` / `.msi` 安装包 / 自动更新 | 支持 |
| **Linux / macOS Intel**（x64） | Tauri 2 + React Native Web | 仅支持源码构建（未发布安装包） | 源码构建 |
| **iOS** | React Native / Expo | TestFlight / App Store 构建 | 连接远程 / 局域网 Hub |
| **Android**（含折叠屏与平板） | React Native / Expo | `.apk` 直装包 | 连接远程 / 局域网 Hub |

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
├── src/                      # 跨端共享 TypeScript UI、状态、对话、作战室、语音、OKR 与单测
│   ├── StudioScreen.tsx      # 全景作战室（500+ 数字员工星图、脉冲流、F11 全屏、折叠屏/平板桌面级布局）
│   ├── AgentCall.tsx         # 实时双向语音通话、流式字幕与通话内直派
│   ├── AgentsScreen.tsx      # 实时 Agent 舰队列表、未读角标与检索
│   ├── ChatScreen.tsx        # 流式对话、/btw 旁路插话、底部模型与思考深度热切
│   ├── ChatToolRail.tsx      # 右侧六大检查面板（节点信息/规则/技能/文件/日志/定时任务）
│   ├── OrgGoalCard.tsx       # 组织/部门近期大目标横幅卡、上级继承与一键同步 Agent
│   ├── UserGoalOkrEditor.tsx # 人类成员 OKR 编辑（设置 → 账号 & 组织 → 成员双入口）
│   ├── HtmlPreviewView.tsx   # 全端零膨胀原生 WebKit HTML 沙箱预览
│   ├── TokenUsageCard.tsx    # 含缓存命中的 Token 三段色环与多维成本盘点
│   ├── CreateNodeWizardScreen.tsx
│   ├── DaemonProviderCollection.tsx / DaemonRuntimeProviders.tsx
│   ├── ChatSecretCard.tsx    # 组织密钥金库零明文审批卡片
│   └── ...
├── src-tauri/                # Tauri 2 Rust 原生宿主（本地 Hub/Daemon、0600 私有 IPC、Raw IPC、本机日志/文件直连、钥匙串、托盘）
├── local-hub-sidecar/        # 钉住版本的 CommHub Sidecar 打包脚本
├── modules/ & plugins/       # 原生移动模块与 Expo 配置插件
├── assets/                   # 应用图标、品牌标识与启动图资源
├── docs/                     # 发布 SOP、本地工作区指南、架构方案与契约文档
└── tests/                    # 布局、生命周期、Provider 与多端自动化验证套件
```

完整文档目录请查阅 [docs/README.md](docs/README.md)（含 [docs/opencode-shared-server-reuse.md](docs/opencode-shared-server-reuse.md)、[docs/hub-provider-client.md](docs/hub-provider-client.md)、[docs/hub-token-management.md](docs/hub-token-management.md)）。

---

## ANet 开源生态矩阵

| 仓库 / 入口 | 定位 |
|---|---|
| **[sleep2agi/agent-network](https://github.com/sleep2agi/agent-network)** | 核心 CommHub 枢纽、`agent-node`、多运行时适配器与 `anet` CLI |
| **[sleep2agi/agent-network-app](https://github.com/sleep2agi/agent-network-app)** | 桌面端（Tauri）与移动端（React Native / Expo）全端原生客户端 *（本仓库）* |
| **[sleep2agi/agent-network-dashboard](https://github.com/sleep2agi/agent-network-dashboard)** | Web 控制台：3D 军团全景、2D 实时拓扑与全网 Token 30d 热力墙盘点大屏 |
| **[anet.sh/download](https://www.anet.sh/download)** | 官方网站、文档中心与全端安装包下载站 |
| **[anet.sh/enterprise](https://www.anet.sh/enterprise)** | 企业私有化部署、安全治理与专家落地护航方案 |

---

## 隐私与开源协议

- 隐私政策：[PRIVACY.md](PRIVACY.md)
- 开源协议：[MIT](LICENSE)

<div align="center">
  如果 ANet App 对你的多 Agent 协作有帮助，欢迎给主仓 <a href="https://github.com/sleep2agi/agent-network"><strong>sleep2agi/agent-network</strong></a> 和本仓库点一颗 Star！
</div>
