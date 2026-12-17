import { strict as assert } from 'node:assert';
import { compactUsage, parseUsageModels, parseUsageReport, summarizeUsage, visibleUsageRows } from './hub-usage-model';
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
assert.deepEqual(summary.totals, { input: 21, output: 9, total: 30, cache: 900, turns: 3 });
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
assert.deepEqual(parseUsageModels(detail, 'a', 24, 'n1'), [{ model: 'foo', total: 30 }]);
assert.throws(() => parseUsageModels(detail, 'a', 24, 'n2'));
assert.throws(() => parseUsageModels(raw, 'a', 24, 'n1'));
assert.equal(parseUsageModels({ ...raw, node_id: 'n1' }, 'a', 24, 'n1'), null);
assert.equal(navActiveKey('hubUsage'), 'server');
assert.equal(navChromeFor('phone', 'hubUsage'), 'none');
assert.equal(serverLeafBackTarget({ name: 'hubUsage' })?.name, 'server');
assert.equal(phoneEdgeSwipeBackTarget({ name: 'hubUsage', back: { name: 'settings' } })?.name, 'settings');
console.log('PASS hub usage scope, totals, missing vs zero, sort, search, models and navigation');
