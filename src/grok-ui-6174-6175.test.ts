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
  buildGrokQuotaViewModel,
  extractGrokCatalogProjection,
  extractGrokQuota,
  parseGrokQuotaSnapshot,
} from './grok-quota-model';
import {
  buildGrokEffortSwitchPatch,
  buildGrokModelSwitchPatch,
  evaluateGrokConfigReadback,
  grokEffortLabel,
  resolveGrokPaletteState,
} from './grok-model-palette';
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

  // Readback confirmation: confirmed / rejected / unconfirmed
  ck('evaluateGrokConfigReadback accurately distinguishes confirmed, rejected, and unconfirmed',
    evaluateGrokConfigReadback({
      expectedEffort: 'medium',
      baseRevision: 4,
      after: { node_id: 'n1', config_revision: 5, model: 'grok-4.5', flags: { modelReasoningEffort: 'medium' }, config_update_capable: true },
    }).kind === 'confirmed'
    && evaluateGrokConfigReadback({
      expectedEffort: 'medium',
      baseRevision: 4,
      after: { node_id: 'n1', config_revision: 4, model: 'grok-4.5', flags: { modelReasoningEffort: 'high' }, config_update_capable: true, last_update: { status: 'rejected', error: 'unsupported_effort' } },
    }).kind === 'rejected'
    && evaluateGrokConfigReadback({
      expectedEffort: 'medium',
      baseRevision: 4,
      after: { node_id: 'n1', config_revision: 4, model: 'grok-4.5', flags: { modelReasoningEffort: 'high' }, config_update_capable: true },
    }).kind === 'unconfirmed');
}

// ── 4. 10 套主题实际合成色对 WCAG 2.1 门禁（5 styles × light/dark）──
{
  let allContrastOk = true;
  const failures: string[] = [];
  for (const style of THEME_STYLE_IDS) {
    for (const mode of ['light', 'dark'] as const) {
      const p = resolvePalette(mode, style);
      const textOnCard = pickAccessibleColor(p.text, p.card, 4.5, p.text);
      const subOnCard = pickAccessibleColor(p.textSecondary, p.card, 4.5, p.text);
      const textOnSubtle = pickAccessibleColor(p.text, p.subtleFill, 4.5, p.text);
      const btnFgOnAccent = pickAccessibleColor(p.onAccent, p.accent, 4.5, p.text);
      const chipFgOnTonal = pickAccessibleColor(p.accent, p.tonalBg, 4.5, p.text);
      const iconOnTonal = pickAccessibleColor(p.accent, p.tonalBg, 3, p.text);
      const barOnSubtle = pickAccessibleColor(p.accent, p.subtleFill, 3, p.text);
      const ringOnCard = pickAccessibleColor(p.accent, p.card, 3, p.text);

      const checks: Array<[string, number, number]> = [
        ['text/card', wcagContrastRatio(textOnCard, p.card), 4.5],
        ['sub/card', wcagContrastRatio(subOnCard, p.card), 4.5],
        ['text/subtleFill', wcagContrastRatio(textOnSubtle, p.subtleFill), 4.5],
        ['btnFg/accent', wcagContrastRatio(btnFgOnAccent, p.accent), 4.5],
        ['chipFg/tonalBg', wcagContrastRatio(chipFgOnTonal, p.tonalBg), 4.5],
        ['icon/tonalBg', wcagContrastRatio(iconOnTonal, p.tonalBg), 3.0],
        ['bar/subtleFill', wcagContrastRatio(barOnSubtle, p.subtleFill), 3.0],
        ['ring/card', wcagContrastRatio(ringOnCard, p.card), 3.0],
      ];
      for (const [label, ratio, min] of checks) {
        if (ratio < min - 0.05) {
          allContrastOk = false;
          failures.push(`${style}/${mode} ${label}=${ratio.toFixed(2)}<${min}`);
        }
      }
    }
  }
  ck('all 5 theme styles × light/dark (10 combos) pass WCAG 2.1 text ≥4.5:1 & icon/bar/ring ≥3:1',
    allContrastOk, failures.join('; '));
}

// ── 5. 源码接线与 i18n 完整性守护 ──
{
  const chatSrc = readFileSync(new URL('./ChatScreen.tsx', import.meta.url), 'utf8');
  const infoSrc = readFileSync(new URL('./ChatInfoPanel.tsx', import.meta.url), 'utf8');
  const detailSrc = readFileSync(new URL('./NodeDetailScreen.tsx', import.meta.url), 'utf8');
  const paletteSrc = readFileSync(new URL('./ComposerModelPalette.tsx', import.meta.url), 'utf8');
  const loginCardSrc = readFileSync(new URL('./GrokLoginCard.tsx', import.meta.url), 'utf8');

  ck('ChatScreen wires GrokLoginModal, GrokQuotaBadge, grokBanner, grokLogin row, and post-login refresh',
    chatSrc.includes('<GrokLoginModal')
    && chatSrc.includes('<GrokQuotaBadge')
    && chatSrc.includes('testID="chat-grok-login-banner"')
    && chatSrc.includes("case 'grokLogin':")
    && chatSrc.includes('grokLoginOpen || agyLoginOpen || codexLoginOpen || searchOpen'));

  ck('ChatInfoPanel renders GrokQuotaCard above TokenUsageCard with middle ellipsis for grokLogin',
    infoSrc.includes('<GrokQuotaCard')
    && infoSrc.indexOf('<GrokQuotaCard') < infoSrc.indexOf('<TokenUsageCard')
    && infoSrc.includes("row.key === 'grokLogin' ? 'middle'"));

  ck('NodeDetailScreen renders GrokLoginCard & GrokQuotaCard on both full and readOnly (nodeInfo) views (no !readOnly guard)',
    detailSrc.includes('<GrokLoginCard')
    && detailSrc.includes('<GrokQuotaCard')
    && detailSrc.includes('const canGrokLogin = grokProjection.isGrok && grokProjection.capable && !!effectiveNodeId;')
    && !/canGrokLogin\s*=.*!readOnly/.test(detailSrc));

  ck('GrokLoginModal guards click-time URL allowlist, logged-in confirm_switch, and explicit-only cancel',
    loginCardSrc.includes('sanitizeGrokVerificationUrl(challenge.verificationUrl, challenge.userCode)')
    && loginCardSrc.includes("kind: 'confirm_switch'")
    && loginCardSrc.includes('testID="grok-login-unconfirmed"')
    && loginCardSrc.includes('activeGrokChallenges'));

  ck('ComposerModelPalette wires Grok ACP dynamic models, 4->3->0 efforts, and persistent local cache',
    paletteSrc.includes('resolveGrokPaletteState')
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
