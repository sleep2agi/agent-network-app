// 数字员工「飞书风格个人名片」组件（#6140）。
//
// 结构：白底清爽卡片 · 桌面居中浮层 / 手机底部面板（同一个 Modal，按宽度切换布局）。
// 默认折叠：OKR、岗位职责（使命/做什么/不做什么/契约/红线）、绩效详情。
// 绩效折叠态只露「等级 · 总分」徽章；点击徽章行才展开四维得分条 / 一次通过率 / 独立抽检 / 周五复盘摘要。
// 一期范围：**不含「运行底座」行**（admin：「运行底座可以先不用」）。
//
// 数据来自 profile-card-model.ts 的 ProfileCardView；降级（老 Hub / 404 / 无受管块）时同样能渲染基础名片。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors, onThemeChange, radius, spacing } from './theme';
import { elevated } from './elevation';
import { useModalSafePadding } from './safe-area-runtime';
import { hasDuties, hasPerformanceDetails, type ProfileCardView, type ProfileSupervisor } from './profile-card-model';
import { t } from './i18n';
import './i18n-profile-card';

export type ProfileCardActions = {
  onClose: () => void;
  /** 点上级蓝链：打开上级名片（由调用方维护栈）。 */
  onOpenSupervisor?: (sup: ProfileSupervisor) => void;
  /** 底部「发消息」。 */
  onMessage?: (alias: string) => void;
  /** 「查看原始 AGENTS.md」。 */
  onOpenRules?: (alias: string) => void;
  /** 工号复制后的反馈（可选；默认用内置提示）。 */
  onCopied?: (what: 'employeeId') => void;
};

const STATUS_DOT: Record<string, string> = {
  online: '#22c55e',
  idle: '#94a3b8',
  busy: '#f59e0b',
  offline: '#cbd5e1',
};

function Dot({ status }: { status?: string }) {
  const color = STATUS_DOT[(status ?? '').toLowerCase()] ?? STATUS_DOT.offline;
  return <View style={[styles.dot, { backgroundColor: color }]} />;
}

function Row({ icon, children }: { icon: keyof typeof Ionicons.glyphMap; children: React.ReactNode }) {
  return (
    <View style={styles.row}>
      <Ionicons name={icon} size={14} color={colors.textMuted} />
      <View style={styles.rowBody}>{children}</View>
    </View>
  );
}

function Collapsible({ title, right, expanded, onToggle, children }: {
  title: string;
  right?: React.ReactNode;
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.section}>
      <Pressable onPress={onToggle} style={styles.sectionHead} accessibilityRole="button">
        <Ionicons name={expanded ? 'chevron-down' : 'chevron-forward'} size={14} color={colors.textMuted} />
        <Text style={styles.sectionTitle}>{title}</Text>
        <View style={{ flex: 1 }} />
        {right}
      </Pressable>
      {expanded ? <View style={styles.sectionBody}>{children}</View> : null}
    </View>
  );
}

export function ProfileCard({
  view,
  actions,
  compact,
  showMessage = true,
}: {
  view: ProfileCardView;
  actions: ProfileCardActions;
  compact: boolean;
  /** 浮层宿主会把「发消息」放在 ScrollView 之外（弹窗规则：按钮行在正文之后、之外），此时传 false。 */
  showMessage?: boolean;
}) {
  const [openDuties, setOpenDuties] = useState(false);
  const [openOkrs, setOpenOkrs] = useState(false);
  const [openPerf, setOpenPerf] = useState(false);
  const [copied, setCopied] = useState(false);
  const pad = useModalSafePadding('overlay');

  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(id);
  }, [copied]);

  const copyEmpId = useCallback(async () => {
    if (!view.employeeId) return;
    try {
      await Clipboard.setStringAsync(view.employeeId);
      setCopied(true);
      actions.onCopied?.('employeeId');
    } catch {
      /* 复制失败不打断名片 */
    }
  }, [actions, view.employeeId]);

  const dutyRows = useMemo(() => {
    const rows: { label: string; value: string }[] = [];
    if (view.mission) rows.push({ label: t('profileCard.mission'), value: view.mission });
    if (view.dos.length) rows.push({ label: t('profileCard.dos'), value: view.dos.join('；') });
    if (view.donts.length) rows.push({ label: t('profileCard.donts'), value: view.donts.join('；') });
    if (view.contract) rows.push({ label: t('profileCard.contract'), value: view.contract });
    if (view.redline) rows.push({ label: t('profileCard.redline'), value: view.redline });
    return rows;
  }, [view.contract, view.donts, view.dos, view.mission, view.redline]);

  const perf = view.performance;
  const perfHasDetails = hasPerformanceDetails(view);
  const perfBadge = perf?.badge;

  return (
    <View style={[styles.card, compact ? styles.cardCompact : styles.cardWide]}>
      {/* 头部：头像 + 在线态 + 标准岗位名 + 编制/职级 */}
      <View style={styles.header}>
        <View style={styles.avatarWrap}>
          {view.avatarUrl ? (
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            <View style={styles.avatar}><Text style={styles.avatarFallback}>{(view.alias || '?').slice(0, 1)}</Text></View>
          ) : (
            <View style={styles.avatar}><Text style={styles.avatarFallback}>{(view.alias || '?').slice(0, 1)}</Text></View>
          )}
          <View style={styles.dotAnchor}><Dot status={view.status} /></View>
        </View>
        <View style={styles.headerBody}>
          <Text style={styles.name} numberOfLines={1}>{view.standardName || view.alias}</Text>
          <Text style={styles.sub} numberOfLines={1}>
            {[view.categoryLabel || view.category, view.gradeLine].filter(Boolean).join(' · ') || view.alias}
          </Text>
        </View>
        <Pressable onPress={actions.onClose} style={styles.close} accessibilityRole="button" accessibilityLabel={t('profileCard.close')}>
          <Ionicons name="close" size={16} color={colors.textMuted} />
        </Pressable>
      </View>

      {/* 部门完整路径 */}
      {view.departmentPath.length > 0 ? (
        <Row icon="business-outline">
          <Text style={styles.rowText} numberOfLines={2}>{view.departmentPath.join(' / ')}</Text>
        </Row>
      ) : null}

      {/* 工号（点击复制） */}
      {view.employeeId ? (
        <Row icon="id-card-outline">
          <Pressable onPress={copyEmpId} style={styles.copyHit} accessibilityRole="button">
            <Text style={styles.rowText}>{view.employeeId}</Text>
            <Ionicons name={copied ? 'checkmark' : 'copy-outline'} size={13} color={copied ? '#22c55e' : colors.textMuted} />
            <Text style={styles.hint}>{copied ? t('profileCard.copied') : t('profileCard.copy')}</Text>
          </Pressable>
        </Row>
      ) : null}

      {/* 编制职级 / ME 绑定资产号（一期不含运行底座） */}
      {view.assetId ? (
        <Row icon="cube-outline">
          <Text style={styles.rowText}>{t('profileCard.asset')} {view.assetId}</Text>
        </Row>
      ) : null}

      {/* 直属上级（蓝链跳转） + 人类主管 */}
      {view.supervisor || view.humanSponsor ? (
        <Row icon="git-branch-outline">
          <View style={styles.inline}>
            {view.supervisor ? (
              view.supervisor.clickable && actions.onOpenSupervisor ? (
                <Pressable onPress={() => actions.onOpenSupervisor?.(view.supervisor!)}>
                  <Text style={styles.link}>{view.supervisor.label}</Text>
                </Pressable>
              ) : (
                <Text style={styles.rowText}>{view.supervisor.label}</Text>
              )
            ) : null}
            {view.humanSponsor ? (
              <Text style={styles.rowText}>
                {view.supervisor ? ' · ' : ''}{t('profileCard.humanSponsor')} {view.humanSponsor}
              </Text>
            ) : null}
          </View>
        </Row>
      ) : null}

      {/* 绩效（默认只露徽章） */}
      {perf ? (
        <Collapsible
          title={t('profileCard.performance')}
          expanded={openPerf && perfHasDetails}
          onToggle={() => perfHasDetails && setOpenPerf((v) => !v)}
          right={<View style={styles.badge}><Text style={styles.badgeText}>{perfBadge}</Text></View>}
        >
          {perf.period ? <Text style={styles.detailLine}>{perf.period}</Text> : null}
          {perf.dimensions.map((d) => (
            <View key={d.name} style={styles.dimRow}>
              <Text style={styles.dimName} numberOfLines={1}>{d.name}</Text>
              <View style={styles.dimBarBg}>
                <View style={[styles.dimBar, { width: `${Math.max(0, Math.min(100, Number(d.score) || 0))}%` }]} />
              </View>
              <Text style={styles.dimScore}>{typeof d.score === 'number' ? d.score : '—'}</Text>
            </View>
          ))}
          {perf.fpy !== null ? (
            <Text style={styles.detailLine}>{t('profileCard.fpy')} {Math.round(perf.fpy * 100)}%</Text>
          ) : null}
          {perf.auditSummary ? <Text style={styles.detailLine}>{t('profileCard.audit')} {perf.auditSummary}</Text> : null}
          {perf.weeklyReviewPatch ? (
            <Text style={styles.detailLine}>{t('profileCard.weekly')} {perf.weeklyReviewPatch}</Text>
          ) : null}
        </Collapsible>
      ) : null}

      {/* 岗位职责（默认折叠） */}
      {hasDuties(view) ? (
        <Collapsible title={t('profileCard.duties')} expanded={openDuties} onToggle={() => setOpenDuties((v) => !v)}>
          {dutyRows.map((r) => (
            <View key={r.label} style={styles.dutyRow}>
              <Text style={styles.dutyLabel}>{r.label}</Text>
              <Text style={styles.dutyValue}>{r.value}</Text>
            </View>
          ))}
        </Collapsible>
      ) : null}

      {/* OKR（默认折叠） */}
      {view.okrs.length ? (
        <Collapsible title={t('profileCard.okrs')} expanded={openOkrs} onToggle={() => setOpenOkrs((v) => !v)}>
          {view.okrs.map((o, i) => (
            <Text key={o.id || String(i)} style={styles.okr}>
              {i + 1}. {o.text}
            </Text>
          ))}
        </Collapsible>
      ) : null}

      {/* 链接：查看原始 AGENTS.md */}
      {view.rawRulesAvailable && actions.onOpenRules ? (
        <Pressable onPress={() => actions.onOpenRules?.(view.alias)} style={styles.rulesLink}>
          <Ionicons name="document-text-outline" size={14} color={colors.accent} />
          <Text style={styles.link}>{t('profileCard.viewRules')}</Text>
        </Pressable>
      ) : null}

      {/* 底部「发消息」（宿主模式下由 ProfileCardModal 放在 ScrollView 之外） */}
      {showMessage && actions.onMessage ? (
        <Pressable onPress={() => actions.onMessage?.(view.alias)} style={styles.primaryBtn} accessibilityRole="button">
          <Ionicons name="chatbubble-ellipses-outline" size={15} color="#fff" />
          <Text style={styles.primaryBtnText}>{t('profileCard.message')}</Text>
        </Pressable>
      ) : null}

      {/* 降级提示：只用一行小字，不报红 */}
      {view.degraded ? (
        <Text style={styles.degraded}>
          {view.degradedReason === 'not_found' ? t('profileCard.degradedNotFound') : t('profileCard.degradedNoProfile')}
        </Text>
      ) : null}

      <View style={{ height: compact ? pad.paddingBottom : 0 }} />
    </View>
  );
}

/** 浮层宿主：桌面居中对话框 / 手机底部面板（与「切换账号」同一套布局判断）。 */
export function ProfileCardModal({
  view,
  actions,
  visible,
}: {
  view: ProfileCardView | null;
  actions: ProfileCardActions;
  visible: boolean;
}) {
  const { width } = useWindowDimensions();
  const compact = width < 700;
  const pad = useModalSafePadding('overlay');
  const onCloseRef = useRef(actions.onClose);
  onCloseRef.current = actions.onClose;
  // P2：点上级蓝链入栈后，原按钮卸载 → 焦点脱离 dialog，Esc 就关不掉了。
  // 挂 window 级 keydown，栈怎么变（push / 回退）都能随时关。
  useEffect(() => {
    if (!visible) return;
    const doc = (globalThis as any).document;
    if (!doc?.addEventListener) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onCloseRef.current(); }
    };
    doc.addEventListener('keydown', onKey);
    return () => doc.removeEventListener('keydown', onKey);
  }, [visible]);
  if (!view) return null;
  return (
    <Modal visible={visible} transparent animationType={compact ? 'slide' : 'fade'} onRequestClose={actions.onClose}>
      <Pressable style={styles.backdrop} onPress={actions.onClose}>
        <Pressable
          style={[styles.sheet, compact ? styles.sheetBottom : styles.sheetCenter, compact ? { paddingBottom: pad.paddingBottom } : null]}
          onPress={(e) => e.stopPropagation()}
        >
          <ScrollView style={styles.scroll} contentContainerStyle={{ paddingBottom: spacing.sm }} showsVerticalScrollIndicator={false}>
            <ProfileCard view={view} actions={actions} compact={compact} showMessage={false} />
          </ScrollView>
          {actions.onMessage ? (
            <View style={styles.footer}>
              <Pressable onPress={() => actions.onMessage?.(view.alias)} style={styles.primaryBtn} accessibilityRole="button">
                <Ionicons name="chatbubble-ellipses-outline" size={15} color="#fff" />
                <Text style={styles.primaryBtnText}>{t('profileCard.message')}</Text>
              </Pressable>
            </View>
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const makeStyles = () => StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(16,24,40,0.28)', justifyContent: 'center', alignItems: 'center' },
  sheet: { ...elevated('raised'), backgroundColor: colors.card, borderRadius: radius.surface, overflow: 'hidden' },
  sheetBottom: { position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '82%', borderBottomLeftRadius: radius.inline, borderBottomRightRadius: radius.inline },
  sheetCenter: { width: 380, maxHeight: '76%' },
  scroll: { paddingHorizontal: spacing.md },
  card: { paddingTop: spacing.md },
  cardCompact: {},
  cardWide: { paddingHorizontal: spacing.xs },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  avatarWrap: { width: 44, height: 44 },
  avatar: { width: 44, height: 44, borderRadius: radius.pill, backgroundColor: colors.rowHover, alignItems: 'center', justifyContent: 'center' },
  avatarFallback: { fontSize: 18, fontWeight: '600', color: colors.text },
  dotAnchor: { position: 'absolute', right: -2, bottom: -2 },
  dot: { width: 10, height: 10, borderRadius: radius.pill, borderWidth: 2, borderColor: colors.card },
  headerBody: { flex: 1, minWidth: 0 },
  name: { fontSize: 16, fontWeight: '600', color: colors.text },
  sub: { fontSize: 12, color: colors.textMuted, marginTop: 2 },
  close: { padding: 4 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs, marginTop: spacing.sm },
  rowBody: { flex: 1, minWidth: 0 },
  rowText: { fontSize: 13, color: colors.text },
  inline: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  link: { fontSize: 13, color: colors.accent },
  copyHit: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  hint: { fontSize: 11, color: colors.textMuted, marginLeft: 2 },
  section: { marginTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: spacing.xs },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6 },
  sectionTitle: { fontSize: 12, fontWeight: '600', color: colors.textMuted },
  sectionBody: { paddingBottom: 4 },
  badge: { backgroundColor: colors.rowActive, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 2 },
  badgeText: { fontSize: 12, fontWeight: '600', color: colors.accent },
  detailLine: { fontSize: 12, color: colors.text, marginTop: 4 },
  dimRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginTop: 4 },
  dimName: { fontSize: 11, color: colors.textMuted, width: 64 },
  dimBarBg: { flex: 1, height: 6, borderRadius: radius.pill, backgroundColor: colors.rowHover, overflow: 'hidden' },
  dimBar: { height: 6, borderRadius: radius.pill, backgroundColor: colors.accent },
  dimScore: { fontSize: 11, color: colors.text, width: 28, textAlign: 'right' },
  dutyRow: { marginTop: 6 },
  dutyLabel: { fontSize: 11, color: colors.textMuted },
  dutyValue: { fontSize: 12, color: colors.text, marginTop: 1 },
  okr: { fontSize: 12, color: colors.text, marginTop: 4 },
  rulesLink: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: spacing.sm },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  primaryBtn: {
    marginTop: spacing.md, backgroundColor: colors.accent, borderRadius: radius.control,
    paddingVertical: 10, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6,
  },
  primaryBtnText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  degraded: { fontSize: 11, color: colors.textMuted, marginTop: spacing.sm, textAlign: 'center' },
});

// 主题切换后重建：模块级 StyleSheet 只求值一次，不重建会把切换前的颜色冻住（theme-frozen-styles 门禁）。
let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
