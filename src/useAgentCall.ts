import { useEffect, useRef, useState } from 'react';
import { controlVoiceTask, createDashboardRequestId, fetchHubNode, fetchTaskInspection, fetchTasks, sendTaskInCurrentNetwork, type HubConfig } from './api';
import { getHubVoiceSnapshot, refreshHubVoiceConfig, subscribeHubVoice } from './hub-voice';
import { subscribeVoiceCredentials } from './voice-credentials';
import { chatForeground, useChatForeground } from './chat-foreground';
import { getCallSpeech, type CallSpeech } from './call-media';
import { CallSession, initialLive } from './call-session';
import { useVoiceRecorder } from './useVoiceRecorder';
import type { CallTransport } from './call-tasks';

export type CallProps = {
  cfg: HubConfig;
  alias: string;
  nodeId?: string | null;
  desktop: boolean;
  onEnd(): void;
  onRefresh(): void;
  onDraft(text: string): void;
  onSettings?: () => void;
};

type Stage = 'checking' | 'ready' | 'needAsr' | 'unsupported' | 'targetError' | 'inUse' | 'connecting' | 'live' | 'closed';
type Ready = { nodeId: string; speech: CallSpeech; net: CallTransport };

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
  };
}

export function useAgentCall(props: CallProps) {
  const { cfg, alias, nodeId } = props;
  const handlers = useRef(props);
  handlers.current = props;
  const recorder = useVoiceRecorder(true, () => pause());
  const mic = useRef(recorder);
  mic.current = recorder;
  const foreground = useChatForeground();
  const counter = useRef(0);
  const active = useRef<CallSession | null>(null);
  const releaseLock = useRef<(() => void) | null>(null);
  const ready = useRef<Ready | null>(null);
  const [stage, setStage] = useState<Stage>('checking');
  const [live, setLive] = useState(initialLive);
  const [attempt, setAttempt] = useState(0);

  function disconnect() {
    counter.current++;
    active.current?.close();
    active.current = null;
    if (releaseLock.current) {
      mic.current.setChunkListener(null);
      mic.current.discard();
      releaseLock.current();
      releaseLock.current = null;
    }
  }

  function end() { disconnect(); handlers.current.onEnd(); }
  function pause() { disconnect(); setLive(initialLive); setStage('closed'); }

  useEffect(() => {
    ready.current = null;
    setLive(initialLive);
    const generation = ++counter.current;
    setStage('checking');
    const net = transport(cfg, alias);
    const init = async () => {
      if (!mic.current.supported) { setStage('unsupported'); return; }
      if (!getHubVoiceSnapshot().loaded) await refreshHubVoiceConfig().catch(() => {});
      const speech = await getCallSpeech(cfg);
      if (generation !== counter.current) return;
      if (!speech) { setStage('needAsr'); return; }
      const found = await net.identify();
      if (generation !== counter.current) return;
      const expected = handlers.current.nodeId;
      if (!found || (expected && found !== expected)) { setStage('targetError'); return; }
      ready.current = { speech, nodeId: found, net };
      setStage('ready');
    };
    void init().catch(() => { if (generation === counter.current) setStage('targetError'); });
    const off = subscribeHubVoice(() => {
      if (ready.current && !ready.current.speech.current()) end();
    });
    const personal = subscribeVoiceCredentials(() => { if (ready.current) end(); });
    return () => { off(); personal(); disconnect(); };
  }, [cfg.serverUrl, cfg.profileId, cfg.networkId, cfg.token, cfg.username, alias, attempt]);

  useEffect(() => {
    if (nodeId && ready.current && ready.current.nodeId !== nodeId) end();
    else if (!foreground && active.current) pause();
  }, [foreground, nodeId, stage]);

  async function start() {
    const data = ready.current;
    if (!data || stage !== 'ready' || !foreground || releaseLock.current) return;
    if (!data.speech.current()) { end(); return; }
    const generation = ++counter.current;
    setStage('connecting');
    const unlock = await acquireCall();
    if (generation !== counter.current) { unlock?.(); return; }
    if (!unlock) { setStage('inUse'); return; }
    releaseLock.current = unlock;
    const result = await mic.current.start();
    if (generation !== counter.current) return;
    if (!result.ok) { disconnect(); setStage('unsupported'); return; }
    if (!chatForeground() || !data.speech.current()) { pause(); return; }
    const session = active.current = new CallSession(
      { cfg: { ...cfg }, alias, nodeId: data.nodeId }, data.speech, data.net,
      {
        end, refresh: () => handlers.current.onRefresh(),
        lost: () => { if (generation === counter.current) { disconnect(); setStage('unsupported'); } },
        show: view => {
          if (generation !== counter.current) return;
          setLive(view);
          if (view.since) setStage('live');
        },
      }, !!result.echoCancellation, result.mic, result.output,
    );
    mic.current.setChunkListener(session.feed);
  }

  return {
    stage, live, level: recorder.level, speech: ready.current?.speech, session: active.current,
    start, end, retry: () => setAttempt(n => n + 1),
    settings: () => { end(); props.onSettings?.(); },
    edit: () => { if (live.pending) { end(); props.onDraft(live.pending); } },
  };
}
