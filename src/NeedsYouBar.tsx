/**
 * #6134 / #6158 — 桌面 + 手机端「Needs You（需要你）」零噪音聚合顶栏（折叠看总量，展开只筛一次）。
 *
 * 设计与工程护栏（对照 #88004）：
 * - 当 total === 0 或老 Hub（0.9.3 等）不支持 `/api/needs-you` 时，不显示待办控件，手机筛选仍可用。
 * - 仅在组件挂载 + 页面可见（visibilitychange / AppState）+ 窗口聚焦时按 30s 低频增量轮询（ETag 304 零 JSON.parse）；
 *   切后台 / 失焦 / 卸载立即清理定时器并 AbortController 中断在途请求；
 * - 手机端与会话筛选同排，桌面端保留独立入口。展开时总数仅在分类里显示。
 *   内容区跟随列表表面，圆角 12（radius.control）、无描边；
 * - 展开态仅 1 行无底色文字筛选（选中半粗 + 2px accent 下划线），按实测宽度整项分组滑动停靠，首尾内距 ≥ 12、
 *   可滑方向预留 44×44 轻箭头不盖字、点选与键盘聚焦自动滚至整项可见、宽度足够则全部平铺；
 * - 切分类请求 `?kind=reply|alert|approval|failed_task`，按 `(Hub/账号/网络/分类)` 缓存 + 递增 `requestSeq` 丢弃迟到乱序响应；
 *   老 Hub 忽略/不支持 kind 且 `count > 0` 匹配 0 行时保留选中并展示清晰兜底与「重新加载 / 查看全部」，绝不空白。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { formatTabCount } from './conversation-tab';
import {
  AccessibilityInfo,
  ActivityIndicator,
  AppState,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors, onThemeChange, radius, spacing, weight } from './theme';
import { AGENT_LIST_SEAM_METRICS, pickAccessibleOnSurfaces } from './agent-list-seam';
import { useTranslation } from './i18n-react';
import './i18n-needs-you';
import type { HubConfig } from './api';
import {
  computeFilterGroups,
  countForKind,
  fetchNeedsYou,
  isNeedsYouKindUnsupportedHub,
  NEEDS_YOU_KIND_ORDER,
  NEEDS_YOU_POLL_MS,
  NEEDS_YOU_PREVIEW_CAP,
  needsYouKindCacheKey,
  needsYouScopeKey,
  resolveNeedsYouPanelState,
  resolveNeedsYouRoute,
  shouldPollNeedsYou,
  type NeedsYouFilter,
  type NeedsYouItem,
  type NeedsYouKind,
  type NeedsYouSnapshot,
} from './needs-you-api';

export interface NeedsYouBarProps {
  cfg: HubConfig;
  compact?: boolean;
  surface?: string;
  /** 左右外边距，与上方分段条精准对齐（默认手机 16px，桌面侧栏 20px）。 */
  horizontalInset?: number;
  /** 上方是否有分段条：有则距分段条热区底部 4px（+44px 折叠高 +8px 下距 = 56px），无则 8px。 */
  belowTabs?: boolean;
  /** 手机端的会话筛选条。0 项时筛选条独占整行，展开面板不占用筛选条宽度。 */
  inlineTabs?: ReactElement | null;
  iconOnly?: boolean;
  /** 可见性变化通知（0 条或不支持时返回 false，供列表决定首组顶距为 8px 还是由本条承接 56px）。 */
  onVisibilityChange?: (visible: boolean) => void;
  onOpenChat: (alias: string, networkId?: string) => void;
  onOpenNodeDetail: (alias: string) => void;
  onOpenCodexLoginNode?: (alias: string) => void;
  onOpenDm?: (username: string) => void;
  onOpenSkillReview?: () => void;
}

const ARROW_SLOT_W = 44;
const FILTER_EDGE_PAD = 12;
const FILTER_GAP = 4;

function kindIconName(kind: NeedsYouKind): 'chatbubble-ellipses-outline' | 'alert-circle-outline' | 'checkmark-done-circle-outline' | 'warning-outline' {
  if (kind === 'reply') return 'chatbubble-ellipses-outline';
  if (kind === 'alert') return 'alert-circle-outline';
  if (kind === 'approval') return 'checkmark-done-circle-outline';
  return 'warning-outline';
}

function kindLabelKey(kind: NeedsYouKind): 'needsYou.kind.reply' | 'needsYou.kind.alert' | 'needsYou.kind.approval' | 'needsYou.kind.failed_task' {
  if (kind === 'reply') return 'needsYou.kind.reply';
  if (kind === 'alert') return 'needsYou.kind.alert';
  if (kind === 'approval') return 'needsYou.kind.approval';
  return 'needsYou.kind.failed_task';
}

function kindToneColor(kind: NeedsYouKind): string {
  if (kind === 'alert' || kind === 'failed_task') return colors.failed;
  if (kind === 'approval') return colors.accent;
  return colors.textSecondary;
}

function formatShortTime(at: string): string {
  if (!at) return '';
  const m = /(\d{2}:\d{2})/.exec(at);
  return m ? m[1] : '';
}

function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(() => {
    if (Platform.OS !== 'web') return false;
    try {
      const mm = (globalThis as { matchMedia?: (q: string) => { matches: boolean } }).matchMedia;
      return !!mm && mm('(prefers-reduced-motion: reduce)').matches;
    } catch { return false; }
  });
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled?.().then(v => { if (alive) setReduce(!!v); }).catch(() => {});
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', v => { if (alive) setReduce(!!v); });
    return () => { alive = false; sub?.remove?.(); };
  }, []);
  return reduce;
}

export default function NeedsYouBar({
  cfg,
  compact = false,
  surface = colors.card,
  horizontalInset,
  belowTabs = true,
  inlineTabs,
  iconOnly = false,
  onVisibilityChange,
  onOpenChat,
  onOpenNodeDetail,
  onOpenCodexLoginNode,
  onOpenDm,
  onOpenSkillReview,
}: NeedsYouBarProps) {
  const { t } = useTranslation();
  const [themeTick, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);
  const styles = useMemo(makeStyles, [themeTick]);
  const reduceMotion = useReduceMotion();

  const scopeKey = needsYouScopeKey(cfg);
  const [snapshot, setSnapshot] = useState<NeedsYouSnapshot | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState<NeedsYouFilter>('all');
  const [showAll, setShowAll] = useState(false);

  // 按 (Hub, 账号, 网络, 分类) 隔离的分类条目缓存 + 单分类请求态
  const [kindCache, setKindCache] = useState<Record<string, NeedsYouItem[]>>({});
  const [kindLoading, setKindLoading] = useState(false);
  const [kindError, setKindError] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  // 布局实测（水平整组分页 + 桌面宽列/窄列自适应）
  const [filterBarWidth, setFilterBarWidth] = useState(0);
  const [scrollViewportWidth, setScrollViewportWidth] = useState(0);
  const [measuredWidths, setMeasuredWidths] = useState<Record<string, number>>({});
  const [activeGroup, setActiveGroup] = useState(0);

  const toggleRef = useRef<any>(null);
  const listScrollRef = useRef<ScrollView | null>(null);
  const filterScrollRef = useRef<ScrollView | null>(null);
  const aliveRef = useRef(true);
  const activeFilterRef = useRef<NeedsYouFilter>('all');
  const kindSeqRef = useRef(0);
  const kindAbortRef = useRef<AbortController | null>(null);
  const snapshotRef = useRef<NeedsYouSnapshot | null>(null);
  activeFilterRef.current = filter;
  snapshotRef.current = snapshot;

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      kindAbortRef.current?.abort();
    };
  }, []);

  const [pageVisible, setPageVisible] = useState(() => {
    if (typeof document !== 'undefined') return document.visibilityState === 'visible';
    return AppState.currentState === 'active';
  });
  const [windowFocused, setWindowFocused] = useState(() =>
    typeof document === 'undefined' ? true : (typeof document.hasFocus === 'function' ? document.hasFocus() : true));

  // 切换账号 / 网络立即清空旧租户视图态与分类缓存，防止串租户闪烁
  useEffect(() => {
    kindSeqRef.current += 1;
    kindAbortRef.current?.abort();
    setSnapshot(null);
    setExpanded(false);
    setFilter('all');
    setShowAll(false);
    setKindCache({});
    setKindLoading(false);
    setKindError(false);
    setAnnouncement('');
    setMeasuredWidths({});
    setActiveGroup(0);
  }, [scopeKey]);

  // 监听 Web 可见性/焦点与原生前后台状态
  useEffect(() => {
    const cleanups: (() => void)[] = [];
    if (typeof document !== 'undefined' && typeof window !== 'undefined') {
      const onVis = () => setPageVisible(document.visibilityState === 'visible');
      const onFocus = () => setWindowFocused(true);
      const onBlur = () => setWindowFocused(false);
      document.addEventListener('visibilitychange', onVis);
      window.addEventListener('focus', onFocus);
      window.addEventListener('blur', onBlur);
      cleanups.push(() => {
        document.removeEventListener('visibilitychange', onVis);
        window.removeEventListener('focus', onFocus);
        window.removeEventListener('blur', onBlur);
      });
    } else if (typeof AppState?.addEventListener === 'function') {
      const sub = AppState.addEventListener('change', next => {
        const active = next === 'active';
        setPageVisible(active);
        setWindowFocused(active);
      });
      cleanups.push(() => sub.remove());
    }
    return () => {
      for (const fn of cleanups) fn();
    };
  }, []);

  // 展开态支持 Esc 收起并回焦标题按钮（Web 键盘）
  useEffect(() => {
    if (!expanded || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const bar = document.querySelector('[data-testid="needs-you-bar"]');
      const active = document.activeElement;
      if (!bar || !active || !bar.contains(active)) return;
      e.preventDefault();
      setExpanded(false);
      setTimeout(() => { toggleRef.current?.focus?.(); }, 0);
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [expanded]);

  const pollingActive = shouldPollNeedsYou({ mounted: true, pageVisible, windowFocused });

  // 全局无 kind 快照低频增量轮询（独立保留全局 total 与 counts）
  useEffect(() => {
    if (!pollingActive) return;
    let alive = true;
    let inflight: AbortController | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;

    const tick = async () => {
      inflight?.abort();
      const ctrl = new AbortController();
      inflight = ctrl;
      try {
        const res = await fetchNeedsYou(cfg, { signal: ctrl.signal });
        if (!alive || ctrl.signal.aborted) return;
        if (res.kind === 'unsupported') {
          setSnapshot(null);
          if (timer) {
            clearInterval(timer);
            timer = null;
          }
          return;
        }
        if (res.kind === 'ok' || res.kind === 'not_modified') {
          setSnapshot(res.snapshot);
        }
      } catch {
        // 静默忽略后台轮询抖动，绝不弹红条打扰用户
      }
    };

    void tick();
    timer = setInterval(() => { void tick(); }, NEEDS_YOU_POLL_MS);
    return () => {
      alive = false;
      if (timer) clearInterval(timer);
      inflight?.abort();
    };
  }, [scopeKey, pollingActive]);

  // 单分类按需拉取（带 requestSeq 与 scope/filter 守卫，严格丢弃迟到乱序响应）
  const loadKind = useCallback(async (targetKind: NeedsYouKind, isManualReload = false) => {
    const seq = ++kindSeqRef.current;
    kindAbortRef.current?.abort();
    const ctrl = new AbortController();
    kindAbortRef.current = ctrl;
    const cacheKey = needsYouKindCacheKey(scopeKey, targetKind);

    setKindLoading(true);
    setKindError(false);

    try {
      // 老 Hub 已知不支持 ?kind= 且手动重新加载时，重刷默认快照再按类过滤
      if (isNeedsYouKindUnsupportedHub(cfg.serverUrl)) {
        if (isManualReload) {
          const baseRes = await fetchNeedsYou(cfg, { signal: ctrl.signal });
          if (!aliveRef.current || ctrl.signal.aborted || kindSeqRef.current !== seq || activeFilterRef.current !== targetKind) return;
          if (baseRes.kind === 'unsupported') {
            setSnapshot(null);
            return;
          }
          if (baseRes.kind === 'ok' || baseRes.kind === 'not_modified') {
            setSnapshot(baseRes.snapshot);
            const matched = baseRes.snapshot.items.filter(i => i.kind === targetKind);
            setKindCache(prev => ({ ...prev, [cacheKey]: matched }));
          }
        } else {
          const matched = (snapshotRef.current?.items ?? []).filter(i => i.kind === targetKind);
          setKindCache(prev => ({ ...prev, [cacheKey]: matched }));
        }
        if (aliveRef.current && kindSeqRef.current === seq && activeFilterRef.current === targetKind) {
          setKindLoading(false);
          setKindError(false);
        }
        return;
      }

      const res = await fetchNeedsYou(cfg, { kind: targetKind, signal: ctrl.signal });
      if (!aliveRef.current || ctrl.signal.aborted || kindSeqRef.current !== seq || activeFilterRef.current !== targetKind) return;

      if (res.kind === 'unsupported') {
        setSnapshot(null);
        setKindLoading(false);
        return;
      }
      if (res.kind === 'kind_unsupported') {
        const matched = (snapshotRef.current?.items ?? []).filter(i => i.kind === targetKind);
        setKindCache(prev => ({ ...prev, [cacheKey]: matched }));
        setKindLoading(false);
        setKindError(false);
        return;
      }
      const sameKindItems = res.snapshot.items.filter(i => i.kind === targetKind);
      setKindCache(prev => ({ ...prev, [cacheKey]: sameKindItems }));
      if (isManualReload && (res.snapshot.total <= 0 || countForKind(res.snapshot.counts, targetKind) === 0)) {
        setSnapshot(prev => (prev
          ? { ...prev, total: res.snapshot.total, counts: res.snapshot.counts, ...(res.snapshot.total <= 0 ? { items: [] } : {}) }
          : res.snapshot));
      }
      setKindLoading(false);
      setKindError(false);
    } catch {
      if (!aliveRef.current || ctrl.signal.aborted || kindSeqRef.current !== seq || activeFilterRef.current !== targetKind) return;
      setKindLoading(false);
      setKindError(true);
    }
  }, [cfg, scopeKey]);

  const nonZeroKinds = useMemo(
    () => (snapshot ? NEEDS_YOU_KIND_ORDER.filter(k => countForKind(snapshot.counts, k) > 0) : []),
    [snapshot],
  );

  // 全局刷新确认当前选中分类归零时，自动切回「全部」并 polite 播报
  useEffect(() => {
    if (filter !== 'all' && snapshot && countForKind(snapshot.counts, filter) === 0) {
      const kindName = t(kindLabelKey(filter));
      kindSeqRef.current += 1;
      kindAbortRef.current?.abort();
      setFilter('all');
      setShowAll(false);
      setKindLoading(false);
      setKindError(false);
      setActiveGroup(0);
      setAnnouncement(t('needsYou.kindClearedAnnouncement', { kind: kindName }));
    }
  }, [filter, snapshot, t]);

  const filterTabs = useMemo(() => {
    if (!snapshot) return [] as Array<{ key: NeedsYouFilter; label: string; count: number }>;
    return [
      { key: 'all' as const, label: t('needsYou.kind.all'), count: snapshot.total },
      ...nonZeroKinds.map(kind => ({
        key: kind as NeedsYouFilter,
        label: t(kindLabelKey(kind)),
        count: countForKind(snapshot.counts, kind),
      })),
    ];
  }, [snapshot, nonZeroKinds, t]);

  const tabSignature = filterTabs.map(x => `${x.key}:${x.count}`).join('|');
  const allMeasured = filterTabs.length > 0 && filterTabs.every(tab => (measuredWidths[tab.key] ?? 0) > 0);
  const { overflows, groups } = useMemo(() => {
    if (!allMeasured || filterBarWidth <= 0) {
      return { overflows: false, groups: [filterTabs.map((_, i) => i)] };
    }
    const widths = filterTabs.map(tab => measuredWidths[tab.key] ?? 0);
    return computeFilterGroups(widths, filterBarWidth, {
      edgePadding: FILTER_EDGE_PAD,
      gap: FILTER_GAP,
      arrowSlotWidth: ARROW_SLOT_W,
    });
  }, [allMeasured, filterBarWidth, filterTabs, measuredWidths]);

  const safeGroupIdx = Math.max(0, Math.min(activeGroup, Math.max(0, groups.length - 1)));
  useEffect(() => {
    if (safeGroupIdx !== activeGroup) setActiveGroup(safeGroupIdx);
  }, [safeGroupIdx, activeGroup]);

  const scrollToGroup = useCallback((groupIdx: number, instant = false) => {
    const clamped = Math.max(0, Math.min(groupIdx, Math.max(0, groups.length - 1)));
    setActiveGroup(clamped);
    if (overflows && scrollViewportWidth > 0) {
      filterScrollRef.current?.scrollTo({
        x: clamped * scrollViewportWidth,
        y: 0,
        animated: !instant && !reduceMotion,
      });
    }
  }, [groups.length, overflows, scrollViewportWidth, reduceMotion]);

  // 视口宽度或目标分组变化后，立即对齐到整组边界，杜绝半项裁切
  useEffect(() => {
    if (!overflows || scrollViewportWidth <= 0) return;
    const snap = () => {
      filterScrollRef.current?.scrollTo({
        x: safeGroupIdx * scrollViewportWidth,
        y: 0,
        animated: !reduceMotion,
      });
    };
    snap();
    if (Platform.OS === 'web' && typeof requestAnimationFrame === 'function') {
      const raf = requestAnimationFrame(() => {
        filterScrollRef.current?.scrollTo({
          x: safeGroupIdx * scrollViewportWidth,
          y: 0,
          animated: false,
        });
      });
      return () => cancelAnimationFrame(raf);
    }
  }, [overflows, scrollViewportWidth, safeGroupIdx, reduceMotion, tabSignature]);

  const findGroupOfTab = useCallback((tabIdx: number): number => {
    const idx = groups.findIndex(g => g.includes(tabIdx));
    return idx >= 0 ? idx : 0;
  }, [groups]);

  const selectFilter = useCallback((next: NeedsYouFilter, tabIdx?: number) => {
    setFilter(next);
    setShowAll(false);
    setKindError(false);
    listScrollRef.current?.scrollTo({ y: 0, animated: false });
    if (tabIdx !== undefined && overflows) {
      scrollToGroup(findGroupOfTab(tabIdx));
    }
    if (next === 'all') {
      kindSeqRef.current += 1;
      kindAbortRef.current?.abort();
      setKindLoading(false);
      return;
    }
    void loadKind(next, false);
  }, [overflows, scrollToGroup, findGroupOfTab, loadKind]);

  const handleToggleExpand = () => {
    setExpanded(prev => {
      const next = !prev;
      if (next) {
        // 首次/重新展开默认选中「全部」，重置更多与滚动位置
        kindSeqRef.current += 1;
        kindAbortRef.current?.abort();
        setFilter('all');
        setShowAll(false);
        setKindLoading(false);
        setKindError(false);
        setActiveGroup(0);
      }
      return next;
    });
  };

  // 通知父列表本入口当前是否占位（0 条或不支持时释放为 false，让分段条到首组直接收敛为 8px）
  const hasVisibleBar = Boolean(snapshot && snapshot.total > 0);
  useEffect(() => {
    onVisibilityChange?.(hasVisibleBar);
  }, [hasVisibleBar, onVisibilityChange]);
  useEffect(() => () => { onVisibilityChange?.(false); }, [onVisibilityChange]);

  // 0 条或老 Hub 不支持时只保留会话筛选，不为操作按钮预留空位。
  if (!snapshot || snapshot.total <= 0) {
    return inlineTabs ? (
      <View testID="conversation-tabs-bar" style={[styles.inlineRow, { marginHorizontal: horizontalInset, marginTop: spacing.xs }]}>
        {inlineTabs}
      </View>
    ) : null;
  }

  const activeKindCache = filter === 'all' ? undefined : kindCache[needsYouKindCacheKey(scopeKey, filter)];
  const panelState = resolveNeedsYouPanelState({
    snapshot,
    filter,
    showAll,
    kindCacheItems: activeKindCache,
    kindLoading,
    kindError,
    cap: NEEDS_YOU_PREVIEW_CAP,
  });

  const isWideFilterText = compact && filterBarWidth >= 420;
  const sidePad = horizontalInset ?? (compact ? spacing.md : spacing.lg);
  const innerPadX = AGENT_LIST_SEAM_METRICS.needsYouHeaderPadX;
  const secondaryTextColor = pickAccessibleOnSurfaces(
    colors.textSecondary,
    [surface, colors.rowHover, colors.groupedRowPressed],
    4.5,
    colors.text,
  );
  const chevronColor = pickAccessibleOnSurfaces(
    colors.textSecondary,
    [surface, colors.rowHover, colors.groupedRowPressed],
    3.0,
    colors.text,
  );
  const focusRingColor = pickAccessibleOnSurfaces(
    colors.accent,
    [surface, colors.rowHover],
    3.0,
    colors.text,
  );

  const handleOpenItem = (item: NeedsYouItem) => {
    const route = resolveNeedsYouRoute(item, cfg.networkId);
    if (!route) return;
    if (route.kind === 'chat') {
      onOpenChat(route.alias, route.networkId);
    } else if (route.kind === 'dm') {
      onOpenDm?.(route.username);
    } else if (route.kind === 'node') {
      if (route.reason === 'codex_login' && onOpenCodexLoginNode) {
        onOpenCodexLoginNode(route.alias);
      } else {
        onOpenNodeDetail(route.alias);
      }
    } else if (route.kind === 'skill_review') {
      onOpenSkillReview?.();
    }
    setExpanded(false);
  };

  const renderFilterTab = (tab: { key: NeedsYouFilter; label: string; count: number }, tabIdx: number) => {
    const selected = filter === tab.key;
    const webNoWrap = Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : undefined;
    return (
      <Pressable
        key={tab.key}
        testID={tab.key === 'all' ? 'needs-you-filter-all' : `needs-you-filter-${tab.key}`}
        accessibilityRole="tab"
        accessibilityState={{ selected }}
        {...({ 'aria-selected': selected } as any)}
        accessibilityLabel={t('needsYou.filterItemA11y', { kind: tab.label, count: tab.count })}
        onPress={() => selectFilter(tab.key, tabIdx)}
        onFocus={() => {
          if (!overflows) return;
          const targetGrp = findGroupOfTab(tabIdx);
          scrollToGroup(targetGrp, true);
          if (Platform.OS === 'web' && typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => scrollToGroup(targetGrp, true));
          }
        }}
        onLayout={e => {
          const w = Math.ceil(e.nativeEvent.layout.width);
          if (w > 0) {
            setMeasuredWidths(prev => (Math.abs((prev[tab.key] ?? 0) - w) >= 1 ? { ...prev, [tab.key]: w } : prev));
          }
        }}
        style={({ pressed, hovered, focused }: any) => [
          styles.filterTab,
          hovered && { backgroundColor: colors.rowHover },
          focused && [styles.focusRing, { borderColor: focusRingColor }],
          pressed && { backgroundColor: colors.groupedRowPressed },
        ]}
      >
        <View style={styles.filterTabInner}>
          <Text
            dense
            selectable={false}
            numberOfLines={1}
            style={[
              styles.filterText,
              isWideFilterText && styles.filterTextWide,
              webNoWrap,
              { color: selected ? colors.text : secondaryTextColor },
              selected && styles.filterTextSelected,
            ]}
          >
            {tab.label}
          </Text>
          <Text
            dense
            selectable={false}
            numberOfLines={1}
            style={[
              styles.filterCount,
              isWideFilterText && styles.filterTextWide,
              webNoWrap,
              { color: secondaryTextColor },
              selected && styles.filterTextSelected,
            ]}
          >
            {tab.count}
          </Text>
        </View>
        <View
          style={[
            styles.filterUnderline,
            { backgroundColor: selected ? colors.accent : 'transparent' },
          ]}
        />
      </Pressable>
    );
  };

  const actionColor = pickAccessibleOnSurfaces(colors.accent, [colors.railActiveBg, colors.rowHover, colors.groupedRowPressed], 4.5, colors.text);
  // 收起或展开时给计数留同样宽度，避免旁边的筛选按钮跳动。
  const toggleWidth = iconOnly ? 74 : t('needsYou.title').length > 3 ? 124 : 102;
  const canPrev = overflows && safeGroupIdx > 0;
  const canNext = overflows && safeGroupIdx < groups.length - 1;
  const pageW = scrollViewportWidth > 0 ? scrollViewportWidth : Math.max(120, filterBarWidth - (canPrev ? ARROW_SLOT_W : 0) - (canNext ? ARROW_SLOT_W : 0));

  return (
    <View
      testID="needs-you-bar"
      style={[
        styles.wrap,
        {
          paddingHorizontal: sidePad,
          marginTop: inlineTabs ? spacing.xs : belowTabs ? AGENT_LIST_SEAM_METRICS.needsYouTopGapBelowTabs : spacing.sm,
          marginBottom: AGENT_LIST_SEAM_METRICS.needsYouBottomGap,
        },
      ]}
    >
      {/* 屏幕阅读器 polite 播报区（分类归零自动切回全部等状态变化） */}
      <View
        testID="needs-you-live-region"
        accessibilityLiveRegion="polite"
        {...(Platform.OS === 'web' ? ({ 'aria-live': 'polite', role: 'status' } as any) : {})}
        style={styles.srOnly}
      >
        <Text>{announcement}</Text>
      </View>

      <View testID="needs-you-card" style={!inlineTabs && [styles.card, { backgroundColor: surface }]}>
        <View testID={inlineTabs ? 'conversation-tabs-bar' : undefined} style={inlineTabs ? styles.inlineRow : undefined}>
          {inlineTabs}
          <Pressable
            ref={toggleRef}
            testID="needs-you-toggle"
            accessibilityRole="button"
            accessibilityLabel={t(expanded ? 'needsYou.collapse' : 'needsYou.expand', { count: snapshot.total })}
            accessibilityState={{ expanded }}
            {...({ 'aria-expanded': expanded } as any)}
            onPress={handleToggleExpand}
            style={({ pressed, hovered, focused }: any) => [
              styles.header,
              inlineTabs ? [styles.inlineToggle, { width: toggleWidth }] : { paddingHorizontal: innerPadX },
              hovered && { backgroundColor: colors.rowHover },
              pressed && { backgroundColor: colors.groupedRowPressed },
              focused && [styles.focusRing, { borderColor: focusRingColor }],
            ]}
          >
            {inlineTabs ? (
              <View style={[styles.inlineAction, { backgroundColor: colors.railActiveBg }]}>
                {iconOnly ? (
                  <Ionicons name="notifications-outline" color={actionColor} size={16} />
                ) : (
                  <Text dense numberOfLines={1} style={[styles.inlineText, { color: actionColor }]}>{t('needsYou.title')}</Text>
                )}
                {!expanded ? (
                  <Text dense numberOfLines={1} testID="needs-you-total" style={[styles.inlineText, { color: actionColor }]}>
                    {formatTabCount(snapshot.total)}
                  </Text>
                ) : null}
                <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={12} color={actionColor} />
              </View>
            ) : (
              <>
                <View style={styles.headerLeft}>
                  <Text dense numberOfLines={1} style={[styles.title, { color: colors.text }]}>
                    {t('needsYou.title')}
                  </Text>
                  {!expanded ? (
                    <Text dense numberOfLines={1} testID="needs-you-total" style={[styles.totalCount, { color: secondaryTextColor }]}>
                      {t('needsYou.totalCount', { count: snapshot.total })}
                    </Text>
                  ) : null}
                </View>
                <Ionicons
                  name={expanded ? 'chevron-up' : 'chevron-down'}
                  size={16}
                  color={chevronColor}
                />
              </>
            )}
          </Pressable>
        </View>

        {/* 两种入口共用同一份筛选、键盘和列表状态，面板始终使用整行宽度。 */}
        {expanded ? (
          <>
            <View testID="needs-you-sep" style={[styles.cardSep, { backgroundColor: colors.border }]} />
            <View testID="needs-you-panel" style={[styles.panel, inlineTabs && styles.card, { backgroundColor: surface }]}>
          {filterTabs.length > 1 ? (
            <View
              testID="needs-you-filter-bar"
              accessibilityRole="tablist"
              accessibilityLabel={t('needsYou.filterLabel')}
              onLayout={e => {
                const w = Math.floor(e.nativeEvent.layout.width);
                if (w > 0 && Math.abs(w - filterBarWidth) >= 1) setFilterBarWidth(w);
              }}
              style={[styles.filterBarWrap, { borderBottomColor: colors.border }]}
            >
              {canPrev ? (
                <Pressable
                  testID="needs-you-filter-prev"
                  accessibilityRole="button"
                  accessibilityLabel={t('needsYou.filterPrev')}
                  onPress={() => scrollToGroup(safeGroupIdx - 1)}
                  style={({ pressed, hovered, focused }: any) => [
                    styles.arrowBtn,
                    hovered && { backgroundColor: colors.rowHover },
                    focused && styles.focusRing,
                    pressed && { opacity: 0.7 },
                  ]}
                >
                  <Ionicons name="chevron-back" size={16} color={colors.textSecondary} />
                </Pressable>
              ) : null}

              {overflows ? (
                <ScrollView
                  ref={filterScrollRef}
                  testID="needs-you-filter-scroll"
                  horizontal
                  pagingEnabled
                  showsHorizontalScrollIndicator={false}
                  decelerationRate="fast"
                  onLayout={e => {
                    const w = Math.floor(e.nativeEvent.layout.width);
                    if (w > 0 && Math.abs(w - scrollViewportWidth) >= 1) setScrollViewportWidth(w);
                  }}
                  onMomentumScrollEnd={e => {
                    if (pageW > 0) {
                      const idx = Math.round((e.nativeEvent.contentOffset?.x ?? 0) / pageW);
                      setActiveGroup(Math.max(0, Math.min(idx, groups.length - 1)));
                    }
                  }}
                  onScrollEndDrag={e => {
                    if (pageW > 0) {
                      const idx = Math.round((e.nativeEvent.contentOffset?.x ?? 0) / pageW);
                      setActiveGroup(Math.max(0, Math.min(idx, groups.length - 1)));
                    }
                  }}
                  style={styles.filterScrollFlex}
                >
                  {groups.map((groupIndices, gi) => (
                    <View
                      key={`grp-${gi}`}
                      testID={`needs-you-filter-group-${gi}`}
                      style={[styles.filterGroupPage, { width: pageW }]}
                    >
                      {groupIndices.map(tabIdx => renderFilterTab(filterTabs[tabIdx], tabIdx))}
                    </View>
                  ))}
                </ScrollView>
              ) : (
                <View testID="needs-you-filter-group-0" style={styles.filterFlatRow}>
                  {filterTabs.map((tab, idx) => renderFilterTab(tab, idx))}
                </View>
              )}

              {canNext ? (
                <Pressable
                  testID="needs-you-filter-next"
                  accessibilityRole="button"
                  accessibilityLabel={t('needsYou.filterNext')}
                  onPress={() => scrollToGroup(safeGroupIdx + 1)}
                  style={({ pressed, hovered, focused }: any) => [
                    styles.arrowBtn,
                    hovered && { backgroundColor: colors.rowHover },
                    focused && styles.focusRing,
                    pressed && { opacity: 0.7 },
                  ]}
                >
                  <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {panelState.kind === 'loading' ? (
            <View testID="needs-you-kind-loading" accessibilityLiveRegion="polite" style={[styles.stateBox, { paddingHorizontal: innerPadX }]}>
              <ActivityIndicator size="small" color={colors.accent} />
              <Text dense style={[styles.stateText, { color: colors.textSecondary }]}>
                {t('needsYou.loadingKind', { kind: t(kindLabelKey(panelState.filter)) })}
              </Text>
            </View>
          ) : null}

          {panelState.kind === 'error' ? (
            <View testID="needs-you-kind-error" accessibilityLiveRegion="polite" style={[styles.stateCol, { paddingHorizontal: innerPadX }]}>
              <Text dense style={[styles.errorText, { color: colors.failed }]}>
                {t('needsYou.loadError')}
              </Text>
              <View style={styles.stateActions}>
                <Pressable
                  testID="needs-you-reload"
                  accessibilityRole="button"
                  onPress={() => void loadKind(panelState.filter, true)}
                  style={({ pressed, hovered, focused }: any) => [
                    styles.actionBtn,
                    { backgroundColor: colors.subtleFill },
                    hovered && { backgroundColor: colors.rowHover },
                    focused && styles.focusRing,
                    pressed && { opacity: 0.75 },
                  ]}
                >
                  <Text dense style={[styles.actionBtnText, { color: colors.text }]}>{t('needsYou.reload')}</Text>
                </Pressable>
                <Pressable
                  testID="needs-you-view-all"
                  accessibilityRole="button"
                  onPress={() => selectFilter('all', 0)}
                  style={({ pressed, hovered, focused }: any) => [
                    styles.actionBtn,
                    { backgroundColor: 'transparent' },
                    hovered && { backgroundColor: colors.rowHover },
                    focused && styles.focusRing,
                    pressed && { opacity: 0.75 },
                  ]}
                >
                  <Text dense style={[styles.actionBtnText, { color: colors.accent }]}>{t('needsYou.viewAll')}</Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          {panelState.kind === 'legacy_missing' ? (
            <View testID="needs-you-legacy-missing" accessibilityLiveRegion="polite" style={[styles.stateCol, { paddingHorizontal: innerPadX }]}>
              <Text dense style={[styles.legacyText, { color: colors.text }]}>
                {t('needsYou.legacyMissing', {
                  count: panelState.expectedCount,
                  kind: t(kindLabelKey(panelState.filter)),
                })}
              </Text>
              <View style={styles.stateActions}>
                <Pressable
                  testID="needs-you-reload"
                  accessibilityRole="button"
                  onPress={() => void loadKind(panelState.filter, true)}
                  style={({ pressed, hovered, focused }: any) => [
                    styles.actionBtn,
                    { backgroundColor: colors.subtleFill },
                    hovered && { backgroundColor: colors.rowHover },
                    focused && styles.focusRing,
                    pressed && { opacity: 0.75 },
                  ]}
                >
                  <Text dense style={[styles.actionBtnText, { color: colors.text }]}>{t('needsYou.reload')}</Text>
                </Pressable>
                <Pressable
                  testID="needs-you-view-all"
                  accessibilityRole="button"
                  onPress={() => selectFilter('all', 0)}
                  style={({ pressed, hovered, focused }: any) => [
                    styles.actionBtn,
                    { backgroundColor: 'transparent' },
                    hovered && { backgroundColor: colors.rowHover },
                    focused && styles.focusRing,
                    pressed && { opacity: 0.75 },
                  ]}
                >
                  <Text dense style={[styles.actionBtnText, { color: colors.accent }]}>{t('needsYou.viewAll')}</Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          {panelState.kind === 'rows' ? (
            <>
              {panelState.refreshing && filter !== 'all' ? (
                <View testID="needs-you-kind-updating" accessibilityLiveRegion="polite" style={[styles.updatingRow, { paddingHorizontal: innerPadX }]}>
                  <ActivityIndicator size="small" color={colors.textSecondary} />
                  <Text dense style={[styles.updatingText, { color: colors.textSecondary }]}>
                    {t('needsYou.updatingKind', { kind: t(kindLabelKey(filter)) })}
                  </Text>
                </View>
              ) : null}
              <ScrollView
                ref={listScrollRef}
                testID="needs-you-list"
                style={styles.listScroll}
                nestedScrollEnabled
                keyboardShouldPersistTaps="handled"
              >
                {panelState.visible.map((item, idx) => {
                  const tone = kindToneColor(item.kind);
                  const shortTime = formatShortTime(item.at);
                  return (
                    <View key={`${item.kind}:${item.id}`}>
                      {idx > 0 ? (
                        <View style={[styles.rowDivider, { backgroundColor: colors.border, marginHorizontal: innerPadX }]} />
                      ) : null}
                      <Pressable
                        testID={`needs-you-item-${item.id}`}
                        accessibilityRole="button"
                        onPress={() => handleOpenItem(item)}
                        style={({ pressed, hovered, focused }: any) => [
                          styles.itemRow,
                          { paddingHorizontal: innerPadX },
                          hovered && { backgroundColor: colors.rowHover },
                          focused && styles.focusRing,
                          pressed && { opacity: 0.72 },
                        ]}
                      >
                        <Ionicons name={kindIconName(item.kind)} size={16} color={tone} />
                        <View style={styles.itemBody}>
                          <View style={styles.itemTop}>
                            <Text dense numberOfLines={1} ellipsizeMode="tail" style={[styles.itemTitle, { color: colors.text }]}>
                              {item.title}
                            </Text>
                            {shortTime ? (
                              <Text dense style={[styles.itemTime, { color: colors.textSecondary }]}>
                                {shortTime}
                              </Text>
                            ) : null}
                          </View>
                          {item.preview ? (
                            <Text dense numberOfLines={1} ellipsizeMode="tail" style={[styles.itemPreview, { color: colors.textSecondary }]}>
                              {item.preview}
                            </Text>
                          ) : null}
                        </View>
                        <Ionicons name="chevron-forward" size={16} color={chevronColor} />
                      </Pressable>
                    </View>
                  );
                })}
              </ScrollView>

              {panelState.hasMore || (showAll && panelState.filteredTotal > NEEDS_YOU_PREVIEW_CAP) ? (
                <View>
                  <View style={[styles.rowDivider, { backgroundColor: colors.border, marginHorizontal: innerPadX }]} />
                  <Pressable
                    testID="needs-you-show-all"
                    accessibilityRole="button"
                    onPress={() => setShowAll(v => !v)}
                    style={({ pressed, hovered, focused }: any) => [
                      styles.moreBtn,
                      hovered && { backgroundColor: colors.rowHover },
                      pressed && { backgroundColor: colors.groupedRowPressed },
                      focused && [styles.focusRing, { borderColor: focusRingColor }],
                    ]}
                  >
                    <Text dense style={[styles.moreText, { color: colors.accent }]}>
                      {showAll
                        ? t('needsYou.showLess')
                        : t('needsYou.showAll', { count: panelState.filteredTotal })}
                    </Text>
                  </Pressable>
                </View>
              ) : null}
            </>
          ) : null}
        </View>
        </>
      ) : null}
      </View>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  wrap: {
    width: '100%',
  },
  srOnly: {
    position: 'absolute',
    width: 1,
    height: 1,
    overflow: 'hidden',
    opacity: 0,
    pointerEvents: 'none',
  },
  inlineRow: {
    minHeight: AGENT_LIST_SEAM_METRICS.tabsTouchHeight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  inlineToggle: { minWidth: 44, justifyContent: 'center', flexShrink: 0 },
  inlineAction: {
    width: '100%',
    justifyContent: 'center',
    height: AGENT_LIST_SEAM_METRICS.tabsTrackHeight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.pill,
  },
  inlineText: { fontSize: 13, lineHeight: 18, fontWeight: weight.strong, fontVariant: ['tabular-nums'] },
  card: {
    borderRadius: radius.control,
    overflow: 'hidden',
  },
  cardSep: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: AGENT_LIST_SEAM_METRICS.needsYouHeaderPadX,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    paddingVertical: 0,
    borderRadius: radius.control,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: weight.strong,
    flexShrink: 1,
  },
  totalCount: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '400',
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  focusRing: {
    borderWidth: 2,
    borderColor: pickAccessibleOnSurfaces(colors.accent, [colors.card, colors.rowHover], 3.0, colors.text),
  },
  panel: {
    marginTop: 0,
    overflow: 'hidden',
  },
  filterBarWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    borderBottomWidth: 1,
  },
  filterScrollFlex: {
    flex: 1,
    minWidth: 0,
  },
  filterGroupPage: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingHorizontal: FILTER_EDGE_PAD,
    gap: FILTER_GAP,
  },
  filterFlatRow: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingHorizontal: FILTER_EDGE_PAD,
    gap: FILTER_GAP,
  },
  filterTab: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 8,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
    borderWidth: 2,
    borderColor: 'transparent',
    borderRadius: radius.item,
    position: 'relative',
  },
  filterTabInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  filterText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '400',
    flexShrink: 0,
  },
  filterCount: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '400',
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  filterTextWide: {
    fontSize: 14,
    lineHeight: 20,
  },
  filterTextSelected: {
    fontWeight: weight.strong,
  },
  filterUnderline: {
    position: 'absolute',
    left: 6,
    right: 6,
    bottom: 0,
    height: 2,
  },
  arrowBtn: {
    width: ARROW_SLOT_W,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    borderWidth: 2,
    borderColor: 'transparent',
    borderRadius: radius.item,
  },
  listScroll: {
    maxHeight: 336,
  },
  rowDivider: {
    height: 1,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 56,
    paddingVertical: 8,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  itemBody: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  itemTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  itemTitle: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: weight.strong,
    flex: 1,
    minWidth: 0,
  },
  itemTime: {
    fontSize: 13,
    lineHeight: 18,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  itemPreview: {
    fontSize: 13,
    lineHeight: 18,
  },
  stateBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 56,
    paddingVertical: 14,
  },
  stateCol: {
    paddingVertical: 14,
    gap: 10,
  },
  stateText: {
    fontSize: 13,
    lineHeight: 18,
  },
  legacyText: {
    fontSize: 14,
    lineHeight: 20,
  },
  errorText: {
    fontSize: 14,
    lineHeight: 20,
  },
  stateActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  actionBtn: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  actionBtnText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: weight.strong,
  },
  updatingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingTop: 8,
    paddingBottom: 2,
  },
  updatingText: {
    fontSize: 12,
    lineHeight: 16,
  },
  moreBtn: {
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  moreText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: weight.strong,
  },
});
