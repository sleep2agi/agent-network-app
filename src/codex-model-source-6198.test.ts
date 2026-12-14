// @ts-nocheck -- repository test scripts run directly under Bun.
// #6198 PR 2 — Codex 官方账号 ↔ 全局 Provider 三入口优雅切换 + 额度低/用完引导（纯逻辑、状态机、对比度与接线守卫）
// 覆盖设计师 R0 规格 #88440 全部 5 条 DoD、后端 PR 1a (#4264) / PR 1b (#4262) 契约及 R1 #88552 全部 5 项必改回归。
// run: bun src/codex-model-source-6198.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CODEX_FIVE_HOUR_MINUTES,
  CODEX_WEEKLY_MINUTES,
  buildCodexQuotaViewModel,
  formatCodexRemainingPct,
  parseCodexQuotaSnapshot,
  pickAccessibleColor,
  wcagContrastRatio,
} from './codex-quota-model';
import {
  cacheOfficialCodexModels,
  codexCatalogCacheKey,
  codexModelSourceScopeKey,
  codexSourceSummary,
  confirmCodexSourceSnapshot,
  evaluateCodexQuotaFallback,
  executeCodexModelSourceSwitch,
  extractCodexModelSourceProjection,
  filterCodexCompatibleHubProviders,
  formatCodexComposerSummary,
  formatOfficialQuotaGroupSuffix,
  getCachedOfficialCodexModels,
  getCodexSourceSwitchState,
  isCodexSourceModelSelected,
  isCodexSourceWriteLocked,
  isOfficialCodexQuotaExhausted,
  nextCodexQuotaResetDelayMs,
  reconcileCodexSourceSnapshot,
  refreshCodexModelSourceSwitch,
  resetCodexSourceSwitchStoreForTests,
  resolveCodexSourceAuthorization,
  resolveCodexSourceGate,
  resolveConfirmedCodexDisplay,
  sanitizeCodexModelSource,
} from './codex-model-source';
import { chatInfoGroups, chatInfoRowVisual } from './chat-info-model';
import { resolvePalette, THEME_STYLE_IDS } from './theme';

let passed = 0;
let failed = 0;
function ck(name: string, cond: boolean, detail?: unknown) {
  if (cond) {
    passed++;
    console.log(`PASS: ${name}`);
  } else {
    failed++;
    console.error(`FAIL: ${name}`, detail ?? '');
  }
}

const NOW = Date.parse('2026-12-14T00:00:00Z');
const RESET_5H = '2026-12-14T03:00:00Z';
const RESET_WEEKLY = '2026-12-18T00:00:00Z';
const OBSERVED = '2026-12-13T23:58:00Z';

function makeQuota(rem5h: number | null, remW: number | null, extra: Record<string, unknown> = {}) {
  return {
    status: 'ok' as const,
    observed_at: OBSERVED,
    source: 'app_server_read' as const,
    plan_type: 'plus',
    primary: rem5h !== null ? { used_pct: 100 - rem5h, remaining_pct: rem5h, window_minutes: CODEX_FIVE_HOUR_MINUTES, resets_at: RESET_5H } : null,
    secondary: remW !== null ? { used_pct: 100 - remW, remaining_pct: remW, window_minutes: CODEX_WEEKLY_MINUTES, resets_at: RESET_WEEKLY } : null,
    ...extra,
  };
}

// ── 1. Projection, fail-closed Hub authorization & capability boundary ──
{
  const nonCodex = extractCodexModelSourceProjection({
    node: { runtime: 'claude-code-cli', codex_provider_switch_capable: true, codex_model_source: { kind: 'official_account' } as any },
  });
  ck('non-Codex runtime returns isCodex=false even if stray fields exist', !nonCodex.isCodex && !nonCodex.switchCapable && nonCodex.source === null);

  const official = extractCodexModelSourceProjection({
    node: {
      runtime: 'codex-app-server',
      codex_provider_switch_capable: true,
      codex_model_source: { kind: 'official_account', model: 'gpt-5.4', generation: 1, updated_at: 1000 },
    },
  });
  ck('official_account projection produces 官方账号 / 官方 summary',
    official.isCodex && official.switchCapable && official.status === 'official_account'
    && official.rowDetail === '官方账号' && official.shortLabel === '官方'
    && formatCodexComposerSummary({ projection: official, effectiveModel: 'gpt-5.4', fallbackLabel: '选择模型' }) === '官方 · gpt-5.4');

  const sdkHub = extractCodexModelSourceProjection({
    node: {
      runtime: 'codex-app-server-sdk',
      codex_provider_switch_capable: true,
      codex_model_source: {
        kind: 'hub_provider',
        provider_id: 'p_deepseek',
        provider_label: 'DeepSeek',
        protocol: 'openai-chat-completions',
        model: 'deepseek-chat',
        generation: 3,
        updated_at: 2000,
      },
    },
  });
  ck('codex-app-server-sdk hub_provider projection produces 全局 Provider · DeepSeek / DeepSeek · deepseek-chat',
    sdkHub.isCodex && sdkHub.switchCapable && sdkHub.status === 'hub_provider'
    && sdkHub.rowDetail === '全局 Provider · DeepSeek'
    && sdkHub.providerId === 'p_deepseek'
    && formatCodexComposerSummary({ projection: sdkHub, effectiveModel: 'deepseek-chat', fallbackLabel: '选择模型' }) === 'DeepSeek · deepseek-chat');

  const missingSourceLegacy = extractCodexModelSourceProjection({
    node: {
      runtime: 'codex-app-server',
      codex_provider_switch_capable: null,
      codex_model_source: null,
    },
    config: {
      runtime: 'codex-app-server',
      codex_provider_switch_capable: null,
      codex_model_source: null,
    },
  });
  ck('missing codex_model_source and capability yields 来源未确认 and switchCapable=false (never guesses)',
    missingSourceLegacy.isCodex && !missingSourceLegacy.switchCapable
    && missingSourceLegacy.status === 'unconfirmed'
    && missingSourceLegacy.rowDetail === '来源未确认'
    && formatCodexComposerSummary({ projection: missingSourceLegacy, effectiveModel: 'deepseek-chat', fallbackLabel: '选择模型' }) === 'deepseek-chat');

  ck('hub_provider without provider_id is rejected defensively', sanitizeCodexModelSource({ kind: 'hub_provider', provider_id: '', model: 'x' }) === null);

  // R1 Item 2: fail-closed authorization grounded strictly in real Hub `viewer_can.permission_mode` + `hub_read`
  const authMissingViewerCan = resolveCodexSourceAuthorization({ nodeViewerCan: undefined, hubReadStatus: 'allowed', hasHubProvidersNav: true });
  const authPermFalse = resolveCodexSourceAuthorization({ nodeViewerCan: { permission_mode: false }, hubReadStatus: 'allowed', hasHubProvidersNav: true });
  const legacySummary = codexSourceSummary(missingSourceLegacy, ' gpt-6.3-astra ');
  ck('legacy node keeps its reported model without deriving a source or a fallback model',
    legacySummary.detail === 'gpt-6.3-astra' && legacySummary.source === '节点未上报来源'
    && codexSourceSummary(missingSourceLegacy, '').model === null
    && codexSourceSummary(missingSourceLegacy, '').detail === '节点未上报'
    && codexSourceSummary(official, null).detail === '官方账号'
    && codexSourceSummary(sdkHub, 'deepseek-chat').detail === sdkHub.rowDetail);
  const authHubUnknown = resolveCodexSourceAuthorization({ nodeViewerCan: { permission_mode: true }, hubReadStatus: 'unknown', hasHubProvidersNav: true });
  const authHubForbidden = resolveCodexSourceAuthorization({ nodeViewerCan: { permission_mode: true }, hubReadStatus: 'forbidden', hasHubProvidersNav: true });
  const authHubError = resolveCodexSourceAuthorization({ nodeViewerCan: { permission_mode: true }, hubReadStatus: 'error', hasHubProvidersNav: true });
  const authConfirmed = resolveCodexSourceAuthorization({ nodeViewerCan: { permission_mode: true }, hubReadStatus: 'allowed', hasHubProvidersNav: true });
  ck('R1 Item 2: authorization is strictly fail-closed on missing viewer_can, permission_mode=false, or unconfirmed/forbidden/error hub_read',
    !authMissingViewerCan.canSwitch && !authMissingViewerCan.canManageHubProviders && authMissingViewerCan.status === 'unknown'
    && !authPermFalse.canSwitch && !authPermFalse.canManageHubProviders && authPermFalse.status === 'denied'
    && !authHubUnknown.canSwitch && !authHubUnknown.canManageHubProviders && authHubUnknown.status === 'unknown'
    && !authHubForbidden.canSwitch && !authHubForbidden.canManageHubProviders && authHubForbidden.status === 'denied'
    && !authHubError.canSwitch && !authHubError.canManageHubProviders
    && authConfirmed.canSwitch && authConfirmed.canManageHubProviders && authConfirmed.status === 'allowed');

  ck('gate messages match R0 spec: unauthorized / upgrade_node / unconfirmed_source / ok',
    resolveCodexSourceGate({ projection: official, authorized: false }).reason === 'unauthorized'
    && resolveCodexSourceGate({ projection: official, authorized: false }).message?.includes('联系管理员') === true
    && resolveCodexSourceGate({ projection: missingSourceLegacy, authorized: true }).reason === 'upgrade_node'
    && resolveCodexSourceGate({ projection: missingSourceLegacy, authorized: true }).message === '节点暂未提供来源切换'
    && resolveCodexSourceGate({ projection: { ...missingSourceLegacy, switchCapable: true }, authorized: true, requireConfirmedSource: true }).message === '来源未确认'
    && resolveCodexSourceGate({ projection: official, authorized: true }).allowed === true);

  ck('isCodexSourceModelSelected matches exact (source, providerId, model) only',
    isCodexSourceModelSelected({ activeSource: sdkHub.source, activeModel: 'deepseek-chat', candidateKind: 'hub_provider', candidateProviderId: 'p_deepseek', candidateModel: 'deepseek-chat' }) === true
    && isCodexSourceModelSelected({ activeSource: sdkHub.source, activeModel: 'deepseek-chat', candidateKind: 'hub_provider', candidateProviderId: 'p_minimax', candidateModel: 'deepseek-chat' }) === false
    && isCodexSourceModelSelected({ activeSource: sdkHub.source, activeModel: 'deepseek-chat', candidateKind: 'official_account', candidateModel: 'deepseek-chat' }) === false
    && isCodexSourceModelSelected({ activeSource: null, activeModel: 'gpt-5.4', candidateKind: 'official_account', candidateModel: 'gpt-5.4' }) === false);
}

// ── 2. Strict Global Provider candidate filtering (PR 1b compatibility) ──
{
  const providers = [
    { id: 'p_ds', label: 'DeepSeek', enabled: true, protocol: 'openai-chat-completions' as const, baseUrl: 'https://api.deepseek.com/v1', models: ['deepseek-chat', 'deepseek-reasoner', 'deepseek-chat'], revision: 2, credential_present: true, verification: 'verified' as const, verification_latency_ms: 120, verification_message: null, compatible_runtimes: [], hasVerificationField: true },
    { id: 'p_mm', label: 'MiniMax', enabled: true, protocol: 'openai-responses' as const, baseUrl: 'https://api.minimax.io/v1', models: ['MiniMax-M2.5'], revision: 1, credential_present: true, verification: 'verified' as const, verification_latency_ms: 95, verification_message: null, compatible_runtimes: ['codex-tui'], hasVerificationField: true },
    { id: 'p_anth', label: 'Anthropic Relay', enabled: true, protocol: 'anthropic-messages' as const, baseUrl: 'https://api.anthropic.com', models: ['claude-sonnet-4'], revision: 1, credential_present: true, verification: 'verified' as const, verification_latency_ms: 80, verification_message: null, compatible_runtimes: [], hasVerificationField: true },
    { id: 'p_unver', label: 'Unverified', enabled: true, protocol: 'openai-responses' as const, baseUrl: 'https://x.test', models: ['m1'], revision: 1, credential_present: true, verification: 'not_checked' as const, verification_latency_ms: null, verification_message: null, compatible_runtimes: [], hasVerificationField: true },
    { id: 'p_fail', label: 'Failed', enabled: true, protocol: 'openai-responses' as const, baseUrl: 'https://x.test', models: ['m1'], revision: 1, credential_present: true, verification: 'failed' as const, verification_latency_ms: null, verification_message: '401', compatible_runtimes: [], hasVerificationField: true },
    { id: 'p_dis', label: 'Disabled', enabled: false, protocol: 'openai-responses' as const, baseUrl: 'https://x.test', models: ['m1'], revision: 1, credential_present: true, verification: 'verified' as const, verification_latency_ms: 50, verification_message: null, compatible_runtimes: [], hasVerificationField: true },
    { id: 'p_nocred', label: 'NoCred', enabled: true, protocol: 'openai-responses' as const, baseUrl: 'https://x.test', models: ['m1'], revision: 1, credential_present: false, verification: 'verified' as const, verification_latency_ms: 50, verification_message: null, compatible_runtimes: [], hasVerificationField: true },
    { id: 'p_nomodel', label: 'NoModel', enabled: true, protocol: 'openai-responses' as const, baseUrl: 'https://x.test', models: [], revision: 1, credential_present: true, verification: 'verified' as const, verification_latency_ms: 50, verification_message: null, compatible_runtimes: [], hasVerificationField: true },
  ];
  const filtered = filterCodexCompatibleHubProviders(providers, 'p_mm');
  ck('filter keeps verified openai-responses & openai-chat-completions (even with compatible_runtimes=[]), rejects anthropic/unverified/failed/disabled/no-cred/empty-models, pins active first',
    filtered.length === 2
    && filtered[0].id === 'p_mm'
    && filtered[1].id === 'p_ds'
    && JSON.stringify(filtered[1].models) === JSON.stringify(['deepseek-chat', 'deepseek-reasoner']));

  // #6258: Dual-protocol MiniMax (primary anthropic-messages + secondary openai-chat-completions)
  // is accepted by Codex source-switching using its OpenAI endpoint, while pure Anthropic-only stays excluded.
  const dualMiniMaxFiltered = filterCodexCompatibleHubProviders([
    {
      id: 'p_minimax_dual',
      label: 'MiniMax',
      enabled: true,
      protocol: 'anthropic-messages' as const,
      baseUrl: 'https://api.minimaxi.com/anthropic',
      endpoints: {
        'anthropic-messages': 'https://api.minimaxi.com/anthropic',
        'openai-chat-completions': 'https://api.minimaxi.com/v1',
      },
      models: ['MiniMax-M1', 'MiniMax-Text-01'],
      revision: 1,
      credential_present: true,
      verification: 'verified' as const,
      verification_latency_ms: 88,
      verification_message: null,
      compatible_runtimes: [],
      hasVerificationField: true,
    },
    {
      id: 'p_anth_only',
      label: 'Anthropic Only',
      enabled: true,
      protocol: 'anthropic-messages' as const,
      baseUrl: 'https://api.anthropic.com',
      models: ['claude-sonnet-4-5'],
      revision: 1,
      credential_present: true,
      verification: 'verified' as const,
      verification_latency_ms: 75,
      verification_message: null,
      compatible_runtimes: [],
      hasVerificationField: true,
    },
  ]);
  ck('#6258: filter accepts dual-protocol MiniMax via secondary openai-chat-completions endpoint while rejecting pure Anthropic-only',
    dualMiniMaxFiltered.length === 1
    && dualMiniMaxFiltered[0].id === 'p_minimax_dual'
    && dualMiniMaxFiltered[0].protocol === 'openai-chat-completions'
    && dualMiniMaxFiltered[0].baseUrl === 'https://api.minimaxi.com/v1');
}

// ── 3. Official low/exhausted quota fallback thresholds, cross-reset takeover & balance_exhausted-only (DoD #2 / R1 Item 3) ──
{
  const officialProj = extractCodexModelSourceProjection({
    node: { runtime: 'codex-app-server', codex_provider_switch_capable: true, codex_model_source: { kind: 'official_account', model: 'gpt-5.4', generation: 1 } },
  });
  const hubProj = extractCodexModelSourceProjection({
    node: { runtime: 'codex-app-server', codex_provider_switch_capable: true, codex_model_source: { kind: 'hub_provider', provider_id: 'p_ds', provider_label: 'DeepSeek', model: 'deepseek-chat', generation: 2 } },
  });

  ck('11% remaining triggers NO low-quota banner', evaluateCodexQuotaFallback({ projection: officialProj, codexQuota: parseCodexQuotaSnapshot(makeQuota(55, 11)), nowMs: NOW }) === null);

  const b10 = evaluateCodexQuotaFallback({ projection: officialProj, codexQuota: parseCodexQuotaSnapshot(makeQuota(55, 10)), nowMs: NOW });
  ck('10% weekly triggers low banner with exact copy',
    b10?.severity === 'low' && b10.triggerWindow === 'weekly' && b10.text === '官方周额度剩 10% · 切换全局 Provider');

  const b8 = evaluateCodexQuotaFallback({ projection: officialProj, codexQuota: parseCodexQuotaSnapshot(makeQuota(45, 8)), nowMs: NOW });
  ck('8% weekly triggers 官方周额度剩 8% · 切换全局 Provider',
    b8?.severity === 'low' && b8.text === '官方周额度剩 8% · 切换全局 Provider');

  const q04 = parseCodexQuotaSnapshot(makeQuota(0.4, 30));
  const vm04 = buildCodexQuotaViewModel(q04, NOW, 'zh');
  const b04 = evaluateCodexQuotaFallback({ projection: officialProj, codexQuota: q04, nowMs: NOW });
  ck('0.4% remaining formats as <1% (exhausted=false) and triggers low banner, NEVER misclassified as 0% exhausted',
    q04?.fiveHour?.exhausted === false
    && formatCodexRemainingPct(q04!.fiveHour!) === '<1%'
    && vm04?.panelSummary === '5h <1% · 周 30%'
    && b04?.severity === 'low'
    && b04.pctLabel === '<1%'
    && b04.text === '官方 5h 额度剩 <1% · 切换全局 Provider');

  const q0 = parseCodexQuotaSnapshot(makeQuota(0, 40));
  const b0 = evaluateCodexQuotaFallback({ projection: officialProj, codexQuota: q0, nowMs: NOW });
  ck('0% remaining triggers exhausted banner + compact 320px copy',
    q0?.fiveHour?.exhausted === true
    && b0?.severity === 'exhausted'
    && b0.text === '官方额度已用完 · 切换全局 Provider'
    && b0.compactText === '额度用完 · 切换来源');

  // R1 Item 3: balance_exhausted-only WITHOUT numeric windows!
  const rawBalanceOnly = { status: 'ok' as const, observed_at: OBSERVED, balance_exhausted: true, primary: null, secondary: null };
  const parsedBalanceOnly = parseCodexQuotaSnapshot(rawBalanceOnly);
  const bBalOnly = evaluateCodexQuotaFallback({ projection: officialProj, codexQuota: parsedBalanceOnly, rawQuota: rawBalanceOnly, nowMs: NOW });
  ck('R1 Item 3: balance_exhausted=true with ZERO numeric windows triggers exhausted banner & return hint',
    parsedBalanceOnly === null
    && bBalOnly?.severity === 'exhausted'
    && bBalOnly.triggerWindow === 'balance'
    && isOfficialCodexQuotaExhausted({ codexQuota: parsedBalanceOnly, rawQuota: rawBalanceOnly, nowMs: NOW }) === true);

  // R1 Item 3: cross-reset recalculation — 5h=0% expires first, weekly=8% takes over, then weekly expires → dismissed!
  const qCross = parseCodexQuotaSnapshot(makeQuota(0, 8));
  const delay1 = nextCodexQuotaResetDelayMs(qCross, NOW);
  const after5h = Date.parse(RESET_5H) + 50;
  const bAfter5h = evaluateCodexQuotaFallback({ projection: officialProj, codexQuota: qCross, nowMs: after5h });
  const delay2 = nextCodexQuotaResetDelayMs(qCross, after5h);
  const afterWeekly = Date.parse(RESET_WEEKLY) + 50;
  const bAfterWeekly = evaluateCodexQuotaFallback({ projection: officialProj, codexQuota: qCross, nowMs: afterWeekly });
  const delay3 = nextCodexQuotaResetDelayMs(qCross, afterWeekly);
  ck('R1 Item 3: crossing 5h reset withdraws expired 5h and lets valid weekly 8% take over; crossing weekly withdraws completely (even with unchanged snapshot)',
    delay1 !== null && Math.abs(delay1 - (Date.parse(RESET_5H) - NOW + 50)) <= 5
    && bAfter5h?.severity === 'low' && bAfter5h.triggerWindow === 'weekly' && bAfter5h.text === '官方周额度剩 8% · 切换全局 Provider'
    && isOfficialCodexQuotaExhausted({ codexQuota: qCross, nowMs: after5h }) === false
    && delay2 !== null && delay2 > 0
    && bAfterWeekly === null
    && delay3 === null);

  ck('missing/unreported quota renders no banner',
    evaluateCodexQuotaFallback({ projection: officialProj, codexQuota: null, rawQuota: null, nowMs: NOW }) === null);

  ck('Global Provider hides fallback banner while preserving official exhausted hint for return action',
    evaluateCodexQuotaFallback({ projection: hubProj, codexQuota: q0, nowMs: NOW }) === null
    && isOfficialCodexQuotaExhausted({ codexQuota: q0, nowMs: NOW }) === true);

  const q32 = parseCodexQuotaSnapshot(makeQuota(65, 32));
  ck('official quota group suffix shows real weekly remaining (`周 32%`) and null when absent',
    formatOfficialQuotaGroupSuffix(q32, NOW) === '周 32%' && formatOfficialQuotaGroupSuffix(null, NOW) === null);
}

// ── 4. Scoped switch state machine, R1 Item 1 strict receipt/model-conflict/no-ID network-drop regressions ──
await (async () => {
  resetCodexSourceSwitchStoreForTests();
  const cfgA = { serverUrl: 'https://hub-a.test', token: 'tok-a', networkId: 'net-1', profileId: 'p1' };
  const cfgB = { serverUrl: 'https://hub-b.test', token: 'tok-b', networkId: 'net-2', profileId: 'p2' };
  const scopeA = codexModelSourceScopeKey(cfgA, 'n_codex_1');
  const scopeB = codexModelSourceScopeKey(cfgB, 'n_codex_1');
  ck('scope keys strictly isolate Hub / account / network / node without leaking raw token',
    scopeA !== scopeB && !scopeA.includes('tok-a') && !scopeB.includes('tok-b'));

  cacheOfficialCodexModels(scopeA, { kind: 'official_account', model: 'gpt-5.4' }, ['gpt-5.4', 'gpt-5.3-codex'], ['gpt-5.4=low,medium,high']);
  cacheOfficialCodexModels(scopeA, { kind: 'hub_provider', provider_id: 'p_ds', model: 'deepseek-chat' }, ['deepseek-chat']);
  ck('official catalog cache ignores hub_provider writes and isolates cache keys by (source, providerId)',
    JSON.stringify(getCachedOfficialCodexModels(scopeA)?.models) === JSON.stringify(['gpt-5.4', 'gpt-5.3-codex'])
    && codexCatalogCacheKey(scopeA, { kind: 'official_account' }) !== codexCatalogCacheKey(scopeA, { kind: 'hub_provider', provider_id: 'p_ds' }));

  const makeJsonRes = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  // R1 Item 1a: Explicit conflict between source.model and model_effective MUST NOT confirm!
  ck('R1 Item 1: confirmCodexSourceSnapshot rejects when source.model matches target but model_effective conflicts',
    confirmCodexSourceSnapshot({
      targetKind: 'hub_provider',
      targetProviderId: 'p_ds',
      targetModel: 'deepseek-chat',
      previousSource: { kind: 'official_account', model: 'gpt-5.4', generation: 1 },
      expectedGeneration: 2,
      snapshotSource: { kind: 'hub_provider', provider_id: 'p_ds', model: 'deepseek-chat', generation: 2, pending: false },
      snapshotEffectiveModel: 'gpt-5.4',
    }) === false
    && confirmCodexSourceSnapshot({
      targetKind: 'hub_provider',
      targetProviderId: 'p_ds',
      targetModel: 'deepseek-chat',
      previousSource: { kind: 'official_account', model: 'gpt-5.4', generation: 1 },
      expectedGeneration: 2,
      snapshotSource: { kind: 'hub_provider', provider_id: 'p_ds', model: 'deepseek-chat', generation: 2, pending: false },
      snapshotEffectiveModel: 'deepseek-chat',
    }) === true);

  // R1 Item 1b: Wrong request_id / still-pending GET + coincidentally matching new snapshot MUST NOT unlock!
  resetCodexSourceSwitchStoreForTests();
  let postCountWrongId = 0;
  let pollStepWrongId = 0;
  const outWrong = await executeCodexModelSourceSwitch({
    cfg: cfgA,
    nodeId: 'n_codex_1',
    targetKind: 'hub_provider',
    targetProviderId: 'p_ds',
    targetProviderLabel: 'DeepSeek',
    targetModel: 'deepseek-chat',
    previousSource: { kind: 'official_account', model: 'gpt-5.4', generation: 1 },
    previousModel: 'gpt-5.4',
    callOpts: {
      sleep: async () => {},
      fetchImpl: async (_url, init) => {
        if (init?.method === 'POST') postCountWrongId++;
        pollStepWrongId++;
        if (pollStepWrongId === 1) return makeJsonRes(200, { ok: true, request_id: 'req_expected_99', status: 'pending' });
        return makeJsonRes(200, { ok: true, request_id: 'req_other_wrong', status: 'succeeded', result: { reloadState: 'reloaded', generation: 2 } });
      },
    },
    readSnapshot: async () => ({
      source: { kind: 'hub_provider', provider_id: 'p_ds', provider_label: 'DeepSeek', model: 'deepseek-chat', generation: 2, pending: false },
      effectiveModel: 'deepseek-chat',
    }),
  });
  const stAfterWrong = getCodexSourceSwitchState(scopeA);
  // Passive reconcile MUST NOT unlock because receiptVerified === false!
  const passiveWrong = reconcileCodexSourceSnapshot(
    scopeA,
    { kind: 'hub_provider', provider_id: 'p_ds', provider_label: 'DeepSeek', model: 'deepseek-chat', generation: 2, pending: false },
    'deepseek-chat',
  );
  // Refresh while GET returns mismatch OR pending MUST NOT unlock even though snapshot matches!
  const refMismatch = await refreshCodexModelSourceSwitch({
    cfg: cfgA,
    nodeId: 'n_codex_1',
    fetchImpl: async () => makeJsonRes(200, { ok: true, request_id: 'req_other_wrong', status: 'succeeded', result: { generation: 2 } }),
    readSnapshot: async () => ({
      source: { kind: 'hub_provider', provider_id: 'p_ds', model: 'deepseek-chat', generation: 2, pending: false },
      effectiveModel: 'deepseek-chat',
    }),
  });
  const kindAfterMismatch = getCodexSourceSwitchState(scopeA).kind;
  const refPending = await refreshCodexModelSourceSwitch({
    cfg: cfgA,
    nodeId: 'n_codex_1',
    fetchImpl: async () => makeJsonRes(200, { ok: true, request_id: 'req_expected_99', status: 'in_progress' }),
    readSnapshot: async () => ({
      source: { kind: 'hub_provider', provider_id: 'p_ds', model: 'deepseek-chat', generation: 2, pending: false },
      effectiveModel: 'deepseek-chat',
    }),
  });
  const kindAfterPending = getCodexSourceSwitchState(scopeA).kind;
  // Now GET returns matching succeeded receipt AND snapshot matches → confirms cleanly with total POST === 1!
  const refOk = await refreshCodexModelSourceSwitch({
    cfg: cfgA,
    nodeId: 'n_codex_1',
    fetchImpl: async () => makeJsonRes(200, { ok: true, request_id: 'req_expected_99', status: 'succeeded', result: { reloadState: 'reloaded', generation: 2 } }),
    readSnapshot: async () => ({
      source: { kind: 'hub_provider', provider_id: 'p_ds', model: 'deepseek-chat', generation: 2, pending: false },
      effectiveModel: 'deepseek-chat',
    }),
  });
  ck('R1 Item 1: mismatch/in-flight GET + matching snapshot NEVER unlocks (passive or active); only matching succeeded receipt + snapshot confirms (total POST=1)',
    outWrong.status === 'unconfirmed'
    && stAfterWrong.kind === 'unconfirmed' && stAfterWrong.receiptVerified === false
    && passiveWrong === false
    && refMismatch === 'still_pending' && kindAfterMismatch === 'unconfirmed'
    && refPending === 'still_pending' && kindAfterPending === 'unconfirmed'
    && refOk === 'confirmed' && getCodexSourceSwitchState(scopeA).kind === 'idle'
    && postCountWrongId === 1);

  // R1 Item 1c: First POST throws `Failed to fetch` (NO requestId!) → MUST enter unconfirmed (NOT failed!), lock survives, read-only refresh confirms on new gen!
  resetCodexSourceSwitchStoreForTests();
  let postCountNetDrop = 0;
  const outNetDrop = await executeCodexModelSourceSwitch({
    cfg: cfgA,
    nodeId: 'n_codex_1',
    targetKind: 'hub_provider',
    targetProviderId: 'p_ds',
    targetProviderLabel: 'DeepSeek',
    targetModel: 'deepseek-chat',
    previousSource: { kind: 'official_account', model: 'gpt-5.4', generation: 1 },
    previousModel: 'gpt-5.4',
    callOpts: {
      sleep: async () => {},
      fetchImpl: async (_url, init) => {
        if (init?.method === 'POST') postCountNetDrop++;
        throw new TypeError('Failed to fetch');
      },
    },
    readSnapshot: async () => null,
  });
  const stAfterNetDrop = getCodexSourceSwitchState(scopeA);
  // Stale gen-1 snapshot must NOT confirm; passive reconcile must NOT unlock; only explicit refresh with new gen-2 confirms (total POST=1)!
  const passiveNetDrop = reconcileCodexSourceSnapshot(
    scopeA,
    { kind: 'hub_provider', provider_id: 'p_ds', model: 'deepseek-chat', generation: 2, pending: false },
    'deepseek-chat',
  );
  const refNetStale = await refreshCodexModelSourceSwitch({
    cfg: cfgA,
    nodeId: 'n_codex_1',
    readSnapshot: async () => ({
      source: { kind: 'hub_provider', provider_id: 'p_ds', model: 'deepseek-chat', generation: 1, pending: false },
      effectiveModel: 'deepseek-chat',
    }),
  });
  const kindAfterNetStale = getCodexSourceSwitchState(scopeA).kind;
  const refNetConfirmed = await refreshCodexModelSourceSwitch({
    cfg: cfgA,
    nodeId: 'n_codex_1',
    readSnapshot: async () => ({
      source: { kind: 'hub_provider', provider_id: 'p_ds', model: 'deepseek-chat', generation: 2, pending: false },
      effectiveModel: 'deepseek-chat',
    }),
  });
  ck('R1 Item 1: first POST throwing Failed to fetch (no requestId) enters unconfirmed (NEVER failed), stays locked until explicit read-only refresh sees new gen (total POST=1)',
    outNetDrop.status === 'unconfirmed'
    && stAfterNetDrop.kind === 'unconfirmed' && stAfterNetDrop.requestId === null && stAfterNetDrop.receiptVerified === false
    && passiveNetDrop === false
    && refNetStale === 'still_pending' && kindAfterNetStale === 'unconfirmed'
    && refNetConfirmed === 'confirmed' && getCodexSourceSwitchState(scopeA).kind === 'idle'
    && postCountNetDrop === 1);

  // Happy path Official -> DeepSeek + pending_idle + explicit 409 failure + external mutex
  resetCodexSourceSwitchStoreForTests();
  let postPayloads: any[] = [];
  const out1 = await executeCodexModelSourceSwitch({
    cfg: cfgA,
    nodeId: 'n_codex_1',
    targetKind: 'hub_provider',
    targetProviderId: 'p_ds',
    targetProviderLabel: 'DeepSeek',
    targetModel: 'deepseek-chat',
    previousSource: { kind: 'official_account', model: 'gpt-5.4', generation: 1 },
    previousModel: 'gpt-5.4',
    verifyDelaysMs: [0],
    sleep: async () => {},
    callOpts: {
      sleep: async () => {},
      fetchImpl: async (_url, init) => {
        if (init?.method === 'POST') postPayloads.push(JSON.parse(String(init.body)));
        return makeJsonRes(200, {
          ok: true,
          request_id: 'req_1',
          status: 'succeeded',
          result: {
            hubProviderId: 'p_ds',
            reloadState: 'reloaded',
            generation: 2,
            activeSource: { kind: 'hub_provider', provider_id: 'p_ds', provider_label: 'DeepSeek', model: 'deepseek-chat', generation: 2 },
          },
        });
      },
    },
    readSnapshot: async () => ({
      source: { kind: 'hub_provider', provider_id: 'p_ds', provider_label: 'DeepSeek', protocol: 'openai-chat-completions', model: 'deepseek-chat', generation: 2 },
      effectiveModel: 'deepseek-chat',
    }),
  });
  ck('Official -> DeepSeek sends atomic apply_hub_provider(hubProviderId+model), confirms on post-reload snapshot, clears lock',
    out1.status === 'confirmed' && postPayloads[0]?.op === 'apply_hub_provider' && postPayloads[0]?.model === 'deepseek-chat' && getCodexSourceSwitchState(scopeA).kind === 'idle');

  const outBusy = await executeCodexModelSourceSwitch({
    cfg: cfgA,
    nodeId: 'n_codex_1',
    targetKind: 'official_account',
    previousSource: { kind: 'hub_provider', provider_id: 'p_ds', provider_label: 'DeepSeek', model: 'deepseek-chat', generation: 2 },
    previousModel: 'deepseek-chat',
    callOpts: {
      sleep: async () => {},
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        ck('switch back to official sends delete_custom_provider(providerID) without forcing model',
          body.op === 'delete_custom_provider' && body.providerID === 'p_ds' && body.model === undefined);
        return makeJsonRes(200, {
          ok: true,
          request_id: 'req_3',
          status: 'succeeded',
          result: { providerID: 'p_ds', deleted: true, reloadState: 'pending_idle', generation: 3, restoredDefaultOpenAiLogin: true },
        });
      },
    },
    readSnapshot: async () => null,
  });
  ck('verified pending_idle ACK keeps state pending_idle (本轮结束后生效) until non-pending gen-3 snapshot arrives',
    outBusy.status === 'pending_idle'
    && getCodexSourceSwitchState(scopeA).kind === 'pending_idle'
    && reconcileCodexSourceSnapshot(scopeA, { kind: 'official_account', model: 'gpt-5.4', generation: 3, pending: true }, 'gpt-5.4') === false
    && reconcileCodexSourceSnapshot(scopeA, { kind: 'official_account', model: 'gpt-5.4', generation: 3, pending: false }, 'gpt-5.4') === true
    && getCodexSourceSwitchState(scopeA).kind === 'idle');

  const outFail = await executeCodexModelSourceSwitch({
    cfg: cfgA,
    nodeId: 'n_codex_1',
    targetKind: 'hub_provider',
    targetProviderId: 'p_anth',
    targetProviderLabel: 'Anthropic',
    targetModel: 'claude-sonnet-4',
    previousSource: { kind: 'official_account', model: 'gpt-5.4', generation: 3 },
    previousModel: 'gpt-5.4',
    callOpts: {
      sleep: async () => {},
      fetchImpl: async () => makeJsonRes(409, { ok: false, error: 'unsupported_protocol', message: 'anthropic-messages not allowed' }),
    },
    readSnapshot: async () => null,
  });
  ck('explicit 409 failure enters failed state (`未切换，请重试`) and does not lock future retry',
    outFail.status === 'failed' && outFail.message === '未切换，请重试' && isCodexSourceWriteLocked(scopeA) === false && isCodexSourceWriteLocked(scopeB) === false);

  resetCodexSourceSwitchStoreForTests();
  const extBlocked = await executeCodexModelSourceSwitch({
    cfg: cfgA,
    nodeId: 'n_codex_1',
    targetKind: 'hub_provider',
    targetProviderId: 'p_ds',
    targetProviderLabel: 'DeepSeek',
    targetModel: 'deepseek-chat',
    previousSource: { kind: 'official_account', model: 'gpt-5.4', generation: 1 },
    previousModel: 'gpt-5.4',
    isExternallyLocked: () => true,
    readSnapshot: async () => null,
  });
  ck('external ChatScreen model/variant/agent write lock blocks Codex source switch (mutex)', extBlocked.status === 'blocked');

  // R1 re-review (#88564): resolveConfirmedCodexDisplay holds original checkmark, 3-entry summaries & low-quota banner during switching/pending_idle/unconfirmed even when raw candidate snapshot already shows target!
  const candidateDeepSeekProj = extractCodexModelSourceProjection({
    node: {
      runtime: 'codex-app-server',
      codex_provider_switch_capable: true,
      codex_model_source: {
        kind: 'hub_provider',
        provider_id: 'p_ds',
        provider_label: 'DeepSeek',
        protocol: 'openai-chat-completions',
        model: 'deepseek-chat',
        generation: 2,
        pending: false,
      },
    },
  });
  const lowWeeklyQuota = parseCodexQuotaSnapshot({
    status: 'ok',
    observed_at: new Date().toISOString(),
    secondary: { used_pct: 92, remaining_pct: 8, window_minutes: CODEX_WEEKLY_MINUTES, resets_at: new Date(Date.now() + 7200_000).toISOString() },
  });
  const unconfState = {
    kind: 'unconfirmed' as const,
    scopeKey: scopeA,
    writeGen: 1,
    targetKind: 'hub_provider' as const,
    targetProviderId: 'p_ds',
    targetProviderLabel: 'DeepSeek',
    targetModel: 'deepseek-chat',
    previousSource: { kind: 'official_account' as const, provider_id: null, provider_label: null, protocol: null, model: 'gpt-5.4', revision: null, generation: 1, pending: false, updated_at: null },
    previousModel: 'gpt-5.4',
    requestId: 'req_conflict',
    receiptVerified: true,
    expectedGeneration: 2,
    reason: 'model_conflict',
  };
  const held = resolveConfirmedCodexDisplay({
    rawProjection: candidateDeepSeekProj,
    switchState: unconfState,
    rawActiveModel: 'deepseek-chat',
  });
  const heldOffChecked = isCodexSourceModelSelected({
    activeSource: held.projection.source,
    activeModel: held.activeModel,
    candidateKind: 'official_account',
    candidateModel: 'gpt-5.4',
  });
  const heldTargetChecked = isCodexSourceModelSelected({
    activeSource: held.projection.source,
    activeModel: held.activeModel,
    candidateKind: 'hub_provider',
    candidateProviderId: 'p_ds',
    candidateModel: 'deepseek-chat',
  });
  const heldComposer = formatCodexComposerSummary({ projection: held.projection, effectiveModel: held.activeModel, fallbackLabel: '选择模型' });
  const heldBanner = evaluateCodexQuotaFallback({ projection: held.projection, codexQuota: lowWeeklyQuota });
  const idleAfter = resolveConfirmedCodexDisplay({
    rawProjection: candidateDeepSeekProj,
    switchState: { kind: 'idle' },
    rawActiveModel: 'deepseek-chat',
  });
  const idleBanner = evaluateCodexQuotaFallback({ projection: idleAfter.projection, codexQuota: lowWeeklyQuota });
  ck('R1 #88564: during switching/pending_idle/unconfirmed with conflicting candidate snapshot, display pins official checkmark/summary/quota until idle',
    held.projection.status === 'official_account'
    && held.projection.rowDetail === '官方账号'
    && heldComposer === '官方 · gpt-5.4'
    && heldOffChecked === true
    && heldTargetChecked === false
    && heldBanner?.severity === 'low'
    && heldBanner?.text === '官方周额度剩 8% · 切换全局 Provider'
    && idleAfter.projection.status === 'hub_provider'
    && idleAfter.projection.rowDetail === '全局 Provider · DeepSeek'
    && idleBanner === null,
    { heldComposer, heldOffChecked, heldTargetChecked, heldBanner: heldBanner?.text, idleDetail: idleAfter.projection.rowDetail });
})();

// ── 5. ChatInfoPanel row placement (both branches, independent of codexLogin) ──
{
  const withLogin = chatInfoGroups({
    alias: 'Codex-A',
    canOpenNode: true,
    hasRulesTarget: false,
    skillsCapable: false,
    secretsCapable: false,
    codexLogin: { state: 'logged_in', account: 'a***@x.com', detail: '已登录 · a***@x.com' },
    codexModelSource: { detail: '官方账号' },
  });
  const topKeys = withLogin[0].map(r => r.key);
  ck('ChatInfoPanel inserts codexModelSource directly after codexLogin in top group (no extra card)',
    topKeys.indexOf('codexModelSource') === topKeys.indexOf('codexLogin') + 1);

  const withoutLoginAndNoNode = chatInfoGroups({
    alias: 'Codex-A',
    canOpenNode: false,
    hasRulesTarget: false,
    skillsCapable: false,
    secretsCapable: false,
    codexModelSource: { detail: '全局 Provider · DeepSeek' },
  });
  ck('ChatInfoPanel renders codexModelSource in else branch even when codexLogin & canOpenNode are absent',
    withoutLoginAndNoNode[0]?.[0]?.key === 'codexModelSource'
    && withoutLoginAndNoNode[0]?.[0]?.detail === '全局 Provider · DeepSeek'
    && chatInfoRowVisual('codexModelSource').icon === 'swap-horizontal-outline');
}

// ── 6. 10-theme WCAG 2.1 contrast math (including error & unconfirmed on ACTUAL subtleFill!) & source wiring guards ──
{
  let allContrastOk = true;
  const failures: string[] = [];
  for (const style of THEME_STYLE_IDS) {
    for (const mode of ['light', 'dark'] as const) {
      const p = resolvePalette(mode, style);
      const textCard = pickAccessibleColor(p.text, p.card, 4.5, p.text);
      const subCard = pickAccessibleColor(p.textSecondary, p.card, 4.5, p.text);
      const accCard = pickAccessibleColor(p.accent, p.card, 4.5, p.text);
      const accTonal = pickAccessibleColor(p.accent, p.tonalBg, 4.5, p.text);
      const errCard = pickAccessibleColor(p.failed, p.card, 4.5, p.text);
      const errSubtle = pickAccessibleColor(p.failed, p.subtleFill, 4.5, p.text);
      const textSubtle = pickAccessibleColor(p.text, p.subtleFill, 4.5, p.text);
      const iconSubtle = pickAccessibleColor(p.failed, p.subtleFill, 3, p.text);
      const iconCard = pickAccessibleColor(p.accent, p.card, 3, p.text);
      const iconTonal = pickAccessibleColor(p.accent, p.tonalBg, 3, p.text);
      const checks: [string, number, number][] = [
        ['text/card', wcagContrastRatio(textCard, p.card), 4.5],
        ['sub/card', wcagContrastRatio(subCard, p.card), 4.5],
        ['accentText/card', wcagContrastRatio(accCard, p.card), 4.5],
        ['accentText/tonalBg', wcagContrastRatio(accTonal, p.tonalBg), 4.5],
        ['error/card', wcagContrastRatio(errCard, p.card), 4.5],
        ['error/subtleFill', wcagContrastRatio(errSubtle, p.subtleFill), 4.5],
        ['text/subtleFill', wcagContrastRatio(textSubtle, p.subtleFill), 4.5],
        ['errorIcon/subtleFill', wcagContrastRatio(iconSubtle, p.subtleFill), 3.0],
        ['icon/card', wcagContrastRatio(iconCard, p.card), 3.0],
        ['icon/tonalBg', wcagContrastRatio(iconTonal, p.tonalBg), 3.0],
      ];
      for (const [label, ratio, min] of checks) {
        if (ratio < min) {
          allContrastOk = false;
          failures.push(`${style}/${mode} ${label}=${ratio.toFixed(2)}<${min}`);
        }
      }
    }
  }
  ck('R1 Item 4: all 5 themes × light/dark (10 combos) pass WCAG 2.1 contrast including error & unconfirmed on subtleFill', allContrastOk, failures.join('; '));

  const dir = import.meta.dir;
  const read = (f: string) => readFileSync(join(dir, f), 'utf8').replace(/\r\n?/g, '\n');
  const apiSrc = read('api.ts');
  const pickerSrc = read('CodexModelSourcePicker.tsx');
  const chatSrc = read('ChatScreen.tsx');
  const infoSrc = read('ChatInfoPanel.tsx');
  const quotaSrc = read('CodexQuotaCard.tsx');
  const detailSrc = read('NodeDetailScreen.tsx');
  const modelSrc = read('NodeModelSection.tsx');
  const i18nSrc = read('i18n-chat.ts');
  const drivesJson = readFileSync(join(dir, '..', 'tests', 'drives.json'), 'utf8').replace(/\r\n?/g, '\n');

  ck('R1 Item 2: api.ts HubNode.viewer_can matches real Hub projection (permission_mode only, no fabricated fields)',
    apiSrc.includes('viewer_can?: { permission_mode?: boolean } | null;')
    && !chatSrc.includes('provider_switch !== false')
    && !detailSrc.includes('provider_switch !== false'));

  ck('R1 Items 3 & 4: CodexModelSourcePicker wires useCodexQuotaClock, useCodexSourceAuth, subtleErrorText on subtleFill, focus trap & polite live region',
    pickerSrc.includes('export function useCodexQuotaClock')
    && pickerSrc.includes('export function useCodexSourceAuth')
    && pickerSrc.includes('const subtleErrorText = pickAccessibleColor(colors.failed, subtleBg, 4.5, colors.text)')
    && pickerSrc.includes('testID="codex-source-error-text"')
    && pickerSrc.includes('切换会影响此节点之后的请求')
    && pickerSrc.includes('使用对应服务的额度')
    && pickerSrc.includes("aria-live': 'polite'")
    && pickerSrc.includes("e.key === 'Tab'")
    && pickerSrc.includes("e.key === 'ArrowDown'")
    && pickerSrc.includes("e.key === 'Escape'"));

  ck('ChatInfoPanel, CodexQuotaCard, ChatScreen, NodeDetailScreen, NodeModelSection & i18n wired consistently',
    infoSrc.includes("row.key === 'codexModelSource'")
    && quotaSrc.includes('官方额度暂不消耗')
    && quotaSrc.includes('切回官方账号')
    && quotaSrc.includes('仍需等待重置')
    && quotaSrc.includes('nextCodexQuotaResetDelayMs')
    && chatSrc.includes('useCodexSourceAuth(')
    && chatSrc.includes('useCodexQuotaClock(')
    && chatSrc.includes("case 'codexModelSource':")
    && chatSrc.includes('testID="chat-codex-quota-fallback"')
    && detailSrc.includes('useCodexSourceAuth(')
    && detailSrc.includes('useCodexQuotaClock(')
    && detailSrc.includes('<CodexModelSourceRowCard')
    && detailSrc.includes('<CodexModelSourcePicker')
    && modelSrc.includes('codexCatalogCacheKey')
    && i18nSrc.includes("'chat.info.codexModelSource'"));

  ck('tests/drives.json registers codex-model-source-6198/drive.mjs as stub',
    drivesJson.includes('"codex-model-source-6198/drive.mjs"'));
}

console.log(`\n${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);
