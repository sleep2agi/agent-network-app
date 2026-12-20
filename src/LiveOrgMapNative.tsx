// 安卓 / iOS 的「活的组织图」（admin 2026-11-20「安卓端跟折叠屏也要跟电脑同步一下，搞得好一点、炫一点」）。
//
// 桌面版（LiveOrgMap.tsx）直接画 DOM <svg>；原生没有 DOM，这里用 react-native-svg 画同一套几何：
//   · 摆放 / 归桶 / 边 —— 复用 live-org-model.ts 的纯函数（已经有单测），不另写一套；
//   · 颜色 —— 部门色簇（hue 表）+ 暖黄光晕（MobileWindowGlow 已在最外层铺）；
//   · 动 —— 只让「有 agent 在跑」的簇做很轻的呼吸（3s 一轮、半径 ±2%），派活线是静态虚线；
//           不做持续流光/粒子（负责人 2026-11-20 定的「安静设计」口径）。
//   · 交互 —— 点簇钻进去（有子部门才可钻），点 agent 点头像进聊天。
//
// 形态：<700dp 单屏聚焦（主形态）；≥700dp 单屏 + 右侧详情栏（部门 agent 列表 + 最近派活）。
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, G, Path, Rect, Text as SvgText } from 'react-native-svg';
import { Text } from './ui-text';
import { useTranslation } from './i18n-react';
import { Ionicons } from './icons';
import { isWorking } from './agents-list';
import { fetchScopedStatus, fetchTasks, type HubConfig, type HubTask } from './api';
import type { AgentOrgData, PlacedAgent } from './agent-org-model';
import { buildClusters, buildEdges, buildNarrowClusters, breathRadius, clusterHaloRadius, clusterLabelLayout, clusterLabelScrim, clusterTintHex, corePosition, edgeEnds, fitClustersToCanvas, dotPositions, dotRadius, CORE, UNASSIGNED, type Cluster, type LiveAgent } from './live-org-model';
import { buildStatusByAlias, liveAgentsFromPlaced } from './org-showcase-model';
import { colors, radius, spacing, themeMode, type as typeScale, weight } from './theme';

const WINDOW_MS = 10 * 60_000;
const TASK_LIMIT = 200;
const POLL_MS = 30_000;
const BREATH_PERIOD_MS = 3000;
/** Low-frequency breath cadence (4 fps vs old 60 fps Animated.addListener) to avoid Fabric/RNSVG Native Heap churn (#5421). */
const BREATH_TICK_MS = 250;

const clusterTint = clusterTintHex;
const EMPTY_STATUS = new Map<string, string>();
type ReadState = 'loading' | 'ready' | 'failed';


export default function LiveOrgMapNative(p: {
  cfg: HubConfig;
  data: AgentOrgData;
  placed: PlacedAgent[];
  /** 父页已拉到的实时状态，用于首帧与组织首页保持同一快照，避免闪 0（#5427）。 */
  initialStatus?: ReadonlyMap<string, string>;
  hasInitialStatus?: boolean;
  /** 架构图轮询刷新状态后同步回父页，保证返回组织首页时两屏严格同口径（#5427）。 */
  onStatusUpdate?: (status: ReadonlyMap<string, string>) => void;
  onOpenAgent?: (alias: string) => void;
  onOpenDept?: (id: string | null) => void;
  onBack?: () => void;
  /** 宽窗两栏组织页右侧时扣掉左侧 272dp 部门树宽，避免右详情栏把画布挤扁。 */
  besideSidebar?: boolean;
}) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  // 断点看**窗口**宽度，不看画布宽度：画布一旦被右栏挤窄，用画布宽度判定会「出现右栏→画布变窄→
  // 又变回单屏→画布变宽」来回抖。
  const win = useWindowDimensions();
  const [root, setRoot] = useState<string | null>(null);
  const [visible, setVisible] = useState(5);
  useEffect(() => setVisible(5), [root]);
  const { t, language } = useTranslation();
  const [liveStatus, setStatus] = useState<ReadonlyMap<string, string>>();
  const status = liveStatus ?? p.initialStatus ?? EMPTY_STATUS;
  const [tasks, setTasks] = useState<HubTask[]>();
  const [now, setNow] = useState(() => Date.now());
  const [attempt, setAttempt] = useState(0);
  const [statusRead, setStatusRead] = useState<ReadState>('loading');
  const [tasksRead, setTasksRead] = useState<ReadState>('loading');
  const [appActive, setAppActive] = useState(() => AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
  const { cfg, onStatusUpdate } = p;
  useEffect(() => {
    if (!appActive) return;
    let live = true;
    // Neither request may hold back the other. Deduplicate per source during interval polls.
    let readingStatus = false;
    let readingTasks = false;
    const tick = () => {
      if (!readingStatus) {
        readingStatus = true;
        setStatusRead('loading');
        void fetchScopedStatus(cfg).then(st => {
          if (!live) return;
          if (!Array.isArray(st?.sessions)) { setStatusRead('failed'); return; }
          const next = buildStatusByAlias(st.sessions);
          setStatus(next);
          setStatusRead('ready');
          onStatusUpdate?.(next);
        }).catch(() => { if (live) setStatusRead('failed'); }).finally(() => { readingStatus = false; });
      }
      if (!readingTasks) {
        readingTasks = true;
        setTasksRead('loading');
        void fetchTasks(cfg, { limit: TASK_LIMIT, skipStats: true }).then(tk => {
          if (!live) return;
          if (!Array.isArray(tk?.tasks)) { setTasksRead('failed'); return; }
          setTasks(tk.tasks);
          setNow(Date.now());
          setTasksRead('ready');
        }).catch(() => { if (live) setTasksRead('failed'); }).finally(() => { readingTasks = false; });
      }
    };
    tick();
    const id = setInterval(tick, POLL_MS);
    return () => { live = false; clearInterval(id); };
  }, [cfg, onStatusUpdate, appActive, attempt]);

  useEffect(() => { if (root && !p.data.departments.some(d => d.id === root)) setRoot(null); }, [root, p.data]);

  const agents: LiveAgent[] = useMemo(() => liveAgentsFromPlaced(p.placed, status), [p.placed, status]);

  // ≥700dp：单屏 + 右侧详情栏（负责人 2026-11-20 定：<700 只单屏，600 时右栏会把簇压到 300 宽）。
  const wide = (p.besideSidebar ? win.width - 272 : win.width) >= 700;
  // On phones the entire organization page already scrolls. Recompute height on each drill-down.
  const W = size.w, H = p.onBack && !wide ? 320 : Math.max(0, size.h);
  // #6340: 窄屏竖屏用无重叠竖屏行流布局（单人部门不画大空圈、标签不压圆点与邻簇、减少上下空白）；宽屏保留原布局。
  const { clusters, canvasH } = useMemo(() => {
    if (W <= 0 || H <= 0) return { clusters: [] as Cluster[], canvasH: H };
    if (!wide) {
      const res = buildNarrowClusters(p.data.departments, agents, root, W, H, { unassigned: t('agentOrg.unowned'), direct: t('agentOrg.map.direct') });
      return { clusters: res.clusters, canvasH: res.canvasHeight };
    }
    return {
      clusters: fitClustersToCanvas(buildClusters(p.data.departments, agents, root, W, H, { unassigned: t('agentOrg.unowned'), direct: t('agentOrg.map.direct') }, 12), W, H),
      canvasH: H,
    };
  }, [p.data.departments, agents, root, W, H, wide, t, language]);
  const flow = useMemo(() => buildEdges(tasks ?? [], clusters, now, WINDOW_MS, TASK_LIMIT), [tasks, clusters, now]);
  const dark = themeMode() === 'dark';
  const labelScrim = useMemo(() => clusterLabelScrim(dark), [dark]);
  const byId = useMemo(() => new Map(clusters.map(c => [c.id, c])), [clusters]);
  const core = useMemo(() => corePosition(clusters, W, canvasH), [clusters, W, canvasH]);
  const maxCount = Math.max(1, ...flow.edges.map(e => e.count));
  const detailAgents = useMemo(() => clusters.flatMap(c => c.agents), [clusters]);
  const scoped = root ? detailAgents : agents;
  const online = scoped.filter(a => a.online).length;
  const active = useMemo(() => scoped.filter(a => isWorking({ status: status.get(a.alias) ?? '' })), [scoped, status]);
  const working = active.length;
  const idleColor = themeMode() === 'dark' ? '#83B9EF' : '#477DAF';
  const team = p.data.departments.find(d => d.id === root);
  const statusKnown = liveStatus !== undefined || p.hasInitialStatus || status.size > 0;
  const tasksKnown = tasks !== undefined && W > 0 && H > 0;
  const countLabel = !tasksKnown ? '—' : flow.truncated ? `≥${flow.total}` : String(flow.total);
  const failed = statusRead === 'failed' || tasksRead === 'failed';
  const stale = (statusRead === 'failed' && statusKnown) || (tasksRead === 'failed' && tasksKnown);
  const pending = statusRead === 'loading' || tasksRead === 'loading';
  const recent = flow.edges.slice(0, 3).map(e => ({
    key: `${e.from}>${e.to}`,
    from: e.from === CORE ? '组织核心' : byId.get(e.from)?.name ?? e.from,
    to: e.to === CORE ? '组织核心' : byId.get(e.to)?.name ?? e.to,
    count: e.count,
  }));

  // 呼吸相位（#5421）：避免 60Hz Animated.addListener → setState 每秒重建整棵几百节点的 SVG 树；
  // 改用 4fps 低频节拍，仅在前台且存在在线簇时运行，后台/卸载立即停表。
  const hasOnlineCluster = useMemo(() => clusters.some(c => c.online > 0), [clusters]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => {
      setAppActive(s === 'active');
    });
    return () => sub.remove();
  }, []);
  const [breath, setBreath] = useState(0);
  useEffect(() => {
    if (!hasOnlineCluster || !appActive) return;
    const id = setInterval(() => {
      setBreath((Date.now() % BREATH_PERIOD_MS) / BREATH_PERIOD_MS);
    }, BREATH_TICK_MS);
    return () => clearInterval(id);
  }, [hasOnlineCluster, appActive]);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (Math.abs(width - size.w) > 2 || Math.abs(height - size.h) > 2) setSize({ w: width, h: height });
  };

  const { onOpenDept } = p;
  const openCluster = useCallback((c: Cluster) => {
    if (c.hasChildren) setRoot(c.id);
    else onOpenDept?.(c.id === UNASSIGNED ? null : c.id.replace(/::direct$/, ''));
  }, [onOpenDept]);

  const onOpenAgent = p.onOpenAgent;
  const staticEdges = useMemo(() => flow.edges.map(e => {
    const a = e.from === CORE ? { ...core, r: 10 } : byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) return null;
    const { x1, y1, x2, y2 } = edgeEnds(a, b);
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    const dx = x2 - x1, dy = y2 - y1; const len = Math.hypot(dx, dy) || 1;
    const cx = mx - (dy / len) * len * 0.12, cy = my + (dx / len) * len * 0.12;
    return (
      <Path
        key={`${e.from}>${e.to}`}
        d={`M${x1},${y1} Q${cx},${cy} ${x2},${y2}`}
        fill="none"
        stroke={colors.accent}
        strokeOpacity={dark ? 0.5 : 0.4}
        strokeWidth={1.2 + (e.count / maxCount) * 3.6}
        strokeLinecap="round"
        strokeDasharray="3 6"
      />
    );
  }), [flow.edges, core, byId, dark, maxCount]);

  const staticClustersAndDots = useMemo(() => (
    <>
      {clusters.map(c => {
        const tint = clusterTint(c.hue, dark);
        return (
          <G key={`ring-${c.id}`} onPress={() => openCluster(c)}>
            {!wide && c.r < 24 ? (
              <Circle cx={c.x} cy={c.y} r={24} fill="transparent" />
            ) : null}
            <Circle
              cx={c.x}
              cy={c.y}
              r={c.r}
              fill={colors.card}
              fillOpacity={0.78}
              stroke={tint}
              strokeOpacity={0.65}
              strokeWidth={1.2}
            />
          </G>
        );
      })}
      {clusters.flatMap(c => dotPositions(c.agents.length, c.r).map((pos, i) => {
        const agent = c.agents[i];
        if (!agent) return null;
        const working = isWorking({ status: status.get(agent.alias) ?? '' });
        // Preserve air between neighbours even in 200-person teams on a narrow screen.
        const maxR = Math.max(0.8, 0.57 * c.r / Math.sqrt(c.agents.length));
        return (
          <Circle
            key={`dot-${c.id}-${agent.alias}`}
            cx={c.x + pos.x}
            cy={c.y + pos.y}
            r={Math.min(dotRadius(c.r, agent.online), maxR) * (working ? 1 : agent.online ? 0.87 : 0.72)}
            fill={working ? colors.running : agent.online ? idleColor : colors.textMuted}
            fillOpacity={working ? 1 : agent.online ? 0.83 : statusKnown ? 0.44 : 0.2}
            onPress={() => onOpenAgent?.(agent.alias)}
          />
        );
      }))}
      {/* #5425: 标签图层严格置于所有圆点与光晕之后，配浅/深色半透明底板（scrim）与自适应字号/截断，
          避免大气泡圆点或邻簇光晕遮挡部门名与计数，也避免小气泡（如 SF 0/0 在跑）文案溢出。 */}
      {clusters.map(c => {
        const meta = statusKnown
          ? t('agentOrg.map.ratio', { online: c.online, total: c.agents.length })
          : t('agentOrg.map.members', { count: c.agents.length });
        const lbl = clusterLabelLayout(c, meta, { width: W, height: canvasH });
        return (
          <G key={`label-${c.id}`} onPress={() => openCluster(c)}>
            <Rect
              x={lbl.scrim.x}
              y={lbl.scrim.y}
              width={lbl.scrim.width}
              height={lbl.scrim.height}
              rx={lbl.scrim.rx}
              ry={lbl.scrim.rx}
              fill={labelScrim.fill}
              fillOpacity={labelScrim.fillOpacity}
              stroke={labelScrim.stroke}
              strokeOpacity={labelScrim.strokeOpacity}
              strokeWidth={0.8}
            />
            <SvgText
              x={lbl.centerX}
              y={lbl.nameY}
              fill={colors.text}
              fontSize={lbl.nameFontSize}
              fontWeight="600"
              textAnchor="middle"
            >
              {lbl.nameText}
            </SvgText>
            <SvgText
              x={lbl.centerX}
              y={lbl.metaY}
              fill={colors.textSecondary}
              fontSize={lbl.metaFontSize}
              textAnchor="middle"
            >
              {lbl.metaText}
            </SvgText>
          </G>
        );
      })}
    </>
  ), [clusters, dark, labelScrim, W, canvasH, wide, openCluster, onOpenAgent, statusKnown, status, idleColor, t]);

  const svgElement = W > 0 && canvasH > 0 ? (
    <Svg width={W} height={canvasH} viewBox={`0 0 ${W} ${canvasH}`}>
      {/* 派活线：静态虚线（不做持续流光） */}
      {staticEdges}

      {/* 部门簇呼吸光环（仅此层随低频节拍更新） */}
      {clusters.map(c => {
        const tint = clusterTint(c.hue, dark);
        const r = c.online > 0 ? breathRadius(c.r, breath) : c.r;
        return (
          <Circle
            key={`halo-${c.id}`}
            cx={c.x}
            cy={c.y}
            r={clusterHaloRadius(r, !wide)}
            fill={tint}
            fillOpacity={dark ? 0.09 : 0.05}
            onPress={() => openCluster(c)}
          />
        );
      })}
      {staticClustersAndDots}
    </Svg>
  ) : null;

  return (
    <View style={{ flex: 1, minHeight: 0, paddingHorizontal: wide ? spacing.lg : spacing.md, paddingTop: wide ? spacing.lg : spacing.xs }} testID="live-org-map-native">
      <View style={{ flex: 1, minHeight: 0, flexDirection: wide ? 'row' : 'column', gap: wide ? spacing.lg : spacing.sm }}>
      <View style={{ flex: 1, minHeight: 0 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: spacing.sm }}>
        {(p.onBack || team) ? (
          <Pressable testID={team ? 'live-org-native-back' : 'agent-org-chart-back'} accessibilityRole="button"
            onPress={team ? () => setRoot(team.parent_id ?? null) : p.onBack}
            style={({ pressed }) => [{ flexDirection: 'row', minHeight: 44, alignItems: 'center', width: p.onBack ? '30%' : undefined, maxWidth: '36%', opacity: pressed ? 0.55 : 1 }]}>
            <Ionicons name="chevron-back" size={19} color={colors.accent} />
            <Text style={{ color: colors.accent, fontSize: typeScale.small, flexShrink: 1 }} numberOfLines={1}>
              {team ? p.data.departments.find(d => d.id === team.parent_id)?.name ?? t('agentOrg.map.title') : t('agentOrg.back')}
            </Text>
          </Pressable>
        ) : null}
        <Text accessibilityRole="header" numberOfLines={1} style={{ flex: 1, fontSize: 18, fontWeight: weight.strong, color: colors.text, textAlign: p.onBack ? 'center' : 'left' }}>
          {team?.name ?? t('agentOrg.map.title')}
        </Text>
        <Pressable testID="org-map-refresh" accessibilityRole="button" accessibilityLabel={t('agentOrg.map.refresh')}
          disabled={pending && !failed} onPress={() => setAttempt(n => n + 1)}
          style={({ pressed }) => [{ minHeight: 44, minWidth: 44, width: p.onBack ? '30%' : undefined, alignItems: 'center', justifyContent: 'flex-end', flexDirection: 'row', gap: 4, paddingRight: 4, opacity: pressed ? 0.5 : 1 }]}>
          {failed ? <Text style={{ color: colors.accent, fontSize: typeScale.small }}>{t('agentOrg.retry')}</Text> : null}
          <Ionicons name="refresh-outline" size={19} color={failed ? colors.accent : colors.textSecondary} />
        </Pressable>
      </View>
      <View testID="live-org-native-summary" style={{ flexDirection: 'row', alignItems: 'stretch', paddingVertical: spacing.md, marginBottom: spacing.sm, backgroundColor: colors.card, borderRadius: radius.control, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
        {[
          { id: 'total', label: t('agentOrg.map.people'), value: scoped.length },
          { id: 'online', label: t('agentOrg.map.online'), value: statusKnown ? online : '—' },
          { id: 'busy', label: t('agentOrg.map.busy'), value: statusKnown ? working : '—', active: statusKnown && working > 0 },
          { id: 'tasks', label: t('agentOrg.map.tasks'), value: countLabel },
        ].map((item, i) => (
          <View key={item.id} testID={`org-metric-${item.id}`} style={{ flex: i === 3 ? 1.4 : 1, alignItems: 'center', gap: 3, borderLeftWidth: i ? StyleSheet.hairlineWidth : 0, borderColor: colors.border }}>
            <Text style={{ color: item.active ? colors.running : item.id === 'online' && online > 0 ? idleColor : colors.text, fontVariant: ['tabular-nums'], fontSize: 20, fontWeight: weight.strong }}>{item.value}</Text>
            <Text style={{ color: colors.textSecondary, fontSize: 11, textAlign: 'center' }}>{item.label}</Text>
          </View>
        ))}
      </View>
      {failed || !statusKnown || !tasksKnown ? (
        <Text accessibilityLiveRegion="polite" testID={failed ? 'org-map-error' : 'org-map-loading'} style={{ color: colors.textSecondary, fontSize: typeScale.small, textAlign: 'center', marginBottom: spacing.sm }}>
          {failed ? t(stale ? 'agentOrg.map.stale' : 'agentOrg.map.error') : t('agentOrg.map.loading')}
        </Text>
      ) : null}

      <View style={p.onBack && !wide ? { height: Math.max(320, canvasH) } : { flex: 1, minHeight: 320 }} onLayout={onLayout} testID="live-org-native-canvas">
        {!clusters.length && W > 0 ? <Text style={{ color: colors.textSecondary, textAlign: 'center' }}>{t('agentOrg.map.empty')}</Text> : null}
        {!p.onBack && !wide && canvasH > H ? (
          <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false}>
            {svgElement}
          </ScrollView>
        ) : svgElement}
      </View>
      {!wide && working > 0 && p.onOpenAgent && p.onBack ? (
        <View testID="org-active-members" style={{ marginTop: spacing.md, paddingHorizontal: spacing.xs }}>
          <Text style={{ color: colors.text, fontWeight: weight.strong, fontSize: typeScale.body, marginBottom: spacing.sm }}>
            {t('agentOrg.map.active')}
          </Text>
          {active.slice(0, visible).map(a => (
            <Pressable key={a.alias} onPress={() => p.onOpenAgent?.(a.alias)} accessibilityRole="button"
              style={({ pressed }) => [{ minHeight: 46, flexDirection: 'row', gap: spacing.sm, alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border, opacity: pressed ? 0.6 : 1 }]}>
              <View style={{ width: 7, height: 7, borderRadius: radius.pill, backgroundColor: colors.running }} />
              <Text style={{ color: colors.text, fontSize: typeScale.body, flex: 1 }} numberOfLines={1}>{a.alias}</Text>
              <Text style={{ color: colors.textSecondary, fontSize: typeScale.small, maxWidth: '40%' }} numberOfLines={1}>
                {p.data.departments.find(d => d.id === a.departmentId)?.name ?? t('agentOrg.unowned')}
              </Text>
              <Ionicons name="chevron-forward" size={15} color={colors.textMuted} />
            </Pressable>
          ))}
          {active.length > visible ? (
            <Pressable accessibilityRole="button" testID="org-active-more" onPress={() => setVisible(n => n + 20)}
              style={{ alignItems: 'center', justifyContent: 'center', minHeight: 44 }}>
              <Text style={{ color: colors.accent, fontSize: typeScale.small }}>{t('agentOrg.map.more', { count: active.length - visible })}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      </View>
      {wide ? (
        <View style={{ width: 300 }} testID="live-org-native-detail">
          <Text style={{ color: colors.text, fontSize: typeScale.body, fontWeight: weight.strong, marginBottom: spacing.sm }} numberOfLines={1}>
            {`${root && wide ? (p.data.departments.find(d => d.id === root)?.name ?? '部门') : '整个组织'} · ${detailAgents.length} 个 Agent`}
          </Text>
          {detailAgents.slice(0, 6).map(a => (
            <Pressable key={a.alias} accessibilityRole="button" onPress={() => p.onOpenAgent?.(a.alias)} testID={`live-org-native-agent-${a.alias}`}
              style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 7, paddingHorizontal: spacing.sm, borderRadius: radius.control, backgroundColor: colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, marginBottom: 6 }}>
              <View style={{ width: 7, height: 7, borderRadius: radius.pill, backgroundColor: a.online ? colors.running : colors.textMuted }} />
              <Text style={{ color: colors.text, fontSize: typeScale.small, flex: 1 }} numberOfLines={1}>{a.alias}</Text>
              <Text style={{ color: colors.textMuted, fontSize: 10 }}>{!statusKnown ? '—' : isWorking({ status: status.get(a.alias) ?? '' }) ? t('agentOrg.map.busy') : a.online ? t('agentOrg.map.online') : '离线'}</Text>
            </Pressable>
          ))}
          <Text style={{ color: colors.text, fontSize: typeScale.body, fontWeight: weight.strong, marginTop: spacing.md, marginBottom: spacing.sm }}>最近派活</Text>
          {recent.length === 0 ? (
            <Text style={{ color: colors.textMuted, fontSize: typeScale.small }}>{tasksKnown ? '近 10 分钟没有跨团队派活' : '—'}</Text>
          ) : recent.map(r => (
            <View key={r.key} style={{ paddingVertical: 6 }}>
              <Text style={{ color: colors.textSecondary, fontSize: typeScale.small }} numberOfLines={1}>{`${r.from} → ${r.to}`}</Text>
              <Text style={{ color: colors.textMuted, fontSize: 10 }}>{`${r.count} 次`}</Text>
            </View>
          ))}
        </View>
      ) : null}
      </View>

    </View>
  );
}

/**
 * 安卓（含折叠屏）与截图模拟用这个组件；iOS 暂不切（负责人说 iOS 单独评估），web 桌面仍走 DOM 版。
 * `?orgSim=native` 只在 web 导出里打开它，给截图/回归用（与 safeAreaSim / glowSim 同类做法）。
 */
export function nativeOrgMapActive(): boolean {
  if (Platform.OS === 'android') return true;
  if (Platform.OS !== 'web') return false;
  try { return new URLSearchParams((globalThis as any).location?.search ?? '').get('orgSim') === 'native'; } catch { return false; }
}
