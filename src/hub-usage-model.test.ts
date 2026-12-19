import { strict as assert } from 'node:assert';
import {
  compactUsage, parseUsageModels, parseUsageReport, parseUsageResponse, parseUsageScope,
  summarizeUsage, usageDonutSegments, usageNodeErrorKey, usageShare, visibleUsageRows,
} from './hub-usage-model';
import { setLanguagePreference, t as translate } from './i18n';
import './i18n-hub-usage';
import { navActiveKey, navChromeFor, serverLeafBackTarget } from './nav-chrome';
import { phoneEdgeSwipeBackTarget } from './edge-swipe-back-model';

const first = { node_id: 'n1', alias: 'same', input_tokens: 21, output_tokens: 9, total_tokens: 999, cache_read_tokens: 900, turns: 3 };
const second = { ...first, node_id: 'n2', input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, turns: 0 };
const raw = { ok: true, network_id: 'a', since_hours: 24, nodes: [first, second] };
const directory = [
  { node_id: 'n1', alias: 'new-name', node_name: 'Design Agent', network_id: 'a' },
  { node_id: 'n3', alias: 'other', network_id: 'a' },
  { node_id: 'n1', alias: 'unrelated', network_id: 'b' },
  { node_id: 'n4', alias: 'unrelated', network_id: 'b' },
];
const parsed = parseUsageReport(raw, 'a', 24);
const summary = summarizeUsage(parsed, directory, 'a');
assert.equal(summary.reported, 2);
assert.deepEqual(summary.totals, { input: 21, output: 9, total: 930, cache: 900, turns: 3 });
assert.equal(summary.rows.length, 3);
assert.equal(summary.rows[0].alias, 'new-name');
assert.equal(summary.rows[1].counts?.total, 0);
assert.equal(summary.rows[2].counts, null);
assert.equal(summarizeUsage(parsed, [], 'a').rows.length, 2);
assert.equal(summarizeUsage([], directory, 'a').reported, 0);
assert.deepEqual(visibleUsageRows(summary.rows, '', true).map(r => r.id), ['n2', 'n1', 'n3']);
assert.deepEqual(visibleUsageRows(summary.rows, '', false).map(r => r.id), ['n1', 'n2', 'n3']);
for (const term of ['N1', 'design', 'NEW-name']) {
  assert.deepEqual(visibleUsageRows(summary.rows, term, true).map(r => r.id), ['n1']);
}
assert.deepEqual(visibleUsageRows(summary.rows, '', false, 'reported').map(r => [r.id, r.rank]), [['n1', 1], ['n2', 2]]);
assert.deepEqual(visibleUsageRows(summary.rows, '', true, 'missing').map(r => [r.id, r.rank]), [['n3', null]]);
assert.equal(visibleUsageRows(summary.rows, ' N2 ', true, 'reported')[0].rank, 2);
assert.equal(visibleUsageRows(summary.rows, 'other', true, 'reported').length, 0);
assert.equal(visibleUsageRows(summary.rows, 'design', true, 'missing').length, 0);
assert.equal(compactUsage(0, 'zh'), '0');
assert.equal(compactUsage(9999, 'zh'), '9,999');
assert.equal(compactUsage(10000, 'zh'), '1 万');
assert.equal(compactUsage(92736757, 'zh'), '9273.7 万');
assert.equal(compactUsage(99999999, 'zh'), '1 亿');
assert.equal(compactUsage(101471057, 'zh'), '1.01 亿');
assert.equal(compactUsage(10087633809, 'zh'), '100.9 亿');
assert.equal(compactUsage(1e12, 'zh'), '1 万亿');
assert.equal(compactUsage(18374231, 'en'), '18.37M');
assert.equal(compactUsage(101471057, 'en'), '101.5M');
assert.equal(compactUsage(10087633809, 'en'), '10.09B');
assert.equal(compactUsage(999960, 'en'), '1M');
assert.throws(() => parseUsageReport(raw, 'b', 24));
assert.throws(() => parseUsageReport(raw, 'a', 168));
assert.throws(() => parseUsageReport({ ...raw, node_id: 'n1' }, 'a', 24));
assert.throws(() => parseUsageReport({ ...raw, nodes: [first, first] }, 'a', 24));
assert.throws(() => parseUsageReport({ ...raw, nodes: [{ ...first, network_id: 'b' }] }, 'a', 24));
assert.throws(() => parseUsageReport({ ...raw, nodes: [{ ...first, input_tokens: -1 }] }, 'a', 24));
const detail = { ...raw, node_id: 'n1', by_model: [{ ...first, model: 'foo' }] };
assert.deepEqual(parseUsageModels(detail, 'a', 24, 'n1'), [{ model: 'foo', total: 930 }]);
// #6429: model breakdown sorts by input + output + cache_read_tokens (cache-heavy model ranks first).
const multiModel = {
  ...raw,
  node_id: 'n1',
  by_model: [
    { model: 'io-heavy', input_tokens: 500, output_tokens: 200, cache_read_tokens: 0 },
    { model: 'cache-heavy', input_tokens: 50, output_tokens: 10, cache_read_tokens: 5000 },
  ],
};
assert.deepEqual(parseUsageModels(multiModel, 'a', 24, 'n1'), [
  { model: 'cache-heavy', total: 5060 },
  { model: 'io-heavy', total: 700 },
]);
assert.throws(() => parseUsageModels(detail, 'a', 24, 'n2'));
assert.throws(() => parseUsageModels(raw, 'a', 24, 'n1'));
assert.equal(parseUsageModels({ ...raw, node_id: 'n1' }, 'a', 24, 'n1'), null);
assert.equal(navActiveKey('hubUsage'), 'server');
assert.equal(navChromeFor('phone', 'hubUsage'), 'none');
assert.equal(serverLeafBackTarget({ name: 'hubUsage' })?.name, 'server');
assert.equal(phoneEdgeSwipeBackTarget({ name: 'hubUsage', back: { name: 'settings' } })?.name, 'settings');
// #6405: Hub permission scope contract (`network` / `scoped` / 0 visible nodes / legacy Hub fallback / 403)
assert.equal(parseUsageScope(raw), null, 'legacy Hub response without scope falls back to null');
assert.equal(parseUsageScope({ ...raw, scope: null }), null);
assert.equal(parseUsageScope({ ...raw, scope: [] }), null);
assert.equal(parseUsageScope({ ...raw, scope: { level: 'unknown', visible_node_count: 3 } }), null);
assert.equal(parseUsageScope({ ...raw, scope: { level: 'scoped', visible_node_count: -1 } }), null);
assert.equal(parseUsageScope({ ...raw, scope: { level: 'scoped', visible_node_count: 1.5 } }), null);
assert.equal(parseUsageScope({ ...raw, scope: { level: 'scoped' } }), null);

const netResp = parseUsageResponse({ ...raw, scope: { level: 'network', visible_node_count: 12 } }, 'a', 24);
assert.deepEqual(netResp.scope, { level: 'network', visibleNodeCount: 12 });
assert.equal(netResp.rows.length, 2);

const scopedResp = parseUsageResponse({ ...raw, nodes: [first], scope: { level: 'scoped', visible_node_count: 2 } }, 'a', 24);
assert.deepEqual(scopedResp.scope, { level: 'scoped', visibleNodeCount: 2 });
const scopedDir = [
  { node_id: 'n1', alias: 'new-name', node_name: 'Design Agent', network_id: 'a' },
  { node_id: 'n3', alias: 'other', network_id: 'a' },
];
const scopedSummary = summarizeUsage(scopedResp.rows, scopedDir, 'a', scopedResp.scope);
assert.equal(scopedSummary.reported, 1);
assert.equal(scopedSummary.rows.length, 2);
assert.equal(Math.max(0, scopedSummary.rows.length - scopedSummary.reported), 1);

// Scoped + 0 visible nodes: never leak stale directory entries or report negative missing count
const zeroResp = parseUsageResponse({ ...raw, nodes: [], scope: { level: 'scoped', visible_node_count: 0 } }, 'a', 24);
assert.deepEqual(zeroResp.scope, { level: 'scoped', visibleNodeCount: 0 });
const zeroSummary = summarizeUsage(zeroResp.rows, directory, 'a', zeroResp.scope);
assert.equal(zeroSummary.rows.length, 0);
assert.equal(zeroSummary.reported, 0);
assert.equal(zeroSummary.totals.total, 0);

// Legacy Hub (no scope field) keeps identical network behavior
const legacyResp = parseUsageResponse(raw, 'a', 24);
assert.equal(legacyResp.scope, null);
assert.equal(summarizeUsage(legacyResp.rows, directory, 'a', legacyResp.scope).rows.length, 3);

// Per-node 403 / 401 vs generic breakdown failure mapping
assert.equal(usageNodeErrorKey(403), 'hubUsage.nodeDenied');
assert.equal(usageNodeErrorKey(401), 'hubUsage.nodeDenied');
assert.equal(usageNodeErrorKey(500), 'hubUsage.modelFailed');
assert.equal(usageNodeErrorKey(0), 'hubUsage.modelFailed');

// Bilingual zh/en copy verification for #6405 scoped states & #6429 cache-inclusive note
setLanguagePreference('zh');
assert.equal(translate('hubUsage.visibleTotal'), '可见范围总用量');
assert.equal(translate('hubUsage.accessScope', { count: 5 }), '按当前权限范围统计 · 可见 5 个节点');
assert.equal(translate('hubUsage.noVisibleNodes'), '当前权限范围内暂无可见节点');
assert.equal(translate('hubUsage.nodeDenied'), '无权查看该节点用量');
assert.equal(translate('hubUsage.note'), '总量为输入、输出与缓存读取之和。');
setLanguagePreference('en');
assert.equal(translate('hubUsage.visibleTotal'), 'Visible scope total');
assert.equal(translate('hubUsage.accessScope', { count: 5 }), 'Scoped to your access · 5 visible nodes');
assert.equal(translate('hubUsage.accessScopeOne'), 'Scoped to your access · 1 visible node');
assert.equal(translate('hubUsage.noVisibleNodes'), 'No visible nodes in your access scope');
assert.equal(translate('hubUsage.nodeDenied'), "No permission to view this node's usage");
assert.equal(translate('hubUsage.note'), 'Totals include input, output, and cache reads.');
setLanguagePreference('zh');

// #6429: cache_read_tokens counted into totals, node rank ordering, shares, and 3-segment donut ring
const cacheRankRaw = {
  ok: true,
  network_id: 'net-6429',
  since_hours: 24,
  nodes: [
    { node_id: 'dash', alias: '通信Dash欧', input_tokens: 7_173_000, output_tokens: 134_100, cache_read_tokens: 44_801_000, turns: 40 },
    { node_id: 'infra', alias: 'TM空间基建欧', input_tokens: 1_830_000, output_tokens: 1_224_000, cache_read_tokens: 1_525_000_000, turns: 65 },
    { node_id: 'portal', alias: 'TMA门户欧', input_tokens: 3_423_000, output_tokens: 233_500, cache_read_tokens: 530_000_000, turns: 30 },
  ],
};
const cacheSummary = summarizeUsage(parseUsageReport(cacheRankRaw, 'net-6429', 24), [], 'net-6429');
assert.deepEqual(cacheSummary.rows.map(r => [r.id, r.rank]), [['infra', 1], ['portal', 2], ['dash', 3]]);
assert.equal(cacheSummary.rows[0].counts?.total, 1_528_054_000);
assert.equal(cacheSummary.totals.total, cacheSummary.totals.input + cacheSummary.totals.output + cacheSummary.totals.cache);
assert.equal(compactUsage(47_225_000 + 4_199_000 + 4_867_000_000, 'zh'), '49.18 亿');

assert.equal(usageShare(0, 100), '0%');
assert.equal(usageShare(4_199_000, 4_918_424_000), '<0.1%');
assert.equal(usageShare(47_225_000, 4_918_424_000), '1%');
assert.equal(usageShare(4_867_000_000, 4_918_424_000), '99%');
assert.equal(usageShare(999_800, 1_000_000), '99.9%');
assert.equal(usageShare(1_000_000, 1_000_000), '100%');

assert.deepEqual(usageDonutSegments({ input: 0, output: 0, cache: 0 }), []);
const singleSeg = usageDonutSegments({ input: 0, output: 0, cache: 500 });
assert.deepEqual(singleSeg, [{ key: 'cache', value: 500, fraction: 1, start: 0 }]);
const tinySegs = usageDonutSegments({ input: 47_225_000, output: 4_199_000, cache: 4_867_000_000 });
assert.deepEqual(tinySegs.map(s => s.key), ['input', 'output', 'cache']);
assert.ok(tinySegs[0].fraction >= 0.045 - 1e-9, 'tiny input stays visible');
assert.ok(tinySegs[1].fraction >= 0.045 - 1e-9, 'tiny output stays visible');
assert.ok(Math.abs(tinySegs.reduce((acc, s) => acc + s.fraction, 0) - 1) < 1e-9);
assert.ok(Math.abs(tinySegs[2].start - (tinySegs[0].fraction + tinySegs[1].fraction)) < 1e-9);
const balancedSegs = usageDonutSegments({ input: 500, output: 300, cache: 200 });
assert.ok(Math.abs(balancedSegs[0].fraction - 0.5) < 1e-9);
assert.ok(Math.abs(balancedSegs[1].fraction - 0.3) < 1e-9);
assert.ok(Math.abs(balancedSegs[2].fraction - 0.2) < 1e-9);

console.log('PASS hub usage scope, totals, missing vs zero, sort, search, models, permission scope, cache accounting and navigation');
