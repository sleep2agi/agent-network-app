// #6076 (parent #6072 PR4) — OpenCode V2 core Provider configuration UI:
//   - Built-in 332+ Provider directory with real-time search & popular-first ranking
//   - Dynamic auth methods: API Key (manual secure input OR Hub Vault secretKeyRef)
//     + dynamic Form.Fields + OAuth / Device / Command login with live countdown & polling
//   - Multi-account credential management (active switch, inline rename, two-step unbind)
//   - Instant catalog/model refresh callback after every connect/activate/delete
//   - Reusable panel (`OpenCodeV2ProviderPanel`) + `<DialogFrame>` modal (`OpenCodeV2ProviderModal`)
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { openExternal } from './open-external';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import { AppSwitch } from './AppSwitch';
import DialogFrame from './DialogFrame';
import ProviderMark from './ProviderMark';
import {
  OpenCodeV2CustomProviderSection,
  type OpenCodeV2CustomNodeRef,
} from './OpenCodeV2CustomProviderSection';
import { fetchHubSecrets, fetchNodeStatus, type HubConfig, type HubNode, type HubSecretKey } from './api';
import { useTranslation } from './i18n-react';
import './i18n-hub-provider-management';
import { checkOpenCodeV2NodeVersion } from './opencode-v2-version-gate';
import { compactUpgradeDialogMetrics, type ScopedStatusSessionRow } from './opencode-v2-version-recheck';
import {
  OpenCodeV2UpgradeActionButton,
  OpenCodeV2UpgradePromptBody,
  useOpenCodeV2VersionGate,
  type OpenCodeV2VersionGateController,
} from './OpenCodeV2UpgradePrompt';
import type { PaletteCatalogSnapshot } from './composer-model-palette';
import { colors, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import {
  activateOpenCodeV2Credential,
  cancelOpenCodeV2Command,
  cancelOpenCodeV2OAuth,
  completeOpenCodeV2OAuth,
  connectOpenCodeV2Key,
  deleteOpenCodeV2Credential,
  getOpenCodeV2Integration,
  listOpenCodeV2Credentials,
  listOpenCodeV2Integrations,
  pollOpenCodeV2CommandStatus,
  pollOpenCodeV2OAuthStatus,
  renameOpenCodeV2Credential,
  startOpenCodeV2Command,
  startOpenCodeV2OAuth,
  type OpenCodeV2AuthAttempt,
  type OpenCodeV2CredentialSummary,
  type OpenCodeV2FormField,
  type OpenCodeV2IntegrationMethod,
  type OpenCodeV2IntegrationSummary,
} from './opencode-v2-provider-api';
import {
  authFlowFromAttempt,
  buildConnectKeyPayload,
  catalogSnapshotFromProviderResult,
  connectedIntegrationsWithCredentials,
  extractMethodFormFields,
  filterAndSortIntegrations,
  formatCountdown,
  formatDegradedNotice,
  initialFormValues,
  normalizeFormOption,
  openCodeProviderMark,
  providerPopularBadge,
  validateAndBuildFormAnswer,
  type DynamicFormValues,
  type KeyInputSource,
  type SafeCredentialRow,
} from './opencode-v2-provider-model';

function CatalogMark({ id }: { id: string }) {
  const mark = openCodeProviderMark(id);
  return (
    <View style={styles.markBox} accessible={false}>
      {mark ? <ProviderMark id={mark} size={22} /> : <Ionicons name="cube-outline" size={19} color={colors.textSecondary} />}
    </View>
  );
}

const AUTH_POLL_MS = 2_500;
const METHOD_LABELS: Record<string, string> = {
  key: 'API Key',
  oauth: 'OAuth 登录',
  command: '命令登录',
  env: '环境变量',
};

function methodTitle(m: OpenCodeV2IntegrationMethod): string {
  if (m.label?.trim()) return m.label.trim();
  return METHOD_LABELS[m.type] ?? m.type;
}

function methodBadgeLabel(methodType: string): string {
  const low = methodType.toLowerCase();
  if (low === 'key' || low === 'api_key') return 'API Key';
  if (low === 'oauth') return 'OAuth';
  if (low === 'command') return 'Command';
  if (low === 'env') return 'Env';
  return methodType || 'Key';
}

export interface OpenCodeV2ProviderPanelProps {
  cfg: HubConfig;
  node: OpenCodeV2CustomNodeRef;
  /** Embedded inside NodeDetailScreen vs DialogFrame modal. */
  embedded?: boolean;
  /** Optional initial tab when opening directly into custom/hub apply view. */
  initialTab?: 'connected' | 'all' | 'custom';
  /** Called immediately after connect / OAuth complete / activate / delete so model lists refresh. */
  onCatalogChanged?: (snapshot: PaletteCatalogSnapshot | null) => void;
  /** Optional shared version-gate controller when hosted inside OpenCodeV2ProviderModal. */
  versionGateController?: OpenCodeV2VersionGateController;
  /** Reports whether the panel is currently showing a compact short state (loading / error / unsupported / blocked). */
  onShortStateChange?: (short: boolean) => void;
}

export function OpenCodeV2ProviderPanel({
  cfg,
  node,
  embedded = false,
  initialTab = 'connected',
  onCatalogChanged,
  versionGateController,
  onShortStateChange,
}: OpenCodeV2ProviderPanelProps) {
  const { t } = useTranslation();
  const { width: winWidth } = useWindowDimensions();
  const isDesktop = compactUpgradeDialogMetrics(winWidth).isDesktop;
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const localGate = useOpenCodeV2VersionGate(cfg, versionGateController ? null : node);
  const gateCtrl = versionGateController ?? localGate;
  const { resolvedVersion, versionGate, rechecking, feedback, feedbackSeq, recheckVersion, applyInitialStatusSessions } = gateCtrl;
  const effectiveNode = useMemo(
    () => (resolvedVersion && resolvedVersion !== node.version ? { ...node, version: resolvedVersion } : node),
    [node, resolvedVersion],
  );

  const [tab, setTab] = useState<'connected' | 'all' | 'custom'>(initialTab);
  const [customCount, setCustomCount] = useState(0);
  const [loading, setLoading] = useState(() => !versionGate.blocked);
  const [unsupportedMsg, setUnsupportedMsg] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [integrations, setIntegrations] = useState<OpenCodeV2IntegrationSummary[]>([]);
  const [credentials, setCredentials] = useState<OpenCodeV2CredentialSummary[]>([]);
  const [degradedNotice, setDegradedNotice] = useState<string | null>(null);

  // Search & selected provider detail view
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<OpenCodeV2IntegrationSummary | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [methodIdx, setMethodIdx] = useState(0);

  // API Key / Vault form state (sensitive values are cleared immediately after submit / back / unmount)
  const [keySource, setKeySource] = useState<KeyInputSource>('manual');
  const [apiKey, setApiKey] = useState('');
  const [keyVisible, setKeyVisible] = useState(false);
  const [secretKeyRef, setSecretKeyRef] = useState('');
  const [vaultQuery, setVaultQuery] = useState('');
  const [vaultSecrets, setVaultSecrets] = useState<HubSecretKey[] | null>(null);
  const [vaultLoading, setVaultLoading] = useState(false);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [accountLabel, setAccountLabel] = useState('');
  const [formValues, setFormValues] = useState<DynamicFormValues>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  // OAuth / Command live attempt state
  const [authKind, setAuthKind] = useState<'oauth' | 'command' | null>(null);
  const [authAttempt, setAuthAttempt] = useState<OpenCodeV2AuthAttempt | null>(null);
  const [authCode, setAuthCode] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [copiedHint, setCopiedHint] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Multi-account inline rename & two-step delete
  const [busyCredId, setBusyCredId] = useState<string | null>(null);
  const [renamingCredId, setRenamingCredId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const onCatalogChangedRef = useRef(onCatalogChanged);
  onCatalogChangedRef.current = onCatalogChanged;
  const vaultScope = `${cfg.serverUrl}|${cfg.token}|${cfg.networkId ?? ''}`;
  const vaultLoadedScopeRef = useRef<string | null>(null);
  const vaultCfgRef = useRef(cfg);
  vaultCfgRef.current = cfg;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      setApiKey('');
      setAuthCode('');
    };
  }, []);

  const clearSensitiveDrafts = useCallback(() => {
    setApiKey('');
    setKeyVisible(false);
    setAuthCode('');
    setAuthAttempt(null);
    setAuthKind(null);
    setActionError(null);
    setFieldErrors({});
  }, []);

  const loadAll = useCallback(async (opts?: { silent?: boolean }) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoadError(null);
    setUnsupportedMsg(null);
    let currentVersion: string | null = resolvedVersion?.trim() || node.version?.trim() || null;
    if (currentVersion && checkOpenCodeV2NodeVersion(currentVersion).blocked) {
      setLoading(false);
      return;
    }
    if (!opts?.silent) setLoading(true);
    if (!currentVersion) {
      const statusRes = await Promise.resolve()
        .then(() => fetchNodeStatus(cfg, node.alias?.trim() || undefined))
        .catch(() => null);
      if (!mountedRef.current || ctrl.signal.aborted) return;
      currentVersion = applyInitialStatusSessions(statusRes?.sessions as readonly ScopedStatusSessionRow[] | undefined);
    }
    if (checkOpenCodeV2NodeVersion(currentVersion).blocked) {
      setLoading(false);
      return;
    }
    const [intRes, credRes] = await Promise.all([
      listOpenCodeV2Integrations(cfg, node.node_id, { signal: ctrl.signal }),
      listOpenCodeV2Credentials(cfg, node.node_id, { signal: ctrl.signal }),
    ]);
    if (!mountedRef.current || ctrl.signal.aborted) return;
    setLoading(false);
    if (!intRes.ok) {
      if (intRes.unsupported) {
        setUnsupportedMsg(intRes.message || '当前 Hub 或节点版本暂不支持 OpenCode V2 Provider 远程配置，请升级后重试。');
      } else if (!intRes.cancelled) {
        setLoadError(intRes.message || intRes.error);
      }
      return;
    }
    const list = Array.isArray(intRes.result?.integrations) ? intRes.result.integrations : [];
    const creds = credRes.ok && Array.isArray(credRes.result?.credentials) ? credRes.result.credentials : [];
    setIntegrations(list);
    setCredentials(creds);
    setDegradedNotice(formatDegradedNotice(intRes.result?.degraded));
    if (!opts?.silent && creds.length === 0 && !list.some(i => (i.connections?.length ?? 0) > 0)) {
      setTab('all');
    }
  }, [cfg.serverUrl, cfg.token, cfg.networkId, node.node_id, node.alias, node.version, resolvedVersion, applyInitialStatusSessions]);

  useEffect(() => { void loadAll(); }, [loadAll]);

  useEffect(() => {
    setVaultSecrets(null);
    setVaultError(null);
    setVaultLoading(false);
    vaultLoadedScopeRef.current = null;
  }, [vaultScope]);

  // Load Hub Vault secret metadata lazily when user switches to Vault mode.
  // Intentionally exclude `vaultLoading` from deps so setVaultLoading(true) never triggers cleanup.
  useEffect(() => {
    if (keySource !== 'vault' || vaultLoadedScopeRef.current === vaultScope) return;
    let alive = true;
    setVaultLoading(true);
    setVaultError(null);
    void fetchHubSecrets(vaultCfgRef.current)
      .then(res => {
        if (!alive) return;
        vaultLoadedScopeRef.current = vaultScope;
        setVaultLoading(false);
        if (res.ok) setVaultSecrets(res.keys);
        else {
          setVaultSecrets([]);
          setVaultError(res.error);
        }
      })
      .catch(err => {
        if (!alive) return;
        setVaultLoading(false);
        setVaultSecrets([]);
        setVaultError(err instanceof Error ? err.message : '无法读取网络密钥清单');
      });
    return () => { alive = false; };
  }, [keySource, vaultScope]);

  const connectedGroups = useMemo(
    () => connectedIntegrationsWithCredentials(integrations, credentials),
    [integrations, credentials],
  );
  const connectedCountById = useMemo(() => {
    const m = new Map<string, number>();
    for (const g of connectedGroups) m.set(g.integrationID, g.credentials.length);
    return m;
  }, [connectedGroups]);

  const filteredAll = useMemo(
    () => filterAndSortIntegrations(integrations, query),
    [integrations, query],
  );

  // The existing ranking already puts popular entries first. Group the sorted
  // rows just once. Search keeps exact and prefix matches in their original order.
  const catalogGroups = useMemo(() => {
    const page = filteredAll.slice(0, 120);
    const split = query.trim() ? -1 : page.findIndex(row => !providerPopularBadge(row.id));
    if (split < 1) return [{ title: null, items: page }];
    return [
      { title: 'hubProvider.ocPopular', items: page.slice(0, split) },
      { title: 'hubProvider.ocOthers', items: page.slice(split) },
    ];
  }, [filteredAll, query]);

  const activeMethods = useMemo(() => {
    if (!selected) return [];
    return Array.isArray(selected.methods) && selected.methods.length > 0
      ? selected.methods
      : [{ type: 'key', label: 'API Key' }];
  }, [selected]);

  const activeMethod: OpenCodeV2IntegrationMethod | null = activeMethods[methodIdx] ?? activeMethods[0] ?? null;
  const activeFormFields = useMemo(() => extractMethodFormFields(activeMethod), [activeMethod]);

  useEffect(() => {
    setFormValues(initialFormValues(activeFormFields));
    setFieldErrors({});
  }, [selected?.id, methodIdx, activeFormFields]);

  const openProviderDetail = useCallback((item: OpenCodeV2IntegrationSummary) => {
    clearSensitiveDrafts();
    setSelected(item);
    setMethodIdx(0);
    setKeySource('manual');
    setSecretKeyRef('');
    setAccountLabel('');
    setActionNotice(null);
    setDetailLoading(true);
    void getOpenCodeV2Integration(cfg, node.node_id, item.id).then(res => {
      if (!mountedRef.current) return;
      setDetailLoading(false);
      if (res.ok && res.result?.integration) {
        setSelected(prev => (prev?.id === item.id ? res.result.integration : prev));
      }
    });
  }, [cfg, node.node_id, clearSensitiveDrafts]);

  const closeProviderDetail = useCallback(() => {
    clearSensitiveDrafts();
    setSelected(null);
  }, [clearSensitiveDrafts]);

  const authFlow = useMemo(() => authFlowFromAttempt(authAttempt, nowMs), [authAttempt, nowMs]);

  // Countdown tick while OAuth / Command attempt is pending
  useEffect(() => {
    if (!authAttempt || authFlow.isTerminal) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [authAttempt, authFlow.isTerminal]);

  // Background polling for OAuth / Command attempt status
  useEffect(() => {
    if (!selected || !authAttempt || !authKind || !authFlow.shouldPoll) return;
    let alive = true;
    const timer = setInterval(() => {
      void (async () => {
        const res = authKind === 'oauth'
          ? await pollOpenCodeV2OAuthStatus(cfg, node.node_id, { integrationID: selected.id, attemptID: authAttempt.attemptID })
          : await pollOpenCodeV2CommandStatus(cfg, node.node_id, { integrationID: selected.id, attemptID: authAttempt.attemptID });
        if (!alive || !mountedRef.current) return;
        if (!res.ok) return;
        const next = res.result?.attempt;
        if (!next) return;
        setAuthAttempt(next);
        const derived = authFlowFromAttempt(next, Date.now());
        if (derived.phase === 'completed') {
          setActionNotice(`已连接 ${selected.name}，正在刷新模型列表…`);
          await loadAll({ silent: true });
          onCatalogChangedRef.current?.(null);
        } else if (derived.phase === 'failed') {
          setActionError(next.message || next.error || '授权失败，请重试');
        }
      })();
    }, AUTH_POLL_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [selected, authAttempt, authKind, authFlow.shouldPoll, cfg, node.node_id, loadAll]);

  const handleConnectKey = async () => {
    if (!selected || submitting) return;
    setActionError(null);
    setActionNotice(null);
    const built = buildConnectKeyPayload({
      integrationID: selected.id,
      source: keySource,
      apiKey,
      secretKeyRef,
      label: accountLabel,
      fields: activeFormFields,
      formValues,
    });
    if (!built.ok) {
      setActionError(built.error);
      if (built.fieldErrors) setFieldErrors(built.fieldErrors);
      return;
    }
    setSubmitting(true);
    setFieldErrors({});
    // Clear plaintext key immediately from React input state before awaiting network round-trip.
    setApiKey('');
    setKeyVisible(false);
    try {
      const payload = built.payload;
      const res = await connectOpenCodeV2Key(
        cfg,
        node.node_id,
        'secretKeyRef' in payload
          ? { integrationID: payload.integrationID, secretKeyRef: payload.secretKeyRef, answer: payload.answer, label: payload.label }
          : { integrationID: payload.integrationID, key: payload.key, answer: payload.answer, label: payload.label },
      );
      if (!mountedRef.current) return;
      if (!res.ok) {
        setActionError(res.message || res.error || '连接失败');
        return;
      }
      // Clear any secret-marked dynamic form fields too
      setFormValues(prev => {
        const next = { ...prev };
        for (const f of activeFormFields) {
          if (f.secret || f.sensitive) next[f.name] = '';
        }
        return next;
      });
      setAccountLabel('');
      setActionNotice(`已连接 ${selected.name}，模型列表已刷新`);
      const snap = catalogSnapshotFromProviderResult(res.result?.catalog);
      await loadAll({ silent: true });
      onCatalogChangedRef.current?.(snap);
      setSelected(null);
      setTab('connected');
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const handleStartAuth = async (kind: 'oauth' | 'command') => {
    if (!selected || !activeMethod || authBusy) return;
    setActionError(null);
    setActionNotice(null);
    const formCheck = validateAndBuildFormAnswer(activeFormFields, formValues);
    if (!formCheck.ok) {
      setFieldErrors(formCheck.errors);
      setActionError(Object.values(formCheck.errors)[0] ?? '请检查表单字段');
      return;
    }
    setFieldErrors({});
    setAuthBusy(true);
    try {
      const params = {
        integrationID: selected.id,
        ...(activeMethod.id ? { methodID: activeMethod.id } : {}),
        ...(accountLabel.trim() ? { label: accountLabel.trim() } : {}),
        ...(Object.keys(formCheck.answer).length ? { answer: formCheck.answer } : {}),
      };
      const res = kind === 'oauth'
        ? await startOpenCodeV2OAuth(cfg, node.node_id, params)
        : await startOpenCodeV2Command(cfg, node.node_id, params);
      if (!mountedRef.current) return;
      if (!res.ok) {
        setActionError(res.message || res.error || '启动登录失败');
        return;
      }
      setAuthKind(kind);
      setAuthAttempt(res.result.attempt);
      setNowMs(Date.now());
      setFormValues(prev => {
        const next = { ...prev };
        for (const f of activeFormFields) {
          if (f.secret || f.sensitive) next[f.name] = '';
        }
        return next;
      });
    } finally {
      if (mountedRef.current) setAuthBusy(false);
    }
  };

  const handleCompleteOAuth = async () => {
    if (!selected || !authAttempt || authBusy) return;
    const code = authCode.trim();
    if (!code) {
      setActionError('请输入授权码或回调链接');
      return;
    }
    setActionError(null);
    setAuthBusy(true);
    setAuthCode('');
    try {
      const isUrl = /^https?:\/\//i.test(code);
      const res = await completeOpenCodeV2OAuth(cfg, node.node_id, {
        integrationID: selected.id,
        attemptID: authAttempt.attemptID,
        ...(isUrl ? { callbackURL: code } : { code }),
        ...(accountLabel.trim() ? { label: accountLabel.trim() } : {}),
      });
      if (!mountedRef.current) return;
      if (!res.ok) {
        setActionError(res.message || res.error || '提交授权码失败');
        return;
      }
      if (res.result.attempt) setAuthAttempt(res.result.attempt);
      if (res.result.completed) {
        setActionNotice(`已完成 ${selected.name} 授权，模型列表已刷新`);
        const snap = catalogSnapshotFromProviderResult(res.result.catalog);
        await loadAll({ silent: true });
        onCatalogChangedRef.current?.(snap);
        setSelected(null);
        setAuthAttempt(null);
        setAuthKind(null);
        setTab('connected');
      }
    } finally {
      if (mountedRef.current) setAuthBusy(false);
    }
  };

  const handleCancelAuth = async () => {
    if (!selected || !authAttempt || !authKind || authBusy) return;
    setAuthBusy(true);
    try {
      if (authKind === 'oauth') {
        await cancelOpenCodeV2OAuth(cfg, node.node_id, { integrationID: selected.id, attemptID: authAttempt.attemptID });
      } else {
        await cancelOpenCodeV2Command(cfg, node.node_id, { integrationID: selected.id, attemptID: authAttempt.attemptID });
      }
      if (!mountedRef.current) return;
      setAuthAttempt(null);
      setAuthKind(null);
      setAuthCode('');
      setActionNotice('已取消本次授权');
    } finally {
      if (mountedRef.current) setAuthBusy(false);
    }
  };

  const handleActivate = async (cred: SafeCredentialRow) => {
    if (busyCredId) return;
    setBusyCredId(cred.id);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await activateOpenCodeV2Credential(cfg, node.node_id, { credentialID: cred.id });
      if (!mountedRef.current) return;
      if (!res.ok) {
        setActionError(res.message || res.error || '切换活跃账号失败');
        return;
      }
      setActionNotice(`已切换活跃账号为「${cred.label}」`);
      const snap = catalogSnapshotFromProviderResult(res.result?.catalog);
      await loadAll({ silent: true });
      onCatalogChangedRef.current?.(snap);
    } finally {
      if (mountedRef.current) setBusyCredId(null);
    }
  };

  const handleRenameSubmit = async (cred: SafeCredentialRow) => {
    const nextLabel = renameDraft.trim();
    if (!nextLabel || busyCredId) return;
    setBusyCredId(cred.id);
    setActionError(null);
    try {
      const res = await renameOpenCodeV2Credential(cfg, node.node_id, { credentialID: cred.id, label: nextLabel });
      if (!mountedRef.current) return;
      if (!res.ok) {
        setActionError(res.message || res.error || '重命名失败');
        return;
      }
      setRenamingCredId(null);
      setRenameDraft('');
      setActionNotice(`已重命名为「${nextLabel}」`);
      await loadAll({ silent: true });
    } finally {
      if (mountedRef.current) setBusyCredId(null);
    }
  };

  const handleDeleteConfirm = async (cred: SafeCredentialRow) => {
    if (busyCredId) return;
    setBusyCredId(cred.id);
    setActionError(null);
    try {
      const res = await deleteOpenCodeV2Credential(cfg, node.node_id, { credentialID: cred.id });
      if (!mountedRef.current) return;
      if (!res.ok) {
        setActionError(res.message || res.error || '解绑失败');
        return;
      }
      setConfirmDeleteId(null);
      setActionNotice(`已解绑「${cred.label}」`);
      const snap = catalogSnapshotFromProviderResult(res.result?.catalog);
      await loadAll({ silent: true });
      onCatalogChangedRef.current?.(snap);
    } finally {
      if (mountedRef.current) setBusyCredId(null);
    }
  };

  const copyText = (text: string, hint: string) => {
    void Clipboard.setStringAsync(text);
    setCopiedHint(hint);
    setTimeout(() => { if (mountedRef.current) setCopiedHint(''); }, 2000);
  };

  const renderDynamicFields = (fields: readonly OpenCodeV2FormField[]) => {
    if (fields.length === 0) return null;
    return (
      <View style={styles.formSection} testID="opencode-v2-dynamic-form">
        {fields.map(field => {
          const val = formValues[field.name];
          const err = fieldErrors[field.name];
          const label = field.label || field.name;
          const options = (field.options ?? []).map(normalizeFormOption);

          if (field.type === 'boolean') {
            return (
              <View key={field.name} style={styles.switchFieldRow}>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text style={styles.fieldLabel}>{label}{field.required ? ' *' : ''}</Text>
                  {field.description ? <Text style={styles.fieldHint}>{field.description}</Text> : null}
                </View>
                <AppSwitch
                  value={Boolean(val)}
                  onValueChange={v => {
                    setFormValues(prev => ({ ...prev, [field.name]: v }));
                    setFieldErrors(prev => { const next = { ...prev }; delete next[field.name]; return next; });
                  }}
                />
              </View>
            );
          }

          if (field.type === 'select' && options.length > 0) {
            return (
              <View key={field.name} style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>{label}{field.required ? ' *' : ''}</Text>
                {field.description ? <Text style={styles.fieldHint}>{field.description}</Text> : null}
                <View style={styles.chipWrap}>
                  {options.map(opt => {
                    const on = val === opt.value;
                    return (
                      <Pressable
                        key={opt.value}
                        accessibilityRole="button"
                        accessibilityState={{ selected: on }}
                        onPress={() => {
                          setFormValues(prev => ({ ...prev, [field.name]: opt.value }));
                          setFieldErrors(prev => { const next = { ...prev }; delete next[field.name]; return next; });
                        }}
                        style={[styles.choiceChip, on && styles.choiceChipOn]}
                      >
                        <Text style={[styles.choiceChipText, on && styles.choiceChipTextOn]}>{opt.label}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                {err ? <Text style={styles.fieldError}>{err}</Text> : null}
              </View>
            );
          }

          if (field.type === 'multiselect' && options.length > 0) {
            const currentList = Array.isArray(val) ? val : [];
            return (
              <View key={field.name} style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>{label}{field.required ? ' *' : ''}</Text>
                {field.description ? <Text style={styles.fieldHint}>{field.description}</Text> : null}
                <View style={styles.chipWrap}>
                  {options.map(opt => {
                    const on = currentList.includes(opt.value);
                    return (
                      <Pressable
                        key={opt.value}
                        accessibilityRole="button"
                        accessibilityState={{ selected: on }}
                        onPress={() => {
                          const nextList = on ? currentList.filter(x => x !== opt.value) : [...currentList, opt.value];
                          setFormValues(prev => ({ ...prev, [field.name]: nextList }));
                          setFieldErrors(prev => { const next = { ...prev }; delete next[field.name]; return next; });
                        }}
                        style={[styles.choiceChip, on && styles.choiceChipOn]}
                      >
                        <Text style={[styles.choiceChipText, on && styles.choiceChipTextOn]}>{opt.label}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                {err ? <Text style={styles.fieldError}>{err}</Text> : null}
              </View>
            );
          }

          return (
            <View key={field.name} style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>{label}{field.required ? ' *' : ''}</Text>
              {field.description ? <Text style={styles.fieldHint}>{field.description}</Text> : null}
              <TextInput
                testID={`opencode-v2-field-${field.name}`}
                value={typeof val === 'string' ? val : ''}
                onChangeText={t => {
                  setFormValues(prev => ({ ...prev, [field.name]: t }));
                  setFieldErrors(prev => { const next = { ...prev }; delete next[field.name]; return next; });
                }}
                placeholder={field.placeholder || (field.type === 'integer' || field.type === 'number' ? '0' : label)}
                placeholderTextColor={colors.textMuted}
                secureTextEntry={Boolean(field.secret || field.sensitive)}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType={field.type === 'integer' || field.type === 'number' ? 'numeric' : 'default'}
                style={[styles.input, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
              />
              {err ? <Text style={styles.fieldError}>{err}</Text> : null}
            </View>
          );
        })}
      </View>
    );
  };

  const rootStyle = [styles.rootBase, embedded ? styles.rootEmbedded : styles.rootModal];
  const shortRootStyle = [styles.rootBase, embedded ? styles.rootEmbedded : styles.rootShortModal];
  const isVersionBlocked = Boolean(versionGate.blocked && versionGate.displayVersion);
  const isShortPanelState = loading || isVersionBlocked || Boolean(unsupportedMsg) || Boolean(loadError);

  useEffect(() => {
    onShortStateChange?.(isShortPanelState);
  }, [isShortPanelState, onShortStateChange]);

  if (isVersionBlocked && versionGate.displayVersion) {
    return (
      <View
        style={[
          styles.rootBase,
          embedded ? styles.rootEmbedded : styles.rootShortModal,
          embedded && styles.embeddedUpgradeCard,
        ]}
        testID="opencode-v2-version-gate"
      >
        <OpenCodeV2UpgradePromptBody
          displayVersion={versionGate.displayVersion}
          requiredVersion={versionGate.requiredVersion}
          checking={rechecking}
          feedback={feedback}
          hasCompletedCheck={feedbackSeq > 0}
          testID="opencode-v2-version-gate-body"
        />
        <OpenCodeV2UpgradeActionButton
          checking={rechecking}
          onRecheck={() => { void recheckVersion(); }}
          fullWidth={!isDesktop}
          testID="opencode-v2-version-recheck"
        />
      </View>
    );
  }

  if (loading) {
    return (
      <View style={shortRootStyle} testID="opencode-v2-provider-loading">
        <View style={styles.centerBox}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.mutedText}>正在读取 OpenCode V2 Provider 目录…</Text>
        </View>
      </View>
    );
  }

  if (unsupportedMsg) {
    return (
      <View style={shortRootStyle} testID="opencode-v2-provider-unsupported">
        <View style={styles.noticeCard}>
          <Ionicons name="information-circle-outline" size={20} color={colors.textSecondary} />
          <View style={{ flex: 1, gap: 6 }}>
            <Text style={styles.cardTitle}>需要升级 Hub 或节点</Text>
            <Text style={styles.mutedText}>{unsupportedMsg}</Text>
            <Pressable onPress={() => void loadAll()} accessibilityRole="button" style={styles.inlineLink}>
              <Text style={styles.linkText}>{t('hubProvider.opencodeV2VersionRecheck')}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  }

  if (loadError) {
    return (
      <View style={shortRootStyle} testID="opencode-v2-provider-error">
        <View style={styles.noticeCard}>
          <Ionicons name="alert-circle-outline" size={20} color={colors.failed} />
          <View style={{ flex: 1, gap: 6 }}>
            <Text style={styles.cardTitle}>无法读取 Provider 目录</Text>
            <Text style={styles.mutedText}>{loadError}</Text>
            <Pressable onPress={() => void loadAll()} accessibilityRole="button" style={styles.inlineLink}>
              <Text style={styles.linkText}>重试</Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  }

  // ── Provider detail / connect flow ──
  if (selected) {
    const mType = activeMethod?.type ?? 'key';
    const filteredVault = (vaultSecrets ?? []).filter(k =>
      !vaultQuery.trim() || k.key.toLowerCase().includes(vaultQuery.trim().toLowerCase()),
    );
    const countdown = formatCountdown(authFlow.remainingSec);

    const detailBody = (
      <>
          {detailLoading ? (
            <View style={styles.inlineRow}>
              <ActivityIndicator size="small" color={colors.textMuted} />
              <Text style={styles.mutedText}>正在同步认证方式…</Text>
            </View>
          ) : null}

          {activeMethods.length > 1 ? (
            <View style={styles.segBar} testID="opencode-v2-method-tabs">
              {activeMethods.map((m, idx) => {
                const on = idx === methodIdx;
                return (
                  <Pressable
                    key={`${m.type}-${m.id ?? idx}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    onPress={() => { clearSensitiveDrafts(); setMethodIdx(idx); }}
                    style={[styles.segBtn, on && styles.segBtnOn]}
                  >
                    <Text style={[styles.segText, on && styles.segTextOn]} numberOfLines={1}>{methodTitle(m)}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {mType === 'key' ? (
            <View style={styles.formCard}>
              <View style={styles.segBar} testID="opencode-v2-key-source-tabs">
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: keySource === 'manual' }}
                  testID="opencode-v2-key-source-manual"
                  onPress={() => { setKeySource('manual'); setActionError(null); }}
                  style={[styles.segBtn, keySource === 'manual' && styles.segBtnOn]}
                >
                  <Text style={[styles.segText, keySource === 'manual' && styles.segTextOn]}>手动输入 Key</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: keySource === 'vault' }}
                  testID="opencode-v2-key-source-vault"
                  onPress={() => { setKeySource('vault'); setApiKey(''); setActionError(null); }}
                  style={[styles.segBtn, keySource === 'vault' && styles.segBtnOn]}
                >
                  <Text style={[styles.segText, keySource === 'vault' && styles.segTextOn]}>Hub 密钥库 (Vault)</Text>
                </Pressable>
              </View>

              {keySource === 'manual' ? (
                <View style={styles.fieldGroup}>
                  <Text style={styles.fieldLabel}>API Key *</Text>
                  <View style={styles.secretInputRow}>
                    <TextInput
                      testID="opencode-v2-api-key-input"
                      value={apiKey}
                      onChangeText={t => { setApiKey(t); setActionError(null); }}
                      placeholder="sk-…"
                      placeholderTextColor={colors.textMuted}
                      secureTextEntry={!keyVisible}
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={[styles.secretInput, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                    />
                    <Pressable
                      onPress={() => setKeyVisible(v => !v)}
                      accessibilityRole="button"
                      accessibilityLabel={keyVisible ? '隐藏密钥' : '显示密钥'}
                      hitSlop={6}
                      style={{ padding: 4 }}
                    >
                      <Ionicons name={keyVisible ? 'eye-off-outline' : 'eye-outline'} size={17} color={colors.textMuted} />
                    </Pressable>
                  </View>
                  <Text style={styles.fieldHint}>提交后立即清空输入框，客户端与读回列表均不保留明文。</Text>
                </View>
              ) : (
                <View style={styles.fieldGroup} testID="opencode-v2-vault-picker">
                  <Text style={styles.fieldLabel}>选择 Hub 密钥库中的密钥（secretKeyRef）*</Text>
                  <TextInput
                    value={vaultQuery}
                    onChangeText={setVaultQuery}
                    placeholder="按密钥名称筛选…"
                    placeholderTextColor={colors.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[styles.input, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                  />
                  {vaultLoading ? (
                    <View style={styles.inlineRow}>
                      <ActivityIndicator size="small" color={colors.textMuted} />
                      <Text style={styles.mutedText}>正在读取网络密钥清单…</Text>
                    </View>
                  ) : vaultError ? (
                    <Text style={styles.fieldError}>{vaultError}</Text>
                  ) : filteredVault.length === 0 ? (
                    <Text style={styles.fieldHint}>当前网络密钥库暂无可用密钥，可在设置 → 密钥库新增，或切回「手动输入 Key」。</Text>
                  ) : (
                    <View style={styles.chipWrap}>
                      {filteredVault.slice(0, 24).map(k => {
                        const on = secretKeyRef === k.key;
                        return (
                          <Pressable
                            key={k.key}
                            accessibilityRole="button"
                            accessibilityState={{ selected: on }}
                            testID={`opencode-v2-vault-key-${k.key}`}
                            onPress={() => { setSecretKeyRef(k.key); setActionError(null); }}
                            style={[styles.choiceChip, on && styles.choiceChipOn]}
                          >
                            <Ionicons name="key-outline" size={12} color={on ? colors.accent : colors.textMuted} />
                            <Text style={[styles.choiceChipText, on && styles.choiceChipTextOn]}>{k.key}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  )}
                </View>
              )}

              {renderDynamicFields(activeFormFields)}

              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>账号备注（可选）</Text>
                <TextInput
                  testID="opencode-v2-label-input"
                  value={accountLabel}
                  onChangeText={setAccountLabel}
                  placeholder="例如：公司账号 / 个人额度"
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[styles.input, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                />
              </View>

              {actionError ? <Text style={styles.errorBanner} testID="opencode-v2-action-error">{actionError}</Text> : null}
              {actionNotice ? <Text style={styles.noticeBanner}>{actionNotice}</Text> : null}

              <Pressable
                testID="opencode-v2-connect-submit"
                accessibilityRole="button"
                disabled={submitting}
                onPress={() => void handleConnectKey()}
                style={({ pressed }) => [styles.primaryBtn, submitting && { opacity: 0.6 }, pressed && { opacity: 0.85 }]}
              >
                {submitting ? <ActivityIndicator size="small" color={colors.onAccent} /> : null}
                <Text style={styles.primaryBtnText}>{submitting ? '正在连接…' : '连接并刷新模型'}</Text>
              </Pressable>
            </View>
          ) : mType === 'oauth' || mType === 'command' ? (
            <View style={styles.formCard} testID={`opencode-v2-${mType}-flow`}>
              {!authAttempt ? (
                <>
                  {activeMethod?.description ? <Text style={styles.mutedText}>{activeMethod.description}</Text> : null}
                  {renderDynamicFields(activeFormFields)}
                  <View style={styles.fieldGroup}>
                    <Text style={styles.fieldLabel}>账号备注（可选）</Text>
                    <TextInput
                      value={accountLabel}
                      onChangeText={setAccountLabel}
                      placeholder="例如：工作账号"
                      placeholderTextColor={colors.textMuted}
                      style={[styles.input, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                    />
                  </View>
                  {actionError ? <Text style={styles.errorBanner}>{actionError}</Text> : null}
                  <Pressable
                    testID="opencode-v2-auth-start"
                    accessibilityRole="button"
                    disabled={authBusy}
                    onPress={() => void handleStartAuth(mType === 'oauth' ? 'oauth' : 'command')}
                    style={({ pressed }) => [styles.primaryBtn, authBusy && { opacity: 0.6 }, pressed && { opacity: 0.85 }]}
                  >
                    {authBusy ? <ActivityIndicator size="small" color={colors.onAccent} /> : null}
                    <Text style={styles.primaryBtnText}>
                      {authBusy ? '正在启动…' : mType === 'oauth' ? '开始 OAuth 授权登录' : '开始命令登录'}
                    </Text>
                  </Pressable>
                </>
              ) : (
                <View style={{ gap: spacing.sm }}>
                  <View style={styles.inlineBetween}>
                    <Text style={styles.cardTitle}>
                      {authFlow.phase === 'completed' ? '授权已完成'
                        : authFlow.phase === 'expired' ? '授权已过期'
                          : authFlow.phase === 'failed' ? '授权失败'
                            : '等待完成授权…'}
                    </Text>
                    {countdown && !authFlow.isTerminal ? (
                      <Text style={styles.countdownBadge} testID="opencode-v2-auth-countdown">{countdown}</Text>
                    ) : null}
                  </View>

                  {authAttempt.url ? (
                    <View style={styles.authBox}>
                      <Text style={styles.fieldLabel}>授权链接</Text>
                      <Text style={styles.monoText} numberOfLines={2} selectable>{authAttempt.url}</Text>
                      <View style={styles.inlineRow}>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => { void openExternal(authAttempt.url!); }}
                          style={styles.smallBtn}
                        >
                          <Ionicons name="open-outline" size={14} color={colors.accent} />
                          <Text style={styles.linkText}>打开链接</Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => copyText(authAttempt.url!, '已复制链接')}
                          style={styles.smallBtn}
                        >
                          <Ionicons name="copy-outline" size={14} color={colors.textSecondary} />
                          <Text style={styles.mutedText}>复制链接</Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : null}

                  {authAttempt.instructions || authAttempt.userCode ? (
                    <View style={styles.authBox}>
                      <Text style={styles.fieldLabel}>操作说明 / 设备码</Text>
                      {authAttempt.userCode ? (
                        <Text style={styles.deviceCode} selectable>{authAttempt.userCode}</Text>
                      ) : null}
                      {authAttempt.instructions ? (
                        <Text style={styles.mutedText} selectable>{authAttempt.instructions}</Text>
                      ) : null}
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => copyText(authAttempt.userCode || authAttempt.instructions || '', '已复制')}
                        style={styles.smallBtn}
                      >
                        <Ionicons name="copy-outline" size={14} color={colors.textSecondary} />
                        <Text style={styles.mutedText}>复制说明/设备码</Text>
                      </Pressable>
                    </View>
                  ) : null}

                  {copiedHint ? <Text style={styles.noticeBanner}>{copiedHint}</Text> : null}

                  {authFlow.needsCodeInput && authKind === 'oauth' && !authFlow.isTerminal ? (
                    <View style={styles.fieldGroup}>
                      <Text style={styles.fieldLabel}>输入授权码或回调 URL</Text>
                      <TextInput
                        testID="opencode-v2-auth-code-input"
                        value={authCode}
                        onChangeText={t => { setAuthCode(t); setActionError(null); }}
                        placeholder="粘贴授权码或完整回调链接…"
                        placeholderTextColor={colors.textMuted}
                        autoCapitalize="none"
                        autoCorrect={false}
                        style={[styles.input, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                      />
                      <Pressable
                        testID="opencode-v2-auth-complete"
                        accessibilityRole="button"
                        disabled={authBusy}
                        onPress={() => void handleCompleteOAuth()}
                        style={({ pressed }) => [styles.primaryBtn, authBusy && { opacity: 0.6 }, pressed && { opacity: 0.85 }]}
                      >
                        <Text style={styles.primaryBtnText}>{authBusy ? '正在验证…' : '提交授权码并完成'}</Text>
                      </Pressable>
                    </View>
                  ) : null}

                  {actionError ? <Text style={styles.errorBanner}>{actionError}</Text> : null}
                  {actionNotice ? <Text style={styles.noticeBanner}>{actionNotice}</Text> : null}

                  <View style={styles.inlineRow}>
                    {!authFlow.isTerminal ? (
                      <Pressable
                        testID="opencode-v2-auth-cancel"
                        accessibilityRole="button"
                        disabled={authBusy}
                        onPress={() => void handleCancelAuth()}
                        style={styles.secondaryBtn}
                      >
                        <Text style={styles.secondaryBtnText}>取消授权</Text>
                      </Pressable>
                    ) : (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => { setAuthAttempt(null); setAuthKind(null); setActionError(null); }}
                        style={styles.secondaryBtn}
                      >
                        <Text style={styles.secondaryBtnText}>重新发起</Text>
                      </Pressable>
                    )}
                  </View>
                </View>
              )}
            </View>
          ) : (
            <View style={styles.formCard}>
              <Text style={styles.cardTitle}>通过环境变量配置</Text>
              <Text style={styles.mutedText}>
                该 Provider 支持通过节点环境变量接入：
                {(activeMethod?.names ?? []).length > 0 ? ` ${(activeMethod?.names ?? []).join(' / ')}` : '请查看节点环境变量配置。'}
              </Text>
            </View>
          )}
      </>
    );

    return (
      <View style={rootStyle} testID="opencode-v2-provider-detail">
        <View style={styles.detailHeader}>
          <Pressable
            onPress={closeProviderDetail}
            accessibilityRole="button"
            testID="opencode-v2-provider-back"
            hitSlop={8}
            style={styles.backBtn}
          >
            <Ionicons name="chevron-back" size={18} color={colors.accent} />
            <Text style={styles.linkText}>返回列表</Text>
          </Pressable>
          <View style={{ flex: 1, minWidth: 0, alignItems: 'flex-end' }}>
            <Text style={styles.detailTitle} numberOfLines={1}>{selected.name}</Text>
            <Text style={styles.detailId} numberOfLines={1}>{selected.id}</Text>
          </View>
        </View>
        {embedded ? (
          <View style={styles.detailContent}>{detailBody}</View>
        ) : (
          <ScrollView style={styles.scrollArea} contentContainerStyle={styles.detailContent} keyboardShouldPersistTaps="handled">
            {detailBody}
          </ScrollView>
        )}
      </View>
    );
  }

  const connectedBody = connectedGroups.length === 0 ? (
    <View style={styles.emptyCard} testID="opencode-v2-connected-empty">
      <Text style={styles.cardTitle}>{t('hubProvider.ocStart')}</Text>
      <Text style={styles.mutedText}>{t('hubProvider.ocStartHelp')}</Text>
      <Pressable
        accessibilityRole="button"
        testID="opencode-v2-add-first"
        onPress={() => setTab('all')}
        style={styles.primaryBtn}
      >
        <Text style={styles.primaryBtnText}>{t('hubProvider.ocChoose')}</Text>
      </Pressable>
    </View>
  ) : (
    connectedGroups.map(group => (
      <View key={group.integrationID} style={styles.groupCard} testID={`opencode-v2-group-${group.integrationID}`}>
        <View style={styles.groupHeader}>
          <CatalogMark id={group.integrationID} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.groupTitle} numberOfLines={1}>{group.name}</Text>
            <Text style={styles.detailId} numberOfLines={1}>
              {group.integrationID}{group.modelCount ? ` · ${group.modelCount} 个模型` : ''}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            testID={`opencode-v2-add-account-${group.integrationID}`}
            onPress={() => openProviderDetail(group.integration ?? { id: group.integrationID, name: group.name, methods: [{ type: 'key' }] })}
            style={styles.smallBtn}
          >
            <Ionicons name="add" size={14} color={colors.accent} />
            <Text style={styles.linkText}>添加账号</Text>
          </Pressable>
        </View>

        {group.credentials.map((cred, idx) => {
          const busy = busyCredId === cred.id;
          const renaming = renamingCredId === cred.id;
          const confirmingDel = confirmDeleteId === cred.id;
          return (
            <View
              key={cred.id}
              style={[styles.credRow, idx > 0 && styles.credDivider]}
              testID={`opencode-v2-cred-${cred.id}`}
            >
              {renaming ? (
                <View style={styles.renameRow}>
                  <TextInput
                    value={renameDraft}
                    onChangeText={setRenameDraft}
                    placeholder="账号名称"
                    placeholderTextColor={colors.textMuted}
                    autoFocus
                    style={[styles.input, { flex: 1 }, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                  />
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => void handleRenameSubmit(cred)}
                    style={styles.smallPrimaryBtn}
                  >
                    <Text style={styles.smallPrimaryBtnText}>保存</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => { setRenamingCredId(null); setRenameDraft(''); }}
                    style={styles.smallBtn}
                  >
                    <Text style={styles.mutedText}>取消</Text>
                  </Pressable>
                </View>
              ) : (
                <>
                  <View style={styles.credMeta}>
                    <View style={[styles.statusDot, { backgroundColor: cred.active ? colors.running : colors.border }]} />
                    <Text style={styles.credLabel} numberOfLines={1}>{cred.label}</Text>
                    <View style={styles.methodTag}>
                      <Text style={styles.methodTagText}>{methodBadgeLabel(cred.methodType)}</Text>
                    </View>
                    {cred.active ? (
                      <View style={styles.activeTag}>
                        <Text style={styles.activeTagText}>当前活跃</Text>
                      </View>
                    ) : null}
                  </View>

                  <View style={styles.credActions}>
                    {!cred.active ? (
                      <Pressable
                        accessibilityRole="button"
                        testID={`opencode-v2-activate-${cred.id}`}
                        disabled={busy}
                        onPress={() => void handleActivate(cred)}
                        style={styles.smallBtn}
                      >
                        <Text style={styles.linkText}>{busy ? '切换中…' : '设为活跃'}</Text>
                      </Pressable>
                    ) : null}
                    <Pressable
                      accessibilityRole="button"
                      testID={`opencode-v2-rename-${cred.id}`}
                      disabled={busy}
                      onPress={() => { setRenamingCredId(cred.id); setRenameDraft(cred.label); setConfirmDeleteId(null); }}
                      style={styles.smallBtn}
                    >
                      <Text style={styles.mutedText}>重命名</Text>
                    </Pressable>
                    {confirmingDel ? (
                      <>
                        <Pressable
                          accessibilityRole="button"
                          testID={`opencode-v2-delete-confirm-${cred.id}`}
                          disabled={busy}
                          onPress={() => void handleDeleteConfirm(cred)}
                          style={styles.smallDangerBtn}
                        >
                          <Text style={styles.dangerText}>{busy ? '解绑中…' : '确认解绑'}</Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => setConfirmDeleteId(null)}
                          style={styles.smallBtn}
                        >
                          <Text style={styles.mutedText}>取消</Text>
                        </Pressable>
                      </>
                    ) : (
                      <Pressable
                        accessibilityRole="button"
                        testID={`opencode-v2-delete-${cred.id}`}
                        disabled={busy}
                        onPress={() => setConfirmDeleteId(cred.id)}
                        style={styles.smallBtn}
                      >
                        <Text style={styles.dangerText}>解绑</Text>
                      </Pressable>
                    )}
                  </View>
                </>
              )}
            </View>
          );
        })}
      </View>
    ))
  );

  // ── Main list view: 「已连接」 & 「全部 Provider (332+)」 ──
  return (
    <View style={rootStyle} testID="opencode-v2-provider-panel">
      <View style={styles.topBar}>
        <View style={[styles.segBar, { flex: 1 }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: tab === 'connected' }}
            testID="opencode-v2-tab-connected"
            onPress={() => setTab('connected')}
            style={[styles.segBtn, tab === 'connected' && styles.segBtnOn]}
          >
            <Text style={[styles.segText, tab === 'connected' && styles.segTextOn]}>
              {t('hubProvider.ocConnected')}{connectedGroups.length > 0 ? ' ' + connectedGroups.length : ''}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: tab === 'all' }}
            testID="opencode-v2-tab-all"
            onPress={() => setTab('all')}
            style={[styles.segBtn, tab === 'all' && styles.segBtnOn]}
          >
            <Text style={[styles.segText, tab === 'all' && styles.segTextOn]} numberOfLines={1}>
              {t('hubProvider.ocBuiltIn')}{integrations.length > 0 ? ' ' + integrations.length : ''}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: tab === 'custom' }}
            testID="opencode-v2-tab-custom"
            onPress={() => setTab('custom')}
            style={[styles.segBtn, tab === 'custom' && styles.segBtnOn]}
          >
            <Text style={[styles.segText, tab === 'custom' && styles.segTextOn]} numberOfLines={1}>
              {t('hubProvider.ocCustom')}{customCount > 0 ? ' ' + customCount : ''}
            </Text>
          </Pressable>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('hubProvider.ocRefresh')}
          testID="opencode-v2-refresh"
          onPress={() => void loadAll()}
          hitSlop={8}
          style={styles.iconBtn}
        >
          <Ionicons name="refresh-outline" size={16} color={colors.textSecondary} />
        </Pressable>
      </View>

      {degradedNotice ? (
        <Text style={styles.fieldHint} testID="opencode-v2-degraded-notice">{degradedNotice}</Text>
      ) : null}
      {actionError ? <Text style={styles.errorBanner}>{actionError}</Text> : null}
      {actionNotice ? <Text style={styles.noticeBanner}>{actionNotice}</Text> : null}

      {tab === 'custom' ? (
        <OpenCodeV2CustomProviderSection
          cfg={cfg}
          node={effectiveNode}
          embedded={embedded}
          onCountChanged={setCustomCount}
          onCatalogChanged={() => {
            void loadAll({ silent: true });
            onCatalogChangedRef.current?.(null);
          }}
        />
      ) : tab === 'connected' ? (
        embedded ? (
          <View style={styles.listContent}>{connectedBody}</View>
        ) : (
          <ScrollView style={styles.scrollArea} contentContainerStyle={styles.listContent} keyboardShouldPersistTaps="handled">
            {connectedBody}
          </ScrollView>
        )
      ) : (
        <View style={[styles.allTabBase, embedded ? styles.allTabEmbedded : styles.allTabModal]}>
          <View style={styles.searchWrap}>
            <Ionicons name="search-outline" size={16} color={colors.textMuted} />
            <TextInput
              testID="opencode-v2-provider-search"
              value={query}
              onChangeText={setQuery}
              placeholder={t('hubProvider.ocSearch')}
              accessibilityLabel={t('hubProvider.ocSearch')}
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={[styles.searchInput, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
            />
            {query ? (
              <Pressable onPress={() => setQuery('')} hitSlop={6} accessibilityRole="button" accessibilityLabel={t('hubProvider.ocClear')}>
                <Ionicons name="close-circle" size={16} color={colors.textMuted} />
              </Pressable>
            ) : null}
          </View>

          <ScrollView
            style={embedded ? styles.embeddedListScroll : styles.scrollArea}
            contentContainerStyle={styles.listContent}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
            {filteredAll.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.mutedText}>{t('hubProvider.ocEmpty')}</Text>
                <Pressable accessibilityRole="button" testID="opencode-v2-search-custom" style={styles.smallBtn}
                  onPress={() => setTab('custom')}>
                  <Text style={styles.linkText}>{t('hubProvider.ocCustomEntry')}</Text>
                  <Ionicons name="chevron-forward" size={15} color={colors.accent} />
                </Pressable>
              </View>
            ) : (
              catalogGroups.map(section => (
                <View key={section.title ?? 'all'} style={{ gap: 6 }}>
                  {section.title ? <Text style={styles.sectionLabel}>{t(section.title)}</Text> : null}
                  <View style={styles.catalogList}>
                    {section.items.map((item, idx) => {
                      const connCount = connectedCountById.get(item.id) ?? (item.connections?.length ?? 0);
                      const zh = providerPopularBadge(item.id);
                      const methodTags = Array.from(new Set((item.methods ?? []).map(m => methodBadgeLabel(m.type))));
                      const details = [
                        ...(item.id.toLowerCase() !== item.name.toLowerCase() ? [item.id] : []),
                        ...methodTags,
                        ...(item.modelCount ? [String(item.modelCount) + ' ' + t('hubProvider.ocModelCount')] : []),
                      ];
                      return (
                        <Pressable
                          key={item.id}
                          accessibilityRole="button"
                          testID={`opencode-v2-provider-row-${item.id}`}
                          onPress={() => openProviderDetail(item)}
                          style={({ pressed }) => [styles.providerRow, idx > 0 && styles.credDivider, pressed && { backgroundColor: colors.rowHover }]}
                        >
                          <CatalogMark id={item.id} />
                          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                            <View style={styles.inlineRow}>
                              <Text style={styles.providerName} numberOfLines={1}>
                                {item.name}{zh && zh.toLowerCase() !== item.name.toLowerCase() ? ` · ${zh}` : ''}
                              </Text>
                              {connCount > 0 ? (
                                <View style={styles.activeTag}>
                                  <Text style={styles.activeTagText}>已连 {connCount}</Text>
                                </View>
                              ) : null}
                            </View>
                            {details.length ? (
                              <Text style={styles.detailId} numberOfLines={2}>{details.join(' · ')}</Text>
                            ) : null}
                          </View>
                          <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ))
            )}
            {filteredAll.length > 120 ? (
              <Text style={[styles.fieldHint, { textAlign: 'center', paddingVertical: spacing.xs }]}>
                已展示前 120 / {filteredAll.length} 项，输入关键词可精准定位。
              </Text>
            ) : null}
          </ScrollView>
        </View>
      )}
    </View>
  );
}

/** Modal wrapper using `<DialogFrame>` (compact content-sized dialog for upgrade/short states, full 620x680 panel for catalog/forms). */
export function OpenCodeV2ProviderModal({
  visible,
  cfg,
  node,
  initialTab,
  onClose,
  onCatalogChanged,
}: {
  visible: boolean;
  cfg: HubConfig;
  node: OpenCodeV2CustomNodeRef | null;
  initialTab?: 'connected' | 'all' | 'custom';
  onClose: () => void;
  onCatalogChanged?: (snapshot: PaletteCatalogSnapshot | null) => void;
}) {
  const { t } = useTranslation();
  const { width: winWidth } = useWindowDimensions();
  const compactMetrics = compactUpgradeDialogMetrics(winWidth);
  const activeNode = visible ? node : null;
  const gateCtrl = useOpenCodeV2VersionGate(cfg, activeNode);
  const [panelShortState, setPanelShortState] = useState(false);

  useEffect(() => {
    setPanelShortState(false);
  }, [activeNode?.node_id, visible]);

  if (!visible || !node) return null;

  const isBlocked = Boolean(gateCtrl.versionGate.blocked && gateCtrl.versionGate.displayVersion);

  if (isBlocked && gateCtrl.versionGate.displayVersion) {
    return (
      <DialogFrame
        title={t('hubProvider.opencodeV2ModalTitle')}
        subtitle={node.alias}
        subtitleLayout="stacked"
        closeLabel={t('hubProvider.opencodeV2ModalClose')}
        onClose={onClose}
        scroll
        compact
        trapFocus
        maxWidth={compactMetrics.maxWidth}
        cardPadding={compactMetrics.cardPadding}
        footer={(
          <OpenCodeV2UpgradeActionButton
            checking={gateCtrl.rechecking}
            onRecheck={() => { void gateCtrl.recheckVersion(); }}
            fullWidth={!compactMetrics.isDesktop}
            testID="opencode-v2-version-recheck"
          />
        )}
        testID="opencode-v2-provider-modal"
      >
        <OpenCodeV2UpgradePromptBody
          displayVersion={gateCtrl.versionGate.displayVersion}
          requiredVersion={gateCtrl.versionGate.requiredVersion}
          checking={gateCtrl.rechecking}
          feedback={gateCtrl.feedback}
          hasCompletedCheck={gateCtrl.feedbackSeq > 0}
          testID="opencode-v2-version-gate"
        />
      </DialogFrame>
    );
  }

  return (
    <DialogFrame
      title={t('hubProvider.opencodeV2ModalTitle')}
      subtitle={node.alias}
      subtitleLayout="stacked"
      closeLabel={t('hubProvider.opencodeV2ModalClose')}
      onClose={onClose}
      scroll={false}
      compact={panelShortState}
      sectioned={!panelShortState}
      trapFocus
      maxWidth={panelShortState ? compactMetrics.maxWidth : 620}
      cardPadding={panelShortState ? compactMetrics.cardPadding : undefined}
      height={panelShortState ? undefined : 680}
      testID="opencode-v2-provider-modal"
    >
      <View style={panelShortState ? styles.modalShortWrap : styles.modalFullWrap}>
        <OpenCodeV2ProviderPanel
          cfg={cfg}
          node={node}
          initialTab={initialTab}
          onCatalogChanged={onCatalogChanged}
          versionGateController={gateCtrl}
          onShortStateChange={setPanelShortState}
        />
      </View>
    </DialogFrame>
  );
}

const makeStyles = () => StyleSheet.create({
  rootBase: {
    gap: spacing.sm + 2,
  },
  rootModal: {
    flex: 1,
    minHeight: 0,
  },
  rootShortModal: {
    flexGrow: 0,
    flexShrink: 0,
  },
  modalShortWrap: {
    flexGrow: 0,
    flexShrink: 1,
  },
  modalFullWrap: {
    flex: 1,
    minHeight: 0,
    padding: spacing.lg,
  },
  embeddedUpgradeCard: {
    backgroundColor: colors.card,
    borderRadius: radius.surface,
    padding: spacing.lg,
    gap: spacing.md,
  },
  rootEmbedded: {
    flexGrow: 0,
    flexShrink: 0,
    marginTop: spacing.md,
  },
  allTabBase: {
    gap: spacing.sm,
  },
  allTabModal: {
    flex: 1,
    minHeight: 0,
  },
  allTabEmbedded: {
    flexGrow: 0,
    flexShrink: 0,
  },
  embeddedListScroll: {
    maxHeight: 420,
    flexGrow: 0,
    flexShrink: 0,
  },
  scrollArea: {
    flex: 1,
    minHeight: 0,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  segBar: {
    flexDirection: 'row',
    backgroundColor: colors.subtleFill,
    borderRadius: radius.pill,
    padding: 3,
    gap: 2,
  },
  segBtn: {
    flex: 1,
    minHeight: 36,
    paddingVertical: 6,
    paddingHorizontal: 3,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segBtnOn: {
    backgroundColor: colors.card,
  },
  segText: {
    fontSize: typeScale.small,
    color: colors.textMuted,
    fontWeight: weight.medium,
  },
  segTextOn: {
    color: colors.text,
    fontWeight: weight.strong,
  },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: radius.pill,
    backgroundColor: colors.subtleFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    backgroundColor: colors.subtleFill,
    borderRadius: radius.control,
    paddingHorizontal: spacing.sm + 2,
    minHeight: 44,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    color: colors.text,
    fontSize: typeScale.body,
    paddingVertical: 0,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  sectionLabel: { fontSize: 12, fontWeight: weight.medium, color: colors.textSecondary, paddingHorizontal: 2 },
  catalogList: { borderRadius: radius.surface, borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  markBox: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  listContent: {
    gap: spacing.sm,
    paddingBottom: spacing.md,
  },
  providerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 58,
    gap: spacing.sm,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 9,
    backgroundColor: colors.card,
  },
  providerName: {
    fontSize: typeScale.body,
    color: colors.text,
    fontWeight: weight.medium,
    flexShrink: 1,
  },
  groupCard: {
    backgroundColor: colors.card,
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  groupTitle: {
    fontSize: 15,
    fontWeight: weight.strong,
    color: colors.text,
  },
  credRow: {
    paddingTop: spacing.xs + 2,
    gap: 6,
  },
  credDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    paddingTop: spacing.sm,
  },
  credMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: radius.pill,
  },
  credLabel: {
    fontSize: typeScale.body,
    color: colors.text,
    fontWeight: weight.medium,
    flexShrink: 1,
  },
  methodTag: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: radius.pill,
    backgroundColor: colors.subtleFill,
  },
  methodTagText: {
    fontSize: 11,
    color: colors.textSecondary,
  },
  activeTag: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: radius.pill,
    backgroundColor: `${colors.running}1f`,
  },
  activeTagText: {
    fontSize: 11,
    color: colors.running,
    fontWeight: weight.strong,
  },
  credActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  renameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  detailHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingBottom: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  detailTitle: {
    fontSize: 15,
    fontWeight: weight.strong,
    color: colors.text,
  },
  detailId: {
    fontSize: 12,
    color: colors.textMuted,
  },
  detailContent: {
    gap: spacing.md,
    paddingBottom: spacing.lg,
  },
  formCard: {
    gap: spacing.md,
  },
  formSection: {
    gap: spacing.sm + 2,
  },
  fieldGroup: {
    gap: 5,
  },
  fieldLabel: {
    fontSize: typeScale.small,
    color: colors.text,
    fontWeight: weight.medium,
  },
  fieldHint: {
    fontSize: 12,
    color: colors.textMuted,
    lineHeight: 17,
  },
  fieldError: {
    fontSize: 12,
    color: colors.failed,
  },
  switchFieldRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingVertical: 4,
  },
  input: {
    backgroundColor: colors.subtleFill,
    borderRadius: radius.control,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 9,
    color: colors.text,
    fontSize: typeScale.body,
  },
  secretInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.subtleFill,
    borderRadius: radius.control,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: spacing.sm + 2,
  },
  secretInput: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 9,
    color: colors.text,
    fontSize: typeScale.body,
  },
  choiceChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.subtleFill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
  },
  choiceChipOn: {
    backgroundColor: colors.card,
    borderColor: colors.accent,
  },
  choiceChipText: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  choiceChipTextOn: {
    color: colors.accent,
    fontWeight: weight.strong,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.accent,
    borderRadius: radius.control,
    paddingVertical: 11,
    paddingHorizontal: spacing.md,
  },
  primaryBtnText: {
    color: colors.onAccent,
    fontSize: typeScale.body,
    fontWeight: weight.strong,
  },
  secondaryBtn: {
    paddingVertical: 8,
    paddingHorizontal: spacing.md,
    borderRadius: radius.control,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  secondaryBtnText: {
    fontSize: typeScale.small,
    color: colors.textSecondary,
    fontWeight: weight.medium,
  },
  smallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.control,
    backgroundColor: colors.subtleFill,
  },
  smallPrimaryBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.control,
    backgroundColor: colors.accent,
  },
  smallPrimaryBtnText: {
    fontSize: 12,
    color: colors.onAccent,
    fontWeight: weight.strong,
  },
  smallDangerBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.control,
    backgroundColor: `${colors.failed}1a`,
  },
  linkText: {
    fontSize: 12,
    color: colors.accent,
    fontWeight: weight.medium,
  },
  dangerText: {
    fontSize: 12,
    color: colors.failed,
    fontWeight: weight.medium,
  },
  mutedText: {
    fontSize: typeScale.small,
    color: colors.textSecondary,
    lineHeight: 19,
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: weight.strong,
    color: colors.text,
  },
  centerBox: {
    paddingVertical: spacing.xl,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  noticeCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.card,
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.md,
  },
  emptyCard: {
    backgroundColor: colors.card,
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  inlineLink: {
    alignSelf: 'flex-start',
    paddingVertical: 2,
  },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  inlineBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  errorBanner: {
    fontSize: 12.5,
    color: colors.failed,
    lineHeight: 18,
  },
  noticeBanner: {
    fontSize: 12.5,
    color: colors.running,
    lineHeight: 18,
  },
  authBox: {
    backgroundColor: colors.subtleFill,
    borderRadius: radius.control,
    padding: spacing.sm + 2,
    gap: 6,
  },
  monoText: {
    fontSize: 12,
    color: colors.text,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  deviceCode: {
    fontSize: 20,
    fontWeight: weight.strong,
    color: colors.text,
    letterSpacing: 2,
    fontVariant: ['tabular-nums'],
  },
  countdownBadge: {
    fontSize: 12,
    fontWeight: weight.strong,
    color: colors.accent,
    fontVariant: ['tabular-nums'],
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.subtleFill,
  },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
