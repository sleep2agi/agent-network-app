// 数字员工个人名片取数（#6140）。
//
// 契约：GET /api/nodes/:node_id/profile-card（node_id 或 alias 均可，与 通信鸽 2026-12-12 锁定的一致）。
// 降级：老 Hub 0.9.3 返回 404/501（本机实测 404）→ 基础名片，不报错、不弹红条。
import { appFetch } from './app-fetch';
import type { HubConfig } from './api';
import { degradedProfileCard, parseProfileCard, type ProfileCardView } from './profile-card-model';

const TIMEOUT_MS = 20_000;

export type ProfileCardResult =
  | { kind: 'ok'; view: ProfileCardView }
  | { kind: 'unsupported'; status: number }
  | { kind: 'error'; error: string };

function normalizeBase(url: string | undefined | null): string {
  const t = (url ?? '').trim();
  if (!t) return '';
  return t.replace(/\/+$/, '');
}

/** 路径拼接单独导出，便于单测断言（含 network_id 与转义）。 */
export function profileCardPath(nodeIdOrAlias: string, networkId?: string | null): string {
  const id = encodeURIComponent(nodeIdOrAlias.trim());
  const q = networkId && networkId.trim() ? `?network_id=${encodeURIComponent(networkId.trim())}` : '';
  return `/api/nodes/${id}/profile-card${q}`;
}

async function parseJsonSafe(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const text = await res.text();
    if (!text.trim()) return null;
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * 读一个节点的名片。
 * - 200 + 可解析 → parseProfileCard（内部会按 has_managed_profile 决定 managed/basic）
 * - 404 / 501 → unsupported（调用方用 degradedProfileCard('not_found')）
 * - 其它失败 → error（调用方也用降级展示，只是文案略不同）
 */
export async function fetchProfileCard(
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeIdOrAlias: string,
  opts: { fetchImpl?: typeof appFetch; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<ProfileCardResult> {
  const base = normalizeBase(cfg.serverUrl);
  const id = (nodeIdOrAlias ?? '').trim();
  if (!base || !cfg.token?.trim() || !id) return { kind: 'unsupported', status: 400 };

  const doFetch = opts.fetchImpl ?? appFetch;
  const timeoutMs = opts.timeoutMs ?? TIMEOUT_MS;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onAbort = () => ctrl.abort();
  opts.signal?.addEventListener('abort', onAbort);
  try {
    const res = await doFetch(`${base}${profileCardPath(id, cfg.networkId)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${cfg.token}`, Accept: 'application/json' },
      signal: ctrl.signal,
    });
    if (res.status === 404 || res.status === 501) return { kind: 'unsupported', status: res.status };
    if (!res.ok) return { kind: 'error', error: `HTTP ${res.status}` };
    const body = await parseJsonSafe(res);
    if (!body) return { kind: 'error', error: 'empty body' };
    return { kind: 'ok', view: parseProfileCard(body, { alias: id }) };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { kind: 'error', error: msg.slice(0, 80) };
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }
}

/** 把取数结果统一成可渲染的视图（错误/不支持都降级，不抛错）。 */
export function resultToView(result: ProfileCardResult, fallbackAlias: string): ProfileCardView {
  if (result.kind === 'ok') return result.view;
  if (result.kind === 'unsupported') return degradedProfileCard('not_found', { alias: fallbackAlias });
  return degradedProfileCard('not_found', { alias: fallbackAlias });
}
