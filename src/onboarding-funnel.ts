// #6242 — 客户端轻量化新手转化漏斗与首回耗时记录（纯逻辑，零 react-native 依赖）。
//
// 严格隐私红线：
//   - 仅记录闭合白名单字段：stage / outcome / os / runtime / atMs / first_reply_ms? / source?；
//   - 严禁记录任何消息正文、用户提示词、文件路径、节点别名、主机名、密钥、Token 或 PII；
//   - 任何写入/序列化/读取异常静默降级，绝不阻塞主聊天发送或应用生命周期。

export type OnboardingFunnelStage =
  | 'app_started'
  | 'runtime_ready'
  | 'node_created'
  | 'starter_task_sent'
  | 'first_reply_received';

export type OnboardingFunnelOutcome =
  | 'ok'
  | 'failed'
  | 'skipped'
  | 'timeout'
  | 'offline';

export type OnboardingOs =
  | 'windows'
  | 'macos'
  | 'linux'
  | 'ios'
  | 'android'
  | 'harmony'
  | 'web'
  | 'unknown';

export type OnboardingRuntime =
  | 'claude-agent-sdk'
  | 'claude-code-cli'
  | 'codex-app-server'
  | 'codex-sdk'
  | 'opencode-cli'
  | 'grok-build-acp'
  | 'grok-build-cli'
  | 'antigravity-acp'
  | 'pi-cli'
  | 'unknown';

export type FirstChatSendSource = 'starter_cta' | 'manual';

export interface OnboardingFunnelEvent {
  readonly stage: OnboardingFunnelStage;
  readonly outcome: OnboardingFunnelOutcome;
  readonly os: OnboardingOs;
  readonly runtime: OnboardingRuntime;
  readonly atMs: number;
  readonly first_reply_ms?: number;
  readonly source?: FirstChatSendSource;
}

export interface OnboardingFunnelBucketSummary {
  os: OnboardingOs;
  runtime: OnboardingRuntime;
  counts: Record<OnboardingFunnelStage, number>;
  firstReplyCount: number;
  latestFirstReplyMs: number | null;
  medianFirstReplyMs: number | null;
}

const VALID_STAGES: ReadonlySet<string> = new Set<OnboardingFunnelStage>([
  'app_started',
  'runtime_ready',
  'node_created',
  'starter_task_sent',
  'first_reply_received',
]);

const VALID_OUTCOMES: ReadonlySet<string> = new Set<OnboardingFunnelOutcome>([
  'ok',
  'failed',
  'skipped',
  'timeout',
  'offline',
]);

const VALID_RUNTIMES: ReadonlySet<string> = new Set<OnboardingRuntime>([
  'claude-agent-sdk',
  'claude-code-cli',
  'codex-app-server',
  'codex-sdk',
  'opencode-cli',
  'grok-build-acp',
  'grok-build-cli',
  'antigravity-acp',
  'pi-cli',
  'unknown',
]);

const VALID_SOURCES: ReadonlySet<string> = new Set<FirstChatSendSource>([
  'starter_cta',
  'manual',
]);

const STORAGE_KEY = 'anet_onboarding_funnel_v1';
const MAX_EVENTS = 100;
const MAX_PENDING_CONVERSATIONS = 64;
const MAX_FIRST_REPLY_MS = 24 * 60 * 60 * 1000;

interface PendingFirstSend {
  sentAtMs: number;
  os: OnboardingOs;
  runtime: OnboardingRuntime;
  source: FirstChatSendSource;
}

let events: OnboardingFunnelEvent[] = [];
let hydrated = false;
const pendingFirstSends = new Map<string, PendingFirstSend>();
const completedFirstReplies = new Set<string>();
const onceKeys = new Set<string>();
const listeners = new Set<() => void>();

/** 将任意平台标识归一化为闭合 OS 枚举；绝不透传原始 UA、版本号或路径。 */
export function normalizeOnboardingOs(raw: unknown): OnboardingOs {
  if (typeof raw !== 'string') return 'unknown';
  const v = raw.trim().toLowerCase();
  if (!v) return 'unknown';
  if (v === 'win32' || v === 'windows' || v.includes('windows') || v.includes('win64') || v.includes('win32')) return 'windows';
  if (v === 'darwin' || v === 'macos' || v === 'mac' || v.includes('mac os') || v.includes('macintosh') || v.includes('darwin')) return 'macos';
  if (v === 'ios' || v.includes('iphone') || v.includes('ipad')) return 'ios';
  if (v === 'android' || v.includes('android')) return 'android';
  if (v === 'harmony' || v === 'harmonyos' || v.includes('harmony') || v.includes('openharmony')) return 'harmony';
  if (v === 'linux' || v.includes('linux')) return 'linux';
  if (v === 'web') return 'web';
  return 'unknown';
}

/** 从显式平台提示或浏览器 UA 推断闭合 OS 枚举，异常时安全返回 unknown。 */
export function detectClientOs(platformHint?: string | null): OnboardingOs {
  const fromHint = normalizeOnboardingOs(platformHint);
  if (fromHint !== 'unknown' && fromHint !== 'web') return fromHint;
  try {
    const nav = (globalThis as { navigator?: { userAgent?: string; platform?: string } }).navigator;
    if (nav) {
      const uaOs = normalizeOnboardingOs(nav.userAgent);
      if (uaOs !== 'unknown') return uaOs;
      const platOs = normalizeOnboardingOs(nav.platform);
      if (platOs !== 'unknown') return platOs;
    }
  } catch { /* ignore */ }
  return fromHint;
}

/** 将运行时标识收敛到已知白名单枚举；绝不写入任意字符串、提示词或敏感值。 */
export function normalizeOnboardingRuntime(raw: unknown): OnboardingRuntime {
  if (typeof raw !== 'string') return 'unknown';
  const v = raw.trim().toLowerCase();
  if (VALID_RUNTIMES.has(v)) return v as OnboardingRuntime;
  return 'unknown';
}

function sanitizeEvent(input: {
  stage?: unknown;
  outcome?: unknown;
  os?: unknown;
  runtime?: unknown;
  atMs?: unknown;
  first_reply_ms?: unknown;
  source?: unknown;
}): OnboardingFunnelEvent | null {
  if (typeof input.stage !== 'string' || !VALID_STAGES.has(input.stage)) return null;
  const stage = input.stage as OnboardingFunnelStage;
  const outcome: OnboardingFunnelOutcome =
    typeof input.outcome === 'string' && VALID_OUTCOMES.has(input.outcome)
      ? (input.outcome as OnboardingFunnelOutcome)
      : 'ok';
  const os = normalizeOnboardingOs(input.os);
  const runtime = normalizeOnboardingRuntime(input.runtime);
  const atMs = typeof input.atMs === 'number' && Number.isFinite(input.atMs) && input.atMs >= 0
    ? Math.round(input.atMs)
    : Date.now();
  const rawLatency = input.first_reply_ms;
  const first_reply_ms =
    typeof rawLatency === 'number' && Number.isFinite(rawLatency) && rawLatency >= 0
      ? Math.min(MAX_FIRST_REPLY_MS, Math.round(rawLatency))
      : undefined;
  const source: FirstChatSendSource | undefined =
    typeof input.source === 'string' && VALID_SOURCES.has(input.source)
      ? (input.source as FirstChatSendSource)
      : undefined;

  // 严格闭合对象投影：即使调用方传入额外字段（如 content/path/secret），此处也绝不保留。
  const event: OnboardingFunnelEvent = {
    stage,
    outcome,
    os,
    runtime,
    atMs,
    ...(first_reply_ms !== undefined ? { first_reply_ms } : {}),
    ...(source !== undefined ? { source } : {}),
  };
  return event;
}

function safeStorage(): { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void } | null {
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    if (ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function') {
      return ls;
    }
  } catch { /* ignore */ }
  return null;
}

function ensureHydrated(): void {
  if (hydrated) return;
  hydrated = true;
  try {
    const ls = safeStorage();
    if (!ls) return;
    const raw = ls.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    const restored: OnboardingFunnelEvent[] = [];
    for (const row of parsed) {
      if (!row || typeof row !== 'object') continue;
      const clean = sanitizeEvent(row as Record<string, unknown>);
      if (clean) restored.push(clean);
    }
    if (restored.length > 0) {
      events = restored.slice(-MAX_EVENTS);
    }
  } catch { /* 静默降级 */ }
}

function persistQuietly(): void {
  try {
    const ls = safeStorage();
    if (!ls) return;
    ls.setItem(STORAGE_KEY, JSON.stringify(events));
  } catch { /* 静默降级：配额满或隐私模式绝不影响主链路 */ }
}

function emit(): void {
  for (const l of listeners) {
    try { l(); } catch { /* 监控回调异常不得影响主流程 */ }
  }
}

/** 记录一条严格脱敏的转化漏斗事件。 */
export function recordOnboardingFunnelEvent(input: {
  stage: OnboardingFunnelStage;
  outcome?: OnboardingFunnelOutcome;
  os?: string | null;
  runtime?: string | null;
  atMs?: number;
  first_reply_ms?: number;
  source?: FirstChatSendSource;
}): OnboardingFunnelEvent | null {
  try {
    ensureHydrated();
    const clean = sanitizeEvent(input);
    if (!clean) return null;
    events = [...events, clean].slice(-MAX_EVENTS);
    persistQuietly();
    emit();
    return clean;
  } catch {
    return null;
  }
}

/** 单次去重记录（例如本次会话内 app_started 或同 os×runtime 的 runtime_ready 只记一次）。 */
export function recordOnboardingFunnelOnce(
  dedupeKey: string,
  input: Parameters<typeof recordOnboardingFunnelEvent>[0],
): OnboardingFunnelEvent | null {
  try {
    if (onceKeys.has(dedupeKey)) return null;
    onceKeys.add(dedupeKey);
    return recordOnboardingFunnelEvent(input);
  } catch {
    return null;
  }
}

/**
 * 标记某会话的首条消息已发出（仅在内存暂存发送时间戳，不落盘、不把会话键写入事件）。
 * 同一会话重复调用幂等，不覆盖首次发送时刻。
 */
export function markFirstMessageSent(
  conversationKey: string,
  opts: {
    os?: string | null;
    runtime?: string | null;
    source: FirstChatSendSource;
    nowMs?: number;
  },
): boolean {
  try {
    if (!conversationKey) return false;
    if (completedFirstReplies.has(conversationKey) || pendingFirstSends.has(conversationKey)) {
      return false;
    }
    const os = normalizeOnboardingOs(opts.os);
    const runtime = normalizeOnboardingRuntime(opts.runtime);
    const sentAtMs = typeof opts.nowMs === 'number' && Number.isFinite(opts.nowMs) ? Math.round(opts.nowMs) : Date.now();
    if (pendingFirstSends.size >= MAX_PENDING_CONVERSATIONS) {
      const oldest = pendingFirstSends.keys().next().value;
      if (oldest !== undefined) pendingFirstSends.delete(oldest);
    }
    pendingFirstSends.set(conversationKey, { sentAtMs, os, runtime, source: opts.source });
    if (opts.source === 'starter_cta') {
      recordOnboardingFunnelEvent({
        stage: 'starter_task_sent',
        outcome: 'ok',
        os,
        runtime,
        atMs: sentAtMs,
        source: 'starter_cta',
      });
    }
    return true;
  } catch {
    return false;
  }
}

export function hasPendingFirstReply(conversationKey: string): boolean {
  try {
    return !!conversationKey && pendingFirstSends.has(conversationKey);
  } catch {
    return false;
  }
}

/**
 * 收到该会话的首个有效回复时记录 `first_reply_received` 与 `first_reply_ms`。
 * 每会话严格只记录一次；绝不接收或存储任何回复文本。
 */
export function recordFirstReplyReceived(
  conversationKey: string,
  opts?: {
    os?: string | null;
    runtime?: string | null;
    outcome?: OnboardingFunnelOutcome;
    nowMs?: number;
  },
): OnboardingFunnelEvent | null {
  try {
    if (!conversationKey || completedFirstReplies.has(conversationKey)) return null;
    const pending = pendingFirstSends.get(conversationKey);
    if (!pending) return null;
    pendingFirstSends.delete(conversationKey);
    completedFirstReplies.add(conversationKey);

    const nowMs = typeof opts?.nowMs === 'number' && Number.isFinite(opts.nowMs) ? Math.round(opts.nowMs) : Date.now();
    const first_reply_ms = Math.max(0, Math.min(MAX_FIRST_REPLY_MS, nowMs - pending.sentAtMs));
    const os = normalizeOnboardingOs(opts?.os) !== 'unknown' ? normalizeOnboardingOs(opts?.os) : pending.os;
    const runtime = normalizeOnboardingRuntime(opts?.runtime) !== 'unknown'
      ? normalizeOnboardingRuntime(opts?.runtime)
      : pending.runtime;

    return recordOnboardingFunnelEvent({
      stage: 'first_reply_received',
      outcome: opts?.outcome ?? 'ok',
      os,
      runtime,
      atMs: nowMs,
      first_reply_ms,
      source: pending.source,
    });
  } catch {
    return null;
  }
}

export function getOnboardingFunnelEvents(): readonly OnboardingFunnelEvent[] {
  try {
    ensureHydrated();
    return events.slice();
  } catch {
    return [];
  }
}

function medianOf(nums: number[]): number | null {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/** 按 os × runtime 维度汇总各阶段计数与首回耗时中位数。 */
export function getOnboardingFunnelSummary(): OnboardingFunnelBucketSummary[] {
  try {
    ensureHydrated();
    const buckets = new Map<string, {
      os: OnboardingOs;
      runtime: OnboardingRuntime;
      counts: Record<OnboardingFunnelStage, number>;
      latencies: number[];
    }>();

    for (const ev of events) {
      const key = `${ev.os}|${ev.runtime}`;
      let b = buckets.get(key);
      if (!b) {
        b = {
          os: ev.os,
          runtime: ev.runtime,
          counts: {
            app_started: 0,
            runtime_ready: 0,
            node_created: 0,
            starter_task_sent: 0,
            first_reply_received: 0,
          },
          latencies: [],
        };
        buckets.set(key, b);
      }
      b.counts[ev.stage] += 1;
      if (ev.stage === 'first_reply_received' && typeof ev.first_reply_ms === 'number') {
        b.latencies.push(ev.first_reply_ms);
      }
    }

    return [...buckets.values()].map(b => ({
      os: b.os,
      runtime: b.runtime,
      counts: b.counts,
      firstReplyCount: b.latencies.length,
      latestFirstReplyMs: b.latencies.length > 0 ? b.latencies[b.latencies.length - 1] : null,
      medianFirstReplyMs: medianOf(b.latencies),
    }));
  } catch {
    return [];
  }
}

export function subscribeOnboardingFunnel(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Test-only reset. */
export function __resetOnboardingFunnelForTest(): void {
  events = [];
  hydrated = false;
  pendingFirstSends.clear();
  completedFirstReplies.clear();
  onceKeys.clear();
  try {
    safeStorage()?.removeItem(STORAGE_KEY);
  } catch { /* ignore */ }
}
