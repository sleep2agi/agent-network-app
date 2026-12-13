// #6054 — Unit tests for context ring geometry, honest dashed fallback (never fakes 0%),
// 24h smooth SVG area curve generation, 5-level GitHub heatmap classification,
// legacy Hub graceful degradation & ChatScreen / TokenUsageCard wiring guards.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildDailyHeatmap,
  buildHourlyAreaChart,
  computeContextRingState,
  contextRingArc,
  hasRenderableUsageSeries,
  heatmapCellColor,
  isUsageCapableRuntime,
  parseNodeTokenUsageSeries,
  resolveContextReadingStatus,
  resolveVizActiveTab,
  shouldShowContextRing,
  type TokenUsageDailyPoint,
  type TokenUsageHourlyPoint,
} from './token-usage-viz-model';
import type { AgyQuotaSnapshot } from './agy-quota-model';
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

// 1. Context ring state & honest dashed fallback (NEVER fake 0%)
{
  const missing = computeContextRingState(null);
  const zeroLimit = computeContextRingState({
    observed_at: null,
    context_tokens: 50_000,
    context_limit: 0,
    session_input: null,
    session_output: null,
    session_cache_read: null,
    cost_usd: null,
  });
  const missingTokens = computeContextRingState({
    observed_at: null,
    context_tokens: null,
    context_limit: 200_000,
    session_input: null,
    session_output: null,
    session_cache_read: null,
    cost_usd: null,
  });
  const negativeTokens = computeContextRingState({
    observed_at: null,
    context_tokens: -10,
    context_limit: 200_000,
    session_input: null,
    session_output: null,
    session_cache_read: null,
    cost_usd: null,
  });
  const nanLimit = computeContextRingState({
    observed_at: null,
    context_tokens: 100,
    context_limit: Number.NaN,
    session_input: null,
    session_output: null,
    session_cache_read: null,
    cost_usd: null,
  });
  const genuineZero = computeContextRingState({
    observed_at: '2026-12-12T12:00:00Z',
    context_tokens: 0,
    context_limit: 200_000,
    session_input: null,
    session_output: null,
    session_cache_read: null,
    cost_usd: null,
  });

  ck('missing or invalid context usage yields hasData=false with "—" (never fakes 0%), while genuine 0 / limit reads as 0%',
    missing.hasData === false && missing.pct === null && missing.pctText === '—' && missing.tone === 'empty'
    && zeroLimit.hasData === false && zeroLimit.pctText === '—'
    && missingTokens.hasData === false && missingTokens.pctText === '—'
    && negativeTokens.hasData === false && negativeTokens.pctText === '—'
    && nanLimit.hasData === false && nanLimit.pctText === '—'
    && genuineZero.hasData === true && genuineZero.pct === 0 && genuineZero.ratio === 0 && genuineZero.pctText === '0%' && genuineZero.compactText === '0 / 200K · 0%');

  const healthy = computeContextRingState({
    observed_at: '2026-12-09T12:00:00Z',
    context_tokens: 64_000,
    context_limit: 200_000,
    session_input: null,
    session_output: null,
    session_cache_read: null,
    cost_usd: null,
  });
  const at75 = computeContextRingState({
    observed_at: null,
    context_tokens: 150_000,
    context_limit: 200_000,
    session_input: null,
    session_output: null,
    session_cache_read: null,
    cost_usd: null,
  });
  const warning = computeContextRingState({
    observed_at: null,
    context_tokens: 152_000,
    context_limit: 200_000,
    session_input: null,
    session_output: null,
    session_cache_read: null,
    cost_usd: null,
  });
  const critical = computeContextRingState({
    observed_at: null,
    context_tokens: 184_000,
    context_limit: 200_000,
    session_input: null,
    session_output: null,
    session_cache_read: null,
    cost_usd: null,
  });
  const overflow = computeContextRingState({
    observed_at: null,
    context_tokens: 260_000,
    context_limit: 200_000,
    session_input: null,
    session_output: null,
    session_cache_read: null,
    cost_usd: null,
  });

  ck('context ring computes exact ratio, pct, compact label & #6054 thresholds (<=75 healthy, >75 warning, >90 critical)',
    healthy.hasData && healthy.pct === 32 && healthy.tone === 'healthy' && healthy.compactText === '64K / 200K · 32%'
    && at75.hasData && at75.pct === 75 && at75.tone === 'healthy'
    && warning.hasData && warning.pct === 76 && warning.tone === 'warning'
    && critical.hasData && critical.pct === 92 && critical.tone === 'critical'
    && overflow.hasData && overflow.pct === 100 && overflow.ratio === 1 && overflow.tone === 'critical');

  const arcEmpty = contextRingArc(24, 2.2, null);
  const arcHalf = contextRingArc(24, 2.2, 0.5);
  const arcFull = contextRingArc(24, 2.2, 1);
  ck('contextRingArc computes finite SVG radius, circumference & strokeDashoffset',
    arcHalf.r > 0
    && Math.abs(arcHalf.dashOffset - arcHalf.circumference / 2) < 1e-6
    && Math.abs(arcFull.dashOffset) < 1e-6
    && Math.abs(arcEmpty.dashOffset - arcEmpty.circumference) < 1e-6);
}

// 2. Visibility predicate (shouldShowContextRing) & panel status (#6149)
{
  const agyOk: AgyQuotaSnapshot = {
    status: 'ok',
    observed_at: '2026-12-09T10:00:00Z',
    active_group: 'Gemini Models',
    weekly_remaining_pct: 64,
    weekly_reset_at: null,
    five_hour_remaining_pct: 82,
    five_hour_reset_at: null,
    groups: [],
  };
  const validCtx = {
    observed_at: '2026-12-12T10:00:00Z',
    context_tokens: 40_000,
    context_limit: 200_000,
    session_input: null,
    session_output: null,
    session_cache_read: null,
    cost_usd: null,
  };
  const zeroCtx = { ...validCtx, context_tokens: 0 };
  const sampleTokenUsage = {
    node_id: 'n1',
    alias: 'oc',
    h24: { input_tokens: 100, output_tokens: 50, total_tokens: 150, cache_read_tokens: 0, turns: 1, cost_usd: 0, models: 1, first_hour: null, last_hour: null },
    d7: { input_tokens: 900_000, output_tokens: 40_000, total_tokens: 940_000, cache_read_tokens: 0, turns: 5, cost_usd: 0, models: 1, first_hour: null, last_hour: null },
  };
  ck('#6149 shouldShowContextRing renders ONLY when credible context ratio exists (incl. real 0%); 7d token usage, AGY quota, or runtime alone NEVER show empty ring',
    isUsageCapableRuntime('opencode-cli')
    && isUsageCapableRuntime('claude-code-cli')
    && isUsageCapableRuntime('codex-app-server')
    && !isUsageCapableRuntime('antigravity-acp')
    && shouldShowContextRing({ runtime: 'opencode-cli', opencodeUsage: validCtx, tokenUsage: null, agyQuota: null }) === true
    && shouldShowContextRing({ runtime: 'opencode-cli', opencodeUsage: zeroCtx, tokenUsage: null, agyQuota: null }) === true
    && shouldShowContextRing({ runtime: 'opencode-cli', opencodeUsage: null, tokenUsage: null, agyQuota: null }) === false
    && shouldShowContextRing({ runtime: 'opencode-cli', opencodeUsage: null, tokenUsage: sampleTokenUsage, agyQuota: null }) === false
    && shouldShowContextRing({ runtime: 'antigravity-acp', opencodeUsage: null, tokenUsage: null, agyQuota: agyOk }) === false
    && shouldShowContextRing({ runtime: null, opencodeUsage: null, tokenUsage: null, agyQuota: null }) === false);

  ck('#6149 resolveContextReadingStatus cleanly separates ready (incl. 0%), empty ("暂无上下文读数"), and unsupported ("不支持")',
    resolveContextReadingStatus({ opencodeUsage: validCtx, runtime: 'opencode-cli' }).kind === 'ready'
    && resolveContextReadingStatus({ opencodeUsage: zeroCtx, runtime: 'opencode-cli' }).kind === 'ready'
    && resolveContextReadingStatus({ opencodeUsage: null, runtime: 'opencode-cli' }).kind === 'empty'
    && resolveContextReadingStatus({ opencodeUsage: null, runtime: null }).kind === 'empty'
    && resolveContextReadingStatus({ opencodeUsage: null, runtime: 'antigravity-acp', agyQuota: agyOk }).kind === 'unsupported'
    && resolveContextReadingStatus({ opencodeUsage: null, runtime: null, agyQuota: agyOk }).kind === 'unsupported');
}

// 3. Hub #6053 series parser & legacy Hub graceful degradation
{
  const legacy = parseNodeTokenUsageSeries({
    ok: true,
    network_id: 'net_1',
    nodes: [{ node_id: 'n1', alias: 'oc', input_tokens: 500, output_tokens: 200, cache_read_tokens: 9000 }],
  }, { nodeId: 'n1', alias: 'oc', networkId: 'net_1', fetchedAt: 1000 });
  ck('legacy Hub payload without hourly_24h / daily_30d degrades gracefully with null series and no renderable chart',
    legacy !== null
    && legacy.hourly_24h === null
    && legacy.daily_30d === null
    && hasRenderableUsageSeries(legacy) === false
    && legacy.h24?.total_tokens === 700);

  const seriesPayload = {
    ok: true,
    network_id: 'net_1',
    hourly_24h: [
      { hour: '2026-12-09T00', input_tokens: 1000, output_tokens: 500, total_tokens: 999_999, cache_read_tokens: 80_000, cost_usd: 0.02 },
      { hour: '2026-12-09T01', input_tokens: 0, output_tokens: 0, total_tokens: 0, cache_read_tokens: 0, cost_usd: 0 },
    ],
    daily_30d: [
      { date: '2026-12-08', input_tokens: 20_000, output_tokens: 5_000, total_tokens: 500_000, cache_read_tokens: 1_000_000, cost_usd: 0.3, active_nodes: 1 },
      { date: '2026-12-09', input_tokens: 40_000, output_tokens: 10_000, total_tokens: 50_000, cache_read_tokens: 2_000_000, cost_usd: 0.6, active_nodes: 1 },
    ],
  };
  const parsed = parseNodeTokenUsageSeries(seriesPayload, { nodeId: 'n1', fetchedAt: 2000 });
  ck('parseNodeTokenUsageSeries parses hourly_24h & daily_30d and enforces total_tokens = input + output',
    parsed !== null
    && hasRenderableUsageSeries(parsed) === true
    && parsed.hourly_24h?.length === 2
    && parsed.hourly_24h[0].total_tokens === 1500
    && parsed.hourly_24h[0].cache_read_tokens === 80_000
    && parsed.daily_30d?.length === 2
    && parsed.daily_30d[0].total_tokens === 25_000
    && parsed.daily_30d[1].total_tokens === 50_000);
}

// 4. 24h smooth SVG area curve generation (monotone, bounded, NaN-free)
{
  const hours: TokenUsageHourlyPoint[] = Array.from({ length: 24 }, (_, i) => ({
    hour: `2026-12-09T${String(i).padStart(2, '0')}`,
    input_tokens: i % 4 === 0 ? (i + 1) * 1000 : 0,
    output_tokens: i % 4 === 0 ? 500 : 0,
    total_tokens: i % 4 === 0 ? (i + 1) * 1000 + 500 : 0,
    cache_read_tokens: 0,
    cost_usd: 0,
  }));
  const chart = buildHourlyAreaChart(hours, { width: 260, height: 56, padX: 4, padTop: 6, padBottom: 4 });
  ck('buildHourlyAreaChart produces smooth cubic Bezier stroke & closed area paths within bounds',
    chart.points.length === 24
    && chart.hasAnyUsage === true
    && chart.maxTokens === 21_500
    && chart.linePath.startsWith('M ')
    && chart.linePath.includes(' C ')
    && chart.areaPath.endsWith(' Z')
    && !chart.linePath.includes('NaN')
    && !chart.areaPath.includes('NaN')
    && chart.points.every(pt => pt.y >= 6 - 0.01 && pt.y <= 52 + 0.01));

  const flatZero = buildHourlyAreaChart(
    hours.map(h => ({ ...h, input_tokens: 0, output_tokens: 0, total_tokens: 0 })),
    { width: 260, height: 56 },
  );
  ck('buildHourlyAreaChart handles all-zero 24h buckets without NaN or divide-by-zero',
    flatZero.hasAnyUsage === false
    && flatZero.maxTokens === 0
    && flatZero.linePath.startsWith('M ')
    && !flatZero.linePath.includes('NaN'));
}

// 5. 30d GitHub Contribution 5-level heatmap classification & light/dark palette
{
  const days: TokenUsageDailyPoint[] = Array.from({ length: 30 }, (_, i) => {
    const val = i < 10 ? 0 : (i - 9) * 5_000; // 10 zero days, 20 ascending positive days up to 100K
    return {
      date: `2026-11-${String((i % 30) + 1).padStart(2, '0')}`,
      input_tokens: val,
      output_tokens: 0,
      total_tokens: val,
      cache_read_tokens: 0,
      cost_usd: 0,
    };
  });
  const hm = buildDailyHeatmap(days);
  const levelsSeen = new Set(hm.cells.map(c => c.level));
  ck('buildDailyHeatmap classifies 30 days into all 5 levels (0..4), counts active days & assigns max day level 4',
    hm.cells.length === 30
    && hm.activeDays === 20
    && hm.maxTokens === 100_000
    && hm.cells[0].level === 0
    && hm.cells[29].level === 4
    && levelsSeen.has(0) && levelsSeen.has(1) && levelsSeen.has(2) && levelsSeen.has(3) && levelsSeen.has(4));

  const lightPalette = ([0, 1, 2, 3, 4] as const).map(l => heatmapCellColor(l, 'light'));
  const darkPalette = ([0, 1, 2, 3, 4] as const).map(l => heatmapCellColor(l, 'dark'));
  ck('heatmapCellColor returns 5 distinct colors in both light and dark themes',
    new Set(lightPalette).size === 5
    && new Set(darkPalette).size === 5
    && lightPalette[4] !== darkPalette[4]);
}

// 6. Bilingual i18n & screen/component wiring guards
{
  setLanguagePreference('zh');
  const zhTitle = t('token.context.title');
  const zhEmpty = t('token.context.emptyAll');
  setLanguagePreference('en');
  const enTitle = t('token.context.title');
  const enEmpty = t('token.context.emptyAll');
  setLanguagePreference('zh');
  ck('bilingual i18n keys exist for context usage popover & charts (legacy engineering lecture copy removed)',
    zhTitle.includes('上下文') && zhEmpty === '暂无上下文或用量数据'
    && enTitle.toLowerCase().includes('context') && enEmpty.length > 10
    && t('token.context.unreported') === 'token.context.unreported');

  const root = join(import.meta.dir, '..');
  const chatSrc = readFileSync(join(root, 'src/ChatScreen.tsx'), 'utf8');
  const popoverSrc = readFileSync(join(root, 'src/ChatContextPopover.tsx'), 'utf8');
  const chartsSrc = readFileSync(join(root, 'src/TokenUsageCharts.tsx'), 'utf8');
  const cardSrc = readFileSync(join(root, 'src/TokenUsageCard.tsx'), 'utf8');
  const storeSrc = readFileSync(join(root, 'src/token-usage-store.ts'), 'utf8');
  const infoSrc = readFileSync(join(root, 'src/ChatInfoPanel.tsx'), 'utf8');
  const nodeSrc = readFileSync(join(root, 'src/NodeDetailScreen.tsx'), 'utf8');

  ck('token-usage-store adds on-demand include_series=1 fetcher with per-node cache',
    storeSrc.includes("qs.set('include_series', '1')")
    && storeSrc.includes('useNodeTokenUsageSeries')
    && storeSrc.includes('parseNodeTokenUsageSeries'));

  ck('ChatScreen wires ChatContextRingButton before ⋯ and mounts ChatContextPopover',
    chatSrc.includes('<ChatContextRingButton')
    && chatSrc.includes('<ChatContextPopover')
    && chatSrc.indexOf('<ChatContextRingButton') < chatSrc.indexOf('testID="chat-header-more"'));

  ck('#6163 ChatContextPopover & TokenUsageCharts eliminate dashed placeholder ring, use linear bar + single period switcher & keep 24h curve / 30d heatmap',
    chartsSrc.includes("from 'react-native-svg'")
    && chartsSrc.includes('if (!state.hasData) return null;')
    && !chartsSrc.includes('dashPattern')
    && chartsSrc.includes('buildHourlyAreaChart')
    && chartsSrc.includes('buildDailyHeatmap')
    && popoverSrc.includes('useNodeTokenUsageSeriesState')
    && popoverSrc.includes('resolveChatContextPopoverModel')
    && popoverSrc.includes('<HourlyUsageCurve'));

  ck('TokenUsageCard reuses TokenUsageVizPanel and receives cfg/nodeId/networkId from ChatInfoPanel & NodeDetailScreen',
    cardSrc.includes('useNodeTokenUsageSeries')
    && cardSrc.includes('<TokenUsageVizPanel')
    && cardSrc.includes('styles.statStrip')
    && !cardSrc.includes('styles.metricCell')
    && infoSrc.includes('nodeId={nodeId}')
    && nodeSrc.includes('cfg={cfg}'));

  // 7. TokenUsageVizPanel default 24h tab derivation (including after initial series=null loading frame)
  const sampleH: TokenUsageHourlyPoint[] = [{ hour: '2026-12-09T12:00:00Z', input_tokens: 100, output_tokens: 50, total_tokens: 150, cache_read_tokens: 0, cost_usd: 0 }];
  const sampleD: TokenUsageDailyPoint[] = [{ date: '2026-12-09', input_tokens: 100, output_tokens: 50, total_tokens: 150, cache_read_tokens: 0, cost_usd: 0 }];
  ck('resolveVizActiveTab defaults to 24h when series is null and stays on 24h once both 24h & 30d arrive',
    resolveVizActiveTab(null, null) === '24h'
    && resolveVizActiveTab(null, { hourly_24h: sampleH, daily_30d: sampleD }) === '24h'
    && resolveVizActiveTab(null, { hourly_24h: [], daily_30d: sampleD }) === '30d'
    && resolveVizActiveTab('30d', { hourly_24h: sampleH, daily_30d: sampleD }) === '30d'
    && resolveVizActiveTab('30d', { hourly_24h: sampleH, daily_30d: [] }) === '24h'
    && chartsSrc.includes('useState<TokenUsageVizTab | null>(null)')
    && chartsSrc.includes('resolveVizActiveTab(preferredTab, series)'));
}

console.log(`${passed}/${total} passed`);
if (passed < total) process.exit(1);
