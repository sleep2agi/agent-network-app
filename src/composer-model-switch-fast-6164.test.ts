// #6164 — 全 Runtime 模型切换统一秒关与乐观回显 + 同作用域目录快照缓存秒开单测。
// 覆盖：
//   1. 同作用域（profileId / serverUrl / networkId / nodeId）目录缓存命中、跨作用域严隔离、相等去重与 LRU 上限；
//   2. OpenCode V2 模型切换与 Agent 切换统一状态机：背景读回判定（confirmed / rejected / unconfirmed）、同节点写入互斥；
//   3. 源码接线守护：点击模型/Agent 同一交互帧立刻 closeModelPalette()，不阻塞等待 4×1.5s / 12×0.5s；保留 unconfirmed 锁与防重发语义。
import { readFileSync } from 'node:fs';
import {
  catalogSnapshotsEqual,
  clearScopedCatalogCache,
  getScopedCatalogCache,
  scopedCatalogCacheKey,
  setScopedCatalogCache,
  type CatalogCacheScope,
  type PaletteCatalogSnapshot,
} from './composer-model-palette';
import {
  AGENT_CONFIRM_POLL_DELAYS_MS,
  activeAgentWriteState,
  evaluateAgentWriteReadback,
  evaluateModelWriteReadback,
  isNodeConfigWriteBlocked,
  MODEL_CONFIRM_HOT_POLL_DELAYS_MS,
  type AgentWriteState,
  type ModelWriteState,
  type VariantWriteState,
} from './composer-variant-state';
import type { NodeConfigRead } from './api';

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

// ── 1. 会话级同域目录快照缓存（秒开 + 跨作用域严隔离 + 变更检测 + LRU） ──────────
{
  clearScopedCatalogCache();
  const scopeA: CatalogCacheScope = {
    profileId: 'p1',
    serverUrl: 'https://hub-a.example.com/',
    networkId: 'net-1',
    nodeId: 'n_opencode_1',
  };
  const scopeA_noSlash: CatalogCacheScope = {
    profileId: 'p1',
    serverUrl: 'https://hub-a.example.com',
    networkId: 'net-1',
    nodeId: 'n_opencode_1',
  };
  const scopeOtherProfile: CatalogCacheScope = { ...scopeA, profileId: 'p2' };
  const scopeOtherHub: CatalogCacheScope = { ...scopeA, serverUrl: 'https://hub-b.example.com' };
  const scopeOtherNet: CatalogCacheScope = { ...scopeA, networkId: 'net-2' };
  const scopeOtherNode: CatalogCacheScope = { ...scopeA, nodeId: 'n_opencode_2' };

  const snap1: PaletteCatalogSnapshot = {
    providers: [{ id: 'openai', activation: 'enabled' }, { id: 'deepseek', activation: 'enabled' }],
    models: [
      { providerId: 'openai', id: 'gpt-6.3-astra', variants: ['low', 'high'] },
      { providerId: 'deepseek', id: 'deepseek-v4-flash' },
    ],
  };

  ck('scopedCatalogCacheKey normalizes trailing slash on serverUrl',
    scopedCatalogCacheKey(scopeA) === scopedCatalogCacheKey(scopeA_noSlash));

  ck('empty snapshot is never cached',
    setScopedCatalogCache(scopeA, { models: [] }) === null && getScopedCatalogCache(scopeA) === null);

  setScopedCatalogCache(scopeA, snap1, { note: null, fetchedAt: 1000 });
  const hit = getScopedCatalogCache(scopeA_noSlash);
  ck('same-scope cache hits immediately with snapshot & note',
    !!hit && hit.snapshot === snap1 && hit.note === null && hit.fetchedAt === 1000);

  ck('different profileId / serverUrl / networkId / nodeId NEVER leak cached catalog',
    getScopedCatalogCache(scopeOtherProfile) === null
    && getScopedCatalogCache(scopeOtherHub) === null
    && getScopedCatalogCache(scopeOtherNet) === null
    && getScopedCatalogCache(scopeOtherNode) === null);

  const snap1Clone: PaletteCatalogSnapshot = {
    providers: [{ id: 'openai', activation: 'enabled' }, { id: 'deepseek', activation: 'enabled' }],
    models: [
      { providerId: 'openai', id: 'gpt-6.3-astra', variants: ['low', 'high'] },
      { providerId: 'deepseek', id: 'deepseek-v4-flash' },
    ],
  };
  const snapChangedVariants: PaletteCatalogSnapshot = {
    providers: [{ id: 'openai', activation: 'enabled' }, { id: 'deepseek', activation: 'enabled' }],
    models: [
      { providerId: 'openai', id: 'gpt-6.3-astra', variants: ['low', 'high', 'xhigh'] },
      { providerId: 'deepseek', id: 'deepseek-v4-flash' },
    ],
  };
  const snapAddedModel: PaletteCatalogSnapshot = {
    providers: [{ id: 'openai', activation: 'enabled' }, { id: 'deepseek', activation: 'enabled' }],
    models: [
      { providerId: 'openai', id: 'gpt-6.3-astra', variants: ['low', 'high'] },
      { providerId: 'deepseek', id: 'deepseek-v4-flash' },
      { providerId: 'deepseek', id: 'deepseek-v4-pro' },
    ],
  };

  ck('catalogSnapshotsEqual returns true for structurally identical refresh (zero unnecessary rerender)',
    catalogSnapshotsEqual(snap1, snap1Clone));
  ck('catalogSnapshotsEqual detects variant or model changes for smooth background update',
    !catalogSnapshotsEqual(snap1, snapChangedVariants) && !catalogSnapshotsEqual(snap1, snapAddedModel));

  clearScopedCatalogCache(scopeA);
  ck('clearScopedCatalogCache(scope) invalidates target scope cleanly',
    getScopedCatalogCache(scopeA) === null);

  // Bounded LRU cap (48 entries)
  for (let i = 0; i < 52; i += 1) {
    setScopedCatalogCache({ ...scopeA, nodeId: `n_lru_${i}` }, snap1);
  }
  ck('scoped catalog cache enforces bounded LRU capacity (oldest evicted, newest kept)',
    getScopedCatalogCache({ ...scopeA, nodeId: 'n_lru_0' }) === null
    && getScopedCatalogCache({ ...scopeA, nodeId: 'n_lru_51' }) !== null);
  clearScopedCatalogCache();
}

// ── 2. 后台轮询参数 & OpenCode V2 模型/Agent 状态机与互斥锁 ───────────────────────
{
  ck('hot model & agent background poll schedules start with 0ms immediate check (zero blocking)',
    MODEL_CONFIRM_HOT_POLL_DELAYS_MS[0] === 0
    && MODEL_CONFIRM_HOT_POLL_DELAYS_MS.length >= 4
    && AGENT_CONFIRM_POLL_DELAYS_MS[0] === 0
    && AGENT_CONFIRM_POLL_DELAYS_MS.length >= 4);

  const scopeA = {};
  const scopeB = {};
  const idleV: VariantWriteState = { kind: 'idle' };
  const idleM: ModelWriteState = { kind: 'idle' };
  const pendingA: AgentWriteState = {
    kind: 'pending',
    scope: scopeA,
    nodeId: 'n_1',
    requestedAgent: 'general',
    previousAgent: 'build',
    baseRevision: 1,
  };
  const unconfirmedA: AgentWriteState = {
    kind: 'unconfirmed',
    scope: scopeA,
    nodeId: 'n_1',
    requestedAgent: 'plan',
    previousAgent: 'build',
    baseRevision: 2,
    updateId: 'u_9',
    reason: 'timeout',
  };
  const rejectedA: AgentWriteState = {
    kind: 'rejected',
    scope: scopeA,
    nodeId: 'n_1',
    requestedAgent: 'plan',
    previousAgent: 'build',
    reason: 'agent_unsupported',
  };

  ck('isNodeConfigWriteBlocked blocks concurrent writes when agentWrite is pending or unconfirmed on same scope',
    isNodeConfigWriteBlocked({ writeBusy: false, variantWrite: idleV, modelWrite: idleM, agentWrite: pendingA, scope: scopeA })
    && isNodeConfigWriteBlocked({ writeBusy: false, variantWrite: idleV, modelWrite: idleM, agentWrite: unconfirmedA, scope: scopeA }));
  ck('isNodeConfigWriteBlocked does NOT block on rejected agentWrite or different scope',
    !isNodeConfigWriteBlocked({ writeBusy: false, variantWrite: idleV, modelWrite: idleM, agentWrite: rejectedA, scope: scopeA })
    && !isNodeConfigWriteBlocked({ writeBusy: false, variantWrite: idleV, modelWrite: idleM, agentWrite: unconfirmedA, scope: scopeB })
    && activeAgentWriteState(unconfirmedA, scopeB).kind === 'idle');

  const mkCfg = (patch: Partial<NodeConfigRead>): NodeConfigRead => ({
    node_id: 'n_1',
    config_revision: 2,
    model: 'deepseek/deepseek-v4-flash',
    model_effective: 'deepseek/deepseek-v4-flash',
    agent: 'general',
    agents: ['build', 'general', 'plan'],
    opencode_agent_config_capable: true,
    ...patch,
  });

  // OpenCode V2 model readback strict check (requireEffectiveModel: true)
  ck('OpenCode V2 evaluateModelWriteReadback confirms on matching update_id + model_effective',
    evaluateModelWriteReadback({
      after: mkCfg({ last_update: { update_id: 'u_1', status: 'applied', terminal: true, requested_model: 'deepseek/deepseek-v4-flash' } }),
      updateId: 'u_1',
      requestedModel: 'deepseek/deepseek-v4-flash',
      baseRevision: 1,
      requireEffectiveModel: true,
    }).kind === 'confirmed');
  ck('OpenCode V2 evaluateModelWriteReadback rejects on terminal failed receipt',
    evaluateModelWriteReadback({
      after: mkCfg({ model_effective: 'openai/gpt-6.3-astra', last_update: { update_id: 'u_2', status: 'failed', terminal: true, error: 'unsupported' } }),
      updateId: 'u_2',
      requestedModel: 'deepseek/deepseek-v4-flash',
      baseRevision: 1,
      requireEffectiveModel: true,
    }).kind === 'rejected');
  ck('OpenCode V2 evaluateModelWriteReadback stays pending (→ unconfirmed) on stale update_id or nonterminal ACK',
    evaluateModelWriteReadback({
      after: mkCfg({ last_update: { update_id: 'u_old', status: 'applied', terminal: true } }),
      updateId: 'u_3',
      requestedModel: 'deepseek/deepseek-v4-flash',
      baseRevision: 1,
      requireEffectiveModel: true,
    }).kind === 'pending'
    && evaluateModelWriteReadback({
      after: mkCfg({ last_update: { update_id: 'u_3', status: 'applied', terminal: false } }),
      updateId: 'u_3',
      requestedModel: 'deepseek/deepseek-v4-flash',
      baseRevision: 1,
      requireEffectiveModel: true,
    }).kind === 'pending');

  // Agent readback strict check
  ck('evaluateAgentWriteReadback confirms on matching update_id + terminal applied + matching agent',
    evaluateAgentWriteReadback({
      after: mkCfg({ agent: 'general', last_update: { update_id: 'u_a1', status: 'applied', terminal: true } }),
      updateId: 'u_a1',
      requestedAgent: 'general',
      baseRevision: 1,
    }).kind === 'confirmed');
  ck('evaluateAgentWriteReadback rejects on terminal applied with mismatched agent (agent_readback_mismatch)',
    (() => {
      const r = evaluateAgentWriteReadback({
        after: mkCfg({ agent: 'build', last_update: { update_id: 'u_a2', status: 'applied', terminal: true } }),
        updateId: 'u_a2',
        requestedAgent: 'plan',
        baseRevision: 1,
      });
      return r.kind === 'rejected' && r.reason === 'agent_readback_mismatch';
    })());
  ck('evaluateAgentWriteReadback rejects on terminal failed receipt',
    evaluateAgentWriteReadback({
      after: mkCfg({ agent: 'build', last_update: { update_id: 'u_a3', status: 'failed', terminal: true, error: 'agent_unsupported' } }),
      updateId: 'u_a3',
      requestedAgent: 'plan',
      baseRevision: 1,
    }).kind === 'rejected');
  ck('evaluateAgentWriteReadback stays pending (→ unconfirmed) on wrong update_id or nonterminal pending',
    evaluateAgentWriteReadback({
      after: mkCfg({ agent: 'build', last_update: { update_id: 'old', status: 'applied', terminal: true } }),
      updateId: 'u_a4',
      requestedAgent: 'plan',
      baseRevision: 1,
    }).kind === 'pending'
    && evaluateAgentWriteReadback({
      after: mkCfg({ agent: 'build', last_update: { update_id: 'u_a4', status: 'pending', terminal: false } }),
      updateId: 'u_a4',
      requestedAgent: 'plan',
      baseRevision: 1,
    }).kind === 'pending');
  ck('evaluateAgentWriteReadback dropped submit (no updateId) requires revision bump + matching agent',
    evaluateAgentWriteReadback({
      after: mkCfg({ config_revision: 1, agent: 'general' }),
      updateId: undefined,
      requestedAgent: 'general',
      baseRevision: 1,
    }).kind === 'pending'
    && evaluateAgentWriteReadback({
      after: mkCfg({ config_revision: 2, agent: 'general', last_update: { update_id: 'u_dropped', status: 'applied', terminal: true } }),
      updateId: undefined,
      requestedAgent: 'general',
      baseRevision: 1,
    }).kind === 'confirmed');
}

// ── 3. 源码接线守护（全 Runtime 秒关 + 乐观回显 + 目录缓存秒开） ─────────────────
{
  const paletteSrc = readFileSync(new URL('./ComposerModelPalette.tsx', import.meta.url), 'utf8');
  const chatSrc = readFileSync(new URL('./ChatScreen.tsx', import.meta.url), 'utf8');

  ck('ComposerModelPalette seeds initial catalog from getScopedCatalogCache on Frame 0 and saves ready snapshot',
    paletteSrc.includes('getScopedCatalogCache(catalogCacheScope)')
    && paletteSrc.includes('setScopedCatalogCache(catalogCacheScope, nextSnapshot')
    && paletteSrc.includes('catalogSnapshotsEqual(prev.snapshot, nextSnapshot)'));

  ck('ComposerModelPalette delegates OpenCode V2 applyModel, saveAcpModel, and applyAgent to optimistic callbacks',
    /applyModel[\s\S]{0,600}onOptimisticModelSelect\([\s\S]{0,240}requireEffectiveModel:\s*true[\s\S]{0,80}isOpenCodeV2:\s*v2/.test(paletteSrc)
    && /saveAcpModel[\s\S]{0,600}onOptimisticModelSelect\(/.test(paletteSrc)
    && /applyAgent[\s\S]{0,260}onOptimisticAgentSelect\(agent,\s*config\)/.test(paletteSrc));

  const modelFnStart = chatSrc.indexOf('const handleOptimisticModelSelect = useCallback(');
  const modelFnEnd = chatSrc.indexOf('const handleOptimisticAgyModelSelect = useCallback(', modelFnStart);
  const modelFnBody = chatSrc.slice(modelFnStart, modelFnEnd);
  ck('ChatScreen handleOptimisticModelSelect closes palette synchronously BEFORE await updateNodeConfig',
    modelFnStart > 0
    && modelFnBody.indexOf('closeModelPalette();') > 0
    && modelFnBody.indexOf('closeModelPalette();') < modelFnBody.indexOf('await updateNodeConfig(')
    && modelFnBody.includes('MODEL_CONFIRM_HOT_POLL_DELAYS_MS')
    && modelFnBody.includes('variantAfterModelSwitch('));

  const agentFnStart = chatSrc.indexOf('const handleOptimisticAgentSelect = useCallback(');
  const agentFnBody = chatSrc.slice(agentFnStart, agentFnStart + 4500);
  ck('ChatScreen handleOptimisticAgentSelect closes palette synchronously BEFORE await updateNodeConfig',
    agentFnStart > 0
    && agentFnBody.indexOf('closeModelPalette();') > 0
    && agentFnBody.indexOf('closeModelPalette();') < agentFnBody.indexOf('await updateNodeConfig(')
    && agentFnBody.includes('AGENT_CONFIRM_POLL_DELAYS_MS')
    && agentFnBody.includes('evaluateAgentWriteReadback('));

  ck('ChatScreen passes onOptimisticModelSelect & onOptimisticAgentSelect and keeps unconfirmed footer on previousModel',
    chatSrc.includes('onOptimisticModelSelect={handleOptimisticModelSelect}')
    && chatSrc.includes('onOptimisticAgentSelect={handleOptimisticAgentSelect}')
    && /activeModelWrite\.kind === 'unconfirmed'\s*\?\s*\(activeModelWrite\.previousModel \|\| footerModel\)/.test(chatSrc)
    && chatSrc.includes('clearScopedCatalogCache('));
}

console.log(`${passed}/${passed + failed} passed`);
process.exit(failed === 0 ? 0 : 1);
