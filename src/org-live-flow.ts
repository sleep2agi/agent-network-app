/**
 * #6121 — 组织架构矩阵实时协作流与真实交付物模型（零 react-native 依赖）。
 *
 * 与 Hub PR #4169（#6119）`GET /api/org/live-flow` 精确对齐：
 * - 支持 `since` 游标增量与 `If-None-Match` ETag `304 Not Modified`（304 直接复用内存态零重绘）；
 * - 遇到老 Hub 0.9.3（404 / 501 / 非 JSON）自动记住并优雅降级为 `/api/status?light=1` + 限流 `/api/tasks?limit=40&skip_stats=1`；
 * - 硬上限：同屏活跃泡泡 ≤ 5（高频同向边折叠为 ×N 徽章）、同屏活跃交付物飘动 ≤ 6；绝不虚构假消息或假交付物。
 */
import { appFetch } from './app-fetch';
import type { HubConfig, HubTask } from './api';
import { buildStatusByAlias } from './org-showcase-model';

export const ORG_LIVE_FLOW_POLL_MS = 12_000;
export const ORG_LIVE_FLOW_WINDOW_MINUTES = 15;
export const ORG_LIVE_FLOW_LIMIT = 80;
export const ORG_LIVE_FLOW_LEGACY_TASK_LIMIT = 40;
export const ORG_LIVE_FLOW_MAX_BUBBLES = 5;
export const ORG_LIVE_FLOW_MAX_DELIVERABLES = 6;
export const ORG_LIVE_FLOW_PREVIEW_MAX = 90;

export type OrgLiveDeliverableKind = 'file' | 'pr' | 'requirement';

export interface OrgLiveDeliverable {
  source?: 'request' | 'reply';
  kind: OrgLiveDeliverableKind;
  label: string;
  name?: string;
  mime?: string;
  size?: number;
}

export interface OrgLiveFlowEvent {
  task_id: string;
  from_name: string;
  from_node_id: string | null;
  to_name: string;
  to_node_id: string | null;
  status: string;
  created_at: string;
  completed_at: string | null;
  message_preview: string;
  reply_preview: string;
  deliverables: OrgLiveDeliverable[];
}

export interface OrgLiveFlowEdge {
  from_name: string;
  to_name: string;
  count: number;
  replied_count: number;
  deliverable_count: number;
  reply_deliverable_count?: number;
  latest_task_id: string;
  latest_at: string;
  latest_preview: string;
  latest_status: string;
}

export interface OrgLiveFlowSnapshot {
  execution?: unknown;
  window_minutes: number;
  cursor: string | null;
  events: OrgLiveFlowEvent[];
  edges: OrgLiveFlowEdge[];
  etag: string | null;
  source: 'live-flow' | 'legacy-fallback';
}

export interface OrgVisibleBubble {
  edgeKey: string;
  fromName: string;
  toName: string;
  count: number;
  repliedCount: number;
  deliverableCount: number;
  latestTaskId: string;
  latestAt: string;
  preview: string;
  status: string;
}

export interface OrgFlyingDeliverable {
  id: string;
  taskId: string;
  /** 交付物起点：执行方（原任务的 to_name）。 */
  fromAlias: string;
  /** 交付物终点：发起方（原任务的 from_name）。 */
  toAlias: string;
  kind: OrgLiveDeliverableKind | 'reply';
  label: string;
  at: string;
}

export interface ParsedTaskAttachment {
  name: string;
  mime?: string;
  size?: number;
}

const unsupportedHubUrls = new Set<string>();

export function resetLiveFlowHubSupportForTest(): void {
  unsupportedHubUrls.clear();
}

export function shouldPollOrgLiveFlow(input: {
  mounted: boolean;
  pageVisible: boolean;
  windowFocused: boolean;
}): boolean {
  return input.mounted && input.pageVisible && input.windowFocused;
}

export function trimPreview(raw: unknown, maxChars: number = ORG_LIVE_FLOW_PREVIEW_MAX): string {
  if (typeof raw !== 'string') return '';
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  const chars = Array.from(collapsed);
  if (chars.length <= maxChars) return collapsed;
  return `${chars.slice(0, Math.max(1, maxChars - 1)).join('')}…`;
}

export function parseTaskAttachments(metaJson: string | null | undefined, key: 'attachments' | 'reply_attachments' = 'attachments'): ParsedTaskAttachment[] {
  if (typeof metaJson !== 'string' || !metaJson.trim()) return [];
  try {
    const parsed = JSON.parse(metaJson) as Record<string, unknown>;
    const rawList = Array.isArray(parsed?.[key]) ? parsed[key] : [];
    const out: ParsedTaskAttachment[] = [];
    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const name = typeof rec.name === 'string' && rec.name.trim()
        ? rec.name.trim()
        : (typeof rec.file_id === 'string' && rec.file_id.trim() ? rec.file_id.trim() : '');
      if (!name) continue;
      out.push({
        name,
        mime: typeof rec.mime === 'string' ? rec.mime.trim() || undefined : undefined,
        size: typeof rec.size === 'number' && Number.isFinite(rec.size) ? rec.size : undefined,
      });
    }
    return out;
  } catch {
    return [];
  }
}

const PR_REF_RE = /(?:PR\s*#|pull\/)(\d{1,6})\b/gi;
const REQ_REF_RE = /(?:需求卡\s*#|子卡\s*#|父卡\s*#|(?<![A-Za-z0-9/])#)(\d{3,6})\b/g;

/** 严格从真实已回复任务提取真实交付物（附件 / PR / 需求卡），绝不虚构。 */
export function extractRealDeliverables(
  task: Pick<HubTask, 'status' | 'result' | 'reply' | 'meta_json'>,
): OrgLiveDeliverable[] {
  if (task.status !== 'replied') return [];
  const out: OrgLiveDeliverable[] = [];
  const seen = new Set<string>();
  const push = (item: OrgLiveDeliverable) => {
    const key = `${item.kind}:${item.label}`;
    if (seen.has(key) || out.length >= 4) return;
    seen.add(key);
    out.push(item);
  };

  for (const source of ['reply', 'request'] as const) {
    const key = source === 'reply' ? 'reply_attachments' : 'attachments';
    for (const att of parseTaskAttachments(task.meta_json, key)) {
      push({ kind: 'file', source, label: att.name, name: att.name, mime: att.mime, size: att.size });
    }
  }

  const replyText = String(task.result ?? task.reply ?? '');
  if (replyText) {
    const prNums = new Set<string>();
    for (const m of replyText.matchAll(PR_REF_RE)) {
      const num = m[1];
      if (!num) continue;
      prNums.add(num);
      push({ kind: 'pr', label: `PR #${num}` });
    }
    for (const m of replyText.matchAll(REQ_REF_RE)) {
      const num = m[1];
      if (!num || prNums.has(num)) continue;
      push({ kind: 'requirement', label: `#${num}` });
    }
  }
  return out;
}

function eventTimeMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const norm = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(iso) ? `${iso.replace(' ', 'T')}Z` : iso;
  const ms = Date.parse(norm);
  return Number.isFinite(ms) ? ms : 0;
}

function aggregateEdgesFromEvents(events: readonly OrgLiveFlowEvent[]): OrgLiveFlowEdge[] {
  const byDir = new Map<string, OrgLiveFlowEdge>();
  for (const ev of events) {
    if (!ev.from_name || !ev.to_name || ev.from_name === ev.to_name) continue;
    const key = `${ev.from_name}\0${ev.to_name}`;
    const evAt = ev.completed_at || ev.created_at;
    const evPreview = ev.message_preview || ev.reply_preview;
    const prev = byDir.get(key);
    if (!prev) {
      byDir.set(key, {
        from_name: ev.from_name,
        to_name: ev.to_name,
        count: 1,
        replied_count: ev.status === 'replied' ? 1 : 0,
        deliverable_count: ev.deliverables.length,
        latest_task_id: ev.task_id,
        latest_at: evAt,
        latest_preview: evPreview,
        latest_status: ev.status,
      });
    } else {
      prev.count += 1;
      if (ev.status === 'replied') prev.replied_count += 1;
      prev.deliverable_count += ev.deliverables.length;
      if (eventTimeMs(evAt) >= eventTimeMs(prev.latest_at)) {
        prev.latest_task_id = ev.task_id;
        prev.latest_at = evAt;
        prev.latest_preview = evPreview || prev.latest_preview;
        prev.latest_status = ev.status;
      }
    }
  }
  return [...byDir.values()].sort((a, b) => eventTimeMs(b.latest_at) - eventTimeMs(a.latest_at));
}

export function buildLegacyLiveFlowFromTasks(
  tasks: readonly HubTask[],
  windowMinutes: number = ORG_LIVE_FLOW_WINDOW_MINUTES,
  nowMs: number = Date.now(),
): OrgLiveFlowSnapshot {
  const cutoffMs = nowMs - windowMinutes * 60_000;
  const events: OrgLiveFlowEvent[] = [];
  for (const task of tasks) {
    const taskId = typeof task.task_id === 'string' ? task.task_id.trim() : '';
    const fromName = typeof task.from_name === 'string' ? task.from_name.trim() : '';
    const toName = typeof task.to_name === 'string' ? task.to_name.trim() : '';
    if (!taskId || !fromName || !toName || fromName === toName) continue;
    if (fromName.toLowerCase() === 'scheduler') continue;
    const createdAt = task.created_at ?? '';
    const completedAt = task.completed_at ?? null;
    const ts = Math.max(eventTimeMs(createdAt), eventTimeMs(completedAt));
    if (ts > 0 && ts < cutoffMs) continue;
    const status = String(task.status ?? 'pending');
    events.push({
      task_id: taskId,
      from_name: fromName,
      from_node_id: task.from_node_id ?? null,
      to_name: toName,
      to_node_id: task.to_node_id ?? null,
      status,
      created_at: createdAt || new Date(nowMs).toISOString(),
      completed_at: completedAt,
      message_preview: trimPreview(task.content),
      reply_preview: trimPreview(task.result ?? task.reply),
      deliverables: extractRealDeliverables(task),
    });
  }
  events.sort((a, b) => eventTimeMs(b.completed_at || b.created_at) - eventTimeMs(a.completed_at || a.created_at));
  return {
    window_minutes: windowMinutes,
    cursor: events[0]?.task_id ?? null,
    events,
    edges: aggregateEdgesFromEvents(events),
    etag: null,
    source: 'legacy-fallback',
  };
}

function normalizeDeliverable(raw: unknown): OrgLiveDeliverable | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const kind = rec.kind === 'file' || rec.kind === 'pr' || rec.kind === 'requirement' ? rec.kind : null;
  const label = typeof rec.label === 'string' && rec.label.trim() ? trimPreview(rec.label, 60) : '';
  if (!kind || !label) return null;
  return {
    kind,
    label,
    source: rec.source === 'reply' || rec.source === 'request' ? rec.source : undefined,
    name: typeof rec.name === 'string' ? rec.name.trim() || undefined : undefined,
    mime: typeof rec.mime === 'string' ? rec.mime.trim() || undefined : undefined,
    size: typeof rec.size === 'number' && Number.isFinite(rec.size) ? rec.size : undefined,
  };
}

function normalizeEvent(raw: unknown): OrgLiveFlowEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const taskId = typeof rec.task_id === 'string' ? rec.task_id.trim() : '';
  const fromName = typeof rec.from_name === 'string' ? rec.from_name.trim() : '';
  const toName = typeof rec.to_name === 'string' ? rec.to_name.trim() : '';
  if (!taskId || !fromName || !toName) return null;
  const deliverables = Array.isArray(rec.deliverables)
    ? rec.deliverables.map(normalizeDeliverable).filter((d): d is OrgLiveDeliverable => d !== null)
    : [];
  return {
    task_id: taskId,
    from_name: fromName,
    from_node_id: typeof rec.from_node_id === 'string' ? rec.from_node_id : null,
    to_name: toName,
    to_node_id: typeof rec.to_node_id === 'string' ? rec.to_node_id : null,
    status: typeof rec.status === 'string' ? rec.status : 'pending',
    created_at: typeof rec.created_at === 'string' ? rec.created_at : '',
    completed_at: typeof rec.completed_at === 'string' ? rec.completed_at : null,
    message_preview: trimPreview(rec.message_preview),
    reply_preview: trimPreview(rec.reply_preview),
    deliverables,
  };
}

function normalizeEdge(raw: unknown): OrgLiveFlowEdge | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const fromName = typeof rec.from_name === 'string' ? rec.from_name.trim() : '';
  const toName = typeof rec.to_name === 'string' ? rec.to_name.trim() : '';
  const latestTaskId = typeof rec.latest_task_id === 'string' ? rec.latest_task_id.trim() : '';
  if (!fromName || !toName || !latestTaskId) return null;
  return {
    from_name: fromName,
    to_name: toName,
    count: typeof rec.count === 'number' && Number.isFinite(rec.count) && rec.count > 0 ? rec.count : 1,
    replied_count: typeof rec.replied_count === 'number' && Number.isFinite(rec.replied_count) ? rec.replied_count : 0,
    deliverable_count: typeof rec.deliverable_count === 'number' && Number.isFinite(rec.deliverable_count) ? rec.deliverable_count : 0,
    reply_deliverable_count: typeof rec.reply_deliverable_count === 'number' && Number.isFinite(rec.reply_deliverable_count)
      ? rec.reply_deliverable_count : undefined,
    latest_task_id: latestTaskId,
    latest_at: typeof rec.latest_at === 'string' ? rec.latest_at : '',
    latest_preview: trimPreview(rec.latest_preview),
    latest_status: typeof rec.latest_status === 'string' ? rec.latest_status : 'pending',
  };
}

function mergeIncrementalEvents(
  prev: OrgLiveFlowSnapshot | null,
  incoming: OrgLiveFlowSnapshot,
): OrgLiveFlowSnapshot {
  if (!prev || prev.source !== 'live-flow') return incoming;
  const byId = new Map<string, OrgLiveFlowEvent>();
  for (const ev of prev.events) byId.set(ev.task_id, ev);
  for (const ev of incoming.events) byId.set(ev.task_id, ev);
  const mergedEvents = [...byId.values()]
    .sort((a, b) => eventTimeMs(b.completed_at || b.created_at) - eventTimeMs(a.completed_at || a.created_at))
    .slice(0, ORG_LIVE_FLOW_LIMIT);
  const edges = incoming.edges.length ? incoming.edges : aggregateEdgesFromEvents(mergedEvents);
  return {
    window_minutes: incoming.window_minutes,
    cursor: incoming.cursor ?? prev.cursor,
    events: mergedEvents,
    edges,
    etag: incoming.etag ?? prev.etag,
    execution: incoming.execution,
    source: 'live-flow',
  };
}

// A live-flow cursor tracks messages, so even a 304 can coincide with people going online.
export async function fetchOrgPresence(
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  opts: { signal?: AbortSignal; fetchImpl?: typeof appFetch } = {},
): Promise<Map<string, string> | undefined> {
  const base = cfg.serverUrl.trim().replace(/\/+$/, '');
  const scope = cfg.networkId ? `&network_id=${encodeURIComponent(cfg.networkId)}` : '';
  const response = await (opts.fetchImpl ?? appFetch)(`${base}/api/status?light=1${scope}`, {
    method: 'GET', signal: opts.signal,
    headers: { Authorization: `Bearer ${cfg.token}`, Accept: 'application/json' },
  }).catch(() => null);
  if (!response?.ok || opts.signal?.aborted) return;
  const body = await response.json().catch(() => null) as { sessions?: Array<{ alias?: string; status?: string }> } | null;
  if (Array.isArray(body?.sessions)) return buildStatusByAlias(body.sessions);
}

export async function fetchOrgLiveFlow(
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  opts: {
    prev?: OrgLiveFlowSnapshot | null;
    includeExecution?: boolean;
    signal?: AbortSignal;
    fetchImpl?: typeof appFetch;
    nowMs?: number;
  } = {},
): Promise<
  | { kind: 'not_modified' }
  | { kind: 'ok'; snapshot: OrgLiveFlowSnapshot; statusByAlias?: Map<string, string> }
> {
  const doFetch = opts.fetchImpl ?? appFetch;
  const base = cfg.serverUrl.trim().replace(/\/+$/, '');
  const authHeaders: Record<string, string> = {
    Authorization: `Bearer ${cfg.token}`,
    Accept: 'application/json',
  };

  if (!unsupportedHubUrls.has(base)) {
    const q = new URLSearchParams({
      window_minutes: String(ORG_LIVE_FLOW_WINDOW_MINUTES),
      limit: String(ORG_LIVE_FLOW_LIMIT),
      include_scheduled: '0',
    });
    if (cfg.networkId) q.set('network_id', cfg.networkId);
    if (opts.includeExecution && cfg.networkId) q.set('include_execution', '1');
    if (opts.prev?.source === 'live-flow' && opts.prev.cursor) q.set('since', opts.prev.cursor);
    const headers: Record<string, string> = { ...authHeaders };
    if (opts.prev?.source === 'live-flow' && opts.prev.etag) {
      headers['If-None-Match'] = opts.prev.etag;
    }
    const res = await doFetch(`${base}/api/org/live-flow?${q}`, {
      method: 'GET',
      headers,
      signal: opts.signal,
    });
    if (res.status === 304) return { kind: 'not_modified' };
    if (res.status === 404 || res.status === 501) {
      unsupportedHubUrls.add(base);
    } else if (res.ok) {
      const text = await res.text();
      let parsed: Record<string, unknown> | null = null;
      try {
        const raw = JSON.parse(text);
        if (raw && typeof raw === 'object') parsed = raw as Record<string, unknown>;
      } catch {
        unsupportedHubUrls.add(base);
      }
      if (parsed && parsed.ok === true) {
        const events = Array.isArray(parsed.events)
          ? parsed.events.map(normalizeEvent).filter((e): e is OrgLiveFlowEvent => e !== null)
          : [];
        const edges = Array.isArray(parsed.edges)
          ? parsed.edges.map(normalizeEdge).filter((e): e is OrgLiveFlowEdge => e !== null)
          : aggregateEdgesFromEvents(events);
        const incoming: OrgLiveFlowSnapshot = {
          window_minutes: typeof parsed.window_minutes === 'number' ? parsed.window_minutes : ORG_LIVE_FLOW_WINDOW_MINUTES,
          cursor: typeof parsed.cursor === 'string' && parsed.cursor.trim() ? parsed.cursor.trim() : null,
          events,
          edges,
          etag: res.headers.get('etag') ?? null,
          execution: parsed.execution,
          source: 'live-flow',
        };
        const merged = opts.prev?.source === 'live-flow' && opts.prev.cursor
          ? mergeIncrementalEvents(opts.prev, incoming)
          : incoming;
        return { kind: 'ok', snapshot: merged };
      }
      if (parsed !== null) unsupportedHubUrls.add(base);
    }
  }

  // 老 Hub（0.9.3）优雅降级：轻量 /api/status?light=1 + 限流 /api/tasks?limit=40&skip_stats=1
  const tasksQ = new URLSearchParams({
    limit: String(ORG_LIVE_FLOW_LEGACY_TASK_LIMIT),
    skip_stats: '1',
  });
  if (cfg.networkId) tasksQ.set('network_id', cfg.networkId);

  const [statusByAlias, tasksRes] = await Promise.all([
    fetchOrgPresence(cfg, opts),
    doFetch(`${base}/api/tasks?${tasksQ}`, { method: 'GET', headers: authHeaders, signal: opts.signal }).catch(() => null),
  ]);

  let tasks: HubTask[] | undefined;
  if (tasksRes?.ok) {
    const body = await tasksRes.json().catch(() => null) as { tasks?: HubTask[] } | null;
    if (Array.isArray(body?.tasks)) tasks = body.tasks;
  }

  // Preserve the last good frame when *both* compatibility reads failed.
  // Valid empty arrays still represent an idle Hub.
  if (!statusByAlias && !tasks) throw new Error('org_live_flow_unavailable');
  return {
    kind: 'ok',
    snapshot: buildLegacyLiveFlowFromTasks(tasks ?? [], ORG_LIVE_FLOW_WINDOW_MINUTES, opts.nowMs ?? Date.now()),
    statusByAlias,
  };
}

/** 选出同屏活跃消息泡泡（高频同向边已折叠，硬上限 ≤ 5）。 */
export function selectVisibleBubbles(
  snapshot: OrgLiveFlowSnapshot | null | undefined,
  opts: { allowedAliases?: ReadonlySet<string> | null; maxBubbles?: number } = {},
): OrgVisibleBubble[] {
  if (!snapshot) return [];
  const cap = Math.min(opts.maxBubbles ?? ORG_LIVE_FLOW_MAX_BUBBLES, ORG_LIVE_FLOW_MAX_BUBBLES);
  const allowed = opts.allowedAliases ?? null;
  const sourceEdges = snapshot.edges.length ? snapshot.edges : aggregateEdgesFromEvents(snapshot.events);
  const out: OrgVisibleBubble[] = [];
  for (const edge of sourceEdges) {
    if (allowed && !allowed.has(edge.from_name) && !allowed.has(edge.to_name)) continue;
    out.push({
      edgeKey: `${edge.from_name}->${edge.to_name}`,
      fromName: edge.from_name,
      toName: edge.to_name,
      count: edge.count,
      repliedCount: edge.replied_count,
      deliverableCount: edge.deliverable_count,
      latestTaskId: edge.latest_task_id,
      latestAt: edge.latest_at,
      preview: edge.latest_preview,
      status: edge.latest_status,
    });
    if (out.length >= cap) break;
  }
  return out;
}

/** 选出同屏活跃真实交付物飘动胶囊（仅 replied + 真实交付物/实质回复，方向：执行方 → 发起方，硬上限 ≤ 6）。 */
export function selectFlyingDeliverables(
  snapshot: OrgLiveFlowSnapshot | null | undefined,
  opts: { allowedAliases?: ReadonlySet<string> | null; maxDeliverables?: number } = {},
): OrgFlyingDeliverable[] {
  if (!snapshot) return [];
  const cap = Math.min(opts.maxDeliverables ?? ORG_LIVE_FLOW_MAX_DELIVERABLES, ORG_LIVE_FLOW_MAX_DELIVERABLES);
  const allowed = opts.allowedAliases ?? null;
  const out: OrgFlyingDeliverable[] = [];
  for (const ev of snapshot.events) {
    if (ev.status !== 'replied') continue;
    if (ev.from_name === ev.to_name) continue;
    if (allowed && !allowed.has(ev.from_name) && !allowed.has(ev.to_name)) continue;
    const at = ev.completed_at || ev.created_at;
    if (ev.deliverables.length > 0) {
      const top = ev.deliverables[0];
      out.push({
        id: `${ev.task_id}:${top.kind}:${top.label}`,
        taskId: ev.task_id,
        fromAlias: ev.to_name,
        toAlias: ev.from_name,
        kind: top.kind,
        label: top.label,
        at,
      });
    } else if (ev.reply_preview.length >= 4) {
      out.push({
        id: `${ev.task_id}:reply`,
        taskId: ev.task_id,
        fromAlias: ev.to_name,
        toAlias: ev.from_name,
        kind: 'reply',
        label: trimPreview(ev.reply_preview, 36),
        at,
      });
    }
    if (out.length >= cap) break;
  }
  return out;
}
