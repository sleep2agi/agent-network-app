import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import { base64ToBytes } from '../../src/sha256';
import { float32ToInt16 } from '../../src/voice-wav';

interface CallAudio {
  start(id: string): Promise<{ input: string; output: string }>;
  stop(id: string): Promise<void>;
  addListener(name: 'onCallSamples', listener: (buf: { id: string; pcm: string; rate: number; echoCancellation?: boolean }) => void): { remove(): void };
  addListener(name: 'onCallEnded', listener: (event: { id: string }) => void): { remove(): void };
}

const capture = Platform.OS === 'ios' ? requireOptionalNativeModule<CallAudio>('AnetCallAudio') : null;
export const iosCallAvailable = !!capture;
let nextId = 0;

export function openIOSCall(onData: (samples: Int16Array, rate: number, echoCancellation: boolean) => void, onEnded: () => void) {
  const stream = capture;
  if (!stream) throw Error('call_audio_unavailable');
  const id = String(++nextId);
  let stopped = false;
  const data = stream.addListener('onCallSamples', buf => {
    if (buf.id !== id || stopped) return;
    const bytes = base64ToBytes(buf.pcm);
    onData(float32ToInt16(new Float32Array(bytes.buffer)), buf.rate, buf.echoCancellation === true);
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
