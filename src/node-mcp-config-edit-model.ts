// #6389 PR5b —— 节点通信/权限/安全运行标志/受控上传白名单可视化编辑纯模型与校验层。
// 零 React Native 依赖，严格对齐 Hub #6391 / #6388 / RFC-041 / update_node_config 契约。
import type { HubNode, NodeAllowlistFailure, NodeConfigRead, UpdateNodeConfigResult } from './api';
import { t } from './i18n';
import './i18n-node-mcp';
import {
  extractUploadAllowlist,
  parseNodeChannels,
  sanitizeMcpErrorText,
  type NodeConfigLoadState,
} from './node-mcp-health-model';
import type { NodePermissionMode } from './node-permission-model';

export const MAX_NODE_CHANNELS = 16;
export const MAX_PEER_ALLOWLIST_ITEMS = 64;
export const MAX_UPLOAD_ALLOWLIST_ITEMS = 16;
export const MAX_UPLOAD_ALLOWLIST_ENTRY_LEN = 200;

export const SAFE_PERMISSION_MODES = ['default', 'acceptEdits', 'plan', 'dontAsk'] as const;
export type SafeSdkPermissionMode = '' | (typeof SAFE_PERMISSION_MODES)[number];
export type TriBoolState = 'unset' | 'true' | 'false';

export interface SafeFlagsDraft {
  timeout: string;
  maxTurns: string;
  budget: string;
  permissionMode: string;
  skipGitRepoCheck: TriBoolState;
}

export interface NodeMcpConfigEditDraft {
  permissionMode: NodePermissionMode;
  peerMode: 'unrestricted' | 'restricted';
  peers: string[];
  channels: string[];
  uploadAllowlist: string[];
  flags: SafeFlagsDraft;
}

export interface NodeMcpEditAvailability {
  canEditAny: boolean;
  canEditPermissions: boolean;
  canEditRemoteConfig: boolean;
  disabledReasonKey: string | null;
  remoteDisabledReasonKey: string | null;
}

export type ValidationResult<T = string> =
  | { ok: true; value: T }
  | { ok: false; errorKey: string; errorParams?: Record<string, string | number> };

export interface SafeFlagsParsed {
  timeout: number | null;
  maxTurns: number | null;
  budget: number | null;
  permissionMode: string | null;
  skipGitRepoCheck: boolean | null;
}

export interface NodeMcpChangeSummaryItem {
  key: string;
  labelKey: string;
  params?: Record<string, string | number>;
}

export interface NodeMcpEditPlan {
  hasChanges: boolean;
  permissionModePatch?: NodePermissionMode;
  peerAllowlistPatch?: { changed: true; peers: string[] | null };
  configPatch: { channels?: string[]; flags?: Record<string, unknown> } | null;
  requiresRestart: boolean;
  touchesUploadAllowlist: boolean;
  summaryItems: NodeMcpChangeSummaryItem[];
}

export type BuildEditPlanResult =
  | { ok: true; plan: NodeMcpEditPlan }
  | { ok: false; field: 'peerAllowlist' | 'channels' | 'uploadAllowlist' | 'flags'; errorKey: string; errorParams?: Record<string, string | number> };

export type NodeMcpSaveErrorKind = 'admin_only' | 'conflict' | 'unsupported' | 'uncertain' | 'forbidden' | 'error';

export interface NodeMcpSaveHandlers {
  putPermissionMode: (mode: NodePermissionMode) => Promise<{ ok: true; permission_mode: string } | { ok: false; error: string; status?: number }>;
  putPeerAllowlist: (peers: string[] | null) => Promise<{ ok: true; peers: string[] | null } | NodeAllowlistFailure>;
  updateConfig: (patch: { channels?: string[]; flags?: Record<string, unknown> }) => Promise<UpdateNodeConfigResult>;
}

export type NodeMcpSaveOutcome =
  | {
      ok: true;
      appliedSteps: Array<'permission_mode' | 'peer_allowlist' | 'config'>;
      applyMode?: string;
      requiresRestart: boolean;
    }
  | {
      ok: false;
      errorKind: NodeMcpSaveErrorKind;
      rawError: string;
      partialApplied: Array<'permission_mode' | 'peer_allowlist' | 'config'>;
    };

const CHANNEL_ENTRY_RE = /^(?:server|plugin):[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const WINDOWS_DRIVE_ROOT_RE = /^[A-Za-z]:[\\/]*$/;
const SENSITIVE_DIR_SEGMENTS = new Set([
  '.git',
  '.anet',
  '.ssh',
  '.gnupg',
  '.aws',
  '.codex',
  '.claude',
  '.grok',
  'codex-home',
]);
const SECRET_FLAG_KEY_RE = /(?:token|secret|password|passwd|api[_-]?key|auth|cookie|credential|private[_-]?key)/i;
const FORBIDDEN_YOLO_FLAGS = new Set([
  'dangerouslySkipPermissions',
  'copresenceFullAccess',
  'codexCopresenceFullAccess',
  'approvalPolicy',
  'sandboxMode',
]);

export function resolveNodeMcpEditAvailability(input: {
  readOnly: boolean;
  node: HubNode | null | undefined;
  nodeConfig: NodeConfigRead | null | undefined;
  configState: NodeConfigLoadState;
}): NodeMcpEditAvailability {
  if (input.readOnly) {
    return {
      canEditAny: false,
      canEditPermissions: false,
      canEditRemoteConfig: false,
      disabledReasonKey: 'nodeMcp.edit.disabled.readOnly',
      remoteDisabledReasonKey: 'nodeMcp.edit.disabled.readOnly',
    };
  }
  const hasPermWrite = !!input.node && input.node.viewer_can?.permission_mode === true;
  if (!hasPermWrite) {
    return {
      canEditAny: false,
      canEditPermissions: false,
      canEditRemoteConfig: false,
      disabledReasonKey: 'nodeMcp.edit.disabled.noPermission',
      remoteDisabledReasonKey: 'nodeMcp.edit.disabled.noPermission',
    };
  }

  let canEditRemoteConfig = false;
  let remoteDisabledReasonKey: string | null = null;
  if (input.configState === 'loading' || input.configState === 'idle') {
    remoteDisabledReasonKey = 'nodeMcp.edit.disabled.loading';
  } else if (!input.nodeConfig || input.configState === 'unavailable' || input.configState === 'error') {
    remoteDisabledReasonKey = 'nodeMcp.edit.disabled.legacyHub';
  } else if (input.nodeConfig.config_update_capable !== true) {
    remoteDisabledReasonKey = 'nodeMcp.edit.disabled.unmanaged';
  } else {
    canEditRemoteConfig = true;
  }

  return {
    canEditAny: true,
    canEditPermissions: true,
    canEditRemoteConfig,
    disabledReasonKey: null,
    remoteDisabledReasonKey,
  };
}

export function validateChannelEntry(raw: string, existing: readonly string[]): ValidationResult<string> {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, errorKey: 'nodeMcp.edit.val.channelEmpty' };
  if (existing.length >= MAX_NODE_CHANNELS) {
    return { ok: false, errorKey: 'nodeMcp.edit.val.channelMax', errorParams: { max: MAX_NODE_CHANNELS } };
  }
  if (!CHANNEL_ENTRY_RE.test(trimmed)) {
    return { ok: false, errorKey: 'nodeMcp.edit.val.channelPrefix' };
  }
  if (existing.includes(trimmed)) {
    return { ok: false, errorKey: 'nodeMcp.edit.val.channelDup' };
  }
  return { ok: true, value: trimmed };
}

export function validatePeerEntry(raw: string, existing: readonly string[]): ValidationResult<string> {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, errorKey: 'nodeMcp.edit.val.peerEmpty' };
  if (existing.length >= MAX_PEER_ALLOWLIST_ITEMS) {
    return { ok: false, errorKey: 'nodeMcp.edit.val.peerMax', errorParams: { max: MAX_PEER_ALLOWLIST_ITEMS } };
  }
  if (trimmed.length > 128 || /\s/.test(trimmed) || CONTROL_CHAR_RE.test(trimmed)) {
    return { ok: false, errorKey: 'nodeMcp.edit.val.peerFormat' };
  }
  if (existing.includes(trimmed)) {
    return { ok: false, errorKey: 'nodeMcp.edit.val.peerDup' };
  }
  return { ok: true, value: trimmed };
}

function isSensitiveSegment(seg: string): boolean {
  const lower = seg.toLowerCase();
  if (SENSITIVE_DIR_SEGMENTS.has(lower)) return true;
  if (lower === '.env' || lower.startsWith('.env.') || lower.endsWith('.env')) return true;
  if (lower === '.envrc' || lower.startsWith('.envrc.')) return true;
  return false;
}

/**
 * Exact client-side mirror of #6391 / #6388 Hub & Daemon `validateUploadAllowlistEntry`:
 * - max 16 entries, non-empty, <= 200 chars, no control chars/newlines
 * - rejects filesystem roots (/ \ C:\), ~ / ~/ / $HOME / ${HOME} / %USERPROFILE%
 * - rejects bare . / .. and any .. traversal segment
 * - rejects sensitive directories (.git/.anet/.ssh/.gnupg/.aws/.codex/.claude/.grok/codex-home) and .env* / *.env / .envrc*
 */
export function validateUploadAllowlistEntry(raw: string, existing: readonly string[]): ValidationResult<string> {
  if (CONTROL_CHAR_RE.test(raw)) {
    return { ok: false, errorKey: 'nodeMcp.edit.val.uploadControl' };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, errorKey: 'nodeMcp.edit.val.uploadEmpty' };
  if (trimmed.length > MAX_UPLOAD_ALLOWLIST_ENTRY_LEN) {
    return { ok: false, errorKey: 'nodeMcp.edit.val.uploadTooLong' };
  }
  if (existing.length >= MAX_UPLOAD_ALLOWLIST_ITEMS) {
    return { ok: false, errorKey: 'nodeMcp.edit.val.uploadMax', errorParams: { max: MAX_UPLOAD_ALLOWLIST_ITEMS } };
  }
  if (existing.includes(trimmed)) {
    return { ok: false, errorKey: 'nodeMcp.edit.val.uploadDup' };
  }

  // Root checks
  if (/^[\\/]+$/.test(trimmed) || WINDOWS_DRIVE_ROOT_RE.test(trimmed)) {
    return { ok: false, errorKey: 'nodeMcp.edit.val.uploadRoot' };
  }
  // Home shortcuts & env var checks
  if (
    trimmed === '~'
    || trimmed.startsWith('~/')
    || trimmed.startsWith('~\\')
    || /(?:^|[\\/])(?:\$HOME|\$\{HOME\}|%USERPROFILE%)(?:$|[\\/])/i.test(trimmed)
  ) {
    return { ok: false, errorKey: 'nodeMcp.edit.val.uploadHome' };
  }
  // Bare . / .. and segment traversal / sensitive directory checks
  const stripped = trimmed.replace(/[\\/]+$/, '');
  if (stripped === '.' || stripped === '..') {
    return { ok: false, errorKey: 'nodeMcp.edit.val.uploadTraversal' };
  }
  const segments = stripped.split(/[\\/]+/).filter(Boolean);
  if (segments.length === 0) {
    return { ok: false, errorKey: 'nodeMcp.edit.val.uploadRoot' };
  }
  for (const seg of segments) {
    if (seg === '..') {
      return { ok: false, errorKey: 'nodeMcp.edit.val.uploadTraversal' };
    }
    if (isSensitiveSegment(seg)) {
      return { ok: false, errorKey: 'nodeMcp.edit.val.uploadSensitive' };
    }
  }
  return { ok: true, value: trimmed };
}

export function validateSafeFlagsDraft(draft: SafeFlagsDraft):
  | { ok: true; values: SafeFlagsParsed }
  | { ok: false; errorKey: string } {
  let timeout: number | null = null;
  const timeoutRaw = draft.timeout.trim();
  if (timeoutRaw) {
    if (!/^\d+$/.test(timeoutRaw)) return { ok: false, errorKey: 'nodeMcp.edit.val.timeout' };
    const n = Number(timeoutRaw);
    if (!Number.isSafeInteger(n) || n < 1000 || n > 3_600_000) {
      return { ok: false, errorKey: 'nodeMcp.edit.val.timeout' };
    }
    timeout = n;
  }

  let maxTurns: number | null = null;
  const maxTurnsRaw = draft.maxTurns.trim();
  if (maxTurnsRaw) {
    if (!/^\d+$/.test(maxTurnsRaw)) return { ok: false, errorKey: 'nodeMcp.edit.val.maxTurns' };
    const n = Number(maxTurnsRaw);
    if (!Number.isSafeInteger(n) || n < 1 || n > 500) {
      return { ok: false, errorKey: 'nodeMcp.edit.val.maxTurns' };
    }
    maxTurns = n;
  }

  let budget: number | null = null;
  const budgetRaw = draft.budget.trim();
  if (budgetRaw) {
    if (!/^\d+(?:\.\d{1,4})?$/.test(budgetRaw)) return { ok: false, errorKey: 'nodeMcp.edit.val.budget' };
    const n = Number(budgetRaw);
    if (!Number.isFinite(n) || n < 0.01 || n > 1000) {
      return { ok: false, errorKey: 'nodeMcp.edit.val.budget' };
    }
    budget = n;
  }

  let permissionMode: string | null = null;
  const permRaw = draft.permissionMode.trim();
  if (permRaw) {
    if (!(SAFE_PERMISSION_MODES as readonly string[]).includes(permRaw)) {
      return { ok: false, errorKey: 'nodeMcp.edit.val.permissionMode' };
    }
    permissionMode = permRaw;
  }

  const skipGitRepoCheck: boolean | null =
    draft.skipGitRepoCheck === 'true' ? true : draft.skipGitRepoCheck === 'false' ? false : null;

  return {
    ok: true,
    values: { timeout, maxTurns, budget, permissionMode, skipGitRepoCheck },
  };
}

export function buildNodeMcpEditDraft(input: {
  node: HubNode | null | undefined;
  nodeConfig: NodeConfigRead | null | undefined;
}): NodeMcpConfigEditDraft {
  const rawPerm = input.node?.permission_mode;
  const permissionMode: NodePermissionMode =
    rawPerm === 'readonly' || rawPerm === 'restricted' ? rawPerm : 'normal';

  const rawPeers = input.node?.peer_allowlist;
  const peers = Array.isArray(rawPeers)
    ? Array.from(new Set(rawPeers.filter((p): p is string => typeof p === 'string' && p.trim().length > 0).map(p => p.trim())))
    : [];
  const peerMode: 'unrestricted' | 'restricted' = peers.length > 0 ? 'restricted' : 'unrestricted';

  const channelsParsed = parseNodeChannels({ node: input.node, nodeConfig: input.nodeConfig });
  const uploadParsed = extractUploadAllowlist({
    node: input.node,
    nodeConfig: input.nodeConfig,
    configState: input.nodeConfig ? 'loaded' : 'unavailable',
  });

  const rawFlags = (input.nodeConfig?.flags && typeof input.nodeConfig.flags === 'object' && !Array.isArray(input.nodeConfig.flags)
    ? input.nodeConfig.flags
    : input.node?.config_snapshot?.flags && typeof input.node.config_snapshot.flags === 'object'
      ? input.node.config_snapshot.flags
      : {}) as Record<string, unknown>;

  const safePermRaw = typeof rawFlags.permissionMode === 'string' ? rawFlags.permissionMode.trim() : '';
  const safePerm: SafeSdkPermissionMode = (SAFE_PERMISSION_MODES as readonly string[]).includes(safePermRaw)
    ? (safePermRaw as SafeSdkPermissionMode)
    : '';

  return {
    permissionMode,
    peerMode,
    peers,
    channels: channelsParsed.items,
    uploadAllowlist: uploadParsed.entries,
    flags: {
      timeout: typeof rawFlags.timeout === 'number' && Number.isFinite(rawFlags.timeout) ? String(Math.round(rawFlags.timeout)) : '',
      maxTurns: typeof rawFlags.maxTurns === 'number' && Number.isFinite(rawFlags.maxTurns) ? String(Math.round(rawFlags.maxTurns)) : '',
      budget: typeof rawFlags.budget === 'number' && Number.isFinite(rawFlags.budget) ? String(rawFlags.budget) : '',
      permissionMode: safePerm,
      skipGitRepoCheck: rawFlags.skipGitRepoCheck === true ? 'true' : rawFlags.skipGitRepoCheck === false ? 'false' : 'unset',
    },
  };
}

function stringListEqual(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export function buildNodeMcpEditPlan(
  initial: NodeMcpConfigEditDraft,
  draft: NodeMcpConfigEditDraft,
  caps: { canEditPermissions: boolean; canEditRemoteConfig: boolean },
): BuildEditPlanResult {
  const summaryItems: NodeMcpChangeSummaryItem[] = [];
  let permissionModePatch: NodePermissionMode | undefined;
  let peerAllowlistPatch: { changed: true; peers: string[] | null } | undefined;

  if (caps.canEditPermissions) {
    if (draft.permissionMode !== initial.permissionMode) {
      permissionModePatch = draft.permissionMode;
      summaryItems.push({
        key: 'permissionMode',
        labelKey: 'nodeMcp.edit.summary.permissionMode',
        params: { value: draft.permissionMode },
      });
    }
    if (draft.peerMode === 'restricted' && draft.peers.length === 0) {
      return { ok: false, field: 'peerAllowlist', errorKey: 'nodeMcp.edit.val.peerRequired' };
    }
    const nextPeers: string[] | null = draft.peerMode === 'restricted' ? draft.peers : null;
    const initPeers: string[] | null = initial.peerMode === 'restricted' ? initial.peers : null;
    const peersChanged = (nextPeers === null) !== (initPeers === null)
      || (nextPeers !== null && initPeers !== null && !stringListEqual(nextPeers, initPeers));
    if (peersChanged) {
      peerAllowlistPatch = { changed: true, peers: nextPeers };
      summaryItems.push(
        nextPeers === null
          ? { key: 'peerAllowlist', labelKey: 'nodeMcp.edit.summary.peerUnrestricted' }
          : { key: 'peerAllowlist', labelKey: 'nodeMcp.edit.summary.peerRestricted', params: { count: nextPeers.length } },
      );
    }
  }

  let configPatch: { channels?: string[]; flags?: Record<string, unknown> } | null = null;
  let touchesUploadAllowlist = false;

  if (caps.canEditRemoteConfig) {
    // Validate all channels
    for (let i = 0; i < draft.channels.length; i++) {
      const check = validateChannelEntry(draft.channels[i], draft.channels.slice(0, i));
      if (!check.ok) {
        return { ok: false, field: 'channels', errorKey: check.errorKey, errorParams: check.errorParams };
      }
    }
    // Validate all uploadAllowlist paths
    for (let i = 0; i < draft.uploadAllowlist.length; i++) {
      const check = validateUploadAllowlistEntry(draft.uploadAllowlist[i], draft.uploadAllowlist.slice(0, i));
      if (!check.ok) {
        return { ok: false, field: 'uploadAllowlist', errorKey: check.errorKey, errorParams: check.errorParams };
      }
    }
    // Validate safe flags
    const initFlagsRes = validateSafeFlagsDraft(initial.flags);
    const nextFlagsRes = validateSafeFlagsDraft(draft.flags);
    if (!nextFlagsRes.ok) {
      return { ok: false, field: 'flags', errorKey: nextFlagsRes.errorKey };
    }

    const flagsPatch: Record<string, unknown> = {};
    const changedSafeFlagKeys: string[] = [];
    const baseFlags: SafeFlagsParsed = initFlagsRes.ok
      ? initFlagsRes.values
      : { timeout: null, maxTurns: null, budget: null, permissionMode: null, skipGitRepoCheck: null };

    for (const k of ['timeout', 'maxTurns', 'budget', 'permissionMode', 'skipGitRepoCheck'] as const) {
      if (SECRET_FLAG_KEY_RE.test(k) || FORBIDDEN_YOLO_FLAGS.has(k)) continue;
      if (nextFlagsRes.values[k] !== baseFlags[k]) {
        flagsPatch[k] = nextFlagsRes.values[k];
        changedSafeFlagKeys.push(k);
      }
    }

    if (!stringListEqual(draft.uploadAllowlist, initial.uploadAllowlist)) {
      touchesUploadAllowlist = true;
      flagsPatch.uploadAllowlist = draft.uploadAllowlist.length > 0 ? draft.uploadAllowlist : null;
      summaryItems.push(
        draft.uploadAllowlist.length === 0
          ? { key: 'uploadAllowlist', labelKey: 'nodeMcp.edit.summary.uploadClear' }
          : { key: 'uploadAllowlist', labelKey: 'nodeMcp.edit.summary.uploadSet', params: { count: draft.uploadAllowlist.length } },
      );
    }

    if (changedSafeFlagKeys.length > 0) {
      summaryItems.push({
        key: 'flags',
        labelKey: 'nodeMcp.edit.summary.flags',
        params: { keys: changedSafeFlagKeys.join(', ') },
      });
    }

    const channelsChanged = !stringListEqual(draft.channels, initial.channels);
    if (channelsChanged) {
      summaryItems.push({
        key: 'channels',
        labelKey: 'nodeMcp.edit.summary.channels',
        params: { count: draft.channels.length },
      });
    }

    if (channelsChanged || Object.keys(flagsPatch).length > 0) {
      configPatch = {
        ...(channelsChanged ? { channels: draft.channels } : {}),
        ...(Object.keys(flagsPatch).length > 0 ? { flags: flagsPatch } : {}),
      };
    }
  }

  const hasChanges = Boolean(permissionModePatch || peerAllowlistPatch || configPatch);
  return {
    ok: true,
    plan: {
      hasChanges,
      permissionModePatch,
      peerAllowlistPatch,
      configPatch,
      requiresRestart: configPatch !== null,
      touchesUploadAllowlist,
      summaryItems,
    },
  };
}

function classifyConfigError(res: { error: string; conflict?: boolean; unsupported?: boolean; uncertain?: boolean; status?: number }): NodeMcpSaveErrorKind {
  if (res.conflict || res.status === 409 || /409|conflict|revision/i.test(res.error)) return 'conflict';
  if (res.unsupported || res.status === 404 || res.status === 501) return 'unsupported';
  if (res.uncertain || res.status === 408 || (typeof res.status === 'number' && res.status >= 500)) return 'uncertain';
  if (/insufficient_role_for_security_flag/i.test(res.error)) return 'admin_only';
  if (res.status === 403 || /permission_denied|forbidden|not_allowed/i.test(res.error)) return 'forbidden';
  return 'error';
}

export async function executeNodeMcpConfigSave(
  plan: NodeMcpEditPlan,
  handlers: NodeMcpSaveHandlers,
): Promise<NodeMcpSaveOutcome> {
  const appliedSteps: Array<'permission_mode' | 'peer_allowlist' | 'config'> = [];
  let applyMode: string | undefined;

  if (plan.permissionModePatch) {
    const res = await handlers.putPermissionMode(plan.permissionModePatch);
    if (!res.ok) {
      return {
        ok: false,
        errorKind: classifyConfigError(res),
        rawError: res.error,
        partialApplied: appliedSteps,
      };
    }
    appliedSteps.push('permission_mode');
  }

  if (plan.peerAllowlistPatch) {
    const res = await handlers.putPeerAllowlist(plan.peerAllowlistPatch.peers);
    if (!res.ok) {
      return {
        ok: false,
        errorKind: classifyConfigError(res),
        rawError: res.message || res.reason || res.error,
        partialApplied: appliedSteps,
      };
    }
    appliedSteps.push('peer_allowlist');
  }

  if (plan.configPatch) {
    const res = await handlers.updateConfig(plan.configPatch);
    if (!res.ok) {
      return {
        ok: false,
        errorKind: classifyConfigError(res),
        rawError: res.error,
        partialApplied: appliedSteps,
      };
    }
    applyMode = res.apply_mode;
    appliedSteps.push('config');
  }

  return {
    ok: true,
    appliedSteps,
    applyMode,
    requiresRestart: plan.requiresRestart && applyMode !== 'hot',
  };
}

export function formatNodeMcpSaveError(
  kind: NodeMcpSaveErrorKind,
  rawError: string,
  partialApplied: readonly ('permission_mode' | 'peer_allowlist' | 'config')[] = [],
): string {
  const base = kind === 'admin_only'
    ? t('nodeMcp.edit.err.adminOnly')
    : kind === 'conflict'
      ? t('nodeMcp.edit.err.conflict')
      : kind === 'unsupported'
        ? t('nodeMcp.edit.err.unsupported')
        : kind === 'uncertain'
          ? t('nodeMcp.edit.err.uncertain')
          : kind === 'forbidden'
            ? t('nodeMcp.edit.err.forbidden')
            : sanitizeMcpErrorText(rawError) || 'Update failed';
  if (partialApplied.length === 0) return base;
  return `${t('nodeMcp.edit.err.partialPrefix', { applied: partialApplied.join(', ') })}${base}`;
}
