import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describeUpdateRow } from './update-check-state';
import { describeAndroidUpdateRow } from './android-update-core';

const app = readFileSync('App.tsx', 'utf8');
const component = readFileSync('src/PreloginUpdateCheck.tsx', 'utf8');
assert.equal(app.match(/<PreloginUpdateCheck \/>/g)?.length, 2, 'first-run and login both expose updates');
assert.ok(!/HubConfig|username|password|serverUrl|token|login\(/.test(component), 'no Hub credentials required');
assert.ok(component.includes('checkAndroidUpdate(APP_VERSION)'));
assert.ok(component.includes('checkDesktopUpdate(undefined, { manual: true })'));
const options = { currentVersion: '0.2.241', now: 1000 };
assert.equal(describeUpdateRow({ kind: 'idle' }, options).label, '检查更新');
assert.equal(describeUpdateRow({ kind: 'checking' }, options).actionable, false);
assert.equal(describeUpdateRow({ kind: 'error', message: 'offline' }, options).detail, '点击重试');
assert.equal(describeUpdateRow({ kind: 'available', version: '0.2.242', notes: '' }, options).label, '发现新版本 v0.2.242');
assert.equal(describeAndroidUpdateRow({ kind: 'idle' }, options).actionable, true);
// The version appears once, and the check result stays in the selected language.
const footer = { ...options, lastCheckedAt: 500, versionShown: true };
assert.equal(describeUpdateRow({ kind: 'up-to-date' }, footer).label, '已是最新版本');
const en = { ...footer, en: true };
const current = describeUpdateRow({ kind: 'up-to-date' }, en);
assert.equal(current.label, 'Up to date');
assert.equal(current.detail, 'Checked just now');
assert.deepEqual(describeAndroidUpdateRow({ kind: 'up-to-date', latest: options.currentVersion }, en), current);
assert.equal(describeUpdateRow({ kind: 'idle' }, en).label, 'Check for updates');
assert.equal(describeUpdateRow({ kind: 'error', message: 'offline' }, en).detail, 'Try again');
assert.equal(describeUpdateRow({ kind: 'available', version: '0.2.242', notes: '' }, en).label, 'v0.2.242 available');
assert.equal(describeAndroidUpdateRow({ kind: 'error', message: 'GitHub 429 rate-limited', rateLimitResetAt: 121000 }, en).detail, 'Try again in about 2 min');
const update = { version: '0.2.242', notes: '', releaseUrl: '', apk: { name: 'demo.apk', url: '' } };
const progress = describeAndroidUpdateRow(
  { kind: 'downloading', ...update, percent: 50, startedAt: 1, written: 1024, total: 2048 },
  { ...en, now: 80001 },
);
assert.equal(progress.label, 'Downloading v0.2.242 50% · About 1m 20s left');
assert.equal(progress.actionable, true);
assert.equal(describeUpdateRow({ kind: 'downloading', version: update.version, percent: 50 }, en).actionable, false);
console.log('PASS prelogin update: no Hub auth, platform routing, version and localized status');
