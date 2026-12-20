import assert from 'node:assert/strict';
import type { OrgLiveFlowEvent, OrgLiveFlowEdge } from './org-live-flow';
import { edgeDelivery, hubHandoff, uncoveredEdges } from './studio-flow-direction';
import { buildStudioHandoffFeed } from './studio-hud-board-model';
import { newTransfers, transferPoint, type TransferRoute } from './studio-live-transfers';

const raw = '2026-12-19 00:15:00', now = Date.parse('2026-12-19T00:15:10Z');
const msg: OrgLiveFlowEvent = {
  task_id: 'job', from_name: 'A', from_node_id: 'a', to_name: 'B', to_node_id: 'b', status: 'created',
  created_at: raw, completed_at: null, message_preview: 'ask', reply_preview: '', deliverables: [],
};
const sent = buildStudioHandoffFeed({ liveFlowEvents: [msg] })[0];
const done = buildStudioHandoffFeed({ liveFlowEvents: [{
  ...msg, status: 'replied', completed_at: raw, reply_preview: 'done', deliverables: [{ kind: 'file', label: 'output.pdf' }],
}] })[0];
assert.deepEqual([sent.sourceId, sent.targetId, sent.phase], ['a', 'b', 'task']);
assert.deepEqual([done.sourceId, done.targetId, done.phase, done.fromLabel, done.toLabel], ['b', 'a', 'delivery', 'B', 'A']);
const brief = { kind: 'file', label: 'brief.pdf', source: 'request' } as const;
const input = { ...msg, deliverables: [brief] };
const reply = { ...input, status: 'replied', reply_preview: 'done' };
const [request, response] = buildStudioHandoffFeed({ liveFlowEvents: [input, reply] });
assert.deepEqual([request.phase, request.sourceId, request.targetId], ['task', 'a', 'b']);
assert.deepEqual([response.phase, response.sourceId, response.targetId], ['reply', 'b', 'a']);
assert.equal(hubHandoff(reply).result, undefined);
assert.equal(hubHandoff({ ...reply, deliverables: [brief, { ...brief, label: 'new', source: 'reply' }] }).result?.label, 'new');
const edge: OrgLiveFlowEdge = { from_name: 'A', to_name: 'B', count: 1, replied_count: 1, deliverable_count: 1,
  reply_deliverable_count: 0, latest_status: 'replied', latest_task_id: 'job', latest_at: raw, latest_preview: 'done' };
assert.equal(edgeDelivery(edge), false);
assert.equal(edgeDelivery({ ...edge, reply_deliverable_count: 1 }), true);
assert.equal(edgeDelivery({ ...edge, reply_deliverable_count: 1, count: 3 }), false);
assert.deepEqual(uncoveredEdges([reply], [edge]), []);
assert.deepEqual(uncoveredEdges([], [edge]), [edge]);
const path: TransferRoute = { fromNodeId: 'a', toNodeId: 'b', action: 'dispatch', pathD: 'M 0 0 C 5 0 5 10 10 10' };
const reverse: TransferRoute = { fromNodeId: 'b', toNodeId: 'a', action: 'merge', pathD: 'M 10 10 L 0 0' };
const seen = new Map<string, number>();
const events = [sent];
assert.equal(newTransfers(events, [path], seen, now, true).length, 0);
assert.equal(newTransfers(events, [path], seen, now, false).length, 0);
assert.equal(newTransfers([done], [reverse], seen, now, false).length, 1);
assert.equal(newTransfers([done], [reverse], seen, now, false).length, 0);
assert.equal(newTransfers([done], [path], new Map(), now, false).length, 0);
const next = (patch = {}, route = path) => newTransfers([{ ...sent, ...patch }], [route], new Map(), now, false);
assert.equal(next({ phase: 'failed' }).length, 0);
assert.equal(next({ phase: 'other' }).length, 0);
assert.equal(next({ rawAt: 'unavailable' }).length, 0);
assert.equal(next({ rawAt: '2026-12-19 00:16:00' }).length, 0);
assert.equal(next({ rawAt: '2026-12-19 00:14:00' }).length, 0);
assert.equal(next({ sourceId: null }).length, 0);
assert.equal(next({}, { ...path, action: 'hierarchy' }).length, 0);
const many = Array.from({ length: 5 }, (_, i) => ({ ...sent, id: String(i), sourceId: 'a'+i, targetId: 'b'+i }));
const routes = many.map(m => ({ ...path, fromNodeId: m.sourceId, toNodeId: m.targetId }));
assert.equal(newTransfers(many, routes, new Map(), now, false).length, 3);
assert.equal(newTransfers([sent, { ...sent, id: 'same' }], [path], new Map(), now, false).length, 1);
const points = next()[0].points;
assert.deepEqual(transferPoint(points, 0.5), { x: 5, y: 5 });
assert.deepEqual(transferPoint(points, 1), { x: 10, y: 10 });
console.log('PASS Studio fresh handoffs, reply directions, scope, freshness, bounded activity, paths and de-duplication');
