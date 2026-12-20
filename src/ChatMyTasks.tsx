import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { fetchTasks, type HubConfig, type HubTask } from './api';
import { IDENTITY_PENDING_LABEL } from './chat-sender';
import { myTasks, type MyMessage, type MyTask, type MyTaskScope } from './chat-my-tasks';
import { nodeTaskProgress, nodeTaskTimeline, taskCaption } from './node-task-progress';
import { relativeTime, taskPreview } from './node-task-view';
import { SessionId } from './TaskSessionId';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { colors, spacing, type as size, weight } from './theme';
import './i18n-chat-only-me';

type Props = MyTaskScope & {
  cfg: HubConfig; messages: readonly MyMessage[]; hasOlder: boolean;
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

function progress(item: MyTask, language: string) {
  const { row, state } = item;
  if (state !== 'running' && state !== 'queued' && state !== 'waiting' && state !== 'held') return '';
  if (language === 'en') return state === 'running' ? {
    starting: 'Starting', tool: 'Working with a tool', thinking: 'Thinking', responding: 'Writing a reply',
  }[row.stage ?? 'starting'] : '';
  return nodeTaskProgress(row, new Date());
}

export function ChatMyTasks({ cfg, messages, hasOlder, alias, network, nodeId, currentUsername, currentUserId, onLocate }: Props) {
  const { t, language } = useTranslation();
  const { height } = useWindowDimensions();
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const lastRead = useRef(0);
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

  const tasks = useMemo(() => myTasks(messages, hasOlder ? older : [], { alias, network, nodeId, currentUsername, currentUserId }, new Date()),
    [messages, older, hasOlder, alias, network, nodeId, currentUsername, currentUserId]);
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
          setOpen(v => !v);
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
        style={{ maxHeight: Math.min(344, height * 0.36) }} contentContainerStyle={{ paddingHorizontal: spacing.lg }}>
        {tasks.map(item => {
          const { row, state } = item;
          const live = state === 'running' || state === 'waiting' || state === 'stale';
          const activity = state === 'stale' ? t('chat.myTasks.unknown') : progress(item, language);
          const expanded = details === row.taskId;
          const events = live && expanded ? nodeTaskTimeline(row, language) : [];
          const when = language === 'zh' && state === 'running' ? relativeTime(row.stageUpdatedAt) : '';
          return (
            <View key={row.taskId} testID={'chat-my-task-' + row.taskId}
              style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingVertical: spacing.xs }}>
              <Pressable accessibilityRole="button" testID={'chat-my-task-open-' + row.taskId}
                onPress={() => { setOpen(false); onLocate(row.taskId); }}
                style={({ pressed }) => ({ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, opacity: pressed ? 0.65 : 1 })}>
                <View style={{ flex: 1, gap: 3 }}>
                  <Text numberOfLines={2} style={{ color: colors.text, fontSize: size.body, fontWeight: weight.strong }}>
                    {summary(item) || t('chat.myTasks.untitled')}
                  </Text>
                  <Text numberOfLines={2} style={{ color: colors.textSecondary, fontSize: size.small, lineHeight: 18 }}>
                    <Text style={{ color: tone(state) }}>{t('chat.myTasks.' + state)}</Text>{activity ? ' · ' + activity : ''}{when ? ' · ' + when : ''}
                  </Text>
                </View>
                <Text style={{ fontSize: size.small, color: colors.accent }}>{t('chat.myTasks.locate')}</Text>
                <Ionicons name="chevron-forward" color={colors.accent} size={13} />
              </Pressable>
              {live ? <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  {row.threadId ? <SessionId key={row.threadId} id={row.threadId} expanded={expanded} />
                    : <Text style={{ lineHeight: 38, fontSize: size.small, color: colors.textMuted }}>{t('chat.myTasks.noSession')}</Text>}
                </View>
                <Pressable testID={'chat-my-task-details-' + row.taskId} accessibilityRole="button" accessibilityState={{ expanded }}
                  onPress={() => setDetails(expanded ? null : row.taskId)}
                  style={{ minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
                  <Text style={{ fontSize: size.small, color: colors.textSecondary }}>{t(expanded ? 'chat.myTasks.less' : 'chat.myTasks.more')}</Text>
                  <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={13} color={colors.textSecondary} />
                </Pressable>
              </View> : null}
              {events.length ? <Text style={{ color: colors.textSecondary, fontSize: size.small, lineHeight: 19, marginVertical: spacing.xs }}>{events.join('  ·  ')}</Text> : null}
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
