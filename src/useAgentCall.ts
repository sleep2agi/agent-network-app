import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { AudioModule, getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio';
import { androidCallAvailable, iosCallAvailable, nativeCallPlaybackAvailable, openNativeCall } from '../modules/anet-call-audio';
import { controlVoiceTask, createDashboardRequestId, fetchHubNode, fetchTaskInspection, fetchTasks, sendTaskInCurrentNetwork, type HubConfig } from './api';
import { appFetch } from './app-fetch';
import { captureSpeech, fetchHubVoiceConfig, getHubVoiceSnapshot, refreshHubVoiceConfig, speechForAccount, subscribeHubVoice } from './hub-voice';
import { issueGrokVoice, type SpeechUse } from './hub-speech-api';
import { connectGrokVoice, type CallSpeaker } from './grok-realtime';
import { webCallSpeaker } from './call-speaker';
import { currentLanguage } from './i18n';
import { subscribeVoiceCredentials } from './voice-credentials';
import { loadPrimarySpeakerOnly, loadSpeakerProfile } from './voice-prefs';
import { chatForeground, useChatForeground } from './chat-foreground';
import { getCallSpeech, type CallSpeech } from './call-media';
import { CallSession, initialLive, type LiveView } from './call-session';
import type { CallExit } from './agent-call';
import type { CallTarget, CallTransport } from './call-tasks';
import { layoutGeneration } from './layout-handoff';
import { micApiAvailable, openMicStream, stopStream } from './mic-device';
import { stopAllAudioPlayback } from './attachment-audio-model';
import { streamVoiceRealtime } from './voice-realtime-client';
import { float32ToInt16, levelOf, TARGET_SAMPLE_RATE } from './voice-wav';

export type CallProps = {
  cfg: HubConfig;
  alias: string;
  nodeId?: string | null;
  desktop: boolean;
  collapsed: boolean;
  onCollapse(value: boolean): void;
  onEnd(outcome?: CallExit): void;
  onRefresh(): void;
  onDraft(text: string): void;
  onSettings?: () => void;
};

type Stage = 'checking' | 'ready' | 'needAsr' | 'unsupported' | 'targetError' | 'inUse' | 'connecting' | 'live' | 'closed'
  | 'grokLost' | 'grokDenied' | 'grokLimited';
type GrokRoute = Pick<CallSpeech, 'current' | 'canSend' | 'input' | 'output'> & { permission: SpeechUse };
type Route = CallSpeech | GrokRoute;
type Ready = { nodeId: string; speech: Route; alternate?: Route; net: CallTransport };

function liveRoute(cfg: HubConfig): GrokRoute | null {
  if ((Platform.OS === 'ios' || Platform.OS === 'android') && !nativeCallPlaybackAvailable) return null;
  const grant = captureSpeech('grok');
  if (!grant) return null;
  const current = () => speechForAccount(cfg) && grant.current() && getHubVoiceSnapshot().voiceTasks === true;
  return current() ? { current, canSend: true, permission: grant, input: 'Grok Voice', output: 'Grok Voice' } : null;
}

type Connection = {
  target: CallTarget;
  ready: Ready;
  audio: AbortController;
  unlock(): void;
  session?: CallSession;
  view: LiveView;
  owner: {
    show(view: LiveView, previous?: LiveView): void;
    level(value: number): void;
    refresh(): void;
    end(): void;
    pause(): void;
    lost(): void;
    disconnected(error?: unknown): void;
  };
};

// Only bridge the unmount/mount pair in a single layout commit. Nothing is
// persisted in the draft store and a different chat cannot adopt an open mic.
let handoff: { call: Connection; layout: number; desktop: boolean; collapsed: boolean } | undefined;
export function canResumeCall(cfg: HubConfig, alias: string, desktop: boolean, nodeId?: string | null) {
  // Phone ↔ tablet bumps the layout generation. The desktop breakpoint
  // changes the shell instead and deliberately leaves the generation alone.
  if (!handoff || (handoff.layout === layoutGeneration() && handoff.desktop === desktop)) return false;
  const { target } = handoff.call;
  return target.alias === alias && (!nodeId || target.nodeId === nodeId) &&
    target.cfg.serverUrl === cfg.serverUrl && target.cfg.profileId === cfg.profileId &&
    target.cfg.username === cfg.username && target.cfg.networkId === cfg.networkId && target.cfg.token === cfg.token;
}

function release(call: Connection) {
  call.audio.abort();
  call.session?.close();
  call.unlock();
}

const AudioCtx = globalThis.AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
const supported = () => Platform.OS === 'ios' ? iosCallAvailable :
  Platform.OS === 'android' ? androidCallAvailable || !!AudioModule.AudioStream : micApiAvailable() && !!AudioCtx;

// A cached setting can keep the preferences page readable offline. It must
// not extend a paid call after the Hub can no longer confirm access.
function watchPermission(call: Connection, permission: SpeechUse) {
  const { signal } = call.audio;
  let expire: ReturnType<typeof setTimeout> | undefined;
  const timer = setInterval(() => {
    if (signal.aborted) return;
    if (!permission.current()) { call.owner.disconnected(Error('voice_changed')); return; }
    let fresh = false;
    expire = setTimeout(() => {
      if (!signal.aborted) call.owner.disconnected();
    }, 8000);
    void fetchHubVoiceConfig(permission.cfg, {
      fetchImpl: async (url, init) => {
        const response = await appFetch(url, { ...init, signal, cache: 'no-store' });
        fresh = [401, 403].includes(response.status);
        return {
          status: response.status,
          async json() {
            const body = await response.json();
            fresh = true;
            return body;
          },
        };
      },
    }).then(snapshot => {
      if (signal.aborted) return;
      const now = snapshot.speech?.grok;
      const { cfg, grant } = permission;
      if (!fresh) call.owner.disconnected();
      else if (!snapshot.voiceTasks || !now?.available || snapshot.speech?.networkId !== cfg.networkId ||
        now.revision !== grant.revision || now.host !== grant.host || now.model !== grant.model) {
        call.owner.disconnected(Error('voice_changed'));
      }
    }).catch(() => { if (!signal.aborted) call.owner.disconnected(); }).finally(() => clearTimeout(expire));
  }, 30_000);
  signal.addEventListener('abort', () => { clearInterval(timer); clearTimeout(expire); }, { once: true });
}

// A normal dictation recorder is owned by its React component. Here the
// connection owns the stream so a fold never stops or reopens the microphone.
async function connectAudio(call: Connection) {
  const { signal } = call.audio;
  const onStop = (stop: () => void) => signal.addEventListener('abort', stop, { once: true });
  let sampled = 0;
  function feed(pcm: Int16Array, rate: number, channels = 1, echoCancellation = false) {
    if (signal.aborted || !call.session) return;
    call.session.feed(pcm, rate, channels, echoCancellation);
    const now = Date.now();
    if (now - sampled >= 100) { sampled = now; call.owner.level(levelOf(pcm)); }
  }
  const interrupted = () => { if (!signal.aborted) call.owner.pause(); };
  stopAllAudioPlayback();
  const { speech } = call.ready;
  const live = 'permission' in speech;
  let speaker: CallSpeaker | undefined;
  let mic: string | undefined, output: string | undefined;
  if (Platform.OS === 'ios' || Platform.OS === 'android') {
    let permission = await getRecordingPermissionsAsync();
    if (signal.aborted) return;
    if (!permission.granted && permission.canAskAgain) permission = await requestRecordingPermissionsAsync();
    if (signal.aborted || !permission.granted) return;
    let useExpo = Platform.OS === 'android' && !androidCallAvailable;
    if (!useExpo) {
      const device = openNativeCall((pcm, rate, aec) => feed(pcm, rate, 1, aec), interrupted, live);
      onStop(() => device.stop());
      const route = await device.ready;
      if (signal.aborted) return;
      if (Platform.OS === 'android' && route.unsupported) {
        device.stop();
        if (live) return;
        useExpo = true;
      } else {
        mic = route.input;
        output = route.output;
        speaker = device.speaker;
      }
    }
    if (useExpo) {
      const stream = new AudioModule.AudioStream({ sampleRate: TARGET_SAMPLE_RATE, channels: 1, encoding: 'int16' });
      onStop(() => {
        try { stream.stop(); } catch { /* may still be starting */ }
        stream.release();
      });
      stream.addListener('audioStreamBuffer', buf => {
        feed(new Int16Array(buf.data.slice(0)), buf.sampleRate || TARGET_SAMPLE_RATE, buf.channels || 1);
      });
      await stream.start();
    }
  } else {
    if (!AudioCtx) return;
    const { stream } = await openMicStream();
    if (signal.aborted) { stopStream(stream); return; }
    onStop(() => stopStream(stream));
    const track = stream.getAudioTracks()[0];
    track?.addEventListener('ended', interrupted, { once: true });
    const ctx = new AudioCtx();
    onStop(() => { void ctx.close().catch(() => {}); });
    const source = ctx.createMediaStreamSource(stream);
    const node = ctx.createScriptProcessor(1024, 1, 1);
    onStop(() => { node.onaudioprocess = null; node.disconnect(); source.disconnect(); });
    node.onaudioprocess = e => feed(float32ToInt16(e.inputBuffer.getChannelData(0)), ctx.sampleRate, 1,
      track?.getSettings?.().echoCancellation === true);
    source.connect(node);
    node.connect(ctx.destination);
    if (ctx.state === 'suspended') await ctx.resume();
    if (live && !signal.aborted && ctx.state === 'running') speaker = webCallSpeaker(ctx, interrupted);
    mic = track?.label;
  }
  const current = () => !signal.aborted && chatForeground() && speech.current();
  if (!current()) return;
  let link: ConstructorParameters<typeof CallSession>[1];
  if (live) {
    if (!speaker) return;
    // Request a short-lived credential only after the chosen device is open.
    // A reconnect is always another explicit tap, never a paid background retry.
    try {
      const secret = await issueGrokVoice(speech.permission, signal);
      if (!current()) return;
      const realtime = await connectGrokVoice({
        secret, model: speech.permission.grant.model, english: currentLanguage() === 'en',
        speaker, signal, current, lost: () => call.owner.disconnected(),
      });
      if (!current()) { realtime.close(); return; }
      link = { current, canSend: true, realtime };
      watchPermission(call, speech.permission);
    } catch (error) {
      if (!signal.aborted) call.owner.disconnected(error);
      return;
    }
  } else link = speech;
  call.session = new CallSession(call.target, link, call.ready.net, {
    show: view => { const previous = call.view; call.view = view; call.owner.show(view, previous); },
    end: () => call.owner.end(), refresh: () => call.owner.refresh(), lost: () => call.owner.lost(),
  }, false, mic, output);
}

let inUse = false;
async function acquireCall(): Promise<(() => void) | null> {
  if (inUse) return null;
  const locks = typeof navigator === 'undefined' ? null : navigator.locks;
  // Web Locks include a desktop chat opened in a second window.
  if (locks?.request) return new Promise(resolve => {
    void locks.request('anet-voice-call', { ifAvailable: true }, lock => {
      if (!lock) { resolve(null); return; }
      return new Promise<void>(release => resolve(release));
    }).catch(() => resolve(null));
  });
  inUse = true;
  return () => { inUse = false; };
}

function transport(cfg: HubConfig, alias: string): CallTransport {
  const pinned = { ...cfg };
  return {
    requestId: createDashboardRequestId,
    async identify() {
      if (!pinned.networkId) return null;
      const { node, matches } = await fetchHubNode(pinned, { alias, force: true });
      return matches.length === 1 && node?.alias === alias ? node.node_id : null;
    },
    send: (text, request, node) => sendTaskInCurrentNetwork(pinned, alias, text, request, node),
    inspect: id => fetchTaskInspection(pinned, id),
    control: (command, signal) => controlVoiceTask(pinned, command, signal),
    recent: async () => (await fetchTasks(pinned, { to_name: alias, from_name: pinned.username, limit: 32, skipStats: true })).tasks,
    canRealtime: () => getHubVoiceSnapshot().voiceRealtimeV1 === true,
    realtime: (req, handlers, signal) => streamVoiceRealtime(
      pinned,
      {
        networkId: pinned.networkId || '',
        alias,
        nodeId: req.nodeId,
        text: req.text,
        clientRequestId: req.requestId,
        turns: req.turns,
        dispatchMode: req.dispatchMode,
      },
      handlers,
      { signal },
    ),
  };
}

export function useAgentCall(props: CallProps) {
  const { cfg, alias, nodeId, desktop } = props;
  const handlers = useRef(props);
  handlers.current = props;
  const [level, setLevel] = useState(0);
  const foreground = useChatForeground();
  const counter = useRef(0);
  const active = useRef<Connection | null>(null);
  const ready = useRef<Ready | null>(null);
  const [stage, setStage] = useState<Stage>('checking');
  const [live, setLive] = useState(initialLive);
  const [attempt, setAttempt] = useState(0);
  const [grok, setGrok] = useState(false);

  function chooseLive(selected: boolean) {
    const data = ready.current;
    if (stage !== 'ready' || !data?.alternate || active.current || selected === grok) return;
    if (!data.alternate.current()) { setAttempt(n => n + 1); return; }
    ready.current = { ...data, speech: data.alternate, alternate: data.speech };
    setGrok(selected);
  }

  function disconnect() {
    counter.current++;
    const call = active.current;
    active.current = null;
    if (call) release(call);
  }

  function end() {
    const outcome = active.current?.session?.outcome;
    disconnect();
    handlers.current.onEnd(outcome);
  }
  function pause() { disconnect(); setLive(initialLive); setStage('closed'); }
  const owner: Connection['owner'] = {
    end, pause, level: setLevel, refresh: () => handlers.current.onRefresh(),
    lost: () => { disconnect(); setStage('unsupported'); },
    disconnected: error => {
      // Keep only a review draft from this chat, never an in-flight send.
      const view = active.current?.view;
      const pending = view && !view.uncertain && view.input !== 'sending' ? view.pending : '';
      disconnect();
      ready.current = null;
      handlers.current.onCollapse(false);
      setLive(pending ? { ...initialLive, pending } : initialLive);
      const message = error instanceof Error ? error.message : '';
      setStage(message === 'permission_denied' || message === 'voice_changed' ? 'grokDenied'
        : message === 'rate_limited' ? 'grokLimited' : 'grokLost');
    },
    show: (view, previous) => {
      // Reveal a new decision or playback error, not a restored snapshot.
      if (previous && ((view.pending && view.pending !== previous.pending) ||
        (view.playbackFailed && !previous.playbackFailed) || (view.stopTarget && !previous.stopTarget) ||
        (previous.retake === 'active' && view.retake !== 'active'))) handlers.current.onCollapse(false);
      setLive(view);
      if (view.since) setStage('live');
    },
  };

  useLayoutEffect(() => {
    const layout = layoutGeneration();
    ready.current = null;
    setGrok(false);
    setLive(initialLive);
    const generation = ++counter.current;
    setStage('checking');
    const net = transport(cfg, alias);
    const init = async () => {
      if (!supported()) { setStage('unsupported'); return; }
      const snap = getHubVoiceSnapshot();
      if (attempt || !snap.loaded || !snap.voiceRealtimeV1) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          refreshHubVoiceConfig(cfg, { force: true }).catch(() => {}),
          new Promise<void>(resolve => { timer = setTimeout(resolve, 2500); }),
        ]).finally(() => clearTimeout(timer));
        if (generation !== counter.current) return;
      }
      void loadPrimarySpeakerOnly().catch(() => {});
      void loadSpeakerProfile().catch(() => {});
      const standard = await getCallSpeech(cfg);
      const realtime = liveRoute(cfg);
      const speech = standard ?? realtime;
      if (generation !== counter.current) return;
      if (!speech) { setStage('needAsr'); return; }
      const found = await net.identify();
      if (generation !== counter.current) return;
      const expected = handlers.current.nodeId;
      if (!found || (expected && found !== expected)) { setStage('targetError'); return; }
      ready.current = { speech, nodeId: found, net, alternate: standard && realtime ? realtime : undefined };
      setGrok('permission' in speech);
      setStage('ready');
    };
    if (handoff && canResumeCall(cfg, alias, desktop, nodeId) && chatForeground() && handoff.call.ready.speech.current()) {
      const call = active.current = handoff.call;
      handlers.current.onCollapse(handoff.collapsed);
      handoff = undefined;
      ready.current = call.ready;
      setGrok('permission' in call.ready.speech);
      call.owner = owner;
      owner.show(call.view);
    } else {
      void init().catch(() => { if (generation === counter.current) setStage('targetError'); });
    }
    const off = subscribeHubVoice(() => {
      if (!ready.current || ready.current.speech.current()) return;
      if (active.current && 'permission' in ready.current.speech) owner.disconnected(Error('voice_changed'));
      else end();
    });
    const personal = subscribeVoiceCredentials(() => { if (ready.current) end(); });
    return () => {
      off();
      personal();
      const call = active.current;
      if (call?.view.since && chatForeground()) {
        handoff = { call, layout, desktop, collapsed: handlers.current.collapsed };
        active.current = null;
        // Layout effects claim the stream before the next microtask. If the
        // chat actually went away (or changed identity), release immediately.
        queueMicrotask(() => {
          if (handoff?.call === call) { handoff = undefined; release(call); }
        });
      }
      disconnect();
    };
  }, [cfg.serverUrl, cfg.profileId, cfg.networkId, cfg.token, cfg.username, alias, desktop, attempt]);

  useEffect(() => {
    if (nodeId && ready.current && ready.current.nodeId !== nodeId) end();
    else if (!foreground && active.current) pause();
  }, [foreground, nodeId, stage]);

  async function start(manual = false) {
    const data = ready.current;
    if (!data || stage !== 'ready' || !foreground || active.current) return;
    if (!data.speech.current()) { end(); return; }
    const generation = ++counter.current;
    setStage('connecting');
    const unlock = await acquireCall();
    if (generation !== counter.current) { unlock?.(); return; }
    if (!unlock) { setStage('inUse'); return; }
    const call: Connection = {
      target: { cfg: { ...cfg }, alias, nodeId: data.nodeId },
      owner, ready: data, audio: new AbortController(), unlock, view: initialLive,
    };
    active.current = call;
    await connectAudio(call).catch(() => {});
    if (manual && call.session) call.session.setManual(true);
    if (generation !== counter.current || call.session) return;
    if (!chatForeground() || !data.speech.current()) pause();
    else owner.lost();
  }

  return {
    stage, live, level, grok, chooseLive, alternate: !!ready.current?.alternate,
    speech: ready.current && { input: ready.current.speech.input, output: ready.current.speech.output,
      canSend: ready.current.speech.canSend },
    session: active.current?.session,
    start, end, retry: () => setAttempt(n => n + 1),
    settings: () => { end(); props.onSettings?.(); },
    edit: () => { if (live.pending) { end(); props.onDraft(live.pending); } },
  };
}
