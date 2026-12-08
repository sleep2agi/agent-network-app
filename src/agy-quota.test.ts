import { readFileSync } from 'node:fs';
import {
  agyQuotaIndexFromNodes,
  agyQuotaTone,
  extractAgyQuota,
  formatAgyQuotaBadge,
  formatAgyQuotaObservedAge,
  formatAgyQuotaReset,
  isAgyRuntime,
  mergeSessionsPreservingAgyQuota,
  orderAgyQuotaGroups,
  parseAgyQuotaSnapshot,
  pickFresherAgyQuota,
  resolveSessionAgyQuota,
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

console.log(`${passed}/${total} passed`);
if (passed < total) process.exit(1);
