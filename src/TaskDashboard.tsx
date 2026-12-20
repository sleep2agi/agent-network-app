import { t as tr } from './i18n';
import { useTranslation } from './i18n-react';
// 任务页的「仪表盘」视图（#6146 视觉与信息架构重塑）。
// 纯模型在 task-dashboard-model.ts，读 Hub 在 requirements-hub.ts。
// - 零硬编码颜色：全组件（含图表与热力图）严格取当前 theme colors，切换浅/深色与 5 套外观主题即时重算。
// - 首屏顺序：任务视图导航 → 一行筛选（周期 + 项目）→ 绑定所选周期的四项核心指标 → 最近完成。
// - 手机 390px：单张紧凑摘要卡（主数 + 真诚趋势 + 三等列）→ 最近完成（3行）→ 近30天趋势 → 完成榜 → 项目分布 → 12周热力图 → 标签分布。
// - 桌面 1280px+：居中 maxWidth 1200、一行 4 张等高摘要卡 → 12 列网格（7+5 / 6+6 / 整行热力图 / 标签分布），按实际内容区宽度优雅降级。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as ReactNative from 'react-native';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import AliasAvatar from './AliasAvatar';
import type { HubConfig } from './api';
import { colors, onThemeChange, radius, spacing, themeMode, type as typeScale, weight } from './theme';
import { titleText, type ReqColumn, type Requirement, type RequirementProject } from './requirements-model';
import type { RequirementPerson } from './requirement-people';
import { fetchRequirementStats, listAllRequirementsForDashboard } from './requirements-hub';
import { usePoll } from './usePoll';
import { a11yState, cardBg, softShadow, type TaskStyles } from './TaskBoardParts';
import { shortIdLabel } from './task-short-id';
import {
  DASH_DAYS,
  DASH_PERIODS,
  DASH_RECENT,
  agentShare,
  buildAccessibleHeatPalette,
  busiestDay,
  dailyChartMetrics,
  dayStepperAvailability,
  desktopGridMode,
  fromHubStats,
  fromItems,
  heatCells,
  heatmapMonthLabels,
  heroSparkWidth,
  localTimeZone,
  newlyCompleted,
  parseHubStats,
  periodHeroSpec,
  periodStart,
  relativeTime,
  shouldCollapsePeriodControl,
  stepDaySelection,
  streaks,
  type DashCompletion,
  type DashData,
  type DashPeriod,
  type PeriodHeroSpec,
  type PeriodTrendBar,
} from './task-dashboard-model';
import TaskTagStatusChart from './TaskTagStatusChart';
import { inStatsProject, loadedTagSnapshot, parseTagSnapshot, type TagSnapshot } from './task-tag-status';
import { Dot, SelectMenu, type SelectOption } from './TaskSelectMenu';
import type { SelectAnchor } from './task-select-model';

const POLL_MS = 15_000;
const WAIT_HINT_MS = 2500;
const CLIENT_POLL_MS = 60_000;
const PERIOD_KEY: Record<DashPeriod, string> = {
  today: 'dash.today',
  week: 'dash.week',
  month: 'dash.month',
  all: 'dash.all',
};
let lastPeriod: DashPeriod = 'week';

const HERO_MAIN_MIN = 150;
const HERO_SPARK_MAX = 96;
const HERO_SPARK_MIN = 56;
const DESKTOP_MAX_WIDTH = 1200;

type Props = {
  cfg: HubConfig;
  items: readonly Requirement[];
  projects: readonly RequirementProject[] | null;
  people: readonly RequirementPerson[];
  s: TaskStyles;
  phone: boolean;
  statsCapable: boolean;
  onOpen: (id: string) => void;
  projectFilter?: string | null;
  onTagStatus: (tag: string | null, status: ReqColumn) => void;
  onProject: (project: string | null) => void;
};

/** 读数据:Hub stats 或本机估。返回的 data 为 null = 还没读到(加载中或失败，绝不画假 0)。 */
export function useDashData(
  cfg: HubConfig,
  period: DashPeriod,
  statsCapable: boolean,
  storeItems: readonly Requirement[],
  projectFilter: string | null = null,
) {
  const key = JSON.stringify([cfg.serverUrl, cfg.token, cfg.networkId, period, projectFilter]);
  const current = useRef(key);
  current.current = key;
  const [hub, setHub] = useState<{ key: string; period: DashPeriod; raw: unknown } | null>(null);
  const [all, setAll] = useState<{ key: string; rows: Requirement[]; partial: boolean } | null>(null);
  // 周期 A → B → A 时两次 A 的 key 相同，只有最后发出的请求能更新统计和错误。
  const requestId = useRef(0);
  const [notice, setNotice] = useState<{ key: string; error?: string; waiting?: boolean } | null>(null);
  const error = notice?.key === key ? notice.error ?? '' : '';
  const waiting = notice?.key === key && !!notice.waiting;
  const [now, setNow] = useState(() => Date.now());
  const useHub = statsCapable && !(hub && hub.key === key && parseHubStats(hub.raw) === null);
  useEffect(() => () => { requestId.current++; }, [key, useHub]);
  const load = useCallback(async () => {
    const request = ++requestId.current;
    const latest = () => current.current === key && requestId.current === request;
    setNotice(null);
    const timer = setTimeout(() => {
      if (latest()) setNotice({ key, waiting: true });
    }, WAIT_HINT_MS);
    try {
      if (useHub) {
        const raw = await fetchRequirementStats(cfg, {
          from: periodStart(period, Date.now()),
          tz: localTimeZone(),
          days: DASH_DAYS,
          recent: DASH_RECENT,
          projectId: projectFilter,
        });
        if (!latest()) return;
        setHub({ key, period, raw });
      } else {
        const result = await listAllRequirementsForDashboard(cfg);
        if (!latest()) return;
        setAll({ key, ...result });
      }
      setNow(Date.now());
      setNotice(null);
    } catch (e) {
      if (!latest()) return;
      setNotice({ key, error: e instanceof Error ? e.message : String(e) });
    } finally {
      clearTimeout(timer);
    }
  }, [cfg.serverUrl, cfg.token, cfg.networkId, period, projectFilter, key, useHub]);
  usePoll(load, useHub ? POLL_MS : CLIENT_POLL_MS, [load]);
  const data = useMemo<DashData | null>(() => {
    if (useHub) {
      const raw = hub && hub.key === key ? hub.raw : null;
      const stats = parseHubStats(raw);
      if (!stats) return null;
      return projectFilter && !parseTagSnapshot(raw, projectFilter)
        ? fromItems(storeItems.filter(r => inStatsProject(r, projectFilter)), period, now, true)
        : fromHubStats(stats, now);
    }
    if (!all || all.key !== key) return null;
    const merged = new Map(all.rows.map(r => [r.id, r]));
    for (const item of storeItems) merged.set(item.id, item);
    return fromItems(
      [...merged.values()].filter(r => inStatsProject(r, projectFilter)),
      period,
      Math.max(now, Date.now() - 1000),
      all.partial,
    );
  }, [useHub, hub, all, storeItems, period, projectFilter, key, now]);
  const tagSnapshot = useMemo(
    () => parseTagSnapshot(hub?.key === key ? hub.raw : null, projectFilter) ?? loadedTagSnapshot(storeItems, projectFilter),
    [hub, key, storeItems, projectFilter],
  );
  return { data, tagSnapshot, error, waiting, now, reload: load };
}

/** Respect OS / browser reduced-motion preference (DoD #7). */
function useReduceMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (Platform.OS === 'web') {
      const mql = (globalThis as any).window?.matchMedia?.('(prefers-reduced-motion: reduce)');
      return !!mql?.matches;
    }
    return false;
  });
  useEffect(() => {
    if (Platform.OS === 'web') {
      const mql = (globalThis as any).window?.matchMedia?.('(prefers-reduced-motion: reduce)');
      if (!mql) return;
      setReduced(!!mql.matches);
      const onChange = (e: { matches: boolean }) => setReduced(!!e.matches);
      mql.addEventListener?.('change', onChange);
      return () => mql.removeEventListener?.('change', onChange);
    }
    const a11yInfo = (ReactNative as {
      AccessibilityInfo?: {
        isReduceMotionEnabled?: () => Promise<boolean>;
        addEventListener?: (event: string, cb: (v: boolean) => void) => { remove?: () => void };
      };
    }).AccessibilityInfo;
    if (!a11yInfo) return;
    let alive = true;
    a11yInfo.isReduceMotionEnabled?.().then(v => { if (alive) setReduced(!!v); }).catch(() => {});
    const sub = a11yInfo.addEventListener?.('reduceMotionChanged', v => setReduced(!!v));
    return () => { alive = false; sub?.remove?.(); };
  }, []);
  return reduced;
}

/** 进场数字滚动；减动效开启时直接呈现终值（零延迟）。 */
function useCountUp(target: number, reduced: boolean, ms = 420): number {
  const [shown, setShown] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    if (reduced) {
      from.current = target;
      setShown(target);
      return;
    }
    const start = Date.now();
    const a = from.current;
    if (a === target) {
      setShown(target);
      return;
    }
    let raf: any = null;
    const raf$ = (globalThis as any).requestAnimationFrame as ((cb: () => void) => any) | undefined;
    const step = () => {
      const k = Math.min(1, (Date.now() - start) / ms);
      const v = Math.round(a + (target - a) * (1 - Math.pow(1 - k, 3)));
      from.current = v;
      setShown(v);
      if (k < 1) raf = raf$ ? raf$(step) : setTimeout(step, 16);
    };
    step();
    return () => {
      if (raf !== null) {
        if (raf$) (globalThis as any).cancelAnimationFrame?.(raf);
        else clearTimeout(raf);
      }
    };
  }, [target, reduced, ms]);
  return reduced ? target : shown;
}

const personName = (ref: { kind: string; id: string } | null, people: readonly RequirementPerson[]) =>
  ref ? people.find(p => p.kind === ref.kind && p.id === ref.id)?.name || ref.id : tr('dash.unknownPerson');
const md = (date: string) => tr('tasks.monthDay', { m: +date.slice(5, 7), d: +date.slice(8, 10) });
const shortMd = (date: string) => `${+date.slice(5, 7)}/${+date.slice(8, 10)}`;
const relText = (at: number, now: number) => {
  const r = relativeTime(at, now);
  return tr(`rel.${r.key}`, { n: r.n ?? 0, m: r.m ?? 0, d: r.d ?? 0 });
};
const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v * 100)}%`);
const formatSignedPct = (d: number) => `${d > 0 ? '+' : ''}${d}%`;

/** Build honest secondary caption for the primary hero metric (no decorative green/red). */
function heroCaption(spec: PeriodHeroSpec): string {
  const parts: string[] = [];
  if (spec.rangeKey) parts.push(tr(spec.rangeKey));
  if (spec.compare) {
    const base = spec.compare.kind === 'yesterday'
      ? tr('dash.yesterdayN', { n: spec.compare.prev })
      : tr('dash.lastWeekN', { n: spec.compare.prev });
    parts.push(spec.compare.delta !== null ? `${base} · ${formatSignedPct(spec.compare.delta)}` : base);
  }
  return parts.join(' · ');
}

export default function TaskDashboard(props: Props) {
  useTranslation();
  const c = useDashStyles();
  const reduced = useReduceMotion();
  const [period, setPeriodState] = useState<DashPeriod>(lastPeriod);
  const setPeriod = (p: DashPeriod) => { lastPeriod = p; setPeriodState(p); };
  const { data, tagSnapshot, error, waiting, now, reload } = useDashData(
    props.cfg,
    period,
    props.statsCapable,
    props.items,
    props.projectFilter,
  );
  const hero = useMemo(() => (data ? periodHeroSpec(data, period, now) : null), [data, period, now]);

  const toolbar = (
    <DashToolbar
      period={period}
      onPeriod={setPeriod}
      projects={props.projects}
      projectFilter={props.projectFilter ?? null}
      onProject={props.onProject}
      phone={props.phone}
      data={data}
      c={c}
    />
  );

  if (!data || !hero) {
    return (
      <View style={c.root} testID="task-dashboard-shell">
        <View style={props.phone ? c.phoneToolbarWrap : c.desktopShellWrap}>
          {toolbar}
        </View>
        <View style={c.center} testID={error ? 'dash-error' : 'dash-loading'}>
          {error ? (
            <View style={[c.card, c.errorCard]}>
              <Text style={c.errorText}>{tr('dash.loadFailed', { msg: error })}</Text>
              <Pressable
                onPress={() => { void reload(); }}
                accessibilityRole="button"
                accessibilityLabel={tr('dash.retry')}
                testID="dash-retry"
                style={({ pressed, focused }: any) => [
                  c.retryBtn,
                  pressed && c.pressFill,
                  focused && c.focusRing,
                ]}
              >
                <Text style={c.retryText}>{tr('dash.retry')}</Text>
              </Pressable>
            </View>
          ) : (
            <View style={c.waiting} accessibilityLiveRegion="polite">
              <ActivityIndicator color={colors.accent} />
              <Text style={c.loadingText}>{tr('dash.loading')}</Text>
              {waiting ? <Text style={c.waitHint} testID="dash-wait-hint">{tr('dash.waitHint')}</Text> : null}
            </View>
          )}
        </View>
      </View>
    );
  }

  const view: ViewProps = { ...props, data, hero, tagSnapshot, period, now, reduced, c };
  return (
    <View style={c.root} testID="task-dashboard" {...({ dataSet: { dashSource: data.source, dashPeriod: period } } as object)}>
      {error || waiting ? (
        <View style={c.refreshNotice} testID="dash-refresh-notice" accessibilityLiveRegion="polite">
          {error ? <Ionicons name="cloud-offline-outline" size={16} color={colors.textSecondary} /> : <ActivityIndicator color={colors.accent} />}
          <Text style={[c.waitHint, { flexShrink: 1 }]}>{tr(error ? 'dash.refreshFailed' : 'dash.refreshWaiting', { time: new Date(now).toLocaleTimeString() })}</Text>
          {error ? (
            <Pressable accessibilityRole="button" onPress={() => { void reload(); }} testID="dash-retry" style={c.retryBtn}>
              <Text style={c.retryText}>{tr('dash.retry')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {props.phone ? <DashPhone {...view} toolbar={toolbar} /> : <DashDesktop {...view} toolbar={toolbar} />}
    </View>
  );
}

type ViewProps = Props & {
  data: DashData;
  hero: PeriodHeroSpec;
  tagSnapshot: TagSnapshot;
  period: DashPeriod;
  now: number;
  reduced: boolean;
  c: DashStyles;
};

// ── 一行工具栏（周期 + 无外框轻量项目筛选；宽度不足或大字号自动收拢周期为下拉） ──

function DashToolbar({
  period,
  onPeriod,
  projects,
  projectFilter,
  onProject,
  phone,
  data,
  c,
}: {
  period: DashPeriod;
  onPeriod: (p: DashPeriod) => void;
  projects: readonly RequirementProject[] | null;
  projectFilter: string | null;
  onProject: (p: string | null) => void;
  phone: boolean;
  data: DashData | null;
  c: DashStyles;
}) {
  const { fontScale } = useWindowDimensions();
  const [barW, setBarW] = useState(0);
  const collapsePeriod = phone && shouldCollapsePeriodControl(barW, fontScale);

  const periodBtnRef = useRef<any>(null);
  const [periodAnchor, setPeriodAnchor] = useState<SelectAnchor | null>(null);
  const projBtnRef = useRef<any>(null);
  const [projAnchor, setProjAnchor] = useState<SelectAnchor | null>(null);

  const periodOptions: SelectOption[] = useMemo(
    () => DASH_PERIODS.map(id => ({ id, label: tr(PERIOD_KEY[id]) })),
    [],
  );
  const projectOptions: SelectOption[] = useMemo(
    () => projects
      ? [
          { id: 'none', label: tr('tasks.copy.31') },
          ...projects.filter(p => !p.archived).map(p => ({ id: p.id, label: p.name, color: p.color })),
        ]
      : [],
    [projects],
  );
  const currentProject = projectFilter ? projectOptions.find(o => o.id === projectFilter) : undefined;
  const projectLabel = currentProject ? currentProject.label : tr('tagStats.allProjects');

  const openAnchor = (ref: any, setter: (a: SelectAnchor) => void) => {
    const el = ref.current;
    if (el?.measureInWindow) {
      el.measureInWindow((x: number, y: number, w: number, h: number) => setter({ x, y, w, h }));
    } else {
      setter({ x: spacing.lg, y: 120, w: 220, h: 44 });
    }
  };

  return (
    <View
      style={[c.toolbar, phone && c.toolbarPhone]}
      onLayout={e => setBarW(e.nativeEvent.layout.width)}
      testID="dash-toolbar"
    >
      {collapsePeriod ? (
        <>
          <View ref={periodBtnRef} collapsable={false} style={c.compactTriggerWrap}>
            <Pressable
              testID="dash-period"
              accessibilityRole="button"
              accessibilityLabel={`${tr('dash.periodPicker')}: ${tr(PERIOD_KEY[period])}`}
              {...a11yState({ expanded: !!periodAnchor })}
              onPress={() => openAnchor(periodBtnRef, setPeriodAnchor)}
              style={({ pressed, focused }: any) => [
                c.lightTrigger,
                c.periodTriggerPill,
                pressed && c.pressFill,
                focused && c.focusRing,
              ]}
            >
              <Text style={c.periodTriggerText} numberOfLines={1}>{tr(PERIOD_KEY[period])}</Text>
              <Ionicons name="chevron-down" size={14} color={colors.accent} />
            </Pressable>
          </View>
          <SelectMenu
            anchor={periodAnchor}
            touch={phone}
            title={tr('dash.periodPicker')}
            options={periodOptions}
            selected={period}
            searchable={false}
            onPick={id => { setPeriodAnchor(null); if (id && DASH_PERIODS.includes(id as DashPeriod)) onPeriod(id as DashPeriod); }}
            onClose={() => setPeriodAnchor(null)}
            testID="dash-period-menu"
          />
        </>
      ) : (
        <View style={[c.periodBar, phone && c.periodBarPhone]} role="tablist" testID="dash-period">
          {DASH_PERIODS.map(key => {
            const active = period === key;
            return (
              <Pressable
                key={key}
                accessibilityRole="tab"
                {...a11yState({ selected: active })}
                onPress={() => onPeriod(key)}
                testID={`dash-period-${key}`}
                style={({ pressed, focused }: any) => [
                  c.periodTab,
                  phone && c.periodTabPhone,
                  active && c.periodTabOn,
                  pressed && !active && c.pressFill,
                  focused && c.focusRing,
                ]}
              >
                <Text style={[c.periodTabText, active && c.periodTabTextOn]} numberOfLines={1}>
                  {tr(PERIOD_KEY[key])}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}

      {!phone ? <View style={c.toolbarDesktopGap} /> : <View style={c.toolbarSpacer} />}

      {projects ? (
        <>
          <View ref={projBtnRef} collapsable={false} style={phone ? c.projTriggerWrapPhone : c.projTriggerWrapDesktop}>
            <Pressable
              testID="dash-project"
              accessibilityRole="button"
              accessibilityLabel={`${tr('tasks.copy.30')}: ${projectLabel}`}
              {...a11yState({ expanded: !!projAnchor })}
              onPress={() => openAnchor(projBtnRef, setProjAnchor)}
              style={({ pressed, focused }: any) => [
                c.lightTrigger,
                pressed && c.pressFill,
                focused && c.focusRing,
              ]}
            >
              {currentProject?.color ? <Dot color={currentProject.color} size={7} /> : null}
              <Text
                style={[c.projTriggerText, currentProject && c.projTriggerTextActive]}
                numberOfLines={1}
                ellipsizeMode="tail"
                testID="dash-project-value"
              >
                {projectLabel}
              </Text>
              <Ionicons name="chevron-down" size={14} color={currentProject ? colors.accent : colors.textMuted} />
            </Pressable>
          </View>
          <SelectMenu
            anchor={projAnchor}
            touch={phone}
            title={tr('tasks.copy.30')}
            options={projectOptions}
            noneLabel={tr('tagStats.allProjects')}
            selected={projectFilter}
            searchable={false}
            onPick={id => { setProjAnchor(null); if (id !== projectFilter) onProject(id); }}
            onClose={() => setProjAnchor(null)}
            testID="dash-project-menu"
          />
        </>
      ) : null}

      {!phone && data ? (
        <>
          <View style={c.toolbarSpacer} />
          <DataStatusBadges data={data} c={c} />
        </>
      ) : null}
    </View>
  );
}

function DataStatusBadges({ data, c }: { data: DashData; c: DashStyles }) {
  if (!data.approx && !data.partial) return null;
  return (
    <View style={c.badgeRow} testID="dash-notes">
      {data.partial ? (
        <View style={c.statusPill} testID="dash-partial" accessibilityLabel={tr('dash.partial')}>
          <Text style={c.statusPillText} numberOfLines={1}>{tr('dash.partialBadge')}</Text>
        </View>
      ) : null}
      {data.approx ? (
        <View style={c.statusPill} testID="dash-approx" accessibilityLabel={tr('dash.approx')}>
          <Text style={c.statusPillText} numberOfLines={1}>{tr('dash.approxBadge')}</Text>
        </View>
      ) : null}
    </View>
  );
}

// ── 真诚迷你柱图（仅本周/本月有意义数据；零是基线，未来空白） ──

function TruthfulMiniBars({
  bars,
  height,
  width,
  c,
}: {
  bars: readonly PeriodTrendBar[];
  height: number;
  width: number;
  c: DashStyles;
}) {
  if (!bars.length || width <= 0) return null;
  const max = bars.reduce((m, b) => (b.n > m ? b.n : m), 0);
  const gap = bars.length > 14 ? 1 : 3;
  const slotW = Math.max(1, (width - gap * Math.max(0, bars.length - 1)) / bars.length);
  return (
    <View
      style={{ width, height, flexDirection: 'row', alignItems: 'flex-end', gap }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {bars.map((b, i) => {
        if (b.future) {
          return <View key={b.date || i} style={{ width: slotW, height: 0 }} />;
        }
        const barH = b.n <= 0 || max <= 0 ? 2 : Math.max(4, Math.round((height * b.n) / max));
        const fill = b.n <= 0 ? c.zeroBar : b.isToday ? c.todayBar : c.histBar;
        return (
          <View
            key={b.date || i}
            style={{
              width: slotW,
              height: barH,
              backgroundColor: fill,
              borderTopLeftRadius: radius.inline,
              borderTopRightRadius: radius.inline,
            }}
          />
        );
      })}
    </View>
  );
}

// ── 手机首屏单张摘要卡（上行主数 + 真诚趋势；细分隔线下三等列） ──

function PhoneMetricCol({
  label,
  value,
  note,
  c,
  testID,
  onPress,
}: {
  label: string;
  value: string;
  note?: string;
  onPress?: () => void;
  c: DashStyles;
  testID: string;
}) {
  const content = (
    <>
      <Text style={c.phoneSubValue} testID={`${testID}-value`} numberOfLines={1}>{value}</Text>
      <Text style={c.phoneSubLabel} numberOfLines={1}>{label}{onPress ? ' ›' : ''}</Text>
      {note ? <Text style={c.phoneSubNote} testID={`${testID}-note`} numberOfLines={1}>{note}</Text> : null}
    </>
  );
  return onPress
    ? <Pressable style={c.phoneSubCol} testID={testID} accessibilityRole="button" onPress={onPress}>{content}</Pressable>
    : <View style={c.phoneSubCol} testID={testID}>{content}</View>;
}

function PhoneSummaryCard({ data, hero, reduced, c, onTagStatus }: ViewProps) {
  const shownPrimary = useCountUp(hero.value, reduced);
  const [heroBodyW, setHeroBodyW] = useState(0);
  const sparkW = hero.bars.length
    ? heroSparkWidth(heroBodyW, {
        mainMin: HERO_MAIN_MIN,
        sparkMin: HERO_SPARK_MIN,
        sparkMax: HERO_SPARK_MAX,
        gap: spacing.md,
      })
    : 0;
  const caption = heroCaption(hero);
  return (
    <View style={[c.card, c.phoneSummaryCard]} testID="dash-summary-card">
      <View style={c.phoneSummaryHead}>
        <Text style={c.phoneHeroLabel} testID="dash-hero-primary-label" numberOfLines={1}>
          {tr(hero.titleKey)}
        </Text>
        <DataStatusBadges data={data} c={c} />
      </View>
      <View
        style={c.phoneHeroBody}
        onLayout={e => setHeroBodyW(e.nativeEvent.layout.width)}
        testID="dash-hero-primary"
      >
        <View style={c.phoneHeroMain}>
          <Text style={c.phoneHeroValue} testID="dash-hero-primary-value" numberOfLines={1}>
            {shownPrimary}
          </Text>
          {caption ? (
            <Text style={c.phoneHeroSub} testID="dash-hero-primary-sub" numberOfLines={1}>
              {caption}
            </Text>
          ) : null}
        </View>
        {hero.bars.length > 0 && sparkW > 0 ? (
          <View style={c.phoneHeroSpark} testID="dash-hero-primary-spark">
            <TruthfulMiniBars bars={hero.bars} height={32} width={sparkW} c={c} />
          </View>
        ) : null}
      </View>
      <View style={c.hairlineDivider} />
      <View style={c.phoneSubRow}>
        <PhoneMetricCol
          testID="dash-hero-created"
          label={tr('dash.createdInPeriod')}
          value={String(data.rateCreated)}
          c={c}
        />
        <PhoneMetricCol
          testID="dash-hero-doing"
          onPress={() => onTagStatus('', 'doing')}
          label={tr('dash.doingCurrent')}
          value={String(data.doing)}
          note={tr('dash.doingNoteShort')}
          c={c}
        />
        <PhoneMetricCol
          testID="dash-hero-rate"
          label={tr('dash.rateInPeriod')}
          value={pct(data.rate)}
          c={c}
        />
      </View>
    </View>
  );
}

// ── 桌面四张等高摘要卡 ──

function DesktopSummaryCards({ data, hero, period, reduced, c, layout, onTagStatus }: ViewProps & { layout: 'wide' | 'medium' | 'narrow' }) {
  const shownPrimary = useCountUp(hero.value, reduced);
  const [bodyW, setBodyW] = useState(0);
  const sparkW = hero.bars.length
    ? heroSparkWidth(bodyW, {
        mainMin: HERO_MAIN_MIN,
        sparkMin: HERO_SPARK_MIN,
        sparkMax: HERO_SPARK_MAX,
        gap: spacing.md,
      })
    : 0;
  const periodWord = tr(PERIOD_KEY[period]);
  const caption = heroCaption(hero);
  const cardWidthStyle = layout === 'wide' ? c.deskHeroQuarter : layout === 'medium' ? c.deskHeroHalf : c.deskHeroFull;

  return (
    <View style={[c.deskHeroGrid, layout !== 'wide' && c.deskHeroWrap]} testID="dash-summary-grid">
      <View style={[c.card, c.deskHeroCard, cardWidthStyle]} testID="dash-hero-primary">
        <Text style={c.deskHeroLabel} testID="dash-hero-primary-label" numberOfLines={1}>
          {tr(hero.titleKey)}
        </Text>
        <View style={c.heroBody} onLayout={e => setBodyW(e.nativeEvent.layout.width)}>
          <View style={c.heroMain}>
            <Text style={c.deskHeroPrimaryValue} testID="dash-hero-primary-value" numberOfLines={1}>
              {shownPrimary}
            </Text>
            <Text style={c.deskHeroFoot} testID="dash-hero-primary-sub" numberOfLines={1}>
              {caption || tr('dash.cumulativeNote')}
            </Text>
          </View>
          {hero.bars.length > 0 && sparkW > 0 ? (
            <View style={c.heroSpark} testID="dash-hero-primary-spark">
              <TruthfulMiniBars bars={hero.bars} height={32} width={sparkW} c={c} />
            </View>
          ) : null}
        </View>
      </View>

      <View style={[c.card, c.deskHeroCard, cardWidthStyle]} testID="dash-hero-created">
        <Text style={c.deskHeroLabel} numberOfLines={1}>{tr('dash.createdInPeriod')}</Text>
        <View style={c.deskHeroBottom}>
          <Text style={c.deskHeroValue} testID="dash-hero-created-value" numberOfLines={1}>
            {data.rateCreated}
          </Text>
          <Text style={c.deskHeroFoot} numberOfLines={1}>{periodWord}</Text>
        </View>
      </View>

      <Pressable style={[c.card, c.deskHeroCard, cardWidthStyle]} testID="dash-hero-doing" accessibilityRole="button" onPress={() => onTagStatus('', 'doing')}>
        <Text style={c.deskHeroLabel} numberOfLines={1}>{tr('dash.doingCurrent')}{' ›'}</Text>
        <View style={c.deskHeroBottom}>
          <Text style={c.deskHeroValue} testID="dash-hero-doing-value" numberOfLines={1}>
            {data.doing}
          </Text>
          <Text style={c.deskHeroFoot} testID="dash-hero-doing-note" numberOfLines={1}>
            {tr('dash.doingNote')}
          </Text>
        </View>
      </Pressable>

      <View style={[c.card, c.deskHeroCard, cardWidthStyle]} testID="dash-hero-rate">
        <Text style={c.deskHeroLabel} numberOfLines={1}>{tr('dash.rateInPeriod')}</Text>
        <View style={c.deskHeroBottom}>
          <Text style={c.deskHeroValue} testID="dash-hero-rate-value" numberOfLines={1}>
            {pct(data.rate)}
          </Text>
          <Text style={c.deskHeroFoot} numberOfLines={1}>
            {data.rate === null
              ? tr('dash.rateNone', { period: periodWord })
              : tr('dash.rateNote', { period: periodWord, created: data.rateCreated, done: data.rateDone })}
          </Text>
        </View>
      </View>
    </View>
  );
}

// ── 最近完成 ──

function Timeline({
  data,
  people,
  projects,
  onOpen,
  c,
  limit,
  testID,
  phone,
  now,
  reduced,
}: ViewProps & { limit: number; testID: string }) {
  const rows = data.recent.slice(0, limit);
  const prev = useRef<string[] | null>(null);
  const [fresh, setFresh] = useState<string[]>([]);
  const ids = data.recent.map(r => r.id).join(',');
  useEffect(() => {
    const next = newlyCompleted(prev.current, data.recent);
    prev.current = data.recent.map(r => r.id);
    if (next.length) setFresh(next);
  }, [ids]);
  const projectById = useMemo(() => new Map((projects ?? []).map(p => [p.id, p])), [projects]);
  if (!rows.length) {
    return (
      <Text style={c.emptyText} testID={`${testID}-empty`}>
        {tr('dash.periodEmpty')}
      </Text>
    );
  }
  return (
    <View testID={testID}>
      {rows.map((r, idx) => (
        <View key={r.id}>
          {idx > 0 ? <View style={c.rowDivider} /> : null}
          <TimelineRow
            r={r}
            now={now}
            people={people}
            project={r.projectId ? projectById.get(r.projectId) : undefined}
            fresh={fresh.includes(r.id) && !reduced}
            onOpen={onOpen}
            c={c}
            compact={phone}
            reduced={reduced}
          />
        </View>
      ))}
    </View>
  );
}

function TimelineRow({
  r,
  now,
  people,
  project,
  fresh,
  onOpen,
  c,
  compact,
  reduced,
}: {
  r: DashCompletion;
  now: number;
  people: readonly RequirementPerson[];
  project: RequirementProject | undefined;
  fresh: boolean;
  onOpen: (id: string) => void;
  c: DashStyles;
  compact: boolean;
  reduced: boolean;
}) {
  const name = personName(r.by, people);
  const slide = useCountUp(fresh ? 100 : 0, reduced || !fresh, 420);
  const offset = fresh ? (100 - slide) * 0.18 : 0;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${titleText(r)} · ${name} · ${relText(r.at, now)}`}
      onPress={() => onOpen(r.id)}
      style={(state: any) => [
        c.tlRow,
        (state.hovered || state.pressed) && c.tlRowHover,
        state.focused && c.focusRing,
        fresh && { transform: [{ translateY: -offset }], opacity: 0.4 + slide / 166 },
      ]}
      testID={`dash-recent-${r.id}`}
    >
      <View style={c.avatarWrap}>
        <AliasAvatar alias={name} size={28} />
        {r.by?.kind === 'node' ? (
          <View style={c.agentBadge} testID="dash-agent-badge">
            <Ionicons name="hardware-chip-outline" size={9} color={colors.onAccent} />
          </View>
        ) : null}
      </View>
      <View style={c.tlMain}>
        <Text style={c.tlTitle} numberOfLines={1} testID="dash-recent-title">
          {titleText(r)}
        </Text>
        <View style={c.tlMeta}>
          {shortIdLabel(r) ? <Text style={c.tlSeq}>{shortIdLabel(r)}</Text> : null}
          <Text style={c.tlWho} numberOfLines={1}>{name}</Text>
          {project && !compact ? (
            <View style={c.tlProject}>
              <View style={[c.dot, { backgroundColor: project.color }]} />
              <Text style={c.tlWho} numberOfLines={1}>{project.name}</Text>
            </View>
          ) : null}
          {compact ? <Text style={c.tlTime} numberOfLines={1}>{relText(r.at, now)}</Text> : null}
          {r.archived ? <Text style={c.tlTag} numberOfLines={1}>{tr('dash.archived')}</Text> : null}
        </View>
      </View>
      {compact ? null : (
        <Text style={c.tlTime} numberOfLines={1}>
          {relText(r.at, now)}{r.approx ? ` · ${tr('dash.approxShort')}` : ''}
        </Text>
      )}
    </Pressable>
  );
}

// ── ≥ 44×44 无重叠按日步进读数控件（DoD #7：密集图表等价触控与键盘访问） ──

function DayStepperBar({
  readout,
  readoutTestID,
  prevTestID,
  nextTestID,
  canPrev,
  canNext,
  onPrev,
  onNext,
  c,
}: {
  readout: string;
  readoutTestID: string;
  prevTestID: string;
  nextTestID: string;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  c: DashStyles;
}) {
  return (
    <View style={c.stepperRow}>
      <Text style={c.stepperReadout} numberOfLines={1} testID={readoutTestID}>
        {readout}
      </Text>
      <View style={c.stepperBtns}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tr('dash.prevDay')}
          {...a11yState({ disabled: !canPrev })}
          disabled={!canPrev}
          onPress={onPrev}
          testID={prevTestID}
          style={({ pressed, focused }: any) => [
            c.stepperBtn,
            pressed && canPrev && c.pressFill,
            focused && c.focusRing,
            !canPrev && c.stepperBtnDisabled,
          ]}
        >
          <Ionicons name="chevron-back" size={16} color={canPrev ? colors.text : colors.textMuted} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tr('dash.nextDay')}
          {...a11yState({ disabled: !canNext })}
          disabled={!canNext}
          onPress={onNext}
          testID={nextTestID}
          style={({ pressed, focused }: any) => [
            c.stepperBtn,
            pressed && canNext && c.pressFill,
            focused && c.focusRing,
            !canNext && c.stepperBtnDisabled,
          ]}
        >
          <Ionicons name="chevron-forward" size={16} color={canNext ? colors.text : colors.textMuted} />
        </Pressable>
      </View>
    </View>
  );
}

// ── 近 30 天完成趋势（固定 30 天观察窗；标件数、首尾及每周日期；支持点柱或 ≥44×44 前后日步进读数） ──

function DailyChart({
  data,
  c,
  plotHeight,
}: {
  data: DashData;
  c: DashStyles;
  plotHeight: number;
}) {
  const m = useMemo(() => dailyChartMetrics(data.daily), [data.daily]);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const clampedIdx = selectedIdx !== null && selectedIdx < m.days.length ? selectedIdx : null;
  const selected = clampedIdx !== null ? m.days[clampedIdx] : null;
  const lastIdx = m.days.length - 1;
  const { canPrev, canNext } = dayStepperAvailability(clampedIdx, m.days.length);

  if (!m.days.length) {
    return <Text style={c.emptyText}>{tr('dash.periodEmpty')}</Text>;
  }

  return (
    <>
      <View testID="dash-daily">
        <View style={c.chartMetaRow}>
          <Text style={c.axisUnit} numberOfLines={1}>
            {tr('dash.unitItems')}
          </Text>
          <Text style={c.chartReadout} numberOfLines={1}>
            {`${tr('dash.avg', { n: m.avg.toFixed(1) })} · ${tr('dash.total', { n: m.sum })}`}
          </Text>
        </View>

        <View style={{ height: plotHeight, flexDirection: 'row' }}>
          <View style={c.axis}>
            {m.axisTicks.map((v, idx) => (
              <Text key={`${idx}-${v}`} style={c.axisText} numberOfLines={1}>{v}</Text>
            ))}
          </View>
          <View style={c.plot}>
            {m.avg > 0 ? (
              <View
                style={[c.avgLine, { bottom: `${Math.min(100, (m.avg / m.axisMax) * 100)}%` as any }]}
                pointerEvents="none"
              />
            ) : null}
            {m.days.map((d, i) => {
              const isLast = i === lastIdx;
              const isSelected = i === clampedIdx;
              const pctH = d.n > 0 ? Math.max(4, (d.n / m.axisMax) * 100) : 0;
              const fill = d.n <= 0 ? 'transparent' : (isLast || isSelected) ? c.todayBar : c.histBar;
              return (
                <Pressable
                  key={d.date}
                  accessibilityRole="button"
                  accessibilityLabel={tr('dash.barReading', { date: md(d.date), n: d.n })}
                  {...a11yState({ selected: isSelected })}
                  onPress={() => setSelectedIdx(cur => (cur === i ? null : i))}
                  style={({ focused }: any) => [c.barSlot, focused && c.barSlotFocus]}
                  testID={isLast ? 'dash-bar-slot-today' : `dash-bar-slot-${i}`}
                >
                  {d.n > 0 ? (
                    <View
                      style={[
                        c.bar,
                        { height: `${pctH}%` as any, backgroundColor: fill },
                        isSelected && c.barSelected,
                      ]}
                      testID={isLast ? 'dash-bar-today' : `dash-bar-${i}`}
                    />
                  ) : (
                    <View style={c.barZeroDot} />
                  )}
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={c.xAxis}>
          {m.days.map((d, i) => {
            const isFirst = i === 0;
            const isLast = i === lastIdx;
            const show = m.tickIndices.has(i);
            const label = !show ? '' : isLast ? tr('dash.today') : shortMd(d.date);
            return (
              <View key={d.date} style={c.xTickSlot}>
                {label ? (
                  <Text
                    style={[
                      c.axisText,
                      c.tick,
                      isFirst ? c.tickFirst : isLast ? c.tickLast : c.tickCenter,
                    ]}
                    testID="dash-tick"
                  >
                    {label}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </View>
      </View>

      <DayStepperBar
        readout={selected
          ? tr('dash.barReading', { date: md(selected.date), n: selected.n })
          : tr('dash.tapBarHint')}
        readoutTestID="dash-daily-selected"
        prevTestID="dash-daily-prev"
        nextTestID="dash-daily-next"
        canPrev={canPrev}
        canNext={canNext}
        onPrev={() => setSelectedIdx(cur => stepDaySelection(cur, -1, m.days.length))}
        onNext={() => setSelectedIdx(cur => stepDaySelection(cur, 1, m.days.length))}
        c={c}
      />
    </>
  );
}

// ── 完成榜（默认手机 3 行 / 桌面 5 行，名次姓名靠左、件数右对齐） ──

function Leaders({
  data,
  people,
  c,
  defaultLimit,
}: ViewProps & { defaultLimit: number }) {
  const [expanded, setExpanded] = useState(false);
  if (!data.leaders.length) {
    return <Text style={c.emptyText} testID="dash-leaders-empty">{tr('dash.periodEmpty')}</Text>;
  }
  const shown = expanded ? data.leaders.slice(0, 10) : data.leaders.slice(0, defaultLimit);
  return (
    <View testID="dash-leaders">
      {shown.map((l, i) => {
        const name = personName(l, people);
        return (
          <View key={`${l.kind}:${l.id}`} style={[c.lbRow, i === 0 && c.lbFirst]} testID={`dash-leader-${i}`}>
            <Text style={[c.rank, i === 0 && c.rankFirst, (i === 1 || i === 2) && c.rankTop]}>{i + 1}</Text>
            <View style={c.avatarWrap}>
              <AliasAvatar alias={name} size={28} />
              {l.kind === 'node' ? (
                <View style={c.agentBadge}>
                  <Ionicons name="hardware-chip-outline" size={9} color={colors.onAccent} />
                </View>
              ) : null}
            </View>
            <View style={c.tlMain}>
              <Text style={c.lbName} numberOfLines={1}>{name}</Text>
              <Text style={c.tlWho} numberOfLines={1}>{l.kind === 'node' ? tr('dash.agent') : tr('dash.member')}</Text>
            </View>
            <Text style={c.lbCount}>{l.n}</Text>
          </View>
        );
      })}
      {data.leaders.length > defaultLimit ? (
        <Pressable
          accessibilityRole="button"
          {...a11yState({ expanded })}
          onPress={() => setExpanded(e => !e)}
          style={({ pressed, focused }: any) => [c.expand, pressed && c.pressFill, focused && c.focusRing]}
          testID="dash-leaders-expand"
        >
          <Text style={c.expandText}>{expanded ? tr('dash.collapse') : tr('dash.expand')}</Text>
          <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={14} color={colors.accent} />
        </Pressable>
      ) : null}
    </View>
  );
}

// ── 项目分布（排序横条，标名称与件数，长名截断但数值保留） ──

function Projects({ data, projects, c }: ViewProps) {
  const total = data.byProject.reduce((a, p) => a + p.n, 0);
  const byId = useMemo(() => new Map((projects ?? []).map(p => [p.id, p])), [projects]);
  if (!total) {
    return <Text style={c.emptyText} testID="dash-projects-empty">{tr('dash.periodEmpty')}</Text>;
  }
  const maxN = Math.max(1, ...data.byProject.map(p => p.n));
  const rows = data.byProject.slice(0, 8).map((p, idx) => ({
    ...p,
    name: p.projectId ? byId.get(p.projectId)?.name ?? p.projectId : tr('dash.noProject'),
    barColor: p.projectId
      ? byId.get(p.projectId)?.color ?? (idx === 0 ? c.todayBar : c.histBar)
      : c.histBar,
  }));
  return (
    <View style={c.projList} testID="dash-projects">
      {rows.map(r => (
        <View key={String(r.projectId)} style={c.projItem}>
          <View style={c.projRow}>
            <Text style={c.projName} numberOfLines={1} ellipsizeMode="tail">{r.name}</Text>
            <Text style={c.projCount}>{r.n}</Text>
            <Text style={c.projPct}>{`${Math.round((r.n / total) * 100)}%`}</Text>
          </View>
          <View style={c.projTrack}>
            <View
              style={[
                c.projFill,
                {
                  width: `${Math.max(4, Math.round((r.n / maxN) * 100))}%` as any,
                  backgroundColor: r.barColor,
                },
              ]}
            />
          </View>
        </View>
      ))}
    </View>
  );
}

// ── 活跃热力图（月份标签 + 少—多图例 + 点格或 ≥44×44 前后日步进读数） ──

function Heatmap({
  data,
  weeks,
  cell,
  c,
}: {
  data: DashData;
  weeks: number;
  cell: number;
  c: DashStyles;
}) {
  const cells = useMemo(() => heatCells(data.daily, weeks), [data.daily, weeks]);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const clampedIdx = selectedIdx !== null && selectedIdx < cells.length ? selectedIdx : null;
  const selected = clampedIdx !== null ? cells[clampedIdx] : null;
  const { canPrev, canNext } = dayStepperAvailability(clampedIdx, cells.length);
  const cols = Math.max(1, ...cells.map(x => x.col + 1));
  const months = useMemo(() => heatmapMonthLabels(cells, weeks <= 14 ? 2 : 4), [cells, weeks]);
  const levels = c.heat;
  const gap = cell >= 13 ? 3 : 2;
  const boxSize = Math.max(6, cell - gap);

  return (
    <View style={c.heatWrap}>
      <View style={[c.heatMonths, { width: cols * cell }]}>
        {months.map(m => (
          <Text
            key={`${m.col}-${m.month}`}
            style={[c.axisText, c.heatMonthLabel, { left: m.col * cell }]}
            numberOfLines={1}
          >
            {tr('dash.monthShort', { m: m.month })}
          </Text>
        ))}
      </View>

      <View
        style={{ width: cols * cell, height: 7 * cell }}
        testID="dash-heat"
      >
        {cells.map((x, idx) => {
          const isSel = idx === clampedIdx;
          return (
            <Pressable
              key={x.date}
              accessibilityRole="button"
              accessibilityLabel={tr('dash.barReading', { date: x.date, n: x.n })}
              {...a11yState({ selected: isSel })}
              onPress={() => setSelectedIdx(cur => (cur === idx ? null : idx))}
              style={({ focused }: any) => [
                {
                  position: 'absolute',
                  left: x.col * cell,
                  top: x.row * cell,
                  width: boxSize,
                  height: boxSize,
                  borderRadius: radius.inline,
                  backgroundColor: levels[x.level],
                },
                (isSel || focused) && c.heatCellActive,
              ]}
            />
          );
        })}
      </View>

      <View style={c.heatLegendRow}>
        <View style={c.heatLegend} testID="dash-heat-legend">
          <Text style={c.axisText}>{tr('dash.less')}</Text>
          {levels.map((bg, idx) => (
            <View key={idx} style={[c.heatSwatch, { backgroundColor: bg }]} />
          ))}
          <Text style={c.axisText}>{tr('dash.more')}</Text>
        </View>
      </View>

      <DayStepperBar
        readout={selected
          ? tr('dash.barReading', { date: selected.date, n: selected.n })
          : tr('dash.tapCellHint')}
        readoutTestID="dash-heat-selected"
        prevTestID="dash-heat-prev"
        nextTestID="dash-heat-next"
        canPrev={canPrev}
        canNext={canNext}
        onPrev={() => setSelectedIdx(cur => stepDaySelection(cur, -1, cells.length))}
        onNext={() => setSelectedIdx(cur => stepDaySelection(cur, 1, cells.length))}
        c={c}
      />
    </View>
  );
}

function Streaks({ data, c }: { data: DashData; c: DashStyles }) {
  const st = streaks(data.daily);
  const best = busiestDay(data.daily);
  const share = agentShare(data.leaders);
  return (
    <View style={c.stats} testID="dash-streaks">
      <View>
        <Text style={c.foot}>{tr('dash.streak')}</Text>
        <Text style={c.statValue}>{tr('dash.days', { n: st.current })}</Text>
      </View>
      <View>
        <Text style={c.foot}>{tr('dash.longest')}</Text>
        <Text style={c.statValue}>{tr('dash.days', { n: st.longest })}</Text>
      </View>
      {best ? (
        <View>
          <Text style={c.foot}>{tr('dash.busiest')}</Text>
          <Text style={c.statValue}>{tr('dash.busiestValue', { n: best.n, md: md(best.date) })}</Text>
        </View>
      ) : null}
      {share !== null ? (
        <View>
          <Text style={c.foot}>{tr('dash.agentShare')}</Text>
          <Text style={c.statValue}>{pct(share)}</Text>
        </View>
      ) : null}
    </View>
  );
}

function CardHead({
  title,
  sub,
  right,
  c,
}: {
  title: string;
  sub?: string;
  right?: string;
  c: DashStyles;
}) {
  return (
    <View style={c.cardHead}>
      <Text style={c.cardTitle} numberOfLines={1}>{title}</Text>
      {sub ? <Text style={c.foot} numberOfLines={1}>{sub}</Text> : null}
      <View style={c.toolbarSpacer} />
      {right ? <Text style={c.foot} numberOfLines={1}>{right}</Text> : null}
    </View>
  );
}

// ── 桌面端（居中上限 1200、一行四卡、12 列网格 7+5 / 6+6 / 整行热图） ──

function DashDesktop(props: ViewProps & { toolbar: React.ReactNode }) {
  const { data, c, period } = props;
  const [contentW, setContentW] = useState(0);
  const [heatW, setHeatW] = useState(0);
  const [recentExpanded, setRecentExpanded] = useState(false);

  const layout = desktopGridMode(contentW);
  const isTwoCol = layout === 'wide';
  const cell = heatW ? Math.max(10, Math.min(18, Math.floor(heatW / 52))) : 14;
  const weeks = heatW ? Math.max(12, Math.min(52, Math.floor(heatW / cell))) : 52;
  const recentLimit = recentExpanded ? DASH_RECENT : 5;

  return (
    <ScrollView style={c.root} contentContainerStyle={c.desktopScroll} testID="dash-desktop">
      <View
        style={c.desktopInner}
        onLayout={e => setContentW(e.nativeEvent.layout.width)}
      >
        {props.toolbar}
        <DesktopSummaryCards {...props} layout={layout} />

        <View style={[c.gridRow, !isTwoCol && c.gridStack]}>
          <View style={[c.card, c.deskCard, isTwoCol && c.col7]} testID="dash-daily-card">
            <CardHead c={c} title={tr('dash.dailyTitle30')} />
            <DailyChart data={data} c={c} plotHeight={168} />
          </View>
          <View style={[c.card, c.deskCard, isTwoCol && c.col5]} testID="dash-recent-card">
            <CardHead c={c} title={tr('dash.recent')} sub={tr(PERIOD_KEY[period])} right={tr('dash.total', { n: data.periodDone })} />
            <Timeline {...props} limit={recentLimit} testID="dash-recent" />
            {data.recent.length > 5 ? (
              <Pressable
                accessibilityRole="button"
                {...a11yState({ expanded: recentExpanded })}
                onPress={() => setRecentExpanded(e => !e)}
                style={({ pressed, focused }: any) => [c.expand, pressed && c.pressFill, focused && c.focusRing]}
                testID="dash-recent-expand"
              >
                <Text style={c.expandText}>
                  {recentExpanded ? tr('dash.collapse') : tr('dash.moreRecent', { n: data.recent.length })}
                </Text>
                <Ionicons name={recentExpanded ? 'chevron-up' : 'chevron-down'} size={14} color={colors.accent} />
              </Pressable>
            ) : null}
          </View>
        </View>

        <View style={[c.gridRow, !isTwoCol && c.gridStack]}>
          <View style={[c.card, c.deskCard, isTwoCol && c.col6]} testID="dash-leaders-card">
            <CardHead c={c} title={tr('dash.leaders')} sub={tr(PERIOD_KEY[period])} />
            <Leaders {...props} defaultLimit={5} />
          </View>
          <View style={[c.card, c.deskCard, isTwoCol && c.col6]} testID="dash-projects-card">
            <CardHead c={c} title={tr('dash.projectDist')} sub={tr(PERIOD_KEY[period])} />
            <Projects {...props} />
          </View>
        </View>

        <View style={[c.card, c.deskCard]} testID="dash-heat-card">
          <CardHead
            c={c}
            title={tr('dash.heatTitleWeeks', { weeks })}
            right={tr('dash.total', { n: data.daily.slice(-(weeks * 7)).reduce((a, d) => a + d.n, 0) })}
          />
          <View onLayout={e => setHeatW(e.nativeEvent.layout.width)}>
            <Heatmap data={data} weeks={weeks} cell={cell} c={c} />
          </View>
          <Streaks data={data} c={c} />
        </View>

        <View style={[c.card, c.deskCard]}>
          <TaskTagStatusChart snapshot={props.tagSnapshot} phone={false} onPick={props.onTagStatus} />
        </View>
      </View>
    </ScrollView>
  );
}

// ── 手机端（390px 首屏：一行筛选 → 摘要卡 → 最近完成 3 行 → 30天趋势 → 完成榜 → 项目分布 → 12周热力图） ──

function DashPhone(props: ViewProps & { toolbar: React.ReactNode }) {
  const { data, c, period } = props;
  const [expanded, setExpanded] = useState(false);
  const [heatW, setHeatW] = useState(0);
  const phoneWeeks = 12;
  const phoneCell = heatW ? Math.max(12, Math.min(26, Math.floor(heatW / phoneWeeks))) : 24;

  return (
    <ScrollView style={c.root} contentContainerStyle={c.phoneBody} testID="dash-phone">
      {props.toolbar}
      <PhoneSummaryCard {...props} />

      <View style={[c.card, c.phoneCard]} testID="dash-recent-card">
        <CardHead c={c} title={tr('dash.recent')} sub={tr(PERIOD_KEY[period])} />
        <Timeline {...props} limit={expanded ? DASH_RECENT : 3} testID="dash-recent" />
        {data.recent.length > 3 ? (
          <Pressable
            accessibilityRole="button"
            {...a11yState({ expanded })}
            onPress={() => setExpanded(e => !e)}
            style={({ pressed, focused }: any) => [c.expand, pressed && c.pressFill, focused && c.focusRing]}
            testID="dash-recent-expand"
          >
            <Text style={c.expandText}>
              {expanded ? tr('dash.collapse') : tr('dash.moreRecent', { n: data.recent.length })}
            </Text>
            <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={14} color={colors.accent} />
          </Pressable>
        ) : null}
      </View>

      <View style={[c.card, c.phoneCard]} testID="dash-daily-card">
        <CardHead c={c} title={tr('dash.dailyTitle30')} />
        <DailyChart data={data} c={c} plotHeight={96} />
      </View>

      <View style={[c.card, c.phoneCard]} testID="dash-leaders-card">
        <CardHead c={c} title={tr('dash.leaders')} sub={tr(PERIOD_KEY[period])} />
        <Leaders {...props} defaultLimit={3} />
      </View>

      <View style={[c.card, c.phoneCard]} testID="dash-projects-card">
        <CardHead c={c} title={tr('dash.projectDist')} sub={tr(PERIOD_KEY[period])} />
        <Projects {...props} />
      </View>

      <View style={[c.card, c.phoneCard]} testID="dash-heat-card">
        <CardHead c={c} title={tr('dash.heatTitleWeeks', { weeks: phoneWeeks })} />
        <View onLayout={e => setHeatW(e.nativeEvent.layout.width)}>
          <Heatmap data={data} weeks={phoneWeeks} cell={phoneCell} c={c} />
        </View>
        <Streaks data={data} c={c} />
      </View>

      <View style={[c.card, c.phoneCard]}>
        <TaskTagStatusChart snapshot={props.tagSnapshot} phone onPick={props.onTagStatus} />
      </View>
    </ScrollView>
  );
}

// ── 动态主题样式（零硬编码颜色；切换浅/深色与 5 套外观主题即时重取 palette） ──

const makeDashStyles = () => {
  const dark = themeMode() === 'dark';
  const surface = cardBg();
  const baseCell = colors.subtleFill;
  const heat = buildAccessibleHeatPalette(surface, baseCell, colors.accent, colors.text);
  const histBar = heat[2];
  const st = StyleSheet.create({
    root: { flex: 1 },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
    waiting: { alignItems: 'center', gap: spacing.sm },
    loadingText: { color: colors.textSecondary, fontSize: typeScale.body },
    waitHint: { color: colors.textMuted, fontSize: typeScale.small, textAlign: 'center' },
    refreshNotice: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.lg, paddingVertical: spacing.xs, gap: spacing.sm, backgroundColor: colors.subtleFill },
    errorCard: { alignItems: 'center', gap: spacing.md, padding: spacing.lg, maxWidth: 360, width: '100%' },
    errorText: { color: colors.textSecondary, fontSize: typeScale.body, textAlign: 'center' },
    retryBtn: {
      minHeight: 44,
      minWidth: 88,
      paddingHorizontal: spacing.lg,
      borderRadius: radius.control,
      backgroundColor: colors.tonalBg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    retryText: { color: colors.accent, fontSize: typeScale.body, fontWeight: weight.strong },
    pressFill: { backgroundColor: colors.rowHover },
    focusRing: { borderWidth: 1.5, borderColor: colors.accent },

    // Toolbar
    phoneToolbarWrap: { paddingHorizontal: spacing.lg, paddingTop: spacing.xs },
    desktopShellWrap: {
      width: '100%',
      maxWidth: DESKTOP_MAX_WIDTH,
      alignSelf: 'center',
      paddingHorizontal: spacing.xl + 4,
      paddingTop: spacing.md,
    },
    toolbar: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 44,
      gap: spacing.sm,
    },
    toolbarPhone: {
      minHeight: 44,
      gap: spacing.sm,
    },
    toolbarSpacer: { flex: 1 },
    toolbarDesktopGap: { width: spacing.sm },
    periodBar: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.subtleFill,
      borderRadius: radius.control,
      padding: 2,
      flexShrink: 0,
    },
    periodBarPhone: {
      padding: 0,
      backgroundColor: 'transparent',
      gap: 2,
    },
    periodTab: {
      minHeight: 44,
      minWidth: 44,
      paddingHorizontal: spacing.md,
      borderRadius: radius.item,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1.5,
      borderColor: 'transparent',
    },
    periodTabPhone: {
      minHeight: 44,
      minWidth: 44,
      paddingHorizontal: 10,
      borderRadius: radius.control,
    },
    periodTabOn: {
      backgroundColor: colors.tonalBg,
    },
    periodTabText: {
      color: colors.textSecondary,
      fontSize: 13,
      fontWeight: weight.medium,
    },
    periodTabTextOn: {
      color: colors.accent,
      fontWeight: weight.strong,
    },
    compactTriggerWrap: { flexShrink: 0 },
    lightTrigger: {
      minHeight: 44,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: spacing.sm,
      borderRadius: radius.control,
      borderWidth: 1.5,
      borderColor: 'transparent',
    },
    periodTriggerPill: {
      backgroundColor: colors.tonalBg,
      paddingHorizontal: spacing.md,
    },
    periodTriggerText: {
      color: colors.accent,
      fontSize: 13,
      fontWeight: weight.strong,
    },
    projTriggerWrapPhone: {
      flexShrink: 1,
      minWidth: 0,
      maxWidth: '42%',
    },
    projTriggerWrapDesktop: {
      flexShrink: 1,
      minWidth: 0,
      maxWidth: 260,
    },
    projTriggerText: {
      color: colors.textSecondary,
      fontSize: 13,
      fontWeight: weight.medium,
      flexShrink: 1,
    },
    projTriggerTextActive: {
      color: colors.accent,
      fontWeight: weight.strong,
    },
    badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
    statusPill: {
      backgroundColor: colors.subtleFill,
      borderRadius: radius.pill,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    statusPillText: {
      color: colors.textSecondary,
      fontSize: typeScale.caption,
      fontWeight: weight.medium,
    },

    // Card base
    card: {
      backgroundColor: surface,
      borderRadius: radius.surface,
      borderWidth: 1,
      borderColor: dark ? colors.floatingBorder : colors.border,
      ...(dark ? null : softShadow()),
      minWidth: 0,
    },
    phoneCard: { padding: spacing.lg },
    deskCard: { padding: spacing.xl },
    cardHead: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      marginBottom: spacing.md,
      minWidth: 0,
    },
    cardTitle: {
      color: colors.text,
      fontSize: typeScale.title,
      lineHeight: 22,
      fontWeight: weight.strong,
      flexShrink: 0,
    },
    emptyText: {
      color: colors.textMuted,
      fontSize: typeScale.small,
      paddingVertical: spacing.md,
    },

    // Phone layout & Summary Card
    phoneBody: {
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.xs,
      paddingBottom: spacing.xl * 2,
      gap: spacing.md,
    },
    phoneSummaryCard: {
      padding: spacing.lg,
    },
    phoneSummaryHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.sm,
    },
    phoneHeroLabel: {
      color: colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
      fontWeight: weight.medium,
      flexShrink: 1,
    },
    phoneHeroBody: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: spacing.md,
      marginTop: 2,
    },
    phoneHeroMain: {
      flex: 1,
      minWidth: 0,
    },
    phoneHeroValue: {
      color: colors.text,
      fontSize: 40,
      lineHeight: 46,
      fontWeight: weight.strong,
      fontVariant: ['tabular-nums'],
    },
    phoneHeroSub: {
      color: colors.textSecondary,
      fontSize: 12,
      lineHeight: 16,
      marginTop: 2,
    },
    phoneHeroSpark: {
      flexShrink: 0,
      marginBottom: 4,
    },
    hairlineDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.border,
      marginVertical: spacing.md,
    },
    phoneSubRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: spacing.sm,
    },
    phoneSubCol: {
      flex: 1,
      minWidth: 0,
    },
    phoneSubValue: {
      color: colors.text,
      fontSize: 22,
      lineHeight: 28,
      fontWeight: weight.strong,
      fontVariant: ['tabular-nums'],
    },
    phoneSubLabel: {
      color: colors.textSecondary,
      fontSize: 12,
      lineHeight: 16,
      marginTop: 2,
    },
    phoneSubNote: {
      color: colors.textMuted,
      fontSize: 11,
      lineHeight: 14,
      marginTop: 1,
    },

    // Desktop layout & 4-card KPI row
    desktopScroll: {
      paddingHorizontal: spacing.xl + 4,
      paddingTop: spacing.md,
      paddingBottom: spacing.xl * 2,
    },
    desktopInner: {
      width: '100%',
      maxWidth: DESKTOP_MAX_WIDTH,
      alignSelf: 'center',
      gap: spacing.lg,
    },
    deskHeroGrid: {
      flexDirection: 'row',
      alignItems: 'stretch',
      gap: spacing.lg,
    },
    deskHeroWrap: {
      flexWrap: 'wrap',
    },
    deskHeroCard: {
      padding: spacing.xl,
      minHeight: 128,
      justifyContent: 'space-between',
    },
    deskHeroQuarter: {
      flex: 1,
      flexBasis: 0,
    },
    deskHeroHalf: {
      width: '48.5%',
      flexGrow: 1,
    },
    deskHeroFull: {
      width: '100%',
    },
    deskHeroLabel: {
      color: colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
      fontWeight: weight.medium,
    },
    heroBody: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: spacing.md,
      marginTop: spacing.sm,
    },
    heroMain: {
      flex: 1,
      minWidth: 0,
    },
    heroSpark: {
      flexShrink: 0,
      marginBottom: 4,
    },
    deskHeroBottom: {
      marginTop: spacing.sm,
      justifyContent: 'flex-end',
    },
    deskHeroPrimaryValue: {
      color: colors.text,
      fontSize: 36,
      lineHeight: 42,
      fontWeight: weight.strong,
      fontVariant: ['tabular-nums'],
    },
    deskHeroValue: {
      color: colors.text,
      fontSize: 28,
      lineHeight: 34,
      fontWeight: weight.strong,
      fontVariant: ['tabular-nums'],
    },
    deskHeroFoot: {
      color: colors.textSecondary,
      fontSize: 12,
      lineHeight: 16,
      marginTop: 4,
    },
    gridRow: {
      flexDirection: 'row',
      alignItems: 'stretch',
      gap: spacing.lg,
    },
    gridStack: {
      flexDirection: 'column',
    },
    col7: { flex: 7, flexBasis: 0 },
    col6: { flex: 6, flexBasis: 0 },
    col5: { flex: 5, flexBasis: 0 },

    // Timeline
    rowDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.border,
    },
    tlRow: {
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.sm,
      marginHorizontal: -spacing.sm,
      borderRadius: radius.item,
      borderWidth: 1.5,
      borderColor: 'transparent',
    },
    tlRowHover: { backgroundColor: colors.rowHover },
    avatarWrap: { position: 'relative', flexShrink: 0 },
    tlMain: { flex: 1, minWidth: 0, gap: 2 },
    tlTitle: { color: colors.text, fontSize: typeScale.body, lineHeight: 20, fontWeight: weight.medium },
    tlMeta: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minWidth: 0 },
    tlSeq: { color: colors.textMuted, fontSize: typeScale.small, fontVariant: ['tabular-nums'] },
    tlWho: { color: colors.textSecondary, fontSize: typeScale.small, flexShrink: 1 },
    tlProject: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1, minWidth: 0 },
    tlTag: {
      flexShrink: 0,
      color: colors.textMuted,
      fontSize: typeScale.caption,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radius.pill,
      paddingHorizontal: 6,
    },
    tlTime: { color: colors.textMuted, fontSize: typeScale.small, flexShrink: 0 },
    dot: { width: 7, height: 7, borderRadius: radius.pill },
    agentBadge: {
      position: 'absolute',
      right: -3,
      bottom: -3,
      width: 14,
      height: 14,
      borderRadius: radius.pill,
      backgroundColor: colors.accent,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1.5,
      borderColor: surface,
    },
    expand: {
      minHeight: 44,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      marginTop: spacing.xs,
      borderRadius: radius.item,
      borderWidth: 1.5,
      borderColor: 'transparent',
    },
    expandText: { color: colors.accent, fontSize: 13, fontWeight: weight.medium },

    // 30-day Daily Chart
    chartMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: spacing.xs,
      gap: spacing.sm,
    },
    axisUnit: { color: colors.textMuted, fontSize: typeScale.caption },
    chartReadout: { color: colors.textSecondary, fontSize: typeScale.small, fontVariant: ['tabular-nums'], flexShrink: 1 },
    axis: { width: 26, justifyContent: 'space-between', paddingRight: 4 },
    axisText: { color: colors.textMuted, fontSize: typeScale.caption, fontVariant: ['tabular-nums'] },
    plot: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'flex-end',
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    avgLine: {
      position: 'absolute',
      left: 0,
      right: 0,
      borderTopWidth: 1,
      borderStyle: 'dashed',
      borderColor: colors.textMuted,
      opacity: 0.45,
    },
    barSlot: {
      flex: 1,
      height: '100%',
      justifyContent: 'flex-end',
      alignItems: 'center',
    },
    barSlotFocus: {
      backgroundColor: colors.tonalBg,
      borderRadius: radius.inline,
    },
    bar: {
      width: '66%',
      borderTopLeftRadius: radius.inline,
      borderTopRightRadius: radius.inline,
    },
    barSelected: {
      borderWidth: 1,
      borderColor: colors.text,
    },
    barZeroDot: {
      width: '66%',
      height: 1,
      backgroundColor: baseCell,
    },
    xAxis: { flexDirection: 'row', marginLeft: 26, marginTop: 4 },
    xTickSlot: { flex: 1, height: 16 },
    tick: { position: 'absolute', width: 48 },
    tickCenter: { left: '50%', marginLeft: -24, textAlign: 'center' },
    tickFirst: { left: 0, textAlign: 'left' },
    tickLast: { right: 0, textAlign: 'right' },

    // Leaderboard
    lbRow: {
      minHeight: 46,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingHorizontal: spacing.sm,
      paddingVertical: 6,
      borderRadius: radius.item,
    },
    lbFirst: { backgroundColor: colors.tonalBg },
    rank: { width: 18, textAlign: 'center', color: colors.textMuted, fontWeight: weight.strong, fontSize: 13, fontVariant: ['tabular-nums'] },
    rankFirst: { color: colors.accent },
    rankTop: { color: colors.textSecondary },
    lbName: { color: colors.text, fontSize: typeScale.body, fontWeight: weight.medium },
    lbCount: { color: colors.text, fontSize: typeScale.title, fontWeight: weight.strong, minWidth: 32, textAlign: 'right', fontVariant: ['tabular-nums'] },

    // Project distribution (sorted horizontal bars)
    projList: { gap: spacing.sm + 2 },
    projItem: { gap: 4 },
    projRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    projName: { flex: 1, color: colors.text, fontSize: 13, fontWeight: weight.medium, minWidth: 0 },
    projCount: { color: colors.text, fontWeight: weight.strong, fontSize: 13, fontVariant: ['tabular-nums'], flexShrink: 0 },
    projPct: { color: colors.textMuted, fontSize: typeScale.small, width: 34, textAlign: 'right', fontVariant: ['tabular-nums'], flexShrink: 0 },
    projTrack: {
      height: 6,
      borderRadius: radius.pill,
      backgroundColor: baseCell,
      overflow: 'hidden',
    },
    projFill: {
      height: '100%',
      borderRadius: radius.pill,
    },

    // Heatmap
    heatWrap: { gap: spacing.xs },
    heatMonths: { height: 16, position: 'relative' },
    heatMonthLabel: { position: 'absolute', top: 0 },
    heatCellActive: { borderWidth: 1.5, borderColor: colors.text },
    heatLegendRow: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      alignItems: 'center',
      marginTop: spacing.xs,
    },
    heatLegend: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0 },
    heatSwatch: { width: 10, height: 10, borderRadius: radius.inline },

    // Accessible >=44x44 day stepper (no overlapping hitSlop)
    stepperRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: spacing.sm,
      gap: spacing.sm,
      minHeight: 44,
    },
    stepperReadout: {
      color: colors.textSecondary,
      fontSize: typeScale.small,
      flex: 1,
      minWidth: 0,
      fontVariant: ['tabular-nums'],
    },
    stepperBtns: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      flexShrink: 0,
    },
    stepperBtn: {
      width: 44,
      height: 44,
      borderRadius: radius.control,
      backgroundColor: colors.subtleFill,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1.5,
      borderColor: 'transparent',
    },
    stepperBtnDisabled: {
      opacity: 0.38,
    },

    // Streaks
    foot: { color: colors.textMuted, fontSize: typeScale.small, flexShrink: 1 },
    stats: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: spacing.xl,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
      paddingTop: spacing.md,
      marginTop: spacing.md,
    },
    statValue: { color: colors.text, fontSize: 16, fontWeight: weight.strong, marginTop: 2, fontVariant: ['tabular-nums'] },
  });

  return {
    ...st,
    heat,
    zeroBar: baseCell,
    histBar,
    todayBar: colors.accent,
  };
};

type DashStyles = ReturnType<typeof makeDashStyles>;

function useDashStyles(): DashStyles {
  const [v, setV] = useState(0);
  useEffect(() => onThemeChange(() => setV(n => n + 1)), []);
  return useMemo(makeDashStyles, [v]);
}
