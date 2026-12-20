// #6413 (parent #6412, design #6410) — Unit tests for the 500+ node concentric-ring
// Studio Panorama layout & interaction model.
import assert from 'node:assert/strict';
import { setLanguagePreference, t } from './i18n';
import './i18n-studio';
import type { OrgLiveFlowEdge, OrgLiveFlowEvent } from './org-live-flow';
import type { OrgData } from './org-model';
import type { StudioMember } from './studio-model';
import {
  PANORAMA_MAX_FLOW_ARCS,
  PANORAMA_RING_COUNT,
  PANORAMA_UNGROUPED_ID,
  allocateSeatsAcrossRings,
  buildStudioPanoramaLayout,
  classifyPanoramaStatus,
  computePanoramaFocus,
} from './studio-panorama-model';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
};

function make507Fixture(): { members: StudioMember[]; orgData: OrgData; events: OrgLiveFlowEvent[]; edges: OrgLiveFlowEdge[] } {
  const orgData: OrgData = {
    departments: [
      { id: 'dept-tmai', name: 'TMAI', parent_id: null, leader_user_id: 'u1', sort: 1, member_count: 215 },
      { id: 'dept-tmai-sub', name: 'TMAI-QA', parent_id: 'dept-tmai', leader_user_id: 'u4', sort: 2, member_count: 15 },
      { id: 'dept-other', name: '其他', parent_id: null, leader_user_id: 'u3', sort: 3, member_count: 46 },
      { id: 'dept-anet', name: 'ANet', parent_id: null, leader_user_id: 'u2', sort: 4, member_count: 36 },
      { id: 'dept-special', name: '特殊通道', parent_id: null, leader_user_id: null, sort: 5, member_count: 1 },
    ],
    members: [
      { user_id: 'u1', department_id: 'dept-tmai' },
      { user_id: 'u2', department_id: 'dept-anet' },
      { user_id: 'u3', department_id: 'dept-other' },
      { user_id: 'u4', department_id: 'dept-tmai' },
      { user_id: 'u5', department_id: 'dept-anet' },
      { user_id: 'u6', department_id: null },
      { user_id: 'u7', department_id: 'dept-other' },
    ],
  };

  const specs: Array<{ deptId: string | null; count: number; prefix: string }> = [
    { deptId: 'dept-tmai', count: 200, prefix: 'tmai' },
    { deptId: 'dept-tmai-sub', count: 15, prefix: 'tmai-qa' },
    { deptId: 'dept-other', count: 46, prefix: 'other' },
    { deptId: 'dept-anet', count: 36, prefix: 'anet' },
    { deptId: 'dept-special', count: 1, prefix: 'special' },
    { deptId: null, count: 209, prefix: 'free' },
  ];

  const members: StudioMember[] = [];
  let seq = 1;
  for (const s of specs) {
    for (let i = 0; i < s.count; i++) {
      const id = `n_${String(seq).padStart(4, '0')}`;
      const mod = seq % 23;
      const isFault = mod === 0;
      const isWorking = !isFault && seq % 7 === 0;
      const isIdle = !isFault && !isWorking && seq % 13 === 0;
      const isOffline = !isFault && !isWorking && !isIdle && seq % 11 === 0;
      members.push({
        nodeId: id,
        alias: `${s.prefix}-${String(i + 1).padStart(3, '0')}`,
        displayName: `${s.prefix.toUpperCase()} Agent ${i + 1}`,
        status: isFault || isOffline ? 'offline' : isWorking ? 'working' : isIdle ? 'idle' : 'online',
        departmentId: s.deptId,
        runtime: 'codex',
        model: 'gpt-5',
        progressPct: isWorking ? 75 : 100,
        code: `AG-${seq}`,
        faultReason: isFault ? 'heartbeat_timeout' : null,
      });
      seq += 1;
    }
  }
  assert.equal(members.length, 507);

  const events: OrgLiveFlowEvent[] = [
    {
      task_id: 't1',
      from_name: members[10].alias,
      from_node_id: members[10].nodeId,
      to_name: members[270].alias,
      to_node_id: members[270].nodeId,
      status: 'running',
      created_at: '2026-12-18T03:30:00Z',
      completed_at: null,
      message_preview: 'sync design',
      reply_preview: '',
      deliverables: [],
    },
    {
      task_id: 't2',
      from_name: members[265].alias,
      from_node_id: members[265].nodeId,
      to_name: members[45].alias,
      to_node_id: members[45].nodeId,
      status: 'replied',
      created_at: '2026-12-18T03:31:00Z',
      completed_at: '2026-12-18T03:32:00Z',
      message_preview: 'deliver PR',
      reply_preview: 'done',
      deliverables: [{ kind: 'pr', label: '#2167' }],
    },
    {
      task_id: 't3',
      from_name: members[220].alias,
      from_node_id: members[220].nodeId,
      to_name: members[350].alias,
      to_node_id: members[350].nodeId,
      status: 'running',
      created_at: '2026-12-18T03:33:00Z',
      completed_at: null,
      message_preview: 'check logs',
      reply_preview: '',
      deliverables: [],
    },
    {
      task_id: 't4',
      from_name: members[100].alias,
      from_node_id: members[100].nodeId,
      to_name: members[420].alias,
      to_node_id: members[420].nodeId,
      status: 'running',
      created_at: '2026-12-18T03:34:00Z',
      completed_at: null,
      message_preview: 'extra 4th flow should be capped',
      reply_preview: '',
      deliverables: [],
    },
    {
      task_id: 't5',
      from_name: 'ghost-node',
      from_node_id: 'n_missing',
      to_name: members[0].alias,
      to_node_id: members[0].nodeId,
      status: 'running',
      created_at: '2026-12-18T03:35:00Z',
      completed_at: null,
      message_preview: 'invisible sender',
      reply_preview: '',
      deliverables: [],
    },
  ];
  const edges: OrgLiveFlowEdge[] = [
    {
      from_name: members[5].alias,
      to_name: members[400].alias,
      count: 4,
      replied_count: 2,
      deliverable_count: 0,
      latest_task_id: 'e1',
      latest_at: '2026-12-18T03:36:00Z',
      latest_preview: 'edge fallback',
      latest_status: 'replied',
    },
  ];

  return { members, orgData, events, edges };
}

test('507 nodes allocate across 5 concentric rings as 88/95/101/108/115 with clear spacing at 740x461 and 1440x900', () => {
  const { members, orgData, events, edges } = make507Fixture();
  const compact = buildStudioPanoramaLayout({ members, orgData, liveFlowEvents: events, liveFlowEdges: edges, width: 740, height: 461 });
  const desktop = buildStudioPanoramaLayout({ members, orgData, liveFlowEvents: events, liveFlowEdges: edges, width: 1440, height: 900 });

  assert.equal(compact.rings.length, PANORAMA_RING_COUNT);
  assert.equal(compact.stars.length, 507);
  assert.equal(desktop.stars.length, 507);

  const byRing = [0, 0, 0, 0, 0];
  for (const s of compact.stars) byRing[s.ringIndex] += 1;
  assert.deepEqual(byRing, [88, 95, 101, 108, 115]);

  // Every star sits inside viewport with zero sticking at 740x461 (#6410 baseline: >=9px center, >=3.5px edge gap)
  assert(compact.minCenterDist >= 9.0, `Expected compact minCenterDist >= 9.0, got ${compact.minCenterDist.toFixed(2)}`);
  assert(compact.minEdgeGap >= 3.5, `Expected compact minEdgeGap >= 3.5, got ${compact.minEdgeGap.toFixed(2)}`);
  assert(desktop.minCenterDist >= 17.0, `Expected desktop minCenterDist >= 17.0, got ${desktop.minCenterDist.toFixed(2)}`);
  assert(desktop.minEdgeGap >= 8.0, `Expected desktop minEdgeGap >= 8.0, got ${desktop.minEdgeGap.toFixed(2)}`);

  for (const s of compact.stars) {
    assert(Number.isFinite(s.x) && Number.isFinite(s.y));
    assert(s.x > 0 && s.x < 740 && s.y > 0 && s.y < 461, `Star ${s.nodeId} out of 740x461 bounds: (${s.x}, ${s.y})`);
  }
  assert.equal(compact.people.length, 7);
});

test('star coordinates are strictly deterministic and never jump when node statuses or input order change', () => {
  const { members, orgData } = make507Fixture();
  const base = buildStudioPanoramaLayout({ members, orgData, width: 1280, height: 800 });

  // Mutate statuses & reverse input order
  const mutated = [...members].reverse().map((m, idx) => ({
    ...m,
    status: idx % 2 === 0 ? ('working' as const) : ('offline' as const),
    faultReason: idx % 5 === 0 ? 'timeout' : null,
  }));
  const next = buildStudioPanoramaLayout({ members: mutated, orgData, width: 1280, height: 800 });

  const baseMap = new Map(base.stars.map(s => [s.nodeId, s]));
  for (const s of next.stars) {
    const prev = baseMap.get(s.nodeId)!;
    assert.ok(prev);
    assert.equal(s.ringIndex, prev.ringIndex);
    assert.equal(s.seatIndex, prev.seatIndex);
    assert.equal(s.x, prev.x);
    assert.equal(s.y, prev.y);
  }
  assert.notEqual(next.stats.working, base.stats.working);
});

test('team discs apply clear visual hierarchy, de-emphasize ungrouped, demote 1-person micro groups, and avoid overlaps', () => {
  const { members, orgData } = make507Fixture();
  const layout = buildStudioPanoramaLayout({ members, orgData, width: 1440, height: 900 });

  const byId = new Map(layout.teams.map(tm => [tm.id, tm]));
  const tmai = byId.get('dept-tmai')!;
  const other = byId.get('dept-other')!;
  const anet = byId.get('dept-anet')!;
  const ungrouped = byId.get(PANORAMA_UNGROUPED_ID)!;
  const special = byId.get('dept-special')!;

  assert.equal(tmai.count, 215); // rolls up child dept-tmai-sub (15) into top-level TMAI (200+15)
  assert.equal(tmai.tier, 'primary');
  assert.equal(other.tier, 'primary');
  assert.equal(anet.tier, 'primary');
  assert.equal(ungrouped.tier, 'ungrouped');
  assert.equal(special.tier, 'micro');

  // Visual subordination of ungrouped despite having 209 nodes
  assert.equal(tmai.dashed, false);
  assert.equal(ungrouped.dashed, true);
  assert(tmai.rx > anet.rx, 'Largest primary team TMAI must be larger than ANet');
  assert(anet.rx > ungrouped.rx, 'Primary business team ANet must be larger than subdued ungrouped');
  assert(ungrouped.strokeOpacity < anet.strokeOpacity, 'Ungrouped stroke must be subtler than business teams');
  assert(ungrouped.fillOpacity < anet.fillOpacity, 'Ungrouped fill must be subtler than business teams');
  assert(special.rx < ungrouped.rx, '1-person micro group must be more compact than ungrouped');

  // Verify zero pairwise overlap between any two team discs
  for (let i = 0; i < layout.teams.length; i++) {
    for (let j = i + 1; j < layout.teams.length; j++) {
      const a = layout.teams[i];
      const b = layout.teams[j];
      const nd = Math.hypot((b.x - a.x) / (a.rx + b.rx), (b.y - a.y) / (a.ry + b.ry));
      assert(nd >= 0.95, `Team discs ${a.name} and ${b.name} overlap (nd=${nd.toFixed(2)})`);
    }
  }
});

test('live flow arcs cap at PANORAMA_MAX_FLOW_ARCS (3), classify delivery vs dispatch, and ignore invisible nodes', () => {
  const { members, orgData, events, edges } = make507Fixture();
  const layout = buildStudioPanoramaLayout({ members, orgData, liveFlowEvents: events, liveFlowEdges: edges, width: 1280, height: 800 });

  assert.equal(layout.flows.length, PANORAMA_MAX_FLOW_ARCS);
  assert(layout.flows.some(f => f.kind === 'delivery'), 'Expected golden delivery arc');
  assert(layout.flows.some(f => f.kind === 'dispatch'), 'Expected cyan dispatch arc');
  assert(layout.flows.every(f => f.fromNodeId !== 'n_missing' && f.toNodeId !== 'n_missing'));
});

test('hover team linkage, status filter (all/working/fault), and search highlight work accurately', () => {
  const { members, orgData } = make507Fixture();
  const layout = buildStudioPanoramaLayout({ members, orgData, width: 1280, height: 800 });

  // Default: inactive
  const idleFocus = computePanoramaFocus(layout, { hoveredTeamId: null, statusFilter: 'all', searchQuery: '' });
  assert.equal(idleFocus.active, false);
  assert.equal(idleFocus.matchedCount, 507);

  // Hover TMAI -> highlights all 215 TMAI stars
  const hoverTmai = computePanoramaFocus(layout, { hoveredTeamId: 'dept-tmai', statusFilter: 'all', searchQuery: '' });
  assert.equal(hoverTmai.active, true);
  assert.equal(hoverTmai.highlightedNodeIds.size, 215);
  assert(hoverTmai.highlightedTeamIds.has('dept-tmai'));

  // Status filter: working vs fault (fault distinguishes faultReason from plain offline)
  const workingFocus = computePanoramaFocus(layout, { hoveredTeamId: null, statusFilter: 'working', searchQuery: '' });
  assert.equal(workingFocus.matchedCount, layout.stats.working);
  assert(workingFocus.matchedCount > 0);
  const faultFocus = computePanoramaFocus(layout, { hoveredTeamId: null, statusFilter: 'fault', searchQuery: '' });
  assert.equal(faultFocus.matchedCount, layout.stats.fault);
  assert(faultFocus.matchedCount > 0 && layout.stats.offline > 0);
  assert.equal(classifyPanoramaStatus({ status: 'offline', faultReason: 'crash' }), 'fault');
  assert.equal(classifyPanoramaStatus({ status: 'offline', faultReason: null }), 'offline');

  // Search query: locates specific nodes & emits micro callouts (<= 6)
  const searchHit = computePanoramaFocus(layout, { hoveredTeamId: null, statusFilter: 'all', searchQuery: 'anet-001' });
  assert.equal(searchHit.active, true);
  assert.equal(searchHit.matchedCount, 1);
  assert.equal(searchHit.calloutNodeIds.length, 1);

  // Search miss
  const searchMiss = computePanoramaFocus(layout, { hoveredTeamId: null, statusFilter: 'all', searchQuery: 'nonexistent-xyz' });
  assert.equal(searchMiss.active, true);
  assert.equal(searchMiss.matchedCount, 0);
  assert.equal(searchMiss.calloutNodeIds.length, 0);
});

test('handles empty, tiny, large (620) member counts and bilingual studio panorama i18n keys', () => {
  const empty = buildStudioPanoramaLayout({ members: [], width: 1280, height: 800 });
  assert.equal(empty.stars.length, 0);
  assert.equal(empty.teams.length, 0);
  assert.equal(empty.flows.length, 0);

  assert.deepEqual(allocateSeatsAcrossRings(0, [1, 2, 3]), [0, 0, 0]);
  assert.equal(allocateSeatsAcrossRings(620, [1, 1.08, 1.16, 1.24, 1.32]).reduce((a, b) => a + b, 0), 620);

  const single = buildStudioPanoramaLayout({
    members: [{ nodeId: 'n1', alias: 'solo', displayName: 'Solo', status: 'online', departmentId: null, runtime: null, model: null, progressPct: 100 }],
    width: 740,
    height: 461,
  });
  assert.equal(single.stars.length, 1);
  assert.equal(single.teams.length, 1);
  assert.equal(single.teams[0].tier, 'ungrouped');

  setLanguagePreference('zh');
  assert.equal(t('studio.panoramaUngrouped'), '未分组');
  assert.equal(t('studio.panoramaFilterWorking'), '工作中');
  assert.equal(t('studio.panoramaFilterFault'), '异常');
  assert.equal(t('studio.panoramaHubSubtitle', { count: 507 }), 'ANet · 507 位数字员工');

  setLanguagePreference('en');
  assert.equal(t('studio.panoramaUngrouped'), 'Ungrouped');
  assert.equal(t('studio.panoramaFilterWorking'), 'Working');
  assert.equal(t('studio.panoramaFilterFault'), 'Fault');
  assert.equal(t('studio.panoramaHubSubtitle', { count: 507 }), 'ANet · 507 digital employees');
  setLanguagePreference('zh');
});

console.log(`ALL ${passed} studio-panorama-model tests passed`);
