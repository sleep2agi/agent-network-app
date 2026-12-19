import { strict as assert } from 'node:assert';
import { agyAccountView } from './agy-account';
import { maskAgyAccount, parseAgyQuotaSnapshot, type AgyQuotaSnapshot } from './agy-quota-model';
import { chatInfoGroups } from './chat-info-model';
import { setLanguagePreference, t } from './i18n';
import './i18n-chat';

setLanguagePreference('zh');
const seen = '2026-11-01T10:00:00Z';
const quota = parseAgyQuotaSnapshot({ status: 'ok', observed_at: seen, account: 'example@example.org' })!;
const project = (snapshot: AgyQuotaSnapshot | null, version = '2.5.4', last: string | null = null) =>
  agyAccountView('logged_in', snapshot, version, last, t);
const current = project(quota);
assert.equal(current.detail, 'exa***le@example.org');
assert.equal(project(quota, '2.5.0').detail, current.detail, 'an actual report wins over a version hint');
for (const canOpenNode of [true, false]) {
  const rows = chatInfoGroups({ canOpenNode, alias: 'alice', agyLogin: current }).flat();
  const row = rows.find(item => item.key === 'agyLogin');
  assert.equal(row?.detail, current.detail);
  assert.equal(row?.agySignedIn, true);
}
assert.match(project(null, '2.5.0').detail, /v2\.5\.0.*v2\.5\.4/);
assert.match(project(null, '2.5.0-preview.247').detail, /v2\.5\.4/);
for (const version of ['2.5.4', '2.6.0', 'custom', '']) {
  assert.equal(project(null, version).detail, '已登录 · 节点未上报账号');
}
for (const state of ['needs_login', 'unknown'] as const) {
  const hidden = agyAccountView(state, quota, '2.5.6', null, t);
  assert.equal(hidden.account, null);
  assert.equal(hidden.quota?.account, null);
}
assert.equal(project({ ...quota, status: 'needs_login' }).state, 'needs_login');
assert.equal(project({ ...quota, status: 'unavailable' }).account, null);
assert.equal(project(quota, '2.5.6', seen).quota, null);
assert.equal(project({ ...quota, observed_at: '2026-11-01T09:59:59Z' }, '2.5.6', seen).account, null);
assert.equal(project({ ...quota, account: 'new***@example.org', observed_at: '2026-11-01T10:00:03Z' }, '2.5.6', seen).account, 'new***@example.org');
for (const invalid of ['bad@@example.org', 'Bearer opaque', 'long***unmasked@example.org', 'ab***@example.org\n', 'unmasked']) {
  assert.equal(maskAgyAccount(invalid), null);
}
assert.equal(maskAgyAccount('abc***xy'), 'abc***xy');
setLanguagePreference('en');
assert.match(project(null, '2.5.0').detail, /Update node/);
assert.equal(project(quota).detail, current.detail);
setLanguagePreference('system');
console.log('AGY account, upgrade guidance, switch, logout and privacy passed');
