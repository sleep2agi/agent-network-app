// #6121 — 组织架构矩阵实时协作流（live-flow 200/304/404 降级、泡泡/交付物硬上限、离屏停摆护栏）单测 — run: bun src/org-live-flow.test.ts
// @ts-expect-error app tsconfig 不带 node 类型; 运行时由 bun 提供。
import { readFileSync } from 'node:fs';
import {
  buildLegacyLiveFlowFromTasks,
  extractRealDeliverables,
  fetchOrgLiveFlow,
  fetchOrgPresence,
  ORG_LIVE_FLOW_MAX_BUBBLES,
  ORG_LIVE_FLOW_MAX_DELIVERABLES,
  ORG_LIVE_FLOW_PREVIEW_MAX,
  resetLiveFlowHubSupportForTest,
  selectFlyingDeliverables,
  selectVisibleBubbles,
  shouldPollOrgLiveFlow,
  trimPreview,
  type OrgLiveFlowSnapshot,
} from './org-live-flow';
import type { HubConfig, HubTask } from './api';

let pass = 0;
let total = 0;
const ck = (name: string, cond: boolean, detail?: unknown) => {
  total++;
  if (cond) {
    pass++;
    console.log('✅', name);
  } else {
    console.error('❌', name, detail ?? '');
  }
};

const cfg: HubConfig = {
  serverUrl: 'https://hub.example.com',
  token: 'utok_live_flow_test',
  networkId: 'net_main',
};

const NOW_ISO = '2026-12-12T00:30:00.000Z';
const NOW_MS = Date.parse(NOW_ISO);

// 1. 摘要裁剪（≤90字）与真实交付物提取（绝不虚构）
{
  const long = '第一行   包含多余空格\n第二行 ' + '字'.repeat(120);
  const trimmed = trimPreview(long);
  ck('trimPreview 合并空白并严格裁剪至 ≤90 字',
    trimmed.length <= ORG_LIVE_FLOW_PREVIEW_MAX && !trimmed.includes('\n') && trimmed.endsWith('…'));

  const repliedWithAll: HubTask = {
    task_id: 't_1',
    from_name: '通信鸽',
    to_name: '通信鸽3号',
    status: 'replied',
    content: '请完成 #6120',
    result: '已提交 PR #1959，完成需求卡 #6120 并通过 CI',
    meta_json: JSON.stringify({
      attachments: [{ type: 'file', name: 'matrix-preview.png', mime: 'image/png', size: 12345 }],
    }),
    created_at: '2026-12-12T00:25:00.000Z',
    completed_at: '2026-12-12T00:28:00.000Z',
  };
  const delivs = extractRealDeliverables(repliedWithAll);
  const both = extractRealDeliverables({ ...repliedWithAll, meta_json: JSON.stringify({
    attachments: [{ name: 'input.png' }], reply_attachments: [{ name: 'result.pdf' }],
  }) });
  ck('保留发起与回复附件方向，避免把原始材料画成交付', both[0]?.source === 'reply' && both[0]?.name === 'result.pdf'
    && both.some(item => item.source === 'request' && item.name === 'input.png'));
  ck('extractRealDeliverables 提取真实附件/PR/需求卡交付物',
    delivs.some(d => d.kind === 'file' && d.name === 'matrix-preview.png')
    && delivs.some(d => d.kind === 'pr' && d.label.includes('1959'))
    && delivs.some(d => d.kind === 'requirement' && d.label.includes('6120')));

  const pendingTask: HubTask = {
    task_id: 't_pending',
    from_name: '通信鸽',
    to_name: '通信鸽3号',
    status: 'pending',
    content: '进行中 PR #1959',
    result: '',
    created_at: '2026-12-12T00:29:00.000Z',
  };
  ck('未完成（非 replied）任务绝不虚构交付物',
    extractRealDeliverables(pendingTask).length === 0);
}

// 2. 新 Hub /api/org/live-flow 200 → since 增量 + If-None-Match 304 零重绘
{
  resetLiveFlowHubSupportForTest();
  const seenRequests: Array<{ url: string; ifNoneMatch: string | null }> = [];
  let callIdx = 0;
  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    seenRequests.push({ url, ifNoneMatch: headers.get('if-none-match') });
    callIdx += 1;
    if (callIdx === 1) {
      return new Response(
        JSON.stringify({
          ok: true,
          window_minutes: 15,
          cursor: 'cur_001',
          events: [
            {
              task_id: 't_100',
              from_name: '通信鸽',
              from_node_id: 'n_p0',
              to_name: '通信鸽3号',
              to_node_id: 'n_p3',
              status: 'replied',
              created_at: '2026-12-12T00:26:00.000Z',
              completed_at: '2026-12-12T00:27:00.000Z',
              message_preview: '派单 #6121',
              reply_preview: '已交付 PR #1960',
              deliverables: [{ kind: 'pr', label: 'PR #1960', source: 'reply' }, { kind: 'file', label: 'readme', source: 'request' }],
            },
          ],
          edges: [
            {
              from_name: '通信鸽',
              to_name: '通信鸽3号',
              count: 12,
              replied_count: 10,
              deliverable_count: 3,
              reply_deliverable_count: 2,
              latest_task_id: 't_100',
              latest_at: '2026-12-12T00:27:00.000Z',
              latest_preview: '派单 #6121',
              latest_status: 'replied',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json', ETag: '"etag-1"' } },
      );
    }
    return new Response(null, { status: 304, headers: { ETag: '"etag-1"' } });
  }) as unknown as typeof fetch;

  const first = await fetchOrgLiveFlow(cfg, { fetchImpl: mockFetch });
  ck('新 Hub /api/org/live-flow 200 解析事件/边/cursor/etag',
    first.kind === 'ok'
    && first.snapshot.source === 'live-flow'
    && first.snapshot.cursor === 'cur_001'
    && first.snapshot.etag === '"etag-1"'
    && first.snapshot.events.length === 1
    && first.snapshot.events[0].deliverables[0].source === 'reply'
    && first.snapshot.events[0].deliverables[1].source === 'request'
    && first.snapshot.edges[0].reply_deliverable_count === 2
    && first.snapshot.edges[0].count === 12
    && seenRequests[0].url.includes('/api/org/live-flow')
    && seenRequests[0].url.includes('window_minutes=15')
    && seenRequests[0].url.includes('include_scheduled=0'));

  const second = await fetchOrgLiveFlow(cfg, {
    prev: first.kind === 'ok' ? first.snapshot : null,
    fetchImpl: mockFetch,
  });
  ck('第二次轮询携带 since=cur_001 与 If-None-Match，遇 304 返回 not_modified 零重绘',
    second.kind === 'not_modified'
    && seenRequests[1].url.includes('since=cur_001')
    && seenRequests[1].ifNoneMatch === '"etag-1"');
}

// A valid empty status is distinct from an unavailable status. A live-flow 304
// should not freeze the online count or trigger a second fetch for legacy Hubs.
{
  const requests: URL[] = [];
  const ctrl = new AbortController();
  const status = (body: unknown, code = 200) => fetchOrgPresence({ ...cfg, networkId: 'team / north' }, {
    signal: ctrl.signal,
    fetchImpl: (async (url, init) => {
      requests.push(new URL(String(url)));
      if (init?.signal !== ctrl.signal) throw new Error('signal not forwarded');
      return new Response(JSON.stringify(body), { status: code });
    }) as typeof fetch,
  });
  const live = await status({ sessions: [
    { alias: '质检', status: 'working' }, { alias: '质检', status: 'offline' }, { alias: '工艺', status: 'idle' },
  ] });
  ck('矩阵复用组织在线口径，保留同名的真实在线会话，并限定到当前网络',
    live?.size === 2 && live.get('质检') === 'working' && live.get('工艺') === 'idle'
    && requests.length === 1 && requests[0].pathname === '/api/status'
    && requests[0].searchParams.get('light') === '1' && requests[0].searchParams.get('network_id') === 'team / north');
  ck('合法空列表可以显示零，错误或缺字段时保留上次状态',
    (await status({ sessions: [] }))?.size === 0 && await status({}) === undefined
    && await status({ sessions: [] }, 503) === undefined);
  ctrl.abort();
  ck('失焦后迟到的响应不可覆盖状态', await status({ sessions: [] }) === undefined);
}

// 3. 老 Hub 0.9.3（404）自动优雅降级为 /api/status?light=1 + /api/tasks?limit=40&skip_stats=1，并记住降级不再打 404
{
  resetLiveFlowHubSupportForTest();
  const legacyCfg: HubConfig = { serverUrl: 'https://legacy-hub.example.com', token: 'utok_legacy', networkId: 'net_old' };
  const urls: string[] = [];
  const legacyFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    if (url.includes('/api/org/live-flow')) {
      return new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
    }
    if (url.includes('/api/status')) {
      return new Response(
        JSON.stringify({ sessions: [{ alias: '通信鸽3号', status: 'working' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('/api/tasks')) {
      return new Response(
        JSON.stringify({
          tasks: [
            {
              task_id: 't_old_1',
              from_name: '通信鸽',
              to_name: '通信鸽3号',
              status: 'replied',
              content: '老 Hub 真实任务',
              result: '完成 #6121，提交 PR #1960',
              created_at: NOW_ISO,
              completed_at: NOW_ISO,
            },
            {
              task_id: 't_sched',
              from_name: 'scheduler',
              to_name: '通信鸽3号',
              status: 'replied',
              content: '定时巡检',
              result: '无变化',
              created_at: NOW_ISO,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;

  const r1 = await fetchOrgLiveFlow(legacyCfg, { fetchImpl: legacyFetch, nowMs: NOW_MS });
  const r2 = await fetchOrgLiveFlow(legacyCfg, { fetchImpl: legacyFetch, nowMs: NOW_MS });
  const liveFlowHits = urls.filter(u => u.includes('/api/org/live-flow')).length;
  ck('老 Hub 404 自动优雅降级为 light status + 限流 tasks(40)，过滤 scheduler 且二次轮询不再重复探测 404',
    r1.kind === 'ok'
    && r1.snapshot.source === 'legacy-fallback'
    && r1.snapshot.events.length === 1
    && r1.snapshot.events[0].task_id === 't_old_1'
    && r1.statusByAlias?.get('通信鸽3号') === 'working'
    && r2.kind === 'ok'
    && liveFlowHits === 1
    && urls.filter(u => u.includes('/api/status?light=1')).length === 2
    && urls.some(u => u.includes('/api/tasks?') && u.includes('limit=40') && u.includes('skip_stats=1')));
}

// A failed Hub is different from an idle legacy Hub. The workspace relies
// on a rejected fetch to distinguish a cached snapshot from a fresh one.
{
  const cfg: HubConfig = { serverUrl: 'https://flow-state.example.com', token: 'test', networkId: 'test' };
  const run = (status?: object, tasks?: object) => fetchOrgLiveFlow(cfg, {
    fetchImpl: (async url => {
      const path = new URL(String(url)).pathname;
      const body = path === '/api/status' ? status : path === '/api/tasks' ? tasks : null;
      return new Response(JSON.stringify(body), { status: body ? 200 : 503 });
    }) as typeof fetch, nowMs: NOW_MS,
  });
  const unavailable = () => false;
  ck('all 503 responses cannot create a fresh empty snapshot', await run().then(unavailable, () => true));
  ck('malformed fallback data is not live', await run({}, {}).then(unavailable, () => true));
  const idle = await run(undefined, { tasks: [] });
  ck('an empty task list is still a valid legacy response', idle.kind === 'ok' && !idle.snapshot.events.length);
  const statusOnly = await run({ sessions: [] });
  ck('a valid session response still works by itself', statusOnly.kind === 'ok' && statusOnly.statusByAlias?.size === 0);
}

// 4. 高频同向边折叠 + 泡泡硬上限 ≤ 5 + 交付物硬上限 ≤ 6（方向为执行方 → 发起方）
{
  const manyTasks: HubTask[] = [];
  for (let i = 0; i < 12; i++) {
    manyTasks.push({
      task_id: `t_freq_${i}`,
      from_name: '通信鸽',
      to_name: '通信鸽3号',
      status: 'replied',
      content: `高频消息 ${i}`,
      result: `完成 PR #${1900 + i}`,
      created_at: new Date(NOW_MS - i * 5_000).toISOString(),
      completed_at: new Date(NOW_MS - i * 4_000).toISOString(),
    });
  }
  for (let j = 0; j < 8; j++) {
    manyTasks.push({
      task_id: `t_pair_${j}`,
      from_name: `发起者${j}`,
      to_name: `执行者${j}`,
      status: 'replied',
      content: `协作消息 ${j}`,
      result: `交付 PR #${2000 + j}`,
      created_at: new Date(NOW_MS - (j + 1) * 10_000).toISOString(),
      completed_at: new Date(NOW_MS - (j + 1) * 9_000).toISOString(),
    });
  }
  const snap: OrgLiveFlowSnapshot = buildLegacyLiveFlowFromTasks(manyTasks, 15, NOW_MS);
  const bubbles = selectVisibleBubbles(snap);
  const flying = selectFlyingDeliverables(snap);
  const freqEdge = bubbles.find(b => b.fromName === '通信鸽' && b.toName === '通信鸽3号');

  ck('高频同向边折叠为单条边并保留 ×12 计数，活跃泡泡严格 ≤ 5',
    ORG_LIVE_FLOW_MAX_BUBBLES === 5
    && bubbles.length === 5
    && freqEdge?.count === 12);

  ck('真实交付物飘动严格 ≤ 6，且方向为执行方(to_name) → 发起方(from_name)',
    ORG_LIVE_FLOW_MAX_DELIVERABLES === 6
    && flying.length === 6
    && flying[0].fromAlias === '通信鸽3号'
    && flying[0].toAlias === '通信鸽'
    && flying[0].kind === 'pr');
}

// 5. 离屏 / 失焦停摆性能护栏
{
  ck('shouldPollOrgLiveFlow 仅在挂载 + 页面可见 + 窗口聚焦时返回 true',
    shouldPollOrgLiveFlow({ mounted: true, pageVisible: true, windowFocused: true }) === true
    && shouldPollOrgLiveFlow({ mounted: false, pageVisible: true, windowFocused: true }) === false
    && shouldPollOrgLiveFlow({ mounted: true, pageVisible: false, windowFocused: true }) === false
    && shouldPollOrgLiveFlow({ mounted: true, pageVisible: true, windowFocused: false }) === false);
}

// 6. 组件与源码护栏（零 WebGL/Three.js、visibilitychange/blur 清理、GPU transform/opacity、按需 fetchTaskDetail、LiveOrgMap light=1）
{
  const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const viewCode = stripComments(readFileSync(new URL('./OrgMatrixView.tsx', import.meta.url), 'utf8'));
  const liveMapCode = stripComments(readFileSync(new URL('./LiveOrgMap.tsx', import.meta.url), 'utf8'));
  const apiCode = stripComments(readFileSync(new URL('./api.ts', import.meta.url), 'utf8'));
  const i18nCode = readFileSync(new URL('./i18n-agent-org.ts', import.meta.url), 'utf8');

  ck('OrgMatrixView 接入实时协作流、离屏/失焦中断、prefers-reduced-motion、GPU 合成动效、按需单条详情抽屉，且零 WebGL/Three.js',
    viewCode.includes('fetchOrgLiveFlow')
    && viewCode.includes('fetchTaskDetail')
    && viewCode.includes('visibilitychange')
    && viewCode.includes('AbortController')
    && viewCode.includes('prefers-reduced-motion')
    && viewCode.includes('translate3d')
    && viewCode.includes('testID="org-matrix-motion-toggle"')
    && viewCode.includes('testID="org-matrix-detail-drawer"')
    && !viewCode.includes('three')
    && !viewCode.includes('WebGL')
    && i18nCode.includes("'agentOrg.matrix.pauseMotion':"));

  ck('LiveOrgMap 通过 fetchScopedStatus 走 /api/status?light=1 轻载荷',
    liveMapCode.includes('fetchScopedStatus(p.cfg)')
    && apiCode.includes('`/api/status?light=1${cfg.networkId'));

  ck('可点击泡泡与交付物容器自身保持空间稳定（仅内部指示元素做 GPU translate3d 动效，不晃动点击热区）',
    !viewCode.includes('styles.bubbleCard,\n                        animStyle')
    && !viewCode.includes('styles.deliverablePill,\n                        glideStyle')
    && viewCode.includes('styles.deliverableIconTrack, glideStyle')
    && viewCode.includes('...arcAnimStyle'));
}

console.log(`\norg-live-flow: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
