import type { HubConfig, HubNode, Session } from './api';

const nonEmpty = (value?: string | null): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

export interface ResolvedNodeDetailScope {
  networkId: string | undefined;
  cfg: HubConfig;
  nodeId: string | undefined;
  daemonId: string | undefined;
  nodeSecretsCapable: boolean;
  secretsHotCapable: boolean;
}

/**
 * Resolve effective networkId, HubConfig, nodeId, daemonId, and secrets capabilities
 * for NodeDetailScreen (`#6112`).
 *
 * When a profile lacks `cfg.networkId` or `GET /api/nodes` has not returned the authoritative
 * `HubNode` row yet, falls back to the live session's `network_id` and `node_id` so
 * `ScopedSecretsSection`, `fetchOrg`, `fetchHubNodes`, and `NodeDepartmentPicker` stay scoped
 * instead of collapsing to daemon-level copy / "unbound" / "no departments".
 */
export function resolveNodeDetailScope(params: {
  cfg: HubConfig;
  node: Pick<HubNode, 'node_id' | 'lifecycle_daemon_node_id'> | null | undefined;
  session:
    | Pick<Session, 'node_id' | 'network_id' | 'node_secrets_capable' | 'secrets_hot_capable'>
    | null
    | undefined;
}): ResolvedNodeDetailScope {
  const { cfg, node, session } = params;
  const networkId = nonEmpty(cfg.networkId) ?? nonEmpty(session?.network_id);
  const effectiveCfg = networkId && networkId !== cfg.networkId ? { ...cfg, networkId } : cfg;
  const nodeId = nonEmpty(node?.node_id) ?? nonEmpty(session?.node_id);
  const daemonId = nonEmpty(node?.lifecycle_daemon_node_id);
  const secretsHotCapable = session?.secrets_hot_capable === true;
  const nodeSecretsCapable = session?.node_secrets_capable === true || secretsHotCapable;

  return {
    networkId,
    cfg: effectiveCfg,
    nodeId,
    daemonId,
    nodeSecretsCapable,
    secretsHotCapable,
  };
}
