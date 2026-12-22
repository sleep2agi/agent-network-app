// 客户端 POST /api/voice/realtime SSE 流解析、错误回退、Abort 取消与 hub-voice voice_realtime_v1 快照单测（ANet #6565）。
import { readFileSync } from 'node:fs';
import {
  VOICE_REALTIME_MAX_TURN_CHARS,
  VOICE_REALTIME_MAX_TURNS,
  VoiceRealtimeError,
  buildVoiceRealtimeBody,
  createSseFrameParser,
  streamVoiceRealtime,
  type VoiceRealtimeDispatchedEvent,
  type VoiceRealtimeDoneEvent,
  type VoiceRealtimeFetch,
  type VoiceRealtimeSentenceEvent,
} from './voice-realtime-client';
import {
  __resetHubVoiceForTest,
  getHubVoiceSnapshot,
  refreshHubVoiceConfig,
  setActiveHubVoiceConfig,
  subscribeHubVoice,
} from './hub-voice';
import type { HubConfig } from './api';

let p = 0, n = 0;
const ck = (name: string, ok: boolean, extra = '') => {
  n++;
  if (ok) { p++; console.log(`  ✓ ${name}`); }
  else console.log(`  ✗ ${name}${extra ? ` (${extra})` : ''}`);
};
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');

const cfg: HubConfig = {
  serverUrl: 'https://hub.example.test',
  token: 'tok_realtime_secret_1234',
  username: 'admin',
  networkId: 'net_rt_1',
  profileId: 'p_rt_1',
};

async function run() {
  console.log('# 1 buildVoiceRealtimeBody：12 轮上限、600 字截断与请求 ID 校验');
  {
    const manyTurns = Array.from({ length: 16 }, (_, i) => ({
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      text: i === 15 ? '长'.repeat(750) : `第${i}轮内容`,
    }));
    const body = buildVoiceRealtimeBody({
      networkId: ' net_rt_1 ',
      alias: '通信鸽2号',
      nodeId: 'n_2',
      text: ' 帮我查构建状态 ',
      clientRequestId: 'req_abc-123:1',
      turns: manyTurns,
    });
    ck('turns 保留最近 12 轮且最后一条截断到 600 字',
      body.turns?.length === VOICE_REALTIME_MAX_TURNS &&
      body.turns[0].text === '第4轮内容' &&
      body.turns[11].text.length === VOICE_REALTIME_MAX_TURN_CHARS);
    ck('合法 client_request_id 保留，非法字符自动剔除',
      body.client_request_id === 'req_abc-123:1' &&
      buildVoiceRealtimeBody({ networkId: 'n', alias: 'a', nodeId: 'id', text: 'hi', clientRequestId: 'bad id!' }).client_request_id === undefined);
    ck('#6631 dispatchMode 透传为 dispatch_mode（direct_async / confirm_only），未传时省略',
      buildVoiceRealtimeBody({ networkId: 'n', alias: 'a', nodeId: 'id', text: 'hi', dispatchMode: 'direct_async' }).dispatch_mode === 'direct_async' &&
      buildVoiceRealtimeBody({ networkId: 'n', alias: 'a', nodeId: 'id', text: 'hi', dispatchMode: 'confirm_only' }).dispatch_mode === 'confirm_only' &&
      !('dispatch_mode' in buildVoiceRealtimeBody({ networkId: 'n', alias: 'a', nodeId: 'id', text: 'hi' })));
  }

  console.log('# 2 SSE 增量解析：跨 chunk 拆行、\\r\\n\\r\\n、UTF-8 多字节拆分与全 5 类事件');
  {
    const frames: { event: string; data: string }[] = [];
    const parser = createSseFrameParser(f => frames.push(f));
    parser.push(': keepalive\r\nevent: sentence\r\ndata: {"index":0,"te');
    ck('半帧未到达完整分隔时不提前触发', frames.length === 0);
    parser.push('xt":"好的，正在核对构建。"}\r\n\r\nevent: done\ndata: {"model":"gpt-4o-mini"');
    ck('第 0 句到达 \\r\\n\\r\\n 立即触发（不等后续帧）', frames.length === 1 && frames[0].event === 'sentence');
    parser.push(',"provider":"openai","sentences":1,"dispatched":false}');
    parser.finish();
    ck('EOF 刷尾补发最后一帧', frames.length === 2 && frames[1].event === 'done');

    // 完整 ReadableStream 测试（含 UTF-8 汉字跨字节块拆分）
    const fullSse = [
      'event: sentence\ndata: {"index":0,"text":"收到，我马上派给后台执行。"}\n\n',
      'event: sentence\ndata: {"index":1,"text":"完成后第一时间告诉你。"}\r\n\r\n',
      'event: task_dispatched\ndata: {"task_id":"t_99","task":"检查 Mac 构建","summary":"检查 Mac 构建","alias":"通信鸽2号","node_id":"n_2","status":"delivered","idempotent_replay":false,"async":true}\n\n',
      'event: dispatch_blocked\ndata: {"error":"node_queue_blocked"}\n\n',
      'event: error\ndata: {"error":"partial_warn"}\n\n',
      'event: done\ndata: {"model":"fast-llm","provider":"hub","sentences":2,"dispatched":true,"task_id":"t_99"}\n\n',
    ].join('');
    const rawBytes = new TextEncoder().encode(fullSse);
    // 故意按 17 字节切块，确保中文多字节与 JSON 都被硬拆跨 chunk
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < rawBytes.length; i += 17) chunks.push(rawBytes.slice(i, i + 17));

    const sentences: VoiceRealtimeSentenceEvent[] = [];
    const dispatched: VoiceRealtimeDispatchedEvent[] = [];
    const blocked: string[] = [];
    const errors: string[] = [];
    let doneEv: VoiceRealtimeDoneEvent | null = null;
    let seenHeaders: Record<string, string> = {};
    let idx = 0;
    const fetchStream: VoiceRealtimeFetch = async (_url, init) => {
      seenHeaders = init.headers;
      return {
        status: 200,
        headers: { get: () => 'text/event-stream' },
        body: {
          getReader: () => ({
            read: async () => (idx < chunks.length ? { value: chunks[idx++], done: false } : { done: true }),
            cancel: async () => {},
          }),
        },
        json: async () => null,
        text: async () => '',
      };
    };
    const ret = await streamVoiceRealtime(cfg, { networkId: 'net_rt_1', alias: '通信鸽2号', nodeId: 'n_2', text: '帮我查一下' }, {
      onSentence: e => sentences.push(e),
      onTaskDispatched: e => dispatched.push(e),
      onDispatchBlocked: e => blocked.push(e.error),
      onError: e => errors.push(e.error),
      onDone: e => { doneEv = e; },
    }, { fetchImpl: fetchStream });

    ck('请求头带 Bearer + application/json + text/event-stream',
      seenHeaders.Authorization === `Bearer ${cfg.token}` &&
      seenHeaders['Content-Type'] === 'application/json' &&
      seenHeaders.Accept === 'text/event-stream');
    ck('17 字节硬拆 chunk 后 5 类事件完整解析',
      sentences.length === 2 &&
      sentences[0].text === '收到，我马上派给后台执行。' &&
      sentences[1].index === 1 &&
      dispatched.length === 1 && dispatched[0].task_id === 't_99' && dispatched[0].status === 'delivered' && dispatched[0].async === true &&
      blocked[0] === 'node_queue_blocked' &&
      errors[0] === 'partial_warn' &&
      doneEv?.dispatched === true && ret?.task_id === 't_99');
  }

  console.log('# 3 无 ReadableStream 环境（RN polyfill）text() 回退解析');
  {
    const sentences: VoiceRealtimeSentenceEvent[] = [];
    const fetchTextOnly: VoiceRealtimeFetch = async () => ({
      status: 200,
      headers: { get: () => 'text/event-stream' },
      body: null,
      json: async () => null,
      text: async () => 'event: sentence\ndata: {"index":0,"text":"纯文本回退成功。"}\n\nevent: done\ndata: {"model":"m","provider":"p","sentences":1,"dispatched":false}\n\n',
    });
    const done = await streamVoiceRealtime(cfg, { networkId: 'net_rt_1', alias: 'A', nodeId: 'n1', text: 'hi' }, {
      onSentence: e => sentences.push(e),
    }, { fetchImpl: fetchTextOnly });
    ck('body.getReader 缺失时自动回退 response.text() 解析',
      sentences.length === 1 && sentences[0].text === '纯文本回退成功。' && done?.sentences === 1);
  }

  console.log('# 4 HTTP 503/429 结构化错误与回退建议 + 中途 Abort 立即 cancel reader');
  {
    let err503: VoiceRealtimeError | null = null;
    try {
      await streamVoiceRealtime(cfg, { networkId: 'net_rt_1', alias: 'A', nodeId: 'n1', text: 'hi' }, {}, {
        fetchImpl: async () => ({
          status: 503,
          headers: { get: () => 'application/json' },
          json: async () => ({ ok: false, error: 'realtime_model_unconfigured' }),
          text: async () => '',
        }),
      });
    } catch (e) { if (e instanceof VoiceRealtimeError) err503 = e; }
    ck('503 realtime_model_unconfigured 返回 fallbackRecommended=true',
      err503?.code === 'realtime_model_unconfigured' && err503.status === 503 && err503.fallbackRecommended === true);

    let err429: VoiceRealtimeError | null = null;
    try {
      await streamVoiceRealtime(cfg, { networkId: 'net_rt_1', alias: 'A', nodeId: 'n1', text: 'hi' }, {}, {
        fetchImpl: async () => ({
          status: 429,
          headers: { get: () => 'application/json' },
          json: async () => ({ ok: false, error: 'rate_limited' }),
          text: async () => '',
        }),
      });
    } catch (e) { if (e instanceof VoiceRealtimeError) err429 = e; }
    ck('429 rate_limited 返回明确错误码且不误标 unsupported',
      err429?.code === 'rate_limited' && err429.status === 429 && err429.fallbackRecommended === false);

    // AbortSignal 中途打断：第 0 句到达后立即 abort，reader.cancel() 被调用且第 1 句绝不回调
    const ctrl = new AbortController();
    let cancelled = false;
    let step = 0;
    const seen: number[] = [];
    const resAbort = await streamVoiceRealtime(cfg, { networkId: 'net_rt_1', alias: 'A', nodeId: 'n1', text: 'hi' }, {
      onSentence: e => { seen.push(e.index); if (e.index === 0) ctrl.abort(); },
    }, {
      signal: ctrl.signal,
      fetchImpl: async () => ({
        status: 200,
        headers: { get: () => 'text/event-stream' },
        body: {
          getReader: () => ({
            read: async () => {
              if (step === 0) { step++; return { value: new TextEncoder().encode('event: sentence\ndata: {"index":0,"text":"第一句"}\n\n'), done: false }; }
              if (step === 1) { step++; return { value: new TextEncoder().encode('event: sentence\ndata: {"index":1,"text":"第二句不应到达"}\n\n'), done: false }; }
              return { done: true };
            },
            cancel: async () => { cancelled = true; },
          }),
        },
        json: async () => null,
        text: async () => '',
      }),
    });
    ck('AbortSignal 触发后立即 cancel reader 且后续帧绝不回调',
      cancelled === true && JSON.stringify(seen) === JSON.stringify([0]) && resAbort === null);
  }

  console.log('# 5 hub-voice.ts 暴露 voiceRealtimeV1 快照与变更订阅');
  {
    __resetHubVoiceForTest();
    let realtimeFlag = false;
    const mockVoiceFetch = async () => ({
      status: 200,
      json: async () => ({
        ok: true, enabled: false, configured: false, voice_tasks_v1: true, voice_realtime_v1: realtimeFlag, network_id: cfg.networkId,
      }),
    });
    let notifications = 0;
    const off = subscribeHubVoice(() => { notifications++; });
    setActiveHubVoiceConfig(cfg, { fetchImpl: mockVoiceFetch });
    await refreshHubVoiceConfig(cfg, { fetchImpl: mockVoiceFetch, force: true });
    const snapFalse = getHubVoiceSnapshot().voiceRealtimeV1;
    const beforeFlip = notifications;
    realtimeFlag = true;
    await refreshHubVoiceConfig(cfg, { fetchImpl: mockVoiceFetch, force: true });
    const snapTrue = getHubVoiceSnapshot().voiceRealtimeV1;
    off();
    __resetHubVoiceForTest();
    ck('hub-voice 快照准确解析 voice_realtime_v1 且翻转时通知订阅者',
      snapFalse === false && snapTrue === true && notifications > beforeFlip);

    ck('voice-realtime-client.ts 与 hub-voice.ts 均无 console.*',
      [read('./voice-realtime-client.ts'), read('./hub-voice.ts')].every(s => !/\bconsole\.(log|info|warn|error|debug)\b/.test(s)));
  }

  console.log(`\n${p}/${n} passed`);
  process.exit(p === n ? 0 : 1);
}

void run();
