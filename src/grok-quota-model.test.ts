// @ts-nocheck -- repository test scripts run directly under Bun.
// #6174 / #6175 (PR 3A) — Grok 诚实额度防御解析、402 真实耗尽与 0% 保留、非法/越界/非 Grok/needs_login 丢弃、
// 新旧快照恢复覆盖、动态模型目录/思考档位/上下文上限净化与视图模型完整单测
// run: bun src/grok-quota-model.test.ts
import {
  buildGrokQuotaViewModel,
  extractGrokCatalogProjection,
  extractGrokNodeProjection,
  extractGrokQuota,
  formatGrokQuotaReset,
  formatGrokUsd,
  inspectGrokQuotaDue,
  parseGrokQuotaSnapshot,
  pickFresherGrokQuota,
  resolveGrokModelContextLimit,
  resolveGrokModelEfforts,
  sanitizeGrokModelContexts,
  sanitizeGrokModelEfforts,
  sanitizeGrokModelsList,
} from './grok-quota-model';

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

const NOW = Date.parse('2026-12-13T12:00:00.000Z');
const OBS = '2026-12-13T11:58:00.000Z';
const RESET_2H = '2026-12-13T14:15:00.000Z';
const RESET_PAST = '2026-12-13T11:59:00.000Z';

// 1. Valid billing quota, real 0%, real 402 exhausted, and honesty invariants
{
  const billing = parseGrokQuotaSnapshot({
    status: 'ok',
    observed_at: OBS,
    source: 'acp_billing',
    balance_exhausted: false,
    remaining_pct: 78.4,
    used_pct: 21.6,
    resets_at: RESET_2H,
    remaining_usd: 15.68,
    limit_usd: 20,
    detail_code: null,
    secret_leak: 'xai-must-be-dropped',
  });
  ck('合法 acp_billing 快照解析正确且剥离未知键',
    billing !== null
    && billing.display_pct === 78
    && billing.remaining_pct === 78.4
    && billing.used_pct === 21.6
    && billing.remaining_usd === 15.68
    && billing.limit_usd === 20
    && !billing.exhausted
    && billing.hasNumericMetric
    && !('secret_leak' in billing));

  const vmZh = buildGrokQuotaViewModel(billing, NOW, 'zh');
  const vmEn = buildGrokQuotaViewModel(billing, NOW, 'en');
  ck('视图模型正确格式化中英文百分比、美元与重置倒计时',
    vmZh !== null
    && vmZh.tone === 'healthy'
    && vmZh.panelSummary === '剩余 78% · $15.68 / $20.00'
    && vmZh.headerText === '剩余 78%'
    && vmZh.resetText === '2 小时 15 分后重置'
    && vmEn !== null
    && vmEn.panelSummary === '78% left · $15.68 / $20.00'
    && vmEn.resetText === 'Resets in 2h 15m');

  // Real 402 exhausted with null metrics -> honestly shows exhausted WITHOUT fabricating 0% or $0
  const err402 = parseGrokQuotaSnapshot({
    status: 'exhausted',
    observed_at: OBS,
    source: 'acp_error_402',
    balance_exhausted: true,
    remaining_pct: null,
    used_pct: null,
    resets_at: null,
    remaining_usd: null,
    limit_usd: null,
    detail_code: 'http_402_balance_exhausted',
  });
  const vm402Zh = buildGrokQuotaViewModel(err402, NOW, 'zh');
  const vm402En = buildGrokQuotaViewModel(err402, NOW, 'en');
  ck('真实 402 耗尽（无数值）诚实保留 exhausted 且 display_pct/USD 严格保持 null（绝不造假 0%）',
    err402 !== null
    && err402.exhausted === true
    && err402.display_pct === null
    && err402.remaining_pct === null
    && err402.remaining_usd === null
    && err402.detail_code === 'http_402_balance_exhausted'
    && vm402Zh !== null
    && vm402Zh.tone === 'critical'
    && vm402Zh.panelSummary === '额度已耗尽'
    && !vm402Zh.panelSummary.includes('0%')
    && vm402En?.panelSummary === 'Balance exhausted');

  // Real 0% remaining -> preserved honestly as 0% exhausted
  const realZero = parseGrokQuotaSnapshot({
    status: 'exhausted',
    observed_at: OBS,
    source: 'acp_billing',
    balance_exhausted: true,
    remaining_pct: 0,
    used_pct: 100,
    resets_at: RESET_2H,
    remaining_usd: 0,
    limit_usd: 20,
    detail_code: null,
  });
  const vmZero = buildGrokQuotaViewModel(realZero, NOW, 'zh');
  ck('真实 0% 剩余诚实保留 display_pct=0 与 exhausted=true',
    realZero !== null
    && realZero.display_pct === 0
    && realZero.exhausted === true
    && vmZero !== null
    && vmZero.tone === 'critical'
    && vmZero.panelSummary === '剩余 0% · 额度已耗尽');

  // Derive complementary pct when only one side provided
  const onlyUsed = parseGrokQuotaSnapshot({
    status: 'ok',
    observed_at: OBS,
    source: 'cli_usage',
    balance_exhausted: false,
    remaining_pct: null,
    used_pct: 82.5,
    resets_at: null,
    remaining_usd: null,
    limit_usd: null,
    detail_code: null,
  });
  const vmWarn = buildGrokQuotaViewModel(onlyUsed, NOW, 'zh');
  ck('仅提供 used_pct 时准确推导 remaining_pct 并标记 warning 色阶',
    onlyUsed !== null
    && onlyUsed.remaining_pct === 17.5
    && onlyUsed.display_pct === 18
    && vmWarn?.tone === 'warning');
}

// 2. Fail-closed rejection on malformed / out-of-range / inconsistent / vacuous payloads
{
  const invalidPayloads: Array<[string, unknown]> = [
    ['null', null],
    ['array', []],
    ['invalid status', { status: 'bogus', observed_at: OBS, source: 'acp_billing', balance_exhausted: false, remaining_pct: 50 }],
    ['missing observed_at', { status: 'ok', source: 'acp_billing', balance_exhausted: false, remaining_pct: 50 }],
    ['epoch-0 observed_at', { status: 'ok', observed_at: '1970-01-01T00:00:00.000Z', source: 'acp_billing', balance_exhausted: false, remaining_pct: 50 }],
    ['invalid source', { status: 'ok', observed_at: OBS, source: 'unknown_src', balance_exhausted: false, remaining_pct: 50 }],
    ['non-boolean balance_exhausted', { status: 'ok', observed_at: OBS, source: 'acp_billing', balance_exhausted: 'false', remaining_pct: 50 }],
    ['status=exhausted but balance_exhausted=false', { status: 'exhausted', observed_at: OBS, source: 'acp_error_402', balance_exhausted: false }],
    ['status=ok but balance_exhausted=true', { status: 'ok', observed_at: OBS, source: 'acp_billing', balance_exhausted: true, remaining_pct: 50 }],
    ['negative remaining_pct', { status: 'ok', observed_at: OBS, source: 'acp_billing', balance_exhausted: false, remaining_pct: -1 }],
    ['remaining_pct > 100', { status: 'ok', observed_at: OBS, source: 'acp_billing', balance_exhausted: false, remaining_pct: 101 }],
    ['NaN remaining_pct', { status: 'ok', observed_at: OBS, source: 'acp_billing', balance_exhausted: false, remaining_pct: Number.NaN }],
    ['Infinity used_pct', { status: 'ok', observed_at: OBS, source: 'acp_billing', balance_exhausted: false, used_pct: Number.POSITIVE_INFINITY }],
    ['string remaining_pct', { status: 'ok', observed_at: OBS, source: 'acp_billing', balance_exhausted: false, remaining_pct: '50' }],
    ['inconsistent used+remaining', { status: 'ok', observed_at: OBS, source: 'acp_billing', balance_exhausted: false, remaining_pct: 80, used_pct: 80 }],
    ['negative remaining_usd', { status: 'ok', observed_at: OBS, source: 'acp_billing', balance_exhausted: false, remaining_usd: -5, limit_usd: 20 }],
    ['remaining_usd > limit_usd', { status: 'ok', observed_at: OBS, source: 'acp_billing', balance_exhausted: false, remaining_usd: 25, limit_usd: 20 }],
    ['vacuous unknown status', { status: 'unknown', observed_at: OBS, source: 'turn_ok', balance_exhausted: false, remaining_pct: null, used_pct: null, resets_at: null, remaining_usd: null, limit_usd: null, detail_code: null }],
  ];
  ck('全部非法/越界/NaN/负值/矛盾/空洞 unknown 载荷均 fail-closed 丢弃为 null',
    invalidPayloads.every(([, p]) => parseGrokQuotaSnapshot(p) === null),
    invalidPayloads.filter(([, p]) => parseGrokQuotaSnapshot(p) !== null).map(([k]) => k));

  // Vacuous turn_ok parses for freshness comparison, but buildGrokQuotaViewModel returns null (never fakes 0)
  const vacuousOk = parseGrokQuotaSnapshot({
    status: 'ok',
    observed_at: OBS,
    source: 'turn_ok',
    balance_exhausted: false,
    remaining_pct: null,
    used_pct: null,
    resets_at: null,
    remaining_usd: null,
    limit_usd: null,
    detail_code: null,
  });
  ck('无数值 turn_ok 不构建占位视图模型（返回 null）',
    vacuousOk !== null && buildGrokQuotaViewModel(vacuousOk, NOW, 'zh') === null);
}

// 3. Multi-source extraction: non-Grok & needs_login suppression + fresher turn_ok clearing stale 402
{
  const validBilling = {
    status: 'ok',
    observed_at: OBS,
    source: 'acp_billing',
    balance_exhausted: false,
    remaining_pct: 64,
    used_pct: 36,
    resets_at: null,
    remaining_usd: null,
    limit_usd: null,
    detail_code: null,
  };

  ck('非 Grok 运行时强制返回 null',
    extractGrokQuota({ runtime: 'codex-app-server', grok_quota: validBilling }) === null
    && extractGrokQuota({ runtime: 'claude-agent-sdk', grok_quota: validBilling }) === null
    && extractGrokQuota({ runtime: 'antigravity', grok_quota: validBilling }) === null);

  ck('grok_login_state=needs_login 时强制静默抑制 quota 为 null',
    extractGrokQuota({
      runtime: 'grok-build-acp',
      grok_login_state: 'needs_login',
      grok_quota: validBilling,
    }) === null);

  ck('缺失 grok_quota 的老节点静默返回 null',
    extractGrokQuota({ runtime: 'grok-build-acp', grok_login_state: 'logged_in' }) === null);

  // Stale 402 in session superseded by fresher turn_ok in configRead -> returns null cleanly
  const cleared = extractGrokQuota(
    null,
    {
      runtime: 'grok-build-acp',
      grok_login_state: 'logged_in',
      grok_quota: {
        status: 'exhausted',
        observed_at: '2026-12-13T11:50:00.000Z',
        source: 'acp_error_402',
        balance_exhausted: true,
        remaining_pct: null,
        used_pct: null,
        resets_at: null,
        remaining_usd: null,
        limit_usd: null,
        detail_code: 'http_402_balance_exhausted',
      },
    },
    {
      runtime: 'grok-build-acp',
      grok_login_state: 'logged_in',
      grok_quota: {
        status: 'ok',
        observed_at: '2026-12-13T11:59:00.000Z',
        source: 'turn_ok',
        balance_exhausted: false,
        remaining_pct: null,
        used_pct: null,
        resets_at: null,
        remaining_usd: null,
        limit_usd: null,
        detail_code: null,
      },
    },
  );
  ck('更新的 turn_ok 恢复信号覆盖旧 402 耗尽态并静默返回 null', cleared === null);

  // Fresher billing beats older billing
  const older = parseGrokQuotaSnapshot({ ...validBilling, observed_at: '2026-12-13T11:00:00.000Z', remaining_pct: 90, used_pct: 10 });
  const newer = parseGrokQuotaSnapshot({ ...validBilling, observed_at: '2026-12-13T11:55:00.000Z', remaining_pct: 55, used_pct: 45 });
  ck('pickFresherGrokQuota 选取更新时间戳快照', pickFresherGrokQuota(older, newer)?.display_pct === 55);
}

// 4. Expired resets_at withdraws stale view and signals needsRefresh
{
  const stale = parseGrokQuotaSnapshot({
    status: 'ok',
    observed_at: OBS,
    source: 'acp_billing',
    balance_exhausted: false,
    remaining_pct: 12,
    used_pct: 88,
    resets_at: RESET_PAST,
    remaining_usd: null,
    limit_usd: null,
    detail_code: null,
  });
  const due = inspectGrokQuotaDue(stale, NOW);
  ck('resets_at 已过期时撤回过期视图模型并触发 dueKey（不伪造 100%）',
    due.needsRefresh === true
    && due.dueKey === `grok:${RESET_PAST}`
    && buildGrokQuotaViewModel(stale, NOW, 'zh') === null);

  ck('formatGrokUsd 与 formatGrokQuotaReset 处理合法与异常输入',
    formatGrokUsd(15.7) === '$15.70'
    && formatGrokUsd(0) === '$0.00'
    && formatGrokUsd(-1) === null
    && formatGrokUsd(null) === null
    && formatGrokQuotaReset(RESET_PAST, NOW, 'zh') === null);
}

// 5. Dynamic catalog / efforts / context limits sanitization & composite projection
{
  ck('sanitizeGrokModelsList 过滤 URL/非法 slug 并去重',
    JSON.stringify(sanitizeGrokModelsList([
      'grok-4.6',
      'grok-4.6',
      'grok-4.5',
      'https://evil.test/model',
      'bad slug with space',
      '',
      123,
    ])) === JSON.stringify(['grok-4.6', 'grok-4.5']));

  const eff = sanitizeGrokModelEfforts([
    'grok-4.6=xhigh,high,medium,low',
    'grok-4.5=high,medium,low',
    'grok-4.6=low', // duplicate slug ignored
    'https://evil.test=high',
    'bad_no_equals',
    'grok-4.7=INVALID_UPPER',
  ]);
  ck('sanitizeGrokModelEfforts 按白名单解析并去重',
    eff.efforts.length === 2
    && JSON.stringify(eff.effortsByModel['grok-4.6']) === JSON.stringify(['xhigh', 'high', 'medium', 'low'])
    && JSON.stringify(eff.effortsByModel['grok-4.5']) === JSON.stringify(['high', 'medium', 'low']));

  const ctx = sanitizeGrokModelContexts({
    'grok-4.6': 500000,
    'grok-4.5': 500000,
    'bad-neg': -100,
    'bad-zero': 0,
    'bad-overflow': 999_999_999,
    'https://evil.test': 500000,
    'bad-nan': Number.NaN,
  });
  ck('sanitizeGrokModelContexts 仅保留合法正整数上下文上限',
    JSON.stringify(ctx) === JSON.stringify({ 'grok-4.6': 500000, 'grok-4.5': 500000 }));

  const catAcp = extractGrokCatalogProjection(
    {
      runtime: 'grok-build-acp',
      grok_hot_config_capable: true,
      grok_hot_model_capable: true,
      grok_models: ['grok-4.6', 'grok-4.5'],
      grok_model_efforts: ['grok-4.6=xhigh,high,medium,low', 'grok-4.5=high,medium,low'],
      grok_model_contexts: { 'grok-4.6': 500000, 'grok-4.5': 500000 },
    },
    null,
  );
  ck('extractGrokCatalogProjection 完整提取 ACP 目录、思考档位、上下文与热切能力位',
    catAcp.isGrok
    && catAcp.hotConfigCapable
    && catAcp.hotModelCapable
    && catAcp.models.length === 2
    && JSON.stringify(resolveGrokModelEfforts(catAcp, 'grok-4.6')) === JSON.stringify(['xhigh', 'high', 'medium', 'low'])
    && resolveGrokModelContextLimit(catAcp, 'grok-4.6') === 500000
    && resolveGrokModelContextLimit(catAcp, 'unknown') === null);

  const catCli = extractGrokCatalogProjection({
    runtime: 'grok-build-cli',
    grok_hot_config_capable: true,
    grok_hot_model_capable: true,
    grok_models: ['grok-4.6'],
  });
  ck('grok-build-cli 严禁宣称 ACP 热切能力位',
    catCli.isGrok && !catCli.hotConfigCapable && !catCli.hotModelCapable && catCli.models.length === 1);

  const catNonGrok = extractGrokCatalogProjection({
    runtime: 'codex-app-server',
    grok_hot_config_capable: true,
    grok_models: ['grok-4.6'],
  });
  ck('非 Grok 运行时目录投影全空且能力位为 false',
    !catNonGrok.isGrok && !catNonGrok.hotConfigCapable && catNonGrok.models.length === 0);

  const composite = extractGrokNodeProjection(
    {
      runtime: 'grok-build-acp',
      grok_login_capable: true,
      grok_login_state: 'logged_in',
      grok_account: 'ali***ce@example.com',
      grok_hot_config_capable: true,
      grok_models: ['grok-4.6'],
      grok_model_efforts: ['grok-4.6=xhigh,high,medium,low'],
      grok_model_contexts: { 'grok-4.6': 500000 },
      grok_quota: {
        status: 'ok',
        observed_at: OBS,
        source: 'acp_billing',
        balance_exhausted: false,
        remaining_pct: 80,
        used_pct: 20,
        resets_at: null,
        remaining_usd: 16,
        limit_usd: 20,
        detail_code: null,
      },
    },
    null,
  );
  ck('extractGrokNodeProjection 一次聚合登录态、目录与额度投影',
    composite.login.capable
    && composite.login.account === 'ali***ce@example.com'
    && composite.catalog.hotConfigCapable
    && composite.catalog.contextsByModel['grok-4.6'] === 500000
    && composite.quota?.display_pct === 80);
}

console.log(`\n${pass}/${total} passed`);
if (pass !== total) process.exit(1);
