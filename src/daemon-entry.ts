// Hub 域集成 → Daemon。点进去和 Hub 概览点一台机器是同一条路：
// openDaemonFromHub(alias) → 守护进程管理页（节点设置 + 虚拟机域设置）。
// 主列表读 /api/host-supervisors。托管关系列只用 /api/nodes?light=1 补充。
// 一台就直接打开；多台先列出别名，点一行再走同一条路。

import type { HostSupervisorDaemon } from './api';
import { isHostSupervisorNode, managedFailure, type RoleNode } from './daemon-node';
import { heartbeatMs } from './host-levels';
import type { t } from './i18n';

export type DaemonEntryRow = Partial<Pick<HostSupervisorDaemon,
  'daemon_node_id' | 'hostname' | 'last_seen_at' | 'agent_node_version' | 'can_create_nodes'
>> & { alias?: string | null; online?: boolean | null };

export type DaemonEntryResult =
  | { ok: true; daemons?: readonly DaemonEntryRow[] | null }
  | { ok: false; unconfirmed?: boolean };

export type DaemonEntryChoice = {
  id: string | null;
  alias: string;
  hostname: string | null;
  online: boolean | null;
  lastSeen: number;
  version: string | null;
  blocked: boolean;
};

export type DaemonEntryTarget =
  | { kind: 'open'; alias: string }
  | { kind: 'choose'; daemons: DaemonEntryChoice[] }
  | { kind: 'missing' }
  | { kind: 'unsupported' }
  | { kind: 'error' };

/** One unique alias opens that daemon. Several stay a list, in the order the Hub sent them. */
export function daemonEntryTarget(result: DaemonEntryResult, autoOpen = true): DaemonEntryTarget {
  if (!result.ok) return result.unconfirmed ? { kind: 'unsupported' } : { kind: 'error' };
  const seen = new Set<string>();
  const daemons: DaemonEntryChoice[] = [];
  for (const row of result.daemons ?? []) {
    const alias = row.alias?.trim() ?? '';
    if (!alias || seen.has(alias)) continue;
    seen.add(alias);
    const hostname = row.hostname?.trim() || null;
    daemons.push({
      id: row.daemon_node_id?.trim() || null,
      alias,
      hostname,
      online: typeof row.online === 'boolean' ? row.online : null,
      lastSeen: heartbeatMs(row.last_seen_at),
      version: row.agent_node_version?.trim() || null,
      blocked: row.online === true && row.can_create_nodes === false,
    });
  }
  if (autoOpen && daemons.length === 1) return { kind: 'open', alias: daemons[0].alias };
  if (daemons.length === 0) return { kind: 'missing' };
  return { kind: 'choose', daemons };
}

export type DaemonFilter = 'all' | 'online' | 'offline' | 'unknown';

export function daemonPresenceKey(row: DaemonEntryChoice): Exclude<DaemonFilter, 'all'> {
  return row.online === true ? 'online' : row.online === false ? 'offline' : 'unknown';
}

// Same relationship as the management page. A shared hostname is NOT a binding.
// Missing lifecycle visibility is distinct from a known zero. Do not retain full node records.
type Child = { name: string; active: boolean; failed: boolean };
export function indexDaemonChildren(nodes: readonly (RoleNode & { node_name?: string | null; lifecycle_state?: string | null })[]) {
  const children = new Map<string, Child[]>();
  if (!nodes.some(n => 'lifecycle_daemon_node_id' in n)) return children;
  for (const node of nodes) {
    if (node.node_id && isHostSupervisorNode(node)) children.set(node.node_id, []);
  }
  const seen = new Set<string>();
  for (const node of nodes) {
    const id = node.lifecycle_daemon_node_id;
    if (!id || !node.node_id || !node.alias || id === node.node_id || seen.has(node.node_id)) continue;
    children.get(id)?.push({
      name: [node.alias, node.node_name].filter(Boolean).join(' ').toLowerCase(),
      active: node.lifecycle_state === 'active',
      failed: !!managedFailure(node.lifecycle_state),
    });
    seen.add(node.node_id);
  }
  return children;
}

export function daemonAttention(row: DaemonEntryChoice, children: readonly Child[] | undefined, tr: typeof t): string {
  const failures = children?.filter(child => child.failed).length ?? 0;
  const active = row.online === false ? children?.filter(child => child.active).length ?? 0 : 0;
  return [
    row.blocked && tr('daemon.entry.blocked'),
    failures > 0 && tr('daemon.entry.failedChildren', { count: failures }),
    active > 0 && tr('daemon.entry.checkChildren', { count: active }),
  ].filter(Boolean).join(' · ');
}

export function daemonFleet(
  rows: readonly DaemonEntryChoice[], children: ReadonlyMap<string, Child[]>, filter: DaemonFilter, query: string,
) {
  const counts = { all: 0, online: 0, offline: 0, unknown: 0 };
  const term = query.trim().toLowerCase();
  const matches = rows.filter(row => {
    if (term && ![row.alias, row.hostname, row.version].some(s => s?.toLowerCase().includes(term))
      && !children.get(row.id ?? '')?.some(child => child.name.includes(term))) return false;
    const state = daemonPresenceKey(row);
    counts.all++;
    counts[state]++;
    return filter === 'all' || filter === state;
  });
  // Heartbeat order changes with every poll. Keep targets in place while the user is choosing.
  const rank = { online: 0, offline: 1, unknown: 2 };
  matches.sort((a, b) => rank[daemonPresenceKey(a)] - rank[daemonPresenceKey(b)] || a.alias.localeCompare(b.alias, undefined, { numeric: true }));
  return { counts, matches };
}

export function heartbeatLabel(lastSeen: number, now: number, tr: typeof t): string {
  if (!lastSeen || lastSeen > now + 60_000) return '—';
  const mins = Math.floor((now - lastSeen) / 60_000);
  if (mins < 1) return tr('daemon.entry.now');
  if (mins < 60) return tr('daemon.entry.minutes', { n: mins });
  if (mins < 1440) return tr('daemon.entry.hours', { n: Math.floor(mins / 60) });
  return tr('daemon.entry.days', { n: Math.floor(mins / 1440) });
}
