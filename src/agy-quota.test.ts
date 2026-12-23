import { readFileSync } from 'node:fs';
import {
  agyQuotaIndexFromNodes,
  agyQuotaTone,
  extractAgyQuota,
  formatAgyQuotaBadge,
  formatAgyQuotaCollapsedGroup,
  formatAgyQuotaCompactReset,
  formatAgyQuotaHeaderSummary,
  formatAgyQuotaObservedAge,
  formatAgyQuotaReset,
  isAgyGroupConsumed,
  isAgyRuntime,
  maskAgyAccount,
  mergeSessionsPreservingAgyQuota,
  orderAgyQuotaGroups,
  parseAgyQuotaSnapshot,
  partitionAgyQuotaGroups,
  pickFresherAgyQuota,
  resolveSessionAgyQuota,
  shortenAgyGroupName,
  shouldShowAgyQuotaCard,
  type AgyQuotaSnapshot,
} from './agy-quota-model';

let passed = 0;
let total = 0;
const ck = (name: string, cond: boolean) => {
  total++;
  if (cond) passed++;
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}`);
};

const NOW_MS = Date.parse('2026-12-08T12:00:00.000Z');

const sampleOk: AgyQuotaSnapshot = {
  status: 'ok',
  observed_at: '2026-12-08T11:58:00.000Z',
  active_group: 'Claude and GPT models',
  weekly_remaining_pct: 64,
  weekly_reset_at: '2026-12-12T18:00:00.000Z',
  five_hour_remaining_pct: 82,
  five_hour_reset_at: '2026-12-08T15:30:00.000Z',
  groups: [
    {
      name: 'Gemini Models',
      buckets: [
        { id: 'gemini-5h', window: '5h', remaining_pct: 100, remaining_fraction: 1, reset_at: null },
        { id: 'gemini-weekly', window: 'weekly', remaining_pct: 91, remaining_fraction: 0.91, reset_at: '2026-12-14T00:00:00.000Z' },
      ],
    },
    {
      name: 'Claude and GPT models',
      buckets: [
        { id: 'claude-5h', window: '5h', remaining_pct: 82, remaining_fraction: 0.82, reset_at: '2026-12-08T15:30:00.000Z' },
        { id: 'claude-weekly', window: 'weekly', remaining_pct: 64, remaining_fraction: 0.64, reset_at: '2026-12-12T18:00:00.000Z' },
      ],
    },
  ],
};

// 1. Defensive parsing — ok / needs_login / unavailable / malformed
{
  const parsed = parseAgyQuotaSnapshot(sampleOk);
  ck('parse ok snapshot preserves groups, active_group & top-level percentages',
    parsed !== null
    && parsed.status === 'ok'
    && parsed.groups.length === 2
    && parsed.active_group === 'Claude and GPT models'
    && parsed.weekly_remaining_pct === 64
    && parsed.five_hour_remaining_pct === 82);

  const clamped = parseAgyQuotaSnapshot({
    status: 'ok',
    observed_at: '2026-12-08T11:59:00.000Z',
    active_group: 'Gemini Models',
    weekly_remaining_pct: 140,
    weekly_reset_at: '1970-01-01T00:00:00.000Z',
    five_hour_remaining_pct: -8,
    five_hour_reset_at: 'not-a-date',
    groups: [
      {
        name: 'Gemini Models',
        buckets: [
          { id: 'b1', window: 'weekly', remaining_pct: 120, reset_at: '1970-01-01T00:00:00Z' },
          { id: 'b2', window: 'bad-window', remaining_pct: 50, reset_at: null },
        ],
      },
    ],
  });
  ck('clamps out-of-range pct, drops invalid buckets, sanitizes 1970/bad reset_at to null',
    clamped !== null
    && clamped.weekly_remaining_pct === 100
    && clamped.five_hour_remaining_pct === 0
    && clamped.weekly_reset_at === null
    && clamped.five_hour_reset_at === null
    && clamped.groups.length === 1
    && clamped.groups[0].buckets.length === 1
    && clamped.groups[0].buckets[0].remaining_pct === 100
    && clamped.groups[0].buckets[0].remaining_fraction === 1
    && clamped.groups[0].buckets[0].reset_at === null);

  const needsLogin = parseAgyQuotaSnapshot({
    status: 'needs_login',
    observed_at: '2026-12-08T11:58:00.000Z',
    weekly_remaining_pct: 50, // must be stripped on non-ok
    groups: sampleOk.groups,
  });
  ck('needs_login strips groups and numeric fields so no fake percentages leak',
    needsLogin !== null
    && needsLogin.status === 'needs_login'
    && needsLogin.groups.length === 0
    && needsLogin.weekly_remaining_pct === null
    && needsLogin.five_hour_remaining_pct === null);

  const unavailable = parseAgyQuotaSnapshot({
    status: 'unavailable',
    observed_at: '2026-12-08T11:58:00.000Z',
  });
  ck('unavailable parses cleanly with empty groups',
    unavailable !== null && unavailable.status === 'unavailable' && unavailable.groups.length === 0);

  ck('null/undefined/malformed payloads silently return null',
    parseAgyQuotaSnapshot(null) === null
    && parseAgyQuotaSnapshot(undefined) === null
    && parseAgyQuotaSnapshot('ok') === null
    && parseAgyQuotaSnapshot([]) === null
    && parseAgyQuotaSnapshot({ status: 'bogus', observed_at: '2026-12-08T11:58:00.000Z' }) === null
    && parseAgyQuotaSnapshot({ status: 'ok', observed_at: '' }) === null
    && parseAgyQuotaSnapshot({ status: 'ok', observed_at: '1970-01-01T00:00:00.000Z' }) === null);
}

// 2. Group & bucket ordering
{
  const ordered = orderAgyQuotaGroups(sampleOk.groups, sampleOk.active_group);
  ck('active_group is ordered first and buckets are ordered weekly before 5h',
    ordered.length === 2
    && ordered[0].name === 'Claude and GPT models'
    && ordered[0].buckets[0].window === 'weekly'
    && ordered[0].buckets[1].window === '5h'
    && ordered[1].name === 'Gemini Models'
    && ordered[1].buckets[0].window === 'weekly'
    && ordered[1].buckets[1].window === '5h');
}

// 3. Low-quota warning tones (<=5% critical red, <=20% warning amber, >20% healthy)
{
  ck('tone thresholds: <=5 critical, <=20 warning, >20 healthy',
    agyQuotaTone(0) === 'critical'
    && agyQuotaTone(5) === 'critical'
    && agyQuotaTone(5.1) === 'warning'
    && agyQuotaTone(20) === 'warning'
    && agyQuotaTone(20.1) === 'healthy'
    && agyQuotaTone(64) === 'healthy'
    && agyQuotaTone(100) === 'healthy');
}

// 4. Reset time formatting (including reset_at: null and anti-1970 protection)
{
  const unstartedZh = formatAgyQuotaReset(null, NOW_MS, 'zh');
  const unstartedEn = formatAgyQuotaReset(null, NOW_MS, 'en');
  const epochZero = formatAgyQuotaReset('1970-01-01T00:00:00.000Z', NOW_MS, 'zh');
  ck('reset_at=null and epoch-0 render clear not-started copy and NEVER 1970',
    !unstartedZh.started
    && unstartedZh.text === '未开始计时'
    && !unstartedZh.text.includes('1970')
    && !unstartedEn.started
    && unstartedEn.text === 'Not started'
    && !epochZero.started
    && epochZero.text === '未开始计时'
    && !epochZero.text.includes('1970'));

  const multiDay = formatAgyQuotaReset('2026-12-12T18:00:00.000Z', NOW_MS, 'zh');
  const fewHours = formatAgyQuotaReset('2026-12-08T15:30:00.000Z', NOW_MS, 'zh');
  const fewHoursEn = formatAgyQuotaReset('2026-12-08T15:30:00.000Z', NOW_MS, 'en');
  const dueSoon = formatAgyQuotaReset('2026-12-08T12:00:30.000Z', NOW_MS, 'zh');
  ck('future reset times format relative countdowns clearly',
    multiDay.started && multiDay.shortText === '4 天 6 小时后'
    && fewHours.started && fewHours.shortText === '3 小时 30 分后'
    && fewHoursEn.started && fewHoursEn.shortText === 'in 3h 30m'
    && dueSoon.started && dueSoon.isDue && dueSoon.text === '即将重置');

  ck('observed_at formats relative age in zh and en',
    formatAgyQuotaObservedAge('2026-12-08T11:59:30.000Z', NOW_MS, 'zh') === '刚刚更新'
    && formatAgyQuotaObservedAge('2026-12-08T11:55:00.000Z', NOW_MS, 'zh') === '5 分钟前更新'
    && formatAgyQuotaObservedAge('2026-12-08T10:00:00.000Z', NOW_MS, 'en') === 'Updated 2h ago');
}

// 5. Compact badge formatting — ONLY when status==='ok' && weekly_remaining_pct !== null
{
  const badgeZh = formatAgyQuotaBadge(sampleOk, { lang: 'zh', nowMs: NOW_MS });
  for (const lang of ['zh', 'en'] as const) {
    const opts = { lang, nowMs: NOW_MS, showModelInfo: false };
    const summaries = [formatAgyQuotaBadge(sampleOk, opts), formatAgyQuotaHeaderSummary(sampleOk, opts)];
    ck('model display off keeps quota but removes active model group from tooltips and accessibility labels ' + lang,
      summaries.every(b => !!b && b.tooltip.includes('64%') && !b.tooltip.includes('Claude')));
  }
  const badgeCompactZh = formatAgyQuotaBadge(sampleOk, { compact: true, lang: 'zh', nowMs: NOW_MS });
  const badgeCompactEn = formatAgyQuotaBadge(sampleOk, { compact: true, lang: 'en', nowMs: NOW_MS });
  const badgeEn = formatAgyQuotaBadge(sampleOk, { lang: 'en', nowMs: NOW_MS });
  const badgeWarn = formatAgyQuotaBadge({ ...sampleOk, weekly_remaining_pct: 18 }, { lang: 'zh', nowMs: NOW_MS });
  const badgeCrit = formatAgyQuotaBadge({ ...sampleOk, weekly_remaining_pct: 4 }, { lang: 'zh', nowMs: NOW_MS });

  ck('badge renders weekly pct + 5h tooltip for status=ok (compact keeps 周余/Wk semantics, never bare %)',
    badgeZh !== null
    && badgeZh.text === '周余 64%'
    && badgeZh.tone === 'healthy'
    && badgeZh.tooltip.includes('周余 64%')
    && badgeZh.tooltip.includes('5 小时余 82%')
    && badgeCompactZh?.text === '周余 64%'
    && badgeCompactZh?.text !== '64%'
    && badgeCompactEn?.text === 'Wk 64%'
    && badgeCompactEn?.text !== '64%'
    && badgeEn?.text === 'Weekly 64%'
    && badgeWarn?.tone === 'warning'
    && badgeCrit?.tone === 'critical');

  const needsLoginSnap: AgyQuotaSnapshot = {
    status: 'needs_login',
    observed_at: '2026-12-08T11:58:00.000Z',
    groups: [],
    active_group: null,
    weekly_remaining_pct: null,
    weekly_reset_at: null,
    five_hour_remaining_pct: null,
    five_hour_reset_at: null,
  };
  const unavailableSnap: AgyQuotaSnapshot = { ...needsLoginSnap, status: 'unavailable' };
  const okWithoutWeekly: AgyQuotaSnapshot = { ...sampleOk, weekly_remaining_pct: null };

  ck('badge returns null for needs_login / unavailable / missing weekly_remaining_pct / null',
    formatAgyQuotaBadge(needsLoginSnap) === null
    && formatAgyQuotaBadge(unavailableSnap) === null
    && formatAgyQuotaBadge(okWithoutWeekly) === null
    && formatAgyQuotaBadge(null) === null
    && formatAgyQuotaBadge(undefined) === null);
}

// 6. ?light=1 merge preserves existing agy_quota; explicit full-status null clears it
{
  const prev = [
    { alias: 'pigeon3', node_id: 'n_1', network_id: 'net_a', agy_quota: sampleOk },
    { alias: 'legacy', node_id: 'n_2', network_id: 'net_a', agy_quota: null },
  ];
  // Simulated ?light=1 payload: agy_quota key omitted completely
  const lightIncoming = [
    { alias: 'pigeon3', node_id: 'n_1', network_id: 'net_a' },
    { alias: 'legacy', node_id: 'n_2', network_id: 'net_a' },
  ];
  const mergedLight = mergeSessionsPreservingAgyQuota(prev, lightIncoming);
  ck('?light=1 response omitting agy_quota preserves existing cached agy_quota',
    mergedLight[0].agy_quota?.weekly_remaining_pct === 64
    && mergedLight[0].agy_quota?.status === 'ok'
    && mergedLight[1].agy_quota === undefined);

  // Full /api/status explicitly setting agy_quota: null clears old state
  const fullCleared = [
    { alias: 'pigeon3', node_id: 'n_1', network_id: 'net_a', agy_quota: null },
  ];
  const mergedCleared = mergeSessionsPreservingAgyQuota(prev, fullCleared);
  ck('full /api/status explicitly returning agy_quota: null clears previous snapshot',
    mergedCleared[0].agy_quota === null);

  // Node index + fresher selection
  const newerOk: AgyQuotaSnapshot = { ...sampleOk, observed_at: '2026-12-08T11:59:30.000Z', weekly_remaining_pct: 61 };
  const idx = agyQuotaIndexFromNodes([
    { node_id: 'n_1', alias: 'pigeon3', agy_quota: newerOk },
    { node_id: 'n_dup1', alias: 'dup', agy_quota: sampleOk },
    { node_id: 'n_dup2', alias: 'dup', agy_quota: newerOk },
  ]);
  const resolved = resolveSessionAgyQuota({ alias: 'pigeon3', node_id: 'n_1', agy_quota: sampleOk }, idx);
  const resolvedAmbiguousNoId = resolveSessionAgyQuota({ alias: 'dup', agy_quota: undefined }, idx);
  ck('node index resolves fresher snapshot by node_id and refuses ambiguous alias fallback',
    resolved?.weekly_remaining_pct === 61
    && resolvedAmbiguousNoId === null
    && pickFresherAgyQuota(sampleOk, null)?.weekly_remaining_pct === 64
    && extractAgyQuota({ config_snapshot: { agy_quota: sampleOk } })?.weekly_remaining_pct === 64);
}

// 7. Runtime & card visibility guards
{
  ck('isAgyRuntime and shouldShowAgyQuotaCard exclude non-agy nodes without quota',
    isAgyRuntime('antigravity-acp')
    && isAgyRuntime('antigravity-sdk')
    && isAgyRuntime('antigravity')
    && !isAgyRuntime('codex-app-server')
    && !isAgyRuntime('claude-code')
    && !shouldShowAgyQuotaCard({ runtime: 'codex-app-server', quota: null, agyCapable: false })
    && shouldShowAgyQuotaCard({ runtime: 'antigravity-acp', quota: null })
    && shouldShowAgyQuotaCard({ runtime: null, quota: sampleOk }));
}

// 8. Wiring contract across API & screens
{
  const apiSrc = readFileSync(new URL('./api.ts', import.meta.url), 'utf8');
  const nodeDetailSrc = readFileSync(new URL('./NodeDetailScreen.tsx', import.meta.url), 'utf8');
  const chatInfoSrc = readFileSync(new URL('./ChatInfoPanel.tsx', import.meta.url), 'utf8');
  const chatSrc = readFileSync(new URL('./ChatScreen.tsx', import.meta.url), 'utf8');
  const agentsSrc = readFileSync(new URL('./AgentsScreen.tsx', import.meta.url), 'utf8');

  ck('api.ts exposes AgyQuotaSnapshot on Session and HubNode',
    apiSrc.includes('export interface AgyQuotaSnapshot')
    && apiSrc.includes('agy_quota?: AgyQuotaSnapshot | null;'));

  ck('NodeDetailScreen renders AgyQuotaCard in overview and model sections',
    nodeDetailSrc.includes('node-overview-agy-quota')
    && nodeDetailSrc.includes('node-model-agy-quota'));

  ck('ChatInfoPanel and ChatScreen wire AgyQuotaCard and header AgyQuotaBadge',
    chatInfoSrc.includes('chat-info-agy-quota')
    && chatSrc.includes('chat-header-agy-quota')
    && chatSrc.includes('agyQuota={agyQuota}'));

  const agentsBadgeMatches = agentsSrc.match(/<AgyQuotaBadge\b[^>]*>/g) ?? [];
  ck('AgentsScreen preserves agy_quota across ?light=1 merges and renders row badge on BOTH desktop and narrow/mobile rows (never gated behind !isNarrow)',
    agentsSrc.includes('mergeSessionsPreservingAgyQuota')
    && agentsSrc.includes('agyQuotaIndexFromNodes')
    && agentsBadgeMatches.length >= 2
    && !/!isNarrow\s*\?\s*<AgyQuotaBadge/.test(agentsSrc)
    && agentsSrc.includes('<AgyQuotaBadge quota={rowQuota} compact={isNarrow} size="xs" testID={`agent-quota-${item.alias}`} />')
    && agentsSrc.includes('nameNarrow: { flex: 1, minWidth: 0'));
}

// 9. #6027 Minimalist Apple/WeChat card redesign & NodeDetailScreen first-screen header pill
{
  // Compact reset time: strips year (never 2026/), same day shows HH:mm only, null/1970 shows not-started
  const multiDayZh = formatAgyQuotaCompactReset('2026-12-13T05:58:00.000Z', NOW_MS, 'zh');
  const multiDayEn = formatAgyQuotaCompactReset('2026-12-13T05:58:00.000Z', NOW_MS, 'en');
  const sameDayZh = formatAgyQuotaCompactReset('2026-12-08T15:30:00.000Z', NOW_MS, 'zh');
  const unstarted = formatAgyQuotaCompactReset(null, NOW_MS, 'zh');
  const epochZero = formatAgyQuotaCompactReset('1970-01-01T00:00:00.000Z', NOW_MS, 'zh');
  const dueSoon = formatAgyQuotaCompactReset('2026-12-08T12:00:20.000Z', NOW_MS, 'zh');

  ck('#6027 compact reset strips year (no 2026/), omits date on same day, and protects against null/1970',
    multiDayZh.started
    && multiDayZh.text.endsWith('重置')
    && /\d{2}\/\d{2} \d{2}:\d{2} 重置/.test(multiDayZh.text)
    && !multiDayZh.text.includes('2026')
    && multiDayEn.started
    && multiDayEn.text.startsWith('Resets ')
    && !multiDayEn.text.includes('2026')
    && sameDayZh.started
    && /^\d{2}:\d{2} 重置$/.test(sameDayZh.text)
    && !unstarted.started && unstarted.text === '未开始计时'
    && !epochZero.started && !epochZero.text.includes('1970')
    && dueSoon.isDue && dueSoon.text === '即将重置');

  // Compact observed age (刚刚 / 5 分钟前 / Just now / 2h ago)
  ck('#6027 compact observed age omits redundant 更新/Updated prefix',
    formatAgyQuotaObservedAge('2026-12-08T11:59:30.000Z', NOW_MS, 'zh', { compact: true }) === '刚刚'
    && formatAgyQuotaObservedAge('2026-12-08T11:55:00.000Z', NOW_MS, 'zh', { compact: true }) === '5 分钟前'
    && formatAgyQuotaObservedAge('2026-12-08T11:59:30.000Z', NOW_MS, 'en', { compact: true }) === 'Just now'
    && formatAgyQuotaObservedAge('2026-12-08T10:00:00.000Z', NOW_MS, 'en', { compact: true }) === '2h ago');

  // Partition active vs inactive groups + collapsed single-line summary
  const untouchedGroup = {
    name: 'Claude and GPT models',
    buckets: [
      { id: '3p-weekly', window: 'weekly' as const, remaining_pct: 100, remaining_fraction: 1, reset_at: null },
      { id: '3p-5h', window: '5h' as const, remaining_pct: 100, remaining_fraction: 1, reset_at: null },
    ],
  };
  const consumedInactive = {
    name: 'Claude and GPT models',
    buckets: [
      { id: '3p-weekly', window: 'weekly' as const, remaining_pct: 18, remaining_fraction: 0.18, reset_at: '2026-12-13T05:58:00.000Z' },
      { id: '3p-5h', window: '5h' as const, remaining_pct: 85, remaining_fraction: 0.85, reset_at: '2026-12-08T15:30:00.000Z' },
    ],
  };
  const parts = partitionAgyQuotaGroups([untouchedGroup, sampleOk.groups[0]], 'Gemini Models');
  const collapsedUntouchedZh = formatAgyQuotaCollapsedGroup(untouchedGroup, 'zh');
  const collapsedUntouchedEn = formatAgyQuotaCollapsedGroup(untouchedGroup, 'en');
  const collapsedConsumedZh = formatAgyQuotaCollapsedGroup(consumedInactive, 'zh');

  ck('#6027 partitions active group as primary and inactive groups as collapsed single-line summaries',
    shortenAgyGroupName('Claude and GPT models') === 'Claude & GPT'
    && shortenAgyGroupName('Gemini Models') === 'Gemini'
    && parts.primary?.name === 'Gemini Models'
    && parts.secondary.length === 1
    && parts.secondary[0].name === 'Claude and GPT models'
    && !isAgyGroupConsumed(untouchedGroup)
    && isAgyGroupConsumed(consumedInactive)
    && collapsedUntouchedZh.label === 'Claude & GPT · 周 100% · 5h 100%'
    && collapsedUntouchedZh.tone === 'healthy'
    && collapsedUntouchedZh.consumed === false
    && collapsedUntouchedEn.label === 'Claude & GPT · Wk 100% · 5h 100%'
    && collapsedConsumedZh.label === 'Claude & GPT · 周 18% · 5h 85%'
    && collapsedConsumedZh.tone === 'warning'
    && collapsedConsumedZh.consumed === true);

  // NodeDetailScreen top header summary pill (周余 61% · 5h 94%)
  const headerZh = formatAgyQuotaHeaderSummary(sampleOk, { lang: 'zh', nowMs: NOW_MS });
  const headerEn = formatAgyQuotaHeaderSummary(sampleOk, { lang: 'en', nowMs: NOW_MS });
  const header5hLow = formatAgyQuotaHeaderSummary(
    { ...sampleOk, weekly_remaining_pct: 70, five_hour_remaining_pct: 4 },
    { lang: 'zh', nowMs: NOW_MS },
  );
  const headerWeeklyOnly = formatAgyQuotaHeaderSummary(
    { ...sampleOk, five_hour_remaining_pct: null },
    { lang: 'zh', nowMs: NOW_MS },
  );
  ck('#6027 header summary pill formats 周余/5h, uses worst tone, and hides cleanly when missing/non-ok',
    headerZh?.text === '周余 64% · 5h 82%'
    && headerZh?.tone === 'healthy'
    && headerEn?.text === 'Wk 64% · 5h 82%'
    && header5hLow?.text === '周余 70% · 5h 4%'
    && header5hLow?.tone === 'critical'
    && headerWeeklyOnly?.text === '周余 64%'
    && formatAgyQuotaHeaderSummary(null) === null
    && formatAgyQuotaHeaderSummary({ ...sampleOk, status: 'needs_login', weekly_remaining_pct: null }) === null);

  // Component structure & NodeDetailScreen first-screen placement guards
  const cardSrc = readFileSync(new URL('./AgyQuotaCard.tsx', import.meta.url), 'utf8');
  const nodeDetailSrc = readFileSync(new URL('./NodeDetailScreen.tsx', import.meta.url), 'utf8');
  const overviewCardIdx = nodeDetailSrc.indexOf('testID="node-overview-agy-quota"');
  const overviewFactsIdx = nodeDetailSrc.indexOf('<SectionTitle title="概览" />');

  const cardOnlySrc = cardSrc.slice(cardSrc.indexOf('styles.cardStandalone'));
  ck('#6027 AgyQuotaCard card variant removes speedometer icon, uses 4px thin bar, 2-col active layout & collapsible inactive footer',
    !cardOnlySrc.includes('speedometer-outline')
    && cardSrc.includes('height: 4')
    && cardSrc.includes('partitionAgyQuotaGroups')
    && cardSrc.includes('formatAgyQuotaCollapsedGroup')
    && cardSrc.includes('formatAgyQuotaCompactReset')
    && cardSrc.includes('export function AgyQuotaSummaryPill'));

  ck('#6027 NodeDetailScreen shows top header summary pill and moves overview AgyQuotaCard above 概览 facts card',
    nodeDetailSrc.includes('AgyQuotaSummaryPill')
    && nodeDetailSrc.includes('testID="node-header-agy-quota"')
    && overviewCardIdx > 0
    && overviewFactsIdx > 0
    && overviewCardIdx < overviewFactsIdx);

  // 10. #6145 Inset rounded collapsible card in ChatInfoPanel (pixel-aligned with groupCard / row)
  const i18nSrc = readFileSync(new URL('./i18n-chat.ts', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  const chatInfoSrc = readFileSync(new URL('./ChatInfoPanel.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  const panelStyleBlock = cardSrc.replace(/\r\n?/g, '\n').match(/panelGroup:\s*\{[\s\S]*?\}/)?.[0] ?? '';
  const panelRowBlock = cardSrc.replace(/\r\n?/g, '\n').match(/panelRow:\s*\{[\s\S]*?\}/)?.[0] ?? '';
  const panelLabelBlock = cardSrc.replace(/\r\n?/g, '\n').match(/panelLabel:\s*\{[\s\S]*?\}/)?.[0] ?? '';
  const panelBodyBlock = cardSrc.replace(/\r\n?/g, '\n').match(/panelBody:\s*\{[\s\S]*?\}/)?.[0] ?? '';
  const chatInfoGroupBlock = chatInfoSrc.match(/groupCard:\s*\{[\s\S]*?\}/)?.[0] ?? '';

  ck('#6145 AgyQuotaCard panel variant aligns with ChatInfoPanel groupCard (inset margin, surface radius, 4-side border, overflow hidden, light shadow)',
    panelStyleBlock.includes('marginHorizontal: spacing.lg')
    && panelStyleBlock.includes('borderRadius: radius.surface')
    && panelStyleBlock.includes('borderWidth: StyleSheet.hairlineWidth')
    && panelStyleBlock.includes('borderColor: colors.border')
    && panelStyleBlock.includes('backgroundColor: colors.card')
    && panelStyleBlock.includes("overflow: 'hidden'")
    && panelStyleBlock.includes("shadowOnly('raised')")
    && !panelStyleBlock.includes('borderTopWidth')
    && !panelStyleBlock.includes('borderBottomWidth')
    && chatInfoGroupBlock.includes('marginHorizontal: spacing.lg')
    && chatInfoGroupBlock.includes('borderRadius: radius.surface'));

  ck('#6145 AgyQuotaCard panel variant defaults to single collapsible row aligned with ChatInfoPanel row padding, typography & pressed state',
    cardSrc.includes('const [panelExpanded, setPanelExpanded] = useState(false)')
    && cardSrc.includes('testID={`${testID}-panel-toggle`}')
    && cardSrc.includes('testID={`${testID}-panel-body`}')
    && cardSrc.includes("panelExpanded ? 'chevron-up' : 'chevron-down'")
    && panelRowBlock.includes('paddingHorizontal: spacing.md + 2')
    && panelBodyBlock.includes('paddingHorizontal: spacing.md + 2')
    && panelLabelBlock.includes('fontSize: typeScale.body')
    && panelLabelBlock.includes('fontWeight: weight.medium')
    && cardSrc.includes('colors.groupedRowPressed')
    && cardSrc.includes('shortenAgyGroupName(primary.name)')
    && cardSrc.includes("t('agy.quota.statusNeedsLogin')")
    && cardSrc.includes("t('agy.quota.statusUnavailable')")
    && chatInfoSrc.includes('effectivePanelWidth > 0 && effectivePanelWidth < 340')
    && chatInfoSrc.includes('compactSummary={compactPanelSummary}'));

  ck('#6048 Chinese reset time copy keeps clean spacing before 重置',
    i18nSrc.includes("'agy.quota.resetsAt': ['{time} 重置', 'Resets {time}']")
    && !formatAgyQuotaBadge(sampleOk, { lang: 'zh', nowMs: NOW_MS })!.tooltip.includes('后重置')
    && formatAgyQuotaBadge(sampleOk, { lang: 'zh', nowMs: NOW_MS })!.tooltip.includes(' 重置'));

  // 11. #6052 Minimalist brick-free panel expansion aligned with TokenUsageCard
  ck('#6052 AgyQuotaCard panel expanded state removes hard full-width divider and grey bricks (uses flat white columns + hairline divider + 4px thin bar)',
    !cardSrc.includes('panelDivider')
    && cardSrc.includes('renderOkDetailContent(true)')
    && cardSrc.includes('metricCellFlat')
    && cardSrc.includes('metricColDivider'));

  // 12. #6115 Masked account display (3rd-layer frontend safeguard) + one-click relogin/switch account
  ck('#6115 maskAgyAccount preserves already-masked accounts and forces masking on unmasked emails by local-part length',
    maskAgyAccount('van***hu@gmail.com') === 'van***hu@gmail.com'
    && maskAgyAccount('al***@gmail.com') === 'al***@gmail.com'
    && maskAgyAccount('a@gmail.com') === 'a***@gmail.com'
    && maskAgyAccount('ab@gmail.com') === 'a***@gmail.com'
    && maskAgyAccount('abc@gmail.com') === 'ab***@gmail.com'
    && maskAgyAccount('alice@gmail.com') === 'al***@gmail.com'
    && maskAgyAccount('abcdef@gmail.com') === 'abc***ef@gmail.com'
    && maskAgyAccount('vansinzhu@gmail.com') === 'van***hu@gmail.com'
    && maskAgyAccount('  vansinzhu@gmail.com  ') === 'van***hu@gmail.com'
    && maskAgyAccount(null) === null
    && maskAgyAccount(undefined) === null
    && maskAgyAccount('   ') === null);

  const parsedMasked = parseAgyQuotaSnapshot({ ...sampleOk, account: 'van***hu@gmail.com' });
  const parsedRawEmail = parseAgyQuotaSnapshot({ ...sampleOk, account: 'vansinzhu@gmail.com' });
  const parsedNoAccount = parseAgyQuotaSnapshot({ ...sampleOk });
  const parsedNeedsLoginNoAccount = parseAgyQuotaSnapshot({ status: 'needs_login', observed_at: sampleOk.observed_at });
  const tiePicked = pickFresherAgyQuota(
    { ...sampleOk, account: 'van***hu@gmail.com' },
    { ...sampleOk, account: null },
  );
  ck('#6115 parseAgyQuotaSnapshot normalizes account to masked string or null (never plaintext email)',
    parsedMasked?.account === 'van***hu@gmail.com'
    && parsedRawEmail?.account === 'van***hu@gmail.com'
    && !String(parsedRawEmail?.account ?? '').includes('vansinzhu')
    && parsedNoAccount?.account === null
    && parsedNeedsLoginNoAccount?.account === null
    && tiePicked?.account === 'van***hu@gmail.com');

  const agyLoginCardMatches = nodeDetailSrc.match(/<AgyLoginCard\b/g) ?? [];
  ck('#6115 AgyQuotaCard renders masked account with middle ellipsis (zero placeholder when null) and compact relogin/switch action via i18n',
    cardSrc.includes('onRelogin?: () => void')
    && cardSrc.includes('reloginLabel?: string')
    && cardSrc.includes('testID={`${testID}-account`}')
    && cardSrc.includes('ellipsizeMode="middle"')
    && cardSrc.includes('testID={`${testID}-relogin-btn`}')
    && cardSrc.includes("'agy.quota.switchAccount'")
    && cardSrc.includes("'agy.quota.relogin'")
    && i18nSrc.includes("'agy.quota.switchAccount':")
    && i18nSrc.includes("'agy.quota.relogin':"));

  ck('#6115 NodeDetailScreen mounts a single controlled AgyLoginCard (using effectiveCfg/effectiveNodeId) and wires gated onRelogin to both overview and model AgyQuotaCard',
    agyLoginCardMatches.length === 1
    && nodeDetailSrc.includes('useAgyLoginDialog(effectiveCfg, alias, effectiveNodeId)')
    && /<AgyLoginCard[\s\S]*?cfg=\{effectiveCfg\}[\s\S]*?nodeId=\{agyDialog\.nodeId\}[\s\S]*?hideTrigger[\s\S]*?open=\{agyDialog\.open\}[\s\S]*?onClose=\{agyDialog\.close\}[\s\S]*?onDone=\{\(\) => \{\s*if \(agySnapshot\) setAgySwitch\([^;]+;\s*void load\(\);\s*\}\}/.test(nodeDetailSrc)
    && (nodeDetailSrc.match(/onRelogin=\{canAgyRelogin \? agyDialog\.show : undefined\}/g) ?? []).length === 2
    && /<AgyQuotaCard[^>]*testID="node-overview-agy-quota"[^>]*onRelogin=/.test(nodeDetailSrc)
    && /<AgyQuotaCard[^>]*testID="node-model-agy-quota"[^>]*onRelogin=/.test(nodeDetailSrc)
    && /isAgyRuntime\([^)]*\)\s*&&\s*agyLoginCapable\(node,\s*s\)/.test(nodeDetailSrc));
}

console.log(`${passed}/${total} passed`);
if (passed < total) process.exit(1);
