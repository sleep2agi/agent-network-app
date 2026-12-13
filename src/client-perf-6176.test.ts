// #6176 PR 2B — 客户端性能与体验 P0 优化回归测试
// 覆盖 4 大交付项：
//   1. 单节点查询 fetchHubNode（?node_id / ?alias）+ 15s TTL 缓存 + 并发 single-flight 去重 + 旧 Hub 0.9.5 兼容过滤 + 切号清空；
//   2. NodeDetailScreen 首帧 0ms 缓存直出（peekCachedSession / peekCachedHubNode）与告别 1.53 MB 全量轮询；
//   3. ChatScreen + ComposerModelPalette 消除「模型未知或已过期（旧版插件）」误报 + Request cancelled 友好超时文案；
//   4. ComposerModelPalette 本地有界持久化目录缓存（含 runtime/version 隔离、冷重启命中、Codex/AGY 持久化、字节与条数上限、切号清空）。
import { readFileSync } from 'node:fs';
import {
  clearHubNodeAndSessionCaches,
  fetchHubNode,
  fetchHubNodes,
  fetchStatus,
  friendlyNetworkErrorText,
  isAbortOrCancelError,
  peekCachedHubNode,
  peekCachedHubNodeNames,
  peekCachedSession,
  type HubConfig,
  type HubNode,
} from './api';
import { clearConditionalReads } from './conditional-get';
import {
  __resetScopedCatalogMemoryForTest,
  clearScopedCatalogCache,
  getScopedCatalogCache,
  getScopedRuntimeModelsCache,
  scopedCatalogCacheKey,
  setScopedCatalogCache,
  setScopedRuntimeModelsCache,
  type CatalogCacheScope,
  type PaletteCatalogSnapshot,
} from './composer-model-palette';
import { clearSwrMemoryCaches } from './swr-cache';

let passed = 0;
let failed = 0;
const ck = (name: string, ok: boolean, detail = '') => {
  if (ok) {
    passed++;
    console.log(`PASS: ${name}`);
  } else {
    failed++;
    console.error(`FAIL: ${name}${detail ? ` — ${detail}` : ''}`);
  }
};

const cfgA: HubConfig = {
  profileId: 'prof_a',
  serverUrl: 'http://hub-6176.invalid',
  token: 'tok_secret_a',
  networkId: 'net_a',
};

const cfgB: HubConfig = {
  profileId: 'prof_b',
  serverUrl: 'http://hub-6176.invalid',
  token: 'tok_secret_b',
  networkId: 'net_a',
};

const jsonRes = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

// ── 1. 单节点查询 fetchHubNode + TTL + single-flight + 旧 Hub 0.9.5 兼容 + 租户/登出隔离 ──
{
  const origFetch = globalThis.fetch;
  const requests: string[] = [];
  let responder: (url: string) => Promise<Response> | Response = () => jsonRes({ ok: true, nodes: [] });

  globalThis.fetch = (async (input: any) => {
    const url = typeof input === 'string' ? input : input?.url ?? String(input);
    requests.push(url);
    return responder(url);
  }) as typeof fetch;

  try {
    clearSwrMemoryCaches();
    clearConditionalReads();

    // 1a. 新 Hub 0.9.6+：按 node_id 精准查询（~2 KB），并命中 15s TTL 缓存
    const node1: HubNode = {
      node_id: 'n_1',
      alias: 'pigeon-1',
      runtime: 'opencode',
      model: 'openai/gpt-5.4',
      opencode_catalog: ['openai/gpt-5.4'],
    };
    responder = () => jsonRes({ ok: true, nodes: [node1] });

    const r1 = await fetchHubNode(cfgA, { nodeId: 'n_1' });
    ck('新 Hub 按 node_id 单节点查询走 ?network_id=net_a&node_id=n_1',
      requests.length === 1
      && requests[0] === 'http://hub-6176.invalid/api/nodes?network_id=net_a&node_id=n_1'
      && r1.node?.node_id === 'n_1'
      && r1.fromCache === false);

    const r2 = await fetchHubNode(cfgA, { nodeId: 'n_1' });
    ck('15s TTL 内重复查询同节点 0 网络请求直接命中缓存',
      requests.length === 1 && r2.fromCache === true && r2.node?.node_id === 'n_1');

    // 1b. 跨账号 / 跨 token / 跨网络严格隔离
    const rOtherProfile = peekCachedHubNode(cfgB, { nodeId: 'n_1' });
    const rOtherNet = peekCachedHubNode({ ...cfgA, networkId: 'net_b' }, { nodeId: 'n_1' });
    ck('不同 profileId / token / networkId 绝不串读单节点缓存',
      rOtherProfile === null && rOtherNet === null);

    // 1c. 并发 single-flight 去重
    requests.length = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    responder = async () => {
      await gate;
      return jsonRes({ ok: true, nodes: [{ node_id: 'n_sf', alias: 'pigeon-sf', runtime: 'codex' }] });
    };
    const p1 = fetchHubNode(cfgA, { alias: 'pigeon-sf', force: true });
    const p2 = fetchHubNode(cfgA, { alias: 'pigeon-sf', force: true });
    release();
    const [sf1, sf2] = await Promise.all([p1, p2]);
    ck('并发 identical fetchHubNode 共享 single-flight 仅发 1 次 HTTP 请求',
      requests.length === 1
      && requests[0] === 'http://hub-6176.invalid/api/nodes?network_id=net_a&alias=pigeon-sf'
      && sf1.node?.node_id === 'n_sf'
      && sf2.node?.node_id === 'n_sf');

    // 1d. 旧 Hub 0.9.5 兼容：忽略 node_id 返回全量时客户端精确过滤并整批写入缓存
    requests.length = 0;
    clearHubNodeAndSessionCaches();
    const legacyFleet: HubNode[] = [
      { node_id: 'n_old_1', alias: 'old-1', runtime: 'agy', agy_models: ['gemini-3'] },
      { node_id: 'n_old_2', alias: 'old-2', runtime: 'codex', codex_models: ['gpt-5.4'] },
      { node_id: 'n_old_3', alias: 'old-3', runtime: 'opencode', opencode_catalog: ['anthropic/claude-opus-4-6'] },
    ];
    responder = () => jsonRes({ ok: true, nodes: legacyFleet });
    const leg1 = await fetchHubNode(cfgA, { nodeId: 'n_old_2' });
    const leg2 = await fetchHubNode(cfgA, { nodeId: 'n_old_3' });
    ck('旧 Hub 0.9.5 返回全量时客户端严格过滤单节点，且后续切其他节点直接命中缓存（总计仅 1 次请求）',
      requests.length === 1
      && leg1.node?.node_id === 'n_old_2'
      && leg1.matches.length === 1
      && leg2.node?.node_id === 'n_old_3'
      && leg2.fromCache === true);

    // 1e. 传入 nodeId 时即使有同名 alias 绝不回退错绑其他节点
    const wrongId = await fetchHubNode(cfgA, { nodeId: 'n_missing', alias: 'old-1', force: true });
    ck('指定 nodeId 不存在时严格返回 null，绝不按 alias 顶替其他节点',
      wrongId.node === null && wrongId.matches.length === 0);

    // 1f. light=1 列表写入缓存用于 0ms 预热，但不覆盖已缓存的全量模型目录字段
    requests.length = 0;
    responder = () => jsonRes({
      ok: true,
      nodes: [{ node_id: 'n_old_2', alias: 'old-2', runtime: 'codex', node_name: 'Codex二号' }],
    });
    await fetchHubNodes(cfgA, { light: true });
    const afterLight = peekCachedHubNode(cfgA, { nodeId: 'n_old_2' });
    const names = peekCachedHubNodeNames(cfgA);
    ck('light=1 列表不抹掉已缓存的 codex_models，且同步更新 knownNames',
      Array.isArray(afterLight?.codex_models)
      && afterLight?.codex_models[0] === 'gpt-5.4'
      && names.includes('old-2')
      && names.includes('Codex二号'));

    // 1g. fetchStatus 写入共享 session 缓存，NodeDetailScreen 可 0ms 同步读取
    responder = () => jsonRes({
      sessions: [
        { alias: 'old-2', status: 'online', node_id: 'n_old_2', network_id: 'net_a', model: 'gpt-5.4', runtime: 'codex' },
      ],
    });
    await fetchStatus(cfgA);
    const cachedSess = peekCachedSession(cfgA, 'old-2');
    ck('fetchStatus 自动预热共享 Session 缓存，peekCachedSession 0ms 同步可读',
      cachedSess?.alias === 'old-2' && cachedSess?.node_id === 'n_old_2' && cachedSess?.model === 'gpt-5.4');

    // 1h. clearSwrMemoryCaches（退出登录/切账号）同步清空节点与会话缓存
    clearSwrMemoryCaches();
    ck('clearSwrMemoryCaches 彻底清空节点与会话缓存（登出/切号零残留）',
      peekCachedHubNode(cfgA, { nodeId: 'n_old_2' }) === null
      && peekCachedSession(cfgA, 'old-2') === null
      && peekCachedHubNodeNames(cfgA).length === 0);

    // 1i. get() 遇到底层 Request cancelled 时自动转友好中文超时文案，绝不裸露英文 Request cancelled
    responder = async () => { throw new Error('Request cancelled'); };
    let caughtMsg = '';
    try {
      await fetchHubNodes(cfgA, { nodeId: 'n_timeout' });
    } catch (e: any) {
      caughtMsg = String(e?.message ?? e);
    }
    ck('fetchHubNodes 遇到 Request cancelled 自动转友好超时文案，不暴露英文 Request cancelled',
      caughtMsg.includes('超时') && !/request\s+cancel/i.test(caughtMsg), caughtMsg);
  } finally {
    globalThis.fetch = origFetch;
    clearSwrMemoryCaches();
    clearConditionalReads();
  }
}

// ── 2. friendlyNetworkErrorText & isAbortOrCancelError ──
{
  const cancelMsg = friendlyNetworkErrorText(new Error('Request cancelled'));
  const cancelUsMsg = friendlyNetworkErrorText(new Error('Request canceled'));
  const timeoutMsg = friendlyNetworkErrorText(Object.assign(new Error('timeout'), { name: 'TimeoutError' }));
  ck('isAbortOrCancelError 识别 Request cancelled / canceled / AbortError / TimeoutError',
    isAbortOrCancelError(new Error('Request cancelled'))
    && isAbortOrCancelError(new Error('Request canceled'))
    && isAbortOrCancelError(Object.assign(new Error('aborted'), { name: 'AbortError' }))
    && isAbortOrCancelError(Object.assign(new Error('timed out'), { name: 'TimeoutError' }))
    && !isAbortOrCancelError(new Error('HTTP 500')));
  ck('friendlyNetworkErrorText 将 Request cancelled / canceled / TimeoutError 转为中文友好超时提示',
    cancelMsg.includes('超时') && !/cancel/i.test(cancelMsg)
    && cancelUsMsg.includes('超时') && !/cancel/i.test(cancelUsMsg)
    && timeoutMsg.includes('超时') && !/timeout/i.test(timeoutMsg));
}

// ── 3. 本地有界持久化目录缓存（冷重启命中 + runtime/version 隔离 + Codex/AGY + 上限 + 登出清空）──
{
  const origLS = (globalThis as any).localStorage;
  const backing = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => (backing.has(k) ? backing.get(k)! : null),
    setItem: (k: string, v: string) => { backing.set(k, String(v)); },
    removeItem: (k: string) => { backing.delete(k); },
  };
  try {
    clearSwrMemoryCaches();

    const scopeV1: CatalogCacheScope = {
      profileId: 'p1',
      serverUrl: 'https://hub.example.com/',
      networkId: 'net_1',
      nodeId: 'n_oc_1',
      runtime: 'opencode',
      version: '2.5.1',
    };
    const scopeV2: CatalogCacheScope = { ...scopeV1, version: '2.5.2' };
    const scopeOtherRuntime: CatalogCacheScope = { ...scopeV1, runtime: 'codex' };

    const snap: PaletteCatalogSnapshot = {
      providers: [{ id: 'openai', activation: 'enabled' }],
      models: [{ providerId: 'openai', id: 'gpt-5.4', variants: ['low', 'high'] }],
    };

    ck('scopedCatalogCacheKey 纳入 runtime 与 version 维度且不含凭据',
      scopedCatalogCacheKey(scopeV1) !== scopedCatalogCacheKey(scopeV2)
      && scopedCatalogCacheKey(scopeV1) !== scopedCatalogCacheKey(scopeOtherRuntime));

    setScopedCatalogCache(scopeV1, snap, { note: null });
    // 模拟冷重启：仅清空内存 Map，保留 localStorage
    __resetScopedCatalogMemoryForTest();
    const hydrated = getScopedCatalogCache(scopeV1);
    ck('OpenCode 目录缓存冷重启后从 localStorage 0ms 同步命中',
      !!hydrated
      && hydrated.snapshot.models?.length === 1
      && hydrated.snapshot.models?.[0]?.id === 'gpt-5.4');

    ck('不同 runtime / version 绝不跨命中持久化目录缓存',
      getScopedCatalogCache(scopeV2) === null && getScopedCatalogCache(scopeOtherRuntime) === null);

    // Codex & AGY 模型列表持久化
    const codexScope: CatalogCacheScope = { ...scopeV1, nodeId: 'n_codex', runtime: 'codex', version: '2.5.1' };
    setScopedRuntimeModelsCache(codexScope, ['gpt-5.4', 'gpt-5.4-mini'], {
      efforts: ['gpt-5.4=low,medium,high'],
    });
    const agyScope: CatalogCacheScope = { ...scopeV1, nodeId: 'n_agy', runtime: 'agy', version: '2.5.1' };
    setScopedRuntimeModelsCache(agyScope, ['gemini-3-pro', 'claude-opus-4-6']);
    __resetScopedCatalogMemoryForTest();
    const hydratedCodex = getScopedRuntimeModelsCache(codexScope);
    const hydratedAgy = getScopedRuntimeModelsCache(agyScope);
    ck('Codex（含 efforts）与 AGY 模型列表冷重启后 0ms 同步命中',
      hydratedCodex?.models.length === 2
      && hydratedCodex?.efforts?.includes('gpt-5.4=low,medium,high') === true
      && hydratedAgy?.models.includes('gemini-3-pro') === true);

    // 有界条数与字节上限（写入 30 条，持久化不超过 24 条且不超过 180 KB）
    for (let i = 0; i < 30; i += 1) {
      setScopedCatalogCache({ ...scopeV1, nodeId: `n_cap_${i}` }, snap);
    }
    const rawPersisted = backing.get('anet_model_catalog_cache_v1') ?? '{}';
    const persistedKeys = Object.keys(JSON.parse(rawPersisted));
    ck('持久化目录缓存严格遵守 24 条与 180 KB 上限且零凭据',
      persistedKeys.length <= 24
      && rawPersisted.length <= 180_000
      && !rawPersisted.includes('tok_secret'));

    // 切号/登出清空内存与持久化缓存
    clearSwrMemoryCaches();
    ck('clearSwrMemoryCaches 同步清空内存与 localStorage 目录缓存',
      !backing.has('anet_model_catalog_cache_v1')
      && !backing.has('anet_runtime_models_cache_v1')
      && getScopedCatalogCache(scopeV1) === null
      && getScopedRuntimeModelsCache(codexScope) === null);
  } finally {
    (globalThis as any).localStorage = origLS;
    clearScopedCatalogCache();
  }
}

// ── 4. 源码接线契约守护（NodeDetailScreen / ChatScreen / ComposerModelPalette）──
{
  const detailSrc = readFileSync(new URL('./NodeDetailScreen.tsx', import.meta.url), 'utf8');
  const chatSrc = readFileSync(new URL('./ChatScreen.tsx', import.meta.url), 'utf8');
  const paletteSrc = readFileSync(new URL('./ComposerModelPalette.tsx', import.meta.url), 'utf8');

  ck('NodeDetailScreen 使用 seedNodeDetailSnapshot 首帧 0ms 预热，避免整页白屏转圈',
    detailSrc.includes('seedNodeDetailSnapshot')
    && detailSrc.includes('useState<LoadState>(() => initialSeed.state)')
    && detailSrc.includes('useState<HubNode | null>(() => initialSeed.node)'));

  ck('NodeDetailScreen load() 与 effectiveCfg 补拉改为单节点 fetchHubNode，仅 cloneOpen 时按需轻拉名称',
    detailSrc.includes('fetchHubNode(nodesCfg, { alias, force: true })')
    && detailSrc.includes('fetchHubNode(effectiveCfg, { alias, force: true })')
    && !detailSrc.includes('fetchHubNodes(cfg)'));

  ck('ChatScreen 切会话/模型面板/15s 轮询改走 fetchHubNode，且将 targetLoading 传入 ComposerModelPalette',
    chatSrc.includes('fetchHubNode(cfg, { nodeId: wantedNodeId })')
    && chatSrc.includes('fetchHubNode(cfg, { nodeId: wanted })')
    && chatSrc.includes('targetLoading={targetNodeLoading}')
    && chatSrc.includes("friendlyNetworkErrorText(e, t('chat.modelPicker.loadingNodeError'))"));

  ck('ComposerModelPalette 在 !node 时区分 targetLoading / targetError / 确认未登记三态，不再误报旧版插件',
    paletteSrc.includes('testID="model-palette-loading-node"')
    && paletteSrc.includes('testID="model-palette-target-error"')
    && paletteSrc.includes('testID="model-palette-retry-target"')
    && paletteSrc.includes("t('chat.modelPicker.loadingNode')")
    && paletteSrc.includes('getScopedRuntimeModelsCache')
    && paletteSrc.includes('setScopedRuntimeModelsCache'));
}

console.log(`\nclient-perf-6176: ${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);
