// #4591 —— 聊天页「停止」按钮的判定逻辑（纯函数，便于单测）。
//
// 事实基础（2026-11-11 在 Hub 仓核实，不靠猜）：
//   · 唯一通路是 MCP 工具 `send_message` 的 `control:"interrupt"`（server/src/tools.ts:2469-2521）。
//     **没有** `POST /api/message` 这条 REST；客户端走已有的 /mcp tools/call 桥（同 read_opencode_catalog）。
//   · Hub 回 `accepted:true` 只代表控制消息**入了 inbox**，不等于这一轮真的被截断
//     —— 与档位那套「res.ok 只是 pending」同一个道理。
//   · 节点收到后会自己做 `POST /api/session/<id>/interrupt`，然后把结果作为一条消息回给发起人，
//     文本形如 `[alias] interrupt {"ok":true,"interrupted":true}`（cli.ts:6794-6800）。
//
// 所以客户端只能：先给「已发送」，等**节点侧**的真凭据（回执文本 / 回合真的结束），
// 8 秒内没等到就照实说「已发送，节点未确认」，绝不假装成功；之后迟到的真凭据仍可升级，但有上限（见 LATE_EVIDENCE_MS）。

/** 8 秒确认窗口。到点没有真凭据 ⇒ unconfirmed（不是失败）。
 *
 *  为什么是 8 秒：聊天页的消息轮询是 5 秒一次，而节点回执要走「Hub 入队 → 节点取 → 节点打断 →
 *  回执再回来」一整圈。3 秒窗口在真机上几乎必然先判「未确认」，用户会以为没生效。
 *  8 秒覆盖一次完整轮询；即使到点成了 unconfirmed，后续真凭据（回执 / 状态翻转）仍会把它升回 interrupted。 */
export const INTERRUPT_CONFIRM_MS = 8000;

/** 迟到凭据的接受上限（从点击那一刻算）。超过就不再升级成「已停止」——
 *  否则用户点了没生效、三分钟后回合自然结束，界面也会说「已停止」，那是假消息。 */
export const LATE_EVIDENCE_MS = 30_000;

/** 点击「停止」后的快轮询间隔（毫秒）。常规在线状态轮询是 30 秒，不等它才能在 1–2 秒内确认停止。 */
export const INTERRUPT_POLL_MS = 1500;

/** 确认「已停止」后胶囊提示自动收起的时长（毫秒）。 */
export const INTERRUPT_CLEAR_MS = 2200;

/** 「打断并发送」收到节点 `interrupted:true` 回执后，等待慢退出 runtime（如 antigravity-acp，
 *  退出耗时 9–16s）翻为 idle 或任务落终态的宽限窗口（毫秒）。 */
export const INTERRUPT_EXIT_GRACE_MS = 20_000;

/** #4937 —— 点击「停止」按钮等待回合真正收尾（status 翻回 idle / 基线任务落终态或收到本轮回复）的
 *  有界超时窗口（15–20s）：覆盖慢退出 runtime（如 antigravity-acp 15–16s 收尾窗口），到点仍未结束则
 *  自动解除「正在停止…」并转为可重试态，绝不永久卡死。 */
export const INTERRUPT_STOP_TIMEOUT_MS = INTERRUPT_EXIT_GRACE_MS;

/** 点击「停止」并已确认后，抑制陈旧 `sessionStatus === 'working'` 短暂回弹的上限（毫秒）。
 *  真实状态翻回 idle 或出现新活跃任务时会立即解除，不会永久吞掉真实运行态。 */
export const POST_STOP_SUPPRESS_MS = 20_000;

export type InterruptFailureReasonKey =
  | 'chat.interrupt.reason.no_active_turn'
  | 'chat.interrupt.reason.no_endpoint'
  | 'chat.interrupt.reason.no_session'
  | 'chat.interrupt.reason.not_supported'
  | 'chat.interrupt.reason.rate_limited'
  | 'chat.interrupt.reason.offline'
  | 'chat.interrupt.reason.timeout'
  | 'chat.interrupt.reason.network'
  | 'chat.interrupt.reason.hub_probe_failed'
  | 'chat.interrupt.reason.generic';

/** 将节点/Hub/网络返回的停止错误码或异常文案归一为双语可读提示 key，绝不把裸英文错误码直接甩给用户。 */
export function classifyInterruptFailure(raw?: string | null): InterruptFailureReasonKey {
  const s = (raw ?? '').trim().toLowerCase();
  if (!s) return 'chat.interrupt.reason.generic';
  if (s.includes('no_active_turn') || s.includes('no active turn')) return 'chat.interrupt.reason.no_active_turn';
  if (s.includes('no_endpoint') || s.includes('no endpoint')) return 'chat.interrupt.reason.no_endpoint';
  if (s.includes('no_session') || s.includes('no session')) return 'chat.interrupt.reason.no_session';
  if (s.includes('not_supported') || s.includes('unsupported') || s.includes('unknown tool') || s.includes('not found')) {
    return 'chat.interrupt.reason.not_supported';
  }
  if (s.includes('rate_limited') || s.includes('rate limit') || /\b429\b/.test(s)) return 'chat.interrupt.reason.rate_limited';
  if (s.includes('offline') || s.includes('disconnected')) return 'chat.interrupt.reason.offline';
  if (s.includes('hub_probe_failed') || s.includes('tools/list')) return 'chat.interrupt.reason.hub_probe_failed';
  if (s.includes('timeout') || s.includes('timed_out') || s.includes('timed out') || s.includes('abort') || s.includes('秒内没有')) {
    return 'chat.interrupt.reason.timeout';
  }
  if (
    s.includes('http_error')
    || /\bhttp\s*5\d\d\b/.test(s)
    || s.includes('failed to fetch')
    || s.includes('network')
    || s.includes('load failed')
    || s.includes('econn')
    || s.includes('enotfound')
    || s.includes('socket')
  ) {
    return 'chat.interrupt.reason.network';
  }
  return 'chat.interrupt.reason.generic';
}

export type InterruptPhase = 'idle' | 'sending' | 'waiting' | 'interrupted' | 'unconfirmed' | 'failed' | 'unsupported';

export interface StopButtonPresentation {
  tone: 'danger' | 'busy' | 'success' | 'muted';
  kind: 'stop' | 'spinner' | 'check' | 'retry';
  /** 永远是紧凑短文案 key，绝不把长段超时/错误说明塞进输入栏按钮里撑爆工具栏。 */
  labelKey: 'chat.interrupt.button' | 'chat.interrupt.stopping' | 'chat.interrupt.interrupted' | 'chat.interrupt.retryShort' | 'chat.interrupt.unsupportedShort';
}

export function stopButtonPresentation(phase: InterruptPhase): StopButtonPresentation {
  switch (phase) {
    case 'sending':
    case 'waiting':
      return { tone: 'busy', kind: 'spinner', labelKey: 'chat.interrupt.stopping' };
    case 'interrupted':
      return { tone: 'success', kind: 'check', labelKey: 'chat.interrupt.interrupted' };
    case 'unconfirmed':
    case 'failed':
      return { tone: 'danger', kind: 'retry', labelKey: 'chat.interrupt.retryShort' };
    case 'unsupported':
      return { tone: 'muted', kind: 'stop', labelKey: 'chat.interrupt.unsupportedShort' };
    default:
      return { tone: 'danger', kind: 'stop', labelKey: 'chat.interrupt.button' };
  }
}

const TERMINAL_TASK_STATUSES = new Set(['replied', 'completed', 'done', 'failed', 'timeout', 'cancelled', 'canceled', 'expired']);
const ACTIVE_TASK_STATUSES = new Set(['running', 'in_progress', 'started', 'acked', 'delivered']);
const IN_FLIGHT_TASK_STATUSES = new Set(['running', 'in_progress', 'started']);

export interface TurnTaskRow {
  task_id?: string | null;
  status?: string | null;
  from_name?: string | null;
  to_name?: string | null;
  result?: string | null;
  reply?: string | null;
  created_at?: string | null;
  consumed_at?: string | null;
  runtime_submitted_at?: string | null;
  _localId?: string | null;
  _proactive?: boolean;
}

const stamped = (v: unknown): boolean => typeof v === 'string' && v.trim().length > 0;

function parseHubUtcMs(raw: string | null | undefined): number {
  if (!raw) return NaN;
  const trimmed = raw.trim();
  if (!trimmed) return NaN;
  if (trimmed.includes('T') || /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) return Date.parse(trimmed);
  return Date.parse(`${trimmed.replace(' ', 'T')}Z`);
}

function isOutgoingTaskForAlias(m: TurnTaskRow, alias?: string): boolean {
  if (!alias) return false;
  return m.from_name === alias && m.to_name !== alias;
}

/** 捕捉点击「停止」/「打断并发送」那一刻正在执行的入站任务 ID。队列有下一条排队时，停掉上一条会秒接下一条导致
 *  sessionStatus 维持 working；记录点击时的活跃 task_id，看到它进入终态即可确认这一轮已被停下。 */
export function activeInterruptTaskId(
  messages: ReadonlyArray<TurnTaskRow>,
  alias?: string,
): string {
  const candidates = messages.filter(m =>
    m.task_id && !m._localId && !m._proactive && !m.result && !m.reply && !isOutgoingTaskForAlias(m, alias),
  );
  const running = candidates.find(m => IN_FLIGHT_TASK_STATUSES.has((m.status ?? '').trim().toLowerCase()));
  if (running?.task_id) return running.task_id;
  const open = candidates.find(m => ACTIVE_TASK_STATUSES.has((m.status ?? '').trim().toLowerCase()));
  return open?.task_id ?? '';
}

/** 聊天消息列表中是否存在该节点正在执行的入站任务（10 分钟防陈旧窗口，同页头 processing 口径）。
 *  用于让「停止 / 打断并发送 / 插话」不等 30s 常规状态轮询即可与页头「正在处理…」同步出现。 */
export function hasActiveInboundTurn(
  messages: ReadonlyArray<TurnTaskRow>,
  alias?: string,
  now = Date.now(),
  maxAgeMs = 10 * 60 * 1000,
): boolean {
  return messages.some(m => {
    if (m._localId || m._proactive || m.result || m.reply) return false;
    if (isOutgoingTaskForAlias(m, alias)) return false;
    const status = (m.status ?? '').trim().toLowerCase();
    if (TERMINAL_TASK_STATUSES.has(status)) return false;
    const inFlight = IN_FLIGHT_TASK_STATUSES.has(status) || stamped(m.consumed_at) || stamped(m.runtime_submitted_at);
    if (!inFlight) return false;
    const createdMs = parseHubUtcMs(m.created_at);
    return Number.isFinite(createdMs) && now - createdMs < maxAgeMs;
  });
}

export interface StopSuppression {
  at: number;
  baselineTaskId: string;
}

/** 已确认停止后，抑制尚未刷新的陈旧 `sessionStatus === 'working'` 防止「✓ 已停止」收起时按钮短暂回弹。
 *  一旦真实状态翻离 working、出现新的活跃任务（如队列下一条或用户新发）或超过上限，立即解除。 */
export function isStopSuppressed(
  suppression: StopSuppression | null,
  input: {
    sessionStatus: string | null | undefined;
    activeTaskId: string;
    now?: number;
  },
): boolean {
  if (!suppression) return false;
  const now = input.now ?? Date.now();
  if (now - suppression.at > POST_STOP_SUPPRESS_MS) return false;
  if (!interruptable(input.sessionStatus)) return false;
  if (!input.activeTaskId) return true;
  return !!suppression.baselineTaskId && input.activeTaskId === suppression.baselineTaskId;
}

/** 计算驱动输入栏回合控制按钮（停止 / 打断并发送 / 插话）的有效运行态：
 *  1) 刚确认停止且处于陈旧 working 抑制窗内 ⇒ idle（杜绝确认后短暂回弹）；
 *  2) Hub 会话状态本身在飞 ⇒ 沿用该状态；
 *  3) 会话未离线且 5s 消息流已有正在执行的入站任务 ⇒ working（不等 30s 状态轮询）。 */
export function effectiveTurnStatus(input: {
  sessionStatus: string | null | undefined;
  hasActiveTurnTask: boolean;
  suppressedAfterStop: boolean;
}): string {
  if (input.suppressedAfterStop) return 'idle';
  const raw = (input.sessionStatus ?? '').trim().toLowerCase();
  if (interruptable(raw)) return raw;
  if (input.hasActiveTurnTask && raw !== 'offline') return 'working';
  return raw;
}

/** 点击停止时记录的活跃任务进入终态或已收到回复 ⇒ 证明该轮确实已停止（即使队列下一条立刻接棒）。 */
export function taskSettledProvesInterrupted(
  baselineTaskId: string | null | undefined,
  messages: ReadonlyArray<{ task_id?: string | null; status?: string | null; result?: string | null; reply?: string | null }>,
): boolean {
  if (!baselineTaskId) return false;
  const row = messages.find(m => m.task_id === baselineTaskId);
  if (!row) return false;
  if (TERMINAL_TASK_STATUSES.has((row.status ?? '').trim().toLowerCase())) return true;
  return stamped(row.result) || stamped(row.reply);
}

export interface InterruptState {
  phase: InterruptPhase;
  /** 失败原因（已翻译前的原文）；其它状态为 null。 */
  detail: string | null;
}

export const idleInterrupt = (): InterruptState => ({ phase: 'idle', detail: null });

/** 只有「这一轮真的在飞」才让点。空 / offline / idle / 未知 都不行 —— 不猜。 */
export function interruptable(status: string | null | undefined): boolean {
  const s = (status ?? '').trim().toLowerCase();
  return s === 'working' || s === 'running' || s === 'busy';
}

/** 发给 Hub 的控制消息正文。Hub 在 control=interrupt 时忽略正文，但 schema 要求非空。 */
export const INTERRUPT_MESSAGE = '停止当前回合（客户端控制消息）';

/** Hub 工具回执 → 是否已明确被截断。
 *  只认 `interrupted === true`；`accepted` 只是「进了 inbox」，不算。 */
export function ackProvesInterrupted(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const p = payload as Record<string, unknown>;
  return p.interrupted === true;
}

/** 解析 Hub 同步返回的 `send_message(control:"interrupt")` 载荷里的显式错误/拒绝码。
 *  `ok:true, accepted:true` 或 `ok:true, interrupted:true` 均不算错误；`ok:false` 或明确 `interrupted:false`
 *  携带 `reason`/`error` 时立即提取原因，避免界面继续空转等待超时。 */
export function extractInterruptPayloadError(payload: unknown): { unsupported: boolean; reason: string } | null {
  if (!payload || typeof payload !== 'object') return null;
  const p = payload as Record<string, unknown>;
  const rawReason = typeof p.reason === 'string' && p.reason.trim()
    ? p.reason.trim()
    : typeof p.error === 'string' && p.error.trim()
      ? p.error.trim()
      : null;
  if (p.ok === false) {
    const reason = rawReason ?? 'interrupt_failed';
    return {
      unsupported: classifyInterruptFailure(reason) === 'chat.interrupt.reason.not_supported',
      reason,
    };
  }
  if (p.ok === true && p.interrupted === false && p.accepted !== true && rawReason) {
    return {
      unsupported: classifyInterruptFailure(rawReason) === 'chat.interrupt.reason.not_supported',
      reason: rawReason,
    };
  }
  return null;
}

function parseInterruptReplyPayload(text: string | null | undefined): Record<string, unknown> | null {
  if (typeof text !== 'string' || !text) return null;
  const i = text.indexOf('interrupt');
  if (i < 0) return null;
  const tail = text.slice(i + 'interrupt'.length).trim();
  const brace = tail.indexOf('{');
  if (brace < 0) return null;
  // 只解析第一个 JSON 对象，别把后面的用户文本一起塞进 JSON.parse。
  const end = tail.indexOf('}', brace);
  if (end < 0) return null;
  try {
    const parsed = JSON.parse(tail.slice(brace, end + 1));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** 节点回执文本里有没有「真的截断」的真凭据。
 *  节点发的是 `[alias] interrupt {"ok":true,"interrupted":true}`；这里只认 interrupted=true，
 *  interrupted=false / http_error / no_session 一律不当成功。 */
export function replyProvesInterrupted(text: string | null | undefined): boolean {
  const parsed = parseInterruptReplyPayload(text);
  return parsed?.ok === true && parsed?.interrupted === true;
}

/** 节点回执文本里是否给出了明确的停止失败/拒因（如 `no_active_turn` / `no_endpoint` / `no_session`）。
 *  返回原始错误码供 `classifyInterruptFailure` 映射为双语人话；成功或 `accepted` 返回 null。 */
export function replyInterruptFailureReason(text: string | null | undefined): string | null {
  const parsed = parseInterruptReplyPayload(text);
  if (!parsed) return null;
  if (parsed.ok === true && parsed.interrupted === true) return null;
  if (parsed.ok === true && parsed.accepted === true && parsed.interrupted !== false) return null;
  if (parsed.ok === false || parsed.interrupted === false) {
    const raw = typeof parsed.reason === 'string' && parsed.reason.trim()
      ? parsed.reason.trim()
      : typeof parsed.error === 'string' && parsed.error.trim()
        ? parsed.error.trim()
        : null;
    return raw ?? 'interrupt_failed';
  }
  return null;
}

/** 检查消息列表中是否出现了点击之后新到达的节点中断失败回执（同 `hasFreshInterruptReply` 防历史回执误判）。 */
export function findFreshInterruptFailure(
  messages: ReadonlyArray<{ task_id?: string | null; created_at?: string | null; content?: string | null; result?: string | null }>,
  seenIds: ReadonlySet<string>,
  idOf: (m: { task_id?: string | null; created_at?: string | null; content?: string | null }) => string,
  startedAtMs: number,
  clockSkewToleranceMs = 15_000,
): string | null {
  for (const m of messages) {
    if (seenIds.has(idOf(m))) continue;
    const reason = replyInterruptFailureReason(m.content ?? m.result ?? '');
    if (!reason) continue;
    const createdMs = parseHubUtcMs(m.created_at);
    if (Number.isFinite(createdMs) && createdMs < startedAtMs - clockSkewToleranceMs) continue;
    return reason;
  }
  return null;
}

/** 发出后每一帧该怎么显示。信号优先级：明确截断 > 超时未确认 > 仍在等。 */
export function interruptAfterSend(input: {
  /** 工具调用本身的结果。 */
  sent: 'ok' | 'failed' | 'unsupported';
  /** 回执 / 节点消息 / 状态翻转是否已证明截断。 */
  confirmed: boolean;
  /** 从现在起是否已经过了确认窗口（INTERRUPT_CONFIRM_MS）。 */
  timedOut: boolean;
  /** 失败原因原文（sent=failed 时）。 */
  detail?: string | null;
}): InterruptState {
  if (input.sent === 'unsupported') return { phase: 'unsupported', detail: input.detail ?? null };
  if (input.sent === 'failed') return { phase: 'failed', detail: input.detail ?? null };
  if (input.confirmed) return { phase: 'interrupted', detail: null };
  if (input.timedOut) return { phase: 'unconfirmed', detail: null };
  return { phase: 'waiting', detail: null };
}

/** 检查消息列表中是否出现了点击之后新到达的节点中断成功回执（同时用 seen 集合 + 时间戳防历史旧回执误判）。 */
export function hasFreshInterruptReply(
  messages: ReadonlyArray<{ task_id?: string | null; created_at?: string | null; content?: string | null; result?: string | null }>,
  seenIds: ReadonlySet<string>,
  idOf: (m: { task_id?: string | null; created_at?: string | null; content?: string | null }) => string,
  startedAtMs: number,
  clockSkewToleranceMs = 15_000,
): boolean {
  return messages.some(m => {
    if (seenIds.has(idOf(m))) return false;
    if (!replyProvesInterrupted(m.content ?? m.result ?? '')) return false;
    const createdMs = parseHubUtcMs(m.created_at);
    if (Number.isFinite(createdMs) && createdMs < startedAtMs - clockSkewToleranceMs) return false;
    return true;
  });
}

export type ComposerTurnBarMode = 'none' | 'inline' | 'stacked';

/**
 * #6049 — 移动/平板端输入栏上方运行态控制条排布：
 * - 无动作 → 'none'；
 * - 根据字号折算可用宽度。窄屏放不下多个动作时整组换行，给模型与持续模式留空间。
 * - 仅停止时始终与模型同行。
 */
export function composerTurnBarLayout(input: {
  hasStop: boolean;
  hasInterruptSend: boolean;
  hasInject: boolean;
  paneWidth: number;
  longLabels?: boolean;
}): ComposerTurnBarMode {
  if (!input.hasStop && !input.hasInterruptSend && !input.hasInject) return 'none';
  const count = (input.hasStop ? 1 : 0) + (input.hasInterruptSend ? 1 : 0) + (input.hasInject ? 1 : 0);
  const inlineMin = count === 3 ? 430 : count === 2 ? 350 : 0;
  const extra = input.longLabels && input.hasInterruptSend ? 60 : 0;
  if (count > 1 && input.paneWidth > 0 && input.paneWidth < inlineMin + extra) return 'stacked';
  return 'inline';
}

/** 会话状态从「在飞」翻走后算不算截断证据。只在**我们自己刚发过停止**时用，
 *  否则「回合自然结束」也会被当成停止成功。 */
export function statusFlipProvesInterrupted(previous: string | null | undefined, next: string | null | undefined): boolean {
  return interruptable(previous) && !interruptable(next) && (next ?? '').trim() !== '';
}
