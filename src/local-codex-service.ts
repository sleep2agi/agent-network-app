// Only the desktop's private daemon can be refreshed here. A hostname or a
// different daemon on the same computer is not proof of ownership.
import type { HostSupervisorDaemon } from './api';
import { installBlocker, type LocalDaemonIdentity, type LocalDaemonScan } from './local-daemon';

export function canCheckLocalCodexService(host: HostSupervisorDaemon, local: LocalDaemonIdentity | null) {
  return !!local?.supported && local.profileExists && !!local.nodeId
    && local.nodeId === host.daemon_node_id && host.online === true && host.can_create_nodes === true
    && host.runtime_readiness?.['codex-app-server']?.state === 'missing_cli'
    // A missing capability on an older service is distinct from an explicit refusal.
    && host.runtime_install_capable === undefined && host.installable_runtimes === undefined
    && host.daemon_capabilities?.runtime_install_capable === undefined
    && host.daemon_capabilities?.installable_runtimes === undefined;
}

export function codexServiceUpdatePlan(host: HostSupervisorDaemon, endpoint: string, scan: LocalDaemonScan) {
  if (installBlocker(scan) || !canCheckLocalCodexService(host, scan)
    || scan.hubEndpoint?.replace(/\/+$/, '') !== endpoint.replace(/\/+$/, '')) return 'changed';
  if (scan.agentNodeCompatible === true) return 'current';
  if (scan.agentNodeCompatible !== false || !scan.agentNode?.version) return 'unknown';
  return 'confirm';
}
