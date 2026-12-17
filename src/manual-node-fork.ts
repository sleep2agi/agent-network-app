import type { CreateNodeRequest, HostSupervisorDaemon, HubNode, Session } from './api';
import { chatForkSource, isAgyForkRuntime } from './chat-fork-source';
import { defaultWorkdir, workdirError, workdirRootOf, workdirSlug } from './create-node-workdir';
import { checkNodeName, normalizeNodeName } from './node-name';
import { suggestForkChildName } from './node-source-palette';
import { opencodeCreateError, opencodeCreateFlags } from './opencode-create-options';
import { readinessFor } from './runtime-readiness';
import { isRuntimeBlockedByWindowsBoundary } from './windows-runtime-boundaries';

// An explicit, configuration-only copy. Never submit a source_ref, remote path,
// credentials, permissions or session state to a different machine.
export type ManualForkSource = {
  networkId: string;
  nodeId: string;
  alias: string;
  runtime: 'antigravity-acp' | 'opencode-cli';
  model: string;
  departmentId: string | null;
};

export function manualForkSource(
  sessions: readonly Session[], nodes: readonly HubNode[], networkId: string | undefined, alias: string,
): ManualForkSource | null {
  const source = chatForkSource(sessions, nodes, networkId, alias);
  if (!networkId || source.ok || source.error !== 'fork_source_not_managed') return null;
  const session = sessions.find(s => s.network_id === networkId && s.alias === alias)!;
  const node = nodes.find(n => n.node_id === session.node_id)!;
  if (node.alias !== alias || node.role === 'host_supervisor' || node.adoption?.status === 'pending') return null;
  return {
    networkId, nodeId: node.node_id, alias,
    runtime: isAgyForkRuntime(node.runtime) ? 'antigravity-acp' : 'opencode-cli',
    model: session.model?.trim() || node.model?.trim() || '',
    departmentId: node.department_id || null,
  };
}

export function manualForkName(raw: string, aliases: readonly string[]) {
  const checked = checkNodeName(normalizeNodeName(raw));
  if (!checked.ok) return { error: 'invalid' as const };
  if (aliases.includes(checked.name)) return { error: 'taken' as const };
  return { name: checked.name };
}

export function suggestManualForkName(alias: string, aliases: readonly string[]) {
  return suggestForkChildName(alias, aliases) ?? '';
}

// The CLI refuses OpenCode. Execute nothing here. Only validated node names
// can enter the clipboard, never an untrusted server-supplied directory.
export function canCloneLocally(source: ManualForkSource): boolean {
  const checked = checkNodeName(source.alias);
  return source.runtime === 'antigravity-acp' && checked.ok && checked.name === source.alias;
}

export function localCloneCommand(source: ManualForkSource, name: string): string | null {
  const checked = checkNodeName(name);
  if (!canCloneLocally(source) || source.alias === name || !checked.ok || checked.name !== name) return null;
  return `anet node clone '${source.alias}' '${name}' --start`;
}

// Without a workdir the daemon uses its own cwd. Only send this field to
// hosts that advertise support, and preview the same path we submit.
export function forkWorkdir(host: HostSupervisorDaemon, name: string, suffix: string) {
  const root = workdirRootOf(host);
  if (!root) return undefined;
  const slug = workdirSlug(name, 'node').slice(0, 52).replace(/-+$/, '');
  return defaultWorkdir(root, `fork-${slug}-${suffix}`);
}

export function forkHosts(daemons: readonly HostSupervisorDaemon[], runtime: ManualForkSource['runtime']) {
  const counts = new Map<string, number>();
  for (const { daemon_node_id: id } of daemons) counts.set(id, (counts.get(id) ?? 0) + 1);
  return daemons.filter(d => d.online === true && d.daemon_node_id && counts.get(d.daemon_node_id) === 1
    && d.can_create_nodes !== false && Array.isArray(d.runtimes_supported) && d.runtimes_supported.includes(runtime)
    && !isRuntimeBlockedByWindowsBoundary(d, runtime) && readinessFor(d, runtime).selectable);
}

export function manualForkModelValid(source: ManualForkSource): boolean {
  const { runtime, model } = source;
  if (runtime === 'opencode-cli') {
    return !opencodeCreateError({ runtimeId: runtime, model, opencodeGeneration: 'v2', opencodeUnsafeTools: true });
  }
  return !model || (model.length <= 100 && /^[a-zA-Z0-9._:-]+(?:\/[a-zA-Z0-9._:-]+)?$/.test(model)
    && !model.split('/').some(s => /^\.+$/.test(s)));
}

export type ManualForkIntent = {
  source: ManualForkSource;
  host: HostSupervisorDaemon;
  name: string;
  allowTools: boolean;
  suffix: string;
};

/** Revalidate the selected identities against fresh, network-scoped reads at submit. */
export function planManualFork(
  intent: ManualForkIntent, networkId: string | undefined, sessions: readonly Session[],
  nodes: readonly HubNode[], daemons: readonly HostSupervisorDaemon[],
): { request: CreateNodeRequest } | { error: 'changed' | 'target' | 'invalid' | 'taken' | 'model' | 'consent' } {
  const { source, host, allowTools } = intent;
  const current = manualForkSource(sessions, nodes, networkId, source.alias);
  if (!current || current.networkId !== source.networkId || current.nodeId !== source.nodeId
    || current.runtime !== source.runtime || current.model !== source.model
    || current.departmentId !== source.departmentId) return { error: 'changed' };
  const target = forkHosts(daemons, source.runtime).find(d => d.daemon_node_id === host.daemon_node_id);
  if (!target || target.hostname !== host.hostname || target.alias !== host.alias
    || workdirRootOf(host) !== workdirRootOf(target)) return { error: 'target' };
  const checked = manualForkName(intent.name, nodes.map(n => n.alias));
  if (checked.error) return { error: checked.error };
  if (!manualForkModelValid(source)) return { error: 'model' };
  const { model, runtime } = source;
  if (!/^[a-f0-9]{6}$/.test(intent.suffix)) return { error: 'target' };
  const workdir = forkWorkdir(target, checked.name, intent.suffix);
  if (workdir && workdirError(workdir, workdirRootOf(target)!)) return { error: 'target' };
  const v2 = runtime === 'opencode-cli';
  if (v2 && !allowTools) return { error: 'consent' };
  return { request: {
    network_id: source.networkId,
    daemon_node_id: target.daemon_node_id,
    ...(source.departmentId ? { department_id: source.departmentId } : {}),
    node_spec: {
      name: checked.name, runtime,
      ...(workdir ? { workdir } : {}),
      ...(model ? { model } : {}),
      ...(v2 ? { flags: opencodeCreateFlags({ runtimeId: runtime, model, opencodeGeneration: 'v2', opencodeUnsafeTools: allowTools }) } : {}),
    },
  } };
}
