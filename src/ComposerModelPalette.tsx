// #4130 follow-up —— 聊天页「选模型」浮层命令面板（OpenCode 风格）。
//
// 只做三件事：
//  1) 搜索 + provider 分组列表（数据只来自这台节点的 read_opencode_catalog 快照）；
//  2) 点一行 → 走现有 canonical 配置写入（baseRevision + update_node_config）；
//  3) 本次 update_id 的终局 ACK **且** 真实 config 读回匹配，才把新值交给 footer。
//
// 读不到目录就显示真实原因；没有当前模型就不打勾；不编 provider、不编档位。
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { Text, TextInput } from './ui-text';

import { Ionicons } from './icons';
import { t } from './i18n';
import { useTranslation } from './i18n-react';
import { colors, radius, spacing } from './theme';
import { elevated } from './elevation';
import { ds } from './ui-scale';
import { useModalSafePadding } from './safe-area-runtime';
import ModalKeyboardAvoider from './ModalKeyboardAvoider';
import {
  fetchHubNodes,
  fetchNodeConfig,
  friendlyNetworkErrorText,
  isAbortOrCancelError,
  pollOpenCodeCatalog,
  queueOpenCodeCatalog,
  updateNodeConfig,
  type HubConfig,
  type HubNode,
  type NodeConfigRead,
  type OpenCodeCatalogPoll,
} from './api';
import { catalogErrorText, isOpenCodeV2Node, mergeReportedVariants, peerCatalogWithVariants, reportedCatalogWithVariants } from './opencode-v2-model-list';
import {
  acpModelChoices,
  acpModelErrorText,
  filterAndGroupAgyModels,
  isAcpModelRuntime,
  isAgyRuntime,
  normalizeAcpModelId,
} from './acp-model-edit';
import {
  CODEX_REASONING_EFFORT_LABELS,
  codexEffortsForModel,
  codexModelChoices,
  isCodexModelPaletteRuntime,
  normalizeCodexReasoningEffort,
  type CodexReasoningEffort,
} from './codex-reasoning-effort';
import { isGrokAcpRuntime } from './grok-login-api';
import { extractGrokCatalogProjection } from './grok-quota-model';
import { pickAccessibleColor } from './codex-quota-model';
import {
  buildGrokEffortSwitchPatch,
  buildGrokModelSwitchPatch,
  clearGrokPendingWriteGuarded,
  evaluateGrokConfigReadback,
  grokConfigScopeKey,
  grokEffortLabel,
  isGrokExplicitConfigReject,
  nextGrokWriteGen,
  resolveGrokEffortChipColors,
  resolveGrokPaletteState,
  setGrokPendingWriteGuarded,
  type GrokPendingConfigWrite,
} from './grok-model-palette';
import { nodeProviderDaemon } from './node-provider-target';
import { modelControlAvailability } from './node-model-change';
import { buildConfigPatch, variantAfterModelSwitch, type VariantChoices } from './node-variant-patch';
import { evaluateModelWriteReadback, isConfigAuthLossError, isUncertainNodeConfigWriteResult, pickAccessibleAccent } from './composer-variant-state';
import { composerAgentCurrent, composerAgentSectionVisible, composerAgentSwitchable, composerAgents, confirmComposerAgentSwitch } from './composer-agent';
import './i18n-composer-agent';
import {
  catalogSnapshotsEqual,
  clearScopedCatalogCache,
  confirmComposerModelSwitch,
  composerModelSwitchUnsupported,
  getScopedCatalogCache,
  getScopedRuntimeModelsCache,
  paletteCatalogModels,
  paletteCurrentKey,
  paletteView,
  resolvePaletteCatalogBaseline,
  resolvePaletteCatalogFailureFallback,
  setScopedCatalogCache,
  setScopedRuntimeModelsCache,
  type CatalogCacheScope,
  type PaletteCatalogSnapshot,
  type PaletteRow,
} from './composer-model-palette';
import { OpenCodeV2ProviderModal } from './OpenCodeV2ProviderPanel';

interface Props {
  cfg: HubConfig;
  /** 桌面端允许打开即聚焦搜索；手机端取消强制 autoFocus，手点搜索才聚焦（#6159 DoD #3）。 */
  desktop?: boolean;
  /** 手机底部安全区高度（由 ChatScreen 传入，统一原生 Modal 底部 Sheet 安全区收尾）。 */
  safeBottom?: number;
  /** 同域预取命中的配置快照：打开 0ms 首帧即有值，不闪 loading、不重拉全节点。 */
  initialConfig?: NodeConfigRead | null;
  /** 解析到的受权目标节点；null = 还在解析或没有唯一目标。 */
  node: HubNode | null;
  /** #6176 PR 2B — node=null 时目标会话/节点仍在加载，绝不误显「模型未知或已过期（旧版插件）」。 */
  targetLoading?: boolean;
  /** node=null 时的真实原因（无绑定 / 歧义 / 读取失败）。 */
  targetError?: string | null;
  onRetryTarget?: () => void;
  /** 可信当前模型（上报或同 scope config 读回），可能为 null（未知）。 */
  currentModel: string | null;
  /** 可信当前档位：undefined=未知，null=明确默认，string=选中档。 */
  currentVariant: string | null | undefined;
  /** 同节点其他配置写入（如思考档位或 AGY 模型 pending/unconfirmed）在途或未决时置 true，确保同节点模型与档位写入互斥。 */
  externalWriteBusy?: boolean;
  /** 同节点当前是否处于「尚未确认」锁定态（允许查看状态与只读刷新，禁止发起新写入）。 */
  unconfirmedLocked?: boolean;
  /** #6174 R1 (#88273 / #88328)：聊天层持有的 Grok 模型/思考深度共享未确认锁，按 (scopeKey, writeGen) 条件更新。 */
  grokPendingWrite?: GrokPendingConfigWrite | null;
  onGrokPendingWriteSet?: (next: GrokPendingConfigWrite) => void;
  onGrokPendingWriteClear?: (scopeKey: string, writeGen: number) => void;
  onRefreshUnconfirmed?: () => void;
  onUncertainModelWrite?: (info: {
    nodeId: string;
    requestedModel: string;
    previousModel: string;
    baseRevision?: number;
    updateId?: string;
    applyMode?: string;
    requireEffectiveModel?: boolean;
    reason: string;
  }) => void;
  onWriteBusyChange?: (busy: boolean) => void;
  /** #6159 / #88022：AGY 模型行点选交由聊天层乐观立即收起（≤250ms）并后台确认/失败回退。 */
  onOptimisticAgyModelSelect?: (modelId: string, activeConfig: NodeConfigRead | null) => void;
  /** #6164：全 Runtime（OpenCode V2 / AGY / 非 AGY ACP）模型切换统一乐观秒关 + 后台确认/失败回退。 */
  onOptimisticModelSelect?: (input: {
    modelId: string;
    previousModel: string;
    activeConfig: NodeConfigRead | null;
    choices?: VariantChoices;
    currentVariant?: string | null | undefined;
    requireEffectiveModel?: boolean;
    hotCapable?: boolean;
    isOpenCodeV2?: boolean;
  }) => void;
  /** #6164：切 Agent 统一乐观秒关 + 后台静默确认/失败回退（消灭弹窗内 12×500ms 阻塞）。 */
  onOptimisticAgentSelect?: (agent: string, activeConfig: NodeConfigRead) => void;
  onModelSwitched?: (info: { nextModel: string; choices: VariantChoices; needsReselect: boolean }) => void;
  onReadback: (value: NodeConfigRead | null) => void;
  onClose: () => void;
  onOpenModelSettings?: () => void;
  onProviderChanged?: () => void;
}

const CATALOG_POLL_MS = 1000;
const CATALOG_MAX_POLLS = 15;
// #4976 —— 单次排队 / 单次轮询各自的上限。轮询本身最多 15 秒，这两个兜住「请求发出去
// 但对端不返回 / 网络挂住」的情况：到点按 unavailable 落终态，而不是永远 loading。
const CATALOG_QUEUE_TIMEOUT_MS = 8000;
const CATALOG_POLL_TIMEOUT_MS = 6000;

/** 超时或异常都返回 null（调用方统一落 unavailable），成功才给回真实结果。 */
async function raceCatalogTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), ms); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
/** 写后读回：心跳间隔内等 model_effective（约 6s）。 */
const READBACK_POLLS = 4;
const READBACK_POLL_MS = 1500;

const INTERNAL_AGENTS = new Set(['compaction', 'title', 'summary']);

/** #6159 / #88022 / #88023：模块级稳定壳组件（避免内联定义导致打字重渲染卸载 Modal 与输入框）：
 *  - 移动端：统一原生 Modal 底部 Sheet（半透明遮罩点外即关无穿透、顶角 20、安全区上方收尾、最大可用高 75%）；
 *  - 桌面端：输入区上方锚定浮层卡片。 */
function PaletteSurface({
  desktop,
  safeBottom,
  windowHeight,
  styles,
  onClose,
  testID = 'composer-model-sheet',
  children,
}: {
  desktop: boolean;
  safeBottom: number;
  windowHeight: number;
  styles: ReturnType<typeof makeStyles>;
  onClose: () => void;
  testID?: string;
  children: ReactNode;
}) {
  const safe = useModalSafePadding('fullScreen');
  if (desktop) {
    return (
      <View style={styles.card} testID={testID}>
        {children}
      </View>
    );
  }
  const mobileSheetMaxHeight = Math.max(
    260,
    Math.round(((windowHeight || 844) - safe.paddingTop - safe.paddingBottom) * 0.75),
  );
  return (
    <Modal
      visible
      transparent
      statusBarTranslucent
      animationType="none"
      onRequestClose={onClose}
    >
      <ModalKeyboardAvoider scrim="rgba(0, 0, 0, 0.36)" style={styles.mobileModalRoot}>
        <Pressable
          testID="model-palette-backdrop"
          accessibilityRole="button"
          accessibilityLabel={t('chat.modelPicker.close')}
          style={styles.mobileBackdrop}
          onPress={onClose}
        />
        <View
          testID={testID}
          style={[
            styles.mobileSheet,
            {
              maxHeight: mobileSheetMaxHeight,
              paddingBottom: 16 + Math.max(0, safeBottom, safe.paddingBottom),
            },
          ]}
          {...(Platform.OS === 'web' ? {
            role: 'dialog',
            'aria-modal': true,
            'aria-label': t('chat.modelPicker.title'),
          } as object : {})}
        >
          {children}
        </View>
      </ModalKeyboardAvoider>
    </Modal>
  );
}

export default function ComposerModelPalette({
  cfg,
  desktop = false,
  safeBottom = 0,
  initialConfig = null,
  node,
  targetLoading = false,
  targetError,
  onRetryTarget,
  currentModel,
  currentVariant,
  externalWriteBusy = false,
  unconfirmedLocked = false,
  grokPendingWrite: externalGrokPendingWrite,
  onGrokPendingWriteSet,
  onGrokPendingWriteClear,
  onRefreshUnconfirmed,
  onUncertainModelWrite,
  onWriteBusyChange,
  onOptimisticAgyModelSelect,
  onOptimisticModelSelect,
  onOptimisticAgentSelect,
  onModelSwitched,
  onReadback,
  onClose,
  onOpenModelSettings,
  onProviderChanged,
}: Props) {
  const styles = makeStyles();
  const { language } = useTranslation();
  const paletteLang: 'zh' | 'en' = language === 'en' ? 'en' : 'zh';
  const { height: windowHeight } = useWindowDimensions();
  const [query, setQuery] = useState('');
  const [providerModalOpen, setProviderModalOpen] = useState(false);
  // #6159: Provider 设置、来源说明与 Agent 收纳进次级「更多设置」，默认收起不堆在模型列表底。
  const [moreOpen, setMoreOpen] = useState(false);
  const runtimeModelsScope = useMemo<CatalogCacheScope | null>(() => (
    node
      ? {
          profileId: cfg.profileId ?? null,
          serverUrl: cfg.serverUrl,
          networkId: cfg.networkId ?? null,
          nodeId: node.node_id,
          runtime: node.runtime ?? null,
          version: node.version ?? node.agent_node_version ?? null,
        }
      : null
  ), [node?.node_id, node?.runtime, node?.version, node?.agent_node_version, cfg.profileId, cfg.serverUrl, cfg.networkId]);

  const catalogCacheScope = useMemo<CatalogCacheScope | null>(() => (
    node && isOpenCodeV2Node(node) ? runtimeModelsScope : null
  ), [node?.node_id, node?.runtime, node?.opencode_generation, node?.config_snapshot?.flags?.opencodeGeneration, runtimeModelsScope]);

  // #6225：非空节点自报清单优先作为最新首帧基线（避免 24h 旧缓存反杀新渠道），自报为空时才用同域缓存 0ms 兜底。
  const initialCatalogSeed = useMemo(() => {
    const cachedCatalog = catalogCacheScope ? getScopedCatalogCache(catalogCacheScope) : null;
    const reported = node && isOpenCodeV2Node(node)
      ? reportedCatalogWithVariants(node.opencode_catalog, node.opencode_catalog_variants)
      : [];
    const reportedSnapshot = reported.length ? ({ models: reported } as PaletteCatalogSnapshot) : null;
    return resolvePaletteCatalogBaseline({ cachedCatalog, reportedSnapshot });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Frame-0 initial seed only; subsequent updates flow through the catalog effect.
  }, []);
  // 清单不是这台节点自己的（来自同类节点）时的说明；null = 来源就是这台节点。
  const [catalogNote, setCatalogNote] = useState<string | null>(() => initialCatalogSeed.note);
  const [catalog, setCatalog] = useState<{ snapshot: PaletteCatalogSnapshot | null; loading: boolean; error: string | null }>(() => ({
    snapshot: initialCatalogSeed.snapshot,
    loading: initialCatalogSeed.loading,
    error: null,
  }));
  // #4976 —— 终态是错误时必须能重来一次（超时/节点暂时没回），不要求用户关掉面板重开。
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  // 2026-11-21 admin：ACP runtime 没有目录可读，改为「输入模型 id + 写节点配置」。
  // #6164：同域预取已命中时首帧同步填入当前模型，避免 mount 后异步 prefill 覆盖用户刚键入的新模型 ID。
  const [acpDraft, setAcpDraft] = useState(() => (
    !isAgyRuntime(node?.runtime) && initialConfig && (!node || initialConfig.node_id === node.node_id)
      ? (initialConfig.model ?? '').trim()
      : ''
  ));
  const [acpSaving, setAcpSaving] = useState(false);
  const [acpNotice, setAcpNotice] = useState<string | null>(null);
  const [acpError, setAcpError] = useState<string | null>(null);
  const [acpPrefilled, setAcpPrefilled] = useState(() => (
    !isAgyRuntime(node?.runtime) && initialConfig && (!node || initialConfig.node_id === node.node_id)
      ? !!(initialConfig.model ?? '').trim()
      : false
  ));
  const [agyCustomOpen, setAgyCustomOpen] = useState(false);
  const [localGrokPendingWrite, setLocalGrokPendingWrite] = useState<GrokPendingConfigWrite | null>(null);
  const [grokRefreshing, setGrokRefreshing] = useState(false);
  const [grokFocusedKey, setGrokFocusedKey] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const grokRefreshGenRef = useRef(0);
  useEffect(() => () => {
    mountedRef.current = false;
    grokRefreshGenRef.current += 1;
  }, []);
  const grokPendingSetRef = useRef(onGrokPendingWriteSet);
  grokPendingSetRef.current = onGrokPendingWriteSet;
  const grokPendingClearRef = useRef(onGrokPendingWriteClear);
  grokPendingClearRef.current = onGrokPendingWriteClear;
  const activeGrokScope = grokConfigScopeKey(cfg, node?.node_id ?? null);
  const grokScopeRef = useRef(activeGrokScope);
  grokScopeRef.current = activeGrokScope;
  const rawGrokPending = externalGrokPendingWrite !== undefined ? externalGrokPendingWrite : localGrokPendingWrite;
  const grokPendingWrite = rawGrokPending && rawGrokPending.scopeKey === activeGrokScope ? rawGrokPending : null;
  const grokPendingWriteRef = useRef(grokPendingWrite);
  grokPendingWriteRef.current = grokPendingWrite;
  const setGrokPendingWrite = (next: GrokPendingConfigWrite) => {
    if (grokPendingSetRef.current) {
      grokPendingSetRef.current(next);
    } else if (mountedRef.current) {
      setLocalGrokPendingWrite(prev => setGrokPendingWriteGuarded(prev, next, grokScopeRef.current));
    }
  };
  const clearGrokPendingWrite = (scopeKey: string, writeGen: number) => {
    if (grokPendingClearRef.current) {
      grokPendingClearRef.current(scopeKey, writeGen);
    } else if (mountedRef.current) {
      setLocalGrokPendingWrite(prev => clearGrokPendingWriteGuarded(prev, scopeKey, writeGen));
    }
  };
  useEffect(() => {
    grokRefreshGenRef.current += 1;
    setLocalGrokPendingWrite(null);
    setGrokRefreshing(false);
    setGrokFocusedKey(null);
  }, [node?.node_id, cfg.profileId, cfg.serverUrl, cfg.networkId]);
  // #4976 跟进：loading 超过 4 秒就换成「还剩多少秒会出结果」，别让人对着同一句话干等。
  const [loadingElapsedSec, setLoadingElapsedSec] = useState(0);
  useEffect(() => {
    if (!catalog.loading) { setLoadingElapsedSec(0); return; }
    const started = Date.now();
    const timer = setInterval(() => setLoadingElapsedSec(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [catalog.loading, catalogAttempt]);
  // undefined = 正在读；null = Hub 没这个接口/读失败；对象 = 真实读回。
  // 命中同域预取时首帧直接使用 initialConfig，避免打开时闪 loading。
  const [config, setConfig] = useState<NodeConfigRead | null | undefined>(() => (
    initialConfig && (!node || initialConfig.node_id === node.node_id) ? initialConfig : undefined
  ));
  const initialConfigRef = useRef(initialConfig);
  initialConfigRef.current = initialConfig;
  // 聊天层只读刷新收敛出更新快照时，同步更新面板内的 config，避免留在面板内继续写入时撞旧 revision。
  useEffect(() => {
    if (!initialConfig || (node && initialConfig.node_id !== node.node_id)) return;
    setConfig(prev => {
      if (!prev || initialConfig.config_revision >= prev.config_revision) return initialConfig;
      return prev;
    });
  }, [initialConfig, node?.node_id]);
  const prevUnconfirmedLockedRef = useRef(unconfirmedLocked);
  useEffect(() => {
    if (prevUnconfirmedLockedRef.current && !unconfirmedLocked) {
      setErrorText(null);
      setErrorDetail(null);
      setNotice(null);
      setAcpError(null);
      setAcpNotice(null);
    }
    prevUnconfirmedLockedRef.current = unconfirmedLocked;
  }, [unconfirmedLocked]);
  // ACP 面板：非 agy（无目录手输）配置读到后把当前模型填进输入框（只填一次，绝不覆盖用户正在改的内容）。
  useEffect(() => {
    if (acpPrefilled || config === undefined) return;
    if (!isAgyRuntime(node?.runtime)) {
      const current = (config?.model ?? '').trim();
      if (current) setAcpDraft(current);
    }
    setAcpPrefilled(true);
  }, [config, acpPrefilled, node?.runtime]);
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [modelSwitchUnsupported, setModelSwitchUnsupported] = useState(false);
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const lock = useRef(false);
  const scope = useMemo(() => ({}), [node?.node_id, cfg.serverUrl, cfg.networkId, cfg.profileId, cfg.token]);
  const scopeRef = useRef<object | null>(scope);
  const [agentConfigScope, setAgentConfigScope] = useState<object | null>(null);
  scopeRef.current = scope;
  useEffect(() => () => { if (scopeRef.current === scope) scopeRef.current = null; }, [scope]);
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;
  const readbackRef = useRef(onReadback);
  readbackRef.current = onReadback;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const writeBusyRef = useRef(onWriteBusyChange);
  writeBusyRef.current = onWriteBusyChange;
  const modelSwitchedRef = useRef(onModelSwitched);
  modelSwitchedRef.current = onModelSwitched;
  const effectiveBusy = busy || externalWriteBusy || unconfirmedLocked;
  const checkColor = pickAccessibleAccent(colors.accent, colors.railActiveBg, colors.text, 3.0);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    if (!desktop) {
      const active = document.activeElement as HTMLElement | null;
      const tag = active?.tagName?.toUpperCase() ?? '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || active?.isContentEditable) {
        try { active?.blur(); } catch {}
      }
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); closeRef.current(); }
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [desktop]);

  // 打开面板就读一次受权配置：footer 的基准值与写入用的 baseRevision 都来自它。
  // 这不是「乐观值」：它只是节点当前真实配置，切没切成仍由写后的 ACK+读回决定。
  // 若同域预取已命中，先保留首帧配置再静默刷新，不把面板闪回 loading。
  useEffect(() => {
    if (!node) { setConfig(undefined); return; }
    let live = true;
    const cached = initialConfigRef.current;
    if (cached && cached.node_id === node.node_id) {
      setConfig(cached);
      setAgentConfigScope(scope);
    } else {
      setConfig(undefined);
    }
    fetchNodeConfig(cfgRef.current, node.node_id)
      .then(value => {
        if (!live) return;
        setConfig(value);
        setAgentConfigScope(scope);
        readbackRef.current(value);
      })
      .catch(() => {
        if (!live) return;
        setConfig(prev => prev ?? null);
        if (!cached || cached.node_id !== node.node_id) readbackRef.current(null);
      });
    return () => { live = false; };
  }, [node?.node_id, cfg.serverUrl, cfg.networkId, cfg.profileId, cfg.token, scope]);

  // 目录：只读这台节点的 OpenCode V2 服务器。没有 daemon 绑定 / 不是 V2 / 超时
  // 都显示真实原因，不换别的节点目录、不退回内置清单。
  // #6164：同作用域命中会话级缓存时首帧直接呈现缓存并静默后台刷新，数据有变才平滑更新。
  useEffect(() => {
    if (!node) { setCatalog({ snapshot: null, loading: true, error: null }); return; }
    let live = true;
    if (!isOpenCodeV2Node(node)) {
      setCatalog({ snapshot: null, loading: false, error: catalogErrorText('not_opencode_v2') });
      return () => { live = false; };
    }
    const cachedCatalog = catalogCacheScope ? getScopedCatalogCache(catalogCacheScope) : null;
    // 节点自己上报到 Hub 的模型清单（GET /api/nodes 的 `opencode_catalog`）—— 真实来源，不是内置清单。
    // 档位也来自节点自报（opencode_catalog_variants，admin 2026-11-11「有没有让他正常上报」）。
    const reported = reportedCatalogWithVariants(node.opencode_catalog, node.opencode_catalog_variants);
    const reportedSnapshot = reported.length ? { models: reported } as PaletteCatalogSnapshot : null;
    // #6225：reportedSnapshot 非空时作为最新基线（若与 24h 旧缓存不同则立即更新画面并回写缓存、清除旧 peer note）；
    // cachedCatalog 仅在 reportedSnapshot 为空时用于 0ms 首帧兜底。
    const baseline = resolvePaletteCatalogBaseline({ cachedCatalog, reportedSnapshot });
    setCatalogNote(baseline.note);
    if (reportedSnapshot) setCatalog({ snapshot: reportedSnapshot, loading: false, error: null });
    else if (baseline.snapshot) {
      const baseSnapshot = baseline.snapshot;
      setCatalog(prev => (!prev.loading && !prev.error && catalogSnapshotsEqual(prev.snapshot, baseSnapshot)
        ? prev
        : { snapshot: baseSnapshot, loading: false, error: null }));
    } else {
      setCatalog({ snapshot: null, loading: true, error: null });
    }
    if (baseline.shouldPersist && baseline.snapshot && catalogCacheScope) {
      setScopedCatalogCache(catalogCacheScope, baseline.snapshot, { note: baseline.note });
    }
    // daemon 代读失败或无 daemon 绑定时：非失权错误优先回退到非空 reportedSnapshot（并回写缓存），
    // 仅当 reportedSnapshot 为空时才保留 cachedCatalog；都没有才退到同类节点或翻译过的原因。
    const failWith = (error: string | undefined) => {
      const authLoss = isConfigAuthLossError(error);
      if (catalogCacheScope && authLoss) {
        clearScopedCatalogCache(catalogCacheScope);
      }
      const fallback = resolvePaletteCatalogFailureFallback({ cachedCatalog, reportedSnapshot, authLoss });
      if (fallback) {
        setCatalogNote(fallback.note);
        if (fallback.shouldPersist && catalogCacheScope) {
          setScopedCatalogCache(catalogCacheScope, fallback.snapshot, { note: fallback.note });
        }
        if (reportedSnapshot) { setCatalog({ snapshot: reportedSnapshot, loading: false, error: null }); return; }
        setCatalog(prev => (!prev.loading && !prev.error && catalogSnapshotsEqual(prev.snapshot, fallback.snapshot)
          ? prev
          : { snapshot: fallback.snapshot, loading: false, error: null }));
        return;
      }
      // admin 2026-11-11（天马总运维截图）：手动启动、旧版本的节点既没人代读也没自报，面板只剩一段红字，
      // 连换模型都做不到。先用同 runtime 其他节点自报的清单兜底，并写明来源；都没有才显示原因。
      void fetchHubNodes(cfgRef.current).then(result => {
        if (!live) return;
        const peers = peerCatalogWithVariants(result.nodes, { runtime: node.runtime, excludeNodeId: node.node_id });
        if (peers.models.length) {
          setCatalog({ snapshot: { models: peers.models } as PaletteCatalogSnapshot, loading: false, error: null });
          setCatalogNote(t('chat.modelPicker.peerCatalogSource', { count: peers.nodes }));
        } else {
          setCatalog({ snapshot: null, loading: false, error: catalogErrorText(error) });
        }
      }).catch(() => { if (live) setCatalog({ snapshot: null, loading: false, error: catalogErrorText(error) }); });
    };
    const daemonNodeId = nodeProviderDaemon(node);
    if (!daemonNodeId) {
      // A node started by hand (`anet node start`, opencode-cli co-presence) has no daemon
      // binding, so the daemon relay cannot read its catalogue. The Hub still carries what the
      // node itself reported. Show it, never a builtin list.
      failWith('catalog_unmanaged_unreported');
      return () => { live = false; };
    }
    void (async () => {
      // #4976 —— 面板不允许「永久转圈」：排队和每一次轮询都套一层超时，异常也归到
      // 可读终态（节点清单没有 → unavailable 原因 + 重试入口），别让 UI 停在 loading。
      let queued: OpenCodeCatalogPoll | null = null;
      try {
        queued = await raceCatalogTimeout(queueOpenCodeCatalog(cfgRef.current, { nodeId: node.node_id, daemonNodeId }), CATALOG_QUEUE_TIMEOUT_MS);
      } catch { queued = null; }
      if (!live) return;
      if (!queued) { failWith('unavailable'); return; }
      if (!queued.ok) { failWith(queued.error); return; }
      for (let i = 0; i < CATALOG_MAX_POLLS; i++) {
        await new Promise(resolve => setTimeout(resolve, CATALOG_POLL_MS));
        if (!live) return;
        let polled: OpenCodeCatalogPoll | null = null;
        try {
          polled = await raceCatalogTimeout(pollOpenCodeCatalog(cfgRef.current, queued.request_id), CATALOG_POLL_TIMEOUT_MS);
        } catch { polled = null; }
        if (!live) return;
        if (!polled) { failWith('unavailable'); return; }
        if (!polled.ok) { failWith(polled.error); return; }
        if (polled.status === 'ready') {
          // #4610：快照优先（更新鲜），但快照没给档位的模型用 Hub 自报的档位补上 ——
          // 否则老 daemon 的快照只有模型 id，档位 pill 永远「未知」。
          const merged = mergeReportedVariants(polled.snapshot as unknown as PaletteCatalogSnapshot, reported);
          const nextSnapshot = (merged ?? polled.snapshot) as unknown as PaletteCatalogSnapshot;
          if (catalogCacheScope) setScopedCatalogCache(catalogCacheScope, nextSnapshot, { note: null });
          setCatalogNote(null);
          setCatalog(prev => (!prev.loading && !prev.error && catalogSnapshotsEqual(prev.snapshot, nextSnapshot)
            ? prev
            : { snapshot: nextSnapshot, loading: false, error: null }));
          return;
        }
      }
      if (live) failWith('unavailable');
    })();
    return () => { live = false; };
  }, [catalogAttempt, catalogCacheScope, node?.node_id, node?.runtime, node?.lifecycle_daemon_node_id, node?.adoption?.status, node?.adoption?.daemon_node_id, (node?.opencode_catalog ?? []).join('|'), (node?.opencode_catalog_variants ?? []).join('|'), cfg.serverUrl, cfg.networkId, cfg.profileId, cfg.token]);

  const view = paletteView({
    snapshot: catalog.snapshot,
    query,
    currentModel,
    loading: catalog.loading && !targetError,
    error: targetError ?? catalog.error,
  });
  // 上限口径：排队 8s + 单次轮询 6s（见 CATALOG_QUEUE_TIMEOUT_MS / CATALOG_POLL_TIMEOUT_MS）+ 1s 余量。
  const loadingSlow = catalog.loading && loadingElapsedSec >= 4;
  const loadingRemainingSec = Math.max(0, 15 - loadingElapsedSec);
  const catalogModels = useMemo(() => paletteCatalogModels(catalog.snapshot), [catalog.snapshot]);
  const currentKey = paletteCurrentKey(currentModel, catalogModels);
  const v2 = !!node && isOpenCodeV2Node(node);
  // #1428 审阅意见（通信客户端欧 2026-11-13）：只在**明确不是 V2** 时才锁成只读卡。
  // 「未知」不是「不支持」—— 老 Hub / 字段没读到时 runtime 可能为空，那时 `!v2` 成立，
  // 但那是「没读到」，不该按「明确不是 OpenCode V2」处理（会把这个节点整个面板锁死）。
  // 明确证据只有两种：代际字段说 v1；或者 runtime 有值且确实不在 OpenCode 名单里。
  const generation = node?.opencode_generation ?? node?.config_snapshot?.flags?.opencodeGeneration;
  // 2026-11-21：ACP runtime（grok/agy）没有目录，但**可以在 App 里设模型**（输入 + 写节点配置），
  // 所以不能按「非 V2」锁成只读卡 —— 那是 admin 截图里「选不了模型」的直接原因。
  const acpRuntime = !!node && isAcpModelRuntime(node.runtime);
  const codexRuntime = !!node && isCodexModelPaletteRuntime(node.runtime);
  const grokAcpRuntime = !!node && isGrokAcpRuntime(node.runtime);
  const grokCatalog = useMemo(
    () => (grokAcpRuntime ? extractGrokCatalogProjection(node, null, config ?? null) : null),
    [grokAcpRuntime, node, config],
  );
  // #6176 PR 2B / #6174 PR 3B — Codex / Grok ACP / AGY 节点自报模型清单持久化到本地有界缓存，冷启动/切会话打开面板 0ms 秒出。
  useEffect(() => {
    if (!runtimeModelsScope || !node) return;
    if (codexRuntime) {
      const liveModels = config?.codex_models ?? node.codex_models;
      const liveEfforts = config?.codex_model_efforts ?? node.codex_model_efforts;
      if (Array.isArray(liveModels) && liveModels.length > 0) {
        setScopedRuntimeModelsCache(runtimeModelsScope, liveModels, { efforts: liveEfforts ?? null });
      }
    } else if (grokAcpRuntime && grokCatalog && grokCatalog.models.length > 0) {
      setScopedRuntimeModelsCache(runtimeModelsScope, grokCatalog.models, {
        efforts: grokCatalog.efforts.length > 0 ? grokCatalog.efforts : null,
      });
    } else if (isAgyRuntime(node.runtime)) {
      if (Array.isArray(node.agy_models) && node.agy_models.length > 0) {
        setScopedRuntimeModelsCache(runtimeModelsScope, node.agy_models);
      }
    }
  }, [
    runtimeModelsScope,
    node?.node_id,
    node?.runtime,
    codexRuntime,
    grokAcpRuntime,
    (config?.codex_models ?? node?.codex_models ?? []).join('|'),
    (grokCatalog?.models ?? []).join('|'),
    (grokCatalog?.efforts ?? []).join('|'),
    (node?.agy_models ?? []).join('|'),
  ]);
  const knownNonV2 = !!node && !codexRuntime && !acpRuntime && (generation === 'v1' || (!!node.runtime && !v2));
  const availability = modelControlAvailability(config ?? null, { hotModel: v2 });
  const agentConfig = agentConfigScope === scope ? config : null;
  // admin 2026-11-11（手机截图）：compaction / title / summary 是 OpenCode 内部用的 agent，
  // 用户不会去切；只在它恰好是当前值时才显示。
  const agents = composerAgents(agentConfig).filter(id => !INTERNAL_AGENTS.has(id) || id === agentConfig?.agent);
  const agentWritable = composerAgentSwitchable(agentConfig);
  const currentAgent = composerAgentCurrent(agentConfig);
  const showAgentSection = composerAgentSectionVisible(agentConfig);
  // #6159: 思考档位已独立拆出，来源/Provider/Agent 收纳在折叠「更多设置」，列表区干净且完整落在视口内。
  const belowList = moreOpen ? 120 + (agents.length ? 36 * Math.ceil(agents.length / 4) : 0) : 52;
  const listMax = Math.max(150, Math.min(420, Math.round((windowHeight || 800) * 0.56) - 110 - belowList));
  const [activeAgent, setActiveAgent] = useState<string | null>(null);

  const applyAgent = async (agent: string) => {
    if (!node || !config || !agentWritable || lock.current || effectiveBusy || !agents.includes(agent) || config.agent === agent) return;
    if (onOptimisticAgentSelect) {
      onOptimisticAgentSelect(agent, config);
      return;
    }
    setModelSwitchUnsupported(false);
    const requestScope = scope;
    const requestCfg = cfg;
    const live = () => scopeRef.current === requestScope;
    lock.current = true;
    setBusy(true);
    writeBusyRef.current?.(true);
    setErrorText(null);
    setErrorDetail(null);
    setNotice(null);
    try {
      const res = await updateNodeConfig(requestCfg, { nodeId: node.node_id, baseRevision: config.config_revision, patch: { agent } });
      if (!live()) return;
      if (!res.ok) {
        if (isUncertainNodeConfigWriteResult(res)) {
          setNotice(t('chat.variantStatus.unconfirmed'));
          return;
        }
        setErrorText(res.error);
        return;
      }
      // Acceptance is not application. Read only, never replay a timed-out write.
      for (let i = 0; i < 12; i++) {
        if (!live()) return;
        const after = await fetchNodeConfig(requestCfg, node.node_id);
        if (!live()) return;
        const verdict = confirmComposerAgentSwitch({ after, updateId: res.update_id, requested: agent });
        if (verdict.confirmed) {
          setConfig(after);
          readbackRef.current(after);
          setNotice(t('composerAgent.applied', { value: agent }));
          return;
        }
        const ack = after?.last_update;
        if (!res.update_id || (ack?.update_id === res.update_id && (ack.terminal || ack.status === 'applied' || ack.status === 'failed' || ack.status === 'timeout'))) {
          setErrorText(verdict.reason); return;
        }
        if (i < 11) await new Promise(resolve => setTimeout(resolve, 500));
      }
      if (live()) setErrorText('timeout');
    } catch (error) {
      if (live()) setErrorText(error instanceof Error ? error.message : String(error));
    } finally {
      lock.current = false;
      writeBusyRef.current?.(false);
      if (live()) setBusy(false);
    }
  };

  // 冲突提示说「已重新加载」，就得真的重新读：否则下次还拿旧 baseRevision，永远冲突。
  const reloadConfig = async () => {
    if (!node) return;
    const fresh = await fetchNodeConfig(cfgRef.current, node.node_id).catch(() => null);
    if (fresh) { setConfig(fresh); readbackRef.current(fresh); }
  };

  const applyModel = async (row: PaletteRow) => {
    if (!node || lock.current || effectiveBusy) return;
    if (row.key === currentKey) { closeRef.current(); return; }
    setModelSwitchUnsupported(false);
    if (!config) {
      setErrorText(t('chat.modelPicker.noConfig'));
      setErrorDetail(null);
      return;
    }
    if (!availability.enabled) {
      setErrorText(availability.hint);
      setErrorDetail(null);
      return;
    }
    if (onOptimisticModelSelect) {
      onOptimisticModelSelect({
        modelId: row.key,
        previousModel: currentKey ?? '',
        activeConfig: config,
        choices: row.choices,
        currentVariant,
        requireEffectiveModel: true,
        hotCapable: v2,
        isOpenCodeV2: v2,
      });
      return;
    }
    lock.current = true;
    setBusy(true);
    writeBusyRef.current?.(true);
    setErrorText(null);
    setErrorDetail(null);
    setNotice(null);
    const baseRevision = config.config_revision;
    let writeSubmitted = false;
    let acceptedUpdateId: string | undefined;
    let effectiveApplyMode = 'hot';
    try {
      writeSubmitted = true;
      const res = await updateNodeConfig(cfgRef.current, {
        nodeId: node.node_id,
        baseRevision: config.config_revision,
        // 同样走契约 helper：model-only 补丁 = 省略 modelVariant（不改档）。
        patch: buildConfigPatch({ model: row.key }),
      });
      if (!res.ok) {
        if (isUncertainNodeConfigWriteResult(res)) {
          onUncertainModelWrite?.({
            nodeId: node.node_id,
            requestedModel: row.key,
            previousModel: currentKey ?? '',
            baseRevision,
            updateId: undefined,
            applyMode: 'hot',
            requireEffectiveModel: true,
            reason: res.error || 'transport_uncertain',
          });
          setNotice(t('chat.variantStatus.unconfirmed'));
          return;
        }
        if (res.conflict) await reloadConfig();
        if (v2 && !res.conflict && composerModelSwitchUnsupported(res.error)) {
          setModelSwitchUnsupported(true);
          return;
        }
        setErrorText(res.conflict ? t('chat.modelPicker.conflict') : t('chat.modelPicker.failed', { message: res.error }));
        return;
      }
      acceptedUpdateId = res.update_id;
      effectiveApplyMode = res.apply_mode ?? 'hot';
      // 热切换的 ACK 很快，但 model_effective 跟着下一次心跳才到：短轮询，别拿第一次读回下结论。
      let after = await fetchNodeConfig(cfgRef.current, node.node_id);
      let verdict = confirmComposerModelSwitch({ after, updateId: res.update_id, requested: row.key });
      const rejected = () => v2 && composerModelSwitchUnsupported(null, { updateId: res.update_id, last: after?.last_update });
      const terminalFailed = () => {
        const last = after?.last_update;
        return !!res.update_id && !!last?.update_id && last.update_id === res.update_id
          && (last.status === 'rejected' || last.status === 'failed' || last.status === 'timeout');
      };
      for (let i = 0; !verdict.confirmed && !rejected() && !terminalFailed() && i < READBACK_POLLS; i += 1) {
        await new Promise(r => setTimeout(r, READBACK_POLL_MS));
        after = await fetchNodeConfig(cfgRef.current, node.node_id);
        verdict = confirmComposerModelSwitch({ after, updateId: res.update_id, requested: row.key });
      }
      // 无论结果如何都换上最新配置：revision 已经抬高，留着旧的下次必撞冲突。
      if (after) setConfig(after);
      if (rejected()) {
        setModelSwitchUnsupported(true);
        return;
      }
      if (terminalFailed()) {
        setErrorText(t('chat.modelPicker.failed', { message: after?.last_update?.error?.trim() || after?.last_update?.status || verdict.reason }));
        setErrorDetail(verdict.reason);
        return;
      }
      if (!verdict.confirmed && res.update_id && after?.last_update?.update_id === res.update_id
          && after.last_update.status === 'restarting') {
        onUncertainModelWrite?.({
          nodeId: node.node_id,
          requestedModel: row.key,
          previousModel: currentKey ?? '',
          baseRevision,
          updateId: res.update_id,
          applyMode: res.apply_mode ?? 'restart',
          requireEffectiveModel: true,
          reason: 'restarting',
        });
        setNotice(t('chat.modelPicker.switchRestarting'));
        return;
      }
      if (!verdict.confirmed && !verdict.ackOnly) {
        // #88051：已受理（拿到 update_id）但短轮询未确认终态（非明确终局失败），由聊天层建 unconfirmed 锁。
        onUncertainModelWrite?.({
          nodeId: node.node_id,
          requestedModel: row.key,
          previousModel: currentKey ?? '',
          baseRevision,
          updateId: res.update_id,
          applyMode: effectiveApplyMode,
          requireEffectiveModel: true,
          reason: verdict.reason,
        });
        setErrorText(t('chat.modelPicker.failed', { message: t('chat.modelPicker.acceptedUnconfirmed') }));
        setErrorDetail(verdict.reason);
        return;
      }
      // #4822/#4823：档位是独立字段；换模型**不自动清除**档位（省略=不改），也不把“未知”当默认。
      // 若原档位在新模型上不成立，就如实提示重选（不静默写 modelVariant:null）。
      const carry = variantAfterModelSwitch({
        previousModel: currentKey,
        nextModel: row.key,
        currentVariant,
        nextModelVariants: row.choices.kind === 'unknown' ? undefined : row.choices.kind === 'none' ? [] : row.choices.options,
      });
      // #4823 review —— 顺序很重要：ackOnly 的意思是「只收到 ACK、没读回到新模型」，
      // 这时连「模型已切换」都不能断言。所以 ackOnly 必须先判，再谈档位要不要重选。
      if (verdict.ackOnly) {
        // 没有会话级读回，footer 不能冒充 model_effective；同时保留聊天层 unconfirmed 锁直至读回确认终态。
        onUncertainModelWrite?.({
          nodeId: node.node_id,
          requestedModel: row.key,
          previousModel: currentKey ?? '',
          baseRevision,
          updateId: res.update_id,
          applyMode: effectiveApplyMode,
          requireEffectiveModel: true,
          reason: verdict.reason,
        });
        setNotice(t('chat.modelPicker.appliedNoReadback', { model: row.key }));
        return;
      }
      if (carry.action === 'must-reselect') {
        // 提示里只说「为什么要重选」，不展示 helper 的 reason 原文（那是开发判据，且中文会插进英文界面）。
        setNotice(t(`chat.modelPicker.variantNeedsReselect.${carry.code}`));
        readbackRef.current(after);
        modelSwitchedRef.current?.({ nextModel: row.key, choices: row.choices, needsReselect: true });
        return;   // 不关面板：保留清晰提示，不静默清除档位
      }
      readbackRef.current(after);
      modelSwitchedRef.current?.({ nextModel: row.key, choices: row.choices, needsReselect: false });
      closeRef.current();
    } catch (error) {
      if (writeSubmitted) {
        onUncertainModelWrite?.({
          nodeId: node.node_id,
          requestedModel: row.key,
          previousModel: currentKey ?? '',
          baseRevision,
          updateId: acceptedUpdateId,
          applyMode: effectiveApplyMode,
          requireEffectiveModel: true,
          reason: error instanceof Error ? error.message : String(error),
        });
        setNotice(t('chat.variantStatus.unconfirmed'));
      } else {
        setErrorText(t('chat.modelPicker.failed', { message: error instanceof Error ? error.message : String(error) }));
      }
    } finally {
      lock.current = false;
      writeBusyRef.current?.(false);
      setBusy(false);
    }
  };

  const surfaceProps = {
    desktop,
    safeBottom,
    windowHeight,
    styles,
    onClose: () => closeRef.current(),
  };

  // 2026-12-07 / #6176 PR 2B —— 区分三态：
  //  1) 目标会话/节点仍在加载（targetLoading）：诚实显示加载中，绝不误判为「模型未知或已过期（旧版插件）」；
  //  2) 加载失败（targetError 非 nodeUnregistered）：显示友好原因 + 重试入口；
  //  3) 确认是旧版 dsh-anet 插件上报的无 node_id 会话：显示只读卡（会话上报模型 + 原因，不查目录、不猜节点）。
  if (!node) {
    if (targetLoading) {
      return (
        <PaletteSurface {...surfaceProps} testID="composer-model-sheet">
          <View style={[styles.paletteHeader, !desktop && styles.mobilePadX]} testID="model-palette-loading-node">
            <Text style={styles.paletteTitle} testID="model-palette-title">{t('chat.modelPicker.title')}</Text>
            <Pressable
              testID="model-palette-close"
              accessibilityRole="button"
              accessibilityLabel={t('chat.modelPicker.close')}
              onPress={() => closeRef.current()}
              style={styles.closeButton}
            >
              <Ionicons name="close" size={20} color={colors.textSecondary} />
            </Pressable>
          </View>
          <View style={[styles.statusRow, !desktop && styles.mobilePadX]}>
            <ActivityIndicator size="small" color={checkColor} />
            <Text style={styles.statusText}>{t('chat.modelPicker.loadingNode')}</Text>
          </View>
        </PaletteSurface>
      );
    }
    if (targetError && targetError !== t('chat.modelPicker.nodeUnregistered')) {
      return (
        <PaletteSurface {...surfaceProps} testID="composer-model-sheet">
          <View style={[styles.paletteHeader, !desktop && styles.mobilePadX]} testID="model-palette-target-error">
            <Text style={styles.paletteTitle} testID="model-palette-title">{t('chat.modelPicker.title')}</Text>
            <Pressable
              testID="model-palette-close"
              accessibilityRole="button"
              accessibilityLabel={t('chat.modelPicker.close')}
              onPress={() => closeRef.current()}
              style={styles.closeButton}
            >
              <Ionicons name="close" size={20} color={colors.textSecondary} />
            </Pressable>
          </View>
          <View style={[styles.errorBox, !desktop && styles.mobilePadX]}>
            <Text style={styles.errorText}>{targetError}</Text>
            {onRetryTarget ? (
              <Pressable
                testID="model-palette-retry-target"
                accessibilityRole="button"
                accessibilityLabel={t('chat.modelPicker.retry')}
                onPress={onRetryTarget}
                style={styles.retryButton}
              >
                <Text style={styles.retryLabel}>{t('chat.modelPicker.retry')}</Text>
              </Pressable>
            ) : null}
          </View>
        </PaletteSurface>
      );
    }
    return (
      <PaletteSurface {...surfaceProps} testID="composer-model-sheet">
        <View style={styles.searchBar} testID="model-palette-unlinked">
          <Ionicons name="cube-outline" size={16} color={colors.textMuted} />
          <Text style={styles.searchInput} numberOfLines={1} testID="model-palette-unlinked-model">
            {currentModel || t('chat.modelUnknown')}
          </Text>
          <Pressable
            testID="model-palette-close"
            accessibilityRole="button"
            accessibilityLabel={t('chat.modelPicker.close')}
            onPress={() => closeRef.current()}
            style={styles.closeButton}
          >
            <Ionicons name="close" size={20} color={colors.textSecondary} />
          </Pressable>
        </View>
        <Text style={styles.source} testID="model-palette-unlinked-note">
          {t('chat.modelPicker.nodeUnregistered')}
        </Text>
      </PaletteSurface>
    );
  }

  // #6174 (PR 3B) — Grok ACP 动态模型目录与逐模型思考深度（4→3→0 档动态重算、热切与本地缓存秒开）。
  // 当节点具备上报/缓存的 grok_models 或声明热切能力时走动态目录面板；老版 1.0.24 无目录节点优雅回退下方手输 ACP 面板。
  if (grokAcpRuntime && grokCatalog) {
    const cachedGrok = getScopedRuntimeModelsCache(runtimeModelsScope);
    const grokPalette = resolveGrokPaletteState({
      catalog: grokCatalog,
      cachedModels: cachedGrok?.models,
      cachedEfforts: cachedGrok?.efforts,
      configuredModel: config?.model ?? null,
      currentModel,
      readbackEffort: config?.flags?.modelReasoningEffort,
    });
    if (grokPalette.models.length > 0 || grokCatalog.hotConfigCapable || grokCatalog.hotModelCapable) {
      const grokHotCapable = grokCatalog.hotConfigCapable || grokCatalog.hotModelCapable;
      const grokAvailability = modelControlAvailability(config ?? null, { hotModel: grokHotCapable });
      const q = query.trim().toLowerCase();
      const filteredModels = q
        ? grokPalette.models.filter(m => m.toLowerCase().includes(q))
        : grokPalette.models;
      const grokUnconfirmed = !!grokPendingWrite || unconfirmedLocked;
      const grokWriteDisabled = acpSaving || effectiveBusy || grokUnconfirmed || !grokAvailability.enabled;
      const grokCheckColor = pickAccessibleColor(colors.accent, colors.card, 3, colors.text);
      const grokFocusRingColor = pickAccessibleColor(colors.accent, colors.card, 3, colors.text);
      const grokSubText = pickAccessibleColor(colors.textSecondary, colors.card, 4.5, colors.text);
      const grokRefreshText = pickAccessibleColor(colors.accent, colors.card, 4.5, colors.text);

      const handleRefreshGrokReadback = async () => {
        if (!node || grokRefreshing) return;
        const targetNodeId = node.node_id;
        const pendingAtStart = grokPendingWrite;
        const scopeAtStart = activeGrokScope;
        const myRefreshGen = ++grokRefreshGenRef.current;
        setGrokRefreshing(true);
        setAcpError(null);
        try {
          const latest = await fetchNodeConfig(cfgRef.current, targetNodeId).catch(() => null);
          // #88328 阻断 2：面板已卸载、作用域已切换、或已有更新的刷新/写入代次时，
          // 迟到快照一律丢弃，严禁回填旧配置或清除更新后的新写锁。
          if (
            !mountedRef.current
            || grokScopeRef.current !== scopeAtStart
            || grokRefreshGenRef.current !== myRefreshGen
          ) {
            return;
          }
          const currentPending = grokPendingWriteRef.current;
          const pendingStillSame = !pendingAtStart
            || (!!currentPending
              && currentPending.scopeKey === pendingAtStart.scopeKey
              && currentPending.writeGen === pendingAtStart.writeGen);
          if (!pendingStillSame) return;

          if (latest) {
            setConfig(latest);
            readbackRef.current(latest);
            if (pendingAtStart && pendingAtStart.scopeKey === scopeAtStart) {
              const outcome = evaluateGrokConfigReadback({
                expectedModel: pendingAtStart.expectedModel,
                expectedEffort: pendingAtStart.expectedEffort,
                targetModel: pendingAtStart.targetModel,
                baseRevision: pendingAtStart.baseRevision,
                baseUpdateId: pendingAtStart.baseUpdateId,
                updateId: pendingAtStart.updateId,
                after: latest,
              });
              if (outcome.kind === 'confirmed') {
                clearGrokPendingWrite(pendingAtStart.scopeKey, pendingAtStart.writeGen);
                setAcpNotice(pendingAtStart.hot
                  ? t('chat.modelPicker.grokHotApplied', { value: pendingAtStart.label })
                  : t('chat.modelPicker.grokRestartApplied', { value: pendingAtStart.label }));
              } else if (outcome.kind === 'rejected') {
                clearGrokPendingWrite(pendingAtStart.scopeKey, pendingAtStart.writeGen);
                setAcpError(t('chat.modelPicker.failed', { message: outcome.reason }));
              }
            }
          }
          onRefreshUnconfirmed?.();
        } finally {
          if (mountedRef.current && grokRefreshGenRef.current === myRefreshGen) {
            setGrokRefreshing(false);
          }
        }
      };

      const saveGrokPatch = async (
        patch: { model?: string; flags?: { modelReasoningEffort: string } },
        label: string,
      ) => {
        if (!node || grokWriteDisabled) return;
        const targetNodeId = node.node_id;
        const scopeAtStart = activeGrokScope;
        const targetModelForEffort = patch.flags?.modelReasoningEffort ? grokPalette.activeModel : undefined;
        const myWriteGen = nextGrokWriteGen();
        const myRefreshGen = ++grokRefreshGenRef.current;
        setAcpSaving(true);
        writeBusyRef.current?.(true);
        setAcpError(null);
        setAcpNotice(null);
        let lockedBaseRevision = config?.config_revision ?? 0;
        let lockedBaseUpdateId = config?.last_update?.update_id ?? null;
        try {
          let activeConfig = config ?? null;
          if (!activeConfig) {
            activeConfig = await fetchNodeConfig(cfgRef.current, targetNodeId).catch(() => null);
            if (activeConfig && mountedRef.current && grokScopeRef.current === scopeAtStart && grokRefreshGenRef.current === myRefreshGen) {
              setConfig(activeConfig);
              readbackRef.current(activeConfig);
            }
          }
          if (!activeConfig) {
            if (mountedRef.current) setAcpError(t('chat.modelPicker.noConfig'));
            return;
          }
          lockedBaseRevision = activeConfig.config_revision;
          lockedBaseUpdateId = activeConfig.last_update?.update_id ?? null;
          const res = await updateNodeConfig(cfgRef.current, {
            nodeId: targetNodeId,
            baseRevision: lockedBaseRevision,
            patch,
          });
          if (!res.ok) {
            if (res.conflict) {
              if (mountedRef.current && grokScopeRef.current === scopeAtStart) {
                await reloadConfig();
              }
              clearGrokPendingWrite(scopeAtStart, myWriteGen);
              if (mountedRef.current) setAcpError(t('chat.modelPicker.conflict'));
              return;
            }
            if (isGrokExplicitConfigReject(res)) {
              clearGrokPendingWrite(scopeAtStart, myWriteGen);
              if (mountedRef.current) setAcpError(t('chat.modelPicker.failed', { message: res.error }));
              return;
            }
            // #88273 / #88328：提交超时 / 5xx / 响应丢失等结果不明场景，绝不提前解锁或误报失败，
            // 立即移交聊天层共享未确认写锁，仅允许只读刷新核实。
            setGrokPendingWrite({
              writeGen: myWriteGen,
              scopeKey: scopeAtStart,
              nodeId: targetNodeId,
              expectedModel: patch.model,
              expectedEffort: patch.flags?.modelReasoningEffort,
              targetModel: targetModelForEffort,
              baseRevision: lockedBaseRevision,
              baseUpdateId: lockedBaseUpdateId,
              updateId: null,
              label,
              hot: grokHotCapable,
              submittedAtMs: Date.now(),
            });
            return;
          }
          const effectiveApplyMode = res.apply_mode ?? (grokHotCapable ? 'hot' : 'restart');
          const expectHot = effectiveApplyMode === 'hot';
          const receiptUpdateId = res.update_id?.trim() || null;
          const pendingRecord: GrokPendingConfigWrite = {
            writeGen: myWriteGen,
            scopeKey: scopeAtStart,
            nodeId: targetNodeId,
            expectedModel: patch.model,
            expectedEffort: patch.flags?.modelReasoningEffort,
            targetModel: targetModelForEffort,
            baseRevision: lockedBaseRevision,
            baseUpdateId: lockedBaseUpdateId,
            updateId: receiptUpdateId,
            label,
            hot: expectHot,
            submittedAtMs: Date.now(),
          };
          // 提交拿到回执即刻挂入聊天层未确认锁，关闭面板也不丢失写锁与本次 update_id。
          setGrokPendingWrite(pendingRecord);

          const pollDelays = expectHot ? [300, 600, 900] : [250, 600];
          let after: NodeConfigRead | null = null;
          let outcome: ReturnType<typeof evaluateGrokConfigReadback> = { kind: 'unconfirmed' };
          for (let i = 0; i < pollDelays.length; i += 1) {
            await new Promise(resolve => setTimeout(resolve, pollDelays[i]));
            if (!mountedRef.current || grokScopeRef.current !== scopeAtStart || grokRefreshGenRef.current !== myRefreshGen) {
              return;
            }
            after = await fetchNodeConfig(cfgRef.current, targetNodeId).catch(() => null);
            if (!mountedRef.current || grokScopeRef.current !== scopeAtStart || grokRefreshGenRef.current !== myRefreshGen) {
              return;
            }
            if (after) {
              setConfig(after);
              readbackRef.current(after);
              outcome = evaluateGrokConfigReadback({
                expectedModel: patch.model,
                expectedEffort: patch.flags?.modelReasoningEffort,
                targetModel: targetModelForEffort,
                baseRevision: lockedBaseRevision,
                baseUpdateId: lockedBaseUpdateId,
                updateId: receiptUpdateId,
                after,
              });
              if (outcome.kind !== 'unconfirmed') break;
            }
          }
          if (!mountedRef.current || grokScopeRef.current !== scopeAtStart || grokRefreshGenRef.current !== myRefreshGen) {
            return;
          }
          if (outcome.kind === 'confirmed') {
            clearGrokPendingWrite(scopeAtStart, myWriteGen);
            setAcpNotice(expectHot
              ? t('chat.modelPicker.grokHotApplied', { value: label })
              : t('chat.modelPicker.grokRestartApplied', { value: label }));
          } else if (outcome.kind === 'rejected') {
            clearGrokPendingWrite(scopeAtStart, myWriteGen);
            setAcpError(t('chat.modelPicker.failed', { message: outcome.reason }));
          }
        } catch {
          // 异常中断（结果不明）：保持聊天层未确认锁，禁止提前释放写锁。
          setGrokPendingWrite({
            writeGen: myWriteGen,
            scopeKey: scopeAtStart,
            nodeId: targetNodeId,
            expectedModel: patch.model,
            expectedEffort: patch.flags?.modelReasoningEffort,
            targetModel: targetModelForEffort,
            baseRevision: lockedBaseRevision,
            baseUpdateId: lockedBaseUpdateId,
            updateId: null,
            label,
            hot: grokHotCapable,
            submittedAtMs: Date.now(),
          });
        } finally {
          writeBusyRef.current?.(false);
          if (mountedRef.current) setAcpSaving(false);
        }
      };

      const sourceText = grokPalette.source === 'reported'
        ? t('chat.modelPicker.grokSourceReported', { count: grokPalette.models.length })
        : grokPalette.source === 'cached'
          ? t('chat.modelPicker.grokSourceCached', { count: grokPalette.models.length })
          : t('chat.modelPicker.grokEmptyCatalog');
      const modeText = grokHotCapable
        ? t('chat.modelPicker.grokModeHot')
        : t('chat.modelPicker.grokModeRestart');

      return (
        <PaletteSurface {...surfaceProps} testID="composer-model-sheet">
          <View style={[styles.searchBar, !desktop && styles.mobileSearchBar]} testID="model-palette-grok">
            <Ionicons name="search-outline" size={16} color={grokSubText} />
            <TextInput
              testID="model-palette-grok-search"
              value={query}
              onChangeText={setQuery}
              placeholder={t('chat.modelPicker.grokSearch')}
              placeholderTextColor={grokSubText}
              accessibilityLabel={t('chat.modelPicker.grokSearch')}
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus={desktop}
              style={[styles.searchInput, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
            />
            <Pressable
              testID="model-palette-close"
              accessibilityRole="button"
              accessibilityLabel={t('chat.modelPicker.close')}
              onPress={() => closeRef.current()}
              onFocus={() => setGrokFocusedKey('close')}
              onBlur={() => setGrokFocusedKey(prev => (prev === 'close' ? null : prev))}
              style={[
                styles.closeButton,
                { minWidth: 44, minHeight: 44, borderWidth: 2, borderColor: grokFocusedKey === 'close' ? grokFocusRingColor : 'transparent' },
              ]}
            >
              <Ionicons name="close" size={18} color={grokSubText} />
            </Pressable>
          </View>

          {grokUnconfirmed ? (
            <View style={[styles.unconfirmedBanner, !desktop && styles.mobilePadX]} testID="model-palette-grok-unconfirmed">
              <Text style={styles.unconfirmedText}>{t('chat.modelPicker.grokUnconfirmed')}</Text>
              <Pressable
                testID="model-palette-grok-refresh"
                accessibilityRole="button"
                accessibilityLabel={t('chat.modelPicker.grokRefreshStatus')}
                disabled={grokRefreshing}
                onPress={() => { void handleRefreshGrokReadback(); }}
                onFocus={() => setGrokFocusedKey('refresh')}
                onBlur={() => setGrokFocusedKey(prev => (prev === 'refresh' ? null : prev))}
                style={({ pressed, hovered }: any) => [
                  styles.unconfirmedRefreshBtn,
                  { minHeight: 44, minWidth: 44, borderWidth: 2, borderColor: grokFocusedKey === 'refresh' ? grokFocusRingColor : 'transparent' },
                  hovered && { backgroundColor: colors.rowHover },
                  pressed && { backgroundColor: colors.groupedRowPressed },
                ]}
              >
                <Text style={[styles.unconfirmedRefreshText, { color: grokRefreshText }]}>
                  {t('chat.modelPicker.grokRefreshStatus')}
                </Text>
              </Pressable>
            </View>
          ) : acpSaving || effectiveBusy ? (
            <View style={[styles.statusRow, !desktop && styles.mobilePadX]} testID="model-palette-busy">
              <ActivityIndicator size="small" color={grokCheckColor} />
              <Text style={styles.statusText}>{t('chat.modelPicker.switching')}</Text>
            </View>
          ) : null}

          <ScrollView
            style={{ maxHeight: Math.min(listMax, 220) }}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
            showsVerticalScrollIndicator
            testID="model-palette-grok-list"
          >
            {filteredModels.length === 0 ? (
              <Text style={[styles.source, { color: grokSubText }]} testID="model-palette-grok-empty">
                {grokPalette.models.length === 0 ? t('chat.modelPicker.grokEmptyCatalog') : t('chat.modelPicker.grokNoMatch')}
              </Text>
            ) : filteredModels.map(id => {
              const active = id === grokPalette.activeModel;
              const focusId = `model:${id}`;
              return (
                <Pressable
                  key={id}
                  testID={`model-palette-grok-model-${id}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active, disabled: grokWriteDisabled }}
                  disabled={grokWriteDisabled}
                  onPress={() => {
                    const patch = buildGrokModelSwitchPatch(id, grokPalette.activeModel);
                    if (patch) void saveGrokPatch(patch, id);
                  }}
                  onFocus={() => setGrokFocusedKey(focusId)}
                  onBlur={() => setGrokFocusedKey(prev => (prev === focusId ? null : prev))}
                  style={({ pressed, hovered }: any) => [
                    styles.row,
                    { minHeight: 44, borderWidth: 2, borderColor: grokFocusedKey === focusId ? grokFocusRingColor : 'transparent' },
                    active && styles.rowCurrent,
                    hovered && !active && { backgroundColor: colors.rowHover },
                    pressed && { backgroundColor: colors.groupedRowPressed },
                  ]}
                >
                  <Text style={styles.rowLabel} numberOfLines={1}>{id}</Text>
                  {active ? <Ionicons name="checkmark" size={18} color={grokCheckColor} testID={`model-palette-check-${id}`} /> : null}
                </Pressable>
              );
            })}
          </ScrollView>

          {grokPalette.efforts.length > 0 ? (
            <View style={{ paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.xs, gap: spacing.xs }} testID="model-palette-grok-effort">
              <Text style={[styles.source, { paddingHorizontal: 0, paddingVertical: 0, color: grokSubText }]}>
                {grokPalette.activeEffort
                  ? t('chat.modelPicker.grokEffortSelected', { value: grokEffortLabel(grokPalette.activeEffort, paletteLang) })
                  : t('chat.modelPicker.grokEffortTitle')}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
                {grokPalette.efforts.map(effort => {
                  const active = effort === grokPalette.activeEffort;
                  const label = grokEffortLabel(effort, paletteLang);
                  const focusId = `effort:${effort}`;
                  const isFocused = grokFocusedKey === focusId;
                  return (
                    <Pressable
                      key={effort}
                      testID={`model-palette-grok-effort-${effort}`}
                      accessibilityRole="button"
                      accessibilityLabel={t('chat.modelPicker.grokEffortLabel', { value: label })}
                      accessibilityState={{ selected: active, disabled: grokWriteDisabled }}
                      disabled={grokWriteDisabled}
                      onPress={() => {
                        const patch = buildGrokEffortSwitchPatch(effort, grokPalette.activeEffort, grokPalette.efforts);
                        if (patch) void saveGrokPatch(patch, label);
                      }}
                      onFocus={() => setGrokFocusedKey(focusId)}
                      onBlur={() => setGrokFocusedKey(prev => (prev === focusId ? null : prev))}
                      style={({ pressed, hovered }: any) => {
                        const chip = resolveGrokEffortChipColors(colors, {
                          active,
                          hovered: !!hovered,
                          pressed: !!pressed,
                          focused: isFocused,
                        });
                        return [
                          styles.acpChip,
                          {
                            minHeight: 44,
                            minWidth: 48,
                            justifyContent: 'center',
                            alignItems: 'center',
                            flexDirection: 'row',
                            gap: 4,
                            backgroundColor: chip.bg,
                            borderWidth: isFocused ? 2 : 1,
                            borderColor: chip.border,
                          },
                        ];
                      }}
                    >
                      {({ pressed, hovered }: any) => {
                        const chip = resolveGrokEffortChipColors(colors, {
                          active,
                          hovered: !!hovered,
                          pressed: !!pressed,
                          focused: isFocused,
                        });
                        return (
                          <>
                            <Text style={[styles.acpChipText, { color: chip.fg }]}>
                              {label}
                            </Text>
                            {active ? (
                              <Ionicons
                                name="checkmark"
                                size={14}
                                color={chip.fg}
                                testID={`model-palette-grok-effort-check-${effort}`}
                              />
                            ) : null}
                          </>
                        );
                      }}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          <Text style={[styles.source, { color: grokSubText }]} testID="model-palette-source">
            {`${sourceText} · ${modeText}`}
          </Text>
          {!grokAvailability.enabled ? (
            <Text style={[styles.source, { color: grokSubText }]} testID="model-palette-grok-unavailable">{grokAvailability.hint}</Text>
          ) : null}
          {acpError ? (
            <View style={styles.errorBox} testID="model-palette-acp-error">
              <Text style={styles.errorText}>{acpError}</Text>
            </View>
          ) : null}
          {acpNotice ? <Text style={styles.notice} testID="model-palette-acp-notice">{acpNotice}</Text> : null}
        </PaletteSurface>
      );
    }
  }

  // admin 2026-11-13（营销神明等 claude-code 节点截图）：不是 OpenCode V2 的节点在聊天里切不了模型，
  // 以前照样弹出整个搜索面板，再给一段红字「不是 OpenCode V2」。现在只给一张说明卡：当前模型 + 原因，
  // 不出搜索框 / 列表 / 档位 / agent。
  if (acpRuntime) {
    const agyRuntime = isAgyRuntime(node?.runtime);
    const agyHotCapable = config?.agy_hot_model_capable === true || node?.agy_hot_model_capable === true;
    const liveAgyChoices = acpModelChoices({ runtime: node?.runtime, agyModels: node?.agy_models });
    const cachedAgyModels = agyRuntime && liveAgyChoices.source !== 'reported'
      ? getScopedRuntimeModelsCache(runtimeModelsScope)?.models
      : undefined;
    const acpChoices = cachedAgyModels?.length
      ? acpModelChoices({ runtime: node?.runtime, agyModels: cachedAgyModels })
      : liveAgyChoices;
    const configuredModel = (config?.model ?? '').trim();
    const activeAcpModel = (configuredModel || currentModel || '').trim();
    const saveAcpModel = async (explicitModel?: string, opts?: { closeOnHotApplied?: boolean }) => {
      if (!node || acpSaving || effectiveBusy) return;
      const checked = normalizeAcpModelId(explicitModel ?? acpDraft);
      if (!checked.ok) { setAcpError(acpModelErrorText(checked.error)); return; }
      if (explicitModel !== undefined && checked.value === activeAcpModel && (!currentModel || checked.value === currentModel.trim())) {
        closeRef.current();
        return;
      }
      if (onOptimisticModelSelect) {
        onOptimisticModelSelect({
          modelId: checked.value,
          previousModel: activeAcpModel,
          activeConfig: config ?? null,
          requireEffectiveModel: true,
          hotCapable: agyRuntime && agyHotCapable,
          isOpenCodeV2: false,
        });
        return;
      }
      setAcpSaving(true);
      writeBusyRef.current?.(true);
      setAcpError(null);
      setAcpNotice(null);
      let acpBaseRevision: number | undefined;
      let acpWriteSubmitted = false;
      let acpAcceptedUpdateId: string | undefined;
      let acpEffectiveApplyMode: string = agyRuntime && agyHotCapable ? 'hot' : 'restart';
      try {
        let activeConfig = config ?? null;
        if (!activeConfig) {
          activeConfig = await fetchNodeConfig(cfgRef.current, node.node_id).catch(() => null);
          if (activeConfig) { setConfig(activeConfig); readbackRef.current(activeConfig); }
        }
        if (!activeConfig) {
          setAcpError(t('chat.modelPicker.noConfig'));
          return;
        }
        const baseRevision = activeConfig.config_revision;
        acpBaseRevision = baseRevision;
        acpWriteSubmitted = true;
        const res = await updateNodeConfig(cfgRef.current, {
          nodeId: node.node_id,
          baseRevision,
          patch: buildConfigPatch({ model: checked.value }),
        });
        if (!res.ok) {
          if (isUncertainNodeConfigWriteResult(res)) {
            onUncertainModelWrite?.({
              nodeId: node.node_id,
              requestedModel: checked.value,
              previousModel: activeAcpModel,
              baseRevision,
              updateId: undefined,
              applyMode: acpEffectiveApplyMode,
              requireEffectiveModel: true,
              reason: res.error || 'transport_uncertain',
            });
            setAcpNotice(t('chat.variantStatus.unconfirmed'));
            return;
          }
          if (res.conflict) {
            await reloadConfig();
            setAcpError(t('chat.modelPicker.conflict'));
            return;
          }
          setAcpError(t('chat.modelPicker.failed', { message: res.error }));
          return;
        }
        acpAcceptedUpdateId = res.update_id;
        const effectiveApplyMode = res.apply_mode ?? (agyRuntime && agyHotCapable ? 'hot' : 'restart');
        acpEffectiveApplyMode = effectiveApplyMode;
        const expectHot = effectiveApplyMode === 'hot';
        const pollDelays = expectHot ? [300, 600, 900, 1200] : [200];
        let after: NodeConfigRead | null = null;
        let judged: ReturnType<typeof evaluateModelWriteReadback> = { kind: 'pending', reason: 'restarting' };
        for (let i = 0; i < pollDelays.length; i += 1) {
          await new Promise(resolve => setTimeout(resolve, pollDelays[i]));
          after = await fetchNodeConfig(cfgRef.current, node.node_id).catch(() => null);
          judged = evaluateModelWriteReadback({
            after,
            updateId: res.update_id,
            requestedModel: checked.value,
            previousModel: activeAcpModel,
            baseRevision,
            applyMode: effectiveApplyMode,
            requireEffectiveModel: true,
          });
          if (judged.kind === 'confirmed' || judged.kind === 'rejected') break;
        }
        // 无论终局如何都换上最新配置：revision 已抬高，留旧值下次必撞 revision_conflict。
        if (after) {
          setConfig(after);
          readbackRef.current(after);
        }
        if (judged.kind === 'rejected') {
          setAcpError(t('chat.modelPicker.failed', { message: judged.reason }));
          return;
        }
        if (judged.kind === 'confirmed') {
          setAcpDraft('');
          if (expectHot) {
            setAcpNotice(t('chat.modelPicker.acpHotApplied', { value: checked.value }));
            if (opts?.closeOnHotApplied) { closeRef.current(); return; }
          } else {
            setAcpNotice(t('chat.modelPicker.acpSaved', { value: checked.value }));
          }
          return;
        }
        // #88053：已受理但尚未读回匹配本次 update_id 终局 applied + 目标模型生效，
        // 通知聊天层以 requireEffectiveModel=true 保持同节点 unconfirmed 互斥锁直至真实生效或终局失败。
        onUncertainModelWrite?.({
          nodeId: node.node_id,
          requestedModel: checked.value,
          previousModel: activeAcpModel,
          baseRevision,
          updateId: res.update_id,
          applyMode: effectiveApplyMode,
          requireEffectiveModel: true,
          reason: judged.reason,
        });
        setAcpDraft('');
        setAcpNotice(t('chat.modelPicker.acpRestarting', { value: checked.value }));
      } catch (e) {
        if (acpWriteSubmitted) {
          onUncertainModelWrite?.({
            nodeId: node.node_id,
            requestedModel: checked.value,
            previousModel: activeAcpModel,
            baseRevision: acpBaseRevision,
            updateId: acpAcceptedUpdateId,
            applyMode: acpEffectiveApplyMode,
            requireEffectiveModel: true,
            reason: e instanceof Error ? e.message : String(e),
          });
          setAcpNotice(t('chat.variantStatus.unconfirmed'));
        } else {
          const errMsg = isAbortOrCancelError(e) ? friendlyNetworkErrorText(e) : (e instanceof Error ? e.message : String(e));
          setAcpError(t('chat.modelPicker.failed', { message: errMsg }));
        }
      } finally {
        writeBusyRef.current?.(false);
        setAcpSaving(false);
      }
    };

    const draftTrim = acpDraft.trim();
    if (agyRuntime) {
      const agyView = filterAndGroupAgyModels({
        models: acpChoices.models,
        query,
        currentModel: activeAcpModel,
      });
      const unlistedCustom = draftTrim.length > 0 && !acpChoices.models.includes(draftTrim);
      const sourceText = acpChoices.source === 'reported'
        ? t('chat.modelPicker.agySourceReported', { count: acpChoices.models.length })
        : t('chat.modelPicker.agySourceFallback', { count: acpChoices.models.length });
      const modeText = agyHotCapable ? t('chat.modelPicker.agyModeHot') : t('chat.modelPicker.agyModeRestart');
      const configDiffers = !!configuredModel && !!currentModel && configuredModel !== currentModel.trim();
      const handleAgyRowPress = (modelId: string) => {
        if (effectiveBusy || acpSaving) return;
        if (modelId === activeAcpModel && (!currentModel || modelId === currentModel.trim())) {
          closeRef.current();
          return;
        }
        if (onOptimisticAgyModelSelect) {
          onOptimisticAgyModelSelect(modelId, config ?? null);
          return;
        }
        void saveAcpModel(modelId, { closeOnHotApplied: true });
      };
      return (
        <PaletteSurface {...surfaceProps} testID="composer-model-sheet">
          <View style={[styles.paletteHeader, !desktop && styles.mobilePadX]}>
            <Text style={styles.paletteTitle} testID="model-palette-title">{t('chat.modelPicker.title')}</Text>
            <Pressable
              testID="model-palette-close"
              accessibilityRole="button"
              accessibilityLabel={t('chat.modelPicker.close')}
              onPress={() => closeRef.current()}
              style={({ pressed, hovered }: any) => [
                styles.closeButton,
                hovered && { backgroundColor: colors.rowHover },
                pressed && { opacity: 0.7 },
              ]}
            >
              <Ionicons name="close" size={20} color={colors.textSecondary} />
            </Pressable>
          </View>

          <View style={[styles.searchBar, !desktop && styles.mobileSearchBar]} testID="model-palette-acp">
            <Ionicons name="search-outline" size={16} color={colors.textSecondary} />
            <TextInput
              testID="model-palette-agy-search"
              value={query}
              onChangeText={text => { setQuery(text); setAcpError(null); }}
              placeholder={t('chat.modelPicker.search')}
              placeholderTextColor={colors.textSecondary}
              accessibilityLabel={t('chat.modelPicker.searchLabel')}
              style={[styles.searchInput, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus={desktop}
            />
            {query ? (
              <Pressable
                testID="model-palette-search-clear"
                accessibilityRole="button"
                accessibilityLabel={t('chat.modelPicker.close')}
                onPress={() => setQuery('')}
                style={styles.searchClearButton}
              >
                <Ionicons name="close-circle" size={16} color={colors.textSecondary} />
              </Pressable>
            ) : null}
          </View>

          {unconfirmedLocked ? (
            <View style={[styles.unconfirmedBanner, !desktop && styles.mobilePadX]} testID="model-palette-unconfirmed">
              <Text style={styles.unconfirmedText}>{t('chat.variantStatus.unconfirmedShort')}</Text>
              {onRefreshUnconfirmed ? (
                <Pressable
                  testID="model-palette-refresh"
                  accessibilityRole="button"
                  accessibilityLabel={t('chat.variantStatus.refresh')}
                  onPress={onRefreshUnconfirmed}
                  style={({ pressed, hovered }: any) => [
                    styles.unconfirmedRefreshBtn,
                    hovered && { backgroundColor: colors.rowHover },
                    pressed && { opacity: 0.7 },
                  ]}
                >
                  <Text style={[styles.unconfirmedRefreshText, { color: checkColor }]}>{t('chat.variantStatus.refresh')}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : acpSaving || effectiveBusy ? (
            <View style={[styles.statusRow, !desktop && styles.mobilePadX]} testID="model-palette-busy">
              <ActivityIndicator size="small" color={checkColor} />
              <Text style={styles.statusText}>{t('chat.modelPicker.switching')}</Text>
            </View>
          ) : null}

          {agyView.total === 0 ? (
            <View style={[styles.emptyBox, !desktop && styles.mobilePadX]} testID="model-palette-empty">
              <Text style={styles.emptyTitle}>{t('chat.modelPicker.empty')}</Text>
              <Text style={styles.emptyHint}>{t('chat.modelPicker.agyEmptyHint')}</Text>
            </View>
          ) : (
            <ScrollView
              style={desktop ? { maxHeight: listMax } : styles.mobileListScroll}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator
              testID="model-palette-list"
            >
              {agyView.groups.map(group => (
                <View key={group.group} style={styles.group}>
                  <View style={[styles.groupHeader, !desktop && styles.mobileGroupHeader]}>
                    <Text style={styles.groupName} numberOfLines={1} testID={`model-palette-group-${group.group}`}>{group.group}</Text>
                    <Text style={styles.groupCount} testID={`model-palette-group-count-${group.group}`}>{group.count}</Text>
                  </View>
                  {group.rows.map(row => (
                    <Pressable
                      key={row.id}
                      testID={`model-palette-acp-suggest-${row.id}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected: row.current, disabled: acpSaving || effectiveBusy }}
                      accessibilityLabel={t('chat.modelPicker.modelA11y', { value: row.id })}
                      disabled={acpSaving || effectiveBusy}
                      onPress={() => handleAgyRowPress(row.id)}
                      {...(Platform.OS === 'web' ? { 'aria-selected': row.current, 'aria-disabled': acpSaving || effectiveBusy } as object : {})}
                      style={({ pressed, hovered }: any) => [
                        styles.row,
                        desktop ? styles.desktopRow : styles.mobileRow,
                        row.current && styles.rowCurrent,
                        !row.current && hovered && { backgroundColor: colors.rowHover },
                        (acpSaving || effectiveBusy) && { opacity: 0.6 },
                        pressed && !(acpSaving || effectiveBusy) && { opacity: 0.7 },
                      ]}
                    >
                      <View style={styles.rowTextCol}>
                        <Text style={styles.rowLabel} numberOfLines={1} testID={`model-palette-row-label-${row.id}`}>{row.label}</Text>
                        <Text style={styles.rowFullId} numberOfLines={1}>{row.level ? `${row.level} · ${row.id}` : row.id}</Text>
                      </View>
                      <View style={styles.rowCheckSlot}>
                        {row.current ? (
                          <Ionicons name="checkmark" size={18} color={checkColor} testID={`model-palette-check-${row.id}`} />
                        ) : null}
                      </View>
                    </Pressable>
                  ))}
                </View>
              ))}
            </ScrollView>
          )}

          <View style={[styles.agyCustomSection, !desktop && styles.mobileFooterWrap]}>
            <Pressable
              testID="model-palette-agy-custom-toggle"
              accessibilityRole="button"
              accessibilityState={{ expanded: agyCustomOpen }}
              onPress={() => setAgyCustomOpen(v => !v)}
              style={({ pressed, hovered }: any) => [
                styles.moreToggle,
                hovered && { backgroundColor: colors.rowHover },
                pressed && { opacity: 0.7 },
              ]}
            >
              <Text style={styles.moreToggleText}>{t('chat.modelPicker.agyCustomToggle')}</Text>
              <Ionicons name={agyCustomOpen ? 'chevron-up' : 'chevron-down'} size={15} color={colors.textSecondary} />
            </Pressable>
            {agyCustomOpen ? (
              <View style={styles.agyCustomBody}>
                <Text style={styles.source} testID="model-palette-source">
                  {`${sourceText} · ${modeText}`}
                </Text>
                {configDiffers ? (
                  <Text style={styles.source} testID="model-palette-acp-configured">
                    {t('chat.modelPicker.acpConfigured', { value: configuredModel })}
                  </Text>
                ) : null}
                <TextInput
                  testID="model-palette-acp-input"
                  value={acpDraft}
                  onChangeText={text => { setAcpDraft(text); setAcpError(null); setAcpNotice(null); }}
                  placeholder={activeAcpModel || 'claude-opus-5-5-high'}
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={styles.acpInput}
                />
                {unlistedCustom ? (
                  <Text style={styles.agyCustomWarn} testID="model-palette-agy-custom-warn">
                    {t('chat.modelPicker.agyCustomUnlisted', { value: draftTrim })}
                  </Text>
                ) : null}
                <Pressable
                  testID="model-palette-acp-save"
                  accessibilityRole="button"
                  accessibilityState={{ busy: acpSaving, disabled: acpSaving || effectiveBusy || !draftTrim }}
                  disabled={acpSaving || effectiveBusy || !draftTrim}
                  onPress={() => { void saveAcpModel(acpDraft, { closeOnHotApplied: true }); }}
                  style={[styles.acpSave, (!draftTrim || acpSaving || effectiveBusy) && { opacity: 0.55 }]}
                >
                  <Text style={styles.acpSaveText}>{acpSaving ? t('chat.modelPicker.acpSaving') : t('chat.modelPicker.acpSave')}</Text>
                </Pressable>
              </View>
            ) : null}
          </View>

          {acpError ? (
            <View style={[styles.errorBox, !desktop && styles.mobilePadX]} testID="model-palette-acp-error">
              <Text style={styles.errorText}>{acpError}</Text>
            </View>
          ) : null}
          {acpNotice ? <Text style={[styles.notice, !desktop && styles.mobilePadX]} testID="model-palette-acp-notice">{acpNotice}</Text> : null}
        </PaletteSurface>
      );
    }

    return (
      <PaletteSurface {...surfaceProps} testID="composer-model-sheet">
        <View style={styles.searchBar} testID="model-palette-acp">
          <Ionicons name="cube-outline" size={16} color={colors.textMuted} />
          <Text style={styles.searchInput} numberOfLines={1} testID="model-palette-acp-current">
            {currentModel || t('chat.modelUnknown')}
          </Text>
          <Pressable
            testID="model-palette-close"
            accessibilityRole="button"
            accessibilityLabel={t('chat.modelPicker.close')}
            onPress={() => closeRef.current()}
            style={styles.closeButton}
          >
            <Ionicons name="close" size={20} color={colors.textSecondary} />
          </Pressable>
        </View>
        {unconfirmedLocked ? (
          <View style={styles.unconfirmedBanner} testID="model-palette-unconfirmed">
            <Text style={styles.unconfirmedText}>{t('chat.variantStatus.unconfirmedShort')}</Text>
            {onRefreshUnconfirmed ? (
              <Pressable
                testID="model-palette-refresh"
                accessibilityRole="button"
                accessibilityLabel={t('chat.variantStatus.refresh')}
                onPress={onRefreshUnconfirmed}
                style={({ pressed, hovered }: any) => [
                  styles.unconfirmedRefreshBtn,
                  hovered && { backgroundColor: colors.rowHover },
                  pressed && { opacity: 0.7 },
                ]}
              >
                <Text style={[styles.unconfirmedRefreshText, { color: checkColor }]}>{t('chat.variantStatus.refresh')}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        <Text style={styles.source} testID="model-palette-acp-note">
          {t('chat.modelPicker.acpHint', { runtime: node?.runtime || t('chat.modelUnknown') })}
        </Text>
        {/* 配置值 vs 运行时上报值分开写：写进去但还没重启时，两个值会不一样，别让人误会保存没生效。 */}
        <Text style={styles.source} testID="model-palette-acp-configured">
          {t('chat.modelPicker.acpConfigured', { value: configuredModel || t('chat.modelUnknown') })}
        </Text>
        <TextInput
          testID="model-palette-acp-input"
          value={acpDraft}
          onChangeText={text => { setAcpPrefilled(true); setAcpDraft(text); setAcpError(null); setAcpNotice(null); }}
          placeholder={currentModel || 'claude-opus-5-5-high'}
          placeholderTextColor={colors.textMuted}
          autoCapitalize="none"
          style={styles.acpInput}
          onSubmitEditing={() => { void saveAcpModel(); }}
        />
        <ScrollView style={{ maxHeight: 196 }} contentContainerStyle={styles.acpChips} keyboardShouldPersistTaps="handled">
          {acpChoices.models.map(id => {
            const active = id === draftTrim || (!draftTrim && id === currentModel);
            return (
              <Pressable
                key={id}
                testID={`model-palette-acp-suggest-${id}`}
                accessibilityRole="button"
                onPress={() => { setAcpDraft(id); setAcpError(null); setAcpNotice(null); }}
                style={[styles.acpChip, active && { borderColor: colors.accent }]}
              >
                <Text style={[styles.acpChipText, active && { color: colors.accent }]}>{id}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
        <Pressable
          testID="model-palette-acp-save"
          accessibilityRole="button"
          accessibilityState={{ busy: acpSaving, disabled: acpSaving || effectiveBusy }}
          disabled={acpSaving || effectiveBusy}
          onPress={() => { void saveAcpModel(); }}
          {...(Platform.OS === 'web' ? { 'aria-disabled': acpSaving || effectiveBusy } as object : {})}
          style={[styles.acpSave, (acpSaving || effectiveBusy) && { opacity: 0.55 }]}
        >
          <Text style={styles.acpSaveText}>{acpSaving ? t('chat.modelPicker.acpSaving') : t('chat.modelPicker.acpSave')}</Text>
        </Pressable>
        {acpError ? (
          <View style={styles.errorBox} testID="model-palette-acp-error">
            <Text style={styles.errorText}>{acpError}</Text>
          </View>
        ) : null}
        {acpNotice ? <Text style={styles.notice} testID="model-palette-acp-notice">{acpNotice}</Text> : null}
      </PaletteSurface>
    );
  }

  if (codexRuntime) {
    const codexHotCapable = config?.codex_hot_config_capable === true || node.codex_hot_config_capable === true;
    const codexAvailability = modelControlAvailability(config ?? null, { hotModel: codexHotCapable });
    const configuredModel = (config?.model ?? '').trim();
    const activeCodexModel = (configuredModel || currentModel || '').trim();
    const activeCodexEffort = normalizeCodexReasoningEffort(config?.flags?.modelReasoningEffort);
    const cachedCodex = getScopedRuntimeModelsCache(runtimeModelsScope);
    const liveReportedModels = config?.codex_models ?? node.codex_models;
    const reportedModels = liveReportedModels?.length ? liveReportedModels : cachedCodex?.models;
    const reportedEfforts = config?.codex_model_efforts ?? node.codex_model_efforts ?? cachedCodex?.efforts;
    const allModels = codexModelChoices(reportedModels, activeCodexModel);
    const q = query.trim().toLowerCase();
    const filteredModels = q ? allModels.filter(m => m.toLowerCase().includes(q)) : allModels;
    const effortChoices = codexEffortsForModel(activeCodexModel, reportedEfforts, activeCodexEffort);

    const saveCodexPatch = async (
      patch: { model?: string; flags?: { modelReasoningEffort: CodexReasoningEffort } },
      label: string,
    ) => {
      if (!node || acpSaving) return;
      setAcpSaving(true);
      setAcpError(null);
      setAcpNotice(null);
      try {
        let activeConfig = config ?? null;
        if (!activeConfig) {
          activeConfig = await fetchNodeConfig(cfgRef.current, node.node_id).catch(() => null);
          if (activeConfig) { setConfig(activeConfig); readbackRef.current(activeConfig); }
        }
        if (!activeConfig) {
          setAcpError(t('chat.modelPicker.noConfig'));
          return;
        }
        const res = await updateNodeConfig(cfgRef.current, {
          nodeId: node.node_id,
          baseRevision: activeConfig.config_revision,
          patch,
        });
        if (!res.ok) {
          if (res.conflict) {
            await reloadConfig();
            setAcpError(t('chat.modelPicker.conflict'));
            return;
          }
          setAcpError(t('chat.modelPicker.failed', { message: res.error }));
          return;
        }
        const effectiveApplyMode = res.apply_mode ?? (codexHotCapable ? 'hot' : 'restart');
        const expectHot = effectiveApplyMode === 'hot';
        const pollDelays = expectHot ? [300, 600, 900] : [200];
        let after: NodeConfigRead | null = null;
        for (let i = 0; i < pollDelays.length; i += 1) {
          await new Promise(resolve => setTimeout(resolve, pollDelays[i]));
          after = await fetchNodeConfig(cfgRef.current, node.node_id).catch(() => null);
          if (after && after.config_revision > activeConfig.config_revision) break;
        }
        if (after) {
          setConfig(after);
          readbackRef.current(after);
        }
        setAcpDraft('');
        setAcpNotice(expectHot
          ? t('chat.modelPicker.codexHotApplied', { value: label })
          : t('chat.modelPicker.codexRestartApplied', { value: label }));
      } catch (e: unknown) {
        const errMsg = isAbortOrCancelError(e) ? friendlyNetworkErrorText(e) : (e instanceof Error ? e.message : String(e));
        setAcpError(t('chat.modelPicker.failed', { message: errMsg }));
      } finally {
        setAcpSaving(false);
      }
    };

    return (
      <View style={styles.card} testID="composer-model-sheet">
        <View style={styles.searchBar} testID="model-palette-codex">
          <Ionicons name="search-outline" size={16} color={colors.textMuted} />
          <TextInput
            testID="model-palette-codex-search"
            value={query}
            onChangeText={setQuery}
            placeholder={t('chat.modelPicker.codexSearch')}
            placeholderTextColor={colors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.searchInput}
          />
          <Pressable
            testID="model-palette-close"
            accessibilityRole="button"
            accessibilityLabel={t('chat.modelPicker.close')}
            hitSlop={8}
            onPress={() => closeRef.current()}
            style={{ marginLeft: 4, padding: 2 }}
          >
            <Ionicons name="close" size={18} color={colors.textMuted} />
          </Pressable>
        </View>

        {acpSaving ? (
          <View style={styles.statusRow} testID="model-palette-busy">
            <ActivityIndicator size="small" color={colors.accent} />
            <Text style={styles.statusText}>{t('chat.modelPicker.switching')}</Text>
          </View>
        ) : null}

        <ScrollView
          style={{ maxHeight: Math.min(listMax, 220) }}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          showsVerticalScrollIndicator
          testID="model-palette-codex-list"
        >
          {filteredModels.length === 0 ? (
            <Text style={styles.source} testID="model-palette-codex-empty">
              {allModels.length === 0 ? t('chat.modelPicker.codexEmptyCatalog') : t('chat.modelPicker.codexNoMatch')}
            </Text>
          ) : filteredModels.map(id => {
            const active = id === activeCodexModel;
            return (
              <Pressable
                key={id}
                testID={`model-palette-codex-model-${id}`}
                accessibilityRole="button"
                accessibilityState={{ selected: active, disabled: acpSaving || !codexAvailability.enabled }}
                disabled={acpSaving || !codexAvailability.enabled}
                onPress={() => { if (!active) void saveCodexPatch({ model: id }, id); }}
                style={({ pressed }) => [
                  styles.row,
                  active && styles.rowCurrent,
                  pressed && { opacity: 0.7 },
                ]}
              >
                <Text style={styles.rowLabel} numberOfLines={1}>{id}</Text>
                {active ? <Ionicons name="checkmark" size={18} color={colors.accent} testID={`model-palette-check-${id}`} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>

        <View style={{ paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.xs, gap: spacing.xs }} testID="model-palette-codex-effort">
          <Text style={[styles.source, { paddingHorizontal: 0, paddingVertical: 0 }]}>
            {t('chat.modelPicker.codexEffortTitle', { value: CODEX_REASONING_EFFORT_LABELS[activeCodexEffort] })}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
            {effortChoices.map(effort => {
              const active = effort === activeCodexEffort;
              return (
                <Pressable
                  key={effort}
                  testID={`model-palette-codex-effort-${effort}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active, disabled: acpSaving || !codexAvailability.enabled }}
                  disabled={acpSaving || !codexAvailability.enabled}
                  onPress={() => {
                    if (!active) {
                      void saveCodexPatch(
                        { flags: { modelReasoningEffort: effort } },
                        t('chat.modelPicker.codexEffortLabel', { value: CODEX_REASONING_EFFORT_LABELS[effort] }),
                      );
                    }
                  }}
                  style={[styles.acpChip, active && { borderColor: colors.accent, backgroundColor: colors.tonalBg }]}
                >
                  <Text style={[styles.acpChipText, active && { color: colors.accent }]}>
                    {CODEX_REASONING_EFFORT_LABELS[effort]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <Text style={styles.source} testID="model-palette-source">
          {`${reportedModels?.length ? t('chat.modelPicker.codexSourceReported', { count: reportedModels.length }) : t('chat.modelPicker.codexSourceWaiting')} · ${codexHotCapable ? t('chat.modelPicker.codexModeHot') : t('chat.modelPicker.codexModeRestart')}`}
        </Text>
        {!codexAvailability.enabled ? (
          <Text style={styles.source} testID="model-palette-codex-unavailable">{codexAvailability.hint}</Text>
        ) : null}
        {acpError ? (
          <View style={styles.errorBox} testID="model-palette-acp-error">
            <Text style={styles.errorText}>{acpError}</Text>
          </View>
        ) : null}
        {acpNotice ? <Text style={styles.notice} testID="model-palette-acp-notice">{acpNotice}</Text> : null}
      </View>
    );
  }

  if (knownNonV2) {
    return (
      <PaletteSurface {...surfaceProps} testID="composer-model-sheet">
        <View style={styles.searchBar} testID="model-palette-readonly">
          <Ionicons name="cube-outline" size={16} color={colors.textMuted} />
          <Text style={styles.searchInput} numberOfLines={1} testID="model-palette-readonly-model">
            {currentModel || t('chat.modelUnknown')}
          </Text>
          <Pressable
            testID="model-palette-close"
            accessibilityRole="button"
            accessibilityLabel={t('chat.modelPicker.close')}
            onPress={() => closeRef.current()}
            style={styles.closeButton}
          >
            <Ionicons name="close" size={20} color={colors.textSecondary} />
          </Pressable>
        </View>
        <Text style={styles.source} testID="model-palette-readonly-note">
          {t('chat.modelPicker.runtimeReadOnly', { runtime: node.runtime || t('chat.modelUnknown') })}
        </Text>
      </PaletteSurface>
    );
  }

  const hasMoreSettings = (view.status === 'ready' && view.catalogTotal > 0) || (v2 && !!node) || showAgentSection;

  return (
    <PaletteSurface {...surfaceProps} testID="composer-model-sheet">
      <View style={[styles.paletteHeader, !desktop && styles.mobilePadX]}>
        <Text style={styles.paletteTitle} testID="model-palette-title">{t('chat.modelPicker.title')}</Text>
        <Pressable
          testID="model-palette-close"
          accessibilityRole="button"
          accessibilityLabel={t('chat.modelPicker.close')}
          onPress={() => closeRef.current()}
          style={({ pressed, hovered }: any) => [
            styles.closeButton,
            hovered && { backgroundColor: colors.rowHover },
            pressed && { opacity: 0.7 },
          ]}
        >
          <Ionicons name="close" size={20} color={colors.textSecondary} />
        </Pressable>
      </View>

      <View style={[styles.searchBar, !desktop && styles.mobileSearchBar]}>
        <Ionicons name="search-outline" size={16} color={colors.textSecondary} />
        <TextInput
          testID="model-palette-search"
          value={query}
          onChangeText={setQuery}
          placeholder={t('chat.modelPicker.search')}
          placeholderTextColor={colors.textSecondary}
          accessibilityLabel={t('chat.modelPicker.searchLabel')}
          style={[styles.searchInput, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus={desktop}
        />
        {query ? (
          <Pressable
            testID="model-palette-search-clear"
            accessibilityRole="button"
            accessibilityLabel={t('chat.modelPicker.close')}
            onPress={() => setQuery('')}
            style={styles.searchClearButton}
          >
            <Ionicons name="close-circle" size={16} color={colors.textSecondary} />
          </Pressable>
        ) : null}
      </View>

      {unconfirmedLocked ? (
        <View style={[styles.unconfirmedBanner, !desktop && styles.mobilePadX]} testID="model-palette-unconfirmed">
          <Text style={styles.unconfirmedText}>{t('chat.variantStatus.unconfirmedShort')}</Text>
          {onRefreshUnconfirmed ? (
            <Pressable
              testID="model-palette-refresh"
              accessibilityRole="button"
              accessibilityLabel={t('chat.variantStatus.refresh')}
              onPress={onRefreshUnconfirmed}
              style={({ pressed, hovered }: any) => [
                styles.unconfirmedRefreshBtn,
                hovered && { backgroundColor: colors.rowHover },
                pressed && { opacity: 0.7 },
              ]}
            >
              <Text style={[styles.unconfirmedRefreshText, { color: checkColor }]}>{t('chat.variantStatus.refresh')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : effectiveBusy ? (
        <View style={[styles.statusRow, !desktop && styles.mobilePadX]} testID="model-palette-busy">
          <ActivityIndicator size="small" color={checkColor} />
          <Text style={styles.statusText}>{t('chat.modelPicker.switching')}</Text>
        </View>
      ) : null}

      {view.status === 'error' ? (
        <View style={[styles.errorBox, !desktop && styles.mobilePadX]} testID="model-palette-error">
          <Text style={styles.errorText}>{view.errorText}</Text>
          <Pressable
            testID="model-palette-retry"
            accessibilityRole="button"
            onPress={() => {
              if (targetError && onRetryTarget) onRetryTarget();
              else setCatalogAttempt(n => n + 1);
            }}
            style={styles.retryButton}
          >
            <Text style={styles.retryLabel}>{t('chat.modelPicker.retry')}</Text>
          </Pressable>
        </View>
      ) : view.status === 'loading' ? (
        <View style={[styles.statusRow, !desktop && styles.mobilePadX]} testID="model-palette-loading">
          <ActivityIndicator size="small" color={colors.textSecondary} />
          <Text style={styles.statusText}>
            {loadingSlow ? t('chat.modelPicker.loadingSlow', { s: String(loadingRemainingSec) }) : t('chat.modelPicker.loading')}
          </Text>
        </View>
      ) : view.total === 0 ? (
        <View style={[styles.emptyBox, !desktop && styles.mobilePadX]} testID="model-palette-empty">
          <Text style={styles.emptyTitle}>
            {view.catalogTotal === 0 ? t('chat.modelPicker.catalogEmpty') : t('chat.modelPicker.empty')}
          </Text>
          {view.catalogTotal === 0 ? null : <Text style={styles.emptyHint}>{t('chat.modelPicker.emptyHint')}</Text>}
        </View>
      ) : (
        <ScrollView
          style={desktop ? { maxHeight: listMax } : styles.mobileListScroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator
          testID="model-palette-list"
        >
          {view.groups.map(group => (
            <View key={group.provider} style={styles.group}>
              <View style={[styles.groupHeader, !desktop && styles.mobileGroupHeader]}>
                <Text style={styles.groupName} numberOfLines={1} testID={`model-palette-group-${group.provider}`}>{group.provider}</Text>
                <Text style={styles.groupCount} testID={`model-palette-group-count-${group.provider}`}>{group.count}</Text>
              </View>
              {group.rows.map(row => (
                <Pressable
                  key={row.key}
                  testID={`model-palette-row-${row.key}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: row.current, disabled: effectiveBusy }}
                  accessibilityLabel={t('chat.modelPicker.modelA11y', { value: row.key })}
                  disabled={effectiveBusy}
                  onPress={() => void applyModel(row)}
                  {...(Platform.OS === 'web' ? { 'aria-selected': row.current, 'aria-disabled': effectiveBusy } as object : {})}
                  style={({ pressed, hovered }: any) => [
                    styles.row,
                    !desktop && styles.mobileRow,
                    row.current && styles.rowCurrent,
                    !row.current && hovered && { backgroundColor: colors.rowHover },
                    effectiveBusy && { opacity: 0.6 },
                    pressed && !effectiveBusy && { opacity: 0.7 },
                  ]}
                >
                  <View style={styles.rowTextCol}>
                    <Text style={styles.rowLabel} numberOfLines={1}>{row.id}</Text>
                    <Text style={styles.rowFullId} numberOfLines={1}>{row.key}</Text>
                  </View>
                  <View style={styles.rowCheckSlot}>
                    {row.current ? (
                      <Ionicons name="checkmark" size={18} color={checkColor} testID={`model-palette-check-${row.key}`} />
                    ) : null}
                  </View>
                </Pressable>
              ))}
            </View>
          ))}
        </ScrollView>
      )}

      {notice ? <Text style={[styles.notice, !desktop && styles.mobilePadX]} testID="model-palette-applied">{notice}</Text> : null}

      {hasMoreSettings ? (
        <View style={[styles.moreSection, !desktop && styles.mobileFooterWrap]}>
          <Pressable
            testID="model-palette-more-toggle"
            accessibilityRole="button"
            accessibilityState={{ expanded: moreOpen }}
            onPress={() => setMoreOpen(v => !v)}
            style={({ pressed, hovered }: any) => [
              styles.moreToggle,
              hovered && { backgroundColor: colors.rowHover },
              pressed && { opacity: 0.7 },
            ]}
          >
            <Text style={styles.moreToggleText}>{t('chat.modelPicker.moreSettings')}</Text>
            <Ionicons name={moreOpen ? 'chevron-up' : 'chevron-down'} size={15} color={colors.textSecondary} />
          </Pressable>

          {moreOpen ? (
            <View style={styles.moreBody} testID="model-palette-more-body">
              {view.status === 'ready' && view.catalogTotal > 0 ? (
                <Text style={styles.source} testID="model-palette-source">{catalogNote ?? t('chat.modelPicker.catalogSource')}</Text>
              ) : null}

              {v2 && node ? (
                <Pressable
                  testID="model-palette-opencode-provider"
                  accessibilityRole="button"
                  onPress={() => setProviderModalOpen(true)}
                  style={({ pressed, hovered }: any) => [
                    styles.providerShortcut,
                    hovered && { backgroundColor: colors.rowHover },
                    pressed && { opacity: 0.75 },
                  ]}
                >
                  <Ionicons name="key-outline" size={14} color={checkColor} />
                  <Text style={[styles.providerShortcutText, { color: checkColor }]}>{t('opencodeV2.provider.openFromPalette')}</Text>
                  <Ionicons name="chevron-forward" size={14} color={colors.textSecondary} style={{ marginLeft: 'auto' }} />
                </Pressable>
              ) : null}

              {showAgentSection ? (
                <View testID="composer-agent-section" style={styles.variantRow}>
                  <Text style={styles.variantTitle}>{t('composerAgent.title')}</Text>
                  {currentAgent === undefined ? <Text testID="composer-agent-unknown" style={styles.variantNote}>{t('composerAgent.unknown')}</Text> : null}
                  {!agentWritable ? (
                    <Text testID="composer-agent-readonly" style={styles.variantNote}>{t('composerAgent.readOnly', { value: currentAgent ?? t('composerAgent.unknownShort') })}</Text>
                  ) : null}
                  {agentWritable ? <View style={styles.agentChips} testID="composer-agent-list"
                    {...(Platform.OS === 'web' ? { onKeyDown: (event: { key: string; preventDefault: () => void }) => {
                      if (event.key === 'Escape') { event.preventDefault(); closeRef.current(); return; }
                      if (effectiveBusy) return;
                      if (event.key === 'Enter') { event.preventDefault(); if (activeAgent) void applyAgent(activeAgent); return; }
                      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
                      event.preventDefault();
                      const index = agents.indexOf(activeAgent ?? config?.agent ?? '');
                      const next = agents[(index + (event.key === 'ArrowDown' ? 1 : -1) + agents.length) % agents.length];
                      setActiveAgent(next);
                      if (typeof document !== 'undefined') {
                        const el = document.querySelector<HTMLElement>(`[data-testid="composer-agent-row-${encodeURIComponent(next)}"]`);
                        el?.focus(); el?.scrollIntoView({ block: 'nearest' });
                      }
                    } } : {})}>
                    {agents.map(agent => <Pressable key={agent} testID={`composer-agent-row-${encodeURIComponent(agent)}`} accessibilityRole="button"
                      accessibilityLabel={agent} accessibilityState={{ selected: config?.agent === agent, disabled: effectiveBusy }} disabled={effectiveBusy}
                      onFocus={() => setActiveAgent(agent)} onPress={() => void applyAgent(agent)}
                      style={[styles.variantChip, styles.agentChip, config?.agent === agent && styles.variantChipOn, activeAgent === agent && config?.agent !== agent && styles.rowCurrent]}>
                      <Text style={[styles.variantChipText, config?.agent === agent && { color: checkColor }]} numberOfLines={1}>{agent}</Text>
                      {config?.agent === agent ? <Ionicons testID={`composer-agent-check-${encodeURIComponent(agent)}`} name="checkmark" size={12} color={checkColor} /> : null}
                    </Pressable>)}
                  </View> : null}
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}

      {modelSwitchUnsupported ? (
        <View style={[styles.errorBox, !desktop && styles.mobilePadX]} testID="model-palette-switch-unsupported">
          <Text style={styles.errorText}>{t('chat.modelPicker.switchUnsupported')}</Text>
          {onOpenModelSettings ? (
            <Pressable accessibilityRole="button" onPress={onOpenModelSettings} testID="model-palette-open-model-settings">
              <Text style={styles.statusText}>{t('chat.modelPicker.openModelSettings')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {errorText ? (
        <View style={[styles.errorBox, !desktop && styles.mobilePadX]} testID="model-palette-action-error">
          <Text style={styles.errorText}>{errorText}</Text>
          {errorDetail ? <Text style={styles.errorDetail} testID="model-palette-error-detail">{errorDetail}</Text> : null}
        </View>
      ) : null}

      {v2 && node ? (
        <OpenCodeV2ProviderModal
          visible={providerModalOpen}
          cfg={cfg}
          node={node}
          onClose={() => setProviderModalOpen(false)}
          onCatalogChanged={snap => {
            if (snap) {
              if (catalogCacheScope) setScopedCatalogCache(catalogCacheScope, snap, { note: null });
              setCatalogNote(null);
              setCatalog({ snapshot: snap, loading: false, error: null });
            } else if (catalogCacheScope) {
              clearScopedCatalogCache(catalogCacheScope);
            }
            setCatalogAttempt(n => n + 1);
            onProviderChanged?.();
          }}
        />
      ) : null}
    </PaletteSurface>
  );
}

const makeStyles = () => ({
  mobileModalRoot: {
    flex: 1,
    justifyContent: 'flex-end' as const,
  },
  mobileBackdrop: {
    flex: 1,
  },
  mobileSheet: {
    width: '100%' as const,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    backgroundColor: colors.floatingBg,
    borderTopWidth: 1,
    borderColor: colors.floatingBorder === 'transparent' ? colors.border : colors.floatingBorder,
    paddingTop: 12,
    overflow: 'hidden' as const,
    ...elevated('floating'),
  },
  mobilePadX: {
    paddingHorizontal: 16,
  },
  mobileSearchBar: {
    marginHorizontal: 16,
    marginBottom: 4,
  },
  mobileListScroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  mobileGroupHeader: {
    paddingHorizontal: 16,
  },
  mobileFooterWrap: {
    paddingHorizontal: 16,
  },
  card: {
    width: '100%' as const,
    maxWidth: 560,
    alignSelf: 'center' as const,
    padding: 10,
    borderRadius: radius.surface,
    backgroundColor: colors.floatingBg,
    borderWidth: 1,
    borderColor: colors.floatingBorder === 'transparent' ? colors.border : colors.floatingBorder,
    elevation: 12,
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
  },
  paletteHeader: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    minHeight: 44,
    paddingLeft: 6,
    marginBottom: 4,
  },
  paletteTitle: { fontSize: ds(15), lineHeight: 20, fontWeight: '600' as const, color: colors.text },
  closeButton: { width: 44, height: 44, borderRadius: radius.item, alignItems: 'center' as const, justifyContent: 'center' as const },
  searchClearButton: { width: 32, height: 32, alignItems: 'center' as const, justifyContent: 'center' as const },
  searchBar: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 8,
    height: 40,
    paddingHorizontal: 10,
    borderRadius: radius.control,
    backgroundColor: colors.subtleFill,
  },
  searchInput: { flex: 1, fontSize: ds(13), color: colors.text, paddingVertical: 0 },
  statusRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, padding: 12 },
  statusText: { fontSize: ds(12), color: colors.textMuted },
  unconfirmedBanner: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginTop: 6,
    borderRadius: radius.item,
    backgroundColor: colors.subtleFill,
  },
  unconfirmedText: { flex: 1, fontSize: ds(13), lineHeight: 18, color: colors.textSecondary },
  unconfirmedRefreshBtn: { minHeight: 36, paddingHorizontal: 10, borderRadius: radius.item, justifyContent: 'center' as const },
  unconfirmedRefreshText: { fontSize: ds(13), lineHeight: 18, fontWeight: '600' as const },
  // ACP runtime：输入框 + 候选 chip + 保存。
  acpInput: { marginHorizontal: 10, marginTop: 8, fontSize: ds(13), color: colors.text, borderWidth: 1, borderColor: colors.border, borderRadius: radius.control, paddingHorizontal: 10, paddingVertical: 8 },
  acpChips: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 6, paddingHorizontal: 10, paddingTop: 8 },
  acpChip: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: radius.item, backgroundColor: colors.inputBg },
  acpChipText: { fontSize: ds(11), color: colors.textMuted },
  acpSave: { marginHorizontal: 10, marginTop: 10, marginBottom: 10, paddingVertical: 9, borderRadius: radius.control, backgroundColor: colors.accent, alignItems: 'center' as const },
  acpSaveText: { fontSize: ds(13), color: '#fff', fontWeight: '600' as const },
  agyCustomSection: { marginTop: 4, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 4 },
  agyCustomBody: { paddingBottom: 2 },
  agyCustomWarn: { fontSize: ds(11), color: colors.failed, paddingHorizontal: 10, paddingTop: 4, lineHeight: 16 },
  // #4976 —— 错误终态给一个明确的「重试」，别只留一段红字。
  retryButton: { alignSelf: 'flex-start' as const, marginTop: 8, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.item, backgroundColor: colors.inputBg },
  retryLabel: { fontSize: ds(12), color: colors.accent },
  group: { paddingTop: 8 },
  groupHeader: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, paddingHorizontal: 10, paddingVertical: 4 },
  groupName: { fontSize: ds(12), color: colors.textSecondary, maxWidth: '80%' as const },
  groupCount: { fontSize: ds(12), color: colors.textSecondary },
  row: {
    minHeight: 44,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  desktopRow: {
    borderRadius: radius.item,
  },
  mobileRow: {
    minHeight: 48,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  rowCurrent: { backgroundColor: colors.railActiveBg },
  rowTextCol: { flex: 1, minWidth: 0, gap: 2 },
  rowLabel: { fontSize: ds(15), lineHeight: 20, fontWeight: '500' as const, color: colors.text },
  rowFullId: { fontSize: ds(12), lineHeight: 16, color: colors.textSecondary },
  rowCheckSlot: { width: 24, alignItems: 'center' as const, justifyContent: 'center' as const, flexShrink: 0 },
  moreSection: { marginTop: 6, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 4 },
  moreToggle: {
    minHeight: 44,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    paddingHorizontal: 10,
    borderRadius: radius.item,
  },
  moreToggleText: { fontSize: ds(13), lineHeight: 18, fontWeight: '500' as const, color: colors.textSecondary },
  moreBody: { paddingBottom: 4 },
  emptyBox: { paddingHorizontal: 12, paddingVertical: 18, gap: 6 },
  emptyTitle: { fontSize: ds(13), color: colors.text },
  emptyHint: { fontSize: ds(12), color: colors.textMuted, lineHeight: 18 },
  source: { fontSize: ds(11), color: colors.textMuted, paddingHorizontal: 10, paddingTop: 8, paddingBottom: 2 },
  providerShortcut: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 6,
    marginHorizontal: 10,
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: radius.control,
    backgroundColor: colors.subtleFill,
  },
  providerShortcutText: { fontSize: ds(12), fontWeight: '600' as const, color: colors.accent },
  variantRow: { flexDirection: 'row' as const, alignItems: 'center' as const, flexWrap: 'wrap' as const, gap: 6, paddingHorizontal: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.border, marginTop: 6 },
  variantTitle: { fontSize: ds(11), color: colors.textMuted, marginRight: 2 },
  variantChip: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border },
  variantChipOn: { borderColor: colors.accent },
  variantChipText: { fontSize: ds(11), color: colors.text },
  variantClear: { fontSize: ds(11), color: colors.textMuted },
  variantNote: { fontSize: ds(11), color: colors.textMuted, flexShrink: 1 },
  agentChips: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 6, width: '100%' as const, paddingTop: 2 },
  agentChip: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 4 },
  errorBox: { marginTop: 8, paddingHorizontal: 10, paddingVertical: 8, borderRadius: radius.item, backgroundColor: colors.inputBg, gap: 4 },
  errorText: { fontSize: ds(12), color: colors.failed, lineHeight: 18 },
  errorDetail: { fontSize: ds(11), color: colors.textMuted, lineHeight: 16 },
  notice: { fontSize: ds(11), color: colors.running, paddingHorizontal: 10, paddingTop: 6 },
});
