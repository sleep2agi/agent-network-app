// #6329 (parent #6289) — Unit tests for independent Studio entry, multi-org switcher,
// live filtering, optional external adapter fallback, and zero-regression navigation guards.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setLanguagePreference, t as translate } from './i18n';
import { studioStreamLabel } from './i18n-studio';
import type { HubNode, Session } from './api';
import type { OrgData } from './org-model';
import type { Requirement } from './requirements-model';
import {
  DEFAULT_STUDIO_MES_API_PREFIX,
  STUDIO_ALL_ORG_ID,
  buildStudioOrgOptions,
  collectDepartmentSubtreeIds,
  computeStudioMetrics,
  createDefaultStudioExternalAdapters,
  createHttpStudioAdapter,
  filterStudioOrgOptions,
  normalizeStudioMembers,
  studioDisplayMembers,
  normalizeStudioRequirements,
  parseLiveNowPayload,
  parseStudioExternalPages,
} from './studio-model';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
};

const sampleOrg: OrgData = {
  departments: [
    { id: 'dept_tmai', name: 'TMAI', parent_id: null, leader_user_id: null, sort: 1, member_count: 5 },
    { id: 'dept_mes', name: 'MES系统团队', parent_id: 'dept_tmai', leader_user_id: null, sort: 1, member_count: 21 },
    { id: 'dept_anet', name: 'ANet', parent_id: null, leader_user_id: null, sort: 2, member_count: 4 },
    { id: 'dept_client', name: '客户端团队', parent_id: 'dept_anet', leader_user_id: null, sort: 1, member_count: 6 },
  ],
  members: [
    { user_id: 'u_mes', department_id: 'dept_mes' },
    { user_id: 'u_cli', department_id: 'dept_client' },
  ],
};

const sampleNodes: HubNode[] = [
  { node_id: 'n_mes_1', alias: 'MES-负责人', department_id: 'dept_mes', lifecycle_state: 'online', runtime: 'claude-agent-sdk' } as HubNode,
  { node_id: 'n_mes_2', alias: 'MES-后端', owner_user_id: 'u_mes', lifecycle_state: 'online', runtime: 'codex-app-server' } as HubNode,
  { node_id: 'n_cli_1', alias: '通信鸽3号', department_id: 'dept_client', lifecycle_state: 'online', runtime: 'antigravity-acp' } as HubNode,
  { node_id: 'n_off_1', alias: '离线节点', department_id: 'dept_anet', lifecycle_state: 'offline', runtime: 'opencode-cli' } as HubNode,
];

const sampleSessions: Session[] = [
  { node_id: 'n_mes_1', alias: 'MES-负责人', status: 'working' } as Session,
  { node_id: 'n_cli_1', alias: '通信鸽3号', status: 'online' } as Session,
];

const sampleReqs: Requirement[] = [
  {
    id: 'req_1',
    seq: 6329,
    name: 'App 作战台 PR1',
    column: 'doing',
    priority: 'high',
    assignee: '通信鸽3号',
    agentOwner: { kind: 'node', id: 'n_cli_1' },
    checklistCount: { total: 4, done: 3 },
  } as unknown as Requirement,
  {
    id: 'req_2',
    seq: 6289,
    name: 'MES 协作看板',
    column: 'done',
    priority: 'high',
    assignee: 'MES-负责人',
    agentOwner: { kind: 'node', id: 'n_mes_1' },
  } as unknown as Requirement,
  {
    id: 'req_3',
    seq: 9999,
    name: '已归档需求',
    column: 'done',
    archived: true,
    assignee: '通信鸽3号',
  } as unknown as Requirement,
];

test('org switcher builds All Networks + hierarchical paths including TMAI / MES and supports search', () => {
  const mesAdapter = createHttpStudioAdapter({ id: 'mes-local', baseUrl: 'http://127.0.0.1:8811' });
  const options = buildStudioOrgOptions(sampleOrg, {
    allLabel: '全网总览 · All Networks',
    totalNodeCount: sampleNodes.length,
    externalAdapters: [mesAdapter],
  });

  assert.equal(options[0]?.id, STUDIO_ALL_ORG_ID);
  assert.equal(options[0]?.isAll, true);
  assert.equal(options[0]?.memberCount, 4);

  const mes = options.find(o => o.id === 'dept_mes');
  assert(mes);
  assert.equal(mes.pathLabel, 'TMAI / MES系统团队');
  assert.equal(mes.depth, 1);
  assert.equal(mes.hasExternalAdapter, true);

  const client = options.find(o => o.id === 'dept_client');
  assert(client);
  assert.equal(client.pathLabel, 'ANet / 客户端团队');
  assert.equal(client.hasExternalAdapter, false);

  assert.equal(filterStudioOrgOptions(options, 'mes').map(o => o.id).join(','), 'dept_mes');
  assert.equal(filterStudioOrgOptions(options, 'ANet').map(o => o.id).join(','), 'dept_anet,dept_client');
});

test('Studio removes long scheduler headers before shortening either kind of working session', () => {
  const header = '[scheduled by agent schedule-owner (n_1234567890)]';
  for (const nodes of [[sampleNodes[0]], []]) {
    const worker = (task: string) =>
      normalizeStudioMembers(nodes, [{ ...sampleSessions[0], task }], sampleOrg, STUDIO_ALL_ORG_ID)[0];
    const active = worker(header + '  **核对夜班产能**');
    assert.equal(active.scheduled, true);
    assert.equal(active.statusDetail, '核对夜班产能');
    const clipped = worker(header.slice(0, 32));
    assert.equal(clipped.scheduled, true);
    assert.equal(clipped.statusDetail, null);
    assert.equal(worker('[A17] 检查首件').statusDetail, '[A17] 检查首件');
    assert.equal(worker('交付结果 ' + header).scheduled, false);
    assert.equal(worker('好'.repeat(100)).statusDetail, '好'.repeat(80) + '…');
  }
});

test('registered stars reflect the task stream even while heartbeats report idle', () => {
  const n = sampleNodes[0];
  const down: Session = {
    ...sampleSessions[0], status: 'idle', network_id: 'local',
    degraded: [{ layer: 'task_sse', label: '任务通道已断开', reason: 'sse_disconnected' }],
  };
  const stars = (...rows: Session[]) =>
    normalizeStudioMembers([n], rows, sampleOrg, STUDIO_ALL_ORG_ID, undefined, undefined, 'local');
  const light = { ...down, node_id: undefined };
  for (const item of [down, light]) {
    assert.equal(stars(item)[0].faultReason, 'sse_disconnected');
    assert.equal(computeStudioMetrics(stars(item), []).onlineCount, 0);
    assert.equal(computeStudioMetrics(stars({ ...item, degraded: undefined }), []).onlineCount, 1);
  }
  assert.equal(stars({ ...down, node_id: 'other' })[0].faultReason, null);
  assert.equal(stars({ ...light, network_id: 'other' })[0].faultReason, null);
  assert.equal(stars({ ...light, degraded: undefined }, light)[0].faultReason, null);
  const twins = normalizeStudioMembers([n, { ...n, node_id: 'twin' }], [light], sampleOrg, STUDIO_ALL_ORG_ID);
  assert.deepEqual(twins.map(m => m.faultReason), [null, null]);
  const dept = new Map([[n.node_id, [{ reason: 'sse_reconnecting' }]]]);
  assert.equal(normalizeStudioMembers([n], [down], sampleOrg, 'dept_mes', undefined, dept)[0].faultReason, 'sse_reconnecting');
  assert.equal(stars({ ...light, degraded: [null] as any })[0].faultReason, null);
});

test('switching org filters members and requirements by department subtree immediately', () => {
  const tmaiTree = collectDepartmentSubtreeIds(sampleOrg, 'dept_tmai');
  assert.deepEqual([...tmaiTree].sort(), ['dept_mes', 'dept_tmai']);

  const allMembers = normalizeStudioMembers(sampleNodes, sampleSessions, sampleOrg, STUDIO_ALL_ORG_ID);
  assert.equal(allMembers.length, 4);
  const source = [{ ...allMembers[0], model: 'private/model' }];
  assert.equal(studioDisplayMembers(source, true), source);
  assert.deepEqual(studioDisplayMembers(source, false), [{ ...source[0], model: null }]);
  assert.equal(source[0].model, 'private/model');
  assert.equal(allMembers[0]?.nodeId, 'n_mes_1');
  assert.equal(allMembers[0]?.status, 'working');

  const mesMembers = normalizeStudioMembers(sampleNodes, sampleSessions, sampleOrg, 'dept_mes');
  assert.deepEqual(mesMembers.map(m => m.nodeId).sort(), ['n_mes_1', 'n_mes_2']);

  const cliMembers = normalizeStudioMembers(sampleNodes, sampleSessions, sampleOrg, 'dept_client');
  assert.deepEqual(cliMembers.map(m => m.nodeId), ['n_cli_1']);

  assert.deepEqual(normalizeStudioRequirements(sampleReqs, [], true), [], 'an empty team must not show all network tasks');
  const cliReqs = normalizeStudioRequirements(sampleReqs, cliMembers, true);
  assert.equal(cliReqs.length, 1);
  assert.equal(cliReqs[0]?.seq, 6329);
  assert.equal(cliReqs[0]?.progressPct, 75);
  assert.equal(cliReqs[0]?.progressMeasured, true);
  const [unknown, empty, started] = normalizeStudioRequirements([
    { ...sampleReqs[0], id: 'unknown', checklistCount: undefined },
    { ...sampleReqs[0], id: 'empty', checklistCount: { total: 0, done: 0 } },
    { ...sampleReqs[0], id: 'started', checklistCount: { total: 4, done: 0 } },
  ], cliMembers, true);
  assert.equal(unknown.progressMeasured, false);
  assert.equal(empty.progressMeasured, false);
  assert.equal(started.progressMeasured, true);
  assert.equal(started.progressPct, 0);

  const metrics = computeStudioMetrics(cliMembers, cliReqs, null);
  assert.equal(metrics.mode, 'generic');
  assert.equal(metrics.totalMembers, 1);
  assert.equal(metrics.onlineCount, 1);
  assert.equal(metrics.activeItems, 1);
  assert.equal(metrics.overallProgressPct, 75);
});

test('a requirement never borrows the portrait of a namesake or an employee on the wrong team', () => {
  const member = normalizeStudioMembers(sampleNodes, sampleSessions, sampleOrg, STUDIO_ALL_ORG_ID)[0];
  const roster = ['a', 'b'].map(nodeId => ({ ...member, nodeId, alias: '质检', displayName: '质检' }));
  const task = { ...sampleReqs[0], assignee: '质检', agentOwner: undefined };
  const rows: Requirement[] = [
    { ...task, id: 'outside', agentOwner: { kind: 'node', id: 'other-team' } },
    { ...task, id: 'ambiguous' },
    { ...task, id: 'identified', agentOwner: { kind: 'node', id: 'a' } },
    { ...task, id: 'legacy', owner: { kind: 'node', id: 'b' } },
    { ...task, id: 'human', owner: { kind: 'user', id: 'human' } },
  ];
  assert.deepEqual(normalizeStudioRequirements(rows, roster, false).map(i => i.ownerNodeId),
    ['other-team', null, 'a', 'b', null]);
  assert.deepEqual(normalizeStudioRequirements(rows, roster, true).map(i => i.id), ['identified', 'legacy']);
  assert.deepEqual(normalizeStudioRequirements(rows, roster.slice(0, 1), true).map(i => i.id),
    ['ambiguous', 'identified'], 'keep unique legacy assignees when no owner id exists');
});

test('desktop navigation places independent studio tab right below org and above settings without touching org or mobile', () => {
  const appSrc = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  const desktopBlock = appSrc.slice(appSrc.indexOf('const DESKTOP_TABS = ['), appSrc.indexOf('] as const;', appSrc.indexOf('const DESKTOP_TABS = [')));
  const desktopKeys = [...desktopBlock.matchAll(/key:\s*'([a-z]+)'/g)].map(m => m[1]);
  assert.deepEqual(desktopKeys, ['agents', 'tasks', 'scheduled', 'messages', 'server', 'org', 'studio', 'settings']);
  assert(desktopBlock.includes("key: 'studio', label: 'nav.studio', icon: 'pulse-outline', iconActive: 'pulse'"));
  const entry = appSrc.slice(appSrc.indexOf('function StudioEntry('), appSrc.indexOf('const DESKTOP_MAIN_TABS'));
  assert(!/^import (?!type ).*from '\.\/src\/StudioScreen'/m.test(appSrc), 'keep Studio code off the chat startup path');
  assert(entry.includes("import('./src/StudioScreen').then"));
  assert(entry.includes('if (active) setScreen(() => module.default)'), 'mount on module readiness only while the route is active');
  assert(entry.includes('testID="studio-opening"') && entry.includes("t('teams.retry')"));
  assert(appSrc.includes("screen.name === 'studio' ? <StudioEntry"));
  assert(appSrc.includes('mobileVisit={studioVisit}'));

  // Mobile tabs remain untouched
  const mobileBlock = appSrc.slice(appSrc.indexOf('const MOBILE_TABS = ['), appSrc.indexOf('] as const;', appSrc.indexOf('const MOBILE_TABS = [')));
  assert.equal(mobileBlock.includes('studio'), false);
});

test('bilingual i18n keys exist and obey copy redlines', () => {
  setLanguagePreference('zh');
  assert.equal(translate('nav.studio'), '协同作战台');
  assert.equal(studioStreamLabel('sse_disconnected'), '任务通道已断开');
  setLanguagePreference('en');
  assert.equal(translate('nav.studio'), 'Studio');
  assert.equal(studioStreamLabel('sse_reconnecting'), 'Reconnecting');
  setLanguagePreference('zh');

  const i18nSrc = readFileSync(new URL('./i18n-studio.ts', import.meta.url), 'utf8');
  const screenSrc = readFileSync(new URL('./StudioScreen.tsx', import.meta.url), 'utf8');
  assert.equal(i18nSrc.includes('数据是真的'), false);
  assert.equal(screenSrc.includes('数据是真的'), false);
  assert(screenSrc.includes('studio-org-switcher'));
  assert(screenSrc.includes('studio-progress-strip'));
  assert(screenSrc.includes('studio-canvas-zone'));
  assert(screenSrc.includes('studio-board-zone'));
  assert(screenSrc.includes('studio-hud-zone'));
});

await (async () => {
  // Optional external adapter succeeds when reachable (default /api/studio/mes/* + apiPrefix override)
  // and degrades cleanly to null when unreachable.
  const okAdapter = createHttpStudioAdapter({
    id: 'mes-8811',
    baseUrl: 'http://127.0.0.1:8811',
    apiPrefix: '/api/screen',
    fetcher: (async (url: any) => {
      if (String(url).includes('/api/screen/snapshot')) {
        return new Response(JSON.stringify({ title: 'MES', dev_ledger: { commits: 199, handoffs: 74, artifacts: 128 } }), { status: 200 });
      }
      return new Response(JSON.stringify({ pages: [{ id: 'p1', name: 'Dashboard', revisions: ['a1', 'b2'] }] }), { status: 200 });
    }) as typeof fetch,
  });
  const snap = await okAdapter.fetchSnapshot(new AbortController().signal);
  assert(snap);
  assert.equal(snap.source, 'external');
  assert.equal(snap.totalCommits, 199);
  assert.equal(snap.screenCount, 1);
  assert.equal(snap.revisionCount, 2);

  const downAdapter = createHttpStudioAdapter({
    id: 'mes-down',
    baseUrl: 'http://127.0.0.1:8811',
    fetcher: (async () => { throw new Error('ECONNREFUSED'); }) as typeof fetch,
  });
  const fallback = await downAdapter.fetchSnapshot(new AbortController().signal);
  assert.equal(fallback, null);

  passed += 1;
  console.log('PASS optional external adapter parses snapshot/pages and degrades to null on unreachable host');
})();

await (async () => {
  // #6355 / #6349 alignment: default /api/studio/mes/* routes, events?mode=live&format=json,
  // legion-v6 screens[{screen,revisions[{commit,ts}]}] + {data:[...]} shapes,
  // member status:'offline' & state:'offline', and 401/403/404 semantics.
  assert.equal(DEFAULT_STUDIO_MES_API_PREFIX, '/api/studio/mes');

  // 1. parseStudioExternalPages supports {pages:[...]}, {data:[...]}, and raw legion-v6 {screens:[{screen,revisions:[{commit,ts}]}]}
  const fromLegionScreens = parseStudioExternalPages(
    {
      screens: [
        {
          screen: 'dashboard.html',
          revisions: [
            { commit: '1111aaa', ts: '2026-12-16T01:00:00Z' },
            { commit: '2222bbb', ts: '2026-12-16T02:00:00Z' },
          ],
        },
        {
          screen: 'workorder.html',
          revisions: [{ commit: '3333ccc', ts: '2026-12-16T02:10:00Z' }],
        },
      ],
    },
    { apiPrefix: '/api/studio/mes', networkId: 'net_tmai' },
  );
  assert.equal(fromLegionScreens.length, 2);
  assert.equal(fromLegionScreens[0].id, 'dashboard.html');
  assert.equal(fromLegionScreens[0].name, 'dashboard');
  assert.equal(fromLegionScreens[0].latestCommit, '2222bbb');
  assert.deepEqual(fromLegionScreens[0].revisions, ['1111aaa', '2222bbb']);
  assert.equal(fromLegionScreens[0].updatedAt, '2026-12-16T02:00:00Z');
  assert(fromLegionScreens[0].liveUrl?.startsWith('/api/studio/mes/page-at?screen=dashboard.html'));

  const fromDataEnvelope = parseStudioExternalPages(
    { data: [{ id: 'quality', name: '良率看板', path: 'quality.html', revisions: ['abc1234'] }] },
    { apiPrefix: '/api/studio/mes' },
  );
  assert.equal(fromDataEnvelope.length, 1);
  assert.equal(fromDataEnvelope[0].id, 'quality');
  assert.equal(fromDataEnvelope[0].name, '良率看板');
  assert.equal(fromDataEnvelope[0].liveUrl, '/api/studio/mes/page-at?screen=quality.html');

  // 2. Full adapter flow against Hub /api/studio/mes/*
  const requestedUrls: string[] = [];
  const adapters = createDefaultStudioExternalAdapters(
    { serverUrl: 'https://hub.example.test', token: 'tok_human', networkId: 'net_tmai' },
    {
      fetcher: (async (url: any) => {
        const u = String(url);
        requestedUrls.push(u);
        if (u.includes('/api/studio/mes/snapshot')) {
          return new Response(JSON.stringify({
            title: 'MES Live',
            members: [
              { id: 'm_work', name: 'Coder', state: 'working', progress: 80 },
              { id: 'm_off_state', name: 'OfflineByState', state: 'offline' },
              { id: 'm_off_status', name: 'OfflineByStatus', status: 'offline' },
            ],
          }), { status: 200 });
        }
        if (u.includes('/api/studio/mes/pages')) {
          return new Response(JSON.stringify({
            screens: [
              { screen: 'dashboard.html', revisions: [{ commit: 'abcdef1', ts: '2026-12-16T03:00:00Z' }] },
              { screen: 'workorder.html', revisions: [{ commit: '1234567', ts: '2026-12-16T03:05:00Z' }] },
            ],
          }), { status: 200 });
        }
        if (u.includes('/api/studio/mes/now')) {
          return new Response(JSON.stringify({
            ts: '2026-12-16T03:05:00Z',
            display: ['dashboard.html', 'workorder.html'],
            page_at: {
              'dashboard.html': '/api/screen/page-at?screen=dashboard.html&ts=2026-12-16T03:05:00Z',
            },
          }), { status: 200 });
        }
        if (u.includes('/api/studio/mes/events')) {
          return new Response(JSON.stringify({
            ok: true,
            mode: 'live',
            source: 'events',
            events: [{ id: 'ev_live_1', type: 'git.push', from: 'm_work', to: 'm_off_state', label: 'push' }],
          }), { status: 200 });
        }
        return new Response('not found', { status: 404 });
      }) as typeof fetch,
    },
  );
  assert.equal(adapters.length, 1);
  const outcome = await adapters[0].fetchSnapshotWithStatus!(new AbortController().signal, {
    id: 'dept_mes',
    name: 'MES系统团队',
    pathLabel: 'TMAI / MES系统团队',
  });
  assert.equal(outcome.kind, 'ok');
  assert(requestedUrls.some(u => u.includes('/api/studio/mes/snapshot')));
  assert(requestedUrls.some(u => u.includes('/api/studio/mes/pages')));
  assert(requestedUrls.some(u => u.includes('/api/studio/mes/now')));
  assert(requestedUrls.some(u => u.includes('/api/studio/mes/events') && u.includes('mode=live') && u.includes('format=json')));
  if (outcome.kind === 'ok') {
    const snap = outcome.snapshot;
    assert.equal(snap.screenCount, 2);
    const dashboard = snap.pages?.find(p => p.id === 'dashboard.html');
    assert(dashboard?.liveUrl && dashboard.loadDocument);
    const url = new URL(dashboard.liveUrl, 'https://hub.example.test');
    assert.equal(url.pathname, '/api/studio/mes/page-at');
    assert.equal(url.searchParams.get('screen'), 'dashboard.html');
    assert.equal(url.searchParams.get('ts'), '2026-12-16T03:05:00Z');
    assert.equal(url.searchParams.get('network_id'), 'net_tmai');
    assert.equal(url.searchParams.get('department_id'), 'dept_mes');
    assert.equal(snap.events?.length, 1);
    const byId = new Map((snap.members ?? []).map(m => [m.nodeId, m]));
    assert.equal(byId.get('m_work')?.status, 'working');
    assert.equal(byId.get('m_off_state')?.status, 'offline', "state='offline' must NOT be misclassified as online");
    assert.equal(byId.get('m_off_status')?.status, 'offline', "status='offline' must stay offline");
    const metrics = computeStudioMetrics([], [], snap);
    assert.equal(metrics.totalMembers, 3);
    assert.equal(metrics.onlineCount, 1);
  }

  // 3. Explicit 401, 403, and 404 semantics
  for (const [status, expected] of [
    [401, { kind: 'unauthorized', status: 401 }],
    [403, { kind: 'unauthorized', status: 403 }],
    [404, { kind: 'offline', reason: 'http_404' }],
  ] as const) {
    const a = createHttpStudioAdapter({
      id: `mes-${status}`,
      baseUrl: 'https://hub.example.test',
      token: 'tok',
      fetcher: (async () => new Response(JSON.stringify({ ok: false }), { status })) as typeof fetch,
    });
    const res = await a.fetchSnapshotWithStatus!(new AbortController().signal);
    assert.deepEqual(res, expected);
  }

  passed += 1;
  console.log('PASS #6355 /api/studio/mes/* routes, format=json events, legion-v6 screens, state=offline & 401/403/404 semantics');
})();

await (async () => {
  // #6392: real legion-v7 :8811/api/screen/now returns { ok: true, data: { ts, display } } envelope.
  // 1. Direct parseLiveNowPayload unit coverage (envelope, +08:00, timezone-less display, screens/page_at inside data,
  //    flat backward-compatibility, ok:false and non-object data boundaries).
  const envNow = parseLiveNowPayload({
    ok: true,
    data: { ts: '2026-12-17T11:15:26+08:00', display: '2026-12-17 11:15' },
  });
  assert.deepEqual(envNow, {
    ts: '2026-12-17T11:15:26+08:00',
    displayAt: '2026-12-17 11:15',
    displayScreenIds: [],
    pageAtByScreen: {},
  });

  const envOffsetOnly = parseLiveNowPayload({
    ok: true,
    data: { ts: '2026-12-17T11:15:26+08:00' },
  });
  assert.equal(envOffsetOnly?.ts, '2026-12-17T11:15:26+08:00');
  assert.equal(envOffsetOnly?.displayAt, undefined);

  const envWithScreens = parseLiveNowPayload({
    data: {
      ts: '2026-12-17T11:15:26+08:00',
      display: ['line.html', 'wms.html'],
      page_at: { 'line.html': '/api/screen/page-at?screen=line.html&ts=2026-12-17+11:15' },
    },
  });
  assert.equal(envWithScreens?.ts, '2026-12-17T11:15:26+08:00');
  assert.deepEqual(envWithScreens?.displayScreenIds, ['line.html', 'wms.html']);
  assert.equal(envWithScreens?.pageAtByScreen['line.html'], '/api/screen/page-at?screen=line.html&ts=2026-12-17+11:15');

  // Flat legacy payload stays 100% compatible even if an unrelated `data` field exists
  const flatNow = parseLiveNowPayload({
    ts: '2026-12-17T11:15:26+08:00',
    display: '2026-12-17 11:15',
    data: { ts: '1999-01-01T00:00:00Z' },
  });
  assert.equal(flatNow?.ts, '2026-12-17T11:15:26+08:00');
  assert.equal(flatNow?.displayAt, '2026-12-17 11:15');

  // Boundary guards: ok:false, null/primitive/array data, non-object raw
  assert.equal(parseLiveNowPayload({ ok: false, data: { ts: '2026-12-17T11:15:26+08:00', display: '2026-12-17 11:15' } }), undefined);
  assert.equal(parseLiveNowPayload({ ok: true, data: null }), undefined);
  assert.equal(parseLiveNowPayload({ ok: true, data: '2026-12-17 11:15' }), undefined);
  assert.equal(parseLiveNowPayload({ ok: true, data: ['2026-12-17 11:15'] }), undefined);
  assert.equal(parseLiveNowPayload({ ok: true, data: 12345 }), undefined);
  assert.equal(parseLiveNowPayload([]), undefined);

  // 2. End-to-end Hub /api/studio/mes/now envelope -> currentStudioFrames resolves dual live screens (no invalid_display_time)
  for (const [label, nowBody, expectedTsParam] of [
    [
      'timezone-less display inside {ok,data}',
      { ok: true, data: { ts: '2026-12-17T11:15:26+08:00', display: '2026-12-17 11:15' } },
      '2026-12-17 11:15',
    ],
    [
      '+08:00 ts fallback inside {ok,data}',
      { ok: true, data: { ts: '2026-12-17T11:15:26+08:00' } },
      '2026-12-17T11:15:26+08:00',
    ],
  ] as const) {
    const adapters = createDefaultStudioExternalAdapters(
      { serverUrl: 'https://hub.example.test', token: 'tok_human', networkId: 'net_tmai' },
      {
        fetcher: (async (url: any) => {
          const u = String(url);
          if (u.includes('/api/studio/mes/snapshot')) {
            return new Response(JSON.stringify({ title: 'MES v7', members: [{ id: 'm1', name: 'A', state: 'working' }] }), { status: 200 });
          }
          if (u.includes('/api/studio/mes/pages')) {
            return new Response(JSON.stringify({
              ok: true,
              data: {
                screens: [
                  {
                    screen: 'line.html',
                    revisions: [
                      { commit: 'aaaa111', ts: '2026-12-17T11:00:00+08:00' },
                      { commit: 'bbbb222', ts: '2026-12-17T11:10:00+08:00' },
                      { commit: 'ffff999', ts: '2026-12-17T12:00:00+08:00' },
                    ],
                  },
                  {
                    screen: 'wms.html',
                    revisions: [
                      { commit: 'cccc333', ts: '2026-12-17 11:12' },
                    ],
                  },
                ],
              },
            }), { status: 200 });
          }
          if (u.includes('/api/studio/mes/now')) {
            return new Response(JSON.stringify(nowBody), { status: 200 });
          }
          if (u.includes('/api/studio/mes/events')) {
            return new Response(JSON.stringify({ ok: true, events: [] }), { status: 200 });
          }
          return new Response('not found', { status: 404 });
        }) as typeof fetch,
      },
    );
    const outcome = await adapters[0].fetchSnapshotWithStatus!(new AbortController().signal, {
      id: 'dept_mes',
      name: 'MES系统团队',
      pathLabel: 'TMAI / MES系统团队',
    });
    assert.equal(outcome.kind, 'ok', `${label}: must not fail with invalid_display_time`);
    if (outcome.kind === 'ok') {
      assert.equal(outcome.snapshot.pages?.length, 2, `${label}: expected dual live screens`);
      const byId = new Map((outcome.snapshot.pages ?? []).map(p => [p.id, p]));
      assert.equal(byId.get('line.html')?.latestCommit, 'bbbb222', `${label}: must pick revision <= server display time`);
      assert.equal(byId.get('wms.html')?.latestCommit, 'cccc333', `${label}: must resolve timezone-less revision at +08:00`);
      const lineUrl = new URL(byId.get('line.html')!.liveUrl!, 'https://hub.example.test');
      assert.equal(lineUrl.searchParams.get('ts'), expectedTsParam);
    }
  }

  passed += 1;
  console.log('PASS #6392 parseLiveNowPayload unwraps {ok,data} envelope for legion-v7 /now and resolves dual live frames');
})();

console.log(`${passed} studio tests passed`);
