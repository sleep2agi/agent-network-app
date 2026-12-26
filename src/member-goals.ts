// 人类成员「近期目标与 OKR」(#6767 / #6769)：
// 1:1 对齐 Hub REST 契约：
//   - GET /api/networks/:id/member-goals
//   - GET /api/networks/:id/member-goals/:user_id   (:user_id 支持 "me" 或具体 u_...)
//   - PUT /api/networks/:id/member-goals/:user_id
// 老 Hub 返回 404 / 405 / 非 JSON 时静默判定 supported=false，不抛错、不弹红字。
// 内存缓存与订阅严格按 [serverUrl, profileId, token, networkId] 隔离，切号/切网不串数据。
import { appFetch } from './app-fetch';
import type { HubConfig } from './api';
import { registerClearMemoryCacheHook } from './swr-cache';
import { fetchAuthMe } from './user-admin-api';

const TIMEOUT_MS = 12_000;

export const MEMBER_GOAL_PERIOD_MAX = 32;
export const MEMBER_GOAL_TEXT_MAX = 200;
export const MEMBER_GOAL_OKRS_MAX = 8;
export const MEMBER_GOAL_OKR_TEXT_MAX = 200;

export interface MemberGoalOkr {
  id: string;
  text: string;
  progress: number | null;
}

export interface MemberGoalItem {
  user_id: string;
  period: string | null;
  goal: string | null;
  okrs: MemberGoalOkr[];
  updated_at: string | null;
  viewer_can?: { edit: boolean };
}

export interface MemberGoalDetail {
  ok: true;
  network_id: string;
  user_id: string;
  period: string | null;
  goal: string | null;
  okrs: MemberGoalOkr[];
  updated_at: string | null;
  viewer_can: { edit: boolean };
}

export interface MemberGoalInputOkr {
  id?: string;
  text: string;
  progress?: number | null;
}

export interface MemberGoalInput {
  period?: string | null;
  goal?: string | null;
  okrs?: MemberGoalInputOkr[] | null;
}

export type MemberGoalsListResult =
  | {
      supported: true;
      networkId: string;
      selfUserId: string | null;
      selfCanEdit: boolean;
      items: Record<string, MemberGoalItem>;
    }
  | {
      supported: false;
      networkId: string;
      selfUserId: null;
      selfCanEdit: false;
      items: Record<string, MemberGoalItem>;
    };

export type MemberGoalSingleResult =
  | { supported: true; detail: MemberGoalDetail }
  | { supported: false; detail: null };

export type MemberGoalValidationResult =
  | { ok: true; body: { period: string | null; goal: string | null; okrs: MemberGoalInputOkr[] } }
  | { ok: false; errorKey: string; params?: Record<string, number> };

export class MemberGoalRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
  }
}

export type MemberGoalFetchLike = (input: string, init?: RequestInit) => Promise<{
  ok: boolean;
  status: number;
  text: () => Promise<string>;
}>;

export function memberGoalScopeKey(
  cfg: Pick<HubConfig, 'serverUrl' | 'profileId' | 'token'>,
  networkId: string,
): string {
  return JSON.stringify([cfg.serverUrl, cfg.profileId ?? '', cfg.token, networkId]);
}

function normalizeOptionalText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length ? trimmed : null;
}

function normalizeProgress(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isInteger(num) || num < 0 || num > 100) return null;
  return num;
}

export function parseProgressInput(raw: string): { ok: true; value: number | null } | { ok: false } {
  const cleaned = raw.trim().replace(/%$/, '').trim();
  if (!cleaned) return { ok: true, value: null };
  if (!/^\d{1,3}$/.test(cleaned)) return { ok: false };
  const num = Number(cleaned);
  if (!Number.isInteger(num) || num < 0 || num > 100) return { ok: false };
  return { ok: true, value: num };
}

export function parseMemberGoalOkr(raw: unknown, index: number): MemberGoalOkr | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const text = normalizeOptionalText(obj.text);
  if (!text) return null;
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `kr_${index + 1}`;
  return { id, text, progress: normalizeProgress(obj.progress) };
}

export function parseMemberGoalItem(raw: unknown, fallbackUserId = ''): MemberGoalItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const userId = typeof obj.user_id === 'string' && obj.user_id.trim() ? obj.user_id.trim() : fallbackUserId;
  if (!userId) return null;
  const rawOkrs = Array.isArray(obj.okrs) ? obj.okrs : [];
  const okrs: MemberGoalOkr[] = [];
  for (let i = 0; i < rawOkrs.length && okrs.length < MEMBER_GOAL_OKRS_MAX; i++) {
    const parsed = parseMemberGoalOkr(rawOkrs[i], i);
    if (parsed) okrs.push(parsed);
  }
  const viewerCan =
    obj.viewer_can && typeof obj.viewer_can === 'object' && typeof (obj.viewer_can as Record<string, unknown>).edit === 'boolean'
      ? { edit: (obj.viewer_can as { edit: boolean }).edit }
      : undefined;
  return {
    user_id: userId,
    period: normalizeOptionalText(obj.period),
    goal: normalizeOptionalText(obj.goal),
    okrs,
    updated_at: typeof obj.updated_at === 'string' && obj.updated_at.trim() ? obj.updated_at.trim() : null,
    ...(viewerCan ? { viewer_can: viewerCan } : {}),
  };
}

export function parseMemberGoalsMapResponse(raw: unknown, expectedNetworkId: string): MemberGoalsListResult {
  if (!raw || typeof raw !== 'object') {
    return { supported: false, networkId: expectedNetworkId, selfUserId: null, selfCanEdit: false, items: {} };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.ok !== true || !obj.items || typeof obj.items !== 'object' || Array.isArray(obj.items)) {
    return { supported: false, networkId: expectedNetworkId, selfUserId: null, selfCanEdit: false, items: {} };
  }
  if (typeof obj.network_id === 'string' && obj.network_id && obj.network_id !== expectedNetworkId) {
    return { supported: false, networkId: expectedNetworkId, selfUserId: null, selfCanEdit: false, items: {} };
  }
  const items: Record<string, MemberGoalItem> = {};
  for (const [k, v] of Object.entries(obj.items as Record<string, unknown>)) {
    const parsed = parseMemberGoalItem(v, k);
    if (parsed) items[parsed.user_id] = parsed;
  }
  const selfUserId = typeof obj.self_user_id === 'string' && obj.self_user_id.trim() ? obj.self_user_id.trim() : null;
  const selfCanEdit = obj.self_can_edit === true;
  return {
    supported: true,
    networkId: typeof obj.network_id === 'string' && obj.network_id ? obj.network_id : expectedNetworkId,
    selfUserId,
    selfCanEdit,
    items,
  };
}

export function parseMemberGoalDetailResponse(
  raw: unknown,
  expectedNetworkId: string,
  fallbackUserId = '',
): MemberGoalSingleResult {
  if (!raw || typeof raw !== 'object') return { supported: false, detail: null };
  const obj = raw as Record<string, unknown>;
  if (obj.ok !== true) return { supported: false, detail: null };
  if (typeof obj.network_id === 'string' && obj.network_id && obj.network_id !== expectedNetworkId) {
    return { supported: false, detail: null };
  }
  if (!Object.hasOwn(obj, 'okrs') && !Object.hasOwn(obj, 'goal') && !Object.hasOwn(obj, 'period')) {
    return { supported: false, detail: null };
  }
  const parsed = parseMemberGoalItem(obj, fallbackUserId);
  if (!parsed) return { supported: false, detail: null };
  const canEdit = Boolean(
    obj.viewer_can && typeof obj.viewer_can === 'object' && (obj.viewer_can as Record<string, unknown>).edit === true,
  );
  return {
    supported: true,
    detail: {
      ok: true,
      network_id: typeof obj.network_id === 'string' && obj.network_id ? obj.network_id : expectedNetworkId,
      user_id: parsed.user_id,
      period: parsed.period,
      goal: parsed.goal,
      okrs: parsed.okrs,
      updated_at: parsed.updated_at,
      viewer_can: { edit: canEdit },
    },
  };
}

export function hasMemberGoalContent(item: Pick<MemberGoalItem, 'period' | 'goal' | 'okrs'> | null | undefined): boolean {
  if (!item) return false;
  return Boolean(item.period?.trim() || item.goal?.trim() || (item.okrs && item.okrs.length > 0));
}

export function validateMemberGoalInput(input: {
  period?: string | null;
  goal?: string | null;
  okrs?: Array<{ id?: string; text: string; progress?: number | null | string }> | null;
}): MemberGoalValidationResult {
  const period = (input.period ?? '').trim();
  if (Array.from(period).length > MEMBER_GOAL_PERIOD_MAX) {
    return { ok: false, errorKey: 'memberGoals.error.periodTooLong', params: { max: MEMBER_GOAL_PERIOD_MAX } };
  }
  const goal = (input.goal ?? '').trim();
  if (Array.from(goal).length > MEMBER_GOAL_TEXT_MAX) {
    return { ok: false, errorKey: 'memberGoals.error.goalTooLong', params: { max: MEMBER_GOAL_TEXT_MAX } };
  }
  const rawList = Array.isArray(input.okrs) ? input.okrs : [];
  const cleaned: MemberGoalInputOkr[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const row = rawList[i];
    const text = (row?.text ?? '').trim();
    if (!text) continue;
    if (Array.from(text).length > MEMBER_GOAL_OKR_TEXT_MAX) {
      return { ok: false, errorKey: 'memberGoals.error.okrTooLong', params: { n: cleaned.length + 1, max: MEMBER_GOAL_OKR_TEXT_MAX } };
    }
    let progress: number | null = null;
    if (typeof row.progress === 'string') {
      const parsed = parseProgressInput(row.progress);
      if (!parsed.ok) {
        return { ok: false, errorKey: 'memberGoals.error.invalidProgress', params: { n: cleaned.length + 1 } };
      }
      progress = parsed.value;
    } else if (row.progress !== null && row.progress !== undefined) {
      if (!Number.isInteger(row.progress) || row.progress < 0 || row.progress > 100) {
        return { ok: false, errorKey: 'memberGoals.error.invalidProgress', params: { n: cleaned.length + 1 } };
      }
      progress = row.progress;
    }
    cleaned.push({
      ...(row.id && row.id.trim() ? { id: row.id.trim() } : {}),
      text,
      progress,
    });
  }
  if (cleaned.length > MEMBER_GOAL_OKRS_MAX) {
    return { ok: false, errorKey: 'memberGoals.error.tooManyOkrs', params: { max: MEMBER_GOAL_OKRS_MAX } };
  }
  return {
    ok: true,
    body: {
      period: period || null,
      goal: goal || null,
      okrs: cleaned,
    },
  };
}

// ── 按 [serverUrl, profileId, token, networkId] 严格隔离的内存缓存与广播 ───────────

interface ScopedCacheEntry {
  list?: MemberGoalsListResult;
  byUser: Map<string, MemberGoalSingleResult>;
}

const scopedCache = new Map<string, ScopedCacheEntry>();
const listeners = new Map<string, Set<() => void>>();

function getOrCreateScope(scopeKey: string): ScopedCacheEntry {
  let entry = scopedCache.get(scopeKey);
  if (!entry) {
    entry = { byUser: new Map() };
    scopedCache.set(scopeKey, entry);
  }
  return entry;
}

function notifyScope(scopeKey: string): void {
  const subs = listeners.get(scopeKey);
  if (!subs) return;
  for (const fn of subs) {
    try { fn(); } catch { /* ignore listener errors */ }
  }
}

export function clearMemberGoalsCache(): void {
  scopedCache.clear();
}

export function getCachedNetworkMemberGoals(
  cfg: Pick<HubConfig, 'serverUrl' | 'profileId' | 'token'>,
  networkId: string,
): MemberGoalsListResult | undefined {
  return scopedCache.get(memberGoalScopeKey(cfg, networkId))?.list;
}

export function getCachedMemberGoal(
  cfg: Pick<HubConfig, 'serverUrl' | 'profileId' | 'token'>,
  networkId: string,
  userId: string,
): MemberGoalSingleResult | undefined {
  return scopedCache.get(memberGoalScopeKey(cfg, networkId))?.byUser.get(userId);
}

export function subscribeMemberGoals(
  cfg: Pick<HubConfig, 'serverUrl' | 'profileId' | 'token'>,
  networkId: string,
  listener: () => void,
): () => void {
  const key = memberGoalScopeKey(cfg, networkId);
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) listeners.delete(key);
  };
}

registerClearMemoryCacheHook(() => {
  clearMemberGoalsCache();
});

// ── REST 调用（404/405/非 JSON 静默降级） ────────────────────────────────────

function isUnsupportedStatus(status: number): boolean {
  return status === 404 || status === 405;
}

async function rawRequest(
  cfg: Pick<HubConfig, 'serverUrl' | 'token'>,
  path: string,
  init: { method?: string; body?: unknown } = {},
  fetchImpl: MemberGoalFetchLike = appFetch,
): Promise<{ status: number; ok: boolean; data: unknown; isJson: boolean }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(`${cfg.serverUrl}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let data: unknown = null;
    let isJson = false;
    if (text) {
      try {
        data = JSON.parse(text);
        isJson = true;
      } catch {
        isJson = false;
      }
    }
    return { status: res.status, ok: res.ok, data, isJson };
  } finally {
    clearTimeout(timer);
  }
}

const enc = (s: string) => encodeURIComponent(s);

/** 解析网络 ID：优先显式传入，其次 cfg.networkId，最后回退 /api/auth/me。 */
export async function resolveMemberGoalsNetworkId(
  cfg: HubConfig,
  explicitNetworkId?: string,
): Promise<string> {
  const direct = (explicitNetworkId ?? cfg.networkId ?? '').trim();
  if (direct) return direct;
  try {
    const me = await fetchAuthMe(cfg);
    const cn = me.current_network;
    const fromCurrent = typeof cn === 'string' ? cn : cn?.network_id ?? '';
    return (fromCurrent || me.networks?.[0]?.network_id || '').trim();
  } catch {
    return '';
  }
}

/** GET /api/networks/:id/member-goals：老 Hub 404/405/非 JSON 静默回 supported=false。 */
export async function fetchNetworkMemberGoals(
  cfg: Pick<HubConfig, 'serverUrl' | 'profileId' | 'token'>,
  networkId: string,
  fetchImpl: MemberGoalFetchLike = appFetch,
): Promise<MemberGoalsListResult> {
  if (!networkId) {
    return { supported: false, networkId: '', selfUserId: null, selfCanEdit: false, items: {} };
  }
  const scopeKey = memberGoalScopeKey(cfg, networkId);
  const res = await rawRequest(cfg, `/api/networks/${enc(networkId)}/member-goals`, { method: 'GET' }, fetchImpl);
  if (isUnsupportedStatus(res.status) || !res.isJson) {
    const unsupported: MemberGoalsListResult = { supported: false, networkId, selfUserId: null, selfCanEdit: false, items: {} };
    getOrCreateScope(scopeKey).list = unsupported;
    return unsupported;
  }
  const obj = res.data as Record<string, unknown> | null;
  if (!res.ok || obj?.ok === false) {
    throw new MemberGoalRequestError(String(obj?.error ?? `HTTP ${res.status}`), res.status, String(obj?.error ?? `HTTP ${res.status}`));
  }
  const parsed = parseMemberGoalsMapResponse(res.data, networkId);
  getOrCreateScope(scopeKey).list = parsed;
  return parsed;
}

/** GET /api/networks/:id/member-goals/:user_id（支持 "me" 或具体 u_...）。 */
export async function fetchMemberGoal(
  cfg: Pick<HubConfig, 'serverUrl' | 'profileId' | 'token'>,
  networkId: string,
  userId: string = 'me',
  fetchImpl: MemberGoalFetchLike = appFetch,
): Promise<MemberGoalSingleResult> {
  if (!networkId || !userId) return { supported: false, detail: null };
  const scopeKey = memberGoalScopeKey(cfg, networkId);
  const res = await rawRequest(cfg, `/api/networks/${enc(networkId)}/member-goals/${enc(userId)}`, { method: 'GET' }, fetchImpl);
  if (isUnsupportedStatus(res.status) || !res.isJson) {
    const unsupported: MemberGoalSingleResult = { supported: false, detail: null };
    getOrCreateScope(scopeKey).byUser.set(userId, unsupported);
    return unsupported;
  }
  const obj = res.data as Record<string, unknown> | null;
  if (!res.ok || obj?.ok === false) {
    throw new MemberGoalRequestError(String(obj?.error ?? `HTTP ${res.status}`), res.status, String(obj?.error ?? `HTTP ${res.status}`));
  }
  const parsed = parseMemberGoalDetailResponse(res.data, networkId, userId === 'me' ? '' : userId);
  const scope = getOrCreateScope(scopeKey);
  scope.byUser.set(userId, parsed);
  if (parsed.supported) {
    scope.byUser.set(parsed.detail.user_id, parsed);
    if (scope.list?.supported) {
      const nextItems = { ...scope.list.items };
      if (hasMemberGoalContent(parsed.detail)) {
        nextItems[parsed.detail.user_id] = {
          user_id: parsed.detail.user_id,
          period: parsed.detail.period,
          goal: parsed.detail.goal,
          okrs: parsed.detail.okrs,
          updated_at: parsed.detail.updated_at,
          viewer_can: parsed.detail.viewer_can,
        };
      } else {
        delete nextItems[parsed.detail.user_id];
      }
      scope.list = {
        ...scope.list,
        items: nextItems,
        ...(userId === 'me' ? { selfUserId: parsed.detail.user_id, selfCanEdit: parsed.detail.viewer_can.edit } : {}),
      };
    }
  }
  return parsed;
}

/** PUT /api/networks/:id/member-goals/:user_id（支持 "me" 或具体 u_...），保存后同步更新本 scope 缓存并广播。 */
export async function putMemberGoal(
  cfg: Pick<HubConfig, 'serverUrl' | 'profileId' | 'token'>,
  networkId: string,
  userId: string,
  input: MemberGoalInput,
  fetchImpl: MemberGoalFetchLike = appFetch,
): Promise<MemberGoalDetail> {
  const validated = validateMemberGoalInput(input);
  if (!validated.ok) {
    throw new MemberGoalRequestError(validated.errorKey, 400, validated.errorKey);
  }
  const scopeKey = memberGoalScopeKey(cfg, networkId);
  const res = await rawRequest(
    cfg,
    `/api/networks/${enc(networkId)}/member-goals/${enc(userId)}`,
    { method: 'PUT', body: validated.body },
    fetchImpl,
  );
  if (isUnsupportedStatus(res.status) || !res.isJson) {
    throw new MemberGoalRequestError('member_goals_unsupported', res.status, 'unsupported');
  }
  const obj = res.data as Record<string, unknown> | null;
  if (!res.ok || obj?.ok === false) {
    const code = String(obj?.error ?? `HTTP ${res.status}`);
    throw new MemberGoalRequestError(code, res.status, code);
  }
  const parsed = parseMemberGoalDetailResponse(res.data, networkId, userId === 'me' ? '' : userId);
  if (!parsed.supported) {
    throw new MemberGoalRequestError('member_goals_invalid_response', 0, 'invalid_response');
  }
  const detail = parsed.detail;
  const scope = getOrCreateScope(scopeKey);
  const result: MemberGoalSingleResult = { supported: true, detail };
  scope.byUser.set(userId, result);
  scope.byUser.set(detail.user_id, result);
  if (scope.list?.supported) {
    const nextItems = { ...scope.list.items };
    if (hasMemberGoalContent(detail)) {
      nextItems[detail.user_id] = {
        user_id: detail.user_id,
        period: detail.period,
        goal: detail.goal,
        okrs: detail.okrs,
        updated_at: detail.updated_at,
        viewer_can: detail.viewer_can,
      };
    } else {
      delete nextItems[detail.user_id];
    }
    scope.list = {
      ...scope.list,
      items: nextItems,
      ...(userId === 'me' ? { selfUserId: detail.user_id } : {}),
    };
  }
  notifyScope(scopeKey);
  return detail;
}
