// Organization goals are a network-wide read model, separate from editable project docs.
import type { OrgGoalsSnapshot } from './org-goals';
import type { Department } from './org-model';

export type BoardGoal = {
  scope_id: string;
  name: string;
  path: string[];
  goal: string | null;
  has_doc: boolean;
  updated_at: string | null;
};
export type BoardGoals = {
  entries: BoardGoal[];
  // Hints only. They're scoped to the exact project id and name in this response.
  hints: Map<string, { name: string; ids: string[] }>;
};
type Project = { id: string; name: string };
type Hint = Project & { orgGoalScopeIds?: unknown };

export function boardGoalsFromCatalog(raw: unknown, projects: readonly Hint[]): BoardGoals | undefined {
  if (!Array.isArray(raw)) return undefined;
  const entries: BoardGoal[] = [];
  const seen = new Set<string>();
  for (const row of raw) {
    if (!row || typeof row.scope_id !== 'string' || !/^[\w-]{1,64}$/.test(row.scope_id)
        || seen.has(row.scope_id) || typeof row.name !== 'string' || !row.name.trim()) continue;
    const goal = typeof row.goal === 'string' ? row.goal.trim() || null : null;
    if (!goal && row.has_doc !== true) continue;
    const path = Array.isArray(row.path) && row.path.every((p: unknown) => typeof p === 'string') ? row.path : [];
    seen.add(row.scope_id);
    entries.push({ scope_id: row.scope_id, name: row.name, path, goal,
      has_doc: row.has_doc === true, updated_at: typeof row.updated_at === 'string' ? row.updated_at : null });
  }
  const hints: BoardGoals['hints'] = new Map();
  for (const p of projects) {
    if (p && Array.isArray(p.orgGoalScopeIds)) {
      hints.set(p.id, { name: p.name, ids: p.orgGoalScopeIds.filter(id => seen.has(id)) });
    }
  }
  return { entries, hints };
}

// Existing Hubs have /org-goals and /departments but no catalog projection yet.
// Do not use member placement, a matching alias or project permissions as an ID.
export function legacyBoardGoals(snapshot: OrgGoalsSnapshot, departments: readonly Department[], projects: readonly Project[]): BoardGoals {
  const byId = new Map(departments.map(d => [d.id, d]));
  const byName = new Map<string, string | null>();
  const path = (id: string) => {
    let dept = byId.get(id);
    const chain: Department[] = [];
    while (dept && !chain.includes(dept)) {
      chain.push(dept);
      dept = dept.parent_id ? byId.get(dept.parent_id) : undefined;
    }
    return chain.reverse();
  };
  const rows: BoardGoal[] = [{ ...snapshot.root, name: 'root', path: [] }];
  for (const d of departments) {
    byName.set(d.name, byName.has(d.name) ? null : d.id);
    const row = snapshot.departments[d.id];
    if (row && row.scope_id === d.id && (row.goal || row.has_doc)) {
      rows.push({ ...row, name: d.name, path: path(d.id).map(p => p.name) });
    }
  }
  return boardGoalsFromCatalog(rows, projects.map(p => ({
    ...p, orgGoalScopeIds: ['root', ...path(byName.get(p.name) ?? '').map(d => d.id)],
  })))!;
}

export function orderBoardGoals(data: BoardGoals, project?: Project) {
  const hint = project && data.hints.get(project.id);
  const byId = new Map(data.entries.map(g => [g.scope_id, g]));
  const ids = hint && hint.name === project?.name ? hint.ids : [];
  const preferred = [...new Set([...ids].reverse().concat('root'))]
    .map(id => byId.get(id)).filter((g): g is BoardGoal => !!g);
  const ordered = [...preferred, ...data.entries.filter(g => !preferred.includes(g))];
  return { ordered, primary: preferred[0] ?? (ordered.length === 1 ? ordered[0] : null) };
}
