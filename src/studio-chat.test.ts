import assert from 'node:assert/strict';
import { studioCardContacts, studioChatDirectory } from './studio-chat';

const a = { node_id: 'a', alias: 'Test' };
const b = { node_id: 'b', alias: 'QA', network_id: 'mine' };
const c = { node_id: 'c', alias: 'Test', network_id: 'other' };
assert.deepEqual([...studioChatDirectory([a, b, c], 'mine')], [['a', 'Test'], ['b', 'QA']]);
assert.equal(studioChatDirectory([a, b], null).size, 0);
assert.equal(studioChatDirectory([a, { ...b, alias: a.alias }], 'mine').size, 0);
assert.equal(studioChatDirectory([a, { ...b, node_id: a.node_id }], 'mine').size, 0);
assert.equal(studioChatDirectory([{ ...a, alias: '  ' }, { ...b, node_id: '' }], 'mine').size, 0);
console.log('PASS Studio chat resolves only unique recipients in one network');

const directory = studioChatDirectory([a, b], 'mine');
const direct = (...args: Parameters<typeof studioCardContacts>) => studioCardContacts(...args).direct;
const lead = { nodeId: 'a', alias: 'Test', displayName: 'Team lead' };
const match = { nodeId: 'b', alias: 'QA', displayName: 'Tester' };
assert.equal(direct(directory, lead, ''), lead);
assert.equal(direct(directory, lead, 'qa ', [match]), match);
assert.equal(direct(directory, lead, 'Tester', [match]), match);
assert.equal(direct(directory, lead, 'Team', []), lead);
assert.equal(direct(directory, lead, 'QA', [{ ...match, nodeId: 'retired' }]), null);
assert.equal(direct(undefined, lead, ''), null);

const other = { nodeId: 'd', alias: 'QA2', displayName: 'Tester 2' };
assert.equal(direct(directory, lead, 'QA', [other, match]), match);
assert.equal(direct(directory, lead, 'tester', [match, other]), match);
assert.equal(direct(directory, lead, 'Tester', [match, { ...other, displayName: 'Tester' }]), null);
assert.equal(direct(directory, lead, 'QA', [match, { ...other, displayName: 'qa' }]), null);
assert.equal(direct(directory, lead, 'test', [match, other]), lead);

const namesake = { ...other, displayName: 'Tester' };
const full = new Map([...directory, [namesake.nodeId, namesake.alias] as const]);
assert.deepEqual(studioCardContacts(full, lead, ' tester ', [namesake, match]),
  { direct: null, choices: [namesake, match] });
assert.deepEqual(studioCardContacts(directory, lead, 'Tester', [namesake, match]),
  { direct: null, choices: [match] });
assert.deepEqual(studioCardContacts(undefined, lead, 'Tester', [namesake, match]),
  { direct: null, choices: [] });
assert.deepEqual(studioCardContacts(full, lead, 'QA2', [match, namesake]),
  { direct: namesake, choices: [] });
