// #6331 + #6349 (parent #6289) — Pure real-time data models for StudioScreen:
//  - Lower 2x5 pure project board filtering, bidirectional canvas owner resolution, honest test summary
//  - Right 448px Live HUD (8h activity pulse auto-peak, live handoff stream, dual-screen live sync)
//  - Employee Inspector Drawer aggregation (consuming canvas selectedMemberId)
//  - Safe sandboxed Live Screen Preview URL & strict revisions[] commit validation
//  - Pure-live & no-replay/no-demo copy redline guards
// Zero react-native imports for direct deterministic Bun unit tests.
import type { OrgLiveFlowEvent } from './org-live-flow';
import { hubHandoff } from './studio-flow-direction';
import { studioOwnerLookup } from './studio-owner';
import { stripDuplicateAliasPrefix } from './agent-row-model';
import { plainTextForNotification } from './notify-text';
import type { StudioCanvasNode, StudioLegionActionKind, StudioSankeyLink, StudioTopologyLayout } from './studio-canvas-model';
import type {
  StudioExternalAdapterStatus,
  StudioExternalPageRef,
  StudioExternalEvent,
  StudioExternalSnapshot,
  StudioHourlyBucket,
  StudioMember,
  StudioRequirementItem,
} from './studio-model';

export type StudioBoardFilter = 'all' | 'p0' | 'active' | 'doing' | 'done';

export interface StudioBoardFilterCounts {
  all: number;
  p0: number;
  active: number;
  doing: number;
  done: number;
}

export interface StudioBoardCardTarget {
  cardId: string;
  ownerNodeId: string | null;
  groupId: string | null;
}

export type StudioHonestTestSummary =
  | { kind: 'passed'; count: number }
  | { kind: 'files_only'; count: number }
  | null;

export interface StudioPulseSummary {
  buckets: StudioHourlyBucket[];
  maxCount: number;
  peakHours: string[];
  totalEvents: number;
}

export const FLOW_LABELS = {
  task: 'studio.flowTask', seen: 'studio.flowSeen', reply: 'studio.flowReply',
  delivery: 'studio.flowDelivery', failed: 'studio.flowFailed', other: 'studio.flowOther',
} as const;

export type HandoffPhase = 'task' | 'seen' | 'reply' | 'delivery' | 'failed' | 'other';

export function handoffPhase(status: string, artifact: boolean, externalType = ''): HandoffPhase {
  const label = (status + ' ' + externalType).toLowerCase();
  if (/fail|fault|error|timeout|withdraw|cancel|replaced|expired|reject/.test(label)) return 'failed';
  if (artifact) return 'delivery';
  if (/replied|completed|done|merge/.test(label)) return 'reply';
  if (/delivered|\back\b|acked|running|working|accepted|in_progress|executing/.test(label)) return 'seen';
  if (/created|pending|sent|queued|dispatch|assigned/.test(label)) return 'task';
  return 'other';
}

// Hub can end a preview inside a Markdown span. Keep other speakers' names.
function handoffPreview(raw: string, speaker: string) {
  const plain = plainTextForNotification(raw, 600);
  return stripDuplicateAliasPrefix(plain, speaker).replace(/(^|\s)\*\*(?=\S)/g, '$1');
}

// The overview, activity rail and pair detail must describe the same result.
// A failure can have a diagnostic in reply_preview without being a delivery.
export function handoffCopy(ev: OrgLiveFlowEvent, flow: ReturnType<typeof hubHandoff>) {
  const phase = handoffPhase(ev.status, flow.returned && Boolean(flow.result));
  const instruction = handoffPreview(ev.message_preview, ev.from_name);
  const result = handoffPreview(ev.reply_preview, ev.to_name)
    || (flow.returned ? flow.result?.label?.trim() : '');
  return {
    phase,
    preview: result || instruction,
    request: result && result !== instruction ? instruction : '',
  };
}

export interface StudioHandoffEntry {
  id: string;
  sourceId?: string;
  phase: HandoffPhase;
  targetId?: string;
  fromLabel: string;
  toLabel: string;
  action: StudioLegionActionKind;
  summary: string;
  timeLabel: string;
  rawAt: string;
  pageHint?: string;
  commitHint?: string;
}

export const STUDIO_FEED_MAX_VISIBLE = 40;
export const STUDIO_FEED_MAX_PREVIEW = 30;

export interface StudioRightRailFeedSizingInput {
  railHeight: number;
  basePreviewSize: number;
  visibleWorkingCount: number;
  roomy: boolean;
  hasQuickPeers?: boolean;
  hasPeers?: boolean;
  degraded?: boolean;
}

/**
 * Compute how many recent collaboration rows should render by default in the
 * right rail so tall 1080p / 2K / 4K monitors fill naturally to the bottom
 * instead of leaving a dark void below 3-4 clipped rows.
 */
export function studioRightRailPreviewLimit(input: StudioRightRailFeedSizingInput): number {
  const floor = Math.max(3, Math.floor(input.basePreviewSize || 3));
  if (!Number.isFinite(input.railHeight) || input.railHeight <= 0) return floor;
  const ledgerHeight = 96 + (input.degraded ? 24 : 0);
  const quickPeersHeight = input.hasQuickPeers ? 52 : 0;
  const peersHeight = input.hasPeers ? 120 : 0;
  const workingRowHeight = input.roomy ? 62 : 56;
  const workingHeight = input.visibleWorkingCount > 0
    ? 66 + input.visibleWorkingCount * workingRowHeight
    : 0;
  const streamHeaderAndPad = 84;
  const rowHeight = input.roomy ? 64 : 58;
  const available = input.railHeight - ledgerHeight - quickPeersHeight - workingHeight - peersHeight - streamHeaderAndPad;
  if (available <= 0) return floor;
  const fit = Math.ceil(available / rowHeight);
  return Math.min(STUDIO_FEED_MAX_PREVIEW, Math.max(floor, fit));
}

/** Keep adjacent, indistinguishable receipts together only in the short preview.
 * The full feed, timestamps, action counts and animation source remain untouched. */
export function studioHandoffPreview<T extends StudioHandoffEntry>(events: readonly T[], limit = 3) {
  const cap = Math.max(1, Math.floor(limit));
  const groups: Array<{ event: T; count: number }> = [];
  for (const event of events) {
    const last = groups[groups.length - 1];
    const prev = last?.event;
    if (prev && event.sourceId && event.targetId &&
        prev.sourceId === event.sourceId && prev.targetId === event.targetId &&
        prev.phase === event.phase && prev.summary === event.summary &&
        prev.phase !== 'failed' && prev.phase !== 'delivery') {
      const delta = Date.parse(prev.rawAt) - Date.parse(event.rawAt);
      if (delta >= 0 && delta <= 5 * 60_000) {
        last.count++;
        continue;
      }
    }
    if (groups.length === cap) break;
    groups.push({ event, count: 1 });
  }
  return groups;
}

export interface StudioInspectorCollaborator {
  nodeId: string;
  displayName: string;
  code: string;
  weight: number;
  direction: 'upstream' | 'downstream';
}

export interface StudioInspectorRecord extends StudioHandoffEntry {
  source: 'hub' | 'external';
  peerLabel: string;
}

export interface StudioEmployeeInspectorData {
  node: StudioCanvasNode;
  groupName: string | null;
  ownedTasks: StudioRequirementItem[];
  upstream: StudioInspectorCollaborator[];
  downstream: StudioInspectorCollaborator[];
  records: StudioInspectorRecord[];
}

export interface StudioActiveScreenTarget {
  page: StudioExternalPageRef;
  commit: string | null;
  triggeredByEvent: boolean;
}

export function isP0Priority(priority?: string | null): boolean {
  if (!priority) return false;
  return /^(p0|urgent|critical|high)$/i.test(priority.trim());
}

export function computeBoardFilterCounts(items: readonly StudioRequirementItem[]): StudioBoardFilterCounts {
  let p0 = 0;
  let active = 0;
  let doing = 0;
  let done = 0;
  for (const item of items) {
    if (isP0Priority(item.priority)) p0 += 1;
    if (item.column === 'doing') doing += 1;
    if (item.column === 'done') done += 1;
    else active += 1;
  }
  return { all: items.length, p0, active, doing, done };
}

/** Filter items for the 2x5 pure project board (capped at 10 cards), with optional top-bar query. */
export function filterStudioBoardItems(
  items: readonly StudioRequirementItem[],
  filter: StudioBoardFilter,
  limit = 10,
  searchQuery = '',
): StudioRequirementItem[] {
  const q = searchQuery.trim().toLowerCase();
  const filtered = items.filter(item => {
    if (filter === 'p0' && !isP0Priority(item.priority)) return false;
    if (filter === 'active' && item.column === 'done') return false;
    if (filter === 'doing' && item.column !== 'doing') return false;
    if (filter === 'done' && item.column !== 'done') return false;
    if (q) {
      const hay = `${item.code ?? ''} ${item.seq ? `#${item.seq}` : ''} ${item.title} ${item.ownerLabel} ${item.groupName ?? ''} ${item.evidence ?? ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  return filtered.slice(0, Math.max(1, limit));
}

/**
 * Resolve the upper topology canvas owner node & specialist group for a clicked project card
 * so the canvas can reverse-highlight the responsible employee, their group, and connected links.
 */
export function resolveBoardCardTarget(
  item: StudioRequirementItem | null,
  topology: StudioTopologyLayout,
): StudioBoardCardTarget | null {
  if (!item) return null;
  const matchedNode = studioOwnerLookup(topology.allNodes)(item);

  let groupId = matchedNode?.groupId ?? null;
  if (!groupId && item.groupName) {
    const gNorm = item.groupName.trim().toLowerCase();
    const matchedGroup = topology.groups.find(g => g.name.toLowerCase() === gNorm || g.id.toLowerCase() === gNorm);
    groupId = matchedGroup?.id ?? null;
  }

  return {
    cardId: item.id,
    ownerNodeId: matchedNode?.nodeId ?? null,
    groupId,
  };
}

/** Resolve first matching canvas node for the topbar live search input. */
export function resolveTopSearchNodeId(
  query: string,
  topology: StudioTopologyLayout,
): string | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const found = topology.allNodes.find(n =>
    n.displayName.toLowerCase().includes(q)
    || n.alias.toLowerCase().includes(q)
    || n.code.toLowerCase().includes(q)
    || (n.member.role ?? '').toLowerCase().includes(q),
  );
  return found?.nodeId ?? null;
}

/**
 * Honest test suite reporting:
 *  - `dev_ledger.files.tests` ONLY reports stored test suite/file count ("测试套件 N 份").
 *  - ONLY when live telemetry explicitly carries a pass confirmation event/field may we
 *    report tests as passed ("测试通过"). Never equate test file count with "all green".
 */
export function formatHonestTestSummary(
  externalSnapshot?: StudioExternalSnapshot | null,
): StudioHonestTestSummary {
  if (!externalSnapshot) return null;
  if (externalSnapshot.testsPassedConfirmed === true) {
    const count = externalSnapshot.testsPassedCount ?? externalSnapshot.testFileCount ?? 0;
    if (count > 0) return { kind: 'passed', count };
  }
  const files = externalSnapshot.testFileCount ?? externalSnapshot.fileBreakdown?.tests;
  if (typeof files === 'number' && Number.isFinite(files) && files > 0) {
    return { kind: 'files_only', count: Math.round(files) };
  }
  return null;
}

const NAIVE_UTC_RE = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}(?:\.\d+)?))?$/;
const EXPLICIT_OFFSET_RE = /([+-])(\d{2}):?(\d{2})$/;

/**
 * Parse timestamps consistently across CommHub SQLite UTC strings (e.g. `2026-12-15 22:53:12`
 * with no timezone suffix) and ISO-8601 strings with explicit `Z` or `±HH:MM` offsets.
 */
export function parseStudioTimestampMs(raw?: string | null): number {
  if (!raw) return NaN;
  const trimmed = raw.trim();
  if (!trimmed) return NaN;
  const naive = trimmed.match(NAIVE_UTC_RE);
  if (naive) {
    const [, datePart, hmPart, secPart] = naive;
    return Date.parse(`${datePart}T${hmPart}:${secPart ?? '00'}Z`);
  }
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(trimmed)
    ? trimmed.replace(' ', 'T')
    : trimmed;
  return Date.parse(normalized);
}

/** The Hub feed is a short, capped window of task records, not an hourly history.
 * Use one sample per task, at its latest event, in right-closed 60s buckets. */
export function studioMinuteActivity(
  events: readonly OrgLiveFlowEvent[], minutes: number, nowMs: number,
  teamEvents: readonly StudioExternalEvent[] = [],
) {
  const counts: number[] = Array(minutes).fill(0);
  function add(at?: string) {
    const age = nowMs - parseStudioTimestampMs(at);
    if (age >= 0 && age < minutes * 60_000) counts[minutes - 1 - Math.floor(age / 60_000)]++;
  }
  for (const event of events) add(event.completed_at || event.created_at);
  for (const event of teamEvents) add(event.at);
  return { counts, peak: Math.max(0, ...counts), total: counts.reduce((sum, count) => sum + count, 0) };
}

function parseExplicitTzOffsetMinutes(raw?: string | null): number | null {
  if (!raw) return null;
  const m = raw.trim().match(EXPLICIT_OFFSET_RE);
  if (!m) return null;
  const sign = m[1] === '-' ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3]));
}

function resolveDisplayOffsetMinutes(
  raw: string | null | undefined,
  ms: number,
  tzOffsetMinutes?: number,
): number {
  const explicit = parseExplicitTzOffsetMinutes(raw);
  if (explicit !== null) return explicit;
  if (typeof tzOffsetMinutes === 'number' && Number.isFinite(tzOffsetMinutes)) return tzOffsetMinutes;
  return -new Date(ms).getTimezoneOffset();
}

function formatHourBucket(tsMs: number, offsetMinutes: number): string {
  const shifted = new Date(tsMs + offsetMinutes * 60_000);
  return String(shifted.getUTCHours()).padStart(2, '0');
}

export function formatShortTime(rawAt?: string | null, tzOffsetMinutes?: number): string {
  if (!rawAt) return '';
  const ms = parseStudioTimestampMs(rawAt);
  if (Number.isFinite(ms)) {
    const offsetMin = resolveDisplayOffsetMinutes(rawAt, ms, tzOffsetMinutes);
    const shifted = new Date(ms + offsetMin * 60_000);
    return `${String(shifted.getUTCHours()).padStart(2, '0')}:${String(shifted.getUTCMinutes()).padStart(2, '0')}`;
  }
  const m = rawAt.match(/(\d{2}:\d{2})/);
  return m ? m[1] : '';
}

/**
 * Build dynamic 8-hour collaboration pulse bar chart data and automatically
 * flag the highest non-zero bucket(s) as peak. Zero hardcoded numbers.
 */
export function buildStudioHourlyPulse(input: {
  liveFlowEvents: readonly OrgLiveFlowEvent[];
  externalSnapshot?: StudioExternalSnapshot | null;
  nowMs?: number;
  tzOffsetMinutes?: number;
}): StudioPulseSummary {
  const extPulse = input.externalSnapshot?.hourlyPulse;
  let buckets: StudioHourlyBucket[];

  if (extPulse && extPulse.length > 0) {
    buckets = extPulse.slice(-8).map(b => ({ hour: b.hour, count: Math.max(0, Math.round(b.count)) }));
  } else {
    const now = input.nowMs ?? Date.now();
    const hourMs = 3_600_000;
    const offsetMin = typeof input.tzOffsetMinutes === 'number' && Number.isFinite(input.tzOffsetMinutes)
      ? input.tzOffsetMinutes
      : -new Date(now).getTimezoneOffset();
    const offsetMs = offsetMin * 60_000;
    const baseHourShifted = Math.floor((now + offsetMs) / hourMs) * hourMs;
    const baseHourUtc = baseHourShifted - offsetMs;
    const windowStartUtc = baseHourUtc - 7 * hourMs;
    const windowEndUtc = baseHourUtc + hourMs;

    const slots = new Map<string, number>();
    const order: string[] = [];
    for (let i = 7; i >= 0; i--) {
      const label = formatHourBucket(baseHourUtc - i * hourMs, offsetMin);
      order.push(label);
      slots.set(label, 0);
    }

    const timestamps: string[] = [];
    for (const ev of input.externalSnapshot?.events ?? []) {
      if (ev.at) timestamps.push(ev.at);
    }
    for (const ev of input.liveFlowEvents) {
      if (ev.completed_at || ev.created_at) timestamps.push(ev.completed_at || ev.created_at);
    }

    for (const raw of timestamps) {
      const ms = parseStudioTimestampMs(raw);
      if (!Number.isFinite(ms)) continue;
      if (ms < windowStartUtc || ms >= windowEndUtc) continue;
      const label = formatHourBucket(ms, offsetMin);
      if (slots.has(label)) {
        slots.set(label, (slots.get(label) ?? 0) + 1);
      }
    }

    buckets = order.map(hour => ({ hour, count: slots.get(hour) ?? 0 }));
  }

  const maxCount = buckets.reduce((m, b) => Math.max(m, b.count), 0);
  const peakHours: string[] = [];
  const tagged = buckets.map(b => {
    const isPeak = maxCount > 0 && b.count === maxCount;
    if (isPeak) peakHours.push(b.hour);
    return { ...b, isPeak };
  });

  const totalEvents = tagged.reduce((sum, b) => sum + b.count, 0);
  return { buckets: tagged, maxCount, peakHours, totalEvents };
}

function classifyFeedAction(rawType: string, rawStatus?: string, hasArtifact?: boolean): StudioLegionActionKind {
  const t = `${rawType} ${rawStatus ?? ''}`.toLowerCase();
  if (/git\.merge|\bmerge\b|\bmerged\b|replied|completed|done/.test(t)) return 'merge';
  if (/git\.push|push_branch|\bpush\b|branch|\bpr\b/.test(t) || hasArtifact) return 'push_branch';
  if (/\back\b|acked|working|running|in_progress|executing|accepted/.test(t)) return 'ack';
  return 'dispatch';
}

// Resolve aliases and IDs to the same people shown on the canvas. A name
// shared by several people isn't enough to open a particular inspector.
function participantLookup(members: readonly StudioMember[] = []) {
  const ids = new Map(members.map(m => [m.nodeId, m]));
  const names = new Map<string, StudioMember | null>();
  for (const m of members) {
    for (const raw of [m.alias, m.displayName]) {
      const name = raw.trim().toLowerCase();
      if (name) names.set(name, names.has(name) && names.get(name) !== m ? null : m);
    }
  }
  return (ref?: string) => ref ? ids.get(ref) ?? names.get(ref.trim().toLowerCase()) : undefined;
}

/** Build chronological real-time cross-group handoff / collaboration feed from live telemetry. */
export function buildStudioHandoffFeed(input: {
  liveFlowEvents: readonly OrgLiveFlowEvent[];
  externalSnapshot?: StudioExternalSnapshot | null;
  limit?: number;
  tzOffsetMinutes?: number;
}): StudioHandoffEntry[] {
  const limit = input.limit ?? 12;
  const out: StudioHandoffEntry[] = [];
  const participant = participantLookup(input.externalSnapshot?.members);

  for (const ev of input.externalSnapshot?.events ?? []) {
    const recipient = participant(ev.to);
    const action = classifyFeedAction(ev.type, ev.status, Boolean(ev.artifact));
    const summary = ev.label || ev.artifact || ev.type;
    out.push({
      id: `ext-${ev.id}`,
      sourceId: participant(ev.from)?.nodeId,
      phase: handoffPhase(ev.status ?? '', Boolean(ev.artifact || ev.commit), ev.type),
      targetId: recipient?.nodeId,
      fromLabel: participant(ev.from)?.displayName || ev.from || 'hub',
      toLabel: recipient?.displayName || ev.to || 'main',
      action,
      summary,
      timeLabel: formatShortTime(ev.at, input.tzOffsetMinutes),
      rawAt: ev.at || '',
      pageHint: ev.artifact,
    });
  }

  for (const ev of input.liveFlowEvents) {
    const flow = hubHandoff(ev);
    const firstDeliv = flow.result;
    const copy = handoffCopy(ev, flow);
    const action = classifyFeedAction(ev.status, ev.status, Boolean(firstDeliv));
    const rawAt = ev.completed_at || ev.created_at;
    out.push({
      id: `hub-${ev.task_id}`,
      sourceId: flow.fromId || undefined,
      targetId: flow.toId || undefined,
      fromLabel: flow.fromName || flow.fromId || (flow.returned ? 'node' : 'hub'),
      toLabel: flow.toName || flow.toId || (flow.returned ? 'hub' : 'node'),
      phase: copy.phase,
      action,
      summary: copy.preview,
      timeLabel: formatShortTime(rawAt, input.tzOffsetMinutes),
      rawAt,
    });
  }

  return out
    .sort((a, b) => (parseStudioTimestampMs(b.rawAt) || 0) - (parseStudioTimestampMs(a.rawAt) || 0))
    .slice(0, limit);
}

/**
 * Strictly validate a requested git commit SHA against `page.revisions` returned by
 * `/api/screen/pages`. Never accepts arbitrary unvalidated commit strings.
 */
export function resolveScreenPageRevision(
  page: StudioExternalPageRef | null | undefined,
  requestedCommit?: string | null,
): string | null {
  const revisions = page?.revisions?.filter(r => typeof r === 'string' && r.trim().length > 0) ?? [];
  if (revisions.length === 0) return null;
  if (requestedCommit && revisions.includes(requestedCommit)) return requestedCommit;
  return revisions[revisions.length - 1] ?? null;
}

/**
 * Detect the latest page modified by live events so the dual-screen preview automatically
 * focuses the modified page at its validated revision from `/api/screen/pages`.
 */
export function detectLatestChangedScreen(
  pages: readonly StudioExternalPageRef[],
  externalSnapshot?: StudioExternalSnapshot | null,
): StudioActiveScreenTarget | null {
  if (pages.length === 0) return null;
  const events = externalSnapshot?.events ?? [];
  const ordered = [...events].sort((a, b) => (parseStudioTimestampMs(b.at) || 0) - (parseStudioTimestampMs(a.at) || 0));
  for (const ev of ordered) {
    const haystack = `${ev.artifact ?? ''} ${ev.label ?? ''} ${ev.type}`.toLowerCase();
    for (const page of pages) {
      const idMatch = page.id && haystack.includes(page.id.toLowerCase());
      const pathMatch = page.path && haystack.includes(page.path.toLowerCase());
      const nameMatch = page.name && haystack.includes(page.name.toLowerCase());
      if (idMatch || pathMatch || nameMatch) {
        const matchedRev = page.revisions?.find(rev => haystack.includes(rev.toLowerCase())) ?? null;
        return {
          page,
          commit: resolveScreenPageRevision(page, matchedRev),
          triggeredByEvent: true,
        };
      }
    }
  }
  const first = pages[0];
  return {
    page: first,
    commit: resolveScreenPageRevision(first, null),
    triggeredByEvent: false,
  };
}

/**
 * Select up to 2 distinct live screens for the right-HUD dual-screen live preview,
 * prioritizing `/api/screen/now` `displayScreenIds` and the latest event-updated screen.
 */
export function selectLiveDualScreens(
  pages: readonly StudioExternalPageRef[],
  externalSnapshot?: StudioExternalSnapshot | null,
): StudioExternalPageRef[] {
  if (pages.length === 0) return [];
  const chosen: StudioExternalPageRef[] = [];
  const seen = new Set<string>();
  const add = (p: StudioExternalPageRef | undefined | null) => {
    if (!p || seen.has(p.id)) return;
    if (p.path && chosen.some(c => c.path && c.path === p.path)) return;
    seen.add(p.id);
    chosen.push(p);
  };

  for (const hint of externalSnapshot?.liveNow?.displayScreenIds ?? []) {
    const norm = hint.trim().toLowerCase();
    const hit = pages.find(p => p.id.toLowerCase() === norm || (p.path && p.path.toLowerCase() === norm));
    add(hit);
    if (chosen.length >= 2) return chosen;
  }

  const latest = detectLatestChangedScreen(pages, externalSnapshot);
  add(latest?.page);

  for (const p of pages) {
    add(p);
    if (chosen.length >= 2) break;
  }
  return chosen;
}

/**
 * Construct a safe live screen URL with http(s)-only scheme check.
 * Prefers `/api/screen/now` `page-at` or `page.liveUrl` (validated same-origin/http(s))
 * so the HUD and fullscreen modal always render the current real-time output without
 * exposing historical commit pickers.
 */
export function buildSafeScreenPageUrl(
  baseUrl: string | undefined,
  page: StudioExternalPageRef | null | undefined,
  requestedCommit?: string | null,
): string | null {
  if (!baseUrl || !page) return null;
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^/\s]+/i.test(trimmed)) return null;

  if (page.liveUrl) {
    const rawLive = page.liveUrl.trim();
    try {
      const origin = new URL(trimmed).origin;
      const url = new URL(rawLive, trimmed + '/');
      if (url.origin !== origin || url.username || url.password || !/^https?:$/.test(url.protocol)) return null;
      return url.href;
    } catch {
      return null;
    }
  }

  const validCommit = resolveScreenPageRevision(page, requestedCommit ?? page.latestCommit);
  const params = new URLSearchParams({ id: page.id });
  if (page.path) params.set('path', page.path);
  if (validCommit) params.set('commit', validCommit);
  return `${trimmed}/api/screen/page?${params.toString()}`;
}

/** Aggregate Employee Inspector Drawer data for the currently selected node. */
export function buildEmployeeInspectorData(input: {
  selectedMemberId: string | null;
  topology: StudioTopologyLayout;
  requirements: readonly StudioRequirementItem[];
  liveFlowEvents: readonly OrgLiveFlowEvent[];
  externalSnapshot?: StudioExternalSnapshot | null;
}): StudioEmployeeInspectorData | null {
  if (!input.selectedMemberId) return null;
  const node = input.topology.allNodes.find(n => n.nodeId === input.selectedMemberId);
  if (!node) return null;

  const groupName = node.groupId
    ? input.topology.groups.find(g => g.id === node.groupId)?.name ?? null
    : null;

  const effectiveReqs = input.externalSnapshot?.items?.length
    ? input.externalSnapshot.items
    : input.requirements;

  const ownerFor = studioOwnerLookup(input.topology.allNodes);
  const ownedTasks = effectiveReqs.filter(r => ownerFor(r)?.nodeId === node.nodeId);

  const nodeById = new Map(input.topology.allNodes.map(n => [n.nodeId, n]));
  const upstream: StudioInspectorCollaborator[] = [];
  const downstream: StudioInspectorCollaborator[] = [];
  const seenUp = new Set<string>();
  const seenDown = new Set<string>();

  for (const link of input.topology.links) {
    if (link.toNodeId === node.nodeId && !seenUp.has(link.fromNodeId)) {
      const peer = nodeById.get(link.fromNodeId);
      if (peer) {
        seenUp.add(peer.nodeId);
        upstream.push({
          nodeId: peer.nodeId,
          displayName: peer.displayName,
          code: peer.code,
          weight: link.weight,
          direction: 'upstream',
        });
      }
    }
    if (link.fromNodeId === node.nodeId && !seenDown.has(link.toNodeId)) {
      const peer = nodeById.get(link.toNodeId);
      if (peer) {
        seenDown.add(peer.nodeId);
        downstream.push({
          nodeId: peer.nodeId,
          displayName: peer.displayName,
          code: peer.code,
          weight: link.weight,
          direction: 'downstream',
        });
      }
    }
  }

  const names = new Set([
    node.nodeId.toLowerCase(),
    node.alias.toLowerCase(),
    node.displayName.toLowerCase(),
    node.code.toLowerCase(),
  ]);
  const matchesNode = (ref?: string | null) => Boolean(ref && names.has(ref.trim().toLowerCase()));

  const records: StudioInspectorRecord[] = [];
  const participant = participantLookup(input.topology.allNodes.map(n => n.member));
  for (const ev of input.externalSnapshot?.events ?? []) {
    if (!matchesNode(ev.from) && !matchesNode(ev.to)) continue;
    const peer = matchesNode(ev.from) ? ev.to || 'main' : ev.from || 'hub';
    records.push({
      id: `ext-${ev.id}`,
      source: 'external',
      action: classifyFeedAction(ev.type, ev.status, Boolean(ev.artifact)),
      phase: handoffPhase(ev.status ?? '', Boolean(ev.artifact || ev.commit), ev.type),
      fromLabel: participant(ev.from)?.displayName || ev.from || 'hub',
      toLabel: participant(ev.to)?.displayName || ev.to || 'main',
      rawAt: ev.at || '',
      summary: ev.label || ev.artifact || ev.type,
      peerLabel: participant(peer)?.displayName || peer,
      timeLabel: formatShortTime(ev.at),
    });
  }
  // Select before limiting, so an employee with less recent work still has
  // history. Prefer stable IDs; a display name can belong to someone else.
  const belongs = (id?: string | null, name?: string | null) =>
    id ? id === node.nodeId : participant(name ?? undefined)?.nodeId === node.nodeId;
  const events = input.liveFlowEvents.filter(ev =>
    belongs(ev.from_node_id, ev.from_name) || belongs(ev.to_node_id, ev.to_name));
  for (const entry of buildStudioHandoffFeed({ liveFlowEvents: events, limit: 10 })) {
    const fromLabel = participant(entry.sourceId || entry.fromLabel)?.displayName || entry.fromLabel;
    const toLabel = participant(entry.targetId || entry.toLabel)?.displayName || entry.toLabel;
    records.push({
      ...entry, source: 'hub', fromLabel, toLabel,
      peerLabel: belongs(entry.sourceId, entry.fromLabel) ? toLabel : fromLabel,
    });
  }

  return {
    node,
    groupName,
    ownedTasks,
    upstream,
    downstream,
    records: records.slice(0, 10),
  };
}

export interface StudioCorridorArtifact {
  kind: 'screen' | 'doc';
  linkId: string | null;
  fromName?: string;
  toName?: string;
  title: string;
  subtitle?: string;
  badge?: string;
  page?: StudioExternalPageRef | null;
  safeUrl?: string | null;
  pageId?: string;
}

export interface StudioCorridorResolution {
  toastLinkId: string | null;
  previewLinkId: string | null;
  previewArtifact: StudioCorridorArtifact | null;
}

function extractMatchTokens(text: string): string[] {
  const lower = text.toLowerCase();
  const ascii = lower.match(/[a-z0-9/_-]{3,}/g) ?? [];
  const cjk = lower.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
  const cjkGrams: string[] = [];
  for (const run of cjk) {
    if (run.length <= 3) cjkGrams.push(run);
    else {
      for (let i = 0; i <= run.length - 2; i++) cjkGrams.push(run.slice(i, i + 2));
    }
  }
  return [...new Set([...ascii, ...cjkGrams])];
}

function matchesExactScreenRef(refText: string, page: StudioExternalPageRef): boolean {
  const hay = refText.trim().toLowerCase();
  if (!hay) return false;
  const boundaryMatch = (needle: string): boolean => {
    const clean = needle.trim().toLowerCase();
    if (!clean) return false;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // ASCII ids/paths must match whole path segment / token boundaries; full CJK names match verbatim.
    if (/^[a-z0-9._/-]+$/i.test(clean)) {
      return new RegExp(`(?:^|[^a-z0-9_-])${escaped}(?:$|[^a-z0-9_-])`, 'i').test(hay);
    }
    return hay.includes(clean);
  };
  if (page.path && boundaryMatch(page.path)) return true;
  if (page.id && boundaryMatch(page.id)) return true;
  if (page.name && page.name.trim().length >= 2 && boundaryMatch(page.name)) return true;
  return false;
}

function eventMatchesCurrentPageCommit(
  ev: { commit?: string; artifact?: string; label?: string },
  latestCommit?: string | null,
): boolean {
  const target = latestCommit?.trim().toLowerCase() ?? '';
  if (!target) return true;
  const sources = [ev.commit, ev.artifact, ev.label].filter(Boolean).join(' ').toLowerCase();
  const hexTokens = sources.match(/\b[0-9a-f]{7,40}\b/g) ?? [];
  if (hexTokens.length === 0) return false;
  return hexTokens.some(tok => target.startsWith(tok) || tok.startsWith(target));
}

/**
 * #6349 P0-2 — Atomically resolve the corridor `edge-toast` link and `mini-win` preview artifact
 * for a given canvas's visible links.
 * - For external live screens (MES): ONLY attributes a handoff (`from → to` + summary) when a real
 *   external event unambiguously references THAT exact screen (`page.id` / `page.path` / exact full
 *   `page.name`, match count === 1) AND matches the screen's current `latestCommit` SHA. Generic
 *   keywords (like "大屏"), ambiguous multi-screen matches, missing refs, or stale commit SHAs ALWAYS
 *   stay strictly neutral (zero handoff attribution).
 * - For CommHub / ANet / All Networks: strictly binds direction, badge, title, and summary to ONE
 *   real matching event (100% invariant to shuffling links, events, requirements, or dual screens).
 */
export function resolveStudioCorridorArtifacts(input: {
  links: readonly StudioSankeyLink[];
  allNodes: readonly StudioCanvasNode[];
  liveFlowEvents: readonly OrgLiveFlowEvent[];
  requirements: readonly StudioRequirementItem[];
  externalSnapshot?: StudioExternalSnapshot | null;
  externalStatus?: StudioExternalAdapterStatus;
}): StudioCorridorResolution {
  const nameOf = (nodeId: string) => input.allNodes.find(n => n.nodeId === nodeId)?.displayName ?? nodeId;
  const visibleLabeled = input.links.filter(l => Boolean(l.label?.trim()) && !l.dashed);

  // 1. External live screen mode (e.g. MES dual live screens)
  if (
    input.externalSnapshot?.pages?.length
    && input.externalStatus !== 'unauthorized'
    && input.externalStatus !== 'offline'
  ) {
    const livePages = selectLiveDualScreens(input.externalSnapshot.pages)
      .map(page => ({ page, safeUrl: buildSafeScreenPageUrl(input.externalSnapshot!.baseUrl, page) }))
      .filter((entry): entry is { page: StudioExternalPageRef; safeUrl: string } => Boolean(entry.safeUrl))
      .sort((a, b) => a.page.id.localeCompare(b.page.id));

    if (livePages.length > 0) {
      const extEvents = [...(input.externalSnapshot.events ?? [])].sort((a, b) => {
        const ta = parseStudioTimestampMs(a.at) ?? 0;
        const tb = parseStudioTimestampMs(b.at) ?? 0;
        return tb - ta || a.id.localeCompare(b.id);
      });
      const linkEvents = new Map<string, typeof extEvents>();
      for (const link of visibleLabeled) {
        const matching = extEvents.filter(ev => {
          const fromMatch = ev.from === link.fromNodeId || ev.from === nameOf(link.fromNodeId);
          const toMatch = ev.to === link.toNodeId || ev.to === nameOf(link.toNodeId);
          return fromMatch && toMatch;
        });
        linkEvents.set(link.id, matching);
      }

      const sortedOtherLinks = [...visibleLabeled].sort((a, b) => {
        const ta = linkEvents.get(a.id)?.[0] ? (parseStudioTimestampMs(linkEvents.get(a.id)![0].at) ?? 0) : 0;
        const tb = linkEvents.get(b.id)?.[0] ? (parseStudioTimestampMs(linkEvents.get(b.id)![0].at) ?? 0) : 0;
        return tb - ta || a.id.localeCompare(b.id);
      });

      // Strictly require a real external event with unambiguous screen ref + matching current commit SHA!
      let verified: {
        link: StudioSankeyLink;
        ev: NonNullable<StudioExternalSnapshot['events']>[number];
        page: StudioExternalPageRef;
        safeUrl: string;
        ts: number;
      } | null = null;

      for (const link of sortedOtherLinks) {
        for (const ev of linkEvents.get(link.id) ?? []) {
          const refText = `${ev.artifact ?? ''} ${ev.label ?? ''}`.trim();
          if (!refText) continue;
          const matchedPages = livePages.filter(({ page }) => matchesExactScreenRef(refText, page));
          // Ambiguous (2+ screens match) or unmatched (0 screens match) -> reject attribution!
          if (matchedPages.length !== 1) continue;
          const candidate = matchedPages[0];
          // Must prove association with the screen's CURRENT commit revision (reject missing or stale SHA!)
          if (!eventMatchesCurrentPageCommit(ev, candidate.page.latestCommit)) continue;
          const ts = parseStudioTimestampMs(ev.at) ?? 0;
          if (!verified || ts > verified.ts || (ts === verified.ts && `${link.id}|${candidate.page.id}`.localeCompare(`${verified.link.id}|${verified.page.id}`) < 0)) {
            verified = { link, ev, page: candidate.page, safeUrl: candidate.safeUrl, ts };
          }
        }
      }

      if (verified) {
        const toastCandidate = sortedOtherLinks.find(l => l.id !== verified!.link.id) ?? null;
        const commitTag = verified.page.latestCommit ? verified.page.latestCommit.slice(0, 7) : 'LIVE';
        return {
          toastLinkId: toastCandidate?.id ?? null,
          previewLinkId: verified.link.id,
          previewArtifact: {
            kind: 'screen',
            linkId: verified.link.id,
            fromName: nameOf(verified.link.fromNodeId),
            toName: nameOf(verified.link.toNodeId),
            title: verified.page.name || verified.page.id,
            subtitle: verified.ev.label?.trim() || verified.link.label,
            badge: commitTag,
            page: verified.page,
            safeUrl: verified.safeUrl,
            pageId: verified.page.id,
          },
        };
      }

      // No verified same-screen + current-version event -> strictly neutral live screen card (ZERO handoff attribution!)
      const neutralPage = livePages[0];
      return {
        toastLinkId: sortedOtherLinks[0]?.id ?? null,
        previewLinkId: null,
        previewArtifact: {
          kind: 'screen',
          linkId: null,
          title: neutralPage.page.name || neutralPage.page.id,
          subtitle: neutralPage.page.latestCommit ? neutralPage.page.latestCommit.slice(0, 7) : undefined,
          badge: 'LIVE',
          page: neutralPage.page,
          safeUrl: neutralPage.safeUrl,
          pageId: neutralPage.page.id,
        },
      };
    }
  }

  // 2. Generic CommHub / ANet / All Networks mode: strict same-event binding (shuffle-invariant)
  const sortedEvents = [...input.liveFlowEvents].sort((a, b) => {
    const ta = parseStudioTimestampMs(a.completed_at || a.created_at) ?? 0;
    const tb = parseStudioTimestampMs(b.completed_at || b.created_at) ?? 0;
    return tb - ta || a.task_id.localeCompare(b.task_id);
  });
  const sortedReqs = [...input.requirements].sort((a, b) =>
    (a.seq ?? Number.MAX_SAFE_INTEGER) - (b.seq ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id),
  );

  interface BoundLinkEvent {
    link: StudioSankeyLink;
    ev: OrgLiveFlowEvent;
    ts: number;
  }

  const bound: BoundLinkEvent[] = [];
  for (const link of visibleLabeled) {
    const ev = sortedEvents.find(e => {
      const flow = hubHandoff(e);
      return flow.fromId === link.fromNodeId && flow.toId === link.toNodeId;
    });
    if (!ev) continue;
    bound.push({
      link,
      ev,
      ts: parseStudioTimestampMs(ev.completed_at || ev.created_at) ?? 0,
    });
  }
  bound.sort((a, b) => b.ts - a.ts || a.link.id.localeCompare(b.link.id));

  if (bound.length === 0) {
    return {
      toastLinkId: visibleLabeled[0]?.id ?? null,
      previewLinkId: null,
      previewArtifact: null,
    };
  }

  // Pick the latest event for `edge-toast`, and the latest distinct event with a real deliverable for `mini-win`
  let toastEntry: BoundLinkEvent | null = bound[0];
  let previewEntry: BoundLinkEvent | null = bound.slice(1).find(b => hubHandoff(b.ev).result) ?? null;
  if (!previewEntry && hubHandoff(bound[0].ev).result) {
    previewEntry = bound[0];
    toastEntry = bound[1] ?? null;
  }
  if (!previewEntry && bound.length >= 2) {
    previewEntry = bound[1];
  }

  if (!previewEntry) {
    return {
      toastLinkId: toastEntry?.link.id ?? null,
      previewLinkId: null,
      previewArtifact: null,
    };
  }

  const { link: pLink, ev: pEv } = previewEntry;
  const flow = hubHandoff(pEv);
  const fromName = flow.fromName || nameOf(pLink.fromNodeId);
  const toName = flow.toName || nameOf(pLink.toNodeId);
  const msg = pEv.message_preview?.trim() || pLink.label?.trim() || '';
  const reply = pEv.reply_preview?.trim() || '';
  const delivLabel = flow.result?.label;

  // Match a requirement ONLY if explicitly referenced (#seq) OR owned by this handoff's receiver with shared topic token
  const msgTokens = extractMatchTokens(`${msg} ${reply}`);
  const ownerFor = studioOwnerLookup(input.allNodes);
  const recipient = ownerFor({ ownerNodeId: pEv.to_node_id, ownerLabel: pEv.to_name || '' });
  const matchedReq = sortedReqs.find(r => {
    if (r.seq != null && new RegExp(`#${r.seq}\\b`).test(`${msg} ${reply}`)) return true;
    if (!recipient || ownerFor(r)?.nodeId !== recipient.nodeId) return false;
    const reqTokens = extractMatchTokens(r.title);
    return reqTokens.some(tok => msgTokens.includes(tok));
  }) ?? null;

  const title = matchedReq ? matchedReq.title : (msg || `${fromName} → ${toName}`);
  const subtitle = (reply && reply !== title)
    ? reply
    : (msg && msg !== title)
      ? msg
      : undefined;

  return {
    toastLinkId: toastEntry && toastEntry.link.id !== pLink.id ? toastEntry.link.id : null,
    previewLinkId: pLink.id,
    previewArtifact: {
      kind: 'doc',
      linkId: pLink.id,
      fromName,
      toName,
      badge: delivLabel || (matchedReq?.seq != null ? `#${matchedReq.seq}` : undefined),
      title,
      subtitle,
    },
  };
}

/** Validate text against Studio copy & pure-live redlines (#6331 + #6349). */
export function checkStudioCopyRedlines(text: string): string[] {
  const violations: string[] = [];
  const forbiddenRealClaim = ['数据', '是真的'].join('');
  const forbiddenDemoNotice = ['演示', '系统'].join('');
  const forbiddenReplayCopy = ['回', '放'].join('');
  const hardcodedStatRe = new RegExp(`\\b(?:1${'99'}|2${'00'})\\b`);
  const hardcodedPct = `8${'6'}%`;
  const launchDateRe = new RegExp(`12[/${'月'}]24|2026-12-${'24'}`);
  if (text.includes(forbiddenRealClaim)) violations.push('forbidden_real_data_claim');
  if (text.includes(forbiddenDemoNotice)) violations.push('forbidden_demo_system_notice');
  if (text.includes(forbiddenReplayCopy)) violations.push('forbidden_replay_ui_copy');
  if (hardcodedStatRe.test(text)) violations.push('hardcoded_ledger_number');
  if (text.includes(hardcodedPct)) violations.push('hardcoded_pct');
  if (launchDateRe.test(text)) violations.push('launch_date_reference');
  return violations;
}
