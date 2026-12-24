// #6737 (parent #6735 PR2/2) — Desktop dual-source check, seamless ModelScope download failover & lastGood memory.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  __resetDesktopUpdaterForTest,
  checkDesktopUpdate,
  desktopUpdateSnapshot,
  installDesktopUpdate,
  parseMirrorDesktopUpdate,
  selectDesktopRoutePlan,
  subscribeDesktopUpdates,
  type DesktopRouteUpdateHandle,
} from './desktop-updater';
import { describeUpdateRow } from './update-check-state';
import { desktopPromptView, desktopPromptVisible } from './update-prompt-model';
import { createRoutePrefsStore, memoryRouteStorage, type UpdateRoute } from './update-route';

let passed = 0;
let total = 0;
const ck = (name: string, cond: boolean, detail = '') => {
  total++;
  if (cond) {
    passed++;
    console.log(`PASS: ${name}`);
  } else {
    console.log(`FAIL: ${name}${detail ? ` (${detail})` : ''}`);
  }
};

function makeRawJson(version: string, route: UpdateRoute) {
  const url = route === 'mirror'
    ? `https://modelscope.cn/datasets/SmartFlowAI/agent-network-releases/resolve/master/desktop/${version}/ANet_${version}_x64-setup.exe`
    : `https://github.com/sleep2agi/agent-network-app/releases/download/desktop-v${version}/ANet_${version}_x64-setup.exe`;
  return {
    version,
    notes: `What's new in ${version}:\n- failover test`,
    pub_date: '2026-12-24T04:00:00Z',
    platforms: {
      'windows-x86_64-nsis': { url, signature: 'dW50cnVzdGVkIGNvbW1lbnQ=' },
      'darwin-aarch64': {
        url: route === 'mirror'
          ? `https://modelscope.cn/datasets/SmartFlowAI/agent-network-releases/resolve/master/desktop/${version}/ANet_${version}_aarch64.app.tar.gz`
          : `https://github.com/sleep2agi/agent-network-app/releases/download/desktop-v${version}/ANet_${version}_aarch64.app.tar.gz`,
        signature: 'dW50cnVzdGVkIGNvbW1lbnQ=',
      },
    },
  };
}

function makeHandle(
  version: string,
  route: UpdateRoute,
  downloadImpl?: (onEvent?: (e: any) => void) => Promise<void>,
): DesktopRouteUpdateHandle {
  return {
    version,
    currentVersion: '0.2.787',
    body: `What's new in ${version}:\n- update`,
    rawJson: makeRawJson(version, route),
    source: route,
    downloadAndInstall: downloadImpl ?? (async onEvent => {
      onEvent?.({ event: 'Started', data: { contentLength: 1000 } });
      onEvent?.({ event: 'Progress', data: { chunkLength: 1000 } });
      onEvent?.({ event: 'Finished' });
    }),
  };
}

// ── 1. Pure route selection (freshness + lastGood reachability) ─────────────
{
  const g789 = makeHandle('0.2.789', 'github');
  const m789 = makeHandle('0.2.789', 'mirror');
  const m788 = makeHandle('0.2.788', 'mirror');
  const g780 = makeHandle('0.2.780', 'github');

  const pDefault = selectDesktopRoutePlan({ github: g789, mirror: m789, lastGood: null });
  ck('same version + no lastGood prefers mirror with github backup', pDefault.primary === m789 && pDefault.backup === g789);

  const pMirror = selectDesktopRoutePlan({ github: g789, mirror: m789, lastGood: 'mirror' });
  ck('same version + lastGood=mirror prefers mirror with github backup', pMirror.primary === m789 && pMirror.backup === g789);

  const pGithub = selectDesktopRoutePlan({ github: g789, mirror: m789, lastGood: 'github' });
  ck('same version + lastGood=github prefers github with mirror backup', pGithub.primary === g789 && pGithub.backup === m789);

  const pLag = selectDesktopRoutePlan({ github: g789, mirror: m788, lastGood: 'mirror' });
  ck('mirror lagging behind github chooses fresher github and never downgrades to lagging mirror', pLag.primary === g789 && pLag.backup === null);

  const pStalePrimary = selectDesktopRoutePlan({ github: g780, mirror: m789, lastGood: 'github' });
  ck('stale anet.sh fallback chooses fresher mirror and never downgrades', pStalePrimary.primary === m789 && pStalePrimary.backup === null);

  const pOnlyMirror = selectDesktopRoutePlan({ github: null, mirror: m789, lastGood: 'github' });
  ck('only mirror available selects mirror', pOnlyMirror.primary === m789 && pOnlyMirror.backup === null);
}

// ── 2. parseMirrorDesktopUpdate same-version opt-in (preserves #6094 default) ─
{
  const m = makeRawJson('0.2.789', 'mirror');
  ck('default parseMirrorDesktopUpdate ignores equal primaryVersion (#6094 compat)',
    parseMirrorDesktopUpdate(m, { currentVersion: '0.2.787', primaryVersion: '0.2.789', platform: 'windows' }) === null);
  const equalOk = parseMirrorDesktopUpdate(m, {
    currentVersion: '0.2.787',
    primaryVersion: '0.2.789',
    platform: 'windows',
    allowEqualToPrimary: true,
  });
  ck('allowEqualToPrimary accepts same-version signed ModelScope fallback',
    equalOk !== null && equalOk.version === '0.2.789' && equalOk.downloadUrl.includes('modelscope.cn'));
}

// ── 3. Seamless download failover: github fails -> auto-switches to mirror ──
(globalThis as any).__TAURI_INTERNALS__ = {};
{
  __resetDesktopUpdaterForTest();
  const storage = memoryRouteStorage({ update_route_last_ok_v1: 'github' });
  const prefs = createRoutePrefsStore(storage);
  const attempts: UpdateRoute[] = [];
  const states: string[] = [];
  let relaunched = 0;
  const unsub = subscribeDesktopUpdates(() => {
    const s = desktopUpdateSnapshot();
    states.push(s.kind === 'downloading' ? `downloading:${s.source}:${s.percent ?? 'none'}` : s.kind);
  });

  const avail = await checkDesktopUpdate(undefined, {
    currentVersion: '0.2.787',
    routePrefs: prefs,
    mirrorPlatform: 'windows',
    checkRoute: async route => {
      if (route === 'github') {
        return makeHandle('0.2.789', 'github', async onEvent => {
          attempts.push('github');
          onEvent?.({ event: 'Started', data: { contentLength: 1000 } });
          onEvent?.({ event: 'Progress', data: { chunkLength: 200 } });
          throw new Error('connection reset by peer');
        });
      }
      return makeHandle('0.2.789', 'mirror', async onEvent => {
        attempts.push('mirror');
        onEvent?.({ event: 'Started', data: { contentLength: 1000 } });
        onEvent?.({ event: 'Progress', data: { chunkLength: 1000 } });
        onEvent?.({ event: 'Finished' });
      });
    },
  });

  ck('with lastGood=github check selects github first', avail.kind === 'available' && avail.source === 'github');
  await installDesktopUpdate({
    routePrefs: prefs,
    relaunch: async () => { relaunched++; },
    stopLocalHub: async () => undefined,
  });
  unsub();

  ck('github download failure automatically failed over to mirror without throwing',
    attempts.join(',') === 'github,mirror' && relaunched === 1);
  ck('failover never flashed error state to user and reset progress cleanly',
    !states.includes('error') && states.some(s => s.startsWith('downloading:mirror:')));
  ck('successful failover persisted lastGood=mirror to routePrefs',
    prefs.snapshot().lastGood === 'mirror' && storage.data.update_route_last_ok_v1 === 'mirror');

  // Simulate fresh app startup after relaunch reading persisted storage!
  __resetDesktopUpdaterForTest();
  const restartedPrefs = createRoutePrefsStore(storage);
  const nextAvail = await checkDesktopUpdate(undefined, {
    currentVersion: '0.2.787',
    routePrefs: restartedPrefs,
    mirrorPlatform: 'windows',
    checkRoute: async route => makeHandle('0.2.790', route),
  });
  ck('subsequent check prioritizes remembered lastGood=mirror',
    nextAvail.kind === 'available' && nextAvail.source === 'mirror');
}

// ── 4. On-demand mirror failover when mirror was lagging during check ───────
{
  __resetDesktopUpdaterForTest();
  const prefs = createRoutePrefsStore(memoryRouteStorage());
  let mirrorChecks = 0;
  let relaunched = 0;
  const attempts: UpdateRoute[] = [];

  const checkRoute = async (route: UpdateRoute) => {
    if (route === 'github') {
      return makeHandle('0.2.791', 'github', async () => {
        attempts.push('github');
        throw new Error('operation timed out');
      });
    }
    mirrorChecks++;
    // First check during checkDesktopUpdate: mirror still at 0.2.790 (lagging)
    if (mirrorChecks === 1) return makeHandle('0.2.790', 'mirror');
    // On-demand check during installDesktopUpdate failover: mirror now synced to 0.2.791!
    return makeHandle('0.2.791', 'mirror', async onEvent => {
      attempts.push('mirror');
      onEvent?.({ event: 'Started', data: { contentLength: 500 } });
      onEvent?.({ event: 'Progress', data: { chunkLength: 500 } });
      onEvent?.({ event: 'Finished' });
    });
  };

  const avail = await checkDesktopUpdate(undefined, {
    currentVersion: '0.2.787',
    routePrefs: prefs,
    mirrorPlatform: 'windows',
    checkRoute,
  });
  ck('lagging mirror during check picks fresher github 0.2.791', avail.kind === 'available' && avail.version === '0.2.791' && avail.source === 'github');

  await installDesktopUpdate({
    routePrefs: prefs,
    checkRoute,
    relaunch: async () => { relaunched++; },
    stopLocalHub: async () => undefined,
  });
  ck('on-demand mirror re-check during install failover catches newly synced 0.2.791 and installs',
    attempts.join(',') === 'github,mirror' && relaunched === 1 && prefs.snapshot().lastGood === 'mirror');
}

// ── 5. Double-route install failure preserves same-version ModelScope fallback ─
{
  __resetDesktopUpdaterForTest();
  const prefs = createRoutePrefsStore(memoryRouteStorage({ update_route_last_ok_v1: 'github' }));
  await checkDesktopUpdate(undefined, {
    currentVersion: '0.2.787',
    routePrefs: prefs,
    mirrorPlatform: 'windows',
    checkRoute: async route => makeHandle('0.2.792', route, async () => {
      throw new Error(`${route} download failed`);
    }),
  });

  let caught = false;
  try {
    await installDesktopUpdate({
      routePrefs: prefs,
      relaunch: async () => undefined,
      stopLocalHub: async () => undefined,
    });
  } catch {
    caught = true;
  }
  const snap = desktopUpdateSnapshot();
  ck('double-route failure rejects and enters error state with same-version ModelScope mirrorUpdate',
    caught && snap.kind === 'error' && snap.mirrorUpdate?.version === '0.2.792' && snap.mirrorUpdate.downloadUrl.includes('modelscope.cn'));
  ck('error state with mirrorUpdate keeps prompt visible and exposes manual download view',
    desktopPromptVisible(snap, { mode: 'auto', fromManualCheck: false, dismissed: false }) === true
    && desktopPromptView(snap, '0.2.787')?.mirrorUpdate?.version === '0.2.792');
  ck('describeUpdateRow on error with mirrorUpdate exposes mirrorUrl',
    describeUpdateRow(snap, { currentVersion: '0.2.787', now: Date.now() }).mirrorUrl === (snap.kind === 'error' ? snap.mirrorUpdate?.downloadUrl : undefined));
}

// ── 6. Rust bridge & static guard assertions ────────────────────────────────
{
  const rustUpdater = readFileSync(new URL('../src-tauri/src/desktop_updater.rs', import.meta.url), 'utf8');
  const libRs = readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  ck('Rust desktop_updater uses updater_builder().endpoints(...) with pinned anet.sh & modelscope.cn routes',
    rustUpdater.includes('updater_builder()')
    && rustUpdater.includes('.endpoints(')
    && rustUpdater.includes('RouteCheckResult::UpToDate')
    && rustUpdater.includes('https://anet.sh/desktop/update/latest.json')
    && rustUpdater.includes('https://modelscope.cn/datasets/SmartFlowAI/agent-network-releases/resolve/master/desktop/latest/latest.json'));
  ck('Rust lib.rs registers all three desktop updater route commands',
    libRs.includes('desktop_updater::check_desktop_update_route')
    && libRs.includes('desktop_updater::download_and_install_desktop_update_handle')
    && libRs.includes('desktop_updater::release_desktop_update_handle'));
}

// ── 7. Synthetic Tauri harness (null for unknown commands) falls back cleanly to plugin:updater|check ─
{
  __resetDesktopUpdaterForTest();
  let pluginChecks = 0;
  let offline = false;
  let available = false;
  const g = globalThis as any;
  const prevTauri = g.__TAURI_INTERNALS__;
  const prevWindow = g.window;
  g.window = g;
  g.__TAURI_INTERNALS__ = {
    invoke: async (cmd: string) => {
      if (cmd === 'plugin:updater|check') {
        pluginChecks++;
        if (offline) throw new Error('network unreachable');
        if (available) return { rid: 1018, currentVersion: '0.2.241', version: '99.0.0', body: 'fixture notes' };
        return null;
      }
      return null;
    },
  };
  try {
    const upToDate = await checkDesktopUpdate(undefined, {
      currentVersion: '0.2.787',
      mirrorFetch: (async () => new Response('err', { status: 500 })) as unknown as typeof fetch,
      mirrorPlatform: 'windows',
    });
    offline = true;
    const errRes = await checkDesktopUpdate(undefined, {
      currentVersion: '0.2.787',
      mirrorFetch: (async () => new Response('err', { status: 500 })) as unknown as typeof fetch,
      mirrorPlatform: 'windows',
    });
    offline = false;
    available = true;
    const availRes = await checkDesktopUpdate(undefined, {
      currentVersion: '0.2.787',
      mirrorFetch: (async () => new Response('err', { status: 500 })) as unknown as typeof fetch,
      mirrorPlatform: 'windows',
    });
    ck('synthetic Tauri harness falls back to plugin:updater|check across up-to-date, error & available',
      pluginChecks === 3
      && upToDate.kind === 'up-to-date'
      && errRes.kind === 'error'
      && availRes.kind === 'available' && availRes.version === '99.0.0');
  } finally {
    g.__TAURI_INTERNALS__ = prevTauri;
    if (prevWindow === undefined) delete g.window; else g.window = prevWindow;
  }
}

// ── 8. Manual check holds checking until minVisibleMs and clears checkInFlight before publish ─
{
  __resetDesktopUpdaterForTest();
  let available = false;
  let releaseSleep: (() => void) | null = null;
  let sleepCalls = 0;
  const g = globalThis as any;
  const prevTauri = g.__TAURI_INTERNALS__;
  const prevWindow = g.window;
  g.window = g;
  g.__TAURI_INTERNALS__ = {
    invoke: async (cmd: string) => {
      if (cmd === 'plugin:updater|check') {
        if (available) return { rid: 1018, currentVersion: '0.2.241', version: '99.0.0', body: 'fixture notes' };
        return null;
      }
      return null;
    },
  };
  try {
    let triggered = false;
    let secondCheckPromise: Promise<any> | null = null;
    const unsub = subscribeDesktopUpdates(() => {
      if (desktopUpdateSnapshot().kind === 'up-to-date' && !triggered) {
        triggered = true;
        available = true;
        secondCheckPromise = checkDesktopUpdate(undefined, {
          manual: true,
          minVisibleMs: 1,
          sleep: async () => undefined,
          currentVersion: '0.2.787',
          mirrorFetch: (async () => new Response('err', { status: 500 })) as unknown as typeof fetch,
          mirrorPlatform: 'windows',
        });
      }
    });
    let resolveSleepStarted!: () => void;
    const sleepStarted = new Promise<void>(resolve => { resolveSleepStarted = resolve; });
    const firstCheckPromise = checkDesktopUpdate(undefined, {
      manual: true,
      minVisibleMs: 700,
      sleep: () => new Promise<void>(resolve => {
        sleepCalls++;
        releaseSleep = resolve;
        resolveSleepStarted();
      }),
      currentVersion: '0.2.787',
      mirrorFetch: (async () => new Response('err', { status: 500 })) as unknown as typeof fetch,
      mirrorPlatform: 'windows',
    });
    await sleepStarted;
    const duringSleep = desktopUpdateSnapshot();
    ck('manual check keeps state=checking while minVisibleMs sleep is pending',
      sleepCalls === 1 && duringSleep.kind === 'checking',
      `sleepCalls=${sleepCalls}, kind=${duringSleep.kind}`);
    releaseSleep?.();
    await firstCheckPromise;
    const secondRes = secondCheckPromise ? await secondCheckPromise : null;
    unsub();
    ck('immediate re-click on up-to-date publication is not swallowed by stale checkInFlight',
      secondRes?.kind === 'available' && secondRes.version === '99.0.0',
      `secondRes=${JSON.stringify(secondRes)}`);
  } finally {
    g.__TAURI_INTERNALS__ = prevTauri;
    if (prevWindow === undefined) delete g.window; else g.window = prevWindow;
  }
}

__resetDesktopUpdaterForTest();
console.log(`\ndesktop-updater-failover: ${passed}/${total} passed`);
assert.equal(passed, total, `${total - passed} assertion(s) failed`);
assert.equal(passed, total);
