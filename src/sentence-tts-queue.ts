// 分句并发预取 TTS 播放流水线（Sentence-Pipelined Audio Queue）。
// 第 0 句到达即合成并开播，同时后台并发预拉取后续最多 maxPrefetch（默认 2）句云端 TTS 音频，
// 严格按序 0 -> 1 -> 2 无缝衔接播放；不支持预取的系统语音自动退化为顺序 speak 队列。
// 调用 abort() 时毫秒级同步切断当前音频 + 取消全部在途预取请求 + 清空待播队列（Barge-in）。

export type PlayableClip = {
  audio: string;
};

export type SentenceTtsDriver = {
  speak(text: string, signal: AbortSignal, playing: () => void): Promise<void>;
  prefetch?(text: string, signal: AbortSignal): Promise<PlayableClip | null>;
  playClip?(clip: PlayableClip, signal: AbortSignal, playing: () => void): Promise<void>;
};

export type SentenceTtsEvents = {
  onBuffering?: () => void;
  onSpeakingStart?: () => void;
  onSentenceStart?: (index: number, text: string) => void;
  onIdle?: () => void;
  onError?: (error: unknown) => void;
};

type QueuedSentence = {
  index: number;
  text: string;
  prefetchCtrl?: AbortController;
  prefetchPromise?: Promise<PlayableClip | null>;
  prefetchState: 'pending' | 'running' | 'done';
};

const DEFAULT_PREFETCH_TIMEOUT_MS = 6_000;

export class SentenceTtsQueue {
  private readonly maxPrefetch: number;
  private readonly prefetchTimeoutMs: number;
  private queue: QueuedSentence[] = [];
  private generation = 0;
  private nextIndex = 0;
  private running = false;
  private active = false;
  private turnSpoken = false;
  private activePlayCtrl: AbortController | null = null;
  private activePrefetchCtrl: AbortController | null = null;
  private idleResolvers: Array<() => void> = [];

  constructor(
    private readonly driver: SentenceTtsDriver,
    private readonly events: SentenceTtsEvents = {},
    opts: { maxPrefetch?: number; prefetchTimeoutMs?: number } = {},
  ) {
    this.maxPrefetch = Math.max(1, opts.maxPrefetch ?? 2);
    this.prefetchTimeoutMs = Math.max(1, opts.prefetchTimeoutMs ?? DEFAULT_PREFETCH_TIMEOUT_MS);
  }

  get isActive(): boolean { return this.active; }
  get pendingCount(): number { return this.queue.length; }

  enqueue(text: string, index?: number): void {
    const clean = text.trim();
    if (!clean) return;
    const seq = typeof index === 'number' && Number.isFinite(index) ? index : this.nextIndex;
    this.nextIndex = Math.max(this.nextIndex, seq + 1);
    const item: QueuedSentence = { index: seq, text: clean, prefetchState: 'pending' };
    // 按 index 保持严格升序入队
    const insertAt = this.queue.findIndex(q => q.index > seq);
    if (insertAt === -1) this.queue.push(item);
    else this.queue.splice(insertAt, 0, item);

    if (!this.active) {
      this.active = true;
      this.turnSpoken = false;
      this.events.onBuffering?.();
    }
    this.pumpPrefetch();
    if (!this.running) void this.pumpPlayback();
  }

  /** 毫秒级打断：立即停播当前句 + 取消全部后台在途 TTS 预取 + 清空队列。 */
  abort(): void {
    const wasActive = this.active || this.running || this.queue.length > 0;
    this.generation++;
    this.nextIndex = 0;
    const playCtrl = this.activePlayCtrl;
    this.activePlayCtrl = null;
    playCtrl?.abort();
    const prefetchCtrl = this.activePrefetchCtrl;
    this.activePrefetchCtrl = null;
    prefetchCtrl?.abort();
    for (const item of this.queue) item.prefetchCtrl?.abort();
    this.queue = [];
    this.active = false;
    this.turnSpoken = false;
    this.running = false;
    if (wasActive) {
      this.events.onIdle?.();
      this.resolveIdleWaiters();
    }
  }

  whenIdle(): Promise<void> {
    if (!this.active && !this.running && this.queue.length === 0) return Promise.resolve();
    return new Promise(resolve => { this.idleResolvers.push(resolve); });
  }

  private resolveIdleWaiters(): void {
    if (!this.idleResolvers.length) return;
    const waiters = this.idleResolvers;
    this.idleResolvers = [];
    for (const resolve of waiters) resolve();
  }

  private supportsPrefetch(): boolean {
    return typeof this.driver.prefetch === 'function' && typeof this.driver.playClip === 'function';
  }

  private pumpPrefetch(): void {
    if (!this.supportsPrefetch()) return;
    const gen = this.generation;
    let inFlight = 0;
    for (const item of this.queue) if (item.prefetchState === 'running') inFlight++;
    for (const item of this.queue) {
      if (inFlight >= this.maxPrefetch) break;
      if (item.prefetchState !== 'pending') continue;
      item.prefetchState = 'running';
      inFlight++;
      const ctrl = new AbortController();
      item.prefetchCtrl = ctrl;
      item.prefetchPromise = Promise.resolve()
        .then(() => this.driver.prefetch!(item.text, ctrl.signal))
        .catch(() => null)
        .finally(() => {
          item.prefetchState = 'done';
          if (gen === this.generation) this.pumpPrefetch();
        });
    }
  }

  private awaitPrefetchWithTimeout(
    promise: Promise<PlayableClip | null>,
    ctrl: AbortController | undefined,
    playSignal: AbortSignal,
  ): Promise<PlayableClip | null> {
    if (playSignal.aborted) {
      ctrl?.abort();
      return Promise.resolve(null);
    }
    return new Promise<PlayableClip | null>(resolve => {
      let settled = false;
      const finish = (clip: PlayableClip | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        playSignal.removeEventListener('abort', onAbort);
        resolve(clip);
      };
      const onAbort = () => {
        ctrl?.abort();
        finish(null);
      };
      const timer = setTimeout(() => {
        ctrl?.abort();
        finish(null);
      }, this.prefetchTimeoutMs);
      playSignal.addEventListener('abort', onAbort, { once: true });
      promise.then(clip => finish(clip), () => finish(null));
    });
  }

  private async pumpPlayback(): Promise<void> {
    if (this.running) return;
    this.running = true;
    const gen = this.generation;
    try {
      while (gen === this.generation && this.queue.length > 0) {
        const item = this.queue.shift()!;
        // 出队后空出一个槽位，立即拉起下一句后台预取（与当前句播放并行！）
        this.pumpPrefetch();
        const playCtrl = new AbortController();
        this.activePlayCtrl = playCtrl;
        this.activePrefetchCtrl = item.prefetchCtrl ?? null;
        let sentenceSpoken = false;
        const onPlaying = () => {
          if (gen !== this.generation || playCtrl.signal.aborted || sentenceSpoken) return;
          sentenceSpoken = true;
          if (!this.turnSpoken) {
            this.turnSpoken = true;
            this.events.onSpeakingStart?.();
          }
        };
        this.events.onSentenceStart?.(item.index, item.text);
        try {
          if (this.supportsPrefetch()) {
            let prefetchCtrl = item.prefetchCtrl;
            let prefetchPromise = item.prefetchPromise;
            if (!prefetchPromise) {
              prefetchCtrl = new AbortController();
              this.activePrefetchCtrl = prefetchCtrl;
              prefetchPromise = Promise.resolve()
                .then(() => this.driver.prefetch!(item.text, prefetchCtrl!.signal))
                .catch(() => null);
            }
            const clip = await this.awaitPrefetchWithTimeout(prefetchPromise, prefetchCtrl, playCtrl.signal);
            if (gen !== this.generation || playCtrl.signal.aborted) break;
            if (clip) await this.driver.playClip!(clip, playCtrl.signal, onPlaying);
            else await this.driver.speak(item.text, playCtrl.signal, onPlaying);
          } else {
            await this.driver.speak(item.text, playCtrl.signal, onPlaying);
          }
        } catch (err) {
          if (gen !== this.generation || playCtrl.signal.aborted) break;
          this.events.onError?.(err);
        } finally {
          if (this.activePlayCtrl === playCtrl) this.activePlayCtrl = null;
          if (this.activePrefetchCtrl === (item.prefetchCtrl ?? null)) this.activePrefetchCtrl = null;
          else if (this.activePrefetchCtrl) {
            this.activePrefetchCtrl.abort();
            this.activePrefetchCtrl = null;
          }
          item.prefetchCtrl?.abort();
        }
      }
    } finally {
      if (gen === this.generation) {
        this.running = false;
        if (this.queue.length > 0) {
          void this.pumpPlayback();
        } else {
          this.active = false;
          this.turnSpoken = false;
          this.nextIndex = 0;
          this.events.onIdle?.();
          this.resolveIdleWaiters();
        }
      }
    }
  }
}
