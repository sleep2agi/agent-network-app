// Codex 推理档位与动态模型目录解析 —— 与 agent-network `flags.modelReasoningEffort` / `codex_models` / `codex_model_efforts` 对齐。
import { maskUrlsInText } from './mask-hub-address';

export const CODEX_REASONING_EFFORTS = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
  'persistent',
] as const;

export type CodexReasoningEffort = (typeof CODEX_REASONING_EFFORTS)[number];

export const DEFAULT_CODEX_REASONING_EFFORT: CodexReasoningEffort = 'low';

/** Fallback 6-tier set when a node has not reported per-model supported reasoning levels yet. */
export const DEFAULT_CODEX_REASONING_TIERS: readonly CodexReasoningEffort[] = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
];

export function isCodexReasoningEffort(v: unknown): v is CodexReasoningEffort {
  return typeof v === 'string' && (CODEX_REASONING_EFFORTS as readonly string[]).includes(v);
}

export function normalizeCodexReasoningEffort(raw: unknown): CodexReasoningEffort {
  return isCodexReasoningEffort(raw) ? raw : DEFAULT_CODEX_REASONING_EFFORT;
}

export const CODEX_REASONING_EFFORT_LABELS: Record<CodexReasoningEffort, string> = {
  none: '关',
  minimal: '极低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最大',
  ultra: '极致',
  persistent: '持久',
};

export function isCodexModelPaletteRuntime(runtime: string | null | undefined): boolean {
  const id = String(runtime ?? '').trim();
  return id === 'codex-app-server'
    || id === 'codex-app-server-sdk'
    || id === 'codex-sdk'
    || id === 'codex-tui'
    || id === 'codex';
}

/** Parse compact `slug=e1,e2,...` entries reported in `codex_model_efforts`. */
export function parseCodexModelEfforts(
  raw: readonly string[] | null | undefined,
): Record<string, CodexReasoningEffort[]> {
  const map: Record<string, CodexReasoningEffort[]> = Object.create(null);
  if (!Array.isArray(raw)) return map;
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const eq = entry.indexOf('=');
    if (eq <= 0) continue;
    const slug = entry.slice(0, eq).trim();
    if (!slug) continue;
    const levels = entry.slice(eq + 1)
      .split(',')
      .map(s => s.trim().toLowerCase())
      .filter((s): s is CodexReasoningEffort => isCodexReasoningEffort(s));
    if (levels.length > 0) {
      map[slug] = [...new Set(levels)];
    }
  }
  return map;
}

/** Resolve selectable reasoning efforts for `model` using reported metadata, falling back to legacy 6 tiers. */
export function codexEffortsForModel(
  model: string | null | undefined,
  effortEntries?: readonly string[] | null,
  currentEffort?: CodexReasoningEffort | null,
): CodexReasoningEffort[] {
  const map = parseCodexModelEfforts(effortEntries);
  const key = (model ?? '').trim();
  const base = key && map[key] && map[key].length > 0
    ? [...map[key]]
    : [...DEFAULT_CODEX_REASONING_TIERS];
  if (currentEffort && !base.includes(currentEffort)) {
    base.push(currentEffort);
  }
  return base;
}

/** Build deduplicated Codex model choices from node-reported `codex_models`, always keeping the current model visible. */
export function codexModelChoices(
  reported: readonly string[] | null | undefined,
  currentModel?: string | null,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  if (Array.isArray(reported)) {
    for (const raw of reported) {
      const clean = typeof raw === 'string' ? raw.trim() : '';
      if (!clean || clean.length > 200 || /[\s\u0000-\u001f\u007f]/.test(clean) || seen.has(clean)) continue;
      seen.add(clean);
      out.push(clean);
    }
  }
  const cur = (currentModel ?? '').trim();
  if (cur && !seen.has(cur)) {
    out.unshift(cur);
  }
  return out;
}

// "persistent" occupies the same wire field as a normal tier. Never invent
// support when a model did not advertise it, or send two competing flags.
export function codexEffortOptions(
  choices: readonly CodexReasoningEffort[], active: CodexReasoningEffort, prior?: CodexReasoningEffort,
) {
  const regular = choices.filter(choice => choice !== 'persistent');
  const resume = regular.find(e => e === prior) ?? regular.find(e => e === DEFAULT_CODEX_REASONING_EFFORT) ?? regular[0];
  return { regular, resume, on: active === 'persistent', visible: choices.includes('persistent') || active === 'persistent' };
}

type CodexConfigStatus = 'pending' | 'applied' | 'rejected' | 'superseded';
export type CodexChange = { effort: CodexReasoningEffort } | { model: string };
export type PendingCodexChange = {
  nodeId: string; revision: number; hot: boolean; updateId?: string; target: CodexChange;
};

// The Hub write only queues a command. Require this node's value and, when
// available, this write's terminal acknowledgment. Hot writes can keep the revision.
export function codexChangeStatus(
  view: { node_id: string; config_revision: number; flags?: Record<string, unknown>; model?: string | null;
    last_update?: { update_id?: string | null; status?: string | null; terminal?: boolean } | null } | null,
  expected: PendingCodexChange,
): CodexConfigStatus {
  if (!view || view.node_id !== expected.nodeId || !Number.isSafeInteger(view.config_revision)
    || view.config_revision < expected.revision) return 'pending';
  const last = view.last_update;
  if (expected.updateId) {
    if (last?.update_id !== expected.updateId) {
      return last?.terminal && view.config_revision > expected.revision ? 'superseded' : 'pending';
    }
    if (!last.terminal) return 'pending';
    if (last.status === 'rejected' || last.status === 'timeout' || last.status === 'failed') return 'rejected';
    if (last.status !== 'applied') return 'pending';
  }
  if (!expected.hot && view.config_revision === expected.revision) return 'pending';
  const target = expected.target;
  const matches = 'effort' in target
    ? view.flags?.modelReasoningEffort === target.effort
    : view.model === target.model;
  return matches ? 'applied' : 'pending';
}

export const CODEX_REJECT_ERROR_MAX_LEN = 160;

/** Normalize a node-reported `last_update.error` into a safe single-line summary. */
export function formatCodexRejectedError(
  raw: string | null | undefined,
  maxLen = CODEX_REJECT_ERROR_MAX_LEN,
): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  const masked = maskUrlsInText(cleaned);
  const limit = Math.max(1, Math.floor(maxLen));
  const chars = Array.from(masked);
  if (chars.length <= limit) return masked;
  return `${chars.slice(0, limit - 1).join('').trimEnd()}…`;
}

export function formatCodexChangeNotice(
  status: Exclude<CodexConfigStatus, 'pending' | 'applied'>,
  error: string | null | undefined,
  copy: {
    notApplied: () => string;
    notAppliedWithReason: (reason: string) => string;
    conflict: () => string;
  },
): string {
  if (status === 'superseded') return copy.conflict();
  const reason = formatCodexRejectedError(error);
  return reason ? copy.notAppliedWithReason(reason) : copy.notApplied();
}
