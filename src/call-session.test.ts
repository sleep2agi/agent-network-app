import { strict as assert } from 'node:assert';
import { callCommand } from './agent-call';
import { CallSession, callAsrErrorCaption, type LiveView } from './call-session';
import type { CallSpeech } from './call-media';
import type { CallTarget, CallTransport } from './call-tasks';
import { AsrError, DOUBAO_RESOURCE_ID } from './doubao-asr';
import { t, setLanguagePreference } from './i18n';
import './i18n-call';
import { VoiceRealtimeError, type VoiceRealtimeTurn } from './voice-realtime-client';

setLanguagePreference('zh');
assert.equal(callCommand('继续执行。'), 'text', 'outside a stop prompt this can be a real instruction');
assert.equal(callCommand('Keep going!', true), 'cancel');
assert.equal(callCommand('先别发了。'), 'cancel');
assert.equal(callCommand('打断播报'), 'interrupt');
assert.equal(callCommand('重听'), 'replay');
assert.equal(callCommand('不需要打断播报'), 'text');
const signal = (ticks: number, level = 3500) => new Int16Array(320 * ticks).fill(level);
const target: CallTarget = {
  cfg: { networkId: 'team', serverUrl: 'https://hub.example', token: 'test', username: 'sample' },
  nodeId: 'agent-A', alias: 'Alice',
};
const row = { network_id: 'team', task_id: 'task', from_name: 'sample', to_name: 'Alice', to_node_id: 'agent-A',
  status: 'delivered', meta_json: JSON.stringify({ client_request_id: 'id' }) };
const transport: CallTransport = {
  identify: async () => 'agent-A', requestId: () => 'id',
  send: async () => ({ ok: true, task_id: 'task' }),
  recent: async () => [row], inspect: async () => ({ task: row, diagnostic: null }),
};
let live!: LiveView;
let next = '';
const submits: string[] = [];
let completion: ((text: string) => void) | undefined;
let stops = 0;
let delayed = false;
const speech: CallSpeech = {
  current: () => true, input: 'sample', output: 'sample', canSend: true,
  listen: interim => ({
    push: () => interim('确认发送'), cancel: () => { stops++; },
    finish: () => delayed ? new Promise<string>(resolve => { completion = resolve; }) : Promise.resolve(next),
  }),
  speak: async () => {},
};
const call = new CallSession(target, speech, { ...transport, send: async text => {
  submits.push(text); return { ok: true, task_id: 'task' };
} }, { end: () => call.close(), lost: () => assert.fail(), show: view => { live = view; }, refresh: () => {} }, true);
const input = async (text: string) => {
  next = text;
  call.feed(signal(15), 16000, 1);
  call.feed(signal(40, 0), 16000, 1);
  await new Promise(resolve => setTimeout(resolve, 0));
};
call.feed(signal(1, 0), 16000, 1);
await Promise.resolve();
call.feed(signal(1260), 16000, 1);
assert.equal(live.caption, t('call.tooLong'));
await input('检查截断后的半句话');
assert.equal(live.pending, '', 'discard the tail even after the session reset');
await input('看'.repeat(4001));
assert.equal(call.canConfirm(), false);
assert.equal(live.caption, t('call.overLimit'));
assert.equal(live.sendAt, undefined);
call.dismiss();
call.setManual(true);
await input('删除备份');
assert.equal(live.sendAt, undefined);
await input('确认发送');
assert.equal(submits.length, 0, 'screen confirmation required');
call.dismiss();
await input('检查构建');
assert.equal(submits.length, 0, 'interim cannot trigger send');
assert.equal(call.outcome, undefined);
await input('确认发送');
await call.confirm();
assert.deepEqual(submits, ['检查构建']);
assert.deepEqual(call.outcome, { state: 'submitted', nodeId: 'agent-A', taskId: 'task' });
await input('进度');
assert.equal(live.task?.id, 'task');
await input('只看最新一次');
await call.confirm();
assert.deepEqual(submits, ['检查构建', '只看最新一次'], 'without steer the follow-up is a normal task');
call.dismiss();
call.mute();
await input('不要记录');
assert.equal(live.pending, '');
call.mute();
delayed = true;
await input('挂断后不许投递');
call.close();
completion?.('确认发送');
await Promise.resolve();
assert.equal(submits.length, 2);
assert.equal(stops, 2, 'one oversized utterance and one unfinished on hangup');
console.log('PASS call: capture, command review, playback, task identity, lost ack, control and hangup');

// Only the explicit action replaces a sentence. A cancelled recognizer can
// resolve after a newer turn starts, and its result must be ignored.
let rejectAsr = false;
const replacements: string[] = [];
const retry = new CallSession(target, { ...speech,
  listen: fn => {
    const asr = speech.listen(fn);
    return { ...asr, finish: () => rejectAsr ? Promise.reject(Error('offline')) : asr.finish() };
  },
}, { ...transport, send: async text => {
  replacements.push(text); return { ok: true, task_id: 'task' };
} }, { end: () => assert.fail(), lost: () => assert.fail(), show: view => { live = view; }, refresh: () => {} }, true);
const dictate = async (text: string) => {
  next = text;
  retry.feed(signal(15), 16000, 1);
  retry.feed(signal(40, 0), 16000, 1);
  await new Promise(resolve => setTimeout(resolve, 0));
};
retry.feed(signal(1, 0), 16000, 1);
retry.setManual(true);
retry.retake();
assert.equal(live.retake, undefined);
delayed = false;
await dictate('检查日志');
await dictate('我想改成查看昨天的');
const original = '检查日志\n我想改成查看昨天的';
assert.equal(live.pending, original, 'no guessing from natural language');
for (const cancel of ['cancel', 'mute']) {
  retry.retake();
  assert.equal(retry.canConfirm(), false);
  await retry.confirm();
  retry.dismiss();
  delayed = true;
  await dictate('迟到的结果');
  assert.equal(live.input, 'recognizing');
  if (cancel === 'mute') {
    retry.mute();
    retry.retake();
    assert.equal(live.retake, undefined);
    retry.mute();
  } else retry.cancelRetake();
  retry.retake();
  completion?.('确认发送');
  await Promise.resolve();
  assert.equal(live.pending, original);
  assert.equal(live.retake, 'active');
  retry.cancelRetake();
}
delayed = false;
retry.retake();
retry.feed(signal(12), 16000, 1);
retry.cancelRetake();
await dictate('确认发送');
assert.equal(live.pending, original, 'ignore the rest of a cancelled utterance until silence');
assert.deepEqual(replacements, []);
for (rejectAsr of [true, false]) {
  retry.retake();
  await dictate('   ');
  assert.equal(live.pending, original);
  assert.equal(live.retake, 'failed');
  assert.equal(retry.canConfirm(), true);
}
for (const words of ['挂断', '确认发送', '删除草稿']) {
  retry.retake();
  await dictate(words);
  assert.equal(live.pending, words);
  assert.equal(live.retake, undefined);
}
await dictate('确认发送');
assert.deepEqual(replacements, [], 'a replacement requiring a tap still cannot be confirmed by voice');
await retry.confirm();
assert.deepEqual(replacements, ['删除草稿']);
retry.close();
console.log('PASS call: explicit retake, cancel, mute, stale and failed ASR, command-like dictation');

let current = { ...row, thread_id: 'thread', turn_id: 'a', consumed_at: '2026-02-01 10:20:30' };
const controls: { task_id: string; operation: string; text: string; turn_id: string }[] = [];
let activeSends = 0;
let accepted: 'applied' | 'changed' | 'unknown' = 'applied';
const spoken: string[] = [];
const owned = new CallSession(target, { ...speech, speak: async text => { spoken.push(text); } }, { ...transport,
  send: async () => {
    activeSends++;
    return { ok: true, task_id: 'task', voice_control_v1: true };
  },
  inspect: async () => ({ task: current, diagnostic: null }),
  control: async command => { controls.push(command); return accepted; },
}, { end: () => owned.close(), lost: () => assert.fail(), show: view => { live = view; }, refresh: () => {} }, true);
delayed = false;
const say = async (text: string) => {
  next = text;
  owned.feed(signal(15), 16000, 1);
  owned.feed(signal(40, 0), 16000, 1);
  await new Promise(resolve => setTimeout(resolve, 0));
};
owned.feed(signal(1, 0), 16000, 1);
await say('检查构建日志');
await say('确认发送');
await owned.tasks.check(false);
assert.deepEqual(owned.outcome, { state: 'working', nodeId: 'agent-A', taskId: 'task' });
await say('所有日志');
owned.retake();
await say('只看最新一次。');
assert.ok(owned.canConfirm());
assert.equal(live.pending, '只看最新一次。');
assert.equal(controls.length, 0);
await say('确认发送');
assert.equal(activeSends, 1);
assert.equal(controls[0].operation, 'steer');
assert.equal(controls[0].text, '只看最新一次。');
assert.equal(controls[0].turn_id, 'a');
assert.equal(live.caption, t('call.added'));
assert.deepEqual(spoken, [], 'no welcome, review, acknowledgement or progress speech');
const beforeReview = spoken.length;
for (let i = 0; i < 2; i++) {
  owned.requestStop(owned.tasks.current);
  assert.equal(live.caption, t('call.stopReview'));
  owned.cancelStop();
}
assert.equal(spoken.length, beforeReview, 'reopening the visual prompt does not consume the speech slot');
assert.equal(controls.length, 1);
await say('停止任务');
assert.equal(spoken.at(-1), t('call.stopReview'), 'a voice request still gets the spoken review');
await say('确认发送');
assert.ok(live.stopTarget);
assert.equal(live.taskTitle, '检查构建日志', 'review the original task before stopping a running turn');
assert.equal(controls.length, 1, 'voice never confirms a stop');
await say('继续执行');
assert.equal(live.stopTarget, undefined, 'keep working cancels only the stop review');
await say('停止任务');
await owned.confirmStop();
assert.equal(controls[1].operation, 'interrupt');
assert.equal(live.caption, t('call.stopAck'));
assert.ok(!spoken.includes(t('call.stopAck')), 'reserve synthesis for the actual worker result');
await say('检查第二步');
accepted = 'unknown';
await owned.confirm();
assert.equal(live.pending, '');
assert.equal(live.caption, t('call.controlUnknown'));
await owned.confirm();
assert.equal(controls.length, 3, 'loss of an acknowledgement cannot cause automatic resend');
await say('停止任务');
current = { ...current, turn_id: 'b' };
await owned.tasks.check(false);
await owned.confirmStop();
assert.equal(controls.length, 3, 'do not interrupt a replacement turn');
assert.equal(live.caption, t('call.controlExpired'), 'the old stop review is no longer valid');
await say('再看一次');
owned.retake();
current = { ...current, turn_id: 'c' };
await owned.tasks.check(false);
await say('看最近十次');
assert.equal(live.followUp?.turnId, 'b');
assert.equal(owned.canConfirm(), true);
assert.equal(owned.steerTarget(), undefined);
assert.equal(controls.length, 3, 'never steer a new turn with a replacement');
owned.dismiss();
delayed = true;
await say('只看最新一次');
current = { ...current, status: 'replied' };
await owned.tasks.check(false);
completion?.('只看最新一次');
await Promise.resolve();
assert.equal(live.pending, '只看最新一次');
assert.equal(owned.canConfirm(), true);
await owned.confirm();
assert.equal(activeSends, 2, 'the previous turn finished during recognition, send a new task');
assert.equal(controls.length, 3);
owned.close();
console.log('PASS call: turn-bound steering, tap-only stop, no duplicate or stale controls');

// Late reconciliation must not prevent a distinct follow-up or repeat the old request.
let attempts = 0;
const uncertain = new CallSession(target, speech, { ...transport,
  send: async () => { attempts++; throw Error('connection lost'); },
  recent: async () => [{ ...row, status: 'replied', result: '已完成。' }],
}, { end: () => {}, lost: () => assert.fail(), show: view => { live = view; }, refresh: () => {} }, true);
uncertain.feed(signal(1, 0), 16000, 1);
await uncertain.tasks.submit('检查日志');
assert.equal(live.uncertain, true);
assert.deepEqual(uncertain.outcome, { state: 'unverified' });
uncertain.feed(signal(12), 16000, 1);
uncertain.feed(signal(36, 0), 16000, 1);
await uncertain.tasks.check();
assert.equal(live.task?.terminal, true);
assert.deepEqual(uncertain.outcome, { state: 'reply', taskId: 'task', nodeId: 'agent-A' });
completion?.('只看最后一条');
await Promise.resolve();
assert.equal(live.pending, '只看最后一条');
assert.equal(uncertain.canConfirm(), true);
await uncertain.confirm();
assert.equal(attempts, 2);
uncertain.close();

// Never display another recipient's task, even when the Hub returned the same ID.
const stale = new CallSession(target, speech, { ...transport,
  send: async () => ({ ok: true, queued: true, task_id: 'task' }),
  inspect: async () => ({ task: { ...row, to_node_id: 'agent-B', result: '完成' }, diagnostic: null }),
}, { end: () => {}, lost: () => assert.fail(), show: () => {}, refresh: () => {} }, false);
await stale.tasks.submit('检查日志');
await stale.tasks.check(false);
assert.deepEqual(stale.outcome, { state: 'queued', taskId: 'task', nodeId: 'agent-A' });
stale.close();

let deliver!: () => void;
const inFlight = new CallSession(target, speech, { ...transport,
  send: () => new Promise(resolve => { deliver = () => resolve({ ok: true, task_id: 'task' }); }),
}, { end: () => {}, lost: () => assert.fail(), show: () => {}, refresh: () => {} }, false);
const sending = inFlight.tasks.submit('检查日志');
await Promise.resolve();
assert.deepEqual(inFlight.outcome, { state: 'unverified' });
inFlight.close();
deliver();
await sending;
assert.deepEqual(inFlight.outcome, { state: 'unverified' }, 'a late receipt never updates the closed call');

// The original work may finish before its control acknowledgement returns.
let resolveControl!: (result: 'applied') => void;
let complete = false;
const fast = new CallSession(target, speech, { ...transport,
  send: async () => ({ ok: true, task_id: 'task', voice_control_v1: true }),
  inspect: async () => ({ task: { ...current, status: complete ? 'replied' : 'delivered',
    result: complete ? '已按要求停止。' : '' }, diagnostic: null }),
  control: () => new Promise(resolve => { resolveControl = resolve; }),
}, { end: () => {}, lost: () => assert.fail(), show: view => { live = view; }, refresh: () => {} }, false);
await fast.tasks.submit('检查日志');
await fast.tasks.check(false);
fast.requestStop(fast.tasks.current);
const stopping = fast.confirmStop();
complete = true;
await fast.tasks.check(false);
assert.equal(live.caption, '已按要求停止。');
resolveControl('applied');
await stopping;
assert.equal(live.caption, '已按要求停止。', 'keep the real result even if the stop receipt arrives later');
fast.close();

// System playback without verified echo cancellation must not grant itself
// confirmation from the speaker. The red hang-up still terminates playback.
for (const aec of [false, true]) {
  let listening = 0;
  let aborted = false;
  const duplex = new CallSession(target, { ...speech,
    listen: cb => { listening++; return speech.listen(cb); },
    speak: async (_, abort, playing) => {
      playing();
      await new Promise(resolve => abort.addEventListener('abort', () => { aborted = true; resolve(null); }));
    },
  }, { ...transport, inspect: async () => ({ task: { ...row, status: 'replied', result: '已完成。' }, diagnostic: null }) },
  { end: () => {}, lost: () => assert.fail(), show: view => { live = view; }, refresh: () => {} }, aec);
  duplex.feed(signal(1, 0), 16000, 1);
  assert.equal(live.output, 'idle');
  await duplex.tasks.submit('检查日志');
  await duplex.tasks.check(false);
  assert.equal(live.output, 'speaking');
  duplex.feed(signal(10), 16000, 1);
  assert.equal(listening, aec ? 1 : 0);
  assert.equal(aborted, aec);
  duplex.close();
  assert.equal(aborted, true);
}
console.log('PASS call: late reconciliation, echo gate, barge-in and actual player abort');

// The effective route may change mid-word. Never combine frames from two
// routes, leave a disabled mic off, and keep the existing task untouched.
for (const mode of ['tap', 'route', 'mute']) {
  let starts = 0, aborted = 0;
  const sends: string[] = [];
  const session = new CallSession(target, {
    ...speech,
    listen: () => {
      starts++;
      return { push() {}, cancel() {}, finish: async () => starts === 1 ? '检查日志' : '确认发送' };
    },
    speak: async (_, abort, playing) => {
      playing();
      await new Promise<void>(resolve => abort.addEventListener('abort', () => { aborted++; resolve(); }));
    },
  }, { ...transport,
    send: async text => { sends.push(text); return { ok: true, task_id: 'task' }; },
    inspect: async () => ({ task: { ...row, status: 'replied', result: '已完成。' }, diagnostic: null }),
  },
  { end: () => {}, lost: () => assert.fail(), show: view => { live = view; }, refresh: () => {} }, false);
  try {
    session.feed(signal(1, 0), 16000, 1, true);
    await session.tasks.submit('之前的任务');
    await session.tasks.check(false);
    assert.equal(live.output, 'speaking');
    session.feed(signal(6), 16000, 1, true);
    session.feed(signal(50), 16000, 1, false);
    assert.equal(live.handsFree, false);
    assert.equal(starts, 0);
    if (mode === 'route') {
      session.feed(signal(1), 16000, 1, true);
      assert.equal(starts, 0, 'do not reuse pre-route speech');
      session.feed(signal(9), 16000, 1, true);
    } else {
      if (mode === 'mute') session.mute();
      session.talkNow();
      session.talkNow();
      session.feed(signal(6), 16000, 1, false);
    }
    assert.equal(aborted, 1);
    if (mode === 'mute') {
      assert.equal(starts, 0);
      assert.ok(live.muted);
      continue;
    }
    assert.equal(starts, 1, 'listen immediately without the playback tail delay');
    session.feed(signal(29, 0), 16000, 1);
    await Promise.resolve();
    assert.equal(live.pending, '检查日志');
    session.replay();
    assert.equal(live.output, 'speaking');
    session.talkNow();
    session.feed(signal(10), 16000, 1);
    session.feed(signal(28, 0), 16000, 1);
    await Promise.resolve();
    assert.equal(starts, 2);
    assert.deepEqual(sends, ['之前的任务'], 'a cut playback must not approve a pending task');
    assert.equal(live.sendAt, undefined);
    assert.equal(live.pending, '检查日志');
  } finally {
    session.close();
  }
}
console.log('PASS call: route changes, instant tap, mute and interrupted confirmation');

// Real audio gate and grace timer. A non-steer worker can finish either
// request first. Its older receipt must never replace the latest subject.
let phrase = '', ticket = 0, completed = 0, refreshes = 0;
const sent: string[] = [], answers: string[] = [];
let finishAnswer!: () => void;
const auto = new CallSession(target, { ...speech,
  listen: () => ({ push() {}, cancel() {}, finish: async () => phrase }),
  speak: (text, _signal, playing) => new Promise<void>(resolve => {
    answers.push(text); playing(); finishAnswer = resolve;
  }),
}, {
  ...transport, requestId: () => String(++ticket),
  send: async (text, id) => { sent.push(text); return { ok: true, task_id: id, queued: id !== '1' }; },
  inspect: async id => ({ task: { ...row, meta_json: undefined, task_id: id,
    status: Number(id) <= completed ? 'replied' : 'running',
    result: Number(id) <= completed ? '任务' + id + '完成。' : undefined }, diagnostic: null }),
}, { end: () => auto.close(), lost: () => assert.fail(), show: v => { live = v; }, refresh: () => { refreshes++; } }, true);
const wait = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
const speakLine = async (text: string) => {
  phrase = text;
  auto.feed(signal(12), 16000, 1);
  auto.feed(signal(40, 0), 16000, 1);
  await wait();
};
auto.feed(signal(1, 0), 16000, 1);
await speakLine('丢弃我');
auto.dismiss();
assert.equal(live.sendAt, undefined);
await speakLine('这句要替换');
auto.retake();
assert.equal(live.sendAt, undefined);
await speakLine('试试取消');
assert.ok(live.sendAt);
await speakLine('不用发了。');
assert.equal(live.pending, '');
const first = '呃，你看看现在整个项目的情况是什么样子啊？';
await speakLine(first);
assert.ok(live.sendAt && live.sendAt <= Date.now() + 1500);
await wait(450);
auto.feed(signal(12), 16000, 1);
assert.equal(live.sendAt, undefined, 'speech onset suspends the timer before the next final transcript');
await wait(1150);
assert.deepEqual(sent, []);
phrase = '包括今天的进展。';
auto.feed(signal(40, 0), 16000, 1);
await wait(1600);
assert.deepEqual(sent, [first + '\n' + phrase]);
assert.deepEqual(answers, []);
await speakLine('再查另一个分支。');
assert.ok(auto.canConfirm() && live.sendAt && !auto.steerTarget());
await wait(1600);
assert.deepEqual(sent, [first + '\n包括今天的进展。', '再查另一个分支。']);
assert.equal(auto.outcome?.state, 'queued');
assert.deepEqual(answers, []);
completed = 2;
await auto.tasks.check(false);
assert.deepEqual(answers, ['任务1完成。']);
finishAnswer();
await wait();
assert.deepEqual(answers, ['任务1完成。', '任务2完成。']);
assert.equal(live.task?.id, '2');
assert.equal(refreshes, 4);
assert.equal(auto.tasks.busy, false);
finishAnswer();
await wait(140);
// A queued second answer must not take the mic back immediately after Talk.
await auto.tasks.submit('查第三项');
await auto.tasks.submit('查第四项');
completed = 4;
await auto.tasks.check(false);
assert.equal(answers.at(-1), '任务3完成。');
auto.talkNow();
await wait();
assert.equal(live.output, 'idle');
auto.feed(signal(12), 16000, 1, false);
await wait(1550);
assert.equal(live.input, 'capturing');
assert.equal(answers.length, 3);
phrase = '取消';
auto.feed(signal(40, 0), 16000, 1);
await wait();
assert.equal(answers.at(-1), '任务4完成。');
finishAnswer();
await wait(350);
await speakLine('挂断前这一句不能发。');
assert.ok(live.sendAt);
auto.close();
await wait(1550);
assert.equal(sent.length, 4);
console.log('PASS call: hands-free debounce, cancellation, simultaneous replies and hangup');

// Realtime SSE (#6565): sentence-0 immediate playback via SentenceTtsQueue,
// multi-turn history tracking, synchronous barge-in abort, task_dispatched
// live tracking + chat refresh, and 503 seamless fallback to tasks.submit.
{
  const prefetched: string[] = [];
  const played: string[] = [];
  const receivedTurns: (readonly VoiceRealtimeTurn[])[] = [];
  const finishClips: Array<() => void> = [];
  let activeClipAbort: AbortSignal | undefined;
  let activeSseAbort: AbortSignal | undefined;
  let releaseSse: (() => void) | undefined;
  let rtRefreshes = 0;
  let rtMode: 'stream' | 'dispatch' | 'barge' | 'fallback503' = 'stream';
  let rtTaskDone = false;
  const legacySends: string[] = [];
  let rtPhrase = '';

  const rtSession = new CallSession(
    target,
    {
      ...speech,
      listen: () => ({ push() {}, cancel() {}, finish: async () => rtPhrase }),
      prefetch: async text => { prefetched.push(text); return { audio: text }; },
      playClip: (clip, abort, playing) => new Promise<void>(resolve => {
        played.push(clip.audio);
        activeClipAbort = abort;
        playing();
        const done = () => resolve();
        abort.addEventListener('abort', done, { once: true });
        finishClips.push(done);
      }),
      speak: async text => { played.push(`fallback:${text}`); },
    },
    {
      ...transport,
      requestId: () => 'rt-req-1',
      send: async text => { legacySends.push(text); return { ok: true, task_id: 'legacy-task' }; },
      inspect: async id => ({
        task: {
          ...row,
          task_id: id,
          meta_json: JSON.stringify({ client_request_id: 'rt-req-1' }),
          status: rtTaskDone ? 'replied' : 'delivered',
          consumed_at: '2026-12-21 10:00:00',
          stage: rtTaskDone ? undefined : 'tool',
          result: rtTaskDone ? '[Alice] 构建 0.2.761 通过，Token Plan 正常。\n```log\nok\n```' : undefined,
        },
        diagnostic: null,
      }),
      canRealtime: () => true,
      realtime: async (req, handlers, abort) => {
        receivedTurns.push(req.turns);
        activeSseAbort = abort;
        if (rtMode === 'fallback503') throw new VoiceRealtimeError('realtime_model_unconfigured', 503);
        if (rtMode === 'stream') {
          handlers.onSentence?.({ index: 0, text: '你好，我在听。' });
          handlers.onSentence?.({ index: 1, text: '今天一切正常。' });
          const ev = { model: 'fast', provider: 'hub', sentences: 2, dispatched: false };
          handlers.onDone?.(ev);
          return ev;
        }
        if (rtMode === 'barge') {
          handlers.onSentence?.({ index: 0, text: '第一句正在播报。' });
          await new Promise<void>(resolve => {
            releaseSse = resolve;
            abort.addEventListener('abort', () => resolve(), { once: true });
          });
          handlers.onSentence?.({ index: 1, text: '打断后不该播放。' });
          return null;
        }
        handlers.onSentence?.({ index: 0, text: '好的，我让后端去查日志。' });
        handlers.onTaskDispatched?.({
          task_id: 'rt-task-9',
          task: '帮我查一下最新日志',
          summary: '查最新日志',
          alias: 'Alice',
          node_id: 'agent-A',
          status: 'delivered',
          idempotent_replay: false,
        });
        const ev = { model: 'fast', provider: 'hub', sentences: 1, dispatched: true, task_id: 'rt-task-9' };
        handlers.onDone?.(ev);
        return ev;
      },
    },
    { end: () => rtSession.close(), lost: () => assert.fail(), show: v => { live = v; }, refresh: () => { rtRefreshes++; } },
    true,
  );
  const rtSpeak = async (text: string) => {
    rtPhrase = text;
    rtSession.feed(signal(12), 16000, 1);
    rtSession.feed(signal(40, 0), 16000, 1);
    await wait();
  };
  rtSession.feed(signal(1, 0), 16000, 1);
  rtSession.setManual(true);

  // 1) Sentence 0 plays immediately and sentence 1 prefetches in parallel.
  await rtSpeak('在吗');
  await rtSession.confirm();
  await wait();
  assert.deepEqual(prefetched, ['你好，我在听。', '今天一切正常。']);
  assert.deepEqual(played, ['你好，我在听。']);
  assert.equal(live.output, 'speaking');
  assert.equal(live.caption, '你好，我在听。');
  finishClips.shift()?.();
  await wait();
  assert.deepEqual(played, ['你好，我在听。', '今天一切正常。']);
  assert.equal(live.caption, '今天一切正常。');
  finishClips.shift()?.();
  await wait();
  assert.equal(live.output, 'idle');
  assert.equal(rtSession.canReplay, true);

  // 2) Mid-stream barge-in synchronously aborts both SSE and SentenceTtsQueue.
  rtMode = 'barge';
  await rtSpeak('讲个长故事');
  const bargeTurn = rtSession.confirm();
  await wait();
  assert.equal(receivedTurns[1].length, 2, 'previous user+assistant turn passed to realtime');
  assert.equal(live.output, 'speaking');
  assert.equal(activeSseAbort?.aborted, false);
  assert.equal(activeClipAbort?.aborted, false);
  rtSession.feed(signal(12), 16000, 1); // AEC barge-in -> gate.begin -> synchronous cut
  assert.equal(activeSseAbort?.aborted, true, 'SSE stream aborted synchronously on barge-in');
  assert.equal(activeClipAbort?.aborted, true, 'SentenceTtsQueue clip aborted synchronously on barge-in');
  assert.equal(live.output, 'idle');
  releaseSse?.();
  await bargeTurn;
  rtSession.feed(signal(40, 0), 16000, 1);
  await wait();
  rtSession.dismiss();
  assert.ok(!played.includes('打断后不该播放。'));

  // 3) task_dispatched mounts CallTasks, refreshes chat, syncs live stage, announces completion.
  rtMode = 'dispatch';
  await rtSpeak('帮我查一下最新日志');
  await rtSession.confirm();
  await wait();
  assert.equal(rtRefreshes, 1, 'chat refreshed immediately on task_dispatched');
  assert.equal(live.taskTitle, '查最新日志');
  assert.equal(live.task?.id, 'rt-task-9');
  assert.deepEqual(rtSession.outcome, { nodeId: 'agent-A', taskId: 'rt-task-9', state: 'submitted' });
  await rtSession.tasks.check(false);
  assert.equal(live.task?.status, t('call.stage.tool'));
  assert.equal(live.caption, '好的，我让后端去查日志。', 'stage poll does not clobber active spoken caption');
  rtTaskDone = true;
  await rtSession.tasks.check(false);
  // Finish realtime sentence clip; queued terminal reply should play automatically right after.
  finishClips.pop()?.();
  await wait();
  assert.equal(played.at(-1), 'fallback:构建 0.2.761 通过，Token Plan 正常。');

  // 4) 503 realtime_model_unconfigured silently falls back to tasks.submit.
  rtMode = 'fallback503';
  await rtSpeak('回退检查状态');
  await rtSession.confirm();
  assert.deepEqual(legacySends, ['回退检查状态']);
  assert.equal(live.task?.id, 'legacy-task');
  assert.notEqual(live.caption, t('call.offline'));
  rtSession.close();

  // 5) When canRealtime() is false, realtime is skipped completely.
  let realtimeCalled = 0;
  const legacyOnlySends: string[] = [];
  const offSession = new CallSession(
    target,
    { ...speech, listen: () => ({ push() {}, cancel() {}, finish: async () => '只走旧链路' }) },
    {
      ...transport,
      send: async text => { legacyOnlySends.push(text); return { ok: true, task_id: 'old-1' }; },
      canRealtime: () => false,
      realtime: async () => { realtimeCalled++; return null; },
    },
    { end: () => {}, lost: () => assert.fail(), show: () => {}, refresh: () => {} },
    true,
  );
  offSession.feed(signal(1, 0), 16000, 1);
  offSession.setManual(true);
  offSession.feed(signal(12), 16000, 1);
  offSession.feed(signal(40, 0), 16000, 1);
  await wait();
  await offSession.confirm();
  assert.equal(realtimeCalled, 0);
  assert.deepEqual(legacyOnlySends, ['只走旧链路']);
  offSession.close();
  console.log('PASS call: realtime SSE sentence queue, synchronous barge-in, task_dispatched and 503 fallback');
}

// #6580 PR2: hands-free realtime skips 1500ms countdown, keeps lastHeard + thinking
// visible while waiting for sentence 0, and clears thinking on sentence / cut / fallback.
{
  let hfLive!: LiveView;
  let hfPhrase = '';
  const hfRequests: string[] = [];
  let emitSentence: ((text: string) => void) | undefined;
  let resolveStream: (() => void) | undefined;
  let rejectStream: ((err: unknown) => void) | undefined;
  let lastAbort: AbortSignal | undefined;
  const fallbackSubmits: string[] = [];

  const hf = new CallSession(
    target,
    {
      ...speech,
      listen: () => ({ push() {}, cancel() {}, finish: async () => hfPhrase }),
      speak: async () => {},
    },
    {
      ...transport,
      send: async text => { fallbackSubmits.push(text); return { ok: true, task_id: 'fb-1' }; },
      canRealtime: () => true,
      realtime: async (req, handlers, abort) => {
        hfRequests.push(req.text);
        lastAbort = abort;
        emitSentence = text => handlers.onSentence?.({ index: 0, text });
        return new Promise((resolve, reject) => {
          resolveStream = () => resolve({ model: 'fast', provider: 'hub', sentences: 1, dispatched: false });
          rejectStream = reject;
          abort.addEventListener('abort', () => resolve(null), { once: true });
        });
      },
    },
    { end: () => hf.close(), lost: () => assert.fail(), show: v => { hfLive = v; }, refresh: () => {} },
    true,
  );

  const hfSay = async (text: string) => {
    hfPhrase = text;
    hf.feed(signal(12), 16000, 1);
    hf.feed(signal(40, 0), 16000, 1);
    await wait();
  };

  hf.feed(signal(1, 0), 16000, 1);
  // Hands-free (manual=false) + canUseRealtime() -> immediate dispatch (no 1500ms countdown).
  await hfSay('今天构建怎么样');
  assert.deepEqual(hfRequests, ['今天构建怎么样'], 'hands-free realtime sends immediately without 1.5s countdown');
  assert.equal(hfLive.sendAt, undefined);
  assert.equal(hfLive.thinking, true);
  assert.equal(hfLive.lastHeard, '今天构建怎么样');
  assert.equal(hfLive.caption, t('call.thinkingCaption'));

  // Sentence 0 clears thinking while preserving lastHeard until next utterance.
  emitSentence?.('全部构建都是绿的。');
  await wait();
  assert.equal(hfLive.thinking, false);
  assert.equal(hfLive.lastHeard, '今天构建怎么样');
  assert.equal(hfLive.caption, '全部构建都是绿的。');
  resolveStream?.();
  await wait();

  // Next speech onset clears previous lastHeard and interrupts any thinking state.
  hfPhrase = '帮我重启服务';
  hf.feed(signal(12), 16000, 1);
  assert.equal(hfLive.lastHeard, undefined);
  assert.equal(hfLive.thinking, false);
  hf.feed(signal(40, 0), 16000, 1);
  await wait();
  assert.equal(hfLive.thinking, true);
  assert.equal(hfLive.lastHeard, '帮我重启服务');
  // Cutting while still thinking aborts SSE and clears thinking immediately.
  hf.cut();
  assert.equal(lastAbort?.aborted, true);
  assert.equal(hfLive.thinking, false);

  // 503 during thinking clears thinking and falls back seamlessly to tasks.submit.
  await hfSay('测试回退');
  assert.equal(hfLive.thinking, true);
  rejectStream?.(new VoiceRealtimeError('realtime_model_unconfigured', 503));
  await wait();
  assert.equal(hfLive.thinking, false);
  assert.deepEqual(fallbackSubmits, ['测试回退']);

  // Manual mode still holds pending transcript even when canUseRealtime() is true.
  hf.setManual(true);
  const countBefore = hfRequests.length;
  await hfSay('手动模式不自动发');
  assert.equal(hfRequests.length, countBefore);
  assert.equal(hfLive.pending, '手动模式不自动发');
  assert.equal(hfLive.thinking, false);
  hf.close();
  console.log('PASS call: #6580 hands-free realtime immediate send, thinking and lastHeard lifecycle');
}

// #6627: half-duplex (!echoCancellation) must not self-barge-in during buffering (<4s) or speaking,
// must recover after 4s buffering guard to avoid deadlock, and manual talkNow/cut still interrupt immediately.
{
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  try {
    let hdLive!: LiveView;
    let hdListenCalls = 0;
    let hdAborts = 0;
    let triggerPlaying: (() => void) | undefined;
    let resolveSpeak: (() => void) | undefined;
    let hdPhrase = '测一下声音';
    const hdSession = new CallSession(
      target,
      {
        ...speech,
        listen: () => {
          hdListenCalls++;
          return { push() {}, cancel() {}, finish: async () => hdPhrase };
        },
        speak: (_text, abort, playing) => new Promise<void>(resolve => {
          triggerPlaying = playing;
          resolveSpeak = resolve;
          abort.addEventListener('abort', () => { hdAborts++; resolve(); }, { once: true });
        }),
      },
      {
        ...transport,
        canRealtime: () => true,
        realtime: async (_req, handlers) => {
          handlers.onSentence?.({ index: 0, text: '你好，现在可以听到声音。' });
          return { model: 'fast', provider: 'hub', sentences: 1, dispatched: false };
        },
      },
      { end: () => hdSession.close(), lost: () => assert.fail(), show: v => { hdLive = v; }, refresh: () => {} },
      false,
    );

    hdSession.feed(signal(1, 0), 16000, 1, false);
    // Speak once -> immediately enters realtime -> onSentence -> output='buffering'.
    hdSession.feed(signal(12), 16000, 1, false);
    hdSession.feed(signal(40, 0), 16000, 1, false);
    await wait();
    assert.equal(hdListenCalls, 1);
    assert.equal(hdLive.output, 'buffering');

    // Within 4s buffering guard, ambient/speaker noise must NOT trigger gate.begin() or cut().
    now += 1500;
    hdSession.feed(signal(12), 16000, 1, false);
    assert.equal(hdListenCalls, 1, 'half-duplex buffering (<4s) ignores mic noise');
    assert.equal(hdAborts, 0, 'half-duplex buffering (<4s) does not abort TTS');
    assert.equal(hdLive.output, 'buffering');

    // Transition to speaking: speaker leak must NOT self-barge-in.
    triggerPlaying?.();
    assert.equal(hdLive.output, 'speaking');
    now += 500;
    hdSession.feed(signal(12), 16000, 1, false);
    assert.equal(hdListenCalls, 1, 'half-duplex speaking blocks self-barge-in');
    assert.equal(hdAborts, 0);

    // Manual talkNow() during speaking still cuts immediately and unlocks mic capture.
    hdSession.talkNow();
    assert.equal(hdAborts, 1, 'manual talkNow aborts active playback immediately');
    assert.equal(hdLive.output, 'idle');
    hdPhrase = '第二句测试';
    hdSession.feed(signal(12), 16000, 1, false);
    assert.equal(hdListenCalls, 2, 'mic captures immediately after manual talkNow');
    hdSession.feed(signal(40, 0), 16000, 1, false);
    await wait();
    assert.equal(hdLive.output, 'buffering');

    // Manual cut() during buffering also interrupts immediately.
    hdSession.cut();
    assert.equal(hdAborts, 2, 'manual cut aborts buffering TTS immediately');
    assert.equal(hdLive.output, 'idle');

    // After 4s buffering timeout, mic capture unlocks automatically to prevent deadlock.
    hdSession.replay();
    assert.equal(hdLive.output, 'buffering');
    now += 3500;
    hdSession.feed(signal(12), 16000, 1, false);
    assert.equal(hdListenCalls, 2, 'still guarded before 4000ms');
    now += 600; // total 4100ms >= 4000ms
    hdSession.feed(signal(12), 16000, 1, false);
    assert.equal(hdListenCalls, 3, 'buffering guard expires at 4000ms so mic never deadlocks');
    assert.equal(hdAborts, 3);
    resolveSpeak?.();
    hdSession.close();
  } finally {
    Date.now = realNow;
  }
  console.log('PASS call: #6627 half-duplex buffering guard, no self-barge-in, 4s timeout unlock and manual cut');
}

// #6631: 0ms instant send even while background tasks are running (never falls back to 1.5s steer),
// passes dispatchMode='direct_async', tracks multiple parallel async background tasks (bounded <= 6),
// and politely queues earlier task completion without interrupting active follow-up capture or playback.
{
  let pLive!: LiveView;
  let pPhrase = '';
  const rtCalls: Array<{ text: string; dispatchMode?: string }> = [];
  const controlCalls: string[] = [];
  const spokenReplies: string[] = [];
  let finishClip: (() => void) | undefined;
  let reqSeq = 0;
  const taskStatus = new Map<string, { status: string; result?: string; turn_id?: string; thread_id?: string; consumed_at?: string }>();
  let holdSecondTurnStream: (() => void) | undefined;

  const pSession = new CallSession(
    target,
    {
      ...speech,
      listen: () => ({ push() {}, cancel() {}, finish: async () => pPhrase }),
      prefetch: async text => ({ audio: text }),
      playClip: (clip, abort, playing) => new Promise<void>(resolve => {
        spokenReplies.push(`clip:${clip.audio}`);
        playing();
        const done = () => resolve();
        abort.addEventListener('abort', done, { once: true });
        finishClip = done;
      }),
      speak: async (text, _abort, playing) => {
        playing();
        spokenReplies.push(`speak:${text}`);
      },
    },
    {
      ...transport,
      requestId: () => `rt-${++reqSeq}`,
      control: async cmd => { controlCalls.push(cmd.operation); return 'applied'; },
      inspect: async id => {
        const st = taskStatus.get(id) ?? { status: 'delivered' };
        return {
          task: {
            ...row,
            task_id: id,
            meta_json: undefined,
            status: st.status,
            consumed_at: st.consumed_at,
            turn_id: st.turn_id,
            thread_id: st.thread_id,
            result: st.result,
          },
          diagnostic: null,
        };
      },
      canRealtime: () => true,
      realtime: async (req, handlers, abort) => {
        rtCalls.push({ text: req.text, dispatchMode: req.dispatchMode });
        if (req.text === '查第一项构建') {
          taskStatus.set('bg-1', { status: 'delivered', consumed_at: '2026-12-22 11:00:00', thread_id: 'th-1', turn_id: 'turn-1' });
          handlers.onSentence?.({ index: 0, text: '好，后台帮你查第一项。' });
          handlers.onTaskDispatched?.({
            task_id: 'bg-1', task: req.text, summary: '查第一项构建',
            alias: 'Alice', node_id: 'agent-A', status: 'delivered', idempotent_replay: false, async: true,
          });
          return { model: 'fast', provider: 'hub', sentences: 1, dispatched: true, task_id: 'bg-1' };
        }
        if (req.text === '顺便查第二项日志') {
          taskStatus.set('bg-2', { status: 'delivered', consumed_at: '2026-12-22 11:00:05', thread_id: 'th-2', turn_id: 'turn-2' });
          handlers.onSentence?.({ index: 0, text: '收到，第二项也派给后台了。' });
          handlers.onTaskDispatched?.({
            task_id: 'bg-2', task: req.text, summary: '查第二项日志',
            alias: 'Alice', node_id: 'agent-A', status: 'delivered', idempotent_replay: false, async: true,
          });
          await new Promise<void>(resolve => {
            holdSecondTurnStream = resolve;
            abort.addEventListener('abort', () => resolve(), { once: true });
          });
          return { model: 'fast', provider: 'hub', sentences: 1, dispatched: true, task_id: 'bg-2' };
        }
        handlers.onSentence?.({ index: 0, text: '收到。' });
        return { model: 'fast', provider: 'hub', sentences: 1, dispatched: false };
      },
    },
    { end: () => pSession.close(), lost: () => assert.fail(), show: v => { pLive = v; }, refresh: () => {} },
    true,
  );

  const pSay = async (text: string) => {
    pPhrase = text;
    pSession.feed(signal(12), 16000, 1);
    pSession.feed(signal(20, 0), 16000, 1);
    await wait();
  };

  pSession.feed(signal(1, 0), 16000, 1);
  // 1) Dispatch first async background task at 0ms.
  await pSay('查第一项构建');
  assert.equal(rtCalls.length, 1);
  assert.equal(rtCalls[0].dispatchMode, 'direct_async');
  assert.equal(pLive.sendAt, undefined, '0ms instant send');
  assert.equal(pLive.task?.id, 'bg-1');
  finishClip?.();
  await wait();
  // Sync turn_id/thread_id so steerTarget() would previously have hijacked the next utterance!
  await pSession.tasks.check(false);
  assert.equal(pSession.steerTarget(), undefined, 'realtime mode never hijacks follow-up into steerTarget');

  // 2) While bg-1 is still running, follow-up utterance ALSO sends at 0ms directly to /api/voice/realtime!
  await pSay('顺便查第二项日志');
  assert.equal(rtCalls.length, 2, 'follow-up sends immediately to realtime without 1.5s countdown or steer');
  assert.equal(rtCalls[1].dispatchMode, 'direct_async');
  assert.equal(controlCalls.length, 0, 'never invokes steer control when realtime is active');
  assert.equal(pLive.sendAt, undefined);
  assert.equal(pLive.task?.id, 'bg-2');
  assert.equal(pSession.tasks.backgroundCount, 2, 'both bg-1 and bg-2 tracked in parallel');

  // 3) bg-1 finishes while turn 2 stream + clip are still active -> queued politely without interrupting!
  taskStatus.set('bg-1', { status: 'replied', result: '[Alice] 第一项构建已绿。' });
  await pSession.tasks.check(false);
  assert.equal(pSession.tasks.backgroundCount, 1, 'completed bg-1 removed, bg-2 still tracked');
  assert.ok(!spokenReplies.includes('speak:第一项构建已绿。'), 'does not interrupt active realtime stream/clip');
  assert.equal(pLive.caption, '收到，第二项也派给后台了。', 'does not clobber active realtime caption');

  // Finish turn 2 stream & clip -> queued bg-1 completion plays automatically right after!
  holdSecondTurnStream?.();
  finishClip?.();
  await wait(20);
  assert.ok(spokenReplies.includes('speak:第一项构建已绿。'), 'earlier bg-1 reply plays politely once turn 2 finishes');

  // 4) bg-2 finishes later -> plays cleanly too.
  taskStatus.set('bg-2', { status: 'replied', result: '[Alice] 第二项日志正常。' });
  await pSession.tasks.check(false);
  await wait(120);
  assert.ok(spokenReplies.includes('speak:第二项日志正常。'), 'bg-2 reply plays on completion');
  assert.equal(pSession.tasks.backgroundCount, 0);

  // 5) Background tracking table stays strictly bounded at <= 6 concurrent tasks.
  for (let i = 1; i <= 8; i++) {
    pSession.tasks.trackDispatched({
      task_id: `cap-${i}`, task: `任务${i}`, summary: `任务${i}`,
      alias: 'Alice', node_id: 'agent-A', status: 'delivered', idempotent_replay: false, async: true,
    }, `cap-req-${i}`);
  }
  assert.equal(pSession.tasks.backgroundCount, 6, 'background task tracker capped at 6');

  // 6) Manual mode still holds draft until explicit confirm(), then sends direct_async to realtime.
  pSession.setManual(true);
  await pSay('手动确认后再执行');
  assert.equal(rtCalls.length, 2, 'manual mode holds draft');
  assert.equal(pLive.pending, '手动确认后再执行');
  await pSession.confirm();
  assert.equal(rtCalls.length, 3);
  assert.equal(rtCalls[2].dispatchMode, 'direct_async');

  pSession.close();
  console.log('PASS call: #6631 0ms instant send with active bg tasks, parallel tracking (<=6) and polite reply queue');
}

// #6643: wait-window low ambient noise must not swallow onSentence ttsQueue.enqueue,
// and output==='buffering' enforces the high 1150 rms barge-in threshold on AEC devices.
{
  let sLive!: LiveView;
  let sPhrase = '测试等待期微噪';
  let emitWaitSentence: ((text: string) => void) | undefined;
  let resolveWaitStream: (() => void) | undefined;
  let holdBufPlaying: (() => void) | undefined;
  let resolveBufSpeak: (() => void) | undefined;
  let bufAborts = 0;
  let listenStarts = 0;
  const enqueuedSentences: string[] = [];

  const sSession = new CallSession(
    target,
    {
      ...speech,
      listen: () => {
        listenStarts++;
        return { push() {}, cancel() {}, finish: async () => sPhrase };
      },
      speak: (text, abort, playing) => new Promise<void>(resolve => {
        enqueuedSentences.push(text);
        holdBufPlaying = playing;
        resolveBufSpeak = resolve;
        abort.addEventListener('abort', () => { bufAborts++; resolve(); }, { once: true });
      }),
    },
    {
      ...transport,
      canRealtime: () => true,
      realtime: async (_req, handlers, abort) => {
        emitWaitSentence = text => handlers.onSentence?.({ index: 0, text });
        return new Promise(resolve => {
          resolveWaitStream = () => resolve({ model: 'fast', provider: 'hub', sentences: 1, dispatched: false });
          abort.addEventListener('abort', () => resolve(null), { once: true });
        });
      },
    },
    { end: () => sSession.close(), lost: () => assert.fail(), show: v => { sLive = v; }, refresh: () => {} },
    true,
  );

  sSession.feed(signal(1, 0), 16000, 1);
  // 1) User finishes speaking -> enters thinking wait window.
  sSession.feed(signal(12), 16000, 1);
  sSession.feed(signal(20, 0), 16000, 1);
  await wait();
  assert.equal(listenStarts, 1);
  assert.equal(sLive.thinking, true);

  // Low ambient breath/noise (600 rms, 10 frames) during thinking wait window must NOT kill realtimeCtrl or swallow sentence!
  sSession.feed(signal(10, 600), 16000, 1);
  assert.equal(listenStarts, 1, 'wait-window ambient noise (<1150 rms) does not trigger false capture');
  assert.equal(sLive.thinking, true);

  // Sentence 0 arrives -> enters buffering and enqueues into ttsQueue!
  emitWaitSentence?.('你好，我听得很清楚。');
  await wait();
  assert.deepEqual(enqueuedSentences, ['你好，我听得很清楚。']);
  assert.equal(sLive.output, 'buffering');

  // 2) While output==='buffering' (even with AEC=true), ambient noise (900 rms < 1150 rms) must NOT abort buffering!
  sSession.feed(signal(12, 900), 16000, 1);
  assert.equal(bufAborts, 0, 'output===buffering enforces 1150 rms barge-in gate');
  assert.equal(sLive.output, 'buffering');

  // Loud sustained real user speech (3500 rms, 12 frames) during buffering DOES barge in cleanly.
  sSession.feed(signal(12, 3500), 16000, 1);
  assert.equal(bufAborts, 1, 'sustained loud user speech interrupts buffering');
  assert.equal(listenStarts, 2);
  resolveWaitStream?.();
  resolveBufSpeak?.();
  holdBufPlaying?.();
  sSession.close();
  console.log('PASS call: #6643 wait-window noise does not swallow onSentence and buffering enforces high barge-in gate');
}

// #6641: CallSession opening caption matches actual send mode across all 4 modes without changing send timing.
{
  const mkSession = (opts: { canSend?: boolean; canRealtime?: boolean }) => {
    let view!: LiveView;
    const spokenLocal: string[] = [];
    const sess = new CallSession(
      target,
      { ...speech, canSend: opts.canSend ?? true, speak: async text => { spokenLocal.push(text); } },
      {
        ...transport,
        canRealtime: () => opts.canRealtime === true,
        realtime: async () => ({ model: 'fast', provider: 'hub', sentences: 0, dispatched: false }),
      },
      { end: () => sess.close(), lost: () => assert.fail(), show: v => { view = v; }, refresh: () => {} },
      true,
    );
    return { sess, getView: () => view, spokenLocal };
  };

  for (const locale of ['zh', 'en'] as const) {
    setLanguagePreference(locale);

    // 1) Realtime hands-free: welcome caption states immediate send, never mentions 1.5s, stays silent.
    const rt = mkSession({ canSend: true, canRealtime: true });
    rt.sess.feed(signal(1, 0), 16000, 1);
    assert.equal(rt.getView().caption, t('call.welcomeRealtime'));
    assert.doesNotMatch(rt.getView().caption, /1\.5/);
    assert.deepEqual(rt.spokenLocal, [], 'opening welcome caption stays silent');
    // Toggling manual confirmation before speaking updates the welcome caption in-place.
    rt.sess.setManual(true);
    assert.equal(rt.getView().caption, t('call.welcomeManual'));
    rt.sess.setManual(false);
    assert.equal(rt.getView().caption, t('call.welcomeRealtime'));
    // Once a real caption appears (e.g. tooLong / unheard), toggling manual must not clobber it.
    rt.sess.feed(signal(1260), 16000, 1);
    assert.equal(rt.getView().caption, t('call.tooLong'));
    rt.sess.setManual(true);
    assert.equal(rt.getView().caption, t('call.tooLong'));
    rt.sess.close();

    // 2) Standard non-realtime auto: preserves 1.5s auto-send + cancel explanation.
    const auto = mkSession({ canSend: true, canRealtime: false });
    auto.sess.feed(signal(1, 0), 16000, 1);
    assert.equal(auto.getView().caption, t('call.welcome'));
    assert.match(auto.getView().caption, /1\.5/);
    assert.deepEqual(auto.spokenLocal, []);
    auto.sess.close();

    // 3) Manual set before first audio frame (matching useAgentCall start(true) handoff).
    const man = mkSession({ canSend: true, canRealtime: true });
    man.sess.setManual(true);
    man.sess.feed(signal(1, 0), 16000, 1);
    assert.equal(man.getView().caption, t('call.welcomeManual'));
    assert.doesNotMatch(man.getView().caption, /1\.5/);
    man.sess.close();

    // 4) Legacy dictation-only Hub.
    const legacy = mkSession({ canSend: false, canRealtime: true });
    legacy.sess.feed(signal(1, 0), 16000, 1);
    assert.equal(legacy.getView().caption, t('call.welcomeLegacy'));
    assert.doesNotMatch(legacy.getView().caption, /1\.5/);
    legacy.sess.close();
  }
  setLanguagePreference('zh');
  console.log('PASS call: #6641 CallSession welcome caption matches realtime/auto/manual/legacy modes');
}

// #6652: transcribe() hard timeout watchdog, wait-window 1-char stray noise cleanup on onSentence,
// and close() clearing pending grace timer.
{
  // (a) transcribe() hanging turn.finish() must timeout, cancel turn, reset input to 'listening',
  //     and allow subsequent turns & TTS playback to proceed cleanly.
  let view!: LiveView;
  let turnIndex = 0;
  let cancelledCount = 0;
  const spokenAfterRecover: string[] = [];
  const sess = new CallSession(
    target,
    {
      ...speech,
      listen: () => {
        const myTurn = ++turnIndex;
        return {
          push() {},
          cancel() { cancelledCount++; },
          finish: () => myTurn === 1 ? new Promise<string>(() => {}) : Promise.resolve('恢复正常了'),
        };
      },
      speak: async (text, _sig, playing) => { playing(); spokenAfterRecover.push(text); },
    },
    {
      ...transport,
      canRealtime: () => true,
      realtime: async (_req, handlers) => {
        handlers.onSentence?.({ index: 0, text: '已经恢复正常播报。' });
        return { model: 'fast', provider: 'hub', sentences: 1, dispatched: false };
      },
    },
    { end: () => sess.close(), lost: () => assert.fail(), show: v => { view = v; }, refresh: () => {} },
    true,
    undefined,
    undefined,
    { asrFinishTimeoutMs: 40 },
  );
  sess.feed(signal(1, 0), 16000, 1);
  // Turn 1 hangs in turn.finish() -> enters recognizing, then times out after 40ms
  sess.feed(signal(12), 16000, 1);
  sess.feed(signal(25, 0), 16000, 1);
  assert.equal(view.input, 'recognizing');
  await new Promise(r => setTimeout(r, 80));
  assert.equal(view.input, 'listening', 'transcribe timeout restores input to listening');
  assert.equal(view.caption, t('call.asrError'));
  assert.ok(cancelledCount >= 1, 'timed-out recognition turn is cancelled');

  // Turn 2 recovers cleanly and speaks via TTS
  sess.feed(signal(12), 16000, 1);
  sess.feed(signal(25, 0), 16000, 1);
  await new Promise(r => setTimeout(r, 30));
  assert.deepEqual(spokenAfterRecover, ['已经恢复正常播报。']);
  sess.close();

  // (b) onSentence clears dangling recognition when interim heard has <= 1 meaningful char (e.g. "嗯。")
  //     and !interrupted, ensuring TTS is enqueued instead of silently swallowed.
  let strayView!: LiveView;
  let emitStraySentence: ((text: string) => void) | undefined;
  let releaseStrayRt: (() => void) | undefined;
  const straySpoken: string[] = [];
  let strayCancelled = 0;
  const straySess = new CallSession(
    target,
    {
      ...speech,
      listen: () => ({ push() {}, cancel() { strayCancelled++; }, finish: async () => '帮我查一下' }),
      speak: async (text, _sig, playing) => { playing(); straySpoken.push(text); },
    },
    {
      ...transport,
      canRealtime: () => true,
      realtime: async (_req, handlers) => {
        emitStraySentence = text => handlers.onSentence?.({ index: 0, text });
        return new Promise(resolve => {
          releaseStrayRt = () => resolve({ model: 'fast', provider: 'hub', sentences: 1, dispatched: false });
        });
      },
    },
    { end: () => straySess.close(), lost: () => assert.fail(), show: v => { strayView = v; }, refresh: () => {} },
    true,
  );
  straySess.feed(signal(1, 0), 16000, 1);
  straySess.feed(signal(12), 16000, 1);
  straySess.feed(signal(25, 0), 16000, 1);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(strayView.thinking, true);
  // Simulate a dangling wait-window recognition with 1-char punctuation stray interim ("嗯。") and !interrupted
  const internal = straySess as unknown as {
    recognition?: { push(): void; cancel(): void; finish(): Promise<string> };
    interrupted: boolean;
    view: LiveView;
  };
  internal.recognition = { push() {}, cancel() { strayCancelled++; }, finish: async () => '嗯。' };
  internal.interrupted = false;
  internal.view.heard = ' 嗯。 ';
  emitStraySentence?.('好的，马上为你播报结果。');
  await new Promise(r => setTimeout(r, 20));
  assert.equal(strayCancelled, 1, 'dangling 1-char stray recognition is cancelled');
  assert.deepEqual(straySpoken, ['好的，马上为你播报结果。'], 'sentence is enqueued and spoken instead of swallowed');
  releaseStrayRt?.();
  straySess.close();

  // (c) close() clears pending grace timer so a hung-up session never submits after 1500ms.
  let graceSubmits = 0;
  let graceView!: LiveView;
  const graceSess = new CallSession(
    target,
    { ...speech, listen: () => ({ push() {}, cancel() {}, finish: async () => '不要在挂断后发送' }) },
    { ...transport, send: async () => { graceSubmits++; return { ok: true, task_id: 'g1' }; } },
    { end: () => graceSess.close(), lost: () => assert.fail(), show: v => { graceView = v; }, refresh: () => {} },
    true,
  );
  graceSess.feed(signal(1, 0), 16000, 1);
  graceSess.feed(signal(12), 16000, 1);
  graceSess.feed(signal(25, 0), 16000, 1);
  await new Promise(r => setTimeout(r, 10));
  assert.ok(graceView.sendAt && graceView.sendAt > 0, 'grace timer armed');
  graceSess.close();
  assert.equal(graceSubmits, 0, 'close() clears grace timer without submitting');
  console.log('PASS call: #6652 transcribe timeout watchdog, wait-window stray heard cleanup and close() grace cleanup');
}

// #6678: Surface actionable, secret-free ASR error captions in voice call on AsrError failures.
{
  let errView!: LiveView;
  let nextErr: unknown = null;
  let errSubmits = 0;
  const errSess = new CallSession(
    target,
    {
      ...speech,
      listen: () => ({
        push() {},
        cancel() {},
        finish: () => Promise.reject(nextErr),
      }),
    },
    {
      ...transport,
      send: async () => { errSubmits++; return { ok: true, task_id: 'err-task' }; },
    },
    { end: () => errSess.close(), lost: () => assert.fail(), show: v => { errView = v; }, refresh: () => {} },
    true,
  );
  errSess.feed(signal(1, 0), 16000, 1);

  const triggerFailure = async (err: unknown) => {
    nextErr = err;
    errSess.feed(signal(12), 16000, 1);
    errSess.feed(signal(25, 0), 16000, 1);
    await new Promise(r => setTimeout(r, 10));
  };

  const cases: Array<[unknown, string, string]> = [
    [new AsrError('not_enabled', '403'), 'call.asrNotEnabled', DOUBAO_RESOURCE_ID],
    [new AsrError('auth_failed', '401'), 'call.asrAuthFailed', '401'],
    [new AsrError('network'), 'call.asrNetwork', '网络'],
    [new AsrError('timeout'), 'call.asrTimeout', '超时'],
    [new AsrError('rate_limited', '429'), 'call.asrRateLimited', '频繁'],
    [new AsrError('not_configured'), 'call.asrNotConfigured', '语音设置'],
    [new AsrError('bad_endpoint'), 'call.asrBadEndpoint', '地址'],
    [new AsrError('bad_audio', '45000151'), 'call.asrBadAudio', '音频'],
    [new AsrError('upstream_error', '500'), 'call.asrError', '语音设置'],
    [{ name: 'AsrError', code: 'not_enabled' }, 'call.asrNotEnabled', DOUBAO_RESOURCE_ID],
    [new Error('raw-secret-ak-999 https://internal.invalid/asr'), 'call.asrError', '语音设置'],
  ];

  setLanguagePreference('zh');
  for (const [err, expectedKey, mustContain] of cases) {
    await triggerFailure(err);
    assert.equal(errView.input, 'listening', `input resets to listening after ${expectedKey}`);
    assert.equal(errView.caption, t(expectedKey), `zh caption matches ${expectedKey}`);
    assert.ok(errView.caption.includes(mustContain), `zh caption for ${expectedKey} mentions ${mustContain}`);
    assert.ok(!errView.caption.includes('raw-secret-ak-999'), 'never leaks raw error message');
    assert.ok(!errView.caption.includes('https://'), 'never leaks URLs');
  }
  assert.equal(errSubmits, 0, 'failed ASR turns never submit tasks');

  setLanguagePreference('en');
  assert.ok(callAsrErrorCaption(new AsrError('not_enabled', '403')).includes(DOUBAO_RESOURCE_ID));
  assert.ok(callAsrErrorCaption(new AsrError('auth_failed', '401')).includes('401'));
  assert.equal(callAsrErrorCaption(new AsrError('network')), t('call.asrNetwork'));
  assert.equal(callAsrErrorCaption(new AsrError('timeout')), t('call.asrTimeout'));
  assert.equal(callAsrErrorCaption(new AsrError('rate_limited')), t('call.asrRateLimited'));
  assert.equal(callAsrErrorCaption(new Error('opaque')), t('call.asrError'));
  setLanguagePreference('zh');

  errSess.close();
  console.log('PASS call: #6678 actionable secret-free ASR error captions (401/403/timeout/network/rate_limited/fallback)');
}

// A second person can sound like a valid speaker. No audio from outside
// the physical press enters recognition, and only a tap dispatches a task.
{
  let state!: LiveView;
  let recognized = '检查夜班的工单';
  let recordings = 0, finishes = 0, cancelled = 0, ended = 0;
  const sent: string[] = [];
  const frames: number[] = [];
  const focus = new CallSession(target, { ...speech, listen: () => {
    recordings++;
    return {
      push: frame => { frames.push(frame[0]); },
      finish: async () => { finishes++; return recognized; },
      cancel: () => { cancelled++; },
    };
  } }, { ...transport, send: async text => { sent.push(text); return { ok: true, task_id: 'task' }; } },
  { show: v => { state = v; }, end: () => { ended++; }, lost: () => assert.fail(), refresh: () => {} }, true);
  const play = (level: number, ticks = 20) => focus.feed(signal(ticks, level), 16000, 1);
  try {
    focus.setPushToTalk(true);
    play(8000, 60);
    play(0, 45);
    assert.equal(recordings, 0, 'neighbour speaking before press');
    focus.startHold();
    play(3200);
    play(0, 35);
    play(4800);
    assert.equal(recordings, 1);
    assert.equal(finishes, 0, 'a pause does not split a held command');
    focus.finishHold();
    focus.finishHold();
    play(8000, 30);
    await Promise.resolve();
    assert.equal(finishes, 1);
    assert.ok(frames.includes(3200) && frames.includes(4800) && !frames.includes(8000));
    assert.equal(state.pending, recognized);
    assert.equal(state.sendAt, undefined);
    play(5000);
    play(0, 35);
    assert.deepEqual(sent, []);
    assert.equal(recordings, 1);
    focus.retake();
    focus.startHold();
    play(4500);
    focus.setForeground(false);
    focus.finishHold();
    focus.setForeground(true);
    assert.equal(state.pending, recognized, 'interrupted retake preserves the draft');
    assert.equal(cancelled, 1);
    await focus.confirm();
    assert.deepEqual(sent, [recognized]);
    for (const word of ['挂断电话', '确认发送']) {
      recognized = word;
      focus.startHold();
      play(3800);
      focus.finishHold();
      await Promise.resolve();
      assert.equal(state.pending, word);
      assert.equal(ended, 0);
      assert.equal(state.sendAt, undefined);
      focus.dismiss();
    }
    for (const abort of [() => focus.setAudioInterrupted(true), () => focus.mute(), () => focus.cancelHold()]) {
      focus.startHold();
      play(3700);
      abort();
      focus.finishHold();
      focus.setAudioInterrupted(false);
      if (state.muted) focus.mute();
      assert.ok(!state.holding && !state.pending);
      assert.equal(state.input, 'listening');
    }
    focus.startHold();
    play(0, 12);
    focus.finishHold();
    assert.equal(state.caption, t('call.unheard'));
    focus.startHold();
    play(3900, 1260);
    focus.finishHold();
    play(7000);
    assert.equal(state.caption, t('call.tooLong'));
    assert.equal(finishes, 3);
    assert.equal(sent.length, 1);
    focus.setPushToTalk(false);
    focus.setManual(true);
    recognized = '回到正常模式';
    play(0, 46);
    play(4000);
    play(0, 45);
    await Promise.resolve();
    assert.equal(state.pending, recognized);
  } finally { focus.close(); }
}
console.log('PASS held voice input: crowd exclusion, release boundary, tap required, interruption and overflow');
