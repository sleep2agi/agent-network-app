// #6183 — 节点信息「模型与运行时」子页的统一热配置能力判据（与聊天底栏 ComposerModelPalette 100% 同口径）。
//
// 纯逻辑模块（不 import react-native，不触碰 api.ts）：
// - Codex 系（含 codex-app-server-sdk / codex-app-server / codex-sdk）：识别 codex_hot_config_capable，
//   即使非 anet 启动器托管（config_update_capable=false）也放开实时模型目录选择与 flags.modelReasoningEffort 热切；
// - Grok 系（含 grok-sdk / grok-build-acp）：复用 extractGrokCatalogProjection / resolveGrokModelEfforts，
//   识别 grok_hot_config_capable / grok_hot_model_capable，同步放开实时模型与思考档热切；
// - OpenCode 系：保持原有 v2 热切与 modelVariant 契约不变；
// - 不支持热切且非托管的老节点：保持原有禁用提示与降级语义。
import {
  CODEX_REASONING_EFFORT_LABELS,
  codexEffortsForModel,
  codexModelChoices,
  isCodexModelPaletteRuntime,
  isCodexReasoningEffort,
  normalizeCodexReasoningEffort,
} from './codex-reasoning-effort';
import {
  extractGrokCatalogProjection,
  resolveGrokModelEfforts,
  type GrokCatalogProjection,
} from './grok-quota-model';

export interface NodeHotConfigLike {
  runtime?: string | null;
  model?: string | null;
  codex_hot_config_capable?: boolean | null;
  codex_models?: readonly string[] | null;
  codex_model_efforts?: readonly string[] | null;
  grok_hot_config_capable?: boolean | null;
  grok_hot_model_capable?: boolean | null;
  grok_models?: readonly string[] | null;
  grok_model_efforts?: Record<string, readonly string[]> | readonly string[] | null;
  grok_model_contexts?: Record<string, number> | readonly string[] | null;
  config_snapshot?: Record<string, unknown> | null;
}

export interface NodeConfigReadLike {
  runtime?: string | null;
  model?: string | null;
  model_effective?: string | null;
  config_update_capable?: boolean | null;
  flags?: Record<string, unknown> | null;
  codex_hot_config_capable?: boolean | null;
  codex_models?: readonly string[] | null;
  codex_model_efforts?: readonly string[] | null;
  grok_hot_config_capable?: boolean | null;
  grok_hot_model_capable?: boolean | null;
  grok_models?: readonly string[] | null;
  grok_model_efforts?: Record<string, readonly string[]> | readonly string[] | null;
  grok_model_contexts?: Record<string, number> | readonly string[] | null;
}

export type NodeHotApplyKind = 'codex' | 'grok' | 'opencode-v2' | 'restart';
export type NodeEffortChannel = 'codex' | 'grok' | 'opencode' | 'unsupported';

export interface ResolvedNodeHotConfig {
  isCodex: boolean;
  codexHotCapable: boolean;
  isGrok: boolean;
  grokHotConfigCapable: boolean;
  grokHotModelCapable: boolean;
  grokProjection: GrokCatalogProjection;
  /** True when model switching can bypass config_update_capable (hot apply without restart). */
  hotModel: boolean;
  hotApplyKind: NodeHotApplyKind;
  /** Live reported models from Codex / Grok node (empty when none reported). */
  reportedModels: string[];
  effortChannel: NodeEffortChannel;
  effortOptions: string[];
  currentEffort: string | null;
  effortHotCapable: boolean;
  /** Human-readable model switch apply mode hint inside NodeModelSection. */
  modelActionHint: string;
  /** Live catalog source note for Codex / Grok reported models (null for other runtimes). */
  catalogNote: string | null;
  /** Section-level subtitle for NodeDetailScreen「模型与运行时」. */
  sectionHint: (readOnly: boolean) => string;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function formatHotEffortLabel(effort: string): string {
  const key = effort.trim().toLowerCase();
  if (isCodexReasoningEffort(key)) {
    return CODEX_REASONING_EFFORT_LABELS[key];
  }
  return effort;
}

export function resolveNodeHotConfig(input: {
  node?: NodeHotConfigLike | null;
  view?: NodeConfigReadLike | null;
  session?: NodeHotConfigLike | null;
  v2?: boolean;
  currentModel?: string | null;
}): ResolvedNodeHotConfig {
  const { node, view, session } = input;
  const v2 = input.v2 === true;
  const runtime = (view?.runtime ?? node?.runtime ?? session?.runtime ?? '').trim();
  const nodeSnap = isRecord(node?.config_snapshot) ? node.config_snapshot : null;
  const sessionSnap = isRecord(session?.config_snapshot) ? session.config_snapshot : null;

  const isCodex = isCodexModelPaletteRuntime(runtime);
  const codexHotCapable = isCodex && (
    view?.codex_hot_config_capable === true
    || node?.codex_hot_config_capable === true
    || session?.codex_hot_config_capable === true
    || nodeSnap?.codex_hot_config_capable === true
    || sessionSnap?.codex_hot_config_capable === true
  );

  const grokProjection = extractGrokCatalogProjection(node as any, session as any, view as any);
  const isGrok = grokProjection.isGrok;
  const grokHotConfigCapable = grokProjection.hotConfigCapable;
  const grokHotModelCapable = grokProjection.hotModelCapable;

  const isOpenCode = /^opencode(?:$|[-_])/i.test(runtime);
  const hotModel = Boolean(v2 || codexHotCapable || grokHotModelCapable);
  const hotApplyKind: NodeHotApplyKind = codexHotCapable
    ? 'codex'
    : grokHotModelCapable
      ? 'grok'
      : v2
        ? 'opencode-v2'
        : 'restart';

  const effectiveModel = (
    input.currentModel
    ?? view?.model_effective
    ?? view?.model
    ?? node?.model
    ?? (typeof nodeSnap?.model === 'string' ? nodeSnap.model : null)
    ?? session?.model
    ?? null
  );

  let reportedModels: string[] = [];
  if (isCodex) {
    const rawCodex = (view?.codex_models?.length ? view.codex_models : null)
      ?? (node?.codex_models?.length ? node.codex_models : null)
      ?? (Array.isArray(nodeSnap?.codex_models) ? (nodeSnap.codex_models as string[]) : null)
      ?? (session?.codex_models?.length ? session.codex_models : null);
    if (rawCodex && rawCodex.length > 0) {
      reportedModels = codexModelChoices(rawCodex, effectiveModel);
    }
  } else if (isGrok && grokProjection.models.length > 0) {
    reportedModels = [...grokProjection.models];
  }

  const rawEffort = (view?.flags as Record<string, unknown> | null | undefined)?.modelReasoningEffort
    ?? (isRecord(nodeSnap?.flags) ? (nodeSnap.flags as Record<string, unknown>).modelReasoningEffort : undefined);

  let effortChannel: NodeEffortChannel = 'unsupported';
  let effortOptions: string[] = [];
  let currentEffort: string | null = null;
  let effortHotCapable = false;

  if (isCodex && (codexHotCapable || view?.config_update_capable === true)) {
    effortChannel = 'codex';
    effortHotCapable = codexHotCapable;
    const normalized = normalizeCodexReasoningEffort(rawEffort);
    currentEffort = normalized;
    const effortEntries = view?.codex_model_efforts
      ?? node?.codex_model_efforts
      ?? (Array.isArray(nodeSnap?.codex_model_efforts) ? (nodeSnap.codex_model_efforts as string[]) : null)
      ?? session?.codex_model_efforts
      ?? null;
    effortOptions = codexEffortsForModel(effectiveModel, effortEntries, normalized);
  } else if (isGrok && grokHotConfigCapable) {
    effortChannel = 'grok';
    effortHotCapable = true;
    currentEffort = typeof rawEffort === 'string' && rawEffort.trim() ? rawEffort.trim().toLowerCase() : null;
    effortOptions = resolveGrokModelEfforts(grokProjection, effectiveModel);
    if (currentEffort && effortOptions.length > 0 && !effortOptions.includes(currentEffort)) {
      effortOptions = [...effortOptions, currentEffort];
    }
  } else if (isOpenCode) {
    effortChannel = 'opencode';
  }

  const modelActionHint = (codexHotCapable || grokHotModelCapable)
    ? '支持热切换（不重启）：Hub 下发后节点在下一轮直接以新模型生效，不中断当前进程。'
    : v2
      ? '支持热切换（不重启）：Hub 下发后节点自动生效（OpenCode V2 共存节点无需重启）。'
      : '改模型不经过任何大模型:Hub 下发后节点自己写配置并重启一次(约 5–45 秒),期间它不接任务。';

  const catalogNote = codexHotCapable && reportedModels.length > 0
    ? `列表来自这台 Codex 节点实时上报的可用模型（${reportedModels.length} 个），支持热切换（不重启）。`
    : grokHotModelCapable && reportedModels.length > 0
      ? `列表来自这台 Grok 节点实时上报的可用模型（${reportedModels.length} 个），支持热切换（不重启）。`
      : null;

  const sectionHint = (readOnly: boolean) => {
    if (codexHotCapable || grokHotModelCapable) {
      return '支持热切换（不重启）：模型与思考档位经 Hub 下发后直接在节点生效。';
    }
    return readOnly
      ? '可改模型与 Codex 思考程度,会经 Hub 下发到节点。'
      : '改模型会让节点重启一次;思考程度热更新,不经过大模型。';
  };

  return {
    isCodex,
    codexHotCapable,
    isGrok,
    grokHotConfigCapable,
    grokHotModelCapable,
    grokProjection,
    hotModel,
    hotApplyKind,
    reportedModels,
    effortChannel,
    effortOptions,
    currentEffort,
    effortHotCapable,
    modelActionHint,
    catalogNote,
    sectionHint,
  };
}
