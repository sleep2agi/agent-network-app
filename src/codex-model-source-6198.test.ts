// @ts-nocheck -- repository test scripts run directly under Bun.
// #6198 PR 2 — Codex 官方账号 ↔ 全局 Provider 三入口优雅切换 + 额度低/用完引导（纯逻辑、状态机、对比度与接线守卫）
// 覆盖设计师 R0 规格 #88440 全部 5 条 DoD 与后端 PR 1a (#4264) / PR 1b (#4262) 契约。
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
  reconcileCodexSourceSnapshot,
  refreshCodexModelSourceSwitch,
  resetCodexSourceSwitchStoreForTests,
  resolveCodexSourceGate,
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

// ── 1. Projection & capability boundary (never guess from model/hot-config/bindings) ──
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

  const badHubSource = sanitizeCodexModelSource({ kind: 'hub_provider', provider_id: '', model: 'x' });
  ck('hub_provider without provider_id is rejected defensively', badHubSource === null);

  ck('gate messages match R0 spec: unauthorized / upgrade_node / unconfirmed_source / ok',
    resolveCodexSourceGate({ projection: official, authorized: false }).reason === 'unauthorized'
    && resolveCodexSourceGate({ projection: official, authorized: false }).message?.includes('联系管理员') === true
    && resolveCodexSourceGate({ projection: missingSourceLegacy, authorized: true }).reason === 'upgrade_node'
    && resolveCodexSourceGate({ projection: missingSourceLegacy, authorized: true }).message === '请升级节点后切换'
    && resolveCodexSourceGate({ projection: { ...missingSourceLegacy, switchCapable: true }, authorized: true, requireConfirmedSource: true }).message === '来源未确认'
    && resolveCodexSourceGate({ projection: official, authorized: true }).allowed === true);

  // Checkmark strictly matches (source, providerId, model) and is false when source unconfirmed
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
}

// ── 3. Official low/exhausted quota fallback thresholds (DoD #2) ──
{
  const officialProj = extractCodexModelSourceProjection({
    node: { runtime: 'codex-app-server', codex_provider_switch_capable: true, codex_model_source: { kind: 'official_account', model: 'gpt-5.4', generation: 1 } },
  });
  const hubProj = extractCodexModelSourceProjection({
    node: { runtime: 'codex-app-server', codex_provider_switch_capable: true, codex_model_source: { kind: 'hub_provider', provider_id: 'p_ds', provider_label: 'DeepSeek', model: 'deepseek-chat', generation: 2 } },
  });

  // 11% -> no banner
  const q11 = parseCodexQuotaSnapshot(makeQuota(55, 11));
  ck('11% remaining triggers NO low-quota banner', evaluateCodexQuotaFallback({ projection: officialProj, codexQuota: q11, nowMs: NOW }) === null);

  // 10% -> low banner
  const q10 = parseCodexQuotaSnapshot(makeQuota(55, 10));
  const b10 = evaluateCodexQuotaFallback({ projection: officialProj, codexQuota: q10, nowMs: NOW });
  ck('10% weekly triggers low banner with exact copy',
    b10?.severity === 'low' && b10.triggerWindow === 'weekly' && b10.text === '官方周额度剩 10% · 切换全局 Provider');

  // 8% weekly -> low banner
  const q8 = parseCodexQuotaSnapshot(makeQuota(45, 8));
  const b8 = evaluateCodexQuotaFallback({ projection: officialProj, codexQuota: q8, nowMs: NOW });
  ck('8% weekly triggers 官方周额度剩 8% · 切换全局 Provider',
    b8?.severity === 'low' && b8.text === '官方周额度剩 8% · 切换全局 Provider');

  // 0.4% -> MUST be `<1%` low, NEVER rounded to `0%` exhausted!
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

  // 0% -> exhausted banner
  const q0 = parseCodexQuotaSnapshot(makeQuota(0, 40));
  const b0 = evaluateCodexQuotaFallback({ projection: officialProj, codexQuota: q0, nowMs: NOW });
  ck('0% remaining triggers exhausted banner + compact 320px copy',
    q0?.fiveHour?.exhausted === true
    && b0?.severity === 'exhausted'
    && b0.text === '官方额度已用完 · 切换全局 Provider'
    && b0.compactText === '额度用完 · 切换来源');

  // Explicit balance_exhausted -> exhausted even when window > 0
  const qBal = parseCodexQuotaSnapshot(makeQuota(20, 30, { balance_exhausted: true }));
  const bBal = evaluateCodexQuotaFallback({ projection: officialProj, codexQuota: qBal, nowMs: NOW });
  ck('explicit balance_exhausted=true takes priority as exhausted',
    bBal?.severity === 'exhausted' && bBal.triggerWindow === 'balance');

  // Expired window -> immediately dismissed
  const afterAllReset = Date.parse(RESET_WEEKLY) + 1000;
  ck('expired windows withdraw fallback banner immediately',
    evaluateCodexQuotaFallback({ projection: officialProj, codexQuota: q0, nowMs: afterAllReset }) === null);

  // Missing quota -> no banner
  ck('missing/unreported quota renders no banner',
    evaluateCodexQuotaFallback({ projection: officialProj, codexQuota: null, rawQuota: null, nowMs: NOW }) === null);

  // Switched to Global Provider -> banner dismissed, while isOfficialCodexQuotaExhausted still true for return hint
  ck('Global Provider hides fallback banner while preserving official exhausted hint for return action',
    evaluateCodexQuotaFallback({ projection: hubProj, codexQuota: q0, nowMs: NOW }) === null
    && isOfficialCodexQuotaExhausted({ codexQuota: q0, nowMs: NOW }) === true);

  // Group header official quota suffix
  const q32 = parseCodexQuotaSnapshot(makeQuota(65, 32));
  ck('official quota group suffix shows real weekly remaining (`周 32%`) and null when absent',
    formatOfficialQuotaGroupSuffix(q32, NOW) === '周 32%' && formatOfficialQuotaGroupSuffix(null, NOW) === null);
}

// ── 4. Scoped switch state machine, mutex, generation, pending_idle, timeout/unconfirmed, failure & scope isolation ──
await (async () => {
  resetCodexSourceSwitchStoreForTests();
  const cfgA = { serverUrl: 'https://hub-a.test', token: 'tok-a', networkId: 'net-1', profileId: 'p1' };
  const cfgB = { serverUrl: 'https://hub-b.test', token: 'tok-b', networkId: 'net-2', profileId: 'p2' };
  const scopeA = codexModelSourceScopeKey(cfgA, 'n_codex_1');
  const scopeB = codexModelSourceScopeKey(cfgB, 'n_codex_1');
  ck('scope keys strictly isolate Hub / account / network / node without leaking raw token',
    scopeA !== scopeB && !scopeA.includes('tok-a') && !scopeB.includes('tok-b'));

  // Catalog cache isolation
  cacheOfficialCodexModels(scopeA, { kind: 'official_account', model: 'gpt-5.4' }, ['gpt-5.4', 'gpt-5.3-codex'], ['gpt-5.4=low,medium,high']);
  cacheOfficialCodexModels(scopeA, { kind: 'hub_provider', provider_id: 'p_ds', model: 'deepseek-chat' }, ['deepseek-chat']);
  ck('official catalog cache ignores hub_provider writes and isolates cache keys by (source, providerId)',
    JSON.stringify(getCachedOfficialCodexModels(scopeA)?.models) === JSON.stringify(['gpt-5.4', 'gpt-5.3-codex'])
    && codexCatalogCacheKey(scopeA, { kind: 'official_account' }) !== codexCatalogCacheKey(scopeA, { kind: 'hub_provider', provider_id: 'p_ds' }));

  // Happy path: Official -> DeepSeek with generation check
  let postPayloads: any[] = [];
  const makeJsonRes = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  const prevOfficial = { kind: 'official_account' as const, model: 'gpt-5.4', generation: 1 };
  let confirmedReadback: any = null;
  const out1 = await executeCodexModelSourceSwitch({
    cfg: cfgA,
    nodeId: 'n_codex_1',
    targetKind: 'hub_provider',
    targetProviderId: 'p_ds',
    targetProviderLabel: 'DeepSeek',
    targetModel: 'deepseek-chat',
    previousSource: prevOfficial,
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
    onConfirmed: r => { confirmedReadback = r; },
  });
  ck('Official -> DeepSeek sends atomic apply_hub_provider(hubProviderId+model), confirms on post-reload snapshot, clears lock',
    out1.status === 'confirmed'
    && postPayloads[0]?.op === 'apply_hub_provider'
    && postPayloads[0]?.hubProviderId === 'p_ds'
    && postPayloads[0]?.model === 'deepseek-chat'
    && confirmedReadback?.source?.provider_id === 'p_ds'
    && getCodexSourceSwitchState(scopeA).kind === 'idle');

  // Stale snapshot (gen 1 < expected gen 3) MUST NOT confirm -> stays unconfirmed; then read-only refresh confirms on gen 3
  let refreshGetCount = 0;
  let refreshPostCount = 0;
  const outStale = await executeCodexModelSourceSwitch({
    cfg: cfgA,
    nodeId: 'n_codex_1',
    targetKind: 'hub_provider',
    targetProviderId: 'p_mm',
    targetProviderLabel: 'MiniMax',
    targetModel: 'MiniMax-M2.5',
    previousSource: { kind: 'hub_provider', provider_id: 'p_ds', provider_label: 'DeepSeek', model: 'deepseek-chat', generation: 2 },
    previousModel: 'deepseek-chat',
    verifyDelaysMs: [0],
    sleep: async () => {},
    callOpts: {
      sleep: async () => {},
      fetchImpl: async () => makeJsonRes(200, {
        ok: true,
        request_id: 'req_2',
        status: 'succeeded',
        result: { hubProviderId: 'p_mm', reloadState: 'reloaded', generation: 3 },
      }),
    },
    readSnapshot: async () => ({
      source: { kind: 'hub_provider', provider_id: 'p_mm', provider_label: 'MiniMax', model: 'MiniMax-M2.5', generation: 2 },
      effectiveModel: 'MiniMax-M2.5',
    }),
  });
  ck('stale older-generation snapshot refuses confirmation and enters unconfirmed lock',
    outStale.status === 'unconfirmed'
    && getCodexSourceSwitchState(scopeA).kind === 'unconfirmed'
    && isCodexSourceWriteLocked(scopeA) === true
    && isCodexSourceWriteLocked(scopeB) === false);

  // Concurrent write while locked MUST be blocked
  const blocked = await executeCodexModelSourceSwitch({
    cfg: cfgA,
    nodeId: 'n_codex_1',
    targetKind: 'official_account',
    previousSource: { kind: 'hub_provider', provider_id: 'p_ds', generation: 2 },
    previousModel: 'deepseek-chat',
    readSnapshot: async () => null,
  });
  ck('concurrent write while unconfirmed/locked is strictly blocked', blocked.status === 'blocked');

  // Read-only refresh (0 POSTs, checks matching request_id + gen 3 snapshot) confirms cleanly
  const refreshed = await refreshCodexModelSourceSwitch({
    cfg: cfgA,
    nodeId: 'n_codex_1',
    fetchImpl: async (_url, init) => {
      if (init?.method === 'POST') refreshPostCount++;
      else refreshGetCount++;
      return makeJsonRes(200, { ok: true, request_id: 'req_2', status: 'succeeded', result: { generation: 3, reloadState: 'reloaded' } });
    },
    readSnapshot: async () => ({
      source: { kind: 'hub_provider', provider_id: 'p_mm', provider_label: 'MiniMax', model: 'MiniMax-M2.5', generation: 3 },
      effectiveModel: 'MiniMax-M2.5',
    }),
  });
  ck('read-only refresh verifies request_id with 0 POSTs and unlocks once gen-3 snapshot confirms',
    refreshed === 'confirmed' && refreshGetCount === 1 && refreshPostCount === 0 && getCodexSourceSwitchState(scopeA).kind === 'idle');

  // Busy node (pending_idle) -> keeps pending_idle (`本轮结束后生效`), reconciles when turn finishes
  const outBusy = await executeCodexModelSourceSwitch({
    cfg: cfgA,
    nodeId: 'n_codex_1',
    targetKind: 'official_account',
    previousSource: { kind: 'hub_provider', provider_id: 'p_mm', provider_label: 'MiniMax', model: 'MiniMax-M2.5', generation: 3 },
    previousModel: 'MiniMax-M2.5',
    callOpts: {
      sleep: async () => {},
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        ck('switch back to official sends delete_custom_provider(providerID) without forcing model',
          body.op === 'delete_custom_provider' && body.providerID === 'p_mm' && body.model === undefined);
        return makeJsonRes(200, {
          ok: true,
          request_id: 'req_3',
          status: 'succeeded',
          result: { providerID: 'p_mm', deleted: true, reloadState: 'pending_idle', generation: 4, restoredDefaultOpenAiLogin: true },
        });
      },
    },
    readSnapshot: async () => null,
  });
  ck('pending_idle ACK keeps state pending_idle (本轮结束后生效) until non-pending gen-4 snapshot arrives',
    outBusy.status === 'pending_idle'
    && getCodexSourceSwitchState(scopeA).kind === 'pending_idle'
    && reconcileCodexSourceSnapshot(scopeA, { kind: 'official_account', model: 'gpt-5.4', generation: 4, pending: true }, 'gpt-5.4') === false
    && reconcileCodexSourceSnapshot(scopeA, { kind: 'official_account', model: 'gpt-5.4', generation: 4, pending: false }, 'gpt-5.4') === true
    && getCodexSourceSwitchState(scopeA).kind === 'idle');

  // Explicit 409 failure -> keeps original source + `未切换，请重试`
  const outFail = await executeCodexModelSourceSwitch({
    cfg: cfgA,
    nodeId: 'n_codex_1',
    targetKind: 'hub_provider',
    targetProviderId: 'p_anth',
    targetProviderLabel: 'Anthropic',
    targetModel: 'claude-sonnet-4',
    previousSource: { kind: 'official_account', model: 'gpt-5.4', generation: 4 },
    previousModel: 'gpt-5.4',
    callOpts: {
      sleep: async () => {},
      fetchImpl: async () => makeJsonRes(409, { ok: false, error: 'unsupported_protocol', message: 'anthropic-messages not allowed' }),
    },
    readSnapshot: async () => null,
  });
  ck('explicit 409 failure enters failed state (`未切换，请重试`) and does not lock future retry',
    outFail.status === 'failed'
    && outFail.message === '未切换，请重试'
    && getCodexSourceSwitchState(scopeA).kind === 'failed'
    && isCodexSourceWriteLocked(scopeA) === false);

  // Wrong request_id on GET poll -> rejected into unconfirmed (never falsely confirms)
  let pollStep = 0;
  const outWrongId = await executeCodexModelSourceSwitch({
    cfg: cfgA,
    nodeId: 'n_codex_1',
    targetKind: 'hub_provider',
    targetProviderId: 'p_ds',
    targetProviderLabel: 'DeepSeek',
    targetModel: 'deepseek-chat',
    previousSource: { kind: 'official_account', model: 'gpt-5.4', generation: 4 },
    previousModel: 'gpt-5.4',
    callOpts: {
      sleep: async () => {},
      fetchImpl: async () => {
        pollStep++;
        if (pollStep === 1) return makeJsonRes(200, { ok: true, request_id: 'req_expected', status: 'pending' });
        return makeJsonRes(200, { ok: true, request_id: 'req_wrong_other', status: 'succeeded', result: { reloadState: 'reloaded', generation: 5 } });
      },
    },
    readSnapshot: async () => null,
  });
  ck('mismatched request_id on poll is rejected into unconfirmed (never falsely confirms)',
    outWrongId.status === 'unconfirmed' && getCodexSourceSwitchState(scopeA).kind === 'unconfirmed');

  // External write lock mutex blocks Codex source switch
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

// ── 6. 10-theme WCAG 2.1 contrast math & source wiring guards (CRLF-safe) ──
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
      const iconCard = pickAccessibleColor(p.accent, p.card, 3, p.text);
      const iconTonal = pickAccessibleColor(p.accent, p.tonalBg, 3, p.text);
      const checks: [string, number, number][] = [
        ['text/card', wcagContrastRatio(textCard, p.card), 4.5],
        ['sub/card', wcagContrastRatio(subCard, p.card), 4.5],
        ['accentText/card', wcagContrastRatio(accCard, p.card), 4.5],
        ['accentText/tonalBg', wcagContrastRatio(accTonal, p.tonalBg), 4.5],
        ['error/card', wcagContrastRatio(errCard, p.card), 4.5],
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
  ck('all 5 themes × light/dark (10 combos) pass WCAG 2.1 contrast (text ≥4.5:1, icons/focus ≥3:1)', allContrastOk, failures.join('; '));

  const dir = import.meta.dir;
  const read = (f: string) => readFileSync(join(dir, f), 'utf8').replace(/\r\n?/g, '\n');
  const pickerSrc = read('CodexModelSourcePicker.tsx');
  const chatSrc = read('ChatScreen.tsx');
  const infoSrc = read('ChatInfoPanel.tsx');
  const quotaSrc = read('CodexQuotaCard.tsx');
  const detailSrc = read('NodeDetailScreen.tsx');
  const modelSrc = read('NodeModelSection.tsx');
  const i18nSrc = read('i18n-chat.ts');
  const drivesJson = readFileSync(join(dir, '..', 'tests', 'drives.json'), 'utf8').replace(/\r\n?/g, '\n');

  ck('CodexModelSourcePicker includes fixed header subtitle, group note, polite live region, focus trap & Esc restore',
    pickerSrc.includes('切换会影响此节点之后的请求')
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
    && quotaSrc.includes("modelSource?.status === 'hub_provider'")
    && chatSrc.includes("case 'codexModelSource':")
    && chatSrc.includes('testID="chat-codex-quota-fallback"')
    && detailSrc.includes('<CodexModelSourceRowCard')
    && detailSrc.includes('<CodexModelSourcePicker')
    && modelSrc.includes('codexCatalogCacheKey')
    && i18nSrc.includes("'chat.info.codexModelSource'"));

  ck('tests/drives.json registers codex-model-source-6198/drive.mjs as stub',
    drivesJson.includes('"codex-model-source-6198/drive.mjs"'));
}

console.log(`\n${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);
