// Only the desktop's private daemon can be refreshed here. A hostname or a
// different daemon on the same computer is not proof of ownership.
import type { HostSupervisorDaemon, HostSupervisorListResult } from './api';
import { withDeadline } from './deadline';
import { installCapabilities } from './runtime-install-model';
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

// Registration can precede the first runtime probe. Publishing an empty
// snapshot here would put the guide into legacy "unmeasured" mode.
export async function readRestartedCodexHost(
  nodeId: string,
  signal: AbortSignal,
  read: (timeoutMs: number) => Promise<HostSupervisorListResult>,
): Promise<HostSupervisorListResult | undefined> {
  const until = Date.now() + 10_000;
  for (const delay of [0, 300, 700, 1500, 2500, 3500]) {
    if (signal.aborted || Date.now() + delay >= until) return;
    if (delay) await new Promise<void>(resolve => {
      const timer = setTimeout(finish, delay);
      function finish() {
        clearTimeout(timer);
        signal.removeEventListener('abort', finish);
        resolve();
      }
      signal.addEventListener('abort', finish, { once: true });
    });
    const remaining = until - Date.now();
    if (signal.aborted || remaining <= 0) return;
    // The transport can retry a cancelled request or stall reading its body.
    // Bound the complete read, including retries, and release the UI on exit.
    let stop!: () => void;
    const closed = new Promise<undefined>(resolve => { stop = () => resolve(undefined); });
    signal.addEventListener('abort', stop, { once: true });
    const result = await withDeadline(
      Promise.race([read(Math.min(remaining, 3500)), closed]), remaining, () => undefined,
    ).finally(() => signal.removeEventListener('abort', stop));
    if (!result || signal.aborted) return;
    if (!result.ok) return result;
    const host = result.daemons.find(d => d.daemon_node_id === nodeId);
    if (!host?.online || !host.can_create_nodes) continue;
    const state = host.runtime_readiness?.['codex-app-server']?.state;
    if (state === 'missing_cli') {
      const caps = installCapabilities(host);
      if (caps?.runtime_install_capable === undefined
        || (caps.runtime_install_capable && !Array.isArray(caps.installable_runtimes))) continue;
    } else if (!state || state === 'unknown') continue;
    return result;
  }
}
