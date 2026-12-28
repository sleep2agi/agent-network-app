import { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from './ui-text';
import { colors, radius } from './theme';
import { fetchScopedStatus, replaceQueuedDelivery, type HubConfig } from './api';
import { appFetch } from './app-fetch';
import { idleRecipients, type Recipient } from './task-queue-receipt';
import { unfinished, type TreeRow, type TreeState } from './command-task-tree';

type Action = 'tree' | 'recall' | 'retry' | 'transfer';
type Selection = { action: Action; row: TreeRow; target?: Recipient };
async function recall(cfg: HubConfig, id: string, whole: boolean, zh: boolean) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 12000);
  try {
    const path = `/api/tasks/${encodeURIComponent(id)}/${whole ? 'tree/' : ''}recall`;
    const res = await appFetch(cfg.serverUrl.replace(/\/+$/, '') + path, { method: 'POST', signal: abort.signal,
      timeoutMs: 12000, redirect: 'error', headers: { Authorization: `Bearer ${cfg.token}` } });
    const d = await res.json().catch(() => null);
    if ([401,403].includes(res.status)) return 'forbidden';
    if (res.status === 409 || d?.error === 'task_not_found') return 'changed';
    if ([404,405,501].includes(res.status)) return 'unsupported';
    if (!res.ok || d?.ok !== true) return 'unverified';
    if (!whole) return d.already_recalled ? 'already' : 'recalled';
    if (d.root_task_id !== id || ![d.recalled,d.already_recalled,d.skipped_terminal].every(Array.isArray)) return 'unverified';
    const [a,b,c] = [d.recalled.length,d.already_recalled.length,d.skipped_terminal.length];
    return { summary: (zh ? `本次撤回 ${a} · 此前已撤 ${b} · 跳过终态 ${c}` : `Recalled ${a} · Already recalled ${b} · Skipped terminal ${c}`)
      + (d.truncated ? (zh ? ' · 仅部分任务' : ' · Partial result') : '') };
  } finally { clearTimeout(timer); }
}

export function useTreeActions(cfg: HubConfig, p: typeof colors, zh: boolean, scope: object,
  refresh: () => Promise<TreeState>, tree?: Extract<TreeState,{kind:'ready'}>) {
  const [choice, choose] = useState<Selection>();
  const [targets, list] = useState<Recipient[]>([]);
  const [message, tell] = useState('');
  const [busy, wait] = useState(false);
  const generation = useRef(0), lock = useRef(false);
  const used = useRef(new Set<string>());
  useEffect(() => {
    choose(undefined); tell(''); wait(false); lock.current = false; used.current.clear();
    return () => { generation.current++; };
  }, [scope]);
  const text = { tree: zh ? '撤回未完成任务' : 'Recall unfinished tasks', recall: zh ? '撤回' : 'Recall',
    retry: zh ? '重试' : 'Retry', transfer: zh ? '转交' : 'Transfer',
    changed: zh ? '任务已变化，请核对最新进度' : 'Task changed. Check progress.',
    unverified: zh ? '结果待核实，请勿重复操作' : 'Outcome unknown. Verify before repeating.',
    unsupported: zh ? '此 Hub 不支持该操作' : 'Unsupported by this Hub',
    forbidden: zh ? '无权操作此任务' : 'Permission denied', already: zh ? '此前已撤回' : 'Already recalled',
    recalled: zh ? '已撤回' : 'Recalled', transferred: zh ? '已转交' : 'Transferred', requeued: zh ? '已重新排队' : 'Requeued' };
  async function start(action: Action, row: TreeRow) {
    if (lock.current) return;
    tell(''); choose(undefined);
    if (action !== 'transfer') return choose({action,row});
    const gen = generation.current;
    lock.current = true; wait(true);
    try {
      const { sessions } = await fetchScopedStatus(cfg, {includeNodeId:true});
      if (gen !== generation.current) return;
      const next = idleRecipients(sessions, cfg.networkId ?? '', {node_id:row.node, alias:row.alias});
      if (!next.length) return tell(zh ? '本网暂无可转交的空闲节点' : 'No idle recipients in this network');
      list(next); choose({action,row});
    } catch { if (gen === generation.current) tell(zh ? '无法读取节点' : 'Cannot load nodes'); }
    finally { if (gen === generation.current) { lock.current = false; wait(false); } }
  }
  async function confirm({action,row,target}: Selection) {
    if (lock.current || (action === 'transfer' && !target)) return;
    const gen = generation.current;
    lock.current = true; wait(true); choose(undefined);
    try {
      const latest = await refresh();
      if (gen !== generation.current) return;
      const current = latest.kind === 'ready' && latest.rows.find(r => r.id === row.id);
      if (!current || current.node !== row.node || (action === 'tree' ? latest.kind !== 'ready' || !latest.rows.some(unfinished)
          : !row[action] || current[action] !== row[action])) return tell(text.changed);
      const revision = action === 'retry' || action === 'transfer' ? current[action] : undefined;
      if (revision && used.current.has(revision)) return tell(text.changed);
      if (revision) used.current.add(revision);
      const result = revision ? await replaceQueuedDelivery(cfg,row.id,revision,target?.node_id)
        : await recall(cfg,row.id,action === 'tree',zh);
      if (gen === generation.current) tell(typeof result === 'string' ? text[result] : result.summary);
    } catch { if (gen === generation.current) tell(text.unverified); }
    finally {
      if (gen === generation.current) { lock.current = false; wait(false); void refresh(); }
    }
  }
  const button = (id: string, label: string, onPress: () => void) => <Pressable key={id} testID={`tree-${id}`}
    accessibilityRole="button" disabled={busy} onPress={onPress} style={{ minWidth:44, minHeight:44, justifyContent:'center',
      alignItems:'center', maxWidth:'100%', paddingHorizontal:10, borderRadius:radius.control, backgroundColor:p.subtleFill }}>
    <Text style={{color:p.text,fontWeight:'600'}}>{label}</Text></Pressable>;
  const controls = (row: TreeRow) => {
    const actions: Action[] = [];
    if (!row.depth && tree?.rows.some(unfinished)) actions.push('tree');
    if (row.depth && row.recall) actions.push('recall');
    if (row.depth && row.retry && !used.current.has(row.retry)) actions.push('retry');
    if (row.depth && row.transfer && row.node && cfg.networkId && !used.current.has(row.transfer)) actions.push('transfer');
    if (!actions.length) return null;
    const picked = choice?.row.id === row.id && actions.includes(choice.action) ? choice : undefined;
    return <View style={{gap:6}}>{picked ? <>
      <Text style={{color:p.text}}>{picked.action === 'tree'
        ? (zh ? '仅撤回未完成的根任务和子任务，保留已回复产物。' : 'Recall only unfinished root and subtasks. Existing replies are kept.')
        : `${text[picked.action]} · ${row.alias} · ${row.id}${picked.target ? ` → ${picked.target.alias} (${picked.target.node_id})` : ''}`}</Text>
      {picked.action === 'transfer' && !picked.target ? targets.map(t => button(`target-${t.node_id}`,`${t.alias} · ${t.node_id}`,()=>choose({...picked,target:t})))
        : button('confirm', zh ? '确认操作' : 'Confirm action',()=>confirm(picked))}
      {button('cancel',zh ? '取消' : 'Cancel',()=>choose(undefined))}
    </> : <View style={{flexDirection:'row',flexWrap:'wrap',gap:6}}>
      {actions.map(a=>button(`${a}-${row.id}`,text[a],()=>start(a,row)))}
    </View>}</View>;
  };
  return { controls, message: busy ? (zh ? '正在核实…' : 'Checking…') : message };
}
