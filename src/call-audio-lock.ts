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

/** Test-only reset for clean unit test isolation. */
export function __resetCallAudioLockForTest(): void {
  activeCallAudioLocks = 0;
}
