// Unit & wiring tests for Hub external storage relay (ModelScope / Aliyun OSS / AWS S3).
// Run: bun src/hub-storage.test.ts

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HubConfig } from './api';
import {
  __resetHubStorageForTest,
  canManageHubStorage,
  clearHubStorageConfig,
  EMPTY_HUB_STORAGE,
  getHubStorageSnapshot,
  initialHubStorageForm,
  isSelectableHubStorageProvider,
  mergeHubStorageWrite,
  refreshHubStorageConfig,
  saveHubStorageConfig,
  SELECTABLE_HUB_STORAGE_PROVIDERS,
  setActiveHubStorageConfig,
  testHubStorageConfig,
  type HubStorageFetchLike,
} from './hub-storage';
import {
  appendHubProxyParam,
  classifyDirectPutError,
  computeSha256Hex,
  computeUploadDeadlineMs,
  directFileDescriptorUrl,
  extractFileIdFromUrl,
  HUB_LOCAL_FALLBACK_MAX_BYTES,
  resolveDirectDownloadTarget,
  resolvePresignedTargetUrl,
  sha256HexSync,
  tryDirectUploadBytes,
  tryNativeDirectUpload,
  UPLOAD_BASE_DEADLINE_MS,
  UPLOAD_MAX_DEADLINE_MS,
} from './direct-storage';
import { downloadAuthedBytes } from './desktop-download';
import { downloadAttachmentWith, type DownloadFs } from './attach-download';
import { setLanguagePreference, t } from './i18n';
import './i18n-hub-storage';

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

const ROOT = join(import.meta.dir, '..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

const cfgA: HubConfig = {
  serverUrl: 'https://hub-a.example.com',
  token: 'utok_owner_a_secret_123456',
  networkId: 'net_alpha',
  profileId: 'prof_a',
};
const cfgB: HubConfig = {
  serverUrl: 'https://hub-b.example.com',
  token: 'utok_member_b_secret_654321',
  networkId: 'net_beta',
  profileId: 'prof_b',
};

const run = async () => {
  console.log('# 1 SHA-256 pure-JS & WebCrypto parity (NIST FIPS 180-4 vectors)');
  {
    // SHA-256("") and SHA-256("abc")
    ck('sha256HexSync("") matches NIST vector', sha256HexSync(new Uint8Array(0)) === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    ck('sha256HexSync("abc") matches NIST vector', sha256HexSync(new TextEncoder().encode('abc')) === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    const longMsg = new TextEncoder().encode('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq');
    const expectedLong = '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1';
    ck('sha256HexSync(multi-block) matches NIST vector', sha256HexSync(longMsg) === expectedLong);
    ck('computeSha256Hex matches sync vector', (await computeSha256Hex(longMsg)) === expectedLong);
  }

  console.log('# 2 Form validation & mergeHubStorageWrite');
  {
    const base = { ...EMPTY_HUB_STORAGE, supported: true, loaded: true, canManage: true };
    ck('Default unconfigured provider is s3', base.provider === 's3' && initialHubStorageForm(base).provider === 's3');
    ck('Selectable providers include s3, oss, and modelscope',
      SELECTABLE_HUB_STORAGE_PROVIDERS.join(',') === 's3,oss,modelscope'
      && isSelectableHubStorageProvider('modelscope')
      && isSelectableHubStorageProvider('s3')
      && isSelectableHubStorageProvider('oss'));

    const rNewMs = mergeHubStorageWrite(base, {
      ...initialHubStorageForm(base),
      provider: 'modelscope',
      enabled: true,
      repoId: 'owner/anet-files',
      repoType: 'dataset',
      revision: '',
      apiToken: 'ms_tok_12345678',
      publicBaseUrl: 'https://cdn.example.com/public',
    });
    ck('ModelScope: builds valid payload for new private repo config with default master revision and empty public_base_url',
      rNewMs.ok
      && rNewMs.body.provider === 'modelscope'
      && rNewMs.body.enabled === true
      && rNewMs.body.repo_id === 'owner/anet-files'
      && rNewMs.body.repo_type === 'dataset'
      && rNewMs.body.revision === 'master'
      && rNewMs.body.api_token === 'ms_tok_12345678'
      && rNewMs.body.public_base_url === '');

    const rModelMs = mergeHubStorageWrite(base, {
      ...initialHubStorageForm(base),
      provider: 'modelscope',
      repoId: 'org-1/private.model_repo',
      repoType: 'model',
      revision: 'release-v2',
      endpoint: 'https://www.modelscope.cn',
      apiToken: 'ms_tok_model_99',
    });
    ck('ModelScope: supports model repo_type, custom revision, and custom endpoint',
      rModelMs.ok
      && rModelMs.body.repo_type === 'model'
      && rModelMs.body.revision === 'release-v2'
      && rModelMs.body.endpoint === 'https://www.modelscope.cn');

    const rMsNoToken = mergeHubStorageWrite(base, {
      ...initialHubStorageForm(base),
      provider: 'modelscope',
      repoId: 'owner/anet-files',
      apiToken: '',
    });
    ck('ModelScope: requires apiToken on first-time setup', !rMsNoToken.ok && rMsNoToken.reasonKey === 'hubStorage.err.tokenRequired');

    const rMsBadRepo1 = mergeHubStorageWrite(base, { ...initialHubStorageForm(base), provider: 'modelscope', repoId: 'invalid-no-slash', apiToken: 'ms_tok_1' });
    const rMsBadRepo2 = mergeHubStorageWrite(base, { ...initialHubStorageForm(base), provider: 'modelscope', repoId: 'owner/../escape', apiToken: 'ms_tok_1' });
    ck('ModelScope: rejects malformed repoId or path traversal (..)',
      !rMsBadRepo1.ok && rMsBadRepo1.reasonKey === 'hubStorage.err.repoIdRequired'
      && !rMsBadRepo2.ok && rMsBadRepo2.reasonKey === 'hubStorage.err.repoIdRequired');

    const rMsBadToken = mergeHubStorageWrite(base, { ...initialHubStorageForm(base), provider: 'modelscope', repoId: 'owner/anet-files', apiToken: 'ms tok\n123' });
    ck('ModelScope: rejects apiToken containing whitespace or control chars', !rMsBadToken.ok && rMsBadToken.reasonKey === 'hubStorage.err.secretWhitespace');

    const savedMs = { ...base, configured: true, enabled: true, source: 'network' as const, provider: 'modelscope' as const, repoId: 'owner/anet-files', repoType: 'model' as const, revision: 'main', keyHint: '…5678' };
    ck('Saved ModelScope: editor form preserves modelscope provider, repoType, and revision',
      initialHubStorageForm(savedMs).provider === 'modelscope'
      && initialHubStorageForm(savedMs).repoType === 'model'
      && initialHubStorageForm(savedMs).revision === 'main');
    const rReuseMsToken = mergeHubStorageWrite(savedMs, { ...initialHubStorageForm(savedMs), enabled: true, apiToken: '' });
    ck('Saved ModelScope: blank apiToken reuses stored secret for save/enable/test',
      rReuseMsToken.ok
      && rReuseMsToken.body.provider === 'modelscope'
      && rReuseMsToken.body.enabled === true
      && rReuseMsToken.body.api_token === undefined);
    const rDisableMs = mergeHubStorageWrite(savedMs, { ...initialHubStorageForm(savedMs), enabled: false, apiToken: '' });
    ck('Saved ModelScope: disabling existing config works without re-entering token',
      rDisableMs.ok && rDisableMs.body.provider === 'modelscope' && rDisableMs.body.enabled === false && rDisableMs.body.api_token === undefined);

    const managedMs = { ...savedMs, source: 'hub_managed' as const, hubManagedAvailable: true };
    const rManagedMsOverride = mergeHubStorageWrite(managedMs, { ...initialHubStorageForm(managedMs), apiToken: '' });
    ck('Hub-managed ModelScope: overriding requires own apiToken (never reuses Hub env secret)',
      !rManagedMsOverride.ok && rManagedMsOverride.reasonKey === 'hubStorage.err.tokenRequired');

    setLanguagePreference('zh');
    ck('ModelScope relay hint matches exact plain-Chinese copy',
      t('hubStorage.modelscopeRelayHint') === '由 Hub 服务端流式代传至你的 ModelScope 私有仓库，支持大文件且 Token 永不下发给成员（仅允许私有仓库）');
    setLanguagePreference('en');
    ck('ModelScope relay hint has English copy', t('hubStorage.modelscopeRelayHint').toLowerCase().includes('modelscope'));
    setLanguagePreference('zh');

    const rOssBad = mergeHubStorageWrite(base, { ...initialHubStorageForm(base), provider: 'oss', bucket: 'my-bucket', region: 'cn-hangzhou', accessKeyId: 'AK123', accessKeySecret: '' });
    ck('OSS: requires both AK and SK together', !rOssBad.ok && rOssBad.reasonKey === 'hubStorage.err.akSkRequired');

    const rOssOk = mergeHubStorageWrite(base, { ...initialHubStorageForm(base), provider: 'oss', bucket: 'my-bucket', region: 'oss-cn-hangzhou', accessKeyId: 'LTAI5t1234', accessKeySecret: 'Secret9999' });
    ck('OSS: builds valid payload', rOssOk.ok && rOssOk.body.provider === 'oss' && rOssOk.body.bucket === 'my-bucket');

    const rBadSize = mergeHubStorageWrite(base, { ...initialHubStorageForm(base), provider: 's3', bucket: 'anet-private-usw1', region: 'us-west-2', accessKeyId: 'AKIA123456', accessKeySecret: 'Secret999999', maxFileMb: '999' });
    ck('Rejects maxFileMb > 500', !rBadSize.ok && rBadSize.reasonKey === 'hubStorage.err.maxSizeInvalid');

    const rNoPubUrl = mergeHubStorageWrite(base, { ...initialHubStorageForm(base), provider: 's3', bucket: 'anet-private-usw1', region: 'us-west-2', accessKeyId: 'AKIA123456', accessKeySecret: 'Secret999999', publicBaseUrl: 'https://cdn.example.com/public' });
    ck('Strict private-only: mergeHubStorageWrite never sends non-empty public_base_url', rNoPubUrl.ok && rNoPubUrl.body.public_base_url === '');

    const rS3Accel = mergeHubStorageWrite(base, {
      ...initialHubStorageForm(base),
      provider: 's3',
      bucket: 'anet-private-usw1',
      region: 'us-west-1',
      endpoint: 'https://s3-accelerate.amazonaws.com',
      accessKeyId: 'AKIA123456',
      accessKeySecret: 'Secret999999',
    });
    ck('AWS S3: accepts Transfer Acceleration endpoint', rS3Accel.ok && rS3Accel.body.endpoint === 'https://s3-accelerate.amazonaws.com');
  }

  console.log('# 3 Reactive store: refresh, scope isolation, old Hub 404 downgrade, test & clear');
  {
    __resetHubStorageForTest();
    const okFetch: HubStorageFetchLike = async (url, init) => {
      if (url.includes('/api/storage/config') && init.method === 'GET') {
        return {
          status: 200,
          ok: true,
          json: async () => ({
            ok: true,
            network_id: 'net_alpha',
            enabled: true,
            configured: true,
            provider: 'modelscope',
            repo_id: 'team/anet-files',
            repo_type: 'dataset',
            revision: 'master',
            prefix: 'anet-files',
            endpoint: '',
            public_base_url: '',
            max_file_bytes: 150 * 1024 * 1024,
            key_hint: '…9876',
            can_manage: true,
            vault_ready: true,
            updated_at: 1700000000000,
          }),
        };
      }
      if (url.includes('/api/storage/test') && init.method === 'POST') {
        return {
          status: 400,
          ok: false,
          json: async () => ({
            ok: false,
            provider: 'modelscope',
            latency_ms: 42,
            visibility: 'public',
            error: 'public_storage_forbidden',
            message: '安全策略禁止使用公开（Public）ModelScope 仓库',
          }),
        };
      }
      if (url.includes('/api/storage/config') && init.method === 'DELETE') {
        return {
          status: 200,
          ok: true,
          json: async () => ({
            ok: true,
            network_id: 'net_alpha',
            enabled: false,
            configured: false,
            provider: 'modelscope',
            key_hint: '',
            can_manage: true,
            vault_ready: true,
            updated_at: null,
          }),
        };
      }
      return { status: 404, ok: false, json: async () => ({ ok: false }) };
    };

    ck('No storage admin entry before a grant arrives', !canManageHubStorage(cfgA));
    setActiveHubStorageConfig(cfgA, { fetchImpl: okFetch });
    await refreshHubStorageConfig(cfgA, { fetchImpl: okFetch, force: true });
    const snapA = getHubStorageSnapshot();
    ck('Loads ModelScope config state from Hub', snapA.supported && snapA.enabled && snapA.provider === 'modelscope' && snapA.repoId === 'team/anet-files' && snapA.maxFileBytes === 150 * 1024 * 1024);

    ck('Grant only applies to the exact Hub, network, profile and session', canManageHubStorage(cfgA)
      && ['serverUrl', 'networkId', 'profileId', 'token'].every(key => !canManageHubStorage({ ...cfgA, [key]: 'other' })));
    await refreshHubStorageConfig(cfgA, { fetchImpl: async () => { throw new Error('offline'); } });
    ck('Offline keeps the upload route without authorizing management', getHubStorageSnapshot().enabled && !canManageHubStorage(cfgA));
    await refreshHubStorageConfig(cfgA, { fetchImpl: okFetch });
    await refreshHubStorageConfig({ ...cfgA, profileId: 'inactive' }, { fetchImpl: async () => ({ status: 403, json: async () => ({}) }) });
    ck('A response for a different profile cannot replace the active grant', canManageHubStorage(cfgA));
    for (const grant of [undefined, false, 'true']) {
      await refreshHubStorageConfig(cfgA, { fetchImpl: async () => ({ status: 200, json: async () => ({
        ok: true, enabled: true, configured: true, can_manage: grant,
      }) }) });
      ck('Enabled relay alone does not grant access: ' + grant, !canManageHubStorage(cfgA));
    }
    await refreshHubStorageConfig(cfgA, { fetchImpl: okFetch });
    const testRes = await testHubStorageConfig(cfgA, null, { fetchImpl: okFetch });
    ck('Test endpoint surfaces public_storage_forbidden hard rejection', !testRes.ok && testRes.error === 'public_storage_forbidden' && testRes.latencyMs === 42 && testRes.visibility === 'public');

    let capturedDraftBody: Record<string, unknown> | null = null;
    const msDraftOk = mergeHubStorageWrite(
      { ...EMPTY_HUB_STORAGE, supported: true, loaded: true, canManage: true },
      { ...initialHubStorageForm(EMPTY_HUB_STORAGE), provider: 'modelscope', repoId: 'team/private-files', repoType: 'dataset', revision: 'master', apiToken: 'ms_tok_live' },
    );
    const msDraftTestRes = await testHubStorageConfig(cfgA, msDraftOk.ok ? msDraftOk.body : null, {
      fetchImpl: async (_url, init) => {
        capturedDraftBody = JSON.parse(init.body || '{}') as Record<string, unknown>;
        return { status: 200, ok: true, json: async () => ({ ok: true, provider: 'modelscope', latency_ms: 88, visibility: 'private', message: 'ModelScope 私有仓库连接正常' }) };
      },
    });
    ck('Test endpoint supports ModelScope draft payload with private visibility check',
      msDraftTestRes.ok
      && msDraftTestRes.provider === 'modelscope'
      && msDraftTestRes.visibility === 'private'
      && capturedDraftBody?.provider === 'modelscope'
      && capturedDraftBody?.repo_id === 'team/private-files'
      && capturedDraftBody?.api_token === 'ms_tok_live');

    const cleared = await clearHubStorageConfig(cfgA, { fetchImpl: okFetch });
    ck('DELETE clears Hub storage config', cleared.ok && !getHubStorageSnapshot().configured && !getHubStorageSnapshot().enabled);

    // Old Hub 404 silently degrades to supported=false
    const oldHubFetch: HubStorageFetchLike = async () => ({ status: 404, ok: false, json: async () => ({ error: 'not found' }) });
    setActiveHubStorageConfig(cfgB, { fetchImpl: oldHubFetch });
    await refreshHubStorageConfig(cfgB, { fetchImpl: oldHubFetch, force: true });
    ck('Old Hub 404 silently sets supported=false', !getHubStorageSnapshot().supported && getHubStorageSnapshot().loaded);

    setActiveHubStorageConfig(null);
    ck('Logout resets snapshot to empty', !getHubStorageSnapshot().loaded && !getHubStorageSnapshot().enabled);
  }

  console.log('# 4 Direct upload & download protocol + plain browser Cookie fallback');
  {
    const bytes = new TextEncoder().encode('fake-video-payload-bytes-1234567890');
    const calls: string[] = [];
    const fetchMock = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method || 'GET'} ${url}`);
      if (url.endsWith('/api/uploads/presign')) {
        return Response.json({
          ok: true,
          mode: 'direct',
          provider: 'modelscope',
          file_id: 'abcdef1234567890abcdef1234567890',
          skip_upload: false,
          upload: {
            method: 'PUT',
            url: 'https://www.modelscope.cn/lfs/put/blob1',
            headers: { Authorization: 'Bearer ms_tok', Cookie: 'm_session_id=ms_tok' },
          },
        });
      }
      if (url === 'https://www.modelscope.cn/lfs/put/blob1') {
        const h = (init?.headers || {}) as Record<string, string>;
        ck('Direct PUT uses provider headers (never Hub token)', h.Authorization === 'Bearer ms_tok');
        return new Response('', { status: 200 });
      }
      if (url.endsWith('/api/uploads/complete')) {
        return Response.json({
          ok: true,
          file_id: 'abcdef1234567890abcdef1234567890',
          url: '/api/files/abcdef1234567890abcdef1234567890',
          size: bytes.byteLength,
          mime: 'video/mp4',
          storage_provider: 'modelscope',
        });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    // Tauri Desktop (isPlainBrowser=false): succeeds end-to-end with 0 bytes to Hub
    const upDesktop = await tryDirectUploadBytes({
      serverUrl: 'https://hub.example.com',
      token: 'utok_hub_only',
      bytes,
      name: 'demo.mp4',
      mime: 'video/mp4',
      isPlainBrowser: false,
      fetchImpl: fetchMock,
    });
    ck('Desktop direct upload completes via presign -> PUT -> complete', upDesktop.kind === 'uploaded' && upDesktop.file.file_id === 'abcdef1234567890abcdef1234567890');
    ck('Desktop direct upload hits exact 3 endpoints', calls.length === 3);

    // Plain web browser with Cookie header: cleanly falls back to Hub upload
    const upBrowser = await tryDirectUploadBytes({
      serverUrl: 'https://hub.example.com',
      token: 'utok_hub_only',
      bytes,
      name: 'demo.mp4',
      mime: 'video/mp4',
      isPlainBrowser: true,
      fetchImpl: fetchMock,
    });
    ck('Plain web browser falls back when PUT requires forbidden Cookie header', upBrowser.kind === 'fallback_hub' && upBrowser.corsFallback === true);

    // #6971: Hub streaming relay relative upload.url (`/api/uploads/relay/...`) support for Web, Desktop & Native
    ck('resolvePresignedTargetUrl resolves root-relative Hub paths and preserves absolute URLs',
      resolvePresignedTargetUrl('https://hub.example.com/', '/api/uploads/relay/tk_123') === 'https://hub.example.com/api/uploads/relay/tk_123'
      && resolvePresignedTargetUrl('https://hub.example.com', 'https://b.s3.amazonaws.com/k') === 'https://b.s3.amazonaws.com/k'
      && resolvePresignedTargetUrl('https://hub.example.com', '//evil.example/steal') === '');

    const relayWebUrls: string[] = [];
    const relayLargeBytes = new Uint8Array(HUB_LOCAL_FALLBACK_MAX_BYTES + 1024);
    const upBrowserRelay = await tryDirectUploadBytes({
      serverUrl: 'https://hub.example.com/',
      token: 'utok_hub_only',
      bytes: relayLargeBytes,
      name: 'large-modelscope.zip',
      mime: 'application/zip',
      isPlainBrowser: true,
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const u = String(input);
        relayWebUrls.push(`${init?.method || 'GET'} ${u}`);
        if (u === 'https://hub.example.com/api/uploads/presign') {
          return Response.json({
            ok: true,
            mode: 'direct',
            provider: 'modelscope',
            file_id: 'msrelay1234567890abcdef123456789',
            skip_upload: false,
            upload: {
              method: 'PUT',
              url: '/api/uploads/relay/tk_ms_stream_1',
              headers: { 'Content-Type': 'application/zip' },
            },
          });
        }
        if (u === 'https://hub.example.com/api/uploads/relay/tk_ms_stream_1') {
          return new Response('', { status: 200 });
        }
        if (u === 'https://hub.example.com/api/uploads/complete') {
          return Response.json({
            ok: true,
            file_id: 'msrelay1234567890abcdef123456789',
            url: '/api/files/msrelay1234567890abcdef123456789',
            size: relayLargeBytes.byteLength,
            mime: 'application/zip',
            storage_provider: 'modelscope',
          });
        }
        return new Response('', { status: 404 });
      }) as typeof fetch,
    });
    ck('#6971 Web/Desktop resolves relative /api/uploads/relay/... upload.url cleanly for >12MB ModelScope relay',
      upBrowserRelay.kind === 'uploaded'
      && upBrowserRelay.file.storage_provider === 'modelscope'
      && relayWebUrls[1] === 'PUT https://hub.example.com/api/uploads/relay/tk_ms_stream_1');

    const relayNativePutUrls: string[] = [];
    const upNativeRelay = await tryNativeDirectUpload({
      serverUrl: 'https://hub.example.com/',
      token: 'utok_hub_only',
      name: 'large-native.zip',
      mime: 'application/zip',
      size: HUB_LOCAL_FALLBACK_MAX_BYTES + 2048,
      timeoutMessage: 'timeout',
      fetchImpl: (async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u === 'https://hub.example.com/api/uploads/presign') {
          return Response.json({
            ok: true,
            mode: 'direct',
            provider: 'modelscope',
            file_id: 'msnative1234567890abcdef12345678',
            skip_upload: false,
            upload: {
              method: 'PUT',
              url: '/api/uploads/relay/tk_ms_native_1',
              headers: { 'Content-Type': 'application/zip' },
            },
          });
        }
        if (u === 'https://hub.example.com/api/uploads/complete') {
          return Response.json({
            ok: true,
            file_id: 'msnative1234567890abcdef12345678',
            url: '/api/files/msnative1234567890abcdef12345678',
            size: HUB_LOCAL_FALLBACK_MAX_BYTES + 2048,
            mime: 'application/zip',
            storage_provider: 'modelscope',
          });
        }
        return new Response('', { status: 404 });
      }) as typeof fetch,
      putFile: async (url) => {
        relayNativePutUrls.push(url);
        return { status: 200 };
      },
    });
    ck('#6971 Native resolves relative /api/uploads/relay/... upload.url to full Hub URL',
      upNativeRelay.kind === 'uploaded'
      && relayNativePutUrls.length === 1
      && relayNativePutUrls[0] === 'https://hub.example.com/api/uploads/relay/tk_ms_native_1');

    // Direct download resolution
    ck('extractFileIdFromUrl extracts valid id', extractFileIdFromUrl('https://hub.test/api/files/abcdef1234567890') === 'abcdef1234567890');
    ck('directFileDescriptorUrl rejects short test id', directFileDescriptorUrl('https://hub.test/api/files/x') === null);

    const dlDirect = await resolveDirectDownloadTarget({
      fileUrl: 'https://hub.test/api/files/abcdef1234567890',
      token: 'utok_hub',
      isPlainBrowser: false,
      fetchImpl: (async () => Response.json({
        ok: true,
        mode: 'direct',
        provider: 'modelscope',
        url: 'https://www.modelscope.cn/api/v1/datasets/a/b/repo?FilePath=x',
        headers: { Authorization: 'Bearer ms_tok', Cookie: 'm_session_id=ms_tok' },
      })) as typeof fetch,
    });
    ck('resolveDirectDownloadTarget returns direct ModelScope URL on desktop', dlDirect.kind === 'direct' && dlDirect.url.includes('modelscope.cn'));

    const dlBrowserFallback = await resolveDirectDownloadTarget({
      fileUrl: 'https://hub.test/api/files/abcdef1234567890',
      token: 'utok_hub',
      isPlainBrowser: true,
      fetchImpl: (async () => Response.json({
        ok: true,
        mode: 'direct',
        provider: 'modelscope',
        url: 'https://www.modelscope.cn/api/v1/datasets/a/b/repo?FilePath=x',
        headers: { Authorization: 'Bearer ms_tok', Cookie: 'm_session_id=ms_tok' },
      })) as typeof fetch,
    });
    ck('Plain web browser skips direct ModelScope Cookie download (uses Hub proxy)', dlBrowserFallback.kind === 'hub');

    // Upload Tier-2 (accelerate PUT fails -> regional fallback_upload succeeds)
    const t2Calls: string[] = [];
    const upTier2 = await tryDirectUploadBytes({
      serverUrl: 'https://hub.example.com',
      token: 'utok_hub',
      bytes,
      name: 'demo.png',
      mime: 'image/png',
      isPlainBrowser: false,
      fetchImpl: (async (input: RequestInfo | URL) => {
        const u = String(input);
        t2Calls.push(u);
        if (u.endsWith('/api/uploads/presign')) {
          return Response.json({
            ok: true,
            mode: 'direct',
            provider: 's3',
            file_id: 'tier2app1234567890abcdef12345678',
            skip_upload: false,
            upload: { method: 'PUT', url: 'https://b.s3-accelerate.amazonaws.com/k', headers: {} },
            fallback_upload: { method: 'PUT', url: 'https://b.s3.us-west-1.amazonaws.com/k', headers: {} },
          });
        }
        if (u.includes('s3-accelerate')) throw new Error('edge timeout');
        if (u.includes('s3.us-west-1')) return new Response('', { status: 200 });
        if (u.endsWith('/api/uploads/complete')) {
          return Response.json({ ok: true, file_id: 'tier2app1234567890abcdef12345678', url: '/api/files/tier2app1234567890abcdef12345678', size: bytes.byteLength, mime: 'image/png' });
        }
        return new Response('', { status: 404 });
      }) as typeof fetch,
    });
    ck('Upload Tier-2: retries regional fallback_upload when accelerate PUT fails', upTier2.kind === 'uploaded' && t2Calls.length === 4);

    // Upload Tier-3: <=12MiB direct PUT failure degrades cleanly to Hub /api/upload even on Desktop/Native
    const upTier3 = await tryDirectUploadBytes({
      serverUrl: 'https://hub.example.com',
      token: 'utok_hub',
      bytes,
      name: 'small.png',
      mime: 'image/png',
      isPlainBrowser: false,
      retryDelayMs: 0,
      fetchImpl: (async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.endsWith('/api/uploads/presign')) {
          return Response.json({
            ok: true,
            mode: 'direct',
            provider: 's3',
            file_id: 'tier3app1234567890abcdef12345678',
            skip_upload: false,
            upload: { method: 'PUT', url: 'https://b.s3-accelerate.amazonaws.com/k', headers: {} },
          });
        }
        throw new Error('network unreachable');
      }) as typeof fetch,
    });
    ck('Upload Tier-3: <=12MiB direct network error degrades to Hub fallback', upTier3.kind === 'fallback_hub' && upTier3.degradedFallback === true);

    // P1 regression: Native iOS/Android Tier-1 503 -> Tier-2 200 MUST proceed to /api/uploads/complete!
    const nativeSteps: string[] = [];
    const nativeTier2 = await tryNativeDirectUpload({
      serverUrl: 'https://hub.example.com',
      token: 'utok_hub',
      name: 'big-video.mp4',
      mime: 'video/mp4',
      size: HUB_LOCAL_FALLBACK_MAX_BYTES + 1024 * 1024,
      timeoutMessage: 'timeout',
      fetchImpl: (async (input: RequestInfo | URL) => {
        const u = String(input);
        nativeSteps.push(u);
        if (u.endsWith('/api/uploads/presign')) {
          return Response.json({
            ok: true,
            mode: 'direct',
            provider: 's3',
            file_id: 'nativetier21234567890abcdef12345',
            skip_upload: false,
            upload: { method: 'PUT', url: 'https://b.s3-accelerate.amazonaws.com/k', headers: {} },
            fallback_upload: { method: 'PUT', url: 'https://b.s3.us-west-1.amazonaws.com/k', headers: {} },
          });
        }
        if (u.endsWith('/api/uploads/complete')) {
          return Response.json({
            ok: true,
            file_id: 'nativetier21234567890abcdef12345',
            url: '/api/files/nativetier21234567890abcdef12345',
            size: HUB_LOCAL_FALLBACK_MAX_BYTES + 1024 * 1024,
            mime: 'video/mp4',
          });
        }
        return new Response('', { status: 404 });
      }) as typeof fetch,
      putFile: async (url) => {
        nativeSteps.push(`PUT ${url}`);
        return url.includes('s3-accelerate') ? { status: 503 } : { status: 200 };
      },
    });
    ck(
      'Native iOS/Android P1: Tier-1 503 -> Tier-2 200 clears error and completes upload',
      nativeTier2.kind === 'uploaded' && nativeSteps.length === 4 && nativeSteps[3].endsWith('/api/uploads/complete'),
    );

    // P2 regression: >12MiB in plain browser NEVER falls back to Hub /api/upload on 503 or Cookie restriction
    const oversizeBytes = new Uint8Array(HUB_LOCAL_FALLBACK_MAX_BYTES + 1);
    const browserOversize503 = await tryDirectUploadBytes({
      serverUrl: 'https://hub.example.com',
      token: 'utok_hub',
      bytes: oversizeBytes,
      name: '13mb.mp4',
      mime: 'video/mp4',
      isPlainBrowser: true,
      retryDelayMs: 0,
      fetchImpl: (async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.endsWith('/api/uploads/presign')) {
          return Response.json({
            ok: true,
            mode: 'direct',
            provider: 's3',
            file_id: 'oversize1234567890abcdef12345678',
            skip_upload: false,
            upload: { method: 'PUT', url: 'https://b.s3-accelerate.amazonaws.com/k', headers: {} },
          });
        }
        return new Response('unavailable', { status: 503 });
      }) as typeof fetch,
    });
    ck('Plain browser P2: >12MiB direct 503 returns real error (no Hub 413 fallback)', browserOversize503.kind === 'error' && browserOversize503.error === 'storage_put_503');

    const browserOversizeCookie = await tryDirectUploadBytes({
      serverUrl: 'https://hub.example.com',
      token: 'utok_hub',
      bytes: oversizeBytes,
      name: '13mb-ms.mp4',
      mime: 'video/mp4',
      isPlainBrowser: true,
      fetchImpl: (async () => Response.json({
        ok: true,
        mode: 'direct',
        provider: 'modelscope',
        file_id: 'oversizecookie1234567890abcdef12',
        skip_upload: false,
        upload: { method: 'PUT', url: 'https://www.modelscope.cn/lfs/k', headers: { Cookie: 'm_session_id=x' } },
      })) as typeof fetch,
    });
    ck('Plain browser P2: >12MiB Cookie restriction returns clear error (no Hub 413 fallback)', browserOversizeCookie.kind === 'error' && browserOversizeCookie.error === 'browser_cookie_forbidden');

    // P2 regression: presign 502 on >12MiB returns real 502 error instead of falling into Hub 413 (both Web/Desktop & Native)
    const webPresign502 = await tryDirectUploadBytes({
      serverUrl: 'https://hub.example.com',
      token: 'utok_hub',
      bytes: oversizeBytes,
      name: '13mb-presign.mp4',
      mime: 'video/mp4',
      isPlainBrowser: false,
      retryDelayMs: 0,
      fetchImpl: (async () => Response.json({ ok: false, error: 'storage_presign_failed', message: 'LFS upstream 502' }, { status: 502 })) as typeof fetch,
    });
    ck('Web/Desktop P2: >12MiB presign 502 returns real error (no Hub 413 fallback)', webPresign502.kind === 'error' && webPresign502.error === 'storage_presign_failed');

    const nativePresign502 = await tryNativeDirectUpload({
      serverUrl: 'https://hub.example.com',
      token: 'utok_hub',
      name: '13mb-native.mp4',
      mime: 'video/mp4',
      size: HUB_LOCAL_FALLBACK_MAX_BYTES + 1,
      timeoutMessage: 'timeout',
      retryDelayMs: 0,
      fetchImpl: (async () => Response.json({ ok: false, error: 'storage_presign_failed', message: 'LFS upstream 502' }, { status: 502 })) as typeof fetch,
      putFile: async () => ({ status: 200 }),
    });
    ck('Native P2: >12MiB presign 502 returns real error (no Hub 413 fallback)', nativePresign502.kind === 'error' && nativePresign502.error === 'storage_presign_failed');

    // #6596: dynamic upload deadline scales for 137MB–500MB, PUT sends Uint8Array directly with timeoutMs,
    // and catch distinguishes local IPC/OOM & timeout/abort from real network failures.
    ck('#6596 computeUploadDeadlineMs keeps 120s floor for <=12MiB files',
      computeUploadDeadlineMs(1024 * 1024) === UPLOAD_BASE_DEADLINE_MS
      && computeUploadDeadlineMs(HUB_LOCAL_FALLBACK_MAX_BYTES) === UPLOAD_BASE_DEADLINE_MS);
    const d137 = computeUploadDeadlineMs(143_810_047);
    ck('#6596 computeUploadDeadlineMs scales 137.1MB PPTX into ~579s (between 500s and 900s)',
      d137 > 500_000 && d137 < UPLOAD_MAX_DEADLINE_MS);
    ck('#6596 computeUploadDeadlineMs caps 500MB at 900s aligned with Hub presign TTL',
      computeUploadDeadlineMs(500 * 1024 * 1024) === UPLOAD_MAX_DEADLINE_MS);
    ck('#6596 computeUploadDeadlineMs honors tighter test base overrides',
      computeUploadDeadlineMs(143_810_047, 50) === 50);

    let putBodySeen: unknown = null;
    let putTimeoutSeen: number | undefined;
    const directZeroCopy = await tryDirectUploadBytes({
      serverUrl: 'https://hub.example.com',
      token: 'utok_hub',
      bytes,
      name: 'deck.pptx',
      mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      isPlainBrowser: false,
      timeoutMs: 580_000,
      fetchImpl: (async (input, init) => {
        const u = String(input);
        if (u.endsWith('/api/uploads/presign')) {
          return Response.json({
            ok: true,
            mode: 'direct',
            provider: 's3',
            file_id: 'zerocopy1234567890abcdef12345678',
            skip_upload: false,
            upload: { method: 'PUT', url: 'https://b.s3-accelerate.amazonaws.com/k', headers: {} },
          });
        }
        if (u.includes('s3-accelerate')) {
          putBodySeen = init?.body;
          putTimeoutSeen = init?.timeoutMs;
          return new Response('', { status: 200 });
        }
        if (u.endsWith('/api/uploads/complete')) {
          return Response.json({ ok: true, file_id: 'zerocopy1234567890abcdef12345678', url: '/api/files/zerocopy1234567890abcdef12345678', size: bytes.byteLength, mime: 'application/octet-stream' });
        }
        return new Response('', { status: 404 });
      }),
    });
    ck('#6596 direct PUT passes Uint8Array directly (zero Blob copy) and forwards timeoutMs',
      directZeroCopy.kind === 'uploaded' && putBodySeen === bytes && putTimeoutSeen === 580_000);

    let oomAttempts = 0;
    const oomRes = await tryDirectUploadBytes({
      serverUrl: 'https://hub.example.com',
      token: 'utok_hub',
      bytes: oversizeBytes,
      name: '137mb.pptx',
      mime: 'application/octet-stream',
      isPlainBrowser: false,
      fetchImpl: (async (input) => {
        const u = String(input);
        if (u.endsWith('/api/uploads/presign')) {
          return Response.json({
            ok: true,
            mode: 'direct',
            provider: 's3',
            file_id: 'oomtest1234567890abcdef123456789',
            skip_upload: false,
            upload: { method: 'PUT', url: 'https://b.s3-accelerate.amazonaws.com/k', headers: {} },
            fallback_upload: { method: 'PUT', url: 'https://b.s3.us-west-2.amazonaws.com/k', headers: {} },
          });
        }
        oomAttempts++;
        throw new RangeError('Out of memory');
      }),
    });
    ck('#6596 local OOM/IPC error reports storage_put_local_ipc (not storage_put_network) and aborts candidate loop',
      oomRes.kind === 'error'
      && oomRes.error === 'storage_put_local_ipc'
      && !oomRes.message.includes('连接失败')
      && oomAttempts === 1);

    const abortCtrl = new AbortController();
    abortCtrl.abort();
    const abortRes = await tryDirectUploadBytes({
      serverUrl: 'https://hub.example.com',
      token: 'utok_hub',
      bytes: oversizeBytes,
      name: '137mb.pptx',
      mime: 'application/octet-stream',
      isPlainBrowser: false,
      signal: abortCtrl.signal,
      fetchImpl: (async (input) => {
        const u = String(input);
        if (u.endsWith('/api/uploads/presign')) {
          return Response.json({
            ok: true,
            mode: 'direct',
            provider: 's3',
            file_id: 'abort1234567890abcdef12345678901',
            skip_upload: false,
            upload: { method: 'PUT', url: 'https://b.s3-accelerate.amazonaws.com/k', headers: {} },
          });
        }
        throw new Error('Request cancelled');
      }),
    });
    ck('#6596 cancelled/timeout PUT reports storage_put_timeout instead of network failure',
      abortRes.kind === 'error' && abortRes.error === 'storage_put_timeout');
    ck('#6596 classifyDirectPutError distinguishes ipc, timeout, and network cleanly',
      classifyDirectPutError(new Error('pooled_fetch_ipc_unsupported')).error === 'storage_put_local_ipc'
      && classifyDirectPutError(new Error('[timeout] operation timed out')).error === 'storage_put_timeout'
      && classifyDirectPutError(new TypeError('Failed to fetch')).error === 'storage_put_network');

    // Download 3-tier cascade on desktop-download: primary -> fallback_url -> Hub ?proxy=1
    const dlCalls: string[] = [];
    const dlOut = await downloadAuthedBytes(
      (async (input: RequestInfo | URL) => {
        const u = String(input);
        dlCalls.push(u);
        if (u.endsWith('/direct')) {
          return Response.json({
            ok: true,
            mode: 'direct',
            provider: 's3',
            url: 'https://b.s3-accelerate.amazonaws.com/k',
            fallback_url: 'https://b.s3.us-west-1.amazonaws.com/k',
            headers: {},
          });
        }
        if (u.includes('s3-accelerate')) throw new Error('edge fail');
        if (u.includes('s3.us-west-1')) return new Response('err', { status: 503 });
        if (u === appendHubProxyParam('https://hub.test/api/files/abcdef1234567890')) {
          return new Response(bytes, { status: 200, headers: { 'content-length': String(bytes.byteLength) } });
        }
        return new Response('', { status: 404 });
      }) as typeof fetch,
      'https://hub.test/api/files/abcdef1234567890',
      'utok_hub',
    );
    ck('Desktop download cascades primary -> regional fallback -> Hub ?proxy=1', dlOut.byteLength === bytes.byteLength && dlCalls.length === 4 && dlCalls[3].endsWith('?proxy=1'));

    // Native iOS/Android downloadAttachmentWith 3-tier cascade: primary -> fallbackUrl -> Hub ?proxy=1
    const nativeUrls: string[] = [];
    const memFiles = new Map<string, string>();
    const fakeFs: DownloadFs = {
      async getInfoAsync(uri) {
        const v = memFiles.get(uri);
        return v !== undefined ? { exists: true, size: v.length } : { exists: false };
      },
      async downloadAsync(url, dest) {
        nativeUrls.push(url);
        if (url.includes('s3-accelerate')) throw new Error('tls reset');
        if (url.includes('s3.us-west-1')) {
          memFiles.set(dest, 'bad');
          return { status: 503 };
        }
        memFiles.set(dest, 'native-ok-bytes');
        return { status: 200, headers: { 'content-length': '15' } };
      },
      async deleteAsync(uri) { memFiles.delete(uri); },
      async moveAsync({ from, to }) {
        const v = memFiles.get(from);
        if (v !== undefined) { memFiles.set(to, v); memFiles.delete(from); }
      },
      async readAsStringAsync(uri) { return memFiles.get(uri) ?? ''; },
      async readDirectoryAsync() { return []; },
      async writeAsStringAsync(uri, contents) { memFiles.set(uri, contents); },
    };
    const landed = await downloadAttachmentWith(
      fakeFs,
      '/cache/',
      'https://hub.test',
      'utok_hub',
      'nativefb12345678',
      'pic.png',
      'image/png',
      undefined,
      async () => ({
        url: 'https://b.s3-accelerate.amazonaws.com/k',
        fallbackUrl: 'https://b.s3.us-west-1.amazonaws.com/k',
        headers: {},
      }),
    );
    ck('Native iOS/Android downloadAttachmentWith cascades primary -> regional -> Hub ?proxy=1', landed.includes('nativefb12345678') && nativeUrls.length === 3 && nativeUrls[2] === 'https://hub.test/api/files/nativefb12345678?proxy=1');
  }

  console.log('# 5 Security & wiring contracts');
  {
    for (const f of ['src/hub-storage.ts', 'src/HubStorageSettingsCard.tsx', 'src/direct-storage.ts']) {
      ck(`${f} has zero console.* logging`, !/\bconsole\.(log|info|warn|error|debug)\s*\(/.test(read(f)));
    }
    const appSrc = read('App.tsx');
    ck('App.tsx wires setActiveHubStorageConfig and refreshHubStorageConfig', appSrc.includes('setActiveHubStorageConfig(cfg)') && appSrc.includes('refreshHubStorageConfig(cfg)'));
    const settingsSrc = read('src/SettingsScreen.tsx');
    for (const source of [settingsSrc, read('src/SettingsPhonePages.tsx')]) {
      ck('Account settings links to the server editor without embedding another form',
        source.includes('placement="settings"') && !source.includes('<HubStorageSettingsCard') && !source.includes('HubStorageEditPage'));
    }
    const daemon = read('src/DaemonManagementScreen.tsx');
    ck('Server overview, sidebar and daemon management all expose the editor',
      read('src/ServerScreen.tsx').includes('placement="server"') && read('src/ServerSidebar.tsx').includes('placement="nav"')
      && daemon.includes('placement="mobile"') && daemon.includes('placement="daemon"'));
    const standalone = read('src/DaemonSettingsWindow.tsx');
    ck('Dedicated daemon window binds and releases the scoped storage store',
      standalone.includes('setActiveHubStorageConfig(cfg)') && standalone.includes('setActiveHubStorageConfig(null)'));
    const cardSrc = read('src/HubStorageSettingsCard.tsx');
    ck('No provider message or warning is echoed into the UI', !cardSrc.includes('res.message') && !cardSrc.includes('text: res.warning'));
    ck('HubStorageSettingsCard removes public_base_url input (strict private-only)', !cardSrc.includes('hub-storage-public-url') && !cardSrc.includes('publicUrlLabel'));
    ck('HubStorageSettingsCard re-enables ModelScope selection, restores ModelScope form fields, and surfaces Hub streaming relay hint',
      cardSrc.includes('SELECTABLE_HUB_STORAGE_PROVIDERS')
      && cardSrc.includes('hub-storage-repo-id')
      && cardSrc.includes('hub-storage-repotype-')
      && cardSrc.includes('hub-storage-revision')
      && cardSrc.includes('hub-storage-api-token')
      && cardSrc.includes('hubStorage.modelscopeRelayHint')
      && !cardSrc.includes('hubStorage.modelscopeDisabledHint')
      && !cardSrc.includes('hub-storage-legacy-modelscope'));
    ck('Technical encryption/acceleration details moved into Advanced options note',
      cardSrc.includes('hub-storage-advanced-note') && cardSrc.includes('hubStorage.advancedNote'));

    // Guard against directional words (下面/below) in footer strings and verify plain-language adminFooter
    let badFooter = false;
    for (const lang of ['zh', 'en'] as const) {
      setLanguagePreference(lang);
      for (const k of ['hubStorage.adminFooter', 'hubStorage.advancedNote', 'hubStorage.memberFooterEnabled', 'hubStorage.memberFooterDisabled', 'hubStorage.vaultMissing', 'hubStorage.phoneHint', 'hubStorage.hubManagedFooter', 'hubStorage.hubManagedSummary', 'hubStorage.modelscopeRelayHint']) {
        if (/下面|下方|以下|below/i.test(t(k))) badFooter = true;
      }
    }
    setLanguagePreference('zh');
    ck('No footer copy uses forbidden directional words (下面/below)', !badFooter);
    ck('Main adminFooter uses plain Chinese without AES-256-GCM / s3-accelerate jargon',
      t('hubStorage.adminFooter').includes('私有')
      && t('hubStorage.adminFooter').includes('ModelScope')
      && !t('hubStorage.adminFooter').includes('AES-256-GCM')
      && !t('hubStorage.adminFooter').includes('s3-accelerate'));
    ck('Advanced note holds transfer acceleration and AES-256-GCM details',
      t('hubStorage.advancedNote').includes('s3-accelerate.amazonaws.com')
      && t('hubStorage.advancedNote').includes('AES-256-GCM'));

    // Hub-managed default storage state parsing & override credential discipline
    const managedSnap = await refreshHubStorageConfig(
      { serverUrl: 'https://managed-hub.test', token: 'utok_m1', networkId: 'net_m1' },
      {
        force: true,
        fetchImpl: async () => ({
          status: 200,
          ok: true,
          json: async () => ({
            ok: true,
            network_id: 'net_m1',
            enabled: true,
            configured: true,
            source: 'hub_managed',
            hub_managed_available: true,
            provider: 's3',
            bucket: 'anet-platform-private',
            region: 'us-west-1',
            endpoint: 'https://s3-accelerate.amazonaws.com',
            prefix: 'anet-files',
            public_base_url: '',
            max_file_bytes: 150 * 1024 * 1024,
            key_hint: '…MPLE',
            can_manage: true,
            vault_ready: true,
            updated_at: null,
          }),
        }),
      },
    );
    ck('Parses Hub-managed storage source and hubManagedAvailable cleanly',
      managedSnap.configured && managedSnap.enabled && managedSnap.source === 'hub_managed' && managedSnap.hubManagedAvailable);
    const overrideWithoutSecret = mergeHubStorageWrite(managedSnap, initialHubStorageForm(managedSnap));
    ck('Overriding Hub-managed storage requires network own credentials (never reuses Hub env secret)',
      !overrideWithoutSecret.ok && overrideWithoutSecret.reasonKey === 'hubStorage.err.akSkRequired');
    let testedEmptyBody = '';
    const testManaged = await testHubStorageConfig(
      { serverUrl: 'https://managed-hub.test', token: 'utok_m1', networkId: 'net_m1' },
      undefined,
      {
        fetchImpl: async (_url, init) => {
          testedEmptyBody = init.body || '';
          return { status: 200, ok: true, json: async () => ({ ok: true, provider: 's3', latency_ms: 42, visibility: 'private', message: 'S3 私有桶连接正常' }) };
        },
      },
    );
    ck('Testing Hub-managed storage sends no draft credentials and succeeds', testManaged.ok && !testedEmptyBody.includes('access_key'));
    ck('HubStorageSettingsCard renders Hub-managed summary & customize toggle',
      cardSrc.includes('hub-storage-managed-summary') && cardSrc.includes('hub-storage-test-managed') && cardSrc.includes('hub-storage-customize-toggle'));

    // ModelScope setup guides, 3 direct URLs, openExternal wiring, and bilingual copy
    ck('HubStorageSettingsCard wires openExternal and all 3 ModelScope guide URLs',
      cardSrc.includes("from './open-external'")
      && cardSrc.includes('openExternal(')
      && cardSrc.includes('https://modelscope.cn/datasets/create')
      && cardSrc.includes('https://modelscope.cn/models/create')
      && cardSrc.includes('https://modelscope.cn/my/myaccesstoken')
      && cardSrc.includes('hub-storage-ms-repo-link')
      && cardSrc.includes('hub-storage-ms-repo-guide')
      && cardSrc.includes('hub-storage-ms-token-link')
      && cardSrc.includes('hub-storage-ms-token-guide'));
    {
      const guideKeys = [
        'hubStorage.repoIdGuide',
        'hubStorage.tokenGuide',
        'hubStorage.createDatasetLink',
        'hubStorage.createModelLink',
        'hubStorage.getTokenLink',
      ] as const;
      setLanguagePreference('zh');
      const zhRepo = t('hubStorage.repoIdGuide');
      const zhToken = t('hubStorage.tokenGuide');
      const zhDataset = t('hubStorage.createDatasetLink');
      const zhModel = t('hubStorage.createModelLink');
      const zhTokenLink = t('hubStorage.getTokenLink');
      const zhOk = zhRepo.includes('modelscope.cn') && zhRepo.includes('私有') && zhRepo.includes('master')
        && zhToken.includes('个人中心') && zhToken.includes('Access Token')
        && zhDataset.includes('数据集') && zhModel.includes('模型') && zhTokenLink.includes('Access Token');
      const zhNoDir = guideKeys.every(k => !/下面|下方|以下|below/i.test(t(k)));

      setLanguagePreference('en');
      const enRepo = t('hubStorage.repoIdGuide');
      const enToken = t('hubStorage.tokenGuide');
      const enOk = enRepo.toLowerCase().includes('modelscope.cn') && enRepo.toLowerCase().includes('private')
        && enToken.toLowerCase().includes('access token')
        && guideKeys.every(k => t(k) !== k);
      const enNoDir = guideKeys.every(k => !/下面|下方|以下|below/i.test(t(k)));
      setLanguagePreference('zh');

      ck('ModelScope repoId & token guides provide exact zh/en navigation paths and direct link labels', zhOk && enOk);
      ck('ModelScope guide copy respects directional-word guard (no 下面/下方/以下/below)', zhNoDir && enNoDir);
    }
  }

  console.log(`\nhub-storage: ${pass}/${total} passed`);
  if (pass !== total) process.exit(1);
};

void run();
