import { strict as assert } from 'node:assert';
import { CallSession, type LiveView } from './call-session';
import type { CallTransport } from './call-tasks';
import type { GrokTurn, GrokVoice } from './grok-realtime';
import { callHint } from './agent-call';
import { t, setLanguagePreference } from './i18n';
import './i18n-call';

setLanguagePreference('zh');
const tick = async () => { for (let n = 0; n < 10; n++) await Promise.resolve(); };
const target = { cfg: { networkId: 'team', serverUrl: 'https://hub.example', token: 'test', username: 'sample' },
  nodeId: 'agent-A', alias: 'Private employee' };
const sent: string[] = [], spoken: string[] = [], steered: string[] = [];
let live!: LiveView, events!: GrokTurn;
let finish!: () => void, paused = false, interrupted = 0, closed = 0, valid = true;
let queries = 0, turnId = 'first', stage = 'thinking', wrongNetwork = false, done = false;
let fail = false;
let standardStreams = 0;
const transport: CallTransport = {
  canRealtime: () => true,
  realtime: async () => { standardStreams++; throw Error('unexpected standard voice stream'); },
  identify: async () => target.nodeId, requestId: () => 'req',
  send: async text => { sent.push(text); return { ok: true, task_id: 'task', voice_control_v1: true }; },
  control: async command => { steered.push(command.turn_id); return 'applied'; },
  recent: async () => [],
  inspect: async id => {
    queries++;
    if (fail) throw Error('offline');
    return { diagnostic: null, task: {
      network_id: wrongNetwork ? 'other' : 'team', from_name: 'sample', task_id: id, to_name: target.alias,
      to_node_id: 'agent-A', status: done ? 'replied' : 'running', consumed_at: '2026-01-01',
      result: done ? '仅限内部阅读的回复。' : undefined, thread_id: 'thread', turn_id: turnId, stage,
    } };
  },
};
const voice: GrokVoice = {
  close: () => { closed++; },
  announce: async text => { spoken.push(text); },
  listen(e) {
    events = e;
    return {
      push() {}, cancel() { paused = true; },
      finish: signal => new Promise(resolve => {
        const abort = () => { interrupted++; resolve(); };
        signal.addEventListener('abort', abort, { once: true });
        finish = () => { signal.removeEventListener('abort', abort); resolve(); };
      }),
    };
  },
};

const session = new CallSession(target, { canSend: true, current: () => valid, realtime: voice }, transport,
  { show: v => { live = v; }, refresh() {}, lost: () => assert.fail(), end: () => assert.fail() }, true);
function feed(frames: number, level = 0) { session.feed(new Int16Array(320 * frames).fill(level), 16000, 1); }
function talk() { feed(16, 3200); feed(40); return events; }
try {
  feed(1);
  await tick();
  assert.deepEqual(spoken, [t('call.grokWelcome')]);
  session.setManual(false);
  assert.equal(live.manual, true);
  const first = talk();
  assert.equal(await first.status(), 'none');
  assert.equal(first.receipt(['none']), t('call.noUpdate'));
  first.heard('确认发送');
  assert.equal(first.draft('检查最新构建'), 'awaiting_tap');
  assert.equal(first.draft('替换未确认的任务'), 'review_open');
  assert.equal(first.receipt(['awaiting_tap']), t('call.tapHint', { action: t('call.send') }));
  first.heard('停止任务');
  finish(); await tick();
  assert.equal(live.pending, '检查最新构建');
  assert.equal(live.sendAt, undefined);
  assert.equal(callHint(live, true, false), 'call.tapHint');
  assert.deepEqual(sent, []);
  await Promise.all([session.confirm(), session.confirm()]);
  assert.deepEqual(sent, ['检查最新构建']);
  const update = talk();
  assert.deepEqual(await Promise.all([update.status(), update.status()]), ['analyzing', 'analyzing']);
  assert.equal(queries, 1);
  stage = 'tool';
  assert.equal(await update.status(), 'using_tools');
  stage = 'private information';
  assert.equal(await update.status(), 'working');
  assert.equal(update.receipt(['working']), t('call.task.consumed'));
  assert.equal(update.receipt(['working']), live.task?.status);
  wrongNetwork = true;
  assert.equal(await update.status(), 'unconfirmed');
  assert.equal(update.receipt(['unconfirmed']), t('call.grokUnconfirmed'));
  wrongNetwork = false;
  fail = true;
  assert.equal(await update.status(), 'unconfirmed');
  fail = false;
  finish(); await tick();

  const previous = talk();
  previous.playing();
  session.talkNow();
  assert.equal(interrupted, 1);
  assert.equal(previous.draft('迟到的指令'), 'unavailable');
  previous.caption('迟到的字幕');
  assert.notEqual(live.caption, '迟到的字幕');
  feed(10, 3400);
  session.mute();
  assert.equal(paused, true);
  assert.equal(events.draft('取消的录音'), 'unavailable');
  session.mute();

  const followUp = talk();
  turnId = 'second';
  assert.equal(await followUp.status(), 'working');
  assert.equal(followUp.draft('同一回合追加'), 'awaiting_tap');
  finish(); await tick();
  assert.equal(session.canConfirm(), false);
  await session.confirm();
  assert.deepEqual(steered, []);
  assert.equal(sent.length, 1);
  session.dismiss();

  const current = talk();
  assert.equal(current.draft('只看最后一条'), 'awaiting_tap');
  finish(); await tick();
  await session.confirm();
  assert.deepEqual(steered, ['second']);
  await tick();
  done = true;
  const completed = talk();
  assert.equal(await completed.status(), 'completed');
  assert.equal(completed.receipt(['completed']), t('call.task.finished'));
  finish(); await tick();
  session.replay(); await tick();
  assert.equal(live.task?.result, '仅限内部阅读的回复。');
  assert.ok(spoken.includes(t('call.task.finished')));
  assert.ok(spoken.every(s => !s.includes('内部') && !s.includes(target.alias)));

  const late = talk();
  valid = false;
  assert.equal(late.draft('失效后回复'), 'unavailable');
  assert.equal(await late.status(), 'unconfirmed');
  assert.equal(sent.length, 1);
} finally {
  session.close(); session.close();
}
assert.equal(closed, 1);
assert.equal(standardStreams, 0, 'Grok calls do not start a second voice service when both modes are enabled');
console.log('PASS live call: manual review, verified progress, stale task, interruption, grant loss and private results');
