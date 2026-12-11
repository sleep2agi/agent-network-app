// #6100 (parent #6097) — 9 one-click preset templates for Hub Global Provider configuration.
// Pure module: zero React Native imports so all preset mappings are directly unit-testable.
import type { HubProvider, HubProviderForm } from './hub-provider-management';

export type HubProviderPresetId =
  | 'openai'
  | 'anthropic'
  | 'deepseek'
  | 'openrouter'
  | 'dashscope'
  | 'kimi'
  | 'minimax'
  | 'zhipu'
  | 'custom';

export interface HubProviderPreset {
  presetId: HubProviderPresetId;
  /** i18n key for the chip / button display label. */
  nameKey: string;
  /** Default provider ID when creating a new configuration (empty for custom). */
  id: string;
  /** Default display label written into the form when no localized label override is passed. */
  defaultLabel: string;
  protocol: HubProvider['protocol'];
  baseUrl: string;
  models: readonly string[];
}

export const HUB_PROVIDER_PRESETS: readonly HubProviderPreset[] = [
  {
    presetId: 'openai',
    nameKey: 'hubProvider.preset.openai',
    id: 'openai',
    defaultLabel: 'OpenAI',
    protocol: 'openai-responses',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-5.4', 'gpt-5.4-mini', 'gpt-4.1', 'o4-mini'],
  },
  {
    presetId: 'anthropic',
    nameKey: 'hubProvider.preset.anthropic',
    id: 'anthropic',
    defaultLabel: 'Anthropic',
    protocol: 'anthropic-messages',
    baseUrl: 'https://api.anthropic.com',
    models: ['claude-sonnet-4-5', 'claude-opus-4-1', 'claude-haiku-4-5'],
  },
  {
    presetId: 'deepseek',
    nameKey: 'hubProvider.preset.deepseek',
    id: 'deepseek',
    defaultLabel: 'DeepSeek',
    protocol: 'openai-chat-completions',
    baseUrl: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat', 'deepseek-reasoner'],
  },
  {
    presetId: 'openrouter',
    nameKey: 'hubProvider.preset.openrouter',
    id: 'openrouter',
    defaultLabel: 'OpenRouter',
    protocol: 'openai-chat-completions',
    baseUrl: 'https://openrouter.ai/api/v1',
    models: ['anthropic/claude-sonnet-4-5', 'openai/gpt-4.1', 'deepseek/deepseek-chat'],
  },
  {
    presetId: 'dashscope',
    nameKey: 'hubProvider.preset.dashscope',
    id: 'dashscope',
    defaultLabel: '阿里云百炼 (DashScope)',
    protocol: 'openai-chat-completions',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen3-coder-plus', 'qwen-plus', 'qwen-max'],
  },
  {
    presetId: 'kimi',
    nameKey: 'hubProvider.preset.kimi',
    id: 'kimi',
    defaultLabel: 'Kimi (Moonshot)',
    protocol: 'openai-chat-completions',
    baseUrl: 'https://api.moonshot.cn/v1',
    models: ['kimi-k2-0905-preview', 'moonshot-v1-128k'],
  },
  {
    presetId: 'minimax',
    nameKey: 'hubProvider.preset.minimax',
    id: 'minimax',
    defaultLabel: 'MiniMax',
    protocol: 'anthropic-messages',
    baseUrl: 'https://api.minimaxi.com/anthropic',
    models: ['MiniMax-M1', 'MiniMax-Text-01'],
  },
  {
    presetId: 'zhipu',
    nameKey: 'hubProvider.preset.zhipu',
    id: 'zhipu',
    defaultLabel: '智谱 GLM',
    protocol: 'openai-chat-completions',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    models: ['glm-4.5', 'glm-4.5-air', 'glm-4-plus'],
  },
  {
    presetId: 'custom',
    nameKey: 'hubProvider.preset.custom',
    id: '',
    defaultLabel: '',
    protocol: 'openai-chat-completions',
    baseUrl: '',
    models: [],
  },
];

function normalizeUrl(url: string): string {
  return url.trim().replace(/\/+$/, '').toLowerCase();
}

/**
 * Apply one of the 9 provider presets to a HubProviderForm.
 * - Preserves credentials (`key`, `secretKeyRef`) and `enabled` flag.
 * - When editing an existing config (`revision > 0`), preserves locked `id` and `revision`
 *   (and for `custom`, keeps existing fields intact for free editing).
 */
export function applyHubProviderPreset(
  currentForm: HubProviderForm,
  presetId: HubProviderPresetId,
  opts?: { label?: string },
): HubProviderForm {
  const preset = HUB_PROVIDER_PRESETS.find(p => p.presetId === presetId);
  if (!preset) return currentForm;
  const isEditing = currentForm.revision > 0;
  if (preset.presetId === 'custom') {
    if (isEditing) return { ...currentForm };
    return {
      ...currentForm,
      id: '',
      label: '',
      protocol: preset.protocol,
      baseUrl: '',
      models: '',
    };
  }
  return {
    ...currentForm,
    id: isEditing ? currentForm.id : preset.id,
    label: (opts?.label?.trim() || preset.defaultLabel),
    protocol: preset.protocol,
    baseUrl: preset.baseUrl,
    models: preset.models.join(', '),
  };
}

/** Detect which preset chip matches the current form values (or `custom` / `null` if blank). */
export function detectHubProviderPresetId(
  form: Pick<HubProviderForm, 'id' | 'baseUrl'>,
): HubProviderPresetId | null {
  const normUrl = normalizeUrl(form.baseUrl);
  const normId = form.id.trim().toLowerCase();
  if (!normUrl && !normId) return null;
  for (const preset of HUB_PROVIDER_PRESETS) {
    if (preset.presetId === 'custom') continue;
    if (normUrl && normalizeUrl(preset.baseUrl) === normUrl) return preset.presetId;
  }
  for (const preset of HUB_PROVIDER_PRESETS) {
    if (preset.presetId === 'custom') continue;
    if (normId && preset.id === normId && !normUrl) return preset.presetId;
  }
  return 'custom';
}
