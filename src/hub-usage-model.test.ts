import { strict as assert } from 'node:assert';
import {
  compactUsage, parseUsageModels, parseUsageReport, parseUsageResponse, parseUsageScope,
  summarizeUsage, usageNodeErrorKey, visibleUsageRows,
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
// Cache-only reports count. Ignore the wire total even when it already includes
// cache, and tolerate older Hubs that omit cache_read_tokens.
const volumes = parseUsageReport({ ...raw, nodes: [
  { ...first, total_tokens: 930 },
  { ...second, cache_read_tokens: 1100, total_tokens: 0 },
  { ...first, node_id: 'n3', cache_read_tokens: undefined },
] }, 'a', 24);
const inclusive = summarizeUsage(volumes, [], 'a');
assert.deepEqual(inclusive.rows.map(row => [row.id, row.counts?.total]), [['n2', 1100], ['n1', 930], ['n3', 30]]);
assert.equal(inclusive.totals.total, 2060);
assert.equal(inclusive.totals.total, inclusive.totals.input + inclusive.totals.output + inclusive.totals.cache);
// Representative 24h report. Only abbreviate after summing raw integers.
const sample = parseUsageReport({ ...raw, nodes: [{
  ...first, input_tokens: 25706000, output_tokens: 3891000, cache_read_tokens: 3770000000, total_tokens: 29597000,
}] }, 'a', 24);
assert.equal(sample[0].counts?.total, 3799597000);
assert.equal(compactUsage(sample[0].counts!.total, 'zh'), '38 亿');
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

// Bilingual zh/en copy verification for #6405 scoped states
setLanguagePreference('zh');
assert.equal(translate('hubUsage.visibleTotal'), '可见范围总用量');
assert.equal(translate('hubUsage.accessScope', { count: 5 }), '按当前权限范围统计 · 可见 5 个节点');
assert.equal(translate('hubUsage.noVisibleNodes'), '当前权限范围内暂无可见节点');
assert.equal(translate('hubUsage.nodeDenied'), '无权查看该节点用量');
setLanguagePreference('en');
assert.equal(translate('hubUsage.visibleTotal'), 'Visible scope total');
assert.equal(translate('hubUsage.accessScope', { count: 5 }), 'Scoped to your access · 5 visible nodes');
assert.equal(translate('hubUsage.accessScopeOne'), 'Scoped to your access · 1 visible node');
assert.equal(translate('hubUsage.noVisibleNodes'), 'No visible nodes in your access scope');
assert.equal(translate('hubUsage.nodeDenied'), "No permission to view this node's usage");
setLanguagePreference('zh');

console.log('PASS hub usage scope, totals, missing vs zero, sort, search, models, permission scope and navigation');
