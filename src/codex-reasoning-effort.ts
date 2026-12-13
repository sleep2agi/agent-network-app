// Codex 推理档位与动态模型目录解析 —— 与 agent-network `flags.modelReasoningEffort` / `codex_models` / `codex_model_efforts` 对齐。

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
  const map: Record<string, CodexReasoningEffort[]> = {};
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
