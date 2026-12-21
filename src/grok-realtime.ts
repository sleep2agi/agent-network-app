// One socket per explicitly started call. Only the app owns the
// open microphone, current employee, task identifiers and authorization.
// https://docs.grok.com/developers/rest-api-reference/inference/voice
import { GROK_HOST, isGrokModel, isGrokSecret } from './grok-voice';
import { bytesToBase64 } from './voice-wav';
import { base64ToBytes } from './sha256';

export const OUTPUT_RATE = 24000;
export interface CallSpeaker {
  enqueue(pcm: Int16Array, playing: () => void): void;
  drained(): Promise<void>;
  clear(): void;
}
export type VoiceProgress = 'none' | 'submitted' | 'queued' | 'working' | 'starting' | 'analyzing' |
  'using_tools' | 'responding' | 'completed' | 'failed' | 'stopped' | 'unconfirmed';
type ToolResult = VoiceProgress | 'awaiting_tap' | 'review_open' | 'unavailable';
export type GrokTurn = {
  receipt(results: readonly ToolResult[]): string;
  heard(text: string): void;
  caption(text: string): void;
  playing(): void;
  quiet(): boolean;
  // No arbitrary tool runner, task address, sender, raw result or automatic send.
  status(): Promise<VoiceProgress>;
  draft(text: string): 'awaiting_tap' | 'review_open' | 'unavailable';
};
export type LiveInput = {
  push(frame: Int16Array): void;
  cancel(): void;
  finish(signal: AbortSignal): Promise<void>;
};
export type GrokVoice = {
  listen(events: GrokTurn): LiveInput;
  announce(text: string, signal: AbortSignal, playing: () => void): Promise<void>;
  close(): void;
};

type Wire = Pick<WebSocket, 'send' | 'close' | 'bufferedAmount' | 'onmessage' | 'onclose' | 'onopen' | 'onerror'>;
type Options = {
  model: string; secret: string; english: boolean; signal: AbortSignal;
  speaker: CallSpeaker; current(): boolean; lost(): void;
  dial?(url: string, protocols: string[]): Wire;
};
type AudioSettings = { format?: { type?: string; rate?: number } };
type SessionAck = { turn_detection?: { type?: string | null } | null;
  audio?: { input?: AudioSettings; output?: AudioSettings } };

// Manual turns have one owner. A server VAD or a codec substitution would
// double-submit turns or play bytes at the wrong pitch on the active route.
function acceptsAudio(session?: SessionAck) {
  const matches = (settings: AudioSettings | undefined, rate: number) => {
    const format = settings?.format;
    return (!format || ((!format.type || format.type === 'audio/pcm') && (format.rate == null || format.rate === rate)));
  };
  return !!session && (session.turn_detection == null || session.turn_detection.type === null) &&
    matches(session.audio?.input, 16000) && matches(session.audio?.output, OUTPUT_RATE);
}

type Tool = { name: string; args: string };
type Round = {
  complete(error?: Error): void;
  events?: GrokTurn;
  announcement?: string;
  playing(): void;
  committed: boolean;
  drafted: boolean;
  sentAudio: boolean;
  transcript: string;
  itemId?: string;
};
type ResponseState = { round: Round; id?: string; tools: Map<string, Tool>; cancelled: boolean };

function configuration(english: boolean) {
  const locale = english ? 'en-US' : 'zh-CN';
  return {
    type: 'session.update',
    session: {
      voice: 'eve', reasoning: { effort: 'none' },
      instructions: [
        'You are the voice assistant in a call to one ANet digital employee. Speak briefly in ' + locale + '.',
        'For every progress question use task_status. Only report the returned state. Never invent progress, results or names.',
        'For work or a follow-up, use draft_instruction with the exact request, preserving all constraints and negations.',
        'A draft is not sent. Tell the caller to review and tap confirm. Never claim to dispatch, cancel, stop or switch employees.',
        'For stopping work direct the caller to the stop button. For unclear speech ask a short question.',
      ].join(' '),
      // The same local VAD as ordinary calls. Do not send silence, open-mic
      // background conversations during mute, or submit two response.create events.
      turn_detection: null,
      audio: {
        input: { format: { type: 'audio/pcm', rate: 16000 }, transcription: { language_hint: locale } },
        output: { format: { type: 'audio/pcm', rate: OUTPUT_RATE } },
      },
      tools: [
        { type: 'function', name: 'task_status', description: 'Check this call’s task. No task means none.',
          parameters: { type: 'object', properties: {}, additionalProperties: false } },
        { type: 'function', name: 'draft_instruction', description: 'Prepare a request for this employee for on-screen review only.',
          parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false } },
      ],
    },
  };
}

export function connectGrokVoice(opts: Options): Promise<GrokVoice> {
  const { signal, speaker, model, secret, current, lost, english } = opts;
  if (signal.aborted || !current() || !isGrokModel(model) || !isGrokSecret(secret)) {
    return Promise.reject(Error('voice_changed'));
  }
  const dial = opts.dial ?? ((url, protocols) => new WebSocket(url, protocols));
  const url = 'wss://' + GROK_HOST + '/v1/realtime?model=' + encodeURIComponent(model);
  let ws: Wire;
  try { ws = dial(url, ['xai-client-secret.' + secret]); }
  catch { return Promise.reject(Error('connection_failed')); }

  return new Promise((resolve, reject) => {
    let ready = false, closed = false;
    let recording: LiveInput | undefined;
    let active: Round | undefined;
    let waiting: ResponseState | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const retired = new Set<string>();
    const handled = new Set<string>();

    function close() {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', close);
      ws.onopen = ws.onerror = ws.onclose = ws.onmessage = null;
      try { ws.close(); } catch { /* already closed */ }
      recording = waiting = undefined;
      speaker.clear();
      active?.complete(Error('call_ended'));
      if (!ready) reject(Error('connection_failed'));
    }
    function fail() {
      if (closed) return;
      close();
      if (ready && !signal.aborted) lost();
    }
    function guard(ms: number) {
      clearTimeout(timer);
      timer = setTimeout(fail, ms);
    }
    function send(body: object) {
      if (closed || !current() || signal.aborted || ws.bufferedAmount > 256 * 1024) return fail();
      try { ws.send(JSON.stringify(body)); } catch { fail(); }
    }
    function request(round: Round) {
      if (closed || active !== round || waiting) return;
      waiting = { round, tools: new Map(), cancelled: false };
      guard(16_000);
      if (round.announcement !== undefined) {
        send({ type: 'conversation.item.create', item: { type: 'force_message', role: 'assistant',
          interruptible: true, content: [{ type: 'output_text', text: round.announcement }] } });
      } else {
        round.committed = true;
        send({ type: 'input_audio_buffer.commit' });
        send({ type: 'response.create' });
      }
    }
    function interrupt(round: Round) {
      if (active !== round) return;
      speaker.clear();
      if (!round.committed && round.events) send({ type: 'input_audio_buffer.clear' });
      round.complete();
      if (waiting?.round === round) {
        // Cancellation may race response.created. Do not start the next
        // response until the previous response.done has retired its id.
        waiting.cancelled = true;
        guard(4000);
        if (waiting.id) send({ type: 'response.cancel' });
      }
    }
    function respond(stop: AbortSignal, playing: () => void, events?: GrokTurn, announcement?: string) {
      if (closed || stop.aborted || active || recording || !current()) return Promise.reject(Error('call_not_ready'));
      return new Promise<void>((ok, err) => {
        const abort = () => interrupt(round);
        const round: Round = {
          events, announcement, playing, committed: false, drafted: false, sentAudio: false, transcript: '',
          complete(error) {
            if (active !== round) return;
            active = undefined;
            stop.removeEventListener('abort', abort);
            if (!waiting || waiting.round === round) clearTimeout(timer);
            if (error) err(error); else ok();
          },
        };
        active = round;
        stop.addEventListener('abort', abort, { once: true });
        request(round);
      });
    }
    function listen(events: GrokTurn): LiveInput {
      if (active) interrupt(active);
      recording?.cancel();
      const input: LiveInput = {
        push(pcm) {
          if (recording !== input || !pcm.length || closed) return;
          const audio = bytesToBase64(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));
          send({ type: 'input_audio_buffer.append', audio });
        },
        cancel() {
          if (recording !== input) return;
          recording = undefined;
          send({ type: 'input_audio_buffer.clear' });
        },
        finish(stop) {
          if (recording !== input || closed) return Promise.reject(Error('cancelled'));
          if (stop.aborted) { input.cancel(); return Promise.reject(Error('cancelled')); }
          recording = undefined;
          return respond(stop, events.playing, events);
        },
      };
      recording = input;
      return input;
    }
    async function tool(round: Round, call: Tool): Promise<ToolResult> {
      const events = round.events;
      if (!events || call.args.length > 16384) return 'unavailable';
      let args;
      try { args = JSON.parse(call.args); } catch { return 'unavailable'; }
      if (!args || typeof args !== 'object' || Array.isArray(args)) return 'unavailable';
      if (call.name === 'task_status' && !Object.keys(args).length) return events.status();
      if (call.name !== 'draft_instruction' || Object.keys(args).length !== 1 || typeof args.text !== 'string' ||
          !args.text.trim() || args.text.length > 4000 || round.drafted) return 'unavailable';
      round.drafted = true;
      return events.draft(args.text.trim());
    }
    async function finish(state: ResponseState, status: unknown) {
      const { round, tools } = state;
      if (state.cancelled) {
        if (active) request(active);
        return;
      }
      if (active !== round) return;
      if (status && status !== 'completed') {
        speaker.clear();
        round.complete(Error('response_failed'));
        return;
      }
      // response.done is a network event. Wait for the last audible sample
      // before continuing a tool turn. An interruption invalidates async reads.
      await speaker.drained();
      if (active !== round) return;
      if (!tools.size) {
        round.complete(!round.sentAudio && !round.events?.quiet() ? Error('no_audio') : undefined);
        return;
      }
      if (!round.events || round.announcement !== undefined) return round.complete(Error('tool_limit'));
      const results: ToolResult[] = [];
      for (const [callId, call] of tools) {
        const result = await tool(round, call);
        if (active !== round || !current()) return;
        results.push(result);
        send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: callId,
          output: JSON.stringify({ status: result }) } });
      }
      // Speak the same receipt the caller sees. The model must not upgrade
      // "picked up" to "using tools" or a local draft to a dispatched task.
      if (active !== round || !current()) return;
      round.announcement = round.events.receipt(results);
      round.events.caption(round.announcement);
      if (round.events.quiet()) return round.complete();
      round.sentAudio = false;
      request(round);
    }
    function message(m: {
      type?: string; session?: SessionAck; response?: { id?: string; status?: string };
      response_id?: string; item_id?: string; call_id?: string; name?: string; arguments?: string;
      transcript?: string; delta?: string;
    }) {
      if (!current() || !m || m.type === 'error') return fail();
      if (m.type === 'session.updated') {
        if (!acceptsAudio(m.session)) return fail();
        if (ready) return;
        ready = true;
        clearTimeout(timer);
        resolve({ listen, close, announce: (text, stop, playing) => respond(stop, playing, undefined, text) });
        return;
      }
      const state = waiting;
      if (!state) return;
      const { round } = state;
      if (m.type === 'input_audio_buffer.committed' && !state.cancelled && typeof m.item_id === 'string') {
        round.itemId = m.item_id;
        return;
      }
      if (m.type === 'conversation.item.input_audio_transcription.completed' ||
          m.type === 'conversation.item.input_audio_transcription.updated') {
        if (!state.cancelled && round.itemId && m.item_id === round.itemId && typeof m.transcript === 'string') {
          round.events?.heard(m.transcript.slice(0, 4000));
        }
        return;
      }
      const id = m.response_id ?? m.response?.id;
      if (typeof id !== 'string' || !id || retired.has(id)) return;
      if (m.type === 'response.created' && !state.id) {
        state.id = id;
        if (state.cancelled) send({ type: 'response.cancel' });
        return;
      }
      if (state.id !== id) return;
      if (m.type === 'response.done') {
        waiting = undefined;
        retired.add(id);
        if (retired.size > 512) return fail();
        if (state.cancelled) clearTimeout(timer); else guard(32_000);
        void finish(state, m.response?.status).catch(fail);
        return;
      }
      if (state.cancelled || active !== round) return;
      if (m.type === 'response.output_audio.delta' || m.type === 'response.audio.delta') {
        if (typeof m.delta !== 'string' || !m.delta || m.delta.length > 256 * 1024) return fail();
        if (round.events?.quiet()) return;
        const bytes = base64ToBytes(m.delta);
        if (!bytes.length || bytes.length % 2) return fail();
        guard(16_000);
        speaker.enqueue(new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2), () => {
          if (active === round && !round.sentAudio) { round.sentAudio = true; round.playing(); }
        });
      } else if (round.events && round.announcement === undefined && (m.type === 'response.output_audio_transcript.delta' || m.type === 'response.audio_transcript.delta')) {
        if (typeof m.delta !== 'string' || round.transcript.length + m.delta.length > 12000) return fail();
        round.transcript += m.delta;
        round.events.caption(round.transcript);
      } else if (round.events && round.announcement === undefined && m.type === 'response.function_call_arguments.done') {
        const key = m.call_id;
        if (typeof key !== 'string' || !key || key.length > 256 || handled.has(key) ||
            typeof m.name !== 'string' || typeof m.arguments !== 'string') return;
        if (state.tools.size >= 4) return fail();
        handled.add(key);
        state.tools.set(key, { name: m.name, args: m.arguments });
      }
    }

    signal.addEventListener('abort', close, { once: true });
    guard(12_000);
    ws.onerror = ws.onclose = fail;
    ws.onopen = () => send(configuration(english));
    ws.onmessage = event => {
      try {
        if (typeof event.data !== 'string' || event.data.length > 512 * 1024) return fail();
        message(JSON.parse(event.data));
      } catch { fail(); }
    };
  });
}
