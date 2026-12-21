import type { OrgLiveFlowEvent } from './org-live-flow';
import type { Panorama3DStar, ProjectedPanorama3DFrame } from './studio-panorama-3d';
import { buildStudioHandoffFeed, parseStudioTimestampMs, type StudioHandoffEntry } from './studio-hud-board-model';

// Use only confirmed endpoints on a line that actually exists on the map.
// Name matching is ambiguous when two teams use the same role names.
export function featuredExchange(frame: Pick<ProjectedPanorama3DFrame, 'arcs' | 'stars'>, events: readonly OrgLiveFlowEvent[], now: number) {
  if (!events.length || !frame.arcs.length) return;
  const lines = new Map(frame.arcs.map(edge => ['hub-' + edge.id, edge]));
  const feed = buildStudioHandoffFeed({ liveFlowEvents: events, limit: events.length });
  let nearby: FeaturedExchange | undefined;
  for (const item of feed) {
    const edge = lines.get(item.id);
    const age = now - parseStudioTimestampMs(item.rawAt);
    if (!edge || !Number.isFinite(age) || age < 0 || age >= 15 * 60_000 || !item.summary.trim()
      || edge.fromNodeId !== item.sourceId || edge.toNodeId !== item.targetId || item.sourceId === item.targetId) continue;
    const from = frame.stars.find(s => s.star.nodeId === item.sourceId)?.star;
    const to = frame.stars.find(s => s.star.nodeId === item.targetId)?.star;
    if (!from || !to) continue;
    const exchange = { item, from, to, edgeId: edge.id };
    if (from.teamId !== to.teamId) return exchange;
    nearby ??= exchange;
  }
  return nearby;
}
export interface FeaturedExchange {
  item: StudioHandoffEntry;
  from: Panorama3DStar;
  to: Panorama3DStar;
  edgeId: string;
}

const LEGEND_ROOM = 345;
const ZOOM_ROOM = 190;
const MIN_HANDOFF_WIDTH = 290;
const MIN_MAP_WIDTH = LEGEND_ROOM + MIN_HANDOFF_WIDTH + ZOOM_ROOM;
const MIN_MAP_HEIGHT = 460;

// Keep the zoom buttons stationary when a handoff arrives or the user zooms.
// In a short desktop window the three controls share a single baseline.
export function compactFooterCenter(width: number, height: number) {
  if (width < MIN_MAP_WIDTH || height < MIN_MAP_HEIGHT || height >= 560) return;
  return height < 520 ? 21 : 25;
}

// Only use the empty space between the legend and the camera controls. In a
// short window keep every employee clickable, even at the bottom of the ring.
export function exchangePosition(frame: Pick<ProjectedPanorama3DFrame, 'width' | 'height' | 'stars'>) {
  // At 1366×768 the sidebar leaves only 924px for the map. Budget for
  // both languages' controls, then fit a single line into the remaining gap.
  if (frame.width < MIN_MAP_WIDTH || frame.height < MIN_MAP_HEIGHT) return;
  const width = Math.min(594, frame.width - LEGEND_ROOM - ZOOM_ROOM);
  const left = Math.max(LEGEND_ROOM, (frame.width - width) / 2);
  const center = compactFooterCenter(frame.width, frame.height);
  const bottom = center ? Math.min(7, center - 17) : 7;
  let free = frame.height - bottom;
  for (const pt of frame.stars) {
    if (pt.x >= left - 12 && pt.x <= left + width + 12) {
      free = Math.min(free, frame.height - bottom - pt.y - pt.r - 8);
    }
  }
  if (free < 32) return;
  const height = Math.min(Math.floor(free), center ? 2 * (center - bottom) : 64);
  return { left, bottom, width, height };
}

// Labels must never consume a star or an existing navigation target. Decline
// both labels when the canvas is too busy, leaving the footer as the entry.
export function exchangeLabels(frame: ProjectedPanorama3DFrame, exchange: FeaturedExchange) {
  const occupied = frame.stars.map(({ x, y, r }) => ({ x, y, half: Math.max(11, r + 5), pad: Math.max(11, r + 5) }));
  for (const d of frame.domains) if (d.showLabel) {
    occupied.push({ x: d.labelX, y: d.labelY, half: d.domain.name.length * 8 + 20, pad: 14 });
  }
  for (const t of frame.teams) if (t.showLabel) {
    occupied.push({ x: t.labelX, y: t.labelY, half: t.team.displayLabel.length * 7 + 20, pad: 13 });
  }
  type Marker = { left: number; top: number; width: number; x: number; y: number; end: number; name: string };
  const labels: Marker[] = [];
  for (const person of [exchange.from, exchange.to]) {
    const anchor = frame.stars.find(s => s.star === person);
    if (!anchor) return [];
    const width = Math.min(164, 28 + Array.from(person.displayName).reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 14 : 9), 0));
    const sign = anchor.x < frame.width / 2 ? -1 : 1;
    let match: Marker | undefined;
    outer: for (const dy of [-36, 36, -59, 59, -81, 81, -107, 107]) {
      for (const dx of [sign, -sign, 0, sign * .56, -sign * .56]) {
        const y = anchor.y + dy;
        const x = anchor.x + dx * (width / 2 + 22);
        if (x < 12 + width / 2 || x > frame.width - 12 - width / 2 || y < 70 || y > frame.height - 100) continue;
        if (occupied.some(b => Math.abs(b.x - x) < b.half + width / 2 && Math.abs(b.y - y) < b.pad + 16)) continue;
        occupied.push({ x, y, half: width / 2 + 4, pad: 16 });
        match = { left: x - width / 2, top: y - 14, width, x: anchor.x, y: anchor.y, end: x - dx * (width / 2 - 6), name: person.displayName };
        break outer;
      }
    }
    if (!match) return [];
    labels.push(match);
  }
  return labels;
}
