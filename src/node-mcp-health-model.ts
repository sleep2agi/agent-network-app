import type {
  HubNode,
  NodeConfigRead,
  NodeMcpHealthSnapshot,
  NodeMcpServerHealth,
  NodeMcpServerStatus,
  Session,
} from './api';

export type NodeConfigLoadState = 'idle' | 'loading' | 'loaded' | 'unavailable' | 'error';

export type NodeMcpOverallStatus = NodeMcpServerStatus | 'unreported';

export interface NodeMcpServerRow {
  name: string;
  transport: 'http' | 'stdio' | 'unknown';
  status: NodeMcpServerStatus;
  connected: boolean | null;
  toolCount: number | null;
  hasSendTask: boolean | null;
  reasonCode: string | null;
  reasonKey: string | null;
  error: string | null;
  isCommhub: boolean;
}

export interface NodeMcpRuntimeFlagItem {
  key: string;
  valueLabel: string;
  sensitive: boolean;
}

export interface NodeMcpPanelView {
  mcp: {
    status: NodeMcpOverallStatus;
    isAlert: boolean;
    checkedAt: string | null;
    phase: 'session_init' | 'session_reuse' | null;
    reusedWarm: boolean | null;
    sessionIdPrefix: string | null;
    servers: NodeMcpServerRow[];
    totalTools: number | null;
    alertReasonCode: string | null;
    alertReasonKey: string | null;
    alertError: string | null;
  };
  channels: {
    state: 'reported' | 'empty' | 'unknown';
    items: string[];
  };
  permissionMode: {
    raw: 'normal' | 'readonly' | 'restricted' | null;
    isRestricted: boolean;
  };
  peerAllowlist: {
    mode: 'unrestricted' | 'restricted' | 'unknown';
    peers: string[];
  };
  uploadAllowlist: {
    state: 'loading' | 'unavailable' | 'configured' | 'default_only';
    entries: string[];
  };
  flags: {
    state: 'loading' | 'unavailable' | 'reported';
    items: NodeMcpRuntimeFlagItem[];
  };
  configRevision: number | null;
}

const KNOWN_MCP_STATUSES = new Set<NodeMcpServerStatus>(['healthy', 'degraded', 'missing', 'unknown']);

const KNOWN_REASON_KEYS: Readonly<Record<string, string>> = {
  commhub_mcp_not_configured: 'nodeMcp.reason.commhub_mcp_not_configured',
  acp_http_mcp_unsupported: 'nodeMcp.reason.acp_http_mcp_unsupported',
  session_missing_commhub_mcp: 'nodeMcp.reason.session_missing_commhub_mcp',
  session_commhub_mcp_error: 'nodeMcp.reason.session_commhub_mcp_error',
  acp_stderr_mcp_error: 'nodeMcp.reason.acp_stderr_mcp_error',
  commhub_mcp_unreachable: 'nodeMcp.reason.commhub_mcp_unreachable',
  commhub_mcp_http_error: 'nodeMcp.reason.commhub_mcp_http_error',
  commhub_mcp_rpc_error: 'nodeMcp.reason.commhub_mcp_rpc_error',
  commhub_mcp_timeout: 'nodeMcp.reason.commhub_mcp_timeout',
  commhub_mcp_missing_send_task: 'nodeMcp.reason.commhub_mcp_missing_send_task',
  warm_session_unhealthy_mcp: 'nodeMcp.reason.warm_session_unhealthy_mcp',
};

const UPLOAD_ALLOWLIST_KEYS = new Set(['uploadAllowlist', 'upload_allowlist', 'uploadRoots', 'upload_roots']);

const PRIORITY_FLAG_ORDER: readonly string[] = [
  'permissionMode',
  'dangerouslySkipPermissions',
  'approvalPolicy',
  'sandboxMode',
  'copresenceFullAccess',
  'codexCopresenceFullAccess',
  'timeout',
  'grokAcpTimeoutMs',
  'maxTurns',
  'budget',
  'maxBudget',
  'modelReasoningEffort',
  'skipGitRepoCheck',
];

const SECURITY_SENSITIVE_FLAGS = new Set([
  'dangerouslySkipPermissions',
  'copresenceFullAccess',
  'codexCopresenceFullAccess',
  'approvalPolicy',
  'sandboxMode',
]);

const SECRET_FLAG_KEY_RE = /(?:token|secret|password|passwd|api[_-]?key|auth|cookie|credential|private[_-]?key)/i;

const asRecord = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

export function sanitizeMcpErrorText(raw: unknown, maxLen = 160): string {
  const text = typeof raw === 'string' ? raw : raw == null ? '' : String(raw);
  const cleaned = text
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:ntok|utok|atok|ctok|dtok|ghp|gho|ghu|ghs|github_pat|xai|sk)_[A-Za-z0-9_-]{4,}\b/gi, '[REDACTED_TOKEN]')
    .replace(/\b(token|secret|password|passwd|api[_-]?key|authorization|cookie)\s*[:=]\s*([^\s,;]+)/gi, '$1=[REDACTED]')
    .replace(/\bhttps?:\/\/[^\s"'<>]+/gi, '[REDACTED_URL]')
    .replace(/(?:[A-Za-z]:\\|\/(?:home|Users|private|var|tmp|etc|opt)\/)[^\s"'<>:,)]+/g, '[REDACTED_PATH]')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 3)}...` : cleaned;
}

function normalizeServerStatus(raw: unknown): NodeMcpServerStatus {
  if (typeof raw === 'string' && KNOWN_MCP_STATUSES.has(raw as NodeMcpServerStatus)) {
    return raw as NodeMcpServerStatus;
  }
  return 'unknown';
}

function normalizeTransport(raw: unknown): 'http' | 'stdio' | 'unknown' {
  if (raw === 'http' || raw === 'stdio' || raw === 'unknown') return raw;
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase();
    if (lower === 'http' || lower === 'streamable-http' || lower === 'sse') return 'http';
    if (lower === 'stdio') return 'stdio';
  }
  return 'unknown';
}

function normalizeServerHealth(raw: unknown): NodeMcpServerRow | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const name = typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : '';
  if (!name) return null;
  const status = normalizeServerStatus(rec.status);
  const connected = typeof rec.connected === 'boolean' ? rec.connected : null;
  const toolCount = typeof rec.tool_count === 'number' && Number.isFinite(rec.tool_count) && rec.tool_count >= 0
    ? Math.floor(rec.tool_count)
    : null;
  const hasSendTask = typeof rec.has_send_task === 'boolean' ? rec.has_send_task : null;
  const reasonCode = typeof rec.reason === 'string' && rec.reason.trim() ? rec.reason.trim() : null;
  const reasonKey = reasonCode && KNOWN_REASON_KEYS[reasonCode] ? KNOWN_REASON_KEYS[reasonCode] : null;
  const error = typeof rec.error === 'string' && rec.error.trim() ? sanitizeMcpErrorText(rec.error) : null;
  return {
    name,
    transport: normalizeTransport(rec.transport),
    status,
    connected,
    toolCount,
    hasSendTask,
    reasonCode,
    reasonKey,
    error: error || null,
    isCommhub: name.toLowerCase() === 'commhub',
  };
}

export function parseMcpHealthSnapshot(raw: unknown): NodeMcpHealthSnapshot | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const status = typeof rec.status === 'string' && KNOWN_MCP_STATUSES.has(rec.status as NodeMcpServerStatus)
    ? (rec.status as NodeMcpServerStatus)
    : null;
  const hasCommhub = !!asRecord(rec.commhub);
  const hasServers = Array.isArray(rec.servers) && rec.servers.length > 0;
  if (!status && !hasCommhub && !hasServers) return null;
  return {
    status: status ?? 'unknown',
    checked_at: typeof rec.checked_at === 'string' && rec.checked_at.trim() ? rec.checked_at.trim() : null,
    phase: rec.phase === 'session_init' || rec.phase === 'session_reuse' ? rec.phase : null,
    reused_warm: typeof rec.reused_warm === 'boolean' ? rec.reused_warm : null,
    session_id_prefix: typeof rec.session_id_prefix === 'string' && rec.session_id_prefix.trim()
      ? rec.session_id_prefix.trim().slice(0, 16)
      : null,
    commhub: hasCommhub ? (rec.commhub as NodeMcpServerHealth) : null,
    servers: Array.isArray(rec.servers) ? (rec.servers as NodeMcpServerHealth[]) : null,
  };
}

export function extractNodeMcpHealth(input: {
  node?: HubNode | null;
  session?: Session | null;
  nodeConfig?: NodeConfigRead | null;
}): NodeMcpHealthSnapshot | null {
  const candidates: unknown[] = [
    input.nodeConfig?.mcp_health,
    input.node?.mcp_health,
    input.node?.config_snapshot?.mcp_health,
    input.session?.mcp_health,
    asRecord(input.session?.health)?.mcp_health,
  ];
  for (const candidate of candidates) {
    const parsed = parseMcpHealthSnapshot(candidate);
    if (parsed) return parsed;
  }
  return null;
}

function parseChannelsValue(raw: unknown): { known: boolean; items: string[] } {
  if (raw === undefined) return { known: false, items: [] };
  if (raw === null) return { known: true, items: [] };
  const dedupe = (list: string[]): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of list) {
      const cleaned = item.trim();
      if (!cleaned || seen.has(cleaned)) continue;
      seen.add(cleaned);
      out.push(cleaned);
    }
    return out;
  };
  if (Array.isArray(raw)) {
    const strings = raw.filter((item): item is string => typeof item === 'string');
    return { known: true, items: dedupe(strings) };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return { known: true, items: [] };
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return {
            known: true,
            items: dedupe(parsed.filter((item): item is string => typeof item === 'string')),
          };
        }
      } catch {
        // fall through to delimiter split
      }
    }
    return { known: true, items: dedupe(trimmed.split(/[\s,]+/)) };
  }
  return { known: false, items: [] };
}

export function parseNodeChannels(input: {
  node?: HubNode | null;
  session?: Session | null;
  nodeConfig?: NodeConfigRead | null;
}): { state: 'reported' | 'empty' | 'unknown'; items: string[] } {
  const sources: unknown[] = [
    input.nodeConfig?.channels,
    input.node?.channels,
    input.node?.config_snapshot?.channels,
    input.session?.channels,
  ];
  let sawKnownEmpty = false;
  for (const src of sources) {
    const parsed = parseChannelsValue(src);
    if (!parsed.known) continue;
    if (parsed.items.length > 0) {
      return { state: 'reported', items: parsed.items };
    }
    sawKnownEmpty = true;
  }
  return sawKnownEmpty ? { state: 'empty', items: [] } : { state: 'unknown', items: [] };
}

function activeFlagsRecord(input: {
  nodeConfig?: NodeConfigRead | null;
  node?: HubNode | null;
}): Record<string, unknown> | null {
  if (input.nodeConfig?.flags && typeof input.nodeConfig.flags === 'object' && !Array.isArray(input.nodeConfig.flags)) {
    return input.nodeConfig.flags;
  }
  const snapFlags = input.node?.config_snapshot?.flags;
  if (snapFlags && typeof snapFlags === 'object' && !Array.isArray(snapFlags)) {
    return snapFlags;
  }
  return null;
}

export function extractUploadAllowlist(input: {
  nodeConfig?: NodeConfigRead | null;
  node?: HubNode | null;
  configState: NodeConfigLoadState;
}): { state: 'loading' | 'unavailable' | 'configured' | 'default_only'; entries: string[] } {
  const flags = activeFlagsRecord(input);
  if (!flags) {
    if (input.configState === 'loading' || input.configState === 'idle') {
      return { state: 'loading', entries: [] };
    }
    return { state: 'unavailable', entries: [] };
  }
  const raw = flags.uploadAllowlist ?? flags.upload_allowlist ?? flags.uploadRoots ?? flags.upload_roots;
  if (!Array.isArray(raw)) {
    return { state: 'default_only', entries: [] };
  }
  const seen = new Set<string>();
  const entries: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    entries.push(trimmed);
    if (entries.length >= 16) break;
  }
  return entries.length > 0
    ? { state: 'configured', entries }
    : { state: 'default_only', entries: [] };
}

function formatFlagValue(key: string, value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    if (/timeoutms$/i.test(key)) {
      return value >= 1000 && value % 1000 === 0 ? `${value / 1000}s` : `${value}ms`;
    }
    if (key === 'timeout') {
      return value >= 1000 && value % 1000 === 0 ? `${value / 1000}s` : `${value}ms`;
    }
    return String(value);
  }
  if (typeof value === 'string') {
    const cleaned = value.trim();
    if (!cleaned) return null;
    return cleaned.length > 48 ? `${cleaned.slice(0, 45)}...` : cleaned;
  }
  if (Array.isArray(value)) {
    const parts = value
      .filter((v): v is string | number | boolean => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
      .map(v => String(v).trim())
      .filter(Boolean);
    if (parts.length === 0) return null;
    const joined = parts.slice(0, 4).join(', ');
    return parts.length > 4 ? `${joined} (+${parts.length - 4})` : joined;
  }
  return null;
}

export function extractDisplayRuntimeFlags(input: {
  nodeConfig?: NodeConfigRead | null;
  node?: HubNode | null;
  configState: NodeConfigLoadState;
}): { state: 'loading' | 'unavailable' | 'reported'; items: NodeMcpRuntimeFlagItem[] } {
  const flags = activeFlagsRecord(input);
  if (!flags) {
    if (input.configState === 'loading' || input.configState === 'idle') {
      return { state: 'loading', items: [] };
    }
    return { state: 'unavailable', items: [] };
  }
  const entries: NodeMcpRuntimeFlagItem[] = [];
  for (const [key, rawVal] of Object.entries(flags)) {
    if (UPLOAD_ALLOWLIST_KEYS.has(key)) continue;
    if (SECRET_FLAG_KEY_RE.test(key)) continue;
    const valueLabel = formatFlagValue(key, rawVal);
    if (valueLabel === null) continue;
    entries.push({
      key,
      valueLabel,
      sensitive: SECURITY_SENSITIVE_FLAGS.has(key),
    });
  }
  entries.sort((a, b) => {
    const ai = PRIORITY_FLAG_ORDER.indexOf(a.key);
    const bi = PRIORITY_FLAG_ORDER.indexOf(b.key);
    if (ai !== -1 && bi !== -1) return ai - bi;
    if (ai !== -1) return -1;
    if (bi !== -1) return 1;
    return a.key.localeCompare(b.key);
  });
  return { state: 'reported', items: entries };
}

export function formatMcpCheckedAtShort(iso: string | null): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function buildNodeMcpPanelView(input: {
  node?: HubNode | null;
  session?: Session | null;
  nodeConfig?: NodeConfigRead | null;
  configState: NodeConfigLoadState;
}): NodeMcpPanelView {
  const snapshot = extractNodeMcpHealth(input);

  // Build normalized server rows, ensuring `commhub` is listed first when present.
  const servers: NodeMcpServerRow[] = [];
  if (snapshot) {
    const byName = new Map<string, NodeMcpServerRow>();
    const pushRow = (raw: unknown) => {
      const row = normalizeServerHealth(raw);
      if (!row) return;
      const key = row.name.toLowerCase();
      if (!byName.has(key)) byName.set(key, row);
    };
    if (snapshot.commhub) pushRow(snapshot.commhub);
    if (Array.isArray(snapshot.servers)) {
      for (const s of snapshot.servers) pushRow(s);
    }
    servers.push(...byName.values());
    servers.sort((a, b) => (a.isCommhub === b.isCommhub ? a.name.localeCompare(b.name) : a.isCommhub ? -1 : 1));
  }

  const commhubRow = servers.find(s => s.isCommhub) ?? null;
  const overallStatus: NodeMcpOverallStatus = snapshot
    ? normalizeServerStatus(snapshot.status)
    : 'unreported';

  const hasMissingSendTask = commhubRow?.hasSendTask === false;
  const hasBadServer = servers.some(s => s.status === 'missing' || s.status === 'degraded');
  const isAlert = overallStatus === 'missing' || overallStatus === 'degraded' || hasMissingSendTask || hasBadServer;

  const toolCounts = servers.map(s => s.toolCount).filter((n): n is number => typeof n === 'number');
  const totalTools = toolCounts.length > 0 ? toolCounts.reduce((acc, n) => acc + n, 0) : null;

  const alertSource = commhubRow && (commhubRow.status === 'missing' || commhubRow.status === 'degraded' || commhubRow.hasSendTask === false)
    ? commhubRow
    : servers.find(s => s.status === 'missing' || s.status === 'degraded') ?? commhubRow;

  const rawPerm = input.node?.permission_mode;
  const permissionRaw: 'normal' | 'readonly' | 'restricted' | null =
    rawPerm === 'normal' || rawPerm === 'readonly' || rawPerm === 'restricted' ? rawPerm : null;

  const rawPeers = input.node?.peer_allowlist;
  const peerAllowlist: NodeMcpPanelView['peerAllowlist'] = rawPeers === undefined
    ? { mode: 'unknown', peers: [] }
    : rawPeers === null
      ? { mode: 'unrestricted', peers: [] }
      : {
          mode: 'restricted',
          peers: rawPeers.filter((p): p is string => typeof p === 'string' && p.trim().length > 0).map(p => p.trim()),
        };

  return {
    mcp: {
      status: overallStatus,
      isAlert,
      checkedAt: snapshot?.checked_at ?? null,
      phase: snapshot?.phase === 'session_init' || snapshot?.phase === 'session_reuse' ? snapshot.phase : null,
      reusedWarm: typeof snapshot?.reused_warm === 'boolean' ? snapshot.reused_warm : null,
      sessionIdPrefix: snapshot?.session_id_prefix ?? null,
      servers,
      totalTools,
      alertReasonCode: alertSource?.reasonCode ?? (hasMissingSendTask ? 'commhub_mcp_missing_send_task' : null),
      alertReasonKey: alertSource?.reasonKey ?? (hasMissingSendTask ? KNOWN_REASON_KEYS.commhub_mcp_missing_send_task : null),
      alertError: alertSource?.error ?? null,
    },
    channels: parseNodeChannels(input),
    permissionMode: {
      raw: permissionRaw,
      isRestricted: permissionRaw === 'readonly' || permissionRaw === 'restricted',
    },
    peerAllowlist,
    uploadAllowlist: extractUploadAllowlist(input),
    flags: extractDisplayRuntimeFlags(input),
    configRevision: typeof input.nodeConfig?.config_revision === 'number'
      ? input.nodeConfig.config_revision
      : (typeof input.node?.config_revision === 'number' ? input.node.config_revision : null),
  };
}
