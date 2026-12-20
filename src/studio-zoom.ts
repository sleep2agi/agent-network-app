import { clampPanorama3DCamera, type Panorama3DCamera } from './studio-panorama-3d';

export interface StudioPoint { x: number; y: number }
export interface StudioPinch { center: StudioPoint; distance: number }

/** Use the measured map area, after the screen's tabs and toolbar take their space. */
export function panoramaControls(width: number, height: number, drawerOpen: boolean) {
  const wideDrawer = width >= 680;
  const short = height < 300;
  // On phones the drawer sits above the zoom row. Keep its action reachable
  // even when 46% would leave no room for a header and scrollable content.
  const drawerHeight = Math.min(Math.max(0, height - (short ? 60 : 104)), Math.max(212, Math.round(height * .46)));
  const stacked = width < 640;
  const hintBottom = stacked && (drawerOpen || short) ? null : stacked ? 58 : 12;
  return { wideDrawer, short, drawerHeight, hintBottom };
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
