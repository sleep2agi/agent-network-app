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
 * for NodeDetailScreen (`#6112`, `#7031`).
 *
 * Always prefers the target node's own network (`session.network_id`, then `node.network_id`)
 * before falling back to the user's default `cfg.networkId`, so multi-network users inspecting
 * a node in a non-default network scope every Hub read/write to that node's network instead of
 * hitting the wrong default network.
 */
export function resolveNodeDetailScope(params: {
  cfg: HubConfig;
  node: (Pick<HubNode, 'node_id' | 'lifecycle_daemon_node_id'> & { network_id?: string | null }) | null | undefined;
  session:
    | Pick<Session, 'node_id' | 'network_id' | 'node_secrets_capable' | 'secrets_hot_capable'>
    | null
    | undefined;
}): ResolvedNodeDetailScope {
  const { cfg, node, session } = params;
  const networkId = nonEmpty(session?.network_id) ?? nonEmpty(node?.network_id) ?? nonEmpty(cfg.networkId);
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
