import { useEffect, useRef, useState, useMemo } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { Text, TextInput } from './ui-text';
import { fetchHostSupervisors, fetchHubNodes, fetchNodeStatus, type HubConfig, type HubNode, type HostSupervisorDaemon } from './api';
import {
  readHubProviderCatalogInfo,
  saveHubProviderConfig,
  bindHubProviderConfig,
  testHubProviderConfig,
  readHubProviderBindings,
  syncHubProviderBindings,
  type HubProviderTestOutcome,
  type HubProviderBindingsOutcome,
} from './hub-provider-management-api';
import {
  bindingRuntimeLabel,
  formatProbeDiagnostic,
  outdatedBindingTargetIds,
  verificationBadgeInfo,
  type HubProviderSyncItemResult,
} from './hub-provider-diagnostics';
import { applyHubProviderToOpenCodeV2 } from './opencode-v2-provider-api';
import {
  filterOpenCodeV2Nodes,
  formatApplyHintMessage,
  formatOpenCodeV2ProviderError,
  isHubProviderApplicableToOpenCodeV2,
} from './opencode-v2-provider-model';
import { checkOpenCodeV2NodeVersion, enrichNodesWithStatusVersions } from './opencode-v2-version-gate';
import {
  evaluateVersionRecheckResult,
  type ScopedStatusSessionRow,
  type VersionRecheckFeedbackKind,
} from './opencode-v2-version-recheck';
import { OpenCodeV2UpgradeCompactSummary } from './OpenCodeV2UpgradePrompt';
import {
  HUB_PROVIDER_PRESETS,
  applyHubProviderPreset,
  detectHubProviderPresetId,
  type HubProviderPresetId,
} from './hub-provider-presets';
import { confusableSecretGroups, isInConfusableGroup } from './secret-name-hints';
import { readHubTokenNames } from './hub-token-management-api';
import {
  EMPTY_HUB_PROVIDER,
  hubProviderInput,
  parseHubProviderModelsInput,
  sanitizeHubProviderKey,
  toggleHubProviderModel,
  type HubProvider,
  type HubProviderForm,
} from './hub-provider-management';
import { providerWriteTransportAllowed, providerHttpWarning } from './daemon-provider-management-api';
import { buttonStyle, buttonTextStyle } from './elevation';
import { useTranslation } from './i18n-react';
import './i18n-hub-provider-management';
import './i18n-provider-management';
import { colors, onThemeChange, spacing, radius, type } from './theme';

export default function HubProviderManagementScreen({ cfg, onBack }: { cfg: HubConfig; onBack?: () => void }) {
  // Remount on identity changes: no frame of another network's catalog or key.
  return <HubProviderPage key={JSON.stringify([cfg.serverUrl, cfg.networkId, cfg.token])} cfg={cfg} onBack={onBack} />;
}

function HubProviderPage({ cfg, onBack }: { cfg: HubConfig; onBack?: () => void }) {
  const { t } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);
  const wide = useWindowDimensions().width >= 1000;
  const [rows, setRows] = useState<HubProvider[] | null>(null);
  const [daemons, setDaemons] = useState<HostSupervisorDaemon[] | null>(null);
  const [v2Nodes, setV2Nodes] = useState<HubNode[] | null>(null);
  const [v2ApplyingId, setV2ApplyingId] = useState<string | null>(null);
  const [v2Receipts, setV2Receipts] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [v2RecheckingIds, setV2RecheckingIds] = useState<Record<string, boolean>>({});
  const [v2RecheckFeedback, setV2RecheckFeedback] = useState<Record<string, VersionRecheckFeedbackKind>>({});
  const [v2RecheckCompletedIds, setV2RecheckCompletedIds] = useState<Record<string, boolean>>({});
  const [form, setForm] = useState<HubProviderForm>({ ...EMPTY_HUB_PROVIDER });
  const [selectedPreset, setSelectedPreset] = useState<HubProviderPresetId | null>(null);
  const [credentialMode, setCredentialMode] = useState<'key' | 'reference'>('key');
  const [secretReferences, setSecretReferences] = useState(false);
  const [secretNames, setSecretNames] = useState<string[] | null>(null);
  const [chosen, choose] = useState<string | null>(null);
  const [targets, setTargets] = useState<string[]>([]);
  const [confirm, setConfirm] = useState(false);
  const [receipts, setReceipts] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testOutcomes, setTestOutcomes] = useState<Record<string, HubProviderTestOutcome>>({});
  const [discoveredModelsById, setDiscoveredModelsById] = useState<Record<string, string[]>>({});
  const [bindingsLoading, setBindingsLoading] = useState(false);
  const [bindingsOutcome, setBindingsOutcome] = useState<HubProviderBindingsOutcome | null>(null);
  const [syncSelection, setSyncSelection] = useState<string[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [syncSummaryNote, setSyncSummaryNote] = useState<{ tone: 'ok' | 'warn' | 'failed'; text: string } | null>(null);
  const [syncReceipts, setSyncReceipts] = useState<Record<string, HubProviderSyncItemResult>>({});
  const controller = useRef<AbortController | null>(null);
  const reading = useRef<AbortController | null>(null);
  const bindingsReading = useRef<AbortController | null>(null);
  const testingCtrl = useRef<AbortController | null>(null);
  const syncingCtrl = useRef<AbortController | null>(null);
  const v2RecheckLocks = useRef<Set<string>>(new Set());
  const v2RecheckEpoch = useRef(0);
  const locked = useRef(false);
  const live = useRef(true);
  const secure = providerWriteTransportAllowed(cfg.serverUrl);
  const provider = rows?.find(p => p.id === chosen);
  const selectedDaemons = daemons?.filter(d => targets.includes(d.daemon_node_id)) ?? [];
  const canBind = !!provider?.enabled && provider.credential_present && provider.protocol === 'openai-responses' && secure;
  const canApplyV2 = !!provider && isHubProviderApplicableToOpenCodeV2(provider) && secure;
  const load = async () => {
    if (locked.current) return;
    reading.current?.abort();
    const ctrl = new AbortController(); reading.current = ctrl;
    setLoading(true); setRows(null); setDaemons(null); setV2Nodes(null); choose(null); setTargets([]); setConfirm(false); setReceipts({}); setV2Receipts({});
    v2RecheckEpoch.current += 1;
    v2RecheckLocks.current.clear();
    setV2RecheckingIds({});
    setV2RecheckFeedback({});
    setV2RecheckCompletedIds({});
    setTestOutcomes({}); setDiscoveredModelsById({}); setBindingsOutcome(null); setSyncSelection([]); setSyncSummaryNote(null); setSyncReceipts({});
    const [catalog, hosts, names, nodeList, statusRes] = await Promise.all([
      readHubProviderCatalogInfo(cfg, ctrl.signal),
      fetchHostSupervisors(cfg),
      readHubTokenNames(cfg, ctrl.signal),
      fetchHubNodes(cfg, { light: true }).catch(() => null),
      Promise.resolve().then(() => fetchNodeStatus(cfg)).catch(() => null),
    ]);
    if (ctrl.signal.aborted || !live.current) return;
    setRows(catalog?.providers ?? null);
    setSecretReferences(catalog?.secretReferences === true); setSecretNames(names);
    setDaemons(hosts.ok ? hosts.daemons.filter(d => d.online === true && typeof d.daemon_node_id === 'string') : null);
    setV2Nodes(nodeList ? enrichNodesWithStatusVersions(filterOpenCodeV2Nodes(nodeList.nodes), statusRes?.sessions) : []);
    setLoading(false); setNote(catalog === null ? 'hubProvider.unconfirmed' : '');
  };
  useEffect(() => {
    live.current = true; void load();
    return () => {
      live.current = false;
      reading.current?.abort();
      controller.current?.abort();
      bindingsReading.current?.abort();
      testingCtrl.current?.abort();
      syncingCtrl.current?.abort();
      v2RecheckEpoch.current += 1;
      v2RecheckLocks.current.clear();
    };
  }, []);
  const refreshBindings = async (providerId: string) => {
    bindingsReading.current?.abort();
    const ctrl = new AbortController();
    bindingsReading.current = ctrl;
    setBindingsLoading(true);
    const outcome = await readHubProviderBindings(cfg, providerId, ctrl.signal);
    if (ctrl.signal.aborted || !live.current) return;
    setBindingsOutcome(outcome);
    setBindingsLoading(false);
  };
  useEffect(() => {
    bindingsReading.current?.abort();
    setBindingsOutcome(null);
    setBindingsLoading(false);
    setSyncSelection([]);
    setSyncSummaryNote(null);
    setSyncReceipts({});
    if (!chosen) return;
    void refreshBindings(chosen);
  }, [chosen]);
  // 只差大小写/下划线的密钥名（TM_PAT 与 TMPAT）在这里是「选错就换了一把钥匙」：标出来。
  const confusableGroups = useMemo(() => confusableSecretGroups(secretNames ?? []), [secretNames]);
  const activePreset = selectedPreset ?? detectHubProviderPresetId(form);
  const formModelsList = useMemo(() => parseHubProviderModelsInput(form.models), [form.models]);
  const formDiscoveredModels = form.id ? (discoveredModelsById[form.id] ?? []) : [];
  const field = (name: keyof HubProviderForm, value: string) => {
    setSelectedPreset(null);
    const nextValue = name === 'key' ? sanitizeHubProviderKey(value) : value;
    setForm(f => ({ ...f, [name]: nextValue }));
  };
  const toggleFormDiscoveredModel = (modelId: string) => {
    setSelectedPreset(null);
    setForm(f => ({ ...f, models: toggleHubProviderModel(f.models, modelId) }));
  };
  const toggleCardDiscoveredModel = (targetProvider: HubProvider, modelId: string) => {
    setSelectedPreset(null);
    if (form.id === targetProvider.id && form.revision === targetProvider.revision) {
      setForm(f => ({ ...f, models: toggleHubProviderModel(f.models, modelId) }));
      return;
    }
    setCredentialMode(targetProvider.secret_key_ref ? 'reference' : 'key');
    setForm({
      ...targetProvider,
      models: toggleHubProviderModel(targetProvider.models.join(', '), modelId),
      key: '',
      ...(targetProvider.secret_key_ref ? { secretKeyRef: targetProvider.secret_key_ref } : {}),
    });
  };
  const choosePreset = (presetId: HubProviderPresetId, localizedLabel?: string) => {
    setSelectedPreset(presetId);
    setForm(prev => applyHubProviderPreset(prev, presetId, presetId === 'custom' ? undefined : { label: localizedLabel }));
  };
  const runConnectivityTest = async (targetProvider: HubProvider) => {
    if (testingId || busy || !secure) return;
    testingCtrl.current?.abort();
    const ctrl = new AbortController();
    testingCtrl.current = ctrl;
    setTestingId(targetProvider.id);
    try {
      const outcome = await testHubProviderConfig(cfg, targetProvider.id, ctrl.signal);
      if (!live.current || ctrl.signal.aborted) return;
      setTestOutcomes(old => ({ ...old, [targetProvider.id]: outcome }));
      if (outcome.kind === 'ok') {
        if (outcome.result.discovered_models && outcome.result.discovered_models.length > 0) {
          setDiscoveredModelsById(old => ({ ...old, [targetProvider.id]: outcome.result.discovered_models! }));
        }
        setRows(old => (old ?? []).map(item => {
          if (item.id !== targetProvider.id) return item;
          if (outcome.result.provider) return outcome.result.provider;
          return {
            ...item,
            verification: outcome.result.verification,
            verified_at: outcome.result.verified_at,
            verification_message: outcome.result.verification_message,
            verification_latency_ms: outcome.result.verification_latency_ms,
          };
        }));
      }
    } finally {
      if (live.current) setTestingId(null);
    }
  };
  const runBatchSync = async (targetIds?: string[]) => {
    if (syncing || busy || !provider || !provider.enabled || !secure) return;
    syncingCtrl.current?.abort();
    const ctrl = new AbortController();
    syncingCtrl.current = ctrl;
    setSyncing(true);
    setSyncSummaryNote(null);
    try {
      const outcome = await syncHubProviderBindings(cfg, provider.id, targetIds && targetIds.length > 0 ? { targetIds } : {}, ctrl.signal);
      if (!live.current || ctrl.signal.aborted) return;
      if (outcome.kind === 'ok') {
        const nextReceipts: Record<string, HubProviderSyncItemResult> = {};
        for (const item of outcome.data.results) nextReceipts[item.targetId] = item;
        setSyncReceipts(nextReceipts);
        setSyncSelection([]);
        const s = outcome.data.summary;
        setSyncSummaryNote({
          tone: s.failed > 0 ? 'warn' : 'ok',
          text: t('hubProvider.syncSummary', { succeeded: s.succeeded, queued: s.queued, failed: s.failed }),
        });
        await refreshBindings(provider.id);
      } else if (outcome.kind === 'disabled') {
        setSyncSummaryNote({ tone: 'failed', text: t('hubProvider.syncDisabledHint') });
      } else if (outcome.kind === 'forbidden') {
        setSyncSummaryNote({ tone: 'failed', text: t('hubProvider.syncForbidden') });
      } else if (outcome.kind === 'unsupported') {
        setBindingsOutcome({ kind: 'unsupported' });
      } else {
        setSyncSummaryNote({ tone: 'failed', text: t('hubProvider.syncError') });
      }
    } finally {
      if (live.current) setSyncing(false);
    }
  };
  const save = async () => {
    if (locked.current || !secure || rows === null || !hubProviderInput(form)
      || (credentialMode === 'reference' && (!secretReferences || !form.secretKeyRef || !secretNames?.includes(form.secretKeyRef)))) return;
    locked.current = true; setBusy(true); setNote('hubProvider.saving');
    const ctrl = new AbortController(); controller.current = ctrl;
    const captured = { ...form }; setForm(f => ({ ...f, key: '' }));
    try {
      const saved = await saveHubProviderConfig(cfg, captured, ctrl.signal);
      if (!live.current || ctrl.signal.aborted) return;
      setNote(saved ? 'hubProvider.saved' : 'hubProvider.unconfirmed');
      if (saved) {
        setRows(old => [...(old ?? []).filter(p => p.id !== saved.id), saved]);
        setTestOutcomes(old => { const next = { ...old }; delete next[saved.id]; return next; });
        setForm({ ...saved, models: saved.models.join(', '), key: '', ...(saved.secret_key_ref ? { secretKeyRef: saved.secret_key_ref } : {}) });
        choose(null); setTargets([]); setConfirm(false); setReceipts({});
      }
    } finally { captured.key = ''; locked.current = false; if (live.current) setBusy(false); }
  };
  const distribute = async () => {
    if (locked.current || !provider || !canBind || !confirm || !targets.length) return;
    const selected = targets.filter(id => daemons?.some(d => d.daemon_node_id === id));
    if (!selected.length) return;
    locked.current = true; setBusy(true); setNote('hubProvider.syncing'); setConfirm(false); setReceipts({});
    const ctrl = new AbortController(); controller.current = ctrl;
    try {
      for (let i = 0; i < selected.length && !ctrl.signal.aborted; i += 4) {
        await Promise.all(selected.slice(i, i + 4).map(async id => {
          const ok = await bindHubProviderConfig(cfg, provider, id, ctrl.signal).catch(() => false);
          if (live.current && !ctrl.signal.aborted) setReceipts(old => ({ ...old, [id]: ok }));
        }));
      }
      if (live.current && !ctrl.signal.aborted) {
        setNote('hubProvider.distributionFinished');
        if (bindingsOutcome?.kind === 'ok') void refreshBindings(provider.id);
      }
    } finally { locked.current = false; if (live.current) setBusy(false); }
  };
  const applyToOpenCodeV2 = async (targetNode: HubNode) => {
    if (locked.current || v2ApplyingId || !provider || !canApplyV2) return;
    if (checkOpenCodeV2NodeVersion(targetNode.version).blocked) return;
    setV2ApplyingId(targetNode.node_id);
    try {
      const res = await applyHubProviderToOpenCodeV2(cfg, targetNode.node_id, { hubProviderId: provider.id });
      if (!live.current) return;
      if (res.ok) {
        setV2Receipts(old => ({ ...old, [targetNode.node_id]: { ok: true, text: formatApplyHintMessage(res.result.apply) } }));
        if (bindingsOutcome?.kind === 'ok') void refreshBindings(provider.id);
      } else {
        setV2Receipts(old => ({ ...old, [targetNode.node_id]: { ok: false, text: formatOpenCodeV2ProviderError(res.error, res.message) } }));
      }
    } finally {
      if (live.current) setV2ApplyingId(null);
    }
  };
  const recheckOpenCodeV2NodeVersion = async (targetNode: HubNode) => {
    const nodeId = targetNode.node_id;
    if (!nodeId || v2RecheckLocks.current.has(nodeId)) return;
    v2RecheckLocks.current.add(nodeId);
    const epoch = v2RecheckEpoch.current;
    setV2RecheckingIds(old => ({ ...old, [nodeId]: true }));
    setV2RecheckFeedback(old => {
      if (!(nodeId in old)) return old;
      const next = { ...old };
      delete next[nodeId];
      return next;
    });
    try {
      const statusRes = await Promise.resolve()
        .then(() => fetchNodeStatus(cfg, targetNode.alias?.trim() || undefined))
        .catch(() => null);
      if (!live.current || v2RecheckEpoch.current !== epoch) return;
      const sessions = (statusRes?.sessions ?? null) as readonly ScopedStatusSessionRow[] | null;
      const outcome = evaluateVersionRecheckResult(sessions, nodeId, cfg.networkId);
      if (outcome.kind === 'failed') {
        setV2RecheckCompletedIds(old => ({ ...old, [nodeId]: true }));
        setV2RecheckFeedback(old => ({ ...old, [nodeId]: 'failed' }));
        return;
      }
      setV2Nodes(old => (old ?? []).map(item => (item.node_id === nodeId ? { ...item, version: outcome.version } : item)));
      if (outcome.kind === 'still_outdated') {
        setV2RecheckCompletedIds(old => ({ ...old, [nodeId]: true }));
        setV2RecheckFeedback(old => ({ ...old, [nodeId]: 'still_outdated' }));
      } else {
        setV2RecheckCompletedIds(old => {
          if (!(nodeId in old)) return old;
          const next = { ...old };
          delete next[nodeId];
          return next;
        });
        setV2RecheckFeedback(old => {
          if (!(nodeId in old)) return old;
          const next = { ...old };
          delete next[nodeId];
          return next;
        });
      }
    } finally {
      if (v2RecheckEpoch.current === epoch) {
        v2RecheckLocks.current.delete(nodeId);
        if (live.current) {
          setV2RecheckingIds(old => {
            if (!(nodeId in old)) return old;
            const next = { ...old };
            delete next[nodeId];
            return next;
          });
        }
      }
    }
  };
  const button = (label: string, onPress: () => void, disabled = false, primary = false, testID?: string) =>
    <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={[buttonStyle(primary ? 'primary' : 'secondary'), disabled && { opacity: 0.45 }]}>
      <Text style={buttonTextStyle(primary ? 'primary' : 'secondary')}>{t(label)}</Text>
    </Pressable>;
  const heading = (label: string) => <Text style={{ color: colors.text, fontSize: type.title, fontWeight: '600' }}>{t(label)}</Text>;
  const card = { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.md };
  return <ScrollView testID="hub-providers-real" style={{ flex: 1, backgroundColor: colors.bg }} keyboardShouldPersistTaps="handled"
    contentContainerStyle={{ padding: spacing.xl, gap: spacing.lg }}>
    <View style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md }}>
        {onBack && button('hubProvider.back', onBack)}
        <Text style={{ color: colors.text, fontSize: type.title, fontWeight: '600' }}>{t('hubProvider.title')}</Text>
        {button('providerManagement.refresh', () => void load(), busy, false, 'hub-provider-refresh')}
      </View>
      <Text style={{ color: colors.textSecondary }}>{t('hubProvider.boundary')}</Text>
      {!secure && <Text style={{ color: colors.failed }}>{t('providerManagement.insecure')}</Text>}
      {providerHttpWarning(cfg.serverUrl) && <Text testID="hub-provider-http-advisory" style={{ color: colors.textSecondary }}>{t('providerManagement.httpWarning')}</Text>}
      {!!note && <Text testID="hub-provider-status" accessibilityLiveRegion="polite" style={{ color: colors.textSecondary }}>{t(note)}</Text>}
    </View>
    <View style={{ flexDirection: wide ? 'row' : 'column', alignItems: 'stretch', gap: spacing.lg }}>
      <View style={{ flex: 1, gap: spacing.lg }}>
        <View style={card}>
          {heading('hubProvider.catalog')}
          {loading ? <ActivityIndicator color={colors.accent} /> : rows?.length === 0 ? <Text style={{ color: colors.textSecondary }}>{t('hubProvider.empty')}</Text> : null}
          {rows?.map(p => {
            const badge = verificationBadgeInfo(p);
            const badgeColor = badge.status === 'verified' ? colors.running : badge.status === 'failed' ? colors.failed : colors.textMuted;
            const badgeText = badge.status === 'verified'
              ? (badge.latencyMs !== null
                ? t('hubProvider.verification.verifiedWithLatency', { ms: badge.latencyMs })
                : t('hubProvider.verification.verified'))
              : badge.status === 'failed'
                ? t('hubProvider.verification.failed')
                : t('hubProvider.verification.not_checked');
            const liveTest = testOutcomes[p.id];
            const isTesting = testingId === p.id;
            const liveDiag = liveTest?.kind === 'ok'
              ? formatProbeDiagnostic(liveTest.result.probe, t, liveTest.result.verification_message, liveTest.result.verification_latency_ms)
              : null;
            return (
              <View key={p.id} testID={`hub-provider-row-${p.id}`} style={{ gap: spacing.sm, padding: spacing.md, borderRadius: radius.md,
                backgroundColor: chosen === p.id ? colors.tonalBg : colors.inputBg }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.xs }}>
                  <Text style={{ color: colors.text, fontWeight: '600', flexShrink: 1 }}>{p.label}</Text>
                  <View
                    testID={`hub-provider-verification-${p.id}`}
                    style={{
                      paddingHorizontal: spacing.sm,
                      paddingVertical: 3,
                      borderRadius: radius.pill,
                      borderWidth: 1,
                      borderColor: badgeColor,
                      backgroundColor: colors.card,
                    }}
                  >
                    <Text style={{ color: badgeColor, fontSize: 11, fontWeight: '600' }}>
                      {badge.status === 'verified' ? '✓ ' : badge.status === 'failed' ? '✕ ' : ''}{badgeText}
                    </Text>
                  </View>
                </View>
                <Text style={{ color: colors.textSecondary }}>{p.protocol} · {p.models.length} {t('hubProvider.models')}</Text>
                <Text style={{ color: colors.textMuted }}>
                  {badge.status === 'not_checked'
                    ? t('hubProvider.source', { revision: p.revision })
                    : t('hubProvider.sourceRevision', { revision: p.revision })}
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                  {button('hubProvider.edit', () => { setSelectedPreset(null); setCredentialMode(p.secret_key_ref ? 'reference' : 'key'); setForm({ ...p, models: p.models.join(', '), key: '', ...(p.secret_key_ref ? { secretKeyRef: p.secret_key_ref } : {}) }); }, busy)}
                  {button('hubProvider.choose', () => { choose(p.id); setTargets([]); setConfirm(false); setReceipts({}); setV2Receipts({}); }, busy, false, `hub-provider-choose-${p.id}`)}
                  {button(
                    isTesting ? 'hubProvider.testing' : 'hubProvider.test',
                    () => void runConnectivityTest(p),
                    busy || Boolean(testingId) || !secure,
                    false,
                    `hub-provider-test-${p.id}`,
                  )}
                </View>
                {liveDiag ? (
                  <View
                    testID={`hub-provider-test-result-${p.id}`}
                    style={{
                      gap: 4,
                      padding: spacing.sm + 2,
                      borderRadius: radius.sm,
                      backgroundColor: colors.card,
                      borderWidth: 1,
                      borderColor: liveDiag.tone === 'ok' ? colors.running : liveDiag.tone === 'warn' ? colors.blocked : colors.failed,
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.xs }}>
                      <Text style={{ color: liveDiag.tone === 'ok' ? colors.running : liveDiag.tone === 'warn' ? colors.blocked : colors.failed, fontSize: 12, fontWeight: '600' }}>
                        {liveDiag.title}
                      </Text>
                      {liveDiag.meta ? <Text style={{ color: colors.textMuted, fontSize: 11 }}>{liveDiag.meta}</Text> : null}
                    </View>
                    <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>{liveDiag.advice}</Text>
                    {liveTest?.kind === 'ok' && liveTest.result.discovered_models && liveTest.result.discovered_models.length > 0 ? (
                      <View testID={`hub-provider-card-discovered-${p.id}`} style={{ gap: spacing.xs, marginTop: 4 }}>
                        <Text style={{ color: colors.textMuted, fontSize: 11 }}>
                          {t('hubProvider.discoveredModelsCardHint', { count: liveTest.result.discovered_models.length })}
                        </Text>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
                          {liveTest.result.discovered_models.slice(0, 24).map(modelId => {
                            const activeModels = form.id === p.id ? formModelsList : p.models;
                            const included = activeModels.includes(modelId);
                            return (
                              <Pressable
                                key={modelId}
                                testID={`hub-provider-card-discovered-model-${p.id}-${modelId}`}
                                accessibilityRole="checkbox"
                                accessibilityState={{ checked: included, disabled: busy }}
                                disabled={busy}
                                onPress={() => toggleCardDiscoveredModel(p, modelId)}
                                style={({ pressed }) => ({
                                  paddingHorizontal: spacing.sm,
                                  paddingVertical: 4,
                                  borderRadius: radius.pill,
                                  backgroundColor: included ? colors.tonalBg : colors.inputBg,
                                  borderWidth: 1,
                                  borderColor: included ? colors.accent : colors.border,
                                  opacity: busy ? 0.5 : pressed ? 0.78 : 1,
                                })}
                              >
                                <Text style={{ color: included ? colors.accent : colors.textSecondary, fontSize: 11, fontWeight: included ? '600' : '500' }}>
                                  {included ? '✓ ' : '+ '}{modelId}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      </View>
                    ) : null}
                  </View>
                ) : liveTest ? (
                  <Text
                    testID={`hub-provider-test-result-${p.id}`}
                    style={{
                      color: liveTest.kind === 'unsupported' ? colors.textSecondary : colors.failed,
                      fontSize: 12,
                      lineHeight: 17,
                    }}
                  >
                    {t(
                      liveTest.kind === 'unsupported'
                        ? 'hubProvider.testUnsupported'
                        : liveTest.kind === 'forbidden'
                          ? 'hubProvider.testForbidden'
                          : liveTest.kind === 'not_found'
                            ? 'hubProvider.testNotFound'
                            : 'hubProvider.testError',
                    )}
                  </Text>
                ) : badge.status === 'failed' && badge.message ? (
                  <Text style={{ color: colors.failed, fontSize: 12, lineHeight: 17 }}>{badge.message}</Text>
                ) : badge.status === 'not_checked' && badge.message ? (
                  <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>{badge.message}</Text>
                ) : null}
              </View>
            );
          })}
        </View>
        {provider && bindingsOutcome?.kind === 'ok' ? (() => {
          const bData = bindingsOutcome.data;
          const outdatedIds = outdatedBindingTargetIds(bData.bindings);
          const effectiveSyncIds = syncSelection.length > 0 ? syncSelection : outdatedIds;
          const canSync = provider.enabled && secure && !syncing && !busy && effectiveSyncIds.length > 0;
          const summaryText = bData.summary.disabled_upstream > 0
            ? t('hubProvider.bindingsSummaryDisabled', {
                total: bData.summary.total,
                inSync: bData.summary.in_sync,
                outdated: bData.summary.outdated,
                disabled: bData.summary.disabled_upstream,
              })
            : t('hubProvider.bindingsSummary', {
                total: bData.summary.total,
                inSync: bData.summary.in_sync,
                outdated: bData.summary.outdated,
              });
          return (
            <View style={card} testID="hub-provider-bindings-card">
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.xs }}>
                {heading('hubProvider.bindingsTitle')}
                <Text testID="hub-provider-bindings-summary" style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '600' }}>
                  {summaryText}
                </Text>
              </View>
              {bindingsLoading ? <ActivityIndicator color={colors.accent} /> : null}
              {!provider.enabled ? (
                <Text testID="hub-provider-sync-disabled" style={{ color: colors.failed, fontSize: 12, lineHeight: 17 }}>
                  {t('hubProvider.syncDisabledHint')}
                </Text>
              ) : null}
              {bData.bindings.length === 0 ? (
                <Text style={{ color: colors.textSecondary }}>{t('hubProvider.bindingsEmpty')}</Text>
              ) : (
                <>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                    <Pressable
                      testID="hub-provider-sync-outdated"
                      accessibilityRole="button"
                      accessibilityState={{ disabled: !canSync }}
                      disabled={!canSync}
                      onPress={() => void runBatchSync(effectiveSyncIds)}
                      style={[buttonStyle('primary'), !canSync && { opacity: 0.45 }]}
                    >
                      <Text style={buttonTextStyle('primary')}>
                        {syncing
                          ? t('hubProvider.batchSyncing')
                          : syncSelection.length > 0
                            ? t('hubProvider.syncSelected', { count: syncSelection.length })
                            : outdatedIds.length > 0
                              ? t('hubProvider.syncOutdated', { count: outdatedIds.length })
                              : t('hubProvider.syncAllUpToDate')}
                      </Text>
                    </Pressable>
                    {outdatedIds.length > 0 && syncSelection.length === 0 ? (
                      <Pressable
                        testID="hub-provider-select-outdated"
                        accessibilityRole="button"
                        disabled={syncing || !provider.enabled}
                        onPress={() => setSyncSelection(outdatedIds)}
                        style={[buttonStyle('secondary'), (syncing || !provider.enabled) && { opacity: 0.45 }]}
                      >
                        <Text style={buttonTextStyle('secondary')}>{t('hubProvider.selectOutdated')}</Text>
                      </Pressable>
                    ) : syncSelection.length > 0 ? (
                      <Pressable
                        testID="hub-provider-clear-sync-selection"
                        accessibilityRole="button"
                        disabled={syncing}
                        onPress={() => setSyncSelection([])}
                        style={[buttonStyle('secondary'), syncing && { opacity: 0.45 }]}
                      >
                        <Text style={buttonTextStyle('secondary')}>{t('hubProvider.clearSelection')}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                  {syncSummaryNote ? (
                    <Text
                      testID="hub-provider-sync-summary"
                      style={{
                        color: syncSummaryNote.tone === 'ok' ? colors.running : syncSummaryNote.tone === 'warn' ? colors.blocked : colors.failed,
                        fontSize: 12,
                        fontWeight: '600',
                      }}
                    >
                      {syncSummaryNote.text}
                    </Text>
                  ) : null}
                  {bData.bindings.map(b => {
                    const checked = syncSelection.includes(b.target_id);
                    const driftColor = b.drift === 'in_sync' ? colors.running : b.drift === 'outdated' ? colors.blocked : colors.failed;
                    const runtimeLabel = bindingRuntimeLabel(b.runtime, b.target_kind, t);
                    const receipt = syncReceipts[b.target_id];
                    return (
                      <View
                        key={`${b.target_kind}:${b.target_id}:${b.runtime}`}
                        testID={`hub-provider-binding-${b.target_id}`}
                        style={{
                          gap: spacing.xs,
                          padding: spacing.md,
                          borderRadius: radius.md,
                          backgroundColor: checked ? colors.tonalBg : colors.inputBg,
                        }}
                      >
                        <Pressable
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked, disabled: syncing || !provider.enabled }}
                          disabled={syncing || !provider.enabled}
                          onPress={() => setSyncSelection(old => old.includes(b.target_id) ? old.filter(id => id !== b.target_id) : [...old, b.target_id])}
                          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}
                        >
                          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs }}>
                              <Text style={{ color: colors.text, fontWeight: '600', flexShrink: 1 }} numberOfLines={1}>
                                {checked ? '✓ ' : '○ '}{b.alias}
                              </Text>
                              <View
                                testID={`hub-provider-binding-runtime-${b.target_id}`}
                                style={{
                                  paddingHorizontal: spacing.sm,
                                  paddingVertical: 2,
                                  borderRadius: radius.pill,
                                  backgroundColor: colors.card,
                                  borderWidth: 1,
                                  borderColor: colors.border,
                                }}
                              >
                                <Text style={{ color: colors.textSecondary, fontSize: 11, fontWeight: '500' }}>{runtimeLabel}</Text>
                              </View>
                            </View>
                            <Text style={{ color: colors.textMuted, fontSize: 12 }} numberOfLines={1}>
                              {t(b.online ? 'hubProvider.targetOnline' : 'hubProvider.targetOffline')}
                              {' · '}
                              {b.applied_revision !== null
                                ? t('hubProvider.revisionProgress', { applied: b.applied_revision, current: b.provider_revision })
                                : t('hubProvider.revisionUnapplied', { current: b.provider_revision })}
                            </Text>
                          </View>
                          <View
                            testID={`hub-provider-drift-${b.target_id}`}
                            style={{
                              paddingHorizontal: spacing.sm,
                              paddingVertical: 3,
                              borderRadius: radius.pill,
                              borderWidth: 1,
                              borderColor: driftColor,
                              backgroundColor: colors.card,
                            }}
                          >
                            <Text style={{ color: driftColor, fontSize: 11, fontWeight: '600' }}>
                              {t(`hubProvider.drift.${b.drift}`)}
                            </Text>
                          </View>
                        </Pressable>
                        {b.last_error ? (
                          <Text style={{ color: colors.failed, fontSize: 12 }}>{b.last_error}</Text>
                        ) : null}
                        {receipt ? (
                          <Text
                            testID={`hub-provider-sync-receipt-${b.target_id}`}
                            style={{
                              color: !receipt.ok ? colors.failed : receipt.status === 'queued' || receipt.status === 'pending' ? colors.blocked : colors.running,
                              fontSize: 12,
                            }}
                          >
                            {!receipt.ok
                              ? t('hubProvider.syncReceipt.failed', { error: receipt.error || 'unknown' })
                              : receipt.status === 'queued' || receipt.status === 'pending'
                                ? t('hubProvider.syncReceipt.queued')
                                : t('hubProvider.syncReceipt.succeeded', { revision: receipt.appliedRevision ?? b.provider_revision })}
                          </Text>
                        ) : null}
                      </View>
                    );
                  })}
                </>
              )}
            </View>
          );
        })() : null}
        <View style={card}>
          {heading('hubProvider.distribute')}
          <Text style={{ color: colors.textSecondary }}>{provider?.label ?? t('hubProvider.choose')}</Text>
          <Text style={{ color: colors.textMuted }}>{t('hubProvider.compatibility')}</Text>
          {daemons === null && !loading ? <Text style={{ color: colors.failed }}>{t('hubProvider.unconfirmed')}</Text> : daemons?.length === 0 ? <Text style={{ color: colors.textSecondary }}>{t('hubProvider.noDaemons')}</Text> : null}
          {!!daemons?.length && button('hubProvider.selectAll', () => { setTargets(daemons.map(d => d.daemon_node_id)); setConfirm(false); }, busy || !canBind)}
          {daemons?.map(d => <View key={d.daemon_node_id} style={{ gap: spacing.xs }}>
            <Pressable testID={`hub-provider-target-${d.daemon_node_id}`} accessibilityRole="checkbox" accessibilityState={{ checked: targets.includes(d.daemon_node_id), disabled: busy || !canBind }} disabled={busy || !canBind}
              onPress={() => { setTargets(old => old.includes(d.daemon_node_id) ? old.filter(id => id !== d.daemon_node_id) : [...old, d.daemon_node_id]); setConfirm(false); }}
              style={{ padding: spacing.md, backgroundColor: targets.includes(d.daemon_node_id) ? colors.tonalBg : colors.inputBg, borderRadius: radius.md }}>
              <Text style={{ color: colors.text }}>{targets.includes(d.daemon_node_id) ? '✓ ' : '○ '}{d.alias}</Text>
            </Pressable>
            {receipts[d.daemon_node_id] !== undefined && <Text testID={`hub-provider-receipt-${d.daemon_node_id}`} style={{ color: receipts[d.daemon_node_id] ? colors.textSecondary : colors.failed }}>{t(receipts[d.daemon_node_id] ? 'hubProvider.synced' : 'hubProvider.notSynced')}</Text>}
          </View>)}
          <Text style={{ color: colors.textSecondary }}>{t('hubProvider.confirmHint')}</Text>
          {confirm && provider && <View testID="hub-provider-distribution-review"
            style={{ padding: spacing.md, gap: spacing.sm, borderRadius: radius.md, backgroundColor: colors.inputBg }}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>{t('hubProvider.reviewTitle')}</Text>
            <Text style={{ color: colors.text }}>{provider.label} · {provider.id}</Text>
            <Text style={{ color: colors.textSecondary }}>{t('hubProvider.reviewRevision', { revision: provider.revision })} · {provider.protocol}</Text>
            <Text style={{ color: colors.textSecondary }}>{t('hubProvider.reviewModels', { models: provider.models.join(', ') })}</Text>
            <Text style={{ color: colors.textSecondary }}>{t('hubProvider.reviewTargets', { count: selectedDaemons.length })}</Text>
            {selectedDaemons.map(d => <Text key={d.daemon_node_id} style={{ color: colors.text }}>{d.alias} · {d.daemon_node_id}</Text>)}
            {button('hubProvider.cancelReview', () => setConfirm(false), busy, false, 'hub-provider-cancel-distribution')}
          </View>}
          {!confirm ? button('hubProvider.distribute', () => setConfirm(true), busy || !canBind || !targets.length, false, 'hub-provider-review-distribution')
            : button('hubProvider.confirm', () => void distribute(), busy || !canBind || !targets.length, true, 'hub-provider-confirm-distribution')}
        </View>
        <View style={card} testID="hub-provider-opencode-v2-apply">
          {heading('hubProvider.opencodeV2Title')}
          <Text style={{ color: colors.textSecondary }}>
            {provider ? `${provider.label} · ${provider.protocol}` : t('hubProvider.opencodeV2ChooseFirst')}
          </Text>
          <Text style={{ color: colors.textMuted }}>{t('hubProvider.opencodeV2Hint')}</Text>
          {provider && !canApplyV2 ? (
            <Text testID="hub-provider-opencode-v2-disabled" style={{ color: colors.failed }}>{t('hubProvider.opencodeV2Disabled')}</Text>
          ) : null}
          {!loading && (!v2Nodes || v2Nodes.length === 0) ? (
            <Text style={{ color: colors.textSecondary }}>{t('hubProvider.opencodeV2NoNodes')}</Text>
          ) : null}
          {v2Nodes?.map(n => {
            const applying = v2ApplyingId === n.node_id;
            const receipt = v2Receipts[n.node_id];
            const versionGate = checkOpenCodeV2NodeVersion(n.version);
            const versionLabel = versionGate.displayVersion;
            return (
              <View key={n.node_id} style={{ gap: spacing.xs, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.inputBg }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={{ color: colors.text, fontWeight: '600' }} numberOfLines={1}>{n.alias}</Text>
                    <Text style={{ color: colors.textMuted, fontSize: 12 }} numberOfLines={1}>
                      {n.lifecycle_state ?? 'unknown'}{versionLabel ? ` · ${versionLabel}` : ''}{n.model ? ` · ${n.model}` : ''}
                    </Text>
                  </View>
                  {button(
                    applying
                      ? 'hubProvider.opencodeV2Applying'
                      : 'hubProvider.opencodeV2Apply',
                    () => void applyToOpenCodeV2(n),
                    busy || !canApplyV2 || Boolean(v2ApplyingId) || versionGate.blocked,
                    !versionGate.blocked,
                    `hub-provider-apply-opencode-${n.node_id}`,
                  )}
                </View>
                {versionGate.blocked && versionGate.displayVersion ? (
                  <OpenCodeV2UpgradeCompactSummary
                    displayVersion={versionGate.displayVersion}
                    requiredVersion={versionGate.requiredVersion}
                    checking={Boolean(v2RecheckingIds[n.node_id])}
                    feedback={v2RecheckFeedback[n.node_id] ?? null}
                    hasCompletedCheck={Boolean(v2RecheckCompletedIds[n.node_id])}
                    onRecheck={() => { void recheckOpenCodeV2NodeVersion(n); }}
                    testID={`hub-provider-opencode-version-gate-${n.node_id}`}
                    recheckTestID={`hub-provider-opencode-version-recheck-${n.node_id}`}
                  />
                ) : null}
                {receipt ? (
                  <Text
                    testID={`hub-provider-opencode-receipt-${n.node_id}`}
                    style={{ color: receipt.ok ? colors.running : colors.failed, fontSize: 12 }}
                  >
                    {receipt.text}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </View>
      </View>
      <View style={[card, { flex: 1 }]}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.sm }}>
          {heading('hubProvider.form')}
          {button('hubProvider.new', () => { setSelectedPreset(null); setCredentialMode('key'); setForm({ ...EMPTY_HUB_PROVIDER }); }, busy)}
        </View>
        <View style={{ gap: spacing.xs }} testID="hub-provider-presets">
          <Text style={{ color: colors.textSecondary, fontWeight: '600' }}>{t('hubProvider.presets')}</Text>
          <Text style={{ color: colors.textMuted, fontSize: 12, lineHeight: 17 }}>{t('hubProvider.presetsHint')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs + 2, marginTop: 2 }}>
            {HUB_PROVIDER_PRESETS.map(preset => {
              const selected = activePreset === preset.presetId;
              const chipLabel = t(preset.nameKey);
              return (
                <Pressable
                  key={preset.presetId}
                  testID={`hub-provider-preset-${preset.presetId}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected, disabled: busy }}
                  disabled={busy}
                  onPress={() => choosePreset(preset.presetId, chipLabel)}
                  style={({ pressed }) => ({
                    paddingHorizontal: spacing.sm + 4,
                    paddingVertical: 7,
                    borderRadius: radius.pill,
                    backgroundColor: selected ? colors.tonalBg : colors.inputBg,
                    borderWidth: 1,
                    borderColor: selected ? colors.accent : colors.border,
                    opacity: busy ? 0.5 : pressed ? 0.78 : 1,
                  })}
                >
                  <Text style={{ color: selected ? colors.accent : colors.text, fontSize: 12, fontWeight: selected ? '600' : '500' }}>
                    {chipLabel}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
        <Text style={{ color: colors.textSecondary }}>{t('hubProvider.credentialSource')}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {(['key', 'reference'] as const).map(mode => <Pressable key={mode} testID={`hub-provider-credential-${mode}`}
            accessibilityRole="radio" accessibilityState={{ selected: credentialMode === mode, disabled: busy || (mode === 'reference' && !secretReferences) }}
            disabled={busy || (mode === 'reference' && !secretReferences)}
            onPress={() => { setCredentialMode(mode); setForm(f => ({ ...f, key: '', secretKeyRef: undefined })); }}
            style={{ padding: spacing.md, borderRadius: radius.md, backgroundColor: credentialMode === mode ? colors.tonalBg : colors.inputBg }}>
            <Text style={{ color: colors.text }}>{t(mode === 'key' ? 'hubProvider.newKey' : 'hubProvider.savedKey')}</Text>
          </Pressable>)}
        </View>
        {!loading && !secretReferences && <Text style={{ color: colors.textMuted }}>{t('hubProvider.referenceUpgrade')}</Text>}
        {credentialMode === 'reference' && <View style={{ gap: spacing.sm }}>
          <Text style={{ color: colors.textMuted }}>{t('hubProvider.referenceHint')}</Text>
          {secretNames === null ? <Text style={{ color: colors.failed }}>{t('hubProvider.unconfirmed')}</Text> : secretNames.length === 0 ? <Text style={{ color: colors.textMuted }}>{t('hubProvider.noSavedKeys')}</Text> : null}
          {confusableGroups.length ? (
            <Text testID="hub-provider-secret-confusable" style={{ color: colors.blocked, fontSize: 12 }}>
              {t('hubProvider.confusableHint', { names: confusableGroups.map(g => g.join('、')).join(' / ') })}
            </Text>
          ) : null}
          {secretNames?.map(name => <Pressable key={name} testID={`hub-provider-secret-${name}`} accessibilityRole="radio"
            accessibilityState={{ selected: form.secretKeyRef === name, disabled: busy }} disabled={busy}
            onPress={() => setForm(f => ({ ...f, secretKeyRef: name, key: '' }))}
            style={{ padding: spacing.md, borderRadius: radius.md, backgroundColor: form.secretKeyRef === name ? colors.tonalBg : colors.inputBg }}>
            <Text style={{ color: colors.text }}>{form.secretKeyRef === name ? '✓ ' : '○ '}{name}</Text>
            {isInConfusableGroup(name, confusableGroups) ? (
              <Text testID={`hub-provider-secret-confusable-${name}`} style={{ color: colors.blocked, fontSize: 12 }}>{t('hubProvider.confusableRow')}</Text>
            ) : null}
          </Pressable>)}
        </View>}
        {(['id', 'label', 'baseUrl', 'models', ...(credentialMode === 'key' ? ['key'] as const : [])] as const).map(name => <View key={name} style={{ gap: spacing.xs }}>
          <Text style={{ color: colors.textSecondary }}>{t(`providerManagement.field.${name}`)}</Text>
          <TextInput testID={`hub-provider-field-${name}`} accessibilityLabel={t(`providerManagement.field.${name}`)} value={form[name]} editable={!busy && !(name === 'id' && form.revision > 0)}
            onChangeText={value => field(name, value)} autoCapitalize="none" autoCorrect={false} secureTextEntry={name === 'key'}
            style={{ color: colors.text, backgroundColor: colors.inputBg, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md }} />
          {name === 'models' && formDiscoveredModels.length > 0 ? (
            <View testID="hub-provider-discovered-models" style={{ gap: spacing.xs }}>
              <Text style={{ color: colors.textMuted, fontSize: 12 }}>{t('hubProvider.discoveredModelsTitle')}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
                {formDiscoveredModels.slice(0, 40).map(modelId => {
                  const included = formModelsList.includes(modelId);
                  return (
                    <Pressable
                      key={modelId}
                      testID={`hub-provider-discovered-model-${modelId}`}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: included, disabled: busy }}
                      disabled={busy}
                      onPress={() => toggleFormDiscoveredModel(modelId)}
                      style={({ pressed }) => ({
                        paddingHorizontal: spacing.sm + 2,
                        paddingVertical: 5,
                        borderRadius: radius.pill,
                        backgroundColor: included ? colors.tonalBg : colors.inputBg,
                        borderWidth: 1,
                        borderColor: included ? colors.accent : colors.border,
                        opacity: busy ? 0.5 : pressed ? 0.78 : 1,
                      })}
                    >
                      <Text style={{ color: included ? colors.accent : colors.text, fontSize: 12, fontWeight: included ? '600' : '500' }}>
                        {included ? '✓ ' : '+ '}{modelId}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}
          {name === 'key' ? <Text style={{ color: colors.textMuted, fontSize: 12 }}>{t('hubProvider.keyPasteHint')}</Text> : null}
        </View>)}
        {providerHttpWarning(form.baseUrl) && <Text testID="hub-provider-endpoint-advisory" style={{ color: colors.textSecondary }}>{t('providerManagement.httpEndpointWarning')}</Text>}
        <Text style={{ color: colors.textSecondary }}>{t('hubProvider.protocol')}</Text>
        <View style={{ gap: spacing.sm }}>
          {(['openai-responses', 'openai-chat-completions', 'anthropic-messages'] as const).map(protocol => <Pressable key={protocol}
            accessibilityRole="radio" accessibilityState={{ selected: form.protocol === protocol, disabled: busy }} disabled={busy} onPress={() => setForm(f => ({ ...f, protocol }))}
            style={{ padding: spacing.md, borderRadius: radius.md, backgroundColor: form.protocol === protocol ? colors.tonalBg : colors.inputBg }}>
            <Text style={{ color: form.protocol === protocol ? colors.accent : colors.text }}>{form.protocol === protocol ? '✓ ' : '○ '}{protocol}</Text>
          </Pressable>)}
        </View>
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: form.enabled, disabled: busy }} disabled={busy} onPress={() => setForm(f => ({ ...f, enabled: !f.enabled }))}>
          <Text style={{ color: colors.text }}>{form.enabled ? '✓ ' : '○ '}{t('providerManagement.enable')}</Text>
        </Pressable>
        {button('hubProvider.save', () => void save(), busy || !secure || rows === null || !hubProviderInput(form)
          || (credentialMode === 'reference' && (!secretReferences || !form.secretKeyRef || !secretNames?.includes(form.secretKeyRef))), true, 'hub-provider-save')}
      </View>
    </View>
  </ScrollView>;
}
