import type { OrgLiveFlowEvent, OrgLiveFlowEdge } from './org-live-flow';

// Hub task addressing stays requester → worker even in a final reply.
// Only apply this to Hub records. External MES events already carry direction.
export function hubReturn(status: string) {
  return /^(?:replied|completed|done|merged?)$/i.test(status);
}

export function hubHandoff(ev: OrgLiveFlowEvent) {
  const returned = hubReturn(ev.status);
  const result = ev.deliverables.find(d => d.source === 'reply')
    ?? ev.deliverables.find(d => !d.source && (returned || d.kind !== 'file'));
  return {
    returned,
    fromId: returned ? ev.to_node_id : ev.from_node_id,
    toId: returned ? ev.from_node_id : ev.to_node_id,
    fromName: returned ? ev.to_name : ev.from_name,
    toName: returned ? ev.from_name : ev.to_name,
    result,
  };
}

export function edgeDelivery(edge: OrgLiveFlowEdge) {
  return hubReturn(edge.latest_status) && edge.count === 1
    && (edge.reply_deliverable_count ?? edge.deliverable_count) > 0;
}

// Edge counts include the detailed events above. Don't draw a second line
// for the same task, or portray an older file in that aggregate as a new one.
export function uncoveredEdges(events: readonly OrgLiveFlowEvent[], edges: readonly OrgLiveFlowEdge[]) {
  const ids = new Set(events.map(ev => ev.task_id));
  return edges.filter(edge => !ids.has(edge.latest_task_id));
}
