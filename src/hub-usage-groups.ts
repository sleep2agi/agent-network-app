import { rankUsage, type Counts, type RankedUsageRow, type UsageDirectory, type UsageSummary } from './hub-usage-model';

export type UsageAxis = 'team' | 'org';
export type UsageView = UsageAxis | 'node';
export type UsageSelection = Record<UsageAxis, string | null>;
export const allUsage: UsageSelection = { team: null, org: null };
type Group = {
  id: string; name: string; parent_id: string | null; sort: number;
  members?: readonly { node_id: string }[];
};
type Choice = { key: string; name: string; path: string; parent: string | null; count: number };
export type UsageTree = { choices: Map<string, Choice>; paths: Map<string, string[]> };
export type UsageTeams = Partial<Record<UsageAxis, UsageTree>>;
export type UsageItem = RankedUsageRow & { group?: { key: string; reported: number; size: number } };

// The team leader need not belong to the team. Departments are assigned to
// agents, not inferred from the human owner. Never match by display name.
export function usageTree(
  axis: UsageAxis, groups: readonly Group[], directory: UsageDirectory, network: string, rows: readonly RankedUsageRow[],
  names: { unassigned: string; unknown: string; direct: string },
): UsageTree {
  const choices = new Map<string, Choice>();
  const paths = new Map<string, string[]>();
  const byId = new Map(groups.map(g => [g.id, g]));
  const memberOf = new Map<string, string | null | undefined>();
  const children = new Set(groups.map(g => g.parent_id));
  const known = new Set<string>();
  for (const n of directory) {
    if (!n?.node_id || (n.network_id != null && n.network_id !== network)) continue;
    known.add(n.node_id);
    if (axis === 'org') memberOf.set(n.node_id, n.department_id);
  }
  if (axis === 'team') {
    for (const g of groups) for (const member of g.members ?? []) {
      const id = member.node_id;
      // A conflicting snapshot still contributes once to the network.
      memberOf.set(id, memberOf.has(id) && memberOf.get(id) !== g.id ? undefined : g.id);
    }
  }
  const branches = new Map<string, string[]>();
  const trail = (group: Group) => {
    const result: Group[] = [];
    const seen = new Set<string>();
    let cursor: Group | undefined = group;
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      result.unshift(cursor);
      cursor = cursor.parent_id ? byId.get(cursor.parent_id) : undefined;
    }
    return result;
  };
  // Keep branches together in the picker even if every team's first child has sort = 0.
  const trails = groups.map(trail).sort((a, b) => {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      if (a[i].id === b[i].id) continue;
      return a[i].sort - b[i].sort || a[i].name.localeCompare(b[i].name) || a[i].id.localeCompare(b[i].id);
    }
    return a.length - b.length;
  });
  for (const parents of trails) {
    const g = parents[parents.length - 1];
    const keys = parents.map(p => 'group:' + p.id);
    const key = 'group:' + g.id;
    const path = parents.map(p => p.name).join(' / ');
    choices.set(key, { key, name: g.name, path, parent: keys[keys.length - 2] ?? null, count: 0 });
    if (children.has(g.id)) {
      const direct = 'direct:' + g.id;
      choices.set(direct, { key: direct, name: g.name + ' · ' + names.direct, path: path + ' / ' + names.direct, parent: key, count: 0 });
      keys.push(direct);
    }
    branches.set(g.id, keys);
  }
  for (const row of rows) {
    const id = memberOf.has(row.id) ? memberOf.get(row.id) : axis === 'team' && known.has(row.id) ? null : undefined;
    // An older Hub, a missing directory row, or a dangling reference is
    // different from a node that the Hub explicitly says is unassigned.
    const leaf = id === null ? 'unassigned' : 'unknown';
    const path = (id && branches.get(id)) || [leaf];
    if (!choices.has(path[0])) {
      choices.set(leaf, { key: leaf, name: names[leaf], path: names[leaf], parent: null, count: 0 });
    }
    paths.set(row.id, path);
    for (const key of path) choices.get(key)!.count++;
  }
  return { choices, paths };
}

export function scopeUsage(report: UsageSummary, trees: UsageTeams, selection: UsageSelection): UsageSummary {
  if (!selection.org && !selection.team) return report;
  const selected = (id: string, axis: UsageAxis) => {
    const key = selection[axis];
    return !key || trees[axis]?.paths.get(id)?.includes(key);
  };
  return rankUsage(report.rows.filter(r => selected(r.id, 'org') && selected(r.id, 'team')));
}

// A picker's options replace only one axis. Their counts must still reflect
// the other filter. Zero-result options stay visible and can be cleared.
export function matchingCounts(trees: UsageTeams, selection: UsageSelection, axis: UsageAxis) {
  const other = axis === 'team' ? 'org' : 'team';
  const selected = selection[other];
  if (!selected) return null;
  const counts = new Map<string, number>();
  for (const [id, path] of trees[axis]?.paths ?? []) {
    if (!trees[other]?.paths.get(id)?.includes(selected)) continue;
    for (const key of path) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

// Show disjoint child rollups, plus direct members of a selected parent.
// Each displayed number maps to the same population when opened.
export function groupUsage(report: UsageSummary, tree: UsageTree, parent: string | null): UsageItem[] {
  const buckets = new Map<string, { reported: number; size: number; counts: Counts }>();
  for (const row of report.rows) {
    const path = tree.paths.get(row.id);
    if (!path || (parent && !path.includes(parent))) continue;
    const key = parent ? path[path.indexOf(parent) + 1] ?? parent : path[0];
    const bucket = buckets.get(key) ?? { reported: 0, size: 0, counts: { input: 0, output: 0, cache: 0, turns: 0, total: 0 } };
    bucket.size++;
    if (row.counts) {
      bucket.reported++;
      for (const k of ['input', 'output', 'cache', 'turns'] as const) bucket.counts[k] += row.counts[k];
      bucket.counts.total = bucket.counts.input + bucket.counts.output + bucket.counts.cache;
    }
    buckets.set(key, bucket);
  }
  return rankUsage(Array.from(buckets, ([key, bucket]) => ({
    id: key, alias: '', name: tree.choices.get(key)!.name, counts: bucket.reported ? bucket.counts : null,
  }))).rows.map(row => {
    const { reported, size } = buckets.get(row.id)!;
    return { ...row, group: { key: row.id, reported, size } };
  });
}
