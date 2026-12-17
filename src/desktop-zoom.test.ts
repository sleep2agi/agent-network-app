import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createDesktopZoom, zoomPercent, zoomShortcut } from './desktop-zoom';

for (const raw of [null, '', '-1', 'NaN', '120%', '110.5', '151', '60', '145', '5000']) assert.equal(zoomPercent(raw), 100);
for (const n of [80, 90, 100, 110, 120, 130, 140, 150]) assert.equal(zoomPercent(String(n)), n);
const key = { ctrlKey: true, shiftKey: false, metaKey: false, altKey: false, key: '=', code: 'Equal', defaultPrevented: false, isComposing: false };
assert.equal(zoomShortcut(key, false), 'in');
assert.equal(zoomShortcut(key, true), null);
assert.equal(zoomShortcut({ ...key, key: '+', shiftKey: true, ctrlKey: false, metaKey: true }, true), 'in');
assert.equal(zoomShortcut({ ...key, key: '-', code: 'Minus' }, false), 'out');
assert.equal(zoomShortcut({ ...key, key: '0', code: 'Numpad0' }, false), 'reset');
for (const extra of [{ altKey: true }, { isComposing: true }, { defaultPrevented: true }, { metaKey: true }, { key: 'a' }, { ctrlKey: false }, { shiftKey: true, key: ')' }]) {
  assert.equal(zoomShortcut({ ...key, ...extra }, false), null);
}

const main = async () => {
  const applied: number[] = [];
  const writes: number[] = [];
  const zoom = createDesktopZoom(async n => { applied.push(n); }, n => writes.push(n));
  await zoom.restore('110');
  assert.deepEqual(applied, [1.1]);
  assert.equal(writes.length, 0);
  await Promise.all([zoom.change('in'), zoom.change('in'), zoom.change('in')]);
  assert.deepEqual(writes, [140]);
  await zoom.change('in');
  await zoom.change('in');
  assert.equal(zoom.snapshot().percent, 150);
  for (let i = 0; i < 10; i++) await zoom.change('out');
  assert.equal(zoom.snapshot().percent, 80);
  await zoom.change('reset');
  assert.equal(zoom.snapshot().percent, 100);
  assert.equal(writes.at(-1), 100);

  const other = createDesktopZoom(async () => {}, () => { throw new Error('storage unavailable'); });
  await other.change('in');
  assert.equal(other.snapshot().percent, 110);
  assert.equal(other.snapshot().error, 'store');
  await other.restore(null);
  assert.equal(other.snapshot().percent, 100);
  assert.equal(other.snapshot().error, null);

  const denied = createDesktopZoom(async () => { throw new Error('denied'); }, () => assert.fail());
  await denied.change('out');
  assert.equal(denied.snapshot().error, 'apply');
  assert.equal(denied.snapshot().percent, 100);

  const before = writes.length;
  await Promise.all([zoom.change('in'), zoom.restore('130')]);
  assert.equal(zoom.snapshot().percent, 130);
  assert.equal(writes.length, before, 'a newer storage event wins without echoing');
  assert.equal(applied.at(-1), 1.3);
  const capability = JSON.parse(readFileSync(new URL('../src-tauri/capabilities/default.json', import.meta.url), 'utf8'));
  assert.ok(capability.permissions.includes('core:webview:allow-set-webview-zoom'));
  assert.ok(!JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8')).app.windows.some((w: any) => w.zoomHotkeysEnabled));
  console.log('PASS desktop zoom, shortcuts, serialization, storage, error and ACL');
};
await main();
