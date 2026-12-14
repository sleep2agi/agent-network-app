// 个人名片的取数、锚点与栈管理（#6140）。
//
// 设计要点：
// - **上级跳转用栈**：点上级蓝链 → push 上级名片；返回 / Esc 逐级回退，点外部遮罩或跳转操作直接收起整张浮层。
// - **桌面 Popover 锚定**：记录首次触发头像的 anchorRect，上级链式跳转时保持同一锚点不乱跳。
// - **404 / 老 Hub 不报错**：取不到就渲染基础名片（degraded），与 #6140 的降级要求一致。
// - **同一节点不重复请求**：栈内按 key 复用最近一次的视图，快速来回点不会打满 Hub。
import { useCallback, useMemo, useRef, useState } from 'react';
import type { HubConfig } from './api';
import { fetchProfileCard, resultToView } from './profile-card-api';
import type { ProfileCardAnchorRect, ProfileCardView, ProfileSupervisor } from './profile-card-model';
import { requestProfileCardDepartment } from './profile-card-bus';
import type { ProfileCardActions } from './ProfileCard';

type HubSlice = Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>;

export type ProfileCardStackEntry = { key: string; alias: string; nodeId?: string };

export interface UseProfileCard {
  visible: boolean;
  view: ProfileCardView | null;
  loading: boolean;
  stack: ProfileCardStackEntry[];
  anchorRect: ProfileCardAnchorRect | null;
  /** 打开某个节点的名片（alias 必填，nodeId 有就用 nodeId 查，anchorRect 供桌面 Popover 贴头像定位）。 */
  open: (alias: string, nodeId?: string, anchorRect?: ProfileCardAnchorRect | null) => void;
  close: () => void;
  closeAll: () => void;
  /** 上级蓝链：push 一张上级名片。 */
  openSupervisor: (sup: ProfileSupervisor) => void;
  actions: ProfileCardActions;
}

export function profileCardKey(alias: string, nodeId?: string): string {
  return (nodeId && nodeId.trim()) || (alias ?? '').trim();
}

export function useProfileCard(
  hub: HubSlice,
  handlers: {
    onMessage?: (alias: string) => void;
    onOpenRules?: (alias: string) => void;
    onOpenDepartment?: (departmentId: string | undefined, departmentPath: string) => boolean;
  } = {},
): UseProfileCard {
  const [stack, setStack] = useState<ProfileCardStackEntry[]>([]);
  const [views, setViews] = useState<Record<string, ProfileCardView>>({});
  const [anchorRect, setAnchorRect] = useState<ProfileCardAnchorRect | null>(null);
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
    (alias: string, nodeId?: string, nextAnchorRect?: ProfileCardAnchorRect | null) => {
      const key = profileCardKey(alias, nodeId);
      const entry = { key, alias, nodeId };
      setAnchorRect(nextAnchorRect ?? null);
      setStack([entry]);
      void load(entry);
    },
    [load],
  );

  const openSupervisor = useCallback(
    (sup: ProfileSupervisor) => {
      const alias = sup.alias || sup.displayName || sup.label;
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
    setStack((s) => {
      const next = s.slice(0, -1);
      if (next.length === 0) setAnchorRect(null);
      return next;
    });
  }, []);

  const closeAll = useCallback(() => {
    setStack([]);
    setAnchorRect(null);
  }, []);

  const view = top ? views[top.key] ?? null : null;

  const handleMessage = useMemo(
    () => (handlers.onMessage
      ? (alias: string) => {
          closeAll();
          handlers.onMessage?.(alias);
        }
      : undefined),
    [closeAll, handlers.onMessage],
  );

  const handleOpenRules = useMemo(
    () => (handlers.onOpenRules
      ? (alias: string) => {
          closeAll();
          handlers.onOpenRules?.(alias);
        }
      : undefined),
    [closeAll, handlers.onOpenRules],
  );

  const handleOpenDepartment = useCallback(
    (departmentId: string | undefined, departmentPath: string): boolean => {
      const handled = handlers.onOpenDepartment
        ? handlers.onOpenDepartment(departmentId, departmentPath)
        : requestProfileCardDepartment(departmentId, departmentPath);
      if (handled) closeAll();
      return handled;
    },
    [closeAll, handlers.onOpenDepartment],
  );

  const actions = useMemo<ProfileCardActions>(
    () => ({
      onClose: close,
      onDismissAll: closeAll,
      onOpenSupervisor: openSupervisor,
      onOpenDepartment: handleOpenDepartment,
      onMessage: handleMessage,
      onOpenRules: handleOpenRules,
    }),
    [close, closeAll, handleMessage, handleOpenDepartment, handleOpenRules, openSupervisor],
  );

  return {
    visible: stack.length > 0,
    view,
    loading,
    stack,
    anchorRect,
    open,
    close,
    closeAll,
    openSupervisor,
    actions,
  };
}
