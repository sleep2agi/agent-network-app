import assert from 'node:assert/strict';
import { connectGrokVoice, type GrokTurn, type VoiceProgress } from './grok-realtime';
import { GROK_MODEL } from './grok-voice';

const tick = async () => { for (let n = 0; n < 8; n++) await Promise.resolve(); };
const eventId = (id: string) => ({ response_id: id });
const secret = 'fixture-ephemeral-connection';

function fixture() {
  const ctl = new AbortController();
  let closed = false, lost = 0, current = true;
  const sent: Record<string, any>[] = [];
  const played: number[] = [], drafts: string[] = [], subtitles: string[] = [];
  let statuses = 0, cleared = 0, starts = 0;
  let drain = Promise.resolve(), status: Promise<VoiceProgress> = Promise.resolve('queued');
  const wire = {
    bufferedAmount: 0, onopen: null, onerror: null, onmessage: null, onclose: null,
    close: () => { closed = true; }, send: (text: string) => sent.push(JSON.parse(text)),
  } as unknown as WebSocket;
  function receive(m: object) { wire.onmessage?.call(wire, { data: JSON.stringify(m) } as MessageEvent); }
  const up = connectGrokVoice({
    model: GROK_MODEL, english: false, signal: ctl.signal, current: () => current,
    secret, speaker: {
      enqueue(pcm, play) { played.push(...pcm); play(); },
      drained: () => drain, clear() { cleared++; },
    }, lost: () => { lost++; },
    dial(url, protocols) {
      assert.equal(url, 'wss://api.grok.com/v1/realtime?model=grok-voice-3.0');
      assert.deepEqual(protocols, ['xai-client-secret.' + secret]);
      return wire;
    },
  });
  wire.onopen!.call(wire, {} as Event);
  assert.equal(sent[0].session.turn_detection, null);
  assert.equal(sent[0].session.audio.input.format.rate, 16000);
  assert.equal(sent[0].session.audio.output.format.rate, 24000);
  assert.deepEqual(sent[0].session.tools.map((v: { name: string }) => v.name), ['task_status', 'draft_instruction']);
  const events: GrokTurn = {
    receipt: results => results.join(' / '),
    heard: t => subtitles.push(t), caption: t => subtitles.push(t), quiet: () => false,
    playing: () => { starts++; },
    status: () => { statuses++; return status; }, draft: text => { drafts.push(text); return 'awaiting_tap'; },
  };
  return {
    ready() { receive({ type: 'session.updated', session: { turn_detection: null } }); return up; },
    up, ctl, receive, wire, events, sent, played, drafts, subtitles,
    state: () => ({ statuses, cleared, starts, closed, lost }),
    drain: (p: Promise<void>) => { drain = p; },
    status: (p: Promise<VoiceProgress>) => { status = p; },
    revoke: () => { current = false; },
    count: (type: string) => sent.filter(m => m.type === type).length,
    create: (id: string) => receive({ type: 'response.created', response: { id } }),
    audio: (id: string, delta = 'AQD//w==') => receive({ type: 'response.output_audio.delta', ...eventId(id), delta }),
    done: (id: string, result = 'completed') => receive({ type: 'response.done', response: { id, status: result } }),
    fn: (id: string, call_id: string, name: string, args: object) =>
      receive({ type: 'response.function_call_arguments.done', ...eventId(id), name, call_id, arguments: JSON.stringify(args) }),
  };
}
{
  const f = fixture(), session = await f.ready();
  const discarded = session.listen(f.events);
  discarded.push(Int16Array.of(1, -1));
  assert.equal(f.sent.at(-1)?.audio, 'AQD//w==');
  discarded.cancel();
  assert.equal(f.sent.at(-1)?.type, 'input_audio_buffer.clear');
  const input = session.listen(f.events);
  input.push(Int16Array.of(1, -1));
  const finished = input.finish(f.ctl.signal);
  assert.deepEqual(f.sent.slice(-2).map(m => m.type), ['input_audio_buffer.commit', 'response.create']);
  f.receive({ type: 'input_audio_buffer.committed', item_id: 'mine' });
  for (const item_id of ['other', 'mine']) {
    f.receive({ type: 'conversation.item.input_audio_transcription.completed', transcript: item_id, item_id });
  }
  f.create('a');
  f.receive({ type: 'response.output_audio_transcript.delta', ...eventId('a'), delta: '我来查' });
  f.audio('unknown'); f.audio('a');
  assert.deepEqual(f.played, [1, -1]);
  assert.deepEqual(f.subtitles, ['mine', '我来查']);
  f.fn('a', 'one', 'task_status', {});
  f.fn('a', 'two', 'draft_instruction', { text: '先做十秒预览，不要发布' });
  f.fn('a', 'two', 'draft_instruction', { text: 'duplicate' });
  let end!: () => void;
  f.drain(new Promise(resolve => { end = resolve; }));
  f.done('a'); await tick();
  assert.equal(f.count('response.create'), 1);
  assert.equal(f.drafts.length, 0);
  end(); await tick();
  assert.deepEqual(f.drafts, ['先做十秒预览，不要发布']);
  assert.equal(f.state().statuses, 1);
  assert.deepEqual(f.sent.slice(-3).map(x => x.item?.output ?? x.item?.type),
    ['{"status":"queued"}', '{"status":"awaiting_tap"}', 'force_message']);
  assert.equal(f.sent.at(-1)?.item.content[0].text, 'queued / awaiting_tap');
  assert.equal(f.count('response.create'), 1);
  f.create('b');
  f.receive({ type: 'response.output_audio_transcript.delta', ...eventId('b'), delta: 'sent already' });
  assert.equal(f.subtitles.at(-1), 'queued / awaiting_tap');
  f.audio('a'); f.audio('b');
  f.done('a'); f.done('b'); await finished;
  assert.deepEqual(f.played, [1, -1, 1, -1]);
  assert.ok(!JSON.stringify(f.sent).includes(secret));
  f.ctl.abort();
  assert.ok(f.state().closed && f.state().lost === 0);
}
for (const early of [true, false]) {
  const f = fixture(), session = await f.ready();
  const first = new AbortController();
  const one = session.announce('正在接通', first.signal, () => {});
  assert.equal(f.sent.at(-1)?.item.type, 'force_message');
  assert.equal(f.count('response.create'), 0);
  if (!early) f.create('old');
  first.abort(); await one;
  const next = session.listen(f.events);
  next.push(Int16Array.of(2));
  const two = next.finish(f.ctl.signal);
  if (early) f.create('old');
  f.audio('old');
  f.fn('old', 'old-draft', 'draft_instruction', { text: 'must not run' });
  assert.equal(f.count('response.cancel'), 1);
  assert.equal(f.count('input_audio_buffer.commit'), 0);
  f.done('old', 'cancelled');
  assert.equal(f.count('input_audio_buffer.commit'), 1);
  f.create('new'); f.audio('old'); f.audio('new'); f.done('new'); await two;
  assert.deepEqual(f.played, [1, -1]);
  assert.deepEqual(f.drafts, []);
  f.ctl.abort();
}
{
  const f = fixture(), session = await f.ready();
  const one = new AbortController();
  let complete!: (v: VoiceProgress) => void;
  f.status(new Promise(resolve => { complete = resolve; }));
  const first = session.listen(f.events);
  first.push(Int16Array.of(1));
  const pending = first.finish(one.signal);
  f.create('ask'); f.fn('ask', 'status-1', 'task_status', {}); f.done('ask');
  await tick(); assert.equal(f.state().statuses, 1);
  one.abort(); await pending;
  complete('completed'); await tick();
  assert.equal(f.count('conversation.item.create'), 0);
  const input = session.listen(f.events);
  input.push(Int16Array.of(1));
  const next = input.finish(f.ctl.signal);
  f.create('fresh');
  f.fn('ask', 'late', 'draft_instruction', { text: 'late' });
  f.fn('fresh', 'bad', 'draft_instruction', { text: 'hi', target: 'other' });
  f.fn('fresh', 'stop', 'stop_task', {});
  f.done('fresh'); await tick();
  assert.deepEqual(f.drafts, []);
  assert.equal(f.count('conversation.item.create'), 3);
  assert.equal(f.sent.at(-1)?.item.type, 'force_message');
  f.create('last'); f.audio('last'); f.done('last'); await next;
  session.close();
}
{
  const f = fixture();
  f.receive({ type: 'session.updated', session: { turn_detection: { type: 'server_vad' } } });
  await assert.rejects(f.up);
  assert.equal(f.state().closed, true);
}
{
  const f = fixture();
  f.receive({ type: 'session.updated', session: { turn_detection: { type: null }, audio: {
    input: { format: { type: 'audio/pcm', rate: 16000 } }, output: { format: { type: 'audio/pcm', rate: 24000 } },
  } } });
  await f.up;
  f.receive({ type: 'session.updated', session: { turn_detection: { type: 'server_vad' } } });
  assert.equal(f.state().lost, 1);
}
for (const audio of [{ input: { format: { type: 'audio/pcmu' } } }, { output: { format: { rate: 8000 } } }]) {
  const f = fixture();
  f.receive({ type: 'session.updated', session: { audio } });
  await assert.rejects(f.up);
}
for (const reason of ['permission', 'malformed', 'socket']) {
  const f = fixture(), session = await f.ready();
  const answer = session.announce('ok', f.ctl.signal, () => {});
  f.create('out');
  if (reason === 'permission') f.revoke();
  if (reason === 'socket') f.wire.onclose?.call(f.wire, {} as CloseEvent);
  else f.audio('out', reason === 'malformed' ? 'AA==' : 'AQD//w==');
  await assert.rejects(answer);
  assert.deepEqual(f.played, []);
  assert.equal(f.state().lost, 1);
}
console.log('PASS Grok stream: grant, PCM, manual turns, interrupt, late events, tool ordering, grant loss and disconnect');
