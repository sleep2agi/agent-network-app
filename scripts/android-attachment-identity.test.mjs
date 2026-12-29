import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { verifyEarlyAttachment } from './android-attachment-identity.mjs';
const bytes = Buffer.from('early APK');
const apkSha256 = createHash('sha256').update(bytes).digest('hex');
const args = { version: '0.2.614', commit: 'a'.repeat(40), apkSha256 };
const record = { ...args, schemaVersion: 1, repository: 'sleep2agi/agent-network-app' };
test('attachment must match source, immutable record and actual mirror bytes', async () => {
  const get = async url => url.endsWith('.json') ? Response.json(record) : new Response(bytes);
  assert.equal(await verifyEarlyAttachment({ ...args, get }), 'same-bytes');
  await assert.rejects(verifyEarlyAttachment({ ...args, commit: 'b'.repeat(40), get }), /differs/);
  await assert.rejects(verifyEarlyAttachment({ ...args, get: async url => url.endsWith('.json') ? Response.json(record) : new Response('rebuilt') }), /bytes differ/);
});
test('only double 404 allows first publication; auth and transport errors do not', async () => {
  assert.equal(await verifyEarlyAttachment({ ...args, get: async () => new Response('', { status: 404 }) }), 'not-published');
  for (const status of [200, 403, 500]) {
    await assert.rejects(verifyEarlyAttachment({ ...args, get: async url => new Response('', { status: url.endsWith('.json') ? 404 : status }) }));
  }
});

function abortingBody(firstChunk, errorMessage) {
  let sent = false;
  return new ReadableStream({
    pull(controller) {
      if (!sent) {
        sent = true;
        controller.enqueue(firstChunk);
      } else {
        controller.error(new DOMException(errorMessage, 'TimeoutError'));
      }
    },
  });
}

test('transient APK body-stream timeout retries up to 3 attempts and succeeds with matching SHA-256', async () => {
  let apkGets = 0;
  const seenTimeouts = [];
  const waits = [];
  const get = async (url, options = {}) => {
    if (url.endsWith('.json')) {
      seenTimeouts.push(options.timeoutMs ?? null);
      return Response.json(record);
    }
    apkGets++;
    seenTimeouts.push(options.timeoutMs ?? null);
    if (apkGets < 3) return new Response(abortingBody(Buffer.from('early '), 'The operation was aborted due to timeout'));
    return new Response(bytes);
  };
  assert.equal(await verifyEarlyAttachment({ ...args, get, wait: async ms => waits.push(ms) }), 'same-bytes');
  assert.equal(apkGets, 3);
  assert.deepEqual(seenTimeouts, [null, 600_000, 600_000, 600_000]);
  assert.deepEqual(waits, [2000, 2000]);
});

test('exhausted APK body-stream aborts fail after 3 attempts with clear message', async () => {
  let apkGets = 0;
  const get = async url => url.endsWith('.json')
    ? Response.json(record)
    : (++apkGets, new Response(abortingBody(Buffer.from('partial'), 'The operation was aborted due to timeout')));
  await assert.rejects(
    verifyEarlyAttachment({ ...args, get, wait: async () => {} }),
    /body stream aborted after 3 attempts.*aborted due to timeout/,
  );
  assert.equal(apkGets, 3);
});

test('true SHA-256 mismatch is never retried and rejects immediately on attempt 1', async () => {
  let apkGets = 0;
  const get = async url => url.endsWith('.json')
    ? Response.json(record)
    : (++apkGets, new Response('tampered-apk-bytes'));
  await assert.rejects(
    verifyEarlyAttachment({ ...args, get, wait: async () => assert.fail('SHA-256 mismatch must not retry') }),
    /bytes differ/,
  );
  assert.equal(apkGets, 1);
});
