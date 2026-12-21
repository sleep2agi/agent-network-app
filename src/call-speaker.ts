// The transport can finish before a single sample reaches the speaker.
// Completion belongs to the active output generation and its actual buffers.
import { claimAudioPlayback, releaseAudioPlayback } from './attachment-audio-model';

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
