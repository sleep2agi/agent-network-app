// #6071 — Unit tests for ChatToolRail 6-panel SWR caches, keep-alive tab state,
// hidden-tab poll pausing, rules unsaved-draft protection, Hub long-poll & 404 fallback.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyRulesRefreshToEditor,
  nextKeepAliveTools,
  nodeSchedulesSwrKey,
  nodeTasksSwrKey,
  peekNodeRules,
  peekNodeSchedules,
  peekNodeTasks,
  peekRailRequirements,
  railTasksSwrKey,
  rememberNodeRules,
  rememberNodeSchedules,
  rememberNodeTasks,
  rememberRailRequirements,
} from './tool-rail-swr';
import {
  RULES_LONG_POLL_WAIT_MS,
  classifyRulesLongPollResponse,
  isRulesLongPollUnsupported,
  isTerminal,
  nextPollDelayMs,
  resetRulesLongPollSupportCache,
  waitRulesFileWithLongPoll,
  type LongPollFetchResult,
} from './node-rules';
import { clearSwrMemoryCaches } from './swr-cache';
import { getCachedSkills, putCachedSkills, skillsCacheKey } from './skills-cache';
import { FilesTreeCache, mergeListing } from './node-files-tree';
import { peekCachedLogTail, rememberCachedLogTail } from './local-node-logs';
import type { Requirement } from './requirements-model';
import type { NodeTaskGroups } from './node-task-groups';

let passed = 0;
let total = 0;
const ck = (name: string, cond: boolean, detail?: unknown) => {
  total++;
  if (cond) {
    passed++;
    console.log(`PASS: ${name}`);
  } else {
    console.error(`FAIL: ${name}`, detail ?? '');
  }
};

// ── 1. 6-panel SWR caches + multi-account / logout isolation ──
{
  clearSwrMemoryCaches();
  const cfgA = { serverUrl: 'https://hub-a.example', profileId: 'p1', networkId: 'net_a' };
  const cfgB = { serverUrl: 'https://hub-a.example', profileId: 'p1', networkId: 'net_b' };

  const reqA = [{ id: 'req_1', name: 'Task A' }] as unknown as Requirement[];
  rememberRailRequirements(railTasksSwrKey(cfgA), reqA);
  ck('RailTasksPanel SWR caches per network & isolates across networks',
    peekRailRequirements(railTasksSwrKey(cfgA))?.length === 1
    && peekRailRequirements(railTasksSwrKey(cfgB)) === null);

  const emptyGroups: NodeTaskGroups = { running: [], queue: [], recent: [], selfOpen: [] };
  rememberNodeTasks(nodeTasksSwrKey(cfgA, 'pigeon3'), emptyGroups, 12345);
  ck('NodeTasksSection SWR caches per (server, profile, network, alias)',
    peekNodeTasks(nodeTasksSwrKey(cfgA, 'pigeon3'))?.fetchedAt === 12345
    && peekNodeTasks(nodeTasksSwrKey(cfgB, 'pigeon3')) === null
    && peekNodeTasks(nodeTasksSwrKey(cfgA, 'pigeon2')) === null);

  rememberNodeSchedules(nodeSchedulesSwrKey(cfgA, 'n_1'), {
    hub: [],
    external: [],
    lastRuns: {},
    openIntents: {},
    ownerDenied: false,
  });
  ck('NodeSchedulesSection SWR caches per (server, profile, network, nodeId)',
    peekNodeSchedules(nodeSchedulesSwrKey(cfgA, 'n_1')) !== null
    && peekNodeSchedules(nodeSchedulesSwrKey(cfgB, 'n_1')) === null);

  rememberNodeRules('key_rules_a', { fileName: 'AGENTS.md', onNode: '# v1', exists: true });
  const hitRules = peekNodeRules('key_rules_a');
  ck('NodeRulesSection SWR caches filename, content & exists',
    hitRules?.fileName === 'AGENTS.md' && hitRules?.onNode === '# v1' && hitRules?.exists === true);

  // Also seed skills & logs caches and verify unified clearSwrMemoryCaches clears ALL of them
  const skKey = skillsCacheKey(cfgA, 'n_1|pigeon3');
  putCachedSkills(skKey, { skills: [], roots: null, warnings: [] });
  rememberCachedLogTail('log_key_1', {
    source: 'remote',
    lines: [],
    files: 1,
    truncated: false,
    matched: 0,
    nodeNow: null,
    hasMore: false,
    nextCursor: null,
  });

  clearSwrMemoryCaches();
  ck('clearSwrMemoryCaches clears rail tasks, node tasks, schedules, rules, skills & logs caches',
    peekRailRequirements(railTasksSwrKey(cfgA)) === null
    && peekNodeTasks(nodeTasksSwrKey(cfgA, 'pigeon3')) === null
    && peekNodeSchedules(nodeSchedulesSwrKey(cfgA, 'n_1')) === null
    && peekNodeRules('key_rules_a') === null
    && getCachedSkills(skKey) === null
    && peekCachedLogTail('log_key_1') === null);

  const treeCache = new FilesTreeCache();
  treeCache.set('k1', mergeListing(treeCache.get('k1'), '', { dir: '', entries: [], truncated: false }));
  treeCache.clear();
  ck('FilesTreeCache exposes clear() for logout cleanup', treeCache.size === 0 && !treeCache.has('k1'));
}

// ── 2. NodeRulesSection unsaved draft protection on background refresh ──
{
  const clean = applyRulesRefreshToEditor(
    { editor: '# old', onNode: '# old' },
    { content: '# fresh', exists: true },
  );
  ck('clean rules editor accepts background refresh content',
    clean.preservedDraft === false && clean.nextOnNode === '# fresh' && clean.nextEditor === '# fresh');

  const dirty = applyRulesRefreshToEditor(
    { editor: '# my unsaved draft', onNode: '# old' },
    { content: '# fresh from node', exists: true },
  );
  ck('dirty rules editor NEVER overwrites user unsaved draft on background refresh',
    dirty.preservedDraft === true
    && dirty.nextEditor === '# my unsaved draft'
    && dirty.nextOnNode === '# fresh from node');
}

// ── 3. ChatToolRail keep-alive tab state machine ──
{
  let mounted = nextKeepAliveTools([], { open: true, active: 'tasks', aliasChanged: false });
  mounted = nextKeepAliveTools(mounted, { open: true, active: 'rules', aliasChanged: false });
  mounted = nextKeepAliveTools(mounted, { open: true, active: 'logs', aliasChanged: false });
  const afterBack = nextKeepAliveTools(mounted, { open: true, active: 'tasks', aliasChanged: false });
  const afterAliasSwitch = nextKeepAliveTools(afterBack, { open: true, active: 'tasks', aliasChanged: true });
  const afterClose = nextKeepAliveTools(afterBack, { open: false, active: null, aliasChanged: false });
  ck('nextKeepAliveTools retains opened tabs in-session and resets on alias switch or panel close',
    JSON.stringify(mounted) === JSON.stringify(['tasks', 'rules', 'logs'])
    && afterBack === mounted
    && JSON.stringify(afterAliasSwitch) === JSON.stringify(['tasks'])
    && afterClose.length === 0);
}

// ── 4. Tightened fallback nextPollDelayMs curve ──
{
  const curve = [0, 500, 1_000, 2_500, 5_000, 20_000].map(nextPollDelayMs);
  ck('nextPollDelayMs tightens initial cadence to 200 -> 350 -> 600 -> 1200 -> 3000',
    curve[0] === 200
    && curve[1] === 200
    && curve[2] === 350
    && curve[3] === 600
    && curve[4] === 1_200
    && curve[5] === 3_000,
    curve);
}

// ── 5. Long-poll priority, 404 fallback caching & AbortSignal cancellation ──
type TestRes = { ok: boolean; status?: string; content?: string; error?: string; transient?: boolean };
const fakeClock = () => { let t = 0; return { now: () => t, sleep: async (ms: number) => { t += ms; } }; };

{
  resetRulesLongPollSupportCache();
  let lpCalls = 0;
  let mcpCalls = 0;
  let seenWaitMs = 0;
  const c = fakeClock();
  const r = await waitRulesFileWithLongPoll<TestRes>({
    serverUrl: 'https://new-hub.example/',
    longPoll: async (waitMs): Promise<LongPollFetchResult<TestRes>> => {
      lpCalls++;
      seenWaitMs = waitMs;
      return { kind: 'result', value: { ok: true, status: 'done', content: '# fast' } };
    },
    fallbackPoll: async () => { mcpCalls++; return { ok: true, status: 'done', content: '# mcp' }; },
    nextDelayMs: nextPollDelayMs,
    isTerminal,
    ...c,
  });
  ck('long-poll returns immediately on terminal response without hitting MCP fallback',
    r.ok && (r as TestRes).content === '# fast' && lpCalls === 1 && mcpCalls === 0 && seenWaitMs === RULES_LONG_POLL_WAIT_MS);
}

{
  resetRulesLongPollSupportCache();
  let lpCalls = 0;
  let mcpCalls = 0;
  const c = fakeClock();
  // First call: Hub returns 404 (unsupported) -> caches serverUrl & falls back to MCP
  const r1 = await waitRulesFileWithLongPoll<TestRes>({
    serverUrl: 'https://legacy-hub.example/',
    longPoll: async () => { lpCalls++; return { kind: 'unsupported' }; },
    fallbackPoll: async () => { mcpCalls++; return { ok: true, status: 'done', content: '# legacy1' }; },
    nextDelayMs: nextPollDelayMs,
    isTerminal,
    ...c,
  });
  // Second call to same serverUrl (without trailing slash): skips long-poll completely!
  const r2 = await waitRulesFileWithLongPoll<TestRes>({
    serverUrl: 'https://legacy-hub.example',
    longPoll: async () => { lpCalls++; return { kind: 'unsupported' }; },
    fallbackPoll: async () => { mcpCalls++; return { ok: true, status: 'done', content: '# legacy2' }; },
    nextDelayMs: nextPollDelayMs,
    isTerminal,
    ...c,
  });
  // Another serverUrl is unaffected and still uses long-poll
  let otherLp = 0;
  const r3 = await waitRulesFileWithLongPoll<TestRes>({
    serverUrl: 'https://other-hub.example',
    longPoll: async () => { otherLp++; return { kind: 'result', value: { ok: true, status: 'done', content: '# other' } }; },
    fallbackPoll: async () => ({ ok: false, error: 'should_not_run' }),
    nextDelayMs: nextPollDelayMs,
    isTerminal,
    ...c,
  });
  ck('HTTP 404 caches unsupported per serverUrl, falls back silently to MCP, and skips long-poll on subsequent calls',
    r1.ok && (r1 as TestRes).content === '# legacy1'
    && r2.ok && (r2 as TestRes).content === '# legacy2'
    && r3.ok && (r3 as TestRes).content === '# other'
    && lpCalls === 1 && mcpCalls === 2 && otherLp === 1
    && isRulesLongPollUnsupported('https://legacy-hub.example')
    && !isRulesLongPollUnsupported('https://other-hub.example'));
}

{
  resetRulesLongPollSupportCache();
  let cancelled = false;
  let aborted = false;
  const r = await waitRulesFileWithLongPoll<TestRes>({
    serverUrl: 'https://abort-hub.example',
    longPoll: (_waitMs, signal) => new Promise<LongPollFetchResult<TestRes>>(resolve => {
      signal?.addEventListener('abort', () => {
        aborted = true;
        resolve({ kind: 'transient', error: 'aborted' });
      }, { once: true });
      setTimeout(() => { cancelled = true; }, 15);
    }),
    fallbackPoll: async () => ({ ok: false, error: 'should_not_run' }),
    nextDelayMs: nextPollDelayMs,
    isTerminal,
    isCancelled: () => cancelled,
    cancelPollMs: 10,
  });
  ck('long-poll aborts in-flight AbortSignal promptly when isCancelled flips true',
    !r.ok && (r as TestRes).error === 'cancelled' && aborted === true);

  const okReal = classifyRulesLongPollResponse(200, JSON.stringify({ ok: true, request_id: 'rf_1', op: 'read', status: 'done', file_name: 'AGENTS.md', exists: true, content: '# hi', error: null, age_ms: 5 }));
  const bareOk = classifyRulesLongPollResponse(200, JSON.stringify({ ok: true }));
  const spaHtml = classifyRulesLongPollResponse(200, '<!doctype html><html></html>');
  const legacy404 = classifyRulesLongPollResponse(404, 'Cannot GET /api/rules-file-results/rf_1');
  const domain404 = classifyRulesLongPollResponse(404, JSON.stringify({ ok: false, error: 'request_not_found' }));
  ck('classifyRulesLongPollResponse accepts real Hub payload, falls back on 404/HTML/bare {ok:true}, and preserves domain request_not_found',
    okReal.kind === 'result' && okReal.value.ok === true && okReal.value.status === 'done'
    && bareOk.kind === 'unsupported'
    && spaHtml.kind === 'unsupported'
    && legacy404.kind === 'unsupported'
    && domain404.kind === 'result' && domain404.value.ok === false && domain404.value.error === 'request_not_found');
}

// ── 6. Component & API wiring guards ──
{
  const root = join(import.meta.dir, '..');
  const rail = readFileSync(join(root, 'src/ChatToolRail.tsx'), 'utf8');
  const railTasks = readFileSync(join(root, 'src/RailTasksPanel.tsx'), 'utf8');
  const nodeTasks = readFileSync(join(root, 'src/NodeTasksSection.tsx'), 'utf8');
  const nodeSched = readFileSync(join(root, 'src/NodeSchedulesSection.tsx'), 'utf8');
  const nodeRules = readFileSync(join(root, 'src/NodeRulesSection.tsx'), 'utf8');
  const nodeFiles = readFileSync(join(root, 'src/NodeFilesSection.tsx'), 'utf8');
  const nodeLogs = readFileSync(join(root, 'src/NodeLogsSection.tsx'), 'utf8');
  const api = readFileSync(join(root, 'src/api.ts'), 'utf8');

  ck('ChatToolRail keeps visited tabs alive with display:none and passes isActive to pause hidden polling',
    rail.includes('nextKeepAliveTools')
    && rail.includes("display: isCurrent ? 'flex' : 'none'")
    && rail.includes("isActive={active === 'tasks'}")
    && rail.includes("isActive={active === 'schedules'}")
    && rail.includes("isActive={active === 'logs'}"));

  ck('RailTasksPanel reuses SWR cache / taskBoardState / recallBoard and gates usePoll on isActive',
    railTasks.includes('peekRailRequirements')
    && railTasks.includes('rememberRailRequirements')
    && railTasks.includes('taskBoardState')
    && railTasks.includes('recallBoard')
    && railTasks.includes('usePoll(load, POLL_MS, [load], isActive)'));

  ck('NodeTasksSection uses SWR memory cache and gates usePoll on isActive',
    nodeTasks.includes('peekNodeTasks')
    && nodeTasks.includes('rememberNodeTasks')
    && nodeTasks.includes('usePoll(load, POLL_MS, [load], isActive)'));

  ck('NodeSchedulesSection uses SWR memory cache (incl. lastRuns) and gates usePoll on isActive',
    nodeSched.includes('peekNodeSchedules')
    && nodeSched.includes('rememberNodeSchedules')
    && nodeSched.includes('usePoll(load, POLL_MS, [load], isActive)'));

  ck('NodeRulesSection uses SWR memory cache and applyRulesRefreshToEditor draft protection',
    nodeRules.includes('peekNodeRules')
    && nodeRules.includes('rememberNodeRules')
    && nodeRules.includes('applyRulesRefreshToEditor'));

  ck('NodeFilesSection initializes root listing synchronously from treeCache (zero spinner flash) and hooks logout clear',
    nodeFiles.includes("initialRoot ? 'ready' : 'loading'")
    && nodeFiles.includes('registerClearMemoryCacheHook'));

  ck('NodeLogsSection pauses follow timer & local watcher when isActive is false',
    nodeLogs.includes('isActive = true')
    && nodeLogs.includes('const foreground = appForeground && isActive;'));

  ck('api.ts waitForRulesFileResult consumes GET /api/rules-file-results/:requestId?wait_ms=... with fallback',
    api.includes('/api/rules-file-results/')
    && api.includes('wait_ms=')
    && api.includes('waitRulesFileWithLongPoll'));
}

console.log(`\n${passed}/${total} passed`);
if (passed !== total) process.exit(1);
