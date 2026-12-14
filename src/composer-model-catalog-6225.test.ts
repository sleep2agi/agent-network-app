// @ts-nocheck -- repository test scripts run directly under Bun.
// #6225 — 修复 24h 旧目录缓存反杀最新 node.opencode_catalog & 打开模型面板不后台刷新单节点目录。
// run: bun src/composer-model-catalog-6225.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  __resetScopedCatalogMemoryForTest,
  clearScopedCatalogCache,
  getScopedCatalogCache,
  paletteView,
  resolvePaletteCatalogBaseline,
  resolvePaletteCatalogFailureFallback,
  setScopedCatalogCache,
  type CatalogCacheScope,
  type PaletteCatalogSnapshot,
} from './composer-model-palette';
import { reportedCatalogWithVariants } from './opencode-v2-model-list';

let passed = 0;
let failed = 0;
function ck(name: string, cond: boolean, detail?: unknown) {
  if (cond) {
    passed += 1;
    console.log(`PASS: ${name}`);
  } else {
    failed += 1;
    console.error(`FAIL: ${name}`, detail ?? '');
  }
}

const origLS = (globalThis as any).localStorage;
const backing = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (backing.has(k) ? backing.get(k)! : null),
  setItem: (k: string, v: string) => { backing.set(k, String(v)); },
  removeItem: (k: string) => { backing.delete(k); },
};

try {
  clearScopedCatalogCache();

  const scope: CatalogCacheScope = {
    profileId: 'p_admin',
    serverUrl: 'https://hub.example.com/',
    networkId: 'net_mes',
    nodeId: 'n_mes_lead',
    runtime: 'opencode-cli',
    version: '0.2.721',
  };

  // Seed a 24h-valid stale local cache (only deepseek / opencode / tianma + stale peer note)
  const staleSnap: PaletteCatalogSnapshot = {
    models: reportedCatalogWithVariants([
      'deepseek/deepseek-chat',
      'opencode/minimax-m2.5',
      'tianma/qwen-max',
    ]),
  };
  setScopedCatalogCache(scope, staleSnap, { note: '来自同类节点（1 台）', fetchedAt: Date.now() - 60_000 });
  __resetScopedCatalogMemoryForTest();
  const staleCached = getScopedCatalogCache(scope);

  // Latest Hub node.opencode_catalog reports newly added alibaba-cn channel (including deepseek)
  const latestReportedModels = reportedCatalogWithVariants([
    'deepseek/deepseek-chat',
    'opencode/minimax-m2.5',
    'tianma/qwen-max',
    'alibaba-cn/deepseek-v4.1-flash',
    'alibaba-cn/qwen3-coder-plus',
  ]);
  const latestReportedSnap: PaletteCatalogSnapshot = { models: latestReportedModels };

  // ── Case 1: 24h stale cache + unmanaged node (daemonNodeId=null) with fresh reportedSnapshot ──
  {
    const base = resolvePaletteCatalogBaseline({
      cachedCatalog: staleCached,
      reportedSnapshot: latestReportedSnap,
    });
    const searchView = paletteView({
      snapshot: base.snapshot,
      query: 'deepseek',
      currentModel: 'deepseek/deepseek-chat',
      loading: base.loading,
      error: null,
    });
    const foundAlibaba = searchView.groups.some(
      g => g.provider === 'alibaba-cn' && g.rows.some(m => m.key === 'alibaba-cn/deepseek-v4.1-flash'),
    );
    ck('Case 1a: non-empty reportedSnapshot beats stale 24h cachedCatalog, clears stale peer note, and flags cache writeback',
      !base.loading
      && base.note === null
      && base.shouldPersist === true
      && foundAlibaba,
      { loading: base.loading, note: base.note, shouldPersist: base.shouldPersist, foundAlibaba });

    // Unmanaged node hits failWith('catalog_unmanaged_unreported') → must NOT revert to stale cachedCatalog!
    const failRes = resolvePaletteCatalogFailureFallback({
      cachedCatalog: staleCached,
      reportedSnapshot: latestReportedSnap,
      authLoss: false,
    });
    if (failRes?.shouldPersist) {
      setScopedCatalogCache(scope, failRes.snapshot, { note: failRes.note });
    }
    __resetScopedCatalogMemoryForTest();
    const persistedAfter = getScopedCatalogCache(scope);
    const persistedKeys = (persistedAfter?.snapshot.models ?? []).map(m => `${m.providerId}/${m.id}`);
    ck('Case 1b: unmanaged node failWith keeps latest reportedSnapshot and writes alibaba-cn back to persisted cache',
      !!failRes
      && failRes.note === null
      && failRes.shouldPersist === true
      && persistedAfter?.note === null
      && persistedKeys.includes('alibaba-cn/deepseek-v4.1-flash'),
      { failRes, persistedNote: persistedAfter?.note, persistedKeys });
  }

  // ── Case 2: daemonNodeId present, daemon relay fails + reportedSnapshot updated ──
  {
    clearScopedCatalogCache(scope);
    setScopedCatalogCache(scope, staleSnap, { note: null, fetchedAt: Date.now() - 120_000 });
    const cachedBefore = getScopedCatalogCache(scope);

    const daemonFailFallback = resolvePaletteCatalogFailureFallback({
      cachedCatalog: cachedBefore,
      reportedSnapshot: latestReportedSnap,
      authLoss: false,
    });
    ck('Case 2a: daemon read_opencode_catalog failure prioritizes updated reportedSnapshot over stale cache',
      !!daemonFailFallback
      && daemonFailFallback.shouldPersist === true
      && daemonFailFallback.note === null
      && (daemonFailFallback.snapshot.models ?? []).some(m => m.providerId === 'alibaba-cn' && m.id === 'deepseek-v4.1-flash'),
      daemonFailFallback);

    const authLossFallback = resolvePaletteCatalogFailureFallback({
      cachedCatalog: cachedBefore,
      reportedSnapshot: latestReportedSnap,
      authLoss: true,
    });
    ck('Case 2b: auth-loss failure never persists cache back while still honoring non-empty reportedSnapshot',
      !!authLossFallback && authLossFallback.shouldPersist === false,
      authLossFallback);
  }

  // ── Case 3: reportedSnapshot empty → keeps cachedCatalog 0ms Frame-0 fallback (zero regression) ──
  {
    clearScopedCatalogCache(scope);
    setScopedCatalogCache(scope, staleSnap, { note: '来自同类节点（2 台）', fetchedAt: Date.now() - 30_000 });
    const cachedOnly = getScopedCatalogCache(scope);

    const baseEmpty = resolvePaletteCatalogBaseline({
      cachedCatalog: cachedOnly,
      reportedSnapshot: null,
    });
    const failEmpty = resolvePaletteCatalogFailureFallback({
      cachedCatalog: cachedOnly,
      reportedSnapshot: null,
      authLoss: false,
    });
    const authLossEmpty = resolvePaletteCatalogFailureFallback({
      cachedCatalog: cachedOnly,
      reportedSnapshot: null,
      authLoss: true,
    });
    ck('Case 3: empty reportedSnapshot preserves cachedCatalog for 0ms Frame-0 and non-auth-loss failure fallback',
      !baseEmpty.loading
      && baseEmpty.snapshot === cachedOnly?.snapshot
      && baseEmpty.note === '来自同类节点（2 台）'
      && baseEmpty.shouldPersist === false
      && failEmpty?.snapshot === cachedOnly?.snapshot
      && failEmpty?.note === '来自同类节点（2 台）'
      && authLossEmpty === null,
      { baseEmpty, failEmpty, authLossEmpty });
  }

  // ── Case 4: Source wiring guards for ComposerModelPalette & ChatScreen background single-node refresh ──
  {
    const dir = import.meta.dir;
    const paletteSrc = readFileSync(join(dir, 'ComposerModelPalette.tsx'), 'utf8').replace(/\r\n?/g, '\n');
    const chatSrc = readFileSync(join(dir, 'ChatScreen.tsx'), 'utf8').replace(/\r\n?/g, '\n');

    ck('Case 4a: ComposerModelPalette uses resolvePaletteCatalogBaseline (Frame 0 + effect) and resolvePaletteCatalogFailureFallback (failWith), without old if (!cachedCatalog) lockout',
      paletteSrc.includes('resolvePaletteCatalogBaseline(')
      && paletteSrc.includes('resolvePaletteCatalogFailureFallback(')
      && !paletteSrc.includes('if (!cachedCatalog) {\n      if (reportedSnapshot)')
      && paletteSrc.includes('setScopedCatalogCache(catalogCacheScope, nextSnapshot'));

    const prefetchedIdx = chatSrc.indexOf('if (prefetched && prefetched.node_id === wanted)');
    const prefetchedBlock = prefetchedIdx >= 0 ? chatSrc.slice(prefetchedIdx, prefetchedIdx + 1050) : '';
    ck('Case 4b: ChatScreen prefetched palette open sets resolvedTarget immediately (0ms) AND runs background single-node fetchHubNode(force: true) with live/scope guards & silent error fallback',
      prefetchedIdx >= 0
      && prefetchedBlock.includes('setResolvedTarget({ scope: scopeToken, node: prefetched })')
      && prefetchedBlock.includes('fetchHubNode(cfg, { nodeId: wanted, force: true })')
      && prefetchedBlock.includes('effectiveScopeRef.current !==')
      && prefetchedBlock.includes('setAuthorizedTarget({ scope: scopeToken, node:')
      && !prefetchedBlock.includes('fetchHubNodes(')
      && !prefetchedBlock.includes("setSwitchState({ kind: 'error'"),
      prefetchedBlock);

    // Case 4c & 4d: Execute real ChatScreen modelSheetOpen effect with prefetched hit (success + silent failure + scope switch guard)
    const { transpileModule, ScriptTarget } = await import('typescript');
    const bindStart = chatSrc.indexOf('  useEffect(() => {\n    if (!modelSheetOpen) return;');
    const bindSrc = chatSrc.slice(bindStart, chatSrc.indexOf('\n\n', bindStart));
    const runBindEffect = (env: Record<string, unknown>) => {
      const js = transpileModule(bindSrc, { compilerOptions: { target: ScriptTarget.ES2022 } }).outputText;
      let cleanup: (() => void) | undefined;
      new Function(...Object.keys(env), 'useEffect', js)(
        ...Object.values(env),
        (effect: () => (() => void)) => { cleanup = effect(); },
      );
      return () => cleanup?.();
    };
    const flush = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };

    const scopeTokenObj = {};
    const staleNode = { node_id: 'n_mes_lead', opencode_catalog: ['deepseek/deepseek-chat'] };
    const freshNode = { node_id: 'n_mes_lead', opencode_catalog: ['deepseek/deepseek-chat', 'alibaba-cn/deepseek-v4.1-flash'] };
    const resolvedHistory: any[] = [];
    const authHistory: any[] = [];
    const switchHistory: any[] = [];
    const fetchCalls: any[] = [];
    let resolveBg!: (v: any) => void;

    const envSuccess: Record<string, any> = {
      modelSheetOpen: true,
      cfg: { serverUrl: 'https://hub.example.com' },
      scopeToken: scopeTokenObj,
      effectiveScope: 'scope_mes',
      effectiveScopeRef: { current: 'scope_mes' },
      wantedNodeId: 'n_mes_lead',
      controlLoad: 'ready',
      controlAttempt: 1,
      authorizedTargetRef: { current: { scope: scopeTokenObj, status: 'ready', node: staleNode } },
      setResolvedTarget: (v: any) => resolvedHistory.push(v),
      setAuthorizedTarget: (v: any) => authHistory.push(v),
      setSwitchState: (v: any) => switchHistory.push(v),
      friendlyNetworkErrorText: (_e: unknown, fb = 'err') => fb,
      t: (k: string) => k,
      fetchHubNode: (_cfg: any, opts: any) => {
        fetchCalls.push(opts);
        return new Promise(r => { resolveBg = r; });
      },
    };
    runBindEffect(envSuccess);
    // Synchronously 0ms open with prefetched (never cleared to null, never loading/error)
    const syncHit = resolvedHistory.length === 1 && resolvedHistory[0]?.node === staleNode
      && fetchCalls.length === 1 && fetchCalls[0]?.nodeId === 'n_mes_lead' && fetchCalls[0]?.force === true;
    resolveBg({ node: freshNode, matches: [freshNode], fromCache: false });
    await flush();
    const bgUpdated = resolvedHistory.length === 2
      && resolvedHistory[1]?.node === freshNode
      && authHistory.length === 1
      && authHistory[0]?.node === freshNode
      && authHistory[0]?.status === 'ready'
      && switchHistory.every(s => s.kind !== 'error');
    ck('Case 4c (runtime): ChatScreen prefetched open renders 0ms without null/loading flicker AND updates resolvedTarget + authorizedTarget with fresh alibaba-cn catalog',
      syncHit && bgUpdated, { syncHit, bgUpdated, fetchCalls, resolvedCount: resolvedHistory.length, authCount: authHistory.length });

    // Background refresh failure must silently keep prefetched without error state; scope change must drop stale response
    const failResolved: any[] = [];
    const failSwitch: any[] = [];
    runBindEffect({
      ...envSuccess,
      setResolvedTarget: (v: any) => failResolved.push(v),
      setAuthorizedTarget: () => {},
      setSwitchState: (v: any) => failSwitch.push(v),
      fetchHubNode: async () => { throw new Error('network_blip'); },
    });
    await flush();

    const scopeResolved: any[] = [];
    const scopeAuth: any[] = [];
    let resolveLate!: (v: any) => void;
    const scopeRef = { current: 'scope_mes' };
    runBindEffect({
      ...envSuccess,
      effectiveScopeRef: scopeRef,
      setResolvedTarget: (v: any) => scopeResolved.push(v),
      setAuthorizedTarget: (v: any) => scopeAuth.push(v),
      fetchHubNode: () => new Promise(r => { resolveLate = r; }),
    });
    scopeRef.current = 'scope_other';
    resolveLate({ node: freshNode, matches: [freshNode], fromCache: false });
    await flush();
    ck('Case 4d (runtime): background refresh failure silently keeps prefetched (0 error) and scope change discards late response',
      failResolved.length === 1 && failResolved[0]?.node === staleNode && failSwitch.every(s => s.kind !== 'error')
      && scopeResolved.length === 1 && scopeAuth.length === 0,
      { failResolvedCount: failResolved.length, failSwitch, scopeResolvedCount: scopeResolved.length, scopeAuthCount: scopeAuth.length });
  }
} finally {
  (globalThis as any).localStorage = origLS;
  clearScopedCatalogCache();
}

console.log(`\ncomposer-model-catalog-6225: ${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);
