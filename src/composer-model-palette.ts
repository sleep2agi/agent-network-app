// #4130 follow-up —— 聊天页「选模型」命令面板的纯逻辑。
//
// 口径（不能为了好看破）：
// · 目录只来自**这台节点**的 `read_opencode_catalog` 快照（providerId/id），
//   不从裸模型名猜 provider、不合并别的节点、不编内置清单；
// · 当前模型只来自定向会话上报或同 scope 的受权 config 读回；
//   只有 `provider/model` 与目录行**逐字相等**才认为「这是当前项」并打勾；
// · 分组/计数/搜索/置顶全部是纯函数，JSX 只负责画；
// · 切换是否生效由 `confirmComposer*Switch` 判定：本次 update_id 的终局 ACK
//   **且** 真实读回匹配才算 confirmed，任何一项缺失都是 unknown。
//
// 纯逻辑，不 import react-native，ck 测试直接 import。

import { lastUpdateApplied } from './node-model-change';
import { variantChoices, type VariantChoices } from './node-variant-patch';
import { registerClearMemoryCacheHook } from './swr-cache';

export interface PaletteCatalogSnapshot {
  providers?: ReadonlyArray<{ id?: string | null; activation?: string | null }> | null;
  models?: ReadonlyArray<{ providerId?: string | null; id?: string | null; variants?: unknown }> | null;
}

export interface PaletteModel {
  /** `provider/model`，也是写配置时唯一允许的模型标识。 */
  key: string;
  providerId: string;
  id: string;
  /** 目录若真的给了该模型的档位就原样保留；缺省 = 未知，不补默认档。 */
  variants?: unknown;
}

export interface PaletteRow extends PaletteModel {
  /** 只有与可信当前模型逐字相等才为 true。 */
  current: boolean;
  choices: VariantChoices;
}

export interface PaletteGroup {
  provider: string;
  count: number;
  rows: PaletteRow[];
}

export type PaletteStatus = 'loading' | 'error' | 'ready';

export interface PaletteView {
  status: PaletteStatus;
  /** 只有 status=error 时非空；原样来自 Hub/daemon 的真实原因。 */
  errorText: string | null;
  groups: PaletteGroup[];
  /** 搜索过滤后的模型数（= 各组 count 之和）。 */
  total: number;
  /** 过滤前的目录模型数：用来区分「目录本来就是空」和「搜索没命中」。 */
  catalogTotal: number;
  /** 当前模型命中的 provider；裸模型名/不在目录里 = null（不猜）。 */
  currentProvider: string | null;
}

/** 目录 → 可展示的模型行。停用的 provider 不出现；空 id、重复项丢掉；保持目录顺序。 */
export function paletteCatalogModels(snapshot: PaletteCatalogSnapshot | null | undefined): PaletteModel[] {
  const disabled = new Set(
    (snapshot?.providers ?? [])
      .filter(p => p?.activation === 'disabled')
      .map(p => (typeof p?.id === 'string' ? p.id.trim() : ''))
      .filter(Boolean),
  );
  const out: PaletteModel[] = [];
  const seen = new Set<string>();
  for (const row of snapshot?.models ?? []) {
    const providerId = typeof row?.providerId === 'string' ? row.providerId.trim() : '';
    const id = typeof row?.id === 'string' ? row.id.trim() : '';
    if (!providerId || !id || disabled.has(providerId)) continue;
    const key = `${providerId}/${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, providerId, id, variants: row?.variants });
  }
  return out;
}

/** 搜索：provider 名或模型名都能命中，大小写不敏感；空查询返回全部（保序）。 */
export function filterPaletteModels(models: readonly PaletteModel[], query: string | null | undefined): PaletteModel[] {
  const q = (query ?? '').trim().toLowerCase();
  if (!q) return [...models];
  return models.filter(m =>
    m.providerId.toLowerCase().includes(q) ||
    m.id.toLowerCase().includes(q) ||
    m.key.toLowerCase().includes(q));
}

/** 当前模型必须是目录里的一整条 `provider/model`；裸模型名不猜 provider。 */
export function paletteCurrentKey(currentModel: string | null | undefined, models: readonly PaletteModel[]): string | null {
  const cur = (currentModel ?? '').trim();
  if (!cur) return null;
  return models.find(m => m.key === cur)?.key ?? null;
}

/** 按 provider 分组：组序 = 目录里首次出现的顺序；当前模型所在组置顶；组内保持目录顺序。 */
export function groupPaletteModels(models: readonly PaletteModel[], currentKey: string | null): PaletteGroup[] {
  const buckets = new Map<string, PaletteRow[]>();
  for (const m of models) {
    const row: PaletteRow = {
      ...m,
      current: currentKey !== null && m.key === currentKey,
      choices: variantChoices(m.variants),
    };
    const bucket = buckets.get(m.providerId);
    if (bucket) bucket.push(row);
    else buckets.set(m.providerId, [row]);
  }
  const groups = [...buckets.entries()].map(([provider, rows]) => ({ provider, count: rows.length, rows }));
  if (!currentKey) return groups;
  const idx = groups.findIndex(g => g.rows.some(r => r.current));
  if (idx <= 0) return groups;
  return [groups[idx], ...groups.slice(0, idx), ...groups.slice(idx + 1)];
}

export interface PaletteViewInput {
  snapshot: PaletteCatalogSnapshot | null;
  query?: string | null;
  currentModel?: string | null;
  loading?: boolean;
  /** 目录读取失败的真实原因（Hub 原文 / catalogErrorText 的结果）。 */
  error?: string | null;
}

/** 面板的完整视图模型：loading / 真实错误 / 分组结果，三态互斥。 */
export function paletteView(input: PaletteViewInput): PaletteView {
  if (input.loading) {
    return { status: 'loading', errorText: null, groups: [], total: 0, catalogTotal: 0, currentProvider: null };
  }
  if (input.error) {
    return { status: 'error', errorText: input.error, groups: [], total: 0, catalogTotal: 0, currentProvider: null };
  }
  const all = paletteCatalogModels(input.snapshot);
  const currentKey = paletteCurrentKey(input.currentModel, all);
  const filtered = filterPaletteModels(all, input.query);
  const groups = groupPaletteModels(filtered, currentKey);
  const currentProvider = currentKey ? all.find(m => m.key === currentKey)?.providerId ?? null : null;
  return {
    status: 'ready',
    errorText: null,
    groups,
    total: filtered.length,
    catalogTotal: all.length,
    currentProvider,
  };
}

/** 目录里这条模型真的给出了档位列表吗？缺省 = 未知（不是「没有档位」）。 */
export function paletteVariantChoices(
  snapshot: PaletteCatalogSnapshot | null | undefined,
  modelKey: string | null | undefined,
): VariantChoices {
  const key = (modelKey ?? '').trim();
  if (!key) return variantChoices(undefined);
  const row = (snapshot?.models ?? []).find(m => {
    const p = typeof m?.providerId === 'string' ? m.providerId.trim() : '';
    const i = typeof m?.id === 'string' ? m.id.trim() : '';
    return p && i && `${p}/${i}` === key;
  });
  return variantChoices(row?.variants);
}

/** 目录提供的 per-model 档位映射（写档位前的本地预检用；缺省不补）。 */
export function paletteVariantMap(snapshot: PaletteCatalogSnapshot | null | undefined): Record<string, VariantChoices> {
  const out: Record<string, VariantChoices> = {};
  for (const m of paletteCatalogModels(snapshot)) {
    const choices = variantChoices(m.variants);
    if (choices.kind !== 'unknown') out[m.key] = choices;
  }
  return out;
}

export interface ComposerSwitchConfirmation {
  confirmed: boolean;
  reason: string;
  /** 本次 ACK 已 applied，但节点不回报 model_effective（agent-node 旧版 / 尚未心跳）。
   *  不是「已确认」，也不是失败：Hub 回执说节点已经换好，只是没有会话级读回。 */
  ackOnly?: boolean;
  /** #4823（负责人 2026-11-19 决定）：ACK 已 applied、模型也对，但 `modelVariant` 还没回填。
   *  生产实测这台节点回填要 ~29 分钟 ⇒ UI 必须显示「已下发，等待节点确认」，
   *  而不是当成失败（「未确认」）让人以为要重试。 */
  pending?: boolean;
}

/** Only an explicit refusal for this write is evidence that hot model switching is unsupported. */
export function composerModelSwitchUnsupported(error: unknown, receipt?: {
  updateId: string | undefined;
  last: { update_id?: string | null; terminal?: boolean; status?: string | null; error?: string | null } | null | undefined;
}): boolean {
  if (!receipt) return error === 'unsupported';
  const { updateId, last } = receipt;
  return !!updateId && last?.update_id === updateId && last.terminal === true
    && last.status === 'rejected' && last.error === 'unsupported';
}

/** 模型切换：本次 update_id 的终局 ACK + model_effective 真实读回，两者都匹配才算生效。 */
export function confirmComposerModelSwitch(input: {
  after: { model_effective?: string | null; last_update?: Parameters<typeof lastUpdateApplied>[0] } | null;
  updateId: string | undefined;
  requested: string;
}): ComposerSwitchConfirmation {
  if (!input.after) return { confirmed: false, reason: '节点配置读回为空' };
  const ack = lastUpdateApplied(input.after.last_update, input.updateId, input.requested);
  if (!ack.applied) return { confirmed: false, reason: ack.reason };
  const effective = typeof input.after.model_effective === 'string' ? input.after.model_effective.trim() : '';
  // 2026-11-09 admin 实测（通信客户端欧，agent-node .184）：节点 198ms 内已热切换成功，
  // 但旧版 agent-node 不上报 model_effective，面板把成功报成失败，再选一次又撞 revision 冲突。
  // 缺读回 ≠ 读回不一致：只有「读回了另一个模型」才算失败。
  if (!effective) return { confirmed: false, ackOnly: true, reason: 'last_update=applied；节点未回报 model_effective' };
  if (effective !== input.requested) {
    return { confirmed: false, reason: `model_effective=${effective} 与请求 ${input.requested} 不一致` };
  }
  return { confirmed: true, reason: 'last_update=applied 且 model_effective 读回一致' };
}

/** 档位切换：同模型 + 本次 ACK + 读回档位必须显式等于请求值（null = 明确清除）。 */
export function confirmComposerVariantSwitch(input: {
  after: { model_effective?: string | null; modelVariant?: string | null; last_update?: Parameters<typeof lastUpdateApplied>[0] } | null;
  updateId: string | undefined;
  requestedModel: string;
  requestedVariant: string | null;
}): ComposerSwitchConfirmation {
  if (!input.after) return { confirmed: false, reason: '节点配置读回为空' };
  const ack = lastUpdateApplied(input.after.last_update, input.updateId, input.requestedModel);
  if (!ack.applied) return { confirmed: false, reason: ack.reason };
  const effective = typeof input.after.model_effective === 'string' ? input.after.model_effective.trim() : '';
  if (effective !== input.requestedModel) {
    return { confirmed: false, reason: `model_effective=${effective || 'unknown'} 与请求 ${input.requestedModel} 不一致` };
  }
  // #4823 review（负责人）：**字段缺失 ≠ 等待**。老 runtime 从不上报档位，
  // 判成 pending 会永远停在「等待节点确认」，比「无法确认」更误导。
  if (!Object.prototype.hasOwnProperty.call(input.after, 'modelVariant')) {
    return { confirmed: false, reason: '读回缺 modelVariant（该节点不上报档位，无法确认）' };
  }
  const observed = input.after.modelVariant ?? null;
  // 字段存在但为 null：要么是「还没回填」（请求非 null 时算 pending），要么是清除档位的正常结果。
  if (observed === null && input.requestedVariant !== null) {
    return { confirmed: false, pending: true, reason: 'modelVariant 尚未回填（null），节点上报可能延迟' };
  }
  if (observed !== input.requestedVariant) {
    return { confirmed: false, reason: `modelVariant=${observed ?? 'null'} 与请求 ${input.requestedVariant ?? 'null'} 不一致` };
  }
  return { confirmed: true, reason: 'last_update=applied 且 modelVariant 读回一致' };
}

// ── #6164 / #6176 PR 2B 同域目录快照缓存（内存 + 有界本地持久化；profile/hub/network/node/runtime/version 严隔离，打开 0ms 秒出 + 后台静默刷新）──

export interface CatalogCacheScope {
  profileId?: string | null;
  serverUrl: string;
  networkId?: string | null;
  nodeId: string;
  runtime?: string | null;
  version?: string | null;
}

export interface ScopedCatalogCacheEntry {
  key: string;
  snapshot: PaletteCatalogSnapshot;
  note: string | null;
  fetchedAt: number;
}

export interface ScopedRuntimeModelsEntry {
  key: string;
  models: string[];
  efforts?: string[];
  fetchedAt: number;
}

const MAX_SCOPED_CATALOG_CACHE = 48;
const MAX_PERSISTED_CATALOG_ENTRIES = 24;
const MAX_PERSISTED_CATALOG_BYTES = 180_000;
const MAX_PERSISTED_RUNTIME_MODELS_BYTES = 64_000;
const PERSISTED_CATALOG_TTL_MS = 24 * 60 * 60 * 1000;
const PERSISTED_CATALOG_STORAGE_KEY = 'anet_model_catalog_cache_v1';
const PERSISTED_RUNTIME_MODELS_STORAGE_KEY = 'anet_runtime_models_cache_v1';

const scopedCatalogCache = new Map<string, ScopedCatalogCacheEntry>();
const scopedRuntimeModelsCache = new Map<string, ScopedRuntimeModelsEntry>();

function safeLocalStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    if (ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function' && typeof ls.removeItem === 'function') {
      return ls;
    }
  } catch { /* unavailable */ }
  return null;
}

function readPersistedCatalogMap(): Record<string, ScopedCatalogCacheEntry> {
  const ls = safeLocalStorage();
  if (!ls) return {};
  try {
    const raw = ls.getItem(PERSISTED_CATALOG_STORAGE_KEY);
    if (!raw || raw.length > MAX_PERSISTED_CATALOG_BYTES * 2) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, ScopedCatalogCacheEntry>;
  } catch {
    return {};
  }
}

function writePersistedCatalogMap(entries: ScopedCatalogCacheEntry[]): void {
  const ls = safeLocalStorage();
  if (!ls) return;
  try {
    const now = Date.now();
    const fresh = entries
      .filter(e => e && typeof e.key === 'string' && e.snapshot && paletteCatalogModels(e.snapshot).length > 0 && (now - e.fetchedAt) <= PERSISTED_CATALOG_TTL_MS)
      .sort((a, b) => b.fetchedAt - a.fetchedAt)
      .slice(0, MAX_PERSISTED_CATALOG_ENTRIES);
    const out: Record<string, ScopedCatalogCacheEntry> = {};
    let approxBytes = 2;
    for (const item of fresh) {
      const serialized = JSON.stringify(item);
      if (approxBytes + item.key.length + serialized.length + 8 > MAX_PERSISTED_CATALOG_BYTES) continue;
      out[item.key] = item;
      approxBytes += item.key.length + serialized.length + 8;
    }
    if (Object.keys(out).length === 0) ls.removeItem(PERSISTED_CATALOG_STORAGE_KEY);
    else ls.setItem(PERSISTED_CATALOG_STORAGE_KEY, JSON.stringify(out));
  } catch { /* ignore quota / storage failures */ }
}

function readPersistedRuntimeModelsMap(): Record<string, ScopedRuntimeModelsEntry> {
  const ls = safeLocalStorage();
  if (!ls) return {};
  try {
    const raw = ls.getItem(PERSISTED_RUNTIME_MODELS_STORAGE_KEY);
    if (!raw || raw.length > MAX_PERSISTED_RUNTIME_MODELS_BYTES * 2) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, ScopedRuntimeModelsEntry>;
  } catch {
    return {};
  }
}

function writePersistedRuntimeModelsMap(entries: ScopedRuntimeModelsEntry[]): void {
  const ls = safeLocalStorage();
  if (!ls) return;
  try {
    const now = Date.now();
    const fresh = entries
      .filter(e => e && typeof e.key === 'string' && Array.isArray(e.models) && e.models.length > 0 && (now - e.fetchedAt) <= PERSISTED_CATALOG_TTL_MS)
      .sort((a, b) => b.fetchedAt - a.fetchedAt)
      .slice(0, MAX_PERSISTED_CATALOG_ENTRIES);
    const out: Record<string, ScopedRuntimeModelsEntry> = {};
    let approxBytes = 2;
    for (const item of fresh) {
      const serialized = JSON.stringify(item);
      if (approxBytes + item.key.length + serialized.length + 8 > MAX_PERSISTED_RUNTIME_MODELS_BYTES) continue;
      out[item.key] = item;
      approxBytes += item.key.length + serialized.length + 8;
    }
    if (Object.keys(out).length === 0) ls.removeItem(PERSISTED_RUNTIME_MODELS_STORAGE_KEY);
    else ls.setItem(PERSISTED_RUNTIME_MODELS_STORAGE_KEY, JSON.stringify(out));
  } catch { /* ignore quota / storage failures */ }
}

export function scopedCatalogCacheKey(scope: CatalogCacheScope): string {
  const profile = (scope.profileId ?? '').trim();
  const server = (scope.serverUrl ?? '').trim().replace(/\/+$/, '');
  const network = (scope.networkId ?? '').trim();
  const node = (scope.nodeId ?? '').trim();
  const runtime = (scope.runtime ?? '').trim().toLowerCase();
  const version = (scope.version ?? '').trim();
  const base = `${profile}|${server}|${network}|${node}`;
  return runtime || version ? `${base}|${runtime}|${version}` : base;
}

export function getScopedCatalogCache(scope: CatalogCacheScope | null | undefined): ScopedCatalogCacheEntry | null {
  if (!scope || !scope.nodeId?.trim() || !scope.serverUrl?.trim()) return null;
  const key = scopedCatalogCacheKey(scope);
  const hit = scopedCatalogCache.get(key);
  if (hit) {
    // Refresh LRU recency.
    scopedCatalogCache.delete(key);
    scopedCatalogCache.set(key, hit);
    return hit;
  }
  const persisted = readPersistedCatalogMap()[key];
  if (!persisted || !persisted.snapshot || paletteCatalogModels(persisted.snapshot).length === 0) return null;
  if (typeof persisted.fetchedAt !== 'number' || (Date.now() - persisted.fetchedAt) > PERSISTED_CATALOG_TTL_MS) return null;
  scopedCatalogCache.set(key, persisted);
  while (scopedCatalogCache.size > MAX_SCOPED_CATALOG_CACHE) {
    const oldest = scopedCatalogCache.keys().next().value;
    if (oldest === undefined) break;
    scopedCatalogCache.delete(oldest);
  }
  return persisted;
}

export function setScopedCatalogCache(
  scope: CatalogCacheScope,
  snapshot: PaletteCatalogSnapshot,
  opts?: { note?: string | null; fetchedAt?: number },
): ScopedCatalogCacheEntry | null {
  if (!scope.nodeId?.trim() || !scope.serverUrl?.trim()) return null;
  if (paletteCatalogModels(snapshot).length === 0) return null;
  const key = scopedCatalogCacheKey(scope);
  const entry: ScopedCatalogCacheEntry = {
    key,
    snapshot,
    note: opts?.note ?? null,
    fetchedAt: opts?.fetchedAt ?? Date.now(),
  };
  scopedCatalogCache.delete(key);
  scopedCatalogCache.set(key, entry);
  while (scopedCatalogCache.size > MAX_SCOPED_CATALOG_CACHE) {
    const oldest = scopedCatalogCache.keys().next().value;
    if (oldest === undefined) break;
    scopedCatalogCache.delete(oldest);
  }
  const mergedPersisted = { ...readPersistedCatalogMap(), [key]: entry };
  writePersistedCatalogMap(Object.values(mergedPersisted));
  return entry;
}

export function getScopedRuntimeModelsCache(scope: CatalogCacheScope | null | undefined): ScopedRuntimeModelsEntry | null {
  if (!scope || !scope.nodeId?.trim() || !scope.serverUrl?.trim()) return null;
  const key = scopedCatalogCacheKey(scope);
  const hit = scopedRuntimeModelsCache.get(key);
  if (hit) {
    scopedRuntimeModelsCache.delete(key);
    scopedRuntimeModelsCache.set(key, hit);
    return hit;
  }
  const persisted = readPersistedRuntimeModelsMap()[key];
  if (!persisted || !Array.isArray(persisted.models) || persisted.models.length === 0) return null;
  if (typeof persisted.fetchedAt !== 'number' || (Date.now() - persisted.fetchedAt) > PERSISTED_CATALOG_TTL_MS) return null;
  scopedRuntimeModelsCache.set(key, persisted);
  return persisted;
}

export function setScopedRuntimeModelsCache(
  scope: CatalogCacheScope,
  models: readonly string[] | null | undefined,
  opts?: { efforts?: readonly string[] | null; fetchedAt?: number },
): ScopedRuntimeModelsEntry | null {
  if (!scope.nodeId?.trim() || !scope.serverUrl?.trim()) return null;
  const cleaned = Array.from(new Set(
    (Array.isArray(models) ? models : []).map(m => (typeof m === 'string' ? m.trim() : '')).filter(Boolean),
  ));
  if (cleaned.length === 0) return null;
  const key = scopedCatalogCacheKey(scope);
  const prev = scopedRuntimeModelsCache.get(key);
  const cleanedEfforts = Array.isArray(opts?.efforts)
    ? Array.from(new Set(opts.efforts.map(e => (typeof e === 'string' ? e.trim() : '')).filter(Boolean)))
    : undefined;
  const nextEfforts = cleanedEfforts?.length ? cleanedEfforts : prev?.efforts;
  const entry: ScopedRuntimeModelsEntry = {
    key,
    models: cleaned,
    ...(nextEfforts ? { efforts: nextEfforts } : {}),
    fetchedAt: opts?.fetchedAt ?? Date.now(),
  };
  scopedRuntimeModelsCache.delete(key);
  scopedRuntimeModelsCache.set(key, entry);
  while (scopedRuntimeModelsCache.size > MAX_SCOPED_CATALOG_CACHE) {
    const oldest = scopedRuntimeModelsCache.keys().next().value;
    if (oldest === undefined) break;
    scopedRuntimeModelsCache.delete(oldest);
  }
  const mergedPersisted = { ...readPersistedRuntimeModelsMap(), [key]: entry };
  writePersistedRuntimeModelsMap(Object.values(mergedPersisted));
  return entry;
}

export function clearScopedCatalogCache(scope?: CatalogCacheScope | null): void {
  const ls = safeLocalStorage();
  if (!scope) {
    scopedCatalogCache.clear();
    scopedRuntimeModelsCache.clear();
    try {
      ls?.removeItem(PERSISTED_CATALOG_STORAGE_KEY);
      ls?.removeItem(PERSISTED_RUNTIME_MODELS_STORAGE_KEY);
    } catch { /* ignore */ }
    return;
  }
  if (!scope.nodeId?.trim() || !scope.serverUrl?.trim()) return;
  const key = scopedCatalogCacheKey(scope);
  scopedCatalogCache.delete(key);
  scopedRuntimeModelsCache.delete(key);
  const persistedCatalog = readPersistedCatalogMap();
  if (key in persistedCatalog) {
    delete persistedCatalog[key];
    writePersistedCatalogMap(Object.values(persistedCatalog));
  }
  const persistedRuntime = readPersistedRuntimeModelsMap();
  if (key in persistedRuntime) {
    delete persistedRuntime[key];
    writePersistedRuntimeModelsMap(Object.values(persistedRuntime));
  }
}

/** Test-only: clear in-memory Maps without wiping localStorage, to verify cold-restart persistence hydration. */
export function __resetScopedCatalogMemoryForTest(): void {
  scopedCatalogCache.clear();
  scopedRuntimeModelsCache.clear();
}

registerClearMemoryCacheHook(() => {
  clearScopedCatalogCache();
});

/** 比较两份目录快照的归一化内容是否一致，避免后台静默刷新无变化时触发多余重渲染。 */
export function catalogSnapshotsEqual(
  a: PaletteCatalogSnapshot | null | undefined,
  b: PaletteCatalogSnapshot | null | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const ma = paletteCatalogModels(a);
  const mb = paletteCatalogModels(b);
  if (ma.length !== mb.length) return false;
  for (let i = 0; i < ma.length; i += 1) {
    const ra = ma[i];
    const rb = mb[i];
    if (ra.key !== rb.key) return false;
    const va = variantChoices(ra.variants);
    const vb = variantChoices(rb.variants);
    if (va.kind !== vb.kind) return false;
    if (va.kind === 'list' && vb.kind === 'list') {
      if (va.options.length !== vb.options.length) return false;
      for (let j = 0; j < va.options.length; j += 1) {
        if (va.options[j] !== vb.options[j]) return false;
      }
    }
  }
  return true;
}

export interface PaletteCatalogBaseline {
  snapshot: PaletteCatalogSnapshot | null;
  note: string | null;
  loading: boolean;
  /** True when `reportedSnapshot` differs from `cachedCatalog` (or clears a stale peer note) and should be persisted back. */
  shouldPersist: boolean;
}

/**
 * #6225 — Resolve the initial/baseline OpenCode V2 model catalog for a node.
 *
 * Non-empty `reportedSnapshot` (`node.opencode_catalog`) ALWAYS takes precedence over a stale 24h
 * `cachedCatalog` so newly added providers (e.g. `alibaba-cn`) on unmanaged or daemon-degraded nodes
 * appear immediately and overwrite the stale cache. `cachedCatalog` is only used as a 0ms Frame-0
 * fallback when `reportedSnapshot` is empty.
 */
export function resolvePaletteCatalogBaseline(input: {
  cachedCatalog: ScopedCatalogCacheEntry | null | undefined;
  reportedSnapshot: PaletteCatalogSnapshot | null | undefined;
}): PaletteCatalogBaseline {
  const { cachedCatalog, reportedSnapshot } = input;
  if (reportedSnapshot && paletteCatalogModels(reportedSnapshot).length > 0) {
    const differsFromCache =
      !cachedCatalog
      || cachedCatalog.note !== null
      || !catalogSnapshotsEqual(cachedCatalog.snapshot, reportedSnapshot);
    return {
      snapshot: reportedSnapshot,
      note: null,
      loading: false,
      shouldPersist: differsFromCache,
    };
  }
  if (cachedCatalog && paletteCatalogModels(cachedCatalog.snapshot).length > 0) {
    return {
      snapshot: cachedCatalog.snapshot,
      note: cachedCatalog.note,
      loading: false,
      shouldPersist: false,
    };
  }
  return {
    snapshot: null,
    note: null,
    loading: true,
    shouldPersist: false,
  };
}

/**
 * #6225 — Resolve fallback catalog when daemon `read_opencode_catalog` is unavailable or fails.
 *
 * Prioritizes non-empty `reportedSnapshot` (writing back to cache on non-auth-loss errors and
 * clearing any stale peer note) before falling back to `cachedCatalog`.
 */
export function resolvePaletteCatalogFailureFallback(input: {
  cachedCatalog: ScopedCatalogCacheEntry | null | undefined;
  reportedSnapshot: PaletteCatalogSnapshot | null | undefined;
  authLoss: boolean;
}): { snapshot: PaletteCatalogSnapshot; note: string | null; shouldPersist: boolean } | null {
  const { cachedCatalog, reportedSnapshot, authLoss } = input;
  if (reportedSnapshot && paletteCatalogModels(reportedSnapshot).length > 0) {
    const shouldPersist =
      !authLoss
      && (
        !cachedCatalog
        || cachedCatalog.note !== null
        || !catalogSnapshotsEqual(cachedCatalog.snapshot, reportedSnapshot)
      );
    return {
      snapshot: reportedSnapshot,
      note: null,
      shouldPersist,
    };
  }
  if (!authLoss && cachedCatalog && paletteCatalogModels(cachedCatalog.snapshot).length > 0) {
    return {
      snapshot: cachedCatalog.snapshot,
      note: cachedCatalog.note,
      shouldPersist: false,
    };
  }
  return null;
}
