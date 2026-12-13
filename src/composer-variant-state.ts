// #6159 —— 聊天页「思考档位」即时回显、会话保鲜、独立写入确认状态机与 10 组主题对比度自检。
// 纯逻辑（不 import react-native），供 ChatScreen、ComposerVariantPicker 与单测直接复用。

import type { NodeConfigRead, UpdateNodeConfigResult } from './api';
import { t } from './i18n';
import {
  composerVariantValueLabel,
  type ComposerVariantPillState,
} from './composer-model-label';
import { confirmComposerModelSwitch, confirmComposerVariantSwitch } from './composer-model-palette';
import { confirmComposerAgentSwitch } from './composer-agent';
import { variantWritable, type VariantChoices } from './node-variant-patch';
import { resolvePalette, THEME_STYLE_IDS, type ThemeMode, type ThemeStyleId } from './theme';

/** 35s 仅作按需刷新新鲜度门槛，绝不作为清空缓存计时器（#6159 DoD #1）。 */
export const COMPOSER_CONFIG_FRESHNESS_MS = 35_000;

/** 聊天层档位确认轮询间隔（ms）：覆盖 1.5s / 6s 延迟并能在 ~12s 内诚实落入「尚未确认」。 */
export const VARIANT_CONFIRM_RETRY_DELAYS_MS: readonly number[] = [
  300, 1200, 1500, 1500, 1500, 2000, 2000, 2000,
];

/** #6164 聊天层后台热切换模型读回轮询间隔（ms）：首轮 0ms 捕获快回执，后续后台覆盖心跳延迟，绝不阻塞浮层。 */
export const MODEL_CONFIRM_HOT_POLL_DELAYS_MS: readonly number[] = [
  0, 350, 750, 1200, 1500,
];

/** #6164 聊天层后台 Agent 切换读回轮询间隔（ms）：替代旧弹窗内 12×500ms 阻塞。 */
export const AGENT_CONFIRM_POLL_DELAYS_MS: readonly number[] = [
  0, 350, 750, 1200, 1500,
];

/** 同域会话级有效配置快照：按不透明 scope 引用隔离，换账号/网络/节点/会话当帧失效。 */
export interface ScopedComposerConfig {
  scope: object;
  nodeId: string;
  fetchedAt: number;
  /** 最近一次同域刷新是否失败（true = 保留上次确认值并标「上次读取」）。 */
  stale: boolean;
  config: NodeConfigRead;
  model: string;
  hasVariantField: boolean;
  modelVariant: string | null | undefined;
  variantCapable: boolean;
}

export type ScopedConfigLoadStatus = 'idle' | 'loading' | 'ready' | 'error' | 'unauthorized';

export interface ScopedComposerConfigState {
  scope: object;
  status: ScopedConfigLoadStatus;
  entry: ScopedComposerConfig | null;
}

export function createScopedConfigState(scope: object): ScopedComposerConfigState {
  return { scope, status: 'idle', entry: null };
}

/** 同域且未失权时返回当前会话级快照；35s/60s 仅影响是否刷新，绝不清空已确认值。 */
export function activeScopedComposerConfig(
  state: ScopedComposerConfigState | null,
  scope: object,
): ScopedComposerConfig | null {
  if (!state || state.scope !== scope || !state.entry || state.entry.scope !== scope) return null;
  return state.entry;
}

/** 35s 新鲜度门槛：用于回前台/重聚焦/展开时决定是否按需复核，绝不触发清空。 */
export function shouldRefreshComposerConfig(
  state: ScopedComposerConfigState | null,
  scope: object,
  now = Date.now(),
  freshnessMs = COMPOSER_CONFIG_FRESHNESS_MS,
): boolean {
  const entry = activeScopedComposerConfig(state, scope);
  if (!entry) return true;
  if (entry.stale) return true;
  return now - entry.fetchedAt >= freshnessMs;
}

/** 档位再校验完整模型 ID：模型不匹配时不复用旧模型的档位值。 */
export function readScopedComposerVariant(
  entry: ScopedComposerConfig | null,
  expectedModel: string | null | undefined,
): string | null | undefined {
  if (!entry || !entry.hasVariantField) return undefined;
  const want = (expectedModel ?? '').trim();
  if (want && entry.model && entry.model !== want) return undefined;
  return entry.modelVariant;
}

/** 识别失权错误（401/403 或明确未授权）：失权必须立即清空同域缓存。 */
export function isConfigAuthLossError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /\b401\b|\b403\b|unauthoriz|forbidden|access denied|token_invalid|invalid_token/i.test(msg);
}

/** 收到同域 config 读回后更新快照（仅在 scope 仍匹配时应用）。 */
export function applyScopedConfigReadback(
  prev: ScopedComposerConfigState | null,
  scope: object,
  nodeId: string,
  value: NodeConfigRead | null,
  now = Date.now(),
): ScopedComposerConfigState {
  if (!value) {
    // 404/501/无接口：若之前同域有有效值则保留并标 stale，否则落 ready + null（未获取）。
    const keep = prev?.scope === scope ? prev.entry : null;
    if (keep && keep.scope === scope) {
      return { scope, status: 'error', entry: { ...keep, stale: true } };
    }
    return { scope, status: 'ready', entry: null };
  }
  const model = (value.model_effective ?? '').trim();
  const hasVariantField = Object.prototype.hasOwnProperty.call(value, 'modelVariant') && value.modelVariant !== undefined;
  const variantCapable = value.opencode_variant_config_capable === true || value.variant_capable === true;
  return {
    scope,
    status: 'ready',
    entry: {
      scope,
      nodeId,
      fetchedAt: now,
      stale: false,
      config: value,
      model,
      hasVariantField,
      modelVariant: hasVariantField ? (value.modelVariant ?? null) : undefined,
      variantCapable,
    },
  };
}

/** 刷新失败时的状态转移：失权立刻清空；一般网络失败保留同域已确认值并标「上次读取」。 */
export function applyScopedConfigFailure(
  prev: ScopedComposerConfigState | null,
  scope: object,
  error: unknown,
): ScopedComposerConfigState {
  if (isConfigAuthLossError(error)) {
    return { scope, status: 'unauthorized', entry: null };
  }
  const keep = prev?.scope === scope ? prev.entry : null;
  if (keep && keep.scope === scope) {
    return { scope, status: 'error', entry: { ...keep, stale: true } };
  }
  return { scope, status: 'error', entry: null };
}

// ── 聊天层思考档位写入与确认状态机（浮层卸载不打断） ──────────────────────

export type VariantWriteState =
  | { kind: 'idle' }
  | {
      kind: 'pending';
      scope: object;
      nodeId: string;
      model: string;
      requestedVariant: string | null;
      previousVariant: string | null | undefined;
      updateId?: string;
      startedAt: number;
    }
  | {
      kind: 'unconfirmed';
      scope: object;
      nodeId: string;
      model: string;
      requestedVariant: string | null;
      previousVariant: string | null | undefined;
      baseRevision?: number;
      updateId?: string;
      reason: string;
    }
  | {
      kind: 'rejected';
      scope: object;
      nodeId: string;
      model: string;
      requestedVariant: string | null;
      restoredVariant: string | null | undefined;
      reason: string;
    }
  | {
      kind: 'confirmed';
      scope: object;
      nodeId: string;
      model: string;
      variant: string | null;
      confirmedAt: number;
    };

export type ModelWriteState =
  | { kind: 'idle' }
  | {
      kind: 'pending';
      scope: object;
      nodeId: string;
      requestedModel: string;
      previousModel: string;
      baseRevision?: number;
      updateId?: string;
      applyMode?: string;
    }
  | {
      kind: 'unconfirmed';
      scope: object;
      nodeId: string;
      requestedModel: string;
      previousModel: string;
      baseRevision?: number;
      updateId?: string;
      applyMode?: string;
      /** OpenCode V2 模型切换需验证 model_effective 与本次 update_id 一致，不可拿配置 model 字段提前放行。 */
      requireEffectiveModel?: boolean;
      reason: string;
    }
  | {
      kind: 'rejected';
      scope: object;
      nodeId: string;
      previousModel: string;
      reason: string;
    };

export type AgentWriteState =
  | { kind: 'idle' }
  | {
      kind: 'pending';
      scope: object;
      nodeId: string;
      requestedAgent: string;
      previousAgent: string | undefined;
      baseRevision?: number;
      updateId?: string;
    }
  | {
      kind: 'unconfirmed';
      scope: object;
      nodeId: string;
      requestedAgent: string;
      previousAgent: string | undefined;
      baseRevision?: number;
      updateId?: string;
      reason: string;
    }
  | {
      kind: 'rejected';
      scope: object;
      nodeId: string;
      requestedAgent: string;
      previousAgent: string | undefined;
      reason: string;
    }
  | {
      kind: 'confirmed';
      scope: object;
      nodeId: string;
      agent: string;
      confirmedAt: number;
    };

export function activeVariantWriteState(state: VariantWriteState, scope: object): VariantWriteState {
  if (state.kind === 'idle') return state;
  return state.scope === scope ? state : { kind: 'idle' };
}

export function activeModelWriteState(state: ModelWriteState, scope: object): ModelWriteState {
  if (state.kind === 'idle') return state;
  return state.scope === scope ? state : { kind: 'idle' };
}

export function activeAgentWriteState(state: AgentWriteState, scope: object): AgentWriteState {
  if (state.kind === 'idle') return state;
  return state.scope === scope ? state : { kind: 'idle' };
}

/** 区分明确拒绝（4xx/冲突/业务 ok:false）与传输结果未知（5xx/408/断流/异常）。 */
export function isUncertainNodeConfigWriteResult(res: UpdateNodeConfigResult): boolean {
  return !res.ok && !res.conflict && (res as { uncertain?: boolean }).uncertain === true;
}

/** #6159 / #6164 / #88044：同节点模型、思考档位与 Agent 写入互斥，覆盖 pending 与 unconfirmed（未决态仍禁止发起新写入，只读刷新不受阻）。 */
export function isNodeConfigWriteBlocked(input: {
  writeBusy: boolean;
  variantWrite: VariantWriteState;
  modelWrite: ModelWriteState;
  agentWrite?: AgentWriteState;
  scope: object;
}): boolean {
  if (input.writeBusy) return true;
  const vw = activeVariantWriteState(input.variantWrite, input.scope);
  if (vw.kind === 'pending' || vw.kind === 'unconfirmed') return true;
  const mw = activeModelWriteState(input.modelWrite, input.scope);
  if (mw.kind === 'pending' || mw.kind === 'unconfirmed') return true;
  if (input.agentWrite) {
    const aw = activeAgentWriteState(input.agentWrite, input.scope);
    if (aw.kind === 'pending' || aw.kind === 'unconfirmed') return true;
  }
  return false;
}

/**
 * 评估一次 config 读回对在途/待复核档位写入的结论：
 * - confirmed：本次 update_id 终局 applied 且顶层 modelVariant 与目标一致；或提交丢回执（无 update_id）但 config_revision 推进且实报档位已收敛至目标值；
 * - rejected：本次 update_id（或丢回执但 revision 推进）明确 terminal rejected / failed，或明确回填了与目标不一致的另一具体档位；
 * - pending：仍在等待（读回失败 / 仍为旧值旧 revision / 尚未终局 / ACK 已到但 modelVariant 待回填）。
 */
export function evaluateVariantWriteReadback(input: {
  after: NodeConfigRead | null;
  updateId: string | undefined;
  requestedModel: string;
  requestedVariant: string | null;
  baseRevision?: number;
}): { kind: 'confirmed' } | { kind: 'rejected'; reason: string } | { kind: 'pending'; reason: string } {
  const { after, updateId, requestedModel, requestedVariant, baseRevision } = input;
  if (!after) return { kind: 'pending', reason: 'empty_readback' };
  const last = after.last_update;
  const sameUpdate = !!updateId && last?.update_id === updateId;
  const revBumped = typeof baseRevision === 'number'
    && typeof after.config_revision === 'number'
    && after.config_revision > baseRevision;
  const effective = typeof after.model_effective === 'string' ? after.model_effective.trim() : '';
  const hasField = Object.prototype.hasOwnProperty.call(after, 'modelVariant') && after.modelVariant !== undefined;
  const observed = hasField ? (after.modelVariant ?? null) : undefined;

  if (sameUpdate && last?.terminal === true && (last.status === 'rejected' || last.status === 'failed')) {
    return { kind: 'rejected', reason: (last.error || last.status || 'rejected').trim() };
  }
  // 提交丢回执（客户端未拿到 updateId）时的只读核实：必须观察到 revision 推进才敢判本次终态，绝不拿旧快照冒充终态。
  if (!updateId) {
    if (!revBumped) {
      return { kind: 'pending', reason: 'awaiting_revision_advance' };
    }
    if (last?.terminal === true && (last.status === 'rejected' || last.status === 'failed')) {
      return { kind: 'rejected', reason: (last.error || last.status || 'rejected').trim() };
    }
    if (effective === requestedModel && hasField && observed === requestedVariant
      && (!last || (last.status === 'applied' && last.terminal !== false))) {
      return { kind: 'confirmed' };
    }
    if (last?.terminal === true && last.status === 'applied' && hasField && observed !== null && observed !== requestedVariant) {
      return { kind: 'rejected', reason: 'variant_mismatch_after_apply' };
    }
    return { kind: 'pending', reason: 'dropped_submit_unconfirmed' };
  }
  const verdict = confirmComposerVariantSwitch({
    after,
    updateId,
    requestedModel,
    requestedVariant,
  });
  if (verdict.confirmed) return { kind: 'confirmed' };
  if (verdict.pending) return { kind: 'pending', reason: verdict.reason };
  // 若已收到本次 update_id 且终局 applied，但返回了另一个明确不相等的档位（非 null/非缺失）→ 明确拒绝/回退。
  if (sameUpdate && last?.terminal === true && last.status === 'applied' && hasField && observed !== null && observed !== requestedVariant) {
    return { kind: 'rejected', reason: verdict.reason };
  }
  return { kind: 'pending', reason: verdict.reason };
}

/**
 * 评估一次 config 读回对在途/待复核模型写入（OpenCode V2 / AGY / 非 AGY ACP，hot 与 restart 全口径）的结论（绝不提前清空未确认态）：
 * - 刷新失败（after=null）或仍读回旧值 → pending（保持 unconfirmed）；
 * - 有 updateId 时，必须匹配本次 updateId：错号/旧请求（如请求 A）即便 config_revision 递增且 config.model 已改，也绝不提前解锁；
 * - 匹配本次 updateId 且终局失败（rejected/failed/timeout）→ rejected；
 * - 匹配本次 updateId 且终局 applied（terminal !== false）且生效模型达标（requireEffectiveModel=true 或快照含 model_effective 时严核 model_effective === requestedModel）→ confirmed；
 * - 无 updateId（502/丢回执）时，必须 revision 推进、无未决/非终局状态且生效模型达标才判 confirmed，绝不被旧 model_effective 提前解锁。
 */
export function evaluateModelWriteReadback(input: {
  after: NodeConfigRead | null;
  updateId?: string;
  requestedModel: string;
  previousModel?: string;
  baseRevision?: number;
  applyMode?: string | null;
  requireEffectiveModel?: boolean;
}): { kind: 'confirmed' } | { kind: 'rejected'; reason: string } | { kind: 'pending'; reason: string } {
  const { after, updateId, requestedModel, baseRevision, requireEffectiveModel } = input;
  if (!after) return { kind: 'pending', reason: 'empty_readback' };
  const last = after.last_update;
  const sameUpdate = !!updateId && !!last?.update_id && last.update_id === updateId;
  const revBumped = typeof baseRevision === 'number'
    && typeof after.config_revision === 'number'
    && after.config_revision > baseRevision;
  const effectiveText = typeof after.model_effective === 'string' ? after.model_effective.trim() : '';
  const configuredText = typeof after.model === 'string' ? after.model.trim() : '';
  const hasEffectiveField = effectiveText.length > 0;
  const targetEffectiveMatched = requireEffectiveModel
    ? effectiveText === requestedModel
    : (hasEffectiveField ? effectiveText === requestedModel : configuredText === requestedModel);

  // 提交丢回执（无 updateId）场景：必须 revision 推进、生效模型达标且 last_update 非未决/非终局，防止旧快照或旧 model_effective 提前解锁。
  if (!updateId) {
    if (!revBumped) {
      return { kind: 'pending', reason: 'awaiting_revision_advance' };
    }
    if (last?.status === 'rejected' || last?.status === 'failed' || last?.status === 'timeout') {
      return { kind: 'rejected', reason: (last.error || last.status || 'failed').trim() };
    }
    if (targetEffectiveMatched && (!last || (last.status === 'applied' && last.terminal !== false))) {
      return { kind: 'confirmed' };
    }
    return { kind: 'pending', reason: 'dropped_submit_unconfirmed' };
  }

  // 有 updateId 时（覆盖 OpenCode V2 / AGY / 非 AGY ACP 的 hot 与 restart 全模式）：
  // 绝不允许错号（如旧请求 A）凭 config_revision 递增或 config.model 已写入提前解除请求 B 的互斥锁。
  if (!sameUpdate) {
    return { kind: 'pending', reason: 'update_id_mismatch' };
  }
  if (last?.status === 'rejected' || last?.status === 'failed' || last?.status === 'timeout') {
    return { kind: 'rejected', reason: (last.error || last.status || 'failed').trim() };
  }
  if (requireEffectiveModel) {
    const verdict = confirmComposerModelSwitch({
      after,
      updateId,
      requested: requestedModel,
    });
    if (verdict.confirmed) return { kind: 'confirmed' };
    return { kind: 'pending', reason: verdict.reason };
  }
  if (last?.status === 'applied' && last.terminal !== false && targetEffectiveMatched) {
    return { kind: 'confirmed' };
  }
  return { kind: 'pending', reason: last?.status === 'applied' ? 'awaiting_effective_model' : (last?.status || 'restarting_or_pending') };
}

/**
 * #6164 评估一次 config 读回对在途/待复核 Agent 写入的结论：
 * - confirmed：本次 update_id 终局 applied 且读回 agent 匹配请求值；或提交丢回执（无 updateId）但 revision 推进且 agent 收敛至目标值；
 * - rejected：本次 update_id（或丢回执但 revision 推进）明确终局 failed/rejected/timeout，或已终局 applied 但读回 agent 不匹配（agent_readback_mismatch）；
 * - pending：仍在等待（读回空 / 错 update_id / 非终局 pending / 旧 revision）。
 */
export function evaluateAgentWriteReadback(input: {
  after: NodeConfigRead | null;
  updateId?: string;
  requestedAgent: string;
  baseRevision?: number;
}): { kind: 'confirmed' } | { kind: 'rejected'; reason: string } | { kind: 'pending'; reason: string } {
  const { after, updateId, requestedAgent, baseRevision } = input;
  if (!after) return { kind: 'pending', reason: 'empty_readback' };
  const last = after.last_update;
  const sameUpdate = !!updateId && !!last?.update_id && last.update_id === updateId;
  const revBumped = typeof baseRevision === 'number'
    && typeof after.config_revision === 'number'
    && after.config_revision > baseRevision;
  const observed = typeof after.agent === 'string' ? after.agent.trim() : '';

  if (!updateId) {
    if (!revBumped) return { kind: 'pending', reason: 'awaiting_revision_advance' };
    if (last?.status === 'rejected' || last?.status === 'failed' || last?.status === 'timeout') {
      return { kind: 'rejected', reason: (last.error || last.status || 'failed').trim() };
    }
    if (observed === requestedAgent && (!last || (last.status === 'applied' && last.terminal !== false))) {
      return { kind: 'confirmed' };
    }
    if (last?.terminal === true && last.status === 'applied' && observed && observed !== requestedAgent) {
      return { kind: 'rejected', reason: 'agent_readback_mismatch' };
    }
    return { kind: 'pending', reason: 'dropped_submit_unconfirmed' };
  }

  const verdict = confirmComposerAgentSwitch({ after, updateId, requested: requestedAgent });
  if (verdict.confirmed) return { kind: 'confirmed' };
  if (sameUpdate && (last?.terminal === true || last?.status === 'applied' || last?.status === 'failed' || last?.status === 'rejected' || last?.status === 'timeout')) {
    return { kind: 'rejected', reason: verdict.reason };
  }
  return { kind: 'pending', reason: verdict.reason };
}

/** 构造独立档位选择器的可选行（只列当前模型实报可选值 + 允许重置时的「默认 · 由模型决定」）。 */
export interface VariantPickerOption {
  key: string;
  value: string | null;
  selected: boolean;
}

export function buildVariantPickerOptions(input: {
  choices: VariantChoices;
  currentVariant: string | null | undefined;
  allowDefaultReset?: boolean;
}): VariantPickerOption[] {
  if (input.choices.kind !== 'list') return [];
  const options: VariantPickerOption[] = [];
  const includeDefault = input.allowDefaultReset !== false;
  if (includeDefault) {
    options.push({
      key: '__default',
      value: null,
      selected: input.currentVariant === null,
    });
  }
  for (const val of input.choices.options) {
    options.push({
      key: val,
      value: val,
      selected: input.currentVariant === val,
    });
  }
  return options;
}

/** 计算底部思考档位胶囊当前应展示的状态（覆盖首读中 / 明确值 / 待确认 / 只读 / 未获取 / 不可用）。 */
export function resolveComposerVariantPillState(input: {
  configState: ScopedComposerConfigState | null;
  scope: object;
  effectiveModel: string;
  runtime?: string | null;
  generation?: string | null;
  choices: VariantChoices;
  writeState: VariantWriteState;
  hasTargetNode: boolean;
  targetLoadPending: boolean;
}): ComposerVariantPillState {
  const ws = activeVariantWriteState(input.writeState, input.scope);
  const entry = activeScopedComposerConfig(input.configState, input.scope);
  const confirmedVariant = readScopedComposerVariant(entry, input.effectiveModel);
  const gate = variantWritable({
    variantCapable: entry?.variantCapable ?? null,
    runtime: input.runtime ?? entry?.config.runtime ?? null,
  });

  // 1) 在途乐观换档：同一交互帧立即显示新档位 + 待确认
  if (ws.kind === 'pending') {
    return { kind: 'value', value: ws.requestedVariant, pending: true };
  }

  // 2) 明确不支持（如明确无可选档位且无值、或非 V2/v1 无值且已确认不支持）
  if (input.generation === 'v1' && confirmedVariant === undefined) {
    return { kind: 'unavailable' };
  }
  if (input.choices.kind === 'none' && confirmedVariant === undefined) {
    return { kind: 'unavailable' };
  }
  if (entry && !entry.hasVariantField && !entry.variantCapable && input.choices.kind === 'none') {
    return { kind: 'unavailable' };
  }

  // 3) 已有同域确认值（含 null=默认、六档、或未知枚举原词）→ 始终展示，35s/60s 不清空
  if (confirmedVariant !== undefined) {
    const readOnly = !input.hasTargetNode || !gate.ok || input.choices.kind !== 'list';
    return {
      kind: 'value',
      value: confirmedVariant,
      readOnly,
      stale: entry?.stale === true,
    };
  }

  // 4) 首读中
  const loading = input.targetLoadPending || (input.configState?.scope === input.scope && input.configState.status === 'loading');
  if (loading) {
    return { kind: 'loading' };
  }

  // 5) 缺字段 / 读取失败无缓存 / 失权 → 未获取（点按重读）
  return { kind: 'unfetched' };
}

export type VariantInlineNotice =
  | null
  | { kind: 'pending'; text: string }
  | { kind: 'rejected'; text: string }
  | { kind: 'unconfirmed'; text: string }
  | { kind: 'stale'; text: string }
  | { kind: 'reselect'; text: string };

/** 计算胶囊旁的轻量状态提示（三态可辨：待确认 / 已回退 / 尚未确认可刷新 / 上次读取 / 换模重选）。 */
export function resolveVariantInlineNotice(input: {
  scope: object;
  writeState: VariantWriteState;
  configState: ScopedComposerConfigState | null;
  needsReselect: boolean;
}): VariantInlineNotice {
  const ws = activeVariantWriteState(input.writeState, input.scope);
  if (ws.kind === 'pending') {
    return { kind: 'pending', text: t('chat.variantStatus.waiting') };
  }
  if (ws.kind === 'unconfirmed') {
    return { kind: 'unconfirmed', text: t('chat.variantStatus.unconfirmed') };
  }
  if (ws.kind === 'rejected') {
    const restoredLabel = ws.restoredVariant === undefined
      ? t('chat.variantPill.unfetched')
      : composerVariantValueLabel(ws.restoredVariant);
    return { kind: 'rejected', text: t('chat.variantStatus.rejected', { value: restoredLabel }) };
  }
  if (input.needsReselect) {
    return { kind: 'reselect', text: t('chat.variantStatus.reselectPrompt') };
  }
  const entry = activeScopedComposerConfig(input.configState, input.scope);
  if (entry?.stale) {
    return { kind: 'stale', text: t('chat.variantStatus.stale') };
  }
  return null;
}

// ── 5 主题 × 浅深色（10 组）WCAG 对比度核算与安全取色（#6159 DoD #5） ────

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  const full = clean.length === 3
    ? clean.split('').map(c => c + c).join('')
    : clean.slice(0, 6);
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ];
}

function relativeLuminance(rgb: [number, number, number]): number {
  const ch = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(rgb[0]) + 0.7152 * ch(rgb[1]) + 0.0722 * ch(rgb[2]);
}

/** 计算两个不透明 `#rrggbb` 颜色的 WCAG 2.1 对比度比值。 */
export function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(parseHexRgb(fgHex));
  const l2 = relativeLuminance(parseHexRgb(bgHex));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/** 优先用 accent，对比度不足门槛（如 3.0 / 4.5）时自动回退至 text（#88021 DoD #5）。 */
export function pickAccessibleAccent(accentHex: string, bgHex: string, fallbackTextHex: string, minRatio = 3.0): string {
  return contrastRatio(accentHex, bgHex) >= minRatio ? accentHex : fallbackTextHex;
}

export interface VariantThemeContrastRow {
  style: ThemeStyleId;
  mode: ThemeMode;
  pillTextOnSubtle: { fg: string; bg: string; ratio: number };
  pillSecondaryOnSubtle: { fg: string; bg: string; ratio: number };
  sheetTextOnFloating: { fg: string; bg: string; ratio: number };
  sheetSecondaryOnFloating: { fg: string; bg: string; ratio: number };
  selectedTextOnRailActive: { fg: string; bg: string; ratio: number };
  selectedSecondaryOnRailActive: { fg: string; bg: string; ratio: number };
  hoverTextOnRowHover: { fg: string; bg: string; ratio: number };
  checkAccentOnRailActive: { fg: string; bg: string; ratio: number };
  focusRingOnFloating: { fg: string; bg: string; ratio: number };
  focusRingOnSubtle: { fg: string; bg: string; ratio: number };
  allPass: boolean;
}

/** 对 5 套主题 × 浅深色共 10 组真实合成色对逐一核算对比度。 */
export function auditVariantPickerThemeContrast(): VariantThemeContrastRow[] {
  const rows: VariantThemeContrastRow[] = [];
  for (const style of THEME_STYLE_IDS) {
    for (const mode of ['light', 'dark'] as ThemeMode[]) {
      const p = resolvePalette(mode, style);
      const checkFg = pickAccessibleAccent(p.accent, p.railActiveBg, p.text, 3.0);
      const ringFloatingFg = pickAccessibleAccent(p.accent, p.floatingBg, p.text, 3.0);
      const ringSubtleFg = pickAccessibleAccent(p.accent, p.subtleFill, p.text, 3.0);
      const pair = (fg: string, bg: string) => ({ fg, bg, ratio: Math.round(contrastRatio(fg, bg) * 100) / 100 });
      const row: VariantThemeContrastRow = {
        style,
        mode,
        pillTextOnSubtle: pair(p.text, p.subtleFill),
        pillSecondaryOnSubtle: pair(p.textSecondary, p.subtleFill),
        sheetTextOnFloating: pair(p.text, p.floatingBg),
        sheetSecondaryOnFloating: pair(p.textSecondary, p.floatingBg),
        selectedTextOnRailActive: pair(p.text, p.railActiveBg),
        selectedSecondaryOnRailActive: pair(p.textSecondary, p.railActiveBg),
        hoverTextOnRowHover: pair(p.text, p.rowHover),
        checkAccentOnRailActive: pair(checkFg, p.railActiveBg),
        focusRingOnFloating: pair(ringFloatingFg, p.floatingBg),
        focusRingOnSubtle: pair(ringSubtleFg, p.subtleFill),
        allPass: false,
      };
      row.allPass = row.pillTextOnSubtle.ratio >= 4.5
        && row.pillSecondaryOnSubtle.ratio >= 4.5
        && row.sheetTextOnFloating.ratio >= 4.5
        && row.sheetSecondaryOnFloating.ratio >= 4.5
        && row.selectedTextOnRailActive.ratio >= 4.5
        && row.selectedSecondaryOnRailActive.ratio >= 4.5
        && row.hoverTextOnRowHover.ratio >= 4.5
        && row.checkAccentOnRailActive.ratio >= 3.0
        && row.focusRingOnFloating.ratio >= 3.0
        && row.focusRingOnSubtle.ratio >= 3.0;
      rows.push(row);
    }
  }
  return rows;
}
