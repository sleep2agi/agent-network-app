import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { AudioModule, getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio';
import { androidCallAvailable, iosCallAvailable, openNativeCall } from '../modules/anet-call-audio';
import { controlVoiceTask, createDashboardRequestId, fetchHubNode, fetchTaskInspection, fetchTasks, peekCachedHubNode, sendTaskInCurrentNetwork, type HubConfig } from './api';
import { getHubVoiceSnapshot, refreshHubVoiceConfig, subscribeHubVoice } from './hub-voice';
import { subscribeVoiceCredentials } from './voice-credentials';
import { loadPrimarySpeakerOnly, loadSpeakerProfile } from './voice-prefs';
import { chatForeground, subscribeChatForeground, useChatForeground } from './chat-foreground';
import { getCallSpeech, type CallSpeech } from './call-media';
import { CallSession, initialLive, type LiveView } from './call-session';
import { createCallQueueSources } from './call-task-queue';
import type { CallExit } from './agent-call';
import type { CallTarget, CallTransport } from './call-tasks';
import { layoutGeneration } from './layout-handoff';
import { micApiAvailable, openMicStream, stopStream } from './mic-device';
import { stopAllAudioPlayback } from './attachment-audio-model';
import { acquireCallAudioLock, bindAndroidCallFocus } from './call-audio-lock';
import { unlockWebSpeechAudio } from './SpeechPlayback';
import { streamVoiceRealtime } from './voice-realtime-client';
import { float32ToInt16, levelOf, TARGET_SAMPLE_RATE } from './voice-wav';
import { sameCallAccount, type GlobalCallSnapshot } from './global-call-model';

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

type Stage = 'checking' | 'ready' | 'needAsr' | 'unsupported' | 'targetError' | 'inUse' | 'connecting' | 'live' | 'closed';
type Ready = { nodeId: string; speech: CallSpeech; net: CallTransport };

type Connection = {
  target: CallTarget;
  ready: Ready;
  pushToTalk: boolean;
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
  };
};

// One transient owner per window. A lazy Studio route can commit after the
// chat is gone. Neither the stream nor the credentials leave this module.
const HANDOFF_MS = 2500;
let handoff: {
  call: Connection; layout: number; desktop: boolean; collapsed: boolean;
  expires: number; dispose(): void;
} | undefined;

// #6997 — App-level persistent global call host (active when GlobalCallProvider is mounted).
let globalHostEnabled = false;
let globalCall: {
  call: Connection;
  desktop: boolean;
  collapsed: boolean;
  mounted: boolean;
  minimized: boolean;
  disposeBackground?: () => void;
} | null = null;
let globalSnapCache: GlobalCallSnapshot | null = null;
const globalListeners = new Set<() => void>();

function emitGlobalCall() {
  if (!globalCall || globalCall.call.view.since <= 0) {
    if (globalSnapCache === null) return;
    globalSnapCache = null;
  } else {
    const { call, mounted, minimized } = globalCall;
    globalSnapCache = {
      target: { cfg: call.target.cfg, alias: call.target.alias, nodeId: call.target.nodeId, networkId: call.target.cfg.networkId, since: call.view.since },
      mounted,
      minimized,
      view: call.view,
    };
  }
  for (const fn of [...globalListeners]) fn();
}

function clearGlobalCallEntry(call?: Connection) {
  if (!globalCall || (call && globalCall.call !== call)) return;
  const dispose = globalCall.disposeBackground;
  globalCall = null;
  dispose?.();
  emitGlobalCall();
}

export function setGlobalCallHostEnabled(enabled: boolean) {
  globalHostEnabled = enabled;
  if (!enabled && globalCall && !globalCall.mounted) {
    const { call } = globalCall;
    clearGlobalCallEntry(call);
    release(call);
  }
}

export const getGlobalCallSnapshot = (): GlobalCallSnapshot | null => globalSnapCache;
export const subscribeGlobalCall = (listener: () => void): (() => void) => {
  globalListeners.add(listener);
  return () => { globalListeners.delete(listener); };
};
export const toggleGlobalCallMute = (): void => { globalCall?.call.session?.mute(); };
export const setGlobalCallMinimized = (minimized: boolean): void => {
  if (!globalCall || globalCall.minimized === minimized) return;
  globalCall.minimized = minimized;
  emitGlobalCall();
};
export function endGlobalCall(): void {
  if (!globalCall) return;
  const entry = globalCall;
  if (entry.mounted) { entry.call.owner.end(); return; }
  clearGlobalCallEntry(entry.call);
  release(entry.call);
}
export function endGlobalCallForAccountChange(cfg: HubConfig | null): void {
  if (globalCall && (!cfg || !sameCallAccount(globalCall.call.target.cfg, cfg))) endGlobalCall();
}

function parkGlobalCall(call: Connection, desktop: boolean, collapsed: boolean) {
  if (globalCall && globalCall.call !== call) {
    const prev = globalCall.call;
    clearGlobalCallEntry(prev);
    release(prev);
  }
  const stop = () => { if (globalCall?.call === call) endGlobalCall(); };
  const offForeground = subscribeChatForeground(() => {
    if (globalCall?.call === call) call.session?.setForeground(chatForeground());
  });
  const offVoice = subscribeHubVoice(() => { if (!call.ready.speech.current()) stop(); });
  const offCredentials = subscribeVoiceCredentials(() => {
    if (shouldEndCallOnVoiceCredentialsEvent(call.ready.speech)) stop();
  });
  globalCall?.disposeBackground?.();
  globalCall = {
    call, desktop, collapsed, mounted: false, minimized: globalCall?.minimized ?? false,
    disposeBackground() { offForeground(); offVoice(); offCredentials(); },
  };
  call.owner = { show: emitGlobalCall, level() {}, refresh() {}, end: stop, pause: stop, lost: stop };
  emitGlobalCall();
}

function takeHandoff() {
  const pending = handoff;
  handoff = undefined;
  pending?.dispose();
  return pending;
}

function takeGlobalCall() {
  if (!globalCall || globalCall.mounted) return undefined;
  const entry = globalCall;
  entry.disposeBackground?.();
  entry.disposeBackground = undefined;
  entry.mounted = true;
  entry.minimized = false;
  emitGlobalCall();
  return entry;
}

export function releaseUnclaimedCall() {
  const pending = takeHandoff();
  if (pending) release(pending.call);
}

export function shouldEndCallOnVoiceCredentialsEvent(
  speech: Pick<CallSpeech, 'usesPersonalCredentials' | 'personalCredentialsCurrent'> | null | undefined,
): boolean {
  if (!speech) return false;
  if (speech.usesPersonalCredentials === false) return false;
  if (typeof speech.personalCredentialsCurrent === 'function') return !speech.personalCredentialsCurrent();
  return true;
}

function parkCall(call: Connection, layout: number, desktop: boolean, collapsed: boolean) {
  releaseUnclaimedCall();
  // A second handoff can involve the very same Connection. Only callbacks
  // from this particular gap may release it.
  const expire = () => { if (handoff === pending) releaseUnclaimedCall(); };
  const timer = setTimeout(expire, HANDOFF_MS);
  const offForeground = subscribeChatForeground(() => { if (!chatForeground()) expire(); });
  const offVoice = subscribeHubVoice(() => { if (!call.ready.speech.current()) expire(); });
  const offCredentials = subscribeVoiceCredentials(() => {
    if (shouldEndCallOnVoiceCredentialsEvent(call.ready.speech)) expire();
  });
  const pending = {
    call, layout, desktop, collapsed, expires: Date.now() + HANDOFF_MS,
    dispose() { clearTimeout(timer); offForeground(); offVoice(); offCredentials(); },
  };
  // connectAudio keeps call.view up to date. Native hangup/interruption must
  // still work while there is no mounted component to handle it.
  call.owner = { show() {}, level() {}, refresh() {}, end: expire, pause: expire, lost: expire };
  handoff = pending;
}

export function peekResumableCall(cfg: HubConfig) {
  if (globalCall && !globalCall.mounted) {
    const { target, ready, view } = globalCall.call;
    if (view.since > 0 && ready.speech.current() && sameCallAccount(target.cfg, cfg)) {
      return { alias: target.alias, nodeId: target.nodeId, since: view.since };
    }
  }
  if (!handoff || Date.now() >= handoff.expires || !chatForeground()) return null;
  const { target, ready, view } = handoff.call;
  const from = target.cfg;
  if (view.since <= 0 || !ready.speech.current() || from.serverUrl !== cfg.serverUrl ||
    from.profileId !== cfg.profileId || from.username !== cfg.username ||
    from.networkId !== cfg.networkId || from.token !== cfg.token) return null;
  return { alias: target.alias, nodeId: target.nodeId, since: view.since };
}

export function canResumeCall(cfg: HubConfig, alias: string, desktop: boolean, nodeId?: string | null) {
  const pending = peekResumableCall(cfg);
  if (!pending || pending.alias !== alias) return false;
  const known = nodeId ?? peekCachedHubNode(cfg, { alias })?.node_id;
  if (known) return known === pending.nodeId;
  if (globalCall && !globalCall.mounted && globalCall.call.target.alias === alias) return true;
  if (!handoff) return false;
  // Preserve the existing fold-only fallback when no directory entry exists.
  return handoff.layout !== layoutGeneration() || handoff.desktop !== desktop;
}

function notifyDesktopCallActive(active: boolean, alias?: string) {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
  void import('@tauri-apps/api/core')
    .then(({ invoke }) => invoke('set_desktop_call_active', { active, alias: active ? (alias ?? null) : null }))
    .catch(() => {});
}

function release(call: Connection) {
  // Strictly stop in-flight TTS/media players and close session before tearing
  // down native CallCapture / AVAudioSession and releasing the audio lock.
  stopAllAudioPlayback();
  call.session?.close();
  call.audio.abort();
  call.unlock();
  notifyDesktopCallActive(false);
}

const AudioCtx = globalThis.AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
const supported = () => Platform.OS === 'ios' ? iosCallAvailable :
  Platform.OS === 'android' ? androidCallAvailable || !!AudioModule.AudioStream : micApiAvailable() && !!AudioCtx;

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
  let androidBackground: LiveView['androidBackground'] = Platform.OS === 'android' ? 'foreground' : undefined;
  let mic: string | undefined, output: string | undefined;
  let syncInitialAudioInterrupted: (() => void) | undefined;
  if (Platform.OS === 'ios' || Platform.OS === 'android') {
    let permission = await getRecordingPermissionsAsync();
    if (signal.aborted) return;
    if (!permission.granted && permission.canAskAgain) permission = await requestRecordingPermissionsAsync();
    if (signal.aborted || !permission.granted) return;
    if (Platform.OS === 'android' && !chatForeground()) return interrupted();
    let useExpo = Platform.OS === 'android' && !androidCallAvailable;
    if (!useExpo) {
      const device = openNativeCall(
        (pcm, rate, aec) => feed(pcm, rate, 1, aec),
        interrupted,
        false,
        {
          onInterrupted: (paused: boolean) => { call.session?.setAudioInterrupted(paused); },
          onHangup: () => { if (!signal.aborted) call.owner.end(); },
          alias: call.target.alias,
        },
      );
      onStop(() => device.stop());
      const route = await device.ready;
      if (signal.aborted) return;
      if (Platform.OS === 'android' && route.unsupported) {
        device.stop();
        useExpo = true;
      } else {
        mic = route.input;
        output = route.output;
        if (Platform.OS === 'android') {
          androidBackground = route.background ?? 'foreground';
          if (route.background) bindAndroidCallFocus(signal);
        }
      }
    }
    // Only a confirmed native microphone service may keep recording off-screen.
    // Subscribe before starting Expo and check again in case permission UI or
    // a slow native start overlapped the transition to the background.
    if (androidBackground === 'foreground') {
      onStop(subscribeChatForeground(() => { if (!chatForeground()) interrupted(); }));
      if (!chatForeground()) return interrupted();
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
    let trackMuted = track?.muted === true;
    const syncWebAudioInterruption = () => {
      if (signal.aborted) return;
      const state = ctx.state as string;
      call.session?.setAudioInterrupted(trackMuted || state !== 'running');
    };
    syncInitialAudioInterrupted = syncWebAudioInterruption;
    const resumeCaptureCtx = () => {
      if (signal.aborted) return;
      syncWebAudioInterruption();
      const state = ctx.state as string;
      if (state === 'suspended' || state === 'interrupted') {
        void ctx.resume().then(syncWebAudioInterruption, () => {});
      }
    };
    const onStateChange = () => { resumeCaptureCtx(); };
    const onTrackMute = () => { trackMuted = true; syncWebAudioInterruption(); };
    const onTrackUnmute = () => { trackMuted = false; resumeCaptureCtx(); };
    track?.addEventListener?.('mute', onTrackMute);
    track?.addEventListener?.('unmute', onTrackUnmute);
    ctx.addEventListener?.('statechange', onStateChange);
    const offForeground = subscribeChatForeground(() => {
      if (chatForeground()) resumeCaptureCtx();
      else syncWebAudioInterruption();
    });
    const onWindowFocus = () => { resumeCaptureCtx(); };
    const onPageShow = () => { resumeCaptureCtx(); };
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', onWindowFocus);
      window.addEventListener('pageshow', onPageShow);
    }
    onStop(() => {
      track?.removeEventListener?.('mute', onTrackMute);
      track?.removeEventListener?.('unmute', onTrackUnmute);
      ctx.removeEventListener?.('statechange', onStateChange);
      offForeground();
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onWindowFocus);
        window.removeEventListener('pageshow', onPageShow);
      }
      void ctx.close().catch(() => {});
    });
    const source = ctx.createMediaStreamSource(stream);
    const node = ctx.createScriptProcessor(1024, 1, 1);
    onStop(() => { node.onaudioprocess = null; node.disconnect(); source.disconnect(); });
    node.onaudioprocess = e => feed(float32ToInt16(e.inputBuffer.getChannelData(0)), ctx.sampleRate, 1,
      track?.getSettings?.().echoCancellation === true);
    source.connect(node);
    node.connect(ctx.destination);
    if ((ctx.state as string) === 'suspended' || (ctx.state as string) === 'interrupted') {
      await ctx.resume().catch(() => {});
    }
    mic = track?.label;
  }
  const current = () => !signal.aborted && speech.current();
  if (!current()) return;
  call.session = new CallSession(call.target, speech, call.ready.net, {
    show: view => {
      const previous = call.view;
      call.view = androidBackground ? { ...view, androidBackground } : view;
      call.owner.show(call.view, previous);
    },
    end: () => call.owner.end(), refresh: () => call.owner.refresh(), lost: () => call.owner.lost(),
  }, false, mic, output, {
    isForeground: chatForeground, taskQueueSources: createCallQueueSources(call.target), pushToTalk: call.pushToTalk,
  });
  syncInitialAudioInterrupted?.();
}

let inUse = false;
async function acquireCall(): Promise<(() => void) | null> {
  if (inUse) return null;
  const locks = typeof navigator === 'undefined' ? null : navigator.locks;
  // Web Locks include a desktop chat opened in a second window.
  if (locks?.request) return new Promise(resolve => {
    void locks.request('anet-voice-call', { ifAvailable: true }, lock => {
      if (!lock) { resolve(null); return; }
      const releaseAudioLock = acquireCallAudioLock();
      return new Promise<void>(releaseLock => resolve(() => {
        releaseAudioLock();
        releaseLock();
      }));
    }).catch(() => resolve(null));
  });
  inUse = true;
  const releaseAudioLock = acquireCallAudioLock();
  return () => {
    inUse = false;
    releaseAudioLock();
  };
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
    send: (text, request, node, attachments) => sendTaskInCurrentNetwork(pinned, alias, text, request, node, attachments),
    inspect: id => fetchTaskInspection(pinned, id),
    control: (command, signal) => controlVoiceTask(pinned, command, signal),
    recent: async () => (await fetchTasks(pinned, { to_name: alias, from_name: pinned.username, limit: 32, skipStats: true })).tasks,
    canRealtime: () => getHubVoiceSnapshot().voiceRealtimeV1 === true,
    canHubVision: () => getHubVoiceSnapshot().voiceVisionV1 === true,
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
        ...(req.visionFrame ? { visionFrame: req.visionFrame } : {}),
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
  const [, setVoiceCapsTick] = useState(0);

  function disconnect() {
    counter.current++;
    const call = active.current;
    active.current = null;
    if (call) {
      clearGlobalCallEntry(call);
      release(call);
    }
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
    show: (view, previous) => {
      // Reveal a new decision or playback error, not a restored snapshot.
      if (previous && ((view.pending && view.pending !== previous.pending) ||
        (view.playbackFailed && !previous.playbackFailed) || (view.stopTarget && !previous.stopTarget) ||
        (previous.retake === 'active' && view.retake !== 'active'))) handlers.current.onCollapse(false);
      setLive(view);
      if (view.since) {
        setStage('live');
        if (globalHostEnabled && active.current) {
          if (!globalCall || globalCall.call !== active.current) {
            globalCall = { call: active.current, desktop, collapsed: handlers.current.collapsed, mounted: true, minimized: false };
          } else {
            globalCall.mounted = true;
          }
          emitGlobalCall();
        }
      }
    },
  };

  useLayoutEffect(() => {
    const layout = layoutGeneration();
    ready.current = null;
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
      // Resolve the local speaker filter before the very first utterance.
      const [speech] = await Promise.all([
        getCallSpeech(cfg), loadPrimarySpeakerOnly().catch(() => false), loadSpeakerProfile().catch(() => null),
      ]);
      if (generation !== counter.current) return;
      if (!speech) { setStage('needAsr'); return; }
      const found = await net.identify();
      if (generation !== counter.current) return;
      const expected = handlers.current.nodeId;
      if (!found || (expected && found !== expected)) { setStage('targetError'); return; }
      ready.current = { speech, nodeId: found, net };
      setStage('ready');
    };
    const pending = canResumeCall(cfg, alias, desktop, nodeId)
      ? (takeGlobalCall() ?? takeHandoff())
      : undefined;
    if (pending) {
      const call = active.current = pending.call;
      handlers.current.onCollapse(pending.collapsed);
      ready.current = call.ready;
      call.owner = owner;
      owner.show(call.view);
    } else {
      // If the exact transfer expired between the parent's peek and this
      // layout effect, never enter 'ready' and auto-dial on its behalf.
      const lost = handoff?.call.target.alias === alias && handoff.call.target.nodeId === nodeId;
      releaseUnclaimedCall();
      if (lost) setStage('closed');
      else void init().catch(() => { if (generation === counter.current) setStage('targetError'); });
    }
    const off = subscribeHubVoice(() => {
      setVoiceCapsTick(n => n + 1);
      if (!ready.current || ready.current.speech.current()) return;
      end();
    });
    const personal = subscribeVoiceCredentials(() => {
      if (ready.current && shouldEndCallOnVoiceCredentialsEvent(ready.current.speech)) end();
    });
    return () => {
      off();
      personal();
      const call = active.current;
      if (call && call.view.since > 0 && call.ready.speech.current()) {
        if (globalHostEnabled) {
          active.current = null;
          parkGlobalCall(call, desktop, handlers.current.collapsed);
        } else if (chatForeground()) {
          active.current = null;
          parkCall(call, layout, desktop, handlers.current.collapsed);
        }
      }
      disconnect();
    };
  }, [cfg.serverUrl, cfg.profileId, cfg.networkId, cfg.token, cfg.username, alias, desktop, attempt]);

  useLayoutEffect(() => {
    if (nodeId && ready.current && ready.current.nodeId !== nodeId) end();
  }, [nodeId, stage]);

  useEffect(() => {
    active.current?.session?.setForeground(foreground);
  }, [foreground]);

  async function start(manual = false, pushToTalk = false) {
    const data = ready.current;
    if (!data || stage !== 'ready' || !foreground || active.current) return;
    if (!data.speech.current()) { end(); return; }
    // Unlock shared Web AudioContext synchronously inside the Start Call tap gesture.
    unlockWebSpeechAudio();
    const generation = ++counter.current;
    setStage('connecting');
    const unlock = await acquireCall();
    if (generation !== counter.current) { unlock?.(); return; }
    if (!unlock) { setStage('inUse'); return; }
    const call: Connection = {
      target: { cfg: { ...cfg }, alias, nodeId: data.nodeId },
      owner, ready: data, pushToTalk, audio: new AbortController(), unlock, view: initialLive,
    };
    active.current = call;
    notifyDesktopCallActive(true, alias);
    await connectAudio(call).catch(() => {});
    if (manual && call.session) call.session.setManual(true);
    if (generation !== counter.current || call.session) return;
    if (!data.speech.current()) pause();
    else owner.lost();
  }

  return {
    stage, live, level,
    nodeId: ready.current?.nodeId ?? null,
    speech: ready.current && {
      input: ready.current.speech.input,
      output: ready.current.speech.output,
      canSend: ready.current.speech.canSend,
      canRealtime: ready.current.net.canRealtime?.() === true,
      canHubVision: ready.current.net.canHubVision?.() === true,
    },
    session: active.current?.session,
    start, end, retry: () => setAttempt(n => n + 1),
    settings: () => { end(); props.onSettings?.(); },
    edit: () => { if (live.pending) { end(); props.onDraft(live.pending); } },
  };
}
