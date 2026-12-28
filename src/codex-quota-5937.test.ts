// @ts-nocheck -- repository test scripts run directly under Bun.
// #5937 PR 3 — Codex 5h/周额度卡片（CodexQuotaCard）+ 桌面用量入口中的剩余额度
// 覆盖设计师规格 #88199 全部 5 条 DoD 与 Hub 契约 #88216：
//   DoD #1: 双端收起/展开、双窗/单窗、套餐/Credits 缺省、390 零顶栏胶囊、1280 至多一颗、#6165 同基线对齐
//   DoD #2: used 28/59 → remaining 72/41、真实 0%/100%、坏窗丢弃、缺重置时间、跨日/倒计时、到点撤读数触发刷新、反转/混窗变异必败
//   DoD #3: 非 Codex / 旧版 / API Key / 未登录 / 全无效 / 切账号乱序零误显，AGY 与上下文/用量独立正常
//   DoD #4: 按钮热区 ≥44×44 不叠、无嵌套按钮、Tab/Enter/Space/aria-expanded/Esc 回原入口、读屏不逐分钟打断
//   DoD #5: 5 套主题 × 浅深 10 组 WCAG 2.1 实测（文 ≥4.5:1，徽章/箭头/2px焦点环/条填充 ≥3:1，不足回退 text）
// run: bun src/codex-quota-5937.test.ts
import { chatUsageQuota } from './chat-context-popover-model';
import { resolveChatHeaderLayout } from './chat-header-layout';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CODEX_FIVE_HOUR_MINUTES,
  CODEX_WEEKLY_MINUTES,
  buildCodexQuotaViewModel,
  extractCodexQuota,
  formatCodexCreditsValue,
  formatCodexFiveHourReset,
  formatCodexPlanLabel,
  formatCodexWeeklyReset,
  inspectCodexQuotaDue,
  isCodexWindowExpired,
  parseCodexCredits,
  parseCodexQuotaSnapshot,
  pickAccessibleColor,
  pickFresherCodexQuota,
  wcagContrastRatio,
} from './codex-quota-model';
import { radius, resolvePalette, spacing, THEME_STYLE_IDS } from './theme';
import { chatTranslations } from './i18n-chat';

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

const NOW = Date.parse('2026-12-13T10:00:00Z');
const RESET_5H = '2026-12-13T12:14:00Z'; // exactly 2h 14m after NOW
const RESET_WEEKLY = '2026-12-16T01:30:00Z'; // 3 days later (cross-day)

const FULL_FIXTURE = {
  status: 'ok' as const,
  observed_at: '2026-12-13T09:58:00Z',
  source: 'app_server_read' as const,
  limit_id: 'codex',
  limit_name: 'Codex',
  plan_type: 'plus',
  primary: {
    used_pct: 28,
    remaining_pct: 72,
    window_minutes: CODEX_FIVE_HOUR_MINUTES,
    resets_at: RESET_5H,
  },
  secondary: {
    used_pct: 59,
    remaining_pct: 41,
    window_minutes: CODEX_WEEKLY_MINUTES,
    resets_at: RESET_WEEKLY,
  },
  credits: {
    has_credits: true,
    unlimited: false,
    balance: '12.5',
  },
  ordinary_usage_allowed: true,
  five_hour_remaining_pct: 72,
  five_hour_used_pct: 28,
  five_hour_reset_at: RESET_5H,
  weekly_remaining_pct: 41,
  weekly_used_pct: 59,
  weekly_reset_at: RESET_WEEKLY,
};

// ── 1. DoD #2: used 28/59 → remaining 72/41, real 0%/100%, bad window, missing reset, due refresh, mutation guards ──
{
  const parsed = parseCodexQuotaSnapshot(FULL_FIXTURE);
  const vm = buildCodexQuotaViewModel(parsed, NOW, 'zh');
  ck('used 28/59 converts cleanly to remaining 72/41 with exact panel/header summaries',
    parsed !== null
    && parsed.fiveHour?.remaining_pct === 72
    && parsed.fiveHour?.display_pct === 72
    && parsed.fiveHour?.exhausted === false
    && parsed.weekly?.remaining_pct === 41
    && parsed.weekly?.display_pct === 41
    && parsed.plan_label === 'Plus'
    && vm?.panelSummary === '5h 72% · 周 41%'
    && vm?.headerFullText === '剩余 5h 72% · 周 41%'
    && chatUsageQuota(vm, null, false)?.summary === '5h 72% · 周 41%');

  const usedOnly = parseCodexQuotaSnapshot({
    status: 'ok',
    observed_at: '2026-12-13T09:58:00Z',
    primary: { used_pct: 28, window_minutes: 300, resets_at: RESET_5H },
    secondary: { used_pct: 59, window_minutes: 10080, resets_at: RESET_WEEKLY },
  });
  ck('used_pct-only payload computes remaining = 100 - used (28→72, 59→41)',
    usedOnly?.fiveHour?.remaining_pct === 72 && usedOnly?.weekly?.remaining_pct === 41);

  const realZeroAndFull = parseCodexQuotaSnapshot({
    status: 'ok',
    observed_at: '2026-12-13T09:58:00Z',
    primary: { used_pct: 100, remaining_pct: 0, window_minutes: 300, resets_at: RESET_5H },
    secondary: { used_pct: 0, remaining_pct: 100, window_minutes: 10080, resets_at: RESET_WEEKLY },
  });
  const vmZero = buildCodexQuotaViewModel(realZeroAndFull, NOW, 'zh');
  ck('real 0% is preserved with exhausted=true and real 100% is preserved',
    realZeroAndFull?.fiveHour?.display_pct === 0
    && realZeroAndFull?.fiveHour?.exhausted === true
    && realZeroAndFull?.weekly?.display_pct === 100
    && realZeroAndFull?.weekly?.exhausted === false
    && vmZero?.panelSummary === '5h 0% · 周 100%'
    && vmZero?.a11ySummary.includes('已用尽'));

  // Mutation guard 1: inverted used/remaining MUST fail (discarded)
  const inverted = parseCodexQuotaSnapshot({
    status: 'ok',
    observed_at: '2026-12-13T09:58:00Z',
    primary: { used_pct: 28, remaining_pct: 28, window_minutes: 300, resets_at: RESET_5H },
    secondary: { used_pct: 59, remaining_pct: 59, window_minutes: 10080, resets_at: RESET_WEEKLY },
  });
  ck('mutation: inverted used_pct/remaining_pct payload is rejected (returns null)', inverted === null);

  // Mutation guard 2: swapped slot order classifies strictly by window_minutes (NOT slot index)
  const swapped = parseCodexQuotaSnapshot({
    status: 'ok',
    observed_at: '2026-12-13T09:58:00Z',
    primary: { used_pct: 59, remaining_pct: 41, window_minutes: 10080, resets_at: RESET_WEEKLY },
    secondary: { used_pct: 28, remaining_pct: 72, window_minutes: 300, resets_at: RESET_5H },
  });
  ck('mutation: swapped slot order maps strictly by window_minutes (300=5h=72%, 10080=weekly=41%)',
    swapped?.fiveHour?.display_pct === 72 && swapped?.weekly?.display_pct === 41);

  // Mutation guard 3: duplicate window_minutes across primary & secondary MUST be rejected
  const duplicateKinds = parseCodexQuotaSnapshot({
    status: 'ok',
    observed_at: '2026-12-13T09:58:00Z',
    primary: { used_pct: 28, remaining_pct: 72, window_minutes: 300, resets_at: RESET_5H },
    secondary: { used_pct: 59, remaining_pct: 41, window_minutes: 300, resets_at: RESET_WEEKLY },
  });
  ck('mutation: duplicate window_minutes (mixed windows) is rejected', duplicateKinds === null);

  // Corrupted single window discarded individually; valid sibling window survives
  const oneBadOneGood = parseCodexQuotaSnapshot({
    status: 'ok',
    observed_at: '2026-12-13T09:58:00Z',
    primary: { used_pct: 150, window_minutes: 300, resets_at: RESET_5H },
    secondary: { used_pct: 59, remaining_pct: 41, window_minutes: 10080, resets_at: RESET_WEEKLY },
  });
  const vmWeeklyOnly = buildCodexQuotaViewModel(oneBadOneGood, NOW, 'zh');
  ck('corrupted 5h window is discarded individually while valid weekly window renders alone in Usage',
    oneBadOneGood?.fiveHour === null
    && oneBadOneGood?.weekly?.display_pct === 41
    && vmWeeklyOnly?.panelSummary === '周 41%'
    && chatUsageQuota(vmWeeklyOnly, null, false)?.summary === '周 41%');

  // Unknown window_minutes (e.g. 60m) or negative/NaN pct discarded
  const badMinutes = parseCodexQuotaSnapshot({
    status: 'ok',
    observed_at: '2026-12-13T09:58:00Z',
    primary: { used_pct: 20, remaining_pct: 80, window_minutes: 60, resets_at: RESET_5H },
    secondary: { used_pct: Number.NaN, window_minutes: 10080, resets_at: RESET_WEEKLY },
  });
  ck('unknown window_minutes and NaN/out-of-range pct are strictly rejected', badMinutes === null);

  // Missing / epoch-0 resets_at hides reset time only (window stays visible)
  const noReset = parseCodexQuotaSnapshot({
    status: 'ok',
    observed_at: '2026-12-13T09:58:00Z',
    primary: { used_pct: 28, remaining_pct: 72, window_minutes: 300, resets_at: null },
    secondary: { used_pct: 59, remaining_pct: 41, window_minutes: 10080, resets_at: '1970-01-01T00:00:00Z' },
  });
  ck('missing or epoch-0 resets_at hides only reset time without dropping valid window',
    noReset?.fiveHour?.resets_at === null
    && noReset?.weekly?.resets_at === null
    && formatCodexFiveHourReset(null, NOW, 'zh') === null
    && formatCodexWeeklyReset('1970-01-01T00:00:00Z', NOW, 'zh') === null);

  // 5h relative countdown & weekly local-time cross-day formatting
  const reset5Zh = formatCodexFiveHourReset(RESET_5H, NOW, 'zh');
  const reset5En = formatCodexFiveHourReset(RESET_5H, NOW, 'en');
  const resetWZh = formatCodexWeeklyReset(RESET_WEEKLY, NOW, 'zh');
  const resetWEn = formatCodexWeeklyReset(RESET_WEEKLY, NOW, 'en');
  ck('5h reset formats as relative countdown ("2 小时 14 分后重置") and weekly formats in local calendar clock',
    reset5Zh === '2 小时 14 分后重置'
    && reset5En === 'Resets in 2h 14m'
    && !!resetWZh && /^\d{1,2} 月 \d{1,2} 日 \d{2}:\d{2} 重置$/.test(resetWZh)
    && !!resetWEn && /^Resets [A-Z][a-z]{2} \d{1,2}, \d{2}:\d{2}$/.test(resetWEn));

  // Due / expired reset withdraws stale reading and signals read-only refresh (NEVER fake-fills 100%)
  const after5hReset = Date.parse(RESET_5H) + 1000;
  const due5h = inspectCodexQuotaDue(parsed, after5hReset);
  const vmAfter5h = buildCodexQuotaViewModel(parsed, after5hReset, 'zh');
  const afterAllReset = Date.parse(RESET_WEEKLY) + 1000;
  const dueAll = inspectCodexQuotaDue(parsed, afterAllReset);
  const vmAfterAll = buildCodexQuotaViewModel(parsed, afterAllReset, 'zh');
  ck('at reset deadline, expired window is withdrawn (never fake-filled to 100%) and signals needsRefresh',
    isCodexWindowExpired(parsed!.fiveHour, parsed!.observed_at, after5hReset) === true
    && due5h.needsRefresh === true && !!due5h.dueKey
    && vmAfter5h?.fiveHour === null && vmAfter5h?.weekly?.display_pct === 41
    && dueAll.needsRefresh === true && vmAfterAll === null);

  // Plan type & Credits formatting (optional; unlimited vs numeric; no invented currency)
  ck('plan_type allowlist & Credits formatting handle Plus/Pro/Team, numeric balance, unlimited, and absent safely',
    formatCodexPlanLabel('pro') === 'Pro'
    && formatCodexPlanLabel('team') === 'Team'
    && formatCodexPlanLabel('sk-proj-secret') === null
    && formatCodexCreditsValue(parseCodexCredits({ has_credits: true, unlimited: false, balance: '12.5' }), 'zh') === '余额 12.5'
    && formatCodexCreditsValue(parseCodexCredits({ has_credits: false, unlimited: true, balance: null }), 'zh') === '不限'
    && formatCodexCreditsValue(parseCodexCredits({ has_credits: true, unlimited: false, balance: '$12.5' }), 'zh') === null
    && parseCodexCredits({ has_credits: false, unlimited: false, balance: '0' }) === null);
}

// ── 2. DoD #3: Non-Codex / legacy / API Key / needs_login / expired / out-of-order freshness ──
{
  ck('extractCodexQuota returns null for non-Codex runtimes, legacy nodes, API Key, needs_login, expired',
    extractCodexQuota({ runtime: 'antigravity-acp', codex_quota: FULL_FIXTURE }) === null
    && extractCodexQuota({ runtime: 'claude-code-cli', codex_quota: FULL_FIXTURE }) === null
    && extractCodexQuota({ runtime: 'opencode-cli', codex_quota: FULL_FIXTURE }) === null
    && extractCodexQuota({ runtime: 'codex-app-server', codex_quota: null }) === null
    && extractCodexQuota({ runtime: 'codex-app-server', codex_login_state: 'needs_login', codex_quota: FULL_FIXTURE }) === null
    && extractCodexQuota({ runtime: 'codex-app-server', codex_login_state: 'expired', codex_quota: FULL_FIXTURE }) === null
    && parseCodexQuotaSnapshot({ ...FULL_FIXTURE, status: 'needs_login' }) === null
    && parseCodexQuotaSnapshot({ ...FULL_FIXTURE, status: 'unavailable' }) === null);

  const older = parseCodexQuotaSnapshot({ ...FULL_FIXTURE, observed_at: '2026-12-13T09:00:00Z', primary: { used_pct: 50, remaining_pct: 50, window_minutes: 300, resets_at: RESET_5H } });
  const newer = parseCodexQuotaSnapshot({ ...FULL_FIXTURE, observed_at: '2026-12-13T09:59:00Z', primary: { used_pct: 28, remaining_pct: 72, window_minutes: 300, resets_at: RESET_5H } });
  ck('pickFresherCodexQuota always picks newer observed_at across /api/nodes, /api/status, /api/nodes/:id/config',
    pickFresherCodexQuota(older, newer)?.fiveHour?.display_pct === 72
    && pickFresherCodexQuota(newer, older)?.fiveHour?.display_pct === 72);

  const fromConfig = extractCodexQuota(
    { runtime: 'codex-app-server', codex_login_state: 'logged_in', codex_quota: { ...FULL_FIXTURE, observed_at: '2026-12-13T09:00:00Z', primary: { used_pct: 60, remaining_pct: 40, window_minutes: 300, resets_at: RESET_5H } } },
    null,
    { runtime: 'codex-app-server', codex_login_state: 'logged_in', codex_quota: FULL_FIXTURE },
  );
  ck('extractCodexQuota merges /api/nodes + /api/status + /api/nodes/:id/config keeping freshest valid snapshot',
    fromConfig?.fiveHour?.display_pct === 72 && fromConfig?.weekly?.display_pct === 41);
}

// ── 3. Shared Usage entry: narrow widths, provider and reset boundaries, keyboard return ──
{
  const parsed = parseCodexQuotaSnapshot(FULL_FIXTURE);
  const live = buildCodexQuotaViewModel(parsed, NOW, 'zh');
  const expired = buildCodexQuotaViewModel(parsed, Date.parse(RESET_WEEKLY) + 1, 'zh');
  const exhausted = buildCodexQuotaViewModel(parseCodexQuotaSnapshot({
    ...FULL_FIXTURE, primary: { used_pct: 100, window_minutes: 300, resets_at: RESET_5H },
  }), NOW, 'zh');
  ck('Usage preserves the two live windows and exhaustion, never shows expired or global provider quota',
    chatUsageQuota(live, null, false)?.exhausted === false
    && chatUsageQuota(exhausted, null, false)?.exhausted === true
    && chatUsageQuota(live, null, true) === null
    && chatUsageQuota(expired, null, false) === null);
  const show = (paneWidth: number, desktop = true) => resolveChatHeaderLayout({ desktop, paneWidth, windowWidth: 1280 }).showContextRing;
  ck('One desktop entry at both 620 and 740, quiet phone and narrow panes', !show(390, false) && !show(479) && show(480) && show(620) && show(740));

  const dir = import.meta.dir;
  const read = (f: string) => readFileSync(join(dir, f), 'utf8').replace(/\r\n?/g, '\n');
  const usageSrc = read('ChatContextPopover.tsx');
  const cardSrc = read('CodexQuotaCard.tsx');
  const infoSrc = read('ChatInfoPanel.tsx');
  const chatSrc = read('ChatScreen.tsx');
  const nodeDetailSrc = read('NodeDetailScreen.tsx');

  const expectedTitleOffset = (spacing.md + 2) + 30 + spacing.md;
  ck('CodexQuotaCard panel matches #6165 single-layer Apple card geometry (56px title baseline, 28x28 badge, 4px bar, 16px gap)',
    expectedTitleOffset === 56
    && radius.surface === 16 && radius.item === 8
    && cardSrc.includes('marginHorizontal: spacing.lg')
    && cardSrc.includes('marginTop: spacing.md')
    && cardSrc.includes('borderRadius: radius.surface')
    && cardSrc.includes('width: 30') && cardSrc.includes('width: 28')
    && cardSrc.includes('name="speedometer-outline"')
    && cardSrc.includes('marginLeft: spacing.md + 2 + 30 + spacing.md')
    && cardSrc.includes('paddingVertical: 12')
    && cardSrc.includes('gap: 16')
    && cardSrc.includes('fontSize: 18') && cardSrc.includes('lineHeight: 24')
    && cardSrc.includes('fontSize: 15') && cardSrc.includes('lineHeight: 20')
    && cardSrc.includes('height: 4'));

  ck('DoD #4: ≥44x44 header hit target, 28px pill, Space/Enter/aria-expanded, no aria-live spam, sibling of chat-header-identity (zero nested buttons)',
    usageSrc.includes('minWidth: 44') && usageSrc.includes('minHeight: 44')
    && usageSrc.includes('height: 28') && usageSrc.includes('styles.quotaRow')
    && cardSrc.includes('aria-expanded={panelExpanded}')
    && usageSrc.includes('webSpaceKeyProps') && usageSrc.includes('onOpenQuota(quota.provider)')
    && !usageSrc.includes('aria-live') && !usageSrc.includes('accessibilityLiveRegion')
    && /testID="chat-header-identity"[\s\S]*?<\/Pressable>\s*\);\s*\}\)\(\)\}\s*\{headerLayout.showContextRing \? \(\s*<ChatContextRingButton/.test(chatSrc)
    && chatSrc.includes('const usageQuota = desktop && !windowChrome')
    && chatSrc.includes("codexSourceProjection.status === 'hub_provider'")
    && chatSrc.includes('useCodexQuotaLiveView(codexQuota, agyQuota, quotaLang, refreshCodexQuota)'));

  ck('Provider exclusivity & domain-switch hygiene wired across ChatScreen, ChatInfoPanel, and NodeDetailScreen',
    cardSrc.includes('hasActiveAgyQuota(agyQuota)')
    && chatSrc.includes('extractCodexQuota(')
    && chatSrc.includes('setCodexQuotaAutoExpand(false)')
    && chatSrc.includes('codexScopeRef.current.cfg !== startedCfg || codexScopeRef.current.alias !== startedAlias')
    && infoSrc.includes('<CodexQuotaCard')
    && infoSrc.indexOf('<CodexQuotaCard') < infoSrc.indexOf('<TokenUsageCard')
    && nodeDetailSrc.includes('<CodexQuotaCard')
    && nodeDetailSrc.includes('<CodexQuotaSummaryPill'));

  const requiredKeys = [
    'codex.quota.title',
    'codex.quota.togglePanel',
    'codex.quota.headerPrefix',
    'codex.quota.headerA11y',
    'codex.quota.window.5h',
    'codex.quota.window.5hShort',
    'codex.quota.window.weekly',
    'codex.quota.window.weeklyShort',
    'codex.quota.remainingPct',
    'codex.quota.exhausted',
    'codex.quota.creditsLabel',
    'codex.quota.creditsUnlimited',
    'codex.quota.creditsBalance',
  ] as const;
  ck('all bilingual codex.quota.* i18n keys exist with non-empty zh and en copy',
    requiredKeys.every(k => {
      const row = (chatTranslations as Record<string, readonly string[]>)[k];
      return Array.isArray(row) && row.length >= 2 && !!row[0]?.trim() && !!row[1]?.trim();
    }));
}

// ── 4. DoD #5: 5 themes × light/dark = 10 combos WCAG 2.1 contrast & fallback ──
{
  const failures: string[] = [];
  for (const style of THEME_STYLE_IDS) {
    for (const mode of ['light', 'dark'] as const) {
      const p = resolvePalette(mode, style);
      const tag = `${style}/${mode}`;
      const checks: Array<[string, string, string, number]> = [
        ['text/card', p.text, p.card, 4.5],
        ['textSecondary/card', p.textSecondary, p.card, 4.5],
        ['text/subtleFill', p.text, p.subtleFill, 4.5],
        ['textSecondary/subtleFill', p.textSecondary, p.subtleFill, 4.5],
        ['badge(accent/tonalBg)', p.accent, p.tonalBg, 3.0],
        ['barFill(accent/subtleFill)', p.accent, p.subtleFill, 3.0],
        ['focusRing(accent/card)', p.accent, p.card, 3.0],
        ['chevron(textSecondary/card)', p.textSecondary, p.card, 3.0],
      ];
      for (const [name, fg, bg, min] of checks) {
        const effective = pickAccessibleColor(fg, bg, min, p.text);
        const ratio = wcagContrastRatio(effective, bg);
        if (ratio < min) failures.push(`${tag} ${name}: ${ratio.toFixed(2)} < ${min}`);
      }
    }
  }
  const fallbackCheck = pickAccessibleColor('#cccccc', '#ffffff', 3.0, '#111111') === '#111111';
  ck('DoD #5: all 5 themes × light/dark (10 combos) pass WCAG 2.1 contrast (text ≥4.5:1, non-text/bar/focus ≥3:1) with text fallback',
    failures.length === 0 && fallbackCheck,
    failures);
}

console.log(`${passed}/${passed + failed} passed`);
process.exit(failed === 0 ? 0 : 1);
