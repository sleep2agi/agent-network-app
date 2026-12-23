import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const platform = { OS: 'web' };
const events = new EventTarget();
const store = new Map<string, string>();
const key = 'anet.showModelInfo.v1';
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const cfg = { serverUrl: 'https://hub.example', profileId: 'a', token: 'test-only' };
let file = '';
let writers = 0;
let concurrent = 0;
let me: () => Promise<unknown> = async () => ({});
let status = 200;
const writes: boolean[] = [];

Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  },
  addEventListener: events.addEventListener.bind(events),
  removeEventListener: events.removeEventListener.bind(events),
  dispatchEvent: events.dispatchEvent.bind(events),
});
mock.module('react-native', () => ({ Platform: platform, AppState: { addEventListener: () => ({ remove() {} }) } }));
mock.module('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///app/',
  readAsStringAsync: async () => file,
  writeAsStringAsync: async (path: string, text: string) => {
    assert.ok(path.startsWith('file:///app/'));
    concurrent = Math.max(concurrent, ++writers);
    await tick();
    file = text;
    writers--;
  },
}));
mock.module('./app-fetch', () => ({
  appFetch: async (url: string, init: RequestInit) => {
    if (url.endsWith('/api/auth/me')) return Response.json(await me());
    assert.equal(url, cfg.serverUrl + '/api/auth/preferences');
    assert.equal(init.method, 'PUT');
    const body = JSON.parse(String(init.body));
    assert.deepEqual(Object.keys(body), ['show_model_info']);
    writes.push(body.show_model_info);
    if (!status) throw new Error('offline');
    return Response.json({}, { status });
  },
}));

// A new module instance simulates process restart with only the durable state retained.
let instance = 0;
const boot = async (): Promise<typeof import('./model-display-prefs')> => {
  const prefs = await import('./model-display-prefs.ts?boot=' + instance++);
  await prefs.loadModelDisplayPrefs();
  return prefs;
};
const { forgetAuthMe } = await import('./user-admin-api');
const web = await boot();
assert.equal(web.getShowModelInfo(), true);
let eventCount = 0;
events.addEventListener('anet-model-display-changed', () => eventCount++);
let notified = 0;
const unsubscribe = web.subscribeModelDisplay(() => { notified++; });
let release!: (value: unknown) => void;
me = () => new Promise(resolve => { release = resolve; });
let stop = web.watchModelDisplayPrefs(cfg);
const saved = web.setShowModelInfo(cfg, false);
assert.equal(web.getShowModelInfo(), false);
assert.equal(store.get(key), 'false');
assert.equal(notified, 1);
await saved;
assert.deepEqual(writes, [false]);
assert.equal(eventCount, 1, 'acknowledgement should not send a second change event');
release({ show_model_info: true });
await tick();
assert.equal(web.getShowModelInfo(), false, 'a stale login must not undo a click');
assert.equal((await boot()).getShowModelInfo(), false);
store.set(key, 'true');
events.dispatchEvent(Object.assign(new Event('storage'), { key: 'other' }));
assert.equal(web.getShowModelInfo(), false);
events.dispatchEvent(Object.assign(new Event('storage'), { key }));
assert.equal(web.getShowModelInfo(), true);
store.set(key, 'false');
events.dispatchEvent(new Event('anet-model-display-changed'));
assert.equal(web.getShowModelInfo(), false);
assert.equal(notified, 3);
unsubscribe();
stop();
store.set(key, '{"invalid":true}');
assert.equal((await boot()).getShowModelInfo(), true);
console.log('PASS: default on, immediate same-window and storage events, stale /me, restart and corrupt storage');

for (status of [404, 405, 501, 0]) {
  await web.setShowModelInfo(cfg, true);
  await web.setShowModelInfo(cfg, false);
  assert.equal((await boot()).getShowModelInfo(), false);
}
const offline = await boot();
me = async () => ({ show_model_info: true });
status = 200;
forgetAuthMe();
writes.length = 0;
stop = offline.watchModelDisplayPrefs({ ...cfg, profileId: 'other' });
await tick();
assert.equal(offline.getShowModelInfo(), false);
assert.deepEqual(writes, [], 'never replay a pending change under another account');
stop();
forgetAuthMe();
stop = offline.watchModelDisplayPrefs(cfg);
await tick();
assert.equal(offline.getShowModelInfo(), false);
assert.deepEqual(writes, [false]);
stop();
forgetAuthMe();
stop = offline.watchModelDisplayPrefs(cfg);
await tick();
assert.equal(offline.getShowModelInfo(), true, 'subsequent login can adopt the server preference');
stop();
forgetAuthMe();
me = async () => ({ show_model_info: false });
stop = offline.watchModelDisplayPrefs(cfg);
await tick();
assert.equal(offline.getShowModelInfo(), false);
assert.deepEqual(writes, [false], 'no echo on server updates');
stop();
console.log('PASS: legacy Hub, offline retry, two-way sync without echo');

const locked = await boot();
const setItem = localStorage.setItem;
localStorage.setItem = () => { throw new Error('storage unavailable'); };
const unlisten = locked.subscribeModelDisplay(() => {});
await locked.setShowModelInfo(cfg, true);
assert.equal(locked.getShowModelInfo(), true, 'session-only changes survive a storage exception');
unlisten();
localStorage.setItem = setItem;

for (platform.OS of ['ios', 'android']) {
  file = '{bad';
  const native = await boot();
  assert.equal(native.getShowModelInfo(), true);
  writes.length = 0;
  await Promise.all([false, true, false].map(value => native.setShowModelInfo(cfg, value)));
  assert.deepEqual(writes, [false, true, false]);
  assert.equal(concurrent, 1);
  assert.equal(JSON.parse(file).showModelInfo, false);
  assert.equal(file.includes(cfg.token), false);
  assert.equal((await boot()).getShowModelInfo(), false);
  console.log('PASS: ' + platform.OS + ' serialized writes and cold restart');
}
