import { hubHandoff } from './studio-flow-direction';
import type { OrgLiveFlowEdge, OrgLiveFlowEvent } from './org-live-flow';
import type { Panorama3DStar, ProjectedPanorama3DFrame } from './studio-panorama-3d';
import { buildStudioHandoffFeed, handoffPhase, parseStudioTimestampMs, type StudioHandoffEntry } from './studio-hud-board-model';
import type { PanoramaPairSelection } from './studio-panorama-interaction';

// Only a detailed task with verified endpoints can open a record. Never
// infer an employee identity from an aggregate line or a shared alias.
export function inspectableRoutes(frame: Pick<ProjectedPanorama3DFrame, 'arcs'>, events: readonly OrgLiveFlowEvent[]) {
  if (!frame.arcs.length || !events.length) return [];
  const records = new Map(events.map(ev => [ev.task_id, ev]));
  return frame.arcs.filter(arc => {
    const ev = records.get(arc.id);
    if (!ev?.task_id || arc.fromNodeId === arc.toNodeId) return false;
    const { fromId, toId } = hubHandoff(ev);
    return fromId === arc.fromNodeId && toId === arc.toNodeId;
  });
}

// Past the overview, highlight a handoff that can be followed end to end.
// A line just crossing the screen or ending under the controls is not enough.
export function visibleExchangeRoutes(frame: ProjectedPanorama3DFrame) {
  const inside = ({ x, y }: { x: number; y: number }) =>
    x >= 12 && x <= frame.width - 12 && y >= 12 && y <= frame.height - 58
      && !(x > frame.width - 398 && y < 50);
  return frame.arcs.filter(({ points }) =>
    points.length >= 2 && inside(points[0]) && inside(points[points.length - 1]));
}

// Match the actual rendered polyline in logical pixels. The caller has
// already given the names, people and team entry targets first refusal.
export function routeAt(routes: ProjectedPanorama3DFrame['arcs'], x: number, y: number, featured?: string) {
  let best: typeof routes[number] | undefined;
  let nearest = 7;
  for (const arc of routes) {
    for (let i = 1; i < arc.points.length; i++) {
      const a = arc.points[i - 1], b = arc.points[i];
      const dx = b.x - a.x, dy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
      const distance = Math.hypot(x - a.x - t * dx, y - a.y - t * dy);
      if (distance < nearest || (distance === nearest && arc.id === featured)) {
        nearest = distance;
        best = arc;
      }
    }
  }
  return best;
}

// Keep the spatial context. With two people selected only an actual exchange
// between them should move. A team lead's spoke is not proof of a handoff.
export function pairFrame(frame: ProjectedPanorama3DFrame, { nodeAId: a, nodeBId: b }: PanoramaPairSelection) {
  if (!a || !b || a === b) return frame;
  return {
    ...frame,
    arcs: frame.arcs.filter(arc => (arc.fromNodeId === a && arc.toNodeId === b)
      || (arc.fromNodeId === b && arc.toNodeId === a)),
    sunPlanetLinks: [],
  };
}

// A stopped task is still inspectable, but never animate it as a live transfer.
export function stoppedTransfers(events: readonly OrgLiveFlowEvent[], edges: readonly OrgLiveFlowEdge[]) {
  const stopped = new Set<string>();
  for (const edge of edges) if (handoffPhase(edge.latest_status, false) === 'failed') stopped.add(edge.latest_task_id);
  for (const event of events) {
    if (handoffPhase(event.status, false) === 'failed') stopped.add(event.task_id);
    else stopped.delete(event.task_id); // Detailed events have priority over aggregate edges.
  }
  return stopped;
}

// Use only confirmed endpoints on a line that actually exists on the map.
// Name matching is ambiguous when two teams use the same role names.
export function featuredExchange(
  frame: Pick<ProjectedPanorama3DFrame, 'arcs' | 'stars'>, events: readonly OrgLiveFlowEvent[], now: number, taskId?: string,
) {
  if (!events.length || !frame.arcs.length) return;
  const lines = new Map(frame.arcs.map(edge => ['hub-' + edge.id, edge]));
  // Hover must describe that specific task, even with other handoffs between
  // the same employees. Both the preview and the default use the checks below.
  const liveFlowEvents = events.filter(ev => (taskId === undefined || ev.task_id === taskId) && lines.has('hub-' + ev.task_id));
  const feed = buildStudioHandoffFeed({ liveFlowEvents, limit: liveFlowEvents.length });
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

// In a desktop workspace the space ABOVE the people is often the only
// uninterrupted row. Leave the ungrouped count and status controls usable.
export function exchangeHeadline(frame: ProjectedPanorama3DFrame) {
  const { width: w, height: h } = frame;
  if (w < 608 || h < 380) return;
  const right = w - 212;
  const width = Math.min(Math.max(584, Math.round(w * .54)), 784, Math.max(266, w - 424));
  const left = Math.min(right - width, Math.floor((w - width) / 2));
  let room = h;
  for (const { x, y, r } of frame.stars) {
    if (x >= left - 12 && x <= left + width + 12) room = Math.min(room, y - r - 9);
  }
  for (const d of frame.domains) if (d.showLabel) room = Math.min(room, d.labelY - 14);
  for (const t of frame.teams) if (t.showLabel) room = Math.min(room, t.labelY - 14);
  const height = Math.min(width >= 620 ? 98 : 74, Math.floor(room) - 6);
  if (height < 34) return;
  const top = Math.min(20, Math.max(6, Math.floor((room - height) * .46)));
  return { left, width, bottom: h - top - height, height };
}

// Short results can read like titles. Long instructions need a steady body size
// and more space between lines, even when the panorama has room to grow.
export function headlineScale(width: number, height: number, summary: string) {
  if (width < 620 || height < 51) return;
  const face = Math.min(30, Math.floor(height * .41));
  const single = Math.min(28, height - face - 12);
  const em = Array.from(summary).reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 1 : .66), 0);
  const long = em * single > width - 26 || /[\n\r]/.test(summary);
  const wrap = long && height >= 65;
  const portrait = wrap ? Math.min(24, Math.floor(height * .28)) : face;
  const gap = height >= 80 ? 6 : 4;
  // Subtract the two 1px borders as well as the byline before dividing the space.
  const lineBudget = Math.floor((height - portrait - gap - 2) / (wrap ? 2 : 1));
  const size = long ? Math.min(20, Math.max(16, Math.round(lineBudget * .7))) : single;
  const leading = Math.min(lineBudget - size, long ? Math.ceil(size * .43) : 6);
  return {
    portrait, size, wrap, leading, gap,
    weight: long ? '400' : '500',
    name: Math.round(portrait * .25 + 8),
  } as const;
}

// On laptops the byline can fit in 18px. At 65px we can already show two
// 20px lines without borrowing space from the first row of people.
export function compactHeadlineScale(width: number, height: number) {
  const short = height < 44;
  const wrap = height >= 65;
  const portrait = short ? 14 : wrap ? 18 : height < 51 ? 19 : 22;
  const gap = short ? Math.max(0, Math.min(3, height - 34)) : height < 51 ? 1 : 4;
  const size = short ? 14 : width < 320 ? 15 : 16;
  const line = wrap ? Math.min(23, Math.floor((height - portrait - gap - 2) / 2)) : size + (short ? 4 : 5);
  return { portrait, size, gap, wrap, leading: line - size, weight: '400', name: short || width < 360 ? 12 : 13 } as const;
}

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

// Fraction of a straight leader covered by a team name, including its count.
// Keep the interval rather than just a hit flag so a dense view can leave a
// small gap in the line instead of drawing through text.
function headingOverlap(h: { x: number; y: number; half: number }, x: number, y: number, dx: number, dy: number) {
  if (Math.abs(h.y - y - dy / 2) > Math.abs(dy) / 2 + 9
    || Math.abs(h.x - x - dx / 2) > Math.abs(dx) / 2 + h.half) return;
  const tx = dx ? (h.x - x) / dx : 0;
  const ty = dy ? (h.y - y) / dy : 0;
  const padX = dx ? h.half / Math.abs(dx) : 1;
  const padY = dy ? 9 / Math.abs(dy) : 1;
  const start = Math.max(0, tx - padX, ty - padY);
  const stop = Math.min(1, tx + padX, ty + padY);
  if (start < stop) return { start, stop };
}

// Labels must never consume a star or an existing navigation target. Decline
// both labels when the canvas is too busy, leaving the footer as the entry.
export function exchangeLabels(frame: ProjectedPanorama3DFrame, exchange: FeaturedExchange, headingBottom = 0) {
  const occupied = frame.stars.map(({ x, y, r }) => ({ x, y, half: Math.max(11, r + 5), pad: Math.max(11, r + 5) }));
  for (const d of frame.domains) if (d.showLabel) {
    occupied.push({ x: d.labelX, y: d.labelY, half: d.domain.name.length * 8 + 20, pad: 14 });
  }
  for (const t of frame.teams) if (t.showLabel) {
    occupied.push({ x: t.labelX, y: t.labelY, half: t.team.displayLabel.length * 7 + 20, pad: 13 });
  }
  const headings = occupied.slice(frame.stars.length);
  type Marker = { left: number; top: number; width: number; x: number; y: number; end: number; name: string; iconOnly: boolean };
  // Scan the actual gaps rather than trying fixed side offsets. At the
  // same y every label expands all obstacles by the same width, so one
  // left-to-right sort serves both people.
  occupied.sort((a, b) => (a.x - a.half) - (b.x - b.half));
  const route = frame.arcs.find(a => a.id === exchange.edgeId)?.points;
  function candidates(person: Panorama3DStar, iconOnly: boolean) {
    const anchor = frame.stars.find(s => s.star === person);
    if (!anchor) return [];
    // Two in-flight names get portraits. Include the 21px portrait, gap and padding in the collision bounds.
    const width = iconOnly ? 28 : Math.min(178, 40 + Array.from(person.displayName).reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 14 : 9), 0));
    const { x, y } = anchor;
    const options: (Marker & { cost: number })[] = [];
    for (let dy = -200; dy <= 200; dy += 8) {
      const center = y + dy;
      if (center < Math.max(70, headingBottom + 20) || center > frame.height - 100) continue;
      const gap = (start: number, stop: number) => {
        if (stop - start < width) return;
        const left = Math.max(start, Math.min(stop - width, x - width / 2));
        const end = Math.max(left + 9, Math.min(left + width - 9, x));
        const distance = Math.hypot(end - x, dy);
        if (distance > 200) return;
        // Favour a short, slightly offset leader so it doesn't sit on a star.
        const crossesFlow = route?.some(p => p.x >= left - 5 && p.x <= left + width + 5 && Math.abs(p.y - center) < 20);
        // Prefer a clear leader too. A line through a team count can look like
        // another digit. Keep a crowded option available when no other fits.
        const crossesHeading = headings.some(h => headingOverlap(h, x, y, end - x, dy));
        const cost = distance + Math.abs(left + width / 2 - x) * .12 + (crossesHeading ? 48 : 0)
          + Math.max(0, 40 - Math.abs(dy)) * .65 + (crossesFlow ? 90 : 0);
        options.push({ left, iconOnly, top: center - 14, width, x, y, end, name: person.displayName, cost });
      };
      let start = 12;
      for (const box of occupied) {
        if (Math.abs(box.y - center) >= box.pad + 16) continue;
        gap(start, box.x - box.half);
        start = Math.max(start, box.x + box.half);
      }
      gap(start, frame.width - 12);
    }
    return options.sort((a, b) => a.cost - b.cost);
  }

  // Pick both positions together. A greedy first choice may consume the
  // second employee's only space, particularly inside the same department.
  const place = (icons: boolean) => {
    const from = candidates(exchange.from, icons);
    const to = candidates(exchange.to, icons);
    let best = Infinity;
    let labels: Marker[] = [];
    for (const a of from) {
      if (a.cost >= best) break;
      for (const b of to) {
        const total = a.cost + b.cost;
        if (total >= best) break;
        if (Math.abs(a.top - b.top) < 32 && a.left < b.left + b.width + 6 && b.left < a.left + a.width + 6) continue;
        labels = [a, b];
        best = total;
        break;
      }
    }
    return labels;
  };
  // In a dense view keep the two portraits near their people, with the
  // full names still above the map and available to screen readers.
  let labels = place(false);
  if (!labels.length || labels.some(l => Math.hypot(l.end - l.x, l.top + 14 - l.y) > 138)) {
    const compact = place(true);
    if (compact.length) labels = compact;
  }
  return labels.map(label => {
    const { x, y, end, top } = label;
    const dx = end - x, dy = top + 14 - y;
    const cuts = headings.flatMap(h => headingOverlap(h, x, y, dx, dy) ?? []).sort((a, b) => a.start - b.start);
    const segments: { start: number; stop: number }[] = [];
    let start = 0;
    for (const cut of cuts) {
      if (start < cut.start) segments.push({ start, stop: cut.start });
      start = Math.max(start, cut.stop);
    }
    if (start < 1) segments.push({ start, stop: 1 });
    return { ...label, segments };
  });
}
