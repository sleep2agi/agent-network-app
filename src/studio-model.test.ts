// #6329 (parent #6289) — Unit tests for independent Studio entry, multi-org switcher,
// live filtering, optional external adapter fallback, and zero-regression navigation guards.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setLanguagePreference, t as translate } from './i18n';
import './i18n-studio';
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
  normalizeStudioRequirements,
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

test('switching org filters members and requirements by department subtree immediately', () => {
  const tmaiTree = collectDepartmentSubtreeIds(sampleOrg, 'dept_tmai');
  assert.deepEqual([...tmaiTree].sort(), ['dept_mes', 'dept_tmai']);

  const allMembers = normalizeStudioMembers(sampleNodes, sampleSessions, sampleOrg, STUDIO_ALL_ORG_ID);
  assert.equal(allMembers.length, 4);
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

  const metrics = computeStudioMetrics(cliMembers, cliReqs, null);
  assert.equal(metrics.mode, 'generic');
  assert.equal(metrics.totalMembers, 1);
  assert.equal(metrics.onlineCount, 1);
  assert.equal(metrics.activeItems, 1);
  assert.equal(metrics.overallProgressPct, 75);
});

test('desktop navigation places independent studio tab right below org and above settings without touching org or mobile', () => {
  const appSrc = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  const desktopBlock = appSrc.slice(appSrc.indexOf('const DESKTOP_TABS = ['), appSrc.indexOf('] as const;', appSrc.indexOf('const DESKTOP_TABS = [')));
  const desktopKeys = [...desktopBlock.matchAll(/key:\s*'([a-z]+)'/g)].map(m => m[1]);
  assert.deepEqual(desktopKeys, ['agents', 'tasks', 'scheduled', 'messages', 'server', 'org', 'studio', 'settings']);
  assert(desktopBlock.includes("key: 'studio', label: 'nav.studio', icon: 'pulse-outline', iconActive: 'pulse'"));
  assert(appSrc.includes("lazy(() => import('./src/StudioScreen'))"));
  assert(appSrc.includes("screen.name === 'studio' ? <Suspense"));

  // Mobile tabs remain untouched
  const mobileBlock = appSrc.slice(appSrc.indexOf('const MOBILE_TABS = ['), appSrc.indexOf('] as const;', appSrc.indexOf('const MOBILE_TABS = [')));
  assert.equal(mobileBlock.includes('studio'), false);
});

test('bilingual i18n keys exist and obey copy redlines', () => {
  setLanguagePreference('zh');
  assert.equal(translate('nav.studio'), '协同作战台');
  setLanguagePreference('en');
  assert.equal(translate('nav.studio'), 'Studio');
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

console.log(`${passed}/6 studio tests passed`);
