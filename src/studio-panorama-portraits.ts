import type { ProjectedStar3D } from './studio-panorama-3d';

type Box = { x: number; y: number; w: number; h: number };

export function maxPortraitRadius(zoom: number) {
  return Math.min(18, Math.round(11 + (zoom - 1.32) * 5));
}

// The base map always owns every point. Photos only use the free space
// around a point, without displacing a teammate or changing the grade scale.
export function placePortraits(
  stars: readonly ProjectedStar3D[], width: number, height: number, zoom: number,
  teamIds: ReadonlySet<string>, labels: readonly Box[], priority?: ReadonlySet<string>,
) {
  const radii = new Map<ProjectedStar3D, number>();
  const close = zoom >= 2.15;
  const limit = close ? 36 : 20;
  const maxRadius = maxPortraitRadius(zoom);
  // One cell spans two maximum-size photos plus clearance. Checking
  // adjacent cells also accounts for dots just outside the viewport.
  const cell = 48;
  const cols = Math.ceil(width / cell) + 4;
  const grid = new Map<number, ProjectedStar3D[]>();
  const candidates: { point: ProjectedStar3D; score: number; key: number }[] = [];
  for (const point of stars) {
    const { x, y, star } = point;
    if (x < -cell || y < -cell || x > width + cell || y > height + cell) continue;
    const key = Math.floor(x / cell) + cols * Math.floor(y / cell);
    const others = grid.get(key);
    if (others) others.push(point);
    else grid.set(key, [point]);
    if (x < maxRadius + 4 || x > width - maxRadius - 4 || y < 52 + maxRadius || y > height - 58 - maxRadius) continue;
    if (teamIds.size && !teamIds.has(star.teamId)) continue;
    const pinned = priority?.has(star.nodeId);
    const busy = star.visualStatus === 'working' || star.isInteracting;
    if (!pinned && !busy && !close && star.isUngrouped) continue;
    const rank = pinned ? 7 : busy ? 6 : star.visualStatus === 'offline' ? 0 : star.isUngrouped ? 1 : star.gradeRank + 1;
    const distance = ((x - width / 2) / width) ** 2 + ((y - height / 2) / height) ** 2;
    candidates.push({ point, key, score: rank - distance });
  }
  candidates.sort((a, b) => b.score - a.score);
  for (const { point, key } of candidates) {
    if (radii.size >= limit) break;
    let r = maxRadius;
    for (let row = key - cols; row <= key + cols && r >= 9; row += cols) {
      for (let k = row - 1; k <= row + 1 && r >= 9; k++) {
        const points = grid.get(k);
        if (!points) continue;
        for (const other of points) {
          if (other === point) continue;
          const gap = Math.hypot(point.x - other.x, point.y - other.y);
          const adjacent = radii.get(other);
          r = Math.min(r, Math.floor(gap - (adjacent ? adjacent + 9 : other.r + 2)));
        }
      }
    }
    for (const b of labels) {
      if (r < 9) break;
      const room = Math.max(Math.abs(point.x - b.x) - b.w / 2, Math.abs(point.y - b.y) - b.h / 2);
      r = Math.min(r, Math.floor(room - 2));
    }
    if (r >= 9) radii.set(point, r);
  }
  return radii;
}
