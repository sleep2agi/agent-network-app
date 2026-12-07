// #5998 / #6006 — 聊天等待态分阶段提示（已送达 → 正在启动 <AI>… → 思考 / 执行中… + 远程实时步骤）
//
// 关键口径（2026-12-06 / 2026-12-07 定版）：
//   1. 阶段判定以时间戳与远程实时 stage 优先，绝不依赖可能陈旧的 status；
//   2. 只要 `runtime_submitted_at` 已落盘（节点已完成冷启动并把本轮提交给 runtime），哪怕老 .238 节点尚未
//      回写 `consumed_at`，也立刻切为 `thinking` 并关闭「这类 AI 启动较慢，通常 10–30 秒」，彻底消灭「正在启动 8 分钟」；
//   3. 仅在真正冷启动阶段（`!runtime_submitted_at && !consumed_at` 且 `acked`/`running`/节点 `working` 或远程 `stage === 'starting'`）
//      显示「正在启动 <友好运行时名>…」及超 5 秒慢启动说明；
//   4. 合并 `task_stage` 与轮询快照时严格单调递增，并保留可选远程进展字段（`stage`/`detail`/`step_count`/`stage_updated_at`）。

import type { HubTask } from './api';
import { friendlySharedRuntimeName } from './hub-skills';
import {
  normalizeRemoteStageDetail,
  normalizeRemoteStageKind,
  normalizeRemoteStepCount,
  type RemoteTaskStageKind,
} from './reply-wake';

export type ChatWaitingStage = 'delivered' | 'starting' | 'thinking' | 'failed' | 'ended';

export interface ChatWaitingState {
  stage: ChatWaitingStage;
  runtimeName: string | null;
  showSlowHint: boolean;
  elapsedMs: number | null;
  remoteStage?: RemoteTaskStageKind | null;
  detail?: string | null;
  stepCount?: number | null;
  stageUpdatedAt?: string | null;
}

export interface TaskStagePatch {
  task_id: string;
  status: string;
  runtime_submitted_at: string | null;
  consumed_at: string | null;
  stage?: RemoteTaskStageKind | null;
  detail?: string | null;
  step_count?: number | null;
  stage_updated_at?: string | null;
}

/** 超过 5 秒未完成冷启动时显示温和的慢启动说明。 */
export const SLOW_START_HINT_MS = 5_000;

/** 超过 10 分钟视为历史滞留消息，不再展示「通常 10–30 秒」或绑定节点当前 working 态。 */
export const STALE_WAITING_MS = 10 * 60 * 1000;

const TERMINAL_SUCCESS = new Set(['replied', 'completed', 'done']);
const TERMINAL_FAILED = new Set(['failed', 'timeout', 'expired']);
const TERMINAL_ENDED = new Set(['cancelled', 'canceled']);
const ACTIVE_STARTED = new Set(['running', 'in_progress', 'started']);
const ACTIVE_ACKED = new Set(['acked']);

const NON_TERMINAL_RANK: Record<string, number> = {
  pending: 0,
  created: 0,
  queued: 0,
  restarting: 0,
  delivered: 1,
  acked: 2,
  running: 3,
  in_progress: 3,
  started: 3,
};

const REMOTE_STAGE_RANK: Record<RemoteTaskStageKind, number> = {
  starting: 1,
  thinking: 2,
  tool: 2,
  responding: 3,
};

const STAGE_OVERLAY_CAP = 64;

const stamped = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/** 将内部 runtime 标识映射为面向用户的友好名称（零内部 ID 暴露）。 */
export function friendlyChatRuntimeName(runtime?: string | null): string | null {
  return friendlySharedRuntimeName(runtime);
}

/** 兼容 Hub 的 SQLite UTC 字符串（YYYY-MM-DD HH:MM:SS）与 ISO 8601 字符串。 */
export function parseHubTimestampMs(raw?: string | null): number | null {
  if (!stamped(raw)) return null;
  const s = raw.trim();
  const normalized = s.includes('T')
    ? (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s) ? s : `${s}Z`)
    : `${s.replace(' ', 'T')}Z`;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

export function isTerminalTaskStatus(status?: string | null): boolean {
  const s = (status ?? '').trim().toLowerCase();
  return TERMINAL_SUCCESS.has(s) || TERMINAL_FAILED.has(s) || TERMINAL_ENDED.has(s);
}

function isWorkingSession(status?: string | null): boolean {
  const s = (status ?? '').trim().toLowerCase();
  return s === 'working' || s === 'running' || s === 'busy';
}

function isOfflineSession(status?: string | null): boolean {
  return (status ?? '').trim().toLowerCase() === 'offline';
}

function taskElapsedMs(task: Pick<HubTask, 'created_at' | 'delivered_at'>, nowMs: number): number | null {
  const origin = parseHubTimestampMs(task.delivered_at) ?? parseHubTimestampMs(task.created_at);
  if (origin === null) return null;
  return Math.max(0, nowMs - origin);
}

function isRemoteExecutingStage(stage: RemoteTaskStageKind | null): boolean {
  return stage === 'thinking' || stage === 'tool' || stage === 'responding';
}

/**
 * 解析聊天等待态阶段（时间戳与远程 stage 优先，其次才是 status / 节点 working 态）：
 *   1) 终态（replied/result → null；failed/timeout/expired → failed；cancelled → ended）
 *   2) 远程实时 `stage` 为 `thinking`/`tool`/`responding`，或 `consumed_at` / `runtime_submitted_at` 已落盘
 *      → `thinking`（立即关闭「通常 10–30 秒」慢启动提示，老 .238 节点立刻生效）
 *   3) 未落盘 `runtime_submitted_at` 且远程 `stage === 'starting'` 或 `acked`/`running`/最新近期消息且节点 `working`
 *      → `starting`（真启动阶段，超 5 秒展示慢启动提示）
 *   4) 其余等待态 → `delivered`
 */
export function resolveChatWaitingState(input: {
  task: Pick<
    HubTask,
    | 'status'
    | 'created_at'
    | 'delivered_at'
    | 'started_at'
    | 'runtime_submitted_at'
    | 'consumed_at'
    | 'result'
    | 'reply'
    | 'stage'
    | 'detail'
    | 'step_count'
    | 'stage_updated_at'
  >;
  runtime?: string | null;
  sessionStatus?: string | null;
  isLatestWaiting?: boolean;
  nowMs?: number;
}): ChatWaitingState | null {
  const { task, runtime, sessionStatus, isLatestWaiting = false } = input;
  const nowMs = input.nowMs ?? Date.now();
  const status = (task.status ?? '').trim().toLowerCase();
  const runtimeName = friendlyChatRuntimeName(runtime);

  if (TERMINAL_FAILED.has(status)) {
    return { stage: 'failed', runtimeName, showSlowHint: false, elapsedMs: null };
  }
  if (TERMINAL_ENDED.has(status)) {
    return { stage: 'ended', runtimeName, showSlowHint: false, elapsedMs: null };
  }
  if (TERMINAL_SUCCESS.has(status) || stamped(task.result) || stamped(task.reply)) {
    return null;
  }

  const elapsedMs = taskElapsedMs(task, nowMs);
  const recent = elapsedMs === null || elapsedMs < STALE_WAITING_MS;
  const remoteStage = normalizeRemoteStageKind(task.stage);
  const detail = normalizeRemoteStageDetail(task.detail);
  const stepCount = normalizeRemoteStepCount(task.step_count);
  const stageUpdatedAt = stamped(task.stage_updated_at) ? task.stage_updated_at.trim() : null;
  const hasSubmitted = stamped(task.consumed_at) || stamped(task.runtime_submitted_at);

  let stage: ChatWaitingStage;
  if (isRemoteExecutingStage(remoteStage) || hasSubmitted) {
    stage = 'thinking';
  } else if (
    remoteStage === 'starting'
    || ACTIVE_ACKED.has(status)
    || ACTIVE_STARTED.has(status)
    || (isLatestWaiting && recent && isWorkingSession(sessionStatus))
  ) {
    stage = 'starting';
  } else {
    stage = 'delivered';
  }

  const showSlowHint =
    stage === 'starting'
    && !hasSubmitted
    && elapsedMs !== null
    && elapsedMs >= SLOW_START_HINT_MS
    && elapsedMs < STALE_WAITING_MS
    && !isOfflineSession(sessionStatus);

  return {
    stage,
    runtimeName,
    showSlowHint,
    elapsedMs,
    remoteStage,
    detail,
    stepCount,
    stageUpdatedAt,
  };
}

/**
 * 计算下一次需要触发「超 5 秒补充提示」重绘的精确延迟（ms）。
 * 已提交给 runtime（`runtime_submitted_at` / `consumed_at` / 远程执行态）或已满 5 秒 / 已回复时返回 null（零空闲定时器）。
 */
export function nextSlowHintDelayMs(
  tasks: ReadonlyArray<
    Pick<HubTask, 'status' | 'created_at' | 'delivered_at' | 'runtime_submitted_at' | 'consumed_at' | 'stage' | 'result' | 'reply'>
    & { _localId?: string }
  >,
  nowMs = Date.now(),
): number | null {
  let minDelay: number | null = null;
  for (const task of tasks) {
    if (task._localId) continue;
    if (stamped(task.result) || stamped(task.reply) || isTerminalTaskStatus(task.status)) continue;
    if (stamped(task.consumed_at) || stamped(task.runtime_submitted_at)) continue;
    if (isRemoteExecutingStage(normalizeRemoteStageKind(task.stage))) continue;
    const elapsed = taskElapsedMs(task, nowMs);
    if (elapsed === null || elapsed >= SLOW_START_HINT_MS) continue;
    const remaining = SLOW_START_HINT_MS - elapsed + 40;
    if (minDelay === null || remaining < minDelay) minDelay = remaining;
  }
  return minDelay;
}

interface RemoteProgressFields {
  stage?: RemoteTaskStageKind | null;
  detail?: string | null;
  step_count?: number | null;
  stage_updated_at?: string | null;
}

function mergeRemoteProgress(
  cur: RemoteProgressFields,
  incoming: RemoteProgressFields,
): RemoteProgressFields {
  const curStage = normalizeRemoteStageKind(cur.stage);
  const inStage = normalizeRemoteStageKind(incoming.stage);
  const curDetail = normalizeRemoteStageDetail(cur.detail);
  const inDetail = normalizeRemoteStageDetail(incoming.detail);
  const curSteps = normalizeRemoteStepCount(cur.step_count);
  const inSteps = normalizeRemoteStepCount(incoming.step_count);
  const curUpdated = stamped(cur.stage_updated_at) ? cur.stage_updated_at.trim() : null;
  const inUpdated = stamped(incoming.stage_updated_at) ? incoming.stage_updated_at.trim() : null;

  const hasIncoming = inStage !== null || inDetail !== null || inSteps !== null || inUpdated !== null;
  if (!hasIncoming) {
    return {
      stage: curStage,
      detail: curDetail,
      step_count: curSteps,
      stage_updated_at: curUpdated,
    };
  }

  const curMs = parseHubTimestampMs(curUpdated);
  const inMs = parseHubTimestampMs(inUpdated);
  let acceptIncoming = false;

  if (curMs !== null && inMs !== null && inMs !== curMs) {
    acceptIncoming = inMs > curMs;
  } else if (curSteps !== null && inSteps !== null && inSteps !== curSteps) {
    acceptIncoming = inSteps > curSteps;
  } else if (curStage === null) {
    acceptIncoming = true;
  } else if (inStage !== null) {
    acceptIncoming = REMOTE_STAGE_RANK[inStage] >= REMOTE_STAGE_RANK[curStage];
  } else {
    acceptIncoming = true;
  }

  const nextSteps = curSteps !== null && inSteps !== null
    ? Math.max(curSteps, inSteps)
    : (inSteps ?? curSteps);

  if (!acceptIncoming) {
    return {
      stage: curStage,
      detail: curDetail,
      step_count: nextSteps,
      stage_updated_at: curUpdated,
    };
  }

  return {
    stage: inStage ?? curStage,
    detail: inDetail ?? (inStage && inStage !== curStage ? null : curDetail),
    step_count: nextSteps,
    stage_updated_at: inUpdated ?? curUpdated,
  };
}

function mergeStageMonotonic<T extends HubTask>(row: T, patch: TaskStagePatch): T {
  if (stamped(row.result) || stamped(row.reply) || isTerminalTaskStatus(row.status)) return row;

  const nextSubmitted = stamped(patch.runtime_submitted_at) ? patch.runtime_submitted_at : row.runtime_submitted_at;
  const nextConsumed = stamped(patch.consumed_at) ? patch.consumed_at : row.consumed_at;

  const curStatus = (row.status ?? '').trim().toLowerCase();
  const patchStatus = (patch.status ?? '').trim().toLowerCase();
  const curRank = curStatus in NON_TERMINAL_RANK ? NON_TERMINAL_RANK[curStatus] : -1;
  const patchRank = patchStatus in NON_TERMINAL_RANK ? NON_TERMINAL_RANK[patchStatus] : -1;
  const nextStatus = patchRank > curRank ? patch.status : row.status;

  const progress = mergeRemoteProgress(row, patch);
  const curStage = normalizeRemoteStageKind(row.stage);
  const curDetail = normalizeRemoteStageDetail(row.detail);
  const curSteps = normalizeRemoteStepCount(row.step_count);
  const curUpdated = stamped(row.stage_updated_at) ? row.stage_updated_at.trim() : null;

  if (
    nextStatus === row.status
    && nextSubmitted === row.runtime_submitted_at
    && nextConsumed === row.consumed_at
    && progress.stage === curStage
    && progress.detail === curDetail
    && progress.step_count === curSteps
    && progress.stage_updated_at === curUpdated
  ) {
    return row;
  }
  return {
    ...row,
    ...(nextStatus !== undefined ? { status: nextStatus } : {}),
    ...(nextSubmitted !== undefined ? { runtime_submitted_at: nextSubmitted } : {}),
    ...(nextConsumed !== undefined ? { consumed_at: nextConsumed } : {}),
    ...(progress.stage !== null && progress.stage !== undefined ? { stage: progress.stage } : {}),
    ...(progress.detail !== null && progress.detail !== undefined ? { detail: progress.detail } : {}),
    ...(progress.step_count !== null && progress.step_count !== undefined ? { step_count: progress.step_count } : {}),
    ...(progress.stage_updated_at !== null && progress.stage_updated_at !== undefined ? { stage_updated_at: progress.stage_updated_at } : {}),
  };
}

/** 将实时收到的 `task_stage` 写入按会话隔离的单调叠加表，防止陈旧轮询回退阶段。 */
export function recordStageOverlay(overlays: Map<string, TaskStagePatch>, patch: TaskStagePatch): void {
  const prev = overlays.get(patch.task_id);
  if (!prev) {
    const progress = mergeRemoteProgress({}, patch);
    overlays.set(patch.task_id, {
      task_id: patch.task_id,
      status: patch.status,
      runtime_submitted_at: stamped(patch.runtime_submitted_at) ? patch.runtime_submitted_at : null,
      consumed_at: stamped(patch.consumed_at) ? patch.consumed_at : null,
      stage: progress.stage ?? null,
      detail: progress.detail ?? null,
      step_count: progress.step_count ?? null,
      stage_updated_at: progress.stage_updated_at ?? null,
    });
    if (overlays.size > STAGE_OVERLAY_CAP) {
      const oldest = overlays.keys().next().value;
      if (oldest) overlays.delete(oldest);
    }
    return;
  }
  const prevRank = NON_TERMINAL_RANK[(prev.status ?? '').trim().toLowerCase()] ?? -1;
  const nextRank = NON_TERMINAL_RANK[(patch.status ?? '').trim().toLowerCase()] ?? -1;
  const progress = mergeRemoteProgress(prev, patch);
  overlays.set(patch.task_id, {
    task_id: patch.task_id,
    status: nextRank > prevRank ? patch.status : prev.status,
    runtime_submitted_at: stamped(patch.runtime_submitted_at) ? patch.runtime_submitted_at : prev.runtime_submitted_at,
    consumed_at: stamped(patch.consumed_at) ? patch.consumed_at : prev.consumed_at,
    stage: progress.stage ?? null,
    detail: progress.detail ?? null,
    step_count: progress.step_count ?? null,
    stage_updated_at: progress.stage_updated_at ?? null,
  });
}

/** 就地将一条 `task_stage` SSE 合并进当前消息列表（无变化返回原引用，零多余重绘）。 */
export function applyTaskStageToMessages<T extends HubTask>(messages: T[], patch: TaskStagePatch): T[] {
  let changed = false;
  const next = messages.map(m => {
    if (m.task_id !== patch.task_id) return m;
    const updated = mergeStageMonotonic(m, patch);
    if (updated !== m) changed = true;
    return updated;
  });
  return changed ? next : messages;
}

/** 轮询返回消息后叠加本地单调 `task_stage` 记录；已进入终态的任务顺手清理叠加项。 */
export function applyStageOverlaysToMessages<T extends HubTask>(
  messages: T[],
  overlays: Map<string, TaskStagePatch>,
): T[] {
  if (overlays.size === 0) return messages;
  let changed = false;
  const next = messages.map(m => {
    if (!m.task_id) return m;
    const overlay = overlays.get(m.task_id);
    if (!overlay) return m;
    if (stamped(m.result) || stamped(m.reply) || isTerminalTaskStatus(m.status)) {
      overlays.delete(m.task_id);
      return m;
    }
    const updated = mergeStageMonotonic(m, overlay);
    if (updated !== m) changed = true;
    return updated;
  });
  return changed ? next : messages;
}
