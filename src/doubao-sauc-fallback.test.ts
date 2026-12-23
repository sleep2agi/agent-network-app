// ck-style (self-executing; run by scripts/run-tests.mjs).
// #6679: Doubao ASR 1.0 -> 2.0 SAUC streaming auto-fallback & Tauri desktop Rust SAUC fallback.
import { readFileSync } from 'node:fs';
import { AsrError } from './doubao-asr';
import {
  clearDesktopSaucCache,
  clearDoubaoSaucFallbackCaches,
  clearResolvedStreamResource,
  createAutoFallbackStreamSession,
  desktopSaucCacheKey,
  desktopSaucResource,
  parseTauriSaucError,
  resolvedStreamResource,
  transcribeWithDesktopSaucFallback,
  type TauriSaucPayload,
} from './doubao-sauc-fallback';
import { streamFallbackCandidates, type StreamOutcome, type Timers, type WsLike } from './doubao-stream';
import { decodeClientFrame, encodeServerError, encodeServerResponse, PACKET_SAMPLES } from './doubao-stream-protocol';
import type { VoiceCredentials } from './voice-credentials-model';

let p = 0, t = 0;
const ck = (name: string, cond: boolean) => { t++; if (cond) { p++; console.log(`✅ ${name}`); } else console.log(`❌ ${name}`); };

const KEY = 'api-key-SECRET-667900';
const NEW_CREDS: VoiceCredentials = { appId: '', accessToken: KEY, endpoint: '' };
const OLD_CREDS: VoiceCredentials = { appId: 'app-6679', accessToken: 'tok-SECRET-6679', endpoint: '' };

class FakeWs implements WsLike {
  binaryType?: string;
  sent: Uint8Array[] = [];
  closed = false;
  onopen: WsLike['onopen'] = null;
  onmessage: WsLike['onmessage'] = null;
  onerror: WsLike['onerror'] = null;
  onclose: WsLike['onclose'] = null;
  constructor(public url: string, public headers: Record<string, string>) {}
  send(d: ArrayBuffer | Uint8Array) { this.sent.push(d instanceof Uint8Array ? d : new Uint8Array(d)); }
  close() { this.closed = true; }
  open() { this.onopen?.({}); }
  recv(b: Uint8Array) { this.onmessage?.({ data: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }); }
  fail(reason: string) { this.onerror?.({}); this.onclose?.({ code: 1006, reason }); }
  frames() { return this.sent.map(decodeClientFrame); }
}

class FakeTimers implements Timers {
  private n = 0;
  jobs = new Map<number, { fn: () => void; at: number }>();
  now = 0;
  set(fn: () => void, ms: number) { const id = ++this.n; this.jobs.set(id, { fn, at: this.now + ms }); return id; }
  clear(h: unknown) { this.jobs.delete(h as number); }
}

const samples = (n: number, v = 11) => new Int16Array(n).fill(v);
const resp = (text: string | null, seq: number, last = false) =>
  encodeServerResponse(text === null ? {} : { result: { text } }, seq, last);
const within = <T,>(pr: Promise<T>, ms = 1000): Promise<T | 'HUNG'> =>
  Promise.race([pr, new Promise<'HUNG'>(r => setTimeout(() => r('HUNG'), ms))]);
const fin = async (pr: Promise<StreamOutcome>): Promise<StreamOutcome> => {
  const r = await within(pr);
  return r === 'HUNG' ? { ok: false, failure: 'HUNG' as any } : r;
};

// ── 1. streamFallbackCandidates ordering & pinning rules ──
{
  const def = streamFallbackCandidates(NEW_CREDS, null);
  ck('默认未指定资源:1.0 小时版 -> 2.0 小时版 -> 2.0 并发版',
    def.initial === 'volc.bigasr.sauc.duration'
    && def.fallbacks.join(',') === 'volc.seedasr.sauc.duration,volc.seedasr.sauc.concurrent');

  const cached = streamFallbackCandidates(NEW_CREDS, 'volc.seedasr.sauc.duration');
  ck('命中缓存的 2.0 小时版:直接排第一,保留其余候选回退',
    cached.initial === 'volc.seedasr.sauc.duration'
    && cached.fallbacks.join(',') === 'volc.bigasr.sauc.duration,volc.seedasr.sauc.concurrent');

  const pinned = streamFallbackCandidates({ ...NEW_CREDS, streamResourceId: 'volc.bigasr.sauc.concurrent' }, 'volc.seedasr.sauc.duration');
  ck('用户显式指定非默认资源:尊重用户配置,不自动改写/回退',
    pinned.initial === 'volc.bigasr.sauc.concurrent' && pinned.fallbacks.length === 0);
}

// ── 2. Mobile/RN streaming: 1.0 403 -> seamless reconnect to 2.0 duration + audio preserved + cache ──
{
  clearDoubaoSaucFallbackCaches();
  const sockets: FakeWs[] = [];
  const timers = new FakeTimers();
  const interim: string[] = [];

  const session = createAutoFallbackStreamSession(NEW_CREDS, {
    wsFactory: (url, headers) => {
      const ws = new FakeWs(url, headers);
      sockets.push(ws);
      return ws;
    },
    onInterim: x => interim.push(x),
    timers,
    requestId: 'req-fallback-1',
  });

  // Push >200ms of audio while first handshake is still connecting (StreamingAsrSession holds <=PACKET_SAMPLES as tail)
  session.push(samples(PACKET_SAMPLES + 10, 42));
  ck('首次建连使用 1.0 小时版', sockets.length === 1 && sockets[0].headers['X-Api-Resource-Id'] === 'volc.bigasr.sauc.duration');

  // Handshake fails with HTTP 403 -> auto-reconnects to 2.0 duration without failing utterance
  sockets[0].fail('HTTP/1.1 403 Forbidden');
  ck('1.0 403 自动切到 2.0 小时版并重连',
    sockets.length === 2
    && sockets[1].headers['X-Api-Resource-Id'] === 'volc.seedasr.sauc.duration'
    && session.phase === 'connecting');

  sockets[1].open();
  sockets[1].recv(resp(null, 1));
  const afterAck = sockets[1].frames();
  ck('2.0 ack 后重放 403 前排队的音频帧,不丢字',
    session.phase === 'streaming'
    && afterAck.length === 2
    && afterAck[1].kind === 'audio'
    && afterAck[1].pcm.length === PACKET_SAMPLES
    && afterAck[1].pcm[0] === 42);
  ck('2.0 建连成功后记住解析到的资源 ID', resolvedStreamResource() === 'volc.seedasr.sauc.duration');

  const done = session.finish();
  sockets[1].recv(resp('你好豆包二点零', 2, true));
  const outcome = await fin(done);
  ck('终稿正常返回且为 2.0 结果', outcome.ok && outcome.text === '你好豆包二点零');

  // Next utterance should go straight to cached 2.0 duration without hitting 1.0 403
  const sockets2: FakeWs[] = [];
  const s2 = createAutoFallbackStreamSession(NEW_CREDS, {
    wsFactory: (url, headers) => {
      const ws = new FakeWs(url, headers);
      sockets2.push(ws);
      return ws;
    },
    onInterim: () => {},
    timers,
  });
  ck('后续发言直接命中缓存的 2.0 小时版,不再撞 1.0 403',
    sockets2.length === 1 && sockets2[0].headers['X-Api-Resource-Id'] === 'volc.seedasr.sauc.duration');
  s2.cancel();
}

// ── 3. Pre-ack in-band 45000030 triggers fallback to 2.0 concurrent; 401 does NOT retry ──
{
  clearDoubaoSaucFallbackCaches();
  const sockets: FakeWs[] = [];
  const timers = new FakeTimers();
  const session = createAutoFallbackStreamSession(NEW_CREDS, {
    wsFactory: (url, headers) => {
      const ws = new FakeWs(url, headers);
      sockets.push(ws);
      return ws;
    },
    onInterim: () => {},
    timers,
  });
  sockets[0].fail('403'); // 1.0 -> 2.0 duration
  sockets[1].open();
  sockets[1].recv(encodeServerError(45000030, 'requested resource not granted')); // 2.0 duration -> 2.0 concurrent
  ck('2.0 小时版返回帧内 45000030 后继续回退到 2.0 并发版',
    sockets.length === 3 && sockets[2].headers['X-Api-Resource-Id'] === 'volc.seedasr.sauc.concurrent');
  sockets[2].open();
  sockets[2].recv(resp(null, 1));
  const done = session.finish();
  sockets[2].recv(resp('并发版识别成功', 2, true));
  const outcome = await fin(done);
  ck('2.0 并发版识别成功并写入缓存',
    outcome.ok && outcome.text === '并发版识别成功' && resolvedStreamResource() === 'volc.seedasr.sauc.concurrent');
}
{
  clearDoubaoSaucFallbackCaches();
  const sockets: FakeWs[] = [];
  const timers = new FakeTimers();
  const session = createAutoFallbackStreamSession(NEW_CREDS, {
    wsFactory: (url, headers) => {
      const ws = new FakeWs(url, headers);
      sockets.push(ws);
      return ws;
    },
    onInterim: () => {},
    timers,
  });
  const done = session.finish();
  sockets[0].fail('HTTP/1.1 401 Unauthorized');
  const outcome = await fin(done);
  ck('401 鉴权失败不重试其他资源,立即返回 auth_rejected',
    sockets.length === 1 && !outcome.ok && outcome.failure === 'auth_rejected');
}

// ── 4. Desktop flash 403 -> Rust doubao_sauc_transcribe fallback + caching + error mapping ──
{
  clearDoubaoSaucFallbackCaches();
  const wav = new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0]);
  let flashCalls = 0;
  const saucPayloads: TauriSaucPayload[] = [];

  const text1 = await transcribeWithDesktopSaucFallback(NEW_CREDS, wav, {
    isDesktop: true,
    flash: async () => {
      flashCalls++;
      throw new AsrError('not_enabled', '45000030');
    },
    invokeSauc: async payload => {
      saucPayloads.push(payload);
      return { text: '  桌面 2.0 识别成功  ', resourceId: 'volc.seedasr.sauc.duration' };
    },
  });
  ck('桌面端极速版 403 自动回退 Rust SAUC 并返回识别文本',
    text1 === '桌面 2.0 识别成功'
    && flashCalls === 1
    && saucPayloads.length === 1
    && saucPayloads[0].authMode === 'api-key'
    && saucPayloads[0].preferredResourceId === undefined);
  ck('桌面端缓存解析到的 SAUC resourceId',
    desktopSaucResource(desktopSaucCacheKey(NEW_CREDS)) === 'volc.seedasr.sauc.duration');

  // 2nd utterance: goes straight to Rust SAUC with cached resourceId, skipping flash 403
  const text2 = await transcribeWithDesktopSaucFallback(NEW_CREDS, wav, {
    isDesktop: true,
    flash: async () => {
      flashCalls++;
      return 'should not call flash';
    },
    invokeSauc: async payload => {
      saucPayloads.push(payload);
      return { text: '第二句直连', resourceId: 'volc.seedasr.sauc.duration' };
    },
  });
  ck('桌面端后续识别跳过极速版 403,直连缓存的 2.0 SAUC',
    text2 === '第二句直连'
    && flashCalls === 1
    && saucPayloads.length === 2
    && saucPayloads[1].preferredResourceId === 'volc.seedasr.sauc.duration');

  // Credential change clears cache (different key -> different fingerprint)
  let oldFlashCalls = 0;
  const textOld = await transcribeWithDesktopSaucFallback(OLD_CREDS, wav, {
    isDesktop: true,
    flash: async () => {
      oldFlashCalls++;
      return '旧版极速版可用';
    },
    invokeSauc: async () => {
      throw new Error('should not invoke sauc when flash succeeds');
    },
  });
  ck('换凭据不复用旧凭据的 SAUC 缓存', textOld === '旧版极速版可用' && oldFlashCalls === 1);

  // clearStreamUnavailable() clears both caches
  clearDoubaoSaucFallbackCaches();
  ck('clearDoubaoSaucFallbackCaches 同时清空流式与桌面 SAUC 缓存',
    resolvedStreamResource() === null && desktopSaucResource(desktopSaucCacheKey(NEW_CREDS)) === null);

  // Flash 401 does NOT fall back to SAUC
  let saucCalledOn401 = false;
  let caught401: unknown = null;
  try {
    await transcribeWithDesktopSaucFallback(NEW_CREDS, wav, {
      isDesktop: true,
      flash: async () => { throw new AsrError('auth_failed', '401'); },
      invokeSauc: async () => { saucCalledOn401 = true; return { text: '', resourceId: 'volc.seedasr.sauc.duration' }; },
    });
  } catch (e) { caught401 = e; }
  ck('极速版 401 鉴权失败不回退 SAUC', !saucCalledOn401 && caught401 instanceof AsrError && caught401.code === 'auth_failed');

  // Non-desktop (mobile/web) never invokes Tauri SAUC
  let saucCalledOnMobile = false;
  let caughtMobile: unknown = null;
  try {
    await transcribeWithDesktopSaucFallback(NEW_CREDS, wav, {
      isDesktop: false,
      flash: async () => { throw new AsrError('not_enabled', '45000030'); },
      invokeSauc: async () => { saucCalledOnMobile = true; return { text: '', resourceId: 'volc.seedasr.sauc.duration' }; },
    });
  } catch (e) { caughtMobile = e; }
  ck('非桌面端不调用 Tauri SAUC 命令', !saucCalledOnMobile && caughtMobile instanceof AsrError && caughtMobile.code === 'not_enabled');

  // parseTauriSaucError maps structured Rust error codes without leaking arbitrary text
  const e1 = parseTauriSaucError('asr:not_enabled:403');
  const e2 = parseTauriSaucError('asr:auth_failed:401');
  const e3 = parseTauriSaucError('unexpected secret=abc123');
  ck('parseTauriSaucError 映射结构化错误码且不透传未知正文',
    e1.code === 'not_enabled' && e1.upstream === '403'
    && e2.code === 'auth_failed' && e2.upstream === '401'
    && e3.code === 'network' && e3.upstream === undefined);
  ck('desktopSaucCacheKey 不包含明文密钥', !desktopSaucCacheKey(NEW_CREDS).includes(KEY));
  clearDesktopSaucCache();
  clearResolvedStreamResource();
}

// ── 5. Rust wiring & secret-free logging contract ──
{
  const libRs = readFileSync('src-tauri/src/lib.rs', 'utf8');
  const saucRs = readFileSync('src-tauri/src/doubao_sauc.rs', 'utf8');
  const fallbackTs = readFileSync('src/doubao-sauc-fallback.ts', 'utf8');
  const prefsTs = readFileSync('src/voice-prefs.ts', 'utf8');
  ck('src-tauri/src/lib.rs 挂载 mod doubao_sauc 并注册 doubao_sauc_transcribe',
    libRs.includes('mod doubao_sauc;')
    && /generate_handler!\[[\s\S]*doubao_sauc::doubao_sauc_transcribe,/.test(libRs));
  ck('voice-prefs clearStreamUnavailable 联动清空 SAUC 回退缓存',
    prefsTs.includes('clearDoubaoSaucFallbackCaches()'));
  ck('doubao_sauc.rs 与 doubao-sauc-fallback.ts 均不打日志',
    !/(println!|eprintln!|dbg!|log::)/.test(saucRs)
    && !/\bconsole\.(log|info|warn|error|debug)\b/.test(fallbackTs));
}

console.log(`doubao sauc fallback: ${p}/${t} checks passed`);
process.exit(p === t ? 0 : 1);
