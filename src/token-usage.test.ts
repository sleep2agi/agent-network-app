// #6045 (parent #5338, PR1) — Token usage model, cache isolation, Agy exclusivity,
// opencode_usage parsing & UI component wiring unit tests.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AgyQuotaSnapshot } from './agy-quota-model';
import {
  buildTokenUsageIndex,
  emptyTokenUsageIndex,
  extractContextUsage,
  extractOpencodeUsage,
  fetchAndMergeTokenUsage,
  formatCostUsd,
  formatOpencodeContext,
  formatTokenCount,
  formatTokenUsageBadge,
  hasActiveAgyQuota,
  hasRenderableTokenUsage,
  mergeMultiNetworkTokenUsageIndexes,
  normalizeTokenWindow,
  parseOpencodeUsage,
  resolveNodeTokenUsage,
  resolveSessionTokenUsage,
} from './token-usage-model';
import { setLanguagePreference, t } from './i18n';
import './i18n-chat';

let passed = 0;
let total = 0;
const ck = (name: string, cond: boolean, detail?: unknown) => {
  total++;
  if (cond) {
    passed++;
    console.log(`PASS: ${name}`);
  } else {
    console.error(`FAIL: ${name}`, detail ?? '');
  }
};

const sampleAgyQuota: AgyQuotaSnapshot = {
  status: 'ok',
  observed_at: '2026-12-09T10:00:00.000Z',
  active_group: 'Gemini Models',
  weekly_remaining_pct: 62,
  weekly_reset_at: '2026-12-13T05:58:00.000Z',
  five_hour_remaining_pct: 96,
  five_hour_reset_at: '2026-12-09T14:58:00.000Z',
  groups: [
    {
      name: 'Gemini Models',
      buckets: [
        { id: 'w', window: 'weekly', remaining_pct: 62, remaining_fraction: 0.62, reset_at: '2026-12-13T05:58:00.000Z' },
        { id: 'h', window: '5h', remaining_pct: 96, remaining_fraction: 0.96, reset_at: '2026-12-09T14:58:00.000Z' },
      ],
    },
  ],
};

// 1. K / M / B formatting & rounding boundaries
{
  ck('formatTokenCount formats sub-1K integers and sanitizes negatives/NaN',
    formatTokenCount(0) === '0'
    && formatTokenCount(-50) === '0'
    && formatTokenCount(Number.NaN) === '0'
    && formatTokenCount(850) === '850');

  ck('formatTokenCount formats K, M, B scales cleanly with boundary rollover',
    formatTokenCount(1_200) === '1.2K'
    && formatTokenCount(64_000) === '64K'
    && formatTokenCount(128_400) === '128K'
    && formatTokenCount(999_600) === '1M'
    && formatTokenCount(1_200_000) === '1.2M'
    && formatTokenCount(7_300_000) === '7.3M'
    && formatTokenCount(245_000_000) === '245M'
    && formatTokenCount(1_500_000_000) === '1.5B');

  ck('formatCostUsd hides zero/negative costs and formats positive USD',
    formatCostUsd(0) === null
    && formatCostUsd(-1) === null
    && formatCostUsd(null) === null
    && formatCostUsd(0.003) === '<$0.01'
    && formatCostUsd(2.456) === '$2.46'
    && formatCostUsd(128.4) === '$128');
}

// 2. Strict cache_read_tokens isolation (total_tokens === input + output ALWAYS)
{
  const win = normalizeTokenWindow({
    input_tokens: 900_000,
    output_tokens: 300_000,
    // Even if an upstream payload inflated total_tokens with cache_read_tokens,
    // normalizeTokenWindow recomputes total_tokens strictly from input + output.
    total_tokens: 181_200_000,
    cache_read_tokens: 180_000_000,
    turns: 42,
    cost_usd: 1.85,
    models: 2,
  });
  ck('normalizeTokenWindow enforces total_tokens = input + output and isolates cache_read_tokens',
    win !== null
    && win.total_tokens === 1_200_000
    && win.cache_read_tokens === 180_000_000
    && win.input_tokens === 900_000
    && win.output_tokens === 300_000
    && win.cost_usd === 1.85);

  ck('normalizeTokenWindow returns null for all-zero or malformed rows',
    normalizeTokenWindow(null) === null
    && normalizeTokenWindow({ input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, turns: 0, cost_usd: 0 }) === null);
}

// 3. Index building across dual-window responses & future combined windows.h24 / windows.d7
{
  const dualIndex = buildTokenUsageIndex(
    {
      ok: true,
      nodes: [
        { node_id: 'n_oc1', alias: 'opencode-dev', input_tokens: 800_000, output_tokens: 400_000, cache_read_tokens: 95_000_000, turns: 20, cost_usd: 0 },
      ],
    },
    {
      ok: true,
      nodes: [
        { node_id: 'n_oc1', alias: 'opencode-dev', input_tokens: 5_000_000, output_tokens: 2_300_000, cache_read_tokens: 610_000_000, turns: 120, cost_usd: 4.5 },
        { node_id: 'n_oc2', alias: 'opencode-idle24', input_tokens: 3_100_000, output_tokens: 900_000, cache_read_tokens: 50_000_000, turns: 55, cost_usd: 0 },
      ],
    },
  );

  const oc1ById = resolveNodeTokenUsage({ node_id: 'n_oc1', alias: 'other' }, dualIndex);
  const oc1ByAlias = resolveNodeTokenUsage({ node_id: null, alias: 'opencode-dev' }, dualIndex);
  const oc2 = resolveNodeTokenUsage({ node_id: 'n_oc2', alias: 'opencode-idle24' }, dualIndex);

  ck('buildTokenUsageIndex merges 24h and 7d windows and resolves by node_id or alias',
    oc1ById !== null
    && oc1ById === oc1ByAlias
    && oc1ById.h24?.total_tokens === 1_200_000
    && oc1ById.d7?.total_tokens === 7_300_000
    && oc2?.h24 === null
    && oc2?.d7?.total_tokens === 4_000_000);

  const combinedIndex = buildTokenUsageIndex({
    ok: true,
    windows: {
      h24: { nodes: [{ node_id: 'n_fut', alias: 'future-node', input_tokens: 150_000, output_tokens: 50_000, cache_read_tokens: 12_000_000 }] },
      d7: { nodes: [{ node_id: 'n_fut', alias: 'future-node', input_tokens: 1_500_000, output_tokens: 500_000, cache_read_tokens: 88_000_000 }] },
    },
  });
  const fut = resolveNodeTokenUsage({ node_id: 'n_fut' }, combinedIndex);
  ck('buildTokenUsageIndex supports future Hub combined windows.h24 / windows.d7 format',
    fut !== null && fut.h24?.total_tokens === 200_000 && fut.d7?.total_tokens === 2_000_000);

  // 4. Badge formatting: wide vs compact, 24h=0 fallback, cache-only silence, Agy exclusivity
  const wideBoth = formatTokenUsageBadge(oc1ById, { compact: false, lang: 'zh' });
  const compactBoth = formatTokenUsageBadge(oc1ById, { compact: true, lang: 'zh' });
  const wideOnly7d = formatTokenUsageBadge(oc2, { compact: false, lang: 'zh' });
  const compactOnly24h = formatTokenUsageBadge(
    { node_id: 'n_24', alias: 'only24', h24: oc1ById!.h24, d7: null },
    { compact: true, lang: 'en' },
  );
  const agySuppressed = formatTokenUsageBadge(oc1ById, { compact: false, agyQuota: sampleAgyQuota });
  const emptySuppressed = formatTokenUsageBadge(null);
  const cacheOnlySuppressed = formatTokenUsageBadge({
    node_id: 'n_cache_only',
    alias: 'cache-only',
    h24: normalizeTokenWindow({ input_tokens: 0, output_tokens: 0, cache_read_tokens: 5_000_000 }),
    d7: null,
  });

  ck('formatTokenUsageBadge renders "24h 1.2M · 7d 7.3M" on wide and "7d 7.3M" on compact',
    wideBoth?.text === '24h 1.2M · 7d 7.3M'
    && wideBoth.tooltip.includes('缓存命中 610M')
    && compactBoth?.text === '7d 7.3M');

  ck('formatTokenUsageBadge shows only 7d when 24h is 0, and falls back to 24h when 7d is absent',
    wideOnly7d?.text === '7d 4M'
    && compactOnly24h?.text === '24h 1.2M');

  ck('formatTokenUsageBadge silently suppresses when agy_quota is active, data is empty, or input+output is 0',
    hasActiveAgyQuota(sampleAgyQuota) === true
    && agySuppressed === null
    && emptySuppressed === null
    && cacheOnlySuppressed === null);
}

// 5. Optional opencode_usage snapshot & context progress bar parsing
{
  const parsed = parseOpencodeUsage({
    observed_at: '2026-12-09T10:05:00Z',
    context_tokens: 64_000,
    context_limit: 200_000,
    session_input: 120_000,
    session_output: 18_000,
    session_cache_read: 9_000_000,
    cost_usd: 0.42,
  });
  const ctxZh = formatOpencodeContext(parsed, 'zh');
  const ctxEn = formatOpencodeContext(parsed, 'en');
  const ctxWarn = formatOpencodeContext({ ...parsed!, context_tokens: 140_000 }, 'zh');
  const ctxCrit = formatOpencodeContext({ ...parsed!, context_tokens: 180_000 }, 'zh');

  ck('parseOpencodeUsage & formatOpencodeContext compute 32% healthy, warning & critical context bars',
    parsed !== null
    && ctxZh?.label === '上下文 64K / 200K · 32%' && ctxZh.pct === 32 && ctxZh.tone === 'healthy'
    && ctxEn?.label === 'Context 64K / 200K · 32%'
    && ctxWarn?.tone === 'warning'
    && ctxCrit?.tone === 'critical');

  ck('extractOpencodeUsage reads config_snapshot fallback and hides cleanly when absent or limit=0',
    extractOpencodeUsage({ config_snapshot: { opencode_usage: { context_tokens: 10_000, context_limit: 100_000 } } })?.context_tokens === 10_000
    && formatOpencodeContext(parseOpencodeUsage({ context_tokens: 10_000, context_limit: 0 })) === null
    && parseOpencodeUsage(null) === null
    && parseOpencodeUsage({}) === null);

  ck('extractContextUsage reads runtime-agnostic context_usage (top-level & config_snapshot) and prefers it over legacy opencode_usage',
    extractContextUsage({
      context_usage: { observed_at: '2026-12-12T10:00:00Z', context_tokens: 174_254, context_limit: 258_400 },
      opencode_usage: { observed_at: '2026-12-12T09:00:00Z', context_tokens: 10_000, context_limit: 200_000 },
    })?.context_tokens === 174_254
    && extractContextUsage({
      config_snapshot: { context_usage: { context_tokens: 54_000, context_limit: 200_000 } },
    })?.context_tokens === 54_000
    && extractOpencodeUsage({
      context_usage: { context_tokens: 80_000, context_limit: 258_400 },
    })?.context_limit === 258_400);

  ck('hasRenderableTokenUsage respects Agy exclusivity and allows context-only OpenCode cards',
    hasRenderableTokenUsage(null, parsed, null) === true
    && hasRenderableTokenUsage(null, parsed, sampleAgyQuota) === false
    && hasRenderableTokenUsage(null, null, null) === false);
}

// 6. Bilingual i18n & screen/component wiring guards
{
  setLanguagePreference('zh');
  const zhTitle = t('token.usage.title');
  const zhCache = t('token.usage.cacheRead');
  const zhInput = t('token.usage.input');
  const zhOutput = t('token.usage.output');
  const zhCost = t('token.usage.cost');
  setLanguagePreference('en');
  const enTitle = t('token.usage.title');
  const enCache = t('token.usage.cacheRead');
  const enInput = t('token.usage.input');
  const enOutput = t('token.usage.output');
  const enCost = t('token.usage.cost');
  setLanguagePreference('zh');
  const i18nSrc = readFileSync(join(import.meta.dir, 'i18n-chat.ts'), 'utf8');
  ck('bilingual i18n keys exist for TokenUsageCard and engineer jargon cacheNote is removed',
    zhTitle === 'Token 用量' && zhCache === '缓存命中' && zhInput === '输入' && zhOutput === '输出' && zhCost === '费用'
    && enTitle === 'Token usage' && enCache === 'Cache read' && enInput === 'Input' && enOutput === 'Output' && enCost === 'Cost'
    && !i18nSrc.includes('单列，不计入总用量'));

  const root = join(import.meta.dir, '..');
  const cardSrc = readFileSync(join(root, 'src/TokenUsageCard.tsx'), 'utf8');
  const storeSrc = readFileSync(join(root, 'src/token-usage-store.ts'), 'utf8');
  const agentsSrc = readFileSync(join(root, 'src/AgentsScreen.tsx'), 'utf8');
  const chatSrc = readFileSync(join(root, 'src/ChatScreen.tsx'), 'utf8');
  const infoSrc = readFileSync(join(root, 'src/ChatInfoPanel.tsx'), 'utf8');
  const nodeSrc = readFileSync(join(root, 'src/NodeDetailScreen.tsx'), 'utf8');

  ck('TokenUsageCard supports 24h/7d toggle, brick-free hairline stat strip, optional cost & 3px context bar',
    cardSrc.includes('`${testID}-window-switch`')
    && cardSrc.includes('`${testID}-context`')
    && cardSrc.includes('height: 3')
    && cardSrc.includes('formatCostUsd')
    && cardSrc.includes('export function TokenUsageBadge')
    && !cardSrc.includes('token.usage.cacheNote')
    && !cardSrc.includes('panelDivider')
    && !cardSrc.includes('panelSwitchRow')
    && !cardSrc.includes('metricCell')
    && cardSrc.includes('statDivider')
    && cardSrc.includes('overviewRow'));

  const normCardSrc = cardSrc.replace(/\r\n?/g, '\n');
  const tokenPanelStyle = normCardSrc.match(/panelGroup:\s*\{[\s\S]*?\}/)?.[0] ?? '';
  const tokenPanelRow = normCardSrc.match(/panelRow:\s*\{[\s\S]*?\}/)?.[0] ?? '';
  const tokenPanelLabel = normCardSrc.match(/panelLabel:\s*\{[\s\S]*?\}/)?.[0] ?? '';
  const tokenPanelBody = normCardSrc.match(/panelBody:\s*\{[\s\S]*?\}/)?.[0] ?? '';
  ck('#6145 TokenUsageCard panel variant aligns with ChatInfoPanel groupCard (inset rounded card, 4-side hairline border, overflow hidden, light shadow & row typography)',
    tokenPanelStyle.includes('marginHorizontal: spacing.lg')
    && tokenPanelStyle.includes('borderRadius: radius.surface')
    && tokenPanelStyle.includes('borderWidth: StyleSheet.hairlineWidth')
    && tokenPanelStyle.includes('borderColor: colors.border')
    && tokenPanelStyle.includes('backgroundColor: colors.card')
    && tokenPanelStyle.includes("overflow: 'hidden'")
    && tokenPanelStyle.includes("shadowOnly('raised')")
    && !tokenPanelStyle.includes('borderTopWidth')
    && !tokenPanelStyle.includes('borderBottomWidth')
    && tokenPanelRow.includes('paddingHorizontal: spacing.md + 2')
    && tokenPanelBody.includes('paddingHorizontal: spacing.md + 2')
    && tokenPanelLabel.includes('fontSize: typeScale.body')
    && tokenPanelLabel.includes('fontWeight: weight.medium')
    && normCardSrc.includes('colors.groupedRowPressed')
    && normCardSrc.includes('const [panelExpanded, setPanelExpanded] = useState(false)')
    && normCardSrc.includes('testID={`${testID}-panel-toggle`}')
    && normCardSrc.includes('testID={`${testID}-panel-body`}'));

  ck('token-usage-store queries /api/token-usage with include_windows=1 fallback and multi-network scoping',
    storeSrc.includes('/api/token-usage')
    && storeSrc.includes("qs.set('include_windows', '1')")
    && storeSrc.includes('fetchAndMergeTokenUsage')
    && storeSrc.includes('mergeMultiNetworkTokenUsageIndexes'));

  ck('AgentsScreen, ChatScreen (unified header entry #6163), ChatInfoPanel & NodeDetailScreen wire network-scoped token usage',
    agentsSrc.includes('testID={`agent-token-usage-${item.alias}`}')
    && agentsSrc.includes('resolveSessionTokenUsage(item, tokenUsageIndex, cfg.networkId)')
    && agentsSrc.includes('sessionNetworkIds')
    && chatSrc.includes('testID="chat-header-context-ring"')
    && !chatSrc.includes('testID="chat-header-token-usage"')
    && chatSrc.includes('resolveSessionTokenUsage(')
    && infoSrc.includes('testID="chat-info-token-usage"')
    && nodeSrc.includes('testID="node-header-token-usage"')
    && nodeSrc.includes('testID="node-overview-token-usage"')
    && nodeSrc.includes('testID="node-model-token-usage"')
    && nodeSrc.includes('resolveSessionTokenUsage('));
}

// 7. #6045 B1 follow-up: partial window failures & dual failures never wipe cached data or show false-empty
await (async () => {
  // 7a. Combined include_windows=1 response finishes in a single round-trip
  let calls = 0;
  const combinedRes = await fetchAndMergeTokenUsage(
    emptyTokenUsageIndex(0),
    async (hours, includeWin) => {
      calls++;
      if (hours === 24 && includeWin) {
        return {
          ok: true,
          network_id: 'net_A',
          windows: {
            h24: { nodes: [{ node_id: 'n_1', alias: 'alpha', input_tokens: 400_000, output_tokens: 100_000, cache_read_tokens: 20_000_000 }] },
            d7: { nodes: [{ node_id: 'n_1', alias: 'alpha', input_tokens: 2_000_000, output_tokens: 500_000, cache_read_tokens: 90_000_000 }] },
          },
        };
      }
      return null;
    },
    'net_A',
    1000,
  );
  const alphaInit = resolveSessionTokenUsage({ node_id: 'n_1', alias: 'alpha', network_id: 'net_A' }, combinedRes.index);
  ck('B1: include_windows=1 populates both 24h & 7d in 1 request',
    calls === 1
    && combinedRes.changed
    && alphaInit?.h24?.total_tokens === 500_000
    && alphaInit?.d7?.total_tokens === 2_500_000
    && alphaInit?.h24Ready === true
    && alphaInit?.d7Ready === true);

  // 7b. 24h succeeds + 168h fails -> updates 24h AND preserves cached 7d without wiping it
  const h24OnlyUpdate = await fetchAndMergeTokenUsage(
    combinedRes.index,
    async (hours) => (hours === 24
      ? { ok: true, network_id: 'net_A', nodes: [{ node_id: 'n_1', alias: 'alpha', input_tokens: 600_000, output_tokens: 200_000 }] }
      : null),
    'net_A',
    2000,
  );
  const alphaAfterH24 = resolveSessionTokenUsage({ node_id: 'n_1', alias: 'alpha', network_id: 'net_A' }, h24OnlyUpdate.index);
  ck('B1: 24h success + 168h failure updates 24h while preserving cached 7d',
    h24OnlyUpdate.changed
    && alphaAfterH24?.h24?.total_tokens === 800_000
    && alphaAfterH24?.d7?.total_tokens === 2_500_000);

  // 7c. 24h fails + 168h succeeds -> updates 7d AND preserves cached 24h without wiping it
  const d7OnlyUpdate = await fetchAndMergeTokenUsage(
    h24OnlyUpdate.index,
    async (hours) => (hours === 168
      ? { ok: true, network_id: 'net_A', nodes: [{ node_id: 'n_1', alias: 'alpha', input_tokens: 3_000_000, output_tokens: 1_000_000 }] }
      : null),
    'net_A',
    3000,
  );
  const alphaAfterD7 = resolveSessionTokenUsage({ node_id: 'n_1', alias: 'alpha', network_id: 'net_A' }, d7OnlyUpdate.index);
  ck('B1: 24h failure + 168h success updates 7d while preserving cached 24h',
    d7OnlyUpdate.changed
    && alphaAfterD7?.h24?.total_tokens === 800_000
    && alphaAfterD7?.d7?.total_tokens === 4_000_000);

  // 7d. Both windows fail -> keeps existing cached index untouched
  const bothFailed = await fetchAndMergeTokenUsage(
    d7OnlyUpdate.index,
    async () => null,
    'net_A',
    4000,
  );
  ck('B1: dual window failure preserves existing cached index untouched',
    bothFailed.changed === false
    && bothFailed.index === d7OnlyUpdate.index
    && resolveSessionTokenUsage({ node_id: 'n_1', network_id: 'net_A' }, bothFailed.index)?.d7?.total_tokens === 4_000_000);

  // 7e. Cold start with 24h success + 168h failure marks d7Ready=false (no false-empty copy)
  const coldPartial = await fetchAndMergeTokenUsage(
    emptyTokenUsageIndex(0),
    async (hours) => (hours === 24
      ? { ok: true, network_id: 'net_A', nodes: [{ node_id: 'n_cold', alias: 'cold', input_tokens: 100_000, output_tokens: 50_000 }] }
      : null),
    'net_A',
    5000,
  );
  const coldEntry = resolveSessionTokenUsage({ node_id: 'n_cold', network_id: 'net_A' }, coldPartial.index);
  const cardSrc = readFileSync(join(import.meta.dir, 'TokenUsageCard.tsx'), 'utf8');
  ck('B1: cold partial failure marks missing window unready so TokenUsageCard avoids false-empty copy',
    coldEntry?.h24?.total_tokens === 150_000
    && coldEntry?.d7 === null
    && coldEntry?.h24Ready === true
    && coldEntry?.d7Ready === false
    && cardSrc.includes("t('token.usage.windowUnavailable')"));
})();

// 8. #6045 B3 follow-up: multi-network isolation & zero cross-network alias bleeding
{
  const netA = buildTokenUsageIndex(
    { ok: true, network_id: 'net_A', nodes: [{ node_id: 'n_a1', alias: 'assistant', input_tokens: 900_000, output_tokens: 300_000 }] },
    { ok: true, network_id: 'net_A', nodes: [{ node_id: 'n_a1', alias: 'assistant', input_tokens: 5_000_000, output_tokens: 2_300_000 }] },
    1000,
    'net_A',
  );
  const netB = buildTokenUsageIndex(
    { ok: true, network_id: 'net_B', nodes: [{ node_id: 'n_b1', alias: 'assistant', input_tokens: 150_000, output_tokens: 50_000 }] },
    { ok: true, network_id: 'net_B', nodes: [{ node_id: 'n_b1', alias: 'assistant', input_tokens: 700_000, output_tokens: 200_000 }] },
    1000,
    'net_B',
  );
  const multi = mergeMultiNetworkTokenUsageIndexes([netA, netB]);

  const hitA = resolveSessionTokenUsage({ alias: 'assistant', network_id: 'net_A' }, multi);
  const hitB = resolveSessionTokenUsage({ alias: 'assistant', network_id: 'net_B' }, multi);
  const missC = resolveSessionTokenUsage({ alias: 'assistant', network_id: 'net_C' }, multi);
  const wrongNetNodeId = resolveSessionTokenUsage({ node_id: 'n_a1', alias: 'assistant', network_id: 'net_B' }, multi);
  const unscopedAmbiguous = resolveSessionTokenUsage({ alias: 'assistant' }, multi);

  ck('B3: multi-network index resolves each network independently and NEVER leaks same-alias stats across networks',
    hitA?.h24?.total_tokens === 1_200_000 && hitA?.d7?.total_tokens === 7_300_000
    && hitB?.h24?.total_tokens === 200_000 && hitB?.d7?.total_tokens === 900_000
    && missC === null
    && wrongNetNodeId === null
    && unscopedAmbiguous === null,
    { hitA, hitB, missC, wrongNetNodeId, unscopedAmbiguous });
}

console.log(`${passed}/${total} passed`);
process.exit(passed === total ? 0 : 1);
