import { type ComponentProps, memo, useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import type { HubTask } from './api';
import DialogFrame, { useDialogReveal } from './DialogFrame';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-chat';
import { peerActivity, peerPreview, peerTimeline, recentPeerActions, recordPeerReport, type PeerToolReport } from './peer-task-activity';
import { compactId } from './server-stats';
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

function TaskReference({ id, expanded }: { id: string; expanded: boolean }) {
  const { t } = useTranslation();
  const s = useMemo(makeStyles, []);
  const reveal = useDialogReveal();
  const [copy, setCopy] = useState<'idle' | 'copied' | 'manual'>('idle');
  useEffect(() => {
    if (copy !== 'copied') return;
    const timer = setTimeout(() => setCopy('idle'), 1600);
    return () => clearTimeout(timer);
  }, [copy]);
  async function copyFullId() {
    try {
      // The legacy web fallback can report success even when execCommand returns false.
      if (Platform.OS === 'web') {
        await navigator.clipboard.writeText(id);
      } else {
        const clipboard = await import('expo-clipboard');
        if (!(await clipboard.setStringAsync(id))) throw new Error('clipboard');
      }
      setCopy('copied');
    } catch {
      setCopy('manual');
      reveal();
    }
  }
  const full = expanded || copy === 'manual';
  const copied = copy === 'copied';
  return (
    <View>
      <View style={s.idRow}>
        <Text dense style={s.muted}>{t('chat.peer.id')}</Text>
        <Pressable onPress={copyFullId} testID="chat-peer-id-copy" accessibilityRole="button"
          accessibilityLabel={t(copied ? 'chat.copied' : 'chat.peer.copyId')}
          style={({ pressed }) => [s.copy, pressed && { opacity: 0.7 }]}>
          <Text dense numberOfLines={1} accessibilityLiveRegion="polite" style={[s.muted, { flexShrink: 1 }]}>
            {copied ? t('chat.copied') : full ? t('chat.menu.copy') : compactId(id, 12, 6)}
          </Text>
          <Ionicons name={copied ? 'checkmark' : 'copy-outline'} size={15} color={copied ? colors.running : colors.textSecondary} />
        </Pressable>
      </View>
      {copy === 'manual' ? <Text style={s.muted} accessibilityLiveRegion="polite">{t('chat.peer.manualCopy')}</Text> : null}
      {full ? <Text selectable dense testID="chat-peer-id" style={[s.muted, s.id]}>{id}</Text> : null}
    </View>
  );
}

// Subscribe to resize events only while the dialog is open, never for each
// node-to-node message in a long conversation.
function PeerDialog(props: ComponentProps<typeof DialogFrame>) {
  const { width } = useWindowDimensions();
  return <DialogFrame {...props} maxWidth={552} cardPadding={width >= 600 ? 22 : 16} trapFocus />;
}

function reportIcon(action: string): ComponentProps<typeof Ionicons>['name'] {
  switch (action) {
    case 'bash': return 'terminal-outline';
    case 'read': return 'document-text-outline';
    case 'edit': case 'write': return 'create-outline';
    case 'delete': return 'trash-outline';
    case 'move': return 'folder-open-outline';
    case 'grep': case 'glob': return 'search-outline';
    case 'web': return 'globe-outline';
    case 'plan': return 'list-outline';
    case 'subagent': return 'people-outline';
    default: return 'construct-outline';
  }
}

function RecentActions({ reports }: { reports: PeerToolReport[] }) {
  const { t } = useTranslation();
  const s = useMemo(makeStyles, []);
  const [expanded, setExpanded] = useState(false);
  const rows = recentPeerActions(reports, expanded);
  const toggleLabel = expanded ? t('chat.peer.lessReports') : t('chat.peer.showReports', { n: reports.length });
  const multipleDays = new Set(reports.flatMap(row =>
    row.at === null ? [] : [new Date(row.at).toDateString()])).size > 1;
  return (
    <View testID="chat-peer-reports" style={s.reports}>
      <View style={s.reportsTitle}>
        <Text style={s.heading}>{t('chat.peer.reported')}</Text>
        {expanded || rows.length < reports.length ? (
          <Pressable testID="chat-peer-reports-toggle" accessibilityRole="button" accessibilityState={{ expanded }}
            accessibilityLabel={t('chat.peer.reported') + ' · ' + toggleLabel}
            onPress={() => setExpanded(value => !value)}
            style={({ pressed }) => [s.toggle, pressed && { opacity: 0.7 }]}>
            <Text dense style={s.toggleText}>{toggleLabel}</Text>
            <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={14} color={colors.accent} />
          </Pressable>
        ) : null}
      </View>
      {rows.map(({ report, count }, i) => {
        const failed = report.phase === 'error';
        const label = [failed && t('chat.peer.error'), t('chat.peer.' + report.action)].filter(Boolean).join(' · ');
        return (
          <View key={i} style={s.reportRow} testID="chat-peer-report-row">
            <Ionicons name={failed ? 'alert-circle-outline' : reportIcon(report.action)}
              size={16} color={failed ? colors.failed : colors.textSecondary} />
            <Text style={[s.reportText, failed && { color: colors.failed }]}>
              {label}{report.target ? ' ' + report.target : ''}
            </Text>
            {count > 1 ? <Text dense style={s.times}>{t('chat.peer.reportCount', { n: count })}</Text> : null}
            {report.at !== null ? (
              <Text dense style={s.time}>{multipleDays ? localTimestamp(report.at) : localTimestamp(report.at).slice(-8)}</Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function ExecutionLog({ stamps, tone, id }: { stamps: Stamps; tone: string; id?: string }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const reveal = useDialogReveal();
  const s = useMemo(makeStyles, []);
  if (!stamps.length) return id ? <TaskReference id={id} expanded /> : null;
  const firstDay = new Date(stamps[0].ms).toDateString();
  const sameDay = stamps.every(row => new Date(row.ms).toDateString() === firstDay);
  return (
    <View>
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
      {id ? <TaskReference id={id} expanded={expanded} /> : null}
    </View>
  );
}

// Read only the task already visible to this viewer. No extra polling, task controls,
// guessed runtime state, or access to local process streams from other sessions.
function PeerTaskActivity({ task, outgoing, request, result, folded }: {
  task: HubTask; outgoing: boolean; request: string; result: string; folded?: boolean;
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
  // Keep the observed steps and any open detail dialog when the reply arrives.
  if (folded && !open) return null;
  const tone = done ? colors.running : accent;
  const timeline = open ? peerTimeline(task) : null;
  const replyText = open ? peerPreview(result) : '';
  const requestText = open ? peerPreview(request) : '';
  const active = action && action.phase !== 'done' && action.phase !== 'error';
  const updated = timeline?.stamps.find(row => row.key === 'latest');
  const title = action ? label(action) : status;
  const phase = action ? (active ? t('chat.peer.running') : latest) : '';
  const activityTone = action?.phase === 'error' ? colors.failed : tone;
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
        <PeerDialog title={t('chat.peer.title')} subtitle={[from, to].filter(Boolean).join(' → ')}
          subtitleLayout="stacked" closeLabel={t('chat.peer.close')} onClose={() => setOpen(false)}
          testID="chat-peer-task">
          <View key={task.task_id} style={s.body}>
            <View style={[s.overview, action && s.activeOverview]}>
              {action ? (
                <View style={s.activityIcon}>
                  <Ionicons name={reportIcon(action.action)} size={20} color={activityTone} />
                </View>
              ) : (
                <Ionicons name={done ? 'checkmark-circle' : error ? 'alert-circle' : state === 'canceled' ? 'close-circle' : 'time-outline'}
                  size={17} color={tone} />
              )}
              <View style={s.activityCopy} testID="chat-peer-phase" accessibilityLiveRegion="polite">
                <Text style={s.status}>{title}</Text>
                {action ? (
                  <View style={s.activityMeta}>
                    <View style={[s.indicator, { backgroundColor: activityTone }]} />
                    <Text dense style={[s.muted, { flexShrink: 1 }]}>
                      {phase}{updated ? ' · ' + t('chat.peer.updated', { time: localTimestamp(updated.ms).slice(-8) }) : ''}
                    </Text>
                  </View>
                ) : null}
              </View>
              {count ? <Text dense style={s.stepCount}>{t('chat.peer.count', { n: count })}</Text> : null}
              {timeline.durationMs !== null ? (
                <View style={s.elapsed} testID="chat-peer-duration">
                  <Ionicons name="timer-outline" size={15} color={colors.textSecondary} />
                  <Text dense style={s.muted}>{t('chat.peer.elapsed', { duration: elapsed(timeline.durationMs, t) })}</Text>
                </View>
              ) : null}
            </View>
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
                  <Text style={s.heading}>{t('chat.peer.request')}</Text>
                </View>
                <Text selectable style={s.text}>{requestText}</Text>
              </View>
            ) : null}
            {observed.length ? <RecentActions reports={observed} />
              : !action && !replyText ? <Text style={s.muted}>{t('chat.peer.noSteps')}</Text> : null}
            <ExecutionLog stamps={timeline.stamps} tone={tone} id={task.task_id} />
          </View>
        </PeerDialog>
      ) : null}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  anchor: { alignItems: 'flex-start', minWidth: 0, marginVertical: -3 },
  link: { maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, borderRadius: radius.control },
  small: { fontSize: 12, lineHeight: 18 },
  body: { gap: 12, paddingRight: Platform.OS === 'web' ? 4 : 0 },
  overview: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 8, rowGap: 4 },
  activeOverview: { backgroundColor: colors.tonalBg, borderRadius: radius.control, padding: 12, columnGap: 11 },
  activityIcon: { alignItems: 'center', justifyContent: 'center', width: 36, height: 36, borderRadius: radius.item, backgroundColor: colors.card },
  activityCopy: { minWidth: 0, flex: 1, gap: 2 },
  activityMeta: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  indicator: { width: 6, height: 6, borderRadius: radius.mark },
  status: { color: colors.text, fontWeight: weight.strong, fontSize: 15, lineHeight: 21, ...Platform.select({ web: { overflowWrap: 'anywhere' as const } }) },
  stepCount: { color: colors.text, fontSize: 13, lineHeight: 20, fontWeight: weight.medium, fontVariant: ['tabular-nums'] },
  elapsed: { flexDirection: 'row', alignItems: 'center', gap: 4, marginLeft: 'auto' },
  reports: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  reportsTitle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44, gap: 8 },
  toggle: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 4 },
  toggleText: { fontSize: 12, fontWeight: weight.medium, color: colors.accent },
  reportRow: { flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 32, paddingVertical: 4 },
  reportText: { flex: 1, minWidth: 0, color: colors.text, fontSize: 13, lineHeight: 20, ...Platform.select({ web: { overflowWrap: 'anywhere' as const } }) },
  times: { color: colors.textSecondary, fontSize: 12, lineHeight: 18, fontVariant: ['tabular-nums'], marginRight: 4 },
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
  idRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  copy: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', flexShrink: 1, minHeight: 44, minWidth: 44, gap: 7 },
  id: { minWidth: 0, ...Platform.select({ web: { overflowWrap: 'anywhere' as const } }) },
});

export function PeerExchangeToggle({ from, to, time, expanded, onPress }: {
  from: string; to: string; time: string; expanded: boolean; onPress: () => void;
}) {
  const { t } = useTranslation();
  const label = t(expanded ? 'chat.peer.hideExchange' : 'chat.peer.showExchange');
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }} aria-expanded={expanded}
      accessibilityLabel={[label, from + ' → ' + to, time].filter(Boolean).join(' · ')}
      testID="chat-peer-exchange" onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        flexDirection: 'row', alignItems: 'center', alignSelf: 'center', minHeight: 44,
        maxWidth: '100%', gap: 6, paddingHorizontal: 10, borderRadius: radius.control,
        backgroundColor: pressed || hovered ? colors.rowHover : 'transparent',
      })}>
      <Ionicons name="chatbubbles-outline" color={colors.textMuted} size={15} />
      <Text dense style={{ color: colors.textSecondary, fontSize: 13, flexShrink: 1 }} numberOfLines={1}>
        {expanded ? label : from + ' → ' + to}
      </Text>
      {!expanded && <Text dense style={{ color: colors.textMuted, fontSize: 12 }} numberOfLines={1}>
        {[t('chat.peer.replied'), time].filter(Boolean).join(' · ')}
      </Text>}
      <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={14} color={colors.textSecondary} />
    </Pressable>
  );
}

export default memo(PeerTaskActivity);
