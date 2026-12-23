import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../modules/anet-call-audio/android/src/main/${path}`, import.meta.url), 'utf8');
const manifest = read('AndroidManifest.xml');
const service = read('java/expo/modules/anetcallaudio/AnetCallForegroundService.kt');
const audio = read('java/expo/modules/anetcallaudio/AnetCallAudioModule.kt');
for (const permission of ['RECORD_AUDIO', 'MODIFY_AUDIO_SETTINGS', 'BLUETOOTH', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_MICROPHONE', 'FOREGROUND_SERVICE_MEDIA_PLAYBACK', 'WAKE_LOCK', 'ACCESS_WIFI_STATE']) {
  assert.ok(manifest.includes(`android:name="android.permission.${permission}"`), permission);
}
assert.match(manifest, /<service\s+android:name="\.AnetCallForegroundService"[^>]*android:exported="false"[^>]*android:foregroundServiceType="microphone\|mediaPlayback"/);
assert.doesNotMatch(audio, /OnActivityEntersBackground/);
assert.match(audio, /OnDestroy \{ stop\(null\) \}/);
assert.match(audio, /AnetCallForegroundService\.start\(/);
assert.match(audio, /AnetCallForegroundService\.stop\(/);
assert.match(audio, /abandonAudioFocusRequest\(req\)/);
assert.match(service, /wake\?\.acquire\(4 \* 60 \* 60 \* 1000L\)/);
for (const lock of ['wake', 'wifi']) assert.ok(service.includes(`${lock}?.let { if (it.isHeld) it.release() }`));
assert.match(service, /if \(it\.isTaskRunning\(id\)\) it\.finishTask\(id\)/);
assert.doesNotMatch(service, /return START_(?:STICKY|REDELIVER_INTENT)/);
const entry = readFileSync(new URL('../index.ts', import.meta.url), 'utf8');
const output = read('java/expo/modules/anetcallaudio/CallPlayout.kt');
assert.match(entry, /registerHeadlessTask\('AnetVoiceCall'[\s\S]*await audio\.waitForCallEnd\(data\.id\)/);
assert.ok(service.indexOf('startForeground(NOTICE') < service.indexOf('if (lease == null'));
assert.match(service, /if \(promoted === lease\)\s*\{[^}]*stopService/);
assert.match(audio, /if \(call\.paused\)\s*\{\s*sendEvent\("onCallPlayed"[^\n]*\n\s*return@AsyncFunction/);
assert.match(audio, /clear\(ackPending = true\)/);
for (const queue of ['marks', 'chunks']) assert.ok(output.indexOf(`${queue}.forEach { played(it.seq) }`) >= 0 && output.indexOf(`${queue}.forEach { played(it.seq) }`) < output.indexOf(`${queue}.clear()`));
assert.doesNotMatch(audio, /hasWindowFocus/);
const gradle = readFileSync(new URL('../modules/anet-call-audio/android/build.gradle', import.meta.url), 'utf8');
assert.match(gradle, /^\s*implementation 'com\.facebook\.react:react-android'$/m);
assert.match(gradle, /^\s*implementation 'androidx\.core:core-ktx:1\.17\.0'$/m);
assert.match(audio, /ActivityManager\.getMyMemoryState\(it\)/);
assert.match(audio, /proc\.importance <= ActivityManager\.RunningAppProcessInfo\.IMPORTANCE_VISIBLE/);
assert.doesNotMatch(audio, /androidx\.lifecycle/);
assert.match(audio, /setWillPauseWhenDucked\(false\)/);
assert.doesNotMatch(audio, /AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK\s*->\s*true/);
