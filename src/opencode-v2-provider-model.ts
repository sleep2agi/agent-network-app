// #6076 (parent #6072 PR4) — Pure logic for OpenCode V2 Provider selection,
// 332+ search & popular ranking, dynamic Form.Fields validation, Key/Vault payload
// mutual exclusion, OAuth/Command state derivation & multi-account safe projection.
// Zero React Native imports so all rules are fast and directly unit-testable.
import type { HubNode } from './api';
import type { PaletteCatalogSnapshot } from './composer-model-palette';
import { HUB_PROTOCOL_LABELS, type HubProvider } from './hub-provider-management';
import { isOpenCodeV2Node } from './opencode-v2-model-list';
import {
  OPENCODE_V2_CUSTOM_PROVIDER_PACKAGES,
  type OpenCodeV2AnswerMap,
  type OpenCodeV2AnswerValue,
  type OpenCodeV2ApplyHint,
  type OpenCodeV2AuthAttempt,
  type OpenCodeV2ConnectKeyRequest,
  type OpenCodeV2CredentialSummary,
  type OpenCodeV2CustomModelCapabilities,
  type OpenCodeV2CustomModelCost,
  type OpenCodeV2CustomModelEntry,
  type OpenCodeV2CustomModelIO,
  type OpenCodeV2CustomModelVariantsMap,
  type OpenCodeV2CustomProviderPackage,
  type OpenCodeV2CustomProviderSettings,
  type OpenCodeV2CustomProviderSummary,
  type OpenCodeV2FormField,
  type OpenCodeV2FormFieldOption,
  type OpenCodeV2IntegrationMethod,
  type OpenCodeV2IntegrationSummary,
  type OpenCodeV2UpsertCustomProviderRequest,
} from './opencode-v2-provider-api';
import type { HubProviderCommonPresetId } from './hub-provider-presets';

interface PopularEntry {
  mark?: HubProviderCommonPresetId;
  ids: readonly string[];
  aliases: readonly string[];
  zhLabel?: string;
}

export const POPULAR_OPENCODE_PROVIDERS: readonly PopularEntry[] = [
  { mark: 'deepseek', ids: ['deepseek'], aliases: ['deepseek', '深度求索', 'ds'], zhLabel: 'DeepSeek' },
  { mark: 'openai', ids: ['openai'], aliases: ['openai', 'chatgpt', 'gpt'], zhLabel: 'OpenAI' },
  { mark: 'anthropic', ids: ['anthropic'], aliases: ['anthropic', 'claude'], zhLabel: 'Anthropic' },
  { mark: 'dashscope', ids: ['alibaba-cn', 'alibaba', 'dashscope', 'bailian'], aliases: ['alibaba', '阿里云', '百炼', '通义', '千问', 'qwen', 'dashscope'], zhLabel: '阿里云百炼' },
  { mark: 'minimax', ids: ['minimax-cn', 'minimax'], aliases: ['minimax', '稀宇', '海螺'], zhLabel: 'MiniMax' },
  { mark: 'kimi', ids: ['moonshotai-cn', 'moonshotai', 'moonshot', 'kimi'], aliases: ['kimi', 'moonshot', '月之暗面'], zhLabel: 'Kimi' },
  { mark: 'openrouter', ids: ['openrouter'], aliases: ['openrouter', 'or'], zhLabel: 'OpenRouter' },
  { ids: ['google', 'google-ai', 'gemini'], aliases: ['google', 'gemini', '谷歌'], zhLabel: 'Google' },
  { ids: ['xai'], aliases: ['xai', 'grok'], zhLabel: 'xAI' },
  { ids: ['opencode', 'opencode-console', 'opencode-zen'], aliases: ['opencode', 'console', 'zen'], zhLabel: 'OpenCode Console' },
  { ids: ['azure', 'azure-openai'], aliases: ['azure', '微软'], zhLabel: 'Azure' },
  { ids: ['amazon-bedrock', 'bedrock'], aliases: ['bedrock', 'aws'], zhLabel: 'Bedrock' },
  { mark: 'zhipu', ids: ['zhipuai-cn', 'zhipuai', 'zhipu', 'zai'], aliases: ['zhipu', '智谱', 'glm'], zhLabel: '智谱' },
  { ids: ['volcengine', 'ark', 'doubao'], aliases: ['volcengine', '火山', '豆包', 'ark'], zhLabel: '火山引擎' },
  { ids: ['ollama'], aliases: ['ollama', '本地'], zhLabel: 'Ollama' },
];

export function popularProviderRank(id: string): number {
  const low = id.trim().toLowerCase();
  for (let i = 0; i < POPULAR_OPENCODE_PROVIDERS.length; i += 1) {
    if (POPULAR_OPENCODE_PROVIDERS[i]!.ids.includes(low)) return i;
  }
  return POPULAR_OPENCODE_PROVIDERS.length + 100;
}

export function providerAliasesForId(id: string): readonly string[] {
  const low = id.trim().toLowerCase();
  for (const entry of POPULAR_OPENCODE_PROVIDERS) {
    if (entry.ids.includes(low)) return entry.aliases;
  }
  return [];
}

export function openCodeProviderMark(id: string): HubProviderCommonPresetId | undefined {
  const low = id.trim().toLowerCase();
  return POPULAR_OPENCODE_PROVIDERS.find(entry => entry.ids.includes(low))?.mark;
}

export function providerPopularBadge(id: string): string | null {
  const low = id.trim().toLowerCase();
  for (const entry of POPULAR_OPENCODE_PROVIDERS) {
    if (entry.ids.includes(low)) return entry.zhLabel ?? null;
  }
  return null;
}

/**
 * Filter 332+ OpenCode V2 integrations by query (matching id, name, description & Chinese/English aliases)
 * and sort with popular providers pinned first (exact/prefix matches first when searching).
 */
export function filterAndSortIntegrations(
  integrations: readonly OpenCodeV2IntegrationSummary[],
  query: string,
): OpenCodeV2IntegrationSummary[] {
  const q = query.trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const filtered = tokens.length === 0
    ? [...integrations]
    : integrations.filter(item => {
        const hay = [
          item.id,
          item.name,
          item.description ?? '',
          ...providerAliasesForId(item.id),
        ]
          .join(' ')
          .toLowerCase();
        return tokens.every(tok => hay.includes(tok));
      });

  return filtered.sort((a, b) => {
    if (q) {
      const aExact = a.id.toLowerCase() === q || a.name.toLowerCase() === q ? 0 : a.id.toLowerCase().startsWith(q) || a.name.toLowerCase().startsWith(q) ? 1 : 2;
      const bExact = b.id.toLowerCase() === q || b.name.toLowerCase() === q ? 0 : b.id.toLowerCase().startsWith(q) || b.name.toLowerCase().startsWith(q) ? 1 : 2;
      if (aExact !== bExact) return aExact - bExact;
    }
    const rA = popularProviderRank(a.id);
    const rB = popularProviderRank(b.id);
    if (rA !== rB) return rA - rB;
    return a.name.localeCompare(b.name);
  });
}

// ── Dynamic Form.Fields ──

export function normalizeFormOption(opt: string | OpenCodeV2FormFieldOption): { value: string; label: string } {
  if (typeof opt === 'string') return { value: opt, label: opt };
  return { value: String(opt.value), label: String(opt.label ?? opt.value) };
}

function isScalarAnswerValue(v: unknown): v is OpenCodeV2AnswerValue {
  return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
}

export function extractMethodFormFields(method: OpenCodeV2IntegrationMethod | null | undefined): OpenCodeV2FormField[] {
  const form = method?.form;
  if (!form) return [];
  const raw: ReadonlyArray<unknown> = Array.isArray(form)
    ? form
    : ('fields' in form && Array.isArray(form.fields) ? form.fields : []);
  const out: OpenCodeV2FormField[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const f = item as Partial<OpenCodeV2FormField>;
    const name = typeof f.name === 'string' && f.name.trim()
      ? f.name.trim()
      : (typeof f.key === 'string' ? f.key.trim() : '');
    if (!name) continue;
    const label = typeof f.label === 'string' && f.label.trim()
      ? f.label
      : (typeof f.title === 'string' && f.title.trim() ? f.title : undefined);
    const type = typeof f.type === 'string' && f.type.trim() ? f.type.trim() : 'string';
    const rawDefault = f.defaultValue !== undefined ? f.defaultValue : f.default;
    const defaultValue = isScalarAnswerValue(rawDefault) ? rawDefault : undefined;
    out.push({
      name,
      label,
      description: f.description,
      placeholder: f.placeholder,
      type,
      required: f.required,
      secret: Boolean(f.secret || f.sensitive),
      ...(defaultValue !== undefined ? { defaultValue } : {}),
      ...(rawDefault !== undefined && defaultValue === undefined ? { default: rawDefault } : {}),
      ...(Array.isArray(f.options) ? { options: f.options } : {}),
    });
  }
  return out;
}

export type DynamicFormValues = Record<string, string | boolean | string[]>;

export function initialFormValues(fields: readonly OpenCodeV2FormField[]): DynamicFormValues {
  const out: DynamicFormValues = {};
  for (const field of fields) {
    const def = field.defaultValue !== undefined ? field.defaultValue : field.default;
    if (field.type === 'boolean') {
      out[field.name] = typeof def === 'boolean' ? def : (def === 'true');
    } else if (field.type === 'multiselect') {
      if (Array.isArray(def)) {
        out[field.name] = def.map(v => String(v).trim()).filter(Boolean);
      } else if (typeof def === 'string' && def.trim()) {
        out[field.name] = def.split(',').map(s => s.trim()).filter(Boolean);
      } else {
        out[field.name] = [];
      }
    } else if (def !== undefined && def !== null) {
      out[field.name] = String(def);
    } else {
      out[field.name] = '';
    }
  }
  return out;
}

export function validateAndBuildFormAnswer(
  fields: readonly OpenCodeV2FormField[],
  values: DynamicFormValues,
): { ok: true; answer: OpenCodeV2AnswerMap } | { ok: false; errors: Record<string, string> } {
  const answer: OpenCodeV2AnswerMap = {};
  const errors: Record<string, string> = {};

  for (const field of fields) {
    const raw = values[field.name];
    const displayName = field.label || field.name;

    if (field.type === 'boolean') {
      answer[field.name] = Boolean(raw);
      continue;
    }

    if (field.type === 'multiselect') {
      const list = Array.isArray(raw)
        ? raw.map(v => String(v).trim()).filter(Boolean)
        : (typeof raw === 'string' ? raw.split(',').map(v => v.trim()).filter(Boolean) : []);
      if (field.required && list.length === 0) {
        errors[field.name] = `请至少选择一项 ${displayName}`;
        continue;
      }
      if (list.length > 0 && Array.isArray(field.options) && field.options.length > 0) {
        const allowed = new Set(field.options.map(o => normalizeFormOption(o).value));
        if (list.some(item => !allowed.has(item))) {
          errors[field.name] = `请从可选项中选择 ${displayName}`;
          continue;
        }
      }
      // Hub OpenCodeV2AnswerMap only accepts scalar `string | number | boolean` (never string[]).
      if (list.length > 0) answer[field.name] = list.join(',');
      continue;
    }

    const str = typeof raw === 'string' ? raw.trim() : (raw === undefined || raw === null ? '' : String(raw).trim());
    if (!str) {
      if (field.required) errors[field.name] = `请填写 ${displayName}`;
      continue;
    }

    if (field.type === 'integer') {
      const num = Number(str);
      if (!Number.isInteger(num)) {
        errors[field.name] = `${displayName} 需要填写整数`;
        continue;
      }
      answer[field.name] = num;
      continue;
    }

    if (field.type === 'number') {
      const num = Number(str);
      if (!Number.isFinite(num)) {
        errors[field.name] = `${displayName} 需要填写有效数字`;
        continue;
      }
      answer[field.name] = num;
      continue;
    }

    if (field.type === 'select' && Array.isArray(field.options) && field.options.length > 0) {
      const allowed = new Set(field.options.map(o => normalizeFormOption(o).value));
      if (!allowed.has(str)) {
        errors[field.name] = `请从可选项中选择 ${displayName}`;
        continue;
      }
      answer[field.name] = str;
      continue;
    }

    answer[field.name] = str;
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, answer };
}

// ── Key vs Hub Vault (secretKeyRef) mutually exclusive payload builder ──

export type KeyInputSource = 'manual' | 'vault';

export function buildConnectKeyPayload(params: {
  integrationID: string;
  source: KeyInputSource;
  apiKey: string;
  secretKeyRef: string;
  label?: string;
  fields: readonly OpenCodeV2FormField[];
  formValues: DynamicFormValues;
}): { ok: true; payload: OpenCodeV2ConnectKeyRequest } | { ok: false; error: string; fieldErrors?: Record<string, string> } {
  const id = params.integrationID.trim();
  if (!id) return { ok: false, error: '请选择 Provider' };

  const formCheck = validateAndBuildFormAnswer(params.fields, params.formValues);
  if (!formCheck.ok) {
    const firstErr = Object.values(formCheck.errors)[0] ?? '请检查表单字段';
    return { ok: false, error: firstErr, fieldErrors: formCheck.errors };
  }

  const label = params.label?.trim();
  const hasAnswer = Object.keys(formCheck.answer).length > 0;

  if (params.source === 'vault') {
    const ref = params.secretKeyRef.trim();
    if (!ref) return { ok: false, error: '请选择一个 Hub 密钥库密钥' };
    return {
      ok: true,
      payload: {
        op: 'connect_key',
        integrationID: id,
        secretKeyRef: ref,
        ...(hasAnswer ? { answer: formCheck.answer } : {}),
        ...(label ? { label } : {}),
      },
    };
  }

  const key = params.apiKey.trim();
  if (!key) return { ok: false, error: '请输入 API Key' };
  return {
    ok: true,
    payload: {
      op: 'connect_key',
      integrationID: id,
      key,
      ...(hasAnswer ? { answer: formCheck.answer } : {}),
      ...(label ? { label } : {}),
    },
  };
}

// ── OAuth / Command state machine ──

export type AuthFlowPhase = 'idle' | 'starting' | 'pending' | 'completing' | 'completed' | 'failed' | 'cancelled' | 'expired';

export interface DerivedAuthFlow {
  phase: AuthFlowPhase;
  isTerminal: boolean;
  needsCodeInput: boolean;
  shouldPoll: boolean;
  remainingSec: number | null;
}

export function authFlowFromAttempt(
  attempt: OpenCodeV2AuthAttempt | null | undefined,
  nowMs = Date.now(),
): DerivedAuthFlow {
  if (!attempt) {
    return { phase: 'idle', isTerminal: false, needsCodeInput: false, shouldPoll: false, remainingSec: null };
  }
  const rawStatus = (attempt.status ?? '').trim().toLowerCase();
  let remainingSec: number | null = null;
  if (attempt.expiresAt) {
    const exp = Date.parse(attempt.expiresAt);
    if (Number.isFinite(exp)) {
      remainingSec = Math.max(0, Math.ceil((exp - nowMs) / 1000));
    }
  }

  if (rawStatus === 'completed' || rawStatus === 'succeeded') {
    return { phase: 'completed', isTerminal: true, needsCodeInput: false, shouldPoll: false, remainingSec: 0 };
  }
  if (rawStatus === 'cancelled' || rawStatus === 'canceled') {
    return { phase: 'cancelled', isTerminal: true, needsCodeInput: false, shouldPoll: false, remainingSec: 0 };
  }
  if (rawStatus === 'failed' || rawStatus === 'error') {
    return { phase: 'failed', isTerminal: true, needsCodeInput: false, shouldPoll: false, remainingSec: 0 };
  }
  if (rawStatus === 'expired' || (remainingSec !== null && remainingSec <= 0)) {
    return { phase: 'expired', isTerminal: true, needsCodeInput: false, shouldPoll: false, remainingSec: 0 };
  }

  return {
    phase: 'pending',
    isTerminal: false,
    needsCodeInput: attempt.mode === 'code',
    shouldPoll: true,
    remainingSec,
  };
}

export function formatCountdown(remainingSec: number | null): string {
  if (remainingSec === null || !Number.isFinite(remainingSec)) return '';
  const clamped = Math.max(0, Math.floor(remainingSec));
  const min = Math.floor(clamped / 60);
  const sec = clamped % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

// ── Multi-account safe projection (zero secret exposure) ──

export interface SafeCredentialRow {
  id: string;
  integrationID: string;
  label: string;
  methodType: string;
  active: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ConnectedProviderGroup {
  integrationID: string;
  name: string;
  modelCount: number | null;
  integration: OpenCodeV2IntegrationSummary | null;
  credentials: SafeCredentialRow[];
}

export function sanitizeCredentialRow(
  raw: OpenCodeV2CredentialSummary,
  fallbackIntegrationId = '',
): SafeCredentialRow {
  const integrationID = (raw.integrationID ?? raw.providerID ?? fallbackIntegrationId).trim();
  const methodType = (raw.methodType ?? raw.method ?? 'key').trim() || 'key';
  const label = (raw.label ?? '').trim() || (methodType === 'oauth' ? 'OAuth 账号' : methodType === 'command' ? 'Command 账号' : '默认凭据');
  return {
    id: String(raw.id),
    integrationID,
    label,
    methodType,
    active: raw.active === true,
    createdAt: raw.createdAt ?? null,
    updatedAt: raw.updatedAt ?? null,
  };
}

export function connectedIntegrationsWithCredentials(
  integrations: readonly OpenCodeV2IntegrationSummary[],
  credentials: readonly OpenCodeV2CredentialSummary[],
): ConnectedProviderGroup[] {
  const byId = new Map<string, OpenCodeV2IntegrationSummary>();
  for (const item of integrations) byId.set(item.id, item);

  const grouped = new Map<string, SafeCredentialRow[]>();
  const seenCredIds = new Set<string>();

  for (const raw of credentials) {
    if (!raw?.id) continue;
    const safe = sanitizeCredentialRow(raw);
    if (!safe.integrationID) continue;
    seenCredIds.add(safe.id);
    const list = grouped.get(safe.integrationID) ?? [];
    list.push(safe);
    grouped.set(safe.integrationID, list);
  }

  // Fallback: include connections embedded on integrations if not already in credentials list.
  for (const item of integrations) {
    for (const conn of item.connections ?? []) {
      if (!conn?.id || seenCredIds.has(conn.id)) continue;
      seenCredIds.add(conn.id);
      const list = grouped.get(item.id) ?? [];
      list.push(sanitizeCredentialRow(conn, item.id));
      grouped.set(item.id, list);
    }
  }

  const out: ConnectedProviderGroup[] = [];
  for (const [integrationID, creds] of grouped.entries()) {
    const integ = byId.get(integrationID) ?? null;
    creds.sort((a, b) => (a.active === b.active ? a.label.localeCompare(b.label) : a.active ? -1 : 1));
    out.push({
      integrationID,
      name: integ?.name ?? integrationID,
      modelCount: integ?.modelCount ?? null,
      integration: integ,
      credentials: creds,
    });
  }

  return out.sort((a, b) => {
    const rA = popularProviderRank(a.integrationID);
    const rB = popularProviderRank(b.integrationID);
    if (rA !== rB) return rA - rB;
    return a.name.localeCompare(b.name);
  });
}

/** Converts an optional `catalog` payload returned by connect_key / oauth_complete into PaletteCatalogSnapshot. */
export function catalogSnapshotFromProviderResult(catalog: unknown): PaletteCatalogSnapshot | null {
  if (!catalog || typeof catalog !== 'object') return null;
  const obj = catalog as Record<string, unknown>;
  if (Array.isArray(obj.models) && obj.models.length > 0) {
    return obj as unknown as PaletteCatalogSnapshot;
  }
  return null;
}

const DEGRADED_SCOPE_LABELS: Record<string, string> = {
  provider: 'Provider 目录',
  credential: '凭据列表',
  model: '模型目录',
};

/**
 * Formats `list_integrations` `degraded` scopes (`Array<"provider" | "credential" | "model">`
 * or legacy boolean) into a user-facing banner notice, or `null` when healthy.
 */
export function formatDegradedNotice(
  degraded: ReadonlyArray<string> | boolean | null | undefined,
): string | null {
  if (Array.isArray(degraded)) {
    const unique = Array.from(new Set(degraded.map(s => String(s).trim()).filter(Boolean)));
    if (unique.length === 0) return null;
    const labels = unique.map(s => DEGRADED_SCOPE_LABELS[s.toLowerCase()] ?? s);
    return `部分数据处于降级状态（${labels.join('、')}），结果可能不完整，请稍后刷新重试。`;
  }
  if (degraded === true) {
    return '目录处于降级模式，仅显示部分已缓存数据，请稍后刷新重试。';
  }
  return null;
}

// ── Custom Provider (opencode.json `providers`) form validation & Hub Provider apply (#6077) ──

// New profiles use adapters that can stream on both the pinned 2.0.22
// CLI and 2.5.1. Keep all six package spellings for existing JSON files.
export const CUSTOM_PROVIDER_PROTOCOLS = [
  { id: 'openai-chat-completions', adapter: '@opencode/ai/providers/openai-compatible', suffix: '/chat/completions' },
  { id: 'openai-responses', adapter: '@opencode/ai/providers/openai/responses', suffix: '/responses' },
  { id: 'anthropic-messages', adapter: '@opencode/ai/providers/anthropic', suffix: '/messages' },
] as const satisfies ReadonlyArray<{
  id: HubProvider['protocol']; adapter: OpenCodeV2CustomProviderPackage; suffix: string;
}>;

type ProtocolOption = typeof CUSTOM_PROVIDER_PROTOCOLS[number];
const PROTOCOL_FOR_PACKAGE = {
  '@opencode/ai/providers/openai-compatible': 'openai-chat-completions',
  '@opencode/ai/providers/openai/chat': 'openai-chat-completions',
  '@opencode/ai/providers/openai-compatible/responses': 'openai-responses',
  '@opencode/ai/providers/openai': 'openai-responses',
  '@opencode/ai/providers/openai/responses': 'openai-responses',
  '@opencode/ai/providers/anthropic': 'anthropic-messages',
} satisfies Record<OpenCodeV2CustomProviderPackage, HubProvider['protocol']>;

export function customProviderProtocol(pkg: OpenCodeV2CustomProviderPackage): ProtocolOption {
  return CUSTOM_PROVIDER_PROTOCOLS.find(p => p.id === PROTOCOL_FOR_PACKAGE[pkg])!;
}

export const OPENCODE_V2_CUSTOM_PACKAGE_OPTIONS = OPENCODE_V2_CUSTOM_PROVIDER_PACKAGES.map(value => ({
  value,
  label: value.replace('@opencode/ai/providers/', ''),
}));

export const OPENCODE_V2_HUB_PROTOCOLS = [
  'openai-responses',
  'openai-chat-completions',
  'anthropic-messages',
] as const;

export function customPackageShortLabel(pkg: string | undefined): string {
  if (!pkg) return 'Custom';
  const known = OPENCODE_V2_CUSTOM_PROVIDER_PACKAGES.find(candidate => candidate === pkg);
  return known ? HUB_PROTOCOL_LABELS[customProviderProtocol(known).id] : pkg;
}

export function isValidCustomProviderId(raw: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{0,63}$/.test(raw.trim());
}

function isLoopbackHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1') return true;
  if (/^127(?:\.\d{1,3}){3}$/.test(h)) {
    return h.split('.').every(part => Number(part) >= 0 && Number(part) <= 255);
  }
  return false;
}

/** Custom Provider baseURL only allows `https://` or loopback `http://`, with no credentials/query/hash. */
export function isValidCustomProviderBaseUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const u = new URL(trimmed);
    if (u.username || u.password || u.search || u.hash) return false;
    if (u.protocol === 'https:') return Boolean(u.hostname);
    if (u.protocol === 'http:') return isLoopbackHost(u.hostname);
    return false;
  } catch {
    return false;
  }
}

// Preview only. A custom gateway may intentionally omit /v1. Never
// rewrite a user's address during selection, validation or submission.
export function customProviderRoute(raw: string, pkg: OpenCodeV2CustomProviderPackage) {
  const base = raw.trim().replace(/\/+$/, '');
  if (!isValidCustomProviderBaseUrl(raw) || /[?#\\\s]/.test(raw.trim())) return null;
  const { id, suffix } = customProviderProtocol(pkg);
  const path = new URL(base).pathname.replace(/\/+$/, '');
  const route = path + suffix;
  const endpoint = CUSTOM_PROVIDER_PROTOCOLS.find(p => path.endsWith(p.suffix));
  if (endpoint && base.endsWith(endpoint.suffix)) {
    return { route, hint: 'endpoint' as const, suggestion: base.slice(0, -endpoint.suffix.length) };
  }
  if (id === 'anthropic-messages' && !/\/v1$/i.test(path)) {
    return { route, hint: 'version' as const, suggestion: base + '/v1' };
  }
  return { route, hint: null, suggestion: null };
}

export function isLoopbackCustomProviderBaseUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'http:' && isLoopbackHost(u.hostname);
  } catch {
    return false;
  }
}

export function parseVariantsCsv(raw: string): string[] {
  return Array.from(new Set(
    raw
      .split(/[,，\n\s]+/)
      .map(s => s.trim())
      .filter(Boolean),
  ));
}

export interface CustomProviderModelDraft {
  modelID: string;
  name: string;
  variantsCsv: string;
  contextLimit: string;
  inputLimit: string;
  outputLimit: string;
  reasoning: boolean;
  imageInput: boolean;
  toolcall: boolean;
  disabled: boolean;
  /** Preserved backend capabilities/cost fields from Summary so editing never drops them. */
  preservedCapabilities?: {
    temperature?: boolean;
    attachment?: boolean;
    input?: OpenCodeV2CustomModelIO;
    output?: OpenCodeV2CustomModelIO;
  };
  preservedCost?: OpenCodeV2CustomModelCost;
}

export interface CustomProviderHeaderDraft {
  key: string;
  value: string;
}

export interface CustomProviderFormDraft {
  editing: boolean;
  id: string;
  name: string;
  package: OpenCodeV2CustomProviderPackage;
  baseURL: string;
  credentialSource: KeyInputSource;
  apiKey: string;
  secretKeyRef: string;
  apiKeyEnvName: string;
  /** Positive integer milliseconds as string, empty for default, or `'false'` to disable timeout. */
  timeout: string;
  headerTimeout: string;
  chunkTimeout: string;
  transport?: OpenCodeV2CustomProviderSettings['transport'];
  /** Env var names array (`env?: string[]`), aligned with backend contract. */
  env?: string[];
  headers: CustomProviderHeaderDraft[];
  models: CustomProviderModelDraft[];
  existingCredentialPresent?: boolean;
  existingHeaderKeys?: string[];
}

export function createEmptyCustomModelDraft(): CustomProviderModelDraft {
  return {
    modelID: '',
    name: '',
    variantsCsv: '',
    contextLimit: '',
    inputLimit: '',
    outputLimit: '',
    reasoning: false,
    imageInput: false,
    toolcall: true,
    disabled: false,
  };
}

export function createEmptyCustomProviderDraft(): CustomProviderFormDraft {
  return {
    editing: false,
    id: '',
    name: '',
    package: '@opencode/ai/providers/openai-compatible',
    baseURL: '',
    credentialSource: 'manual',
    apiKey: '',
    secretKeyRef: '',
    apiKeyEnvName: '',
    timeout: '',
    headerTimeout: '',
    chunkTimeout: '',
    headers: [],
    models: [createEmptyCustomModelDraft()],
  };
}

export function customProviderDraftFromSummary(summary: OpenCodeV2CustomProviderSummary): CustomProviderFormDraft {
  const pkg = OPENCODE_V2_CUSTOM_PROVIDER_PACKAGES.includes(summary.package as OpenCodeV2CustomProviderPackage)
    ? (summary.package as OpenCodeV2CustomProviderPackage)
    : '@opencode/ai/providers/openai-compatible';
  const models: CustomProviderModelDraft[] = (summary.models ?? []).map(m => {
    const caps = m.capabilities;
    const preservedCaps: CustomProviderModelDraft['preservedCapabilities'] = caps
      ? {
          ...(caps.temperature !== undefined ? { temperature: caps.temperature } : {}),
          ...(caps.attachment !== undefined ? { attachment: caps.attachment } : {}),
          ...(caps.input ? { input: { ...caps.input } } : {}),
          ...(caps.output ? { output: { ...caps.output } } : {}),
        }
      : undefined;
    return {
      modelID: m.modelID,
      name: m.name || m.modelID,
      variantsCsv: (m.variants ?? []).join(', '),
      contextLimit: m.limit?.context !== undefined ? String(m.limit.context) : '',
      inputLimit: m.limit?.input !== undefined ? String(m.limit.input) : '',
      outputLimit: m.limit?.output !== undefined ? String(m.limit.output) : '',
      reasoning: caps?.reasoning === true,
      imageInput: caps?.input?.image === true,
      toolcall: caps?.toolcall !== false,
      disabled: m.disabled === true,
      ...(preservedCaps && Object.keys(preservedCaps).length > 0 ? { preservedCapabilities: preservedCaps } : {}),
      ...(m.cost ? { preservedCost: { ...m.cost } } : {}),
    };
  });
  const rawTimeout = summary.settings?.timeout;
  const timeoutStr = rawTimeout === false
    ? 'false'
    : (typeof rawTimeout === 'number' ? String(rawTimeout) : '');
  const envNames = Array.isArray(summary.envNames) ? summary.envNames.filter(Boolean) : [];
  return {
    editing: true,
    id: summary.id,
    name: summary.name || summary.id,
    package: pkg,
    baseURL: summary.settings?.baseURL ?? '',
    credentialSource: 'manual',
    apiKey: '',
    secretKeyRef: '',
    apiKeyEnvName: envNames[0] ?? '',
    timeout: timeoutStr,
    headerTimeout: summary.settings?.headerTimeout !== undefined ? String(summary.settings.headerTimeout) : '',
    chunkTimeout: summary.settings?.chunkTimeout !== undefined ? String(summary.settings.chunkTimeout) : '',
    ...(summary.settings?.transport ? { transport: summary.settings.transport } : {}),
    ...(envNames.length > 0 ? { env: [...envNames] } : {}),
    headers: [],
    models: models.length > 0 ? models : [createEmptyCustomModelDraft()],
    existingCredentialPresent: summary.credentialPresent,
    existingHeaderKeys: [...(summary.headerKeys ?? [])],
  };
}

function parsePositiveIntField(raw: string, label: string): { ok: true; value?: number } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true };
  if (!/^\d+$/.test(trimmed)) return { ok: false, error: `${label} 需要填写正整数（毫秒/Token）` };
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n <= 0) return { ok: false, error: `${label} 需要大于 0` };
  return { ok: true, value: n };
}

function parseTimeoutField(raw: string): { ok: true; value?: number | false } | { ok: false; error: string } {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return { ok: true };
  if (trimmed === 'false') return { ok: true, value: false };
  return parsePositiveIntField(raw, '请求超时');
}

const VALID_TRANSPORTS = new Set<NonNullable<OpenCodeV2CustomProviderSettings['transport']>>([
  'http',
  'sse',
  'websocket',
  'auto',
]);

export function buildUpsertCustomProviderPayload(
  draft: CustomProviderFormDraft,
): { ok: true; payload: OpenCodeV2UpsertCustomProviderRequest } | { ok: false; error: string } {
  const id = draft.id.trim();
  if (!isValidCustomProviderId(id)) {
    return { ok: false, error: 'Provider ID 仅支持小写字母、数字、下划线和连字符（长度 1–64，以字母或数字开头）' };
  }
  if (!OPENCODE_V2_CUSTOM_PROVIDER_PACKAGES.includes(draft.package)) {
    return { ok: false, error: '请选择受支持的 OpenCode V2 协议包' };
  }
  const baseURL = draft.baseURL.trim();
  if (!isValidCustomProviderBaseUrl(baseURL)) {
    return { ok: false, error: 'baseURL 仅支持 https:// 或本机 loopback http://（不含凭据与查询参数）' };
  }

  const timeoutCheck = parseTimeoutField(draft.timeout);
  if (!timeoutCheck.ok) return timeoutCheck;
  const headerTimeoutCheck = parsePositiveIntField(draft.headerTimeout, '响应头超时');
  if (!headerTimeoutCheck.ok) return headerTimeoutCheck;
  const chunkTimeoutCheck = parsePositiveIntField(draft.chunkTimeout, '分片超时');
  if (!chunkTimeoutCheck.ok) return chunkTimeoutCheck;

  const settings: OpenCodeV2CustomProviderSettings & { baseURL: string } = {
    baseURL,
    ...(timeoutCheck.value !== undefined ? { timeout: timeoutCheck.value } : {}),
    ...(headerTimeoutCheck.value !== undefined ? { headerTimeout: headerTimeoutCheck.value } : {}),
    ...(chunkTimeoutCheck.value !== undefined ? { chunkTimeout: chunkTimeoutCheck.value } : {}),
    ...(draft.transport && VALID_TRANSPORTS.has(draft.transport) ? { transport: draft.transport } : {}),
  };

  // Validate models (strictly aligned with backend OpenCodeV2CustomModelSpec whitelist)
  const models: OpenCodeV2CustomModelEntry[] = [];
  const seenModels = new Set<string>();
  for (const row of draft.models) {
    const modelID = row.modelID.trim();
    const rowName = row.name.trim();
    const variantNames = parseVariantsCsv(row.variantsCsv);
    const hasAny = Boolean(
      modelID || rowName || variantNames.length
      || row.contextLimit.trim() || row.inputLimit.trim() || row.outputLimit.trim(),
    );
    if (!hasAny) continue;
    if (!modelID || /\s/.test(modelID)) {
      return { ok: false, error: '模型 ID 不能为空且不能包含空格' };
    }
    if (seenModels.has(modelID)) {
      return { ok: false, error: `模型 ID「${modelID}」重复` };
    }
    seenModels.add(modelID);
    const ctxCheck = parsePositiveIntField(row.contextLimit, `模型 ${modelID} 上下文上限`);
    if (!ctxCheck.ok) return ctxCheck;
    const inCheck = parsePositiveIntField(row.inputLimit, `模型 ${modelID} 输入上限`);
    if (!inCheck.ok) return inCheck;
    const outCheck = parsePositiveIntField(row.outputLimit, `模型 ${modelID} 输出上限`);
    if (!outCheck.ok) return outCheck;
    const limit = ctxCheck.value !== undefined || inCheck.value !== undefined || outCheck.value !== undefined
      ? {
          ...(ctxCheck.value !== undefined ? { context: ctxCheck.value } : {}),
          ...(inCheck.value !== undefined ? { input: inCheck.value } : {}),
          ...(outCheck.value !== undefined ? { output: outCheck.value } : {}),
        }
      : undefined;

    const variants: OpenCodeV2CustomModelVariantsMap | undefined = variantNames.length > 0
      ? Object.fromEntries(variantNames.map(v => [v, {}]))
      : undefined;

    const preserved = row.preservedCapabilities;
    const nextInput: OpenCodeV2CustomModelIO = { ...(preserved?.input ?? {}) };
    if (row.imageInput) {
      nextInput.image = true;
    } else if (preserved?.input?.image !== undefined) {
      nextInput.image = false;
    }
    const capabilities: OpenCodeV2CustomModelCapabilities = {
      ...(preserved?.temperature !== undefined ? { temperature: preserved.temperature } : {}),
      reasoning: row.reasoning,
      ...(preserved?.attachment !== undefined ? { attachment: preserved.attachment } : {}),
      toolcall: row.toolcall,
      ...(Object.keys(nextInput).length > 0 ? { input: nextInput } : {}),
      ...(preserved?.output && Object.keys(preserved.output).length > 0 ? { output: { ...preserved.output } } : {}),
    };

    models.push({
      modelID,
      name: rowName || modelID,
      ...(row.disabled ? { disabled: true } : {}),
      ...(variants ? { variants } : {}),
      capabilities,
      ...(limit ? { limit } : {}),
      ...(row.preservedCost && Object.keys(row.preservedCost).length > 0 ? { cost: { ...row.preservedCost } } : {}),
    });
  }

  // Validate headers (key/value pairs)
  const headers: Record<string, string> = {};
  for (const h of draft.headers) {
    const k = h.key.trim();
    const v = h.value.trim();
    if (!k && !v) continue;
    if (!k || !/^[A-Za-z0-9-]+$/.test(k)) {
      return { ok: false, error: `自定义 Header 名称「${k || '(空)'}」仅支持字母、数字与连字符` };
    }
    if (!v || /[\r\n\x00]/.test(v)) {
      return { ok: false, error: `自定义 Header「${k}」的值不能为空且不能包含换行符` };
    }
    headers[k] = v;
  }

  const apiKeyEnvName = draft.apiKeyEnvName.trim();
  if (apiKeyEnvName && !/^[A-Z][A-Z0-9_]{0,63}$/.test(apiKeyEnvName)) {
    return { ok: false, error: '环境变量名需为大写字母开头的字母/数字/下划线组合（如 MY_API_KEY）' };
  }

  const envList = Array.isArray(draft.env)
    ? Array.from(new Set(draft.env.map(s => s.trim()).filter(Boolean)))
    : [];
  for (const envName of envList) {
    if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(envName)) {
      return { ok: false, error: `环境变量名「${envName}」格式不合法` };
    }
  }

  const name = draft.name.trim() || id;
  const base = {
    op: 'upsert_custom_provider' as const,
    id,
    name,
    package: draft.package,
    settings,
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
    ...(models.length > 0 ? { models } : {}),
    ...(envList.length > 0 ? { env: envList } : {}),
    ...(apiKeyEnvName ? { apiKeyEnvName } : {}),
  };

  if (draft.credentialSource === 'vault') {
    const ref = draft.secretKeyRef.trim();
    if (!ref) return { ok: false, error: '请选择一个 Hub 密钥库密钥（secretKeyRef）' };
    return { ok: true, payload: { ...base, secretKeyRef: ref } };
  }

  const key = draft.apiKey.trim();
  if (key) {
    if (/[\r\n\x00]/.test(key)) {
      return { ok: false, error: 'API Key 不能包含换行符或非法字符' };
    }
    return { ok: true, payload: { ...base, apiKey: key } };
  }

  // Empty manual key is allowed when editing (keeps stored credential) or for loopback http:// endpoints.
  if (!draft.editing && !isLoopbackCustomProviderBaseUrl(baseURL)) {
    return { ok: false, error: '请输入 API Key，或切换到 Hub 密钥库引用（本机 loopback 地址可留空）' };
  }
  return { ok: true, payload: base };
}

export function formatApplyHintMessage(apply: OpenCodeV2ApplyHint | null | undefined): string {
  if (apply && apply.requiresRestart === false) {
    return '配置已写入私有 0600 文件，模型列表已触发刷新。';
  }
  return '配置已写入私有 0600 文件，重启该节点后生效并自动刷新模型列表。';
}

export function formatOpenCodeV2ProviderError(error: string, message?: string): string {
  switch ((error ?? '').trim()) {
    case 'hub_provider_disabled':
      return '该 Hub Provider 已被停用，请先在 Hub Provider 管理页启用后再下发。';
    case 'hub_provider_not_found':
      return '未找到该 Hub Provider，请刷新列表后重试。';
    case 'provider_key_missing':
      return '该 Hub Provider 尚未配置可用密钥，请先保存密钥或关联 Hub 密钥库后再下发。';
    case 'vault_admin_required':
      return '下发引用 Hub 密钥库的 Provider 需要当前网络的管理员/所有者权限。';
    default:
      return message?.trim() || error || '操作失败，请稍后重试。';
  }
}

export function isHubProviderApplicableToOpenCodeV2(
  provider: Pick<HubProvider, 'enabled' | 'credential_present' | 'protocol'>,
): boolean {
  return provider.enabled === true
    && provider.credential_present === true
    && (OPENCODE_V2_HUB_PROTOCOLS as readonly string[]).includes(provider.protocol);
}

/** Filters HubNode list to OpenCode V2 nodes (optionally scoped to a specific daemon), online first. */
export function filterOpenCodeV2Nodes<
  T extends Pick<HubNode, 'node_id' | 'alias' | 'runtime' | 'lifecycle_state' | 'lifecycle_daemon_node_id' | 'adoption' | 'config_snapshot'> & {
    opencode_generation?: 'v1' | 'v2' | null;
  },
>(nodes: readonly T[], daemonId?: string | null): T[] {
  const targetDaemon = daemonId?.trim() || '';
  return nodes
    .filter(n => {
      if (!isOpenCodeV2Node(n)) return false;
      if (!targetDaemon) return true;
      const hostId = n.lifecycle_daemon_node_id ?? n.adoption?.daemon_node_id ?? '';
      return hostId === targetDaemon;
    })
    .sort((a, b) => {
      const aOn = a.lifecycle_state === 'online' || a.lifecycle_state === 'running' ? 0 : 1;
      const bOn = b.lifecycle_state === 'online' || b.lifecycle_state === 'running' ? 0 : 1;
      if (aOn !== bOn) return aOn - bOn;
      return (a.alias || a.node_id).localeCompare(b.alias || b.node_id);
    });
}
