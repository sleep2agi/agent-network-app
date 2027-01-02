// Per-node detail screen — issue #8 row 4 (V1 health card only).
//
// SCOPE (per 通信龙 71ee862d + d349e514 V1 decision):
//   Health card: alias + status chip + updated_at + current task preview +
//   team + server + avatar. V2 progressively adds masked config facts and
//   lifecycle controls when GET /api/nodes supplies an authoritative node_id.
//   Session-only aliases remain read-only. Logs stay in the Server workspace.
//
// TASK vs NODE distinction (author-厘清 → 通信龙 5a8783bd 认为镜像镜镜):
//   task = one dispatched task's status/result/reply
//     (that's demo马's TaskDetailScreen in row 5 — NOT this file)
//   node = one agent's health/config/log stream
//     (that's this file for the health slice; config = V2, log = row 6)
//
// HARD REQUIREMENTS from dispatch (do NOT change without lead sign):
//   1. Avatar: use src/lib/avatars.ts (djb2 pool). Do NOT roll own hash —
//      the h*31 in AliasAvatar is the letter-pill color palette, a
//      DIFFERENT hash from the pool pick (author corrected lead on this
//      once already; the memo-vs-source hash confusion is the exact
//      trap this file avoids by delegating to AliasAvatar).
//   2. Styles: `import { styles } from './app-styles'` — do NOT
//      destructure, do NOT copy. See app-styles.ts header comment
//      explaining ES-module live binding: styles is `export let`,
//      onThemeChange reassigns the whole object, importers get the new
//      one via live binding. Any local copy freezes on first paint's
//      colors — screen "works but wrong color" after theme switch,
//      undetectable in a single screen review.
//   3. Three visible states — loading, empty (session not found in
//      fleet), error (fetch failed) — separated on screen, not merged
//      into a blank canvas.
//
// ENTRY: the agent row menu's 「节点详情」 (long-press on touch, right-click on
//   desktop — AgentRowMenu.tsx; before 2026-09-26 long-press opened this
//   directly). Existing tap → chat is a high-frequency path, preserved unchanged.
//
// WIRING: App.tsx adds one route case + one prop. Coordinated with
//   demo马's Tasks tab that also touches App.tsx (lead-mediated order:
//   this PR lands first, demo马 wires after).
//
// V1 uses ONLY `Session` fields already exposed by fetchStatus
// (alias / status / agent / task / server / updated_at). No new API
// fetcher. If the alias vanishes from the fleet between refreshes, we
// render "empty" not "error" — the caller (App.tsx router) can offer a
// back navigation. Missing field values render "—" so the user can tell
// "field absent" apart from "screen broken" (lead 71ee862d
// verification bullet).

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { machineAliasLabel } from './machine-alias';
import { machineAliasFor, subscribeMachineAliases } from './machine-alias-store';
import ModalKeyboardAvoider from './ModalKeyboardAvoider';
import NodeAdoptionControls from './NodeAdoptionControls';
import { versionPairHint } from './node-version-pair';
import NodeControlCard from './NodeControlCard';
import { NodeMcpHealthCard } from './NodeMcpHealthCard';
import { buildNodeMcpPanelView, type NodeConfigLoadState } from './node-mcp-health-model';
import {
  buildNodeMcpEditDraft,
  executeNodeMcpConfigSave,
  resolveNodeMcpEditAvailability,
  type NodeMcpEditPlan,
} from './node-mcp-config-edit-model';
import './i18n-node-mcp';
import NodeSessionControl from './NodeSessionControl';
import { sessionControlTarget } from './node-session-control';
import { nodeControlView } from './node-control-access';
import { nodeCreatorBadge } from './node-lineage';
import { APP_VERSION } from './version';
import { t } from './i18n';
import { useTranslation } from './i18n-react';
import './i18n-settings';
import './i18n-schedules';
import { useShowModelInfo } from './model-display-prefs';
import './i18n-backend-pending';
import { adoptionError, isAdopted } from './node-adoption';
import { layoutGeneration, releaseOnUnmount, takeHandoff } from './layout-handoff';
import { takeNodeSectionRequest } from './node-section-request';
import { ActivityIndicator, BackHandler, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StatusBar, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text, TextInput } from './ui-text';
import MachineAliasCard from './MachineAliasCard';
import RulesDiscardDialog from './RulesDiscardDialog';
import { Ionicons } from './icons';

import AliasAvatar from './AliasAvatar';
import DegradedBadge from './DegradedBadge';
import { nodeDegraded } from './node-degraded';
import { nodeDirectoryDenied } from './api';
import AvatarEditSection, { AvatarCamera, NodeAvatarDialog, useNodeAvatarEditor } from './AvatarEditSection';
import * as Clipboard from 'expo-clipboard';
import { fetchOrg } from './org-api';
import NodeDescriptionCard from './NodeDescriptionCard';
import { NodeOverviewTable, NodeTaskShortcut } from './NodeOverviewTable';
import PromptPendingCard from './PromptPendingCard';
import { promptPendingFromNode } from './prompt-pending';
import { useEdgeSwipeBackOverride } from './edge-swipe-back-store';
import { fetchHostSupervisors, fetchHubNode, fetchHubNodes, fetchNodeConfig, fetchNodeLifecycleRequest, fetchNodeStatus, peekCachedHubNode, peekCachedHubNodeNames, peekCachedSession, putNodePeerAllowlist, putNodePermissionMode, runNodeLifecycleAction, updateNodeConfig, type HostSupervisorDaemon, type HubConfig, type HubNode, type NodeConfigRead, type NodeLifecycleAction, type Session } from './api';
import { styles } from './app-styles';
import { colors, mixHex, onThemeChange, radius, spacing, statusColor, themeMode, type as typeScale, weight } from './theme';
import { popoutHeaderChrome, type PopoutChrome } from './window-shell';
import { ds } from './ui-scale';
import { formatTime } from './time';
import { usePoll } from './usePoll';
import NodeTasksSection from './NodeTasksSection';
import { ParallelSettingsEntry } from './ParallelSessions';
import NodeInboxSection from './NodeInboxSection';
import { readSessionInboxPending } from './node-inbox';
import { nodeActionVisual, type NodeActionTone } from './node-action-visual';
import { nodeInfoFacts, type NodeInfoFact,
  opencodeFlagsOf,
  generationOf,
} from './node-info';
import { nodeIdentityNotice, taskSectionTitle } from './node-identity';
import NodeRulesSection from './NodeRulesSection';
import { rulesFileTarget } from './node-rules';
import NodeModelSection from './NodeModelSection';
import { resolveNodeHotConfig } from './node-hot-config';
import AgyLoginCard, { useAgyLoginDialog } from './AgyLoginCard';
import { agyAccountView } from './agy-account';
import { normalizeAgyLoginState } from './chat-info-model';
import AgyQuotaCard, { AgyQuotaSummaryPill } from './AgyQuotaCard';
import CodexLoginCard, { CodexLoginModal } from './CodexLoginCard';
import { extractCodexLoginProjection } from './codex-login-api';
import CodexQuotaCard, { CodexQuotaSummaryPill } from './CodexQuotaCard';
import { extractCodexQuota, pickAccessibleColor } from './codex-quota-model';
import CodexModelSourcePicker, {
  CodexModelSourceRowCard,
  useCodexQuotaClock,
  useCodexSourceAuth,
  useCodexSourceSwitchState,
} from './CodexModelSourcePicker';
import {
  cacheOfficialCodexModels,
  codexModelSourceScopeKey,
  evaluateCodexQuotaFallback,
  executeCodexModelSourceSwitch,
  extractCodexModelSourceProjection,
  getCachedOfficialCodexModels,
  isCodexSourceWriteLocked,
  isOfficialCodexQuotaExhausted,
  reconcileCodexSourceSnapshot,
  refreshCodexModelSourceSwitch,
  resolveConfirmedCodexDisplay,
  sanitizeCodexModelSource,
} from './codex-model-source';
import GrokLoginCard, { GrokLoginModal } from './GrokLoginCard';
import { extractGrokLoginProjection } from './grok-login-api';
import GrokQuotaCard, { GrokQuotaSummaryPill } from './GrokQuotaCard';
import { extractGrokQuota } from './grok-quota-model';
import NodeWorktreeCard, { DeleteNodeWorktreeCheckbox } from './NodeWorktreeCard';
import { describeGitWorktreeError, extractWorktreeMetadata } from './git-worktree';
import TokenUsageCard, { TokenUsageBadge } from './TokenUsageCard';
import { extractAgyQuota, formatAgyQuotaHeaderSummary, isAgyRuntime, pickFresherAgyQuota } from './agy-quota-model';
import { extractOpencodeUsage, formatTokenUsageBadge, resolveSessionTokenUsage } from './token-usage-model';
import { useTokenUsageIndex } from './token-usage-store';
import NodeCodexExecutionSection from './NodeCodexExecutionSection';
import NodeCodexReasoningSection from './NodeCodexReasoningSection';
import { NodeCodexProviderSection } from './CodexProviderFields';
import NodeDaemonProviderSection from './NodeDaemonProviderSection';
import { OpenCodeV2ProviderPanel } from './OpenCodeV2ProviderPanel';
import { isOpenCodeV2Node } from './opencode-v2-model-list';
import { daemonProviderNodeRuntime } from './node-provider-target';
import { isCodexRuntime } from './provider-create-options';
import NodeSkillsSection from './NodeSkillsSection';
import { envTransportHint } from './env-transport-hint';
import { parseSecretKeys } from './node-secret-keys';
import ScopedSecretsSection from './ScopedSecretsSection';
import NodeFilesSection from './NodeFilesSection';
import NodeSchedulesSection from './NodeSchedulesSection';
import NodeLogsSection from './NodeLogsSection';
import {
  canUseLocalNodeLogs,
  localNodeLogsScope,
  peekNodeIdForAlias,
  rememberNodeIdForAlias,
  resolveAuthorizedNodeIdForAlias,
  syncAuthorizedLocalNodes,
  type NodeLogSourceMode,
} from './local-node-logs';
import { logSourceBadgeLabel } from './local-node-direct';
import NodePermissionSection from './NodePermissionSection';
import { nodePermissionColors } from './node-permission-colors';
import { canShowPermissionSection } from './node-permission-model';
import { pointerUi } from './pointer-ui';
import type { ScheduleOpenRequest } from './node-schedules';
import { keyboardAvoidEnabled, useKeyboardVisible } from './keyboard-visibility';
import { useScreenKeyboardInset } from './screen-keyboard-inset';
import { filesTreeMode, nodePageColumnMaxWidth } from './node-files-tree';
import NodeDepartmentPicker from './NodeDepartmentPicker';
import {
  DEPARTMENT_ROW_TESTID,
  canEditDepartments,
  departmentDisplayLabel,
  departmentReadonlyReasonKey,
  type OrgLike,
} from './node-department-edit';
import { resolveNodeDetailScope } from './node-detail-scope';
import { NODE_PAGE_COMPACT_WIDTH, NODE_SECTIONS, desktopHeaderShowsInlineQuota, factText, formatNodeStatusLabel, leaveNeedsConfirm, modelSectionFacts, nodePageChrome, nodePageContentWidth, nodePageScrolls, overviewFactColumns, resolveActiveSection, resolveNodeDetailSurfaceColors, resolveNodeRailItemColors, splitOverviewFacts, visibleNodeSections, type NodeSection, type NodeSectionKey } from './node-page-model';
import { formatNodeIdentitySubline } from './runtime-brand';
import { NodeDetailMoreSheet, NodeSectionPickerSheet } from './NodeDetailMobileSheets';
import { useModalSafePadding } from './safe-area-runtime';
import { withBasePadding } from './modal-safe-area';
import { PANE_BACK_TEST_ID, paneShowsBack } from './pane-header';
import { elevated } from './elevation';
import { actionMessageTone, dangerActions, START_OUTCOME_MESSAGE, START_SUBMITTED_MESSAGE, START_WAIT_MS, startErrorMessage, startWatchOutcome } from './node-danger-actions';
import CloneNodeDialog, { CloneNodeButton } from './CloneNodeDialog';
import SourceForkDialog from './SourceForkDialog';
import { cloneAvailability, cloneNoticeMessage, supportsNodeSourceFork } from './node-clone';
import { isHostSupervisorNode } from './daemon-node';
import { getHubStorageSnapshot, subscribeHubStorage } from './hub-storage';
import './i18n-node-clone';

// board #694 —— 只读页(节点信息)唯一放开的两个变更:概览卡片里的重启 / 停止。删除 / 启动仍只在节点详情。
// #6369 —— readOnly「节点信息」只读视图零写操作：概览与确认弹窗均按 !readOnly 严格门控。
const POLL_MS = 10_000; // same cadence as AgentsScreen — hub-friendly, felt-live

function NodeActionButton({
  label,
  tone,
  onPress,
  disabled,
  disabledHint,
}: {
  label: string;
  tone: NodeActionTone;
  onPress: () => void;
  /** board #586 —— 置灰原因(读屏用;页面上另有一行可见文字)。 */
  disabledHint?: string;
  /** app#196 —— 置灰而不是隐藏（Vincent 定）：隐藏会让人以为功能不存在，
   *  置灰 + 底下一句说明能告诉他为什么、以及替代做法。 */
  disabled?: boolean;
}) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const visual = nodeActionVisual(colors, tone);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      accessibilityHint={disabled ? (disabledHint || '此节点不支持远程生命周期操作') : tone === 'danger' ? '需要输入节点别名再次确认' : '打开确认窗口'}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      style={({ pressed }) => [
        localStyles.actionButton,
        { borderColor: visual.borderColor, backgroundColor: visual.backgroundColor },
        !disabled && (hovered || focused) && { backgroundColor: colors.inputBg },
        !disabled && focused && { borderColor: visual.textColor },
        !disabled && pressed && localStyles.actionButtonPressed,
        disabled && { opacity: 0.35 },
      ]}
    >
      <Text style={[localStyles.actionButtonText, { color: visual.textColor }]}>{label}</Text>
    </Pressable>
  );
}

// Keep all facts on one surface. On a grid the divider starts at the second row.
function factCellStyle(columns: number, index: number) {
  return {
    width: `${100 / columns}%` as const, paddingVertical: spacing.sm,
    paddingRight: columns > 1 ? spacing.lg : 0, gap: 2,
    borderTopWidth: index >= columns ? StyleSheet.hairlineWidth : 0, borderColor: colors.border,
  };
}

/** 概览网格里的一格:小号灰色标签在上,值在下;空值显示「—」(分得清「没上报」和「坏了」)。
 *  wrap 的格子(session-id)不截成两行省略:整段留在格子里,桌面可划选,手机换行可读。 */
function FactCell({ fact, columns, index }: { fact: NodeInfoFact; columns: number; index: number }) {
  const valueColor = fact.tone === 'ok'
    ? colors.running
    : fact.tone === 'warn'
      ? colors.blocked
      : fact.tone === 'muted'
        ? colors.textMuted
        : colors.text;
  return (
    <View style={factCellStyle(columns, index)}>
      <Text style={{ color: colors.textSecondary, fontSize: typeScale.small }}>{fact.label}</Text>
      <Text
        testID={fact.testID}
        style={[
          { color: pickAccessibleColor(valueColor, colors.card, 4.5, colors.text), fontSize: typeScale.body, lineHeight: 22, fontVariant: ['tabular-nums'] },
          fact.tone === 'ok' || fact.tone === 'warn' ? { fontWeight: weight.strong } : null,
          fact.wrap ? ({ overflowWrap: 'anywhere', wordBreak: 'break-all' } as any) : null,
        ]}
        selectable
        // 0 is not "unlimited" on web / Android (line-clamp 0 hides the text). Omit the cap instead.
        {...(fact.wrap ? {} : { numberOfLines: 2 })}
      >{factText(fact.value)}</Text>
    </View>
  );
}

/** 分区标题 + 一句说明;分区之间不画框,靠留白和标题分层(0.2.85 极简语言)。
 *  action:标题行右端的一个按钮(定时任务的「＋ 新建」);标题本身的位置不因它而变。 */
function SectionTitle({ title, hint, action, badge }: { title: string; hint?: string; action?: ReactNode; badge?: string | null }) {
  return (
    <View style={{ marginBottom: spacing.md, gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexShrink: 1, minWidth: 0 }}>
          <Text style={{ color: colors.text, fontSize: typeScale.title, fontWeight: weight.strong }} testID="node-section-title">{title}</Text>
          {badge ? (
            <View testID="node-logs-source-badge" style={{ paddingHorizontal: 6, paddingVertical: 1, borderRadius: radius.sm, backgroundColor: colors.subtleFill }}>
              <Text style={{ color: colors.textMuted, fontSize: typeScale.caption, lineHeight: 15 }}>{badge}</Text>
            </View>
          ) : null}
        </View>
        {action}
      </View>
      {hint ? <Text style={{ color: colors.textMuted, fontSize: typeScale.small, lineHeight: 18 }}>{hint}</Text> : null}
    </View>
  );
}

type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready'; session: Session }
  | { kind: 'not_found' } // alias no longer in the fleet
  | { kind: 'error' };    // fetch itself failed (network / auth / server)

/** 2026-11-20 — agy 登录能力：daemon 报在 config_snapshot 里；两种投影都认（列表/详情/会话）。 */
function agyLoginCapable(node: any, session: any): boolean {
  return node?.agy_login_capable === true
    || node?.config_snapshot?.agy_login_capable === true
    || session?.agy_login_capable === true
    || session?.config_snapshot?.agy_login_capable === true;
}

/** #6176 PR 2B — 首帧同步从共享内存缓存（左侧列表/聊天页已有快照）预热节点详情，消除整页白屏转圈；后台仍静默拉取最新完整状态平滑更新。 */
export function seedNodeDetailSnapshot(cfg: HubConfig, alias: string): {
  state: LoadState;
  node: HubNode | null;
  knownNames: string[];
} {
  const cachedNode = peekCachedHubNode(cfg, { alias });
  const cachedSession = peekCachedSession(cfg, alias);
  const seedSession: Session | null = cachedSession ?? (cachedNode
    ? {
        alias: cachedNode.alias || alias,
        status: cachedNode.lifecycle_state ?? 'online',
        node_id: cachedNode.node_id,
        network_id: cfg.networkId ?? null,
        model: cachedNode.model ?? null,
        runtime: cachedNode.runtime ?? null,
        server: cachedNode.server ?? undefined,
        hostname: cachedNode.hostname ?? null,
        version: cachedNode.version ?? cachedNode.agent_node_version ?? null,
      }
    : null);
  return {
    state: seedSession ? { kind: 'ready', session: seedSession } : { kind: 'loading' },
    node: cachedNode,
    knownNames: peekCachedHubNodeNames(cfg),
  };
}

export default function NodeDetailScreen({
  cfg,
  alias,
  onBack,
  readOnly = false,
  layoutWidth,
  touch = false,
  desktop = false,
  onOpenScheduled,
  onOpenChat,
  onOpenHubProviders,
  windowChrome = null,
  initialSection = 'overview',
  highlightCodexLogin = false,
}: {
  cfg: HubConfig;
  alias: string;
  onBack: () => void;
  readOnly?: boolean;
  /** Android two-pane: the width this screen actually gets (window minus the list).
   *  Omitted everywhere else, where the window width decides as before. */
  layoutWidth?: number;
  /** Android two-pane: finger-sized section rail rows (≥ 48 dp) when the rail shows. */
  touch?: boolean;
  /** Tauri desktop workspace: the rail / sidebar / list select this page — no phone back (pane-header.ts). */
  desktop?: boolean;
  /** 「定时任务」分区:点一行 / 「＋ 新建」→ 定时任务页落在那一条 / 打开预填了这个节点的新建表单。
   *  没有(独立聊天窗口)时分区只读:行不可点,不画新建。 */
  onOpenScheduled?: (request: ScheduleOpenRequest) => void;
  /** 从组织页 / 节点详情点头像或「发消息」直接跳去与该节点聊天。 */
  onOpenChat?: (alias: string, networkId?: string) => void;
  /** #6198 — jump to Hub Global Provider management when no compatible verified providers exist. */
  onOpenHubProviders?: () => void;
  /** 打开时落在哪一节(默认概览)。一级栏「组织」点 Agent 直接落在「权限」(管理员 2026-11-15「点击 AGENT,设置不了权限」)。 */
  initialSection?: NodeSectionKey;
  /** #6138 — 从 NeedsYou 顶栏的 codex_login 告警直达时高亮聚焦 Codex 登录卡。 */
  highlightCodexLogin?: boolean;
  /** 分离聊天窗:页头兼当标题栏(window-shell.ts popoutChatChrome)。其他地方不传。 */
  windowChrome?: PopoutChrome;
}) {
  const initialSeed = useMemo(() => seedNodeDetailSnapshot(cfg, alias), [cfg.profileId, cfg.serverUrl, cfg.networkId, cfg.token, alias]);
  const [state, setState] = useState<LoadState>(() => initialSeed.state);
  const [node, setNode] = useState<HubNode | null>(() => initialSeed.node);
  const mountedSeedRef = useRef(true);
  // #6112 —— 统一派生 effectiveNetworkId / effectiveCfg / effectiveNodeId：profile 缺 networkId 或
  // /api/nodes 尚未返回节点行时兜底使用会话上的 network_id 与 node_id，贯通密钥/组织/节点列表/部门编辑。
  const readySession = state.kind === 'ready' ? state.session : null;
  const resolvedScope = useMemo(
    () => resolveNodeDetailScope({ cfg, node, session: readySession }),
    [cfg, node, readySession],
  );
  const effectiveNetworkId = resolvedScope.networkId;
  const effectiveCfg = useMemo(
    () => (effectiveNetworkId && effectiveNetworkId !== cfg.networkId ? { ...cfg, networkId: effectiveNetworkId } : cfg),
    [cfg, effectiveNetworkId],
  );
  const effectiveNodeId = resolvedScope.nodeId;
  const avatarNode = node?.alias === alias && readySession?.alias === alias &&
    (!readySession.node_id || readySession.node_id === node.node_id) ? node : null;
  const avatarEditor = useNodeAvatarEditor(effectiveCfg, alias, avatarNode, readOnly);
  const avatarTarget = avatarNode ? { cfg: effectiveCfg, node: avatarNode } : undefined;
  const tokenUsageIndex = useTokenUsageIndex(effectiveCfg, true, [
    effectiveNetworkId ?? null,
  ]);
  /** #4863 这个节点所在部门的完整路径「A / B / C」；未归属/读不到 = 「未归属」（这一行不再隐藏）。 */
  const [department, setDepartment] = useState<string | null>(null);
  const [orgTree, setOrgTree] = useState<OrgLike>(null);
  const [deptPickerOpen, setDeptPickerOpen] = useState(false);
  const agyDialog = useAgyLoginDialog(effectiveCfg, alias, effectiveNodeId);
  const [agySwitch, setAgySwitch] = useState<{ scope: object; observedAt: string } | null>(null);
  const agyScope = useMemo(() => ({}), [effectiveCfg, effectiveNodeId, alias]);
  const [codexLoginOpen, setCodexLoginOpen] = useState(false);
  const [codexSourcePickerOpen, setCodexSourcePickerOpen] = useState(false);
  const showModelInfo = useShowModelInfo();
  useEffect(() => { if (!showModelInfo) setCodexSourcePickerOpen(false); }, [showModelInfo]);
  const [codexSourcePickerFocus, setCodexSourcePickerFocus] = useState<'default' | 'alternatives'>('default');
  const codexSourceScopeKey = useMemo(
    () => (effectiveNodeId ? codexModelSourceScopeKey(effectiveCfg, effectiveNodeId) : ''),
    [effectiveCfg, effectiveNodeId],
  );
  const codexSourceSwitchState = useCodexSourceSwitchState(codexSourceScopeKey);
  const nodeCodexQuotaForClock = useMemo(
    () => extractCodexQuota(node, readySession),
    [node, readySession],
  );
  const nodeLoadRef = useRef<() => void>(() => {});
  const nodeCodexQuotaNowMs = useCodexQuotaClock(nodeCodexQuotaForClock, () => nodeLoadRef.current());
  const nodeCodexIsCodex = useMemo(
    () => extractCodexModelSourceProjection({ node, session: readySession }).isCodex,
    [node, readySession],
  );
  const nodeCodexSourceAuth = useCodexSourceAuth({
    cfg: effectiveCfg,
    nodeId: effectiveNodeId,
    enabled: nodeCodexIsCodex && !!effectiveNodeId,
    nodeViewerCan: node?.viewer_can,
    hasHubProvidersNav: Boolean(onOpenHubProviders),
  });
  useEffect(() => { setCodexLoginOpen(false); }, [alias]);
  const [grokLoginOpen, setGrokLoginOpen] = useState(false);
  useEffect(() => { setGrokLoginOpen(false); }, [cfg.profileId, cfg.serverUrl, cfg.networkId, alias]);
  const [deptNote, setDeptNote] = useState<string | null>(null);
  const [nodeListState, setNodeListState] = useState<'loading' | 'loaded' | 'failed'>(() => (initialSeed.node ? 'loaded' : 'loading'));
  const [pendingAction, setPendingAction] = useState<NodeLifecycleAction | null>(null);
  const [confirmAlias, setConfirmAlias] = useState('');
  const [removeWorktree, setRemoveWorktree] = useState(false);
  const [deleteWatch, setDeleteWatch] = useState<{ requestId: string; deadline: number } | null>(null);
  useEffect(() => { setRemoveWorktree(false); setDeleteWatch(null); }, [alias]);
  useEffect(() => {
    if (!deleteWatch) return;
    let alive = true;
    const poll = async () => {
      if (!alive) return;
      if (Date.now() >= deleteWatch.deadline) {
        setDeleteWatch(null);
        return;
      }
      try {
        const req = await fetchNodeLifecycleRequest(effectiveCfg, 'delete', deleteWatch.requestId);
        if (!alive) return;
        if (!req || req.status === 'stopped') {
          setDeleteWatch(null);
          return;
        }
        if (req.status === 'stop_failed') {
          const wtMsg = describeGitWorktreeError(req.error);
          setActionMessage(wtMsg ?? req.error ?? '删除未能完成');
          setDeleteWatch(null);
          return;
        }
      } catch {
        // 老 Hub 或临时网络抖动：静默继续直到截止时间
      }
    };
    const timer = setInterval(() => { void poll(); }, 1_500);
    void poll();
    return () => { alive = false; clearInterval(timer); };
  }, [deleteWatch, effectiveCfg]);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState('');
  // board #585 —— 提交启动后等节点上线(只看页面本来就在轮询的节点 / 会话状态,不另起轮询)。
  const [startWatch, setStartWatch] = useState<{ deadline: number; sawStarting: boolean } | null>(null);
  const [activeSection, setActiveSection] = useState<NodeSectionKey>(initialSection);
  const pageScroll = useRef<ScrollView>(null);
  const pageColumn = useRef<View>(null);
  const revealPermission = useCallback((target: View, block: 'nearest' | 'start') => {
    if (typeof HTMLElement !== 'undefined' && target instanceof HTMLElement) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block, inline: 'nearest' });
    } else if (pageColumn.current) {
      const column = pageColumn.current;
      target.measureLayout(column, (_, y) => {
        if (pageColumn.current === column) pageScroll.current?.scrollTo({ y: Math.max(0, y - (block === 'nearest' ? 56 : 0)), animated: false });
      });
    }
  }, []);
  // 「定时任务」分区标题上的「＋ 新建」:每按一次加一,NodeSchedulesSection 就地打开预填了这个节点的编辑器。
  const [scheduleCreateSeq, setScheduleCreateSeq] = useState(0);
  // Fold/unfold remounts this screen; keep the selected tab (概览/规则文件/技能/…)
  // across that remount only (see layout-handoff.ts).
  const sectionHandoffKey = `nodeSection:${readOnly ? 'info' : 'detail'}:${cfg.profileId ?? cfg.serverUrl}:${alias}`;
  const activeSectionRef = useRef(activeSection);
  activeSectionRef.current = activeSection;
  useLayoutEffect(() => {
    const mountedGeneration = layoutGeneration();
    const handed = takeHandoff<NodeSectionKey>(sectionHandoffKey);
    // 聊天信息里点的是某个分区(node-section-request.ts):优先于折叠屏交接。
    const requested = readOnly ? takeNodeSectionRequest(sectionHandoffKey) : undefined;
    if (requested || handed) {
      const next = (requested || handed)!;
      activeSectionRef.current = next;
      setActiveSection(next);
    }
    return () => releaseOnUnmount(sectionHandoffKey, activeSectionRef.current, mountedGeneration);
  }, [sectionHandoffKey]);
  const [showMoreFacts, setShowMoreFacts] = useState(false);
  // Hub #3711 —— 机器别名可能在详情页里被改（下方卡片），概览里那一行要跟着刷新。
  // 注意：这个 hook 必须和其它 hook 放在同一段（之前放在 facts 旁边，早退分支会让 hook 数量变化 → React #310）。
  const [machineAliasTick, setMachineAliasTick] = useState(0);
  useEffect(() => subscribeMachineAliases(() => setMachineAliasTick(v => v + 1)), []);
  const hubStorage = useSyncExternalStore(subscribeHubStorage, getHubStorageSnapshot, getHubStorageSnapshot);

  const [logSource, setLogSource] = useState<NodeLogSourceMode | null>(null);
  useEffect(() => { setLogSource(null); }, [alias]);

  // 规则文件草稿没保存时,切分区 / 返回之前先问(草稿只活在 NodeRulesSection 里,一卸载就没了)。
  const [rulesDirty, setRulesDirty] = useState(false);
  const [pendingLeave, setPendingLeave] = useState<null | (() => void)>(null);
  // 复制别名 / 诊断后给一眼可见的反馈:桌面端没有系统级提示,点完完全看不出有没有复制上。
  const [copiedHint, setCopiedHint] = useState<'alias' | 'diag' | null>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashCopied = (what: 'alias' | 'diag') => {
    setCopiedHint(what);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopiedHint(null), 1600);
  };
  // 软键盘弹起(原生端):规则分区里收起头部卡片,把高度让给编辑框;web / 桌面没有这些事件,恒 false。
  const keyboardVisible = useKeyboardVisible(Keyboard, Platform.OS);
  // iOS:键盘避让按窗口坐标量(#547,同 ChatScreen;RN 的 KAV 在导航壳里少算一个顶部安全区)。
  const iosKeyboard = useScreenKeyboardInset();
  // 返回(页头 ‹ 和 Android 系统返回键)也要过确认。needConfirm 在下面算(要先有 section),这里用 ref 读最新值。
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const confirmLeaveRef = useRef(false);
  const guardedBack = () => { if (confirmLeaveRef.current) setPendingLeave(() => onBackRef.current); else onBackRef.current(); };
  useEffect(() => {
    if (!rulesDirty) return;
    // 只在有草稿时挂:它比 App.tsx 的返回处理晚注册 ⇒ 先被调用(BackHandler 后注册先调)。
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!confirmLeaveRef.current) return false;
      setPendingLeave(() => onBackRef.current);
      return true;
    });
    return () => sub.remove();
  }, [rulesDirty]);
  // #5969 iOS 左边缘右滑返回同样遵守未保存草稿确认守卫（不直接滑离屏幕）。
  useEdgeSwipeBackOverride(rulesDirty, () => guardedBack(), { animate: false });
  const [sectionSheetOpen, setSectionSheetOpen] = useState(false);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);
  const [focusedHeaderKey, setFocusedHeaderKey] = useState<string | null>(null);
  const { width: windowWidth } = useWindowDimensions();
  // The two confirm dialogs below are Modals = their own window (safe-area rule 2). The page itself
  // gets NO inset: it renders inside the root / a pane that already applied it (rule 1).
  const dialogSafe = useModalSafePadding('fullScreen');
  const width = layoutWidth ?? windowWidth;
  const compact = width < NODE_PAGE_COMPACT_WIDTH;
  useEffect(() => {
    setSectionSheetOpen(false);
    setMoreSheetOpen(false);
  }, [alias, compact]);
  // 右栏实测宽度(左侧还有服务器侧栏/分区栏,窗口宽≠右栏宽);没量到之前按窗口估。
  const [paneWidth, setPaneWidth] = useState(0);
  const contentPadding = compact ? spacing.lg : spacing.xl;
  // The workspace already supplies window chrome. Keep back and drag targets for popouts and touch layouts.
  const workspace = desktop && !compact && !windowChrome;
  const factColumns = compact ? 1 : overviewFactColumns(nodePageContentWidth(paneWidth || width, contentPadding));
  // 项目文件夹右侧文件树(node-files-tree.ts filesTreeMode):按内容列**封顶前**能拿到的宽度决定并排 / 抽屉;
  // 手机单栏(窄且不是安卓双栏)不挂,手机布局不变。右栏没量到之前按抽屉算,不先挂出来再收回去。
  const filesTree = filesTreeMode({ contentWidth: paneWidth > 0 ? paneWidth - 2 * contentPadding : 0, phone: compact && layoutWidth === undefined });
  // Force re-render on theme switch. `styles` reassigns via live binding
  // (see app-styles.ts header) but child style props are captured at
  // render — a manual bump is how the sibling screens do it too.
  const [, setThemeTick] = useState(0);
  // board #694 —— 节点操作卡片 / 指路那一行走 i18n:切语言时这一页也要重画。
  const { t } = useTranslation();
  useEffect(() => onThemeChange(() => setThemeTick(t => t + 1)), []);

  const effectiveCfgRef = useRef(effectiveCfg);
  effectiveCfgRef.current = effectiveCfg;

  const load = useCallback(async () => {
    // #6176 PR 2B — 节点行改走单节点查询 GET /api/nodes?alias=...（新 Hub ~2 KB，旧 Hub 自动兼容并缓存全量），
    // 不再每次进详情页或每 10s 轮询重复拉 1.53 MB 全量节点表。
    // 拉取失败时**保留上一次的 node**:否则一次超时就让操作区/规则区整块消失,
    // 文案还会说「没有权威节点 ID」,和上面显示的 ID 自相矛盾(Vincent 09-03 截图)。
    const nodesCfg = effectiveCfgRef.current;
    void fetchHubNode(nodesCfg, { alias, force: true })
      .then(result => {
        if (nodesCfg !== effectiveCfgRef.current) return;
        setNode(result.node);
        const cachedNames = peekCachedHubNodeNames(nodesCfg);
        if (cachedNames.length > 0) setKnownNames(cachedNames);
        setNodeListState('loaded');
        if (canUseLocalNodeLogs() && result.matches.length > 0) {
          void syncAuthorizedLocalNodes(nodesCfg, { nodeIds: result.matches.map(item => item.node_id), source: 'nodes' });
        }
      })
      .catch(error => {
        if (nodesCfg !== effectiveCfgRef.current) return;
        if (nodeDirectoryDenied(error)) setNode(null);
        setNodeListState('failed');
      });
    try {
      const data = await fetchNodeStatus(cfg, alias);
      const found = (data.sessions ?? []).find(s => s.alias === alias);
      if (found) setState({ kind: 'ready', session: found });
      else setState(prev => (prev.kind === 'ready' ? prev : { kind: 'not_found' }));
      // If we previously had the session and it's now gone, we keep the
      // last-known snapshot rather than flashing "not_found" — the alias
      // may have gone offline momentarily. `not_found` only wins when we
      // never had it (initial fetch missed it).
    } catch {
      setState(prev => (prev.kind === 'ready' ? prev : { kind: 'error' }));
      // Same "keep last-known" policy on fetch error, mirroring
      // AgentsScreen's behavior.
    }
  }, [cfg, alias]);

  // Foreground-only 10s polling. usePoll pauses in background and
  // instant-refreshes on resume — same hook AgentsScreen uses. It also runs
  // once at mount, so no separate mount effect (that one fetched everything twice).
  usePoll(load, POLL_MS, [load]);

  // #6112 / #6176 —— 初始 cfg.networkId 缺失或与 session.network_id 不一致时，拿到 effectiveNetworkId 后用 effectiveCfg 单节点补拉。
  useEffect(() => {
    if (!effectiveNetworkId || effectiveNetworkId === (cfg.networkId ?? '').trim()) return;
    let live = true;
    void fetchHubNode(effectiveCfg, { alias, force: true })
      .then(result => {
        if (!live) return;
        setNode(result.node);
        const cachedNames = peekCachedHubNodeNames(effectiveCfg);
        if (cachedNames.length > 0) setKnownNames(cachedNames);
        setNodeListState('loaded');
        if (canUseLocalNodeLogs() && result.matches.length > 0) {
          void syncAuthorizedLocalNodes(effectiveCfg, { nodeIds: result.matches.map(item => item.node_id), source: 'nodes' });
        }
      })
      .catch(error => {
        if (!live) return;
        if (nodeDirectoryDenied(error)) setNode(null);
        setNodeListState('failed');
      });
    return () => { live = false; };
  }, [alias, cfg.networkId, effectiveCfg, effectiveNetworkId]);

  // board #586 / #6389 —— 「概览」「危险操作」「密钥」都需要从 GET /api/nodes/:id/config 读取
  // config_update_capable、flags（含 uploadAllowlist）及可选 mcp_health/channels。
  // 统一在这里按 nodeId 读取一次并缓存到 nodeConfig，避免重复请求。
  const [nodeConfig, setNodeConfig] = useState<NodeConfigRead | null>(null);
  const [nodeConfigState, setNodeConfigState] = useState<NodeConfigLoadState>('idle');
  const [nodeConfigRefreshSeq, setNodeConfigRefreshSeq] = useState(0);
  const configTargetNodeId = node?.node_id ?? (state.kind === 'ready' ? (state.session.node_id ?? null) : null);
  const handStartedNodeId = node?.lifecycle_controllable === false ? node.node_id : null;
  const onDangerTab = activeSection === 'danger' || activeSection === 'overview' || activeSection === 'secrets';
  useEffect(() => {
    setNodeConfig(null);
    if (!configTargetNodeId || !onDangerTab) {
      setNodeConfigState('idle');
      return;
    }
    let live = true;
    setNodeConfigState('loading');
    fetchNodeConfig(effectiveCfg, configTargetNodeId)
      .then(c => {
        if (!live) return;
        setNodeConfig(c);
        setNodeConfigState(c ? 'loaded' : 'unavailable');
      })
      .catch(() => {
        if (!live) return;
        setNodeConfig(null);
        setNodeConfigState('error');
      });
    return () => { live = false; };
  }, [effectiveCfg, configTargetNodeId, onDangerTab, nodeConfigRefreshSeq]);
  const configUpdateCapable: boolean | null | undefined = !handStartedNodeId
    ? undefined
    : nodeConfigState === 'loading' || nodeConfigState === 'idle'
      ? undefined
      : nodeConfig
        ? nodeConfig.config_update_capable
        : null;

  // board #694 —— 手动启动的节点:这台机器上有没有能收编它的 daemon(决定「交给守护进程管理」还是「还没有守护进程」)。
  // undefined = 读取中 / 读失败 ⇒ 卡片不下结论。只在概览、且节点是手动启动时读一次。
  const [hostDaemons, setHostDaemons] = useState<HostSupervisorDaemon[] | undefined>(undefined);
  const [adoptOpen, setAdoptOpen] = useState(false);
  const [knownNames, setKnownNames] = useState<string[]>(() => initialSeed.knownNames);
  const [cloneOpen, setCloneOpen] = useState(false);
  // 切到其他节点时同步重置首帧缓存快照，避免沿用上一个节点状态或闪白屏。
  useLayoutEffect(() => {
    if (mountedSeedRef.current) {
      mountedSeedRef.current = false;
      return;
    }
    setState(initialSeed.state);
    setNode(initialSeed.node);
    setNodeListState(initialSeed.node ? 'loaded' : 'loading');
    setKnownNames(initialSeed.knownNames);
  }, [initialSeed]);
  // 克隆弹窗打开时才按需轻量拉一次已占名称（?light=1 + ETag 304），平时零全量拉取。
  useEffect(() => {
    if (!cloneOpen) return;
    let live = true;
    void fetchHubNodes(effectiveCfg, { light: true })
      .then(result => {
        if (!live) return;
        const list = result.nodes ?? [];
        setKnownNames(list.flatMap(item => [item.alias, item.node_name ?? ''].map(value => value.trim()).filter(Boolean)));
      })
      .catch(() => {});
    return () => { live = false; };
  }, [cloneOpen, effectiveCfg]);
  const [sourceForkOpen, setSourceForkOpen] = useState(false);
  const [cloneNotice, setCloneNotice] = useState<{ demo: boolean; pending: boolean; text: string } | null>(null);
  const onOverviewTab = activeSection === 'overview';
  useEffect(() => {
    setHostDaemons(undefined);
    if (!handStartedNodeId || !onOverviewTab) return;
    let live = true;
    fetchHostSupervisors(effectiveCfg)
      .then(r => { if (live) setHostDaemons(r.ok ? r.daemons : undefined); })
      .catch(() => { if (live) setHostDaemons(undefined); });
    return () => { live = false; };
  }, [effectiveCfg, handStartedNodeId, onOverviewTab]);

  // 只认节点显式归属 nodes.department_id(/api/nodes 已带)。不再按负责人推断:admin 名下的节点
  // 会被一律标成 admin 所在部门,反而误导。没归属 ⇒「未分配」;旧 Hub / 没有部门表 ⇒ 这一行不出现。
  const explicitDepartmentId = node?.department_id ?? null;
  // #4863：能不能改 —— 与「Agent 组织架构」页同一聚合判据（Hub viewer_can 优先）。
  const deptEditable = canEditDepartments(orgTree, false);
  const [hasDepartments, setHasDepartments] = useState(false);
  useEffect(() => {
    let live = true;
    setDepartment(null);
    void (async () => {
      const org = await fetchOrg(effectiveCfg, effectiveNetworkId ?? '').catch(() => null);
      if (!live) return;
      setHasDepartments(!!org && org.departments.length > 0);
      setOrgTree(org);
      // #4863：未归属也要有这一行（admin 2026-11-15：在节点里找不到调整归属的入口，就是因为这行没出现）。
      setDepartment(departmentDisplayLabel(org, explicitDepartmentId, t('nodeDepartment.unassigned')));
    })();
    return () => { live = false; };
  }, [effectiveCfg, effectiveNetworkId, explicitDepartmentId, t]);

  // board #585 —— 启动请求提交后:节点上线 / daemon 报失败 / 2 分钟没动静,各说一句。
  const watchOnline = state.kind === 'ready' && state.session.status !== 'offline';
  const watchLifecycle = node?.lifecycle_state;
  useEffect(() => {
    if (!startWatch) return;
    const outcome = startWatchOutcome({ online: watchOnline, lifecycleState: watchLifecycle, sawStarting: startWatch.sawStarting, now: Date.now(), deadline: startWatch.deadline });
    if (outcome === 'waiting') {
      if (watchLifecycle === 'starting' && !startWatch.sawStarting) { setStartWatch({ ...startWatch, sawStarting: true }); return; }
      const timer = setTimeout(() => setStartWatch(w => (w ? { ...w } : w)), Math.max(0, startWatch.deadline - Date.now()) + 50);
      return () => clearTimeout(timer);
    }
    setStartWatch(null);
    setActionMessage(START_OUTCOME_MESSAGE[outcome]);
  }, [startWatch, watchOnline, watchLifecycle]);

  // 分离聊天窗里的「节点信息」:页头同样兼当标题栏(见 window-shell.ts popoutChatChrome)。
  const headerChrome = popoutHeaderChrome(windowChrome, spacing.lg);
  const headerBackStyle = ({ pressed, hovered }: any) => ({
    width: 32, height: 32, borderRadius: radius.item, alignItems: 'center' as const, justifyContent: 'center' as const,
    backgroundColor: pressed ? colors.rowActive : hovered ? colors.rowHover : 'transparent',
    marginLeft: windowChrome === 'mac' ? 4 : 0,
  });
  // The chat drawer has no equivalent destination in the desktop sidebar.
  const showBack = paneShowsBack(desktop) || readOnly;
  const backButton = showBack ? (
    <Pressable onPress={guardedBack} testID={PANE_BACK_TEST_ID} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('chat.back')} style={headerBackStyle}>
      <Ionicons name="chevron-back" size={20} color={colors.text} />
    </Pressable>
  ) : null;
  const header = (
    <View
      testID="screen-header"
      {...({ dataSet: headerChrome.dataSet } as any)}
      style={[{
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 54,
        paddingHorizontal: spacing.lg,
        paddingVertical: spacing.sm,
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
        gap: spacing.sm,
      }, headerChrome.style]}
    >
      {backButton}
      <Text style={{ color: colors.text, fontSize: 17, fontWeight: '600' }}>{readOnly ? '节点信息' : '节点详情'}</Text>
      {copiedHint ? (
        <Text
          testID="node-detail-copied"
          numberOfLines={1}
          style={{
            marginLeft: 'auto',
            color: pickAccessibleColor(colors.textSecondary, colors.bg, 4.5, colors.text),
            fontSize: typeScale.small,
            flexShrink: 1,
          }}
        >
          {copiedHint === 'alias' ? '别名已复制' : '诊断已复制（含 gen / mode / catalog / net）'}
        </Text>
      ) : null}
    </View>
  );

  const cfgScope = localNodeLogsScope(cfg);
  const offlineResolveKey = `${cfgScope}|${alias}`;
  const onlineNodeId = state.kind === 'ready' ? (node?.node_id ?? state.session.node_id ?? null) : null;
  useEffect(() => {
    if (onlineNodeId) rememberNodeIdForAlias(cfgScope, alias, onlineNodeId);
  }, [cfgScope, alias, onlineNodeId]);

  const [offlineResolve, setOfflineResolve] = useState<{ key: string; nodeId: string | null } | null>(null);
  useEffect(() => {
    if (state.kind !== 'error' || !canUseLocalNodeLogs()) return;
    const mem = peekNodeIdForAlias(cfgScope, alias);
    if (mem) {
      setOfflineResolve({ key: offlineResolveKey, nodeId: mem });
      return;
    }
    let live = true;
    void resolveAuthorizedNodeIdForAlias(cfg, alias).then(found => {
      if (!live) return;
      setOfflineResolve({ key: offlineResolveKey, nodeId: found });
    });
    return () => { live = false; };
  }, [state.kind, cfgScope, offlineResolveKey, cfg, alias]);

  if (state.kind === 'loading') {
    return (
      <View style={styles.root}>
        {header}
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
        </View>
      </View>
    );
  }

  if (state.kind === 'error') {
    const desktopLocal = canUseLocalNodeLogs();
    const memNodeId = desktopLocal ? peekNodeIdForAlias(cfgScope, alias) : null;
    const resolvedDone = offlineResolve?.key === offlineResolveKey;
    const offlineNodeId = memNodeId ?? (desktopLocal && resolvedDone ? offlineResolve.nodeId : null);
    if (desktopLocal && !offlineNodeId && !resolvedDone) {
      return (
        <View style={styles.root}>
          {header}
          <View style={styles.center}>
            <ActivityIndicator color={colors.accent} />
          </View>
        </View>
      );
    }
    if (offlineNodeId) {
      const offlineSession = { alias, status: 'offline', node_id: offlineNodeId } as Session;
      return (
        <View style={styles.root} testID="node-detail-offline-logs">
          {header}
          <View style={{ flex: 1, minHeight: 0, padding: spacing.lg, gap: spacing.md }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' }}>
              <Text style={{ color: colors.text, fontSize: 16, fontWeight: '600', flex: 1 }} numberOfLines={1}>{alias}</Text>
              <Pressable
                style={({ pressed }) => [styles.retryBtn, { marginTop: 0, paddingVertical: 6, paddingHorizontal: 14 }, pressed && { opacity: 0.7 }]}
                onPress={async () => {
                  setState({ kind: 'loading' });
                  void load();
                }}
              >
                <Text style={styles.retryBtnText}>重试连接</Text>
              </Pressable>
            </View>
            <SectionTitle title="运行日志" badge={logSourceBadgeLabel(logSource)} />
            <NodeLogsSection cfg={cfg} alias={alias} nodeId={offlineNodeId} session={offlineSession} pointer={pointerUi(desktop)} onSourceChange={setLogSource} />
          </View>
        </View>
      );
    }
    return (
      <View style={styles.root}>
        {header}
        <View style={styles.center}>
          <Text style={styles.errorTitle}>加载失败</Text>
          <Text style={styles.errorHint}>网络不稳定或 Hub 未响应</Text>
          <Pressable
            style={({ pressed }) => [styles.retryBtn, pressed && { opacity: 0.7 }]}
            onPress={async () => {
              setState({ kind: 'loading' });
              void load();
            }}
          >
            <Text style={styles.retryBtnText}>重试</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  if (state.kind === 'not_found') {
    return (
      <View style={styles.root}>
        {header}
        <View style={styles.center}>
          <Text style={styles.errorTitle}>找不到节点</Text>
          <Text style={styles.errorHint}>
            别名 <Text style={{ color: colors.text }}>{alias}</Text> 已不在当前网络的会话列表里
          </Text>
        </View>
      </View>
    );
  }

  const s = state.session;
  const rulesTarget = rulesFileTarget({ readOnly, node, session: s });
  const online = s.status !== 'offline';
  const danger = dangerActions({ lifecycleControllable: node?.lifecycle_controllable, online, configUpdateCapable, lifecycleState: node?.lifecycle_state, alias });
  const control = node ? nodeControlView({ node, danger, online, hostname: node.hostname ?? s.hostname, daemons: hostDaemons, networkId: effectiveNetworkId }) : null;
  const backgroundTarget = sessionControlTarget(effectiveCfg, s, alias);
  const chipColor = statusColor(s.status, online);
  const worktreeMeta = extractWorktreeMetadata(node, s);
  const executeLifecycle = async () => {
    if (readOnly || !pendingAction || !node || actionBusy) return;
    setActionBusy(true);
    setActionMessage('');
    const shouldRemoveWorktree = pendingAction === 'delete_node' && !!worktreeMeta && removeWorktree;
    const result = await runNodeLifecycleAction(
      effectiveCfg,
      pendingAction,
      node,
      shouldRemoveWorktree ? { removeWorktree: true } : {},
    );
    setActionBusy(false);
    if (!result.ok) {
      const wtErr = describeGitWorktreeError(result.error);
      setActionMessage(wtErr
        ?? (result.error === 'node_busy_in_flight'
          ? `节点仍有 ${result.in_flight_count ?? 1} 个处理中任务，未强制操作`
          : ['adopted_restart_requires_daemon', 'lifecycle_identity_unavailable'].includes(result.error) ? adoptionError(result.error)
          : pendingAction === 'start_node' ? startErrorMessage(result.error) : result.error));
      return;
    }
    setStartWatch(pendingAction === 'start_node' ? { deadline: Date.now() + START_WAIT_MS, sawStarting: false } : null);
    setDeleteWatch(shouldRemoveWorktree && result.request_id ? { requestId: result.request_id, deadline: Date.now() + 15_000 } : null);
    setActionMessage(pendingAction === 'start_node' ? START_SUBMITTED_MESSAGE : pendingAction === 'restart_node' ? '重启请求已提交' : pendingAction === 'stop_node' ? '停止请求已提交' : '删除请求已提交');
    setPendingAction(null);
    setConfirmAlias('');
    setRemoveWorktree(false);
    void load();
  };

  // tick 只用于触发重渲染；值本身不参与计算（s 在这里才可用，别把这段挪到 hook 区）。
  void machineAliasTick;
  const machineName = machineAliasLabel(node?.hostname ?? s.hostname, machineAliasFor(cfg, node?.hostname ?? s.hostname) ?? null);
  const facts: NodeInfoFact[] = [
    ...nodeInfoFacts(s, node, cfg.serverUrl, hubStorage, showModelInfo),
    ...(machineName ? [{ label: '机器', value: machineName }] : []),
    { label: '所属部门', value: department ?? (hasDepartments && node ? '未分配' : undefined) },
    { label: '最后更新', value: formatTime(s.updated_at) },
    { label: '生命周期', value: node?.lifecycle_state },
    { label: '配置版本', value: typeof node?.config_revision === 'number' ? String(node.config_revision) : undefined },
  ];
  const { primary, secondary } = splitOverviewFacts(facts);
  const skillsCapable = (s as Session & { skills_capable?: boolean }).skills_capable === true;
  const visibleSections = visibleNodeSections({ readOnly, hasRulesTarget: !!rulesTarget, skillsCapable, permissionsAllowed: canShowPermissionSection(node) });
  const section = resolveActiveSection(activeSection, visibleSections);
  const pane = section === 'permissions' ? nodePermissionColors() : colors;
  const sectionLabel = (item: NodeSection) => {
    if (item.key === 'schedules') return t('schedules.screen.title');
    if (item.key === 'permissions') return t('nodePerm.title');
    return item.label;
  };
  const sectionMeta = NODE_SECTIONS.filter(item => visibleSections.includes(item.key))
    .map(item => ({ ...item, label: sectionLabel(item) }));
  const needConfirm = leaveNeedsConfirm({ section, rulesDirty });
  confirmLeaveRef.current = needConfirm;
  // 要离开规则分区 / 这一页:有没保存的草稿就先弹确认,确认了才真的走。
  const guardLeave = (go: () => void) => { if (needConfirm) setPendingLeave(() => go); else go(); };
  const chrome = nodePageChrome({ section, keyboardVisible });
  const pageScrolls = nodePageScrolls(section);
  const runtimeFacts = modelSectionFacts(facts);
  // #4463 —— 节点自报的两个版本。这里**不拼安装命令**：两个包的 dist-tag 独立变化，
  // 拼出来的「配对」可能并不成立（仓库护栏 daemon-overview.test.ts 明令禁止）。
  // 只显示实际在跑的版本，并指向权威的 `anet pair`。
  // 🔴 版本不能取 `node.agent_node_version`：那是 **daemon（host_supervisor）** 行的字段，
  // 普通 agent 节点永远没有（生产实测：343 个节点里 0 个有它）⇒ 会永远显示「版本未知」。
  // agent-node 的版本由节点自己上报在 status 行的 `version` 上（实测 `2.5.0-preview.198`）。
  const versionPair = versionPairHint({ cliVersion: node?.launched_by_cli_version, nodeVersion: (s as Session & { version?: string | null }).version });

  const canOpenChat = !!onOpenChat && !(node ? isHostSupervisorNode(node) : false);
  const openNodeChat = () => onOpenChat?.(s.alias, s.network_id ?? cfg.networkId);
  const agySnapshot = pickFresherAgyQuota(extractAgyQuota(node), extractAgyQuota(s));
  const canAgyRelogin = isAgyRuntime(node?.runtime ?? s.runtime) && agyLoginCapable(node, s);
  const agyAccount = agyAccountView(
    normalizeAgyLoginState(node?.agy_login_state ?? node?.config_snapshot?.agy_login_state ?? s.agy_login_state),
    agySnapshot, s.version, agySwitch?.scope === agyScope ? agySwitch.observedAt : null, t);
  const { quota: agyQuota, state: agyLoginState } = agyAccount;
  const codexProjection = extractCodexLoginProjection(node, s);
  const codexQuota = extractCodexQuota(node, s);
  const codexRawSourceProjection = extractCodexModelSourceProjection({ node, session: s });
  const codexConfirmedDisplay = resolveConfirmedCodexDisplay({
    rawProjection: codexRawSourceProjection,
    switchState: codexSourceSwitchState,
    rawActiveModel: node?.model ?? s.model ?? null,
  });
  const codexSourceProjection = codexConfirmedDisplay.projection;
  const codexDisplayedModel = codexConfirmedDisplay.activeModel;
  nodeLoadRef.current = () => { void load(); };
  const canSwitchCodexSource = nodeCodexSourceAuth.canSwitch;
  const canManageCodexHubProviders = nodeCodexSourceAuth.canManageHubProviders;
  const codexRawQuota = node?.codex_quota ?? node?.config_snapshot?.codex_quota ?? s.codex_quota ?? null;
  const codexFallbackBanner = evaluateCodexQuotaFallback({
    projection: codexSourceProjection,
    codexQuota,
    rawQuota: codexRawQuota,
    nowMs: nodeCodexQuotaNowMs,
  });
  const codexOfficialExhausted = isOfficialCodexQuotaExhausted({
    codexQuota,
    rawQuota: codexRawQuota,
    nowMs: nodeCodexQuotaNowMs,
  });
  const codexOfficialModels = codexRawSourceProjection.status === 'official_account' && (node?.codex_models?.length ?? 0) > 0
    ? (node?.codex_models ?? [])
    : (getCachedOfficialCodexModels(codexSourceScopeKey)?.models ?? []);
  if (codexSourceScopeKey && codexRawSourceProjection.status === 'official_account' && node?.codex_models?.length) {
    cacheOfficialCodexModels(codexSourceScopeKey, codexRawSourceProjection.source, node.codex_models, node.codex_model_efforts);
  }
  if (codexSourceScopeKey) {
    reconcileCodexSourceSnapshot(codexSourceScopeKey, codexRawSourceProjection.source, node?.model ?? s.model ?? null);
  }
  const readNodeCodexSourceSnapshot = async () => {
    if (!effectiveNodeId) return null;
    const [afterCfg, nodeRes] = await Promise.all([
      fetchNodeConfig(effectiveCfg, effectiveNodeId).catch(() => null),
      fetchHubNode(effectiveCfg, { nodeId: effectiveNodeId, force: true }).catch(() => ({ node: null, matches: [] })),
    ]);
    const matched = nodeRes.node?.node_id === effectiveNodeId ? nodeRes.node : (nodeRes.matches ?? []).find(n => n.node_id === effectiveNodeId) ?? null;
    if (!afterCfg && !matched) return null;
    if (matched) setNode(matched);
    const proj = extractCodexModelSourceProjection({ node: matched, session: s, config: afterCfg });
    const eff = afterCfg?.model_effective ?? afterCfg?.model ?? matched?.model ?? proj.source?.model ?? null;
    return {
      source: sanitizeCodexModelSource(afterCfg?.codex_model_source) ?? proj.source,
      effectiveModel: eff,
      config: afterCfg,
    };
  };
  const handleNodeSwitchToOfficial = () => {
    if (!effectiveNodeId || !canSwitchCodexSource || !codexSourceProjection.switchCapable) return;
    if (codexSourceProjection.status !== 'hub_provider') return;
    void executeCodexModelSourceSwitch({
      cfg: effectiveCfg,
      nodeId: effectiveNodeId,
      targetKind: 'official_account',
      previousSource: codexSourceProjection.source,
      previousModel: node?.model ?? s.model ?? null,
      readSnapshot: readNodeCodexSourceSnapshot,
      onConfirmed: () => { void load(); },
    });
  };
  const handleNodeRefreshSourceStatus = () => {
    if (!effectiveNodeId) return;
    void refreshCodexModelSourceSwitch({
      cfg: effectiveCfg,
      nodeId: effectiveNodeId,
      readSnapshot: readNodeCodexSourceSnapshot,
      onConfirmed: () => { void load(); },
    });
  };
  // #6173 —— 与 canAgyRelogin 对齐：从「聊天信息 → 节点配置」进入的 nodeInfo（readOnly=true）
  // 同样允许触发 Codex 设备码登录，实际权限边界由 Hub 接口校验。
  const canCodexLogin = codexProjection.isCodex && codexProjection.capable && !!effectiveNodeId;
  const grokProjection = extractGrokLoginProjection(node, s);
  const grokQuota = extractGrokQuota(node, s);
  // #6175 —— 与 Codex/AGY 对齐：nodeInfo（readOnly=true）同样呈现 GrokLoginCard 且允许触发设备码登录，绝不误加 !readOnly 隐藏。
  const canGrokLogin = grokProjection.isGrok && grokProjection.capable && !!effectiveNodeId;
  const nodeTokenUsage = resolveSessionTokenUsage(
    { node_id: node?.node_id ?? s.node_id, alias: s.alias, network_id: s.network_id },
    tokenUsageIndex,
    effectiveNetworkId ?? cfg.networkId,
  );
  const nodeOpencodeUsage = extractOpencodeUsage(node) ?? extractOpencodeUsage(s);
  const hasHeaderQuotaPill = formatAgyQuotaHeaderSummary(agyQuota) !== null
    || codexQuota !== null
    || grokQuota !== null
    || formatTokenUsageBadge(nodeTokenUsage, { compact: false, agyQuota }) !== null;

  const copyAlias = async () => {
    // 只有真的写进剪贴板才提示「已复制」——失败还报成功比不提示更糟。
    try {
      await Clipboard.setStringAsync(s.alias);
      flashCopied('alias');
    } catch { /* 复制失败就保持沉默 */ }
  };
  const copyDiagnostics = async () => {
    // 带上客户端版本与平台、opencode 代际/模式/目录等诊断信息，不含任何凭据。
    const rawGen = generationOf(node);
    const gen = typeof rawGen === 'string' && rawGen ? rawGen : node && /opencode/i.test(node.runtime ?? '') ? 'unset' : null;
    const line = [
      s.alias,
      node ? `node_id=${node.node_id}` : null,
      s.network_id ? `net=${s.network_id}` : null,
      `status=${s.status}`,
      gen ? `gen=${gen}` : null,
      node?.opencode_mode ? `mode=${node.opencode_mode}` : null,
      node?.runtime ? `runtime=${node.runtime}` : null,
      s.version ? `agent=${s.version}` : null,
      showModelInfo && node?.model ? `model=${node.model}` : null,
      gen === 'v1'
        ? 'catalog=n/a(v1)'
        : node && Array.isArray(node.opencode_catalog) && node.opencode_catalog.length > 0
          ? `catalog=reported(${node.opencode_catalog.length})`
          : 'catalog=missing',
      `client=${APP_VERSION}/${Platform.OS}`,
    ].filter(Boolean).join(' · ');
    try {
      await Clipboard.setStringAsync(line);
      flashCopied('diag');
    } catch { /* 复制失败就不提示成功 */ }
  };

  const currentMode = themeMode();
  const rawRuntimeForHeader = node?.runtime ?? s.runtime ?? (facts.find(f => f.label === 'Runtime')?.value ?? null);
  const rawModelForHeader = node?.model ?? s.model ?? (facts.find(f => f.label === '模型')?.value ?? null);
  const identitySubline = formatNodeIdentitySubline({ runtime: rawRuntimeForHeader, model: showModelInfo ? rawModelForHeader : null });
  const statusLabel = formatNodeStatusLabel(s.status, online);
  const statusTextColor = pickAccessibleColor(pane.textSecondary, pane.bg, 4.5, pane.text);
  const statusDotColor = pickAccessibleColor(chipColor, pane.bg, 3, pane.text);
  const sublineColor = pickAccessibleColor(pane.textSecondary, pane.bg, 4.5, pane.text);
  const focusRingOnBg = pickAccessibleColor(pane.accent, pane.bg, 3, pane.text);
  const accentOnBg = pickAccessibleColor(pane.accent, pane.bg, 4.5, pane.text);
  const webFocusReset = Platform.OS === 'web'
    ? ({ outlineStyle: 'none', WebkitTapHighlightColor: 'transparent' } as any)
    : null;
  const headerFocusStyle = (key: string, ring = focusRingOnBg) => (
    focusedHeaderKey === key && Platform.OS === 'web'
      ? ({ boxShadow: `inset 0 0 0 2px ${ring}` } as any)
      : null
  );
  const degradedInfo = nodeDegraded(s);
  const showDesktopInlineQuota = !compact && desktopHeaderShowsInlineQuota(width) && hasHeaderQuotaPill;
  const currentSectionMeta = sectionMeta.find(item => item.key === section) ?? sectionMeta[0] ?? NODE_SECTIONS[0];
  const creatorBadge = nodeCreatorBadge(node);
  const headerLabels = workspace && paneWidth >= (showDesktopInlineQuota || canOpenChat ? 750 : 520);
  const statusSurface = mixHex(pane.card, statusDotColor, 0.09);

  const renderIdentitySubline = () => {
    if (!identitySubline.text) return null;
    return (
      <View testID="node-header-subline" style={{ flexDirection: 'row', alignItems: 'center', minWidth: 0 }}>
        {identitySubline.brand && identitySubline.model ? (
          <>
            <Text testID="node-header-brand" style={{ color: sublineColor, fontSize: 13, lineHeight: 18, flexShrink: 0 }} numberOfLines={1}>
              {identitySubline.brand} ·{'\u00A0'}
            </Text>
            <Text testID="node-header-model" style={{ color: sublineColor, fontSize: 13, lineHeight: 18, flexShrink: 1, minWidth: 0 }} numberOfLines={1} ellipsizeMode="middle">
              {identitySubline.model}
            </Text>
          </>
        ) : identitySubline.brand ? (
          <Text testID="node-header-brand" style={{ color: sublineColor, fontSize: 13, lineHeight: 18, flexShrink: 1, minWidth: 0 }} numberOfLines={1} ellipsizeMode="tail">
            {identitySubline.brand}
          </Text>
        ) : (
          <Text testID="node-header-model" style={{ color: sublineColor, fontSize: 13, lineHeight: 18, flexShrink: 1, minWidth: 0 }} numberOfLines={1} ellipsizeMode="middle">
            {identitySubline.model}
          </Text>
        )}
      </View>
    );
  };

  // #6186 — 极简两行品牌文字身份头：移动端 0 元数据胶囊、总高 ≤ 76px、右端单颗 44×44 「…」，桌面端保留操作与同行额度摘要。
  const headerCard = compact ? (
    <View testID="node-detail-header-card" style={localStyles.compactHeaderWrap}>
      <View style={localStyles.compactHeaderRow}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', zIndex: 1 }}>
          {canOpenChat ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('chat.sender.message')}
              testID="node-detail-avatar-chat"
              onPress={openNodeChat}
              onFocus={() => setFocusedHeaderKey('avatar')}
              onBlur={() => setFocusedHeaderKey(prev => (prev === 'avatar' ? null : prev))}
              style={({ pressed }) => [
                localStyles.avatarHitCompact,
                webFocusReset,
                pressed && { backgroundColor: pane.groupedRowPressed },
                headerFocusStyle('avatar'),
              ]}
            >
              <AliasAvatar alias={s.alias} size={44} target={avatarTarget} />
            </Pressable>
          ) : (
            <AliasAvatar alias={s.alias} size={44} target={avatarTarget} />
          )}
          {avatarEditor.allowed ? <AvatarCamera open={avatarEditor.open} /> : null}
        </View>
        <View style={localStyles.compactIdentityCol}>
          <View style={localStyles.identityLine1}>
            <Text
              testID="node-header-alias"
              style={{ color: pane.text, fontSize: 17, lineHeight: 22, fontWeight: '600', flexShrink: 1, minWidth: 0 }}
              selectable
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {s.alias}
            </Text>
            <View testID="node-header-status" style={localStyles.statusInline}>
              <View testID="node-header-status-dot" style={{ width: 7, height: 7, borderRadius: radius.pill, backgroundColor: statusDotColor }} />
              <Text testID="node-header-status-text" style={{ color: statusTextColor, fontSize: 13, lineHeight: 18, fontWeight: weight.medium }} numberOfLines={1}>
                {statusLabel}
              </Text>
            </View>
          </View>
          {renderIdentitySubline()}
        </View>
        <Pressable
          testID="node-header-more"
          accessibilityRole="button"
          accessibilityLabel="更多操作"
          accessibilityState={{ expanded: moreSheetOpen }}
          onPress={() => setMoreSheetOpen(true)}
          onFocus={() => setFocusedHeaderKey('more')}
          onBlur={() => setFocusedHeaderKey(prev => (prev === 'more' ? null : prev))}
          style={({ pressed, hovered }: any) => {
            const st = pressed ? 'pressed' : hovered ? 'hovered' : 'default';
            const tone = resolveNodeDetailSurfaceColors(pane, currentMode, { kind: 'iconOnBg', state: st });
            return [
              localStyles.iconHit44,
              webFocusReset,
              { backgroundColor: st === 'default' ? 'transparent' : tone.bg },
              headerFocusStyle('more', tone.focusRing),
            ];
          }}
        >
          {({ pressed, hovered }: any) => {
            const st = pressed ? 'pressed' : hovered ? 'hovered' : 'default';
            const tone = resolveNodeDetailSurfaceColors(pane, currentMode, { kind: 'iconOnBg', state: st });
            return <Ionicons name="ellipsis-horizontal" size={20} color={tone.fg} />;
          }}
        </Pressable>
      </View>
      {degradedInfo ? (
        <View style={{ marginTop: 8 }}>
          <DegradedBadge info={nodeDegraded(s)} testID="node-degraded" size="header" />
        </View>
      ) : null}
    </View>
  ) : (
    <View testID="node-detail-header-card" style={[localStyles.headerCard, { borderBottomColor: pane.border },
      workspace && { backgroundColor: pane.card, paddingVertical: 14 }]}>
      <View style={localStyles.desktopHeaderLeft}>
        {workspace ? backButton : null}
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', zIndex: 1 }}>
          {canOpenChat ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('chat.sender.message')}
              testID="node-detail-avatar-chat"
              onPress={openNodeChat}
              onFocus={() => setFocusedHeaderKey('avatar')}
              onBlur={() => setFocusedHeaderKey(prev => (prev === 'avatar' ? null : prev))}
              style={({ pressed }) => [
                localStyles.avatarHitDesktop,
                webFocusReset,
                pressed && { backgroundColor: pane.groupedRowPressed },
                headerFocusStyle('avatar'),
              ]}
            >
              <AliasAvatar alias={s.alias} size={56} target={avatarTarget} />
            </Pressable>
          ) : (
            <AliasAvatar alias={s.alias} size={56} target={avatarTarget} />
          )}
          {avatarEditor.allowed ? <AvatarCamera open={avatarEditor.open} /> : null}
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap', minWidth: 0 }}>
            <Text
              testID="node-header-alias"
              style={{ color: pane.text, fontSize: typeScale.heading, fontWeight: weight.strong, flexShrink: 1, minWidth: 0 }}
              selectable
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {s.alias}
            </Text>
            <View testID="node-header-status" style={[localStyles.statusInline,
              workspace && { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: statusSurface }]}>
              <View testID="node-header-status-dot" style={{ width: 7, height: 7, borderRadius: radius.pill, backgroundColor: statusDotColor }} />
              <Text testID="node-header-status-text" style={{ color: workspace ? pickAccessibleColor(statusDotColor, statusSurface, 4.5, pane.text) : statusTextColor, fontSize: workspace ? 12 : 13, lineHeight: 18, fontWeight: weight.medium }} numberOfLines={1}>
                {statusLabel}
              </Text>
            </View>
            <DegradedBadge info={nodeDegraded(s)} testID="node-degraded" size="header" />
          </View>
          {renderIdentitySubline()}
        </View>
      </View>
      <View style={localStyles.desktopHeaderRight}>
        {showDesktopInlineQuota ? (
          <View testID="node-header-inline-quota" style={localStyles.desktopQuotaRow}>
            {/* #6027 —— 「节点信息」顶部胶囊行露出 Antigravity 额度，首屏 0 滚动可见（老节点/非 agy 静默不占位）。 */}
            <AgyQuotaSummaryPill quota={agyQuota} testID="node-header-agy-quota" />
            {/* #5937 —— Codex 订阅节点顶部胶囊露出 5h/周剩余摘要（与 AGY 互斥，无数据静默不占位）。 */}
            <CodexQuotaSummaryPill quota={codexQuota} agyQuota={agyQuota} onRefreshQuota={() => { void load(); }} testID="node-header-codex-quota" />
            {/* #6174 —— Grok 诚实额度顶部胶囊（与 AGY / Codex 按 provider 互斥，无数据静默不占位）。 */}
            <GrokQuotaSummaryPill quota={grokQuota} agyQuota={agyQuota} codexQuota={codexQuota} onRefreshQuota={() => { void load(); }} testID="node-header-grok-quota" />
            {/* #6045 —— 非 agy 节点（如 OpenCode V2）顶部胶囊露出 Token 用量，无数据时静默不占位。 */}
            <TokenUsageBadge usage={nodeTokenUsage} agyQuota={agyQuota} compact={false} size="sm" testID="node-header-token-usage" />
          </View>
        ) : null}
        <View style={localStyles.desktopActionsRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="复制别名"
            testID="node-detail-copy-alias"
            onPress={() => void copyAlias()}
            onFocus={() => setFocusedHeaderKey('copy-alias')}
            onBlur={() => setFocusedHeaderKey(prev => (prev === 'copy-alias' ? null : prev))}
            style={({ pressed, hovered }: any) => {
              const st = pressed ? 'pressed' : hovered ? 'hovered' : 'default';
              const tone = resolveNodeDetailSurfaceColors(pane, currentMode, { kind: 'iconOnBg', state: st });
              return [
                localStyles.iconHit44,
                headerLabels && { width: 'auto', flexDirection: 'row', gap: 6, paddingHorizontal: spacing.md },
                webFocusReset,
                { backgroundColor: st === 'default' ? 'transparent' : tone.bg },
                headerFocusStyle('copy-alias', tone.focusRing),
              ];
            }}
          >
            {({ pressed, hovered }: any) => {
              const st = pressed ? 'pressed' : hovered ? 'hovered' : 'default';
              const tone = resolveNodeDetailSurfaceColors(pane, currentMode, { kind: 'iconOnBg', state: st });
              return <>
                <Ionicons name={workspace && copiedHint === 'alias' ? 'checkmark' : 'copy-outline'} size={headerLabels ? 16 : 18} color={tone.fg} />
                {headerLabels ? <Text style={{ fontSize: typeScale.body, color: tone.fg }}>
                  {t(copiedHint === 'alias' ? 'nodeOverview.copied' : 'nodeOverview.copyAlias')}
                </Text> : null}
              </>;
            }}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="复制节点诊断"
            testID="node-detail-copy-diagnostics"
            onPress={() => void copyDiagnostics()}
            onFocus={() => setFocusedHeaderKey('copy-diag')}
            onBlur={() => setFocusedHeaderKey(prev => (prev === 'copy-diag' ? null : prev))}
            style={({ pressed, hovered }: any) => {
              const st = pressed ? 'pressed' : hovered ? 'hovered' : 'default';
              const tone = resolveNodeDetailSurfaceColors(pane, currentMode, { kind: 'iconOnBg', state: st });
              return [
                localStyles.iconHit44,
                headerLabels && { width: 'auto', flexDirection: 'row', gap: 6, paddingHorizontal: spacing.md },
                webFocusReset,
                { backgroundColor: st === 'default' ? 'transparent' : tone.bg },
                headerFocusStyle('copy-diag', tone.focusRing),
              ];
            }}
          >
            {({ pressed, hovered }: any) => {
              const st = pressed ? 'pressed' : hovered ? 'hovered' : 'default';
              const tone = resolveNodeDetailSurfaceColors(pane, currentMode, { kind: 'iconOnBg', state: st });
              return <>
                <Ionicons name={workspace && copiedHint === 'diag' ? 'checkmark' : 'information-circle-outline'} size={headerLabels ? 16 : 18} color={tone.fg} />
                {headerLabels ? <Text style={{ fontSize: typeScale.body, color: tone.fg }}>
                  {t(copiedHint === 'diag' ? 'nodeOverview.copied' : 'nodeOverview.copyDiag')}
                </Text> : null}
              </>;
            }}
          </Pressable>
          {canOpenChat ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('chat.sender.message')}
              testID="node-detail-open-chat"
              onPress={openNodeChat}
              onFocus={() => setFocusedHeaderKey('open-chat')}
              onBlur={() => setFocusedHeaderKey(prev => (prev === 'open-chat' ? null : prev))}
              style={({ pressed, hovered }: any) => {
                const st = pressed ? 'pressed' : hovered ? 'hovered' : 'default';
                const tone = resolveNodeDetailSurfaceColors(pane, currentMode, { kind: 'primary', state: st });
                return [
                  localStyles.openChatBtn,
                  webFocusReset,
                  { backgroundColor: tone.bg },
                  headerFocusStyle('open-chat', focusRingOnBg),
                ];
              }}
            >
              {({ pressed, hovered }: any) => {
                const st = pressed ? 'pressed' : hovered ? 'hovered' : 'default';
                const tone = resolveNodeDetailSurfaceColors(pane, currentMode, { kind: 'primary', state: st });
                return (
                  <>
                    <Ionicons name="chatbubble-ellipses-outline" size={15} color={tone.fg} />
                    <Text style={{ color: tone.fg, fontSize: 13, lineHeight: 18, fontWeight: weight.strong }}>
                      {t('chat.sender.message')}
                    </Text>
                  </>
                );
              }}
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );

  // 分区导航:宽窗左栏(同设置页),窄窗单行 48px 全部分区选择器(点击打开底部 Sheet)。
  const nav = compact ? (
    chrome.headerCard ? (
      <View style={localStyles.pickerWrap} testID="node-section-nav">
        <Pressable
          testID="node-section-picker-trigger"
          accessibilityRole="button"
          accessibilityLabel={`当前分区：${currentSectionMeta.label}，切换全部分区`}
          accessibilityState={{ expanded: sectionSheetOpen }}
          onPress={() => setSectionSheetOpen(true)}
          onFocus={() => setFocusedHeaderKey('section-picker')}
          onBlur={() => setFocusedHeaderKey(prev => (prev === 'section-picker' ? null : prev))}
          style={({ pressed, hovered }: any) => {
            const st = pressed ? 'pressed' : hovered ? 'hovered' : 'default';
            const tone = resolveNodeDetailSurfaceColors(pane, currentMode, {
              kind: currentSectionMeta.key === 'danger' ? 'dangerRow' : 'cardRow',
              state: st,
            });
            return [
              localStyles.pickerTrigger,
              webFocusReset,
              { backgroundColor: tone.bg, borderColor: pane.border },
              headerFocusStyle('section-picker', tone.focusRing),
            ];
          }}
        >
          {({ pressed, hovered }: any) => {
            const st = pressed ? 'pressed' : hovered ? 'hovered' : 'default';
            const isDanger = currentSectionMeta.key === 'danger';
            const tone = resolveNodeDetailSurfaceColors(pane, currentMode, {
              kind: isDanger ? 'dangerRow' : 'cardRow',
              state: st,
            });
            const subTone = resolveNodeDetailSurfaceColors(pane, currentMode, { kind: 'cardRow', state: st });
            const iconColor = isDanger
              ? tone.fg
              : pickAccessibleColor(pane.textMuted, tone.bg, 3, tone.subFg);
            return (
              <>
                <View style={localStyles.pickerLeft}>
                  <Ionicons name={currentSectionMeta.icon as any} size={18} color={iconColor} />
                  <Text
                    testID="node-section-picker-current"
                    numberOfLines={1}
                    style={{ color: tone.fg, fontSize: 15, lineHeight: 20, fontWeight: '600', flexShrink: 1, minWidth: 0 }}
                  >
                    {currentSectionMeta.label}
                  </Text>
                </View>
                <View style={localStyles.pickerRight}>
                  <Text style={{ color: subTone.subFg, fontSize: 13, lineHeight: 18 }}>全部分区</Text>
                  <Ionicons name="chevron-down" size={16} color={subTone.subFg} />
                </View>
              </>
            );
          }}
        </Pressable>
      </View>
    ) : null
  ) : (
    <View style={[localStyles.rail, { borderRightColor: pane.border }, workspace && { backgroundColor: pane.card, width: Math.max(184, ds(188)) }]} testID="node-section-nav">
      <ScrollView showsHorizontalScrollIndicator={false} contentContainerStyle={localStyles.railList}>
        {sectionMeta.map(item => {
          const isActive = item.key === section;
          const danger = item.key === 'danger';
          const railFocusKey = `rail:${item.key}`;
          return (
            <Pressable
              key={item.key}
              testID={`node-section-rail-${item.key}`}
              accessibilityRole="tab"
              accessibilityState={{ selected: isActive }}
              aria-selected={isActive}
              accessibilityLabel={item.label}
              onPress={() => { if (item.key !== section) guardLeave(() => setActiveSection(item.key)); }}
              onFocus={(e: any) => {
                const el = e?.currentTarget ?? e?.target ?? e?.nativeEvent?.target;
                if (Platform.OS !== 'web' || typeof el?.matches !== 'function' || el.matches(':focus-visible')) {
                  setFocusedHeaderKey(railFocusKey);
                }
              }}
              onBlur={() => setFocusedHeaderKey(prev => (prev === railFocusKey ? null : prev))}
              style={({ pressed, hovered }: any) => {
                const st = pressed ? 'pressed' : hovered ? 'hovered' : 'default';
                const tone = resolveNodeRailItemColors(pane, currentMode, { danger, active: isActive, state: st });
                return [
                  localStyles.railItem,
                  workspace && (item.key === 'tasks' || item.key === 'permissions') && { marginTop: spacing.md },
                  touch && localStyles.railItemTouch,
                  webFocusReset,
                  (isActive || hovered || pressed) && { backgroundColor: tone.bg },
                  workspace && isActive && !danger && !hovered && !pressed && { backgroundColor: pane.tonalBg },
                  headerFocusStyle(railFocusKey, tone.focusRing),
                ];
              }}
            >
              {({ pressed, hovered }: any) => {
                const st = pressed ? 'pressed' : hovered ? 'hovered' : 'default';
                const tone = resolveNodeRailItemColors(pane, currentMode, { danger, active: isActive, state: st });
                return (
                  <>
                    <Ionicons name={item.icon as any} size={workspace ? 17 : 16} color={workspace && isActive && !danger ? pane.accent : tone.iconFg} />
                    <Text
                      testID={`node-section-rail-${item.key}-label`}
                      style={{ color: workspace && isActive && !danger ? pane.accent : tone.fg, fontSize: typeScale.body, fontWeight: isActive ? weight.strong : weight.regular }}
                      numberOfLines={1}
                    >
                      {item.label}
                    </Text>
                  </>
                );
              }}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );

  const card = {
    backgroundColor: colors.card,
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  } as const;
  const cloneGate = cloneAvailability({
    pending: nodeListState === 'loading',
    nodeId: node?.node_id,
    daemonNodeId: node?.lifecycle_daemon_node_id,
    hostSupervisor: node ? isHostSupervisorNode(node) : false,
  });
  // #1524 —— 共用目录提示需要源节点的工作目录。Hub 目前不保证暴露这一格：
  // 有（节点行上的 workdir，或 config_snapshot.flags.workdir/cwd）就传，取不到就让对话框退化到只写 alias。
  const cloneSourceWorkdir = (() => {
    const flags = (node?.config_snapshot?.flags ?? {}) as Record<string, unknown>;
    const raw = (node as unknown as { workdir?: unknown } | undefined)?.workdir ?? flags.workdir ?? flags.cwd;
    return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
  })();
  const cloneSource = node?.node_id && node.lifecycle_daemon_node_id && !isHostSupervisorNode(node)
    ? { nodeId: node.node_id, alias: node.alias, name: node.node_name?.trim() || node.alias, daemonNodeId: node.lifecycle_daemon_node_id, workdir: cloneSourceWorkdir }
    : null;

  const departmentRow = section === 'overview' && department ? (() => {
    const readonlyReason = !deptEditable ? t(departmentReadonlyReasonKey(orgTree)) : null;
    const displayNote = deptNote ?? readonlyReason;
    return (
      <>
        <Pressable
          testID={DEPARTMENT_ROW_TESTID}
          accessibilityRole={deptEditable ? 'button' : 'text'}
          accessibilityLabel={`${t('nodeDepartment.row')}：${department}`}
          onPress={() => {
            if (!deptEditable) {
              setDeptNote(t(departmentReadonlyReasonKey(orgTree)));
              return;
            }
            setDeptNote(null);
            setDeptPickerOpen(true);
          }}
          onFocus={() => setFocusedHeaderKey('dept-row')}
          onBlur={() => setFocusedHeaderKey(prev => (prev === 'dept-row' ? null : prev))}
          style={({ pressed, hovered }: any) => {
            const st = pressed ? 'pressed' : hovered ? 'hovered' : 'default';
            const tone = resolveNodeDetailSurfaceColors(colors, currentMode, { kind: 'cardRow', state: st });
            return [
              localStyles.factActionRow,
              webFocusReset,
              { backgroundColor: st === 'default' ? 'transparent' : tone.bg },
              headerFocusStyle('dept-row', tone.focusRing),
            ];
          }}
        >
          {!workspace && <Text style={{ color: colors.textMuted, fontSize: typeScale.small }}>{t('nodeDepartment.row')}</Text>}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minWidth: 0 }}>
            <Text style={{ color: colors.text, fontSize: typeScale.body, flexShrink: 1, minWidth: 0 }} numberOfLines={2}>
              {department}
            </Text>
            {deptEditable ? <Ionicons name="chevron-down" size={14} color={colors.textMuted} /> : null}
          </View>
        </Pressable>
        {displayNote ? (
          <Text testID="node-department-note" style={{ color: colors.textMuted, fontSize: typeScale.small }}>{displayNote}</Text>
        ) : null}
      </>
    );
  })() : null;
  const taskShortcut = section === 'overview' && workspace ? (
    <NodeTaskShortcut narrow={paneWidth < 500} title={taskSectionTitle(s.status)} onPress={() => guardLeave(() => setActiveSection('tasks'))} />
  ) : null;

  const content = (() => {
    const promptPending = node && node.alias === alias ? promptPendingFromNode(node) : null;
    if (section === 'overview') return (
      <View style={{ gap: compact ? spacing.md : workspace ? spacing.lg : spacing.xl }}>
        {/* #5841 —— 「CLI 正在等选项」（第一期：只读可观测；null 或缺字段即收起，绝不留旧 kind）。 */}
        <PromptPendingCard promptPending={promptPending} testID="node-prompt-pending" />
        {/* admin 2026-11-15:职责介绍放在概览最上面 —— 别的节点、同事打开这个节点最先想知道的就是「它负责什么」。
            Hub 不支持（没有 description 键）就不画；readOnly 只读视图仅展示，不放行编辑入口（#6369）。 */}
        {node && 'description' in node ? (
          <NodeDescriptionCard key={node.node_id} cfg={effectiveCfg} node={node} desktopOverview={workspace} canEdit={!readOnly}
            onSaved={(description, attrsRevision) => { if (readOnly) return; setNode(prev => prev ? { ...prev, description, attrs_revision: attrsRevision } : prev); }}
            onConflict={() => { void load(); }} />
        ) : null}
        <ParallelSettingsEntry placement="overview" cfg={effectiveCfg} nodeId={effectiveNodeId} alias={alias}
          runtime={node?.runtime ?? s.runtime} readOnly={readOnly} />
        {/* #6022 / #6027 / #6115 —— Antigravity 极简双列额度卡片前移至概览首屏可见位置（展示脱敏账号并透传一键切号/重登）。 */}
        <AgyQuotaCard quota={agyQuota} testID="node-overview-agy-quota" onRelogin={canAgyRelogin ? agyDialog.show : undefined} />
        {/* #5937 —— Codex 5h/周额度苹果极简卡片（同 AGY 槽位、位于 Token 用量上方，无数据静默不占位）。 */}
        <CodexQuotaCard quota={codexQuota} agyQuota={agyQuota} variant="card" onRefreshQuota={() => { void load(); }} testID="node-overview-codex-quota" />
        {/* #6174 —— Grok 诚实额度卡片（同槽位于 Token 用量上方，无数据静默不占位）。 */}
        <GrokQuotaCard quota={grokQuota} agyQuota={agyQuota} codexQuota={codexQuota} variant="card" onRefreshQuota={() => { void load(); }} testID="node-overview-grok-quota" />
        {/* #6045 / #6054 —— 全模型通用 Token 用量卡片（紧接职责/额度卡，空态亦可展开查看）。 */}
        <TokenUsageCard usage={nodeTokenUsage} opencodeUsage={nodeOpencodeUsage} agyQuota={agyQuota} cfg={effectiveCfg} nodeId={node?.node_id ?? s?.node_id ?? null} networkId={effectiveNetworkId ?? s?.network_id ?? cfg.networkId ?? null} showWhenEmpty={Boolean(node?.node_id ?? s?.node_id)} testID="node-overview-token-usage" />
        {/* #6138 —— Codex 脱敏账号与一键 Device Code 登录卡（非 Codex 或老节点无数据时静默不占位）。 */}
        <CodexLoginCard
          projection={codexProjection}
          canTriggerLogin={canCodexLogin}
          onOpenLogin={canCodexLogin ? () => setCodexLoginOpen(true) : undefined}
          highlighted={highlightCodexLogin}
          testID="node-overview-codex-login"
        />
        {/* #6175 —— Grok 脱敏账号与一键 Device Code 登录卡（含 readOnly nodeInfo 视图，非 Grok 或无投影时静默不占位）。 */}
        <GrokLoginCard
          projection={grokProjection}
          canTriggerLogin={canGrokLogin}
          onOpenLogin={canGrokLogin ? () => setGrokLoginOpen(true) : undefined}
          testID="node-overview-grok-login"
        />
        {!workspace && <View>
          <SectionTitle title="概览" />
          <View testID="node-overview-facts-card" style={{ backgroundColor: colors.card, borderRadius: radius.control, paddingHorizontal: spacing.lg, paddingVertical: spacing.xs }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {primary.map((fact, index) => {
              if (fact.label === '所属部门' && department) {
                return (
                  <View key={fact.label} style={factCellStyle(factColumns, index)}>
                    {departmentRow}
                  </View>
                );
              }
              if (fact.label === '创建来源') {
                return (
                  <View
                    key={fact.label}
                    testID="node-detail-creator-badge"
                    style={factCellStyle(factColumns, index)}
                  >
                    <Text style={{ color: colors.textMuted, fontSize: typeScale.small }}>创建来源</Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minWidth: 0 }}>
                      <Ionicons name="git-branch-outline" size={13} color={colors.textMuted} />
                      <Text style={{ color: colors.text, fontSize: typeScale.body, flexShrink: 1, minWidth: 0 }} numberOfLines={2}>
                        {factText(fact.value)}
                      </Text>
                    </View>
                  </View>
                );
              }
              return <FactCell key={fact.label} fact={fact} index={index} columns={factColumns} />;
            })}
            {creatorBadge && !primary.some(f => f.label === '创建来源') ? (
              <View
                testID="node-detail-creator-badge"
                style={factCellStyle(factColumns, primary.length)}
              >
                <Text style={{ color: colors.textMuted, fontSize: typeScale.small }}>创建来源</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minWidth: 0 }}>
                  <Ionicons name="git-branch-outline" size={13} color={colors.textMuted} />
                  <Text style={{ color: colors.text, fontSize: typeScale.body, flexShrink: 1, minWidth: 0 }} numberOfLines={2}>
                    {creatorBadge}
                  </Text>
                </View>
              </View>
            ) : null}
          </View>
          {secondary.length ? (
            <View style={{ marginTop: spacing.xs }}>
              <Pressable
                testID="node-overview-more-facts"
                onPress={() => setShowMoreFacts(v => !v)}
                accessibilityRole="button"
                accessibilityState={{ expanded: showMoreFacts }}
                onFocus={() => setFocusedHeaderKey('more-facts')}
                onBlur={() => setFocusedHeaderKey(prev => (prev === 'more-facts' ? null : prev))}
                style={({ pressed, hovered }: any) => {
                  const st = pressed ? 'pressed' : hovered ? 'hovered' : 'default';
                  const tone = resolveNodeDetailSurfaceColors(colors, currentMode, { kind: 'iconOnBg', state: st });
                  return [
                    localStyles.moreFactsBtn,
                    webFocusReset,
                    { backgroundColor: st === 'default' ? 'transparent' : tone.bg },
                    headerFocusStyle('more-facts', focusRingOnBg),
                  ];
                }}
              >
                <Text style={{ color: accentOnBg, fontSize: typeScale.small, fontWeight: weight.strong }}>
                  {showMoreFacts ? '收起更多信息' : `更多信息(${secondary.length})`}
                </Text>
              </Pressable>
              {showMoreFacts ? (
                <View testID="node-overview-secondary-facts-card" style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                  {secondary.map((fact, index) => <FactCell key={fact.label} fact={fact} index={index} columns={factColumns} />)}
                </View>
              ) : null}
            </View>
          ) : null}
          </View>
        </View>}
        {!workspace && <NodeWorktreeCard metadata={worktreeMeta} testID="node-overview-worktree" />}
        {/* #6369 —— 重启 / 停止仅在非 readOnly「节点详情」渲染；只读「节点信息」视图严格隐藏写操作，保留任务快捷入口。 */}
        {backgroundTarget ? <NodeSessionControl key={JSON.stringify([effectiveCfg.serverUrl, effectiveCfg.token, backgroundTarget])} cfg={effectiveCfg} target={backgroundTarget} /> : null}
        {!readOnly && control ? (
          <View>
            {!workspace && <SectionTitle title={t('nodeControl.title')} />}
            <NodeControlCard
              leading={taskShortcut}
              view={control}
              compact={compact}
              readOnly={readOnly}
              onRestart={() => { if (readOnly) return; setPendingAction('restart_node'); }}
              onStop={() => { if (readOnly) return; setPendingAction('stop_node'); }}
              onAdopt={() => { if (readOnly) return; setAdoptOpen(true); }}
              adoptOpen={adoptOpen && control.mode !== 'managed'}
              adoptSlot={node ? <NodeAdoptionControls key={JSON.stringify(['overview', effectiveCfg.serverUrl, effectiveCfg.token, effectiveCfg.networkId, node.node_id])} cfg={effectiveCfg} node={node} online={online} hostname={node.hostname ?? s.hostname} initialDialog="adopt" onRefresh={() => { void load(); }} /> : null}
              message={actionMessage && section === 'overview' ? (
                <Text testID="node-control-action-message" style={{ color: { ok: colors.running, warn: colors.blocked, error: colors.failed }[actionMessageTone(actionMessage)], fontSize: typeScale.small, lineHeight: 18 }}>{actionMessage}</Text>
              ) : null}
            />
          </View>
        ) : taskShortcut}
        {workspace && (
          <NodeOverviewTable primary={primary} secondary={secondary} creator={creatorBadge}
            department={departmentRow} narrow={paneWidth < 595} expanded={showMoreFacts}
            toggle={() => setShowMoreFacts(v => !v)} />
        )}
        {workspace && <NodeWorktreeCard metadata={worktreeMeta} testID="node-overview-worktree" />}
        {/* #4987 —— 收件箱待处理可见入口（接入 GET /api/inbox，严格区分 0 条与 403 无权限）。 */}
        <NodeInboxSection
          cfg={effectiveCfg}
          alias={alias}
          initialPending={readSessionInboxPending(s)}
          testID="node-overview-inbox"
        />
        {/* #6389 PR5a/5b —— MCP 健康与通信/权限/上传白名单可视化配置面板。 */}
        <View testID="node-overview-mcp-section">
          <SectionTitle title={t('nodeMcp.title')} hint={t('nodeMcp.sectionHint')} />
          <NodeMcpHealthCard
            view={buildNodeMcpPanelView({ node, session: s, nodeConfig, configState: nodeConfigState })}
            compact={compact}
            readOnly={readOnly}
            canRestart={!readOnly && control?.restart.enabled === true}
            restartDisabledReason={control?.restart.reason}
            onRestart={!readOnly && control ? () => { if (readOnly) return; setPendingAction('restart_node'); } : undefined}
            refreshing={nodeConfigState === 'loading'}
            onRefresh={() => {
              void load();
              setNodeConfigRefreshSeq(n => n + 1);
            }}
            onOpenPermissions={
              !readOnly && sectionMeta.some(item => item.key === 'permissions')
                ? () => setActiveSection('permissions')
                : undefined
            }
            editAvailability={resolveNodeMcpEditAvailability({ readOnly, node, nodeConfig, configState: nodeConfigState })}
            initialEditDraft={buildNodeMcpEditDraft({ node, nodeConfig })}
            peerSuggestions={knownNames.filter(name => name !== alias)}
            onSaveConfig={
              !readOnly && node
                ? async (plan: NodeMcpEditPlan) => {
                    const outcome = await executeNodeMcpConfigSave(plan, {
                      putPermissionMode: async (mode) => {
                        const res = await putNodePermissionMode(effectiveCfg, node.node_id, mode);
                        if (res.ok) setNode(prev => (prev ? { ...prev, permission_mode: mode } : prev));
                        return res;
                      },
                      putPeerAllowlist: async (peers) => {
                        const res = await putNodePeerAllowlist(effectiveCfg, node.node_id, peers);
                        if (res.ok) setNode(prev => (prev ? { ...prev, peer_allowlist: res.peers } : prev));
                        return res;
                      },
                      updateConfig: async (patch) => {
                        const baseRevision = nodeConfig?.config_revision ?? node.config_revision ?? 0;
                        return updateNodeConfig(effectiveCfg, {
                          nodeId: node.node_id,
                          baseRevision,
                          patch,
                        });
                      },
                    });
                    if (outcome.ok || outcome.errorKind === 'conflict' || outcome.partialApplied.length > 0) {
                      void load();
                      setNodeConfigRefreshSeq(n => n + 1);
                    }
                    return outcome;
                  }
                : undefined
            }
          />
        </View>
        {/* Hub #3711 —— 机器别名（按 hostname）。放在「重启/停止」之后：那张卡是主人上来就要点的，
            手机上别被一张低频设置卡挤到首屏之外。只读页（聊天里的节点信息）不出现编辑入口。 */}
        {!readOnly && node?.hostname ? <MachineAliasCard cfg={cfg} hostname={node.hostname} /> : null}
        {!readOnly ? (
          <View>
            <SectionTitle title={t('nodeClone.title')} hint={t('nodeClone.sectionHint')} />
            <View testID="node-clone-card" style={[card, { paddingVertical: spacing.md, gap: spacing.sm }]}>
              <Text style={{ color: colors.textSecondary, fontSize: typeScale.body, lineHeight: 20 }}>{t('nodeClone.cardBody')}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                <CloneNodeButton testID="node-clone-open" disabled={!cloneGate.enabled} onPress={() => { setCloneNotice(null); setCloneOpen(true); }} />
                {supportsNodeSourceFork({ runtime: node?.runtime, agent: s?.agent, opencodeGeneration: node?.opencode_generation, sessionId: s?.session_id }) ? (
                  <CloneNodeButton testID="node-clone-fork-open" label={t('nodeClone.forkOpen')} tone="neutral" disabled={false} onPress={() => setSourceForkOpen(true)} />
                ) : null}
              </View>
              {cloneGate.reasonKey ? (
                <Text testID="node-clone-reason" style={{ color: colors.textMuted, fontSize: typeScale.small, lineHeight: 18 }}>{t(cloneGate.reasonKey)}</Text>
              ) : null}
              {cloneNotice ? (
                <Text testID="node-clone-message" style={{ color: cloneNotice.demo || cloneNotice.pending ? colors.blocked : colors.running, fontSize: typeScale.small, lineHeight: 18 }}>{cloneNotice.text}</Text>
              ) : null}
            </View>
          </View>
        ) : null}
        {/* #1510 — 节点自己上报的 Hub 链路形态。只提示，不拦截。 */}
        {(() => {
          const hint = envTransportHint(s.env_transport);
          if (hint.kind === 'unknown') return null;
          return (
            <Text
              testID={`node-env-transport-${hint.kind}`}
              style={{ color: hint.kind === 'warn' ? colors.blocked : colors.textSecondary, fontSize: typeScale.small, lineHeight: 18 }}
            >
              {hint.text}
            </Text>
          );
        })()}
        {/* #1474 — env key NAMES only. `undefined` means this hub/node predates
            the field: render nothing rather than claiming "no secrets". */}
        {(() => {
          const v = parseSecretKeys(s.secret_keys);
          if (v.kind === 'unknown') return null;
          return (
            <View>
              <SectionTitle title="密钥（仅名字）" hint="节点本机 secrets.env 里的 key 名。**值永远不显示**，这里只用于确认「这台机器有没有配」。 Hub 不持有这些值。" />
              <View testID="node-secret-keys-card" style={[card, { paddingVertical: spacing.md, gap: spacing.xs }]}>
                {v.kind === 'none' ? (
                  <Text testID="node-secret-keys-none" style={{ color: colors.textMuted, fontSize: typeScale.small }}>该节点没有配置密钥。</Text>
                ) : (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
                    {v.keys.map(k => (
                      <Text key={k} testID={`node-secret-key-${k}`} style={{ color: colors.text, fontSize: typeScale.small, backgroundColor: colors.groupedRow, borderRadius: radius.mark, paddingHorizontal: spacing.sm, paddingVertical: 2 }}>{k}</Text>
                    ))}
                  </View>
                )}
              </View>
            </View>
          );
        })()}
        {!workspace && <View>
          <SectionTitle title={taskSectionTitle(s.status)} />
          <View style={[card, { paddingVertical: spacing.md }]}>
            {/* 2026-11-20（负责人定）：session.task 是节点自己上报的进度，协同时可能是本机 TUI 的提示词，
                别的用户不该看到正文；这里只留状态说明，运行记录去「任务」分区看。 */}
            <Text testID="node-task-hidden" style={{ color: colors.textMuted, fontSize: typeScale.small }}>
              {s.task && s.task.trim().length > 0 ? '节点在忙；任务内容不在客户端展示，运行记录见「任务」分区。' : '节点还没有上报任务。完整记录见「任务」分区。'}
            </Text>
          </View>
        </View>}
        {!readOnly ? <AvatarEditSection cfg={effectiveCfg} alias={s.alias} node={avatarNode} editor={avatarEditor} /> : null}
      </View>
    );
    if (section === 'model') return (
      <View>
        <SectionTitle
          title="模型与运行时"
          hint={showModelInfo ? resolveNodeHotConfig({ node, session: s, v2: node ? isOpenCodeV2Node(node) : false }).sectionHint(readOnly) : t('settings.modelDisplay.hidden')}
        />
        <View style={[card, { flexDirection: 'row', flexWrap: 'wrap' }]}>
          {runtimeFacts.map((fact, index) => <FactCell key={fact.label} fact={fact} index={index} columns={factColumns} />)}
        </View>
        {/* #4463 —— 版本配对不成立时，用户先要知道「这台到底跑的是什么」。
            只显示节点自报的两个版本 + 权威指向（anet pair）；
            刻意不给安装命令：两个包独立发 tag，拼出来的配对可能不成立。 */}
        <View testID="node-version-pair" style={[card, { marginTop: spacing.sm, gap: spacing.xs }]}>
          <Text style={{ color: colors.textSecondary, fontSize: typeScale.small }}>这台节点在跑的版本</Text>
          {versionPair.kind === 'ready' ? (
            <>
              <Text selectable testID="node-version-pair-values" style={{ color: colors.text, fontSize: typeScale.small, lineHeight: 18 }}>
                {[
                  `CLI ${versionPair.cliVersion ?? '未上报'}`,
                  `agent-node ${versionPair.nodeVersion ?? '未上报'}`,
                ].join(' · ')}
              </Text>
              <Text style={{ color: colors.textMuted, fontSize: typeScale.small, lineHeight: 18 }}>{versionPair.guidance}</Text>
            </>
          ) : (
            <Text testID="node-version-pair-unknown" style={{ color: colors.textMuted, fontSize: typeScale.small, lineHeight: 18 }}>
              {`版本未知（${versionPair.missing.map(m => (m === 'cli' ? 'CLI' : 'agent-node')).join(' / ') || '上报值不合法'}）。${versionPair.guidance}`}
            </Text>
          )}
        </View>
        {/* board #694 / #6369 —— 非只读视图给指路,点了回概览操作节点。 */}
        {!readOnly && control ? (
          <Pressable testID="node-model-control-pointer" accessibilityRole="link" onPress={() => setActiveSection('overview')} hitSlop={8} style={{ marginTop: spacing.sm, paddingVertical: spacing.xs, flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
            <Text style={{ color: colors.textMuted, fontSize: typeScale.small }}>{t('nodeControl.pointer')}</Text>
            <Text style={{ color: colors.accent, fontSize: typeScale.small, fontWeight: weight.strong }}>{t('nodeControl.pointerOpen')} ›</Text>
          </Pressable>
        ) : null}
        {/* #6198 —— Codex 模型来源行（位于模型上方，覆盖 codex-app-server 与 codex-app-server-sdk，复用同一选择器与切回入口）。 */}
        {showModelInfo && node && codexSourceProjection.isCodex && effectiveNodeId ? (
          <CodexModelSourceRowCard
            projection={codexSourceProjection}
            effectiveModel={codexDisplayedModel}
            switchState={codexSourceSwitchState}
            canSwitch={canSwitchCodexSource}
            officialExhausted={codexOfficialExhausted}
            onOpenPicker={() => {
              setCodexSourcePickerFocus('default');
              setCodexSourcePickerOpen(true);
            }}
            onSwitchToOfficial={handleNodeSwitchToOfficial}
            onRefreshStatus={handleNodeRefreshSourceStatus}
            testID="node-model-source"
          />
        ) : null}
        {/* RFC-024 —— 不经 LLM 直接改模型;需要权威 node_id。 */}
        {node && !daemonProviderNodeRuntime(node.runtime) ? <NodeModelSection cfg={effectiveCfg} node={node} runtimeVersion={s.version} /> : null}
        {/* 2026-11-20 / #6115 — agy 登录弹层统一挂载在 NodeDetailScreen 层级，避免重复 Modal；
            当节点尚未上报 agy_quota 时仍保留轻量入口按钮，有额度卡时直接由 AgyQuotaCard 右上角触发。 */}
        {canAgyRelogin && !agyQuota ? (
          <Pressable
            testID="agy-login-open"
            accessibilityRole="button"
            onPress={agyDialog.show}
            style={({ pressed }) => [
              {
                marginTop: spacing.sm,
                alignSelf: 'flex-start',
                paddingHorizontal: spacing.md,
                paddingVertical: 8,
                borderRadius: radius.control,
                backgroundColor: colors.subtleFill,
              },
              pressed && { opacity: 0.75 },
            ]}
          >
            <Text style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>
              {t(agyLoginState === 'logged_in' ? 'agy.login.switchOpen' : 'agy.login.open')}
            </Text>
          </Pressable>
        ) : null}
        {/* #6022 / #6115 —— 展示 Antigravity 周/5 小时剩余额度、脱敏账号与一键重新登录/切换账号。 */}
        <AgyQuotaCard quota={agyQuota} testID="node-model-agy-quota" onRelogin={canAgyRelogin ? agyDialog.show : undefined} />
        {/* #5937 / #6198 —— Codex 5h/周额度卡片（与 AGY 同槽位、位于 Token 用量上方；切到全局 Provider 时提示暂不消耗并提供切回入口）。 */}
        <CodexQuotaCard
          quota={codexQuota}
          agyQuota={agyQuota}
          variant="card"
          modelSource={showModelInfo ? codexSourceProjection : null}
          fallbackBanner={showModelInfo ? codexFallbackBanner : null}
          onOpenFallbackPicker={() => {
            setCodexSourcePickerFocus('alternatives');
            setCodexSourcePickerOpen(true);
          }}
          onSwitchToOfficial={handleNodeSwitchToOfficial}
          officialExhausted={codexOfficialExhausted}
          canSwitchToOfficial={canSwitchCodexSource && codexSourceProjection.switchCapable}
          switchBusy={isCodexSourceWriteLocked(codexSourceScopeKey)}
          onRefreshQuota={() => { void load(); }}
          testID="node-model-codex-quota"
        />
        {/* #6138 —— Codex 节点模型与运行时页同步展示脱敏账号与登录入口，复用同一根级 Modal。 */}
        <CodexLoginCard
          projection={codexProjection}
          canTriggerLogin={canCodexLogin}
          onOpenLogin={canCodexLogin ? () => setCodexLoginOpen(true) : undefined}
          highlighted={highlightCodexLogin}
          testID="node-model-codex-login"
        />
        {/* #6045 / #6054 —— 模型与运行时 Tab 复用极简 Token 用量卡片与微图表（全模型可见）。 */}
        <TokenUsageCard usage={nodeTokenUsage} opencodeUsage={nodeOpencodeUsage} agyQuota={agyQuota} cfg={effectiveCfg} nodeId={node?.node_id ?? s?.node_id ?? null} networkId={effectiveNetworkId ?? s?.network_id ?? cfg.networkId ?? null} showWhenEmpty={Boolean(node?.node_id ?? s?.node_id)} testID="node-model-token-usage" />
        {showModelInfo && node && daemonProviderNodeRuntime(node.runtime) ? (
          <NodeDaemonProviderSection cfg={effectiveCfg} node={node} onManageBinding={() => setActiveSection('overview')} />
        ) : null}
        {showModelInfo && !readOnly && node && isOpenCodeV2Node(node) ? (
          <View testID="node-detail-opencode-v2-provider" style={{ marginTop: spacing.lg, gap: spacing.xs }}>
            <Text style={{ color: colors.text, fontSize: typeScale.body, fontWeight: weight.strong }}>OpenCode V2 Provider</Text>
            <OpenCodeV2ProviderPanel
              cfg={effectiveCfg}
              node={{ ...node, version: node.version ?? (s as Session & { version?: string | null }).version ?? null }}
              embedded
              onCatalogChanged={() => { void load(); }}
            />
          </View>
        ) : null}
        {node && (node.runtime === 'codex-app-server' || node.runtime === 'codex-app-server-sdk' || node.runtime === 'codex-sdk') ? (
          <>
            <NodeCodexExecutionSection cfg={effectiveCfg} node={node} />
            <NodeCodexReasoningSection cfg={effectiveCfg} node={node} />
          </>
        ) : null}
        {showModelInfo && !readOnly && node && isCodexRuntime(node.runtime) && !daemonProviderNodeRuntime(node.runtime) ? (
          <NodeCodexProviderSection runtimeId={node.runtime} serverUrl={cfg.serverUrl} />
        ) : null}
      </View>
    );
    if (section === 'secrets') return (
      <View>
        <ScopedSecretsSection
          cfg={effectiveCfg}
          daemonId={resolvedScope.daemonId}
          nodeId={effectiveNodeId}
          nodeRuntimeVersion={s.version}
          nodeSecretsCapable={resolvedScope.nodeSecretsCapable}
          secretsHotCapable={s.secrets_hot_capable === true}
          secretGrantsCapable={node?.secret_grants_capable}
          externalSecretServer={node?.external_secret_server === true || node?.config_snapshot?.external_secret_server === true}
          alias={alias}
          configUpdateCapable={node?.lifecycle_controllable ? true : configUpdateCapable}
          online={online}
        />
      </View>
    );
    if (section === 'rules') return (
      <View style={{ flex: 1 }}>
        {/* 说明收进规则区工具条的 ⓘ(09-25 紧凑化),标题下不再常驻一行。 */}
        {chrome.sectionTitle ? <SectionTitle title="规则文件" /> : null}
        {/* app#225 —— 节点规则文件（CLAUDE.md / AGENTS.md）查看/编辑。显示条件与请求目标见
            node-rules.ts rulesFileTarget:会话上报 rules_file_capable 时详情/只读页都显示
            (claude-code 会话没有 nodes 行也能按 alias 发);否则保持原行为。 */}
        {rulesTarget ? <NodeRulesSection cfg={effectiveCfg} node={rulesTarget} session={s} onDirtyChange={setRulesDirty} /> : null}
      </View>
    );
    if (section === 'skills') return (
      <View>
        <SectionTitle title="技能" />
        <NodeSkillsSection cfg={effectiveCfg} alias={alias} node={rulesTarget} session={s} readOnly={readOnly} />
      </View>
    );
    if (section === 'files') return (
      <View>
        <SectionTitle title="项目文件夹" />
        {/* 节点工作目录的只读文件树。有 nodes 行按 node_id 发(rulesTarget 带权威 node_id),否则按 alias。 */}
        <NodeFilesSection cfg={effectiveCfg} alias={alias} node={rulesTarget} session={s} treeMode={filesTree} />
      </View>
    );
    if (section === 'schedules') {
      // 执行节点按 node_id 认:nodes 行的权威 id 优先,没有再用会话上报的(节点计划的快照挂在会话上)。
      const scheduleNodeId = node?.node_id ?? s.node_id ?? null;
      // 「＋ 新建」/ 点一行 Hub 计划:就在这一页打开编辑器(NodeSchedulesSection 里的 ScheduleEditor),不切到定时任务页。
      const create = onOpenScheduled && scheduleNodeId ? () => setScheduleCreateSeq(n => n + 1) : undefined;
      return (
        <View>
          <SectionTitle
            title={t('schedules.screen.title')}
            hint={t('schedules.node.hint')}
            action={create ? (
              <Pressable onPress={create} accessibilityRole="button" accessibilityLabel={t('schedules.action.createFull')} testID="node-schedules-create" hitSlop={6}
                style={({ pressed }) => [localStyles.headerAction, { backgroundColor: colors.accent }, pressed && { opacity: 0.8 }]}>
                <Text style={{ color: colors.onAccent, fontSize: typeScale.small, lineHeight: 17, fontWeight: weight.strong }}>＋ {t('schedules.action.create')}</Text>
              </Pressable>
            ) : undefined}
          />
          {nodeListState === 'loading' && !scheduleNodeId ? (
            <ActivityIndicator color={colors.textMuted} style={{ alignSelf: 'flex-start' }} />
          ) : (
            <NodeSchedulesSection
              cfg={effectiveCfg}
              nodeId={scheduleNodeId}
              editable={!!onOpenScheduled}
              createSeq={scheduleCreateSeq}
              onOpenNodePlan={onOpenScheduled}
            />
          )}
        </View>
      );
    }
    if (section === 'logs') return (
      <View style={{ flex: 1, minHeight: 0 }}>
        <SectionTitle title="运行日志" badge={logSourceBadgeLabel(logSource)} />
        {/* 节点自己的 agent-node 运行日志末尾(只读;桌面端自动同机直连,非同机静默回退远程)。 */}
        <NodeLogsSection cfg={effectiveCfg} alias={alias} node={rulesTarget} nodeId={node?.node_id ?? s.node_id ?? null} session={s} pointer={pointerUi(desktop)} onSourceChange={setLogSource} />
      </View>
    );
    if (section === 'tasks') return (
      <View>
        {/* app#157 —— 这个节点正在跑什么、前面排着几条(只读视图也显示,它不改任何东西) */}
        <NodeTasksSection cfg={effectiveCfg} alias={alias} embedded nodeId={effectiveNodeId} readOnly={readOnly} />
      </View>
    );
    if (section === 'permissions' && node) return (
      <View>
        {!compact ? <SectionTitle title={t('nodePerm.title')} /> : null}
        <NodePermissionSection cfg={effectiveCfg} node={node} compact={compact} onReveal={revealPermission}
          onChanged={mode => setNode(prev => prev ? { ...prev, permission_mode: mode } : prev)}
          onOwnerChanged={ownerUserId => setNode(prev => prev ? { ...prev, owner_user_id: ownerUserId } : prev)} />
      </View>
    );
    // danger
    return (
      <View>
        <SectionTitle title="危险操作" hint="操作通过公开 CommHub/anet 契约执行。停止不会删除配置；有任务处理中时 Hub 会拒绝，不会自动强制。" />
        {!readOnly ? <View style={[localStyles.dangerZone, { borderColor: colors.failed }]}>
          {node && <NodeAdoptionControls key={JSON.stringify([effectiveCfg.serverUrl, effectiveCfg.token, effectiveCfg.networkId, node.node_id])} cfg={effectiveCfg} node={node} online={online} hostname={node.hostname ?? s.hostname} onRefresh={() => { void load(); }} />}
          {node && isAdopted(node) ? null : node ? (
            <View style={{ gap: spacing.md }}>
              {/* app#196 —— hub 明确说不可控时置灰。
                  🔴 undefined（旧 hub 没这个字段）按可控渲染：与升级前行为逐字相同，
                  真不行的话提交时 hub 会拒绝并显示错误 —— 宁可多让用户点一次，
                  也不能因为 hub 旧就把 11 个真正可控的节点全灰掉。
                  board #586 —— 重启和停止 / 删除分开判:手动启动的节点在线且报了 config_update_capable 就能重启
                  (节点自己 exit 75,不需要 daemon);判据见 node-danger-actions.ts。置灰一律写一句原因。 */}
              <View style={localStyles.actionRow}>
                {/* board #585 —— 节点没在跑时才出现;手动启动的节点置灰,下面一句说去那台机器上 anet node start。 */}
                {danger.start.visible ? (
                  <NodeActionButton label="启动节点" tone="primary" disabled={!danger.start.enabled} disabledHint={danger.start.reason} onPress={() => setPendingAction('start_node')} />
                ) : null}
                <NodeActionButton label="重启节点" tone="neutral" disabled={!danger.restart.enabled} disabledHint={danger.restart.reason} onPress={() => setPendingAction('restart_node')} />
                <NodeActionButton label="停止节点" tone="caution" disabled={!danger.stop.enabled} disabledHint={danger.stop.reason} onPress={() => setPendingAction('stop_node')} />
                <NodeActionButton label="删除节点" tone="danger" disabled={!danger.stopDelete.enabled} disabledHint={danger.stopDelete.reason} onPress={() => { setRemoveWorktree(false); setPendingAction('delete_node'); }} />
              </View>
              {danger.start.reason || danger.restart.reason || danger.stop.reason || danger.stopDelete.reason ? (
                <View style={{ gap: spacing.xs }} testID="node-danger-reasons">
                  {danger.start.visible && danger.start.reason ? (
                    <Text testID="node-danger-start-reason" style={{ color: colors.textMuted, fontSize: typeScale.small, lineHeight: 18 }}>{danger.start.reason}</Text>
                  ) : null}
                  {danger.restart.reason ? (
                    <Text testID="node-danger-restart-reason" style={{ color: colors.textMuted, fontSize: typeScale.small, lineHeight: 18 }}>重启：{danger.restart.reason}</Text>
                  ) : null}
                  {/* #715 复审 —— daemon 管的节点停了:停止置灰的那句(手动启动的走下面那行,不重复)。 */}
                  {danger.stop.reason && danger.stop.reason !== danger.stopDelete.reason ? (
                    <Text testID="node-danger-stop-state-reason" style={{ color: colors.textMuted, fontSize: typeScale.small, lineHeight: 18 }}>停止：{danger.stop.reason}</Text>
                  ) : null}
                  {danger.stopDelete.reason ? (
                    <Text testID="node-danger-stop-reason" style={{ color: colors.textMuted, fontSize: typeScale.small, lineHeight: 18 }}>
                      {danger.stopDelete.reason}可在那台机器上执行 `anet node stop {alias}`。
                    </Text>
                  ) : null}
                </View>
              ) : null}
              {actionMessage ? (
                <Text testID="node-danger-action-message" style={{ color: { ok: colors.running, warn: colors.blocked, error: colors.failed }[actionMessageTone(actionMessage)], fontSize: typeScale.small, lineHeight: 18 }}>{actionMessage}</Text>
              ) : null}
            </View>
          ) : (
            <Text style={{ color: colors.textMuted, fontSize: typeScale.small }}>{nodeIdentityNotice(s, node, nodeListState)}</Text>
          )}
        </View> : null}
      </View>
    );
  })();

  const column = (
    // 运行日志:列的高度按可用空间定(flexBasis 0 + minHeight 0),不按内容撑开 —— 否则 2000 行日志把列撑到几万像素,
    // 日志区自己的 ScrollView 永远不滚、打开时也停不到最新一行。
    <View style={{ flexGrow: 1, width: '100%', maxWidth: nodePageColumnMaxWidth(section, filesTree),
      alignSelf: compact || section === 'files' || section === 'logs' ? 'flex-start' : 'center',
      ...(section === 'logs' ? { flexBasis: 0, minHeight: 0 } : null) }} testID="node-page-content" ref={pageColumn}>
      {content}
    </View>
  );
  return (
    // 规则分区在原生端打字时:键盘把页面底部顶上来(Android edge-to-edge 下 adjustResize 不生效,同 ChatScreen 的做法),
    // 编辑框底边和光标所在行不被键盘盖住;别的分区不启用,行为不变。
    <KeyboardAvoidingView
      style={[styles.root, section === 'permissions' && { backgroundColor: pane.bg },
        Platform.OS !== 'web' && section === 'rules' ? iosKeyboard.style : null]}
      // Android: 只在键盘真弹着时启用 —— RN 的 KAV 收起键盘时不归零 padding,会留一条键盘高的空白(见 keyboard-visibility.ts)。
      enabled={keyboardAvoidEnabled(Platform.OS, keyboardVisible, Platform.OS !== 'web' && section === 'rules')}
      behavior={iosKeyboard.handled ? undefined : 'padding'}
      keyboardVerticalOffset={Platform.OS === 'android' ? (StatusBar.currentHeight ?? 0) : 0}
    >
      {iosKeyboard.probe}
      {avatarNode && avatarEditor.visible ? (
        <NodeAvatarDialog cfg={effectiveCfg} node={avatarNode} close={avatarEditor.close}
          onSaved={avatar_url => setNode(prev => prev?.node_id === avatarNode.node_id ? { ...prev, avatar_url } : prev)} />
      ) : null}
      {workspace && chrome.headerCard ? (
        <View testID="screen-header" style={{ zIndex: 1 }} accessibilityLabel={readOnly ? '节点信息' : '节点详情'}>{headerCard}</View>
      ) : <>{header}{chrome.headerCard ? headerCard : null}</>}
      <View style={{ flex: 1, flexDirection: compact ? 'column' : 'row', minHeight: 0,
        backgroundColor: workspace ? pane.bg : undefined }}>
        {nav}
        {/* 内容列随窗口变宽、到 NODE_PAGE_CONTENT_MAX_WIDTH 封顶并居中(Vincent 09-24「空了」:
            原来 maxWidth 880 贴左,2000px 宽窗右边空一大片)。
            规则文件分区整页不滚(nodePageScrolls):工具条钉在上面,阅读区 / 编辑框自己滚 ——
            包在 ScrollView 里时手机上一滑就把「阅读/编辑」「保存」滚出屏幕(2026-09-26 小米折叠屏)。 */}
        {pageScrolls ? (
          <ScrollView ref={pageScroll} style={{ flex: 1 }} onLayout={e => setPaneWidth(e.nativeEvent.layout.width)}
            contentContainerStyle={compact
              ? { flexGrow: 1, paddingHorizontal: 16, paddingTop: 12, paddingBottom: spacing.xl * 2 }
              : { flexGrow: 1, padding: contentPadding, paddingBottom: spacing.xl * 2 }}>
            {column}
          </ScrollView>
        ) : (
          <View style={{ flex: 1, minHeight: 0, paddingHorizontal: compact ? 16 : contentPadding, paddingVertical: compact ? 12 : contentPadding }} onLayout={e => setPaneWidth(e.nativeEvent.layout.width)} testID="node-page-fixed">
            {column}
          </View>
        )}
      </View>

      {/* 规则文件有没保存的草稿,又要切分区 / 返回。 */}
      {pendingLeave && (
        <RulesDiscardDialog
          onKeep={() => setPendingLeave(null)}
          onDiscard={() => { setPendingLeave(null); setRulesDirty(false); pendingLeave(); }}
        />
      )}

      <Modal transparent visible={!!pendingAction && !readOnly} onRequestClose={() => { setPendingAction(null); setRemoveWorktree(false); }} animationType="fade">
        <ModalKeyboardAvoider scrim="rgba(0,0,0,0.55)">
        <View style={[{ flex: 1, alignItems: 'center', justifyContent: 'center' }, withBasePadding(dialogSafe, spacing.xl)]}>
          <View style={{ width: '100%', maxWidth: 420, borderRadius: radius.surface, backgroundColor: colors.card, padding: spacing.xl, gap: spacing.md, ...elevated('floating') }}>
            <Text style={{ color: colors.text, fontSize: 17, fontWeight: '600' }}>
              {pendingAction === 'start_node' ? '启动节点？' : pendingAction === 'restart_node' ? '重启节点？' : pendingAction === 'stop_node' ? '停止节点？' : '删除节点？'}
            </Text>
            <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 19 }}>
              {pendingAction === 'delete_node' ? `删除会撤销节点身份。请输入别名“${alias}”确认；节点配置默认备份保留。` : pendingAction === 'start_node' ? `目标：${alias}。由它所在机器上的 daemon 启动，提交后这里会等它上线。` : `目标：${alias}。请求提交后请等待节点状态刷新。`}
            </Text>
            {pendingAction === 'delete_node' ? (
              <TextInput value={confirmAlias} onChangeText={setConfirmAlias} autoCapitalize="none" placeholder={alias} placeholderTextColor={colors.textMuted} style={{ color: colors.text, borderWidth: 1, borderColor: colors.border, borderRadius: radius.control, padding: spacing.md }} />
            ) : null}
            {pendingAction === 'delete_node' && worktreeMeta ? (
              <DeleteNodeWorktreeCheckbox
                checked={removeWorktree}
                onToggle={() => setRemoveWorktree(v => !v)}
              />
            ) : null}
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm }}>
              <Pressable style={styles.retryBtn} onPress={() => { setPendingAction(null); setConfirmAlias(''); setRemoveWorktree(false); }}><Text style={styles.retryBtnText}>返回</Text></Pressable>
              <Pressable
                style={[styles.retryBtn, pendingAction === 'delete_node' && { backgroundColor: colors.card, borderColor: colors.failed, borderWidth: 1 }, (actionBusy || (pendingAction === 'delete_node' && confirmAlias !== alias)) && { opacity: 0.4 }]}
                disabled={actionBusy || (pendingAction === 'delete_node' && confirmAlias !== alias)}
                onPress={() => void executeLifecycle()}
              >
                <Text style={[styles.retryBtnText, pendingAction === 'delete_node' && { color: colors.failed }]}>{actionBusy ? '提交中…' : '确认'}</Text>
              </Pressable>
            </View>
          </View>
        </View>
        </ModalKeyboardAvoider>
      </Modal>

      {sourceForkOpen && node && s?.session_id ? (
        <SourceForkDialog
          cfg={effectiveCfg}
          sourceNodeId={node.node_id}
          networkId={effectiveNetworkId ?? null}
          sessionId={s.session_id}
          onClose={() => setSourceForkOpen(false)}
        />
      ) : null}
      {deptPickerOpen ? (
        <NodeDepartmentPicker
          cfg={effectiveCfg}
          networkId={effectiveNetworkId ?? ''}
          nodeId={effectiveNodeId ?? null}
          org={orgTree}
          departmentId={explicitDepartmentId}
          onClose={() => setDeptPickerOpen(false)}
          onResult={(key, detail) => {
            setDeptPickerOpen(false);
            if (!key) {
              setDeptNote(t('nodeDepartment.saved'));
              // #4863：保存成功后回读一次最新节点归属，确保节点页概览行即时刷新（不靠本地猜测）。
              void fetchHubNode(effectiveCfg, effectiveNodeId ? { nodeId: effectiveNodeId, force: true } : { alias, force: true })
                .then(({ node: updated }) => {
                  if (!updated) return;
                  setNode(updated);
                  setDepartment(departmentDisplayLabel(orgTree, updated.department_id ?? null, t('nodeDepartment.unassigned')));
                })
                .catch(() => {});
              return;
            }
            // 403 时把 Hub 原文附在后面（不吞成「失败」）。
            setDeptNote(detail ? `${t(key)}（Hub：${detail}）` : t(key));
          }}
        />
      ) : null}
      {cloneOpen && cloneSource ? (
        <CloneNodeDialog
          cfg={effectiveCfg}
          source={cloneSource}
          takenNames={knownNames}
          onClose={() => setCloneOpen(false)}
          onDone={outcome => {
            setCloneNotice({ demo: outcome.demo, pending: outcome.pending, text: cloneNoticeMessage(outcome, t) });
          }}
        />
      ) : null}
      {agyDialog.open ? (
        <AgyLoginCard
          cfg={effectiveCfg}
          nodeId={agyDialog.nodeId}
          alias={s.alias}
          loginState={agyLoginState}
          account={agyAccount.account}
          hideTrigger
          open={agyDialog.open}
          onClose={agyDialog.close}
          onDone={() => {
            if (agySnapshot) setAgySwitch({ scope: agyScope, observedAt: agySnapshot.observed_at });
            void load();
          }}
        />
      ) : null}
      {canCodexLogin && effectiveNodeId ? (
        <CodexLoginModal
          cfg={effectiveCfg}
          nodeId={effectiveNodeId}
          alias={s.alias}
          loginState={codexProjection.state}
          open={codexLoginOpen}
          onClose={() => setCodexLoginOpen(false)}
          onDone={() => { void load(); }}
        />
      ) : null}
      {/* #6198 — Codex 官方账号 ↔ 全局 Provider 共享选择器（与 ChatInfo / 聊天底栏共用同一组件与状态机）。 */}
      {showModelInfo && codexSourceProjection.isCodex && effectiveNodeId ? (
        <CodexModelSourcePicker
          visible={codexSourcePickerOpen}
          desktop={desktop}
          cfg={effectiveCfg}
          nodeId={effectiveNodeId}
          projection={codexSourceProjection}
          effectiveModel={codexDisplayedModel}
          officialModels={codexOfficialModels}
          codexQuota={codexQuota}
          rawQuota={codexRawQuota}
          authorized={canSwitchCodexSource}
          canManageHubProviders={canManageCodexHubProviders}
          initialFocusGroup={codexSourcePickerFocus}
          onOpenHubProviders={onOpenHubProviders}
          readSnapshot={readNodeCodexSourceSnapshot}
          onConfirmed={() => { void load(); }}
          returnFocusSelector='[data-testid="node-model-source-row"]'
          onClose={() => setCodexSourcePickerOpen(false)}
        />
      ) : null}
      {canGrokLogin && effectiveNodeId ? (
        <GrokLoginModal
          cfg={effectiveCfg}
          nodeId={effectiveNodeId}
          alias={s.alias}
          loginState={grokProjection.state}
          account={grokProjection.account}
          desktop={desktop}
          open={grokLoginOpen}
          returnFocusSelector='[data-testid="node-overview-grok-login-action"]'
          successFocusSelector='[data-testid="node-overview-grok-login-action"]'
          onClose={() => setGrokLoginOpen(false)}
          onDone={() => { void load(); }}
        />
      ) : null}
      <NodeSectionPickerSheet
        open={compact && sectionSheetOpen}
        visibleSections={visibleSections}
        sectionLabel={sectionLabel}
        activeSection={section}
        onSelect={next => {
          setSectionSheetOpen(false);
          if (next !== section) guardLeave(() => setActiveSection(next));
        }}
        onClose={() => setSectionSheetOpen(false)}
      />
      <NodeDetailMoreSheet
        open={compact && moreSheetOpen}
        canOpenChat={canOpenChat}
        openChatLabel={t('chat.sender.message')}
        onCopyAlias={() => { void copyAlias(); }}
        onCopyDiagnostics={() => { void copyDiagnostics(); }}
        onOpenChat={openNodeChat}
        onClose={() => setMoreSheetOpen(false)}
      />
    </KeyboardAvoidingView>
  );
}

// Rebuilt on every restyle: it reads `spacing` (density-scaled) and ds() (src/ui-scale.ts).
const makeLocalStyles = () => StyleSheet.create({
  headerCard: {
    zIndex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.lg,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
    borderBottomWidth: 1,
  },
  compactHeaderWrap: {
    zIndex: 1,
    paddingTop: 12,
    paddingBottom: 8,
    paddingHorizontal: 16,
  },
  compactHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minWidth: 0,
  },
  compactIdentityCol: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  identityLine1: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
  },
  statusInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 0,
  },
  avatarHitCompact: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarHitDesktop: {
    width: 56,
    height: 56,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  iconHit44: {
    width: 44,
    height: 44,
    borderRadius: radius.item,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  desktopHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    flex: 1,
    minWidth: 0,
  },
  desktopHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexShrink: 0,
  },
  desktopQuotaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flexShrink: 0,
  },
  desktopActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  openChatBtn: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.item,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    flexShrink: 0,
  },
  pickerWrap: {
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  pickerTrigger: {
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  pickerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
  },
  pickerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  factActionRow: {
    minHeight: 44,
    paddingVertical: 4,
    paddingHorizontal: 4,
    marginHorizontal: -4,
    borderRadius: radius.item,
    justifyContent: 'center',
    gap: 2,
  },
  moreFactsBtn: {
    alignSelf: 'flex-start',
    minHeight: 44,
    paddingHorizontal: 6,
    marginHorizontal: -6,
    borderRadius: radius.item,
    justifyContent: 'center',
  },
  rail: {
    width: ds(200),
    borderRightWidth: 1,
    paddingTop: spacing.md,
  },
  railList: { paddingHorizontal: spacing.sm, gap: 2 },
  railItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: Math.max(44, ds(44)),
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.item,
  },
  // Android two-pane (touch): Material's 48 dp minimum for the rail, 40 dp for the chip row.
  railItemTouch: { minHeight: ds(48, 44) },
  tabTouch: { minHeight: ds(40, 36), justifyContent: 'center' },
  // 不高于分区标题那一行(≈ 21px):否则标题行被撑高,「定时任务」标题会比其它分区的标题低几像素。
  headerAction: {
    borderRadius: radius.item,
    paddingHorizontal: spacing.md,
    paddingVertical: 2,
  },
  dangerZone: {
    borderWidth: 1,
    borderRadius: radius.surface,
    padding: spacing.lg,
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
  },
  actionButton: {
    minWidth: ds(92),
    height: ds(34),
    borderRadius: radius.control,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionButtonPressed: {
    opacity: 0.68,
    transform: [{ scale: 0.98 }],
  },
  actionButtonText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
});
let localStyles = makeLocalStyles();
onThemeChange(() => { localStyles = makeLocalStyles(); });
