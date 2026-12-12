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
  activeScopedComposerConfig,
  applyScopedConfigFailure,
  applyScopedConfigReadback,
  auditVariantPickerThemeContrast,
  buildVariantPickerOptions,
  COMPOSER_CONFIG_FRESHNESS_MS,
  contrastRatio,
  createScopedConfigState,
  evaluateVariantWriteReadback,
  isConfigAuthLossError,
  pickAccessibleAccent,
  readScopedComposerVariant,
  resolveComposerVariantPillState,
  resolveVariantInlineNotice,
  shouldRefreshComposerConfig,
  type VariantWriteState,
} from './composer-variant-state';
import type { NodeConfigRead } from './api';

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

// ── 6. 源码边界守护：独立选择器零模型行、零输入框、模型面板手机无强制 autoFocus ──
const pickerSrc = readFileSync(new URL('./ComposerVariantPicker.tsx', import.meta.url), 'utf8');
const paletteSrc = readFileSync(new URL('./ComposerModelPalette.tsx', import.meta.url), 'utf8');
ck('ComposerVariantPicker has 0 TextInput and 0 model rows',
  !pickerSrc.includes('TextInput') && !pickerSrc.includes('model-palette-row'));
ck('ComposerModelPalette only autoFocuses on desktop and removes inline variant chips',
  paletteSrc.includes('autoFocus={desktop}')
  && !paletteSrc.includes('autoFocus\n')
  && !paletteSrc.includes('testID="node-variant-row"'));

console.log(`${n}/${n} passed`);
process.exit(0);
