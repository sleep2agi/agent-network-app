import assert from 'node:assert/strict';
import { boardGoalsFromCatalog, legacyBoardGoals, orderBoardGoals } from './board-org-goals';

const dept = (id: string, name: string, parent_id: string | null = null) =>
  ({ id, name, parent_id, sort: 0, leader_user_id: null, member_count: 0 });
const summary = (scope_id: string, goal: string | null, has_doc = false) =>
  ({ scope_id, goal, has_doc, updated_at: null });
const project = { id: 'p', name: 'Scheduling' };
const tree = [dept('factory', 'Manufacturing'), dept('plan', 'Scheduling', 'factory'), dept('qa', 'Quality')];
const snapshot = {
  network_id: 'net', root: summary('root', 'On-time deliveries'),
  departments: { factory: summary('factory', 'Cut delays', true), qa: summary('qa', null, true), plan: summary('plan', null) },
};
const legacy = legacyBoardGoals(snapshot, tree, [project]);
const modern = boardGoalsFromCatalog(legacy.entries, [
  { ...project, orgGoalScopeIds: ['root', 'missing', 'factory'] },
])!;
for (const data of [modern, legacy]) {
  assert.equal(orderBoardGoals(data).primary?.scope_id, 'root');
  const result = orderBoardGoals(data, project);
  assert.equal(result.primary?.goal, 'Cut delays');
  assert.deepEqual(result.ordered.map(g => g.scope_id), ['factory', 'root', 'qa']);
  assert.deepEqual(result.ordered[2].path, ['Quality']);
  assert.equal(orderBoardGoals(data, { ...project, name: 'Other' }).primary?.scope_id, 'root');
  assert.equal(orderBoardGoals(data, { ...project, id: 'other' }).primary?.scope_id, 'root');
}
const unassigned = { ...snapshot, root: summary('root', null) };
const ambiguous = legacyBoardGoals(unassigned, [...tree, dept('second', project.name)], [project]);
assert.equal(orderBoardGoals(ambiguous, project).primary, null);
assert.equal(orderBoardGoals(ambiguous).ordered.length, 2);
assert.equal(legacyBoardGoals(snapshot, [], []).entries.length, 1);
assert.equal(boardGoalsFromCatalog(undefined, []), undefined);
assert.deepEqual(boardGoalsFromCatalog([], [])?.entries, []);
assert.deepEqual(boardGoalsFromCatalog([null, { ...modern.entries[0], scope_id: '../other' },
  ...modern.entries, ...modern.entries], [])?.entries, modern.entries);
const edited = legacyBoardGoals({ ...snapshot, departments: { ...snapshot.departments, plan: summary('plan', 'New') } }, tree, [project]);
assert.deepEqual(orderBoardGoals(edited, project).primary?.path, ['Manufacturing', 'Scheduling']);
assert.equal(orderBoardGoals(legacyBoardGoals(unassigned, [], []), project).primary, null);
console.log('PASS board goals — whole network, hierarchy, document only, rename, duplicates and clear');
