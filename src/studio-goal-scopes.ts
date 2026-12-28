import { canEditOrgGoal, ORG_ROOT_SCOPE_ID as ROOT, type OrgGoalsSnapshot } from './org-goals';
import type { Department } from './org-model';

export function studioGoalScopes(snapshot: OrgGoalsSnapshot, departments: Department[], admin: boolean) {
  const depts = new Map(departments.map(d => [d.id, d]));
  return Array.from(new Set([ROOT, ...depts.keys(), ...Object.keys(snapshot.departments)])).filter(scopeId => {
    const summary = scopeId === ROOT ? snapshot.root : snapshot.departments[scopeId];
    return summary?.goal || summary?.has_doc || canEditOrgGoal({ scopeId, summary, dept: depts.get(scopeId), canManageStructure: admin });
  });
}
