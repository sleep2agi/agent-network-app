// @ts-nocheck -- repository test scripts run directly under Bun.
// #5367 PR 2 — 客户端接入 GET /api/nodes?light=1 + ETag 304 零 JSON.parse 复用 + matchesCatalog 兼容 — run: bun src/nodes-light-etag.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fetchHubNodes, hubNodesPath, type HubConfig } from './api';
import { buildSections, matchesCatalog } from './agents-list';
import { __conditionalReadsSize, clearConditionalReads } from './conditional-get';

let pass = 0;
let total = 0;
const ck = (name: string, cond: boolean, extra = '') => {
  total++;
  if (cond) {
    pass++;
    console.log('✅', name);
  } else {
    console.log('❌', name, extra);
  }
};

// ── 1. hubNodesPath 查询参数构造 ───────────────────────────────────────────────────────
{
  const scoped = { networkId: 'net_1' };
  const unscoped = {};
  ck('默认全量保持原路径（带 network_id、不带 light=1）',
    hubNodesPath(scoped) === '/api/nodes?network_id=net_1'
    && hubNodesPath(unscoped) === '/api/nodes');
  ck('light: true 生成 /api/nodes?light=1（保留 network_id）',
    hubNodesPath(scoped, { light: true }) === '/api/nodes?light=1&network_id=net_1'
    && hubNodesPath(unscoped, { light: true }) === '/api/nodes?light=1');
  ck('单节点查询（nodeId / alias）即使误传 light: true 也绝不带 light=1（保护全量目录字段）',
    hubNodesPath(scoped, { light: true, nodeId: 'n_42' }) === '/api/nodes?network_id=net_1&node_id=n_42'
    && hubNodesPath(scoped, { light: true, alias: '通信鸽3号' }) === `/api/nodes?network_id=net_1&alias=${encodeURIComponent('通信鸽3号')}`);
}

// ── 2. ETag 304 零 JSON.parse 缓存复用 + 跨账号/网络/token 隔离 + 老 Hub 兼容 ─────────────
{
  const cfgA: HubConfig = { serverUrl: 'http://hub-a.invalid', token: 'tok_a', networkId: 'net_a', profileId: 'p_a' };
  const seen: { url: string; inm: string | null }[] = [];
  let responder: (url: string, inm: string | null) => Response;
  const origFetch = globalThis.fetch;
  const origParse = JSON.parse;
  let parseCount = 0;

  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const inm = new Headers(init?.headers).get('if-none-match');
    seen.push({ url: String(url), inm });
    return responder(String(url), inm);
  }) as unknown as typeof fetch;

  JSON.parse = ((...args: Parameters<typeof JSON.parse>) => {
    parseCount++;
    return origParse(...args);
  }) as typeof JSON.parse;

  const jsonRes = (body: unknown, etag?: string) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json', ...(etag ? { etag } : {}) },
    });
  const notModifiedRes = (etag: string) =>
    new Response(null, { status: 304, headers: { etag } });

  try {
    clearConditionalReads();
    let current = {
      etag: '"nodes-light-v1"',
      body: {
        ok: true,
        nodes: [
          { node_id: 'n_1', alias: '通信鸽3号', opencode_catalog_state: 'reported' },
          { node_id: 'n_2', alias: '通信鸽4号', opencode_catalog_state: 'reported_empty' },
        ],
      },
    };
    responder = (_u, inm) => (inm === current.etag ? notModifiedRes(current.etag) : jsonRes(current.body, current.etag));

    parseCount = 0;
    const r1 = await fetchHubNodes(cfgA, { light: true });
    const parsesAfter200 = parseCount;
    ck('首次 light=1 请求不带 If-None-Match，命中 ?light=1 且解析 1 次 JSON',
      seen[0].url === 'http://hub-a.invalid/api/nodes?light=1&network_id=net_a'
      && seen[0].inm === null
      && r1.nodes.length === 2
      && parsesAfter200 === 1);

    const r2 = await fetchHubNodes(cfgA, { light: true });
    const parsesAfter304 = parseCount;
    ck('二次 light=1 携带 If-None-Match 命中 304：直接复用内存缓存，零 JSON.parse 调用',
      seen[1].inm === '"nodes-light-v1"'
      && r2.nodes.length === 2
      && r2.nodes[0].alias === '通信鸽3号'
      && parsesAfter304 === parsesAfter200,
      `parsesAfter200=${parsesAfter200}, parsesAfter304=${parsesAfter304}`);

    ck('304 返回独立数组副本，调用方修改不会污染缓存',
      r2 !== r1 && r2.nodes !== r1.nodes);
    r2.nodes.push({ node_id: 'n_mut', alias: 'mutated' });
    const r3 = await fetchHubNodes(cfgA, { light: true });
    ck('修改返回数组后下一次 304 仍保持原 2 个节点且仍零 JSON.parse',
      r3.nodes.length === 2 && parseCount === parsesAfter200);

    // 服务端 ETag 更新 → 重新 200 并更新缓存
    current = {
      etag: '"nodes-light-v2"',
      body: { ok: true, nodes: [{ node_id: 'n_1', alias: '通信鸽3号', opencode_catalog_state: 'reported' }] },
    };
    const r4 = await fetchHubNodes(cfgA, { light: true });
    const parsesAfterV2 = parseCount;
    const r5 = await fetchHubNodes(cfgA, { light: true });
    ck('服务端变更 ETag 后返回 200 新数据，随后再次 304 零 JSON.parse',
      r4.nodes.length === 1
      && seen.at(-1)?.inm === '"nodes-light-v2"'
      && r5.nodes.length === 1
      && parseCount === parsesAfterV2);

    // 跨租户 / 跨网络 / 跨 token / 全量 vs 轻量严格隔离
    seen.length = 0;
    await fetchHubNodes({ ...cfgA, networkId: 'net_b' }, { light: true });
    await fetchHubNodes({ ...cfgA, token: 'tok_b' }, { light: true });
    await fetchHubNodes({ ...cfgA, serverUrl: 'http://hub-b.invalid' }, { light: true });
    await fetchHubNodes({ ...cfgA, profileId: 'p_b' }, { light: true });
    await fetchHubNodes(cfgA); // 全量不复用 light=1 的 ETag
    ck('切换 networkId / token / serverUrl / profileId 或切全量均独立隔离，绝不复用原 ETag',
      seen.length === 5 && seen.every(req => req.inm === null) && !seen[4].url.includes('light=1'));

    // clearConditionalReads 同步清空 ETag 与已解析缓存
    clearConditionalReads();
    seen.length = 0;
    responder = () => notModifiedRes('"nodes-light-v2"');
    let threw304 = false;
    try {
      await fetchHubNodes(cfgA, { light: true });
    } catch (e) {
      threw304 = /HTTP 304/.test(String(e));
    }
    ck('清空缓存后遇到意外 304 抛出错误，绝不返回残留数据',
      threw304 && seen[0].inm === null && __conditionalReadsSize() === 0);

    // 老 Hub（0.9.3，无 ETag）兼容
    clearConditionalReads();
    seen.length = 0;
    responder = () => jsonRes({ ok: true, nodes: [{ node_id: 'n_old', alias: '老节点', opencode_catalog: ['openai/gpt-5'] }] });
    const o1 = await fetchHubNodes(cfgA, { light: true });
    const o2 = await fetchHubNodes(cfgA, { light: true });
    ck('老 Hub（无 ETag）不发 If-None-Match、不占缓存且正常返回数据',
      o1.nodes[0].alias === '老节点'
      && o2.nodes[0].alias === '老节点'
      && seen.length === 2
      && seen.every(req => req.inm === null)
      && __conditionalReadsSize() === 0);
  } finally {
    globalThis.fetch = origFetch;
    JSON.parse = origParse;
    clearConditionalReads();
  }
}

// ── 3. matchesCatalog：优先读 opencode_catalog_state 三态/四态，老 Hub 无缝回退数组 ───────
{
  // 新 Hub light=1 省略 opencode_catalog 数组，仅保留 opencode_catalog_state
  const lightReported = { alias: '甲', status: 'idle', opencode_catalog_state: 'reported' as const };
  const lightEmpty = { alias: '乙', status: 'idle', opencode_catalog_state: 'reported_empty' as const };
  const lightUnreported = { alias: '丙', status: 'idle', opencode_catalog_state: 'unreported' as const };
  const lightNotReported = { alias: '丁', status: 'idle', opencode_catalog_state: 'not_reported' as const };
  // 老 Hub（无 opencode_catalog_state 字段），回退读 opencode_catalog 数组
  const legacyReported = { alias: '戊', status: 'idle', opencode_catalog: ['deepseek/chat'] };
  const legacyEmpty = { alias: '己', status: 'idle', opencode_catalog: [] as string[] };
  const legacyMissing = { alias: '庚', status: 'idle' };

  ck('新 Hub light=1: opencode_catalog_state=reported（无数组）命中 reported / 已上报',
    matchesCatalog(lightReported, 'reported')
    && matchesCatalog(lightReported, '已上报')
    && matchesCatalog(lightReported, '有清单')
    && !matchesCatalog(lightReported, 'missing')
    && !matchesCatalog(lightReported, '未上报'));

  ck('新 Hub light=1: reported_empty / unreported / not_reported 命中 missing / 未上报，不命中已上报',
    [lightEmpty, lightUnreported, lightNotReported].every(
      row => matchesCatalog(row, 'missing') && matchesCatalog(row, '未上报') && !matchesCatalog(row, 'reported') && !matchesCatalog(row, '已上报'),
    ));

  ck('老 Hub（无 opencode_catalog_state）无缝回退读 opencode_catalog 数组',
    matchesCatalog(legacyReported, '已上报')
    && !matchesCatalog(legacyReported, '未上报')
    && matchesCatalog(legacyEmpty, '未上报')
    && matchesCatalog(legacyMissing, 'missing'));

  const mixedFleet = [lightReported, lightEmpty, lightUnreported, lightNotReported, legacyReported, legacyEmpty, legacyMissing] as any[];
  const hitReported = buildSections(mixedFleet, '已上报').flatMap(s => s.data.map(r => r.alias)).sort();
  const hitMissing = buildSections(mixedFleet, '未上报').flatMap(s => s.data.map(r => r.alias)).sort();
  ck('buildSections 混合新老 Hub 节点时，按「已上报 / 未上报」筛选准确无回归',
    JSON.stringify(hitReported) === JSON.stringify(['戊', '甲'].sort())
    && JSON.stringify(hitMissing) === JSON.stringify(['丙', '丁', '乙', '己', '庚'].sort()),
    `reported=${hitReported.join(',')} missing=${hitMissing.join(',')}`);
}

// ── 4. 调用方审计护栏：列表/组织/侧栏走 light: true；详情/模型选择器严格保持全量 ─────────
{
  const read = (rel: string) => readFileSync(join(import.meta.dir, rel), 'utf8');
  const lightFiles = [
    '../App.tsx',
    './AgentsScreen.tsx',
    './ScheduledTasksScreen.tsx',
    './AgentTeams.tsx',
    './MemberEditor.tsx',
    './UserManagementPanel.tsx',
    './HubSkillsPane.tsx',
    './HubSecretsPane.tsx',
    './message-avatar-data.ts',
    './AvatarEditSection.tsx',
  ];
  const allLightOk = lightFiles.every(rel => {
    const src = read(rel);
    return src.includes('{ light: true }') && !/fetchHubNodes\([^,)]+\)/.test(src);
  });
  ck('列表 / 组织 / 侧栏 / 轮询等批量读取入口均使用 fetchHubNodes(..., { light: true })', allLightOk);

  const fullFiles = [
    './NodeModelSection.tsx',
    './ComposerModelPalette.tsx',
  ];
  const allFullOk = fullFiles.every(rel => {
    const src = read(rel);
    return src.includes('fetchHubNodes(') && !src.includes('light: true');
  });
  const detailSrc = read('./NodeDetailScreen.tsx');
  const detailSingleNodeOk = detailSrc.includes('fetchHubNode(nodesCfg, { alias, force: true })')
    && detailSrc.includes('fetchHubNode(effectiveCfg, { alias, force: true })')
    && !/fetchHubNodes\([^,)]+\)/.test(detailSrc);
  ck('节点详情页走单节点全量 fetchHubNode，模型选择器与 OpenCode/AGY 目录读取入口严格保持全量（不带 light: true）',
    allFullOk && detailSingleNodeOk);

  const chatSrc = read('./ChatScreen.tsx');
  ck('ChatScreen 模型面板目标解析与单节点轮询走单节点全量 fetchHubNode，其余全量列表走 light: true',
    chatSrc.includes('fetchHubNode(cfg, { nodeId: wantedNodeId })')
    && chatSrc.includes('fetchHubNode(cfg, { nodeId: wanted })')
    && !chatSrc.includes('const { nodes } = await fetchHubNodes(cfg);')
    && (chatSrc.match(/fetchHubNodes\(cfg,\s*\{\s*light:\s*true\s*\}\)/g) ?? []).length >= 2);
}

console.log(`\nnodes-light-etag: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
