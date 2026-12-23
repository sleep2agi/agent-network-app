// Unit tests for #6676: cold-start Hub direct storage priority & full-pipeline transient retry
// (presign / S3 PUT / complete / Hub /api/upload fallback on 502/503/504/408/network reset).
// Run: bun src/direct-storage-retry.test.ts

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  computeUploadRetryDelayMs,
  fetchWithTransientRetry,
  HUB_LOCAL_FALLBACK_MAX_BYTES,
  isAbortUploadError,
  isTransientUploadError,
  isTransientUploadStatus,
  resolveHubStorageForUpload,
  tryDirectUploadBytes,
  tryNativeDirectUpload,
  UPLOAD_RETRY_MAX_ATTEMPTS,
  uploadHubWithRetry,
} from './direct-storage';
import {
  __resetHubStorageForTest,
  EMPTY_HUB_STORAGE,
  getHubStorageSnapshot,
  refreshHubStorageConfig,
  setActiveHubStorageConfig,
} from './hub-storage';
import type { HubConfig } from './api';

let pass = 0;
let total = 0;
const ck = (name: string, ok: boolean, extra = '') => {
  total++;
  if (ok) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    console.log(`  ✗ ${name}${extra ? ` (${extra})` : ''}`);
  }
};

const sampleBytes = new TextEncoder().encode('fake-jpeg-image-bytes-for-6676-retry-test');
const sampleCfg: HubConfig = {
  serverUrl: 'https://hub.example.com',
  token: 'utok_6676_test_token_abcdef',
  networkId: 'net_6676',
  profileId: 'prof_6676',
};

const run = async () => {
  const t0 = Date.now();

  console.log('# 1 Transient status / error classification & jittered backoff');
  {
    ck('UPLOAD_RETRY_MAX_ATTEMPTS is 3', UPLOAD_RETRY_MAX_ATTEMPTS === 3);
    for (const st of [0, 408, 502, 503, 504]) {
      ck(`HTTP ${st} is classified as transient`, isTransientUploadStatus(st));
    }
    for (const st of [200, 400, 401, 403, 404, 405, 411, 413, 415, 429, 500, 501]) {
      ck(`HTTP ${st} is NOT retried`, !isTransientUploadStatus(st));
    }
    const abortErr = Object.assign(new Error('Aborted'), { name: 'AbortError' });
    ck('AbortError is recognized and NOT transient', isAbortUploadError(abortErr) && !isTransientUploadError(abortErr));
    const abortedCtrl = new AbortController();
    abortedCtrl.abort();
    ck('Aborted signal is NOT transient', isAbortUploadError(new Error('network'), abortedCtrl.signal) && !isTransientUploadError(new Error('network'), abortedCtrl.signal));
    ck('RangeError OOM is NOT transient', !isTransientUploadError(new RangeError('Out of memory')));
    ck('TypeError Failed to fetch IS transient', isTransientUploadError(new TypeError('Failed to fetch')));

    const d1Low = computeUploadRetryDelayMs(1, undefined, () => 0);
    const d1High = computeUploadRetryDelayMs(1, undefined, () => 1);
    const d2Low = computeUploadRetryDelayMs(2, undefined, () => 0);
    const d2High = computeUploadRetryDelayMs(2, undefined, () => 1);
    ck('Default retry #1 backoff is jittered around 350ms (280..420ms)', d1Low === 280 && d1High === 420);
    ck('Default retry #2 backoff is jittered around 900ms (720..1080ms)', d2Low === 720 && d2High === 1080);
    ck('Injected retryDelayMs=0 returns 0ms', computeUploadRetryDelayMs(1, 0) === 0 && computeUploadRetryDelayMs(2, 0) === 0);
    ck('Injected retryDelayMs callback receives retry index', computeUploadRetryDelayMs(2, (i) => i * 10) === 20);
  }

  console.log('# 2 presign transient 502/503/504/network retry stays on S3 direct upload (no Hub degradation)');
  {
    let presignCalls = 0;
    let putCalls = 0;
    let completeCalls = 0;
    const retryIndices: number[] = [];
    const resWeb = await tryDirectUploadBytes({
      serverUrl: 'https://hub.example.com',
      token: 'utok_test',
      bytes: sampleBytes,
      name: '12727.jpg',
      mime: 'image/jpeg',
      isPlainBrowser: false,
      retryDelayMs: (i) => { retryIndices.push(i); return 0; },
      fetchImpl: async (input) => {
        const u = String(input);
        if (u.endsWith('/api/uploads/presign')) {
          presignCalls++;
          if (presignCalls === 1) return new Response('', { status: 502 });
          return Response.json({
            ok: true,
            mode: 'direct',
            provider: 's3',
            file_id: 'presignretry1234567890abcdef1234',
            skip_upload: false,
            upload: { method: 'PUT', url: 'https://s3.example.com/obj1', headers: {} },
          });
        }
        if (u === 'https://s3.example.com/obj1') {
          putCalls++;
          return new Response('', { status: 200 });
        }
        if (u.endsWith('/api/uploads/complete')) {
          completeCalls++;
          return Response.json({
            ok: true,
            file_id: 'presignretry1234567890abcdef1234',
            url: '/api/files/presignretry1234567890abcdef1234',
            size: sampleBytes.byteLength,
            mime: 'image/jpeg',
            storage_provider: 's3',
          });
        }
        return new Response('', { status: 404 });
      },
    });
    ck(
      'Web/Desktop: presign 502 -> 200 retries in place and completes via S3 direct (no fallback_hub)',
      resWeb.kind === 'uploaded' && presignCalls === 2 && putCalls === 1 && completeCalls === 1 && retryIndices.join(',') === '1',
    );

    // Native: presign network reset -> 503 -> 200 succeeds on 3rd attempt via S3 direct
    let nativePresign = 0;
    let nativePut = 0;
    let nativeComplete = 0;
    const resNative = await tryNativeDirectUpload({
      serverUrl: 'https://hub.example.com',
      token: 'utok_test',
      name: '12726.jpg',
      mime: 'image/jpeg',
      size: sampleBytes.byteLength,
      timeoutMessage: 'timeout',
      retryDelayMs: 0,
      fetchImpl: async (input) => {
        const u = String(input);
        if (u.endsWith('/api/uploads/presign')) {
          nativePresign++;
          if (nativePresign === 1) throw new TypeError('Network request failed');
          if (nativePresign === 2) return new Response('', { status: 503 });
          return Response.json({
            ok: true,
            mode: 'direct',
            provider: 's3',
            file_id: 'nativepresign1234567890abcdef123',
            skip_upload: false,
            upload: { method: 'PUT', url: 'https://s3.example.com/obj2', headers: {} },
          });
        }
        if (u.endsWith('/api/uploads/complete')) {
          nativeComplete++;
          return Response.json({
            ok: true,
            file_id: 'nativepresign1234567890abcdef123',
            url: '/api/files/nativepresign1234567890abcdef123',
            size: sampleBytes.byteLength,
            mime: 'image/jpeg',
            storage_provider: 's3',
          });
        }
        return new Response('', { status: 404 });
      },
      putFile: async () => {
        nativePut++;
        return { status: 200 };
      },
    });
    ck(
      'Native: presign network-error -> 503 -> 200 succeeds on 3rd attempt via S3 direct',
      resNative.kind === 'uploaded' && nativePresign === 3 && nativePut === 1 && nativeComplete === 1,
    );

    // Non-retryable statuses on presign MUST execute exactly 1 call (never retry 400/401/403/404/413/415/429)
    for (const nonRetryStatus of [400, 401, 403, 404, 413, 415, 429]) {
      let calls = 0;
      await tryDirectUploadBytes({
        serverUrl: 'https://hub.example.com',
        token: 'utok_test',
        bytes: sampleBytes,
        name: 'img.jpg',
        mime: 'image/jpeg',
        retryDelayMs: 0,
        fetchImpl: async () => {
          calls++;
          return Response.json({ ok: false, error: `err_${nonRetryStatus}` }, { status: nonRetryStatus });
        },
      });
      ck(`presign HTTP ${nonRetryStatus} makes exactly 1 attempt (zero retries)`, calls === 1);
    }

    // AbortError on presign MUST NOT retry and MUST NOT fall back to Hub
    let abortPresignCalls = 0;
    const abortRes = await tryDirectUploadBytes({
      serverUrl: 'https://hub.example.com',
      token: 'utok_test',
      bytes: sampleBytes,
      name: 'img.jpg',
      mime: 'image/jpeg',
      retryDelayMs: 0,
      fetchImpl: async () => {
        abortPresignCalls++;
        const e = new Error('The operation was aborted');
        e.name = 'AbortError';
        throw e;
      },
    });
    ck('presign AbortError makes 1 attempt and returns error (no retry, no Hub fallback)', abortPresignCalls === 1 && abortRes.kind === 'error');
  }

  console.log('# 3 complete transient 502/503/504/network retry succeeds idempotently without re-PUT or Hub fallback');
  {
    let putCount = 0;
    let completeCount = 0;
    const webComplete = await tryDirectUploadBytes({
      serverUrl: 'https://hub.example.com',
      token: 'utok_test',
      bytes: sampleBytes,
      name: 'done.jpg',
      mime: 'image/jpeg',
      retryDelayMs: 0,
      fetchImpl: async (input) => {
        const u = String(input);
        if (u.endsWith('/api/uploads/presign')) {
          return Response.json({
            ok: true,
            mode: 'direct',
            provider: 's3',
            file_id: 'completeretry1234567890abcdef123',
            skip_upload: false,
            upload: { method: 'PUT', url: 'https://s3.example.com/c1', headers: {} },
          });
        }
        if (u === 'https://s3.example.com/c1') {
          putCount++;
          return new Response('', { status: 200 });
        }
        if (u.endsWith('/api/uploads/complete')) {
          completeCount++;
          if (completeCount === 1) return new Response('', { status: 502 });
          return Response.json({
            ok: true,
            file_id: 'completeretry1234567890abcdef123',
            url: '/api/files/completeretry1234567890abcdef123',
            size: sampleBytes.byteLength,
            mime: 'image/jpeg',
          });
        }
        return new Response('', { status: 404 });
      },
    });
    ck(
      'Web/Desktop: complete 502 -> 200 retries complete in place (PUT runs once, uploaded succeeds)',
      webComplete.kind === 'uploaded' && putCount === 1 && completeCount === 2,
    );

    let nativePutCount = 0;
    let nativeCompleteCount = 0;
    const nativeComplete = await tryNativeDirectUpload({
      serverUrl: 'https://hub.example.com',
      token: 'utok_test',
      name: 'done-native.jpg',
      mime: 'image/jpeg',
      size: sampleBytes.byteLength,
      timeoutMessage: 'timeout',
      retryDelayMs: 0,
      fetchImpl: async (input) => {
        const u = String(input);
        if (u.endsWith('/api/uploads/presign')) {
          return Response.json({
            ok: true,
            mode: 'direct',
            provider: 's3',
            file_id: 'nativecomplete1234567890abcdef12',
            skip_upload: false,
            upload: { method: 'PUT', url: 'https://s3.example.com/c2', headers: {} },
          });
        }
        if (u.endsWith('/api/uploads/complete')) {
          nativeCompleteCount++;
          if (nativeCompleteCount === 1) return new Response('', { status: 504 });
          if (nativeCompleteCount === 2) throw new Error('ECONNRESET');
          return Response.json({
            ok: true,
            file_id: 'nativecomplete1234567890abcdef12',
            url: '/api/files/nativecomplete1234567890abcdef12',
            size: sampleBytes.byteLength,
            mime: 'image/jpeg',
          });
        }
        return new Response('', { status: 404 });
      },
      putFile: async () => {
        nativePutCount++;
        return { status: 200 };
      },
    });
    ck(
      'Native: complete 504 -> ECONNRESET -> 200 succeeds on 3rd attempt without re-PUT',
      nativeComplete.kind === 'uploaded' && nativePutCount === 1 && nativeCompleteCount === 3,
    );
  }

  console.log('# 4 S3 PUT transient retry (single candidate + native status 0 / 502)');
  {
    let putAttempts = 0;
    const webPutRetry = await tryDirectUploadBytes({
      serverUrl: 'https://hub.example.com',
      token: 'utok_test',
      bytes: sampleBytes,
      name: 'put-retry.jpg',
      mime: 'image/jpeg',
      retryDelayMs: 0,
      fetchImpl: async (input) => {
        const u = String(input);
        if (u.endsWith('/api/uploads/presign')) {
          return Response.json({
            ok: true,
            mode: 'direct',
            provider: 's3',
            file_id: 'putretry1234567890abcdef12345678',
            skip_upload: false,
            upload: { method: 'PUT', url: 'https://s3.example.com/put1', headers: {} },
          });
        }
        if (u === 'https://s3.example.com/put1') {
          putAttempts++;
          if (putAttempts === 1) return new Response('', { status: 503 });
          if (putAttempts === 2) throw new TypeError('Failed to fetch');
          return new Response('', { status: 200 });
        }
        if (u.endsWith('/api/uploads/complete')) {
          return Response.json({
            ok: true,
            file_id: 'putretry1234567890abcdef12345678',
            url: '/api/files/putretry1234567890abcdef12345678',
            size: sampleBytes.byteLength,
            mime: 'image/jpeg',
          });
        }
        return new Response('', { status: 404 });
      },
    });
    ck('Web/Desktop S3 PUT retries 503 -> network error -> 200 and completes', webPutRetry.kind === 'uploaded' && putAttempts === 3);

    // Non-transient PUT 403 does not retry
    let put403Calls = 0;
    const put403 = await tryDirectUploadBytes({
      serverUrl: 'https://hub.example.com',
      token: 'utok_test',
      bytes: new Uint8Array(HUB_LOCAL_FALLBACK_MAX_BYTES + 1),
      name: 'big.mp4',
      mime: 'video/mp4',
      retryDelayMs: 0,
      fetchImpl: async (input) => {
        const u = String(input);
        if (u.endsWith('/api/uploads/presign')) {
          return Response.json({
            ok: true,
            mode: 'direct',
            provider: 's3',
            file_id: 'put4031234567890abcdef1234567890',
            skip_upload: false,
            upload: { method: 'PUT', url: 'https://s3.example.com/put403', headers: {} },
          });
        }
        put403Calls++;
        return new Response('Forbidden', { status: 403 });
      },
    });
    ck('S3 PUT HTTP 403 does NOT retry (exact 1 attempt)', put403.kind === 'error' && put403Calls === 1);

    let nativePutAttempts = 0;
    const nativePutRetry = await tryNativeDirectUpload({
      serverUrl: 'https://hub.example.com',
      token: 'utok_test',
      name: 'native-put.jpg',
      mime: 'image/jpeg',
      size: sampleBytes.byteLength,
      timeoutMessage: 'timeout',
      retryDelayMs: 0,
      fetchImpl: async (input) => {
        const u = String(input);
        if (u.endsWith('/api/uploads/presign')) {
          return Response.json({
            ok: true,
            mode: 'direct',
            provider: 's3',
            file_id: 'nativeput1234567890abcdef1234567',
            skip_upload: false,
            upload: { method: 'PUT', url: 'https://s3.example.com/nput', headers: {} },
          });
        }
        return Response.json({
          ok: true,
          file_id: 'nativeput1234567890abcdef1234567',
          url: '/api/files/nativeput1234567890abcdef1234567',
          size: sampleBytes.byteLength,
          mime: 'image/jpeg',
        });
      },
      putFile: async () => {
        nativePutAttempts++;
        if (nativePutAttempts === 1) return { status: 0 };
        if (nativePutAttempts === 2) return { status: 502 };
        return { status: 200 };
      },
    });
    ck('Native S3 PUT retries status 0 -> 502 -> 200 and completes', nativePutRetry.kind === 'uploaded' && nativePutAttempts === 3);
  }

  console.log('# 5 Fallback /api/upload retry (502 -> 502 -> 200 succeeds; non-retryables stop immediately)');
  {
    let attempts = 0;
    const seenRetries: number[] = [];
    const okAfterTwo502 = await uploadHubWithRetry({
      timeoutMessage: '上传 120 秒内没有完成',
      retryDelayMs: (i) => { seenRetries.push(i); return 0; },
      attemptUpload: async () => {
        attempts++;
        if (attempts <= 2) return { status: 502, data: null };
        return {
          status: 200,
          data: { ok: true, file_id: 'hubup1234567890', path: '/data/f.jpg', url: '/api/files/hubup1234567890', size: 42, mime: 'image/jpeg' },
        };
      },
    });
    ck(
      'Fallback /api/upload: 502 -> 502 -> 200 recovers seamlessly on 3rd attempt',
      okAfterTwo502.status === 200 && okAfterTwo502.data?.ok === true && attempts === 3 && seenRetries.join(',') === '1,2',
    );

    // Native status 0 / thrown network error -> 503 -> 200
    let netAttempts = 0;
    const okAfterNet = await uploadHubWithRetry({
      timeoutMessage: '上传 120 秒内没有完成',
      retryDelayMs: 0,
      attemptUpload: async () => {
        netAttempts++;
        if (netAttempts === 1) throw new Error('ECONNRESET');
        if (netAttempts === 2) return { status: 0, data: null };
        return { status: 200, data: { ok: true, file_id: 'net1234567890', path: '/p', url: '/api/files/net1234567890', size: 1, mime: 'image/png' } };
      },
    });
    ck('Fallback /api/upload: ECONNRESET -> status 0 -> 200 succeeds on 3rd attempt', okAfterNet.data?.ok === true && netAttempts === 3);

    // Exhausted 3x 502 returns 502 cleanly
    let exhaustedCalls = 0;
    const exhausted = await uploadHubWithRetry({
      timeoutMessage: '上传 120 秒内没有完成',
      retryDelayMs: 0,
      attemptUpload: async () => {
        exhaustedCalls++;
        return { status: 502, data: null };
      },
    });
    ck('Fallback /api/upload: 3 consecutive 502s stops at attempt 3 and returns status 502', exhausted.status === 502 && exhaustedCalls === 3);

    // Non-retryable HTTP statuses NEVER retry
    for (const st of [400, 401, 403, 404, 413, 415, 429]) {
      let c = 0;
      const r = await uploadHubWithRetry({
        timeoutMessage: 'timeout',
        retryDelayMs: 0,
        attemptUpload: async () => {
          c++;
          return { status: st, data: { ok: false, error: `http_${st}` } };
        },
      });
      ck(`Fallback /api/upload HTTP ${st} does NOT retry (exact 1 attempt)`, c === 1 && r.status === st);
    }

    // AbortError NEVER retries
    let abortUploadCalls = 0;
    let caughtAbort = false;
    try {
      await uploadHubWithRetry({
        timeoutMessage: 'timeout',
        retryDelayMs: 0,
        attemptUpload: async () => {
          abortUploadCalls++;
          const e = new Error('user aborted');
          e.name = 'AbortError';
          throw e;
        },
      });
    } catch (e) {
      caughtAbort = e instanceof Error && e.name === 'AbortError';
    }
    ck('Fallback /api/upload AbortError does NOT retry', abortUploadCalls === 1 && caughtAbort);

    // Deadline timeout (null) throws timeout immediately without retrying
    let timeoutCalls = 0;
    let caughtTimeout = '';
    try {
      await uploadHubWithRetry({
        timeoutMessage: '上传 120 秒内没有完成',
        retryDelayMs: 0,
        attemptUpload: async () => {
          timeoutCalls++;
          return null;
        },
      });
    } catch (e) {
      caughtTimeout = e instanceof Error ? e.message : String(e);
    }
    ck('Fallback /api/upload deadline timeout does NOT multiply retries', timeoutCalls === 1 && caughtTimeout === '上传 120 秒内没有完成');
  }

  console.log('# 6 Cold-start !hubStorage.loaded triggers refreshHubStorageConfig and routes <12MB image to S3 direct');
  {
    __resetHubStorageForTest();
    setActiveHubStorageConfig(sampleCfg, {
      // Simulate in-flight / not-yet-loaded startup by throwing on initial background call
      fetchImpl: async () => { throw new Error('boot race'); },
    });
    // Wait a tick for the fire-and-forget boot call to settle into unloaded state
    await new Promise((r) => setTimeout(r, 5));
    ck('Pre-condition: cold start snapshot has loaded=false, enabled=false', !getHubStorageSnapshot().loaded && !getHubStorageSnapshot().enabled);

    let configFetches = 0;
    const coldRes = await resolveHubStorageForUpload({
      getSnapshot: getHubStorageSnapshot,
      refresh: () => refreshHubStorageConfig(sampleCfg, {
        fetchImpl: (url, init) => fetchWithTransientRetry(
          async () => {
            configFetches++;
            if (configFetches === 1) return new Response('', { status: 502 });
            return Response.json({
              ok: true,
              configured: true,
              enabled: true,
              provider: 's3',
              source: 'hub_managed',
              hub_managed_available: true,
              max_file_bytes: 150 * 1024 * 1024,
            });
          },
          url,
          init,
          { retryDelayMs: 0 },
        ),
      }),
      knownSize: 320 * 1024, // 320 KB (<12MB)
      refreshTimeoutMs: 5_000,
    });
    ck(
      'Cold start !loaded refreshes Hub storage (even recovering from 502) and enables direct upload for <12MB image',
      coldRes.hubStorage.loaded && coldRes.hubStorage.enabled && coldRes.shouldTryDirect && configFetches === 2,
    );

    // Subsequent upload when already loaded MUST NOT re-fetch /api/storage/config
    let secondRefreshCalls = 0;
    const warmRes = await resolveHubStorageForUpload({
      getSnapshot: getHubStorageSnapshot,
      refresh: async () => {
        secondRefreshCalls++;
        return getHubStorageSnapshot();
      },
      knownSize: 320 * 1024,
    });
    ck('Warm loaded snapshot skips refresh and keeps shouldTryDirect=true', secondRefreshCalls === 0 && warmRes.shouldTryDirect);

    // Loaded + disabled Hub skips direct upload for <12MB image
    const disabledRes = await resolveHubStorageForUpload({
      getSnapshot: () => ({ ...EMPTY_HUB_STORAGE, loaded: true, enabled: false, configured: false }),
      refresh: async () => { throw new Error('must not refresh'); },
      knownSize: 512 * 1024,
    });
    ck('Loaded & disabled Hub skips direct upload for <12MB image', !disabledRes.shouldTryDirect);

    // Unloaded even after refresh failure still tries lightweight presign
    const failedRefreshRes = await resolveHubStorageForUpload({
      getSnapshot: () => ({ ...EMPTY_HUB_STORAGE, loaded: false, enabled: false, configured: false }),
      refresh: async () => { throw new Error('offline'); },
      knownSize: 512 * 1024,
    });
    ck('Still-unloaded after refresh failure defaults shouldTryDirect=true to try lightweight presign', failedRefreshRes.shouldTryDirect);

    __resetHubStorageForTest();
  }

  console.log('# 7 attach.ts wiring contracts & test speed');
  {
    const attachSrc = readFileSync(join(import.meta.dir, 'attach.ts'), 'utf8');
    ck('attach.ts imports refreshHubStorageConfig and resolveHubStorageForUpload',
      attachSrc.includes('refreshHubStorageConfig') && attachSrc.includes('resolveHubStorageForUpload'));
    ck('attach.ts resolves cold-start hubStorage via resolveHubStorageForUpload',
      attachSrc.includes('await resolveHubStorageForUpload('));
    ck('attach.ts wraps fallback /api/upload with uploadHubWithRetry',
      attachSrc.includes('await uploadHubWithRetry('));
    ck('attach.ts constructs fresh FormData inside uploadHubWithRetry attemptUpload',
      /uploadHubWithRetry\(\{[\s\S]*?new FormData\(\)/.test(attachSrc));
    const elapsedMs = Date.now() - t0;
    ck(`Entire retry test suite finishes in milliseconds (${elapsedMs}ms < 1000ms)`, elapsedMs < 1000);
  }

  console.log(`\ndirect-storage-retry: ${pass}/${total} passed`);
  if (pass !== total) process.exit(1);
};

void run();
