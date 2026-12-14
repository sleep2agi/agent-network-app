import assert from 'node:assert/strict';
import type { HubTask } from './api';
import { isPeerDispatch, peerActivity, peerHistory, recordPeerReport } from './peer-task-activity';

const now = Date.parse('2026-12-14T15:00:00Z');
const peer: HubTask = {
  task_id: 'example', from_node_id: 'n_a', from_name: 'A', to_name: 'B', status: 'delivered',
  created_at: '2026-12-14 14:59:00', delivered_at: '2026-12-14 14:59:02',
};
assert(isPeerDispatch(peer, false));
assert(isPeerDispatch(peer, true));
assert(!isPeerDispatch({ ...peer, _proactive: true }, true));
assert(!isPeerDispatch({ ...peer, from_node_id: null }, false));
assert(!isPeerDispatch({ ...peer, task_id: '' }, true));
assert(!isPeerDispatch({ ...peer, _failed: true }, true));
assert(!isPeerDispatch({ ...peer, _pending: true }, false));
const phase = (patch: Partial<HubTask>) => peerActivity({ ...peer, ...patch }, now).state;
assert.equal(phase({}), 'delivered');
assert.equal(phase({ status: 'queued', queue_ahead: 3 }), 'queued');
assert.equal(phase({ status: 'started', started_at: '2026-12-14 14:59:05' }), 'starting');
assert.equal(phase({ runtime_submitted_at: '2026-12-14 14:59:06' }), 'processing');
assert.equal(phase({ stage: 'responding' }), 'responding');
assert.equal(phase({ status: 'timeout', stage: 'tool', result: 'late' }), 'timeout');
assert.equal(phase({ status: 'canceled', stage: 'tool' }), 'canceled');
assert.equal(phase({ status: 'failed' }), 'failed');
assert.equal(phase({ status: 'replied', stage: 'tool' }), 'replied');
assert.equal(phase({ status: 'done' }), 'completed');
assert.equal(phase({ stage: 'tool', stage_updated_at: '2026-12-14 13:59:00' }), 'stale');
const read: HubTask = { ...peer, stage: 'tool', stage_updated_at: '2026-12-14 14:59:08', detail: '调用工具：read_file · docs/install.md', step_count: 4 };
assert.deepEqual(peerActivity(read, now), {
  state: 'tool', count: 4, action: { action: 'read', target: 'install.md', phase: 'start' },
});
const history = recordPeerReport([], read);
assert.equal(history.length, 1);
assert.equal(recordPeerReport(history, read), history);
assert.equal(recordPeerReport(history, { ...read, stage_updated_at: '2026-12-14 14:59:03' }), history);
const done = recordPeerReport(history, { ...read, detail: '工具完成：read_file · docs/install.md' });
assert.equal(done.length, 1);
assert.equal(done[0]?.phase, 'done');
const ended: HubTask = { ...peer, status: 'replied', result: 'done' };
assert.equal(peerHistory(ended, done)[0]?.target, 'install.md');
const privateText = 'do-not-repeat-this';
const output = peerHistory({
  stage_steps: [
    { kind: 'thinking', detail: privateText },
    { kind: 'tool', stage: 'thinking', detail: privateText },
    { stage: 'tool', detail: '调用工具：bash · ' + privateText },
    { stage: 'tool', detail: '调用工具：unknown · ' + privateText },
  ],
});
assert.equal(output.length, 2);
assert(!JSON.stringify(output).includes(privateText));
assert.equal(peerHistory({ steps: Array(90).fill({ kind: 'tool', label: 'Read' }) }).length, 8);
assert.equal(peerActivity({ ...peer, stage: 'thinking', detail: privateText }, now).action, null);
console.log('PASS peer tasks: visibility, actual lifecycle, live reports, terminal priority, bounded public activity');
