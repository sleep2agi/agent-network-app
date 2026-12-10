import { AppSwitch } from './AppSwitch';
// 节点页「定时任务」分区:这个节点要执行的计划 —— Hub 计划 + 节点计划(RFC-036),按 node_id 认执行节点。
// 取数与定时任务页同一套接口(scheduled-tasks / status 的 external_schedules / runs?limit=1),
// 行怎么画、开关能不能按在 node-schedules.ts(纯函数,node-schedules.test.ts 测)。
// 点一行 Hub 计划 → 就地打开定时任务编辑器(ScheduleEditor,与定时任务页同一个;改内容 / 频率 / 暂停 / 立即执行 /
// 复制 / 取消计划 + 最近执行),不切页面;保存后列表就地刷新。节点计划(crontab 等)没有这些字段,仍去定时任务页。
// 「＋ 新建」在节点页的分区标题上,由 NodeDetailScreen 画,经 createSeq 打开预填了这个节点的编辑器。
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet,  View } from 'react-native';
import { Text } from './ui-text';
import {
  SCHEDULE_PURGE_CAPABILITY,
  cancelScheduledTask,
  createExternalScheduleEdit,
  fetchHubHealthCapabilities,
  purgeScheduledTask,
  fetchExternalScheduleEdits,
  fetchExternalSchedules,
  fetchScheduledRuns,
  fetchScheduledTasks,
  fetchTaskDetail,
  selectOpenIntents,
  setScheduledTaskStatus,
  type HubConfig,
  type HubExternalScheduleEditIntent,
  type HubNodeExternalSchedules,
  type HubScheduledRun,
  type HubScheduledTask,
  type HubTask,
} from './api';
import { editIntentErrorText } from './ScheduledTasksScreen';
import ScheduleEditor, { DeleteScheduleModal } from './ScheduleEditor';
import { Ionicons } from './icons';
import { afterEditorSaved, createEditorFor, editorPropsOf, nodeRowClick, type ScheduleEditorState } from './schedule-editor-model';
import { runIsOpen } from './schedule-run-result';
import { NODE_SCHEDULES_EMPTY, externalSchedulesForNode, hubSchedulesForNode, lastRunKey, nodeScheduleRows, type NodeScheduleRow, type ScheduleOpenRequest } from './node-schedules';
import type { StatusTone } from './scheduled-view-model';
import { colors, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import { usePoll } from './usePoll';
import { buttonStyle, buttonTextStyle } from './elevation';
import { nodeSchedulesSwrKey, peekNodeSchedules, rememberNodeSchedules } from './tool-rail-swr';

const POLL_MS = 10_000;

const DEVICE_TIMEZONE = (() => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; }
})();

const toneColor = (tone: StatusTone) =>
  tone === 'running' ? colors.running : tone === 'blocked' ? colors.blocked : tone === 'failed' ? colors.failed : colors.textMuted;

type Load =
  | { kind: 'loading' }
  | { kind: 'ready' }
  | { kind: 'error'; message: string; stale: boolean };

type LastRun = { key: string; run: HubScheduledRun | null; task?: HubTask | null };

export default function NodeSchedulesSection({ cfg, nodeId, editable, createSeq = 0, onOpenNodePlan, emptyCreate = true, isActive }: {
  cfg: HubConfig;
  /** 权威 node_id(nodes 行,没有再用会话上报的);null = 这个节点不能当执行节点。 */
  nodeId: string | null;
  /** 能就地编辑(点行开编辑器、画「新建」)。独立聊天窗口里为 false:行不可点。 */
  editable: boolean;
  /** 分区标题上的「＋ 新建」每按一次加一(> 0 才打开):打开预填了这个节点的新建编辑器。 */
  createSeq?: number;
  /** 点一行节点计划:去定时任务页的「节点计划」落在那一条(那里能改托管 cron)。 */
  onOpenNodePlan?: (request: ScheduleOpenRequest) => void;
  /** 空态里画「新建」按钮。外面标题上已经有「＋ 新建」时传 false,别一屏两个新建(admin 2026-11-19 截图)。 */
  emptyCreate?: boolean;
  /** ChatToolRail 保活隐藏时传 false，暂停后台轮询避免空转。 */
  isActive?: boolean;
}) {
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(t => t + 1)), []);
  const swrKey = nodeId ? nodeSchedulesSwrKey(cfg, nodeId) : '';
  const initialSnap = swrKey ? peekNodeSchedules(swrKey) : null;
  const [state, setState] = useState<Load>(() => (initialSnap || !nodeId ? { kind: 'ready' } : { kind: 'loading' }));
  const [hub, setHub] = useState<HubScheduledTask[]>(() => initialSnap?.hub ?? []);
  const [external, setExternal] = useState<HubNodeExternalSchedules[]>(() => initialSnap?.external ?? []);
  const [lastRuns, setLastRuns] = useState<Record<string, LastRun>>(() => initialSnap?.lastRuns ?? {});
  const [openIntents, setOpenIntents] = useState<Record<string, HubExternalScheduleEditIntent>>(() => initialSnap?.openIntents ?? {});
  const [ownerDenied, setOwnerDenied] = useState(() => initialSnap?.ownerDenied ?? false);
  // 本页刚提交、Hub 已受理的意向(键 `${node_id}:${schedule_id}`)。commhub-server 0.9.0-preview.61 的意向记录
  // 把 INTEGER 时间列过 parseHubTimestamp(只认字符串)⇒ expires_at 恒为 null,selectOpenIntents 认不出在途;
  // 在节点快照变到要的值(或 revision 变了)之前,按这里的记录画成在途。
  const [submitted, setSubmitted] = useState<Record<string, { intent: HubExternalScheduleEditIntent; revision: number }>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  // 读成功过一次:之后失败保留上一份结果、只在旁边说错误(与节点页其余区块同一策略)。
  const loadedRef = useRef(!!initialSnap);
  // 就地编辑器:开着的是哪一条(打开那一刻的行,不跟 10 秒轮询换)。
  const [editor, setEditor] = useState<ScheduleEditorState | null>(null);
  // 删除(真删):Hub /health 报了 scheduled_task_purge 才出现垃圾桶;旧 Hub 不显示,不猜。
  const [purgeSupported, setPurgeSupported] = useState(false);
  useEffect(() => {
    let alive = true;
    void fetchHubHealthCapabilities(cfg).then(caps => { if (alive) setPurgeSupported(caps.includes(SCHEDULE_PURGE_CAPABILITY)); });
    return () => { alive = false; };
  }, [cfg]);
  const [deleteAsk, setDeleteAsk] = useState<{ row: NodeScheduleRow; name: string; running: boolean } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const lastRunsRef = useRef(lastRuns);
  lastRunsRef.current = lastRuns;
  const hubRef = useRef(hub);
  hubRef.current = hub;
  const externalRef = useRef(external);
  externalRef.current = external;
  const openIntentsRef = useRef(openIntents);
  openIntentsRef.current = openIntents;
  const ownerDeniedRef = useRef(ownerDenied);
  ownerDeniedRef.current = ownerDenied;

  // 最近一次执行:计划被执行过(lastRunKey 变了)或上次读到的还没结束才重读;没结束的顺带读任务分出「执行中」。
  const refreshLastRuns = useCallback(async (rows: HubScheduledTask[]) => {
    const due = rows.filter(row => {
      const seen = lastRunsRef.current[row.schedule_id];
      return !seen || seen.key !== lastRunKey(row) || (seen.run && runIsOpen(seen.run));
    });
    if (!due.length) return;
    const fetched = await Promise.all(due.map(async (row): Promise<[string, LastRun] | null> => {
      try {
        const run = (await fetchScheduledRuns(cfg, row.schedule_id, 1)).runs?.[0] ?? null;
        const task = run && runIsOpen(run) ? await fetchTaskDetail(cfg, run.task_id!).catch(() => null) : null;
        return [row.schedule_id, { key: lastRunKey(row), run, task }];
      } catch {
        return null; // 读不到就先不画上次结果,下一轮再试
      }
    }));
    setLastRuns(prev => {
      const next = { ...prev };
      for (const hit of fetched) if (hit) next[hit[0]] = hit[1];
      if (swrKey) {
        rememberNodeSchedules(swrKey, {
          hub: hubRef.current,
          external: externalRef.current,
          lastRuns: next,
          openIntents: openIntentsRef.current,
          ownerDenied: ownerDeniedRef.current,
        });
      }
      return next;
    });
  }, [cfg, swrKey]);

  const load = useCallback(async () => {
    if (!nodeId) { setState({ kind: 'ready' }); return; }
    try {
      const [scheduleData, externalRows] = await Promise.all([fetchScheduledTasks(cfg), fetchExternalSchedules(cfg)]);
      const mine = hubSchedulesForNode(scheduleData.schedules || [], nodeId);
      setHub(mine);
      setExternal(externalRows);
      setState({ kind: 'ready' });
      loadedRef.current = true;
      let nextOpenIntents = openIntentsRef.current;
      let nextOwnerDenied = ownerDeniedRef.current;
      // 只有带托管条目时才读意向记录(与定时任务页相同);403 = 不是节点 owner,开关提前置灰说明。
      const ext = externalSchedulesForNode(externalRows, nodeId);
      if (ext?.schedules.some(x => x.editable === true)) {
        try {
          nextOpenIntents = selectOpenIntents((await fetchExternalScheduleEdits(cfg, nodeId)).edits || [], Date.now());
          nextOwnerDenied = false;
          setOpenIntents(nextOpenIntents);
          setOwnerDenied(false);
        } catch (e) {
          if (/\bHTTP 403\b/.test(String((e as Error)?.message ?? e))) {
            nextOwnerDenied = true;
            setOwnerDenied(true);
          }
        }
      }
      if (swrKey) {
        rememberNodeSchedules(swrKey, {
          hub: mine,
          external: externalRows,
          lastRuns: lastRunsRef.current,
          openIntents: nextOpenIntents,
          ownerDenied: nextOwnerDenied,
        });
      }
      void refreshLastRuns(mine);
    } catch (e) {
      setState({ kind: 'error', message: e instanceof Error ? e.message : String(e), stale: loadedRef.current });
    }
  }, [cfg, nodeId, swrKey, refreshLastRuns]);

  useEffect(() => {
    const snap = swrKey ? peekNodeSchedules(swrKey) : null;
    loadedRef.current = !!snap;
    setState(snap || !nodeId ? { kind: 'ready' } : { kind: 'loading' });
    setHub(snap?.hub ?? []);
    setExternal(snap?.external ?? []);
    setLastRuns(snap?.lastRuns ?? {});
    setOpenIntents(snap?.openIntents ?? {});
    setOwnerDenied(snap?.ownerDenied ?? false);
    setEditor(null);
  }, [swrKey, nodeId]);
  // 分区标题上的「＋ 新建」(NodeDetailScreen 画):执行节点预填为这个节点。
  // 只认挂载之后的新按动:切走再切回来(分区重新挂载)不会把上一次的「新建」再打开一遍。
  const seenCreateSeq = useRef(createSeq);
  useEffect(() => {
    if (createSeq === seenCreateSeq.current) return;
    seenCreateSeq.current = createSeq;
    if (nodeId && editable) setEditor(createEditorFor(nodeId));
  }, [createSeq]); // eslint-disable-line react-hooks/exhaustive-deps
  const openCreate = editable && nodeId ? () => setEditor(createEditorFor(nodeId)) : undefined;
  const openRow = (row: NodeScheduleRow) => {
    if (!nodeId) return;
    const click = nodeRowClick(row, hub, nodeId, Date.now());
    if (click.kind === 'editor') setEditor(click.state);
    else if (click.kind === 'navigate') onOpenNodePlan?.(click.request);
  };
  const rowOpenable = (row: NodeScheduleRow) => editable && (row.source === 'hub' || !!onOpenNodePlan);
  usePoll(load, POLL_MS, [load], isActive);

  const toggle = async (row: NodeScheduleRow) => {
    if (!nodeId) return;
    setBusyKey(row.key); setActionError('');
    try {
      if (row.source === 'hub') {
        const target = hub.find(x => x.schedule_id === row.scheduleId);
        if (target) await setScheduledTaskStatus(cfg, target, target.status === 'active' ? 'paused' : 'active');
      } else {
        const sch = externalSchedulesForNode(external, nodeId)?.schedules.find(x => x.id === row.scheduleId);
        if (sch && typeof sch.revision === 'number') {
          const { intent } = await createExternalScheduleEdit(cfg, nodeId, { schedule_id: sch.id, base_revision: sch.revision, patch: { enabled: !sch.enabled } });
          setSubmitted(prev => ({ ...prev, [`${nodeId}:${sch.id}`]: { intent, revision: sch.revision! } }));
        }
      }
    } catch (e) {
      setActionError(row.source === 'node' ? editIntentErrorText(e) : e instanceof Error ? e.message : String(e));
    } finally {
      setBusyKey(null);
      await load();
    }
  };

  const hubStatusOf = (row: NodeScheduleRow) => row.source === 'hub' ? hub.find(x => x.schedule_id === row.scheduleId)?.status ?? null : null;
  const rowDeletable = (row: NodeScheduleRow) => editable && purgeSupported && row.source === 'hub' && !!hubStatusOf(row);
  const askDelete = (row: NodeScheduleRow) => {
    const status = hubStatusOf(row);
    setActionError('');
    setDeleteAsk({ row, name: row.name, running: status === 'active' || status === 'paused' });
  };
  const confirmDelete = async () => {
    if (!deleteAsk) return;
    const { row, running } = deleteAsk;
    setDeleting(true); setActionError('');
    try {
      if (running) await cancelScheduledTask(cfg, row.scheduleId);
      await purgeScheduledTask(cfg, row.scheduleId);
      setHub(prev => prev.filter(x => x.schedule_id !== row.scheduleId));
      setDeleteAsk(null);
    } catch (e) {
      setActionError(`删除失败:${e instanceof Error ? e.message : String(e)}`);
      setDeleteAsk(null);
    } finally {
      setDeleting(false);
      await load();
    }
  };

  const editorView = editable ? (
    <ScheduleEditor
      cfg={cfg}
      visible={!!editor}
      {...editorPropsOf(editor)}
      onClose={() => setEditor(null)}
      onSaved={() => void afterEditorSaved(() => setEditor(null), load)}
      manage={{
        onCopy: row => setEditor({ kind: 'copy', row }),
        onChanged: () => void load(),
        onCancelled: () => void afterEditorSaved(() => setEditor(null), load),
      }}
    />
  ) : null;

  if (!nodeId) {
    return (
      <View style={[s.card, s.padded]} testID="node-schedules-no-id">
        <Text style={s.muted}>这个会话还没在服务器上登记，暂时不能挂定时任务。</Text>
      </View>
    );
  }
  if (state.kind === 'loading') {
    return (
      <View style={[s.card, s.padded, s.inline]} testID="node-schedules-loading">
        <ActivityIndicator color={colors.textMuted} />
        <Text style={s.muted}>正在读取这个节点的定时任务…</Text>
        {editorView}
      </View>
    );
  }

  const rows = nodeScheduleRows({ nodeId, hub, external, lastRuns, openIntents: withSubmitted(openIntents, submitted, externalSchedulesForNode(external, nodeId)), ownerDenied, nowMs: Date.now(), deviceTimezone: DEVICE_TIMEZONE });
  const failedFirstRead = state.kind === 'error' && !state.stale;
  return (
    <View style={{ gap: spacing.sm }}>
      {state.kind === 'error' ? (
        // admin 2026-11-21「右侧有点丑」:之前是裸红字 + 浮在外面的重试按钮,还把原始 path(/api/...、network_id)
        // 直接拼进了报错文案里(违反第一性原理②「说人话」)。改成和 CreateNodeWizardScreen 的 warnCard 同一套
        // 卡片样式(边框+圆角,不填满底色),文案也在 api.ts 里去掉了 path;重试按钮挪进卡片内,不再孤悬在外。
        <View style={s.errorCard} testID="node-schedules-error">
          <Text style={s.errorText}>读取失败:{state.message}{state.stale ? '(下面是上一次的结果)' : ''}</Text>
          <Pressable onPress={() => { setState({ kind: 'loading' }); void load(); }} hitSlop={8} accessibilityRole="button" testID="node-schedules-retry" style={s.retry}>
            <Text style={s.retryText}>重试</Text>
          </Pressable>
        </View>
      ) : null}
      {actionError ? <Text style={s.error} testID="node-schedules-action-error">{actionError}</Text> : null}
      {failedFirstRead ? null : rows.length === 0 ? (
        <View style={[s.card, s.empty]} testID="node-schedules-empty">
          <Text style={s.emptyTitle}>{NODE_SCHEDULES_EMPTY}</Text>
          {openCreate && emptyCreate ? (
            <Pressable onPress={openCreate} accessibilityRole="button" testID="node-schedules-empty-create" style={s.primary}>
              <Text style={s.primaryText}>新建</Text>
            </Pressable>
          ) : null}
        </View>
      ) : (
        <View style={s.card} testID="node-schedules-list">
          {rows.map((row, i) => (
            <ScheduleRow
              key={row.key}
              row={row}
              last={i === rows.length - 1}
              busy={busyKey === row.key}
              onOpen={rowOpenable(row) ? () => openRow(row) : undefined}
              onToggle={() => void toggle(row)}
              onDelete={rowDeletable(row) ? () => askDelete(row) : undefined}
              stopped={hubStatusOf(row) === 'cancelled' || hubStatusOf(row) === 'completed'}
            />
          ))}
        </View>
      )}
      {editorView}
      <DeleteScheduleModal value={deleteAsk ? { name: deleteAsk.name, running: deleteAsk.running } : null} busy={deleting} onClose={() => { if (!deleting) setDeleteAsk(null); }} onConfirm={() => void confirmDelete()} />
    </View>
  );
}

/** Hub 认得出的在途意向 + 本页刚提交、节点还没应用的(节点快照 revision 没变)。 */
function withSubmitted(
  open: Record<string, HubExternalScheduleEditIntent>,
  submitted: Record<string, { intent: HubExternalScheduleEditIntent; revision: number }>,
  snapshot: HubNodeExternalSchedules | null,
): Record<string, HubExternalScheduleEditIntent> {
  const out = { ...open };
  for (const [key, { intent, revision }] of Object.entries(submitted)) {
    const sch = snapshot?.schedules.find(x => `${snapshot.node_id}:${x.id}` === key);
    if (sch && sch.revision === revision && !out[key]) out[key] = intent;
  }
  return out;
}

function ScheduleRow({ row, last, busy, onOpen, onToggle, onDelete, stopped = false }: {
  row: NodeScheduleRow;
  last: boolean;
  busy: boolean;
  onOpen?: () => void;
  onToggle: () => void;
  /** 有 = 行尾多一个垃圾桶(Hub 计划 + 能改 + Hub 支持真删)。 */
  onDelete?: () => void;
  /** 已取消 / 已完成:开关永远是关且点不动,能删时就不画开关,只留垃圾桶。 */
  stopped?: boolean;
}) {
  const id = row.key.replace(/[^A-Za-z0-9_-]/g, '_');
  return (
    <View style={[s.row, !last && s.rowDivider]} testID={`node-schedule-row-${id}`}>
      <Pressable
        onPress={onOpen}
        disabled={!onOpen}
        accessibilityRole={onOpen ? 'button' : undefined}
        accessibilityLabel={`${row.sourceLabel},${row.name},${row.frequency}${row.last ? `,上次${row.last.label}` : ''}`}
        accessibilityHint={onOpen ? (row.source === 'hub' ? '打开编辑器:改内容和频率、暂停、立即执行,看最近执行' : '在定时任务页查看这条机器上的定时') : undefined}
        testID={`node-schedule-open-${id}`}
        style={(state: { pressed: boolean; hovered?: boolean }) => [s.rowMain, onOpen && (state.hovered || state.pressed) && { backgroundColor: colors.rowHover }]}
      >
        <Text style={s.name} numberOfLines={1} testID={`node-schedule-name-${id}`}>{row.name}</Text>
        {/* 来源标签放第二行行首:名字与标签各自一条竖线对齐(标签宽度随文字变,放名字前面会让名字错位)。 */}
        {/* 第二行放不下就折行,不截断:手机上频率被截成「每…」就什么都没说。 */}
        <View style={[s.line, s.wrap]}>
          <Text style={s.source} numberOfLines={1} testID={`node-schedule-source-${id}`}>{row.sourceLabel}</Text>
          <Text style={s.meta} numberOfLines={1} testID={`node-schedule-frequency-${id}`}>{row.frequency}</Text>
          <Text style={s.metaMuted} numberOfLines={1} testID={`node-schedule-next-${id}`}>{row.next}</Text>
          {row.last ? (
            <Text
              style={[s.pill, { color: toneColor(row.last.tone), backgroundColor: `${toneColor(row.last.tone)}1f` }]}
              numberOfLines={1}
              testID={`node-schedule-last-${id}`}
            >
              上次 {row.last.label}
            </Text>
          ) : null}
        </View>
        {row.toggle.hint ? <Text style={s.hint} numberOfLines={2} testID={`node-schedule-hint-${id}`}>{row.toggle.hint}</Text> : null}
      </Pressable>
      {onDelete ? (
        <Pressable
          onPress={onDelete}
          disabled={busy}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={`删除 ${row.name}`}
          testID={`node-schedule-delete-${id}`}
          style={(state: { pressed: boolean; hovered?: boolean }) => [s.deleteBtn, !stopped && s.deleteBtnBeforeToggle, (state.hovered || state.pressed) && { backgroundColor: colors.rowHover }]}
        >
          <Ionicons name="trash-outline" size={18} color={deleteIconColor(stopped)} />
        </Pressable>
      ) : null}
      {onDelete && stopped ? null : <View style={s.toggleWrap} testID={`node-schedule-toggle-${id}`}>
        <AppSwitch
          accessibilityLabel={row.toggle.value ? `暂停 ${row.name}` : `恢复 ${row.name}`}
          accessibilityHint={row.toggle.hint ?? undefined}
          value={row.toggle.value}
          disabled={row.toggle.disabled || busy}
          onValueChange={onToggle}

        />
      </View>}
    </View>
  );
}

/** 已停下的计划垃圾桶用次要色(主要动作);还在跑的用弱色,别抢开关的视线。 */
const deleteIconColor = (stopped: boolean) => (stopped ? colors.textSecondary : colors.textMuted);

// Rebuilt on theme change (colors are read at StyleSheet.create time).
const makeStyles = () => StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: radius.surface, overflow: 'hidden' },
  padded: { padding: spacing.lg },
  inline: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  muted: { color: colors.textMuted, fontSize: typeScale.body },
  error: { color: colors.failed, fontSize: typeScale.small },
  // 和 CreateNodeWizardScreen 的 warnCard 同一套样式:边框卡片,不是满版红底(这一条是「暂时读不到,下面是旧结果」,
  // 不是红色警报级别的失败)。
  errorCard: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, backgroundColor: colors.card, borderColor: colors.blocked, borderWidth: 1, borderRadius: radius.surface, padding: spacing.md },
  errorText: { flex: 1, color: colors.text, fontSize: typeScale.small, lineHeight: 18 },
  retry: { ...buttonStyle('secondary') },
  retryText: { ...buttonTextStyle('secondary') },
  empty: { alignItems: 'center', paddingVertical: spacing.xl * 1.5, paddingHorizontal: spacing.lg, gap: spacing.md },
  emptyTitle: { color: colors.textSecondary, fontSize: typeScale.body },
  primary: { ...buttonStyle('primary') },
  primaryText: { ...buttonTextStyle('primary') },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 64 },
  rowDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  rowMain: { flex: 1, minWidth: 0, gap: 4, paddingLeft: spacing.lg, paddingRight: spacing.sm, paddingVertical: 10 },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minWidth: 0 },
  wrap: { flexWrap: 'wrap', rowGap: 4 },
  source: { flexShrink: 0, color: colors.textSecondary, fontSize: typeScale.caption, backgroundColor: colors.subtleFill, borderRadius: radius.pill, paddingHorizontal: 6, paddingVertical: 1, overflow: 'hidden' },
  name: { color: colors.text, fontSize: typeScale.body, fontWeight: weight.strong },
  meta: { flexShrink: 1, color: colors.textSecondary, fontSize: typeScale.small },
  metaMuted: { flexShrink: 1, color: colors.textMuted, fontSize: typeScale.small },
  pill: { flexShrink: 0, fontSize: typeScale.caption, fontWeight: weight.medium, overflow: 'hidden', paddingHorizontal: 8, paddingVertical: 1, borderRadius: radius.pill },
  hint: { color: colors.textMuted, fontSize: typeScale.caption, lineHeight: 16 },
  toggleWrap: { paddingRight: spacing.lg, paddingLeft: spacing.xs, justifyContent: 'center' },
  deleteBtn: { width: 36, height: 36, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center', marginRight: spacing.md },
  deleteBtnBeforeToggle: { marginRight: 0 },
});
let s = makeStyles();
onThemeChange(() => { s = makeStyles(); });
