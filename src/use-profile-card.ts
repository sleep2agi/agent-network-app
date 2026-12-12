// 个人名片的取数与栈管理（#6140）。
//
// 用法（任一页面）：
//   const card = useProfileCard(hub);              // hub: Pick<HubConfig,'serverUrl'|'token'|'networkId'>
//   <Pressable onPress={() => card.open(alias, nodeId)}><AliasAvatar …/></Pressable>
//   <ProfileCardModal view={card.view} actions={card.actions} visible={card.visible} />
//
// 设计要点：
// - **上级跳转用栈**：点上级蓝链 → push 上级名片；关闭时回到上一张，而不是直接关掉整个浮层。
// - **404 / 老 Hub 不报错**：取不到就渲染基础名片（degraded），与 #6140 的降级要求一致。
// - **同一节点不重复请求**：栈内按 key 复用最近一次的视图，快速来回点不会打满 Hub。
import { useCallback, useMemo, useRef, useState } from 'react';
import type { HubConfig } from './api';
import { fetchProfileCard, resultToView } from './profile-card-api';
import type { ProfileCardView, ProfileSupervisor } from './profile-card-model';
import type { ProfileCardActions } from './ProfileCard';

type HubSlice = Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>;

export type ProfileCardStackEntry = { key: string; alias: string; nodeId?: string };

export interface UseProfileCard {
  visible: boolean;
  view: ProfileCardView | null;
  loading: boolean;
  stack: ProfileCardStackEntry[];
  /** 打开某个节点的名片（alias 必填，nodeId 有就用 nodeId 查）。 */
  open: (alias: string, nodeId?: string) => void;
  close: () => void;
  /** 上级蓝链：push 一张上级名片。 */
  openSupervisor: (sup: ProfileSupervisor) => void;
  actions: ProfileCardActions;
}

export function profileCardKey(alias: string, nodeId?: string): string {
  return (nodeId && nodeId.trim()) || (alias ?? '').trim();
}

export function useProfileCard(
  hub: HubSlice,
  handlers: { onMessage?: (alias: string) => void; onOpenRules?: (alias: string) => void } = {},
): UseProfileCard {
  const [stack, setStack] = useState<ProfileCardStackEntry[]>([]);
  const [views, setViews] = useState<Record<string, ProfileCardView>>({});
  const [loading, setLoading] = useState(false);
  const cache = useRef<Record<string, ProfileCardView>>({});
  const reqSeq = useRef(0);

  const top = stack.length ? stack[stack.length - 1] : null;

  const load = useCallback(
    async (entry: ProfileCardStackEntry) => {
      if (cache.current[entry.key]) {
        setViews((v) => ({ ...v, [entry.key]: cache.current[entry.key] }));
        return;
      }
      const seq = ++reqSeq.current;
      setLoading(true);
      const result = await fetchProfileCard(hub, entry.nodeId || entry.alias);
      // 只有最后一次请求能落地（快速连点/上级跳转时避免旧响应覆盖新名片）
      if (seq !== reqSeq.current) return;
      const view = resultToView(result, entry.alias);
      cache.current[entry.key] = view;
      setViews((v) => ({ ...v, [entry.key]: view }));
      setLoading(false);
    },
    [hub],
  );

  const open = useCallback(
    (alias: string, nodeId?: string) => {
      const key = profileCardKey(alias, nodeId);
      const entry = { key, alias, nodeId };
      setStack([entry]);
      void load(entry);
    },
    [load],
  );

  const openSupervisor = useCallback(
    (sup: ProfileSupervisor) => {
      const alias = sup.alias || sup.label;
      const nodeId = sup.nodeId;
      if (!alias && !nodeId) return;
      const key = profileCardKey(alias, nodeId);
      const entry = { key, alias, nodeId };
      setStack((s) => [...s, entry]);
      void load(entry);
    },
    [load],
  );

  const close = useCallback(() => {
    setStack((s) => s.slice(0, -1));
  }, []);

  const view = top ? views[top.key] ?? null : null;

  const actions = useMemo<ProfileCardActions>(
    () => ({
      onClose: close,
      onOpenSupervisor: openSupervisor,
      onMessage: handlers.onMessage,
      onOpenRules: handlers.onOpenRules,
    }),
    [close, handlers.onMessage, handlers.onOpenRules, openSupervisor],
  );

  return {
    visible: stack.length > 0,
    view,
    loading,
    stack,
    open,
    close,
    openSupervisor,
    actions,
  };
}
