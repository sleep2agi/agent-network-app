import assert from 'node:assert/strict';
import { PANORAMA_3D_HOME_CAMERA as home } from './studio-panorama-3d';
import { headingToTeamCard, panoramaControls, zoomPanoramaAt, wheelZoomFactor, pinchPair, zoomScrollOffset } from './studio-zoom';

for (const [width, height] of [[320, 364], [375, 411], [390, 588]]) {
  const closed = panoramaControls(width, height, false);
  assert((closed.hintBottom ?? 0) > 12 + 36, 'legend must clear the zoom row');
  const open = panoramaControls(width, height, true);
  assert.equal(open.hintBottom, null, 'nothing should cover the team entry');
  assert(open.drawerHeight >= 212 && open.drawerHeight <= height - 104);
}
assert.equal(panoramaControls(667, 205, true).drawerHeight, 145);
assert.equal(panoramaControls(844, 220, true).short, true);
assert.equal(panoramaControls(1022, 538, true).hintBottom, 12);
assert.equal(panoramaControls(1022, 538, true).wideDrawer, true);

const card = { left: 220, right: 460, top: 80, bottom: 240 };
for (const [from, target] of [
  [{ x: 152, y: 215 }, { x: 239, y: 228 }],
  [{ x: 514, y: 208 }, { x: 247, y: 231 }],
  [{ x: 332, y: 30 }, { x: 400, y: 90 }],
  [{ x: 180, y: 280 }, { x: 416, y: 82 }],
]) {
  for (let i = 1; i < 50; i++) {
    const p = { x: from.x + (target.x - from.x) * i / 50, y: from.y + (target.y - from.y) * i / 50 };
    if (p.x >= card.left && p.x <= card.right && p.y >= card.top && p.y <= card.bottom) break;
    assert(headingToTeamCard(from, p, card));
  }
}
assert(!headingToTeamCard({ x: 152, y: 215 }, { x: 120, y: 210 }, card));
assert(!headingToTeamCard({ x: 152, y: 215 }, { x: 205, y: 30 }, card));
assert(!headingToTeamCard({ x: 152, y: 215 }, { x: 470, y: 220 }, card));

const near = (a: number, b: number) => assert(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`);
const at = { x: 150, y: 340 };
const panned = { ...home, panX: -20, panY: 55 };
const enlarged = zoomPanoramaAt(panned, 800, 600, 1.5, at);
near(400 + enlarged.panX + (150 - 380) * 1.5, at.x);
near(303 + enlarged.panY + (340 - 358) * 1.5, at.y);
const back = zoomPanoramaAt(enlarged, 800, 600, 1 / 1.5, at);
near(back.panX, panned.panX);
near(back.panY, panned.panY);
near(back.zoom, panned.zoom);

const start = pinchPair({ x: 100, y: 340 }, { x: 200, y: 340 });
const end = pinchPair({ x: 135, y: 360 }, { x: 285, y: 360 });
const moved = zoomPanoramaAt(panned, 800, 600, end.distance / start.distance, start.center, end.center);
near(moved.panX, enlarged.panX + 60);
near(moved.panY, enlarged.panY + 20);
near(zoomPanoramaAt(home, 800, 600, 9, at).zoom, 3.2);
assert.equal(zoomPanoramaAt({ ...enlarged, focusTeamId: 'team' }, 800, 600, .5, at).focusTeamId, null);
assert(wheelZoomFactor(-999, 2, false) < 1.3);
near(wheelZoomFactor(3, 1, false), wheelZoomFactor(48, 0, false));
near(wheelZoomFactor(-8, 0, true) * wheelZoomFactor(8, 0, true), 1);

// The center of a previously letterboxed drawing remains under the zoom button's pivot.
near(zoomScrollOffset(800, 1000, 1, 2, 0, 500), 300);
near(zoomScrollOffset(800, 1000, 2, 1, 300, 500), 0);
near(zoomScrollOffset(800, 600, 1, 1.5, 50, 100), 125);
near(zoomScrollOffset(800, 600, 1, 1.5, 50, 100, 140), 85);
console.log('PASS mouse, pinch, zoom cap, centered and scrolled team map');
