import { ParallelSessions } from './ParallelSessions';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { fetchTasks, type HubConfig, type HubTask, type NodeConfigRead } from './api';
import { IDENTITY_PENDING_LABEL } from './chat-sender';
import { myTasks, type MyMessage, type MyTask, type MyTaskScope } from './chat-my-tasks';
import { nodeTaskTimeline, taskCaption } from './node-task-progress';
import { taskUpdate } from './task-update';
import { taskPreview } from './node-task-view';
import { SessionId } from './TaskSessionId';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { colors, radius, spacing, type as size, weight } from './theme';
import './i18n-chat-only-me';

type Props = MyTaskScope & {
  cfg: HubConfig; messages: readonly MyMessage[]; hasOlder: boolean;
  readConfig: () => Promise<NodeConfigRead | null>;
  open: boolean; setOpen: (open: boolean) => void;
  onLocate: (id: string) => void;
};

function summary({ row }: MyTask) {
  const { text, names } = taskCaption(row.content || row.summary);
  return text || names[0] ? taskPreview(text || names[0], row.from) : '';
}

function tone(state: MyTask['state']) {
  if (state === 'running') return colors.running;
  if (state === 'failed') return colors.failed;
  if (state === 'queued' || state === 'waiting' || state === 'held') return colors.accent;
  return colors.textSecondary;
}

export function ChatMyTasks({ cfg, messages, hasOlder, alias, network, nodeId, currentUsername, currentUserId, onLocate, readConfig, open, setOpen }: Props) {
  const { t, language } = useTranslation();
  const { height } = useWindowDimensions();
  const [details, setDetails] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const lastRead = useRef(0);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setTick(i => i + 1), 30_000);
    return () => clearInterval(timer);
  }, [open]);
  const [older, setOlder] = useState<HubTask[]>([]);
  const [read, setRead] = useState<'loading' | 'partial' | null>(null);
  const ready = !!network && !!currentUsername && currentUsername !== IDENTITY_PENDING_LABEL;

  // A busy shared thread can push my running task off the first page. A single
  // scoped read fills that gap without joining the chat load or marking anything read.
  useEffect(() => {
    if (!ready || !hasOlder) { setOlder([]); setRead(null); return; }
    let live = true;
    setRead('loading');
    fetchTasks({ ...cfg, networkId: network }, { from_name: currentUsername, to_name: alias, limit: 100, skipStats: true })
      .then(data => { if (live) { lastRead.current = Date.now(); setOlder(data.tasks ?? []); setRead(null); } })
      .catch(() => { if (live) { setOlder([]); setRead('partial'); } });
    return () => { live = false; };
  }, [cfg, ready, alias, network, currentUsername, hasOlder, attempt]);

  const clock = useMemo(() => new Date(), [open, messages, older, tick]);
  const tasks = useMemo(() => myTasks(messages, hasOlder ? older : [], { alias, network, nodeId, currentUsername, currentUserId }, clock),
    [messages, older, hasOlder, alias, network, nodeId, currentUsername, currentUserId, clock]);
  if (!ready) return null;
  const first = tasks[0];
  const label = t('chat.myTasks.label');
  const counts = (['running', 'waiting', 'queued', 'held', 'stale'] as const).flatMap(state => {
    const count = tasks.filter(task => task.state === state).length;
    return count ? [t('chat.myTasks.' + state) + ' ' + count] : [];
  });
  const brief = counts.join('  ·  ') || t('chat.myTasks.' + (read || 'idle'));
  const detail = counts.length === 1 && !open ? summary(first) : '';
  return (
    <View testID="chat-my-tasks" style={{ backgroundColor: colors.card, borderBottomWidth: 1, borderBottomColor: colors.border }}>
      <Pressable testID="chat-my-tasks-toggle" accessibilityRole="button" accessibilityState={{ expanded: open }}
        accessibilityLabel={[label, brief, detail].filter(Boolean).join(' · ')} onPress={() => {
          if (!open && hasOlder && !read && Date.now() - lastRead.current > 30_000) setAttempt(a => a + 1);
          setOpen(!open);
        }}
        style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: spacing.lg, flexDirection: 'row', alignItems: 'center',
          gap: spacing.sm, backgroundColor: pressed ? colors.rowHover : colors.card })}>
        <Ionicons name="list-outline" size={18} color={colors.accent} />
        <Text style={{ color: colors.text, fontWeight: weight.strong, fontSize: size.body }}>{label}</Text>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.textSecondary, fontSize: size.small }}>{brief}</Text>
          {detail ? <Text numberOfLines={1} style={{ flex: 1, color: colors.textSecondary, fontSize: size.small }}>{detail}</Text> : null}
        </View>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textMuted} />
      </Pressable>
      {open ? <ScrollView testID="chat-my-tasks-list" keyboardShouldPersistTaps="handled" nestedScrollEnabled
        style={{ maxHeight: Math.min(402, height * 0.42) }} contentContainerStyle={{ paddingHorizontal: spacing.lg }}>
        <ParallelSessions cfg={cfg} nodeId={nodeId} alias={alias} readConfig={readConfig} onLocate={taskId => { setOpen(false); onLocate(taskId); }}
          rows={tasks.filter(item => item.state === 'running' || item.state === 'waiting').map(item => item.row)} />
        {tasks.map(item => {
          const { row, state } = item;
          const live = state === 'running' || state === 'waiting' || state === 'stale';
          const active = live || state === 'queued' || state === 'held';
          const update = taskUpdate(item, clock, language);
          const color = tone(state);
          const expanded = details === row.taskId;
          const events = active && expanded ? nodeTaskTimeline(row, language) : [];
          return (
            <View key={row.taskId} testID={'chat-my-task-' + row.taskId}
              style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 9, paddingBottom: 7 }}>
              <Pressable accessibilityRole="button" testID={'chat-my-task-open-' + row.taskId}
                accessibilityHint={t('chat.myTasks.locate')}
                onPress={() => { setOpen(false); onLocate(row.taskId); }}
                style={({ pressed }) => ({ minHeight: 40, gap: 5, opacity: pressed ? 0.65 : 1 })}>
                <View style={{ flexDirection: 'row', gap: 7, alignItems: 'center' }}>
                  <View style={{ width: 7, height: 7, borderRadius: radius.pill, backgroundColor: color }} />
                  <Text style={{ color, fontSize: size.small, fontWeight: weight.strong }}>{t('chat.myTasks.' + state)}</Text>
                  <Text style={{ flex: 1, color: colors.text, fontSize: size.body, fontWeight: weight.strong }} numberOfLines={2}>
                    {summary(item) || t('chat.myTasks.untitled')}
                  </Text>
                  <Ionicons name="chevron-forward" color={colors.textMuted} size={15} />
                </View>
                {!!update.now && <View testID={'chat-my-update-' + row.taskId} style={{ paddingLeft: 14, gap: 3 }}>
                  <Text numberOfLines={2} style={{ color: colors.text, fontSize: size.body, lineHeight: 19 }}>{update.now}</Text>
                  {!!update.next && <Text numberOfLines={2} style={{ color: update.review ? colors.accent : colors.textSecondary,
                    fontSize: size.small, lineHeight: 17 }}>{update.next}</Text>}
                </View>}
              </Pressable>
              {active ? <View style={{ flexDirection: 'row', paddingLeft: 14, gap: spacing.sm, alignItems: 'center' }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  {row.threadId && live ? <SessionId key={row.threadId} id={row.threadId} expanded={expanded} />
                    : (expanded && live) ? <Text style={{ lineHeight: 18, fontSize: size.small, color: colors.textMuted }}>{t('chat.myTasks.noSession')}</Text>
                      : <Pressable accessibilityRole="button" onPress={() => { setOpen(false); onLocate(row.taskId); }}
                        style={{ justifyContent: 'center', minHeight: 34 }}>
                        <Text style={{ fontSize: size.small, color: colors.accent }}>{t('chat.myTasks.locate')}</Text>
                      </Pressable>}
                </View>
                <Pressable testID={'chat-my-task-details-' + row.taskId} accessibilityRole="button" accessibilityState={{ expanded }}
                  onPress={() => setDetails(expanded ? null : row.taskId)}
                  style={{ minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
                  <Text style={{ fontSize: size.small, color: colors.textSecondary }}>{t(expanded ? 'chat.myTasks.less' : 'chat.myTasks.more')}</Text>
                  <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={13} color={colors.textSecondary} />
                </Pressable>
              </View> : null}
              {events.length ? <View testID={'chat-my-history-' + row.taskId} style={{ marginLeft: 14, marginVertical: spacing.xs }}>
                {events.map((event, i) => (
                  <View key={event + i} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 24 }}>
                    <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: i === events.length - 1 ? color : colors.border }} />
                    <Text style={{ fontSize: size.small, color: colors.textSecondary, fontVariant: ['tabular-nums'] }}>{event}</Text>
                  </View>
                ))}
              </View> : null}
            </View>
          );
        })}
        {read || !first ? <View style={{ minHeight: 44, flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}>
          <Text style={{ flex: 1, color: colors.textSecondary, fontSize: size.body }}>{t('chat.myTasks.' + (read || 'empty'))}</Text>
          {read === 'partial' ? <Pressable accessibilityRole="button" onPress={() => setAttempt(a => a + 1)} hitSlop={8}>
            <Text style={{ color: colors.accent }}>{t('chat.myTasks.retry')}</Text></Pressable> : null}
        </View> : null}
      </ScrollView> : null}
    </View>
  );
}
