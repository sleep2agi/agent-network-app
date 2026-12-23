import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { callAboutKey, callDelivery, callEntryLayout, callCommand, callHint, callSendMode, callWelcomeKey, canSummarizeCall, spokenSummary, voiceConfirmationAllowed } from './agent-call';
import { initialLive } from './call-session';
import { CallTasks, ownTask, readReceipt, type CallTarget, type CallTransport } from './call-tasks';
import { t, setLanguagePreference } from './i18n';
import './i18n-call';

assert.deepEqual(callEntryLayout(false, false, 390, 12, 98), { labeled: false, button: 44, remaining: 334 });
assert.deepEqual(callEntryLayout(true, false, 920, 12, 98), { labeled: true, button: 98, remaining: 810 });
assert.deepEqual(callEntryLayout(true, true, 920, 12, 98), { labeled: false, button: 36, remaining: 872 });
assert.deepEqual(callEntryLayout(true, false, 420, 12, 98), { labeled: false, button: 36, remaining: 372 });
assert.equal(callEntryLayout(true, false, 860, 12, 128).labeled, false);
assert.deepEqual(callEntryLayout(false, false, 390, 12, 98, false), { labeled: false, button: 0, remaining: 390 });
assert.deepEqual(callEntryLayout(true, false, 920, 12, 98, false), { labeled: false, button: 0, remaining: 920 });

setLanguagePreference('zh');
assert.equal(callCommand('确认发送。'), 'confirm');
assert.equal(callCommand('不要确认发送！'), 'text');
assert.equal(callCommand('停止任务'), 'stopTask');
assert.equal(callCommand('停一下'), 'interrupt');
assert.equal(callCommand('现在到哪儿了？'), 'status');
assert.equal(callCommand('先别说了，查完发聊天。'), 'quiet');
assert.equal(callCommand('看完挂断'), 'text');
assert.equal(callCommand('Cancel task'), 'stopTask');
assert.equal(voiceConfirmationAllowed('检查最新一次构建。'), true);
assert.equal(voiceConfirmationAllowed('检查完删除旧文件'), false);
assert.equal(voiceConfirmationAllowed('请发布版本'), false);
const task = { id: 'task', status: 'working', terminal: false };
const review = { ...initialLive, pending: '检查最新一次构建。' };
assert.equal(canSummarizeCall(initialLive), true);
assert.equal(canSummarizeCall({ ...initialLive, task }), true);
for (const change of [
  { pending: review.pending }, { heard: '追加要求' }, { retake: 'active' }, { retake: 'failed' },
  { playbackFailed: true }, { stopTarget: task }, { uncertain: true }, { input: 'sending' },
] as const) {
  assert.equal(canSummarizeCall({ ...initialLive, task, ...change }), false);
}
for (const cancel of ['不用发了', '不用发送了', '取消', "Don't send it.", 'Cancel']) {
  assert.equal(callCommand(cancel), 'cancel');
}
const automatic = { ...review, pending: '呃，你看看现在整个项目的情况是什么样子啊？', sendAt: 1500 };
assert.equal(callHint(automatic, true, false), 'call.willSend');
assert.equal(callHint({ ...automatic, followUp: task }, true, false), 'call.willQueue');
assert.equal(callHint({ ...automatic, followUp: task }, true, true), 'call.willAppend');
assert.equal(callHint(review, true, false), 'call.confirmHint');
assert.equal(callHint({ ...review, pending: '请发布版本' }, true, false), 'call.tapHint');
assert.equal(callHint(review, false, false), undefined, 'keep the reason a submission is held');
assert.equal(callHint({ ...review, retake: 'active' }, false, false), 'call.retakeHint');
assert.equal(callHint({ ...review, retake: 'failed' }, true, false), 'call.retakeFailed');
assert.equal(callHint({ ...review, retake: 'failed', muted: true }, true, false), 'call.mutedReview');
for (const input of ['capturing', 'recognizing', 'sending'] as const) {
  assert.equal(callHint({ ...review, input }, true, false), undefined);
}
for (const output of ['idle', 'buffering', 'speaking'] as const) {
  const follow = { ...review, output, followUp: task, task, caption: task.status };
  assert.equal(callHint(follow, true, true), output === 'idle' ? 'call.confirmHint' : 'call.tapHint');
  assert.equal(callHint({ ...follow, muted: true }, true, true), 'call.mutedReview');
  const active = { ...initialLive, output, task, caption: task.status, muted: true };
  assert.equal(callHint(active, false, true), 'call.mutedProgress');
  assert.equal(callHint({ ...active, caption: 'receipt' }, false, true), undefined);
  assert.equal(callHint({ ...active, stopTarget: task }, false, true), 'call.stopReview');
}
for (const locale of ['zh', 'en'] as const) {
  setLanguagePreference(locale);
  for (const action of [t('call.send'), t('call.append')]) {
    for (const key of ['call.mutedReview', 'call.tapHint', 'call.confirmHint']) {
      const hint = t(key, { action });
      assert.ok(hint.includes(action));
      assert.equal(/确认发送|confirm send/i.test(hint), key === 'call.confirmHint');
    }
  }
}
setLanguagePreference('zh');
assert.equal(spokenSummary('构建通过。文件已就绪。'), '构建通过。文件已就绪。');
assert.equal(spokenSummary('第一句。第二句。第三句。第四句不读。'), '第一句。第二句。第三句。');
assert.equal(
  spokenSummary('2026-12-21 版本 0.2.761 已发给 @sleep2agi，Token Plan 额度充足，订单 100001 已确认。\n```bash\ncurl https://hub.example/api/tasks\n```\n详情见 https://example.test/pr/2259'),
  '2026-12-21 版本 0.2.761 已发给 @sleep2agi，Token Plan 额度充足，订单 100001 已确认。',
);
assert.equal(
  spokenSummary('### 结论\n- 构建已通过，见 [构建报告](https://example.test/r/1)。\n- 密钥是 sk-proj-abc12345678901234567890。\n- 可以继续联调。'),
  '构建已通过，见 构建报告。可以继续联调。',
);
assert.ok(spokenSummary('一'.repeat(240)).length <= 200);
for (const s of [
  '请查看 https://example.test/',
  '密码是 1234',
  'my secret',
  '确认发送',
  'confirm send',
  'sk-proj-abc12345678901234567890',
  'token=utok_1234567890abcdef',
  'API_KEY: supersecretvalue123',
  'Bearer eyJhbGciOiJIUzI1NiJ9.abcdef1234567890',
]) {
  assert.equal(spokenSummary(s), '', `must block sensitive/stub text: ${s}`);
}

const target: CallTarget = {
  cfg: { networkId: 'team', serverUrl: 'https://hub.example', token: 'test', username: 'sample' },
  nodeId: 'agent-A', alias: 'Alice',
};
const row = { network_id: 'team', task_id: 'task', from_name: 'sample', to_name: 'Alice', to_node_id: 'agent-A',
  status: 'delivered', meta_json: JSON.stringify({ client_request_id: 'id' }) };
assert.ok(ownTask(row, target, 'task'));
for (const mutation of [{ network_id: 'other' }, { from_name: 'another' }, { to_node_id: 'other' }, { task_id: 'old' },
  { network_id: undefined }, { to_node_id: null }, { from_node_id: 'another' }, { from_name: undefined }]) {
  assert.ok(!ownTask({ ...row, ...mutation }, target, 'task'));
}
assert.equal(readReceipt(row, null).status, t('call.task.received'));
assert.equal(readReceipt({ ...row, status: 'failed', result: 'ok' }, null).result, undefined);
assert.equal(callDelivery({ ...row, status: 'running', stage: 'tool' }), 'submitted');
assert.equal(callDelivery({ ...row, status: 'queued' }), 'queued');
assert.equal(callDelivery({ ...row, runtime_submitted_at: '2026-01-01' }), 'submitted');
assert.equal(callDelivery({ ...row, consumed_at: '2026-01-01' }), 'working', 'no control capability required');
assert.equal(callDelivery({ ...row, status: 'failed', result: 'error' }), 'ended');
assert.equal(callDelivery({ ...row, status: 'replied' }), 'ended');
assert.equal(callDelivery({ ...row, status: 'cancelled' }), 'ended');
assert.equal(callDelivery({ ...row, reply: 'https://example.test/' }), 'reply', 'locate even if unsafe to read aloud');
const diagnostic = { schema_version: 1, code: 'runtime_consumed_nonterminal', evidence: {
  runtime_submitted: true, runtime_consumed: true, task_status: row.status,
  target_ever_reported_runtime_evidence: true, target_session_status: 'online', live_sse_connections: 1,
} } as const;
assert.equal(callDelivery(row, diagnostic), 'working');
assert.equal(callDelivery({ ...row, status: 'running' }, diagnostic), 'submitted', 'a stale diagnostic cannot prove pickup');

// Real agent-node replies carry the current employee's attribution, unlike a
// direct Hub fixture. Strip only that envelope before checking the entire body.
const final = { ...row, status: 'replied', to_name: '示例-A' };
const reason = '最新一次测试失败，签名证书已过期。';
const fromWorker = { ...final, result: `[示例-A] ${reason}\n来源 build.log 第 3 行。` };
assert.equal(readReceipt(fromWorker, null).result, `${reason}来源 build.log 第 3 行。`);
assert.equal(fromWorker.result, `[示例-A] ${reason}\n来源 build.log 第 3 行。`);
assert.equal(readReceipt({ ...final, reply: '[示例-A] 构建成功。' }, null).result, '构建成功。');
assert.equal(readReceipt({ ...final, to_name: 'A+B', result: '[A+B] 测试完成。' }, null).result, '测试完成。');
assert.equal(readReceipt({ ...final, result: '[示例-A] 结果正常。\n密码在下方。' }, null).result, '结果正常。');
for (const result of ['[另一人] 测试完成。', '[示例-A](run.log)', '[示例-A] [另一个标签] 结果。',
  '[示例-A] ', '[示例-A] 密码在下方。', '[示例-A] 链接 https://example.test', '[示例-A] 确认发送']) {
  assert.equal(readReceipt({ ...final, result }, null).result, undefined);
}

const transport: CallTransport = {
  identify: async () => 'agent-A', requestId: () => 'id',
  send: async () => ({ ok: true, task_id: 'task' }),
  recent: async () => [row], inspect: async () => ({ task: row, diagnostic: null }),
};
const issues: string[] = [];
const hooks = { issue: (key: string) => { issues.push(key); }, refresh: () => {}, receipt: () => {} };
let writes = 0;
const lost = new CallTasks(target, { ...transport, send: async () => { writes++; throw Error('lost'); } }, hooks);
assert.equal(await lost.submit('one'), 'uncertain');
assert.equal(await lost.submit('one'), 'busy', 'do not duplicate a request whose response was lost');
await lost.check();
assert.equal(lost.current?.id, 'task');
assert.equal(writes, 1);
lost.close();
const moved = new CallTasks(target, { ...transport, identify: async () => 'agent-B' }, hooks);
assert.equal(await moved.submit('no'), 'rejected');
assert.equal(issues.at(-1), 'changed');
moved.close();
let finish!: (s: string) => void;
const preflight = new CallTasks(target, { ...transport, identify: () => new Promise(resolve => { finish = resolve; }),
  send: async () => { throw Error('must not dispatch'); } }, hooks);
const flight = preflight.submit('no');
preflight.close();
finish('agent-A');
assert.equal(await flight, 'rejected');

let sent!: (response: { ok: true; task_id: string; voice_control_v1: boolean }) => void;
let polls = 0;
const slow = new CallTasks(target, { ...transport,
  send: () => new Promise(resolve => { sent = resolve; }),
  recent: async () => { polls++; return [{ ...row, status: 'replied' }]; },
  inspect: async () => ({ task: { ...row, status: 'replied', result: '完成。' }, diagnostic: null }),
}, hooks);
const late = slow.submit('review');
await Promise.resolve();
await slow.check();
assert.equal(polls, 0);
assert.equal(await slow.submit('review'), 'busy', 'do not duplicate a send waiting for its acknowledgement');
sent({ ok: true, task_id: 'task', voice_control_v1: true });
assert.equal(await late, 'sent');
await slow.check();
assert.equal(slow.current?.terminal, true);
assert.equal(slow.current?.result, '完成。');
assert.equal(slow.busy, false);
slow.close();

// trackDispatched attaches a realtime-dispatched task for live stage sync and terminal summary.
let dispatchedRefreshes = 0;
let dispatchedStage: 'thinking' | 'tool' | 'replied' = 'thinking';
const dispatchedReceipts: { status: string; speak: boolean; result?: string }[] = [];
const tracked = new CallTasks(target, {
  ...transport,
  inspect: async id => ({
    task: {
      ...row,
      task_id: id,
      meta_json: JSON.stringify({ client_request_id: 'rt-req-1' }),
      status: dispatchedStage === 'replied' ? 'replied' : 'delivered',
      consumed_at: '2026-12-21 10:00:00',
      stage: dispatchedStage === 'replied' ? undefined : dispatchedStage,
      result: dispatchedStage === 'replied' ? '[Alice] 2026-12-21 构建 0.2.761 正常。' : undefined,
    },
    diagnostic: null,
  }),
}, {
  issue: () => assert.fail('unexpected issue'),
  refresh: () => { dispatchedRefreshes++; },
  receipt: (rec, speak) => { dispatchedReceipts.push({ status: rec.status, speak, result: rec.result }); },
});
assert.equal(tracked.trackDispatched({
  task_id: 'rt-task-1', task: '检查构建', summary: '检查构建',
  alias: 'Alice', node_id: 'agent-A', status: 'delivered', idempotent_replay: false,
}, 'rt-req-1'), true);
assert.equal(dispatchedRefreshes, 1);
assert.equal(dispatchedReceipts[0].speak, false, 'do not speak receipt over realtime voice');
await tracked.check(false);
assert.equal(tracked.current?.status, t('call.stage.thinking'));
dispatchedStage = 'tool';
await tracked.check(false);
assert.equal(tracked.current?.status, t('call.stage.tool'));
dispatchedStage = 'replied';
await tracked.check(false);
assert.equal(tracked.current?.terminal, true);
assert.equal(tracked.current?.result, '2026-12-21 构建 0.2.761 正常。');
assert.equal(tracked.busy, false);
tracked.close();
console.log('PASS calls: dispatch once, reconcile a lost response, require a matching employee, check delayed replies');

// #6628: Grok Voice settings & call switching UI entry points are cleanly removed.
{
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const models = read('./HubVoiceModels.tsx');
  assert.ok(!models.includes('Grok Voice') && !models.includes('speech-grok-') && !models.includes('setupGrok') &&
    models.includes("const tabs: StandardSpeechChannel[] = ['asr', 'tts'];"),
    'HubVoiceModels.tsx only exposes ASR and TTS tabs with no Grok Voice entry');
  const settings = read('./SpeechSettings.tsx');
  assert.ok(!settings.includes('speech-grok-grant') && !settings.includes('Grok Voice'),
    'SpeechSettings.tsx does not render Grok Voice grant card');
  const providers = read('./HubProviderManagementScreen.tsx');
  assert.ok(!providers.includes('setupGrok') && !providers.includes("id: 'grok-voice'"),
    'HubProviderManagementScreen.tsx does not wire Grok Voice provider shortcut');
  const hook = read('./useAgentCall.ts');
  assert.ok(!hook.includes('liveRoute') && !hook.includes('connectGrokVoice') && !hook.includes('issueGrokVoice') && !hook.includes('chooseLive'),
    'useAgentCall.ts removes Grok Voice liveRoute and connection flow');
  const ui = read('./AgentCall.tsx');
  assert.ok(!ui.includes('call-grok') && !ui.includes('Grok Voice') && !ui.includes('chooseLive'),
    'AgentCall.tsx removes Grok Voice switcher and labels');
  console.log('PASS #6628: Grok Voice settings & call UI entry points cleanly removed');
}

// #6641: Calibrate pre-call and welcome send-mode copy across all 4 modes (zh + en, full + short layouts).
{
  assert.equal(callSendMode({ canSend: true, canRealtime: true, manual: false }), 'realtime');
  assert.equal(callSendMode({ canSend: true, canRealtime: false, manual: false }), 'auto');
  assert.equal(callSendMode({ canSend: true, canRealtime: undefined, manual: false }), 'auto');
  assert.equal(callSendMode({ canSend: true, canRealtime: true, manual: true }), 'manual');
  assert.equal(callSendMode({ canSend: true, canRealtime: false, manual: true }), 'manual');
  assert.equal(callSendMode({ canSend: false, canRealtime: true, manual: false }), 'legacy');
  assert.equal(callSendMode({ canSend: false, canRealtime: false, manual: true }), 'legacy');

  assert.equal(callAboutKey({ canSend: true, canRealtime: true, manual: false, compact: false }), 'call.aboutRealtime');
  assert.equal(callAboutKey({ canSend: true, canRealtime: true, manual: false, compact: true }), 'call.aboutRealtimeShort');
  assert.equal(callAboutKey({ canSend: true, canRealtime: false, manual: false, compact: false }), 'call.about');
  assert.equal(callAboutKey({ canSend: true, canRealtime: false, manual: false, compact: true }), 'call.aboutShort');
  assert.equal(callAboutKey({ canSend: true, canRealtime: true, manual: true, compact: false }), 'call.aboutManual');
  assert.equal(callAboutKey({ canSend: true, canRealtime: true, manual: true, compact: true }), 'call.aboutManualShort');
  assert.equal(callAboutKey({ canSend: false, canRealtime: true, manual: false, compact: false }), 'call.legacy');
  assert.equal(callAboutKey({ canSend: false, canRealtime: true, manual: false, compact: true }), 'call.legacy');

  assert.equal(callWelcomeKey({ canSend: true, canRealtime: true, manual: false }), 'call.welcomeRealtime');
  assert.equal(callWelcomeKey({ canSend: true, canRealtime: false, manual: false }), 'call.welcome');
  assert.equal(callWelcomeKey({ canSend: true, canRealtime: true, manual: true }), 'call.welcomeManual');
  assert.equal(callWelcomeKey({ canSend: true, canRealtime: false, manual: true }), 'call.welcomeManual');
  assert.equal(callWelcomeKey({ canSend: false, canRealtime: true, manual: false }), 'call.welcomeLegacy');

  for (const locale of ['zh', 'en'] as const) {
    setLanguagePreference(locale);
    const name = 'Alice';
    // 1) Realtime hands-free: explicitly sends immediately, NEVER mentions 1.5s delay/cancel.
    const rtFull = t(callAboutKey({ canSend: true, canRealtime: true, manual: false, compact: false }), { name });
    const rtShort = t(callAboutKey({ canSend: true, canRealtime: true, manual: false, compact: true }), { name });
    const rtWelcome = t(callWelcomeKey({ canSend: true, canRealtime: true, manual: false }));
    for (const copy of [rtFull, rtShort, rtWelcome]) {
      assert.doesNotMatch(copy, /1\.5/, `${locale} realtime copy must not claim a 1.5s wait: ${copy}`);
      assert.match(copy, /立即|即发|immediately/i, `${locale} realtime copy must state immediate send: ${copy}`);
    }
    assert.ok(rtFull.includes(name) && rtShort.includes(name));

    // 2) Standard non-realtime auto: preserves 1.5s pause + cancel explanation.
    const autoFull = t(callAboutKey({ canSend: true, canRealtime: false, manual: false, compact: false }), { name });
    const autoShort = t(callAboutKey({ canSend: true, canRealtime: false, manual: false, compact: true }), { name });
    const autoWelcome = t(callWelcomeKey({ canSend: true, canRealtime: false, manual: false }));
    for (const copy of [autoFull, autoShort, autoWelcome]) {
      assert.match(copy, /1\.5/, `${locale} standard auto copy must keep 1.5s explanation: ${copy}`);
      assert.match(copy, /取消|cancel/i, `${locale} standard auto copy must mention cancel: ${copy}`);
    }
    assert.ok(autoFull.includes(name) && autoShort.includes(name));

    // 3) Manual confirmation: explicitly requires tapping Send / confirmation, never mentions 1.5s.
    const manFull = t(callAboutKey({ canSend: true, canRealtime: true, manual: true, compact: false }), { name });
    const manShort = t(callAboutKey({ canSend: true, canRealtime: true, manual: true, compact: true }), { name });
    const manWelcome = t(callWelcomeKey({ canSend: true, canRealtime: true, manual: true }));
    for (const copy of [manFull, manShort, manWelcome]) {
      assert.doesNotMatch(copy, /1\.5/, `${locale} manual copy must not mention 1.5s: ${copy}`);
      assert.match(copy, /点击发送|确认|tap Send/i, `${locale} manual copy must state tap-to-send confirmation: ${copy}`);
    }
    assert.ok(manFull.includes(name) && manShort.includes(name));

    // 4) Legacy dictation-only & separate Grok route copy do not regress.
    const legacy = t(callAboutKey({ canSend: false, canRealtime: true, manual: false }), { name });
    const legacyWelcome = t(callWelcomeKey({ canSend: false, canRealtime: true, manual: false }));
    assert.match(legacy, /不支持通话派单|dictation only/i);
    assert.match(legacyWelcome, /仅听写|dictation only/i);
    assert.doesNotMatch(legacyWelcome, /1\.5/);
    assert.match(t('call.grokAbout', { name }), /Grok/);
    assert.ok(t('call.grokWelcome').length > 0);

    // Compact short-screen and phone live caption length guards (prevent overflow on 320px/375px/short windows).
    const maxShort = locale === 'zh' ? 32 : 68;
    for (const compactCopy of [rtShort, autoShort, manShort, rtWelcome, autoWelcome, manWelcome, legacyWelcome]) {
      assert.ok(compactCopy.length <= maxShort, `${locale} compact copy too long (${compactCopy.length} > ${maxShort}): ${compactCopy}`);
    }
  }
  setLanguagePreference('zh');

  // Wiring guard: AgentCall uses callAboutKey with c.speech?.canRealtime, useAgentCall exposes canRealtime.
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const ui = read('./AgentCall.tsx');
  const hook = read('./useAgentCall.ts');
  assert.ok(ui.includes('callAboutKey(') && ui.includes('canRealtime: c.speech?.canRealtime'),
    'AgentCall.tsx routes pre-call about text through callAboutKey with speech.canRealtime');
  assert.ok(hook.includes('canRealtime: ready.current.net.canRealtime?.() === true'),
    'useAgentCall.ts exposes live Hub voice_realtime_v1 capability on ready speech summary');
  console.log('PASS #6641: pre-call and welcome copy calibrated across realtime, auto 1.5s, manual and legacy modes');
}
