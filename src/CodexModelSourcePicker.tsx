// #6198 PR 2 — Shared Codex Model Source & Model Picker (Official Account ↔ Global Provider)
// plus shared light-surface 44px Official Low/Exhausted Quota Fallback Bar.
//
// Shared across all 3 entries (R0 #88440 DoD #1–#5):
//   1. ChatInfoPanel (`模型来源` row + quota area fallback / return button)
//   2. ChatScreen bottom bar (`官方 · 模型` / `<Provider> · 模型` + composer top fallback bar)
//   3. NodeDetailScreen / NodeModelSection (`模型来源` row above Model)
//
// Invariants:
//   - Mobile Sheet top radius = radius.sheet (20), maxHeight 85% inside safe area.
//   - Desktop anchored/floating panel maxWidth = 560, single scroll layer, model rows ≥ 52px.
//   - Full keyboard navigation: Tab/Shift+Tab focus trap, ArrowUp/ArrowDown focus without submit,
//     Enter/Space select, Esc close + restore trigger focus (fallback to composer model trigger).
//   - 10-theme WCAG 2.1 contrast: text/status ≥ 4.5:1 & opacity 1; icons/spinner/2px focus ring ≥ 3:1.
//   - Explicit testIDs on every icon and status control for real DOM contrast & layout verification.
import { useChatTheme } from './chat-theme';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  AppState,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import { colors as appColors, onThemeChange, radius, spacing, weight } from './theme';
import { elevated } from './elevation';
import { uiScale } from './ui-scale';
import { useModalSafePadding } from './safe-area-runtime';
import ModalKeyboardAvoider from './ModalKeyboardAvoider';
import ProviderMark from './ProviderMark';
import { detectHubProviderPresetId, type HubProviderPresetId } from './hub-provider-presets';
import type {
  CodexModelSourceSnapshot,
  CodexQuotaSnapshot,
  HubConfig,
  NodeConfigRead,
} from './api';
import { inspectCodexQuotaDue, pickAccessibleColor, type ParsedCodexQuota } from './codex-quota-model';
import {
  codexModelSourceScopeKey,
  codexSourceSummary,
  executeCodexModelSourceSwitch,
  filterCodexCompatibleHubProviders,
  formatOfficialQuotaGroupSuffix,
  getCodexSourceHubAuth,
  getCodexSourceSwitchState,
  isCodexSourceModelSelected,
  isCodexSourceWriteLocked,
  isOfficialCodexQuotaExhausted,
  nextCodexQuotaResetDelayMs,
  probeCodexSourceHubAuth,
  refreshCodexModelSourceSwitch,
  resolveCodexSourceAuthorization,
  resolveCodexSourceGate,
  resolveConfirmedCodexDisplay,
  subscribeCodexSourceHubAuth,
  subscribeCodexSourceSwitch,
  type CodexHubProviderCandidate,
  type CodexModelSourceProjection,
  type CodexQuotaFallbackBanner,
  type CodexSourceAuthVerdict,
  type CodexSourceSwitchPhase,
} from './codex-model-source';

const WEB_PRESSABLE_RESET = Platform.OS === 'web'
  ? ({ outlineStyle: 'none', WebkitTapHighlightColor: 'transparent' } as any)
  : null;

function isKeyboardFocusEvent(e: any): boolean {
  if (Platform.OS !== 'web') return true;
  const el = e?.currentTarget ?? e?.target ?? e?.nativeEvent?.target;
  return typeof el?.matches === 'function' ? el.matches(':focus-visible') : true;
}

export function restoreWebFocus(selector?: string | null, fallbackSelector = '[data-testid="composer-model-entry"]'): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  const pick = (): HTMLElement | null => {
    if (selector) {
      const el = document.querySelector<HTMLElement>(selector);
      if (el && el.isConnected !== false) return el;
    }
    if (fallbackSelector) {
      const fb = document.querySelector<HTMLElement>(fallbackSelector);
      if (fb && fb.isConnected !== false) return fb;
    }
    return null;
  };
  const target = pick();
  if (target) {
    try { target.focus(); } catch {}
  }
  queueMicrotask(() => {
    const again = pick();
    if (again) {
      try { again.focus(); } catch {}
    }
  });
}

/** Reactive hook subscribing to the scoped Codex source-switch store. */
export function useCodexSourceSwitchState(scopeKey: string): CodexSourceSwitchPhase {
  const [state, setState] = useState<CodexSourceSwitchPhase>(() => getCodexSourceSwitchState(scopeKey));
  useEffect(() => {
    setState(getCodexSourceSwitchState(scopeKey));
    return subscribeCodexSourceSwitch(() => {
      setState(getCodexSourceSwitchState(scopeKey));
    });
  }, [scopeKey]);
  return state;
}

/**
 * Shared live reset-deadline clock for Codex official low/exhausted quota fallback banners & return hints.
 * Schedules an exact `setTimeout` for the earliest non-expired `resets_at` (+50ms), so crossing the reset
 * deadline immediately withdraws stale windows even if read-only refresh fails or returns unchanged data.
 */
export function useCodexQuotaClock(
  codexQuota: ParsedCodexQuota | null | undefined,
  onDueRefresh?: () => void,
): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const onRefreshRef = useRef(onDueRefresh);
  onRefreshRef.current = onDueRefresh;
  const lastDueKeyRef = useRef<string | null>(null);

  const observedKey = codexQuota?.observed_at ?? null;
  const reset5Key = codexQuota?.fiveHour?.resets_at ?? null;
  const resetWKey = codexQuota?.weekly?.resets_at ?? null;

  useEffect(() => {
    lastDueKeyRef.current = null;
    setNowMs(Date.now());
  }, [observedKey, reset5Key, resetWKey]);

  useEffect(() => {
    if (!codexQuota) return;
    const tick = () => setNowMs(Date.now());
    const delayMs = nextCodexQuotaResetDelayMs(codexQuota, nowMs);
    const dueTimer = delayMs !== null ? setTimeout(tick, delayMs) : null;
    const appSub = AppState.addEventListener?.('change', state => {
      if (state === 'active') tick();
    });
    const doc = Platform.OS === 'web' ? (globalThis as any).document : null;
    const onVisibility = () => {
      if (doc && !doc.hidden) tick();
    };
    doc?.addEventListener?.('visibilitychange', onVisibility);
    return () => {
      if (dueTimer !== null) clearTimeout(dueTimer);
      appSub?.remove?.();
      doc?.removeEventListener?.('visibilitychange', onVisibility);
    };
  }, [codexQuota, nowMs]);

  const due = useMemo(() => inspectCodexQuotaDue(codexQuota, nowMs), [codexQuota, nowMs]);
  useEffect(() => {
    if (due.needsRefresh && due.dueKey && due.dueKey !== lastDueKeyRef.current) {
      lastDueKeyRef.current = due.dueKey;
      onRefreshRef.current?.();
    }
  }, [due.needsRefresh, due.dueKey]);

  return nowMs;
}

/**
 * Shared fail-closed authorization hook across all 3 entries (ChatInfoPanel, ChatScreen, NodeDetailScreen).
 * Unknown / loading / error / `permission_mode !== true` / `hub_read !== allowed` ALL stay strictly read-only.
 */
export function useCodexSourceAuth(input: {
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId' | 'profileId'>;
  nodeId: string | null | undefined;
  enabled: boolean;
  nodeViewerCan?: { permission_mode?: boolean } | null;
  hasHubProvidersNav?: boolean;
}): CodexSourceAuthVerdict {
  const scopeKey = useMemo(
    () => (input.nodeId ? codexModelSourceScopeKey(input.cfg, input.nodeId) : ''),
    [input.cfg.serverUrl, input.cfg.token, input.cfg.networkId, input.cfg.profileId, input.nodeId],
  );
  const [authEntry, setAuthEntry] = useState(() => getCodexSourceHubAuth(scopeKey));

  useEffect(() => {
    setAuthEntry(getCodexSourceHubAuth(scopeKey));
    return subscribeCodexSourceHubAuth(() => {
      setAuthEntry(getCodexSourceHubAuth(scopeKey));
    });
  }, [scopeKey]);

  useEffect(() => {
    if (!input.enabled || !input.nodeId) return;
    // If Hub already explicitly denied node permission, no need to probe hub_read.
    if (input.nodeViewerCan?.permission_mode === false) return;
    const ctrl = new AbortController();
    void probeCodexSourceHubAuth(input.cfg, input.nodeId, { signal: ctrl.signal });
    return () => ctrl.abort();
  }, [
    input.enabled,
    input.nodeId,
    input.nodeViewerCan?.permission_mode,
    input.cfg.serverUrl,
    input.cfg.token,
    input.cfg.networkId,
    input.cfg.profileId,
  ]);

  return useMemo(
    () => resolveCodexSourceAuthorization({
      nodeViewerCan: input.nodeViewerCan,
      hubReadStatus: authEntry.status,
      hasHubProvidersNav: input.hasHubProvidersNav,
    }),
    [input.nodeViewerCan?.permission_mode, authEntry.status, input.hasHubProvidersNav],
  );
}

export interface CodexQuotaFallbackBarProps {
  banner: CodexQuotaFallbackBanner;
  /** Compact layout hint (e.g. narrow 320px large-font viewport). */
  compact?: boolean;
  /** Optional variant spacing (`composer` above chat input vs `panel` inside ChatInfo quota area). */
  variant?: 'composer' | 'panel';
  onPress: () => void;
  testID?: string;
}

/**
 * Light-surface ≥44px full-width Official Low/Exhausted Quota Fallback row.
 * Zero auto-switch, zero auto-resend; tapping opens the shared selector focused on alternatives.
 */
export function CodexQuotaFallbackBar({
  banner,
  compact = false,
  variant = 'composer',
  onPress,
  testID = 'codex-quota-fallback-bar',
}: CodexQuotaFallbackBarProps) {
  const { colors } = useChatTheme();
  const [, setThemeTick] = useState(0);
  const [kbFocused, setKbFocused] = useState(false);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);
  const fallbackStyles = useMemo(makeFallbackStyles, [colors.bg, colors.card, colors.border]);

  const surfaceBg = variant === 'panel' ? colors.subtleFill : colors.card;
  const borderColor = colors.border;
  const textColor = pickAccessibleColor(colors.text, surfaceBg, 4.5, colors.text);
  const iconColor = pickAccessibleColor(
    banner.severity === 'exhausted' ? colors.failed : colors.accent,
    surfaceBg,
    3,
    colors.text,
  );
  const chevronColor = pickAccessibleColor(colors.textSecondary, surfaceBg, 3, colors.text);
  const focusRingColor = pickAccessibleColor(colors.accent, surfaceBg, 3, colors.text);
  const displayCopy = compact ? banner.compactText : banner.text;

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={banner.a11yLabel}
      onPress={onPress}
      onFocus={(e: any) => setKbFocused(isKeyboardFocusEvent(e))}
      onBlur={() => setKbFocused(false)}
      {...(Platform.OS === 'web'
        ? ({
            onKeyDown: (e: any) => {
              if (e?.key === ' ' || e?.key === 'Spacebar') {
                e.preventDefault?.();
                onPress();
              }
            },
          } as object)
        : {})}
      style={({ pressed, hovered }: any) => [
        fallbackStyles.row,
        variant === 'composer' ? fallbackStyles.rowComposer : fallbackStyles.rowPanel,
        {
          backgroundColor: pressed
            ? colors.groupedRowPressed
            : hovered
              ? colors.rowHover
              : surfaceBg,
          borderColor,
        },
        WEB_PRESSABLE_RESET,
        kbFocused && Platform.OS === 'web'
          ? ({ boxShadow: `inset 0 0 0 2px ${focusRingColor}` } as any)
          : kbFocused
            ? { borderColor: focusRingColor, borderWidth: 2 }
            : null,
      ]}
    >
      <Ionicons
        name={banner.severity === 'exhausted' ? 'alert-circle-outline' : 'swap-horizontal-outline'}
        size={16}
        color={iconColor}
        testID={`${testID}-icon`}
      />
      <Text
        style={[fallbackStyles.text, { color: textColor }]}
        numberOfLines={2}
        ellipsizeMode="tail"
        testID={`${testID}-text`}
      >
        {displayCopy}
      </Text>
      <Ionicons
        name="chevron-forward"
        size={16}
        color={chevronColor}
        testID={`${testID}-chevron`}
      />
    </Pressable>
  );
}

const makeFallbackStyles = () => StyleSheet.create({
  row: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderWidth: 1,
    borderRadius: radius.control,
  },
  rowComposer: {
    marginHorizontal: spacing.md,
    marginBottom: spacing.xs,
  },
  rowPanel: {
    marginTop: spacing.sm,
  },
  text: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
});

export interface CodexModelSourcePickerProps {
  visible: boolean;
  desktop?: boolean;
  safeBottom?: number;
  cfg: HubConfig;
  nodeId: string;
  projection: CodexModelSourceProjection;
  effectiveModel: string | null;
  /** Strictly official-source models (NEVER populated with third-party provider models). */
  officialModels: readonly string[];
  codexQuota?: ParsedCodexQuota | null;
  rawQuota?: CodexQuotaSnapshot | null;
  /** Whether current viewer has permission to mutate this node's model source. */
  authorized: boolean;
  /** Whether current viewer can open Global Provider management screen. */
  canManageHubProviders?: boolean;
  /** When opened from official low/exhausted quota banner, prioritize Global Provider alternatives. */
  initialFocusGroup?: 'alternatives' | 'default';
  /** External write-lock mutex (e.g. ChatScreen model/variant/agent write lock). */
  externalWriteLocked?: boolean;
  renderEffort?: (locked: boolean) => ReactNode;
  effortPending?: boolean;
  officialModelWarning?: (model: string) => string | null;
  onOpenHubProviders?: () => void;
  /** Optional same-source official model switch handler (uses fast hot model patch when already on official). */
  onSwitchOfficialModel?: (model: string) => Promise<boolean> | void;
  /** Read back freshest node snapshot after RPC ACK. */
  readSnapshot: () => Promise<{ source: CodexModelSourceSnapshot | null; effectiveModel: string | null; config?: NodeConfigRead | null } | null>;
  onConfirmed?: (readback: { source: CodexModelSourceSnapshot | null; effectiveModel: string | null; config?: NodeConfigRead | null }) => void;
  onClose: (opts?: { restoreFocus?: boolean }) => void;
  /** CSS selector of trigger element to restore focus to on Esc/close. */
  returnFocusSelector?: string | null;
}

interface PickerOptionItem {
  key: string;
  kind: 'official_account' | 'hub_provider';
  providerId: string | null;
  providerLabel: string | null;
  model: string;
  restoreOfficial?: boolean;
  providerMark?: HubProviderPresetId;
  selected: boolean;
  testID: string;
  searchHaystack: string;
}

export default function CodexModelSourcePicker({
  visible,
  desktop = false,
  safeBottom = 0,
  cfg,
  nodeId,
  projection: rawProjection,
  effectiveModel: rawEffectiveModel,
  officialModels,
  codexQuota,
  rawQuota,
  authorized,
  canManageHubProviders = false,
  initialFocusGroup = 'default',
  externalWriteLocked = false,
  renderEffort,
  effortPending = false,
  officialModelWarning,
  onOpenHubProviders,
  onSwitchOfficialModel,
  readSnapshot,
  onConfirmed,
  onClose,
  returnFocusSelector,
}: CodexModelSourcePickerProps) {
  const { colors } = useChatTheme();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const safe = useModalSafePadding('fullScreen');
  const styles = useMemo(() => makeStyles(colors), [colors, colors.bg, colors.card, colors.border, colors.text]);

  const scopeKey = useMemo(() => codexModelSourceScopeKey(cfg, nodeId), [cfg, nodeId]);
  const switchState = useCodexSourceSwitchState(scopeKey);
  // #6198 R1: separate raw candidate readback from confirmed UI display while switching / pending_idle / unconfirmed.
  const confirmedDisplay = useMemo(
    () => resolveConfirmedCodexDisplay({
      rawProjection,
      switchState,
      rawActiveModel: rawEffectiveModel,
    }),
    [rawProjection, switchState, rawEffectiveModel],
  );
  const projection = confirmedDisplay.projection;
  const effectiveModel = confirmedDisplay.activeModel;
  const current = codexSourceSummary(projection, effectiveModel);
  const showCatalog = projection.switchCapable;
  const [readStatus, setReadStatus] = useState<'idle' | 'reading' | 'done' | 'failed'>('idle');
  const readSequence = useRef(0);
  const [query, setQuery] = useState('');
  const [providersState, setProvidersState] = useState<
    | { kind: 'loading' }
    | { kind: 'ready'; items: CodexHubProviderCandidate[] }
    | { kind: 'forbidden' }
    | { kind: 'error' }
  >({ kind: 'loading' });
  const [providerReloadTick, setProviderReloadTick] = useState(0);
  const [sameSourceBusyModel, setSameSourceBusyModel] = useState<string | null>(null);
  const [sameSourceError, setSameSourceError] = useState<string | null>(null);
  useEffect(() => { if (effortPending) setSameSourceError(null); }, [effortPending]);
  const [refreshingUnconfirmed, setRefreshingUnconfirmed] = useState(false);
  const [liveMessage, setLiveMessage] = useState('');
  const [focusedKey, setFocusedKey] = useState<string | null>(null);

  const panelRef = useRef<any>(null);
  const closeBtnRef = useRef<any>(null);
  const optionRefs = useRef<Record<string, any>>({});
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const returnFocusRef = useRef(returnFocusSelector);
  returnFocusRef.current = returnFocusSelector;

  // Reset transient search query on open (preserve switchState in scoped store!).
  useEffect(() => {
    if (visible) {
      setQuery('');
      setReadStatus('idle');
      setSameSourceError(null);
      setFocusedKey(null);
    }
    return () => { readSequence.current++; };
  }, [visible, scopeKey]);

  // Load network-scoped Hub Global Providers whenever picker is open or reloaded, updating shared auth store.
  useEffect(() => {
    if (!visible || !showCatalog) return;
    let active = true;
    const ctrl = new AbortController();
    setProvidersState({ kind: 'loading' });
    void probeCodexSourceHubAuth(cfg, nodeId, { force: true, signal: ctrl.signal }).then(entry => {
      if (!active || ctrl.signal.aborted) return;
      if (entry.status === 'forbidden') {
        setProvidersState({ kind: 'forbidden' });
        return;
      }
      if (entry.status !== 'allowed' || !entry.providers) {
        setProvidersState({ kind: 'error' });
        return;
      }
      const compatible = filterCodexCompatibleHubProviders(entry.providers, projection.providerId);
      setProvidersState({ kind: 'ready', items: compatible });
    }).catch(() => {
      if (!active || ctrl.signal.aborted) return;
      setProvidersState({ kind: 'error' });
    });
    return () => {
      active = false;
      ctrl.abort();
    };
  }, [visible, showCatalog, cfg.serverUrl, cfg.token, cfg.networkId, nodeId, projection.providerId, providerReloadTick]);

  const effectiveAuthorized = authorized && providersState.kind !== 'forbidden';
  const gate = useMemo(
    () => resolveCodexSourceGate({ projection, authorized: effectiveAuthorized }),
    [projection, effectiveAuthorized],
  );
  const quotaNowMs = useCodexQuotaClock(codexQuota);
  const officialExhausted = useMemo(
    () => isOfficialCodexQuotaExhausted({ codexQuota, rawQuota, nowMs: quotaNowMs }),
    [codexQuota, rawQuota, quotaNowMs],
  );
  const officialQuotaSuffix = useMemo(
    () => formatOfficialQuotaGroupSuffix(codexQuota, quotaNowMs),
    [codexQuota, quotaNowMs],
  );
  const prioritizeAlternatives = initialFocusGroup === 'alternatives' || officialExhausted;

  // Build Official models list (active official model pinned first, never leaking third-party models).
  const officialOptions = useMemo<PickerOptionItem[]>(() => {
    const activeOfficialModel = projection.status === 'official_account'
      ? (projection.source?.model || effectiveModel || '').trim()
      : '';
    const list: string[] = [];
    const seen = new Set<string>();
    if (activeOfficialModel) {
      seen.add(activeOfficialModel);
      list.push(activeOfficialModel);
    }
    for (const raw of officialModels) {
      const m = raw.trim();
      if (!m || seen.has(m)) continue;
      seen.add(m);
      list.push(m);
    }
    if (!list.length && projection.status === 'hub_provider') {
      // A cold catalog is not a model. Restore the node's own account default
      // with the same model-free request as the dedicated return action.
      return [{
        key: 'official:restore', kind: 'official_account', providerId: null, providerLabel: null,
        model: '切回官方账号', restoreOfficial: true, selected: false,
        testID: 'codex-source-restore-official', searchHaystack: '切回官方账号 official',
      }];
    }
    return list.map(model => ({
      key: `official:${model}`,
      kind: 'official_account',
      providerId: null,
      providerLabel: null,
      model,
      selected: isCodexSourceModelSelected({
        activeSource: projection.source,
        activeModel: effectiveModel,
        candidateKind: 'official_account',
        candidateModel: model,
      }),
      testID: `codex-source-opt-official-${model}`,
      searchHaystack: `官方账号 official ${model}`.toLowerCase(),
    }));
  }, [officialModels, projection.status, projection.source, effectiveModel]);

  // Build Global Provider options (active provider + active model pinned first per provider).
  const providerOptions = useMemo<PickerOptionItem[]>(() => {
    if (providersState.kind !== 'ready') return [];
    const out: PickerOptionItem[] = [];
    for (const provider of providersState.items) {
      const activeProviderModel =
        projection.status === 'hub_provider' && projection.providerId === provider.id
          ? (projection.source?.model || effectiveModel || '').trim()
          : '';
      const orderedModels: string[] = [];
      const seen = new Set<string>();
      if (activeProviderModel && provider.models.includes(activeProviderModel)) {
        seen.add(activeProviderModel);
        orderedModels.push(activeProviderModel);
      }
      for (const m of provider.models) {
        if (seen.has(m)) continue;
        seen.add(m);
        orderedModels.push(m);
      }
      const providerMark = detectHubProviderPresetId(provider) ?? 'custom';
      for (const model of orderedModels) {
        out.push({
          key: `hub:${provider.id}:${model}`,
          kind: 'hub_provider',
          providerId: provider.id,
          providerLabel: provider.label,
          providerMark,
          model,
          selected: isCodexSourceModelSelected({
            activeSource: projection.source,
            activeModel: effectiveModel,
            candidateKind: 'hub_provider',
            candidateProviderId: provider.id,
            candidateModel: model,
          }),
          testID: `codex-source-opt-hub-${provider.id}-${model}`,
          searchHaystack: `${provider.label} ${provider.id} ${model} 全局 provider`.toLowerCase(),
        });
      }
    }
    return out;
  }, [providersState, projection.status, projection.providerId, projection.source, effectiveModel]);

  const q = query.trim().toLowerCase();
  const filteredOfficial = useMemo(
    () => (q ? officialOptions.filter(item => item.searchHaystack.includes(q)) : officialOptions),
    [officialOptions, q],
  );
  const filteredProviders = useMemo(
    () => (q ? providerOptions.filter(item => item.searchHaystack.includes(q)) : providerOptions),
    [providerOptions, q],
  );

  const orderedVisibleOptions = useMemo(
    () => !showCatalog ? [] : (prioritizeAlternatives
      ? [...filteredProviders, ...filteredOfficial]
      : [...filteredOfficial, ...filteredProviders]),
    [showCatalog, prioritizeAlternatives, filteredProviders, filteredOfficial],
  );

  const isLocked = externalWriteLocked || isCodexSourceWriteLocked(scopeKey) || !!sameSourceBusyModel;

  const handleClose = useCallback((restoreFocus = true) => {
    onCloseRef.current({ restoreFocus });
    if (restoreFocus) {
      restoreWebFocus(returnFocusRef.current, '[data-testid="composer-model-entry"]');
    }
  }, []);

  // Announce status transitions via stable polite aria-live region.
  useEffect(() => {
    if (!visible) return;
    if (switchState.kind === 'switching') {
      setLiveMessage(`正在切换至 ${switchState.targetProviderLabel ?? '官方账号'} ${switchState.targetModel ?? ''}`.trim());
    } else if (switchState.kind === 'pending_idle') {
      setLiveMessage('本轮结束后生效');
    } else if (switchState.kind === 'unconfirmed') {
      setLiveMessage('切换尚未确认，可点击刷新状态核验');
    } else if (switchState.kind === 'failed') {
      setLiveMessage(switchState.message);
    }
  }, [visible, switchState]);

  // Web keyboard handling: Focus trap (Tab / Shift+Tab), ArrowUp / ArrowDown navigation without submitting, Esc close.
  useEffect(() => {
    if (!visible || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const focusTimer = setTimeout(() => {
      // Focus first prioritized option or close button so keyboard users immediately enter the dialog.
      const firstKey = orderedVisibleOptions[0]?.key;
      const firstEl = firstKey ? optionRefs.current[firstKey] : null;
      if (firstEl && typeof firstEl.focus === 'function') {
        try { firstEl.focus(); return; } catch {}
      }
      if (closeBtnRef.current && typeof closeBtnRef.current.focus === 'function') {
        try { closeBtnRef.current.focus(); } catch {}
      }
    }, 30);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleClose(true);
        return;
      }
      const root = panelRef.current as HTMLElement | null;
      if (!root || typeof root.querySelectorAll !== 'function') return;

      if (e.key === 'Tab') {
        const focusables = Array.from(
          root.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [role="button"]:not([aria-disabled="true"]), [role="radio"]:not([aria-disabled="true"]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter(el => el.tabIndex >= 0 && !el.matches(':disabled, [aria-disabled="true"]')
          && (el.offsetParent !== null || el.getClientRects().length > 0));
        if (focusables.length === 0) return;
        // Native Tab traversal can reach the modal's outer focus bracket while
        // the opening animation or an async catalog refresh is still settling.
        const index = focusables.findIndex(el => el === document.activeElement);
        const count = focusables.length;
        const next = index < 0 ? (e.shiftKey ? count - 1 : 0)
          : (index + (e.shiftKey ? -1 : 1) + count) % count;
        e.preventDefault();
        focusables[next].focus();
        return;
      }

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const keys = orderedVisibleOptions.map(o => o.key);
        if (keys.length === 0) return;
        const active = document.activeElement;
        const currentIdx = keys.findIndex(k => optionRefs.current[k] === active);
        // Let typing inside search box move down into the list on ArrowDown.
        const tag = (active as HTMLElement | null)?.tagName?.toLowerCase();
        if (tag === 'input' && e.key === 'ArrowUp') return;
        e.preventDefault();
        let nextIdx: number;
        if (currentIdx < 0) {
          nextIdx = e.key === 'ArrowDown' ? 0 : keys.length - 1;
        } else {
          nextIdx = e.key === 'ArrowDown'
            ? (currentIdx + 1) % keys.length
            : (currentIdx - 1 + keys.length) % keys.length;
        }
        const nextEl = optionRefs.current[keys[nextIdx]];
        if (nextEl && typeof nextEl.focus === 'function') {
          try { nextEl.focus(); } catch {}
        }
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [visible, orderedVisibleOptions, handleClose]);

  const handleSelectOption = async (opt: PickerOptionItem) => {
    if (!gate.allowed || isLocked) return;
    if (opt.selected) {
      handleClose(true);
      return;
    }
    setSameSourceError(null);

    // Same-source Official → Official model change uses fast hot config patch when provided.
    if (
      opt.kind === 'official_account'
      && projection.status === 'official_account'
      && onSwitchOfficialModel
    ) {
      const warning = officialModelWarning?.(opt.model);
      if (warning) {
        setSameSourceError(warning);
        setLiveMessage(warning);
        return;
      }
      setSameSourceBusyModel(opt.model);
      setLiveMessage(`正在切换模型 ${opt.model}`);
      try {
        const ok = await onSwitchOfficialModel(opt.model);
        if (ok !== false) {
          setLiveMessage(`已切换至 官方账号 ${opt.model}`);
          handleClose(true);
        } else {
          setSameSourceError('未切换，请重试');
          setLiveMessage('未切换，请重试');
        }
      } catch {
        setSameSourceError('未切换，请重试');
        setLiveMessage('未切换，请重试');
      } finally {
        setSameSourceBusyModel(null);
      }
      return;
    }

    // Cross-source switch (Official ↔ Global Provider, or Global Provider A ↔ B, or Global Provider model change).
    const res = await executeCodexModelSourceSwitch({
      cfg,
      nodeId,
      targetKind: opt.kind,
      targetProviderId: opt.providerId,
      targetProviderLabel: opt.providerLabel,
      targetModel: opt.restoreOfficial ? null : opt.model,
      previousSource: projection.source,
      previousModel: effectiveModel,
      readSnapshot,
      onConfirmed: readback => {
        onConfirmed?.(readback);
      },
      isExternallyLocked: () => externalWriteLocked,
    });
    if (res.status === 'confirmed') {
      setLiveMessage(opt.restoreOfficial ? '已切回官方账号' : `已切换至 ${opt.providerLabel ?? '官方账号'} ${opt.model}`);
      handleClose(true);
    }
  };

  const refreshCurrentSource = async () => {
    if (readStatus === 'reading') return;
    const seq = ++readSequence.current;
    setReadStatus('reading');
    // Plain snapshot read only. This must never enter the switch/POST path.
    try {
      const latest = await readSnapshot();
      if (seq === readSequence.current) setReadStatus(latest ? 'done' : 'failed');
    } catch {
      if (seq === readSequence.current) setReadStatus('failed');
    }
  };

  const handleRefreshUnconfirmed = async () => {
    if (refreshingUnconfirmed) return;
    setRefreshingUnconfirmed(true);
    setLiveMessage('正在刷新状态核验');
    try {
      const outcome = await refreshCodexModelSourceSwitch({
        cfg,
        nodeId,
        readSnapshot,
        onConfirmed: readback => {
          onConfirmed?.(readback);
        },
      });
      if (outcome === 'confirmed') {
        setLiveMessage('已确认生效');
      } else if (outcome === 'failed') {
        setLiveMessage('未切换，请重试');
      } else {
        setLiveMessage('仍未确认，请稍后再试');
      }
    } finally {
      setRefreshingUnconfirmed(false);
    }
  };

  if (!visible) return null;

  const surfaceBg = colors.card;
  const textPrimary = pickAccessibleColor(colors.text, surfaceBg, 4.5, colors.text);
  const textSecondary = pickAccessibleColor(colors.textSecondary, surfaceBg, 4.5, colors.text);
  const accentText = pickAccessibleColor(colors.accent, surfaceBg, 4.5, colors.text);
  const accentIcon = pickAccessibleColor(colors.accent, surfaceBg, 3, colors.text);
  const errorText = pickAccessibleColor(colors.failed, surfaceBg, 4.5, colors.text);
  const mutedIcon = pickAccessibleColor(colors.textSecondary, surfaceBg, 3, colors.text);
  const focusRingColor = pickAccessibleColor(colors.accent, surfaceBg, 3, colors.text);
  // Compute notice-banner text/icon contrast against their ACTUAL carrying surfaces (subtleFill / tonalBg) across all 10 themes!
  const subtleBg = colors.subtleFill;
  const subtleTextPrimary = pickAccessibleColor(colors.text, subtleBg, 4.5, colors.text);
  const subtleErrorText = pickAccessibleColor(colors.failed, subtleBg, 4.5, colors.text);
  const subtleErrorIcon = pickAccessibleColor(colors.failed, subtleBg, 3, colors.text);
  const subtleAccentIcon = pickAccessibleColor(colors.accent, subtleBg, 3, colors.text);
  const subtleMutedIcon = pickAccessibleColor(colors.textSecondary, subtleBg, 3, colors.text);
  const tonalTextPrimary = pickAccessibleColor(colors.text, colors.tonalBg, 4.5, colors.text);
  const tonalAccentIcon = pickAccessibleColor(colors.accent, colors.tonalBg, 3, colors.text);

  const isOptionTarget = (opt: PickerOptionItem): 'switching' | 'pending_idle' | 'unconfirmed' | null => {
    if (sameSourceBusyModel && opt.kind === 'official_account' && opt.model === sameSourceBusyModel) {
      return 'switching';
    }
    if (
      switchState.kind === 'switching'
      || switchState.kind === 'pending_idle'
      || switchState.kind === 'unconfirmed'
    ) {
      const kindMatch = switchState.targetKind === opt.kind;
      const provMatch = opt.kind === 'official_account' || switchState.targetProviderId === opt.providerId;
      const modelMatch = !switchState.targetModel || switchState.targetModel === opt.model;
      if (kindMatch && provMatch && modelMatch) {
        return switchState.kind;
      }
    }
    return null;
  };

  const renderOptionRow = (opt: PickerOptionItem, isFirstInGroup: boolean) => {
    const targetPhase = isOptionTarget(opt);
    const rowDisabled = !gate.allowed || (isLocked && targetPhase === null);
    const rowFocused = focusedKey === opt.key;
    const statusLabel =
      targetPhase === 'switching'
        ? '切换中…'
        : targetPhase === 'pending_idle'
          ? '本轮结束后生效'
          : targetPhase === 'unconfirmed'
            ? '尚未确认'
            : null;
    const a11yStateParts = [
      opt.kind === 'official_account' ? '官方账号' : `全局 Provider ${opt.providerLabel ?? ''}`,
      opt.model,
      opt.selected ? '当前已选中' : '',
      statusLabel ?? '',
    ].filter(Boolean);

    const onPressRow = () => {
      if (!rowDisabled) void handleSelectOption(opt);
    };

    return (
      <View key={opt.key}>
        {!isFirstInGroup ? <View style={styles.rowDivider} /> : null}
        <Pressable
          ref={el => { optionRefs.current[opt.key] = el; }}
          testID={opt.testID}
          accessibilityRole="radio"
          accessibilityLabel={a11yStateParts.join('，')}
          accessibilityState={{ checked: opt.selected, disabled: rowDisabled, busy: targetPhase === 'switching' }}
          disabled={rowDisabled}
          onPress={onPressRow}
          onFocus={(e: any) => setFocusedKey(isKeyboardFocusEvent(e) ? opt.key : null)}
          onBlur={() => setFocusedKey(prev => (prev === opt.key ? null : prev))}
          {...(Platform.OS === 'web'
            ? ({
                'aria-checked': opt.selected,
                'aria-disabled': rowDisabled,
                onKeyDown: (e: any) => {
                  if (e?.key === ' ' || e?.key === 'Spacebar') {
                    e.preventDefault?.();
                    onPressRow();
                  }
                },
              } as object)
            : {})}
          style={({ pressed, hovered }: any) => {
            const bg = pressed
              ? colors.groupedRowPressed
              : hovered && !rowDisabled
                ? colors.rowHover
                : opt.selected
                  ? colors.tonalBg
                  : surfaceBg;
            const ringColor = opt.selected
              ? pickAccessibleColor(colors.accent, colors.tonalBg, 3, colors.text)
              : focusRingColor;
            return [
              styles.optionRow,
              { backgroundColor: bg },
              WEB_PRESSABLE_RESET,
              rowFocused && Platform.OS === 'web'
                ? ({ boxShadow: `inset 0 0 0 2px ${ringColor}` } as any)
                : rowFocused
                  ? { borderColor: ringColor, borderWidth: 2 }
                  : null,
            ];
          }}
        >
          {({ pressed, hovered }: any) => {
            const bg = pressed
              ? colors.groupedRowPressed
              : hovered && !rowDisabled
                ? colors.rowHover
                : opt.selected
                  ? colors.tonalBg
                  : surfaceBg;
            const rowTitleColor = pickAccessibleColor(colors.text, bg, 4.5, colors.text);
            const rowSubColor = pickAccessibleColor(colors.textSecondary, bg, 4.5, colors.text);
            const rowAccentColor = pickAccessibleColor(colors.accent, bg, 4.5, colors.text);
            const rowCheckColor = pickAccessibleColor(colors.accent, bg, 3, colors.text);
            return (
              <>
                <View accessible={false} style={styles.optionIcon}>
                  <ProviderMark id={opt.kind === 'official_account' ? 'openai' : opt.providerMark ?? 'custom'} size={20} />
                </View>
                <View style={styles.optionMain}>
                  <Text
                    style={[styles.optionPrimary, { color: rowTitleColor }]}
                    numberOfLines={2}
                    ellipsizeMode="tail"
                    testID={`${opt.testID}-model`}
                  >
                    {opt.model}
                  </Text>
                  {opt.providerLabel ? (
                    <Text
                      style={[styles.optionSecondary, { color: rowSubColor }]}
                      numberOfLines={1}
                      ellipsizeMode="tail"
                      testID={`${opt.testID}-provider`}
                    >
                      {opt.providerLabel}
                    </Text>
                  ) : null}
                </View>
                <View style={styles.optionTrailing}>
                  {targetPhase === 'switching' ? (
                    <View style={styles.statusInline} testID={`${opt.testID}-status`}>
                      <ActivityIndicator
                        size="small"
                        color={rowCheckColor}
                        testID="codex-source-option-spinner"
                      />
                      <Text
                        style={[styles.statusBadgeText, { color: rowAccentColor }]}
                        testID={`${opt.testID}-status-text`}
                      >
                        {statusLabel}
                      </Text>
                    </View>
                  ) : statusLabel ? (
                    <Text
                      style={[styles.statusBadgeText, { color: rowAccentColor }]}
                      testID={`${opt.testID}-status-text`}
                    >
                      {statusLabel}
                    </Text>
                  ) : null}
                  {opt.selected ? (
                    <Ionicons
                      name="checkmark"
                      size={18}
                      color={rowCheckColor}
                      testID={`${opt.testID}-check`}
                    />
                  ) : null}
                </View>
              </>
            );
          }}
        </Pressable>
      </View>
    );
  };

  const renderOfficialSection = () => (
    <View style={styles.groupSection} testID="codex-source-group-official">
      <View style={styles.groupHeaderRow}>
        <Text style={[styles.groupTitle, { color: textSecondary }]} testID="codex-source-group-official-title">
          {officialQuotaSuffix ? `官方账号 · ${officialQuotaSuffix}` : '官方账号'}
        </Text>
      </View>
      <View style={[styles.groupCard, { backgroundColor: surfaceBg, borderColor: colors.border }]}>
        {filteredOfficial.length > 0 ? (
          filteredOfficial.map((opt, idx) => renderOptionRow(opt, idx === 0))
        ) : (
          <View style={styles.emptyBox}>
            <Text style={[styles.emptyText, { color: textSecondary }]}>
              {q ? '无匹配的官方模型' : '节点未上报官方模型列表'}
            </Text>
          </View>
        )}
      </View>
    </View>
  );

  const renderGlobalProvidersSection = () => (
    <View style={styles.groupSection} testID="codex-source-group-providers">
      <View style={styles.groupHeaderRow}>
        <Text style={[styles.groupTitle, { color: textSecondary }]} testID="codex-source-group-providers-title">
          全局 Provider
        </Text>
        <Text style={[styles.groupNote, { color: textSecondary }]} testID="codex-source-group-providers-note">
          使用对应服务的额度
        </Text>
      </View>
      <View style={[styles.groupCard, { backgroundColor: surfaceBg, borderColor: colors.border }]}>
        {providersState.kind === 'loading' ? (
          <View style={styles.loadingBox} testID="codex-source-providers-loading">
            <ActivityIndicator size="small" color={accentIcon} testID="codex-source-providers-spinner" />
            <Text style={[styles.emptyText, { color: textSecondary }]}>正在加载全局 Provider…</Text>
          </View>
        ) : providersState.kind === 'forbidden' ? (
          <View style={styles.emptyBox} testID="codex-source-providers-forbidden">
            <Text style={[styles.emptyText, { color: textSecondary }]}>
              无权查看或管理全局 Provider，请联系管理员
            </Text>
          </View>
        ) : providersState.kind === 'error' ? (
          <View style={styles.emptyBox} testID="codex-source-providers-error">
            <Text style={[styles.emptyText, { color: errorText }]}>全局 Provider 列表加载失败</Text>
            <Pressable
              testID="codex-source-providers-retry"
              accessibilityRole="button"
              accessibilityLabel="重新加载全局 Provider"
              onPress={() => setProviderReloadTick(n => n + 1)}
              style={({ pressed }: any) => [
                styles.inlineActionBtn,
                { backgroundColor: pressed ? colors.groupedRowPressed : colors.subtleFill, borderColor: colors.border },
                WEB_PRESSABLE_RESET,
              ]}
            >
              <Ionicons name="refresh-outline" size={16} color={accentIcon} testID="codex-source-providers-retry-icon" />
              <Text style={[styles.inlineActionText, { color: accentText }]}>重新加载</Text>
            </Pressable>
          </View>
        ) : filteredProviders.length > 0 ? (
          filteredProviders.map((opt, idx) => renderOptionRow(opt, idx === 0))
        ) : providersState.items.length === 0 ? (
          <View style={styles.emptyBox} testID="codex-source-providers-empty">
            <Text style={[styles.emptyText, { color: textSecondary }]}>
              暂无兼容且已验证的全局 Provider（仅显示已启用、有凭据、已验证的 OpenAI 兼容服务）
            </Text>
            {effectiveAuthorized && canManageHubProviders && onOpenHubProviders ? (
              <Pressable
                testID="codex-source-manage-providers"
                accessibilityRole="button"
                accessibilityLabel="去全局 Provider 管理"
                onPress={() => {
                  handleClose(false);
                  onOpenHubProviders();
                }}
                style={({ pressed }: any) => [
                  styles.inlineActionBtn,
                  { backgroundColor: pressed ? colors.groupedRowPressed : colors.tonalBg, borderColor: colors.border },
                  WEB_PRESSABLE_RESET,
                ]}
              >
                <Ionicons name="settings-outline" size={16} color={accentIcon} testID="codex-source-manage-providers-icon" />
                <Text style={[styles.inlineActionText, { color: accentText }]}>去全局 Provider 管理</Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          <View style={styles.emptyBox}>
            <Text style={[styles.emptyText, { color: textSecondary }]}>无匹配的全局 Provider 模型</Text>
          </View>
        )}
      </View>
    </View>
  );

  const sheetMaxHeight = Math.max(320, Math.floor((winHeight - (safe.paddingTop ?? 0) - safeBottom) * 0.85));
  const compactWidth = winWidth <= 360 || uiScale().fontMultiplier >= 1.15;

  return (
    <Modal
      visible={visible}
      transparent
      animationType={desktop ? 'fade' : 'slide'}
      onRequestClose={() => handleClose(true)}
    >
      <ModalKeyboardAvoider scrim="rgba(0,0,0,0.42)" style={desktop ? styles.desktopBackdrop : styles.sheetBackdrop}>
        {/* The web modal may focus its first descendant even at tabIndex -1.
            Keep the backdrop pointer-only. Close and Escape stay accessible. */}
        {Platform.OS === 'web' ? (
          <View
            style={StyleSheet.absoluteFill}
            testID="codex-source-picker-backdrop"
            {...({ 'aria-hidden': true, onClick: () => handleClose(true) } as object)}
          />
        ) : (
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => handleClose(true)}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            testID="codex-source-picker-backdrop"
          />
        )}
        <View
          ref={panelRef}
          testID="codex-source-picker"
          accessibilityViewIsModal
          {...(Platform.OS === 'web'
            ? ({ role: 'dialog', 'aria-modal': true, 'aria-label': '模型与来源' } as object)
            : {})}
          style={[
            desktop
              ? [styles.desktopPanel, elevated('floating'), { maxHeight: Math.min(640, Math.floor(winHeight * 0.82)) }]
              : [
                  styles.mobileSheet,
                  elevated('floating'),
                  {
                    maxHeight: sheetMaxHeight,
                    paddingBottom: Math.max(spacing.md, safeBottom + (safe.paddingBottom ?? 0)),
                  },
                ],
            { backgroundColor: surfaceBg, borderColor: colors.border },
          ]}
        >
          {!desktop ? <View style={[styles.sheetGrabber, { backgroundColor: colors.border }]} /> : null}
          <View style={styles.header}>
            <View style={styles.headerTextCol}>
              <Text style={[styles.title, { color: textPrimary }]} testID="codex-source-picker-title">
                模型与来源
              </Text>
              {showCatalog && gate.allowed ? (
                <Text style={[styles.subtitle, { color: textSecondary }]} testID="codex-source-picker-subtitle">
                  切换会影响此节点之后的请求
                </Text>
              ) : null}
            </View>
            <Pressable
              ref={closeBtnRef}
              testID="codex-source-picker-close"
              accessibilityRole="button"
              accessibilityLabel="关闭"
              onPress={() => handleClose(true)}
              onFocus={(e: any) => setFocusedKey(isKeyboardFocusEvent(e) ? '__close__' : null)}
              onBlur={() => setFocusedKey(prev => (prev === '__close__' ? null : prev))}
              style={({ pressed, hovered }: any) => [
                styles.closeBtn,
                {
                  backgroundColor: pressed
                    ? colors.groupedRowPressed
                    : hovered
                      ? colors.rowHover
                      : colors.subtleFill,
                },
                WEB_PRESSABLE_RESET,
                focusedKey === '__close__' && Platform.OS === 'web'
                  ? ({ boxShadow: `inset 0 0 0 2px ${focusRingColor}` } as any)
                  : null,
              ]}
            >
              <Ionicons name="close" size={18} color={mutedIcon} testID="codex-source-picker-close-icon" />
            </Pressable>
          </View>

          {/* Gate / Degraded / Switch Status Banners (zero fake checkmarks, zero blind retries) */}
          {showCatalog && !gate.allowed && gate.message ? (
            <View
              style={[styles.noticeBanner, { backgroundColor: subtleBg, borderColor: colors.border }]}
              testID={gate.reason === 'unauthorized' ? 'codex-source-readonly-notice' : 'codex-source-upgrade-notice'}
            >
              <Ionicons
                name={gate.reason === 'unauthorized' ? 'lock-closed-outline' : 'arrow-up-circle-outline'}
                size={16}
                color={subtleMutedIcon}
                testID="codex-source-gate-icon"
              />
              <Text style={[styles.noticeText, { color: subtleTextPrimary }]} testID="codex-source-gate-text">
                {gate.message}
              </Text>
            </View>
          ) : null}

          {showCatalog && projection.status === 'unconfirmed' && switchState.kind === 'idle' ? (
            <View
              style={[styles.noticeBanner, { backgroundColor: subtleBg, borderColor: colors.border }]}
              testID="codex-source-unconfirmed-source"
            >
              <Ionicons name="help-circle-outline" size={16} color={subtleMutedIcon} testID="codex-source-unconfirmed-icon" />
              <Text style={[styles.noticeText, { color: subtleTextPrimary }]}>
                {current.model ? `当前模型 ${current.model} · ` : ''}{current.source}
              </Text>
            </View>
          ) : null}

          {switchState.kind === 'pending_idle' ? (
            <View
              style={[styles.noticeBanner, { backgroundColor: colors.tonalBg, borderColor: colors.border }]}
              testID="codex-source-pending-idle"
            >
              <Ionicons name="time-outline" size={16} color={tonalAccentIcon} testID="codex-source-pending-idle-icon" />
              <Text style={[styles.noticeText, { color: tonalTextPrimary }]} testID="codex-source-pending-idle-text">
                本轮结束后生效（{switchState.targetProviderLabel ?? '官方账号'}
                {switchState.targetModel ? ` · ${switchState.targetModel}` : ''}）
              </Text>
              <Pressable
                testID="codex-source-refresh-status"
                accessibilityRole="button"
                accessibilityLabel="刷新状态"
                onPress={() => void handleRefreshUnconfirmed()}
                style={({ pressed }: any) => [
                  styles.refreshSmallBtn,
                  { backgroundColor: pressed ? colors.groupedRowPressed : surfaceBg, borderColor: colors.border },
                  WEB_PRESSABLE_RESET,
                ]}
              >
                <Text style={[styles.inlineActionText, { color: accentText }]} testID="codex-source-refresh-status-text">
                  刷新状态
                </Text>
              </Pressable>
            </View>
          ) : null}

          {switchState.kind === 'unconfirmed' ? (
            <View
              style={[styles.noticeBanner, { backgroundColor: subtleBg, borderColor: colors.border }]}
              testID="codex-source-unconfirmed-banner"
            >
              <Ionicons name="alert-circle-outline" size={16} color={subtleAccentIcon} testID="codex-source-unconfirmed-banner-icon" />
              <Text style={[styles.noticeText, { color: subtleTextPrimary }]} testID="codex-source-unconfirmed-text">
                尚未确认，请只读刷新核验最新状态
              </Text>
              <Pressable
                testID="codex-source-refresh-status"
                accessibilityRole="button"
                accessibilityLabel="尚未确认 · 刷新状态"
                disabled={refreshingUnconfirmed}
                onPress={() => void handleRefreshUnconfirmed()}
                style={({ pressed }: any) => [
                  styles.refreshSmallBtn,
                  { backgroundColor: pressed ? colors.groupedRowPressed : surfaceBg, borderColor: colors.border },
                  WEB_PRESSABLE_RESET,
                ]}
              >
                {refreshingUnconfirmed ? (
                  <ActivityIndicator size="small" color={accentIcon} testID="codex-source-refresh-spinner" />
                ) : (
                  <Text style={[styles.inlineActionText, { color: accentText }]} testID="codex-source-refresh-status-text">
                    尚未确认 · 刷新状态
                  </Text>
                )}
              </Pressable>
            </View>
          ) : null}

          {(switchState.kind === 'failed' || sameSourceError) ? (
            <View
              style={[styles.noticeBanner, { backgroundColor: subtleBg, borderColor: colors.border }]}
              testID="codex-source-error"
            >
              <Ionicons name="close-circle-outline" size={16} color={subtleErrorIcon} testID="codex-source-error-icon" />
              <Text style={[styles.noticeText, { color: subtleErrorText }]} testID="codex-source-error-text">
                {sameSourceError || (switchState.kind === 'failed' ? switchState.message : '未切换，请重试')}
              </Text>
            </View>
          ) : null}

          {externalWriteLocked && !effortPending && switchState.kind === 'idle' ? (
            <View
              style={[styles.noticeBanner, { backgroundColor: subtleBg, borderColor: colors.border }]}
              testID="codex-source-external-lock"
            >
              <ActivityIndicator size="small" color={subtleAccentIcon} testID="codex-source-external-lock-spinner" />
              <Text style={[styles.noticeText, { color: subtleTextPrimary }]}>
                当前节点有其他配置正在切换，请等待完成
              </Text>
            </View>
          ) : null}

          {showCatalog ? <View style={[styles.searchRow, { backgroundColor: colors.subtleFill, borderColor: colors.border }]}>
            <Ionicons name="search-outline" size={16} color={mutedIcon} testID="codex-source-picker-search-icon" />
            <TextInput
              testID="codex-source-picker-search"
              value={query}
              onChangeText={setQuery}
              placeholder={compactWidth ? '搜索模型或 Provider' : '搜索模型名或全局 Provider'}
              placeholderTextColor={textSecondary}
              autoCapitalize="none"
              autoCorrect={false}
              style={[styles.searchInput, { color: textPrimary }]}
            />
            {query ? (
              <Pressable
                testID="codex-source-picker-search-clear"
                accessibilityRole="button"
                accessibilityLabel="清除搜索"
                onPress={() => setQuery('')}
                style={styles.clearSearchBtn}
              >
                <Ionicons name="close-circle" size={16} color={mutedIcon} testID="codex-source-picker-search-clear-icon" />
              </Pressable>
            ) : null}
          </View> : null}

          {/* Single ScrollView layer */}
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            testID="codex-source-picker-scroll"
          >
            {renderEffort && <View style={{ display: q ? 'none' : 'flex', marginBottom: 10 }}>
              {renderEffort(isLocked || !effectiveAuthorized || projection.status === 'unconfirmed')}
            </View>}
            {!showCatalog ? (
              <View testID="codex-source-current" style={styles.currentBlock}>
                <View style={[styles.currentRow, { borderColor: colors.border }]}>
                  <View style={[styles.modelGlyph, { backgroundColor: colors.tonalBg }]}>
                    <Ionicons name="cube-outline" size={22} color={tonalAccentIcon} />
                  </View>
                  <View style={styles.currentMain}>
                    <Text style={[styles.currentCaption, { color: textSecondary }]}>当前模型</Text>
                    <Text selectable style={[styles.currentName, { color: textPrimary }]} testID="codex-source-current-model">
                      {current.model ?? '节点未上报模型'}
                    </Text>
                  </View>
                </View>
                <View style={styles.sourceLine} testID="codex-source-availability">
                  <View style={styles.currentMain}>
                    <Text style={[styles.sourceLabel, { color: textPrimary }]} testID="codex-source-current-label">
                      {current.source}
                    </Text>
                    <Text accessibilityLiveRegion="polite" style={[styles.currentNote, { color: readStatus === 'failed' ? errorText : textSecondary }]}>
                      {readStatus === 'failed' ? '刷新失败，请检查节点连接后重试。'
                        : readStatus === 'reading' ? '正在读取节点状态…'
                        : readStatus === 'done' ? '已刷新，节点暂未提供来源切换。'
                        : '暂无法切换，节点更新后请刷新。'}
                    </Text>
                  </View>
                  <Pressable
                    testID="codex-source-refresh-current"
                    accessibilityRole="button"
                    accessibilityLabel="刷新模型来源"
                    disabled={readStatus === 'reading'}
                    onPress={() => void refreshCurrentSource()}
                    style={({ pressed, hovered }: any) => [
                      styles.readButton, { borderColor: colors.border, backgroundColor: pressed || hovered ? colors.subtleFill : surfaceBg },
                      WEB_PRESSABLE_RESET,
                    ]}
                  >
                    {readStatus === 'reading'
                      ? <ActivityIndicator size="small" color={accentIcon} />
                      : <Ionicons name="refresh-outline" size={16} color={accentIcon} />}
                    <Text style={[styles.inlineActionText, { color: accentText }]}>刷新</Text>
                  </Pressable>
                </View>
              </View>
            ) : prioritizeAlternatives ? (
              <>
                {renderGlobalProvidersSection()}
                {renderOfficialSection()}
              </>
            ) : (
              <>
                {renderOfficialSection()}
                {renderGlobalProvidersSection()}
              </>
            )}
          </ScrollView>

          {/* Stable polite aria-live status region (always mounted while open) */}
          <View
            testID="codex-source-live-region"
            accessibilityLiveRegion="polite"
            {...(Platform.OS === 'web' ? ({ 'aria-live': 'polite', role: 'status' } as object) : {})}
            style={styles.srOnly}
          >
            <Text>{liveMessage}</Text>
          </View>
        </View>
      </ModalKeyboardAvoider>
    </Modal>
  );
}

export interface CodexModelSourceRowCardProps {
  projection: CodexModelSourceProjection;
  effectiveModel?: string | null;
  switchState: CodexSourceSwitchPhase;
  canSwitch: boolean;
  officialExhausted?: boolean;
  onOpenPicker: () => void;
  onSwitchToOfficial?: () => void;
  onRefreshStatus?: () => void;
  testID?: string;
}

/**
 * Shared `模型来源` row card for `NodeDetail → 模型与运行时` (reuses the same source copy,
 * 1-tap return to official account, and pending/unconfirmed/failed inline states).
 */
export function CodexModelSourceRowCard({
  projection: rawProjection,
  effectiveModel,
  switchState,
  canSwitch,
  officialExhausted = false,
  onOpenPicker,
  onSwitchToOfficial,
  onRefreshStatus,
  testID = 'node-model-source',
}: CodexModelSourceRowCardProps) {
  const { colors } = useChatTheme();
  const [, setThemeTick] = useState(0);
  const [kbFocused, setKbFocused] = useState(false);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);
  const fallbackStyles = useMemo(makeFallbackStyles, [colors.bg, colors.card, colors.border]);

  const { projection, activeModel } = resolveConfirmedCodexDisplay({ rawProjection, switchState, rawActiveModel: effectiveModel });
  const detail = codexSourceSummary(projection, activeModel).detail;
  if (!projection.isCodex) return null;

  const surfaceBg = colors.card;
  const textPrimary = pickAccessibleColor(colors.text, surfaceBg, 4.5, colors.text);
  const textSecondary = pickAccessibleColor(colors.textSecondary, surfaceBg, 4.5, colors.text);
  const accentText = pickAccessibleColor(colors.accent, surfaceBg, 4.5, colors.text);
  const accentIcon = pickAccessibleColor(colors.accent, surfaceBg, 3, colors.text);
  const errorText = pickAccessibleColor(colors.failed, surfaceBg, 4.5, colors.text);
  const chevronColor = pickAccessibleColor(colors.textSecondary, surfaceBg, 3, colors.text);
  const focusRingColor = pickAccessibleColor(colors.accent, surfaceBg, 3, colors.text);
  const isBusy = switchState.kind === 'switching' || switchState.kind === 'pending_idle' || switchState.kind === 'unconfirmed';
  const showReturnBtn = projection.status === 'hub_provider' && canSwitch && projection.switchCapable && !!onSwitchToOfficial;

  return (
    <View style={{ paddingTop: spacing.lg }} testID={testID}>
      <Text style={{ color: textSecondary, fontSize: 13, marginBottom: spacing.sm }}>模型来源</Text>
      <View
        style={{
          backgroundColor: surfaceBg,
          borderRadius: radius.surface,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          overflow: 'hidden',
        }}
      >
        <Pressable
          testID={`${testID}-row`}
          accessibilityRole="button"
          accessibilityLabel={`模型与来源，${detail}`}
          onPress={onOpenPicker}
          onFocus={(e: any) => setKbFocused(isKeyboardFocusEvent(e))}
          onBlur={() => setKbFocused(false)}
          style={({ pressed, hovered }: any) => [
            {
              minHeight: 52,
              paddingHorizontal: spacing.lg,
              paddingVertical: 12,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: spacing.sm,
              backgroundColor: pressed
                ? colors.groupedRowPressed
                : hovered
                  ? colors.rowHover
                  : surfaceBg,
            },
            WEB_PRESSABLE_RESET,
            kbFocused && Platform.OS === 'web'
              ? ({ boxShadow: `inset 0 0 0 2px ${focusRingColor}` } as any)
              : null,
          ]}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1, minWidth: 0 }}>
            <Ionicons
              name="swap-horizontal-outline"
              size={18}
              color={accentIcon}
              testID={`${testID}-row-icon`}
            />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={{ color: textPrimary, fontSize: 14, fontWeight: '500' }} numberOfLines={1}>
                模型来源
              </Text>
              <Text
                style={{ color: textSecondary, fontSize: 13 }}
                numberOfLines={2}
                ellipsizeMode="tail"
                testID={`${testID}-detail`}
              >
                {detail}
              </Text>
            </View>
          </View>
          <Ionicons
            name="chevron-forward"
            size={16}
            color={chevronColor}
            testID={`${testID}-row-chevron`}
          />
        </Pressable>

        {showReturnBtn ? (
          <View
            style={{
              paddingHorizontal: spacing.lg,
              paddingBottom: spacing.md,
              paddingTop: spacing.xs,
              gap: spacing.xs,
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: colors.border,
            }}
            testID={`${testID}-global-block`}
          >
            <Text style={{ color: textSecondary, fontSize: 12 }} testID={`${testID}-provider-note`}>
              {`本节点使用 ${projection.providerLabel || projection.providerId || '全局 Provider'}（官方额度暂不消耗）`}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm }}>
              <Pressable
                testID={`${testID}-return-official`}
                accessibilityRole="button"
                accessibilityLabel={officialExhausted ? '切回官方账号，官方额度仍需等待重置' : '切回官方账号'}
                disabled={isBusy}
                onPress={onSwitchToOfficial}
                style={({ pressed, hovered }: any) => [
                  {
                    minHeight: 44,
                    paddingHorizontal: spacing.md,
                    borderRadius: radius.control,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: pressed
                      ? colors.groupedRowPressed
                      : hovered
                        ? colors.rowHover
                        : colors.tonalBg,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: spacing.xs,
                  },
                  WEB_PRESSABLE_RESET,
                ]}
              >
                {switchState.kind === 'switching' ? (
                  <ActivityIndicator size="small" color={accentIcon} testID={`${testID}-return-spinner`} />
                ) : (
                  <Ionicons
                    name="return-up-back-outline"
                    size={16}
                    color={accentIcon}
                    testID={`${testID}-return-icon`}
                  />
                )}
                <Text style={{ color: pickAccessibleColor(colors.accent, colors.tonalBg, 4.5, colors.text), fontSize: 13, fontWeight: '600' }}>
                  {switchState.kind === 'switching' ? '切换中…' : '切回官方账号'}
                </Text>
              </Pressable>
              {officialExhausted ? (
                <Text style={{ color: textSecondary, fontSize: 12 }} testID={`${testID}-return-reset-hint`}>
                  仍需等待重置
                </Text>
              ) : null}
            </View>
          </View>
        ) : null}

        {switchState.kind === 'pending_idle' ? (
          <View
            style={{
              paddingHorizontal: spacing.lg,
              paddingBottom: spacing.md,
              paddingTop: spacing.xs,
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: colors.border,
            }}
            testID={`${testID}-pending-idle`}
          >
            <Text style={{ color: accentText, fontSize: 12, fontWeight: '500' }}>本轮结束后生效</Text>
          </View>
        ) : null}

        {switchState.kind === 'unconfirmed' ? (
          <View
            style={{
              paddingHorizontal: spacing.lg,
              paddingBottom: spacing.md,
              paddingTop: spacing.xs,
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: colors.border,
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: spacing.sm,
            }}
            testID={`${testID}-unconfirmed`}
          >
            <Text style={{ color: textPrimary, fontSize: 12 }}>尚未确认，请只读刷新核验</Text>
            {onRefreshStatus ? (
              <Pressable
                testID={`${testID}-refresh-status`}
                accessibilityRole="button"
                accessibilityLabel="尚未确认 · 刷新状态"
                onPress={onRefreshStatus}
                style={({ pressed }: any) => [
                  {
                    minHeight: 44,
                    paddingHorizontal: spacing.md,
                    borderRadius: radius.control,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: pressed ? colors.groupedRowPressed : colors.subtleFill,
                    justifyContent: 'center',
                  },
                  WEB_PRESSABLE_RESET,
                ]}
              >
                <Text style={{ color: accentText, fontSize: 13, fontWeight: '600' }}>尚未确认 · 刷新状态</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {switchState.kind === 'failed' ? (
          <View
            style={{
              paddingHorizontal: spacing.lg,
              paddingBottom: spacing.md,
              paddingTop: spacing.xs,
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: colors.border,
            }}
            testID={`${testID}-failed`}
          >
            <Text style={{ color: errorText, fontSize: 12, fontWeight: '500' }}>{switchState.message}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const makeStyles = (colors = appColors) => StyleSheet.create({
  desktopBackdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.lg,
  },
  sheetBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  desktopPanel: {
    width: '100%',
    maxWidth: 560,
    borderRadius: radius.surface,
    borderWidth: 1,
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
    overflow: 'hidden',
  },
  mobileSheet: {
    width: '100%',
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    borderTopWidth: 1,
    paddingTop: spacing.sm,
    overflow: 'hidden',
  },
  sheetGrabber: {
    width: 36,
    height: 4,
    borderRadius: radius.pill,
    alignSelf: 'center',
    marginBottom: spacing.sm,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  currentBlock: { gap: spacing.lg },
  currentRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    paddingTop: spacing.sm, paddingBottom: spacing.lg, borderBottomWidth: StyleSheet.hairlineWidth,
  },
  currentMain: { flex: 1, minWidth: 0, gap: 3 },
  modelGlyph: { width: 44, height: 44, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  currentCaption: { fontSize: 13, lineHeight: 18 },
  currentName: { fontSize: 18, lineHeight: 24, fontWeight: '600' },
  sourceLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  sourceLabel: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  currentNote: { fontSize: 13, lineHeight: 19 },
  readButton: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs,
    minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.control, borderWidth: 1,
  },
  headerTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    fontSize: 17,
    lineHeight: 24,
    fontWeight: weight.strong,
  },
  subtitle: {
    fontSize: 12,
    lineHeight: 16,
  },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  noticeBanner: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderRadius: radius.control,
    borderWidth: 1,
  },
  noticeText: {
    flex: 1,
    minWidth: 140,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
  refreshSmallBtn: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.control,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    minHeight: 44,
    borderRadius: radius.control,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    paddingVertical: 8,
  },
  clearSearchBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  scrollContent: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    gap: spacing.md,
  },
  groupSection: {
    gap: spacing.xs,
  },
  groupHeaderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
    paddingHorizontal: 2,
  },
  groupTitle: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  groupNote: {
    fontSize: 12,
    lineHeight: 16,
  },
  groupCard: {
    borderRadius: radius.control,
    borderWidth: 1,
    overflow: 'hidden',
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.border,
    marginLeft: spacing.md + 24 + spacing.sm,
  },
  optionIcon: { width: 24, alignItems: 'center', justifyContent: 'center' },
  optionRow: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  optionMain: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  optionPrimary: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500',
  },
  optionSecondary: {
    fontSize: 12,
    lineHeight: 16,
  },
  optionTrailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexShrink: 0,
  },
  statusInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusBadgeText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  loadingBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    minHeight: 52,
  },
  emptyBox: {
    padding: spacing.md,
    gap: spacing.sm,
  },
  emptyText: {
    fontSize: 13,
    lineHeight: 18,
  },
  inlineActionBtn: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.control,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.xs,
  },
  inlineActionText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  srOnly: {
    position: 'absolute',
    width: 1,
    height: 1,
    overflow: 'hidden',
    opacity: 0,
  },
});
