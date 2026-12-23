// #4976: Bounded model catalog loading — never hang on "正在读取…", always reach readable error + retry, cancel cleanly on node switch.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setLanguagePreference, t } from './i18n';
import './i18n-chat';
import {
  CATALOG_FALLBACK_TIMEOUT_MS,
  CATALOG_NODE_LOOKUP_TIMEOUT_MS,
  CATALOG_TOTAL_TIMEOUT_MS,
  catalogErrorText,
  loadOpenCodeCatalogBounded,
  raceCatalogTimeout,
  type BoundedCatalogPollResponse,
} from './opencode-v2-model-list';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

async function run() {
  // 1) Never-resolving queue request settles to unavailable within queueTimeoutMs.
  {
    const never = new Promise<BoundedCatalogPollResponse>(() => {});
    const started = Date.now();
    const res = await loadOpenCodeCatalogBounded({
      queue: () => never,
      poll: async () => ({ ok: true, status: 'pending', request_id: 'r1' }),
      queueTimeoutMs: 25,
      pollTimeoutMs: 25,
      totalTimeoutMs: 80,
      pollIntervalMs: 10,
      maxPolls: 5,
    });
    const elapsed = Date.now() - started;
    assert.equal(res.ok, false, 'hanging queue must settle to failure');
    assert.ok(!('cancelled' in res && res.cancelled), 'timeout is not cancellation');
    assert.equal('error' in res ? res.error : '', 'unavailable', 'hanging queue maps to unavailable');
    assert.ok(elapsed < 400, `hanging queue must settle promptly (elapsed=${elapsed}ms)`);
  }

  // 2) Never-resolving poll request settles to unavailable within pollTimeoutMs.
  {
    const neverPoll = new Promise<BoundedCatalogPollResponse>(() => {});
    const res = await loadOpenCodeCatalogBounded({
      queue: async () => ({ ok: true, status: 'pending', request_id: 'req_hang' }),
      poll: () => neverPoll,
      queueTimeoutMs: 40,
      pollTimeoutMs: 25,
      totalTimeoutMs: 120,
      pollIntervalMs: 5,
      maxPolls: 5,
    });
    assert.equal(res.ok, false);
    assert.equal('error' in res ? res.error : '', 'unavailable');
    assert.ok(catalogErrorText('unavailable').includes('没有返回模型列表'), 'unavailable maps to readable catalogErrorText');
  }

  // 3) Slow pending polls are hard-capped by totalTimeoutMs (never maxPolls * pollTimeoutMs).
  {
    let clock = 0;
    let pollCalls = 0;
    const res = await loadOpenCodeCatalogBounded({
      queue: async () => { clock += 3_000; return { ok: true, status: 'pending', request_id: 'req_slow' }; },
      poll: async () => { pollCalls += 1; clock += 4_000; return { ok: true, status: 'pending', request_id: 'req_slow' }; },
      now: () => clock,
      sleep: async ms => { clock += ms; },
      queueTimeoutMs: 8_000,
      pollTimeoutMs: 6_000,
      totalTimeoutMs: 15_000,
      pollIntervalMs: 1_000,
      maxPolls: 15,
    });
    assert.equal(res.ok, false);
    assert.equal('error' in res ? res.error : '', 'unavailable');
    assert.ok(pollCalls <= 3, `totalTimeoutMs must stop polling well before maxPolls=15 (pollCalls=${pollCalls})`);
    assert.ok(clock <= 19_000, `total wall-clock remained bounded (clock=${clock}ms)`);
  }

  // 4) Thrown exceptions in queue or poll never become unhandled rejections.
  {
    const qThrow = await loadOpenCodeCatalogBounded({
      queue: async () => { throw new Error('network reset'); },
      poll: async () => ({ ok: true, status: 'pending', request_id: 'x' }),
    });
    assert.equal(qThrow.ok, false);
    assert.equal('error' in qThrow ? qThrow.error : '', 'unavailable');

    const pThrow = await loadOpenCodeCatalogBounded({
      queue: async () => ({ ok: true, status: 'pending', request_id: 'req_err' }),
      poll: async () => { throw new Error('502 bad gateway'); },
      pollIntervalMs: 1,
    });
    assert.equal(pThrow.ok, false);
    assert.equal('error' in pThrow ? pThrow.error : '', 'unavailable');
  }

  // 5) Named Hub errors preserve exact error code for catalogErrorText.
  for (const code of ['directory_not_ascii', 'daemon_not_found', 'unauthorized'] as const) {
    const res = await loadOpenCodeCatalogBounded({
      queue: async () => ({ ok: false, error: code }),
      poll: async () => ({ ok: true, status: 'pending', request_id: 'never' }),
    });
    assert.equal(res.ok, false);
    assert.equal('error' in res ? res.error : '', code);
    assert.notEqual(catalogErrorText(code), code, `${code} translates to human-readable text`);
  }

  // 6) Retry recovery: attempt 1 times out -> attempt 2 returns ready snapshot.
  {
    let attempt = 0;
    const runAttempt = () => {
      attempt += 1;
      const cur = attempt;
      return loadOpenCodeCatalogBounded({
        queue: () => cur === 1
          ? new Promise<BoundedCatalogPollResponse>(() => {})
          : Promise.resolve({ ok: true, status: 'pending', request_id: 'req_ok' }),
        poll: async () => ({
          ok: true,
          status: 'ready',
          request_id: 'req_ok',
          snapshot: { models: [{ providerId: 'deepseek', id: 'deepseek-chat' }] },
        }),
        queueTimeoutMs: 20,
        pollTimeoutMs: 20,
        totalTimeoutMs: 100,
        pollIntervalMs: 5,
      });
    };
    const first = await runAttempt();
    assert.equal(first.ok, false, 'first attempt times out');
    const second = await runAttempt();
    assert.equal(second.ok, true, 'retry attempt recovers cleanly');
    if (second.ok) {
      assert.equal(second.snapshot.models?.[0]?.id, 'deepseek-chat');
    }
  }

  // 7) Node switch mid-flight cancels without leaking stale node results.
  {
    let live = true;
    const res = await loadOpenCodeCatalogBounded({
      queue: async () => ({ ok: true, status: 'pending', request_id: 'req_old_node' }),
      poll: async () => {
        live = false; // user switched to node B while poll was in flight
        return {
          ok: true,
          status: 'ready',
          request_id: 'req_old_node',
          snapshot: { models: [{ providerId: 'old', id: 'stale-model' }] },
        };
      },
      isLive: () => live,
      pollIntervalMs: 1,
    });
    assert.equal(res.ok, false);
    assert.equal('cancelled' in res && res.cancelled, true, 'stale node response is discarded as cancelled');
  }

  // 8) raceCatalogTimeout bounds fallback/node lookup promises cleanly.
  {
    const fallbackTimedOut = await raceCatalogTimeout(new Promise<string>(() => {}), 15);
    assert.equal(fallbackTimedOut, null);
    const rejected = await raceCatalogTimeout(Promise.reject(new Error('boom')), 50);
    assert.equal(rejected, null);
    const ok = await raceCatalogTimeout(Promise.resolve('fresh'), 50);
    assert.equal(ok, 'fresh');
  }

  // 9) Static wiring checks across ComposerModelPalette, NodeModelSection, ChatScreen & bilingual i18n.
  {
    const palette = read('./ComposerModelPalette.tsx');
    const section = read('./NodeModelSection.tsx');
    const chat = read('./ChatScreen.tsx');

    assert.ok(CATALOG_TOTAL_TIMEOUT_MS === 15_000 && CATALOG_FALLBACK_TIMEOUT_MS > 0 && CATALOG_NODE_LOOKUP_TIMEOUT_MS > 0);
    assert.ok(palette.includes("catalogStateOf(node) === 'unsupported_runtime'"), 'ComposerModelPalette short-circuits unsupported_runtime');
    assert.ok(palette.includes('raceCatalogTimeout(fetchHubNodes(cfgRef.current), CATALOG_FALLBACK_TIMEOUT_MS)'), 'ComposerModelPalette bounds peer fallback fetchHubNodes');
    assert.ok(palette.includes('const deadline = Date.now() + CATALOG_TOTAL_TIMEOUT_MS;'), 'ComposerModelPalette enforces total wall-clock deadline');
    assert.ok(section.includes('loadOpenCodeCatalogBounded({'), 'NodeModelSection uses bounded catalog loader');
    assert.ok(section.includes('raceCatalogTimeout(fetchHubNodes(cfg), CATALOG_FALLBACK_TIMEOUT_MS)'), 'NodeModelSection bounds fallback fetchHubNodes');
    assert.ok(section.includes('usingBuiltinFallback ? (v2Note ||'), 'NodeModelSection surfaces specific catalogErrorText instead of swallowing v2Note');
    assert.ok(chat.includes('raceCatalogTimeout(fetchHubNode(cfg, { nodeId: wanted }), lookupBound)'), 'ChatScreen bounds pre-palette node lookup');

    for (const lang of ['zh', 'en'] as const) {
      setLanguagePreference(lang);
      for (const key of [
        'chat.modelPicker.loading',
        'chat.modelPicker.loadingSlow',
        'chat.modelPicker.retry',
        'chat.modelPicker.loadingNode',
        'chat.modelPicker.loadingNodeError',
      ]) {
        const value = t(key, { s: '5' });
        assert.notEqual(value, key, `${lang} translation present for ${key}`);
        assert.ok(value.trim().length > 0);
      }
    }
    setLanguagePreference('zh');
  }

  console.log('PASS #4976: bounded catalog timeout, retry recovery, node-switch cancellation & full wiring verified');
}

await run();
