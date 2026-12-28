// #6894 (parent #6527) — /api/voice/realtime direct_async voice_control_v1 SSE consumption,
// explicit steer/interrupt control binding, 409 changed / 409 duplicate handling & old-Hub fallback.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { controlVoiceTask, type HubConfig, type HubTask } from './api';
import { CallSession, type LiveView } from './call-session';
import type { CallSpeech } from './call-media';
import type { CallTarget, CallTransport } from './call-tasks';
import './i18n-call';
import { t } from './i18n';
import { streamVoiceRealtime, type VoiceRealtimeDispatchedEvent, type VoiceRealtimeFetch } from './voice-realtime-client';

let passed = 0, total = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  total++; await fn(); passed++; console.log(`  ✓ ${name}`);
}

const cfg: HubConfig = { serverUrl: 'https://hub.example', token: 'utok_test_6894', networkId: 'net_6894', username: 'alice' };
const target: CallTarget = { cfg, alias: 'Alice', nodeId: 'agent-A' };
const baseRow: HubTask = {
  task_id: 'rt-1', network_id: 'net_6894', from_name: 'alice', to_name: 'Alice',
  to_node_id: 'agent-A', status: 'delivered', content: '检查构建日志',
};
const signal = (frames: number, amp = 3500) => new Int16Array(frames * 320).fill(amp);
const wait = (ms = 10) => new Promise(resolve => setTimeout(resolve, ms));

const makeSpeech = (getPhrase: () => string): CallSpeech => ({
  current: () => true, input: 'test', output: 'test', canSend: true,
  listen: () => ({ push() {}, cancel() {}, finish: async () => getPhrase() }),
  speak: async () => {},
});

const say = async (session: CallSession, setPhrase: (s: string) => void, text: string) => {
  setPhrase(text);
  session.feed(signal(12), 16000, 1);
  session.feed(signal(24, 0), 16000, 1);
  await wait();
};

async function run() {
  await test('SSE task_dispatched parses voice_control_v1 true, false, omitted (0.9.20) and ignores non-boolean', async () => {
    const events: VoiceRealtimeDispatchedEvent[] = [];
    const sse = [
      'event: task_dispatched\ndata: {"task_id":"t_on","task":"a","summary":"a","alias":"Alice","node_id":"agent-A","status":"delivered","idempotent_replay":false,"async":true,"voice_control_v1":true}\n\n',
      'event: task_dispatched\ndata: {"task_id":"t_off","task":"b","summary":"b","alias":"Alice","node_id":"agent-A","status":"delivered","idempotent_replay":false,"async":true,"voice_control_v1":false}\n\n',
      'event: task_dispatched\ndata: {"task_id":"t_old","task":"c","summary":"c","alias":"Alice","node_id":"agent-A","status":"delivered","idempotent_replay":false,"async":true}\n\n',
      'event: task_dispatched\ndata: {"task_id":"t_bad","task":"d","summary":"d","alias":"Alice","node_id":"agent-A","status":"delivered","idempotent_replay":false,"async":true,"voice_control_v1":"yes"}\n\n',
      'event: done\ndata: {"model":"fast","provider":"hub","sentences":0,"dispatched":true,"task_id":"t_on"}\n\n',
    ].join('');
    const fetchImpl: VoiceRealtimeFetch = async () => ({
      status: 200, headers: { get: () => 'text/event-stream' }, body: null, json: async () => null, text: async () => sse,
    });
    await streamVoiceRealtime(
      cfg, { networkId: 'net_6894', alias: 'Alice', nodeId: 'agent-A', text: '查构建', dispatchMode: 'direct_async' },
      { onTaskDispatched: ev => events.push(ev) }, { fetchImpl },
    );
    assert.equal(events.length, 4);
    assert.equal(events[0].voice_control_v1, true);
    assert.equal(events[1].voice_control_v1, false);
    assert.equal('voice_control_v1' in events[2], false);
    assert.equal('voice_control_v1' in events[3], false);
  });

  await test('controlVoiceTask maps 200 applied, 409 changed, 409 duplicate and 403 accurately', async () => {
    const origFetch = globalThis.fetch;
    const replies = [
      { status: 200, body: { ok: true, result: 'applied' } },
      { status: 409, body: { ok: false, result: 'changed' } },
      { status: 409, body: { ok: false, result: 'duplicate' } },
      { status: 403, body: { ok: false, result: 'unavailable' } },
    ];
    let idx = 0;
    const seen: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (_u: RequestInfo | URL, init?: RequestInit) => {
      seen.push(JSON.parse(String(init?.body || '{}')));
      const next = replies[idx++]!;
      return new Response(JSON.stringify(next.body), { status: next.status, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    try {
      const cmd = { task_id: 'rt-1', node_id: 'agent-A', thread_id: 'th-1', turn_id: 'turn-1', operation: 'steer' as const, request_id: 'req-1', text: '只看最新一次' };
      assert.equal(await controlVoiceTask(cfg, cmd, new AbortController().signal), 'applied');
      assert.equal(await controlVoiceTask(cfg, cmd, new AbortController().signal), 'changed');
      assert.equal(await controlVoiceTask(cfg, cmd, new AbortController().signal), 'unknown');
      assert.equal(await controlVoiceTask(cfg, cmd, new AbortController().signal), 'changed');
      assert.equal(seen[0].network_id, 'net_6894');
    } finally { globalThis.fetch = origFetch; }
  });

  await test('voice_control_v1: true enables explicit steer/interrupt, preserves continuous chat, handles 409 changed/duplicate & turn flips', async () => {
    let live!: LiveView, phrase = '', reqSeq = 0;
    let controlResult: 'applied' | 'changed' | 'unknown' = 'applied';
    const controlCalls: Array<{ task_id: string; operation: 'steer' | 'interrupt'; text: string; turn_id: string }> = [];
    const rtTexts: string[] = [];
    let activeTask: HubTask = { ...baseRow, consumed_at: '2026-12-28 08:00:00', thread_id: 'th-1', turn_id: 'turn-1' };
    const net: CallTransport = {
      identify: async () => 'agent-A', requestId: () => `req-${++reqSeq}`,
      send: async () => ({ ok: true, task_id: 'legacy' }), recent: async () => [],
      inspect: async id => ({ task: id === activeTask.task_id ? activeTask : null, diagnostic: null }),
      control: async cmd => { controlCalls.push({ task_id: cmd.task_id, operation: cmd.operation, text: cmd.text, turn_id: cmd.turn_id }); return controlResult; },
      canRealtime: () => true,
      realtime: async (req, handlers) => {
        rtTexts.push(req.text);
        handlers.onSentence?.({ index: 0, text: req.text === '查第一项构建' ? '好，后台开始查。' : '收到。' });
        if (req.text === '查第一项构建') {
          handlers.onTaskDispatched?.({ task_id: 'rt-1', task: req.text, summary: req.text, alias: 'Alice', node_id: 'agent-A', status: 'delivered', idempotent_replay: false, async: true, voice_control_v1: true });
          return { model: 'fast', provider: 'hub', sentences: 1, dispatched: true, task_id: 'rt-1' };
        }
        return { model: 'fast', provider: 'hub', sentences: 1, dispatched: false };
      },
    };
    const session = new CallSession(target, makeSpeech(() => phrase), net, { end: () => session.close(), lost: () => assert.fail(), show: v => { live = v; }, refresh: () => {} }, true);
    try {
      session.feed(signal(1, 0), 16000, 1);
      await say(session, s => { phrase = s; }, '查第一项构建');
      await session.tasks.check(false);
      assert.equal(session.tasks.controls(live.task), true);

      // Hands-free follow-up preserves #6629/#6631 continuous realtime conversation.
      await say(session, s => { phrase = s; }, '顺便看下天气');
      assert.deepEqual(rtTexts, ['查第一项构建', '顺便看下天气']);
      assert.equal(controlCalls.length, 0);
      assert.equal(session.steerTarget(), undefined);

      // Manual review: explicitSteerTarget() -> confirmSteer() sends steer (200 applied).
      session.setManual(true);
      await say(session, s => { phrase = s; }, '只看最新一次');
      assert.equal(session.explicitSteerTarget()?.id, 'rt-1');
      await session.confirmSteer();
      assert.deepEqual(controlCalls[0], { task_id: 'rt-1', operation: 'steer', text: '只看最新一次', turn_id: 'turn-1' });
      assert.equal(live.pending, '');
      assert.equal(live.caption, t('call.added'));

      // 409 changed restores draft with followUp=null without silently firing a new realtime turn.
      controlResult = 'changed';
      await say(session, s => { phrase = s; }, '改查 release 分支');
      await session.confirmSteer();
      assert.equal(live.pending, '改查 release 分支');
      assert.equal(live.followUp, null);
      assert.equal(live.caption, t('call.controlExpired'));
      assert.equal(rtTexts.length, 2);
      session.dismiss();

      // 409 duplicate (unknown) never restores pending draft.
      controlResult = 'unknown';
      await say(session, s => { phrase = s; }, '不要重复发');
      await session.confirmSteer();
      assert.equal(live.pending, '');
      assert.equal(live.caption, t('call.controlUnknown'));

      // Interrupt via requestStop + confirmStop -> 200 applied sets stopAck.
      controlResult = 'applied';
      session.requestStop(live.task);
      await session.confirmStop();
      assert.equal(controlCalls[3].operation, 'interrupt');
      assert.equal(live.caption, t('call.stopAck'));
      await wait();

      // Turn change invalidates both stopTarget and explicitSteerTarget.
      session.requestStop(live.task);
      activeTask = { ...activeTask, turn_id: 'turn-2' };
      await session.tasks.check(false);
      assert.equal(live.stopTarget, undefined);
      assert.equal(live.caption, t('call.controlExpired'));
      await say(session, s => { phrase = s; }, '只在旧回合追加');
      assert.equal(session.explicitSteerTarget()?.turnId, 'turn-2');
      activeTask = { ...activeTask, turn_id: 'turn-3' };
      await session.tasks.check(false);
      assert.equal(session.explicitSteerTarget(), undefined);
      await session.confirmSteer();
      assert.equal(controlCalls.length, 4);
    } finally { session.close(); }
  });

  await test('old Hub (omitted), false capability, or idempotent_replay falls back cleanly with zero errors', async () => {
    for (const v of [{ name: 'omitted', patch: {} }, { name: 'false', patch: { voice_control_v1: false } }, { name: 'replay', patch: { voice_control_v1: true, idempotent_replay: true } }] as const) {
      let live!: LiveView, phrase = '', controlCalls = 0, seq = 0;
      const net: CallTransport = {
        identify: async () => 'agent-A', requestId: () => `${v.name}-${++seq}`,
        send: async () => ({ ok: true, task_id: 'legacy' }), recent: async () => [],
        inspect: async () => ({ task: { ...baseRow, task_id: 'rt-old', consumed_at: '2026-12-28 08:00:00', thread_id: 'th-1', turn_id: 'turn-1' }, diagnostic: null }),
        control: async () => { controlCalls++; return 'applied'; }, canRealtime: () => true,
        realtime: async (req, handlers) => {
          handlers.onSentence?.({ index: 0, text: '好，正在查。' });
          if (req.text === '查构建') handlers.onTaskDispatched?.({ task_id: 'rt-old', task: req.text, summary: req.text, alias: 'Alice', node_id: 'agent-A', status: 'delivered', idempotent_replay: false, async: true, ...v.patch });
          return { model: 'fast', provider: 'hub', sentences: 1, dispatched: req.text === '查构建', task_id: 'rt-old' };
        },
      };
      const session = new CallSession(target, makeSpeech(() => phrase), net, { end: () => session.close(), lost: () => assert.fail(), show: x => { live = x; }, refresh: () => {} }, true);
      try {
        session.feed(signal(1, 0), 16000, 1);
        await say(session, s => { phrase = s; }, '查构建');
        await session.tasks.check(false);
        assert.equal(session.tasks.controls(live.task), false, `${v.name}: controls disabled`);
        session.requestStop(live.task);
        assert.equal(live.stopTarget, undefined);
        assert.equal(live.caption, t('call.stopInChat'));
        session.setManual(true);
        await say(session, s => { phrase = s; }, '补一句');
        assert.equal(session.explicitSteerTarget(), undefined);
        await session.confirmSteer();
        assert.equal(live.pending, '补一句');
        assert.equal(controlCalls, 0);
        await session.confirm();
        assert.equal(live.pending, '');
      } finally { session.close(); }
    }
  });

  await test('AgentCall and AgentCallFullscreen wire explicit steer & stop controls', () => {
    const host = readFileSync(new URL('./AgentCall.tsx', import.meta.url), 'utf8');
    const fs = readFileSync(new URL('./AgentCallFullscreen.tsx', import.meta.url), 'utf8');
    assert.ok(host.includes('session?.explicitSteerTarget()') && host.includes('session?.confirmSteer()') && host.includes('canSteer={canSteer}'));
    assert.ok(fs.includes('testID="call-fs-steer"') && fs.includes('p.session.confirmSteer()'));
  });

  console.log(`\nvoice-realtime-control: ${passed}/${total} passed`);
}

run().catch(err => { console.error(err); process.exit(1); });
