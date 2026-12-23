// #6647 (parent #6644) — Call task queue 5-element visualization views:
//   1) CallSpotlightCard: fullscreen center spotlight (auto-hides at 0 tasks; shrinks to pill during manual confirm)
//   2) CallQueuePanel: grouped 5-element list (phone 60% drawer & desktop/landscape right board) with tiered row actions
//   3) CallQueueBarCapsule: 1-line 5-element summary capsule in chat top bar mode
// Zero console.*, zero fontWeight > '600', zero raw Modal overlay.
import { useEffect, useRef, useState } from 'react';
import { Animated, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import {
  formatQueueDuration,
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
  'call.queue.title': ['后台任务队列', 'Background Tasks'],
  'call.queue.empty': ['当前没有后台任务', 'No background tasks yet'],
  'call.queue.selfNode': ['本节点', 'This node'],
  'call.queue.groupInbound': ['本节点执行与排队', 'This node · active & queued'],
  'call.queue.groupOutbound': ['外派至其他节点', 'Dispatched to other nodes'],
  'call.queue.groupDone': ['本次刚完成', 'Completed in this call'],
  'call.queue.legacyNotice': ['当前仅显示本次通话内派发的任务', 'Showing tasks dispatched during this call only'],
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
  'call.queue.stopOne': ['停止该单', 'Stop task'],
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
  const pulse = useRef(new Animated.Value(0.35)).current;
  const indeterminate = item.progress == null && item.status === 'working';
  useEffect(() => {
    if (!indeterminate) { pulse.setValue(1); return; }
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 850, useNativeDriver: Platform.OS !== 'web', isInteraction: false }),
      Animated.timing(pulse, { toValue: 0.35, duration: 850, useNativeDriver: Platform.OS !== 'web', isInteraction: false }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [indeterminate, pulse]);

  if (item.progress != null) {
    return (
      <View testID="call-queue-progress-track" style={[st.track, { backgroundColor: colors.subtleFill }]}>
        <View testID="call-queue-progress-fill" style={[st.fill, { width: `${item.progress}%`, backgroundColor: item.status === 'error' ? colors.failed : colors.accent }]} />
      </View>
    );
  }
  if (indeterminate) {
    return (
      <View testID="call-queue-progress-track" style={[st.track, { backgroundColor: colors.subtleFill }]}>
        <Animated.View testID="call-queue-progress-pulse" style={[st.fill, { width: '100%', backgroundColor: colors.accent, opacity: pulse }]} />
      </View>
    );
  }
  return null;
}

function stageSummaryText(item: CallQueueItem): string {
  const parts = [item.stageLabel];
  if (item.stageDetail && item.status === 'working') parts.push(item.stageDetail);
  if (item.progress != null) parts.push(`${item.progress}%`);
  return parts.filter(Boolean).join(' · ');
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
  const stageLine = stageSummaryText(item);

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

/** Grouped 5-element queue board used in phone 60% drawer and desktop/landscape right pane. */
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
    { key: 'inbound', title: t('call.queue.groupInbound'), rows: groups.inboundActive },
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
        <View style={st.panelTitleRow}>
          <Ionicons name="layers-outline" size={16} color={colors.accent} />
          <Text style={[st.panelTitle, { color: colors.text }]}>{t('call.queue.title')}</Text>
          {(snapshot?.summary.activeCount ?? 0) > 0 && (
            <View style={[st.countChip, { backgroundColor: colors.tonalBg }]}>
              <Text style={[st.countChipText, { color: colors.accent }]}>{snapshot!.summary.activeCount}</Text>
            </View>
          )}
        </View>
        <Pressable testID="call-queue-close" accessibilityRole="button" accessibilityLabel={t('chat.call.close')}
          onPress={onClose} style={({ pressed }) => [st.closeBtn, { backgroundColor: colors.subtleFill, opacity: pressed ? 0.7 : 1 }]}>
          <Ionicons name="close" size={16} color={colors.text} />
        </Pressable>
      </View>

      {snapshot?.endpointUnsupported && (
        <View testID="call-queue-legacy-notice" style={[st.legacyBanner, { backgroundColor: colors.subtleFill }]}>
          <Ionicons name="information-circle-outline" size={14} color={colors.textSecondary} />
          <Text style={[st.legacyText, { color: colors.textSecondary }]}>{t('call.queue.legacyNotice')}</Text>
        </View>
      )}

      <ScrollView style={st.panelScroll} contentContainerStyle={st.panelBody} showsVerticalScrollIndicator={false}>
        {sections.length === 0 ? (
          <Text testID="call-queue-empty" style={[st.emptyText, { color: colors.textMuted }]}>{t('call.queue.empty')}</Text>
        ) : sections.map(sec => (
          <View key={sec.key} testID={`call-queue-group-${sec.key}`} style={st.groupWrap}>
            <Text style={[st.groupLabel, { color: colors.textSecondary }]}>{`${sec.title} (${sec.rows.length})`}</Text>
            {sec.rows.map(item => {
              const meta = statusMeta(item, t);
              const stoppable = isInboundStoppable(item);
              const confirming = confirmStopId === item.taskId;
              const isStopping = stoppingId === item.taskId;
              return (
                <View key={item.taskId} testID={`call-queue-row-${item.taskId}`}
                  style={[st.rowCard, { backgroundColor: colors.bg, borderColor: colors.border }]}>
                  <View style={st.rowTop}>
                    <Text numberOfLines={1} ref={fullTextTitleRef(item.title)} style={[st.itemTitle, { color: colors.text }]}>{item.title}</Text>
                    <View style={[st.statusBadge, { backgroundColor: colors.subtleFill }]}>
                      <Ionicons name={meta.icon} size={10} color={meta.color} />
                      <Text numberOfLines={1} style={[st.statusText, { color: meta.color }]}>{meta.label}</Text>
                    </View>
                  </View>
                  <View style={st.rowMid}>
                    <Text numberOfLines={1} style={[st.stageText, { color: colors.textSecondary }]}>{stageSummaryText(item)}</Text>
                    <TargetBadge item={item} t={t} />
                  </View>
                  <View style={st.rowFoot}>
                    <Text numberOfLines={1} style={[st.timeText, { color: colors.textMuted }]}>
                      {formatQueueTiming(item, now, language === 'en' ? 'en' : 'zh')}
                    </Text>
                    <View style={st.rowActions}>
                      {stoppable && !confirming && (
                        <Pressable testID={`call-queue-stop-${item.taskId}`} accessibilityRole="button"
                          onPress={() => setConfirmStopId(item.taskId)}
                          style={({ pressed }) => [st.rowBtn, { borderColor: colors.failed, borderWidth: StyleSheet.hairlineWidth, opacity: pressed ? 0.72 : 1 }]}>
                          <Text style={[st.rowBtnText, { color: colors.failed }]}>{t('call.queue.stopOne')}</Text>
                        </Pressable>
                      )}
                      {item.direction === 'outbound' ? (
                        <Pressable testID={`call-queue-chat-${item.taskId}`} accessibilityRole="button"
                          onPress={() => onOpenTargetChat(item.targetAlias)}
                          style={({ pressed }) => [st.rowBtn, { backgroundColor: colors.tonalBg, opacity: pressed ? 0.72 : 1 }]}>
                          <Text style={[st.rowBtnText, { color: colors.accent }]}>{`${t('call.queue.openChat')} ↗`}</Text>
                        </Pressable>
                      ) : (
                        <Pressable testID={`call-queue-locate-${item.taskId}`} accessibilityRole="button"
                          onPress={() => onLocateTask(item.taskId)}
                          style={({ pressed }) => [st.rowBtn, { backgroundColor: colors.subtleFill, opacity: pressed ? 0.72 : 1 }]}>
                          <Text style={[st.rowBtnText, { color: colors.text }]}>{`${t('call.queue.originMsg')} ↗`}</Text>
                        </Pressable>
                      )}
                    </View>
                  </View>
                  {confirming && stoppable && (
                    <View testID={`call-queue-stop-confirm-${item.taskId}`} style={[st.confirmBar, { backgroundColor: colors.subtleFill }]}>
                      <Text numberOfLines={1} style={[st.confirmText, { color: colors.text }]}>{t('call.queue.stopConfirmTitle')}</Text>
                      <View style={st.rowActions}>
                        <Pressable testID={`call-queue-stop-cancel-${item.taskId}`} accessibilityRole="button" disabled={isStopping}
                          onPress={() => setConfirmStopId(null)} style={[st.rowBtn, { backgroundColor: colors.card }]}>
                          <Text style={[st.rowBtnText, { color: colors.text }]}>{t('call.queue.stopCancel')}</Text>
                        </Pressable>
                        <Pressable testID={`call-queue-stop-ok-${item.taskId}`} accessibilityRole="button" disabled={isStopping}
                          onPress={() => void handleConfirmStop(item)} style={[st.rowBtn, { backgroundColor: colors.failed }]}>
                          <Text style={[st.rowBtnText, { color: colors.onSolid }]}>{t(isStopping ? 'call.queue.stopping' : 'call.queue.stopConfirm')}</Text>
                        </Pressable>
                      </View>
                    </View>
                  )}
                  <ProgressStrip item={item} />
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
  const { t } = useTranslation();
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
      <Text numberOfLines={1} style={[st.pillMeta, { color: colors.accent }]}>{item.stageLabel}</Text>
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
  rowFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 2 },
  itemTitle: { fontSize: 14, fontWeight: '600', flex: 1, minWidth: 0 },
  statusBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.pill },
  statusText: { fontSize: 11, fontWeight: '600' },
  stageText: { fontSize: 12, flex: 1, minWidth: 0 },
  targetPill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.pill, maxWidth: '45%' },
  targetText: { fontSize: 11, fontWeight: '600' },
  timeText: { fontSize: 11, fontVariant: ['tabular-nums'], flexShrink: 1 },
  track: { height: 2.5, width: '100%', overflow: 'hidden' },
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
  panelHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  panelTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  panelTitle: { fontSize: 14, fontWeight: '600' },
  countChip: { minWidth: 20, height: 20, borderRadius: radius.pill, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  countChipText: { fontSize: 11, fontWeight: '600', fontVariant: ['tabular-nums'] },
  closeBtn: { width: 28, height: 28, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  legacyBanner: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7 },
  legacyText: { fontSize: 11, flex: 1 },
  panelScroll: { flex: 1, minHeight: 0 },
  panelBody: { padding: 12, gap: 12 },
  emptyText: { fontSize: 13, textAlign: 'center', paddingVertical: 24 },
  groupWrap: { gap: 8 },
  groupLabel: { fontSize: 12, fontWeight: '600' },
  rowCard: { borderRadius: radius.control, borderWidth: StyleSheet.hairlineWidth, padding: 10, gap: 5, overflow: 'hidden' },
  rowActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  rowBtn: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: radius.pill },
  rowBtnText: { fontSize: 11, fontWeight: '600' },
  confirmBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 8, paddingVertical: 6, borderRadius: radius.item, marginTop: 4 },
  confirmText: { fontSize: 11, fontWeight: '600', flex: 1 },
});
let st = makeStyles();
onThemeChange(() => { st = makeStyles(); });
