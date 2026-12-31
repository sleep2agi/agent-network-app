import type { ChatProcessStep, ChatProcessTurn } from './chat-process';

export const LIVE_STREAM_PREF_KEY = 'anet_live_stream_output_v1';

const listeners = new Set<(enabled: boolean) => void>();

export function mirrorAliasForTarget(targetAlias: string): string {
  return 'stream-' + String(targetAlias || '').trim();
}

export function readLiveStreamPref(): boolean {
  try {
    return globalThis.localStorage?.getItem(LIVE_STREAM_PREF_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeLiveStreamPref(enabled: boolean): void {
  try {
    globalThis.localStorage?.setItem(LIVE_STREAM_PREF_KEY, enabled ? '1' : '0');
  } catch {
    // A storage restriction must not disable the toggle in the current window.
  }
  for (const listener of listeners) listener(enabled);
}

export function subscribeLiveStreamPref(listener: (enabled: boolean) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export type ParsedMirrorSegment =
  | { kind: 'thinking'; text: string }
  | {
      kind: 'tool'; id?: string; name?: string; label?: string; args?: string;
      output?: string; detail?: string; status?: string; durationMs?: number | null;
    }
  | { kind: 'text'; text: string };

export interface ParsedMirrorStream {
  segments?: ParsedMirrorSegment[];
  src: string;
  taskId: string | null;
  active: boolean;
  seq: number;
  ts: string | null;
  turnStartedAtMs?: number | null;
  thinking: string;
  text: string;
  tools: string[];
}

function clean(value: unknown): string {
  return typeof value === 'string'
    ? value.replace(/(?:utok_|ntok_|\bsk-)[A-Za-z0-9_-]{4,}/g, '<redacted>')
    : '';
}

function toolField(value: unknown, max: number): string {
  const raw = typeof value === 'number' && Number.isFinite(value) ? String(value) : value;
  return clean(raw).trim().slice(0, max);
}

function toolName(value: unknown): string {
  // Old relays appended "(completed 41ms): <stdout>" to the command name.
  return toolField(value, 120).split(/\s*\((?:completed|done|failed|error|cancelled|canceled)\b|[\r\n]/i, 1)[0].trim().slice(0, 100);
}

function toolDuration(value: unknown): number | null {
  const ms = typeof value === 'string' && value.trim() ? Number(value) : value;
  return typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? ms : null;
}

function parseSegments(items: unknown[]): ParsedMirrorSegment[] {
  const segments: ParsedMirrorSegment[] = [];
  // Read backwards to bound work and storage by the latest 20 usable steps.
  for (let i = items.length - 1; i >= 0 && segments.length < 20; i--) {
    const raw = items[i];
    const item = typeof raw === 'string' ? { kind: 'tool', label: raw } : raw;
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const fields = item as Record<string, unknown>;
    if (fields.kind === 'thinking') {
      const text = clean(fields.text).slice(-3000);
      if (text.trim()) segments.push({ kind: 'thinking', text });
    } else if (fields.kind === 'text' && typeof fields.text === 'string') {
      segments.push({ kind: 'text', text: clean(fields.text).slice(-12000) });
    } else if (fields.kind === 'tool') {
      const name = toolName(fields.name);
      const label = toolName(fields.label);
      if (!name && !label && !toolField(fields.args, 400) && fields.id == null && fields.call_id == null) continue;
      const id = toolField(fields.id, 128) || toolField(fields.call_id, 128);
      const status = toolField(fields.status, 40);
      const args = toolField(fields.args, 400);
      const output = toolField(fields.output, 400);
      const detail = toolField(fields.detail, 400);
      segments.push({
        kind: 'tool', durationMs: toolDuration(fields.durationMs),
        ...(name ? { name } : {}),
        ...(label ? { label } : {}),
        ...(id ? { id } : {}),
        ...(status ? { status } : {}),
        ...(args ? { args } : {}),
        ...(output ? { output } : {}),
        ...(detail ? { detail } : {}),
      });
    }
  }
  return segments.reverse();
}

function toolDisplay(rawName: string, args: string, running: boolean) {
  let verb: string;
  switch (rawName.toLowerCase()) {
    case 'command': case 'bash': case 'execute': verb = '执行'; break;
    case 'file_change': case 'edit': case 'write': verb = '修改'; break;
    case 'read': verb = '读取'; break;
    case 'web_search': case 'search': verb = '搜索'; break;
    default: verb = '调用';
  }
  const actionLabel = (running ? '正在' : '') + verb;
  // Only unwrap a single quoted command for display. Keep the original arguments in the details.
  const shell = verb === '执行' && args.match(/^(?:\/(?:usr\/)?bin\/)?(?:bash|sh|zsh)\s+-(?:lc|c)\s+(['"])([\s\S]*)\1$/);
  const target = (shell && shell[2].trim()) || args || rawName;
  const targetLabel = target.replace(/\s+/g, ' ').trim().slice(0, 140);
  return { actionLabel, targetLabel, label: actionLabel + ' ' + targetLabel };
}

function segmentContent(mirror: ParsedMirrorStream, startedAtMs: number) {
  let latestText: string | undefined;
  const steps: ChatProcessStep[] = [];
  let lastThinking: ChatProcessStep | undefined;
  for (const [idx, seg] of (mirror.segments ?? []).slice(-20).entries()) {
    const id = 'live-seg-' + idx;
    if (seg.kind === 'text') {
      latestText = clean(seg.text).slice(-12000);
      continue;
    }
    if (seg.kind === 'thinking') {
      const detail = clean(seg.text).slice(-3000);
      if (!detail.trim()) continue;
      lastThinking = {
        id, kind: 'thinking', label: '思考过程', detail,
        status: 'done', startedAtMs, durationMs: null,
      };
      steps.push(lastThinking);
      continue;
    }
    const rawName = toolName(seg.name) || toolName(seg.label) || 'tool';
    const state = toolField(seg.status, 40).toLowerCase();
    const status = mirror.active && state === 'running' ? 'running'
      : state === 'error' || state === 'failed' ? 'error' : 'done';
    const argsSummary = toolField(seg.args, 400) || toolField(seg.detail, 400);
    const outputSummary = toolField(seg.output, 400);
    steps.push({
      id, kind: 'tool', status, startedAtMs,
      ...toolDisplay(rawName, toolField(seg.args, 400), status === 'running'),
      durationMs: toolDuration(seg.durationMs), toolCallId: toolField(seg.id, 128) || null,
      ...(argsSummary ? { argsSummary } : {}),
      ...(outputSummary ? { outputSummary } : {}),
    });
  }
  if (lastThinking && mirror.active) lastThinking.status = 'running';
  return { steps, latestText };
}

export function parseMirrorOutput(rowOrOutput: unknown): ParsedMirrorStream | null {
  const raw = rowOrOutput && typeof rowOrOutput === 'object' && 'output' in rowOrOutput
    ? rowOrOutput.output : rowOrOutput;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  // Redact before truncating so the cut cannot leave a credential suffix visible.
  return {
    ...(Array.isArray(o.segments) ? { segments: parseSegments(o.segments) } : {}),
    src: clean(o.src).trim(),
    taskId: clean(o.taskId).trim() || null,
    active: o.active === true,
    seq: typeof o.seq === 'number' && Number.isFinite(o.seq) ? o.seq : 0,
    ts: clean(o.ts).trim() || null,
    turnStartedAtMs: parseTurnStart(o.turnStartedAt),
    thinking: clean(o.thinking).slice(-12000),
    text: clean(o.text).slice(-12000),
    tools: Array.isArray(o.tools)
      ? o.tools.filter((v): v is string => typeof v === 'string').slice(0, 3).map(v => clean(v).slice(0, 40))
      : [],
  };
}

function parseTurnStart(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && Math.abs(value) <= 8.64e15 ? value : null;
  }
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/i.test(value.trim())) return null;
  return parseTs(value.trim());
}

function parseTs(value: string | null): number | null {
  const ms = value ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

export function isMirrorStreamFresh(m: ParsedMirrorStream | null, nowMs: number, maxAgeMs = 20000): boolean {
  if (!m) return false;
  const ts = parseTs(m.ts);
  return ts === null || nowMs - ts <= maxAgeMs;
}

export function mirrorToProcessTurn(input: {
  targetAlias: string;
  targetTaskId: string | null;
  mirror: ParsedMirrorStream;
  nowMs: number;
}): ChatProcessTurn {
  const { mirror, targetTaskId, nowMs } = input;
  const startedAtMs = mirror.turnStartedAtMs ?? parseTs(mirror.ts) ?? nowMs;
  const { steps, latestText } = segmentContent(mirror, startedAtMs);
  // A text-only frame must not resurrect steps or commentary from the legacy buffers.
  const streamedText = latestText ?? clean(mirror.text).slice(-12000);
  if (!steps.length && latestText === undefined) {
    if (mirror.thinking.trim()) {
      steps.push({
        id: 'live-thinking', kind: 'thinking', label: '思考过程',
        status: mirror.active ? 'running' : 'done', startedAtMs, durationMs: null,
        detail: clean(mirror.thinking).slice(-12000),
      });
    }
    mirror.tools.slice(0, 3).forEach((tool, i) => {
      const label = toolName(tool).slice(0, 40);
      if (!label) return;
      steps.push({
        id: 'live-tool-' + i, kind: 'tool', ...toolDisplay(label, '', false),
        status: 'done', startedAtMs, durationMs: null,
      });
    });
  }
  return {
    taskId: clean(targetTaskId || mirror.taskId || '').trim(),
    source: 'remote_stage',
    status: mirror.active ? 'running' : 'completed',
    runtimeName: null,
    startedAtMs,
    endedAtMs: mirror.active ? null : nowMs,
    durationMs: mirror.active ? null : Math.max(500, nowMs - startedAtMs),
    headline: !mirror.active ? '已思考'
      : streamedText ? '正在输出'
      : steps.some(s => s.kind === 'tool' && s.status === 'running') ? '正在执行'
      : '正在思考',
    steps,
    streamedText,
    slowStartHint: false,
    droppedCount: 0,
  };
}

// A relay may erase the summary after the last frame. Keep only summaries already
// received for this turn; tool state, timing and terminal status come from next.
export function mergeLiveTurnPreservingThinking(
  prev: ChatProcessTurn | null,
  next: ChatProcessTurn,
): ChatProcessTurn {
  if (!prev || (prev.taskId && next.taskId && prev.taskId !== next.taskId)) return next;
  const hasSummary = (step: ChatProcessStep) => step.kind === 'thinking' && Boolean(step.detail?.trim());
  const streamedText = next.streamedText || prev.streamedText;
  if (next.steps.some(hasSummary) || !prev.steps.some(hasSummary)) {
    return { ...next, streamedText };
  }

  const steps = next.steps.filter(step => step.kind !== 'thinking');
  const ids = new Set(steps.map(step => step.id));
  let position = 0;
  for (const step of prev.steps) {
    if (step.kind !== 'thinking') {
      // Stable call IDs survive reindexing when the relay removes summary segments.
      const index = step.toolCallId
        ? steps.findIndex((s, i) => i >= position && s.toolCallId === step.toolCallId)
        : -1;
      position = index >= 0 ? index + 1 : position + 1;
      continue;
    }
    if (!hasSummary(step)) continue;
    let id = step.id;
    while (ids.has(id)) id = 'saved-' + id;
    ids.add(id);
    steps.splice(position++, 0, {
      ...step, id,
      status: next.status !== 'running' && step.status === 'running' ? 'done' : step.status,
    });
  }
  return { ...next, steps, streamedText };
}
