import { HUB_PROVIDER_PRESETS, type HubProviderPresetId } from './hub-provider-presets';
import type { HubProvider } from './hub-provider-management';
import type { SetupModel } from './guided-setup';

export type SetupSource = HubProviderPresetId | 'local';
export type SavedSetup = { id: string; revision: number; networkId: string; viaHub: boolean };
export type SetupDirectory = { providers: HubProvider[]; allowed: ReadonlySet<string> };
export const primarySources: SetupSource[] = ['deepseek', 'minimax', 'openai', 'anthropic'];
export const moreSources: SetupSource[] = ['dashscope', 'kimi', 'zhipu', 'openrouter'];
const presets = HUB_PROVIDER_PRESETS.filter(p => p.presetId !== 'custom').map(p => {
  // The guide calls the API directly. Use the text endpoint, not a Codex adapter.
  if (p.presetId === 'deepseek') return { ...p, protocol: 'openai-chat-completions' as const,
    baseUrl: p.endpoints!['openai-chat-completions']! };
  // https://platform.minimaxi.com/docs/api-reference/text-anthropic-api
  if (p.presetId === 'minimax') return { ...p, baseUrl: 'https://api.minimax.cn/anthropic/v1',
    models: ['MiniMax-M4', 'MiniMax-M3.1-Flash', 'MiniMax-M3'] };
  return p;
});

export function setupPreset(id: SetupSource) {
  return presets.find(p => p.presetId === id);
}

export function freshSetupModel(source: SetupSource): SetupModel {
  const p = setupPreset(source);
  return { source, key: '', protocol: p?.protocol ?? 'openai-chat-completions', model: p?.models[0] ?? '',
    baseUrl: p?.baseUrl ?? (source === 'local' ? 'http://127.0.0.1:11434/v1' : '') };
}

export const defaultModel = freshSetupModel('deepseek');
export function needsKey(model: SetupModel) {
  if (model.saved?.viaHub || model.key.trim()) return false;
  if (model.saved) return true;
  const host = new URL(model.baseUrl).hostname;
  return presets.some(p => new URL(p.baseUrl).hostname === host);
}

export function selectSavedProvider(directory: SetupDirectory, networkId: string, id?: string): SetupModel | null {
  const p = directory.providers.find(item => (!id || item.id === id) && item.enabled && item.models.length);
  if (!p || !networkId) return null;
  return { key: '', protocol: p.protocol, baseUrl: p.baseUrl, model: p.models[0],
    saved: { id: p.id, revision: p.revision, networkId, viaHub: directory.allowed.has(p.id) && p.credential_present } };
}

// Undefined means the guide is untouched. Even a late directory response
// must never replace an explicit template choice or a personal key draft.
export function initialSetupModel(directory: SetupDirectory | null | undefined, networkId: string) {
  const saved = directory && selectSavedProvider(directory, networkId);
  return saved?.saved?.viaHub ? saved : defaultModel;
}

export function availableSetupProviders(providers: HubProvider[], ids: unknown): SetupDirectory {
  // A provider list is public metadata. Never treat credential_present as an API key.
  const enabled = providers.filter(p => p.enabled && p.models.length);
  const allowed = new Set<string>(Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : []);
  const usable = (item: HubProvider) => Number(item.credential_present && allowed.has(item.id));
  return { providers: enabled.sort((a, b) => usable(b) - usable(a)), allowed };
}
