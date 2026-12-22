import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { CallSession, type LiveView } from './call-session';
import type { CallSpeech } from './call-media';
import type { CallRealtimeRequest, CallTarget, CallTransport } from './call-tasks';
import type { VisionFrame } from './call-vision';
import {
  buildVisionFileName,
  prepareTurnVisionDelivery,
  type CallVisionBridge,
} from './call-vision-delivery';
import {
  connectLocalIpc,
  resetLocalIpcClientStateForTest,
  sendLocalIpcVisionTurn,
  setLocalIpcInvokerForTest,
} from './local-ipc';
import {
  buildVoiceRealtimeBody,
  streamVoiceRealtime,
  VoiceRealtimeError,
  type VoiceRealtimeDispatchedEvent,
  type VoiceRealtimeVisionFallbackEvent,
} from './voice-realtime-client';
import { __resetHubVoiceForTest, getHubVoiceSnapshot, refreshHubVoiceConfig, setActiveHubVoiceConfig } from './hub-voice';
import { setLanguagePreference, t } from './i18n';
import './i18n-call';

setLanguagePreference('zh');

const sampleWebpB64 = Buffer.concat([
  Buffer.from('RIFF', 'ascii'),
  Buffer.from([0x10, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP', 'ascii'),
  Buffer.alloc(64, 0x42),
]).toString('base64');

const sampleFrame: VisionFrame = {
  mime: 'image/webp',
  data_base64: sampleWebpB64,
  source: 'screen',
  width: 1440,
  height: 900,
  bytes: 76,
  dhash: '0123456789abcdef',
  capturedAt: 1766400000000,
};

const target: CallTarget = {
  cfg: { networkId: 'team', serverUrl: 'https://hub.example', token: 'utok_test_123456', username: 'alice' },
  nodeId: 'n_vision_a',
  alias: 'Alice',
};

const baseSpeech: CallSpeech = {
  current: () => true,
  input: 'asr',
  output: 'tts',
  canSend: true,
  listen: () => ({ push: () => {}, cancel: () => {}, finish: async () => '' }),
  speak: async () => {},
};

const signal = (ticks: number, level = 3500) => new Int16Array(320 * ticks).fill(level);
const tick = () => new Promise(resolve => setTimeout(resolve, 10));

// 1) voice-realtime-client: vision_frame sanitization, vision_fallback & task_dispatched.attachments SSE parsing.
{
  const body = buildVoiceRealtimeBody({
    networkId: 'team',
    alias: 'Alice',
    nodeId: 'n_vision_a',
    text: '帮我看下屏幕报错',
    visionFrame: {
      mime: 'image/webp',
      data_base64: `data:image/webp;base64,${sampleWebpB64}`,
      source: 'screen',
      width: 1440,
      height: 900,
    },
  });
  assert.ok(body.vision_frame, 'valid inline vision_frame included');
  assert.equal(body.vision_frame?.data_base64, sampleWebpB64, 'strips accidental data URL prefix');

  // Oversized inline base64 (>120 KiB) is dropped fail-closed.
  const huge = Buffer.alloc(125 * 1024, 0x33).toString('base64');
  const dropped = buildVoiceRealtimeBody({
    networkId: 'team',
    alias: 'Alice',
    nodeId: 'n_vision_a',
    text: '太大了',
    visionFrame: { mime: 'image/jpeg', data_base64: huge, source: 'camera', width: 1280, height: 720 },
  });
  assert.equal(dropped.vision_frame, undefined, 'oversized inline vision_frame is omitted');

  // SSE parsing for vision_fallback + task_dispatched.attachments.
  const fallbacks: VoiceRealtimeVisionFallbackEvent[] = [];
  const dispatched: VoiceRealtimeDispatchedEvent[] = [];
  const sseBody = [
    'event: vision_fallback\n',
    'data: {"reason":"no_vision_model","degraded_to_text":true}\n\n',
    'event: sentence\n',
    'data: {"index":0,"text":"好的，我来帮你排查。"}\n\n',
    'event: task_dispatched\n',
    'data: {"task_id":"t_vis_1","task":"修复报错","summary":"修复报错","alias":"Alice","node_id":"n_vision_a","status":"delivered","idempotent_replay":false,"attachments":[{"type":"file","file_id":"f_abc1234567","name":"call-screen.webp","mime":"image/webp","size":76},{"type":"file","file_id":"../bad"}]}\n\n',
    'event: done\n',
    'data: {"model":"gpt-4o","provider":"hub","sentences":1,"dispatched":true,"task_id":"t_vis_1"}\n\n',
  ].join('');

  await streamVoiceRealtime(
    target.cfg,
    { networkId: 'team', alias: 'Alice', nodeId: 'n_vision_a', text: '修复报错' },
    {
      onVisionFallback: ev => fallbacks.push(ev),
      onTaskDispatched: ev => dispatched.push(ev),
    },
    {
      fetchImpl: async () => ({
        status: 200,
        headers: { get: () => 'text/event-stream' },
        json: async () => null,
        text: async () => sseBody,
      }),
    },
  );
  assert.deepEqual(fallbacks, [{ reason: 'no_vision_model', degraded_to_text: true }]);
  assert.equal(dispatched.length, 1);
  assert.deepEqual(dispatched[0].attachments, [
    { type: 'file', file_id: 'f_abc1234567', name: 'call-screen.webp', mime: 'image/webp', size: 76 },
  ], 'keeps valid structured file_id attachments and rejects unsafe IDs');
}

// 2) hub-voice.ts parses voice_vision_v1 / realtime_vision_model / realtime_vision_provider cleanly.
{
  __resetHubVoiceForTest();
  let visionEnabled = true;
  const mockVoiceFetch = async () => ({
    status: 200,
    ok: true,
    json: async () => ({
      ok: true,
      enabled: false,
      configured: false,
      voice_tasks_v1: true,
      voice_realtime_v1: true,
      ...(visionEnabled
        ? {
            voice_vision_v1: true,
            realtime_vision_model: 'qwen-vl-plus',
            realtime_vision_provider: '通义视觉',
          }
        : {}),
    }),
  });
  setActiveHubVoiceConfig(target.cfg, { fetchImpl: mockVoiceFetch });
  await refreshHubVoiceConfig(target.cfg, { force: true, fetchImpl: mockVoiceFetch });
  const snap = getHubVoiceSnapshot();
  assert.equal(snap.voiceVisionV1, true);
  assert.equal(snap.realtimeVisionModel, 'qwen-vl-plus');
  assert.equal(snap.realtimeVisionProvider, '通义视觉');

  // Legacy Hub 0.9.15 omits voice_vision_v1 -> defaults false.
  visionEnabled = false;
  await refreshHubVoiceConfig(target.cfg, { force: true, fetchImpl: mockVoiceFetch });
  assert.equal(getHubVoiceSnapshot().voiceVisionV1, false);
  __resetHubVoiceForTest();
}

// 3) prepareTurnVisionDelivery: Path A local IPC, Path B realtime (file_id / inline fallback / legacy Hub 0.9.15), non-realtime attachments, timeout resilience.
{
  // Inactive vision -> zero-overhead none.
  const inactive = await prepareTurnVisionDelivery({
    text: 'hello',
    canRealtime: true,
    canHubVision: true,
    bridge: { isActive: () => false, captureFrame: async () => { throw new Error('must not capture'); } },
  });
  assert.deepEqual(inactive, { kind: 'none' });

  // Path A: Local IPC zero-cloud direct (0 upload calls!).
  let uploaded = 0;
  const localDirect = await prepareTurnVisionDelivery({
    text: '看下本机终端报错',
    canRealtime: true,
    canHubVision: true,
    bridge: {
      isActive: () => true,
      captureFrame: async () => sampleFrame,
      canLocalVision: () => true,
      sendLocalVisionTurn: async () => ({ accepted: true, taskId: 'local-vision-1' }),
      uploadFrame: async () => { uploaded++; return null; },
    },
  });
  assert.equal(localDirect.kind, 'local_ipc');
  assert.equal(localDirect.taskId, 'local-vision-1');
  assert.equal(uploaded, 0, 'zero-cloud local IPC never uploads to S3/Hub');

  // Path A busy/old agent-node fallback -> smoothly falls through to Hub realtime file_id.
  const fallbackToHub = await prepareTurnVisionDelivery({
    text: '看看页面样式',
    canRealtime: true,
    canHubVision: true,
    bridge: {
      isActive: () => true,
      captureFrame: async () => sampleFrame,
      canLocalVision: () => true,
      sendLocalVisionTurn: async () => ({ accepted: false, taskId: null }),
      uploadFrame: async () => ({ type: 'file', file_id: 'f_uploaded_123', name: buildVisionFileName(sampleFrame), mime: 'image/webp', size: 76 }),
    },
  });
  assert.equal(fallbackToHub.kind, 'hub_realtime');
  assert.equal(fallbackToHub.visionFrame.file_id, 'f_uploaded_123');
  assert.equal(fallbackToHub.visionFrame.data_base64, undefined);

  // Slow upload times out -> immediate inline <=120KB base64 fallback so ~1s voice is not stalled.
  const inlineFallback = await prepareTurnVisionDelivery({
    text: '快速看图',
    canRealtime: true,
    canHubVision: true,
    realtimeUploadTimeoutMs: 25,
    bridge: {
      isActive: () => true,
      captureFrame: async () => sampleFrame,
      uploadFrame: () => new Promise(resolve => setTimeout(() => resolve(null), 200)),
    },
  });
  assert.equal(inlineFallback.kind, 'hub_realtime');
  assert.equal(inlineFallback.visionFrame.data_base64, sampleWebpB64);

  // Legacy Hub 0.9.15 (voice_vision_v1: false) + realtime: never sends unknown vision_frame.
  const legacyHub = await prepareTurnVisionDelivery({
    text: '旧 Hub 通话',
    canRealtime: true,
    canHubVision: false,
    bridge: {
      isActive: () => true,
      captureFrame: async () => sampleFrame,
    },
  });
  assert.equal(legacyHub.kind, 'hub_realtime_no_vision');
  assert.equal(legacyHub.notice, 'hub_unsupported');

  // Non-realtime /api/voice/tasks on Hub 0.9.15: still uploads & attaches structured snapshot!
  const legacyTask = await prepareTurnVisionDelivery({
    text: '帮我修这个界面',
    canRealtime: false,
    canHubVision: false,
    bridge: {
      isActive: () => true,
      captureFrame: async () => sampleFrame,
      uploadFrame: async () => ({ type: 'file', file_id: 'f_legacy_9999', name: 'call-screen.webp', mime: 'image/webp', size: 76 }),
    },
  });
  assert.equal(legacyTask.kind, 'legacy_task');
  assert.equal(legacyTask.attachments?.[0]?.file_id, 'f_legacy_9999');

  // Capture timeout / error never blocks pure voice!
  const timedOut = await prepareTurnVisionDelivery({
    text: '不要卡住语音',
    canRealtime: true,
    canHubVision: true,
    captureTimeoutMs: 20,
    bridge: {
      isActive: () => true,
      captureFrame: () => new Promise(resolve => setTimeout(() => resolve(sampleFrame), 200)),
    },
  });
  assert.deepEqual(timedOut, { kind: 'none' });
}

// 4) CallSession end-to-end integration:
//    a) voice_vision_v1=true injects visionFrame, handles vision_fallback & task_dispatched.attachments;
//    b) 400 invalid_input on stale/legacy Hub retries once without visionFrame without dropping call;
//    c) localVision zero-cloud IPC receives reply & cleans up subscriptions on close();
//    d) legacy Hub non-realtime sends attachments on /api/voice/tasks without bare /api/files/ text.
{
  let live!: LiveView;
  let nextAsr = '';
  const rtCalls: CallRealtimeRequest[] = [];
  const legacySends: { text: string; attachments?: unknown[] }[] = [];
  const spoken: string[] = [];
  let failFirstVisionWith400 = false;
  let emitVisionFallback = false;
  let hubVisionFlag = true;
  let realtimeFlag = true;
  let localVisionFlag = false;
  let triggerLocalReply: ((text: string | null, failed: boolean) => void) | null = null;
  let localUnsubCount = 0;

  const speech: CallSpeech = {
    ...baseSpeech,
    listen: () => ({ push: () => {}, cancel: () => {}, finish: async () => nextAsr }),
    speak: async text => { spoken.push(text); },
  };
  const net: CallTransport = {
    identify: async () => 'n_vision_a',
    requestId: () => 'req-vis-1',
    send: async (text, _req, _node, attachments) => {
      legacySends.push({ text, attachments });
      return { ok: true, task_id: 't_legacy_vis' };
    },
    inspect: async () => ({ task: null, diagnostic: null }),
    recent: async () => [],
    canRealtime: () => realtimeFlag,
    canHubVision: () => hubVisionFlag,
    realtime: async (req, handlers) => {
      rtCalls.push(req);
      if (failFirstVisionWith400 && req.visionFrame) {
        failFirstVisionWith400 = false;
        throw new VoiceRealtimeError('invalid_input', 400);
      }
      if (emitVisionFallback) {
        handlers.onVisionFallback?.({ reason: 'no_vision_model', degraded_to_text: true });
      }
      handlers.onSentence?.({ index: 0, text: '我看到屏幕上的报错了。' });
      handlers.onTaskDispatched?.({
        task_id: 't_rt_vis_1',
        task: req.text,
        summary: '修复屏幕报错',
        alias: 'Alice',
        node_id: 'n_vision_a',
        status: 'delivered',
        idempotent_replay: false,
        attachments: [{ type: 'file', file_id: 'f_vis_attach_1', name: 'call-screen.webp', mime: 'image/webp', size: 76 }],
      });
      return { model: 'qwen-vl-plus', provider: 'hub', sentences: 1, dispatched: true, task_id: 't_rt_vis_1' };
    },
  };

  const bridge: CallVisionBridge = {
    isActive: () => true,
    captureFrame: async () => sampleFrame,
    uploadFrame: async () => ({ type: 'file', file_id: 'f_vis_attach_1', name: 'call-screen.webp', mime: 'image/webp', size: 76 }),
    canLocalVision: () => localVisionFlag,
    sendLocalVisionTurn: async () => ({ accepted: true, taskId: 'local-vis-99' }),
    onLocalVisionReply: (_taskId, cb) => {
      triggerLocalReply = cb;
      return () => { localUnsubCount++; };
    },
  };

  const sess = new CallSession(
    target,
    speech,
    net,
    { end: () => sess.close(), lost: () => assert.fail(), show: v => { live = v; }, refresh: () => {} },
    true,
  );
  sess.setVision(bridge);
  sess.feed(signal(1, 0), 16000, 1);

  const speakTurn = async (phrase: string) => {
    nextAsr = phrase;
    sess.feed(signal(15), 16000, 1);
    sess.feed(signal(40, 0), 16000, 1);
    await tick();
  };

  // (a) voice_vision_v1=true + vision_fallback + task_dispatched.attachments
  emitVisionFallback = true;
  await speakTurn('帮我看下屏幕报错');
  assert.equal(rtCalls.length, 1);
  assert.equal(rtCalls[0].visionFrame?.file_id, 'f_vis_attach_1');
  assert.equal(live.visionNotice, t('call.vision.fallbackNotice'));
  assert.equal(live.task?.attachments?.[0]?.file_id, 'f_vis_attach_1');
  assert.ok(!live.caption.includes('/api/files/'), 'never leaks bare /api/files/ path in caption');

  // (b) 400 invalid_input on stale Hub retries once WITHOUT visionFrame cleanly!
  emitVisionFallback = false;
  failFirstVisionWith400 = true;
  await speakTurn('再帮我查一次');
  assert.equal(rtCalls.length, 3, 'failed 400 attempt + clean retry without visionFrame');
  assert.ok(rtCalls[1].visionFrame, 'first attempt carried visionFrame');
  assert.equal(rtCalls[2].visionFrame, undefined, 'retry omitted visionFrame cleanly');
  assert.equal(live.visionNotice, t('call.vision.hubUnsupported'));

  // (c) Local IPC zero-cloud direct turn & reply playback + cleanup on close.
  localVisionFlag = true;
  const rtBefore = rtCalls.length;
  await speakTurn('本地直看这个报错');
  assert.equal(rtCalls.length, rtBefore, 'localVision zero-cloud does not call Hub realtime');
  assert.equal(live.caption, t('call.vision.localSent'));
  triggerLocalReply?.('本地已定位到空指针问题。', false);
  await tick();
  assert.ok(spoken.includes('本地已定位到空指针问题。'), 'local IPC reply is spoken aloud');
  assert.equal(localUnsubCount, 0);

  // Trigger a second pending local IPC turn and close mid-flight to verify cleanup.
  await speakTurn('第二轮本机直连');
  sess.close();
  assert.equal(localUnsubCount, 1, 'close() cleans up active localVision reply subscriptions');

  // (d) Legacy non-realtime Hub 0.9.15 attaches uploaded snapshot on /api/voice/tasks.
  localVisionFlag = false;
  realtimeFlag = false;
  hubVisionFlag = false;
  const legacySess = new CallSession(
    target,
    speech,
    net,
    { end: () => legacySess.close(), lost: () => assert.fail(), show: v => { live = v; }, refresh: () => {} },
    true,
  );
  legacySess.setVision(bridge);
  legacySess.feed(signal(1, 0), 16000, 1);
  nextAsr = '照着截图修一下按钮对齐';
  legacySess.feed(signal(15), 16000, 1);
  legacySess.feed(signal(40, 0), 16000, 1);
  await tick();
  await legacySess.confirm();
  assert.equal(legacySends.length, 1);
  assert.equal((legacySends[0].attachments?.[0] as { file_id?: string } | undefined)?.file_id, 'f_vis_attach_1');
  assert.ok(!legacySends[0].text.includes('/api/files/'), 'never appends bare /api/files/ text');
  legacySess.close();
}

// 5) local-ipc.ts localVision capability + sendLocalIpcVisionTurn wire contract.
{
  resetLocalIpcClientStateForTest();
  const calls: Record<string, unknown>[] = [];
  setLocalIpcInvokerForTest(async (_cmd, args) => {
    calls.push(args.req);
    if (args.req.op === 'connect') {
      return {
        ok: true,
        matched: true,
        supported: true,
        conn_id: 'ipc-vis-1',
        scope: 's1',
        node_id: 'n_vision_a',
        runtime: 'codex-sdk',
        capabilities: { interrupt: true, stop: true, steer: true, localAttachments: true, localVision: true },
        subscribed: true,
        replay_from_seq: 0,
        latest_seq: 0,
      } as any;
    }
    if (args.req.op === 'vision_turn') {
      return {
        ok: true,
        matched: true,
        supported: true,
        conn_id: 'ipc-vis-1',
        scope: 's1',
        node_id: 'n_vision_a',
        accepted: true,
        task_id: 'local-vision-42',
      } as any;
    }
    return { ok: false, matched: false, supported: true } as any;
  });

  const conn = await connectLocalIpc(target.cfg, 'n_vision_a');
  assert.equal(conn.ok, true);
  if (conn.ok) assert.equal(conn.capabilities.localVision, true);

  const vt = await sendLocalIpcVisionTurn(target.cfg, 'n_vision_a', {
    text: '看下本机截图',
    localRelPath: '.anet/local-attachments/20261222/snap.webp',
    mime: 'image/webp',
    source: 'screen',
    width: 1440,
    height: 900,
  });
  assert.equal(vt.ok, true);
  if (vt.ok) {
    assert.equal(vt.accepted, true);
    assert.equal(vt.taskId, 'local-vision-42');
  }
  assert.equal(calls[1].op, 'vision_turn');
  assert.equal(calls[1].local_rel_path, '.anet/local-attachments/20261222/snap.webp');
  setLocalIpcInvokerForTest(null);
}

// 6) Lifecycle cleanup & zero-bare-URL source guards.
{
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const agentCall = read('./AgentCall.tsx');
  assert.ok(
    agentCall.includes('visibilitychange') &&
      agentCall.includes('pagehide') &&
      agentCall.includes('beforeunload') &&
      agentCall.includes('createDesktopCallVisionBridge') &&
      agentCall.includes('session.setVision(bridge)'),
    'AgentCall.tsx wires vision bridge and full visibility/pagehide/hangup/unmount cleanup',
  );
  const deliverySrc = read('./call-vision-delivery.ts');
  const bridgeSrc = read('./call-vision-bridge.ts');
  assert.ok(!deliverySrc.includes('/api/files/') && !bridgeSrc.includes('/api/files/'), 'vision delivery/bridge never constructs bare /api/files/ text');
}

console.log('PASS #6640: speech-end vision delivery, Hub 0.9.15 compat, vision_fallback, localVision IPC & lifecycle cleanup');
