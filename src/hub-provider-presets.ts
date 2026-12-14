// #6100 (parent #6097) & #6207 — 9 one-click preset templates, exact 6-field matching,
// cross-endpoint credential clearing, and real-time summary helpers for Hub Global Provider.
// Pure module: zero React Native imports so all preset mappings are directly unit-testable.
import {
  HUB_PROVIDER_PROTOCOLS,
  listHubProviderSupportedProtocols,
  parseHubProviderModelsInput,
  providerHasDualOpenAiAndAnthropic,
  type HubProvider,
  type HubProviderEndpoints,
  type HubProviderForm,
  type HubProviderProtocol,
} from './hub-provider-management';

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

export type HubProviderCommonPresetId = Exclude<HubProviderPresetId, 'custom'>;

export interface HubProviderPreset {
  presetId: HubProviderPresetId;
  /** i18n key for the chip / button display label. */
  nameKey: string;
  /** Default provider ID when creating a new configuration (empty for custom). */
  id: string;
  /** Default display label written into the form when no localized label override is passed. */
  defaultLabel: string;
  /** Built-in zh/en localized labels recognized as unmodified preset defaults during edit folding. */
  builtInLabels: readonly string[];
  protocol: HubProvider['protocol'];
  baseUrl: string;
  /** Optional multi-protocol endpoints (e.g. OpenAI + Anthropic sharing one API Key, #6258). */
  endpoints?: HubProviderEndpoints;
  models: readonly string[];
}

export const HUB_PROVIDER_PRESETS: readonly HubProviderPreset[] = [
  {
    presetId: 'openai',
    nameKey: 'hubProvider.preset.openai',
    id: 'openai',
    defaultLabel: 'OpenAI',
    builtInLabels: ['OpenAI'],
    protocol: 'openai-responses',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-5.4', 'gpt-5.4-mini', 'gpt-4.1', 'o4-mini'],
  },
  {
    presetId: 'anthropic',
    nameKey: 'hubProvider.preset.anthropic',
    id: 'anthropic',
    defaultLabel: 'Anthropic',
    builtInLabels: ['Anthropic'],
    protocol: 'anthropic-messages',
    baseUrl: 'https://api.anthropic.com',
    models: ['claude-sonnet-4-5', 'claude-opus-4-1', 'claude-haiku-4-5'],
  },
  {
    presetId: 'deepseek',
    nameKey: 'hubProvider.preset.deepseek',
    id: 'deepseek',
    defaultLabel: 'DeepSeek',
    builtInLabels: ['DeepSeek'],
    // DeepSeek's Codex integration uses Responses at the API root.
    // https://api-docs.deepseek.com/quick_start/agent_integrations/codex/
    protocol: 'openai-responses',
    baseUrl: 'https://api.deepseek.com',
    endpoints: {
      'openai-responses': 'https://api.deepseek.com',
      'openai-chat-completions': 'https://api.deepseek.com/v1',
      'anthropic-messages': 'https://api.deepseek.com/anthropic',
    },
    models: ['deepseek-flash', 'deepseek-v4-pro'],
  },
  {
    presetId: 'openrouter',
    nameKey: 'hubProvider.preset.openrouter',
    id: 'openrouter',
    defaultLabel: 'OpenRouter',
    builtInLabels: ['OpenRouter'],
    protocol: 'openai-chat-completions',
    baseUrl: 'https://openrouter.ai/api/v1',
    models: ['anthropic/claude-sonnet-4-5', 'openai/gpt-4.1', 'deepseek/deepseek-chat'],
  },
  {
    presetId: 'dashscope',
    nameKey: 'hubProvider.preset.dashscope',
    id: 'dashscope',
    defaultLabel: '阿里云百炼 (DashScope)',
    builtInLabels: ['阿里云百炼 (DashScope)', '阿里云百炼', 'Alibaba DashScope'],
    protocol: 'openai-chat-completions',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    endpoints: {
      'openai-chat-completions': 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      'anthropic-messages': 'https://dashscope.aliyuncs.com/apps/anthropic',
    },
    models: ['qwen3-coder-plus', 'qwen-plus', 'qwen-max'],
  },
  {
    presetId: 'kimi',
    nameKey: 'hubProvider.preset.kimi',
    id: 'kimi',
    defaultLabel: 'Kimi (Moonshot)',
    builtInLabels: ['Kimi (Moonshot)'],
    protocol: 'openai-chat-completions',
    baseUrl: 'https://api.moonshot.cn/v1',
    endpoints: {
      'openai-chat-completions': 'https://api.moonshot.cn/v1',
      'anthropic-messages': 'https://api.moonshot.cn/anthropic',
    },
    models: ['kimi-k2-0905-preview', 'moonshot-v1-128k'],
  },
  {
    presetId: 'minimax',
    nameKey: 'hubProvider.preset.minimax',
    id: 'minimax',
    defaultLabel: 'MiniMax',
    builtInLabels: ['MiniMax'],
    protocol: 'anthropic-messages',
    baseUrl: 'https://api.minimaxi.com/anthropic',
    endpoints: {
      'anthropic-messages': 'https://api.minimaxi.com/anthropic',
      'openai-chat-completions': 'https://api.minimaxi.com/v1',
    },
    models: ['MiniMax-M1', 'MiniMax-Text-01'],
  },
  {
    presetId: 'zhipu',
    nameKey: 'hubProvider.preset.zhipu',
    id: 'zhipu',
    defaultLabel: '智谱 GLM',
    builtInLabels: ['智谱 GLM', 'Zhipu GLM'],
    protocol: 'openai-chat-completions',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    endpoints: {
      'openai-chat-completions': 'https://open.bigmodel.cn/api/paas/v4',
      'anthropic-messages': 'https://open.bigmodel.cn/api/anthropic',
    },
    models: ['glm-4.5', 'glm-4.5-air', 'glm-4-plus'],
  },
  {
    presetId: 'custom',
    nameKey: 'hubProvider.preset.custom',
    id: '',
    defaultLabel: '',
    builtInLabels: [],
    protocol: 'openai-chat-completions',
    baseUrl: '',
    models: [],
  },
];

export function isCommonHubProviderPresetId(
  presetId: HubProviderPresetId | null | undefined,
): presetId is HubProviderCommonPresetId {
  return !!presetId && presetId !== 'custom' && HUB_PROVIDER_PRESETS.some(p => p.presetId === presetId);
}

export function getHubProviderPreset(presetId: HubProviderPresetId | null | undefined): HubProviderPreset | null {
  if (!presetId) return null;
  return HUB_PROVIDER_PRESETS.find(p => p.presetId === presetId) ?? null;
}

/**
 * Normalize an endpoint URL for comparison while PRESERVING path case.
 * Scheme and host are case-insensitive per RFC 3986; path segments remain case-sensitive;
 * trailing slashes are stripped.
 */
export function normalizeHubProviderEndpointUrl(url: string): string {
  const trimmed = typeof url === 'string' ? url.trim() : '';
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.protocol}//${parsed.host}${cleanPath}${parsed.search}${parsed.hash}`;
  } catch {
    return trimmed.replace(/\/+$/, '');
  }
}

/** True only when both URLs are non-empty and point to the exact same endpoint (path case preserved). */
export function sameHubProviderEndpoint(urlA: string, urlB: string): boolean {
  const a = normalizeHubProviderEndpointUrl(urlA);
  const b = normalizeHubProviderEndpointUrl(urlB);
  return !!a && !!b && a === b;
}

/** Extract `host` (hostname + optional non-default port) from a valid HTTP(S) base URL, or null. */
export function extractHubProviderHostname(baseUrl: string): string | null {
  const trimmed = typeof baseUrl === 'string' ? baseUrl.trim() : '';
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.host || null;
  } catch {
    return null;
  }
}

/**
 * Apply one of the 9 provider presets to a HubProviderForm.
 * - Cross-endpoint security (#6207): whenever `currentForm.baseUrl` is non-empty and the target
 *   endpoint differs (including switching to `custom` on create), credentials (`key`, `secretKeyRef`)
 *   are CLEARED so an old key/secret reference can never be submitted to a different endpoint.
 * - Preserves credentials only when `currentForm.baseUrl` was blank or points to the same endpoint.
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
  const prevUrl = currentForm.baseUrl.trim();
  if (preset.presetId === 'custom') {
    if (isEditing) return { ...currentForm };
    const clearCreds = prevUrl.length > 0;
    return {
      ...currentForm,
      id: '',
      label: '',
      protocol: preset.protocol,
      baseUrl: '',
      endpoints: undefined,
      models: '',
      ...(clearCreds ? { key: '', secretKeyRef: undefined } : {}),
    };
  }
  const clearCreds = prevUrl.length > 0 && !sameHubProviderEndpoint(prevUrl, preset.baseUrl);
  return {
    ...currentForm,
    id: isEditing ? currentForm.id : preset.id,
    label: (opts?.label?.trim() || preset.defaultLabel),
    protocol: preset.protocol,
    baseUrl: preset.baseUrl,
    endpoints: preset.endpoints ? { ...preset.endpoints } : undefined,
    models: preset.models.join(', '),
    ...(clearCreds ? { key: '', secretKeyRef: undefined } : {}),
  };
}

/**
 * Detect which preset chip matches the current form's URL/ID (or `custom` / `null` if blank).
 * NOTE (#6207): This ONLY checks URL/ID for chip highlighting and MUST NOT be used alone to decide
 * whether Advanced Settings should collapse — use `findExactMatchingHubProviderPreset` instead.
 */
export function detectHubProviderPresetId(
  form: Pick<HubProviderForm, 'id' | 'baseUrl'>,
): HubProviderPresetId | null {
  const normUrl = normalizeHubProviderEndpointUrl(form.baseUrl);
  const normId = form.id.trim().toLowerCase();
  if (!normUrl && !normId) return null;
  for (const preset of HUB_PROVIDER_PRESETS) {
    if (preset.presetId === 'custom') continue;
    if (normUrl && [preset.baseUrl, ...Object.values(preset.endpoints ?? {})]
      .some(url => normalizeHubProviderEndpointUrl(url) === normUrl)) return preset.presetId;
  }
  for (const preset of HUB_PROVIDER_PRESETS) {
    if (preset.presetId === 'custom') continue;
    if (normId && preset.id === normId && !normUrl) return preset.presetId;
  }
  return 'custom';
}

function parseRawModelsOrdered(raw: string): string[] {
  if (typeof raw !== 'string') return [];
  return raw.split(/[,，\n]/).map(m => m.trim()).filter(Boolean);
}

/**
 * Strict 6-field comparison against a single common preset's defaults (#6207):
 * 1. `id` matches `preset.id` exactly;
 * 2. `label` matches `preset.defaultLabel`, built-in zh/en names, or `extraLabels`;
 * 3. `baseUrl` matches `preset.baseUrl` with path case preserved;
 * 4. `models` matches `preset.models` in exact order (no extras, omissions, duplicates, or reordering);
 * 5. `protocol` matches `preset.protocol`;
 * 6. `enabled === true`.
 */
function secondaryEndpointsMatchPreset(
  formEndpoints: HubProviderEndpoints | undefined,
  preset: HubProviderPreset,
): boolean {
  const formSecondary: HubProviderEndpoints = {};
  let hasFormSecondary = false;
  if (formEndpoints) {
    for (const proto of HUB_PROVIDER_PROTOCOLS) {
      if (proto === preset.protocol) continue;
      const val = formEndpoints[proto];
      if (typeof val === 'string' && val.trim()) {
        formSecondary[proto] = val.trim();
        hasFormSecondary = true;
      }
    }
  }
  const presetSecondary: HubProviderEndpoints = {};
  let hasPresetSecondary = false;
  if (preset.endpoints) {
    for (const proto of HUB_PROVIDER_PROTOCOLS) {
      if (proto === preset.protocol) continue;
      const val = preset.endpoints[proto];
      if (typeof val === 'string' && val.trim()) {
        presetSecondary[proto] = val.trim();
        hasPresetSecondary = true;
      }
    }
  }
  if (!hasPresetSecondary) {
    return !hasFormSecondary;
  }
  // Legacy Hub rows without `endpoints` remain foldable if all 6 core fields match.
  if (!hasFormSecondary) {
    return formEndpoints === undefined;
  }
  for (const proto of HUB_PROVIDER_PROTOCOLS) {
    if (proto === preset.protocol) continue;
    const fVal = formSecondary[proto];
    const pVal = presetSecondary[proto];
    if (Boolean(fVal) !== Boolean(pVal)) return false;
    if (fVal && pVal && !sameHubProviderEndpoint(fVal, pVal)) return false;
  }
  return true;
}

export function matchesHubProviderPresetDefaults(
  form: Pick<HubProviderForm, 'id' | 'label' | 'baseUrl' | 'models' | 'protocol' | 'enabled' | 'endpoints'>,
  presetId: HubProviderCommonPresetId,
  extraLabels?: readonly string[],
): boolean {
  const preset = HUB_PROVIDER_PRESETS.find(p => p.presetId === presetId);
  if (!preset || preset.presetId === 'custom') return false;
  if (!form.enabled) return false;
  if (form.id.trim() !== preset.id) return false;
  const acceptedLabels = new Set<string>([
    preset.defaultLabel,
    ...preset.builtInLabels,
    ...(extraLabels ?? []).map(s => s.trim()).filter(Boolean),
  ]);
  if (!acceptedLabels.has(form.label.trim())) return false;
  if (!sameHubProviderEndpoint(form.baseUrl, preset.baseUrl)) return false;
  const rawModels = parseRawModelsOrdered(form.models);
  if (rawModels.length !== preset.models.length) return false;
  for (let i = 0; i < preset.models.length; i += 1) {
    if (rawModels[i] !== preset.models[i]) return false;
  }
  if (form.protocol !== preset.protocol) return false;
  if (!secondaryEndpointsMatchPreset(form.endpoints, preset)) return false;
  return true;
}

/**
 * Return the common preset whose 6 defaults match ALL 6 form fields identically, or `null`.
 * Only when this returns non-null may an edited provider default to collapsed Advanced Settings.
 */
export function findExactMatchingHubProviderPreset(
  form: Pick<HubProviderForm, 'id' | 'label' | 'baseUrl' | 'models' | 'protocol' | 'enabled' | 'endpoints'>,
  extraLabelsByPreset?: Partial<Record<HubProviderCommonPresetId, readonly string[]>>,
): HubProviderCommonPresetId | null {
  for (const preset of HUB_PROVIDER_PRESETS) {
    if (preset.presetId === 'custom') continue;
    if (matchesHubProviderPresetDefaults(form, preset.presetId, extraLabelsByPreset?.[preset.presetId])) {
      return preset.presetId;
    }
  }
  return null;
}

/**
 * True when a form associated with a common preset has customized any of the 5 config fields
 * (`id`, `label`, `baseUrl`, `models`, `protocol`) or secondary endpoints relative to that preset's defaults.
 */
export function hasModifiedHubProviderPresetConfig(
  form: Pick<HubProviderForm, 'id' | 'label' | 'baseUrl' | 'models' | 'protocol' | 'enabled' | 'endpoints'>,
  referencePresetId: HubProviderCommonPresetId | null,
  extraLabels?: readonly string[],
): boolean {
  if (!referencePresetId) return false;
  return !matchesHubProviderPresetDefaults({ ...form, enabled: true }, referencePresetId, extraLabels);
}

export interface HubProviderSummaryResult {
  name: string;
  modelsText: string;
  endpointText: string;
  isOfficialEndpoint: boolean;
  isModified: boolean;
  isDisabled: boolean;
  supportedProtocols: HubProviderProtocol[];
  isDualProtocol: boolean;
  dualProtocolText: string | null;
  text: string;
}

/** Build the live 1-line / compact summary string displayed below the credential field (#6207 & #6258). */
export function buildHubProviderSummary(
  form: Pick<HubProviderForm, 'id' | 'label' | 'baseUrl' | 'models' | 'protocol' | 'enabled' | 'endpoints'>,
  opts: {
    narrow: boolean;
    referencePresetId: HubProviderCommonPresetId | null;
    extraLabels?: readonly string[];
    translate: (key: string, values?: Record<string, string | number>) => string;
  },
): HubProviderSummaryResult {
  const { narrow, referencePresetId, extraLabels, translate } = opts;
  const preset = referencePresetId ? getHubProviderPreset(referencePresetId) : null;
  const presetLocalizedName = preset ? translate(preset.nameKey) : '';
  const name = form.label.trim() || presetLocalizedName || form.id.trim() || translate('hubProvider.summary.unnamed');

  const models = parseHubProviderModelsInput(form.models);
  const fullModels = models.join(', ');
  const useCompactModels = narrow || models.length > 2 || fullModels.length > 36;
  const modelsText = models.length === 0
    ? translate('hubProvider.summary.noModels')
    : useCompactModels
      ? translate('hubProvider.summary.modelsCount', { count: models.length })
      : fullModels;

  // An official primary URL must not lend its badge to an unrelated secondary host.
  const urlPresetMatch = HUB_PROVIDER_PRESETS.find(p =>
    p.presetId !== 'custom' && listHubProviderSupportedProtocols(form).every(protocol => {
      const actual = protocol === form.protocol ? form.baseUrl : form.endpoints?.[protocol];
      const expected = protocol === p.protocol ? p.baseUrl : p.endpoints?.[protocol];
      return !!actual && !!expected && sameHubProviderEndpoint(actual, expected);
    }),
  );
  const isOfficialEndpoint = Boolean(urlPresetMatch);
  const host = extractHubProviderHostname(form.baseUrl);
  const endpointText = isOfficialEndpoint
    ? translate('hubProvider.summary.officialEndpoint')
    : (host ?? translate('hubProvider.summary.unsetEndpoint'));

  const isModified = hasModifiedHubProviderPresetConfig(form, referencePresetId, extraLabels);
  const isDisabled = !form.enabled;
  const supportedProtocols = listHubProviderSupportedProtocols(form);
  const isDualProtocol = providerHasDualOpenAiAndAnthropic(form);
  const dualProtocolText = supportedProtocols.length === 3
    ? translate('hubProvider.summary.threeProtocols')
    : isDualProtocol ? translate('hubProvider.summary.dualProtocol') : null;

  const parts = [name, modelsText, endpointText];
  if (isModified) parts.push(translate('hubProvider.summary.modified'));
  if (isDisabled) parts.push(translate('hubProvider.summary.disabled'));

  return {
    name,
    modelsText,
    endpointText,
    isOfficialEndpoint,
    isModified,
    isDisabled,
    supportedProtocols,
    isDualProtocol,
    dualProtocolText,
    text: parts.join(' · '),
  };
}
