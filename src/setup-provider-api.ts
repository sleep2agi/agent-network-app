import type { HubConfig } from './api';
import { providerFetch } from './daemon-provider-management-api';
import { hubManagementRpc } from './hub-provider-management-api';
import { parseHubProviderCatalog } from './hub-provider-management';
import { currentLanguage } from './i18n';
import { containsCredential, draftPrompt, normalizeModel, planPrompt, type Plan, type SetupModel } from './guided-setup';
import { askModel } from './guided-setup-api';
import { availableSetupProviders } from './setup-providers';

export async function loadSetupDirectory(cfg: HubConfig, signal: AbortSignal) {
  if (!cfg.networkId) return null;
  const reply = await hubManagementRpc(cfg, 'daemon_provider_snapshot', { action: 'hub_read', id: 'hub', provider: { include_guided_setup: true } }, signal);
  if (signal.aborted || reply.kind !== 'payload') return null;
  const providers = parseHubProviderCatalog(reply.value, cfg.networkId);
  return providers ? availableSetupProviders(providers, reply.value.guided_setup_provider_ids) : null;
}

type Work = { goal: string } | { plan: Plan; previous: string[] };

// The server resolves the primary endpoint and key only for this revision. No
// endpoint override, key reference, raw prompt, agent tool or request headers.
export function setupHubRequest(cfg: HubConfig, model: SetupModel, work: Work) {
  const saved = model.saved;
  if (!saved?.viaHub || model.key || !saved.id || !cfg.networkId || saved.networkId !== cfg.networkId
    || !Number.isSafeInteger(saved.revision) || saved.revision < 1 || !normalizeModel(model)) throw new Error('provider_changed');
  const payload = 'plan' in work
    ? { kind: 'draft', goal: work.plan.goal, steps: work.plan.steps, previous: work.previous }
    : { kind: 'plan', goal: work.goal };
  return {
    url: cfg.serverUrl.replace(/\/+$/, '') + '/api/providers/' + encodeURIComponent(saved.id)
      + '/guided-setup?network_id=' + encodeURIComponent(cfg.networkId),
    body: JSON.stringify({ revision: saved.revision, model: model.model, language: currentLanguage(), ...payload }),
  };
}

export async function generateSetup(cfg: HubConfig, model: SetupModel, work: Work, signal: AbortSignal) {
  const prompt = 'plan' in work ? draftPrompt(work.plan, work.previous) : planPrompt(work.goal);
  if (!model.saved?.viaHub) return askModel(model, prompt, signal, 'plan' in work ? 1800 : 1400);
  if (signal.aborted || containsCredential(prompt, '')) throw new Error('invalid_input');
  const { url, body } = setupHubRequest(cfg, model, work);
  const response = await providerFetch(url, { method: 'POST', signal, body,
    headers: { Authorization: 'Bearer ' + cfg.token, 'Content-Type': 'application/json' } }, true);
  if ([403, 404, 409].includes(response.status)) throw new Error('provider_changed');
  if (!response.ok || response.redirected || Number(response.headers.get('Content-Length')) > 120_000) {
    throw new Error('unavailable');
  }
  const data = await response.json().catch(() => null);
  if (signal.aborted || !data?.ok || data.network_id !== cfg.networkId || data.provider_id !== model.saved.id
    || data.revision !== model.saved.revision || data.model !== model.model || typeof data.text !== 'string'
    || !data.text.trim() || data.text.length > 16_000 || containsCredential(data.text, '')) throw new Error('bad_response');
  return data.text.trim() as string;
}
