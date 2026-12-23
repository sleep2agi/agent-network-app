// #6094 Scheme B': Desktop updater ModelScope mirror fallback when anet.sh serves stale fallback.json.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  __resetDesktopUpdaterForTest,
  checkDesktopUpdate,
  DESKTOP_MIRROR_MANIFEST_URL,
  desktopUpdateFromManualCheck,
  desktopUpdatePromptDismissed,
  desktopUpdateSnapshot,
  detectDesktopPlatform,
  dismissDesktopUpdatePrompt,
  isTrustedModelScopeUrl,
  parseMirrorDesktopUpdate,
} from './desktop-updater';
import { describeUpdateRow } from './update-check-state';
import { desktopPromptView, desktopPromptVisible } from './update-prompt-model';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

function makeMirrorManifest(version: string, overrides?: Partial<Record<string, { url?: string; signature?: string }>>) {
  const base = `https://modelscope.cn/datasets/SmartFlowAI/agent-network-releases/resolve/master/desktop/${version}`;
  return {
    version,
    notes: `What's new in ${version}:\n- Mirror fallback test release`,
    pub_date: '2026-12-23T10:00:00Z',
    platforms: {
      'darwin-aarch64': { url: `${base}/ANet_${version}_aarch64.app.tar.gz`, signature: 'dW50cnVzdGVkIGNvbW1lbnQ=' },
      'darwin-aarch64-app': { url: `${base}/ANet_${version}_aarch64.app.tar.gz`, signature: 'dW50cnVzdGVkIGNvbW1lbnQ=' },
      'windows-x86_64': { url: `${base}/ANet_${version}_x64-setup.exe`, signature: 'dW50cnVzdGVkIGNvbW1lbnQ=' },
      'windows-x86_64-nsis': { url: `${base}/ANet_${version}_x64-setup.exe`, signature: 'dW50cnVzdGVkIGNvbW1lbnQ=' },
      'windows-x86_64-msi': { url: `${base}/ANet_${version}_x64_en-US.msi`, signature: 'dW50cnVzdGVkIGNvbW1lbnQ=' },
      ...overrides,
    },
  };
}

async function run() {
  // 1) Pure URL & platform validation
  assert.equal(isTrustedModelScopeUrl('https://modelscope.cn/datasets/SmartFlowAI/agent-network-releases/resolve/master/desktop/0.2.681/ANet.exe'), true);
  assert.equal(isTrustedModelScopeUrl('https://cdn.modelscope.cn/a/b.tar.gz'), true);
  assert.equal(isTrustedModelScopeUrl('http://modelscope.cn/a/b.exe'), false, 'reject non-HTTPS');
  assert.equal(isTrustedModelScopeUrl('https://evil-modelscope.cn/a/b.exe'), false, 'reject lookalike domain');
  assert.equal(isTrustedModelScopeUrl('https://github.com/sleep2agi/agent-network-app/releases/download/v0.2.681/a.exe'), false, 'reject non-modelscope host');
  assert.equal(detectDesktopPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel'), 'macos');
  assert.equal(detectDesktopPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Win32'), 'windows');
  assert.equal(detectDesktopPlatform('Mozilla/5.0 (X11; Linux x86_64)', 'Linux x86_64'), 'linux');
  assert.equal(detectDesktopPlatform('', ''), 'unknown');

  // 2) Platform key resolution: Windows prefers NSIS -> generic -> MSI; macOS prefers darwin-aarch64
  {
    const m = makeMirrorManifest('0.2.681');
    const win = parseMirrorDesktopUpdate(m, { currentVersion: '0.2.671', platform: 'windows' });
    assert.ok(win && win.downloadUrl.endsWith('_x64-setup.exe'), 'Windows selects NSIS setup exe');
    const mac = parseMirrorDesktopUpdate(m, { currentVersion: '0.2.671', platform: 'macos' });
    assert.ok(mac && mac.downloadUrl.endsWith('_aarch64.app.tar.gz'), 'macOS selects darwin-aarch64 tar.gz');

    // Fallback to MSI when NSIS and generic keys lack signature
    const msiOnly = makeMirrorManifest('0.2.681', {
      'windows-x86_64-nsis': { url: 'https://modelscope.cn/x.exe', signature: '' },
      'windows-x86_64': { url: 'https://modelscope.cn/x.exe', signature: '   ' },
    });
    const winMsi = parseMirrorDesktopUpdate(msiOnly, { currentVersion: '0.2.671', platform: 'windows' });
    assert.ok(winMsi && winMsi.downloadUrl.endsWith('_x64_en-US.msi'), 'Windows falls back to signed MSI');
  }

  // 3) Security rejection: missing signature, untrusted URL, equal/older version, unknown platform
  {
    const noSig = makeMirrorManifest('0.2.681', {
      'darwin-aarch64': { url: 'https://modelscope.cn/a.tar.gz', signature: '' },
      'darwin-aarch64-app': { url: 'https://modelscope.cn/a.tar.gz', signature: '' },
    });
    assert.equal(parseMirrorDesktopUpdate(noSig, { currentVersion: '0.2.671', platform: 'macos' }), null, 'missing signature rejected');

    const badUrl = makeMirrorManifest('0.2.681', {
      'darwin-aarch64': { url: 'https://evil.example/a.tar.gz', signature: 'sig' },
      'darwin-aarch64-app': { url: 'http://modelscope.cn/a.tar.gz', signature: 'sig' },
    });
    assert.equal(parseMirrorDesktopUpdate(badUrl, { currentVersion: '0.2.671', platform: 'macos' }), null, 'untrusted URL rejected');

    const same = makeMirrorManifest('0.2.681');
    assert.equal(parseMirrorDesktopUpdate(same, { currentVersion: '0.2.681', platform: 'macos' }), null, 'same version ignored');
    assert.equal(parseMirrorDesktopUpdate(same, { currentVersion: '0.2.671', primaryVersion: '0.2.681', platform: 'macos' }), null, 'equal to primary version ignored');
    assert.equal(parseMirrorDesktopUpdate(same, { currentVersion: '0.2.671', platform: 'unknown' }), null, 'unknown platform ignored');
  }

  // 4) Runtime checkDesktopUpdate: anet.sh stale fallback (check -> null) + mirror has 0.2.681
  (globalThis as any).__TAURI_INTERNALS__ = {};
  __resetDesktopUpdaterForTest();
  const manifest681 = makeMirrorManifest('0.2.681');
  const okMirrorFetch = (async (url: unknown) => {
    assert.equal(String(url), DESKTOP_MIRROR_MANIFEST_URL);
    return Response.json(manifest681, { status: 200 });
  }) as unknown as typeof fetch;

  // 4a) Background auto-check: populates mirrorUpdate in state/settings row, does NOT auto-popup modal
  const autoRes = await checkDesktopUpdate(async () => null, {
    currentVersion: '0.2.671',
    mirrorFetch: okMirrorFetch,
    mirrorPlatform: 'macos',
  });
  assert.equal(autoRes.kind, 'up-to-date');
  assert.equal(autoRes.mirrorUpdate?.version, '0.2.681');
  assert.equal(
    desktopPromptVisible(autoRes, { mode: 'auto', fromManualCheck: desktopUpdateFromManualCheck(), dismissed: desktopUpdatePromptDismissed() }),
    false,
    'background auto-check must not auto-popup mirror-only modal (activation boundary preserved)',
  );

  // Settings row bilingual zh/en copy
  const rowZh = describeUpdateRow(autoRes, { currentVersion: '0.2.671', now: Date.now(), en: false });
  assert.equal(rowZh.label, '国内镜像已有新版 v0.2.681');
  assert.equal(rowZh.detail, '点此下载安装包');
  assert.equal(rowZh.tone, 'accent');
  assert.equal(rowZh.actionable, true);
  assert.equal(rowZh.mirrorUrl, autoRes.mirrorUpdate?.downloadUrl);

  const rowEn = describeUpdateRow(autoRes, { currentVersion: '0.2.671', now: Date.now(), en: true });
  assert.equal(rowEn.label, 'Mirror has v0.2.681');
  assert.equal(rowEn.detail, 'Download installer');
  assert.equal(rowEn.tone, 'accent');

  // 4b) Manual check: opens modal in mirrorOnly manual-download mode
  const manualRes = await checkDesktopUpdate(async () => null, {
    manual: true,
    minVisibleMs: 0,
    currentVersion: '0.2.671',
    mirrorFetch: okMirrorFetch,
    mirrorPlatform: 'windows',
  });
  assert.equal(manualRes.kind, 'up-to-date');
  assert.ok(manualRes.mirrorUpdate?.downloadUrl.endsWith('_x64-setup.exe'));
  assert.equal(
    desktopPromptVisible(manualRes, { mode: 'manual', fromManualCheck: desktopUpdateFromManualCheck(), dismissed: desktopUpdatePromptDismissed() }),
    true,
    'manual check opens mirror manual-download modal',
  );
  const promptView = desktopPromptView(manualRes, '0.2.671');
  assert.equal(promptView?.mirrorOnly, true);
  assert.equal(promptView?.versions.next, 'v0.2.681');
  assert.equal(promptView?.versions.current, 'v0.2.671');

  // Dismissing mirror prompt hides it cleanly
  dismissDesktopUpdatePrompt();
  assert.equal(desktopUpdatePromptDismissed(), true);
  assert.equal(
    desktopPromptVisible(desktopUpdateSnapshot(), { mode: 'manual', fromManualCheck: desktopUpdateFromManualCheck(), dismissed: desktopUpdatePromptDismissed() }),
    false,
  );

  // 4c) Primary endpoint healthy (same version 0.2.681 as mirror) -> pure native available, no redundant mirrorUpdate
  const sameAsPrimary = await checkDesktopUpdate(
    async () => ({
      version: '0.2.681',
      currentVersion: '0.2.671',
      body: 'native release',
      rawJson: { platforms: { 'darwin-aarch64': { url: 'https://github.com/sleep2agi/agent-network-app/releases/download/desktop-v0.2.681/a.tar.gz' } } },
      downloadAndInstall: async () => undefined,
    }),
    { currentVersion: '0.2.671', mirrorFetch: okMirrorFetch, mirrorPlatform: 'macos' },
  );
  assert.equal(sameAsPrimary.kind, 'available');
  assert.equal(sameAsPrimary.mirrorUpdate, undefined, 'same version as primary keeps pure native available state');

  // 4d) Primary returns stale 0.2.675 while mirror has 0.2.681 -> keeps native available AND attaches mirrorUpdate
  const primaryBehind = await checkDesktopUpdate(
    async () => ({
      version: '0.2.675',
      currentVersion: '0.2.671',
      body: 'older primary release',
      rawJson: { platforms: { 'darwin-aarch64': { url: 'https://github.com/sleep2agi/agent-network-app/releases/download/desktop-v0.2.675/a.tar.gz' } } },
      downloadAndInstall: async () => undefined,
    }),
    { currentVersion: '0.2.671', mirrorFetch: okMirrorFetch, mirrorPlatform: 'macos' },
  );
  assert.equal(primaryBehind.kind, 'available');
  assert.equal(primaryBehind.mirrorUpdate?.version, '0.2.681');

  // 4e) Mirror HTTP 500 or timeout -> silently ignored, never turns up-to-date into error
  const mirror500 = await checkDesktopUpdate(async () => null, {
    currentVersion: '0.2.671',
    mirrorFetch: (async () => new Response('err', { status: 500 })) as unknown as typeof fetch,
    mirrorPlatform: 'macos',
  });
  assert.equal(mirror500.kind, 'up-to-date');
  assert.equal(mirror500.mirrorUpdate, undefined, 'mirror 500 safely ignored');

  const t0 = Date.now();
  const mirrorTimeout = await checkDesktopUpdate(async () => null, {
    currentVersion: '0.2.671',
    mirrorFetch: (() => new Promise(() => {})) as unknown as typeof fetch,
    mirrorPlatform: 'macos',
    mirrorTimeoutMs: 25,
  });
  assert.equal(mirrorTimeout.kind, 'up-to-date');
  assert.equal(mirrorTimeout.mirrorUpdate, undefined, 'mirror timeout safely ignored');
  assert.ok(Date.now() - t0 < 500, 'mirror timeout aborts promptly');

  __resetDesktopUpdaterForTest();

  // 5) Static boundaries: tauri.conf.json endpoints untouched, openExternal used, zero console.*
  const conf = JSON.parse(read('../src-tauri/tauri.conf.json'));
  assert.deepEqual(conf.plugins.updater.endpoints, [
    'https://anet.sh/desktop/update/latest.json',
    'https://modelscope.cn/datasets/SmartFlowAI/agent-network-releases/resolve/master/desktop/latest/latest.json',
  ]);
  const promptSrc = read('./DesktopUpdatePrompt.tsx');
  const settingsSrc = read('./SettingsScreen.tsx');
  assert.ok(promptSrc.includes('testID="desktop-update-mirror-download"') && promptSrc.includes('openExternal(mirrorUpdate.downloadUrl)'));
  assert.ok(settingsSrc.includes('testID="settings-update-mirror-download"') && settingsSrc.includes('openExternal(mirrorUpdate.downloadUrl)'));
  assert.ok(!promptSrc.includes('Linking.openURL'), 'DesktopUpdatePrompt never calls raw Linking.openURL');
  for (const rel of ['./desktop-updater.ts', './update-check-state.ts', './update-prompt-model.ts']) {
    assert.ok(!/\bconsole\.(log|info|warn|error|debug)\b/.test(read(rel)), `${rel} has zero console.* calls`);
  }

  console.log('PASS #6094: Desktop ModelScope mirror fallback (Scheme B\') verified end-to-end');
}

await run();
