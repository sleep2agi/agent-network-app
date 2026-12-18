// #6426 (parent #6424, design #90139 & #90148) — Unit tests for the 3D non-circular
// sub-team constellation engine (generic auto-split, >=24px cross-cluster solid-dot clearance,
// 3D perspective parallax, search focus at 2x zoom, label-safe 3D Bézier arcs, and >=44px core hit-test).
import assert from 'node:assert/strict';
import type { OrgLiveFlowEdge, OrgLiveFlowEvent } from './org-live-flow';
import type { OrgData } from './org-model';
import type { StudioMember } from './studio-model';
import {
  PANORAMA_3D_CORE_HIT_RADIUS_PX,
  PANORAMA_3D_HOME_CAMERA,
  PANORAMA_3D_LABEL_GAP_PX,
  PANORAMA_3D_MIN_CLEARANCE_PX,
  PANORAMA_3D_PITCH_LIMIT_RAD,
  buildPanorama3DScene,
  clampPanorama3DCamera,
  computeCrossClusterMinClearance,
  computeFocusCameraForStar,
  computePanorama3DFocus,
  hitTestPanorama3D,
  projectPanorama3DFrame,
  resolvePanoramaClusters,
  segmentsIntersectOutsideShared,
} from './studio-panorama-3d';
import { PANORAMA_UNGROUPED_ID } from './studio-panorama-model';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
};

/** Exact 583-node isomorphic fixture matching #90139 (TMAI 215 + ANet 36 + 其他 46 + 特殊通道 1 + 未分组 285 = 583). */
function make583Fixture(): {
  members: StudioMember[];
  orgData: OrgData;
  events: OrgLiveFlowEvent[];
  edges: OrgLiveFlowEdge[];
} {
  const orgData: OrgData = {
    departments: [
      { id: 'dept-tmai', name: 'TMAI', parent_id: null, leader_user_id: 'u1', sort: 1, member_count: 215 },
      { id: 'dept-tmwork', name: 'TMWork', parent_id: 'dept-tmai', leader_user_id: 'u2', sort: 1, member_count: 52 },
      { id: 'dept-tmi', name: 'TM基建', parent_id: 'dept-tmai', leader_user_id: 'u3', sort: 2, member_count: 42 },
      { id: 'dept-mes', name: 'MES系统团队', parent_id: 'dept-tmai', leader_user_id: 'u4', sort: 3, member_count: 21 },
      { id: 'dept-kb-demo', name: '知识库团队（样板间）', parent_id: 'dept-tmai', leader_user_id: 'u5', sort: 4, member_count: 18 },
      { id: 'dept-tmbot', name: 'TMWork云+TMBot', parent_id: 'dept-tmai', leader_user_id: 'u6', sort: 5, member_count: 12 },
      { id: 'dept-portal', name: 'TM门户', parent_id: 'dept-tmai', leader_user_id: 'u7', sort: 6, member_count: 12 },
      { id: 'dept-space', name: 'TM智能体空间', parent_id: 'dept-tmai', leader_user_id: 'u8', sort: 7, member_count: 9 },
      { id: 'dept-kb', name: 'TM知识库', parent_id: 'dept-tmai', leader_user_id: 'u9', sort: 8, member_count: 9 },
      { id: 'dept-sec', name: 'TM安全团队', parent_id: 'dept-tmai', leader_user_id: 'u10', sort: 9, member_count: 8 },
      { id: 'dept-ops', name: 'TMAI评测运维', parent_id: 'dept-tmai', leader_user_id: 'u11', sort: 10, member_count: 8 },
      { id: 'dept-gw', name: 'TMAI网关', parent_id: 'dept-tmai', leader_user_id: 'u12', sort: 11, member_count: 6 },
      { id: 'dept-drive', name: 'TM云盘', parent_id: 'dept-tmai', leader_user_id: 'u13', sort: 12, member_count: 4 },
      { id: 'dept-anet', name: 'ANet', parent_id: null, leader_user_id: 'u14', sort: 2, member_count: 36 },
      { id: 'dept-other', name: '其他', parent_id: null, leader_user_id: 'u15', sort: 3, member_count: 46 },
      { id: 'dept-wenxing', name: '闻星团队', parent_id: 'dept-other', leader_user_id: 'u16', sort: 1, member_count: 24 },
      { id: 'dept-sf', name: 'SF', parent_id: 'dept-other', leader_user_id: 'u17', sort: 2, member_count: 22 },
      { id: 'dept-special', name: '特殊通道', parent_id: null, leader_user_id: null, sort: 4, member_count: 1 },
    ],
    members: [],
  };

  const specs: Array<{ deptId: string | null; count: number; prefix: string }> = [
    { deptId: 'dept-tmwork', count: 52, prefix: 'tmwork' },
    { deptId: 'dept-tmi', count: 42, prefix: 'tmi' },
    { deptId: 'dept-mes', count: 21, prefix: 'mes' },
    { deptId: 'dept-kb-demo', count: 18, prefix: 'kbdemo' },
    { deptId: 'dept-tmai', count: 14, prefix: 'tmai-direct' },
    { deptId: 'dept-tmbot', count: 12, prefix: 'tmbot' },
    { deptId: 'dept-portal', count: 12, prefix: 'portal' },
    { deptId: 'dept-space', count: 9, prefix: 'space' },
    { deptId: 'dept-kb', count: 9, prefix: 'kb' },
    { deptId: 'dept-sec', count: 8, prefix: 'sec' },
    { deptId: 'dept-ops', count: 8, prefix: 'ops' },
    { deptId: 'dept-gw', count: 6, prefix: 'gw' },
    { deptId: 'dept-drive', count: 4, prefix: 'drive' },
    { deptId: 'dept-anet', count: 36, prefix: 'anet' },
    { deptId: 'dept-wenxing', count: 24, prefix: 'wenxing' },
    { deptId: 'dept-sf', count: 22, prefix: 'sf' },
    { deptId: 'dept-special', count: 1, prefix: 'special' },
    { deptId: null, count: 285, prefix: 'free' },
  ];

  const members: StudioMember[] = [];
  let seq = 1;
  for (const s of specs) {
    for (let i = 0; i < s.count; i++) {
      const id = `n_${String(seq).padStart(4, '0')}`;
      const isFault = seq % 37 === 0;
      const isWorking = !isFault && seq % 6 === 0;
      const isIdle = !isFault && !isWorking && seq % 11 === 0;
      const isOffline = !isFault && !isWorking && !isIdle && seq % 9 === 0;
      members.push({
        nodeId: id,
        alias: `${s.prefix}-${String(i + 1).padStart(3, '0')}`,
        displayName: `${s.prefix.toUpperCase()} ${i + 1}`,
        status: isFault || isOffline ? 'offline' : isWorking ? 'working' : isIdle ? 'idle' : 'online',
        departmentId: s.deptId,
        runtime: 'codex',
        model: 'gpt-5',
        progressPct: isWorking ? 65 : 100,
        code: `AG-${seq}`,
        faultReason: isFault ? 'heartbeat_timeout' : null,
      });
      seq += 1;
    }
  }
  assert.equal(members.length, 583);

  const byPrefix = (p: string) => members.find(m => m.alias.startsWith(p))!;
  const events: OrgLiveFlowEvent[] = [
    {
      task_id: 'ev1',
      from_name: byPrefix('tmwork').alias,
      from_node_id: byPrefix('tmwork').nodeId,
      to_name: byPrefix('tmi').alias,
      to_node_id: byPrefix('tmi').nodeId,
      status: 'running',
      created_at: '2026-12-18T09:10:00Z',
      completed_at: null,
      message_preview: 'infra rollout',
      reply_preview: '',
      deliverables: [],
    },
    {
      task_id: 'ev2',
      from_name: byPrefix('mes').alias,
      from_node_id: byPrefix('mes').nodeId,
      to_name: byPrefix('anet').alias,
      to_node_id: byPrefix('anet').nodeId,
      status: 'replied',
      created_at: '2026-12-18T09:11:00Z',
      completed_at: '2026-12-18T09:12:00Z',
      message_preview: 'deliver PR',
      reply_preview: 'ok',
      deliverables: [{ kind: 'pr', label: '#2174' }],
    },
    {
      task_id: 'ev3',
      from_name: byPrefix('wenxing').alias,
      from_node_id: byPrefix('wenxing').nodeId,
      to_name: byPrefix('sf').alias,
      to_node_id: byPrefix('sf').nodeId,
      status: 'running',
      created_at: '2026-12-18T09:13:00Z',
      completed_at: null,
      message_preview: 'sync spec',
      reply_preview: '',
      deliverables: [],
    },
    {
      task_id: 'ev4',
      from_name: byPrefix('anet').alias,
      from_node_id: byPrefix('anet').nodeId,
      to_name: byPrefix('tmwork').alias,
      to_node_id: byPrefix('tmwork').nodeId,
      status: 'running',
      created_at: '2026-12-18T09:14:00Z',
      completed_at: null,
      message_preview: 'notify release',
      reply_preview: '',
      deliverables: [],
    },
  ];
  const edges: OrgLiveFlowEdge[] = [];
  return { members, orgData, events, edges };
}

test('generic auto-split expands TMAI (13 clusters = 215) & 其他 (闻星 24 + SF 22 = 46), keeps ANet 36, zero double-count', () => {
  const { members, orgData } = make583Fixture();
  const { buckets, domains } = resolvePanoramaClusters(members, orgData);

  const total = buckets.reduce((sum, b) => sum + b.members.length, 0);
  assert.equal(total, 583);

  // TMAI splits into 12 subteams + TMAI直属 = 13 buckets totaling 215
  const tmaiKids = buckets.filter(b => b.parentId === 'dept-tmai');
  assert.equal(tmaiKids.length, 13);
  assert.equal(tmaiKids.reduce((s, b) => s + b.members.length, 0), 215);
  assert(tmaiKids.some(b => b.name === 'TMAI直属' && b.members.length === 14 && b.isDirectRoot));
  assert(tmaiKids.some(b => b.name === 'TMWork' && b.members.length === 52 && b.drillDeptId === 'dept-tmwork'));
  assert(tmaiKids.some(b => b.name === 'MES系统团队' && b.members.length === 21 && b.drillDeptId === 'dept-mes'));
  assert(tmaiKids.some(b => b.name === '知识库团队（样板间）' && b.members.length === 18));

  // 其他 splits into 闻星团队 24 + SF 22
  const otherKids = buckets.filter(b => b.parentId === 'dept-other');
  assert.equal(otherKids.length, 2);
  assert.equal(otherKids.reduce((s, b) => s + b.members.length, 0), 46);

  // ANet stays single root cluster (36), 未分组 stays 285
  assert(buckets.some(b => b.id === 'dept-anet' && b.members.length === 36 && b.parentId === null));
  assert(buckets.some(b => b.id === PANORAMA_UNGROUPED_ID && b.members.length === 285 && b.isUngrouped));

  // Parent domains emitted as halos with real denominators (no duplicate parent cluster!)
  assert.equal(domains.length, 2);
  assert(domains.some(d => d.id === 'dept-tmai' && d.totalCount === 215));
  assert(domains.some(d => d.id === 'dept-other' && d.totalCount === 46));
  assert(!buckets.some(b => b.name === 'TMAI' || b.name === '其他'), 'No duplicate parent cluster core');
});

test('non-circular 3D depth stratification and guaranteed >=24px cross-cluster solid-dot clearance at 1280/1440/1920', () => {
  const { members, orgData, events, edges } = make583Fixture();
  const scene = buildPanorama3DScene({ members, orgData, liveFlowEvents: events, liveFlowEdges: edges });
  const fg = scene.clusters.filter(c => !c.isUngrouped);

  // At least 3 distinct depth strata spanning >= 240 world units
  const zs = fg.map(c => c.center.z);
  assert(Math.max(...zs) - Math.min(...zs) >= 240, `Expected Z spread >= 240, got ${Math.max(...zs) - Math.min(...zs)}`);

  // Verify >= 24px cross-cluster solid-dot edge clearance at BOTH full-window AND actual split-pane canvas sizes!
  for (const [w, h, tag] of [
    [864, 484, '1280x800 split-pane canvas'],
    [978, 584, '1440x900 split-pane canvas'],
    [1280, 800, '1280x800 full'],
    [1440, 900, '1440x900 full'],
    [1920, 1080, '1920x1080 full'],
  ] as const) {
    const frame = projectPanorama3DFrame({ scene, camera: PANORAMA_3D_HOME_CAMERA, width: w, height: h });
    const { minEdgeClearancePx, worstPair } = computeCrossClusterMinClearance(frame);
    console.log(`  [${tag} ${w}x${h}] cross-cluster min solid-dot clearance = ${minEdgeClearancePx.toFixed(2)}px (worst: ${worstPair?.clusterA} <-> ${worstPair?.clusterB})`);
    assert(
      minEdgeClearancePx >= PANORAMA_3D_MIN_CLEARANCE_PX,
      `Expected >=${PANORAMA_3D_MIN_CLEARANCE_PX}px clearance at ${tag} (${w}x${h}), got ${minEdgeClearancePx.toFixed(2)}px (${JSON.stringify(worstPair)})`,
    );
  }
});

test('3D rotation (+35° yaw) yields real perspective parallax & reset reproduces exact home frame', () => {
  const { members, orgData, events, edges } = make583Fixture();
  const scene = buildPanorama3DScene({ members, orgData, liveFlowEvents: events, liveFlowEdges: edges });

  const home = projectPanorama3DFrame({ scene, camera: PANORAMA_3D_HOME_CAMERA, width: 1440, height: 900 });
  const rotCam = clampPanorama3DCamera({ ...PANORAMA_3D_HOME_CAMERA, yaw: PANORAMA_3D_HOME_CAMERA.yaw + (35 * Math.PI) / 180 });
  const rot = projectPanorama3DFrame({ scene, camera: rotCam, width: 1440, height: 900 });
  const reset = projectPanorama3DFrame({ scene, camera: PANORAMA_3D_HOME_CAMERA, width: 1440, height: 900 });

  // Near vs far clusters shift by different amounts & scale changes
  const homeById = new Map(home.clusters.map(c => [c.cluster.id, c]));
  const rotById = new Map(rot.clusters.map(c => [c.cluster.id, c]));
  let maxDeltaX = 0;
  let maxDeltaK = 0;
  for (const [id, hc] of homeById) {
    if (hc.cluster.isUngrouped) continue;
    const rc = rotById.get(id)!;
    maxDeltaX = Math.max(maxDeltaX, Math.abs(rc.x - hc.x));
    maxDeltaK = Math.max(maxDeltaK, Math.abs(rc.k - hc.k));
  }
  assert(maxDeltaX > 60, `Expected strong parallax shift >60px, got ${maxDeltaX.toFixed(1)}`);
  assert(maxDeltaK > 0.03, `Expected perspective scale change >0.03, got ${maxDeltaK.toFixed(4)}`);

  // Reset matches home bit-for-bit
  assert.deepEqual(
    reset.clusters.map(c => [c.cluster.id, Number(c.x.toFixed(3)), Number(c.y.toFixed(3))]),
    home.clusters.map(c => [c.cluster.id, Number(c.x.toFixed(3)), Number(c.y.toFixed(3))]),
  );

  // Camera clamp enforces ±75° pitch & 0.6–2.5x zoom
  const clamped = clampPanorama3DCamera({ yaw: 10, pitch: 3, zoom: 5, panX: 0, panY: 0 });
  assert.equal(clamped.pitch, PANORAMA_3D_PITCH_LIMIT_RAD);
  assert.equal(clamped.zoom, 2.5);
});

test('Anti-Pitfall #1: searching an off-screen ungrouped node at 2x zoom brings it inside viewport safe rect', () => {
  const { members, orgData } = make583Fixture();
  const scene = buildPanorama3DScene({ members, orgData });

  const zoomedCam = clampPanorama3DCamera({ ...PANORAMA_3D_HOME_CAMERA, zoom: 2.0 });
  const focus = computePanorama3DFocus(scene, { statusFilter: 'all', searchQuery: 'free-001' });
  assert(focus.primaryMatchStar && focus.primaryMatchStar.isUngrouped, 'Matched ungrouped star free-001');

  const focusedCam = computeFocusCameraForStar(scene, zoomedCam, focus.primaryMatchStar!, 1440, 900);
  const focusedFrame = projectPanorama3DFrame({ scene, camera: focusedCam, width: 1440, height: 900 });
  const starProj = focusedFrame.stars.find(s => s.star.nodeId === focus.primaryMatchStar!.nodeId)!;

  assert(
    starProj.x >= focusedFrame.safe.left && starProj.x <= focusedFrame.safe.right
    && starProj.y >= focusedFrame.safe.top && starProj.y <= focusedFrame.safe.bottom,
    `Expected focused ungrouped star inside safe rect, got (${starProj.x.toFixed(1)}, ${starProj.y.toFixed(1)})`,
  );
});

test('R1 P0: 1280 & 1440 split-pane show 17/17 labels, zero arc crossings, zero label piercings (incl endpoints), zero reverse steps', () => {
  const { members, orgData, events, edges } = make583Fixture();
  const scene = buildPanorama3DScene({ members, orgData, liveFlowEvents: events, liveFlowEdges: edges });

  // Test ACTUAL split-pane canvas sizes from #90163 & #90165:
  // 864x484 (1280), 978x584 (1440), 810x520 / 803x518 (1194 iPad), 390x580 / 390x606 (narrow)
  for (const [w, h, yawDeltaDeg] of [
    [864, 484, 0],
    [864, 484, 35],
    [978, 584, 0],
    [978, 584, 35],
    [810, 520, 0],
    [810, 520, 35],
    [803, 518, 0],
    [803, 518, 35],
    [390, 580, 0],
    [390, 580, 35],
    [390, 606, 0],
    [390, 606, 35],
  ] as const) {
    const cam = clampPanorama3DCamera({ ...PANORAMA_3D_HOME_CAMERA, yaw: PANORAMA_3D_HOME_CAMERA.yaw + (yawDeltaDeg * Math.PI) / 180 });
    const frame = projectPanorama3DFrame({ scene, camera: cam, width: w, height: h });

    const fgClusters = frame.clusters.filter(c => !c.cluster.isUngrouped);
    const visibleDomainBoxes = frame.domains
      .filter(d => d.showLabel)
      .map(d => ({ name: d.domain.name, x: d.labelX, y: d.labelY, width: d.labelWidth, height: d.labelHeight }));

    // Every label strictly inside safe bounds (bottom bar never clips!)
    for (const lbl of frame.labels) {
      assert(lbl.x >= frame.safe.left - 0.5 && lbl.x + lbl.width <= frame.safe.right + 0.5, `Label ${lbl.name} X out of bounds at ${w}x${h}`);
      assert(lbl.y >= frame.safe.top - 0.5 && lbl.y + lbl.height <= frame.safe.bottom + 0.5, `Label ${lbl.name} Y clipped at ${w}x${h}`);
      // Model width must include actual pill chrome (border 2 + padH 16 + dot 6 + 2*gap 10 + countPad 10 = 44px + count digits)
      const minChromeW = 44 + Math.ceil(String(lbl.count).length * 7.2);
      assert(lbl.width >= minChromeW + 24, `Label ${lbl.name} width ${lbl.width} underestimates pill chrome (${minChromeW}) at ${w}x${h}`);
      // Distance from team label rect to EVERY foreground cluster core >= coreRadius + 6px
      for (const pc of fgClusters) {
        const cx = Math.max(lbl.x, Math.min(pc.x, lbl.x + lbl.width));
        const cy = Math.max(lbl.y, Math.min(pc.y, lbl.y + lbl.height));
        const dist = Math.hypot(pc.x - cx, pc.y - cy);
        assert(dist >= pc.coreRadius + 6 - 0.01, `Label ${lbl.name} covers core ${pc.cluster.name} (dist=${dist.toFixed(2)} < ${(pc.coreRadius + 6).toFixed(2)}) at ${w}x${h} (yaw+${yawDeltaDeg}°)`);
      }
    }

    // R2 P0 (#90165): Every visible domain badge MUST ALSO clear EVERY foreground cluster core by >= coreRadius + 6px
    for (const domBox of visibleDomainBoxes) {
      assert(domBox.x >= frame.safe.left - 0.5 && domBox.x + domBox.width <= frame.safe.right + 0.5, `Domain ${domBox.name} X out of bounds at ${w}x${h}`);
      assert(domBox.y >= frame.safe.top - 0.5 && domBox.y + domBox.height <= frame.safe.bottom + 0.5, `Domain ${domBox.name} Y clipped at ${w}x${h}`);
      for (const pc of fgClusters) {
        const cx = Math.max(domBox.x, Math.min(pc.x, domBox.x + domBox.width));
        const cy = Math.max(domBox.y, Math.min(pc.y, domBox.y + domBox.height));
        const dist = Math.hypot(pc.x - cx, pc.y - cy);
        assert(dist >= pc.coreRadius + 6 - 0.01, `Domain badge ${domBox.name} covers core ${pc.cluster.name} (dist=${dist.toFixed(2)} < ${(pc.coreRadius + 6).toFixed(2)}) at ${w}x${h} (yaw+${yawDeltaDeg}°)`);
      }
    }

    // Pairwise label separation >= 8px
    for (let i = 0; i < frame.labels.length; i++) {
      for (let j = i + 1; j < frame.labels.length; j++) {
        const a = frame.labels[i];
        const b = frame.labels[j];
        const sep = !(
          a.x + a.width + PANORAMA_3D_LABEL_GAP_PX - 0.1 <= b.x
          || b.x + b.width + PANORAMA_3D_LABEL_GAP_PX - 0.1 <= a.x
          || a.y + a.height + PANORAMA_3D_LABEL_GAP_PX - 0.1 <= b.y
          || b.y + b.height + PANORAMA_3D_LABEL_GAP_PX - 0.1 <= a.y
        );
        assert(!sep, `Labels ${a.name} and ${b.name} overlap/closer than 8px at ${w}x${h} (yaw+${yawDeltaDeg}°)`);
      }
    }

    // 1280 (864x484), 1440 (978x584), and 1194 iPad (810x520 / 803x518) home views MUST display ALL 17/17 foreground teams
    // AND both domain badges (TMAI, 其他) with zero core overlap!
    if ((w === 864 || w === 978 || w === 810 || w === 803) && yawDeltaDeg === 0) {
      assert.equal(
        frame.labels.length,
        17,
        `Expected ALL 17/17 foreground labels visible at ${w}x${h} home, got ${frame.labels.length} (missing: ${scene.clusters.filter(c => !c.isUngrouped && !frame.labels.some(l => l.clusterId === c.id)).map(c => c.name).join(', ')})`,
      );
      assert.equal(
        visibleDomainBoxes.length,
        2,
        `Expected both domain badges (TMAI, 其他) cleanly placed at ${w}x${h} home, got ${visibleDomainBoxes.map(d => d.name).join(', ')}`,
      );
      assert(frame.arcs.length >= 1, `Expected >=1 feasible collaboration arc at ${w}x${h} home, got ${frame.arcs.length}`);
    }

    // STRICT arc checks (NO endpoint label exemption!):
    const clusterById = new Map(frame.clusters.map(c => [c.cluster.id, c]));
    for (let aIdx = 0; aIdx < frame.arcs.length; aIdx++) {
      const arc = frame.arcs[aIdx];
      const pStart = arc.points[0];
      const pEnd = arc.points[arc.points.length - 1];
      const sdx = pEnd.x - pStart.x;
      const sdy = pEnd.y - pStart.y;

      for (let k = 1; k < arc.points.length; k++) {
        const prev = arc.points[k - 1];
        const cur = arc.points[k];
        // 1. Strict forward monotonicity (0 reverse steps / 0 hooks!)
        const forwardDot = (cur.x - prev.x) * sdx + (cur.y - prev.y) * sdy;
        assert(forwardDot > 0, `Arc ${arc.id} stepped backwards at seg ${k} in ${w}x${h} (yaw+${yawDeltaDeg}°)`);

        // 2. Zero label piercing across ALL visible team labels AND domain badges (INCLUDING endpoint labels!)
        for (const lbl of [...frame.labels, ...visibleDomainBoxes]) {
          const hit = !(
            Math.max(prev.x, cur.x) < lbl.x - 6
            || Math.min(prev.x, cur.x) > lbl.x + lbl.width + 6
            || Math.max(prev.y, cur.y) < lbl.y - 6
            || Math.min(prev.y, cur.y) > lbl.y + lbl.height + 6
          );
          if (hit) {
            // Exact midpoint / endpoint check inside padded box
            const mx = (prev.x + cur.x) * 0.5;
            const my = (prev.y + cur.y) * 0.5;
            const inside = mx >= lbl.x - 5 && mx <= lbl.x + lbl.width + 5 && my >= lbl.y - 5 && my <= lbl.y + lbl.height + 5;
            assert(!inside, `Arc ${arc.id} pierced label ${lbl.name} at ${w}x${h} (yaw+${yawDeltaDeg}°)`);
          }
        }
      }

      // 3. Zero pairwise arc crossings outside explicitly shared cluster cores
      for (let bIdx = aIdx + 1; bIdx < frame.arcs.length; bIdx++) {
        const other = frame.arcs[bIdx];
        const shared: Array<{ x: number; y: number; r: number }> = [];
        for (const cid of [arc.fromClusterId, arc.toClusterId]) {
          if (cid === other.fromClusterId || cid === other.toClusterId) {
            const pc = clusterById.get(cid)!;
            shared.push({ x: pc.x, y: pc.y, r: Math.max(6, pc.coreRadius + 2) });
          }
        }
        for (let i = 1; i < arc.points.length; i++) {
          for (let j = 1; j < other.points.length; j++) {
            const crosses = segmentsIntersectOutsideShared(arc.points[i - 1], arc.points[i], other.points[j - 1], other.points[j], shared);
            assert(!crosses, `Arcs ${arc.id} and ${other.id} cross outside shared core at ${w}x${h} (yaw+${yawDeltaDeg}°)`);
          }
        }
      }
    }
  }
});

test('P0 Drill-Down Hit-Test: clicking MES, TMWork, and ANet cluster cores hits >=44px core target reliably', () => {
  const { members, orgData, events, edges } = make583Fixture();
  const scene = buildPanorama3DScene({ members, orgData, liveFlowEvents: events, liveFlowEdges: edges });
  const frame = projectPanorama3DFrame({ scene, camera: PANORAMA_3D_HOME_CAMERA, width: 1440, height: 900 });

  for (const deptId of ['dept-mes', 'dept-tmwork', 'dept-anet', 'dept-wenxing', 'dept-sf']) {
    const pc = frame.clusters.find(c => c.cluster.drillDeptId === deptId);
    assert(pc, `Cluster ${deptId} exists`);
    assert(pc!.hitRadius >= PANORAMA_3D_CORE_HIT_RADIUS_PX, `Core hit radius >= 23px (46px diameter)`);
    const hit = hitTestPanorama3D(frame, pc!.x, pc!.y);
    assert(hit && hit.kind === 'cluster' && hit.cluster.drillDeptId === deptId, `Clicking ${deptId} core hits cluster, got ${JSON.stringify(hit)}`);
  }

  // Clicking an unoccluded ungrouped far-field star hits individual star (while occluded stars behind foreground never steal clicks)
  const fgStars = frame.stars.filter(s => !s.star.isUngrouped);
  const freeStar = frame.stars.find(s =>
    s.star.isUngrouped
    && frame.clusters.every(pc => pc.cluster.isUngrouped || Math.hypot(pc.x - s.x, pc.y - s.y) > pc.hitRadius + 6)
    && fgStars.every(fg => Math.hypot(fg.x - s.x, fg.y - s.y) > 18),
  )!;
  assert(freeStar, 'Found unoccluded far-field ungrouped star');
  const starHit = hitTestPanorama3D(frame, freeStar.x, freeStar.y);
  assert(starHit && starHit.kind === 'star' && starHit.star.isUngrouped, `Expected ungrouped star hit, got ${JSON.stringify(starHit)}`);

  // Clicking a member star in the outer fringe of a large cluster (outside its core hit radius) hits the star for A/B inspection
  const tmworkCore = frame.clusters.find(c => c.cluster.drillDeptId === 'dept-tmwork')!;
  const fringeStar = frame.stars.find(s =>
    s.star.clusterId === tmworkCore.cluster.id
    && Math.hypot(s.x - tmworkCore.x, s.y - tmworkCore.y) > tmworkCore.hitRadius + 2
    && frame.clusters.every(pc => pc.cluster.isUngrouped || Math.hypot(pc.x - s.x, pc.y - s.y) > pc.hitRadius + 2),
  );
  if (fringeStar) {
    const fringeHit = hitTestPanorama3D(frame, fringeStar.x, fringeStar.y);
    assert(fringeHit && fringeHit.kind === 'star', `Expected fringe star hit for A/B inspection, got ${JSON.stringify(fringeHit)}`);
  }
});

test('segmentsIntersectOutsideShared detects exterior crossings & collinear retraces while allowing legal shared-core fan-out', () => {
  // Exterior X-crossing outside shared core -> MUST return true
  assert.equal(
    segmentsIntersectOutsideShared({ x: 0, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }, { x: 100, y: 0 }, []),
    true,
  );
  // Legal fan-out inside shared cluster core -> returns false
  assert.equal(
    segmentsIntersectOutsideShared({ x: 50, y: 50 }, { x: 120, y: 80 }, { x: 50, y: 50 }, { x: 120, y: 20 }, [{ x: 50, y: 50, r: 10 }]),
    false,
  );
  // Collinear retrace extending beyond shared core -> returns true
  assert.equal(
    segmentsIntersectOutsideShared({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 0 }, { x: 60, y: 0 }, [{ x: 0, y: 0, r: 8 }]),
    true,
  );
});

console.log(`ALL ${passed} studio-panorama-3d tests passed`);
