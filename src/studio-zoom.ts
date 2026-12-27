import { clampPanorama3DCamera, type Panorama3DCamera } from './studio-panorama-3d';

export interface StudioPoint { x: number; y: number }
export interface StudioPinch { center: StudioPoint; distance: number }

/** Use the measured map area, after the screen's tabs and toolbar take their space. */
export function panoramaControls(width: number, height: number, drawerOpen: boolean, docked = false) {
  const wideDrawer = width >= 680;
  const short = height < 300;
  // On phones the drawer sits above the zoom row. Keep its action reachable
  // even when 46% would leave no room for a header and scrollable content.
  const drawerHeight = Math.min(Math.max(0, height - (short ? 60 : 104)), Math.max(212, Math.round(height * .46)));
  // The docked workspace leaves at least 396 dp beside the activity rail.
  // Keep the key in the same 52 dp footer as zoom, clear of the last teams.
  const compactDock = docked && width < 640;
  const stacked = !docked && width < 640;
  const hintBottom = stacked && (drawerOpen || short) ? null : stacked ? 58 : 12;
  return { wideDrawer, short, drawerHeight, hintBottom, compactDock };
}

type Region = { left: number; top: number; width: number; height: number };

/** Keep the team preview near its trigger without covering a handoff.
 * Only the two name tags and the footer are reserved, never the full roster. */
export function teamCardPosition(
  anchor: { anchorX: number; anchorY: number; clusterR: number },
  height: number, rightLimit: number, availableHeight: number, reserved: Region[],
) {
  const width = 260;
  const offset = Math.min(56, Math.max(22, anchor.clusterR * .86)) + 14;
  const right = anchor.anchorX + offset, left = anchor.anchorX - offset - width;
  const maxTop = Math.max(4, availableHeight - height - 48);
  const minTop = Math.min(54, maxTop);
  const top = Math.max(minTop, Math.min(maxTop, anchor.anchorY - height * .48));
  const sides = right + width <= rightLimit ? [right, left] : [left, right];
  const gap = 8;
  const rows = [top, ...reserved.flatMap(r => [r.top - height - gap, r.top + r.height + gap])];
  rows.sort((a, b) => Math.abs(a - top) - Math.abs(b - top));
  for (const y of rows) {
    if (y < minTop || y > maxTop) continue;
    for (const x of sides) {
      if (x < 14 || x + width > rightLimit) continue;
      if (reserved.every(r => x + width + gap <= r.left || x >= r.left + r.width + gap
        || y + height + gap <= r.top || y >= r.top + r.height + gap)) {
        return { left: x, top: y, width };
      }
    }
  }
  // On very small screens neither side may fit. Keep the preview reachable.
  return { left: Math.max(14, Math.min(rightLimit - width, sides[0])), top, width };
}

/** A pointer can leave a small team label before it reaches its popover.
 * Keep the path to either visible edge open, independent of pointer speed.
 * This only retains hover. It never intercepts a click on the canvas. */
export function headingToTeamCard(
  from: StudioPoint, to: StudioPoint, card: { left: number; right: number; top: number; bottom: number },
) {
  const crosses = (start: number, next: number, edge: number, a: number, b: number, low: number, high: number) => {
    const fraction = (next - start) / (edge - start);
    if (fraction < 0 || fraction > 1) return false;
    // A little room for a natural arc and integer pointer coordinates.
    return b >= a + (low - a) * fraction - 7 && b <= a + (high - a) * fraction + 7;
  };
  const x = from.x < card.left ? card.left : from.x > card.right ? card.right : null;
  const y = from.y < card.top ? card.top : from.y > card.bottom ? card.bottom : null;
  return (x !== null && crosses(from.x, to.x, x, from.y, to.y, card.top, card.bottom))
    || (y !== null && crosses(from.y, to.y, y, from.x, to.x, card.left, card.right));
}

export function pinchPair(a: StudioPoint, b: StudioPoint): StudioPinch {
  return {
    center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    distance: Math.max(12, Math.hypot(a.x - b.x, a.y - b.y)),
  };
}

/** DOM_DELTA_LINE and DOM_DELTA_PAGE vary with platform. Cap one event, not a whole gesture. */
export function wheelZoomFactor(deltaY: number, mode: number, pinch: boolean): number {
  const delta = deltaY * (mode === 1 ? 16 : mode === 2 ? 160 : 1);
  return Math.exp(Math.max(-0.25, Math.min(0.25, -delta * (pinch ? 0.008 : 0.0018))));
}

/** Same projection origin as projectPanorama3DFrame. Project the original focal point
 * to the new midpoint, even when the gesture simultaneously pans and hits a zoom limit. */
export function zoomPanoramaAt(
  cam: Panorama3DCamera, width: number, height: number, factor: number,
  from: StudioPoint, to: StudioPoint = from,
): Panorama3DCamera {
  const { zoom } = clampPanorama3DCamera({ ...cam, zoom: cam.zoom * factor });
  const ratio = zoom / cam.zoom;
  const x = width * .5, y = height * .505;
  return clampPanorama3DCamera({
    ...cam, zoom,
    panX: to.x - x - (from.x - x - cam.panX) * ratio,
    panY: to.y - y - (from.y - y - cam.panY) * ratio,
    focusTeamId: zoom <= 1.16 ? null : cam.focusTeamId,
  });
}

/** An undersized map is centered by its ScrollView. Its margins are not part of the drawing. */
export function zoomScrollOffset(
  size: number, viewport: number, scale: number, next: number, offset: number, from: number, to: number = from,
): number {
  const before = size * scale, after = size * next;
  const local = offset + from - Math.max(0, (viewport - before) / 2);
  return Math.max(0, Math.min(after - viewport, local * next / scale - to));
}
