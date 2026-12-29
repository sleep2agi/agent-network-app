// #6761 / #6763 — 组织与部门「近期大目标」REST 客户端、纯模型校验、上级目标继承与在线 Agent 同步筛选。
// 零 React Native 依赖，单测直接 import；缓存严格按 [serverUrl, token, networkId] 隔离。
import { appFetch } from './app-fetch';
import type { HubConfig } from './api';
import { staleDays, type PlacedAgent } from './agent-org-model';
import { pathTo, subtreeIds, type Department } from './org-model';
import { registerClearMemoryCacheHook } from './swr-cache';

export const ORG_ROOT_SCOPE_ID = 'root';
export const ORG_GOAL_MAX_CHARS = 200;
export const ORG_GOAL_DOC_MAX_CHARS = 20_000;
const TIMEOUT_MS = 12_000;
// Leave room for appFetch to fall back to a fresh connection on a stalled desktop GET.
const DETAIL_POOL_MS = 2_500;
const CARD_READ_MS = 6_000;

export const DEFAULT_ORG_GOAL_TEMPLATE = [
  '## 1. 近期核心目标',
  '- 本阶段最关键要交付的结果：',
  '',
  '## 2. 重点推进主线',
  '- 主线 A：',
  '- 主线 B：',
  '',
  '## 3. 边界与红线',
  '- 本阶段先不做什么 / 质量与权限红线：',
].join('\n');

export interface OrgGoalSummary {
  scope_id: string;
  goal: string | null;
  has_doc: boolean;
  updated_at: string | null;
  viewer_can?: { edit?: boolean };
}

export interface OrgGoalAncestor {
  scope_id: string;
  name: string;
  goal: string | null;
  has_doc?: boolean;
}

export interface OrgGoalDetail extends OrgGoalSummary {
  network_id: string;
  doc: string | null;
  ancestors: OrgGoalAncestor[];
}

export interface OrgGoalsSnapshot {
  network_id: string;
  root: OrgGoalSummary;
  departments: Record<string, OrgGoalSummary>;
}

export type OrgGoalValidation =
  | { ok: true; goal: string | null; doc: string | null }
  | { ok: false; error: 'goal_too_long' | 'doc_too_long' };

export type OrgGoalEditorDocState = 'ready' | 'loading' | 'error';

export interface OrgGoalEditorSession {
  scopeKey: string;
  epoch: number;
}

export const isSameOrgGoalSession = (a: OrgGoalEditorSession, b: OrgGoalEditorSession): boolean =>
  a.scopeKey === b.scopeKey && a.epoch === b.epoch;

/**
 * 校验本地缓存的 detail 是否仍与当前 scope 及最新 summary 一致。
 * 只要 scope_id、updated_at、has_doc 或 goal 任一不一致（且 detail 并非严格更新的合法时间戳），
 * 旧 detail 立即视为过期失效返回 null，不得参与卡片展示、编辑初值或跳过重新拉取。
 */
export function resolveFreshOrgGoalDetail(input: {
  scopeId: string;
  summary?: OrgGoalSummary | null;
  detail?: OrgGoalDetail | null;
}): OrgGoalDetail | null {
  const { scopeId, summary, detail } = input;
  if (!detail || detail.scope_id !== scopeId) return null;
  if (!summary) return detail;
  const sameUpdatedAt = (detail.updated_at ?? null) === (summary.updated_at ?? null);
  const sameHasDoc = Boolean(detail.has_doc) === Boolean(summary.has_doc);
  const sameGoal = (detail.goal ?? null) === (summary.goal ?? null);
  if (sameUpdatedAt && sameHasDoc && sameGoal) return detail;
  if (detail.updated_at && summary.updated_at) {
    const detailMs = Date.parse(detail.updated_at);
    const summaryMs = Date.parse(summary.updated_at);
    if (Number.isFinite(detailMs) && Number.isFinite(summaryMs) && detailMs > summaryMs) {
      return detail;
    }
  }
  return null;
}

export function shouldLoadOrgGoalDocForEditor(input: {
  scopeId: string;
  summary?: OrgGoalSummary | null;
  detail?: OrgGoalDetail | null;
}): boolean {
  const freshDetail = resolveFreshOrgGoalDetail(input);
  const hasDoc = Boolean(freshDetail?.has_doc ?? input.summary?.has_doc);
  if (!hasDoc) return false;
  if (!freshDetail) return true;
  return freshDetail.doc === null;
}

type OrgGoalChanges = { goal?: string | null; doc?: string | null };

export type OrgGoalSaveResolution =
  | { ok: true; changes: OrgGoalChanges }
  | { ok: false; error: 'doc_not_ready' | 'goal_too_long' | 'doc_too_long' };

/** Hub 保留未传的字段。不要把预读的旧正文或标题写回，只有主动清空才传 null。 */
export function resolveOrgGoalSavePayload(input: {
  goalDraft: string;
  docDraft: string;
  docState: OrgGoalEditorDocState;
  goalTouched: boolean;
  docTouched: boolean;
}): OrgGoalSaveResolution {
  if (input.docState !== 'ready') return { ok: false, error: 'doc_not_ready' };
  const valid = validateOrgGoalInput(input.goalTouched ? input.goalDraft : '', input.docTouched ? input.docDraft : '');
  if (!valid.ok) return valid;
  const changes: OrgGoalChanges = {};
  if (input.goalTouched) changes.goal = valid.goal;
  if (input.docTouched) changes.doc = valid.doc;
  return { ok: true, changes };
}

export function isOrgGoalForbiddenError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /forbidden|403|denied|owner\/admin\s+required/i.test(msg);
}

export const charCount = (text: string): number => [...text].length;

export const normalizeOrgGoalText = (raw: string): string | null => {
  const clean = raw.replace(/[\r\n\t]+/g, ' ').trim();
  return clean ? clean : null;
};

export const normalizeOrgGoalDoc = (raw: string): string | null => {
  const clean = raw.replace(/\r\n/g, '\n').trim();
  return clean ? clean : null;
};

export function validateOrgGoalInput(goalRaw: string, docRaw: string): OrgGoalValidation {
  const goal = normalizeOrgGoalText(goalRaw);
  const doc = normalizeOrgGoalDoc(docRaw);
  if (goal && charCount(goal) > ORG_GOAL_MAX_CHARS) return { ok: false, error: 'goal_too_long' };
  if (doc && charCount(doc) > ORG_GOAL_DOC_MAX_CHARS) return { ok: false, error: 'doc_too_long' };
  return { ok: true, goal, doc };
}

const normalizeSummary = (raw: unknown, fallbackScopeId: string): OrgGoalSummary => {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const vc = r.viewer_can && typeof r.viewer_can === 'object' ? (r.viewer_can as Record<string, unknown>) : undefined;
  return {
    scope_id: typeof r.scope_id === 'string' && r.scope_id ? r.scope_id : fallbackScopeId,
    goal: typeof r.goal === 'string' && r.goal.trim() ? r.goal.trim() : null,
    has_doc: r.has_doc === true || (typeof r.doc === 'string' && r.doc.trim().length > 0),
    updated_at: typeof r.updated_at === 'string' && r.updated_at ? r.updated_at : null,
    ...(vc && typeof vc.edit === 'boolean' ? { viewer_can: { edit: vc.edit } } : {}),
  };
};

export function canEditOrgGoal(input: {
  scopeId: string;
  summary?: OrgGoalSummary | null;
  dept?: Department | null;
  canManageStructure: boolean;
}): boolean {
  if (input.summary?.viewer_can?.edit !== undefined) return Boolean(input.summary.viewer_can.edit);
  if (input.scopeId === ORG_ROOT_SCOPE_ID) return input.canManageStructure;
  return input.dept?.viewer_can?.manage ?? input.canManageStructure;
}

/** 推导当前范围的非空上级目标链（顺序：全网根组织 → 上级部门 → 直接父部门）。 */
export function deriveOrgGoalAncestors(input: {
  scopeId: string;
  snapshot: OrgGoalsSnapshot;
  departments: readonly Department[];
  rootLabel: string;
  detailAncestors?: readonly OrgGoalAncestor[] | null;
}): OrgGoalAncestor[] {
  if (input.scopeId === ORG_ROOT_SCOPE_ID) return [];
  if (input.detailAncestors && input.detailAncestors.length > 0) {
    return input.detailAncestors
      .filter(a => typeof a.goal === 'string' && a.goal.trim().length > 0)
      .map(a => ({
        scope_id: a.scope_id,
        name: a.scope_id === ORG_ROOT_SCOPE_ID ? input.rootLabel : a.name,
        goal: a.goal!.trim(),
        ...(a.has_doc !== undefined ? { has_doc: a.has_doc } : {}),
      }));
  }
  const out: OrgGoalAncestor[] = [];
  if (input.snapshot.root.goal) {
    out.push({
      scope_id: ORG_ROOT_SCOPE_ID,
      name: input.rootLabel,
      goal: input.snapshot.root.goal,
      has_doc: input.snapshot.root.has_doc,
    });
  }
  const chain = pathTo({ departments: [...input.departments] }, input.scopeId);
  for (const parent of chain.slice(0, -1)) {
    const summary = input.snapshot.departments[parent.id];
    if (summary?.goal) {
      out.push({ scope_id: parent.id, name: parent.name, goal: summary.goal, has_doc: summary.has_doc });
    }
  }
  return out;
}

export type OrgGoalSyncMode = 'inclusive' | 'direct';

/** 筛选当前组织/部门范围内可同步的在线 Agent（按 alias 去重排序）。 */
export function selectOrgGoalSyncTargets(input: {
  placed: readonly PlacedAgent[];
  departments: readonly Department[];
  scopeId: string;
  mode: OrgGoalSyncMode;
  statusByAlias?: ReadonlyMap<string, string> | null;
  now?: number;
}): PlacedAgent[] {
  const allowedDepts = input.scopeId === ORG_ROOT_SCOPE_ID || input.mode === 'direct'
    ? null
    : subtreeIds({ departments: [...input.departments], members: [] }, input.scopeId);
  const hasLiveStatus = !!input.statusByAlias && input.statusByAlias.size > 0;
  const seen = new Set<string>();
  const out: PlacedAgent[] = [];
  for (const agent of input.placed) {
    if (!agent.alias || seen.has(agent.alias)) continue;
    const inScope = input.scopeId === ORG_ROOT_SCOPE_ID
      ? true
      : input.mode === 'direct'
        ? agent.departmentId === input.scopeId
        : !!agent.departmentId && !!allowedDepts?.has(agent.departmentId);
    if (!inScope) continue;
    const online = hasLiveStatus
      ? input.statusByAlias!.has(agent.alias) && input.statusByAlias!.get(agent.alias) !== 'offline'
      : agent.lifecycleState !== 'stopped' && staleDays(agent, input.now) === null;
    if (!online) continue;
    seen.add(agent.alias);
    out.push(agent);
  }
  return out.sort((a, b) => a.alias.localeCompare(b.alias, 'zh'));
}

export function buildOrgGoalBroadcast(input: {
  scopeId: string;
  scopeName: string;
  goal?: string | null;
  doc?: string | null;
  ancestors?: readonly OrgGoalAncestor[];
  maxDocChars?: number;
}): string {
  const maxDoc = input.maxDocChars ?? 2400;
  const lines: string[] = [`【组织近期大目标同步 · ${input.scopeName}】`];
  for (const anc of input.ancestors ?? []) {
    if (anc.goal && anc.goal.trim()) lines.push(`上级目标（${anc.name}）：${anc.goal.trim()}`);
  }
  if (input.goal && input.goal.trim()) lines.push(`近期大目标：${input.goal.trim()}`);
  const body = (input.doc ?? '').trim();
  if (body) {
    const clipped = body.length > maxDoc ? `${body.slice(0, maxDoc)}\n…（正文较长已截断，完整方向请调用 projects_list({goal_scope_id: "${input.scopeId}"}) 查看，旧版 Hub 可在组织页查阅）` : body;
    lines.push('', '近期重点方向：', clipped);
  }
  lines.push('', `说明：此消息用于对齐「${input.scopeName}」的近期大目标与重点方向，无需立即改码；后续执行相关任务请以此为准（随时可调 org_whoami 查阅最新目标链）。读完简短回复「收到」即可。`);
  return lines.join('\n');
}

// ── 按 [serverUrl, token, networkId] 严格隔离的内存缓存 ──
const goalsCache = new Map<string, OrgGoalsSnapshot>();
export const orgGoalsCacheKey = (cfg: Pick<HubConfig, 'serverUrl' | 'token'>, networkId: string): string =>
  JSON.stringify([cfg.serverUrl, cfg.token, networkId]);
export const peekOrgGoals = (cfg: Pick<HubConfig, 'serverUrl' | 'token'>, networkId: string): OrgGoalsSnapshot | null =>
  goalsCache.get(orgGoalsCacheKey(cfg, networkId)) ?? null;
export const clearOrgGoalsCache = (): void => { goalsCache.clear(); };
registerClearMemoryCacheHook(clearOrgGoalsCache);

export function applyOrgGoalDetailToSnapshot(prev: OrgGoalsSnapshot, detail: OrgGoalDetail): OrgGoalsSnapshot {
  const summary: OrgGoalSummary = {
    scope_id: detail.scope_id,
    goal: detail.goal,
    has_doc: detail.has_doc,
    updated_at: detail.updated_at,
    ...(detail.viewer_can ? { viewer_can: detail.viewer_can } : {}),
  };
  if (detail.scope_id === ORG_ROOT_SCOPE_ID) return { ...prev, root: summary };
  return { ...prev, departments: { ...prev.departments, [detail.scope_id]: summary } };
}

export function updateCachedOrgGoal(cfg: Pick<HubConfig, 'serverUrl' | 'token'>, networkId: string, detail: OrgGoalDetail): void {
  const key = orgGoalsCacheKey(cfg, networkId);
  const prev = goalsCache.get(key);
  if (prev) goalsCache.set(key, applyOrgGoalDetailToSnapshot(prev, detail));
}

const net = (id: string) => encodeURIComponent(id);

async function fetchJson(cfg: HubConfig, path: string, init: { method?: string; body?: unknown; signal?: AbortSignal; poolMs?: number } = {}): Promise<{ status: number; ok: boolean; data: any }> {
  // The card owns its abort signal and deadline. Other callers keep the original timeout.
  const ctrl = init.signal ? null : new AbortController();
  const timer = ctrl ? setTimeout(() => ctrl.abort(), TIMEOUT_MS) : undefined;
  try {
    const res = await appFetch(`${cfg.serverUrl}${path}`, {
      method: init.method ?? 'GET',
      headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      signal: init.signal ?? ctrl?.signal,
      timeoutMs: init.poolMs,
    });
    const text = await res.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    return { status: res.status, ok: res.ok, data };
  } finally {
    clearTimeout(timer);
  }
}

/** 老 Hub 返回 404 / 405 / 非 JSON 时优雅返回 null（supported = false），零报错。 */
export async function fetchOrgGoals(cfg: HubConfig, networkId: string, strict = false): Promise<OrgGoalsSnapshot | null> {
  if (!networkId) return null;
  const { status, ok, data } = await fetchJson(cfg, `/api/networks/${net(networkId)}/org-goals`);
  if (status === 404 || status === 405 || (ok && (!data || typeof data !== 'object'))) return null;
  if (strict && (!ok || data?.ok === false || data?.network_id !== networkId)) throw new Error('org_goals_unavailable');
  if (!data || typeof data !== 'object' || !ok || data.ok === false) return null;
  if (data.network_id != null && data.network_id !== networkId) return null;
  const departments: Record<string, OrgGoalSummary> = {};
  if (data.departments && typeof data.departments === 'object') {
    for (const [id, item] of Object.entries(data.departments)) {
      departments[id] = normalizeSummary(item, id);
    }
  }
  const snapshot: OrgGoalsSnapshot = {
    network_id: networkId,
    root: normalizeSummary(data.root, ORG_ROOT_SCOPE_ID),
    departments,
  };
  goalsCache.set(orgGoalsCacheKey(cfg, networkId), snapshot);
  return snapshot;
}

export const loadOrgGoals = fetchOrgGoals;

export async function fetchOrgGoalDetail(cfg: HubConfig, networkId: string, scopeId: string, signal?: AbortSignal): Promise<OrgGoalDetail | null> {
  if (!networkId || !scopeId) return null;
  const { status, ok, data } = await fetchJson(cfg, `/api/networks/${net(networkId)}/org-goals/${encodeURIComponent(scopeId)}`, { signal, poolMs: DETAIL_POOL_MS });
  if (status === 404 || status === 405 || !data || typeof data !== 'object' || !ok || data.ok === false) return null;
  if (data.network_id !== networkId || data.scope_id !== scopeId) return null;
  const summary = normalizeSummary(data, scopeId);
  const ancestors: OrgGoalAncestor[] = Array.isArray(data.ancestors)
    ? data.ancestors
        .filter((a: any) => a && typeof a.scope_id === 'string' && typeof a.name === 'string')
        .map((a: any) => ({ scope_id: a.scope_id, name: a.name, goal: typeof a.goal === 'string' ? a.goal : null, ...(typeof a.has_doc === 'boolean' ? { has_doc: a.has_doc } : {}) }))
    : [];
  return { ...summary, network_id: networkId, doc: typeof data.doc === 'string' ? data.doc : null, ancestors };
}

// #6909 One reader per visible card and summary revision. No shared or persisted document cache.
export function createOrgGoalDetailReader(
  cfg: HubConfig, networkId: string, scopeId: string, summary?: OrgGoalSummary,
) {
  let active: { controller: AbortController; result: Promise<OrgGoalDetail | null> } | null = null;
  let warm: { detail: OrgGoalDetail; until: number } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const peek = () => warm && Date.now() < warm.until ? warm.detail : null;
  const read = (): Promise<OrgGoalDetail | null> => {
    clearTimeout(timer);
    const ready = peek();
    if (ready) return Promise.resolve(ready);
    if (active) return active.result;
    const controller = new AbortController();
    // A late native bridge reply must not block a retry or repopulate the selected card.
    const timerId = setTimeout(() => controller.abort(), CARD_READ_MS);
    const cancelled = new Promise<null>(resolve => {
      controller.signal.addEventListener('abort', () => resolve(null), { once: true });
    });
    const result = Promise.race([fetchOrgGoalDetail(cfg, networkId, scopeId, controller.signal), cancelled])
      .then(detail => {
        if (controller.signal.aborted) return null;
        const fresh = resolveFreshOrgGoalDetail({ scopeId, summary, detail });
        if (!fresh || (fresh.has_doc && !fresh.doc?.trim())) return null;
        warm = { detail: fresh, until: Date.now() + 20_000 };
        return fresh;
      })
      .catch(() => null)
      .finally(() => {
        clearTimeout(timerId);
        if (active?.controller === controller) active = null;
      });
    active = { controller, result };
    return result;
  };
  return {
    read,
    peek,
    schedule() {
      // Skip departments passed through quickly. A direct tap always starts the read immediately.
      if (summary?.has_doc && !active && !peek()) {
        clearTimeout(timer);
        timer = setTimeout(() => { void read(); }, 120);
      }
    },
    cancel() {
      clearTimeout(timer);
      active?.controller.abort();
      active = null;
      warm = null;
    },
  };
}

const savedListeners = new Set<(key: string) => void>();
export function onOrgGoalSaved(listener: (key: string) => void): () => void {
  savedListeners.add(listener);
  return () => { savedListeners.delete(listener); };
}

export function notifyOrgGoalSaved(cfg: Pick<HubConfig, 'serverUrl' | 'token'>, networkId: string, detail: OrgGoalDetail): void {
  updateCachedOrgGoal(cfg, networkId, detail);
  const key = orgGoalsCacheKey(cfg, networkId);
  for (const listener of savedListeners) listener(key);
}

export async function putOrgGoal(
  cfg: HubConfig,
  networkId: string,
  scopeId: string,
  body: OrgGoalChanges,
): Promise<OrgGoalDetail> {
  const { status, ok, data } = await fetchJson(
    cfg,
    `/api/networks/${net(networkId)}/org-goals/${encodeURIComponent(scopeId)}`,
    { method: 'PUT', body },
  );
  if (!ok || !data || typeof data !== 'object' || data.ok === false) {
    const code = String(data?.error ?? `HTTP ${status}`);
    throw new Error(code);
  }
  const summary = normalizeSummary(data, scopeId);
  const ancestors: OrgGoalAncestor[] = Array.isArray(data.ancestors) ? data.ancestors : [];
  const detail: OrgGoalDetail = {
    ...summary,
    network_id: networkId,
    doc: typeof data.doc === 'string' ? data.doc : data.doc === null ? null : body.doc ?? null,
    ancestors,
  };
  updateCachedOrgGoal(cfg, networkId, detail);
  for (const listener of savedListeners) listener(orgGoalsCacheKey(cfg, networkId));
  return detail;
}
