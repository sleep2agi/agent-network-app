// #5996 PR-B — 聊天页统一「过程」组件纯逻辑（双数据源 + DeepSeek 克制风 + 60ms 节流合并 + 零内部词 + 作用域隔离）。
//
// 职责边界：
// 1. 一个模型，两个数据源：
//    - 本机节点（Tauri Unix + local-ipc）：消费 `src/local-ipc.ts` 细粒度实时过程流（启动阶段、思考、工具调用、stdout、文本分片、轮次状态、背压 dropped）；
//    - 远程节点 / 移动端 / Windows / 本机 IPC 不可用：静默回退消费 `#5998` Hub `task_stage` 阶段事件。
// 2. 零内部词：绝不透出 `phase`、`session/load`、`ACP`、`tool_start`、`text_delta`、`turn_state` 等内部词，全部译为人话。
// 3. 性能与安全红线：
//    - `text_delta` / `stdout` / `thinking` 经 `createProcessEventBatcher` 按约 60ms 合并成一帧再渲染；
//    - 仅展示节点已脱敏内容，前端不落盘原文；单回合步骤/字符均设硬上限；重启后历史缺失时显示「过程记录未保留」；
//    - 切账号 / 切网络 / 登出立即清空全部内存过程状态，零串话。
// 纯逻辑，不 import react-native。

import type { HubTask } from './api';
import { collaborationAction, commandAction } from './chat-tool-action';
import { t } from './i18n';
import './i18n-chat';
import {
  friendlyChatRuntimeName,
  parseHubTimestampMs,
  type ChatWaitingState,
  type TaskStagePatch,
} from './chat-waiting-stage';
import type { LocalIpcEvent, LocalIpcPhase } from './local-ipc';
import {
  normalizeRemoteStageDetail,
  normalizeRemoteStageKind,
  normalizeRemoteStepCount,
  type RemoteTaskStageKind,
} from './reply-wake';

export const PROCESS_FRAME_MS = 60;
export const VISIBLE_RUNNING_STEPS = 3;
export const STDOUT_COLLAPSED_TAIL_LINES = 6;
export const MAX_STEPS_PER_TURN = 40;
export const MAX_THINKING_CHARS = 8_000;
export const MAX_STDOUT_CHARS = 12_000;
export const MAX_STDOUT_LINES = 200;
export const MAX_TOOL_DETAIL_CHARS = 2_400;
export const MAX_STREAM_PREVIEW_CHARS = 12_000;
export const MAX_TURNS_PER_CONVERSATION = 20;
export const MAX_CONVERSATIONS_PER_SCOPE = 24;
export const PROCESS_MISSING_LABEL = '过程记录未保留';
export const NEXT_STEP_THINKING_LABEL = '正在思考下一步…';

const HISTORY_INDEX_KEY_PREFIX = 'anet_chat_process_index_v1:';
const HISTORY_INDEX_CAP = 40;

export type ChatProcessSource = 'local_ipc' | 'remote_stage';
export type ChatProcessTurnStatus = 'running' | 'completed' | 'failed' | 'interrupted';
export type ChatProcessStepKind = 'stage' | 'thinking' | 'tool' | 'stdout' | 'notice';
export type ChatProcessStepStatus = 'running' | 'done' | 'error';

export interface ChatProcessStep {
  id: string;
  kind: ChatProcessStepKind;
  label: string;
  status: ChatProcessStepStatus;
  startedAtMs: number;
  durationMs: number | null;
  /** 思考正文或 stdout 文本（仅来自节点已脱敏数据，受上限裁剪）。 */
  detail?: string;
  /** 工具调用（供展开查看）：调用标识、精简参数与精简输出。 */
  toolCallId?: string | null;
  argsSummary?: string;
  outputSummary?: string;
  /** #6250 — 结构化展示：动作动词（如「读取」「执行」「搜索」）与脱敏目标摘要（如「报销汇总.xlsx」）。 */
  actionLabel?: string;
  targetLabel?: string;
  /** #6250 — 合成的活跃提示步（如「正在思考下一步…」）：不计入步骤总数，回合结束自动收起移除。 */
  ephemeral?: boolean;
}

export interface ChatProcessTurn {
  taskId: string;
  source: ChatProcessSource;
  status: ChatProcessTurnStatus;
  runtimeName: string | null;
  startedAtMs: number;
  endedAtMs: number | null;
  durationMs: number | null;
  headline: string;
  steps: ChatProcessStep[];
  /** 流式正文分片（来自本机 IPC `text_delta`，60ms 合帧，有界裁剪）。 */
  streamedText: string;
  /** 慢启动温和提示（远程或本机启动阶段超 5 秒）。 */
  slowStartHint: boolean;
  /** 本机 IPC 背压丢弃条数。 */
  droppedCount: number;
  /** 远程节点累计上报步数（可选，优先于本地仅观察到的步数用于摘要计数）。 */
  reportedStepCount?: number | null;
  /** Real Hub stage timestamp. Never substitute mount time or a polling tick. */
  lastStageAtMs?: number | null;
  /** 重启后仅存任务索引、无内存过程明细时为 true，UI 显示「过程记录未保留」。 */
  historyMissing?: boolean;
}

// ── 1. 零内部词人话映射 ──

const INTERNAL_JARGON_RE = /\b(?:session\/load|tool_start|tool_end|text_delta|turn_state|loading_session|setting_model|running_tool|runtime_submitted_at|consumed_at|local_ipc|local-ipc|phase|ACP)\b/gi;

function safeStr(raw: unknown): string {
  return typeof raw === 'string' ? raw : '';
}

function clampTail(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `…\n${text.slice(text.length - maxChars)}`;
}

function clampHead(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}…`;
}

/** 仅提取文件名，绝不把本机绝对路径暴露给过程标题。 */
export function shortTargetName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = trimmed.replace(/\\/g, '/').replace(/\/+$/, '');
  const base = normalized.split('/').pop()?.trim() ?? '';
  if (!base || base === '.' || base === '..') return null;
  return base.length > 48 ? `${base.slice(0, 45)}…` : base;
}

/** 兜底清理内部协议词，确保用户可见文案零内部词。 */
export function stripInternalProcessJargon(text: string, fallback = '处理中'): string {
  const cleaned = text.replace(INTERNAL_JARGON_RE, '').replace(/\s{2,}/g, ' ').trim();
  return cleaned || fallback;
}

export function humanizeProcessPhase(
  phase: LocalIpcPhase | 'delivered' | 'starting' | string,
  runtimeName?: string | null,
): string {
  const rt = runtimeName?.trim() || null;
  switch (phase) {
    case 'delivered':
      return '已送达，等待响应';
    case 'spawning':
    case 'starting':
      return rt ? `正在启动 ${rt}` : '正在启动 AI';
    case 'connecting':
      return rt ? `正在连接 ${rt}` : '正在连接 AI';
    case 'loading_session':
      return '正在恢复对话上下文';
    case 'setting_model':
      return '正在准备模型';
    case 'prompting':
    case 'thinking':
      return '正在思考…';
    case 'running_tool':
      return '正在使用工具';
    case 'streaming':
      return '正在回复…';
    case 'idle':
      return '已完成';
    default:
      return '正在思考…';
  }
}

function extractToolTarget(data: Record<string, unknown>): string | null {
  const direct = data.path ?? data.file ?? data.filename ?? data.target ?? data.query ?? data.url;
  const fromDirect = shortTargetName(direct);
  if (fromDirect) return fromDirect;
  const args = data.args ?? data.input ?? data.arguments;
  if (args && typeof args === 'object' && !Array.isArray(args)) {
    const obj = args as Record<string, unknown>;
    const candidate = obj.path ?? obj.Path ?? obj.file_path ?? obj.file ?? obj.TargetFile ?? obj.target ?? obj.filename;
    const fromArgs = shortTargetName(candidate);
    if (fromArgs) return fromArgs;
  }
  return null;
}

export function humanizeToolLabel(
  rawToolName: unknown,
  data: Record<string, unknown> = {},
  running = true,
): string {
  const raw = safeStr(rawToolName).trim();
  const lower = raw.toLowerCase();
  const target = extractToolTarget(data);
  const prefix = running ? '正在' : '';

  if (/(?:^|_|\.)(read|view|cat|open)_?file$|^read$|^view_file$/.test(lower)) {
    return target ? `${prefix}读取文件 ${target}` : `${prefix}读取文件`;
  }
  if (/(?:edit|write|replace|patch|create)_?file|^edit$|^write$|^apply_patch$/.test(lower)) {
    return target ? `${prefix}编辑文件 ${target}` : `${prefix}编辑文件`;
  }
  if (/^(?:command|command_execution|exec_command)$/.test(lower)) {
    return prefix + commandAction(data.summary).action;
  }
  if (/(?:run_?command|bash|shell|exec|terminal)/.test(lower)) {
    return `${prefix}运行命令`;
  }
  if (/(?:grep|glob|find|search_?code|ripgrep|list_?dir)/.test(lower)) {
    return `${prefix}搜索代码`;
  }
  if (/(?:web_?search|search_?web|fetch_?url|browse)/.test(lower)) {
    return `${prefix}查询资料`;
  }
  const collaboration = collaborationAction(lower);
  if (collaboration) return prefix + collaboration.action;

  const friendly = stripInternalProcessJargon(
    raw
      .replace(/^(?:default_api:|mcp_[a-z0-9]+_)/i, '')
      .replace(/[_./-]+/g, ' '),
    '',
  );
  if (friendly && /^[A-Za-z0-9\u4e00-\u9fa5 ]{1,36}$/.test(friendly)) {
    return target ? `${prefix}调用 ${friendly}（${target}）` : `${prefix}调用 ${friendly}`;
  }
  return `${prefix}执行工具`;
}

/** 将本机控制降级错误码映射为明确的人话提示。 */
export function describeProcessControlDegrade(code?: string | null): string {
  switch ((code ?? '').trim()) {
    case 'not_supported':
      return '这个 AI 不支持在本机打断，可以在聊天里点停止';
    case 'no_active_turn':
      return '当前没有正在进行的回合';
    case 'rate_limited':
      return '操作太频繁，请稍后再试';
    case 'disconnected':
    case 'not_local':
    case 'unsupported':
      return '本机连接已切换，请在聊天里点停止';
    default:
      return '暂无法在本机打断，可以在聊天里点停止';
  }
}

function summarizeUnknownPayload(raw: unknown, maxChars = MAX_TOOL_DETAIL_CHARS): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  let text: string;
  if (typeof raw === 'string') {
    text = raw.trim();
  } else {
    try {
      text = JSON.stringify(raw, null, 2);
    } catch {
      return undefined;
    }
  }
  if (!text) return undefined;
  return clampHead(text, maxChars);
}

// ── 2. 统一过程状态创建与归约 ──

export function createEmptyProcessTurn(input: {
  taskId: string;
  source: ChatProcessSource;
  runtime?: string | null;
  startedAtMs?: number;
  headline?: string;
}): ChatProcessTurn {
  const runtimeName = friendlyChatRuntimeName(input.runtime);
  const startedAtMs = input.startedAtMs ?? Date.now();
  return {
    taskId: input.taskId,
    source: input.source,
    status: 'running',
    runtimeName,
    startedAtMs,
    endedAtMs: null,
    durationMs: null,
    headline: input.headline ?? humanizeProcessPhase('thinking', runtimeName),
    steps: [],
    streamedText: '',
    slowStartHint: false,
    droppedCount: 0,
  };
}

function parseEventTs(ts: string, fallbackMs: number): number {
  const parsed = parseHubTimestampMs(ts);
  return parsed ?? fallbackMs;
}

function enforceStepCap(steps: ChatProcessStep[]): ChatProcessStep[] {
  if (steps.length <= MAX_STEPS_PER_TURN) return steps;
  return steps.slice(steps.length - MAX_STEPS_PER_TURN);
}

function appendStdoutBounded(prev: string, chunk: string): string {
  const combined = prev ? `${prev}${chunk}` : chunk;
  const clamped = clampTail(combined, MAX_STDOUT_CHARS);
  const lines = clamped.split('\n');
  if (lines.length <= MAX_STDOUT_LINES) return clamped;
  return `…\n${lines.slice(lines.length - MAX_STDOUT_LINES).join('\n')}`;
}

function finishOpenStageSteps(steps: ChatProcessStep[], atMs: number): ChatProcessStep[] {
  let changed = false;
  const next = steps.map(step => {
    if (step.kind === 'stage' && step.status === 'running') {
      changed = true;
      return {
        ...step,
        status: 'done' as const,
        durationMs: Math.max(0, atMs - step.startedAtMs),
      };
    }
    return step;
  });
  return changed ? next : steps;
}

/** 将一条本机 IPC 事件归约进当前回合过程状态（纯函数，不可变更新）。 */
export function reduceLocalIpcEvent(
  prev: ChatProcessTurn,
  event: LocalIpcEvent,
  opts?: { runtime?: string | null; nowMs?: number },
): ChatProcessTurn {
  const atMs = parseEventTs(event.ts, opts?.nowMs ?? Date.now());
  const runtimeName = prev.runtimeName ?? friendlyChatRuntimeName(opts?.runtime);
  const data = event.data ?? {};
  const stepId = `ipc-${event.seq}-${event.kind}`;

  switch (event.kind) {
    case 'phase': {
      const rawPhase = safeStr(data.phase || data.state).trim() || 'thinking';
      const label = humanizeProcessPhase(rawPhase, runtimeName);
      let steps = finishOpenStageSteps(prev.steps, atMs);
      const last = steps[steps.length - 1];
      if (rawPhase !== 'idle' && (!last || last.kind !== 'stage' || last.label !== label)) {
        steps = enforceStepCap([
          ...steps,
          {
            id: stepId,
            kind: 'stage',
            label,
            status: 'running',
            startedAtMs: atMs,
            durationMs: null,
          },
        ]);
      }
      return {
        ...prev,
        runtimeName,
        headline: rawPhase === 'idle' ? prev.headline : label,
        steps,
      };
    }

    case 'thinking': {
      const chunk = safeStr(data.text ?? data.delta ?? data.content);
      const steps = finishOpenStageSteps(prev.steps, atMs);
      const last = steps[steps.length - 1];
      let nextSteps: ChatProcessStep[];
      if (last && last.kind === 'thinking' && last.status === 'running') {
        const merged = clampTail((last.detail ?? '') + chunk, MAX_THINKING_CHARS);
        nextSteps = [
          ...steps.slice(0, -1),
          {
            ...last,
            detail: merged,
            durationMs: Math.max(0, atMs - last.startedAtMs),
          },
        ];
      } else {
        nextSteps = enforceStepCap([
          ...steps,
          {
            id: stepId,
            kind: 'thinking',
            label: '思考过程',
            status: 'running',
            startedAtMs: atMs,
            durationMs: null,
            detail: clampTail(chunk, MAX_THINKING_CHARS),
          },
        ]);
      }
      return {
        ...prev,
        runtimeName,
        headline: '正在思考…',
        steps: nextSteps,
      };
    }

    case 'tool_start': {
      const toolName = data.tool ?? data.name ?? data.tool_name;
      const callId = safeStr(data.call_id ?? data.tool_call_id ?? data.id).trim() || null;
      const label = humanizeToolLabel(toolName, data, true);
      const argsSummary = summarizeUnknownPayload(data.args ?? data.input ?? data.arguments ?? data.summary);
      // 结束之前悬空的思考/阶段步骤
      const closed = prev.steps.map(s =>
        (s.kind === 'stage' || s.kind === 'thinking') && s.status === 'running'
          ? { ...s, status: 'done' as const, durationMs: Math.max(0, atMs - s.startedAtMs) }
          : s,
      );
      const nextSteps = enforceStepCap([
        ...closed,
        {
          id: stepId,
          kind: 'tool',
          label,
          status: 'running',
          startedAtMs: atMs,
          durationMs: null,
          toolCallId: callId,
          ...(argsSummary ? { argsSummary } : {}),
        },
      ]);
      return {
        ...prev,
        runtimeName,
        headline: label,
        steps: nextSteps,
      };
    }

    case 'tool_end': {
      const callId = safeStr(data.call_id ?? data.tool_call_id ?? data.id).trim() || null;
      const toolName = data.tool ?? data.name ?? data.tool_name;
      const failed = data.ok === false || data.error != null || safeStr(data.status).toLowerCase() === 'error';
      const explicitDuration = typeof data.duration_ms === 'number' && Number.isFinite(data.duration_ms) && data.duration_ms >= 0
        ? Math.round(data.duration_ms)
        : null;
      const outputSummary = summarizeUnknownPayload(data.output ?? data.result ?? data.summary ?? data.error);

      let matchIdx = -1;
      for (let i = prev.steps.length - 1; i >= 0; i--) {
        const s = prev.steps[i]!;
        if (s.kind !== 'tool' || s.status !== 'running') continue;
        if (callId && s.toolCallId && s.toolCallId === callId) {
          matchIdx = i;
          break;
        }
        if (matchIdx === -1) matchIdx = i;
      }

      let nextSteps: ChatProcessStep[];
      if (matchIdx >= 0) {
        const existing = prev.steps[matchIdx]!;
        const doneLabel = existing.label.startsWith('正在')
          ? existing.label.slice(2)
          : existing.label;
        const updated: ChatProcessStep = {
          ...existing,
          label: doneLabel || humanizeToolLabel(toolName, data, false),
          status: failed ? 'error' : 'done',
          durationMs: explicitDuration ?? Math.max(0, atMs - existing.startedAtMs),
          ...(outputSummary ? { outputSummary } : {}),
        };
        nextSteps = [
          ...prev.steps.slice(0, matchIdx),
          updated,
          ...prev.steps.slice(matchIdx + 1),
        ];
      } else {
        nextSteps = enforceStepCap([
          ...prev.steps,
          {
            id: stepId,
            kind: 'tool',
            label: humanizeToolLabel(toolName, data, false),
            status: failed ? 'error' : 'done',
            startedAtMs: atMs,
            durationMs: explicitDuration ?? 0,
            toolCallId: callId,
            ...(outputSummary ? { outputSummary } : {}),
          },
        ]);
      }
      return {
        ...prev,
        runtimeName,
        headline: '正在思考…',
        steps: nextSteps,
      };
    }

    case 'stdout': {
      const chunk = safeStr(data.text ?? data.chunk ?? data.line ?? data.data);
      if (!chunk) return prev;
      const last = prev.steps[prev.steps.length - 1];
      let nextSteps: ChatProcessStep[];
      if (last && last.kind === 'stdout') {
        nextSteps = [
          ...prev.steps.slice(0, -1),
          {
            ...last,
            detail: appendStdoutBounded(last.detail ?? '', chunk),
            durationMs: Math.max(0, atMs - last.startedAtMs),
          },
        ];
      } else {
        nextSteps = enforceStepCap([
          ...prev.steps,
          {
            id: stepId,
            kind: 'stdout',
            label: '命令输出',
            status: 'running',
            startedAtMs: atMs,
            durationMs: null,
            detail: appendStdoutBounded('', chunk),
          },
        ]);
      }
      return {
        ...prev,
        runtimeName,
        steps: nextSteps,
      };
    }

    case 'text_delta': {
      const chunk = safeStr(data.text ?? data.delta ?? data.content);
      if (!chunk) return prev;
      const closed = prev.steps.map(s =>
        s.status === 'running' && (s.kind === 'stage' || s.kind === 'thinking' || s.kind === 'stdout')
          ? { ...s, status: 'done' as const, durationMs: Math.max(0, atMs - s.startedAtMs) }
          : s,
      );
      return {
        ...prev,
        runtimeName,
        headline: '正在回复…',
        steps: closed,
        streamedText: clampTail(prev.streamedText + chunk, MAX_STREAM_PREVIEW_CHARS),
      };
    }

    case 'dropped': {
      const count = typeof data.count === 'number' && Number.isFinite(data.count) && data.count > 0
        ? Math.floor(data.count)
        : 1;
      const totalDropped = prev.droppedCount + count;
      const noticeLabel = `部分高频过程输出已自动精简（省略 ${totalDropped} 条）`;
      const idx = prev.steps.findIndex(s => s.kind === 'notice' && s.label.startsWith('部分高频过程输出'));
      let nextSteps: ChatProcessStep[];
      if (idx >= 0) {
        nextSteps = [
          ...prev.steps.slice(0, idx),
          { ...prev.steps[idx]!, label: noticeLabel, status: 'done' },
          ...prev.steps.slice(idx + 1),
        ];
      } else {
        nextSteps = enforceStepCap([
          ...prev.steps,
          {
            id: stepId,
            kind: 'notice',
            label: noticeLabel,
            status: 'done',
            startedAtMs: atMs,
            durationMs: null,
          },
        ]);
      }
      return {
        ...prev,
        droppedCount: totalDropped,
        steps: nextSteps,
      };
    }

    case 'turn_state': {
      const rawState = safeStr(data.state ?? data.status).trim().toLowerCase();
      if (rawState === 'started' || rawState === 'running' || rawState === 'working') {
        return {
          ...prev,
          status: 'running',
          runtimeName,
        };
      }
      const nextStatus: ChatProcessTurnStatus =
        rawState === 'failed' || rawState === 'error'
          ? 'failed'
          : rawState === 'interrupted' || rawState === 'cancelled' || rawState === 'canceled' || rawState === 'stopped'
            ? 'interrupted'
            : 'completed';
      return finalizeProcessTurn(prev, nextStatus, atMs);
    }

    default:
      return prev;
  }
}

/** 结束回合（收到回复或终态事件），收口所有运行中步骤并计算总耗时。 */
export function finalizeProcessTurn(
  turn: ChatProcessTurn,
  status: Exclude<ChatProcessTurnStatus, 'running'> = 'completed',
  endedAtMs = Date.now(),
): ChatProcessTurn {
  const closedSteps = turn.steps
    .filter(s => !s.ephemeral)
    .map(s => {
      if (s.status !== 'running') return s;
      const doneLabel = s.kind === 'tool' && s.label.startsWith('正在') ? s.label.slice(2) : s.label;
      const doneAction = s.kind === 'tool' && s.actionLabel?.startsWith('正在')
        ? s.actionLabel.slice(2)
        : s.actionLabel;
      return {
        ...s,
        label: doneLabel,
        ...(doneAction !== undefined ? { actionLabel: doneAction } : {}),
        status: status === 'failed' ? ('error' as const) : ('done' as const),
        durationMs: s.durationMs ?? Math.max(0, endedAtMs - s.startedAtMs),
      };
    });
  const durationMs = Math.max(0, endedAtMs - turn.startedAtMs);
  return {
    ...turn,
    status,
    endedAtMs,
    durationMs,
    headline: status === 'interrupted' ? '已停止' : status === 'failed' ? '处理失败' : '已完成',
    steps: closedSteps,
  };
}

function remoteStageFallbackLabel(stage: RemoteTaskStageKind | null | undefined): string {
  switch (stage) {
    case 'starting':
      return '正在准备运行环境…';
    case 'tool':
      return '正在使用工具…';
    case 'responding':
      return '正在生成回复…';
    case 'thinking':
    default:
      return '思考 / 执行中…';
  }
}

function remoteStageToStepKind(stage: RemoteTaskStageKind | null | undefined): ChatProcessStepKind {
  if (stage === 'thinking') return 'thinking';
  if (stage === 'tool') return 'tool';
  return 'stage';
}

function sanitizeRemoteStepLabel(detail: string | null | undefined, stage: RemoteTaskStageKind | null | undefined): string {
  const normalized = normalizeRemoteStageDetail(detail);
  const fallback = remoteStageFallbackLabel(stage);
  if (!normalized) return fallback;
  return stripInternalProcessJargon(normalized, fallback);
}

// ── #6250: 远程工具步骤起止解析、成对合并与友好中文动词 + 目标格式化 ──

type RemoteToolPhase = 'start' | 'done' | 'error' | 'plain';

interface ParsedRemoteToolDetail {
  phase: RemoteToolPhase;
  rawBody: string;
  rawTool: string | null;
  canonicalToolKey: string | null;
  target: string | null;
}

const MAX_TOOL_TARGET_CHARS = 80;

const KNOWN_TOOL_PREFIX_SET = new Set([
  'read', 'read_file', 'view_file', 'cat', 'open_file',
  'edit', 'edit_file', 'replace_file', 'replace_file_content', 'multi_replace_file_content', 'patch', 'apply_patch', 'file_change', 'multi_edit',
  'write', 'write_file', 'create_file', 'write_to_file',
  'delete', 'delete_file', 'remove_file',
  'move', 'move_file', 'rename_file',
  'bash', 'shell', 'exec', 'terminal', 'command', 'exec_command', 'run_command', 'command_execution', 'execute',
  'grep', 'ripgrep', 'search', 'search_code', 'grep_search', 'find_by_name',
  'glob', 'find', 'list_dir', 'ls', 'listdir',
  'webfetch', 'web_fetch', 'fetch_url', 'fetch', 'web_search', 'search_web', 'browse', 'read_url_content',
  'todowrite', 'todo_write', 'update_plan',
  'task', 'agent', 'subagent', 'invoke_subagent',
]);

const KNOWN_CLI_COMMAND_PREFIX_SET = new Set([
  'python', 'python3', 'node', 'bun', 'npm', 'npx', 'pnpm', 'yarn', 'git',
  'pytest', 'cargo', 'go', 'curl', 'sh', 'zsh', 'awk', 'sed', 'rg', 'docker', 'kubectl',
]);

function normalizeCanonicalToolKey(rawTool: string | null): string | null {
  if (!rawTool) return null;
  const cleaned = rawTool.trim().replace(/^default_api:/i, '').toLowerCase();
  if (!cleaned) return null;
  if (/^(?:read|view|cat|open)_?file$|^read$|^读取文件$/.test(cleaned)) return 'read';
  if (/^(?:edit|replace|multi_replace|patch|apply_patch|multi_edit)(?:_file(?:_content)?)?$|^file_change$|^编辑文件$/.test(cleaned)) return 'edit';
  if (/^(?:write|create)(?:_to)?_?file$|^write$/.test(cleaned)) return 'write';
  if (/^(?:delete|remove)_?file$|^delete$|^删除文件$/.test(cleaned)) return 'delete';
  if (/^(?:move|rename)_?file$|^move$|^移动文件$/.test(cleaned)) return 'move';
  if (/^(?:command|exec_command|run_?command|command_execution|bash|shell|exec|terminal|execute)$|^执行命令$/.test(cleaned)) return 'bash';
  if (/^(?:grep|ripgrep|search|search_?code|grep_?search|find_by_name)$|^搜索内容$/.test(cleaned)) return 'grep';
  if (/^(?:glob|find|list_?dir|ls)$/.test(cleaned)) return 'glob';
  if (/^(?:web_?fetch|fetch_?url|fetch|web_?search|search_?web|browse|read_url_content)$|^网络请求$/.test(cleaned)) return 'web';
  if (/^(?:todo_?write|update_plan)$/.test(cleaned)) return 'plan';
  if (/^(?:task|agent|subagent|invoke_subagent)$/.test(cleaned)) return 'subagent';
  return cleaned;
}

function isFileOrientedToolKey(toolKey: string | null): boolean {
  return toolKey === 'read' || toolKey === 'edit' || toolKey === 'write' || toolKey === 'delete' || toolKey === 'move';
}

function sanitizeToolTargetText(raw: string | null, toolKey: string | null): string | null {
  if (!raw) return null;
  let text = stripInternalProcessJargon(raw.replace(/[\r\n\t]+/g, ' ').trim(), '');
  if (!text) return null;
  if (
    isFileOrientedToolKey(toolKey)
    && (/^(?:\/|[A-Za-z]:\\|~\/)/.test(text) || /^[^ ]+\/[^ ]+$/.test(text))
    && !/\s/.test(text)
  ) {
    text = shortTargetName(text) ?? text;
  }
  if (text.length > MAX_TOOL_TARGET_CHARS) {
    text = `${text.slice(0, MAX_TOOL_TARGET_CHARS - 1).trimEnd()}…`;
  }
  return text || null;
}

/** 解析远程工具步骤原始文案（兼容 #6249 带 `·` 目标摘要与老节点裸工具名）。 */
export function parseRemoteToolStepDetail(rawDetail: string): ParsedRemoteToolDetail {
  const trimmed = rawDetail.trim();
  let phase: RemoteToolPhase = 'plain';
  let body = trimmed;

  const startMatch = trimmed.match(/^调用工具\s*[:：]\s*(.+)$/);
  const doneMatch = !startMatch ? trimmed.match(/^工具完成\s*[:：]\s*(.+)$/) : null;
  const errMatch = !startMatch && !doneMatch ? trimmed.match(/^工具异常\s*[:：]\s*(.+)$/) : null;

  if (startMatch) {
    phase = 'start';
    body = startMatch[1]!.trim();
  } else if (doneMatch) {
    phase = 'done';
    body = doneMatch[1]!.trim();
  } else if (errMatch) {
    phase = 'error';
    body = errMatch[1]!.trim();
  } else if (trimmed === '正在调用工具…' || trimmed === '正在调用工具' || trimmed === '调用工具') {
    phase = 'start';
    body = '';
  } else if (trimmed === '工具执行完成' || trimmed === '工具完成') {
    phase = 'done';
    body = '';
  } else if (trimmed === '工具执行异常' || trimmed === '工具异常') {
    phase = 'error';
    body = '';
  } else {
    return {
      phase: 'plain',
      rawBody: trimmed,
      rawTool: null,
      canonicalToolKey: null,
      target: null,
    };
  }

  if (!body) {
    return { phase, rawBody: '', rawTool: null, canonicalToolKey: null, target: null };
  }

  let rawTool: string | null = body;
  let rawTarget: string | null = null;

  // 1. #6249 标准中点分隔：`read · 报销汇总.xlsx` / `bash · python3 check.py` / `commhub/requirements_get · #6250`
  const dotIdx = body.indexOf('·');
  if (dotIdx > 0) {
    const left = body.slice(0, dotIdx).trim();
    const right = body.slice(dotIdx + 1).trim();
    if (left) {
      rawTool = left;
      rawTarget = right || null;
    }
  } else {
    // 2. 兼容老节点或空格/冒号/短横分隔：`bash python3 check.py`、`read src/a.ts`、`python3 check.py`
    const splitMatch = body.match(/^([A-Za-z0-9_./-]{1,48})(?:\s*[:：-]\s+|\s+)(.+)$/);
    if (splitMatch) {
      const head = splitMatch[1]!.trim();
      const rest = splitMatch[2]!.trim();
      const headLower = head.toLowerCase();
      if (KNOWN_TOOL_PREFIX_SET.has(headLower) || head.includes('/')) {
        rawTool = head;
        rawTarget = rest || null;
      } else if (KNOWN_CLI_COMMAND_PREFIX_SET.has(headLower)) {
        rawTool = 'bash';
        rawTarget = body;
      }
    } else if (KNOWN_CLI_COMMAND_PREFIX_SET.has(body.toLowerCase())) {
      rawTool = 'bash';
      rawTarget = body;
    }
  }

  const canonicalToolKey = normalizeCanonicalToolKey(rawTool);
  const target = sanitizeToolTargetText(rawTarget, canonicalToolKey);
  return {
    phase,
    rawBody: body,
    rawTool,
    canonicalToolKey,
    target,
  };
}

export interface FormattedRemoteToolStep {
  label: string;
  actionLabel?: string;
  targetLabel?: string;
}

/** 将已解析的远程工具步骤格式化为直观中文动词 + 目标摘要（兼容新老 Node，零内部词）。 */
export function formatRemoteToolStepDisplay(
  parsed: ParsedRemoteToolDetail,
  status: ChatProcessStepStatus,
): FormattedRemoteToolStep {
  const running = status === 'running';
  const p = running ? '正在' : '';
  const activity = parsed.canonicalToolKey === 'bash'
    ? commandAction(parsed.target)
    : collaborationAction(parsed.rawTool ?? '', parsed.target);
  if (activity) {
    const actionLabel = p + activity.action;
    return activity.target
      ? { label: actionLabel + ' ' + activity.target, actionLabel, targetLabel: activity.target }
      : { label: actionLabel, actionLabel };
  }
  const target = parsed.target;

  const pair = (verbWithTarget: string, labelWithoutTarget: string): FormattedRemoteToolStep => {
    if (target) {
      const actionLabel = stripInternalProcessJargon(`${p}${verbWithTarget}`, running ? '正在处理' : '处理');
      return {
        label: `${actionLabel} ${target}`,
        actionLabel,
        targetLabel: target,
      };
    }
    const label = stripInternalProcessJargon(`${p}${labelWithoutTarget}`, running ? '正在调用工具…' : '工具执行完成');
    return { label, actionLabel: label };
  };

  switch (parsed.canonicalToolKey) {
    case 'read':
      return pair('读取', '读取文件');
    case 'edit':
      return pair('编辑', '编辑文件');
    case 'write':
      return pair('写入', '写入文件');
    case 'delete':
      return pair('删除', '删除文件');
    case 'move':
      return pair('移动', '移动文件');
    case 'grep':
      return pair('搜索', '搜索内容');
    case 'glob':
      return pair('查找', '查找文件');
    case 'web':
      return pair('查询', '查询资料');
    case 'plan':
      return pair('更新计划', '更新计划');
    case 'subagent':
      return pair('委派', '委派子任务');
    default:
      break;
  }

  if (parsed.rawTool) {
    const cleanTool = stripInternalProcessJargon(
      parsed.rawTool
        .replace(/^(?:default_api:|mcp_[a-z0-9]+_)/i, '')
        .replace(/[_]+/g, ' '),
      '',
    );
    if (cleanTool) {
      if (target) {
        const actionLabel = `${p}调用 ${cleanTool}`;
        return {
          label: `${actionLabel} · ${target}`,
          actionLabel,
          targetLabel: target,
        };
      }
      const actionLabel = `${p}调用`;
      return {
        label: `${actionLabel} ${cleanTool}`,
        actionLabel,
        targetLabel: cleanTool,
      };
    }
  }

  if (status === 'error') return { label: '工具执行异常' };
  if (status === 'done') return { label: '工具执行完成' };
  return { label: '正在调用工具…' };
}

/** The name bar and the expanded panel use the same public action, never a raw command. */
export function formatProcessSubtitle(detail: string, fallback: string): string {
  const parsed = parseRemoteToolStepDetail(detail);
  if (parsed.phase === 'plain') return stripInternalProcessJargon(detail, fallback);
  const status = parsed.phase === 'start' ? 'running' : parsed.phase;
  const display = formatRemoteToolStepDisplay(parsed, status);
  // Keep the narrow title bar free of filenames, queries and tool parameters.
  const action = display.actionLabel ?? display.label;
  if (status === 'running') return display.targetLabel && !parsed.target ? display.label : action;
  return (status === 'error' ? '异常 · ' : '完成 · ') + action;
}

function remoteToolMatchesOpenStart(
  open: ParsedRemoteToolDetail,
  end: ParsedRemoteToolDetail,
  strict: boolean,
): boolean {
  if (open.phase !== 'start') return false;
  if (strict) {
    if (open.rawBody && end.rawBody && open.rawBody.toLowerCase() === end.rawBody.toLowerCase()) {
      return true;
    }
    if (
      open.canonicalToolKey
      && end.canonicalToolKey
      && open.canonicalToolKey === end.canonicalToolKey
      && open.target
      && end.target
      && open.target.toLowerCase() === end.target.toLowerCase()
    ) {
      return true;
    }
    return false;
  }
  // 宽松配对：同一工具名但仅起/止一侧携带目标（或结束帧是通用「工具执行完成」）
  if (!end.rawTool && !end.target) return true;
  if (
    open.canonicalToolKey
    && end.canonicalToolKey
    && open.canonicalToolKey === end.canonicalToolKey
    && (!open.target || !end.target)
  ) {
    return true;
  }
  return false;
}

function extractTaskHistoricalSteps(
  task: Pick<HubTask, 'stage_steps' | 'steps'>,
  taskId: string,
  hasSubmitted: boolean,
  fallbackMs: number,
): ChatProcessStep[] {
  const raw = Array.isArray(task.stage_steps) && task.stage_steps.length > 0
    ? task.stage_steps
    : (Array.isArray(task.steps) ? task.steps : []);
  if (raw.length === 0) return [];
  const out: ChatProcessStep[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const stage = normalizeRemoteStageKind(entry.stage);
    const rawDetail = typeof entry.detail === 'string'
      ? entry.detail
      : (typeof entry.label === 'string' ? entry.label : null);
    const normalizedDetail = normalizeRemoteStageDetail(rawDetail);
    if (!stage && !normalizedDetail) continue;
    if (stage === 'starting' && (hasSubmitted || !normalizedDetail)) continue;
    const kind: ChatProcessStepKind =
      entry.kind === 'thinking' || entry.kind === 'tool' || entry.kind === 'stage'
        ? entry.kind
        : remoteStageToStepKind(stage);
    const label = sanitizeRemoteStepLabel(rawDetail, stage);
    if (hasSubmitted && label.startsWith('正在启动')) continue;
    const startedAtMs = parseHubTimestampMs(entry.started_at)
      ?? parseHubTimestampMs(entry.at)
      ?? parseHubTimestampMs(entry.ts)
      ?? fallbackMs;
    const durationMs = typeof entry.duration_ms === 'number' && Number.isFinite(entry.duration_ms) && entry.duration_ms >= 0
      ? Math.round(entry.duration_ms)
      : null;
    const id = typeof entry.id === 'string' && entry.id.trim()
      ? entry.id.trim()
      : `${taskId}-hist-${i}`;
    const prev = out[out.length - 1];
    if (prev && prev.kind === kind && prev.label === label) continue;
    out.push({
      id,
      kind,
      label,
      status: entry.status === 'running' ? 'running' : 'done',
      startedAtMs,
      durationMs,
    });
  }
  return out;
}

interface MergedRemoteStepsResult {
  steps: ChatProcessStep[];
  collapsedPairCount: number;
  hasRunningStep: boolean;
  lastEndedAtMs: number;
}

function mergeRemoteProcessSteps(
  historicalSteps: readonly ChatProcessStep[],
  liveSteps: readonly ChatProcessStep[],
  fallbackMs: number,
): MergedRemoteStepsResult {
  if (historicalSteps.length === 0 && liveSteps.length === 0) {
    return { steps: [], collapsedPairCount: 0, hasRunningStep: false, lastEndedAtMs: fallbackMs };
  }
  let overlap = 0;
  const maxOverlap = Math.min(historicalSteps.length, liveSteps.length);
  for (let len = maxOverlap; len >= 1; len -= 1) {
    let matches = true;
    for (let k = 0; k < len; k += 1) {
      const h = historicalSteps[historicalSteps.length - len + k]!;
      const l = liveSteps[k]!;
      if (h.kind !== l.kind || h.label !== l.label) {
        matches = false;
        break;
      }
    }
    if (matches) {
      overlap = len;
      break;
    }
  }
  const combinedRaw: ChatProcessStep[] = [];
  for (const step of [...historicalSteps.slice(0, historicalSteps.length - overlap), ...liveSteps]) {
    const prev = combinedRaw[combinedRaw.length - 1];
    if (prev && prev.kind === step.kind && prev.label === step.label) continue;
    combinedRaw.push(step);
  }

  // #6250: 折叠同一次工具调用的 `调用工具: X` + `工具完成/异常: X` 为单条步骤，并锁定已完成/异常态
  interface WorkingStep {
    step: ChatProcessStep;
    parsed: ParsedRemoteToolDetail | null;
    settled: boolean;
    endedAtMs: number | null;
  }

  const working: WorkingStep[] = [];
  let collapsedPairCount = 0;

  for (const rawStep of combinedRaw) {
    const parsed = rawStep.kind === 'tool' ? parseRemoteToolStepDetail(rawStep.label) : null;
    if (parsed && (parsed.phase === 'done' || parsed.phase === 'error')) {
      let matchIdx = -1;
      for (let i = working.length - 1; i >= 0; i -= 1) {
        const w = working[i]!;
        if (!w.settled && w.parsed && remoteToolMatchesOpenStart(w.parsed, parsed, true)) {
          matchIdx = i;
          break;
        }
      }
      if (matchIdx === -1) {
        for (let i = working.length - 1; i >= 0; i -= 1) {
          const w = working[i]!;
          if (!w.settled && w.parsed && remoteToolMatchesOpenStart(w.parsed, parsed, false)) {
            matchIdx = i;
            break;
          }
        }
      }

      const terminalStatus: ChatProcessStepStatus = parsed.phase === 'error' ? 'error' : 'done';
      if (matchIdx >= 0) {
        const open = working[matchIdx]!;
        const computedDelta = rawStep.startedAtMs > open.step.startedAtMs
          ? Math.max(0, rawStep.startedAtMs - open.step.startedAtMs)
          : null;
        const durationMs = computedDelta ?? open.step.durationMs;
        const mergedParsed: ParsedRemoteToolDetail = {
          phase: parsed.phase,
          rawBody: open.parsed?.target ? open.parsed.rawBody : (parsed.rawBody || open.parsed?.rawBody || ''),
          rawTool: open.parsed?.rawTool ?? parsed.rawTool,
          canonicalToolKey: open.parsed?.canonicalToolKey ?? parsed.canonicalToolKey,
          target: open.parsed?.target ?? parsed.target,
        };
        working[matchIdx] = {
          step: {
            ...open.step,
            status: terminalStatus,
            durationMs,
          },
          parsed: mergedParsed,
          settled: true,
          endedAtMs: Math.max(open.step.startedAtMs, rawStep.startedAtMs),
        };
        collapsedPairCount += 1;
      } else {
        // 孤立的 `工具完成/异常`（前序 start 被环形缓冲裁剪或丢失）：直接落终态，绝不转圈
        working.push({
          step: {
            ...rawStep,
            status: terminalStatus,
            durationMs: null,
          },
          parsed,
          settled: true,
          endedAtMs: rawStep.startedAtMs,
        });
      }
      continue;
    }

    working.push({
      step: rawStep,
      parsed,
      settled: false,
      endedAtMs: null,
    });
  }

  const cappedWorking = working.length > MAX_STEPS_PER_TURN
    ? working.slice(working.length - MAX_STEPS_PER_TURN)
    : working;

  let hasRunningStep = false;
  let lastEndedAtMs = fallbackMs;

  const steps: ChatProcessStep[] = cappedWorking.map((item, idx) => {
    const isLast = idx === cappedWorking.length - 1;
    let status: ChatProcessStepStatus;
    let durationMs: number | null;

    if (item.settled) {
      // #6250: 已明确完成或异常的工具步骤严格保持 done/error，绝不被末行强改回 running！
      status = item.step.status === 'error' ? 'error' : 'done';
      durationMs = item.step.durationMs;
    } else if (isLast) {
      status = 'running';
      durationMs = null;
      hasRunningStep = true;
    } else {
      const next = cappedWorking[idx + 1]!;
      status = item.step.status === 'error' ? 'error' : 'done';
      durationMs = item.step.durationMs !== null
        ? item.step.durationMs
        : (next.step.startedAtMs >= item.step.startedAtMs ? Math.max(0, next.step.startedAtMs - item.step.startedAtMs) : null);
    }

    const endCandidate = item.endedAtMs ?? (durationMs !== null ? item.step.startedAtMs + durationMs : item.step.startedAtMs);
    if (endCandidate > lastEndedAtMs) lastEndedAtMs = endCandidate;

    if (item.parsed && item.parsed.phase !== 'plain') {
      const display = formatRemoteToolStepDisplay(item.parsed, status);
      return {
        ...item.step,
        label: display.label,
        ...(display.actionLabel ? { actionLabel: display.actionLabel } : {}),
        ...(display.targetLabel ? { targetLabel: display.targetLabel } : {}),
        status,
        durationMs,
      };
    }

    return {
      ...item.step,
      status,
      durationMs,
    };
  });

  return { steps, collapsedPairCount, hasRunningStep, lastEndedAtMs };
}

/** 从远程 `#5998` / `#6006` / `#6025` / `#6056` `task_stage` 等待态构造统一过程模型（与本机共用同一组件与人话文案）。 */
export function buildRemoteProcessTurn(input: {
  taskId: string;
  waiting: ChatWaitingState;
  task: Pick<
    HubTask,
    | 'created_at'
    | 'delivered_at'
    | 'started_at'
    | 'queue_ahead'
    | 'runtime_submitted_at'
    | 'consumed_at'
    | 'stage'
    | 'detail'
    | 'step_count'
    | 'stage_updated_at'
    | 'stage_steps'
    | 'steps'
  >;
  remoteSteps?: readonly ChatProcessStep[];
  nowMs?: number;
}): ChatProcessTurn {
  const { taskId, waiting, task, remoteSteps } = input;
  const nowMs = input.nowMs ?? Date.now();
  const createdMs = parseHubTimestampMs(task.delivered_at) ?? parseHubTimestampMs(task.created_at) ?? nowMs;
  const startedMs = parseHubTimestampMs(task.started_at);
  const submittedMs = parseHubTimestampMs(task.runtime_submitted_at);
  const consumedMs = parseHubTimestampMs(task.consumed_at);
  const rt = waiting.runtimeName;
  const reportedStage = waiting.remoteStage ?? normalizeRemoteStageKind(task.stage);
  const staleStart = rt === 'OpenCode' && reportedStage === 'starting' && consumedMs !== null;
  const remoteStage = staleStart ? 'thinking' : reportedStage;
  const remoteDetail = staleStart ? null : waiting.detail ?? normalizeRemoteStageDetail(task.detail);
  const reportedStepCount = waiting.stepCount ?? normalizeRemoteStepCount(task.step_count);
  const isRemoteExecuting = remoteStage === 'thinking' || remoteStage === 'tool' || remoteStage === 'responding';
  // #6006 根治「假正在启动」：只要 runtime_submitted_at / consumed_at 已落盘或收到远程执行态，
  // 绝不可再回显「正在启动」或慢启动提示（即使调用方误传 starting，也强制按已提交执行处理）。
  const hasSubmitted = Boolean(submittedMs !== null || consumedMs !== null || waiting.stage === 'thinking' || isRemoteExecuting);
  const awaitingOpenCode = rt === 'OpenCode' && consumedMs === null && !isRemoteExecuting
    && (waiting.stage === 'submitted' || waiting.stage === 'awaiting');
  const effectiveStage = hasSubmitted && !awaitingOpenCode ? 'thinking' : waiting.stage;
  const slowStartHint = effectiveStage === 'starting' && !hasSubmitted && waiting.showSlowHint;
  // #6025: 一旦任务真正进入执行（带 started_at），计时起点锚定在 started_at，不把排队等待时间算进启动/思考耗时。
  const runOriginMs = rt === 'OpenCode' && consumedMs !== null ? consumedMs
    : effectiveStage === 'starting' || effectiveStage === 'thinking'
    ? (startedMs ?? createdMs)
    : createdMs;

  const rawLiveSteps = remoteSteps && remoteSteps.length > 0 ? [...remoteSteps] : [];
  const filteredLiveSteps = hasSubmitted
    ? rawLiveSteps.filter(step => !step.label.startsWith('正在启动'))
    : rawLiveSteps;
  const historicalSteps = extractTaskHistoricalSteps(task, taskId, hasSubmitted, runOriginMs);
  const mergedRemote = mergeRemoteProcessSteps(historicalSteps, filteredLiveSteps, runOriginMs);
  const liveRemoteSteps = mergedRemote.steps;
  let steps: ChatProcessStep[];
  let headline: string;
  let effectiveReportedStepCount = reportedStepCount;

  if (effectiveStage === 'thinking' && liveRemoteSteps.length > 0) {
    if (!mergedRemote.hasRunningStep) {
      // #6250: 所有已记录工具均已完成/异常，但任务仍在运行（模型长思考/等待响应）→ 补温和活跃态，不卡在旧工具上
      steps = enforceStepCap([
        ...liveRemoteSteps,
        {
          id: `${taskId}-next-thinking`,
          kind: 'stage',
          label: NEXT_STEP_THINKING_LABEL,
          status: 'running',
          startedAtMs: mergedRemote.lastEndedAtMs,
          durationMs: null,
          ephemeral: true,
        },
      ]);
      headline = NEXT_STEP_THINKING_LABEL;
    } else {
      steps = liveRemoteSteps;
      const latestStep = liveRemoteSteps[liveRemoteSteps.length - 1]!;
      headline = latestStep.label || remoteStageFallbackLabel(remoteStage);
    }
    if (effectiveReportedStepCount !== null && mergedRemote.collapsedPairCount > 0) {
      const realStepCount = liveRemoteSteps.length;
      effectiveReportedStepCount = Math.max(realStepCount, effectiveReportedStepCount - mergedRemote.collapsedPairCount);
    }
  } else if (effectiveStage === 'thinking') {
    const execStartMs = consumedMs ?? submittedMs ?? nowMs;
    const rawExecLabel = remoteDetail
      ? sanitizeRemoteStepLabel(remoteDetail, remoteStage)
      : remoteStageFallbackLabel(remoteStage);
    const parsedSingleTool = remoteStage === 'tool' && remoteDetail
      ? parseRemoteToolStepDetail(rawExecLabel)
      : null;
    const baseSteps: ChatProcessStep[] = [
      {
        id: `${taskId}-delivered`,
        kind: 'stage',
        label: '消息已送达节点',
        status: 'done',
        startedAtMs: createdMs,
        durationMs: submittedMs !== null ? Math.max(0, submittedMs - runOriginMs) : null,
      },
      {
        id: `${taskId}-submitted`,
        kind: 'stage',
        label: rt ? `已提交给 ${rt}` : '已提交给 AI',
        status: 'done',
        startedAtMs: submittedMs ?? runOriginMs,
        durationMs: consumedMs !== null && submittedMs !== null ? Math.max(0, consumedMs - submittedMs) : null,
      },
    ];
    if (parsedSingleTool && (parsedSingleTool.phase === 'done' || parsedSingleTool.phase === 'error')) {
      const toolStatus: ChatProcessStepStatus = parsedSingleTool.phase === 'error' ? 'error' : 'done';
      const display = formatRemoteToolStepDisplay(parsedSingleTool, toolStatus);
      steps = [
        ...baseSteps,
        {
          id: `${taskId}-executing`,
          kind: 'tool',
          label: display.label,
          ...(display.actionLabel ? { actionLabel: display.actionLabel } : {}),
          ...(display.targetLabel ? { targetLabel: display.targetLabel } : {}),
          status: toolStatus,
          startedAtMs: execStartMs,
          durationMs: null,
        },
        {
          id: `${taskId}-next-thinking`,
          kind: 'stage',
          label: NEXT_STEP_THINKING_LABEL,
          status: 'running',
          startedAtMs: execStartMs,
          durationMs: null,
          ephemeral: true,
        },
      ];
      headline = NEXT_STEP_THINKING_LABEL;
    } else if (parsedSingleTool && parsedSingleTool.phase === 'start') {
      const display = formatRemoteToolStepDisplay(parsedSingleTool, 'running');
      steps = [
        ...baseSteps,
        {
          id: `${taskId}-executing`,
          kind: 'tool',
          label: display.label,
          ...(display.actionLabel ? { actionLabel: display.actionLabel } : {}),
          ...(display.targetLabel ? { targetLabel: display.targetLabel } : {}),
          status: 'running',
          startedAtMs: execStartMs,
          durationMs: null,
        },
      ];
      headline = display.label;
    } else {
      steps = [
        ...baseSteps,
        {
          id: `${taskId}-executing`,
          kind: remoteStageToStepKind(remoteStage),
          label: rawExecLabel,
          status: 'running',
          startedAtMs: execStartMs,
          durationMs: null,
        },
      ];
      headline = rawExecLabel;
    }
  } else if (effectiveStage === 'starting') {
    const startLabel = rt ? `正在启动 ${rt}` : '正在启动 AI';
    steps = [
      {
        id: `${taskId}-delivered`,
        kind: 'stage',
        label: '消息已送达节点',
        status: 'done',
        startedAtMs: createdMs,
        durationMs: null,
      },
      {
        id: `${taskId}-starting`,
        kind: 'stage',
        label: startLabel,
        status: 'running',
        startedAtMs: runOriginMs,
        durationMs: null,
      },
    ];
    headline = startLabel;
  } else if (effectiveStage === 'queued' || awaitingOpenCode) {
    const queuedLabel = effectiveStage === 'submitted' ? t('chat.waiting.openCodeSubmitted')
      : effectiveStage === 'awaiting' ? t('chat.waiting.openCodeAwaiting')
      : rt === 'OpenCode' ? t('chat.waiting.openCodeQueued') : t('chat.waiting.queued');
    steps = [
      {
        id: `${taskId}-queued`,
        kind: 'stage',
        label: queuedLabel,
        status: 'running',
        startedAtMs: createdMs,
        durationMs: null,
      },
    ];
    headline = queuedLabel;
  } else {
    steps = [
      {
        id: `${taskId}-delivered`,
        kind: 'stage',
        label: '消息已送达节点',
        status: 'running',
        startedAtMs: createdMs,
        durationMs: null,
      },
    ];
    headline = '已送达，等待响应';
  }

  return {
    taskId,
    source: 'remote_stage',
    status: 'running',
    runtimeName: rt,
    startedAtMs: runOriginMs,
    endedAtMs: null,
    durationMs: null,
    headline,
    steps,
    streamedText: '',
    slowStartHint,
    droppedCount: 0,
    reportedStepCount: effectiveReportedStepCount,
    lastStageAtMs: parseHubTimestampMs(waiting.stageUpdatedAt) ?? parseHubTimestampMs(task.stage_updated_at),
  };
}

// ── 3. DeepSeek 克制风显示计算 ──

export function formatDurationSeconds(ms: number | null | undefined): string {
  const safe = typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? ms : 0;
  const sec = Math.max(1, Math.round(safe / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem > 0 ? `${min}m${rem}s` : `${min}m`;
}

export function formatStepDuration(ms: number | null | undefined): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
}

function countMeaningfulSteps(steps: readonly ChatProcessStep[]): number {
  let count = 0;
  for (const s of steps) {
    if (!s.ephemeral) count += 1;
  }
  return count;
}

/** 运行中头部一行：`正在思考… · 3 个步骤 · 12s`。 */
export function formatRunningSummary(turn: ChatProcessTurn, nowMs = Date.now()): string {
  const elapsedMs = Math.max(0, nowMs - turn.startedAtMs);
  const reported = typeof turn.reportedStepCount === 'number' && Number.isFinite(turn.reportedStepCount) && turn.reportedStepCount > 0
    ? Math.floor(turn.reportedStepCount)
    : 0;
  const stepCount = Math.max(1, countMeaningfulSteps(turn.steps), reported);
  const head = stripInternalProcessJargon(turn.headline, '思考 / 执行中…');
  return `${head} · ${stepCount} 个步骤 · ${formatDurationSeconds(elapsedMs)}`;
}

/** 完成后自动收起灰字一行：`已思考 18 秒 · 5 个步骤`（缺失时返回「过程记录未保留」）。 */
export function formatCompletedSummary(turn: ChatProcessTurn): string {
  if (turn.historyMissing) return PROCESS_MISSING_LABEL;
  const elapsedSec = Math.max(1, Math.round((turn.durationMs ?? 0) / 1000));
  const reported = typeof turn.reportedStepCount === 'number' && Number.isFinite(turn.reportedStepCount) && turn.reportedStepCount > 0
    ? Math.floor(turn.reportedStepCount)
    : 0;
  const stepCount = Math.max(1, countMeaningfulSteps(turn.steps), reported);
  if (turn.status === 'interrupted') {
    return `已停止 · ${elapsedSec} 秒 · ${stepCount} 个步骤`;
  }
  if (turn.status === 'failed') {
    return `处理未完成 · ${elapsedSec} 秒 · ${stepCount} 个步骤`;
  }
  return `已思考 ${elapsedSec} 秒 · ${stepCount} 个步骤`;
}

/** 运行中默认最多露出最近 3 步，其余自动折叠。 */
export function selectVisibleRunningSteps<T>(
  steps: readonly T[],
  showAll: boolean,
  limit = VISIBLE_RUNNING_STEPS,
): { hiddenCount: number; visibleSteps: readonly T[] } {
  if (showAll || steps.length <= limit) {
    return { hiddenCount: 0, visibleSteps: steps };
  }
  return {
    hiddenCount: steps.length - limit,
    visibleSteps: steps.slice(steps.length - limit),
  };
}

export interface ProcessActivityRow {
  step: ChatProcessStep;
  repeats: number;
}

/** Presentation only. Keep each recorded step (including its own duration)
 * in the turn, and never collapse errors, active calls or distinct targets. */
export function processActivityRows(turn: ChatProcessTurn, showAll: boolean) {
  const running = turn.status === 'running';
  const remote = turn.source === 'remote_stage';
  const rows: ProcessActivityRow[] = [];
  let total = 0;
  let lastTool: ChatProcessStep | null = null;
  for (const step of turn.steps) {
    if (remote && step.ephemeral && step.label === turn.headline) continue;
    total++;
    if (step.kind === 'tool' && step.status !== 'running') lastTool = step;
    const prev = rows[rows.length - 1];
    if (!showAll && remote && step.kind === 'tool' && step.status === 'done'
      && !step.argsSummary && !step.outputSummary && prev?.step.kind === 'tool'
      && !prev.step.argsSummary && !prev.step.outputSummary
      && prev.step.status === 'done' && prev.step.label === step.label) {
      prev.repeats++;
      // Use the most recent duration. Adding timings would double-count concurrent work.
      prev.step = step;
    } else {
      rows.push({ step, repeats: 1 });
    }
  }
  const { visibleSteps: visible } = selectVisibleRunningSteps(rows, !running || showAll);
  return { visible, total, lastTool, canToggle: total > visible.length || showAll };
}

/** Last observed activity, not an estimate of how much work remains. */
export function processQuietTime(turn: ChatProcessTurn, nowMs: number): string | null {
  if (turn.status !== 'running' || turn.source !== 'remote_stage' || !turn.lastStageAtMs
    || turn.lastStageAtMs < turn.startedAtMs || !turn.steps.some(step => step.kind === 'tool')) return null;
  const elapsed = nowMs - turn.lastStageAtMs;
  return elapsed >= 30_000 ? formatDurationSeconds(elapsed) : null;
}

export function processStepOffset(step: ChatProcessStep, origin: number): string | null {
  const seconds = Math.floor((step.startedAtMs - origin) / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
}

/** `stdout` 默认仅展示末尾几行，提供「展开全部」切全量。 */
export function sliceStdoutTail(
  text: string,
  expanded: boolean,
  tailLines = STDOUT_COLLAPSED_TAIL_LINES,
): { text: string; truncated: boolean; totalLines: number } {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\n+$/, '');
  if (!normalized) return { text: '', truncated: false, totalLines: 0 };
  const lines = normalized.split('\n');
  if (expanded || lines.length <= tailLines) {
    return { text: normalized, truncated: false, totalLines: lines.length };
  }
  return {
    text: lines.slice(lines.length - tailLines).join('\n'),
    truncated: true,
    totalLines: lines.length,
  };
}

// ── 4. 60ms 帧节流合并器（text_delta / stdout / thinking 高频合帧）──

export interface ProcessBatcherTimers {
  setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout: (id: ReturnType<typeof setTimeout>) => void;
}

export interface ProcessEventBatcher {
  push: (event: LocalIpcEvent) => void;
  flushNow: () => void;
  dispose: () => void;
}

/**
 * 将高频到达的本机 IPC 事件（尤其是 `text_delta`、`stdout`、`thinking`）按 `frameMs`（默认 60ms）
 * 合并成一帧批量交付给 React 渲染；遇到 `turn_state` 终态立即刷出，保证收起零延迟。
 */
export function createProcessEventBatcher(
  onFlush: (batch: LocalIpcEvent[]) => void,
  frameMs = PROCESS_FRAME_MS,
  timers: ProcessBatcherTimers = { setTimeout: globalThis.setTimeout.bind(globalThis), clearTimeout: globalThis.clearTimeout.bind(globalThis) },
): ProcessEventBatcher {
  let queue: LocalIpcEvent[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const flushNow = () => {
    if (timer !== null) {
      timers.clearTimeout(timer);
      timer = null;
    }
    if (disposed || queue.length === 0) return;
    const batch = queue;
    queue = [];
    onFlush(batch);
  };

  const push = (event: LocalIpcEvent) => {
    if (disposed) return;
    queue.push(event);
    const immediate = event.kind === 'turn_state';
    if (immediate) {
      flushNow();
      return;
    }
    if (timer === null) {
      timer = timers.setTimeout(flushNow, frameMs);
    }
  };

  const dispose = () => {
    disposed = true;
    queue = [];
    if (timer !== null) {
      timers.clearTimeout(timer);
      timer = null;
    }
  };

  return { push, flushNow, dispose };
}

// ── 5. 按作用域隔离的有界过程缓存（内存保留明细；重启后仅靠 taskId 索引提示「过程记录未保留」，绝不落盘原文）──

interface RemoteStepTaskState {
  steps: ChatProcessStep[];
  lastUpdatedAtMs: number | null;
  lastStepCount: number | null;
  maxStageRank: number;
}

const REMOTE_STEP_STAGE_RANK: Record<RemoteTaskStageKind, number> = {
  starting: 1,
  thinking: 2,
  tool: 2,
  responding: 3,
};

let activeProcessScope = '';
const memoryByScope = new Map<string, Map<string, Map<string, ChatProcessTurn>>>();
const MAX_REMOTE_STEP_TASKS = 32;
const remoteStepsByScope = new Map<string, Map<string, RemoteStepTaskState>>();
let remoteStepSeq = 0;

export function activateChatProcessScope(scope: string | null | undefined): void {
  const next = (scope ?? '').trim();
  if (next && next === activeProcessScope) return;
  activeProcessScope = next;
  memoryByScope.clear();
  remoteStepsByScope.clear();
}

export function clearAllChatProcessHistory(): void {
  activeProcessScope = '';
  memoryByScope.clear();
  remoteStepsByScope.clear();
}

/**
 * #6006/#6007：记录远程 `task_stage` SSE / 轮询兜底的实时执行步骤（严格单调防乱序/SSE 重放倒灌、
 * 去重连续重复帧、自动收口上一步耗时、按作用域严格隔离）。
 * 老 Hub / 老节点不含 `stage` / `detail` 时静默返回 `false`，零副作用。
 */
export function recordRemoteTaskStageStep(
  scope: string,
  taskId: string,
  patch: Partial<
    Pick<
      TaskStagePatch,
      'status' | 'runtime_submitted_at' | 'consumed_at' | 'stage' | 'detail' | 'step_count' | 'stage_updated_at'
    >
  >,
  nowMs = Date.now(),
): boolean {
  const s = scope.trim();
  const id = taskId.trim();
  if (!s || !id) return false;
  if (activeProcessScope && s !== activeProcessScope) return false;
  if (!activeProcessScope) activeProcessScope = s;

  const stage = normalizeRemoteStageKind(patch.stage);
  const detail = normalizeRemoteStageDetail(patch.detail);
  if (!stage && !detail) return false;

  const hasSubmitted = Boolean(
    (typeof patch.runtime_submitted_at === 'string' && patch.runtime_submitted_at.trim())
    || (typeof patch.consumed_at === 'string' && patch.consumed_at.trim()),
  );
  if (stage === 'starting' && (hasSubmitted || !detail)) return false;

  let taskMap = remoteStepsByScope.get(s);
  if (!taskMap) {
    taskMap = new Map();
    remoteStepsByScope.set(s, taskMap);
  }
  const existing = taskMap.get(id);
  const inUpdatedAtMs = parseHubTimestampMs(patch.stage_updated_at);
  const inStepCount = normalizeRemoteStepCount(patch.step_count);
  const inRank = stage ? REMOTE_STEP_STAGE_RANK[stage] : 2;

  if (existing) {
    // 一旦已进入执行期（thinking/tool/responding），任何迟到或 SSE 重连重放的 starting 帧一律丢弃。
    if (stage === 'starting' && existing.maxStageRank >= 2) return false;
    // 严格单调时间戳保护：更早的 stage_updated_at 一律丢弃。
    if (inUpdatedAtMs !== null && existing.lastUpdatedAtMs !== null && inUpdatedAtMs < existing.lastUpdatedAtMs) {
      return false;
    }
    const strictlyNewerTs = inUpdatedAtMs !== null && existing.lastUpdatedAtMs !== null && inUpdatedAtMs > existing.lastUpdatedAtMs;
    const strictlyHigherSteps = inStepCount !== null && existing.lastStepCount !== null && inStepCount > existing.lastStepCount;
    // 时间戳未证明更新时，更低的 step_count 视为乱序旧帧丢弃。
    if (!strictlyNewerTs && inStepCount !== null && existing.lastStepCount !== null && inStepCount < existing.lastStepCount) {
      return false;
    }
    // 阶段倒退（如 responding 后收到无更新证据的旧帧）一律丢弃。
    if (inRank < existing.maxStageRank && !strictlyNewerTs && !strictlyHigherSteps) {
      return false;
    }
  }

  const kind = remoteStageToStepKind(stage);
  const label = sanitizeRemoteStepLabel(detail, stage);
  const atMs = inUpdatedAtMs ?? nowMs;
  const prevSteps = existing?.steps ?? [];
  const last = prevSteps[prevSteps.length - 1];

  const nextUpdatedAtMs = existing?.lastUpdatedAtMs !== null && existing?.lastUpdatedAtMs !== undefined
    ? (inUpdatedAtMs !== null ? Math.max(existing.lastUpdatedAtMs, inUpdatedAtMs) : existing.lastUpdatedAtMs)
    : inUpdatedAtMs;
  const nextStepCount = existing?.lastStepCount !== null && existing?.lastStepCount !== undefined
    ? (inStepCount !== null ? Math.max(existing.lastStepCount, inStepCount) : existing.lastStepCount)
    : inStepCount;
  const nextMaxRank = Math.max(existing?.maxStageRank ?? 0, hasSubmitted ? Math.max(2, inRank) : inRank);

  if (last && last.kind === kind && last.label === label) {
    if (existing) {
      existing.lastUpdatedAtMs = nextUpdatedAtMs;
      existing.lastStepCount = nextStepCount;
      existing.maxStageRank = nextMaxRank;
    }
    return false;
  }

  const closed = prevSteps.map(step =>
    step.status === 'running'
      ? { ...step, status: 'done' as const, durationMs: Math.max(0, atMs - step.startedAtMs) }
      : step,
  );
  remoteStepSeq += 1;
  const nextSteps = enforceStepCap([
    ...closed,
    {
      id: `remote-${id}-${remoteStepSeq}`,
      kind,
      label,
      status: 'running',
      startedAtMs: atMs,
      durationMs: null,
    },
  ]);

  taskMap.delete(id);
  taskMap.set(id, {
    steps: nextSteps,
    lastUpdatedAtMs: nextUpdatedAtMs,
    lastStepCount: nextStepCount,
    maxStageRank: nextMaxRank,
  });
  while (taskMap.size > MAX_REMOTE_STEP_TASKS) {
    const oldest = taskMap.keys().next().value;
    if (oldest) taskMap.delete(oldest);
    else break;
  }
  return true;
}

export function getRemoteTaskStageSteps(scope: string, taskId: string): readonly ChatProcessStep[] {
  const s = scope.trim();
  const id = taskId.trim();
  if (!s || !id) return [];
  return remoteStepsByScope.get(s)?.get(id)?.steps ?? [];
}

export function clearRemoteTaskStageSteps(scope: string, taskId: string): void {
  const s = scope.trim();
  const id = taskId.trim();
  if (!s || !id) return;
  remoteStepsByScope.get(s)?.delete(id);
}

function historyIndexKey(scope: string, alias: string): string {
  return `${HISTORY_INDEX_KEY_PREFIX}${scope}|${alias}`;
}

function recordTaskIdInLocalIndex(scope: string, alias: string, taskId: string): void {
  if (!scope || !alias || !taskId) return;
  try {
    const key = historyIndexKey(scope, alias);
    const raw = globalThis.localStorage?.getItem(key);
    const prev: string[] = raw ? JSON.parse(raw) : [];
    const list = Array.isArray(prev) ? prev.filter((x): x is string => typeof x === 'string' && x !== taskId) : [];
    list.unshift(taskId);
    globalThis.localStorage?.setItem(key, JSON.stringify(list.slice(0, HISTORY_INDEX_CAP)));
  } catch { /* storage unavailable */ }
}

export function hadRecordedProcessTaskId(scope: string, alias: string, taskId: string): boolean {
  if (!scope || !alias || !taskId) return false;
  try {
    const raw = globalThis.localStorage?.getItem(historyIndexKey(scope, alias));
    if (!raw) return false;
    const list = JSON.parse(raw);
    return Array.isArray(list) && list.includes(taskId);
  } catch {
    return false;
  }
}

export function saveProcessTurnHistory(scope: string, alias: string, turn: ChatProcessTurn): void {
  const s = scope.trim();
  const a = alias.trim();
  if (!s || !a || !turn.taskId) return;
  if (activeProcessScope && s !== activeProcessScope) return;
  activeProcessScope = s;

  let convMap = memoryByScope.get(s);
  if (!convMap) {
    convMap = new Map();
    memoryByScope.set(s, convMap);
  }
  let turnMap = convMap.get(a);
  if (!turnMap) {
    if (convMap.size >= MAX_CONVERSATIONS_PER_SCOPE) {
      const oldestConv = convMap.keys().next().value;
      if (oldestConv) convMap.delete(oldestConv);
    }
    turnMap = new Map();
    convMap.set(a, turnMap);
  }
  turnMap.delete(turn.taskId);
  turnMap.set(turn.taskId, turn);
  while (turnMap.size > MAX_TURNS_PER_CONVERSATION) {
    const oldestTurn = turnMap.keys().next().value;
    if (oldestTurn) turnMap.delete(oldestTurn);
    else break;
  }
  recordTaskIdInLocalIndex(s, a, turn.taskId);
}

export function getProcessTurnHistory(scope: string, alias: string, taskId: string): ChatProcessTurn | null {
  const s = scope.trim();
  const a = alias.trim();
  if (!s || !a || !taskId) return null;
  const hit = memoryByScope.get(s)?.get(a)?.get(taskId);
  if (hit) return hit;
  if (hadRecordedProcessTaskId(s, a, taskId)) {
    return {
      taskId,
      source: 'local_ipc',
      status: 'completed',
      runtimeName: null,
      startedAtMs: 0,
      endedAtMs: 0,
      durationMs: null,
      headline: PROCESS_MISSING_LABEL,
      steps: [],
      streamedText: '',
      slowStartHint: false,
      droppedCount: 0,
      historyMissing: true,
    };
  }
  return null;
}

export function getConversationProcessMap(scope: string, alias: string): ReadonlyMap<string, ChatProcessTurn> {
  const s = scope.trim();
  const a = alias.trim();
  return memoryByScope.get(s)?.get(a) ?? new Map();
}

export type ProcessStopRoute = 'local_ipc' | 'remote_hub' | 'none';

/**
 * 决定过程面板运行中行内「停止」按钮走哪条打断通道：
 * - 本机节点且 local_ipc 已连接：走本机私有 IPC（支持精确降级人话提示）；
 * - 远程节点（或本机 IPC 暂不可用）且输入栏支持打断：与 ComposerStopButton 共用同一 Hub interrupt 通道；
 * - 均不可用时返回 'none' 隐藏停止按钮。
 */
export function resolveProcessStopRoute(params: {
  source: ChatProcessTurn['source'];
  localIpcConnected: boolean;
  canHubInterrupt: boolean;
}): ProcessStopRoute {
  if (params.source === 'local_ipc' && params.localIpcConnected) return 'local_ipc';
  if (params.canHubInterrupt) return 'remote_hub';
  return 'none';
}

/**
 * #6049 — 单屏唯一「停止」入口判定：
 * 当输入栏已展示 ComposerStopButton 时，ChatProcessPanel 不再重复挂第二个红「停止」按钮；
 * 仅在输入栏未展示停止入口且存在可用通道（如本机 IPC 独占/只读态）时保留行内停止。
 */
export function shouldShowProcessInlineStop(params: {
  stopRoute: ProcessStopRoute;
  composerShowsStop: boolean;
}): boolean {
  if (params.stopRoute === 'none') return false;
  return !params.composerShowsStop;
}

/**
 * #6056 — 按 `task_id` / `executingKey` 精确决定某条消息行是否挂载正在运行的 `ChatProcessPanel`：
 *   1) 优先匹配 `liveLocalProcess`（`taskId` 相同，或双方缺 `taskId` 且本行即 `executingKey` 且非排队态）；
 *   2) 其次匹配 `activeRemoteProcess`（`taskId` 相同，或双方缺 `taskId` 且本行即 `executingKey`）；
 *   3) 其余排队/非执行行一律返回 `null`，绝不顶掉正在执行消息的详细过程卡片。
 */
export function resolveRowProcessTurn(params: {
  rowKey: string;
  rowTaskId?: string | null;
  executingKey: string | null;
  executingTaskId?: string | null;
  executingStage?: ChatWaitingState['stage'] | null;
  liveLocalProcess: ChatProcessTurn | null;
  activeRemoteProcess: ChatProcessTurn | null;
}): ChatProcessTurn | null {
  const {
    rowKey,
    rowTaskId,
    executingKey,
    executingTaskId,
    executingStage,
    liveLocalProcess,
    activeRemoteProcess,
  } = params;
  const isExecutingRow = Boolean(
    (executingTaskId && rowTaskId && executingTaskId === rowTaskId)
    || (executingKey && rowKey === executingKey),
  );
  if (liveLocalProcess) {
    const localTaskMatch = Boolean(liveLocalProcess.taskId && rowTaskId && liveLocalProcess.taskId === rowTaskId);
    const localFallbackMatch = isExecutingRow
      && (!liveLocalProcess.taskId || !rowTaskId)
      && executingStage !== 'queued';
    if (localTaskMatch || localFallbackMatch) return liveLocalProcess;
  }
  if (activeRemoteProcess) {
    const remoteTaskMatch = Boolean(activeRemoteProcess.taskId && rowTaskId && activeRemoteProcess.taskId === rowTaskId);
    const remoteFallbackMatch = isExecutingRow
      && (!activeRemoteProcess.taskId || !rowTaskId || activeRemoteProcess.taskId === rowKey);
    if (remoteTaskMatch || remoteFallbackMatch) return activeRemoteProcess;
  }
  return null;
}
