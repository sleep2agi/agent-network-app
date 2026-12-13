/**
 * #6174 (PR 3B) — Grok ACP 动态模型目录与逐模型思考深度纯逻辑（零 react-native 依赖）。
 *
 * 严格对齐 R0 规格 #88255 与 Hub #4227：
 * - 按 `grok_models` 与当前目标模型完整 slug 调用 `resolveGrokModelEfforts`，保留上报顺序；
 * - 映射 `xhigh / high / medium / low → 超高 / 高 / 中 / 低`，写回发送原始值（`flags.modelReasoningEffort`）；
 * - 仅真实回读项标勾，未知不默认首项；
 * - 切模型立即重算，旧选项不继承，模型切换不夹带无效档位；无档位整段隐藏且不发 effort；
 * - 重选原值不写；未确认只刷新不重写；回读一致再标生效。
 */
import type { NodeConfigRead } from './api';
import {
  resolveGrokModelEfforts,
  sanitizeGrokModelEfforts,
  sanitizeGrokModelsList,
  type GrokCatalogProjection,
} from './grok-quota-model';

export const GROK_EFFORT_LABELS_ZH: Record<string, string> = {
  xhigh: '超高',
  high: '高',
  medium: '中',
  low: '低',
};

export const GROK_EFFORT_LABELS_EN: Record<string, string> = {
  xhigh: 'XHigh',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

export function grokEffortLabel(effort: string, lang: 'zh' | 'en' = 'zh'): string {
  const key = effort.trim().toLowerCase();
  if (lang === 'en') {
    return GROK_EFFORT_LABELS_EN[key] ?? (key ? key[0].toUpperCase() + key.slice(1) : effort);
  }
  return GROK_EFFORT_LABELS_ZH[key] ?? effort;
}

export interface GrokPaletteState {
  models: string[];
  source: 'reported' | 'cached' | 'empty';
  activeModel: string;
  efforts: string[];
  /** ONLY set when real readback effort exists AND is valid for activeModel; null when unknown (never defaults to first). */
  activeEffort: string | null;
}

export function resolveGrokPaletteState(input: {
  catalog: GrokCatalogProjection;
  cachedModels?: readonly string[] | null;
  cachedEfforts?: readonly string[] | null;
  configuredModel?: string | null;
  currentModel?: string | null;
  readbackEffort?: unknown;
}): GrokPaletteState {
  const activeModel = (input.configuredModel ?? '').trim() || (input.currentModel ?? '').trim();

  let baseModels: string[];
  let source: 'reported' | 'cached' | 'empty';
  if (input.catalog.models.length > 0) {
    baseModels = [...input.catalog.models];
    source = 'reported';
  } else {
    const cleanedCached = sanitizeGrokModelsList(input.cachedModels);
    if (cleanedCached.length > 0) {
      baseModels = cleanedCached;
      source = 'cached';
    } else {
      baseModels = [];
      source = 'empty';
    }
  }

  // Keep activeModel visible if already reported/configured, preserving reported catalog order.
  const models = activeModel && baseModels.length > 0 && !baseModels.includes(activeModel)
    ? [activeModel, ...baseModels]
    : baseModels;

  // Resolve per-model efforts: live catalog first, else persisted cached efforts.
  let effectiveCatalog = input.catalog;
  if (input.catalog.efforts.length === 0 && Array.isArray(input.cachedEfforts) && input.cachedEfforts.length > 0) {
    const parsedCachedEfforts = sanitizeGrokModelEfforts(input.cachedEfforts);
    if (parsedCachedEfforts.efforts.length > 0) {
      effectiveCatalog = {
        ...input.catalog,
        efforts: parsedCachedEfforts.efforts,
        effortsByModel: parsedCachedEfforts.effortsByModel,
      };
    }
  }

  const efforts = activeModel ? resolveGrokModelEfforts(effectiveCatalog, activeModel) : [];

  const rawReadback = typeof input.readbackEffort === 'string'
    ? input.readbackEffort.trim().toLowerCase()
    : '';
  const activeEffort = rawReadback && efforts.includes(rawReadback) ? rawReadback : null;

  return {
    models,
    source,
    activeModel,
    efforts,
    activeEffort,
  };
}

/** Re-selecting the active model returns null (zero write). Never attaches effort to model switch. */
export function buildGrokModelSwitchPatch(
  nextModel: string,
  activeModel: string,
): { model: string } | null {
  const target = nextModel.trim();
  if (!target || target === activeModel.trim()) return null;
  return { model: target };
}

/** Re-selecting the active effort or picking an unsupported effort returns null (zero write). */
export function buildGrokEffortSwitchPatch(
  nextEffort: string,
  activeEffort: string | null,
  allowedEfforts: readonly string[],
): { flags: { modelReasoningEffort: string } } | null {
  const target = nextEffort.trim().toLowerCase();
  if (!target || !allowedEfforts.includes(target)) return null;
  if (activeEffort && target === activeEffort.trim().toLowerCase()) return null;
  return { flags: { modelReasoningEffort: target } };
}

export type GrokConfigReadbackOutcome =
  | { kind: 'confirmed' }
  | { kind: 'rejected'; reason: string }
  | { kind: 'unconfirmed' };

/**
 * 聊天层持有的 Grok 模型/思考深度共享未确认写锁（跨面板关闭/重开持久有效，按 Hub/账号/网络/node_id 隔离）。
 */
export interface GrokPendingConfigWrite {
  scopeKey: string;
  nodeId: string;
  expectedModel?: string;
  expectedEffort?: string;
  /** 写思考深度时同时核对所属目标模型，避免在模型已漂移时误判生效。 */
  targetModel?: string;
  baseRevision: number;
  /** 提交前已存在的 last_update.update_id，供无回执号时忽略旧终态。 */
  baseUpdateId: string | null;
  /** 本次提交拿到的 Hub 回执号；提交超时/网络结果不明时为 null。 */
  updateId: string | null;
  label: string;
  hot: boolean;
  submittedAtMs: number;
}

/** Hub / 账号 / 网络 / node_id 四元作用域键（绝不仅按 alias 绑定）。 */
export function grokConfigScopeKey(
  cfg: { serverUrl: string; profileId?: string | null; networkId?: string | null },
  nodeId: string | null | undefined,
  fallbackAlias?: string | null,
): string {
  const nid = (nodeId ?? '').trim();
  const target = nid ? `node:${nid}` : `alias:${(fallbackAlias ?? '').trim()}`;
  return `${cfg.serverUrl}|${cfg.profileId ?? ''}|${cfg.networkId ?? ''}|${target}`;
}

const EXPLICIT_REJECT_RE = /\b(400|401|403|404|409|422|conflict|rejected|invalid|unsupported|forbidden|not_allowed|bad_request|unknown_flag|model_not_allowed|permission)\b/i;
const AMBIGUOUS_TRANSPORT_RE = /\b(timeout|timed out|abort|aborted|cancel|network|fetch failed|econnreset|econnrefused|502|503|504|gateway)\b/i;

/**
 * 区分 Hub 明确拒绝（可安全解锁并报错）与结果不明的超时/网络异常（必须进入未确认锁，禁止提前解锁）。
 */
export function isGrokExplicitConfigReject(res: {
  ok: false;
  error?: string;
  conflict?: boolean;
  unsupported?: boolean;
  uncertain?: boolean;
  status?: number;
}): boolean {
  if (res.uncertain) return false;
  if (res.conflict || res.unsupported) return true;
  if (typeof res.status === 'number') {
    if (res.status === 408 || (res.status >= 500 && res.status !== 501)) return false;
    if (res.status >= 400 && res.status < 500) return true;
  }
  const msg = (res.error ?? '').trim();
  if (!msg) return false;
  if (AMBIGUOUS_TRANSPORT_RE.test(msg)) return false;
  return true;
}

/**
 * 严格核对 Grok 配置写入回读（闭环 #88273 阻断 2）：
 * - 有本次 `updateId` 时：仅接受 `last_update.update_id === updateId` 的终态，错号 `applied`/`failed` 一律忽略；
 * - 无 `updateId`（提交结果不明）时：不接受旧 `baseUpdateId` 或无关回执；仅在 revision 前进且严格生效回读匹配时确认；
 * - 切模型严格核对 `model_effective === expectedModel`（缺 `model_effective` 绝不回退配置字段 `model`）；
 * - 切思考深度严格核对所属目标模型与 `flags.modelReasoningEffort`。
 */
export function evaluateGrokConfigReadback(input: {
  expectedModel?: string;
  expectedEffort?: string;
  targetModel?: string;
  baseRevision: number;
  baseUpdateId?: string | null;
  updateId?: string | null;
  after: NodeConfigRead | null;
}): GrokConfigReadbackOutcome {
  const after = input.after;
  if (!after) return { kind: 'unconfirmed' };

  const lastUpdate = after.last_update ?? null;
  const observedUpdateId = (lastUpdate?.update_id ?? '').trim() || null;
  const lastStatus = (lastUpdate?.status ?? lastUpdate?.observed_status ?? '').trim().toLowerCase();
  const expectedUpdateId = (input.updateId ?? '').trim() || null;
  const baseUpdateId = (input.baseUpdateId ?? '').trim() || null;

  const verifyStrictValueMatch = (): boolean => {
    if (input.expectedModel) {
      const target = input.expectedModel.trim();
      // 严格核实 model_effective，绝不在缺失 model_effective 时回退 configured model。
      const effective = (after.model_effective ?? '').trim();
      if (effective !== target) return false;
    }
    if (input.expectedEffort) {
      const targetEffort = input.expectedEffort.trim().toLowerCase();
      if (input.targetModel) {
        const expectedM = input.targetModel.trim();
        const observedM = (after.model_effective ?? after.model ?? '').trim();
        if (observedM !== expectedM) return false;
      }
      const observedEffort = typeof after.flags?.modelReasoningEffort === 'string'
        ? after.flags.modelReasoningEffort.trim().toLowerCase()
        : '';
      if (observedEffort !== targetEffort) return false;
    }
    return true;
  };

  // 分支 1：有本次回执号 updateId —— 严格绑定本次回执，不接受任何错号终态
  if (expectedUpdateId) {
    if (!observedUpdateId || observedUpdateId !== expectedUpdateId) {
      return { kind: 'unconfirmed' };
    }
    if (lastStatus === 'rejected' || lastStatus === 'failed') {
      return { kind: 'rejected', reason: (lastUpdate?.error ?? lastStatus).trim() || 'rejected' };
    }
    if (lastStatus !== 'applied') {
      return { kind: 'unconfirmed' };
    }
    return verifyStrictValueMatch() ? { kind: 'confirmed' } : { kind: 'unconfirmed' };
  }

  // 分支 2：无回执号（提交超时/网络中断，结果不明）—— 严禁采信旧回执或无前进的错号终态
  const isStaleBaseUpdate = !!observedUpdateId && !!baseUpdateId && observedUpdateId === baseUpdateId;
  const revisionAdvanced = after.config_revision > input.baseRevision;

  if (!isStaleBaseUpdate && observedUpdateId && (lastStatus === 'rejected' || lastStatus === 'failed')) {
    // 只有当新回执明确指向本次 revision 或本次请求模型时才视为明确拒绝；无关旧回执忽略
    const requestedModel = (lastUpdate as { requested_model?: string | null } | null)?.requested_model?.trim() ?? '';
    const matchesTarget = revisionAdvanced
      || (!!input.expectedModel && requestedModel === input.expectedModel.trim());
    if (matchesTarget) {
      return { kind: 'rejected', reason: (lastUpdate?.error ?? lastStatus).trim() || 'rejected' };
    }
    return { kind: 'unconfirmed' };
  }

  if (!revisionAdvanced) return { kind: 'unconfirmed' };
  if (isStaleBaseUpdate) return { kind: 'unconfirmed' };
  return verifyStrictValueMatch() ? { kind: 'confirmed' } : { kind: 'unconfirmed' };
}
