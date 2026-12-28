// #6174 / #6175 (PR 3B) — Grok 三入口登录 + 诚实额度 + Grok ACP 动态思考深度单测与 10 套主题色对门禁。
import { readFileSync } from 'node:fs';
import {
  chatInfoGroups,
  chatInfoRowVisual,
  formatGrokChatInfoDetail,
  shouldShowGrokChatBanner,
  type ChatInfoInput,
} from './chat-info-model';
import {
  buildGrokEffortSwitchPatch,
  buildGrokModelSwitchPatch,
  clearGrokPendingWriteGuarded,
  evaluateGrokConfigReadback,
  grokConfigScopeKey,
  grokEffortLabel,
  isGrokExplicitConfigReject,
  nextGrokWriteGen,
  resolveGrokEffortChipColors,
  resolveGrokPaletteState,
  resolveGrokPrimaryButtonColors,
  resolveGrokSecondaryButtonColors,
  setGrokPendingWriteGuarded,
} from './grok-model-palette';
import {
  buildGrokQuotaViewModel,
  extractGrokCatalogProjection,
  extractGrokQuota,
  inspectGrokQuotaDue,
  normalizeGrokBillingCycle,
  parseGrokQuotaSnapshot,
} from './grok-quota-model';
import { isGrokAcpRuntime, resolveRenderableGrokChallenge } from './grok-login-api';
import { wcagContrastRatio, pickAccessibleColor } from './codex-quota-model';
import { resolvePalette, THEME_STYLE_IDS } from './theme';
import { chatTranslations } from './i18n-chat';
import { grokLoginTranslations } from './i18n-grok-login';

let passed = 0;
let failed = 0;
const ck = (name: string, ok: boolean, detail = '') => {
  if (ok) {
    passed++;
    console.log(`PASS: ${name}`);
  } else {
    failed++;
    console.error(`FAIL: ${name}${detail ? ` — ${detail}` : ''}`);
  }
};

// ── 1. #6175 ChatInfoPanel Grok 账号行 + 横幅判定 + 第三层脱敏 ──
{
  const baseInput: ChatInfoInput = {
    alias: 'grok-agent',
    canOpenNode: true,
    hasRulesTarget: false,
    skillsCapable: false,
    secretsCapable: false,
    department: { label: '研发部', editable: true },
  };
  const labels = {
    loggedIn: chatTranslations['chat.info.grokLoginState.logged_in'][0],
    expired: chatTranslations['chat.info.grokLoginState.expired'][0],
    needsLogin: chatTranslations['chat.info.grokLoginState.needs_login'][0],
    unknown: chatTranslations['chat.info.grokLoginState.unknown'][0],
  };

  const withGrok = chatInfoGroups({
    ...baseInput,
    grokLogin: { state: 'logged_in', account: 'ali***ce@x.ai', detail: '已登录 · ali***ce@x.ai' },
  });
  ck('chatInfoGroups places grokLogin inside top rounded groupCard right after department',
    JSON.stringify(withGrok[0]?.map(r => r.key)) === JSON.stringify(['node', 'department', 'grokLogin'])
    && withGrok[0]?.[2]?.label === 'Grok 账号');

  const withoutNodeSettings = chatInfoGroups({
    ...baseInput,
    canOpenNode: false,
    grokLogin: { state: 'needs_login', account: null, detail: '未登录 · 去登录' },
  });
  ck('chatInfoGroups still exposes grokLogin standalone group when canOpenNode is false',
    JSON.stringify(withoutNodeSettings[0]?.map(r => r.key)) === JSON.stringify(['grokLogin']));

  const omitted = chatInfoGroups({ ...baseInput, grokLogin: null });
  ck('chatInfoGroups omits grokLogin completely (0 placeholder) when grokLogin is null',
    !omitted.flat().some(r => r.key === 'grokLogin'));

  const visual = chatInfoRowVisual('grokLogin');
  ck('chatInfoRowVisual(grokLogin) uses person-circle-outline + accent 28x28 badge',
    visual.icon === 'person-circle-outline' && visual.tone === 'accent');

  ck('logged_in with masked account formats as 已登录 · <account>',
    formatGrokChatInfoDetail({ state: 'logged_in', account: 'ali***ce@x.ai' }, labels) === '已登录 · ali***ce@x.ai');
  ck('logged_in without account omits separator dot',
    formatGrokChatInfoDetail({ state: 'logged_in', account: null }, labels) === '已登录');
  ck('expired formats cleanly as 已过期 · 重新登录',
    formatGrokChatInfoDetail({ state: 'expired', account: 'ali***ce@x.ai' }, labels) === '已过期 · 重新登录');
  ck('needs_login formats cleanly as 未登录 · 去登录 (hides stale account)',
    formatGrokChatInfoDetail({ state: 'needs_login', account: 'ali***ce@x.ai' }, labels) === '未登录 · 去登录');
  ck('unknown never infers expired',
    formatGrokChatInfoDetail({ state: 'unknown', account: null }, labels) === '状态未知');
  ck('3rd-layer defense masks accidental plaintext email and rejects xai-/grok_/Bearer/JWT secrets',
    formatGrokChatInfoDetail({ state: 'logged_in', account: 'alice.smith@example.com' }, labels) === '已登录 · ali***th@example.com'
    && formatGrokChatInfoDetail({ state: 'logged_in', account: 'xai-secret-token-1234' }, labels) === '已登录'
    && formatGrokChatInfoDetail({ state: 'logged_in', account: 'Bearer eyJhbGciOiJIUzI1NiJ9.payload' }, labels) === '已登录');

  ck('banner shows ONLY for capable Grok node in needs_login or expired with valid nodeId',
    shouldShowGrokChatBanner({ isGrok: true, capable: true, state: 'needs_login', account: null }, 'n_grok_1') === true
    && shouldShowGrokChatBanner({ isGrok: true, capable: true, state: 'expired', account: 'ali***ce@x.ai' }, 'n_grok_1') === true
    && shouldShowGrokChatBanner({ isGrok: true, capable: true, state: 'logged_in', account: 'ali***ce@x.ai' }, 'n_grok_1') === false
    && shouldShowGrokChatBanner({ isGrok: true, capable: true, state: 'unknown', account: null }, 'n_grok_1') === false
    && shouldShowGrokChatBanner({ isGrok: true, capable: false, state: 'needs_login', account: null }, 'n_grok_1') === false
    && shouldShowGrokChatBanner({ isGrok: false, capable: true, state: 'needs_login', account: null }, 'n_grok_1') === false
    && shouldShowGrokChatBanner({ isGrok: true, capable: true, state: 'needs_login', account: null }, '') === false);
}

// ── 2. #6174 Grok 诚实额度：百分比、金额、二者齐全、真实零、无数值 402 耗尽、空值与静默隐藏 ──
{
  const now = Date.UTC(2026, 11, 13, 12, 0, 0);
  const obs = new Date(now - 30_000).toISOString();
  const resetFuture = new Date(now + 3 * 3600_000).toISOString();

  // used_pct 28 -> remaining_pct 72
  const usedOnly = parseGrokQuotaSnapshot({
    status: 'ok',
    observed_at: obs,
    source: 'acp_billing',
    balance_exhausted: false,
    remaining_pct: null,
    used_pct: 28,
    resets_at: resetFuture,
    remaining_usd: 12.5,
    limit_usd: 20,
    detail_code: null,
  });
  const vmPctAndUsd = buildGrokQuotaViewModel(usedOnly, now, 'zh');
  ck('used_pct 28 converts once to remaining 72% with USD pair and reset time',
    !!vmPctAndUsd
    && vmPctAndUsd.display_pct === 72
    && vmPctAndUsd.remaining_pct === 72
    && vmPctAndUsd.remaining_usd === 12.5
    && vmPctAndUsd.limit_usd === 20
    && vmPctAndUsd.resetText !== null);

  // USD only without percentage (never fabricates %)
  const usdOnly = parseGrokQuotaSnapshot({
    status: 'ok',
    observed_at: obs,
    source: 'acp_billing',
    balance_exhausted: false,
    remaining_pct: null,
    used_pct: null,
    resets_at: null,
    remaining_usd: 12.5,
    limit_usd: null,
    detail_code: null,
  });
  const vmUsdOnly = buildGrokQuotaViewModel(usdOnly, now, 'zh');
  ck('USD-only snapshot preserves remaining_usd without fabricating display_pct',
    !!vmUsdOnly && vmUsdOnly.display_pct === null && vmUsdOnly.remaining_usd === 12.5 && vmUsdOnly.limit_usd === null);

  // Pure 402 exhausted without numbers (text-only state, never fabricates 0% or $0)
  const exhausted402 = parseGrokQuotaSnapshot({
    status: 'exhausted',
    observed_at: obs,
    source: 'acp_error_402',
    balance_exhausted: true,
    remaining_pct: null,
    used_pct: null,
    resets_at: null,
    remaining_usd: null,
    limit_usd: null,
    detail_code: 'http_402_balance_exhausted',
  });
  const vm402 = buildGrokQuotaViewModel(exhausted402, now, 'zh');
  ck('pure 402 balance_exhausted keeps exhausted text state with null pct/USD (no fabricated 0% / $0)',
    !!vm402
    && vm402.exhausted === true
    && vm402.display_pct === null
    && vm402.remaining_usd === null
    && vm402.resetText === null);

  // Real 0% preserved honestly
  const realZero = parseGrokQuotaSnapshot({
    status: 'exhausted',
    observed_at: obs,
    source: 'acp_billing',
    balance_exhausted: true,
    remaining_pct: 0,
    used_pct: 100,
    resets_at: null,
    remaining_usd: 0,
    limit_usd: 20,
    detail_code: null,
  });
  const vmZero = buildGrokQuotaViewModel(realZero, now, 'zh');
  ck('real 0% / $0 exhausted preserves numeric values honestly',
    !!vmZero && vmZero.exhausted === true && vmZero.display_pct === 0 && vmZero.remaining_usd === 0);

  // null / legacy / needs_login / non-Grok -> silent null
  ck('null / legacy 1.0.24 / needs_login / non-Grok silently extract to null (0 placeholder)',
    extractGrokQuota({ runtime: 'grok-build-acp', grok_quota: null }) === null
    && extractGrokQuota({ runtime: 'grok-build-acp', grok_login_state: 'needs_login', grok_quota: usedOnly }) === null
    && extractGrokQuota({ runtime: 'codex-app-server', grok_quota: usedOnly }) === null);
}

// ── 3. #6174 Grok ACP 动态模型目录与 4→3→0 思考深度状态机 ──
{
  const catalog = extractGrokCatalogProjection({
    runtime: 'grok-build-acp',
    grok_hot_config_capable: true,
    grok_models: ['grok-4.6', 'grok-4.5', 'grok-4.7-build-fast'],
    grok_model_efforts: [
      'grok-4.6=xhigh,high,medium,low',
      'grok-4.5=high,medium,low',
    ],
  });

  // 4-tier model with real readback xhigh
  const state4 = resolveGrokPaletteState({
    catalog,
    configuredModel: 'grok-4.6',
    readbackEffort: 'xhigh',
  });
  ck('grok-4.6 preserves reported 4-tier order (xhigh/high/medium/low) & marks real readback',
    JSON.stringify(state4.efforts) === JSON.stringify(['xhigh', 'high', 'medium', 'low'])
    && state4.activeEffort === 'xhigh'
    && grokEffortLabel('xhigh', 'zh') === '超高'
    && grokEffortLabel('high', 'zh') === '高'
    && grokEffortLabel('medium', 'zh') === '中'
    && grokEffortLabel('low', 'zh') === '低');

  // Unknown readback NEVER defaults to first tier
  const stateUnknown = resolveGrokPaletteState({
    catalog,
    configuredModel: 'grok-4.6',
    readbackEffort: undefined,
  });
  ck('unknown readbackEffort returns null (never default-selects first tier)',
    stateUnknown.activeEffort === null && stateUnknown.efforts.length === 4);

  // Switch 4-tier -> 3-tier: invalid xhigh is NOT inherited!
  const state3 = resolveGrokPaletteState({
    catalog,
    configuredModel: 'grok-4.5',
    readbackEffort: 'xhigh',
  });
  ck('switching 4-tier -> 3-tier recomputes to 3 tiers and drops unsupported old xhigh effort',
    JSON.stringify(state3.efforts) === JSON.stringify(['high', 'medium', 'low'])
    && state3.activeEffort === null);

  // Switch 3-tier -> 0-tier: efforts empty (entire section hidden)
  const state0 = resolveGrokPaletteState({
    catalog,
    configuredModel: 'grok-4.7-build-fast',
    readbackEffort: 'high',
  });
  ck('switching 3-tier -> 0-tier model returns empty efforts (section hidden, no stale effort)',
    state0.efforts.length === 0 && state0.activeEffort === null);

  // Local persisted cache fallback when live catalog hasn't reported yet (0ms instant open)
  const emptyLiveCatalog = extractGrokCatalogProjection({ runtime: 'grok-build-acp' });
  const stateCached = resolveGrokPaletteState({
    catalog: emptyLiveCatalog,
    cachedModels: ['grok-4.6', 'grok-4.5'],
    cachedEfforts: ['grok-4.6=xhigh,high,medium,low'],
    configuredModel: 'grok-4.6',
    readbackEffort: 'medium',
  });
  ck('persisted local cache hydrates models & efforts at 0ms when live list is empty',
    stateCached.source === 'cached'
    && stateCached.models.length === 2
    && stateCached.efforts.length === 4
    && stateCached.activeEffort === 'medium');

  // Re-selecting current model / effort returns null (0 writes); model switch NEVER attaches effort
  ck('buildGrokModelSwitchPatch skips no-op reselect and omits effort field',
    buildGrokModelSwitchPatch('grok-4.6', 'grok-4.6') === null
    && JSON.stringify(buildGrokModelSwitchPatch('grok-4.5', 'grok-4.6')) === JSON.stringify({ model: 'grok-4.5' }));
  ck('buildGrokEffortSwitchPatch skips no-op/unsupported and sends raw wire value',
    buildGrokEffortSwitchPatch('high', 'high', ['high', 'medium', 'low']) === null
    && buildGrokEffortSwitchPatch('xhigh', 'high', ['high', 'medium', 'low']) === null
    && JSON.stringify(buildGrokEffortSwitchPatch('medium', 'high', ['high', 'medium', 'low'])) === JSON.stringify({ flags: { modelReasoningEffort: 'medium' } }));

  // Readback confirmation: strict update_id + strict model_effective + targetModel for effort (#88273 Blocker 1 & 2)
  ck('evaluateGrokConfigReadback strictly matches update_id and ignores wrong-id applied/failed',
    evaluateGrokConfigReadback({
      expectedModel: 'grok-4.5',
      baseRevision: 4,
      updateId: 'upd_new',
      after: {
        node_id: 'n1',
        config_revision: 5,
        model: 'grok-4.5',
        model_effective: 'grok-4.5',
        config_update_capable: true,
        last_update: { update_id: 'upd_old', status: 'failed', error: 'stale_error' },
      },
    }).kind === 'unconfirmed'
    && evaluateGrokConfigReadback({
      expectedModel: 'grok-4.5',
      baseRevision: 4,
      updateId: 'upd_new',
      after: {
        node_id: 'n1',
        config_revision: 5,
        model: 'grok-4.5',
        model_effective: 'grok-4.5',
        config_update_capable: true,
        last_update: { update_id: 'upd_other', status: 'applied' },
      },
    }).kind === 'unconfirmed'
    && evaluateGrokConfigReadback({
      expectedModel: 'grok-4.5',
      baseRevision: 4,
      updateId: 'upd_new',
      after: {
        node_id: 'n1',
        config_revision: 5,
        model: 'grok-4.5',
        model_effective: 'grok-4.6',
        config_update_capable: true,
        last_update: { update_id: 'upd_new', status: 'applied' },
      },
    }).kind === 'unconfirmed'
    && evaluateGrokConfigReadback({
      expectedModel: 'grok-4.5',
      baseRevision: 4,
      updateId: 'upd_new',
      after: {
        node_id: 'n1',
        config_revision: 5,
        model: 'grok-4.5',
        model_effective: null,
        config_update_capable: true,
        last_update: { update_id: 'upd_new', status: 'applied' },
      },
    }).kind === 'unconfirmed'
    && evaluateGrokConfigReadback({
      expectedModel: 'grok-4.5',
      baseRevision: 4,
      updateId: 'upd_new',
      after: {
        node_id: 'n1',
        config_revision: 5,
        model: 'grok-4.5',
        model_effective: 'grok-4.5',
        config_update_capable: true,
        last_update: { update_id: 'upd_new', status: 'applied' },
      },
    }).kind === 'confirmed'
    && evaluateGrokConfigReadback({
      expectedModel: 'grok-4.5',
      baseRevision: 4,
      updateId: 'upd_new',
      after: {
        node_id: 'n1',
        config_revision: 4,
        model: 'grok-4.6',
        model_effective: 'grok-4.6',
        config_update_capable: true,
        last_update: { update_id: 'upd_new', status: 'rejected', error: 'model_not_allowed' },
      },
    }).kind === 'rejected');

  ck('evaluateGrokConfigReadback for effort requires matching targetModel and ignores stale baseUpdateId when updateId is null',
    evaluateGrokConfigReadback({
      expectedEffort: 'medium',
      targetModel: 'grok-4.5',
      baseRevision: 4,
      updateId: 'upd_eff_1',
      after: {
        node_id: 'n1',
        config_revision: 5,
        model: 'grok-4.6',
        model_effective: 'grok-4.6',
        flags: { modelReasoningEffort: 'medium' },
        config_update_capable: true,
        last_update: { update_id: 'upd_eff_1', status: 'applied' },
      },
    }).kind === 'unconfirmed'
    && evaluateGrokConfigReadback({
      expectedEffort: 'medium',
      targetModel: 'grok-4.5',
      baseRevision: 4,
      updateId: 'upd_eff_1',
      after: {
        node_id: 'n1',
        config_revision: 5,
        model: 'grok-4.5',
        model_effective: 'grok-4.5',
        flags: { modelReasoningEffort: 'medium' },
        config_update_capable: true,
        last_update: { update_id: 'upd_eff_1', status: 'applied' },
      },
    }).kind === 'confirmed'
    && evaluateGrokConfigReadback({
      expectedEffort: 'medium',
      targetModel: 'grok-4.5',
      baseRevision: 4,
      baseUpdateId: 'upd_prev',
      updateId: null,
      after: {
        node_id: 'n1',
        config_revision: 4,
        model: 'grok-4.5',
        model_effective: 'grok-4.5',
        flags: { modelReasoningEffort: 'high' },
        config_update_capable: true,
        last_update: { update_id: 'upd_prev', status: 'failed', error: 'old_err' },
      },
    }).kind === 'unconfirmed'
    && evaluateGrokConfigReadback({
      expectedEffort: 'medium',
      targetModel: 'grok-4.5',
      baseRevision: 4,
      baseUpdateId: 'upd_prev',
      updateId: null,
      after: {
        node_id: 'n1',
        config_revision: 5,
        model: 'grok-4.5',
        model_effective: 'grok-4.5',
        flags: { modelReasoningEffort: 'medium' },
        config_update_capable: true,
        last_update: { update_id: 'upd_unknown_new', status: 'applied' },
      },
    }).kind === 'confirmed');

  ck('evaluateGrokConfigReadback (#88328): effort rejects missing model_effective (no fallback to model) and null-updateId ignores unattributable failed/rejected updates',
    // #88328 item 1b: effort targetModel MUST NOT fall back to configured `model` when `model_effective` is missing!
    evaluateGrokConfigReadback({
      expectedEffort: 'medium',
      targetModel: 'grok-4.5',
      baseRevision: 4,
      updateId: 'upd_eff_no_eff',
      after: {
        node_id: 'n1',
        config_revision: 5,
        model: 'grok-4.5',
        model_effective: null,
        flags: { modelReasoningEffort: 'medium' },
        config_update_capable: true,
        last_update: { update_id: 'upd_eff_no_eff', status: 'applied' },
      },
    }).kind === 'unconfirmed'
    // #88328 item 1a: updateId=null (submit timeout), baseline rev=10 / baseUpdateId=A;
    // unrelated update B fails with rev=11 and different model -> MUST stay unconfirmed!
    && evaluateGrokConfigReadback({
      expectedModel: 'grok-4.6',
      baseRevision: 10,
      baseUpdateId: 'upd_A',
      updateId: null,
      after: {
        node_id: 'n1',
        config_revision: 11,
        model: 'grok-4.5',
        model_effective: 'grok-4.5',
        config_update_capable: true,
        last_update: { update_id: 'upd_B', status: 'failed', error: 'other_failure', requested_model: 'grok-4.5' } as any,
      },
    }).kind === 'unconfirmed'
    // Same target name on update B STILL cannot prove ownership without our update_id -> MUST stay unconfirmed!
    && evaluateGrokConfigReadback({
      expectedModel: 'grok-4.6',
      baseRevision: 10,
      baseUpdateId: 'upd_A',
      updateId: null,
      after: {
        node_id: 'n1',
        config_revision: 11,
        model: 'grok-4.5',
        model_effective: 'grok-4.5',
        config_update_capable: true,
        last_update: { update_id: 'upd_B', status: 'failed', error: 'other_failure', requested_model: 'grok-4.6' } as any,
      },
    }).kind === 'unconfirmed'
    // Effort timeout with unrelated failed update B -> MUST stay unconfirmed!
    && evaluateGrokConfigReadback({
      expectedEffort: 'high',
      targetModel: 'grok-4.6',
      baseRevision: 10,
      baseUpdateId: 'upd_A',
      updateId: null,
      after: {
        node_id: 'n1',
        config_revision: 11,
        model: 'grok-4.6',
        model_effective: 'grok-4.6',
        flags: { modelReasoningEffort: 'xhigh' },
        config_update_capable: true,
        last_update: { update_id: 'upd_B', status: 'rejected', error: 'other_reject' },
      },
    }).kind === 'unconfirmed');

  // #88328 item 2: conditional write-lock update by (scopeKey, writeGen) prevents late refresh A from clearing newer lock B
  {
    const scopeA = grokConfigScopeKey({ serverUrl: 'https://a.hub', profileId: 'p1', networkId: 'net1' }, 'n1', 'grok');
    const scopeOther = grokConfigScopeKey({ serverUrl: 'https://b.hub', profileId: 'p1', networkId: 'net1' }, 'n1', 'grok');
    const genA = nextGrokWriteGen();
    const genB = nextGrokWriteGen();
    const lockA = {
      writeGen: genA, scopeKey: scopeA, nodeId: 'n1', expectedModel: 'grok-4.5',
      baseRevision: 10, baseUpdateId: 'u10', updateId: null, label: 'grok-4.5', hot: true, submittedAtMs: 1000,
    };
    const lockB = {
      writeGen: genB, scopeKey: scopeA, nodeId: 'n1', expectedModel: 'grok-4.6',
      baseRevision: 11, baseUpdateId: 'u11', updateId: null, label: 'grok-4.6', hot: true, submittedAtMs: 2000,
    };
    let state = setGrokPendingWriteGuarded(null, lockA, scopeA);
    state = setGrokPendingWriteGuarded(state, lockB, scopeA);
    const afterLateAClear = clearGrokPendingWriteGuarded(state, scopeA, genA);
    const afterLateASet = setGrokPendingWriteGuarded(afterLateAClear, lockA, scopeA);
    const afterWrongScopeClear = clearGrokPendingWriteGuarded(afterLateASet, scopeOther, genB);
    const afterMatchingBClear = clearGrokPendingWriteGuarded(afterWrongScopeClear, scopeA, genB);
    ck('#88328 item 2: late write A refresh cannot clear or overwrite newer lock B; only matching (scopeKey, writeGen) unlocks',
      afterLateAClear?.writeGen === genB
      && afterLateASet?.writeGen === genB
      && afterWrongScopeClear?.writeGen === genB
      && afterMatchingBClear === null);
  }

  // #88329 item 1: render-time challenge gate blocks wrong scope, expired wall-clock, or evicted cache (0 stale flash)
  {
    const now0 = 1_765_000_000_000;
    const ch = {
      loginId: 'gl_1',
      userCode: 'ABCD-EFGH',
      verificationUrl: 'https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH',
      expiresAt: now0 + 60_000,
    };
    const awaitingA = { kind: 'awaiting', scopeKey: 'hubA|n1', loginId: 'gl_1', challenge: ch };
    const cachedA = { loginId: 'gl_1', challenge: ch };
    ck('#88329 item 1: resolveRenderableGrokChallenge blocks wrong scope, expired wall clock, missing/mismatched cache & bad URL',
      resolveRenderableGrokChallenge(awaitingA, 'hubA|n1', cachedA, now0) !== null
      && resolveRenderableGrokChallenge(awaitingA, 'hubB|n1', cachedA, now0) === null
      && resolveRenderableGrokChallenge(awaitingA, 'hubA|n1', null, now0) === null
      && resolveRenderableGrokChallenge(awaitingA, 'hubA|n1', { loginId: 'gl_2', challenge: ch }, now0) === null
      && resolveRenderableGrokChallenge(awaitingA, 'hubA|n1', cachedA, now0 + 60_001) === null
      && resolveRenderableGrokChallenge(
        { ...awaitingA, challenge: { ...ch, verificationUrl: 'https://evil.example/oauth' } },
        'hubA|n1',
        cachedA,
        now0,
      ) === null);
  }

  ck('isGrokExplicitConfigReject separates explicit 4xx/conflict rejects from uncertain timeout/5xx',
    !isGrokExplicitConfigReject({ ok: false, uncertain: true, error: 'timeout' })
    && !isGrokExplicitConfigReject({ ok: false, status: 503, error: 'HTTP 503' })
    && !isGrokExplicitConfigReject({ ok: false, status: 408, error: 'HTTP 408' })
    && isGrokExplicitConfigReject({ ok: false, conflict: true, error: 'revision conflict' })
    && isGrokExplicitConfigReject({ ok: false, status: 422, error: 'invalid_effort' })
    && isGrokExplicitConfigReject({ ok: false, error: 'model_not_allowed' }));

  ck('grokConfigScopeKey isolates identical alias across Hub / account / network / node_id',
    grokConfigScopeKey({ serverUrl: 'https://a.hub', profileId: 'p1', networkId: 'net1' }, 'n1', 'grok')
    !== grokConfigScopeKey({ serverUrl: 'https://a.hub', profileId: 'p1', networkId: 'net2' }, 'n2', 'grok')
    && grokConfigScopeKey({ serverUrl: 'https://a.hub', profileId: 'p1', networkId: 'net1' }, 'n1', 'grok')
    !== grokConfigScopeKey({ serverUrl: 'https://b.hub', profileId: 'p1', networkId: 'net1' }, 'n1', 'grok'));

  // #6182: Grok weekly / monthly billing cycle quota formatting + honesty + grok-sdk runtime
  ck('normalizeGrokBillingCycle accepts weekly/monthly/USAGE_PERIOD_TYPE_* and fail-closes unknown',
    normalizeGrokBillingCycle('weekly') === 'weekly'
    && normalizeGrokBillingCycle('USAGE_PERIOD_TYPE_WEEKLY') === 'weekly'
    && normalizeGrokBillingCycle('MONTHLY') === 'monthly'
    && normalizeGrokBillingCycle('USAGE_PERIOD_TYPE_MONTHLY') === 'monthly'
    && normalizeGrokBillingCycle('yearly') === null
    && normalizeGrokBillingCycle(null) === null
    && isGrokAcpRuntime('grok-sdk'));

  const now6182 = Date.parse('2026-12-13T16:00:00Z');
  const weeklyParsed = parseGrokQuotaSnapshot({
    status: 'ok',
    observed_at: '2026-12-13T15:55:00Z',
    source: 'acp_billing',
    balance_exhausted: false,
    billing_cycle: 'weekly',
    used_pct: 26,
    remaining_pct: 74,
    resets_at: '2026-12-18T16:51:53.865Z',
    remaining_usd: null,
    limit_usd: null,
    detail_code: null,
  });
  const weeklyView = buildGrokQuotaViewModel(weeklyParsed, now6182, 'zh');
  const weeklyViewEn = buildGrokQuotaViewModel(weeklyParsed, now6182, 'en');
  ck('#6182 weekly quota formats 周 74% / 周额度剩余 74% + reset time (zh & en)',
    !!weeklyView && !!weeklyViewEn
    && weeklyView.billing_cycle === 'weekly'
    && weeklyView.headerText === '周 74%'
    && weeklyView.panelSummary === '周额度剩余 74%'
    && !!weeklyView.resetText && weeklyView.resetText.includes('重置')
    && weeklyViewEn.headerText === 'Wk 74%'
    && weeklyViewEn.panelSummary === 'Weekly 74% left');

  const monthlyParsed = parseGrokQuotaSnapshot({
    status: 'ok',
    observed_at: '2026-12-13T15:55:00Z',
    source: 'acp_billing',
    balance_exhausted: false,
    billing_cycle: 'monthly',
    used_pct: 38,
    remaining_pct: 62,
    resets_at: '2027-01-01T00:00:00Z',
    remaining_usd: null,
    limit_usd: null,
    detail_code: null,
  });
  const monthlyView = buildGrokQuotaViewModel(monthlyParsed, now6182, 'zh');
  ck('#6182 monthly quota formats 月 62% / 月额度剩余 62% + reset time',
    !!monthlyView
    && monthlyView.billing_cycle === 'monthly'
    && monthlyView.headerText === '月 62%'
    && monthlyView.panelSummary === '月额度剩余 62%'
    && !!monthlyView.resetText);

  const realZeroParsed = parseGrokQuotaSnapshot({
    status: 'exhausted',
    observed_at: '2026-12-13T15:55:00Z',
    source: 'acp_billing',
    balance_exhausted: true,
    billing_cycle: 'weekly',
    used_pct: 100,
    remaining_pct: 0,
    resets_at: '2026-12-18T16:51:53.865Z',
    remaining_usd: null,
    limit_usd: null,
    detail_code: null,
  });
  const realZeroView = buildGrokQuotaViewModel(realZeroParsed, now6182, 'zh');
  const usdOnlyParsed = parseGrokQuotaSnapshot({
    status: 'ok',
    observed_at: '2026-12-13T15:55:00Z',
    source: 'acp_billing',
    balance_exhausted: false,
    remaining_pct: null,
    used_pct: null,
    resets_at: null,
    remaining_usd: 15.7,
    limit_usd: 20,
    detail_code: null,
  });
  const usdOnlyView = buildGrokQuotaViewModel(usdOnlyParsed, now6182, 'zh');
  const expiredView = buildGrokQuotaViewModel(weeklyParsed, Date.parse('2026-12-19T00:00:00Z'), 'zh');
  const expiredDue = inspectGrokQuotaDue(weeklyParsed, Date.parse('2026-12-19T00:00:00Z'));
  const needsLoginSuppressed = extractGrokQuota({
    runtime: 'grok-build-acp',
    grok_login_state: 'needs_login',
    grok_quota: {
      status: 'ok',
      observed_at: '2026-12-13T15:55:00Z',
      source: 'acp_billing',
      balance_exhausted: false,
      billing_cycle: 'weekly',
      remaining_pct: 74,
      used_pct: 26,
      resets_at: null,
      remaining_usd: null,
      limit_usd: null,
      detail_code: null,
    },
  });
  ck('#6182 edge cases: real 0%, pure USD, expired reset withdraws stale value, needs_login suppresses quota',
    !!realZeroView && realZeroView.exhausted && realZeroView.headerText === '周 0%'
    && !!usdOnlyView && usdOnlyView.headerText === '剩余 $15.70' && usdOnlyView.display_pct === null
    && expiredView === null && expiredDue.needsRefresh === true
    && needsLoginSuppressed === null);
}

// ── 4. 10 套主题实际控件色对 WCAG 2.1 门禁（5 styles × light/dark × 默认/悬停/按下/聚焦，含未选档位与主按钮按下态）──
{
  let allContrastOk = true;
  const failures: string[] = [];
  for (const style of THEME_STYLE_IDS) {
    for (const mode of ['light', 'dark'] as const) {
      const p = resolvePalette(mode, style);
      const textOnCard = pickAccessibleColor(p.text, p.card, 4.5, p.text);
      const subOnCard = pickAccessibleColor(p.textSecondary, p.card, 4.5, p.text);
      const refreshFgOnCard = pickAccessibleColor(p.accent, p.card, 4.5, p.text);
      const barOnSubtle = pickAccessibleColor(p.accent, p.subtleFill, 3, p.text);
      const ringOnCard = pickAccessibleColor(p.accent, p.card, 3, p.text);
      const ringOnBg = pickAccessibleColor(p.accent, p.bg, 3, p.text);

      const checks: Array<[string, number, number]> = [
        ['text/card', wcagContrastRatio(textOnCard, p.card), 4.5],
        ['sub/card', wcagContrastRatio(subOnCard, p.card), 4.5],
        ['refreshFg/card', wcagContrastRatio(refreshFgOnCard, p.card), 4.5],
        ['bar/subtleFill', wcagContrastRatio(barOnSubtle, p.subtleFill), 3.0],
        ['ring/card', wcagContrastRatio(ringOnCard, p.card), 3.0],
        ['ring/bg', wcagContrastRatio(ringOnBg, p.bg), 3.0],
      ];

      // Real production primary button resolver (default / hovered / pressed — ZERO opacity drop!)
      for (const st of ['default', 'hovered', 'pressed'] as const) {
        const pri = resolveGrokPrimaryButtonColors(p, mode, st);
        checks.push([`primaryBtn(${st})`, wcagContrastRatio(pri.fg, pri.bg), 4.5]);
        const secSubtle = resolveGrokSecondaryButtonColors(p, st, 'subtle');
        checks.push([`secSubtleBtn(${st})`, wcagContrastRatio(secSubtle.fg, secSubtle.bg), 4.5]);
        const secCard = resolveGrokSecondaryButtonColors(p, st, 'card');
        checks.push([`secCardBtn(${st})`, wcagContrastRatio(secCard.fg, secCard.bg), 4.5]);
        const closeBg = st === 'pressed' ? p.groupedRowPressed : st === 'hovered' ? p.rowHover : p.card;
        const closeIcon = pickAccessibleColor(p.textSecondary, closeBg, 3, p.text);
        checks.push([`closeIcon(${st})`, wcagContrastRatio(closeIcon, closeBg), 3.0]);
      }

      // Real production effort chip resolver (active & unselected × default / hovered / pressed / focused)
      for (const active of [false, true]) {
        for (const [stLabel, hovered, pressed, focused] of [
          ['default', false, false, false],
          ['hover', true, false, false],
          ['pressed', false, true, false],
          ['focused', false, false, true],
        ] as const) {
          const chip = resolveGrokEffortChipColors(p, { active, hovered, pressed, focused });
          const tag = `effort(${active ? 'active' : 'inactive'}/${stLabel})`;
          checks.push([`${tag}/text`, wcagContrastRatio(chip.fg, chip.bg), 4.5]);
          if (focused) {
            checks.push([`${tag}/2pxFocusRingOnCard`, wcagContrastRatio(chip.border, p.card), 3.0]);
          } else if (active) {
            checks.push([`${tag}/activeBorderOnBg`, wcagContrastRatio(chip.border, chip.bg), 3.0]);
          }
        }
      }

      for (const [label, ratio, min] of checks) {
        if (ratio < min - 0.05) {
          allContrastOk = false;
          failures.push(`${style}/${mode} ${label}=${ratio.toFixed(2)}<${min}`);
        }
      }
    }
  }
  ck('all 5 theme styles × light/dark (10 combos) real button/chip/focus resolvers pass default/hover/pressed/focused WCAG AA (≥4.5 text, ≥3 icon/bar/2px ring)',
    allContrastOk, failures.join('; '));
}

// ── 5. 源码接线与 R1 阻断回归守护 ──
{
  const chatSrc = readFileSync(new URL('./ChatScreen.tsx', import.meta.url), 'utf8');
  const infoSrc = readFileSync(new URL('./ChatInfoPanel.tsx', import.meta.url), 'utf8');
  const detailSrc = readFileSync(new URL('./NodeDetailScreen.tsx', import.meta.url), 'utf8');
  const paletteSrc = readFileSync(new URL('./ComposerModelPalette.tsx', import.meta.url), 'utf8');
  const loginCardSrc = readFileSync(new URL('./GrokLoginCard.tsx', import.meta.url), 'utf8');

  ck('ChatScreen wires chat-level grokPendingWrite, scope-keyed grokNodeInfo + grokReqGenRef, and keeps ChatInfoPanel mounted for focus return',
    chatSrc.includes('<GrokLoginModal')
    && chatSrc.includes('useGrokQuotaLiveView(grokQuota, agyQuota, codexQuota, quotaLang, refreshGrokQuota)')
    && chatSrc.includes('chatUsageQuota(codexView, grokView,')
    && chatSrc.includes('else setGrokQuotaAutoExpand(true)')
    && chatSrc.includes('testID="chat-grok-login-banner"')
    && chatSrc.includes("case 'grokLogin':")
    && chatSrc.includes('grokPendingWrite={activeGrokPendingWrite}')
    && chatSrc.includes('grokReqGenRef')
    && chatSrc.includes('grokConfigScopeKey')
    && !/case 'grokLogin':[\s\S]{0,120}setInfoOpen\(false\)/.test(chatSrc));

  ck('ChatInfoPanel renders GrokQuotaCard above TokenUsageCard with middle ellipsis for grokLogin',
    infoSrc.includes('<GrokQuotaCard')
    && infoSrc.indexOf('<GrokQuotaCard') < infoSrc.indexOf('<TokenUsageCard')
    && infoSrc.includes("row.key === 'grokLogin' ? 'middle'"));

  ck('NodeDetailScreen renders GrokLoginCard & GrokQuotaCard on both full and readOnly (nodeInfo) views with returnFocusSelector',
    detailSrc.includes('<GrokLoginCard')
    && detailSrc.includes('<GrokQuotaCard')
    && detailSrc.includes('const canGrokLogin = grokProjection.isGrok && grokProjection.capable && !!effectiveNodeId;')
    && detailSrc.includes('returnFocusSelector=\'[data-testid="node-overview-grok-login-action"]\'')
    && !/canGrokLogin\s*=.*!readOnly/.test(detailSrc));

  ck('GrokLoginModal uses mobile bottom sheet (radius.sheet) + desktop 400px modal + >=44x44 header close + render gate + zero opacity pressed drops',
    loginCardSrc.includes('sanitizeGrokVerificationUrl(challenge.verificationUrl, challenge.userCode)')
    && loginCardSrc.includes("kind: 'confirm_switch'")
    && loginCardSrc.includes('testID="grok-login-unconfirmed"')
    && loginCardSrc.includes('testID="grok-login-header-close"')
    && loginCardSrc.includes('borderTopLeftRadius: radius.sheet')
    && loginCardSrc.includes('openGenRef')
    && loginCardSrc.includes('resolveRenderableGrokChallenge')
    && loginCardSrc.includes('resolveGrokPrimaryButtonColors')
    && !/\bopacity\s*:/.test(loginCardSrc)
    && loginCardSrc.includes('returnFocusSelector')
    && !loginCardSrc.includes("from './DialogFrame'"));

  ck('ComposerModelPalette delegates Grok unconfirmed lock via guarded (scopeKey, writeGen) callbacks and uses resolveGrokEffortChipColors',
    paletteSrc.includes('resolveGrokPaletteState')
    && paletteSrc.includes('isGrokExplicitConfigReject')
    && paletteSrc.includes('grokPendingWrite?: GrokPendingConfigWrite | null')
    && paletteSrc.includes('onGrokPendingWriteSet')
    && paletteSrc.includes('onGrokPendingWriteClear')
    && paletteSrc.includes('resolveGrokEffortChipColors')
    && paletteSrc.includes('testID="model-palette-grok-list"')
    && paletteSrc.includes('testID="model-palette-grok-effort"')
    && paletteSrc.includes('grokPalette.efforts.length > 0'));

  const requiredChatKeys = [
    'chat.info.grokLogin',
    'chat.info.grokLoginState.logged_in',
    'chat.info.grokLoginState.expired',
    'chat.info.grokLoginState.needs_login',
    'chat.info.grokLoginState.unknown',
    'chat.grokBanner.expired',
    'chat.grokBanner.needsLogin',
    'chat.grokBanner.login',
    'chat.grokBanner.relogin',
    'grok.quota.title',
    'grok.quota.weeklyShort',
    'grok.quota.monthlyShort',
    'grok.quota.weeklyRemainingPct',
    'grok.quota.monthlyRemainingPct',
    'grok.quota.exhausted',
    'chat.modelPicker.grokSearch',
    'chat.modelPicker.grokEffortTitle',
  ] as const;
  const allChatI18n = requiredChatKeys.every(k => {
    const pair = (chatTranslations as Record<string, readonly [string, string]>)[k];
    return Array.isArray(pair) && pair[0].trim().length > 0 && pair[1].trim().length > 0;
  });
  const allLoginI18n = Object.values(grokLoginTranslations).every(
    pair => Array.isArray(pair) && pair[0].trim().length > 0 && pair[1].trim().length > 0,
  );
  ck('all Grok UI i18n keys exist with non-empty zh and en copy', allChatI18n && allLoginI18n);
}

console.log(`\ngrok-ui-6174-6175: ${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);
