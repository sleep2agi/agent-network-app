import { strict as assert } from 'node:assert';
import { callEntryLayout, callCommand, spokenSummary, voiceConfirmationAllowed } from './agent-call';
import { CallTasks, ownTask, readReceipt, type CallTarget, type CallTransport } from './call-tasks';
import { t, setLanguagePreference } from './i18n';
import './i18n-call';

assert.deepEqual(callEntryLayout(false, false, 390, 12, 98), { labeled: false, button: 36, remaining: 342 });
assert.deepEqual(callEntryLayout(true, false, 920, 12, 98), { labeled: true, button: 98, remaining: 810 });
assert.deepEqual(callEntryLayout(true, true, 920, 12, 98), { labeled: false, button: 36, remaining: 872 });
assert.deepEqual(callEntryLayout(true, false, 420, 12, 98), { labeled: false, button: 36, remaining: 372 });
assert.equal(callEntryLayout(true, false, 860, 12, 128).labeled, false);

setLanguagePreference('zh');
assert.equal(callCommand('确认发送。'), 'confirm');
assert.equal(callCommand('不要确认发送！'), 'text');
assert.equal(callCommand('停止任务'), 'stopTask');
assert.equal(callCommand('停一下'), 'interrupt');
assert.equal(callCommand('现在到哪儿了？'), 'status');
assert.equal(callCommand('先别说了，查完发聊天。'), 'quiet');
assert.equal(callCommand('看完挂断'), 'text');
assert.equal(callCommand('Cancel task'), 'stopTask');
assert.equal(voiceConfirmationAllowed('检查最新一次构建。'), true);
assert.equal(voiceConfirmationAllowed('检查完删除旧文件'), false);
assert.equal(voiceConfirmationAllowed('请发布版本'), false);
assert.equal(spokenSummary('构建通过。文件已就绪。'), '构建通过。');
for (const s of ['请查看 https://example.test/', '密码是 1234', '订单 100001', 'my secret', '确认发送']) {
  assert.equal(spokenSummary(s), '');
}

const target: CallTarget = {
  cfg: { networkId: 'team', serverUrl: 'https://hub.example', token: 'test', username: 'sample' },
  nodeId: 'agent-A', alias: 'Alice',
};
const row = { network_id: 'team', task_id: 'task', from_name: 'sample', to_name: 'Alice', to_node_id: 'agent-A',
  status: 'delivered', meta_json: JSON.stringify({ client_request_id: 'id' }) };
assert.ok(ownTask(row, target, 'task'));
for (const mutation of [{ network_id: 'other' }, { from_name: 'another' }, { to_node_id: 'other' }, { task_id: 'old' },
  { network_id: undefined }, { to_node_id: null }, { from_node_id: 'another' }, { from_name: undefined }]) {
  assert.ok(!ownTask({ ...row, ...mutation }, target, 'task'));
}
assert.equal(readReceipt(row, null).status, t('call.task.received'));
assert.equal(readReceipt({ ...row, status: 'failed', result: 'ok' }, null).result, undefined);

const transport: CallTransport = {
  identify: async () => 'agent-A', requestId: () => 'id',
  send: async () => ({ ok: true, task_id: 'task' }),
  recent: async () => [row], inspect: async () => ({ task: row, diagnostic: null }),
};
const issues: string[] = [];
const hooks = { issue: (key: string) => { issues.push(key); }, refresh: () => {}, receipt: () => {} };
let writes = 0;
const lost = new CallTasks(target, { ...transport, send: async () => { writes++; throw Error('lost'); } }, hooks);
assert.equal(await lost.submit('one'), 'uncertain');
assert.equal(await lost.submit('two'), 'busy');
await lost.check();
assert.equal(lost.current?.id, 'task');
assert.equal(writes, 1);
lost.close();
const moved = new CallTasks(target, { ...transport, identify: async () => 'agent-B' }, hooks);
assert.equal(await moved.submit('no'), 'rejected');
assert.equal(issues.at(-1), 'changed');
moved.close();
let finish!: (s: string) => void;
const preflight = new CallTasks(target, { ...transport, identify: () => new Promise(resolve => { finish = resolve; }),
  send: async () => { throw Error('must not dispatch'); } }, hooks);
const flight = preflight.submit('no');
preflight.close();
finish('agent-A');
assert.equal(await flight, 'rejected');

let sent!: (response: { ok: true; task_id: string; voice_control_v1: boolean }) => void;
let polls = 0;
const slow = new CallTasks(target, { ...transport,
  send: () => new Promise(resolve => { sent = resolve; }),
  recent: async () => { polls++; return [{ ...row, status: 'replied' }]; },
  inspect: async () => ({ task: { ...row, status: 'replied', result: '完成。' }, diagnostic: null }),
}, hooks);
const late = slow.submit('review');
await Promise.resolve();
await slow.check();
assert.equal(polls, 0);
assert.equal(await slow.submit('duplicate'), 'busy');
sent({ ok: true, task_id: 'task', voice_control_v1: true });
assert.equal(await late, 'sent');
await slow.check();
assert.equal(slow.current?.terminal, true);
assert.equal(slow.current?.result, '完成。');
assert.equal(slow.busy, false);
slow.close();
console.log('PASS calls: dispatch once, reconcile a lost response, require a matching employee, check delayed replies');
