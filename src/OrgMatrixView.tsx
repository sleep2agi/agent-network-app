/**
 * #6120 / #6121 — 桌面端「组织 → 架构图」产品线 × 岗位职能矩阵视图（全局大图 + 分产品线聚焦 + 真实实时协作流）。
 *
 * 性能与真实性硬护栏：
 * - 首屏矩阵零额外网络请求：100% 消费父页已加载的 `data` / `placed` / `statusByAlias`；
 * - 实时协作流仅在挂载 + 页面可见（visibilitychange）+ 窗口聚焦（focus/blur）时运行增量轮询（支持 ETag 304 与老 Hub 404 优雅降级）；
 *   切页、失焦或卸载立即清定时器、AbortController 中断在途请求并停动效，0 后台负载；
 * - 活跃泡泡硬上限 ≤ 5（高频边折叠 ×N）、真实交付物飘动硬上限 ≤ 6（纯 CSS GPU transform/opacity，绝不触发 layout reflow），
 *   支持一键「暂停动效」并自动尊重 prefers-reduced-motion；点击按需拉取单条任务详情。
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import AliasAvatar from './AliasAvatar';
import { requestProfileCard } from './profile-card-bus';
import { colors, onThemeChange, radius, spacing, themeMode, type as typeScale, weight } from './theme';
import { mobileGlowActive } from './glow-mode';
import { useTranslation } from './i18n-react';
import './i18n-agent-org';
import { fetchTaskDetail, type HubConfig, type HubTask } from './api';
import type { AgentOrgData, PlacedAgent } from './agent-org-model';
import {
  buildOrgMatrix,
  parseDirectRowParentId,
  UNASSIGNED_LINE_ID,
  type OrgMatrixAgent,
  type OrgMatrixCell,
  type OrgProductLine,
  type OrgRoleKey,
} from './org-matrix-model';
import {
  fetchOrgLiveFlow,
  fetchOrgPresence,
  ORG_LIVE_FLOW_POLL_MS,
  parseTaskAttachments,
  selectFlyingDeliverables,
  selectVisibleBubbles,
  shouldPollOrgLiveFlow,
  type OrgFlyingDeliverable,
  type OrgLiveFlowSnapshot,
  type OrgVisibleBubble,
} from './org-live-flow';

const alpha = (hex: string, a: number) => `${hex}${Math.round(a * 255).toString(16).padStart(2, '0')}`;
const FLOW_STYLE_ID = 'anet-org-live-flow-keyframes';

function ensureFlowKeyframes(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  if (document.getElementById(FLOW_STYLE_ID)) return;
  const el = document.createElement('style');
  el.id = FLOW_STYLE_ID;
  el.textContent = `
    @keyframes anet-org-deliverable-glide {
      0% { transform: translate3d(-3px, 0, 0); opacity: 0.65; }
      50% { transform: translate3d(4px, 0, 0); opacity: 1; }
      100% { transform: translate3d(-3px, 0, 0); opacity: 0.65; }
    }
    @keyframes anet-org-bubble-pulse {
      0% { transform: translate3d(-1px, 0, 0); opacity: 0.72; }
      50% { transform: translate3d(2px, 0, 0); opacity: 1; }
      100% { transform: translate3d(-1px, 0, 0); opacity: 0.72; }
    }
  `;
  document.head?.appendChild(el);
}

function deliverableIconName(kind: OrgFlyingDeliverable['kind']): 'attach-outline' | 'git-pull-request-outline' | 'clipboard-outline' | 'document-text-outline' {
  if (kind === 'file') return 'attach-outline';
  if (kind === 'pr') return 'git-pull-request-outline';
  if (kind === 'requirement') return 'clipboard-outline';
  return 'document-text-outline';
}

type DetailSelection = {
  taskId: string;
  fromName: string;
  toName: string;
  preview: string;
  status: string;
};

export default function OrgMatrixView(p: {
  cfg?: HubConfig;
  data: AgentOrgData;
  placed: PlacedAgent[];
  statusByAlias?: ReadonlyMap<string, string> | null;
  statusReady?: boolean;
  onStatusUpdate?: (status: ReadonlyMap<string, string>) => void;
  onOpenAgent?: (alias: string) => void;
  onOpenChat?: (alias: string) => void;
  onOpenDept?: (deptId: string | null) => void;
  modeToggle?: ReactNode;
}) {
  const { t } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const [selectedRole, setSelectedRole] = useState<OrgRoleKey | null>(null);
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [flow, setFlow] = useState<OrgLiveFlowSnapshot | null>(null);
  const flowRef = useRef<OrgLiveFlowSnapshot | null>(null);

  const [pageVisible, setPageVisible] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible');
  const [windowFocused, setWindowFocused] = useState(() =>
    typeof document === 'undefined' ? true : (typeof document.hasFocus === 'function' ? document.hasFocus() : true));
  const [reducedMotion, setReducedMotion] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  const [motionPaused, setMotionPaused] = useState(false);

  const [detailTarget, setDetailTarget] = useState<DetailSelection | null>(null);
  const [detailState, setDetailState] = useState<{ loading: boolean; task: HubTask | null; failed: boolean }>({
    loading: false,
    task: null,
    failed: false,
  });

  // 注入 GPU 合成动画 keyframes（仅 transform + opacity，无 layout reflow）
  useEffect(() => { ensureFlowKeyframes(); }, []);

  // 监听页面可见性、窗口焦点与系统减弱动效偏好
  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const onVis = () => setPageVisible(document.visibilityState === 'visible');
    const onFocus = () => setWindowFocused(true);
    const onBlur = () => setWindowFocused(false);
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    const mq = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    const onMotionPref = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq?.addEventListener?.('change', onMotionPref);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
      mq?.removeEventListener?.('change', onMotionPref);
    };
  }, []);

  const pollingActive = !!p.cfg && shouldPollOrgLiveFlow({ mounted: true, pageVisible, windowFocused });
  const motionActive = pollingActive && !motionPaused && !reducedMotion;

  // 仅在挂载 + 页面可见 + 窗口聚焦时运行增量轮询；切页/失焦/卸载立即清定时器并中止在途请求
  useEffect(() => {
    if (!pollingActive || !p.cfg) return;
    let alive = true;
    let inflight: AbortController | null = null;
    let nextPresenceAt = 0;
    const tick = async () => {
      inflight?.abort();
      const ctrl = new AbortController();
      inflight = ctrl;
      try {
        const res = await fetchOrgLiveFlow(p.cfg!, { prev: flowRef.current, signal: ctrl.signal });
        if (!alive || ctrl.signal.aborted) return;
        if (res.kind === 'ok') {
          flowRef.current = res.snapshot;
          setFlow(res.snapshot);
          if (res.snapshot.source === 'legacy-fallback') {
            if (res.statusByAlias) p.onStatusUpdate?.(res.statusByAlias);
            return;
          }
        }
        // Keep first paint independent of presence. Share the visible-only poll and its abort signal.
        if (p.onStatusUpdate && Date.now() >= nextPresenceAt) {
          nextPresenceAt = Date.now() + 30_000;
          const presence = await fetchOrgPresence(p.cfg!, { signal: ctrl.signal });
          if (alive && !ctrl.signal.aborted && presence) p.onStatusUpdate(presence);
        }
      } catch {
        // 静默忽略网络抖动或中断，绝不影响矩阵正常使用
      }
    };
    void tick();
    const timer = setInterval(() => { void tick(); }, ORG_LIVE_FLOW_POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
      inflight?.abort();
    };
  }, [p.cfg, pollingActive, p.onStatusUpdate]);

  // 点击泡泡或交付物时按需拉取单条完整任务详情（GET /api/tasks?task_id=...&limit=1）
  useEffect(() => {
    if (!detailTarget || !p.cfg) {
      setDetailState({ loading: false, task: null, failed: false });
      return;
    }
    let alive = true;
    setDetailState({ loading: true, task: null, failed: false });
    void fetchTaskDetail(p.cfg, detailTarget.taskId)
      .then(task => {
        if (!alive) return;
        setDetailState({ loading: false, task, failed: !task });
      })
      .catch(() => {
        if (!alive) return;
        setDetailState({ loading: false, task: null, failed: true });
      });
    return () => { alive = false; };
  }, [detailTarget, p.cfg]);

  const matrix = useMemo(
    () => buildOrgMatrix({
      data: p.data,
      placed: p.placed,
      statusByAlias: p.statusByAlias,
      selectedProductLineId: selectedLineId,
      collapsedIds,
      unassignedLabel: t('agentOrg.unowned'),
      directLabel: t('agentOrg.matrix.directRow'),
      allOrgLabel: t('agentOrg.matrix.allOrg'),
    }),
    [p.data, p.placed, p.statusByAlias, selectedLineId, collapsedIds, t],
  );

  // 若选中的产品线被删除或切换网络不存在，自动复位回全局大图。
  useEffect(() => {
    if (selectedLineId && !matrix.activeProductLine) {
      setSelectedLineId(null);
      setSelectedRole(null);
    }
  }, [selectedLineId, matrix.activeProductLine]);

  // 产品线聚焦态仅展示与该产品线内 Agent 相关的真实协作泡泡与交付物
  const allowedAliases = useMemo(() => {
    if (!matrix.activeProductLine) return null;
    const set = new Set<string>();
    for (const role of matrix.visibleRoles) {
      for (const item of matrix.activeProductLine.cells[role.key].agents) {
        set.add(item.agent.alias);
      }
    }
    return set;
  }, [matrix.activeProductLine, matrix.visibleRoles]);

  const hueByAlias = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of matrix.allRows) {
      for (const role of Object.keys(row.cells) as OrgRoleKey[]) {
        for (const item of row.cells[role].agents) {
          map.set(item.agent.alias, row.hue);
        }
      }
    }
    return map;
  }, [matrix.allRows]);

  const visibleBubbles = useMemo(
    () => selectVisibleBubbles(flow, { allowedAliases }),
    [flow, allowedAliases],
  );
  const flyingDeliverables = useMemo(
    () => selectFlyingDeliverables(flow, { allowedAliases }),
    [flow, allowedAliases],
  );

  const dark = themeMode() === 'dark';
  const glass = mobileGlowActive();
  const surfaceBg = glass ? colors.card + (dark ? 'cc' : 'dd') : colors.card;
  const totalAll = matrix.allRows.reduce((s, r) => s + r.total, 0);

  const focusLine = (lineId: string | null, role: OrgRoleKey | null = null) => {
    setSelectedLineId(lineId);
    setSelectedRole(lineId ? role : null);
  };

  const toggleCollapse = (deptId: string) => {
    setCollapsedIds(prev => {
      const next = new Set(prev);
      if (next.has(deptId)) next.delete(deptId);
      else next.add(deptId);
      return next;
    });
  };

  const openBubbleDetail = (b: OrgVisibleBubble) => {
    setDetailTarget({
      taskId: b.latestTaskId,
      fromName: b.fromName,
      toName: b.toName,
      preview: b.preview,
      status: b.status,
    });
  };

  const openDeliverableDetail = (d: OrgFlyingDeliverable) => {
    setDetailTarget({
      taskId: d.taskId,
      fromName: d.toAlias,
      toName: d.fromAlias,
      preview: d.label,
      status: 'replied',
    });
  };

  const renderCell = (line: OrgProductLine, cell: OrgMatrixCell) => {
    if (cell.total === 0) {
      return (
        <View
          key={cell.role}
          testID={`org-matrix-cell-${line.id}-${cell.role}`}
          style={[styles.cell, styles.cellEmpty, { borderColor: colors.border }]}
        >
          <Text style={[styles.cellDash, { color: colors.textMuted }]}>·</Text>
        </View>
      );
    }
    const tintBg = alpha(line.hue, dark ? 0.16 : 0.08);
    const tintBorder = alpha(line.hue, dark ? 0.34 : 0.22);
    return (
      <Pressable
        key={cell.role}
        testID={`org-matrix-cell-${line.id}-${cell.role}`}
        accessibilityRole="button"
        onPress={() => focusLine(line.id, cell.role)}
        style={({ pressed, hovered }: any) => [
          styles.cell,
          { backgroundColor: tintBg, borderColor: hovered ? line.hue : tintBorder },
          pressed && { opacity: 0.78 },
        ]}
      >
        <View style={styles.cellTop}>
          <Text style={[styles.cellCount, { color: colors.text }]}>{cell.total}</Text>
          {cell.online > 0 ? (
            <View style={styles.liveTag}>
              <View style={[styles.dot, { backgroundColor: colors.running }]} />
              <Text style={[styles.liveText, { color: colors.running }]}>{cell.online}</Text>
            </View>
          ) : null}
        </View>
        <View style={styles.avatarStack}>
          {cell.avatars.map((alias, idx) => (
            <View
              key={alias}
              style={[
                styles.avatarWrap,
                { borderColor: colors.card },
                idx > 0 && { marginLeft: -6 },
              ]}
            >
              <AliasAvatar alias={alias} size={20} />
            </View>
          ))}
          {cell.more > 0 ? (
            <Text style={[styles.moreText, { color: colors.textMuted }]}>{`+${cell.more}`}</Text>
          ) : null}
        </View>
      </Pressable>
    );
  };

  const renderAgentCard = (item: OrgMatrixAgent, line: OrgProductLine) => {
    const subDept = item.deptName && item.deptName !== line.name ? item.deptName : null;
    const subParts = [subDept, item.agent.ownerName].filter(Boolean).join(' · ');
    return (
      <Pressable
        key={item.agent.nodeId}
        testID={`org-matrix-agent-${item.agent.alias}`}
        accessibilityRole="button"
        onPress={() => p.onOpenAgent?.(item.agent.alias)}
        style={({ pressed, hovered }: any) => [
          styles.agentCard,
          {
            backgroundColor: surfaceBg,
            borderColor: hovered ? line.hue : colors.border,
          },
          !item.online && { opacity: 0.78 },
          pressed && { opacity: 0.7 },
        ]}
      >
        <View style={styles.agentAvatarBox}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('profileCard.open', { name: item.agent.alias })}
            onPress={e => { e.stopPropagation?.(); requestProfileCard(item.agent.alias, item.agent.nodeId, e); }}
          >
            <AliasAvatar alias={item.agent.alias} size={28} />
          </Pressable>
          <View
            style={[
              styles.agentStatusDot,
              {
                backgroundColor: item.online ? colors.running : colors.textMuted,
                borderColor: colors.card,
              },
            ]}
          />
        </View>
        <View style={styles.agentInfo}>
          <Text style={[styles.agentName, { color: colors.text }]} numberOfLines={1}>
            {item.agent.alias}
          </Text>
          {subParts ? (
            <Text style={[styles.agentSub, { color: colors.textMuted }]} numberOfLines={1}>
              {subParts}
            </Text>
          ) : null}
        </View>
        {p.onOpenChat ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('agentOrg.messageAgent', { name: item.agent.alias })}
            hitSlop={6}
            onPress={(e: any) => { e?.stopPropagation?.(); p.onOpenChat?.(item.agent.alias); }}
            style={({ pressed }) => [styles.chatIconBtn, pressed && { opacity: 0.65 }]}
          >
            <Ionicons name="chatbubble-ellipses-outline" size={14} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </Pressable>
    );
  };

  const active = matrix.activeProductLine;
  const activeRootId = matrix.breadcrumbs[1]?.id ?? null;
  const showDrillMatrix = !!active && matrix.viewMode === 'drilldown' && !selectedRole;
  const focusRoles = active
    ? (selectedRole
      ? matrix.visibleRoles.filter(r => r.key === selectedRole)
      : matrix.visibleRoles)
    : [];

  const renderMatrixTable = (rows: readonly OrgProductLine[], allowToggle: boolean) => (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      <View style={styles.table}>
        <View style={[styles.tableRow, styles.headerRow, { borderBottomColor: colors.border }]}>
          <View style={styles.lineColHeader}>
            <Text style={[styles.colHeaderLabel, { color: colors.textMuted }]}>
              {t('agentOrg.matrix.productLine')}
            </Text>
          </View>
          {matrix.visibleRoles.map(role => (
            <View key={role.key} style={styles.roleColHeader} testID={`org-matrix-col-${role.key}`}>
              <Text style={[styles.colHeaderLabel, { color: colors.text }]} numberOfLines={1}>
                {t(role.labelKey as any)}
              </Text>
              <Text style={[styles.colHeaderMeta, { color: colors.textMuted }]} numberOfLines={1}>
                {role.online > 0 ? `${role.online}/${role.count}` : String(role.count)}
              </Text>
            </View>
          ))}
        </View>

        {rows.map(line => {
          const isChildRow = line.depth > 0;
          const canToggle = allowToggle && !isChildRow && line.hasChildren && !line.isUnassigned;
          const isCollapsed = canToggle && collapsedIds.has(line.id);
          const countSummary = line.online > 0 ? `${line.online}/${line.total}` : String(line.total);
          const subMeta = line.hasChildren && (isChildRow || !allowToggle)
            ? `${countSummary} · ${t('agentOrg.matrix.subteamsCount', { count: line.directChildCount })}`
            : countSummary;
          return (
            <View
              key={line.id}
              testID={`org-matrix-row-${line.id}`}
              style={[
                styles.tableRow,
                isChildRow ? styles.subDataRow : styles.dataRow,
                { borderBottomColor: colors.border },
              ]}
            >
              <View
                style={[
                  styles.lineCell,
                  isChildRow && styles.lineCellChild,
                  {
                    backgroundColor: isChildRow ? colors.subtleFill : surfaceBg,
                    borderColor: colors.border,
                  },
                ]}
              >
                {canToggle ? (
                  <Pressable
                    testID={`org-matrix-toggle-${line.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={t(isCollapsed ? 'agentOrg.matrix.expandTeam' : 'agentOrg.matrix.collapseTeam')}
                    accessibilityState={{ expanded: !isCollapsed }}
                    hitSlop={6}
                    onPress={() => toggleCollapse(line.id)}
                    style={({ pressed }) => [styles.toggleBtn, pressed && { opacity: 0.65 }]}
                  >
                    <Ionicons
                      name={isCollapsed ? 'chevron-forward' : 'chevron-down'}
                      size={13}
                      color={colors.textMuted}
                    />
                  </Pressable>
                ) : isChildRow ? (
                  <View style={[styles.subConnector, { backgroundColor: alpha(line.hue, 0.55) }]} />
                ) : (
                  <View style={[styles.lineAccent, { backgroundColor: line.hue }]} />
                )}
                <Pressable
                  testID={`org-matrix-row-open-${line.id}`}
                  accessibilityRole="button"
                  onPress={() => focusLine(line.id)}
                  style={({ pressed, hovered }: any) => [
                    styles.lineOpenBtn,
                    hovered && { opacity: 0.85 },
                    pressed && { opacity: 0.72 },
                  ]}
                >
                  <View style={styles.lineMeta}>
                    <Text
                      style={[
                        isChildRow ? styles.lineNameChild : styles.lineName,
                        { color: line.isDirectRow ? colors.textSecondary : colors.text },
                      ]}
                      numberOfLines={1}
                    >
                      {line.name}
                    </Text>
                    <Text style={[styles.lineCount, { color: colors.textMuted }]} numberOfLines={1}>
                      {subMeta}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={13} color={colors.textMuted} />
                </Pressable>
              </View>
              {matrix.visibleRoles.map(role => renderCell(line, line.cells[role.key]))}
            </View>
          );
        })}
      </View>
    </ScrollView>
  );

  const detailAttachments = parseTaskAttachments(detailState.task?.meta_json);
  const detailMessage = detailState.task?.content?.trim() || detailTarget?.preview || '';
  const detailReply = (detailState.task?.result ?? detailState.task?.reply ?? '').trim();

  return (
    <View style={styles.root} testID="org-matrix-view">
      {/* 顶栏：简洁标题 + 实时计数 + 暂停动效 + 矩阵/星图切换 */}
      <View style={styles.topBar}>
        <View style={styles.titleBlock}>
          <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
            {active ? active.name : t('agentOrg.matrix.title')}
          </Text>
          <Text style={[styles.summary, { color: colors.textSecondary }]} testID="org-matrix-summary" numberOfLines={1}>
            {t(p.statusReady === false ? 'agentOrg.matrix.totals' : 'agentOrg.matrix.summary', {
              online: matrix.onlineAgents,
              agents: matrix.totalAgents,
              lines: matrix.allRows.length,
            })}
          </Text>
        </View>
        <View style={styles.topActions}>
          {p.cfg ? (
            <Pressable
              testID="org-matrix-motion-toggle"
              accessibilityRole="button"
              accessibilityState={{ selected: motionPaused || reducedMotion }}
              onPress={() => setMotionPaused(v => !v)}
              style={({ pressed }) => [
                styles.motionBtn,
                { backgroundColor: colors.subtleFill, borderColor: colors.border },
                pressed && { opacity: 0.72 },
              ]}
            >
              <Ionicons
                name={motionActive ? 'pause-circle-outline' : 'play-circle-outline'}
                size={14}
                color={motionActive ? colors.textSecondary : colors.textMuted}
              />
              <Text style={[styles.motionBtnText, { color: colors.textSecondary }]} numberOfLines={1}>
                {t(motionActive ? 'agentOrg.matrix.pauseMotion' : 'agentOrg.matrix.resumeMotion')}
              </Text>
            </Pressable>
          ) : null}
          {p.modeToggle ? <View style={styles.toggleSlot}>{p.modeToggle}</View> : null}
        </View>
      </View>

      {/* 产品线快速筛选胶囊：全部大图 + 各真实产品线 */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.filterScroll}
        contentContainerStyle={styles.filterRow}
      >
        <Pressable
          testID="org-matrix-filter-all"
          accessibilityRole="button"
          accessibilityState={{ selected: !active }}
          onPress={() => focusLine(null)}
          style={({ pressed }) => [
            styles.pill,
            {
              backgroundColor: !active ? colors.accent : colors.subtleFill,
              borderColor: !active ? colors.accent : colors.border,
            },
            pressed && { opacity: 0.78 },
          ]}
        >
          <Text style={[styles.pillText, { color: !active ? colors.onAccent : colors.text }]}>
            {`${t('agentOrg.matrix.allLines')} (${totalAll})`}
          </Text>
        </Pressable>
        {matrix.allRows.map(line => {
          const isSelected = activeRootId === line.id;
          return (
            <Pressable
              key={line.id}
              testID={`org-matrix-filter-${line.id}`}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              onPress={() => focusLine(active?.id === line.id ? null : line.id)}
              style={({ pressed }) => [
                styles.pill,
                {
                  backgroundColor: isSelected ? alpha(line.hue, dark ? 0.28 : 0.16) : colors.subtleFill,
                  borderColor: isSelected ? line.hue : colors.border,
                },
                pressed && { opacity: 0.78 },
              ]}
            >
              <View style={[styles.pillDot, { backgroundColor: line.hue }]} />
              <Text style={[styles.pillText, { color: colors.text }]} numberOfLines={1}>
                {`${line.name} (${line.total})`}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* 真实实时协作流与交付物飘动层（仅存在真实 15 分钟内协作记录时渲染，零伪造数据） */}
      {visibleBubbles.length > 0 || flyingDeliverables.length > 0 ? (
        <View
          testID="org-matrix-live-flow"
          style={[styles.flowStrip, { backgroundColor: surfaceBg, borderColor: colors.border }]}
        >
          {visibleBubbles.length > 0 ? (
            <View style={styles.flowSection}>
              <View style={styles.flowSectionHead}>
                <View style={[styles.dot, { backgroundColor: motionActive ? colors.running : colors.textMuted }]} />
                <Text style={[styles.flowLabel, { color: colors.textSecondary }]}>
                  {t('agentOrg.matrix.liveFlowTitle')}
                </Text>
              </View>
              <View style={styles.bubbleRow}>
                {visibleBubbles.map((b, idx) => {
                  const hue = hueByAlias.get(b.fromName) ?? colors.accent;
                  const arcAnimStyle = Platform.OS === 'web' && motionActive
                    ? { animation: `anet-org-bubble-pulse 2.6s ease-in-out ${idx * 0.25}s infinite`, willChange: 'transform, opacity' }
                    : undefined;
                  return (
                    <Pressable
                      key={b.edgeKey}
                      testID={`org-matrix-bubble-${b.latestTaskId}`}
                      accessibilityRole="button"
                      onPress={() => openBubbleDetail(b)}
                      style={({ pressed, hovered }: any) => [
                        styles.bubbleCard,
                        {
                          backgroundColor: alpha(hue, dark ? 0.14 : 0.07),
                          borderColor: hovered ? hue : alpha(hue, dark ? 0.36 : 0.24),
                        },
                        pressed && { opacity: 0.78 },
                      ]}
                    >
                      <View style={styles.bubbleHead}>
                        <AliasAvatar alias={b.fromName} size={18} />
                        <Text style={[styles.bubblePeer, { color: colors.text }]} numberOfLines={1}>
                          {b.fromName}
                        </Text>
                        {Platform.OS === 'web' ? (
                          <svg width="20" height="10" viewBox="0 0 20 10" style={{ flexShrink: 0, overflow: 'visible', ...arcAnimStyle }}>
                            <path d="M 1 7 Q 10 1 18 6" fill="none" stroke={hue} strokeWidth="1.5" strokeLinecap="round" />
                            <path d="M 15 3.5 L 18.5 6 L 15 8.2" fill="none" stroke={hue} strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        ) : (
                          <Ionicons name="arrow-forward" size={11} color={hue} />
                        )}
                        <Text style={[styles.bubblePeer, { color: colors.text }]} numberOfLines={1}>
                          {b.toName}
                        </Text>
                        {b.count > 1 ? (
                          <View style={[styles.countBadge, { backgroundColor: alpha(hue, dark ? 0.3 : 0.18) }]}>
                            <Text style={[styles.countBadgeText, { color: colors.text }]}>{`×${b.count}`}</Text>
                          </View>
                        ) : null}
                      </View>
                      {b.preview ? (
                        <Text style={[styles.bubblePreview, { color: colors.textSecondary }]} numberOfLines={1}>
                          {b.preview}
                        </Text>
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          {flyingDeliverables.length > 0 ? (
            <View style={styles.flowSection}>
              <Text style={[styles.flowLabel, { color: colors.textMuted }]}>
                {t('agentOrg.matrix.deliverablesTitle')}
              </Text>
              <View style={styles.deliverableRow}>
                {flyingDeliverables.map((d, idx) => {
                  const hue = hueByAlias.get(d.fromAlias) ?? colors.running;
                  const glideStyle = Platform.OS === 'web' && motionActive
                    ? ({ animation: `anet-org-deliverable-glide 2.8s ease-in-out ${idx * 0.3}s infinite`, willChange: 'transform, opacity' } as any)
                    : undefined;
                  return (
                    <Pressable
                      key={d.id}
                      testID={`org-matrix-deliverable-${d.taskId}`}
                      accessibilityRole="button"
                      onPress={() => openDeliverableDetail(d)}
                      style={({ pressed, hovered }: any) => [
                        styles.deliverablePill,
                        {
                          backgroundColor: alpha(hue, dark ? 0.18 : 0.1),
                          borderColor: hovered ? hue : alpha(hue, dark ? 0.42 : 0.28),
                        },
                        pressed && { opacity: 0.78 },
                      ]}
                    >
                      <View style={[styles.deliverableIconTrack, glideStyle]}>
                        <Ionicons name={deliverableIconName(d.kind)} size={12} color={hue} />
                      </View>
                      <Text style={[styles.deliverableLabel, { color: colors.text }]} numberOfLines={1}>
                        {d.label}
                      </Text>
                      <Text style={[styles.deliverableRoute, { color: colors.textMuted }]} numberOfLines={1}>
                        {`${d.fromAlias} → ${d.toAlias}`}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      {/* 主体：全部大图（含默认展开的一级子团队行）或 下钻子团队矩阵 / 叶子团队 Agent 卡片 */}
      {totalAll === 0 && matrix.displayRows.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={[styles.summary, { color: colors.textMuted }]}>{t('agentOrg.matrix.empty')}</Text>
        </View>
      ) : !active ? (
        <ScrollView style={styles.bodyScroll} contentContainerStyle={styles.bodyContent} testID="org-matrix-grid">
          {renderMatrixTable(matrix.displayRows, true)}
        </ScrollView>
      ) : (
        <ScrollView style={styles.bodyScroll} contentContainerStyle={styles.focusContent} testID="org-matrix-focus">
          <View style={styles.focusHeader}>
            <Pressable
              testID="org-matrix-focus-back"
              accessibilityRole="button"
              onPress={() => focusLine(null)}
              style={({ pressed }) => [styles.backBtn, { backgroundColor: colors.subtleFill }, pressed && { opacity: 0.7 }]}
            >
              <Ionicons name="chevron-back" size={14} color={colors.accent} />
              <Text style={[styles.backBtnText, { color: colors.accent }]}>{t('agentOrg.matrix.backToAll')}</Text>
            </Pressable>
            <View style={styles.breadcrumbs} testID="org-matrix-breadcrumbs">
              {matrix.breadcrumbs.map((crumb, idx) => {
                const isLast = idx === matrix.breadcrumbs.length - 1;
                const crumbTestId = crumb.id === null ? 'org-matrix-crumb-root' : `org-matrix-crumb-${crumb.id}`;
                return (
                  <View key={crumb.id ?? '__root__'} style={styles.crumbItem}>
                    {idx > 0 ? <Text style={[styles.crumbSep, { color: colors.textMuted }]}>/</Text> : null}
                    {isLast ? (
                      <Text testID={crumbTestId} style={[styles.crumbCurrent, { color: colors.text }]} numberOfLines={1}>
                        {crumb.name}
                      </Text>
                    ) : (
                      <Pressable
                        testID={crumbTestId}
                        accessibilityRole="button"
                        onPress={() => focusLine(crumb.id)}
                        style={({ pressed }) => [styles.crumbBtn, pressed && { opacity: 0.65 }]}
                      >
                        <Text style={[styles.crumbLink, { color: colors.accent }]} numberOfLines={1}>
                          {crumb.name}
                        </Text>
                      </Pressable>
                    )}
                  </View>
                );
              })}
            </View>
            {selectedRole ? (
              <Pressable
                testID="org-matrix-clear-role"
                accessibilityRole="button"
                onPress={() => setSelectedRole(null)}
                style={({ pressed }) => [styles.backBtn, { backgroundColor: colors.subtleFill }, pressed && { opacity: 0.7 }]}
              >
                <Text style={[styles.backBtnText, { color: colors.textSecondary }]}>
                  {`${t(matrix.visibleRoles.find(r => r.key === selectedRole)?.labelKey as any ?? 'agentOrg.matrix.role.general')} ×`}
                </Text>
              </Pressable>
            ) : null}
            {p.onOpenDept ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  const directParent = parseDirectRowParentId(active.id);
                  p.onOpenDept?.(directParent ?? (active.id === UNASSIGNED_LINE_ID ? null : active.id));
                }}
                style={({ pressed }) => [styles.openListBtn, pressed && { opacity: 0.7 }]}
              >
                <Text style={[styles.backBtnText, { color: colors.textSecondary }]}>{t('agentOrg.matrix.openList')}</Text>
                <Ionicons name="open-outline" size={13} color={colors.textMuted} />
              </Pressable>
            ) : null}
          </View>

          {showDrillMatrix ? (
            <View testID="org-matrix-drill-grid">
              {renderMatrixTable(matrix.displayRows, false)}
            </View>
          ) : focusRoles.length === 0 ? (
            <View style={styles.emptyBox} testID="org-matrix-focus-empty">
              <Text style={[styles.summary, { color: colors.textMuted }]}>{t('agentOrg.noAgents')}</Text>
            </View>
          ) : (
            <View style={styles.roleSections}>
              {focusRoles.map(role => {
                const cell = active.cells[role.key];
                return (
                  <View
                    key={role.key}
                    testID={`org-matrix-focus-role-${role.key}`}
                    style={[styles.roleSection, { backgroundColor: surfaceBg, borderColor: colors.border }]}
                  >
                    <View style={styles.roleSectionHead}>
                      <View style={[styles.roleDot, { backgroundColor: active.hue }]} />
                      <Text style={[styles.roleSectionTitle, { color: colors.text }]}>
                        {t(role.labelKey as any)}
                      </Text>
                      <Text style={[styles.roleSectionMeta, { color: colors.textMuted }]}>
                        {cell.online > 0
                          ? `${cell.total} · ${t('agentOrg.matrix.cellOnline', { online: cell.online })}`
                          : String(cell.total)}
                      </Text>
                    </View>
                    <View style={styles.agentGrid}>
                      {cell.agents.map(item => renderAgentCard(item, active))}
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </ScrollView>
      )}

      {/* 按需任务详情轻抽屉（点泡泡/交付物才触发单条 fetchTaskDetail） */}
      {detailTarget ? (
        <View
          testID="org-matrix-detail-drawer"
          style={[styles.detailDrawer, { backgroundColor: colors.card, borderColor: colors.border }]}
        >
          <View style={[styles.detailHead, { borderBottomColor: colors.border }]}>
            <View style={styles.detailTitleWrap}>
              <Text style={[styles.detailTitle, { color: colors.text }]} numberOfLines={1}>
                {`${detailTarget.fromName} → ${detailTarget.toName}`}
              </Text>
              <Text style={[styles.detailSub, { color: colors.textMuted }]} numberOfLines={1}>
                {`${t('agentOrg.matrix.detailTitle')} · ${detailTarget.status}`}
              </Text>
            </View>
            <Pressable
              testID="org-matrix-detail-close"
              accessibilityRole="button"
              accessibilityLabel={t('agentOrg.close')}
              hitSlop={8}
              onPress={() => setDetailTarget(null)}
              style={({ pressed }) => [styles.detailCloseBtn, pressed && { opacity: 0.7 }]}
            >
              <Ionicons name="close" size={16} color={colors.textMuted} />
            </Pressable>
          </View>
          <ScrollView style={styles.detailBody} contentContainerStyle={styles.detailBodyContent}>
            {detailState.loading ? (
              <Text style={[styles.detailMetaText, { color: colors.textMuted }]}>
                {t('agentOrg.matrix.detailLoading')}
              </Text>
            ) : detailState.failed ? (
              <Text style={[styles.detailMetaText, { color: colors.textMuted }]}>
                {t('agentOrg.matrix.detailFailed')}
              </Text>
            ) : null}
            <View style={styles.detailBlock}>
              <Text style={[styles.detailBlockLabel, { color: colors.textMuted }]}>
                {t('agentOrg.matrix.detailMessage')}
              </Text>
              <Text style={[styles.detailText, { color: colors.text }]} selectable>
                {detailMessage}
              </Text>
            </View>
            <View style={styles.detailBlock}>
              <Text style={[styles.detailBlockLabel, { color: colors.textMuted }]}>
                {t('agentOrg.matrix.detailReply')}
              </Text>
              <Text style={[styles.detailText, { color: detailReply ? colors.text : colors.textMuted }]} selectable>
                {detailReply || t('agentOrg.matrix.detailNoReply')}
              </Text>
            </View>
            {detailAttachments.length > 0 ? (
              <View style={styles.detailBlock}>
                <Text style={[styles.detailBlockLabel, { color: colors.textMuted }]}>
                  {t('agentOrg.matrix.detailAttachments')}
                </Text>
                <View style={styles.attachmentList}>
                  {detailAttachments.map(att => (
                    <View key={att.name} style={[styles.attachmentChip, { backgroundColor: colors.subtleFill, borderColor: colors.border }]}>
                      <Ionicons name="attach-outline" size={13} color={colors.textSecondary} />
                      <Text style={[styles.detailMetaText, { color: colors.text }]} numberOfLines={1}>
                        {att.name}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>
            ) : null}
          </ScrollView>
          <View style={[styles.detailFooter, { borderTopColor: colors.border }]}>
            {p.onOpenChat ? (
              <Pressable
                testID="org-matrix-detail-open-chat"
                accessibilityRole="button"
                onPress={() => {
                  const target = detailTarget.toName;
                  setDetailTarget(null);
                  p.onOpenChat?.(target);
                }}
                style={({ pressed }) => [
                  styles.detailActionPrimary,
                  { backgroundColor: colors.accent },
                  pressed && { opacity: 0.78 },
                ]}
              >
                <Text style={[styles.detailActionPrimaryText, { color: colors.onAccent }]}>
                  {t('agentOrg.matrix.detailOpenChat')}
                </Text>
              </Pressable>
            ) : null}
            {p.onOpenAgent ? (
              <Pressable
                testID="org-matrix-detail-open-node"
                accessibilityRole="button"
                onPress={() => {
                  const target = detailTarget.toName;
                  setDetailTarget(null);
                  p.onOpenAgent?.(target);
                }}
                style={({ pressed }) => [
                  styles.detailActionSecondary,
                  { backgroundColor: colors.subtleFill, borderColor: colors.border },
                  pressed && { opacity: 0.78 },
                ]}
              >
                <Text style={[styles.detailActionSecondaryText, { color: colors.text }]}>
                  {t('agentOrg.matrix.detailOpenNode')}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  root: { flex: 1, minHeight: 0, paddingHorizontal: spacing.lg, paddingTop: spacing.md, gap: spacing.sm, position: 'relative' },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, flexWrap: 'wrap' },
  titleBlock: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.md, flexWrap: 'wrap', flex: 1, minWidth: 0 },
  title: { fontSize: 20, fontWeight: weight.strong },
  summary: { fontSize: typeScale.small, fontVariant: ['tabular-nums'] },
  topActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexShrink: 0 },
  motionBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 9, paddingVertical: 5, borderRadius: radius.control, borderWidth: StyleSheet.hairlineWidth },
  motionBtnText: { fontSize: typeScale.small, fontWeight: weight.strong },
  toggleSlot: { flexShrink: 0 },
  filterScroll: { flexGrow: 0 },
  filterRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingVertical: 2 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth },
  pillDot: { width: 7, height: 7, borderRadius: radius.pill },
  pillText: { fontSize: typeScale.small, fontWeight: weight.strong, fontVariant: ['tabular-nums'] },
  flowStrip: { borderRadius: radius.surface, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: spacing.xs },
  flowSection: { gap: 6 },
  flowSectionHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  flowLabel: { fontSize: 11, fontWeight: weight.strong },
  bubbleRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  bubbleCard: { maxWidth: 268, minWidth: 168, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 9, paddingVertical: 6, gap: 3 },
  bubbleHead: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  bubblePeer: { fontSize: 11.5, fontWeight: weight.strong, flexShrink: 1 },
  countBadge: { paddingHorizontal: 5, paddingVertical: 1, borderRadius: radius.pill, marginLeft: 'auto' },
  countBadgeText: { fontSize: 10.5, fontWeight: weight.strong, fontVariant: ['tabular-nums'] },
  bubblePreview: { fontSize: 11.5, lineHeight: 15 },
  deliverableRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  deliverablePill: { maxWidth: 280, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 9, paddingVertical: 4, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth },
  deliverableIconTrack: { width: 16, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  deliverableLabel: { fontSize: 11.5, fontWeight: weight.strong, flexShrink: 1 },
  deliverableRoute: { fontSize: 10.5, flexShrink: 1 },
  emptyBox: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  bodyScroll: { flex: 1, minHeight: 0 },
  bodyContent: { paddingBottom: spacing.xl },
  table: { gap: 6 },
  tableRow: { flexDirection: 'row', alignItems: 'stretch', gap: 8 },
  headerRow: { paddingBottom: 6, borderBottomWidth: StyleSheet.hairlineWidth, marginBottom: 2 },
  dataRow: { paddingVertical: 3 },
  subDataRow: { paddingVertical: 2 },
  lineColHeader: { width: 176, justifyContent: 'center', paddingHorizontal: 8 },
  roleColHeader: { width: 112, paddingHorizontal: 8, gap: 1 },
  colHeaderLabel: { fontSize: typeScale.small, fontWeight: weight.strong },
  colHeaderMeta: { fontSize: 11, fontVariant: ['tabular-nums'] },
  lineCell: { width: 176, flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 7, paddingHorizontal: 8, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
  lineCellChild: { paddingLeft: 18 },
  toggleBtn: { width: 20, height: 24, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  subConnector: { width: 2, height: 18, borderRadius: radius.pill, flexShrink: 0 },
  lineOpenBtn: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 },
  lineAccent: { width: 3, alignSelf: 'stretch', borderRadius: radius.pill },
  lineMeta: { flex: 1, minWidth: 0, gap: 2 },
  lineName: { fontSize: typeScale.small, fontWeight: weight.strong },
  lineNameChild: { fontSize: 12, fontWeight: weight.regular },
  lineCount: { fontSize: 11, fontVariant: ['tabular-nums'] },
  cell: { width: 112, minHeight: 54, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 9, paddingVertical: 7, justifyContent: 'space-between', gap: 6 },
  cellEmpty: { alignItems: 'center', justifyContent: 'center', opacity: 0.45 },
  cellDash: { fontSize: 14 },
  cellTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 },
  cellCount: { fontSize: 15, fontWeight: weight.strong, fontVariant: ['tabular-nums'] },
  liveTag: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  dot: { width: 6, height: 6, borderRadius: radius.pill },
  liveText: { fontSize: 11, fontWeight: weight.strong, fontVariant: ['tabular-nums'] },
  avatarStack: { flexDirection: 'row', alignItems: 'center' },
  avatarWrap: { borderRadius: radius.pill, borderWidth: 1.5, overflow: 'hidden' },
  moreText: { fontSize: 10.5, marginLeft: 4, fontVariant: ['tabular-nums'] },
  focusContent: { gap: spacing.md, paddingBottom: spacing.xl },
  focusHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  breadcrumbs: { flexDirection: 'row', alignItems: 'center', gap: 4, flexWrap: 'wrap' },
  crumbItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  crumbSep: { fontSize: typeScale.small },
  crumbBtn: { paddingHorizontal: 4, paddingVertical: 2 },
  crumbLink: { fontSize: typeScale.small, fontWeight: weight.strong },
  crumbCurrent: { fontSize: typeScale.small, fontWeight: weight.strong, paddingHorizontal: 2 },
  backBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill },
  backBtnText: { fontSize: typeScale.small, fontWeight: weight.strong },
  openListBtn: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 6, paddingVertical: 4 },
  roleSections: { gap: spacing.md },
  roleSection: { borderRadius: radius.surface, borderWidth: StyleSheet.hairlineWidth, padding: spacing.md, gap: spacing.sm },
  roleSectionHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  roleDot: { width: 7, height: 7, borderRadius: radius.pill },
  roleSectionTitle: { fontSize: typeScale.body, fontWeight: weight.strong },
  roleSectionMeta: { fontSize: typeScale.small, fontVariant: ['tabular-nums'], marginLeft: 'auto' },
  agentGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  agentCard: { width: 220, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, paddingVertical: 8, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
  agentAvatarBox: { position: 'relative', flexShrink: 0 },
  agentStatusDot: { position: 'absolute', right: -1, bottom: -1, width: 8, height: 8, borderRadius: radius.pill, borderWidth: 1.5 },
  agentInfo: { flex: 1, minWidth: 0, gap: 1 },
  agentName: { fontSize: typeScale.small, fontWeight: weight.strong },
  agentSub: { fontSize: 11 },
  chatIconBtn: { padding: 4, flexShrink: 0 },
  detailDrawer: { position: 'absolute', right: spacing.lg, bottom: spacing.lg, width: 360, maxWidth: '92%', maxHeight: '70%', borderRadius: radius.surface, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', zIndex: 20 },
  detailHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, gap: spacing.sm },
  detailTitleWrap: { flex: 1, minWidth: 0, gap: 2 },
  detailTitle: { fontSize: typeScale.body, fontWeight: weight.strong },
  detailSub: { fontSize: 11 },
  detailCloseBtn: { padding: 4 },
  detailBody: { maxHeight: 280 },
  detailBodyContent: { padding: spacing.md, gap: spacing.sm },
  detailBlock: { gap: 4 },
  detailBlockLabel: { fontSize: 11, fontWeight: weight.strong },
  detailText: { fontSize: typeScale.small, lineHeight: 18 },
  detailMetaText: { fontSize: 11.5 },
  attachmentList: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  attachmentChip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth },
  detailFooter: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  detailActionPrimary: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.control },
  detailActionPrimaryText: { fontSize: typeScale.small, fontWeight: weight.strong },
  detailActionSecondary: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.control, borderWidth: StyleSheet.hairlineWidth },
  detailActionSecondaryText: { fontSize: typeScale.small, fontWeight: weight.strong },
});
let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
