import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Dimensions, Platform, Pressable, View } from 'react-native';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import ScopedSecretList from './ScopedSecretList';
import {
  fetchHubSecrets,
  fetchNodeSecretRequests,
  fetchSecretGrants,
  friendlyNetworkErrorText,
  runNodeLifecycleAction,
  type HubConfig,
  type HubSecretKey,
  type SecretGrantRecord,
} from './api';
import { scopedSecrets } from './scoped-secrets-api';
import { mergeNodeSecretKeys, nodeSecretsNeedsUpgrade, validSecretInput, validSecretKey, type SecretActivation, type SecretScope, type SecretSnapshot } from './scoped-secrets';
import {
  BROKER_DEPLOY_VERCEL_SCOPE,
  GRANT_TTL_PRESETS,
  grantSyncStateLabel,
  usageScopeBadgeLabel,
  vaultDistributionErrorText,
  type VaultDistributeTarget,
} from './vault-distribution';
import './i18n-vault-broker';
import {
  ALL_GROUPS_FILTER,
  HUB_TTL_UNSUPPORTED_MESSAGE,
  LEGACY_TARGETS_NO_EXPIRY_HEADING,
  UNGROUPED_FILTER,
  batchCellOutcomeLabel,
  batchLimitErrorText,
  evaluateBatchTtlAndLegacyTargets,
  expandGroupToKeys,
  extractRetryableBatchCells,
  extractSecretGroups,
  formatBatchConfirmSummary,
  formatBatchDisabledSubmitLabel,
  formatCustomEnvConflictMessage,
  formatTtlLabel,
  groupSecretRows,
  partitionAndSortBatchResults,
  previewBatchSecretGrants,
} from './secret-group-batch';
import {
  BatchGrantBusyError,
  batchGrantScopeKeyOf,
  clearBatchGrantSession,
  getBatchGrantSession,
  reconcileBatchGrantSession,
  retryBatchGrantSession,
  startBatchGrantJob,
  subscribeBatchGrantSession,
  type BatchGrantSessionState,
} from './secret-batch-session';
import {
  SECRET_LIST_SOFT_TIMEOUT_MS,
  canUseVaultGrantPicker,
  classifyVaultCatalogResult,
  filterReadonlyTargetGrants,
  isVaultCatalogResponseFresh,
  secretForbiddenCopyKeys,
  secretFormEditable,
  secretListStatusText,
  secretSaveDisabled,
  secretWriteOutcome,
  shouldShowManualSecretForm,
  shouldShowVaultCatalogCard,
  vaultCatalogScopeKey,
  vaultGrantsCapabilityNotice,
  type SecretHardBlock,
  type SecretListState,
  type VaultCatalogState,
} from './scoped-secrets-ui-model';
import {
  manualRestartCommand, restartChoiceAfterAttempt, restartChoiceAfterSecret, restartChoiceText,
  type RestartChoice,
} from './node-restart-after-secret';
import SecretRequestCard from './SecretRequestCard';
import { useTranslation } from './i18n-react';
import './i18n-scoped-secrets';
import './i18n-provider-management';
import { providerHttpWarning } from './daemon-provider-management-api';
import { colors, mixHex, spacing, radius, type } from './theme';
import { buttonStyle, buttonTextStyle } from './elevation';

type Props = { cfg: HubConfig; daemonId?: string | null; nodeId?: string | null; nodeRuntimeVersion?: string | null; nodeSecretsCapable?: boolean; secretsHotCapable?: boolean; secretGrantsCapable?: boolean; externalSecretServer?: boolean; alias?: string; configUpdateCapable?: boolean | null | undefined; online?: boolean };

const mono = Platform.OS === 'ios' ? 'Menlo' : 'monospace';
const wrapKey = { minWidth: 0, ...(Platform.OS === 'web' ? { overflowWrap: 'anywhere' } : {}) };

function ScopedActionButton({ title, press, disabled = false, testID, variant = 'secondary', label, compact }: {
  title: string;
  press: () => void;
  disabled?: boolean;
  testID?: string;
  variant?: 'refresh' | 'primary' | 'secondary';
  label?: string;
  compact?: boolean;
}) {
  const refresh = variant === 'refresh';
  const kind = variant === 'primary' ? 'primary' : 'secondary';
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label ?? title}
      accessibilityState={{ disabled }} disabled={disabled} onPress={press}
      style={({ pressed, hovered }: any) => [
        buttonStyle(kind),
        { opacity: disabled ? 0.45 : pressed ? 0.7 : 1 },
        compact && { minHeight: 44 },
        refresh && { flexDirection: 'row', gap: 6, paddingHorizontal: spacing.sm, borderRadius: radius.item,
          backgroundColor: hovered || pressed ? colors.rowHover : 'transparent' },
      ]}>
      {refresh ? <Ionicons name="refresh-outline" size={16} color={colors.accent} /> : null}
      <Text style={[buttonTextStyle(kind), refresh && { fontSize: 13, fontWeight: '500' }]}>{title}</Text>
    </Pressable>
  );
}

export default function ScopedSecretsSection(props: Props) {
  return <Page key={JSON.stringify([batchGrantScopeKeyOf(props.cfg), props.daemonId, props.nodeId, props.nodeRuntimeVersion])} {...props} />;
}

function Page({ cfg, daemonId, nodeId, nodeRuntimeVersion, nodeSecretsCapable, secretsHotCapable, secretGrantsCapable, externalSecretServer, alias, configUpdateCapable, online }: Props) {
  const { t } = useTranslation();
  // Desktop split panes can be narrower than a phone in landscape.
  const [panelWidth, setPanelWidth] = useState(() => Dimensions.get('window').width);
  const compact = panelWidth < 580;
  const [showDetails, setShowDetails] = useState(false);
  const [snapshot, setSnapshot] = useState<SecretSnapshot | null>(null);
  const [independentSnap, setIndependentSnap] = useState<SecretSnapshot | null>(null);
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  // #5675 PR-2 —— 名称列表读取（listState）与写入提交（writing）完全解耦：
  // 读取名称列表绝不锁住输入框和保存按钮；超过 8 秒没结果立刻停转圈并提示可直接保存新密钥。
  const [listState, setListState] = useState<SecretListState>('idle');
  const [hardBlock, setHardBlock] = useState<SecretHardBlock>(null);
  const [writing, setWriting] = useState(false);
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'muted' | 'running' | 'blocked'>('muted');
  const [activationKind, setActivationKind] = useState<SecretActivation | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  // ANet Hub 密钥库已有键名（仅名称、用途备注与分组，永不含值）：供本节点/宿主机多选免明文授权（统一接入 secret-batch-session，切页不中断）。
  const currentTargetId = nodeId ? `node:${nodeId}` : daemonId ? `daemon:${daemonId}` : null;
  const [batchSession, setBatchSession] = useState<BatchGrantSessionState | null>(() => getBatchGrantSession(cfg));
  const vaultScope = vaultCatalogScopeKey(cfg);
  const vaultScopeRef = useRef(vaultScope);
  const vaultCatalogSeqRef = useRef(0);
  const vaultPickerAllowed = canUseVaultGrantPicker({ secretGrantsCapable, externalSecretServer });
  const [vaultRows, setVaultRows] = useState<HubSecretKey[]>([]);
  const [vaultCatalogState, setVaultCatalogState] = useState<VaultCatalogState>(() =>
    cfg.networkId?.trim() && vaultPickerAllowed ? { status: 'loading' } : { status: 'idle' },
  );
  const [vaultGroupSupported, setVaultGroupSupported] = useState(false);
  const [vaultGroupFilter, setVaultGroupFilter] = useState<string>(ALL_GROUPS_FILTER);
  const [vaultGrants, setVaultGrants] = useState<SecretGrantRecord[]>([]);
  const [vaultGrantsState, setVaultGrantsState] = useState<'loading' | 'ready' | 'unsupported' | 'error'>('loading');
  const [vaultPickerOpen, setVaultPickerOpen] = useState<boolean>(() => {
    if (!vaultPickerAllowed) return false;
    const initial = getBatchGrantSession(cfg);
    return Boolean(initial && currentTargetId && initial.targetIds.includes(currentTargetId));
  });
  const [selectedVaultKeys, setSelectedVaultKeys] = useState<string[]>([]);
  const [showAllVaultConfirmKeys, setShowAllVaultConfirmKeys] = useState(false);
  const [showVaultSuccessRows, setShowVaultSuccessRows] = useState(false);
  const [vaultAliasInput, setVaultAliasInput] = useState('');
  const [vaultTtlSeconds, setVaultTtlSeconds] = useState<number | null>(null);
  const [confirmedLegacyTargetIds, setConfirmedLegacyTargetIds] = useState<string[]>([]);
  const [vaultBatchError, setVaultBatchError] = useState<string | null>(null);
  const [focusedField, setFocusedField] = useState<string | null>(null);
  const prevSessionPhaseRef = useRef<string | null>(batchSession?.phase ?? null);
  // #4827 —— agent 举手要的 key：卡片级 saving/saved 状态（写完整份刷新后由 pending 消失体现）。
  const [requestSaving, setRequestSaving] = useState<string | null>(null);
  // #4827 —— REST GET /secrets 只回 pending（字段缺省 = 无）；MCP 轮询端点不带它。
  const [pendingRest, setPendingRest] = useState<{ key: string; label?: string }[]>([]);
  // #1511 / #5505 —— 保存/删除后统一在密钥页给重启闭环（倒计时自动重启或可照抄命令）。
  const [restartChoice, setRestartChoice] = useState<RestartChoice | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const restartTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const listCtrl = useRef<AbortController | null>(null);
  const writeCtrl = useRef<AbortController | null>(null);
  const mounted = useRef(true);

  const supported = !!(daemonId || nodeId) && !!cfg.networkId;
  const independent = !!nodeId && !daemonId;
  const upgradeRequired = independent && nodeSecretsCapable !== true
    && (nodeRuntimeVersion == null || nodeSecretsNeedsUpgrade(nodeRuntimeVersion));

  const clearRestartTimer = useCallback(() => {
    if (restartTimer.current) { clearInterval(restartTimer.current); restartTimer.current = null; }
  }, []);

  const dispatchRestartNow = useCallback(async (planned: RestartChoice) => {
    if (!nodeId) return;
    clearRestartTimer();
    if (mounted.current) setCountdown(null);
    const r = await runNodeLifecycleAction(cfg, 'restart_node', { node_id: nodeId, alias: alias ?? '' });
    if (!mounted.current) return;
    setRestartChoice(prev => restartChoiceAfterAttempt(prev ?? planned, r.ok ? { ok: true } : r, alias));
  }, [alias, cfg, clearRestartTimer, nodeId]);

  const offerRestartAfterSave = useCallback(() => {
    if (!nodeId) return;
    const planned = restartChoiceAfterSecret({ configUpdateCapable, online: online ?? false, alias });
    setRestartChoice(planned);
    if (planned.kind !== 'scheduled') { setCountdown(null); return; }
    clearRestartTimer();
    setCountdown(planned.countdownSeconds);
    let left = planned.countdownSeconds;
    restartTimer.current = setInterval(() => {
      left -= 1;
      if (left > 0) { if (mounted.current) setCountdown(left); return; }
      void dispatchRestartNow(planned);
    }, 1000);
  }, [alias, clearRestartTimer, configUpdateCapable, dispatchRestartNow, nodeId, online]);

  const cancelScheduledRestart = useCallback(() => {
    clearRestartTimer();
    if (mounted.current) setCountdown(null);
    setRestartChoice({ kind: 'manual', command: manualRestartCommand(alias) });
  }, [alias, clearRestartTimer]);

  const applyWriteOutcome = useCallback((
    activation: SecretActivation | undefined,
    action: 'put' | 'delete',
    isIndependentScope: boolean,
  ) => {
    const outcome = secretWriteOutcome(activation, action, isIndependentScope);
    setActivationKind(outcome.kind);
    setNoticeTone(outcome.tone);
    setNotice(outcome.text ?? (outcome.i18nKey ? t(outcome.i18nKey) : ''));
    if (outcome.shouldOfferRestart) {
      offerRestartAfterSave();
    } else {
      clearRestartTimer();
      setCountdown(null);
      setRestartChoice(null);
    }
  }, [clearRestartTimer, offerRestartAfterSave, t]);

  const loadList = useCallback(async () => {
    if (!supported || upgradeRequired) return;
    listCtrl.current?.abort();
    const ctrl = new AbortController();
    listCtrl.current = ctrl;
    setListState('loading');
    setNotice('');
    setNoticeTone('muted');
    setActivationKind(null);
    setDeleting(null);
    const pendingRead = nodeId ? fetchNodeSecretRequests(cfg, nodeId) : Promise.resolve([]);
    const primaryScope: SecretScope = { networkId: cfg.networkId!, daemonId: daemonId ?? null, nodeId: nodeId ?? null };
    const independentScope: SecretScope = { networkId: cfg.networkId!, daemonId: null, nodeId: nodeId ?? null };

    const result = await scopedSecrets(cfg, primaryScope, ctrl.signal, undefined, { timeoutMs: SECRET_LIST_SOFT_TIMEOUT_MS });
    const extraRead = daemonId && nodeId && nodeSecretsCapable && result.kind === 'ready'
      ? scopedSecrets(cfg, independentScope, ctrl.signal, undefined, { timeoutMs: SECRET_LIST_SOFT_TIMEOUT_MS }).catch(() => null)
      : Promise.resolve(null);
    const extraResult = await extraRead;
    void pendingRead.then(rows => { if (mounted.current) setPendingRest(rows); });
    if (!mounted.current || ctrl.signal.aborted || listCtrl.current !== ctrl) return;
    listCtrl.current = null;

    if (extraResult && extraResult.kind === 'ready') setIndependentSnap(extraResult.snapshot);
    else if (!daemonId) setIndependentSnap(null);

    if (result.kind === 'ready') {
      setHardBlock(null);
      setSnapshot(result.snapshot);
      setListState('ready');
    } else if (result.kind === 'unsupported' || result.kind === 'forbidden') {
      setSnapshot(null);
      setHardBlock(result.kind);
      setListState('error');
      setNotice(t(result.kind === 'unsupported' && independent ? 'scopedSecrets.nodeUnsupported' : `scopedSecrets.${result.kind}`));
    } else {
      // 超时 / 未确认（节点正在忙）：停止转圈、不锁输入框和保存按钮，允许直接保存新密钥。
      setHardBlock(null);
      setListState('timed_out');
    }
  }, [cfg.networkId, cfg.serverUrl, cfg.token, daemonId, independent, nodeId, nodeSecretsCapable, supported, t, upgradeRequired]);

  const resolveRevisionForWrite = async (scope: SecretScope, signal: AbortSignal, knownRev?: number): Promise<{ ok: true; revision: number } | { ok: false; kind: string }> => {
    if (typeof knownRev === 'number' && Number.isSafeInteger(knownRev) && knownRev >= 0) {
      return { ok: true, revision: knownRev };
    }
    const listed = await scopedSecrets(cfg, scope, signal);
    if (listed.kind === 'ready') return { ok: true, revision: listed.snapshot.revision };
    return { ok: false, kind: listed.kind };
  };

  const runWrite = async (
    write:
      | { action: 'put'; key: string; value: string; revision?: number; fromVault?: false }
      | { action: 'put'; key: string; fromVault: true; vaultKey?: string; revision?: number }
      | { action: 'delete'; key: string; revision?: number },
    targetIndependent = false,
  ) => {
    if (!supported || upgradeRequired || hardBlock || writeCtrl.current) return;
    // A grant can start in another panel before this one renders the subscription update.
    if (getBatchGrantSession(cfg)?.phase === 'running') return;
    listCtrl.current?.abort();
    listCtrl.current = null;
    const ctrl = new AbortController();
    writeCtrl.current = ctrl;
    setWriting(true);
    setNotice('');
    setNoticeTone('muted');
    setActivationKind(null);
    setDeleting(null);
    if (write.action === 'put' && !write.fromVault) setValue('');

    const primaryScope: SecretScope = { networkId: cfg.networkId!, daemonId: daemonId ?? null, nodeId: nodeId ?? null };
    const independentScope: SecretScope = { networkId: cfg.networkId!, daemonId: null, nodeId: nodeId ?? null };
    const scope = targetIndependent ? independentScope : primaryScope;
    const knownRev = write.revision ?? (targetIndependent ? independentSnap?.revision : snapshot?.revision);

    const revRes = await resolveRevisionForWrite(scope, ctrl.signal, knownRev);
    if (!mounted.current || ctrl.signal.aborted) return false;
    if (!revRes.ok) {
      writeCtrl.current = null;
      setWriting(false);
      if (revRes.kind === 'unsupported' || revRes.kind === 'forbidden') {
        setHardBlock(revRes.kind);
        setNotice(t(revRes.kind === 'unsupported' && independent ? 'scopedSecrets.nodeUnsupported' : `scopedSecrets.${revRes.kind}`));
      } else {
        setNotice(t(`scopedSecrets.${revRes.kind === 'cancelled' ? 'unconfirmed' : revRes.kind}`));
      }
      return false;
    }

    const result = await scopedSecrets(
      cfg,
      scope,
      ctrl.signal,
      write.action === 'delete'
        ? { action: 'delete', key: write.key, revision: revRes.revision }
        : write.fromVault
          ? { action: 'put', key: write.key, fromVault: true, ...(write.vaultKey && write.vaultKey !== write.key ? { vaultKey: write.vaultKey } : {}), revision: revRes.revision }
          : { action: 'put', key: write.key, value: write.value, revision: revRes.revision },
    );
    // #5675 PR-3: Daemon 托管节点保存/删除成功后，若子节点在线且支持 node_secrets / hot activation，
    // 发一次仅携带键名的 node_secret_reload 同步刷新 independentSnap 并读取子节点权威 activation。
    const canReloadChild = Boolean(daemonId && nodeId && !targetIndependent && result.kind === 'ready'
      && online !== false && (secretsHotCapable || nodeSecretsCapable));
    const extraRead = canReloadChild
      ? scopedSecrets(cfg, independentScope, ctrl.signal, { action: 'reload', key: write.key }, { timeoutMs: SECRET_LIST_SOFT_TIMEOUT_MS }).catch(() => null)
      : daemonId && nodeId && nodeSecretsCapable && !targetIndependent && result.kind === 'ready'
        ? scopedSecrets(cfg, independentScope, ctrl.signal, undefined, { timeoutMs: SECRET_LIST_SOFT_TIMEOUT_MS }).catch(() => null)
        : Promise.resolve(null);
    const extraResult = await extraRead;
    const pendingRead = nodeId ? fetchNodeSecretRequests(cfg, nodeId) : Promise.resolve([]);
    void pendingRead.then(rows => { if (mounted.current) setPendingRest(rows); });
    if (!mounted.current || ctrl.signal.aborted) return false;

    let writeOk = false;
    if (targetIndependent) {
      if (result.kind === 'ready') {
        writeOk = true;
        setIndependentSnap(result.snapshot);
        applyWriteOutcome(result.snapshot.activation, write.action, true);
      } else {
        if (result.kind === 'unsupported' || result.kind === 'forbidden') setHardBlock(result.kind);
        setNotice(t(`scopedSecrets.${result.kind === 'cancelled' ? 'unconfirmed' : result.kind}`));
      }
    } else {
      if (extraResult && extraResult.kind === 'ready') setIndependentSnap(extraResult.snapshot);
      else if (!daemonId) setIndependentSnap(null);
      if (result.kind === 'ready') {
        writeOk = true;
        setHardBlock(null);
        setSnapshot(result.snapshot);
        setListState('ready');
        const effectiveActivation = (canReloadChild && extraResult && extraResult.kind === 'ready')
          ? extraResult.snapshot.activation
          : result.snapshot.activation;
        applyWriteOutcome(effectiveActivation, write.action, independent);
      } else {
        if (result.kind === 'unsupported' || result.kind === 'forbidden') setHardBlock(result.kind);
        if (result.kind === 'vault_key_missing' || result.kind === 'vault_unavailable') {
          setNoticeTone('blocked');
          setNotice(vaultDistributionErrorText(result.kind));
        } else {
          setNotice(t(result.kind === 'unsupported' && independent ? 'scopedSecrets.nodeUnsupported' : `scopedSecrets.${result.kind === 'cancelled' ? 'unconfirmed' : result.kind}`));
        }
      }
    }
    writeCtrl.current = null;
    setWriting(false);
    return writeOk;
  };

  const refreshVaultCatalog = useCallback(() => {
    const scopeAtStart = vaultCatalogScopeKey(cfg);
    vaultScopeRef.current = scopeAtStart;
    const mySeq = ++vaultCatalogSeqRef.current;
    if (!supported || upgradeRequired || !cfg.networkId?.trim()) {
      setVaultRows([]);
      setVaultGroupSupported(false);
      setVaultGrants([]);
      setVaultGrantsState('loading');
      setVaultCatalogState({ status: 'idle' });
      return;
    }
    if (!vaultPickerAllowed) {
      // #6262: 节点明确不支持保险库自动下发时，不拉取可勾选目录，仅拉取现有授权以供只读展示（含部署代理只读卡）。
      setVaultRows([]);
      setVaultGroupSupported(false);
      setVaultCatalogState({ status: 'idle' });
      setVaultGrantsState('loading');
      void fetchSecretGrants(cfg).catch(() => ({ ok: false as const, error: '读不到现有授权，请重试' })).then(grantRes => {
        if (!mounted.current || !isVaultCatalogResponseFresh(scopeAtStart, vaultScopeRef.current, mySeq, vaultCatalogSeqRef.current)) {
          return;
        }
        if (grantRes.ok) {
          setVaultGrants(grantRes.grants);
          setVaultGrantsState('ready');
        } else if ('unsupported' in grantRes && grantRes.unsupported) {
          setVaultGrants([]);
          setVaultGrantsState('unsupported');
        } else {
          setVaultGrants([]);
          setVaultGrantsState('error');
        }
      });
      return;
    }
    setVaultCatalogState({ status: 'loading' });
    setVaultGrantsState('loading');
    void Promise.all([
      fetchHubSecrets(cfg, { includeGrants: true }).catch(err => ({
        ok: false as const,
        error: friendlyNetworkErrorText(err, ''),
      })),
      fetchSecretGrants(cfg).catch(() => ({ ok: false as const, error: '读不到现有授权，请重试' })),
    ]).then(([secRes, grantRes]) => {
      if (!mounted.current || !isVaultCatalogResponseFresh(scopeAtStart, vaultScopeRef.current, mySeq, vaultCatalogSeqRef.current)) {
        return;
      }
      if (secRes.ok) {
        const valid = secRes.keys.filter(k => k && validSecretKey(k.key)).sort((a, b) => a.key.localeCompare(b.key));
        setVaultRows(valid);
        setVaultGroupSupported(secRes.groupSupported === true);
        setVaultCatalogState(classifyVaultCatalogResult(secRes, valid.length));
      } else {
        // RBAC 403 或不支持时立即清空旧密钥名（fail-closed）；网络临时失败则保留已有列表并显式提示可重试。
        if ('forbidden' in secRes && secRes.forbidden || 'unsupported' in secRes && secRes.unsupported) {
          setVaultRows([]);
          setVaultGroupSupported(false);
          setSelectedVaultKeys([]);
          setVaultAliasInput('');
        }
        setVaultCatalogState(classifyVaultCatalogResult(secRes, 0));
      }
      if (grantRes.ok) {
        setVaultGrants(grantRes.grants);
        setVaultGrantsState('ready');
      } else if ('unsupported' in grantRes && grantRes.unsupported) {
        setVaultGrants([]);
        setVaultGrantsState('unsupported');
      } else {
        setVaultGrants([]);
        setVaultGrantsState('error');
      }
    }).catch(err => {
      if (!mounted.current || !isVaultCatalogResponseFresh(scopeAtStart, vaultScopeRef.current, mySeq, vaultCatalogSeqRef.current)) {
        return;
      }
      setVaultCatalogState(classifyVaultCatalogResult({ ok: false, error: friendlyNetworkErrorText(err, '') }, 0));
      setVaultGrantsState('error');
    });
  }, [cfg.networkId, cfg.serverUrl, cfg.token, supported, upgradeRequired, vaultPickerAllowed]);

  const handleRefreshAll = useCallback(() => {
    void loadList();
    refreshVaultCatalog();
  }, [loadList, refreshVaultCatalog]);

  const batchScopeKey = batchGrantScopeKeyOf(cfg);
  useEffect(() => {
    const cur = getBatchGrantSession(cfg);
    setBatchSession(cur);
    prevSessionPhaseRef.current = cur?.phase ?? null;
    if (vaultPickerAllowed && cur && currentTargetId && cur.targetIds.includes(currentTargetId)) {
      setVaultPickerOpen(true);
    }
    return subscribeBatchGrantSession(cfg, next => {
      if (!mounted.current) return;
      setBatchSession(next);
      const nextPhase = next?.phase ?? null;
      if (nextPhase === 'running') setDeleting(null);
      const prevPhase = prevSessionPhaseRef.current;
      prevSessionPhaseRef.current = nextPhase;
      if (vaultPickerAllowed && next && currentTargetId && next.targetIds.includes(currentTargetId)) {
        setVaultPickerOpen(true);
      }
      if (nextPhase !== prevPhase && (nextPhase === 'done' || nextPhase === 'failed')) {
        refreshVaultCatalog();
        void loadList();
      }
    });
  }, [batchScopeKey, currentTargetId, loadList, refreshVaultCatalog, vaultPickerAllowed]);

  useEffect(() => {
    if (vaultPickerAllowed) return;
    setVaultPickerOpen(false);
    setSelectedVaultKeys([]);
    setVaultAliasInput('');
    setConfirmedLegacyTargetIds([]);
    setVaultBatchError(null);
  }, [vaultPickerAllowed]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      vaultCatalogSeqRef.current += 1;
      clearRestartTimer();
      listCtrl.current?.abort();
      writeCtrl.current?.abort();
    };
  }, [clearRestartTimer]);

  // #6178 PR 2 —— 随 networkId / Hub / 鉴权变化自动重拉密钥库目录，切换网络时先清旧数据并递增序列号防串网。
  useEffect(() => {
    vaultScopeRef.current = vaultScope;
    vaultCatalogSeqRef.current += 1;
    setVaultRows([]);
    setVaultGroupSupported(false);
    setVaultGrants([]);
    setSelectedVaultKeys([]);
    setVaultAliasInput('');
    setVaultBatchError(null);
    refreshVaultCatalog();
  }, [vaultScope, refreshVaultCatalog]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const currentVaultTarget = useMemo<VaultDistributeTarget | null>(() => {
    if (nodeId) {
      return {
        id: `node:${nodeId}`,
        kind: 'node',
        nodeId,
        alias: alias || nodeId,
        daemonId: daemonId ?? null,
        ...(typeof secretGrantsCapable === 'boolean' ? { grantsCapable: secretGrantsCapable } : {}),
      };
    }
    if (daemonId) {
      return {
        id: `daemon:${daemonId}`,
        kind: 'daemon',
        nodeId: daemonId,
        alias: alias || daemonId,
        daemonId: null,
        ...(typeof secretGrantsCapable === 'boolean' ? { grantsCapable: secretGrantsCapable } : {}),
      };
    }
    return null;
  }, [alias, daemonId, nodeId, secretGrantsCapable]);

  const sessionMatchesCurrentTarget = Boolean(
    batchSession && currentVaultTarget && batchSession.targetIds.includes(currentVaultTarget.id),
  );
  const vaultBatchBusy = batchSession?.phase === 'running';
  const otherBatchRunning = Boolean(vaultBatchBusy && !sessionMatchesCurrentTarget);
  const activeVaultSession = sessionMatchesCurrentTarget ? batchSession : null;
  const activeVaultOutcome = activeVaultSession?.outcome ?? null;
  const vaultBatchProgress = sessionMatchesCurrentTarget && vaultBatchBusy
    ? (activeVaultSession?.progress?.label ?? '正在执行密钥授权…')
    : null;

  const vaultGroupMeta = useMemo(
    () => (vaultGroupSupported ? extractSecretGroups(vaultRows) : { groups: [], ungroupedCount: 0 }),
    [vaultGroupSupported, vaultRows],
  );
  const vaultSections = useMemo(() => {
    if (!vaultGroupSupported) return [{ id: '__flat__', label: '', isUngrouped: false, rows: vaultRows }];
    return groupSecretRows(vaultRows, vaultGroupFilter);
  }, [vaultGroupFilter, vaultGroupSupported, vaultRows]);
  const vaultDescriptions = useMemo(() => {
    const out: Record<string, string> = {};
    for (const r of vaultRows) {
      if (typeof r.description === 'string' && r.description.trim()) out[r.key] = r.description.trim();
    }
    return out;
  }, [vaultRows]);
  const singleSelectedVaultKey = selectedVaultKeys.length === 1 ? selectedVaultKeys[0] : null;
  const isCustomSingleAlias = Boolean(singleSelectedVaultKey && vaultAliasInput.trim() && vaultAliasInput.trim() !== singleSelectedVaultKey);
  const customAliasForPreview = isCustomSingleAlias ? vaultAliasInput.trim() : null;
  const vaultLimitError = useMemo(() => batchLimitErrorText(selectedVaultKeys.length, 1), [selectedVaultKeys.length]);
  const vaultTtlEval = useMemo(
    () => evaluateBatchTtlAndLegacyTargets({
      selectedTargets: currentVaultTarget ? [currentVaultTarget] : [],
      ttlSeconds: vaultTtlSeconds,
      grantsUnsupported: vaultGrantsState === 'unsupported',
      confirmedLegacyTargetIds,
    }),
    [confirmedLegacyTargetIds, currentVaultTarget, vaultGrantsState, vaultTtlSeconds],
  );
  const vaultPreview = useMemo(
    () => (vaultTtlEval.effectiveTargets.length > 0 && selectedVaultKeys.length > 0
      ? previewBatchSecretGrants(
        selectedVaultKeys,
        vaultTtlEval.effectiveTargets,
        currentVaultTarget ? [currentVaultTarget] : [],
        vaultGrants,
        { targetEnvName: customAliasForPreview },
      )
      : null),
    [currentVaultTarget, customAliasForPreview, selectedVaultKeys, vaultGrants, vaultTtlEval.effectiveTargets],
  );
  const vaultRetryable = useMemo(
    () => (activeVaultOutcome ? extractRetryableBatchCells(activeVaultOutcome.results) : null),
    [activeVaultOutcome],
  );

  const toggleVaultKey = useCallback((vk: string) => {
    setVaultBatchError(null);
    if (activeVaultSession && activeVaultSession.phase !== 'running') clearBatchGrantSession(cfg);
    setSelectedVaultKeys(prev => {
      const next = prev.includes(vk) ? prev.filter(k => k !== vk) : [...prev, vk];
      if (next.length === 1) setVaultAliasInput(next[0]);
      else setVaultAliasInput('');
      return next;
    });
  }, [activeVaultSession, cfg]);

  const toggleVaultGroupKeys = useCallback((groupId: string) => {
    const keys = expandGroupToKeys(vaultRows, groupId);
    if (keys.length === 0) return;
    setVaultBatchError(null);
    if (activeVaultSession && activeVaultSession.phase !== 'running') clearBatchGrantSession(cfg);
    setSelectedVaultKeys(prev => {
      const allSelected = keys.every(k => prev.includes(k));
      const next = allSelected ? prev.filter(k => !keys.includes(k)) : [...new Set([...prev, ...keys])];
      if (next.length === 1) setVaultAliasInput(next[0]);
      else setVaultAliasInput('');
      return next;
    });
  }, [activeVaultSession, cfg, vaultRows]);

  const applyVaultBatchGrant = useCallback(() => {
    if (!vaultPickerAllowed || !currentVaultTarget || vaultBatchBusy || writing) return;
    if (selectedVaultKeys.length === 0) return;

    if (vaultTtlEval.hubTtlBlocked) {
      setVaultBatchError(vaultTtlEval.hubTtlReason ?? HUB_TTL_UNSUPPORTED_MESSAGE);
      return;
    }
    if (vaultTtlEval.effectiveTargets.length === 0) {
      setVaultBatchError('请先勾选确认不支持自动到期的节点，或改选「永久」');
      return;
    }

    const customSingleTargetKey = selectedVaultKeys.length === 1 ? (vaultAliasInput.trim() || selectedVaultKeys[0]) : null;
    const hasCustomAlias = Boolean(customSingleTargetKey && customSingleTargetKey !== selectedVaultKeys[0]);
    if (hasCustomAlias && !validSecretKey(customSingleTargetKey!)) {
      setNoticeTone('blocked');
      setNotice(t('scopedSecrets.invalid'));
      return;
    }

    if (vaultGrantsState === 'error' || vaultGrantsState === 'loading') {
      setVaultBatchError('读不到现有授权，请先点击重新读取后再授权');
      return;
    }

    const limErr = batchLimitErrorText(selectedVaultKeys.length, vaultTtlEval.effectiveTargets.length);
    if (limErr) {
      setVaultBatchError(limErr);
      return;
    }

    if (vaultGrantsState === 'ready' && vaultPreview && vaultPreview.toCreate === 0) return;

    setVaultBatchError(null);
    setShowVaultSuccessRows(false);
    try {
      void startBatchGrantJob(cfg, {
        vaultKeys: selectedVaultKeys,
        targets: vaultTtlEval.effectiveTargets,
        ...(hasCustomAlias ? { targetEnvName: customSingleTargetKey } : {}),
        ttlSeconds: vaultTtlSeconds,
        confirmedLegacyTargetIds,
        preSubmitGrants: vaultGrantsState === 'ready' ? vaultGrants : null,
        previewSnapshot: vaultGrantsState === 'ready' && vaultPreview
          ? { toCreate: vaultPreview.toCreate, unchanged: vaultPreview.unchanged, conflicts: vaultPreview.conflicts }
          : null,
      }).catch(e => {
        if (mounted.current) {
          setVaultBatchError(e instanceof BatchGrantBusyError ? e.message : friendlyNetworkErrorText(e, '授权未能启动，请重试'));
        }
      });
    } catch (e: any) {
      setVaultBatchError(e instanceof BatchGrantBusyError ? e.message : friendlyNetworkErrorText(e, '授权未能启动，请重试'));
    }
  }, [
    cfg,
    confirmedLegacyTargetIds,
    currentVaultTarget,
    selectedVaultKeys,
    t,
    vaultAliasInput,
    vaultBatchBusy,
    vaultGrants,
    vaultGrantsState,
    vaultPreview,
    vaultTtlEval.effectiveTargets,
    vaultTtlEval.hubTtlBlocked,
    vaultTtlEval.hubTtlReason,
    vaultTtlSeconds,
    vaultPickerAllowed,
    writing,
  ]);

  const handleRetryScopedVault = useCallback(() => {
    if (!vaultPickerAllowed || !currentVaultTarget || vaultBatchBusy || activeVaultSession?.hasUncertain) return;
    setVaultBatchError(null);
    setShowVaultSuccessRows(false);
    try {
      void retryBatchGrantSession(cfg, [currentVaultTarget]).catch(e => {
        if (mounted.current) {
          setVaultBatchError(e instanceof BatchGrantBusyError ? e.message : friendlyNetworkErrorText(e, '重试失败，请稍后再试'));
        }
      });
    } catch (e: any) {
      setVaultBatchError(e instanceof BatchGrantBusyError ? e.message : friendlyNetworkErrorText(e, '重试失败，请稍后再试'));
    }
  }, [activeVaultSession?.hasUncertain, cfg, currentVaultTarget, vaultBatchBusy, vaultPickerAllowed]);

  const reconcileVaultBatchOutcome = useCallback(() => {
    if (!currentVaultTarget || vaultBatchBusy) return;
    setVaultBatchError(null);
    void reconcileBatchGrantSession(cfg);
  }, [cfg, currentVaultTarget, vaultBatchBusy]);

  const displayedKeys = snapshot ? mergeNodeSecretKeys(snapshot.keys, independentSnap?.keys ?? []) : [];
  const formEditable = secretFormEditable({ writing, hardBlock });
  // A background read leaves the form usable. Batch grants and manual changes share a revision.
  const saveDisabled = secretSaveDisabled({ writing: writing || vaultBatchBusy, hardBlock });
  const forbiddenCopy = secretForbiddenCopyKeys(Boolean(nodeId));
  const listStatus = secretListStatusText(listState);
  const fieldStyle = (id: string) => ({
    borderWidth: 1,
    borderColor: focusedField === id ? colors.accent : colors.border,
    borderRadius: radius.sm,
    padding: spacing.sm,
    paddingHorizontal: spacing.md,
    minHeight: compact ? 44 : 36,
    minWidth: 0,
    color: colors.text,
    fontSize: type.body,
    backgroundColor: colors.inputBg,
    outlineStyle: 'none',
  }) as any;
  const vaultGrantsBlocked = vaultGrantsState === 'error' || vaultGrantsState === 'loading';
  const vaultLegacyUnconfirmed = vaultTtlEval.legacyTargetsWithoutExpiry.length > 0 && vaultTtlEval.effectiveTargets.length === 0;
  const vaultHasConflictOnly = Boolean(vaultGrantsState === 'ready' && vaultPreview && vaultPreview.toCreate === 0 && vaultPreview.conflicts > 0);
  const vaultNothingToCreate = Boolean(vaultGrantsState === 'ready' && vaultPreview && vaultPreview.toCreate === 0);
  const vaultSubmitDisabled = !vaultPickerAllowed
    || saveDisabled
    || vaultGrantsBlocked
    || vaultTtlEval.hubTtlBlocked
    || vaultLegacyUnconfirmed
    || Boolean(vaultLimitError)
    || vaultNothingToCreate;
  const displayVaultBatchError = vaultBatchError || (sessionMatchesCurrentTarget && !activeVaultSession?.hasUncertain ? activeVaultSession?.error : null) || null;
  const vaultOutcomePartitioned = useMemo(
    () => (activeVaultOutcome ? partitionAndSortBatchResults(activeVaultOutcome.results) : { attentionRows: [], successRows: [] }),
    [activeVaultOutcome],
  );
  const visibleConfirmVaultKeys = showAllVaultConfirmKeys ? selectedVaultKeys : selectedVaultKeys.slice(0, 8);
  const hiddenConfirmVaultKeyCount = Math.max(0, selectedVaultKeys.length - visibleConfirmVaultKeys.length);
  const capabilityNotice = useMemo(
    () => vaultGrantsCapabilityNotice(secretGrantsCapable, Boolean(nodeId), externalSecretServer),
    [externalSecretServer, nodeId, secretGrantsCapable],
  );
  const readonlyTargetGrants = useMemo(
    () => (vaultPickerAllowed ? [] : filterReadonlyTargetGrants(vaultGrants, { nodeId, daemonId }, BROKER_DEPLOY_VERCEL_SCOPE)),
    [daemonId, nodeId, vaultGrants, vaultPickerAllowed],
  );
  const showVaultCatalogCard = shouldShowVaultCatalogCard({
    formEditable,
    networkId: cfg.networkId,
    vaultCatalogState,
    vaultRowsCount: vaultRows.length,
    hasCapabilityNotice: Boolean(capabilityNotice),
  });

  return <View testID="scoped-secrets" onLayout={e => setPanelWidth(Math.round(e.nativeEvent.layout.width))} style={{ gap: spacing.md }}>
    <View style={{ gap: spacing.xs }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <Text testID={nodeId ? 'node-section-title' : undefined} accessibilityRole="header" style={{ fontSize: type.title, fontWeight: '600', color: colors.text, flexShrink: 1 }}>{t('scopedSecrets.title')}</Text>
          {snapshot && listState === 'ready' ? (
            <View style={{ backgroundColor: colors.subtleFill, paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.pill }}>
              <Text testID="scoped-secret-count" style={{ color: colors.textSecondary, fontSize: type.small, fontWeight: '600' }}>{displayedKeys.length}</Text>
            </View>
          ) : null}
        </View>
        {supported && !upgradeRequired ? (
          <ScopedActionButton title={t('scopedSecrets.refreshShort')} label={t('scopedSecrets.refresh')} variant="refresh" compact={compact}
            testID="scoped-secret-refresh" disabled={writing || listState === 'loading'} press={handleRefreshAll} />
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.sm }}>
        <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 19 }}>
          {t(independent ? 'scopedSecrets.nodeIndependent' : nodeId ? 'scopedSecrets.node' : 'scopedSecrets.daemon')}
        </Text>
        <Pressable testID="scoped-secret-details" accessibilityRole="button" accessibilityState={{ expanded: showDetails }} aria-expanded={showDetails}
          onPress={() => setShowDetails(v => !v)} hitSlop={6}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: 24 }}>
          <Text style={{ color: colors.accent, fontSize: 13 }}>{t('scopedSecrets.details')}</Text>
          <Ionicons name={showDetails ? 'chevron-up' : 'chevron-down'} size={13} color={colors.accent} />
        </Pressable>
      </View>
      {showDetails ? <Text testID="scoped-secret-boundary" style={{ color: colors.textSecondary, fontSize: type.small, lineHeight: 18 }}>
        {t(secretsHotCapable ? 'scopedSecrets.nodeHotBoundary' : independent ? 'scopedSecrets.nodeBoundary' : 'scopedSecrets.boundary')}
      </Text> : null}
    </View>
    {providerHttpWarning(cfg.serverUrl) ? (
      <View testID="scoped-secret-http-warning" style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start',
        borderRadius: radius.item, backgroundColor: mixHex(colors.card, colors.blocked, 0.10), paddingHorizontal: spacing.md, paddingVertical: spacing.sm }}>
        <Ionicons name="warning-outline" size={17} color={colors.blocked} />
        <Text style={{ flex: 1, color: colors.textSecondary, fontSize: type.small, lineHeight: 18 }}>{t('providerManagement.httpWarning')}</Text>
      </View>
    ) : null}
    {!supported ? <Text>{t('scopedSecrets.unbound')}</Text> : upgradeRequired ? <View testID="scoped-secret-upgrade" style={{ gap: spacing.sm }}>
      {nodeRuntimeVersion ? <Text style={{ color: colors.text }}>{t('scopedSecrets.nodeRuntimeVersion', { version: nodeRuntimeVersion })}</Text> : null}
      <Text style={{ color: colors.textMuted }}>{t('scopedSecrets.nodeUnsupported')}</Text>
    </View> : <>
      {hardBlock === 'forbidden' ? (
        <View
          testID="scoped-secret-forbidden-banner"
          accessibilityRole="alert"
          style={{
            flexDirection: 'row',
            alignItems: 'flex-start',
            gap: spacing.sm,
            borderWidth: 1,
            borderColor: mixHex(colors.border, colors.blocked, 0.45),
            backgroundColor: mixHex(colors.card, colors.blocked, 0.10),
            borderRadius: radius.md,
            padding: spacing.md,
          }}
        >
          <Ionicons name="lock-closed-outline" size={18} color={colors.blocked} style={{ marginTop: 1 }} />
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text testID="scoped-secret-forbidden-title" style={{ color: colors.blocked, fontSize: type.body, fontWeight: '600' }}>
              {t('scopedSecrets.forbiddenTitle')}
            </Text>
            <Text testID="scoped-secret-notice" style={{ color: colors.text, fontSize: type.small, lineHeight: 19 }}>
              {t(forbiddenCopy.bodyKey)}
            </Text>
          </View>
        </View>
      ) : null}
      {writing ? <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}><ActivityIndicator color={colors.textMuted}/><Text style={{color:colors.textMuted}}>{t(independent ? 'scopedSecrets.nodeSaving' : 'scopedSecrets.saving')}</Text></View> : null}
      {restartChoice ? <View testID="node-secrets-restart-choice" style={{ borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.sm, gap: spacing.xs }}>
        <Text testID={`node-secrets-restart-${restartChoice.kind}`} style={{ color: restartChoice.kind === 'busy' ? colors.blocked : colors.textSecondary, fontSize: type.small }}>
          {restartChoiceText(restartChoice)}{countdown !== null ? `（剩余 ${countdown} 秒）` : ''}
        </Text>
        {countdown !== null ? <View style={{ flexDirection: 'row', gap: spacing.md }}>
          <Pressable testID="node-secrets-restart-now" disabled={writing} onPress={() => void dispatchRestartNow(restartChoice)}>
            <Text style={{ color: colors.accent, fontSize: type.small }}>立即重启</Text>
          </Pressable>
          <Pressable testID="node-secrets-restart-cancel" disabled={writing} onPress={cancelScheduledRestart}>
            <Text style={{ color: colors.textMuted, fontSize: type.small }}>取消重启</Text>
          </Pressable>
        </View> : null}
      </View> : null}
      {[...pendingRest, ...(snapshot?.pending ?? [])].filter((p, i, all) => all.findIndex(x => x.key === p.key) === i)
        .filter(p => !displayedKeys.some(k => k.key === p.key && k.source === (nodeId ? 'node' : 'daemon'))).map(p => <SecretRequestCard
          key={p.key}
          testID={`secret-request-${p.key}`}
          request={{ key: p.key, ...(p.label ? { label: p.label } : {}) }}
          phase={requestSaving === p.key ? 'saving' : 'idle'}
          readOnly={hardBlock !== null}
          readOnlyReason={hardBlock === 'forbidden' ? t(forbiddenCopy.bodyKey) : hardBlock ? t(`scopedSecrets.${hardBlock}`) : undefined}
          manualSaveDisabled={saveDisabled}
          onSave={v => {
            setRequestSaving(p.key);
            void runWrite({ action: 'put', key: p.key, value: v, ...(snapshot ? { revision: snapshot.revision } : {}) }).finally(() => setRequestSaving(null));
          }}
        />)}
      {listState === 'loading' ? (
        <View testID="scoped-secret-list-status" style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center', borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md }}>
          <ActivityIndicator size="small" color={colors.textMuted} />
          <Text style={{ color: colors.textMuted, fontSize: type.small }}>{listStatus}</Text>
        </View>
      ) : listState === 'timed_out' ? (
        <View testID="scoped-secret-list-status" style={{ borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md }}>
          <Text style={{ color: colors.blocked, fontSize: type.small }}>{listStatus}</Text>
        </View>
      ) : snapshot ? (
        <ScopedSecretList items={displayedKeys} node={!!nodeId} compact={compact} disabled={saveDisabled}
          deleting={deleting} onRequestDelete={setDeleting} onConfirmDelete={item => {
            if (item.independentOnly && independentSnap) {
              void runWrite({ action: 'delete', key: item.key, revision: independentSnap.revision }, true);
            } else {
              void runWrite({ action: 'delete', key: item.key, revision: snapshot.revision });
            }
          }} />
      ) : null}
      {nodeId ? (() => {
        const brokerNodeGrants = vaultGrants.filter(
          g => g.target_type === 'node'
            && g.target_id === nodeId
            && g.usage_scope === BROKER_DEPLOY_VERCEL_SCOPE
            && g.status === 'active',
        );
        if (brokerNodeGrants.length === 0) return null;
        return (
          <View
            testID="scoped-secret-broker-grants"
            style={{ borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md, gap: spacing.xs }}
          >
            <Text style={{ color: colors.text, fontWeight: '600', fontSize: type.body }}>
              {t('vaultBroker.scopedBannerTitle')}
            </Text>
            <Text style={{ color: colors.textSecondary, fontSize: type.small, lineHeight: 18 }}>
              {t('vaultBroker.scopedBannerHint')}
            </Text>
            {brokerNodeGrants.map(g => {
              const badge = usageScopeBadgeLabel(g.usage_scope);
              const tone = g.sync_state === 'broker_ready'
                ? colors.running
                : g.sync_state === 'broker_degraded' || g.sync_state === 'unsupported'
                  ? colors.blocked
                  : colors.textSecondary;
              return (
                <View key={g.grant_id} testID={`scoped-secret-broker-grant-${g.grant_id}`} style={{ gap: 2, paddingTop: spacing.xs }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                    <Text style={{ color: colors.text, fontWeight: '600', fontSize: type.small }}>{g.vault_key}</Text>
                    {badge ? (
                      <View style={{ paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: colors.tonalBg }}>
                        <Text style={{ color: colors.accent, fontSize: 11, fontWeight: '600' }}>{badge}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={{ color: tone, fontSize: type.small }}>
                    {grantSyncStateLabel(g.sync_state, g.synced_version, g.vault_version, { lastError: g.last_error })}
                  </Text>
                </View>
              );
            })}
          </View>
        );
      })() : null}
      {showVaultCatalogCard ? (
        <View testID="scoped-secret-vault-import" style={{ borderWidth: 1, borderColor: colors.border, borderRadius: radius.control,
          paddingHorizontal: compact ? spacing.md : spacing.lg, paddingVertical: spacing.md, gap: spacing.sm, backgroundColor: colors.card }}>
          {capabilityNotice ? (
            <>
              <View
                testID="scoped-secret-vault-capability-notice"
                style={{ padding: spacing.sm, borderRadius: radius.sm, backgroundColor: colors.subtleFill, gap: 4 }}
              >
                <Text style={{ color: colors.text, fontSize: type.small, fontWeight: '600' }}>
                  {t(capabilityNotice.titleKey)}
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: type.small, lineHeight: 18 }}>
                  {t(capabilityNotice.bodyKey)}
                </Text>
              </View>
              {readonlyTargetGrants.length > 0 ? (
                <View
                  testID="scoped-secret-vault-readonly-grants"
                  style={{ gap: spacing.xs, paddingTop: spacing.xs, borderTopWidth: 0.5, borderTopColor: colors.border }}
                >
                  <Text style={{ color: colors.text, fontSize: type.small, fontWeight: '600' }}>
                    {t('scopedSecrets.vaultReadonlyGrantsTitle')}
                  </Text>
                  <Text style={{ color: colors.textMuted, fontSize: 12, lineHeight: 17 }}>
                    {t('scopedSecrets.vaultReadonlyGrantsHint')}
                  </Text>
                  {readonlyTargetGrants.map(g => (
                    <View key={g.grant_id} testID={`scoped-secret-readonly-grant-${g.grant_id}`} style={{ gap: 2, paddingTop: 2 }}>
                      <Text style={{ color: colors.text, fontSize: type.small, fontWeight: '500' }}>
                        {g.vault_key}{g.target_env_name && g.target_env_name !== g.vault_key ? ` → ${g.target_env_name}` : ''}
                      </Text>
                      <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                        {grantSyncStateLabel(g.sync_state, g.synced_version, g.vault_version, { lastError: g.last_error })}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </>
          ) : vaultRows.length === 0 ? (
            vaultCatalogState.status === 'loading' ? (
              <View testID="scoped-secret-vault-loading" style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
                <ActivityIndicator size="small" color={colors.textMuted} />
                <Text style={{ color: colors.textSecondary, fontSize: type.small }}>正在读取网络密钥库…</Text>
              </View>
            ) : vaultCatalogState.status === 'forbidden' ? (
              <View testID="scoped-secret-vault-forbidden" style={{ gap: spacing.xs }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm }}>
                  <Text style={{ color: colors.text, fontWeight: '600', fontSize: type.body }}>{t('scopedSecrets.vaultTitle')}</Text>
                  <Pressable testID="scoped-secret-vault-catalog-retry" accessibilityRole="button" hitSlop={8} onPress={refreshVaultCatalog}>
                    <Text style={{ color: colors.accent, fontSize: type.small, fontWeight: '500' }}>重新检查</Text>
                  </Pressable>
                </View>
                <Text style={{ color: colors.textSecondary, fontSize: type.small, lineHeight: 18 }}>
                  {vaultCatalogState.message}
                </Text>
              </View>
            ) : vaultCatalogState.status === 'unsupported' ? (
              <View testID="scoped-secret-vault-unsupported" style={{ gap: spacing.xs }}>
                <Text style={{ color: colors.text, fontWeight: '600', fontSize: type.body }}>{t('scopedSecrets.vaultTitle')}</Text>
                <Text style={{ color: colors.textSecondary, fontSize: type.small, lineHeight: 18 }}>
                  {vaultCatalogState.message}
                </Text>
              </View>
            ) : vaultCatalogState.status === 'error' ? (
              <View testID="scoped-secret-vault-error" style={{ gap: spacing.xs }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm }}>
                  <Text style={{ color: colors.text, fontWeight: '600', fontSize: type.body }}>{t('scopedSecrets.vaultTitle')}</Text>
                  <Pressable testID="scoped-secret-vault-catalog-retry" accessibilityRole="button" hitSlop={8} onPress={refreshVaultCatalog}>
                    <Text style={{ color: colors.accent, fontSize: type.small, fontWeight: '600' }}>重试</Text>
                  </Pressable>
                </View>
                <Text style={{ color: colors.failed, fontSize: type.small, lineHeight: 18 }}>
                  {vaultCatalogState.message}
                </Text>
              </View>
            ) : (
              <View testID="scoped-secret-vault-empty" style={{ gap: spacing.xs }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm }}>
                  <Text style={{ color: colors.text, fontWeight: '600', fontSize: type.body }}>{t('scopedSecrets.vaultTitle')}</Text>
                  <Pressable testID="scoped-secret-vault-catalog-retry" accessibilityRole="button" hitSlop={8} onPress={refreshVaultCatalog}>
                    <Text style={{ color: colors.accent, fontSize: type.small, fontWeight: '500' }}>刷新</Text>
                  </Pressable>
                </View>
                <Text style={{ color: colors.textSecondary, fontSize: type.small, lineHeight: 18 }}>
                  当前网络密钥库暂无可授权的密钥；可先在网络密钥库添加，或直接在下方手动保存。
                </Text>
              </View>
            )
          ) : (
            <>
              <Pressable
                testID="scoped-secret-vault-toggle"
                accessibilityRole="button"
                accessibilityState={{ expanded: vaultPickerOpen }}
                aria-expanded={vaultPickerOpen}
                onPress={() => setVaultPickerOpen(o => !o)}
                style={({ pressed }) => ({ flexDirection: 'row', gap: spacing.sm, alignItems: 'center', minHeight: compact ? 44 : 32, opacity: pressed ? 0.7 : 1 })}
              >
                <Ionicons name="lock-closed-outline" size={17} color={colors.textSecondary} />
                <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: spacing.sm, rowGap: 2 }}>
                  <Text style={{ color: colors.text, fontWeight: '600', fontSize: type.body }}>{t('scopedSecrets.vaultTitle')}</Text>
                  <Text style={{ color: colors.textSecondary, fontSize: type.small }}>{t('scopedSecrets.available', { count: vaultRows.length })}</Text>
                  {selectedVaultKeys.length ? <Text accessibilityLiveRegion="polite" style={{ fontSize: type.small, color: colors.accent, fontWeight: '600' }}>
                    {t('scopedSecrets.picked', { count: selectedVaultKeys.length })}
                  </Text> : null}
                </View>
                <Text style={{ color: colors.accent, fontSize: 13, fontWeight: '500' }}>
                  {t(vaultCatalogState.status === 'loading' ? 'scopedSecrets.refreshing' : vaultPickerOpen ? 'scopedSecrets.collapse' : 'scopedSecrets.choose')}
                </Text>
                <Ionicons name={vaultPickerOpen ? 'chevron-up' : 'chevron-down'} size={15} color={colors.accent} />
              </Pressable>
              {vaultCatalogState.status === 'error' ? (
                <View testID="scoped-secret-vault-error" style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm }}>
                  <Text style={{ color: colors.failed, fontSize: type.small, flex: 1 }}>
                    {vaultCatalogState.message}
                  </Text>
                  <Pressable testID="scoped-secret-vault-catalog-retry" accessibilityRole="button" hitSlop={8} onPress={refreshVaultCatalog}>
                    <Text style={{ color: colors.accent, fontSize: type.small, fontWeight: '600' }}>重试</Text>
                  </Pressable>
                </View>
              ) : null}
          {vaultPickerOpen ? (
            <View style={{ gap: spacing.md }}>
              <Text style={{ color: colors.textSecondary, fontSize: type.small }}>
                {t(nodeId ? 'scopedSecrets.vaultForNode' : 'scopedSecrets.vaultForMachine')}
              </Text>

              {vaultGroupSupported ? (
                <View testID="scoped-secret-vault-group-filters" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
                  {[
                    { id: ALL_GROUPS_FILTER, label: `${t('scopedSecrets.allGroups')} (${vaultRows.length})` },
                    ...vaultGroupMeta.groups.map(g => ({ id: g.name, label: `${g.name} (${g.count})` })),
                    ...(vaultGroupMeta.ungroupedCount > 0 ? [{ id: UNGROUPED_FILTER, label: `${t('scopedSecrets.ungrouped')} (${vaultGroupMeta.ungroupedCount})` }] : []),
                  ].map(chip => {
                    const active = vaultGroupFilter === chip.id;
                    return (
                      <Pressable
                        key={chip.id}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }} aria-pressed={active}
                        onPress={() => setVaultGroupFilter(chip.id)}
                        style={({ pressed, hovered }: any) => ({
                          minHeight: compact ? 40 : 30,
                          maxWidth: '100%',
                          paddingHorizontal: 10,
                          paddingVertical: 4,
                          borderRadius: radius.item,
                          backgroundColor: active ? colors.tonalBg : hovered || pressed ? colors.rowHover : 'transparent',
                          justifyContent: 'center',
                          alignItems: 'center',
                        })}
                      >
                        <Text style={{ color: active ? colors.accent : colors.textSecondary, fontSize: type.small, lineHeight: 17, fontWeight: active ? '600' : '400', includeFontPadding: false }}>
                          {chip.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}

              {vaultSections.map(sec => {
                const secKeys = sec.rows.map(r => r.key);
                const allSecSelected = secKeys.length > 0 && secKeys.every(k => selectedVaultKeys.includes(k));
                return (
                  <View key={sec.id} style={{ gap: spacing.xs }}>
                    {sec.label ? (
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm }}>
                        <Text style={{ flexShrink: 1, color: colors.textSecondary, fontSize: type.small, fontWeight: '600' }}>
                          {t('scopedSecrets.groupCount', { group: sec.isUngrouped ? t('scopedSecrets.ungrouped') : sec.label, count: sec.rows.length })}
                        </Text>
                        <Pressable
                          testID={`scoped-secret-vault-group-all-${sec.id}`}
                          accessibilityRole="button"
                          disabled={writing || vaultBatchBusy}
                          style={{ minHeight: compact ? 40 : 28, justifyContent: 'center', opacity: writing || vaultBatchBusy ? 0.45 : 1 }}
                          onPress={() => toggleVaultGroupKeys(sec.id)}
                        >
                          <Text style={{ color: colors.accent, fontSize: type.small }}>
                            {t(allSecSelected ? 'scopedSecrets.groupNone' : 'scopedSecrets.groupAll')}
                          </Text>
                        </Pressable>
                      </View>
                    ) : null}
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                      {sec.rows.map(row => {
                        const active = selectedVaultKeys.includes(row.key);
                        return (
                          <Pressable
                            key={row.key}
                            testID={`scoped-secret-vault-key-${row.key}`}
                            accessibilityRole="checkbox"
                            accessibilityLabel={row.key}
                            aria-checked={active}
                            accessibilityState={{ checked: active, disabled: writing || vaultBatchBusy }}
                            disabled={writing || vaultBatchBusy}
                            onPress={() => toggleVaultKey(row.key)}
                            style={({ hovered, pressed }: any) => ({
                              flexDirection: 'row', gap: spacing.sm,
                              minHeight: compact ? 44 : 38,
                              width: compact ? '100%' : panelWidth >= 880 ? '32.5%' : '49%',
                              paddingHorizontal: spacing.md,
                              paddingVertical: spacing.sm,
                              borderRadius: radius.item,
                              borderWidth: 1,
                              borderColor: active ? colors.accent : colors.border,
                              backgroundColor: active ? colors.tonalBg : hovered || pressed ? colors.rowHover : colors.card,
                              opacity: writing || vaultBatchBusy ? 0.6 : 1,
                              alignItems: 'center',
                            })}
                          >
                            <Ionicons name={active ? 'checkbox' : 'square-outline'} size={17} color={active ? colors.accent : colors.textMuted} />
                            <Text style={[{ flex: 1, fontFamily: mono, color: active ? colors.accent : colors.text, fontSize: 13, lineHeight: 18 }, wrapKey]}>{row.key}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                );
              })}

              {/* 确认区（跳过选目标步，明确列出已选密钥名与快照边界） */}
              {selectedVaultKeys.length > 0 ? (
                <View testID="scoped-secret-vault-confirm-box" style={{ gap: spacing.md, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border }}>
                  <View style={{ gap: 6 }}>
                    <View testID="scoped-secret-vault-selected-list" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                      <Text style={{ color: colors.textSecondary, fontSize: type.small, fontWeight: '600' }}>{t('scopedSecrets.review')}</Text>
                      {visibleConfirmVaultKeys.map(k => (
                        <Pressable key={k} testID={`scoped-secret-unselect-${k}`} accessibilityRole="button"
                          accessibilityLabel={t('scopedSecrets.unselect', { name: k })} disabled={writing || vaultBatchBusy}
                          onPress={() => toggleVaultKey(k)}
                          style={{ maxWidth: '100%', minHeight: compact ? 40 : 28, flexDirection: 'row', alignItems: 'center', gap: 5,
                            paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radius.item, backgroundColor: colors.tonalBg }}>
                          <Text style={[{ flexShrink: 1, color: colors.accent, fontFamily: mono, fontSize: type.small, lineHeight: 17 }, wrapKey]}>{k}</Text>
                          <Ionicons name="close" size={14} color={colors.accent} />
                        </Pressable>
                      ))}
                      {hiddenConfirmVaultKeyCount > 0 ? (
                        <Pressable onPress={() => setShowAllVaultConfirmKeys(true)} style={{ justifyContent: 'center' }}>
                          <Text style={{ color: colors.accent, fontSize: 12 }}>{t('scopedSecrets.moreSelected', { count: hiddenConfirmVaultKeyCount })}</Text>
                        </Pressable>
                      ) : showAllVaultConfirmKeys && selectedVaultKeys.length > 8 ? (
                        <Pressable onPress={() => setShowAllVaultConfirmKeys(false)} style={{ justifyContent: 'center' }}>
                          <Text style={{ color: colors.textMuted, fontSize: 12 }}>{t('scopedSecrets.collapse')}</Text>
                        </Pressable>
                      ) : null}
                    </View>
                    <Text testID="scoped-secret-vault-snapshot-note" style={{ color: colors.textMuted, fontSize: 12 }}>
                      {t('scopedSecrets.snapshot')}
                    </Text>
                  </View>

                  {singleSelectedVaultKey && vaultDescriptions[singleSelectedVaultKey] ? (
                    <Text testID={`scoped-secret-vault-desc-${singleSelectedVaultKey}`} style={{ color: colors.textSecondary, fontSize: type.small }}>
                      {t('scopedSecrets.purpose', { description: vaultDescriptions[singleSelectedVaultKey] })}
                    </Text>
                  ) : null}

                  <View style={{ flexDirection: compact ? 'column' : 'row', gap: spacing.md }}>
                    <View style={{ flex: compact ? undefined : 1, minWidth: 0, gap: 6 }}>
                      <Text style={{ color: colors.textSecondary, fontSize: type.small }}>{t('scopedSecrets.ttl')}</Text>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
                        {GRANT_TTL_PRESETS.map(p => {
                          const active = vaultTtlSeconds === p.seconds;
                          const chipDisabled = writing || vaultBatchBusy || (vaultGrantsState === 'unsupported' && p.seconds !== null);
                          return (
                            <Pressable
                              key={p.label}
                              testID={`scoped-secret-vault-ttl-${p.seconds ?? 'forever'}`}
                              accessibilityRole="button"
                              accessibilityState={{ disabled: chipDisabled, selected: active }}
                              aria-pressed={active}
                              disabled={chipDisabled}
                              onPress={() => {
                                setVaultTtlSeconds(p.seconds);
                                setConfirmedLegacyTargetIds([]);
                              }}
                              style={{
                                minHeight: compact ? 40 : 36,
                                paddingHorizontal: 11,
                                paddingVertical: 4,
                                borderRadius: radius.item,
                                borderWidth: 1,
                                borderColor: active ? colors.accent : colors.border,
                                backgroundColor: active ? colors.tonalBg : colors.card,
                                opacity: chipDisabled ? 0.45 : 1,
                                justifyContent: 'center',
                                alignItems: 'center',
                              }}
                            >
                              <Text style={{ color: active ? colors.accent : colors.text, fontSize: type.small, lineHeight: 17, fontWeight: active ? '600' : '400', includeFontPadding: false }}>
                                {p.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                      {vaultGrantsState === 'unsupported' ? (
                        <Text testID="scoped-secret-vault-ttl-unsupported" style={{ color: colors.blocked, fontSize: 12 }}>
                          {HUB_TTL_UNSUPPORTED_MESSAGE}
                        </Text>
                      ) : null}
                      {vaultTtlEval.legacyTargetsWithoutExpiry.length > 0 ? (
                        <View testID="scoped-secret-vault-legacy-no-expiry" style={{ padding: spacing.sm, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.blocked, gap: 6 }}>
                          <Text style={{ color: colors.blocked, fontSize: type.small, fontWeight: '600' }}>
                            {LEGACY_TARGETS_NO_EXPIRY_HEADING}
                          </Text>
                          <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                            以下目标不支持按所选有效期自动收回，授权后会一直有效，请确认是否仍要授权（默认不勾）：
                          </Text>
                          {vaultTtlEval.legacyTargetsWithoutExpiry.map(lt => {
                            const checked = confirmedLegacyTargetIds.includes(lt.id);
                            return (
                              <Pressable
                                key={lt.id}
                                testID={`scoped-secret-legacy-confirm-${lt.id}`}
                                accessibilityRole="checkbox"
                                accessibilityState={{ checked }} aria-checked={checked}
                                disabled={writing || vaultBatchBusy}
                                onPress={() => setConfirmedLegacyTargetIds(prev => prev.includes(lt.id) ? prev.filter(x => x !== lt.id) : [...prev, lt.id])}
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

                    {singleSelectedVaultKey ? (
                      <View style={{ gap: 6, flex: compact ? undefined : 1, minWidth: 0 }}>
                        <Text style={{ color: colors.textSecondary, fontSize: type.small }}>{t('scopedSecrets.alias')}</Text>
                        <TextInput
                          testID="scoped-secret-vault-alias"
                          accessibilityLabel={t('scopedSecrets.alias')}
                          value={vaultAliasInput}
                          onChangeText={setVaultAliasInput}
                          onFocus={() => setFocusedField('vault-alias')}
                          onBlur={() => setFocusedField(cur => (cur === 'vault-alias' ? null : cur))}
                          editable={formEditable && !vaultBatchBusy}
                          autoCapitalize="characters"
                          autoCorrect={false}
                          style={fieldStyle('vault-alias')}
                        />
                      </View>
                    ) : null}
                  </View>

                  {vaultGrantsState === 'error' ? (
                    <View testID="scoped-secret-vault-grants-error" style={{ padding: spacing.sm, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.blocked, gap: 4 }}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={{ color: colors.failed, fontSize: type.small, fontWeight: '600' }}>读不到现有授权，请重试</Text>
                        <Pressable onPress={refreshVaultCatalog}>
                          <Text style={{ color: colors.accent, fontSize: type.small }}>重新读取</Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : vaultGrantsState === 'loading' ? (
                    <Text style={{ color: colors.textMuted, fontSize: type.small }}>正在读取现有授权…</Text>
                  ) : vaultTtlEval.hubTtlBlocked ? (
                    <Text testID="scoped-secret-vault-ttl-blocked" style={{ color: colors.failed, fontSize: type.small }}>
                      {vaultTtlEval.hubTtlReason}
                    </Text>
                  ) : vaultPreview ? (
                    <View style={{ padding: spacing.sm, borderRadius: radius.sm, backgroundColor: colors.subtleFill, gap: 6 }}>
                      <Text testID="scoped-secret-vault-preview" style={{ color: colors.text, fontSize: type.small, fontWeight: '600', lineHeight: 19 }}>
                        {vaultGrantsState === 'unsupported'
                          ? `即将以旧版兼容模式授权 ${selectedVaultKeys.length} 把密钥`
                          : formatBatchConfirmSummary(vaultPreview)}
                      </Text>
                      {singleSelectedVaultKey ? (
                        <Text testID="scoped-secret-vault-target" style={[{ fontFamily: mono, fontSize: type.small, lineHeight: 18, color: colors.text }, wrapKey]}>
                          {singleSelectedVaultKey}{isCustomSingleAlias ? ` → ${vaultAliasInput.trim()}` : ''}
                        </Text>
                      ) : null}
                      {vaultPreview.conflictDetails.length > 0 ? (
                        <View testID="scoped-secret-vault-conflict" style={{ gap: 4, paddingTop: 4, borderTopWidth: 0.5, borderTopColor: colors.border }}>
                          {vaultPreview.conflictDetails.map((c, idx) => (
                            <Text key={`vc-${c.vaultKey}-${idx}`} style={{ color: colors.blocked, fontSize: type.small, lineHeight: 18 }}>
                              {formatCustomEnvConflictMessage(c.conflictVaultKey)}
                            </Text>
                          ))}
                        </View>
                      ) : null}
                    </View>
                  ) : null}

                  {vaultLimitError ? (
                    <Text style={{ color: colors.failed, fontSize: type.small }}>{vaultLimitError}</Text>
                  ) : null}

                  <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
                    <Pressable
                      testID="scoped-secret-vault-apply"
                      accessibilityRole="button"
                      accessibilityState={{ disabled: vaultSubmitDisabled }}
                      disabled={vaultSubmitDisabled}
                      onPress={() => applyVaultBatchGrant()}
                      style={[buttonStyle('primary'), { opacity: vaultSubmitDisabled ? 0.45 : 1, maxWidth: '100%', height: 'auto', minHeight: compact ? 44 : 36, paddingVertical: spacing.sm }]}
                    >
                      <Text style={[buttonTextStyle('primary'), { textAlign: 'center', maxWidth: '100%' }]}>
                        {vaultBatchBusy
                          ? t('scopedSecrets.granting')
                          : vaultGrantsState === 'error'
                            ? t('scopedSecrets.cannotReadGrants')
                            : vaultTtlEval.hubTtlBlocked
                              ? t('scopedSecrets.noExpirySupport')
                              : vaultLegacyUnconfirmed
                                ? t('scopedSecrets.confirmPermanent')
                                : vaultHasConflictOnly
                                  ? t('scopedSecrets.aliasTaken')
                                  : vaultNothingToCreate && vaultPreview
                                    ? formatBatchDisabledSubmitLabel(vaultPreview)
                                    : singleSelectedVaultKey
                                      ? t('scopedSecrets.grant')
                                      : t('scopedSecrets.confirmBatch', { count: vaultPreview?.toCreate ?? selectedVaultKeys.length })}
                      </Text>
                    </Pressable>
                    <ScopedActionButton
                      title={t('scopedSecrets.clear')}
                      compact={compact}
                      testID="scoped-secret-vault-clear"
                      disabled={vaultBatchBusy}
                      press={() => {
                        setSelectedVaultKeys([]);
                        setVaultAliasInput('');
                        setConfirmedLegacyTargetIds([]);
                        setVaultBatchError(null);
                        if (activeVaultSession && activeVaultSession.phase !== 'running') clearBatchGrantSession(cfg);
                      }}
                    />
                  </View>
                </View>
              ) : null}

              {otherBatchRunning ? (
                <View testID="scoped-secret-vault-other-running" style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
                  <ActivityIndicator size="small" color={colors.accent} />
                  <Text style={{ color: colors.textSecondary, fontSize: type.small }}>
                    当前网络正在执行另一笔批量授权，请等待完成后再试。
                  </Text>
                </View>
              ) : null}

              {vaultBatchProgress ? (
                <View testID="scoped-secret-vault-progress" style={{ gap: 4 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
                    <ActivityIndicator size="small" color={colors.accent} />
                    <Text style={{ color: colors.textSecondary, fontSize: type.small }}>{vaultBatchProgress}</Text>
                  </View>
                  <Text style={{ color: colors.textMuted, fontSize: 12 }}>
                    切去别的页面不会中断本次授权，回来即可查看结果。
                  </Text>
                </View>
              ) : null}

              {displayVaultBatchError ? (
                <Text style={{ color: colors.failed, fontSize: type.small }}>{displayVaultBatchError}</Text>
              ) : null}

              {activeVaultOutcome && !vaultBatchBusy ? (
                <View testID="scoped-secret-vault-outcome" style={{ gap: 6, paddingTop: spacing.xs, borderTopWidth: 1, borderTopColor: colors.border }}>
                  {activeVaultSession?.driftFromPreview ? (
                    <Text testID="scoped-secret-vault-drift" style={{ color: colors.blocked, fontSize: 12 }}>
                      实际执行结果和刚才算的不一样，请核对以下明细。
                    </Text>
                  ) : null}
                  <Text style={{ color: colors.running, fontSize: type.small, fontWeight: '600' }}>
                    {[
                      activeVaultOutcome.summary.created > 0 ? `新增 ${activeVaultOutcome.summary.created}` : null,
                      (activeVaultOutcome.summary.applied ?? 0) > 0 ? `已生效 ${activeVaultOutcome.summary.applied}` : null,
                      activeVaultOutcome.summary.unchanged > 0 ? `已有不变 ${activeVaultOutcome.summary.unchanged}` : null,
                      activeVaultOutcome.summary.conflicts > 0 ? `冲突跳过 ${activeVaultOutcome.summary.conflicts}` : null,
                      activeVaultOutcome.summary.failed > 0 ? `失败 ${activeVaultOutcome.summary.failed}` : null,
                      activeVaultOutcome.summary.not_attempted > 0 ? `没来得及做 ${activeVaultOutcome.summary.not_attempted}` : null,
                    ].filter(Boolean).join(' · ') || '本次没有新增授权'}
                  </Text>
                  {activeVaultOutcome.results.some(r => r.reconcileLegacyUnknown === true) ? (
                    <Text style={{ color: colors.blocked, fontSize: 12 }}>
                      有已生效密钥暂无法判断是否为旧版节点，若未自动生效请手动刷新并核对。
                    </Text>
                  ) : null}
                  {vaultOutcomePartitioned.attentionRows.map((c, idx) => (
                    <Text key={`att-${c.vault_key}-${idx}`} style={{ color: c.error === 'target_env_conflict' || c.error === 'not_attempted' || c.reconciled === 'uncertain' ? colors.blocked : colors.failed, fontSize: type.small }}>
                      · {c.vault_key}：{batchCellOutcomeLabel(c)}
                    </Text>
                  ))}
                  {vaultOutcomePartitioned.successRows.length > 0 ? (
                    <Pressable onPress={() => setShowVaultSuccessRows(v => !v)}>
                      <Text style={{ color: colors.running, fontSize: type.small }}>
                        成功 {vaultOutcomePartitioned.successRows.length} 项（{showVaultSuccessRows ? '收起' : '展开'}）
                      </Text>
                    </Pressable>
                  ) : null}
                  {showVaultSuccessRows ? vaultOutcomePartitioned.successRows.map((c, idx) => (
                    <Text key={`ok-${c.vault_key}-${idx}`} style={{ color: colors.textSecondary, fontSize: type.small }}>
                      · {c.vault_key}：{batchCellOutcomeLabel(c)}
                    </Text>
                  )) : null}
                  {activeVaultSession?.hasUncertain ? (
                    <ScopedActionButton
                      title="重新核对"
                      testID="scoped-secret-vault-reconcile"
                      disabled={vaultBatchBusy}
                      press={() => reconcileVaultBatchOutcome()}
                    />
                  ) : vaultRetryable && vaultRetryable.count > 0 ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' }}>
                      <ScopedActionButton
                        title={`重试失败的 ${vaultRetryable.count} 项`}
                        testID="scoped-secret-vault-retry"
                        disabled={vaultBatchBusy}
                        press={() => handleRetryScopedVault()}
                      />
                      <Text style={{ color: colors.textMuted, fontSize: 12 }}>
                        沿用原有效期：{formatTtlLabel(activeVaultSession?.ttlSeconds)}
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
          ) : null}
            </>
          )}
        </View>
      ) : null}
      {shouldShowManualSecretForm(hardBlock) ? (
        <View testID="scoped-secret-manual" style={{ gap: spacing.md, marginTop: spacing.sm }}>
          <Text accessibilityRole="header" style={{ color: colors.text, fontSize: type.body, fontWeight: '600' }}>{t('scopedSecrets.manual')}</Text>
          <View style={{ flexDirection: compact ? 'column' : 'row', alignItems: compact ? 'stretch' : 'flex-end', gap: spacing.md }}>
            <View style={{ flex: compact ? undefined : 1, minWidth: 0, gap: 6 }}>
              <Text style={{ color: colors.textSecondary, fontSize: type.small }}>{t('scopedSecrets.keyName')}</Text>
              <TextInput testID="scoped-secret-name" accessibilityLabel={t('scopedSecrets.name')} value={key} onChangeText={setKey} editable={formEditable} autoCapitalize="characters" autoCorrect={false}
                placeholder={t('scopedSecrets.nameExample')} placeholderTextColor={colors.textMuted}
                onFocus={() => setFocusedField('manual-name')} onBlur={() => setFocusedField(cur => (cur === 'manual-name' ? null : cur))} style={fieldStyle('manual-name')} />
            </View>
            <View style={{ flex: compact ? undefined : 1, minWidth: 0, gap: 6 }}>
              <Text style={{ color: colors.textSecondary, fontSize: type.small }}>{t('scopedSecrets.valueLabel')}</Text>
              <TextInput testID="scoped-secret-value" accessibilityLabel={t('scopedSecrets.value')} value={value} onChangeText={setValue} editable={formEditable} secureTextEntry autoCapitalize="none" autoCorrect={false}
                placeholder={t('scopedSecrets.writeOnly')} placeholderTextColor={colors.textMuted}
                onFocus={() => setFocusedField('manual-value')} onBlur={() => setFocusedField(cur => (cur === 'manual-value' ? null : cur))} style={fieldStyle('manual-value')} />
            </View>
            <ScopedActionButton title={t('scopedSecrets.save')} testID="scoped-secret-save" variant="primary" compact={compact} disabled={saveDisabled} press={() => {
              if (!validSecretInput(key.trim(), value)) { setNotice(t('scopedSecrets.invalid')); return; }
              void runWrite({ action: 'put', key: key.trim(), value });
            }} />
          </View>
        </View>
      ) : null}
      {notice && hardBlock !== 'forbidden' ? (
        <View
          testID={activationKind ? `scoped-secret-activation-${activationKind}` : undefined}
          style={activationKind === 'shadowed' ? { borderWidth: 1, borderColor: colors.blocked, borderRadius: radius.md, padding: spacing.sm } : undefined}
        >
          <Text testID="scoped-secret-notice" style={{ color: noticeTone === 'blocked' ? colors.blocked : noticeTone === 'running' ? colors.running : colors.textMuted }}>
            {notice}
          </Text>
        </View>
      ) : null}
    </>}
  </View>;
}
