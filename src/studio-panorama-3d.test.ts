// #6426 — Unit tests for Studio v4 Unified Observatory Prototype (studio-panorama-3d):
//   1. Organic continuous galactic layout (583 stars, strict fixed D4>D3>D2>D1 radii, 0 silent-planet lines,
//      individual ungrouped seats, homologous low-saturation tints, cross-dept arcs).
//   2. Hover focus (isHoverOnly subtree highlight) + buildPanoramaClusterSummary metadata for float-card & drawer.
//   3. Click Fly-In camera centering + 3-stage Semantic Zoom ('out' -> 'mid' -> 'in') + zero-overlap member labels.
import assert from 'node:assert/strict';
import { coastlines, paintBackdrop, paperTeams, stageOpacity, STAGE_SKY } from './studio-panorama-atlas';
import type { OrgLiveFlowEvent } from './org-live-flow';
import type { OrgData } from './org-model';
import type { StudioMember, StudioRequirementItem } from './studio-model';
import {
  PANORAMA_3D_HOME_CAMERA,
  PANORAMA_GRADE_RADIUS,
  buildPanorama3DScene,
  buildPanoramaClusterSummary,
  panoramaMotion,
  computeFlyInCameraForCluster,
  computeFocusCameraForStar,
  computePanorama3DFocus,
  hitTestPanorama3D,
  projectPanorama3DFrame,
} from './studio-panorama-3d';
import { compactHeadlineScale, exchangeHeadline, exchangeLabels, exchangePosition, featuredExchange, headlineScale, inspectableRoutes, pairFrame, routeAt, stoppedTransfers, visibleExchangeRoutes } from './studio-exchange';
import { placePortraits } from './studio-panorama-portraits';
import { lightPhase, tracePhase, tracePoint } from './studio-starlight';

let passed = 0;
const test = async (name: string, fn: () => void | Promise<void>) => {
  await fn();
  passed += 1;
  console.log(`PASS ${name}`);
};

await test('a live refresh neither interrupts camera travel nor defers the return to full resolution', () => {
  const home = PANORAMA_3D_HOME_CAMERA;
  const idle = { camera: home, settleAt: 0 };
  assert.equal(panoramaMotion(idle, home, 200).settleAt, 0);
  const zoom = { ...home, zoom: 1.1 };
  const moving = panoramaMotion(idle, zoom, 250);
  assert.equal(moving.settleAt, 390);
  const poll = panoramaMotion(moving, zoom, 332);
  assert.equal(poll.settleAt, 390);
  const reset = panoramaMotion(poll, home, 350);
  assert.equal(reset.settleAt, 490);
  for (const now of [351, 489, 490, 510]) assert.equal(panoramaMotion(reset, home, now).settleAt, 490);
});

function build583Fixture(): {
  members: StudioMember[];
  orgData: OrgData;
  events: OrgLiveFlowEvent[];
  requirements: StudioRequirementItem[];
} {
  const orgData: OrgData = {
    departments: [
      { id: 'd-tmai', name: 'TMAI', parent_id: null, leader_user_id: null, sort: 1, member_count: 213 },
      { id: 'd-tmwork', name: 'TMWork', parent_id: 'd-tmai', leader_user_id: null, sort: 1, member_count: 52 },
      { id: 'd-tmwork-fe', name: '前端组', parent_id: 'd-tmwork', leader_user_id: null, sort: 1, member_count: 14 },
      { id: 'd-tmwork-be', name: '后端组', parent_id: 'd-tmwork', leader_user_id: null, sort: 2, member_count: 14 },
      { id: 'd-tminfra', name: 'TM基建', parent_id: 'd-tmai', leader_user_id: null, sort: 2, member_count: 42 },
      { id: 'd-tminfra-rt', name: '运行时组', parent_id: 'd-tminfra', leader_user_id: null, sort: 1, member_count: 14 },
      { id: 'd-mes', name: 'MES', parent_id: 'd-tmai', leader_user_id: null, sort: 3, member_count: 115 },
      { id: 'd-anet', name: 'ANet', parent_id: null, leader_user_id: null, sort: 2, member_count: 38 },
      { id: 'd-anet-cli', name: '客户端团队', parent_id: 'd-anet', leader_user_id: null, sort: 1, member_count: 18 },
      { id: 'd-anet-desk', name: '桌面端', parent_id: 'd-anet-cli', leader_user_id: null, sort: 1, member_count: 6 },
      { id: 'd-anet-core', name: '核心引擎', parent_id: 'd-anet', leader_user_id: null, sort: 2, member_count: 18 },
      { id: 'd-other', name: '其他', parent_id: null, leader_user_id: null, sort: 3, member_count: 47 },
      { id: 'd-wx', name: '闻星', parent_id: 'd-other', leader_user_id: null, sort: 1, member_count: 23 },
      { id: 'd-sf', name: 'SF', parent_id: 'd-other', leader_user_id: null, sort: 2, member_count: 22 },
    ],
    members: [],
  };

  const members: StudioMember[] = [];
  let seq = 1;
  const addBatch = (
    deptId: string | undefined,
    count: number,
    leadGrade: 'D4' | 'D3' | 'D2' | 'D1',
    workingEvery = 5,
  ) => {
    for (let i = 0; i < count; i++) {
      const id = `n_${seq++}`;
      const grade = i === 0 ? leadGrade : 'D1';
      const status: StudioMember['status'] = i % workingEvery === 0 ? 'working' : i % 11 === 3 ? 'idle' : 'online';
      members.push({
        nodeId: id,
        alias: `agent-${id}`,
        displayName: `员工-${id}`,
        status,
        departmentId: deptId,
        grade,
        isCommander: leadGrade === 'D4' && i === 0,
        runtime: 'codex',
        model: 'gpt-5',
        progressPct: status === 'working' ? 76 : 0,
      });
    }
  };

  addBatch('d-tmai', 4, 'D4', 2);
  addBatch('d-tmwork', 24, 'D3', 4);
  addBatch('d-tmwork-fe', 14, 'D2', 4);
  addBatch('d-tmwork-be', 14, 'D2', 5);
  addBatch('d-tminfra', 28, 'D3', 5);
  addBatch('d-tminfra-rt', 14, 'D2', 4);
  addBatch('d-mes', 115, 'D3', 8);

  addBatch('d-anet', 2, 'D4', 1);
  addBatch('d-anet-cli', 12, 'D3', 3);
  addBatch('d-anet-desk', 6, 'D2', 2);
  addBatch('d-anet-core', 18, 'D3', 4);

  addBatch('d-other', 2, 'D4', 2);
  addBatch('d-wx', 23, 'D3', 5);
  addBatch('d-sf', 22, 'D3', 5);

  // 285 ungrouped nodes -> total 583
  addBatch(undefined, 285, 'D1', 19);

  const tmworkLead = members.find(m => m.departmentId === 'd-tmwork' && m.grade === 'D3')!;
  const anetLead = members.find(m => m.departmentId === 'd-anet-cli' && m.grade === 'D3')!;
  const wxLead = members.find(m => m.departmentId === 'd-wx' && m.grade === 'D3')!;

  const events: OrgLiveFlowEvent[] = [
    {
      task_id: 'ev-cross-1',
      from_name: tmworkLead.alias,
      from_node_id: tmworkLead.nodeId,
      to_name: anetLead.alias,
      to_node_id: anetLead.nodeId,
      status: 'running',
      created_at: '2026-12-19T09:40:00Z',
      completed_at: null,
      message_preview: '跨部门联调作战台星空交互',
      reply_preview: '',
      deliverables: [],
    },
    {
      task_id: 'ev-cross-2',
      from_name: anetLead.alias,
      from_node_id: anetLead.nodeId,
      to_name: wxLead.alias,
      to_node_id: wxLead.nodeId,
      status: 'replied',
      created_at: '2026-12-19T09:45:00Z',
      completed_at: '2026-12-19T09:48:00Z',
      message_preview: '交付 v4 连续星海快照',
      reply_preview: '验收通过',
      deliverables: [{ kind: 'pr', label: '#2178', name: 'PR #2178' }],
    },
  ];

  const requirements: StudioRequirementItem[] = [
    {
      id: 'req-6426',
      code: '#6426',
      title: '作战台 3D 连续星海与语义缩放',
      column: 'doing',
      priority: 'P0',
      ownerLabel: tmworkLead.displayName,
      ownerNodeId: tmworkLead.nodeId,
      progressPct: 80,
      departmentId: 'd-tmwork',
    },
  ];

  return { members, orgData, events, requirements };
}

await test('Android small-team fit separates touch targets without changing the roster or the large map', () => {
  const large = build583Fixture();
  const orgData = { ...large.orgData, departments: large.orgData.departments.slice(0, 4) };
  const members = ['d-tmwork', 'd-tmwork-fe', 'd-tmwork-fe', 'd-tmwork-fe', 'd-tmwork-be', 'd-tmwork-be']
    .map((departmentId, i) => ({ ...large.members[i], departmentId }));
  const scene = buildPanorama3DScene({ members, orgData, touchLayout: true });
  for (const [width, height] of [[365, 530], [716, 502]]) {
    const frame = projectPanorama3DFrame({ scene, width, height, camera: PANORAMA_3D_HOME_CAMERA });
    assert.deepEqual(new Set(frame.stars.map(s => s.star.nodeId)), new Set(members.map(m => m.nodeId)));
    for (const s of frame.stars) {
      assert(s.x > 10 && s.y > 10 && s.x < width - 10 && s.y < height - 10);
    }
    const active = frame.teams.filter(t => t.team.count);
    assert.equal(active.length, 3);
    for (const t of active) {
      const hit = hitTestPanorama3D(frame, t.x, t.y);
      assert(hit?.kind === 'team' && hit.team.team.id === t.team.id);
    }
    for (let i = 1; i < active.length; i++) {
      for (const b of active.slice(0, i)) {
        assert(Math.hypot(active[i].x - b.x, active[i].y - b.y) >= 44);
      }
    }
  }
  const ordinary = buildPanorama3DScene(large);
  const touch = buildPanorama3DScene({ ...large, touchLayout: true });
  assert.deepEqual(touch.stars.map(s => s.pos), ordinary.stars.map(s => s.pos));
});

await test('foldable home camera keeps all 495 employees clear of the filters and zoom row', () => {
  const base = build583Fixture();
  const departments = Array.from({ length: 45 }, (_, i) => ({
    ...base.orgData.departments[0], id: 'dept-' + i, name: 'Team ' + i, sort: i, member_count: 11,
  }));
  const members = base.members.slice(0, 495).map((member, i) => ({
    ...member, departmentId: departments[i % departments.length].id,
  }));
  const scene = buildPanorama3DScene({ members, orgData: { ...base.orgData, departments }, touchLayout: true });
  for (const [width, height] of [[424, 341], [500, 308], [538, 323], [660, 278]]) {
    const frame = projectPanorama3DFrame({ scene, width, height, camera: PANORAMA_3D_HOME_CAMERA, docked: true });
    assert.equal(frame.stars.length, members.length);
    for (const s of frame.stars) {
      assert(s.y > 46 && s.y < height - 46, `${width}×${height} employee at ${s.y} overlaps controls`);
    }
  }
});

await test('v4 continuous galactic layout preserves 583 stars, strict fixed D4>D3>D2>D1 radii, 0 silent-planet lines, and homologous tints', () => {
  const { members, orgData, events } = build583Fixture();
  assert.equal(members.length, 583);

  const scene = buildPanorama3DScene({
    members,
    orgData,
    liveFlowEvents: events,
  });

  assert.equal(scene.stars.length, 583);
  assert.equal(scene.ungroupedCount, 285);
  assert.equal(scene.ambientDust.length, 180);
  assert.equal(scene.domains.length, 3);
  assert.deepEqual(
    scene.domains.map(d => d.tint),
    ['ice', 'champagne', 'periwinkle'],
  );

  // Strict fixed grade radii hierarchy: D4 > D3 > D2 > D1, and 100% uniform radius across all D1 nodes!
  assert(PANORAMA_GRADE_RADIUS[4] > PANORAMA_GRADE_RADIUS[3]);
  assert(PANORAMA_GRADE_RADIUS[3] > PANORAMA_GRADE_RADIUS[2]);
  assert(PANORAMA_GRADE_RADIUS[2] > PANORAMA_GRADE_RADIUS[1]);

  const d1BaseRadii = new Set(scene.stars.filter(s => s.gradeRank === 1).map(s => s.baseRadius));
  assert.equal(d1BaseRadii.size, 1, 'Every D1 employee must share the exact same baseRadius with 0 random jitter');

  const frame = projectPanorama3DFrame({
    scene,
    camera: PANORAMA_3D_HOME_CAMERA,
    width: 1120,
    height: 560,
  });
  assert.equal(frame.zoomStage, 'out');
  const ungrouped = frame.stars.filter(p => p.star.isUngrouped);
  assert.equal(new Set(ungrouped.map(p => p.star.nodeId)).size, 285);
  assert(ungrouped.some(({ star: { pos } }) => Math.abs(pos.x) < 1 && Math.abs(pos.y) < 0.5),
    'unassigned people also occupy space between teams, not a ring along the perimeter');
  const compact = projectPanorama3DFrame({ scene, width: 608, height: 565, camera: PANORAMA_3D_HOME_CAMERA });
  for (const view of [frame, compact]) {
    assert.equal(view.stars.length, 583);
    for (const p of view.stars.filter(p => p.star.isUngrouped)) {
      const hit = hitTestPanorama3D(view, p.x, p.y);
      assert(hit?.kind === 'star' && hit.star.star.nodeId === p.star.nodeId, 'unassigned people stay individually selectable');
    }
  }
  for (const t of frame.teams.filter(t => t.showLabel)) {
    const hit = hitTestPanorama3D(frame, t.labelX, t.labelY);
    assert(hit?.kind === 'team' && hit.team.team.id === t.team.id, 'subteam names open the matching team');
  }
  const person = scene.stars.find(star => star.isUngrouped)!;
  const camera = computeFocusCameraForStar(scene, { ...PANORAMA_3D_HOME_CAMERA, zoom: 1.65 }, person, 1120, 560);
  const focused = projectPanorama3DFrame({ scene, camera, width: 1120, height: 560 });
  const found = focused.stars.find(s => s.star.nodeId === person.nodeId)!;
  assert(Math.abs(found.x - 560) < 2 && Math.abs(found.y - 282.8) < 2, 'Pin an unassigned employee without inventing a team');
  assert.equal(camera.focusTeamId, null);
  assert.equal(frame.memberLabels.length, 0, 'Macro Zoom Out must render 0 individual employee labels');

  const d1ProjectedRadii = new Set(frame.stars.filter(ps => ps.star.gradeRank === 1).map(ps => ps.r.toFixed(4)));
  assert.equal(d1ProjectedRadii.size, 1, 'Every D1 star must render with identical projected radius');

  // Silent planets must have 0 lines in sunPlanetLinks
  const starById = new Map(scene.stars.map(s => [s.nodeId, s]));
  for (const sp of scene.sunPlanetLinks) {
    const planet = starById.get(sp.planetNodeId);
    assert.ok(planet, 'Linked planet must exist');
    assert.equal(planet.isInteracting, true, 'Silent non-interacting planets must NEVER emit Sun-Planet lines');
  }
  const silentPlanets = scene.stars.filter(s => !s.isUngrouped && !s.isSunAnchor && !s.isInteracting);
  assert(silentPlanets.length > 100);
  const linkedPlanetIds = new Set(scene.sunPlanetLinks.map(l => l.planetNodeId));
  for (const sp of silentPlanets) {
    assert.equal(linkedPlanetIds.has(sp.nodeId), false);
  }

  // Organic continuous distribution: central galactic corridor (-0.30 <= x <= 0.30) contains bridging stars (no dead black chasm!)
  const centralBridgeStars = scene.stars.filter(s => s.pos.x >= -0.30 && s.pos.x <= 0.30);
  assert(centralBridgeStars.length >= 45, `Expected continuous central star bridge, got ${centralBridgeStars.length}`);
  assert(frame.arcs.length >= 2, 'Cross-department live collaboration light-arcs should stitch distant star-systems');
});

await test('restrained single-system hover ("其他不用highlight") focuses ONLY the hovered star-system and buildPanoramaClusterSummary populates float-card & drawer metrics', () => {
  const { members, orgData, events, requirements } = build583Fixture();
  const scene = buildPanorama3DScene({ members, orgData, liveFlowEvents: events });
  const frame = projectPanorama3DFrame({
    scene,
    camera: PANORAMA_3D_HOME_CAMERA,
    width: 1120,
    height: 560,
    requirements,
  });

  const focus = computePanorama3DFocus(scene, {
    hoveredTeamId: 'd-tmwork',
    statusFilter: 'all',
    searchQuery: '',
  });
  assert.equal(focus.active, true);
  assert.equal(focus.isHoverOnly, true);
  assert.deepEqual([...focus.highlightedTeamIds], ['d-tmwork'], 'Hover must focus ONLY the single hovered star-system');
  assert.equal(focus.highlightedTeamIds.has('d-tmwork-fe'), false, 'Child L3 star-systems must NOT cascade-highlight on hover');
  assert.equal(focus.highlightedTeamIds.has('d-tmwork-be'), false, 'Child L3 star-systems must NOT cascade-highlight on hover');
  assert.equal(focus.highlightedTeamIds.has('d-tmai:direct'), false, 'Parent L1 star-system must NOT cascade-highlight on hover');
  assert.equal(focus.highlightedTeamIds.has('d-anet-cli'), false);
  assert.equal(focus.matchedCount, 24, 'Only direct members of the single hovered star-system are in hover focus');

  const summary = buildPanoramaClusterSummary({
    scene,
    frame,
    teamId: 'd-tmwork',
    members,
    requirements,
    liveFlowEvents: events,
  });
  assert.ok(summary);
  assert.equal(summary.orgLevel, 2);
  assert.equal(summary.displayName, 'TMWork');
  assert.equal(summary.parentDisplayName, 'TMAI');
  assert.equal(summary.commanderGrade, 'D3');
  assert.equal(summary.totalCount, 52);
  const rail = buildPanoramaClusterSummary({ scene, teamId: 'd-tmwork', members, requirements, liveFlowEvents: events });
  assert.deepEqual(rail?.members, summary.members, 'docked roster must be independent of camera animation');
  assert.deepEqual(rail?.liveFlows, summary.liveFlows);
  assert.equal(summary.l3SubGroupCount, 2);
  assert.equal(summary.subTeams.length, 2);
  assert.equal(summary.activeTasks.length, 1);
  assert.equal(summary.activeTasks[0].code, '#6426');
  assert.equal(summary.liveFlows.length, 1);
  // Roster sorted strictly D4 -> D3 -> D2 -> D1
  assert.equal(summary.members[0].grade, 'D3');
  assert.equal(summary.members[1].grade, 'D2');
  assert.equal(summary.members[summary.members.length - 1].grade, 'D1');
});

await test('click Fly-In centers star-system beside drawer, transitions through Semantic Zoom stages with 0 label overlap, and resets cleanly', () => {
  const { members, orgData, events, requirements } = build583Fixture();
  const scene = buildPanorama3DScene({ members, orgData, liveFlowEvents: events });
  const width = 1120;
  const height = 560;
  const drawerRightPx = 310;

  const outFrame = projectPanorama3DFrame({
    scene,
    camera: PANORAMA_3D_HOME_CAMERA,
    width,
    height,
    requirements,
  });

  // Hit-testing TMWork's projected center at Zoom Out hits the TMWork team cluster
  const tmworkProj = outFrame.teams.find(t => t.team.id === 'd-tmwork')!;
  const hit = hitTestPanorama3D(outFrame, tmworkProj.x, tmworkProj.y);
  assert.ok(hit && hit.kind === 'team');
  assert.equal(hit.team.team.id, 'd-tmwork');

  // Compute Fly-In camera for TMWork next to the right-side Department Detail Drawer
  const flyCam = computeFlyInCameraForCluster(scene, 'd-tmwork', width, height, { drawerRightPx });
  assert.equal(flyCam.focusTeamId, 'd-tmwork');
  assert(flyCam.zoom >= 1.75 && flyCam.zoom <= 2.3);

  const midFrame = projectPanorama3DFrame({
    scene,
    camera: flyCam,
    width,
    height,
    requirements,
  });
  assert.equal(midFrame.zoomStage, 'mid');
  assert(midFrame.lodT > 0.5);
  assert(midFrame.memberLabels.length >= 4, 'Semantic Zoom Mid stage must reveal leader & active member names');
  assert(midFrame.memberLabels.some(ml => ml.taskChip?.includes('#6426')), 'Active task chip must appear on focused owner');

  // Focused star-system is centered in the visible left stage (avoiding the right 310px drawer!)
  const focusedProj = midFrame.teams.find(t => t.team.id === 'd-tmwork')!;
  const expectedStageCenter = (width - drawerRightPx) * 0.49;
  assert(
    Math.abs(focusedProj.x - expectedStageCenter) < 95,
    `Expected focused cluster near visible stage center ${expectedStageCenter}, got ${focusedProj.x}`,
  );

  const railCam = computeFlyInCameraForCluster(scene, 'd-tmwork', width, height);
  const railFrame = projectPanorama3DFrame({ scene, camera: railCam, width, height, requirements, docked: true });
  const railTeam = railFrame.teams.find(t => t.team.id === 'd-tmwork')!;
  assert(Math.abs(railTeam.x - width * 0.49) < 95, 'a docked panel must leave the full map available');
  assert(Math.abs(railTeam.x - focusedProj.x - drawerRightPx * 0.49) < 2);

  // Surrounding unrelated star-systems gently recede into depth-of-field while focused stars stay vivid
  const focusedStar = midFrame.stars.find(s => s.star.teamId === 'd-tmwork' && s.star.gradeRank === 3)!;
  const distantStar = midFrame.stars.find(s => s.star.teamId === 'd-anet-core' && s.star.gradeRank === 3)!;
  assert(focusedStar.alpha > distantStar.alpha * 1.8, 'Non-focused star-systems must recede into soft background depth-of-field');

  // Verify 0 AABB overlap among all visible member labels in Semantic Zoom In (2.6x)
  const inFrame = projectPanorama3DFrame({
    scene,
    camera: { ...flyCam, zoom: 2.6 },
    width,
    height,
    requirements,
  });
  assert.equal(inFrame.zoomStage, 'in');
  assert(inFrame.memberLabels.length >= midFrame.memberLabels.length);
  for (let i = 0; i < inFrame.memberLabels.length; i++) {
    for (let j = i + 1; j < inFrame.memberLabels.length; j++) {
      const a = inFrame.memberLabels[i];
      const b = inFrame.memberLabels[j];
      const overlapX = Math.abs(a.x - b.x) < (a.w + b.w) * 0.5;
      const overlapY = Math.abs(a.y - b.y) < (a.h + b.h) * 0.5;
      assert.equal(overlapX && overlapY, false, `Member labels overlapped: ${a.nameText} vs ${b.nameText}`);
    }
  }
});

await test('a pair keeps every seat, removes third parties and distinguishes stopped work', () => {
  const { members, orgData, events } = build583Fixture();
  const scene = buildPanorama3DScene({ members, orgData, liveFlowEvents: events });
  const frame = projectPanorama3DFrame({ scene, width: 1410, height: 764, camera: PANORAMA_3D_HOME_CAMERA });
  const a = events[0].from_node_id, b = events[0].to_node_id;
  assert.equal(pairFrame(frame, { nodeAId: a, nodeBId: null }), frame);
  for (const [nodeAId, nodeBId] of [[a, b], [b, a]]) {
    const pair = pairFrame(frame, { nodeAId, nodeBId });
    assert.equal(pair.stars, frame.stars);
    assert.equal(pair.teams, frame.teams);
    assert.equal(pair.sunPlanetLinks.length, 0);
    assert.deepEqual(pair.arcs.map(arc => arc.id), ['ev-cross-1']);
    assert.equal(featuredExchange(pair, events, Date.parse('2026-12-19T09:49:00Z'))?.edgeId, 'ev-cross-1');
  }
  assert.equal(pairFrame(frame, { nodeAId: a, nodeBId: events[1].to_node_id }).arcs.length, 0);
  assert.equal(frame.arcs.length, 2);
  assert.deepEqual([...stoppedTransfers([{ ...events[0], status: 'failed' }, events[1]], [])], ['ev-cross-1']);
});

await test('a reply between adjacent teammates stays visible and points back to the requester', () => {
  const { members, orgData, events } = build583Fixture();
  const [sender, recipient] = members.filter(m => m.departmentId === 'd-mes');
  const reply = {
    ...events[1], task_id: 'near', from_node_id: sender.nodeId, from_name: sender.alias,
    to_node_id: recipient.nodeId, to_name: recipient.alias, reply_preview: 'Inventory checked', deliverables: [],
  };
  const scene = buildPanorama3DScene({ members, orgData, liveFlowEvents: [reply] });
  // Fix the spacing independently of the department layout algorithm.
  const a = scene.stars.find(s => s.nodeId === sender.nodeId)!;
  const b = scene.stars.find(s => s.nodeId === recipient.nodeId)!;
  b.pos = { ...a.pos, x: a.pos.x + .04 };
  const frame = projectPanorama3DFrame({ scene, width: 863, height: 530, camera: PANORAMA_3D_HOME_CAMERA });
  const pick = featuredExchange(frame, [reply], Date.parse('2026-12-19T09:49:00Z'));
  assert(pick);
  assert.deepEqual([pick.from.nodeId, pick.to.nodeId, pick.item.summary], [b.nodeId, a.nodeId, 'Inventory checked']);
  const { points } = frame.arcs[0];
  const start = points[0], end = points[points.length - 1];
  const distance = Math.hypot(end.x - start.x, end.y - start.y);
  assert(distance > 0 && points.every(p => Math.hypot(p.x - start.x, p.y - start.y) <= distance * 1.05),
    'a short exchange must not loop over other seats');
  assert.equal(featuredExchange(frame, [], Date.now()), undefined);
});

await test('a still featured arrow clears the light label mask without snapping live motion', () => {
  const { members, orgData, events } = build583Fixture();
  const scene = buildPanorama3DScene({ members, orgData, liveFlowEvents: events });
  const frame = projectPanorama3DFrame({ scene, width: 1410, height: 764, camera: PANORAMA_3D_HOME_CAMERA });
  const arc = { ...frame.arcs[0], points: [{ x: 0, y: 0 }, { x: 300, y: 0 }] };
  const label = { x: 132, y: 24, half: 22, halfHeight: 14 };
  const trace = { arc, alpha: 1, day: true, featured: true, headings: [label] };
  const phase = tracePhase(null, 0, trace);
  assert(Math.abs(tracePoint(arc.points, phase).x - label.x) >= label.half + 13);
  assert(Math.abs(phase - .44) <= .121);
  assert.equal(tracePhase(null, 0, { ...trace, day: false }), .44);
  assert.equal(tracePhase(null, 0, { ...trace, featured: false }), .44);
  assert.equal(tracePhase(null, 0, { ...trace, headings: [] }), .44);
  assert.equal(tracePhase(null, 0, { ...trace, headings: [{ ...label, half: 300 }] }), .44);
  assert.equal(tracePhase(1.2, 0, trace), .5);
});

await test('featured work uses actual sender direction, readable room and current employee identities', () => {
  const { members, orgData, events } = build583Fixture();
  const scene = buildPanorama3DScene({ members, orgData, liveFlowEvents: events });
  const frame = projectPanorama3DFrame({ scene, width: 1410, height: 764, camera: PANORAMA_3D_HOME_CAMERA });
  const now = Date.parse('2026-12-19T09:49:00Z');
  const exchange = featuredExchange(frame, events, now);
  assert(exchange);
  assert.equal(exchange.item.phase, 'delivery');
  const other = featuredExchange(frame, events, now, events[0].task_id);
  assert(other && other.edgeId === events[0].task_id && other.edgeId !== exchange.edgeId);
  assert.equal(featuredExchange(frame, events, now, 'unavailable'), undefined);
  assert.equal(featuredExchange(frame, events, now + 900_000, other.edgeId), undefined);
  assert.equal(featuredExchange(frame, [{ ...events[0], from_node_id: null }, events[1]], now, other.edgeId), undefined);
  assert.equal(exchange.from.nodeId, events[1].to_node_id);
  assert.equal(exchange.to.nodeId, events[1].from_node_id);
  assert.equal(featuredExchange(frame, events, now + 900_000), undefined);
  assert.equal(featuredExchange(frame, [{ ...events[1], from_node_id: null }], now), undefined);
  assert.equal(featuredExchange(frame, [{ ...events[1], to_node_id: events[1].from_node_id }], now), undefined);
  assert.equal(featuredExchange({ ...frame, arcs: [] }, events, now), undefined);
  assert.equal(featuredExchange(frame, events, now - 3600_000), undefined);
  const position = exchangePosition(frame);
  assert(position);
  const labels = exchangeLabels(frame, exchange);
  assert.equal(labels.length, 2);
  // A portrait above the star fits the empty space, but its leader would
  // cross the team title. Prefer the gap below, without losing the avatar.
  const testStars = [exchange.from, exchange.to].map((star, i) => ({
    ...frame.stars.find(s => s.star === star)!, x: 300 + i * 400, y: 320,
  }));
  const clear = exchangeLabels({
    ...frame, stars: testStars, arcs: [], teams: [],
    domains: [{ ...frame.domains[0], showLabel: true, labelX: 300, labelY: 289 }],
  }, exchange);
  assert.equal(clear.length, 2);
  assert(clear[0].top > 320);
  assert(clear[0].width >= Math.min(178, 40 + Array.from(exchange.from.displayName).length * 9));
  assert.deepEqual(clear[0].segments, [{ start: 0, stop: 1 }]);
  const crowded = exchangeLabels({
    ...frame, stars: testStars, arcs: [], teams: [],
    // Wide headings block the left and right escape routes as well.
    domains: [295, 345].map(labelY => ({
      ...frame.domains[0], showLabel: true, labelX: 300, labelY,
      domain: { ...frame.domains[0].domain, name: 'MES'.repeat(12) },
    })),
  }, exchange);
  assert.equal(crowded.length, 2);
  assert.equal(crowded[0].segments.length, 2);
  for (const segment of crowded[0].segments) {
    const distance = Math.abs(crowded[0].top + 14 - 320);
    assert(segment.stop * distance <= 16 || segment.start * distance >= 34);
  }
  for (const l of labels) {
    assert(!frame.stars.some(s => Math.abs(s.x - l.left - l.width / 2) < l.width / 2 + 10
      && Math.abs(s.y - l.top - 14) < 24));
  }
  // Same-team and cross-team handoffs, including dense rings where a
  // fixed list of offsets cannot fit both names. The footer remains the
  // only control if the canvas really has no free space.
  for (const [width, height] of [[1408, 764], [1160, 680], [980, 600]]) {
    const view = projectPanorama3DFrame({ scene, width, height, camera: PANORAMA_3D_HOME_CAMERA });
    for (let i = 0; i < 24; i++) {
      const from = view.stars[(i * 113 + 1) % view.stars.length].star;
      const to = view.stars[(i * 231 + 73) % view.stars.length].star;
      const names = exchangeLabels(view, { ...exchange, from, to });
      assert.deepEqual(names.map(l => l.name), [from.displayName, to.displayName]);
      const [a, b] = names;
      assert(a.left + a.width <= b.left || b.left + b.width <= a.left || Math.abs(a.top - b.top) >= 28);
      for (const l of names) {
        assert(l.left >= 0 && l.left + l.width <= width && l.top >= 0 && l.top + 28 <= height);
        assert(Math.hypot(l.end - l.x, l.top + 14 - l.y) <= 201);
        assert(!view.stars.some(s => Math.abs(s.x - l.left - l.width / 2) < l.width / 2 + 10
          && Math.abs(s.y - l.top - 14) < 24));
      }
    }
  }
  assert.deepEqual(exchangeLabels({ ...frame, height: 130 }, exchange), []);
  assert.equal(exchangePosition({ ...frame, width: 730 }), undefined);
  const bottom = { ...frame.stars[0], x: frame.width / 2, y: frame.height - 22 };
  assert.equal(exchangePosition({ ...frame, stars: [bottom] }), undefined);
});

await test('1200px window keeps the handoff clear of employees, controls and labels at 100% and 86%', () => {
  const { members, orgData, events } = build583Fixture();
  const scene = buildPanorama3DScene({ members, orgData, liveFlowEvents: events });
  for (const zoom of [1, .86]) {
    const frame = projectPanorama3DFrame({ scene, width: 807, height: 566, camera: { ...PANORAMA_3D_HOME_CAMERA, zoom } });
    const head = exchangeHeadline(frame);
    assert(head && head.height >= 34 && head.left >= 130 && head.left + head.width <= 807 - 212);
    const edge = frame.height - head.bottom;
    assert(!frame.stars.some(s => s.x >= head.left - 12 && s.x <= head.left + head.width + 12 && s.y - s.r < edge + 8));
    assert.equal(exchangeHeadline({ ...frame, stars: [{ ...frame.stars[0], x: 380, y: 35 }] }), undefined);
    assert.equal(exchangeHeadline({ ...frame, width: 400 }), undefined);
  }
});

await test('a larger presentation gives a short result more room and preserves two lines for long handoffs', () => {
  const short = '夜班排程已更新，预计可完成 360 件。';
  assert.equal(headlineScale(584, 78, short), undefined);
  assert.equal(headlineScale(784, 40, short), undefined);
  let previous = 0;
  for (let height = 51; height <= 98; height++) {
    const single = headlineScale(784, height, short)!;
    assert(!single.wrap && single.size >= previous);
    previous = single.size;
    for (const text of [short, short.repeat(4), 'Night shift schedule updated. '.repeat(4)]) {
      const { portrait, size, leading, wrap, gap, name } = headlineScale(784, height, text)!;
      assert.equal(wrap, text !== short && height >= 65);
      assert(Math.max(portrait, name + 4) + gap + 2 + (size + leading) * (wrap ? 2 : 1) <= height);
      assert(size >= 16);
    }
  }
  assert(previous >= 28);
});

await test('long bilingual handoffs stay at body weight and gain leading on a large screen', () => {
  const text = '核对「MES 产品发展时间线」素材，确认 Smart Space 与 Workbench 的协作关系和首次交付时间。';
  for (const width of [620, 784]) {
    const result = headlineScale(width, 98, '夜班排程已更新')!;
    assert(!result.wrap && result.weight === '500');
    for (const message of [text, 'MES\n上线时间']) {
      const copy = headlineScale(width, 98, message)!;
      assert(copy.wrap && copy.weight === '400');
      assert(copy.size <= 20 && copy.size < result.size);
      assert(copy.leading >= copy.size * .4);
    }
    const tight = headlineScale(width, 64, text)!;
    assert(!tight.wrap && tight.weight === '400' && tight.size <= 20);
  }
});

await test('compact headlines use the second line when it fits without clipping the byline', () => {
  for (const width of [266, 377, 500, 619]) {
    for (let height = 34; height <= 74; height++) {
      const h = compactHeadlineScale(width, height);
      const byline = Math.max(h.portrait, height < 44 ? 14 : 18);
      assert.equal(h.wrap, height >= 65);
      assert.equal(h.weight, '400');
      assert(h.leading >= 4 && h.gap >= 0);
      assert(byline + h.gap + 2 + (h.size + h.leading) * (h.wrap ? 2 : 1) <= height);
    }
  }
});

await test('laptop handoff fits between legend and camera without covering any employee', () => {
  const { members, orgData, events } = build583Fixture();
  const scene = buildPanorama3DScene({ members, orgData, liveFlowEvents: events });
  for (const [width, height] of [[924, 536], [863, 488]]) {
    const frame = projectPanorama3DFrame({ scene, width, height, camera: PANORAMA_3D_HOME_CAMERA });
    const bar = exchangePosition(frame);
    assert(bar, `missing handoff at ${width}×${height}`);
    assert(bar.left >= 340 && bar.left + bar.width <= width - 185);
    assert(bar.height >= 32 && bar.width >= 290);
    assert(!frame.stars.some(s => s.x >= bar.left - 12 && s.x <= bar.left + bar.width + 12
      && s.y + s.r + 8 > height - bar.bottom - bar.height));
  }
});

await test('only an actual transfer with matching endpoint IDs opens a task from its curve', () => {
  const { members, orgData, events } = build583Fixture();
  const scene = buildPanorama3DScene({ members, orgData, liveFlowEvents: events });
  const frame = projectPanorama3DFrame({ scene, width: 980, height: 600, camera: PANORAMA_3D_HOME_CAMERA });
  const event = events[1];
  const [arc] = inspectableRoutes(frame, [event]);
  assert.equal(arc.fromNodeId, event.to_node_id);
  assert.equal(arc.toNodeId, event.from_node_id);
  assert.deepEqual(inspectableRoutes(frame, []), []);
  assert.deepEqual(inspectableRoutes(frame, [{ ...event, to_node_id: null }]), []);
  assert.deepEqual(inspectableRoutes(frame, [{ ...event, from_node_id: 'somebody-else' }]), []);
  const line = { ...arc, points: [{ x: 8, y: 24 }, { x: 8, y: 24 }, { x: 60, y: 2 }, { x: 96, y: 24 }] };
  const crossing = { ...line, id: 'other', points: [{ x: 0, y: 13 }, { x: 100, y: 13 }] };
  assert.equal(routeAt([line], 34, 15), line);
  assert.equal(routeAt([line], 34, 24), undefined);
  assert.equal(routeAt([line], -1, 24), undefined);
  assert.equal(routeAt([line, crossing], 34, 13, 'other'), crossing);
  assert.equal(routeAt([line, crossing], 34, 16, 'other'), line);
  const visible = { ...arc, points: [{ x: 100, y: 100 }, { x: 200, y: 300 }] };
  const clipped = { ...arc, points: [{ x: -10, y: 100 }, { x: 200, y: 300 }] };
  const underFilter = { ...arc, points: [{ x: 100, y: 100 }, { x: 910, y: 25 }] };
  const underZoom = { ...arc, points: [{ x: 100, y: 100 }, { x: 920, y: 570 }] };
  assert.deepEqual(visibleExchangeRoutes({ ...frame, arcs: [clipped, visible, underFilter, underZoom] }), [visible]);
});

await test('hover reuses only the same stationary terrain, never a travel pass or a restored bitmap', () => {
  const scene = buildPanorama3DScene({ members: [] });
  const frame = projectPanorama3DFrame({ scene, width: 1920, height: 1000, camera: PANORAMA_3D_HOME_CAMERA });
  const painted: number[] = [], shown: number[] = [];
  const scratch = Object.assign(new EventTarget(), { width: 0, height: 0 });
  const ctx = {
    canvas: scratch, setTransform() {},
    createRadialGradient: () => ({ addColorStop() {} }),
    fillRect: () => painted.push(scratch.width),
  };
  const target = {
    canvas: { ownerDocument: { createElement: () => ({ getContext: () => ctx }) } },
    drawImage: () => shown.push(scratch.width),
  } as unknown as CanvasRenderingContext2D;
  paintBackdrop(target, frame, false, false);
  paintBackdrop(target, frame, false, false);
  paintBackdrop(target, frame, true, false);
  paintBackdrop(target, frame, true, true);
  paintBackdrop(target, frame, true, false);
  const shifted = { ...frame };
  paintBackdrop(target, shifted, true, false);
  scratch.dispatchEvent(new Event('contextrestored'));
  paintBackdrop(target, shifted, true, false);
  assert.deepEqual(painted, [1440, 1440, 160, 1440, 1440, 1440]);
  assert.deepEqual(shown, [1440, 1440, 1440, 160, 1440, 1440, 1440]);
  const warm = { center: '#211d19', middle: '#141210', edge: '#100e0c', tint: '#f0b36a' };
  paintBackdrop(target, shifted, false, false, warm);
  paintBackdrop(target, shifted, false, false, warm);
  paintBackdrop(target, shifted, false, false);
  assert.equal(painted.length, 8, 'reuse the matching sky but repaint when returning to classic blue');
});

await test('presentation shows the existing roster and caches light without adding work on hover', () => {
  const { members, orgData } = build583Fixture();
  const scene = buildPanorama3DScene({ members, orgData });
  const frame = projectPanorama3DFrame({ scene, width: 1920, height: 1000, camera: PANORAMA_3D_HOME_CAMERA });
  const before = frame.stars.map(p => [p.star.nodeId, p.x, p.y, p.r, p.alpha]);
  const fills: number[] = [];
  const scratch = Object.assign(new EventTarget(), { width: 0, height: 0 });
  const ctx = {
    canvas: scratch, setTransform() {}, createRadialGradient: () => ({ addColorStop() {} }),
    fillRect: () => fills.push(scratch.width),
  };
  const target = { canvas: { ownerDocument: { createElement: () => ({ getContext: () => ctx }) } }, drawImage() {} } as unknown as CanvasRenderingContext2D;
  paintBackdrop(target, frame, false, false, STAGE_SKY);
  const first = fills.length;
  assert.ok(first > 1);
  paintBackdrop(target, frame, false, false, STAGE_SKY);
  assert.equal(fills.length, first);
  paintBackdrop(target, frame, false, true, STAGE_SKY);
  assert.ok(fills.length - first < first);
  assert.equal(fills.at(-1), 160);
  assert.ok(frame.stars.some(p => stageOpacity(p, true) > p.alpha));
  for (const p of frame.stars) {
    assert.equal(stageOpacity(p, false), p.alpha);
    if (!p.star.isUngrouped || p.star.visualStatus === 'offline') assert.equal(stageOpacity(p, true), p.alpha);
  }
  assert.deepEqual(frame.stars.map(p => [p.star.nodeId, p.x, p.y, p.r, p.alpha]), before);
});

await test('team relief closes each footprint and its holes, including the edge of the viewport', () => {
  const field = new Float32Array(10 * 7);
  assert.deepEqual(coastlines(field, 10, .5, 4), []);
  for (let y = 1; y < 6; y++) for (let x = 1; x < 6; x++) field[y * 10 + x] = 1;
  field[33] = 0;
  field[38] = 1;
  const rings = coastlines(field, 10, .5, 4);
  assert.deepEqual(rings.map(r => r.length).sort((a, b) => a - b), [4, 4, 20]);
  assert.equal(Math.min(...rings.flat().map(p => p.x)), -2);
  for (const ring of rings) for (const [i, pt] of ring.entries()) {
    const q = ring[(i + 1) % ring.length];
    assert(Math.hypot(pt.x - q.x, pt.y - q.y) <= Math.SQRT2 * 4);
  }
});

await test('light follows each projected event from sender to recipient without altering star geometry', () => {
  const { members, orgData, events } = build583Fixture();
  const scene = buildPanorama3DScene({ members, orgData, liveFlowEvents: events });
  const frame = projectPanorama3DFrame({ scene, width: 980, height: 600, camera: PANORAMA_3D_HOME_CAMERA });
  const byId = new Map(frame.stars.map(s => [s.star.nodeId, s]));
  assert(frame.arcs.length > 0);
  for (const { points, fromNodeId, toNodeId } of frame.arcs) {
    const a = byId.get(fromNodeId)!;
    const b = byId.get(toNodeId)!;
    assert.deepEqual(tracePoint(points, -0.1), { x: a.x, y: a.y });
    assert.deepEqual(tracePoint(points, 1), { x: b.x, y: b.y });
  }
  assert.deepEqual(tracePoint([{ x: 0, y: 2 }, { x: 8, y: 6 }], 0.25), { x: 2, y: 3 });
  const phases = members.map(m => lightPhase(m.nodeId));
  assert(phases.every(p => p >= 0 && p < 1));
  assert.deepEqual(phases, members.map(m => lightPhase(m.nodeId)));
  assert.equal(new Set(phases.map(p => Math.floor(p * 12))).size, 12);
});

await test('the gateway stays beside Work without moving any employees or changing the drill target', () => {
  const { members, orgData } = build583Fixture();
  const siblings = ['TMWork', '平台', '研发', '基础设施', '交付', '客户端', '支持', '工具', '数据', '设计', 'TMAI网关团队'];
  const root = orgData.departments[0];
  orgData.departments = [root, ...siblings.map((name, i) => ({
    ...root, id: 'team' + i, name, parent_id: root.id, sort: i,
  }))];
  const people = members.slice(0, 146).map((m, i) => ({
    ...m, departmentId: 'team' + (i < 50 ? 0 : i < 140 ? 1 + i % 9 : 10),
  }));
  const original = JSON.stringify(orgData);
  const scene = buildPanorama3DScene({ members: people, orgData });
  const work = scene.teams.find(t => t.id === 'team0')!;
  const gateway = scene.teams.find(t => t.id === 'team10')!;
  const distance = (t: typeof work) => Math.hypot(work.pos.x - t.pos.x, work.pos.y - t.pos.y);
  assert.equal(distance(gateway), Math.min(...scene.teams.filter(t => t.orgLevel === 2 && t !== work).map(distance)));
  assert.equal(gateway.displayLabel, '大模型网关 6');
  assert.equal(gateway.drillDeptId, 'team10');
  assert.equal(gateway.parentTeamId, work.parentTeamId);
  assert.equal(work.subtreeCount, 50);
  for (const [width, height, camera] of [
    [980, 680, PANORAMA_3D_HOME_CAMERA],
    [1030, 404, PANORAMA_3D_HOME_CAMERA],
    // A 976 × 668 window with an expanded task on the bottom shelf.
    [604, 389, { ...PANORAMA_3D_HOME_CAMERA, zoom: 1.1, yaw: 0.7 }],
  ] as const) {
    const frame = projectPanorama3DFrame({ scene, width, height, camera });
    for (const team of [work, gateway]) {
      const badge = frame.teams.find(t => t.team.id === team.id)!;
      assert(badge.showLabel, team.name + ' should be visible at height ' + height);
      const hit = hitTestPanorama3D(frame, badge.labelX, badge.labelY);
      assert(hit?.kind === 'team' && hit.team.team.drillDeptId === team.id);
    }
  }
  assert.equal(JSON.stringify(orgData), original);
});

await test('a short desktop keeps 504 people and 24 clickable names in the visible field', () => {
  const { members, orgData } = build583Fixture();
  orgData.departments = Array.from({ length: 24 }, (_, i) => ({
    ...orgData.departments[0], id: 'g' + i, name: '制造团队', parent_id: null, sort: i,
  }));
  const people = members.slice(0, 504).map((m, i) => ({ ...m, departmentId: 'g' + (i % 24) }));
  const scene = buildPanorama3DScene({ members: people, orgData });
  const width = 909, height = 552;
  const frame = projectPanorama3DFrame({ scene, width, height, camera: PANORAMA_3D_HOME_CAMERA });
  const xs = frame.teams.map(t => t.x);
  assert(Math.max(...xs) - Math.min(...xs) >= 0.7 * width);
  assert.equal(new Set(frame.stars.map(s => s.star.nodeId)).size, people.length);
  assert(frame.stars.every(s => s.x > 10 && s.x < width - 10 && s.y > 48 && s.y < height - 48));
  assert.equal(frame.domains.filter(d => d.showLabel).length, 24);
  for (const d of frame.domains) {
    const hit = hitTestPanorama3D(frame, d.labelX, d.labelY);
    assert(hit?.kind === 'team' && hit.team.team.id === d.domain.coreTeamId);
  }
});

await test('parents without direct staff open their real subtree without inventing a D4 lead', () => {
  const { members, orgData } = build583Fixture();
  const people = members.filter(m => ['d-tmwork-fe', 'd-tmwork-be'].includes(m.departmentId ?? ''));
  const scene = buildPanorama3DScene({ members: people, orgData });
  assert.equal(scene.stars.length, people.length);
  assert(!scene.stars.some(s => s.gradeRank === 4));
  const frame = projectPanorama3DFrame({ scene, width: 924, height: 588, camera: PANORAMA_3D_HOME_CAMERA });
  const root = frame.domains[0];
  const hit = hitTestPanorama3D(frame, root.labelX, root.labelY);
  assert(hit?.kind === 'team');
  const details = buildPanoramaClusterSummary({ scene, frame, members: people, teamId: hit.team.team.id });
  assert.equal(details?.totalCount, people.length);
  assert.equal(details?.commanderMember, null);
  assert.equal(details?.team.drillDeptId, 'd-tmai');
});

await test('a flat 50-team map keeps all 507 hit targets but drops overlapping headings', () => {
  const { members, orgData } = build583Fixture();
  orgData.departments = Array.from({ length: 50 }, (_, i) => ({
    ...orgData.departments[0], id: 'flat' + i, name: 'Team ' + i, parent_id: null, sort: i,
  }));
  const nodes = members.slice(0, 507).map((m, i) => ({ ...m, departmentId: 'flat' + i % 50 }));
  const scene = buildPanorama3DScene({ members: nodes, orgData });
  const frame = projectPanorama3DFrame({ scene, width: 836, height: 504, camera: PANORAMA_3D_HOME_CAMERA });
  const headings = frame.domains.filter(d => d.showLabel);
  assert.equal(frame.domains.length, 50);
  assert.equal(new Set(frame.stars.map(s => s.star.nodeId)).size, 507);
  assert(headings.length > 0 && headings.length < frame.domains.length);
  for (const h of headings) {
    assert(!frame.stars.some(s => Math.abs(s.x - h.labelX) < 24 && Math.abs(s.y - h.labelY) < s.r + 6));
  }
  // The dust used to form a straight line because x/y had correlated seeds.
  assert(scene.ambientDust.some(p => p.x > 0.3 && p.y < -0.5));
  assert(scene.ambientDust.some(p => p.x > 0.3 && p.y > 0.5));
});

await test('light panorama reserves space for every dot, label and footer without moving the night scene', () => {
  const { members, orgData, events, requirements } = build583Fixture();
  const scene = buildPanorama3DScene({ members, orgData, liveFlowEvents: events });
  const original = scene.teams.map(t => t.displayLabel);
  for (const [width, height, zoom] of [[924, 695, 1], [924, 695, 1.63], [650, 445, 3.2], [1550, 900, 1]]) {
    const input = { scene, camera: { ...PANORAMA_3D_HOME_CAMERA, zoom }, width, height, requirements };
    const frame = projectPanorama3DFrame({ ...input, paper: true });
    const night = projectPanorama3DFrame(input);
    assert.deepEqual(scene.teams.map(t => t.displayLabel), original);
    assert.equal(night.labelBoxes, undefined);
    assert.equal(frame.stars.length, members.length);
    assert.deepEqual(frame.stars, night.stars);
    assert(frame.teams.every(t => !t.team.displayLabel.startsWith('↳')));
    if (zoom === 1) assert(frame.domains.some(d => d.showLabel));
    for (const name of frame.memberLabels) {
      const hit = hitTestPanorama3D(frame, name.x, name.y);
      assert(hit.kind === 'star' && hit.star.star.nodeId === name.nodeId);
    }
    const boxes = frame.labelBoxes!;
    assert.equal(boxes.length, frame.domains.filter(d => d.showLabel).length + frame.teams.filter(t => t.showLabel).length
      + frame.memberLabels.length + Number(!!frame.ungroupedCaption));
    for (const [i, b] of boxes.entries()) {
      assert(b.y + b.h / 2 <= height - 58);
      assert(b.y - b.h / 2 >= 50 || b.x + b.w / 2 <= width - 398);
      assert(!frame.stars.some(p => Math.abs(b.x - p.x) < b.w / 2 + p.r && Math.abs(b.y - p.y) < b.h / 2 + p.r));
      assert(!boxes.slice(0, i).some(p => Math.abs(b.x - p.x) < (b.w + p.w) / 2 && Math.abs(b.y - p.y) < (b.h + p.h) / 2));
    }
  }
});

await test('light team footprints follow only their own members and survive zoom without decorative groups', () => {
  const { members, orgData } = build583Fixture();
  const scene = buildPanorama3DScene({ members, orgData });
  const frame = projectPanorama3DFrame({ scene, paper: true, width: 1240, height: 790, camera: PANORAMA_3D_HOME_CAMERA });
  const areas = paperTeams(frame);
  assert(areas.length > 2);
  assert.equal(areas.length, new Set(areas.map(a => a.id)).size);
  for (const a of areas) {
    assert.equal(a.working, frame.stars.some(s => s.star.teamId === a.id && s.star.visualStatus === 'working'));
    assert.match(a.path, /^M[Q0-9. -]+Z$/);
    assert(frame.stars.filter(s => s.star.teamId === a.id && !s.star.isUngrouped).length > 1);
  }
  const others = frame.stars.filter(s => !s.star.isUngrouped && s.star.teamId !== areas[0].id);
  assert.deepEqual(paperTeams({ ...frame, stars: others }), areas.slice(1));
  const zoomed = projectPanorama3DFrame({ scene, paper: true, width: 1240, height: 790, camera: { ...frame.camera, zoom: 1.63 } });
  assert(paperTeams(zoomed).some(a => areas.some(b => a.id === b.id && a.path !== b.path)));
  assert.deepEqual(paperTeams({ ...frame, stars: [frame.stars[0]] }), []);
});

await test('working filter and zoom offer bounded, clickable live tasks without moving the roster', () => {
  const { members, orgData, events, requirements } = build583Fixture();
  const scene = buildPanorama3DScene({ members, orgData, liveFlowEvents: events });
  // Include obsolete descriptions too. The projected status must win.
  const liveTasks = new Map(members.map(m => [m.nodeId, '核对班次 ' + m.nodeId]));
  const base = { scene, camera: PANORAMA_3D_HOME_CAMERA, width: 1350, height: 780, requirements, paper: true };
  const idle = projectPanorama3DFrame(base);
  assert.deepEqual(projectPanorama3DFrame({ ...base, liveTasks }).memberLabels, []);
  assert.deepEqual(projectPanorama3DFrame({ ...base, workOnly: true, liveTasks, paper: false }).memberLabels, []);
  assert.deepEqual(projectPanorama3DFrame({ ...base, workOnly: true }).memberLabels, []);
  for (const [zoom, workOnly] of [[1, true], [2.67, false]] as const) {
    const frame = projectPanorama3DFrame({ ...base, camera: { ...base.camera, zoom }, workOnly, liveTasks });
    if (workOnly) assert.deepEqual(frame.stars, idle.stars);
    const cards = frame.memberLabels.filter(m => m.liveTask);
    assert(cards.length > 0 && cards.length <= 6);
    for (const card of cards) {
      assert.equal(card.status, 'working');
      assert.equal(card.taskChip, liveTasks.get(card.nodeId));
      assert(card.y + card.h / 2 <= base.height - 58);
      const hit = hitTestPanorama3D(frame, card.x, card.y);
      assert(hit.kind === 'star' && hit.liveTask && hit.star.star.nodeId === card.nodeId);
      for (const other of frame.memberLabels) {
        if (other === card) continue;
        assert(Math.abs(other.x - card.x) * 2 >= card.w + other.w || Math.abs(other.y - card.y) * 2 >= card.h + other.h);
      }
      for (const [point, radius] of frame.portraits ?? []) {
        assert(Math.abs(point.x - card.x) >= card.w / 2 + radius || Math.abs(point.y - card.y) >= card.h / 2 + radius);
      }
    }
  }
});

await test('588 employees start as points, then bounded photos share the map hit test on both themes', () => {
  const { members, orgData, events, requirements } = build583Fixture();
  for (let i = 0; i < 5; i++) members.push({ ...members[i], nodeId: 'extra-' + i, alias: 'extra-' + i });
  const scene = buildPanorama3DScene({ members, orgData, liveFlowEvents: events });
  const project = (paper: boolean, zoom: number) => projectPanorama3DFrame({
    scene, width: 1476, height: 960, camera: { ...PANORAMA_3D_HOME_CAMERA, zoom }, requirements, paper,
  });
  for (const paper of [true, false]) {
    for (const zoom of [1, 1.31, 1.35, 2.65, 3.2, 1]) {
      const frame = project(paper, zoom);
      assert.equal(frame.stars.length, 588);
      if (zoom < 1.32) {
        assert.equal(frame.portraits, undefined, 'no photo plan at overview or after reset');
        continue;
      }
      const photos = frame.portraits;
      assert(photos && photos.size > 0 && photos.size <= (zoom >= 2.15 ? 36 : 20));
      for (const [point, r] of photos) {
        assert(frame.stars.includes(point));
        assert(r >= 9 && r <= 18);
        const hit = hitTestPanorama3D(frame, point.x + r - .5, point.y);
        assert(hit?.kind === 'star' && hit.star === point);
        for (const label of frame.memberLabels) {
          assert(Math.abs(point.x - label.x) >= r + label.w / 2 || Math.abs(point.y - label.y) >= r + label.h / 2);
        }
        for (const other of frame.stars) {
          if (point === other) continue;
          assert(Math.hypot(point.x - other.x, point.y - other.y) >= r + (photos.get(other) ?? other.r));
        }
      }
    }
  }
});

await test('selected and busy employees get priority, with no off-screen or cross-team portraits', () => {
  const scene = buildPanorama3DScene(build583Fixture());
  const ref = projectPanorama3DFrame({ scene, width: 900, height: 600, camera: PANORAMA_3D_HOME_CAMERA }).stars[0];
  const employee = (id: string, x: number, working = false) => ({
    ...ref, x, y: 164, r: 3, star: { ...ref.star, nodeId: id, teamId: 'one', isUngrouped: false,
      isInteracting: false, visualStatus: working ? 'working' as const : 'online' as const },
  });
  const a = employee('a', 100);
  const b = employee('b', 121, true);
  const adjacent = employee('c', 304);
  adjacent.star.teamId = 'two';
  const group = [a, b, adjacent, employee('cropped', 510), employee('covered', 209)];
  const arrange = (priority?: Set<string>) => placePortraits(group, 500, 350, 1.35, new Set(['one']),
    [{ x: 205, y: 160, w: 100, h: 24 }], priority);
  assert.deepEqual([...arrange().keys()], [b]);
  assert.deepEqual([...arrange(new Set(['a'])).keys()], [a]);
});

console.log(`ALL ${passed}/${passed} checks passed (studio-panorama-3d v4)`);
