// #6657 (parent #6656 PR1) — Background call keep-alive, OS interruption watchdog exemption,
// 45s background frame grace, realtime SSE 600ms transient retry, Doubao WS active error/stall
// fallback to HTTP ASR, and Tauri desktop tray / close-to-tray / macOS caffeinate contracts.
import { readFileSync } from 'node:fs';
import {
  BACKGROUND_FRAME_LOST_MS,
  CallSession,
  FOREGROUND_FRAME_LOST_MS,
  REALTIME_TRANSIENT_RETRY_DELAY_MS,
  type LiveView,
} from './call-session';
import type { CallSpeech } from './call-media';
import type { CallTarget, CallTransport } from './call-tasks';
import { STREAM_STALL_TIMEOUT_MS, StreamingAsrSession, type Timers, type WsLike } from './doubao-stream';
import { encodeServerResponse, PACKET_SAMPLES } from './doubao-stream-protocol';
import { Utterance } from './voice-utterance';
import type { VoiceCredentials } from './voice-credentials-model';
import { VoiceRealtimeError } from './voice-realtime-client';
import { setLanguagePreference } from './i18n';
import './i18n-call';

setLanguagePreference('zh');

let p = 0, n = 0;
const ck = (name: string, ok: boolean, extra = '') => {
  n++;
  if (ok) { p++; console.log(`  ✓ ${name}`); }
  else console.log(`  ✗ ${name}${extra ? ` (${extra})` : ''}`);
};
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');

const signal = (ticks: number, level = 3500) => new Int16Array(320 * ticks).fill(level);
const target: CallTarget = {
  cfg: { networkId: 'team', serverUrl: 'https://hub.example', token: 'test', username: 'alice' },
  nodeId: 'node-1',
  alias: '通信鸽',
};
const baseTransport: CallTransport = {
  identify: async () => 'node-1',
  requestId: () => 'req-bg-1',
  send: async () => ({ ok: true, task_id: 'legacy-1' }),
  recent: async () => [],
  inspect: async () => ({ task: null, diagnostic: null }),
};

class FakeWs implements WsLike {
  binaryType?: string;
  readyState = 1;
  sent: Uint8Array[] = [];
  closed = false;
  onopen: WsLike['onopen'] = null;
  onmessage: WsLike['onmessage'] = null;
  onerror: WsLike['onerror'] = null;
  onclose: WsLike['onclose'] = null;
  constructor(public url: string, public headers: Record<string, string>) {}
  send(d: ArrayBuffer | Uint8Array) { this.sent.push(d instanceof Uint8Array ? d : new Uint8Array(d)); }
  close() { this.closed = true; this.readyState = 3; }
  open() { this.onopen?.({}); }
  recv(b: Uint8Array) { this.onmessage?.({ data: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }); }
}

class FakeTimers implements Timers {
  private seq = 0;
  jobs = new Map<number, { fn: () => void; at: number }>();
  now = 0;
  set(fn: () => void, ms: number) {
    const id = ++this.seq;
    this.jobs.set(id, { fn, at: this.now + ms });
    return id;
  }
  clear(h: unknown) { this.jobs.delete(h as number); }
  advance(ms: number) {
    this.now += ms;
    for (const [id, job] of [...this.jobs]) {
      if (job.at <= this.now) {
        this.jobs.delete(id);
        job.fn();
      }
    }
  }
}

async function run() {
  console.log('# 1 CallSession watchdog constants, OS interruption pause/resume & 45s background grace');
  {
    ck('默认看门狗常量符合规范 (fg=5000ms, bg=45000ms, retry=600ms, wsStall=8000ms)',
      FOREGROUND_FRAME_LOST_MS === 5_000 &&
      BACKGROUND_FRAME_LOST_MS === 45_000 &&
      REALTIME_TRANSIENT_RETRY_DELAY_MS === 600 &&
      STREAM_STALL_TIMEOUT_MS === 8_000);

    let fg = true;
    let speechOk = true;
    let lostCount = 0;
    const speech: CallSpeech = {
      current: () => speechOk,
      input: 'mic',
      output: 'speaker',
      canSend: true,
      listen: () => ({ push() {}, cancel() {}, finish: async () => '' }),
      speak: async () => {},
    };
    const sess = new CallSession(
      target,
      speech,
      baseTransport,
      { end: () => {}, lost: () => { lostCount++; }, show: () => {}, refresh: () => {} },
      true,
      undefined,
      undefined,
      { isForeground: () => fg, guardIntervalMs: 15, foregroundLostMs: 40, backgroundLostMs: 140 },
    );

    // (a) OS interruption pauses lastFrame watchdog well past foregroundLostMs.
    sess.setAudioInterrupted(true);
    await new Promise(r => setTimeout(r, 90));
    ck('系统来电打断 (setAudioInterrupted(true)) 期间豁免 lastFrame 看门狗不误断', lostCount === 0, `lost=${lostCount}`);

    // (b) Resuming refreshes lastFrame so watchdog does not trip immediately.
    sess.setAudioInterrupted(false);
    await new Promise(r => setTimeout(r, 20));
    ck('打断恢复 (setAudioInterrupted(false)) 重置 lastFrame 不立刻误触发 lost', lostCount === 0, `lost=${lostCount}`);

    // (c) Background widens grace beyond foregroundLostMs (40ms -> 140ms).
    fg = false;
    sess.feed(signal(1, 0), 16000, 1);
    await new Promise(r => setTimeout(r, 85));
    ck('后台态超过前台 5s 阈值但未超过后台 45s 宽限时保持通话不断', lostCount === 0, `lost=${lostCount}`);

    // (d) Exceeding backgroundLostMs still trips lost eventually.
    await new Promise(r => setTimeout(r, 95));
    ck('后台态超过 45s 宽限上限后仍触发 lost 兜底', lostCount >= 1, `lost=${lostCount}`);
    sess.close();

    // (e) Even during audioInterrupted, revoked speech.current() still fails closed.
    let revokedLost = 0;
    speechOk = true;
    const sessRevoke = new CallSession(
      target,
      speech,
      baseTransport,
      { end: () => {}, lost: () => { revokedLost++; }, show: () => {}, refresh: () => {} },
      true,
      undefined,
      undefined,
      { isForeground: () => false, guardIntervalMs: 15, foregroundLostMs: 40, backgroundLostMs: 500 },
    );
    sessRevoke.setAudioInterrupted(true);
    speechOk = false;
    await new Promise(r => setTimeout(r, 35));
    ck('打断期间若账号/语音权限失效 (!speech.current()) 仍安全收口 lost', revokedLost >= 1, `revokedLost=${revokedLost}`);
    sessRevoke.close();
  }

  // An Android call can stay audible while only the visual task list sleeps.
  {
    let foreground = true;
    const spoken: string[] = [];
    let heard = 0, dispatched = 0;
    const call = new CallSession(target, {
      current: () => true, input: 'mic', output: 'speaker', canSend: true,
      listen: () => ({ push() {}, cancel() {}, finish: async () => { heard++; return '现在做到哪一步了'; } }),
      speak: async (text, _sig, playing) => { playing(); spoken.push(text); },
    }, {
      ...baseTransport,
      canRealtime: () => true,
      realtime: async (_req, handlers) => {
        dispatched++;
        handlers.onSentence?.({ index: 0, text: '第一步已完成。' });
        return { model: 'fast', provider: 'hub', sentences: 1, dispatched: false };
      },
    }, { end: () => {}, lost: () => {}, show: () => {}, refresh: () => {} },
    false, undefined, undefined, { isForeground: () => foreground });
    call.feed(signal(1, 0), 16000, 1);
    foreground = false;
    call.setForeground(false);
    const utterance = () => {
      call.feed(signal(12), 16000, 1);
      call.feed(signal(25, 0), 16000, 1);
    };
    utterance();
    await new Promise(r => setTimeout(r, 80));
    ck('退到后台仍可完成一次语音识别、对话和播报', heard === 1 && dispatched === 1 && spoken.join('') === '第一步已完成。');
    foreground = true;
    call.setForeground(true);
    call.close();
    utterance();
    ck('挂断后旧音频帧不再进入识别和对话', heard === 1 && dispatched === 1);
  }

  console.log('# 2 CallSession runRealtime transient network 600ms retry (1x) vs non-retryable auth/abort/503');
  {
    // (a) Transient network failure before first sentence retries once and speaks cleanly.
    let attempts = 0;
    const spoken: string[] = [];
    const legacySends: string[] = [];
    let view!: LiveView;
    const sess = new CallSession(
      target,
      {
        current: () => true,
        input: 'mic',
        output: 'speaker',
        canSend: true,
        listen: () => ({ push() {}, cancel() {}, finish: async () => '帮我看一下后台状态' }),
        speak: async (text, _sig, playing) => { playing(); spoken.push(text); },
      },
      {
        ...baseTransport,
        canRealtime: () => true,
        send: async text => { legacySends.push(text); return { ok: true, task_id: 'fb-net' }; },
        realtime: async (_req, handlers) => {
          attempts++;
          if (attempts === 1) throw new VoiceRealtimeError('network', 0);
          handlers.onSentence?.({ index: 0, text: '网络已自动重连恢复。' });
          return { model: 'fast', provider: 'hub', sentences: 1, dispatched: false };
        },
      },
      { end: () => sess.close(), lost: () => {}, show: v => { view = v; }, refresh: () => {} },
      true,
      undefined,
      undefined,
      { realtimeRetryDelayMs: 25 },
    );
    sess.feed(signal(1, 0), 16000, 1);
    sess.feed(signal(12), 16000, 1);
    sess.feed(signal(25, 0), 16000, 1);
    await new Promise(r => setTimeout(r, 80));
    ck('瞬态网络错误在未播报/未派单前自动重试 1 次并成功发声',
      attempts === 2 && JSON.stringify(spoken) === JSON.stringify(['网络已自动重连恢复。']) && legacySends.length === 0,
      `attempts=${attempts} spoken=${JSON.stringify(spoken)} legacy=${legacySends.length} caption=${view?.caption}`);
    sess.close();

    // (b) 401/403 auth error must NOT retry.
    let authAttempts = 0;
    const authSess = new CallSession(
      target,
      {
        current: () => true,
        input: 'mic',
        output: 'speaker',
        canSend: true,
        listen: () => ({ push() {}, cancel() {}, finish: async () => '鉴权测试' }),
        speak: async () => {},
      },
      {
        ...baseTransport,
        canRealtime: () => true,
        realtime: async () => {
          authAttempts++;
          throw new VoiceRealtimeError('permission_denied', 401);
        },
      },
      { end: () => authSess.close(), lost: () => {}, show: () => {}, refresh: () => {} },
      true,
      undefined,
      undefined,
      { realtimeRetryDelayMs: 20 },
    );
    authSess.feed(signal(1, 0), 16000, 1);
    authSess.feed(signal(12), 16000, 1);
    authSess.feed(signal(25, 0), 16000, 1);
    await new Promise(r => setTimeout(r, 60));
    ck('401/403 鉴权错误绝不触发瞬态重试', authAttempts === 1, `authAttempts=${authAttempts}`);
    authSess.close();

    // (c) AbortError must NOT retry, and cut() during retry backoff cancels retry.
    let abortAttempts = 0;
    const abortSess = new CallSession(
      target,
      {
        current: () => true,
        input: 'mic',
        output: 'speaker',
        canSend: true,
        listen: () => ({ push() {}, cancel() {}, finish: async () => '中止测试' }),
        speak: async () => {},
      },
      {
        ...baseTransport,
        canRealtime: () => true,
        realtime: async () => {
          abortAttempts++;
          const err = new Error('aborted');
          err.name = 'AbortError';
          throw err;
        },
      },
      { end: () => abortSess.close(), lost: () => {}, show: () => {}, refresh: () => {} },
      true,
      undefined,
      undefined,
      { realtimeRetryDelayMs: 20 },
    );
    abortSess.feed(signal(1, 0), 16000, 1);
    abortSess.feed(signal(12), 16000, 1);
    abortSess.feed(signal(25, 0), 16000, 1);
    await new Promise(r => setTimeout(r, 60));
    ck('AbortError 绝不触发瞬态重试', abortAttempts === 1, `abortAttempts=${abortAttempts}`);
    abortSess.close();

    let cutAttempts = 0;
    const cutSess = new CallSession(
      target,
      {
        current: () => true,
        input: 'mic',
        output: 'speaker',
        canSend: true,
        listen: () => ({ push() {}, cancel() {}, finish: async () => '退避期间打断' }),
        speak: async () => {},
      },
      {
        ...baseTransport,
        canRealtime: () => true,
        realtime: async () => {
          cutAttempts++;
          throw new VoiceRealtimeError('network', 0);
        },
      },
      { end: () => cutSess.close(), lost: () => {}, show: () => {}, refresh: () => {} },
      true,
      undefined,
      undefined,
      { realtimeRetryDelayMs: 60 },
    );
    cutSess.feed(signal(1, 0), 16000, 1);
    cutSess.feed(signal(12), 16000, 1);
    cutSess.feed(signal(25, 0), 16000, 1);
    await new Promise(r => setTimeout(r, 15));
    cutSess.cut();
    await new Promise(r => setTimeout(r, 80));
    ck('600ms 退避窗口内用户打断/cut 立即取消重试', cutAttempts === 1, `cutAttempts=${cutAttempts}`);
    cutSess.close();
  }

  console.log('# 3 Doubao StreamingAsrSession active onerror / 8s stall timeout -> Utterance HTTP fallback');
  {
    const creds: VoiceCredentials = { appId: '', accessToken: 'api-key-test-1', endpoint: '' };
    const resp = (text: string | null, seq: number, last = false) =>
      encodeServerResponse(text === null ? {} : { result: { text } }, seq, last);

    // (a) Active streaming WS onerror without onclose fails immediately -> Utterance falls back to HTTP flash.
    let ws1: FakeWs | null = null;
    const timers1 = new FakeTimers();
    let remembered1 = 0;
    let flashCalls1 = 0;
    const u1 = new Utterance({
      route: 'stream',
      loadCreds: async () => creds,
      openSession: (c, cb) => new StreamingAsrSession(c, {
        wsFactory: (url, headers) => (ws1 = new FakeWs(url, headers)),
        onInterim: cb,
        timers: timers1,
        requestId: 'req-err-1',
      }),
      onInterim: () => {},
    });
    u1.start();
    await new Promise(r => setTimeout(r, 0));
    ws1!.open();
    ws1!.recv(resp(null, 1));
    u1.onChunk(new Int16Array(PACKET_SAMPLES + 100).fill(5), 16000, 1);
    // Simulate OS lockscreen network switch firing onerror without immediate onclose.
    ws1!.onerror?.({});
    const out1 = await u1.finish(
      async () => { flashCalls1++; return 'HTTP 回退零丢字'; },
      () => { remembered1++; },
    );
    ck('活跃推流 onerror（无 onclose）立即失败关流并由 Utterance 自动回退 HTTP 识别',
      ws1!.closed && flashCalls1 === 1 && out1.via === 'flash' && out1.text === 'HTTP 回退零丢字' && remembered1 === 0,
      `closed=${ws1!.closed} flash=${flashCalls1} out=${JSON.stringify(out1)} remembered=${remembered1}`);

    // (b) Active streaming WS silent NAT drop (8s stall timeout) fails & falls back without disabling stream.
    let ws2: FakeWs | null = null;
    const timers2 = new FakeTimers();
    let remembered2 = 0;
    let flashCalls2 = 0;
    const u2 = new Utterance({
      route: 'stream',
      loadCreds: async () => creds,
      openSession: (c, cb) => new StreamingAsrSession(c, {
        wsFactory: (url, headers) => (ws2 = new FakeWs(url, headers)),
        onInterim: cb,
        timers: timers2,
        requestId: 'req-stall-1',
      }),
      onInterim: () => {},
    });
    u2.start();
    await new Promise(r => setTimeout(r, 0));
    ws2!.open();
    ws2!.recv(resp(null, 1));
    u2.onChunk(new Int16Array(PACKET_SAMPLES + 100).fill(6), 16000, 1);
    timers2.advance(STREAM_STALL_TIMEOUT_MS - 1);
    const stillOpenBefore = !ws2!.closed;
    timers2.advance(1);
    const out2 = await u2.finish(
      async () => { flashCalls2++; return 'NAT 半开回退识别成功'; },
      () => { remembered2++; },
    );
    ck('活跃推流 8s 无服务端响应自动判 stall_timeout 关流并零丢字回退 HTTP（不永久禁用流式）',
      stillOpenBefore && ws2!.closed && flashCalls2 === 1 && out2.via === 'flash' &&
      out2.text === 'NAT 半开回退识别成功' && out2.failure === 'closed' && out2.upstream === 'stall_timeout' && remembered2 === 0,
      `stillOpenBefore=${stillOpenBefore} closed=${ws2!.closed} out=${JSON.stringify(out2)}`);

    // (c) Server frame arriving before 8s clears stall timer so continuous speech stays streaming.
    let ws3: FakeWs | null = null;
    const timers3 = new FakeTimers();
    const s3 = new StreamingAsrSession(creds, {
      wsFactory: (url, headers) => (ws3 = new FakeWs(url, headers)),
      timers: timers3,
      requestId: 'req-alive-1',
    });
    ws3!.open();
    ws3!.recv(resp(null, 1));
    s3.push(new Int16Array(PACKET_SAMPLES + 100).fill(7));
    timers3.advance(4000);
    ws3!.recv(resp('持续说话', 2));
    timers3.advance(20_000);
    ck('服务端正常回包会清掉 8s 推流看门狗，不误杀正常长句', s3.phase === 'streaming' && !ws3!.closed, `phase=${s3.phase}`);
    s3.cancel();
  }

  console.log('# 4 JS/Tauri wiring & zero-console hygiene contracts');
  {
    const useCallSrc = read('./useAgentCall.ts');
    ck('useAgentCall.ts 已移除退后台强制 pause() 逻辑',
      !/if\s*\(\s*!foreground\s*&&\s*active\.current\s*\)\s*pause\(\)/.test(useCallSrc));
    ck('useAgentCall.ts 仍要求首次 start() 在前台',
      useCallSrc.includes("if (!data || stage !== 'ready' || !foreground || active.current) return;"));
    ck('useAgentCall.ts 向 openNativeCall 传入兼容 4 参 { onInterrupted, alias }',
      useCallSrc.includes('onInterrupted: (paused: boolean)') &&
      useCallSrc.includes('setAudioInterrupted(paused)') &&
      useCallSrc.includes('alias: call.target.alias'));
    ck('useAgentCall.ts 在回前台与 statechange 时自动恢复 suspended/interrupted AudioContext',
      useCallSrc.includes("'interrupted'") &&
      useCallSrc.includes('subscribeChatForeground') &&
      useCallSrc.includes("addEventListener?.('statechange'"));
    ck('useAgentCall.ts 联动 Tauri set_desktop_call_active 命令',
      useCallSrc.includes("invoke('set_desktop_call_active'") &&
      useCallSrc.includes('notifyDesktopCallActive(true, alias)') &&
      useCallSrc.includes('notifyDesktopCallActive(false)'));

    const agentCallSrc = read('./AgentCall.tsx');
    ck('AgentCall.tsx onHidden 绝不挂断通话且 Tauri 桌面壳下不中断屏幕共享/摄像头',
      agentCallSrc.includes('if (isTauriDesktopRuntime()) return;') &&
      agentCallSrc.includes("visionRef.current?.snapshot.activeKind === 'camera'"));

    const libRs = read('../src-tauri/src/lib.rs');
    ck('src-tauri/src/lib.rs 注册 set_desktop_call_active、拦截 main CloseRequested 并接入 macOS caffeinate',
      libRs.includes('fn set_desktop_call_active(') &&
      libRs.includes('set_desktop_call_active,') &&
      libRs.includes('WindowEvent::CloseRequested') &&
      libRs.includes('api.prevent_close()') &&
      libRs.includes('window.hide()') &&
      libRs.includes('/usr/bin/caffeinate') &&
      libRs.includes('"-i", "-w"') &&
      libRs.includes('cleanup_desktop_call_state()'));

    const trayRs = read('../src-tauri/src/tray.rs');
    ck('src-tauri/src/tray.rs 托盘顶部菜单与 tooltip 支持「正在通话 · <alias>（点击返回）」并点击唤回主窗',
      trayRs.includes('正在通话 · {name}（点击返回）') &&
      trayRs.includes('MENU_CALL_ACTIVE') &&
      trayRs.includes('pub(crate) fn set_call_status') &&
      trayRs.includes('focus_main(app)'));

    for (const rel of ['./chat-foreground.ts', './useAgentCall.ts', './AgentCall.tsx', './call-session.ts', './doubao-stream.ts']) {
      const src = read(rel);
      ck(`${rel} 不含 console.* 日志`, !/\bconsole\.(log|info|warn|error|debug)\b/.test(src));
    }
  }

  console.log(`background-call-session: ${p}/${n} checks passed`);
  process.exit(p === n ? 0 : 1);
}

void run();
