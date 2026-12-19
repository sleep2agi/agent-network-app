import { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { cancelQueuedDelivery, type HubConfig, type QueueActionResult } from './api';
import { Ionicons } from './icons';
import { Text } from './ui-text';
import { colors, radius, spacing, type as typeScale, weight } from './theme';
import { queueClock, queueDisplay, type TaskQueueReceipt } from './task-queue-receipt';
import { t } from './i18n';
import './i18n-chat';
import { useTranslation } from './i18n-react';

type Props = {
  cfg: HubConfig; taskId: string; original?: string; queue: TaskQueueReceipt; foreground: boolean; canAct: boolean;
  refresh: () => Promise<unknown>;
};

function action(label: string, run: () => void, testID: string, tone: 'danger' | 'quiet' | 'primary' = 'primary') {
  return (
    <Pressable onPress={run} testID={'task-queue-' + testID} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => ({ minHeight: 44, flexGrow: 1, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
      <Text style={{ fontSize: typeScale.body, fontWeight: weight.strong, color: tone === 'danger' ? colors.failed : tone === 'quiet' ? colors.textSecondary : colors.accent }}>{label}</Text>
    </Pressable>
  );
}

export default function TaskQueueNotice({ cfg, taskId, queue, foreground, canAct, refresh, original }: Props) {
  useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [kept, setKept] = useState(false);
  const [diagnostic, setDiagnostic] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<QueueActionResult | 'working' | null>(null);
  const [clock, setClock] = useState(Date.now);
  const busy = useRef(false);
  const view = queueDisplay(queue, Math.max(Date.now(), clock));
  const { removed, verify, cancellation } = view;
  // Just update relative labels. No per-message network polling or retries.
  useEffect(() => {
    if (!foreground || removed || verify) return;
    const now = Date.now();
    const next = Math.min(now + 60_000, ...[queue.deadline_at, queue.next_update_at].map(s => Date.parse(s ?? '')).filter(n => n > now));
    const id = setTimeout(() => setClock(Date.now()), next - now + 20);
    return () => clearTimeout(id);
  }, [foreground, removed, verify, queue.deadline_at, queue.next_update_at, clock]);
  const title = removed ? (queue.reason === 'sender_limit' ? t('chat.queue.senderLimit') :
    queue.reason === 'queue_full' ? t('chat.queue.full') : t('chat.queue.held')) :
    verify ? t('chat.queue.verify') : queue.phase === 'waiting' ? t('chat.queue.waiting') : t('chat.queue.busy');
  const detail = removed ? t('chat.queue.saved') : verify ? t('chat.queue.verifyHelp') : [
    view.minutes ? t('chat.queue.elapsed', { n: view.minutes }) : t('chat.queue.justNow'),
    t(view.time === 'next' ? 'chat.queue.next' : 'chat.queue.deadline', { time: view.clock }),
  ].join(' · ');
  const show = expanded || (queue.phase === 'attention' && !kept && canAct && !!cancellation) || confirm;
  const compact = show && !removed && !verify ? detail.split(' · ')[0] : (show ? '' : detail);
  const body = removed || verify ? detail : [
    queue.waiting_ahead ? t('chat.queue.position', { n: queue.waiting_ahead }) : null,
    t('chat.queue.keepUntil', { time: queueClock(queue.deadline_at) }),
  ].filter(Boolean).join(' ');
  async function cancel() {
    if (!canAct || !cancellation || busy.current) return;
    busy.current = true;
    setConfirm(false);
    setExpanded(true);
    setResult('working');
    const outcome = await cancelQueuedDelivery(cfg, taskId, cancellation);
    setResult(outcome);
    await refresh().catch(() => {});
    busy.current = false;
  }
  const full = show && !original;
  const toggle = () => { setExpanded(!show); setKept(true); setConfirm(false); setDiagnostic(false); };
  return (
    <View testID="task-queue-notice" style={{ alignSelf: 'flex-end', maxWidth: 360, width: '100%', marginTop: original ? 0 : spacing.sm,
      paddingHorizontal: full ? spacing.md : 0, borderRadius: radius.surface, backgroundColor: full ? colors.card : 'transparent' }}>
      <Pressable testID="task-queue-toggle" accessibilityRole="button" accessibilityState={{ expanded: show }}
        accessibilityLabel={title + ' · ' + detail} onPress={toggle}
        style={({ pressed }) => ({ minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: show ? 'flex-start' : 'flex-end',
          gap: spacing.sm, opacity: pressed ? 0.7 : 1 })}>
        <Ionicons name={removed ? 'pause-circle-outline' : 'time-outline'} size={17} color={show ? colors.accent : colors.textSecondary} />
        <Text style={{ flexGrow: show ? 1 : 0, flexShrink: 1, fontSize: show ? typeScale.body : typeScale.small,
          color: colors.textSecondary, lineHeight: 20 }}>
          <Text style={{ fontWeight: weight.strong, color: colors.text }}>{title}</Text>{compact ? ' · ' + compact : ''}
        </Text>
        <Ionicons name={show ? 'chevron-up' : 'chevron-down'} size={14} color={colors.textMuted} />
      </Pressable>
      {show ? <>
        <Text accessibilityLiveRegion="polite" style={{ fontSize: typeScale.body, lineHeight: 21, color: colors.textSecondary, marginBottom: spacing.sm }}>
          {result ? t('chat.queue.' + result) : confirm && cancellation ? t('chat.queue.ask') : body}
        </Text>
        {diagnostic && original ? <Text selectable style={{ fontSize: typeScale.small, lineHeight: 19, color: colors.textSecondary }}>{original}</Text> : null}
        {result !== 'working' && <View style={{ flexDirection: 'row', flexWrap: 'wrap', borderTopWidth: 1, borderTopColor: colors.border, columnGap: spacing.sm }}>
          {result || verify || removed || !canAct || !cancellation ? <>
            {original ? action(t(diagnostic ? 'chat.codexIdle.collapse' : 'chat.codexIdle.expand'), () => setDiagnostic(v => !v), 'diagnostic', 'quiet') : null}
            {action(t('chat.queue.refresh'), () => { void refresh().catch(() => {}); }, 'refresh')}
          </> : confirm ? <>
            {action(t('chat.queue.back'), () => setConfirm(false), 'back')}
            {action(t('chat.queue.yes'), () => { void cancel(); }, 'confirm', 'danger')}
          </> : <>
            {action(t('chat.queue.keep'), () => { setKept(true); setExpanded(false); }, 'keep')}
            {action(t('chat.queue.cancel'), () => setConfirm(true), 'cancel', 'quiet')}
          </>}
        </View>}
      </> : null}
    </View>
  );
}
