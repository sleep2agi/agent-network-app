// #6105 (parent #6097) — Pure helpers & Hub catalog reader for Create Node Wizard
// "Verified Global Provider" one-click picker.
// Zero React Native imports; backward-compatible with legacy Hubs lacking `verification`.
import type { HubConfig } from './api';
import { hubManagementRpc } from './hub-provider-management-api';
import type { OpenCodeGeneration } from './opencode-create-options';

export type WizardHubProviderProtocol =
  | 'openai-responses'
  | 'openai-chat-completions'
  | 'anthropic-messages';

export type WizardHubProviderVerification = 'verified' | 'failed' | 'not_checked';

export interface WizardHubProviderItem {
  id: string;
  label: string;
  enabled: boolean;
  protocol: WizardHubProviderProtocol;
  baseUrl: string;
  models: string[];
  revision: number;
  credential_present: boolean;
  verification: WizardHubProviderVerification;
  verification_latency_ms: number | null;
  verification_message: string | null;
  compatible_runtimes: string[];
  /** False on older Hubs that omit the `verification` field (smoothly shown without hiding usable items). */
  hasVerificationField: boolean;
}

export type WizardHubProviderCompatibilityReason =
  | 'ok'
  | 'disabled'
  | 'no_credential'
  | 'protocol_mismatch'
  | 'runtime_unmanaged';

export interface WizardHubProviderOption extends WizardHubProviderItem {
  compatible: boolean;
  compatibilityReason: WizardHubProviderCompatibilityReason;
  defaultModel: string;
}

const VALID_PROTOCOLS = new Set<string>([
  'openai-responses',
  'openai-chat-completions',
  'anthropic-messages',
]);

function isRecord(v: unknown): v is Record<string, any> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Parse network-scoped Hub Global Providers for the Create Node Wizard.
 * Gracefully accepts both newer Hubs (with `verification: 'verified' | 'failed' | 'not_checked'`,
 * `verification_latency_ms`, `verification_message`) and legacy Hubs that omit `verification`.
 */
export function parseWizardHubProviders(
  payload: unknown,
  expectedNetworkId: string,
): WizardHubProviderItem[] | null {
  if (!isRecord(payload) || payload.ok !== true || !Array.isArray(payload.providers)) return null;
  if (expectedNetworkId && payload.network_id && payload.network_id !== expectedNetworkId) return null;
  const out: WizardHubProviderItem[] = [];
  const seen = new Set<string>();
  for (const raw of payload.providers) {
    if (!isRecord(raw)
      || typeof raw.id !== 'string' || !raw.id.trim()
      || typeof raw.label !== 'string' || !raw.label.trim()
      || typeof raw.protocol !== 'string' || !VALID_PROTOCOLS.has(raw.protocol)
      || typeof raw.baseUrl !== 'string' || !raw.baseUrl.trim()
      || !Array.isArray(raw.models)) {
      continue;
    }
    const id = raw.id.trim();
    if (seen.has(id)) continue;
    seen.add(id);
    const models = raw.models.filter((m: unknown): m is string => typeof m === 'string' && m.trim().length > 0).map(m => m.trim());
    const hasVerificationField = typeof raw.verification === 'string'
      && (raw.verification === 'verified' || raw.verification === 'failed' || raw.verification === 'not_checked');
    const verification: WizardHubProviderVerification = hasVerificationField
      ? raw.verification
      : 'not_checked';
    const latency = typeof raw.verification_latency_ms === 'number' && Number.isFinite(raw.verification_latency_ms) && raw.verification_latency_ms >= 0
      ? Math.round(raw.verification_latency_ms)
      : null;
    const message = typeof raw.verification_message === 'string' && raw.verification_message.trim()
      ? raw.verification_message.trim()
      : null;
    out.push({
      id,
      label: raw.label.trim(),
      enabled: raw.enabled !== false,
      protocol: raw.protocol as WizardHubProviderProtocol,
      baseUrl: raw.baseUrl.trim(),
      models,
      revision: typeof raw.revision === 'number' && Number.isSafeInteger(raw.revision) && raw.revision >= 1 ? raw.revision : 1,
      credential_present: raw.credential_present !== false,
      verification,
      verification_latency_ms: latency,
      verification_message: message,
      compatible_runtimes: Array.isArray(raw.compatible_runtimes)
        ? raw.compatible_runtimes.filter((r: unknown): r is string => typeof r === 'string')
        : [],
      hasVerificationField,
    });
  }
  return out;
}

/** Whether the Create Node Wizard should show the Global Provider quick-picker for this runtime. */
export function shouldShowWizardHubProviders(
  runtimeId: string,
  opencodeGeneration?: OpenCodeGeneration,
): boolean {
  if (runtimeId === 'codex-app-server' || runtimeId === 'codex-sdk') return true;
  if (runtimeId === 'claude-code-cli') return true;
  if (runtimeId === 'opencode-cli' && opencodeGeneration === 'v2') return true;
  return false;
}

/** Compute the default model string brought into the wizard when a user clicks a Global Provider. */
export function defaultWizardModelForProvider(
  provider: Pick<WizardHubProviderItem, 'id' | 'models'>,
  runtimeId: string,
  opencodeGeneration?: OpenCodeGeneration,
): string {
  const first = provider.models.find(m => m.trim().length > 0)?.trim() ?? '';
  if (!first) return '';
  if (runtimeId === 'opencode-cli' && opencodeGeneration === 'v2') {
    const parts = first.split('/').filter(Boolean);
    if (parts.length === 2) return first;
    if (!first.includes('/')) return `${provider.id}/${first}`;
    return `${provider.id}/${parts[parts.length - 1]}`;
  }
  return first;
}

function checkRuntimeCompatibility(
  provider: WizardHubProviderItem,
  runtimeId: string,
  opencodeGeneration?: OpenCodeGeneration,
): { compatible: boolean; reason: WizardHubProviderCompatibilityReason } {
  if (!provider.enabled) return { compatible: false, reason: 'disabled' };
  if (!provider.credential_present) return { compatible: false, reason: 'no_credential' };
  if (runtimeId === 'codex-app-server' || runtimeId === 'codex-sdk') {
    return provider.protocol === 'openai-responses'
      ? { compatible: true, reason: 'ok' }
      : { compatible: false, reason: 'protocol_mismatch' };
  }
  if (runtimeId === 'opencode-cli' && opencodeGeneration === 'v2') {
    return { compatible: true, reason: 'ok' };
  }
  if (runtimeId === 'claude-code-cli') {
    return provider.protocol === 'anthropic-messages'
      ? { compatible: true, reason: 'ok' }
      : { compatible: false, reason: 'protocol_mismatch' };
  }
  return { compatible: false, reason: 'runtime_unmanaged' };
}

function verificationSortRank(v: WizardHubProviderVerification): number {
  if (v === 'verified') return 0;
  if (v === 'not_checked') return 1;
  return 2;
}

/**
 * Rank Global Providers for the currently selected runtime:
 * 1) Compatible before incompatible
 * 2) `verification === 'verified'` pinned first, then `not_checked` (incl. legacy Hub), then `failed`
 * 3) Alphabetical by label for stability
 */
export function rankWizardHubProviders(
  providers: readonly WizardHubProviderItem[],
  runtimeId: string,
  opencodeGeneration?: OpenCodeGeneration,
): WizardHubProviderOption[] {
  const options: WizardHubProviderOption[] = providers.map(item => {
    const compat = checkRuntimeCompatibility(item, runtimeId, opencodeGeneration);
    return {
      ...item,
      compatible: compat.compatible,
      compatibilityReason: compat.reason,
      defaultModel: defaultWizardModelForProvider(item, runtimeId, opencodeGeneration),
    };
  });
  return options.sort((a, b) => {
    if (a.compatible !== b.compatible) return a.compatible ? -1 : 1;
    const va = verificationSortRank(a.verification);
    const vb = verificationSortRank(b.verification);
    if (va !== vb) return va - vb;
    return a.label.localeCompare(b.label);
  });
}

/** Fetch network-scoped Hub Global Providers for the wizard (fails closed to null without throwing). */
export async function loadWizardHubProviders(
  cfg: HubConfig,
  signal: AbortSignal,
): Promise<WizardHubProviderItem[] | null> {
  try {
    const res = await hubManagementRpc(
      cfg,
      'daemon_provider_snapshot',
      { action: 'hub_read', id: 'hub', provider: { include_secret_refs: true } },
      signal,
    );
    if (res.kind !== 'payload') return null;
    return parseWizardHubProviders(res.value, cfg.networkId ?? '');
  } catch {
    return null;
  }
}
