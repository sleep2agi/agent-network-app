/**
 * #6120 — 桌面端「组织 → 架构图」产品线 × 岗位职能矩阵视图（全局大图 + 分产品线聚焦）。
 *
 * 硬约束：
 * - 零额外网络请求：100% 消费父页已加载的 `data` / `placed` / `statusByAlias`，首帧秒开；
 * - 纯 React Native + CSS 渲染（零 WebGL/Three.js），延续苹果极简与低饱和大地色系（DEPT_HUES），
 *   自动适配浅色 / 深色 / 毛玻璃主题；
 * - 不含 `/api/org/live-flow` 轮询或飘动动效（留给后续 PR 3 `#6121`）。
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import AliasAvatar from './AliasAvatar';
import { colors, onThemeChange, radius, spacing, themeMode, type as typeScale, weight } from './theme';
import { mobileGlowActive } from './glow-mode';
import { useTranslation } from './i18n-react';
import './i18n-agent-org';
import type { AgentOrgData, PlacedAgent } from './agent-org-model';
import {
  buildOrgMatrix,
  UNASSIGNED_LINE_ID,
  type OrgMatrixAgent,
  type OrgMatrixCell,
  type OrgProductLine,
  type OrgRoleKey,
} from './org-matrix-model';

const alpha = (hex: string, a: number) => `${hex}${Math.round(a * 255).toString(16).padStart(2, '0')}`;

export default function OrgMatrixView(p: {
  data: AgentOrgData;
  placed: PlacedAgent[];
  statusByAlias?: ReadonlyMap<string, string> | null;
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

  const matrix = useMemo(
    () => buildOrgMatrix({
      data: p.data,
      placed: p.placed,
      statusByAlias: p.statusByAlias,
      selectedProductLineId: selectedLineId,
      unassignedLabel: t('agentOrg.unowned'),
    }),
    [p.data, p.placed, p.statusByAlias, selectedLineId, t],
  );

  // 若选中的产品线被删除或切换网络不存在，自动复位回全局大图。
  useEffect(() => {
    if (selectedLineId && !matrix.activeProductLine) {
      setSelectedLineId(null);
      setSelectedRole(null);
    }
  }, [selectedLineId, matrix.activeProductLine]);

  const dark = themeMode() === 'dark';
  const glass = mobileGlowActive();
  const surfaceBg = glass ? colors.card + (dark ? 'cc' : 'dd') : colors.card;
  const totalAll = matrix.allRows.reduce((s, r) => s + r.total, 0);

  const focusLine = (lineId: string | null, role: OrgRoleKey | null = null) => {
    setSelectedLineId(lineId);
    setSelectedRole(lineId ? role : null);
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
          <AliasAvatar alias={item.agent.alias} size={28} />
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
  const focusRoles = active
    ? (selectedRole
      ? matrix.visibleRoles.filter(r => r.key === selectedRole)
      : matrix.visibleRoles)
    : [];

  return (
    <View style={styles.root} testID="org-matrix-view">
      {/* 顶栏：简洁标题 + 实时计数 + 矩阵/星图切换 */}
      <View style={styles.topBar}>
        <View style={styles.titleBlock}>
          <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
            {active ? active.name : t('agentOrg.matrix.title')}
          </Text>
          <Text style={[styles.summary, { color: colors.textSecondary }]} testID="org-matrix-summary" numberOfLines={1}>
            {t('agentOrg.matrix.summary', {
              online: matrix.onlineAgents,
              agents: matrix.totalAgents,
              lines: matrix.allRows.length,
            })}
          </Text>
        </View>
        {p.modeToggle ? <View style={styles.toggleSlot}>{p.modeToggle}</View> : null}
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
          const isSelected = active?.id === line.id;
          return (
            <Pressable
              key={line.id}
              testID={`org-matrix-filter-${line.id}`}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              onPress={() => focusLine(isSelected ? null : line.id)}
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

      {/* 主体：全部大图（紧凑矩阵表）或 单产品线聚焦（按岗位职能分栏展开真实 Agent 卡） */}
      {totalAll === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={[styles.summary, { color: colors.textMuted }]}>{t('agentOrg.matrix.empty')}</Text>
        </View>
      ) : !active ? (
        <ScrollView style={styles.bodyScroll} contentContainerStyle={styles.bodyContent} testID="org-matrix-grid">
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

              {matrix.allRows.map(line => (
                <View
                  key={line.id}
                  testID={`org-matrix-row-${line.id}`}
                  style={[styles.tableRow, styles.dataRow, { borderBottomColor: colors.border }]}
                >
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => focusLine(line.id)}
                    style={({ pressed, hovered }: any) => [
                      styles.lineCell,
                      { backgroundColor: hovered ? colors.subtleFill : surfaceBg, borderColor: colors.border },
                      pressed && { opacity: 0.78 },
                    ]}
                  >
                    <View style={[styles.lineAccent, { backgroundColor: line.hue }]} />
                    <View style={styles.lineMeta}>
                      <Text style={[styles.lineName, { color: colors.text }]} numberOfLines={1}>
                        {line.name}
                      </Text>
                      <Text style={[styles.lineCount, { color: colors.textMuted }]} numberOfLines={1}>
                        {line.online > 0 ? `${line.online}/${line.total}` : String(line.total)}
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={13} color={colors.textMuted} />
                  </Pressable>
                  {matrix.visibleRoles.map(role => renderCell(line, line.cells[role.key]))}
                </View>
              ))}
            </View>
          </ScrollView>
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
            {selectedRole ? (
              <Pressable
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
                onPress={() => p.onOpenDept?.(active.id === UNASSIGNED_LINE_ID ? null : active.id)}
                style={({ pressed }) => [styles.openListBtn, pressed && { opacity: 0.7 }]}
              >
                <Text style={[styles.backBtnText, { color: colors.textSecondary }]}>{t('agentOrg.matrix.openList')}</Text>
                <Ionicons name="open-outline" size={13} color={colors.textMuted} />
              </Pressable>
            ) : null}
          </View>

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
        </ScrollView>
      )}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  root: { flex: 1, minHeight: 0, paddingHorizontal: spacing.lg, paddingTop: spacing.md, gap: spacing.sm },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, flexWrap: 'wrap' },
  titleBlock: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.md, flexWrap: 'wrap', flex: 1, minWidth: 0 },
  title: { fontSize: 20, fontWeight: weight.strong },
  summary: { fontSize: typeScale.small, fontVariant: ['tabular-nums'] },
  toggleSlot: { flexShrink: 0 },
  filterScroll: { flexGrow: 0 },
  filterRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingVertical: 2 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth },
  pillDot: { width: 7, height: 7, borderRadius: radius.pill },
  pillText: { fontSize: typeScale.small, fontWeight: weight.strong, fontVariant: ['tabular-nums'] },
  emptyBox: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  bodyScroll: { flex: 1, minHeight: 0 },
  bodyContent: { paddingBottom: spacing.xl },
  table: { gap: 6 },
  tableRow: { flexDirection: 'row', alignItems: 'stretch', gap: 8 },
  headerRow: { paddingBottom: 6, borderBottomWidth: StyleSheet.hairlineWidth, marginBottom: 2 },
  dataRow: { paddingVertical: 3 },
  lineColHeader: { width: 156, justifyContent: 'center', paddingHorizontal: 8 },
  roleColHeader: { width: 112, paddingHorizontal: 8, gap: 1 },
  colHeaderLabel: { fontSize: typeScale.small, fontWeight: weight.strong },
  colHeaderMeta: { fontSize: 11, fontVariant: ['tabular-nums'] },
  lineCell: { width: 156, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 10, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
  lineAccent: { width: 3, alignSelf: 'stretch', borderRadius: radius.pill },
  lineMeta: { flex: 1, minWidth: 0, gap: 2 },
  lineName: { fontSize: typeScale.small, fontWeight: weight.strong },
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
});
let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
