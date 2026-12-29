import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './ui-text';
import RuntimeSetupGuide from './RuntimeSetupGuide';
import { Ionicons } from './icons';
import { createNode, CreateNodeRequest, fetchHostSupervisors, fetchHubHealthCapabilities, fetchHubNodes, fetchNodeStatus, HostSupervisorDaemon, HubConfig, HubNode, Session, fetchCreateRequestStatus } from './api';
import { filterOpenCodeV2Nodes } from './opencode-v2-provider-model';
import { fetchAuthMe } from './user-admin-api';
import type { AuthMe } from './user-admin';
import { fetchOrg } from './org-api';
import { CREATE_NODE_DEPARTMENT_CAPABILITY, defaultDepartment, departmentChoices, departmentLabel, deptScopeFor, type DeptChoice } from './create-node-department';
import { creationConfirmed, createRequestVerdict, timeoutMessage, type CreateRequestVerdict } from './create-request-status';
import { colors, onThemeChange, spacing, radius, type as typeScale } from './theme';
import { advancedExpanded, advancedRuntimesOf, primaryRuntimes, runtimeDisplayLabel, showsAdvancedToggle, type WizardRuntime } from './wizard-runtime-groups';
import { PANE_BACK_TEST_ID, paneShowsBack } from './pane-header';
import { buildCreateNodeSpec, describeCopresenceError, wizardParamsFor } from './create-node-request';
import { STEP_DESCRIPTIONS, STEP_TITLES, skippedStepsLine, stepAfter, stepBefore, stepState, visibleStep, wizardSteps, type WizardStepKey } from './create-node-steps';
import { defaultWorkdir, describeWorkdirError, randomHex6, workdirError, workdirForRequest, workdirRootOf, workdirSlug } from './create-node-workdir';
import GitWorktreeWizardSection from './GitWorktreeWizardSection';
import {
  describeGitWorktreeError,
  EMPTY_GIT_WORKTREE_FORM,
  gitWorktreeErrorI18nKey,
  gitWorktreeForRequest,
  validateWorktreeForm,
  type GitWorktreeFormState,
} from './git-worktree';
import { checkNodeName, describeNodeNameRejection, folderError, normalizeNodeName, NODE_NAME_HINT } from './node-name';
import { buttonStyle, buttonTextStyle, elevated } from './elevation';
import { PaletteEmpty, PaletteSearch, PaletteSectionLabel } from './palette-kit';
import { filteredModelGroups, runtimeMatchesQuery } from './wizard-choice-filter';
import NodeSourceLauncher from './NodeSourceLauncher';
import { readinessFor, readinessSelectable } from './runtime-readiness';
import {
  buildWindowsWizardGuidance,
  daemonForWizardPartition,
  daemonHostPlatform,
  describeWindowsRuntimeRefusalError,
  isRuntimeBlockedByWindowsBoundary,
} from './windows-runtime-boundaries';
import {
  detectClientOs,
  recordOnboardingFunnelEvent,
  recordOnboardingFunnelOnce,
} from './onboarding-funnel';
import { describeOpenCodeCreateError, opencodeCreateError, OPENCODE_GENERATION_LABELS, OPENCODE_V1_NOTE, OPENCODE_V2_WARNING, type OpenCodeGeneration } from './opencode-create-options';
import CodexProviderFields from './CodexProviderFields';
import { ProviderConfigDemo } from './BackendPendingDemo';
import { UnavailableAiSection } from './UnavailableAiSection';
import {
  INSTALLABLE_CODEX_RUNTIME_ID,
  INSTALLABLE_CODEX_WIRE_RUNTIME,
  readRuntimeInstall,
  RUNTIME_INSTALL_MAX_POLLS,
  RUNTIME_INSTALL_POLL_MS,
  startRuntimeInstall,
  triggerRuntimeRecheck,
} from './runtime-install-api';
import {
  buildScopeFromConfig,
  daemonCanRecheckRoute,
  evaluateOperatorInstallAuth,
  getRuntimeInstallEntry,
  isCodexInstallUnconfirmedGate,
  partitionWizardRuntimes,
  reducePollResult,
  reducePostInstallReadback,
  reduceStartResult,
  releaseInstallStartLock,
  setRuntimeInstallEntry,
  subscribeRuntimeInstall,
  tryAcquireInstallStart,
} from './runtime-install-model';
import { pickAccessibleColor } from './codex-quota-model';
import DaemonRuntimeProviders from './DaemonRuntimeProviders';
import DaemonCreateProvider from './DaemonCreateProvider';
import type { CreateProviderReference } from './daemon-provider-create';
import OpenCodeProviderNote from './OpenCodeProviderNote';
import WizardHubProviderPicker from './WizardHubProviderPicker';
import {
  applyWizardHubProviderToCreatedNode,
  ensureCodexWizardHubProviderBinding,
  loadWizardHubProviders,
  shouldShowWizardHubProviders,
  wizardHubProviderApplyMode,
  type WizardHubProviderItem,
  type WizardHubProviderOption,
} from './wizard-hub-providers';
import { readListProviders } from './daemon-provider-read';
import { displayDaemonProviders, type TaggedProvider } from './daemon-runtime-providers';
import { useTranslation } from './i18n-react';
import { useShowModelInfo } from './model-display-prefs';
import ModelInfoHidden from './ModelInfoHidden';
import './i18n-node-source';
import {
  getSourceProbeState,
  loadSourceProbe,
  sourceEntryState,
  sourceScopeKey,
  subscribeSourceProbe,
} from './node-source-launcher-model';
import './i18n-provider';
import {
  EMPTY_PROVIDER_FORM,
  codexSubmitGate,
  describeProviderCreateError,
  hubTransportAllowsSecrets,
  presetLabelKey,
  providerIssueI18nKey,
  providerLocalIssues,
  providerSummary,
  providerSurface,
  reconcileProviderForm,
  scrubSecret,
  type ProviderFormValue,
} from './provider-create-options';

// #338 RFC-026 §3.1 — mobile create-node wizard rest (Plan B).
// Up to 5 post-picker steps: ① name ② runtime ③ model ④ flags ⑤ confirm.
// #614: a step with nothing to choose (model / flags for the co-presence runtimes) is not shown —
// its info is one line on the confirm page. The step table lives in create-node-steps.ts.
// On submit POST /mcp create_node, then poll identity-bearing node status until the
// child alias shows up in the session list. A `ok:true` from the RPC
// means "hub accepted the call", not "the child is running". Success needs
// the exact request/node identity; V2 additionally needs daemon launch proof.
//
// React rules of hooks compliance: ALL useState/useEffect/useRef
// declared BEFORE any conditional early return — guards against the
// v0.1.29 launch-crash class (Vincent tg 1098). Conditionally
// declaring hooks after an early-return branches the hook order and
// crashes the JS engine when React tries to match hook indices
// across renders.
//
// Runtime step filters by daemon.runtimes_supported when published;
// permissive fallback when absent. Mirrors PR4-A dashboard behavior.

// Hub-side validator enums (server/src/create-node-validate.ts:20,57).
// MUST match exactly — a stale id here ships invalid combos to the hub
// and surfaces only at submit failure. Caught via local curl probe
// during wizard build, not as a regression.
// Hub-side name validator: checkNodeName in ./node-name (a verbatim copy of the Hub/daemon
// shared module server/src/shared/node-name.ts, #652). The wizard MUST surface the same
// rule at step 1 — otherwise a name walks all 5 steps and fails with node_name_invalid only
// after submit (通信龙 #3 B2 catch). Before #652 the rule was /^[a-z][a-z0-9_-]{0,63}$/ and
// refused 「测试」; now the name may be Chinese and the folder (working directory) stays ASCII.

const RUNTIMES: WizardRuntime[] = [
  { id: 'claude-agent-sdk', label: 'Claude Agent SDK', models: ['deepseek-v4-pro', 'MiniMax-M3', 'claude-sonnet-4-6', 'claude-opus-4-x'] },
  // #6162 —— Codex 主推荐入口扶正为 codex-app-server；旧 codex-sdk 收进其「高级」折叠项并去写死模型 gpt-5.5。
  // models 为空数组 ⇒ 跟随宿主登录（可按需绑定 Provider），提交时省略 model 字段（hub 自 da84f34d 起 optional/nullable）。
  { id: 'codex-app-server', label: 'Codex（推荐）', models: [], note: '推荐：支持流式过程、停止、插话与登录管理；默认跟随宿主登录，也可按需绑定 Provider。' },
  { id: 'codex-sdk', label: 'Codex SDK（兼容模式）', models: [], advancedOf: 'codex-app-server', note: '兼容模式：无停止、无本机实时流，不支持插话与设备码登录管理。模型可留空跟随账号默认，或按需手填。建议优先使用上方的 Codex（推荐）。' },
  // Grok 只显示一行,建出来是 headless ACP(owner 2026-09-25 定为默认/推荐)。
  { id: 'grok-build-acp', label: 'Grok', models: ['grok-build'] },
  // 共存 runtime：复用宿主 TUI 的会员登录态，不选模型、不输 key。
  { id: 'claude-code-cli', label: 'Claude Code（TUI 共存）', models: [] },
  // grok TUI 共存降为「实验性」(owner 2026-09-25):不进主列表,收在 Grok 行的「高级」折叠里,
  // 展开即显示限制。id 不变 ⇒ 已有的 grok-build-cli 节点不受影响。
  { id: 'grok-build-cli', label: '共存模式（实验性）', models: [], advancedOf: 'grok-build-acp', note: '实验性：人在 TUI 输入框打字时网络任务会排队直到超时；grok 须钉在已验证版本（新版会拒绝启动）；macOS 需特殊处理；不加载 .agents/skills 技能。要稳定接活用上面的 Grok（ACP，默认）。' },
  // #199 —— hub / daemon / CLI 三处的 runtime 全集都是 7 个,只有这里是 6 个。
  // `opencode-cli` 出现在 agent-network/src/codex-copresence-profile.ts:223 的共存
  // profile 里。(目录名叫 opencode-**acp**,但 runtime id 只有 opencode-**cli** ——
  //  normalize-runtime.ts:108 把两者归一。)
  // 🔴 与上面三个不同:OpenCode 共存 runtime **要求显式 provider/model**
  //  (agent-node opencode-copresence/runtime.ts requireOpenCodeCopresenceModel),
  //  models 留空 ⇒ 提交省略 model ⇒ daemon 起子节点时「OpenCode copresence requires an explicit
  //  provider/model」(2026-09-07 Mac mini 真跑抓到)。这里给 OpenCode 自带的免费模型(不需要任何 key,
  //  DEV 上 opencode-指挥狗 / opencode测试1号 就用它们);要用别的 provider 走 anet opencode auth-login。
  { id: 'opencode-cli', label: 'OpenCode', models: ['opencode/mimo-v2.6-flash-free', 'opencode/north-mini-code-free'] },
  // 2026-11-20 —— Antigravity CLI（agy）。正常 ACP runtime（不是实验性共存、也不走 headless）：
  // 节点侧钉 v1.5.13、用 Google 登录（`agy acp --login`），模型 slug 以 `agy models` 为准，
  // 这里只放验收时确认过的两个。#199 的「7 个」因此变 8 个。
  { id: 'antigravity-acp', label: 'Antigravity（ACP）', models: ['gemini-4-neon-high', 'gemini-4-neon-xhigh', 'gemini-4-neon-medium', 'gemini-4-neon-low', 'gemini-4-carbon-medium', 'gemini-4-carbon-high', 'gemini-4-carbon-low', 'gemini-4-argon-medium', 'gemini-4-argon-high', 'gemini-4-argon-low', 'gemini-4-hydrogen-high', 'gemini-4-hydrogen-xhigh', 'gemini-4-hydrogen-medium', 'gemini-4-hydrogen-low', 'gemini-pro-orchestrator', 'gemini-pro-orchestrator-neon', 'gemini-pro-orchestrator-argon', 'gemini-3.8-flash-high', 'gemini-3.8-flash-medium', 'gemini-3.8-flash-low', 'claude-opus-5-5-low', 'claude-opus-5-5-medium', 'claude-opus-5-5-high', 'claude-sonnet-5-5-low', 'claude-sonnet-5-5-medium', 'claude-sonnet-5-5-high', 'gpt-oss-120b-medium'] },
  { id: 'pi-cli', label: 'Pi', models: [], note: 'Pi Coding Agent（@mariozechner/pi-coding-agent）；默认跟随本机 Pi 登录与模型配置，支持流式过程与停止。' },
];
const PERMISSION_MODES = ['default', 'acceptEdits', 'plan', 'bypassPermissions'];

// 初始 runtime:daemon 声明支持、且(#623)没被 runtime_readiness 判为建不了的第一个 ——
// 先主列表,再「高级」折叠项(不把实验性 runtime 当默认)。一个都没有时退回原来的取法
// (第一个声明支持的),由 Runtime 步把原因摆出来。daemon 没报 readiness 时结果与以前完全相同。
function initialRuntime(daemon: HostSupervisorDaemon): WizardRuntime {
  const supported = daemon.runtimes_supported;
  const declared = Array.isArray(supported) && supported.length > 0;
  const usable = (r: WizardRuntime) => (!declared || supported!.includes(r.id)) && !isRuntimeBlockedByWindowsBoundary(daemon, r.id) && readinessSelectable(daemon, r.id);
  const pick = primaryRuntimes(RUNTIMES).find(usable) ?? RUNTIMES.find(usable);
  if (pick) return pick;
  if (declared) return primaryRuntimes(RUNTIMES).find(r => supported!.includes(r.id)) ?? RUNTIMES.find(r => supported!.includes(r.id)) ?? RUNTIMES[0];
  return RUNTIMES[0];
}

type Phase = 'form' | 'creating' | 'awaiting_register' | 'done' | 'error';

export interface CreateNodeWizardScreenProps {
  cfg: HubConfig;
  daemon: HostSupervisorDaemon;
  onBack: () => void;       // back to picker
  onExit: () => void;       // close wizard entirely (after done or cancel)
  /** #6105 — jump straight to Global Hub Provider management from the wizard picker. */
  onOpenHubProviders?: () => void;
  suggestedName?: string;
  /** Tauri desktop workspace: the server sidebar selects this page — no phone back in the header
   *  (pane-header.ts). The footer's 「返回服务器」 step button stays: it is part of the flow. */
  desktop?: boolean;
}

export default function CreateNodeWizardScreen(props: CreateNodeWizardScreenProps) {
  const { cfg, onBack, onExit, onOpenHubProviders, desktop = false } = props;
  // ── All hooks FIRST (no conditional-hook regressions) ──────────────
  const { t } = useTranslation();
  const showModelInfo = useShowModelInfo();
  // #6197 — 列表、选择、下一步与提交共用同一份最新 daemon 快照；外部 prop 切换主机时立刻同步清空旧覆写。
  const [liveDaemonOverride, setLiveDaemonOverride] = useState<HostSupervisorDaemon | null>(null);
  const daemon = liveDaemonOverride && liveDaemonOverride.daemon_node_id === props.daemon.daemon_node_id
    ? liveDaemonOverride
    : props.daemon;
  useEffect(() => {
    setLiveDaemonOverride(null);
    setWindowsCliGuideOpen(false);
  }, [props.daemon]);
  const [step, setStep] = useState<WizardStepKey>('name');
  const [name, setName] = useState(props.suggestedName ?? '');
  // Initial runtime: first supported (and, #623, not reported unusable) by the daemon; else default.
  const [runtimeId, setRuntimeId] = useState(() => initialRuntime(daemon).id);
  // Initialize model to the runtime's first model (NEVER ''). Hub
  // schema requires model.min(1) (tools.ts:1977); a 默认/empty pick
  // makes the create_node call zod-reject which then surfaces as a
  // misleading "需升级 hub" message — caught by 通信龙 #3 CHANGE_REQ.
  // No "默认" option in step 2 anymore; we pick first explicitly.
  const [model, setModel] = useState(() => initialRuntime(daemon).models[0] || '');
  // 「高级」折叠(目前只有 Grok 行有:共存模式·实验性)。默认收起。
  const [advancedOpen, setAdvancedOpen] = useState(false);
  // #6238 — 原生 Windows 主机命令行 / 共享 V2 指引折叠区，默认收起避免噪音。
  const [windowsCliGuideOpen, setWindowsCliGuideOpen] = useState(false);
  // 选择步骤的搜索口径(与模型命令面板一致:大小写不敏感,只看当前步骤的可选项)。
  const [choiceQuery, setChoiceQuery] = useState('');
  const [sourceOpen, setSourceOpen] = useState(false);
  const nameInputRef = useRef<any>(null);
  const sourceEntryRef = useRef<any>(null);
  const runtimeRowRefs = useRef<Record<string, any>>({});
  const codexInstallFocusedRef = useRef(false);
  const [focusedRuntimeRowId, setFocusedRuntimeRowId] = useState<string | null>(null);
  // #6197 — 权限判定（仅同网 owner/admin 允许一键安装 / recheck；fetchAuthMe 已有 60s 进程内去重缓存）。
  const [operatorMe, setOperatorMe] = useState<AuthMe | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    void fetchAuthMe(cfg)
      .then(me => { if (alive) setOperatorMe(me); })
      .catch(() => { if (alive) setOperatorMe(null); });
    return () => { alive = false; };
  }, [cfg.serverUrl, cfg.token, cfg.networkId]);
  const operatorAuth = evaluateOperatorInstallAuth(operatorMe, cfg.networkId);
  const installScopeKey = buildScopeFromConfig(cfg, daemon.daemon_node_id);
  const activeScopeRef = useRef(installScopeKey);
  activeScopeRef.current = installScopeKey;
  // #6197 — 宿主机快照单调代次：旧重检/迟到读回若晚于新快照到达，严格丢弃，绝不回滚新态。
  const snapshotReqEpochRef = useRef(0);
  const snapshotAppliedEpochRef = useRef(0);
  const [, setInstallRev] = useState(0);
  useEffect(() => subscribeRuntimeInstall(installScopeKey, () => setInstallRev(n => n + 1)), [installScopeKey]);
  const installEntry = getRuntimeInstallEntry(installScopeKey);
  const [recheckBusy, setRecheckBusy] = useState(false);
  const [recheckNote, setRecheckNote] = useState<string | null>(null);
  const recheckInFlightRef = useRef(false);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  useEffect(() => {
    setRecheckNote(null);
    codexInstallFocusedRef.current = false;
    snapshotReqEpochRef.current += 1;
    snapshotAppliedEpochRef.current = snapshotReqEpochRef.current;
  }, [installScopeKey]);
  useEffect(() => {
    if (installEntry.announcement) setLiveAnnouncement(installEntry.announcement);
  }, [installEntry.announcement]);
  // #6197 R1 — Web 真实焦点追踪：一旦用户将焦点移出 Codex 安装行（如切去搜索框继续输入或点击其他控件），
  // 立即清除回焦归属标记，绝不在 ready 到达时抢走用户当前焦点。
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const onFocusIn = (ev: Event) => {
      const target = ev.target as HTMLElement | null;
      if (!target || typeof target.closest !== 'function') {
        codexInstallFocusedRef.current = false;
        return;
      }
      const inInstallRow = !!target.closest('[data-testid="unavailable-row-codex-app-server"]');
      codexInstallFocusedRef.current = inInstallRow;
    };
    document.addEventListener('focusin', onFocusIn, true);
    return () => document.removeEventListener('focusin', onFocusIn, true);
  }, []);
  // #6151 A：入口与 NodeSourceLauncher 共用按 (network, daemon) 分键的探测缓存；切机器丢弃旧响应，失败点击真实重试。
  const sourceKey = sourceScopeKey(cfg, daemon.daemon_node_id);
  const [, setSourceProbeRev] = useState(0);
  useEffect(() => subscribeSourceProbe(sourceKey, () => setSourceProbeRev(n => n + 1)), [sourceKey]);
  useEffect(() => {
    let live = true;
    void loadSourceProbe(cfg, daemon.daemon_node_id).then(() => {
      if (!live) return;
    });
    return () => { live = false; };
  }, [cfg.serverUrl, cfg.token, cfg.networkId, daemon.daemon_node_id]);
  const sharedSourceProbe = getSourceProbeState(sourceKey);
  const currentSourceEntryState = sourceEntryState({
    loading: sharedSourceProbe.status === 'idle' || sharedSourceProbe.status === 'loading',
    failed: sharedSourceProbe.status === 'failed',
    sources: sharedSourceProbe.pick?.sources ?? [],
  });
  const sourceSubtitle = t('sourceEntry.' + currentSourceEntryState);
  const handleSourceEntryPress = () => {
    if (currentSourceEntryState === 'failed') {
      void loadSourceProbe(cfg, daemon.daemon_node_id, { force: true });
      return;
    }
    setSourceOpen(true);
  };
  const handleSourceClose = () => {
    setSourceOpen(false);
    setTimeout(() => {
      sourceEntryRef.current?.focus?.();
    }, 0);
  };
  const handleReturnDirectCreate = () => {
    setSourceOpen(false);
    setStep('name');
    setTimeout(() => {
      nameInputRef.current?.focus?.();
    }, 0);
  };
  const [permissionMode, setPermissionMode] = useState('default');
  const [maxTurns, setMaxTurns] = useState('');
  const [budget, setBudget] = useState('');
  const [opencodeGeneration, setOpenCodeGeneration] = useState<OpenCodeGeneration>('v1');
  const [opencodeUnsafeTools, setOpenCodeUnsafeTools] = useState(false);
  const [hostOpenCodeV2Nodes, setHostOpenCodeV2Nodes] = useState<HubNode[]>([]);
  const [providerRefreshTick, setProviderRefreshTick] = useState(0);
  const [codexAutoExecute, setCodexAutoExecute] = useState(true);
  const [providerForm, setProviderForm] = useState<ProviderFormValue>(EMPTY_PROVIDER_FORM);
  const [providerResetHint, setProviderResetHint] = useState('');
  const [wizardHubProviders, setWizardHubProviders] = useState<WizardHubProviderItem[] | null>(null);
  const [wizardHubProvidersLoading, setWizardHubProvidersLoading] = useState(true);
  const [selectedHubProviderId, setSelectedHubProviderId] = useState<string | null>(null);
  const [daemonProviderRows, setDaemonProviderRows] = useState<TaggedProvider[]>([]);
  const [daemonProviderRead, setDaemonProviderRead] = useState<'pending' | 'ok' | 'unsupported' | 'error'>('pending');
  const managedIdentity = JSON.stringify([cfg.serverUrl, cfg.token, cfg.networkId, daemon.daemon_node_id, runtimeId]);
  const [managedModeState, setManagedModeState] = useState('');
  const [managedSelectionState, setManagedSelectionState] = useState<{ identity: string; value: CreateProviderReference } | null>(null);
  const managedMode = runtimeId === 'codex-app-server' && managedModeState === managedIdentity;
  const managedSelection = managedMode && managedSelectionState?.identity === managedIdentity ? managedSelectionState.value : null;
  // 工作目录:null = 没改过,跟着名字走(<root>/<name>);改过之后固定为用户填的值。
  const [workdirEdited, setWorkdirEdited] = useState<string | null>(null);
  const [workdirOpen, setWorkdirOpen] = useState(false);
  // #6141 — 可选 Git Worktree 隔离工作区配置，默认关闭（关闭时不发 git_worktree，100% 兼容老 Hub/Daemon）。
  const [worktreeForm, setWorktreeForm] = useState<GitWorktreeFormState>(EMPTY_GIT_WORKTREE_FORM);
  // 2026-11-14「所属部门」:Hub 报 create_node_department 且有部门才出现;选项按权限给,一个就预选,兼多个不预选。
  const [deptSupported, setDeptSupported] = useState(false);
  const [deptChoices, setDeptChoices] = useState<DeptChoice[]>([]);
  const [deptValue, setDeptValue] = useState<string | null>(null);
  const [deptOpen, setDeptOpen] = useState(false);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const caps = await fetchHubHealthCapabilities(cfg).catch(() => [] as string[]);
      if (!alive || !caps.includes(CREATE_NODE_DEPARTMENT_CAPABILITY)) return;
      const me = await fetchAuthMe(cfg).catch(() => null);
      const netId = cfg.networkId || (typeof me?.current_network === 'string' ? me.current_network : me?.current_network?.network_id) || '';
      if (!alive || !netId) return;
      const org = await fetchOrg(cfg, netId).catch(() => null);
      if (!alive) return;
      const scope = deptScopeFor(me, netId, org);
      const choices = departmentChoices(org, scope);
      setDeptChoices(choices);
      setDeptValue(defaultDepartment(choices, scope));
      setDeptSupported(choices.length > 0);
    })();
    return () => { alive = false; };
  }, [cfg.serverUrl, cfg.token, cfg.networkId]);
  // 名字转不出 ASCII 时的兜底目录名;整个向导里固定一个,不随重渲染变。
  const [workdirFallback] = useState(() => `node-${randomHex6()}`);
  // #652 —— 第 1 步名字下面的「文件夹」:null = 没改过,跟着名字走(workdirSlug);改过之后固定为用户填的值。
  const [folderEdited, setFolderEdited] = useState<string | null>(null);
  const [folderOpen, setFolderOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>('form');
  const [msg, setMsg] = useState('');

  // childUp = this request's node and completion evidence are confirmed.
  // We poll up to ~45s before giving up
  // and showing an "unconfirmed" message — matches dashboard wizard.
  const [childUp, setChildUp] = useState(false);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [providerApplyNote, setProviderApplyNote] = useState<{ ok: boolean; text: string } | null>(null);
  const submittedSpec = useRef<CreateNodeRequest['node_spec'] | null>(null);
  const pendingHubProviderRef = useRef<{ provider: WizardHubProviderItem } | null>(null);
  const pollAlive = useRef(true);

  // #906 —— list_providers 只补 daemon 没带上的、且标了 runtime 的行。响应体不进日志。
  useEffect(() => {
    let alive = true;
    readListProviders({ serverUrl: cfg.serverUrl, token: cfg.token, networkId: cfg.networkId }).then(result => {
      if (!alive) return;
      setDaemonProviderRead(result.kind);
      if (result.kind === 'ok') setDaemonProviderRows(result.rows);
    });
    return () => { alive = false; };
  }, [cfg.serverUrl, cfg.token, cfg.networkId, providerRefreshTick]);

  // #6105 —— 读取当前网络全局 Provider（兼容旧 Hub 无 verification 字段），供向导顶部一选即用。
  useEffect(() => {
    const ctrl = new AbortController();
    setWizardHubProvidersLoading(true);
    void loadWizardHubProviders(cfg, ctrl.signal).then(items => {
      if (ctrl.signal.aborted) return;
      setWizardHubProviders(items);
      setWizardHubProvidersLoading(false);
    });
    return () => ctrl.abort();
  }, [cfg.serverUrl, cfg.token, cfg.networkId, providerRefreshTick]);

  // #6077 —— 选择 OpenCode V2 时读取目标主机已有 V2 节点，支持向导内直接打开 Provider 配置弹窗。
  useEffect(() => {
    if (runtimeId !== 'opencode-cli' || opencodeGeneration !== 'v2') {
      setHostOpenCodeV2Nodes([]);
      return;
    }
    let alive = true;
    void fetchHubNodes(cfg, { light: true })
      .then(res => {
        if (!alive) return;
        setHostOpenCodeV2Nodes(filterOpenCodeV2Nodes(res.nodes, daemon.daemon_node_id));
      })
      .catch(() => { if (alive) setHostOpenCodeV2Nodes([]); });
    return () => { alive = false; };
  }, [cfg.serverUrl, cfg.token, cfg.networkId, daemon.daemon_node_id, runtimeId, opencodeGeneration, providerRefreshTick]);

  // Stop polling on unmount + on screen exit
  useEffect(() => {
    pollAlive.current = true;
    return () => { pollAlive.current = false; };
  }, []);

  // #6197 — 仅当用户仍停留在安装流程内且当前焦点未落在其他输入/控件上时，才将焦点移交至 Codex 单选行。
  const handoffFocusToCodexIfStillInInstallFlow = useCallback(() => {
    if (!codexInstallFocusedRef.current) return;
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const active = document.activeElement as HTMLElement | null;
      const inInstallRow = !!active?.closest?.('[data-testid="unavailable-row-codex-app-server"]');
      const idleFocus = !active || active === document.body || active === document.documentElement;
      if (!inInstallRow && !idleFocus) {
        codexInstallFocusedRef.current = false;
        return;
      }
    }
    codexInstallFocusedRef.current = false;
    setTimeout(() => {
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        const active = document.activeElement as HTMLElement | null;
        const inInstallRow = !!active?.closest?.('[data-testid="unavailable-row-codex-app-server"]');
        const idleFocus = !active || active === document.body || active === document.documentElement;
        if (!inInstallRow && !idleFocus) return;
      }
      runtimeRowRefs.current[INSTALLABLE_CODEX_RUNTIME_ID]?.focus?.();
    }, 0);
  }, []);

  // #6197 — 安装态/重检快照读回：严格绑定 (scopeKey, epoch)，先判定后提交，迟到旧快照一律丢弃。
  const fetchTargetDaemonSnapshot = useCallback(async (
    expectedScopeKey: string,
    targetDaemonId: string,
    explicitEpoch?: number,
  ): Promise<{ stale: boolean; epoch: number; match: HostSupervisorDaemon | null }> => {
    const epoch = explicitEpoch ?? ++snapshotReqEpochRef.current;
    const res = await fetchHostSupervisors(cfg);
    if (activeScopeRef.current !== expectedScopeKey || epoch < snapshotAppliedEpochRef.current) {
      return { stale: true, epoch, match: null };
    }
    if (!res.ok) return { stale: false, epoch, match: null };
    const match = res.daemons.find(d => d.daemon_node_id === targetDaemonId) ?? null;
    return { stale: false, epoch, match };
  }, [cfg]);

  const commitDaemonSnapshotIfCurrent = useCallback((
    expectedScopeKey: string,
    epoch: number,
    match: HostSupervisorDaemon | null,
  ): boolean => {
    if (!match) return false;
    if (activeScopeRef.current !== expectedScopeKey) return false;
    if (epoch < snapshotAppliedEpochRef.current) return false;
    snapshotAppliedEpochRef.current = epoch;
    setLiveDaemonOverride(match);
    return true;
  }, []);

  // #6197 — 串行 GET 轮询与关开续查：仅在 (installing | verifying) 且带 requestId 时按作用域单线程串行查进度；
  // 落 rechecking 后自动 fetchHostSupervisors 回读同一 daemon_node_id 新 readiness，仅确为 ready 才移入上组。
  const installPollPhase = installEntry.phase;
  const installPollRequestId = installEntry.requestId;
  const installPollGeneration = installEntry.generation;
  useEffect(() => {
    if (
      (installPollPhase !== 'installing' && installPollPhase !== 'verifying' && installPollPhase !== 'rechecking')
      || (installPollPhase !== 'rechecking' && !installPollRequestId)
    ) {
      return;
    }
    let active = true;
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const targetDaemonId = daemon.daemon_node_id;
    const scopeKey = installScopeKey;
    const gen = installPollGeneration;

    const runRecheckAfterSuccess = async () => {
      const { stale, epoch, match } = await fetchTargetDaemonSnapshot(scopeKey, targetDaemonId);
      if (!active || stale || activeScopeRef.current !== scopeKey) return;
      const curEntry = getRuntimeInstallEntry(scopeKey);
      if (curEntry.generation !== gen) return;
      const next = reducePostInstallReadback(curEntry, gen, match);
      // 先落状态机门控再提交新快照：若新快照缺 codex-app-server 或为 unknown，unconfirmed 门控同步生效，绝不提前放行。
      setRuntimeInstallEntry(scopeKey, next);
      commitDaemonSnapshotIfCurrent(scopeKey, epoch, match);
      if (next.phase === 'ready') {
        handoffFocusToCodexIfStillInInstallFlow();
      }
    };

    if (installPollPhase === 'rechecking') {
      void runRecheckAfterSuccess();
      return () => { active = false; ctrl.abort(); };
    }

    let polls = 0;
    const reqId = installPollRequestId!;
    const tick = async () => {
      if (!active) return;
      if (polls >= RUNTIME_INSTALL_MAX_POLLS) {
        const curEntry = getRuntimeInstallEntry(scopeKey);
        if (curEntry.generation === gen) {
          setRuntimeInstallEntry(scopeKey, {
            ...curEntry,
            phase: 'unconfirmed',
            announcement: '安装结果待确认，可刷新状态',
            updatedAt: Date.now(),
          });
        }
        return;
      }
      polls += 1;
      const res = await readRuntimeInstall(cfg, targetDaemonId, reqId, ctrl.signal);
      if (!active) return;
      const curEntry = getRuntimeInstallEntry(scopeKey);
      const next = reducePollResult(curEntry, gen, reqId, res);
      setRuntimeInstallEntry(scopeKey, next);
      if (next.phase === 'rechecking') {
        return;
      }
      if (next.phase === 'installing' || next.phase === 'verifying') {
        timer = setTimeout(() => { void tick(); }, RUNTIME_INSTALL_POLL_MS);
      }
    };

    timer = setTimeout(() => { void tick(); }, 250);
    return () => {
      active = false;
      ctrl.abort();
      if (timer) clearTimeout(timer);
    };
  }, [
    cfg,
    daemon.daemon_node_id,
    installScopeKey,
    installPollPhase,
    installPollRequestId,
    installPollGeneration,
    fetchTargetDaemonSnapshot,
    commitDaemonSnapshotIfCurrent,
    handoffFocusToCodexIfStillInInstallFlow,
  ]);

  // Request failure takes precedence over roster visibility. Never reuse a
  // previous tick's row after a transient read failure.
  useEffect(() => {
    if (phase !== 'awaiting_register' || childUp) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let applyCtrl: AbortController | null = null;
    const alive = () => active && pollAlive.current;
    const want = normalizeNodeName(name);
    let lastVerdict: CreateRequestVerdict = { kind: 'unknown' };
    // Bound elapsed waiting independently of slow reads (including response
    // bodies). Expiry invalidates in-flight results; it does not cancel the
    // accepted server-side creation or automatically submit another request.
    const deadlineTimer = setTimeout(() => {
      if (!alive()) return;
      active = false;
      clearTimeout(timer);
      setPhase('done');
      setMsg(timeoutMessage(lastVerdict));
    }, 45_000);
    const tick = async () => {
      if (!alive()) return;
      if (requestId) {
        try {
          const row = await fetchCreateRequestStatus(cfg, requestId);
          if (!alive()) return;
          lastVerdict = createRequestVerdict(row, want);
          if (lastVerdict.kind === 'failed') {
            const winRefusal = describeWindowsRuntimeRefusalError(lastVerdict.text);
            recordOnboardingFunnelEvent({
              stage: 'node_created',
              outcome: 'failed',
              os: daemonHostPlatform(daemon) ?? detectClientOs(Platform.OS),
              runtime: runtimeId,
            });
            setPhase('error');
            setMsg(winRefusal ? `创建失败：${winRefusal}` : `创建失败:${lastVerdict.text}`);
            return;
          }
          if (lastVerdict.kind === 'waiting') setMsg(lastVerdict.text);
          // Unfiltered light status intentionally omits node_id. Use the
          // existing scoped details read, then still verify exact child ID.
          const data = await fetchNodeStatus(cfg, want);
          if (!alive()) return;
          const list: Session[] = Array.isArray(data?.sessions) ? data.sessions : [];
          // Re-read after the roster fetch: a late daemon failure during that
          // await must override early registration in the same tick.
          const latest = await fetchCreateRequestStatus(cfg, requestId);
          if (!alive()) return;
          lastVerdict = createRequestVerdict(latest, want);
          if (lastVerdict.kind === 'failed') {
            const winRefusal = describeWindowsRuntimeRefusalError(lastVerdict.text);
            recordOnboardingFunnelEvent({
              stage: 'node_created',
              outcome: 'failed',
              os: daemonHostPlatform(daemon) ?? detectClientOs(Platform.OS),
              runtime: runtimeId,
            });
            setPhase('error');
            setMsg(winRefusal ? `创建失败：${winRefusal}` : `创建失败:${lastVerdict.text}`);
            return;
          }
          if (creationConfirmed(latest, {
            requestId, name: want, runtime: runtimeId,
            // Use the submitted request, not current UI selection or a field
            // an older Hub might silently omit. V1 has no V2 launch proof.
            requireLaunchVerification: submittedSpec.current?.flags?.opencodeGeneration === 'v2',
          }, list)) {
            clearTimeout(deadlineTimer);
            const pendingHubProvider = pendingHubProviderRef.current;
            if (pendingHubProvider && latest?.child_node_id) {
              pendingHubProviderRef.current = null;
              setMsg(t('wizardHubProvider.applyingAfterCreate', { label: pendingHubProvider.provider.label }));
              applyCtrl = new AbortController();
              const applied = await applyWizardHubProviderToCreatedNode(
                cfg,
                latest.child_node_id,
                pendingHubProvider.provider,
                applyCtrl.signal,
              );
              if (!alive()) return;
              setProviderApplyNote(
                applied.ok
                  ? { ok: true, text: t('wizardHubProvider.appliedAfterCreate', { label: pendingHubProvider.provider.label }) }
                  : { ok: false, text: t('wizardHubProvider.applyAfterCreateFailed', { label: pendingHubProvider.provider.label, error: applied.error }) },
              );
            }
            setChildUp(true);
            setPhase('done');
            recordOnboardingFunnelEvent({
              stage: 'node_created',
              outcome: 'ok',
              os: daemonHostPlatform(daemon) ?? detectClientOs(Platform.OS),
              runtime: runtimeId,
            });
            return;
          }
          if (lastVerdict.kind === 'waiting') setMsg(lastVerdict.text);
        } catch { /* Transient: do not infer success from the roster alone. */ }
      }
      if (alive()) {
        timer = setTimeout(tick, 1500);
      }
    };
    timer = setTimeout(tick, 1200);
    return () => { active = false; clearTimeout(timer); clearTimeout(deadlineTimer); applyCtrl?.abort(); };
  }, [phase, childUp, cfg, name, requestId, runtimeId]);

  // Derived: runtime details + nav gates
  const runtime = RUNTIMES.find(r => r.id === runtimeId) || RUNTIMES[0];
  // #591 —— 第 4 步「参数」只摆这个 runtime 真会读的设置。
  const params = wizardParamsFor(runtimeId);
  // #614 —— 实际显示的步骤:没有可选项的「模型」「参数」不出现(create-node-steps.ts)。
  // 编号、上一步/下一步都只在这张表里走;`cur` 永远是表里的一步(切了 runtime 也不会落进被跳过的页)。
  const steps = wizardSteps(runtimeId, runtime.models);
  const cur = visibleStep(steps, step);
  const nextStep = stepAfter(steps, cur);
  const prevStep = stepBefore(steps, cur);
  const skippedLine = skippedStepsLine(runtimeId, runtime.models);
  // Mirror the hub rule — the UX must surface exactly what the hub will
  // accept, not a looser local rule. A looser client-side check would
  // let the user submit names that the server then rejects, turning
  // "validation" into a delayed failure the user has to guess at.
  const nameCheck = checkNodeName(name);
  const nameValid = nameCheck.ok;
  const isRuntimeSupported = useCallback((id: string) => {
    const supported = daemon.runtimes_supported;
    if (!Array.isArray(supported) || supported.length === 0) return true;
    return supported.includes(id);
  }, [daemon.runtimes_supported]);
  // #623 / #6197 / #6238 —— 能选 = daemon 声明支持、未被原生 Windows 边界禁止、且 runtime_readiness 没判它建不了(缺 CLI / 没登录 / 不通网)，
  // 且对本次安装尚未确认（installing/verifying/rechecking/unconfirmed）的 Codex 保持统一不可选门控（无安装历史的老主机不受影响）。
  const isRuntimeAllowed = useCallback(
    (id: string) => {
      if (isRuntimeBlockedByWindowsBoundary(daemon, id)) return false;
      if (id === INSTALLABLE_CODEX_RUNTIME_ID && isCodexInstallUnconfirmedGate(installEntry)) return false;
      return isRuntimeSupported(id) && daemon.runtime_readiness?.[id]?.state !== 'unsupported_version' && readinessSelectable(daemon, id);
    },
    [isRuntimeSupported, daemon, installEntry],
  );
  // #6197 — Step 2 双组拆分（可选 AI · N 与 尚未启用 · M，各 ID 全局唯一、Codex 可安装排首、同搜、父阻断时 SDK 独立可选）。
  const partitionDaemon = daemonForWizardPartition(daemon, RUNTIMES.map(r => r.id));
  const runtimePartition = partitionWizardRuntimes({
    runtimes: RUNTIMES,
    daemon: partitionDaemon,
    query: choiceQuery,
    selectedRuntimeId: runtimeId,
    advancedOpen,
    auth: operatorAuth,
    installEntry,
  });
  // #6238 — 原生 Windows 主机运行时边界说明与可执行入口（非 Windows / 老 Hub 返回 null，零 UI 变化）。
  const windowsGuidance = buildWindowsWizardGuidance(daemon, {
    selectedRuntimeId: runtimeId,
    canSwitchToClaudeSdk: isRuntimeAllowed('claude-agent-sdk'),
  });
  // (#3 nit ②) If the daemon's declared runtimes all sit outside our
  // known RUNTIMES list (e.g. App is older than the daemon, or the
  // daemon advertises a future-only runtime), the wizard would init
  // runtimeId to RUNTIMES[0] which is then disabled by isRuntimeAllowed
  // — canNext gates at step 1 forever, user trapped. Detect and surface
  // an empty-state instead of pretending to be functional.
  const hasUsableRuntime =
    !Array.isArray(daemon.runtimes_supported) ||
    daemon.runtimes_supported.length === 0 ||
    RUNTIMES.some(r => daemon.runtimes_supported!.includes(r.id));
  // 老 daemon/hub 不带 default_workdir_root → null → 文件夹 / 工作目录两行都隐藏、请求不带 workdir。
  const workdirRoot = workdirRootOf(daemon);
  // #652 —— 文件夹(工作目录最后一段):默认 = 名字的 ASCII slug(中文转拼音);在第 1 步可改,规则 ^[a-z][a-z0-9-]{0,63}$。
  const folder = folderEdited ?? workdirSlug(name, workdirFallback);
  const folderErr = workdirRoot && folderEdited !== null ? folderError(folderEdited) : null;
  const openCodeError = opencodeCreateError({ runtimeId, opencodeGeneration, opencodeUnsafeTools, model });
  const daemonModelChoices = (() => {
    const shown = displayDaemonProviders({ daemon, rows: daemonProviderRows, read: daemonProviderRead, runtimeId, opencodeGeneration });
    if (shown.kind === 'opencode') return shown.models;
    if (shown.kind === 'codex' || shown.kind === 'listed') return shown.providers.flatMap(p => p.models);
    return [];
  })();
  const surface = providerSurface(runtimeId, opencodeGeneration);
  const transportOk = hubTransportAllowsSecrets(cfg.serverUrl);
  const providerIssues = providerLocalIssues({ runtimeId, ...providerForm }, transportOk);
  const canNext =
    hasUsableRuntime &&
    (
      (cur === 'name' && nameValid && !folderErr) ||
      (cur === 'runtime' && isRuntimeAllowed(runtimeId) && (runtimeId !== 'opencode-cli' || opencodeGeneration !== 'v2' || opencodeUnsafeTools) && providerIssues.length === 0 && (!managedMode || !!managedSelection)) ||
      (cur === 'model' && !openCodeError) || cur === 'params'
    );
  const busy = phase === 'creating' || phase === 'awaiting_register';
  // 确认页上显式改过完整路径(workdirEdited)优先;否则 <root>/<文件夹>。
  const workdir = workdirEdited ?? (workdirRoot ? defaultWorkdir(workdirRoot, folder) : '');
  const workdirErr = workdirRoot ? workdirError(workdir, workdirRoot) : null;
  const worktreeValidation = validateWorktreeForm(worktreeForm, workdirRoot ? workdir : undefined);
  const canSubmit = !workdirErr && !openCodeError && nameValid && isRuntimeAllowed(runtimeId) && (!managedMode || !!managedSelection);

  const daemonPlatformForFunnel = daemonHostPlatform(daemon) ?? detectClientOs(Platform.OS);
  useEffect(() => {
    if (!hasUsableRuntime || !isRuntimeAllowed(runtimeId)) return;
    recordOnboardingFunnelOnce(`runtime_ready:${daemon.daemon_node_id}:${runtimeId}`, {
      stage: 'runtime_ready',
      outcome: 'ok',
      os: daemonPlatformForFunnel,
      runtime: runtimeId,
    });
  }, [daemon.daemon_node_id, daemonPlatformForFunnel, hasUsableRuntime, isRuntimeAllowed, runtimeId]);

  // #6197 — 原行触发一键安装 Codex CLI（严格门槛 + 同步单在途去重 + generation 绑定）。
  const handleStartCodexInstall = async () => {
    const codexItem = runtimePartition.unavailableItems.find(x => x.runtime.id === INSTALLABLE_CODEX_RUNTIME_ID);
    if (!codexItem || !codexItem.canOneClickInstall) return;
    const scopeKey = installScopeKey;
    const targetDaemonId = daemon.daemon_node_id;
    const acquired = tryAcquireInstallStart(scopeKey);
    if (!acquired) return;
    const { generation } = acquired;
    try {
      const res = await startRuntimeInstall(cfg, targetDaemonId, INSTALLABLE_CODEX_WIRE_RUNTIME);
      const curEntry = getRuntimeInstallEntry(scopeKey);
      const next = reduceStartResult(curEntry, generation, res);
      setRuntimeInstallEntry(scopeKey, next);
    } finally {
      releaseInstallStartLock(scopeKey);
    }
  };

  // #6197 — 超时 / 5xx 写入未确认后的「刷新状态」：有 request_id 只查原号，无号只回读主机，绝不盲重装。
  const handleRefreshCodexInstall = async () => {
    const scopeKey = installScopeKey;
    const targetDaemonId = daemon.daemon_node_id;
    const curEntry = getRuntimeInstallEntry(scopeKey);
    const gen = curEntry.generation;
    if (curEntry.requestId) {
      const reqId = curEntry.requestId;
      const res = await readRuntimeInstall(cfg, targetDaemonId, reqId);
      if (activeScopeRef.current !== scopeKey) return;
      const latest = getRuntimeInstallEntry(scopeKey);
      const next = reducePollResult(latest, gen, reqId, res);
      setRuntimeInstallEntry(scopeKey, next);
      return;
    }
    const { stale, epoch, match } = await fetchTargetDaemonSnapshot(scopeKey, targetDaemonId);
    if (stale || activeScopeRef.current !== scopeKey) return;
    const latest = getRuntimeInstallEntry(scopeKey);
    if (latest.generation !== gen) return;
    const next = reducePostInstallReadback(latest, gen, match);
    setRuntimeInstallEntry(scopeKey, next);
    commitDaemonSnapshotIfCurrent(scopeKey, epoch, match);
    if (next.phase === 'ready') {
      handoffFocusToCodexIfStillInInstallFlow();
    }
  };

  // #6197 — 组头「重新检测」：支持且有权在线时发 recheck 后回读；recheck 5xx/超时明确标「检测结果待确认」绝不误报刷新成功；
  // 不支持/老版 0 安装路由请求，仅刷新主机列表并注明「仅刷新已上报状态」。
  const handleRecheckReadiness = async () => {
    if (recheckInFlightRef.current) return;
    recheckInFlightRef.current = true;
    setRecheckBusy(true);
    const scopeKey = installScopeKey;
    const targetDaemonId = daemon.daemon_node_id;
    const canRoute = daemonCanRecheckRoute(daemon, operatorAuth);
    const recheckEpoch = ++snapshotReqEpochRef.current;
    try {
      if (canRoute) {
        const res = await triggerRuntimeRecheck(cfg, targetDaemonId);
        if (activeScopeRef.current !== scopeKey || recheckEpoch < snapshotAppliedEpochRef.current) return;
        const { stale, epoch, match } = await fetchTargetDaemonSnapshot(scopeKey, targetDaemonId, recheckEpoch);
        if (stale || activeScopeRef.current !== scopeKey) return;
        const curEntry = getRuntimeInstallEntry(scopeKey);
        if (match && curEntry.phase === 'unconfirmed') {
          const next = reducePostInstallReadback(curEntry, curEntry.generation, match);
          setRuntimeInstallEntry(scopeKey, next);
          commitDaemonSnapshotIfCurrent(scopeKey, epoch, match);
          if (next.phase === 'ready') {
            handoffFocusToCodexIfStillInInstallFlow();
          }
        } else {
          commitDaemonSnapshotIfCurrent(scopeKey, epoch, match);
        }
        if (res.kind === 'unsupported' || res.kind === 'forbidden') {
          setRecheckNote('仅刷新已上报状态');
          setLiveAnnouncement('仅刷新已上报状态');
        } else if (res.kind === 'unconfirmed' || res.kind === 'error') {
          setRecheckNote('检测结果待确认（已保留当前已上报状态）');
          setLiveAnnouncement('检测结果待确认');
        } else {
          setRecheckNote(match ? '已刷新检测状态' : '检测结果待确认，请稍后重试');
          setLiveAnnouncement(match ? '已刷新可用 AI 检测状态' : '检测结果待确认');
        }
      } else {
        const { stale, epoch, match } = await fetchTargetDaemonSnapshot(scopeKey, targetDaemonId, recheckEpoch);
        if (stale || activeScopeRef.current !== scopeKey) return;
        commitDaemonSnapshotIfCurrent(scopeKey, epoch, match);
        setRecheckNote(match ? '仅刷新已上报状态' : '检测结果待确认，请稍后重试');
        setLiveAnnouncement(match ? '仅刷新已上报状态' : '检测结果待确认');
      }
    } finally {
      recheckInFlightRef.current = false;
      setRecheckBusy(false);
    }
  };

  // ── handlers (no hooks below this line) ────────────────────────────
  const selectRuntimeChoice = (r: WizardRuntime) => {
    const nextForm = reconcileProviderForm(runtimeId, r.id, providerForm);
    const prevParent = RUNTIMES.find(x => x.id === runtimeId)?.advancedOf ?? runtimeId;
    const nextParent = r.advancedOf ?? r.id;
    if (prevParent !== nextParent) setAdvancedOpen(false);
    setRuntimeId(r.id);
    setSelectedHubProviderId(null);
    setManagedModeState(''); setManagedSelectionState(null);
    setOpenCodeGeneration('v1');
    setOpenCodeUnsafeTools(false);
    // Reset model to the FIRST of the new runtime
    // (never ''). Same reasoning as initial state
    // — hub schema requires non-empty model.
    setModel(r.models[0] || '');
    setProviderForm(nextForm.form);
    setProviderResetHint(nextForm.cleared ? t('provider.cleared') : '');
  };

  // One runtime choice row. `nested` = it lives inside a 「高级」 disclosure:
  // indented, and its note (the experimental warning) shows as soon as the
  // disclosure is open — the cost is visible BEFORE it is picked.
  const renderRuntimeRow = (r: WizardRuntime, nested: boolean) => {
    const supported = isRuntimeSupported(r.id);
    const blockedByWindows = isRuntimeBlockedByWindowsBoundary(daemon, r.id);
    // #623 —— 这台机器上这个 runtime 的实测状态(没报 = 不灰、不加注)。
    const ready = readinessFor(daemon, r.id);
    const codexLockedUnconfirmed = r.id === INSTALLABLE_CODEX_RUNTIME_ID && isCodexInstallUnconfirmedGate(installEntry);
    const allowed = supported && !blockedByWindows && !codexLockedUnconfirmed && ready.selectable;
    const blockedByReadiness = supported && !blockedByWindows && !ready.selectable;
    const selected = runtimeId === r.id;
    const showNote = !!r.note && allowed && (selected || nested);
    const rowSurface = desktop ? colors.card : colors.bg;
    const rowFocusRing = pickAccessibleColor(colors.accent, rowSurface, 3.0, colors.text);
    return (
      <Fragment key={r.id}>
        <Pressable
          ref={el => { runtimeRowRefs.current[r.id] = el; }}
          testID={`runtime-row-${r.id}`}
          accessibilityRole="radio"
          accessibilityState={{ disabled: !allowed, checked: selected && allowed }}
          aria-checked={selected && allowed}
          disabled={!allowed}
          onFocus={() => {
            setFocusedRuntimeRowId(r.id);
            codexInstallFocusedRef.current = false;
          }}
          onBlur={() => setFocusedRuntimeRowId(curId => (curId === r.id ? null : curId))}
          onPress={() => {
            codexInstallFocusedRef.current = false;
            if (allowed) selectRuntimeChoice(r);
          }}
          style={({ pressed }) => [
            styles.choiceRow,
            nested && styles.choiceRowNested,
            selected && allowed && styles.choiceRowSelected,
            !supported && styles.choiceRowDisabled,
            blockedByReadiness && styles.choiceRowBlocked,
            pressed && allowed && { backgroundColor: colors.rowHover },
            Platform.OS === 'web' && focusedRuntimeRowId === r.id
              ? ({ outlineWidth: 2, outlineStyle: 'solid', outlineColor: rowFocusRing, outlineOffset: 2 } as any)
              : null,
          ]}
        >
          <View style={styles.choiceMain}>
            <Text style={[
              styles.choiceText,
              selected && allowed && styles.choiceTextSelected,
              !allowed && styles.choiceTextDisabled,
            ]}>
              {r.label}
              {!supported && (
                <Text style={styles.choiceUnsupported}>  · 该 daemon 不支持</Text>
              )}
            </Text>
            {/* #623 —— 名字下面:建不了的原因(带修法,hub 原样给)/ 未检测 / 共用登录提醒 */}
            {supported && ready.note ? (
              <Text
                testID={blockedByReadiness ? `runtime-reason-${r.id}` : `runtime-unchecked-${r.id}`}
                style={[styles.readinessLine, blockedByReadiness ? styles.readinessBlocked : styles.readinessUnchecked]}
              >
                {ready.cliDetected ? '已检测到' : '未检测'}
              </Text>
            ) : null}
            {allowed && ready.sharedLoginWarning ? (
              <Text testID={`runtime-shared-${r.id}`} style={[styles.readinessLine, styles.readinessShared]}>
                {`⚠ ${ready.sharedLoginWarning}`}
              </Text>
            ) : null}
          </View>
          {selected && allowed ? (
            <Ionicons name="checkmark" size={18} color={colors.accent} />
          ) : null}
        </Pressable>
        {showNote ? (
          <Text style={[styles.hint, nested && styles.hintNested]}>{r.note}</Text>
        ) : null}
      </Fragment>
    );
  };
  const selectedHubProvider = shouldShowWizardHubProviders(runtimeId, opencodeGeneration) && selectedHubProviderId
    ? (wizardHubProviders ?? []).find(p => p.id === selectedHubProviderId) ?? null
    : null;
  const handleSelectWizardHubProvider = (opt: WizardHubProviderOption) => {
    if (selectedHubProviderId === opt.id) {
      setSelectedHubProviderId(null);
      return;
    }
    setSelectedHubProviderId(opt.id);
    if (opt.defaultModel) setModel(opt.defaultModel);
    if (runtimeId === 'codex-app-server') {
      setManagedModeState('');
      setManagedSelectionState(null);
      setProviderForm(EMPTY_PROVIDER_FORM);
      setProviderResetHint('');
    }
  };
  const handleSubmit = async () => {
    if (!canSubmit || busy) return;
    if (worktreeValidation.hasError) {
      const code = worktreeValidation.branch ?? worktreeValidation.baseBranch ?? worktreeValidation.worktreePath ?? worktreeValidation.workdir;
      setPhase('error');
      setMsg(code ? t(gitWorktreeErrorI18nKey(code)) : t('gitWorktree.error.git_worktree_invalid'));
      return;
    }
    const gate = codexSubmitGate({
      runtimeId,
      choice: providerForm.choice,
      baseUrl: providerForm.baseUrl,
      model: providerForm.model,
      apiKey: providerForm.apiKey,
    }, cfg.serverUrl);
    if (gate.action === 'block') {
      setPhase('error');
      setMsg(scrubSecret(t(providerIssueI18nKey(gate.issue)), providerForm.apiKey));
      return;
    }
    setPhase('creating');
    setMsg('');
    setProviderApplyNote(null);
    pendingHubProviderRef.current = null;

    const applyMode = selectedHubProvider
      ? wizardHubProviderApplyMode(runtimeId, opencodeGeneration)
      : 'none';
    let effectiveDaemonProvider = managedSelection;
    if (selectedHubProvider && applyMode === 'codex_daemon_bind') {
      setMsg(t('wizardHubProvider.bindingCodex', { label: selectedHubProvider.label }));
      const bindCtrl = new AbortController();
      const bound = await ensureCodexWizardHubProviderBinding(
        cfg,
        daemon.daemon_node_id,
        selectedHubProvider,
        model,
        bindCtrl.signal,
      );
      if (!pollAlive.current) return;
      if (!bound.ok) {
        setPhase('error');
        setMsg(t('wizardHubProvider.bindCodexFailed', { label: selectedHubProvider.label, error: bound.error }));
        return;
      }
      effectiveDaemonProvider = bound.daemonProvider;
      setMsg('');
    } else if (selectedHubProvider && applyMode === 'post_create_apply_hub_provider') {
      pendingHubProviderRef.current = { provider: selectedHubProvider };
    }

    // flags.copresence:true 只给「Codex（TUI 共存）」(codex-app-server),见 create-node-request.ts。
    const node_spec: CreateNodeRequest['node_spec'] = buildCreateNodeSpec({
      name, runtimeId, model, runtimeModels: runtime.models,
      permissionMode, maxTurns, budget,
      opencodeGeneration, opencodeUnsafeTools,
      codexAutoExecute,
      ...(effectiveDaemonProvider ? { daemonProvider: effectiveDaemonProvider } : {}),
      workdirField: workdirForRequest(workdirRoot, workdir),
      gitWorktreeField: gitWorktreeForRequest(worktreeForm),
    });
    submittedSpec.current = node_spec;
    const res = await createNode(cfg, {
      daemon_node_id: daemon.daemon_node_id,
      node_spec,
      ...(deptSupported && deptValue ? { department_id: deptValue } : {}),
    });
    if (res.ok) {
      // Hub accepted dispatch. Now POLL to confirm child registered.
      setRequestId(res.request_id ?? null);
      setPhase('awaiting_register');
      setMsg('创建请求已下发，正在监测子节点注册…');
    } else if (res.unconfirmed) {
      pendingHubProviderRef.current = null;
      recordOnboardingFunnelEvent({
        stage: 'node_created',
        outcome: 'offline',
        os: daemonHostPlatform(daemon) ?? detectClientOs(Platform.OS),
        runtime: runtimeId,
      });
      setPhase('error');
      setMsg(scrubSecret(`服务器未就绪：${res.error}`, providerForm.apiKey));
    } else {
      pendingHubProviderRef.current = null;
      recordOnboardingFunnelEvent({
        stage: 'node_created',
        outcome: 'failed',
        os: daemonHostPlatform(daemon) ?? detectClientOs(Platform.OS),
        runtime: runtimeId,
      });
      setPhase('error');
      setMsg(scrubSecret(`创建失败：${describeWindowsRuntimeRefusalError(res.error) ?? describeGitWorktreeError(res.error) ?? describeProviderCreateError(res) ?? describeOpenCodeCreateError(res) ?? describeNodeNameRejection(res.error, name, 'hub') ?? describeCopresenceError({ error: res.error, field: res.field, runtime: runtimeId }) ?? describeWorkdirError(res.error) ?? res.error}`, providerForm.apiKey));
    }
  };

  // ── render ─────────────────────────────────────────────────────────
  // #614 —— 主机 chip:节点会建在哪台机器上(图标 + daemon 名 + 主机名 + 在线点)。
  const hostChip = (
    <View
      style={styles.hostChip}
      testID="create-host-chip"
      accessibilityLabel={`将创建在 ${daemon.alias}${daemon.hostname ? ` (${daemon.hostname})` : ''}${daemon.online === true ? '，在线' : daemon.online === false ? '，离线' : ''}`}
    >
      <Ionicons name="server-outline" size={14} color={colors.accent} />
      <Text style={styles.hostChipName} numberOfLines={1}>{daemon.alias}</Text>
      {daemon.hostname ? <Text style={styles.hostChipHost} numberOfLines={1}>{daemon.hostname}</Text> : null}
      {typeof daemon.online === 'boolean' ? (
        <View testID="create-host-online" style={[styles.hostDot, { backgroundColor: daemon.online ? colors.running : colors.textMuted }]} />
      ) : null}
    </View>
  );

  // #614 —— 步骤条:编号圆 + 标题,三态(完成 = 勾 / 当前 = 实心强调色 / 未到 = 弱化)。
  // 只画 `steps` 里的步(被跳过的不占号),所以编号永远是连续的 1..n。
  const stepper = phase === 'form' && hasUsableRuntime ? (
    <View style={[styles.stepper, desktop && styles.stepperWide]} testID="create-stepper">
      {steps.map((k, i) => {
        const st = stepState(steps, cur, k);
        return (
          <Fragment key={k}>
            {i > 0 ? <View style={[styles.stepLine, desktop && styles.stepLineWide, st !== 'upcoming' && styles.stepLineDone]} /> : null}
            <View
              style={[styles.stepItem, desktop && styles.stepItemWide]}
              testID={`create-step-${k}`}
              accessibilityLabel={`第 ${i + 1} 步 ${STEP_TITLES[k]}${st === 'done' ? '，已完成' : st === 'current' ? '，当前' : ''}`}
            >
              <View
                testID={`create-step-dot-${st}`}
                style={[styles.stepDot, st === 'done' && styles.stepDotDone, st === 'current' && styles.stepDotCurrent]}
              >
                {st === 'done'
                  ? <Ionicons name="checkmark" size={14} color={colors.accent} />
                  : <Text style={[styles.stepNum, st === 'current' && styles.stepNumCurrent]}>{i + 1}</Text>}
              </View>
              <Text style={[styles.stepTitle, st === 'current' && styles.stepTitleCurrent, st === 'upcoming' && styles.stepTitleUpcoming]} numberOfLines={1}>
                {STEP_TITLES[k]}
              </Text>
            </View>
          </Fragment>
        );
      })}
    </View>
  ) : null;

  // 每一步的标题 + 一行说明。
  const stepHead = phase === 'form' && hasUsableRuntime ? (
    <View style={styles.stepHead} testID="create-step-head">
      <Text style={styles.stepHeadTitle}>{STEP_TITLES[cur]}</Text>
      <Text style={styles.stepHeadDesc}>
        {cur === 'model' ? `${runtimeDisplayLabel(RUNTIMES, runtime)} 使用的模型。` : STEP_DESCRIPTIONS[cur]}
      </Text>
    </View>
  ) : null;

  const body = !hasUsableRuntime ? (
      // (#3 nit ②) Daemon advertises only runtimes this App build doesn't
      // know about — refuse to ship a wizard that can't complete.
      <View style={styles.warnCard}>
        <Text style={styles.warnTitle}>⚠  App 太旧</Text>
        <Text style={styles.warnBody}>
          {daemon.alias} 声明支持 {daemon.runtimes_supported?.join(', ') || '—'}，App 当前认识的 runtime（{RUNTIMES.map(r => r.id).join(', ')}）都不在其中。
        </Text>
        <Text style={styles.warnHint}>
          升级 App 到带这些 runtime 的版本后再来；或选另一台 host_supervisor。
        </Text>
      </View>
    ) : phase !== 'form' ? (
      <View style={styles.statusBlock}>
        {busy ? <ActivityIndicator color={colors.accent} /> : null}
        <Text style={[
          styles.statusText,
          phase === 'done' && childUp && styles.statusOk,
          phase === 'error' && styles.statusErr,
        ]}>
          {phase === 'creating'
            ? ((showModelInfo && msg) || '正在下发创建请求…')
            : phase === 'awaiting_register'
              ? `正在确认 ${normalizeNodeName(name)} 启动…（约 45s）${msg ? `\n${msg}` : ''}`
              : phase === 'done' && childUp
                ? `✓ ${normalizeNodeName(name)} 已上线`
                : !showModelInfo && selectedHubProvider ? t('settings.modelDisplay.hidden') : msg}
        </Text>
        {showModelInfo && phase === 'done' && childUp && providerApplyNote ? (
          <Text
            testID="wizard-hub-provider-apply-note"
            style={[
              styles.hint,
              { textAlign: 'center' },
              providerApplyNote.ok ? styles.statusOk : styles.statusErr,
            ]}
          >
            {providerApplyNote.text}
          </Text>
        ) : null}
      </View>
    ) : (
      <>
        {cur === 'name' && (
          <View style={styles.section}>
            <Text style={styles.label}>节点名字</Text>
            <TextInput
              ref={nameInputRef}
              autoFocus
              value={name}
              onChangeText={setName}
              placeholder="例如 my-agent-1"
              placeholderTextColor={colors.textMuted}
              style={styles.input}
              autoCapitalize="none"
              autoCorrect={false}
              testID="create-name-input"
            />
            <Text testID="create-name-hint" style={[styles.hint, !nameCheck.ok && nameCheck.error !== 'empty' && styles.hintErr]}>
              {!nameCheck.ok && nameCheck.error !== 'empty' ? nameCheck.message : NODE_NAME_HINT}
            </Text>
            {/* #652 —— 名字可以是中文,文件夹(工作目录)必须是英文:单独一行显示、可改。
                与确认页「工作目录」同一个开关:daemon 不报 default_workdir_root 就不显示(它不认 workdir)。 */}
            {workdirRoot ? (
              <View style={styles.folderBlock}>
                <View style={styles.folderLine} testID="create-folder-row">
                  <Text style={styles.folderText} numberOfLines={1} testID="create-folder-value">
                    {`文件夹：${folder}`}
                  </Text>
                  <Pressable
                    testID="create-folder-edit"
                    onPress={() => setFolderOpen(o => !o)}
                    hitSlop={8}
                    accessibilityLabel={folderOpen ? '收起文件夹编辑' : '修改文件夹名'}
                    style={({ pressed }) => [styles.summaryEdit, pressed && { opacity: 0.6 }]}
                  >
                    <Text style={styles.summaryEditText}>{folderOpen ? '收起' : '改'}</Text>
                  </Pressable>
                </View>
                {folderOpen ? (
                  <TextInput
                    testID="create-folder-input"
                    autoFocus
                    value={folder}
                    onChangeText={setFolderEdited}
                    placeholder="例如 my-agent-1"
                    placeholderTextColor={colors.textMuted}
                    style={styles.input}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                ) : null}
                {folderOpen || folderErr ? (
                  <Text testID="create-folder-hint" style={[styles.hint, !!folderErr && styles.hintErr]}>
                    {folderErr ?? '文件夹名只能用小写英文字母、数字和 -，以字母开头；节点建在这个目录里。'}
                  </Text>
                ) : null}
              </View>
            ) : null}
          </View>
        )}

        {cur === 'runtime' && (
          <View style={styles.section}>
            <PaletteSearch
              value={choiceQuery}
              onChangeText={setChoiceQuery}
              placeholder="搜索 AI"
              accessibilityLabel="搜索 AI"
              testID="create-runtime-search"
            />
            <View testID="create-runtime-available-group" style={styles.availableGroup}>
              <RuntimeSetupGuide
                key={JSON.stringify([cfg.serverUrl, cfg.networkId, daemon.daemon_node_id])}
                host={daemon} selected={runtimeId} disabled={busy}
                supported={id => isRuntimeSupported(id) && !isRuntimeBlockedByWindowsBoundary(daemon, id)}
                allowed={isRuntimeAllowed}
                onChoose={id => {
                  const choice = RUNTIMES.find(r => r.id === id);
                  if (!choice || busy || !isRuntimeAllowed(id)) return;
                  setChoiceQuery('');
                  if (id !== runtimeId) selectRuntimeChoice(choice);
                }}
                install={installEntry}
                onInstall={runtimePartition.unavailableItems.some(item =>
                  item.runtime.id === INSTALLABLE_CODEX_RUNTIME_ID && item.canOneClickInstall)
                  ? handleStartCodexInstall : undefined}
                onRefreshInstall={handleRefreshCodexInstall}
                checking={recheckBusy} onRecheck={handleRecheckReadiness} feedback={recheckNote}
              >
                <View style={styles.runtimeGroupHeader}>
                  <PaletteSectionLabel
                    title={`可选 AI · ${runtimePartition.availableVisibleCount}`}
                    testID="create-runtime-group-main"
                  />
                </View>
              </RuntimeSetupGuide>
              {primaryRuntimes(RUNTIMES).map(r => {
                // 「高级」折叠:只挂在有折叠项的行下面(目前是 Grok → 共存模式·实验性),
                // 且只在该行(或其折叠项)被选中时出现,不给其他 runtime 添噪音。
                const kids = advancedRuntimesOf(RUNTIMES, r.id).filter(k => isRuntimeAllowed(k.id));
                if (!isRuntimeAllowed(r.id)) return kids.filter(k => runtimeMatchesQuery(k, choiceQuery)).map(k => renderRuntimeRow(k, false));
                const toggle = kids.length > 0 && showsAdvancedToggle(RUNTIMES, r.id, runtimeId);
                const open = advancedExpanded(RUNTIMES, r.id, runtimeId, advancedOpen);
                // 搜索：本行或折叠项命中才画；都不命中就整行收起（不把选中的 runtime 换成别的）。
                const anyVisible = runtimeMatchesQuery(r, choiceQuery) || (open && kids.some(k => runtimeMatchesQuery(k, choiceQuery)));
                if (!anyVisible) return null;
                return (
                  <Fragment key={r.id}>
                    {renderRuntimeRow(r, false)}
                    {toggle ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="高级"
                        accessibilityState={{ expanded: open }}
                        onPress={() => setAdvancedOpen(!open)}
                        hitSlop={6}
                        style={({ pressed }) => [styles.advancedToggle, pressed && { opacity: 0.6 }]}
                      >
                        <Ionicons name={open ? 'chevron-down' : 'chevron-forward'} size={13} color={colors.textMuted} />
                        <Text style={styles.advancedToggleText}>高级</Text>
                      </Pressable>
                    ) : null}
                    {open ? kids.map(k => renderRuntimeRow(k, true)) : null}
                  </Fragment>
                );
              })}
            </View>
            {runtimePartition.searchEmpty ? (
              <PaletteEmpty title={`没有匹配「${choiceQuery}」的 AI`} testID="create-runtime-search-empty" />
            ) : null}
            <UnavailableAiSection
              items={runtimePartition.unavailableItems}
              daemon={partitionDaemon}
              desktop={desktop}
              installEntry={installEntry}
              recheckBusy={recheckBusy}
              recheckNote={recheckNote}
              onStartCodexInstall={() => { void handleStartCodexInstall(); }}
              onRefreshCodexInstall={() => { void handleRefreshCodexInstall(); }}
              onRecheck={() => { void handleRecheckReadiness(); }}
              onCodexInstallControlFocusChange={focused => { codexInstallFocusedRef.current = focused; }}
            />
            {windowsGuidance ? (
              <View testID="wizard-windows-runtime-boundaries" style={styles.windowsBoundaryCard}>
                <View style={styles.windowsBoundaryHeader}>
                  <Ionicons name="desktop-outline" size={16} color={colors.accent} />
                  <Text style={styles.windowsBoundaryTitle}>{windowsGuidance.title}</Text>
                </View>
                <Text style={styles.windowsBoundarySummary}>{windowsGuidance.summary}</Text>
                {windowsGuidance.selectedBlockedReason ? (
                  <Text testID="wizard-windows-selected-blocked" style={styles.windowsSelectedBlocked}>
                    {windowsGuidance.selectedBlockedReason}
                  </Text>
                ) : null}
                <View style={styles.windowsBoundaryList}>
                  {windowsGuidance.unsupportedRows.map(row => (
                    <View key={row.runtimeId} testID={`wizard-windows-boundary-${row.runtimeId}`} style={styles.windowsBoundaryRow}>
                      <View style={styles.windowsBoundaryRowHead}>
                        <Text style={styles.windowsBoundaryRowName}>{row.label}</Text>
                        <Text style={styles.windowsBoundaryTag}>{row.shortTag}</Text>
                      </View>
                      <Text style={styles.windowsBoundaryRowDetail}>{row.detail}</Text>
                      {row.entryHint ? (
                        <Text style={styles.windowsBoundaryHint}>{row.entryHint}</Text>
                      ) : null}
                    </View>
                  ))}
                </View>
                <View style={styles.windowsActionRow}>
                  {windowsGuidance.canSwitchToClaudeSdk ? (
                    <Pressable
                      testID="wizard-windows-switch-claude-sdk"
                      accessibilityRole="button"
                      onPress={() => {
                        const claudeSdk = RUNTIMES.find(x => x.id === 'claude-agent-sdk');
                        if (claudeSdk && isRuntimeAllowed(claudeSdk.id)) selectRuntimeChoice(claudeSdk);
                      }}
                      style={({ pressed }) => [styles.windowsActionPrimary, pressed && { opacity: 0.75 }]}
                    >
                      <Text style={styles.windowsActionPrimaryText}>切换到 Claude Agent SDK</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    testID="wizard-windows-switch-host"
                    accessibilityRole="button"
                    onPress={onBack}
                    style={({ pressed }) => [styles.windowsActionSecondary, pressed && { opacity: 0.75 }]}
                  >
                    <Text style={styles.windowsActionSecondaryText}>改选其他服务器（Linux / macOS / WSL）</Text>
                  </Pressable>
                </View>
                <Pressable
                  testID="wizard-windows-cli-guide-toggle"
                  accessibilityRole="button"
                  accessibilityState={{ expanded: windowsCliGuideOpen }}
                  onPress={() => setWindowsCliGuideOpen(v => !v)}
                  style={({ pressed }) => [styles.windowsGuideToggle, pressed && { opacity: 0.7 }]}
                >
                  <Ionicons name={windowsCliGuideOpen ? 'chevron-down' : 'chevron-forward'} size={14} color={colors.accent} />
                  <Text style={styles.windowsGuideToggleText}>
                    {windowsCliGuideOpen ? '收起 Windows 本机命令行 / 共享服务接入指引' : '查看 Windows 本机命令行 / 共享服务接入指引'}
                  </Text>
                </Pressable>
                {windowsCliGuideOpen ? (
                  <View testID="wizard-windows-cli-guide-body" style={styles.windowsGuideBody}>
                    {windowsGuidance.cliGuides.map(item => (
                      <View key={item.id} testID={`wizard-windows-cli-guide-${item.id}`} style={styles.windowsGuideItem}>
                        <Text style={styles.windowsGuideItemTitle}>{item.title}</Text>
                        <Text style={styles.windowsGuideItemDetail}>{item.detail}</Text>
                        {item.command ? (
                          <Text selectable style={styles.windowsGuideCmd}>{item.command}</Text>
                        ) : null}
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : null}
            <View
              testID="runtime-install-live-region"
              accessibilityLiveRegion="polite"
              {...(Platform.OS === 'web' ? ({ role: 'status', 'aria-live': 'polite', 'aria-atomic': true } as any) : {})}
              style={styles.srOnlyLiveRegion}
            >
              <Text>{liveAnnouncement}</Text>
            </View>
            {runtimeId === 'opencode-cli' ? (
              <View testID="opencode-generation-options" style={styles.section}>
                <Text style={styles.label}>OpenCode 代际</Text>
                {(['v1', 'v2'] as const).map(g => (
                  <Pressable key={g} testID={`opencode-generation-${g}`} accessibilityRole="radio"
                    accessibilityState={{ checked: opencodeGeneration === g }}
                    aria-checked={opencodeGeneration === g}
                    onPress={() => { setOpenCodeGeneration(g); setOpenCodeUnsafeTools(false); setSelectedHubProviderId(null); }}
                    style={[styles.choiceRow, opencodeGeneration === g && styles.choiceRowSelected]}>
                    <Text style={styles.choiceText}>{OPENCODE_GENERATION_LABELS[g]}</Text>
                  </Pressable>
                ))}
                {opencodeGeneration === 'v2' ? (
                  <>
                    <Text testID="opencode-v2-warning" style={styles.hint}>{OPENCODE_V2_WARNING}</Text>
                    <Text style={styles.hint}>runtime 可用性标记不代表 V2 就绪；目标 daemon 仍会校验准确版本、授权和启动结果。</Text>
                    <Pressable testID="opencode-v2-consent" accessibilityRole="checkbox"
                      accessibilityState={{ checked: opencodeUnsafeTools }}
                      aria-checked={opencodeUnsafeTools}
                      onPress={() => setOpenCodeUnsafeTools(v => !v)} style={styles.choiceRow}>
                      <Ionicons name={opencodeUnsafeTools ? 'checkbox' : 'square-outline'} size={20} color={colors.accent} />
                      <Text style={[styles.choiceText, { flex: 1 }]}>我了解风险，仅用于可信任务，允许所有本地工具</Text>
                    </Pressable>
                  </>
                ) : <Text testID="opencode-v1-mode-note" style={styles.hint}>{OPENCODE_V1_NOTE}</Text>}
              </View>
            ) : null}
            {providerResetHint ? <Text testID="provider-reset-hint" style={styles.hint}>{providerResetHint}</Text> : null}
            {showModelInfo && runtimeId !== 'opencode-cli' ? (
              <WizardHubProviderPicker
                providers={wizardHubProviders}
                loading={wizardHubProvidersLoading}
                runtimeId={runtimeId}
                opencodeGeneration={opencodeGeneration}
                selectedProviderId={selectedHubProviderId}
                onSelect={handleSelectWizardHubProvider}
                onOpenHubProviders={onOpenHubProviders}
              />
            ) : null}
            {surface.kind === 'codex' ? (
              <>
                <View testID="codex-auto-execute-options" style={styles.section}>
                  <Pressable
                    testID="codex-auto-execute-consent"
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: codexAutoExecute }}
                    aria-checked={codexAutoExecute}
                    onPress={() => setCodexAutoExecute(v => !v)}
                    style={styles.choiceRow}
                  >
                    <Ionicons name={codexAutoExecute ? 'checkbox' : 'square-outline'} size={20} color={colors.accent} />
                    <Text style={[styles.choiceText, { flex: 1 }]}>
                      自动执行（不弹确认）— 与本地 Codex 默认最高权限一致
                    </Text>
                  </Pressable>
                  {!codexAutoExecute ? (
                    <Text style={styles.hint}>关闭后创建节点不会下发 approvalPolicy / sandboxMode;行为接近 `anet node create --no-yolo`。</Text>
                  ) : null}
                </View>
                {showModelInfo && runtimeId === 'codex-sdk' ? (
                  <View style={styles.section}>
                    <Text style={styles.label}>模型（可选，留空跟随账号默认）</Text>
                    <TextInput
                      testID="codex-sdk-optional-model"
                      value={model}
                      onChangeText={setModel}
                      placeholder="留空跟随账号默认，或手填模型 ID"
                      placeholderTextColor={colors.textMuted}
                      style={styles.input}
                      autoCapitalize="none"
                      autoCorrect={false}
                    />
                  </View>
                ) : null}
                {showModelInfo && runtimeId === 'codex-app-server' ? <DaemonCreateProvider key={managedIdentity} cfg={cfg}
                  daemonId={daemon.daemon_node_id} identity={managedIdentity} enabled={managedMode}
                  onMode={enabled => { setManagedModeState(enabled ? managedIdentity : ''); setManagedSelectionState(null); setProviderForm(EMPTY_PROVIDER_FORM); if (enabled) setSelectedHubProviderId(null); }}
                  onSelection={value => setManagedSelectionState(value ? { identity: managedIdentity, value } : null)} /> : null}
                {showModelInfo && !managedMode ? <CodexProviderFields
                  runtimeId={runtimeId}
                  value={providerForm}
                  issues={providerIssues}
                  transportOk={transportOk}
                  hubBlocked={providerForm.choice !== 'none' && providerIssues.length === 0}
                  onChange={next => { setProviderForm(next); setProviderResetHint(''); if (next.choice !== 'none') setSelectedHubProviderId(null); }}
                /> : null}
              </>
            ) : null}
            <DaemonRuntimeProviders
              daemon={daemon}
              rows={daemonProviderRows}
              read={daemonProviderRead}
              runtimeId={runtimeId}
              opencodeGeneration={opencodeGeneration}
              onSelectModel={setModel}
            />
          </View>
        )}

        {cur === 'model' && (
          !showModelInfo ? <ModelInfoHidden /> :
          <View style={styles.section}>
            <WizardHubProviderPicker
              providers={wizardHubProviders}
              loading={wizardHubProvidersLoading}
              runtimeId={runtimeId}
              opencodeGeneration={opencodeGeneration}
              selectedProviderId={selectedHubProviderId}
              onSelect={handleSelectWizardHubProvider}
              onOpenHubProviders={onOpenHubProviders}
            />
            {/* #614 —— 只有 ≥ 2 个可选模型时才有这一步;0 个(跟随宿主登录)/ 1 个写在确认页那一行里。
                版式与模型命令面板一致:搜索 + provider 分组(带计数) + 当前项 ✓。 */}
            <PaletteSearch
              value={choiceQuery}
              onChangeText={setChoiceQuery}
              placeholder="搜索模型"
              accessibilityLabel="搜索模型"
              testID="create-model-search"
            />
            {filteredModelGroups(runtime.models, choiceQuery).length === 0 ? (
              <PaletteEmpty title={`没有匹配「${choiceQuery}」的模型`} testID="create-model-empty" />
            ) : null}
            {filteredModelGroups(runtime.models, choiceQuery).map(group => (
              <View key={group.provider} style={styles.choiceList}>
                <PaletteSectionLabel title={`${group.provider} · ${group.count}`} testID={`create-model-group-${group.provider}`} />
                {group.models.map(m => (
                  <Pressable
                    key={m}
                    testID={`create-model-pick-${m}`}
                    onPress={() => setModel(m)}
                    style={({ pressed }) => [
                      styles.choiceRow,
                      model === m && styles.choiceRowSelected,
                      pressed && { opacity: 0.85 },
                    ]}
                  >
                    <Text style={[styles.choiceText, model === m && styles.choiceTextSelected]}>
                      {m}
                    </Text>
                    {model === m ? <Ionicons name="checkmark" size={18} color={colors.accent} /> : null}
                  </Pressable>
                ))}
              </View>
            ))}
            {surface.kind === 'opencode-native' ? (
              <OpenCodeProviderNote
                cfg={cfg}
                generation={opencodeGeneration}
                hostNodes={hostOpenCodeV2Nodes}
                onProviderChanged={() => setProviderRefreshTick(n => n + 1)}
              />
            ) : null}
            {runtimeId === 'opencode-cli' && opencodeGeneration === 'v2' ? (
              <View style={styles.section}>
                <Text style={styles.label}>目标机器已配置的 provider/model</Text>
                <View testID="opencode-v2-model-choices" style={styles.choiceList}>
                  {daemonModelChoices.map(m => (
                    <Pressable key={m} testID={`opencode-v2-model-choice-${m}`} accessibilityRole="button" accessibilityLabel={`选择模型 ${m}`} onPress={() => setModel(m)} style={[styles.choiceRow, model === m && styles.choiceRowSelected]}>
                      <Text style={[styles.choiceText, model === m && styles.choiceTextSelected]}>{m}</Text>
                      {model === m ? <Ionicons name="checkmark" size={18} color={colors.accent} /> : null}
                    </Pressable>
                  ))}
                </View>
                <TextInput testID="opencode-v2-model" value={model} onChangeText={setModel}
                  autoCapitalize="none" autoCorrect={false} placeholder="provider/model" style={styles.input} />
                <Text testID="opencode-v2-model-hint" style={[styles.hint, !!openCodeError && styles.hintErr]}>
                  {openCodeError ?? '点选目标机器已上报的模型，或手填 provider/model；创建后也可在对话模型栏或节点设置随时配置 332+ Provider / Key / OAuth / 自定义 Provider。'}
                </Text>
              </View>
            ) : null}
          </View>
        )}

        {cur === 'params' && (
          <View style={styles.section} testID="create-params-step">
            {/* #591 —— 只显示这个 runtime 真会读的设置(矩阵与依据见 create-node-request.ts)。
                #614 —— 一项都没有的 runtime 不进这一步(create-node-steps.ts),确认页一行说明。 */}
            {params.includes('permissionMode') ? (
              <>
                <Text style={styles.label}>permissionMode</Text>
                <View style={styles.choiceList} testID="create-param-permissionMode">
                  {PERMISSION_MODES.map(m => (
                    <Pressable
                      key={m}
                      onPress={() => setPermissionMode(m)}
                      style={({ pressed }) => [
                        styles.choiceRow,
                        permissionMode === m && styles.choiceRowSelected,
                        pressed && { opacity: 0.85 },
                      ]}
                    >
                      <Text style={[styles.choiceText, permissionMode === m && styles.choiceTextSelected]}>
                        {m}
                      </Text>
                      {permissionMode === m ? <Ionicons name="checkmark" size={18} color={colors.accent} /> : null}
                    </Pressable>
                  ))}
                </View>
              </>
            ) : null}

            {params.includes('maxTurns') || params.includes('budget') ? (
              <>
                <Text style={[styles.label, params.includes('permissionMode') && { marginTop: spacing.lg }]}>限制（可空）</Text>
                <View style={styles.row3}>
                  {params.includes('maxTurns') ? (
                    <View style={styles.row3Cell} testID="create-param-maxTurns">
                      <Text style={styles.subLabel}>maxTurns</Text>
                      <TextInput
                        value={maxTurns}
                        onChangeText={setMaxTurns}
                        placeholder="—"
                        placeholderTextColor={colors.textMuted}
                        style={styles.input}
                        keyboardType="numeric"
                      />
                    </View>
                  ) : null}
                  {params.includes('budget') ? (
                    <View style={styles.row3Cell} testID="create-param-budget">
                      <Text style={styles.subLabel}>budget（美元）</Text>
                      <TextInput
                        value={budget}
                        onChangeText={setBudget}
                        placeholder="—"
                        placeholderTextColor={colors.textMuted}
                        style={styles.input}
                        keyboardType="numeric"
                      />
                    </View>
                  ) : null}
                </View>
              </>
            ) : null}
          </View>
        )}

        {cur === 'confirm' && (
          <View style={styles.section}>
            {skippedLine ? (
              // #614 —— 被跳过的步骤(没有可选项)的信息,集中成确认页上的一行。
              <View style={styles.skippedNote} testID="create-skipped-note">
                <Ionicons name="information-circle-outline" size={16} color={colors.accent} />
                <Text style={styles.skippedNoteText}>{skippedLine}</Text>
              </View>
            ) : null}
            <View style={styles.summaryCard}>
              <SummaryRow k="服务器" v={`${daemon.alias} (${daemon.hostname || '—'})`} />
              <Divider />
              <View style={styles.summaryRow}>
                <Text style={styles.summaryKey}>名字</Text>
                <View style={styles.summaryValWithAction}>
                  <Text style={styles.summaryVal} numberOfLines={2} testID="create-name-summary">{normalizeNodeName(name) || '—'}</Text>
                  <Pressable testID="create-name-edit" accessibilityRole="button" accessibilityLabel="修改节点名字"
                    hitSlop={8} onPress={() => setStep('name')}
                    style={({ pressed }) => [styles.summaryEdit, pressed && { opacity: 0.6 }]}>
                    <Text style={styles.summaryEditText}>修改</Text>
                  </Pressable>
                </View>
              </View>
              <Divider />
              <SummaryRow k="Runtime" v={runtimeDisplayLabel(RUNTIMES, runtime)} />
              {runtimeId === 'opencode-cli' ? (
                <><Divider /><SummaryRow k="代际 / 模式" v={OPENCODE_GENERATION_LABELS[opencodeGeneration]} /></>
              ) : null}
              {showModelInfo ? <><Divider />
                <SummaryRow k="模型" v={managedSelection?.model || model.trim() || runtime.models[0] || '跟随宿主登录'} />
              </> : null}
              {showModelInfo && managedSelection ? <><Divider /><SummaryRow k={t('providerManagement.create.summary')}
                v={`${managedSelection.provider_id} · ${managedSelection.auth_id} · r${managedSelection.revision}`} /></> : null}
              {showModelInfo && selectedHubProvider ? (
                <>
                  <Divider />
                  <SummaryRow
                    k={t('wizardHubProvider.summaryLabel')}
                    v={wizardHubProviderApplyMode(runtimeId, opencodeGeneration) === 'codex_daemon_bind'
                      ? t('wizardHubProvider.summaryCodex', { label: selectedHubProvider.label })
                      : t('wizardHubProvider.summaryPostCreate', { label: selectedHubProvider.label })}
                  />
                </>
              ) : null}
              {showModelInfo && surface.kind === 'codex' && providerForm.choice !== 'none' ? (
                <>
                  <Divider />
                  <SummaryRow
                    k={t('provider.summaryLabel')}
                    v={`${t(presetLabelKey(providerSummary(providerForm).preset))} · ${providerSummary(providerForm).model || '—'} · ${t('provider.credential.entered')}`}
                  />
                </>
              ) : null}
              {params.includes('permissionMode') ? (
                <>
                  <Divider />
                  <SummaryRow k="permissionMode" v={permissionMode} />
                </>
              ) : null}
              {params.includes('maxTurns') || params.includes('budget') ? (
                <>
                  <Divider />
                  <SummaryRow k="maxTurns / budget" v={`${maxTurns || '—'} / ${budget || '—'}`} />
                </>
              ) : null}
              {workdirRoot ? (
                <>
                  <Divider />
                  <View style={styles.summaryRow} testID="create-workdir-row">
                    <Text style={styles.summaryKey}>工作目录</Text>
                    <View style={styles.summaryValWithAction}>
                    <Text style={styles.summaryVal} numberOfLines={2} testID="create-workdir-value">{workdir}</Text>
                    <Pressable
                      testID="create-workdir-edit"
                      onPress={() => setWorkdirOpen(o => !o)}
                      hitSlop={8}
                      accessibilityLabel={workdirOpen ? '收起工作目录编辑' : '修改工作目录'}
                      style={({ pressed }) => [styles.summaryEdit, pressed && { opacity: 0.6 }]}
                    >
                      <Text style={styles.summaryEditText}>{workdirOpen ? '收起' : '改'}</Text>
                    </Pressable>
                    </View>
                  </View>
                  {workdirOpen ? (
                    <View style={styles.summaryEditor}>
                      <TextInput
                        testID="create-workdir-input"
                        autoFocus
                        value={workdir}
                        onChangeText={setWorkdirEdited}
                        placeholder={defaultWorkdir(workdirRoot, folder)}
                        placeholderTextColor={colors.textMuted}
                        style={styles.input}
                        autoCapitalize="none"
                        autoCorrect={false}
                      />
                      <Text style={[styles.hint, !!workdirErr && styles.hintErr]}>
                        {workdirErr ?? '每个节点一个独立目录；不存在会自动创建。'}
                      </Text>
                    </View>
                  ) : workdirErr ? (
                    <Text style={[styles.hint, styles.hintErr, styles.summaryEditor]}>{workdirErr}</Text>
                  ) : null}
                </>
              ) : null}
              <Divider />
              <GitWorktreeWizardSection
                value={worktreeForm}
                validation={worktreeValidation}
                onChange={setWorktreeForm}
              />
              {deptSupported ? (
                <>
                  <Divider />
                  <View style={styles.summaryRow} testID="create-department-row">
                    <Text style={styles.summaryKey}>所属部门</Text>
                    <View style={styles.summaryValWithAction}>
                    <Text style={styles.summaryVal} numberOfLines={1} testID="create-department-value">{departmentLabel(deptChoices, deptValue)}</Text>
                    <Pressable
                      testID="create-department-edit"
                      onPress={() => setDeptOpen(o => !o)}
                      hitSlop={8}
                      accessibilityLabel={deptOpen ? '收起所属部门' : '修改所属部门'}
                      style={({ pressed }) => [styles.summaryEdit, pressed && { opacity: 0.6 }]}
                    >
                      <Text style={styles.summaryEditText}>{deptOpen ? '收起' : '改'}</Text>
                    </Pressable>
                    </View>
                  </View>
                  {deptOpen ? (
                    <View style={styles.summaryEditor} testID="create-department-list">
                      {[{ id: null as string | null, name: '暂不分配', depth: 0 }, ...deptChoices].map(c => (
                        <Pressable
                          key={c.id ?? '__none'}
                          testID={c.id ? `create-department-${c.id}` : 'create-department-none'}
                          accessibilityRole="radio"
                          accessibilityState={{ selected: deptValue === c.id }}
                          onPress={() => { setDeptValue(c.id); setDeptOpen(false); }}
                          style={({ pressed }) => [styles.deptOption, pressed && { opacity: 0.6 }]}
                        >
                          <Text style={[styles.deptOptionText, { paddingLeft: c.depth * spacing.md }, deptValue === c.id && styles.deptOptionOn]} numberOfLines={1}>{c.name}</Text>
                          {deptValue === c.id ? <Ionicons name="checkmark" size={18} color={colors.accent} /> : null}
                        </Pressable>
                      ))}
                      <Text style={styles.hint}>{deptValue ? '节点第一次上线时放进这个部门。' : '不分配部门：以后可以在「组织与权限」里再调整。'}</Text>
                    </View>
                  ) : null}
                </>
              ) : null}
            </View>
            {runtimeId === 'opencode-cli' && opencodeGeneration === 'v2' ? (
              <Text testID="opencode-v2-confirm-warning" style={styles.hint}>{OPENCODE_V2_WARNING} 已显式允许所有本地工具。</Text>
            ) : null}
            {showModelInfo && surface.kind === 'codex' && providerForm.choice !== 'none' && providerIssues.length === 0 ? (
              <Text testID="codex-provider-confirm-banner" style={styles.hint}>{t('provider.err.hub_not_ready')}</Text>
            ) : null}
            {showModelInfo && surface.kind === 'codex' && providerForm.choice !== 'none' ? (
              <ProviderConfigDemo
                key={providerForm.choice}
                runtimeId={runtimeId}
                value={providerForm}
                transportOk={transportOk}
                onClearKey={() => setProviderForm(form => ({ ...form, apiKey: '' }))}
              />
            ) : null}
          </View>
        )}
      </>
    );

  const footerButtons = (
    <>
      {phase === 'form' ? (
        <>
          <Pressable
            onPress={prevStep === null ? onBack : () => setStep(prevStep)}
            style={({ pressed }) => [styles.secondaryBtn, desktop && styles.btnWide, pressed && { opacity: 0.7 }]}
          >
            <Text style={styles.secondaryBtnText}>{prevStep === null ? '返回服务器' : '上一步'}</Text>
          </Pressable>
          {nextStep !== null ? (
            <Pressable
              testID="create-node-next"
              accessibilityRole="button"
              aria-disabled={!canNext}
              disabled={!canNext}
              onPress={() => { if (canNext) setStep(nextStep); }}
              style={({ pressed }) => [
                styles.primaryBtn,
              desktop && styles.btnWide,
                !canNext && styles.primaryBtnDisabled,
                pressed && canNext && { opacity: 0.8 },
              ]}
            >
              <Text style={[styles.primaryBtnText, !canNext && styles.primaryBtnTextDisabled]}>
                下一步
              </Text>
            </Pressable>
          ) : (
            <Pressable
              testID="create-node-submit"
              accessibilityRole="button"
              aria-disabled={!canSubmit}
              disabled={!canSubmit}
              onPress={handleSubmit}
              style={({ pressed }) => [
                styles.primaryBtn,
              desktop && styles.btnWide,
                !canSubmit && styles.primaryBtnDisabled,
                pressed && canSubmit && { opacity: 0.8 },
              ]}
            >
              <Text style={[styles.primaryBtnText, !canSubmit && styles.primaryBtnTextDisabled]}>创建节点</Text>
            </Pressable>
          )}
        </>
      ) : (
        <>
          {phase === 'error' && windowsGuidance ? (
            <Pressable
              testID="wizard-error-switch-host"
              accessibilityRole="button"
              onPress={onBack}
              style={({ pressed }) => [styles.secondaryBtn, desktop && styles.btnWide, pressed && { opacity: 0.7 }]}
            >
              <Text style={styles.secondaryBtnText}>改选其他服务器</Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={phase === 'error' ? () => setPhase('form') : onExit}
            disabled={busy}
            style={({ pressed }) => [
              styles.primaryBtn,
                desktop && styles.btnWide,
              busy && styles.primaryBtnDisabled,
              pressed && !busy && { opacity: 0.8 },
            ]}
          >
            <Text style={[styles.primaryBtnText, busy && styles.primaryBtnTextDisabled]}>
              {busy
                ? '请稍候…'
                : phase === 'error'
                  ? '返回修改'
                  : phase === 'done' && childUp
                    ? '完成'
                    : phase === 'done'
                      ? '去 Agents 查看'
                      : '完成'}
            </Text>
          </Pressable>
        </>
      )}
    </>
  );

  // The "已有项目 / 已有会话 / 新会话" entry used to sit above the header, which pushed the
  // header 42px below the status-bar inset and failed the app-wide layout sweep (case
  // "wizard", column b). It belongs in the body: the header must stay at the top.
  const sourceEntry = phase === 'form' ? (
    <Pressable ref={sourceEntryRef} testID="create-source-open" accessibilityRole="button" accessibilityLabel="从已有项目或会话创建（OpenCode V2）" onPress={handleSourceEntryPress}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginHorizontal: spacing.md, marginTop: spacing.md,
        paddingVertical: spacing.md, paddingHorizontal: spacing.md, borderRadius: radius.surface, borderWidth: 1, borderColor: colors.border,
        backgroundColor: colors.card, opacity: pressed ? 0.7 : 1 })}>
      <View style={{ width: 32, height: 32, borderRadius: radius.control, backgroundColor: colors.tonalBg, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="folder-open-outline" size={18} color={colors.accent} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ color: colors.text, fontSize: typeScale.body, fontWeight: '600' }} numberOfLines={1}>从已有项目或会话创建</Text>
        <Text style={{ color: colors.textSecondary, fontSize: typeScale.small }} numberOfLines={2} testID="create-source-subtitle">{sourceSubtitle}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
    </Pressable>
  ) : null;

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {/* Header */}
      {sourceOpen ? (
        <NodeSourceLauncher
          cfg={cfg}
          daemonNodeId={daemon.daemon_node_id}
          daemonLabel={daemon.alias}
          daemonOnline={daemon.online !== false}
          onClose={handleSourceClose}
          onReturnDirectCreate={handleReturnDirectCreate}
        />
      ) : null}
      {paneShowsBack(desktop) ? (
        <View style={styles.header} testID="screen-header">
          <Pressable
            testID={PANE_BACK_TEST_ID}
            style={({ pressed }) => [styles.headerBtn, pressed && { opacity: 0.6 }]}
            onPress={busy ? () => { /* ignore back mid-create */ } : onBack}
            hitSlop={8}
            accessibilityLabel="返回服务器选择"
          >
            <Ionicons name="chevron-back" size={26} color={busy ? colors.textMuted : colors.text} />
          </Pressable>
          <Text style={styles.headerTitle}>新建节点</Text>
          <View style={styles.headerBtn} />
        </View>
      ) : (
        <View style={[styles.header, styles.headerWide]} testID="screen-header">
          <Text style={[styles.headerTitle, styles.headerTitleWide]}>新建节点</Text>
        </View>
      )}

      {desktop ? (
        // 桌面:内容放进居中的卡片(最宽 720),按钮在卡片底部,而不是钉在窗口最底下。
        <ScrollView
          style={styles.bodyScroll}
          contentContainerStyle={styles.desktopScroll}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.card} testID="create-wizard-card">
            <View style={styles.cardHeader}>
              {hostChip}
              {stepper}
            </View>
            <View style={styles.cardBody} testID="create-step-body">
              {sourceEntry}
              {stepHead}
              {body}
            </View>
            <View style={[styles.footer, styles.footerWide]} testID="create-wizard-footer">
              {footerButtons}
            </View>
          </View>
        </ScrollView>
      ) : (
        // 手机:主机 chip + 步骤条在上,内容滚动,按钮固定在底部(原有手机布局)。
        <>
          <View style={styles.phoneTop}>
            {hostChip}
            {stepper}
          </View>
          <ScrollView
            style={styles.bodyScroll}
            contentContainerStyle={styles.bodyContent}
            keyboardShouldPersistTaps="handled"
          >
            <View testID="create-step-body">
              {sourceEntry}
              {stepHead}
              {body}
            </View>
          </ScrollView>
          <View style={styles.footer} testID="create-wizard-footer">
            {footerButtons}
          </View>
        </>
      )}
    </KeyboardAvoidingView>
  );
}

// ── small bits ───────────────────────────────────────────────────────

function SummaryRow({ k, v }: { k: string; v: string }) {
  return (
    <View style={styles.summaryRow}>
      <Text style={styles.summaryKey}>{k}</Text>
      <Text style={styles.summaryVal} numberOfLines={2}>{v}</Text>
    </View>
  );
}

function Divider() {
  return <View style={styles.divider} />;
}

// ── styles ───────────────────────────────────────────────────────────

const makeStyles = () => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    borderBottomColor: colors.border,
    borderBottomWidth: 1,
  },
  headerBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { color: colors.text, fontSize: 17, fontWeight: '600', flex: 1, textAlign: 'center' },
  // Desktop: title on the content's left edge, same header height as the phone one (40 + 2×8 + 1).
  headerWide: { paddingHorizontal: spacing.lg, minHeight: 57 },
  headerTitleWide: { textAlign: 'left' },

  // ── #614 主机 chip ──
  hostChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    maxWidth: '100%',
    gap: spacing.xs + 2,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    borderRadius: radius.pill,
    backgroundColor: colors.tonalBg,
  },
  hostChipName: { color: colors.text, fontSize: typeScale.small, fontWeight: '600', flexShrink: 1 },
  hostChipHost: { color: colors.textSecondary, fontSize: typeScale.small, flexShrink: 1 },
  hostDot: { width: 8, height: 8, borderRadius: radius.pill },

  // ── #614 步骤条:编号圆 + 标题,三态 ──
  // 手机:圆在上、标题在下,连线对齐圆心;桌面:圆与标题并排。
  stepper: { flexDirection: 'row', alignItems: 'flex-start' },
  stepperWide: { alignItems: 'center' },
  stepItem: { alignItems: 'center', gap: spacing.xs, minWidth: 44 },
  stepItemWide: { flexDirection: 'row', gap: spacing.sm, minWidth: 0 },
  stepLine: { flex: 1, height: 2, marginTop: 11, marginHorizontal: -spacing.xs, borderRadius: radius.pill, backgroundColor: colors.border },
  stepLineWide: { marginTop: 0, marginHorizontal: spacing.md },
  stepLineDone: { backgroundColor: colors.accent },
  stepDot: {
    width: 24,
    height: 24,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  stepDotDone: { borderColor: colors.tonalBg, backgroundColor: colors.tonalBg },
  stepDotCurrent: { borderColor: colors.accent, backgroundColor: colors.accent },
  stepNum: { color: colors.textMuted, fontSize: typeScale.small, fontWeight: '600' },
  stepNumCurrent: { color: colors.onAccent },
  stepTitle: { color: colors.textSecondary, fontSize: typeScale.small },
  stepTitleCurrent: { color: colors.accent, fontWeight: '600' },
  stepTitleUpcoming: { color: colors.textMuted },

  // ── #614 每步标题 + 一行说明 ──
  stepHead: { gap: spacing.xs, marginBottom: spacing.lg },
  stepHeadTitle: { color: colors.text, fontSize: typeScale.title, fontWeight: '600' },
  stepHeadDesc: { color: colors.textSecondary, fontSize: typeScale.small, lineHeight: 18 },

  // 手机顶部:chip + 步骤条
  phoneTop: {
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
    borderBottomColor: colors.border,
    borderBottomWidth: 1,
  },

  bodyScroll: { flex: 1 },
  bodyContent: { padding: spacing.lg },

  // ── #614 桌面:居中卡片(最宽 720),按钮在卡片底部 ──
  desktopScroll: { flexGrow: 1, alignItems: 'center', paddingHorizontal: spacing.xl, paddingVertical: spacing.xl },
  card: {
    width: '100%',
    maxWidth: 720,
    backgroundColor: colors.card,
    borderRadius: radius.surface,
    ...elevated('raised'),
  },
  cardHeader: {
    gap: spacing.lg,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xl,
    paddingBottom: spacing.lg,
    borderBottomColor: colors.border,
    borderBottomWidth: 1,
  },
  cardBody: { paddingHorizontal: spacing.xl, paddingTop: spacing.xl, paddingBottom: spacing.lg },

  section: { gap: spacing.sm },
  availableGroup: { width: '100%', gap: spacing.xs },
  runtimeGroupHeader: { minHeight: 44, justifyContent: 'center' },
  srOnlyLiveRegion: {
    position: 'absolute',
    left: -9999,
    top: 0,
    width: 1,
    height: 1,
    overflow: 'hidden',
    pointerEvents: 'none',
  },
  label: { color: colors.textMuted, fontSize: 12 },
  subLabel: { color: colors.textMuted, fontSize: 11 },
  hint: { color: colors.textMuted, fontSize: 11 },
  hintErr: { color: colors.failed },

  input: {
    backgroundColor: colors.inputBg,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.control,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    color: colors.text,
    fontSize: 14,
  },

  choiceList: { gap: 2 },
  // 与模型命令面板同一套行:默认无底色、无边框,当前项 = 浅灰底 + 右侧 ✓。
  choiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    borderRadius: radius.item,
    paddingHorizontal: 10,
    paddingVertical: spacing.xs,
  },
  choiceRowSelected: { backgroundColor: colors.inputBg },
  choiceRowDisabled: { opacity: 0.55, backgroundColor: colors.bg },
  choiceText: { color: colors.text, fontSize: 14 },
  choiceTextSelected: { color: colors.text, fontWeight: '600' },
  choiceTextDisabled: { color: colors.textMuted },
  choiceUnsupported: { color: colors.textMuted, fontSize: 11 },
  // #623 —— 被 runtime_readiness 判为建不了:灰底、名字弱化,但原因那行用语义红、不跟着变淡(要看得清修法)。
  choiceRowBlocked: { backgroundColor: colors.bg, borderStyle: 'dashed' },
  choiceMain: { flex: 1, minWidth: 0, gap: 2 },
  readinessLine: { fontSize: 12, lineHeight: 17 },
  readinessBlocked: { color: colors.failed },
  readinessUnchecked: { color: colors.textMuted },
  readinessShared: { color: colors.blocked },
  // 「高级」折叠开关 + 折叠里的行:紧凑,缩进一级,不抢主列表的视觉权重。
  advancedToggle: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', paddingVertical: 2, paddingHorizontal: spacing.xs },
  advancedToggleText: { color: colors.textMuted, fontSize: 12 },
  choiceRowNested: { marginLeft: spacing.lg },
  hintNested: { marginLeft: spacing.lg, color: colors.blocked },

  row3: { flexDirection: 'row', gap: spacing.sm },
  row3Cell: { flex: 1, gap: spacing.xs },

  summaryCard: {
    backgroundColor: colors.card,
    borderRadius: radius.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  // #614 —— 确认页上「被跳过的步骤」那一行
  skippedNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.control,
    backgroundColor: colors.tonalBg,
  },
  skippedNoteText: { color: colors.text, fontSize: typeScale.small, lineHeight: 18, flex: 1 },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  summaryKey: { color: colors.textMuted, fontSize: 12, flexShrink: 0 },
  summaryVal: { color: colors.text, fontSize: 13, textAlign: 'right', flex: 1 },
  // 「改」:值列右侧一个紧凑的文字按钮;行的左右内边距与其他确认行一致(同一个 summaryRow)。
  // 值 +「改」共一条中线(「改」是 CJK 字形,行盒比 ASCII 路径高,顶对齐会差 1–2px)。
  summaryValWithAction: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  summaryEdit: { flexShrink: 0 },
  // #652 —— 第 1 步「文件夹：…」一行:左边与名字输入框对齐(同一 section,无额外缩进)。
  folderBlock: { gap: spacing.xs },
  folderLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  folderText: { flex: 1, minWidth: 0, color: colors.text, fontSize: 13 },
  summaryEditText: { color: colors.accent, fontSize: 13, fontWeight: '600' },
  deptOption: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10, gap: spacing.sm },
  deptOptionText: { flex: 1, fontSize: 14, color: colors.text },
  deptOptionOn: { color: colors.accent, fontWeight: '600' },
  summaryEditor: { gap: spacing.xs, paddingHorizontal: spacing.lg, paddingBottom: spacing.md },
  divider: { height: 1, backgroundColor: colors.border, marginLeft: spacing.lg },

  statusBlock: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xl },
  statusText: { color: colors.textSecondary, fontSize: 14, textAlign: 'center' },
  statusOk: { color: colors.running, fontWeight: '600' },
  statusErr: { color: colors.failed },

  footer: {
    flexDirection: 'row',
    gap: spacing.md,
    padding: spacing.lg,
    borderTopColor: colors.border,
    borderTopWidth: 1,
  },
  // 桌面:按钮靠右、定宽,在卡片底部;手机保持两颗等宽按钮钉在底部。
  footerWide: { justifyContent: 'flex-end', paddingHorizontal: spacing.xl },
  primaryBtn: { ...buttonStyle('primary'), flex: 1 },
  btnWide: { flex: -1, minWidth: 120 },
  primaryBtnDisabled: { backgroundColor: colors.border },
  primaryBtnText: { ...buttonTextStyle('primary') },
  primaryBtnTextDisabled: { color: colors.textMuted },
  secondaryBtn: { ...buttonStyle('secondary'), flex: 1 },
  secondaryBtnText: { ...buttonTextStyle('secondary') },

  // (#3 nit ②) Empty-state warning card for App-doesn't-know-these-runtimes case.
  warnCard: {
    backgroundColor: colors.card,
    borderColor: colors.blocked,
    borderWidth: 1,
    borderRadius: radius.surface,
    padding: spacing.lg,
  },
  warnTitle: { color: colors.blocked, fontSize: 15, fontWeight: '600', marginBottom: spacing.sm },
  warnBody: { color: colors.text, fontSize: 13, lineHeight: 20, marginBottom: spacing.md },
  warnHint: { color: colors.textMuted, fontSize: 12 },

  // #6238 — 原生 Windows 主机运行时边界说明与可执行入口卡
  windowsBoundaryCard: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.surface,
    padding: spacing.md,
    gap: spacing.sm,
  },
  windowsBoundaryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  windowsBoundaryTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
    flex: 1,
  },
  windowsBoundarySummary: {
    color: colors.textSecondary,
    fontSize: 12,
    lineHeight: 18,
  },
  windowsSelectedBlocked: {
    color: colors.failed,
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '500',
  },
  windowsBoundaryList: {
    gap: spacing.xs,
  },
  windowsBoundaryRow: {
    backgroundColor: colors.subtleFill,
    borderRadius: radius.item,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.sm,
    gap: 2,
  },
  windowsBoundaryRowHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  windowsBoundaryRowName: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  windowsBoundaryTag: {
    color: colors.textMuted,
    fontSize: 11,
  },
  windowsBoundaryRowDetail: {
    color: colors.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  windowsBoundaryHint: {
    color: colors.textMuted,
    fontSize: 11,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  windowsActionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  windowsActionPrimary: {
    backgroundColor: colors.tonalBg,
    borderRadius: radius.control,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 44,
    justifyContent: 'center',
  },
  windowsActionPrimaryText: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '600',
  },
  windowsActionSecondary: {
    backgroundColor: colors.subtleFill,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.control,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 44,
    justifyContent: 'center',
  },
  windowsActionSecondaryText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '500',
  },
  windowsGuideToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: 44,
    paddingVertical: spacing.xs,
  },
  windowsGuideToggleText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '500',
    flex: 1,
  },
  windowsGuideBody: {
    gap: spacing.sm,
    paddingTop: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  windowsGuideItem: {
    gap: 4,
  },
  windowsGuideItemTitle: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '600',
  },
  windowsGuideItemDetail: {
    color: colors.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  windowsGuideCmd: {
    backgroundColor: colors.inputBg,
    borderRadius: radius.item,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs + 2,
    color: colors.text,
    fontSize: 11,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
