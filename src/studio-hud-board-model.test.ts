// #6331 (parent #6289) — Unit tests for Studio PR 3/3:
// 2x5 pure project board filtering & bidirectional canvas owner resolution, honest test suite
// reporting, dynamic 8-hour pulse auto-peak, LIVE/replay slicing, strict revisions[] validation,
// Employee Inspector Drawer aggregation, and 4 copy redlines.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { OrgLiveFlowEvent } from './org-live-flow';
import { buildStudioTopology } from './studio-canvas-model';
import {
  buildEmployeeInspectorData,
  buildSafePageAtUrl,
  buildSafeScreenPageUrl,
  buildStudioHandoffFeed,
  buildStudioHourlyPulse,
  checkStudioCopyRedlines,
  computeBoardFilterCounts,
  computeReplayRealTime,
  detectLatestChangedScreen,
  filterStudioBoardItems,
  formatHonestTestSummary,
  parseStudioTimestampMs,
  resolveBoardCardTarget,
  resolveScreenPageRevision,
  resolveScrubberPressRatio,
  resolveScrubberRangeValue,
  sliceHandoffFeedForReplay,
} from './studio-hud-board-model';
import {
  computeStudioMetrics,
  createHttpStudioAdapter,
  type StudioExternalPageRef,
  type StudioExternalSnapshot,
  type StudioMember,
  type StudioRequirementItem,
} from './studio-model';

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

test('2x5 project board filters cleanly and resolves owner node + specialist group for bidirectional canvas highlight', () => {
  const counts = computeBoardFilterCounts(sampleItems);
  assert.deepEqual(counts, { all: 3, p0: 2, active: 2, done: 1 });
  assert.deepEqual(filterStudioBoardItems(sampleItems, 'p0').map(i => i.id), ['t1', 't2']);
  assert.deepEqual(filterStudioBoardItems(sampleItems, 'active').map(i => i.id), ['t1', 't3']);
  assert.deepEqual(filterStudioBoardItems(sampleItems, 'done').map(i => i.id), ['t2']);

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

  // Resolves by code ('FE-01') even when ownerNodeId is omitted
  const target2 = resolveBoardCardTarget(sampleItems[1], topology);
  assert.equal(target2?.ownerNodeId, 'fe1');
  assert.equal(target2?.groupId, 'g-fe');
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
  assert.equal(sliceHandoffFeedForReplay(feed, 'replay', 0.33).length, 1);
  assert.equal(sliceHandoffFeedForReplay(feed, 'live', 0.34).length, 3);
});

test('screen preview modal strictly validates commit against page.revisions and auto-switches on page update events', () => {
  const pages: StudioExternalPageRef[] = [
    { id: 'dash', name: 'WIP Dashboard', path: '/dashboard.html', revisions: ['rev100', 'rev101'] },
    { id: 'wo', name: 'Workorder', path: '/workorder.html', revisions: ['rev221', 'rev222'] },
  ];

  // Rejects arbitrary unvalidated commit string and falls back to latest valid revision
  assert.equal(resolveScreenPageRevision(pages[0], 'evil;rm -rf'), 'rev101');
  assert.equal(resolveScreenPageRevision(pages[0], 'rev100'), 'rev100');

  // Auto-detects page changed by live event ('/workorder.html rev222')
  const latest = detectLatestChangedScreen(pages, sampleSnap);
  assert.equal(latest?.page.id, 'wo');
  assert.equal(latest?.commit, 'rev222');
  assert.equal(latest?.triggeredByEvent, true);

  // Safe URL rejects javascript: scheme and encodes validated commit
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

await (async () => {
  // Adapter parses dev_ledger.files.tests honestly without marking passed unless explicitly confirmed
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

test('PR 3 redline guard verifies zero avatars on project board, zero forbidden copy, and zero hardcoded stats', () => {
  assert(checkStudioCopyRedlines('数据是真的').includes('forbidden_real_data_claim'));
  assert(checkStudioCopyRedlines('12/24 发布会').includes('launch_date_reference'));
  assert.equal(checkStudioCopyRedlines('基于真实开发过程的演示系统').length, 0);

  const files = [
    'StudioScreen.tsx',
    'StudioTopologyCanvas.tsx',
    'StudioProjectBoard.tsx',
    'StudioRightHud.tsx',
    'StudioScreenPreviewModal.tsx',
    'studio-canvas-model.ts',
    'studio-hud-board-model.ts',
    'i18n-studio.ts',
  ];
  for (const name of files) {
    const src = readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
    assert.deepEqual(checkStudioCopyRedlines(src), [], `${name} failed Studio copy redline guard`);
  }

  // Project board must NEVER stack avatars on cards
  const boardSrc = readFileSync(new URL('./StudioProjectBoard.tsx', import.meta.url), 'utf8');
  assert.equal(boardSrc.includes('AliasAvatar'), false, 'StudioProjectBoard must not render AliasAvatar');
  assert.equal(boardSrc.includes('<Image'), false, 'StudioProjectBoard must not render avatar Images');

  // Preview modal uses DialogFrame (safe bounded modal) + sandboxed iframe on web
  const modalSrc = readFileSync(new URL('./StudioScreenPreviewModal.tsx', import.meta.url), 'utf8');
  assert(modalSrc.includes('DialogFrame'));
  assert(modalSrc.includes('resolveScreenPageRevision'));
  assert.equal(modalSrc.includes('buildSafeScreenPageUrl'), true);
  assert.equal(modalSrc.includes('buildSafePageAtUrl'), true);
  assert.equal(modalSrc.includes('studio-preview-demo-badge'), true);
  assert.equal(modalSrc.includes('studio-preview-replay-time'), true);
  assert.equal(modalSrc.includes('sandbox'), true);

  const hudSrc = readFileSync(new URL('./StudioRightHud.tsx', import.meta.url), 'utf8');
  assert.equal(hudSrc.includes('studio-replay-real-time'), true);
  assert.equal(hudSrc.includes('studio-replay-scrubber'), true);
  assert.equal(hudSrc.includes('resolveScrubberPressRatio'), true);
  assert.equal(hudSrc.includes('stopPropagation'), true);
  assert.equal(modalSrc.includes('resolveScrubberPressRatio'), true);
  assert.equal(modalSrc.includes('stopPropagation'), true);
});

test('#6343 scrubber ignores undefined/non-finite locationX and seeks accurately on click/drag', () => {
  assert.equal(resolveScrubberPressRatio(undefined, 280), null);
  assert.equal(resolveScrubberPressRatio(NaN, 280), null);
  assert.equal(resolveScrubberPressRatio(Infinity, 280), null);
  assert.equal(resolveScrubberPressRatio(120, 0), null);
  assert.equal(resolveScrubberPressRatio(130, 200), 0.65);
  assert.equal(resolveScrubberPressRatio(-12, 200), 0);
  assert.equal(resolveScrubberPressRatio(240, 200), 1);

  assert.equal(resolveScrubberRangeValue('650', 1000), 0.65);
  assert.equal(resolveScrubberRangeValue(0, 1000), 0);
  assert.equal(resolveScrubberRangeValue('not-a-number', 1000), null);
});

test('#6343 SQLite timezone-less UTC aligns feed, replay clock and 8h pulse while preserving legion-v4 +08:00', () => {
  // SQLite UTC strings without timezone suffix parse strictly as UTC
  const expectedUtc = Date.parse('2026-12-15T22:53:12Z');
  assert.equal(parseStudioTimestampMs('2026-12-15 22:53:12'), expectedUtc);
  assert.equal(parseStudioTimestampMs('2026-12-15 22:53'), Date.parse('2026-12-15T22:53:00Z'));
  // Explicit offset (legion-v4) preserved verbatim
  assert.equal(parseStudioTimestampMs('2026-12-15T01:14:00+08:00'), Date.parse('2026-12-14T17:14:00Z'));

  // Simulate macOS Asia/Shanghai (UTC+8 => +480m) at UTC 22:55 (local 2026-12-16 06:55)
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

  const clockUtc8 = computeReplayRealTime({
    replayPlan: null,
    feed: [feedUtc8[0]],
    progress01: 1,
    tzOffsetMinutes: 480,
  });
  assert.equal(clockUtc8.displayTime, '2026-12-16 06:53');

  const pulseUtc8 = buildStudioHourlyPulse({
    liveFlowEvents: sqliteEvents,
    externalSnapshot: null,
    nowMs: Date.parse('2026-12-15T22:55:00Z'),
    tzOffsetMinutes: 480,
  });
  assert.equal(pulseUtc8.totalEvents, 1, 'only recent event within 8h window counted, 24h-old excluded');
  assert.deepEqual(pulseUtc8.peakHours, ['06']);

  // legion-v4 explicit +08:00 keeps 01:14 even on a UTC-5 host (-300m)
  const v4Snap: StudioExternalSnapshot = {
    source: 'external',
    adapterId: 'mes-v4',
    replayPlan: {
      targetMinutes: 60,
      startTs: '2026-12-14T22:00:00+08:00',
      endTs: '2026-12-15T06:00:00+08:00',
    },
    events: [
      { id: 'v4-1', type: 'git.merge', from: 'be1', to: 'cmd', at: '2026-12-15T01:14:00+08:00', label: 'merge' },
    ],
  };
  const v4Feed = buildStudioHandoffFeed({ liveFlowEvents: [], externalSnapshot: v4Snap, tzOffsetMinutes: -300 });
  assert.equal(v4Feed[0]?.timeLabel, '01:14');
  const v4Clock = computeReplayRealTime({
    replayPlan: v4Snap.replayPlan,
    feed: v4Feed,
    progress01: (3 * 60 + 14) / (8 * 60),
    tzOffsetMinutes: -300,
  });
  assert.equal(v4Clock.displayTime, '2026-12-15 01:14');
});

await (async () => {
  // legion-v4: replay-plan, replay events, real-time clock interpolation, page-at X-Page-Commit/X-Page-Ts & fallback
  const v4Adapter = createHttpStudioAdapter({
    id: 'mes-v4',
    baseUrl: 'http://127.0.0.1:8811',
    fetcher: (async (url: any) => {
      const s = String(url);
      if (s.endsWith('/api/screen/snapshot')) {
        return new Response(JSON.stringify({ title: 'MES', dev_ledger: { commits: 42, handoffs: 18, artifacts: 31 } }), { status: 200 });
      }
      if (s.endsWith('/api/screen/pages')) {
        return new Response(JSON.stringify({ pages: [{ id: 'wo', name: 'Workorder', path: '/workorder.html', revisions: ['c1', 'c2'] }] }), { status: 200 });
      }
      if (s.includes('/api/screen/replay-plan?target_minutes=60')) {
        return new Response(JSON.stringify({
          target_minutes: 60,
          start_ts: '2026-12-14T22:00:00+08:00',
          end_ts: '2026-12-15T06:00:00+08:00',
          total_events: 80,
          compression_ratio: 8,
        }), { status: 200 });
      }
      if (s.includes('/api/screen/events?mode=replay&duration_minutes=60')) {
        return new Response(JSON.stringify({
          events: [
            { id: 'r1', type: 'task.dispatch', from: 'cmd', to: 'be1', ts: '2026-12-14T22:30:00+08:00', label: 'Start shift' },
            { id: 'r2', type: 'git.merge', from: 'be1', to: 'cmd', ts: '2026-12-15T01:14:00+08:00', label: 'Merge core' },
          ],
        }), { status: 200 });
      }
      if (s.includes('/api/screen/page-at?')) {
        return new Response('<html>ok</html>', {
          status: 200,
          headers: { 'X-Page-Commit': 'abc12345', 'X-Page-Ts': '2026-12-15T01:14:00+08:00' },
        });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch,
  });

  const snap = await v4Adapter.fetchSnapshot(new AbortController().signal);
  assert(snap);
  assert.equal(snap.replayPlan?.targetMinutes, 60);
  assert.equal(snap.replayPlan?.startTs, '2026-12-14T22:00:00+08:00');
  assert.equal(snap.replayEvents?.length, 2);

  // Clock interpolation at 40.4167% between 22:00 and 06:00 (+08:00) lands cleanly on 2026-12-15 01:14
  const feed = buildStudioHandoffFeed({ liveFlowEvents: [], externalSnapshot: snap, useReplayEvents: true });
  const clock = computeReplayRealTime({
    replayPlan: snap.replayPlan,
    feed,
    progress01: (3 * 60 + 14) / (8 * 60),
  });
  assert.equal(clock.displayTime, '2026-12-15 01:14');
  assert.equal(clock.targetMinutes, 60);
  assert(clock.tsIso);

  // Time-based replay slicing respects real timestamp clock
  const sliced = sliceHandoffFeedForReplay(feed, 'replay', 0.5, '2026-12-15T00:00:00+08:00');
  assert.equal(sliced.length, 1);
  assert.equal(sliced[0]?.id, 'ext-r1');

  // page-at parses X-Page-Commit & X-Page-Ts headers and builds safe URL
  const pageAt = await v4Adapter.fetchPageAt!('/workorder.html', clock.tsIso!, new AbortController().signal);
  assert.equal(pageAt?.commit, 'abc12345');
  assert.equal(pageAt?.pageTs, '2026-12-15T01:14:00+08:00');
  assert.equal(buildSafePageAtUrl('javascript:alert(1)', '/workorder.html', clock.tsIso), null);
  assert(buildSafePageAtUrl('http://127.0.0.1:8811', '/workorder.html', clock.tsIso)?.includes('/api/screen/page-at?screen=%2Fworkorder.html'));

  // Graceful null fallback when page-at is unreachable
  const downAdapter = createHttpStudioAdapter({
    id: 'mes-down',
    baseUrl: 'http://127.0.0.1:8811',
    fetcher: (async () => { throw new Error('ECONNREFUSED'); }) as typeof fetch,
  });
  assert.equal(await downAdapter.fetchPageAt!('/workorder.html', clock.tsIso!, new AbortController().signal), null);

  passed += 1;
  console.log('PASS legion-v4 replay-plan, real-time clock, replay events, page-at headers and fallback');
})();

console.log(`${passed}/10 studio HUD & board tests passed`);
