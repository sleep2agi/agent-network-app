// #6658 (parent #6656 PR2) — iOS background audio session, interruption/route recovery,
// openNativeCall onCallInterrupted wiring, SpeechPlayback background mode, and app.json permissions.

import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { mock } from 'bun:test';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

// 1) app.json: dual-platform background audio & Android 14+ FGS permissions.
{
  const appJson = JSON.parse(read('../app.json')) as {
    expo: {
      ios?: { infoPlist?: { UIBackgroundModes?: string[] } };
      android?: { permissions?: string[] };
      plugins?: unknown[];
    };
  };
  const audioPlugin = (appJson.expo.plugins ?? []).find(
    pl => Array.isArray(pl) && pl[0] === 'expo-audio',
  ) as [string, Record<string, unknown>] | undefined;
  assert.ok(audioPlugin, 'app.json includes expo-audio plugin');
  assert.equal(audioPlugin[1].enableBackgroundRecording, true, 'expo-audio enables background recording');
  assert.equal(audioPlugin[1].enableBackgroundPlayback, true, 'expo-audio enables background playback');

  const bgModes = appJson.expo.ios?.infoPlist?.UIBackgroundModes ?? [];
  assert.ok(bgModes.includes('audio'), 'expo.ios.infoPlist explicitly declares UIBackgroundModes: ["audio"]');

  const perms = new Set(appJson.expo.android?.permissions ?? []);
  for (const required of [
    'android.permission.FOREGROUND_SERVICE',
    'android.permission.FOREGROUND_SERVICE_MICROPHONE',
    'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
    'android.permission.WAKE_LOCK',
  ]) {
    assert.ok(perms.has(required), `expo.android.permissions includes ${required}`);
  }
}

// 2) AnetCallAudioModule.swift: no background self-destruct, keeps OnDestroy, forwards onCallInterrupted.
{
  const modSwift = read('../modules/anet-call-audio/ios/AnetCallAudioModule.swift');
  assert.ok(
    !modSwift.includes('OnAppEntersBackground'),
    'AnetCallAudioModule.swift removes OnAppEntersBackground so background/lock-screen calls survive',
  );
  assert.ok(
    /OnDestroy\s*\{[\s\S]*self\.capture\.close\(\)/.test(modSwift),
    'AnetCallAudioModule.swift retains OnDestroy cleanup',
  );
  assert.ok(
    /Events\([^)]*"onCallInterrupted"[^)]*\)/.test(modSwift),
    'AnetCallAudioModule.swift registers onCallInterrupted event',
  );
  assert.ok(
    modSwift.includes('self.capture.onInterrupted') &&
      modSwift.includes('self?.sendEvent("onCallInterrupted", ["id": id, "paused": paused])'),
    'AnetCallAudioModule.swift forwards capture.onInterrupted to JS',
  );
  assert.ok(!/\b(print|NSLog|os_log)\s*\(/.test(modSwift), 'AnetCallAudioModule.swift has no debug logging');
}

// 3) CallCapture.swift: .playAndRecord + Bluetooth HFP/A2DP, interruption recovery & route-change resilience.
{
  const swift = read('../modules/anet-call-audio/ios/CallCapture.swift');
  assert.ok(
    swift.includes('setCategory(.playAndRecord, mode: .voiceChat, options: options)') &&
      swift.includes('.defaultToSpeaker') &&
      swift.includes('.allowBluetoothA2DP') &&
      swift.includes('.allowBluetoothHFP') &&
      swift.includes('.allowBluetooth'),
    'CallCapture.swift configures .playAndRecord + .voiceChat + speaker/Bluetooth HFP & A2DP',
  );

  // Interruption handler: .began pauses & notifies without killing call; .ended recovers with retries.
  const intStart = swift.indexOf('private func handleInterruption(');
  const intEnd = swift.indexOf('private func resumeAfterInterruption(');
  assert.ok(intStart > 0 && intEnd > intStart, 'CallCapture.swift defines handleInterruption + resumeAfterInterruption');
  const intBody = swift.slice(intStart, intEnd);
  assert.ok(
    intBody.includes('AVAudioSession.InterruptionType.began.rawValue') &&
      intBody.includes('interrupted = true') &&
      intBody.includes('speaker?.pause()') &&
      intBody.includes('onInterrupted?(id, true)') &&
      !intBody.includes('end()'),
    'handleInterruption .began pauses playback and emits onInterrupted(id, true) without calling end()',
  );
  assert.ok(
    intBody.includes('AVAudioSession.InterruptionType.ended.rawValue') &&
      intBody.includes('resumeAfterInterruption('),
    'handleInterruption .ended triggers recovery via resumeAfterInterruption',
  );

  const resumeEnd = swift.indexOf('private func handleRouteChange(');
  assert.ok(resumeEnd > intEnd);
  const resumeBody = swift.slice(intEnd, resumeEnd);
  assert.ok(
    resumeBody.includes('try session.setActive(true)') &&
      resumeBody.includes('preferSpeakerIfNoExternalRoute(session)') &&
      resumeBody.includes('try graph.start()') &&
      resumeBody.includes('interrupted = false') &&
      resumeBody.includes('onInterrupted?(id, false)'),
    'resumeAfterInterruption reactivates session, restores route & engine, and emits onInterrupted(id, false)',
  );

  // Route change handler: device attach/detach updates routing & restarts engine instead of calling end().
  const startIdx = swift.indexOf('func start(_ id: String');
  assert.ok(startIdx > resumeEnd);
  const routeBody = swift.slice(resumeEnd, startIdx);
  assert.ok(
    routeBody.includes('AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue') &&
      routeBody.includes('AVAudioSession.RouteChangeReason.newDeviceAvailable.rawValue') &&
      routeBody.includes('self.preferSpeakerIfNoExternalRoute(session)') &&
      routeBody.includes('graph.start()') &&
      !routeBody.includes('end()'),
    'handleRouteChange switches routes and restarts engine without calling end()',
  );
  assert.ok(
    swift.includes('.AVAudioEngineConfigurationChange'),
    'CallCapture.swift observes AVAudioEngineConfigurationChange for hardware sample-rate switches (e.g. AirPods HFP)',
  );
  assert.ok(!/\b(print|NSLog|os_log)\s*\(/.test(swift), 'CallCapture.swift has no debug logging');
}

// 4) SpeechPlayback.tsx: native shouldPlayInBackground + Web/Desktop visibilitychange auto-resume + zero console.*.
{
  const playbackSrc = read('./SpeechPlayback.tsx');
  assert.ok(
    (playbackSrc.match(/shouldPlayInBackground:\s*true/g)?.length ?? 0) >= 2 &&
      (playbackSrc.match(/playsInSilentMode:\s*true/g)?.length ?? 0) >= 2,
    'SpeechPlayback.tsx configures playsInSilentMode: true and shouldPlayInBackground: true',
  );
  assert.ok(
    playbackSrc.includes("addEventListener('visibilitychange'") &&
      playbackSrc.includes('unlockWebSpeechAudio()'),
    'SpeechPlayback.tsx auto-resumes suspended Web/Desktop webSpeechCtx on background visibility change',
  );
  assert.ok(!/\bconsole\.(log|info|warn|error|debug)\b/.test(playbackSrc), 'SpeechPlayback.tsx has no console.*');
}

// 5) modules/anet-call-audio/index.ts: backward-compatible 3-arg & 4-arg openNativeCall + onCallInterrupted lifecycle.
{
  const indexSrc = read('../modules/anet-call-audio/index.ts');
  assert.ok(!/\bconsole\.(log|info|warn|error|debug)\b/.test(indexSrc), 'modules/anet-call-audio/index.ts has no console.*');

  type AnyListener = (event: Record<string, unknown>) => void;
  const listeners = new Map<string, AnyListener>();
  let activeId = '';
  let rejectInterruptedListener = false;

  const nativeMock = {
    addListener(name: string, fn: AnyListener) {
      if (name === 'onCallInterrupted' && rejectInterruptedListener) {
        throw new Error('unsupported_event');
      }
      listeners.set(name, fn);
      return { remove: () => listeners.delete(name) };
    },
    async start(id: string) { activeId = id; return { input: 'iPhone Mic', output: 'Speaker' }; },
    async startRealtime(id: string) { activeId = id; return { input: 'iPhone Mic', output: 'AirPods' }; },
    async playPcm() {},
    async clearPcm() {},
    async stop() {},
  };

  mock.module('react-native', () => ({ Platform: { OS: 'ios' } }));
  mock.module('expo', () => ({
    requireOptionalNativeModule: (name: string) => (name === 'AnetCallAudio' ? nativeMock : null),
  }));

  const { openNativeCall, iosCallAvailable } = await import('../modules/anet-call-audio');
  assert.equal(iosCallAvailable, true);

  // 4-arg call with onInterrupted + alias.
  const interruptedEvents: boolean[] = [];
  let endedCount = 0;
  const call1 = openNativeCall(
    () => {},
    () => { endedCount++; },
    true,
    { onInterrupted: paused => interruptedEvents.push(paused), alias: '通信鸽' },
  );
  assert.equal((await call1.ready).output, 'AirPods');
  const fireInterrupted = listeners.get('onCallInterrupted');
  assert.ok(fireInterrupted, 'openNativeCall subscribes to onCallInterrupted');

  // Foreign id ignored; matching id forwards true then false without ending the call.
  fireInterrupted({ id: 'other-call', paused: true });
  fireInterrupted({ id: activeId, paused: true });
  fireInterrupted({ id: activeId, paused: false });
  assert.deepEqual(interruptedEvents, [true, false]);
  assert.equal(endedCount, 0);

  // After stop(), listener is removed and late events are ignored.
  call1.stop();
  assert.equal(listeners.size, 0, 'stop() removes all listeners including onCallInterrupted');
  fireInterrupted({ id: activeId, paused: true });
  assert.deepEqual(interruptedEvents, [true, false]);

  // 3-arg legacy call still works when native module rejects unknown onCallInterrupted event.
  rejectInterruptedListener = true;
  const call2 = openNativeCall(() => {}, () => { endedCount++; }, false);
  assert.equal((await call2.ready).input, 'iPhone Mic');
  assert.equal(listeners.has('onCallInterrupted'), false);
  call2.stop();
  assert.equal(listeners.size, 0);
}

console.log('PASS #6658: iOS background audio session, interruption/route recovery, onCallInterrupted wiring, SpeechPlayback & app.json permissions');
