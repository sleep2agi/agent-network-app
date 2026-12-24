// #5997 / #6166 — 桌面端「在本机新建节点（LocalQuickCreateScreen）」苹果极简重构：
// 1. 先确认主机就绪，再呈现单列居中（最大宽 560）的苹果分组创建流，无外卡套娃与蓝框堆叠；
// 2. AI 选择改为等宽单列 grouped card 列表（railActiveBg + 单勾），零绿色就绪药丸、零 2+2+1 断腿网格；
// 3. 保留 #2012 的 Codex（推荐）主列表与 Codex SDK（兼容模式）折叠分层；唯一可用为兼容版时显式展开；
// 4. 名称输入不抢焦点、仅键盘导航显示 2px 内焦点环、失焦或提交失败才提示错误、IME 组字 Enter 不误提；
// 5. 5 主题 × 浅深 10 组均通过 WCAG AA / AA-UI 对比度校验。

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { randomUUID } from 'expo-crypto';
import { Text, TextInput } from './ui-text';
import RuntimeLogo from './RuntimeLogo';
import { resolveRuntimeBrand } from './runtime-brand';
import RuntimeSetupGuide from './RuntimeSetupGuide';
import { LOCAL_HUB_PROFILE_ID } from './local-hub';
import { canCheckLocalCodexService, readRestartedCodexHost } from './local-codex-service';
import { useTranslation } from './i18n-react';
import { GuideEntry } from './GuidedSetupControls';
import { Ionicons } from './icons';
import {
  createNode,
  fetchCreateRequestStatus,
  fetchHostSupervisors,
  fetchHubHealthCapabilities,
  fetchNodeStatus,
  fetchScopedStatus,
  peekCachedHubNodeNames,
  friendlyNetworkErrorText,
  type CreateNodeRequest,
  type HostSupervisorDaemon,
  type HubConfig,
  type Session,
} from './api';
import { fetchAuthMe } from './user-admin-api';
import type { AuthMe } from './user-admin';
import { fetchOrg } from './org-api';
import { openExternal } from './open-external';
import { managedProviderLogin, providerWriteTransportAllowed } from './daemon-provider-management-api';
import type { LoginView } from './daemon-provider-login';
import type { LoginIntent } from './daemon-provider-login-contract';
import {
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
  idleInstallEntry,
  isInstallBusyPhase,
  phaseDisplayLabel,
  reducePollResult,
  reducePostInstallReadback,
  reduceStartResult,
  releaseInstallStartLock,
  setRuntimeInstallEntry,
  subscribeRuntimeInstall,
  tryAcquireInstallStart,
  type RuntimeInstallEntry,
} from './runtime-install-model';
import {
  CREATE_NODE_DEPARTMENT_CAPABILITY,
  defaultDepartment,
  departmentChoices,
  deptScopeFor,
  type DeptChoice,
} from './create-node-department';
import { buildCreateNodeSpec, describeCopresenceError } from './create-node-request';
import { creationConfirmed, createRequestVerdict, timeoutMessage, type CreateRequestVerdict } from './create-request-status';
import {
  defaultWorkdir,
  describeWorkdirError,
  randomHex6,
  workdirError,
  workdirForRequest,
  workdirRootOf,
  workdirSlug,
} from './create-node-workdir';
import { describeDaemonCapability } from './daemon-capability';
import { isTauriDesktop } from './desktop-download';
import { isWindowsTauriShell } from './window-shell';
import { describeWindowsRuntimeRefusalError } from './windows-runtime-boundaries';
import WindowsCodexSetup from './WindowsCodexSetup';
import {
  installLocalDaemonForHub,
  readLocalDaemonIdentity,
  type LocalDaemonInstallReport,
  type LocalDaemonIdentity,
} from './local-daemon';
import {
  classifyRuntimesForDaemon,
  codexAutoExecuteForMode,
  codexPermissionScopeDescription,
  DEFAULT_QUICK_CREATE_CODEX_PERMISSION,
  detectOpenCodeV2Only,
  friendlyLocalDaemonError,
  isCodexQuickCreateRuntime,
  loadLocalDaemonInstallConfirmed,
  loadRecentWorkdirs,
  LOCAL_DAEMON_CONFIRM_TEXT,
  markLocalDaemonInstallConfirmed,
  needsLocalDaemonInstallConfirm,
  nextSelectableRuntimeId,
  orderDaemonsLocalFirst,
  partitionQuickCreateRuntimes,
  pickDefaultDaemon,
  pickNativeDirectory,
  pickRecommendedRuntime,
  quickCodexSetupAction,
  QUICK_CREATE_CODEX_PERMISSION_OPTIONS,
  rememberRecentWorkdir,
  resolveQuickCreateContrastPalette,
  resolveQuickCreateHostView,
  resolveQuickCreatePrimaryAction,
  shortUnavailableRuntimeReason,
  shouldShowNameError,
  suggestDefaultNodeName,
  windowsQuickCreateAlternatives,
  type ClassifiedQuickRuntime,
  type QuickCreateCodexPermissionMode,
} from './local-quick-create';
import { describeOpenCodeCreateError } from './opencode-create-options';
import { checkNodeName, describeNodeNameRejection, normalizeNodeName } from './node-name';
import { colors, onThemeChange, radius } from './theme';
import { useShowModelInfo } from './model-display-prefs';

/** Kept only in this window while the user considers signing in to another Hub. */
export interface QuickCreateDraft {
  scopeKey: string;
  daemonId: string;
  name: string | null;
  workdir: string | null;
}

const WINDOWS_GUIDE = 'https://www.anet.sh/guide/getting-started#local-runtimes';

export interface LocalQuickCreateScreenProps {
  cfg: HubConfig;
  onClose: () => void;
  initialDraft?: QuickCreateDraft;
  onGuide?: () => void;
  onConnectHub: (draft: QuickCreateDraft) => void;
  /** 节点创建并确认上线后，直接打开新节点聊天页。 */
  onCreated: (alias: string, networkId?: string) => void;
  /** 「更多选项」里提供的高级向导入口（需要自定义 Provider / 高级 flags 时使用）。 */
  onOpenWizard: (daemon: HostSupervisorDaemon) => void;
}

type CreatePhase = 'idle' | 'creating' | 'awaiting' | 'done' | 'error';

const WEB_NO_OUTLINE = Platform.OS === 'web' ? ({ outlineStyle: 'none', outlineWidth: 0 } as any) : null;

function insetFocusRingStyle(ringColor: string) {
  if (Platform.OS === 'web') {
    return ({
      outlineStyle: 'none',
      outlineWidth: 0,
      boxShadow: `inset 0 0 0 2px ${ringColor}`,
    } as any);
  }
  return { borderWidth: 2, borderColor: ringColor };
}

export default function LocalQuickCreateScreen({
  cfg,
  onClose,
  onGuide,
  initialDraft,
  onConnectHub,
  onCreated,
  onOpenWizard,
}: LocalQuickCreateScreenProps) {
  const scopeKey = `${cfg.serverUrl}|${cfg.networkId ?? ''}|${cfg.profileId ?? cfg.username ?? ''}`;
  const isDesktopApp = isTauriDesktop();
  const { t } = useTranslation();
  const openCodexRef = useRef<(() => void) | null>(null);
  const { width: windowWidth } = useWindowDimensions();
  const [containerWidth, setContainerWidth] = useState(0);
  const effectiveWidth = containerWidth > 0 ? containerWidth : windowWidth;
  const isNarrow = effectiveWidth > 0 && effectiveWidth < 600;

  // Contrast-verified semantic colors for the active theme (5 themes x light/dark).
  const palette = resolveQuickCreateContrastPalette(colors);

  // ── Keyboard-only focus modality (2px inset focus ring ONLY on keyboard nav; 0 glow on click/mount) ──
  const keyboardNavRef = useRef(false);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Tab'
        || e.key === 'ArrowUp'
        || e.key === 'ArrowDown'
        || e.key === 'ArrowLeft'
        || e.key === 'ArrowRight'
        || e.key === 'Enter'
        || e.key === ' '
        || e.key === 'Escape'
      ) {
        keyboardNavRef.current = true;
      }
    };
    const onPointerDown = () => {
      keyboardNavRef.current = false;
      setFocusedKey(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('mousedown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('mousedown', onPointerDown, true);
    };
  }, []);

  const handleControlFocus = useCallback((key: string, e?: any) => {
    let focusVisible = keyboardNavRef.current;
    if (!focusVisible && Platform.OS === 'web') {
      try {
        const target = e?.nativeEvent?.target ?? e?.target;
        if (target && typeof target.matches === 'function' && target.matches(':focus-visible')) {
          focusVisible = true;
        }
      } catch { /* ignore unsupported selector */ }
    }
    setFocusedKey(focusVisible ? key : null);
  }, []);

  const handleControlBlur = useCallback((key: string) => {
    setFocusedKey(prev => (prev === key ? null : prev));
  }, []);

  // ── 1. 主机列表 + 本机 daemon 探测 + 现有节点名（并发乱序保护）──
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [daemons, setDaemons] = useState<HostSupervisorDaemon[]>([]);
  const [localScan, setLocalScan] = useState<LocalDaemonIdentity | null>(null);
  const [existingAliases, setExistingAliases] = useState<string[]>([]);
  const [selectedDaemonId, setSelectedDaemonId] = useState<string | null>(null);
  const [hostMenuOpen, setHostMenuOpen] = useState(false);
  const pendingDraft = useRef(initialDraft);
  const [guideUnavailable, setGuideUnavailable] = useState(false);

  // ── 2. 本机 daemon 一键启动（含首次安装 1 句人话确认 + 同步防连点锁）──
  const [installConfirmed, setInstallConfirmed] = useState(() => loadLocalDaemonInstallConfirmed());
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);
  const [startingLocalDaemon, setStartingLocalDaemon] = useState(false);
  const [daemonReport, setDaemonReport] = useState<LocalDaemonInstallReport | null>(null);
  const [daemonStartError, setDaemonStartError] = useState<string | null>(null);
  const [daemonLogsOpen, setDaemonLogsOpen] = useState(false);
  const startingLocalDaemonRef = useRef(false);

  // ── 3. 运行时、预填名称、执行权限（#6240 取消 Codex 静默自动执行）、模型、工作目录、部门 ──
  const [runtimeId, setRuntimeId] = useState<string>('claude-code-cli');
  const [codexPermissionMode, setCodexPermissionMode] = useState<QuickCreateCodexPermissionMode>(
    DEFAULT_QUICK_CREATE_CODEX_PERMISSION,
  );
  const [advancedRuntimesOpen, setAdvancedRuntimesOpen] = useState(false);
  const [name, setName] = useState<string>('');
  const [nameManuallyEdited, setNameManuallyEdited] = useState(false);
  const [nameTouched, setNameTouched] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const showModelInfo = useShowModelInfo();
  const [model, setModel] = useState<string>('');
  const [moreOpen, setMoreOpen] = useState(false);
  const [workdirEdited, setWorkdirEdited] = useState<string | null>(null);
  const [recentWorkdirs, setRecentWorkdirs] = useState<string[]>(() => loadRecentWorkdirs(scopeKey));
  const [workdirFallback] = useState(() => `node-${randomHex6()}`);
  const [deptChoices, setDeptChoices] = useState<DeptChoice[]>([]);
  const [deptValue, setDeptValue] = useState<string | null>(null);
  const [authMe, setAuthMe] = useState<AuthMe | null | undefined>(undefined);

  // ── 3.5 #6237 无可用 AI 时的可执行下一步（登录 / 安装 / 查看可用方式）与原地重检 ──
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const [recheckFeedback, setRecheckFeedback] = useState<{ tone: 'ok' | 'info' | 'error'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [codexSetupKey, setCodexSetupKey] = useState<string | null>(null);
  const [installEntry, setInstallEntry] = useState<RuntimeInstallEntry>(() => idleInstallEntry(0));
  const [codexLoginSession, setCodexLoginSession] = useState<string | null>(null);
  const [codexLoginView, setCodexLoginView] = useState<LoginView | null>(null);
  const [codexLoginBusy, setCodexLoginBusy] = useState(false);
  const [codexLoginNote, setCodexLoginNote] = useState<string | null>(null);
  const recheckingRef = useRef(false);
  const recheckEpochRef = useRef(0);
  const codexLoginCtrlRef = useRef<AbortController | null>(null);
  const codexLoginRunningRef = useRef(false);

  // ── 4. 创建与上线监测状态 + IME / 连点守卫 ──
  const [phase, setPhase] = useState<CreatePhase>('idle');
  const [statusMsg, setStatusMsg] = useState<string>('');
  const [requestId, setRequestId] = useState<string | null>(null);
  const [createdAlias, setCreatedAlias] = useState<string>('');
  const submittedSpec = useRef<CreateNodeRequest['node_spec'] | null>(null);
  const submittingRef = useRef(false);
  const composingRef = useRef(false);
  const nameInputRef = useRef<any>(null);
  const radioRefs = useRef<Record<string, any>>({});
  const aliveRef = useRef(true);
  const loadSeqRef = useRef(0);
  const scopeKeyRef = useRef(scopeKey);
  scopeKeyRef.current = scopeKey;

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      codexLoginCtrlRef.current?.abort();
    };
  }, []);

  // Track native IME composition events on web so pressing Enter during composition NEVER submits.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const node = nameInputRef.current as HTMLElement | null;
    if (!node || typeof node.addEventListener !== 'function') return;
    const onCompStart = () => { composingRef.current = true; };
    const onCompEnd = () => { composingRef.current = false; };
    node.addEventListener('compositionstart', onCompStart);
    node.addEventListener('compositionend', onCompEnd);
    return () => {
      node.removeEventListener('compositionstart', onCompStart);
      node.removeEventListener('compositionend', onCompEnd);
    };
  });

  useEffect(() => {
    setRecentWorkdirs(loadRecentWorkdirs(scopeKey));
  }, [scopeKey]);

  const loadAll = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    const targetScope = scopeKey;
    setLoading(true);
    setLoadError(null);
    const current = () => aliveRef.current && seq === loadSeqRef.current && scopeKeyRef.current === targetScope;
    // Names and operator capabilities hydrate independently. Never use a cached
    // host or a previous account's permissions to decide where we can create.
    setAuthMe(undefined);
    setExistingAliases(peekCachedHubNodeNames(cfg));
    void fetchAuthMe(cfg).catch(() => null).then(me => {
      if (current()) setAuthMe(me);
    });
    void fetchScopedStatus(cfg).catch(() => null).then(status => {
      if (!current() || submittingRef.current || !Array.isArray(status?.sessions)) return;
      setExistingAliases(status.sessions.map(s => s.alias).filter((a): a is string => typeof a === 'string' && a.trim().length > 0));
    });
    try {
      const [supRes, scanRes] = await Promise.all([
        fetchHostSupervisors(cfg),
        isDesktopApp ? readLocalDaemonIdentity().catch(() => null) : Promise.resolve(null),
      ]);
      if (!current()) return;
      if (!supRes.ok) {
        const rawErr = supRes.error?.trim();
        setLoadError(
          rawErr
            ? friendlyNetworkErrorText(rawErr, rawErr)
            : '暂时无法获取主机列表，请稍后重试',
        );
        setDaemons([]);
      } else {
        setDaemons(supRes.daemons);
        const draft = pendingDraft.current;
        pendingDraft.current = undefined;
        if (draft && draft.scopeKey === targetScope
          && supRes.daemons.some(d => d.daemon_node_id === draft.daemonId)) {
          setSelectedDaemonId(draft.daemonId);
          if (draft.name !== null) {
            setName(draft.name);
            setNameManuallyEdited(true);
          }
          setWorkdirEdited(draft.workdir);
          if (draft.workdir) setMoreOpen(true);
        }
      }
      setLocalScan(scanRes);
    } catch (err) {
      if (!current()) return;
      setLoadError(friendlyNetworkErrorText(err, '暂时无法获取主机列表，请稍后重试'));
    } finally {
      if (current()) setLoading(false);
    }
  }, [cfg, isDesktopApp, scopeKey]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // 部门（仅 Hub 支持创建节点归属部门时拉取，复用 loadAll 已解析的 authMe）
  useEffect(() => {
    if (authMe === undefined) return;
    let alive = true;
    void (async () => {
      const caps = await fetchHubHealthCapabilities(cfg).catch(() => [] as string[]);
      if (!alive) return;
      if (!caps.includes(CREATE_NODE_DEPARTMENT_CAPABILITY)) return;
      const netId = cfg.networkId || (typeof authMe?.current_network === 'string' ? authMe.current_network : authMe?.current_network?.network_id) || '';
      if (!netId) return;
      const org = await fetchOrg(cfg, netId).catch(() => null);
      if (!alive) return;
      const scope = deptScopeFor(authMe, netId, org);
      const choices = departmentChoices(org, scope);
      setDeptChoices(choices);
      setDeptValue(defaultDepartment(choices, scope));
    })();
    return () => { alive = false; };
  }, [cfg, authMe]);

  const operatorAuth = useMemo(
    () => evaluateOperatorInstallAuth(authMe, cfg.networkId),
    [authMe, cfg.networkId],
  );

  const orderedDaemons = useMemo(
    () => orderDaemonsLocalFirst(daemons, localScan),
    [daemons, localScan],
  );
  const selectedItem = useMemo(() => {
    if (selectedDaemonId) {
      const hit = orderedDaemons.find(x => x.daemon.daemon_node_id === selectedDaemonId);
      if (hit) return hit;
    }
    return pickDefaultDaemon(orderedDaemons);
  }, [orderedDaemons, selectedDaemonId]);

  const selectedDaemon = selectedItem?.daemon ?? null;
  const installScopeKey = selectedDaemon ? buildScopeFromConfig(cfg, selectedDaemon.daemon_node_id) : null;
  const installScopeKeyRef = useRef<string | null>(installScopeKey);
  installScopeKeyRef.current = installScopeKey;

  // The default host can also change on a refresh without handleSelectHost.
  useEffect(() => {
    codexLoginCtrlRef.current?.abort();
    codexLoginRunningRef.current = false;
    setCodexLoginBusy(false);
    setCodexLoginSession(null);
    setCodexLoginView(null);
    setCodexLoginNote(null);
  }, [installScopeKey]);

  useEffect(() => {
    if (!installScopeKey) {
      setInstallEntry(idleInstallEntry(0));
      return;
    }
    setInstallEntry(getRuntimeInstallEntry(installScopeKey));
    return subscribeRuntimeInstall(installScopeKey, () => {
      setInstallEntry(getRuntimeInstallEntry(installScopeKey));
    });
  }, [installScopeKey]);

  const hostView = useMemo(
    () => resolveQuickCreateHostView({ loading, loadError, selectedItem, orderedDaemons }),
    [loading, loadError, selectedItem, orderedDaemons],
  );

  const opencodeV2Info = useMemo(
    () => detectOpenCodeV2Only(selectedDaemon),
    [selectedDaemon],
  );
  const classifiedRuntimes = useMemo(
    () => classifyRuntimesForDaemon(selectedDaemon, undefined, { phase: installEntry.phase }),
    [selectedDaemon, installEntry.phase],
  );
  const unavailableOnWindows = windowsQuickCreateAlternatives(
    selectedDaemon, classifiedRuntimes, localScan, isWindowsTauriShell(Platform.OS),
  );
  const showWindowsCodex = !!selectedItem?.isLocal && unavailableOnWindows.includes('Codex');
  const windowsHostKey = scopeKey + '|' + selectedDaemon?.daemon_node_id;
  const inCodexSetup = showWindowsCodex && codexSetupKey === windowsHostKey;
  // A pre-capability Hub can still return a Windows refusal on submit or on poll.
  const windowsRefusal = phase === 'error' && !!describeWindowsRuntimeRefusalError(statusMsg);
  const { primaryItems, advancedSelectable, onlyCompatibleSelectable } = useMemo(
    () => partitionQuickCreateRuntimes(classifiedRuntimes),
    [classifiedRuntimes],
  );
  const activeRuntime = useMemo(() => {
    const cur = classifiedRuntimes.find(r => r.def.id === runtimeId && r.selectable);
    return cur ?? pickRecommendedRuntime(classifiedRuntimes);
  }, [classifiedRuntimes, runtimeId]);

  const allowInAppCodexLogin = providerWriteTransportAllowed(cfg.serverUrl);
  const primaryAction = useMemo(
    () => resolveQuickCreatePrimaryAction({
      classified: classifiedRuntimes,
      daemon: selectedDaemon,
      auth: operatorAuth,
      installEntry,
      allowInAppCodexLogin,
    }),
    [classifiedRuntimes, selectedDaemon, operatorAuth, installEntry, allowInAppCodexLogin],
  );
  // #6439 The page's main action may already be "create" for a different
  // tool. Keep the per-Codex action subject to exactly the same host gates.
  const codexSetup = resolveQuickCreatePrimaryAction({
    classified: primaryItems.filter(item => item.def.id === 'codex-app-server'),
    daemon: selectedDaemon,
    auth: operatorAuth,
    installEntry,
    allowInAppCodexLogin,
  });
  const codexInstallBusy = isInstallBusyPhase(installEntry.phase);

  // 一旦重检后出现可用 AI，自动收起未就绪引导面板（保留已填名称与工作目录）。
  useEffect(() => {
    if (primaryAction.kind === 'create' && recoveryOpen) {
      setRecoveryOpen(false);
    }
  }, [primaryAction.kind, recoveryOpen]);

  // 若当前主机唯一可选项为兼容版（如仅支持 codex-sdk），显式展开更多选项与兼容模式，绝不暗选。
  useEffect(() => {
    if (hostView.canShowForm && onlyCompatibleSelectable) {
      setMoreOpen(true);
      setAdvancedRuntimesOpen(true);
    }
  }, [hostView.canShowForm, onlyCompatibleSelectable]);

  // 同步推荐运行时与默认模型
  useEffect(() => {
    if (!activeRuntime) return;
    if (activeRuntime.def.id !== runtimeId) {
      setRuntimeId(activeRuntime.def.id);
      setModel(activeRuntime.def.models[0] ?? '');
      return;
    }
    if (activeRuntime.def.models.length > 0 && !activeRuntime.def.models.includes(model)) {
      setModel(activeRuntime.def.models[0] ?? '');
    }
  }, [activeRuntime, runtimeId, model]);

  useEffect(() => {
    if (nameManuallyEdited) return;
    setName(suggestDefaultNodeName(activeRuntime?.def.id ?? '', existingAliases));
  }, [activeRuntime?.def.id, existingAliases, nameManuallyEdited]);

  // ── 轮询新节点上线：确认上线后再自动进入聊天页 ──
  useEffect(() => {
    if (phase !== 'awaiting' || !requestId || !createdAlias) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const alive = () => active && aliveRef.current;
    let lastVerdict: CreateRequestVerdict = { kind: 'unknown' };

    const deadline = setTimeout(() => {
      if (!alive()) return;
      active = false;
      clearTimeout(timer);
      submittingRef.current = false;
      setPhase('error');
      setStatusMsg(timeoutMessage(lastVerdict));
    }, 45_000);

    const tick = async () => {
      if (!alive()) return;
      try {
        const row = await fetchCreateRequestStatus(cfg, requestId);
        if (!alive()) return;
        lastVerdict = createRequestVerdict(row, createdAlias);
        if (lastVerdict.kind === 'failed') {
          submittingRef.current = false;
          setPhase('error');
          setStatusMsg(`创建失败：${lastVerdict.text}`);
          return;
        }
        if (lastVerdict.kind === 'waiting' && lastVerdict.text) {
          setStatusMsg(lastVerdict.text);
        }
        const data = await fetchNodeStatus(cfg, createdAlias);
        if (!alive()) return;
        const list: Session[] = Array.isArray(data?.sessions) ? data.sessions : [];
        const latest = await fetchCreateRequestStatus(cfg, requestId);
        if (!alive()) return;
        lastVerdict = createRequestVerdict(latest, createdAlias);
        if (lastVerdict.kind === 'failed') {
          submittingRef.current = false;
          setPhase('error');
          setStatusMsg(`创建失败：${lastVerdict.text}`);
          return;
        }
        if (creationConfirmed(latest, {
          requestId,
          name: createdAlias,
          runtime: activeRuntime?.def.id ?? runtimeId,
          requireLaunchVerification: submittedSpec.current?.flags?.opencodeGeneration === 'v2',
        }, list)) {
          setPhase('done');
          setStatusMsg(`已上线，正在进入「${createdAlias}」聊天…`);
          onCreated(createdAlias, cfg.networkId);
          return;
        }
      } catch { /* transient network error; keep polling until deadline */ }
      if (alive()) {
        timer = setTimeout(tick, 800);
      }
    };
    timer = setTimeout(tick, 700);
    return () => {
      active = false;
      clearTimeout(timer);
      clearTimeout(deadline);
    };
  }, [phase, requestId, createdAlias, cfg, activeRuntime?.def.id, runtimeId, onCreated]);

  // ── 派生校验 ──
  const nameCheck = checkNodeName(name);
  const showNameError = shouldShowNameError({ nameTouched, submitAttempted, nameCheck });
  const workdirRoot = selectedDaemon ? workdirRootOf(selectedDaemon) : null;
  const autoFolder = workdirSlug(name, workdirFallback);
  const effectiveWorkdir = workdirEdited ?? (workdirRoot ? defaultWorkdir(workdirRoot, autoFolder) : '');
  const wdError = workdirRoot && workdirEdited !== null ? workdirError(workdirEdited, workdirRoot) : null;
  const busy = phase === 'creating' || phase === 'awaiting' || phase === 'done';
  const canCreate = Boolean(
    hostView.canShowForm
    && selectedDaemon
    && selectedDaemon.online === true
    && selectedDaemon.can_create_nodes !== false
    && activeRuntime?.selectable
    && nameCheck.ok
    && !wdError
    && !busy
    && !startingLocalDaemon,
  );

  // ── 切换目标主机（保留手填名称，清本地路径、不自动提交；重选同一主机不丢目录）──
  const handleSelectHost = (daemonId: string) => {
    if (daemonId === selectedDaemon?.daemon_node_id) {
      setHostMenuOpen(false);
      return;
    }
    codexLoginCtrlRef.current?.abort();
    codexLoginRunningRef.current = false;
    setCodexLoginBusy(false);
    setCodexLoginSession(null);
    setCodexLoginView(null);
    setCodexLoginNote(null);
    setRecoveryOpen(false);
    setRecheckFeedback(null);
    setCodexSetupKey(null);
    setSelectedDaemonId(daemonId);
    setCodexPermissionMode(DEFAULT_QUICK_CREATE_CODEX_PERMISSION);
    setHostMenuOpen(false);
    setWorkdirEdited(null);
    setConfirmDialogOpen(false);
    setDaemonStartError(null);
    setSubmitAttempted(false);
    if (phase === 'error') {
      setPhase('idle');
      setStatusMsg('');
    }
  };

  const copyCommand = async (key: string, command: string) => {
    try {
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(command);
      } else {
        await Clipboard.setStringAsync(command);
      }
      setCopiedKey(key);
    } catch {
      try {
        await Clipboard.setStringAsync(command);
        setCopiedKey(key);
      } catch {
        setCopiedKey(`${key}:err`);
      }
    }
  };

  // #6237 原地重检：不切 loading 卸载表单，完整保留已填写的节点名称与工作目录。
  const recheckReadiness = useCallback(async (opts?: { forInstallGen?: number; afterLocalRestart?: AbortSignal }) => {
    if (!selectedDaemon || recheckingRef.current) return;
    recheckingRef.current = true;
    const epoch = ++recheckEpochRef.current;
    const targetScope = scopeKeyRef.current;
    const targetDaemonId = selectedDaemon.daemon_node_id;
    const targetInstallScope = installScopeKeyRef.current;
    const prevActionKind = primaryAction.kind;
    setRechecking(true);
    setRecheckFeedback({ tone: 'info', text: '正在重新检测可用 AI…' });
    try {
      const restart = opts?.afterLocalRestart;
      const canRoute = !restart && daemonCanRecheckRoute(selectedDaemon, operatorAuth);
      const recheckRes = canRoute
        ? await triggerRuntimeRecheck(cfg, targetDaemonId).catch(() => ({ kind: 'unconfirmed' as const, status: 0 }))
        : null;
      if (!aliveRef.current || epoch !== recheckEpochRef.current || scopeKeyRef.current !== targetScope) return;

      const supRes = restart
        ? await readRestartedCodexHost(targetDaemonId, restart, timeoutMs => fetchHostSupervisors(cfg, { timeoutMs }))
        : await fetchHostSupervisors(cfg);
      if (!aliveRef.current || epoch !== recheckEpochRef.current || scopeKeyRef.current !== targetScope) return;
      if (!supRes || restart?.aborted) {
        setRecheckFeedback(null);
        return;
      }
      if (!supRes.ok) {
        setRecheckFeedback({
          tone: 'error',
          text: friendlyNetworkErrorText(supRes.error, supRes.error || '暂时无法重新检测，请稍后重试'),
        });
        return;
      }

      setDaemons(supRes.daemons);
      const refreshedDaemon = supRes.daemons.find(d => d.daemon_node_id === targetDaemonId) ?? null;
      if (targetInstallScope && opts?.forInstallGen !== undefined) {
        const latest = getRuntimeInstallEntry(targetInstallScope);
        if (latest.generation === opts.forInstallGen) {
          setRuntimeInstallEntry(targetInstallScope, reducePostInstallReadback(latest, opts.forInstallGen, refreshedDaemon));
        }
      } else if (targetInstallScope) {
        const latest = getRuntimeInstallEntry(targetInstallScope);
        if (latest.phase === 'rechecking' || latest.phase === 'unconfirmed') {
          setRuntimeInstallEntry(targetInstallScope, reducePostInstallReadback(latest, latest.generation, refreshedDaemon));
        }
      }

      const nextClassified = classifyRuntimesForDaemon(refreshedDaemon);
      const hasSelectable = nextClassified.some(item => item.selectable);
      if (hasSelectable) {
        setRecoveryOpen(false);
        setCodexLoginNote(null);
        setRecheckFeedback({ tone: 'ok', text: '已检测到可用 AI，可直接创建节点' });
        if (phase === 'error') {
          setPhase('idle');
          setStatusMsg('');
        }
        return;
      }

      const nextAction = resolveQuickCreatePrimaryAction({
        classified: nextClassified,
        daemon: refreshedDaemon,
        auth: operatorAuth,
        installEntry: targetInstallScope ? getRuntimeInstallEntry(targetInstallScope) : null,
        allowInAppCodexLogin,
      });
      setRecoveryOpen(true);
      if (recheckRes && (recheckRes.kind === 'unconfirmed' || recheckRes.kind === 'error')) {
        setRecheckFeedback({ tone: 'error', text: '检测结果待确认，请稍后重试' });
      } else if (prevActionKind === 'install' && nextAction.kind === 'login') {
        setRecheckFeedback({ tone: 'info', text: '已检测到安装完成，请先登录授权后即可创建节点' });
      } else {
        setRecheckFeedback({ tone: 'info', text: '仍未检测到可用 AI，完成上方步骤后可再次点击重新检测' });
      }
    } catch (err) {
      if (!aliveRef.current || epoch !== recheckEpochRef.current || scopeKeyRef.current !== targetScope) return;
      setRecheckFeedback({
        tone: 'error',
        text: friendlyNetworkErrorText(err, '暂时无法重新检测，请稍后重试'),
      });
    } finally {
      recheckingRef.current = false;
      if (aliveRef.current && epoch === recheckEpochRef.current) {
        setRechecking(false);
      }
    }
  }, [selectedDaemon, primaryAction.kind, operatorAuth, cfg, phase, allowInAppCodexLogin]);

  // #6237 一键安装 Codex CLI（复用 #6197 单在途防重与状态机）
  const handleStartCodexInstall = async () => {
    if (!selectedDaemon || !installScopeKey || !codexSetup.canOneClickCodexInstall) return;
    const targetScope = installScopeKey;
    const targetDaemonId = selectedDaemon.daemon_node_id;
    const acquired = tryAcquireInstallStart(targetScope);
    if (!acquired) return;
    const { generation } = acquired;
    setRecoveryOpen(true);
    setRecheckFeedback(null);
    try {
      const res = await startRuntimeInstall(cfg, targetDaemonId, INSTALLABLE_CODEX_WIRE_RUNTIME);
      const cur = getRuntimeInstallEntry(targetScope);
      setRuntimeInstallEntry(targetScope, reduceStartResult(cur, generation, res));
    } finally {
      releaseInstallStartLock(targetScope);
    }
  };

  const handleRefreshCodexInstall = async () => {
    if (!selectedDaemon || !installScopeKey) return;
    const targetScope = installScopeKey;
    const targetDaemonId = selectedDaemon.daemon_node_id;
    const cur = getRuntimeInstallEntry(targetScope);
    if (cur.requestId) {
      const res = await readRuntimeInstall(cfg, targetDaemonId, cur.requestId);
      if (installScopeKeyRef.current !== targetScope) return;
      const latest = getRuntimeInstallEntry(targetScope);
      setRuntimeInstallEntry(targetScope, reducePollResult(latest, cur.generation, cur.requestId, res));
      return;
    }
    await recheckReadiness({ forInstallGen: cur.generation });
  };

  // 轮询在途 Codex 一键安装状态
  useEffect(() => {
    if (!selectedDaemon || !installScopeKey) return;
    if ((installEntry.phase !== 'installing' && installEntry.phase !== 'verifying') || !installEntry.requestId) {
      return;
    }
    let active = true;
    let polls = 0;
    const reqId = installEntry.requestId;
    const gen = installEntry.generation;
    const targetScope = installScopeKey;
    const targetDaemonId = selectedDaemon.daemon_node_id;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (!active || !aliveRef.current || installScopeKeyRef.current !== targetScope) return;
      polls += 1;
      if (polls > RUNTIME_INSTALL_MAX_POLLS) {
        const latest = getRuntimeInstallEntry(targetScope);
        if (latest.generation === gen) {
          setRuntimeInstallEntry(targetScope, {
            ...latest,
            phase: 'unconfirmed',
            announcement: '安装状态待确认，请刷新状态',
            updatedAt: Date.now(),
          });
        }
        return;
      }
      const res = await readRuntimeInstall(cfg, targetDaemonId, reqId);
      if (!active || !aliveRef.current || installScopeKeyRef.current !== targetScope) return;
      const latest = getRuntimeInstallEntry(targetScope);
      if (latest.generation !== gen) return;
      const next = reducePollResult(latest, gen, reqId, res);
      setRuntimeInstallEntry(targetScope, next);
      if (next.phase === 'installing' || next.phase === 'verifying') {
        timer = setTimeout(tick, RUNTIME_INSTALL_POLL_MS);
      }
    };
    timer = setTimeout(tick, RUNTIME_INSTALL_POLL_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [cfg, selectedDaemon, installScopeKey, installEntry.phase, installEntry.requestId, installEntry.generation]);

  // 安装 succeeded -> rechecking 后自动触发原地重检（不丢已填名称与目录）
  useEffect(() => {
    if (!installScopeKey || installEntry.phase !== 'rechecking') return;
    void recheckReadiness({ forInstallGen: installEntry.generation });
  }, [installScopeKey, installEntry.phase, installEntry.generation, recheckReadiness]);

  // #6237 应用内 Codex 设备登录（复用既有 daemon_provider_snapshot login 协议，不支持时优雅回退终端命令）
  const runCodexDeviceLogin = async (intent: LoginIntent) => {
    if (!selectedDaemon || codexLoginRunningRef.current || !allowInAppCodexLogin) return;
    codexLoginRunningRef.current = true;
    setCodexLoginBusy(true);
    setCodexLoginNote(null);
    codexLoginCtrlRef.current?.abort();
    const ctrl = new AbortController();
    codexLoginCtrlRef.current = ctrl;
    try {
      const result = await managedProviderLogin(cfg, selectedDaemon.daemon_node_id, intent, ctrl.signal);
      if (ctrl.signal.aborted || !aliveRef.current) return;
      if (result.kind !== 'ready' || 'accounts' in result.value) {
        setCodexLoginSession(null);
        setCodexLoginView(null);
        setCodexLoginNote(
          result.kind === 'forbidden'
            ? '当前账号无权在这台主机执行登录，请联系管理员或改用其他可用方式'
            : '此主机暂不支持应用内登录。请在目标电脑的终端执行下方命令，再重新检测。',
        );
        return;
      }
      const next = result.value;
      setCodexLoginView(next);
      if (next.status === 'cancelled' || next.status === 'failed') {
        setCodexLoginSession(null);
        setCodexLoginNote('登录未完成，请重试或改用下方终端命令登录');
        return;
      }
      if (next.status === 'authenticated') {
        setCodexLoginSession(null);
        setCodexLoginNote('授权已完成，正在重新检测可用 AI…');
        await recheckReadiness();
      }
    } finally {
      if (codexLoginCtrlRef.current === ctrl) codexLoginRunningRef.current = false;
      if (!ctrl.signal.aborted && aliveRef.current) {
        setCodexLoginBusy(false);
      }
    }
  };

  const handleStartCodexDeviceLogin = () => {
    if (codexLoginRunningRef.current || !selectedDaemon) return;
    try {
      const sessionId = randomUUID();
      setCodexLoginSession(sessionId);
      setCodexLoginView(null);
      void runCodexDeviceLogin({ action: 'start', session_id: sessionId });
    } catch {
      setCodexLoginNote('无法发起登录。请在目标电脑的终端执行下方命令，再重新检测。');
    }
  };

  // ── 本机 daemon 一键启动（云端/团队/本地 Hub 均可用，同步防连点）──
  const runLocalDaemonStart = async () => {
    if (startingLocalDaemonRef.current) return;
    startingLocalDaemonRef.current = true;
    setConfirmDialogOpen(false);
    setStartingLocalDaemon(true);
    setDaemonStartError(null);
    setDaemonReport(null);
    try {
      const rep = await installLocalDaemonForHub({
        serverUrl: cfg.serverUrl,
        token: cfg.token,
        networkId: cfg.networkId,
      });
      if (!aliveRef.current) return;
      setDaemonReport(rep);
      if (rep.ok) {
        markLocalDaemonInstallConfirmed();
        setInstallConfirmed(true);
        if (rep.nodeId) setSelectedDaemonId(rep.nodeId);
        await loadAll();
      } else {
        setDaemonStartError(rep.error || '本机后台服务未能完成启动');
      }
    } catch (err) {
      if (!aliveRef.current) return;
      setDaemonStartError(String(err));
    } finally {
      startingLocalDaemonRef.current = false;
      if (aliveRef.current) setStartingLocalDaemon(false);
    }
  };

  const handleClickStartLocalDaemon = () => {
    if (startingLocalDaemonRef.current || startingLocalDaemon) return;
    if (needsLocalDaemonInstallConfirm(localScan, installConfirmed)) {
      setConfirmDialogOpen(true);
      return;
    }
    void runLocalDaemonStart();
  };

  const handlePickDirectory = async () => {
    const startAt = workdirEdited || recentWorkdirs[0] || workdirRoot || undefined;
    const picked = await pickNativeDirectory(startAt);
    if (!picked) return;
    setWorkdirEdited(picked);
    setRecentWorkdirs(rememberRecentWorkdir(scopeKey, picked));
  };

  const handleCreate = async () => {
    if (composingRef.current) return;
    if (submittingRef.current || busy || startingLocalDaemon || rechecking) return;

    // #6237: 无可用 AI 时，点击主按钮与在表单按回车执行完全一致的下一步引导/安装/重检动作，绝不静音空点。
    if (primaryAction.kind !== 'create') {
      if (primaryAction.kind === 'install' && primaryAction.canOneClickCodexInstall) {
        setRecoveryOpen(true);
        if (installEntry.phase === 'unconfirmed') {
          void handleRefreshCodexInstall();
        } else if (!codexInstallBusy) {
          void handleStartCodexInstall();
        }
        return;
      }
      if (!recoveryOpen) {
        setRecoveryOpen(true);
        setRecheckFeedback(null);
        return;
      }
      await recheckReadiness();
      return;
    }

    setSubmitAttempted(true);
    if (!canCreate || !selectedDaemon || !activeRuntime) return;
    // #6240 硬防线：检测到宿主机仅 OpenCode V2 时，绝不发送旧 V1 创建请求，也不自动放宽授权。
    if (activeRuntime.def.id === 'opencode-cli' && opencodeV2Info) {
      setRecoveryOpen(true);
      return;
    }

    submittingRef.current = true;
    const cleanName = normalizeNodeName(name);
    setPhase('creating');
    setStatusMsg(`正在「${hostView.hostRowLabel}」上创建 ${cleanName}…`);
    const node_spec = buildCreateNodeSpec({
      name: cleanName,
      runtimeId: activeRuntime.def.id,
      model: model || activeRuntime.def.models[0] || '',
      runtimeModels: activeRuntime.def.models,
      permissionMode: 'default',
      maxTurns: '',
      budget: '',
      opencodeGeneration: 'v1',
      opencodeUnsafeTools: false,
      codexAutoExecute: codexAutoExecuteForMode(codexPermissionMode),
      workdirField: workdirForRequest(workdirRoot, effectiveWorkdir),
    });
    submittedSpec.current = node_spec;
    try {
      const res = await createNode(cfg, {
        daemon_node_id: selectedDaemon.daemon_node_id,
        node_spec,
        ...(deptChoices.length > 0 && deptValue ? { department_id: deptValue } : {}),
      });
      if (!aliveRef.current) return;
      if (res.ok && res.request_id) {
        if (workdirEdited) {
          setRecentWorkdirs(rememberRecentWorkdir(scopeKey, workdirEdited));
        }
        setCreatedAlias(cleanName);
        setRequestId(res.request_id);
        setPhase('awaiting');
        setStatusMsg(`正在启动并连接「${cleanName}」…`);
      } else if (res.ok) {
        setPhase('done');
        onCreated(cleanName, cfg.networkId);
      } else {
        submittingRef.current = false;
        setPhase('error');
        const humanErr = describeWindowsRuntimeRefusalError(res.error)
          ? res.error
          : describeOpenCodeCreateError(res)
            ?? describeNodeNameRejection(res.error, cleanName, 'hub')
            ?? describeCopresenceError({ error: res.error, field: res.field, runtime: activeRuntime.def.id })
            ?? describeWorkdirError(res.error)
            ?? res.error;
        setStatusMsg(`创建失败：${humanErr}`);
      }
    } catch (err) {
      submittingRef.current = false;
      if (!aliveRef.current) return;
      setPhase('error');
      setStatusMsg(`创建失败：${String(err)}`);
    }
  };

  // Keyboard arrow cycling inside AI radio group.
  const handleRadioKeyDown = useCallback(
    (items: readonly ClassifiedQuickRuntime[], currentId: string, e: any) => {
      const key = e?.key ?? e?.nativeEvent?.key;
      if (key === 'ArrowDown' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowLeft') {
        e?.preventDefault?.();
        const delta: 1 | -1 = (key === 'ArrowDown' || key === 'ArrowRight') ? 1 : -1;
        const nextId = nextSelectableRuntimeId(items, currentId, delta);
        if (!nextId) return;
        const targetItem = items.find(r => r.def.id === nextId);
        if (!targetItem) return;
        keyboardNavRef.current = true;
        setRuntimeId(targetItem.def.id);
        setModel(targetItem.def.models[0] ?? '');
        const el = radioRefs.current[targetItem.def.id];
        if (el && typeof el.focus === 'function') {
          el.focus();
        }
      }
    },
    [],
  );

  const renderRuntimeRow = (
    item: ClassifiedQuickRuntime,
    groupItems: readonly ClassifiedQuickRuntime[],
    idx: number,
  ) => {
    const selected = activeRuntime?.def.id === item.def.id && item.selectable;
    const brand = resolveRuntimeBrand(item.def.id);
    const focusKey = `rt:${item.def.id}`;
    const isFocused = focusedKey === focusKey;
    const setupKey = quickCodexSetupAction(item, installEntry, codexSetup);
    const actionable = item.selectable || !!setupKey;
    const reasonText = item.selectable ? null : shortUnavailableRuntimeReason(item);
    const a11yLabel = setupKey ? `${item.def.label}，${t(setupKey)}` : item.selectable
      ? item.def.label
      : `${item.def.label}，不可用，${reasonText}`;
    const firstSelectableId = groupItems.find(r => r.selectable)?.def.id;
    const tabIndex = setupKey || selected || (!activeRuntime && item.def.id === firstSelectableId) ? 0 : -1;

    return (
      <View key={item.def.id}>
        {idx > 0 ? <View style={styles.listSeparator} /> : null}
        <Pressable
          ref={(node: any) => { radioRefs.current[item.def.id] = node; }}
          testID={`quick-create-runtime-${item.def.id}`}
          accessibilityRole={setupKey ? 'button' : 'radio'}
          accessibilityLabel={a11yLabel}
          accessibilityState={{ checked: setupKey ? undefined : selected, disabled: !actionable || busy }}
          aria-checked={setupKey ? undefined : selected}
          aria-disabled={!actionable || busy}
          disabled={!actionable || busy}
          onPress={() => {
            if (busy) return;
            if (setupKey) return openCodexRef.current?.();
            if (!item.selectable) return;
            setRuntimeId(item.def.id);
            setModel(item.def.models[0] ?? '');
          }}
          onFocus={e => handleControlFocus(focusKey, e)}
          onBlur={() => handleControlBlur(focusKey)}
          {...(Platform.OS === 'web' ? {
            tabIndex,
            onKeyDown: setupKey ? undefined : (e: any) => handleRadioKeyDown(groupItems, item.def.id, e),
            dataSet: { focusRing: isFocused ? '1' : '0' },
          } as any : {})}
          style={(state: any) => [
            styles.runtimeRow,
            isNarrow && !actionable && styles.runtimeRowNarrow,
            setupKey && styles.runtimeSetupRow,
            WEB_NO_OUTLINE,
            selected && styles.runtimeRowSelected,
            !selected && actionable && state.hovered && styles.runtimeRowHover,
            state.pressed && actionable && styles.runtimeRowHover,
            isFocused && insetFocusRingStyle(palette.focusRing),
          ]}
        >
          {brand && (
            <View testID={`quick-create-logo-${item.def.id}`} style={styles.runtimeLogo} aria-hidden>
              <RuntimeLogo brand={brand} size={20} />
            </View>
          )}
          <View style={[styles.runtimeRowMain, isNarrow && !actionable && styles.runtimeRowMainNarrow]}>
            <Text
              style={[
                styles.runtimeName,
                { color: actionable ? palette.text : palette.textSecondary },
              ]}
              numberOfLines={1}
            >
              {item.def.label}
            </Text>
            {setupKey ? (
              <View testID="quick-create-codex-setup" style={styles.runtimeSetupAction}>
                <Ionicons name={codexInstallBusy ? 'time-outline' : item.readinessState === 'not_logged_in' ? 'log-in-outline' : 'download-outline'}
                  size={16} color={colors.accent} />
                <Text style={styles.runtimeSetupLabel}>{t(setupKey)}</Text>
              </View>
            ) : reasonText ? (
              <Text
                testID={`quick-create-runtime-reason-${item.def.id}`}
                style={[styles.runtimeReason, { color: palette.textSecondary }]}
                numberOfLines={1}
              >
                {reasonText}
              </Text>
            ) : null}
          </View>
          {selected ? (
            <View testID={`quick-create-runtime-check-${item.def.id}`} style={styles.checkWrap}>
              <Ionicons name="checkmark" size={18} color={palette.checkmark} />
            </View>
          ) : null}
        </Pressable>
      </View>
    );
  };

  const friendlyErr = daemonStartError ? friendlyLocalDaemonError(daemonStartError) : null;
  const blockedCapability = hostView.phase === 'online_blocked' && selectedDaemon
    ? describeDaemonCapability(selectedDaemon, Date.now())
    : null;

  return (
    <View
      style={styles.root}
      testID="local-quick-create-screen"
      onLayout={e => {
        const w = e.nativeEvent.layout.width;
        if (w > 0 && Math.abs(w - containerWidth) >= 1) setContainerWidth(w);
      }}
    >
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          isNarrow ? styles.scrollContentNarrow : styles.scrollContentWide,
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.column}>
          {/* 顶栏：纯标题 + 刷新 / 关闭（≥44×44），无副标题废话 */}
          <View style={styles.header} testID="quick-create-header">
            <Text style={[styles.headerTitle, { color: palette.text }]} testID="quick-create-title" numberOfLines={1}>
              {hostView.screenTitle}
            </Text>
            <View style={styles.headerActions}>
              <Pressable
                testID="quick-create-refresh"
                accessibilityRole="button"
                accessibilityLabel="刷新"
                disabled={loading || busy}
                onPress={() => { void loadAll(); }}
                onFocus={e => handleControlFocus('header:refresh', e)}
                onBlur={() => handleControlBlur('header:refresh')}
                {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'header:refresh' ? '1' : '0' } } as any : {})}
                style={(state: any) => [
                  styles.headerIconBtn,
                  WEB_NO_OUTLINE,
                  state.hovered && !(loading || busy) && styles.headerIconBtnHover,
                  state.pressed && !(loading || busy) && styles.headerIconBtnHover,
                  focusedKey === 'header:refresh' && insetFocusRingStyle(palette.focusRing),
                ]}
              >
                <Ionicons name="refresh-outline" size={18} color={palette.icon} />
              </Pressable>
              <Pressable
                testID="quick-create-close"
                accessibilityRole="button"
                accessibilityLabel="关闭"
                onPress={onClose}
                onFocus={e => handleControlFocus('header:close', e)}
                onBlur={() => handleControlBlur('header:close')}
                {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'header:close' ? '1' : '0' } } as any : {})}
                style={(state: any) => [
                  styles.headerIconBtn,
                  WEB_NO_OUTLINE,
                  state.hovered && styles.headerIconBtnHover,
                  state.pressed && styles.headerIconBtnHover,
                  focusedKey === 'header:close' && insetFocusRingStyle(palette.focusRing),
                ]}
              >
                <Ionicons name="close" size={19} color={palette.icon} />
              </Pressable>
            </View>
          </View>

          {onGuide && phase === 'idle' && !initialDraft && <GuideEntry onPress={onGuide} />}
          {hostView.phase === 'loading' ? (
            <View style={styles.loadingBox} testID="quick-create-loading">
              <ActivityIndicator color={palette.checkmark} />
              <Text style={[styles.mutedText, { color: palette.textSecondary }]}>正在检查本机服务…</Text>
            </View>
          ) : hostView.phase === 'load_error' ? (
            <View style={styles.softNoticeCard} testID="quick-create-load-error">
              <Text style={[styles.softNoticeTitle, { color: palette.text }]}>无法读取主机列表</Text>
              <Text style={[styles.softNoticeBody, { color: palette.textSecondary }]}>{loadError}</Text>
              <View style={styles.noticeActions}>
                <Pressable
                  testID="quick-create-load-retry"
                  accessibilityRole="button"
                  onPress={() => { void loadAll(); }}
                  onFocus={e => handleControlFocus('load:retry', e)}
                  onBlur={() => handleControlBlur('load:retry')}
                  {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'load:retry' ? '1' : '0' } } as any : {})}
                  style={(state: any) => [
                    styles.secondaryActionBtn,
                    WEB_NO_OUTLINE,
                    state.hovered && styles.secondaryActionBtnHover,
                    focusedKey === 'load:retry' && insetFocusRingStyle(palette.focusRing),
                  ]}
                >
                  <Text style={[styles.secondaryActionBtnText, { color: palette.text }]}>重试</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <>
              {/* 运行位置行（单台隐藏切换，零外卡套娃） */}
              <View style={styles.hostSection}>
                <View style={styles.hostRow} testID="quick-create-host-row">
                  <View style={styles.hostRowLeft}>
                    <Text style={[styles.hostRowKey, { color: palette.textSecondary }]}>运行位置</Text>
                    <Text style={[styles.hostRowValue, { color: palette.text }]} numberOfLines={1} testID="quick-create-host-label">
                      {hostView.hostRowLabel}
                    </Text>
                  </View>
                  {hostView.showHostSwitch ? (
                    <Pressable
                      testID="quick-create-host-toggle"
                      accessibilityRole="button"
                      accessibilityLabel={hostMenuOpen ? '收起主机列表' : '切换运行位置'}
                      accessibilityState={{ expanded: hostMenuOpen }}
                      aria-expanded={hostMenuOpen}
                      onPress={() => setHostMenuOpen(v => !v)}
                      onFocus={e => handleControlFocus('host:toggle', e)}
                      onBlur={() => handleControlBlur('host:toggle')}
                      {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'host:toggle' ? '1' : '0' } } as any : {})}
                      style={(state: any) => [
                        styles.inlineTextBtn,
                        WEB_NO_OUTLINE,
                        state.hovered && styles.inlineTextBtnHover,
                        focusedKey === 'host:toggle' && insetFocusRingStyle(palette.focusRing),
                      ]}
                    >
                      <Text style={[styles.inlineTextBtnLabel, { color: palette.link }]}>
                        {hostMenuOpen ? '收起' : '切换'}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                {hostMenuOpen && hostView.showHostSwitch ? (
                  <View style={styles.groupedCard} testID="quick-create-host-list" accessibilityRole="radiogroup">
                    {orderedDaemons.map((item, idx) => {
                      const active = selectedDaemon?.daemon_node_id === item.daemon.daemon_node_id;
                      const focusKey = `host:${item.daemon.daemon_node_id}`;
                      const hostStatus = item.daemon.online !== true
                        ? '离线'
                        : item.daemon.can_create_nodes === false
                          ? '不可创建'
                          : '在线';
                      const label = item.isLocal ? '这台电脑' : item.displayLabel;
                      return (
                        <View key={item.daemon.daemon_node_id}>
                          {idx > 0 ? <View style={styles.listSeparator} /> : null}
                          <Pressable
                            testID={`quick-create-host-opt-${item.daemon.daemon_node_id}`}
                            accessibilityRole="radio"
                            accessibilityLabel={`${label}，${hostStatus}`}
                            accessibilityState={{ checked: active }}
                            aria-checked={active}
                            onPress={() => handleSelectHost(item.daemon.daemon_node_id)}
                            onFocus={e => handleControlFocus(focusKey, e)}
                            onBlur={() => handleControlBlur(focusKey)}
                            {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === focusKey ? '1' : '0' } } as any : {})}
                            style={(state: any) => [
                              styles.hostOptionRow,
                              WEB_NO_OUTLINE,
                              active && styles.runtimeRowSelected,
                              !active && state.hovered && styles.runtimeRowHover,
                              focusedKey === focusKey && insetFocusRingStyle(palette.focusRing),
                            ]}
                          >
                            <View style={styles.hostOptionTextWrap}>
                              <Text style={[styles.runtimeName, { color: palette.text }]} numberOfLines={1}>
                                {label}
                              </Text>
                              <Text style={[styles.runtimeReason, { color: palette.textSecondary }]} numberOfLines={1}>
                                {hostStatus}
                              </Text>
                            </View>
                            {active ? <Ionicons name="checkmark" size={18} color={palette.checkmark} /> : null}
                          </Pressable>
                        </View>
                      );
                    })}
                  </View>
                ) : null}
              </View>

              {/* 本机未启动 / 离线：subtleFill 柔底提示，无粗蓝框，暂收起表单保留草稿 */}
              {hostView.phase === 'local_offline' ? (
                <View style={styles.softNoticeCard} testID="quick-create-local-daemon-banner">
                  <Text style={[styles.softNoticeTitle, { color: palette.text }]} testID="quick-create-offline-title">
                    本机服务未启动
                  </Text>

                  {!confirmDialogOpen ? (
                    <View style={styles.noticeActions}>
                      <Pressable
                        testID="quick-create-start-local-daemon"
                        accessibilityRole="button"
                        disabled={startingLocalDaemon || (localScan !== null && !localScan.supported)}
                        onPress={handleClickStartLocalDaemon}
                        onFocus={e => handleControlFocus('daemon:start', e)}
                        onBlur={() => handleControlBlur('daemon:start')}
                        {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'daemon:start' ? '1' : '0' } } as any : {})}
                        style={(state: any) => [
                          styles.noticePrimaryBtn,
                          WEB_NO_OUTLINE,
                          (startingLocalDaemon || (localScan !== null && !localScan.supported)) && styles.btnBusy,
                          state.pressed && !startingLocalDaemon && { opacity: 0.88 },
                          focusedKey === 'daemon:start' && insetFocusRingStyle(palette.focusRing),
                        ]}
                      >
                        {startingLocalDaemon ? (
                          <ActivityIndicator size="small" color={palette.onAccent} />
                        ) : null}
                        <Text style={[styles.noticePrimaryBtnText, { color: palette.onAccent }]}>
                          {startingLocalDaemon ? '正在启动…' : '启动本机服务'}
                        </Text>
                      </Pressable>

                      {hostView.readyRemoteAlternatives.length > 0 ? (
                        <Pressable
                          testID="quick-create-offline-switch-host"
                          accessibilityRole="button"
                          disabled={startingLocalDaemon}
                          onPress={() => setHostMenuOpen(true)}
                          onFocus={e => handleControlFocus('daemon:switch', e)}
                          onBlur={() => handleControlBlur('daemon:switch')}
                          {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'daemon:switch' ? '1' : '0' } } as any : {})}
                          style={(state: any) => [
                            styles.secondaryActionBtn,
                            WEB_NO_OUTLINE,
                            state.hovered && styles.secondaryActionBtnHover,
                            focusedKey === 'daemon:switch' && insetFocusRingStyle(palette.focusRing),
                          ]}
                        >
                          <Text style={[styles.secondaryActionBtnText, { color: palette.text }]}>切换主机</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : (
                    <View style={styles.confirmBox} testID="quick-create-daemon-confirm">
                      <Text style={[styles.confirmText, { color: palette.text }]}>{LOCAL_DAEMON_CONFIRM_TEXT}</Text>
                      <View style={styles.noticeActions}>
                        <Pressable
                          testID="quick-create-daemon-confirm-ok"
                          accessibilityRole="button"
                          onPress={() => { void runLocalDaemonStart(); }}
                          onFocus={e => handleControlFocus('confirm:ok', e)}
                          onBlur={() => handleControlBlur('confirm:ok')}
                          {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'confirm:ok' ? '1' : '0' } } as any : {})}
                          style={(state: any) => [
                            styles.noticePrimaryBtn,
                            WEB_NO_OUTLINE,
                            state.pressed && { opacity: 0.88 },
                            focusedKey === 'confirm:ok' && insetFocusRingStyle(palette.focusRing),
                          ]}
                        >
                          <Text style={[styles.noticePrimaryBtnText, { color: palette.onAccent }]}>确认安装并启动</Text>
                        </Pressable>
                        <Pressable
                          testID="quick-create-daemon-confirm-cancel"
                          accessibilityRole="button"
                          onPress={() => setConfirmDialogOpen(false)}
                          onFocus={e => handleControlFocus('confirm:cancel', e)}
                          onBlur={() => handleControlBlur('confirm:cancel')}
                          {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'confirm:cancel' ? '1' : '0' } } as any : {})}
                          style={(state: any) => [
                            styles.secondaryActionBtn,
                            WEB_NO_OUTLINE,
                            state.hovered && styles.secondaryActionBtnHover,
                            focusedKey === 'confirm:cancel' && insetFocusRingStyle(palette.focusRing),
                          ]}
                        >
                          <Text style={[styles.secondaryActionBtnText, { color: palette.text }]}>取消</Text>
                        </Pressable>
                      </View>
                    </View>
                  )}

                  {startingLocalDaemon ? (
                    <View style={styles.inlineProgress} testID="quick-create-daemon-progress">
                      <ActivityIndicator size="small" color={palette.checkmark} />
                      <Text style={[styles.softNoticeBody, { color: palette.textSecondary }]}>
                        正在准备并启动本机服务…
                      </Text>
                    </View>
                  ) : null}

                  {friendlyErr ? (
                    <View style={styles.daemonErrBox} testID="quick-create-daemon-error">
                      <Text style={[styles.daemonErrTitle, { color: palette.errorText }]}>{friendlyErr.summary}</Text>
                      <Text style={[styles.softNoticeBody, { color: palette.textSecondary }]}>{friendlyErr.nextStep}</Text>
                      <View style={styles.noticeActions}>
                        <Pressable
                          testID="quick-create-daemon-retry"
                          accessibilityRole="button"
                          disabled={startingLocalDaemon}
                          onPress={() => { void runLocalDaemonStart(); }}
                          onFocus={e => handleControlFocus('daemon:retry', e)}
                          onBlur={() => handleControlBlur('daemon:retry')}
                          {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'daemon:retry' ? '1' : '0' } } as any : {})}
                          style={(state: any) => [
                            styles.secondaryActionBtn,
                            WEB_NO_OUTLINE,
                            state.hovered && styles.secondaryActionBtnHover,
                            focusedKey === 'daemon:retry' && insetFocusRingStyle(palette.focusRing),
                          ]}
                        >
                          <Text style={[styles.secondaryActionBtnText, { color: palette.text }]}>重试</Text>
                        </Pressable>
                        {daemonReport && daemonReport.steps.length > 0 ? (
                          <Pressable
                            testID="quick-create-daemon-details-toggle"
                            accessibilityRole="button"
                            onPress={() => setDaemonLogsOpen(v => !v)}
                            onFocus={e => handleControlFocus('daemon:details', e)}
                            onBlur={() => handleControlBlur('daemon:details')}
                            {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'daemon:details' ? '1' : '0' } } as any : {})}
                            style={(state: any) => [
                              styles.inlineTextBtn,
                              WEB_NO_OUTLINE,
                              state.hovered && styles.inlineTextBtnHover,
                              focusedKey === 'daemon:details' && insetFocusRingStyle(palette.focusRing),
                            ]}
                          >
                            <Text style={[styles.inlineTextBtnLabel, { color: palette.link }]}>
                              {daemonLogsOpen ? '收起详情' : '查看详情'}
                            </Text>
                          </Pressable>
                        ) : null}
                      </View>
                      {daemonLogsOpen && daemonReport ? (
                        <View style={styles.logBox} testID="quick-create-daemon-logs">
                          {daemonReport.steps.map((s, idx) => (
                            <View key={`${idx}-${s.name}`} style={{ gap: 2 }}>
                              <Text style={[styles.logStepTitle, { color: s.ok ? palette.successText : palette.errorText }]}>
                                {`${s.ok ? '✓' : '✗'} ${s.name}`}
                              </Text>
                              {s.output ? (
                                <Text style={[styles.logStepOut, { color: palette.textSecondary }]} selectable>
                                  {s.output}
                                </Text>
                              ) : null}
                            </View>
                          ))}
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              ) : null}

              {/* 已在线但不可创建：展示实际阻断原因，绝不误导重复启动 */}
              {hostView.phase === 'online_blocked' ? (
                <View style={styles.softNoticeCard} testID="quick-create-host-blocked">
                  <Text style={[styles.softNoticeTitle, { color: palette.text }]}>
                    {selectedItem?.isLocal ? '本机服务暂不可创建节点' : '当前主机暂不可创建节点'}
                  </Text>
                  <Text style={[styles.softNoticeBody, { color: palette.textSecondary }]}>
                    {blockedCapability?.detail || blockedCapability?.label || '该主机当前无法创建新节点'}
                  </Text>
                  <View style={styles.noticeActions}>
                    <Pressable
                      testID="quick-create-blocked-refresh"
                      accessibilityRole="button"
                      onPress={() => { void loadAll(); }}
                      onFocus={e => handleControlFocus('blocked:refresh', e)}
                      onBlur={() => handleControlBlur('blocked:refresh')}
                      {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'blocked:refresh' ? '1' : '0' } } as any : {})}
                      style={(state: any) => [
                        styles.secondaryActionBtn,
                        WEB_NO_OUTLINE,
                        state.hovered && styles.secondaryActionBtnHover,
                        focusedKey === 'blocked:refresh' && insetFocusRingStyle(palette.focusRing),
                      ]}
                    >
                      <Text style={[styles.secondaryActionBtnText, { color: palette.text }]}>刷新状态</Text>
                    </Pressable>
                    {hostView.otherReadyAlternatives.length > 0 ? (
                      <Pressable
                        testID="quick-create-blocked-switch"
                        accessibilityRole="button"
                        onPress={() => setHostMenuOpen(true)}
                        onFocus={e => handleControlFocus('blocked:switch', e)}
                        onBlur={() => handleControlBlur('blocked:switch')}
                        {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'blocked:switch' ? '1' : '0' } } as any : {})}
                        style={(state: any) => [
                          styles.secondaryActionBtn,
                          WEB_NO_OUTLINE,
                          state.hovered && styles.secondaryActionBtnHover,
                          focusedKey === 'blocked:switch' && insetFocusRingStyle(palette.focusRing),
                        ]}
                      >
                        <Text style={[styles.secondaryActionBtnText, { color: palette.text }]}>切换主机</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              ) : null}

              {/* 所选远端主机离线 */}
              {hostView.phase === 'remote_offline' ? (
                <View style={styles.softNoticeCard} testID="quick-create-remote-offline">
                  <Text style={[styles.softNoticeTitle, { color: palette.text }]}>所选主机当前离线</Text>
                  <View style={styles.noticeActions}>
                    <Pressable
                      testID="quick-create-remote-refresh"
                      accessibilityRole="button"
                      onPress={() => { void loadAll(); }}
                      onFocus={e => handleControlFocus('remote:refresh', e)}
                      onBlur={() => handleControlBlur('remote:refresh')}
                      {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'remote:refresh' ? '1' : '0' } } as any : {})}
                      style={(state: any) => [
                        styles.secondaryActionBtn,
                        WEB_NO_OUTLINE,
                        state.hovered && styles.secondaryActionBtnHover,
                        focusedKey === 'remote:refresh' && insetFocusRingStyle(palette.focusRing),
                      ]}
                    >
                      <Text style={[styles.secondaryActionBtnText, { color: palette.text }]}>刷新状态</Text>
                    </Pressable>
                    {hostView.showHostSwitch ? (
                      <Pressable
                        testID="quick-create-remote-switch"
                        accessibilityRole="button"
                        onPress={() => setHostMenuOpen(true)}
                        onFocus={e => handleControlFocus('remote:switch', e)}
                        onBlur={() => handleControlBlur('remote:switch')}
                        {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'remote:switch' ? '1' : '0' } } as any : {})}
                        style={(state: any) => [
                          styles.secondaryActionBtn,
                          WEB_NO_OUTLINE,
                          state.hovered && styles.secondaryActionBtnHover,
                          focusedKey === 'remote:switch' && insetFocusRingStyle(palette.focusRing),
                        ]}
                      >
                        <Text style={[styles.secondaryActionBtnText, { color: palette.text }]}>切换主机</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              ) : null}

              {/* 主机确认可建后才展开创建表单（取消外层包裹卡） */}
              {hostView.canShowForm && selectedDaemon ? (
                <View style={styles.formFlow} testID="quick-create-form">
                  {/* 1. 选择 AI（等宽单列苹果分组白卡，零绿药丸、零蓝框） */}
                  {!inCodexSetup && primaryItems.length > 0 ? (
                    <View style={styles.section}>
                      <RuntimeSetupGuide
                        openCodexRef={openCodexRef}
                        canManageInstall={operatorAuth.reason === 'loading' ? undefined : operatorAuth.allowed}
                        key={JSON.stringify([scopeKey, selectedDaemon.daemon_node_id])}
                        host={selectedDaemon} selected={activeRuntime?.def.id} disabled={busy}
                        supported={id => primaryItems.some(item => item.def.id === id)}
                        allowed={id => primaryItems.some(item => item.def.id === id && item.selectable)}
                        onChoose={id => {
                          const item = primaryItems.find(row => row.def.id === id && row.selectable);
                          if (!item || busy || activeRuntime?.def.id === id) return;
                          setRuntimeId(id);
                          setModel(item.def.models[0] ?? '');
                        }}
                        install={installEntry}
                        onInstall={codexSetup.canOneClickCodexInstall ? handleStartCodexInstall : undefined}
                        localWorkspace={isDesktopApp && cfg.profileId === LOCAL_HUB_PROFILE_ID && operatorAuth.allowed
                          && !startingLocalDaemon && canCheckLocalCodexService(selectedDaemon, localScan) ? cfg : undefined}
                        onRefreshInstall={handleRefreshCodexInstall}
                        login={codexSetup.canInAppCodexLogin ? {
                          busy: codexLoginBusy, started: !!codexLoginSession, view: codexLoginView, note: codexLoginNote,
                          onPress: () => codexLoginSession
                            ? void runCodexDeviceLogin({ action: 'read', session_id: codexLoginSession })
                            : handleStartCodexDeviceLogin(),
                        } : undefined}
                        checking={rechecking} onRecheck={recheckReadiness}
                        feedback={recheckFeedback?.tone === 'error' ? recheckFeedback.text : null}
                      >
                        <Text style={[styles.sectionLabel, { color: palette.textSecondary }]}>选择 AI</Text>
                      </RuntimeSetupGuide>
                      <View
                        style={styles.groupedCard}
                        testID="quick-create-runtime-list"
                        accessibilityRole="radiogroup"
                        accessibilityLabel="选择 AI"
                      >
                        {primaryItems.map((item, idx) => renderRuntimeRow(item, primaryItems, idx))}
                      </View>
                    </View>
                  ) : null}

                  {showWindowsCodex ? (
                    <WindowsCodexSetup key={windowsHostKey} cfg={cfg} hostname={selectedDaemon.hostname}
                      expanded={inCodexSetup} toggle={() => setCodexSetupKey(inCodexSetup ? null : windowsHostKey)}
                      copy={copyCommand} copiedKey={copiedKey} onOpen={onCreated}
                      busy={busy || codexInstallBusy || rechecking || codexLoginBusy} />
                  ) : null}

                  {(unavailableOnWindows.length > 0 || windowsRefusal) ? (
                    <View style={styles.windowsGuidance} testID="quick-create-windows-guidance">
                      <Text style={[styles.softNoticeBody, { color: palette.textSecondary }]}>
                        {showWindowsCodex
                          ? (unavailableOnWindows.includes('OpenCode')
                            ? '团队已有 Codex 或 OpenCode？登录后直接聊天，无需在本机重复创建。'
                            : '团队已有 Codex？登录后直接聊天，无需在本机重复创建。')
                          : unavailableOnWindows.length
                          ? `Windows 快速创建暂不支持 ${unavailableOnWindows.join(' 和 ')}，可连接团队的已有节点。`
                          : '这台 Windows 电脑不支持当前创建方式，可连接团队的已有节点。'}
                      </Text>
                      <View style={styles.noticeActions}>
                        <Pressable
                          accessibilityRole="button"
                          testID="quick-create-connect-hub"
                          onPress={() => onConnectHub({
                            scopeKey,
                            daemonId: selectedDaemon.daemon_node_id,
                            name: nameManuallyEdited ? name : null,
                            workdir: workdirEdited,
                          })}
                          disabled={busy || codexInstallBusy || rechecking || codexLoginBusy}
                          style={styles.inlineTextBtn}
                        >
                          <Text style={[styles.inlineTextBtnLabel, { color: palette.link }]}>连接已有 Hub</Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="link"
                          testID="quick-create-windows-guide"
                          onPress={async () => {
                            const opened = await openExternal(WINDOWS_GUIDE).catch(() => false);
                            if (aliveRef.current) setGuideUnavailable(!opened);
                          }}
                          style={styles.inlineTextBtn}
                        >
                          <Text style={[styles.inlineTextBtnLabel, { color: palette.link }]}>Windows 接入指南 ↗</Text>
                        </Pressable>
                      </View>
                      {guideUnavailable ? (
                        <Text selectable style={[styles.softNoticeBody, { color: palette.text }]} accessibilityLiveRegion="polite">
                          浏览器未能打开，请复制链接访问 {WINDOWS_GUIDE}
                        </Text>
                      ) : null}
                    </View>
                  ) : null}

                  {/* The remaining fields and primary action belong to the daemon runtime, not standalone Codex. */}
                  {!inCodexSetup && <>
                  {/* #6240 OpenCode 仅 V2 代际提示：绝不混发 V1 请求、绝不自动授权，直达高级向导 */}
                  {opencodeV2Info ? (
                    <View style={styles.softNoticeCard} testID="quick-create-opencode-v2-card">
                      <Text style={[styles.softNoticeTitle, { color: palette.text }]} testID="quick-create-opencode-v2-title">
                        {opencodeV2Info.title}
                      </Text>
                      <Text style={[styles.softNoticeBody, { color: palette.textSecondary }]} testID="quick-create-opencode-v2-detail">
                        {opencodeV2Info.detail}
                      </Text>
                      <View style={styles.noticeActions}>
                        <Pressable
                          testID="quick-create-opencode-v2-wizard"
                          accessibilityRole="button"
                          onPress={() => onOpenWizard(selectedDaemon)}
                          onFocus={e => handleControlFocus('opencode:v2-wizard', e)}
                          onBlur={() => handleControlBlur('opencode:v2-wizard')}
                          {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'opencode:v2-wizard' ? '1' : '0' } } as any : {})}
                          style={(state: any) => [
                            styles.secondaryActionBtn,
                            WEB_NO_OUTLINE,
                            state.hovered && styles.secondaryActionBtnHover,
                            focusedKey === 'opencode:v2-wizard' && insetFocusRingStyle(palette.focusRing),
                          ]}
                        >
                          <Text style={[styles.secondaryActionBtnText, { color: palette.text }]}>前往高级向导（选择 V2）</Text>
                        </Pressable>
                        <Pressable
                          testID="quick-create-opencode-v2-recheck"
                          accessibilityRole="button"
                          disabled={rechecking || codexInstallBusy}
                          onPress={() => { void recheckReadiness(); }}
                          onFocus={e => handleControlFocus('opencode:v2-recheck', e)}
                          onBlur={() => handleControlBlur('opencode:v2-recheck')}
                          {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'opencode:v2-recheck' ? '1' : '0' } } as any : {})}
                          style={(state: any) => [
                            styles.inlineTextBtn,
                            WEB_NO_OUTLINE,
                            state.hovered && styles.inlineTextBtnHover,
                            focusedKey === 'opencode:v2-recheck' && insetFocusRingStyle(palette.focusRing),
                          ]}
                        >
                          <Text style={[styles.inlineTextBtnLabel, { color: palette.link }]}>
                            {rechecking ? '检测中…' : '重新检测'}
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : null}

                  {/* 2. 节点名称（高 44、圆角 10、不抢焦点、键盘专属 2px 内焦点环、失焦或提交失败才报错） */}
                  <View style={styles.section}>
                    <Text style={[styles.sectionLabel, { color: palette.textSecondary }]}>节点名称</Text>
                    <TextInput
                      ref={nameInputRef}
                      testID="quick-create-name-input"
                      accessibilityLabel="节点名称"
                      value={name}
                      onChangeText={v => {
                        setNameManuallyEdited(true);
                        setName(v);
                        if (submitAttempted && checkNodeName(v).ok) {
                          setSubmitAttempted(false);
                        }
                      }}
                      onFocus={e => handleControlFocus('input:name', e)}
                      onBlur={() => {
                        handleControlBlur('input:name');
                        setNameTouched(true);
                      }}
                      onKeyPress={(e: any) => {
                        const native = e?.nativeEvent;
                        if (native?.isComposing || native?.keyCode === 229) {
                          composingRef.current = true;
                        }
                      }}
                      onSubmitEditing={() => { void handleCreate(); }}
                      placeholder="例如 Claude助手1"
                      placeholderTextColor={palette.textSecondary}
                      editable={!busy}
                      autoCapitalize="none"
                      autoCorrect={false}
                      {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'input:name' ? '1' : '0' } } as any : {})}
                      style={[
                        styles.input,
                        WEB_NO_OUTLINE,
                        { color: palette.text },
                        showNameError && { borderColor: palette.errorText },
                        focusedKey === 'input:name' && insetFocusRingStyle(palette.focusRing),
                      ]}
                    />
                    {showNameError && !nameCheck.ok ? (
                      <Text
                        style={[styles.errHint, { color: palette.errorText }]}
                        testID="quick-create-name-error"
                        accessibilityRole="alert"
                      >
                        {nameCheck.message}
                      </Text>
                    ) : null}
                  </View>

                  {/* 2.5 #6240 Codex 执行权限显式确认（取消静默默认自动执行，默认安全受限模式，允许用户主动选择） */}
                  {activeRuntime?.selectable && isCodexQuickCreateRuntime(activeRuntime.def.id) ? (
                    <View style={styles.section} testID="quick-create-codex-perm-section">
                      <Text style={[styles.sectionLabel, { color: palette.textSecondary }]}>执行权限</Text>
                      <View style={styles.permSegmentRow} testID="quick-create-codex-perm-group">
                        {QUICK_CREATE_CODEX_PERMISSION_OPTIONS.map(opt => {
                          const selected = codexPermissionMode === opt.mode;
                          const fKey = `perm:${opt.mode}`;
                          return (
                            <Pressable
                              key={opt.mode}
                              testID={`quick-create-codex-perm-${opt.mode}`}
                              accessibilityRole="button"
                              accessibilityLabel={opt.label}
                              accessibilityState={{ selected, disabled: busy }}
                              aria-pressed={selected}
                              disabled={busy}
                              onPress={() => setCodexPermissionMode(opt.mode)}
                              onFocus={e => handleControlFocus(fKey, e)}
                              onBlur={() => handleControlBlur(fKey)}
                              {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === fKey ? '1' : '0' } } as any : {})}
                              style={(state: any) => [
                                styles.permSegmentBtn,
                                WEB_NO_OUTLINE,
                                selected && styles.optionChipActive,
                                !selected && state.hovered && !busy && styles.runtimeRowHover,
                                focusedKey === fKey && insetFocusRingStyle(palette.focusRing),
                              ]}
                            >
                              <Text
                                style={[
                                  styles.optionChipText,
                                  { color: selected ? palette.text : palette.textSecondary },
                                  selected && styles.optionChipTextActive,
                                ]}
                                numberOfLines={1}
                              >
                                {opt.label}
                              </Text>
                              {selected ? <Ionicons name="checkmark" size={16} color={palette.checkmark} /> : null}
                            </Pressable>
                          );
                        })}
                      </View>
                      <Text
                        testID="quick-create-codex-perm-desc"
                        style={[styles.permScopeDesc, { color: palette.textSecondary }]}
                      >
                        {codexPermissionScopeDescription(codexPermissionMode)}
                      </Text>
                    </View>
                  ) : null}

                  {/* 3. 更多选项（默认折叠；展开保留模型、目录、兼容模式、可选部门与高级向导；折叠保留编辑值） */}
                  <View style={styles.section}>
                    <Pressable
                      testID="quick-create-more-toggle"
                      accessibilityRole="button"
                      accessibilityLabel="更多选项"
                      accessibilityState={{ expanded: moreOpen }}
                      aria-expanded={moreOpen}
                      onPress={() => setMoreOpen(v => !v)}
                      onFocus={e => handleControlFocus('more:toggle', e)}
                      onBlur={() => handleControlBlur('more:toggle')}
                      {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'more:toggle' ? '1' : '0' } } as any : {})}
                      style={(state: any) => [
                        styles.moreToggle,
                        WEB_NO_OUTLINE,
                        state.hovered && styles.moreToggleHover,
                        focusedKey === 'more:toggle' && insetFocusRingStyle(palette.focusRing),
                      ]}
                    >
                      <View style={styles.moreToggleLeft}>
                        <Ionicons
                          name={moreOpen ? 'chevron-down' : 'chevron-forward'}
                          size={16}
                          color={palette.icon}
                        />
                        <Text style={[styles.moreToggleLabel, { color: palette.text }]}>更多选项</Text>
                      </View>
                      {workdirEdited ? (
                        <Text style={[styles.moreSummary, { color: palette.textSecondary }]} numberOfLines={1}>
                          {workdirEdited}
                        </Text>
                      ) : null}
                    </Pressable>

                    {moreOpen ? (
                      <View style={styles.moreBody} testID="quick-create-more-body">
                        {/* 高级 / 兼容模式（仅 codex-sdk 等兼容运行时，绝不混入主列表） */}
                        {advancedSelectable.length > 0 ? (
                          <View style={styles.moreField}>
                            <Pressable
                              testID="quick-create-advanced-runtimes-toggle"
                              accessibilityRole="button"
                              accessibilityState={{ expanded: advancedRuntimesOpen || !!activeRuntime?.def.advanced }}
                              aria-expanded={advancedRuntimesOpen || !!activeRuntime?.def.advanced}
                              onPress={() => setAdvancedRuntimesOpen(v => !v)}
                              onFocus={e => handleControlFocus('more:adv', e)}
                              onBlur={() => handleControlBlur('more:adv')}
                              {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'more:adv' ? '1' : '0' } } as any : {})}
                              style={(state: any) => [
                                styles.subToggle,
                                WEB_NO_OUTLINE,
                                state.hovered && styles.moreToggleHover,
                                focusedKey === 'more:adv' && insetFocusRingStyle(palette.focusRing),
                              ]}
                            >
                              <Ionicons
                                name={(advancedRuntimesOpen || !!activeRuntime?.def.advanced) ? 'chevron-down' : 'chevron-forward'}
                                size={15}
                                color={palette.icon}
                              />
                              <Text style={[styles.moreFieldLabel, { color: palette.textSecondary }]}>
                                {`兼容模式（${advancedSelectable.length}）`}
                              </Text>
                            </Pressable>
                            {(advancedRuntimesOpen || !!activeRuntime?.def.advanced) ? (
                              <View
                                style={styles.groupedCard}
                                testID="quick-create-advanced-runtime-list"
                                accessibilityRole="radiogroup"
                                accessibilityLabel="兼容模式运行时"
                              >
                                {advancedSelectable.map((item, idx) => renderRuntimeRow(item, advancedSelectable, idx))}
                              </View>
                            ) : null}
                          </View>
                        ) : null}

                        {/* 模型选择（Codex SDK 兼容模式支持留空或手填） */}
                        {showModelInfo && activeRuntime?.selectable && activeRuntime.def.id === 'codex-sdk' ? (
                          <View style={styles.moreField}>
                            <Text style={[styles.moreFieldLabel, { color: palette.textSecondary }]}>
                              模型（可选，留空跟随账号默认）
                            </Text>
                            <TextInput
                              testID="quick-create-codex-sdk-model"
                              accessibilityLabel="Codex SDK 模型"
                              value={model}
                              onChangeText={setModel}
                              onSubmitEditing={() => { void handleCreate(); }}
                              onFocus={e => handleControlFocus('input:codex-model', e)}
                              onBlur={() => handleControlBlur('input:codex-model')}
                              placeholder="留空跟随账号默认，或手填模型 ID"
                              placeholderTextColor={palette.textSecondary}
                              editable={!busy}
                              autoCapitalize="none"
                              autoCorrect={false}
                              {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'input:codex-model' ? '1' : '0' } } as any : {})}
                              style={[
                                styles.input,
                                WEB_NO_OUTLINE,
                                { color: palette.text },
                                focusedKey === 'input:codex-model' && insetFocusRingStyle(palette.focusRing),
                              ]}
                            />
                          </View>
                        ) : null}

                        {showModelInfo && activeRuntime?.selectable && activeRuntime.def.models.length > 0 ? (
                          <View style={styles.moreField}>
                            <Text style={[styles.moreFieldLabel, { color: palette.textSecondary }]}>模型</Text>
                            <View style={styles.chipRow} testID="quick-create-model-list" accessibilityRole="radiogroup">
                              {activeRuntime.def.models.slice(0, 8).map(m => {
                                const picked = (model || activeRuntime.def.models[0]) === m;
                                const fKey = `model:${m}`;
                                return (
                                  <Pressable
                                    key={m}
                                    testID={`quick-create-model-${m}`}
                                    accessibilityRole="radio"
                                    accessibilityState={{ checked: picked }}
                                    aria-checked={picked}
                                    onPress={() => setModel(m)}
                                    onFocus={e => handleControlFocus(fKey, e)}
                                    onBlur={() => handleControlBlur(fKey)}
                                    {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === fKey ? '1' : '0' } } as any : {})}
                                    style={(state: any) => [
                                      styles.optionChip,
                                      WEB_NO_OUTLINE,
                                      picked && styles.optionChipActive,
                                      !picked && state.hovered && styles.runtimeRowHover,
                                      focusedKey === fKey && insetFocusRingStyle(palette.focusRing),
                                    ]}
                                  >
                                    <Text
                                      style={[
                                        styles.optionChipText,
                                        { color: picked ? palette.text : palette.textSecondary },
                                        picked && styles.optionChipTextActive,
                                      ]}
                                    >
                                      {m}
                                    </Text>
                                  </Pressable>
                                );
                              })}
                            </View>
                          </View>
                        ) : null}

                        {/* 工作目录（当前值「自动」 / 选择文件夹 / 最近） */}
                        {workdirRoot ? (
                          <View style={styles.moreField}>
                            <Text style={[styles.moreFieldLabel, { color: palette.textSecondary }]}>工作目录</Text>
                            <View style={styles.dirRow}>
                              <View style={styles.dirValueBox}>
                                <Text
                                  style={[styles.dirValueText, { color: palette.text }]}
                                  numberOfLines={1}
                                  testID="quick-create-workdir-value"
                                >
                                  {workdirEdited ?? '自动'}
                                </Text>
                              </View>
                              <Pressable
                                testID="quick-create-pick-dir"
                                accessibilityRole="button"
                                disabled={busy}
                                onPress={() => { void handlePickDirectory(); }}
                                onFocus={e => handleControlFocus('more:pick-dir', e)}
                                onBlur={() => handleControlBlur('more:pick-dir')}
                                {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'more:pick-dir' ? '1' : '0' } } as any : {})}
                                style={(state: any) => [
                                  styles.secondaryActionBtn,
                                  WEB_NO_OUTLINE,
                                  state.hovered && !busy && styles.secondaryActionBtnHover,
                                  focusedKey === 'more:pick-dir' && insetFocusRingStyle(palette.focusRing),
                                ]}
                              >
                                <Ionicons name="folder-open-outline" size={16} color={palette.icon} />
                                <Text style={[styles.secondaryActionBtnText, { color: palette.text }]}>选择文件夹</Text>
                              </Pressable>
                              {workdirEdited ? (
                                <Pressable
                                  testID="quick-create-reset-dir"
                                  accessibilityRole="button"
                                  onPress={() => setWorkdirEdited(null)}
                                  onFocus={e => handleControlFocus('more:reset-dir', e)}
                                  onBlur={() => handleControlBlur('more:reset-dir')}
                                  {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'more:reset-dir' ? '1' : '0' } } as any : {})}
                                  style={(state: any) => [
                                    styles.inlineTextBtn,
                                    WEB_NO_OUTLINE,
                                    state.hovered && styles.inlineTextBtnHover,
                                    focusedKey === 'more:reset-dir' && insetFocusRingStyle(palette.focusRing),
                                  ]}
                                >
                                  <Text style={[styles.inlineTextBtnLabel, { color: palette.link }]}>恢复自动</Text>
                                </Pressable>
                              ) : null}
                            </View>
                            {wdError ? (
                              <Text style={[styles.errHint, { color: palette.errorText }]} testID="quick-create-workdir-error">
                                {wdError}
                              </Text>
                            ) : null}
                            {recentWorkdirs.length > 0 ? (
                              <View style={styles.recentWrap}>
                                <Text style={[styles.moreFieldLabel, { color: palette.textSecondary }]}>最近</Text>
                                <View style={styles.chipRow}>
                                  {recentWorkdirs.map(dir => {
                                    const fKey = `recent:${dir}`;
                                    return (
                                      <Pressable
                                        key={dir}
                                        accessibilityRole="button"
                                        onPress={() => setWorkdirEdited(dir)}
                                        onFocus={e => handleControlFocus(fKey, e)}
                                        onBlur={() => handleControlBlur(fKey)}
                                        {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === fKey ? '1' : '0' } } as any : {})}
                                        style={(state: any) => [
                                          styles.optionChip,
                                          WEB_NO_OUTLINE,
                                          workdirEdited === dir && styles.optionChipActive,
                                          state.hovered && styles.runtimeRowHover,
                                          focusedKey === fKey && insetFocusRingStyle(palette.focusRing),
                                        ]}
                                      >
                                        <Text style={[styles.optionChipText, { color: palette.textSecondary }]} numberOfLines={1}>
                                          {dir}
                                        </Text>
                                      </Pressable>
                                    );
                                  })}
                                </View>
                              </View>
                            ) : null}
                          </View>
                        ) : null}

                        {/* 部门选择（Hub 支持时显示） */}
                        {deptChoices.length > 0 ? (
                          <View style={styles.moreField}>
                            <Text style={[styles.moreFieldLabel, { color: palette.textSecondary }]}>所属部门</Text>
                            <View style={styles.chipRow} testID="quick-create-dept-list" accessibilityRole="radiogroup">
                              {deptChoices.map(dc => {
                                const picked = deptValue === dc.id;
                                const fKey = `dept:${dc.id}`;
                                return (
                                  <Pressable
                                    key={dc.id}
                                    testID={`quick-create-dept-${dc.id}`}
                                    accessibilityRole="radio"
                                    accessibilityState={{ checked: picked }}
                                    aria-checked={picked}
                                    onPress={() => setDeptValue(picked ? null : dc.id)}
                                    onFocus={e => handleControlFocus(fKey, e)}
                                    onBlur={() => handleControlBlur(fKey)}
                                    {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === fKey ? '1' : '0' } } as any : {})}
                                    style={(state: any) => [
                                      styles.optionChip,
                                      WEB_NO_OUTLINE,
                                      picked && styles.optionChipActive,
                                      !picked && state.hovered && styles.runtimeRowHover,
                                      focusedKey === fKey && insetFocusRingStyle(palette.focusRing),
                                    ]}
                                  >
                                    <Text
                                      style={[
                                        styles.optionChipText,
                                        { color: picked ? palette.text : palette.textSecondary },
                                        picked && styles.optionChipTextActive,
                                      ]}
                                    >
                                      {dc.name}
                                    </Text>
                                  </Pressable>
                                );
                              })}
                            </View>
                          </View>
                        ) : null}

                        {/* 高级向导入口 */}
                        <View style={styles.wizardLinkRow}>
                          <Pressable
                            testID="quick-create-open-wizard"
                            accessibilityRole="button"
                            onPress={() => onOpenWizard(selectedDaemon)}
                            onFocus={e => handleControlFocus('more:wizard', e)}
                            onBlur={() => handleControlBlur('more:wizard')}
                            {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'more:wizard' ? '1' : '0' } } as any : {})}
                            style={(state: any) => [
                              styles.inlineTextBtn,
                              WEB_NO_OUTLINE,
                              state.hovered && styles.inlineTextBtnHover,
                              focusedKey === 'more:wizard' && insetFocusRingStyle(palette.focusRing),
                            ]}
                          >
                            <Text style={[styles.inlineTextBtnLabel, { color: palette.link }]}>高级向导 →</Text>
                          </Pressable>
                        </View>
                      </View>
                    ) : null}
                  </View>

                  {/* #6237 无可用 AI 时的可执行下一步内联面板（登录 / 安装 / 查看可用方式） */}
                  {primaryAction.kind !== 'create' && (recoveryOpen || codexInstallBusy || installEntry.phase === 'failed' || installEntry.phase === 'unconfirmed') ? (
                    <View
                      style={styles.softNoticeCard}
                      testID="quick-create-recovery-panel"
                      {...(Platform.OS === 'web' ? { dataSet: { recoveryKind: primaryAction.kind } } as any : {})}
                    >
                      <Text style={[styles.softNoticeTitle, { color: palette.text }]} testID="quick-create-recovery-title">
                        {primaryAction.headline}
                      </Text>

                      {primaryAction.steps.length > 0 ? (
                        <View style={styles.recoveryStepList}>
                          {primaryAction.steps.map(step => (
                            <View key={step.runtimeId} style={styles.recoveryStepRow} testID={`quick-create-recovery-step-${step.runtimeId}`}>
                              <View style={styles.recoveryStepHeader}>
                                <Text style={[styles.recoveryStepName, { color: palette.text }]}>{step.label}</Text>
                                <Text style={[styles.recoveryStepReason, { color: palette.textSecondary }]}>{step.reason}</Text>
                              </View>

                              {step.canOneClickInstall ? (
                                <View style={styles.recoverySubBlock}>
                                  <View style={styles.noticeActions}>
                                    <Pressable
                                      testID="quick-create-codex-oneclick-btn"
                                      accessibilityRole="button"
                                      disabled={codexInstallBusy || rechecking}
                                      onPress={() => {
                                        if (installEntry.phase === 'unconfirmed') {
                                          void handleRefreshCodexInstall();
                                        } else {
                                          void handleStartCodexInstall();
                                        }
                                      }}
                                      onFocus={e => handleControlFocus('recovery:codex-install', e)}
                                      onBlur={() => handleControlBlur('recovery:codex-install')}
                                      {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'recovery:codex-install' ? '1' : '0' } } as any : {})}
                                      style={(state: any) => [
                                        styles.secondaryActionBtn,
                                        WEB_NO_OUTLINE,
                                        state.hovered && !(codexInstallBusy || rechecking) && styles.secondaryActionBtnHover,
                                        focusedKey === 'recovery:codex-install' && insetFocusRingStyle(palette.focusRing),
                                      ]}
                                    >
                                      {codexInstallBusy ? <ActivityIndicator size="small" color={palette.checkmark} /> : null}
                                      <Text style={[styles.secondaryActionBtnText, { color: palette.text }]}>
                                        {codexInstallBusy
                                          ? phaseDisplayLabel(installEntry)
                                          : installEntry.phase === 'unconfirmed'
                                            ? '刷新安装状态'
                                            : installEntry.phase === 'failed'
                                              ? '重试一键安装 Codex'
                                              : '一键安装 Codex'}
                                      </Text>
                                    </Pressable>
                                  </View>
                                  {installEntry.phase !== 'idle' ? (
                                    <View style={styles.inlineProgress} testID="quick-create-codex-install-status">
                                      {codexInstallBusy ? <ActivityIndicator size="small" color={palette.checkmark} /> : null}
                                      <Text
                                        style={[
                                          styles.softNoticeBody,
                                          { color: installEntry.phase === 'failed' ? palette.errorText : palette.textSecondary },
                                        ]}
                                      >
                                        {installEntry.phase === 'failed'
                                          ? (installEntry.errorMessage || '安装失败，可重试或使用下方手动命令')
                                          : installEntry.phase === 'unconfirmed'
                                            ? '安装结果待确认，请点击「刷新安装状态」确认进度'
                                            : phaseDisplayLabel(installEntry)}
                                      </Text>
                                    </View>
                                  ) : null}
                                </View>
                              ) : null}

                              {step.canInAppCodexLogin ? (
                                <View style={styles.recoverySubBlock}>
                                  <View style={styles.noticeActions}>
                                    {!codexLoginSession ? (
                                      <Pressable
                                        testID="quick-create-codex-device-login"
                                        accessibilityRole="button"
                                        disabled={codexLoginBusy || rechecking}
                                        onPress={handleStartCodexDeviceLogin}
                                        onFocus={e => handleControlFocus('recovery:codex-login', e)}
                                        onBlur={() => handleControlBlur('recovery:codex-login')}
                                        {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'recovery:codex-login' ? '1' : '0' } } as any : {})}
                                        style={(state: any) => [
                                          styles.secondaryActionBtn,
                                          WEB_NO_OUTLINE,
                                          state.hovered && !codexLoginBusy && styles.secondaryActionBtnHover,
                                          focusedKey === 'recovery:codex-login' && insetFocusRingStyle(palette.focusRing),
                                        ]}
                                      >
                                        {codexLoginBusy ? <ActivityIndicator size="small" color={palette.checkmark} /> : null}
                                        <Text style={[styles.secondaryActionBtnText, { color: palette.text }]}>
                                          {codexLoginBusy ? '正在发起登录…' : '获取设备登录码'}
                                        </Text>
                                      </Pressable>
                                    ) : (
                                      <Pressable
                                        testID="quick-create-codex-login-check"
                                        accessibilityRole="button"
                                        disabled={codexLoginBusy || rechecking}
                                        onPress={() => { void runCodexDeviceLogin({ action: 'read', session_id: codexLoginSession }); }}
                                        onFocus={e => handleControlFocus('recovery:codex-check', e)}
                                        onBlur={() => handleControlBlur('recovery:codex-check')}
                                        {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'recovery:codex-check' ? '1' : '0' } } as any : {})}
                                        style={(state: any) => [
                                          styles.secondaryActionBtn,
                                          WEB_NO_OUTLINE,
                                          state.hovered && !codexLoginBusy && styles.secondaryActionBtnHover,
                                          focusedKey === 'recovery:codex-check' && insetFocusRingStyle(palette.focusRing),
                                        ]}
                                      >
                                        <Text style={[styles.secondaryActionBtnText, { color: palette.text }]}>
                                          {codexLoginBusy ? '检查中…' : '检查授权状态'}
                                        </Text>
                                      </Pressable>
                                    )}
                                  </View>
                                  {codexLoginView?.status === 'awaiting_user' && codexLoginView.challenge ? (
                                    <View style={styles.cmdBox} testID="quick-create-codex-login-challenge">
                                      <Text selectable testID="quick-create-codex-login-code" style={[styles.deviceCodeText, { color: palette.text }]}>
                                        {codexLoginView.challenge.userCode}
                                      </Text>
                                      <Pressable
                                        testID="quick-create-codex-login-open"
                                        accessibilityRole="button"
                                        onPress={() => { void openExternal(codexLoginView.challenge!.verificationUrl); }}
                                        onFocus={e => handleControlFocus('recovery:codex-open', e)}
                                        onBlur={() => handleControlBlur('recovery:codex-open')}
                                        {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'recovery:codex-open' ? '1' : '0' } } as any : {})}
                                        style={(state: any) => [
                                          styles.inlineTextBtn,
                                          WEB_NO_OUTLINE,
                                          state.hovered && styles.inlineTextBtnHover,
                                          focusedKey === 'recovery:codex-open' && insetFocusRingStyle(palette.focusRing),
                                        ]}
                                      >
                                        <Text style={[styles.inlineTextBtnLabel, { color: palette.link }]}>打开登录页</Text>
                                      </Pressable>
                                    </View>
                                  ) : null}
                                  {codexLoginNote ? (
                                    <Text style={[styles.softNoticeBody, { color: palette.textSecondary }]} testID="quick-create-codex-login-note">
                                      {codexLoginNote}
                                    </Text>
                                  ) : null}
                                </View>
                              ) : null}

                              {step.command ? (
                                <View style={styles.cmdBox}>
                                  <Text
                                    selectable
                                    style={[styles.cmdText, { color: palette.text }]}
                                    testID={`quick-create-recovery-cmd-${step.runtimeId}`}
                                  >
                                    {step.command}
                                  </Text>
                                  <Pressable
                                    testID={`quick-create-recovery-copy-${step.runtimeId}`}
                                    accessibilityRole="button"
                                    accessibilityLabel={`复制 ${step.label} 命令`}
                                    onPress={() => { void copyCommand(step.runtimeId, step.command!); }}
                                    onFocus={e => handleControlFocus(`recovery:copy:${step.runtimeId}`, e)}
                                    onBlur={() => handleControlBlur(`recovery:copy:${step.runtimeId}`)}
                                    {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === `recovery:copy:${step.runtimeId}` ? '1' : '0' } } as any : {})}
                                    style={(state: any) => [
                                      styles.inlineTextBtn,
                                      WEB_NO_OUTLINE,
                                      state.hovered && styles.inlineTextBtnHover,
                                      focusedKey === `recovery:copy:${step.runtimeId}` && insetFocusRingStyle(palette.focusRing),
                                    ]}
                                  >
                                    <Text style={[styles.inlineTextBtnLabel, { color: palette.link }]}>
                                      {copiedKey === step.runtimeId ? '已复制' : '复制命令'}
                                    </Text>
                                  </Pressable>
                                </View>
                              ) : null}
                            </View>
                          ))}
                        </View>
                      ) : null}

                      {recheckFeedback ? (
                        <Text
                          testID="quick-create-recheck-feedback"
                          accessibilityLiveRegion="polite"
                          style={[
                            styles.softNoticeBody,
                            {
                              color: recheckFeedback.tone === 'error'
                                ? palette.errorText
                                : recheckFeedback.tone === 'ok'
                                  ? palette.successText
                                  : palette.textSecondary,
                            },
                          ]}
                        >
                          {recheckFeedback.text}
                        </Text>
                      ) : null}

                      <View style={styles.noticeActions}>
                        <Pressable
                          testID="quick-create-recovery-recheck"
                          accessibilityRole="button"
                          disabled={rechecking || codexInstallBusy}
                          onPress={() => { void recheckReadiness(); }}
                          onFocus={e => handleControlFocus('recovery:recheck', e)}
                          onBlur={() => handleControlBlur('recovery:recheck')}
                          {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'recovery:recheck' ? '1' : '0' } } as any : {})}
                          style={(state: any) => [
                            styles.secondaryActionBtn,
                            WEB_NO_OUTLINE,
                            state.hovered && !(rechecking || codexInstallBusy) && styles.secondaryActionBtnHover,
                            focusedKey === 'recovery:recheck' && insetFocusRingStyle(palette.focusRing),
                          ]}
                        >
                          {rechecking ? <ActivityIndicator size="small" color={palette.checkmark} /> : <Ionicons name="refresh-outline" size={16} color={palette.icon} />}
                          <Text style={[styles.secondaryActionBtnText, { color: palette.text }]}>
                            {rechecking ? '检测中…' : '重新检测'}
                          </Text>
                        </Pressable>

                        {hostView.otherReadyAlternatives.length > 0 ? (
                          <Pressable
                            testID="quick-create-recovery-switch-host"
                            accessibilityRole="button"
                            onPress={() => setHostMenuOpen(true)}
                            onFocus={e => handleControlFocus('recovery:switch-host', e)}
                            onBlur={() => handleControlBlur('recovery:switch-host')}
                            {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'recovery:switch-host' ? '1' : '0' } } as any : {})}
                            style={(state: any) => [
                              styles.secondaryActionBtn,
                              WEB_NO_OUTLINE,
                              state.hovered && styles.secondaryActionBtnHover,
                              focusedKey === 'recovery:switch-host' && insetFocusRingStyle(palette.focusRing),
                            ]}
                          >
                            <Text style={[styles.secondaryActionBtnText, { color: palette.text }]}>切换其他主机</Text>
                          </Pressable>
                        ) : null}

                        <Pressable
                          testID="quick-create-recovery-wizard"
                          accessibilityRole="button"
                          onPress={() => onOpenWizard(selectedDaemon)}
                          onFocus={e => handleControlFocus('recovery:wizard', e)}
                          onBlur={() => handleControlBlur('recovery:wizard')}
                          {...(Platform.OS === 'web' ? { dataSet: { focusRing: focusedKey === 'recovery:wizard' ? '1' : '0' } } as any : {})}
                          style={(state: any) => [
                            styles.inlineTextBtn,
                            WEB_NO_OUTLINE,
                            state.hovered && styles.inlineTextBtnHover,
                            focusedKey === 'recovery:wizard' && insetFocusRingStyle(palette.focusRing),
                          ]}
                        >
                          <Text style={[styles.inlineTextBtnLabel, { color: palette.link }]}>前往高级向导（配置 API Key）</Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : null}

                  {/* 重检就绪后的轻量确认条（保留已填名称与目录，等待显式单次创建） */}
                  {primaryAction.kind === 'create' && recheckFeedback && phase === 'idle' ? (
                    <View style={styles.statusBanner} testID="quick-create-recheck-feedback" accessibilityLiveRegion="polite">
                      <Ionicons
                        name={recheckFeedback.tone === 'ok' ? 'checkmark-circle' : 'information-circle'}
                        size={18}
                        color={recheckFeedback.tone === 'ok' ? palette.successText : palette.icon}
                      />
                      <Text
                        style={[
                          styles.statusBannerText,
                          { color: recheckFeedback.tone === 'ok' ? palette.successText : palette.text },
                        ]}
                      >
                        {recheckFeedback.text}
                      </Text>
                    </View>
                  ) : null}

                  {/* 实时状态反馈 / 错误提示 */}
                  {phase !== 'idle' && statusMsg ? (
                    <View style={styles.statusBanner} testID="quick-create-status">
                      {phase === 'creating' || phase === 'awaiting' ? (
                        <ActivityIndicator size="small" color={palette.checkmark} />
                      ) : (
                        <Ionicons
                          name={phase === 'done' ? 'checkmark-circle' : 'alert-circle'}
                          size={18}
                          color={phase === 'done' ? palette.successText : palette.errorText}
                        />
                      )}
                      <Text
                        style={[
                          styles.statusBannerText,
                          {
                            color: phase === 'error'
                              ? palette.errorText
                              : phase === 'done'
                                ? palette.successText
                                : palette.text,
                          },
                        ]}
                      >
                        {windowsRefusal ? '无法在当前主机上创建，请换一台主机或连接已有 Hub。' : statusMsg}
                      </Text>
                    </View>
                  ) : null}

                  {/* 主按钮：高 46、圆角 12、整栏宽；无可用 AI 时切换为「登录 / 安装 / 查看可用方式」且与回车行为一致 */}
                  {(() => {
                    const primaryBusy = busy || rechecking || codexInstallBusy;
                    const primaryBtnLabel = phase === 'creating'
                      ? '正在创建…'
                      : phase === 'awaiting'
                        ? '正在启动并连接…'
                        : phase === 'done'
                          ? '正在打开聊天…'
                          : rechecking
                            ? '正在检测…'
                            : codexInstallBusy
                              ? phaseDisplayLabel(installEntry)
                              : primaryAction.kind === 'install' && primaryAction.canOneClickCodexInstall && installEntry.phase === 'unconfirmed'
                                ? '刷新安装状态'
                                : primaryAction.label;
                    return (
                      <Pressable
                        testID="quick-create-submit"
                        accessibilityRole="button"
                        accessibilityLabel={primaryBtnLabel}
                        accessibilityState={{ disabled: primaryBusy }}
                        disabled={primaryBusy}
                        onPress={() => { void handleCreate(); }}
                        onFocus={e => handleControlFocus('submit', e)}
                        onBlur={() => handleControlBlur('submit')}
                        {...(Platform.OS === 'web' ? {
                          dataSet: {
                            focusRing: focusedKey === 'submit' ? '1' : '0',
                            ctaKind: primaryAction.kind,
                          },
                        } as any : {})}
                        style={(state: any) => [
                          styles.primaryBtn,
                          WEB_NO_OUTLINE,
                          primaryBusy && styles.btnBusy,
                          state.pressed && !primaryBusy && { opacity: 0.9 },
                          focusedKey === 'submit' && insetFocusRingStyle(palette.focusRing),
                        ]}
                      >
                        {primaryBusy ? <ActivityIndicator size="small" color={palette.onAccent} /> : null}
                        <Text style={[styles.primaryBtnText, { color: palette.onAccent }]}>
                          {primaryBtnLabel}
                        </Text>
                      </Pressable>
                    );
                  })()}
                  </>}
                </View>
              ) : null}
            </>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  root: { flex: 1, backgroundColor: 'transparent' },
  scroll: { flex: 1 },
  scrollContent: {
    alignItems: 'center',
    paddingBottom: 32,
  },
  scrollContentWide: {
    paddingTop: 32,
    paddingHorizontal: 24,
  },
  scrollContentNarrow: {
    paddingTop: 16,
    paddingHorizontal: 16,
  },
  column: {
    width: '100%',
    maxWidth: 560,
    gap: 20,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    gap: 12,
  },
  headerTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 20,
    lineHeight: 28,
    fontWeight: '600',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  headerIconBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.item,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerIconBtnHover: {
    backgroundColor: colors.rowHover,
  },
  loadingBox: {
    paddingVertical: 56,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  mutedText: {
    fontSize: 14,
    lineHeight: 20,
  },
  hostSection: {
    gap: 8,
  },
  hostRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    gap: 12,
  },
  hostRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
    gap: 12,
  },
  hostRowKey: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
    flexShrink: 0,
  },
  hostRowValue: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '500',
    flexShrink: 1,
    minWidth: 0,
  },
  inlineTextBtn: {
    minWidth: 44,
    minHeight: 44,
    paddingHorizontal: 10,
    borderRadius: radius.item,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  inlineTextBtnHover: {
    backgroundColor: colors.rowHover,
  },
  inlineTextBtnLabel: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500',
  },
  softNoticeCard: {
    backgroundColor: colors.subtleFill,
    borderRadius: radius.control,
    padding: 16,
    gap: 12,
  },
  windowsGuidance: {
    gap: 2,
    paddingHorizontal: 12,
    paddingTop: 10,
    borderRadius: radius.control,
    backgroundColor: colors.subtleFill,
  },
  softNoticeTitle: {
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '600',
  },
  softNoticeBody: {
    fontSize: 13,
    lineHeight: 19,
    flexShrink: 1,
  },
  noticeActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
  },
  noticePrimaryBtn: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 16,
    borderRadius: radius.control,
    backgroundColor: colors.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  noticePrimaryBtnText: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
  },
  secondaryActionBtn: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 14,
    borderRadius: radius.control,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryActionBtnHover: {
    backgroundColor: colors.rowHover,
  },
  secondaryActionBtnText: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500',
  },
  confirmBox: {
    gap: 12,
  },
  confirmText: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500',
  },
  inlineProgress: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  daemonErrBox: {
    gap: 8,
    paddingTop: 4,
  },
  daemonErrTitle: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  logBox: {
    padding: 12,
    borderRadius: radius.item,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    gap: 6,
  },
  logStepTitle: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '600',
  },
  logStepOut: {
    fontSize: 12,
    lineHeight: 17,
  },
  formFlow: {
    gap: 20,
  },
  section: {
    gap: 8,
  },
  sectionLabel: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
  groupedCard: {
    backgroundColor: colors.card,
    borderRadius: radius.surface,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  listSeparator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.border,
    marginHorizontal: 16,
  },
  runtimeRow: {
    width: '100%',
    minHeight: 50,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  runtimeRowNarrow: {
    alignItems: 'flex-start',
  },
  runtimeSetupRow: {
    paddingVertical: 8,
  },
  runtimeSetupAction: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    borderRadius: radius.control, paddingHorizontal: 10, minHeight: 32,
    backgroundColor: colors.tonalBg,
  },
  runtimeSetupLabel: {
    fontSize: 13, fontWeight: '600', color: colors.accent,
  },
  runtimeRowSelected: {
    backgroundColor: colors.railActiveBg,
  },
  runtimeRowHover: {
    backgroundColor: colors.rowHover,
  },
  runtimeLogo: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  runtimeRowMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  runtimeRowMainNarrow: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 2,
  },
  runtimeName: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '500',
    flexShrink: 1,
    minWidth: 0,
  },
  runtimeReason: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '400',
    flexShrink: 0,
  },
  checkWrap: {
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  hostOptionRow: {
    width: '100%',
    minHeight: 48,
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  hostOptionTextWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  input: {
    width: '100%',
    height: 44,
    paddingHorizontal: 14,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    fontSize: 15,
    lineHeight: 20,
  },
  errHint: {
    fontSize: 13,
    lineHeight: 18,
  },
  moreToggle: {
    minHeight: 44,
    paddingHorizontal: 2,
    borderRadius: radius.item,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  moreToggleHover: {
    backgroundColor: colors.rowHover,
  },
  moreToggleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  moreToggleLabel: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500',
  },
  moreSummary: {
    fontSize: 13,
    lineHeight: 18,
    flexShrink: 1,
    minWidth: 0,
  },
  moreBody: {
    gap: 16,
    paddingTop: 4,
  },
  moreField: {
    gap: 8,
  },
  moreFieldLabel: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
  subToggle: {
    minHeight: 44,
    paddingHorizontal: 4,
    borderRadius: radius.item,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
  },
  dirRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  dirValueBox: {
    flex: 1,
    minWidth: 160,
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: radius.control,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.card,
    justifyContent: 'center',
  },
  dirValueText: {
    fontSize: 14,
    lineHeight: 20,
  },
  recentWrap: {
    gap: 8,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  optionChip: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 14,
    borderRadius: radius.item,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
    maxWidth: '100%',
  },
  optionChipActive: {
    backgroundColor: colors.railActiveBg,
  },
  optionChipText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
  optionChipTextActive: {
    fontWeight: '600',
  },
  permSegmentRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  permSegmentBtn: {
    flexGrow: 1,
    flexBasis: 170,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: radius.item,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.card,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  permScopeDesc: {
    fontSize: 12,
    lineHeight: 18,
  },
  wizardLinkRow: {
    alignItems: 'flex-start',
  },
  recoveryStepList: {
    gap: 10,
  },
  recoveryStepRow: {
    gap: 6,
    padding: 12,
    borderRadius: radius.item,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  recoveryStepHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  recoveryStepName: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
  },
  recoveryStepReason: {
    fontSize: 13,
    lineHeight: 18,
    flexShrink: 1,
  },
  recoverySubBlock: {
    gap: 8,
  },
  cmdBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.item,
    backgroundColor: colors.subtleFill,
  },
  cmdText: {
    fontSize: 13,
    lineHeight: 18,
    fontFamily: Platform.OS === 'web' ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : undefined,
    flexShrink: 1,
  },
  deviceCodeText: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '600',
    letterSpacing: 1.5,
  },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: radius.control,
    backgroundColor: colors.subtleFill,
  },
  statusBannerText: {
    fontSize: 13,
    lineHeight: 19,
    flex: 1,
  },
  primaryBtn: {
    width: '100%',
    height: 46,
    borderRadius: radius.control,
    backgroundColor: colors.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryBtnText: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
  },
  btnBusy: {
    opacity: 0.72,
  },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
