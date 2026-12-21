// 分句并发预取 TTS 播放流水线单测（ANet #6565）：
// 证明第 0 句播报期间第 1/2 句后台并发预取、总耗时显著小于串行之和、顺序严格 0->1->2、
// 以及毫秒级 Barge-in abort() 立即中止播放与在途预取请求。
import { readFileSync } from 'node:fs';
import { SentenceTtsQueue, type PlayableClip, type SentenceTtsDriver } from './sentence-tts-queue';

let p = 0, n = 0;
const ck = (name: string, ok: boolean, extra = '') => {
  n++;
  if (ok) { p++; console.log(`  ✓ ${name}`); }
  else console.log(`  ✗ ${name}${extra ? ` (${extra})` : ''}`);
};
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');

const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) { reject(Error('aborted')); return; }
  const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
  const onAbort = () => { clearTimeout(t); reject(Error('aborted')); };
  signal?.addEventListener('abort', onAbort, { once: true });
});

async function run() {
  console.log('# 1 并发预取时序证明：总耗时显著小于串行之和，播放顺序严格 0→1→2，句间零卡顿');
  {
    const PREFETCH_MS = 100;
    const PLAY_MS = 100;
    const events: string[] = [];
    const playOrder: string[] = [];
    const sentenceStarts: number[] = [];
    let prefetchStartedDuringPlay0 = 0;
    let playing0 = false;
    let end0At = 0;
    let start1At = 0;
    let activePrefetches = 0;
    let peakPrefetches = 0;

    const driver: SentenceTtsDriver = {
      async prefetch(text, signal): Promise<PlayableClip> {
        activePrefetches++;
        peakPrefetches = Math.max(peakPrefetches, activePrefetches);
        if (playing0 && (text === 'S1' || text === 'S2')) prefetchStartedDuringPlay0++;
        try {
          await wait(PREFETCH_MS, signal);
          return { audio: `mp3:${text}` };
        } finally {
          activePrefetches--;
        }
      },
      async playClip(clip, signal, playing) {
        const tag = clip.audio.replace('mp3:', '');
        if (tag === 'S0') playing0 = true;
        if (tag === 'S1') start1At = Date.now();
        playing();
        playOrder.push(tag);
        await wait(PLAY_MS, signal);
        if (tag === 'S0') { playing0 = false; end0At = Date.now(); }
      },
      async speak() { throw Error('should not hit fallback speak'); },
    };

    const q = new SentenceTtsQueue(driver, {
      onBuffering: () => events.push('buffering'),
      onSpeakingStart: () => events.push('speaking'),
      onSentenceStart: idx => sentenceStarts.push(idx),
      onIdle: () => events.push('idle'),
    }, { maxPrefetch: 2 });

    const t0 = Date.now();
    q.enqueue('S0', 0);
    // 模拟 SSE 流式在首句开播前后陆续推入第 1、2 句
    setTimeout(() => { q.enqueue('S1', 1); q.enqueue('S2', 2); }, 110);
    await q.whenIdle();
    const elapsed = Date.now() - t0;
    const serialTotal = 3 * (PREFETCH_MS + PLAY_MS); // 600ms

    ck(`并发预取总耗时(${elapsed}ms) 显著小于串行总和(${serialTotal}ms)`, elapsed < serialTotal - 100, `${elapsed}ms vs ${serialTotal}ms`);
    ck('第 0 句播放期间后台并发启动第 1、2 句预取且并发上限 <= 2', prefetchStartedDuringPlay0 === 2 && peakPrefetches <= 2, `during0=${prefetchStartedDuringPlay0}, peak=${peakPrefetches}`);
    ck('严格按 0→1→2 顺序播放，句间衔接 < 60ms（远低于单句预取 100ms）',
      JSON.stringify(playOrder) === JSON.stringify(['S0', 'S1', 'S2']) &&
      JSON.stringify(sentenceStarts) === JSON.stringify([0, 1, 2]) &&
      Math.max(0, start1At - end0At) < 60,
      `gap=${start1At - end0At}ms`);
    ck('生命周期精确：buffering → speaking(仅一次) → idle',
      JSON.stringify(events) === JSON.stringify(['buffering', 'speaking', 'idle']),
      events.join(' -> '));
  }

  console.log('# 2 毫秒级 Barge-in abort()：立即切断播放 + 取消在途预取 + 清空队列');
  {
    let play0Aborted = false;
    const abortedPrefetches: string[] = [];
    const played: string[] = [];
    let idleCount = 0;

    const driver: SentenceTtsDriver = {
      async prefetch(text, signal) {
        if (text === 'S0') return { audio: 'mp3:S0' };
        signal.addEventListener('abort', () => abortedPrefetches.push(text), { once: true });
        await wait(500, signal);
        return { audio: `mp3:${text}` };
      },
      async playClip(clip, signal, playing) {
        played.push(clip.audio);
        playing();
        signal.addEventListener('abort', () => { play0Aborted = true; }, { once: true });
        await wait(500, signal);
      },
      async speak() { played.push('fallback'); },
    };

    const q = new SentenceTtsQueue(driver, { onIdle: () => { idleCount++; } }, { maxPrefetch: 2 });
    q.enqueue('S0', 0);
    q.enqueue('S1', 1);
    q.enqueue('S2', 2);
    q.enqueue('S3', 3);
    await wait(25);
    const tAbort = Date.now();
    q.abort();
    const abortLatency = Date.now() - tAbort;
    await wait(30);

    ck('abort() 同步完成 (< 15ms)，立即切断 S0 播放并取消在途 S1/S2 预取',
      abortLatency < 15 &&
      play0Aborted === true &&
      abortedPrefetches.includes('S1') &&
      abortedPrefetches.includes('S2') &&
      q.pendingCount === 0 &&
      q.isActive === false,
      `latency=${abortLatency}ms, abortedPrefetches=${abortedPrefetches.join(',')}`);
    ck('被打断后 S1/S2/S3 绝不播放且仅触发一次 onIdle',
      JSON.stringify(played) === JSON.stringify(['mp3:S0']) && idleCount === 1);

    // 首句仍在 prefetch 阶段就 abort()：立即取消首句在途预取
    let headPrefetchAborted = false;
    const qHead = new SentenceTtsQueue({
      async prefetch(_t, signal) {
        signal.addEventListener('abort', () => { headPrefetchAborted = true; }, { once: true });
        await wait(500, signal);
        return { audio: 'mp3:head' };
      },
      async playClip() { throw Error('must not play after abort'); },
      async speak() { throw Error('must not speak after abort'); },
    });
    qHead.enqueue('首句还在预取', 0);
    await wait(10);
    qHead.abort();
    ck('首句预取中调用 abort() 立即取消首句在途 HTTP 请求', headPrefetchAborted === true);
  }

  console.log('# 3 预取失败自动回退 speak + 系统语音无 prefetch 顺序播放');
  {
    const log: string[] = [];
    const qFallback = new SentenceTtsQueue({
      async prefetch(text) { return text === 'fail' ? null : { audio: `mp3:${text}` }; },
      async playClip(clip, _sig, playing) { playing(); log.push(`clip:${clip.audio}`); },
      async speak(text, _sig, playing) { playing(); log.push(`speak:${text}`); },
    });
    qFallback.enqueue('fail', 0);
    qFallback.enqueue('ok', 1);
    await qFallback.whenIdle();
    ck('单句预取返回 null 时无缝回退 speak，不中断后续句播放',
      JSON.stringify(log) === JSON.stringify(['speak:fail', 'clip:mp3:ok']), log.join(','));

    // 无 prefetch 的系统语音驱动（WebSpeech / expo-speech）
    const sysLog: string[] = [];
    const sysLifecycle: string[] = [];
    const qSys = new SentenceTtsQueue({
      async speak(text, _sig, playing) { playing(); await wait(15); sysLog.push(text); },
    }, {
      onBuffering: () => sysLifecycle.push('buf'),
      onSpeakingStart: () => sysLifecycle.push('spk'),
      onIdle: () => sysLifecycle.push('idle'),
    });
    qSys.enqueue('第一句', 0);
    qSys.enqueue('第二句', 1);
    await qSys.whenIdle();
    ck('无 prefetch 时自动退化为顺序无缝队列且生命周期正确',
      JSON.stringify(sysLog) === JSON.stringify(['第一句', '第二句']) &&
      JSON.stringify(sysLifecycle) === JSON.stringify(['buf', 'spk', 'idle']));
  }

  console.log('# 4 源码契约：call-media.ts 暴露云端 TTS prefetch/playClip 且无 console.*');
  {
    const media = read('./call-media.ts');
    const qSrc = read('./sentence-tts-queue.ts');
    ck('call-media.ts 为云端 TTS 暴露 prefetch 与 playClip',
      media.includes('prefetch?(text: string, signal: AbortSignal)') &&
      media.includes('playClip?(clip: PlayableClip, signal: AbortSignal, playing: () => void)') &&
      media.includes('playClipOnce('));
    ck('sentence-tts-queue.ts 无 console.*', !/\bconsole\.(log|info|warn|error|debug)\b/.test(qSrc));
  }

  console.log(`\n${p}/${n} passed`);
  process.exit(p === n ? 0 : 1);
}

void run();
