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
}>;
export type UsageSummary = { rows: UsageRow[]; totals: Counts; reported: number };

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
  return { input, output, total: input + output, cache: count(row.cache_read_tokens ?? 0), turns: count(row.turns ?? 0) };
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

export function summarizeUsage(reports: readonly UsageRow[], directory: UsageDirectory, networkId: string): UsageSummary {
  const byId = new Map(reports.map(row => [row.id, row]));
  for (const node of directory) {
    const id = clean(node?.node_id);
    if (!id || (node.network_id != null && clean(node.network_id) !== networkId)) continue;
    const previous = byId.get(id);
    byId.set(id, { id, alias: clean(node.alias) || previous?.alias || '', name: clean(node.node_name), counts: previous?.counts ?? null });
  }
  const rows = [...byId.values()];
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

export function visibleUsageRows(rows: readonly UsageRow[], search: string, ascending: boolean): UsageRow[] {
  const query = search.trim().toLowerCase();
  return rows.filter(row => !query || [row.name, row.alias, row.id].some(s => s.toLowerCase().includes(query)))
    .sort((a, b) => {
      if (!!a.counts !== !!b.counts) return a.counts ? -1 : 1;
      const diff = (a.counts?.total ?? 0) - (b.counts?.total ?? 0);
      return (ascending ? diff : -diff) || (a.name || a.alias || a.id).localeCompare(b.name || b.alias || b.id);
    });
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
