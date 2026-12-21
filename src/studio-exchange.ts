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

// Only use the empty space between the legend and the camera controls. In a
// short window keep every employee clickable, even at the bottom of the ring.
export function exchangePosition(frame: Pick<ProjectedPanorama3DFrame, 'width' | 'height' | 'stars'>) {
  if (frame.width < 930 || frame.height < 460) return;
  const width = Math.min(594, frame.width - 535);
  const left = Math.max(320, (frame.width - width) / 2);
  const bottom = 7;
  let free = frame.height - bottom;
  for (const pt of frame.stars) {
    if (pt.x >= left - 12 && pt.x <= left + width + 12) {
      free = Math.min(free, frame.height - bottom - pt.y - pt.r - 8);
    }
  }
  if (free < 40) return;
  return { left, bottom, width, height: Math.min(Math.floor(free), 64) };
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
export function exchangeLabels(frame: ProjectedPanorama3DFrame, exchange: FeaturedExchange) {
  const occupied = frame.stars.map(({ x, y, r }) => ({ x, y, half: Math.max(11, r + 5), pad: Math.max(11, r + 5) }));
  for (const d of frame.domains) if (d.showLabel) {
    occupied.push({ x: d.labelX, y: d.labelY, half: d.domain.name.length * 8 + 20, pad: 14 });
  }
  for (const t of frame.teams) if (t.showLabel) {
    occupied.push({ x: t.labelX, y: t.labelY, half: t.team.displayLabel.length * 7 + 20, pad: 13 });
  }
  const headings = occupied.slice(frame.stars.length);
  type Marker = { left: number; top: number; width: number; x: number; y: number; end: number; name: string };
  // Scan the actual gaps rather than trying fixed side offsets. At the
  // same y every label expands all obstacles by the same width, so one
  // left-to-right sort serves both people.
  occupied.sort((a, b) => (a.x - a.half) - (b.x - b.half));
  const route = frame.arcs.find(a => a.id === exchange.edgeId)?.points;
  function candidates(person: Panorama3DStar) {
    const anchor = frame.stars.find(s => s.star === person);
    if (!anchor) return [];
    // Two in-flight names get portraits. Include the 21px portrait, gap and padding in the collision bounds.
    const width = Math.min(178, 40 + Array.from(person.displayName).reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 14 : 9), 0));
    const { x, y } = anchor;
    const options: (Marker & { cost: number })[] = [];
    for (let dy = -200; dy <= 200; dy += 8) {
      const center = y + dy;
      if (center < 70 || center > frame.height - 100) continue;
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
        options.push({ left, top: center - 14, width, x, y, end, name: person.displayName, cost });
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
  const from = candidates(exchange.from);
  const to = candidates(exchange.to);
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
