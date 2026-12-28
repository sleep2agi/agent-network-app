import { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { fetchScopedStatus, type HubConfig } from './api';
import { commandFetch, commanderPath, type Choice } from './command-entry';
import { fetchAuthMe } from './user-admin-api';
import { canManageUsers } from './user-admin';
import { useTranslation } from './i18n-react';
import { Text } from './ui-text';
import type { colors } from './theme';

export function CommanderPicker({ cfg, palette: p, saved }: {
  cfg: HubConfig; palette: typeof colors; saved: (alias: string) => void;
}) {
  const zh = useTranslation().language === 'zh';
  const [nodes, setNodes] = useState<Choice[]>();
  const [selected, select] = useState<Choice>();
  const [state, set] = useState<'loading' | 'member' | 'ready' | 'saving' | 'error'>('loading');
  const lock = useRef(false);
  useEffect(() => {
    let active = true;
    void fetchAuthMe(cfg).then(async me => {
      if (!active) return;
      if (!canManageUsers(me, cfg.networkId)) return set('member');
      const { sessions } = await fetchScopedStatus(cfg, { includeNodeId: true });
      if (!active) return;
      setNodes(sessions.flatMap(s => s.node_id && s.network_id === cfg.networkId ? [{ id: s.node_id, name: s.alias }] : []));
      set('ready');
    }).catch(() => active && set('error'));
    return () => { active = false; };
  }, [cfg]);
  async function save() {
    if (!selected || lock.current) return;
    lock.current = true; set('saving');
    try {
      const { data, status } = await commandFetch(cfg, commanderPath(cfg.networkId!), { default_commander_node_id: selected.id });
      if (status === 403) return set('member');
      if (status !== 200 || !data?.ok || data.network_id !== cfg.networkId || data.default_commander_node_id !== selected.id) throw Error();
      saved(selected.name);
    } catch { set('error'); } finally { lock.current = false; }
  }
  const label = { member: zh ? '请联系网络管理员配置总控' : 'Ask a network admin to set a commander',
    ready: nodes?.length ? (zh ? '选择网络默认总控' : 'Choose network commander') : (zh ? '没有可选节点' : 'No eligible nodes'),
    loading: '…', saving: '…', error: zh ? '配置不可用，请检查权限或网络' : 'Check permissions or connection' };
  return <View><Text style={{ color: p.text }}>{label[state]}</Text>
    {state === 'ready' && nodes?.map(n => <Pressable accessibilityRole="button" key={n.id} onPress={() => select(n)}
      style={{ minHeight: 44, justifyContent: 'center' }}><Text style={{ color: p.text }}>{selected?.id === n.id ? '✓ ' : ''}{n.name} · {n.id}</Text></Pressable>)}
    {selected && state === 'ready' && <Pressable testID="command-save" accessibilityRole="button" onPress={save}
      style={{ minHeight: 44, justifyContent: 'center' }}><Text style={{ color: p.text }}>{zh ? '保存默认总控' : 'Save commander'} · {selected.name}</Text></Pressable>}
  </View>;
}
