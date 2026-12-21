import { callCommand, callDelivery, voiceConfirmationAllowed, type CallDelivery, type CallExit } from './agent-call';
import { CallAudioGate } from './call-audio';
import type { CallRecognition, CallSpeech } from './call-media';
import { CallTasks, type CallReceipt, type CallTarget, type CallTransport } from './call-tasks';
import { t } from './i18n';

export type LiveView = {
  since: number;
  muted: boolean;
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
  // null = the person started speaking before the previous send was
  // reconciled. Never promote those words into an unrelated new request.
  followUp?: CallReceipt | null;
  stopTarget?: CallReceipt;
  uncertain: boolean;
};

export const initialLive: LiveView = {
  since: 0, muted: false, quiet: false, input: 'listening', output: 'idle',
  caption: '', heard: '', pending: '', playbackFailed: false, uncertain: false,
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
  private playback?: AbortController;
  private quietUntil = 0;
  private lastReply = '';
  private atStart?: CallReceipt | null;
  private closed = false;
  private interrupted = false;
  private tappedDuringPlayback = false;
  private first = true;
  private lastFrame = Date.now();
  private guard: ReturnType<typeof setInterval>;
  readonly tasks: CallTasks;
  private exit?: CallExit;

  get outcome() { return this.exit; }

  constructor(private target: CallTarget, private speech: CallSpeech, net: CallTransport, private events: Events,
    private echoCancellation: boolean, mic?: string, device?: string) {
    this.view.mic = mic;
    this.view.device = device;
    this.guard = setInterval(() => {
      if (Date.now() - this.lastFrame > 5000 || !this.speech.current()) this.events.lost();
    }, 1000);
    this.gate = new CallAudioGate({
      begin: () => {
        // Capture at speech onset. The task may finish or move to a different
        // turn while ASR is still running. Never re-target those words.
        this.atStart = this.tasks.busy ? (this.tasks.current ?? null) : undefined;
        this.interrupted = !!this.playback || this.tappedDuringPlayback;
        this.tappedDuringPlayback = false;
        this.cut(false);
        this.patch({ heard: '', input: 'capturing' });
        const turn: CallRecognition = this.speech.listen(text => {
          if (this.recognition === turn && !this.closed) this.patch({ heard: text });
        });
        this.recognition = turn;
      },
      pcm: frame => this.recognition?.push(frame),
      end: () => void this.transcribe(),
      tooLong: () => {
        if (this.replacing) { this.cancelRetake(true); return; }
        this.resetInput();
        this.tell(t('call.tooLong'));
      },
    });
    // Keep only execution evidence, never another copy of replies. CallTasks
    // verifies the request, sender and recipient before firing receipt().
    const evidence = new Map<string, CallDelivery>();
    let queued = false;
    this.tasks = new CallTasks(target, {
      ...net,
      send: async (...args) => {
        this.exit = { state: 'unverified' };
        evidence.clear();
        const ack = await net.send(...args);
        queued = !!ack.queued;
        return ack;
      },
      inspect: async id => {
        const lookup = await net.inspect(id);
        if (lookup.task) evidence.set(id, callDelivery(lookup.task, lookup.diagnostic));
        return lookup;
      },
      recent: async () => {
        const rows = await net.recent();
        evidence.clear();
        for (const row of rows) {
          // A duplicate ID cannot uniquely identify a result on this page.
          if (row.task_id) evidence.set(row.task_id, evidence.has(row.task_id) ? 'submitted' : callDelivery(row));
        }
        return rows;
      },
    }, {
      refresh: events.refresh,
      issue: key => {
        if (key === 'declined') this.exit = undefined;
        if (key === 'uncertain') this.patch({ uncertain: true, pending: '' });
        this.tell(t('call.' + key));
      },
      receipt: (task, announce) => {
        this.exit = { nodeId: target.nodeId, taskId: task.id,
          state: evidence.get(task.id) ?? (queued ? 'queued' : 'submitted') };
        const text = task.result || task.status;
        const stopChanged = !!this.view.stopTarget && !this.tasks.controls(this.view.stopTarget);
        const updateCaption = this.view.task?.status === this.view.caption && !this.view.pending;
        this.patch({ task, uncertain: false, ...(updateCaption && { caption: text }),
          ...(stopChanged && { stopTarget: undefined }) });
        if (task.terminal) this.lastReply = text;
        if (stopChanged && !task.terminal) {
          this.tell(t('call.controlExpired'));
          return;
        }
        if (announce && !this.view.stopTarget && !this.recognition &&
            (!this.view.pending || this.view.input === 'sending')) this.tell(text);
      },
    });
  }

  private patch(next: Partial<LiveView>) {
    if (this.closed) return;
    this.view = { ...this.view, ...next };
    this.events.show(this.view);
  }

  feed = (pcm: Int16Array, rate: number, channels: number, aec = this.echoCancellation) => {
    if (this.closed || !pcm.length) return;
    this.lastFrame = Date.now();
    if (this.view.handsFree !== aec) {
      if (this.view.output === 'speaking') this.gate.reset();
      this.echoCancellation = aec;
      this.patch({ handsFree: aec });
    }
    if (this.first) {
      this.first = false;
      this.patch({ since: this.lastFrame });
      this.tell(t('call.welcome', { name: this.target.alias }));
      return;
    }
    if (this.view.muted || this.view.input === 'recognizing' || this.view.input === 'sending') return;
    if (this.lastFrame < this.quietUntil || (!this.echoCancellation && this.view.output === 'speaking')) return;
    this.gate.feed(pcm, rate, channels, this.view.output === 'speaking');
  };

  private async transcribe() {
    const turn = this.recognition;
    if (!turn) return;
    this.patch({ input: 'recognizing' });
    try {
      const text = (await turn.finish()).trim();
      if (this.closed || this.recognition !== turn) return;
      this.recognition = undefined;
      this.patch({ input: 'listening', heard: '' });
      if (!this.speech.current()) { this.events.lost(); return; }
      // A retake is dictation, even if the new words are “confirm send” or
      // “hang up”. Keep the original task/turn binding through recognition.
      if (this.replacing) {
        if (text) this.review(text, this.view.followUp);
        else this.cancelRetake(true);
      } else if (text) this.onFinal(text, this.atStart);
      else this.patch({ caption: t('call.unheard') });
    } catch {
      if (this.closed || this.recognition !== turn) return;
      if (this.replacing) { this.cancelRetake(true); return; }
      this.resetInput();
      this.patch({ caption: t('call.asrError') });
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
        if (!this.view.pending || this.interrupted || !voiceConfirmationAllowed(this.view.pending)) {
          this.tell(t(this.view.pending ? 'call.tapReview' : 'call.nothing')); return;
        }
        void this.confirm(); return;
    }
    if (this.view.uncertain) { this.tell(t('call.uncertain')); return; }
    const pending = [this.view.pending, text].filter(Boolean).join('\n');
    this.review(pending, this.view.pending ? this.view.followUp : during);
  }

  private get replacing() { return this.view.retake === 'active'; }

  retake() {
    const { pending, input, muted, stopTarget } = this.view;
    if (this.closed || !pending || input !== 'listening' || muted || stopTarget || this.replacing) return;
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

  private review(pending: string, followUp?: CallReceipt | null) {
    this.patch({ pending, followUp, retake: undefined });
    if (!this.speech.canSend) this.tell(t('call.legacy'));
    else if (pending.length > (followUp ? 1200 : 4000)) this.tell(t('call.overLimit'));
    else if (!this.canConfirm()) this.tell(t('call.held'));
    else this.tell(t(voiceConfirmationAllowed(pending) ? 'call.askConfirm' : 'call.tapReview'));
  }

  canConfirm() {
    const { pending, followUp, stopTarget, uncertain } = this.view;
    return !this.closed && !this.replacing && this.speech.canSend && followUp !== null && !!pending && !stopTarget && !uncertain &&
      (followUp ? this.tasks.controls(followUp) && pending.length <= 1200 : !this.tasks.busy && pending.length <= 4000);
  }

  requestStop(target: CallReceipt | undefined, source: 'tap' | 'voice' = 'tap') {
    if (this.view.input !== 'listening' || this.closed || this.replacing) return;
    if (!target || !this.tasks.controls(target)) { this.tell(t('call.stopInChat')); return; }
    // A tap opens an accessible confirmation on screen. Synthesizing every
    // open/cancel competes with the actual result for the Hub's speech slot.
    this.cut();
    this.patch({ stopTarget: target, caption: t('call.stopReview'), playbackFailed: false });
    if (source === 'voice') this.tell(t('call.stopReview'));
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
    this.patch({ input: 'sending', stopTarget: undefined, caption: t('call.sending') });
    const result = await this.tasks.control(target, op, op === 'steer' ? this.view.pending : '');
    if (this.closed) return;
    // An uncertain acknowledgement can mean the worker already received this
    // instruction. Do not leave a one-tap duplicate ready to send.
    this.patch({ input: 'listening', ...(op === 'steer' && result !== 'changed' && { pending: '', followUp: undefined }) });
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

  async confirm() {
    const { pending, input, followUp } = this.view;
    if (this.closed || this.replacing || !pending || input !== 'listening' || !this.speech.current()) return;
    if (!this.canConfirm()) { this.tell(t('call.held')); return; }
    if (followUp) return this.control(followUp, 'steer');
    this.cut();
    this.gate.reset();
    this.lastReply = '';
    this.exit = undefined;
    // The stop prompt needs the original instruction even after an amendment.
    const words = Array.from(pending.trim().replace(/\s+/g, ' '));
    const taskTitle = words.length > 85 ? words.slice(0, 84).join('') + '…' : words.join('');
    this.patch({ task: undefined, taskTitle, input: 'sending', caption: t('call.sending') });
    const result = await this.tasks.submit(pending);
    if (this.closed) return;
    this.patch({ input: 'listening', pending: result === 'rejected' ? pending : '' });
  }

  private tell(text: string) {
    if (this.closed || !text) return;
    this.patch({ caption: text });
    if (this.view.quiet || this.recognition || !this.speech.current()) return;
    this.cut();
    const player = this.playback = new AbortController();
    this.patch({ playbackFailed: false, output: 'buffering' });
    void this.speech.speak(text, player.signal, () => {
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
    if (this.closed || !this.playback) return;
    if (this.view.muted || this.view.input !== 'listening') return this.cut();
    this.tappedDuringPlayback = true;
    this.quietUntil = 0;
    this.gate.reset();
    this.cut(false);
  }

  cut(drainEcho = true) {
    const player = this.playback;
    if (!player) return;
    this.playback = undefined;
    if (drainEcho && this.view.output === 'speaking') {
      this.quietUntil = Date.now() + (this.echoCancellation ? 100 : 320);
      this.gate.reset();
    }
    player.abort();
    this.patch({ output: 'idle' });
  }

  dismiss() {
    if (this.view.input === 'sending' || this.replacing) return;
    this.cut();
    this.resetInput();
    this.patch({ pending: '', followUp: undefined, retake: undefined, caption: t('call.cleared') });
  }

  status() { void this.tasks.check(); }

  replay() {
    const text = this.lastReply || this.view.caption || this.tasks.current?.status;
    this.setQuiet(false);
    if (text) this.tell(text);
  }

  setQuiet(quiet: boolean) {
    if (quiet) this.cut();
    this.patch({ quiet });
  }

  mute() {
    if (this.replacing) this.cancelRetake();
    else if (!this.view.muted) this.resetInput();
    this.patch({ muted: !this.view.muted });
  }

  private resetInput(drain = false) {
    if (!drain) this.gate.reset();
    const turn = this.recognition;
    this.recognition = undefined;
    turn?.cancel();
    if (this.view.input !== 'sending') this.patch({ input: 'listening', heard: '' });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.guard);
    this.tasks.close();
    this.resetInput();
    this.cut();
  }
}
