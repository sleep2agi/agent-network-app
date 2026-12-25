// #6330 (parent #6289) — Unit tests for Studio PR 2 topology canvas model:
// 270° open-bottom arc geometry, dynamic progress stages, multi-org + MES 8-group 21-node
// zero-overlap layout, weighted Sankey links, legion-v3 4-action coupling, honest fault-gray
// degradation, and click-avatar highlight/dimming.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { OrgLiveFlowEvent } from './org-live-flow';
import type { OrgData } from './org-model';
import { cubicsIntersectInterior, isStrictMidpointHorizontalSCurve, makeStudioRouter, type SingleSpanCubic } from './studio-routing';
import { studioStage } from './studio-stage';
import { studioLaneTitle, studioLayout, studioOverview, studioBoardPage, studioBoardShelf, studioTeamBoard } from './studio-layout';
import {
  type StudioCanvasNode,
  STUDIO_DIM_OPACITY,
  buildNodeObstacleBox,
  buildStudioTopology,
  computeEffectiveFontSize,
  computeFitScale,
  computeOpenArc270,
  computeSankeyPath,
  computeStudioHighlight,
  computeStudioProgressStages,
  countCurveObstacleCollisions,
  type StudioObstacleBox,
} from './studio-canvas-model';
import {
  computeStudioMetrics,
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

function boxesOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

test('computeOpenArc270 computes exact 270-degree open-bottom arc with rotate(135) and non-overlapping pill gap', () => {
  const g0 = computeOpenArc270(64, 4, 0);
  const g50 = computeOpenArc270(64, 4, 50);
  const g100 = computeOpenArc270(64, 4, 100);
  const gClamp = computeOpenArc270(64, 4, 140);

  assert.equal(g50.rotationDeg, 135);
  assert.equal(g50.center, 32);
  assert.equal(g50.radius, 30);
  assert(Math.abs(g50.arcLength - 0.75 * g50.circumference) < 1e-6);
  assert(Math.abs(g50.gapLength - 0.25 * g50.circumference) < 1e-6);
  assert.equal(g0.progressLength, 0);
  assert(Math.abs(g50.progressLength - 0.5 * g50.arcLength) < 1e-6);
  assert(Math.abs(g100.progressLength - g100.arcLength) < 1e-6);
  assert.equal(gClamp.progressPct, 100);
  assert(g50.innerAvatarSize < g50.size - g50.strokeWidth * 2);
  assert(g50.pillTop > g50.center + g50.innerAvatarSize / 2 - 6);
});

test('computeStudioProgressStages derives stages dynamically from live requirements or external snapshot with zero hardcoded counts', () => {
  const members: StudioMember[] = [
    { nodeId: 'n1', alias: 'dev-a', displayName: 'Dev A', status: 'working', departmentId: 'd1', runtime: null, model: null, progressPct: 70 },
    { nodeId: 'n2', alias: 'dev-b', displayName: 'Dev B', status: 'online', departmentId: 'd1', runtime: null, model: null, progressPct: 100 },
  ];
  const reqs: StudioRequirementItem[] = [
    { id: 'r1', title: 'Task 1', column: 'done', priority: 'high', progressPct: 100, ownerLabel: 'dev-b', departmentId: 'd1' },
    { id: 'r2', title: 'Task 2', column: 'doing', priority: 'high', progressPct: 50, ownerLabel: 'dev-a', departmentId: 'd1' },
    { id: 'r3', title: 'Task 3', column: 'todo', priority: 'normal', progressPct: 10, ownerLabel: 'dev-a', departmentId: 'd1' },
  ];
  const stages = computeStudioProgressStages({
    members,
    requirements: reqs,
    liveFlowEvents: [],
    externalSnapshot: null,
  });
  assert.equal(stages.length, 4);
  assert.equal(stages[0]?.status, 'done');
  assert.equal(stages[0]?.countText, '2/2');
  assert.equal(stages[1]?.status, 'active');
  assert.equal(stages[1]?.countText, '1');
  assert.equal(stages[2]?.status, 'pending');
  assert.equal(stages[2]?.countText, '0');
  assert.equal(stages[3]?.status, 'active');
  assert.equal(stages[3]?.countText, '1/3');

  const extSnap: StudioExternalSnapshot = {
    source: 'external',
    adapterId: 'mes',
    stages: [
      { id: 's1', label: 'Architecture', status: 'done', detail: '12c' },
      { id: 's2', label: 'Core Services', status: 'active', detail: '34c' },
    ],
  };
  const extStages = computeStudioProgressStages({
    members,
    requirements: reqs,
    liveFlowEvents: [],
    externalSnapshot: extSnap,
  });
  assert.equal(extStages.length, 2);
  assert.equal(extStages[0]?.label, 'Architecture (12c)');
  assert.equal(extStages[1]?.status, 'active');
});

test('MES 8-group 21-node enhanced mode places Left Commander independently with zero bounding-box overlaps', () => {
  const members: StudioMember[] = [
    {
      nodeId: 'cmd-01',
      alias: 'MES-Commander',
      displayName: 'MES-Commander',
      status: 'working',
      departmentId: 'dept_mes',
      runtime: 'claude',
      model: null,
      progressPct: 91,
      code: 'CMD-01',
      role: 'Chief Coordinator',
      isCommander: true,
    },
  ];
  const groups = Array.from({ length: 8 }, (_, gIdx) => {
    const count = gIdx < 4 ? 3 : 2; // 4*3 + 4*2 = 20 specialist nodes + 1 commander = 21 total
    const memberIds: string[] = [];
    for (let m = 0; m < count; m++) {
      const id = `mes-g${gIdx + 1}-n${m + 1}`;
      memberIds.push(id);
      members.push({
        nodeId: id,
        alias: id,
        displayName: `Specialist ${gIdx + 1}-${m + 1}`,
        status: m === 0 ? 'working' : 'online',
        departmentId: 'dept_mes',
        runtime: 'codex',
        model: null,
        progressPct: 60 + ((gIdx * 5 + m * 7) % 41),
        groupId: `grp-${gIdx + 1}`,
        groupName: `Group ${gIdx + 1}`,
        code: `G${gIdx + 1}-0${m + 1}`,
      });
    }
    return { id: `grp-${gIdx + 1}`, name: `Group ${gIdx + 1}`, commits: 10 + gIdx, memberIds };
  });

  const externalSnapshot: StudioExternalSnapshot = {
    source: 'external',
    adapterId: 'mes-8811',
    commanderNodeId: 'cmd-01',
    overallProgressPct: 84,
    totalCommits: 120,
    totalHandoffs: 48,
    totalArtifacts: 75,
    groups,
    members,
    events: [
      { id: 'e1', type: 'task.dispatch', from: 'cmd-01', to: 'mes-g1-n1', status: 'pending', weight: 2 },
      { id: 'e2', type: 'task.ack', from: 'cmd-01', to: 'mes-g2-n1', status: 'working', weight: 3 },
      { id: 'e3', type: 'git.push', from: 'mes-g3-n1', to: 'mes-g4-n1', artifact: 'feat/wip', weight: 2 },
      { id: 'e4', type: 'git.merge', from: 'mes-g1-n1', to: 'cmd-01', label: 'merge core', weight: 6 },
    ],
  };

  const metrics = computeStudioMetrics([], [], externalSnapshot);
  const layout = buildStudioTopology({
    members: [],
    requirements: [],
    metrics,
    orgData: null,
    selectedOrgId: 'dept_mes',
    liveFlowEvents: [],
    liveFlowEdges: [],
    externalSnapshot,
    defaultGroupName: 'Team',
  });

  assert(layout.hub);
  assert.equal(layout.hub.node.nodeId, 'cmd-01');
  assert.equal(layout.groups.length, 8);
  assert.equal(layout.allNodes.length, 21);
  assert.equal(layout.hub.mergePulse, true);
  assert.equal(layout.activeActions.dispatch, 1);
  assert.equal(layout.activeActions.ack, 1);
  assert.equal(layout.activeActions.push_branch, 1);
  assert.equal(layout.activeActions.merge, 1);
  assert(layout.allNodes.find(n => n.nodeId === 'mes-g3-n1')?.artifactBadge?.label === 'feat/wip');
  assert.equal(layout.allNodes.find(n => n.nodeId === 'mes-g2-n1')?.isWorkingLive, true);

  // Opening the same people as one department used to push the last two
  // rows under the board even though both sides of the stage were empty.
  const everyone = layout.groups.flatMap(g => g.nodes);
  const oneGroup = { ...layout, groups: [{ ...layout.groups[0], nodes: everyone }] };
  for (const [width, height] of [[787, 512], [1068, 568], [1708, 888]]) {
    const scene = studioStage(oneGroup, width, height);
    assert(scene.canvasHeight <= height && scene.canvasWidth <= width, 'fit 20 people plus lead');
    assert.deepEqual(new Set(scene.allNodes.map(n => n.nodeId)), new Set(layout.allNodes.map(n => n.nodeId)));
    for (const person of scene.groups[0].nodes) {
      assert(person.width >= 104 && person.height >= 76);
      assert(person.x + person.width <= width && person.y + person.height <= height);
      assert(!scene.allNodes.some(n => n !== person && boxesOverlap(n, person)));
    }
  }

  for (const [width, height] of [[787, 462], [1068, 568], [1708, 888]]) {
    const scene = studioStage(layout, width, height);
    assert(scene.canvasWidth <= width && scene.canvasHeight <= height);
    assert.equal(scene.links.length, layout.links.length);
    assert.equal(scene.allNodes.length, layout.allNodes.length);
    assert(scene.callouts.length > 0);
    for (const label of scene.callouts) assert(!scene.allNodes.some(n => boxesOverlap(n, label)));
  }

  // A folded cover screen has room to stack these three teams. Two columns
  // used to leave just 68px for the name, the open button and the count.
  const coverGroups = layout.groups.slice(0, 3).map((g, i) => ({ ...g, nodes: g.nodes.slice(0, i ? 1 : 3) }));
  const coverNodes = [layout.hub.node, ...coverGroups.flatMap(g => g.nodes)];
  const coverIds = new Set(coverNodes.map(n => n.nodeId));
  const cover = { ...layout, groups: coverGroups, allNodes: coverNodes,
    links: layout.links.filter(l => coverIds.has(l.fromNodeId) && coverIds.has(l.toNodeId)) };
  assert(cover.links.length > 0);
  for (const [width, height] of [[325, 438], [345, 502], [370, 502], [408, 590]]) {
    const scene = studioStage(cover, width, height);
    assert(scene.canvasWidth <= width && scene.canvasHeight <= height);
    assert.equal(scene.allNodes.length, 6);
    assert.equal(scene.links.length, cover.links.length);
    assert(scene.links.some(l => !l.secondary), 'first handoff is visible before selection');
    assert(scene.callouts.some(c => c.kind === 'toast' && c.y > scene.hub!.y + scene.hub!.height));
    for (const group of scene.groups) {
      assert(group.width >= 156 && group.nodes.every(n => n.width >= 70));
      assert(!scene.groups.some(g => g !== group && boxesOverlap(g, group)));
      assert(!boxesOverlap(scene.hub!, group));
    }
    for (const label of scene.callouts) assert(!scene.allNodes.some(n => boxesOverlap(n, label)));
  }
  for (const [width, height] of [[754, 486], [370, 300]]) {
    assert.equal(new Set(studioStage(cover, width, height).groups.map(g => g.x)).size, 2);
  }

  // Zero AABB overlap between Left Hub and any specialist group, and between any pair of groups
  for (const g of layout.groups) {
    assert.equal(boxesOverlap(layout.hub, g), false, `hub overlaps group ${g.id}`);
  }
  for (let i = 0; i < layout.groups.length; i++) {
    for (let j = i + 1; j < layout.groups.length; j++) {
      assert.equal(
        boxesOverlap(layout.groups[i], layout.groups[j]),
        false,
        `groups ${layout.groups[i].id} and ${layout.groups[j].id} overlap`,
      );
    }
  }
  // Zero AABB overlap between any two placed member nodes
  for (let i = 0; i < layout.allNodes.length; i++) {
    for (let j = i + 1; j < layout.allNodes.length; j++) {
      assert.equal(
        boxesOverlap(layout.allNodes[i], layout.allNodes[j]),
        false,
        `nodes ${layout.allNodes[i].nodeId} and ${layout.allNodes[j].nodeId} overlap`,
      );
    }
  }
});

test('generic CommHub clustering, legion-v3 actions, honest fault-gray degradation, and weighted Sankey scaling', () => {
  const orgData: OrgData = {
    departments: [
      { id: 'd_root', name: 'ANet', parent_id: null, leader_user_id: 'u_lead', sort: 1 },
      { id: 'd_be', name: 'Backend', parent_id: 'd_root', leader_user_id: null, sort: 2 },
      { id: 'd_fe', name: 'Client', parent_id: 'd_root', leader_user_id: null, sort: 3 },
    ],
    members: [{ user_id: 'u_lead', department_id: 'd_root' }],
  };
  const members: StudioMember[] = [
    { nodeId: 'n_lead', alias: 'pigeon-lead', displayName: 'Lead', status: 'online', departmentId: 'd_root', ownerUserId: 'u_lead', runtime: null, model: null, progressPct: 90 },
    { nodeId: 'n_be1', alias: 'pigeon-be', displayName: 'BE Worker', status: 'working', departmentId: 'd_be', runtime: null, model: null, progressPct: 75 },
    { nodeId: 'n_fe1', alias: 'pigeon-fe', displayName: 'FE Worker', status: 'offline', departmentId: 'd_fe', runtime: null, model: null, progressPct: 45, faultReason: 'disconnected' },
  ];
  const liveEvents: OrgLiveFlowEvent[] = [
    {
      task_id: 't1',
      from_name: 'pigeon-lead',
      from_node_id: 'n_lead',
      to_name: 'pigeon-be',
      to_node_id: 'n_be1',
      status: 'running',
      created_at: '2026-12-15T10:00:00Z',
      completed_at: null,
      message_preview: 'Build API',
      reply_preview: '',
      deliverables: [],
    },
    {
      task_id: 't2',
      from_name: 'pigeon-lead',
      from_node_id: 'n_lead',
      to_name: 'pigeon-fe',
      to_node_id: 'n_fe1',
      status: 'failed',
      created_at: '2026-12-15T10:01:00Z',
      completed_at: null,
      message_preview: 'Build UI',
      reply_preview: '',
      deliverables: [],
    },
  ];
  const metrics = computeStudioMetrics(members, [], null);
  const layout = buildStudioTopology({
    members,
    requirements: [],
    metrics,
    orgData,
    selectedOrgId: 'd_root',
    liveFlowEvents: liveEvents,
    liveFlowEdges: [],
    externalSnapshot: null,
    defaultGroupName: 'Team',
  });

  assert.equal(layout.hub?.node.nodeId, 'n_lead');
  assert.equal(layout.groups.length, 2);

  // Faulted / offline node turns gray honestly, never masked as green/working
  const faultNode = layout.allNodes.find(n => n.nodeId === 'n_fe1');
  assert(faultNode);
  assert.equal(faultNode.isFaulted, true);
  assert.equal(faultNode.tone, 'fault');
  assert.equal(faultNode.isWorkingLive, false);

  // Acked / running link turns green
  const ackLink = layout.links.find(l => l.fromNodeId === 'n_lead' && l.toNodeId === 'n_be1');
  assert(ackLink);
  assert.equal(ackLink.action, 'ack');
  assert.equal(ackLink.tone, 'running');

  // A prior receipt and a failed task do not overwrite today's presence.
  const recovered = buildStudioTopology({
    members: members.map(m => ({ ...m, status: 'online' as const, faultReason: null })),
    requirements: [], metrics, orgData, selectedOrgId: 'd_root', liveFlowEvents: liveEvents,
    liveFlowEdges: [], externalSnapshot: null, defaultGroupName: 'Team',
  });
  assert.equal(recovered.allNodes.find(n => n.nodeId === 'n_be1')?.isWorkingLive, false);
  assert.equal(recovered.allNodes.find(n => n.nodeId === 'n_fe1')?.isFaulted, false);
  assert.equal(recovered.activeActions.ack, 1);

  // Higher weight yields strictly wider stroke width
  const thin = computeSankeyPath({ cx: 100, cy: 100 }, { cx: 400, cy: 200 }, 1);
  const thick = computeSankeyPath({ cx: 100, cy: 100 }, { cx: 400, cy: 200 }, 24);
  assert(thick.strokeWidth > thin.strokeWidth);
  assert(thick.glowWidth > thin.glowWidth);
  assert(thin.pathD.startsWith('M '));
  assert(thin.arrowPoints.split(' ').length === 3);
});

test('recent lanes never assign a mixed row to a single department', () => {
  const names = new Map([['a', '排产'], ['b', '看板'], ['c', '看板'], ['grp-unassigned', '默认']]);
  const label = (...ids: Array<string | null>) => studioLaneTitle(ids.map(groupId => ({ groupId })), names, '跨组协作', '未分组');
  assert.equal(label('a', 'a'), '排产');
  assert.equal(label('a', 'b', 'a'), '跨组协作 · 排产 / 看板');
  assert.equal(label('b', 'c'), '跨组协作');
  assert.equal(label('a', 'b', 'c'), '跨组协作');
  assert.equal(label('b', null), '跨组协作 · 看板 / 未分组');
  assert.equal(label('grp-unassigned'), '未分组');
});

test('click-avatar highlight keeps selected + direct neighbors at 100% and dims unrelated nodes/links to 25%', () => {
  const members: StudioMember[] = [
    { nodeId: 'a', alias: 'a', displayName: 'A', status: 'online', departmentId: 'd1', runtime: null, model: null, progressPct: 100, isCommander: true },
    { nodeId: 'b', alias: 'b', displayName: 'B', status: 'working', departmentId: 'd1', runtime: null, model: null, progressPct: 80, groupName: 'G1' },
    { nodeId: 'c', alias: 'c', displayName: 'C', status: 'online', departmentId: 'd2', runtime: null, model: null, progressPct: 90, groupName: 'G2' },
    { nodeId: 'd', alias: 'd', displayName: 'D', status: 'online', departmentId: 'd3', runtime: null, model: null, progressPct: 70, groupName: 'G3' },
  ];
  const ext: StudioExternalSnapshot = {
    source: 'external',
    adapterId: 'test',
    commanderNodeId: 'a',
    members,
    edges: [
      { from: 'a', to: 'b', weight: 3, kind: 'task.ack' },
      { from: 'b', to: 'c', weight: 2, kind: 'git.merge' },
      { from: 'a', to: 'd', weight: 1, kind: 'task.dispatch' },
    ],
  };
  const layout = buildStudioTopology({
    members: [],
    requirements: [],
    metrics: computeStudioMetrics([], [], ext),
    orgData: null,
    selectedOrgId: 'd1',
    liveFlowEvents: [],
    liveFlowEdges: [],
    externalSnapshot: ext,
    defaultGroupName: 'Team',
  });

  const view = studioOverview(layout, 'b');
  assert.equal(view.visible[0].nodeId, 'b');
  assert.deepEqual(view.visible.map(n => n.nodeId).sort(), ['a', 'b', 'c']);
  assert.deepEqual(view.links.map(l => [l.fromNodeId, l.toNodeId]), [['a', 'b'], ['b', 'c']]);

  // Select 'b': direct neighbors are 'a' (upstream) and 'c' (downstream); 'd' is unrelated
  const hi = computeStudioHighlight(layout, 'b');
  assert.equal(hi.selectedNodeId, 'b');
  assert.equal(hi.dimOpacity, STUDIO_DIM_OPACITY);
  assert.equal(hi.dimOpacity, 0.25);
  assert.equal(hi.activeNodeIds.has('a'), true);
  assert.equal(hi.activeNodeIds.has('b'), true);
  assert.equal(hi.activeNodeIds.has('c'), true);
  assert.equal(hi.activeNodeIds.has('d'), false);
  assert.equal(hi.activeLinkIds.size, 2);

  // Blank canvas click clears selection and restores 100% brightness
  const cleared = computeStudioHighlight(layout, null);
  assert.equal(cleared.selectedNodeId, null);
  assert.equal(cleared.dimOpacity, 1);
  assert.equal(cleared.activeNodeIds.size, 4);
  assert.equal(cleared.activeLinkIds.size, 3);

  // Responsive fit scale stays bounded
  assert.equal(computeFitScale(1000, 500, 1200, 600), 1.15);
  assert.equal(computeFitScale(2000, 1000, 600, 300), 1);
});

test('#6349 P1-2 obstacle-avoiding curves clear collinear middle node, 21-node MES, and 495-node org with 0 collisions, and keep effective font >= 11px', () => {
  // Exact designer algorithm example: 3 collinear points (100,150) -> (500,150) with obstacle at (300,150)
  const midObstacle: StudioObstacleBox = { id: 'mid', x: 236, y: 89, width: 128, height: 122 };
  const collinear = computeSankeyPath(
    { cx: 100, cy: 150, nodeId: 'left', x: 36, y: 89, width: 128, height: 122 },
    { cx: 500, cy: 150, nodeId: 'right', x: 436, y: 89, width: 128, height: 122 },
    3,
    [midObstacle],
  );
  assert.equal(
    countCurveObstacleCollisions(collinear.pathD, [midObstacle]),
    0,
    'curve between (100,150) and (500,150) must detour around middle obstacle (300,150) with 0 collisions',
  );

  // Full 21-node 8-group MES layout: every link must have 0 collisions with non-endpoint nodes
  const mesNodes: StudioMember[] = [
    { nodeId: 'cmd', alias: 'MES-负责人', displayName: 'MES-负责人', status: 'working', departmentId: 'd_mes', runtime: null, model: null, progressPct: 92, isCommander: true },
    ...Array.from({ length: 20 }, (_, i) => ({
      nodeId: `m_${i + 1}`,
      alias: `dev-${i + 1}`,
      displayName: `员工${i + 1}`,
      status: (i % 3 === 0 ? 'working' : 'online') as 'working' | 'online',
      departmentId: 'd_mes',
      runtime: null,
      model: null,
      progressPct: 80,
      groupId: `g_${(i % 8) + 1}`,
      groupName: `分组${(i % 8) + 1}`,
    })),
  ];
  const mesSnap: StudioExternalSnapshot = {
    source: 'external',
    adapterId: 'mes',
    commanderNodeId: 'cmd',
    members: mesNodes,
    edges: [
      { from: 'cmd', to: 'm_1', weight: 4, kind: 'task.dispatch' },
      { from: 'm_1', to: 'm_12', weight: 3, kind: 'git.push' },
      { from: 'm_2', to: 'm_19', weight: 5, kind: 'git.merge' },
      { from: 'm_5', to: 'm_17', weight: 2, kind: 'task.ack' },
      { from: 'm_20', to: 'cmd', weight: 6, kind: 'git.merge' },
    ],
  };
  const mesLayout = buildStudioTopology({
    members: [],
    requirements: [],
    metrics: computeStudioMetrics([], [], mesSnap),
    orgData: null,
    selectedOrgId: 'd_mes',
    liveFlowEvents: [],
    liveFlowEdges: [],
    externalSnapshot: mesSnap,
    defaultGroupName: 'Team',
  });
  const mesObstacles = mesLayout.allNodes.map(buildNodeObstacleBox);
  for (const link of mesLayout.links) {
    const hits = countCurveObstacleCollisions(link.pathD, mesObstacles, new Set([link.fromNodeId, link.toNodeId]));
    assert.equal(hits, 0, `MES link ${link.id} collided with ${hits} non-endpoint node(s)`);
  }

  // Large 495-node org smoke check: non-endpoint obstacle collisions stay 0
  const bigMembers: StudioMember[] = Array.from({ length: 495 }, (_, i) => ({
    nodeId: `big_${i}`,
    alias: `big_${i}`,
    displayName: `节点${i}`,
    status: i % 4 === 0 ? 'working' : 'online',
    departmentId: `dept_${i % 12}`,
    runtime: null,
    model: null,
    progressPct: 75,
    isCommander: i === 0,
  }));
  const bigLayout = buildStudioTopology({
    members: bigMembers,
    requirements: [],
    metrics: computeStudioMetrics(bigMembers, [], null),
    orgData: {
      departments: Array.from({ length: 12 }, (_, i) => ({
        id: `dept_${i}`,
        name: `部门${i}`,
        parent_id: null,
        leader_user_id: null,
        sort: i,
        member_count: 42,
      })),
      members: [],
    },
    selectedOrgId: 'all',
    liveFlowEvents: [],
    liveFlowEdges: [
      { from_name: 'big_0', to_name: 'big_120', count: 3, replied_count: 2, deliverable_count: 1, latest_task_id: 't1', latest_at: '2026-12-16T01:00:00Z', latest_preview: 'handoff', latest_status: 'replied' },
      { from_name: 'big_10', to_name: 'big_350', count: 2, replied_count: 1, deliverable_count: 0, latest_task_id: 't2', latest_at: '2026-12-16T01:05:00Z', latest_preview: 'sync', latest_status: 'working' },
    ],
    externalSnapshot: null,
    defaultGroupName: 'Team',
  });
  const bigObstacles = bigLayout.allNodes.map(buildNodeObstacleBox);
  for (const link of bigLayout.links) {
    const hits = countCurveObstacleCollisions(link.pathD, bigObstacles, new Set([link.fromNodeId, link.toNodeId]));
    assert.equal(hits, 0, `495-node link ${link.id} collided with ${hits} non-endpoint node(s)`);
  }

  // Minimum effective font size >= 11px even at lowest fit scale 0.55
  for (const sc of [0.55, 0.72, 0.85, 1.0, 1.15]) {
    const eff10 = computeEffectiveFontSize(10, sc) * sc;
    const eff11 = computeEffectiveFontSize(11, sc) * sc;
    assert(eff10 >= 11, `effective font at scale ${sc} must be >= 11px (got ${eff10})`);
    assert(eff11 >= 11, `effective font at scale ${sc} must be >= 11px (got ${eff11})`);
  }
});

test('source guard enforces zero hardcoded 199/200/86%, copy redlines, and canvas wiring', () => {
  const files = [
    'StudioScreen.tsx',
    'StudioTopologyCanvas.tsx',
    'StudioTeamMap.tsx',
    'studio-team-map.ts',
    'studio-canvas-model.ts',
    'i18n-studio.ts',
  ];
  for (const name of files) {
    const src = readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
    assert.equal(src.includes('数据是真的'), false, `${name} must not contain forbidden copy`);
    assert.equal(/\b199\b/.test(src), false, `${name} must not hardcode 199`);
    assert.equal(/\b200\b/.test(src), false, `${name} must not hardcode 200`);
    assert.equal(src.includes('86%'), false, `${name} must not hardcode 86%`);
  }

  const screenSrc = readFileSync(new URL('./StudioScreen.tsx', import.meta.url), 'utf8');
  assert(screenSrc.includes('computeStudioProgressStages'));
  assert(screenSrc.includes('buildStudioTopology'));
  assert(screenSrc.includes("const TeamCanvas = teamMap && graphMode !== 'people' ? StudioTeamMap : StudioTopologyCanvas"));
  assert(screenSrc.includes('<TeamCanvas'));
  assert(screenSrc.includes('onSelectMember'));

  const canvasSrc = readFileSync(new URL('./StudioTopologyCanvas.tsx', import.meta.url), 'utf8');
  assert(canvasSrc.includes('computeOpenArc270'));
  assert(canvasSrc.includes('computeStudioHighlight'));
  assert(canvasSrc.includes('studio-hub-card'));
  assert(canvasSrc.includes('studio-sankey-svg'));
  assert(canvasSrc.includes('studio-canvas-bg'));
});

test('the workspace owns the activity width and short windows use tabs', () => {
  const desktop = studioLayout(1136, 834);
  assert.equal(desktop.wide, true);
  assert.equal(desktop.side, 329);
  assert.equal(desktop.boardRows, 2);
  assert.equal(studioLayout(1440, 710).boardRows, 1);
  assert.equal(studioLayout(1536, 940).side, 448);
  assert.equal(studioLayout(2560, 1280).side, 448);
  // Unfolded foldable / tablet workspaces enter the desktop wide layout (#6791).
  assert.deepEqual(studioLayout(688, 487), { wide: true, side: 234, boardRows: 1 });
  assert.deepEqual(studioLayout(790, 562), { wide: true, side: 256, boardRows: 1 });
  assert.deepEqual(studioLayout(896, 768), { wide: true, side: 269, boardRows: 2 });
  assert.deepEqual(studioLayout(960, 560), { wide: true, side: 308, boardRows: 1 });
  // Portrait phones / folded cover screens and landscape phones keep the three-tab mobile layout.
  assert.equal(studioLayout(390, 740).wide, false);
  assert.equal(studioLayout(600, 820).wide, false);
  assert.equal(studioLayout(772, 390).wide, false);
  assert.equal(studioLayout(960, 459).wide, false);
});

test('a large network keeps all members available without introducing fake activity', () => {
  const members: StudioMember[] = Array.from({ length: 495 }, (_, i) => ({
    nodeId: 'n' + i, alias: 'alias' + i, displayName: 'Node ' + i, status: 'online',
    departmentId: null, runtime: null, model: null, progressPct: 0,
  }));
  const graph = buildStudioTopology({
    members, requirements: [], metrics: computeStudioMetrics(members, [], null), orgData: null,
    selectedOrgId: 'all', liveFlowEvents: [], liveFlowEdges: [], defaultGroupName: 'Team',
  });
  assert.equal(studioOverview(graph).visible.length, 7);
  assert.equal(studioOverview(graph).links.length, 0);
  assert.equal(studioOverview(graph, 'n406').visible[0].nodeId, 'n406');
  assert.equal(studioOverview(graph, 'removed').visible.length, 7);
  assert.equal(graph.allNodes.length, 495);
});

test('docked board reserves two touchable rows and adds detail only on selection', () => {
  const one = studioBoardShelf(1, false);
  const two = studioBoardShelf(2, false);
  assert(one.card >= 44 && one.card === two.card);
  assert.equal(two.height - one.height, one.card + 8);
  assert(two.height <= 170);
  assert.equal(studioBoardShelf(2, true).height - two.height, 58 + 6);
});

test('panorama previews use a readable row and keep the task in view when expanded', () => {
  assert.equal(studioBoardShelf(1, true, true).height - studioBoardShelf(1, false, true).height, 64);
  assert(studioBoardShelf(1, false, true).height < studioBoardShelf(2, false).height);
  for (const [width, columns] of [[604, 2], [807, 3], [977.5, 3], [1130, 4], [1408, 5]]) {
    for (const anchor of [0, 3, 10, 494]) {
      const preview = studioBoardPage(width, 1, 495, anchor, undefined, true);
      const grid = studioBoardPage(width, 2, 495, anchor);
      assert.equal(preview.columns, columns);
      assert(preview.cardWidth >= 246);
      assert(preview.columns * preview.cardWidth + (preview.columns - 1) * 8 <= width - 24);
      for (const page of [preview, grid]) {
        assert(page.current * page.perPage <= anchor && (page.current + 1) * page.perPage > anchor);
      }
    }
  }
});

test('the board includes all matching cards and never wraps a partial column', () => {
  for (const width of [604, 687.5, 807, 896, 1120, 1678]) {
    const first = studioBoardPage(width, 2, 495, 0);
    assert(first.columns * first.cardWidth + (first.columns - 1) * 8 <= width - 24);
    assert.equal(first.perPage, 2 * first.columns);
    const last = studioBoardPage(width, 2, 495, 1000);
    assert.equal(last.current, last.pages - 1);
    assert(last.current * last.perPage < 495 && last.pages * last.perPage >= 495);
  }
  assert.equal(studioBoardPage(807, 2, 495, 12).current, 1);
  assert.equal(studioBoardPage(1408, 2, 495, 12).current, 1);
  assert.equal(studioBoardPage(807, 2, 495, 0).perPage, 10);
  assert.equal(studioBoardPage(1678, 2, 10, 0).perPage, 10);
  assert.equal(studioBoardPage(770, 1, 0, 2).current, 0);
  const smallTeam = studioBoardPage(1048, 1, 3, 0, 3);
  assert.equal(smallTeam.columns, 3);
  assert.equal(smallTeam.cardWidth, 336);
  assert.equal(studioBoardPage(1048, 1, 1, 0, 3).cardWidth, smallTeam.cardWidth);
  assert.equal(studioBoardPage(1048, 1, 0, 0, 0).columns, 1);
  assert.equal(studioBoardPage(620, 2, 8, 6, 8).current, 1);
  assert.deepEqual(studioTeamBoard(1320, 2, 1), { rows: 1, inline: true });
  assert.deepEqual(studioTeamBoard(548, 2, 1), { rows: 1, inline: false });
  assert.deepEqual(studioTeamBoard(1320, 2, 5), { rows: 1, inline: false });
  assert.equal(studioTeamBoard(1320, 2, 6).rows, 2);
  assert.equal(studioTeamBoard(620, 2, 4).rows, 2);
  assert.equal(studioTeamBoard(620, 1, 4).rows, 1);
});

test('same-row handoffs avoid the person in between and an adjacent output card in either direction', () => {
  const [left, middle, right] = [100, 300, 500].map(cx => ({
    x: cx - 56, y: 110, cx, cy: 150, width: 112, height: 114,
  } as StudioCanvasNode));
  const card = { x: 220, y: 52, width: 160, height: 48 };
  const route = makeStudioRouter([left, middle, right], [card]);
  for (const [from, to] of [[left, right], [right, left]]) {
    const points = route(from, to);
    assert(points.length > 2);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      assert(a.x === b.x || a.y === b.y);
      const stroke = { x: Math.min(a.x, b.x) - 4, y: Math.min(a.y, b.y) - 4,
        width: Math.abs(a.x - b.x) + 8, height: Math.abs(a.y - b.y) + 8 };
      for (const box of [middle, card]) assert.equal(boxesOverlap(stroke, box), false);
    }
  }
});

test('#6349 P0-1 every routed edge has non-degenerate curves and G1-continuous adjacent tangents (ZERO 90° corners)', () => {
  type Seg = { inTan: [number, number]; outTan: [number, number]; len: number; kind: 'L' | 'C' };
  const norm = (dx: number, dy: number): [number, number] => {
    const m = Math.hypot(dx, dy) || 1;
    return [dx / m, dy / m];
  };
  const parsePath = (d: string): Seg[] => {
    const tokens = d.match(/[MLC]|-?\d+(?:\.\d+)?/g) ?? [];
    const segs: Seg[] = [];
    let i = 0;
    let cur = { x: 0, y: 0 };
    while (i < tokens.length) {
      const cmd = tokens[i++];
      if (cmd === 'M') {
        cur = { x: Number(tokens[i++]), y: Number(tokens[i++]) };
      } else if (cmd === 'L') {
        const p = { x: Number(tokens[i++]), y: Number(tokens[i++]) };
        const len = Math.hypot(p.x - cur.x, p.y - cur.y);
        if (len > 0.25) {
          const t = norm(p.x - cur.x, p.y - cur.y);
          segs.push({ inTan: t, outTan: t, len, kind: 'L' });
        }
        cur = p;
      } else if (cmd === 'C') {
        const c1 = { x: Number(tokens[i++]), y: Number(tokens[i++]) };
        const c2 = { x: Number(tokens[i++]), y: Number(tokens[i++]) };
        const p = { x: Number(tokens[i++]), y: Number(tokens[i++]) };
        const len = Math.hypot(p.x - cur.x, p.y - cur.y);
        // Reject degenerate 0-length cubic bends (causes hard 90° corners!)
        assert(len >= 2, `degenerate cubic segment length ${len} in path: ${d}`);
        const tIn = Math.hypot(c1.x - cur.x, c1.y - cur.y) > 0.1
          ? norm(c1.x - cur.x, c1.y - cur.y)
          : norm(p.x - cur.x, p.y - cur.y);
        const tOut = Math.hypot(p.x - c2.x, p.y - c2.y) > 0.1
          ? norm(p.x - c2.x, p.y - c2.y)
          : norm(p.x - cur.x, p.y - cur.y);
        segs.push({ inTan: tIn, outTan: tOut, len, kind: 'C' });
        cur = p;
      }
    }
    return segs;
  };

  // Build 8-group 21-node MES scene at both 1440×900 (960×540) and 1920×1080 (1450×700)
  const mesGroups = Array.from({ length: 8 }, (_, idx) => ({
    id: `g${idx + 1}`,
    name: `MES组${idx + 1}`,
    badge: `20c · ${idx < 4 ? '2/2' : '3/3'}`,
    commits: 20,
    artifacts: 4,
    memberIds: idx < 4 ? [`m_${idx}_1`, `m_${idx}_2`] : [`m_${idx}_1`, `m_${idx}_2`, `m_${idx}_3`],
  }));
  const members: StudioMember[] = [
    { nodeId: 'm_cmd', alias: 'MES总控', displayName: 'MES总控', status: 'working', departmentId: 'd_mes', runtime: null, model: null, progressPct: 88, isCommander: true },
    ...mesGroups.flatMap(g => g.memberIds.map(id => ({
      nodeId: id, alias: id, displayName: id, status: 'working' as const, departmentId: 'd_mes',
      groupId: g.id, groupName: g.name, runtime: null, model: null, progressPct: 80,
    }))),
  ];
  const extSnap: StudioExternalSnapshot = {
    sourceId: 'mes', title: 'MES', baseUrl: 'https://hub.example.com', commanderId: 'm_cmd',
    groups: mesGroups, members,
    events: [
      { id: 'e1', type: 'task.dispatch', from: 'm_cmd', to: 'm_3_1', label: '派发工单内核' },
      { id: 'e2', type: 'git.push', from: 'm_3_1', to: 'm_4_1', label: '推送大屏接口' },
      { id: 'e3', type: 'git.push', from: 'm_6_1', to: 'm_2_1', label: '边缘采集增量流' },
      { id: 'e4', type: 'task.ack', from: 'm_4_1', to: 'm_7_1', label: '提请端到端验收' },
    ],
  };
  const base = buildStudioTopology({
    members, requirements: [], metrics: computeStudioMetrics(members, [], extSnap),
    orgData: null, selectedOrgId: 'd_mes', liveFlowEvents: [], liveFlowEdges: [],
    externalSnapshot: extSnap, defaultGroupName: 'MES',
  });

  for (const [w, h] of [[960, 540], [1450, 700]]) {
    const staged = studioStage(base, w, h);
    assert(staged.links.length >= 4);
    for (const link of staged.links) {
      const segs = parsePath(link.pathD);
      assert(segs.length >= 1, `empty path for ${link.id}`);
      for (let j = 1; j < segs.length; j++) {
        const prev = segs[j - 1];
        const curr = segs[j];
        const dot = prev.outTan[0] * curr.inTan[0] + prev.outTan[1] * curr.inTan[1];
        assert(
          dot >= 0.96,
          `sharp corner (dot=${dot.toFixed(3)}) on ${link.id} at ${w}x${h}: ${link.pathD}`,
        );
      }
    }
  }
});

test('#6349 DAG left-to-right layering routes all default-visible MES & ANet handoffs as strict midpoint monotonic S-curves with 0 crossings and hides secondary return paths', () => {
  const parseCubic = (d: string, fromId: string, toId: string): SingleSpanCubic => {
    const m = d.trim().match(
      /^M\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+C\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?),?\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?),?\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)$/,
    );
    assert(m, `not a single-span cubic Bézier: ${d}`);
    return {
      p0: { x: Number(m[1]), y: Number(m[2]) },
      c1: { x: Number(m[3]), y: Number(m[4]) },
      c2: { x: Number(m[5]), y: Number(m[6]) },
      p1: { x: Number(m[7]), y: Number(m[8]) },
      fromId,
      toId,
    };
  };

  const assertStrictPrimaryCurves = (links: readonly { id: string; fromNodeId: string; toNodeId: string; pathD: string; secondary?: boolean; bead2X?: number; bead2Y?: number }[], minCount: number, label: string) => {
    const primary = links.filter(l => !l.secondary);
    assert(primary.length >= minCount, `${label}: expected >= ${minCount} primary S-curves, got ${primary.length}`);
    const parsed: SingleSpanCubic[] = [];
    for (const link of primary) {
      assert(
        isStrictMidpointHorizontalSCurve(link.pathD),
        `${label}: primary link ${link.id} must be literal midpoint monotonic S-curve M x1 y1 C mx y1, mx y2, x2 y2: ${link.pathD}`,
      );
      assert(typeof link.bead2X === 'number' && typeof link.bead2Y === 'number', `${label}: ${link.id} missing dual beads`);
      parsed.push(parseCubic(link.pathD, link.fromNodeId, link.toNodeId));
    }
    for (let i = 0; i < parsed.length; i++) {
      for (let j = i + 1; j < parsed.length; j++) {
        assert.equal(
          cubicsIntersectInterior(parsed[i], parsed[j]),
          false,
          `${label}: primary curves ${parsed[i].fromId}->${parsed[i].toId} and ${parsed[j].fromId}->${parsed[j].toId} intersect!`,
        );
      }
    }
  };

  // 1. MES 8-group 21-node scene at both 1440×900 (960×560) and 1920×1080 (1450×700)
  const mesGroups = Array.from({ length: 8 }, (_, idx) => ({
    id: `g${idx + 1}`,
    name: `MES组${idx + 1}`,
    badge: `20c · ${idx < 4 ? '2/2' : '3/3'}`,
    commits: 20,
    artifacts: 4,
    memberIds: idx < 4 ? [`m_${idx}_1`, `m_${idx}_2`] : [`m_${idx}_1`, `m_${idx}_2`, `m_${idx}_3`],
  }));
  const members: StudioMember[] = [
    { nodeId: 'm_cmd', alias: 'MES总控', displayName: 'MES总控', status: 'working', departmentId: 'd_mes', runtime: null, model: null, progressPct: 88, isCommander: true },
    ...mesGroups.flatMap(g => g.memberIds.map(id => ({
      nodeId: id, alias: id, displayName: id, status: 'working' as const, departmentId: 'd_mes',
      groupId: g.id, groupName: g.name, runtime: null, model: null, progressPct: 80,
    }))),
  ];
  const extSnap: StudioExternalSnapshot = {
    sourceId: 'mes', title: 'MES', baseUrl: 'https://hub.example.com', commanderId: 'm_cmd',
    groups: mesGroups, members,
    events: [
      { id: 'e1', type: 'task.dispatch', from: 'm_cmd', to: 'm_4_1', label: '派发工单内核' },
      { id: 'e2', type: 'git.push', from: 'm_4_1', to: 'm_5_1', label: '推送大屏接口' },
      { id: 'e3', type: 'task.ack', from: 'm_5_1', to: 'm_0_1', label: '提请端到端验收' },
      { id: 'e4', type: 'git.push', from: 'm_6_1', to: 'm_7_1', label: '边缘采集增量流' },
      { id: 'e5', type: 'git.merge', from: 'm_0_1', to: 'm_cmd', label: '合入总控验收' },
    ],
  };
  const mesBase = buildStudioTopology({
    members, requirements: [], metrics: computeStudioMetrics(members, [], extSnap),
    orgData: null, selectedOrgId: 'd_mes', liveFlowEvents: [], liveFlowEdges: [],
    externalSnapshot: extSnap, defaultGroupName: 'MES',
  });
  for (const [w, h] of [[960, 560], [1450, 700]]) {
    const staged = studioStage(mesBase, w, h);
    const groupX = new Map(staged.groups.map(g => [g.id, g.x]));
    assert((groupX.get('g5') ?? 0) < (groupX.get('g6') ?? 0), `MES ${w}x${h}: g5 left of g6`);
    assert((groupX.get('g6') ?? 0) < (groupX.get('g1') ?? 0), `MES ${w}x${h}: g6 left of g1`);
    assert((groupX.get('g7') ?? 0) < (groupX.get('g8') ?? 0), `MES ${w}x${h}: g7 left of g8`);
    assertStrictPrimaryCurves(staged.links, 4, `MES ${w}x${h}`);
    const returnLink = staged.links.find(l => l.fromNodeId === 'm_0_1' && l.toNodeId === 'm_cmd');
    assert(returnLink?.secondary === true, `MES ${w}x${h}: return-to-commander must be secondary`);
  }

  // 2. ANet 4-group 14-node scene at both 1440×900 (960×560) and 1920×1080 (1450×700)
  const anetSpecs: Array<[string, string, string, string, boolean]> = [
    ['n_a0', '通信鸽', 'd_anet', 'ANet', true],
    ['n_a1', '通信鸽2号', 'd_be', '后端架构', false],
    ['n_a2', '后端架构师', 'd_be', '后端架构', false],
    ['n_a3', '数据引擎', 'd_be', '后端架构', false],
    ['n_a4', '通信鸽3号', 'd_cli', '客户端团队', false],
    ['n_a5', '通信客户端欧', 'd_cli', '客户端团队', false],
    ['n_a6', '通信设计师', 'd_cli', '客户端团队', false],
    ['n_a7', '移动体验', 'd_cli', '客户端团队', false],
    ['n_a8', '通信鸽4号', 'd_sec', '安全与网关', false],
    ['n_a9', '零信任审计', 'd_sec', '安全与网关', false],
    ['n_a10', '通信欧', 'd_qa', '质量与发版', false],
    ['n_a11', '回归测试', 'd_qa', '质量与发版', false],
    ['n_a12', '真机验收', 'd_qa', '质量与发版', false],
    ['n_a13', '发布守门', 'd_qa', '质量与发版', false],
  ];
  const anetMembers: StudioMember[] = anetSpecs.map(([id, name, gid, gname, isCmd]) => ({
    nodeId: id, alias: name, displayName: name, status: 'working', departmentId: gid,
    groupId: gid, groupName: gname, runtime: null, model: null, progressPct: 80, isCommander: isCmd,
  }));
  const anetEvents: OrgLiveFlowEvent[] = [
    { task_id: 'ev1', from_node_id: 'n_a0', to_node_id: 'n_a4', from_name: '通信鸽', to_name: '通信鸽3号', status: 'working', created_at: new Date().toISOString(), message_preview: '派发1', deliverables: [{ kind: 'pr', label: '#2138' }] },
    { task_id: 'ev2', from_node_id: 'n_a0', to_node_id: 'n_a1', from_name: '通信鸽', to_name: '通信鸽2号', status: 'working', created_at: new Date().toISOString(), message_preview: '派发2', deliverables: [{ kind: 'pr', label: '#4338' }] },
    { task_id: 'ev4', from_node_id: 'n_a4', to_node_id: 'n_a6', from_name: '通信鸽3号', to_name: '通信设计师', status: 'working', created_at: new Date().toISOString(), message_preview: '设计走查', deliverables: [] },
    { task_id: 'ev6', from_node_id: 'n_a8', to_node_id: 'n_a1', from_name: '通信鸽4号', to_name: '通信鸽2号', status: 'completed', created_at: new Date().toISOString(), message_preview: '安全复核', deliverables: [] },
    { task_id: 'ev7', from_node_id: 'n_a4', to_node_id: 'n_a11', from_name: '通信鸽3号', to_name: '回归测试', status: 'working', created_at: new Date().toISOString(), message_preview: 'Playwright 门禁', deliverables: [] },
    { task_id: 'ev8', from_node_id: 'n_a10', to_node_id: 'n_a5', from_name: '通信欧', to_name: '通信客户端欧', status: 'completed', created_at: new Date().toISOString(), message_preview: '队列审合', deliverables: [] },
  ];
  const anetBase = buildStudioTopology({
    members: anetMembers, requirements: [], metrics: computeStudioMetrics(anetMembers, [], null),
    orgData: null, selectedOrgId: 'd_anet', liveFlowEvents: anetEvents, liveFlowEdges: [],
    externalSnapshot: null, defaultGroupName: 'ANet',
  });
  for (const [w, h] of [[960, 560], [1450, 700]]) {
    const staged = studioStage(anetBase, w, h);
    assertStrictPrimaryCurves(staged.links, 5, `ANet ${w}x${h}`);
  }

  // 3. Default unselected view must completely omit secondary/return-to-commander paths from rendered SVG
  const canvasSrc = readFileSync(new URL('./StudioTopologyCanvas.tsx', import.meta.url), 'utf8');
  assert(
    canvasSrc.includes('if (link.secondary && !highlight.selectedNodeId) return null;'),
    'StudioTopologyCanvas must omit secondary/return paths in default unselected view',
  );
});

console.log(`${passed}/14 studio canvas model tests passed`);
