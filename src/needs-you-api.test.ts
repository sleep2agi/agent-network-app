// @ts-nocheck -- repository test scripts run directly under Bun.
// #6134 (父卡 #6130 PR 2) — 「Needs You（需要你）」聚合顶栏数据层、ETag 304 零 JSON.parse、老 Hub 静默降级、离屏停摆与 4 类路由单测
// run: bun src/needs-you-api.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  fetchNeedsYou,
  filterNeedsYouItems,
  isNeedsYouUnsupportedHub,
  NEEDS_YOU_PREVIEW_CAP,
  needsYouPath,
  parseNeedsYouPayload,
  resetNeedsYouSupportForTest,
  resolveNeedsYouRoute,
  shouldPollNeedsYou,
  type NeedsYouItem,
} from './needs-you-api';
import { clearConditionalReads } from './conditional-get';
import type { HubConfig } from './api';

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

// 1. 路径构造与 limit 钳制
{
  ck('needsYouPath 附带 network_id 与默认 limit=30，缺 networkId 时省略参数',
    needsYouPath({ networkId: 'net_1' }) === '/api/needs-you?network_id=net_1&limit=30'
    && needsYouPath({}) === '/api/needs-you?limit=30'
    && needsYouPath({ networkId: 'net_1' }, 999) === '/api/needs-you?network_id=net_1&limit=50'
    && needsYouPath({ networkId: 'net_1' }, 0) === '/api/needs-you?network_id=net_1&limit=1');
}

// 2. 200 → ETag 304 零 JSON.parse 缓存复用 + 跨账号/网络/token 隔离
{
  clearConditionalReads();
  resetNeedsYouSupportForTest();
  const cfgA: HubConfig = { serverUrl: 'http://hub-ny.invalid', token: 'tok_a', networkId: 'net_a', profileId: 'p_a' };
  const seen: { url: string; inm: string | null }[] = [];
  const origParse = JSON.parse;
  let parseCount = 0;
  JSON.parse = ((...args: Parameters<typeof JSON.parse>) => {
    parseCount++;
    return origParse(...args);
  }) as typeof JSON.parse;

  let etag = '"ny-v1"';
  let body: Record<string, unknown> = {
    ok: true,
    total: 4,
    counts: { replies: 1, alerts: 1, approvals: 1, failed_tasks: 1 },
    items: [
      {
        kind: 'reply',
        id: 'm_1',
        title: '通信鸽 发来回复',
        preview: '请确认发版时间',
        alias: '通信鸽',
        node_id: 'n_1',
        action_target: { kind: 'chat', alias: '通信鸽', node_id: 'n_1', message_id: 'm_1' },
        at: '2026-12-12 04:30:00',
      },
      {
        kind: 'alert',
        id: 'a_1',
        title: '主微软视频鸽 需要重新登录',
        preview: 'Antigravity 授权已失效',
        alias: '主微软视频鸽',
        node_id: 'n_2',
        action_target: { kind: 'node', alias: '主微软视频鸽', node_id: 'n_2', reason: 'agy_login' },
        at: '2026-12-12 04:29:00',
      },
      {
        kind: 'approval',
        id: 'sk_1',
        title: '待审技能：deploy-check',
        preview: 'v1.2.0 等待管理员审核',
        alias: '通信鸽2号',
        node_id: null,
        action_target: { kind: 'skill_review', skill_id: 'sk_1', slug: 'deploy-check', version: '1.2.0' },
        at: '2026-12-12 04:28:00',
      },
      {
        kind: 'failed_task',
        id: 't_1',
        title: '任务执行失败',
        preview: 'CI 构建超时',
        alias: '通信鸽4号',
        node_id: 'n_4',
        action_target: { kind: 'chat', alias: '通信鸽4号', node_id: 'n_4', task_id: 't_1' },
        at: '2026-12-12 04:27:00',
      },
    ],
  };

  const mockFetch = (async (url: string, init?: RequestInit) => {
    const inm = new Headers(init?.headers).get('if-none-match');
    seen.push({ url: String(url), inm });
    if (inm === etag) return new Response(null, { status: 304, headers: { etag } });
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json', etag },
    });
  }) as unknown as typeof fetch;

  try {
    const r1 = await fetchNeedsYou(cfgA, { fetchImpl: mockFetch });
    const parsesAfter200 = parseCount;
    ck('首次 200 正确解析 total/counts/items 且不带 If-None-Match',
      r1.kind === 'ok'
      && r1.snapshot.total === 4
      && r1.snapshot.items.length === 4
      && seen[0].inm === null
      && parsesAfter200 === 1);

    const r2 = await fetchNeedsYou(cfgA, { fetchImpl: mockFetch });
    ck('二次轮询携带 If-None-Match 命中 304：直接复用内存缓存，零 JSON.parse',
      r2.kind === 'not_modified'
      && seen[1].inm === '"ny-v1"'
      && r2.snapshot.total === 4
      && parseCount === parsesAfter200,
      `parsesAfter200=${parsesAfter200} parseCount=${parseCount}`);

    if (r2.kind === 'not_modified') r2.snapshot.items.push({ ...r2.snapshot.items[0], id: 'mut' });
    const r3 = await fetchNeedsYou(cfgA, { fetchImpl: mockFetch });
    ck('304 返回独立副本，外部修改不污染缓存',
      r3.kind === 'not_modified' && r3.snapshot.items.length === 4 && parseCount === parsesAfter200);

    // 跨网络 / 跨 token / 跨账号 / 跨 Hub 严格隔离
    seen.length = 0;
    await fetchNeedsYou({ ...cfgA, networkId: 'net_b' }, { fetchImpl: mockFetch });
    await fetchNeedsYou({ ...cfgA, token: 'tok_b' }, { fetchImpl: mockFetch });
    await fetchNeedsYou({ ...cfgA, profileId: 'p_b' }, { fetchImpl: mockFetch });
    await fetchNeedsYou({ ...cfgA, serverUrl: 'http://hub-ny-2.invalid' }, { fetchImpl: mockFetch });
    ck('切换 networkId / token / profileId / serverUrl 均独立隔离，绝不复用原 ETag',
      seen.length === 4 && seen.every(s => s.inm === null));

    // 清零态更新（total === 0）
    etag = '"ny-v2"';
    body = { ok: true, total: 0, counts: { replies: 0, alerts: 0, approvals: 0, failed_tasks: 0 }, items: [] };
    const rZero = await fetchNeedsYou(cfgA, { fetchImpl: mockFetch });
    ck('服务端变更 ETag 返回 total=0 时正确更新为空快照',
      rZero.kind === 'ok' && rZero.snapshot.total === 0 && rZero.snapshot.items.length === 0);
  } finally {
    JSON.parse = origParse;
    clearConditionalReads();
  }
}

// 3. 老 Hub（0.9.3）自动静默降级：404 / 501 / 403 / 非 JSON / 缺字段均记住并 0 重复请求
{
  resetNeedsYouSupportForTest();
  clearConditionalReads();
  const cases: Array<{ name: string; url: string; res: () => Response }> = [
    { name: '404 Not Found', url: 'http://old-404.invalid', res: () => new Response('Not Found', { status: 404 }) },
    { name: '501 Not Implemented', url: 'http://old-501.invalid', res: () => new Response('{}', { status: 501 }) },
    { name: '403 user_token_required', url: 'http://old-403.invalid', res: () => new Response('{"error":"user_token_required"}', { status: 403 }) },
    { name: 'HTML 非 JSON', url: 'http://old-html.invalid', res: () => new Response('<html>404</html>', { status: 200, headers: { 'content-type': 'text/html' } }) },
    { name: '缺 counts/items 的 stub 200', url: 'http://old-stub.invalid', res: () => new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }) },
  ];
  let allSilent = true;
  for (const c of cases) {
    let hits = 0;
    const f = (async () => { hits++; return c.res(); }) as unknown as typeof fetch;
    const cfg = { serverUrl: c.url, token: 'tok', networkId: 'net_1' };
    const a = await fetchNeedsYou(cfg, { fetchImpl: f });
    const b = await fetchNeedsYou(cfg, { fetchImpl: f });
    if (a.kind !== 'unsupported' || b.kind !== 'unsupported' || hits !== 1 || !isNeedsYouUnsupportedHub(c.url)) {
      allSilent = false;
      console.error('case failed:', c.name, { a, b, hits });
    }
  }
  ck('老 Hub 404/501/403/非JSON/stub 均静默返回 unsupported 并记住该 Hub，二次调用 0 网络请求', allSilent);
}

// 4. 4 类路由跳转与复数枚举兼容
{
  const pluralSnap = parseNeedsYouPayload({
    ok: true,
    total: 4,
    counts: { replies: 1, alerts: 1, approvals: 1, failed_tasks: 1 },
    items: [
      { kind: 'replies', id: 'r1', title: '私信', preview: 'hi', alias: null, node_id: null, action_target: { kind: 'human_dm', username: 'alice', message_id: 'm1' }, at: '' },
      { kind: 'alerts', id: 'a1', title: '节点异常', preview: 'err', alias: '节点A', node_id: 'n1', action_target: { kind: 'node', alias: '节点A', node_id: 'n1', reason: 'status' }, at: '' },
      { kind: 'approvals', id: 's1', title: '待审技能', preview: 'v1', alias: null, node_id: null, action_target: { kind: 'skill_review', skill_id: 's1', slug: 'foo', version: '1.0' }, at: '' },
      { kind: 'failed_tasks', id: 'f1', title: '失败任务', preview: 'timeout', alias: '节点B', node_id: 'n2', action_target: { kind: 'chat', alias: '节点B', node_id: 'n2', task_id: 'f1' }, at: '' },
    ],
  });
  ck('兼容 Hub PR #4174 精准结构及复数 kind 枚举归一化',
    pluralSnap !== null
    && pluralSnap.items.map(i => i.kind).join(',') === 'reply,alert,approval,failed_task');

  const items = pluralSnap!.items;
  const rDm = resolveNeedsYouRoute(items[0], 'net_1');
  const rNode = resolveNeedsYouRoute(items[1], 'net_1');
  const rSkill = resolveNeedsYouRoute(items[2], 'net_1');
  const rChat = resolveNeedsYouRoute(items[3], 'net_1');
  ck('4 类条目路由精准落位：human_dm→私信、alert→节点详情、approval→技能审核、failed_task/reply→Agent 对话',
    rDm?.kind === 'dm' && rDm.username === 'alice'
    && rNode?.kind === 'node' && rNode.alias === '节点A'
    && rSkill?.kind === 'skill_review' && rSkill.skillId === 's1'
    && rChat?.kind === 'chat' && rChat.alias === '节点B' && rChat.networkId === 'net_1');
}

// 5. 前 8 条预览裁剪 + 分类筛选 + 离屏停轮询护栏
{
  const many: NeedsYouItem[] = Array.from({ length: 12 }, (_, i) => ({
    kind: i % 2 === 0 ? 'reply' : 'alert',
    id: `id_${i}`,
    title: `条目 ${i}`,
    preview: `摘要 ${i}`,
    alias: `agent_${i}`,
    node_id: `n_${i}`,
    action_target: i % 2 === 0
      ? { kind: 'chat', alias: `agent_${i}`, node_id: `n_${i}` }
      : { kind: 'node', alias: `agent_${i}`, node_id: `n_${i}`, reason: 'status' },
    at: '2026-12-12 04:00:00',
  }));
  const preview8 = filterNeedsYouItems(many, 'all', false);
  const all12 = filterNeedsYouItems(many, 'all', true);
  const alertsOnly = filterNeedsYouItems(many, 'alert', false);
  ck('默认展开最多展示前 8 条并标注 hasMore，切换查看全部与分类筛选准确',
    NEEDS_YOU_PREVIEW_CAP === 8
    && preview8.visible.length === 8 && preview8.hasMore === true
    && all12.visible.length === 12 && all12.hasMore === false
    && alertsOnly.visible.length === 6 && alertsOnly.visible.every(i => i.kind === 'alert'));

  ck('shouldPollNeedsYou 仅在挂载 + 页面可见 + 窗口聚焦时允许轮询',
    shouldPollNeedsYou({ mounted: true, pageVisible: true, windowFocused: true }) === true
    && shouldPollNeedsYou({ mounted: false, pageVisible: true, windowFocused: true }) === false
    && shouldPollNeedsYou({ mounted: true, pageVisible: false, windowFocused: true }) === false
    && shouldPollNeedsYou({ mounted: true, pageVisible: true, windowFocused: false }) === false);
}

// 6. UI 零噪音、离屏停摆与桌面/手机接入守卫
{
  const barSrc = readFileSync(join(import.meta.dir, 'NeedsYouBar.tsx'), 'utf8');
  const agentsSrc = readFileSync(join(import.meta.dir, 'AgentsScreen.tsx'), 'utf8');
  const appSrc = readFileSync(join(import.meta.dir, '..', 'App.tsx'), 'utf8');

  ck('NeedsYouBar 在 total <= 0 或不支持时 return null 零占位，并具备可见性/焦点/AppState/AbortController 护栏',
    barSrc.includes('if (!snapshot || snapshot.total <= 0) return null;')
    && barSrc.includes('visibilitychange')
    && barSrc.includes('AbortController')
    && barSrc.includes('AppState')
    && barSrc.includes('testID="needs-you-bar"')
    && barSrc.includes('testID="needs-you-toggle"')
    && barSrc.includes('testID="needs-you-panel"'));

  ck('AgentsScreen 与 App 贯通桌面/手机/平板首页的 NeedsYouBar 及 4 类落地跳转（含 SkillHub pending 审核页签）',
    agentsSrc.includes('<NeedsYouBar')
    && agentsSrc.includes('onOpenSkillReview')
    && (appSrc.match(/onOpenSkillReview=\{\(\) => setScreen\(\{ name: 'hubSkills', tab: 'pending' \}\)\}/g) ?? []).length === 3
    && appSrc.includes("screen.name === 'hubSkills'"));
}

console.log(`\nneeds-you-api: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
