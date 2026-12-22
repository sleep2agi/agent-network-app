// #6414 (parent #6412, Hub #6417) — Unit tests for Studio Panorama wiring:
// D4->D3->D2->D1 grade sorting, A/B star click selection, <=5 neighbor arcs,
// A<->B pair summary, read-only permission-check client (including legacy 404 degradation),
// and StudioScreen wiring boundaries.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setLanguagePreference, t } from './i18n';
import './i18n-studio';
import type { OrgLiveFlowEdge, OrgLiveFlowEvent } from './org-live-flow';
import type { OrgData } from './org-model';
import { buildStudioTopology } from './studio-canvas-model';
import {
  STUDIO_ALL_ORG_ID,
  compareStudioMembersByGrade,
  computeStudioMetrics,
  normalizeStudioMembers,
  parseStudioGradeRank,
  type StudioMember,
} from './studio-model';
import {
  EMPTY_PANORAMA_SELECTION,
  PANORAMA_MAX_NEIGHBOR_ARCS,
  buildPanoramaPairSummary,
  buildPanoramaSelectionOverlay,
  fetchStudioPermissionCheck,
  nextPanoramaStarSelection,
  parseStudioPermissionCheckResponse,
  permissionReasonI18nKey,
  pickPanoramaStar,
  swapPanoramaSelection,
  swapPermissionOutcome,
} from './studio-panorama-interaction';
import { buildStudioPanoramaLayout } from './studio-panorama-model';
import { buildStudioHandoffFeed } from './studio-hud-board-model';

let passed = 0;
const test = async (name: string, fn: () => void | Promise<void>) => {
  await fn();
  passed += 1;
  console.log(`PASS ${name}`);
};

await test('parseStudioGradeRank & D4->D3->D2->D1 sorting orders department group members cleanly without inferring from message volume', () => {
  assert.equal(parseStudioGradeRank('D4'), 4);
  assert.equal(parseStudioGradeRank('D3 架构师'), 3);
  assert.equal(parseStudioGradeRank('d2'), 2);
  assert.equal(parseStudioGradeRank('D1'), 1);
  assert.equal(parseStudioGradeRank(null), 0);
  assert.equal(parseStudioGradeRank('L2'), 0);

  const orgData: OrgData = {
    departments: [{ id: 'dept-anet', name: 'ANet', parent_id: null, leader_user_id: null, sort: 1, member_count: 5 }],
    members: [],
  };
  const members = normalizeStudioMembers(
    [
      { node_id: 'n_d1', alias: 'dev-d1', node_name: 'Dev D1', department_id: 'dept-anet', lifecycle_state: 'running', governance: { grade: 'D1' } },
      { node_id: 'n_none', alias: 'dev-ungraded', node_name: 'Dev Ungraded', department_id: 'dept-anet', lifecycle_state: 'running' },
      { node_id: 'n_d3', alias: 'dev-d3', node_name: 'Dev D3', department_id: 'dept-anet', lifecycle_state: 'online', governance: { grade: 'D3' } },
      { node_id: 'n_d4', alias: 'dev-d4', node_name: 'Dev D4', department_id: 'dept-anet', lifecycle_state: 'online', governance: { grade: 'D4' } },
      { node_id: 'n_d2', alias: 'dev-d2', node_name: 'Dev D2', department_id: 'dept-anet', lifecycle_state: 'online', grade: 'D2' },
    ],
    [],
    orgData,
    'dept-anet',
  );
  assert.equal(members.find(m => m.nodeId === 'n_d4')?.grade, 'D4');
  assert.equal(members.find(m => m.nodeId === 'n_none')?.grade, null);

  const sorted = [...members].sort(compareStudioMembersByGrade).map(m => m.nodeId);
  assert.deepEqual(sorted, ['n_d4', 'n_d3', 'n_d2', 'n_d1', 'n_none']);

  const topo = buildStudioTopology({
    members,
    requirements: [],
    metrics: computeStudioMetrics(members, []),
    orgData,
    selectedOrgId: 'dept-anet',
    liveFlowEvents: [],
    liveFlowEdges: [],
    defaultGroupName: 'ANet',
  });
  const groupNodeIds = topo.groups.flatMap(g => g.nodes.map(n => n.nodeId));
  // Commander is pulled to hub card; remaining members in group follow D4 -> D3 -> D2 -> D1 -> ungraded.
  const ranks = groupNodeIds.map(id => parseStudioGradeRank(members.find(m => m.nodeId === id)?.grade));
  for (let i = 1; i < ranks.length; i++) {
    assert(ranks[i - 1] >= ranks[i], `Expected non-increasing D4..D1 ranks in group, got ${JSON.stringify(ranks)}`);
  }
});

await test('star selection state machine, hit-test, <=5 neighbor arcs on click A, and bidirectional A<->B summary on click B', () => {
  const members: StudioMember[] = Array.from({ length: 12 }, (_, i) => ({
    nodeId: `n_${i + 1}`,
    alias: `agent-${i + 1}`,
    displayName: `Agent ${i + 1}`,
    status: i % 3 === 0 ? 'working' : 'online',
    departmentId: 'd1',
    runtime: 'codex',
    model: 'gpt-5',
    progressPct: 80,
  }));
  const orgData: OrgData = {
    departments: [{ id: 'd1', name: 'ANet', parent_id: null, leader_user_id: null, sort: 1, member_count: 12 }],
    members: [],
  };
  const layout = buildStudioPanoramaLayout({ members, orgData, width: 1200, height: 720 });

  // Hit-test finds exact star
  const target = layout.stars[0];
  assert.equal(pickPanoramaStar(layout.stars, target.x + 2, target.y - 2)?.nodeId, target.nodeId);
  assert.equal(pickPanoramaStar(layout.stars, 0, 0), null);

  // State machine: empty -> A -> A+B -> swap -> unselect B -> unselect A
  let sel = nextPanoramaStarSelection(EMPTY_PANORAMA_SELECTION, 'n_1');
  assert.deepEqual(sel, { nodeAId: 'n_1', nodeBId: null });
  sel = nextPanoramaStarSelection(sel, 'n_2');
  assert.deepEqual(sel, { nodeAId: 'n_1', nodeBId: 'n_2' });
  sel = swapPanoramaSelection(sel);
  assert.deepEqual(sel, { nodeAId: 'n_2', nodeBId: 'n_1' });
  sel = nextPanoramaStarSelection(sel, 'n_1');
  assert.deepEqual(sel, { nodeAId: 'n_2', nodeBId: null });
  sel = nextPanoramaStarSelection(sel, 'n_2');
  assert.deepEqual(sel, EMPTY_PANORAMA_SELECTION);

  // 7 incident events to n_1 -> click A caps neighbor arcs at <= 5
  const events: OrgLiveFlowEvent[] = Array.from({ length: 7 }, (_, i) => ({
    task_id: `ev-${i + 1}`,
    from_name: 'agent-1',
    from_node_id: 'n_1',
    to_name: `agent-${i + 2}`,
    to_node_id: `n_${i + 2}`,
    status: i === 0 ? 'replied' : 'running',
    created_at: `2026-12-18T04:0${i}:00Z`,
    completed_at: i === 0 ? `2026-12-18T04:0${i}:30Z` : null,
    message_preview: `dispatch ${i + 1}`,
    reply_preview: i === 0 ? 'PR #2169 merged' : '',
    deliverables: i === 0 ? [{ kind: 'pr', label: '#2169', name: 'PR #2169' }] : [],
  }));
  events.push({
    task_id: 'ev-rev',
    from_name: 'agent-2',
    from_node_id: 'n_2',
    to_name: 'agent-1',
    to_node_id: 'n_1',
    status: 'replied',
    created_at: '2026-12-18T04:10:00Z',
    completed_at: '2026-12-18T04:11:00Z',
    message_preview: 'verify screenshots',
    reply_preview: 'looks great',
    deliverables: [{ kind: 'file', label: 'shot.png', name: 'panorama.png' }],
  });
  const edges: OrgLiveFlowEdge[] = [];

  const overlayA = buildPanoramaSelectionOverlay(layout, { nodeAId: 'n_1', nodeBId: null }, events, edges);
  assert.equal(overlayA.active, true);
  assert.equal(overlayA.arcs.length, PANORAMA_MAX_NEIGHBOR_ARCS);
  assert(overlayA.relatedNodeIds.has('n_1'));

  const overlayAB = buildPanoramaSelectionOverlay(layout, { nodeAId: 'n_1', nodeBId: 'n_2' }, events, edges);
  assert.equal(overlayAB.active, true);
  assert(overlayAB.arcs.length >= 1 && overlayAB.arcs.every(a =>
    (a.fromNodeId === 'n_1' && a.toNodeId === 'n_2') || (a.fromNodeId === 'n_2' && a.toNodeId === 'n_1'),
  ));

  const summary = buildPanoramaPairSummary(layout, { nodeAId: 'n_1', nodeBId: 'n_2' }, events, edges);
  assert.ok(summary);
  assert.equal(summary.forwardCount, 1);
  assert.equal(summary.reverseCount, 1);
  assert.equal(summary.events.length, 2);
  assert.equal(summary.files.length, 2);
  assert(summary.files.some(f => f.label === 'PR #2169' && f.direction === 'reverse'));
  assert(summary.files.some(f => f.label === 'panorama.png' && f.direction === 'forward'));
  const [reply, delivery] = summary.events;
  assert.equal(delivery.direction, 'reverse');
  assert.equal(delivery.request, 'dispatch 1');
  assert.equal(delivery.at, events[0].completed_at!);
  assert.equal(reply.direction, 'forward');
  assert.equal(reply.phase, 'delivery');
  const paired = { nodeAId: 'n_1', nodeBId: 'n_2' };
  const file = { kind: 'file', label: 'original.txt', source: 'request' } as const;
  const combined = { ...events[0], deliverables: [file, ...events[0].deliverables] };
  const detailed = buildPanoramaPairSummary(layout, paired, [combined], []);
  assert.deepEqual(detailed?.files.map(f => f.direction), ['forward', 'reverse']);
  const other = { ...events[0], from_node_id: 'not-n1' };
  assert.equal(buildPanoramaPairSummary(layout, paired, [other], [])?.events.length, 0);

  const interrupted = { ...events[0], status: 'failed', deliverables: [],
    message_preview: '[agent-1] 核对 **#1932** 的 `line_2`',
    reply_preview: '[agent-2] **提交超时**，详见 [说明](https://example.org/notes)' };
  const story = (event: OrgLiveFlowEvent) => buildPanoramaPairSummary(layout, paired, [event], [])!.events[0];
  const stopped = story(interrupted);
  assert.equal(stopped.preview, '提交超时，详见 说明');
  assert.equal(stopped.request, '核对 #1932 的 line_2');
  assert.deepEqual([stopped.phase, stopped.direction], ['failed', 'forward']);
  assert.equal(buildStudioHandoffFeed({ liveFlowEvents: [interrupted] })[0].summary, stopped.preview);
  const silent = story({ ...interrupted, reply_preview: '' });
  assert.equal(silent.preview, stopped.request);
  assert.equal(silent.request, '');
  const forwarded = story({ ...interrupted, status: 'replied', reply_preview: '[审核员] **已确认**' });
  assert.equal(forwarded.direction, 'reverse');
  assert.equal(forwarded.preview, '[审核员] 已确认');
  assert.equal(story({ ...events[0], reply_preview: '' }).preview, '#2169');
  assert.equal(story({ ...interrupted, status: 'running', reply_preview: '', message_preview: '**核对' }).preview, '核对');
});

await test('fetchStudioPermissionCheck parses allowed/restricted/unverified, swaps cleanly, and degrades gracefully on legacy 404 Hub', async () => {
  let lastUrl = '';
  const okOutcome = await fetchStudioPermissionCheck(
    { serverUrl: 'https://hub.example.test', token: 'utok_123', networkId: 'net_1' },
    'n_a',
    'n_b',
    {
      fetcher: (async (url: string) => {
        lastUrl = String(url);
        return new Response(JSON.stringify({
          ok: true,
          network_id: 'net_1',
          from_node_id: 'n_a',
          to_node_id: 'n_b',
          forward: { status: 'allowed', reason: 'allowed' },
          reverse: { status: 'restricted', reason: 'allowlist_restricted' },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }) as unknown as typeof fetch,
    },
  );
  assert.equal(lastUrl, 'https://hub.example.test/api/studio/permission-check?from=n_a&to=n_b&network_id=net_1');
  assert.equal(okOutcome.kind, 'ok');
  if (okOutcome.kind === 'ok') {
    assert.equal(okOutcome.forward.status, 'allowed');
    assert.equal(okOutcome.reverse.status, 'restricted');
    assert.equal(permissionReasonI18nKey(okOutcome.reverse), 'studio.permReason.allowlist');
    const swapped = swapPermissionOutcome(okOutcome);
    assert.equal(swapped.kind, 'ok');
    if (swapped.kind === 'ok') {
      assert.equal(swapped.fromNodeId, 'n_b');
      assert.equal(swapped.toNodeId, 'n_a');
      assert.equal(swapped.forward.status, 'restricted');
      assert.equal(swapped.reverse.status, 'allowed');
    }
  }

  // Legacy Hub 404 -> graceful `unsupported` (NEVER throws, NEVER fakes allowed from history)
  const legacy404 = await fetchStudioPermissionCheck(
    { serverUrl: 'https://legacy-hub.test', token: 'utok_123', networkId: 'net_1' },
    'n_a',
    'n_b',
    { fetcher: (async () => new Response('Not Found', { status: 404 })) as unknown as typeof fetch },
  );
  assert.deepEqual(legacy404, { kind: 'unsupported' });

  // 403 nodes_not_accessible -> `inaccessible`
  assert.deepEqual(parseStudioPermissionCheckResponse(403, { ok: false, error: 'nodes_not_accessible' }), { kind: 'inaccessible' });
  // Malformed 200 JSON from proxy/legacy catch-all -> `unsupported`
  assert.deepEqual(parseStudioPermissionCheckResponse(200, { hello: 'world' }), { kind: 'unsupported' });
});

await test('StudioScreen wiring keeps MES untouched, exposes panorama/classic fallback & bilingual i18n keys', () => {
  const screenSrc = readFileSync(new URL('./StudioScreen.tsx', import.meta.url), 'utf8');
  assert(screenSrc.includes('StudioPanoramaCanvas'), 'StudioScreen must wire StudioPanoramaCanvas');
  assert(screenSrc.includes('!data.externalSnapshot && allViewMode === \'panorama\''), 'MES externalSnapshot must bypass panorama');
  assert(screenSrc.includes('studio-view-${mode}'), 'StudioScreen must expose panorama/classic fallback switch');
  assert(screenSrc.includes('studio-back-panorama'), 'StudioScreen must expose back-to-panorama button');
  assert(screenSrc.includes('STUDIO_ALL_ORG_ID'), 'StudioScreen must reference STUDIO_ALL_ORG_ID');
  assert.equal(STUDIO_ALL_ORG_ID, '__all__');

  setLanguagePreference('zh');
  assert.equal(t('studio.viewPanorama'), '团队全景');
  for (const key of ['allStars', 'panoramaResetView', 'v4.drawerSubGroups', 'v4.tierL2',
    'v4.zoomOutLabel', 'v4.zoomMidLabel', 'topSearchPlaceholder', 'progressStageOrg',
    'hudOnline', 'inspectorTitle', 'pairHintSelectB', 'executingPeople']) {
    assert.doesNotMatch(t('studio.' + key), /节点|星系|星标|星图|星海|studio\./);
  }
  assert.equal(t('studio.viewClassic'), '协作视图');
  assert.equal(t('studio.pairPermUnsupported'), '未校验（需新版 Hub）');
  assert(t('studio.permReason.allowlist').startsWith('⊣'));

  setLanguagePreference('en');
  assert.equal(t('studio.viewPanorama'), 'Team map');
  assert.equal(t('studio.viewClassic'), 'Collaboration');
  assert.equal(t('studio.pairPermUnsupported'), 'Unverified (newer Hub required)');
  assert(t('studio.permReason.allowlist').startsWith('⊣'));
  setLanguagePreference('zh');
});

console.log(`ALL ${passed} studio-panorama-interaction tests passed`);
