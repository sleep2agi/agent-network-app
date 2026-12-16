import type { HubConfig } from './api';
import { providerFetch, providerWriteTransportAllowed } from './daemon-provider-management-api';
import { captureSpeech, refreshHubVoiceConfig, speechForAccount, type SpeechChannel } from './hub-voice';

export type SpeechBinding = {
  revision: string; enabled: boolean; ready: boolean;
  audience: 'members' | 'selected' | 'admins'; user_ids: string[];
  source: string; source_revision: string; model: string; voice: string;
};
export type SpeechSource = { id: string; label: string; host: string; revision: string; models: string[] };
export type VoicePanel = Record<SpeechChannel, SpeechBinding | null> & {
  direct: boolean; doubao_configured: boolean; doubao_revision: string; network_id: string;
  members: { user_id: string; username: string; display_name?: string }[];
  sources: SpeechSource[];
};
export type SpeechUse = NonNullable<ReturnType<typeof captureSpeech>>;

async function request(cfg: HubConfig, method: 'GET' | 'PUT' | 'POST', payload?: object, signal?: AbortSignal) {
  if (!cfg.networkId || !cfg.token || !providerWriteTransportAllowed(cfg.serverUrl)) throw Error('permission_denied');
  const path = cfg.serverUrl.replace(/\/+$/, '') + '/api/voice/models?network_id=' + encodeURIComponent(cfg.networkId);
  const abort = new AbortController();
  const stop = () => abort.abort();
  const timer = setTimeout(stop, method === 'POST' ? 32_000 : 12_000);
  signal?.addEventListener('abort', stop);
  try {
    if (signal?.aborted) throw Error('cancelled');
    const response = await providerFetch(path, {
      method, headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + cfg.token },
      body: payload ? JSON.stringify(payload) : undefined, signal: abort.signal,
    }, true);
    const data = await response.json().catch(() => null);
    if (abort.signal.aborted) throw Error('timed_out');
    if ([404, 405, 501].includes(response.status) || (response.ok && !data)) throw Error('unsupported');
    if (response.status === 401 || response.status === 403) throw Error('permission_denied');
    if (!response.ok || data?.ok !== true) throw Error(typeof data?.error === 'string' ? data.error : 'voice_unavailable');
    if (data.network_id !== cfg.networkId) throw Error('voice_changed');
    return data;
  } catch (error) {
    if (abort.signal.aborted) throw Error(signal?.aborted ? 'cancelled' : 'timed_out');
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

export async function voicePanel(cfg: HubConfig, change: object | undefined, signal: AbortSignal): Promise<VoicePanel> {
  const data = await request(cfg, change ? 'PUT' : 'GET', change, signal);
  if (!Array.isArray(data.sources) || !Array.isArray(data.members)) throw Error('unsupported');
  if (change && speechForAccount(cfg)) void refreshHubVoiceConfig(undefined, { force: true });
  return data;
}

export async function runSpeechModel(session: SpeechUse, input: string, signal?: AbortSignal): Promise<string> {
  const { channel, cfg, grant, current } = session;
  if (!current() || signal?.aborted) throw Error('voice_changed');
  const body = channel === 'asr' ? { audio: input } : { text: input };
  let data;
  try {
    data = await request(cfg, 'POST', { channel, revision: grant.revision, ...body }, signal);
  } catch (error) {
    if (current() && error instanceof Error && ['permission_denied', 'voice_changed'].includes(error.message)) {
      void refreshHubVoiceConfig(undefined, { force: true });
    }
    throw error;
  }
  if (!current() || signal?.aborted || data.revision !== grant.revision || data.channel !== channel) throw Error('voice_changed');
  if (channel === 'asr' && typeof data.text === 'string' && data.text.trim() && data.text.length <= 16000) return data.text.trim();
  if (channel === 'tts' && data.mime === 'audio/mpeg' && typeof data.audio === 'string' &&
      data.audio.length <= 8_388_608 && /^(?:SUQz|\/\/)[a-zA-Z0-9+/]+=*$/.test(data.audio)) return data.audio;
  throw Error('invalid_response');
}
