import assert from 'node:assert/strict';
import { checkedDelivery, deliveryKey, openCodeDelivery } from './hub-provider-receipt';
import type { ApplyHubProviderResult } from './opencode-v2-provider-api';

const config = { id: 'design', revision: 7 };
const key = deliveryKey(config, 'opencode', 'n_a');
assert.notEqual(key, deliveryKey({ ...config, id: 'engineering' }, 'opencode', 'n_a'));
assert.notEqual(key, deliveryKey({ ...config, revision: 8 }, 'opencode', 'n_a'));
assert.notEqual(key, deliveryKey(config, 'daemon', 'n_a'));
assert.notEqual(key, deliveryKey(config, 'opencode', 'n_b'));

const result: ApplyHubProviderResult = {
  hubProviderId: 'design', created: true,
  provider: { id: 'demo', name: 'Design', headerKeys: [], envNames: [], credentialPresent: true, models: [] },
  apply: { strategy: 'controlled_restart', requiresRestart: true },
};
const done = { ok: true, status: 'succeeded', result, request_id: 'r_a' } as const;
assert.equal(openCodeDelivery('design', done).phase, 'restart');
assert.equal(openCodeDelivery('engineering', done).phase, 'unknown');
assert.equal(openCodeDelivery('design', { ...done, result: {} as ApplyHubProviderResult }).phase, 'unknown');
assert.equal(openCodeDelivery('design', { ...done, result: {
  ...result, apply: { ...result.apply, requiresRestart: false },
} }).phase, 'refresh');
const timeout = openCodeDelivery('design', { ok: false, expired: true, error: 'timeout', request_id: 'r_a' });
assert.equal(timeout.phase, 'unknown');
assert.equal(timeout.pendingRequest, 'r_a');
assert.equal(openCodeDelivery('design', { ok: false, error: 'timeout' }).pendingRequest, undefined);
assert.equal(openCodeDelivery('design', { ok: false, error: 'request_id_mismatch', request_id: 'r_a' }).phase, 'unknown');
assert.equal(openCodeDelivery('design', { ok: false, error: 'vault_admin_required' }).phase, 'denied');
assert.equal(openCodeDelivery('design', { ok: false, error: 'provider_key_missing' }).phase, 'missingKey');
const failure = openCodeDelivery('design', { ok: false, error: 'private-error', message: 'private-detail' });
assert.equal(failure.phase, 'failed');
assert.doesNotMatch(JSON.stringify(failure), /private/);

const check = { kind: 'succeeded', result, request_id: 'r_a' } as const;
assert.equal(checkedDelivery('design', 'r_a', check).phase, 'restart');
assert.equal(checkedDelivery('design', 'r_b', check).phase, 'unknown');
assert.equal(checkedDelivery('engineering', 'r_a', check).phase, 'unknown');
assert.equal(checkedDelivery('design', 'r_a', { kind: 'transient', error: 'offline' }).pendingRequest, 'r_a');
assert.equal(checkedDelivery('design', 'r_a', { kind: 'pending', request_id: 'r_a', status: 'pulled' }).pendingRequest, 'r_a');
assert.equal(checkedDelivery('design', 'r_a', { kind: 'failed', request_id: 'r_a', error: 'rejected' }).phase, 'failed');
console.log('Provider receipt isolation, readback and safe states passed');
