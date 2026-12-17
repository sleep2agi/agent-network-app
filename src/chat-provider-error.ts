// #6105 (parent #6097) — Pure classifier for Chat Provider / Auth / Quota error surfaces.
// Strictly gated on error surfaces (failed tasks, error banners, system error alerts, or explicit
// short runtime failure envelopes) so normal user or Agent code/PR discussions NEVER trigger false positives.
// Zero React Native imports.

export type ChatProviderErrorKind =
  | 'auth_invalid'
  | 'key_missing'
  | 'quota_exceeded'
  | 'rate_limit'
  | 'provider_unavailable';

export type ChatProviderErrorSource =
  | 'task_failed'
  | 'banner'
  | 'system_alert'
  | 'normal_reply'
  | 'user_message';

export interface ChatProviderErrorDiagnosis {
  kind: ChatProviderErrorKind;
  titleKey: string;
  hintKey: string;
}

const RUNTIME_ENVELOPE_PREFIX_RE = /^(?:\[(?:error|agent-node|provider|opencode|codex|claude)[^\]]*\]\s*|(?:api\s*error|apierror|authenticationerror|ratelimiterror|permissiondeniederror|provider\s*error|error|request\s+failed|llm\s+error|upstream\s+error|http\s*(?:401|403|429))\s*[:：\-—]|(?:任务失败|执行失败|调用失败|模型调用失败|鉴权失败|节点错误)\s*[:：\-—])/i;

const KEY_MISSING_RE = /\b(?:provider_key_missing|api_key_missing|missing_secret_keys|missing\s+api\s*key|no\s+api\s*key|api\s*key\s+(?:is\s+)?(?:required|missing|not\s+(?:set|configured)))\b|未配置\s*api\s*key|缺少(?:可用)?(?:密钥|api\s*key)/i;

const QUOTA_EXCEEDED_RE = /\b(?:insufficient_quota|quota[_\s]+exceeded|exceeded\s+your\s+current\s+quota|billing_hard_limit_reached|insufficient_balance|credit\s+balance\s+is\s+too\s+low|out\s+of\s+credits)\b|余额不足|额度(?:已)?用尽|配额不足/i;

const AUTH_INVALID_RE = /\b(?:invalid_api_key|incorrect\s+api\s*key|authentication_error|authentication\s+failed|invalid\s+x-api-key|api_key_invalid|api\s*key\s+(?:not\s+valid|invalid|expired|revoked)|auth_fail)\b|\b(?:http\s*401|status(?:\s+code)?\s*[:=]?\s*401|401\s+unauthorized)\b|(?:(?:http\s*403|status(?:\s+code)?\s*[:=]?\s*403|403\s+forbidden)[\s\S]{0,120}\b(?:api\s*key|auth|token|provider|credential|model|permission)\b)/i;

const RATE_LIMIT_RE = /\b(?:rate_limit_exceeded|rate_limit|too\s+many\s+requests|http\s*429|status(?:\s+code)?\s*[:=]?\s*429|429\s+too\s+many\s+requests)\b|触发限流|请求过于频繁/i;

const PROVIDER_UNAVAILABLE_RE = /\b(?:hub_provider_disabled|provider_disabled|endpoint_not_found|model_not_found|no\s+provider\s+configured|unsupported\s+provider)\b/i;

function matchKind(text: string): ChatProviderErrorKind | null {
  if (KEY_MISSING_RE.test(text)) return 'key_missing';
  if (QUOTA_EXCEEDED_RE.test(text)) return 'quota_exceeded';
  if (AUTH_INVALID_RE.test(text)) return 'auth_invalid';
  if (RATE_LIMIT_RE.test(text)) return 'rate_limit';
  if (PROVIDER_UNAVAILABLE_RE.test(text)) return 'provider_unavailable';
  return null;
}

// agent-node appends partial output to the OpenCode failure. Never diagnose that
// output as part of the error or hide it (it may itself contain code or links).
const PARTIAL_OUTPUT = /\r?\n\r?\n失败前已产出的部分文本[:：]\r?\n/;
const MODEL_FAILURE = /^(?:(?:opencode(?:-v2)?|grok)\s*错误[:：]\s*)?(?:模型)?调用失败[（(].+[）)]$/i;

export function providerFailureParts(text: string, failed = false) {
  // Do not scan whole transcripts for a marker after an already oversized header.
  const marker = PARTIAL_OUTPUT.exec(text.slice(0, 640));
  const header = text.slice(0, marker?.index).trim();
  if (header.length > 600 || /[\r\n]|```|~~~/.test(header)) return null;
  if (!MODEL_FAILURE.test(header) && !(failed && RUNTIME_ENVELOPE_PREFIX_RE.test(header))) return null;
  return { header, partial: marker ? text.slice(marker.index + marker[0].length) : '' };
}

/**
 * Classify a chat error text into a human-readable Provider diagnosis.
 * - Never matches `user_message`.
 * - For `normal_reply` (non-failed task replies), ONLY matches short runtime error envelopes
 *   with zero fenced code blocks so normal code/PR discussions are never falsely intercepted.
 */
export function classifyChatProviderError(input: {
  source: ChatProviderErrorSource;
  text?: string | null;
}): ChatProviderErrorDiagnosis | null {
  if (input.source === 'user_message') return null;
  const raw = typeof input.text === 'string' ? input.text.trim() : '';
  if (!raw) return null;

  const failure = providerFailureParts(raw);
  if (input.source === 'normal_reply' && !failure) {
    if (raw.length > 600 || raw.includes('```') || raw.includes('~~~')) return null;
    if (!RUNTIME_ENVELOPE_PREFIX_RE.test(raw)) return null;
  }

  const reason = failure?.header ?? raw;
  const kind = matchKind(reason);
  if (!kind) return null;
  return {
    kind,
    // A historical failure belongs to its original provider, even after a model switch.
    titleKey: kind === 'quota_exceeded' && /\bGrok subscription\b|https:\/\/grok\.com\//i.test(reason)
      ? 'chat.providerError.grokQuota.title' : `chat.providerError.${kind}.title`,
    hintKey: `chat.providerError.${kind}.hint`,
  };
}

export interface ChatItemErrorCandidate {
  status?: string | null;
  detail?: string | null;
  result?: string | null;
  reply?: string | null;
  _failed?: boolean;
  _proactive?: boolean;
  _severity?: string | null;
  _uploadError?: string | null;
}

/**
 * Inspect a single chat item row for a Provider/Auth error diagnosis.
 * Only inspects system/error surfaces (failed tasks, error-severity proactive alerts, or short
 * explicit runtime error envelopes inside agent replies) — never inspects user-authored `content`.
 */
export function detectChatItemProviderError(
  item: ChatItemErrorCandidate | null | undefined,
): ChatProviderErrorDiagnosis | null {
  if (!item) return null;
  const status = (item.status ?? '').trim().toLowerCase();
  const isFailedStatus = status === 'failed' || status === 'error';
  const isSystemError = item._severity === 'error';
  const replyText = (item.result ?? item.reply ?? '').trim();
  const detailText = (item.detail ?? '').trim();

  if (isFailedStatus || isSystemError || item._failed) {
    const reason = providerFailureParts(replyText, true)?.header ?? replyText;
    const combined = [reason, detailText, item._uploadError ?? ''].filter(Boolean).join('\n');
    return classifyChatProviderError({
      source: isSystemError ? 'system_alert' : 'task_failed',
      text: combined,
    });
  }

  if (replyText) {
    return classifyChatProviderError({
      source: 'normal_reply',
      text: replyText,
    });
  }

  return null;
}
