import type { HubConfig } from './api';
import { providerFetch, providerWriteTransportAllowed } from './daemon-provider-management-api';
import { commitSettings, decisionSession, currentDecisions, readSettings, readAdvice, type Active, type Scene } from './decision-plugin';

async function request(cfg: HubConfig, method: 'GET'|'PUT'|'POST', payload: object | undefined, signal: AbortSignal) {
  if (!cfg.networkId || !cfg.token || !providerWriteTransportAllowed(cfg.serverUrl)) throw Error('permission_denied');
  const path = cfg.serverUrl.replace(/\/+$/, '') + '/api/plugins/decisions?network_id=' + encodeURIComponent(cfg.networkId);
  const abort = new AbortController();
  const stop = () => abort.abort();
  const timer = setTimeout(stop, 8000);
  signal.addEventListener('abort', stop);
  try {
    if (signal.aborted) throw Error('cancelled');
    const res = await providerFetch(path, { method, headers: {
      'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + cfg.token,
    }, body: payload && JSON.stringify(payload), signal: abort.signal }, method !== 'GET');
    const data = await res.json().catch(() => null);
    if (abort.signal.aborted) throw Error('timed_out');
    if ([404,405,501].includes(res.status) || (res.ok && !data)) throw Error('unsupported');
    if (res.status === 403 || res.status === 401) throw Error('permission_denied');
    if (!res.ok || !data?.ok) throw Error(data?.error || 'failed');
    if (data.network_id !== cfg.networkId) throw Error('plugin_changed');
    return data;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}
export async function manageDecisions(cfg: HubConfig, change: object | undefined, signal: AbortSignal) {
  const previous = decisionSession(cfg);
  if (!previous?.admin) throw Error('permission_denied');
  const raw = await request(cfg, change ? 'PUT' : 'GET', change, signal);
  const settings = readSettings(raw);
  if (signal.aborted) throw Error('cancelled');
  commitSettings(cfg, previous, settings);
  return settings;
}
export async function requestAdvice(cfg: HubConfig, active: Active, scene: Scene, input: {
  text: string; evidence?: string; group_id?: string; project_id?: string | null; exclude?: string;
}, signal: AbortSignal) {
  const unchanged = () => currentDecisions(cfg) === active && active.features[scene] && !signal.aborted;
  if (!unchanged()) throw Error('plugin_changed');
  const raw = await request(cfg, 'POST', { ...input, scene, revision: active.revision, confirm_engine: active.engine }, signal);
  if (!unchanged()) throw Error('plugin_changed');
  return readAdvice(raw, active, scene);
}
