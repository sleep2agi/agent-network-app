// @ts-nocheck -- repository test scripts run directly under Bun.
// #6721 / #6775 — 聊天单轮 Token/三态费用与当前会话累计完整单测：
// 覆盖三态费用分列、unknown 绝不充 $0、reasoning 不双计、重试/多轮汇总、切会话/切账号缓存隔离、
// 历史缺数 has_turn_usage=false 与老 Hub 404 静默隐藏、首屏非阻塞调度、双语 i18n 与组件渲染。
// run: bun src/turn-token-usage.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mock } from 'bun:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  clearTurnTokenUsageCache,
  fetchSessionTurnTokenUsage,
  fetchTaskTurnTokenUsage,
  formatCharge,
  chargeValue,
  formatCompactTokenCount,
  formatOutputWithReasoning,
  formatTurnUsageCompactLine,
  formatUsdAmount,
  isTurnUsageUnsupported,
  normalizeTurnTokenUsageSummary,
  peekSessionTurnTokenUsage,
  peekTaskTurnTokenUsage,
  resolveTurnCostDisplay,
  turnAmounts,
  repliedUsageIds,
  schedulePostFirstPaint,
  type SessionTurnTokenUsage,
  type TaskTurnTokenUsage,
  type TurnTokenUsageSummary,
} from './turn-token-usage';
import { setLanguagePreference, t } from './i18n';
import { turnTokenUsageTranslations } from './i18n-turn-token-usage';
import type { HubConfig } from './api';

let pass = 0;
let total = 0;
const ck = (name: string, cond: boolean, detail?: unknown) => {
  total++;
  if (cond) {
    pass++;
    console.log('✅', name);
  } else {
    console.error('❌', name, detail ?? '');
  }
};

const baseSummary = (over: Partial<TurnTokenUsageSummary> = {}): TurnTokenUsageSummary => ({
  has_turn_usage: true,
  turn_count: 1,
  uncached_input_tokens: 2200,
  cache_read_tokens: 10000,
  total_input_tokens: 12200,
  output_tokens: 2000,
  reasoning_tokens: 600,
  reasoning_included_in_output: true,
  total_tokens: 4200,
  total_tokens_with_cache: 14200,
  cache_hit_ratio: 10000 / 12200,
  actual_cost_usd: null,
  estimated_cost_usd: null,
  api_equivalent_usd: null,
  pricing_status: 'known',
  priced_turn_count: 1,
  unpriced_turn_count: 0,
  billing_modes: ['subscription'],
  by_model: [],
  ...over,
});

// 1. Anti-double-count invariants: total_input = uncached + cache; reasoning included in output (NEVER added twice)
{
  const norm = normalizeTurnTokenUsageSummary({
    has_turn_usage: true,
    turn_count: 2,
    uncached_input_tokens: 3000,
    cache_read_tokens: 9000,
    output_tokens: 2000,
    reasoning_tokens: 600,
    pricing_status: 'known',
    api_equivalent_usd: 0.04,
  });
  setLanguagePreference('zh');
  const outZh = formatOutputWithReasoning(2000, 600, t);
  setLanguagePreference('en');
  const outEn = formatOutputWithReasoning(2000, 600, t);
  setLanguagePreference('zh');

  ck('严防双计：total_input = uncached + cache，output 已包含 reasoning 不二次相加',
    norm !== null
    && norm.total_input_tokens === 12000
    && norm.output_tokens === 2000
    && norm.reasoning_tokens === 600
    && norm.reasoning_included_in_output === true
    && norm.total_tokens === 5000
    && norm.total_tokens_with_cache === 14000
    && outZh === '2k（含思考 600）'
    && outEn === '2k (incl. 600 reasoning)'
    && !outZh.includes('2.6k'));
}

// 2. Three-state cost priority & unknown NEVER rendered as $0 / $0.00
{
  setLanguagePreference('zh');
  const actual = baseSummary({ actual_cost_usd: 0.08, estimated_cost_usd: 0.09, api_equivalent_usd: 0.12, pricing_status: 'known', billing_modes: ['api'] });
  const estimated = baseSummary({ actual_cost_usd: null, estimated_cost_usd: 0.09, api_equivalent_usd: 0.12, pricing_status: 'known', billing_modes: ['api'] });
  const equiv = baseSummary({ actual_cost_usd: null, estimated_cost_usd: null, api_equivalent_usd: 0.04, pricing_status: 'known', billing_modes: ['subscription'] });
  const unknown = baseSummary({ actual_cost_usd: null, estimated_cost_usd: null, api_equivalent_usd: null, pricing_status: 'unknown', priced_turn_count: 0, unpriced_turn_count: 1 });
  const unknownZeroGuard = baseSummary({ actual_cost_usd: null, estimated_cost_usd: 0, api_equivalent_usd: 0, pricing_status: 'unknown', priced_turn_count: 0, unpriced_turn_count: 1 });
  const partial = baseSummary({ actual_cost_usd: null, estimated_cost_usd: null, api_equivalent_usd: 0.11, pricing_status: 'partial', turn_count: 3, priced_turn_count: 2, unpriced_turn_count: 1 });

  const actualLine = formatTurnUsageCompactLine(actual, t);
  const estLine = formatTurnUsageCompactLine(estimated, t);
  const equivLine = formatTurnUsageCompactLine(equiv, t);
  const unknownLine = formatTurnUsageCompactLine(unknown, t);
  const unknownZeroLine = formatTurnUsageCompactLine(unknownZeroGuard, t);
  const partialLine = formatTurnUsageCompactLine(partial, t);

  ck('三态费用优先级正确（实付 > API 估算 > 订阅 API 等效），partial 显式标注含未定价',
    resolveTurnCostDisplay(actual).kind === 'actual' && actualLine.includes('实付 $0.08')
    && resolveTurnCostDisplay(estimated).kind === 'estimated' && estLine.includes('估算 ≈ $0.09')
    && resolveTurnCostDisplay(equiv).kind === 'api_equivalent' && equivLine.includes('API 等效 ≈ $0.04')
    && resolveTurnCostDisplay(partial).partial === true && partialLine.includes('含未定价')
    && formatCompactTokenCount(14200) === '14.2k'
    && formatUsdAmount(0.0042) === '$0.0042');

  ck('pricing_status=unknown 明确显示「价格未知」且严禁格式化成 $0 或 $0.00',
    resolveTurnCostDisplay(unknown).kind === 'unknown'
    && resolveTurnCostDisplay(unknown).formattedUsd === null
    && unknownLine.includes('价格未知') && !unknownLine.includes('$0')
    && resolveTurnCostDisplay(unknownZeroGuard).kind === 'unknown'
    && unknownZeroLine.includes('价格未知') && !unknownZeroLine.includes('$0'));
}

{
  setLanguagePreference('zh');
  const cny = normalizeTurnTokenUsageSummary({
    ...baseSummary(), estimated_cost_cny: 0.03,
    by_model: [{ ...baseSummary(), model: 'custom', api_equivalent_cny: 0 }],
  })!;
  const mixed = { ...cny, actual_cost_usd: 1.25, api_equivalent_cny: 0 };
  const tiny = turnAmounts({ ...cny, actual_cost_usd: 3e-7, estimated_cost_usd: 3e-7,
    estimated_cost_cny: 3e-7, api_equivalent_usd: 3e-7, api_equivalent_cny: 3e-7 });
  for (const language of ['zh', 'en'] as const) {
    setLanguagePreference(language);
    ck(`微额提示不同时出现约等于与小于，零值和边界可区分（${language}）`,
      tiny.length === 5 && tiny.every(({ kind, formatted, currency }) => {
        const label = formatCharge(kind, formatted, t);
        const bound = currency === 'USD' ? '<$0.000001' : '<¥0.000001';
        return label.includes(bound) && !label.includes('≈') && chargeValue(kind, formatted) === bound;
      }) && formatUsdAmount(0) === '$0.00' && formatUsdAmount(1e-6) === '$0.000001');
  }
  setLanguagePreference('zh');
  ck('人民币任务按原币种显示，模型真零值与未定价不混淆',
    formatTurnUsageCompactLine(cny, t).includes('估算 ≈ ¥0.03')
    && resolveTurnCostDisplay(cny).formattedUsd === null
    && turnAmounts(cny.by_model[0]!)[0]?.formatted === '¥0.00'
    && turnAmounts({ ...cny, pricing_status: 'unknown' }).length === 0);
  ck('跨币种会话不换汇，摘要以实付为先，明细保留估算与订阅等效',
    formatTurnUsageCompactLine(mixed, t).includes('实付 $1.25 · 另 2 项')
    && turnAmounts(mixed).map(r => r.formatted).join('/') === '$1.25/¥0.03/¥0.00');
}

// 3. REST contract (task & session), multi-turn/retry summary, historical has_turn_usage=false, legacy 404 circuit-breaker, cross-account/session cache isolation
{
  clearTurnTokenUsageCache();
  const prevFetch = globalThis.fetch;
  const cfgA: HubConfig = { serverUrl: 'https://hub-a.example', token: 'utok_a', networkId: 'net_1' };
  const cfgB: HubConfig = { serverUrl: 'https://hub-a.example', token: 'utok_b', networkId: 'net_1' };
  const cfgOld: HubConfig = { serverUrl: 'https://hub-old.example', token: 'utok_old', networkId: 'net_1' };
  const urls: string[] = [];

  try {
    globalThis.fetch = (async (url: string) => {
      const u = String(url);
      urls.push(u);
      if (u.startsWith('https://hub-old.example')) {
        return new Response('Not Found', { status: 404 });
      }
      if (u.includes('/api/tasks/task_hist/token-usage')) {
        return new Response(JSON.stringify({ ok: true, network_id: 'net_1', task_id: 'task_hist', has_turn_usage: false, turn_count: 0 }), { status: 200 });
      }
      if (u.includes('/api/tasks/task_retry/token-usage')) {
        return new Response(JSON.stringify({
          ok: true,
          network_id: 'net_1',
          task_id: 'task_retry',
          has_turn_usage: true,
          turn_count: 3,
          uncached_input_tokens: 4500,
          cache_read_tokens: 15500,
          total_input_tokens: 20000,
          output_tokens: 3200,
          reasoning_tokens: 900,
          reasoning_included_in_output: true,
          total_tokens: 7700,
          total_tokens_with_cache: 23200,
          cache_hit_ratio: 0.775,
          actual_cost_usd: null,
          estimated_cost_usd: null,
          api_equivalent_usd: 0.06,
          pricing_status: 'known',
          priced_turn_count: 3,
          unpriced_turn_count: 0,
          billing_modes: ['subscription'],
          by_model: [{
            model: 'claude-sonnet-4',
            billing_mode: 'subscription',
            turn_count: 3,
            uncached_input_tokens: 4500,
            cache_read_tokens: 15500,
            total_input_tokens: 20000,
            output_tokens: 3200,
            reasoning_tokens: 900,
            total_tokens: 7700,
            total_tokens_with_cache: 23200,
            actual_cost_usd: null,
            estimated_cost_usd: null,
            api_equivalent_usd: 0.06,
            pricing_status: 'known',
          }],
        }), { status: 200 });
      }
      if (u.includes('/api/sessions/token-usage')) {
        const parsed = new URL(u);
        const sk = parsed.searchParams.get('session_key') ?? '';
        const tasks = sk === 'sess_1' ? 2 : 5;
        return new Response(JSON.stringify({
          ok: true,
          network_id: 'net_1',
          node_id: 'node_1',
          session_key: sk,
          task_count: tasks,
          has_turn_usage: true,
          turn_count: tasks * 2,
          uncached_input_tokens: tasks * 1000,
          cache_read_tokens: tasks * 4000,
          total_input_tokens: tasks * 5000,
          output_tokens: tasks * 800,
          reasoning_tokens: tasks * 200,
          reasoning_included_in_output: true,
          total_tokens: tasks * 1800,
          total_tokens_with_cache: tasks * 5800,
          cache_hit_ratio: 0.8,
          actual_cost_usd: null,
          estimated_cost_usd: null,
          api_equivalent_usd: tasks * 0.03,
          pricing_status: 'known',
          priced_turn_count: tasks * 2,
          unpriced_turn_count: 0,
          billing_modes: ['subscription'],
          by_model: [],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: false }), { status: 500 });
    }) as any;

    const hist = await fetchTaskTurnTokenUsage(cfgA, 'net_1', 'task_hist');
    const retryTask = await fetchTaskTurnTokenUsage(cfgA, 'net_1', 'task_retry');
    const sess1 = await fetchSessionTurnTokenUsage(cfgA, 'net_1', 'node_1', 'sess_1');
    const sess2 = await fetchSessionTurnTokenUsage(cfgA, 'net_1', 'node_1', 'sess_2');

    // Old Hub 404 circuit breaker: second request should NOT hit fetch
    const beforeOld = urls.length;
    const old1 = await fetchTaskTurnTokenUsage(cfgOld, 'net_1', 't1');
    const old2 = await fetchSessionTurnTokenUsage(cfgOld, 'net_1', 'node_1', 'sess_1');
    const oldFetches = urls.length - beforeOld;

    ck('历史缺数 has_turn_usage=false 静默返回 null，多轮重试任务与不同会话累计精确独立缓存',
      hist === null
      && peekTaskTurnTokenUsage(cfgA, 'net_1', 'task_hist') === null
      && retryTask?.turn_count === 3 && retryTask.by_model.length === 1
      && sess1?.task_count === 2 && sess2?.task_count === 5
      && peekSessionTurnTokenUsage(cfgA, 'net_1', 'node_1', 'sess_1')?.task_count === 2
      && peekSessionTurnTokenUsage(cfgA, 'net_1', 'node_1', 'sess_2')?.task_count === 5);

    ck('切账号/切网络严格隔离缓存，老 Hub 404 静默降级并熔断避免重复请求',
      peekTaskTurnTokenUsage(cfgB, 'net_1', 'task_retry') === undefined
      && peekTaskTurnTokenUsage(cfgA, 'net_2', 'task_retry') === undefined
      && peekSessionTurnTokenUsage(cfgB, 'net_1', 'node_1', 'sess_1') === undefined
      && old1 === null && old2 === null && isTurnUsageUnsupported(cfgOld, 'net_1') && oldFetches === 1);
  } finally {
    globalThis.fetch = prevFetch;
    clearTurnTokenUsageCache();
  }
}

// 4. First-paint non-blocking scheduler (anet-chat-first-paint)
{
  let scheduled: (() => void) | null = null;
  let cleared = false;
  let ran = 0;
  const fakeTimer = {
    setTimeout: (fn: () => void, _ms: number) => { scheduled = fn; return 42 as any; },
    clearTimeout: () => { cleared = true; scheduled = null; },
  };

  // Before first paint (ready=false): must NOT schedule or run
  schedulePostFirstPaint(false, 120, () => { ran++; }, fakeTimer);
  const blockedBeforeFirstPaint = scheduled === null && ran === 0;

  // After first paint (ready=true): deferred asynchronously, cancellable on switch/unmount
  const cancel = schedulePostFirstPaint(true, 120, () => { ran++; }, fakeTimer);
  const deferredNotSync = scheduled !== null && ran === 0;
  cancel();
  const cancelledCleanly = cleared && scheduled === null;

  schedulePostFirstPaint(true, 120, () => { ran++; }, fakeTimer);
  scheduled?.();
  ck('首屏非阻塞调度：首屏落地前绝不触发请求，落地后异步延后且切会话/卸载可立即取消',
    blockedBeforeFirstPaint && deferredNotSync && cancelledCleanly && ran === 1);
}

// Web timer methods are Web IDL operations and reject the wrong receiver.
{
  const originalStart = globalThis.setTimeout, originalStop = globalThis.clearTimeout;
  const seen: boolean[] = [];
  try {
    globalThis.setTimeout = function () { seen.push(this === globalThis); return 1; };
    globalThis.clearTimeout = function () { seen.push(this === globalThis); };
    schedulePostFirstPaint(true, 100, () => {})();
  } finally {
    globalThis.setTimeout = originalStart;
    globalThis.clearTimeout = originalStop;
  }
  ck('浏览器计时器的注册和取消必须保留全局对象接收者', seen.length === 2 && seen.every(Boolean));
}

// The inverted chat list starts with the newest row, even after pagination.
{
  const rows = Array.from({ length: 25 }, (_, i) => ({ task_id: 't' + (25 - i), result: 'ok' }));
  const ids = repliedUsageIds([
    { task_id: 'pending', _pending: true, result: 'draft' },
    { task_id: 'outbound', from_name: 'agent', to_name: 'other', result: 'ok' },
    { task_id: 'foreign', network_id: 'net_2', result: 'ok' },
    rows[0], ...rows,
  ], 'agent', 'net_1');
  ck('倒序聊天优先查最新 12 条，跳过重复、跨网和出站任务，支持上滑到历史',
    ids.length === 12 && ids[0] === 't25' && ids[11] === 't14'
    && repliedUsageIds(rows, 'agent', 'net_1', 22).join(',') === 't3,t2,t1');
}

{
  const cfg = { serverUrl: 'https://fixture.invalid', token: 'fixture' };
  const prev = globalThis.fetch;
  clearTurnTokenUsageCache();
  try {
    const get = (id: string, signal?: AbortSignal) => fetchTaskTurnTokenUsage(cfg, 'net', id, { signal });
    const session = (id: string, signal?: AbortSignal) => fetchSessionTurnTokenUsage(cfg, 'net', 'node', id, { signal });
    const reply = { ok: true, network_id: 'net', task_id: 'ok', node_id: 'node', session_key: 'S',
      has_turn_usage: true, output_tokens: 60, turn_count: 1 };
    globalThis.fetch = async url => String(url).includes('missing')
      ? Response.json({ error: String(url).includes('/tasks/') ? 'task_not_found' : 'node_not_found' }, { status: 404 })
      : Response.json(reply);
    ck('单个任务或节点 404 不得禁用整个网络的用量统计',
      await get('missing') === null && await session('missing') === null
      && !isTurnUsageUnsupported(cfg, 'net') && (await get('ok'))?.output_tokens === 60);
    ck('同网不同任务和会话的响应不进缓存',
      await get('other') === null && await session('other') === null
      && peekTaskTurnTokenUsage(cfg, 'net', 'other') === undefined
      && peekSessionTurnTokenUsage(cfg, 'net', 'node', 'other') === undefined);
    clearTurnTokenUsageCache();
    let release: () => void;
    const delayed = new Promise<void>(resolve => { release = resolve; });
    globalThis.fetch = async () => { await delayed; return Response.json(reply); };
    const ctrl = new AbortController();
    const old = Promise.all([get('ok', ctrl.signal), session('S', ctrl.signal)]);
    ctrl.abort();
    globalThis.fetch = async () => Response.json({ ...reply, output_tokens: 90 });
    await Promise.all([get('ok'), session('S')]);
    release!();
    ck('A→B→A 后即使底层忽略 abort，旧回包也不能覆盖新任务或新会话',
      (await old).every(v => v === null)
      && peekTaskTurnTokenUsage(cfg, 'net', 'ok')?.output_tokens === 90
      && peekSessionTurnTokenUsage(cfg, 'net', 'node', 'S')?.output_tokens === 90);
    clearTurnTokenUsageCache();
    globalThis.fetch = async () => Response.json({ ...reply, has_turn_usage: false });
    await get('ok');
    globalThis.fetch = async () => Response.json(reply);
    ck('回复先到、上报后到时允许限次重查', (await fetchTaskTurnTokenUsage(cfg, 'net', 'ok', { force: true }))?.output_tokens === 60);
  } finally {
    globalThis.fetch = prev;
    clearTurnTokenUsageCache();
  }
}

// 5. UI component rendering (low-interference chip/strip + silent empty return + bilingual copy)
{
  const rendered = new Map<string, any>();
  function host(props: any) {
    const { children, testID } = props;
    if (testID) rendered.set(testID, props);
    const out = typeof children === 'function' ? children({ pressed: false, hovered: false }) : children;
    return h('div', { 'data-testid': testID }, out ?? null);
  }
  mock.module('react-native', () => ({
    Platform: { OS: 'web' },
    StyleSheet: { create: (s: any) => s, hairlineWidth: 1, absoluteFill: {} },
    View: host,
    Pressable: host,
  }));
  mock.module('./ui-text', () => ({ Text: host }));
  mock.module('./icons', () => ({ Ionicons: host }));
  mock.module('./DialogFrame', () => ({ default: host }));

  const { TurnTokenUsageChip, SessionTokenUsageStrip } = await import('./TurnTokenUsageBar');

  const emptyTask: TaskTurnTokenUsage = { ...baseSummary({ has_turn_usage: false }), network_id: 'net_1', task_id: 't_empty' };
  const validTask: TaskTurnTokenUsage = { ...baseSummary({ api_equivalent_usd: 0.04 }), network_id: 'net_1', task_id: 't_ok' };
  const unknownTask: TaskTurnTokenUsage = { ...baseSummary({ pricing_status: 'unknown', api_equivalent_usd: null }), network_id: 'net_1', task_id: 't_unk' };
  const validSession: SessionTurnTokenUsage = { ...baseSummary({ api_equivalent_usd: 0.12 }), network_id: 'net_1', node_id: 'n1', session_key: 's1', task_count: 3 };

  setLanguagePreference('zh');
  const emptyHtml = renderToStaticMarkup(h(TurnTokenUsageChip, { taskId: 't_empty', usage: emptyTask }));
  const nullSessionHtml = renderToStaticMarkup(h(SessionTokenUsageStrip, { usage: null }));
  const okHtml = renderToStaticMarkup(h(TurnTokenUsageChip, { taskId: 't_ok', usage: validTask }));
  const unkHtml = renderToStaticMarkup(h(TurnTokenUsageChip, { taskId: 't_unk', usage: unknownTask }));
  const sessHtml = renderToStaticMarkup(h(SessionTokenUsageStrip, { usage: validSession }));

  ck('UI 组件在无数据 / has_turn_usage=false 时静默返回空；有数据时克制渲染单行摘要与未知价格',
    emptyHtml === ''
    && nullSessionHtml === ''
    && okHtml.includes('14.2k tokens') && okHtml.includes('缓存 82%') && okHtml.includes('API 等效 ≈ $0.04')
    && !okHtml.includes('text-overflow:ellipsis')
    && unkHtml.includes('价格未知') && !unkHtml.includes('$0')
    && sessHtml.includes('本会话累计（3 次任务）') && sessHtml.includes('API 等效 ≈ $0.12'));

  const embeddedHtml = renderToStaticMarkup(h(SessionTokenUsageStrip, { usage: validSession, embedded: true }));
  ck('用量面板保留会话任务数、费用、含缓存口径，初始无第二层弹窗',
    embeddedHtml.includes('3') && embeddedHtml.includes('0.12')
    && /含缓存|incl. cache/.test(embeddedHtml)
    && !embeddedHtml.includes('turn-token-usage-detail-dialog'));
  const compactHtml = renderToStaticMarkup(h(SessionTokenUsageStrip, { usage: validSession, compact: true }));
  ck('手机顶部独立显示会话费用和用量，长文本换行不省略金额',
    compactHtml.includes('本会话累计（3 次任务）') && compactHtml.includes('14.2k tokens')
    && compactHtml.includes('API 等效 ≈ $0.12') && compactHtml.includes('缓存 82%')
    && !compactHtml.includes('text-overflow:ellipsis'));

  const target = (id: string) => Object.assign({}, ...rendered.get(id).style({ pressed: false, hovered: false }));
  const dense = target('turn-token-usage-t_ok');
  renderToStaticMarkup(h(TurnTokenUsageChip, { taskId: 'mobile', usage: validTask, compact: true }));
  ck('手机单轮和会话用量入口可点区域至少 44×44，桌面行高不变',
    dense.minHeight === undefined && ['turn-token-usage-mobile', 'session-token-usage-bar'].every(id =>
      target(id).minWidth >= 44 && target(id).minHeight >= 44));

  // Bilingual i18n check
  const dict = turnTokenUsageTranslations as Record<string, readonly [string, string]>;
  ck('全部用量统计词条具备完整中英双语文案',
    Object.values(dict).every(([zh, en]) => Boolean(zh && en)));

  // ChatScreen wiring & static compliance check
  const chatSrc = readFileSync(join(import.meta.dir, 'ChatScreen.tsx'), 'utf8');
  const barSrc = readFileSync(join(import.meta.dir, 'TurnTokenUsageBar.tsx'), 'utf8');
  ck('ChatScreen 已低干扰挂载 SessionTokenUsageStrip / TurnTokenUsageChip 且通过 schedulePostFirstPaint 延后拉取',
    chatSrc.includes('<SessionTokenUsageStrip')
    && chatSrc.includes('<TurnTokenUsageChip')
    && chatSrc.includes('schedulePostFirstPaint(loaded')
    && !barSrc.includes('<Modal')
    && barSrc.includes('<DialogFrame'));
}

console.log(`\nSUMMARY: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
