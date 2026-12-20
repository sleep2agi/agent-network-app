import assert from 'node:assert/strict';
import { executionWake, readExecution, scopeExecution } from './execution-counts';

const a = { alias: 'Agent A', node_id: 'a', executing: 3, queued: 2, waiting: 1 };
const b = { alias: 'Agent B', node_id: 'b', executing: 1, queued: 1, waiting: 1 };
const snap = { version: 1 as const, network_id: 'test', target: null, restricted: false, partial: false,
  executing: 4, queued: 3, waiting: 2, nodes: [a, b] };
const read = (payload: unknown) => readExecution(payload, 'test', null);
assert.equal(read(snap), snap);
for (const payload of [null, undefined, {}, { ...snap, version: 2 }, { ...snap, network_id: 'elsewhere' },
  { ...snap, target: a.alias }, { ...snap, nodes: [null] }, { ...snap, executing: 2 },
  { ...snap, executing: -1 }, { ...snap, nodes: [a, { ...b, executing: 1.5 }] },
  { ...snap, nodes: [a, { ...b, alias: a.alias, node_id: a.node_id }] }]) {
  assert.equal(read(payload), null);
}
assert.equal(readExecution(snap, null, null), null);
assert.equal(readExecution({ ...snap, target: a.alias }, 'test', a.alias), null);
const observed = { ...snap, restricted: true, partial: true, observedAt: 1 };
const team = scopeExecution(observed, [{ nodeId: a.node_id, alias: a.alias }]);
assert.deepEqual(team, { ...observed, nodes: [a], executing: 3, queued: 2, waiting: 1 });
assert.equal(scopeExecution(observed, [{ nodeId: 'other', alias: a.alias }])?.executing, 0);
assert.equal(scopeExecution(observed, [])?.executing, 0);
assert.equal(scopeExecution(observed)?.executing, 4);
assert.equal(scopeExecution(null), null);
const wake = executionWake(a.alias);
const stage = { type: 'task_stage', task_id: 't', to: a.alias };
assert.equal(wake({ ...stage, to: b.alias, consumed_at: 'now' }), false);
assert.equal(wake({ ...stage, type: 'new_task' }), true);
assert.equal(wake({ ...stage, queue: { version: 1 } }), true);
assert.equal(wake({ ...stage, stage: 'queued' }), false);
assert.equal(wake({ ...stage, stage: 'thinking' }), true);
for (let i = 0; i < 30; i++) assert.equal(wake({ ...stage, stage: 'tool' }), false);
assert.equal(wake({ ...stage, type: 'new_reply', from: a.alias, to: 'human' }), true);
assert.equal(wake({ ...stage, consumed_at: 'new' }), true);
assert.equal(executionWake(null)({ ...stage, to: b.alias, consumed_at: 'ts' }), true);
console.log('PASS execution counts • snapshots, scope, event bursts');
