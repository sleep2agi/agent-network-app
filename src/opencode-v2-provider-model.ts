// #6076 (parent #6072 PR4) — Pure logic for OpenCode V2 Provider selection,
// 332+ search & popular ranking, dynamic Form.Fields validation, Key/Vault payload
// mutual exclusion, OAuth/Command state derivation & multi-account safe projection.
// Zero React Native imports so all rules are fast and directly unit-testable.
import type { PaletteCatalogSnapshot } from './composer-model-palette';
import type {
  OpenCodeV2AnswerMap,
  OpenCodeV2AnswerValue,
  OpenCodeV2AuthAttempt,
  OpenCodeV2ConnectKeyRequest,
  OpenCodeV2CredentialSummary,
  OpenCodeV2FormField,
  OpenCodeV2FormFieldOption,
  OpenCodeV2IntegrationMethod,
  OpenCodeV2IntegrationSummary,
} from './opencode-v2-provider-api';

interface PopularEntry {
  ids: readonly string[];
  aliases: readonly string[];
  zhLabel?: string;
}

export const POPULAR_OPENCODE_PROVIDERS: readonly PopularEntry[] = [
  { ids: ['deepseek'], aliases: ['deepseek', '深度求索', 'ds'], zhLabel: 'DeepSeek' },
  { ids: ['openai'], aliases: ['openai', 'chatgpt', 'gpt'], zhLabel: 'OpenAI' },
  { ids: ['anthropic'], aliases: ['anthropic', 'claude'], zhLabel: 'Anthropic' },
  { ids: ['alibaba-cn', 'alibaba', 'dashscope', 'bailian'], aliases: ['alibaba', '阿里云', '百炼', '通义', '千问', 'qwen', 'dashscope'], zhLabel: '阿里云百炼' },
  { ids: ['minimax-cn', 'minimax'], aliases: ['minimax', '稀宇', '海螺'], zhLabel: 'MiniMax' },
  { ids: ['moonshotai-cn', 'moonshotai', 'moonshot', 'kimi'], aliases: ['kimi', 'moonshot', '月之暗面'], zhLabel: 'Kimi' },
  { ids: ['openrouter'], aliases: ['openrouter', 'or'], zhLabel: 'OpenRouter' },
  { ids: ['google', 'google-ai', 'gemini'], aliases: ['google', 'gemini', '谷歌'], zhLabel: 'Google' },
  { ids: ['xai'], aliases: ['xai', 'grok'], zhLabel: 'xAI' },
  { ids: ['opencode', 'opencode-console', 'opencode-zen'], aliases: ['opencode', 'console', 'zen'], zhLabel: 'OpenCode Console' },
  { ids: ['azure', 'azure-openai'], aliases: ['azure', '微软'], zhLabel: 'Azure' },
  { ids: ['amazon-bedrock', 'bedrock'], aliases: ['bedrock', 'aws'], zhLabel: 'Bedrock' },
  { ids: ['zhipuai-cn', 'zhipuai', 'zhipu', 'zai'], aliases: ['zhipu', '智谱', 'glm'], zhLabel: '智谱' },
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
