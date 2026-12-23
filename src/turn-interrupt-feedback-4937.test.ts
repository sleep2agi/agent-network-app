// #4937 — 聊天页「停止」按钮交互反馈、15–20s 收尾窗口超时兜底与双语错误原因映射单测。
//   run: bun run src/turn-interrupt-feedback-4937.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setLanguagePreference, t } from './i18n';
import './i18n-chat';
import {
  INTERRUPT_EXIT_GRACE_MS,
  INTERRUPT_STOP_TIMEOUT_MS,
  POST_STOP_SUPPRESS_MS,
  classifyInterruptFailure,
  extractInterruptPayloadError,
  findFreshInterruptFailure,
  interruptAfterSend,
  replyInterruptFailureReason,
  replyProvesInterrupted,
  statusFlipProvesInterrupted,
  stopButtonPresentation,
  taskSettledProvesInterrupted,
} from './turn-interrupt';

// ── 1) 即时反馈 & 15–20s 收尾窗口边界常量 ─────────────────────────────────
assert.equal(INTERRUPT_STOP_TIMEOUT_MS, INTERRUPT_EXIT_GRACE_MS);
assert.ok(INTERRUPT_STOP_TIMEOUT_MS >= 15_000 && INTERRUPT_STOP_TIMEOUT_MS <= 20_000,
  `stop teardown timeout should cover 15-20s window, got ${INTERRUPT_STOP_TIMEOUT_MS}`);
assert.ok(POST_STOP_SUPPRESS_MS >= 20_000,
  `post-stop suppression should cover 15-20s teardown window, got ${POST_STOP_SUPPRESS_MS}`);

// 点击后立即进入「正在停止…」/「Stopping…」防连点态
setLanguagePreference('zh');
assert.equal(t(stopButtonPresentation('sending').labelKey), '正在停止…');
assert.equal(t(stopButtonPresentation('waiting').labelKey), '正在停止…');
assert.equal(t(stopButtonPresentation('interrupted').labelKey), '已停止');
assert.equal(t(stopButtonPresentation('unconfirmed').labelKey), '重试停止');

setLanguagePreference('en');
assert.equal(t(stopButtonPresentation('sending').labelKey), 'Stopping…');
assert.equal(t(stopButtonPresentation('waiting').labelKey), 'Stopping…');
assert.equal(t(stopButtonPresentation('interrupted').labelKey), 'Stopped');
assert.equal(t(stopButtonPresentation('unconfirmed').labelKey), 'Retry stop');

// ── 2) 节点异步控制回执：区分成功 / 受理 / 明确失败码 ──────────────────────
assert.equal(replyProvesInterrupted('[小鸽] interrupt {"ok":true,"interrupted":true}'), true);
assert.equal(replyInterruptFailureReason('[小鸽] interrupt {"ok":true,"interrupted":true}'), null);
assert.equal(replyInterruptFailureReason('[小鸽] interrupt {"ok":true,"accepted":true}'), null);
assert.equal(
  replyInterruptFailureReason('[小鸽] interrupt {"ok":false,"reason":"no_active_turn"}'),
  'no_active_turn',
);
assert.equal(
  replyInterruptFailureReason('[小鸽] interrupt {"ok":true,"interrupted":false,"reason":"no_endpoint"}'),
  'no_endpoint',
);
assert.equal(
  replyInterruptFailureReason('[小鸽] interrupt {"ok":false,"error":"no_session"}'),
  'no_session',
);
assert.equal(
  replyInterruptFailureReason('[小鸽] interrupt {"ok":false}'),
  'interrupt_failed',
);
assert.equal(replyInterruptFailureReason('普通回复里提到了 interrupt 但不是回执'), null);

// ── 3) findFreshInterruptFailure：只认点击后新到达的回执，防旧失败回执串台 ─
{
  const clickedAt = Date.parse('2026-12-23T10:00:00Z');
  const seen = new Set<string>(['m_old|2026-12-23 09:59:58|']);
  const idOf = (m: { task_id?: string | null; created_at?: string | null; content?: string | null }) =>
    `${m.task_id ?? ''}|${m.created_at ?? ''}|${m.content ?? ''}`;

  assert.equal(
    findFreshInterruptFailure(
      [{ task_id: 'm_old', created_at: '2026-12-23 09:59:58', result: '[小鸽] interrupt {"ok":false,"reason":"no_endpoint"}' }],
      seen,
      idOf,
      clickedAt,
    ),
    null,
    'already-seen failure reply must be ignored',
  );
  assert.equal(
    findFreshInterruptFailure(
      [{ task_id: 'm_ancient', created_at: '2026-12-23 09:50:00', result: '[小鸽] interrupt {"ok":false,"reason":"no_session"}' }],
      seen,
      idOf,
      clickedAt,
    ),
    null,
    'historical failure reply older than click time must be ignored',
  );
  assert.equal(
    findFreshInterruptFailure(
      [{ task_id: 'm_new', created_at: '2026-12-23 10:00:02', result: '[小鸽] interrupt {"ok":false,"reason":"no_active_turn"}' }],
      seen,
      idOf,
      clickedAt,
    ),
    'no_active_turn',
    'fresh post-click failure reply must be extracted immediately',
  );
}

// ── 4) Hub 同步回执载荷错误提取（不把 ok:false 误判为 waiting）─────────────
assert.equal(extractInterruptPayloadError({ ok: true, accepted: true }), null);
assert.equal(extractInterruptPayloadError({ ok: true, interrupted: true }), null);
assert.deepEqual(
  extractInterruptPayloadError({ ok: false, error: 'no_active_turn' }),
  { unsupported: false, reason: 'no_active_turn' },
);
assert.deepEqual(
  extractInterruptPayloadError({ ok: false, reason: 'not_supported' }),
  { unsupported: true, reason: 'not_supported' },
);
assert.deepEqual(
  extractInterruptPayloadError({ ok: true, interrupted: false, reason: 'no_endpoint' }),
  { unsupported: false, reason: 'no_endpoint' },
);

// ── 5) 中英双语可读原因映射（严禁暴露裸英文 snake_case 错误码）───────────────
const errorCases: Array<[string | null | undefined, string]> = [
  ['no_active_turn', 'chat.interrupt.reason.no_active_turn'],
  ['no_endpoint', 'chat.interrupt.reason.no_endpoint'],
  ['no_session', 'chat.interrupt.reason.no_session'],
  ['not_supported', 'chat.interrupt.reason.not_supported'],
  ['rate_limited', 'chat.interrupt.reason.rate_limited'],
  ['HTTP 429', 'chat.interrupt.reason.rate_limited'],
  ['node_offline', 'chat.interrupt.reason.offline'],
  ['timeout', 'chat.interrupt.reason.timeout'],
  ['Hub 18 秒内没有返回完整响应', 'chat.interrupt.reason.timeout'],
  ['hub_probe_failed', 'chat.interrupt.reason.hub_probe_failed'],
  ['Failed to fetch', 'chat.interrupt.reason.network'],
  ['HTTP 502', 'chat.interrupt.reason.network'],
  ['http_error', 'chat.interrupt.reason.network'],
  ['some_weird_internal_code', 'chat.interrupt.reason.generic'],
  [null, 'chat.interrupt.reason.generic'],
];

for (const [raw, expectedKey] of errorCases) {
  assert.equal(classifyInterruptFailure(raw), expectedKey, `classifyInterruptFailure(${String(raw)})`);
  setLanguagePreference('zh');
  const zh = t(expectedKey);
  setLanguagePreference('en');
  const en = t(expectedKey);
  assert.ok(zh.length > 0 && zh !== expectedKey, `zh copy missing for ${expectedKey}`);
  assert.ok(en.length > 0 && en !== expectedKey, `en copy missing for ${expectedKey}`);
  assert.notEqual(zh, en, `zh/en copy must differ for ${expectedKey}`);
  assert.ok(!/no_active_turn|no_endpoint|no_session|http_error|hub_probe_failed/.test(zh), `zh leaks raw code: ${zh}`);
  assert.ok(!/no_active_turn|no_endpoint|no_session|http_error|hub_probe_failed/.test(en), `en leaks raw code: ${en}`);
}

setLanguagePreference('zh');
assert.ok(t('chat.interrupt.teardown').length > 0 && t('chat.interrupt.teardown') !== 'chat.interrupt.teardown');
setLanguagePreference('en');
assert.ok(t('chat.interrupt.teardown').length > 0 && t('chat.interrupt.teardown') !== 'chat.interrupt.teardown');
setLanguagePreference('zh');

// ── 6) 回合结束 / 收到回复 / 超时兜底状态流转 ───────────────────────────────
assert.equal(statusFlipProvesInterrupted('working', 'idle'), true);
assert.equal(
  taskSettledProvesInterrupted('t_run', [{ task_id: 't_run', status: 'running', result: '已中止本轮执行' }]),
  true,
  'reply arrival for baseline task must settle interrupt even before status flips',
);
assert.equal(
  interruptAfterSend({ sent: 'ok', confirmed: false, timedOut: true }).phase,
  'unconfirmed',
  'timeout after teardown window must release waiting into retryable unconfirmed',
);

// ── 7) 源码接线守卫（ChatScreen / api / ComposerStopButton）──────────────────
{
  const screen = readFileSync(new URL('./ChatScreen.tsx', import.meta.url), 'utf8');
  const api = readFileSync(new URL('./api.ts', import.meta.url), 'utf8');
  const btn = readFileSync(new URL('./ComposerStopButton.tsx', import.meta.url), 'utf8');

  assert.ok(screen.includes('INTERRUPT_STOP_TIMEOUT_MS'), 'ChatScreen should use 20s INTERRUPT_STOP_TIMEOUT_MS teardown window');
  assert.ok(screen.includes('findFreshInterruptFailure('), 'ChatScreen should handle async node failure replies immediately');
  assert.ok(screen.includes('classifyInterruptFailure('), 'ChatScreen should map raw error codes to bilingual readable notices');
  assert.ok(screen.includes("t('chat.interrupt.teardown')"), 'ChatScreen should surface teardown notice while waiting for slow exit');
  assert.ok(api.includes('extractInterruptPayloadError('), 'api.interruptTurn should inspect payload ok:false / reason errors');
  assert.ok(btn.includes('classifyInterruptFailure('), 'ComposerStopButton a11y label should not leak raw error codes');
}

console.log('PASS #4937: chat stop immediate feedback, 15-20s teardown timeout, node error parsing & bilingual notices verified');
