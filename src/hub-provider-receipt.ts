import type { HubProvider } from './hub-provider-management';
import type { ApplyHubProviderResult, OpenCodeV2ProviderOutcome, OpenCodeV2ProviderReadbackStatus } from './opencode-v2-provider-api';

export type DeliveryTarget = 'daemon' | 'opencode';
export type DeliveryPhase = 'sending' | 'submitted' | 'bound' | 'restart' | 'refresh' | 'unknown' | 'failed'
  | 'disabled' | 'missingKey' | 'denied' | 'unsupported';

export interface DeliveryReceipt {
  phase: DeliveryPhase;
  at: number;
  // Only retained for a read-only GET after the client's wait ended. Never rendered.
  pendingRequest?: string;
}

// HubProviderPage already remounts on server, network or account changes. Within
// one page an executor can receive many configs, including different revisions.
export function deliveryKey(provider: Pick<HubProvider, 'id' | 'revision'>, kind: DeliveryTarget, target: string) {
  return JSON.stringify([provider.id, provider.revision, kind, target]);
}

export function delivery(phase: DeliveryPhase, pendingRequest?: string): DeliveryReceipt {
  return { phase, at: Date.now(), ...(pendingRequest ? { pendingRequest } : {}) };
}

// A successful transport alone says nothing about which configuration was written.
// Only use the projected Hub contract. Never retain upstream messages or command output.
function confirmed(providerId: string, result: ApplyHubProviderResult | undefined): DeliveryReceipt {
  if (result?.hubProviderId !== providerId || typeof result?.apply?.requiresRestart !== 'boolean') {
    return delivery('unknown');
  }
  return delivery(result.apply.requiresRestart ? 'restart' : 'refresh');
}

function rejected(code: string) {
  switch (code) {
    case 'hub_provider_disabled':
    case 'hub_provider_not_found': return delivery('disabled');
    case 'provider_key_missing': return delivery('missingKey');
    case 'vault_admin_required':
    case 'forbidden': return delivery('denied');
    case 'unsupported': return delivery('unsupported');
    default: return delivery('failed');
  }
}

export function openCodeDelivery(providerId: string, response: OpenCodeV2ProviderOutcome<ApplyHubProviderResult>) {
  if (response.ok) return confirmed(providerId, response.result);
  if (response.error === 'timeout' && response.request_id) return delivery('unknown', response.request_id);
  if (response.networkError || response.cancelled || response.expired || response.error === 'request_id_mismatch'
    || response.error.startsWith('unknown_status:') || /^HTTP 5/.test(response.error)) return delivery('unknown');
  return rejected(response.error);
}

export function checkedDelivery(providerId: string, request: string, result: OpenCodeV2ProviderReadbackStatus<ApplyHubProviderResult>) {
  if (result.kind === 'transient') return delivery('unknown', request);
  if (!('request_id' in result) || result.request_id !== request) return delivery('unknown');
  if (result.kind === 'pending') return delivery('submitted', request);
  if (result.kind === 'succeeded') return confirmed(providerId, result.result);
  return result.expired ? delivery('unknown') : rejected(result.error);
}
