import type { HubConfig } from './api';
import { appFetch } from './app-fetch';
import { fetchAuthMe } from './user-admin-api';
import type { UsageHours } from './hub-usage-model';

export async function resolveUsageNetwork(cfg: HubConfig): Promise<string> {
  if (cfg.networkId?.trim()) return cfg.networkId.trim();
  const me = await fetchAuthMe(cfg);
  const current = typeof me.current_network === 'string' ? me.current_network : me.current_network?.network_id;
  return current?.trim() || (me.networks?.length === 1 ? me.networks[0]?.network_id?.trim() : '') || '';
}

export class UsageHttpError extends Error {
  constructor(readonly status: number) { super('usage_request_failed'); }
}

export async function readUsage(cfg: HubConfig, network: string, hours: UsageHours, signal: AbortSignal, nodeId?: string): Promise<unknown> {
  const params = new URLSearchParams({ network_id: network, since_hours: String(hours) });
  if (nodeId) {
    params.set('node_id', nodeId);
    params.set('include_breakdown', '1');
  }
  const base = cfg.serverUrl.replace(/\/+$/, '');
  const response = await appFetch(`${base}/api/token-usage?${params}`, {
    method: 'GET', headers: { Authorization: `Bearer ${cfg.token}` }, signal,
  });
  if (!response.ok) throw new UsageHttpError(response.status);
  return response.json();
}
