import type { StudioTopologyLayout } from './studio-canvas-model';

/** Measure the workspace after the navigation rail, window controls and split panes. */
export function studioLayout(width: number, height: number) {
  const wide = width >= 912 && height >= 636;
  const side = wide ? Math.min(384, Math.max(308, Math.round(width * 0.29))) : 0;
  const boardRows = height >= 744 ? 2 : 1;
  return { wide, side, boardRows };
}

// Bounded first paint for a large organization. Preserve real links and directions.
// The complete graph remains available in the adjacent tab.
export function studioOverview(topology: StudioTopologyLayout, targetId?: string | null) {
  const nodes = new Map(topology.allNodes.map(node => [node.nodeId, node]));
  const incident = new Map<string, Set<string>>();
  const links = topology.links.filter(link => link.action !== 'hierarchy');
  const connect = (a: string, b: string) => {
    if (!incident.has(a)) incident.set(a, new Set());
    incident.get(a)!.add(b);
  };
  for (const link of links) {
    connect(link.fromNodeId, link.toNodeId);
    connect(link.toNodeId, link.fromNodeId);
  }
  let focus = targetId ? nodes.get(targetId) : undefined;
  if (!focus) {
    for (const [id, neighbors] of incident) {
      if (!focus || neighbors.size > (incident.get(focus.nodeId)?.size ?? 0)) focus = nodes.get(id);
    }
  }
  const active = topology.allNodes.filter(n => n.isWorkingLive || n.member.status === 'working');
  focus ??= active[0] ?? topology.hub?.node ?? topology.allNodes[0];
  const ids = new Set<string>();
  if (focus) {
    ids.add(focus.nodeId);
    const take = (id: string) => { if (ids.size < 7 && nodes.has(id)) ids.add(id); };
    incident.get(focus.nodeId)?.forEach(take);
    if (!targetId || !nodes.has(targetId)) {
      incident.forEach((_, id) => take(id));
      active.forEach(n => take(n.nodeId));
      if (ids.size === 1) topology.allNodes.forEach(n => take(n.nodeId));
    }
  }
  const visible = [...ids].map(id => nodes.get(id)!);
  return {
    visible,
    links: links.filter(link => ids.has(link.fromNodeId) && ids.has(link.toNodeId)),
  };
}
