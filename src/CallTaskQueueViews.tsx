// #6647 (parent #6644) — Call task queue 5-element visualization views:
//   1) CallSpotlightCard: fullscreen center spotlight (auto-hides at 0 tasks; shrinks to pill during manual confirm)
//   2) CallQueuePanel: grouped 5-element list (phone drawer & desktop/landscape right board) with tiered row actions
//   3) CallQueueBarCapsule: 1-line 5-element summary capsule in chat top bar mode
// Zero console.*, zero fontWeight > '600', zero raw Modal overlay.
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import {
  formatQueueDuration,
  formatQueueActivity,
  formatQueueTiming,
  groupCallQueueItems,
  isInboundStoppable,
  type CallQueueItem,
  type CallTaskQueueSnapshot,
} from './call-task-queue';
import { fullTextTitleRef } from './full-text-title';
import { registerTranslations } from './i18n';
import { useTranslation } from './i18n-react';
import { Ionicons } from './icons';
import { colors, onThemeChange, radius } from './theme';
import { Text } from './ui-text';

registerTranslations({
  'call.queue.title': ['通话任务', 'Tasks'],
  'call.queue.empty': ['当前没有后台任务', 'No background tasks yet'],
  'call.queue.selfNode': ['本节点', 'This node'],
  'call.queue.groupOutbound': ['外派至其他节点', 'Dispatched to other nodes'],
  'call.queue.groupDone': ['最近结束', 'Recently finished'],
  'call.queue.legacyNotice': ['仅显示本次通话', 'This call only'],
  'call.queue.summaryPrefix': ['后台队列 {n}', 'Queue {n}'],
  'call.queue.workingCount': ['{n} 执行', '{n} running'],
  'call.queue.queuedCount': ['{n} 排队', '{n} queued'],
  'call.queue.outboundCount': ['{n} 外派', '{n} outbound'],
  'call.queue.statusWorking': ['执行中', 'Running'],
  'call.queue.statusQueued': ['排队中', 'Queued'],
  'call.queue.statusQueuedPos': ['排队中 #{pos}', 'Queued #{pos}'],
  'call.queue.statusDone': ['已完成', 'Done'],
  'call.queue.statusError': ['执行失败', 'Failed'],
  'call.queue.statusCancelled': ['已取消', 'Cancelled'],
  'call.queue.stopOne': ['停止', 'Stop'],
  'call.queue.stopConfirmTitle': ['确认停止该任务？', 'Stop this task?'],
  'call.queue.stopConfirm': ['确认停止', 'Confirm stop'],
  'call.queue.stopCancel': ['取消', 'Cancel'],
  'call.queue.stopping': ['正在停止…', 'Stopping…'],
  'call.queue.originMsg': ['原消息', 'Source'],
  'call.queue.openChat': ['查看会话', 'Open chat'],
  'call.queue.prev': ['上一个任务', 'Previous task'],
  'call.queue.next': ['下一个任务', 'Next task'],
  'call.queue.tabQueue': ['任务队列', 'Tasks'],
  'call.queue.tabVision': ['画面预览', 'Vision'],
});

function useSecondTick(active: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

function statusMeta(item: CallQueueItem, t: (k: string, p?: Record<string, string | number>) => string) {
  const cancelled = item.status === 'error' && (item.rawStatus === 'cancelled' || item.rawStatus === 'canceled');
  if (item.status === 'working') return { color: colors.running, label: t('call.queue.statusWorking'), icon: 'ellipse' as const };
  if (item.status === 'queued') {
    const label = item.queuePosition ? t('call.queue.statusQueuedPos', { pos: item.queuePosition }) : t('call.queue.statusQueued');
    return { color: colors.blocked, label, icon: 'time-outline' as const };
  }
  if (item.status === 'done') return { color: colors.running, label: t('call.queue.statusDone'), icon: 'checkmark-circle' as const };
  if (cancelled) return { color: colors.textMuted, label: t('call.queue.statusCancelled'), icon: 'ban-outline' as const };
  return { color: colors.failed, label: t('call.queue.statusError'), icon: 'alert-circle-outline' as const };
}

function ProgressStrip({ item }: { item: CallQueueItem }) {
  // Unknown progress is represented by the current stage, never a full bar.
  if (item.progress != null) {
    return (
      <View testID="call-queue-progress-track" style={[st.track, { backgroundColor: colors.subtleFill }]}>
        <View testID="call-queue-progress-fill" style={[st.fill, { width: `${item.progress}%`, backgroundColor: item.status === 'error' ? colors.failed : colors.accent }]} />
      </View>
    );
  }
  return null;
}

function TargetBadge({ item, t }: { item: CallQueueItem; t: (k: string) => string }) {
  const outbound = item.direction === 'outbound';
  return (
    <View testID={outbound ? 'call-queue-target-outbound' : 'call-queue-target-self'}
      style={[st.targetPill, { backgroundColor: outbound ? colors.tonalBg : colors.subtleFill }]}>
      <Text numberOfLines={1} style={[st.targetText, { color: outbound ? colors.accent : colors.textSecondary }]}>
        {outbound ? `→ ${item.targetAlias}` : t('call.queue.selfNode')}
      </Text>
    </View>
  );
}

/** Fullscreen center Active Task Spotlight card (hidden when 0 tasks; collapses to 1-line pill during manual confirm). */
export function CallSpotlightCard({
  snapshot,
  compactPill = false,
  onOpenQueue,
  onStep,
}: {
  snapshot?: CallTaskQueueSnapshot;
  compactPill?: boolean;
  onOpenQueue(): void;
  onStep(delta: -1 | 1): void;
}) {
  const { t, language } = useTranslation();
  const items = snapshot?.items ?? [];
  const hasActive = (snapshot?.summary.activeCount ?? 0) > 0;
  const now = useSecondTick(items.length > 0 && hasActive);
  if (!snapshot || items.length === 0) return null;

  const idx = Math.max(0, items.findIndex(i => i.taskId === snapshot.spotlightTaskId));
  const item = items[idx] ?? items[0];
  const meta = statusMeta(item, t);
  const timing = formatQueueTiming(item, now, language === 'en' ? 'en' : 'zh');
  const stageLine = formatQueueActivity(item, language === 'en' ? 'en' : 'zh');

  if (compactPill) {
    return (
      <Pressable testID="call-spotlight-pill" accessibilityRole="button" onPress={onOpenQueue}
        style={({ pressed }) => [st.pillBar, { backgroundColor: colors.card, borderColor: colors.border, opacity: pressed ? 0.78 : 1 }]}>
        <View style={[st.dot, { backgroundColor: meta.color }]} />
        <Text numberOfLines={1} style={[st.pillTitle, { color: colors.text }]}>{item.title}</Text>
        <Text numberOfLines={1} style={[st.pillMeta, { color: colors.accent }]}>{meta.label}</Text>
        {items.length > 1 && <Text style={[st.pillCount, { color: colors.textSecondary }]}>{`${idx + 1}/${items.length}`}</Text>}
      </Pressable>
    );
  }

  const summaryParts = [t('call.queue.summaryPrefix', { n: items.length })];
  if (snapshot.summary.workingCount > 0) summaryParts.push(t('call.queue.workingCount', { n: snapshot.summary.workingCount }));
  if (snapshot.summary.queuedCount > 0) summaryParts.push(t('call.queue.queuedCount', { n: snapshot.summary.queuedCount }));
  if (snapshot.summary.outboundCount > 0) summaryParts.push(t('call.queue.outboundCount', { n: snapshot.summary.outboundCount }));

  return (
    <View testID="call-spotlight-card" style={[st.spotCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
      {items.length >= 2 && (
        <View testID="call-spotlight-header" style={st.spotHeader}>
          <Text numberOfLines={1} style={[st.summaryText, { color: colors.textSecondary }]}>{summaryParts.join(' · ')}</Text>
          <View style={st.stepRow}>
            <Pressable testID="call-spotlight-prev" accessibilityRole="button" accessibilityLabel={t('call.queue.prev')}
              onPress={() => onStep(-1)} style={({ pressed }) => [st.stepBtn, { backgroundColor: colors.subtleFill, opacity: pressed ? 0.7 : 1 }]}>
              <Ionicons name="chevron-back" size={14} color={colors.text} />
            </Pressable>
            <Text testID="call-spotlight-index" style={[st.indexText, { color: colors.textSecondary }]}>{`${idx + 1}/${items.length}`}</Text>
            <Pressable testID="call-spotlight-next" accessibilityRole="button" accessibilityLabel={t('call.queue.next')}
              onPress={() => onStep(1)} style={({ pressed }) => [st.stepBtn, { backgroundColor: colors.subtleFill, opacity: pressed ? 0.7 : 1 }]}>
              <Ionicons name="chevron-forward" size={14} color={colors.text} />
            </Pressable>
          </View>
        </View>
      )}

      <Pressable testID="call-spotlight-body" accessibilityRole="button" onPress={onOpenQueue}
        ref={fullTextTitleRef(item.title)} style={({ pressed }) => [st.spotBody, pressed && { opacity: 0.82 }]}>
        <View style={st.rowTop}>
          <Text testID="call-spotlight-title" numberOfLines={1} style={[st.itemTitle, { color: colors.text }]}>{item.title}</Text>
          <View testID="call-spotlight-status" style={[st.statusBadge, { backgroundColor: colors.subtleFill }]}>
            <Ionicons name={meta.icon} size={10} color={meta.color} />
            <Text numberOfLines={1} style={[st.statusText, { color: meta.color }]}>{meta.label}</Text>
          </View>
        </View>
        <View style={st.rowMid}>
          <Text testID="call-spotlight-stage" numberOfLines={1} style={[st.stageText, { color: colors.textSecondary }]}>{stageLine}</Text>
          <TargetBadge item={item} t={t} />
        </View>
        <Text testID="call-spotlight-time" numberOfLines={1} style={[st.timeText, { color: colors.textMuted }]}>{timing}</Text>
      </Pressable>
      <ProgressStrip item={item} />
    </View>
  );
}

/** Grouped 5-element queue board used in phone drawer and desktop/landscape right pane. */
export function CallQueuePanel({
  snapshot,
  onClose,
  onStopTask,
  onLocateTask,
  onOpenTargetChat,
}: {
  snapshot?: CallTaskQueueSnapshot;
  onClose(): void;
  onStopTask(item: CallQueueItem): Promise<void> | void;
  onLocateTask(taskId: string): void;
  onOpenTargetChat(targetAlias: string): void;
}) {
  const { t, language } = useTranslation();
  const [confirmStopId, setConfirmStopId] = useState<string | null>(null);
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const items = snapshot?.items ?? [];
  const hasActive = (snapshot?.summary.activeCount ?? 0) > 0;
  const now = useSecondTick(items.length > 0 && hasActive);
  const groups = groupCallQueueItems(items);
  const sections: { key: string; title: string; rows: CallQueueItem[] }[] = [
    { key: 'inbound', title: '', rows: groups.inboundActive },
    { key: 'outbound', title: t('call.queue.groupOutbound'), rows: groups.outboundActive },
    { key: 'done', title: t('call.queue.groupDone'), rows: groups.recentDone },
  ].filter(sec => sec.rows.length > 0);

  const handleConfirmStop = async (item: CallQueueItem) => {
    setStoppingId(item.taskId);
    try { await onStopTask(item); }
    finally {
      setStoppingId(cur => (cur === item.taskId ? null : cur));
      setConfirmStopId(cur => (cur === item.taskId ? null : cur));
    }
  };

  return (
    <View testID="call-queue-panel" style={[st.panel, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={[st.panelHeader, { borderBottomColor: colors.border }]}>
        <Text style={[st.panelTitle, { color: colors.text }]}>{t('call.queue.title')}</Text>
        {hasActive && (
          <View style={[st.countChip, { backgroundColor: colors.subtleFill }]}>
            <Text style={[st.countChipText, { color: colors.textSecondary }]}>{snapshot?.summary.activeCount}</Text>
          </View>
        )}
        {snapshot?.endpointUnsupported && (
          <Text testID="call-queue-legacy-notice" style={[st.scope, { color: colors.textSecondary }]}>{t('call.queue.legacyNotice')}</Text>
        )}
        <View style={{ flex: 1 }} />
        <Pressable testID="call-queue-close" accessibilityRole="button" accessibilityLabel={t('chat.call.close')}
          onPress={onClose} style={({ pressed }) => [st.closeBtn, pressed && { backgroundColor: colors.subtleFill }]}>
          <Ionicons name="close" size={20} color={colors.textSecondary} />
        </Pressable>
      </View>

      <ScrollView testID="call-queue-scroll" style={st.panelScroll} contentContainerStyle={st.panelBody}>
        {sections.length === 0 ? (
          <Text testID="call-queue-empty" style={[st.emptyText, { color: colors.textMuted }]}>{t('call.queue.empty')}</Text>
        ) : sections.map(sec => (
          <View key={sec.key} testID={`call-queue-group-${sec.key}`}>
            {sec.key !== 'inbound' && <Text style={[st.groupLabel, { color: colors.textSecondary }]}>{sec.title} · {sec.rows.length}</Text>}
            {sec.rows.map((item, index) => {
              const meta = statusMeta(item, t);
              const stoppable = isInboundStoppable(item);
              const confirming = confirmStopId === item.taskId && stoppable;
              const isStopping = stoppingId === item.taskId;
              const outbound = item.direction === 'outbound';
              const detail = formatQueueActivity(item, language === 'en' ? 'en' : 'zh');
              const timing = formatQueueTiming(item, now, language === 'en' ? 'en' : 'zh');
              return (
                <View key={item.taskId} testID={`call-queue-row-${item.taskId}`}
                  style={[st.taskRow, index > 0 && { borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
                  <View style={st.rowTop}>
                    <Text numberOfLines={2} ref={fullTextTitleRef(item.title)} style={[st.taskTitle, { color: colors.text }]}>{item.title}</Text>
                    <View style={st.state}>
                      <Ionicons name={meta.icon} size={item.status === 'working' ? 9 : 14} color={meta.color} />
                      <Text style={[st.stateText, { color: meta.color }]}>{meta.label}</Text>
                    </View>
                  </View>
                  <View style={st.detailLine}>
                    <Text testID={outbound ? 'call-queue-target-outbound' : 'call-queue-target-self'}
                      numberOfLines={1} style={[st.destination, { color: outbound ? colors.accent : colors.textSecondary }]}>
                      {outbound ? '→ ' + item.targetAlias : item.targetAlias || t('call.queue.selfNode')}
                    </Text>
                    {!!detail && (
                      <Text numberOfLines={1} style={[st.taskDetail, { color: colors.textSecondary }]}>{' · ' + detail}</Text>
                    )}
                  </View>
                  <ProgressStrip item={item} />
                  {confirming ? (
                    <View testID={`call-queue-stop-confirm-${item.taskId}`} style={st.rowFoot}>
                      <Text style={[st.confirmText, { color: colors.text }]}>{t('call.queue.stopConfirmTitle')}</Text>
                      <View style={st.rowActions}>
                        <Pressable testID={`call-queue-stop-cancel-${item.taskId}`} accessibilityRole="button" disabled={isStopping}
                          onPress={() => setConfirmStopId(null)} style={st.rowBtn}>
                          <Text style={[st.rowBtnText, { color: colors.text }]}>{t('call.queue.stopCancel')}</Text>
                        </Pressable>
                        <Pressable testID={`call-queue-stop-ok-${item.taskId}`} accessibilityRole="button" disabled={isStopping}
                          onPress={() => void handleConfirmStop(item)} style={[st.rowBtn, { backgroundColor: colors.failed }]}>
                          <Text style={[st.rowBtnText, { color: colors.onSolid }]}>{t(isStopping ? 'call.queue.stopping' : 'call.queue.stopConfirm')}</Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : (
                    <View style={st.rowFoot}>
                      <Text style={[st.taskTime, { color: colors.textMuted }]}>{timing}</Text>
                      <View style={st.rowActions}>
                        {stoppable && (
                          <Pressable testID={`call-queue-stop-${item.taskId}`} accessibilityRole="button"
                            disabled={!!stoppingId} onPress={() => setConfirmStopId(item.taskId)}
                            style={({ pressed }) => [st.rowBtn, pressed && { backgroundColor: colors.subtleFill }]}>
                            <Ionicons name="stop-circle-outline" size={15} color={colors.textSecondary} />
                            <Text style={[st.rowBtnText, { color: colors.textSecondary }]}>{t('call.queue.stopOne')}</Text>
                          </Pressable>
                        )}
                        <Pressable testID={outbound ? `call-queue-chat-${item.taskId}` : `call-queue-locate-${item.taskId}`} accessibilityRole="button"
                          onPress={() => outbound ? onOpenTargetChat(item.targetAlias) : onLocateTask(item.taskId)}
                          style={({ pressed }) => [st.rowBtn, pressed && { backgroundColor: colors.tonalBg }]}>
                          <Text style={[st.rowBtnText, { color: colors.accent }]}>{t(outbound ? 'call.queue.openChat' : 'call.queue.originMsg')}</Text>
                          <Ionicons name="arrow-forward" size={14} color={colors.accent} />
                        </Pressable>
                      </View>
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

/** 1-line compact 5-element summary capsule inside the chat top bar (#6636 bar mode). */
export function CallQueueBarCapsule({
  snapshot,
  onPress,
}: {
  snapshot?: CallTaskQueueSnapshot;
  onPress(): void;
}) {
  const { t, language } = useTranslation();
  const items = snapshot?.items ?? [];
  const hasActive = (snapshot?.summary.activeCount ?? 0) > 0;
  const now = useSecondTick(items.length > 0 && hasActive);
  if (!snapshot || items.length === 0) return null;

  const item = items.find(i => i.taskId === snapshot.spotlightTaskId) ?? items[0];
  const meta = statusMeta(item, t);
  const elapsed = formatQueueDuration(now - (item.startedAtMs ?? item.createdAtMs));
  return (
    <Pressable testID="call-bar-queue-capsule" accessibilityRole="button" onPress={onPress}
      style={({ pressed }) => [st.barCapsule, { backgroundColor: colors.card, borderColor: colors.border, opacity: pressed ? 0.78 : 1 }]}>
      <View style={[st.dot, { backgroundColor: meta.color }]} />
      <Text numberOfLines={1} style={[st.pillTitle, { color: colors.text }]}>{item.title}</Text>
      <Text numberOfLines={1} style={[st.pillMeta, { color: colors.accent }]}>{formatQueueActivity(item, language === 'en' ? 'en' : 'zh') || meta.label}</Text>
      {item.direction === 'outbound' && (
        <Text numberOfLines={1} style={[st.barTarget, { color: colors.accent }]}>{`→ ${item.targetAlias}`}</Text>
      )}
      <Text style={[st.barTime, { color: colors.textMuted }]}>{elapsed}</Text>
      {snapshot.summary.activeCount > 0 && (
        <View style={[st.countChip, { backgroundColor: colors.tonalBg }]}>
          <Text style={[st.countChipText, { color: colors.accent }]}>{snapshot.summary.activeCount}</Text>
        </View>
      )}
      <Ionicons name="chevron-forward" size={13} color={colors.textSecondary} />
    </Pressable>
  );
}

const makeStyles = () => StyleSheet.create({
  spotCard: { width: '100%', maxWidth: 420, borderRadius: radius.surface, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  spotHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingTop: 9, gap: 8 },
  summaryText: { fontSize: 11, flex: 1, minWidth: 0 },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepBtn: { width: 24, height: 24, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  indexText: { fontSize: 11, fontVariant: ['tabular-nums'], fontWeight: '600' },
  spotBody: { paddingHorizontal: 12, paddingVertical: 10, gap: 5 },
  rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  rowMid: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  rowFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  itemTitle: { fontSize: 14, fontWeight: '600', flex: 1, minWidth: 0 },
  statusBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.pill },
  statusText: { fontSize: 11, fontWeight: '600' },
  stageText: { fontSize: 12, flex: 1, minWidth: 0 },
  targetPill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.pill, maxWidth: '45%' },
  targetText: { fontSize: 11, fontWeight: '600' },
  timeText: { fontSize: 11, fontVariant: ['tabular-nums'], flexShrink: 1 },
  track: { height: 3, marginTop: 6, borderRadius: radius.mark, width: '100%', overflow: 'hidden' },
  fill: { height: '100%' },
  pillBar: { flexDirection: 'row', alignItems: 'center', gap: 6, width: '100%', maxWidth: 420, minHeight: 36, paddingHorizontal: 12, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth },
  barCapsule: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 34, paddingHorizontal: 10, borderRadius: radius.control, borderWidth: StyleSheet.hairlineWidth },
  dot: { width: 7, height: 7, borderRadius: radius.mark },
  pillTitle: { fontSize: 12, fontWeight: '600', flex: 1, minWidth: 0 },
  pillMeta: { fontSize: 11, fontWeight: '600', flexShrink: 1 },
  pillCount: { fontSize: 11, fontVariant: ['tabular-nums'] },
  barTarget: { fontSize: 11, fontWeight: '600', maxWidth: 96 },
  barTime: { fontSize: 11, fontVariant: ['tabular-nums'] },
  panel: { flex: 1, minHeight: 0, borderRadius: radius.surface, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  panelHeader: { flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 4, gap: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  panelTitle: { fontSize: 16, fontWeight: '600' },
  countChip: { minWidth: 20, height: 20, borderRadius: radius.pill, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  countChipText: { fontSize: 11, fontWeight: '600', fontVariant: ['tabular-nums'] },
  closeBtn: { width: 44, height: 44, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  scope: { fontSize: 12, flexShrink: 1 },
  panelScroll: { flex: 1, minHeight: 0 },
  panelBody: { paddingHorizontal: 16, paddingBottom: 4 },
  emptyText: { fontSize: 14, textAlign: 'center', paddingVertical: 28 },
  groupLabel: { fontSize: 13, fontWeight: '500', marginTop: 14 },
  taskRow: { paddingTop: 12, paddingBottom: 3 },
  taskTitle: { flex: 1, minWidth: 0, fontSize: 16, lineHeight: 22, fontWeight: '600' },
  state: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  stateText: { fontSize: 12, fontWeight: '500' },
  detailLine: { flexDirection: 'row', alignItems: 'center', marginTop: 5 },
  destination: { maxWidth: '55%', fontSize: 13, lineHeight: 19 },
  taskDetail: { fontSize: 13, lineHeight: 19, flexShrink: 1 },
  taskTime: { fontSize: 12, fontVariant: ['tabular-nums'], flexShrink: 1 },
  rowActions: { flexDirection: 'row', alignItems: 'center', marginRight: -8 },
  rowBtn: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', minWidth: 44, minHeight: 44,
    paddingHorizontal: 8, borderRadius: radius.item, gap: 4 },
  rowBtnText: { fontSize: 13, fontWeight: '500' },
  confirmText: { fontSize: 13, fontWeight: '500', flexShrink: 1 },
});
let st = makeStyles();
onThemeChange(() => { st = makeStyles(); });
