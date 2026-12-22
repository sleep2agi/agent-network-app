// #6652 (parent #6649 PR3) — SentenceTtsQueue prefetch watchdog, call-audio-lock mutex,
// ordered call release & iOS CallCapture speaker-route restoration guards.
import { readFileSync } from 'node:fs';
import { __resetCallAudioLockForTest, acquireCallAudioLock, isCallAudioLocked } from './call-audio-lock';
import { SentenceTtsQueue, type PlayableClip, type SentenceTtsDriver } from './sentence-tts-queue';

let p = 0, n = 0;
const ck = (name: string, ok: boolean, extra = '') => {
  n++;
  if (ok) { p++; console.log(`  ✓ ${name}`); }
  else console.log(`  ✗ ${name}${extra ? ` (${extra})` : ''}`);
};
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');

async function run() {
  console.log('# 1 SentenceTtsQueue prefetch watchdog falls back to live speak without stalling queue');
  {
    const spoken: string[] = [];
    const clipped: string[] = [];
    const events: string[] = [];
    let prefetchAborted = 0;

    const driver: SentenceTtsDriver = {
      async prefetch(text, signal): Promise<PlayableClip | null> {
        if (text === 'S0') {
          return new Promise<PlayableClip | null>(() => {
            signal.addEventListener('abort', () => { prefetchAborted++; }, { once: true });
          });
        }
        return { audio: `clip:${text}` };
      },
      async playClip(clip, _signal, playing) {
        playing();
        clipped.push(clip.audio);
      },
      async speak(text, _signal, playing) {
        playing();
        spoken.push(text);
      },
    };

    const q = new SentenceTtsQueue(driver, {
      onBuffering: () => events.push('buffering'),
      onSpeakingStart: () => events.push('speaking'),
      onIdle: () => events.push('idle'),
      onError: () => events.push('error'),
    }, { maxPrefetch: 2, prefetchTimeoutMs: 45 });

    const t0 = Date.now();
    q.enqueue('S0', 0);
    q.enqueue('S1', 1);
    await q.whenIdle();
    const elapsed = Date.now() - t0;

    ck('慢预取超时自动 abort prefetchCtrl 并回退 driver.speak', prefetchAborted === 1 && JSON.stringify(spoken) === JSON.stringify(['S0']), `aborted=${prefetchAborted}, spoken=${JSON.stringify(spoken)}`);
    ck('后续分句 S1 正常通过 playClip 出队不被卡死', JSON.stringify(clipped) === JSON.stringify(['clip:S1']), JSON.stringify(clipped));
    ck('队列结束后 active/pending 归零并触发 onIdle 且耗时有界', !q.isActive && q.pendingCount === 0 && events.includes('speaking') && events.at(-1) === 'idle' && elapsed < 500, `elapsed=${elapsed}ms events=${events.join(',')}`);
  }

  console.log('# 2 SentenceTtsQueue abort during hung prefetch unblocks immediately and accepts next turn');
  {
    let aborted = 0;
    const spoken: string[] = [];
    let allowClip = false;
    const driver: SentenceTtsDriver = {
      async prefetch(text, signal) {
        if (!allowClip) {
          return new Promise<PlayableClip | null>(() => {
            signal.addEventListener('abort', () => { aborted++; }, { once: true });
          });
        }
        return { audio: `clip:${text}` };
      },
      async playClip(clip, _signal, playing) { playing(); spoken.push(clip.audio); },
      async speak(text, _signal, playing) { playing(); spoken.push(`speak:${text}`); },
    };

    const q = new SentenceTtsQueue(driver, {}, { maxPrefetch: 2, prefetchTimeoutMs: 6000 });
    q.enqueue('HUNG', 0);
    await new Promise(r => setTimeout(r, 15));
    q.abort();
    ck('abort() 立即中止挂起预取并归零 isActive', aborted >= 1 && !q.isActive && q.pendingCount === 0, `aborted=${aborted}`);

    allowClip = true;
    q.enqueue('NEXT', 0);
    await q.whenIdle();
    ck('abort() 后下一轮入队播报恢复正常', JSON.stringify(spoken) === JSON.stringify(['clip:NEXT']) && !q.isActive, JSON.stringify(spoken));
  }

  console.log('# 3 Single sentence speak error does not wedge queue or block subsequent sentences');
  {
    const played: string[] = [];
    let errors = 0;
    const q = new SentenceTtsQueue({
      async speak(text, _signal, playing) {
        if (text === 'BAD') throw new Error('decoder failed');
        playing();
        played.push(text);
      },
    }, { onError: () => { errors++; } });

    q.enqueue('BAD', 0);
    q.enqueue('GOOD', 1);
    await q.whenIdle();
    ck('单句异常触发 onError 但不阻塞后续分句 GOOD 且状态归零', errors === 1 && JSON.stringify(played) === JSON.stringify(['GOOD']) && !q.isActive);
  }

  console.log('# 4 call-audio-lock mutex semantics & ordered teardown / route restoration wiring');
  {
    __resetCallAudioLockForTest();
    ck('初始未加锁', !isCallAudioLocked());
    const rel1 = acquireCallAudioLock();
    ck('acquireCallAudioLock 后 isCallAudioLocked === true', isCallAudioLocked());
    const rel2 = acquireCallAudioLock();
    rel1();
    rel1(); // idempotent double release
    ck('重复释放同一句柄不破坏外层嵌套锁', isCallAudioLocked());
    rel2();
    ck('全部句柄释放后 isCallAudioLocked === false', !isCallAudioLocked());

    const useCallSrc = read('./useAgentCall.ts');
    const releaseMatch = useCallSrc.match(/function release\(call: Connection\)\s*\{([\s\S]*?)\}/);
    const releaseBody = releaseMatch?.[1] ?? '';
    const idxStopPlayback = releaseBody.indexOf('stopAllAudioPlayback()');
    const idxCloseSession = releaseBody.indexOf('call.session?.close()');
    const idxAbortAudio = releaseBody.indexOf('call.audio.abort()');
    const idxUnlock = releaseBody.indexOf('call.unlock()');
    ck('useAgentCall release() 严格按序: stopAllAudioPlayback -> session.close -> audio.abort -> unlock',
      idxStopPlayback >= 0 && idxCloseSession > idxStopPlayback && idxAbortAudio > idxCloseSession && idxUnlock > idxAbortAudio);
    ck('useAgentCall acquireCall() 持有 callAudioLock', useCallSrc.includes('acquireCallAudioLock()'));

    const recSrc = read('./useVoiceRecorder.ts');
    const guardedCalls = recSrc.match(/!isCallAudioLocked\(\)/g)?.length ?? 0;
    ck('useVoiceRecorder.ts 在两处 iOS allowsRecording:false 均受 !isCallAudioLocked() 保护',
      guardedCalls >= 2 && !/if\s*\([^)]*Platform\.OS === 'ios'\)\s*void setAudioModeAsync\(\{\s*allowsRecording:\s*false\s*\}\)/.test(recSrc),
      `guardedCalls=${guardedCalls}`);

    const swiftSrc = read('../modules/anet-call-audio/ios/CallCapture.swift');
    ck('CallCapture.swift routeChangeNotification 对 categoryChange/override 重申扬声器外放且防重入循环',
      swiftSrc.includes('AVAudioSession.RouteChangeReason.categoryChange.rawValue') &&
      swiftSrc.includes('AVAudioSession.RouteChangeReason.override.rawValue') &&
      swiftSrc.includes('self.preferSpeakerIfNoExternalRoute(session)') &&
      swiftSrc.includes('.builtInSpeaker') &&
      swiftSrc.includes('AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue'));

    for (const rel of ['./call-audio-lock.ts', './sentence-tts-queue.ts', './call-session.ts', './useAgentCall.ts', './useVoiceRecorder.ts']) {
      const src = read(rel);
      ck(`${rel} 不含 console.* 日志`, !/\bconsole\.(log|info|warn|error|debug)\b/.test(src));
    }
  }

  console.log(`sentence-tts-watchdog: ${p}/${n} checks passed`);
  process.exit(p === n ? 0 : 1);
}

void run();
