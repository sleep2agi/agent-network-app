// #6997 PR2/2 — Pure geometry, clamping, edge-snapping & drag-vs-tap model for the floating call pill.
import type { LiveView } from './call-session';

export const PILL_WIDTH = 236;
export const PILL_HEIGHT = 56;
export const PILL_EDGE_MARGIN = 12;
export const PILL_TOP_CLEARANCE = 56;
export const PILL_BOTTOM_CLEARANCE = 64;
export const DRAG_THRESHOLD_PX = 6;
const FLICK_VELOCITY = 0.35;
const POST_DRAG_CLICK_GUARD_MS = 180;

export interface FloatingPillBounds {
  width: number;
  height: number;
  topInset: number;
  bottomInset: number;
  leftInset?: number;
  rightInset?: number;
  pillWidth?: number;
  pillHeight?: number;
}

export interface FloatingPillPosition {
  x: number;
  y: number;
  side: 'left' | 'right';
}

export interface PillPlayableRect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  pillW: number;
  pillH: number;
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(Math.max(n, lo), hi);

export function pillPlayableRect(bounds: FloatingPillBounds): PillPlayableRect {
  const left = Math.max(0, bounds.leftInset ?? 0);
  const right = Math.max(0, bounds.rightInset ?? 0);
  const top = Math.max(0, bounds.topInset);
  const bottom = Math.max(0, bounds.bottomInset);
  const availW = Math.max(120, bounds.width - left - right - PILL_EDGE_MARGIN * 2);
  const pillW = Math.min(bounds.pillWidth ?? PILL_WIDTH, availW);
  const pillH = bounds.pillHeight ?? PILL_HEIGHT;
  const minX = left + PILL_EDGE_MARGIN;
  const maxX = Math.max(minX, bounds.width - right - PILL_EDGE_MARGIN - pillW);
  const minY = top + PILL_TOP_CLEARANCE;
  const maxY = Math.max(minY, bounds.height - bottom - PILL_BOTTOM_CLEARANCE - pillH);
  return { minX, maxX, minY, maxY, pillW, pillH };
}

export function defaultPillPosition(bounds: FloatingPillBounds): FloatingPillPosition {
  const rect = pillPlayableRect(bounds);
  return { x: rect.maxX, y: clamp(rect.minY + 12, rect.minY, rect.maxY), side: 'right' };
}

export function clampPillPosition(x: number, y: number, bounds: FloatingPillBounds): FloatingPillPosition {
  const rect = pillPlayableRect(bounds);
  const cx = clamp(x, rect.minX, rect.maxX);
  const cy = clamp(y, rect.minY, rect.maxY);
  const side = cx + rect.pillW / 2 < bounds.width / 2 ? 'left' : 'right';
  return { x: cx, y: cy, side };
}

export function snapPillToEdge(x: number, y: number, bounds: FloatingPillBounds, vx = 0): FloatingPillPosition {
  const rect = pillPlayableRect(bounds);
  const cy = clamp(y, rect.minY, rect.maxY);
  const side: 'left' | 'right' = vx <= -FLICK_VELOCITY
    ? 'left'
    : vx >= FLICK_VELOCITY
      ? 'right'
      : (x + rect.pillW / 2 < bounds.width / 2 ? 'left' : 'right');
  return { x: side === 'left' ? rect.minX : rect.maxX, y: cy, side };
}

export function reclampPillOnResize(pos: FloatingPillPosition, bounds: FloatingPillBounds): FloatingPillPosition {
  const rect = pillPlayableRect(bounds);
  return {
    x: pos.side === 'left' ? rect.minX : rect.maxX,
    y: clamp(pos.y, rect.minY, rect.maxY),
    side: pos.side,
  };
}

export const isDragGesture = (dx: number, dy: number): boolean => Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX;

export function floatingPillStatusKey(view: Pick<LiveView, 'muted' | 'output' | 'input'>): string {
  if (view.muted) return 'call.floating.muted';
  if (view.output === 'speaking') return 'call.floating.speaking';
  if (view.input === 'recognizing' || view.input === 'sending') return 'call.floating.thinking';
  return 'call.floating.live';
}

export type PillDragGesture = { dx: number; dy: number; vx?: number };

export function createPillDragHandlers(deps: {
  getBounds: () => FloatingPillBounds;
  getPosition: () => FloatingPillPosition;
  onDragChange: (dragging: boolean) => void;
  onMove: (pos: FloatingPillPosition) => void;
  onSnap: (pos: FloatingPillPosition) => void;
}) {
  let start: FloatingPillPosition = deps.getPosition();
  let lastDragEndAt = 0;

  const setWebSelectionLocked = (locked: boolean) => {
    const body = (globalThis as { document?: { body?: { style?: { userSelect?: string } } } }).document?.body;
    if (body?.style) body.style.userSelect = locked ? 'none' : '';
  };

  const finish = (gesture?: PillDragGesture) => {
    setWebSelectionLocked(false);
    deps.onDragChange(false);
    lastDragEndAt = Date.now();
    const cur = gesture
      ? { x: start.x + gesture.dx, y: start.y + gesture.dy }
      : deps.getPosition();
    deps.onSnap(snapPillToEdge(cur.x, cur.y, deps.getBounds(), gesture?.vx ?? 0));
  };

  const shouldClaim = (_evt?: unknown, g?: PillDragGesture) => !!g && isDragGesture(g.dx, g.dy);

  return {
    recentlyDragged: () => Date.now() - lastDragEndAt < POST_DRAG_CLICK_GUARD_MS,
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: shouldClaim,
    onMoveShouldSetPanResponderCapture: shouldClaim,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      start = deps.getPosition();
      setWebSelectionLocked(true);
      deps.onDragChange(true);
    },
    onPanResponderMove: (_evt?: unknown, g?: PillDragGesture) => {
      if (!g) return;
      deps.onMove(clampPillPosition(start.x + g.dx, start.y + g.dy, deps.getBounds()));
    },
    onPanResponderRelease: (_evt?: unknown, g?: PillDragGesture) => finish(g),
    onPanResponderTerminate: () => finish(),
  };
}
