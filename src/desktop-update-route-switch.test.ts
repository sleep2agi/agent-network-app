// #7001 PR2/2 — Desktop updater live speed, sustained >=5s slow hint & signed mid-download route switch tests.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  __resetDesktopUpdaterForTest,
  checkDesktopUpdate,
  desktopUpdateSnapshot,
  installDesktopUpdate,
  subscribeDesktopUpdates,
  switchDesktopUpdateRoute,
  type DesktopRouteUpdateHandle,
} from './desktop-updater';
import { desktopPromptView } from './update-prompt-model';
import { createRoutePrefsStore, memoryRouteStorage, ROUTE_LAST_OK_KEY, type UpdateRoute } from './update-route';

function makeRawJson(version: string, route: UpdateRoute) {
  const url = route === 'mirror'
    ? `https://modelscope.cn/datasets/SmartFlowAI/agent-network-releases/resolve/master/desktop/${version}/ANet_${version}_aarch64.app.tar.gz`
    : `https://github.com/sleep2agi/agent-network-app/releases/download/desktop-v${version}/ANet_${version}_aarch64.app.tar.gz`;
  return {
    version,
    notes: `What's new in ${version}:\n- desktop route switch`,
    pub_date: '2026-12-29T03:00:00Z',
    platforms: {
      'darwin-aarch64': { url, signature: 'dW50cnVzdGVkIGNvbW1lbnQ=' },
    },
  };
}

// ── 1. desktopPromptView exposes route/speed/switch ONLY while downloading ─
{
  const SIZE = 90 * 1024 * 1024;
  const avail = desktopPromptView(
    { kind: 'available', version: '0.2.825', notes: '', currentVersion: '0.2.824', source: 'github' },
    '0.2.824',
  )!;
  assert.equal(avail.progress, undefined);

  const dl = desktopPromptView(
    {
      kind: 'downloading',
      version: '0.2.825',
      currentVersion: '0.2.824',
      source: 'github',
      percent: 24,
      downloaded: 21_600_000,
      total: SIZE,
      speedBps: 284 * 1024,
      slow: true,
      canSwitchRoute: true,
    },
    '0.2.824',
  )!;
  assert.equal(dl.progress?.route, 'github');
  assert.equal(dl.progress?.routeLabel, 'GitHub');
  assert.equal(dl.progress?.speedText, '284 KB/s');
  assert.equal(dl.progress?.slow, true);
  assert.equal(dl.progress?.switchTarget, 'mirror');
  assert.equal(dl.progress?.switchLabel, '切到国内镜像');

  const dlEn = desktopPromptView(
    {
      kind: 'downloading',
      version: '0.2.825',
      currentVersion: '0.2.824',
      source: 'mirror',
      percent: 40,
      downloaded: 36_000_000,
      total: SIZE,
      speedBps: 1.5 * 1024 * 1024,
      canSwitchRoute: true,
    },
    '0.2.824',
    { lang: 'en' },
  )!;
  assert.equal(dlEn.progress?.routeLabel, 'China Mirror');
  assert.equal(dlEn.progress?.speedText, '1.5 MB/s');
  assert.equal(dlEn.progress?.switchTarget, 'github');
  assert.equal(dlEn.progress?.switchLabel, 'Switch to GitHub');

  // Hide switch button once binary installation starts (post-Finished) or when single-source
  const installing = desktopPromptView(
    { kind: 'downloading', version: '0.2.825', source: 'mirror', percent: 100, installing: true, canSwitchRoute: false },
    '0.2.824',
  )!;
  assert.equal(installing.progress?.verifying, true);
  assert.equal(installing.progress?.switchTarget, undefined);
}

// ── 2. Mid-download signed route switch (github -> mirror): abort, stale guard, lastGood & relaunch ─
(globalThis as any).__TAURI_INTERNALS__ = {};
{
  let clock = 50_000;
  __resetDesktopUpdaterForTest({ now: () => clock });
  const storage = memoryRouteStorage({ [ROUTE_LAST_OK_KEY]: 'github' });
  const prefs = createRoutePrefsStore(storage);

  let ghOnEvent: ((e: any) => void) | undefined;
  let rejectGh!: (err: Error) => void;
  let ghCancelled = 0;
  let mirrorStarted = 0;
  let relaunched = 0;
  let stoppedHub = 0;

  const ghHandle: DesktopRouteUpdateHandle = {
    version: '0.2.825',
    currentVersion: '0.2.824',
    body: "What's new in 0.2.825:\n- fix",
    rawJson: makeRawJson('0.2.825', 'github'),
    source: 'github',
    downloadAndInstall: async onEvent => {
      ghOnEvent = onEvent;
      onEvent?.({ event: 'Started', data: { contentLength: 2_000_000 } });
      await new Promise<void>((_res, rej) => { rejectGh = rej; });
    },
    cancel: async () => {
      ghCancelled++;
      rejectGh(new Error('download_cancelled'));
    },
  };

  const mirrorHandle: DesktopRouteUpdateHandle = {
    version: '0.2.825',
    currentVersion: '0.2.824',
    body: "What's new in 0.2.825:\n- fix",
    rawJson: makeRawJson('0.2.825', 'mirror'),
    source: 'mirror',
    downloadAndInstall: async onEvent => {
      mirrorStarted++;
      onEvent?.({ event: 'Started', data: { contentLength: 2_000_000 } });
      clock += 1000;
      onEvent?.({ event: 'Progress', data: { chunkLength: 1_200_000 } });
      // Stale late progress chunk from aborted GitHub download MUST be ignored!
      ghOnEvent?.({ event: 'Progress', data: { chunkLength: 100_000 } });
      clock += 1000;
      onEvent?.({ event: 'Progress', data: { chunkLength: 800_000 } });
      onEvent?.({ event: 'Finished' });
    },
  };

  const avail = await checkDesktopUpdate(undefined, {
    currentVersion: '0.2.824',
    routePrefs: prefs,
    mirrorPlatform: 'macos',
    checkRoute: async route => (route === 'github' ? ghHandle : mirrorHandle),
  });
  assert.equal(avail.kind, 'available');
  assert.equal(avail.source, 'github');

  const seen: Array<{ kind: string; source?: string; downloaded?: number; slow?: boolean; speedBps?: number | null }> = [];
  const off = subscribeDesktopUpdates(() => {
    const s = desktopUpdateSnapshot();
    seen.push({
      kind: s.kind,
      source: 'source' in s ? s.source : undefined,
      downloaded: s.kind === 'downloading' ? s.downloaded : undefined,
      slow: s.kind === 'downloading' ? s.slow : undefined,
      speedBps: s.kind === 'downloading' ? s.speedBps : undefined,
    });
  });

  const installPromise = installDesktopUpdate({
    routePrefs: prefs,
    stopLocalHub: async () => { stoppedHub++; },
    relaunch: async () => { relaunched++; },
  });
  await new Promise(r => setTimeout(r, 15));

  // Feed slow 284 KB/s chunks for 6 seconds -> speed tracked & slow=true
  for (let sec = 1; sec <= 6; sec++) {
    clock += 1000;
    ghOnEvent?.({ event: 'Progress', data: { chunkLength: 284 * 1024 } });
  }
  const slowSnap = desktopUpdateSnapshot();
  assert.equal(slowSnap.kind, 'downloading');
  assert.equal(slowSnap.source, 'github');
  assert.ok(slowSnap.speedBps != null && slowSnap.speedBps > 200_000 && slowSnap.speedBps < 350_000, 'tracks ~284 KB/s live speed');
  assert.equal(slowSnap.slow, true, 'sustained >=5s low speed sets slow=true');
  assert.equal(slowSnap.canSwitchRoute, true, 'alternate signed route available');

  // Click "切到国内镜像"
  await switchDesktopUpdateRoute('mirror');
  await installPromise;
  off();

  assert.equal(ghCancelled, 1, 'old GitHub download cancelled cleanly');
  assert.equal(mirrorStarted, 1, 'switched to signed ModelScope mirror handle');
  assert.equal(stoppedHub, 1, 'local hub stopped exactly once');
  assert.equal(relaunched, 1, 'app relaunched exactly once');
  assert.equal(storage.data[ROUTE_LAST_OK_KEY], 'mirror', 'successful switched route saved to lastGood');
  assert.equal(seen.some(s => s.kind === 'error'), false, 'no error flashed during clean route switch');
  const mirrorEvents = seen.filter(s => s.kind === 'downloading' && s.source === 'mirror');
  assert.ok(mirrorEvents.length >= 2);
  // Stale github callback must NEVER leak a github downloading event after mirror started
  const firstMirrorIdx = seen.findIndex(s => s.kind === 'downloading' && s.source === 'mirror');
  const lateGithubAfterMirror = seen.slice(firstMirrorIdx).some(s => s.kind === 'downloading' && s.source === 'github');
  assert.equal(lateGithubAfterMirror, false, 'stale GitHub progress callback rejected after switch');
}

// ── 3. Rust + UI wiring & zero-console hygiene ────────────────────────────
{
  const rustSrc = fs.readFileSync('src-tauri/src/desktop_updater.rs', 'utf8');
  const libSrc = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
  const promptSrc = fs.readFileSync('src/DesktopUpdatePrompt.tsx', 'utf8');
  const updaterSrc = fs.readFileSync('src/desktop-updater.ts', 'utf8');

  assert.ok(rustSrc.includes('cancel_desktop_update_download'), 'Rust exposes cancel_desktop_update_download');
  assert.ok(rustSrc.includes('Abortable::new'), 'Rust cancels in-flight HTTP download via Abortable');
  assert.ok(libSrc.includes('desktop_updater::cancel_desktop_update_download'), 'lib.rs registers cancel command');
  assert.ok(promptSrc.includes('desktop-update-route-row'), 'DesktopUpdatePrompt renders route + speed row');
  assert.ok(promptSrc.includes('desktop-update-switch-route'), 'DesktopUpdatePrompt renders one-tap switch button');
  assert.ok(promptSrc.includes('switchDesktopUpdateRoute'), 'DesktopUpdatePrompt calls switchDesktopUpdateRoute');
  assert.equal(/console\./.test(promptSrc), false, 'DesktopUpdatePrompt has zero console.*');
  assert.equal(/console\./.test(updaterSrc), false, 'desktop-updater.ts has zero console.*');
}

console.log('PASS #7001 PR2: desktop live speed, sustained slow hint, signed route switch & Rust abort wiring verified');
