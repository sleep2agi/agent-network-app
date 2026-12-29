// #6997 PR2/2 — Floating WeChat-style draggable edge-snapping call capsule tests.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { mock } from 'bun:test';

import type { HubConfig } from './api';
import type { GlobalCallSnapshot } from './global-call-model';
import {
  clampPillPosition,
  createPillDragHandlers,
  defaultPillPosition,
  DRAG_THRESHOLD_PX,
  floatingPillStatusKey,
  isDragGesture,
  PILL_BOTTOM_CLEARANCE,
  PILL_EDGE_MARGIN,
  PILL_HEIGHT,
  PILL_TOP_CLEARANCE,
  PILL_WIDTH,
  reclampPillOnResize,
  snapPillToEdge,
  type FloatingPillBounds,
} from './floating-call-pill-model';

const cfg: HubConfig = {
  serverUrl: 'https://hub.example.com',
  token: 'utok_a',
  username: 'alice',
  networkId: 'net_1',
  profileId: 'p1',
};

// ── 1. Geometry, safe-area clamping, snapping & resize ───────────────────
{
  const phoneBounds: FloatingPillBounds = { width: 390, height: 844, topInset: 47, bottomInset: 34 };
  const def = defaultPillPosition(phoneBounds);
  assert.equal(def.side, 'right');
  assert.equal(def.x, 390 - PILL_EDGE_MARGIN - PILL_WIDTH);
  assert.ok(def.y >= 47 + PILL_TOP_CLEARANCE, 'default y clears notch + top header');
  assert.ok(def.y + PILL_HEIGHT <= 844 - 34 - PILL_BOTTOM_CLEARANCE, 'default y clears bottom tab bar + safe area');

  // Out-of-bounds drag gets clamped tightly inside safe viewport rect
  const topLeft = clampPillPosition(-100, -50, phoneBounds);
  assert.equal(topLeft.x, PILL_EDGE_MARGIN);
  assert.equal(topLeft.y, 47 + PILL_TOP_CLEARANCE);

  const botRight = clampPillPosition(999, 9999, phoneBounds);
  assert.equal(botRight.x, 390 - PILL_EDGE_MARGIN - PILL_WIDTH);
  assert.equal(botRight.y, 844 - 34 - PILL_BOTTOM_CLEARANCE - PILL_HEIGHT);

  // Snap to left / right by midpoint
  assert.equal(snapPillToEdge(40, 220, phoneBounds).side, 'left');
  assert.equal(snapPillToEdge(40, 220, phoneBounds).x, PILL_EDGE_MARGIN);
  assert.equal(snapPillToEdge(200, 220, phoneBounds).side, 'right');
  assert.equal(snapPillToEdge(200, 220, phoneBounds).x, 390 - PILL_EDGE_MARGIN - PILL_WIDTH);

  // Snap by velocity flick overrides midpoint
  assert.equal(snapPillToEdge(160, 220, phoneBounds, -0.8).side, 'left');
  assert.equal(snapPillToEdge(20, 220, phoneBounds, 0.8).side, 'right');

  // Resize / orientation change keeps edge side and clamps y into new height
  const landscape: FloatingPillBounds = { width: 844, height: 390, topInset: 0, bottomInset: 21, leftInset: 44, rightInset: 44 };
  const reclamped = reclampPillOnResize({ x: 390 - PILL_EDGE_MARGIN - PILL_WIDTH, y: 650, side: 'right' }, landscape);
  assert.equal(reclamped.side, 'right');
  assert.equal(reclamped.x, 844 - 44 - PILL_EDGE_MARGIN - PILL_WIDTH);
  assert.ok(reclamped.y <= 390 - 21 - PILL_BOTTOM_CLEARANCE - PILL_HEIGHT);

  // Drag vs tap threshold
  assert.equal(isDragGesture(0, 0), false);
  assert.equal(isDragGesture(DRAG_THRESHOLD_PX - 1, 0), false);
  assert.equal(isDragGesture(DRAG_THRESHOLD_PX, 0), true);
  assert.equal(isDragGesture(4, 5), true);

  // Status keys
  assert.equal(floatingPillStatusKey({ muted: true, output: 'idle', input: 'listening' }), 'call.floating.muted');
  assert.equal(floatingPillStatusKey({ muted: false, output: 'speaking', input: 'listening' }), 'call.floating.speaking');
  assert.equal(floatingPillStatusKey({ muted: false, output: 'idle', input: 'sending' }), 'call.floating.thinking');
  assert.equal(floatingPillStatusKey({ muted: false, output: 'idle', input: 'listening' }), 'call.floating.live');
}

// ── 2. Drag handler factory: tap pass-through, drag clamp, snap & click suppression ──
{
  const bounds: FloatingPillBounds = { width: 1200, height: 800, topInset: 0, bottomInset: 0 };
  let pos = defaultPillPosition(bounds);
  const moves: Array<{ x: number; y: number }> = [];
  const snaps: Array<{ x: number; y: number; side: 'left' | 'right' }> = [];
  const dragStates: boolean[] = [];

  const handlers = createPillDragHandlers({
    getBounds: () => bounds,
    getPosition: () => pos,
    onDragChange: dragging => { dragStates.push(dragging); },
    onMove: next => { pos = next; moves.push({ x: next.x, y: next.y }); },
    onSnap: next => { pos = next; snaps.push(next); },
  });

  // Small tap jitter must NOT hijack responder
  assert.equal(handlers.onStartShouldSetPanResponder(), false);
  assert.equal(handlers.onMoveShouldSetPanResponder(undefined, { dx: 2, dy: 2 }), false);
  assert.equal(handlers.onMoveShouldSetPanResponderCapture(undefined, { dx: 3, dy: 3 }), false);

  // Drag >= threshold claims responder and refuses termination
  assert.equal(handlers.onMoveShouldSetPanResponderCapture(undefined, { dx: -24, dy: 12 }), true);
  assert.equal(handlers.onPanResponderTerminationRequest(), false);

  handlers.onPanResponderGrant();
  handlers.onPanResponderMove(undefined, { dx: -700, dy: 120 });
  assert.equal(moves.length, 1);
  assert.ok(pos.x >= PILL_EDGE_MARGIN);
  handlers.onPanResponderRelease(undefined, { dx: -700, dy: 120, vx: -0.2 });
  assert.equal(snaps.length, 1);
  assert.equal(snaps[0].side, 'left');
  assert.equal(snaps[0].x, PILL_EDGE_MARGIN);
  assert.deepEqual(dragStates, [true, false]);
  assert.equal(handlers.recentlyDragged(), true, 'post-drag synthetic click is suppressed');
}

// ── 3. GlobalCallProvider + FloatingCallPill show/hide & actions ─────────
let mockSnap: GlobalCallSnapshot | null = null;
const snapListeners = new Set<() => void>();
const notifySnap = () => { for (const fn of [...snapListeners]) fn(); };
let toggleMuteCount = 0;
let endCallCount = 0;
const minimizedCalls: boolean[] = [];
const openedChats: Array<{ alias: string; networkId?: string | null }> = [];
const pressHandlers = new Map<string, () => void>();

mock.module('react-native', () => {
  const View = ({ testID, children }: any) => createElement('div', { 'data-testid': testID }, children);
  const Text = ({ testID, children }: any) => createElement('span', { 'data-testid': testID }, children);
  const Pressable = ({ testID, onPress, children, accessibilityLabel }: any) => {
    if (testID && typeof onPress === 'function') pressHandlers.set(testID, onPress);
    return createElement('button', { 'data-testid': testID, 'aria-label': accessibilityLabel }, typeof children === 'function' ? children({ pressed: false, hovered: false }) : children);
  };
  class AnimatedValue {
    constructor(public value = 0) {}
    setValue(v: number) { this.value = v; }
  }
  class AnimatedValueXY {
    x: AnimatedValue;
    y: AnimatedValue;
    constructor(v = { x: 0, y: 0 }) { this.x = new AnimatedValue(v.x); this.y = new AnimatedValue(v.y); }
    setValue(v: { x: number; y: number }) { this.x.setValue(v.x); this.y.setValue(v.y); }
    getTranslateTransform() { return []; }
  }
  return {
    Platform: { OS: 'web', select: (o: any) => o.web ?? o.default },
    StyleSheet: { create: (s: any) => s, flatten: (s: any) => s },
    View,
    Text,
    Pressable,
    Animated: {
      View,
      Value: AnimatedValue,
      ValueXY: AnimatedValueXY,
      timing: () => ({ start: () => {}, stop: () => {} }),
      spring: () => ({ start: () => {}, stop: () => {} }),
      loop: () => ({ start: () => {}, stop: () => {} }),
      sequence: () => ({ start: () => {}, stop: () => {} }),
    },
    PanResponder: { create: (cfgObj: any) => ({ panHandlers: cfgObj }) },
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => true,
      addEventListener: () => ({ remove: () => {} }),
    },
    useWindowDimensions: () => ({ width: 390, height: 844 }),
  };
});

mock.module('./ui-text', () => ({
  Text: ({ testID, children }: any) => createElement('span', { 'data-testid': testID }, children),
}));
mock.module('./icons', () => ({
  Ionicons: ({ name }: any) => createElement('i', { 'data-icon': name }),
}));
mock.module('./DialogFrame', () => ({
  default: ({ testID, children }: any) => createElement('div', { 'data-testid': testID }, children),
}));
mock.module('./AliasAvatar', () => ({
  default: ({ alias }: { alias: string }) => createElement('span', { 'data-avatar': alias }),
}));
mock.module('react-native-safe-area-context', () => ({
  SafeAreaInsetsContext: { _currentValue: { top: 47, bottom: 34, left: 0, right: 0 } },
}));
mock.module('./useAgentCall', () => ({
  getGlobalCallSnapshot: () => mockSnap,
  subscribeGlobalCall: (fn: () => void) => { snapListeners.add(fn); return () => { snapListeners.delete(fn); }; },
  setGlobalCallHostEnabled: () => {},
  endGlobalCallForAccountChange: () => {},
  toggleGlobalCallMute: () => {
    toggleMuteCount++;
    if (mockSnap) {
      mockSnap = { ...mockSnap, view: { ...mockSnap.view, muted: !mockSnap.view.muted } };
      notifySnap();
    }
  },
  setGlobalCallMinimized: (m: boolean) => {
    minimizedCalls.push(m);
    if (mockSnap) {
      mockSnap = { ...mockSnap, minimized: m };
      notifySnap();
    }
  },
  endGlobalCall: () => {
    endCallCount++;
    mockSnap = null;
    notifySnap();
  },
}));

const { GlobalCallProvider } = await import('./GlobalCallHost');

const activeSnap = (overrides: Partial<GlobalCallSnapshot> = {}): GlobalCallSnapshot => ({
  target: { cfg, alias: 'alpha', nodeId: 'n_alpha', networkId: 'net_1', since: Date.now() - 65_000 },
  mounted: false,
  minimized: false,
  view: { since: Date.now() - 65_000, muted: false, quiet: false, input: 'listening', output: 'idle' } as any,
  ...overrides,
});

const renderHost = (currentRoute: { screen: string; alias?: string | null }) => {
  pressHandlers.clear();
  return renderToStaticMarkup(
    createElement(GlobalCallProvider, {
      cfg,
      enabled: true,
      currentRoute,
      onOpenCallChat: (alias: string, networkId?: string | null) => { openedChats.push({ alias, networkId }); },
      children: createElement('div', null),
    }),
  );
};

// 3a. On own chat + mounted + not minimized -> floating pill is hidden
mockSnap = activeSnap({ mounted: true, minimized: false });
assert.equal(renderHost({ screen: 'chat', alias: 'alpha' }).includes('data-testid="floating-call-pill"'), false, 'hidden on own chat');

// 3b. Navigate away to Tasks tab -> floating pill shows with alias, mm:ss timer, mute & hangup
mockSnap = activeSnap({ mounted: false, minimized: false });
const tasksHtml = renderHost({ screen: 'tasks', alias: null });
assert.equal(tasksHtml.includes('data-testid="floating-call-pill"'), true, 'visible on tasks tab');
assert.equal(tasksHtml.includes('alpha'), true, 'shows agent alias');
assert.match(tasksHtml, /data-testid="floating-call-timer">\d{2}:\d{2}</, 'renders mm:ss timer');

// 3c. Mute button toggles mute
pressHandlers.get('floating-call-mute')?.();
assert.equal(toggleMuteCount, 1);
assert.equal(mockSnap?.view.muted, true);

// 3d. Tapping pill body jumps back to original chat & clears minimized
pressHandlers.get('floating-call-return')?.();
assert.deepEqual(openedChats, [{ alias: 'alpha', networkId: 'net_1' }]);
assert.equal(minimizedCalls.at(-1), false);

// 3e. Returning to original chat (mounted=true, minimized=false) auto-hides floating pill
mockSnap = activeSnap({ mounted: true, minimized: false });
assert.equal(renderHost({ screen: 'chat', alias: 'alpha' }).includes('data-testid="floating-call-pill"'), false, 'auto-hidden on return');

// 3f. Minimized on own chat -> shows floating pill; hangup ends call & hides pill
mockSnap = activeSnap({ mounted: true, minimized: true });
assert.equal(renderHost({ screen: 'chat', alias: 'alpha' }).includes('data-testid="floating-call-pill"'), true, 'visible when minimized');
pressHandlers.get('floating-call-hangup')?.();
assert.equal(endCallCount, 1);
assert.equal(renderHost({ screen: 'chat', alias: 'alpha' }).includes('data-testid="floating-call-pill"'), false, 'hidden after hangup');

// ── 4. Hygiene & wiring contracts ────────────────────────────────────────
{
  const modelSrc = fs.readFileSync('src/floating-call-pill-model.ts', 'utf8');
  const pillSrc = fs.readFileSync('src/FloatingCallPill.tsx', 'utf8');
  const appSrc = fs.readFileSync('App.tsx', 'utf8');
  assert.equal(/console\./.test(modelSrc), false, 'floating-call-pill-model.ts has zero console.*');
  assert.equal(/console\./.test(pillSrc), false, 'FloatingCallPill.tsx has zero console.*');
  assert.ok(pillSrc.includes('isReduceMotionEnabled'), 'FloatingCallPill respects prefers-reduced-motion');
  assert.ok(/useMemo\(\(\)\s*=>\s*PanResponder\.create\(/.test(pillSrc) && pillSrc.includes('), [])'), 'PanResponder created once with empty deps');
  assert.ok(appSrc.includes('currentRoute='), 'App.tsx passes currentRoute to GlobalCallProvider');
}

console.log('PASS #6997 PR2: floating call capsule geometry, drag/snap, show/hide, mute/return/hangup & hygiene verified');
