// The model can only suggest text. Hosts, credentials, assignees and writes come
// exclusively from explicit choices in the client.
import { isValidHubProviderModelId, sanitizeHubProviderKey, type HubProviderProtocol } from './hub-provider-management';
import type { SetupSource, SavedSetup } from './setup-providers';
import type { HubNode, Session } from './api';
import { t } from './i18n';
import './i18n-guided-setup';

export type SetupModel = { source?: SetupSource; saved?: SavedSetup; protocol: HubProviderProtocol; baseUrl: string; model: string; key: string };
export type Plan = { title: string; goal: string; steps: string[] };
export type Target = { id: string; alias: string; runtime?: string | null };
export const recipes = ['publish', 'dev', 'research', 'organize'] as const;
export type Recipe = typeof recipes[number];

export function templatePlan(recipe: Recipe, goal: string): Plan {
  const prefix = 'setup.' + recipe;
  return {
    title: goal.trim() ? Array.from(goal.trim().replace(/\s+/g, ' ')).slice(0, 40).join('') : t(prefix),
    goal: goal.trim() || t(prefix + '.goal'),
    steps: [1, 2, 3].map(i => t(prefix + '.' + i)),
  };
}

const suffix: Record<HubProviderProtocol, string> = {
  'openai-chat-completions': '/chat/completions',
  'openai-responses': '/responses',
  'anthropic-messages': '/messages',
};
export const protocolLabels: Record<HubProviderProtocol, string> = {
  'openai-chat-completions': 'OpenAI Chat Completions',
  'openai-responses': 'OpenAI Responses',
  'anthropic-messages': 'Anthropic Messages',
};

// No user-supplied query keys, URL credentials, public cleartext endpoints or
// redirects. Loopback is relative to this client, never proxied through Hub.
export function localHttp(u: URL, allowLan: boolean): boolean {
  const h = u.hostname;
  return u.protocol === 'http:' && (h === 'localhost' || h === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(h)
    || (allowLan && /^(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))(?:\.\d{1,3}){2}$/.test(h)));
}

export function normalizeModel(raw: SetupModel): SetupModel | null {
  if (raw.saved?.viaHub && raw.key) return null;
  const key = sanitizeHubProviderKey(raw.key);
  const model = raw.model.trim();
  const address = raw.baseUrl.trim();
  if (!isValidHubProviderModelId(model) || !suffix[raw.protocol] || key.length > 8192 || /[^\x21-\x7e]/.test(key)
    || !/^https?:\/\//i.test(address) || /[\\?#\s\x00-\x1f\x7f]/.test(address) || address.length > 2048) return null;
  try {
    const u = new URL(address);
    if (!u.hostname || u.username || u.password || (u.protocol !== 'https:' && !localHttp(u, !key))) return null;
    let path = u.pathname.replace(/\/+$/, '');
    for (const [protocol, endpoint] of Object.entries(suffix)) {
      if (path.endsWith(endpoint)) {
        if (protocol !== raw.protocol) return null;
        path = path.slice(0, -endpoint.length);
        break;
      }
    }
    if (raw.protocol === 'anthropic-messages' && path.endsWith('/anthropic')) path += '/v1';
    return { protocol: raw.protocol, baseUrl: u.origin + (path || '/v1'), model, key,
      ...(raw.saved ? { saved: raw.saved } : {}), ...(raw.source ? { source: raw.source } : {}) };
  } catch { return null; }
}

export function modelRequest(m: SetupModel, prompt: string, maxTokens: number) {
  if (m.saved?.viaHub) throw new Error('invalid_input');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const anthropic = m.protocol === 'anthropic-messages';
  if (anthropic) headers['anthropic-version'] = '2023-06-01';
  if (m.key) {
    if (anthropic) headers['x-api-key'] = m.key;
    else headers.Authorization = 'Bearer ' + m.key;
  }
  const body = m.protocol === 'openai-responses'
    ? { model: m.model, input: prompt, max_output_tokens: maxTokens, store: false }
    : { model: m.model, messages: [{ role: 'user', content: prompt }], max_tokens: maxTokens, stream: false };
  return { url: m.baseUrl + suffix[m.protocol], headers, body: JSON.stringify(body) };
}

type Part = { type?: string; text?: unknown };
function parts(value: unknown, type: string): string {
  if (!Array.isArray(value)) return '';
  return value.filter((p: Part) => p?.type === type && typeof p.text === 'string').map((p: Part) => p.text).join('\n');
}

export function modelText(response: unknown, protocol: HubProviderProtocol): string {
  const data = response as {
    choices?: { message?: { content?: unknown }; finish_reason?: string }[];
    output_text?: unknown; output?: { content?: unknown }[]; content?: unknown; status?: string; stop_reason?: string;
  } | null;
  if (!data || data.status === 'incomplete' || data.stop_reason === 'max_tokens' || data.choices?.[0]?.finish_reason === 'length') return '';
  const text = protocol === 'anthropic-messages' ? parts(data.content, 'text')
    : protocol === 'openai-chat-completions' ? data.choices?.[0]?.message?.content
    : data.output_text || (Array.isArray(data.output) && data.output.map(row => parts(row?.content, 'output_text')).join('\n'));
  return typeof text === 'string' && text.length <= 16000 ? text.trim() : '';
}

export function containsCredential(text: string, key: string): boolean {
  const clean = sanitizeHubProviderKey(key);
  return (!!clean && text.includes(clean)) || /\b(?:sk-[\w-]{10,}|(?:utok|ntok|ghp)_[\w-]{8,}|Bearer\s+\S+|(?:api[_ -]?key|access[_ -]?token|password)\s*[:=]\s*\S+)|https?:\/\/[^/\s]+:[^/\s]+@/i.test(text);
}

export function validPlan(plan: Plan, key: string): boolean {
  return plan.title.trim().length > 0 && plan.title.length <= 80 && !/[\r\n]/.test(plan.title)
    && plan.goal.trim().length > 0 && plan.goal.length <= 800
    && plan.steps.length >= 3 && plan.steps.length <= 5
    && plan.steps.every(v => typeof v === 'string' && v.trim().length > 0 && v.length <= 240)
    && new Set(plan.steps.map(v => v.trim())).size === plan.steps.length
    && ![plan.title, plan.goal, ...plan.steps].some(s => containsCredential(s, key) || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(s));
}

export function parsePlan(text: string, goal: string, key: string): Plan | null {
  try {
    const row = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
    if (typeof row?.title !== 'string' || !Array.isArray(row.steps) || !row.steps.every((s: unknown) => typeof s === 'string')) return null;
    const plan = { title: row.title.trim(), goal, steps: row.steps.map((s: string) => s.trim()) };
    return validPlan(plan, key) ? plan : null;
  } catch { return null; }
}

export function planPrompt(goal: string): string {
  return t('setup.planPrompt') + '\n{"title":"…","steps":["…","…","…"]}\n' + JSON.stringify({ goal });
}

export function draftPrompt(plan: Plan, results: string[]): string {
  return t('setup.draftPrompt') + '\n' + JSON.stringify({
    goal: plan.goal, steps: plan.steps, current: plan.steps[results.length], previous: results,
  });
}

export function handoff(plan: Plan, seq?: number): string {
  return [t('setup.handoff'), (seq ? '#' + seq + ' ' : '') + plan.title, plan.goal,
    ...plan.steps.map((item, i) => (i + 1) + '. ' + item)].join('\n');
}

// Light status intentionally omits node_id. Join only unambiguous names within
// the selected network against its scoped node directory. Full status is
// required again immediately before dispatch.
export function availableTargets(networkId: string, sessions: Session[], nodes: HubNode[]): Target[] {
  const online = new Map<string, Session | null>();
  for (const s of sessions) {
    if (s.network_id !== networkId || !s.alias) continue;
    online.set(s.alias, online.has(s.alias) ? null : s);
  }
  const counts = new Map<string, number>();
  for (const node of nodes) counts.set(node.alias, (counts.get(node.alias) || 0) + 1);
  const result: Target[] = [];
  for (const node of nodes) {
    const row = online.get(node.alias);
    if (!row || !node.node_id || counts.get(node.alias) !== 1 || node.role === 'host_supervisor'
      || (row.node_id && node.node_id !== row.node_id) || !['idle', 'working', 'busy'].includes(row.status)) continue;
    result.push({ id: node.node_id, alias: row.alias, runtime: row.runtime || node.runtime });
  }
  return result;
}
