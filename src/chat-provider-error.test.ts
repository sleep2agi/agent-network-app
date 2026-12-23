// #6105 (parent #6097) — Unit tests for Chat Provider/Auth Error classifier & false-positive guards.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  classifyChatProviderError,
  detectChatItemProviderError,
  providerFailureParts,
} from './chat-provider-error';
import { setLanguagePreference, t } from './i18n';
import './i18n-chat';

let passed = 0;
let total = 0;
const ck = (name: string, ok: boolean, detail = '') => {
  total += 1;
  assert.ok(ok, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
  console.log(`PASS: ${name}`);
};

// ── 1. Positive classification on error surfaces (task_failed / banner / system_alert) ──
const positiveCases: Array<{ text: string; expected: string }> = [
  { text: 'Error: 401 invalid_api_key — Incorrect API key provided', expected: 'auth_invalid' },
  { text: 'authentication_error: invalid x-api-key', expected: 'auth_invalid' },
  { text: 'HTTP 401 Unauthorized from upstream provider', expected: 'auth_invalid' },
  { text: 'HTTP 403 Forbidden: API key not valid for this model', expected: 'auth_invalid' },
  { text: 'provider_key_missing: no usable credential configured', expected: 'key_missing' },
  { text: 'Missing API key for provider deepseek', expected: 'key_missing' },
  { text: '当前节点未配置 API Key，无法调用模型', expected: 'key_missing' },
  { text: 'insufficient_quota: You exceeded your current quota, please check your plan and billing details', expected: 'quota_exceeded' },
  { text: 'Your credit balance is too low to access the Anthropic API', expected: 'quota_exceeded' },
  { text: '模型服务商账户余额不足，请充值后重试', expected: 'quota_exceeded' },
  { text: 'rate_limit_exceeded: Rate limit reached for requests', expected: 'rate_limit' },
  { text: 'HTTP 429 Too Many Requests from api.openai.com', expected: 'rate_limit' },
  { text: 'hub_provider_disabled: shared provider is disabled', expected: 'provider_unavailable' },
  { text: 'endpoint_not_found: 404 Not Found on /v1/responses', expected: 'provider_unavailable' },
];

for (const c of positiveCases) {
  const res = classifyChatProviderError({ source: 'task_failed', text: c.text });
  ck(
    `task_failed classifies "${c.text.slice(0, 48)}" -> ${c.expected}`,
    res !== null && res.kind === c.expected,
    JSON.stringify(res),
  );
}

// Banners also trigger cleanly
ck(
  'banner surface classifies auth_fail / 401 cleanly',
  classifyChatProviderError({ source: 'banner', text: 'Failed to switch model: 401 authentication_error' })?.kind === 'auth_invalid',
);

// Runtime error envelope inside a reply (when status is not explicitly 'failed' on legacy Hub)
ck(
  'explicit short runtime error envelope in reply triggers diagnosis',
  classifyChatProviderError({ source: 'normal_reply', text: 'APIError: 401 invalid_api_key (Incorrect API key provided)' })?.kind === 'auth_invalid'
    && classifyChatProviderError({ source: 'normal_reply', text: '任务失败：insufficient_quota，请检查账户额度' })?.kind === 'quota_exceeded',
);

// ── 2. Strict FALSE-POSITIVE guards (MUST NEVER fire on normal conversation or code discussion!) ──
const falsePositiveTexts = [
  'When handling HTTP 401 invalid_api_key in Express middleware, return a JSON payload with authentication_error.',
  '我们刚才在 PR #1940 里把 invalid_api_key、insufficient_quota、rate_limit 和 provider_key_missing 全部补了单测。',
  'Here is the fix for rate_limit_exceeded:\n```ts\nif (err.code === "invalid_api_key") return 401;\n```',
  'Error: 401 invalid_api_key\n```json\n{"error": "insufficient_quota"}\n```',
  'The user asked why they got HTTP 429 Too Many Requests yesterday; it was just a temporary spike and is now resolved.',
  '好的，401 和 403 的单元测试已经通过，621/621 全绿。',
  '```python\nraise AuthenticationError("invalid_api_key")\n```',
  'Please check whether provider_key_missing is covered in the docs.',
];

for (const text of falsePositiveTexts) {
  const onNormalReply = classifyChatProviderError({ source: 'normal_reply', text });
  const onUserMsg = classifyChatProviderError({ source: 'user_message', text });
  ck(
    `false-positive guard ignores normal discussion/code: "${text.slice(0, 52).replace(/\n/g, ' ')}"`,
    onNormalReply === null && onUserMsg === null,
    JSON.stringify({ onNormalReply, onUserMsg }),
  );
}

// ── 3. detectChatItemProviderError inspects ChatItem rows safely ──
{
  const failedItem = {
    status: 'failed',
    content: '帮我总结一下今天的 PR',
    result: 'APIError: 401 invalid_api_key — Incorrect API key provided',
  };
  const normalReplyDiscussingCode = {
    status: 'replied',
    content: '怎么测试 invalid_api_key 和 insufficient_quota？',
    result: '你可以 mock 401 invalid_api_key 和 insufficient_quota，像这样：\n```ts\nexpect(code).toBe("invalid_api_key");\n```',
  };
  const proactiveSystemAlert = {
    _proactive: true,
    _severity: 'error',
    reply: 'provider_key_missing: 节点缺少可用的 OpenAI API Key',
  };
  const userOnlySentWithErrorText = {
    status: 'delivered',
    content: '我刚才看到 401 invalid_api_key 报错，帮我查一下',
  };

  ck('failed task row with auth error is detected', detectChatItemProviderError(failedItem)?.kind === 'auth_invalid');
  ck('normal reply discussing code/errors is NOT falsely detected', detectChatItemProviderError(normalReplyDiscussingCode) === null);
  ck('proactive system error alert is detected', detectChatItemProviderError(proactiveSystemAlert)?.kind === 'key_missing');
  ck('user-sent message mentioning 401 is NOT falsely detected', detectChatItemProviderError(userOnlySentWithErrorText) === null);
}

// Only hide the diagnostic. Preserve the rest even when a node returned a partial Markdown reply.
{
  const error = 'opencode 错误: 模型调用失败（provider.internal: personal-team-blocked:spending-limit: gRPC error: You have run out of credits or need a Grok subscription.）';
  const partial = '已写好前两段。\n\n```ts\nconst reason = "missing API key";\n```';
  const result = error + '\n\n失败前已产出的部分文本：\n' + partial;
  const parts = providerFailureParts(result);
  ck('OpenCode header is separated from Markdown without losing partial output', parts?.header === error && parts.partial === partial);
  for (const status of ['replied', 'failed']) {
    const diag = detectChatItemProviderError({ status, result });
    ck(`${status} uses the failure provider, never words from partial output`, diag?.titleKey === 'chat.providerError.grokQuota.title');
  }
  ck('only the partial mentions quota', !detectChatItemProviderError({ status: 'failed',
    result: 'opencode 错误: 模型调用失败（network timeout）\n\n失败前已产出的部分文本：\ninsufficient_quota' }));
  ck('anonymous quota errors retain generic title', detectChatItemProviderError({ status: 'failed', result: 'Error: insufficient_quota' })?.titleKey === 'chat.providerError.quota_exceeded.title');
  ck('never fold prose, multi-line explanations, code or quoted examples',
    [...falsePositiveTexts, '示例 ' + error, error + '\n后面是建议', 'APIError: ```invalid_api_key```', 'Error: ' + 'x'.repeat(610)]
      .every(text => providerFailureParts(text) === null));
  ck('plain error examples stay visible unless the task actually failed',
    providerFailureParts('APIError: invalid_api_key') === null
      && providerFailureParts('APIError: invalid_api_key', true)?.header === 'APIError: invalid_api_key');
  ck('a multi-line legacy runtime warning still offers help without hiding the text',
    classifyChatProviderError({ source: 'normal_reply', text: 'Error: HTTP 401\ninvalid_api_key' })?.kind === 'auth_invalid'
      && providerFailureParts('Error: HTTP 401\ninvalid_api_key', true) === null);
  ck('an exact runtime error sent by a human stays ordinary content', classifyChatProviderError({ source: 'user_message', text: error }) === null);
}

// ── 4. Bilingual zh/en i18n keys exist for every diagnosis kind + actions ──
{
  for (const key of [
    'chat.providerError.action',
    'chat.providerError.openGlobal',
    'chat.providerError.openNode',
    'chat.providerError.grokQuota.title',
    'chat.providerError.auth_invalid.title',
    'chat.providerError.auth_invalid.hint',
    'chat.providerError.key_missing.title',
    'chat.providerError.key_missing.hint',
    'chat.providerError.quota_exceeded.title',
    'chat.providerError.quota_exceeded.hint',
    'chat.providerError.rate_limit.title',
    'chat.providerError.rate_limit.hint',
    'chat.providerError.provider_unavailable.title',
    'chat.providerError.provider_unavailable.hint',
  ]) {
    setLanguagePreference('zh');
    const zh = t(key);
    setLanguagePreference('en');
    const en = t(key);
    ck(`i18n key ${key} has distinct zh and en copy`, zh !== key && en !== key && zh !== en);
  }
  setLanguagePreference('zh');
}

// ── 5. ChatScreen & App wiring guards ──
{
  const root = join(import.meta.dir, '..');
  const chatSrc = readFileSync(join(root, 'src/ChatScreen.tsx'), 'utf8');
  const notice = readFileSync(join(root, 'src/ChatProviderNotice.tsx'), 'utf8');
  const appSrc = readFileSync(join(root, 'App.tsx'), 'utf8');
  ck(
    'ChatScreen wires detectChatItemProviderError, classifyChatProviderError & jump actions, and App passes onOpenHubProviders',
    chatSrc.includes('detectChatItemProviderError')
      && chatSrc.includes('classifyChatProviderError')
      && chatSrc.includes('<ChatProviderNotice')
      && chatSrc.includes('onOpenProviders={showModelInfo ? onOpenHubProviders : undefined}')
      && notice.includes('chat-provider-error-action')
      && notice.includes('chat-provider-error-hub-link')
      && notice.includes('chat-provider-error-toggle')
      && appSrc.includes("onOpenHubProviders={() => setScreen({ name: 'hubProviders' })}"),
  );
}

console.log(`\n${passed}/${total} passed`);
if (passed !== total) process.exit(1);
