// #5379 Phase 1 — 排队气泡「对方正在忙 · 让它先做这条」一键置顶与状态文案闭环单测。
//   run: bun run src/task-queue-front-5379.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setLanguagePreference, t } from './i18n';
import './i18n-chat';
import { bumpTaskToFront, type HubConfig, type HubTask } from './api';
import { readQueueReceipt } from './task-queue-receipt';
import {
  applyTaskFrontToMessages,
  clearTaskBumpableInMessages,
  parseBumpTaskToFrontResponse,
  queueFrontFeedbackKey,
  readTaskQueueFront,
  stableFrontClientRequestId,
} from './task-queue-front';

const cfg: HubConfig = {
  serverUrl: 'https://hub.example.test',
  token: 'utok_test_human_only',
  username: 'alice',
  networkId: 'net_demo',
};

// ── 1) 旧版 Hub（0.9.17，queue 缺省或无 bumpable）安全回退 ──────────────────
{
  const legacyNoQueue: HubTask = { task_id: 't_legacy_1', status: 'delivered', created_at: '2026-12-23 18:00:00' };
  const legacyEmptyQueue: HubTask = { task_id: 't_legacy_2', status: 'queued', queue: {} };
  const legacyFalse: HubTask = { task_id: 't_legacy_3', status: 'delivered', queue: { bumpable: false, position: 'queued' } };

  assert.deepEqual(readTaskQueueFront(legacyNoQueue), { mode: 'none' });
  assert.deepEqual(readTaskQueueFront(legacyEmptyQueue), { mode: 'none' });
  assert.deepEqual(readTaskQueueFront(legacyFalse), { mode: 'none' });
}

// ── 2) 可置顶态（bumpable: true）与已置顶态（position: 'front'）判定 ──────────
{
  const bumpableTask: HubTask = {
    task_id: 't_bump_1',
    status: 'delivered',
    queue: { bumpable: true, position: 'queued' },
  };
  assert.deepEqual(readTaskQueueFront(bumpableTask), { mode: 'bumpable' });
  assert.equal(readQueueReceipt(bumpableTask), undefined, 'Phase 1 queue metadata must not masquerade as a v1 receipt');

  const alreadyFrontTask: HubTask = {
    task_id: 't_front_1',
    status: 'delivered',
    queue: { bumpable: false, position: 'front' },
  };
  assert.deepEqual(readTaskQueueFront(alreadyFrontTask), { mode: 'front' });

  // Optimistic front state wins until Hub next poll arrives
  assert.deepEqual(readTaskQueueFront(bumpableTask, new Set(['t_bump_1'])), { mode: 'front' });

  // Once started / running / terminal / replied / recalled, front/bumpable clears automatically
  const startedVariants: HubTask[] = [
    { ...bumpableTask, started_at: '2026-12-23 18:01:00' },
    { ...bumpableTask, runtime_submitted_at: '2026-12-23 18:01:00' },
    { ...bumpableTask, consumed_at: '2026-12-23 18:01:00' },
    { ...bumpableTask, status: 'acked' },
    { ...bumpableTask, status: 'running' },
    { ...bumpableTask, stage: 'thinking' },
    { ...bumpableTask, status: 'replied', result: 'done' },
    { ...bumpableTask, status: 'cancelled' },
    { ...bumpableTask, meta_json: JSON.stringify({ recalled: true }) },
  ];
  for (const variant of startedVariants) {
    assert.deepEqual(
      readTaskQueueFront(variant, new Set(['t_bump_1'])),
      { mode: 'none' },
      `started/terminal/recalled task must hide bump/front state: ${JSON.stringify(variant)}`,
    );
  }
}

// ── 3) 稳定幂等键（同 task_id 复用、不同 task_id 隔离）──────────────────────
{
  const cache = new Map<string, string>();
  const k1a = stableFrontClientRequestId('task_alpha', cache);
  const k1b = stableFrontClientRequestId('task_alpha', cache);
  const k2 = stableFrontClientRequestId('task_beta', cache);
  assert.equal(k1a, k1b, 'same task_id must reuse stable idempotency key');
  assert.notEqual(k1a, k2, 'distinct task_id must produce distinct key');
  assert.ok(k1a.startsWith('qfront_'), `expected qfront_ prefix, got ${k1a}`);
}

// ── 4) 协议解析：200 / 409 already_started / 409 not_queued / 403 / 404 ────
{
  assert.deepEqual(
    parseBumpTaskToFrontResponse(200, { ok: true, task_id: 't_1', queue_position: 'front', already: false }, 't_1'),
    { ok: true, taskId: 't_1', queuePosition: 'front', already: false },
  );
  assert.deepEqual(
    parseBumpTaskToFrontResponse(200, { ok: true, task_id: 't_1', queue_position: 'front', already: true }, 't_1'),
    { ok: true, taskId: 't_1', queuePosition: 'front', already: true },
  );
  assert.deepEqual(
    parseBumpTaskToFrontResponse(409, { ok: false, error: 'already_started', message: '对方已经开始做这条了' }, 't_1'),
    { ok: false, reason: 'already_started', message: '对方已经开始做这条了' },
  );
  assert.deepEqual(
    parseBumpTaskToFrontResponse(409, { ok: false, error: 'not_queued', message: '这条已经结束了' }, 't_1'),
    { ok: false, reason: 'not_queued', message: '这条已经结束了' },
  );
  assert.deepEqual(
    parseBumpTaskToFrontResponse(403, { ok: false, error: 'permission_denied' }, 't_1'),
    { ok: false, reason: 'permission_denied' },
  );
  assert.deepEqual(
    parseBumpTaskToFrontResponse(404, { ok: false, error: 'task_not_found' }, 't_1'),
    { ok: false, reason: 'task_not_found' },
  );
  assert.deepEqual(
    parseBumpTaskToFrontResponse(404, null, 't_1'),
    { ok: false, reason: 'unsupported' },
  );
  assert.deepEqual(
    parseBumpTaskToFrontResponse(502, null, 't_1'),
    { ok: false, reason: 'failed' },
  );
}

// ── 5) 乐观更新 & 409 收起置顶入口 ──────────────────────────────────────────
{
  const list: HubTask[] = [
    { task_id: 't_1', status: 'delivered', queue: { bumpable: true, position: 'queued' } },
    { task_id: 't_2', status: 'delivered', queue: { bumpable: true, position: 'queued' } },
  ];
  const fronted = applyTaskFrontToMessages(list, 't_1');
  assert.deepEqual(readTaskQueueFront(fronted[0]!), { mode: 'front' });
  assert.deepEqual(readTaskQueueFront(fronted[1]!), { mode: 'bumpable' });

  const cleared = clearTaskBumpableInMessages(list, 't_2');
  assert.deepEqual(readTaskQueueFront(cleared[0]!), { mode: 'bumpable' });
  assert.deepEqual(readTaskQueueFront(cleared[1]!), { mode: 'none' });
}

// ── 6) HTTP 接线测试：POST /api/tasks/:id/front + client_request_id ─────────
{
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; method: string; auth: string | null; body: unknown }> = [];
  try {
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const hdrs = new Headers(init?.headers);
      calls.push({
        url,
        method: init?.method ?? 'GET',
        auth: hdrs.get('Authorization'),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      if (url.includes('/t_ok/front')) {
        return new Response(JSON.stringify({ ok: true, task_id: 't_ok', queue_position: 'front', already: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/t_started/front')) {
        return new Response(JSON.stringify({ ok: false, error: 'already_started', message: '对方已经开始做这条了' }), {
          status: 409,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: false, error: 'not_queued', message: '这条已经结束了' }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const okRes = await bumpTaskToFront(cfg, 't_ok', 'qfront_t_ok_1');
    assert.deepEqual(okRes, { ok: true, taskId: 't_ok', queuePosition: 'front', already: false });
    assert.equal(calls[0]?.url, 'https://hub.example.test/api/tasks/t_ok/front');
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[0]?.auth, 'Bearer utok_test_human_only');
    assert.deepEqual(calls[0]?.body, { client_request_id: 'qfront_t_ok_1' });

    const startedRes = await bumpTaskToFront(cfg, 't_started', 'qfront_t_started_1');
    assert.equal(startedRes.ok, false);
    if (!startedRes.ok) assert.equal(startedRes.reason, 'already_started');

    const endedRes = await bumpTaskToFront(cfg, 't_ended', 'qfront_t_ended_1');
    assert.equal(endedRes.ok, false);
    if (!endedRes.ok) assert.equal(endedRes.reason, 'not_queued');
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// ── 7) 中英双语文案精准核验 & Phase 1 文案红线（零内部术语、零假停止承诺）──
{
  setLanguagePreference('zh');
  assert.equal(`${t('chat.queueFront.busyPrefix')} · ${t('chat.queueFront.action')}`, '对方正在忙 · 让它先做这条');
  assert.equal(t('chat.queueFront.movedToFront'), '已排到最前 · 对方做完手上这件就做这条');
  assert.equal(t(queueFrontFeedbackKey('already_started')), '对方已经开始做这条了');
  assert.equal(t(queueFrontFeedbackKey('not_queued')), '这条已经结束了');

  setLanguagePreference('en');
  assert.equal(`${t('chat.queueFront.busyPrefix')} · ${t('chat.queueFront.action')}`, 'Busy right now · Do this next');
  assert.equal(t('chat.queueFront.movedToFront'), 'Moved to front · Next up after the current task');
  assert.equal(t(queueFrontFeedbackKey('already_started')), 'Already working on this');
  assert.equal(t(queueFrontFeedbackKey('not_queued')), 'This task has already finished');

  const keys = [
    'chat.queueFront.busyPrefix',
    'chat.queueFront.action',
    'chat.queueFront.actionA11y',
    'chat.queueFront.bumping',
    'chat.queueFront.movedToFront',
    'chat.queueFront.alreadyStarted',
    'chat.queueFront.notQueued',
    'chat.queueFront.forbidden',
    'chat.queueFront.failed',
  ];
  const forbiddenPattern = /interrupt|priority|queue_mode|front_rank|先让对方停下|stop the current/i;
  for (const key of keys) {
    setLanguagePreference('zh');
    const zh = t(key);
    setLanguagePreference('en');
    const en = t(key);
    assert.ok(zh && zh !== key, `missing zh copy for ${key}`);
    assert.ok(en && en !== key, `missing en copy for ${key}`);
    assert.notEqual(zh, en, `zh/en copy should differ for ${key}`);
    assert.ok(!forbiddenPattern.test(zh), `forbidden jargon/promise in zh ${key}: ${zh}`);
    assert.ok(!forbiddenPattern.test(en), `forbidden jargon/promise in en ${key}: ${en}`);
  }
  setLanguagePreference('zh');
}

// ── 8) 源码接线守卫 ─────────────────────────────────────────────────────────
{
  const apiSrc = readFileSync(new URL('./api.ts', import.meta.url), 'utf8');
  const noticeSrc = readFileSync(new URL('./TaskExecutionNotice.tsx', import.meta.url), 'utf8');
  const chatSrc = readFileSync(new URL('./ChatScreen.tsx', import.meta.url), 'utf8');

  assert.ok(apiSrc.includes('export async function bumpTaskToFront(') && /\/api\/tasks\/\$\{encodeURIComponent\([^)]+\)\}\/front/.test(apiSrc),
    'api.ts must export bumpTaskToFront calling POST /api/tasks/:id/front');
  assert.ok(noticeSrc.includes("queueFrontState?.mode === 'front'") && noticeSrc.includes("queueFrontState?.mode === 'bumpable'"),
    'TaskExecutionNotice must render moved-to-front and bumpable states');
  assert.ok(chatSrc.includes('readTaskQueueFront(') && chatSrc.includes('bumpTaskToFront(') && chatSrc.includes('stableFrontClientRequestId('),
    'ChatScreen must wire readTaskQueueFront, stableFrontClientRequestId, and bumpTaskToFront');
}

console.log('PASS #5379 Phase 1: chat queue bump-to-front state, idempotency, 409 degradation & zh/en copy verified');
