import type { TaskAttachment } from './api';
import { callCommand, callWelcomeKey, spokenSummary, voiceConfirmationAllowed, type CallExit } from './agent-call';
import { CallAudioGate } from './call-audio';
import type { CallRecognition, CallSpeech } from './call-media';
import { CallTasks, type CallReceipt, type CallTarget, type CallTransport } from './call-tasks';
import {
  CallTaskQueue,
  type CallQueueViewMode,
  type CallTaskQueueSnapshot,
  type CallTaskQueueSources,
} from './call-task-queue';
import { prepareTurnVisionDelivery, type CallVisionBridge } from './call-vision-delivery';
import { AsrError, type AsrErrorCode } from './doubao-asr';
import { t } from './i18n';
import { SentenceTtsQueue } from './sentence-tts-queue';
import {
  VOICE_REALTIME_MAX_TURN_CHARS,
  VOICE_REALTIME_MAX_TURNS,
  VoiceRealtimeError,
  type VoiceRealtimeTurn,
  type VoiceRealtimeVisionFrame,
} from './voice-realtime-client';
import type { GrokVoice, LiveInput } from './grok-realtime';

type CallLink = CallSpeech | (Pick<CallSpeech, 'current' | 'canSend'> & { realtime: GrokVoice });

export type LiveView = {
  androidBackground?: 'ready' | 'notice' | 'foreground';
  since: number;
  muted: boolean;
  pushToTalk?: boolean;
  holding?: boolean;
  handsFree?: boolean;
  quiet: boolean;
  input: 'listening' | 'capturing' | 'recognizing' | 'sending';
  output: 'idle' | 'buffering' | 'speaking';
  mic?: string;
  device?: string;
  caption: string;
  heard: string;
  pending: string;
  retake?: 'active' | 'failed';
  playbackFailed: boolean;
  task?: CallReceipt;
  taskTitle?: string;
  taskQueue?: CallTaskQueueSnapshot;
  thinking?: boolean;
  lastHeard?: string;
  manual: boolean;
  realtime?: boolean;
  sendAt?: number;
  followUp?: CallReceipt | null;
  stopTarget?: CallReceipt;
  uncertain: boolean;
  visionNotice?: string;
};

const HALF_DUPLEX_BUFFERING_GUARD_MS = 4000;
const ASR_FINISH_TIMEOUT_MS = 12_000;
export const FOREGROUND_FRAME_LOST_MS = 5_000;
export const BACKGROUND_FRAME_LOST_MS = 45_000;
export const REALTIME_TRANSIENT_RETRY_DELAY_MS = 600;

function meaningfulHeardLength(heard: string): number {
  return Array.from(heard.replace(/[\s\p{P}\p{S}]+/gu, '')).length;
}

const ASR_ERROR_I18N_KEY: Partial<Record<AsrErrorCode, string>> = {
  not_configured: 'call.asrNotConfigured',
  auth_failed: 'call.asrAuthFailed',
  not_enabled: 'call.asrNotEnabled',
  rate_limited: 'call.asrRateLimited',
  timeout: 'call.asrTimeout',
  network: 'call.asrNetwork',
  bad_endpoint: 'call.asrBadEndpoint',
  bad_audio: 'call.asrBadAudio',
  too_long: 'call.tooLong',
  too_short: 'call.unheard',
};

function readAsrErrorCode(err: unknown): AsrErrorCode | null {
  if (err instanceof AsrError) return err.code;
  if (err && typeof err === 'object') {
    const rec = err as { name?: unknown; code?: unknown };
    if (rec.name === 'AsrError' && typeof rec.code === 'string' && rec.code in ASR_ERROR_I18N_KEY) {
      return rec.code as AsrErrorCode;
    }
  }
  return null;
}

/** Map a caught ASR recognition error to an actionable, secret-free call caption (#6678). */
export function callAsrErrorCaption(err: unknown): string {
  const code = readAsrErrorCode(err);
  const key = code ? ASR_ERROR_I18N_KEY[code] : undefined;
  return t(key ?? 'call.asrError');
}

export const initialLive: LiveView = {
  since: 0, muted: false, quiet: false, input: 'listening', output: 'idle',
  caption: '', heard: '', pending: '', manual: false, playbackFailed: false, uncertain: false,
};

type Events = {
  show(view: LiveView): void;
  refresh(): void;
  end(): void;
  lost(): void;
};

// The lifetime of a call is independent of any submitted task. Neither audio
// callbacks nor replies to other messages can authorize an action.
export class CallSession {
  private view = { ...initialLive };
  private gate: CallAudioGate;
  private recognition?: CallRecognition;
  private liveInput?: LiveInput;
  private playback?: AbortController;
  private realtimeCtrl?: AbortController;
  private ttsQueue?: SentenceTtsQueue;
  private turns: VoiceRealtimeTurn[] = [];
  private quietUntil = 0;
  private bufferingSince = 0;
  private lastReply = '';
  private replies: string[] = [];
  private resumeReplies?: ReturnType<typeof setTimeout>;
  private holdSince = 0;
  private grace?: ReturnType<typeof setTimeout>;
  private transcribeTimer?: ReturnType<typeof setTimeout>;
  private readonly asrFinishTimeoutMs: number;
  private readonly isForeground: () => boolean;
  private wasForeground: boolean;
  private readonly foregroundLostMs: number;
  private readonly backgroundLostMs: number;
  private readonly realtimeRetryDelayMs: number;
  private cancelRealtimeRetry?: () => void;
  private audioInterrupted = false;
  private dispatch = 0;
  private atStart?: CallReceipt | null;
  private closed = false;
  private interrupted = false;
  private tappedDuringPlayback = false;
  private first = true;
  private lastFrame = Date.now();
  private guard: ReturnType<typeof setInterval>;
  private vision?: CallVisionBridge;
  private localVisionUnsubs = new Set<() => void>();
  readonly tasks: CallTasks;
  readonly taskQueue: CallTaskQueue;
  private exit?: CallExit;

  get outcome() { return this.exit; }
  get canReplay() { return !!this.lastReply; }

  setVision(bridge?: CallVisionBridge) {
    this.vision = bridge;
  }

  setForeground(foreground: boolean) {
    if (this.closed) return;
    const next = Boolean(foreground);
    if (next && !this.wasForeground) {
      // Refresh lastFrame on background -> foreground handoff so the resumed audio
      // pipeline gets a full foregroundLostMs window instead of tripping lost() immediately.
      this.lastFrame = Date.now();
    }
    this.wasForeground = next;
    if (!next) this.cancelHold();
    this.taskQueue.setSyncPaused(!next);
  }

  /**
   * Pause the hardware frame watchdog while an OS interruption (incoming phone call,
   * alarm, or transient audio focus loss) temporarily suspends microphone capture.
   */
  setAudioInterrupted(paused: boolean) {
    if (this.closed) return;
    const next = Boolean(paused);
    if (this.audioInterrupted === next) {
      if (!next) this.lastFrame = Date.now();
      return;
    }
    this.audioInterrupted = next;
    if (next) this.cancelHold();
    if (!next) {
      this.lastFrame = Date.now();
    }
  }

  constructor(private target: CallTarget, private speech: CallLink, private net: CallTransport, private events: Events,
    private echoCancellation: boolean, mic?: string, device?: string,
    opts?: {
      asrFinishTimeoutMs?: number;
      prefetchTimeoutMs?: number;
      isForeground?: () => boolean;
      guardIntervalMs?: number;
      foregroundLostMs?: number;
      backgroundLostMs?: number;
      realtimeRetryDelayMs?: number;
      taskQueueSources?: CallTaskQueueSources;
      defaultViewMode?: CallQueueViewMode;
      pushToTalk?: boolean;
    }) {
    this.asrFinishTimeoutMs = Math.max(1, opts?.asrFinishTimeoutMs ?? ASR_FINISH_TIMEOUT_MS);
    this.isForeground = opts?.isForeground ?? (() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
    this.wasForeground = this.isForeground();
    this.foregroundLostMs = Math.max(1, opts?.foregroundLostMs ?? FOREGROUND_FRAME_LOST_MS);
    this.backgroundLostMs = Math.max(this.foregroundLostMs, opts?.backgroundLostMs ?? BACKGROUND_FRAME_LOST_MS);
    this.realtimeRetryDelayMs = Math.max(0, opts?.realtimeRetryDelayMs ?? REALTIME_TRANSIENT_RETRY_DELAY_MS);
    const guardIntervalMs = Math.max(10, opts?.guardIntervalMs ?? 1000);
    if ('realtime' in speech) {
      this.view.manual = true;
      this.view.realtime = true;
    }
    if (opts?.pushToTalk) this.view.pushToTalk = true;
    this.view.mic = mic;
    this.view.device = device;
    // Grok owns both audio directions. Only standard calls use the Hub sentence queue.
    if (!('realtime' in speech)) this.ttsQueue = new SentenceTtsQueue(speech, {
      onBuffering: () => {
        if (!this.closed) this.patch({ playbackFailed: false, output: 'buffering' });
      },
      onSpeakingStart: () => {
        if (this.closed) return;
        this.gate.reset();
        this.patch({ output: 'speaking' });
      },
      onSentenceStart: (_index, text) => {
        if (!this.closed) this.patch({ caption: text });
      },
      onIdle: () => {
        if (!this.closed && !this.playback && this.view.output !== 'idle') this.patch({ output: 'idle' });
      },
      onError: () => {
        if (!this.closed) this.patch({ playbackFailed: true });
      },
    }, opts?.prefetchTimeoutMs !== undefined ? { prefetchTimeoutMs: opts.prefetchTimeoutMs } : {});
    this.guard = setInterval(() => {
      if (this.closed) return;
      if (!this.speech.current()) { this.events.lost(); return; }
      const fg = this.isForeground();
      if (fg && !this.wasForeground) {
        this.lastFrame = Date.now();
      }
      this.wasForeground = fg;
      this.taskQueue.setSyncPaused(!fg);
      if (this.audioInterrupted) return;
      // A lost touch-end must not leave the recognizer listening to the room.
      if (this.view.holding && (!fg || Date.now() - this.holdSince >= 25_000)) {
        this.cancelHold();
        if (fg) this.patch({ caption: t('call.tooLong') });
      }
      const maxGap = fg ? this.foregroundLostMs : this.backgroundLostMs;
      if (Date.now() - this.lastFrame > maxGap) this.events.lost();
    }, guardIntervalMs);
    this.gate = new CallAudioGate({
      begin: () => {
        this.pauseSend();
        // A turn that changes during recognition may only get a new task.
        this.atStart = this.tasks.busy && !this.tasks.current?.terminal ? (this.tasks.current ?? null) : undefined;
        this.interrupted = !!this.playback || this.ttsQueue?.isActive || !!this.realtimeCtrl || this.tappedDuringPlayback;
        this.tappedDuringPlayback = false;
        this.cut(false);
        this.patch({ heard: '', input: 'capturing', thinking: false, lastHeard: undefined });
        if ('realtime' in this.speech) return this.beginLive(this.speech.realtime);
        const turn: CallRecognition = this.speech.listen(text => {
          if (this.recognition === turn && !this.closed) this.patch({ heard: text });
        });
        this.recognition = turn;
      },
      pcm: frame => (this.liveInput ?? this.recognition)?.push(frame),
      end: () => this.liveInput ? void this.respondLive(this.liveInput) : void this.transcribe(),
      tooLong: () => {
        if (this.replacing) { this.cancelRetake(true); return; }
        this.resetInput();
        this.tell(t('call.tooLong'));
      },
    });
    this.taskQueue = new CallTaskQueue({
      target,
      defaultViewMode: opts?.defaultViewMode,
      sources: opts?.taskQueueSources,
      onChange: snap => { if (!this.closed) this.patch({ taskQueue: snap }); },
    });
    this.view.taskQueue = this.taskQueue.getSnapshot();
    const taskNet: CallTransport = {
      ...net,
      send: async (text, requestId, nodeId, attachments) => {
        const ack = await net.send(text, requestId, nodeId, attachments);
        if (ack.ok && ack.task_id) this.taskQueue.ingestLocalSubmit(ack.task_id, text, !!ack.queued);
        return ack;
      },
      inspect: async id => {
        const res = await net.inspect(id);
        if (res.task) this.taskQueue.ingestLocalTask(res.task, res.diagnostic);
        return res;
      },
    };
    this.tasks = new CallTasks(target, taskNet, {
      posting: () => { this.exit = { state: 'unverified' }; },
      earlierReply: text => this.queueReply(this.view.realtime ? t('call.task.finished') : text),
      refresh: events.refresh,
      issue: key => {
        if (key === 'declined') this.exit = undefined;
        if (key === 'uncertain') this.patch({ uncertain: true });
        this.tell(t('call.' + key));
      },
      receipt: (task, announce) => {
        this.exit = { nodeId: target.nodeId, taskId: task.id,
          state: task.delivery ?? 'submitted' };
        const text = task.result || task.status;
        const stopChanged = !!this.view.stopTarget && !this.tasks.controls(this.view.stopTarget);
        const updateCaption = (this.view.task?.status === this.view.caption || this.view.caption === t('call.sending')) &&
          !this.view.pending && !this.ttsQueue?.isActive && !this.realtimeCtrl;
        const firstResult = task.terminal && (this.view.task?.id !== task.id || !this.view.task?.terminal);
        this.patch({ task, uncertain: false, ...(updateCaption && { caption: text }),
          ...(stopChanged && { stopTarget: undefined }) });
        // The worker result stays local. Only fixed status phrases may be
        // passed to a separate live speech provider, including on replay.
        if (firstResult && this.view.realtime) this.queueReply(task.status);
        else if (firstResult && task.result) this.queueReply(task.result);
        if (stopChanged && !task.terminal) {
          this.tell(t('call.controlExpired'));
          return;
        }
        if (announce && !this.view.stopTarget && !this.recognition && !this.liveInput &&
            !this.ttsQueue?.isActive && !this.realtimeCtrl && !this.playback &&
            (!this.view.pending || this.view.input === 'sending')) this.tell(text);
      },
    });
  }

  private patch(next: Partial<LiveView>) {
    if (this.closed) return;
    const prevOutput = this.view.output;
    if (next.output === 'buffering' && prevOutput !== 'buffering') {
      this.bufferingSince = Date.now();
      if (!this.echoCancellation && this.view.input === 'listening') this.gate.reset();
    } else if (next.output && next.output !== 'buffering') {
      this.bufferingSince = 0;
    }
    this.view = { ...this.view, ...next };
    this.events.show(this.view);
    if (this.replies.length) queueMicrotask(() => this.playNext());
  }

  feed = (pcm: Int16Array, rate: number, channels: number, aec = this.echoCancellation) => {
    if (this.closed || !pcm.length) return;
    this.lastFrame = Date.now();
    if (this.view.handsFree !== aec) {
      if (this.view.output === 'speaking' || this.view.output === 'buffering') this.gate.reset();
      this.echoCancellation = aec;
      this.patch({ handsFree: aec });
    }
    if (this.first) {
      this.first = false;
      this.patch({ since: this.lastFrame });
      this.taskQueue.start(this.lastFrame);
      this.taskQueue.setSyncPaused(!this.isForeground());
      if (this.view.pushToTalk) this.tell(t('call.holdHint'));
      else if (this.view.realtime) this.tell(t('call.grokWelcome'), true);
      else this.tell(this.welcomeCaption());
    }
    if (this.view.muted || this.view.input === 'recognizing' || this.view.input === 'sending') return;
    if (this.view.pushToTalk) {
      if (!this.view.holding) return;
      if (this.audioInterrupted || !this.isForeground()) { this.cancelHold(); return; }
      this.gate.feed(pcm, rate, channels, false, true);
      return;
    }
    const halfDuplexBuffering = !this.echoCancellation && this.view.output === 'buffering' &&
      this.bufferingSince > 0 && this.lastFrame - this.bufferingSince < HALF_DUPLEX_BUFFERING_GUARD_MS;
    if (this.lastFrame < this.quietUntil || (!this.echoCancellation && this.view.output === 'speaking') || halfDuplexBuffering) return;
    const highGate = this.view.output === 'speaking' || this.view.output === 'buffering' ||
      (this.view.thinking && !!this.realtimeCtrl);
    this.gate.feed(pcm, rate, channels, highGate);
  };

  private beginLive(voice: GrokVoice) {
    // Capture the task when the person starts speaking, even if the reply
    // arrives before the tool call. An old draft cannot silently change target.
    const anchor = this.replacing ? this.view.followUp : this.atStart;
    const valid = () => this.liveInput === turn && !this.closed && this.speech.current();
    const turn: LiveInput = voice.listen({
      heard: text => { if (valid() && !this.view.pending) this.patch({ heard: text }); },
      caption: text => { if (valid()) this.patch({ caption: text }); },
      playing: () => {
        if (!valid()) return;
        this.gate.reset();
        this.patch({ output: 'speaking' });
      },
      quiet: () => !valid() || this.view.quiet,
      status: async () => valid() ? this.tasks.voiceProgress() : 'unconfirmed',
      receipt: results => {
        // All phrases are local UI copy. Never pass the employee, the
        // instruction, a task identifier or the result to the voice service.
        const lines = new Set<string>();
        for (const result of results) {
          if (result === 'none') lines.add(t('call.noUpdate'));
          else if (result === 'unconfirmed') lines.add(t('call.grokUnconfirmed'));
          else if (result === 'unavailable') lines.add(t('call.grokUnavailable'));
          else if (result === 'awaiting_tap' || result === 'review_open') {
            lines.add(this.canConfirm() ? t('call.tapHint', {
              action: t(this.steerTarget() ? 'call.append' : 'call.send'),
            }) : t('call.grokHeld'));
          } else {
            const task = this.tasks.current;
            // A terminal result may have arrived during this same lookup.
            if (task?.terminal && this.replies.at(-1) === task.status) this.replies.pop();
            lines.add(task?.status || t('call.grokUnconfirmed'));
          }
        }
        return [...lines].join(' ');
      },
      draft: text => {
        if (!valid() || !this.speech.canSend || this.view.stopTarget || this.view.uncertain) return 'unavailable';
        if (this.view.pending && !this.replacing) return 'review_open';
        // Never run transcript commands or arm the ordinary auto-send timer.
        this.patch({ pending: text, followUp: anchor, heard: '', retake: undefined });
        return 'awaiting_tap';
      },
    });
    this.liveInput = turn;
  }

  private async respondLive(turn: LiveInput) {
    const player = this.playback = new AbortController();
    this.patch({ input: 'listening', output: 'buffering', playbackFailed: false });
    try {
      await turn.finish(player.signal);
    } catch {
      if (this.playback === player) this.patch({ playbackFailed: true });
    } finally {
      if (this.playback === player) {
        this.cut();
        if (this.replacing) this.cancelRetake(true);
      }
    }
  }

  private async transcribe() {
    const turn = this.recognition;
    if (!turn) return;
    this.patch({ input: 'recognizing' });
    clearTimeout(this.transcribeTimer);
    let timedOut = false;
    const timer = this.transcribeTimer = setTimeout(() => {
      if (this.closed || this.recognition !== turn) return;
      timedOut = true;
      if (this.transcribeTimer === timer) this.transcribeTimer = undefined;
      turn.cancel();
      if (this.replacing) { this.cancelRetake(true); return; }
      this.resetInput();
      this.patch({ caption: t('call.asrError') });
    }, this.asrFinishTimeoutMs);
    try {
      const text = (await turn.finish()).trim();
      if (timedOut || this.closed || this.recognition !== turn) return;
      this.recognition = undefined;
      this.patch({ input: 'listening', heard: '' });
      if (!this.speech.current()) { this.events.lost(); return; }
      // A retake is dictation, even if the new words are “confirm send” or
      // “hang up”. Keep the original task/turn binding through recognition.
      if (this.replacing) {
        if (!this.view.pushToTalk && callCommand(text) === 'cancel') this.cancelRetake();
        else if (text) this.review(text, this.view.followUp);
        else this.cancelRetake(true);
      } else if (text && this.view.pushToTalk) {
        // A nearby voice saying “send” or “hang up” is never a control.
        this.review(text, this.atStart);
      } else if (text) this.onFinal(text, this.atStart);
      else this.patch({ caption: t('call.unheard') });
    } catch (err) {
      if (timedOut || this.closed || this.recognition !== turn) return;
      if (this.replacing) { this.cancelRetake(true); return; }
      this.resetInput();
      this.patch({ caption: callAsrErrorCaption(err) });
    } finally {
      clearTimeout(timer);
      if (this.transcribeTimer === timer) this.transcribeTimer = undefined;
    }
  }

  private onFinal(text: string, during?: CallReceipt | null) {
    // A destructive action always needs a separate, explicit screen tap.
    const command = callCommand(text, !!this.view.stopTarget);
    if (this.view.stopTarget) {
      if (command === 'hangUp') this.events.end();
      else if (command === 'cancel') this.cancelStop();
      else this.tell(t('call.stopReview'));
      return;
    }
    switch (command) {
      case 'hangUp': this.events.end(); return;
      case 'quiet': this.setQuiet(true); return;
      case 'replay': this.replay(); return;
      case 'interrupt': this.cut(); this.patch({ caption: t('call.interrupted') }); return;
      case 'status': this.status(); return;
      case 'stopTask': this.requestStop(during ?? undefined, 'voice'); return;
      case 'cancel': this.dismiss(); return;
      case 'confirm':
        if (!this.view.pending || this.interrupted || (this.view.manual && !voiceConfirmationAllowed(this.view.pending))) {
          this.tell(t(this.view.pending ? 'call.tapReview' : 'call.nothing')); return;
        }
        void this.confirm(); return;
    }
    const pending = [this.view.pending, text].filter(Boolean).join('\n');
    this.review(pending, this.view.pending ? this.view.followUp :
      during === null ? this.tasks.current ?? null : during);
  }

  private get replacing() { return this.view.retake === 'active'; }

  retake() {
    const { pending, input, muted, stopTarget } = this.view;
    if (this.closed || !pending || input !== 'listening' || muted || stopTarget || this.replacing) return;
    this.pauseSend();
    this.cut();
    this.gate.reset();
    this.patch({ retake: 'active', playbackFailed: false });
  }

  cancelRetake(failed = false) {
    if (!this.replacing) return;
    // Discard any remaining audio up to the end-of-sentence silence. A
    // cancelled sentence's tail must not become a fresh command.
    this.resetInput(!failed && this.view.input === 'capturing');
    this.patch({ retake: failed ? 'failed' : undefined });
  }

  private welcomeCaption(manual = this.view.manual): string {
    return t(callWelcomeKey({
      canSend: this.speech.canSend,
      canRealtime: this.canUseRealtime(),
      manual,
    }));
  }

  setPushToTalk(enabled: boolean) {
    if (this.closed || this.view.input === 'sending' || !!this.view.pushToTalk === enabled) return;
    if (this.replacing) this.cancelRetake();
    this.resetInput();
    this.patch({ pushToTalk: enabled, holding: false, caption: enabled
      ? t('call.holdHint') : this.view.realtime ? t('call.grokWelcome') : this.welcomeCaption() });
  }

  startHold() {
    const v = this.view;
    if (this.closed || !v.pushToTalk || v.holding || v.muted || v.input !== 'listening' ||
        v.stopTarget || (v.pending && !this.replacing) || this.audioInterrupted || !this.isForeground()) return;
    this.cut(false);
    this.holdSince = Date.now();
    this.gate.startHold();
    this.patch({ holding: true, heard: '' });
  }

  finishHold() {
    if (!this.view.holding || this.closed) return;
    if (this.audioInterrupted || !this.isForeground()) { this.cancelHold(); return; }
    this.patch({ holding: false });
    if (!this.gate.finishHold()) this.patch({ caption: t('call.unheard') });
  }

  cancelHold() {
    if (!this.view.holding || this.closed) return;
    if (this.replacing) this.cancelRetake();
    else this.resetInput();
  }

  setManual(manual: boolean) {
    if (this.view.realtime) return;
    this.pauseSend();
    const wasWelcome = !this.first && this.view.caption === this.welcomeCaption();
    this.patch(wasWelcome ? { manual, caption: this.welcomeCaption(manual) } : { manual });
  }

  private pauseSend() {
    clearTimeout(this.grace);
    if (this.view.sendAt) this.patch({ sendAt: undefined });
  }

  private review(pending: string, followUp?: CallReceipt | null) {
    this.pauseSend();
    this.patch({ pending, followUp, retake: undefined });
    if (!this.speech.canSend) return this.tell(t('call.legacy'));
    if (pending.length > 4000) return this.tell(t('call.overLimit'));
    // Only a final, non-command transcript can start an automatic send.
    // In particular a literal control phrase dictated in a retake stays put.
    if (this.view.pushToTalk || this.view.realtime || this.view.manual || callCommand(pending) !== 'text') return;
    // Hub /api/voice/realtime is conversational with server-side async dispatch,
    // so hands-free turns always send at 0ms even while background tasks run.
    if (this.canUseRealtime()) {
      void this.confirm();
      return;
    }
    this.patch({ sendAt: Date.now() + 1500 });
    this.grace = setTimeout(() => { void this.confirm(); }, 1500);
  }

  canConfirm() {
    const { pending, stopTarget } = this.view;
    if (this.view.realtime && (this.view.uncertain || (this.view.followUp !== undefined && !this.steerTarget()))) return false;
    return !this.closed && !this.replacing && this.speech.canSend && !!pending && !stopTarget && pending.length <= 4000;
  }

  private resolveSteerTarget(explicitTarget?: CallReceipt): CallReceipt | undefined {
    const { followUp, pending } = this.view;
    const current = this.tasks.current;
    const anchor = explicitTarget ?? followUp;
    if (!anchor || !pending || pending.length > 1200 || current?.id !== anchor.id) return;
    // A first poll can supply the turn ID after the acknowledgement. Once
    // known, never transfer the utterance to a different turn.
    const target = anchor.turnId ? anchor : current;
    if (this.tasks.controls(target)) return target;
  }

  steerTarget() {
    // Preserve #6629/#6631 continuous conversation: hands-free realtime never
    // auto-hijacks the next utterance into steering the previous task.
    if (this.canUseRealtime()) return;
    return this.resolveSteerTarget();
  }

  /** Explicit steer target for an active direct_async task carrying voice_control_v1 (#6894). */
  explicitSteerTarget(target?: CallReceipt): CallReceipt | undefined {
    if (this.closed || this.replacing || this.view.stopTarget || this.view.input !== 'listening' || !this.speech.current()) return;
    return this.resolveSteerTarget(target);
  }

  /** Explicitly steer the selected active task via /api/voice/control without altering continuous chat. */
  async confirmSteer(target?: CallReceipt): Promise<void> {
    if (!this.canConfirm() || this.view.input !== 'listening' || !this.speech.current()) return;
    const resolved = this.explicitSteerTarget(target);
    if (!resolved) return;
    this.pauseSend();
    return this.control(resolved, 'steer');
  }

  requestStop(target: CallReceipt | undefined, source: 'tap' | 'voice' = 'tap') {
    if (this.view.input !== 'listening' || this.closed || this.replacing) return;
    this.pauseSend();
    if (!target || !this.tasks.controls(target)) { this.tell(t('call.stopInChat')); return; }
    // A tap opens an accessible confirmation on screen. Synthesizing every
    // open/cancel competes with the actual result for the Hub's speech slot.
    this.cut();
    this.patch({ stopTarget: target, caption: t('call.stopReview'), playbackFailed: false });
    if (source === 'voice') this.tell(t('call.stopReview'), true);
  }

  cancelStop() {
    if (!this.view.stopTarget || this.view.input === 'sending') return;
    this.cut();
    this.resetInput();
    this.patch({ stopTarget: undefined, caption: t('call.keepWorking') });
  }

  async confirmStop() {
    const target = this.view.stopTarget;
    if (this.view.input !== 'listening' || !target || !this.tasks.controls(target) || !this.speech.current()) return;
    await this.control(target, 'interrupt');
  }

  private async control(target: CallReceipt, op: 'steer' | 'interrupt') {
    this.cut();
    this.gate.reset();
    const dispatch = ++this.dispatch;
    const words = op === 'steer' ? this.view.pending : '';
    this.patch({ input: words ? 'listening' : 'sending', stopTarget: undefined, caption: t('call.sending'),
      ...(words && { pending: '', followUp: undefined }) });
    const result = await this.tasks.control(target, op, words);
    if (this.closed || dispatch !== this.dispatch) return;
    // An uncertain acknowledgement can mean the worker already received this
    // instruction. Do not leave a one-tap duplicate ready to send.
    if (op === 'interrupt') this.patch({ input: 'listening' });
    if (words && result === 'changed' && !this.view.pending && this.view.input === 'listening') {
      // A definite refusal leaves a regular send available. Never retry an
      // ambiguous control, or steer into a different turn.
      this.patch({ pending: words, followUp: null });
      if (!this.view.realtime && !this.canUseRealtime() && this.view.task?.terminal) return this.confirm();
    }
    // A completed task may have already supplied the final caption and audio.
    // The later control receipt is weaker evidence and must not cut it off.
    if (this.view.task?.terminal) return;
    // Acknowledgement only means the request reached the worker. Speak the
    // terminal receipt once it confirms what happened to the task.
    if (op === 'interrupt' && result === 'applied') this.patch({ caption: t('call.stopAck') });
    else this.tell(t(result === 'applied' ? 'call.added' :
      result === 'unknown' ? 'call.controlUnknown' : 'call.controlExpired'));
    this.events.refresh();
    void this.tasks.check(false);
  }

  async confirm(): Promise<void> {
    const { pending, input } = this.view;
    if (!this.canConfirm() || input !== 'listening' || !this.speech.current()) return;
    this.pauseSend();
    const useRealtime = this.canUseRealtime();
    if (!useRealtime) {
      const target = this.steerTarget();
      if (target) return this.control(target, 'steer');
    }
    this.cut();
    this.gate.reset();
    const dispatch = ++this.dispatch;
    // The stop prompt needs the original instruction even after an amendment.
    const words = Array.from(pending.trim().replace(/\s+/g, ' '));
    const taskTitle = words.length > 85 ? words.slice(0, 84).join('') + '…' : words.join('');
    // Free the microphone for the next utterance even while the Hub is
    // acknowledging this one. A late response never overwrites a new draft.
    const keepActiveBgTask = useRealtime && !!this.view.task && !this.view.task.terminal;
    const visionActive = Boolean(this.vision?.isActive());
    this.patch({
      ...(keepActiveBgTask ? {} : { task: undefined, taskTitle }),
      lastHeard: taskTitle,
      thinking: useRealtime || visionActive,
      pending: '',
      followUp: undefined,
      uncertain: false,
      caption: t(useRealtime ? 'call.thinkingCaption' : 'call.sending'),
    });

    if (visionActive && this.vision) {
      const delivery = await prepareTurnVisionDelivery({
        text: pending,
        canRealtime: useRealtime,
        canHubVision: this.canUseHubVision(),
        bridge: this.vision,
      });
      if (this.closed || dispatch !== this.dispatch) return;
      if (delivery.kind === 'local_ipc') {
        this.recordTurn('user', pending);
        this.patch({
          thinking: true,
          caption: t('call.vision.localSent'),
          visionNotice: undefined,
        });
        this.events.refresh();
        if (delivery.taskId && this.vision.onLocalVisionReply) {
          let unsubRef: (() => void) | null = null;
          const unsub = this.vision.onLocalVisionReply(delivery.taskId, (replyText, failed) => {
            if (unsubRef) this.localVisionUnsubs.delete(unsubRef);
            if (this.closed) return;
            this.patch({ thinking: false });
            if (failed) {
              this.tell(t('call.task.failed'));
              this.events.refresh();
              return;
            }
            const clean = replyText ? spokenSummary(replyText) : '';
            if (clean) {
              this.recordTurn('assistant', clean);
              this.queueReply(clean);
            } else {
              this.tell(t('call.task.finished'));
            }
            this.events.refresh();
          });
          unsubRef = unsub;
          this.localVisionUnsubs.add(unsub);
        } else {
          this.patch({ thinking: false });
        }
        return;
      }
      if (delivery.kind === 'hub_realtime') {
        this.patch({ visionNotice: undefined });
        await this.runRealtime(
          pending,
          dispatch,
          taskTitle,
          delivery.visionFrame,
          delivery.attachment ? [delivery.attachment] : undefined,
        );
        return;
      }
      if (delivery.kind === 'hub_realtime_no_vision') {
        this.patch({ visionNotice: t('call.vision.hubUnsupported') });
        await this.runRealtime(pending, dispatch, taskTitle, undefined, undefined, delivery.frame);
        return;
      }
      if (delivery.kind === 'legacy_task') {
        this.patch({ thinking: false });
        await this.submitLegacy(pending, dispatch, delivery.attachments);
        return;
      }
    }

    if (useRealtime) {
      await this.runRealtime(pending, dispatch, taskTitle);
      return;
    }
    await this.submitLegacy(pending, dispatch);
  }

  private canUseRealtime(): boolean {
    // A Hub can advertise both modes. Confirmed Grok drafts always use the task API.
    return !('realtime' in this.speech) && !!this.net.realtime && (this.net.canRealtime ? this.net.canRealtime() : true);
  }

  private canUseHubVision(): boolean {
    return this.canUseRealtime() && this.net.canHubVision?.() === true;
  }

  private recordTurn(role: 'user' | 'assistant', text: string) {
    const clean = text.trim().slice(0, VOICE_REALTIME_MAX_TURN_CHARS);
    if (!clean) return;
    this.turns.push({ role, text: clean });
    if (this.turns.length > VOICE_REALTIME_MAX_TURNS) {
      this.turns = this.turns.slice(-VOICE_REALTIME_MAX_TURNS);
    }
  }

  private async submitLegacy(pending: string, dispatch: number, attachments?: TaskAttachment[]) {
    const result = await this.tasks.submit(pending, attachments);
    if (this.closed || dispatch !== this.dispatch) return;
    if (result === 'busy') this.tell(t('call.uncertain'));
    if (result === 'rejected' && !this.view.pending) this.patch({ pending });
  }

  private isTransientRealtimeError(err: unknown): boolean {
    if (!err) return false;
    if (typeof err === 'object' && 'name' in err && (err as { name?: unknown }).name === 'AbortError') {
      return false;
    }
    if (err instanceof VoiceRealtimeError) {
      if (err.status === 401 || err.status === 403 || err.code === 'permission_denied') return false;
      if (err.fallbackRecommended || err.visionRetryable) return false;
      return err.code === 'network' || err.code === 'stream_failed' || err.status === 0 ||
        err.status === 408 || err.status === 429 || err.status >= 500;
    }
    return true;
  }

  private sleepRealtimeRetry(ms: number, dispatch: number): Promise<boolean> {
    if (ms <= 0) return Promise.resolve(!this.closed && dispatch === this.dispatch);
    return new Promise<boolean>(resolve => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.cancelRealtimeRetry === cancel) this.cancelRealtimeRetry = undefined;
        resolve(ok);
      };
      const cancel = () => done(false);
      this.cancelRealtimeRetry = cancel;
      const timer = setTimeout(() => {
        done(!this.closed && dispatch === this.dispatch);
      }, ms);
    });
  }

  private async runRealtime(
    pending: string,
    dispatch: number,
    fallbackTitle: string,
    visionFrame?: VoiceRealtimeVisionFrame,
    uploadedAttachments?: TaskAttachment[],
    deferredFallbackFrame?: import('./call-vision').VisionFrame,
    isVisionRetry = false,
    isNetworkRetry = false,
  ) {
    const realtime = this.net.realtime;
    if (!realtime) { await this.submitLegacy(pending, dispatch, uploadedAttachments); return; }
    const ctrl = this.realtimeCtrl = new AbortController();
    const requestId = this.net.requestId();
    const spokenParts: string[] = [];
    let dispatched = false;
    const historySnapshot = this.turns.slice(-VOICE_REALTIME_MAX_TURNS);
    const resolveLegacyAttachments = async (): Promise<TaskAttachment[] | undefined> => {
      if (uploadedAttachments?.length) return uploadedAttachments;
      if (deferredFallbackFrame && this.vision?.uploadFrame) {
        const uploaded = await this.vision.uploadFrame(deferredFallbackFrame).catch(() => null);
        if (uploaded?.file_id) return [uploaded];
      }
      return undefined;
    };
    try {
      await realtime(
        {
          text: pending,
          requestId,
          nodeId: this.target.nodeId,
          turns: historySnapshot,
          dispatchMode: 'direct_async',
          ...(visionFrame ? { visionFrame } : {}),
        },
        {
          onSentence: ev => {
            if (this.closed || ctrl.signal.aborted || this.realtimeCtrl !== ctrl) return;
            const text = ev.text.trim();
            if (!text) return;
            spokenParts.push(text);
            this.lastReply = spokenParts.join(' ');
            if (this.view.quiet || !this.speech.current()) {
              this.patch({ thinking: false, caption: text });
            } else {
              // Do not swallow sentence playback when an unconfirmed wait-window noise capture
              // opened (empty interim or <= 1 meaningful non-punctuation char without barge-in).
              if (this.recognition && (!this.view.heard.trim() || (!this.interrupted && meaningfulHeardLength(this.view.heard) <= 1))) {
                this.resetInput();
              }
              if (this.view.thinking) this.patch({ thinking: false });
              if (this.recognition) this.patch({ caption: text });
              else this.ttsQueue?.enqueue(text, ev.index);
            }
          },
          onVisionFallback: () => {
            if (this.closed || ctrl.signal.aborted || this.realtimeCtrl !== ctrl) return;
            this.patch({ visionNotice: t('call.vision.fallbackNotice') });
          },
          onTaskDispatched: ev => {
            if (this.closed || this.realtimeCtrl !== ctrl) return;
            dispatched = true;
            const nextTitle = (ev.summary || ev.task || fallbackTitle).trim();
            if (this.view.thinking || (nextTitle && nextTitle !== this.view.taskTitle)) {
              this.patch({ thinking: false, ...(nextTitle && nextTitle !== this.view.taskTitle ? { taskTitle: nextTitle } : {}) });
            }
            this.tasks.trackDispatched(ev, requestId);
            this.taskQueue.ingestDispatched(ev, fallbackTitle);
          },
          onDispatchBlocked: () => {
            if (this.closed || this.realtimeCtrl !== ctrl) return;
            this.events.refresh();
          },
        },
        ctrl.signal,
      );
      if (this.closed || ctrl.signal.aborted || dispatch !== this.dispatch) return;
      this.recordTurn('user', pending);
      if (spokenParts.length > 0) {
        this.recordTurn('assistant', spokenParts.join(' '));
      } else if (!dispatched) {
        if (this.realtimeCtrl === ctrl) this.realtimeCtrl = undefined;
        this.patch({ thinking: false, caption: t('call.sending') });
        await this.submitLegacy(pending, dispatch, await resolveLegacyAttachments());
      }
    } catch (err) {
      if (this.closed || ctrl.signal.aborted || dispatch !== this.dispatch) return;
      if (this.realtimeCtrl === ctrl) this.realtimeCtrl = undefined;
      // Backward-compat guard (#6640): if an older Hub rejects `vision_frame` with 400/413,
      // retry once immediately without `vision_frame` so the voice call never drops.
      if (visionFrame && !isVisionRetry && err instanceof VoiceRealtimeError && err.visionRetryable) {
        this.patch({ visionNotice: t('call.vision.hubUnsupported') });
        await this.runRealtime(pending, dispatch, fallbackTitle, undefined, uploadedAttachments, deferredFallbackFrame, true, isNetworkRetry);
        return;
      }
      // Lockscreen / Wi-Fi <-> 5G handoff resilience (#6657): retry once after 600ms
      // when a transient network error strikes before any sentence or task dispatch.
      if (
        !isNetworkRetry &&
        spokenParts.length === 0 &&
        !dispatched &&
        this.isTransientRealtimeError(err)
      ) {
        const shouldRetry = await this.sleepRealtimeRetry(this.realtimeRetryDelayMs, dispatch);
        if (!shouldRetry || this.closed || dispatch !== this.dispatch) return;
        if (!this.speech.current()) { this.events.lost(); return; }
        await this.runRealtime(
          pending,
          dispatch,
          fallbackTitle,
          visionFrame,
          uploadedAttachments,
          deferredFallbackFrame,
          isVisionRetry,
          true,
        );
        return;
      }
      const shouldFallback =
        (err instanceof VoiceRealtimeError && err.fallbackRecommended) ||
        (spokenParts.length === 0 && !dispatched);
      if (shouldFallback) {
        this.patch({ thinking: false, caption: t('call.sending') });
        await this.submitLegacy(pending, dispatch, await resolveLegacyAttachments());
        return;
      }
      this.patch({ thinking: false });
      this.tell(t('call.offline'));
    } finally {
      if (this.realtimeCtrl === ctrl) {
        this.realtimeCtrl = undefined;
        if (this.view.thinking) this.patch({ thinking: false });
        if (this.replies.length) queueMicrotask(() => this.playNext());
      }
    }
  }

  private queueReply(text: string) {
    this.lastReply = text;
    if (!this.view.quiet) this.replies.push(text);
    this.playNext();
  }

  private playNext() {
    if (this.closed || this.playback || this.ttsQueue?.isActive || this.realtimeCtrl || this.resumeReplies || this.view.holding ||
        this.view.thinking || this.view.pending || this.view.stopTarget || this.view.input !== 'listening') return;
    const next = this.replies.shift();
    if (next) this.tell(next, true);
  }

  private tell(text: string, aloud = false) {
    if (this.closed || !text) return;
    this.patch({ caption: text });
    if (!aloud || this.view.holding || this.view.quiet || this.recognition || !this.speech.current()) return;
    this.cut();
    const player = this.playback = new AbortController();
    this.patch({ playbackFailed: false, output: 'buffering' });
    const speak = 'realtime' in this.speech ? this.speech.realtime.announce : this.speech.speak;
    void speak(text, player.signal, () => {
      if (this.playback !== player) return;
      this.gate.reset();
      this.patch({ output: 'speaking' });
    }).catch(() => {
      if (this.playback === player) this.patch({ playbackFailed: true });
    }).finally(() => { if (this.playback === player) this.cut(); });
  }

  // An explicit interruption should keep the first syllable, including on
  // half-duplex devices. The first transcript cannot authorize a pending send.
  talkNow() {
    if (this.closed || (!this.playback && !this.ttsQueue?.isActive && !this.realtimeCtrl)) return;
    if (this.view.muted || this.view.input !== 'listening') return this.cut();
    this.tappedDuringPlayback = true;
    this.quietUntil = 0;
    // Another result may already be queued. Give the mic time to detect
    // speech before starting it, even on routes without echo cancellation.
    clearTimeout(this.resumeReplies);
    this.resumeReplies = setTimeout(() => {
      this.resumeReplies = undefined;
      this.playNext();
    }, 1500);
    this.gate.reset();
    this.cut(false);
  }

  cut(drainEcho = true) {
    const player = this.playback;
    const rt = this.realtimeCtrl;
    const queueActive = this.ttsQueue?.isActive;
    const hasRetry = !!this.cancelRealtimeRetry;
    if (!player && !rt && !queueActive && !this.view.thinking && !hasRetry) return;
    this.cancelRealtimeRetry?.();
    this.playback = undefined;
    this.realtimeCtrl = undefined;
    if (this.liveInput) {
      this.liveInput = undefined;
      this.patch({ heard: '' });
    }
    if (drainEcho && this.view.output === 'speaking') {
      this.quietUntil = Date.now() + (this.echoCancellation ? 100 : 320);
      this.gate.reset();
    }
    rt?.abort();
    player?.abort();
    this.ttsQueue?.abort();
    if (this.view.output !== 'idle' || this.view.thinking) this.patch({ output: 'idle', thinking: false });
  }

  dismiss() {
    if (this.view.input === 'sending' || this.replacing) return;
    this.cut();
    this.resetInput(this.view.input === 'capturing');
    this.patch({ pending: '', lastHeard: undefined, thinking: false, followUp: undefined, retake: undefined, caption: t('call.cleared') });
  }

  status() { void this.tasks.check(); }

  replay() {
    const text = this.lastReply;
    this.setQuiet(false);
    if (text) this.tell(text, true);
  }

  setQuiet(quiet: boolean) {
    if (quiet) { this.replies.length = 0; this.cut(); }
    this.patch({ quiet });
  }

  mute() {
    if (this.replacing) this.cancelRetake();
    else if (!this.view.muted) this.resetInput();
    this.patch({ muted: !this.view.muted });
  }

  private resetInput(drain = false) {
    this.pauseSend();
    clearTimeout(this.transcribeTimer);
    this.transcribeTimer = undefined;
    if (!drain || this.view.pushToTalk) this.gate.reset();
    if (this.liveInput) {
      if (this.playback) this.cut();
      else { this.liveInput.cancel(); this.liveInput = undefined; }
    }
    const turn = this.recognition;
    this.recognition = undefined;
    turn?.cancel();
    if (this.view.input !== 'sending') this.patch({ input: 'listening', heard: '', holding: false });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.guard);
    clearTimeout(this.resumeReplies);
    clearTimeout(this.grace);
    clearTimeout(this.transcribeTimer);
    this.transcribeTimer = undefined;
    this.cancelRealtimeRetry?.();
    for (const unsub of this.localVisionUnsubs) {
      try { unsub(); } catch { /* ignore */ }
    }
    this.localVisionUnsubs.clear();
    this.vision = undefined;
    this.taskQueue.close();
    this.tasks.close();
    if ('realtime' in this.speech) this.speech.realtime.close();
    this.resetInput();
    this.cut();
  }
}
