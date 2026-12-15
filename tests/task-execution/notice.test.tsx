import { expect, test, mock } from 'bun:test';
import React from 'react';
import { act, create } from 'react-test-renderer';
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const host = (name: string) => ({ children, ...props }: any) => React.createElement(name, props, children);
mock.module('react-native', () => ({ View: host('View') }));
mock.module('./src/ui-text', () => ({ Text: host('Text') }));
mock.module('./src/icons', () => ({ Ionicons: host('Icon') }));
mock.module('./src/i18n-react', () => ({ useTranslation: () => {} }));
mock.module('./src/theme', () => ({ colors: {}, spacing: { xs: 4 } }));
const { default: Notice } = await import('./src/TaskExecutionNotice');
const { setLanguagePreference } = await import('./src/i18n');
setLanguagePreference('zh');

test('OpenCode queue receipt waits for consumption before showing execution', async () => {
  let tree: any;
  const base = { status: 'running', started_at: '2026-12-15 00:46:02' };
  const render = (task: typeof base & { runtime_submitted_at?: string; consumed_at?: string }) =>
    <Notice task={task} chatMode runtime="agent-node:opencode" isLatestWaiting />;
  await act(async () => { tree = create(render(base)); });
  const receipt = () => JSON.stringify(tree.toJSON());
  expect(receipt()).toContain('等待提交给 OpenCode');
  const queued = { ...base, runtime_submitted_at: '2026-12-15 01:39:50' };
  await act(async () => { tree.update(render(queued)); });
  expect(receipt()).toContain('已提交给 OpenCode，等待执行');
  expect(receipt()).toContain('请勿重复发送');
  expect(receipt()).not.toContain('正在启动');
  await act(async () => { tree.update(render({ ...queued, consumed_at: '2026-12-15 01:44:55' })); });
  expect(receipt()).toContain('chat-waiting-stage-thinking');
  expect(receipt()).not.toContain('等待执行');
  await act(async () => tree.unmount());
});

test('visible receipt changes from Hub delivery to submitted, consumed, then terminal', async () => {
  let tree: any;
  const base = { status: 'running', started_at: '2026-10-13 12:00:00' };
  await act(async () => { tree = create(<Notice task={base} detail />); });
  const state = (name: string) => expect(tree.root.findAll((n: any) => n.type === 'View' && n.props.testID === `task-execution-${name}`)).toHaveLength(1);
  state('received');
  expect(JSON.stringify(tree.toJSON())).toContain('当前没有精确排队名次');
  await act(async () => { tree.update(<Notice task={{ ...base, runtime_submitted_at: 'now' }} />); });
  state('submitted');
  await act(async () => { tree.update(<Notice task={{ ...base, consumed_at: 'now' }} />); });
  state('consumed');
  await act(async () => { tree.update(<Notice task={{ ...base, consumed_at: 'now', status: 'failed' }} />); });
  state('failed');
  await act(async () => tree.unmount());
});

test('legacy unknown and target disconnection are distinct rendered outcomes', async () => {
  let tree: any;
  await act(async () => { tree = create(<Notice task={{ status: 'running' }} detail />); });
  // #573：等待开始的文案改成「已送达，等待对方开始」。
  expect(JSON.stringify(tree.toJSON())).toContain('已送达，等待对方开始');
  await act(async () => { tree.update(<Notice task={{ status: 'running' }} detail diagnostic={{ schema_version: 1, code: 'target_no_live_sse', evidence: { task_status: 'running', runtime_consumed: false, runtime_submitted: false, target_ever_reported_runtime_evidence: false, target_session_status: 'idle', live_sse_connections: 0 } }} />); });
  expect(JSON.stringify(tree.toJSON())).toContain('Hub 未检测到目标接收连接');
  expect(JSON.stringify(tree.toJSON())).not.toContain('已送达，等待对方开始');
  await act(async () => tree.unmount());
});
