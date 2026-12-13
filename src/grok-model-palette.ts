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

export function evaluateGrokConfigReadback(input: {
  expectedModel?: string;
  expectedEffort?: string;
  baseRevision: number;
  after: NodeConfigRead | null;
}): GrokConfigReadbackOutcome {
  const after = input.after;
  if (!after) return { kind: 'unconfirmed' };

  const lastStatus = (after.last_update?.status ?? after.last_update?.observed_status ?? '').trim().toLowerCase();
  if (lastStatus === 'rejected' || lastStatus === 'failed') {
    return { kind: 'rejected', reason: (after.last_update?.error ?? lastStatus).trim() || 'rejected' };
  }

  const progressed = after.config_revision > input.baseRevision || lastStatus === 'applied';
  if (!progressed) return { kind: 'unconfirmed' };

  if (input.expectedModel) {
    const target = input.expectedModel.trim();
    const observed = (after.model_effective ?? after.model ?? '').trim();
    if (observed === target) return { kind: 'confirmed' };
    return { kind: 'unconfirmed' };
  }

  if (input.expectedEffort) {
    const target = input.expectedEffort.trim().toLowerCase();
    const observed = typeof after.flags?.modelReasoningEffort === 'string'
      ? after.flags.modelReasoningEffort.trim().toLowerCase()
      : '';
    if (observed === target) return { kind: 'confirmed' };
    return { kind: 'unconfirmed' };
  }

  return { kind: 'confirmed' };
}
