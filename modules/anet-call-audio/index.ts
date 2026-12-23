import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import { base64ToBytes } from '../../src/sha256';
import { callSpeaker } from '../../src/call-speaker';
import { bytesToBase64, float32ToInt16 } from '../../src/voice-wav';

export interface OpenNativeCallOptions {
  onHangup?: () => void;
  onInterrupted?: (paused: boolean) => void;
  alias?: string;
}

interface CallAudio {
  start(id: string): Promise<{ input: string; output: string; unsupported?: boolean; background?: 'ready' | 'notice' }>;
  startRealtime(id: string): ReturnType<CallAudio['start']>;
  playPcm(id: string, seq: number, pcm: string): Promise<void>;
  clearPcm(id: string): Promise<void>;
  stop(id: string): Promise<void>;
  addListener(name: 'onCallPlayed', listener: (event: { id: string; seq: number }) => void): { remove(): void };
  addListener(name: 'onCallSamples', listener: (buf: { id: string; pcm: string; rate: number; echoCancellation?: boolean }) => void): { remove(): void };
  addListener(name: 'onCallEnded', listener: (event: { id: string; hangup?: boolean }) => void): { remove(): void };
  addListener(name: 'onCallInterrupted', listener: (event: { id: string; paused?: boolean }) => void): { remove(): void };
}

const android = Platform.OS === 'android';
const capture = Platform.OS === 'ios' || android ? requireOptionalNativeModule<CallAudio>('AnetCallAudio') : null;
export const iosCallAvailable = !android && !!capture;
export const androidCallAvailable = android && !!capture;
export const nativeCallPlaybackAvailable = typeof capture?.startRealtime === 'function' &&
  typeof capture?.playPcm === 'function' && typeof capture?.clearPcm === 'function';
let nextId = 0;

export function openNativeCall(
  onData: (samples: Int16Array, rate: number, echoCancellation: boolean) => void,
  onEnded: () => void,
  realtime = false,
  options?: OpenNativeCallOptions,
) {
  const stream = capture;
  if (!stream || (realtime && !nativeCallPlaybackAvailable)) throw Error('call_audio_unavailable');
  const id = String(++nextId);
  let stopped = false;
  const data = stream.addListener('onCallSamples', buf => {
    if (buf.id !== id || stopped) return;
    const bytes = base64ToBytes(buf.pcm);
    const pcm = android ? new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2)
      : float32ToInt16(new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4));
    onData(pcm, buf.rate, buf.echoCancellation === true);
  });
  const ended = stream.addListener('onCallEnded', e => {
    if (e.id !== id || stopped) return;
    if (e.hangup && options?.onHangup) options.onHangup();
    else onEnded();
  });
  let interruptedSub: { remove(): void } | null = null;
  if (typeof stream.addListener === 'function') {
    try {
      interruptedSub = stream.addListener('onCallInterrupted', e => {
        if (e.id === id && !stopped) options?.onInterrupted?.(Boolean(e.paused));
      });
    } catch {
      interruptedSub = null;
    }
  }
  let nextSeq = 0;
  const queued = new Map<number, () => void>();
  const played = realtime ? stream.addListener('onCallPlayed', event => {
    if (event.id !== id || stopped) return;
    const finish = queued.get(event.seq);
    queued.delete(event.seq);
    finish?.();
  }) : null;
  const speaker = realtime ? callSpeaker({
    write(pcm, playing, complete) {
      if (stopped) throw Error('call_ended');
      const seq = ++nextSeq;
      queued.set(seq, complete);
      const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
      void stream.playPcm(id, seq, bytesToBase64(bytes)).then(() => {
        if (!stopped && queued.has(seq)) playing();
      }, () => { if (!stopped && queued.has(seq)) onEnded(); });
    },
    flush() {
      queued.clear();
      if (!stopped) void stream.clearPcm(id).catch(() => { if (!stopped) onEnded(); });
    },
  }, onEnded) : undefined;
  return {
    speaker,
    ready: realtime ? stream.startRealtime(id) : stream.start(id),
    stop() {
      if (stopped) return;
      stopped = true;
      speaker?.clear();
      played?.remove();
      interruptedSub?.remove();
      interruptedSub = null;
      data.remove();
      ended.remove();
      void stream.stop(id).catch(() => {});
    },
  };
}

// Keep the iOS-only recorder entry point for voice dictation.
export const openIOSCall = openNativeCall;
