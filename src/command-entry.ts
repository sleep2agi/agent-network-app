import type { HubConfig } from './api';
import { appFetch } from './app-fetch';

export type Choice = { id: string; name: string };
export type Command = { network_id: string; text: string; client_request_id: string;
  scope: { team_id?: string; project_id?: string } };
export type Reply = { kind: 'sent' | 'queued'; id: string }
  | { kind: 'confirm'; token: string; until: number; commander: string; reasons: string[] }
  | { kind: 'missing' | 'legacy' | 'denied' | 'absent' | 'conflict' | 'invalid' | 'offline' };

export const commanderPath = (network: string) => `/api/networks/${encodeURIComponent(network)}/commander`;
export async function commandFetch(cfg: HubConfig, path: string, body?: Command & { confirm_token?: string } | { default_commander_node_id: string }) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 15000);
  try {
    const res = await appFetch(cfg.serverUrl.replace(/\/+$/, '') + path, {
      method: !body ? 'GET' : 'default_commander_node_id' in body ? 'PUT' : 'POST',
      headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
      redirect: 'error', body: body && JSON.stringify(body), timeoutMs: 15000, signal: abort.signal,
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  } finally { clearTimeout(timer); }
}

const nonempty = (v: unknown): v is string => typeof v === 'string' && !!v.trim();
export function readCommand({ status, data }: Awaited<ReturnType<typeof commandFetch>>, now = Date.now()): Reply {
  if (nonempty(data?.task_id)) {
    if (status === 202 && data.queued === true) return { kind: 'queued', id: data.task_id };
    if (status === 200 && data.ok === true) return { kind: 'sent', id: data.task_id };
  }
  if (status === 428 && data?.error === 'confirmation_required') {
    const until = Math.min(Date.parse(data.expires_at), now + 120000);
    if (until > now && nonempty(data.confirm_token) && nonempty(data.commander?.alias) &&
        Array.isArray(data.risk_reasons) && data.risk_reasons.length && data.risk_reasons.every(nonempty)) {
      return { kind: 'confirm', commander: data.commander.alias, reasons: data.risk_reasons, token: data.confirm_token, until };
    }
  }
  if (status === 409 && data?.error === 'commander_not_configured') return { kind: 'missing' };
  if (status === 409 && data?.error === 'idempotency_conflict') return { kind: 'conflict' };
  if (status === 401 || status === 403) return { kind: 'denied' };
  if (status === 404 && data?.error && !/^(not[ _]found|route_not_found)$/i.test(data.error)) return { kind: 'absent' };
  if ([404, 405, 501].includes(status)) return { kind: 'legacy' };
  return { kind: status >= 500 ? 'offline' : 'invalid' };
}

export function commandBody(draft: Command, gate?: Extract<Reply, { kind: 'confirm' }>, now = Date.now()) {
  if (!draft.text.trim() || !draft.network_id || !draft.client_request_id) return null;
  if (!gate) return draft;
  return now < gate.until ? { ...draft, confirm_token: gate.token } : null;
}
