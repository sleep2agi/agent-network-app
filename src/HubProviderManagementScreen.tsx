import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import ProviderMark from './ProviderMark';
import { HubVoiceModels } from './HubVoiceModels';
import { DecisionPluginPanel } from './DecisionEntries';
import HubProviderRoutes, { HubProviderProtocolSummary } from './HubProviderRoutes';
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
import { applyHubProviderToOpenCodeV2, pollOpenCodeV2ProviderRequest, type ApplyHubProviderResult } from './opencode-v2-provider-api';
import { checkedDelivery, delivery, deliveryKey, openCodeDelivery, type DeliveryReceipt } from './hub-provider-receipt';
import HubProviderReceipt from './HubProviderReceipt';
import {
  filterOpenCodeV2Nodes,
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
  buildHubProviderSummary,
  detectHubProviderPresetId,
  findExactMatchingHubProviderPreset,
  getHubProviderPreset,
  isCommonHubProviderPresetId,
  sameHubProviderEndpoint,
  type HubProviderCommonPresetId,
  type HubProviderPresetId,
} from './hub-provider-presets';
import HubProviderSecretPicker from './HubProviderSecretPicker';
import HubSubscriptionAccountsSection from './HubSubscriptionAccountsSection';
import { readHubTokenNames } from './hub-token-management-api';
import { fetchAuthMe } from './user-admin-api';
import { currentNetworkRow, type AuthMe } from './user-admin';
import ProviderDaemonChecks from './ProviderDaemonChecks';
import {
  EMPTY_HUB_PROVIDER,
  HUB_PROTOCOL_LABELS,
  HUB_PROTOCOL_SHORT_LABELS,
  HUB_PROVIDER_PROTOCOLS,
  isValidHubProviderSecondaryEndpointUrl,
  switchHubProviderProtocol,
  buildHubProviderPendingSaveIntent,
  checkHubProviderTestRevisionBinding,
  classifyHubProviderSaveTestOutcome,
  deleteHubProviderVersionCacheForId,
  hasNewCrossOriginHubProviderEndpoint,
  hubProviderInput,
  hubProviderScopeIdKey,
  hubProviderVersionCacheKey,
  listHubProviderSupportedProtocols,
  parseHubProviderModelsInput,
  providerHasDualOpenAiAndAnthropic,
  providerSupportsProtocol,
  pruneHubProviderVersionCache,
  reconcileUnconfirmedHubProviderSave,
  resolveHubProviderTestAvailability,
  sanitizeHubProviderKey,
  secondaryProtocolForPrimary,
  shouldTriggerPostSaveTest,
  toggleHubProviderModel,
  validateHubProviderForm,
  type HubProvider,
  type HubProviderEndpoints,
  type HubProviderFieldKey,
  type HubProviderForm,
  type HubProviderPendingSaveIntent,
  type HubProviderProtocol,
  type HubProviderVerification,
  type HubProviderSaveTestPhase,
  type HubProviderTestCapability,
} from './hub-provider-management';
import { providerWriteTransportAllowed, providerHttpWarning } from './daemon-provider-management-api';
import { buttonStyle, buttonTextStyle, shadowOnly } from './elevation';
import { useTranslation } from './i18n-react';
import { useShowModelInfo } from './model-display-prefs';
import ModelInfoHidden from './ModelInfoHidden';
import { uiScale } from './ui-scale';
import './i18n-hub-provider-management';
import './i18n-provider-management';
import { colors, mixHex, onThemeChange, radius, spacing, themeMode, type } from './theme';

type EditBaseline = {
  id: string;
  revision: number;
  protocol: HubProviderProtocol;
  baseUrl: string;
  endpoints?: HubProviderEndpoints;
  credentialPresent: boolean;
};

// Keep results only for this network, provider and revision. The catalog stores one
// last verification, so it cannot establish which protocols passed after a reload.
type CardProbes = {
  latest: HubProviderTestOutcome;
  byProtocol: Partial<Record<HubProviderProtocol, HubProviderVerification>>;
};

type SaveTestState = {
  phase: HubProviderSaveTestPhase;
  providerId: string | null;
  revision: number | null;
  remoteRevision: number | null;
  conflictRemote: HubProvider | null;
  latencyMs: number | null;
  outcome: HubProviderTestOutcome | null;
};

type PendingUnconfirmedLock = {
  scopeKey: string;
  intent: HubProviderPendingSaveIntent;
  status: 'save_unconfirmed' | 'reconciled_conflict';
  remoteRevision: number | null;
  conflictRemote: HubProvider | null;
};

const IDLE_SAVE_TEST: SaveTestState = {
  phase: 'idle',
  providerId: null,
  revision: null,
  remoteRevision: null,
  conflictRemote: null,
  latencyMs: null,
  outcome: null,
};

export default function HubProviderManagementScreen({ cfg, onBack }: { cfg: HubConfig; onBack?: () => void }) {
  if (!useShowModelInfo()) return <ModelInfoHidden page onBack={onBack} />;
  // Remount on identity changes: no frame of another network's catalog or key.
  return <HubProviderPage key={JSON.stringify([cfg.serverUrl, cfg.networkId, cfg.token])} cfg={cfg} onBack={onBack} />;
}

function HubProviderPage({ cfg, onBack }: { cfg: HubConfig; onBack?: () => void }) {
  const { t } = useTranslation();
  const [themeTick, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  // The desktop navigation consumes part of the window, especially in split view.
  const [panelWidth, setPanelWidth] = useState(winWidth);
  const wide = panelWidth >= 808;
  const narrowPhone = winWidth <= 420;
  const compactLayout = winWidth <= 350 || uiScale().fontMultiplier > 1.12;
  const isWeb = Platform.OS === 'web';

  const palette = useMemo(() => {
    void themeTick;
    const isLight = themeMode() === 'light';
    return {
      errorText: mixHex(colors.failed, colors.text, 0.22),
      warnText: isLight ? mixHex(colors.blocked, colors.text, 0.36) : colors.blocked,
      okText: isLight ? mixHex(colors.running, colors.text, 0.12) : colors.running,
      errorSurface: mixHex(colors.card, colors.failed, isLight ? 0.06 : 0.12),
      warnSurface: mixHex(colors.card, colors.blocked, isLight ? 0.07 : 0.12),
      okSurface: mixHex(colors.card, colors.running, isLight ? 0.06 : 0.12),
      primaryPressedBg: mixHex(colors.accent, colors.text, 0.14),
      tonalPressedBg: mixHex(colors.tonalBg, colors.accent, 0.08),
      accentPressedText: mixHex(colors.accent, colors.text, 0.14),
    };
  }, [themeTick]);

  const [rows, setRows] = useState<HubProvider[] | null>(null);
  const [authMe, setAuthMe] = useState<AuthMe | null>();
  const [subRefreshNonce, setSubRefreshNonce] = useState(0);
  const [networkHosts, setNetworkHosts] = useState<HostSupervisorDaemon[] | null>();
  // undefined = pending, null = unavailable, [] = confirmed empty.
  const [daemons, setDaemons] = useState<HostSupervisorDaemon[] | null>();
  const [v2Nodes, setV2Nodes] = useState<HubNode[] | null>();
  const [versionsReady, setVersionsReady] = useState(false);
  const [v2ApplyingId, setV2ApplyingId] = useState<string | null>(null);
  const v2Delivery = useRef<AbortController | null>(null);
  const [v2RecheckingIds, setV2RecheckingIds] = useState<Record<string, boolean>>({});
  const [v2RecheckFeedback, setV2RecheckFeedback] = useState<Record<string, VersionRecheckFeedbackKind>>({});
  const [v2RecheckCompletedIds, setV2RecheckCompletedIds] = useState<Record<string, boolean>>({});
  const [form, setForm] = useState<HubProviderForm>({ ...EMPTY_HUB_PROVIDER });
  const [expandSmallPresets, setExpandSmallPresets] = useState(false);
  const [selectedPreset, setSelectedPreset] = useState<HubProviderPresetId | null>(null);
  const [advancedExpanded, setAdvancedExpanded] = useState(false);
  const [previewTargets, setPreviewTargets] = useState(false);
  const [targetQuery, setTargetQuery] = useState('');
  const [editBaseline, setEditBaseline] = useState<EditBaseline | null>(null);
  const [credentialBoundBaseUrl, setCredentialBoundBaseUrl] = useState<string | null>(null);
  const [credentialClearedByEndpointChange, setCredentialClearedByEndpointChange] = useState(false);
  const [touchedFields, setTouchedFields] = useState<Partial<Record<HubProviderFieldKey, boolean>>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [focusedControl, setFocusedControl] = useState<string | null>(null);
  const [credentialMode, setCredentialMode] = useState<'key' | 'reference'>('key');
  const [secretReferences, setSecretReferences] = useState(false);
  const [secretPickerOpen, setSecretPickerOpen] = useState(false);
  const [secretNames, setSecretNames] = useState<string[] | null>(null);
  const [refreshingSecrets, setRefreshingSecrets] = useState(false);
  const [chosen, choose] = useState<string | null>(null);
  const [targets, setTargets] = useState<string[]>([]);
  const [confirm, setConfirm] = useState(false);
  const [receipts, setReceipts] = useState<Record<string, DeliveryReceipt>>({});
  const recordDelivery = (key: string, receipt: DeliveryReceipt) =>
    setReceipts(old => ({ ...old, [key]: receipt }));
  const resetReceipts = () => {
    v2Delivery.current?.abort();
    v2Delivery.current = null;
    setV2ApplyingId(null);
    setReceipts({});
  };
  const [loading, setLoading] = useState(true);
  const [note, setNote] = useState('');
  const [writing, setBusy] = useState(false);
  // Keep the previous rows in place during a refresh, with stale actions disabled.
  const busy = writing || (loading && rows !== null);
  const [activeSubmitMode, setActiveSubmitMode] = useState<'save_and_test' | 'save_only' | null>(null);
  const [saveTest, setSaveTest] = useState<SaveTestState>(IDLE_SAVE_TEST);
  const [pendingUnconfirmedByKey, setPendingUnconfirmedByKey] = useState<Record<string, PendingUnconfirmedLock>>({});
  const [reconciling, setReconciling] = useState(false);
  const [hubTestCapability, setHubTestCapability] = useState<HubProviderTestCapability>('unknown');
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testingProtocol, setTestingProtocol] = useState<HubProviderProtocol | null>(null);
  const [testOutcomes, setTestOutcomes] = useState<Record<string, CardProbes>>({});
  const [discoveredModelsByVersion, setDiscoveredModelsByVersion] = useState<Record<string, string[]>>({});
  const [bindingsLoading, setBindingsLoading] = useState(false);
  const [bindingsOutcome, setBindingsOutcome] = useState<HubProviderBindingsOutcome | null>(null);
  const [syncSelection, setSyncSelection] = useState<string[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [syncSummaryNote, setSyncSummaryNote] = useState<{ tone: 'ok' | 'warn' | 'failed'; text: string } | null>(null);
  const [syncReceipts, setSyncReceipts] = useState<Record<string, HubProviderSyncItemResult>>({});

  const scrollRef = useRef<ScrollView | null>(null);
  const formCardRef = useRef<View>(null);
  const formCardYRef = useRef(0);
  const saveStatusRef = useRef<View>(null);
  const saveActionsRef = useRef<View>(null);
  const revealSaveRef = useRef<number | null>(null);
  const fieldRefs = useRef<Partial<Record<HubProviderFieldKey, any>>>({});
  const fieldYRef = useRef<Partial<Record<HubProviderFieldKey, number>>>({});
  const pendingFocusFieldRef = useRef<HubProviderFieldKey | null>(null);
  const controller = useRef<AbortController | null>(null);
  const reading = useRef<AbortController | null>(null);
  const inventoryEpoch = useRef(0);
  const secretsReading = useRef<AbortController | null>(null);
  const bindingsReading = useRef<AbortController | null>(null);
  const testingCtrl = useRef<AbortController | null>(null);
  const syncingCtrl = useRef<AbortController | null>(null);
  const v2RecheckLocks = useRef<Set<string>>(new Set());
  const v2RecheckEpoch = useRef(0);
  const saveFlowEpoch = useRef(0);
  const cardTestEpoch = useRef(0);
  const locked = useRef(false);
  const live = useRef(true);

  const scopeKey = useMemo(
    () => JSON.stringify([cfg.serverUrl.trim().replace(/\/+$/, ''), cfg.networkId]),
    [cfg.serverUrl, cfg.networkId],
  );
  const pendingLockForId = (providerId: string): PendingUnconfirmedLock | null => {
    const key = hubProviderScopeIdKey(scopeKey, providerId);
    return key ? (pendingUnconfirmedByKey[key] ?? null) : null;
  };
  const setPendingLock = (entry: PendingUnconfirmedLock) => {
    const key = hubProviderScopeIdKey(entry.scopeKey, entry.intent.id);
    if (!key) return;
    setPendingUnconfirmedByKey(old => ({ ...old, [key]: entry }));
  };
  const releasePendingLock = (providerId: string) => {
    const key = hubProviderScopeIdKey(scopeKey, providerId);
    if (!key) return;
    setPendingUnconfirmedByKey(old => {
      if (!(key in old)) return old;
      const next = { ...old };
      delete next[key];
      return next;
    });
  };
  const commitCatalogRows = (nextRows: HubProvider[] | null) => {
    setRows(nextRows);
    if (nextRows) {
      setTestOutcomes(old => pruneHubProviderVersionCache(old, scopeKey, nextRows));
      setDiscoveredModelsByVersion(old => pruneHubProviderVersionCache(old, scopeKey, nextRows));
    } else {
      setTestOutcomes({});
      setDiscoveredModelsByVersion({});
    }
  };

  const secure = providerWriteTransportAllowed(cfg.serverUrl);
  const memberRole = currentNetworkRow(authMe ?? null, cfg.networkId)?.member_role;
  const probeDenied = authMe?.user?.role !== 'admin' && (memberRole === 'viewer' || memberRole === 'member');
  const provider = rows?.find(p => p.id === chosen);
  const selectedVersion = provider ? hubProviderVersionCacheKey(scopeKey, provider.id, provider.revision) : null;
  const visibleVersion = useRef(selectedVersion);
  useLayoutEffect(() => { visibleVersion.current = selectedVersion; }, [selectedVersion]);
  const selectedDaemons = daemons?.filter(d => targets.includes(d.daemon_node_id)) ?? [];
  const canBind = !!provider?.enabled && provider.credential_present && providerSupportsProtocol(provider, 'openai-responses') && secure;
  const canApplyV2 = !!provider && isHubProviderApplicableToOpenCodeV2(provider) && secure;

  const extraLabelsByPreset = useMemo(() => {
    const out: Partial<Record<HubProviderCommonPresetId, readonly string[]>> = {};
    for (const preset of HUB_PROVIDER_PRESETS) {
      if (preset.presetId === 'custom') continue;
      out[preset.presetId] = [t(preset.nameKey)];
    }
    return out;
  }, [t]);

  const scrollToForm = () => {
    if (scrollRef.current) {
      scrollRef.current.scrollTo({ y: Math.max(0, formCardYRef.current - 12), animated: true });
    }
  };

  const focusField = (fieldKey: HubProviderFieldKey, opts?: { scroll?: boolean }) => {
    const shouldScroll = opts?.scroll !== false;
    // A preset may disappear when the narrow picker closes. Allow the browser
    // to drop focus to body, but respect Tab or a click on another control.
    const autoKey = isWeb && fieldKey === 'key' && !shouldScroll;
    const origin = autoKey ? document.activeElement : null;
    const run = () => {
      if (autoKey && document.activeElement !== origin && document.activeElement !== document.body) return;
      const target = fieldRefs.current[fieldKey];
      if (target && typeof target.focus === 'function') {
        target.focus({ preventScroll: !shouldScroll });
      }
      if (!shouldScroll) return;
      if (isWeb && target && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ block: 'center', behavior: 'instant' });
        return;
      }
      const scroll = scrollRef.current;
      if (!scroll) return;
      const fallback = () => {
        const offset = fieldYRef.current[fieldKey];
        if (typeof offset === 'number') {
          scroll.scrollTo({ y: Math.max(0, formCardYRef.current + offset - 24), animated: true });
        }
      };
      // Native field offsets are relative to nested panels. Measure against the
      // card so the keyboard does not cover the first required input.
      const content = formCardRef.current;
      if (content && target?.measureLayout) {
        target.measureLayout(content, (_x: number, y: number) => {
          if (fieldRefs.current[fieldKey] === target) scroll.scrollTo({ y: Math.max(0, formCardYRef.current + y - 54), animated: true });
        }, fallback);
      } else fallback();
    };
    requestAnimationFrame(() => run());
  };

  const focusKeyAfterSelection = () => {
    // Web already resolves the input ref on the next frame. If the same
    // preset was reselected, a second pending request would only fire when
    // the user opens Advanced Settings, stealing focus from its toggle.
    pendingFocusFieldRef.current = isWeb ? null : 'key';
    focusField('key', { scroll: false });
  };

  useEffect(() => {
    const pending = pendingFocusFieldRef.current;
    if (!pending) return;
    if (pending !== 'key' && pending !== 'secretKeyRef' && !advancedExpanded) return;
    pendingFocusFieldRef.current = null;
    focusField(pending, { scroll: pending !== 'key' });
  }, [advancedExpanded, credentialMode, form.id, form.revision]);

  // Clearing a credential or updating hints can change the scroll offset
  // without any input. Cancel on an actual gesture, including small scrolls.
  useEffect(() => {
    if (!isWeb) return;
    const panel = scrollRef.current?.getNativeScrollRef();
    if (!(panel instanceof HTMLElement)) return;
    const cancel = () => { revealSaveRef.current = null; };
    const events = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const;
    for (const name of events) panel.addEventListener(name, cancel, { capture: true, passive: true });
    return () => {
      for (const name of events) panel.removeEventListener(name, cancel, true);
    };
  }, [isWeb]);

  // Only follow a submit or retry while its action area is still in view.
  useEffect(() => {
    const request = revealSaveRef.current;
    if (!request || ['idle', 'saving', 'testing'].includes(saveTest.phase)) return;
    const frame = requestAnimationFrame(() => {
      if (revealSaveRef.current !== request || saveFlowEpoch.current !== request) return;
      revealSaveRef.current = null;
      const scroll = scrollRef.current;
      const panel = scroll?.getNativeScrollRef();
      const actions = saveActionsRef.current;
      const status = saveStatusRef.current;
      if (!scroll || !panel || !actions || !status) return;
      // Measure both edges in the same frame and coordinate space. An earlier
      // onLayout for the row can miss an inset or a change in header height.
      const view = panel.getBoundingClientRect();
      const result = status.getBoundingClientRect();
      if (view.height <= 0 || result.height <= 0 || result.top < view.top || result.bottom <= view.bottom) return;
      if (actions.getBoundingClientRect().top >= view.bottom) return;
      // For a tall diagnostic keep the first line visible and leave the rest scrollable.
      const delta = Math.min(result.top - view.top - 12, result.bottom - view.bottom + 12);
      if (delta > 0) scroll.scrollTo({ y: panel.scrollTop + delta, animated: false });
    });
    return () => cancelAnimationFrame(frame);
  }, [saveTest]);

  const load = async () => {
    if (locked.current) return;
    reading.current?.abort();
    const ctrl = new AbortController();
    reading.current = ctrl;
    saveFlowEpoch.current += 1;
    cardTestEpoch.current += 1;
    setLoading(true);
    setNetworkHosts(undefined);
    setDaemons(undefined);
    setV2Nodes(undefined);
    setVersionsReady(false);
    setAuthMe(undefined);
    setSecretNames(null);
    setSecretReferences(false);
    choose(null);
    setPreviewTargets(false);
    setTargetQuery('');
    setTargets([]);
    setConfirm(false);
    resetReceipts();
    v2RecheckEpoch.current += 1;
    v2RecheckLocks.current.clear();
    setV2RecheckingIds({});
    setV2RecheckFeedback({});
    setV2RecheckCompletedIds({});
    setTestOutcomes({});
    setDiscoveredModelsByVersion({});
    setBindingsOutcome(null);
    setSyncSelection([]);
    setSyncSummaryNote(null);
    setSyncReceipts({});
    // The catalog has its own request. A host timeout, a slow directory, or
    // a permissions lookup must never hide configurations already returned.
    const catalogRead = readHubProviderCatalogInfo(cfg, ctrl.signal);
    const epoch = ++inventoryEpoch.current;
    const current = () => live.current && inventoryEpoch.current === epoch;
    void fetchAuthMe(cfg).catch(() => null).then(me => {
      if (current()) setAuthMe(me);
    });
    void loadSecretNames();
    void fetchHostSupervisors(cfg).catch(() => null).then(hosts => {
      if (!current()) return;
      const known = hosts?.ok ? hosts.daemons.filter(d => typeof d.daemon_node_id === 'string' && d.daemon_node_id.trim()) : null;
      setNetworkHosts(known);
      setDaemons(known?.filter(d => d.online === true) ?? null);
    });
    void fetchHubNodes(cfg, { light: true }).catch(() => null).then(list => {
      if (current()) setV2Nodes(list ? filterOpenCodeV2Nodes(list.nodes) : null);
    });

    const catalog = await catalogRead;
    if (ctrl.signal.aborted || !live.current) return;
    commitCatalogRows(catalog?.providers ?? null);
    setSecretReferences(catalog?.secretReferences === true);
    setLoading(false);
    setNote('');
  };

  // Full session status can be large. Only read it for visible V2 targets,
  // and keep the version gate closed until that read settles.
  const needVersions = !!(provider || previewTargets) && !!v2Nodes?.length && !versionsReady;
  useEffect(() => {
    if (!needVersions) return;
    let cancelled = false;
    const epoch = inventoryEpoch.current;
    void Promise.resolve().then(() => fetchNodeStatus(cfg)).catch(() => null).then(status => {
      if (cancelled || !live.current || inventoryEpoch.current !== epoch) return;
      setV2Nodes(current => current && enrichNodesWithStatusVersions(current, status?.sessions));
      setVersionsReady(true);
    });
    return () => { cancelled = true; };
  }, [needVersions]);

  const loadSecretNames = async () => {
    secretsReading.current?.abort();
    const ctrl = new AbortController();
    secretsReading.current = ctrl;
    setRefreshingSecrets(true);
    try {
      const names = await readHubTokenNames(cfg, ctrl.signal);
      if (ctrl.signal.aborted || !live.current) return;
      setSecretNames(names);
    } finally {
      if (live.current && secretsReading.current === ctrl) setRefreshingSecrets(false);
    }
  };

  useEffect(() => {
    live.current = true;
    void load();
    return () => {
      live.current = false;
      v2Delivery.current?.abort();
      saveFlowEpoch.current += 1;
      reading.current?.abort();
      secretsReading.current?.abort();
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
  const detectedPreset = useMemo(() => detectHubProviderPresetId(form), [form.id, form.baseUrl]);
  const activePreset = selectedPreset ?? detectedPreset;
  // Keep the layout stable while typing an address that happens to match a preset.
  const customEditor = selectedPreset === 'custom'
    || (!selectedPreset && editBaseline !== null && detectHubProviderPresetId(editBaseline) === 'custom');
  const exactMatchedPreset = useMemo(
    () => findExactMatchingHubProviderPreset(form, extraLabelsByPreset),
    [form, extraLabelsByPreset],
  );
  const referencePresetId: HubProviderCommonPresetId | null = useMemo(() => {
    if (exactMatchedPreset) return exactMatchedPreset;
    if (isCommonHubProviderPresetId(selectedPreset)) return selectedPreset;
    if (isCommonHubProviderPresetId(detectedPreset)) return detectedPreset;
    return null;
  }, [exactMatchedPreset, selectedPreset, detectedPreset]);

  const formModelsList = useMemo(() => parseHubProviderModelsInput(form.models), [form.models]);
  const formVersionKey = hubProviderVersionCacheKey(scopeKey, form.id, form.revision);
  const formDiscoveredModels = formVersionKey ? (discoveredModelsByVersion[formVersionKey] ?? []) : [];
  const existingIds = useMemo(() => (rows ?? []).map(r => r.id), [rows]);
  const duplicateExistingRow = useMemo(
    () => (form.revision === 0 && form.id.trim() ? (rows ?? []).find(r => r.id === form.id.trim()) ?? null : null),
    [rows, form.revision, form.id],
  );

  const endpointDivergedFromEditBaseline = Boolean(
    form.revision > 0
      && editBaseline
      && editBaseline.revision === form.revision
      && editBaseline.credentialPresent
      && (
        form.protocol !== editBaseline.protocol
        || !sameHubProviderEndpoint(form.baseUrl, editBaseline.baseUrl)
        || hasNewCrossOriginHubProviderEndpoint(editBaseline, form)
      ),
  );
  const hasFreshCredential = credentialMode === 'key'
    ? sanitizeHubProviderKey(form.key).length > 0
    : Boolean(form.secretKeyRef);
  const requireFreshCredential = endpointDivergedFromEditBaseline
    || (form.revision > 0 && editBaseline !== null && !editBaseline.credentialPresent);
  const showEndpointReauthNotice = (endpointDivergedFromEditBaseline || credentialClearedByEndpointChange) && !hasFreshCredential;
  const canKeepExistingCredential = Boolean(
    form.revision > 0
      && editBaseline
      && editBaseline.revision === form.revision
      && editBaseline.credentialPresent
      && !endpointDivergedFromEditBaseline,
  );

  const validation = useMemo(
    () => validateHubProviderForm(form, {
      credentialMode,
      secretReferences,
      secretNames,
      existingIds,
      requireFreshCredential,
    }),
    [form, credentialMode, secretReferences, secretNames, existingIds, requireFreshCredential],
  );

  const visibleErrors = useMemo(() => {
    const out: Partial<Record<HubProviderFieldKey, string>> = {};
    for (const [k, code] of Object.entries(validation.errors) as [HubProviderFieldKey, string][]) {
      if (submitAttempted || touchedFields[k]) out[k] = code;
    }
    return out;
  }, [validation.errors, submitAttempted, touchedFields]);

  const summary = useMemo(
    () => buildHubProviderSummary(form, {
      narrow: narrowPhone || compactLayout,
      referencePresetId,
      extraLabels: referencePresetId ? extraLabelsByPreset[referencePresetId] : undefined,
      translate: t,
    }),
    [form, narrowPhone, compactLayout, referencePresetId, extraLabelsByPreset, t],
  );

  const advancedSubtitle = useMemo(() => {
    if (exactMatchedPreset) {
      const preset = getHubProviderPreset(exactMatchedPreset);
      return t('hubProvider.advancedPrefilled', { name: preset ? t(preset.nameKey) : exactMatchedPreset });
    }
    if (referencePresetId) return t('hubProvider.advancedModified');
    return t('hubProvider.advancedCustom');
  }, [exactMatchedPreset, referencePresetId, t]);

  const testAvailability = useMemo(
    () => resolveHubProviderTestAvailability({ enabled: form.enabled, testCapability: hubTestCapability }),
    [form.enabled, hubTestCapability],
  );

  const showMiniMaxProtocolHint = activePreset === 'minimax'
    || (form.protocol === 'anthropic-messages' && /minimax/i.test(`${form.id} ${form.label}`));

  const formPendingLock = pendingLockForId(form.id);
  const baselinePendingLock = editBaseline ? pendingLockForId(editBaseline.id) : null;
  const activePendingLock = formPendingLock ?? baselinePendingLock;
  const anyPendingLockInScope = useMemo(
    () => Object.values(pendingUnconfirmedByKey).find(entry => entry.scopeKey === scopeKey) ?? null,
    [pendingUnconfirmedByKey, scopeKey],
  );
  const writeBlockedByUnconfirmed = activePendingLock !== null;
  const submitDisabled = busy || reconciling || writeBlockedByUnconfirmed || !secure || rows === null;

  /** Reset normal form validation/save feedback WITHOUT touching any unconfirmed-save write lock (#6207 R1 #88617). */
  const resetFormFeedback = () => {
    setSubmitAttempted(false);
    setTouchedFields({});
    setSaveTest(IDLE_SAVE_TEST);
    setCredentialClearedByEndpointChange(false);
  };

  /** Clear stale test/save banner whenever the user edits form fields (#6207 R1 #88608). */
  const clearStaleFormTestFeedback = () => {
    if (activePendingLock !== null) return;
    if (saveTest.phase !== 'idle') {
      saveFlowEpoch.current += 1;
      setSaveTest(IDLE_SAVE_TEST);
    }
    if (note.startsWith('hubProvider.saveAndTest.') || note === 'hubProvider.saved') {
      setNote('');
    }
  };

  // A new draft must never retain a reviewed distribution for another provider.
  const resetDistribution = () => {
    choose(null);
    setTargetQuery('');
    setPreviewTargets(false);
    setTargets([]);
    setConfirm(false);
    resetReceipts();
  };

  const startNewConfig = (options?: { releaseRemovedLockId?: string }) => {
    if (options?.releaseRemovedLockId) {
      releasePendingLock(options.releaseRemovedLockId);
    }
    saveFlowEpoch.current += 1;
    resetDistribution();
    setSelectedPreset(null);
    setCredentialMode('key');
    setForm({ ...EMPTY_HUB_PROVIDER });
    setEditBaseline(null);
    setCredentialBoundBaseUrl(null);
    setAdvancedExpanded(false);
    resetFormFeedback();
    scrollToForm();
  };

  const loadRowForEdit = (target: HubProvider, options?: { releaseUnconfirmedConflict?: boolean }) => {
    const existingLock = pendingLockForId(target.id);
    if (existingLock && !options?.releaseUnconfirmedConflict) {
      // Never allow normal edit re-entry to clear or bypass an active unconfirmed/conflict write lock.
      return;
    }
    if (options?.releaseUnconfirmedConflict) {
      releasePendingLock(target.id);
      const syncedRows = rows
        ? [...rows.filter(item => item.id !== target.id), target]
        : [target];
      commitCatalogRows(syncedRows);
    }
    saveFlowEpoch.current += 1;
    resetDistribution();
    const nextForm: HubProviderForm = {
      ...target,
      models: target.models.join(', '),
      key: '',
      ...(target.secret_key_ref ? { secretKeyRef: target.secret_key_ref } : {}),
    };
    const exactPreset = findExactMatchingHubProviderPreset(nextForm, extraLabelsByPreset);
    setCredentialMode(target.secret_key_ref ? 'reference' : 'key');
    setForm(nextForm);
    setEditBaseline({
      id: target.id,
      revision: target.revision,
      protocol: target.protocol,
      baseUrl: target.baseUrl,
      endpoints: target.endpoints ? { ...target.endpoints } : undefined,
      credentialPresent: target.credential_present,
    });
    setCredentialBoundBaseUrl(target.baseUrl);
    setExpandSmallPresets(false);
    setSelectedPreset(exactPreset);
    setAdvancedExpanded(exactPreset === null);
    resetFormFeedback();
    scrollToForm();
  };

  const field = (name: keyof HubProviderForm, value: string) => {
    clearStaleFormTestFeedback();
    const nextValue = name === 'key' ? sanitizeHubProviderKey(value) : value;
    if (name === 'key') {
      if (nextValue.length > 0) {
        setCredentialBoundBaseUrl(form.baseUrl.trim() || null);
        setCredentialClearedByEndpointChange(false);
      }
      setForm(f => ({ ...f, key: nextValue }));
      return;
    }
    if (name === 'baseUrl') {
      const prevBound = credentialBoundBaseUrl ?? (editBaseline?.revision === form.revision ? editBaseline.baseUrl : null);
      const endpointChanged = Boolean(prevBound && !sameHubProviderEndpoint(nextValue, prevBound));
      const hadCred = Boolean(form.key || form.secretKeyRef);
      if (endpointChanged) {
        if (hadCred || (editBaseline?.revision === form.revision && editBaseline.credentialPresent)) {
          setCredentialClearedByEndpointChange(true);
        }
        setCredentialBoundBaseUrl(null);
      }
      setForm(f => ({
        ...f,
        baseUrl: nextValue,
        ...(endpointChanged ? { key: '', secretKeyRef: undefined } : {}),
      }));
      return;
    }
    setForm(f => ({ ...f, [name]: nextValue }));
  };

  const selectProtocol = (protocol: HubProviderProtocol) => {
    if (form.protocol === protocol) return;
    clearStaleFormTestFeedback();
    const next = switchHubProviderProtocol(form, protocol);
    const resetKey = !next.baseUrl || hasNewCrossOriginHubProviderEndpoint(form, next)
      || (credentialBoundBaseUrl && !sameHubProviderEndpoint(next.baseUrl, credentialBoundBaseUrl));
    if (resetKey) {
      if (form.key || form.secretKeyRef) setCredentialClearedByEndpointChange(true);
      setCredentialBoundBaseUrl(null);
    }
    setForm(resetKey ? { ...next, key: '', secretKeyRef: undefined } : next);
  };

  // Keep both non-primary addresses visible. Route validation focus to the first invalid one.
  const companion = secondaryProtocolForPrimary(form.protocol);
  const secondaryProtocols = [companion, ...HUB_PROVIDER_PROTOCOLS.filter(
    p => p !== form.protocol && p !== companion,
  )];
  const invalidSecondary = secondaryProtocols.find(p => {
    const value = form.endpoints?.[p]?.trim();
    return !!value && !isValidHubProviderSecondaryEndpointUrl(value);
  });
  const updateSecondaryEndpoint = (secondaryProtocol: HubProviderProtocol, value: string) => {
    clearStaleFormTestFeedback();
    const nextEndpoints: HubProviderEndpoints = { ...(form.endpoints ?? {}) };
    if (value.trim()) {
      nextEndpoints[secondaryProtocol] = value;
    } else {
      delete nextEndpoints[secondaryProtocol];
    }
    const hasAnySecondary = Object.entries(nextEndpoints).some(
      ([k, v]) => k !== form.protocol && typeof v === 'string' && v.trim().length > 0,
    );
    const cleanedEndpoints = hasAnySecondary ? nextEndpoints : undefined;
    const prevBoundOriginSource = editBaseline?.revision === form.revision
      ? editBaseline
      : credentialBoundBaseUrl
        ? { protocol: form.protocol, baseUrl: credentialBoundBaseUrl, endpoints: form.endpoints }
        : null;
    const crossOriginAdded = Boolean(
      prevBoundOriginSource
        && value.trim()
        && hasNewCrossOriginHubProviderEndpoint(prevBoundOriginSource, {
          protocol: form.protocol,
          baseUrl: form.baseUrl,
          endpoints: cleanedEndpoints,
        }),
    );
    const hadCred = Boolean(form.key || form.secretKeyRef);
    if (crossOriginAdded) {
      if (hadCred || (editBaseline?.revision === form.revision && editBaseline.credentialPresent)) {
        setCredentialClearedByEndpointChange(true);
      }
      setCredentialBoundBaseUrl(null);
    }
    setForm(f => ({
      ...f,
      endpoints: cleanedEndpoints,
      ...(crossOriginAdded ? { key: '', secretKeyRef: undefined } : {}),
    }));
  };

  const toggleFormDiscoveredModel = (modelId: string) => {
    clearStaleFormTestFeedback();
    setForm(f => ({ ...f, models: toggleHubProviderModel(f.models, modelId) }));
  };

  const toggleCardDiscoveredModel = (targetProvider: HubProvider, modelId: string) => {
    if (busy || reconciling || pendingLockForId(targetProvider.id)) return;
    if (form.id === targetProvider.id && form.revision === targetProvider.revision) {
      clearStaleFormTestFeedback();
      setForm(f => ({ ...f, models: toggleHubProviderModel(f.models, modelId) }));
      setAdvancedExpanded(true);
      return;
    }
    const nextForm: HubProviderForm = {
      ...targetProvider,
      models: toggleHubProviderModel(targetProvider.models.join(', '), modelId),
      key: '',
      ...(targetProvider.secret_key_ref ? { secretKeyRef: targetProvider.secret_key_ref } : {}),
    };
    setCredentialMode(targetProvider.secret_key_ref ? 'reference' : 'key');
    setForm(nextForm);
    setEditBaseline({
      id: targetProvider.id,
      revision: targetProvider.revision,
      protocol: targetProvider.protocol,
      baseUrl: targetProvider.baseUrl,
      endpoints: targetProvider.endpoints ? { ...targetProvider.endpoints } : undefined,
      credentialPresent: targetProvider.credential_present,
    });
    setCredentialBoundBaseUrl(targetProvider.baseUrl);
    setSelectedPreset(null);
    setAdvancedExpanded(true);
    resetFormFeedback();
    scrollToForm();
  };

  const choosePreset = (presetId: HubProviderPresetId, localizedLabel?: string) => {
    // Never allow preset clicks (including re-selecting the active preset or Custom) to clear/bypass an unconfirmed write lock.
    if (busy || reconciling || writeBlockedByUnconfirmed) return;
    if (presetId === 'custom' && selectedPreset === 'custom') {
      // Re-selecting Custom must not erase a partially filled form.
      setExpandSmallPresets(false);
      focusField('baseUrl');
      return;
    }
    saveFlowEpoch.current += 1;
    setSaveTest(IDLE_SAVE_TEST);
    setSubmitAttempted(false);
    setTouchedFields({});

    if (provider) resetDistribution();
    const prevUrl = form.baseUrl.trim();
    const hadCred = Boolean(form.key || form.secretKeyRef);
    const nextForm = applyHubProviderPreset(
      form,
      presetId,
      presetId === 'custom' ? undefined : { label: localizedLabel },
    );
    const targetUrl = nextForm.baseUrl.trim();
    const switchedToDifferentEndpoint = Boolean(
      prevUrl && (!targetUrl || !sameHubProviderEndpoint(prevUrl, targetUrl)),
    );
    const clearedCreds = switchedToDifferentEndpoint
      && (hadCred || (form.revision > 0 && editBaseline?.credentialPresent));

    setExpandSmallPresets(false);
    setSelectedPreset(presetId);
    setForm(nextForm);
    setCredentialClearedByEndpointChange(Boolean(clearedCreds));
    if (switchedToDifferentEndpoint) {
      setCredentialBoundBaseUrl(null);
    } else if (targetUrl && hadCred) {
      setCredentialBoundBaseUrl(targetUrl);
    }

    if (presetId === 'custom') {
      setAdvancedExpanded(Boolean(nextForm.revision && nextForm.endpoints));
      pendingFocusFieldRef.current = null;
      focusField('baseUrl');
      return;
    }

    const matchesAllSix = findExactMatchingHubProviderPreset(nextForm, extraLabelsByPreset) === presetId;
    if (nextForm.revision === 0) {
      setAdvancedExpanded(false);
      const willConflict = Boolean(rows?.some(r => r.id === nextForm.id));
      if (!willConflict && credentialMode === 'key') {
        focusKeyAfterSelection();
      }
    } else {
      setAdvancedExpanded(!matchesAllSix);
    }
  };

  const toggleAdvanced = () => {
    if (advancedExpanded) {
      // Custom keeps every required input visible when optional URLs are closed.
      if (customEditor) {
        if (validation.errors.secondaryEndpoint) {
          setTouchedFields(prev => ({ ...prev, secondaryEndpoint: true }));
          focusField('secondaryEndpoint');
        } else setAdvancedExpanded(false);
        return;
      }
      const hasDraftContent = Boolean(form.id.trim() || form.label.trim() || form.baseUrl.trim() || form.models.trim());
      if (validation.hasAdvancedError && (submitAttempted || hasDraftContent || Object.keys(touchedFields).length > 0)) {
        const nextTouched: Partial<Record<HubProviderFieldKey, boolean>> = { ...touchedFields };
        for (const k of ['id', 'label', 'baseUrl', 'models', 'protocol', 'secondaryEndpoint'] as const) {
          if (validation.errors[k]) nextTouched[k] = true;
        }
        setTouchedFields(nextTouched);
        if (validation.firstAdvancedErrorField) {
          pendingFocusFieldRef.current = validation.firstAdvancedErrorField;
          focusField(validation.firstAdvancedErrorField);
        }
        return;
      }
      setAdvancedExpanded(false);
      return;
    }
    setAdvancedExpanded(true);
  };

  const applyTestOutcomeToCatalog = (
    providerId: string,
    outcome: HubProviderTestOutcome,
    expectedRevision: number | null,
    requested?: HubProviderProtocol,
  ) => {
    const remember = (key: string) => {
      setTestOutcomes(old => {
        const byProtocol = { ...old[key]?.byProtocol };
        if (outcome.kind === 'ok' && outcome.result.probe.protocol) {
          byProtocol[outcome.result.probe.protocol] = outcome.result.verification;
        } else if (requested) {
          delete byProtocol[requested];
        }
        return {
          ...deleteHubProviderVersionCacheForId(old, scopeKey, providerId),
          [key]: { latest: outcome, byProtocol },
        };
      });
    };
    if (outcome.kind !== 'ok') {
      const key = expectedRevision !== null ? hubProviderVersionCacheKey(scopeKey, providerId, expectedRevision) : null;
      if (key) remember(key);
      if (outcome.kind === 'unsupported' || outcome.kind === 'forbidden') setHubTestCapability(outcome.kind);
      return;
    }
    setHubTestCapability('supported');
    const revCheck = checkHubProviderTestRevisionBinding(outcome.result, providerId, expectedRevision);
    if (revCheck.status === 'mismatched') {
      // Never attach mismatched-revision diagnostics or discovered models to an older revision; evict stale caches.
      setTestOutcomes(old => deleteHubProviderVersionCacheForId(old, scopeKey, providerId));
      setDiscoveredModelsByVersion(old => deleteHubProviderVersionCacheForId(old, scopeKey, providerId));
      if (outcome.result.provider) {
        const remoteProvider = outcome.result.provider;
        setRows(old => (old ?? []).map(item => (
          item.id === providerId && remoteProvider.revision > item.revision ? remoteProvider : item
        )));
      }
      return;
    }
    if (revCheck.status === 'missing_revision' && expectedRevision !== null && expectedRevision >= 1) {
      return;
    }
    const boundRevision = revCheck.returnedRevision ?? expectedRevision;
    const vKey = boundRevision !== null ? hubProviderVersionCacheKey(scopeKey, providerId, boundRevision) : null;
    if (!vKey) return;

    remember(vKey);
    setDiscoveredModelsByVersion(old => {
      const cleaned = deleteHubProviderVersionCacheForId(old, scopeKey, providerId);
      if (outcome.result.discovered_models && outcome.result.discovered_models.length > 0) {
        return { ...cleaned, [vKey]: outcome.result.discovered_models };
      }
      return cleaned;
    });
    setRows(old => (old ?? []).map(item => {
      if (item.id !== providerId) return item;
      if (outcome.result.provider) return outcome.result.provider;
      if (boundRevision !== null && item.revision !== boundRevision) return item;
      return {
        ...item,
        verification: outcome.result.verification,
        verified_at: outcome.result.verified_at,
        verification_message: outcome.result.verification_message,
        verification_latency_ms: outcome.result.verification_latency_ms,
      };
    }));
  };

  /**
   * Bind a test RPC response strictly to (same scope, providerId, expectedRevision).
   * If Hub omits revision, performs a read-only catalog readback before accepting `verified`.
   */
  const resolveVersionBoundTestOutcome = async (
    targetId: string,
    expectedRevision: number | null,
    outcome: HubProviderTestOutcome,
    ctrl: AbortController,
    runEpoch: number,
  ): Promise<{
    phase: HubProviderSaveTestPhase;
    outcome: HubProviderTestOutcome | null;
    latencyMs: number | null;
    remoteRevision: number | null;
    conflictRemote: HubProvider | null;
  } | null> => {
    if (outcome.kind !== 'ok') {
      applyTestOutcomeToCatalog(targetId, outcome, expectedRevision, form.endpoints ? form.protocol : undefined);
      const phase = classifyHubProviderSaveTestOutcome(outcome, { providerId: targetId, revision: expectedRevision });
      return { phase, outcome, latencyMs: null, remoteRevision: null, conflictRemote: null };
    }
    const revCheck = checkHubProviderTestRevisionBinding(outcome.result, targetId, expectedRevision);
    if (revCheck.status === 'matched') {
      applyTestOutcomeToCatalog(targetId, outcome, expectedRevision);
      const phase = classifyHubProviderSaveTestOutcome(outcome, { providerId: targetId, revision: expectedRevision });
      return {
        phase,
        outcome,
        latencyMs: outcome.result.verification_latency_ms,
        remoteRevision: revCheck.returnedRevision,
        conflictRemote: null,
      };
    }
    if (revCheck.status === 'mismatched') {
      applyTestOutcomeToCatalog(targetId, outcome, expectedRevision);
      return {
        phase: 'test_revision_mismatch',
        outcome: null,
        latencyMs: null,
        remoteRevision: revCheck.returnedRevision,
        conflictRemote: outcome.result.provider ?? null,
      };
    }
    // Missing revision in /test payload -> read-only catalog check before trusting verification.
    const readback = await readHubProviderCatalogInfo(cfg, ctrl.signal);
    if (!live.current || ctrl.signal.aborted || saveFlowEpoch.current !== runEpoch) return null;
    if (readback?.providers) {
      commitCatalogRows(readback.providers);
      setSecretReferences(readback.secretReferences === true);
    }
    const fresh = readback?.providers.find(p => p.id === targetId) ?? null;
    if (fresh && expectedRevision !== null && fresh.revision !== expectedRevision) {
      return {
        phase: 'test_revision_mismatch',
        outcome: null,
        latencyMs: null,
        remoteRevision: fresh.revision,
        conflictRemote: fresh,
      };
    }
    if (fresh && expectedRevision !== null && fresh.revision === expectedRevision && fresh.verification === outcome.result.verification) {
      const enriched: HubProviderTestOutcome = {
        kind: 'ok',
        result: { ...outcome.result, provider: fresh, provider_revision: fresh.revision },
      };
      applyTestOutcomeToCatalog(targetId, enriched, expectedRevision);
      const phase = classifyHubProviderSaveTestOutcome(enriched, { providerId: targetId, revision: expectedRevision });
      return {
        phase,
        outcome: enriched,
        latencyMs: enriched.result.verification_latency_ms,
        remoteRevision: fresh.revision,
        conflictRemote: null,
      };
    }
    return {
      phase: 'test_uncertain',
      outcome: null,
      latencyMs: null,
      remoteRevision: null,
      conflictRemote: null,
    };
  };

  /** Read-only reconciliation for a pending `save_unconfirmed` intent (0 writes, 0 tests). */
  const reconcileUnconfirmedSave = async (overrideIntent?: HubProviderPendingSaveIntent) => {
    const intent = overrideIntent ?? activePendingLock?.intent ?? anyPendingLockInScope?.intent ?? null;
    if (!intent || locked.current || reconciling || loading) return;
    secretsReading.current?.abort();
    setRefreshingSecrets(false);
    reading.current?.abort();
    const ctrl = new AbortController();
    reading.current = ctrl;
    saveFlowEpoch.current += 1;
    cardTestEpoch.current += 1;
    setReconciling(true);
    setNote('hubProvider.saveAndTest.reconciling');
    try {
      const [catalog, names] = await Promise.all([
        readHubProviderCatalogInfo(cfg, ctrl.signal),
        readHubTokenNames(cfg, ctrl.signal),
      ]);
      if (ctrl.signal.aborted || !live.current) return;
      if (catalog?.providers) {
        commitCatalogRows(catalog.providers);
        setSecretReferences(catalog.secretReferences === true);
      }
      if (names !== null) setSecretNames(names);

      const rec = reconcileUnconfirmedHubProviderSave(intent, catalog?.providers ?? null);
      if (rec.kind === 'read_failed') {
        setNote('hubProvider.unconfirmed');
        return;
      }
      if (rec.kind === 'committed') {
        releasePendingLock(intent.id);
        const committed = rec.remote;
        const nextForm: HubProviderForm = {
          ...committed,
          models: committed.models.join(', '),
          key: '',
          ...(committed.secret_key_ref ? { secretKeyRef: committed.secret_key_ref } : {}),
        };
        setForm(nextForm);
        setEditBaseline({
          id: committed.id,
          revision: committed.revision,
          protocol: committed.protocol,
          baseUrl: committed.baseUrl,
          endpoints: committed.endpoints ? { ...committed.endpoints } : undefined,
          credentialPresent: committed.credential_present,
        });
        setCredentialBoundBaseUrl(committed.baseUrl);
        setCredentialClearedByEndpointChange(false);
        setSubmitAttempted(false);
        setTouchedFields({});
        setNote('hubProvider.saved');
        setSaveTest({
          phase: 'reconciled_committed',
          providerId: committed.id,
          revision: committed.revision,
          remoteRevision: committed.revision,
          conflictRemote: null,
          latencyMs: null,
          outcome: null,
        });
        return;
      }
      if (rec.kind === 'not_committed') {
        releasePendingLock(intent.id);
        if (rec.remote) {
          setEditBaseline({
            id: rec.remote.id,
            revision: rec.remote.revision,
            protocol: rec.remote.protocol,
            baseUrl: rec.remote.baseUrl,
            endpoints: rec.remote.endpoints ? { ...rec.remote.endpoints } : undefined,
            credentialPresent: rec.remote.credential_present,
          });
        }
        setNote('');
        setSaveTest({
          phase: 'reconciled_not_committed',
          providerId: intent.id,
          revision: intent.baseRevision,
          remoteRevision: rec.remote?.revision ?? null,
          conflictRemote: null,
          latencyMs: null,
          outcome: null,
        });
        return;
      }
      // Concurrent revision conflict: keep write lock active and offer explicit remote version load.
      setPendingLock({
        scopeKey,
        intent,
        status: 'reconciled_conflict',
        remoteRevision: rec.remote?.revision ?? null,
        conflictRemote: rec.remote,
      });
      setNote('hubProvider.unconfirmed');
      setSaveTest({
        phase: 'reconciled_conflict',
        providerId: intent.id,
        revision: intent.baseRevision,
        remoteRevision: rec.remote?.revision ?? null,
        conflictRemote: rec.remote,
        latencyMs: null,
        outcome: null,
      });
    } finally {
      if (live.current) setReconciling(false);
    }
  };

  const runConnectivityTest = async (targetProvider: HubProvider, protocol?: HubProviderProtocol) => {
    if (protocol && !providerSupportsProtocol(targetProvider, protocol)) return;
    if (testingId || busy || reconciling || locked.current || !secure || pendingLockForId(targetProvider.id)) return;
    testingCtrl.current?.abort();
    const ctrl = new AbortController();
    testingCtrl.current = ctrl;
    const epoch = cardTestEpoch.current + 1;
    cardTestEpoch.current = epoch;
    setTestingId(targetProvider.id);
    setTestingProtocol(protocol ?? null);
    try {
      const outcome = await testHubProviderConfig(cfg, targetProvider.id, ctrl.signal, protocol);
      if (!live.current || ctrl.signal.aborted || cardTestEpoch.current !== epoch) return;
      applyTestOutcomeToCatalog(targetProvider.id, outcome, targetProvider.revision, protocol);
    } finally {
      if (live.current && cardTestEpoch.current === epoch) {
        setTestingId(null);
        setTestingProtocol(null);
      }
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

  const submitForm = async (mode: 'save_and_test' | 'save_only') => {
    if (locked.current || reconciling || writeBlockedByUnconfirmed || !secure || rows === null) return;
    setSubmitAttempted(true);

    if (!validation.valid) {
      if (validation.isDuplicateId) {
        scrollToForm();
        return;
      }
      const expand = customEditor ? Boolean(validation.errors.secondaryEndpoint) : validation.hasAdvancedError;
      if (expand) setAdvancedExpanded(true);
      const targetField = customEditor
        ? (['baseUrl', 'protocol', 'models', 'id', 'label', 'secondaryEndpoint', 'key', 'secretKeyRef'] as const)
            .find(name => validation.errors[name])
        : validation.firstErrorField;
      if (targetField) {
        pendingFocusFieldRef.current = expand && !advancedExpanded ? targetField : null;
        focusField(targetField);
      }
      return;
    }

    const intent = buildHubProviderPendingSaveIntent(form, mode);
    if (!intent || pendingLockForId(intent.id)) return;

    locked.current = true;
    const runEpoch = saveFlowEpoch.current + 1;
    saveFlowEpoch.current = runEpoch;
    revealSaveRef.current = runEpoch;
    cardTestEpoch.current += 1;
    setBusy(true);
    setActiveSubmitMode(mode);
    setNote(mode === 'save_and_test' ? 'hubProvider.saveAndTest.saving' : 'hubProvider.saving');
    setSaveTest({
      phase: 'saving',
      providerId: form.id,
      revision: form.revision,
      remoteRevision: null,
      conflictRemote: null,
      latencyMs: null,
      outcome: null,
    });

    controller.current?.abort();
    const ctrl = new AbortController();
    controller.current = ctrl;
    const captured: HubProviderForm = { ...form };
    const expectedRevision = captured.revision + 1;
    // Clear plaintext API key immediately on submit.
    setForm(f => ({ ...f, key: '' }));

    try {
      const saved = await saveHubProviderConfig(cfg, captured, ctrl.signal);
      if (!live.current || ctrl.signal.aborted || saveFlowEpoch.current !== runEpoch) return;

      if (!saved) {
        setPendingLock({
          scopeKey,
          intent,
          status: 'save_unconfirmed',
          remoteRevision: null,
          conflictRemote: null,
        });
        setNote('hubProvider.unconfirmed');
        setSaveTest({
          phase: 'save_unconfirmed',
          providerId: captured.id,
          revision: captured.revision,
          remoteRevision: null,
          conflictRemote: null,
          latencyMs: null,
          outcome: null,
        });
        return;
      }

      // Update catalog & form to the confirmed Hub revision.
      releasePendingLock(saved.id);
      setRows(old => [...(old ?? []).filter(p => p.id !== saved.id), saved]);
      setTestOutcomes(old => deleteHubProviderVersionCacheForId(old, scopeKey, saved.id));
      setDiscoveredModelsByVersion(old => deleteHubProviderVersionCacheForId(old, scopeKey, saved.id));
      const nextForm: HubProviderForm = {
        ...saved,
        models: saved.models.join(', '),
        key: '',
        ...(saved.secret_key_ref ? { secretKeyRef: saved.secret_key_ref } : {}),
      };
      setForm(nextForm);
      setEditBaseline({
        id: saved.id,
        revision: saved.revision,
        protocol: saved.protocol,
        baseUrl: saved.baseUrl,
        endpoints: saved.endpoints ? { ...saved.endpoints } : undefined,
        credentialPresent: saved.credential_present,
      });
      setCredentialBoundBaseUrl(saved.baseUrl);
      setCredentialClearedByEndpointChange(false);
      setSubmitAttempted(false);
      setTouchedFields({});
      resetDistribution();

      // A legacy Hub may only acknowledge the primary URL, even after a successful write.
      if (intent.endpoints && !saved.endpoints) {
        setNote('hubProvider.saveAndTest.savedPrimaryOnly');
        setSaveTest({
          ...IDLE_SAVE_TEST, phase: 'saved_primary_only',
          providerId: saved.id, revision: saved.revision, remoteRevision: saved.revision,
        });
        return;
      }

      if (mode === 'save_only') {
        setNote('hubProvider.saved');
        setSaveTest({
          phase: 'saved_only',
          providerId: saved.id,
          revision: saved.revision,
          remoteRevision: saved.revision,
          conflictRemote: null,
          latencyMs: null,
          outcome: null,
        });
        return;
      }

      if (!saved.enabled) {
        setNote('hubProvider.saveAndTest.savedDisabled');
        setSaveTest({
          phase: 'saved_disabled_no_test',
          providerId: saved.id,
          revision: saved.revision,
          remoteRevision: saved.revision,
          conflictRemote: null,
          latencyMs: null,
          outcome: null,
        });
        return;
      }

      if (!shouldTriggerPostSaveTest({
        mode,
        saved,
        expectedId: captured.id,
        expectedRevision,
        testCapability: hubTestCapability,
      })) {
        const degradedPhase = hubTestCapability === 'unsupported'
          ? 'test_unsupported'
          : hubTestCapability === 'forbidden'
            ? 'test_forbidden'
            : 'saved_only';
        setNote(
          degradedPhase === 'test_unsupported'
            ? 'hubProvider.saveAndTest.savedUnsupported'
            : degradedPhase === 'test_forbidden'
              ? 'hubProvider.saveAndTest.savedForbidden'
              : 'hubProvider.saved',
        );
        setSaveTest({
          phase: degradedPhase,
          providerId: saved.id,
          revision: saved.revision,
          remoteRevision: saved.revision,
          conflictRemote: null,
          latencyMs: null,
          outcome: null,
        });
        return;
      }

      // Serial step 2: exact confirmed revision -> run test ONCE and bind response strictly to saved.revision.
      setNote('hubProvider.saveAndTest.testing');
      setSaveTest({
        phase: 'testing',
        providerId: saved.id,
        revision: saved.revision,
        remoteRevision: null,
        conflictRemote: null,
        latencyMs: null,
        outcome: null,
      });
      const rawOutcome = await testHubProviderConfig(cfg, saved.id, ctrl.signal, saved.endpoints ? saved.protocol : undefined);
      if (!live.current || ctrl.signal.aborted || saveFlowEpoch.current !== runEpoch) return;
      const resolved = await resolveVersionBoundTestOutcome(saved.id, saved.revision, rawOutcome, ctrl, runEpoch);
      if (!resolved || !live.current || ctrl.signal.aborted || saveFlowEpoch.current !== runEpoch) return;
      setNote(
        resolved.phase === 'verified'
          ? (form.endpoints ? 'hubProvider.saveAndTest.verifiedPrimary' : 'hubProvider.saveAndTest.verified')
          : resolved.phase === 'test_failed'
            ? 'hubProvider.saveAndTest.testFailed'
            : resolved.phase === 'test_uncertain' || resolved.phase === 'test_revision_mismatch'
              ? 'hubProvider.saveAndTest.testUncertain'
              : resolved.phase === 'test_unsupported'
                ? 'hubProvider.saveAndTest.savedUnsupported'
                : 'hubProvider.saveAndTest.savedForbidden',
      );
      setSaveTest({
        phase: resolved.phase,
        providerId: saved.id,
        revision: saved.revision,
        remoteRevision: resolved.remoteRevision,
        conflictRemote: resolved.conflictRemote,
        latencyMs: resolved.latencyMs,
        outcome: resolved.outcome,
      });
    } finally {
      captured.key = '';
      locked.current = false;
      if (live.current) {
        setBusy(false);
        setActiveSubmitMode(null);
      }
    }
  };

  /** Retry connectivity test ONLY (0 writes + 1 test) on the already-saved provider revision. */
  const retryFormTest = async () => {
    const targetId = saveTest.providerId;
    const expectedRevision = saveTest.revision;
    if (!targetId || !expectedRevision || locked.current || reconciling || writeBlockedByUnconfirmed || pendingLockForId(targetId) || testingId || !secure) return;
    locked.current = true;
    const runEpoch = saveFlowEpoch.current + 1;
    saveFlowEpoch.current = runEpoch;
    revealSaveRef.current = runEpoch;
    cardTestEpoch.current += 1;
    setBusy(true);
    setActiveSubmitMode('save_and_test');
    setNote('hubProvider.saveAndTest.testing');
    setSaveTest(prev => ({ ...prev, phase: 'testing', outcome: null, remoteRevision: null, conflictRemote: null }));
    testingCtrl.current?.abort();
    const ctrl = new AbortController();
    testingCtrl.current = ctrl;
    try {
      const saved = rows?.find(row => row.id === targetId && row.revision === expectedRevision);
      const rawOutcome = await testHubProviderConfig(cfg, targetId, ctrl.signal, saved?.endpoints ? saved.protocol : undefined);
      if (!live.current || ctrl.signal.aborted || saveFlowEpoch.current !== runEpoch) return;
      const resolved = await resolveVersionBoundTestOutcome(targetId, expectedRevision, rawOutcome, ctrl, runEpoch);
      if (!resolved || !live.current || ctrl.signal.aborted || saveFlowEpoch.current !== runEpoch) return;
      setNote(
        resolved.phase === 'verified'
          ? (form.endpoints ? 'hubProvider.saveAndTest.verifiedPrimary' : 'hubProvider.saveAndTest.verified')
          : resolved.phase === 'test_failed'
            ? 'hubProvider.saveAndTest.testFailed'
            : resolved.phase === 'test_uncertain' || resolved.phase === 'test_revision_mismatch'
              ? 'hubProvider.saveAndTest.testUncertain'
              : resolved.phase === 'test_unsupported'
                ? 'hubProvider.saveAndTest.savedUnsupported'
                : 'hubProvider.saveAndTest.savedForbidden',
      );
      setSaveTest(prev => ({
        ...prev,
        phase: resolved.phase,
        remoteRevision: resolved.remoteRevision,
        conflictRemote: resolved.conflictRemote,
        latencyMs: resolved.latencyMs,
        outcome: resolved.outcome,
      }));
    } finally {
      locked.current = false;
      if (live.current) {
        setBusy(false);
        setActiveSubmitMode(null);
      }
    }
  };

  const distribute = async () => {
    if (locked.current || !provider || !canBind || !confirm || !targets.length) return;
    const selected = targets.filter(id => daemons?.some(d => d.daemon_node_id === id));
    if (!selected.length) return;
    locked.current = true;
    setBusy(true);
    setNote('hubProvider.syncing');
    setConfirm(false);
    const ctrl = new AbortController();
    controller.current = ctrl;
    try {
      for (let i = 0; i < selected.length && !ctrl.signal.aborted; i += 4) {
        await Promise.all(selected.slice(i, i + 4).map(async id => {
          const key = deliveryKey(provider, 'daemon', id);
          recordDelivery(key, delivery('sending'));
          const ok = await bindHubProviderConfig(cfg, provider, id, ctrl.signal).catch(() => false);
          if (live.current && !ctrl.signal.aborted) recordDelivery(key, delivery(ok ? 'bound' : 'unknown'));
        }));
      }
      if (live.current && !ctrl.signal.aborted) {
        setNote('hubProvider.distributionFinished');
        if (bindingsOutcome?.kind === 'ok') void refreshBindings(provider.id);
      }
    } finally {
      locked.current = false;
      if (live.current) setBusy(false);
    }
  };

  const deliverToOpenCode = async (target: HubNode, action: { kind: 'send' } | { kind: 'check'; request: string }) => {
    if (locked.current || v2Delivery.current || !provider) return;
    const key = deliveryKey(provider, 'opencode', target.node_id);
    if (action.kind === 'send') {
      if (!canApplyV2 || checkOpenCodeV2NodeVersion(target.version).blocked || receipts[key]?.pendingRequest) return;
    } else if (!action.request || receipts[key]?.pendingRequest !== action.request) return;

    const ctrl = new AbortController();
    v2Delivery.current = ctrl;
    setV2ApplyingId(key);
    const available = () => live.current && !ctrl.signal.aborted;
    try {
      let receipt: DeliveryReceipt;
      if (action.kind === 'check') {
        // A retry after a timeout must only query the original request.
        const result = await pollOpenCodeV2ProviderRequest<ApplyHubProviderResult>(cfg, target.node_id, action.request, { signal: ctrl.signal });
        receipt = checkedDelivery(provider.id, action.request, result);
      } else {
        recordDelivery(key, delivery('sending'));
        const result = await applyHubProviderToOpenCodeV2(cfg, target.node_id, { hubProviderId: provider.id }, {
          signal: ctrl.signal,
          onRequestId: () => { if (available()) recordDelivery(key, delivery('submitted')); },
        });
        receipt = openCodeDelivery(provider.id, result);
      }
      if (!available()) return;
      recordDelivery(key, receipt);
      // An older selection must not replace another provider's bindings or cancel its fetch.
      if (visibleVersion.current === selectedVersion && bindingsOutcome?.kind === 'ok'
        && (receipt.phase === 'restart' || receipt.phase === 'refresh')) void refreshBindings(provider.id);
    } catch {
      if (available()) recordDelivery(key, delivery('unknown', action.kind === 'check' ? action.request : undefined));
    } finally {
      if (v2Delivery.current === ctrl) {
        v2Delivery.current = null;
        if (live.current) setV2ApplyingId(null);
      }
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

  const focusRing = (key: string): Record<string, unknown> => (
    isWeb && focusedControl === key
      ? { outlineStyle: 'solid', outlineWidth: 2, outlineColor: colors.accent, outlineOffset: 2 }
      : {}
  );

  const button = (label: string, onPress: () => void, disabled = false, primary = false, testID?: string) => (
    <Pressable
      testID={testID}
      accessibilityLabel={t(label)}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onFocus={() => setFocusedControl(testID ?? label)}
      onBlur={() => setFocusedControl(cur => (cur === (testID ?? label) ? null : cur))}
      onPress={onPress}
      style={({ pressed }) => [
        buttonStyle(primary ? 'primary' : 'secondary'),
        { minHeight: 44, minWidth: 44 },
        pressed && !disabled
          ? { backgroundColor: primary ? palette.primaryPressedBg : palette.tonalPressedBg }
          : null,
        disabled && { opacity: 0.45 },
        focusRing(testID ?? label),
      ]}
    >
      {({ pressed }) => panelWidth < 550 && (label === 'hubProvider.back' || testID === 'hub-provider-refresh') ? (
        <Ionicons name={label === 'hubProvider.back' ? 'chevron-back' : 'refresh-outline'} size={19} color={colors.accent} />
      ) : (
        <Text
          style={[
            buttonTextStyle(primary ? 'primary' : 'secondary'),
            !primary && pressed && !disabled ? { color: palette.accentPressedText } : null,
          ]}
        >
          {t(label)}
        </Text>
      )}
    </Pressable>
  );

  const heading = (label: string) => (
    <Text style={{ color: colors.text, fontSize: type.title, fontWeight: '600', flexShrink: 1 }}>{t(label)}</Text>
  );

  const surfaceCardStyle = {
    backgroundColor: colors.card,
    borderRadius: radius.surface,
    padding: wide ? 20 : 16,
    gap: wide ? 16 : 12,
    minWidth: 0 as const,
  };

  const renderFieldError = (fieldKey: HubProviderFieldKey) => {
    const code = visibleErrors[fieldKey];
    if (!code) return null;
    return (
      <View
        testID={`hub-provider-field-error-${fieldKey}`}
        nativeID={`hub-provider-error-${fieldKey}`}
        accessibilityLiveRegion="polite"
        style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}
      >
        <Ionicons name="alert-circle" size={14} color={palette.errorText} style={{ marginTop: 2 }} />
        <Text style={{ color: palette.errorText, fontSize: 12, lineHeight: 17, fontWeight: '500', flex: 1 }}>
          {t(`hubProvider.error.${code}`)}
        </Text>
      </View>
    );
  };

  const saveTestDiag = saveTest.outcome?.kind === 'ok'
    ? formatProbeDiagnostic(
        saveTest.outcome.result.probe,
        t,
        saveTest.outcome.result.verification_message,
        saveTest.outcome.result.verification_latency_ms,
        saveTest.outcome.result.verification,
      )
    : null;

  // The form already announces this save. A second live region in the
  // header both repeats it and moves the form while the response arrives.
  const inlineSaveNote = saveTest.phase !== 'idle' && (
    note.startsWith('hubProvider.saveAndTest.') || note === 'hubProvider.saving' || note === 'hubProvider.saved'
    || (note === 'hubProvider.unconfirmed' && saveTest.phase === 'save_unconfirmed')
  );
  const editorOpen = !!(activePreset || form.revision || form.id || advancedExpanded || activePendingLock || submitAttempted);
  const shortPhone = winWidth < 600 && winHeight < 800;
  const compactPreset = editorOpen && (winWidth < 370 || shortPhone || (customEditor && winWidth < 600)) && !expandSmallPresets
    ? getHubProviderPreset(activePreset) : null;
  const shortTiles = editorOpen && (narrowPhone || (wide && panelWidth < 970));
  const inlineTiles = editorOpen && winWidth >= 370;
  const matchTarget = targetQuery.trim().toLowerCase();
  const visibleHosts = matchTarget
    ? daemons?.filter(d => [d.alias, d.hostname, d.daemon_node_id].some(name => name?.toLowerCase().includes(matchTarget)))
    : daemons;
  const hiddenTargets = matchTarget
    ? selectedDaemons.length - (visibleHosts?.filter(d => targets.includes(d.daemon_node_id)).length ?? 0)
    : 0;
  const presetPicker = (
    <>
      {/* Header row */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          {heading(form.revision ? 'hubProvider.editHeading' : 'hubProvider.presets')}
          <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>{t('hubProvider.ownerHint')}</Text>
        </View>
        {editorOpen ? <Pressable
          testID="hub-provider-new"
          accessibilityRole="button"
          accessibilityState={{ disabled: busy || reconciling || writeBlockedByUnconfirmed }}
          disabled={busy || reconciling || writeBlockedByUnconfirmed}
          onFocus={() => setFocusedControl('new-config')}
          onBlur={() => setFocusedControl(cur => (cur === 'new-config' ? null : cur))}
          onPress={() => startNewConfig()}
          style={({ pressed }) => ({
            minHeight: 44,
            minWidth: 44,
            paddingHorizontal: 12,
            borderRadius: radius.control,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: pressed ? colors.rowHover : colors.tonalBg,
            ...(busy || reconciling || writeBlockedByUnconfirmed ? { opacity: 0.45 } : null),
            ...focusRing('new-config'),
          })}
        >
          {({ pressed }) => (
            <Text style={{ color: pressed ? palette.accentPressedText : colors.accent, fontSize: 13, fontWeight: '600' }}>
              {t('hubProvider.new')}
            </Text>
          )}
        </Pressable> : null}
      </View>

      {compactPreset ? (
        <Pressable testID="hub-provider-change-preset" accessibilityRole="button"
          disabled={busy || reconciling || writeBlockedByUnconfirmed}
          onPress={() => setExpandSmallPresets(true)}
          style={({ pressed }) => ({
            flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 12,
            borderRadius: radius.control, backgroundColor: pressed ? colors.rowActive : colors.tonalBg,
          })}>
          <ProviderMark id={compactPreset.presetId} size={20} />
          <Text style={{ flex: 1, color: colors.text, fontSize: 14, fontWeight: '600' }}>{t(compactPreset.nameKey)}</Text>
          <Text style={{ color: colors.accent, fontSize: 13 }}>{t('hubProvider.changePreset')}</Text>
          <Ionicons name="chevron-down" size={15} color={colors.accent} />
        </Pressable>
      ) : (
        <View testID="hub-provider-presets" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {HUB_PROVIDER_PRESETS.map(preset => {
              const selected = activePreset === preset.presetId;
              const chipLabel = t(preset.nameKey);
              const focusKey = `preset-${preset.presetId}`;
              const presetDisabled = busy || reconciling || writeBlockedByUnconfirmed;
              return (
                <Pressable
                  key={preset.presetId}
                  testID={`hub-provider-preset-${preset.presetId}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected, disabled: presetDisabled }}
                  accessibilityLabel={chipLabel}
                  aria-pressed={selected}
                  disabled={presetDisabled}
                  onFocus={() => setFocusedControl(focusKey)}
                  onBlur={() => setFocusedControl(cur => (cur === focusKey ? null : cur))}
                  onPress={() => choosePreset(preset.presetId, chipLabel)}
                  style={({ pressed }) => ({
                    flexBasis: '31%',
                    flexGrow: 1,
                    minWidth: 44,
                    minHeight: inlineTiles ? 44 : wide ? 99 : 78,
                    paddingVertical: inlineTiles ? 5 : spacing.sm,
                    paddingHorizontal: 3,
                    borderRadius: radius.control,
                    flexDirection: inlineTiles ? 'row' : 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: inlineTiles ? 4 : 7,
                    backgroundColor: selected
                      ? (pressed ? palette.tonalPressedBg : colors.tonalBg)
                      : (pressed ? colors.rowActive : colors.card),
                    borderWidth: 1,
                    borderColor: selected ? colors.accent : colors.border,
                    ...(presetDisabled ? { opacity: 0.45 } : null),
                    ...focusRing(focusKey),
                  })}
                >
                  <View style={{ flexShrink: 0 }}>
                    <ProviderMark id={preset.presetId} size={inlineTiles ? (shortTiles ? 16 : 20) : wide ? 30 : 26} />
                  </View>
                  <Text style={{
                    color: selected ? colors.accent : colors.text,
                    fontWeight: selected ? '600' : '500', textAlign: 'center',
                    fontSize: shortTiles ? 12 : wide && !inlineTiles ? 14 : 13, flexShrink: 1,
                  }}>{preset.presetId === 'kimi' ? 'Kimi' : chipLabel}</Text>
                  {wide && !inlineTiles && panelWidth >= 1000 ? (
                    <Text style={{ color: colors.textSecondary, fontSize: 11, textAlign: 'center' }}>
                      {preset.presetId === 'custom' ? t('hubProvider.routes.custom')
                        : listHubProviderSupportedProtocols(preset).map(p => HUB_PROTOCOL_SHORT_LABELS[p]).join(' · ')}
                    </Text>
                  ) : null}
                  {selected && !shortTiles ? (
                    <Ionicons name="checkmark" size={14} color={colors.accent} />
                  ) : null}
                </Pressable>
              );
            })}
        </View>
      )}

      {/* Duplicate ID banner on create */}
      {editorOpen && duplicateExistingRow ? (
        <View
          testID="hub-provider-duplicate-banner"
          accessibilityLiveRegion="polite"
          style={{
            gap: 8,
            padding: 12,
            borderRadius: radius.control,
            backgroundColor: palette.warnSurface,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Ionicons name="alert-circle-outline" size={16} color={palette.warnText} />
            <Text style={{ color: palette.warnText, fontSize: 13, fontWeight: '600', flex: 1 }}>
              {t('hubProvider.duplicateTitle', { id: duplicateExistingRow.id })}
            </Text>
          </View>
          <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>
            {t('hubProvider.duplicateHint')}
          </Text>
          <View style={{ flexDirection: compactLayout ? 'column' : 'row', flexWrap: 'wrap', gap: 8 }}>
            <Pressable
              testID="hub-provider-duplicate-edit"
              accessibilityRole="button"
              accessibilityState={{ disabled: busy || reconciling || Boolean(pendingLockForId(duplicateExistingRow.id)) }}
              disabled={busy || reconciling || Boolean(pendingLockForId(duplicateExistingRow.id))}
              onFocus={() => setFocusedControl('duplicate-edit')}
              onBlur={() => setFocusedControl(cur => (cur === 'duplicate-edit' ? null : cur))}
              onPress={() => loadRowForEdit(duplicateExistingRow)}
              style={({ pressed }) => ({
                minHeight: 44,
                minWidth: 44,
                paddingHorizontal: 14,
                borderRadius: radius.control,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: pressed ? palette.primaryPressedBg : colors.accent,
                ...focusRing('duplicate-edit'),
              })}
            >
              <Text style={{ color: colors.onAccent, fontSize: 13, fontWeight: '600' }}>
                {t('hubProvider.duplicateEdit')}
              </Text>
            </Pressable>
            <Pressable
              testID="hub-provider-duplicate-rename"
              accessibilityRole="button"
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onFocus={() => setFocusedControl('duplicate-rename')}
              onBlur={() => setFocusedControl(cur => (cur === 'duplicate-rename' ? null : cur))}
              onPress={() => {
                setAdvancedExpanded(true);
                setTouchedFields(prev => ({ ...prev, id: true }));
                pendingFocusFieldRef.current = 'id';
                focusField('id');
              }}
              style={({ pressed }) => ({
                minHeight: 44,
                minWidth: 44,
                paddingHorizontal: 14,
                borderRadius: radius.control,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: pressed ? colors.rowActive : colors.card,
                borderWidth: 1,
                borderColor: colors.border,
                ...focusRing('duplicate-rename'),
              })}
            >
              <Text style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>
                {t('hubProvider.duplicateRename')}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </>
  );

  const credentialsAndSummary = (
    <>
      {/* Credential source segmented control (visual 36, hit target 44) */}
      <View style={{ gap: 8 }}>
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel={t('hubProvider.credentialSource')}
          testID="hub-provider-credential-segment"
          style={{
            flexDirection: 'row',
            backgroundColor: colors.inputBg,
            borderRadius: radius.control,
            paddingHorizontal: 4,
            gap: 4,
          }}
        >
          {(['key', 'reference'] as const).map(mode => {
            const selected = (secretPickerOpen ? 'reference' : credentialMode) === mode;
            const disabled = busy || (mode === 'reference' && !secretReferences);
            const focusKey = `credential-${mode}`;
            const labelText = compactLayout
              ? t(mode === 'key' ? 'hubProvider.newKeyCompact' : 'hubProvider.savedKeyCompact')
              : t(mode === 'key' ? 'hubProvider.newKey' : 'hubProvider.savedKey');
            return (
              <Pressable
                key={mode}
                testID={`hub-provider-credential-${mode}`}
                accessibilityRole="radio"
                accessibilityState={{ selected, disabled }}
                disabled={disabled}
                onFocus={() => setFocusedControl(focusKey)}
                onBlur={() => setFocusedControl(cur => (cur === focusKey ? null : cur))}
                onPress={() => {
                  // Selecting a reference is provisional until the user chooses a name.
                  if (mode === 'reference') {
                    setSecretPickerOpen(true);
                    return;
                  }
                  if (!selected) {
                    clearStaleFormTestFeedback();
                    setCredentialMode('key');
                    setForm(f => ({ ...f, key: '', secretKeyRef: undefined }));
                    setTouchedFields(prev => ({ ...prev, key: false, secretKeyRef: false }));
                  }
                  focusKeyAfterSelection();
                }}
                style={({ pressed }) => ({
                  flex: 1,
                  minHeight: 44,
                  minWidth: 44,
                  paddingVertical: 4,
                  justifyContent: 'center',
                  borderRadius: radius.control,
                  ...(disabled ? { opacity: 0.48 } : null),
                  ...focusRing(focusKey),
                  ...(pressed && !disabled && !selected ? { backgroundColor: colors.rowHover } : null),
                })}
              >
                {({ pressed }) => (
                  <View
                    style={{
                      minHeight: 36,
                      borderRadius: radius.item,
                      paddingHorizontal: 10,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: selected
                        ? (pressed ? colors.rowHover : colors.card)
                        : 'transparent',
                      ...(selected ? shadowOnly('raised') : null),
                    }}
                  >
                    <Text
                      numberOfLines={1}
                      style={{
                        color: selected ? colors.text : colors.textSecondary,
                        fontSize: 13,
                        fontWeight: selected ? '600' : '500',
                      }}
                    >
                      {labelText}
                    </Text>
                  </View>
                )}
              </Pressable>
            );
          })}
        </View>
        {!loading && !secretReferences ? (
          <Text testID="hub-provider-reference-upgrade" style={{ color: colors.textMuted, fontSize: 12, lineHeight: 17 }}>
            {t('hubProvider.referenceUpgrade')}
          </Text>
        ) : null}

        {/* Primary credential area: Key input OR in-place saved Hub key picker */}
        {credentialMode === 'key' && !secretPickerOpen ? (
          <View
            style={{ gap: 8 }}
            onLayout={e => { fieldYRef.current.key = e.nativeEvent.layout.y; }}
          >
            <Text nativeID="hub-provider-label-key" style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>
              {t('hubProvider.keyLabel')}
            </Text>
            <TextInput
              ref={(el: any) => { fieldRefs.current.key = el; }}
              testID="hub-provider-field-key"
              accessibilityLabel={t('hubProvider.keyLabel')}
              value={form.key}
              editable={!busy}
              onChangeText={value => field('key', value)}
              onFocus={() => setFocusedControl('field-key')}
              onBlur={() => {
                setFocusedControl(cur => (cur === 'field-key' ? null : cur));
                if (form.key) setTouchedFields(prev => ({ ...prev, key: true }));
              }}
              placeholder={t('hubProvider.keyPlaceholder')}
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry={true}
              {...(isWeb ? {
                'aria-invalid': Boolean(visibleErrors.key),
                'aria-describedby': visibleErrors.key ? 'hub-provider-error-key' : undefined,
              } as any : null)}
              style={{
                minHeight: 48,
                color: colors.text,
                fontSize: 16,
                lineHeight: 22,
                backgroundColor: colors.inputBg,
                borderWidth: 1,
                borderColor: visibleErrors.key
                  ? palette.errorText
                  : focusedControl === 'field-key'
                    ? (isWeb ? colors.border : colors.accent)
                    : colors.border,
                borderRadius: radius.control,
                paddingHorizontal: 14,
                paddingVertical: 12,
                ...focusRing('field-key'),
              }}
            />
            {showEndpointReauthNotice ? (
              <View
                testID="hub-provider-endpoint-reauth"
                accessibilityLiveRegion="polite"
                style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}
              >
                <Ionicons name="warning-outline" size={14} color={palette.warnText} style={{ marginTop: 2 }} />
                <Text style={{ color: palette.warnText, fontSize: 12, lineHeight: 17, fontWeight: '500', flex: 1 }}>
                  {t('hubProvider.endpointChangedHint')}
                </Text>
              </View>
            ) : visibleErrors.key ? (
              renderFieldError('key')
            ) : canKeepExistingCredential ? (
              <Text testID="hub-provider-keep-key-hint" style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>
                {t('hubProvider.keyKeepExistingHint')}
              </Text>
            ) : (
              <Text style={{ color: colors.textMuted, fontSize: 12, lineHeight: 17 }}>
                {t('hubProvider.keyPasteHint')}
              </Text>
            )}
          </View>
        ) : (
          <View
            style={{ gap: 8 }}
            testID="hub-provider-secret-picker"
            onLayout={e => { fieldYRef.current.secretKeyRef = e.nativeEvent.layout.y; }}
          >
            <HubProviderSecretPicker
              open={secretPickerOpen} names={secretNames} value={form.secretKeyRef}
              busy={busy || reconciling || writeBlockedByUnconfirmed} refreshing={refreshingSecrets}
              warnColor={palette.warnText}
              triggerRef={el => { fieldRefs.current.secretKeyRef = el; }}
              onRefresh={() => { if (!refreshingSecrets && !busy) void loadSecretNames(); }}
              onOpen={() => setSecretPickerOpen(true)}
              onClose={() => setSecretPickerOpen(false)}
              onChoose={name => {
                setSecretPickerOpen(false);
                if (credentialMode === 'reference' && form.secretKeyRef === name && !requireFreshCredential) return;
                clearStaleFormTestFeedback();
                setCredentialMode('reference');
                setForm(f => ({ ...f, secretKeyRef: name, key: '' }));
                setTouchedFields(prev => ({ ...prev, key: false, secretKeyRef: false }));
                setCredentialBoundBaseUrl(form.baseUrl.trim() || null);
                setCredentialClearedByEndpointChange(false);
              }}
            />
            {showEndpointReauthNotice ? (
              <View
                testID="hub-provider-endpoint-reauth"
                accessibilityLiveRegion="polite"
                style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}
              >
                <Ionicons name="warning-outline" size={14} color={palette.warnText} style={{ marginTop: 2 }} />
                <Text style={{ color: palette.warnText, fontSize: 12, lineHeight: 17, fontWeight: '500', flex: 1 }}>
                  {t('hubProvider.endpointChangedHint')}
                </Text>
              </View>
            ) : null}
            {renderFieldError('secretKeyRef')}
          </View>
        )}
      </View>

      {/* Real-time prefill / live configuration summary (13/18) + advisories */}
      <View style={{ gap: 6 }}>
        {(!customEditor || form.baseUrl.trim()) ? <Text
          testID="hub-provider-summary"
          style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 18 }}
        >
          {summary.text}
        </Text> : null}
        <HubProviderProtocolSummary protocols={summary.supportedProtocols} primary={form.protocol} stacked={panelWidth < 576} />
        {showMiniMaxProtocolHint ? (
          <Text testID="hub-provider-minimax-note" style={{ color: colors.textMuted, fontSize: 12, lineHeight: 17 }}>
            {t(providerHasDualOpenAiAndAnthropic(form) ? 'hubProvider.minimaxDualProtocolHint' : 'hubProvider.minimaxProtocolHint')}
          </Text>
        ) : null}
        {providerHttpWarning(form.baseUrl) ? (
          <View
            testID="hub-provider-endpoint-advisory"
            style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}
          >
            <Ionicons name="shield-outline" size={14} color={palette.warnText} style={{ marginTop: 2 }} />
            <Text style={{ color: palette.warnText, fontSize: 12, lineHeight: 17, flex: 1 }}>
              {t('providerManagement.httpEndpointWarning')}
            </Text>
          </View>
        ) : null}
      </View>
    </>
  );

  const advancedToggle = (
    <Pressable
      testID="hub-provider-advanced-toggle"
      accessibilityRole="button"
      accessibilityState={{ expanded: advancedExpanded }}
      onFocus={() => setFocusedControl('advanced-toggle')}
      onBlur={() => setFocusedControl(cur => (cur === 'advanced-toggle' ? null : cur))}
      onPress={toggleAdvanced}
      {...(isWeb ? {
        'aria-expanded': advancedExpanded,
        'aria-controls': 'hub-provider-advanced-panel',
        onKeyDown: (e: any) => {
          if (e?.key === ' ' || e?.key === 'Spacebar') {
            e.preventDefault?.();
            toggleAdvanced();
          }
        },
      } as any : null)}
      style={({ pressed }) => ({
        minHeight: 52,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderRadius: radius.control,
        backgroundColor: pressed ? colors.rowActive : colors.inputBg,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        ...focusRing('advanced-toggle'),
      })}
    >
      <View
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: compactLayout ? 'column' : 'row',
          flexWrap: 'wrap',
          alignItems: compactLayout ? 'flex-start' : 'center',
          columnGap: 10,
          rowGap: 2,
        }}
      >
        <Text style={{ color: colors.text, fontSize: 14, fontWeight: '600' }}>
          {t(customEditor ? 'hubProvider.customOther' : 'hubProvider.advancedTitle')}
        </Text>
        <Text
          testID="hub-provider-advanced-subtitle"
          style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 18, flexShrink: 1 }}
        >
          {customEditor ? t('hubProvider.customOptional') : advancedSubtitle}
        </Text>
      </View>
      <Ionicons
        name={advancedExpanded ? 'chevron-down' : 'chevron-forward'}
        size={18}
        color={colors.textSecondary}
      />
    </Pressable>
  );

  const canTest = testAvailability.canSaveAndTest;
  const stackActions = compactLayout || panelWidth <= 350;
  const saveBlockedHint = !secure ? t('providerManagement.insecure')
    : rows === null ? t(loading ? 'hubProvider.loading' : 'hubProvider.catalogRequired')
      : null;

  const saveAction = (mode: 'save_and_test' | 'save_only') => {
    const test = mode === 'save_and_test';
    const primary = test || !canTest;
    const working = busy && activeSubmitMode === mode;
    const muted = submitDisabled && !working;
    const ink = muted ? colors.textSecondary : primary ? colors.onAccent : colors.text;
    const control = test ? 'save-and-test' : 'save-only';
    const label = working
      ? t(test && saveTest.phase === 'testing' ? 'hubProvider.saveAndTest.testing' : 'hubProvider.saveAndTest.saving')
      : t(test ? 'hubProvider.saveAndTest' : canTest ? 'hubProvider.saveOnly' : 'hubProvider.save');
    return (
      <Pressable
        testID={test ? 'hub-provider-save-and-test' : 'hub-provider-save'}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: submitDisabled, busy: working }}
        disabled={submitDisabled}
        onFocus={() => setFocusedControl(control)}
        onBlur={() => setFocusedControl(cur => (cur === control ? null : cur))}
        onPress={() => void submitForm(mode)}
        style={({ pressed }) => ({
          ...(!stackActions && canTest ? { flex: primary ? 1.25 : 1 } : null),
          minHeight: 48,
          paddingVertical: 8,
          paddingHorizontal: 10,
          borderRadius: radius.control,
          borderWidth: 1,
          borderColor: primary ? 'transparent' : colors.border,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          backgroundColor: primary
            ? muted ? colors.subtleFill : pressed ? palette.primaryPressedBg : colors.accent
            : pressed && !submitDisabled ? colors.rowHover : colors.card,
          ...focusRing(control),
        })}
      >
        {working ? (
          <ActivityIndicator size="small" color={ink} />
        ) : (
          <Ionicons name={test ? 'pulse-outline' : 'cloud-upload-outline'} color={ink} size={18} />
        )}
        <Text style={{ flexShrink: 1, textAlign: 'center', color: ink, fontSize: 14, fontWeight: '600' }}>
          {label}
        </Text>
      </Pressable>
    );
  };

  const formCard = (
    <View
      testID="hub-provider-form-card"
      ref={formCardRef}
      collapsable={false}
      style={[
        surfaceCardStyle,
        wide ? { flex: 1.18, alignSelf: 'flex-start' } : { width: '100%' },
      ]}
    >
      {presetPicker}
      {editorOpen ? <>
      {!customEditor ? credentialsAndSummary : null}
      <View style={{ gap: 12 }}>
        {!customEditor ? advancedToggle : null}

        {/* A custom gateway has no preset values. Its connection fields are always visible. */}
        {customEditor || advancedExpanded ? (
          <View
            testID={customEditor ? 'hub-provider-custom-fields' : 'hub-provider-advanced-panel'}
            nativeID={customEditor ? 'hub-provider-custom-fields' : 'hub-provider-advanced-panel'}
            style={{ gap: 14, paddingTop: 4 }}
          >
            {(customEditor
              ? ['baseUrl', 'models', 'id', 'label'] as const
              : ['id', 'label', 'models', 'baseUrl'] as const
            ).map(name => {
              const fieldLabel = name === 'baseUrl'
                ? (customEditor ? t('hubProvider.customUrl') : t('hubProvider.primaryUrl', { protocol: HUB_PROTOCOL_LABELS[form.protocol] }))
                : t(`providerManagement.field.${name}`);
              const lockedId = name === 'id' && (form.revision > 0 || writeBlockedByUnconfirmed);
              const focusKey = `field-${name}`;
              const hasErr = Boolean(visibleErrors[name]);
              const protocolChoices = name === 'baseUrl' ? (
                <View style={{ gap: 8, marginTop: customEditor ? 6 : 0 }}>
                  <Text style={{ color: colors.textSecondary, fontSize: 13, fontWeight: '500' }}>
                    {t('hubProvider.protocol')}
                  </Text>
                  <View accessibilityRole="radiogroup" accessibilityLabel={t('hubProvider.protocol')}
                    style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {HUB_PROVIDER_PROTOCOLS.map(protocol => {
                      const selected = form.protocol === protocol;
                      const focusKey = `protocol-${protocol}`;
                      return (
                        <Pressable
                          key={protocol}
                          ref={protocol === 'openai-responses' ? ((el: any) => { fieldRefs.current.protocol = el; }) : undefined}
                          testID={`hub-provider-protocol-${protocol}`}
                          accessibilityLabel={HUB_PROTOCOL_LABELS[protocol]}
                          accessibilityRole="radio"
                          accessibilityState={{ selected, disabled: busy || reconciling || writeBlockedByUnconfirmed }}
                          aria-checked={selected}
                          disabled={busy || reconciling || writeBlockedByUnconfirmed}
                          onFocus={() => setFocusedControl(focusKey)}
                          onBlur={() => setFocusedControl(cur => (cur === focusKey ? null : cur))}
                          onPress={() => selectProtocol(protocol)}
                          style={({ pressed }) => ({
                            flexGrow: 1, flexBasis: narrowPhone ? '100%' : 224, justifyContent: 'center',
                            minHeight: 44,
                            paddingHorizontal: narrowPhone ? 5 : 12,
                            paddingVertical: 10,
                            borderRadius: radius.control,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: narrowPhone ? 4 : 8,
                            backgroundColor: selected
                              ? (pressed ? palette.tonalPressedBg : colors.tonalBg)
                              : (pressed ? colors.rowActive : colors.inputBg),
                            borderWidth: 1,
                            borderColor: selected ? colors.accent : colors.border,
                            ...focusRing(focusKey),
                          })}
                        >
                          {({ pressed }) => (
                            <>
                              <Ionicons
                                name={selected ? 'checkmark-circle' : 'ellipse-outline'}
                                size={18}
                                color={selected ? (pressed ? palette.accentPressedText : colors.accent) : colors.textSecondary}
                              />
                              <Text
                                style={{
                                  color: selected ? (pressed ? palette.accentPressedText : colors.accent) : colors.text,
                                  fontSize: 13,
                                  fontWeight: selected ? '600' : '500',
                                  flexShrink: 1,
                                }}
                              >
                                {HUB_PROTOCOL_LABELS[protocol]}
                              </Text>
                            </>
                          )}
                        </Pressable>
                      );
                    })}
                  </View>
                  {renderFieldError('protocol')}
                </View>
              ) : null;
              return (
                <View
                  key={name}
                  style={{ gap: 6 }}
                  onLayout={e => {
                    fieldYRef.current[name] = e.nativeEvent.layout.y;
                    if (name === 'baseUrl') fieldYRef.current.protocol = e.nativeEvent.layout.y;
                  }}
                >
                  {!customEditor ? protocolChoices : null}
                  <Text style={{ color: colors.textSecondary, fontSize: 13, fontWeight: '500' }}>
                    {fieldLabel}
                  </Text>
                  <TextInput
                    ref={(el: any) => { fieldRefs.current[name] = el; }}
                    testID={`hub-provider-field-${name}`}
                    accessibilityLabel={fieldLabel}
                    value={form[name]}
                    keyboardType={name === 'baseUrl' ? 'url' : 'default'}
                    placeholder={customEditor ? t('hubProvider.customExample.' + name) : undefined}
                    placeholderTextColor={colors.textMuted}
                    editable={!busy && !reconciling && !lockedId}
                    onChangeText={value => field(name, value)}
                    onFocus={() => setFocusedControl(focusKey)}
                    onBlur={() => {
                      setFocusedControl(cur => (cur === focusKey ? null : cur));
                      setTouchedFields(prev => ({ ...prev, [name]: true }));
                    }}
                    autoCapitalize="none"
                    autoCorrect={false}
                    {...(isWeb ? {
                      'aria-invalid': hasErr,
                      'aria-describedby': hasErr ? `hub-provider-error-${name}` : undefined,
                    } as any : null)}
                    style={{
                      minHeight: 44,
                      color: lockedId ? colors.textSecondary : colors.text,
                      fontSize: 14,
                      lineHeight: 20,
                      backgroundColor: colors.inputBg,
                      borderWidth: 1,
                      borderColor: hasErr
                        ? palette.errorText
                        : focusedControl === focusKey
                          ? (isWeb ? colors.border : colors.accent)
                          : colors.border,
                      borderRadius: radius.control,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                      ...(lockedId ? { opacity: 0.72 } : null),
                      ...focusRing(focusKey),
                    }}
                  />
                  {renderFieldError(name)}
                  {customEditor ? protocolChoices : null}
                  {name === 'models' && formDiscoveredModels.length > 0 ? (
                    <View testID="hub-provider-discovered-models" style={{ gap: 8, paddingTop: 2 }}>
                      <Text style={{ color: colors.textMuted, fontSize: 12 }}>{t('hubProvider.discoveredModelsTitle')}</Text>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        {formDiscoveredModels.slice(0, 40).map(modelId => {
                          const included = formModelsList.includes(modelId);
                          const mFocusKey = `discovered-${modelId}`;
                          return (
                            <Pressable
                              key={modelId}
                              testID={`hub-provider-discovered-model-${modelId}`}
                              accessibilityRole="checkbox"
                              accessibilityState={{ checked: included, disabled: busy || reconciling || writeBlockedByUnconfirmed }} aria-checked={included}
                              disabled={busy || reconciling || writeBlockedByUnconfirmed}
                              onFocus={() => setFocusedControl(mFocusKey)}
                              onBlur={() => setFocusedControl(cur => (cur === mFocusKey ? null : cur))}
                              onPress={() => toggleFormDiscoveredModel(modelId)}
                              style={({ pressed }) => ({
                                minHeight: 44,
                                minWidth: 44,
                                paddingHorizontal: 12,
                                paddingVertical: 10,
                                borderRadius: radius.pill,
                                flexDirection: 'row',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 4,
                                backgroundColor: included
                                  ? (pressed ? palette.tonalPressedBg : colors.tonalBg)
                                  : (pressed ? colors.rowActive : colors.inputBg),
                                borderWidth: 1,
                                borderColor: included ? colors.accent : colors.border,
                                ...(busy || reconciling || writeBlockedByUnconfirmed ? { opacity: 0.45 } : null),
                                ...focusRing(mFocusKey),
                              })}
                            >
                              {({ pressed }) => (
                                <Text
                                  style={{
                                    color: included ? (pressed ? palette.accentPressedText : colors.accent) : colors.text,
                                    fontSize: 12,
                                    fontWeight: included ? '600' : '500',
                                  }}
                                >
                                  {included ? '✓ ' : '+ '}{modelId}
                                </Text>
                              )}
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  ) : null}
                </View>
              );
            })}

            {customEditor ? advancedToggle : null}
            {advancedExpanded ? (
              <View style={{ gap: 12 }}
                testID={customEditor ? 'hub-provider-advanced-panel' : undefined}
                nativeID={customEditor ? 'hub-provider-advanced-panel' : undefined}>
                {/* Each optional API keeps its own address as the primary protocol changes. */}
                <View
                  testID="hub-provider-secondary-endpoints"
                  style={{ gap: 6 }}
                  onLayout={e => { fieldYRef.current.secondaryEndpoint = e.nativeEvent.layout.y; }}
                >
                  {secondaryProtocols.map(protocol => {
                    const focusKey = 'secondary-' + protocol;
                    const showError = protocol === invalidSecondary && !!visibleErrors.secondaryEndpoint;
                    return (
                      <View key={protocol} style={{ gap: 6, marginBottom: 6 }}>
                        <Text style={{ color: colors.textSecondary, fontSize: 13, fontWeight: '500' }}>
                          {t('hubProvider.secondaryEndpoint.label', { protocol: HUB_PROTOCOL_LABELS[protocol] })}
                        </Text>
                        <TextInput
                          ref={protocol === (invalidSecondary ?? companion) ? (el: any) => { fieldRefs.current.secondaryEndpoint = el; } : undefined}
                          testID={protocol === companion ? 'hub-provider-field-secondary-endpoint' : 'hub-provider-field-other-endpoint'}
                          accessibilityLabel={t('hubProvider.secondaryEndpoint.label', { protocol: HUB_PROTOCOL_LABELS[protocol] })}
                          value={form.endpoints?.[protocol] ?? ''}
                          placeholder={t('hubProvider.secondaryEndpoint.placeholder')}
                          placeholderTextColor={colors.textMuted}
                          editable={!busy && !reconciling && !writeBlockedByUnconfirmed}
                          onChangeText={text => updateSecondaryEndpoint(protocol, text)}
                          onFocus={() => setFocusedControl(focusKey)}
                          onBlur={() => {
                            setFocusedControl(cur => (cur === focusKey ? null : cur));
                            setTouchedFields(prev => ({ ...prev, secondaryEndpoint: true }));
                          }}
                          autoCapitalize="none"
                          autoCorrect={false}
                          {...(isWeb ? {
                            'aria-invalid': Boolean(showError),
                            'aria-describedby': showError ? 'hub-provider-error-secondaryEndpoint' : undefined,
                          } as any : null)}
                          style={{
                            minHeight: 44,
                            color: colors.text,
                            fontSize: 14,
                            lineHeight: 20,
                            backgroundColor: colors.inputBg,
                            borderWidth: 1,
                            borderColor: showError
                              ? palette.errorText
                              : focusedControl === focusKey
                                ? (isWeb ? colors.border : colors.accent)
                                : colors.border,
                            borderRadius: radius.control,
                            paddingHorizontal: 12,
                            paddingVertical: 10,
                            ...focusRing(focusKey),
                          }}
                        />
                      </View>
                    );
                  })}
                  <Text style={{ color: colors.textMuted, fontSize: 12, lineHeight: 17 }}>
                    {t('hubProvider.secondaryEndpoint.hint')}
                  </Text>
                  {renderFieldError('secondaryEndpoint')}
                </View>

                {/* Enabled toggle */}
                <Pressable
                  testID="hub-provider-field-enabled"
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: form.enabled, disabled: busy }} aria-checked={form.enabled}
                  disabled={busy}
                  onFocus={() => setFocusedControl('field-enabled')}
                  onBlur={() => setFocusedControl(cur => (cur === 'field-enabled' ? null : cur))}
                  onPress={() => {
                    clearStaleFormTestFeedback();
                    setForm(f => ({ ...f, enabled: !f.enabled }));
                  }}
                  style={({ pressed }) => ({
                    minHeight: 44,
                    paddingHorizontal: 10,
                    paddingVertical: 10,
                    borderRadius: radius.control,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    backgroundColor: pressed ? colors.rowHover : 'transparent',
                    ...focusRing('field-enabled'),
                  })}
                >
                  <Ionicons
                    name={form.enabled ? 'checkbox' : 'square-outline'}
                    size={20}
                    color={form.enabled ? colors.accent : colors.textSecondary}
                  />
                  <Text style={{ color: colors.text, fontSize: 14, fontWeight: '500' }}>
                    {t('providerManagement.enable')}
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
      {customEditor ? credentialsAndSummary : null}

      <View ref={saveActionsRef} collapsable={false} style={{ gap: 10 }}>
        <View style={{
          flexDirection: stackActions || !canTest ? 'column' : 'row',
          alignSelf: 'flex-end',
          width: '100%',
          maxWidth: canTest || panelWidth < 550 ? 440 : 240,
          gap: 10,
        }}>
          {canTest && saveAction('save_and_test')}
          {saveAction('save_only')}
        </View>
        {saveBlockedHint ? (
          <View testID="hub-provider-save-blocked" style={{ flexDirection: 'row', gap: 6, alignItems: 'flex-start' }}>
            <Ionicons name="information-circle-outline" size={16} color={colors.textSecondary} />
            <Text style={{ flex: 1, color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>
              {saveBlockedHint}
            </Text>
          </View>
        ) : null}
        {!canTest && testAvailability.unavailableReasonKey ? (
          <Text
            testID="hub-provider-test-unavailable-reason"
            style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}
          >
            {t(testAvailability.unavailableReasonKey)}
          </Text>
        ) : null}

        {/* Inline Save-and-Test progress & result area */}
        {(() => {
          const displayedSaveTest: SaveTestState = activePendingLock
            && saveTest.phase !== 'save_unconfirmed'
            && saveTest.phase !== 'reconciled_conflict'
            ? {
                phase: activePendingLock.status,
                providerId: activePendingLock.intent.id,
                revision: activePendingLock.intent.baseRevision,
                remoteRevision: activePendingLock.remoteRevision,
                conflictRemote: activePendingLock.conflictRemote,
                latencyMs: null,
                outcome: null,
              }
            : saveTest;
          if (displayedSaveTest.phase === 'idle') return null;
          const isOkPhase = displayedSaveTest.phase === 'verified'
            || displayedSaveTest.phase === 'saved_only'
            || displayedSaveTest.phase === 'saved_disabled_no_test'
            || displayedSaveTest.phase === 'reconciled_committed';
          const isErrorPhase = displayedSaveTest.phase === 'test_failed'
            || displayedSaveTest.phase === 'save_unconfirmed'
            || displayedSaveTest.phase === 'reconciled_conflict';
          const isWarnPhase = displayedSaveTest.phase === 'saved_primary_only'
            || displayedSaveTest.phase === 'test_uncertain'
            || displayedSaveTest.phase === 'test_revision_mismatch'
            || displayedSaveTest.phase === 'test_unsupported'
            || displayedSaveTest.phase === 'test_forbidden'
            || displayedSaveTest.phase === 'reconciled_not_committed';
          const phaseSurface = isOkPhase
            ? palette.okSurface
            : isErrorPhase
              ? palette.errorSurface
              : isWarnPhase
                ? palette.warnSurface
                : colors.inputBg;
          const phaseFg = isOkPhase
            ? palette.okText
            : isErrorPhase
              ? palette.errorText
              : isWarnPhase
                ? palette.warnText
                : colors.text;
          const phaseTitle = displayedSaveTest.phase === 'saved_primary_only'
            ? t('hubProvider.saveAndTest.savedPrimaryOnly')
            : displayedSaveTest.phase === 'saving'
            ? t('hubProvider.saveAndTest.saving')
            : displayedSaveTest.phase === 'testing'
              ? t('hubProvider.saveAndTest.testing')
              : displayedSaveTest.phase === 'saved_only'
                ? t('hubProvider.saved')
                : displayedSaveTest.phase === 'saved_disabled_no_test'
                  ? t('hubProvider.saveAndTest.savedDisabled')
                  : displayedSaveTest.phase === 'reconciled_committed'
                    ? t('hubProvider.saveAndTest.reconciledCommitted', { revision: displayedSaveTest.revision ?? 1 })
                    : displayedSaveTest.phase === 'reconciled_not_committed'
                      ? (displayedSaveTest.remoteRevision !== null
                        ? t('hubProvider.saveAndTest.reconciledNotCommitted', { revision: displayedSaveTest.remoteRevision })
                        : t('hubProvider.saveAndTest.reconciledNotCommittedNew'))
                      : displayedSaveTest.phase === 'reconciled_conflict'
                        ? (displayedSaveTest.remoteRevision !== null
                          ? t('hubProvider.saveAndTest.reconciledConflict', { revision: displayedSaveTest.remoteRevision })
                          : t('hubProvider.saveAndTest.reconciledConflictRemoved'))
                        : displayedSaveTest.phase === 'verified'
                          ? (displayedSaveTest.latencyMs !== null
                            ? t('hubProvider.saveAndTest.verifiedWithLatency', { ms: displayedSaveTest.latencyMs })
                            : t('hubProvider.saveAndTest.verified'))
                          : displayedSaveTest.phase === 'test_failed'
                            ? t('hubProvider.saveAndTest.testFailed')
                            : displayedSaveTest.phase === 'test_revision_mismatch'
                              ? t('hubProvider.saveAndTest.revisionMismatch', {
                                  remote: displayedSaveTest.remoteRevision ?? '?',
                                  expected: displayedSaveTest.revision ?? '?',
                                })
                              : displayedSaveTest.phase === 'test_uncertain'
                                ? t('hubProvider.saveAndTest.testUncertain')
                                : displayedSaveTest.phase === 'test_unsupported'
                                  ? t('hubProvider.saveAndTest.savedUnsupported')
                                  : displayedSaveTest.phase === 'test_forbidden'
                                    ? t('hubProvider.saveAndTest.savedForbidden')
                                    : t('hubProvider.saveAndTest.saveUnconfirmed');
          // Only a returned, revision-bound probe can tell us which provider timed out.
          const timeoutProbe = displayedSaveTest === saveTest && displayedSaveTest.phase === 'test_uncertain'
            && displayedSaveTest.outcome?.kind === 'ok' && displayedSaveTest.outcome.result.probe.reason === 'timeout'
            ? displayedSaveTest.outcome.result.probe : null;
          const canRetryTest = Boolean(
            displayedSaveTest.providerId
            && displayedSaveTest.revision
            && !writeBlockedByUnconfirmed
            && (
              displayedSaveTest.phase === 'test_failed'
              || displayedSaveTest.phase === 'test_uncertain'
              || (displayedSaveTest.phase === 'reconciled_committed' && testAvailability.canSaveAndTest)
            ),
          );
          return (
            <View
              ref={saveStatusRef}
              collapsable={false}
              testID="hub-provider-save-test-status"
              accessibilityLiveRegion="polite"
              style={{
                gap: 8,
                padding: 12,
                borderRadius: radius.control,
                backgroundColor: phaseSurface,
              }}
            >
              {timeoutProbe ? (
                <View testID="hub-provider-saved-before-timeout" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Ionicons name="checkmark-circle" size={16} color={palette.okText} />
                  <Text style={{ color: palette.okText, fontSize: 13, fontWeight: '500', flex: 1 }}>
                    {t('hubProvider.confirmedSave')}
                  </Text>
                </View>
              ) : null}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                {displayedSaveTest.phase === 'saving' || displayedSaveTest.phase === 'testing' || reconciling ? (
                  <ActivityIndicator size="small" color={colors.accent} />
                ) : (
                  <Ionicons
                    name={isOkPhase ? 'checkmark-circle' : isErrorPhase ? 'close-circle' : 'time-outline'}
                    size={16}
                    color={phaseFg}
                  />
                )}
                <Text
                  style={{
                    flex: 1,
                    fontSize: 13,
                    lineHeight: 18,
                    fontWeight: '600',
                    color: phaseFg,
                  }}
                >
                  {reconciling ? t('hubProvider.saveAndTest.reconciling')
                    : timeoutProbe ? t('hubProvider.probeTimeout', { protocol: HUB_PROTOCOL_LABELS[timeoutProbe.protocol ?? form.protocol] })
                    : phaseTitle}
                </Text>
              </View>
              {displayedSaveTest.phase === 'verified' && form.endpoints ? (
                <Text testID="hub-provider-tested-protocol" style={{ fontSize: 13, color: phaseFg }}>
                  {t('hubProvider.saveAndTest.testedProtocol', { protocol: HUB_PROTOCOL_LABELS[form.protocol] })}
                </Text>
              ) : null}
              {saveTestDiag && displayedSaveTest === saveTest ? (
                <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>
                  {timeoutProbe ? t('hubProvider.probeRetryHint') : saveTestDiag.advice}
                </Text>
              ) : displayedSaveTest.phase === 'test_uncertain' ? (
                <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>
                  {displayedSaveTest.outcome === null ? t('hubProvider.saveAndTest.revisionMissing') : t('hubProvider.testError')}
                </Text>
              ) : null}
              {canRetryTest ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <Pressable
                    testID="hub-provider-retry-test"
                    accessibilityRole="button"
                    accessibilityState={{ disabled: busy || reconciling || Boolean(testingId) || !secure }}
                    disabled={busy || reconciling || Boolean(testingId) || !secure}
                    onFocus={() => setFocusedControl('retry-test')}
                    onBlur={() => setFocusedControl(cur => (cur === 'retry-test' ? null : cur))}
                    onPress={() => void retryFormTest()}
                    style={({ pressed }) => ({
                      minHeight: 44,
                      minWidth: 44,
                      paddingHorizontal: 14,
                      borderRadius: radius.control,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 6,
                      backgroundColor: pressed ? colors.rowActive : colors.card,
                      borderWidth: 1,
                      borderColor: colors.border,
                      ...focusRing('retry-test'),
                    })}
                  >
                    <Ionicons name="refresh" size={14} color={colors.accent} />
                    <Text style={{ color: colors.accent, fontSize: 13, fontWeight: '600' }}>
                      {displayedSaveTest.phase === 'reconciled_committed' ? t('hubProvider.test') : t('hubProvider.retryTest')}
                    </Text>
                  </Pressable>
                </View>
              ) : null}
              {displayedSaveTest.phase === 'save_unconfirmed' || displayedSaveTest.phase === 'reconciled_conflict' || displayedSaveTest.phase === 'test_revision_mismatch' ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {displayedSaveTest.conflictRemote ? (
                    <Pressable
                      testID="hub-provider-load-remote-conflict"
                      accessibilityRole="button"
                      accessibilityState={{ disabled: busy || reconciling }}
                      disabled={busy || reconciling}
                      onFocus={() => setFocusedControl('load-remote-conflict')}
                      onBlur={() => setFocusedControl(cur => (cur === 'load-remote-conflict' ? null : cur))}
                      onPress={() => {
                        if (displayedSaveTest.conflictRemote) {
                          loadRowForEdit(displayedSaveTest.conflictRemote, { releaseUnconfirmedConflict: true });
                        }
                      }}
                      style={({ pressed }) => ({
                        minHeight: 44,
                        minWidth: 44,
                        paddingHorizontal: 14,
                        borderRadius: radius.control,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: pressed ? palette.primaryPressedBg : colors.accent,
                        ...focusRing('load-remote-conflict'),
                      })}
                    >
                      <Text style={{ color: colors.onAccent, fontSize: 13, fontWeight: '600' }}>
                        {t('hubProvider.saveAndTest.loadRemoteVersion')}
                      </Text>
                    </Pressable>
                  ) : null}
                  {displayedSaveTest.phase === 'save_unconfirmed' || displayedSaveTest.phase === 'test_revision_mismatch' ? (
                    <Pressable
                      testID="hub-provider-unconfirmed-refresh"
                      accessibilityRole="button"
                      accessibilityState={{ disabled: busy || reconciling }}
                      disabled={busy || reconciling}
                      onFocus={() => setFocusedControl('unconfirmed-refresh')}
                      onBlur={() => setFocusedControl(cur => (cur === 'unconfirmed-refresh' ? null : cur))}
                      onPress={() => {
                        if (activePendingLock) {
                          void reconcileUnconfirmedSave(activePendingLock.intent);
                        } else {
                          void load();
                        }
                      }}
                      style={({ pressed }) => ({
                        minHeight: 44,
                        minWidth: 44,
                        paddingHorizontal: 14,
                        borderRadius: radius.control,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: pressed ? colors.rowActive : colors.card,
                        borderWidth: 1,
                        borderColor: colors.border,
                        ...focusRing('unconfirmed-refresh'),
                      })}
                    >
                      <Text style={{ color: colors.accent, fontSize: 13, fontWeight: '600' }}>
                        {t('hubProvider.saveAndTest.reconcileRefresh')}
                      </Text>
                    </Pressable>
                  ) : null}
                  {writeBlockedByUnconfirmed ? (
                    <Pressable
                      testID="hub-provider-unconfirmed-discard"
                      accessibilityRole="button"
                      accessibilityState={{ disabled: busy || reconciling }}
                      disabled={busy || reconciling}
                      onFocus={() => setFocusedControl('unconfirmed-discard')}
                      onBlur={() => setFocusedControl(cur => (cur === 'unconfirmed-discard' ? null : cur))}
                      onPress={() => {
                        if (activePendingLock?.status === 'reconciled_conflict' && activePendingLock.conflictRemote === null) {
                          startNewConfig({ releaseRemovedLockId: activePendingLock.intent.id });
                        } else {
                          startNewConfig();
                        }
                      }}
                      style={({ pressed }) => ({
                        minHeight: 44,
                        minWidth: 44,
                        paddingHorizontal: 14,
                        borderRadius: radius.control,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: pressed ? colors.rowActive : colors.card,
                        borderWidth: 1,
                        borderColor: colors.border,
                        ...focusRing('unconfirmed-discard'),
                      })}
                    >
                      <Text style={{ color: colors.text, fontSize: 13, fontWeight: '500' }}>
                        {t('hubProvider.saveAndTest.discardDraft')}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
            </View>
          );
        })()}
      </View>
      </> : (
        <View testID="hub-provider-first-step" style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <Ionicons name="key-outline" size={16} color={colors.textSecondary} />
          <Text style={{ flex: 1, color: colors.textSecondary, fontSize: 13, lineHeight: 19 }}>{t('hubProvider.setupHint')}</Text>
        </View>
      )}
    </View>
  );

  const managementColumn = (
    <View style={{ flex: 1, minWidth: 0, gap: 16 }}>
      {!provider && !previewTargets && (rows?.length === 0 || (editorOpen && (wide || !form.revision))) ? (
        <View style={surfaceCardStyle}>
          <HubProviderRoutes draft={editorOpen ? form : null} />
        </View>
      ) : null}
      <View testID="hub-provider-catalog" style={surfaceCardStyle}>
        <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}>
          <Ionicons name="layers-outline" color={colors.accent} size={18} />
          {heading('hubProvider.catalog')}
          {rows && <Text style={{ color: colors.textSecondary, fontSize: type.small }}>{rows.length}</Text>}
        </View>
        {loading ? (
          <View testID="hub-provider-catalog-loading" accessibilityLiveRegion="polite"
            style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <ActivityIndicator size="small" color={colors.accent} />
            <Text style={{ color: colors.textSecondary, flex: 1, fontSize: 13 }}>{t('hubProvider.loading')}</Text>
          </View>
        ) : rows === null ? (
          <View testID="hub-provider-catalog-error" style={{ alignItems: 'flex-start', gap: spacing.sm }}>
            <Text style={{ color: palette.errorText, fontSize: 13 }}>{t('hubProvider.catalogRequired')}</Text>
            {button('providerManagement.refresh', () => void load(), busy || reconciling, false, 'hub-provider-retry-catalog')}
          </View>
        ) : rows.length === 0 ? (
          <Text testID="hub-provider-empty-catalog" style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 19 }}>
            {t('hubProvider.empty')}
          </Text>
        ) : null}
        {rows?.map(p => {
          const badge = verificationBadgeInfo(p);
          const badgeColor = badge.status === 'verified' ? palette.okText : badge.status === 'failed' ? palette.errorText : colors.textMuted;
          const badgeText = badge.status === 'verified'
            ? (badge.latencyMs !== null
              ? t('hubProvider.verification.verifiedWithLatency', { ms: badge.latencyMs })
              : t('hubProvider.verification.verified'))
            : badge.status === 'failed'
              ? t('hubProvider.verification.failed')
              : t('hubProvider.verification.not_checked');
          const rowUnconfirmedLocked = Boolean(pendingLockForId(p.id));
          const cardVersionKey = hubProviderVersionCacheKey(scopeKey, p.id, p.revision);
          const probes = cardVersionKey ? testOutcomes[cardVersionKey] : undefined;
          const liveTest = testingId === p.id ? undefined : probes?.latest;
          const cardDiscoveredModels = cardVersionKey ? (discoveredModelsByVersion[cardVersionKey] ?? []) : [];
          const isTesting = testingId === p.id;
          const availableProtocols = listHubProviderSupportedProtocols(p);
          const multi = availableProtocols.length > 1;
          const verifiedCount = availableProtocols.filter(key => probes?.byProtocol[key] === 'verified').length;
          const total = availableProtocols.length;
          const showCount = multi && !!probes;
          const testedProtocol = liveTest?.kind === 'ok' ? liveTest.result.probe.protocol : undefined;
          const testDisabled = busy || reconciling || Boolean(testingId) || !secure || rowUnconfirmedLocked;
          const hubTimeout = liveTest?.kind === 'ok'
            ? liveTest.result.probe.reason === 'timeout'
            : badge.status === 'failed' && /timed?\s*out|timeout|超时/i.test(badge.message ?? '');
          const statusColor = isTesting ? colors.accent
            : showCount ? (verifiedCount === total ? palette.okText : colors.textSecondary)
              : hubTimeout ? palette.warnText : badgeColor;
          const liveDiag = liveTest?.kind === 'ok'
            ? formatProbeDiagnostic(
                liveTest.result.probe,
                t,
                liveTest.result.verification_message,
                liveTest.result.verification_latency_ms,
                liveTest.result.verification,
              )
            : null;
          return (
            <View
              key={p.id}
              testID={`hub-provider-row-${p.id}`}
              style={{
                gap: spacing.sm,
                padding: spacing.md,
                borderRadius: radius.control,
                backgroundColor: chosen === p.id ? colors.tonalBg : colors.inputBg,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.xs }}>
                <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <ProviderMark id={detectHubProviderPresetId(p) ?? 'custom'} size={21} />
                  <Text numberOfLines={2} style={{ color: colors.text, fontWeight: '600', flexShrink: 1 }}>{p.label}</Text>
                </View>
                <View
                  testID={`hub-provider-verification-${p.id}`}
                  style={{
                    paddingHorizontal: spacing.sm,
                    paddingVertical: 3,
                    borderRadius: radius.pill,
                    borderWidth: 1,
                    borderColor: statusColor,
                    backgroundColor: colors.card,
                  }}
                >
                  <Text style={{ color: statusColor, fontSize: 11, fontWeight: '600' }}>
                    {isTesting ? t('hubProvider.network.hubTesting') : t('hubProvider.network.hubOrigin', {
                      result: showCount ? t('hubProvider.card.verifiedCount', { count: verifiedCount, total })
                        : (hubTimeout ? t('hubProvider.network.timedOut') : badgeText) + (multi && badge.status !== 'not_checked' ? ' · ' + t('hubProvider.card.lastTest') : ''),
                    })}
                  </Text>
                </View>
              </View>
              {multi ? (
                <View testID={`hub-provider-protocols-${p.id}`} style={{ gap: 6 }}>
                  <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>
                    {t(isTesting ? 'hubProvider.network.hubTesting' : 'hubProvider.testByProtocol')}
                  </Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {availableProtocols.map(protocol => {
                      const key = protocol === p.protocol ? `hub-provider-test-${p.id}` : `hub-provider-probe-${p.id}-${protocol}`;
                      const result = probes?.byProtocol[protocol];
                      const pending = isTesting && testingProtocol === protocol;
                      const icon = result === 'verified' ? 'checkmark-circle-outline'
                        : result === 'failed' ? 'alert-circle-outline' : 'play-outline';
                      const tint = result === 'verified' ? palette.okText : result === 'failed' ? palette.errorText : colors.accent;
                      const status = pending ? t('hubProvider.testing') : result === 'verified' ? t('hubProvider.verification.verified')
                        : result === 'failed' ? t('hubProvider.verification.failed') : t('hubProvider.verification.not_checked');
                      return (
                        <Pressable key={protocol} testID={key} accessibilityRole="button"
                          accessibilityLabel={t('hubProvider.testNamed', { protocol: HUB_PROTOCOL_LABELS[protocol] }) + ' · ' + status}
                          accessibilityState={{ disabled: testDisabled, busy: pending }} disabled={testDisabled}
                          onFocus={() => setFocusedControl(key)}
                          onBlur={() => setFocusedControl(cur => cur === key ? null : cur)}
                          onPress={() => void runConnectivityTest(p, protocol)}
                          style={({ pressed }) => ({
                            minHeight: 44, paddingHorizontal: 6, gap: 6,
                            flexDirection: 'row', flexGrow: 1, flexBasis: narrowPhone ? '100%' : 210, minWidth: 44,
                            alignItems: 'center', justifyContent: 'center', borderRadius: radius.control,
                            backgroundColor: pressed ? colors.rowActive : colors.card, opacity: testDisabled && !pending ? 0.7 : 1,
                            ...focusRing(key),
                          })}>
                          {pending ? <ActivityIndicator color={colors.accent} size="small" />
                            : <Ionicons name={icon} size={15} color={tint} />}
                          <Text style={{ color: tint, fontWeight: '500', fontSize: 12, flexShrink: 1 }}>{HUB_PROTOCOL_LABELS[protocol]}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : (
                <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{HUB_PROTOCOL_LABELS[p.protocol]}</Text>
              )}
              <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>
                {p.models.length} {t('hubProvider.models')} · {badge.status === 'not_checked'
                  ? t('hubProvider.source', { revision: p.revision })
                  : t('hubProvider.sourceRevision', { revision: p.revision })}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                {button('hubProvider.edit', () => loadRowForEdit(p), busy || reconciling || rowUnconfirmedLocked, false, `hub-provider-edit-${p.id}`)}
                {button(chosen === p.id ? 'hubProvider.distributionSelected' : 'hubProvider.startDistribution', () => {
                  choose(p.id); setTargets([]); setConfirm(false); setTargetQuery('');
                }, busy, chosen === p.id, `hub-provider-choose-${p.id}`)}
                {!multi && button(
                  isTesting ? 'hubProvider.network.hubTesting' : 'hubProvider.network.hubTest',
                  () => void runConnectivityTest(p),
                  testDisabled, false, `hub-provider-test-${p.id}`,
                )}
              </View>
              {isTesting ? null : liveDiag ? (
                <View
                  testID={`hub-provider-test-result-${p.id}`}
                  style={{
                    gap: 4,
                    padding: spacing.sm + 2,
                    borderRadius: radius.item,
                    backgroundColor: liveDiag.tone === 'ok'
                      ? palette.okSurface
                      : liveDiag.tone === 'warn'
                        ? palette.warnSurface
                        : palette.errorSurface,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.xs }}>
                    <Text
                      style={{
                        color: liveDiag.tone === 'ok'
                          ? palette.okText
                          : liveDiag.tone === 'warn'
                            ? palette.warnText
                            : palette.errorText,
                        fontSize: 12,
                        fontWeight: '600',
                      }}
                    >
                      {t('hubProvider.network.hubOrigin', { result: (testedProtocol && multi ? HUB_PROTOCOL_LABELS[testedProtocol] + ' · ' : '') + (hubTimeout ? t('hubProvider.network.timedOut') : liveDiag.title) })}
                    </Text>
                    {liveDiag.meta ? <Text style={{ color: colors.textMuted, fontSize: 11 }}>{liveDiag.meta}</Text> : null}
                  </View>
                  <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>{hubTimeout ? t('hubProvider.network.hubAdvice') : liveDiag.advice}</Text>
                  {cardDiscoveredModels.length > 0 ? (
                    <View testID={`hub-provider-card-discovered-${p.id}`} style={{ gap: 8, marginTop: 6 }}>
                      <Text style={{ color: colors.textMuted, fontSize: 11 }}>
                        {t('hubProvider.discoveredModelsCardHint', { count: cardDiscoveredModels.length })}
                      </Text>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        {cardDiscoveredModels.slice(0, 24).map(modelId => {
                          const activeModels = form.id === p.id && form.revision === p.revision ? formModelsList : p.models;
                          const included = activeModels.includes(modelId);
                          const cardModelFocusKey = `card-discovered-${p.id}-${modelId}`;
                          const cardChipDisabled = busy || reconciling || rowUnconfirmedLocked;
                          return (
                            <Pressable
                              key={modelId}
                              testID={`hub-provider-card-discovered-model-${p.id}-${modelId}`}
                              accessibilityRole="checkbox"
                              accessibilityState={{ checked: included, disabled: cardChipDisabled }} aria-checked={included}
                              disabled={cardChipDisabled}
                              onFocus={() => setFocusedControl(cardModelFocusKey)}
                              onBlur={() => setFocusedControl(cur => (cur === cardModelFocusKey ? null : cur))}
                              onPress={() => toggleCardDiscoveredModel(p, modelId)}
                              style={({ pressed }) => ({
                                minHeight: 44,
                                minWidth: 44,
                                paddingHorizontal: 12,
                                paddingVertical: 10,
                                borderRadius: radius.pill,
                                flexDirection: 'row',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 4,
                                backgroundColor: included
                                  ? (pressed ? palette.tonalPressedBg : colors.tonalBg)
                                  : (pressed ? colors.rowActive : colors.inputBg),
                                borderWidth: 1,
                                borderColor: included ? colors.accent : colors.border,
                                ...(cardChipDisabled ? { opacity: 0.45 } : null),
                                ...focusRing(cardModelFocusKey),
                              })}
                            >
                              {({ pressed }) => (
                                <Text
                                  style={{
                                    color: included ? (pressed ? palette.accentPressedText : colors.accent) : colors.text,
                                    fontSize: 12,
                                    fontWeight: included ? '600' : '500',
                                  }}
                                >
                                  {included ? '✓ ' : '+ '}{modelId}
                                </Text>
                              )}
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
                    color: liveTest.kind === 'unsupported' ? colors.textSecondary : palette.errorText,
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
                          : liveTest.kind === 'error' && liveTest.error === 'protocol_unconfirmed'
                            ? 'hubProvider.testProtocolUnconfirmed'
                            : 'hubProvider.testError',
                  )}
                </Text>
              ) : badge.status === 'failed' && badge.message ? (
                <Text style={{ color: hubTimeout ? palette.warnText : palette.errorText, fontSize: 12, lineHeight: 17 }}>
                  {hubTimeout ? t('hubProvider.network.hubTimeout') : t('hubProvider.network.hubOrigin', { result: badge.message })}
                </Text>
              ) : badge.status === 'not_checked' && badge.message ? (
                <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>{t('hubProvider.network.hubOrigin', { result: badge.message })}</Text>
              ) : null}
              {p.enabled && cardVersionKey && (
                <ProviderDaemonChecks key={cardVersionKey} cfg={cfg} provider={p} hosts={authMe === undefined ? undefined : networkHosts}
                  disabled={busy || reconciling || !secure || rowUnconfirmedLocked} denied={probeDenied} warnText={palette.warnText} />
              )}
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
          <View style={surfaceCardStyle} testID="hub-provider-bindings-card">
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.xs }}>
              {heading('hubProvider.bindingsTitle')}
              <Text testID="hub-provider-bindings-summary" style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '600' }}>
                {summaryText}
              </Text>
            </View>
            {bindingsLoading ? <ActivityIndicator color={colors.accent} /> : null}
            {!provider.enabled ? (
              <Text testID="hub-provider-sync-disabled" style={{ color: palette.errorText, fontSize: 12, lineHeight: 17 }}>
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
                    style={[buttonStyle('primary'), { minHeight: 44 }, !canSync && { opacity: 0.45 }]}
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
                      style={[buttonStyle('secondary'), { minHeight: 44 }, (syncing || !provider.enabled) && { opacity: 0.45 }]}
                    >
                      <Text style={buttonTextStyle('secondary')}>{t('hubProvider.selectOutdated')}</Text>
                    </Pressable>
                  ) : syncSelection.length > 0 ? (
                    <Pressable
                      testID="hub-provider-clear-sync-selection"
                      accessibilityRole="button"
                      disabled={syncing}
                      onPress={() => setSyncSelection([])}
                      style={[buttonStyle('secondary'), { minHeight: 44 }, syncing && { opacity: 0.45 }]}
                    >
                      <Text style={buttonTextStyle('secondary')}>{t('hubProvider.clearSelection')}</Text>
                    </Pressable>
                  ) : null}
                </View>
                {syncSummaryNote ? (
                  <Text
                    testID="hub-provider-sync-summary"
                    style={{
                      color: syncSummaryNote.tone === 'ok' ? palette.okText : syncSummaryNote.tone === 'warn' ? palette.warnText : palette.errorText,
                      fontSize: 12,
                      fontWeight: '600',
                    }}
                  >
                    {syncSummaryNote.text}
                  </Text>
                ) : null}
                {bData.bindings.map(b => {
                  const checked = syncSelection.includes(b.target_id);
                  const driftColor = b.drift === 'in_sync' ? palette.okText : b.drift === 'outdated' ? palette.warnText : palette.errorText;
                  const runtimeLabel = bindingRuntimeLabel(b.runtime, b.target_kind, t);
                  const receipt = syncReceipts[b.target_id];
                  return (
                    <View
                      key={`${b.target_kind}:${b.target_id}:${b.runtime}`}
                      testID={`hub-provider-binding-${b.target_id}`}
                      style={{
                        gap: spacing.xs,
                        padding: spacing.md,
                        borderRadius: radius.control,
                        backgroundColor: checked ? colors.tonalBg : colors.inputBg,
                      }}
                    >
                      <Pressable
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked, disabled: syncing || !provider.enabled }} aria-checked={checked}
                        disabled={syncing || !provider.enabled}
                        onPress={() => setSyncSelection(old => old.includes(b.target_id) ? old.filter(id => id !== b.target_id) : [...old, b.target_id])}
                        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, minHeight: 44 }}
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
                        <Text style={{ color: palette.errorText, fontSize: 12 }}>{b.last_error}</Text>
                      ) : null}
                      {receipt ? (
                        <Text
                          testID={`hub-provider-sync-receipt-${b.target_id}`}
                          style={{
                            color: !receipt.ok ? palette.errorText : receipt.status === 'queued' || receipt.status === 'pending' ? palette.warnText : palette.okText,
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

      {!provider && !loading ? (
        <View style={surfaceCardStyle}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Ionicons name="git-network-outline" size={18} color={colors.accent} />
            {heading('hubProvider.targetsTitle')}
          </View>
          <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 19 }}>
            {t(rows?.length ? 'hubProvider.selectForTargets' : 'hubProvider.targetsHint')}
          </Text>
          <Pressable testID="hub-provider-target-preview" accessibilityRole="button"
            accessibilityState={{ expanded: previewTargets }} aria-expanded={previewTargets}
            onPress={() => setPreviewTargets(current => !current)}
            style={({ pressed }) => ({
              minHeight: 48, padding: spacing.md, borderRadius: radius.control, gap: spacing.sm,
              flexDirection: 'row', alignItems: 'center', backgroundColor: pressed ? colors.rowActive : colors.subtleFill,
            })}>
            <Text style={{ flex: 1, color: colors.text, fontSize: 13, fontWeight: '500' }}>
              {t('hubProvider.targetsSummary', { hosts: daemons?.length ?? '—', nodes: v2Nodes?.length ?? '—' })}
            </Text>
            <Ionicons name={previewTargets ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textSecondary} />
          </Pressable>
        </View>
      ) : null}

      {provider || previewTargets ? <>
      <View style={surfaceCardStyle}>
        {heading('hubProvider.distribute')}
        <Text style={{ color: colors.textSecondary }}>{provider?.label ?? t('hubProvider.choose')}</Text>
        <Text testID="hub-provider-compatibility-note" style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 18 }}>
          {t(provider ? 'hubProvider.daemonProtocol' : 'hubProvider.compatibility')}
        </Text>
        {provider && !canBind ? (
          <Text testID="hub-provider-daemon-unavailable" style={{ color: colors.textSecondary, fontSize: 13 }}>
            {t('hubProvider.daemonRequirements')}
          </Text>
        ) : <>
        {daemons === undefined ? (
          <Text testID="hub-provider-hosts-loading" style={{ color: colors.textSecondary }}>{t('hubProvider.loadingHosts')}</Text>
        ) : daemons === null ? (
          <Text style={{ color: palette.errorText }}>{t('hubProvider.hostsUnavailable')}</Text>
        ) : daemons.length === 0 ? <Text style={{ color: colors.textSecondary }}>{t('hubProvider.noDaemons')}</Text> : null}
        {daemons && daemons.length >= 5 ? (
          <View style={{ gap: spacing.sm }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radius.control, backgroundColor: colors.inputBg }}>
              <Ionicons name="search-outline" size={17} color={colors.textSecondary} />
              <TextInput testID="hub-provider-target-search" value={targetQuery}
                onChangeText={q => { setTargetQuery(q); setConfirm(false); }} editable={!busy}
                autoCorrect={false} autoCapitalize="none" placeholder={t('hubProvider.searchHosts')}
                accessibilityLabel={t('hubProvider.searchHosts')} placeholderTextColor={colors.textMuted}
                style={{ flex: 1, minWidth: 0, minHeight: 44, color: colors.text }} />
              {targetQuery ? (
                <Pressable onPress={() => { setTargetQuery(''); setConfirm(false); }} disabled={busy} accessibilityRole="button"
                  accessibilityLabel={t('hubProvider.clearHostSearch')}
                  style={{ width: 44, height: 44, justifyContent: 'center', alignItems: 'center' }}>
                  <Ionicons name="close-circle" size={18} color={colors.textSecondary} />
                </Pressable>
              ) : null}
            </View>
            {canBind ? <Text testID="hub-provider-target-total" style={{ color: colors.textSecondary, fontSize: 12 }}>
              {t('hubProvider.targetSelection', { count: selectedDaemons.length, total: daemons.length })}
              {hiddenTargets > 0 ? ' · ' + t('hubProvider.hiddenTargets', { count: hiddenTargets }) : null}
            </Text> : null}
            {visibleHosts?.length === 0 ? <Text style={{ color: colors.textSecondary }}>{t('hubProvider.noMatchingHosts')}</Text> : null}
          </View>
        ) : null}
        {!!daemons?.length && canBind && !matchTarget && button('hubProvider.selectAll', () => { setTargets(daemons.map(d => d.daemon_node_id)); setConfirm(false); }, busy, false, 'hub-provider-select-all-hosts')}
        <View style={{ gap: spacing.xs }}>
          {visibleHosts?.map(d => {
            const key = provider ? deliveryKey(provider, 'daemon', d.daemon_node_id) : null;
            const receipt = key ? receipts[key] : undefined;
            return (
              <View key={d.daemon_node_id} style={{ gap: spacing.xs }}>
                <Pressable
                  testID={`hub-provider-target-${d.daemon_node_id}`}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: targets.includes(d.daemon_node_id), disabled: busy || !canBind }} aria-checked={targets.includes(d.daemon_node_id)}
                  disabled={busy || !canBind}
                  onPress={() => { setTargets(old => old.includes(d.daemon_node_id) ? old.filter(id => id !== d.daemon_node_id) : [...old, d.daemon_node_id]); setConfirm(false); }}
                  style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, backgroundColor: targets.includes(d.daemon_node_id) ? colors.tonalBg : colors.subtleFill, borderRadius: radius.item }}
                >
                  <Ionicons name={targets.includes(d.daemon_node_id) ? 'checkbox' : 'square-outline'} size={18} color={targets.includes(d.daemon_node_id) ? colors.accent : colors.textSecondary} />
                  <Text style={{ flex: 1, color: colors.text }}>{d.alias}</Text>
                </Pressable>
                {provider && receipt ? (
                  <HubProviderReceipt key={key} testID={'hub-provider-receipt-' + d.daemon_node_id}
                    kind="daemon" alias={d.alias || d.daemon_node_id} targetId={d.daemon_node_id} provider={provider} receipt={receipt} palette={palette} />
                ) : null}
              </View>
            );
          })}
        </View>
        <Text style={{ color: colors.textSecondary }}>{t('hubProvider.confirmHint')}</Text>
        {confirm && provider && (
          <View
            testID="hub-provider-distribution-review"
            style={{ padding: spacing.md, gap: spacing.sm, borderRadius: radius.control, backgroundColor: colors.inputBg }}
          >
            <Text style={{ color: colors.text, fontWeight: '600' }}>{t('hubProvider.reviewTitle')}</Text>
            <Text style={{ color: colors.text }}>{provider.label} · {provider.id}</Text>
            <Text style={{ color: colors.textSecondary }}>{t('hubProvider.reviewRevision', { revision: provider.revision })} · Codex TUI · openai-responses</Text>
            <Text style={{ color: colors.textSecondary }}>{t('hubProvider.reviewModels', { models: provider.models.join(', ') })}</Text>
            <Text style={{ color: colors.textSecondary }}>{t('hubProvider.reviewTargets', { count: selectedDaemons.length })}</Text>
            {selectedDaemons.map(d => <Text key={d.daemon_node_id} style={{ color: colors.text }}>{d.alias} · {d.daemon_node_id}</Text>)}
            {button('hubProvider.cancelReview', () => setConfirm(false), busy, false, 'hub-provider-cancel-distribution')}
          </View>
        )}
        {!confirm
          ? button('hubProvider.reviewTitle', () => setConfirm(true), busy || !canBind || !targets.length, false, 'hub-provider-review-distribution')
          : button('hubProvider.confirm', () => void distribute(), busy || !canBind || !targets.length, true, 'hub-provider-confirm-distribution')}
        </>}
      </View>

      <View style={surfaceCardStyle} testID="hub-provider-opencode-v2-apply">
        {heading('hubProvider.opencodeV2Title')}
        <Text style={{ color: colors.textSecondary }}>
          {provider ? `${provider.label} · ${HUB_PROTOCOL_LABELS[provider.protocol]}` : t('hubProvider.opencodeV2ChooseFirst')}
        </Text>
        <Text style={{ color: colors.textMuted, fontSize: 12, lineHeight: 17 }}>{t('hubProvider.opencodeV2Hint')}</Text>
        {provider && !canApplyV2 ? (
          <Text testID="hub-provider-opencode-v2-disabled" style={{ color: palette.errorText }}>{t('hubProvider.opencodeV2Disabled')}</Text>
        ) : null}
        {v2Nodes === undefined || needVersions ? (
          <Text testID="hub-provider-nodes-loading" style={{ color: colors.textSecondary }}>{t('hubProvider.loadingNodes')}</Text>
        ) : v2Nodes === null ? (
          <Text style={{ color: palette.errorText }}>{t('hubProvider.nodesUnavailable')}</Text>
        ) : v2Nodes.length === 0 ? (
          <Text style={{ color: colors.textSecondary }}>{t('hubProvider.opencodeV2NoNodes')}</Text>
        ) : null}
        {versionsReady && v2Nodes?.map(n => {
          const key = provider ? deliveryKey(provider, 'opencode', n.node_id) : null;
          const receipt = key ? receipts[key] : undefined;
          const pendingRequest = receipt?.pendingRequest;
          const applying = Boolean(key && v2ApplyingId === key);
          const state = n.lifecycle_state;
          const stateText = state && ['running', 'online', 'offline', 'stopped', 'starting', 'error'].includes(state)
            ? t('hubDelivery.state.' + state) : state || t('hubDelivery.state.unknown');
          const versionGate = checkOpenCodeV2NodeVersion(n.version);
          const versionLabel = versionGate.displayVersion;
          return (
            <View key={n.node_id} style={{ gap: spacing.xs, padding: spacing.md, borderRadius: radius.control, backgroundColor: colors.inputBg }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text style={{ color: colors.text, fontWeight: '600' }} numberOfLines={1}>{n.alias}</Text>
                  <Text style={{ color: colors.textMuted, fontSize: 12 }} numberOfLines={1}>
                    {stateText}{versionLabel ? ` · ${versionLabel}` : ''}{n.model ? ` · ${n.model}` : ''}
                  </Text>
                </View>
                {pendingRequest ? button(
                  applying ? 'hubDelivery.checking' : 'hubDelivery.check',
                  () => void deliverToOpenCode(n, { kind: 'check', request: pendingRequest }),
                  busy || Boolean(v2ApplyingId), false, 'hub-provider-opencode-receipt-' + n.node_id + '-check',
                ) : button(
                  applying ? 'hubProvider.opencodeV2Applying' : 'hubProvider.opencodeV2Apply',
                  () => void deliverToOpenCode(n, { kind: 'send' }),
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
              {provider && receipt ? (
                <HubProviderReceipt key={key} testID={'hub-provider-opencode-receipt-' + n.node_id}
                  kind="opencode" alias={n.alias || n.node_id} targetId={n.node_id} provider={provider} receipt={receipt} palette={palette} />
              ) : null}
            </View>
          );
        })}
      </View>
      </> : null}
    </View>
  );

  return (
    <ScrollView
      ref={scrollRef}
      testID="hub-providers-real"
      onLayout={e => setPanelWidth(Math.round(e.nativeEvent.layout.width))}
      onScrollBeginDrag={() => { revealSaveRef.current = null; }}
      // A changing hint above the form must not make Chromium move the
      // viewport. That scroll looks just like the reader leaving the form.
      style={{ flex: 1, backgroundColor: colors.bg, ...(isWeb ? { overflowAnchor: 'none' } : {}) }}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{
        alignSelf: 'center', width: '100%', maxWidth: 1352,
        paddingHorizontal: wide ? spacing.xl : 16,
        paddingVertical: wide ? spacing.lg : spacing.sm,
        gap: wide ? 16 : 12,
      }}
    >
      <View style={{ gap: wide ? 8 : 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          {onBack && button('hubProvider.back', onBack)}
          <Text style={{ color: colors.text, fontSize: wide ? 23 : type.title, fontWeight: '600', flexShrink: 1 }}>
            {t('hubProvider.title')}
          </Text>

          {button(
            'providerManagement.refresh',
            () => {
              const lockToReconcile = activePendingLock ?? anyPendingLockInScope;
              if (lockToReconcile) {
                void reconcileUnconfirmedSave(lockToReconcile.intent);
              } else {
                void load();
                setSubRefreshNonce(v => v + 1);
              }
            },
            busy || reconciling,
            false,
            'hub-provider-refresh',
          )}
        </View>
        <Text style={{ color: colors.textSecondary, fontSize: wide ? 13 : 12, lineHeight: wide ? 18 : 17 }}>{t('hubProvider.boundary')}</Text>
        {!secure && <Text style={{ color: palette.errorText }}>{t('providerManagement.insecure')}</Text>}
        {providerHttpWarning(cfg.serverUrl) && (
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, padding: spacing.sm, backgroundColor: palette.warnSurface, borderRadius: radius.item }}>
            <Ionicons name="warning-outline" size={16} color={palette.warnText} />
            <Text testID="hub-provider-http-advisory" style={{ flex: 1, color: palette.warnText, fontSize: 12, lineHeight: 17 }}>
              {t('providerManagement.httpWarning')}
            </Text>
          </View>
        )}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <HubVoiceModels cfg={cfg} />
          <DecisionPluginPanel cfg={cfg} />
        </View>
        {!!note && !inlineSaveNote && (
          <Text testID="hub-provider-status" accessibilityLiveRegion="polite" style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>
            {t(note)}
          </Text>
        )}
      </View>

      <View
        onLayout={e => { formCardYRef.current = e.nativeEvent.layout.y; }}
        style={{ flexDirection: wide ? 'row' : 'column', alignItems: wide ? 'flex-start' : 'stretch', gap: 16 }}
      >
        {formCard}
        {managementColumn}
      </View>

      <HubSubscriptionAccountsSection
        key={scopeKey}
        cfg={cfg}
        authMe={authMe ?? null}
        wide={wide}
        refreshNonce={subRefreshNonce}
      />
    </ScrollView>
  );
}
