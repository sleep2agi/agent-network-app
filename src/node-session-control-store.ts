/**
 * #6149 — Scoped state & concurrency-lock store for OpenCode original-session control.
 *
 * Because `NodeSessionControl` now lives inside `ChatInfoPanel` (which unmounts its
 * content when the drawer or mobile modal closes), holding `busy`, `locked`, `unknown`,
 * or `state` in local component state would let closing and reopening the panel bypass
 * an in-flight request or an unknown-outcome lock.
 *
 * Keying strictly by `(serverUrl, token, network_id, node_id, session_id)` guarantees:
 *   1. Closing & reopening ChatInfoPanel NEVER bypasses an in-flight request or `unknown` lock.
 *   2. Switching Hub / account / network / node / session NEVER bleeds state across sessions.
 *   3. Opening ChatInfoPanel NEVER auto-triggers any request.
 *   4. In-flight mutations finish polling their receipt even while the panel is closed.
 */
import type { HubConfig } from './api';
import {
  canBackgroundSession,
  runSessionControl,
  type SessionControlResult,
  type SessionControlState,
  type SessionControlTarget,
} from './node-session-control';

export interface SessionControlRecord {
  state: SessionControlState | null;
  readAt: number;
  busy: 'state' | 'background' | null;
  notice: string;
  unknown: boolean;
  locked: boolean;
}

const EMPTY_RECORD: SessionControlRecord = Object.freeze({
  state: null,
  readAt: 0,
  busy: null,
  notice: '',
  unknown: false,
  locked: false,
});

const MAX_RECORDS = 128;

interface Entry {
  record: SessionControlRecord;
  touchedAt: number;
}

const entries = new Map<string, Entry>();
const listeners = new Map<string, Set<() => void>>();

export function sessionControlScopeKey(
  cfg: Pick<HubConfig, 'serverUrl' | 'token'>,
  target: SessionControlTarget,
): string {
  return JSON.stringify([
    cfg.serverUrl,
    cfg.token,
    target.network_id,
    target.node_id,
    target.session_id ?? '',
  ]);
}

function pruneIfNeeded() {
  if (entries.size <= MAX_RECORDS) return;
  let oldestKey: string | null = null;
  let oldestAt = Infinity;
  for (const [k, v] of entries) {
    // Never evict an active in-flight lock or a sticky unknown-outcome lock.
    if (v.record.locked || v.record.unknown) continue;
    if (v.touchedAt < oldestAt) {
      oldestAt = v.touchedAt;
      oldestKey = k;
    }
  }
  if (oldestKey !== null) entries.delete(oldestKey);
}

function writeRecord(scopeKey: string, next: SessionControlRecord, nowMs: number) {
  entries.set(scopeKey, { record: next, touchedAt: nowMs });
  pruneIfNeeded();
  const subs = listeners.get(scopeKey);
  if (!subs) return;
  for (const fn of [...subs]) fn();
}

export function getSessionControlRecord(scopeKey: string): SessionControlRecord {
  return entries.get(scopeKey)?.record ?? EMPTY_RECORD;
}

export function subscribeSessionControl(scopeKey: string, listener: () => void): () => void {
  let set = listeners.get(scopeKey);
  if (!set) {
    set = new Set();
    listeners.set(scopeKey, set);
  }
  set.add(listener);
  return () => {
    const cur = listeners.get(scopeKey);
    if (!cur) return;
    cur.delete(listener);
    if (cur.size === 0) listeners.delete(scopeKey);
  };
}

export interface ExecuteSessionControlOptions {
  translate: (key: string) => string;
  now?: () => number;
  run?: typeof runSessionControl;
}

/**
 * Execute a scoped read (`mutation = false`) or background (`mutation = true`) operation.
 * Returns `false` immediately without sending any network traffic if the scope is already
 * locked, or if a mutation is attempted while `unknown` is latched or the cached capability
 * is absent/stale.
 */
export async function executeSessionControl(
  cfg: HubConfig,
  target: SessionControlTarget,
  mutation: boolean,
  options: ExecuteSessionControlOptions,
): Promise<boolean> {
  const now = options.now ?? Date.now;
  const run = options.run ?? runSessionControl;
  const scopeKey = sessionControlScopeKey(cfg, target);
  const current = getSessionControlRecord(scopeKey);

  if (
    current.locked
    || (mutation && (current.unknown || !canBackgroundSession(current.state, current.readAt, now())))
  ) {
    return false;
  }

  const expectedState = mutation ? current.state! : undefined;
  const hadUnknown = current.unknown;
  writeRecord(
    scopeKey,
    {
      state: mutation ? current.state : null,
      readAt: mutation ? current.readAt : 0,
      busy: mutation ? 'background' : 'state',
      notice: hadUnknown ? current.notice : '',
      unknown: hadUnknown,
      locked: true,
    },
    now(),
  );

  let result: SessionControlResult;
  try {
    result = await run(cfg, target, expectedState);
  } catch {
    result = { ok: false, error: mutation ? 'unknown' : 'unavailable' };
  }

  const latest = getSessionControlRecord(scopeKey);
  const nextUnknown = latest.unknown || (!result.ok && result.error === 'unknown');

  if (!result.ok) {
    // Keep `unknown` permanently latched so background writes stay disabled, while still surfacing
    // hard server refusals (`unsupported` / `access` / `changed`) when a read explicitly hits them.
    const surfaceHardRefusal = result.error === 'unsupported' || result.error === 'access' || result.error === 'changed';
    const notice = hadUnknown && !surfaceHardRefusal
      ? latest.notice
      : result.detail
        ? `${options.translate(`sessionControl.error.${result.error}`)}（${result.detail}）`
        : options.translate(`sessionControl.error.${result.error}`);
    writeRecord(
      scopeKey,
      {
        state: null,
        readAt: 0,
        busy: null,
        notice,
        unknown: nextUnknown,
        locked: false,
      },
      now(),
    );
    return true;
  }

  const completedAt = now();
  const nextNotice = nextUnknown
    ? latest.notice
    : result.outcome
      ? options.translate(result.outcome === 'already_idle' ? 'sessionControl.alreadyIdle' : 'sessionControl.processed')
      : '';
  writeRecord(
    scopeKey,
    {
      state: result.state,
      readAt: completedAt,
      busy: null,
      notice: nextNotice,
      unknown: nextUnknown,
      locked: false,
    },
    completedAt,
  );
  return true;
}

export function resetSessionControlStoreForTest() {
  entries.clear();
  listeners.clear();
}
