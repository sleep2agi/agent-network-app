import {
  createNode, fetchCreateRequestStatus, fetchHostSupervisors, fetchHubHealthCapabilities,
  fetchHubNodes, fetchNodeStatus, type HubConfig,
} from './api';
import { creationConfirmed, createRequestVerdict } from './create-request-status';
import { planManualFork, type ManualForkIntent } from './manual-node-fork';
import { adoptScopeKey, getAdoptOp } from './node-adoption';

type Operation = {
  name: string;
  runtime: string;
  host: string;
  daemonId: string;
} & (
  | { phase: 'checking' | 'sending' | 'unknown' | 'done' }
  | { phase: 'waiting'; requestId: string }
  | { phase: 'failed'; reason: string; detail?: string }
);

// A close/reopen must not turn an in-flight submission into a second POST.
// Scope exactly like adoption. Keep receipts in memory only, never on disk.
const operations = new Map<string, Operation>();
const listeners = new Set<() => void>();
export function subscribeManualFork(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
export function manualForkOperation(key: string) { return operations.get(key); }
function set(key: string, value?: Operation) {
  if (value) operations.set(key, value);
  else operations.delete(key);
  for (const notify of listeners) notify();
}

export function clearManualFork(key: string, acknowledged = false) {
  const op = operations.get(key);
  if (op?.phase === 'done' || op?.phase === 'failed' || (acknowledged && op?.phase === 'unknown')) set(key);
}

export async function submitManualFork(cfg: HubConfig, intent: ManualForkIntent, current: () => boolean) {
  const { source, name, host } = intent;
  const key = adoptScopeKey(cfg, source.nodeId);
  if (operations.has(key) || !current()) return;
  const info = { name, runtime: source.runtime, host: host.alias, daemonId: host.daemon_node_id };
  set(key, { ...info, phase: 'checking' });
  const fail = (reason: string, detail?: string) => set(key, { ...info, phase: 'failed', reason, detail });
  try {
    const [status, nodes, hosts, caps] = await Promise.all([
      fetchNodeStatus(cfg, source.alias), fetchHubNodes(cfg, { light: true }),
      fetchHostSupervisors(cfg), source.departmentId ? fetchHubHealthCapabilities(cfg) : null,
    ]);
    if (!current()) { set(key); return; }
    if (!hosts.ok) return fail('load');
    if (getAdoptOp(key)) return fail('changed');
    const plan = planManualFork(intent, cfg.networkId, status.sessions, nodes.nodes, hosts.daemons);
    if ('error' in plan) return fail(plan.error);
    if (source.departmentId && !caps?.includes('create_node_department')) return fail('department');
    set(key, { ...info, phase: 'sending' });
    const result = await createNode(cfg, plan.request);
    if (!result.ok && !result.unconfirmed) {
      if (/insufficient_role|forbidden|permission_denied|HTTP 403/.test(result.error)) return fail('denied');
      if (/name_taken|name_conflict|alias_taken|name_exists/.test(result.error)) return fail('taken');
      return fail('rejected', result.error);
    }
    if (result.ok && typeof result.request_id === 'string' && result.request_id.trim()) {
      set(key, { ...info, phase: 'waiting', requestId: result.request_id });
    } else {
      set(key, { ...info, phase: 'unknown' });
    }
  } catch {
    if (operations.get(key)?.phase === 'sending') set(key, { ...info, phase: 'unknown' });
    else if (current()) fail('load');
    else set(key);
  }
}

/** A read-only recheck. Require a matching request, new identity and scoped live registration. */
export async function checkManualFork(cfg: HubConfig, sourceId: string) {
  const key = adoptScopeKey(cfg, sourceId);
  const op = operations.get(key);
  if (op?.phase !== 'waiting') return;
  const row = await fetchCreateRequestStatus(cfg, op.requestId);
  if (operations.get(key) !== op || !row || row.request_id !== op.requestId) return;
  if ((row.network_id && row.network_id !== cfg.networkId) || (row.daemon_node_id && row.daemon_node_id !== op.daemonId)) return;
  const verdict = createRequestVerdict(row, op.name);
  if (verdict.kind === 'failed') {
    set(key, { ...op, phase: 'failed', reason: 'rejected', detail: verdict.text });
    return;
  }
  if (row.status !== 'succeeded' || !row.child_node_id || row.child_node_id === sourceId) return;
  const { sessions } = await fetchNodeStatus(cfg, op.name);
  if (operations.get(key) !== op) return;
  if (creationConfirmed(row, {
    requestId: op.requestId, name: op.name, runtime: op.runtime, requireLaunchVerification: op.runtime === 'opencode-cli',
  }, sessions.filter(s => s.network_id === cfg.networkId))) {
    set(key, { ...op, phase: 'done' });
  }
}
