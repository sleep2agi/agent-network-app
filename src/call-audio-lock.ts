// Zero-dependency audio-session mutex shared between live voice calls and
// hold-to-talk dictation so late async recorder teardowns never overwrite an
// active call's `.playAndRecord` + `.speaker` audio route.

let activeCallAudioLocks = 0;

export function acquireCallAudioLock(): () => void {
  activeCallAudioLocks++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeCallAudioLocks = Math.max(0, activeCallAudioLocks - 1);
  };
}

export function isCallAudioLocked(): boolean {
  return activeCallAudioLocks > 0;
}

// The native Android recorder already acquired AUDIOFOCUS_GAIN. A second,
// transient focus request from Expo playback can pause that same microphone.
let androidFocus: AbortSignal | undefined;
export function bindAndroidCallFocus(signal: AbortSignal) {
  if (signal.aborted) return;
  androidFocus = signal;
  signal.addEventListener('abort', () => {
    if (androidFocus === signal) androidFocus = undefined;
  }, { once: true });
}

export function androidCallPlaybackMode() {
  return androidFocus ? 'mixWithOthers' : 'doNotMix';
}

/** Test-only reset for clean unit test isolation. */
export function __resetCallAudioLockForTest(): void {
  activeCallAudioLocks = 0;
  androidFocus = undefined;
}
