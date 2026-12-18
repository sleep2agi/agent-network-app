// #6242 — 空会话一键只读验证短任务 + 隐私安全转化漏斗与首回耗时单测（CRLF 兼容）。
// @ts-expect-error app tsconfig 不带 node 类型；运行时由 bun 提供。
import { readFileSync } from 'node:fs';
import {
  isValidFirstReplyMessage,
  READONLY_STARTER_PROMPT_EN,
  READONLY_STARTER_PROMPT_ZH,
  shouldShowFirstChatStarter,
  starterActions,
  starterTaskForLanguage,
} from './first-chat-starter';
import {
  __resetOnboardingFunnelForTest,
  getOnboardingFunnelEvents,
  getOnboardingFunnelSummary,
  hasPendingFirstReply,
  markFirstMessageSent,
  normalizeOnboardingOs,
  normalizeOnboardingRuntime,
  recordFirstReplyReceived,
  recordOnboardingFunnelEvent,
  recordOnboardingFunnelOnce,
} from './onboarding-funnel';

let passed = 0;
let total = 0;
const failures: string[] = [];
function ck(name: string, ok: boolean, detail?: string) {
  total++;
  if (ok) {
    passed++;
    console.log('✅', name);
  } else {
    failures.push(`${name}${detail ? ` (${detail})` : ''}`);
    console.error('❌', name, detail ?? '');
  }
}

const ALLOWED_EVENT_KEYS = new Set([
  'stage',
  'outcome',
  'os',
  'runtime',
  'atMs',
  'first_reply_ms',
  'source',
]);

// 1. 空会话展示条件 & 非空会话绝不重复打扰
{
  ck('hides starter while conversation history is still loading',
    !shouldShowFirstChatStarter({ loaded: false, messageCount: 0 }));
  ck('shows starter when conversation is loaded and empty',
    shouldShowFirstChatStarter({ loaded: true, messageCount: 0 }));
  ck('hides starter as soon as conversation has any message (non-empty non-intrusion)',
    !shouldShowFirstChatStarter({ loaded: true, messageCount: 1 })
    && !shouldShowFirstChatStarter({ loaded: true, messageCount: 12, onlyMe: false }));
  ck('hides starter when messages exist even if onlyMe filter is active',
    !shouldShowFirstChatStarter({ loaded: true, messageCount: 4, onlyMe: true }));
}

// 2. 只读验证短任务文案契约（不改文件、任意空目录可用）
{
  const zh = starterTaskForLanguage('zh', 'my-agent');
  const en = starterTaskForLanguage('en', 'my-agent');
  const fallback = starterTaskForLanguage('zh', '   ');

  ck('zh starter prompt explicitly declares read-only, no file edits, and empty-directory compatibility',
    zh.prompt === READONLY_STARTER_PROMPT_ZH
    && zh.prompt.includes('只读')
    && zh.prompt.includes('不要修改')
    && zh.prompt.includes('空目录')
    && zh.title.includes('my-agent'));

  ck('en starter prompt explicitly declares read-only, no file edits, and empty-directory compatibility',
    en.prompt === READONLY_STARTER_PROMPT_EN
    && /read-only/i.test(en.prompt)
    && /do not modify/i.test(en.prompt)
    && /empty/i.test(en.prompt)
    && en.title.includes('my-agent'));

  ck('blank alias falls back cleanly to Agent', fallback.title.includes('Agent'));
  ck('both languages have editable, distinct examples and no promised response time',
    [zh, en].every(s => s.examples.length === 2 && new Set(s.examples.map(e => e.id)).size === 2
      && s.examples.every(e => e.text.trim() && e.text !== s.prompt) && !s.subtitle.includes('10')));
  ck('only an available agent gets a direct check',
    ['idle', 'online'].every(status => starterActions(status, false).check)
    && ['', 'unknown', 'working', 'running', 'offline', 'down', 'error', 'failed'].every(status => !starterActions(status, false).check));
  ck('offline and busy hints still allow drafting',
    ['offline', 'down', 'error', 'failed'].every(status => starterActions(status, false).hint === 'offline' && starterActions(status, false).examples)
    && ['running', 'working'].every(status => starterActions(status, false).hint === 'busy' && starterActions(status, false).examples));
  ck('viewer has no write actions, identity lookup does not send', !starterActions('idle', false, 'viewer').examples
    && !starterActions('online', false, 'viewer').check && !starterActions('idle', false, 'pending').check);
  ck('typed, voice and attachment drafts hide all starter actions',
    ['idle', 'running', 'offline', ''].every(status => !starterActions(status, true).examples && !starterActions(status, true).check));
}

// 3. 首个有效回复判定（仅返回布尔值，排除未送达/失败/撤回/空白）
{
  ck('detects completed task result reply',
    isValidFirstReplyMessage({ status: 'completed', result: '目录为空，环境正常' }, 'bot-1'));
  ck('counts a Hub replied receipt only once it contains the actual answer',
    isValidFirstReplyMessage({ from_name: 'user', to_name: 'bot-1', status: 'replied', result: 'Ready' }, 'bot-1')
    && !isValidFirstReplyMessage({ from_name: 'user', to_name: 'bot-1', status: 'replied', result: '  ' }, 'bot-1'));
  ck('detects proactive agent reply',
    isValidFirstReplyMessage({ _proactive: true, from_name: 'bot-1', content: 'Ready' }, 'bot-1'));
  ck('detects separate agent-authored reply row',
    isValidFirstReplyMessage({ from_name: 'bot-1', content: 'Checked' }, 'bot-1'));
  ck('ignores pending, failed, recalled, cancelled, and empty rows',
    !isValidFirstReplyMessage({ _pending: true, content: 'user prompt' }, 'bot-1')
    && !isValidFirstReplyMessage({ _failed: true, result: 'err' }, 'bot-1')
    && !isValidFirstReplyMessage({ status: 'recalled', result: 'x' }, 'bot-1')
    && !isValidFirstReplyMessage({ status: 'failed', result: 'x' }, 'bot-1')
    && !isValidFirstReplyMessage({ recalled_at: '2026-12-14T00:00:00Z', result: 'x' }, 'bot-1')
    && !isValidFirstReplyMessage({ status: 'completed', result: '   ' }, 'bot-1'));
}

// 4. 转化漏斗完整阶段顺序、首回耗时计算、单次去重与 OS × Runtime 维度汇总
{
  __resetOnboardingFunnelForTest();

  recordOnboardingFunnelOnce('app_started', { stage: 'app_started', outcome: 'ok', os: 'win32', atMs: 1_000 });
  recordOnboardingFunnelOnce('app_started', { stage: 'app_started', outcome: 'ok', os: 'win32', atMs: 1_050 });
  recordOnboardingFunnelOnce('runtime_ready:d1:claude-agent-sdk', {
    stage: 'runtime_ready',
    outcome: 'ok',
    os: 'win32',
    runtime: 'claude-agent-sdk',
    atMs: 2_000,
  });
  recordOnboardingFunnelEvent({
    stage: 'node_created',
    outcome: 'ok',
    os: 'win32',
    runtime: 'claude-agent-sdk',
    atMs: 5_000,
  });

  const convKey = 'opaque-conv-win-1';
  const started1 = markFirstMessageSent(convKey, {
    os: 'win32',
    runtime: 'claude-agent-sdk',
    source: 'starter_cta',
    nowMs: 10_000,
  });
  const startedDup = markFirstMessageSent(convKey, {
    os: 'win32',
    runtime: 'claude-agent-sdk',
    source: 'starter_cta',
    nowMs: 11_000,
  });
  ck('markFirstMessageSent records once per conversation and tracks pending state',
    started1 === true && startedDup === false && hasPendingFirstReply(convKey) === true);

  const firstReply = recordFirstReplyReceived(convKey, {
    os: 'win32',
    runtime: 'claude-agent-sdk',
    outcome: 'ok',
    nowMs: 16_420,
  });
  const dupReply = recordFirstReplyReceived(convKey, {
    os: 'win32',
    runtime: 'claude-agent-sdk',
    outcome: 'ok',
    nowMs: 20_000,
  });
  ck('records first_reply_received once with exact first_reply_ms and clears pending state',
    firstReply !== null
    && firstReply.stage === 'first_reply_received'
    && firstReply.outcome === 'ok'
    && firstReply.os === 'windows'
    && firstReply.runtime === 'claude-agent-sdk'
    && firstReply.first_reply_ms === 6_420
    && firstReply.source === 'starter_cta'
    && dupReply === null
    && hasPendingFirstReply(convKey) === false);

  // Second conversation on same bucket to verify median latency + clock skew clamp
  markFirstMessageSent('opaque-conv-win-2', {
    os: 'windows',
    runtime: 'claude-agent-sdk',
    source: 'manual',
    nowMs: 30_000,
  });
  const secondReply = recordFirstReplyReceived('opaque-conv-win-2', {
    os: 'windows',
    runtime: 'claude-agent-sdk',
    outcome: 'ok',
    nowMs: 34_000,
  });
  markFirstMessageSent('opaque-conv-mac-1', {
    os: 'darwin',
    runtime: 'codex-app-server',
    source: 'starter_cta',
    nowMs: 50_000,
  });
  const skewedReply = recordFirstReplyReceived('opaque-conv-mac-1', {
    os: 'darwin',
    runtime: 'codex-app-server',
    outcome: 'ok',
    nowMs: 49_500, // negative clock skew clamps to 0
  });
  ck('clamps negative clock skew latency to 0ms',
    secondReply?.first_reply_ms === 4_000 && skewedReply?.first_reply_ms === 0);

  const all = getOnboardingFunnelEvents();
  const stages = all.map(e => e.stage);
  ck('preserves exact funnel stage order without duplicate app_started',
    stages[0] === 'app_started'
    && stages[1] === 'runtime_ready'
    && stages[2] === 'node_created'
    && stages[3] === 'starter_task_sent'
    && stages[4] === 'first_reply_received'
    && all.filter(e => e.stage === 'app_started').length === 1);

  const summary = getOnboardingFunnelSummary();
  const winSdk = summary.find(b => b.os === 'windows' && b.runtime === 'claude-agent-sdk');
  const macCodex = summary.find(b => b.os === 'macos' && b.runtime === 'codex-app-server');
  ck('summarizes by os × runtime with accurate counts and median first_reply_ms',
    !!winSdk
    && winSdk.counts.runtime_ready === 1
    && winSdk.counts.node_created === 1
    && winSdk.counts.starter_task_sent === 1
    && winSdk.counts.first_reply_received === 2
    && winSdk.latestFirstReplyMs === 4_000
    && winSdk.medianFirstReplyMs === 5_210
    && !!macCodex
    && macCodex.counts.first_reply_received === 1
    && macCodex.medianFirstReplyMs === 0);
}

// 5. 严格隐私门禁断言：绝不记录任何消息正文、提示词、文件路径、密钥或 PII
{
  __resetOnboardingFunnelForTest();

  let persistedRaw = '';
  const origLocalStorage = (globalThis as any).localStorage;
  (globalThis as any).localStorage = {
    getItem: () => persistedRaw || null,
    setItem: (_k: string, v: string) => { persistedRaw = v; },
    removeItem: () => { persistedRaw = ''; },
  };

  try {
    const forbiddenSecrets = [
      'TOP_SECRET_USER_PROMPT',
      'PRIVATE_AGENT_REPLY_TEXT',
      '/Users/alice/.ssh/id_rsa',
      'C:\\Users\\bob\\Desktop\\secret.env',
      'sk-ant-api03-very-secret-key',
      'ghp_999999999999',
      'alice@corp.example.com',
      'hub.private.internal',
      'my-secret-node-alias',
    ];

    // Intentionally pass extra forbidden fields via `as any` AND secret-laden conversation key & raw strings
    recordOnboardingFunnelEvent({
      stage: 'node_created',
      outcome: 'ok',
      os: 'Mozilla/5.0 (Windows NT 10.0) C:\\Users\\bob\\Desktop\\secret.env',
      runtime: 'TOP_SECRET_USER_PROMPT',
      content: 'TOP_SECRET_USER_PROMPT',
      prompt: 'TOP_SECRET_USER_PROMPT',
      reply: 'PRIVATE_AGENT_REPLY_TEXT',
      path: '/Users/alice/.ssh/id_rsa',
      workdir: 'C:\\Users\\bob\\Desktop\\secret.env',
      token: 'sk-ant-api03-very-secret-key',
      apiKey: 'ghp_999999999999',
      email: 'alice@corp.example.com',
      alias: 'my-secret-node-alias',
    } as any);

    const sensitiveConvKey = 'https://hub.private.internal|sk-ant-api03-very-secret-key|my-secret-node-alias';
    markFirstMessageSent(sensitiveConvKey, {
      os: 'macos',
      runtime: 'claude-agent-sdk',
      source: 'starter_cta',
      nowMs: 100_000,
    });
    recordFirstReplyReceived(sensitiveConvKey, {
      os: 'macos',
      runtime: 'claude-agent-sdk',
      outcome: 'ok',
      nowMs: 103_250,
    });

    const recorded = getOnboardingFunnelEvents();
    const allKeysAllowed = recorded.every(ev =>
      Object.keys(ev).every(k => ALLOWED_EVENT_KEYS.has(k)),
    );
    const serialized = JSON.stringify(recorded) + JSON.stringify(getOnboardingFunnelSummary()) + persistedRaw;
    const leaked = forbiddenSecrets.filter(s => serialized.includes(s));

    ck('every recorded event contains strictly allowlisted keys only', allKeysAllowed && recorded.length === 3);
    ck('arbitrary runtime & OS strings normalize strictly to closed enums',
      normalizeOnboardingRuntime('TOP_SECRET_USER_PROMPT') === 'unknown'
      && normalizeOnboardingOs('Mozilla/5.0 (Windows NT 10.0) C:\\Users\\bob\\Desktop\\secret.env') === 'windows'
      && recorded[0].runtime === 'unknown'
      && recorded[0].os === 'windows');
    ck('zero message text, prompt, reply, file path, secret, or PII ever leaks into events, summary, or storage',
      leaked.length === 0, leaked.join(', '));
  } finally {
    (globalThis as any).localStorage = origLocalStorage;
  }
}

// 6. 存储异常静默降级（绝不抛出异常或阻塞主链路）
{
  __resetOnboardingFunnelForTest();
  const origLocalStorage = (globalThis as any).localStorage;
  (globalThis as any).localStorage = {
    getItem: () => { throw new Error('SecurityError: storage denied'); },
    setItem: () => { throw new Error('QuotaExceededError'); },
    removeItem: () => { throw new Error('SecurityError'); },
  };
  let threw = false;
  let ev = null;
  try {
    ev = recordOnboardingFunnelEvent({ stage: 'app_started', outcome: 'ok', os: 'linux', atMs: 42 });
  } catch {
    threw = true;
  } finally {
    (globalThis as any).localStorage = origLocalStorage;
  }
  ck('silently degrades when localStorage throws and still keeps in-memory record',
    !threw && ev !== null && ev.os === 'linux');
}

// 7. 源码接线校验（CRLF 兼容）
{
  const appSrc = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  const wizardSrc = readFileSync(new URL('./CreateNodeWizardScreen.tsx', import.meta.url), 'utf8');
  const chatSrc = readFileSync(new URL('./ChatScreen.tsx', import.meta.url), 'utf8');
  const starterUiSrc = readFileSync(new URL('./ChatStarterEmptyState.tsx', import.meta.url), 'utf8');

  ck('App.tsx records app_started and local runtime_ready',
    appSrc.includes("stage: 'app_started'") && appSrc.includes("stage: 'runtime_ready'"));
  ck('CreateNodeWizardScreen.tsx records runtime_ready and node_created outcomes',
    wizardSrc.includes("stage: 'runtime_ready'") && wizardSrc.includes("stage: 'node_created'"));
  ck('ChatScreen.tsx renders ChatStarterEmptyState for empty conversations and tracks first_reply_received',
    chatSrc.includes('shouldShowFirstChatStarter({ loaded, messageCount: messages.length, onlyMe })')
    && chatSrc.includes('<ChatStarterEmptyState alias={alias} status={sessionStatus} composing={starterComposing}')
    && chatSrc.includes('onExample={fillStarterExample} onSendStarter={handleSendStarterTask}')
    && chatSrc.includes("source: 'starter_cta'")
    && chatSrc.includes('recordFirstReplyReceived(conversationKeyFor'));
  ck('ChatStarterEmptyState.tsx exposes stable testID and accessible one-tap CTA',
    starterUiSrc.includes('testID="chat-starter-empty"')
    && starterUiSrc.includes('testID="chat-starter-readonly-send"')
    && starterUiSrc.includes('starterTaskForLanguage(language, alias)'));
}

console.log(`\nonboarding funnel & first chat starter: ${passed}/${total} passed`);
if (failures.length > 0) {
  console.error('Failed checks:', failures.join('; '));
  process.exit(1);
}
