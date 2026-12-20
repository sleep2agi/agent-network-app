// Count starts, never use the number of working sessions or loaded chat rows.
export type Totals = { executing: number; queued: number; waiting: number };
type NodeTotal = Totals & { alias: string; node_id: string | null };
export type ExecutionSummary = Totals & {
  version: 1; network_id: string; target: string | null; restricted: boolean; partial: boolean;
  nodes: NodeTotal[];
};
export type ObservedExecution = ExecutionSummary & { observedAt: number };
export type MemberKey = { alias: string; nodeId: string };
const valid = (v: number) => Number.isSafeInteger(v) && v >= 0 && v <= 4096;
const validTotals = (v: Totals) => v && valid(v.executing) && valid(v.queued) && valid(v.waiting);
function sum(rows: NodeTotal[]) {
  const result = { executing: 0, queued: 0, waiting: 0 };
  for (const row of rows) {
    result.executing += row.executing;
    result.queued += row.queued;
    result.waiting += row.waiting;
  }
  return result;
}

export function readExecution(raw: unknown, network: string | null | undefined, target: string | null): ExecutionSummary | null {
  const v = raw as ExecutionSummary | undefined;
  if (!network || !v || v.version !== 1 || v.network_id !== network || v.target !== target ||
      !Array.isArray(v.nodes) || v.nodes.length > 4096 || typeof v.partial !== 'boolean' || typeof v.restricted !== 'boolean' ||
      !validTotals(v)) return null;
  const ids = new Set<string>();
  for (const row of v.nodes) {
    if (!validTotals(row) || typeof row.alias !== 'string' || !row.alias.trim() ||
        !(row.node_id === null || typeof row.node_id === 'string' && row.node_id.trim()) ||
        (target !== null && target !== row.alias)) return null;
    const id = JSON.stringify([row.alias, row.node_id]);
    if (ids.has(id)) return null;
    ids.add(id);
  }
  const total = sum(v.nodes);
  return total.executing === v.executing && total.waiting === v.waiting && total.queued === v.queued ? v : null;
}

/** Filter by the receiver, never by the sender of a cross-team handoff. */
export function scopeExecution(v: ObservedExecution | null, members?: readonly MemberKey[]): ObservedExecution | null {
  if (!v || !members) return v;
  const ids = new Set(members.map(m => m.nodeId));
  const aliases = new Set(members.map(m => m.alias));
  const nodes = v.nodes.filter(row => row.node_id ? ids.has(row.node_id) : aliases.has(row.alias));
  return { ...v, nodes, ...sum(nodes) };
}

type Traffic = Record<string, unknown>;
/** A burst of tool detail for one execution must not trigger a read per step. */
export function executionWake(target: string | null) {
  const started = new Set<string>();
  return (e: Traffic): boolean => {
    const id = e.task_id;
    if (e.type === 'new_reply' || e.type === 'task_cancelled' || e.type === 'task_failed') {
      if (typeof id === 'string') started.delete(id);
      return !target || !e.from || e.from === target || e.to === target;
    }
    if (target && e.to !== target) return false;
    if (e.type === 'new_task' || e.type === 'task_created') return true;
    if (e.type !== 'task_stage' || typeof id !== 'string' || !id) return false;
    if (e.queue) return true;
    if (started.has(id) || (!e.consumed_at && e.stage !== 'thinking' && e.stage !== 'tool' && e.stage !== 'responding')) return false;
    if (started.size >= 512) started.delete(started.values().next().value!);
    started.add(id);
    return true;
  };
}
