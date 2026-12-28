import type { HubConfig } from './api';
import { appFetch } from './app-fetch';

export type TreeRow = { id: string; depth: number; alias: string; status: string; preview: string };
export type TreeState = { kind: 'legacy' | 'hidden' | 'error' } | {
  kind: 'ready'; rows: TreeRow[]; total: number; terminal: number; truncated: boolean; etag?: string;
};

// Only accept Hub previews. Suppress sensitive-looking lines, including partial credentials.
function preview(value: unknown) {
  if (typeof value !== 'string') return '';
  if (/(?:authorization|bearer\s|password|secret|token|api[_-]?key|private key|(?:sk|ghp|utok|ntok)[_-]|\/api\/files\/|https?:\/\/|密码|密钥|令牌)/i.test(value)) return '•••';
  return value.replace(/\s+/g, ' ').trim().slice(0, 140);
}

export function parseTree(data: any, id: string, network?: string, etag?: string): TreeState {
  const { root, children, summary } = data ?? {};
  const error = { kind: 'error' } as const;
  if (data?.ok !== true || root?.task_id !== id || root.depth !== 0 || (network && root.network_id !== network) ||
      !Array.isArray(children) || children.length > 64 || summary?.total !== children.length ||
      !Number.isInteger(summary.terminal) || summary.terminal < 0 || summary.terminal > children.length ||
      typeof summary.truncated !== 'boolean') return error;
  const rows: TreeRow[] = [];
  const seen = new Set<string>();
  // Hub returns breadth-first rows. Keep each subtree together in the drawer.
  function append(node: any, depth: number) {
    if (!node || node.depth !== depth || depth > 3 || node.network_id !== root.network_id ||
        typeof node.task_id !== 'string' || !node.task_id || seen.has(node.task_id) || typeof node.status !== 'string') return;
    seen.add(node.task_id);
    rows.push({ id: node.task_id, depth, status: node.status, alias: preview(node.to_name),
      preview: preview(node.result_preview) || preview(node.content_preview) });
    for (const child of children) if (child?.parent_task_id === node.task_id) append(child, depth + 1);
  }
  append(root, 0);
  if (rows.length !== children.length + 1) return error;
  return { kind: 'ready', rows, total: summary.total, terminal: summary.terminal, truncated: summary.truncated, etag };
}

// Per mounted user/network/task. No shared cache, including for 304 responses.
export function treeReader(cfg: HubConfig, id: string) {
  let cached: Extract<TreeState, { kind: 'ready' }> | undefined;
  let pending: Promise<TreeState> | undefined;
  async function load(): Promise<TreeState> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 12000);
    try {
      const headers: Record<string, string> = { Authorization: `Bearer ${cfg.token}` };
      if (cached?.etag) headers['If-None-Match'] = cached.etag;
      const res = await appFetch(`${cfg.serverUrl.replace(/\/+$/, '')}/api/tasks/${encodeURIComponent(id)}/tree`, {
        method: 'GET', headers, signal: abort.signal, timeoutMs: 12000, redirect: 'error', cache: 'no-store',
      });
      if (res.status === 304 && cached?.etag) return cached;
      cached = undefined;
      if ([401, 403].includes(res.status)) return { kind: 'hidden' };
      if ([405, 501].includes(res.status)) return { kind: 'legacy' };
      const data = await res.json().catch(() => null);
      if (res.status === 404) return { kind: data?.error === 'task_not_found' ? 'hidden' : 'legacy' };
      if (res.status !== 200) return { kind: 'error' };
      const next = parseTree(data, id, cfg.networkId, res.headers.get('etag') ?? undefined);
      if (next.kind === 'ready') cached = next;
      return next;
    } catch { return { kind: 'error' }; }
    finally { clearTimeout(timer); }
  }
  return () => pending ??= load().finally(() => { pending = undefined; });
}
