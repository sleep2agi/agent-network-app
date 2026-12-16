// This is a per-session extension, never a default model binding. There are
// no config reads on launch. Only an authenticated user stream can opt in.
import type { HubConfig } from './api';

export const scenes = ['assignment', 'group', 'skill', 'review'] as const;
export type Scene = typeof scenes[number];
export const engines = ['local', 'jev', 'gemini'] as const;
export type Engine = typeof engines[number];
type Features = Record<Scene, boolean>;
export type Active = { revision: string; engine: Engine; features: Features };
export type Settings = Omit<Active, 'revision'> & {
  revision: string | null; installed: boolean; enabled: boolean; project: string;
  configured: { jev: boolean; gemini: boolean };
};
export type Candidate = { id: string; label: string; detail: string };
export type Recommendation = { scene: Scene; revision: string; candidate: Candidate | null; count: number; verdict?: 'supported' | 'missing' | 'unclear' };
export type Context = Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>;
type Session = { admin: boolean; revision: string | null; active: Active | null };
const scopeOf = (cfg: Context) => JSON.stringify([cfg.serverUrl.replace(/\/+$/, ''), cfg.networkId, cfg.token]);
const snapshots = new Map<string, Session>();
const listeners = new Set<() => void>();
export function subscribeDecisions(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const decisionSession = (cfg: Context) => snapshots.get(scopeOf(cfg)) ?? null;
export const currentDecisions = (cfg: Context) => decisionSession(cfg)?.active ?? null;
const flags = (value: any): Features | null => {
  if (!value || !scenes.every(k => typeof value[k] === 'boolean')) return null;
  const { assignment, group, skill, review } = value;
  return { assignment, group, skill, review };
};
function publish(cfg: Context, next: Session | null) {
  const key = scopeOf(cfg);
  const last = snapshots.get(key);
  if (next) {
    if (last && next.admin === last.admin && next.revision === last.revision && !!next.active === !!last.active) return;
    snapshots.set(key, next);
    if (snapshots.size > 16) snapshots.delete(snapshots.keys().next().value!);
  } else if (!snapshots.delete(key)) return;
  for (const listener of listeners) listener();
}
export function disconnectDecisions(cfg: Context) { publish(cfg, null); }

export function decisionEvent(cfg: Context, value: unknown) {
  const event = value as any;
  if (!cfg.networkId || event?.network_id !== cfg.networkId) return;
  const hello = event.type === 'connected' && event.user === true;
  const prior = decisionSession(cfg);
  if (!hello && (event.type !== 'decision_plugin_changed' || !prior)) return;
  if (hello && !['admin', 'member'].includes(event.decision_access)) return disconnectDecisions(cfg);
  const admin = hello ? event.decision_access === 'admin' : prior?.admin === true;
  const v = event.decisions;
  const revision = typeof event.decision_revision === 'string' && event.decision_revision || null;
  const features = flags(v?.features);
  const active = revision && v?.revision === revision && engines.includes(v.engine) && features
    ? { revision, engine: v.engine as Engine, features } : null;
  publish(cfg, { admin, revision, active });
}

// A remote change or disconnect may have overtaken an HTTP response. Never
// resurrect an old revision, or grant permissions from a settings response.
export function commitSettings(cfg: Context, before: Session | null, row: Settings) {
  const now = decisionSession(cfg);
  if (!before?.admin || !now?.admin || (now !== before && now.revision !== row.revision)) throw Error('plugin_changed');
  const { revision, engine, features } = row;
  const active = revision && row.enabled && row.installed ? { revision, engine, features } : null;
  publish(cfg, { admin: true, revision, active });
}

export function readSettings(value: any): Settings {
  if (!value?.ok || value.admin !== true) throw Error('permission_denied');
  const row = value.settings;
  const features = flags(row?.features);
  if (!row || typeof row.enabled !== 'boolean' || typeof row.installed !== 'boolean' ||
      (row.installed ? !row.revision || typeof row.revision !== 'string' : row.revision !== null || row.enabled) ||
      !engines.includes(row.engine) || !features || typeof row.project !== 'string' ||
      typeof row.configured?.jev !== 'boolean' || typeof row.configured?.gemini !== 'boolean') throw Error('unsupported');
  const { revision, installed, enabled, engine, project } = row;
  return { revision, installed, enabled, engine, project, features, configured: { jev: row.configured.jev, gemini: row.configured.gemini } };
}

export function readAdvice(value: any, active: Active, scene: Scene): Recommendation {
  if (!value?.ok || value.revision !== active.revision || value.scene !== scene || !active.features[scene]) throw Error('plugin_changed');
  const c = value.candidate;
  if (!Number.isInteger(value.count) || value.count < 0 || value.count > 12 ||
      (c !== null && (!value.count || typeof c?.id !== 'string' || !c.id || typeof c.label !== 'string' || !c.label || typeof c.detail !== 'string')) ||
      (scene === 'review' && !['supported','missing','unclear'].includes(value.verdict))) throw Error('invalid_result');
  const candidate = c && { id: c.id, label: c.label, detail: c.detail };
  return { revision: active.revision, scene, candidate, count: value.count, verdict: scene === 'review' ? value.verdict : undefined };
}
