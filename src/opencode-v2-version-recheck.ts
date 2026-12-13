// #6180 — Pure state, network/node-scoped version recheck matching, and responsive layout helpers
// for the OpenCode V2 node upgrade prompt. Zero React Native imports so unit tests execute directly.
import {
  checkOpenCodeV2NodeVersion,
  type OpenCodeV2VersionGateResult,
  type StatusSessionVersionRow,
} from './opencode-v2-version-gate';

export interface ScopedStatusSessionRow extends StatusSessionVersionRow {
  network_id?: string | null;
}

export type VersionRecheckFeedbackKind = 'still_outdated' | 'failed';

export type VersionRecheckOutcome =
  | { kind: 'still_outdated'; version: string; gate: OpenCodeV2VersionGateResult }
  | { kind: 'upgraded'; version: string; gate: OpenCodeV2VersionGateResult }
  | { kind: 'failed' };

export interface VersionRecheckStatusView {
  /** Text rendered inside the single persistent polite live region ("" | checking | still_outdated | failed). */
  liveText: string;
  /** Whether the persistent live region occupies visible in-flow space vs sr-only (0px jump on idle->checking AND repeat checks). */
  visible: boolean;
}

/**
 * Derive the single persistent polite status region view for an upgrade re-check lifecycle.
 *
 * Guarantees:
 * - While `checking` is true, always yields `labels.checking` so stale prior results never linger.
 * - On the first check (`hasCompletedCheck === false`), keeps `visible: false` (sr-only) so the card height never jumps on `idle -> checking`.
 * - Once a check result has appeared (`hasCompletedCheck === true`), keeps `visible: true` during subsequent checks so repeat checks preserve height (`0px` jump) while mutating text `result -> checking -> result` on every cycle.
 */
export function resolveVersionRecheckStatusView(params: {
  checking: boolean;
  feedback: VersionRecheckFeedbackKind | null;
  hasCompletedCheck: boolean;
  labels: {
    checking: string;
    stillOutdated: string;
    failed: string;
  };
}): VersionRecheckStatusView {
  if (params.checking) {
    return {
      liveText: params.labels.checking,
      visible: params.hasCompletedCheck,
    };
  }
  if (params.feedback === 'still_outdated') {
    return {
      liveText: params.labels.stillOutdated,
      visible: true,
    };
  }
  if (params.feedback === 'failed') {
    return {
      liveText: params.labels.failed,
      visible: true,
    };
  }
  return {
    liveText: '',
    visible: false,
  };
}

/**
 * Pick the freshest self-reported `agent-node` version for a single `(networkId, nodeId)` pair
 * from a fresh `/api/status` response.
 *
 * Strict isolation rules:
 * - Never matches by alias alone and never accepts a different `node_id`.
 * - When `targetNetworkId` is provided and a row explicitly carries a different `network_id`, ignore it.
 * - Never falls back to any cached `node.version` — returns `null` if no fresh version row matched.
 */
export function extractFreshScopedNodeVersion(
  sessions: readonly ScopedStatusSessionRow[] | null | undefined,
  targetNodeId: string,
  targetNetworkId?: string | null,
): string | null {
  if (!Array.isArray(sessions)) return null;
  const wantNode = targetNodeId.trim();
  if (!wantNode) return null;
  const wantNet = typeof targetNetworkId === 'string' ? targetNetworkId.trim() : '';

  let best: { version: string; ts: number } | null = null;
  for (const row of sessions) {
    if (!row || typeof row !== 'object') continue;
    const rowNode = typeof row.node_id === 'string' ? row.node_id.trim() : '';
    if (rowNode !== wantNode) continue;
    const rowNet = typeof row.network_id === 'string' ? row.network_id.trim() : '';
    if (wantNet && rowNet && rowNet !== wantNet) continue;
    const version = typeof row.version === 'string' ? row.version.trim() : '';
    if (!version) continue;
    const ts = row.updated_at ? Date.parse(row.updated_at) || 0 : 0;
    if (!best || ts >= best.ts) {
      best = { version, ts };
    }
  }
  return best?.version ?? null;
}

/**
 * Evaluate a freshly fetched `/api/status` session list for an explicit user-triggered version recheck.
 *
 * - Failed fetch (`sessions === null | undefined`) or missing matching `(networkId, nodeId)` row
 *   yields `{ kind: 'failed' }` (never misrepresents stale cached state as a fresh check).
 * - Confirmed `< 2.5.2` yields `{ kind: 'still_outdated', version, gate }`.
 * - `>= 2.5.2` (including `2.5.2-preview.*`) or explicit non-semver/dev version reported by the
 *   matching node yields `{ kind: 'upgraded', version, gate }`, strictly following `opencode-v2-version-gate.ts`.
 */
export function evaluateVersionRecheckResult(
  sessions: readonly ScopedStatusSessionRow[] | null | undefined,
  targetNodeId: string,
  targetNetworkId?: string | null,
): VersionRecheckOutcome {
  const freshVersion = extractFreshScopedNodeVersion(sessions, targetNodeId, targetNetworkId);
  if (!freshVersion) return { kind: 'failed' };
  const gate = checkOpenCodeV2NodeVersion(freshVersion);
  if (gate.blocked) {
    return { kind: 'still_outdated', version: freshVersion, gate };
  }
  return { kind: 'upgraded', version: freshVersion, gate };
}

/**
 * Build a scope identity token for rejecting late async responses after switching node, network, or account.
 */
export function versionRecheckScopeKey(
  cfg: { serverUrl: string; token: string; networkId?: string },
  nodeId: string,
): string {
  return `${cfg.serverUrl}\u0000${cfg.token}\u0000${cfg.networkId ?? ''}\u0000${nodeId.trim()}`;
}

/**
 * Decide whether the two-column version comparison (`vX.Y.Z → ≥ 2.5.2`) should stack into
 * two vertical key-value rows to prevent clipping or horizontal overflow on narrow screens,
 * large font scales, or long pre-release suffixes.
 */
export function shouldStackVersionComparison(
  innerWidth: number,
  displayVersion: string,
  requiredVersion: string,
  fontScale = 1,
): boolean {
  const scale = Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1;
  const charW = 8.6 * scale;
  const requiredText = `≥ ${requiredVersion}`;
  const needed = (displayVersion.length + requiredText.length) * charW + 38 * scale;
  if (innerWidth <= 0) return false;
  return innerWidth < needed;
}

/** Compact dialog sizing tokens aligned to #6180 R0 spec (#88266). */
export function compactUpgradeDialogMetrics(viewportWidth: number): {
  isDesktop: boolean;
  maxWidth: number;
  cardPadding: number;
} {
  const isDesktop = viewportWidth >= 768;
  return {
    isDesktop,
    maxWidth: isDesktop ? 420 : 358,
    cardPadding: isDesktop ? 20 : 16,
  };
}
