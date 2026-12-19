export type UsageHours = 24 | 168 | 720;
export interface Counts { input: number; output: number; total: number; cache: number; turns: number }
export interface UsageRow {
  id: string;
  alias: string;
  name: string;
  counts: Counts | null;
}
export type UsageDirectory = ReadonlyArray<{
  node_id: string; alias: string; node_name?: string | null; network_id?: string | null;
  department_id?: string | null;
}>;
export type UsageFilter = 'reported' | 'missing' | 'all';
export type UsageAccessScopeLevel = 'network' | 'scoped';
export interface UsageAccessScope {
  level: UsageAccessScopeLevel;
  visibleNodeCount: number;
}
export type RankedUsageRow = UsageRow & { rank: number | null };
export type UsageSummary = { rows: RankedUsageRow[]; totals: Counts; reported: number };
export type UsageResponse = { rows: UsageRow[]; scope: UsageAccessScope | null };

const clean = (v: unknown) => typeof v === 'string' ? v.trim() : '';
const object = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;

function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('invalid_token_count');
  return value;
}

// A reported all-zero row is meaningful here, even though a chat badge would hide it.
function readCounts(row: Record<string, unknown>): Counts {
  const input = count(row.input_tokens), output = count(row.output_tokens);
  // Hub reports uncached input and cache reads separately. Build the dashboard
  // volume from the three counters, never from a runtime's precomputed total.
  const cache = count(row.cache_read_tokens ?? 0);
  return { input, output, total: input + output + cache, cache, turns: count(row.turns ?? 0) };
}

function checkedPayload(raw: unknown, networkId: string, hours: UsageHours, nodeId?: string) {
  const data = object(raw);
  if (!networkId || !data || data.ok === false || clean(data.network_id) !== networkId ||
      data.since_hours !== hours || clean(data.node_id) !== (nodeId ?? '')) {
    throw new Error('invalid_usage_scope');
  }
  return data;
}

export function parseUsageReport(raw: unknown, networkId: string, hours: UsageHours): UsageRow[] {
  const data = checkedPayload(raw, networkId, hours);
  if (!Array.isArray(data.nodes)) throw new Error('invalid_usage_rows');
  const seen = new Set<string>();
  return data.nodes.map(value => {
    const row = object(value);
    const id = clean(row?.node_id);
    // Hub already groups by node. Reject inconsistent snapshots instead of double counting.
    if (!row || !id || seen.has(id) || (row.network_id != null && clean(row.network_id) !== networkId)) {
      throw new Error('invalid_usage_node');
    }
    seen.add(id);
    return { id, alias: clean(row.alias), name: '', counts: readCounts(row) };
  });
}

export function parseUsageScope(raw: unknown): UsageAccessScope | null {
  const data = object(raw);
  const scope = object(data?.scope);
  if (!scope) return null;
  const level = scope.level;
  if (level !== 'network' && level !== 'scoped') return null;
  const visible = scope.visible_node_count;
  if (typeof visible !== 'number' || !Number.isSafeInteger(visible) || visible < 0) return null;
  return { level, visibleNodeCount: visible };
}

export function parseUsageResponse(raw: unknown, networkId: string, hours: UsageHours): UsageResponse {
  return {
    rows: parseUsageReport(raw, networkId, hours),
    scope: parseUsageScope(raw),
  };
}

export function usageNodeErrorKey(status: number): 'hubUsage.nodeDenied' | 'hubUsage.modelFailed' {
  return status === 401 || status === 403 ? 'hubUsage.nodeDenied' : 'hubUsage.modelFailed';
}

export function summarizeUsage(
  reports: readonly UsageRow[], directory: UsageDirectory, networkId: string, accessScope?: UsageAccessScope | null,
): UsageSummary {
  if (accessScope?.level === 'scoped' && accessScope.visibleNodeCount === 0 && reports.length === 0) {
    return rankUsage([]);
  }
  const byId = new Map(reports.map(row => [row.id, row]));
  for (const node of directory) {
    const id = clean(node?.node_id);
    if (!id || (node.network_id != null && clean(node.network_id) !== networkId)) continue;
    const previous = byId.get(id);
    byId.set(id, { id, alias: clean(node.alias) || previous?.alias || '', name: clean(node.node_name), counts: previous?.counts ?? null });
  }
  return rankUsage([...byId.values()]);
}

// Recompute ranks only when the underlying population changes. Text search,
// sort order and the reporting-status tabs do not change the denominator.
export function rankUsage(population: readonly UsageRow[]): UsageSummary {
  const ordered = [...population].sort((a, b) => {
    if (!!a.counts !== !!b.counts) return a.counts ? -1 : 1;
    return (b.counts?.total ?? 0) - (a.counts?.total ?? 0)
      || (a.name || a.alias || a.id).localeCompare(b.name || b.alias || b.id) || a.id.localeCompare(b.id);
  });
  const rows = ordered.map((r, i) => ({ ...r, rank: r.counts ? i + 1 : null }));
  const totals = { input: 0, output: 0, total: 0, cache: 0, turns: 0 };
  let reported = 0;
  for (const { counts } of rows) {
    if (!counts) continue;
    reported++;
    totals.input += counts.input;
    totals.output += counts.output;
    totals.total += counts.total;
    totals.cache += counts.cache;
    totals.turns += counts.turns;
  }
  return { rows, totals, reported };
}

export function visibleUsageRows(
  rows: readonly RankedUsageRow[], search: string, ascending: boolean, filter: UsageFilter = 'all',
): RankedUsageRow[] {
  const query = search.trim().toLowerCase();
  const reported: RankedUsageRow[] = [];
  const missing: RankedUsageRow[] = [];
  for (const row of rows) {
    if ((filter === 'reported' && !row.counts) || (filter === 'missing' && row.counts)) continue;
    if (query && ![row.name, row.alias, row.id].some(s => s.toLowerCase().includes(query))) continue;
    (row.counts ? reported : missing).push(row);
  }
  // Only reported nodes participate in sorting, including genuine zeroes.
  if (ascending) reported.reverse();
  return reported.concat(missing);
}

const units = {
  zh: [[1e12, ' 万亿'], [1e8, ' 亿'], [1e4, ' 万']],
  en: [[1e15, 'Q'], [1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']],
} as const;

// Keep the compact label to one line. Promote at the rounding boundary
// (e.g. 999.96K → 1M). Calculations and drill-downs always use the integers.
export function compactUsage(value: number, language: 'zh' | 'en'): string {
  const scales = units[language];
  for (const [index, [scale, suffix]] of scales.entries()) {
    if (value < scale) continue;
    const precision = value >= 100 * scale ? 10 : 100;
    const rounded = Math.round(value / (scale / precision)) / precision;
    const next = scales[index - 1];
    if (next && rounded * scale >= next[0]) return '1' + next[1];
    return rounded + suffix;
  }
  return value.toLocaleString('en-US');
}

export function parseUsageModels(raw: unknown, networkId: string, hours: UsageHours, nodeId: string) {
  const data = checkedPayload(raw, networkId, hours, nodeId);
  if (!nodeId || !Array.isArray(data.by_model)) return null;
  return data.by_model.map(value => {
    const row = object(value);
    if (!row || !clean(row.model)) throw new Error('invalid_usage_model');
    return { model: clean(row.model), total: readCounts(row).total };
  }).sort((a, b) => b.total - a.total);
}
