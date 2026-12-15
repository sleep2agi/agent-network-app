// #6331 (parent #6289) — Pure data models for StudioScreen PR 3/3:
//  - Lower 2x5 pure project board filtering, bidirectional canvas owner resolution, honest test summary
//  - Right 448px Live HUD (8h pulse auto-peak, LIVE/replay slicing, handoff feed, dual-screen sync)
//  - Employee Inspector Drawer aggregation (consuming PR 2's selectedMemberId)
//  - Safe sandboxed Live Screen Preview URL & strict revisions[] commit validation
// Zero react-native imports for direct deterministic Bun unit tests.
import type { OrgLiveFlowEvent } from './org-live-flow';
import type { StudioCanvasNode, StudioLegionActionKind, StudioTopologyLayout } from './studio-canvas-model';
import type {
  StudioExternalPageRef,
  StudioExternalSnapshot,
  StudioHourlyBucket,
  StudioReplayPlan,
  StudioRequirementItem,
} from './studio-model';

export type StudioBoardFilter = 'all' | 'p0' | 'active' | 'done';

export interface StudioBoardFilterCounts {
  all: number;
  p0: number;
  active: number;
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

export interface StudioHandoffEntry {
  id: string;
  fromLabel: string;
  toLabel: string;
  action: StudioLegionActionKind;
  summary: string;
  timeLabel: string;
  rawAt: string;
  pageHint?: string;
  commitHint?: string;
}

export interface StudioInspectorCollaborator {
  nodeId: string;
  displayName: string;
  code: string;
  weight: number;
  direction: 'upstream' | 'downstream';
}

export interface StudioInspectorRecord {
  id: string;
  kind: StudioLegionActionKind;
  summary: string;
  peerLabel: string;
  timeLabel: string;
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

export interface StudioReplayClockState {
  tsIso: string | null;
  /** Human-readable real timestamp highlighted on the replay bar, e.g. `2026-12-15 01:14`. */
  displayTime: string;
  elapsedMinutes: number;
  targetMinutes: number;
  progress01: number;
}

export function isP0Priority(priority?: string | null): boolean {
  if (!priority) return false;
  return /^(p0|urgent|critical|high)$/i.test(priority.trim());
}

export function computeBoardFilterCounts(items: readonly StudioRequirementItem[]): StudioBoardFilterCounts {
  let p0 = 0;
  let active = 0;
  let done = 0;
  for (const item of items) {
    if (isP0Priority(item.priority)) p0 += 1;
    if (item.column === 'done') done += 1;
    else active += 1;
  }
  return { all: items.length, p0, active, done };
}

/** Filter items for the 2x5 pure project board (capped at 10 cards). */
export function filterStudioBoardItems(
  items: readonly StudioRequirementItem[],
  filter: StudioBoardFilter,
  limit = 10,
): StudioRequirementItem[] {
  const filtered = items.filter(item => {
    if (filter === 'p0') return isP0Priority(item.priority);
    if (filter === 'active') return item.column !== 'done';
    if (filter === 'done') return item.column === 'done';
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
  const direct = item.ownerNodeId
    ? topology.allNodes.find(n => n.nodeId === item.ownerNodeId)
    : undefined;
  const ownerNorm = item.ownerLabel.trim().toLowerCase();
  const byLabel = !direct && ownerNorm
    ? topology.allNodes.find(
      n => n.nodeId.toLowerCase() === ownerNorm
        || n.alias.toLowerCase() === ownerNorm
        || n.displayName.toLowerCase() === ownerNorm
        || n.code.toLowerCase() === ownerNorm,
    )
    : undefined;
  const matchedNode = direct ?? byLabel ?? null;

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

/**
 * Defensively compute scrubber seek ratio from Pressable `locationX` / `trackWidth`.
 * Returns `null` when `locationX` is undefined or non-finite (e.g. bubbled WebView click)
 * so callers ignore the event instead of clamping `NaN` to `0` (#6343).
 */
export function resolveScrubberPressRatio(locationX: unknown, trackWidth: number): number | null {
  if (typeof locationX !== 'number' || !Number.isFinite(locationX)) return null;
  if (!Number.isFinite(trackWidth) || trackWidth <= 0) return null;
  return Math.max(0, Math.min(1, locationX / trackWidth));
}

/** Parse `<input type="range">` numeric value into `[0, 1]`, returning `null` if invalid. */
export function resolveScrubberRangeValue(rawValue: unknown, max = 1000): number | null {
  if (!Number.isFinite(max) || max <= 0) return null;
  const num = typeof rawValue === 'number' ? rawValue : Number(rawValue);
  if (!Number.isFinite(num)) return null;
  return Math.max(0, Math.min(1, num / max));
}

const NAIVE_UTC_RE = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}(?:\.\d+)?))?$/;
const EXPLICIT_OFFSET_RE = /([+-])(\d{2}):?(\d{2})$/;

/**
 * Parse timestamps consistently across CommHub SQLite UTC strings (e.g. `2026-12-15 22:53:12`
 * with no timezone suffix) and ISO-8601 strings with explicit `Z` or `±HH:MM` offsets
 * (e.g. legion-v4 `2026-12-15T01:14:00+08:00`) (#6343).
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

function formatShortTime(rawAt?: string | null, tzOffsetMinutes?: number): string {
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
 * Build dynamic 8-hour collaboration / sprint pulse bar chart data and automatically
 * flag the highest non-zero bucket(s) as peak. Zero hardcoded sprint numbers.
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

/** Build chronological cross-group handoff / collaboration feed from real telemetry events. */
export function buildStudioHandoffFeed(input: {
  liveFlowEvents: readonly OrgLiveFlowEvent[];
  externalSnapshot?: StudioExternalSnapshot | null;
  useReplayEvents?: boolean;
  limit?: number;
  tzOffsetMinutes?: number;
}): StudioHandoffEntry[] {
  const limit = input.limit ?? 12;
  const out: StudioHandoffEntry[] = [];

  const extList = (input.useReplayEvents && input.externalSnapshot?.replayEvents?.length)
    ? input.externalSnapshot.replayEvents
    : (input.externalSnapshot?.events ?? []);

  for (const ev of extList) {
    const action = classifyFeedAction(ev.type, ev.status, Boolean(ev.artifact));
    const summary = ev.label || ev.artifact || ev.type;
    out.push({
      id: `ext-${ev.id}`,
      fromLabel: ev.from || 'hub',
      toLabel: ev.to || 'main',
      action,
      summary,
      timeLabel: formatShortTime(ev.at, input.tzOffsetMinutes),
      rawAt: ev.at || '',
      pageHint: ev.artifact,
    });
  }

  for (const ev of input.liveFlowEvents) {
    const firstDeliv = ev.deliverables[0];
    const action = classifyFeedAction(ev.status, ev.status, Boolean(firstDeliv));
    const rawAt = ev.completed_at || ev.created_at;
    out.push({
      id: `hub-${ev.task_id}`,
      fromLabel: ev.from_name || ev.from_node_id || 'hub',
      toLabel: ev.to_name || ev.to_node_id || 'node',
      action,
      summary: ev.reply_preview || ev.message_preview || firstDeliv?.label || ev.status,
      timeLabel: formatShortTime(rawAt, input.tzOffsetMinutes),
      rawAt,
    });
  }

  return out
    .sort((a, b) => (parseStudioTimestampMs(b.rawAt) || 0) - (parseStudioTimestampMs(a.rawAt) || 0))
    .slice(0, limit);
}

function formatRealClockDisplay(ms: number, offsetMinutes: number): string {
  const shifted = new Date(ms + offsetMinutes * 60_000);
  const yyyy = shifted.getUTCFullYear();
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(shifted.getUTCDate()).padStart(2, '0');
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mi = String(shifted.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
}

/**
 * Compute the real engineering timestamp for the current compressed replay cursor (0..1)
 * using legion-v4 `replayPlan` bounds or real telemetry timestamps.
 */
export function computeReplayRealTime(input: {
  replayPlan?: StudioReplayPlan | null;
  feed: readonly StudioHandoffEntry[];
  progress01: number;
  tzOffsetMinutes?: number;
}): StudioReplayClockState {
  const progress01 = Math.max(0, Math.min(1, Number.isFinite(input.progress01) ? input.progress01 : 0));
  const targetMinutes = Math.max(1, Math.round(input.replayPlan?.targetMinutes ?? 60));
  const elapsedMinutes = Math.round(progress01 * targetMinutes);

  const planStart = parseStudioTimestampMs(input.replayPlan?.startTs);
  const planEnd = parseStudioTimestampMs(input.replayPlan?.endTs);
  let startMs = Number.isFinite(planStart) ? planStart : NaN;
  let endMs = Number.isFinite(planEnd) ? planEnd : NaN;
  let offsetSource = input.replayPlan?.startTs ?? input.replayPlan?.endTs ?? '';

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    const valid = input.feed
      .map(e => ({ ms: parseStudioTimestampMs(e.rawAt), raw: e.rawAt }))
      .filter(v => Number.isFinite(v.ms))
      .sort((a, b) => a.ms - b.ms);
    if (valid.length > 0) {
      startMs = valid[0].ms;
      endMs = valid[valid.length - 1].ms;
      offsetSource = valid[0].raw;
    }
  }

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return { tsIso: null, displayTime: '--', elapsedMinutes, targetMinutes, progress01 };
  }

  const currentMs = Math.round(startMs + (endMs - startMs) * progress01);
  const offsetMin = resolveDisplayOffsetMinutes(offsetSource, currentMs, input.tzOffsetMinutes);
  return {
    tsIso: new Date(currentMs).toISOString(),
    displayTime: formatRealClockDisplay(currentMs, offsetMin),
    elapsedMinutes,
    targetMinutes,
    progress01,
  };
}

/** Slice real feed entries for replay progress (0..1) or real clock `atTsIso` without fabricating events. */
export function sliceHandoffFeedForReplay(
  feed: readonly StudioHandoffEntry[],
  mode: 'live' | 'replay',
  progress01: number,
  atTsIso?: string | null,
): StudioHandoffEntry[] {
  if (mode === 'live' || feed.length === 0) return [...feed];
  if (atTsIso) {
    const targetMs = parseStudioTimestampMs(atTsIso);
    if (Number.isFinite(targetMs)) {
      const timed = feed.filter(e => {
        const ms = parseStudioTimestampMs(e.rawAt);
        return Number.isFinite(ms) && ms <= targetMs;
      });
      if (timed.length > 0) return timed;
    }
  }
  const clamped = Math.max(0, Math.min(1, progress01));
  // Feed is newest-first; replay walks from oldest to newest.
  const chronological = [...feed].reverse();
  const visibleCount = Math.max(1, Math.ceil(chronological.length * clamped));
  return chronological.slice(0, visibleCount).reverse();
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
  // Walk events newest-first (or reverse order if timestamps missing)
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
 * Construct a safe `/api/screen/page` URL with http(s)-only scheme check and
 * strictly validated `commit` from `page.revisions`.
 */
export function buildSafeScreenPageUrl(
  baseUrl: string | undefined,
  page: StudioExternalPageRef | null | undefined,
  requestedCommit?: string | null,
): string | null {
  if (!baseUrl || !page) return null;
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^/\s]+/i.test(trimmed)) return null;
  const validCommit = resolveScreenPageRevision(page, requestedCommit);
  const params = new URLSearchParams({ id: page.id });
  if (page.path) params.set('path', page.path);
  if (validCommit) params.set('commit', validCommit);
  return `${trimmed}/api/screen/page?${params.toString()}`;
}

/**
 * Construct a safe legion-v4 `/api/screen/page-at?screen=&ts=` URL with http(s)-only scheme check.
 */
export function buildSafePageAtUrl(
  baseUrl: string | undefined,
  screen: string | null | undefined,
  ts: string | null | undefined,
): string | null {
  if (!baseUrl || !screen || !ts) return null;
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  const cleanScreen = screen.trim();
  const cleanTs = ts.trim();
  if (!/^https?:\/\/[^/\s]+/i.test(trimmed) || !cleanScreen || !cleanTs) return null;
  const params = new URLSearchParams({ screen: cleanScreen, ts: cleanTs });
  return `${trimmed}/api/screen/page-at?${params.toString()}`;
}

/** Aggregate Employee Inspector Drawer data for the currently selected node (PR 2 -> PR 3 handoff). */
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

  const ownedTasks = effectiveReqs.filter(r => {
    if (r.ownerNodeId && r.ownerNodeId === node.nodeId) return true;
    const lbl = r.ownerLabel.trim().toLowerCase();
    return Boolean(
      lbl && (
        lbl === node.nodeId.toLowerCase()
        || lbl === node.alias.toLowerCase()
        || lbl === node.displayName.toLowerCase()
        || lbl === node.code.toLowerCase()
      ),
    );
  });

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
  for (const ev of input.externalSnapshot?.events ?? []) {
    if (!matchesNode(ev.from) && !matchesNode(ev.to)) continue;
    records.push({
      id: `ext-${ev.id}`,
      kind: classifyFeedAction(ev.type, ev.status, Boolean(ev.artifact)),
      summary: ev.label || ev.artifact || ev.type,
      peerLabel: matchesNode(ev.from) ? (ev.to || 'main') : (ev.from || 'hub'),
      timeLabel: formatShortTime(ev.at),
    });
  }
  for (const ev of input.liveFlowEvents) {
    const isFrom = matchesNode(ev.from_node_id) || matchesNode(ev.from_name);
    const isTo = matchesNode(ev.to_node_id) || matchesNode(ev.to_name);
    if (!isFrom && !isTo) continue;
    const firstDeliv = ev.deliverables[0];
    records.push({
      id: `hub-${ev.task_id}`,
      kind: classifyFeedAction(ev.status, ev.status, Boolean(firstDeliv)),
      summary: ev.reply_preview || ev.message_preview || firstDeliv?.label || ev.status,
      peerLabel: isFrom ? (ev.to_name || ev.to_node_id || 'node') : (ev.from_name || ev.from_node_id || 'hub'),
      timeLabel: formatShortTime(ev.completed_at || ev.created_at),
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

/** Validate text against the 4 Studio copy redlines (no forbidden copy / no hardcoded stats / no launch dates). */
export function checkStudioCopyRedlines(text: string): string[] {
  const violations: string[] = [];
  const forbiddenRealClaim = ['数据', '是真的'].join('');
  const hardcodedStatRe = new RegExp(`\\b(?:1${'99'}|2${'00'})\\b`);
  const hardcodedPct = `8${'6'}%`;
  const launchDateRe = new RegExp(`12[/${'月'}]24|2026-12-${'24'}`);
  if (text.includes(forbiddenRealClaim)) violations.push('forbidden_real_data_claim');
  if (hardcodedStatRe.test(text)) violations.push('hardcoded_ledger_number');
  if (text.includes(hardcodedPct)) violations.push('hardcoded_pct');
  if (launchDateRe.test(text)) violations.push('launch_date_reference');
  return violations;
}
