// #5379 Phase 1 — 聊天排队气泡「对方正在忙 · 让它先做这条」一键置顶与状态机纯逻辑。
//
// 契约对齐 Hub `hub#4492`：
//   - `/api/tasks` 与 `/api/tasks/:id` 的排队任务 `queue` 对象携带只读字段：
//     `bumpable?: boolean`、`position?: "front" | "queued"`；
//   - 置顶接口：`POST /api/tasks/:task_id/front`（请求体 `{ client_request_id?: string }`）；
//   - 向后兼容 Hub <= 0.9.17：仅当服务端明确返回 `queue.bumpable === true`（或 `queue.position === 'front'`）
//     时才展示置顶入口/状态，旧 Hub（`bumpable === undefined`）100% 维持既有展示，绝不露出 404 坏按钮。

import type { HubTask } from './api';
import { isRecalledTask } from './message-recall';
import { isTerminalTaskStatus } from './chat-waiting-stage';
import { normalizeRemoteStageKind } from './reply-wake';

export type TaskQueueFrontPosition = 'front' | 'queued';

export interface TaskQueueFrontSnapshot {
  bumpable?: boolean;
  position?: TaskQueueFrontPosition;
}

export type QueueFrontFailureReason =
  | 'already_started'
  | 'not_queued'
  | 'permission_denied'
  | 'task_not_found'
  | 'unsupported'
  | 'failed';

export type QueueFrontRequestResult =
  | { ok: true; taskId: string; queuePosition: 'front'; already: boolean }
  | { ok: false; reason: QueueFrontFailureReason; message?: string };

export type QueueFrontViewState =
  | { mode: 'none' }
  | { mode: 'bumpable' }
  | { mode: 'front' };

const STARTED_STATUSES = new Set(['acked', 'running', 'in_progress', 'started']);
const stamped = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

function hasTaskAlreadyStarted(task: Pick<
  HubTask,
  'status' | 'started_at' | 'runtime_submitted_at' | 'consumed_at' | 'stage'
>): boolean {
  const status = (task.status ?? '').trim().toLowerCase();
  return STARTED_STATUSES.has(status)
    || stamped(task.started_at)
    || stamped(task.runtime_submitted_at)
    || stamped(task.consumed_at)
    || normalizeRemoteStageKind(task.stage) !== null;
}

/**
 * 推导单条聊天排队消息的 Phase 1 置顶展示状态：
 * - 已回复 / 终态 / 已撤回 / 已开始执行 ⇒ `{ mode: 'none' }`；
 * - 服务端 `queue.position === 'front'` 或已乐观置顶 ⇒ `{ mode: 'front' }`；
 * - 仅当服务端明确返回 `queue.bumpable === true` ⇒ `{ mode: 'bumpable' }`；
 * - 旧版 Hub（`bumpable === undefined`）⇒ `{ mode: 'none' }`（100% 保持原样）。
 */
export function readTaskQueueFront(
  task: Pick<
    HubTask,
    | 'task_id'
    | 'status'
    | 'started_at'
    | 'runtime_submitted_at'
    | 'consumed_at'
    | 'stage'
    | 'result'
    | 'reply'
    | 'queue'
    | 'meta_json'
  > & { meta?: Record<string, unknown> | null },
  optimisticFrontIds?: ReadonlySet<string>,
): QueueFrontViewState {
  if (stamped(task.result) || stamped(task.reply) || isTerminalTaskStatus(task.status) || isRecalledTask(task)) {
    return { mode: 'none' };
  }
  if (hasTaskAlreadyStarted(task)) {
    return { mode: 'none' };
  }
  const q = task.queue as TaskQueueFrontSnapshot | null | undefined;
  if (q?.position === 'front') {
    return { mode: 'front' };
  }
  if (task.task_id && optimisticFrontIds?.has(task.task_id)) {
    return { mode: 'front' };
  }
  if (q?.bumpable === true) {
    return { mode: 'bumpable' };
  }
  return { mode: 'none' };
}

/** 为同一 `task_id` 生成稳定幂等 `client_request_id`（重复点击/网络重试复用同一键）。 */
export function stableFrontClientRequestId(
  taskId: string,
  cache?: Map<string, string>,
): string {
  const cleanId = taskId.trim();
  const hit = cache?.get(cleanId);
  if (hit) return hit;
  const suffix = typeof globalThis.crypto?.randomUUID === 'function'
    ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)
    : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const key = `qfront_${cleanId}_${suffix}`;
  cache?.set(cleanId, key);
  return key;
}

/** 解析 `POST /api/tasks/:task_id/front` 响应。 */
export function parseBumpTaskToFrontResponse(
  status: number,
  body: unknown,
  fallbackTaskId: string,
): QueueFrontRequestResult {
  const obj = body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
  const msg = typeof obj?.message === 'string' && obj.message.trim() ? obj.message.trim() : undefined;
  const err = typeof obj?.error === 'string' ? obj.error.trim().toLowerCase() : '';

  if (status >= 200 && status < 300 && obj?.ok === true) {
    const taskId = typeof obj.task_id === 'string' && obj.task_id.trim() ? obj.task_id.trim() : fallbackTaskId;
    return {
      ok: true,
      taskId,
      queuePosition: 'front',
      already: obj.already === true,
    };
  }
  if (status === 409) {
    if (err === 'not_queued') return { ok: false, reason: 'not_queued', ...(msg ? { message: msg } : {}) };
    return { ok: false, reason: 'already_started', ...(msg ? { message: msg } : {}) };
  }
  if (status === 403 || err === 'permission_denied') {
    return { ok: false, reason: 'permission_denied', ...(msg ? { message: msg } : {}) };
  }
  if (status === 404) {
    if (err === 'task_not_found') return { ok: false, reason: 'task_not_found', ...(msg ? { message: msg } : {}) };
    return { ok: false, reason: 'unsupported' };
  }
  if (status === 405) {
    return { ok: false, reason: 'unsupported' };
  }
  return { ok: false, reason: 'failed', ...(msg ? { message: msg } : {}) };
}

/** 将置顶失败原因映射为双语 i18n 文案 key（零内部术语暴露）。 */
export function queueFrontFeedbackKey(reason: QueueFrontFailureReason):
  | 'chat.queueFront.alreadyStarted'
  | 'chat.queueFront.notQueued'
  | 'chat.queueFront.forbidden'
  | 'chat.queueFront.failed' {
  switch (reason) {
    case 'already_started':
      return 'chat.queueFront.alreadyStarted';
    case 'not_queued':
    case 'task_not_found':
      return 'chat.queueFront.notQueued';
    case 'permission_denied':
      return 'chat.queueFront.forbidden';
    default:
      return 'chat.queueFront.failed';
  }
}

/** 置顶成功 200 后，乐观更新消息列表里目标任务的 `queue` 状态为 `position: 'front'`。 */
export function applyTaskFrontToMessages<T extends HubTask>(messages: T[], taskId: string): T[] {
  let changed = false;
  const next = messages.map(m => {
    if (m.task_id !== taskId) return m;
    changed = true;
    return {
      ...m,
      queue: {
        ...(m.queue ?? {}),
        bumpable: false,
        position: 'front' as const,
      },
    };
  });
  return changed ? next : messages;
}

/** 409 `already_started` / `not_queued` 时平滑收起目标任务的置顶入口。 */
export function clearTaskBumpableInMessages<T extends HubTask>(messages: T[], taskId: string): T[] {
  let changed = false;
  const next = messages.map(m => {
    if (m.task_id !== taskId) return m;
    const q = m.queue as TaskQueueFrontSnapshot | null | undefined;
    if (!q?.bumpable) return m;
    changed = true;
    return {
      ...m,
      queue: {
        ...(m.queue ?? {}),
        bumpable: false,
      },
    };
  });
  return changed ? next : messages;
}
