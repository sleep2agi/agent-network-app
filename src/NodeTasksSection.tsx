// app#157 —— 节点页「任务」区:进行中 + 排队;2026-09-25 重做(Vincent「任务的展示也非常难看」):
//   - 签收后超过一天没动静的件从「进行中」拆到「可能卡住」(默认折叠),见 node-task-view.ts 的 splitStale(;
//   - 预览去掉 markdown 符号和与「来自 X」重复的【X → Y】抬头;发件人头像 + 相对时间;优先级只在非常态时出标签;
//   - 点开用聊天同一个 MarkdownMessage 渲染全文。
// 2026-09-24 节点页重做时加的两组:
//   - 最近完成(终态,倒序,默认露出前几条);
//   - 自己发给自己的提醒(from === to,未结束):单独一组、默认折叠、**不计入运行中**
//     (有节点把 send_task→自己 当定时器用,只 ack 不回件,会把「运行中」堆到几十条)。
// 数据来自 /api/tasks?to_name=<alias>(与聊天时间线同一张表);分组是纯函数 node-task-groups.ts
// (运行中/队列仍由 node-tasks.ts 的 partitionNodeTasks( 决定)。这里只管取数、轮询、三种状态与刷新。
import { useCallback, useEffect, useRef, useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { fetchTasks, type HubConfig } from './api';
import AliasAvatar from './AliasAvatar';
import MarkdownMessage, { WRAP_ANYWHERE } from './MarkdownMessage';
import { type NodeTaskRow } from './node-tasks';
import { collapseRepeats, quietPriorityPill, relativeTime, senderLabel, splitStale, taskPreview, type PillTone } from './node-task-view';
import { groupNodeTasks, type NodeTaskGroups } from './node-task-groups';
import { colors, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import { usePoll } from './usePoll';
import { confirmedQueueOutcome } from './task-queue-receipt';
import { t } from './i18n';
import './i18n-chat';
import { hasStarted, nodeTaskProgress, nodeTaskTimeline, shortSessionId, taskCaption } from './node-task-progress';
import { nodeTasksSwrKey, peekNodeTasks, rememberNodeTasks } from './tool-rail-swr';

const POLL_MS = 10_000;
const LIMIT = 100;

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; groups: NodeTaskGroups; fetchedAt: number }
  | { kind: 'error'; message: string; groups?: NodeTaskGroups };

type RowKind = 'running' | 'waiting' | 'stale' | 'queue' | 'held' | 'self' | 'done';

function SessionId({ id, expanded }: { id: string; expanded: boolean }) {
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(''), 1800);
    return () => clearTimeout(timer);
  }, [feedback]);
  async function copy() {
    try {
      const copied = await Clipboard.setStringAsync(id);
      setFeedback(copied === false ? '复制失败' : '已复制');
    } catch { setFeedback('复制失败'); }
  }
  return (
    <View style={{ paddingBottom: spacing.xs }}>
      <Pressable accessibilityLabel="复制完整会话 ID" accessibilityRole="button" hitSlop={4} onPress={() => void copy()}
        style={({ pressed }) => ({ minHeight: 32, flexDirection: 'row', alignItems: 'center',
          alignSelf: 'flex-start', maxWidth: '100%', gap: spacing.sm, opacity: pressed ? 0.65 : 1 })}>
        <Text style={{ fontSize: typeScale.small, color: colors.textMuted }}>会话 ID</Text>
        {!expanded ? <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: typeScale.small, color: colors.textSecondary, fontVariant: ['tabular-nums'] }}>{shortSessionId(id)}</Text> : null}
        {feedback ? <Text accessibilityLiveRegion="polite" style={{ color: colors.accent, fontSize: typeScale.small }}>{feedback}</Text> :
          <Ionicons name="copy-outline" size={15} color={colors.accent} />}
      </Pressable>
      {expanded ? <Text selectable style={[{ fontSize: typeScale.small, lineHeight: 18, color: colors.text }, WRAP_ANYWHERE]}>{id}</Text> : null}
    </View>
  );
}

function Pill({ label, tone }: { label: string; tone: PillTone }) {
  const color = tone === 'danger' ? colors.failed : tone === 'warn' ? colors.blocked : colors.textMuted;
  return (
    <View style={{ borderRadius: radius.pill, borderWidth: 1, borderColor: color, paddingHorizontal: 6, paddingVertical: 1 }}>
      <Text style={{ color, fontSize: 11, lineHeight: 15, fontWeight: weight.strong }}>{label}</Text>
    </View>
  );
}

function TaskRow({ row, index, kind, now, onJumpToTask }: { row: NodeTaskRow & { repeat?: number }; index: number; kind: RowKind; now: Date; onJumpToTask?: (taskId: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const when = relativeTime(kind === 'running' || kind === 'stale' ? row.lastActivity ?? row.since : row.since, now);
  const { text, names } = taskCaption(row.content || row.summary);
  const preview = taskPreview(text || names[0], row.from);
  const active = kind !== 'done' && kind !== 'self';
  const timeline = expanded && active ? nodeTaskTimeline(row) : [];
  const showBody = text !== preview || names.length > 0 || kind === 'done';
  const session = kind === 'running' || kind === 'stale' || (kind === 'waiting' && !!row.threadId);
  const progress = active ? nodeTaskProgress(row, now) : '';
  const pill = quietPriorityPill(row.priority);
  const who = senderLabel(row.from);
  const repeat = row.repeat ?? 1;
  const outcome = kind === 'done' && confirmedQueueOutcome(row.queue);
  const failed = kind === 'done' && ['failed', 'timeout', 'expired'].includes(row.status);
  const muted = kind === 'stale' || kind === 'self';
  const replyText = expanded ? taskCaption((row.result ?? '').trim()) : null;
  return (
    <View style={[{ marginHorizontal: -spacing.sm, borderRadius: radius.control, marginTop: index ? spacing.xs : 0 }, expanded && { backgroundColor: colors.rowHover }]}>
      <Pressable
        onPress={() => setExpanded(v => !v)}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`来自 ${who}:${preview}`}
        style={(state: { pressed: boolean; hovered?: boolean }) => [
          { flexDirection: 'row', gap: spacing.md, paddingVertical: spacing.sm, paddingHorizontal: spacing.sm, borderRadius: radius.control },
          state.hovered && !expanded && { backgroundColor: colors.rowHover },
          state.pressed && { opacity: 0.8 },
        ]}
      >
        <View style={{ flex: 1, minWidth: 0, gap: spacing.xs }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Text style={[{ flex: 1, minWidth: 0, color: muted ? colors.textSecondary : colors.text, fontWeight: active ? weight.strong : weight.medium,
              fontSize: active ? typeScale.title : typeScale.body, lineHeight: active ? 23 : 21 }, WRAP_ANYWHERE]} numberOfLines={expanded && !showBody ? undefined : active ? 2 : 1}>
              {preview}
            </Text>
            {names.length ? <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Ionicons name="attach-outline" color={colors.textMuted} size={15} />
              <Text style={{ color: colors.textMuted, fontSize: typeScale.small }}>{names.length}</Text>
            </View> : null}
            <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={15} color={colors.textMuted} />
          </View>
          {progress ? <Text testID={'node-task-progress-' + row.taskId} numberOfLines={expanded ? undefined : 2}
            style={[{ color: kind === 'held' ? colors.accent : colors.textSecondary, fontSize: typeScale.body, lineHeight: 20 }, WRAP_ANYWHERE]}>
            {progress}
          </Text> : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <AliasAvatar alias={row.from} size={18} />
            <Text style={{ flexShrink: 1, color: colors.textSecondary, fontSize: typeScale.small }} numberOfLines={1}>{who}</Text>
            {when ? <Text style={{ color: colors.textMuted, fontSize: typeScale.small }}>· {when}{kind === 'running' && row.stageUpdatedAt ? '更新' : ''}</Text> : null}
            {repeat > 1 ? <Text style={{ color: colors.textMuted, fontSize: typeScale.small }}>{repeat} 次</Text> : null}
            {pill ? <Pill label={pill.label} tone={pill.tone} /> : null}
            {outcome ? <Pill label={t('chat.queue.' + outcome)} tone="muted" /> : failed ? <Pill label="失败" tone="danger" /> : null}
            {kind === 'done' && ['cancelled', 'canceled'].includes(row.status) ? <Pill label="已取消" tone="muted" /> : null}
          </View>
        </View>
      </Pressable>
      {session && row.threadId ? <View style={{ paddingHorizontal: spacing.sm }}>
        <SessionId key={row.threadId} id={row.threadId} expanded={expanded} />
      </View> : null}
      {expanded ? (
        <View testID={`node-task-expanded-${row.taskId}`} style={{ paddingHorizontal: spacing.sm, paddingBottom: spacing.sm, gap: spacing.sm }}>
          {session && !row.threadId ? <Text style={{ color: colors.textMuted, fontSize: typeScale.small }}>会话 ID 暂未上报</Text> : null}
          {timeline.length ? <Text style={{ color: colors.textSecondary, fontSize: typeScale.small, lineHeight: 19 }}>{timeline.join('  ·  ')}</Text> : null}
          {row.queue?.waiting_ahead != null && kind === 'queue' ? <Text style={{ fontSize: typeScale.small, color: colors.textSecondary }}>上次回报时前方另有 {row.queue.waiting_ahead} 条排队，当前没有精确执行名次</Text> : null}
          {showBody ? <View style={{ backgroundColor: colors.subtleFill, borderRadius: radius.control, padding: spacing.sm, gap: spacing.sm }}>
            <View style={{ gap: 4 }}>
              <Text style={{ color: colors.textMuted, fontSize: typeScale.small, fontWeight: weight.strong }}>任务内容</Text>
              {text ? <MarkdownMessage>{text}</MarkdownMessage> : null}
              {names.map((name, i) => <Text key={i} selectable style={[{ color: colors.textSecondary, fontSize: typeScale.body }, WRAP_ANYWHERE]}>附件 · {name}</Text>)}
            </View>
            {kind === 'done' ? (
              <View style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.sm, gap: 4 }}>
                <Text style={{ color: colors.textMuted, fontSize: typeScale.small, fontWeight: weight.strong }}>回复结果</Text>
                {replyText?.text ? (
                  <MarkdownMessage>{replyText.text}</MarkdownMessage>
                ) : (
                  replyText?.names.length ? null : <Text style={{ color: colors.textMuted, fontSize: typeScale.small }}>暂无回复内容</Text>
                )}
                {replyText?.names.map((name, i) => <Text key={i} selectable style={[{ color: colors.textSecondary, fontSize: typeScale.body }, WRAP_ANYWHERE]}>附件 · {name}</Text>)}
              </View>
            ) : null}
          </View> : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: onJumpToTask ? 'space-between' : 'flex-end', paddingHorizontal: 2 }}>
            {onJumpToTask ? (
              <Pressable
                onPress={() => onJumpToTask(row.taskId)}
                hitSlop={6}
                accessibilityRole="button"
                testID={`node-task-jump-${row.taskId}`}
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 4, opacity: pressed ? 0.7 : 1 })}
              >
                <Ionicons name="chatbubble-ellipses-outline" size={13} color={colors.accent} />
                <Text style={{ color: colors.accent, fontSize: typeScale.small, fontWeight: weight.strong }}>定位到聊天</Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => setExpanded(false)}
              hitSlop={6}
              accessibilityRole="button"
              style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
            >
              <Text style={{ color: colors.textMuted, fontSize: typeScale.small }}>收起</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

function Group({ title, count, children, collapsible, defaultOpen = true, hint, quiet, action, tone }: {
  title: string; count: number; children: React.ReactNode; collapsible?: boolean; defaultOpen?: boolean;
  hint?: string; quiet?: boolean; action?: React.ReactNode; tone?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <View style={{ borderRadius: radius.surface, backgroundColor: quiet ? colors.subtleFill : colors.card,
      paddingHorizontal: spacing.lg, paddingVertical: spacing.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Pressable disabled={!collapsible} onPress={() => setOpen(v => !v)}
          accessibilityRole={collapsible ? 'button' : undefined}
          accessibilityState={collapsible ? { expanded: open } : undefined}
          style={{ flex: 1, flexDirection: 'row', alignItems: 'center', minHeight: 36, gap: spacing.sm }}>
          {tone && count > 0 ? <View style={{ width: 7, height: 7, borderRadius: radius.pill, backgroundColor: tone }} /> : null}
          <Text style={{ color: colors.text, fontSize: typeScale.body, fontWeight: weight.strong }}>{title}</Text>
          <Text style={{ color: colors.textMuted, fontSize: typeScale.small, fontVariant: ['tabular-nums'] }}>{count}</Text>
          {collapsible ? <View style={{ flex: 1, alignItems: 'flex-end' }}>
            <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textMuted} />
          </View> : null}
        </Pressable>
        {action}
      </View>
      {open && hint ? <Text style={{ color: colors.textMuted, fontSize: typeScale.small, lineHeight: 18 }}>{hint}</Text> : null}
      {open ? children : null}
    </View>
  );
}

export default function NodeTasksSection({ cfg, alias, embedded = false, isActive, onJumpToTask }: { cfg: HubConfig; alias: string; embedded?: boolean; isActive?: boolean; onJumpToTask?: (taskId: string) => void }) {
  const swrKey = nodeTasksSwrKey(cfg, alias);
  const [state, setState] = useState<Load>(() => {
    const cached = peekNodeTasks(swrKey);
    return cached ? { kind: 'ready', groups: cached.groups, fetchedAt: cached.fetchedAt } : { kind: 'loading' };
  });
  const latest = useRef(0);
  const [refreshing, setRefreshing] = useState(false);
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(t => t + 1)), []);

  useEffect(() => {
    const cached = peekNodeTasks(swrKey);
    setState(cached ? { kind: 'ready', groups: cached.groups, fetchedAt: cached.fetchedAt } : { kind: 'loading' });
    setRefreshing(false);
    return () => { latest.current++; };
  }, [swrKey]);

  const load = useCallback(async () => {
    const seq = ++latest.current;
    try {
      const data = await fetchTasks(cfg, { to_name: alias, limit: LIMIT });
      if (latest.current !== seq) return;
      const groups = groupNodeTasks(data.tasks, alias);
      const fetchedAt = Date.now();
      rememberNodeTasks(swrKey, groups, fetchedAt);
      setState({ kind: 'ready', groups, fetchedAt });
    } catch (error) {
      // 拉取失败保留上一份分组(和节点页其余区块同一策略),只把错误写在旁边。
      if (latest.current !== seq) return;
      setState(prev => ({ kind: 'error', message: String((error as Error)?.message ?? error), groups: prev.kind === 'ready' ? prev.groups : prev.kind === 'error' ? prev.groups : undefined }));
    } finally {
      if (seq === latest.current) setRefreshing(false);
    }
  }, [cfg, alias, swrKey]);

  usePoll(load, POLL_MS, [load], isActive);

  const g = state.kind === 'loading' ? null : state.groups ?? null;
  const now = new Date();
  const split = g ? splitStale(g.running, now) : { active: [], stale: [] };
  const active = split.active.filter(hasStarted);
  const unconfirmed = split.active.filter(row => !hasStarted(row));
  const queued = g?.queue.filter(row => row.queue?.phase !== 'not_started') ?? [];
  const held = g?.queue.filter(row => row.queue?.phase === 'not_started') ?? [];
  const refresh = <Pressable onPress={() => { setRefreshing(true); void load(); }}
    accessibilityLabel="刷新任务" accessibilityRole="button" disabled={refreshing} hitSlop={4}
    style={({ pressed }) => ({ minWidth: 36, minHeight: 36, justifyContent: 'center', alignItems: 'center', opacity: pressed ? 0.6 : 1 })}>
    {refreshing ? <ActivityIndicator color={colors.accent} size="small" /> :
      <Ionicons name="refresh-outline" size={18} color={colors.textSecondary} />}
  </Pressable>;
  const rows = (items: (NodeTaskRow & { repeat?: number })[], kind: RowKind) => items.map((row, index) =>
    <TaskRow key={row.taskId} row={row} index={index} kind={kind} now={now} onJumpToTask={onJumpToTask} />);
  const empty = (text: string) => <Text style={{ color: colors.textMuted, fontSize: typeScale.body, paddingVertical: spacing.xs }}>{text}</Text>;

  return (
    <View style={{ paddingTop: embedded ? 0 : spacing.xl }}>
      {state.kind === 'loading' ? (
        <View style={{ backgroundColor: colors.card, borderRadius: radius.surface, padding: spacing.lg, flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <ActivityIndicator color={colors.textMuted} />
          <Text style={{ color: colors.textMuted, fontSize: typeScale.body }}>正在读取这个节点的任务…</Text>
        </View>
      ) : null}
      {state.kind === 'error' ? (
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={{ flex: 1, color: colors.failed, fontSize: typeScale.small }}>读取失败 · {state.message}{state.groups ? '（以下是上次的结果）' : ''}</Text>
          {!g ? refresh : null}
        </View>
      ) : null}
      {g ? (
        <View style={{ gap: spacing.md }}>
          {active.length ? <Group title="进行中" count={active.length} tone={colors.running} action={refresh}>
            {rows(active, 'running')}
          </Group> : null}
          {queued.length ? <Group title="排队中" count={queued.length} tone={colors.accent} action={!active.length && refresh}>
            {rows(queued, 'queue')}
          </Group> : null}
          {unconfirmed.length ? <Group title="等待开工确认" count={unconfirmed.length} action={!active.length && !queued.length && refresh}>
            {rows(unconfirmed, 'waiting')}
          </Group> : null}
          {held.length ? <Group title="未开工 · 待处理" count={held.length} tone={colors.blocked} action={!active.length && !queued.length && !unconfirmed.length && refresh}>
            {rows(held, 'held')}
          </Group> : null}
          {!active.length && !queued.length && !unconfirmed.length && !held.length ?
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ color: colors.textMuted, fontSize: typeScale.small }} testID="node-tasks-idle">{split.stale.length ? '近一天没有新进度' : '当前没有进行中的任务'}</Text>
              {refresh}
            </View> : null}
          {split.stale.length ? <Group title="长时间无更新" count={split.stale.length} collapsible defaultOpen={false} quiet
            hint="超过一天没有新进度，执行状态待核实。">
            {rows(split.stale, 'stale')}
          </Group> : null}
          <Group title="最近完成" count={g.recent.length} collapsible>
            {g.recent.length ? rows(collapseRepeats(g.recent), 'done') : empty('最近没有结束的任务')}
          </Group>
          {g.selfOpen.length ? <Group title="定时提醒" count={g.selfOpen.length} collapsible defaultOpen={false} quiet
            hint="节点给自己发的提醒，单独列出，不计入进行中的任务。">
            {rows(g.selfOpen.slice(0, 20), 'self')}
            {g.selfOpen.length > 20 ? empty('还有 ' + (g.selfOpen.length - 20) + ' 条更早的') : null}
          </Group> : null}
        </View>
      ) : null}
    </View>
  );
}
