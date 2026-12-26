// ANet Hub 服务器管理 → 环境变量/密钥（#1479 / #909 + Phase 1/2 声明式授权 + #5924 分组筛选与批量授权）。
//
// 安全边界：
//   · 这一页只展示键名、授权状态与元数据，值永远不会显示；新增 / 替换 / 删除密钥值在「Hub 令牌 · API 密钥库」。
//   · 渐进双轨兼容：老 Hub 缺 group_name 字段时自动隐藏分组筛选；批量接口仅 404+not_found 时自动切换兼容模式逐条授权。
//   · 持久化批量任务会话：提交后切页或返回不中断，回来可直接看到进行中进度或已完成结果；连点自动防重；
//     若预演后他人改动过授权，以 Hub 返回为准并提示「和刚才算的不一样」。
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import { PANE_BACK_TEST_ID } from './pane-header';
import { useTranslation } from './i18n-react';
import './i18n-chat';
import './i18n-hub-token-management';
import './i18n-vault-broker';
import {
  createSecretGrantsApi,
  fetchHubNodes,
  fetchHubSecrets,
  fetchSecretAuditLogs,
  fetchSecretGrants,
  friendlyNetworkErrorText,
  revokeSecretGrantApi,
  updateSecretDeliveryModeApi,
  type HubConfig,
  type HubNode,
  type HubSecretKey,
  type HubSecretsResult,
  type SecretAuditEntry,
  type SecretDeliveryMode,
  type SecretGrantRecord,
} from './api';
import { fetchOrg } from './org-api';
import type { Department } from './org-model';
import { hubSecretUpdatedAt, hubSecretsView } from './hub-secrets';
import { currentNetworkRow } from './user-admin';
import { fetchAuthMe } from './user-admin-api';
import { scopedSecrets } from './scoped-secrets-api';
import { validSecretKey } from './scoped-secrets';
import {
  auditActionLabel,
  BROKER_DEPLOY_VERCEL_SCOPE,
  brokerDeployVercelTargetsFromHubNodes,
  brokerReasonLabel,
  brokerUnsupportedSharedNodes,
  countUnsupportedVaultNodes,
  deliveryModeLabel,
  distributeVaultKeyBatch,
  GRANT_TTL_PRESETS,
  grantSyncStateLabel,
  isBrokerDeployVercelKey,
  usageScopeBadgeLabel,
  vaultActivationLabel,
  vaultTargetsFromHubNodes,
  type VaultDistributeItemResult,
  type VaultDistributeTarget,
} from './vault-distribution';
import {
  ALL_GROUPS_FILTER,
  HUB_TTL_UNSUPPORTED_MESSAGE,
  LEGACY_TARGETS_NO_EXPIRY_HEADING,
  UNGROUPED_FILTER,
  evaluateBatchTtlAndLegacyTargets,
  executeSingleKeyDrawerDistribute,
  expandGroupToKeys,
  extractSecretGroups,
  groupSecretRows,
} from './secret-group-batch';
import {
  batchGrantScopeKeyOf,
  clearBatchGrantSession,
  getBatchGrantSession,
  shouldStopBatchScopeOnConfigChange,
  stopBatchGrantScope,
  subscribeBatchGrantSession,
  type BatchGrantSessionState,
} from './secret-batch-session';
import HubBatchGrantPane, { TARGET_ROW_HEIGHT } from './HubBatchGrantPane';
import { HubSecretHelp, HubSecretStatus } from './HubSecretStatus';
import { colors, onThemeChange, radius, spacing, type, weight } from './theme';

const WEB_NO_OUTLINE = Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null;

const makeStyles = () => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: {
    paddingHorizontal: spacing.lg,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    backgroundColor: colors.bg,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: spacing.xs },
  back: { width: 44, height: 44, marginLeft: -10, alignItems: 'center', justifyContent: 'center' },
  title: { color: colors.text, fontSize: 18, fontWeight: weight.strong, flex: 1, minWidth: 0, lineHeight: 26 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 44, paddingHorizontal: 4 },
  actionText: { color: colors.accent, fontSize: type.body, fontWeight: weight.strong, lineHeight: 20 },
  scroll: { flex: 1 },
  scrollInner: { flexGrow: 1, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.lg, gap: spacing.md },
  catalog: { width: '100%', maxWidth: 820, alignSelf: 'center', gap: spacing.sm },
  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.xs },
  count: { fontSize: type.body, fontWeight: weight.strong, color: colors.textSecondary },
  batchBody: { flex: 1, minHeight: 0, paddingHorizontal: spacing.xl, paddingTop: spacing.md, gap: spacing.md },
  splitLayout: { flex: 1, minHeight: 0, flexDirection: 'row', gap: spacing.lg },
  splitLeft: { flex: 1, minWidth: 0, minHeight: 0 },
  splitRight: { flex: 1, minWidth: 0, minHeight: 0, gap: spacing.md },
  card: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  cardFlex: {
    flex: 1,
    minHeight: 0,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
    padding: spacing.md,
    gap: spacing.sm,
  },
  rowCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.control,
    backgroundColor: colors.card,
    overflow: 'hidden',
  },
  rowCardSelected: {
    borderColor: colors.accent,
    backgroundColor: colors.tonalBg,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
  },
  rowMain: { flex: 1, minWidth: 0, gap: 2 },
  keyName: { color: colors.text, fontSize: type.body, fontWeight: weight.strong, lineHeight: 20 },
  meta: { color: colors.textSecondary, fontSize: type.small, lineHeight: 18 },
  muted: { color: colors.textMuted, fontSize: type.small, lineHeight: 18 },
  error: { color: colors.failed, fontSize: type.small, lineHeight: 18 },
  link: { color: colors.accent, fontSize: type.small, fontWeight: weight.strong, lineHeight: 18 },
  dangerLink: { color: colors.blocked, fontSize: type.small, fontWeight: weight.strong, lineHeight: 18 },
  keyIcon: { width: 34, height: 34, borderRadius: radius.control, backgroundColor: colors.tonalBg, alignItems: 'center', justifyContent: 'center' },
  disclosure: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 4, minHeight: 44, minWidth: 44, justifyContent: 'center' },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center' },
  pill: {
    minHeight: 30,
    paddingHorizontal: 11,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    justifyContent: 'center',
    alignItems: 'center',
  },
  pillActive: {
    borderColor: colors.accent,
    backgroundColor: colors.tonalBg,
  },
  pillText: {
    fontSize: type.small,
    lineHeight: 18,
    color: colors.textSecondary,
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  pillTextActive: {
    fontSize: type.small,
    lineHeight: 18,
    color: colors.accent,
    fontWeight: weight.strong,
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingVertical: 2,
    paddingHorizontal: 2,
  },
  groupTitleBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 },
  groupTitle: { color: colors.text, fontSize: type.small, fontWeight: weight.strong, lineHeight: 18, flexShrink: 1 },
  groupCount: { color: colors.textMuted, fontSize: type.caption, lineHeight: 16 },
  badge: {
    minHeight: 20,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.tonalBg,
    justifyContent: 'center',
    alignItems: 'center',
  },
  badgeText: {
    color: colors.accent,
    fontSize: 11,
    lineHeight: 15,
    fontWeight: weight.strong,
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  subtleBadge: {
    minHeight: 20,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.subtleFill,
    justifyContent: 'center',
    alignItems: 'center',
  },
  subtleBadgeText: {
    color: colors.textSecondary,
    fontSize: 11,
    lineHeight: 15,
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  drawer: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
    backgroundColor: colors.bg,
  },
  sectionBox: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
    backgroundColor: colors.card,
  },
  grantRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingVertical: 4,
  },
  targetRow: {
    height: TARGET_ROW_HEIGHT - 5,
    marginBottom: 5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.card,
  },
  resultRow: {
    minHeight: 50,
    paddingVertical: 8,
    gap: 4,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.border,
  },
  targetRowSelected: {
    borderColor: colors.accent,
    backgroundColor: colors.tonalBg,
  },
  ttlRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center' },
  ttlChip: {
    minHeight: 30,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    justifyContent: 'center',
    alignItems: 'center',
  },
  ttlChipActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accent,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    color: colors.text,
    backgroundColor: colors.inputBg,
    fontSize: type.body,
    lineHeight: 20,
  },
  inputFocused: {
    borderColor: colors.accent,
  },
  primaryBtn: {
    minHeight: 36,
    paddingHorizontal: spacing.lg,
    paddingVertical: 8,
    borderRadius: radius.control,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    color: colors.onAccent,
    fontSize: type.small,
    lineHeight: 18,
    fontWeight: weight.strong,
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  secondaryBtn: {
    minHeight: 36,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    color: colors.text,
    fontSize: type.small,
    lineHeight: 18,
    fontWeight: weight.strong,
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  stepBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    padding: 4,
    borderRadius: radius.control,
    backgroundColor: colors.subtleFill,
  },
  stepItem: {
    flex: 1,
    minHeight: 30,
    paddingVertical: 5,
    paddingHorizontal: 6,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepItemActive: {
    backgroundColor: colors.card,
  },
  summaryBox: {
    borderRadius: radius.md,
    padding: spacing.md,
    backgroundColor: colors.subtleFill,
    gap: spacing.xs,
  },
  driftBox: {
    borderRadius: radius.md,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.blocked,
    backgroundColor: colors.card,
    gap: 4,
  },
  progressTrack: {
    height: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.subtleFill,
    overflow: 'hidden',
  },
  progressFill: {
    height: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  metricRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  metricTile: {
    minWidth: 64,
    flex: 1,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.subtleFill,
    alignItems: 'center',
    gap: 2,
  },
  metricValue: { fontSize: type.title, fontWeight: weight.strong, color: colors.text, lineHeight: 24 },
  metricLabel: { fontSize: type.caption, color: colors.textSecondary, lineHeight: 16 },
  bottomBar: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.card,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  bottomSummary: { flex: 1, minWidth: 140, color: colors.text, fontSize: type.small, fontWeight: weight.strong, lineHeight: 19 },
  bottomActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
});

export default function HubSecretsPane({ cfg, onBack, onOpenTokens }: {
  cfg: HubConfig;
  /** 手机 / 平板:回到「服务器」。桌面由侧栏导航,不传。 */
  onBack?: () => void;
  /** Open the vault. Editing key values stays in the owner-only flow. */
  onOpenTokens?: () => void;
}) {
  const { t } = useTranslation();
  const win = useWindowDimensions();
  const [paneWidth, setPaneWidth] = useState<number>(win.width);
  // 按本页实际可用宽度决定双栏或三步：桌面 1024 带侧栏时内容区约 640px 自动走三步，1440 与安卓 1024 双栏走左右双栏。
  const isWide = paneWidth >= 820;

  const [result, setResult] = useState<HubSecretsResult | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [roleRetry, setRoleRetry] = useState(0);
  const scroll = useRef<ScrollView>(null);

  // 分组筛选 & 折叠状态（仅当 Hub 返回 group_name 字段时显示）
  const [selectedGroup, setSelectedGroup] = useState<string>(ALL_GROUPS_FILTER);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  // 批量授权状态 + 持久化会话（切页/返回不丢进度与结果）
  const [batchSession, setBatchSession] = useState<BatchGrantSessionState | null>(() => getBatchGrantSession(cfg));
  const [batchMode, setBatchMode] = useState<boolean>(() => Boolean(getBatchGrantSession(cfg)));
  const [batchStep, setBatchStep] = useState<1 | 2 | 3>(() => (getBatchGrantSession(cfg) ? 3 : 1));
  const [batchSelectedKeys, setBatchSelectedKeys] = useState<string[]>([]);
  const [batchSelectedTargetIds, setBatchSelectedTargetIds] = useState<string[]>([]);
  const [batchConfirmedLegacyIds, setBatchConfirmedLegacyIds] = useState<string[]>([]);
  const [focusedField, setFocusedField] = useState<string | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [allGrants, setAllGrants] = useState<SecretGrantRecord[] | null>(null);
  const [allGrantsState, setAllGrantsState] = useState<'loading' | 'ready' | 'unsupported' | 'error'>('loading');
  const [localBatchError, setLocalBatchError] = useState<string | null>(null);

  // 单条展开抽屉状态
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [rawNodes, setRawNodes] = useState<HubNode[]>([]);
  const [targets, setTargets] = useState<VaultDistributeTarget[] | null>(null);
  const [hiddenUnsupportedCount, setHiddenUnsupportedCount] = useState(0);
  const [targetsError, setTargetsError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedBrokerNodeIds, setSelectedBrokerNodeIds] = useState<string[]>([]);
  const [brokerGranting, setBrokerGranting] = useState(false);
  const [brokerNotice, setBrokerNotice] = useState<string | null>(null);
  const [brokerError, setBrokerError] = useState<string | null>(null);
  const [singleConfirmedLegacyIds, setSingleConfirmedLegacyIds] = useState<string[]>([]);
  const [targetEnvName, setTargetEnvName] = useState('');
  const [ttlSeconds, setTtlSeconds] = useState<number | null>(null);
  const [distributing, setDistributing] = useState(false);
  const [distResults, setDistResults] = useState<VaultDistributeItemResult[]>([]);
  const [distNotice, setDistNotice] = useState<string | null>(null);
  const [distError, setDistError] = useState<string | null>(null);
  const [grants, setGrants] = useState<SecretGrantRecord[] | null>(null);
  const [grantsSupported, setGrantsSupported] = useState<boolean>(true);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [updatingPolicyKey, setUpdatingPolicyKey] = useState<string | null>(null);
  const [ownerState, setOwnerState] = useState<'loading' | 'owner' | 'not_owner' | 'legacy_unknown' | 'error'>('loading');
  const isOwner = ownerState === 'owner';
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditLogs, setAuditLogs] = useState<SecretAuditEntry[] | null>(null);
  const distCtrl = useRef<AbortController | null>(null);
  const prevBatchPhaseRef = useRef<string | null>(batchSession?.phase ?? null);
  const prevScopeCfgRef = useRef<Pick<HubConfig, 'serverUrl' | 'networkId' | 'profileId' | 'username' | 'token'> | null>(null);
  const [themeTick, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(n => n + 1)), []);
  useEffect(() => () => { distCtrl.current?.abort(); }, []);
  const styles = useMemo(() => makeStyles(), [themeTick]);

  // 订阅本账号+本网络的批量授权持久化会话（切页/返回后再进来立即可见进行中进度或已完成结果；
  // 仅当账号键 accountKeyOf / serverUrl / networkId 变化时停发旧上下文，同账号刷新 token 绝不中断或删结果）。
  const batchScopeKey = batchGrantScopeKeyOf(cfg);
  useEffect(() => {
    const prevCfg = prevScopeCfgRef.current;
    const nextCfgSnap = {
      serverUrl: cfg.serverUrl,
      networkId: cfg.networkId,
      profileId: cfg.profileId,
      username: cfg.username,
      token: cfg.token,
    };
    if (prevCfg && shouldStopBatchScopeOnConfigChange(prevCfg, nextCfgSnap)) {
      stopBatchGrantScope(prevCfg);
    }
    prevScopeCfgRef.current = nextCfgSnap;
    const cur = getBatchGrantSession(cfg);
    setBatchSession(cur);
    prevBatchPhaseRef.current = cur?.phase ?? null;
    setRawNodes([]);
    setTargets(null);
    setTargetsError(null);
    setSelectedBrokerNodeIds([]);
    setBrokerNotice(null);
    setBrokerError(null);
    setAllGrants(null);
    setAllGrantsState('loading');
    setLocalBatchError(null);
    setBatchSelectedKeys([]);
    setBatchSelectedTargetIds([]);
    setBatchConfirmedLegacyIds([]);
    setSingleConfirmedLegacyIds([]);
    setExpandedKey(null);
    if (cur) {
      setBatchMode(true);
      setBatchStep(3);
    } else {
      setBatchMode(false);
      setBatchStep(1);
    }
    return subscribeBatchGrantSession(cfg, next => {
      setBatchSession(next);
      const nextPhase = next?.phase ?? null;
      const prevPhase = prevBatchPhaseRef.current;
      prevBatchPhaseRef.current = nextPhase;
      if (nextPhase !== prevPhase && (nextPhase === 'done' || nextPhase === 'failed')) {
        setReloadKey(k => k + 1);
        setAllGrants(null);
        setAllGrantsState('loading');
      }
    });
  }, [batchScopeKey]);

  useEffect(() => {
    let cancel = false;
    setResult(null);
    void fetchHubSecrets(cfg, { includeGrants: true }).then(r => { if (!cancel) setResult(r); });
    return () => { cancel = true; };
  }, [cfg.serverUrl, cfg.token, cfg.networkId, reloadKey]);

  useEffect(() => {
    let active = true;
    setOwnerState('loading');
    void fetchAuthMe(cfg).then(me => {
      if (!active) return;
      const netId = cfg.networkId || (typeof me.current_network === 'string' ? me.current_network : me.current_network?.network_id);
      const row = currentNetworkRow(me, netId);
      if (row?.member_role) setOwnerState(row.member_role === 'owner' ? 'owner' : 'not_owner');
      else setOwnerState('legacy_unknown');
    }).catch(() => {
      if (active) setOwnerState('error');
    });
    return () => { active = false; };
  }, [cfg.serverUrl, cfg.token, cfg.networkId, roleRetry]);

  const loadTargetsAndContext = useCallback(async () => {
    setTargetsError(null);
    setAllGrantsState('loading');
    try {
      const [{ nodes }, orgRes, grantsRes] = await Promise.all([
        fetchHubNodes(cfg, { light: true }),
        cfg.networkId ? fetchOrg(cfg, cfg.networkId).catch(() => null) : Promise.resolve(null),
        fetchSecretGrants(cfg).catch(e => ({ ok: false as const, error: friendlyNetworkErrorText(e, '读不到现有授权，请重试') })),
      ]);
      const list = nodes ?? [];
      setRawNodes(list);
      setTargets(vaultTargetsFromHubNodes(list));
      setHiddenUnsupportedCount(countUnsupportedVaultNodes(list));
      setDepartments(orgRes?.departments ?? []);
      if (grantsRes.ok) {
        setGrantsSupported(true);
        setAllGrants(grantsRes.grants);
        setAllGrantsState('ready');
      } else if ('unsupported' in grantsRes && grantsRes.unsupported) {
        setGrantsSupported(false);
        setAllGrants([]);
        setAllGrantsState('unsupported');
      } else {
        setAllGrants(null);
        setAllGrantsState('error');
      }
    } catch (e: any) {
      setTargetsError(friendlyNetworkErrorText(e, '读取节点列表失败，请检查网络后重试'));
      setAllGrants(null);
      setAllGrantsState('error');
    }
  }, [cfg]);

  useEffect(() => {
    if (batchMode && (targets === null || (allGrants === null && allGrantsState === 'loading'))) {
      void loadTargetsAndContext();
    }
  }, [allGrants, allGrantsState, batchMode, loadTargetsAndContext, targets]);

  const loadGrantsForKey = useCallback(async (key: string) => {
    setGrants(null);
    const res = await fetchSecretGrants(cfg, { key });
    if (res.ok) {
      setGrantsSupported(true);
      setGrants(res.grants);
    } else if (res.unsupported) {
      setGrantsSupported(false);
      setGrants([]);
    } else {
      setGrants([]);
    }
  }, [cfg]);

  const loadAuditForKey = useCallback(async (key: string) => {
    setAuditLogs(null);
    const res = await fetchSecretAuditLogs(cfg, { key, limit: 20 });
    setAuditLogs(res.ok ? res.logs : []);
  }, [cfg]);

  const batchRunning = batchSession?.phase === 'running';

  const enterBatchMode = useCallback((initialKeys?: string[]) => {
    if (distributing || batchRunning) return;
    setExpandedKey(null);
    setBatchMode(true);
    setBatchStep(1);
    setLocalBatchError(null);
    if (batchSession && batchSession.phase !== 'running') {
      clearBatchGrantSession(cfg);
    }
    if (initialKeys) {
      setBatchSelectedKeys(prev => [...new Set([...prev, ...initialKeys])]);
    }
    if (targets === null || allGrants === null) void loadTargetsAndContext();
  }, [allGrants, batchRunning, batchSession, cfg, distributing, loadTargetsAndContext, targets]);

  const exitBatchMode = useCallback(() => {
    if (batchRunning) return;
    clearBatchGrantSession(cfg);
    setBatchMode(false);
    setBatchStep(1);
    setBatchSelectedKeys([]);
    setBatchSelectedTargetIds([]);
    setBatchConfirmedLegacyIds([]);
    setLocalBatchError(null);
  }, [batchRunning, cfg]);

  const toggleExpand = useCallback((key: string) => {
    if (distributing) return;
    if (expandedKey === key) {
      setExpandedKey(null);
      return;
    }
    setExpandedKey(key);
    setSelectedIds([]);
    setSelectedBrokerNodeIds([]);
    setBrokerNotice(null);
    setBrokerError(null);
    setSingleConfirmedLegacyIds([]);
    setTargetEnvName(key);
    setTtlSeconds(null);
    setDistResults([]);
    setDistNotice(null);
    setDistError(null);
    setAuditOpen(false);
    setAuditLogs(null);
    if (targets === null) void loadTargetsAndContext();
    void loadGrantsForKey(key);
  }, [distributing, expandedKey, loadGrantsForKey, loadTargetsAndContext, targets]);

  const toggleTarget = useCallback((id: string) => {
    if (distributing) return;
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  }, [distributing]);

  const toggleBrokerTarget = useCallback((nodeId: string) => {
    if (brokerGranting || distributing) return;
    setSelectedBrokerNodeIds(prev => prev.includes(nodeId) ? prev.filter(x => x !== nodeId) : [...prev, nodeId]);
  }, [brokerGranting, distributing]);

  const runBrokerDistribute = useCallback(async (vaultKey: string) => {
    if (brokerGranting || distributing || selectedBrokerNodeIds.length === 0) return;
    if (!isBrokerDeployVercelKey(vaultKey)) {
      setBrokerError(t('vaultBroker.err.keyNotAllowed'));
      return;
    }
    if (!grantsSupported) {
      setBrokerError(t('vaultBroker.legacyHubFallback'));
      return;
    }
    setBrokerGranting(true);
    setBrokerError(null);
    setBrokerNotice(null);
    try {
      const res = await createSecretGrantsApi(cfg, {
        vault_key: vaultKey,
        usage_scope: BROKER_DEPLOY_VERCEL_SCOPE,
        delivery_mode: 'memory_only',
        targets: selectedBrokerNodeIds.map(id => ({ target_type: 'node' as const, target_id: id })),
        ...(ttlSeconds ? { ttl_seconds: ttlSeconds } : {}),
      });
      if (res.ok) {
        const count = res.grants.length || selectedBrokerNodeIds.length;
        setSelectedBrokerNodeIds([]);
        setBrokerNotice(t('vaultBroker.grantCreatedNotice', { count }));
        void loadGrantsForKey(vaultKey);
        setReloadKey(k => k + 1);
      } else if (res.unsupported || res.code === 'invalid_usage_scope') {
        setBrokerError(t('vaultBroker.legacyHubFallback'));
      } else {
        setBrokerError(res.error);
      }
    } finally {
      setBrokerGranting(false);
    }
  }, [brokerGranting, cfg, distributing, grantsSupported, loadGrantsForKey, selectedBrokerNodeIds, t, ttlSeconds]);

  const toggleBatchKey = useCallback((key: string) => {
    if (batchRunning) return;
    if (batchSession && batchSession.phase !== 'running') clearBatchGrantSession(cfg);
    setLocalBatchError(null);
    setBatchSelectedKeys(prev => prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]);
  }, [batchRunning, batchSession, cfg]);

  const toggleGroupBatchKeys = useCallback((rows: readonly HubSecretKey[], groupId: string) => {
    if (batchRunning) return;
    const keys = expandGroupToKeys(rows, groupId);
    if (keys.length === 0) return;
    if (batchSession && batchSession.phase !== 'running') clearBatchGrantSession(cfg);
    setLocalBatchError(null);
    if (!batchMode) {
      enterBatchMode(keys);
      return;
    }
    setBatchSelectedKeys(prev => {
      const prevSet = new Set(prev);
      const allSelected = keys.every(k => prevSet.has(k));
      if (allSelected) {
        const drop = new Set(keys);
        return prev.filter(k => !drop.has(k));
      }
      return [...new Set([...prev, ...keys])];
    });
  }, [batchMode, batchRunning, batchSession, cfg, enterBatchMode]);

  const toggleBatchTarget = useCallback((id: string) => {
    if (batchRunning) return;
    if (batchSession && batchSession.phase !== 'running') clearBatchGrantSession(cfg);
    setLocalBatchError(null);
    setBatchSelectedTargetIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
    setBatchConfirmedLegacyIds(prev => prev.filter(x => x !== id));
  }, [batchRunning, batchSession, cfg]);

  const chosenSingleTargets = useMemo(
    () => (targets ?? []).filter(t => selectedIds.includes(t.id)),
    [selectedIds, targets],
  );
  const singleTtlEval = useMemo(
    () => evaluateBatchTtlAndLegacyTargets({
      selectedTargets: chosenSingleTargets,
      ttlSeconds,
      grantsUnsupported: !grantsSupported,
      confirmedLegacyTargetIds: singleConfirmedLegacyIds,
    }),
    [chosenSingleTargets, grantsSupported, singleConfirmedLegacyIds, ttlSeconds],
  );

  const runDistribute = useCallback(async (vaultKey: string) => {
    if (distributing || !targets || selectedIds.length === 0) return;
    const cleanTargetKey = targetEnvName.trim() || vaultKey;
    if (!validSecretKey(cleanTargetKey)) {
      setDistError('变量名格式不对（请用大写字母、数字和下划线，例如 GITHUB_TOKEN）。');
      return;
    }
    if (singleTtlEval.hubTtlBlocked) {
      setDistError(singleTtlEval.hubTtlReason ?? HUB_TTL_UNSUPPORTED_MESSAGE);
      return;
    }
    const chosen = singleTtlEval.effectiveTargets;
    if (chosen.length === 0) {
      setDistError('请先勾选确认不支持自动到期的节点，或改选「永久」。');
      return;
    }

    distCtrl.current?.abort();
    const ctrl = new AbortController();
    distCtrl.current = ctrl;
    setDistributing(true);
    setDistError(null);
    setDistNotice(null);
    setDistResults([]);

    try {
      const outcome = await executeSingleKeyDrawerDistribute(cfg, {
        vaultKey,
        targetEnvName: cleanTargetKey,
        targets: chosen,
        ttlSeconds,
        grantsSupported,
        confirmedLegacyTargetIds: singleConfirmedLegacyIds,
        signal: ctrl.signal,
        onModernNotice: notice => {
          if (!ctrl.signal.aborted) setDistNotice(notice);
        },
        onGrantsUnsupported: () => {
          if (!ctrl.signal.aborted) setGrantsSupported(false);
        },
        onRefreshGrants: () => {
          if (!ctrl.signal.aborted) {
            void loadGrantsForKey(vaultKey);
            setReloadKey(k => k + 1);
          }
        },
        onLegacyItemResult: item => {
          if (!ctrl.signal.aborted) {
            setDistResults(prev => [...prev.filter(x => x.targetId !== item.targetId), item]);
          }
        },
        runLegacyPush: (legacyTargets, opts, signal, onItem) => distributeVaultKeyBatch(
          cfg,
          legacyTargets,
          opts,
          signal,
          {
            runScopedSecrets: scopedSecrets,
            reloadChild: async (nodeId, key, s) => {
              if (!cfg.networkId) return null;
              const res = await scopedSecrets(
                cfg,
                { networkId: cfg.networkId, daemonId: null, nodeId },
                s,
                { action: 'reload', key },
                { timeoutMs: 5000 },
              ).catch(() => null);
              return res && res.kind === 'ready' ? res.snapshot.activation : null;
            },
          },
          onItem,
        ),
      });
      if (ctrl.signal.aborted || outcome.aborted) return;
      if (!outcome.ok) setDistError(outcome.error);
      if (outcome.results.length > 0) setDistResults(outcome.results);
    } finally {
      if (distCtrl.current === ctrl) {
        distCtrl.current = null;
        setDistributing(false);
      }
    }
  }, [cfg, distributing, grantsSupported, loadGrantsForKey, selectedIds, singleConfirmedLegacyIds, singleTtlEval.effectiveTargets, singleTtlEval.hubTtlBlocked, singleTtlEval.hubTtlReason, targetEnvName, targets, ttlSeconds]);

  const handleRevoke = useCallback(async (grant: SecretGrantRecord) => {
    if (revokingId) return;
    setRevokingId(grant.grant_id);
    setDistError(null);
    try {
      const res = await revokeSecretGrantApi(cfg, grant.grant_id);
      if (res.ok) {
        void loadGrantsForKey(grant.vault_key);
        setReloadKey(k => k + 1);
      } else {
        setDistError(`吊销失败：${res.error}`);
      }
    } finally {
      setRevokingId(null);
    }
  }, [cfg, loadGrantsForKey, revokingId]);

  const handleToggleDeliveryMode = useCallback(async (vaultKey: string, currentMode: SecretDeliveryMode) => {
    if (updatingPolicyKey) return;
    const nextMode: SecretDeliveryMode = currentMode === 'memory_only' ? 'disk_0600' : 'memory_only';
    setUpdatingPolicyKey(vaultKey);
    setDistError(null);
    setDistNotice(null);
    try {
      const res = await updateSecretDeliveryModeApi(cfg, vaultKey, nextMode);
      if (res.ok) {
        setDistNotice(
          nextMode === 'memory_only'
            ? `已切换为只放内存（v${res.version}）：已通知 ${res.notified_count} 个关联目标擦除本地缓存。`
            : `已切换为本地文件保存（v${res.version}）：已通知 ${res.notified_count} 个关联目标更新。`,
        );
        void loadGrantsForKey(vaultKey);
        setReloadKey(k => k + 1);
      } else {
        setDistError(res.error);
      }
    } finally {
      setUpdatingPolicyKey(null);
    }
  }, [cfg, loadGrantsForKey, updatingPolicyKey]);

  const retry = useCallback(() => {
    setRoleRetry(k => k + 1);
    setReloadKey(k => k + 1);
  }, []);
  const view = useMemo(() => hubSecretsView(result), [result]);
  const groupSupported = result?.ok === true && result.groupSupported === true;

  const groupMeta = useMemo(
    () => (view.kind === 'list' && groupSupported ? extractSecretGroups(view.rows) : { groups: [], ungroupedCount: 0 }),
    [groupSupported, view],
  );
  const groupExists = selectedGroup === UNGROUPED_FILTER
    ? groupMeta.ungroupedCount > 0 : groupMeta.groups.some(group => group.name === selectedGroup);
  const activeGroupFilter = groupExists ? selectedGroup : ALL_GROUPS_FILTER;
  const sections = useMemo(() => {
    if (view.kind !== 'list') return [];
    if (!groupSupported) {
      return [{ id: '__flat__', label: '', isUngrouped: false, rows: view.rows }];
    }
    return groupSecretRows(view.rows, activeGroupFilter);
  }, [activeGroupFilter, groupSupported, view]);

  const toggleGroupCollapsed = useCallback((id: string) => {
    setCollapsedGroups(prev => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const renderSingleSecretRow = (row: HubSecretKey, insideNamedGroup: boolean) => {
    const when = hubSecretUpdatedAt(row.updated_at);
    const isOpen = expandedKey === row.key;
    const versionTag = typeof row.version === 'number' && row.version > 0 ? `v${row.version}` : '';
    const fpTag = row.fingerprint ? `#${row.fingerprint}` : '';
    const modeTag = row.delivery_mode === 'memory_only' ? t('keyAccess.memory') : '';
    const grantSummary = typeof row.active_grants_count !== 'number' ? ''
      : row.active_grants_count === 0 ? t('keyAccess.pending')
      : t('keyAccess.synced', { done: row.synced_grants_count ?? 0, total: row.active_grants_count });
    const updated = when ? t('keyAccess.updated', { date: when }) : t('keyAccess.unknown');
    const metaLine = [grantSummary, modeTag].filter(Boolean).join(' · ') || updated;

    return (
      <View key={row.key} testID={`hub-secret-${row.key}`} style={[styles.rowCard, isOpen && styles.rowCardSelected]}>
        <View style={styles.row}>
          {paneWidth >= 366 ? (
            <View style={styles.keyIcon}>
              <Ionicons name="key-outline" size={18} color={colors.accent} />
            </View>
          ) : null}
          <View style={styles.rowMain}>
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <Text dense style={[styles.keyName, { maxWidth: '100%' }]} selectable>{row.key}</Text>
              {groupSupported && !insideNamedGroup && row.group_name ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{row.group_name}</Text>
                </View>
              ) : null}
            </View>
            {row.description ? (
              <Text testID={`hub-secret-desc-${row.key}`} numberOfLines={isOpen ? undefined : 2} style={styles.meta}>{row.description}</Text>
            ) : null}
            <Text style={styles.muted}>{metaLine}</Text>
          </View>
          <Pressable
            testID={`hub-secret-distribute-${row.key}`}
            accessibilityRole="button"
            accessibilityLabel={`${t(isOpen ? 'keyAccess.collapse' : 'keyAccess.grant')} ${row.key}`}
            accessibilityState={{ expanded: isOpen, disabled: distributing && !isOpen }}
            disabled={distributing && !isOpen}
            onPress={() => toggleExpand(row.key)}
            style={styles.disclosure}
          >
            <Text style={styles.actionText}>{t(isOpen ? 'keyAccess.collapse' : 'keyAccess.grant')}</Text>
            <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={14} color={colors.accent} />
          </Pressable>
        </View>

        {isOpen ? (
          <View testID={`hub-secret-drawer-${row.key}`} style={styles.drawer}>
            <Text style={styles.muted}>{[versionTag, fpTag, updated].filter(Boolean).join(' · ')}</Text>
            {grantsSupported ? (
              <View testID={`hub-secret-policy-${row.key}`} style={styles.sectionBox}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm }}>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={styles.keyName}>节点存储策略：{row.delivery_mode === 'memory_only' ? '只放内存（绝不落盘）' : deliveryModeLabel(row.delivery_mode)}</Text>
                    <Text style={styles.meta}>
                      {row.delivery_mode === 'memory_only'
                        ? '高敏模式：节点仅放内存、绝不写盘，重启时自动向 ANet Hub 加密重拉（切回本地文件需网络所有者权限）。'
                        : '标准模式：会保存在节点本地受保护文件里，断网重启仍可用；可一键切为只放内存。'}
                    </Text>
                  </View>
                  <Pressable
                    testID={`hub-secret-policy-toggle-${row.key}`}
                    disabled={updatingPolicyKey === row.key || distributing || (row.delivery_mode === 'memory_only' && !isOwner)}
                    onPress={() => void handleToggleDeliveryMode(row.key, row.delivery_mode === 'memory_only' ? 'memory_only' : 'disk_0600')}
                  >
                    <Text style={row.delivery_mode === 'memory_only' && !isOwner ? styles.meta : styles.link}>
                      {updatingPolicyKey === row.key
                        ? '切换中…'
                        : row.delivery_mode === 'memory_only'
                          ? (isOwner ? '切回本地缓存' : '仅所有者可切回')
                          : '切为只放内存'}
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            {grantsSupported ? (
              <View testID={`hub-secret-grants-${row.key}`} style={styles.sectionBox}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={styles.keyName}>当前授权状态</Text>
                  <Pressable onPress={() => void loadGrantsForKey(row.key)}>
                    <Text style={styles.link}>刷新</Text>
                  </Pressable>
                </View>
                {grants === null ? (
                  <ActivityIndicator size="small" />
                ) : grants.length === 0 ? (
                  <Text style={styles.meta}>暂未授权给任何节点或机器。</Text>
                ) : (
                  grants.map(g => {
                    const childSummary = g.target_type === 'daemon' && Array.isArray(g.child_states) && g.child_states.length > 0
                      ? g.status === 'active'
                        ? ` · ${g.child_states.filter(c => c.sync_state === 'synced').length}/${g.child_states.length} 子节点已同步`
                        : ` · ${g.child_states.filter(c => c.sync_state === 'revoked_cleaned' || c.sync_state === 'expired').length}/${g.child_states.length} 子节点已清出`
                      : '';
                    const stateColor = g.sync_state === 'synced' || g.sync_state === 'broker_ready'
                      ? colors.running
                      : (
                        g.sync_state === 'failed'
                        || g.sync_state === 'broker_degraded'
                        || g.sync_state === 'unsupported'
                        || g.sync_state === 'shadowed'
                        || g.sync_state === 'pending_revoke'
                        || g.sync_state === 'revoked_shadowed'
                        || g.sync_state === 'revoked_pending_idle'
                        || g.sync_state === 'revoked_pending_restart'
                      )
                        ? colors.blocked
                        : colors.textSecondary;
                    const scopeBadge = usageScopeBadgeLabel(g.usage_scope);
                    return (
                      <View key={g.grant_id} testID={`hub-secret-grant-${g.grant_id}`} style={styles.grantRow}>
                        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                            <Text style={styles.keyName}>
                              {g.target_alias || g.target_id}
                              {g.target_type === 'daemon' ? '（整台机器）' : ''}
                              {g.target_env_name !== g.vault_key ? ` → ${g.target_env_name}` : ''}
                            </Text>
                            {scopeBadge ? (
                              <View testID={`hub-secret-grant-scope-${g.grant_id}`} style={styles.badge}>
                                <Text style={styles.badgeText}>{scopeBadge}</Text>
                              </View>
                            ) : null}
                          </View>
                          <Text style={{ fontSize: type.small, color: stateColor }}>
                            {grantSyncStateLabel(g.sync_state, g.synced_version, g.vault_version, { lastError: g.last_error })}
                            {childSummary}
                            {g.expires_at ? ` · 到期 ${hubSecretUpdatedAt(g.expires_at)}` : ''}
                          </Text>
                        </View>
                        {g.status === 'active' ? (
                          <Pressable
                            testID={`hub-secret-revoke-${g.grant_id}`}
                            disabled={revokingId === g.grant_id}
                            onPress={() => void handleRevoke(g)}
                          >
                            <Text style={styles.dangerLink}>{revokingId === g.grant_id ? '吊销中…' : '撤销'}</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    );
                  })
                )}
              </View>
            ) : null}

            <Text style={styles.meta}>
              勾选目标节点或整台机器，ANet Hub 将直接单向授权下发（全程不传明文，旧版节点自动兼容）。
            </Text>
            <View style={{ gap: 4 }}>
              <Text style={styles.meta}>在节点中使用的变量名（默认同名，可按需修改）：</Text>
              <TextInput
                testID={`hub-secret-alias-${row.key}`}
                value={targetEnvName}
                onChangeText={setTargetEnvName}
                onFocus={() => setFocusedField(`alias-${row.key}`)}
                onBlur={() => setFocusedField(cur => (cur === `alias-${row.key}` ? null : cur))}
                editable={!distributing}
                autoCapitalize="characters"
                autoCorrect={false}
                style={[styles.input, focusedField === `alias-${row.key}` ? styles.inputFocused : null, WEB_NO_OUTLINE]}
              />
            </View>

            <View style={{ gap: 4 }}>
              <Text style={styles.meta}>授权有效期（到期后自动收回并清理）：</Text>
              <View style={styles.ttlRow}>
                {GRANT_TTL_PRESETS.map(p => {
                  const active = ttlSeconds === p.seconds;
                  const chipDisabled = distributing || (!grantsSupported && p.seconds !== null);
                  return (
                    <Pressable
                      key={p.label}
                      testID={`hub-secret-ttl-${p.seconds ?? 'forever'}`}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: chipDisabled, selected: active }}
                      disabled={chipDisabled}
                      onPress={() => {
                        setTtlSeconds(p.seconds);
                        setSingleConfirmedLegacyIds([]);
                      }}
                      style={[styles.ttlChip, active ? styles.ttlChipActive : null, chipDisabled ? { opacity: 0.45 } : null]}
                    >
                      <Text style={{ fontSize: type.small, lineHeight: 18, includeFontPadding: false, color: active ? colors.onAccent : colors.text }}>
                        {p.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              {!grantsSupported ? (
                <Text testID={`hub-secret-ttl-unsupported-${row.key}`} style={{ color: colors.blocked, fontSize: 12 }}>
                  {HUB_TTL_UNSUPPORTED_MESSAGE}
                </Text>
              ) : null}
              {singleTtlEval.legacyTargetsWithoutExpiry.length > 0 ? (
                <View testID={`hub-secret-legacy-no-expiry-${row.key}`} style={styles.driftBox}>
                  <Text style={{ color: colors.blocked, fontSize: type.small, fontWeight: weight.strong }}>
                    {LEGACY_TARGETS_NO_EXPIRY_HEADING}
                  </Text>
                  <Text style={styles.meta}>
                    以下目标不支持按所选有效期自动收回，授权后会一直有效，请决定是否仍要授权（默认不勾）：
                  </Text>
                  {singleTtlEval.legacyTargetsWithoutExpiry.map(lt => {
                    const checked = singleConfirmedLegacyIds.includes(lt.id);
                    return (
                      <Pressable
                        key={lt.id}
                        testID={`hub-secret-legacy-confirm-${lt.id}`}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked }} aria-checked={checked}
                        disabled={distributing}
                        onPress={() => setSingleConfirmedLegacyIds(prev => prev.includes(lt.id) ? prev.filter(x => x !== lt.id) : [...prev, lt.id])}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 2 }}
                      >
                        <Text style={{ color: colors.text, fontSize: type.small }}>
                          {checked ? '☑' : '☐'} {lt.alias}{lt.kind === 'daemon' ? '（整台机器）' : ''}（将永久生效）
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
            </View>

            {targetsError ? (
              <View style={{ gap: 4 }}>
                <Text style={styles.error}>{targetsError}</Text>
                <Pressable onPress={() => void loadTargetsAndContext()}>
                  <Text style={styles.link}>重新加载节点</Text>
                </Pressable>
              </View>
            ) : targets === null ? (
              <ActivityIndicator size="small" />
            ) : targets.length === 0 ? (
              <Text style={styles.meta}>当前网络还没有可授权的节点或机器。</Text>
            ) : (
              <View style={{ gap: spacing.xs }}>
                {targets.slice(0, 50).map(target => {
                  const checked = selectedIds.includes(target.id);
                  const itemRes = distResults.find(r => r.targetId === target.id);
                  return (
                    <Pressable
                      key={target.id}
                      testID={`hub-secret-target-${target.id}`}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked }} aria-checked={checked}
                      disabled={distributing}
                      onPress={() => toggleTarget(target.id)}
                      style={[styles.targetRow, { height: 'auto', paddingVertical: 8, marginBottom: 0 }, checked ? styles.targetRowSelected : null]}
                    >
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text style={styles.keyName}>
                          {checked ? '☑ ' : '☐ '}
                          {target.alias}
                          {target.kind === 'daemon' ? '（整台机器）' : ''}
                        </Text>
                        <Text style={styles.meta}>
                          {target.server ? `${target.server}` : target.nodeId}
                          {target.kind === 'node' && target.daemonAlias
                            ? ` · 所属机器：${target.daemonAlias}`
                            : target.kind === 'node'
                              ? ' · 独立节点'
                              : ' · 下属节点自动继承'}
                        </Text>
                        {itemRes ? (
                          <Text
                            testID={`hub-secret-result-${target.id}`}
                            style={{
                              fontSize: type.small,
                              color: itemRes.ok
                                ? (itemRes.activation === 'shadowed' ? colors.blocked : colors.running)
                                : colors.blocked,
                            }}
                          >
                            {itemRes.ok ? `✓ ${vaultActivationLabel(itemRes.activation, itemRes.kind)}` : `✕ ${itemRes.message}`}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
                {targets.length > 50 ? (
                  <Text style={styles.muted}>共 {targets.length} 个目标，建议点右上角「批量授权」使用筛选与搜索。</Text>
                ) : null}
              </View>
            )}

            {hiddenUnsupportedCount > 0 ? (
              <Text testID="hub-secrets-hidden-unsupported" style={styles.meta}>
                已自动隐藏 {hiddenUnsupportedCount} 个暂不支持自动下发密钥的节点
              </Text>
            ) : null}

            {(() => {
              const keyAllowedForBroker = isBrokerDeployVercelKey(row.key);
              const brokerTargets = keyAllowedForBroker ? brokerDeployVercelTargetsFromHubNodes(rawNodes, row.key) : [];
              const unsupportedShared = brokerUnsupportedSharedNodes(rawNodes, keyAllowedForBroker ? row.key : undefined);
              const hasSharedNodes = brokerTargets.length > 0 || unsupportedShared.length > 0;
              if (!hasSharedNodes) return null;
              if (!keyAllowedForBroker) {
                return (
                  <View testID={`hub-secret-broker-non-allowlisted-${row.key}`} style={styles.sectionBox}>
                    <Text style={styles.meta}>{t('vaultBroker.nonAllowlistedHint')}</Text>
                  </View>
                );
              }
              return (
                <View testID={`hub-secret-broker-section-${row.key}`} style={styles.sectionBox}>
                  <Text style={styles.keyName}>{t('vaultBroker.sectionTitle')}</Text>
                  <Text style={styles.meta}>{t('vaultBroker.sectionDesc')}</Text>
                  {!grantsSupported ? (
                    <Text testID={`hub-secret-broker-legacy-${row.key}`} style={styles.meta}>
                      {t('vaultBroker.legacyHubFallback')}
                    </Text>
                  ) : brokerTargets.length > 0 ? (
                    <View style={{ gap: spacing.xs }}>
                      {brokerTargets.map(bt => {
                        const checked = selectedBrokerNodeIds.includes(bt.nodeId);
                        return (
                          <Pressable
                            key={bt.id}
                            testID={`hub-secret-broker-target-${bt.nodeId}`}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked }} aria-checked={checked}
                            disabled={brokerGranting || distributing}
                            onPress={() => toggleBrokerTarget(bt.nodeId)}
                            style={[styles.targetRow, { height: 'auto', paddingVertical: 8, marginBottom: 0 }, checked ? styles.targetRowSelected : null]}
                          >
                            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                              <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                                <Text style={styles.keyName}>
                                  {checked ? '☑ ' : '☐ '}
                                  {bt.alias}
                                </Text>
                                <View style={styles.subtleBadge}>
                                  <Text style={styles.subtleBadgeText}>{t('vaultBroker.nodeBadge')}</Text>
                                </View>
                              </View>
                              <Text style={styles.meta}>
                                {bt.server ? `${bt.server}` : bt.nodeId}
                                {bt.daemonAlias ? ` · 所属机器：${bt.daemonAlias}` : ''}
                              </Text>
                            </View>
                          </Pressable>
                        );
                      })}
                      {brokerNotice ? (
                        <Text testID={`hub-secret-broker-notice-${row.key}`} style={{ color: colors.textSecondary, fontSize: type.small }}>
                          {brokerNotice}
                        </Text>
                      ) : null}
                      {brokerError ? (
                        <Text testID={`hub-secret-broker-error-${row.key}`} style={styles.error}>
                          {brokerError}
                        </Text>
                      ) : null}
                      <Pressable
                        testID={`hub-secret-broker-confirm-${row.key}`}
                        accessibilityRole="button"
                        disabled={brokerGranting || distributing || selectedBrokerNodeIds.length === 0}
                        onPress={() => void runBrokerDistribute(row.key)}
                        style={[styles.secondaryBtn, { opacity: brokerGranting || distributing || selectedBrokerNodeIds.length === 0 ? 0.5 : 1 }]}
                      >
                        {brokerGranting ? (
                          <ActivityIndicator size="small" color={colors.text} />
                        ) : (
                          <Text style={styles.secondaryBtnText}>
                            {selectedBrokerNodeIds.length > 0
                              ? t('vaultBroker.grantBtnCount', { count: selectedBrokerNodeIds.length })
                              : t('vaultBroker.grantSelectHint')}
                          </Text>
                        )}
                      </Pressable>
                    </View>
                  ) : null}
                  {unsupportedShared.length > 0 ? (
                    <View testID={`hub-secret-broker-unsupported-${row.key}`} style={{ gap: 2, paddingTop: spacing.xs }}>
                      <Text style={styles.muted}>
                        {t('vaultBroker.unsupportedSharedHeading', { count: unsupportedShared.length })}
                      </Text>
                      {unsupportedShared.map(u => (
                        <Text key={u.nodeId} style={styles.muted}>
                          · {u.alias}：{brokerReasonLabel(u.reason)}
                        </Text>
                      ))}
                    </View>
                  ) : null}
                </View>
              );
            })()}

            {distNotice ? (
              <Text testID={`hub-secret-notice-${row.key}`} style={{ color: colors.running, fontSize: type.small }}>{distNotice}</Text>
            ) : null}
            {distError ? (
              <Text style={styles.error}>{distError}</Text>
            ) : null}

            <Pressable
              testID={`hub-secret-confirm-${row.key}`}
              accessibilityRole="button"
              disabled={distributing || singleTtlEval.hubTtlBlocked || singleTtlEval.effectiveTargets.length === 0}
              onPress={() => void runDistribute(row.key)}
              style={[styles.primaryBtn, { opacity: distributing || singleTtlEval.hubTtlBlocked || singleTtlEval.effectiveTargets.length === 0 ? 0.5 : 1 }]}
            >
              {distributing ? (
                <ActivityIndicator size="small" color={colors.onAccent} />
              ) : (
                <Text style={styles.primaryBtnText}>
                  {singleTtlEval.hubTtlBlocked
                    ? '此 Hub 不支持有效期'
                    : singleTtlEval.effectiveTargets.length > 0
                      ? `一键授权到已选目标（${singleTtlEval.effectiveTargets.length}）`
                      : selectedIds.length > 0
                        ? '请先确认不支持自动到期的节点'
                        : '请先勾选目标节点或机器'}
                </Text>
              )}
            </Pressable>

            {grantsSupported ? (
              <View style={{ gap: spacing.xs }}>
                <Pressable
                  testID={`hub-secret-audit-toggle-${row.key}`}
                  onPress={() => {
                    const next = !auditOpen;
                    setAuditOpen(next);
                    if (next) void loadAuditForKey(row.key);
                  }}
                >
                  <Text style={styles.link}>{auditOpen ? '收起审计记录' : '查看近期审计记录（仅元数据，无明文）'}</Text>
                </Pressable>
                {auditOpen ? (
                  <View style={styles.sectionBox}>
                    {auditLogs === null ? (
                      <ActivityIndicator size="small" />
                    ) : auditLogs.length === 0 ? (
                      <Text style={styles.meta}>暂无审计记录。</Text>
                    ) : (
                      auditLogs.map(log => (
                        <Text key={log.audit_id} style={styles.meta}>
                          {hubSecretUpdatedAt(log.created_at)} · {auditActionLabel(log.action)}
                          {log.target_id ? ` · ${log.target_id}` : ''}
                          {log.version ? ` (v${log.version})` : ''}
                        </Text>
                      ))
                    )}
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    );
  };

  const renderSingleKeyListBlock = () => {
    if (view.kind !== 'list') return null;
    return (
      <View style={styles.catalog}>
        <View style={styles.toolbar}>
          <Text style={styles.count}>{t('keyAccess.count', { n: view.rows.length })}</Text>
          <Pressable testID="hub-secrets-batch-toggle" accessibilityRole="button"
            disabled={distributing || batchRunning} onPress={() => enterBatchMode()}
            style={[styles.action, (distributing || batchRunning) && { opacity: 0.45 }]}>
            <Ionicons name="layers-outline" size={17} color={colors.accent} />
            <Text style={styles.actionText}>{t('keyAccess.batch')}</Text>
          </Pressable>
        </View>
        {groupSupported && groupMeta.groups.length > 0 ? (
          <View testID="hub-secrets-group-filters" style={styles.pillRow}>
            {[
              { id: ALL_GROUPS_FILTER, label: t('keyAccess.all') },
              ...groupMeta.groups.map(g => ({ id: g.name, label: `${g.name} (${g.count})` })),
              ...(groupMeta.ungroupedCount > 0 ? [{ id: UNGROUPED_FILTER, label: `${t('keyAccess.ungrouped')} (${groupMeta.ungroupedCount})` }] : []),
            ].map(chip => {
              const active = activeGroupFilter === chip.id;
              return (
                <Pressable
                  key={chip.id}
                  testID={`hub-secrets-group-chip-${chip.id}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setSelectedGroup(chip.id)}
                  style={[styles.pill, active ? styles.pillActive : null]}
                >
                  <Text style={active ? styles.pillTextActive : styles.pillText}>{chip.label}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {sections.map(sec => {
          const showGroup = Boolean(sec.label && groupMeta.groups.length);
          const isCollapsed = showGroup && collapsedGroups[sec.id];
          const insideNamedGroup = Boolean(sec.label && !sec.isUngrouped);
          return (
            <View key={sec.id} testID={`hub-secrets-section-${sec.id}`} style={{ gap: spacing.xs }}>
              {showGroup ? (
                <View style={styles.groupHeader}>
                  <Pressable
                    testID={`hub-secrets-group-toggle-${sec.id}`}
                    accessibilityRole="button"
                    onPress={() => toggleGroupCollapsed(sec.id)}
                    style={styles.groupTitleBtn}
                  >
                    <Ionicons
                      name={isCollapsed ? 'chevron-forward' : 'chevron-down'}
                      size={15}
                      color={colors.textSecondary}
                    />
                    <Text style={styles.groupTitle}>{sec.isUngrouped ? t('keyAccess.ungrouped') : sec.label}</Text>
                    <Text style={styles.groupCount}>· {sec.rows.length}</Text>
                  </Pressable>
                  <Pressable
                    testID={`hub-secrets-group-select-all-${sec.id}`}
                    accessibilityRole="button"
                    disabled={batchRunning}
                    onPress={() => toggleGroupBatchKeys(view.rows, sec.id)}
                    style={styles.pill}
                  >
                    <Text style={styles.pillText}>{t('keyAccess.selectGroup')}</Text>
                  </Pressable>
                </View>
              ) : null}
              {!isCollapsed ? (
                <View style={{ gap: spacing.sm }}>
                  {sec.rows.map(row => renderSingleSecretRow(row, insideNamedGroup))}
                </View>
              ) : null}
            </View>
          );
        })}
      </View>
    );
  };

  return (
    <View
      testID="hub-secrets-pane"
      style={styles.root}
      onLayout={e => {
        const w = Math.round(e.nativeEvent.layout.width);
        if (w > 0 && Math.abs(w - paneWidth) > 2) setPaneWidth(w);
      }}
    >
      <View style={styles.header}>
        <View style={styles.headerRow}>
          {onBack ? <Pressable testID={PANE_BACK_TEST_ID} accessibilityRole="button" accessibilityLabel={t('chat.back')} onPress={onBack} style={styles.back}>
            <Ionicons name="chevron-back" size={24} color={colors.text} />
          </Pressable> : null}
          <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>
            {onBack ? t('hubToken.entryGrant') : `${t('server.hub.env')} · ${t('hubToken.entryGrant')}`}
          </Text>
          {batchMode && view.kind === 'list' ? (
            <Pressable testID="hub-secrets-batch-toggle" accessibilityRole="button" onPress={exitBatchMode}
              disabled={distributing || batchRunning} style={[styles.action, (distributing || batchRunning) && { opacity: 0.45 }]}>
              <Text style={styles.actionText}>{t('keyAccess.exit')}</Text>
            </Pressable>
          ) : onOpenTokens ? (
            <Pressable testID="hub-secrets-open-tokens" accessibilityRole="button" accessibilityLabel={t('hubToken.entryVault')}
              onPress={onOpenTokens} style={styles.action}>
              <Ionicons name="file-tray-full-outline" size={17} color={colors.accent} />
              <Text style={styles.actionText}>{t('hubToken.entryVault')}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {!batchMode || view.kind !== 'list' ? (
        <ScrollView ref={scroll} style={styles.scroll} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={styles.scrollInner}>
          {view.kind === 'list' ? renderSingleKeyListBlock() : (
            <HubSecretStatus view={view} onRetry={retry} onAdd={isOwner ? onOpenTokens : undefined} />
          )}
          <HubSecretHelp onReveal={() => scroll.current?.scrollToEnd({ animated: true })} />
        </ScrollView>
      ) : (
        <HubBatchGrantPane
          cfg={cfg}
          isWide={isWide}
          winHeight={win.height}
          styles={styles}
          rows={view.rows}
          groupSupported={groupSupported}
          groupMeta={groupMeta}
          sections={sections}
          activeGroupFilter={activeGroupFilter}
          onChangeGroupFilter={setSelectedGroup}
          collapsedGroups={collapsedGroups}
          onToggleGroupCollapsed={toggleGroupCollapsed}
          targets={targets}
          targetsError={targetsError}
          hiddenUnsupportedCount={hiddenUnsupportedCount}
          departments={departments}
          allGrants={allGrants}
          allGrantsState={allGrantsState}
          onReloadTargetsAndContext={loadTargetsAndContext}
          batchSession={batchSession}
          batchStep={batchStep}
          onChangeBatchStep={setBatchStep}
          batchSelectedKeys={batchSelectedKeys}
          onChangeBatchSelectedKeys={setBatchSelectedKeys}
          batchSelectedTargetIds={batchSelectedTargetIds}
          onChangeBatchSelectedTargetIds={setBatchSelectedTargetIds}
          batchConfirmedLegacyIds={batchConfirmedLegacyIds}
          onChangeBatchConfirmedLegacyIds={setBatchConfirmedLegacyIds}
          localBatchError={localBatchError}
          onChangeLocalBatchError={setLocalBatchError}
          onToggleBatchKey={toggleBatchKey}
          onToggleGroupBatchKeys={toggleGroupBatchKeys}
          onToggleBatchTarget={toggleBatchTarget}
          onExitBatchMode={exitBatchMode}
        />
      )}
    </View>
  );
}
