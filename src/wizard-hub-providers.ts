// #6105 (parent #6097) — Pure helpers, Hub catalog reader, and end-to-end provider
// application paths for Create Node Wizard "Verified Global Provider" one-click picker.
// Zero React Native imports; backward-compatible with legacy Hubs lacking `verification`.
import type { HubConfig } from './api';
import { loadProviderSnapshot, type ProviderSnapshot } from './daemon-provider-management';
import { providerWriteTransportAllowed, readManagedProviders } from './daemon-provider-management-api';
import { validCreateProviderReference, type CreateProviderReference } from './daemon-provider-create';
import {
  HUB_PROVIDER_PROTOCOLS,
  providerSupportsProtocol,
  resolveHubProviderEndpointForProtocol,
  type HubProviderEndpoints,
} from './hub-provider-management';
import { hubManagementRpc } from './hub-provider-management-api';
import type { OpenCodeGeneration } from './opencode-create-options';
import {
  applyHubProviderToOpenCodeV2,
  type ApplyHubProviderResult,
  type OpenCodeV2CallOptions,
  type OpenCodeV2ProviderOutcome,
} from './opencode-v2-provider-api';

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
  endpoints?: HubProviderEndpoints;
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
    let endpoints: HubProviderEndpoints | undefined;
    if (isRecord(raw.endpoints)) {
      const parsedEndpoints: HubProviderEndpoints = {};
      let hasSecondary = false;
      for (const proto of HUB_PROVIDER_PROTOCOLS) {
        const candidate = raw.endpoints[proto];
        if (typeof candidate === 'string' && candidate.trim()) {
          parsedEndpoints[proto] = candidate.trim();
          if (proto !== raw.protocol) hasSecondary = true;
        }
      }
      if (hasSecondary) {
        parsedEndpoints[raw.protocol as WizardHubProviderProtocol] = raw.baseUrl.trim();
        endpoints = parsedEndpoints;
      }
    }
    out.push({
      id,
      label: raw.label.trim(),
      enabled: raw.enabled !== false,
      protocol: raw.protocol as WizardHubProviderProtocol,
      baseUrl: raw.baseUrl.trim(),
      ...(endpoints ? { endpoints } : {}),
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

const CODEX_DAEMON_MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;

function isValidCodexDaemonModel(model: string): boolean {
  const m = model.trim();
  return CODEX_DAEMON_MODEL_RE.test(m) && !/(?:^|:)\.{1,2}(?::|$)/.test(m);
}

export type WizardHubProviderApplyMode =
  | 'codex_daemon_bind'
  | 'post_create_apply_hub_provider'
  | 'none';

/** Exact application path backed by Hub + daemon/node contracts for each runtime. */
export function wizardHubProviderApplyMode(
  runtimeId: string,
  opencodeGeneration?: OpenCodeGeneration,
): WizardHubProviderApplyMode {
  if (runtimeId === 'codex-app-server') return 'codex_daemon_bind';
  if (runtimeId === 'claude-agent-sdk') return 'post_create_apply_hub_provider';
  if (runtimeId === 'opencode-cli' && opencodeGeneration === 'v2') return 'post_create_apply_hub_provider';
  return 'none';
}

/** Whether the Create Node Wizard should show the Global Provider quick-picker for this runtime. */
export function shouldShowWizardHubProviders(
  runtimeId: string,
  opencodeGeneration?: OpenCodeGeneration,
): boolean {
  return wizardHubProviderApplyMode(runtimeId, opencodeGeneration) !== 'none';
}

/** Compute the default model string brought into the wizard when a user clicks a Global Provider. */
export function defaultWizardModelForProvider(
  provider: Pick<WizardHubProviderItem, 'id' | 'models'>,
  runtimeId: string,
  opencodeGeneration?: OpenCodeGeneration,
): string {
  if (runtimeId === 'codex-app-server') {
    const valid = provider.models.map(m => m.trim()).find(isValidCodexDaemonModel);
    return valid ?? '';
  }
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
  if (runtimeId === 'codex-app-server') {
    if (!providerSupportsProtocol(provider, 'openai-responses')) {
      return { compatible: false, reason: 'protocol_mismatch' };
    }
    return defaultWizardModelForProvider(provider, runtimeId, opencodeGeneration)
      ? { compatible: true, reason: 'ok' }
      : { compatible: false, reason: 'protocol_mismatch' };
  }
  if (runtimeId === 'opencode-cli' && opencodeGeneration === 'v2') {
    return { compatible: true, reason: 'ok' };
  }
  if (runtimeId === 'claude-agent-sdk') {
    return providerSupportsProtocol(provider, 'anthropic-messages')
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

/**
 * Find an already-bound matching Hub Provider on a Codex daemon snapshot so node creation
 * can pass an exact `CreateProviderReference` without an unnecessary re-bind.
 */
export function findBoundCodexHubProviderReference(
  snapshot: ProviderSnapshot,
  provider: Pick<WizardHubProviderItem, 'label' | 'baseUrl' | 'models'> & Partial<Pick<WizardHubProviderItem, 'protocol' | 'endpoints'>>,
  model: string,
): CreateProviderReference | null {
  const chosenModel = model.trim();
  if (!isValidCodexDaemonModel(chosenModel)) return null;
  const expectedLabel = `Hub · ${provider.label}`.slice(0, 100);
  const expectedBaseUrl = provider.protocol
    ? (resolveHubProviderEndpointForProtocol({ protocol: provider.protocol, baseUrl: provider.baseUrl, endpoints: provider.endpoints }, 'openai-responses') ?? provider.baseUrl)
    : provider.baseUrl;
  const expectedModelsJson = JSON.stringify(provider.models);
  for (const saved of snapshot.providers) {
    if (!saved.enabled || !/^hub_[a-f0-9]{24}$/.test(saved.id)) continue;
    if (saved.label !== expectedLabel) continue;
    const auth = saved.runtimes.find(r => r.runtime === 'codex-tui')?.auth.find(a => a.id === 'hub_key');
    if (
      auth?.kind === 'api_key'
      && auth.credential_present
      && auth.baseUrl === expectedBaseUrl
      && JSON.stringify(auth.models) === expectedModelsJson
      && auth.models.includes(chosenModel)
    ) {
      const ref: CreateProviderReference = {
        revision: snapshot.revision,
        provider_id: saved.id,
        auth_id: 'hub_key',
        model: chosenModel,
      };
      if (validCreateProviderReference(ref)) return ref;
    }
  }
  return null;
}

export type CodexWizardHubBindOutcome =
  | { ok: true; daemonProvider: CreateProviderReference; boundNow: boolean }
  | { ok: false; error: string };

export interface CodexWizardHubBindDeps {
  readManagedProviders?: typeof readManagedProviders;
  rpc?: typeof hubManagementRpc;
}

/**
 * Ensure a selected Hub Global Provider (`openai-responses`) is bound onto the target Codex daemon
 * and return an exact verified `CreateProviderReference` for `buildCreateNodeSpec`.
 * Fails closed whenever binding/verification fails so creation never silently drops the provider.
 */
export async function ensureCodexWizardHubProviderBinding(
  cfg: HubConfig,
  daemonId: string,
  provider: WizardHubProviderItem,
  selectedModel: string,
  signal: AbortSignal,
  deps?: CodexWizardHubBindDeps,
): Promise<CodexWizardHubBindOutcome> {
  const expectedBaseUrl = resolveHubProviderEndpointForProtocol(provider, 'openai-responses');
  if (!provider.enabled || !provider.credential_present || !providerSupportsProtocol(provider, 'openai-responses') || !expectedBaseUrl) {
    return { ok: false, error: 'provider_incompatible' };
  }
  if (!providerWriteTransportAllowed(cfg.serverUrl)) {
    return { ok: false, error: 'insecure_transport' };
  }
  const chosenModel = (selectedModel.trim() || defaultWizardModelForProvider(provider, 'codex-app-server')).trim();
  if (!isValidCodexDaemonModel(chosenModel) || !provider.models.includes(chosenModel)) {
    return { ok: false, error: 'model_invalid' };
  }

  const readDaemon = deps?.readManagedProviders ?? readManagedProviders;
  const callRpc = deps?.rpc ?? hubManagementRpc;

  const before = await readDaemon(cfg, daemonId, signal);
  if (before.kind !== 'ready') {
    return { ok: false, error: 'daemon_snapshot_unavailable' };
  }

  const existing = findBoundCodexHubProviderReference(before.snapshot, provider, chosenModel);
  if (existing) {
    return { ok: true, daemonProvider: existing, boundNow: false };
  }

  let expectedId = '';
  const bound = await loadProviderSnapshot({ networkId: cfg.networkId ?? '', daemonId }, async (action, id, requestSignal) => {
    const res = await callRpc(
      cfg,
      'daemon_provider_snapshot',
      action === 'refresh'
        ? {
            action: 'hub_bind',
            id: provider.id,
            revision: provider.revision,
            provider: { daemon_node_id: daemonId, daemon_revision: before.snapshot.revision, confirm: true },
          }
        : { action: 'read', id },
      requestSignal,
    );
    if (action === 'refresh' && res.kind === 'payload') {
      const ref = res.value.provider_reference;
      if (
        res.value.daemon_node_id !== daemonId
        || ref?.network_id !== cfg.networkId
        || ref?.id !== provider.id
        || ref?.revision !== provider.revision
        || !/^hub_[a-f0-9]{24}$/.test(ref?.daemon_provider_id ?? '')
      ) {
        return { kind: 'error' as const };
      }
      expectedId = ref.daemon_provider_id;
    }
    return res;
  }, signal);

  if (bound.kind !== 'ready' || !expectedId || bound.snapshot.revision !== before.snapshot.revision + 1) {
    return { ok: false, error: 'hub_bind_unconfirmed' };
  }

  const saved = bound.snapshot.providers.find(p => p.id === expectedId);
  const auth = saved?.runtimes.find(r => r.runtime === 'codex-tui')?.auth.find(a => a.id === 'hub_key');
  const verified = !!saved?.enabled
    && saved.label === `Hub · ${provider.label}`.slice(0, 100)
    && auth?.kind === 'api_key'
    && auth.credential_present
    && auth.baseUrl === expectedBaseUrl
    && JSON.stringify(auth.models) === JSON.stringify(provider.models)
    && auth.models.includes(chosenModel);

  if (!verified) {
    return { ok: false, error: 'hub_bind_mismatch' };
  }

  const ref: CreateProviderReference = {
    revision: bound.snapshot.revision,
    provider_id: expectedId,
    auth_id: 'hub_key',
    model: chosenModel,
  };
  if (!validCreateProviderReference(ref)) {
    return { ok: false, error: 'invalid_provider_reference' };
  }
  return { ok: true, daemonProvider: ref, boundNow: true };
}

export type PostCreateWizardHubApplyOutcome =
  | { ok: true }
  | { ok: false; error: string };

export interface PostCreateWizardHubApplyDeps {
  applyHubProvider?: (
    cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
    nodeId: string,
    params: { hubProviderId: string },
    opts?: OpenCodeV2CallOptions,
  ) => Promise<OpenCodeV2ProviderOutcome<ApplyHubProviderResult>>;
}

/**
 * Apply a selected Hub Global Provider to a newly registered OpenCode V2 or `claude-agent-sdk` node
 * via Hub's encrypted `apply_hub_provider` relay (aligned with agent-network #4152 & #4154).
 */
export async function applyWizardHubProviderToCreatedNode(
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  provider: Pick<WizardHubProviderItem, 'id'>,
  signal?: AbortSignal,
  deps?: PostCreateWizardHubApplyDeps,
): Promise<PostCreateWizardHubApplyOutcome> {
  const cleanNodeId = nodeId.trim();
  const cleanProviderId = provider.id.trim();
  if (!cleanNodeId || !cleanProviderId) {
    return { ok: false, error: 'invalid_apply_target' };
  }
  try {
    const applyFn = deps?.applyHubProvider ?? applyHubProviderToOpenCodeV2;
    const outcome = await applyFn(cfg, cleanNodeId, { hubProviderId: cleanProviderId }, { signal });
    if (outcome.ok) return { ok: true };
    return { ok: false, error: outcome.message || outcome.error || 'apply_hub_provider_failed' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'apply_hub_provider_failed' };
  }
}
