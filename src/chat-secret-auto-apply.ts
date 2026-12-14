// #5675 PR-1 & PR-3 / #6230 D —— 聊天密钥卡片保存后自动生效（无自锁、严禁离线/空读数/轮询耗尽误当成功）。
//
// 流程：
//   1. 保存成功立刻标记 saved，绝不提前发唤醒消息；
//   2. 按权威 activation 回执分流：
//      - shadowed → 不重启、不唤醒，引导检查同名启动配置；
//      - hot_applied → 已实时生效，0 重启，唤醒 1 次；
//      - hot_pending_idle → 0 重启，等待节点明确回到在线空闲（isNodeBackOnlineIdle）后再标 applied 并唤醒 1 次；
//        若离线/空读数/轮询耗尽 → 进入 unconfirmed，绝不误当成功或提前唤醒；
//      - next_start / 老节点 → 尝试 restart_node；受理后必须明确观测到节点回到在线空闲（isNodeBackOnlineIdle）
//        才标 applied 并唤醒 1 次；若轮询耗尽仍未在线空闲 → 进入 unconfirmed，绝不误当成功；
//      - 明确不支持远程重启（manual / adopted 等）→ 显示手动重启指引，不提前唤醒。
import type { NodeLifecycleResult } from './api';
import { manualRestartCommand } from './node-restart-after-secret';
import type { SecretActivation } from './scoped-secrets';

export const SECRET_SHADOWED_COPY =
  '这个 Key 被节点启动环境里的同名设置覆盖了，在这里改不会生效；请到节点配置里删掉那一项';

export type ChatSecretApplyState =
  | 'idle'
  | 'applying'
  | 'waiting_idle'
  | 'restarting'
  | 'applied'
  | 'shadowed'
  | 'manual'
  | 'unconfirmed';

export interface NodeActivityProbe {
  status?: string | null;
  inFlightCount?: number | null;
}

export interface ChatSecretAutoApplyDeps {
  /** #5675 PR-3 — 节点回执中的 activation 状态（老节点/未升级为 next_start 或缺省）。 */
  activation?: SecretActivation | null;
  restartNode: () => Promise<NodeLifecycleResult>;
  readNodeStatus: () => Promise<NodeActivityProbe | null>;
  onState: (state: ChatSecretApplyState) => void;
  /** 仅在确认生效后调用，用来发唤醒消息（shadowed / manual / unconfirmed 时绝不调用）。 */
  onApplied?: () => void;
  signal: AbortSignal;
  pollMs?: number;
  maxBusyPolls?: number;
  restartSettleMs?: number;
  maxOnlinePolls?: number;
  onlinePollMs?: number;
}

const savedCardsMemory = new Set<string>();

function savedCardMemKey(scopeKey: string, nodeId: string, key: string, cardId?: string): string {
  return cardId ? `${scopeKey}|${nodeId}|${key}|${cardId}` : `${scopeKey}|${nodeId}|${key}`;
}

export function markChatSecretSavedLocally(scopeKey: string, nodeId: string, key: string, cardId?: string): void {
  if (!scopeKey || !nodeId || !key) return;
  savedCardsMemory.add(savedCardMemKey(scopeKey, nodeId, key, cardId));
}

export function isChatSecretSavedLocally(scopeKey: string, nodeId: string, key: string, cardId?: string): boolean {
  if (!scopeKey || !nodeId || !key) return false;
  return savedCardsMemory.has(savedCardMemKey(scopeKey, nodeId, key, cardId));
}

export function __resetChatSecretSavedMemoryForTest(): void {
  savedCardsMemory.clear();
}

export function isNodeBusyForRestart(probe: NodeActivityProbe | null): boolean {
  if (!probe) return false;
  if (typeof probe.inFlightCount === 'number' && probe.inFlightCount > 0) return true;
  return probe.status === 'working';
}

export function isNodeBackOnlineIdle(probe: NodeActivityProbe | null): boolean {
  if (!probe) return false;
  if (probe.status === 'offline' || probe.status === 'working') return false;
  if (typeof probe.inFlightCount === 'number' && probe.inFlightCount > 0) return false;
  return probe.status === 'idle' || probe.status === 'online';
}

export function chatSecretApplyText(state: ChatSecretApplyState, alias?: string): string {
  switch (state) {
    case 'applying':
      return '保存好了，节点空闲时自动生效';
    case 'waiting_idle':
      return '节点正在干活，做完这件事后自动生效';
    case 'restarting':
      return '保存好了，节点正在自动重载生效，稍后即可直接使用。';
    case 'applied':
      return '已自动生效，可以直接继续对话。';
    case 'shadowed':
      return SECRET_SHADOWED_COPY;
    case 'manual':
      return `保存好了。该节点不支持远程重启，请手动执行：${manualRestartCommand(alias)}`;
    case 'unconfirmed':
      return '保存结果待确认，尚未检测到节点回到在线空闲，请核对节点状态。';
    case 'idle':
      return '';
  }
}

/** #6230 B & D：精简气泡内已保存单条状态文案（不重复三次“保存”，严格对应真实回执）。 */
export function chatSecretCardStatusText(
  state: ChatSecretApplyState,
  activation?: SecretActivation | null,
  alias?: string,
): string {
  switch (state) {
    case 'applied':
      return activation === 'hot_applied' || activation === 'hot_pending_idle' ? '已生效' : '已生效';
    case 'waiting_idle':
      return activation === 'hot_pending_idle'
        ? '已保存，节点空闲后生效'
        : '节点正在忙碌，空闲后自动重启生效';
    case 'applying':
      return '已保存，正在触发节点生效…';
    case 'restarting':
      return '已保存，节点正在重启生效…';
    case 'shadowed':
      return '已保存，但同名启动配置覆盖了它，请检查节点配置。';
    case 'manual':
      return `已保存，需手动重启节点生效：${manualRestartCommand(alias)}`;
    case 'unconfirmed':
      return '保存结果待确认，请核对节点在线状态。';
    case 'idle':
      return '已保存';
  }
}

function waitAbortable(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  if (ms <= 0) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    const onAbort = () => { clearTimeout(timer); resolve(false); };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function finishAfterRestartAccepted(
  deps: ChatSecretAutoApplyDeps,
): Promise<'applied' | 'unconfirmed' | 'aborted'> {
  const {
    readNodeStatus,
    onState,
    onApplied,
    signal,
    restartSettleMs = 2500,
    maxOnlinePolls = 10,
    onlinePollMs = 2000,
  } = deps;
  onState('restarting');
  if (!(await waitAbortable(restartSettleMs, signal))) return 'aborted';
  let confirmedOnlineIdle = false;
  for (let i = 0; i < maxOnlinePolls; i++) {
    if (signal.aborted) return 'aborted';
    const probe = await readNodeStatus().catch(() => null);
    if (signal.aborted) return 'aborted';
    if (isNodeBackOnlineIdle(probe)) {
      confirmedOnlineIdle = true;
      break;
    }
    if (i + 1 < maxOnlinePolls && !(await waitAbortable(onlinePollMs, signal))) return 'aborted';
  }
  if (signal.aborted) return 'aborted';
  // #6230 D：离线、空读数或轮询耗尽绝不能误当成功或提前发唤醒消息！
  if (!confirmedOnlineIdle) {
    onState('unconfirmed');
    return 'unconfirmed';
  }
  onState('applied');
  onApplied?.();
  return 'applied';
}

export async function runChatSecretAutoApply(
  deps: ChatSecretAutoApplyDeps,
): Promise<'applied' | 'shadowed' | 'manual' | 'unconfirmed' | 'aborted'> {
  const {
    activation,
    restartNode,
    readNodeStatus,
    onState,
    onApplied,
    signal,
    pollMs = 3000,
    maxBusyPolls = 200,
  } = deps;

  if (signal.aborted) return 'aborted';

  // #5675 PR-3: shadowed -> outer env / config.json overrides this key; restarting will NOT help.
  if (activation === 'shadowed') {
    onState('shadowed');
    return 'shadowed';
  }

  // #5675 PR-3: hot_applied -> already live in node memory (and any owned resident child cycled).
  // No restart_node needed!
  if (activation === 'hot_applied') {
    onState('applied');
    onApplied?.();
    return 'applied';
  }

  // #5675 PR-3 / #6230 D: hot_pending_idle -> wait until node is CONFIRMED online & idle (isNodeBackOnlineIdle),
  // NEVER treating null / offline / exhausted polls as applied!
  if (activation === 'hot_pending_idle') {
    onState('waiting_idle');
    for (let i = 0; i < maxBusyPolls; i++) {
      if (!(await waitAbortable(pollMs, signal))) return 'aborted';
      const probe = await readNodeStatus().catch(() => null);
      if (signal.aborted) return 'aborted';
      if (!isNodeBackOnlineIdle(probe)) continue;
      onState('applied');
      onApplied?.();
      return 'applied';
    }
    if (signal.aborted) return 'aborted';
    onState('unconfirmed');
    return 'unconfirmed';
  }

  // Fallback (activation === 'next_start' or legacy node): PR-1 idle-restart flow.
  onState('applying');

  const first = await restartNode().catch(() => ({ ok: false as const, error: 'restart_failed' }));
  if (signal.aborted) return 'aborted';
  if (first.ok) {
    return finishAfterRestartAccepted(deps);
  }
  if (first.error !== 'node_busy_in_flight') {
    onState('manual');
    return 'manual';
  }

  onState('waiting_idle');
  for (let i = 0; i < maxBusyPolls; i++) {
    if (!(await waitAbortable(pollMs, signal))) return 'aborted';
    const probe = await readNodeStatus().catch(() => null);
    if (signal.aborted) return 'aborted';
    if (!isNodeBackOnlineIdle(probe)) continue;

    const retry = await restartNode().catch(() => ({ ok: false as const, error: 'restart_failed' }));
    if (signal.aborted) return 'aborted';
    if (retry.ok) {
      return finishAfterRestartAccepted(deps);
    }
    if (retry.error === 'node_busy_in_flight') {
      continue;
    }
    onState('manual');
    return 'manual';
  }

  if (signal.aborted) return 'aborted';
  onState('unconfirmed');
  return 'unconfirmed';
}
