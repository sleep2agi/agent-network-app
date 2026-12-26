import assert from 'node:assert/strict';
import type { HubTask } from './api';
import { canFoldPeerExchange, isPeerDispatch, peerActivity, peerHistory, peerPreview, peerRequestParts, peerTimeline, recentPeerActions, recordPeerReport } from './peer-task-activity';

const now = Date.parse('2026-12-14T15:00:00Z');
const peer: HubTask = {
  task_id: 'example', from_node_id: 'n_a', from_name: 'A', to_name: 'B', status: 'delivered',
  created_at: '2026-12-14 14:59:00', delivered_at: '2026-12-14 14:59:02',
};
const expired = { ...peer, status: 'failed' as const, result: '[B] codex-app-server 错误: 任务 example 在队列中等待 30 分钟仍未开始' };
assert.equal(peerActivity(expired, now).state, 'queueExpired');
assert.equal(peerActivity({ ...expired, turn_id: 'started' }, now).state, 'failed');
assert.equal(peerActivity({ ...expired, task_id: 'different' }, now).state, 'failed');
assert(isPeerDispatch(peer, false));
assert(isPeerDispatch(peer, true));
assert(!isPeerDispatch({ ...peer, _proactive: true }, true));
assert(!isPeerDispatch({ ...peer, from_node_id: null }, false));
assert(!isPeerDispatch({ ...peer, task_id: '' }, true));
assert.equal(peerPreview('已合入 **#128**，修改了 `app.ts`。'), '已合入 #128，修改了 app.ts。');
assert.equal(peerPreview('见[进展](https://example.test/log?token=hidden_test_value)'), '见进展');
assert(!peerPreview('token=TEST_PRIVATE_1234').includes('TEST_PRIVATE'));
assert(!peerPreview('/home/sample/private/notes.md').includes('/home'));
assert.equal(peerPreview('x'.repeat(500)), 'x'.repeat(119) + '…');
assert.equal(peerPreview('源稿路径：/Users/editor/private/story.md'), '源稿路径： story.md');
assert.equal(peerPreview('源稿路径：C:\\Users\\editor\\private\\story.md'), '源稿路径： story.md');
for (const plain of ['【只有标题】', '请查阅本周排班表。', '[题目] 正文', '【' + '长'.repeat(33) + '】内容']) {
  assert.deepEqual(peerRequestParts(plain), { subject: '', short: plain, body: plain });
}
const opening = '请把公众号里的排产案例剪成一条 27 秒竖屏短片。';
const parts = peerRequestParts(peerPreview('【排班表】 ' + opening + '甲'.repeat(43) + ' token=TEST_PRIVATE_1234'));
assert.equal(parts.subject, '排班表');
assert.equal(parts.short, opening);
assert(parts.body.length > parts.short.length && !parts.body.includes('TEST_PRIVATE'));
assert.equal(peerRequestParts('📣'.repeat(66)).short, '📣'.repeat(56) + '…');
assert.equal(peerRequestParts('word '.repeat(15)).short, 'word '.repeat(11).trim() + '…');
assert.equal(peerPreview('  \n  '), '');
assert.equal(peerTimeline(peer).durationMs, null);
assert.equal(peerTimeline({ ...peer, completed_at: '2026-12-14 14:58:59' }).durationMs, null);
const log = peerTimeline({ ...peer, started_at: '2026-12-14 14:59:01', runtime_submitted_at: 'invalid',
  completed_at: '2026-12-14 15:05:00' });
assert.deepEqual(log.stamps.map(entry => entry.key), ['created', 'started', 'arrived', 'finished']);
assert.equal(log.durationMs, 360_000);
assert(!isPeerDispatch({ ...peer, _failed: true }, true));
assert(!isPeerDispatch({ ...peer, _pending: true }, false));
// Both endpoints must be known agents. A long human reply or pending
// request stays in the main transcript even with an identical display name.
const exchange = { ...peer, to_node_id: 'n_b', status: 'replied', content: 'sync', result: 'a'.repeat(176) };
assert(canFoldPeerExchange(exchange, false));
assert(canFoldPeerExchange({ ...exchange, result: '', reply: '1\n2\n3\n4\n5' }, false));
assert(!canFoldPeerExchange(exchange, true));
for (const patch of [
  { result: 'a'.repeat(175) }, { result: '1\n2\n3\n4' }, { result: '   ', content: 'a'.repeat(300) },
  { status: 'started' }, { status: 'failed' }, { status: 'timeout' }, { status: 'canceled' },
  { task_id: '' }, { from_node_id: null }, { to_node_id: '' }, { to_node_id: 'n_a' }, { from_name: '' },
  { late: true }, { _pending: true }, { _localId: 'echo' }, { _severity: 'error' }, { _taskNotice: {} },
  { _proactive: true }, { _failed: true }, { parent_task_id: 'for-owner' },
]) assert(!canFoldPeerExchange({ ...exchange, ...patch }, false), JSON.stringify(patch));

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

// A viewer can join after all tool events and receive only the responding
// snapshot, followed by a terminal task with no stage fields at all.
const replying: HubTask = { ...peer, stage: 'responding', stage_steps: [
  { stage: 'thinking', detail: privateText },
  { stage: 'tool', detail: '工具完成：glob · docs/**', started_at: '2026-12-14T14:59:04Z' },
  { stage: 'tool', detail: '工具完成：bash · ' + privateText, started_at: '2026-12-14T14:59:05Z' },
  { stage: 'tool', detail: read.detail, started_at: '2026-12-14T14:59:08Z' },
  { stage: 'tool', detail: '工具完成：read_file · docs/install.md', started_at: '2026-12-14T14:59:09Z' },
  { stage: 'responding', detail: privateText },
] };
const seen = recordPeerReport([], replying);
assert.deepEqual(seen.map(x => x.action), ['glob', 'bash', 'read']);
assert.equal(seen.at(-1)?.phase, 'done');
assert(!JSON.stringify(seen).includes(privateText));
assert.equal(recordPeerReport(seen, { ...replying, stage_steps: replying.stage_steps!.slice() }), seen);
assert.equal(recordPeerReport(seen, ended), seen);
assert.deepEqual(recordPeerReport([], ended), []);
assert.deepEqual(recordPeerReport(history, replying), seen);
const withLaterLiveStep = recordPeerReport(seen, {
  ...read, stage_updated_at: '2026-12-14T14:59:11Z', detail: '调用工具：edit · docs/index.md',
});
assert.equal(recordPeerReport(withLaterLiveStep, replying), withLaterLiveStep);
assert.equal(withLaterLiveStep.at(-1)?.target, 'index.md');
const oldSnapshot = { ...peer, steps: Array(20).fill({ kind: 'tool', label: 'Read' }) };
const recent = recordPeerReport([], oldSnapshot);
assert.equal(recent.length, 8);
assert.equal(recordPeerReport(recent, oldSnapshot), recent);
// The compact summary is a view over the existing reports. Opening it restores
// each timestamp. The two kinds of action can be interleaved, as in #6377.
const repeated = peerHistory({ steps: ['bash', 'bash', 'custom', 'bash', 'custom', 'bash', 'custom', 'bash']
  .map((tool, i) => ({ stage: 'tool', detail: '调用工具：' + tool + ' · ' + privateText,
    at: new Date(now + i * 1000).toISOString() })) });
assert.deepEqual(recentPeerActions(repeated, false).map(({ report, count }) => [report.action, count, report.at]),
  [['bash', 5, now + 7000], ['other', 3, now + 6000]]);
const detailed = recentPeerActions(repeated, true);
assert.deepEqual(detailed.map(row => row.report), [...repeated].reverse());
assert.equal(repeated[0]?.at, now);
assert(!JSON.stringify(detailed).includes(privateText));
const first = { ...seen[0]!, phase: 'error' as const };
const distinct = [first, ...seen, { ...seen[2]!, target: 'another.md' }];
const preview = recentPeerActions(distinct, false);
assert.equal(preview.length, 3);
assert.deepEqual(preview.map(row => row.report.target), ['another.md', 'install.md', first.target]);
assert.equal(preview[2]?.report.phase, 'error');
assert.deepEqual(recentPeerActions([], false), []);
assert.equal(recentPeerActions(recent, false)[0]?.count, 8);

console.log('PASS peer tasks: visibility, actual lifecycle, live reports, terminal priority, bounded public activity');
