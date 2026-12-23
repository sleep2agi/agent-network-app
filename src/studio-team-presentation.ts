import type { Department } from './org-model';

// A Studio caption and a visual neighbor, never a new department, owner or reporting edge.
// Only match the complete, unambiguous sibling pair in the visible organization.
export function studioGatewayPair(departments: readonly Department[]) {
  const roots = departments.filter(d => !d.parent_id && d.name.trim() === 'TMAI');
  if (roots.length !== 1) return null;
  const siblings = departments.filter(d => d.parent_id === roots[0].id);
  const work = siblings.filter(d => d.name.trim() === 'TMWork');
  const gateway = siblings.filter(d => /^(?:TMAI网关|大模型网关)(?:团队)?$/.test(d.name.trim()));
  if (work.length !== 1 || gateway.length !== 1 || work[0].id === gateway[0].id) return null;
  return { work: work[0].id, gateway: gateway[0].id, caption: '大模型网关' };
}

type Pair = ReturnType<typeof studioGatewayPair>;

/** Reorder a view's own list of siblings without modifying Hub sort values. */
export function placeStudioSiblings<T extends { id: string | null }>(rows: T[], pair: Pair) {
  if (!pair) return;
  const source = rows.findIndex(row => row.id === pair.gateway);
  const target = rows.findIndex(row => row.id === pair.work);
  if (source < 0 || target < 0 || source === target + 1) return;
  const [item] = rows.splice(source, 1);
  rows.splice(source < target ? target : target + 1, 0, item);
}
