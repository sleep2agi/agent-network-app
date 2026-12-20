import { parseStudioTimestampMs, type StudioHandoffEntry } from './studio-hud-board-model';
import { sampleSvgPathPoints, type StudioSankeyLink } from './studio-canvas-model';

export type TransferRoute = Pick<StudioSankeyLink, 'fromNodeId' | 'toNodeId' | 'pathD' | 'action'>;
export type Transfer = {
  key: string;
  phase: StudioHandoffEntry['phase'];
  path: string;
  points: Array<{ x: number; y: number }>;
};

// The live-flow poll is 15 s apart. Ignore old records, including the
// contents of the first snapshot and entries returning after a long outage.
const maxAgeMs = 22_000;
export function newTransfers(
  entries: readonly StudioHandoffEntry[], routes: readonly TransferRoute[], seen: Map<string, number>,
  now: number, baseline: boolean,
): Transfer[] {
  const result: Transfer[] = [];
  const busy = new Set<string>();
  for (const [key, at] of seen) if (now - at > maxAgeMs) seen.delete(key);
  for (const entry of entries) {
    const { id, sourceId: from, targetId: to, phase } = entry;
    const at = parseStudioTimestampMs(entry.rawAt);
    if (!Number.isFinite(at) || at > now || now - at > maxAgeMs) continue;
    const key = JSON.stringify([id, phase]);
    if (seen.has(key)) continue;
    seen.set(key, at);
    if (baseline || !from || !to || from === to || result.length === 3 ||
        phase === 'failed' || phase === 'other' || busy.has(from) || busy.has(to)) continue;
    const route = routes.find(r => r.fromNodeId === from && r.toNodeId === to && r.action !== 'hierarchy');
    if (!route?.pathD) continue;
    const points = sampleSvgPathPoints(route.pathD, 48);
    if (points.length < 2) continue;
    busy.add(from);
    busy.add(to);
    result.push({ key, phase, path: route.pathD, points });
  }
  return result;
}

export function transferPoint(points: Transfer['points'], t: number) {
  const index = Math.max(0, Math.min(1, t)) * (points.length - 1);
  const a = points[Math.floor(index)], b = points[Math.ceil(index)];
  const p = index - Math.floor(index);
  return { x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p };
}
