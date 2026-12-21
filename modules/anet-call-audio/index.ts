import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import { base64ToBytes } from '../../src/sha256';
import { float32ToInt16 } from '../../src/voice-wav';

interface CallAudio {
  start(id: string): Promise<{ input: string; output: string; unsupported?: boolean }>;
  stop(id: string): Promise<void>;
  addListener(name: 'onCallSamples', listener: (buf: { id: string; pcm: string; rate: number; echoCancellation?: boolean }) => void): { remove(): void };
  addListener(name: 'onCallEnded', listener: (event: { id: string }) => void): { remove(): void };
}

const android = Platform.OS === 'android';
const capture = Platform.OS === 'ios' || android ? requireOptionalNativeModule<CallAudio>('AnetCallAudio') : null;
export const iosCallAvailable = !android && !!capture;
export const androidCallAvailable = android && !!capture;
let nextId = 0;

export function openNativeCall(onData: (samples: Int16Array, rate: number, echoCancellation: boolean) => void, onEnded: () => void) {
  const stream = capture;
  if (!stream) throw Error('call_audio_unavailable');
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
    if (e.id === id && !stopped) onEnded();
  });
  return {
    ready: stream.start(id),
    stop() {
      if (stopped) return;
      stopped = true;
      data.remove();
      ended.remove();
      void stream.stop(id).catch(() => {});
    },
  };
}

// Keep the iOS-only recorder entry point for voice dictation.
export const openIOSCall = openNativeCall;
