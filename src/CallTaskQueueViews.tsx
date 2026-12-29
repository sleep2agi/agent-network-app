// #6647 (parent #6644) — Call task queue 5-element visualization views:
//   1) CallSpotlightCard: fullscreen center spotlight (auto-hides at 0 tasks; shrinks to pill during manual confirm)
//   2) CallQueuePanel: grouped 5-element list (phone drawer & desktop/landscape right board) with tiered row actions
//   3) CallQueueBarCapsule: 1-line 5-element summary capsule in chat top bar mode
// Zero console.*, zero fontWeight > '600', zero raw Modal overlay.
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import AliasAvatar from './AliasAvatar';
import {
  formatQueueClock,
  formatQueueDuration,
  formatQueueActivity,
  formatQueueTiming,
  groupCallQueueItems,
  isInboundStoppable,
  isCancelledCallTask,
  type CallQueueItem,
  type CallTaskQueueSnapshot,
} from './call-task-queue';
import { fullTextTitleRef } from './full-text-title';
import { registerTranslations } from './i18n';
import { useTranslation } from './i18n-react';
import { Ionicons } from './icons';
import { stripInlineMarkdown } from './notify-text';
import { colors, onThemeChange, radius } from './theme';
import { Text } from './ui-text';

registerTranslations({
  'call.queue.title': ['通话任务', 'Tasks'],
  'call.queue.fallbackTitle': ['后台任务', 'Background task'],
  'call.queue.empty': ['当前没有后台任务', 'No background tasks yet'],
  'call.queue.selfNode': ['本节点', 'This node'],
  'call.queue.sentTo': ['转交给 {name}', 'Assigned to {name}'],
  'call.queue.runningNow': ['{n} 项执行中', '{n} running'],
  'call.queue.waitingNow': ['{n} 项排队', '{n} queued'],
  'call.queue.startAt': ['{time} 开始', 'Started {time}'],
  'call.queue.enterAt': ['{time} 入队', 'Queued {time}'],
  'call.queue.createdAt': ['{time} 创建', 'Created {time}'],
  'call.queue.failedCount': ['失败 {n}', '{n} failed'],
  'call.queue.openSource': ['查看原消息', 'View source'],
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
  'call.queue.stopUnconfirmed': ['未能确认停止，请查看最新状态。', 'Stop unconfirmed. Check the current status.'],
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
  if (item.status === 'working') return { color: colors.running, label: t('call.queue.statusWorking'), icon: 'ellipse' as const };
  if (item.status === 'queued') {
    const label = item.queuePosition ? t('call.queue.statusQueuedPos', { pos: item.queuePosition }) : t('call.queue.statusQueued');
    return { color: colors.blocked, label, icon: 'time-outline' as const };
  }
  if (item.status === 'done') return { color: colors.running, label: t('call.queue.statusDone'), icon: 'checkmark-circle' as const };
  if (isCancelledCallTask(item)) return { color: colors.textMuted, label: t('call.queue.statusCancelled'), icon: 'ban-outline' as const };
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

// React Native Web also reports pointer and keyboard focus on Pressable.
function highlighted({ pressed, hovered, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) {
  return pressed || hovered || focused;
}

/** The phone drawer and the desktop rail share one queue and the same controls. */
export function CallQueuePanel({
  snapshot,
  onClose,
  onStopTask,
  onLocateTask,
  onOpenTargetChat,
}: {
  snapshot?: CallTaskQueueSnapshot;
  onClose(): void;
  onStopTask(item: CallQueueItem): Promise<boolean>;
  onLocateTask(taskId: string): void;
  onOpenTargetChat(targetAlias: string): void;
}) {
  const { t, language } = useTranslation();
  const lang = language === 'en' ? 'en' : 'zh';
  const [confirmStopId, setConfirmStopId] = useState<string | null>(null);
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const [unconfirmedId, setUnconfirmedId] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(true);
  const items = snapshot?.items ?? [];
  const summary = snapshot?.summary;
  const now = useSecondTick(!!summary?.activeCount);
  const { inboundActive, outboundActive, recentDone } = groupCallQueueItems(items);
  const failed = recentDone.filter(row => row.status === 'error' && !isCancelledCallTask(row)).length;
  const counts = [
    summary?.workingCount ? t('call.queue.runningNow', { n: summary.workingCount }) : '',
    summary?.queuedCount ? t('call.queue.waitingNow', { n: summary.queuedCount }) : '',
  ].filter(Boolean).join(' · ');

  const handleConfirmStop = async (item: CallQueueItem) => {
    if (stoppingId || !isInboundStoppable(item)) return;
    setStoppingId(item.taskId);
    setUnconfirmedId(null);
    try {
      if (!await onStopTask(item)) setUnconfirmedId(item.taskId);
    } catch {
      setUnconfirmedId(item.taskId);
    } finally {
      setStoppingId(cur => (cur === item.taskId ? null : cur));
      setConfirmStopId(cur => (cur === item.taskId ? null : cur));
    }
  };

  const row = (item: CallQueueItem) => {
    const meta = statusMeta(item, t);
    const outbound = item.direction === 'outbound';
    const target = outbound ? t('call.queue.sentTo', { name: item.targetAlias }) : item.targetAlias || t('call.queue.selfNode');
    const title = stripInlineMarkdown(item.title) || t('call.queue.fallbackTitle');
    const timing = formatQueueTiming(item, now, lang);
    const open = () => outbound ? onOpenTargetChat(item.targetAlias) : onLocateTask(item.taskId);
    const action = t(outbound ? 'call.queue.openChat' : 'call.queue.openSource');
    const actionId = outbound ? `call-queue-chat-${item.taskId}` : `call-queue-locate-${item.taskId}`;
    const recent = item.status === 'done' || item.status === 'error';
    const avatar = <AliasAvatar alias={item.targetAlias} size={recent ? 24 : 30} borderless fixedSize />;
    const label = [action, target, title].join(' · ');

    if (recent) {
      const stateColor = item.status === 'done' ? colors.textSecondary : meta.color;
      return (
        <View key={item.taskId} testID={`call-queue-row-${item.taskId}`}>
          <Pressable testID={actionId} accessibilityRole="button" onPress={open}
            accessibilityLabel={[label, meta.label, timing].join(' · ')} ref={fullTextTitleRef(label)}
            style={state => [st.historyRow, highlighted(state) && { backgroundColor: colors.rowHover }]}>
            {avatar}
            <View style={st.historyBody}>
              <View style={st.rowTop}>
                <Text dense numberOfLines={1} style={[st.historyTitle, { color: colors.text }]}>{title}</Text>
                <View style={st.state}>
                  <Ionicons name={meta.icon} size={14} color={stateColor} />
                  <Text dense style={[st.stateText, { color: stateColor }]}>{meta.label}</Text>
                </View>
              </View>
              <View style={st.historyMeta}>
                <Text dense numberOfLines={1} style={[st.historyOwner, { color: colors.textSecondary }]}>{target}</Text>
                <Text dense style={[st.taskTime, { color: colors.textMuted }]}>{timing}</Text>
              </View>
            </View>
            <Ionicons name="chevron-forward" size={14} color={colors.textMuted} />
          </Pressable>
        </View>
      );
    }

    const detail = formatQueueActivity(item, lang, 'compact');
    const start = item.startedAtMs ?? item.createdAtMs;
    const stamp = t(item.status === 'queued' ? 'call.queue.enterAt'
      : item.startedAtMs != null ? 'call.queue.startAt' : 'call.queue.createdAt', { time: formatQueueClock(start).slice(0, 5) });
    const stoppable = isInboundStoppable(item);
    const confirming = confirmStopId === item.taskId && stoppable;
    const isStopping = stoppingId === item.taskId;
    return (
      <View key={item.taskId} testID={`call-queue-row-${item.taskId}`}
        style={[st.taskRow, { borderBottomColor: colors.border }]}>
        <View style={st.rowTop}>
          {avatar}
          <Text testID={outbound ? 'call-queue-target-outbound' : 'call-queue-target-self'} dense
            numberOfLines={1} ref={fullTextTitleRef(target)}
            style={[st.destination, { color: colors.text }]}>{target}</Text>
          <View style={st.state} ref={fullTextTitleRef(timing)}>
            <Ionicons name={meta.icon} size={item.status === 'working' ? 8 : 14} color={meta.color} />
            <Text dense style={[st.stateText, { color: meta.color }]}>{meta.label}</Text>
            <Text dense testID={`call-queue-duration-${item.taskId}`} style={[st.elapsed, { color: colors.textSecondary }]}>
              {formatQueueDuration(now - start)}
            </Text>
          </View>
        </View>
        <Text style={[st.taskTitle, { color: colors.text }]}>{title}</Text>
        <ProgressStrip item={item} />
        {stoppable && !confirming && unconfirmedId === item.taskId && (
          <Text dense accessibilityRole="alert" style={[st.taskDetail, { color: colors.failed }]}>
            {t('call.queue.stopUnconfirmed')}
          </Text>
        )}
        {confirming ? (
          <View testID={`call-queue-stop-confirm-${item.taskId}`} style={st.rowFoot}>
            <Text dense style={[st.confirmText, { color: colors.text }]}>{t('call.queue.stopConfirmTitle')}</Text>
            <View style={st.rowActions}>
              <Pressable testID={`call-queue-stop-cancel-${item.taskId}`} accessibilityRole="button" disabled={isStopping}
                onPress={() => setConfirmStopId(null)} style={st.rowBtn}>
                <Text dense style={[st.rowBtnText, { color: colors.text }]}>{t('call.queue.stopCancel')}</Text>
              </Pressable>
              <Pressable testID={`call-queue-stop-ok-${item.taskId}`} accessibilityRole="button" disabled={isStopping}
                onPress={() => void handleConfirmStop(item)} style={[st.rowBtn, { backgroundColor: colors.failed }]}>
                <Text dense style={[st.rowBtnText, { color: colors.onSolid }]}>{t(isStopping ? 'call.queue.stopping' : 'call.queue.stopConfirm')}</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={st.rowFoot}>
            <View style={st.activity}>
              <Text dense style={[st.taskTime, { color: colors.textMuted }]}>{stamp}</Text>
              {!!detail && <Text dense style={[st.taskDetail, { color: colors.textSecondary }]}>{detail}</Text>}
            </View>
            <View style={st.rowActions}>
              {stoppable && (
                <Pressable testID={`call-queue-stop-${item.taskId}`} accessibilityRole="button"
                  accessibilityLabel={t('call.queue.stopOne') + ' · ' + title}
                  disabled={!!stoppingId} onPress={() => setConfirmStopId(item.taskId)}
                  style={state => [st.rowBtn, highlighted(state) && { backgroundColor: colors.rowHover }]}>
                  <Ionicons name="stop-circle-outline" size={15} color={colors.textSecondary} />
                  <Text dense style={[st.rowBtnText, { color: colors.textSecondary }]}>{t('call.queue.stopOne')}</Text>
                </Pressable>
              )}
              <Pressable testID={actionId} accessibilityRole="button" onPress={open} accessibilityLabel={label}
                style={state => [st.openAction, highlighted(state) && { opacity: 0.75 }]}>
                <View style={[st.openLabel, { backgroundColor: colors.tonalBg }]}>
                  <Text dense style={[st.rowBtnText, { color: colors.accent }]}>{t(outbound ? 'call.queue.openChat' : 'call.queue.originMsg')}</Text>
                  <Ionicons name="arrow-forward" size={14} color={colors.accent} />
                </View>
              </Pressable>
            </View>
          </View>
        )}
      </View>
    );
  };

  return (
    <View testID="call-queue-panel" style={[st.panel, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={[st.panelHeader, { borderBottomColor: colors.border }]}>
        <View style={st.headings}>
          <Text dense style={[st.panelTitle, { color: colors.text }]}>{t('call.queue.title')}</Text>
          {!!counts && <Text dense style={[st.scope, { color: colors.textSecondary }]}>{counts}</Text>}
          {snapshot?.endpointUnsupported && (
            <Text dense testID="call-queue-legacy-notice" style={[st.scope, { color: colors.textSecondary }]}>{t('call.queue.legacyNotice')}</Text>
          )}
        </View>
        <Pressable testID="call-queue-close" accessibilityRole="button" accessibilityLabel={t('chat.call.close')}
          onPress={onClose} style={state => [st.closeBtn, highlighted(state) && { backgroundColor: colors.subtleFill }]}>
          <Ionicons name="close" size={20} color={colors.textSecondary} />
        </Pressable>
      </View>
      <ScrollView testID="call-queue-scroll" style={st.panelScroll} contentContainerStyle={st.panelBody}>
        {!items.length && (
          <View style={st.empty}>
            <Ionicons name="layers-outline" size={24} color={colors.textMuted} />
            <Text testID="call-queue-empty" style={[st.emptyText, { color: colors.textSecondary }]}>{t('call.queue.empty')}</Text>
          </View>
        )}
        {!!inboundActive.length && <View testID="call-queue-group-inbound">{inboundActive.map(row)}</View>}
        {!!outboundActive.length && <View testID="call-queue-group-outbound">{outboundActive.map(row)}</View>}
        {!!recentDone.length && (
          <View testID="call-queue-group-done" style={{ backgroundColor: colors.listBg }}>
            <Pressable testID="call-queue-history" accessibilityRole="button" accessibilityState={{ expanded: showHistory }} aria-expanded={showHistory}
              onPress={() => setShowHistory(value => !value)}
              style={state => [st.historyHeader, highlighted(state) && { backgroundColor: colors.rowHover }]}>
              <Text dense style={[st.groupLabel, { color: colors.textSecondary }]}>{t('call.queue.groupDone')} {recentDone.length}</Text>
              {!!failed && <Text dense style={[st.scope, { color: colors.failed }]}>{t('call.queue.failedCount', { n: failed })}</Text>}
              <Ionicons name={showHistory ? 'chevron-up' : 'chevron-down'} size={15} color={colors.textSecondary} />
            </Pressable>
            {showHistory && recentDone.map(row)}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

/** 1-line compact 5-element summary capsule inside the chat top bar (#6636 bar mode). */
export function CallQueueBarCapsule({
  snapshot,
  compact,
  onPress,
}: {
  snapshot?: CallTaskQueueSnapshot;
  compact?: 'icon' | 'label';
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
  const progress = formatQueueActivity(item, language === 'en' ? 'en' : 'zh') || meta.label;
  // A call receipt and the queue spotlight can refer to different tasks. Keep
  // the queue a distinct action without repeating (or relabelling) the receipt.
  if (compact) {
    const count = snapshot.summary.activeCount;
    const label = count ? t('call.queue.summaryPrefix', { n: count }) : t('call.queue.title');
    const detail = [label, item.title, item.direction === 'outbound' && item.targetAlias, progress, elapsed].filter(Boolean).join(' · ');
    return <Pressable testID="call-bar-queue-capsule" accessibilityRole="button" onPress={onPress}
      accessibilityLabel={detail} ref={fullTextTitleRef(detail)}
      style={({ pressed }) => [st.queueLink, { backgroundColor: pressed ? colors.rowActive : 'transparent' }]}>
      <Ionicons name="layers-outline" size={17} color={colors.accent} />
      {(compact === 'label' || count > 0) && <Text dense numberOfLines={1} style={[st.pillMeta, { color: colors.accent }]}>
        {compact === 'label' ? label : count}
      </Text>}
      {compact === 'label' && <Ionicons name="chevron-forward" size={12} color={colors.textSecondary} />}
    </Pressable>;
  }
  return (
    <Pressable testID="call-bar-queue-capsule" accessibilityRole="button" onPress={onPress}
      style={({ pressed }) => [st.barCapsule, { backgroundColor: colors.card, borderColor: colors.border, opacity: pressed ? 0.78 : 1 }]}>
      <View style={[st.dot, { backgroundColor: meta.color }]} />
      <Text numberOfLines={1} style={[st.pillTitle, { color: colors.text }]}>{item.title}</Text>
      <Text numberOfLines={1} style={[st.pillMeta, { color: colors.accent }]}>{progress}</Text>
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
  queueLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', minWidth: 44, minHeight: 44, gap: 5, paddingHorizontal: 6, borderRadius: radius.item },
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
  panelBody: { flexGrow: 1 },
  openAction: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  openLabel: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', borderRadius: radius.item, minHeight: 32, paddingHorizontal: 10, gap: 5 },
  elapsed: { fontSize: 12, lineHeight: 18, fontVariant: ['tabular-nums'], marginLeft: 3 },
  headings: { flex: 1, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 12, rowGap: 3, paddingVertical: 6 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 18, gap: 8 },
  emptyText: { fontSize: 14, textAlign: 'center' },
  historyHeader: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, minHeight: 44, gap: 10 },
  groupLabel: { flex: 1, fontSize: 13, fontWeight: '600' },
  historyRow: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 16, paddingVertical: 4, minHeight: 49 },
  historyBody: { flex: 1, minWidth: 0, gap: 2 },
  historyTitle: { fontSize: 14, flex: 1, minWidth: 0, lineHeight: 20 },
  historyOwner: { fontSize: 12, flexShrink: 1 },
  historyMeta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10 },
  taskRow: { paddingTop: 10, paddingBottom: 4, marginHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  taskTitle: { fontSize: 15, lineHeight: 21, marginTop: 5 },
  state: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  stateText: { fontSize: 12, fontWeight: '500' },
  destination: { flex: 1, minWidth: 0, fontSize: 14, fontWeight: '600' },
  rowFoot: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginTop: 3, columnGap: 4 },
  activity: { flex: 1, minWidth: 94, flexDirection: 'row', columnGap: 10, flexWrap: 'wrap', alignItems: 'center' },
  taskDetail: { fontSize: 12, lineHeight: 18, maxWidth: '100%' },
  taskTime: { fontSize: 12, lineHeight: 18, fontVariant: ['tabular-nums'] },
  rowActions: { flexDirection: 'row', marginLeft: 'auto', gap: 6 },
  rowBtn: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', minWidth: 44, minHeight: 44,
    paddingHorizontal: 8, borderRadius: radius.item, gap: 4 },
  rowBtnText: { fontSize: 13, fontWeight: '500' },
  confirmText: { fontSize: 13, fontWeight: '500', flexGrow: 1 },
});
let st = makeStyles();
onThemeChange(() => { st = makeStyles(); });
