import { memo, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { HubTask } from './api';
import { parseHubTimestampMs } from './chat-waiting-stage';
import DialogFrame from './DialogFrame';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-chat';
import { peerActivity, recordPeerReport, type PeerToolReport } from './peer-task-activity';
import { normalizeRemoteStageDetail } from './reply-wake';
import { colors, radius, weight } from './theme';
import { Text } from './ui-text';

function localTimestamp(ms: number) {
  const d = new Date(ms);
  const pad = (v: number) => String(v).padStart(2, '0');
  return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '  '
    + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

const events = [
  ['created_at', 'created'], ['delivered_at', 'arrived'], ['started_at', 'started'],
  ['runtime_submitted_at', 'submitted'], ['consumed_at', 'consumed'],
  ['stage_updated_at', 'latest'], ['completed_at', 'finished'],
] as const;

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
  const history = open ? observed : [];
  const stamps = open ? events.flatMap(([field, key]) => {
    const ms = parseHubTimestampMs(task[field]);
    return ms === null ? [] : [{ key, ms }];
  }) : [];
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
      {open ? (
        <DialogFrame title={t('chat.peer.title')} subtitle={[from, to].filter(Boolean).join(' → ')}
          subtitleLayout="stacked" closeLabel={t('chat.peer.close')} onClose={() => setOpen(false)}
          maxWidth={520} trapFocus testID="chat-peer-task">
          <View style={s.body}>
            <View style={[s.summary, { backgroundColor: colors.subtleFill }]}>
              <View style={s.line}>
                <Text style={[s.status, { color: accent }]} testID="chat-peer-phase" accessibilityLiveRegion="polite">{status}</Text>
                {count ? <Text style={[s.small, { color: colors.textSecondary }]}>{t('chat.peer.count', { n: count })}</Text> : null}
              </View>
              {action ? <Text style={[s.text, { color: colors.text }]}>{active ? label(action) : latest + ' · ' + label(action)}</Text> : null}
              {state === 'queued' && typeof task.queue_ahead === 'number' && task.queue_ahead > 0 ? (
                <Text style={[s.text, { color: colors.text }]}>{t('chat.peer.ahead', { n: task.queue_ahead })}</Text>
              ) : null}
            </View>
            {request ? (
              <View style={s.section}>
                <Text style={[s.heading, { color: colors.textSecondary }]}>{t('chat.peer.request')}</Text>
                <Text selectable style={[s.text, { color: colors.text }]}>{normalizeRemoteStageDetail(request)}</Text>
              </View>
            ) : null}
            {stamps.length || (!history.length && !action && !result) ? (
              <View style={s.section}>
                <Text style={[s.heading, { color: colors.textSecondary }]}>{t('chat.peer.events')}</Text>
                {stamps.map(({ key, ms }) => (
                  <View key={key} style={s.line}>
                    <Text style={[s.text, { color: colors.text }]}>{t('chat.peer.' + key)}</Text>
                    <Text style={[s.time, { color: colors.textSecondary }]}>{localTimestamp(ms)}</Text>
                  </View>
                ))}
                {!history.length && !action && !result ? (
                  <Text style={[s.small, { color: colors.textSecondary }]}>{t('chat.peer.noSteps')}</Text>
                ) : null}
              </View>
            ) : null}
            {history.length ? (
              <View style={s.section}>
                <Text style={[s.heading, { color: colors.textSecondary }]}>{t('chat.peer.reported')}</Text>
                {history.map((item, i) => (
                  <View key={i} style={s.line}>
                    <Text style={[s.text, { color: item.phase === 'error' ? colors.failed : colors.text }]}>
                      {item.phase === 'error' ? t('chat.peer.error') + ' · ' : ''}{label(item)}
                    </Text>
                    {item.at !== null ? <Text style={[s.time, { color: colors.textSecondary }]}>{localTimestamp(item.at).slice(-8)}</Text> : null}
                  </View>
                ))}
              </View>
            ) : null}
            {result ? (
              <View style={s.section}>
                <Text style={[s.heading, { color: colors.textSecondary }]}>{t('chat.peer.result')}</Text>
                <Text selectable style={[s.text, { color: colors.text }]}>{normalizeRemoteStageDetail(result)}</Text>
              </View>
            ) : null}
            <View style={[s.section, s.bottom, { borderColor: colors.border }]}>
              <Text style={[s.heading, { color: colors.textSecondary }]}>{t('chat.peer.id')}</Text>
              <Text selectable style={[s.small, { color: colors.textSecondary }]}>{task.task_id}</Text>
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
  body: { gap: 16 },
  summary: { gap: 6, padding: 12, borderRadius: radius.control },
  section: { gap: 7 },
  heading: { fontSize: 13, fontWeight: weight.medium },
  status: { flexShrink: 1, fontSize: 16, fontWeight: weight.strong },
  text: { fontSize: 14, lineHeight: 21, flexShrink: 1 },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  time: { fontSize: 12, fontVariant: ['tabular-nums'] },
  bottom: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
});

export default memo(PeerTaskActivity);
