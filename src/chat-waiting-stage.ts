// #5998 / #6006 / #6025 — 聊天等待态分阶段提示（已送达 → 排队中 → 正在启动 <AI>… → 思考 / 执行中… + 远程实时步骤）
//
// 关键口径（2026-12-06 / 2026-12-07 / 2026-12-08 定版）：
//   1. 阶段判定以本条任务的时间戳与远程实时 stage 优先，绝不把「节点正忙上一条任务（working）+ 本条仍 delivered 且 started_at 为空」
//      误判成「正在启动 <AI>」；该场景严格判定为 `queued`（排队中）并关闭慢启动提示；
//   2. 已提交即结束启动提示。OpenCode 共享会话可能只接受了排队，等消费回执或实际进度再显示执行。
//   3. 仅在本条任务本身真正进入启动阶段（`!runtime_submitted_at && !consumed_at` 且本条 `started_at` 非空 / `acked` / `running` / 远程 `stage === 'starting'`）
//      才显示「正在启动 <友好运行时名>…」及按 `started_at` 起算的超 5 秒慢启动说明；
//   4. 合并 `task_stage` 与轮询快照时严格单调递增，并保留 `started_at` 与可选远程进展字段（`stage`/`detail`/`step_count`/`stage_updated_at`）。

import type { HubTask } from './api';
import { friendlySharedRuntimeName } from './hub-skills';
import { isRecalledTask } from './message-recall';
import { readQueueReceipt } from './task-queue-receipt';
import {
  normalizeRemoteStageDetail,
  normalizeRemoteStageKind,
  normalizeRemoteStepCount,
  type RemoteTaskStageKind,
} from './reply-wake';

export type ChatWaitingStage = 'delivered' | 'queued' | 'awaiting' | 'submitted' | 'starting' | 'thinking' | 'failed' | 'ended';

export interface ChatWaitingState {
  stage: ChatWaitingStage;
  runtimeName: string | null;
  showSlowHint: boolean;
  elapsedMs: number | null;
  queueAhead?: number | null;
  remoteStage?: RemoteTaskStageKind | null;
  detail?: string | null;
  stepCount?: number | null;
  stageUpdatedAt?: string | null;
}

export interface TaskStagePatch {
  task_id: string;
  status: string;
  started_at?: string | null;
  queue_ahead?: number | null;
  runtime_submitted_at: string | null;
  consumed_at: string | null;
  stage?: RemoteTaskStageKind | null;
  detail?: string | null;
  step_count?: number | null;
  stage_updated_at?: string | null;
}

/** 超过 5 秒未完成冷启动时显示温和的慢启动说明。 */
export const SLOW_START_HINT_MS = 5_000;

/** 超过 10 分钟视为历史滞留消息，不再展示「通常 10–30 秒」。 */
export const STALE_WAITING_MS = 10 * 60 * 1000;

/** 节点正忙长任务（如 36 分钟发版）期间，最新未开始消息在 60 分钟窗口内维持排队态，不误报正在启动。 */
export const QUEUE_WAITING_MAX_MS = 60 * 60 * 1000;

/** 同会话前方已启动的长任务（如发版）认定窗口（6 小时），用于无 queue_ahead 时识别排队。 */
const EARLIER_STARTED_TASK_MAX_MS = 6 * 60 * 60 * 1000;

const TERMINAL_SUCCESS = new Set(['replied', 'completed', 'done']);
const TERMINAL_FAILED = new Set(['failed', 'timeout', 'expired']);
const TERMINAL_ENDED = new Set(['cancelled', 'canceled']);
const ACTIVE_STARTED = new Set(['running', 'in_progress', 'started']);
const ACTIVE_ACKED = new Set(['acked']);
const PRE_START_STATUS = new Set(['', 'pending', 'created', 'queued', 'restarting', 'delivered']);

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

function taskStartingElapsedMs(
  task: Pick<HubTask, 'created_at' | 'delivered_at' | 'started_at'>,
  nowMs: number,
): number | null {
  const origin = parseHubTimestampMs(task.started_at)
    ?? parseHubTimestampMs(task.delivered_at)
    ?? parseHubTimestampMs(task.created_at);
  if (origin === null) return null;
  return Math.max(0, nowMs - origin);
}

function normalizeQueueAhead(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return null;
  return Math.floor(raw);
}

function isRemoteExecutingStage(stage: RemoteTaskStageKind | null): boolean {
  return stage === 'thinking' || stage === 'tool' || stage === 'responding';
}

function hasTaskStartedExecution(
  task: Pick<HubTask, 'status' | 'started_at' | 'stage'>,
  status: string,
  remoteStage: RemoteTaskStageKind | null,
): boolean {
  return remoteStage === 'starting'
    || stamped(task.started_at)
    || ACTIVE_STARTED.has(status)
    || ACTIVE_ACKED.has(status);
}

export type WaitingTaskCandidate = Pick<
  HubTask,
  | 'task_id'
  | 'status'
  | 'created_at'
  | 'delivered_at'
  | 'started_at'
  | 'runtime_submitted_at'
  | 'consumed_at'
  | 'stage'
  | 'result'
  | 'reply'
>;

/**
 * #6056 — 判断一条未回复消息是否已真正进入节点执行/启动期（而非仅在队列等待）。
 * 终态或已有回复的消息一律返回 false。
 */
export function isExecutingWaitingTask(task: WaitingTaskCandidate | null | undefined): boolean {
  if (!task) return false;
  if (stamped(task.result) || stamped(task.reply) || isTerminalTaskStatus(task.status)) return false;
  const status = (task.status ?? '').trim().toLowerCase();
  const remoteStage = normalizeRemoteStageKind(task.stage);
  return hasTaskStartedExecution(task, status, remoteStage)
    || stamped(task.runtime_submitted_at)
    || stamped(task.consumed_at)
    || isRemoteExecutingStage(remoteStage);
}

function executingStartOrderMs(task: WaitingTaskCandidate): number {
  return parseHubTimestampMs(task.started_at)
    ?? parseHubTimestampMs(task.runtime_submitted_at)
    ?? parseHubTimestampMs(task.consumed_at)
    ?? parseHubTimestampMs(task.created_at)
    ?? parseHubTimestampMs(task.delivered_at)
    ?? Number.POSITIVE_INFINITY;
}

/**
 * #6056 — 从同会话未回复用户消息列表中选出「当前正在执行的消息」：
 *   1) 跳过终态（failed / timeout / expired / cancelled / replied）；
 *   2) 优先选真正进入执行/启动期的消息（`isExecutingWaitingTask`）；若多条同时在跑，取最早开始的那条；
 *   3) 若全部尚未开始执行，回退到最新一条非终态等待消息（或数组首项）。
 */
export function selectActiveExecutingMessage<T extends WaitingTaskCandidate>(
  waitingMessages: ReadonlyArray<T>,
  runtime?: string | null,
): T | null {
  if (waitingMessages.length === 0) return null;
  const openCode = friendlyChatRuntimeName(runtime) === 'OpenCode';
  let picked: T | null = null;
  let pickedRank = -1;
  let pickedOrderMs = Number.POSITIVE_INFINITY;
  let pickedIdx = -1;
  let firstNonTerminal: T | null = null;

  for (let i = 0; i < waitingMessages.length; i += 1) {
    const m = waitingMessages[i]!;
    if (stamped(m.result) || stamped(m.reply) || isTerminalTaskStatus(m.status)) continue;
    if (!firstNonTerminal) firstNonTerminal = m;
    if (!isExecutingWaitingTask(m)) continue;
    // Legacy Hubs may give an identical queued message the previous turn's
    // running status. Prefer progress tied to a specific OpenCode message.
    const rank = !openCode ? 0
      : stamped(m.consumed_at) || isRemoteExecutingStage(normalizeRemoteStageKind(m.stage)) ? 2
      : stamped(m.runtime_submitted_at) ? 1 : 0;
    const orderMs = executingStartOrderMs(m);
    // waitingMessages 按最新在前排列：时间戳更早优先；同时间戳时下标更大（更老消息）优先
    if (!picked || rank > pickedRank || (rank === pickedRank &&
        (orderMs < pickedOrderMs || (orderMs === pickedOrderMs && i > pickedIdx)))) {
      picked = m;
      pickedRank = rank;
      pickedOrderMs = orderMs;
      pickedIdx = i;
    }
  }
  return picked ?? firstNonTerminal ?? waitingMessages[0] ?? null;
}

/**
 * 判断同一会话消息列表中，目标消息前方是否已有尚未结束的在跑/排队任务。
 * 兼容旧版 Hub（无 `queue_ahead` 字段时也能感知同会话内的前方长任务）。
 */
export function hasEarlierActiveTaskInMessages<
  T extends Pick<
    HubTask,
    | 'task_id'
    | 'status'
    | 'created_at'
    | 'delivered_at'
    | 'started_at'
    | 'runtime_submitted_at'
    | 'consumed_at'
    | 'stage'
    | 'result'
    | 'reply'
    | 'meta_json'
  > & { _pending?: boolean; _failed?: boolean; _proactive?: boolean; meta?: Record<string, unknown> | null },
>(
  messages: ReadonlyArray<T>,
  targetTask: T | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!targetTask) return false;
  const targetCreatedMs = parseHubTimestampMs(targetTask.created_at) ?? parseHubTimestampMs(targetTask.delivered_at);
  for (const other of messages) {
    if (other === targetTask) continue;
    if (targetTask.task_id && other.task_id && other.task_id === targetTask.task_id) continue;
    if (other._pending || other._failed || other._proactive || isRecalledTask(other)) continue;
    if (stamped(other.result) || stamped(other.reply) || isTerminalTaskStatus(other.status)) continue;

    const otherStatus = (other.status ?? '').trim().toLowerCase();
    const otherRemoteStage = normalizeRemoteStageKind(other.stage);
    const otherStarted = hasTaskStartedExecution(other, otherStatus, otherRemoteStage)
      || stamped(other.runtime_submitted_at)
      || stamped(other.consumed_at)
      || isRemoteExecutingStage(otherRemoteStage);

    const otherCreatedMs = parseHubTimestampMs(other.created_at) ?? parseHubTimestampMs(other.delivered_at);
    if (targetCreatedMs !== null && otherCreatedMs !== null) {
      if (otherCreatedMs > targetCreatedMs) continue;
      if (otherCreatedMs === targetCreatedMs && !otherStarted) continue;
    }

    const otherOriginMs = parseHubTimestampMs(other.started_at) ?? otherCreatedMs;
    if (otherOriginMs !== null) {
      const ageMs = Math.max(0, nowMs - otherOriginMs);
      if (otherStarted) {
        if (ageMs < EARLIER_STARTED_TASK_MAX_MS) return true;
      } else if (ageMs < STALE_WAITING_MS) {
        return true;
      }
    } else if (otherStarted) {
      return true;
    }
  }
  return false;
}

/**
 * 解析聊天等待态阶段（本条任务时间戳与远程 stage 优先，精确区分「排队中」与「真正启动中」）：
 *   1) 终态（replied/result → null；failed/timeout/expired → failed；cancelled → ended）
 *   2) 远程实时进展、已消费或非 OpenCode 已提交
 *      → `thinking`（立即关闭「通常 10–30 秒」慢启动提示，老 .238 节点立刻生效）
 *   3) 本条任务本身已真正进入启动/执行（远程 `stage === 'starting'` 或 `started_at` 非空或 `acked`/`running`）
 *      → `starting`（真启动阶段，超 5 秒展示慢启动提示，计时以 `started_at` 优先起算）
 *   4) 本条仍处于 `pending`/`queued`/`delivered` 且 `started_at` 为空，且 `status === 'queued'` 或 `queue_ahead > 0`
 *      或前方有在跑任务（同会话前方长任务或节点正 `working` 执行其他任务）
 *      → `queued`（明确展示排队中，绝不误报「正在启动」或慢启动提示）
 *   5) 其余等待态 → `delivered`
 */
export function resolveChatWaitingState(input: {
  task: Pick<
    HubTask,
    | 'status'
    | 'created_at'
    | 'delivered_at'
    | 'started_at'
    | 'queue_ahead'
    | 'queue'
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
  hasEarlierActiveTask?: boolean;
  nowMs?: number;
}): ChatWaitingState | null {
  const { task, runtime, sessionStatus, isLatestWaiting = false, hasEarlierActiveTask = false } = input;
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

  const waitingElapsedMs = taskElapsedMs(task, nowMs);
  const startingElapsedMs = taskStartingElapsedMs(task, nowMs);
  const withinQueueWindow = waitingElapsedMs === null || waitingElapsedMs < QUEUE_WAITING_MAX_MS;
  const remoteStage = normalizeRemoteStageKind(task.stage);
  const detail = normalizeRemoteStageDetail(task.detail);
  const stepCount = normalizeRemoteStepCount(task.step_count);
  const stageUpdatedAt = stamped(task.stage_updated_at) ? task.stage_updated_at.trim() : null;
  const receipt = readQueueReceipt(task);
  const queueAhead = receipt?.waiting_ahead ?? normalizeQueueAhead(task.queue_ahead);
  const hasSubmitted = stamped(task.consumed_at) || stamped(task.runtime_submitted_at);

  let stage: ChatWaitingStage;
  if (isRemoteExecutingStage(remoteStage) || stamped(task.consumed_at)) {
    stage = 'thinking';
  } else if (receipt) {
    stage = receipt.phase === 'not_started' || Date.parse(receipt.deadline_at) <= nowMs ? 'awaiting' : 'queued';
  } else if (runtimeName === 'OpenCode' && hasSubmitted) {
    stage = 'submitted';
  } else if (hasSubmitted) {
    stage = 'thinking';
  } else if (runtimeName === 'OpenCode' && hasTaskStartedExecution(task, status, remoteStage)) {
    // #6297 Even a running row may still be waiting behind another turn.
    // Only a task-specific, recent startup event proves an actual launch.
    if (hasEarlierActiveTask) stage = 'queued';
    else if (remoteStage === 'starting' && startingElapsedMs !== null && startingElapsedMs < SLOW_START_HINT_MS) stage = 'starting';
    else stage = 'awaiting';
  } else if (hasTaskStartedExecution(task, status, remoteStage)) {
    stage = 'starting';
  } else if (
    status === 'queued'
    || (queueAhead !== null && queueAhead > 0)
    || (PRE_START_STATUS.has(status) && (
      hasEarlierActiveTask
      || (isLatestWaiting && withinQueueWindow && isWorkingSession(sessionStatus))
    ))
  ) {
    stage = 'queued';
  } else {
    stage = 'delivered';
  }

  const ackMs = runtimeName === 'OpenCode' && (stage === 'thinking' || stage === 'submitted')
    ? parseHubTimestampMs(task.consumed_at) ?? parseHubTimestampMs(task.runtime_submitted_at)
    : null;
  const elapsedMs = ackMs !== null ? Math.max(0, nowMs - ackMs)
    : stage === 'starting' || stage === 'thinking' ? startingElapsedMs : waitingElapsedMs;
  const showSlowHint =
    stage === 'starting'
    && !hasSubmitted
    && startingElapsedMs !== null
    && startingElapsedMs >= SLOW_START_HINT_MS
    && startingElapsedMs < STALE_WAITING_MS
    && !isOfflineSession(sessionStatus);

  return {
    stage,
    runtimeName,
    showSlowHint,
    elapsedMs,
    queueAhead,
    remoteStage,
    // A consumed turn has outgrown its startup message, even before the next SSE update.
    detail: remoteStage === 'starting' && (stamped(task.consumed_at) || (runtimeName === 'OpenCode' && stage !== 'starting'))
      ? null : detail,
    stepCount,
    stageUpdatedAt,
  };
}

/**
 * 计算下一次需要触发「超 5 秒补充提示」重绘的精确延迟（ms）。
 * 仅针对已真正进入启动阶段（`started_at`/`acked`/`running`/`stage=starting`）且尚未提交 runtime 的任务；
 * 未启动的 `pending`/`queued`/`delivered` 任务及已提交/已满 5 秒/已回复任务均返回 null（零空闲定时器）。
 */
export function nextSlowHintDelayMs(
  tasks: ReadonlyArray<
    Pick<HubTask, 'status' | 'created_at' | 'delivered_at' | 'started_at' | 'runtime_submitted_at' | 'consumed_at' | 'stage' | 'result' | 'reply'>
    & { _localId?: string }
  >,
  nowMs = Date.now(),
): number | null {
  let minDelay: number | null = null;
  for (const task of tasks) {
    if (task._localId) continue;
    if (stamped(task.result) || stamped(task.reply) || isTerminalTaskStatus(task.status)) continue;
    if (stamped(task.consumed_at) || stamped(task.runtime_submitted_at)) continue;
    const status = (task.status ?? '').trim().toLowerCase();
    const remoteStage = normalizeRemoteStageKind(task.stage);
    if (isRemoteExecutingStage(remoteStage)) continue;
    if (!hasTaskStartedExecution(task, status, remoteStage)) continue;
    const elapsed = taskStartingElapsedMs(task, nowMs);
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

  const nextStarted = stamped(patch.started_at) ? patch.started_at : row.started_at;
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

  const nextStatusLower = (nextStatus ?? '').trim().toLowerCase();
  const alreadyStarted = Boolean(
    stamped(nextStarted)
    || stamped(nextSubmitted)
    || stamped(nextConsumed)
    || ACTIVE_STARTED.has(nextStatusLower)
    || ACTIVE_ACKED.has(nextStatusLower)
    || progress.stage !== null,
  );
  const patchQueueAhead = normalizeQueueAhead(patch.queue_ahead);
  const curQueueAhead = normalizeQueueAhead(row.queue_ahead);
  const nextQueueAhead = alreadyStarted
    ? (curQueueAhead !== null || patchQueueAhead !== null ? 0 : row.queue_ahead)
    : (patchQueueAhead !== null ? patchQueueAhead : row.queue_ahead);

  if (
    nextStatus === row.status
    && nextStarted === row.started_at
    && nextSubmitted === row.runtime_submitted_at
    && nextConsumed === row.consumed_at
    && nextQueueAhead === row.queue_ahead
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
    ...(nextStarted !== undefined ? { started_at: nextStarted } : {}),
    ...(nextQueueAhead !== undefined ? { queue_ahead: nextQueueAhead } : {}),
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
  const patchQueueAhead = normalizeQueueAhead(patch.queue_ahead);
  if (!prev) {
    const progress = mergeRemoteProgress({}, patch);
    overlays.set(patch.task_id, {
      task_id: patch.task_id,
      status: patch.status,
      started_at: stamped(patch.started_at) ? patch.started_at : null,
      queue_ahead: patchQueueAhead,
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
  const nextStarted = stamped(patch.started_at) ? patch.started_at : (prev.started_at ?? null);
  const nextSubmitted = stamped(patch.runtime_submitted_at) ? patch.runtime_submitted_at : prev.runtime_submitted_at;
  const nextConsumed = stamped(patch.consumed_at) ? patch.consumed_at : prev.consumed_at;
  const nextStatus = nextRank > prevRank ? patch.status : prev.status;
  const nextStatusLower = (nextStatus ?? '').trim().toLowerCase();
  const alreadyStarted = Boolean(
    stamped(nextStarted)
    || stamped(nextSubmitted)
    || stamped(nextConsumed)
    || ACTIVE_STARTED.has(nextStatusLower)
    || ACTIVE_ACKED.has(nextStatusLower)
    || progress.stage !== null,
  );
  overlays.set(patch.task_id, {
    task_id: patch.task_id,
    status: nextStatus,
    started_at: nextStarted,
    queue_ahead: alreadyStarted ? 0 : (patchQueueAhead ?? prev.queue_ahead ?? null),
    runtime_submitted_at: nextSubmitted,
    consumed_at: nextConsumed,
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
