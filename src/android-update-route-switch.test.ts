// #7001 PR1/2 — Android updater live speed, sustained slow-speed hint & manual route switching tests.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import {
  __resetAndroidUpdaterForTest,
  androidBrowserApkUrl,
  androidUpdateSnapshot,
  checkAndroidUpdate,
  downloadAndroidUpdate,
  subscribeAndroidUpdates,
  switchAndroidUpdateRoute,
} from './android-updater';
import {
  apkCacheFileName,
  githubApkUrl,
  mirrorApkUrl,
  mirrorManifestUrl,
  mirrorSumsUrl,
  MIRROR_VERSION_URL,
  type AndroidUpdateState,
} from './android-update-core';
import { androidPromptView } from './update-prompt-model';
import {
  alternateApkRoute,
  createRoutePrefsStore,
  createSpeedTracker,
  formatDownloadSpeed,
  memoryRouteStorage,
  ROUTE_LAST_OK_KEY,
  routeDisplayName,
  SLOW_SPEED_BYTES_PER_SEC,
  SLOW_SPEED_DURATION_MS,
  switchRouteLabel,
} from './update-route';

// ── 1. Pure speed formatting, sustained slow detector & route labels ──────
{
  assert.equal(formatDownloadSpeed(undefined), undefined);
  assert.equal(formatDownloadSpeed(0), undefined);
  assert.equal(formatDownloadSpeed(-50), undefined);
  assert.equal(formatDownloadSpeed(512), '512 B/s');
  assert.equal(formatDownloadSpeed(284 * 1024), '284 KB/s');
  assert.equal(formatDownloadSpeed(1.2 * 1024 * 1024), '1.2 MB/s');

  assert.equal(routeDisplayName('mirror', 'zh'), '国内镜像');
  assert.equal(routeDisplayName('github', 'zh'), 'GitHub');
  assert.equal(routeDisplayName('mirror', 'en'), 'China Mirror');
  assert.equal(switchRouteLabel('github', 'zh'), '切到 GitHub');
  assert.equal(switchRouteLabel('mirror', 'zh'), '切到国内镜像');
  assert.equal(switchRouteLabel('github', 'en'), 'Switch to GitHub');
  assert.equal(switchRouteLabel('mirror', 'en'), 'Switch to China Mirror');

  // Speed tracker: 284 KB/s sustained >= 5s -> slow=true; recovery -> slow=false
  let now = 10_000;
  const tracker = createSpeedTracker(() => now);
  assert.equal(tracker.push(0).bytesPerSec, undefined);
  now += 1000;
  const s1 = tracker.push(284 * 1024);
  assert.ok(s1.bytesPerSec != null && Math.abs(s1.bytesPerSec - 284 * 1024) < 2048);
  assert.equal(s1.slow, false, 'not slow before 5s sustained');
  for (let i = 2; i <= 6; i++) {
    now += 1000;
    const s = tracker.push(i * 284 * 1024);
    if (i < 6) assert.equal(s.slow, false);
    else assert.equal(s.slow, true, 'slow after 5s sustained below threshold');
  }
  // Speed recovers above threshold -> slow clears
  now += 1000;
  const fast = tracker.push(6 * 284 * 1024 + SLOW_SPEED_BYTES_PER_SEC * 3);
  assert.equal(fast.slow, false, 'slow clears when speed recovers');
  assert.ok(SLOW_SPEED_DURATION_MS >= 5000);

  // Alternate route visibility: universal APK has alternate; non-universal GitHub-only does not
  const uniApk = { name: apkCacheFileName('0.2.824'), url: mirrorApkUrl('0.2.824'), source: 'mirror' as const };
  const ghOnlyApk = { name: 'Agent.Network_0.2.824_arm64.apk', url: 'https://github.com/sleep2agi/agent-network-app/releases/download/desktop-v0.2.824/Agent.Network_0.2.824_arm64.apk', source: 'github' as const };
  assert.equal(alternateApkRoute('mirror', '0.2.824', uniApk), 'github');
  assert.equal(alternateApkRoute('github', '0.2.824', uniApk), 'mirror');
  assert.equal(alternateApkRoute('github', '0.2.824', ghOnlyApk), null);
  assert.equal(alternateApkRoute(undefined, '0.2.824', uniApk), null);
}

// ── 2. androidPromptView exposes route/speed/switch ONLY while downloading ─
{
  const SIZE = 80 * 1024 * 1024;
  const rel = {
    version: '0.2.824',
    notes: "What's new in 0.2.824:\n- fix",
    releaseUrl: 'https://github.com/sleep2agi/agent-network-app/releases/tag/desktop-v0.2.824',
    checkRoute: 'mirror' as const,
    apk: { name: apkCacheFileName('0.2.824'), url: mirrorApkUrl('0.2.824'), size: SIZE, sha256: 'a'.repeat(64), source: 'mirror' as const },
  };
  const avail = androidPromptView({ ...rel, kind: 'available' }, { currentVersion: '0.2.823' })!;
  assert.equal(avail.progress, undefined);

  const dl = androidPromptView(
    { ...rel, kind: 'downloading', route: 'mirror', percent: 18, written: 14_400_000, total: SIZE, speedBps: 284 * 1024, slow: true },
    { currentVersion: '0.2.823' },
  )!;
  assert.equal(dl.progress?.route, 'mirror');
  assert.equal(dl.progress?.routeLabel, '国内镜像');
  assert.equal(dl.progress?.speedText, '284 KB/s');
  assert.equal(dl.progress?.slow, true);
  assert.equal(dl.progress?.switchTarget, 'github');
  assert.equal(dl.progress?.switchLabel, '切到 GitHub');

  const dlEn = androidPromptView(
    { ...rel, kind: 'downloading', route: 'mirror', percent: 18, written: 14_400_000, total: SIZE, speedBps: 1.2 * 1024 * 1024 },
    { currentVersion: '0.2.823', lang: 'en' },
  )!;
  assert.equal(dlEn.progress?.routeLabel, 'China Mirror');
  assert.equal(dlEn.progress?.speedText, '1.2 MB/s');
  assert.equal(dlEn.progress?.switchLabel, 'Switch to GitHub');

  const verifying = androidPromptView(
    { ...rel, kind: 'downloading', route: 'mirror', percent: 100, verifying: true },
    { currentVersion: '0.2.823' },
  )!;
  assert.equal(verifying.progress?.switchTarget, undefined, 'hide switch during sha256 verify');

  // Single-source non-universal GitHub APK hides switch button
  const ghOnlyRel = {
    ...rel,
    apk: { name: 'Agent.Network_0.2.824_arm64.apk', url: 'https://github.com/sleep2agi/agent-network-app/releases/download/desktop-v0.2.824/Agent.Network_0.2.824_arm64.apk', size: SIZE, sha256: 'a'.repeat(64), source: 'github' as const },
  };
  const ghOnlyDl = androidPromptView(
    { ...ghOnlyRel, kind: 'downloading', route: 'github', percent: 10, written: 8_000_000, total: SIZE, speedBps: 300 * 1024 },
    { currentVersion: '0.2.823' },
  )!;
  assert.equal(ghOnlyDl.progress?.routeLabel, 'GitHub');
  assert.equal(ghOnlyDl.progress?.switchTarget, undefined, 'no switch when mirror lacks non-universal asset');
  assert.equal(ghOnlyDl.progress?.switchLabel, undefined);
}

// ── 3. Runtime abort + generation-safe switch + stale callback guard + SHA-256 + lastGood ─
{
  const SIZE = 2_000_000;
  const APK = new Uint8Array(4096).map((_, i) => (i * 17 + 3) & 255);
  const GOOD_SHA = createHash('sha256').update(APK).digest('hex');
  const apkName = apkCacheFileName('0.2.824');
  const msUrl = mirrorApkUrl('0.2.824');
  const ghUrl = githubApkUrl('0.2.824');

  let clock = 100_000;
  const files = new Map<string, Uint8Array>();
  const created: string[] = [];
  const paused: string[] = [];
  const deleted: string[] = [];
  const intents: any[] = [];
  let mirrorProgressCb: ((p: { totalBytesWritten: number; totalBytesExpectedToWrite: number }) => void) | undefined;
  let resolveMirrorDl: ((v: any) => void) | undefined;

  const FileSystem = {
    cacheDirectory: 'file:///cache/',
    makeDirectoryAsync: async () => {},
    readDirectoryAsync: async () => [],
    deleteAsync: async (u: string) => { deleted.push(u); files.delete(u); },
    getInfoAsync: async (u: string) => (files.has(u) ? { exists: true, size: SIZE } : { exists: false }),
    getContentUriAsync: async (u: string) => `content://test/${u}`,
    createDownloadResumable: (url: string, fileUri: string, _opts: unknown, cb: any) => {
      created.push(url);
      if (url === msUrl) {
        mirrorProgressCb = cb;
        return {
          downloadAsync: () => new Promise(resolve => {
            resolveMirrorDl = resolve;
            files.set(fileUri, APK.subarray(0, 100));
            cb({ totalBytesWritten: 0, totalBytesExpectedToWrite: SIZE });
          }),
          resumeAsync: async () => undefined,
          pauseAsync: async () => {
            paused.push(url);
            resolveMirrorDl?.(undefined);
            return { resumeData: 'r' };
          },
        };
      }
      // GitHub download succeeds fast!
      return {
        downloadAsync: async () => {
          clock += 1000;
          cb({ totalBytesWritten: 1_200_000, totalBytesExpectedToWrite: SIZE });
          // Fire a stale progress callback from the aborted mirror resumable mid-GitHub download!
          mirrorProgressCb?.({ totalBytesWritten: 284_000, totalBytesExpectedToWrite: SIZE });
          clock += 1000;
          cb({ totalBytesWritten: SIZE, totalBytesExpectedToWrite: SIZE });
          files.set(fileUri, APK);
          return { status: 200, uri: fileUri };
        },
        resumeAsync: async () => undefined,
        pauseAsync: async () => { paused.push(url); return { resumeData: 'r' }; },
      };
    },
  };

  const st = memoryRouteStorage();
  const routeStore = createRoutePrefsStore(st);
  __resetAndroidUpdaterForTest(
    {
      FileSystem,
      IntentLauncher: { startActivityAsync: async (a: string, p: any) => { intents.push({ a, p }); } },
      openURL: async () => {},
      hashFile: async (uri: string) => createHash('sha256').update(files.get(uri)!).digest('hex'),
    },
    { routeStore, now: () => clock },
  );

  const fetchImpl = (async (url: string, init?: any) => {
    const key = init?.method === 'HEAD' ? `HEAD ${url}` : url;
    const map: Record<string, { status: number; body?: string; headers?: Record<string, string> }> = {
      [MIRROR_VERSION_URL]: { status: 200, body: '0.2.824\n' },
      [mirrorSumsUrl('0.2.824')]: { status: 200, body: `${GOOD_SHA}  ${apkName}\n` },
      [mirrorManifestUrl('0.2.824')]: { status: 200, body: JSON.stringify({ version: '0.2.824', notes: "What's new in 0.2.824:\n- fix" }) },
      [`HEAD ${msUrl}`]: { status: 200, headers: { 'content-length': String(SIZE) } },
    };
    const r = map[key] ?? { status: 404, body: '' };
    return { ok: r.status >= 200 && r.status < 300, status: r.status, headers: { get: (k: string) => r.headers?.[k.toLowerCase()] ?? null }, text: async () => r.body ?? '', json: async () => JSON.parse(r.body ?? 'null') };
  }) as unknown as typeof fetch;

  await checkAndroidUpdate('0.2.823', { fetchImpl, minVisibleMs: 0, sleep: async () => {} });
  const seen: AndroidUpdateState[] = [];
  const off = subscribeAndroidUpdates(() => seen.push(androidUpdateSnapshot()));

  // Start mirror download (stays pending until paused by route switch)
  const dlPromise = downloadAndroidUpdate();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(androidUpdateSnapshot().kind, 'downloading');
  assert.equal((androidUpdateSnapshot() as any).route, 'mirror');
  assert.equal(androidBrowserApkUrl(), msUrl, 'browser URL follows mirror initially');

  // Stream slow chunks at 284 KB/s for 6 seconds -> speed & slow=true reported
  for (let sec = 1; sec <= 6; sec++) {
    clock += 1000;
    mirrorProgressCb?.({ totalBytesWritten: sec * 284 * 1024, totalBytesExpectedToWrite: SIZE });
  }
  const slowSnap = androidUpdateSnapshot() as any;
  assert.equal(slowSnap.route, 'mirror');
  assert.ok(slowSnap.speedBps > 200_000 && slowSnap.speedBps < 350_000, 'live speed tracked around 284 KB/s');
  assert.equal(slowSnap.slow, true, 'sustained >=5s low speed sets slow=true');

  // Click "切到 GitHub"
  await switchAndroidUpdateRoute();
  await dlPromise;
  off();

  assert.deepEqual(paused, [msUrl], 'old mirror download aborted via pauseAsync');
  assert.ok(deleted.some(u => u.endsWith(apkName)), 'partial mirror temp APK cleaned up');
  assert.deepEqual(created, [msUrl, ghUrl], 'switched cleanly to GitHub URL');
  assert.equal(androidBrowserApkUrl(), ghUrl, 'browser URL follows switched GitHub route');
  assert.equal(androidUpdateSnapshot().kind, 'ready', 'GitHub download completed & passed sha256');
  assert.equal((androidUpdateSnapshot() as any).route, 'github');
  assert.equal(st.data[ROUTE_LAST_OK_KEY], 'github', 'successful switched route saved to lastGood');
  assert.equal(intents.length, 1, 'installer launched after sha256 verify');

  // Ensure stale mirror progress callback NEVER overwrote GitHub route or regressed written bytes
  const ghStates = seen.filter(s => s.kind === 'downloading' && s.route === 'github' && !s.verifying);
  assert.ok(ghStates.length >= 1);
  assert.equal(ghStates.some(s => s.kind === 'downloading' && s.written === 284_000), false, 'stale mirror callback rejected by generation token');

  // Calling switchAndroidUpdateRoute outside downloading (ready) is a safe no-op
  await switchAndroidUpdateRoute('mirror');
  assert.equal(androidUpdateSnapshot().kind, 'ready', 'switch outside downloading is a no-op');
}

// ── 3b. Switched route SHA-256 mismatch rejects install & does not record lastGood ─
{
  const SIZE = 1000;
  const GOOD = new Uint8Array(SIZE).fill(7);
  const BAD = new Uint8Array(SIZE).fill(9);
  const GOOD_SHA = createHash('sha256').update(GOOD).digest('hex');
  const apkName = apkCacheFileName('0.2.825');
  const msUrl = mirrorApkUrl('0.2.825');
  const ghUrl = githubApkUrl('0.2.825');
  const files = new Map<string, Uint8Array>();
  let resolveMirror!: (v: any) => void;
  let mirrorAttempt = 0;

  const FileSystem = {
    cacheDirectory: 'file:///cache/',
    makeDirectoryAsync: async () => {},
    readDirectoryAsync: async () => [],
    deleteAsync: async (u: string) => { files.delete(u); },
    getInfoAsync: async (u: string) => (files.has(u) ? { exists: true, size: SIZE } : { exists: false }),
    getContentUriAsync: async (u: string) => u,
    createDownloadResumable: (url: string, fileUri: string) => {
      if (url === msUrl && ++mirrorAttempt === 1) {
        return {
          downloadAsync: () => new Promise(resolve => { resolveMirror = resolve; }),
          resumeAsync: async () => undefined,
          pauseAsync: async () => { resolveMirror(undefined); return { resumeData: 'r' }; },
        };
      }
      return {
        downloadAsync: async () => {
          files.set(fileUri, BAD); // Both bad -> must fail sha256 and never install or persist lastGood
          return { status: 200, uri: fileUri };
        },
        resumeAsync: async () => undefined,
        pauseAsync: async () => ({ resumeData: 'r' }),
      };
    },
  };
  const st = memoryRouteStorage();
  const routeStore = createRoutePrefsStore(st);
  __resetAndroidUpdaterForTest(
    {
      FileSystem,
      IntentLauncher: { startActivityAsync: async () => { throw new Error('must not install bad sha'); } },
      openURL: async () => {},
      hashFile: async (uri: string) => createHash('sha256').update(files.get(uri)!).digest('hex'),
    },
    { routeStore },
  );
  const fetchImpl = (async (url: string, init?: any) => {
    const key = init?.method === 'HEAD' ? `HEAD ${url}` : url;
    const map: Record<string, { status: number; body?: string; headers?: Record<string, string> }> = {
      [MIRROR_VERSION_URL]: { status: 200, body: '0.2.825\n' },
      [mirrorSumsUrl('0.2.825')]: { status: 200, body: `${GOOD_SHA}  ${apkName}\n` },
      [mirrorManifestUrl('0.2.825')]: { status: 200, body: JSON.stringify({ version: '0.2.825', notes: "What's new in 0.2.825:\n- fix" }) },
      [`HEAD ${msUrl}`]: { status: 200, headers: { 'content-length': String(SIZE) } },
    };
    const r = map[key] ?? { status: 404, body: '' };
    return { ok: r.status >= 200 && r.status < 300, status: r.status, headers: { get: (k: string) => r.headers?.[k.toLowerCase()] ?? null }, text: async () => r.body ?? '', json: async () => JSON.parse(r.body ?? 'null') };
  }) as unknown as typeof fetch;

  await checkAndroidUpdate('0.2.824', { fetchImpl, minVisibleMs: 0, sleep: async () => {} });
  const dlP = downloadAndroidUpdate();
  await new Promise(r => setTimeout(r, 15));
  await switchAndroidUpdateRoute('github');
  await dlP;
  assert.equal(androidUpdateSnapshot().kind, 'download-error', 'bad sha256 on switched route rejected');
  assert.equal(st.data[ROUTE_LAST_OK_KEY], undefined, 'failed switched route never saved to lastGood');
}

// ── 4. Hygiene & UI wiring contracts ──────────────────────────────────────
{
  const promptSrc = fs.readFileSync('src/AndroidUpdatePrompt.tsx', 'utf8');
  const routeSrc = fs.readFileSync('src/update-route.ts', 'utf8');
  const modelSrc = fs.readFileSync('src/update-prompt-model.ts', 'utf8');
  assert.equal(/console\./.test(promptSrc), false, 'AndroidUpdatePrompt.tsx has zero console.*');
  assert.equal(/console\./.test(routeSrc), false, 'update-route.ts has zero console.*');
  assert.equal(/console\./.test(modelSrc), false, 'update-prompt-model.ts has zero console.*');
  assert.ok(promptSrc.includes('android-update-route-row'), 'renders route + speed row in downloading state');
  assert.ok(promptSrc.includes('android-update-switch-route'), 'renders one-tap switch route button');
  assert.ok(promptSrc.includes('switchAndroidUpdateRoute'), 'wires switchAndroidUpdateRoute');
}

console.log('PASS #7001 PR1: Android update live speed, sustained slow hint, generation-safe route switch & sha256 verified');
