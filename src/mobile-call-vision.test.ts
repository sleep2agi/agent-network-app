import { strict as assert } from 'node:assert';
import { mock } from 'bun:test';
import { prepareTurnVisionDelivery } from './call-vision-delivery';
import type { MobileFrameIO } from './mobile-call-vision';

mock.module('react-native', () => ({ Platform: { OS: 'android' } }));
const { createMobileCallVision } = await import('./mobile-call-vision');
const removed: string[] = [];
let visible = true;
let uploads = 0;
let misses = 0;
let shots = 0;
const source = { uri: 'file:///capture.jpg', width: 1080, height: 1920 };
const io: MobileFrameIO = {
  visible: () => visible,
  capture: async () => { shots++; return source; },
  encode: async (uri, width, height) => {
    assert.equal(uri, source.uri);
    return { uri: 'file:///scaled.jpg', width, height, base64: 'QUJD' };
  },
  remove: async uri => { removed.push(uri); },
  upload: async () => {
    uploads++;
    return { type: 'file', file_id: 'frame-one', name: 'photo.jpg', mime: 'image/jpeg', size: 3 };
  },
  onMiss: () => { misses++; },
};
const bridge = createMobileCallVision(io);
const opts = { text: '这里是什么', bridge, canRealtime: true, canHubVision: true };
assert.equal(shots, 0);
const live = await prepareTurnVisionDelivery(opts);
assert.equal(live.kind, 'hub_realtime');
assert.deepEqual(live.visionFrame, { source: 'camera', file_id: 'frame-one', mime: 'image/jpeg', width: 540, height: 960 });
assert.equal(live.frame.bytes, 3);
assert.deepEqual(removed, ['file:///scaled.jpg', source.uri]);
assert.equal(shots, 1);
const oldHub = await prepareTurnVisionDelivery({ ...opts, canHubVision: false });
assert.equal(oldHub.kind, 'hub_realtime_no_vision');
assert.equal(uploads, 1);
const legacy = await prepareTurnVisionDelivery({ ...opts, canRealtime: false });
assert.equal(legacy.kind, 'legacy_task');
assert.equal(legacy.attachments?.[0].file_id, 'frame-one');
visible = false;
assert.equal((await prepareTurnVisionDelivery(opts)).kind, 'none');
assert.equal(shots, 3);
visible = true;
const switched = createMobileCallVision(io);
assert.equal(await switched.uploadFrame!(live.frame), null, 'never re-upload another camera session');
const sizes: number[] = [];
const reduced = createMobileCallVision({
  ...io,
  encode: async (_, w, h) => {
    sizes.push(h);
    return { uri: 'file:///try-' + h, width: w, height: h, base64: h > 640 ? 'A'.repeat(164000) : 'AQ==' };
  },
});
assert.equal((await reduced.captureFrame())?.bytes, 1);
assert.deepEqual(sizes, [960, 640]);
assert.deepEqual(removed.slice(-3), ['file:///try-960', 'file:///try-640', source.uri]);
const tooBig = createMobileCallVision({
  ...io, encode: async () => ({ ...source, uri: 'file:///huge', base64: 'A'.repeat(164000) }),
});
assert.equal(await tooBig.captureFrame(), null);
assert.equal(misses, 1);
const interrupted = createMobileCallVision({ ...io, encode: async () => { throw new Error('interrupted'); } });
assert.equal(await interrupted.captureFrame(), null);
assert.equal(removed.at(-1), source.uri);
assert.equal(misses, 2);
const late = bridge.captureFrame();
assert.equal(await bridge.captureFrame(), null, 'one outstanding native capture');
bridge.close();
assert.equal(await late, null);
assert.equal(removed.at(-1), source.uri);
assert.equal(bridge.isActive(), false);
for (const canRealtime of [true, false]) {
  const closing = createMobileCallVision({ ...io, upload: async () => { closing.close(); return null; } });
  const outcome = await prepareTurnVisionDelivery({ ...opts, canRealtime, bridge: closing });
  assert.equal(outcome.kind, 'none', 'closing while uploading prevents inline retry and task attachment');
}
const noUpload = createMobileCallVision({ ...io, upload: async () => null });
const inline = await prepareTurnVisionDelivery({ ...opts, bridge: noUpload });
assert.equal(inline.kind, 'hub_realtime');
assert.equal(inline.visionFrame.data_base64, 'QUJD');
console.log('PASS: mobile keyframes, active call binding, old Hub, fallback, size, cleanup and cancellation');
