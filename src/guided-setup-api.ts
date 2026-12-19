import { fetchHubNodes, fetchNodeStatus, fetchScopedStatus, sendTaskInCurrentNetwork, type HubConfig } from './api';
import { createRequirementOnHub } from './requirements-hub';
import type { Requirement } from './requirements-model';
import { readHubProviderCatalog, saveHubProviderConfig } from './hub-provider-management-api';
import { requestModel } from './guided-model-transport';
import {
  availableTargets, containsCredential, localHttp, modelRequest, modelText, normalizeModel, validPlan,
  type Plan, type SetupModel, type Target,
} from './guided-setup';

// No Hub config, cookies, node context or tool definitions travel to the model.
// Never surface service error bodies, headers, URLs or provider exceptions.
export async function askModel(raw: SetupModel, prompt: string, signal: AbortSignal, maxTokens = 1400): Promise<string> {
  const model = normalizeModel(raw);
  if (signal.aborted || !model || containsCredential(prompt, model.key)) throw new Error('invalid_input');
  const { url, headers, body } = modelRequest(model, prompt, maxTokens);
  const response = await requestModel(url, headers, body, signal).catch(() => null);
  if (!response?.ok || response.redirected || Number(response.headers.get('Content-Length')) > 512_000) {
    throw new Error([401, 403].includes(response?.status ?? 0) ? 'credentials' : 'unavailable');
  }
  const text = modelText(await response.json().catch(() => null), model.protocol);
  if (signal.aborted || !text || containsCredential(text, model.key)) throw new Error('bad_response');
  return text;
}

export function canSaveModel(cfg: HubConfig, model: SetupModel): boolean {
  try {
    const hub = new URL(cfg.serverUrl);
    return !model.saved && !!cfg.networkId && !!model.key && !hub.username && !hub.password
      && (hub.protocol === 'https:' || localHttp(hub, false))
      && new URL(model.baseUrl).protocol === 'https:';
  } catch { return false; }
}

// Create-only. A lost acknowledgement can be reconciled without ever editing
// an existing provider or changing any node's current model.
export async function addSetupProvider(cfg: HubConfig, raw: SetupModel, id: string, signal: AbortSignal) {
  const model = normalizeModel(raw);
  if (!model || !canSaveModel(cfg, model) || signal.aborted) return null;
  const form = { id, enabled: true, label: model.model, protocol: model.protocol, baseUrl: model.baseUrl,
    models: model.model, key: model.key, revision: 0 };
  const saved = await saveHubProviderConfig(cfg, form, signal);
  if (saved || signal.aborted) return saved;
  const list = await readHubProviderCatalog(cfg, signal);
  return list?.find(p => p.id === id && p.revision === 1 && p.enabled && p.credential_present && p.label === form.label
    && p.protocol === form.protocol && p.baseUrl === form.baseUrl && p.models.length === 1 && p.models[0] === form.models) ?? null;
}

export async function createPlan(cfg: HubConfig, plan: Plan, clientId: string) {
  if (!cfg.networkId || !clientId || !validPlan(plan, '')) throw new Error('invalid_setup');
  return createRequirementOnHub(cfg, {
    name: plan.title, description: plan.goal, checklist: plan.steps, priority: 'normal',
    assignee: '', due: '', column: 'pool', clientId,
  });
}

export function matchesPlan(row: Requirement, plan: Plan): boolean {
  return !!row.id && row.name === plan.title && row.description === plan.goal && row.checklist?.length === plan.steps.length
    && row.checklist.every((item, i) => item.text === plan.steps[i]);
}

export async function listTargets(cfg: HubConfig) {
  if (!cfg.networkId) return [];
  const [status, catalog] = await Promise.all([fetchScopedStatus(cfg), fetchHubNodes(cfg, { light: true })]);
  return availableTargets(cfg.networkId, status.sessions, catalog.nodes);
}

export async function sendPlan(cfg: HubConfig, target: Target, message: string, clientId: string, signal: AbortSignal) {
  if (!cfg.networkId || signal.aborted) throw new Error('target_changed');
  const [status, catalog] = await Promise.all([fetchNodeStatus(cfg, target.alias), fetchHubNodes(cfg, { light: true })]);
  const fresh = availableTargets(cfg.networkId, status.sessions, catalog.nodes);
  if (signal.aborted || !fresh.some(row => row.alias === target.alias && row.id === target.id)
    || !status.sessions.some(row => row.network_id === cfg.networkId && row.alias === target.alias && row.node_id === target.id))
    throw new Error('target_changed');
  return sendTaskInCurrentNetwork(cfg, target.alias, message, clientId);
}
