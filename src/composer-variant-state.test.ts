// ck-style（scripts/run-tests.mjs 执行）—— #6159 思考档位即时回显、会话保鲜、乐观确认状态机与 10 组主题对比度。
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { setLanguagePreference } from './i18n';
import {
  composerModelShortLabel,
  composerVariantOptionMeta,
  composerVariantPillA11y,
  composerVariantPillHasChevron,
  composerVariantPillText,
  composerVariantValueLabel,
} from './composer-model-label';
import {
  activeModelWriteState,
  activeScopedComposerConfig,
  applyScopedConfigFailure,
  applyScopedConfigReadback,
  auditVariantPickerThemeContrast,
  buildVariantPickerOptions,
  COMPOSER_CONFIG_FRESHNESS_MS,
  contrastRatio,
  createScopedConfigState,
  evaluateModelWriteReadback,
  evaluateVariantWriteReadback,
  isConfigAuthLossError,
  isNodeConfigWriteBlocked,
  isUncertainNodeConfigWriteResult,
  pickAccessibleAccent,
  readScopedComposerVariant,
  resolveComposerVariantPillState,
  resolveVariantInlineNotice,
  shouldRefreshComposerConfig,
  type ModelWriteState,
  type VariantWriteState,
} from './composer-variant-state';
import { updateNodeConfig, type HubConfig, type NodeConfigRead } from './api';

setLanguagePreference('zh');
let n = 0;
const ck = (name: string, cond: boolean, extra = '') => {
  n += 1;
  assert.ok(cond, `${name}${extra ? ` — ${extra}` : ''}`);
  console.log(`PASS: ${name}`);
};

// ── 1. 短名与思考档位映射 ──
ck('short label strips recognized provider only and preserves path/version/suffix',
  composerModelShortLabel('openai/gpt-6.3-astra') === 'gpt-6.3-astra'
  && composerModelShortLabel('anthropic/claude-sonnet-4-5-20250929') === 'claude-sonnet-4-5-20250929'
  && composerModelShortLabel('openrouter/anthropic/claude-sonnet-4.5:free') === 'anthropic/claude-sonnet-4.5:free'
  && composerModelShortLabel('internal-proxy/v2/model-x') === 'internal-proxy/v2/model-x'
  && composerModelShortLabel('bare-model') === 'bare-model');

ck('variant labels map null, 6 standard levels, unknown enum verbatim, and undefined',
  composerVariantValueLabel(null) === '默认'
  && composerVariantValueLabel('none') === '无'
  && composerVariantValueLabel('low') === '低'
  && composerVariantValueLabel('medium') === '中'
  && composerVariantValueLabel('high') === '高'
  && composerVariantValueLabel('xhigh') === '超高'
  && composerVariantValueLabel('max') === '极高'
  && composerVariantValueLabel('minimal') === 'minimal'
  && composerVariantValueLabel(undefined) === '未知');

ck('option meta shows Chinese + raw enum or default subtitle, without duplicating unknown enum',
  JSON.stringify(composerVariantOptionMeta(null)) === JSON.stringify({ primary: '默认', secondary: '由模型决定' })
  && JSON.stringify(composerVariantOptionMeta('high')) === JSON.stringify({ primary: '高', secondary: 'high' })
  && JSON.stringify(composerVariantOptionMeta('xhigh')) === JSON.stringify({ primary: '超高', secondary: 'xhigh' })
  && JSON.stringify(composerVariantOptionMeta('minimal')) === JSON.stringify({ primary: 'minimal', secondary: null }));

// ── 2. 会话期保鲜（35s 仅刷新门槛不清空）、作用域隔离与失权立即清除 ──
const scopeA = {};
const scopeB = {};
const cfgA: NodeConfigRead = {
  node_id: 'n_dash',
  config_revision: 3,
  model: 'openai/gpt-6.3-astra',
  model_effective: 'openai/gpt-6.3-astra',
  modelVariant: null,
  config_update_capable: true,
  opencode_variant_config_capable: true,
};
const state0 = createScopedConfigState(scopeA);
const state1 = applyScopedConfigReadback(state0, scopeA, 'n_dash', cfgA, 10_000);
ck('same-scope readback stays active at 36s and 60s (never wiped by 35s timer)',
  activeScopedComposerConfig(state1, scopeA)?.modelVariant === null
  && readScopedComposerVariant(activeScopedComposerConfig(state1, scopeA), 'openai/gpt-6.3-astra') === null
  && !shouldRefreshComposerConfig(state1, scopeA, 10_000 + COMPOSER_CONFIG_FRESHNESS_MS - 1)
  && shouldRefreshComposerConfig(state1, scopeA, 10_000 + 36_000)
  && shouldRefreshComposerConfig(state1, scopeA, 10_000 + 60_000));

ck('scope transition clears old value on the same render frame',
  activeScopedComposerConfig(state1, scopeB) === null);

ck('model ID mismatch rejects stale-model variant',
  readScopedComposerVariant(activeScopedComposerConfig(state1, scopeA), 'deepseek/deepseek-v4') === undefined);

const stateTransientErr = applyScopedConfigFailure(state1, scopeA, new Error('network timeout'));
ck('transient refresh failure preserves confirmed value and marks stale (上次读取)',
  activeScopedComposerConfig(stateTransientErr, scopeA)?.modelVariant === null
  && activeScopedComposerConfig(stateTransientErr, scopeA)?.stale === true
  && resolveVariantInlineNotice({
    scope: scopeA, writeState: { kind: 'idle' }, configState: stateTransientErr, needsReselect: false,
  })?.text === '上次读取');

const stateAuthLoss = applyScopedConfigFailure(state1, scopeA, new Error('HTTP 403 Forbidden'));
ck('401/403 auth loss clears cached config immediately',
  isConfigAuthLossError(new Error('HTTP 401'))
  && isConfigAuthLossError(new Error('HTTP 403'))
  && activeScopedComposerConfig(stateAuthLoss, scopeA) === null
  && stateAuthLoss.status === 'unauthorized');

// ── 3. 胶囊多态 & 选项构建 ──
const choices6 = { kind: 'list' as const, options: ['none', 'low', 'medium', 'high', 'xhigh', 'max'] };
ck('buildVariantPickerOptions prepends default and marks single selected row', (() => {
  const opts = buildVariantPickerOptions({ choices: choices6, currentVariant: null, allowDefaultReset: true });
  return opts.length === 7
    && opts[0].value === null && opts[0].selected === true
    && opts.filter(o => o.selected).length === 1;
})());

ck('buildVariantPickerOptions yields empty list when choices are unknown or none',
  buildVariantPickerOptions({ choices: { kind: 'unknown', options: [] }, currentVariant: null }).length === 0
  && buildVariantPickerOptions({ choices: { kind: 'none', options: [] }, currentVariant: null }).length === 0);

const pillNull = resolveComposerVariantPillState({
  configState: state1, scope: scopeA, effectiveModel: 'openai/gpt-6.3-astra',
  runtime: 'opencode-sdk', choices: choices6, writeState: { kind: 'idle' },
  hasTargetNode: true, targetLoadPending: false,
});
ck('initial null readback renders 思考 · 默认 with chevron and writable state',
  pillNull.kind === 'value' && pillNull.value === null && !pillNull.readOnly
  && composerVariantPillText(pillNull) === '思考 · 默认'
  && composerVariantPillHasChevron(pillNull));

const pillMissing = resolveComposerVariantPillState({
  configState: applyScopedConfigReadback(state0, scopeA, 'n_dash', {
    node_id: 'n_dash', config_revision: 3, model: 'openai/gpt-6.3-astra', model_effective: 'openai/gpt-6.3-astra',
    config_update_capable: true, opencode_variant_config_capable: true,
  }, 10_000),
  scope: scopeA, effectiveModel: 'openai/gpt-6.3-astra',
  runtime: 'opencode-sdk', choices: choices6, writeState: { kind: 'idle' },
  hasTargetNode: true, targetLoadPending: false,
});
ck('missing modelVariant field renders 思考 · 未获取 (never infers default)',
  pillMissing.kind === 'unfetched' && composerVariantPillText(pillMissing) === '思考 · 未获取');

const pillUnavailable = resolveComposerVariantPillState({
  configState: applyScopedConfigReadback(state0, scopeA, 'n_dash', {
    node_id: 'n_dash', config_revision: 3, model: 'openai/gpt-6.3-astra', model_effective: 'openai/gpt-6.3-astra',
    config_update_capable: true, opencode_variant_config_capable: false,
  }, 10_000),
  scope: scopeA, effectiveModel: 'openai/gpt-6.3-astra',
  runtime: 'opencode-sdk', choices: { kind: 'none', options: [] }, writeState: { kind: 'idle' },
  hasTargetNode: true, targetLoadPending: false,
});
ck('explicitly unsupported renders 思考 · 不可用 without chevron',
  pillUnavailable.kind === 'unavailable'
  && composerVariantPillText(pillUnavailable) === '思考 · 不可用'
  && !composerVariantPillHasChevron(pillUnavailable));

// ── 4. 乐观切换确认状态机：pending / confirmed / rejected / unconfirmed + 迟到回执 ──
const pendingWs: VariantWriteState = {
  kind: 'pending', scope: scopeA, nodeId: 'n_dash', model: 'openai/gpt-6.3-astra',
  requestedVariant: 'high', previousVariant: null, updateId: 'u_9', startedAt: 20_000,
};
const pillPending = resolveComposerVariantPillState({
  configState: state1, scope: scopeA, effectiveModel: 'openai/gpt-6.3-astra',
  runtime: 'opencode-sdk', choices: choices6, writeState: pendingWs,
  hasTargetNode: true, targetLoadPending: false,
});
ck('optimistic pending immediately displays 思考 · 高 + 等待节点确认',
  pillPending.kind === 'value' && pillPending.value === 'high' && pillPending.pending === true
  && composerVariantPillText(pillPending) === '思考 · 高'
  && composerVariantPillA11y(pillPending).includes('等待节点确认')
  && resolveVariantInlineNotice({ scope: scopeA, writeState: pendingWs, configState: state1, needsReselect: false })?.text === '等待节点确认');

ck('evaluateVariantWriteReadback distinguishes confirmed, rejected, and pending/unconfirmed',
  evaluateVariantWriteReadback({
    after: { ...cfgA, modelVariant: 'high', last_update: { update_id: 'u_9', status: 'applied', terminal: true, requested_model: 'openai/gpt-6.3-astra' } },
    updateId: 'u_9', requestedModel: 'openai/gpt-6.3-astra', requestedVariant: 'high',
  }).kind === 'confirmed'
  && evaluateVariantWriteReadback({
    after: { ...cfgA, modelVariant: null, last_update: { update_id: 'u_9', status: 'rejected', terminal: true, error: 'denied' } },
    updateId: 'u_9', requestedModel: 'openai/gpt-6.3-astra', requestedVariant: 'high',
  }).kind === 'rejected'
  && evaluateVariantWriteReadback({
    after: { ...cfgA, modelVariant: null, last_update: { update_id: 'u_9', status: 'applied', terminal: true, requested_model: 'openai/gpt-6.3-astra' } },
    updateId: 'u_9', requestedModel: 'openai/gpt-6.3-astra', requestedVariant: 'high',
  }).kind === 'pending'
  && evaluateVariantWriteReadback({
    after: { ...cfgA, modelVariant: 'high', last_update: { update_id: 'u_other', status: 'applied', terminal: true, requested_model: 'openai/gpt-6.3-astra' } },
    updateId: 'u_9', requestedModel: 'openai/gpt-6.3-astra', requestedVariant: 'high',
  }).kind === 'pending');

const rejectedNotice = resolveVariantInlineNotice({
  scope: scopeA,
  writeState: { kind: 'rejected', scope: scopeA, nodeId: 'n_dash', model: 'openai/gpt-6.3-astra', requestedVariant: 'high', restoredVariant: null, reason: 'denied' },
  configState: state1,
  needsReselect: false,
});
const unconfirmedNotice = resolveVariantInlineNotice({
  scope: scopeA,
  writeState: { kind: 'unconfirmed', scope: scopeA, nodeId: 'n_dash', model: 'openai/gpt-6.3-astra', requestedVariant: 'high', previousVariant: null, updateId: 'u_9', reason: 'timeout' },
  configState: state1,
  needsReselect: false,
});
ck('rejected and unconfirmed notices are distinct and exact',
  rejectedNotice?.kind === 'rejected' && rejectedNotice.text === '未切换，仍为默认'
  && unconfirmedNotice?.kind === 'unconfirmed' && unconfirmedNotice.text === '尚未确认 · 刷新状态');

// ── 5. 5 套主题 × 浅深色（10 组）真实合成对比度核算（DoD #5） ──
const contrastRows = auditVariantPickerThemeContrast();
ck('contrast audit covers all 10 theme x mode combinations', contrastRows.length === 10);
ck('pickAccessibleAccent falls back to text when accent contrast is below threshold',
  pickAccessibleAccent('#cccccc', '#ffffff', '#1d2026', 3.0) === '#1d2026'
  && contrastRatio('#1d2026', '#ffffff') > 15);
for (const row of contrastRows) {
  console.log(
    `CONTRAST ${row.style}/${row.mode}: `
    + `pillText=${row.pillTextOnSubtle.fg}/${row.pillTextOnSubtle.bg}(${row.pillTextOnSubtle.ratio}:1) `
    + `pillSec=${row.pillSecondaryOnSubtle.fg}/${row.pillSecondaryOnSubtle.bg}(${row.pillSecondaryOnSubtle.ratio}:1) `
    + `sheetText=${row.sheetTextOnFloating.fg}/${row.sheetTextOnFloating.bg}(${row.sheetTextOnFloating.ratio}:1) `
    + `sheetSec=${row.sheetSecondaryOnFloating.fg}/${row.sheetSecondaryOnFloating.bg}(${row.sheetSecondaryOnFloating.ratio}:1) `
    + `selText=${row.selectedTextOnRailActive.fg}/${row.selectedTextOnRailActive.bg}(${row.selectedTextOnRailActive.ratio}:1) `
    + `selSec=${row.selectedSecondaryOnRailActive.fg}/${row.selectedSecondaryOnRailActive.bg}(${row.selectedSecondaryOnRailActive.ratio}:1) `
    + `hoverText=${row.hoverTextOnRowHover.fg}/${row.hoverTextOnRowHover.bg}(${row.hoverTextOnRowHover.ratio}:1) `
    + `check=${row.checkAccentOnRailActive.fg}/${row.checkAccentOnRailActive.bg}(${row.checkAccentOnRailActive.ratio}:1) `
    + `ringFloat=${row.focusRingOnFloating.fg}/${row.focusRingOnFloating.bg}(${row.focusRingOnFloating.ratio}:1) `
    + `ringSubtle=${row.focusRingOnSubtle.fg}/${row.focusRingOnSubtle.bg}(${row.focusRingOnSubtle.ratio}:1)`,
  );
  ck(`10-theme WCAG AA contrast passes for ${row.style}/${row.mode}`, row.allPass);
}

// ── 6. #88044 R1 阻断项：传输结果未知 vs 明确拒绝 + unconfirmed 同节点写入互斥 + 刷新不提前清态 ──
{
  const realFetch = globalThis.fetch;
  const mockCfg: HubConfig = { serverUrl: 'https://fixture.invalid', token: 'utok_fixture', networkId: 'net_fixture' };
  try {
    // HTTP 502 / 503 / 504 / 408 / 网络异常 / 空响应体 → uncertain: true（绝不误判明确拒绝）
    for (const status of [502, 503, 504, 408]) {
      globalThis.fetch = (async () => new Response('Bad Gateway', { status })) as unknown as typeof fetch;
      const res = await updateNodeConfig(mockCfg, { nodeId: 'n_dash', baseRevision: 1, patch: { modelVariant: 'high' } });
      ck(`updateNodeConfig HTTP ${status} classifies as uncertain transport failure`,
        !res.ok && isUncertainNodeConfigWriteResult(res));
    }
    globalThis.fetch = (async () => { throw new TypeError('network connection lost'); }) as unknown as typeof fetch;
    const netRes = await updateNodeConfig(mockCfg, { nodeId: 'n_dash', baseRevision: 1, patch: { model: 'gemini-4-argon-high' } });
    ck('updateNodeConfig network throw classifies as uncertain transport failure',
      !netRes.ok && isUncertainNodeConfigWriteResult(netRes));

    globalThis.fetch = (async () => new Response('', { status: 200 })) as unknown as typeof fetch;
    const truncatedRes = await updateNodeConfig(mockCfg, { nodeId: 'n_dash', baseRevision: 1, patch: { modelVariant: 'high' } });
    ck('updateNodeConfig truncated/empty 200 body classifies as uncertain transport failure',
      !truncatedRes.ok && isUncertainNodeConfigWriteResult(truncatedRes));

    // HTTP 400 / 403 / 409 / 404 / 501 / JSON-RPC error / payload ok:false → 明确拒绝（uncertain !== true）
    globalThis.fetch = (async () => new Response('Forbidden', { status: 403 })) as unknown as typeof fetch;
    const res403 = await updateNodeConfig(mockCfg, { nodeId: 'n_dash', baseRevision: 1, patch: { modelVariant: 'high' } });
    ck('updateNodeConfig HTTP 403 classifies as explicit refusal (not uncertain)',
      !res403.ok && !isUncertainNodeConfigWriteResult(res403));

    globalThis.fetch = (async () => new Response('Conflict', { status: 409 })) as unknown as typeof fetch;
    const res409 = await updateNodeConfig(mockCfg, { nodeId: 'n_dash', baseRevision: 1, patch: { modelVariant: 'high' } });
    ck('updateNodeConfig HTTP 409 classifies as conflict (not uncertain)',
      !res409.ok && res409.conflict === true && !isUncertainNodeConfigWriteResult(res409));

    globalThis.fetch = (async () => new Response(JSON.stringify({
      jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: 'invalid_variant' }) }] },
    }), { status: 200 })) as unknown as typeof fetch;
    const bizRefusal = await updateNodeConfig(mockCfg, { nodeId: 'n_dash', baseRevision: 1, patch: { modelVariant: 'high' } });
    ck('updateNodeConfig payload ok:false classifies as explicit refusal (not uncertain)',
      !bizRefusal.ok && !isUncertainNodeConfigWriteResult(bizRefusal));
  } finally {
    globalThis.fetch = realFetch;
  }

  // unconfirmed 保持同节点模型+档位写入互斥（即使 writeBusy 已由 finally 释放为 false）
  const unconfirmedVar: VariantWriteState = {
    kind: 'unconfirmed', scope: scopeA, nodeId: 'n_dash', model: 'openai/gpt-6.3-astra',
    requestedVariant: 'high', previousVariant: null, baseRevision: 1, updateId: 'u_9', reason: 'timeout',
  };
  const unconfirmedModel: ModelWriteState = {
    kind: 'unconfirmed', scope: scopeA, nodeId: 'n_agy', requestedModel: 'gemini-4-argon-high',
    previousModel: 'gemini-4-carbon-high', baseRevision: 2, applyMode: 'hot', reason: 'HTTP 502',
  };
  ck('unconfirmed variant keeps same-node model+variant write lock after busy=false',
    isNodeConfigWriteBlocked({ writeBusy: false, variantWrite: unconfirmedVar, modelWrite: { kind: 'idle' }, scope: scopeA })
    && !isNodeConfigWriteBlocked({ writeBusy: false, variantWrite: unconfirmedVar, modelWrite: { kind: 'idle' }, scope: scopeB }));
  ck('unconfirmed AGY model keeps same-node model+variant write lock after busy=false',
    isNodeConfigWriteBlocked({ writeBusy: false, variantWrite: { kind: 'idle' }, modelWrite: unconfirmedModel, scope: scopeA })
    && activeModelWriteState(unconfirmedModel, scopeA).kind === 'unconfirmed'
    && activeModelWriteState(unconfirmedModel, scopeB).kind === 'idle');

  // 丢回执（无 updateId）与刷新失败/旧值读回的收敛判定
  ck('dropped-submit variant stays unconfirmed on null/old-revision readback and confirms on revision bump + match',
    evaluateVariantWriteReadback({ after: null, updateId: undefined, requestedModel: 'openai/gpt-6.3-astra', requestedVariant: 'high', baseRevision: 1 }).kind === 'pending'
    && evaluateVariantWriteReadback({ after: { ...cfgA, config_revision: 1, modelVariant: null }, updateId: undefined, requestedModel: 'openai/gpt-6.3-astra', requestedVariant: 'high', baseRevision: 1 }).kind === 'pending'
    && evaluateVariantWriteReadback({
      after: { ...cfgA, config_revision: 2, modelVariant: 'high', last_update: { update_id: 'u_late', status: 'applied', terminal: true, requested_model: 'openai/gpt-6.3-astra' } },
      updateId: undefined, requestedModel: 'openai/gpt-6.3-astra', requestedVariant: 'high', baseRevision: 1,
    }).kind === 'confirmed'
    && evaluateVariantWriteReadback({
      after: { ...cfgA, config_revision: 2, modelVariant: null, last_update: { update_id: 'u_late', status: 'rejected', terminal: true, error: 'denied' } },
      updateId: undefined, requestedModel: 'openai/gpt-6.3-astra', requestedVariant: 'high', baseRevision: 1,
    }).kind === 'rejected');

  ck('AGY model readback keeps unconfirmed on refresh fail or old model and confirms only on real readback',
    evaluateModelWriteReadback({ after: null, updateId: undefined, requestedModel: 'gemini-4-argon-high', previousModel: 'gemini-4-carbon-high', baseRevision: 2, applyMode: 'hot' }).kind === 'pending'
    && evaluateModelWriteReadback({
      after: { node_id: 'n_agy', config_revision: 2, model: 'gemini-4-carbon-high', model_effective: 'gemini-4-carbon-high', config_update_capable: true },
      updateId: undefined, requestedModel: 'gemini-4-argon-high', previousModel: 'gemini-4-carbon-high', baseRevision: 2, applyMode: 'hot',
    }).kind === 'pending'
    && evaluateModelWriteReadback({
      after: { node_id: 'n_agy', config_revision: 3, model: 'gemini-4-carbon-high', model_effective: 'gemini-4-carbon-high', config_update_capable: true, last_update: { update_id: 'u_hot', status: 'applied', terminal: true } },
      updateId: 'u_hot', requestedModel: 'gemini-4-argon-high', previousModel: 'gemini-4-carbon-high', baseRevision: 2, applyMode: 'hot',
    }).kind === 'pending'
    && evaluateModelWriteReadback({
      after: { node_id: 'n_agy', config_revision: 3, model: 'gemini-4-argon-high', model_effective: 'gemini-4-argon-high', config_update_capable: true, last_update: { update_id: 'u_late_agy', status: 'applied', terminal: true } },
      updateId: undefined, requestedModel: 'gemini-4-argon-high', previousModel: 'gemini-4-carbon-high', baseRevision: 2, applyMode: 'hot',
    }).kind === 'confirmed'
    && evaluateModelWriteReadback({
      after: { node_id: 'n_agy', config_revision: 3, model: 'gemini-4-carbon-high', model_effective: 'gemini-4-carbon-high', config_update_capable: true, last_update: { update_id: 'u_late_agy', status: 'failed', terminal: true, error: 'bad_model' } },
      updateId: undefined, requestedModel: 'gemini-4-argon-high', previousModel: 'gemini-4-carbon-high', baseRevision: 2, applyMode: 'hot',
    }).kind === 'rejected');

  // #88051 OpenCode V2 模型切换已受理（有 update_id）但读回持续旧模型/错 ID/未终局 → 必须保持 unconfirmed，
  // 即使 config.model 已改、仅 model_effective 仍为旧值也绝不提前解锁；匹配 update_id + model_effective 生效或终局失败后才解锁。
  const ocUnconfirmed: ModelWriteState = {
    kind: 'unconfirmed',
    scope: scopeA,
    nodeId: 'n_1',
    requestedModel: 'deepseek/deepseek-v4-flash',
    previousModel: 'openai/gpt-6.3-astra',
    baseRevision: 10,
    updateId: 'u_oc_1',
    applyMode: 'hot',
    requireEffectiveModel: true,
    reason: 'model_effective=openai/gpt-6.3-astra 与请求 deepseek/deepseek-v4-flash 不一致',
  };
  ck('unconfirmed OpenCode V2 model keeps same-node model+variant write lock after busy=false',
    isNodeConfigWriteBlocked({ writeBusy: false, variantWrite: { kind: 'idle' }, modelWrite: ocUnconfirmed, scope: scopeA }));
  ck('OpenCode V2 readback keeps unconfirmed on null, old model_effective, wrong update_id, nonterminal, and unlocks only on matching effective or terminal failure',
    evaluateModelWriteReadback({
      after: null, updateId: 'u_oc_1', requestedModel: 'deepseek/deepseek-v4-flash', previousModel: 'openai/gpt-6.3-astra', baseRevision: 10, applyMode: 'hot', requireEffectiveModel: true,
    }).kind === 'pending'
    && evaluateModelWriteReadback({
      after: {
        node_id: 'n_1', config_revision: 11, model: 'deepseek/deepseek-v4-flash', model_effective: 'openai/gpt-6.3-astra', config_update_capable: true,
        last_update: { update_id: 'u_oc_1', status: 'applied', terminal: true, requested_model: 'deepseek/deepseek-v4-flash' },
      },
      updateId: 'u_oc_1', requestedModel: 'deepseek/deepseek-v4-flash', previousModel: 'openai/gpt-6.3-astra', baseRevision: 10, applyMode: 'hot', requireEffectiveModel: true,
    }).kind === 'pending'
    && evaluateModelWriteReadback({
      after: {
        node_id: 'n_1', config_revision: 11, model: 'deepseek/deepseek-v4-flash', model_effective: 'deepseek/deepseek-v4-flash', config_update_capable: true,
        last_update: { update_id: 'unrelated', status: 'applied', terminal: true, requested_model: 'deepseek/deepseek-v4-flash' },
      },
      updateId: 'u_oc_1', requestedModel: 'deepseek/deepseek-v4-flash', previousModel: 'openai/gpt-6.3-astra', baseRevision: 10, applyMode: 'hot', requireEffectiveModel: true,
    }).kind === 'pending'
    && evaluateModelWriteReadback({
      after: {
        node_id: 'n_1', config_revision: 11, model: 'deepseek/deepseek-v4-flash', model_effective: 'deepseek/deepseek-v4-flash', config_update_capable: true,
        last_update: { update_id: 'u_oc_1', status: 'applied', terminal: false, requested_model: 'deepseek/deepseek-v4-flash' },
      },
      updateId: 'u_oc_1', requestedModel: 'deepseek/deepseek-v4-flash', previousModel: 'openai/gpt-6.3-astra', baseRevision: 10, applyMode: 'hot', requireEffectiveModel: true,
    }).kind === 'pending'
    && evaluateModelWriteReadback({
      after: {
        node_id: 'n_1', config_revision: 11, model: 'deepseek/deepseek-v4-flash', model_effective: 'deepseek/deepseek-v4-flash', config_update_capable: true,
        last_update: { update_id: 'u_oc_1', status: 'applied', terminal: true, requested_model: 'deepseek/deepseek-v4-flash' },
      },
      updateId: 'u_oc_1', requestedModel: 'deepseek/deepseek-v4-flash', previousModel: 'openai/gpt-6.3-astra', baseRevision: 10, applyMode: 'hot', requireEffectiveModel: true,
    }).kind === 'confirmed'
    && evaluateModelWriteReadback({
      after: {
        node_id: 'n_1', config_revision: 11, model: 'openai/gpt-6.3-astra', model_effective: 'openai/gpt-6.3-astra', config_update_capable: true,
        last_update: { update_id: 'u_oc_1', status: 'failed', terminal: true, error: 'model_apply_failed' },
      },
      updateId: 'u_oc_1', requestedModel: 'deepseek/deepseek-v4-flash', previousModel: 'openai/gpt-6.3-astra', baseRevision: 10, applyMode: 'hot', requireEffectiveModel: true,
    }).kind === 'rejected');

  // #88053 非 AGY ACP restart（及任意带 updateId / 无 updateId 丢回执）回读门控：
  // ① rev > baseRevision 且 config.model === B，但 last_update.update_id === A 且 model_effective === 旧值 → pending（绝不提前解锁）
  // ② last_update.update_id === B 且 status='applied'，但 model_effective === 旧值 → pending（绝不提前解锁）
  // ③ 无 updateId（502 丢回执）且 rev > baseRevision + config.model === B，但 model_effective === 旧值 → pending（绝不提前解锁）
  // ④ last_update.update_id === B + 终局 applied + model_effective === B → confirmed（解锁）
  const acpRestartUnconfirmed: ModelWriteState = {
    kind: 'unconfirmed',
    scope: scopeA,
    nodeId: 'n_grok',
    requestedModel: 'grok-4-reasoning',
    previousModel: 'grok-3-fast',
    baseRevision: 1,
    updateId: 'u_req_B',
    applyMode: 'restart',
    requireEffectiveModel: true,
    reason: 'update_id_mismatch',
  };
  ck('unconfirmed non-AGY ACP restart write locks same-node model+variant writes after busy=false',
    isNodeConfigWriteBlocked({ writeBusy: false, variantWrite: { kind: 'idle' }, modelWrite: acpRestartUnconfirmed, scope: scopeA }));
  ck('non-AGY ACP restart rejects stale update_id A, applied-with-old-effective, dropped-submit-old-effective, and confirms only on matching terminal applied + effective B',
    evaluateModelWriteReadback({
      after: {
        node_id: 'n_grok', config_revision: 2, model: 'grok-4-reasoning', model_effective: 'grok-3-fast', config_update_capable: true,
        last_update: { update_id: 'u_prev_A', status: 'applied', terminal: true, requested_model: 'grok-3-fast' },
      },
      updateId: 'u_req_B', requestedModel: 'grok-4-reasoning', previousModel: 'grok-3-fast', baseRevision: 1, applyMode: 'restart', requireEffectiveModel: true,
    }).kind === 'pending'
    && evaluateModelWriteReadback({
      after: {
        node_id: 'n_grok', config_revision: 2, model: 'grok-4-reasoning', model_effective: 'grok-3-fast', config_update_capable: true,
        last_update: { update_id: 'u_prev_A', status: 'applied', terminal: true, requested_model: 'grok-3-fast' },
      },
      updateId: 'u_req_B', requestedModel: 'grok-4-reasoning', previousModel: 'grok-3-fast', baseRevision: 1, applyMode: 'restart', requireEffectiveModel: false,
    }).kind === 'pending'
    && evaluateModelWriteReadback({
      after: {
        node_id: 'n_grok', config_revision: 2, model: 'grok-4-reasoning', model_effective: 'grok-3-fast', config_update_capable: true,
        last_update: { update_id: 'u_req_B', status: 'applied', terminal: true, requested_model: 'grok-4-reasoning' },
      },
      updateId: 'u_req_B', requestedModel: 'grok-4-reasoning', previousModel: 'grok-3-fast', baseRevision: 1, applyMode: 'restart', requireEffectiveModel: true,
    }).kind === 'pending'
    && evaluateModelWriteReadback({
      after: {
        node_id: 'n_grok', config_revision: 2, model: 'grok-4-reasoning', model_effective: 'grok-3-fast', config_update_capable: true,
        last_update: { update_id: 'u_req_B', status: 'applied', terminal: true, requested_model: 'grok-4-reasoning' },
      },
      updateId: undefined, requestedModel: 'grok-4-reasoning', previousModel: 'grok-3-fast', baseRevision: 1, applyMode: 'restart', requireEffectiveModel: false,
    }).kind === 'pending'
    && evaluateModelWriteReadback({
      after: {
        node_id: 'n_grok', config_revision: 2, model: 'grok-4-reasoning', model_effective: 'grok-4-reasoning', config_update_capable: true,
        last_update: { update_id: 'u_req_B', status: 'applied', terminal: true, requested_model: 'grok-4-reasoning' },
      },
      updateId: 'u_req_B', requestedModel: 'grok-4-reasoning', previousModel: 'grok-3-fast', baseRevision: 1, applyMode: 'restart', requireEffectiveModel: true,
    }).kind === 'confirmed');

  // unconfirmed 即使刷新失败标 stale 也保持展示「尚未确认 · 刷新状态」而非降级为「上次读取」
  const staleState = applyScopedConfigFailure(state1, scopeA, new Error('offline'));
  const noticeWhileStaleUnconfirmed = resolveVariantInlineNotice({
    scope: scopeA, writeState: unconfirmedVar, configState: staleState, needsReselect: false,
  });
  ck('unconfirmed notice takes precedence over stale after refresh failure',
    noticeWhileStaleUnconfirmed?.kind === 'unconfirmed' && noticeWhileStaleUnconfirmed.text === '尚未确认 · 刷新状态');
}

// ── 7. 源码边界守护：独立选择器零模型行、零输入框、模型面板手机无强制 autoFocus、刷新不提前清态 ──
const pickerSrc = readFileSync(new URL('./ComposerVariantPicker.tsx', import.meta.url), 'utf8');
const paletteSrc = readFileSync(new URL('./ComposerModelPalette.tsx', import.meta.url), 'utf8');
const chatSrc = readFileSync(new URL('./ChatScreen.tsx', import.meta.url), 'utf8');
ck('ComposerVariantPicker has 0 TextInput and 0 model rows',
  !pickerSrc.includes('TextInput') && !pickerSrc.includes('model-palette-row'));
ck('ComposerModelPalette only autoFocuses on desktop and removes inline variant chips',
  paletteSrc.includes('autoFocus={desktop}')
  && !paletteSrc.includes('autoFocus\n')
  && !paletteSrc.includes('testID="node-variant-row"'));
ck('ComposerModelPalette promotes accepted-but-unconfirmed applyModel/saveAcpModel exits to ChatScreen unconfirmed lock with requireEffectiveModel:true',
  /!verdict\.confirmed && !verdict\.ackOnly[\s\S]{0,280}onUncertainModelWrite\?\.\([\s\S]{0,260}updateId:\s*res\.update_id[\s\S]{0,120}requireEffectiveModel:\s*true/.test(paletteSrc)
  && /if \(verdict\.ackOnly\)[\s\S]{0,280}onUncertainModelWrite\?\.\([\s\S]{0,260}updateId:\s*res\.update_id/.test(paletteSrc)
  && /status === 'restarting'[\s\S]{0,280}onUncertainModelWrite\?\.\([\s\S]{0,260}updateId:\s*res\.update_id/.test(paletteSrc)
  && /acpRestarting/.test(paletteSrc)
  && /saveAcpModel[\s\S]{0,4000}evaluateModelWriteReadback\([\s\S]{0,360}requireEffectiveModel:\s*true/.test(paletteSrc)
  && !paletteSrc.includes('requireEffectiveModel: false'));
ck('ChatScreen gates both pickers on nodeWriteBlocked, surfaces model unconfirmed notice on OpenCode V2 too, and never pre-clears model unconfirmed on refresh',
  chatSrc.includes('externalWriteBusy={nodeWriteBlocked}')
  && chatSrc.includes('writeLocked={nodeWriteBlocked}')
  && chatSrc.includes('isUncertainNodeConfigWriteResult(res)')
  && chatSrc.includes('requireEffectiveModel: mw.requireEffectiveModel')
  && chatSrc.includes('showModelInlineNotice')
  && !chatSrc.includes('!showVariantControl && modelInlineNotice')
  && !/testID="composer-model-refresh"[\s\S]{0,180}setModelWriteState\(\{\s*kind:\s*'idle'\s*\}\)/.test(chatSrc));

console.log(`${n}/${n} passed`);
process.exit(0);
