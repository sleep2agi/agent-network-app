// #6100 (parent #6097) — Pre-flight semver gate for OpenCode V2 Provider RPCs.
// Pure module: zero React Native imports, zero hardcoded npm install commands.
//
// Legacy agent-node versions strictly below 2.5.2 (e.g. 2.5.0, 2.5.0-preview.247, 2.3.x)
// do not implement the OpenCode V2 provider control RPCs and would hang for 60s until timeout.
// Versions >= 2.5.2 (including 2.5.2-preview.*) and unparseable/dev/null versions are NOT blocked
// to avoid false positives on capable or local development builds.

export const OPENCODE_V2_PROVIDER_MIN_VERSION = '2.5.2';

export type OpenCodeV2VersionGateStatus = 'supported' | 'outdated' | 'unknown';

export interface OpenCodeV2VersionGateResult {
  status: OpenCodeV2VersionGateStatus;
  /** True only when the node's reported semver is confirmed < 2.5.2. */
  blocked: boolean;
  /** Normalized reported version without leading `v`, or null when missing/unparseable. */
  currentVersion: string | null;
  /** Human-readable `vX.Y.Z...` string when known, else null. */
  displayVersion: string | null;
  requiredVersion: typeof OPENCODE_V2_PROVIDER_MIN_VERSION;
}

const MIN_TUPLE: readonly [number, number, number] = [2, 5, 2];
const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/i;

function compareTuple(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  if (a[0] !== b[0]) return a[0] - b[0];
  if (a[1] !== b[1]) return a[1] - b[1];
  return a[2] - b[2];
}

/**
 * Evaluate whether an OpenCode V2 node's reported `agent-node` version supports
 * OpenCode V2 remote provider configuration & Hub Provider one-click apply (`>= 2.5.2`).
 */
export function checkOpenCodeV2NodeVersion(rawVersion?: string | null): OpenCodeV2VersionGateResult {
  if (typeof rawVersion !== 'string') {
    return {
      status: 'unknown',
      blocked: false,
      currentVersion: null,
      displayVersion: null,
      requiredVersion: OPENCODE_V2_PROVIDER_MIN_VERSION,
    };
  }
  const trimmed = rawVersion.trim();
  if (!trimmed) {
    return {
      status: 'unknown',
      blocked: false,
      currentVersion: null,
      displayVersion: null,
      requiredVersion: OPENCODE_V2_PROVIDER_MIN_VERSION,
    };
  }
  const m = SEMVER_RE.exec(trimmed);
  if (!m) {
    // Non-semver dev / local build strings (e.g. "dev", "main") — never falsely block.
    return {
      status: 'unknown',
      blocked: false,
      currentVersion: null,
      displayVersion: null,
      requiredVersion: OPENCODE_V2_PROVIDER_MIN_VERSION,
    };
  }
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);
  // 0.0.0 / 0.0.0-dev placeholders are treated as unknown local builds so they are not falsely blocked.
  if (major === 0 && minor === 0 && patch === 0) {
    return {
      status: 'unknown',
      blocked: false,
      currentVersion: null,
      displayVersion: null,
      requiredVersion: OPENCODE_V2_PROVIDER_MIN_VERSION,
    };
  }
  const normalized = trimmed.replace(/^v/i, '');
  const displayVersion = `v${normalized}`;
  // Compare (major, minor, patch) against 2.5.2 so 2.5.2-preview.* is allowed alongside 2.5.2+.
  const cmp = compareTuple([major, minor, patch], MIN_TUPLE);
  if (cmp < 0) {
    return {
      status: 'outdated',
      blocked: true,
      currentVersion: normalized,
      displayVersion,
      requiredVersion: OPENCODE_V2_PROVIDER_MIN_VERSION,
    };
  }
  return {
    status: 'supported',
    blocked: false,
    currentVersion: normalized,
    displayVersion,
    requiredVersion: OPENCODE_V2_PROVIDER_MIN_VERSION,
  };
}

export interface StatusSessionVersionRow {
  node_id?: string | null;
  version?: string | null;
  updated_at?: string | null;
}

/**
 * Enrich HubNode rows with self-reported `agent-node` versions from `/api/status` sessions.
 * Picks the freshest session per `node_id` (by `updated_at`), falling back to `node.version`.
 */
export function enrichNodesWithStatusVersions<T extends { node_id: string; version?: string | null }>(
  nodes: readonly T[],
  sessions?: readonly StatusSessionVersionRow[] | null,
): T[] {
  const bestByNode = new Map<string, { version: string; ts: number }>();
  for (const s of sessions ?? []) {
    const nodeId = typeof s.node_id === 'string' ? s.node_id.trim() : '';
    const version = typeof s.version === 'string' ? s.version.trim() : '';
    if (!nodeId || !version) continue;
    const ts = s.updated_at ? Date.parse(s.updated_at) || 0 : 0;
    const prev = bestByNode.get(nodeId);
    if (!prev || ts >= prev.ts) {
      bestByNode.set(nodeId, { version, ts });
    }
  }
  return nodes.map(node => {
    const fromStatus = bestByNode.get(node.node_id)?.version;
    const resolved = fromStatus ?? (typeof node.version === 'string' && node.version.trim() ? node.version.trim() : node.version);
    if (resolved === node.version) return { ...node };
    return { ...node, version: resolved };
  });
}
