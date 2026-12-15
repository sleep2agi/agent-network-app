import { memo, useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import type { HubTask } from './api';
import DialogFrame, { useDialogReveal } from './DialogFrame';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-chat';
import { peerActivity, peerPreview, peerTimeline, recordPeerReport, type PeerToolReport } from './peer-task-activity';
import { colors, radius, weight } from './theme';
import { Text } from './ui-text';

function localTimestamp(ms: number) {
  const d = new Date(ms);
  const pad = (v: number) => String(v).padStart(2, '0');
  return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '  '
    + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

function elapsed(ms: number, t: ReturnType<typeof useTranslation>['t']) {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 1) return t('chat.peer.instant');
  if (seconds < 60) return t('chat.peer.seconds', { n: seconds });
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return seconds % 60 ? t('chat.peer.minutesSeconds', { m: mins, s: seconds % 60 }) : t('chat.peer.minutes', { n: mins });
  const hours = Math.floor(mins / 60);
  return mins % 60 ? t('chat.peer.hoursMinutes', { h: hours, m: mins % 60 }) : t('chat.peer.hours', { n: hours });
}

type Stamps = ReturnType<typeof peerTimeline>['stamps'];

function ExecutionLog({ stamps, initiallyOpen, tone }: { stamps: Stamps; initiallyOpen: boolean; tone: string }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(initiallyOpen);
  const reveal = useDialogReveal();
  const s = useMemo(makeStyles, []);
  const firstDay = new Date(stamps[0].ms).toDateString();
  const sameDay = stamps.every(row => new Date(row.ms).toDateString() === firstDay);
  return (
    <View style={s.log}>
      <Pressable testID="chat-peer-events-toggle" accessibilityRole="button" accessibilityState={{ expanded }}
        onPress={() => { setExpanded(!expanded); if (!expanded) reveal(); }}
        style={({ pressed }) => [s.logHeader, pressed && { opacity: 0.7 }]}>
        <Ionicons name="list-outline" size={17} color={colors.textSecondary} />
        <Text style={s.heading}>{t('chat.peer.events')}</Text>
        <Text dense style={s.counter}>{stamps.length}</Text>
        <View style={{ flex: 1 }} />
        {sameDay ? <Text dense style={s.time}>{localTimestamp(stamps[0].ms).slice(0, 5)}</Text> : null}
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textSecondary} />
      </Pressable>
      {expanded ? (
        <View testID="chat-peer-events" style={{ paddingBottom: 8 }}>
          {stamps.map(({ key, ms }, i) => {
            const last = i === stamps.length - 1;
            return (
              <View key={key} style={s.event}>
                <View style={s.track}>
                  {!last ? <View style={s.stem} /> : null}
                  <View style={[s.dot, { backgroundColor: last ? tone : colors.textMuted }]} />
                </View>
                <Text style={s.eventText}>{t('chat.peer.' + key)}</Text>
                <Text dense style={s.time}>{sameDay ? localTimestamp(ms).slice(-8) : localTimestamp(ms)}</Text>
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

// Read only the task already visible to this viewer. No extra polling, controls,
// guessed runtime state, or access to local process streams from other sessions.
function PeerTaskActivity({ task, outgoing, request, result }: {
  task: HubTask; outgoing: boolean; request: string; result: string;
}) {
  const { t } = useTranslation();
  const s = useMemo(makeStyles, []);
  const [open, setOpen] = useState(false);
  const { state, count, action } = peerActivity(task);
  const error = state === 'failed' || state === 'timeout';
  const done = state === 'completed' || state === 'replied';
  const status = t('chat.peer.' + state);
  const accent = error ? colors.failed : done || state === 'canceled' ? colors.textSecondary : colors.accent;
  const label = (item: NonNullable<typeof action>) =>
    [t('chat.peer.' + item.action), item.target].filter(Boolean).join(' ');
  const latest = action?.phase === 'done' ? t('chat.peer.done')
    : action?.phase === 'error' ? t('chat.peer.error') : action ? label(action) : status;
  const from = task.from_name?.trim() || task.from_node_id;
  const to = task.to_name?.trim() || task.to_node_id;
  const summary = [to, latest, count ? t('chat.peer.count', { n: count }) : null].filter(Boolean).join(' · ');
  const [observed, setObserved] = useState<PeerToolReport[]>(() => recordPeerReport([], task));
  useEffect(() => {
    if (task.stage === 'tool' || task.stage_steps?.length || task.steps?.length) {
      setObserved(old => recordPeerReport(old, task));
    }
  }, [task.stage, task.detail, task.stage_updated_at, task.stage_steps, task.steps]);
  const tone = done ? colors.running : accent;
  const final = done || error || state === 'canceled';
  const timeline = open ? peerTimeline(task) : null;
  const replyText = open ? peerPreview(result) : '';
  const requestText = open ? peerPreview(request) : '';
  const active = action && action.phase !== 'done' && action.phase !== 'error';
  return (
    <View style={[s.anchor, outgoing ? { alignItems: 'flex-end', marginRight: 44 } : { marginLeft: 44 }]}>
      <Pressable accessibilityRole="button" onPress={() => setOpen(true)} testID="chat-peer-task-open"
        accessibilityLabel={summary + ' · ' + t('chat.peer.title')}
        style={({ pressed }) => [s.link, pressed && { backgroundColor: colors.rowActive }]}>
        <Ionicons name={error ? 'alert-circle-outline' : done ? 'checkmark-circle-outline' : 'time-outline'} size={15} color={accent} />
        <Text style={[s.small, { flexShrink: 1, color: accent }]} numberOfLines={1}>{summary}</Text>
        <Text style={[s.small, { color: colors.accent }]}>{t('chat.peer.more')}</Text>
        <Ionicons name="chevron-forward" size={13} color={colors.accent} />
      </Pressable>
      {timeline ? (
        <DialogFrame title={t('chat.peer.title')} subtitle={[from, to].filter(Boolean).join(' → ')}
          subtitleLayout="stacked" closeLabel={t('chat.peer.close')} onClose={() => setOpen(false)}
          maxWidth={520} trapFocus testID="chat-peer-task">
          <View style={s.body}>
            <View style={s.overview}>
              <View style={[s.badge, { backgroundColor: tone + '15' }]}>
                <Ionicons name={done ? 'checkmark-circle' : error ? 'alert-circle' : state === 'canceled' ? 'close-circle' : 'time-outline'}
                  size={16} color={tone} />
                <Text dense style={s.status} testID="chat-peer-phase" accessibilityLiveRegion="polite">{status}</Text>
              </View>
              {count ? <Text style={s.muted}>{t('chat.peer.count', { n: count })}</Text> : null}
              {timeline.durationMs !== null ? (
                <View style={s.elapsed} testID="chat-peer-duration">
                  <Ionicons name="timer-outline" size={15} color={colors.textSecondary} />
                  <Text dense style={s.muted}>{t('chat.peer.elapsed', { duration: elapsed(timeline.durationMs, t) })}</Text>
                </View>
              ) : null}
            </View>
            {action ? <Text style={s.text}>{active ? label(action) : latest + ' · ' + label(action)}</Text> : null}
            {state === 'queued' && typeof task.queue_ahead === 'number' && task.queue_ahead > 0 ? (
              <Text style={s.text}>{t('chat.peer.ahead', { n: task.queue_ahead })}</Text>
            ) : null}
            {replyText ? (
              <View style={[s.section, s.reply]} testID="chat-peer-result">
                <View style={s.sectionTitle}>
                  <Ionicons name="chatbubble-ellipses-outline" size={16} color={colors.accent} />
                  <Text style={[s.heading, { color: colors.accent }]}>{t('chat.peer.result')}</Text>
                </View>
                <Text selectable style={s.text}>{replyText}</Text>
              </View>
            ) : null}
            {requestText ? (
              <View style={s.section} testID="chat-peer-request">
                <View style={s.sectionTitle}>
                  <Ionicons name="paper-plane-outline" size={16} color={colors.textSecondary} />
                  <Text style={s.heading}>{t('chat.peer.request')}</Text>
                </View>
                <Text selectable style={s.text}>{requestText}</Text>
              </View>
            ) : null}
            {observed.length ? (
              <View style={s.section} testID="chat-peer-reports">
                <Text style={s.heading}>{t('chat.peer.reported')}</Text>
                {observed.map((item, i) => (
                  <View key={i} style={s.event}>
                    <Text style={[s.eventText, item.phase === 'error' && { color: colors.failed }]}>
                      {item.phase === 'error' ? t('chat.peer.error') + ' · ' : ''}{label(item)}
                    </Text>
                    {item.at !== null ? <Text dense style={s.time}>{localTimestamp(item.at).slice(-8)}</Text> : null}
                  </View>
                ))}
              </View>
            ) : !action && !replyText ? <Text style={s.muted}>{t('chat.peer.noSteps')}</Text> : null}
            {timeline.stamps.length ? <ExecutionLog stamps={timeline.stamps} initiallyOpen={!final} tone={tone} /> : null}
            <View style={s.idRow}>
              <Text dense style={s.muted}>{t('chat.peer.id')}</Text>
              <Text selectable dense testID="chat-peer-id" style={[s.muted, s.id]}>{task.task_id}</Text>
            </View>
          </View>
        </DialogFrame>
      ) : null}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  anchor: { alignItems: 'flex-start', minWidth: 0, marginVertical: -3 },
  link: { maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, borderRadius: radius.control },
  small: { fontSize: 12, lineHeight: 18 },
  body: { gap: 14 },
  overview: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  badge: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.pill, paddingHorizontal: 9, minHeight: 28, gap: 5, maxWidth: '100%' },
  status: { color: colors.text, fontWeight: weight.strong, fontSize: 13, lineHeight: 19, flexShrink: 1 },
  elapsed: { flexDirection: 'row', alignItems: 'center', gap: 4, marginLeft: 'auto' },
  muted: { color: colors.textSecondary, fontSize: 12, lineHeight: 18 },
  section: { gap: 6 },
  sectionTitle: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  heading: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, fontWeight: weight.strong, flexShrink: 1 },
  reply: { padding: 12, backgroundColor: colors.tonalBg, borderRadius: radius.control },
  text: { color: colors.text, fontSize: 14, lineHeight: 22, flexShrink: 1 },
  log: { borderColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth },
  logHeader: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 46 },
  counter: { fontSize: 12, color: colors.textSecondary, paddingHorizontal: 6, borderRadius: radius.pill, backgroundColor: colors.subtleFill, lineHeight: 18 },
  event: { flexDirection: 'row', gap: 9, minHeight: 30, alignItems: 'flex-start' },
  eventText: { fontSize: 13, color: colors.text, lineHeight: 21, minWidth: 0, flex: 1 },
  track: { width: 16, alignSelf: 'stretch', alignItems: 'center' },
  stem: { position: 'absolute', top: 11, bottom: -11, width: 1, backgroundColor: colors.border },
  dot: { width: 7, height: 7, borderRadius: radius.mark, marginTop: 7 },
  time: { color: colors.textSecondary, fontSize: 12, lineHeight: 21, fontVariant: ['tabular-nums'] },
  idRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  id: { flex: 1, minWidth: 0, textAlign: 'right', ...Platform.select({ web: { overflowWrap: 'anywhere' as const } }) },
});

export default memo(PeerTaskActivity);
