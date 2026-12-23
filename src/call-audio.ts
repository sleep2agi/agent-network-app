// One turn at a time. Decisions are based on PCM time, never JS callback timing.
// Retain at most 240 ms of silence before speech. Do not stream an open mic.
import { analyzeAudioFrame } from './speaker-profile';
import { toStreamPcm } from './voice-utterance';

const FRAME = 320; // 20 ms, mono 16 kHz
const PRE_ROLL = 12;
const END_SILENCE = 18; // 360 ms. Fast turn end while preserving brief intra-word pauses.
const CLIPPED_SILENCE = 26; // 520 ms. Safe silence recovery after an overflow latch.
const MAX_FRAMES = 25 * 50;

export type SpeechEvents = {
  begin(): void;
  pcm(samples: Int16Array): void;
  end(): void;
  tooLong(): void;
};

export class CallAudioGate {
  private pending = new Int16Array(0);
  private history: Int16Array[] = [];
  private activity = 0;
  private noise = 60;
  private frames = 0;
  private silence = 0;
  private clipped = false;

  constructor(private readonly events: SpeechEvents) {}

  reset() {
    this.pending = new Int16Array(0);
    this.history = [];
    this.activity = this.frames = this.silence = 0;
    // Playback and mute can reset the input from inside tooLong(). The
    // overflow latch is cleared only by an observed stretch of silence.
  }

  // A fresh physical press is an explicit turn boundary. Never reuse
  // the ambient pre-roll or a learned crowd noise floor for a held turn.
  startHold() {
    this.reset();
    this.clipped = false;
    this.noise = 60;
  }

  finishHold() {
    const active = this.frames > 0;
    this.reset();
    if (active) this.events.end();
    return active;
  }

  feed(pcm: Int16Array, rate: number, channels: number, playing = false, held = false) {
    if (!pcm.length || !Number.isFinite(rate) || rate < 8000 || channels < 1) return;
    const mono = toStreamPcm(pcm, rate, channels);
    const input = new Int16Array(this.pending.length + mono.length);
    input.set(this.pending);
    input.set(mono, this.pending.length);
    let i = 0;
    while (i + FRAME <= input.length) {
      const frame = input.slice(i, i + FRAME);
      i += FRAME;
      if (this.process(frame, playing, held)) return;
    }
    this.pending = input.slice(i);
  }

  private process(frame: Int16Array, playing: boolean, held: boolean): boolean {
    const stats = analyzeAudioFrame(frame);
    const rms = stats.rms;
    const rmsPass = rms >= Math.max(playing ? 1150 : 265, this.noise * (this.frames ? 1.8 : 3.1));
    // Reject <250Hz wind/plosive rumble and flat broadband steady noise on real AC audio.
    const spectralPass = !stats.hasAc || (
      stats.speechBandRatio >= (this.frames ? 0.25 : 0.35) &&
      (this.frames > 0 || stats.spectralFlatness <= 0.62)
    );
    const speaking = rmsPass && spectralPass;
    if (!speaking && !this.frames && !playing) {
      const cap = stats.hasAc && !spectralPass ? 1600 : 850;
      const rate = stats.hasAc && !spectralPass ? 0.12 : 0.05;
      this.noise = Math.min(cap, (1 - rate) * this.noise + rate * rms);
    }
    this.silence = speaking ? 0 : this.silence + 1;
    // Never treat the trailing half of a truncated requirement as an instruction.
    if (this.clipped) {
      if (this.silence >= CLIPPED_SILENCE) {
        this.clipped = false;
        this.reset();
      }
      return false;
    }
    if (!this.frames) {
      this.history.push(frame);
      if (this.history.length > PRE_ROLL) this.history.shift();
      this.activity = Math.max(0, this.activity + (speaking ? 1 : -2));
      if (this.activity < (playing ? 10 : 5)) return false;
      this.frames = this.history.length;
      this.events.begin();
      for (const sample of this.history) this.events.pcm(sample);
      this.history = [];
    } else {
      this.frames++;
      this.events.pcm(frame);
      if (!held && this.silence >= END_SILENCE) {
        this.reset();
        this.events.end();
        return true;
      }
      if (this.frames >= MAX_FRAMES) {
        this.reset();
        this.clipped = true;
        this.events.tooLong();
        return true;
      }
    }
    return false;
  }
}
