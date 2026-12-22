// The transport can finish before a single sample reaches the speaker.
// Completion belongs to the active output generation and its actual buffers.
import { claimAudioPlayback, releaseAudioPlayback } from './attachment-audio-model';
import { base64ToBytes } from './doubao-tts';

const RATE = 24000;
let serial = 0;
export interface SpeakerDriver {
  write(pcm: Int16Array, playing: () => void, played: () => void): void;
  flush(): void;
}

export function callSpeaker(driver: SpeakerDriver, interrupted: () => void) {
  const id = 'anet-call-output-' + ++serial;
  const drains = new Set<() => void>();
  let generation = 0, pending = 0;
  function settle() {
    releaseAudioPlayback(id);
    for (const done of drains) done();
    drains.clear();
  }
  function clear() {
    generation++;
    pending = 0;
    try { driver.flush(); } finally { settle(); }
  }
  return {
    enqueue(pcm: Int16Array, playing: () => void) {
      if (!pcm.length) return;
      if (pending + pcm.length > RATE * 30) throw Error('speaker_full');
      const owner = generation;
      if (!pending) claimAudioPlayback(id, () => { clear(); interrupted(); });
      pending += pcm.length;
      let completed = false;
      try {
        driver.write(pcm, () => {
          if (generation === owner && !completed) playing();
        }, () => {
          if (generation !== owner || completed) return;
          completed = true;
          pending -= pcm.length;
          if (!pending) settle();
        });
      } catch (error) { clear(); throw error; }
    },
    drained: () => pending ? new Promise<void>(resolve => { drains.add(resolve); }) : Promise.resolve(),
    clear,
  };
}

// Use the capture context so a browser can process its own speaker reference.
// Schedule against the audio clock. No timers between chunks and no files.
export function webCallSpeaker(ctx: AudioContext, interrupted: () => void) {
  let next = 0;
  const active = new Set<AudioBufferSourceNode>();
  return callSpeaker({
    write(pcm, playing, played) {
      if (ctx.state !== 'running') throw Error('speaker_unavailable');
      const data = ctx.createBuffer(1, pcm.length, RATE);
      const channel = data.getChannelData(0);
      for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i] / 32768;
      const source = ctx.createBufferSource();
      source.buffer = data;
      source.connect(ctx.destination);
      active.add(source);
      source.onended = () => {
        active.delete(source);
        source.disconnect();
        played();
      };
      const start = Math.max(next, ctx.currentTime + (active.size === 1 ? 0.035 : 0));
      next = start + data.duration;
      source.start(start);
      playing();
    },
    flush() {
      next = 0;
      for (const source of active) {
        source.onended = null;
        try { source.stop(); } catch { /* already ended */ }
        source.disconnect();
      }
      active.clear();
    },
  }, interrupted);
}

// Shared Web AudioContext unlocked on user gesture (call start / listen tap) so
// hands-free VAD MP3 playback bypasses WKWebView / Safari Autoplay blocks.
export const WEB_AUDIO_RESUME_TIMEOUT_MS = 400;
export const WEB_AUDIO_DECODE_TIMEOUT_MS = 3000;
export const MAX_ACTIVE_NATIVE_PLAYERS = 4;

let webSpeechCtx: AudioContext | null = null;
const activeWebBufferSources = new Set<AudioBufferSourceNode>();
// Strong-ref active HTMLAudioElement instances until stop/onended/onerror to prevent GC drops.
export const activeWebAudios = new Set<HTMLAudioElement>();

function getWebAudioContextCtor(): typeof AudioContext | undefined {
  return globalThis.AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
}

function isRunningAudioState(ctx: AudioContext | null | undefined): boolean {
  return !!ctx && (ctx.state as string) === 'running';
}

function closeContextQuietly(ctx: AudioContext | null | undefined): void {
  if (!ctx || typeof ctx.close !== 'function') return;
  try {
    void ctx.close().catch(() => {});
  } catch { /* already closed */ }
}

function raceWithTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.catch(() => fallback),
    new Promise<T>(resolve => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

function rebuildWebSpeechContext(Ctx: typeof AudioContext, stale: AudioContext | null): AudioContext {
  closeContextQuietly(stale);
  const fresh = new Ctx();
  webSpeechCtx = fresh;
  return fresh;
}

async function ensureRunningWebSpeechContext(
  Ctx: typeof AudioContext,
  resumeTimeoutMs = WEB_AUDIO_RESUME_TIMEOUT_MS,
): Promise<AudioContext | null> {
  let ctx = webSpeechCtx;
  if (!ctx || ctx.state === 'closed') {
    ctx = new Ctx();
    webSpeechCtx = ctx;
  }
  if (isRunningAudioState(ctx)) return ctx;

  // Attempt resume synchronously with bounded timeout (handles suspended and WKWebView/WebKit 'interrupted').
  if (typeof ctx.resume === 'function') {
    let resumePromise: Promise<unknown>;
    try { resumePromise = Promise.resolve(ctx.resume()); } catch { resumePromise = Promise.resolve(); }
    await raceWithTimeout(resumePromise.then(() => true), resumeTimeoutMs, false);
  }
  if (isRunningAudioState(ctx)) return ctx;

  // Still not running (stuck in 'interrupted'/'suspended' or resume timed out): close & recreate.
  const fresh = rebuildWebSpeechContext(Ctx, ctx);
  if (!isRunningAudioState(fresh) && typeof fresh.resume === 'function') {
    let resumePromise: Promise<unknown>;
    try { resumePromise = Promise.resolve(fresh.resume()); } catch { resumePromise = Promise.resolve(); }
    await raceWithTimeout(resumePromise.then(() => true), resumeTimeoutMs, false);
  }
  return isRunningAudioState(fresh) ? fresh : null;
}

export function unlockWebSpeechAudio(resumeTimeoutMs = WEB_AUDIO_RESUME_TIMEOUT_MS): void {
  const Ctx = getWebAudioContextCtor();
  if (!Ctx) return;
  try {
    if (!webSpeechCtx || webSpeechCtx.state === 'closed' || (webSpeechCtx.state as string) === 'interrupted') {
      webSpeechCtx = rebuildWebSpeechContext(Ctx, webSpeechCtx);
    }
    const ctx = webSpeechCtx;
    if (!ctx || isRunningAudioState(ctx)) return;
    if (typeof ctx.resume === 'function') {
      // Call ctx.resume() synchronously inside the user gesture stack (Safari / WKWebView requirement).
      const resumePromise = Promise.resolve(ctx.resume());
      void raceWithTimeout(resumePromise.then(() => true), resumeTimeoutMs, false).then(() => {
        if (webSpeechCtx === ctx && !isRunningAudioState(ctx)) {
          const fresh = rebuildWebSpeechContext(Ctx, ctx);
          if (!isRunningAudioState(fresh) && typeof fresh.resume === 'function') {
            void Promise.resolve(fresh.resume()).catch(() => {});
          }
        }
      });
    }
  } catch { /* fallback to HTMLAudioElement */ }
}

export function __resetWebSpeechAudioForTest(): void {
  closeContextQuietly(webSpeechCtx);
  webSpeechCtx = null;
  activeWebBufferSources.clear();
  activeWebAudios.clear();
}

export function __getWebSpeechAudioForTest(): AudioContext | null {
  return webSpeechCtx;
}

export async function playWebAudioMp3(
  data: string,
  signal: AbortSignal,
  finish: (failed: boolean) => void,
  onPlaying?: () => void,
  opts?: { resumeTimeoutMs?: number; decodeTimeoutMs?: number },
): Promise<{ stop: () => void } | null> {
  if (signal.aborted) return null;
  const Ctx = getWebAudioContextCtor();
  if (!Ctx) return null;
  try {
    const ctx = await ensureRunningWebSpeechContext(Ctx, opts?.resumeTimeoutMs ?? WEB_AUDIO_RESUME_TIMEOUT_MS);
    if (signal.aborted || !ctx) return null;
    if (typeof ctx.decodeAudioData !== 'function' || typeof ctx.createBufferSource !== 'function') return null;
    const bytes = base64ToBytes(data);
    const arrayBuf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const decoded = await raceWithTimeout<AudioBuffer | null>(
      Promise.resolve().then(() => ctx.decodeAudioData(arrayBuf)),
      opts?.decodeTimeoutMs ?? WEB_AUDIO_DECODE_TIMEOUT_MS,
      null,
    );
    if (signal.aborted || !decoded) return null;
    const source = ctx.createBufferSource();
    source.buffer = decoded;
    source.connect(ctx.destination);
    activeWebBufferSources.add(source);
    let stopped = false;
    const cleanup = () => {
      signal.removeEventListener('abort', stop);
      activeWebBufferSources.delete(source);
      source.onended = null;
      try { source.disconnect(); } catch { /* already disconnected */ }
    };
    const stop = () => {
      if (stopped) return;
      stopped = true;
      try { source.stop(); } catch { /* already stopped */ }
      cleanup();
    };
    signal.addEventListener('abort', stop, { once: true });
    source.onended = () => {
      if (stopped) return;
      stopped = true;
      cleanup();
      finish(false);
    };
    source.start(0);
    onPlaying?.();
    return { stop };
  } catch {
    return null;
  }
}

export async function playWebHtmlAudio(
  data: string,
  signal: AbortSignal,
  finish: (failed: boolean) => void,
  onPlaying?: () => void,
): Promise<{ stop: () => void } | null> {
  if (signal.aborted) return null;
  const audio = new Audio('data:audio/mpeg;base64,' + data);
  activeWebAudios.add(audio);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    signal.removeEventListener('abort', stop);
    activeWebAudios.delete(audio);
    audio.onplaying = null;
    audio.onended = null;
    audio.onerror = null;
    try { audio.pause(); } catch { /* ignore */ }
    try { audio.removeAttribute('src'); } catch { /* ignore */ }
    try { audio.load(); } catch { /* ignore */ }
  };
  const stop = () => { release(); };
  signal.addEventListener('abort', stop, { once: true });
  audio.onplaying = () => onPlaying?.();
  audio.onended = () => { release(); finish(false); };
  audio.onerror = () => { release(); finish(true); };
  try {
    await audio.play();
    if (signal.aborted) { release(); return null; }
    return { stop };
  } catch (err) {
    release();
    throw err;
  }
}

/**
 * Evict oldest lingering native expo-audio player instances once pool reaches cap
 * so long calls never exhaust Android MediaCodec decoder pools (16-32 instances).
 */
export function enforceNativePlayerPoolLimit(
  pool: Set<object>,
  cleanups: Map<object, () => void>,
  maxActive = MAX_ACTIVE_NATIVE_PLAYERS,
): number {
  let evicted = 0;
  while (pool.size >= maxActive) {
    const oldest = pool.values().next().value;
    if (!oldest) break;
    pool.delete(oldest);
    const cleanup = cleanups.get(oldest);
    cleanups.delete(oldest);
    evicted++;
    if (cleanup) {
      try { cleanup(); } catch { /* ignore eviction error */ }
    }
  }
  return evicted;
}
