import { strict as assert } from 'node:assert';
import { parseUsageModels, parseUsageReport, summarizeUsage, visibleUsageRows } from './hub-usage-model';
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
