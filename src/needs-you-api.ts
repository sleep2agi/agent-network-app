/**
 * #6134 / #6158 — 全局「Needs You（需要你）」待拍板收件箱数据层（零 react-native 依赖）。
 *
 * 与 Hub `GET /api/needs-you?network_id=<net>&limit=30[&kind=reply|alert|approval|failed_task]` 对齐：
 * - 复用 `conditional-get.ts`（按 `profileId | serverUrl | token | networkId | path` 严格隔离 ETag 304 零 JSON.parse 缓存）；
 * - 老 Hub（0.9.3 等）返回 404 / 501 / 403 / 非 JSON / 缺少 counts/items 结构时，记住该 Hub 并静默隐藏（0 报错、0 重复请求）；
 * - 老 Hub 忽略或不支持 `?kind=`（返回 400 或返回混合分类）时自动降级到默认快照按类过滤，并区分「计数 > 0 但列表 0 匹配」兜底态；
 * - 提供纯函数 `computeFilterGroups`（按实测宽度整项分组，无半项裁切）与 `resolveNeedsYouPanelState`（加载/错误/6-0兜底/正常列表）。
 */
import { appFetch } from './app-fetch';
import type { HubConfig } from './api';
import {
  conditionalHeaders,
  getConditionalParsed,
  readConditionalText,
  setConditionalParsed,
} from './conditional-get';

export const NEEDS_YOU_POLL_MS = 30_000;
export const NEEDS_YOU_DEFAULT_LIMIT = 30;
export const NEEDS_YOU_PREVIEW_CAP = 8;

export type NeedsYouKind = 'reply' | 'alert' | 'approval' | 'failed_task';
export type NeedsYouFilter = 'all' | NeedsYouKind;

export const NEEDS_YOU_KIND_ORDER: readonly NeedsYouKind[] = [
  'reply',
  'alert',
  'approval',
  'failed_task',
];

export type NeedsYouNodeAlertReason = 'status' | 'agy_login' | 'codex_login' | 'missing_secrets';

export type NeedsYouActionTarget =
  | { kind: 'chat'; alias: string; node_id: string | null; message_id?: string; task_id?: string }
  | { kind: 'human_dm'; username: string; message_id: string }
  | { kind: 'node'; alias: string; node_id: string | null; reason: NeedsYouNodeAlertReason }
  | { kind: 'skill_review'; skill_id: string; slug: string; version: string };

export interface NeedsYouItem {
  kind: NeedsYouKind;
  id: string;
  title: string;
  preview: string;
  alias: string | null;
  node_id: string | null;
  action_target: NeedsYouActionTarget | string;
  at: string;
}

export interface NeedsYouCounts {
  replies: number;
  alerts: number;
  approvals: number;
  failed_tasks: number;
}

export interface NeedsYouSnapshot {
  total: number;
  counts: NeedsYouCounts;
  items: NeedsYouItem[];
}

export type NeedsYouFetchResult =
  | { kind: 'ok'; snapshot: NeedsYouSnapshot; legacyFiltered?: boolean }
  | { kind: 'not_modified'; snapshot: NeedsYouSnapshot; legacyFiltered?: boolean }
  | { kind: 'kind_unsupported' }
  | { kind: 'unsupported' };

export type NeedsYouRoute =
  | { kind: 'chat'; alias: string; networkId?: string }
  | { kind: 'dm'; username: string }
  | { kind: 'node'; alias: string; reason?: NeedsYouNodeAlertReason }
  | { kind: 'skill_review'; skillId?: string };

const unsupportedHubUrls = new Set<string>();
const kindUnsupportedHubUrls = new Set<string>();

function normalizeBaseUrl(serverUrl: string): string {
  return serverUrl.trim().replace(/\/+$/, '');
}

export function isNeedsYouUnsupportedHub(serverUrl: string): boolean {
  return unsupportedHubUrls.has(normalizeBaseUrl(serverUrl));
}

export function isNeedsYouKindUnsupportedHub(serverUrl: string): boolean {
  return kindUnsupportedHubUrls.has(normalizeBaseUrl(serverUrl));
}

export function resetNeedsYouSupportForTest(): void {
  unsupportedHubUrls.clear();
  kindUnsupportedHubUrls.clear();
}

export function needsYouScopeKey(
  cfg: Pick<HubConfig, 'profileId' | 'serverUrl' | 'token' | 'networkId'>,
): string {
  return JSON.stringify([
    cfg.profileId ?? '',
    normalizeBaseUrl(cfg.serverUrl),
    cfg.token,
    cfg.networkId ?? '',
  ]);
}

export function needsYouKindCacheKey(scopeKey: string, kind: NeedsYouKind): string {
  return `${scopeKey}::${kind}`;
}

export function needsYouPath(
  cfg: Pick<HubConfig, 'networkId'>,
  limit: number = NEEDS_YOU_DEFAULT_LIMIT,
  kind?: NeedsYouKind | null,
): string {
  const params = new URLSearchParams();
  const net = cfg.networkId?.trim();
  if (net) params.set('network_id', net);
  params.set('limit', String(Math.min(50, Math.max(1, Math.floor(limit)))));
  if (kind) params.set('kind', kind);
  return `/api/needs-you?${params.toString()}`;
}

export function shouldPollNeedsYou(input: {
  mounted: boolean;
  pageVisible: boolean;
  windowFocused: boolean;
}): boolean {
  return input.mounted && input.pageVisible && input.windowFocused;
}

function normalizeKind(raw: unknown): NeedsYouKind | null {
  if (raw === 'reply' || raw === 'replies') return 'reply';
  if (raw === 'alert' || raw === 'alerts') return 'alert';
  if (raw === 'approval' || raw === 'approvals') return 'approval';
  if (raw === 'failed_task' || raw === 'failed_tasks') return 'failed_task';
  return null;
}

function normalizeActionTarget(raw: unknown): NeedsYouActionTarget | string | null {
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const kind = rec.kind;
  if (kind === 'chat' && typeof rec.alias === 'string' && rec.alias.trim()) {
    return {
      kind: 'chat',
      alias: rec.alias.trim(),
      node_id: typeof rec.node_id === 'string' && rec.node_id.trim() ? rec.node_id.trim() : null,
      message_id: typeof rec.message_id === 'string' && rec.message_id.trim() ? rec.message_id.trim() : undefined,
      task_id: typeof rec.task_id === 'string' && rec.task_id.trim() ? rec.task_id.trim() : undefined,
    };
  }
  if (kind === 'human_dm' && typeof rec.username === 'string' && rec.username.trim()) {
    return {
      kind: 'human_dm',
      username: rec.username.trim(),
      message_id: typeof rec.message_id === 'string' ? rec.message_id : '',
    };
  }
  if (kind === 'node' && typeof rec.alias === 'string' && rec.alias.trim()) {
    const reason: NeedsYouNodeAlertReason =
      rec.reason === 'agy_login' || rec.reason === 'codex_login' || rec.reason === 'missing_secrets'
        ? rec.reason
        : 'status';
    return {
      kind: 'node',
      alias: rec.alias.trim(),
      node_id: typeof rec.node_id === 'string' && rec.node_id.trim() ? rec.node_id.trim() : null,
      reason,
    };
  }
  if (kind === 'skill_review' && typeof rec.skill_id === 'string' && rec.skill_id.trim()) {
    return {
      kind: 'skill_review',
      skill_id: rec.skill_id.trim(),
      slug: typeof rec.slug === 'string' ? rec.slug : '',
      version: typeof rec.version === 'string' ? rec.version : '',
    };
  }
  return null;
}

function normalizeItem(raw: unknown): NeedsYouItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const kind = normalizeKind(rec.kind);
  const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : '';
  const title = typeof rec.title === 'string' ? rec.title.trim() : '';
  if (!kind || !id || !title) return null;
  const alias = typeof rec.alias === 'string' && rec.alias.trim() ? rec.alias.trim() : null;
  const nodeId = typeof rec.node_id === 'string' && rec.node_id.trim() ? rec.node_id.trim() : null;
  const actionTarget = normalizeActionTarget(rec.action_target)
    ?? (kind === 'approval'
      ? { kind: 'skill_review', skill_id: id, slug: '', version: '' }
      : alias
        ? (kind === 'alert'
          ? { kind: 'node', alias, node_id: nodeId, reason: 'status' }
          : { kind: 'chat', alias, node_id: nodeId })
        : '');
  return {
    kind,
    id,
    title,
    preview: typeof rec.preview === 'string' ? rec.preview.trim() : '',
    alias,
    node_id: nodeId,
    action_target: actionTarget,
    at: typeof rec.at === 'string' ? rec.at.trim() : '',
  };
}

function nonNegInt(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;
}

export function parseNeedsYouPayload(raw: unknown): NeedsYouSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (rec.ok !== true) return null;
  if (!rec.counts || typeof rec.counts !== 'object' || !Array.isArray(rec.items)) return null;
  const c = rec.counts as Record<string, unknown>;
  const counts: NeedsYouCounts = {
    replies: nonNegInt(c.replies),
    alerts: nonNegInt(c.alerts),
    approvals: nonNegInt(c.approvals),
    failed_tasks: nonNegInt(c.failed_tasks),
  };
  const items = rec.items.map(normalizeItem).filter((x): x is NeedsYouItem => x !== null);
  const sumCounts = counts.replies + counts.alerts + counts.approvals + counts.failed_tasks;
  const total = typeof rec.total === 'number' && Number.isFinite(rec.total) && rec.total >= 0
    ? Math.floor(rec.total)
    : sumCounts;
  return { total, counts, items };
}

function cloneSnapshot(snap: NeedsYouSnapshot): NeedsYouSnapshot {
  return {
    total: snap.total,
    counts: { ...snap.counts },
    items: snap.items.slice(),
  };
}

export async function fetchNeedsYou(
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId' | 'profileId'>,
  opts: {
    limit?: number;
    kind?: NeedsYouKind | null;
    signal?: AbortSignal;
    fetchImpl?: typeof appFetch;
  } = {},
): Promise<NeedsYouFetchResult> {
  const base = normalizeBaseUrl(cfg.serverUrl);
  if (!base || !cfg.token?.trim()) return { kind: 'unsupported' };
  if (unsupportedHubUrls.has(base)) return { kind: 'unsupported' };

  const requestedKind = opts.kind ?? null;
  if (requestedKind && kindUnsupportedHubUrls.has(base)) {
    return { kind: 'kind_unsupported' };
  }

  const path = needsYouPath(cfg, opts.limit ?? NEEDS_YOU_DEFAULT_LIMIT, requestedKind);
  const doFetch = opts.fetchImpl ?? appFetch;
  const res = await doFetch(`${base}${path}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      Accept: 'application/json',
      ...conditionalHeaders(cfg, path),
    },
    signal: opts.signal,
  });

  // 老 Hub（0.9.3 等）无该路由（404/501）或非人类 token（403）：记住并静默隐藏，0 报错、0 重复请求。
  if (res.status === 404 || res.status === 501 || res.status === 403) {
    unsupportedHubUrls.add(base);
    return { kind: 'unsupported' };
  }
  // 老 Hub 拒绝 `?kind=` 参数（400 Bad Request）：只标记该 Hub 不支持按类过滤，不把整个 needs-you 标为不可用。
  if (requestedKind && res.status === 400) {
    kindUnsupportedHubUrls.add(base);
    return { kind: 'kind_unsupported' };
  }
  if (!res.ok && res.status !== 304) {
    throw new Error(`HTTP ${res.status}`);
  }

  const text = await readConditionalText(cfg, path, res);
  if (text === null) {
    throw new Error(`HTTP ${res.status}`);
  }

  if (res.status === 304) {
    const cached = getConditionalParsed<NeedsYouSnapshot>(cfg, path);
    if (cached) {
      if (requestedKind) {
        const hasOther = cached.items.some(i => i.kind !== requestedKind);
        const filtered = hasOther
          ? { ...cloneSnapshot(cached), items: cached.items.filter(i => i.kind === requestedKind) }
          : cloneSnapshot(cached);
        return { kind: 'not_modified', snapshot: filtered, ...(hasOther ? { legacyFiltered: true } : {}) };
      }
      return { kind: 'not_modified', snapshot: cloneSnapshot(cached) };
    }
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(text);
  } catch {
    if (requestedKind) {
      kindUnsupportedHubUrls.add(base);
      return { kind: 'kind_unsupported' };
    }
    unsupportedHubUrls.add(base);
    return { kind: 'unsupported' };
  }

  const snapshot = parseNeedsYouPayload(parsedRaw);
  if (!snapshot) {
    if (requestedKind) {
      kindUnsupportedHubUrls.add(base);
      return { kind: 'kind_unsupported' };
    }
    unsupportedHubUrls.add(base);
    return { kind: 'unsupported' };
  }

  setConditionalParsed(cfg, path, snapshot);

  if (requestedKind) {
    // 老 Hub 忽略 `?kind=` 返回全量混合列表时，前端按类过滤并标注 legacyFiltered
    const hasOther = snapshot.items.some(i => i.kind !== requestedKind);
    const filtered = hasOther
      ? { ...cloneSnapshot(snapshot), items: snapshot.items.filter(i => i.kind === requestedKind) }
      : cloneSnapshot(snapshot);
    return {
      kind: res.status === 304 ? 'not_modified' : 'ok',
      snapshot: filtered,
      ...(hasOther ? { legacyFiltered: true } : {}),
    };
  }

  return { kind: res.status === 304 ? 'not_modified' : 'ok', snapshot: cloneSnapshot(snapshot) };
}

/** 根据条目类型与 action_target 确定性解析落地跳转目标。 */
export function resolveNeedsYouRoute(
  item: NeedsYouItem,
  fallbackNetworkId?: string,
): NeedsYouRoute | null {
  const target = item.action_target;
  if (target && typeof target === 'object') {
    if (target.kind === 'chat' && target.alias) {
      return { kind: 'chat', alias: target.alias, networkId: fallbackNetworkId };
    }
    if (target.kind === 'human_dm' && target.username) {
      return { kind: 'dm', username: target.username };
    }
    if (target.kind === 'node' && target.alias) {
      return { kind: 'node', alias: target.alias, reason: target.reason };
    }
    if (target.kind === 'skill_review') {
      return { kind: 'skill_review', skillId: target.skill_id || undefined };
    }
  }

  if (item.kind === 'approval') {
    return { kind: 'skill_review', skillId: item.id || undefined };
  }
  if (item.kind === 'alert') {
    const alias = item.alias || (typeof target === 'string' && target.startsWith('node:') ? target.slice(5) : '');
    return alias ? { kind: 'node', alias } : null;
  }
  if (item.kind === 'reply' || item.kind === 'failed_task') {
    if (typeof target === 'string' && target.startsWith('dm:')) {
      const username = target.slice(3).trim();
      return username ? { kind: 'dm', username } : null;
    }
    const alias = item.alias || (typeof target === 'string' && target.startsWith('chat:') ? target.slice(5) : '');
    return alias ? { kind: 'chat', alias, networkId: fallbackNetworkId } : null;
  }
  return null;
}

export function countForKind(counts: NeedsYouCounts, kind: NeedsYouKind): number {
  if (kind === 'reply') return counts.replies;
  if (kind === 'alert') return counts.alerts;
  if (kind === 'approval') return counts.approvals;
  return counts.failed_tasks;
}

export function filterNeedsYouItems(
  items: readonly NeedsYouItem[],
  filter: NeedsYouFilter,
  showAll: boolean,
  cap: number = NEEDS_YOU_PREVIEW_CAP,
): { visible: NeedsYouItem[]; filteredTotal: number; hasMore: boolean } {
  const filtered = filter === 'all' ? items.slice() : items.filter(i => i.kind === filter);
  const visible = showAll ? filtered : filtered.slice(0, cap);
  return {
    visible,
    filteredTotal: filtered.length,
    hasMore: filtered.length > visible.length,
  };
}

/**
 * #6158 DoD 2：按实测宽度将完整筛选项分组，确保首组、中组与末组均无半项裁切。
 * - 若所有项总宽 + 左右内距 <= containerWidth，返回 overflows=false，单组平铺；
 * - 若溢出，按 maxGroupWidth 贪心打成完整整组（单个超宽项独占一组，绝不裁切或拆行）。
 */
export function computeFilterGroups(
  itemWidths: readonly number[],
  containerWidth: number,
  options: { edgePadding?: number; gap?: number; arrowSlotWidth?: number } = {},
): { overflows: boolean; groups: number[][] } {
  const n = itemWidths.length;
  if (n === 0) return { overflows: false, groups: [] };
  const edgePad = options.edgePadding ?? 12;
  const gap = options.gap ?? 4;
  const arrowSlot = options.arrowSlotWidth ?? 44;

  const totalInline = itemWidths.reduce((sum, w) => sum + Math.max(0, w), 0) + Math.max(0, n - 1) * gap;
  if (containerWidth <= 0 || totalInline + edgePad * 2 <= containerWidth) {
    return { overflows: false, groups: [Array.from({ length: n }, (_, i) => i)] };
  }

  // 预留双向箭头位与左右内距（≥ 12px），确保任意一组停靠时左右都不盖字、无半项且末项右余量 ≥ 12px
  const maxGroupWidth = Math.max(80, containerWidth - arrowSlot * 2 - edgePad * 2);
  const groups: number[][] = [];
  let current: number[] = [];
  let currentW = 0;

  for (let i = 0; i < n; i++) {
    const w = Math.max(0, itemWidths[i]);
    const nextW = current.length === 0 ? w : currentW + gap + w;
    if (current.length > 0 && nextW > maxGroupWidth) {
      groups.push(current);
      current = [i];
      currentW = w;
    } else {
      current.push(i);
      currentW = nextW;
    }
  }
  if (current.length > 0) groups.push(current);

  // 若两段组且实际只需单向箭头（首组仅右箭头、末组仅左箭头），可检查是否其实恰好放得下
  return { overflows: groups.length > 1, groups };
}

export type NeedsYouPanelState =
  | {
      kind: 'rows';
      visible: NeedsYouItem[];
      filteredTotal: number;
      hasMore: boolean;
      refreshing: boolean;
      staleError: boolean;
    }
  | { kind: 'loading'; filter: NeedsYouKind }
  | { kind: 'error'; filter: NeedsYouKind }
  | { kind: 'legacy_missing'; filter: NeedsYouKind; expectedCount: number };

/**
 * #6158 状态机（纯函数）：
 * - 「全部」直接使用默认无 kind 快照；
 * - 单分类优先使用同分类缓存/结果（严格按 item.kind === filter 过滤，防错类污染）；
 * - 无同类缓存且加载中 → loading（「正在加载…」）；
 * - 无同类缓存且请求失败 → error（「加载失败，请重试」+ 真实重试）；
 * - 老 Hub 忽略/不支持 kind 导致 count > 0 但 0 条匹配 → legacy_missing（「有 N 项…，最近返回的列表里没有这些记录。」+ 重新加载/查看全部），绝不空白！
 */
export function resolveNeedsYouPanelState(input: {
  snapshot: NeedsYouSnapshot;
  filter: NeedsYouFilter;
  showAll: boolean;
  kindCacheItems: readonly NeedsYouItem[] | undefined;
  kindLoading: boolean;
  kindError: boolean;
  cap?: number;
}): NeedsYouPanelState {
  const cap = input.cap ?? NEEDS_YOU_PREVIEW_CAP;
  if (input.filter === 'all') {
    const { visible, filteredTotal, hasMore } = filterNeedsYouItems(input.snapshot.items, 'all', input.showAll, cap);
    return {
      kind: 'rows',
      visible,
      filteredTotal,
      hasMore,
      refreshing: false,
      staleError: false,
    };
  }

  const filterKind = input.filter;
  const expectedCount = countForKind(input.snapshot.counts, filterKind);
  // 同类条目来源：优先该类独立缓存；若尚无独立缓存，仅用默认快照里已有的同类条目作缓存（绝不混入异类）
  const baseItems = input.kindCacheItems !== undefined
    ? input.kindCacheItems.filter(i => i.kind === filterKind)
    : input.snapshot.items.filter(i => i.kind === filterKind);

  if (baseItems.length > 0) {
    const { visible, filteredTotal, hasMore } = filterNeedsYouItems(baseItems, filterKind, input.showAll, cap);
    return {
      kind: 'rows',
      visible,
      filteredTotal,
      hasMore,
      refreshing: input.kindLoading,
      staleError: input.kindError,
    };
  }

  if (input.kindLoading) {
    return { kind: 'loading', filter: filterKind };
  }
  if (input.kindError) {
    return { kind: 'error', filter: filterKind };
  }
  if (expectedCount > 0) {
    return { kind: 'legacy_missing', filter: filterKind, expectedCount };
  }
  return {
    kind: 'rows',
    visible: [],
    filteredTotal: 0,
    hasMore: false,
    refreshing: false,
    staleError: false,
  };
}
