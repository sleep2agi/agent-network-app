/**
 * #6134 (父卡 #6130 PR 2) — 桌面 + 手机端「Needs You（需要你）」零噪音聚合顶栏。
 *
 * 设计与性能硬护栏：
 * - 当 total === 0 或老 Hub（0.9.3 等）不支持 `/api/needs-you` 时，整块 return null 零占位、零噪音、零报错；
 * - 仅在组件挂载 + 页面可见（visibilitychange / AppState）+ 窗口聚焦时按 30s 低频增量轮询（ETag 304 零 JSON.parse）；
 *   切后台 / 失焦 / 卸载立即清理定时器并 AbortController 中断在途请求；
 * - 默认折叠为一条极简中性苹果风汇总条（需要你 · N + 非零分类角标），点击展开最多 8 条并支持分类筛选与「查看全部」；
 * - 点击条目按 action_target 直达对应 Agent 对话、人类私信、节点详情或 SkillHub 待审核入口。
 */
import { useEffect, useMemo, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors, onThemeChange, radius, spacing, themeMode, type as typeScale, weight } from './theme';
import { mobileGlowActive } from './glow-mode';
import { useTranslation } from './i18n-react';
import './i18n-needs-you';
import type { HubConfig } from './api';
import {
  countForKind,
  fetchNeedsYou,
  filterNeedsYouItems,
  NEEDS_YOU_KIND_ORDER,
  NEEDS_YOU_POLL_MS,
  NEEDS_YOU_PREVIEW_CAP,
  resolveNeedsYouRoute,
  shouldPollNeedsYou,
  type NeedsYouItem,
  type NeedsYouKind,
  type NeedsYouSnapshot,
} from './needs-you-api';

export interface NeedsYouBarProps {
  cfg: HubConfig;
  compact?: boolean;
  onOpenChat: (alias: string, networkId?: string) => void;
  onOpenNodeDetail: (alias: string) => void;
  onOpenCodexLoginNode?: (alias: string) => void;
  onOpenDm?: (username: string) => void;
  onOpenSkillReview?: () => void;
}

function kindIconName(kind: NeedsYouKind): 'chatbubble-ellipses-outline' | 'alert-circle-outline' | 'checkmark-done-circle-outline' | 'warning-outline' {
  if (kind === 'reply') return 'chatbubble-ellipses-outline';
  if (kind === 'alert') return 'alert-circle-outline';
  if (kind === 'approval') return 'checkmark-done-circle-outline';
  return 'warning-outline';
}

function kindLabelKey(kind: NeedsYouKind): string {
  return `needsYou.kind.${kind}`;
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

export default function NeedsYouBar({
  cfg,
  compact = false,
  onOpenChat,
  onOpenNodeDetail,
  onOpenCodexLoginNode,
  onOpenDm,
  onOpenSkillReview,
}: NeedsYouBarProps) {
  const { t } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const scopeKey = `${cfg.profileId ?? ''}|${cfg.serverUrl}|${cfg.token}|${cfg.networkId ?? ''}`;
  const [snapshot, setSnapshot] = useState<NeedsYouSnapshot | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState<'all' | NeedsYouKind>('all');
  const [showAll, setShowAll] = useState(false);

  const [pageVisible, setPageVisible] = useState(() => {
    if (typeof document !== 'undefined') return document.visibilityState === 'visible';
    return AppState.currentState === 'active';
  });
  const [windowFocused, setWindowFocused] = useState(() =>
    typeof document === 'undefined' ? true : (typeof document.hasFocus === 'function' ? document.hasFocus() : true));

  // 切换账号 / 网络立即清空旧租户视图态，防止串租户闪烁
  useEffect(() => {
    setSnapshot(null);
    setExpanded(false);
    setFilter('all');
    setShowAll(false);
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

  const pollingActive = shouldPollNeedsYou({ mounted: true, pageVisible, windowFocused });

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
        setSnapshot(res.snapshot);
      } catch {
        // 静默忽略网络抖动或中断，绝不弹红条打扰用户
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

  const nonZeroKinds = useMemo(
    () => (snapshot ? NEEDS_YOU_KIND_ORDER.filter(k => countForKind(snapshot.counts, k) > 0) : []),
    [snapshot],
  );

  useEffect(() => {
    if (filter !== 'all' && snapshot && countForKind(snapshot.counts, filter) === 0) {
      setFilter('all');
    }
  }, [filter, snapshot]);

  // 零噪音：0 条或老 Hub 不支持时完全不渲染、不占位
  if (!snapshot || snapshot.total <= 0) return null;

  const { visible, filteredTotal, hasMore } = filterNeedsYouItems(
    snapshot.items,
    filter,
    showAll,
    NEEDS_YOU_PREVIEW_CAP,
  );

  const dark = themeMode() === 'dark';
  const glass = mobileGlowActive();
  const cardBg = glass ? colors.card + (dark ? 'cc' : 'dd') : colors.card;
  const hasUrgent = snapshot.counts.alerts > 0 || snapshot.counts.failed_tasks > 0;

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

  return (
    <View
      testID="needs-you-bar"
      style={[
        styles.wrap,
        compact ? styles.wrapCompact : styles.wrapMobile,
      ]}
    >
      <View style={[styles.shell, { backgroundColor: cardBg, borderColor: colors.border }]}>
        <Pressable
          testID="needs-you-toggle"
          accessibilityRole="button"
          accessibilityLabel={t(expanded ? 'needsYou.collapse' : 'needsYou.expand')}
          accessibilityState={{ expanded }}
          onPress={() => setExpanded(v => !v)}
          style={({ pressed, hovered }: any) => [
            styles.header,
            hovered && { backgroundColor: colors.rowHover },
            pressed && { opacity: 0.78 },
          ]}
        >
          <View style={[styles.dot, { backgroundColor: hasUrgent ? colors.failed : colors.accent }]} />
          <Text dense numberOfLines={1} style={[styles.title, { color: colors.text }]}>
            {`${t('needsYou.title')} · ${snapshot.total}`}
          </Text>
          <View style={styles.badges}>
            {nonZeroKinds.slice(0, compact ? 2 : 4).map(kind => {
              const count = countForKind(snapshot.counts, kind);
              const tone = kindToneColor(kind);
              return (
                <View
                  key={kind}
                  testID={`needs-you-badge-${kind}`}
                  style={[styles.badge, { backgroundColor: colors.subtleFill }]}
                >
                  <Text dense numberOfLines={1} style={[styles.badgeText, { color: tone }]}>
                    {`${t(kindLabelKey(kind) as any)} ${count}`}
                  </Text>
                </View>
              );
            })}
          </View>
          <Ionicons
            name={expanded ? 'chevron-up' : 'chevron-down'}
            size={14}
            color={colors.textMuted}
          />
        </Pressable>

        {expanded ? (
          <View testID="needs-you-panel" style={[styles.panel, { borderTopColor: colors.border }]}>
            {nonZeroKinds.length > 1 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.filterRow}
              >
                <Pressable
                  testID="needs-you-filter-all"
                  accessibilityRole="button"
                  accessibilityState={{ selected: filter === 'all' }}
                  onPress={() => { setFilter('all'); setShowAll(false); }}
                  style={[
                    styles.filterPill,
                    { backgroundColor: filter === 'all' ? colors.railActiveBg : colors.subtleFill },
                  ]}
                >
                  <Text dense style={[styles.filterText, { color: filter === 'all' ? colors.accent : colors.textSecondary }]}>
                    {`${t('needsYou.kind.all')} ${snapshot.total}`}
                  </Text>
                </Pressable>
                {nonZeroKinds.map(kind => {
                  const selected = filter === kind;
                  const count = countForKind(snapshot.counts, kind);
                  return (
                    <Pressable
                      key={kind}
                      testID={`needs-you-filter-${kind}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => { setFilter(kind); setShowAll(false); }}
                      style={[
                        styles.filterPill,
                        { backgroundColor: selected ? colors.railActiveBg : colors.subtleFill },
                      ]}
                    >
                      <Text dense style={[styles.filterText, { color: selected ? colors.accent : colors.textSecondary }]}>
                        {`${t(kindLabelKey(kind) as any)} ${count}`}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : null}

            <ScrollView
              style={styles.listScroll}
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
            >
              {visible.map(item => {
                const tone = kindToneColor(item.kind);
                const shortTime = formatShortTime(item.at);
                return (
                  <Pressable
                    key={`${item.kind}:${item.id}`}
                    testID={`needs-you-item-${item.id}`}
                    accessibilityRole="button"
                    onPress={() => handleOpenItem(item)}
                    style={({ pressed, hovered }: any) => [
                      styles.itemRow,
                      { borderTopColor: colors.border },
                      hovered && { backgroundColor: colors.rowHover },
                      pressed && { opacity: 0.72 },
                    ]}
                  >
                    <Ionicons name={kindIconName(item.kind)} size={14} color={tone} />
                    <View style={styles.itemBody}>
                      <View style={styles.itemTop}>
                        <Text dense numberOfLines={1} style={[styles.itemTitle, { color: colors.text }]}>
                          {item.title}
                        </Text>
                        {shortTime ? (
                          <Text dense style={[styles.itemTime, { color: colors.textMuted }]}>
                            {shortTime}
                          </Text>
                        ) : null}
                      </View>
                      {item.preview ? (
                        <Text dense numberOfLines={1} style={[styles.itemPreview, { color: colors.textSecondary }]}>
                          {item.preview}
                        </Text>
                      ) : null}
                    </View>
                    <Ionicons name="chevron-forward" size={13} color={colors.textMuted} />
                  </Pressable>
                );
              })}
            </ScrollView>

            {hasMore || (showAll && filteredTotal > NEEDS_YOU_PREVIEW_CAP) ? (
              <Pressable
                testID="needs-you-show-all"
                accessibilityRole="button"
                onPress={() => setShowAll(v => !v)}
                style={({ pressed }) => [
                  styles.moreBtn,
                  { borderTopColor: colors.border },
                  pressed && { opacity: 0.7 },
                ]}
              >
                <Text dense style={[styles.moreText, { color: colors.accent }]}>
                  {showAll
                    ? t('needsYou.showLess')
                    : t('needsYou.showAll', { count: filteredTotal })}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  wrap: { paddingBottom: spacing.xs },
  wrapCompact: { paddingHorizontal: spacing.sm + 2 },
  wrapMobile: { paddingHorizontal: spacing.md },
  shell: {
    borderRadius: radius.control,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 7,
    minHeight: 34,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  title: {
    fontSize: typeScale.small,
    fontWeight: weight.strong,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  badges: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    overflow: 'hidden',
  },
  badge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.pill,
    flexShrink: 1,
  },
  badgeText: {
    fontSize: 10.5,
    fontWeight: weight.strong,
    fontVariant: ['tabular-nums'],
  },
  panel: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
  },
  filterPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  filterText: {
    fontSize: 11,
    fontWeight: weight.strong,
    fontVariant: ['tabular-nums'],
  },
  listScroll: {
    maxHeight: 280,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 7,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  itemBody: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  itemTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  itemTitle: {
    fontSize: 12,
    fontWeight: weight.strong,
    flex: 1,
    minWidth: 0,
  },
  itemTime: {
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  itemPreview: {
    fontSize: 11.5,
    lineHeight: 15,
  },
  moreBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  moreText: {
    fontSize: 11.5,
    fontWeight: weight.strong,
  },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
