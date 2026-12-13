// #6100 / #6180 — Pre-flight semver version gate, network/node-scoped non-cached recheck,
// responsive layout, WCAG contrast across all 10 theme pairs, and UI wiring guards.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  OPENCODE_V2_PROVIDER_MIN_VERSION,
  checkOpenCodeV2NodeVersion,
  enrichNodesWithStatusVersions,
} from './opencode-v2-version-gate';
import { nodeStatusPath } from './api';
import {
  compactUpgradeDialogMetrics,
  evaluateVersionRecheckResult,
  extractFreshScopedNodeVersion,
  resolveVersionRecheckStatusView,
  shouldStackVersionComparison,
  versionRecheckScopeKey,
} from './opencode-v2-version-recheck';
import { setLanguagePreference, t } from './i18n';
import './i18n-hub-provider-management';
import { resolvePalette, THEME_STYLE_IDS } from './theme';

let passed = 0;
let total = 0;
const ck = (name: string, ok: boolean, detail = '') => {
  total += 1;
  assert.ok(ok, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
  console.log(`PASS: ${name}`);
};

function hexLum(hex: string): number {
  const clean = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map(i => {
    const v = parseInt(clean.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: string, b: string): number {
  const la = hexLum(a);
  const lb = hexLum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// ── 1. Semver threshold (< 2.5.2 blocked; >= 2.5.2 & 2.5.2-preview.* & dev/null allowed) ──
ck('minimum required version constant is 2.5.2', OPENCODE_V2_PROVIDER_MIN_VERSION === '2.5.2');

for (const v of [
  '2.5.0',
  'v2.5.0',
  '2.5.0-preview.238',
  '2.5.0-preview.247',
  ' 2.5.0-preview.247 ',
  '2.5.1',
  '2.5.1-preview.99',
  '2.4.9',
  '2.3.0',
  '2.3.0-preview.274',
  '1.9.9',
]) {
  const res = checkOpenCodeV2NodeVersion(v);
  ck(
    `outdated version "${v}" is pre-blocked with normalized displayVersion`,
    res.status === 'outdated'
      && res.blocked === true
      && res.currentVersion === v.trim().replace(/^v/i, '')
      && res.displayVersion === `v${v.trim().replace(/^v/i, '')}`
      && res.requiredVersion === '2.5.2',
    JSON.stringify(res),
  );
}

for (const v of [
  '2.5.2',
  'v2.5.2',
  '2.5.2-preview.1',
  '2.5.2-preview.250',
  '2.5.2+build.42',
  '2.5.3',
  '2.6.0-preview.1',
  '3.0.0',
]) {
  const res = checkOpenCodeV2NodeVersion(v);
  ck(
    `supported version "${v}" is NOT blocked`,
    res.status === 'supported' && res.blocked === false && res.requiredVersion === '2.5.2',
    JSON.stringify(res),
  );
}

for (const v of [null, undefined, '', '   ', 'dev', 'dev-abc123', 'local', 'main', '0.0.0', '0.0.0-dev', 'unknown']) {
  const res = checkOpenCodeV2NodeVersion(v);
  ck(
    `unknown/dev version ${JSON.stringify(v)} is NOT falsely blocked`,
    res.status === 'unknown' && res.blocked === false && res.requiredVersion === '2.5.2',
    JSON.stringify(res),
  );
}

// ── 2. Session version enrichment (prefers freshest /api/status session.version) ──
{
  const nodes = [
    { node_id: 'n_old', alias: 'old-v2', runtime: 'opencode-cli', version: null },
    { node_id: 'n_new', alias: 'new-v2', runtime: 'opencode-cli', version: '2.5.2' },
    { node_id: 'n_multi', alias: 'multi-v2', runtime: 'opencode-cli' },
  ];
  const sessions = [
    { node_id: 'n_old', version: '2.5.0-preview.247', updated_at: '2026-12-10T10:00:00Z' },
    { node_id: 'n_multi', version: '2.5.0', updated_at: '2026-12-09T10:00:00Z' },
    { node_id: 'n_multi', version: '2.5.3', updated_at: '2026-12-10T12:00:00Z' },
  ];
  const enriched = enrichNodesWithStatusVersions(nodes, sessions);
  ck(
    'enrichNodesWithStatusVersions picks freshest session.version and falls back to node.version without mutating input',
    enriched[0]?.version === '2.5.0-preview.247'
      && enriched[1]?.version === '2.5.2'
      && enriched[2]?.version === '2.5.3'
      && nodes[0]?.version === null,
    JSON.stringify(enriched),
  );
}

// ── 3. #6180 network/node-scoped non-cached version recheck matching ──
{
  ck(
    'recheck returns failed when status fetch failed (null/undefined) — never treats cached version as fresh',
    evaluateVersionRecheckResult(null, 'n_designer', 'net_a').kind === 'failed'
      && evaluateVersionRecheckResult(undefined, 'n_designer', 'net_a').kind === 'failed'
      && evaluateVersionRecheckResult([], 'n_designer', 'net_a').kind === 'failed',
  );

  ck(
    'recheck ignores wrong node_id and wrong network_id sessions',
    extractFreshScopedNodeVersion(
      [
        { node_id: 'n_other', network_id: 'net_a', version: '2.5.5', updated_at: '2026-12-13T12:00:00Z' },
        { node_id: 'n_designer', network_id: 'net_b', version: '2.5.5', updated_at: '2026-12-13T12:05:00Z' },
      ],
      'n_designer',
      'net_a',
    ) === null
      && evaluateVersionRecheckResult(
        [{ node_id: 'n_other', network_id: 'net_a', version: '2.5.5' }],
        'n_designer',
        'net_a',
      ).kind === 'failed',
  );

  const still = evaluateVersionRecheckResult(
    [
      { node_id: 'n_designer', network_id: 'net_a', version: '2.5.0-preview.238', updated_at: '2026-12-13T12:01:00Z' },
      { node_id: 'n_other', network_id: 'net_a', version: '2.5.4', updated_at: '2026-12-13T12:05:00Z' },
    ],
    'n_designer',
    'net_a',
  );
  ck(
    'recheck returns still_outdated when matching (network_id, node_id) stays < 2.5.2',
    still.kind === 'still_outdated'
      && still.version === '2.5.0-preview.238'
      && still.gate.displayVersion === 'v2.5.0-preview.238',
    JSON.stringify(still),
  );

  const upgradedPreview = evaluateVersionRecheckResult(
    [
      { node_id: 'n_designer', network_id: 'net_a', version: '2.5.0-preview.238', updated_at: '2026-12-13T11:00:00Z' },
      { node_id: 'n_designer', network_id: 'net_a', version: '2.5.2-preview.1', updated_at: '2026-12-13T12:10:00Z' },
    ],
    'n_designer',
    'net_a',
  );
  const upgradedStable = evaluateVersionRecheckResult(
    [{ node_id: 'n_designer', network_id: 'net_a', version: '2.5.2' }],
    'n_designer',
    'net_a',
  );
  const upgradedDev = evaluateVersionRecheckResult(
    [{ node_id: 'n_designer', network_id: 'net_a', version: 'dev' }],
    'n_designer',
    'net_a',
  );
  ck(
    'recheck unlocks on 2.5.2-preview.*, 2.5.2, and explicit dev build following opencode-v2-version-gate',
    upgradedPreview.kind === 'upgraded' && upgradedPreview.version === '2.5.2-preview.1'
      && upgradedStable.kind === 'upgraded' && upgradedStable.version === '2.5.2'
      && upgradedDev.kind === 'upgraded' && upgradedDev.gate.status === 'unknown',
    JSON.stringify({ upgradedPreview, upgradedStable, upgradedDev }),
  );

  ck(
    'Hub 0.9.6 ?light=1 rows (missing node_id & version) never match; nodeStatusPath builds non-light single-node query',
    extractFreshScopedNodeVersion(
      [{
        alias: '通信设计师',
        status: 'idle',
        agent: 'opencode',
        network_id: 'net_399bdf86f528',
        updated_at: '2026-12-13T18:30:00Z',
      } as any],
      'n_75e195a3',
      'net_399bdf86f528',
    ) === null
      && evaluateVersionRecheckResult(
        [{
          alias: '通信设计师',
          status: 'idle',
          agent: 'opencode',
          network_id: 'net_399bdf86f528',
          updated_at: '2026-12-13T18:30:00Z',
        } as any],
        'n_75e195a3',
        'net_399bdf86f528',
      ).kind === 'failed'
      && nodeStatusPath('net_399bdf86f528', '通信设计师').includes('network_id=net_399bdf86f528')
      && nodeStatusPath('net_399bdf86f528', '通信设计师').includes('alias=')
      && !nodeStatusPath('net_399bdf86f528', '通信设计师').includes('light=1'),
    nodeStatusPath('net_399bdf86f528', '通信设计师'),
  );

  ck(
    'versionRecheckScopeKey isolates different nodes, networks, tokens, and servers',
    versionRecheckScopeKey({ serverUrl: 'https://a', token: 't1', networkId: 'net_1' }, 'n_1')
      !== versionRecheckScopeKey({ serverUrl: 'https://a', token: 't1', networkId: 'net_2' }, 'n_1')
      && versionRecheckScopeKey({ serverUrl: 'https://a', token: 't1', networkId: 'net_1' }, 'n_1')
      !== versionRecheckScopeKey({ serverUrl: 'https://a', token: 't1', networkId: 'net_1' }, 'n_2'),
  );

  // #6180 R1 (#88316): Persistent polite live region transitions across repeat checks without stale text or height jumps
  const labels = {
    checking: '检测中…',
    stillOutdated: '仍需升级',
    failed: '未能获取版本，请重试',
  };
  const sIdle = resolveVersionRecheckStatusView({ checking: false, feedback: null, hasCompletedCheck: false, labels });
  const sFirstChecking = resolveVersionRecheckStatusView({ checking: true, feedback: null, hasCompletedCheck: false, labels });
  const sFirstStill = resolveVersionRecheckStatusView({ checking: false, feedback: 'still_outdated', hasCompletedCheck: true, labels });
  const sRepeatChecking = resolveVersionRecheckStatusView({ checking: true, feedback: null, hasCompletedCheck: true, labels });
  const sRepeatCheckingDefensive = resolveVersionRecheckStatusView({ checking: true, feedback: 'still_outdated', hasCompletedCheck: true, labels });
  const sSecondStill = resolveVersionRecheckStatusView({ checking: false, feedback: 'still_outdated', hasCompletedCheck: true, labels });
  const sFailFirst = resolveVersionRecheckStatusView({ checking: false, feedback: 'failed', hasCompletedCheck: true, labels });
  const sFailRepeatChecking = resolveVersionRecheckStatusView({ checking: true, feedback: 'failed', hasCompletedCheck: true, labels });
  const sFailSecond = resolveVersionRecheckStatusView({ checking: false, feedback: 'failed', hasCompletedCheck: true, labels });
  ck(
    'resolveVersionRecheckStatusView preserves 0px idle->checking height, clears stale text during repeat checks, and mutates liveText on every cycle',
    sIdle.liveText === '' && !sIdle.visible
      && sFirstChecking.liveText === '检测中…' && !sFirstChecking.visible
      && sFirstStill.liveText === '仍需升级' && sFirstStill.visible
      && sRepeatChecking.liveText === '检测中…' && sRepeatChecking.visible
      && sRepeatCheckingDefensive.liveText === '检测中…' && sRepeatCheckingDefensive.visible
      && sSecondStill.liveText === '仍需升级' && sSecondStill.visible
      && sFirstStill.liveText !== sRepeatChecking.liveText && sRepeatChecking.liveText !== sSecondStill.liveText
      && sFailFirst.liveText === '未能获取版本，请重试' && sFailFirst.visible
      && sFailRepeatChecking.liveText === '检测中…' && sFailRepeatChecking.visible
      && sFailSecond.liveText === '未能获取版本，请重试' && sFailSecond.visible
      && sFailFirst.liveText !== sFailRepeatChecking.liveText && sFailRepeatChecking.liveText !== sFailSecond.liveText,
    JSON.stringify({ sIdle, sFirstChecking, sFirstStill, sRepeatChecking, sFailFirst, sFailRepeatChecking }),
  );
}

// ── 4. #6180 responsive layout & compact metrics ──
{
  const phone = compactUpgradeDialogMetrics(390);
  const desktop = compactUpgradeDialogMetrics(1280);
  ck(
    'compactUpgradeDialogMetrics matches #88266 spec (390 -> 358/16, 1280 -> 420/20)',
    !phone.isDesktop && phone.maxWidth === 358 && phone.cardPadding === 16
      && desktop.isDesktop && desktop.maxWidth === 420 && desktop.cardPadding === 20,
    JSON.stringify({ phone, desktop }),
  );

  ck(
    'shouldStackVersionComparison stays 2-column on 358/420 standard and stacks on 320px, large font, or long suffix',
    !shouldStackVersionComparison(302, 'v2.5.0-preview.238', '2.5.2', 1.0)
      && !shouldStackVersionComparison(356, 'v2.5.0-preview.238', '2.5.2', 1.0)
      && shouldStackVersionComparison(232, 'v2.5.0-preview.238', '2.5.2', 1.0)
      && shouldStackVersionComparison(302, 'v2.5.0-preview.238', '2.5.2', 1.3)
      && shouldStackVersionComparison(302, 'v2.5.0-preview.20261213.build9999', '2.5.2', 1.0),
  );
}

// ── 5. #6180 bilingual calm copy (zh + en; zero timeout internals, anet pair, reinstall, or disabled fake CTA) ──
{
  setLanguagePreference('zh');
  const zhHint = t('hubProvider.opencodeV2VersionHint');
  const zhRecheck = t('hubProvider.opencodeV2VersionRecheck');
  const zhChecking = t('hubProvider.opencodeV2VersionChecking');
  const zhStill = t('hubProvider.opencodeV2VersionStillOutdated');
  const zhFailed = t('hubProvider.opencodeV2VersionCheckFailed');
  const zhCurrent = t('hubProvider.opencodeV2VersionCurrentLabel');
  const zhRequired = t('hubProvider.opencodeV2VersionRequiredLabel');

  setLanguagePreference('en');
  const enHint = t('hubProvider.opencodeV2VersionHint');
  const enRecheck = t('hubProvider.opencodeV2VersionRecheck');
  const enChecking = t('hubProvider.opencodeV2VersionChecking');
  const enStill = t('hubProvider.opencodeV2VersionStillOutdated');
  const enFailed = t('hubProvider.opencodeV2VersionCheckFailed');
  const enCurrent = t('hubProvider.opencodeV2VersionCurrentLabel');
  const enRequired = t('hubProvider.opencodeV2VersionRequiredLabel');
  setLanguagePreference('zh');

  const combined = `${zhHint} ${enHint}`;
  ck(
    'zh/en upgrade prompt copy matches #88266 calm human language without timeout/pair/reinstall/hardcoded versions',
    zhHint === '请在节点所在电脑上升级 agent-node，重启节点后再点『重新检测』。'
      && enHint.includes('agent-node') && enHint.includes('Check again')
      && zhRecheck === '重新检测' && enRecheck === 'Check again'
      && zhChecking === '检测中…' && enChecking === 'Checking…'
      && zhStill === '仍需升级' && enStill === 'Still outdated'
      && zhFailed === '未能获取版本，请重试' && enFailed.includes('Try again')
      && zhCurrent === '当前' && zhRequired === '最低要求'
      && enCurrent === 'Current' && enRequired === 'Required'
      && !/anet\s+pair|60\s*(秒|s\b)|npm\s+(i|install|add)|2\.5\.\d|重装|reinstall/i.test(combined),
    JSON.stringify({ zhHint, enHint }),
  );
}

// ── 6. #6180 WCAG contrast across all 5 themes × light/dark (10 pairs) ──
for (const styleId of THEME_STYLE_IDS) {
  for (const mode of ['light', 'dark'] as const) {
    const p = resolvePalette(mode, styleId);
    const textFloat = contrastRatio(p.text, p.floatingBg);
    const secFloat = contrastRatio(p.textSecondary, p.floatingBg);
    const textSub = contrastRatio(p.text, p.subtleFill);
    const secSub = contrastRatio(p.textSecondary, p.subtleFill);
    const onAccent = contrastRatio(p.onAccent, p.accent);
    const focusRing = contrastRatio(p.accent, p.floatingBg);
    const iconFloat = contrastRatio(p.textSecondary, p.floatingBg);
    ck(
      `palette ${styleId}:${mode} meets WCAG >= 4.5:1 text & >= 3:1 icon/focus ring`,
      textFloat >= 4.5 && secFloat >= 4.5 && textSub >= 4.5 && secSub >= 4.5
        && onAccent >= 4.5 && focusRing >= 3.0 && iconFloat >= 3.0,
      `text/float=${textFloat.toFixed(2)} sec/float=${secFloat.toFixed(2)} text/sub=${textSub.toFixed(2)} sec/sub=${secSub.toFixed(2)} onAcc=${onAccent.toFixed(2)} focus=${focusRing.toFixed(2)}`,
    );
  }
}

// ── 7. UI pre-flight & #6180 wiring guards across HubProviderManagementScreen, OpenCodeV2ProviderPanel & OpenCodeV2UpgradePrompt ──
{
  const root = join(import.meta.dir, '..');
  const hubSrc = readFileSync(join(root, 'src/HubProviderManagementScreen.tsx'), 'utf8');
  const panelSrc = readFileSync(join(root, 'src/OpenCodeV2ProviderPanel.tsx'), 'utf8');
  const promptSrc = readFileSync(join(root, 'src/OpenCodeV2UpgradePrompt.tsx'), 'utf8');
  const dialogSrc = readFileSync(join(root, 'src/DialogFrame.tsx'), 'utf8');
  const customSrc = readFileSync(join(root, 'src/OpenCodeV2CustomProviderSection.tsx'), 'utf8');
  const detailSrc = readFileSync(join(root, 'src/NodeDetailScreen.tsx'), 'utf8');
  const daemonPaneSrc = readFileSync(join(root, 'src/DaemonProvidersPane.tsx'), 'utf8');
  const i18nSrc = readFileSync(join(root, 'src/i18n-hub-provider-management.ts'), 'utf8');

  ck(
    'HubProviderManagementScreen, OpenCodeV2ProviderPanel, OpenCodeV2UpgradePrompt & DaemonProvidersPane use non-light fetchNodeStatus (never ?light=1)',
    hubSrc.includes('fetchNodeStatus(cfg)') && hubSrc.includes('fetchNodeStatus(cfg, targetNode.alias')
      && !hubSrc.includes('fetchScopedStatus(') && !hubSrc.includes('fetchStatus(')
      && panelSrc.includes('fetchNodeStatus(cfg, node.alias')
      && !panelSrc.includes('fetchScopedStatus(') && !panelSrc.includes('fetchStatus(')
      && promptSrc.includes('fetchNodeStatus(cfg, nodeAlias)')
      && !promptSrc.includes('fetchScopedStatus(') && !promptSrc.includes('fetchStatus(')
      && daemonPaneSrc.includes('fetchNodeStatus(cfg)')
      && !daemonPaneSrc.includes('fetchScopedStatus(') && !daemonPaneSrc.includes('fetchStatus('),
  );
  ck(
    'HubProviderManagementScreen renders compact version summary with real recheck and keeps Apply disabled without fake blocked label',
    hubSrc.includes('checkOpenCodeV2NodeVersion')
      && hubSrc.includes('enrichNodesWithStatusVersions')
      && hubSrc.includes('hub-provider-opencode-version-gate-')
      && hubSrc.includes('hub-provider-opencode-version-recheck-')
      && hubSrc.includes('OpenCodeV2UpgradeCompactSummary')
      && hubSrc.includes('versionGate.blocked')
      && !hubSrc.includes('opencodeV2VersionBlockedAction')
      && !hubSrc.includes('borderColor: colors.blocked'),
  );
  ck(
    'OpenCodeV2ProviderPanel & OpenCodeV2CustomProviderSection enforce pre-flight version gate before RPC without disabled placeholder button or orange border',
    panelSrc.includes('checkOpenCodeV2NodeVersion')
      && panelSrc.includes('opencode-v2-version-gate')
      && panelSrc.includes('OpenCodeV2UpgradePromptBody')
      && panelSrc.includes('OpenCodeV2UpgradeActionButton')
      && !panelSrc.includes('opencode-v2-version-blocked-action')
      && !panelSrc.includes('borderColor: colors.blocked')
      && !i18nSrc.includes('opencodeV2VersionBlockedAction')
      && customSrc.includes('checkOpenCodeV2NodeVersion')
      && customSrc.includes('opencode-v2-custom-version-gate'),
  );
  ck(
    'DialogFrame adds opt-in compact/stacked/trapFocus layout without modifying default global behavior',
    dialogSrc.includes('compact = false')
      && dialogSrc.includes("subtitleLayout = 'inline'")
      && dialogSrc.includes('trapFocus = false')
      && dialogSrc.includes('colors.floatingBg')
      && dialogSrc.includes("maxHeight: '75%'"),
  );
  ck(
    'NodeDetailScreen forwards status session version to OpenCodeV2ProviderPanel without reading daemon-only agent_node_version',
    detailSrc.includes('OpenCodeV2ProviderPanel')
      && !detailSrc.includes('node?.agent_node_version'),
  );
  const statusRoleCount = (promptSrc.match(/role:\s*'status'/g) ?? []).length;
  ck(
    'OpenCodeV2UpgradePrompt removes checking opacity dimming, clears stale feedback on recheck, and uses a single stably mounted polite live region per host',
    !promptSrc.includes('primaryBtnChecking')
      && !promptSrc.includes('feedbackMuted')
      && !promptSrc.includes('opacity: 0.78')
      && !promptSrc.includes('opacity: 0.65')
      && /setRechecking\(true\);\s*setFeedback\(null\);/.test(promptSrc)
      && promptSrc.includes('resolveVersionRecheckStatusView')
      && statusRoleCount === 2
      && hubSrc.includes('v2RecheckCompletedIds'),
    `statusRoleCount=${statusRoleCount}`,
  );
}

console.log(`\n${passed}/${total} passed`);
if (passed !== total) process.exit(1);
