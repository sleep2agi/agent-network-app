// #6100 (parent #6097) — Pre-flight semver version gate for legacy OpenCode V2 nodes (< 2.5.2)
// Prevents 60s RPC timeout hang on older agent-node versions while never falsely blocking
// 2.5.2, 2.5.2-preview.*, >= 2.5.3, or unparseable/dev/null versions.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  OPENCODE_V2_PROVIDER_MIN_VERSION,
  checkOpenCodeV2NodeVersion,
  enrichNodesWithStatusVersions,
} from './opencode-v2-version-gate';
import { setLanguagePreference, t } from './i18n';
import './i18n-hub-provider-management';

let passed = 0;
let total = 0;
const ck = (name: string, ok: boolean, detail = '') => {
  total += 1;
  assert.ok(ok, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
  console.log(`PASS: ${name}`);
};

// ── 1. Semver threshold (< 2.5.2 blocked; >= 2.5.2 & 2.5.2-preview.* & dev/null allowed) ──
ck('minimum required version constant is 2.5.2', OPENCODE_V2_PROVIDER_MIN_VERSION === '2.5.2');

for (const v of [
  '2.5.0',
  'v2.5.0',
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

// ── 3. Bilingual upgrade guidance copy (zh + en, no hardcoded npm install commands) ──
{
  setLanguagePreference('zh');
  const zhSummary = t('hubProvider.opencodeV2VersionLine', { current: '2.5.0-preview.247', required: '2.5.2' });
  const zhHint = t('hubProvider.opencodeV2VersionHint', { current: '2.5.0-preview.247', required: '2.5.2' });
  setLanguagePreference('en');
  const enSummary = t('hubProvider.opencodeV2VersionLine', { current: '2.5.0-preview.247', required: '2.5.2' });
  const enHint = t('hubProvider.opencodeV2VersionHint', { current: '2.5.0-preview.247', required: '2.5.2' });
  setLanguagePreference('zh');
  ck(
    'zh/en upgrade guidance clearly displays current version and agent-node >= 2.5.2 without hardcoded npm install',
    zhSummary.includes('v2.5.0-preview.247') && zhSummary.includes('agent-node >= 2.5.2')
      && enSummary.includes('v2.5.0-preview.247') && enSummary.includes('agent-node >= 2.5.2')
      && zhHint.includes('anet pair') && enHint.includes('anet pair')
      && !/npm\s+(i|install|add)/i.test(`${zhSummary} ${zhHint} ${enSummary} ${enHint}`),
    JSON.stringify({ zhSummary, enSummary }),
  );
}

// ── 4. UI pre-flight wiring guards across HubProviderManagementScreen & OpenCodeV2ProviderPanel ──
{
  const root = join(import.meta.dir, '..');
  const hubSrc = readFileSync(join(root, 'src/HubProviderManagementScreen.tsx'), 'utf8');
  const panelSrc = readFileSync(join(root, 'src/OpenCodeV2ProviderPanel.tsx'), 'utf8');
  const customSrc = readFileSync(join(root, 'src/OpenCodeV2CustomProviderSection.tsx'), 'utf8');
  const detailSrc = readFileSync(join(root, 'src/NodeDetailScreen.tsx'), 'utf8');
  const daemonPaneSrc = readFileSync(join(root, 'src/DaemonProvidersPane.tsx'), 'utf8');

  ck(
    'HubProviderManagementScreen, OpenCodeV2ProviderPanel & DaemonProvidersPane use network-scoped fetchScopedStatus',
    hubSrc.includes('fetchScopedStatus') && !hubSrc.includes('fetchStatus(')
      && panelSrc.includes('fetchScopedStatus') && !panelSrc.includes('fetchStatus(')
      && daemonPaneSrc.includes('fetchScopedStatus') && !daemonPaneSrc.includes('fetchStatus('),
  );
  ck(
    'HubProviderManagementScreen enriches V2 node versions, renders version gate banner and disables Apply',
    hubSrc.includes('checkOpenCodeV2NodeVersion')
      && hubSrc.includes('enrichNodesWithStatusVersions')
      && hubSrc.includes('hub-provider-opencode-version-gate-')
      && hubSrc.includes('versionGate.blocked'),
  );
  ck(
    'OpenCodeV2ProviderPanel & OpenCodeV2CustomProviderSection enforce pre-flight version gate before RPC',
    panelSrc.includes('checkOpenCodeV2NodeVersion')
      && panelSrc.includes('opencode-v2-version-gate')
      && customSrc.includes('checkOpenCodeV2NodeVersion')
      && customSrc.includes('opencode-v2-custom-version-gate'),
  );
  ck(
    'NodeDetailScreen forwards status session version to OpenCodeV2ProviderPanel without reading daemon-only agent_node_version',
    detailSrc.includes('OpenCodeV2ProviderPanel')
      && !detailSrc.includes('node?.agent_node_version'),
  );
}

console.log(`\n${passed}/${total} passed`);
if (passed !== total) process.exit(1);
