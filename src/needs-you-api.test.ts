// @ts-nocheck -- repository test scripts run directly under Bun.
// #6134 (父卡 #6130 PR 2) — 「Needs You（需要你）」聚合顶栏数据层、ETag 304 零 JSON.parse、老 Hub 静默降级、离屏停摆与 4 类路由单测
// run: bun src/needs-you-api.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  computeFilterGroups,
  fetchNeedsYou,
  filterNeedsYouItems,
  isNeedsYouKindUnsupportedHub,
  isNeedsYouUnsupportedHub,
  NEEDS_YOU_PREVIEW_CAP,
  needsYouPath,
  parseNeedsYouPayload,
  resetNeedsYouSupportForTest,
  resolveNeedsYouPanelState,
  resolveNeedsYouRoute,
  shouldPollNeedsYou,
  type NeedsYouItem,
  type NeedsYouSnapshot,
} from './needs-you-api';
import { clearConditionalReads } from './conditional-get';
import { resolvePalette, THEME_STYLE_IDS } from './theme';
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

// 1. 路径构造、limit 钳制与 ?kind= 参数透传
{
  ck('needsYouPath 附带 network_id 与默认 limit=30，支持 ?kind= 且缺 networkId 时省略参数',
    needsYouPath({ networkId: 'net_1' }) === '/api/needs-you?network_id=net_1&limit=30'
    && needsYouPath({}) === '/api/needs-you?limit=30'
    && needsYouPath({ networkId: 'net_1' }, 999) === '/api/needs-you?network_id=net_1&limit=50'
    && needsYouPath({ networkId: 'net_1' }, 0) === '/api/needs-you?network_id=net_1&limit=1'
    && needsYouPath({ networkId: 'net_1' }, 30, 'failed_task') === '/api/needs-you?network_id=net_1&limit=30&kind=failed_task'
    && needsYouPath({}, 30, 'reply') === '/api/needs-you?limit=30&kind=reply'
    && needsYouPath({ networkId: 'net_1' }, 30, 'alert') === '/api/needs-you?network_id=net_1&limit=30&kind=alert'
    && needsYouPath({ networkId: 'net_1' }, 30, 'approval') === '/api/needs-you?network_id=net_1&limit=30&kind=approval');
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

  ck('NeedsYouBar 在 total <= 0 或不支持时只保留筛选，操作入口零占位，并具备可见性/焦点/AppState/AbortController/Esc回焦/无障碍护栏',
    /if \(!snapshot \|\| snapshot.total <= 0\) \{\s*return inlineTabs \? \(\s*<View testID="conversation-tabs-bar"[^>]*>\s*\{inlineTabs\}\s*<\/View>\s*\) : null;/.test(barSrc)
    && !barSrc.includes('needs-you-badge-')
    && barSrc.includes('visibilitychange')
    && barSrc.includes('AbortController')
    && barSrc.includes('AppState')
    && barSrc.includes('Escape')
    && barSrc.includes('toggleRef.current?.focus')
    && barSrc.includes('needs-you-live-region')
    && barSrc.includes('radius.control')
    && barSrc.includes('minHeight: 44')
    && barSrc.includes('minHeight: 56')
    && barSrc.includes('testID="needs-you-bar"')
    && barSrc.includes('testID="needs-you-card"')
    && barSrc.includes('testID="needs-you-toggle"')
    && barSrc.includes('testID="needs-you-panel"'));

  ck('AgentsScreen 与 App 贯通桌面/手机/平板首页的 NeedsYouBar 及 4 类落地跳转（含 SkillHub pending 审核页签）',
    agentsSrc.includes('<NeedsYouBar')
    && agentsSrc.includes('onOpenSkillReview')
    && (appSrc.match(/onOpenSkillReview=\{\(\) => setScreen\(\{ name: 'hubSkills', tab: 'pending' \}\)\}/g) ?? []).length === 3
    && appSrc.includes("screen.name === 'hubSkills'"));
}

// 7. #6158 DoD 3/4 — ?kind= 服务端按类筛选、ETag 隔离、老 Hub 400 kind_unsupported、老 Hub 忽略 kind 兜底
{
  resetNeedsYouSupportForTest();
  clearConditionalReads();
  const cfgNew: HubConfig = { serverUrl: 'http://hub-kind-new.invalid', token: 'tok', networkId: 'net_1', profileId: 'p1' };
  const requested: string[] = [];
  const makeItem = (kind: NeedsYouItem['kind'], idx: number): NeedsYouItem => ({
    kind,
    id: `${kind}_${idx}`,
    title: `${kind} 标题 ${idx}`,
    preview: `${kind} 摘要 ${idx}`,
    alias: `节点${idx}`,
    node_id: `n_${idx}`,
    action_target: kind === 'approval'
      ? { kind: 'skill_review', skill_id: `sk_${idx}`, slug: `slug-${idx}`, version: '1.0.0' }
      : kind === 'alert'
        ? { kind: 'node', alias: `节点${idx}`, node_id: `n_${idx}`, reason: 'status' }
        : { kind: 'chat', alias: `节点${idx}`, node_id: `n_${idx}`, task_id: `t_${idx}` },
    at: '2026-12-12 08:30:00',
  });
  const default30: NeedsYouItem[] = [
    ...Array.from({ length: 20 }, (_, i) => makeItem('reply', i)),
    ...Array.from({ length: 10 }, (_, i) => makeItem('alert', i)),
  ];
  const failed6: NeedsYouItem[] = Array.from({ length: 6 }, (_, i) => makeItem('failed_task', i));
  const counts49 = { replies: 20, alerts: 13, approvals: 10, failed_tasks: 6 };

  const newHubFetch = (async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    const kind = u.searchParams.get('kind');
    requested.push(`${u.pathname}${u.search}`);
    const etag = kind ? `"ny-kind-${kind}-v1"` : '"ny-all-v1"';
    const inm = new Headers(init?.headers).get('if-none-match');
    if (inm === etag) return new Response(null, { status: 304, headers: { etag } });
    const items = kind === 'failed_task' ? failed6 : default30;
    return new Response(JSON.stringify({ ok: true, total: 49, counts: counts49, items }), {
      status: 200,
      headers: { 'content-type': 'application/json', etag },
    });
  }) as unknown as typeof fetch;

  const allRes = await fetchNeedsYou(cfgNew, { fetchImpl: newHubFetch });
  const failRes1 = await fetchNeedsYou(cfgNew, { kind: 'failed_task', fetchImpl: newHubFetch });
  const failRes2 = await fetchNeedsYou(cfgNew, { kind: 'failed_task', fetchImpl: newHubFetch });
  ck('新 Hub 默认 30 条含 0 条失败任务；切 failed_task 发 ?kind=failed_task 返回完整 6 条并独立命中 ETag 304',
    allRes.kind === 'ok' && allRes.snapshot.items.length === 30
    && allRes.snapshot.items.filter(i => i.kind === 'failed_task').length === 0
    && failRes1.kind === 'ok' && !failRes1.legacyFiltered
    && failRes1.snapshot.items.length === 6 && failRes1.snapshot.items.every(i => i.kind === 'failed_task')
    && failRes2.kind === 'not_modified' && failRes2.snapshot.items.length === 6
    && requested.some(r => r.includes('kind=failed_task')));

  // 老 Hub 对 ?kind= 返回 400：仅记住 kind_unsupported，不封杀整个 /api/needs-you
  const cfgOld400: HubConfig = { serverUrl: 'http://hub-old-400.invalid', token: 'tok', networkId: 'net_1' };
  let hits400 = 0;
  const old400Fetch = (async (url: string) => {
    const u = new URL(url);
    if (u.searchParams.get('kind')) {
      hits400++;
      return new Response('{"error":"invalid_param"}', { status: 400, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ ok: true, total: 49, counts: counts49, items: default30 }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;

  const baseOld = await fetchNeedsYou(cfgOld400, { fetchImpl: old400Fetch });
  const k1 = await fetchNeedsYou(cfgOld400, { kind: 'failed_task', fetchImpl: old400Fetch });
  const k2 = await fetchNeedsYou(cfgOld400, { kind: 'failed_task', fetchImpl: old400Fetch });
  ck('老 Hub 对 ?kind= 返回 400 仅记住 kind_unsupported（二次 0 网络请求），整接口仍保持可用',
    baseOld.kind === 'ok'
    && k1.kind === 'kind_unsupported' && k2.kind === 'kind_unsupported' && hits400 === 1
    && isNeedsYouKindUnsupportedHub(cfgOld400.serverUrl)
    && !isNeedsYouUnsupportedHub(cfgOld400.serverUrl));

  // 老 Hub 忽略 ?kind= 返回混合 30 条（0 条 failed_task）：客户端严格按目标 kind 过滤并标记 legacyFiltered，零错类泄露
  const cfgOldIgnore: HubConfig = { serverUrl: 'http://hub-old-ignore.invalid', token: 'tok', networkId: 'net_1' };
  const oldIgnoreFetch = (async () => new Response(
    JSON.stringify({ ok: true, total: 49, counts: counts49, items: default30 }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  )) as unknown as typeof fetch;
  const igRes = await fetchNeedsYou(cfgOldIgnore, { kind: 'failed_task', fetchImpl: oldIgnoreFetch });
  ck('老 Hub 忽略 ?kind= 返回混合切片时，严格滤出目标类（0 条错类）并标记 legacyFiltered=true',
    igRes.kind === 'ok' && igRes.legacyFiltered === true && igRes.snapshot.items.length === 0);

  clearConditionalReads();
}

// 8. #6158 DoD 2 — 水平整项分组算法（首组、末组、放大字号 0 半项截断，末项距右边界 ≥ 12）
{
  const widths5 = [68, 72, 84, 84, 78]; // 全部 49 / 待回复 20 / 节点异常 13 / 待审技能 10 / 失败任务 6
  const wide = computeFilterGroups(widths5, 560, { edgePadding: 12, gap: 4, arrowSlotWidth: 44 });
  ck('宽容器（560px）全部 5 项平铺不溢出（overflows=false，1 组含 0..4）',
    !wide.overflows && wide.groups.length === 1 && wide.groups[0].join(',') === '0,1,2,3,4');

  const phone = computeFilterGroups(widths5, 358, { edgePadding: 12, gap: 4, arrowSlotWidth: 44 });
  const phoneInner = 358 - 88 - 24;
  const phoneFits = phone.groups.every(g => {
    const used = g.reduce((acc, idx) => acc + widths5[idx], 0) + Math.max(0, g.length - 1) * 4;
    return used <= phoneInner;
  });
  ck('窄屏（358px）整项分组：无重复漏项、每组严格 ≤ (width - 88 - 24)、末组完整含 failed_task(4)',
    phone.overflows
    && phone.groups.flat().join(',') === '0,1,2,3,4'
    && phoneFits
    && phone.groups[phone.groups.length - 1].includes(4));

  const largeWidths = widths5.map(w => Math.ceil(w * 1.35));
  const enlarged = computeFilterGroups(largeWidths, 358, { edgePadding: 12, gap: 4, arrowSlotWidth: 44 });
  const enlargedFits = enlarged.groups.every(g => {
    const used = g.reduce((acc, idx) => acc + largeWidths[idx], 0) + Math.max(0, g.length - 1) * 4;
    return used <= phoneInner || g.length === 1;
  });
  ck('放大字号（1.35×）整项分组仍 0 半项截断且不丢项',
    enlarged.overflows
    && enlarged.groups.flat().join(',') === '0,1,2,3,4'
    && enlargedFits);
}

// 9. #6158 DoD 4 — 面板状态机（loading / updating / error / legacy_missing 6/0 兜底 / rows）
{
  const snap49: NeedsYouSnapshot = {
    total: 49,
    counts: { replies: 20, alerts: 13, approvals: 10, failed_tasks: 6 },
    items: Array.from({ length: 10 }, (_, i) => ({
      kind: 'reply' as const,
      id: `r_${i}`,
      title: `回复 ${i}`,
      preview: 'ok',
      alias: `A${i}`,
      node_id: `n_${i}`,
      action_target: { kind: 'chat' as const, alias: `A${i}`, node_id: `n_${i}` },
      at: '2026-12-12 08:00:00',
    })),
  };
  const stLoading = resolveNeedsYouPanelState({ snapshot: snap49, filter: 'failed_task', showAll: false, kindCacheItems: undefined, kindLoading: true, kindError: false });
  const stError = resolveNeedsYouPanelState({ snapshot: snap49, filter: 'failed_task', showAll: false, kindCacheItems: undefined, kindLoading: false, kindError: true });
  const stLegacy = resolveNeedsYouPanelState({ snapshot: snap49, filter: 'failed_task', showAll: false, kindCacheItems: [], kindLoading: false, kindError: false });
  const cachedFail: NeedsYouItem[] = [{ kind: 'failed_task', id: 'f_1', title: '失败 1', preview: 'err', alias: 'A1', node_id: 'n_1', action_target: { kind: 'chat', alias: 'A1', node_id: 'n_1' }, at: '2026-12-12 08:01:00' }];
  const stUpdating = resolveNeedsYouPanelState({ snapshot: snap49, filter: 'failed_task', showAll: false, kindCacheItems: cachedFail, kindLoading: true, kindError: false });
  const stRows = resolveNeedsYouPanelState({ snapshot: snap49, filter: 'failed_task', showAll: false, kindCacheItems: cachedFail, kindLoading: false, kindError: false });

  ck('面板状态机：loading / error / 老 Hub 6/0 legacy_missing / 有缓存静默更新 / 正常行全部精准分离、0 空白态',
    stLoading.kind === 'loading'
    && stError.kind === 'error'
    && stLegacy.kind === 'legacy_missing' && stLegacy.expectedCount === 6
    && stUpdating.kind === 'rows' && stUpdating.refreshing === true && stUpdating.visible.length === 1
    && stRows.kind === 'rows' && stRows.refreshing === false && stRows.visible.length === 1);
}

// 10. #6158 DoD 5 — 5 套主题 × 浅/深色（10 组合）WCAG 2.1 对比度核验
{
  const parseRgb = (c: string): [number, number, number, number] => {
    if (c.startsWith('#')) {
      const h = c.slice(1);
      const full = h.length === 3 ? h.split('').map(x => x + x).join('') : h;
      return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16), 1];
    }
    const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/.exec(c);
    if (!m) throw new Error(`unsupported color: ${c}`);
    return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
  };
  const blend = (fg: string, bg: string): [number, number, number] => {
    const [r1, g1, b1, a] = parseRgb(fg);
    const [r2, g2, b2] = parseRgb(bg);
    return [r1 * a + r2 * (1 - a), g1 * a + g2 * (1 - a), b1 * a + b2 * (1 - a)];
  };
  const lum = ([r, g, b]: [number, number, number]): number => {
    const f = (v: number) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (fg: string, bg: string): number => {
    const l1 = lum(blend(fg, bg));
    const l2 = lum(blend(bg, bg));
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const failures: string[] = [];
  for (const style of THEME_STYLE_IDS) {
    for (const mode of ['light', 'dark'] as const) {
      const p = resolvePalette(mode, style);
      const hoverOnCard = `rgb(${blend(p.rowHover, p.card).map(v => Math.round(v)).join(',')})`;
      const textPairs: Array<[string, number]> = [
        ['text/bg', ratio(p.text, p.bg)],
        ['textSecondary/bg', ratio(p.textSecondary, p.bg)],
        ['text/card', ratio(p.text, p.card)],
        ['textSecondary/card', ratio(p.textSecondary, p.card)],
        ['text/rowHover', ratio(p.text, hoverOnCard)],
        ['textSecondary/rowHover', ratio(p.textSecondary, hoverOnCard)],
        ['failed/card', ratio(p.failed, p.card)],
        ['accent/card', ratio(p.accent, p.card)],
      ];
      for (const [label, r] of textPairs) {
        if (r < 4.5) failures.push(`${style}/${mode} ${label}=${r.toFixed(2)} (<4.5)`);
      }
      const uiPairs: Array<[string, number]> = [
        ['accent/bg(focusRing)', ratio(p.accent, p.bg)],
        ['failed/rowHover(icon)', ratio(p.failed, hoverOnCard)],
      ];
      for (const [label, r] of uiPairs) {
        if (r < 3.0) failures.push(`${style}/${mode} ${label}=${r.toFixed(2)} (<3.0)`);
      }
    }
  }
  ck('5 套主题 × 浅/深色（10 组合）WCAG 2.1 对比度全达标（正文/状态字 ≥ 4.5:1，图标/下划线/焦点环 ≥ 3.0:1）',
    THEME_STYLE_IDS.length === 5 && failures.length === 0,
    failures.join('; '));
}

console.log(`\nneeds-you-api: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
