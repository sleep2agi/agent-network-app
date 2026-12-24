import assert from 'node:assert/strict';
import { studioChatDirectory } from './studio-chat';

const a = { node_id: 'a', alias: 'Test' };
const b = { node_id: 'b', alias: 'QA', network_id: 'mine' };
const c = { node_id: 'c', alias: 'Test', network_id: 'other' };
assert.deepEqual([...studioChatDirectory([a, b, c], 'mine')], [['a', 'Test'], ['b', 'QA']]);
assert.equal(studioChatDirectory([a, b], null).size, 0);
assert.equal(studioChatDirectory([a, { ...b, alias: a.alias }], 'mine').size, 0);
assert.equal(studioChatDirectory([a, { ...b, node_id: a.node_id }], 'mine').size, 0);
assert.equal(studioChatDirectory([{ ...a, alias: '  ' }, { ...b, node_id: '' }], 'mine').size, 0);
console.log('PASS Studio chat resolves only unique recipients in one network');
