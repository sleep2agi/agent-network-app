// #6331 + #6349 (parent #6289) — Unit tests for Studio pure-live HUD, project board,
// locked dark tactical palette, zero-replay/zero-demo redlines, and Windows resilient data loading.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { HubConfig, HubNode, Session } from './api';
import type { OrgLiveFlowEvent } from './org-live-flow';
import type { OrgData } from './org-model';
import { buildStudioTopology } from './studio-canvas-model';
import {
  buildEmployeeInspectorData,
  buildSafeScreenPageUrl,
  buildStudioHandoffFeed,
  buildStudioHourlyPulse,
  checkStudioCopyRedlines,
  computeBoardFilterCounts,
  detectLatestChangedScreen,
  filterStudioBoardItems,
  formatHonestTestSummary,
  parseStudioTimestampMs,
  resolveBoardCardTarget,
  resolveScreenPageRevision,
  resolveTopSearchNodeId,
} from './studio-hud-board-model';
import {
  STUDIO_ALL_ORG_ID,
  computeStudioMetrics,
  createHttpStudioAdapter,
  normalizeStudioMembers,
  type StudioExternalPageRef,
  type StudioExternalSnapshot,
  type StudioMember,
  type StudioRequirementItem,
} from './studio-model';
import { STUDIO_GROUP_ACCENTS, STUDIO_PALETTE } from './studio-palette';
import { setThemeMode } from './theme';
import { fetchStudioBaseSnapshot } from './use-studio-data';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
};

const sampleMembers: StudioMember[] = [
  { nodeId: 'cmd', alias: 'commander', displayName: 'Commander', status: 'working', departmentId: 'd1', runtime: null, model: null, progressPct: 90, isCommander: true, code: 'CMD-01' },
  { nodeId: 'be1', alias: 'backend-1', displayName: 'Backend Dev', status: 'working', departmentId: 'd1', runtime: null, model: null, progressPct: 80, groupId: 'g-be', groupName: 'Core Backend', code: 'BE-01' },
  { nodeId: 'fe1', alias: 'frontend-1', displayName: 'Frontend Dev', status: 'online', departmentId: 'd1', runtime: null, model: null, progressPct: 100, groupId: 'g-fe', groupName: 'UI Team', code: 'FE-01' },
];

const sampleItems: StudioRequirementItem[] = [
  { id: 't1', code: 'T-01', title: 'Core API Locking', column: 'doing', priority: 'P0', progressPct: 82, ownerLabel: 'Backend Dev', ownerNodeId: 'be1', groupName: 'Core Backend', evidence: 'commit a1b2c3d', departmentId: 'd1' },
  { id: 't2', code: 'T-02', title: 'Dashboard Screens', column: 'done', priority: 'P0', progressPct: 100, ownerLabel: 'FE-01', groupName: 'UI Team', evidence: '10 screens ready', departmentId: 'd1' },
  { id: 't3', code: 'T-03', title: 'Docs Cleanup', column: 'todo', priority: 'normal', progressPct: 15, ownerLabel: 'Commander', ownerNodeId: 'cmd', groupName: null, evidence: null, departmentId: 'd1' },
];

const sampleSnap: StudioExternalSnapshot = {
  source: 'external',
  adapterId: 'mes-8811',
  baseUrl: 'http://127.0.0.1:8811',
  commanderNodeId: 'cmd',
  totalCommits: 42,
  totalHandoffs: 18,
  totalArtifacts: 31,
  testFileCount: 24,
  testsPassedConfirmed: false,
  members: sampleMembers,
  items: sampleItems,
  events: [
    { id: 'e1', type: 'task.dispatch', from: 'cmd', to: 'be1', label: 'Assign API lock', at: '2026-12-15T09:10:00Z', weight: 2 },
    { id: 'e2', type: 'git.push', from: 'be1', to: 'fe1', artifact: '/workorder.html', label: 'Update /workorder.html rev222', at: '2026-12-15T10:15:00Z', weight: 3 },
    { id: 'e3', type: 'git.merge', from: 'fe1', to: 'cmd', label: 'Merge UI', at: '2026-12-15T10:45:00Z', weight: 4 },
  ],
};

test('2x5 project board filters cleanly, supports topbar search, and resolves owner node + specialist group', () => {
  const counts = computeBoardFilterCounts(sampleItems);
  assert.deepEqual(counts, { all: 3, p0: 2, active: 2, done: 1 });
  assert.deepEqual(filterStudioBoardItems(sampleItems, 'p0').map(i => i.id), ['t1', 't2']);
  assert.deepEqual(filterStudioBoardItems(sampleItems, 'active').map(i => i.id), ['t1', 't3']);
  assert.deepEqual(filterStudioBoardItems(sampleItems, 'done').map(i => i.id), ['t2']);
  assert.deepEqual(filterStudioBoardItems(sampleItems, 'all', 10, 'locking').map(i => i.id), ['t1']);

  const topology = buildStudioTopology({
    members: [],
    requirements: [],
    metrics: computeStudioMetrics([], [], sampleSnap),
    orgData: null,
    selectedOrgId: 'd1',
    liveFlowEvents: [],
    liveFlowEdges: [],
    externalSnapshot: sampleSnap,
    defaultGroupName: 'Team',
  });

  const target1 = resolveBoardCardTarget(sampleItems[0], topology);
  assert.equal(target1?.ownerNodeId, 'be1');
  assert.equal(target1?.groupId, 'g-be');

  const target2 = resolveBoardCardTarget(sampleItems[1], topology);
  assert.equal(target2?.ownerNodeId, 'fe1');
  assert.equal(target2?.groupId, 'g-fe');

  assert.equal(resolveTopSearchNodeId('FE-01', topology), 'fe1');
  assert.equal(resolveTopSearchNodeId('Backend', topology), 'be1');
  assert.equal(resolveTopSearchNodeId('nonexistent', topology), null);
});

test('honest test summary never equates dev_ledger.files.tests file count with passed status', () => {
  const filesOnly = formatHonestTestSummary({
    source: 'external',
    adapterId: 'mes',
    testFileCount: 24,
    testsPassedConfirmed: false,
  });
  assert.deepEqual(filesOnly, { kind: 'files_only', count: 24 });

  const passedConfirmed = formatHonestTestSummary({
    source: 'external',
    adapterId: 'mes',
    testFileCount: 24,
    testsPassedConfirmed: true,
    testsPassedCount: 24,
  });
  assert.deepEqual(passedConfirmed, { kind: 'passed', count: 24 });

  assert.equal(formatHonestTestSummary(null), null);
});

test('8-hour pulse chart dynamically computes buckets and marks peak hour without hardcoded values', () => {
  const liveEvents: OrgLiveFlowEvent[] = [
    { task_id: 'l1', from_name: 'a', from_node_id: null, to_name: 'b', to_node_id: null, status: 'replied', created_at: '2026-12-15T10:05:00Z', completed_at: '2026-12-15T10:06:00Z', message_preview: 'm1', reply_preview: 'r1', deliverables: [] },
    { task_id: 'l2', from_name: 'a', from_node_id: null, to_name: 'b', to_node_id: null, status: 'replied', created_at: '2026-12-15T10:20:00Z', completed_at: '2026-12-15T10:22:00Z', message_preview: 'm2', reply_preview: 'r2', deliverables: [] },
    { task_id: 'l3', from_name: 'a', from_node_id: null, to_name: 'b', to_node_id: null, status: 'running', created_at: '2026-12-15T08:10:00Z', completed_at: null, message_preview: 'm3', reply_preview: '', deliverables: [] },
  ];
  const pulse = buildStudioHourlyPulse({
    liveFlowEvents: liveEvents,
    externalSnapshot: null,
    nowMs: Date.parse('2026-12-15T11:30:00Z'),
  });
  assert.equal(pulse.buckets.length, 8);
  assert.equal(pulse.maxCount, 2);
  assert.equal(pulse.totalEvents, 3);
  assert.equal(pulse.buckets.filter(b => b.isPeak).length, 1);

  const feed = buildStudioHandoffFeed({ liveFlowEvents: liveEvents, externalSnapshot: null });
  assert.equal(feed.length, 3);
});

test('screen preview modal strictly validates commit against page.revisions and auto-switches on page update events', () => {
  const pages: StudioExternalPageRef[] = [
    { id: 'dash', name: 'WIP Dashboard', path: '/dashboard.html', revisions: ['rev100', 'rev101'] },
    { id: 'wo', name: 'Workorder', path: '/workorder.html', revisions: ['rev221', 'rev222'] },
  ];

  assert.equal(resolveScreenPageRevision(pages[0], 'evil;rm -rf'), 'rev101');
  assert.equal(resolveScreenPageRevision(pages[0], 'rev100'), 'rev100');

  const latest = detectLatestChangedScreen(pages, sampleSnap);
  assert.equal(latest?.page.id, 'wo');
  assert.equal(latest?.commit, 'rev222');
  assert.equal(latest?.triggeredByEvent, true);

  assert.equal(buildSafeScreenPageUrl('javascript:alert(1)', pages[0], 'rev100'), null);
  const url = buildSafeScreenPageUrl('http://127.0.0.1:8811/', pages[1], 'rev222');
  assert.equal(url, 'http://127.0.0.1:8811/api/screen/page?id=wo&path=%2Fworkorder.html&commit=rev222');
});

test('employee inspector drawer aggregates 270-arc node, owned tasks, upstream/downstream collaborators, and real records', () => {
  const topology = buildStudioTopology({
    members: [],
    requirements: [],
    metrics: computeStudioMetrics([], [], sampleSnap),
    orgData: null,
    selectedOrgId: 'd1',
    liveFlowEvents: [],
    liveFlowEdges: [],
    externalSnapshot: sampleSnap,
    defaultGroupName: 'Team',
  });

  const inspector = buildEmployeeInspectorData({
    selectedMemberId: 'be1',
    topology,
    requirements: [],
    liveFlowEvents: [],
    externalSnapshot: sampleSnap,
  });
  assert(inspector);
  assert.equal(inspector.node.nodeId, 'be1');
  assert.equal(inspector.groupName, 'Core Backend');
  assert.deepEqual(inspector.ownedTasks.map(t => t.id), ['t1']);
  assert.deepEqual(inspector.upstream.map(c => c.nodeId), ['cmd']);
  assert.deepEqual(inspector.downstream.map(c => c.nodeId), ['fe1']);
  assert.equal(inspector.records.length, 2);
});

test('#6343 SQLite timezone-less UTC aligns feed and 8h pulse while preserving explicit +08:00 offsets', () => {
  const expectedUtc = Date.parse('2026-12-15T22:53:12Z');
  assert.equal(parseStudioTimestampMs('2026-12-15 22:53:12'), expectedUtc);
  assert.equal(parseStudioTimestampMs('2026-12-15 22:53'), Date.parse('2026-12-15T22:53:00Z'));
  assert.equal(parseStudioTimestampMs('2026-12-15T01:14:00+08:00'), Date.parse('2026-12-14T17:14:00Z'));

  const sqliteEvents: OrgLiveFlowEvent[] = [
    {
      task_id: 'sq-recent',
      from_name: 'a',
      from_node_id: null,
      to_name: 'b',
      to_node_id: null,
      status: 'replied',
      created_at: '2026-12-15 22:53:12',
      completed_at: '2026-12-15 22:53:40',
      message_preview: 'recent task',
      reply_preview: 'done',
      deliverables: [],
    },
    {
      task_id: 'sq-stale-24h',
      from_name: 'a',
      from_node_id: null,
      to_name: 'b',
      to_node_id: null,
      status: 'replied',
      created_at: '2026-12-14 22:53:00',
      completed_at: '2026-12-14 22:53:00',
      message_preview: 'yesterday same hour',
      reply_preview: 'old',
      deliverables: [],
    },
  ];

  const feedUtc8 = buildStudioHandoffFeed({
    liveFlowEvents: sqliteEvents,
    externalSnapshot: null,
    tzOffsetMinutes: 480,
  });
  assert.equal(feedUtc8[0]?.timeLabel, '06:53');

  const pulseUtc8 = buildStudioHourlyPulse({
    liveFlowEvents: sqliteEvents,
    externalSnapshot: null,
    nowMs: Date.parse('2026-12-15T22:55:00Z'),
    tzOffsetMinutes: 480,
  });
  assert.equal(pulseUtc8.totalEvents, 1, 'only recent event within 8h window counted, 24h-old excluded');
  assert.deepEqual(pulseUtc8.peakHours, ['06']);

  const v4Snap: StudioExternalSnapshot = {
    source: 'external',
    adapterId: 'mes-v4',
    events: [
      { id: 'v4-1', type: 'git.merge', from: 'be1', to: 'cmd', at: '2026-12-15T01:14:00+08:00', label: 'merge' },
    ],
  };
  const v4Feed = buildStudioHandoffFeed({ liveFlowEvents: [], externalSnapshot: v4Snap, tzOffsetMinutes: -300 });
  assert.equal(v4Feed[0]?.timeLabel, '01:14');
});

test('#6349 locked dark tactical palette stays deep-space dark even when global App theme is light', () => {
  const lum = (hex: string) => {
    const v = hex.replace('#', '');
    const [r, g, b] = [0, 2, 4].map(i => {
      const s = Number.parseInt(v.slice(i, i + 2), 16) / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };

  setThemeMode('light');
  assert(lum(STUDIO_PALETTE.shellBg) < 0.03, 'shellBg must remain deep space dark in light mode');
  assert(lum(STUDIO_PALETTE.canvasBg) < 0.03, 'canvasBg must remain deep space dark in light mode');
  assert(lum(STUDIO_PALETTE.panelBg) < 0.03, 'panelBg must remain deep space dark in light mode');
  assert(lum(STUDIO_PALETTE.cardBg) < 0.04, 'cardBg must remain deep dark in light mode');
  assert(lum(STUDIO_PALETTE.text) > 0.8, 'text must remain crisp high-contrast light');
  assert(STUDIO_GROUP_ACCENTS.length >= 6, 'multi-color glowing specialist group accents available');
  setThemeMode('dark');

  // Verify NO Studio UI .tsx file reads light-sensitive colors.bg / colors.card / colors.text
  const studioUiFiles = [
    'StudioScreen.tsx',
    'StudioOverview.tsx',
    'StudioTopologyCanvas.tsx',
    'StudioProjectBoard.tsx',
    'StudioRightHud.tsx',
    'StudioScreenPreviewModal.tsx',
  ];
  for (const name of studioUiFiles) {
    const src = readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
    assert.equal(/\bcolors\.(bg|card|text|border|subtleFill|floatingBg)\b/.test(src), false, `${name} must use locked STUDIO_PALETTE instead of light-sensitive colors.*`);
    assert(src.includes('STUDIO_PALETTE'), `${name} must import STUDIO_PALETTE`);
  }
});

test('#6349 strict pure-live guard verifies ZERO replay UI, ZERO demo notices, and ZERO avatars on project board', () => {
  assert(checkStudioCopyRedlines('数据是真的').includes('forbidden_real_data_claim'));
  assert(checkStudioCopyRedlines('12/24 发布会').includes('launch_date_reference'));
  assert(checkStudioCopyRedlines('基于真实开发过程的演示系统').includes('forbidden_demo_system_notice'));
  assert(checkStudioCopyRedlines('播放回放进度条').includes('forbidden_replay_ui_copy'));

  const files = [
    'StudioScreen.tsx',
    'StudioTopologyCanvas.tsx',
    'StudioProjectBoard.tsx',
    'StudioRightHud.tsx',
    'StudioScreenPreviewModal.tsx',
    'studio-canvas-model.ts',
    'studio-hud-board-model.ts',
    'studio-palette.ts',
    'i18n-studio.ts',
  ];
  for (const name of files) {
    const src = readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
    assert.deepEqual(checkStudioCopyRedlines(src), [], `${name} failed Studio pure-live redline guard`);
    assert.equal(src.includes('studio-replay-scrubber'), false, `${name} must not contain replay scrubber`);
    assert.equal(src.includes('studio-preview-replay-scrubber'), false, `${name} must not contain modal replay scrubber`);
    assert.equal(src.includes('studio-hud-replay-toggle'), false, `${name} must not contain replay toggle`);
    assert.equal(src.includes('studio-preview-demo-badge'), false, `${name} must not contain demo badge`);
    assert.equal(src.includes('demoNotice'), false, `${name} must not reference demoNotice`);
  }

  // Project board must NEVER stack avatars on cards
  const boardSrc = readFileSync(new URL('./StudioProjectBoard.tsx', import.meta.url), 'utf8');
  assert.equal(boardSrc.includes('AliasAvatar'), false, 'StudioProjectBoard must not render AliasAvatar');
  assert.equal(boardSrc.includes('<Image'), false, 'StudioProjectBoard must not render avatar Images');

  // Preview modal uses DialogFrame + sandboxed iframe + live badge
  const modalSrc = readFileSync(new URL('./StudioScreenPreviewModal.tsx', import.meta.url), 'utf8');
  assert(modalSrc.includes('DialogFrame'));
  assert(modalSrc.includes('resolveScreenPageRevision'));
  assert(modalSrc.includes('buildSafeScreenPageUrl'));
  assert(modalSrc.includes('sandbox'));
  assert(modalSrc.includes('studio-preview-live-badge'));

  // Right HUD has pure LIVE footer bar, zero range inputs
  const hudSrc = readFileSync(new URL('./StudioRightHud.tsx', import.meta.url), 'utf8');
  assert(hudSrc.includes('studio-hud-pulse-live-bar'));
  assert.equal(hudSrc.includes("type: 'range'"), false, 'StudioRightHud must not render replay slider');
});

await (async () => {
  // #6349 Windows v0.2.742 P0 bug regression tests:
  // 1) Missing cfg.networkId must NEVER throw synchronously (previously fetchNodeStatus threw!)
  //    and must resolve active network via fetchAuthMe + load real nodes/org/reqs cleanly.
  const noNetCfg: HubConfig = { serverUrl: 'https://hub.example.com', token: 'tok_win_1' };
  const sampleOrg: OrgData = {
    departments: [{ id: 'dept_anet', name: 'ANet', parent_id: null, leader_user_id: null, sort: 1, member_count: 2 }],
    members: [],
  };
  const liveNodes: HubNode[] = [
    { node_id: 'n1', alias: '通信鸽3号', department_id: 'dept_anet', lifecycle_state: 'online' } as HubNode,
  ];
  const liveSessions: Session[] = [
    { node_id: 'n1', alias: '通信鸽3号', status: 'working', network_id: 'net_anet' } as Session,
  ];

  const resNoNet = await fetchStudioBaseSnapshot(noNetCfg, {
    deps: {
      fetchAuthMe: async () => ({
        user: { user_id: 'u1', username: 'admin', display_name: 'Admin' },
        networks: [{ network_id: 'net_anet', network_name: 'ANet', role: 'owner' }],
      } as any),
      fetchOrg: async (_c, nid) => (nid === 'net_anet' ? sampleOrg : null),
      fetchHubNodes: async c => ({ nodes: c.networkId === 'net_anet' ? liveNodes : [] }),
      fetchScopedStatus: async c => ({ sessions: c.networkId === 'net_anet' ? liveSessions : [] }),
      fetchStatus: async () => ({ sessions: liveSessions }),
      listRequirementsFull: async () => ({ rows: [], capabilities: [], truncated: false }),
      fetchOrgLiveFlow: async () => ({ kind: 'not_modified' }),
    },
  });
  assert.equal(resNoNet.anySucceeded, true);
  assert.equal(resNoNet.resolvedNetworkId, 'net_anet');
  assert.equal(resNoNet.nodes.length, 1);
  assert.equal(resNoNet.sessions.length, 1);
  assert.equal(resNoNet.orgData?.departments.length, 1);

  // 2) Stale cfg.networkId where scoped calls fail/return empty must recover via unscoped fallback
  //    AND normalizeStudioMembers must synthesize members from live sessions if nodes[] is empty.
  const staleNetCfg: HubConfig = { serverUrl: 'https://hub.example.com', token: 'tok_win_2', networkId: 'net_stale' };
  const resRecovered = await fetchStudioBaseSnapshot(staleNetCfg, {
    deps: {
      fetchAuthMe: async () => null,
      fetchOrg: async (_c, nid) => (nid === 'net_anet' ? sampleOrg : Promise.reject(new Error('403'))),
      fetchHubNodes: async c => (c.networkId ? Promise.reject(new Error('403')) : { nodes: [] }),
      fetchScopedStatus: async () => Promise.reject(new Error('403')),
      fetchStatus: async () => ({ sessions: liveSessions }),
      listRequirementsFull: async () => ({ rows: [], capabilities: [], truncated: false }),
      fetchOrgLiveFlow: async () => ({ kind: 'not_modified' }),
    },
  });
  assert.equal(resRecovered.anySucceeded, true);
  assert.equal(resRecovered.sessions.length, 1);
  assert.equal(resRecovered.resolvedNetworkId, 'net_anet');
  assert.equal(resRecovered.orgData?.departments.length, 1);

  const synthMembers = normalizeStudioMembers([], resRecovered.sessions, resRecovered.orgData, STUDIO_ALL_ORG_ID);
  assert.equal(synthMembers.length, 1);
  assert.equal(synthMembers[0]?.alias, '通信鸽3号');
  assert.equal(synthMembers[0]?.status, 'working');

  // 3) Genuine total outage returns anySucceeded: false cleanly without unhandled throw
  const resDown = await fetchStudioBaseSnapshot(staleNetCfg, {
    deps: {
      fetchAuthMe: async () => Promise.reject(new Error('offline')),
      fetchOrg: async () => Promise.reject(new Error('offline')),
      fetchHubNodes: async () => Promise.reject(new Error('offline')),
      fetchScopedStatus: async () => Promise.reject(new Error('offline')),
      fetchStatus: async () => Promise.reject(new Error('offline')),
      listRequirementsFull: async () => Promise.reject(new Error('offline')),
      fetchOrgLiveFlow: async () => Promise.reject(new Error('offline')),
    },
  });
  assert.equal(resDown.anySucceeded, false);

  passed += 1;
  console.log('PASS #6349 Windows resilient live data loading (empty networkId, stale networkId fallback, session synthesis, clean outage)');
})();

await (async () => {
  const adapter = createHttpStudioAdapter({
    id: 'mes-honest',
    baseUrl: 'http://127.0.0.1:8811',
    fetcher: (async (url: any) => {
      if (String(url).endsWith('/api/screen/snapshot')) {
        return new Response(JSON.stringify({
          title: 'MES',
          dev_ledger: { commits: 55, handoffs: 19, artifacts: 40, files: { docs: 10, tests: 14, api: 8 } },
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ pages: [{ id: 'p1', name: 'WIP', path: '/wip.html', revisions: ['c1', 'c2'] }] }), { status: 200 });
    }) as typeof fetch,
  });
  const snap = await adapter.fetchSnapshot(new AbortController().signal);
  assert(snap);
  assert.equal(snap.baseUrl, 'http://127.0.0.1:8811');
  assert.equal(snap.testFileCount, 14);
  assert.equal(snap.testsPassedConfirmed, false);
  assert.deepEqual(formatHonestTestSummary(snap), { kind: 'files_only', count: 14 });
  passed += 1;
  console.log('PASS external adapter parses dev_ledger.files.tests honestly and preserves baseUrl');
})();

console.log(`${passed}/10 studio HUD, dark tactical & resilient data tests passed`);
