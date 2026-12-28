import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Pressable, View } from 'react-native';
import { useTreeActions } from './TreeActions';
import type { HubConfig } from './api';
import { useTranslation } from './i18n-react';
import { colors, radius } from './theme';
import { Text } from './ui-text';
import { treeReader, type TreeState } from './command-task-tree';
import { usePoll } from './usePoll';

const labels = new Map(Object.entries({
  sent: ['已下达', 'Sent'], queued: ['已排队', 'Queued'], created: ['已创建', 'Created'], delivered: ['已送达', 'Delivered'],
  acked: ['已接收', 'Accepted'], started: ['执行中', 'Running'], running: ['执行中', 'Running'],
  replied: ['已回复', 'Replied'], failed: ['失败', 'Failed'], cancelled: ['已取消', 'Cancelled'], expired: ['已过期', 'Expired'],
}));

type Props = { cfg: HubConfig; taskId: string; status?: string | null; palette?: typeof colors };

export function TaskTreeDrawer({ cfg, taskId, status, palette: p = colors }: Props) {
  const zh = useTranslation().language === 'zh';
  const label = (s?: string | null) => labels.get(s ?? '')?.[zh ? 0 : 1] ?? (zh ? '状态未知' : 'Unknown');
  const read = useMemo(() => treeReader(cfg, taskId), [cfg.serverUrl, cfg.token, cfg.networkId, cfg.profileId, cfg.username, taskId]);
  const [snapshot, set] = useState<{ read: typeof read; state: TreeState }>();
  const [expanded, expand] = useState<typeof read>();
  const open = expanded === read;
  const state = snapshot?.read === read ? snapshot.state : undefined;
  const tree = state?.kind === 'ready' ? state : undefined;
  const stopped = state?.kind === 'legacy' || state?.kind === 'hidden';
  const [active, foreground] = useState(!AppState.currentState || AppState.currentState === 'active');
  const seq = useRef(0);
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => foreground(s === 'active'));
    return () => { seq.current++; read.cancel(); sub.remove(); };
  }, [read]);
  async function update(fresh = false) {
    const ticket = ++seq.current;
    const next = await read(fresh);
    if (ticket === seq.current) set({read,state:next});
    return next;
  }
  usePoll(() => update(), 6000, [read, stopped, active], active && !stopped);
  const {controls, message} = useTreeActions(cfg,p,zh,read,()=>update(true),tree);

  const root = tree?.rows[0];
  const note = !state ? (zh ? '正在读取任务树…' : 'Loading task tree…')
    : state.kind === 'legacy' ? (zh ? '此 Hub 仅显示根任务' : 'This Hub shows only the root task')
    : state.kind === 'hidden' ? (zh ? '任务不存在或不可见' : 'Task not found or unavailable')
    : !tree ? (zh ? '暂时无法更新进度' : 'Progress temporarily unavailable')
    : !tree.total ? (zh ? '暂无子任务' : 'No subtasks yet')
    : `${zh ? '已结束的子任务' : 'Subtasks ended'}  ${tree.terminal}/${tree.total}`;
  const ink = { color: p.text };
  const badge = (s?: string | null) => <Text style={{ color: p.card, backgroundColor: p.text, paddingHorizontal: 8,
    paddingVertical: 3, borderRadius: radius.control, fontWeight: '600' }}>{label(s)}</Text>;
  const line = { flexDirection: 'row', alignItems: 'center', gap: 8 } as const;
  return <View testID="task-tree" style={{ gap: 8, borderRadius: radius.item, padding: 12, backgroundColor: p.card,
    borderColor: p.border, borderWidth: 1 }}>
    <View style={line}>
      <Text style={{ ...ink, flex: 1, fontWeight: '600' }} numberOfLines={2}>
        {zh ? '根任务' : 'Root task'}{root?.alias ? ` · ${root.alias}` : ''}
      </Text>
      {badge(root?.status ?? status)}
    </View>
    {!!root?.preview && <Text style={ink} numberOfLines={2}>{root.preview}</Text>}
    <Text style={ink}>{note}</Text>
    {!!message && <Text testID="tree-feedback" accessibilityLiveRegion="polite" style={ink}>{message}</Text>}
    {root && controls(root)}
    {tree?.truncated && <Text style={{ ...ink, fontWeight: '600' }}>{zh ? '仅显示部分任务，统计范围有限' : 'Partial tree · counts cover visible tasks only'}</Text>}
    {!!tree?.total && <>
      <View style={{ height: 4, backgroundColor: p.subtleFill }}>
        <View style={{ height: 4, width: `${100 * tree.terminal / tree.total}%`, backgroundColor: p.text }} />
      </View>
      <Pressable testID="tree-toggle" accessibilityRole="button" accessibilityState={{ expanded: open }}
        onPress={() => expand(open ? undefined : () => read)}
        style={{ ...line, minHeight: 44, minWidth: 44, justifyContent: 'center', backgroundColor: p.subtleFill, borderRadius: radius.control }}>
        <Text style={{ ...ink, fontWeight: '600' }}>{open ? (zh ? '收起任务树  −' : 'Hide task tree  −') : (zh ? '展开任务树  +' : 'Show task tree  +')}</Text>
      </Pressable>
      {open && tree.rows.slice(1).map(row => <View key={row.id} testID={`tree-depth-${row.depth}-${row.id}`}
        style={{ marginLeft: (row.depth - 1) * 12, borderLeftWidth: 2, borderColor: p.border, paddingLeft: 10, gap: 4 }}>
        <View style={line}>
          <Text style={{ ...ink, flex: 1, fontWeight: '600' }} numberOfLines={2}>L{row.depth} · {row.alias || '—'}</Text>
          {badge(row.status)}
        </View>
        {!!row.preview && <Text style={ink} numberOfLines={3}>{row.preview}</Text>}
        {controls(row)}
      </View>)}
    </>}
  </View>;
}
