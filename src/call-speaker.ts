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
let webSpeechCtx: AudioContext | null = null;

export function unlockWebSpeechAudio(): void {
  const Ctx = globalThis.AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return;
  try {
    if (!webSpeechCtx || webSpeechCtx.state === 'closed') webSpeechCtx = new Ctx();
    if (webSpeechCtx.state === 'suspended') void webSpeechCtx.resume().catch(() => {});
  } catch { /* fallback to HTMLAudioElement */ }
}

export function __resetWebSpeechAudioForTest(): void {
  if (webSpeechCtx && typeof webSpeechCtx.close === 'function') {
    void webSpeechCtx.close().catch(() => {});
  }
  webSpeechCtx = null;
}

export async function playWebAudioMp3(
  data: string,
  signal: AbortSignal,
  finish: (failed: boolean) => void,
  onPlaying?: () => void,
): Promise<{ stop: () => void } | null> {
  if (signal.aborted) return null;
  const Ctx = globalThis.AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  try {
    if (!webSpeechCtx || webSpeechCtx.state === 'closed') webSpeechCtx = new Ctx();
    const ctx = webSpeechCtx;
    if (typeof ctx.decodeAudioData !== 'function' || typeof ctx.createBufferSource !== 'function') return null;
    if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
    if (signal.aborted || ctx.state !== 'running') return null;
    const bytes = base64ToBytes(data);
    const arrayBuf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const decoded = await ctx.decodeAudioData(arrayBuf);
    if (signal.aborted) return null;
    const source = ctx.createBufferSource();
    source.buffer = decoded;
    source.connect(ctx.destination);
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      source.onended = null;
      try { source.stop(); } catch { /* already stopped */ }
      try { source.disconnect(); } catch { /* already disconnected */ }
    };
    signal.addEventListener('abort', stop, { once: true });
    source.onended = () => {
      if (stopped) return;
      stopped = true;
      try { source.disconnect(); } catch { /* ignore */ }
      finish(false);
    };
    source.start(0);
    onPlaying?.();
    return { stop };
  } catch {
    return null;
  }
}
