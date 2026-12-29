import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {
  fetchHostSupervisors,
  type HostSupervisorDaemon,
  type HostSupervisorListResult,
  type HubConfig,
} from './api';
import { isTauriDesktop } from './clipboard-attachment';
import { buttonStyle, buttonTextStyle } from './elevation';
import {
  buildHostPickerRows,
  clearHostPickerRestoreState,
  createHostPickerGuard,
  createHostPickerLoadGate,
  ensureUiContrast,
  filterHostPickerRows,
  hostPickerRestoreKey,
  isHostPickerAuthLossError,
  loadHostPickerRestoreState,
  readyHostCounts,
  saveHostPickerRestoreState,
  shouldShowHostPickerSearch,
  type HostPickerDotTone,
  type HostPickerRowModel,
} from './host-supervisor-picker-model';
import { Ionicons } from './icons';
import LocalDaemonSetupCard from './LocalDaemonSetupCard';
import { LOCAL_HUB_PROFILE_ID } from './local-hub';
import { shouldCollapsePickerCli, type LocalDaemonInitialFailure } from './first-run-local-recovery';
import { PANE_BACK_TEST_ID, paneShowsBack } from './pane-header';
import { pointerUi } from './pointer-ui';
import RuntimeLogo from './RuntimeLogo';
import { runtimeBrandMeta, type RuntimeBrand } from './runtime-brand';
import { colors, onThemeChange, radius, spacing } from './theme';
import { Text, TextInput } from './ui-text';
import { usePoll } from './usePoll';

const BRAND_ORDER: RuntimeBrand[] = ['codex', 'opencode', 'claude', 'antigravity', 'grok', 'pi'];
const brandTitle = (brand: RuntimeBrand) => brand === 'antigravity' ? 'AGY' : runtimeBrandMeta(brand).label;

// #6160 — Compact Apple-grouped single-tap server picker ("选服务器"):
// - Single-tap row enters the create-node wizard directly (no radio, no bottom footer, no auto-pick).
// - Preserves query, scroll offset, and row focus on return from wizard.
// - Search bar appears automatically when unfiltered server count >= 5.
// - Strict WCAG contrast across all 5 themes x light/dark; zero opacity dimming on disabled rows.

import { GuideEntry } from './GuidedSetupControls';

export interface HostSupervisorPickerScreenProps {
  onGuide?: () => void;
  cfg: HubConfig;
  onBack: () => void;
  /** Called once when the user actively picks an enterable server row. Absent = static browse-only rows. */
  onPicked?: (daemon: HostSupervisorDaemon) => void;
  /** Tauri desktop workspace: the server sidebar selects this page — no phone back (pane-header.ts). */
  desktop?: boolean;
  /** #6241: 首次启动本机服务安装失败/超时带入的原始原因，供 LocalDaemonSetupCard 原位展示与重试。 */
  initialDaemonFailure?: LocalDaemonInitialFailure | null;
  onClearDaemonFailure?: () => void;
}

const SKELETON_ROWS = 6;
const PICK_LOCK_COOLDOWN_MS = 600;

function resolveDotColor(tone: HostPickerDotTone): string {
  const candidate = {
    running: colors.running,
    blocked: colors.blocked,
    failed: colors.failed,
    rest: colors.rest,
  }[tone];
  return ensureUiContrast(candidate, [colors.card, colors.rowHover], colors.text, 3.0);
}

function resolveChevronColor(): string {
  return ensureUiContrast(colors.textSecondary, [colors.card, colors.rowHover], colors.text, 3.0);
}

function resolveClearIconColor(): string {
  return ensureUiContrast(colors.textSecondary, [colors.subtleFill, colors.rowHover, colors.card], colors.text, 3.0);
}

function resolveFocusRingColor(surfaces: readonly string[]): string {
  return ensureUiContrast(colors.accent, surfaces, colors.text, 3.0);
}

function resolveCopyDoneColor(): string {
  return ensureUiContrast(colors.running, [colors.subtleFill], colors.text, 4.5);
}

function focusRingStyle(ringColor: string, inset = true) {
  if (Platform.OS === 'web') {
    return ({
      outlineStyle: 'none',
      boxShadow: inset ? `inset 0 0 0 2px ${ringColor}` : `0 0 0 2px ${ringColor}`,
    } as any);
  }
  return { borderWidth: 2, borderColor: ringColor };
}

export default function HostSupervisorPickerScreen({
  cfg,
  onBack,
  onPicked,
  onGuide,
  desktop = false,
  initialDaemonFailure = null,
  onClearDaemonFailure,
}: HostSupervisorPickerScreenProps) {
  const [cliDisclosureOpen, setCliDisclosureOpen] = useState(false);
  const restoreKey = hostPickerRestoreKey(cfg.serverUrl, cfg.networkId);
  const initialRestore = useMemo(() => loadHostPickerRestoreState(restoreKey), [restoreKey]);

  const [result, setResult] = useState<HostSupervisorListResult | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [query, setQuery] = useState(initialRestore?.query ?? '');
  const [readyBrand, setReadyBrand] = useState<RuntimeBrand | null>(initialRestore?.readyBrand ?? null);
  const [searchFocused, setSearchFocused] = useState(false);
  const [focusedRowId, setFocusedRowId] = useState<string | null>(null);
  const [expandedDetailIds, setExpandedDetailIds] = useState<Record<string, boolean>>({});
  const [listWidth, setListWidth] = useState(0);

  const daemonsRef = useRef<HostSupervisorDaemon[]>([]);
  const hasGoodDataRef = useRef(false);
  const queryRef = useRef(query);
  const scrollOffsetRef = useRef(initialRestore?.scrollOffset ?? 0);
  const pendingRestoreFocusIdRef = useRef<string | null>(initialRestore?.focusedDaemonId ?? null);
  const pendingRestoreScrollRef = useRef<number | null>(
    initialRestore && initialRestore.scrollOffset > 0 ? initialRestore.scrollOffset : null,
  );
  const scrollViewRef = useRef<ScrollView | null>(null);
  const rowRefs = useRef<Record<string, any>>({});
  const pickGuardRef = useRef(createHostPickerGuard(PICK_LOCK_COOLDOWN_MS));
  const loadGateRef = useRef(createHostPickerLoadGate());
  const mountedRef = useRef(true);
  const prevScopeRef = useRef({
    profileId: cfg.profileId ?? '',
    serverUrl: cfg.serverUrl,
    networkId: cfg.networkId ?? '',
    token: cfg.token,
  });

  useEffect(() => {
    queryRef.current = query;
    saveHostPickerRestoreState(restoreKey, {
      query,
      readyBrand,
      scrollOffset: scrollOffsetRef.current,
      focusedDaemonId: pendingRestoreFocusIdRef.current,
    });
  }, [query, readyBrand, restoreKey]);

  useEffect(() => {
    const prev = prevScopeRef.current;
    const changed =
      prev.profileId !== (cfg.profileId ?? '')
      || prev.serverUrl !== cfg.serverUrl
      || prev.networkId !== (cfg.networkId ?? '')
      || prev.token !== cfg.token;
    if (changed) {
      prevScopeRef.current = {
        profileId: cfg.profileId ?? '',
        serverUrl: cfg.serverUrl,
        networkId: cfg.networkId ?? '',
        token: cfg.token,
      };
      loadGateRef.current.invalidate();
      setReadyBrand(null);
      setQuery('');
      setExpandedDetailIds({});
      scrollOffsetRef.current = 0;
      pendingRestoreScrollRef.current = null;
      pendingRestoreFocusIdRef.current = null;
      daemonsRef.current = [];
      hasGoodDataRef.current = false;
      setResult(null);
      setRefreshError(null);
      setRefreshing(false);
    }
  }, [cfg.profileId, cfg.serverUrl, cfg.networkId, cfg.token]);

  useEffect(() => {
    mountedRef.current = true;
    pickGuardRef.current.reset();
    const loadGate = loadGateRef.current;
    const pickGuard = pickGuardRef.current;
    return () => {
      mountedRef.current = false;
      loadGate.invalidate();
      pickGuard.reset();
    };
  }, []);

  const load = useCallback(async () => {
    const ticket = loadGateRef.current.begin();
    const r = await fetchHostSupervisors(cfg);
    // Strict scope + monotonic sequence gate: discard any stale out-of-order response
    // so an earlier slow poll A can never overwrite a newer 401 auth loss or server removal B.
    if (!mountedRef.current || !loadGateRef.current.isCurrent(ticket)) return;
    if (r.ok) {
      daemonsRef.current = r.daemons;
      hasGoodDataRef.current = true;
      setResult(r);
      setRefreshError(null);
      setRefreshing(false);
      return;
    }

    // Auth / permission loss: immediately withdraw stale server list.
    if (isHostPickerAuthLossError(r.error)) {
      daemonsRef.current = [];
      hasGoodDataRef.current = false;
      clearHostPickerRestoreState(restoreKey);
      setResult(r);
      setRefreshError(null);
      setRefreshing(false);
      return;
    }

    // Hub < preview.8 degrade or initial failure (no previous valid list).
    if (r.unconfirmed || !hasGoodDataRef.current) {
      daemonsRef.current = [];
      setResult(r);
      setRefreshError(null);
      setRefreshing(false);
      return;
    }

    // Transient refresh failure while displaying a valid list: keep list, query & scroll; show retry banner.
    setRefreshError(r.error);
    setRefreshing(false);
  }, [cfg, restoreKey]);

  // 10s foreground poll, same cadence as Agents/Server; never navigates or calls onPicked.
  usePoll(load, 10000, [load]);

  // Web keyboard Esc: clear active search query first before any parent Escape handler.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (queryRef.current.length > 0 || readyBrand)) {
        e.preventDefault();
        e.stopPropagation();
        if (queryRef.current) setQuery('');
        else setReadyBrand(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [readyBrand]);

  const pointer = pointerUi(desktop);
  const refresh = useCallback(() => {
    setRefreshing(true);
    void load();
  }, [load]);
  const headerRefresh = pointer ? { onRefresh: refresh, refreshing } : {};

  const daemons = result && result.ok ? result.daemons : [];
  const allRows = useMemo(
    () =>
      buildHostPickerRows(daemons, Date.now(), {
        hasOnPicked: typeof onPicked === 'function',
        maxNameChars: desktop ? 44 : 34,
      }),
    [daemons, desktop, onPicked],
  );
  const showSearch = shouldShowHostPickerSearch(daemons.length);
  const totals = useMemo(() => readyHostCounts(allRows), [allRows]);
  const filteredRows = useMemo(
    () => (showSearch ? filterHostPickerRows(allRows, query, readyBrand) : allRows),
    [allRows, query, readyBrand, showSearch],
  );
  const hasBlockedRow = useMemo(
    () => allRows.some((r) => r.statusKind === 'blocked'),
    [allRows],
  );

  // Restore scroll position and row focus when returning from wizard.
  useEffect(() => {
    if (!result || !result.ok || filteredRows.length === 0) return;
    const y = pendingRestoreScrollRef.current;
    const targetId = pendingRestoreFocusIdRef.current;
    const shouldScroll = y !== null && !!scrollViewRef.current;
    const shouldFocus = !!targetId && filteredRows.some((r) => r.id === targetId && r.interactive);
    if (!shouldScroll && !shouldFocus) return;
    if (shouldScroll) pendingRestoreScrollRef.current = null;
    if (shouldFocus) pendingRestoreFocusIdRef.current = null;
    requestAnimationFrame(() => {
      if (shouldScroll && y !== null) {
        scrollViewRef.current?.scrollTo({ y, animated: false });
      }
      if (shouldFocus && targetId) {
        const node = rowRefs.current[targetId];
        if (node && typeof node.focus === 'function') {
          try {
            node.focus({ preventScroll: true });
          } catch {
            try { node.focus(); } catch {}
          }
        }
      }
    });
  }, [result, filteredRows]);

  const handleBack = useCallback(() => {
    clearHostPickerRestoreState(restoreKey);
    onBack();
  }, [onBack, restoreKey]);

  const handlePick = useCallback(
    (daemonId: string) => {
      if (!onPicked) return;
      // Re-verify target existence, permission, and availability from the latest daemon list.
      const fresh = pickGuardRef.current.tryPick(daemonId, daemonsRef.current, Date.now(), true);
      if (!fresh) return;
      saveHostPickerRestoreState(restoreKey, {
        query: queryRef.current,
        readyBrand,
        scrollOffset: scrollOffsetRef.current,
        focusedDaemonId: fresh.daemon_node_id,
      });
      onPicked(fresh);
    },
    [onPicked, readyBrand, restoreKey],
  );

  const toggleDiagnostic = useCallback((id: string) => {
    setExpandedDetailIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const entry = onGuide && <View style={{ paddingHorizontal: 16, paddingBottom: 10, alignItems: 'center' }}>
    <GuideEntry compact onPress={onGuide} />
  </View>;
  const contentWrapStyle = desktop ? styles.contentWrapDesktop : styles.contentWrapPhone;
  const searchFocusRing = resolveFocusRingColor([colors.subtleFill, colors.bg, colors.card]);
  const rowFocusRing = resolveFocusRingColor([colors.card, colors.rowHover]);
  const chevronColor = resolveChevronColor();
  const clearIconColor = resolveClearIconColor();

  // ── 1. Initial loading: equal-height skeleton rows ──
  if (!result) {
    return (
      <View style={styles.root}>
        <Header onBack={handleBack} showBack={paneShowsBack(desktop)} title="选服务器" focusRingColor={rowFocusRing} {...headerRefresh} />
        {entry}
        <ScrollView contentContainerStyle={contentWrapStyle}>
          <View style={styles.column}>
            <View testID="picker-skeleton" style={styles.groupCard} accessibilityLabel="正在加载服务器列表">
              {Array.from({ length: SKELETON_ROWS }).map((_, idx) => (
                <View key={idx}>
                  {idx > 0 ? <View style={styles.divider} /> : null}
                  <View style={[styles.row, desktop ? styles.rowDesktop : styles.rowPhone]}>
                    <View style={styles.rowBody}>
                      <View style={[styles.skeletonLine, { width: idx % 2 === 0 ? '48%' : '62%', height: desktop ? 16 : 18 }]} />
                      <View style={[styles.skeletonLine, { width: idx % 2 === 0 ? '74%' : '58%', height: 13, marginTop: 8 }]} />
                    </View>
                  </View>
                </View>
              ))}
            </View>
          </View>
        </ScrollView>
      </View>
    );
  }

  // ── 2. Hub < preview.8 honest degrade ──
  if (!result.ok && result.unconfirmed) {
    return (
      <View style={styles.root}>
        <Header onBack={handleBack} showBack={paneShowsBack(desktop)} title="选服务器" focusRingColor={rowFocusRing} {...headerRefresh} />
        {entry}
        <ScrollView contentContainerStyle={contentWrapStyle}>
          <View style={styles.column}>
            <View style={styles.warnCard}>
              <Text style={styles.warnTitle}>服务器未升级</Text>
              <Text style={styles.warnBody}>{result.error}</Text>
              <Text style={styles.warnHint}>
                当前 Hub 在 设置 → 服务器 → 版本 可见；升级到 0.9.0-preview.8+ 后可使用此功能。
              </Text>
            </View>
          </View>
        </ScrollView>
      </View>
    );
  }

  // ── 3. Initial load error or permission loss (never shown as empty list) ──
  if (!result.ok) {
    return (
      <View style={styles.root}>
        <Header onBack={handleBack} showBack={paneShowsBack(desktop)} title="选服务器" focusRingColor={rowFocusRing} {...headerRefresh} />
        {entry}
        <ScrollView contentContainerStyle={contentWrapStyle}>
          <View style={styles.column}>
            <View testID="picker-error" style={styles.stateCard}>
              <Text style={styles.errorTitle}>无法加载服务器</Text>
              <Text style={styles.stateBody}>{result.error}</Text>
              <Pressable
                testID="picker-retry"
                accessibilityRole="button"
                accessibilityLabel="重试加载服务器列表"
                style={({ pressed, hovered, focused }: any) => [
                  styles.retryBtn,
                  hovered && styles.primaryBtnHover,
                  pressed && styles.btnPressed,
                  focused && focusRingStyle(rowFocusRing, false),
                ]}
                onPress={refresh}
              >
                <Text style={styles.retryBtnText}>重试</Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </View>
    );
  }

  // ── 4. True empty list (count === 0) ──
  if (daemons.length === 0) {
    const localHub = cfg.profileId === LOCAL_HUB_PROFILE_ID && isTauriDesktop();
    return (
      <View style={styles.root}>
        <Header onBack={handleBack} showBack={paneShowsBack(desktop)} title="选服务器" focusRingColor={rowFocusRing} {...headerRefresh} />
        {entry}
        <ScrollView
          contentContainerStyle={contentWrapStyle}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={refresh}
              tintColor={colors.accent}
            />
          }
        >
          <View style={styles.column}>
            {/* app#253 / local-daemon.test.ts contract: desktop + Local Hub renders LocalDaemonSetupCard */}
            {cfg.profileId === LOCAL_HUB_PROFILE_ID && isTauriDesktop() ? <LocalDaemonSetupCard cfg={cfg} initialFailure={initialDaemonFailure} onClearInitialFailure={onClearDaemonFailure} onInstalled={() => { onClearDaemonFailure?.(); setRefreshing(true); void load(); }} /> : null}
            <View testID="picker-empty" style={styles.stateCard}>
              <Text style={styles.stateTitle}>还没有服务器</Text>
              <Text style={styles.stateBody}>
                {localHub
                  ? `请优先使用上方本机服务卡片完成启动，就绪后可${pointer ? '点「刷新」' : '下拉刷新'}查看。`
                  : `服务器可以是你的电脑。在电脑端登录同一个 Hub，点「+」并启动本机服务，再回到这里${pointer ? '点右上角「刷新」' : '下拉刷新'}。`}
              </Text>
              {!desktop || shouldCollapsePickerCli(localHub) ? (
                <View style={styles.cliDisclosureWrap}>
                  <Pressable
                    testID="picker-cli-disclosure-toggle"
                    accessibilityRole="button"
                    accessibilityState={{ expanded: cliDisclosureOpen }} aria-expanded={cliDisclosureOpen}
                    onPress={() => setCliDisclosureOpen(v => !v)}
                    style={({ hovered, focused }: any) => [
                      styles.cliDisclosureToggle,
                      hovered && { backgroundColor: colors.rowHover },
                      focused && focusRingStyle(rowFocusRing, true),
                    ]}
                  >
                    <Ionicons
                      name={cliDisclosureOpen ? 'chevron-down' : 'chevron-forward'}
                      size={15}
                      color={resolveChevronColor()}
                    />
                    <Text style={styles.cliDisclosureText}>用命令行接入电脑</Text>
                  </Pressable>
                  {cliDisclosureOpen ? (
                    <View testID="picker-cli-disclosure-body" style={{ width: '100%', marginTop: 8 }}>
                      <CopyableCommand text="anet daemon up my-daemon" />
                    </View>
                  ) : null}
                </View>
              ) : (
                <CopyableCommand text="anet daemon up my-daemon" />
              )}
              <Pressable
                testID="picker-empty-refresh"
                accessibilityRole="button"
                accessibilityLabel="刷新服务器列表"
                disabled={refreshing}
                style={({ pressed, hovered, focused }: any) => [
                  styles.primaryBtn,
                  hovered && styles.primaryBtnHover,
                  pressed && styles.btnPressed,
                  focused && focusRingStyle(rowFocusRing, false),
                ]}
                onPress={refresh}
              >
                <Text style={styles.primaryBtnText}>{refreshing ? '刷新中…' : '刷新'}</Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </View>
    );
  }

  // ── 5. Main grouped server list (1 or many servers; no auto-pick, no radio, no bottom footer) ──
  const compactSecretBudget = desktop || listWidth >= 340;
  const compactFilters = listWidth < 610 && totals.size >= 3;

  return (
    <View style={styles.root}>
      <Header onBack={handleBack} showBack={paneShowsBack(desktop)} title="选服务器" focusRingColor={rowFocusRing} {...headerRefresh} />
      {entry}
      {refreshError ? (
        <View style={[styles.refreshErrorShell, desktop ? styles.refreshErrorShellDesktop : styles.refreshErrorShellPhone]}>
          <View style={styles.column}>
            <View testID="picker-refresh-error" style={styles.refreshErrorBanner} accessibilityRole="alert">
              <Text style={styles.refreshErrorText} numberOfLines={2}>
                刷新失败：{refreshError}
              </Text>
              <Pressable
                testID="picker-refresh-retry"
                accessibilityRole="button"
                accessibilityLabel="重试刷新"
                onPress={refresh}
                style={({ hovered, focused }: any) => [
                  styles.inlineRetryBtn,
                  hovered && styles.inlineRetryBtnHover,
                  focused && focusRingStyle(rowFocusRing, true),
                ]}
              >
                <Text style={styles.inlineRetryText}>重试</Text>
              </Pressable>
            </View>
          </View>
        </View>
      ) : null}
      <ScrollView
        ref={scrollViewRef}
        testID="picker-scroll"
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={32}
        onScroll={(e) => {
          scrollOffsetRef.current = e.nativeEvent.contentOffset.y;
        }}
        contentContainerStyle={contentWrapStyle}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refresh}
            tintColor={colors.accent}
          />
        }
      >
        <View
          style={styles.column}
          onLayout={(e) => {
            const w = e.nativeEvent.layout.width;
            if (Math.abs(w - listWidth) > 2) setListWidth(w);
          }}
        >
          {showSearch ? (
            <View
              testID="picker-search-wrap"
              style={[
                styles.searchWrap,
                searchFocused && focusRingStyle(searchFocusRing, true),
              ]}
            >
              <View pointerEvents="none" style={styles.searchIconWrap}>
                <Ionicons name="search-outline" size={18} color={clearIconColor} />
              </View>
              <TextInput
                testID="picker-search-input"
                value={query}
                onChangeText={setQuery}
                placeholder={totals.size ? '搜索服务器、主机名或运行时' : `搜索 ${daemons.length} 台服务器`}
                placeholderTextColor={colors.textSecondary}
                autoFocus={false}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                accessibilityLabel={`搜索 ${daemons.length} 台服务器`}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setSearchFocused(false)}
                style={[
                  styles.searchInput,
                  query.length > 0 ? styles.searchInputWithClear : styles.searchInputFull,
                  Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null,
                ]}
              />
              {query.length > 0 ? (
                <Pressable
                  testID="picker-search-clear"
                  accessibilityRole="button"
                  accessibilityLabel="清空搜索"
                  onPress={() => setQuery('')}
                  style={({ hovered, focused }: any) => [
                    styles.searchClearBtn,
                    hovered && styles.searchClearHover,
                    focused && focusRingStyle(searchFocusRing, true),
                  ]}
                >
                  <Ionicons name="close-circle" size={18} color={clearIconColor} />
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {showSearch && (totals.size > 0 || readyBrand) ? (
            <View testID="picker-runtime-filters" style={[styles.filterStrip, compactFilters && styles.filterCompact]}>
              {[null, ...BRAND_ORDER.filter(b => totals.has(b) || readyBrand === b)].map(brand => {
                const active = brand === readyBrand;
                const count = brand ? totals.get(brand) ?? 0 : allRows.length;
                const label = brand ? brandTitle(brand) : '全部';
                return (
                  <Pressable key={brand ?? 'all'} testID={`picker-runtime-${brand ?? 'all'}`}
                    accessibilityRole="button" accessibilityState={{ selected: active }} aria-pressed={active}
                    accessibilityLabel={brand ? `${runtimeBrandMeta(brand).label} 就绪，${count} 台服务器` : `全部 ${count} 台服务器`}
                    onPress={() => setReadyBrand(active ? null : brand)}
                    style={({ focused, hovered, pressed }: any) => [
                      styles.filterHit, compactFilters && styles.filterTile,
                      compactFilters && brand === 'opencode' && { flexGrow: 1.4 },
                      compactFilters && brand === 'claude' && { flexGrow: 1.1 },
                      (hovered || pressed) && styles.rowHover,
                      active && styles.filterSelected, focused && focusRingStyle(rowFocusRing, true),
                    ]}>
                    <View style={styles.filterTop}>
                      {brand ? <RuntimeLogo brand={brand} size={compactFilters ? 16 : 15} />
                        : compactFilters ? <Ionicons name="grid-outline" size={15} color={colors.textSecondary} /> : null}
                      {!compactFilters ? <Text style={[styles.filterText, active && styles.filterStrong]}>{label}</Text> : null}
                      <Text style={styles.filterCount}>{count}</Text>
                    </View>
                    {compactFilters ? <Text style={[styles.tileText, active && styles.filterStrong]}>{label}</Text> : null}
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {filteredRows.length === 0 ? (
            <View testID="picker-search-empty" style={styles.stateCard}>
              <Text style={styles.stateTitle}>没有匹配的服务器</Text>
              <Text style={styles.stateBody}>{readyBrand
                ? `暂时没有${query.trim() ? `符合「${query.trim()}」且 ` : ' '}${brandTitle(readyBrand)} 已就绪的服务器。`
                : `未找到包含「${query.trim()}」的服务器。`}</Text>
              <Pressable
                testID="picker-clear-search-btn"
                accessibilityRole="button"
                accessibilityLabel={readyBrand ? '清除筛选' : '清空搜索'}
                onPress={() => { setQuery(''); setReadyBrand(null); }}
                style={({ pressed, hovered, focused }: any) => [
                  styles.primaryBtn,
                  hovered && styles.primaryBtnHover,
                  pressed && styles.btnPressed,
                  focused && focusRingStyle(rowFocusRing, false),
                ]}
              >
                <Text style={styles.primaryBtnText}>{readyBrand ? '清除筛选' : '清空搜索'}</Text>
              </Pressable>
            </View>
          ) : (
            <View testID="picker-group-card" style={styles.groupCard}>
              {filteredRows.map((row, idx) => (
                <View key={row.id}>
                  {idx > 0 ? <View style={styles.divider} /> : null}
                  <ServerRow
                    row={row}
                    readyBrand={showSearch ? readyBrand : null}
                    width={listWidth}
                    desktop={desktop}
                    pointer={pointer}
                    compactSecretBudget={compactSecretBudget}
                    chevronColor={chevronColor}
                    focusRingColor={rowFocusRing}
                    focused={focusedRowId === row.id}
                    detailExpanded={!!expandedDetailIds[row.id]}
                    onToggleDetail={toggleDiagnostic}
                    onFocusRow={setFocusedRowId}
                    onPick={handlePick}
                    registerRef={(el) => {
                      if (el) rowRefs.current[row.id] = el;
                      else delete rowRefs.current[row.id];
                    }}
                  />
                </View>
              ))}
            </View>
          )}

          {hasBlockedRow ? (
            <Text testID="picker-blocked-hint" style={styles.listFooterHint}>
              {`部分服务器暂不可创建，修复后可${pointer ? '点右上角「刷新」' : '下拉刷新'}重新检测。`}
            </Text>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

// ── subcomponents ────────────────────────────────────────────────────

function ServerRow({
  row,
  readyBrand,
  width,
  desktop,
  pointer,
  compactSecretBudget,
  chevronColor,
  focusRingColor,
  focused,
  detailExpanded,
  onToggleDetail,
  onFocusRow,
  onPick,
  registerRef,
}: {
  row: HostPickerRowModel;
  readyBrand: RuntimeBrand | null;
  width: number;
  desktop: boolean;
  pointer: boolean;
  compactSecretBudget: boolean;
  chevronColor: string;
  focusRingColor: string;
  focused: boolean;
  detailExpanded: boolean;
  onToggleDetail: (id: string) => void;
  onFocusRow: (id: string | null) => void;
  onPick: (id: string) => void;
  registerRef: (el: any) => void;
}) {
  const dotColor = resolveDotColor(row.dotTone);
  const showSecretNote = !!row.secretNote && (desktop || (compactSecretBudget && row.subtitle.length <= 24));
  const rowSizeStyle = desktop ? styles.rowDesktop : styles.rowPhone;
  const titleSizeStyle = desktop ? styles.rowTitleDesktop : styles.rowTitlePhone;

  const brands = BRAND_ORDER.filter(b => row.readyBrands.includes(b));
  if (readyBrand && brands.includes(readyBrand)) {
    brands.splice(brands.indexOf(readyBrand), 1);
    brands.unshift(readyBrand);
  }
  // Leave room for status, chevron and the remaining count on a narrow phone.
  const visible = brands.slice(0, width >= 560 ? 5 : width >= 416 ? 4 : width >= 338 ? 3 : 2);
  const body = brands.length ? (
    <View style={styles.rowBody}>
      <View style={styles.hostHeading}>
        <Text testID="daemon-card-title" style={[styles.rowTitle, titleSizeStyle, styles.hostTitle]} numberOfLines={2}>{row.displayName}</Text>
        {row.hardware ? <Text style={styles.hostSpecs}>{row.hardware}</Text> : null}
      </View>
      <View testID="daemon-row-subtitle" style={styles.readyLine}>
        <View style={styles.readyMark}>
          <View testID="daemon-health-dot" style={[styles.dot, { marginTop: 0, backgroundColor: dotColor }]} />
          <Text style={styles.hostSpecs}>{row.healthLabel}</Text>
        </View>
        {visible.map(brand => (
          <View key={brand} style={styles.readyName}>
            <RuntimeLogo brand={brand} size={14} />
            <Text style={styles.readyText}>{brandTitle(brand)}</Text>
          </View>
        ))}
        {visible.length < brands.length ? <Text style={styles.hostSpecs}>+{brands.length - visible.length}</Text> : null}
        {showSecretNote ? <Text style={styles.hostSpecs}>{row.secretNote}</Text> : null}
      </View>
    </View>
  ) : (
    <View style={styles.rowBody}>
      <Text testID="daemon-card-title" style={[styles.rowTitle, titleSizeStyle]} numberOfLines={2}>
        {row.displayName}
      </Text>
      <View style={styles.subtitleRow}>
        <View testID="daemon-health-dot" style={[styles.dot, { backgroundColor: dotColor }]} />
        <Text
          testID="daemon-row-subtitle"
          style={styles.subtitleText}
          numberOfLines={row.enterable ? 2 : 3}
        >
          {row.subtitle}
          {showSecretNote ? ` · ${row.secretNote}` : ''}
        </Text>
      </View>
    </View>
  );

  if (row.interactive) {
    const webKeyProps = Platform.OS === 'web'
      ? ({
          onKeyDown: (e: any) => {
            if (e?.key === ' ' || e?.key === 'Spacebar') {
              e.preventDefault?.();
              onPick(row.id);
            }
          },
        } as any)
      : {};
    return (
      <Pressable
        ref={registerRef}
        testID={`daemon-card-${row.id}`}
        accessibilityRole="button"
        accessibilityLabel={row.accessibilityLabel}
        onPress={() => onPick(row.id)}
        onFocus={() => onFocusRow(row.id)}
        onBlur={() => onFocusRow(null)}
        {...webKeyProps}
        style={({ pressed, hovered }: any) => [
          styles.row,
          rowSizeStyle,
          (hovered || pressed) && styles.rowHover,
          focused && focusRingStyle(focusRingColor, true),
          focused && Platform.OS !== 'web' && styles.rowFocusNative,
          Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null,
        ]}
      >
        {body}
        <Ionicons
          testID={`daemon-chevron-${row.id}`}
          name="chevron-forward"
          size={16}
          color={chevronColor}
          style={styles.chevron}
        />
      </Pressable>
    );
  }

  // Static / read-only row (browse-only host OR offline / no-permission / blocked daemon).
  // Never reduces row opacity; preserves expandable diagnostic detail when present.
  return (
    <View
      testID={`daemon-card-${row.id}`}
      accessible={!row.diagnosticDetail}
      accessibilityLabel={row.accessibilityLabel}
      style={[styles.rowStaticWrap, rowSizeStyle]}
    >
      <View style={styles.rowStaticMain}>
        {body}
        {row.diagnosticDetail ? (
          <Pressable
            testID={`daemon-detail-toggle-${row.id}`}
            accessibilityRole="button"
            accessibilityLabel={`${row.fullDisplayName}，${detailExpanded ? '收起诊断原因' : '查看诊断原因'}`}
            accessibilityState={{ expanded: detailExpanded }}
            onPress={() => onToggleDetail(row.id)}
            style={({ hovered, focused }: any) => [
              styles.detailToggleBtn,
              hovered && styles.detailToggleHover,
              focused && focusRingStyle(focusRingColor, true),
            ]}
          >
            <Text style={styles.detailToggleText}>{detailExpanded ? '收起' : '原因'}</Text>
          </Pressable>
        ) : null}
      </View>
      {row.diagnosticDetail && detailExpanded ? (
        <Text testID={`daemon-detail-text-${row.id}`} style={styles.detailText}>
          {`${row.diagnosticDetail} 修复后可${pointer ? '点右上角「刷新」' : '下拉刷新'}重试。`}
        </Text>
      ) : null}
    </View>
  );
}

function Header({
  onBack,
  showBack,
  title,
  focusRingColor,
  onRefresh,
  refreshing = false,
}: {
  onBack: () => void;
  showBack: boolean;
  title: string;
  focusRingColor: string;
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  const refreshBtn = onRefresh ? (
    <HeaderRefresh onRefresh={onRefresh} refreshing={refreshing} focusRingColor={focusRingColor} />
  ) : null;
  return showBack ? (
    <View style={styles.header} testID="screen-header">
      <Pressable
        testID={PANE_BACK_TEST_ID}
        accessibilityRole="button"
        accessibilityLabel="返回"
        style={({ hovered, focused }: any) => [
          styles.headerBack,
          hovered && styles.headerRefreshHover,
          focused && focusRingStyle(focusRingColor, true),
        ]}
        onPress={onBack}
        hitSlop={4}
      >
        <Ionicons name="chevron-back" size={24} color={colors.text} />
      </Pressable>
      <Text style={styles.headerTitle}>{title}</Text>
      {refreshBtn ?? <View style={styles.headerSpacer} />}
    </View>
  ) : (
    <View style={[styles.header, styles.headerWide]} testID="screen-header">
      <Text style={[styles.headerTitle, styles.headerTitleWide]}>{title}</Text>
      {refreshBtn}
    </View>
  );
}

function HeaderRefresh({
  onRefresh,
  refreshing,
  focusRingColor,
}: {
  onRefresh: () => void;
  refreshing: boolean;
  focusRingColor: string;
}) {
  return (
    <Pressable
      testID="picker-refresh"
      accessibilityRole="button"
      accessibilityLabel="刷新"
      disabled={refreshing}
      onPress={onRefresh}
      hitSlop={6}
      style={({ hovered, focused }: any) => [
        styles.headerRefresh,
        hovered && styles.headerRefreshHover,
        focused && focusRingStyle(focusRingColor, true),
      ]}
    >
      {refreshing ? (
        <ActivityIndicator size="small" color={colors.textSecondary} />
      ) : (
        <Ionicons name="refresh-outline" size={16} color={colors.textSecondary} />
      )}
      <Text style={styles.headerRefreshText}>刷新</Text>
    </Pressable>
  );
}

function CopyableCommand({ text }: { text: string }) {
  const [justCopied, setJustCopied] = useState(false);
  const copyDoneColor = resolveCopyDoneColor();
  const onCopy = useCallback(async () => {
    try {
      await Clipboard.setStringAsync(text);
      setJustCopied(true);
      setTimeout(() => setJustCopied(false), 1500);
    } catch {
      // Fail-silent; user can select/copy directly.
    }
  }, [text]);
  return (
    <View style={styles.codeBlock}>
      <Text style={styles.codeText} selectable>
        {text}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={justCopied ? '已复制命令' : '复制初始化命令'}
        onPress={onCopy}
        style={styles.copyBtnHit}
      >
        <Text style={[styles.copyBtn, justCopied && { color: copyDoneColor }]}>
          {justCopied ? '已复制 ✓' : '复制'}
        </Text>
      </Pressable>
    </View>
  );
}

// ── styles ───────────────────────────────────────────────────────────

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bg },
    contentWrapPhone: {
      paddingHorizontal: 16,
      paddingTop: 8,
      paddingBottom: 24,
    },
    contentWrapDesktop: {
      paddingHorizontal: 24,
      paddingTop: 16,
      paddingBottom: 32,
    },
    column: {
      width: '100%',
      maxWidth: 720,
      alignSelf: 'center',
    },

    // Header
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: spacing.sm,
      paddingVertical: 6,
      minHeight: 56,
      borderBottomColor: colors.border,
      borderBottomWidth: 1,
    },
    headerBack: {
      width: 44,
      height: 44,
      borderRadius: radius.item,
      alignItems: 'center',
      justifyContent: 'center',
    },
    headerTitle: {
      color: colors.text,
      fontSize: 17,
      fontWeight: '600',
      flex: 1,
      textAlign: 'center',
    },
    headerSpacer: { width: 44 },
    headerWide: { paddingHorizontal: 24, minHeight: 57 },
    headerTitleWide: { textAlign: 'left' },
    headerRefresh: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      height: 32,
      paddingHorizontal: spacing.sm,
      borderRadius: radius.item,
    },
    headerRefreshHover: { backgroundColor: colors.rowHover },
    headerRefreshText: { color: colors.textSecondary, fontSize: 13 },

    // Search bar (marginTop handled by container top=8 on phone, marginBottom=12;
    // full 44px height belongs to the interactive input + independent 44x44 clear button)
    filterStrip: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs, marginBottom: spacing.sm, marginTop: -spacing.xs },
    filterCompact: { gap: 0, marginHorizontal: -spacing.xs },
    filterHit: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 8, borderRadius: radius.control, borderWidth: 1, borderColor: 'transparent' },
    filterTile: { flexGrow: 1, flexBasis: 0, paddingHorizontal: 0, paddingVertical: 5, gap: 3 },
    filterTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    tileText: { color: colors.text, fontSize: 11, lineHeight: 15, fontWeight: '500' },
    filterSelected: { backgroundColor: colors.tonalBg, borderColor: colors.accent },
    filterText: { color: colors.text, fontSize: 13, fontWeight: '500' },
    filterStrong: { fontWeight: '600' },
    filterCount: { color: colors.textSecondary, fontSize: 12, fontVariant: ['tabular-nums'] },
    hostHeading: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },
    hostTitle: { flex: 1, minWidth: 0 },
    hostSpecs: { color: colors.textSecondary, fontSize: 12, lineHeight: 18, fontVariant: ['tabular-nums'] },
    readyLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 10, rowGap: spacing.xs, marginTop: 5 },
    readyMark: { flexDirection: 'row', alignItems: 'center' },
    readyName: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    readyText: { color: colors.textSecondary, fontSize: 13, lineHeight: 18 },
    searchWrap: {
      position: 'relative',
      flexDirection: 'row',
      alignItems: 'stretch',
      height: 44,
      minHeight: 44,
      borderRadius: radius.control,
      backgroundColor: colors.subtleFill,
      marginBottom: 12,
      overflow: 'hidden',
    },
    searchIconWrap: {
      position: 'absolute',
      left: 12,
      top: 0,
      bottom: 0,
      justifyContent: 'center',
      zIndex: 1,
    },
    searchInput: {
      flex: 1,
      minWidth: 44,
      height: 44,
      minHeight: 44,
      paddingLeft: 38,
      color: colors.text,
      fontSize: 15,
      paddingVertical: 0,
    },
    searchInputFull: {
      paddingRight: 12,
    },
    searchInputWithClear: {
      paddingRight: 4,
    },
    searchClearBtn: {
      width: 44,
      height: 44,
      minWidth: 44,
      minHeight: 44,
      flexShrink: 0,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: radius.item,
    },
    searchClearHover: { backgroundColor: colors.rowHover },

    // Grouped card list (single rounded-16 solid surface, no per-row border/shadow/gap)
    groupCard: {
      backgroundColor: colors.card,
      borderRadius: radius.surface,
      overflow: 'hidden',
    },
    divider: {
      height: 1,
      backgroundColor: colors.border,
      marginLeft: 16,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      backgroundColor: colors.card,
    },
    rowFocusNative: {
      paddingHorizontal: 14,
    },
    rowPhone: {
      minHeight: 80,
      paddingVertical: 15,
    },
    rowDesktop: {
      minHeight: 68,
      paddingVertical: 10,
    },
    rowHover: {
      backgroundColor: colors.rowHover,
    },
    rowStaticWrap: {
      paddingHorizontal: 16,
      justifyContent: 'center',
      backgroundColor: colors.card,
    },
    rowStaticMain: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    rowBody: {
      flex: 1,
      minWidth: 0,
    },
    rowTitle: {
      color: colors.text,
      fontWeight: '600',
    },
    rowTitlePhone: {
      fontSize: 16,
      lineHeight: 22,
    },
    rowTitleDesktop: {
      fontSize: 15,
      lineHeight: 20,
    },
    subtitleRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      marginTop: 5,
    },
    dot: {
      width: 8,
      height: 8,
      borderRadius: radius.pill,
      marginTop: 5,
      marginRight: 6,
      flexShrink: 0,
    },
    subtitleText: {
      color: colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
      flex: 1,
      minWidth: 0,
    },
    chevron: {
      marginLeft: 8,
      flexShrink: 0,
    },
    detailToggleBtn: {
      minWidth: 44,
      minHeight: 44,
      paddingHorizontal: 10,
      marginLeft: 8,
      borderRadius: radius.item,
      alignItems: 'center',
      justifyContent: 'center',
    },
    detailToggleHover: { backgroundColor: colors.rowHover },
    detailToggleText: {
      color: colors.textSecondary,
      fontSize: 13,
      fontWeight: '600',
    },
    detailText: {
      color: colors.textSecondary,
      fontSize: 12,
      lineHeight: 18,
      marginTop: 6,
      paddingLeft: 14,
    },
    listFooterHint: {
      color: colors.textSecondary,
      fontSize: 12,
      lineHeight: 18,
      marginTop: 10,
      paddingHorizontal: 4,
    },

    // Skeleton
    skeletonLine: {
      backgroundColor: colors.subtleFill,
      borderRadius: radius.mark,
    },

    // Refresh failure banner (pinned above scroll so retry never resets scroll position)
    refreshErrorShell: {
      paddingTop: 8,
    },
    refreshErrorShellPhone: {
      paddingHorizontal: 16,
    },
    refreshErrorShellDesktop: {
      paddingHorizontal: 24,
    },
    refreshErrorBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      backgroundColor: colors.card,
      borderRadius: radius.control,
      borderWidth: 1,
      borderColor: colors.border,
      paddingLeft: 14,
      paddingRight: 6,
      paddingVertical: 6,
    },
    refreshErrorText: {
      flex: 1,
      color: colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
    },
    inlineRetryBtn: {
      minWidth: 44,
      minHeight: 44,
      paddingHorizontal: 12,
      borderRadius: radius.item,
      alignItems: 'center',
      justifyContent: 'center',
    },
    inlineRetryBtnHover: { backgroundColor: colors.rowHover },
    inlineRetryText: {
      color: colors.accent,
      fontSize: 13,
      fontWeight: '600',
    },

    // Empty / error / search-empty cards
    stateCard: {
      backgroundColor: colors.card,
      borderRadius: radius.surface,
      padding: 20,
      alignItems: 'center',
    },
    stateTitle: {
      color: colors.text,
      fontSize: 16,
      fontWeight: '600',
      marginBottom: 6,
      textAlign: 'center',
    },
    stateBody: {
      color: colors.textSecondary,
      fontSize: 13,
      lineHeight: 20,
      textAlign: 'center',
      marginBottom: 14,
    },
    errorTitle: {
      color: colors.text,
      fontSize: 16,
      fontWeight: '600',
      marginBottom: 6,
      textAlign: 'center',
    },

    // Primary / retry buttons (keep semantic token names pinned by theme-semantic-contrast.test.ts)
    primaryBtn: {
      ...buttonStyle('primary'),
      minHeight: 44,
      minWidth: 112,
      paddingHorizontal: 18,
      justifyContent: 'center',
      alignItems: 'center',
    },
    primaryBtnHover: { opacity: 0.92 },
    btnPressed: { opacity: 0.8 },
    primaryBtnText: { ...buttonTextStyle('primary') },
    retryBtn: {
      ...buttonStyle('primary'),
      minHeight: 44,
      minWidth: 112,
      paddingHorizontal: 18,
      justifyContent: 'center',
      alignItems: 'center',
    },
    retryBtnText: { ...buttonTextStyle('primary') },

    // Copyable CLI command (true empty onboarding)
    codeBlock: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.sm,
      width: '100%',
      backgroundColor: colors.subtleFill,
      borderRadius: radius.item,
      paddingLeft: spacing.md,
      paddingRight: 4,
      minHeight: 44,
      marginBottom: 14,
    },
    codeText: {
      color: colors.text,
      fontSize: 13,
      flex: 1,
      fontFamily: 'Courier',
    },
    copyBtnHit: {
      minWidth: 44,
      minHeight: 44,
      paddingHorizontal: 10,
      alignItems: 'center',
      justifyContent: 'center',
    },
    copyBtn: { color: colors.accent, fontSize: 13, fontWeight: '600' },
    cliDisclosureWrap: {
      width: '100%',
      alignItems: 'center',
      marginBottom: 14,
    },
    cliDisclosureToggle: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      minHeight: 44,
      paddingHorizontal: 12,
      borderRadius: radius.item,
    },
    cliDisclosureText: {
      color: colors.textSecondary,
      fontSize: 12.5,
      fontWeight: '500',
    },

    // 501 degrade
    warnCard: {
      backgroundColor: colors.card,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: radius.surface,
      padding: 20,
    },
    warnTitle: { color: colors.text, fontSize: 16, fontWeight: '600', marginBottom: 8 },
    warnBody: { color: colors.textSecondary, fontSize: 13, lineHeight: 20, marginBottom: 10 },
    warnHint: { color: colors.textSecondary, fontSize: 12, lineHeight: 18 },
  });

let styles = makeStyles();
onThemeChange(() => {
  styles = makeStyles();
});
