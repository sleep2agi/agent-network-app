// #6331 + #6349 (parent #6289) — Unit tests for Studio pure-live HUD, project board,
// day and night palettes, zero-replay/zero-demo redlines, and Windows resilient data loading.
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
  studioHandoffPreview,
  buildStudioHourlyPulse,
  studioMinuteActivity,
  checkStudioCopyRedlines,
  computeBoardFilterCounts,
  detectLatestChangedScreen,
  filterStudioBoardItems,
  formatHonestTestSummary,
  parseStudioTimestampMs,
  resolveBoardCardTarget,
  resolveScreenPageRevision,
  resolveStudioCorridorArtifacts,
  resolveTopSearchNodeId,
  selectLiveDualScreens,
} from './studio-hud-board-model';
import {
  STUDIO_ALL_ORG_ID,
  computeStudioMetrics,
  createDefaultStudioExternalAdapters,
  createHttpStudioAdapter,
  normalizeStudioMembers,
  type StudioExternalPageRef,
  type StudioExternalSnapshot,
  type StudioMember,
  type StudioRequirementItem,
} from './studio-model';
import { STUDIO_GROUP_ACCENTS, STUDIO_PALETTE, studioPalette, pickStudioGroupAccent } from './studio-palette';
import { resolvePalette, setThemeMode, themeMode, THEME_STYLE_IDS } from './theme';
import { parseStudioChoice, resolveStudioPalette } from './studio-client-theme';
import { fetchStudioBaseSnapshot, type StudioBaseFetchDeps } from './use-studio-data';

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
  assert.deepEqual(counts, { all: 3, p0: 2, active: 2, doing: 1, done: 1 });
  assert.deepEqual(filterStudioBoardItems(sampleItems, 'doing').map(i => i.id), ['t1']);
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

test('the portrait, highlighted employee, inspector and progress ring agree for namesakes', () => {
  const members = sampleMembers.map((m, i) => i === 0 ? m : { ...m, displayName: '质检', progressPct: 0 });
  const task = { ...sampleItems[0], ownerLabel: '质检', progressPct: 57 };
  const requirements = [task, { ...task, id: 'left', ownerNodeId: 'gone' },
    { ...task, id: 'ambiguous', ownerNodeId: null }];
  const topology = buildStudioTopology({ members, requirements, metrics: computeStudioMetrics(members, requirements, null),
    selectedOrgId: STUDIO_ALL_ORG_ID, orgData: null, liveFlowEvents: [], liveFlowEdges: [], defaultGroupName: 'Team' });
  const owned = (selectedMemberId: string) => buildEmployeeInspectorData({
    topology, selectedMemberId, requirements, liveFlowEvents: [],
  })?.ownedTasks.map(item => item.id);
  assert.deepEqual(requirements.map(r => resolveBoardCardTarget(r, topology)?.ownerNodeId), ['be1', null, null]);
  assert.deepEqual(owned('be1'), ['t1']);
  assert.deepEqual(owned('fe1'), []);
  assert.equal(topology.allNodes.find(n => n.nodeId === 'be1')?.progressPct, 57);
  assert.equal(topology.allNodes.find(n => n.nodeId === 'fe1')?.progressPct, 0);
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

test('minute chart shows only the available Hub window and counts returned tasks once', () => {
  const event = (created_at: string, completed_at: string | null = null): OrgLiveFlowEvent => ({
    task_id: created_at, created_at, completed_at, from_name: 'A', to_name: 'B', from_node_id: null,
    to_node_id: null, status: completed_at ? 'replied' : 'running', message_preview: '', reply_preview: '', deliverables: [],
  });
  const now = Date.parse('2026-12-20T08:00:05Z');
  const activity = studioMinuteActivity([
    event('2026-12-20 07:45:05'), event('2026-12-20 07:45:06'), event('2026-12-20 07:59:05'),
    event('2026-12-20 07:59:06'), event('2026-12-20 08:00:06'), event('invalid'),
    event('2026-12-20 07:55:58', '2026-12-20T16:00:05+08:00'),
  ], 15, now);
  assert.deepEqual(activity.counts, [1, ...Array(12).fill(0), 1, 2]);
  assert.equal(activity.total, 4);
  assert.equal(activity.peak, 2);
  assert.deepEqual(studioMinuteActivity([], 2, now, [
    { id: '1', type: 'reply', at: '2026-12-20 08:00:01' }, { id: '2', type: 'merge' },
  ]).counts, [0, 1]);
  assert.deepEqual(studioMinuteActivity([], 2, now), { counts: [0, 0], peak: 0, total: 0 });
});

test('short handoff list groups adjacent receipts, and preserves direction, results and gaps', () => {
  const event = {
    id: 'a', fromLabel: 'Tester', toLabel: 'QA', sourceId: 'a', targetId: 'b',
    phase: 'seen' as const, action: 'dispatch' as const, summary: '', rawAt: '2026-12-20T09:10:00Z', timeLabel: '09:10',
  };
  const other = { ...event, id: 'b', rawAt: '2026-12-20T09:09:00Z' };
  const events = [event, other, { ...other, id: 'c', summary: 'Test login' }, { ...other, id: 'd', sourceId: 'b', targetId: 'a' }];
  const preview = studioHandoffPreview(events);
  const longFeed = Array.from({ length: 9 }, (_, i) => ({ ...event, summary: 'Task ' + i }));
  for (const count of [3, 4, 5] as const) {
    assert.equal(studioHandoffPreview(longFeed, count).length, count);
  }
  assert.deepEqual(preview.map(row => [row.event.id, row.count]), [['a', 2], ['c', 1], ['d', 1]]);
  assert.equal(events.length, 4);
  for (const changed of [{ rawAt: '2026-12-20T09:04:00Z' }, { rawAt: 'bad date' }, { sourceId: undefined }, { phase: 'reply' as const }]) {
    assert.equal(studioHandoffPreview([event, { ...other, ...changed }]).length, 2);
  }
  for (const phase of ['delivery', 'failed'] as const) {
    assert.equal(studioHandoffPreview([{ ...event, phase }, { ...other, phase }]).length, 2);
  }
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
  const preview = (liveUrl: string) => buildSafeScreenPageUrl('https://hub.example.com', { ...pages[0], liveUrl });
  assert.equal(preview('/api/screen/page-at?id=1'), 'https://hub.example.com/api/screen/page-at?id=1');
  assert.equal(preview('https://hub.example.com/view'), 'https://hub.example.com/view');
  for (const url of ['https://another.example.com/view', '//another.example.com', 'http://hub.example.com/view']) {
    assert.equal(preview(url), null);
  }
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
  assert.deepEqual(inspector.records.map(record => record.peerLabel), ['Commander', 'Frontend Dev']);
  const feed = buildStudioHandoffFeed({ externalSnapshot: sampleSnap, liveFlowEvents: [] });
  assert.equal(feed[0].fromLabel, 'Frontend Dev');
  assert.equal(feed[0].toLabel, 'Commander');
  assert.equal(feed[0].targetId, 'cmd');
});

test('employee history keeps the same receipts, direction and result as the home feed', () => {
  const topology = buildStudioTopology({
    members: sampleMembers, requirements: [], metrics: computeStudioMetrics(sampleMembers, [], null),
    orgData: null, selectedOrgId: 'd1', liveFlowEvents: [], liveFlowEdges: [], defaultGroupName: 'Team',
  });
  const receipt: OrgLiveFlowEvent = {
    task_id: 'receive', from_node_id: 'be1', from_name: 'backend-1', to_node_id: 'fe1', to_name: 'frontend-1',
    status: 'delivered', created_at: '2026-12-15T10:30:00Z', completed_at: null, message_preview: '',
    reply_preview: '', deliverables: [],
  };
  const inspector = buildEmployeeInspectorData({
    selectedMemberId: 'be1', topology, requirements: [], liveFlowEvents: [
      { ...receipt, task_id: 'unrelated', from_node_id: 'other' },
      receipt, { ...receipt, task_id: 'again' },
      { ...receipt, task_id: 'return', status: 'replied', completed_at: '2026-12-15T10:35:00Z' },
    ],
  });
  assert(inspector);
  assert.equal(inspector.records.length, 3);
  assert.deepEqual(studioHandoffPreview(inspector.records).map(({ event, count }) =>
    [event.phase, event.fromLabel, event.toLabel, count]), [
      ['reply', 'Frontend Dev', 'Backend Dev', 1],
      ['seen', 'Backend Dev', 'Frontend Dev', 2],
    ]);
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

test('Studio follows both appearances with readable text, distinct surfaces and semantic colours', () => {
  const rgb = (hex: string) => [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16));
  const lum = (color: string, surface = '#ffffff') => {
    const rgba = color.startsWith('rgba(') ? color.slice(5, -1).split(',').map(Number) : null;
    const channels = rgba ? rgb(surface).map((base, i) => base + (rgba[i] - base) * rgba[3]) : rgb(color);
    const [r, g, b] = channels.map(value => {
      const s = value / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };

  const before = themeMode();
  try {
    for (const mode of ['light', 'dark'] as const) {
      setThemeMode(mode);
      const classic = resolveStudioPalette('classic', mode, 'warm-glow');
      assert.equal(classic, studioPalette('dark'));
      assert.equal(parseStudioChoice('old-setting'), 'follow');
      assert.equal(parseStudioChoice('classic'), 'classic');
      const schemes = THEME_STYLE_IDS.map(style => {
        const match = resolveStudioPalette('follow', mode, style);
        const app = resolvePalette(mode, style);
        assert.equal(match.shellBg, app.bg);
        assert.equal(match.railBg, app.railBg);
        assert.equal(match.workspace.accent, app.accent);
        assert.equal(match.sky?.middle, app.bg);
        assert.deepEqual(resolveStudioPalette(mode, mode === 'dark' ? 'light' : 'dark', style), match);
        assert.equal(themeMode(), mode);
        return match;
      });
      for (const P of [studioPalette(mode), ...schemes]) {
        assert.equal(P.mode, mode);
        for (const bg of [P.shellBg, P.canvasBg, P.panelBg, P.cardBg, P.railBg, P.topbarBg, P.workspace.surface]) {
          // Client sidebars intentionally have a darker paper tint, checked
          // against the exact client value above. Test all text on it below.
          if (!P.sky || bg !== P.railBg) assert(mode === 'light' ? lum(bg) > .85 : lum(bg) < .04, `${mode} ${bg}`);
          for (const fg of [P.text, P.textBright, P.textSecondary, P.workspace.label, P.workspace.secondary]) {
            const [lo, hi] = [lum(fg), lum(bg)].sort((x, y) => x - y);
            assert((hi + .05) / (lo + .05) >= 4.5, `${mode} ${fg} on ${bg}`);
          }
        }
        assert.equal(pickStudioGroupAccent(0, P).stroke, P.cyan);
        for (const [fg, bg] of [
          [P.workspace.accent, P.workspace.activeBg], [P.workspace.attention, P.amberSoft],
          [P.workspace.success, P.emeraldSoft], [P.workspace.accent, P.cyanSoft], [P.rose, P.roseSoft],
          [P.workspace.secondary, P.boardBg],
        ]) {
          for (const surface of [P.cardBg, P.railBg, P.cardHoverBg]) {
            const [lo, hi] = [lum(fg), lum(bg, surface)].sort((a, b) => a - b);
            assert((hi + .05) / (lo + .05) >= 4.5, `${mode} badge ${fg} on ${bg} over ${surface}`);
          }
        }
      }
    }
  } finally {
    setThemeMode(before);
  }
  assert(STUDIO_GROUP_ACCENTS.length >= 6);
  // All surfaces, even those outside the canvas, must respect a local override.
  const studioUiFiles = [
    'StudioScreen.tsx',
    'StudioOverview.tsx',
    'StudioTopologyCanvas.tsx',
    'StudioProjectBoard.tsx',
    'StudioRightHud.tsx',
    'StudioScreenPreviewModal.tsx',
    'StudioPanoramaCanvas.tsx',
    'StudioTeamMap.tsx',
    'StudioOrganization.tsx',
  ];
  for (const name of studioUiFiles) {
    const src = readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
    assert.equal(/\bcolors\.(bg|card|text|border|subtleFill|floatingBg)\b/.test(src), false, `${name} must use the Studio palette`);
    assert(src.includes('useStudioPalette('), `${name} must read the active palette`);
  }
});

test('#6349 live-only UI and #6619 board owners use the existing Studio portrait', () => {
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

  // Show the assignee, not a stack of unrelated collaborators or an unscoped image.
  const boardSrc = readFileSync(new URL('./StudioProjectBoard.tsx', import.meta.url), 'utf8');
  assert(boardSrc.includes('<StudioMiniPortrait member={owner}'));
  assert.equal(boardSrc.includes('AliasAvatar'), false, 'StudioProjectBoard must not render AliasAvatar');
  assert.equal(boardSrc.includes('<Image'), false, 'Use the same image resolver as the map');

  // Preview modal uses DialogFrame + sandboxed iframe + live badge, ZERO historical commit picker
  const modalSrc = readFileSync(new URL('./StudioScreenPreviewModal.tsx', import.meta.url), 'utf8');
  assert(modalSrc.includes('DialogFrame'));
  assert(modalSrc.includes('buildSafeScreenPageUrl'));
  assert(modalSrc.includes('sandbox'));
  assert(modalSrc.includes('studio-preview-live-badge'));
  assert.equal(modalSrc.includes('studio-preview-rev-'), false, 'StudioScreenPreviewModal must not render historical commit picker');
  assert.equal(modalSrc.includes('previewRevisionLabel'), false, 'StudioScreenPreviewModal must not show revision history bar');

  // Right HUD has pure LIVE footer bar, real sandboxed dual-screen iframe, zero fake 78% bar, zero range slider
  const hudSrc = readFileSync(new URL('./StudioRightHud.tsx', import.meta.url), 'utf8');
  assert(hudSrc.includes('studio-hud-pulse-live-bar'));
  assert(hudSrc.includes("'iframe'"), 'StudioRightHud must render real sandboxed iframe preview');
  assert.equal(hudSrc.includes("width: '78%'"), false, 'StudioRightHud must not render fake 78% wireframe placeholder');
  assert.equal(hudSrc.includes("type: 'range'"), false, 'StudioRightHud must not render replay slider');

  // #6349 1:1 spec visual fidelity guard (spec1_mes_dropdown.html / spec2_anet_org.html)
  assert.equal(STUDIO_PALETTE.canvasBg, '#080B12');
  assert.equal(STUDIO_PALETTE.topbarBg, '#0C1019');
  assert.equal(STUDIO_PALETTE.railBg, '#0D111A');
  assert.equal(STUDIO_PALETTE.cardBg, '#111726');
  assert.equal(STUDIO_PALETTE.insetBg, '#0A0F1A');
  assert.equal(STUDIO_PALETTE.arcPillBg, '#0A0F1C');
  const canvasSrc = readFileSync(new URL('./StudioTopologyCanvas.tsx', import.meta.url), 'utf8');
  assert.equal(canvasSrc.includes('<AliasAvatar'), false, 'StudioTopologyCanvas must not render white-background AliasAvatar stickers');
  assert(canvasSrc.includes('LinearGradient'), 'StudioTopologyCanvas must render gradient 270-degree progress arcs');
  const overviewSrc = readFileSync(new URL('./StudioOverview.tsx', import.meta.url), 'utf8');
  assert.equal(overviewSrc.includes('strokeDasharray'), false, 'StudioOverview must not render concentric radial radar circles');
  assert(overviewSrc.includes('LayeredGroupLane'), 'StudioOverview must use left-to-right layered flow lanes');
  const screenSrc = readFileSync(new URL('./StudioScreen.tsx', import.meta.url), 'utf8');
  assert(screenSrc.includes('rainbowProgressGradient'), 'StudioScreen must render rainbow gradient progress bar');
  assert(hudSrc.includes('glassCardStyle'), 'StudioRightHud must render 4 separate #111726 glass cards');

  // Adapter source must have ZERO replay endpoints, default to Hub /api/studio/mes/* with format=json, and App.tsx wires default authenticated adapters
  const modelSrc = readFileSync(new URL('./studio-model.ts', import.meta.url), 'utf8');
  assert.equal(modelSrc.includes('replay-plan'), false, 'studio-model.ts must not call replay-plan');
  assert.equal(modelSrc.includes('mode=replay'), false, 'studio-model.ts must not call mode=replay');
  assert(modelSrc.includes("'/api/studio/mes'"), 'studio-model.ts must default to Hub /api/studio/mes proxy prefix');
  assert(modelSrc.includes("mode: 'live', format: 'json'"), 'studio-model.ts must request finite live JSON events');

  const appSrc = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  assert(appSrc.includes('createDefaultStudioExternalAdapters'), 'App.tsx must wire authenticated live adapters into StudioScreen');
  assert(appSrc.includes('externalAdapters={studioExternalAdapters}'), 'App.tsx must pass externalAdapters to StudioScreen');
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

  // #6805 A slow optional panel must not gate the map or cause a second
  // Hub read. Keep the other panel when its data is already available.
  const cfg = { ...noNetCfg, networkId: 'net_anet' };
  const deps: StudioBaseFetchDeps = {
    fetchAuthMe: async () => null,
    fetchOrg: async () => sampleOrg,
    fetchHubNodes: async () => ({ nodes: liveNodes }),
    fetchScopedStatus: async () => ({ sessions: liveSessions }),
    fetchStatus: async () => ({ sessions: [] }),
    listRequirementsFull: async () => ({ rows: [], capabilities: [], truncated: false }),
    fetchOrgLiveFlow: async () => ({ kind: 'ok', snapshot: {
      window_minutes: 15, events: [], cursor: null, etag: null, source: 'live-flow', edges: [],
    } }),
  };
  for (const slow of ['tasks', 'activity', 'both', 'neither', 'aborted', 'no-org', 'unscoped']) {
    const ctrl = new AbortController();
    let reads = 0;
    let taskReads = 0;
    let feedReads = 0;
    const partial: string[] = [];
    const gate = new Promise<void>(resolve => setTimeout(resolve, 140));
    const complete = await fetchStudioBaseSnapshot(cfg, {
      signal: ctrl.signal,
      onRoster: preview => {
        assert.equal(preview.network, 'net_anet');
        assert.equal(preview.org, sampleOrg);
        assert.equal(preview.nodes, liveNodes);
        assert.equal(preview.sessions, liveSessions);
        partial.push([preview.requirements && 'tasks', preview.activity && 'activity'].filter(Boolean).join(','));
      },
      deps: {
        ...deps,
        fetchOrg: async () => slow === 'no-org' ? null : sampleOrg,
        fetchHubNodes: async c => {
          reads++;
          return { nodes: slow === 'unscoped' && c.networkId ? [] : liveNodes };
        },
        fetchScopedStatus: async () => {
          if (slow === 'aborted') queueMicrotask(() => ctrl.abort());
          return { sessions: slow === 'unscoped' ? [] : liveSessions };
        },
        listRequirementsFull: async c => {
          taskReads++;
          if (slow !== 'neither' && slow !== 'activity') await gate;
          return deps.listRequirementsFull(c);
        },
        fetchOrgLiveFlow: async c => {
          feedReads++;
          if (slow === 'both' || slow === 'activity') await gate;
          return deps.fetchOrgLiveFlow(c);
        },
      },
    });
    assert.deepEqual(partial, slow === 'tasks' ? ['activity'] : slow === 'activity' ? ['tasks'] : slow === 'both' ? [''] : [], slow);
    assert.equal(complete.rosterNetwork, slow === 'unscoped' ? null : cfg.networkId);
    assert.equal(complete.nodes, liveNodes);
    assert.equal(reads, slow === 'unscoped' ? 2 : 1);
    assert.equal(taskReads, reads);
    assert.equal(feedReads, 1);
  }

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
  const seenUrls: string[] = [];
  const seenAuthHeaders: string[] = [];
  const adapters = createDefaultStudioExternalAdapters(
    { serverUrl: 'https://hub.example.com', token: 'tok_live_mes', networkId: 'net_tmai' },
    {
      fetcher: (async (url: any, init?: any) => {
        const u = String(url);
        seenUrls.push(u);
        if (init?.headers?.Authorization) seenAuthHeaders.push(init.headers.Authorization);
        if (u.includes('/api/studio/mes/snapshot')) {
          return new Response(JSON.stringify({
            title: 'MES',
            dev_ledger: { commits: 55, handoffs: 19, artifacts: 40, files: { docs: 10, tests: 14, api: 8 } },
          }), { status: 200 });
        }
        if (u.includes('/api/studio/mes/pages')) {
          return new Response(JSON.stringify({
            pages: [
              { id: 'wip', name: 'WIP 看板', path: '/dashboard.html', revisions: ['c1', 'c2'] },
              { id: 'wo', name: '工单追踪', path: '/workorder.html', revisions: ['c3'] },
            ],
          }), { status: 200 });
        }
        if (u.includes('/api/studio/mes/now')) {
          return new Response(JSON.stringify({
            ts: '2026-12-16T01:40:00Z',
            display: ['wip', 'wo'],
            page_at: {
              wip: '/api/studio/mes/page-at?screen=dashboard.html&ts=2026-12-16T01:40:00Z',
              wo: '/api/studio/mes/page-at?screen=workorder.html&ts=2026-12-16T01:40:00Z',
            },
          }), { status: 200 });
        }
        if (u.includes('/api/studio/mes/events')) {
          return new Response(JSON.stringify({
            ok: true,
            mode: 'live',
            source: 'events',
            events: [{ id: 'le1', type: 'git.push', from: 'be1', to: 'fe1', artifact: '/workorder.html', label: 'Live update', at: '2026-12-16T01:40:00Z' }],
          }), { status: 200 });
        }
        return new Response('', { status: 404 });
      }) as typeof fetch,
    },
  );
  assert.equal(adapters.length, 1);
  assert.equal(adapters[0].matchDepartment({ id: 'd_mes', name: 'MES系统团队', pathLabel: 'TMAI / MES系统团队', isAll: false }), true);
  assert.equal(adapters[0].matchDepartment({ id: 'd_anet', name: '客户端团队', pathLabel: 'ANet / 客户端团队', isAll: false }), false);

  const outcome = await adapters[0].fetchSnapshotWithStatus!(new AbortController().signal, {
    id: 'd_mes',
    name: 'MES系统团队',
    pathLabel: 'TMAI / MES系统团队',
  });
  assert.equal(outcome.kind, 'ok');
  if (outcome.kind === 'ok') {
    const snap = outcome.snapshot;
    assert.equal(snap.baseUrl, 'https://hub.example.com');
    assert.equal(snap.testFileCount, 14);
    assert.equal(snap.testsPassedConfirmed, false);
    assert.deepEqual(formatHonestTestSummary(snap), { kind: 'files_only', count: 14 });
    const dual = selectLiveDualScreens(snap.pages ?? [], snap);
    assert.equal(dual.length, 2);
    assert.notEqual(dual[0].id, dual[1].id);
    assert(buildSafeScreenPageUrl(snap.baseUrl, dual[0])?.includes('/api/studio/mes/page-at?screen=dashboard.html'));
    assert(buildSafeScreenPageUrl(snap.baseUrl, dual[1])?.includes('/api/studio/mes/page-at?screen=workorder.html'));
  }

  // Strictly ZERO replay requests and 100% authenticated Bearer header
  assert(seenUrls.every(u => !u.includes('replay-plan') && !u.includes('mode=replay')), 'zero replay requests allowed');
  assert(seenUrls.some(u => u.includes('/api/studio/mes/now')), 'must fetch live /api/studio/mes/now');
  assert(seenUrls.some(u => u.includes('/api/studio/mes/events') && u.includes('mode=live') && u.includes('format=json')), 'must fetch finite live /api/studio/mes/events?mode=live&format=json');
  assert(seenAuthHeaders.length >= 4 && seenAuthHeaders.every(h => h === 'Bearer tok_live_mes'));

  // 401/403 returns explicit unauthorized outcome (never silently faked)
  const unauthAdapter = createHttpStudioAdapter({
    id: 'mes-403',
    baseUrl: 'https://hub.example.com',
    token: 'bad_tok',
    fetcher: (async () => new Response('forbidden', { status: 403 })) as typeof fetch,
  });
  const unauthOutcome = await unauthAdapter.fetchSnapshotWithStatus!(new AbortController().signal);
  assert.deepEqual(unauthOutcome, { kind: 'unauthorized', status: 403 });
  for (const status of [403, 503]) {
    const adapter = createHttpStudioAdapter({
      id: 'pages-error', baseUrl: 'https://hub.example.com', networkId: 'original',
      fetcher: (async (url: string) => {
        const target = new URL(url);
        assert.equal(target.searchParams.get('network_id'), 'recovered');
        return Response.json({}, { status: target.pathname.endsWith('/pages') ? status : 200 });
      }) as typeof fetch,
    });
    const result = await adapter.fetchSnapshotWithStatus!(new AbortController().signal, {
      id: 'team', name: 'MES', pathLabel: 'MES', networkId: 'recovered',
    });
    assert.equal(result.kind, status === 403 ? 'unauthorized' : 'offline');
  }


  // Dashboard catalog, server wall clock, and an event stream that never ends.
  let body!: ReadableStreamDefaultController<Uint8Array>;
  const send = (s: string) => body.enqueue(new TextEncoder().encode(s));
  let closed = 0;
  let pageStatus = 200;
  let pageHash = 'b'.repeat(8);
  const controller = new AbortController();
  const scope = { id: 'production', name: 'MES', pathLabel: 'Manufacturing / MES', networkId: 'recovered' };
  const catalog = createHttpStudioAdapter({
    id: 'catalog', baseUrl: 'https://hub.example.com', token: 'test-only',
    fetcher: (async (url: string, init: any) => {
      const u = new URL(url);
      assert.equal(u.origin, 'https://hub.example.com');
      assert.equal(u.searchParams.get('network_id'), scope.networkId);
      assert.equal(u.searchParams.get('department_id'), scope.id);
      assert.equal(init.headers.Authorization, 'Bearer test-only');
      if (u.pathname.endsWith('/snapshot')) return Response.json({
        hub_ok: true, groups: [],
        nodes: [{ alias: 'test-agent', state: 'offline', status: 'online' }],
        dev_ledger: {
          commits: 20, merges: 3, files: { total: 16 }, top_authors: [{ who: 'test-agent', commits: 14 }],
          hourly: [{ hour: '2026-12-16 09', commits: 7 }],
        },
        events: [{ id: 9, event_type: 'task.dispatch', title: 'Assigned' }],
      });
      if (u.pathname.endsWith('/now')) return Response.json({ display: '2026-12-16 09:30' });
      if (u.pathname.endsWith('/pages')) return Response.json({ screens: [
        { screen: 'stock.html', url: 'https://other.invalid', revisions: [
          { commit: 'f'.repeat(40), ts: '2026-12-16 09:31' },
          { commit: 'b'.repeat(40), ts: '2026-12-16T01:29:00Z' },
          { commit: 'a'.repeat(40), ts: '2026-12-16 09:12' },
        ] },
        { screen: 'line.html', revisions: [{ commit: 'c'.repeat(40), ts: '2026-12-16 09:25' }] },
        { screen: 'line.html', revisions: [{ commit: 'd'.repeat(40), ts: '2026-12-16 09:00' }] },
        { screen: 'invalid.html', revisions: [{ commit: '..', ts: '2026-12-16 09:25' }] },
      ] });
      if (u.pathname.endsWith('/page-at')) {
        assert.equal(u.searchParams.get('ts'), '2026-12-16 09:30');
        assert.equal(u.searchParams.get('screen'), 'stock.html');
        assert.equal(init.redirect, 'error');
        return new Response('<h1>Current page</h1>', { status: pageStatus, headers: {
          'Content-Type': 'text/html; charset=utf-8', 'X-Page-Commit': pageHash,
        } });
      }
      assert.equal(u.pathname, '/api/studio/mes/events');
      assert.equal(u.searchParams.get('format'), 'json');
      assert.equal(init.bypassPool, true);
      assert.equal(u.searchParams.get('mode'), 'live');
      return new Response(new ReadableStream<Uint8Array>({
        start(stream) {
          body = stream;
          send(': connected\r\n\r\nevent: ping\ndata: {}\n\ndata: invalid\n\n');
          send('event: task.deliver\r\nid: 10\r\ndata: {"from_node":"test-agent",\r\n');
          send('data: "summary":"已交付","artifact":{"screen":"stock"}}\r\n\r');
          send('\n');
        },
        cancel() { closed++; },
      }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
    }) as typeof fetch,
  });
  const updates: string[] = [];
  const first = await catalog.fetchSnapshotWithStatus!(controller.signal, scope, batch => {
    updates.push(...batch.map(e => e.type));
  });
  assert.equal(first.kind, 'ok');
  if (first.kind === 'ok') {
    const { pages: active, members, hourlyPulse, events } = first.snapshot;
    assert.deepEqual(active?.map(p => p.id), ['stock.html', 'line.html']);
    assert.equal(active?.[0].latestCommit, 'b'.repeat(40));
    assert.equal(active?.[1].latestCommit, 'c'.repeat(40));
    assert.equal(members?.[0].status, 'offline');
    assert.equal(first.snapshot.hasTeamFeed, true);
    assert.equal(first.snapshot.totalMerges, 3);
    assert.equal(first.snapshot.totalFiles, 16);
    assert.equal(first.snapshot.pulseUnit, 'commits');
    assert.equal(members?.[0].commits, 14);
    assert.equal(hourlyPulse?.[0]?.count, 7);
    assert.equal(hourlyPulse?.[0]?.hour, '09');
    assert.deepEqual(events?.map(e => e.id), ['9', '10']);
    assert.equal(events?.[1]?.artifact, 'stock');
    assert.equal(events?.[1]?.label, '已交付');
    assert.equal(events?.[1]?.type, 'task.deliver');
    const load = active?.[0].loadDocument;
    assert(load);
    const frame = await load(controller.signal);
    assert.equal(frame.kind, 'ok');
    if (frame.kind === 'ok') assert(frame.html.startsWith('<meta http-equiv="Content-Security-Policy"'));
    pageHash = 'a'.repeat(8);
    assert.equal((await load(controller.signal)).kind, 'unavailable');
    pageStatus = 403;
    assert.equal((await load(controller.signal)).kind, 'unauthorized');
  }
  send('data: {"event_type":"task.progress"}\n\ndata: {"type":"page.changed"}\n\n');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(updates, ['task.progress', 'page.changed']);
  controller.abort();
  assert.equal(closed, 1);
  const once = await catalog.fetchSnapshot(new AbortController().signal, scope);
  assert.equal(once?.events?.length, 2);
  assert.equal(closed, 2);

  passed += 1;
  console.log('PASS #6349 P0/P1-1 authenticated pure-LIVE MES adapter (0 replay requests, /now dual screens, 403 unauthorized)');

  // 11. #6349 P0-2 Shuffle-invariant corridor artifact binding (zero cross-person mismatch + neutral screen fallback)
  {
    const nodes = [
      { nodeId: 'n_cmd', alias: '通信鸽', displayName: '通信鸽' },
      { nodeId: 'n_p2', alias: '通信鸽2号', displayName: '通信鸽2号' },
      { nodeId: 'n_p3', alias: '通信鸽3号', displayName: '通信鸽3号' },
    ] as any[];
    const links = [
      { id: 'link-n_cmd->n_p3', fromNodeId: 'n_cmd', toNodeId: 'n_p3', label: '下发作战台 1:1 视觉精修与实渲核验', dashed: false },
      { id: 'link-n_cmd->n_p2', fromNodeId: 'n_cmd', toNodeId: 'n_p2', label: '合入 Hub 受信代理 /api/studio/mes/*', dashed: false },
    ] as any[];
    const events: OrgLiveFlowEvent[] = [
      {
        task_id: 'ev1', from_node_id: 'n_cmd', to_node_id: 'n_p3', from_name: '通信鸽', to_name: '通信鸽3号',
        status: 'working', created_at: '2026-12-16T07:00:00Z', completed_at: null,
        message_preview: '下发作战台 1:1 视觉精修与实渲核验', reply_preview: '',
        deliverables: [{ kind: 'pr', label: '#2138' }],
      },
      {
        task_id: 'ev2', from_node_id: 'n_cmd', to_node_id: 'n_p2', from_name: '通信鸽', to_name: '通信鸽2号',
        status: 'working', created_at: '2026-12-16T06:55:00Z', completed_at: null,
        message_preview: '合入 Hub 受信代理 /api/studio/mes/*', reply_preview: '',
        deliverables: [{ kind: 'pr', label: '#4338' }],
      },
    ];
    const reqs: StudioRequirementItem[] = [
      { id: 'r1', seq: 6349, title: '作战台 1:1 暗黑视觉还原与流光曲线', column: 'doing', priority: 'high', progressPct: 90, ownerLabel: '通信鸽3号', ownerNodeId: 'n_p3', departmentId: 'd_cli' },
      { id: 'r2', seq: 6355, title: 'Hub 受信只读代理 /api/studio/mes/*', column: 'done', priority: 'high', progressPct: 100, ownerLabel: '通信鸽2号', ownerNodeId: 'n_p2', departmentId: 'd_be' },
    ];

    const normal = resolveStudioCorridorArtifacts({ links, allNodes: nodes, liveFlowEvents: events, requirements: reqs });
    const shuffled = resolveStudioCorridorArtifacts({
      links: [...links].reverse(),
      allNodes: nodes,
      liveFlowEvents: [...events].reverse(),
      requirements: [...reqs].reverse(),
    });
    assert.deepEqual(shuffled, normal, 'shuffling links/events/requirements must produce identical corridor binding');
    assert.equal(normal.toastLinkId, 'link-n_cmd->n_p3');
    assert.equal(normal.previewLinkId, 'link-n_cmd->n_p2');
    assert.equal(normal.previewArtifact?.fromName, '通信鸽');
    assert.equal(normal.previewArtifact?.toName, '通信鸽2号');
    assert.equal(normal.previewArtifact?.badge, '#4338');
    assert.equal(normal.previewArtifact?.title, 'Hub 受信只读代理 /api/studio/mes/*');
    assert.equal(normal.previewArtifact?.subtitle, '合入 Hub 受信代理 /api/studio/mes/*');

    // External dual-screen strict proof:
    //   1. Two screens both containing generic "大屏" + events=[] -> ZERO misattribution (neutral)
    //   2. Reversed screen order -> ZERO misattribution (neutral)
    //   3. Exact screen ref with STALE commit SHA -> ZERO misattribution (neutral)
    //   4. Exact screen ref with CURRENT commit SHA (normal & reversed page order) -> exact verified attribution!
    const dualSameWord: StudioExternalPageRef[] = [
      { id: 'a.html', name: '设备大屏', path: 'a.html', latestCommit: 'aaaaaaa111', liveUrl: '/api/studio/mes/page-at?screen=a.html' },
      { id: 'b.html', name: '质检大屏', path: 'b.html', latestCommit: 'ccccccc333', liveUrl: '/api/studio/mes/page-at?screen=b.html' },
    ];
    const genericLink = [
      { id: 'link-a->b', fromNodeId: 'n_cmd', toNodeId: 'n_p3', label: '修改大屏文案', dashed: false },
    ] as any[];
    for (const orderedPages of [dualSameWord, [...dualSameWord].reverse()]) {
      const noEventRes = resolveStudioCorridorArtifacts({
        links: genericLink, allNodes: nodes, liveFlowEvents: [], requirements: [],
        externalSnapshot: { sourceId: 'mes', title: 'MES', baseUrl: 'https://hub.example.com', pages: orderedPages, events: [] },
        externalStatus: 'ready',
      });
      assert.equal(noEventRes.previewLinkId, null, 'generic keyword with no event must NOT attribute handoff');
      assert.equal(noEventRes.previewArtifact?.fromName, undefined);
      assert.equal(noEventRes.previewArtifact?.toName, undefined);
      assert.equal(noEventRes.previewArtifact?.badge, 'LIVE');

      // Stale commit SHA on exact screen ref -> still neutral (0 misattribution!)
      const staleShaRes = resolveStudioCorridorArtifacts({
        links: genericLink, allNodes: nodes, liveFlowEvents: [], requirements: [],
        externalSnapshot: {
          sourceId: 'mes', title: 'MES', baseUrl: 'https://hub.example.com', pages: orderedPages,
          events: [{ id: 'e_old', type: 'git.push', from: 'n_cmd', to: 'n_p3', artifact: 'a.html', commit: 'bbbbbbb', label: '更新设备大屏', at: '2026-12-16T07:00:00Z' }],
        },
        externalStatus: 'ready',
      });
      assert.equal(staleShaRes.previewLinkId, null, 'stale commit SHA must NOT attribute handoff to current screen');
      assert.equal(staleShaRes.previewArtifact?.fromName, undefined);
      assert.equal(staleShaRes.previewArtifact?.toName, undefined);

      // Exact unambiguous screen ref + matching CURRENT commit SHA -> exact verified attribution regardless of page order!
      const verifiedRes = resolveStudioCorridorArtifacts({
        links: genericLink, allNodes: nodes, liveFlowEvents: [], requirements: [],
        externalSnapshot: {
          sourceId: 'mes', title: 'MES', baseUrl: 'https://hub.example.com', pages: orderedPages,
          events: [{ id: 'e_cur', type: 'git.push', from: 'n_cmd', to: 'n_p3', artifact: 'b.html', commit: 'ccccccc', label: '合入质检大屏指标', at: '2026-12-16T07:10:00Z' }],
        },
        externalStatus: 'ready',
      });
      assert.equal(verifiedRes.previewLinkId, 'link-a->b');
      assert.equal(verifiedRes.previewArtifact?.pageId, 'b.html');
      assert.equal(verifiedRes.previewArtifact?.fromName, '通信鸽');
      assert.equal(verifiedRes.previewArtifact?.toName, '通信鸽3号');
      assert.equal(verifiedRes.previewArtifact?.badge, 'ccccccc');
      assert.equal(verifiedRes.previewArtifact?.subtitle, '合入质检大屏指标');
    }

    // Ambiguous event mentioning BOTH screens -> neutral (0 misattribution)
    const ambigRes = resolveStudioCorridorArtifacts({
      links: genericLink, allNodes: nodes, liveFlowEvents: [], requirements: [],
      externalSnapshot: {
        sourceId: 'mes', title: 'MES', baseUrl: 'https://hub.example.com', pages: dualSameWord,
        events: [{ id: 'e_both', type: 'git.push', from: 'n_cmd', to: 'n_p3', artifact: 'a.html b.html', commit: 'aaaaaaa', label: '同步两屏', at: '2026-12-16T07:15:00Z' }],
      },
      externalStatus: 'ready',
    });
    assert.equal(ambigRes.previewLinkId, null);
    assert.equal(ambigRes.previewArtifact?.fromName, undefined);

    passed += 1;
    console.log('PASS #6349 P0-2 strict screen/commit matching, shuffle-invariance & neutral fallback');
  }
})();

console.log(`${passed} studio HUD, dark tactical & resilient data tests passed`);
