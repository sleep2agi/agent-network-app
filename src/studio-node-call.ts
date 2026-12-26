// #6731 (parent #6730) — Pure state machine & eligibility guards for Studio single-node calls.
import type { HubConfig } from './api';
import type { CallExit } from './agent-call';
import type { LiveView } from './call-session';
import type { StudioExternalSnapshot, StudioMember } from './studio-model';

export type StudioCallErrorKind =
  | 'needAsr' | 'inUse' | 'targetError' | 'unsupported'
  | 'closed' | 'grokLost' | 'grokDenied' | 'grokLimited';
export type StudioCallStage = 'checking' | 'ready' | 'connecting' | 'live' | StudioCallErrorKind;
export type StudioCallPhase = 'calling' | 'connected' | 'ended';
export type StudioCallStatus = 'idle' | 'dialing' | 'connected' | 'failed' | 'ended';
export type StudioCallReportedStatus = 'dialing' | 'connected' | 'failed' | 'ended';
export type StudioCallVoiceActivity =
  | 'muted' | 'speaking' | 'buffering' | 'thinking' | 'recognizing' | 'sending' | 'capturing' | 'listening';

export interface StudioCallTarget {
  nodeId: string;
  alias: string;
  displayName: string;
  departmentName?: string | null;
  code?: string | null;
  avatarUrl?: string | null;
  networkId: string | null;
}

export interface StudioCallEndedSnapshot {
  durationMs: number;
  outcome?: CallExit;
  endedAt: number;
}

export interface StudioCallControllerState {
  active: boolean;
  status?: StudioCallStatus;
  callSeq: number;
  target: StudioCallTarget | null;
  ended: StudioCallEndedSnapshot | null;
}

export const INITIAL_STUDIO_CALL_STATE: StudioCallControllerState = {
  active: false, status: 'idle', callSeq: 0, target: null, ended: null,
};

// The resumed session goes straight to live, bypassing the ready-only dial
// effect. Keep a normal sequence so an explicit retry still works after loss.
export function resumeStudioCall(
  pending: { nodeId: string; alias: string }, networkId?: string | null,
): StudioCallControllerState {
  return {
    active: true, status: 'connected', callSeq: 1, ended: null,
    target: { nodeId: pending.nodeId, alias: pending.alias, displayName: pending.alias, networkId: networkId ?? null },
  };
}

export function enrichStudioCall(
  state: StudioCallControllerState, members: readonly StudioMember[], teams: ReadonlyMap<string, string>,
): StudioCallControllerState {
  const { target } = state;
  if (!target) return state;
  const member = members.find(m => m.nodeId === target.nodeId && m.alias === target.alias);
  if (!member) return state;
  const department = member.departmentId ? teams.get(member.departmentId) : null;
  const displayName = member.displayName || target.alias;
  const departmentName = department ?? member.groupName ?? null;
  const avatarUrl = member.avatarUrl ?? null;
  const code = member.code ?? null;
  if (target.displayName === displayName && target.departmentName === departmentName &&
    target.avatarUrl === avatarUrl && target.code === code) return state;
  return { ...state, target: { ...target, displayName, departmentName, avatarUrl, code } };
}

const ERROR_STAGES: ReadonlySet<StudioCallStage> = new Set<StudioCallStage>([
  'needAsr', 'inUse', 'targetError', 'unsupported', 'closed', 'grokLost', 'grokDenied', 'grokLimited',
]);

/** Resolve a member's unique routable alias in the current network; null if not callable. */
export function resolveStudioCallAlias(
  member: StudioMember | null | undefined,
  chatAliases?: ReadonlyMap<string, string> | null,
  externalSnapshot?: StudioExternalSnapshot | null,
): string | null {
  if (!member || externalSnapshot || member.status === 'offline' || !chatAliases) return null;
  const alias = chatAliases.get(member.nodeId)?.trim();
  if (!alias) return null;
  let matches = 0;
  for (const candidate of chatAliases.values()) {
    if (candidate.trim() === alias && ++matches > 1) return null;
  }
  return alias;
}

export function canCallStudioNode(
  member: StudioMember | null | undefined,
  chatAliases?: ReadonlyMap<string, string> | null,
  externalSnapshot?: StudioExternalSnapshot | null,
): boolean {
  return resolveStudioCallAlias(member, chatAliases, externalSnapshot) !== null;
}

// Resolve trimmed alias collisions once for the entire picker, including aliases
// outside the scoped team. dialStudioNode revalidates against the live roster.
export function studioCallDirectory(
  members: readonly StudioMember[], aliases: ReadonlyMap<string, string>,
  teams: ReadonlyMap<string, string>, selectedId: string | null,
) {
  const counts = new Map<string, number>();
  for (const raw of aliases.values()) {
    const alias = raw.trim();
    counts.set(alias, (counts.get(alias) ?? 0) + 1);
  }
  return members.flatMap(member => {
    const alias = aliases.get(member.nodeId)?.trim();
    if (member.status === 'offline' || !alias || counts.get(alias) !== 1) return [];
    const name = member.displayName.trim() || alias;
    const team = (member.departmentId && teams.get(member.departmentId)) || member.groupName;
    const detail = [alias !== name && alias, team, member.code].filter(Boolean).join(' · ');
    const search = [name, alias, team, member.code, member.role].filter(Boolean).join(' ').toLowerCase();
    const rank = member.nodeId === selectedId ? 0 : member.status === 'working' ? 1 : 2;
    return [{ member, name, detail, search, rank }];
  }).sort((a, b) => a.rank - b.rank);
}

export function buildStudioCallScopedConfig(cfg: HubConfig, resolvedNetworkId?: string | null): HubConfig {
  return { ...cfg, networkId: resolvedNetworkId?.trim() || cfg.networkId?.trim() || undefined };
}

export function resolveStudioCallPhase(
  stage: StudioCallStage,
  liveSince: number,
  endedSnapshot?: StudioCallEndedSnapshot | null,
): { phase: StudioCallPhase; error: StudioCallErrorKind | null } {
  if (endedSnapshot) return { phase: 'ended', error: null };
  if (stage === 'live' && liveSince > 0) return { phase: 'connected', error: null };
  if (ERROR_STAGES.has(stage)) return { phase: 'calling', error: stage as StudioCallErrorKind };
  return { phase: 'calling', error: null };
}

/** #6852 — Collapse session stage + liveSince into authoritative HUD status (dialing / connected / failed / ended). */
export function resolveStudioCallReportedStatus(
  stage: StudioCallStage,
  liveSince: number,
  endedSnapshot?: StudioCallEndedSnapshot | null,
): StudioCallReportedStatus {
  const { phase, error } = resolveStudioCallPhase(stage, liveSince, endedSnapshot);
  if (phase === 'ended') return 'ended';
  if (phase === 'connected') return 'connected';
  if (error) return 'failed';
  return 'dialing';
}

/**
 * #6852 — Apply session-reported status only when `callSeq` matches the current call.
 * Stale/late callbacks from an earlier session are dropped and never pollute the next call.
 */
export function reportStudioCallStatus(
  prev: StudioCallControllerState,
  callSeq: number,
  status: StudioCallReportedStatus,
): StudioCallControllerState {
  if (!prev.target || callSeq !== prev.callSeq) return prev;
  if (!prev.active && status !== 'ended') return prev;
  if (prev.status === status) return prev;
  return { ...prev, status };
}

export function shouldAutoStartStudioCall(stage: StudioCallStage, autoStartedSeq: number, callSeq: number): boolean {
  return stage === 'ready' && callSeq > 0 && autoStartedSeq !== callSeq;
}

export function resolveStudioCallVoiceActivity(live: LiveView): { activity: StudioCallVoiceActivity; summary: string } {
  const summary = (live.heard || live.pending || live.caption || live.lastHeard || '').trim();
  if (live.muted) return { activity: 'muted', summary };
  if (live.output === 'speaking') return { activity: 'speaking', summary };
  if (live.output === 'buffering') return { activity: 'buffering', summary };
  if (live.thinking) return { activity: 'thinking', summary };
  if (live.input === 'recognizing') return { activity: 'recognizing', summary };
  if (live.input === 'sending') return { activity: 'sending', summary };
  if (live.input === 'capturing') return { activity: 'capturing', summary };
  return { activity: 'listening', summary };
}

export type StudioCallDialInput = {
  member: StudioMember;
  chatAliases?: ReadonlyMap<string, string> | null;
  externalSnapshot?: StudioExternalSnapshot | null;
  resolvedNetworkId?: string | null;
  departmentName?: string | null;
  cfgNetworkId?: string | null;
};

export type StudioCallIntent =
  | { kind: 'blocked' }
  | { kind: 'focus'; current: StudioCallTarget }
  | { kind: 'confirmSwitch'; current: StudioCallTarget; next: StudioCallTarget }
  | { kind: 'dial'; nextState: StudioCallControllerState };

function buildStudioCallTarget(input: StudioCallDialInput, alias: string): StudioCallTarget {
  return {
    nodeId: input.member.nodeId,
    alias,
    displayName: input.member.displayName,
    departmentName: input.departmentName ?? input.member.groupName ?? null,
    code: input.member.code ?? null,
    avatarUrl: input.member.avatarUrl ?? null,
    networkId: input.resolvedNetworkId?.trim() || input.cfgNetworkId?.trim() || null,
  };
}

export function dialStudioNode(
  prev: StudioCallControllerState,
  input: StudioCallDialInput,
): StudioCallControllerState {
  const alias = resolveStudioCallAlias(input.member, input.chatAliases, input.externalSnapshot);
  if (!alias) return prev;
  // #6851: clicking the already-active call node must never increment callSeq or remount the live session.
  // #6852: when status === 'failed', allow immediate retry on the same node.
  if (prev.active && !prev.ended && prev.status !== 'failed' && prev.target?.nodeId === input.member.nodeId) return prev;
  return {
    active: true,
    status: 'dialing',
    callSeq: prev.callSeq + 1,
    target: buildStudioCallTarget(input, alias),
    ended: null,
  };
}

/**
 * #6851 — Unified Studio call entry guard:
 * - active same node (dialing/connected) -> focus existing call dock (never increment callSeq / never redial)
 * - active different node (dialing/connected) -> request user confirmation before ending current call A and calling B
 * - idle / ended / failed -> dial (or retry) immediately
 */
export function resolveStudioCallIntent(
  prev: StudioCallControllerState,
  input: StudioCallDialInput,
): StudioCallIntent {
  const alias = resolveStudioCallAlias(input.member, input.chatAliases, input.externalSnapshot);
  if (!alias) return { kind: 'blocked' };
  if (prev.active && !prev.ended && prev.status !== 'failed' && prev.target) {
    if (prev.target.nodeId === input.member.nodeId) {
      return { kind: 'focus', current: prev.target };
    }
    return {
      kind: 'confirmSwitch',
      current: prev.target,
      next: buildStudioCallTarget(input, alias),
    };
  }
  return { kind: 'dial', nextState: dialStudioNode(prev, input) };
}

export function confirmSwitchStudioCall(
  prev: StudioCallControllerState,
  next: StudioCallTarget,
): StudioCallControllerState {
  if (prev.active && !prev.ended && prev.status !== 'failed' && prev.target?.nodeId === next.nodeId) return prev;
  return { active: true, status: 'dialing', callSeq: prev.callSeq + 1, target: next, ended: null };
}

export function hangupStudioNode(
  prev: StudioCallControllerState,
  info?: { callSeq?: number; since?: number; outcome?: CallExit; now?: number },
): StudioCallControllerState {
  if (!prev.target) return prev;
  if (info?.callSeq !== undefined && info.callSeq !== prev.callSeq) return prev;
  const now = info?.now ?? Date.now();
  return {
    active: false,
    status: 'ended',
    callSeq: prev.callSeq,
    target: prev.target,
    ended: {
      durationMs: info?.since && info.since > 0 ? Math.max(0, now - info.since) : 0,
      outcome: info?.outcome,
      endedAt: now,
    },
  };
}

export function redialStudioNode(prev: StudioCallControllerState): StudioCallControllerState {
  if (!prev.target) return prev;
  return { active: true, status: 'dialing', callSeq: prev.callSeq + 1, target: prev.target, ended: null };
}

export function dismissStudioCall(prev: StudioCallControllerState): StudioCallControllerState {
  return { active: false, status: 'idle', callSeq: prev.callSeq, target: null, ended: null };
}
