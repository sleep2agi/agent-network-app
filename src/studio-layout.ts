import type { StudioCanvasNode, StudioTopologyLayout } from './studio-canvas-model';

/** Minimum accessible touch target dimension (px) for Studio call/hangup controls (#6855). */
export const STUDIO_CALL_TOUCH_TARGET = 44;

/** Minimum gap (px) between Studio call actions (e.g. hangup vs chat) (#6855). */
export const STUDIO_CALL_ACTION_GAP = 8;

/**
 * #6855 — On dense canvases under touch or compact viewports (e.g. 390×844 phone, 840×590 tablet/split),
 * tapping a canvas card prioritizes selecting the member and reusing the HUD ≥44px call button instead
 * of crowding 22–28px mini call icons inside node cards where edge taps easily mis-dial or touch neighbors.
 */
export function shouldSeparateCanvasCallAction(width: number, height: number, isTouch?: boolean): boolean {
  if (isTouch) return true;
  if (width <= 0 || height <= 0) return false;
  return width <= 900 || height <= 620;
}

/** Measure the workspace after the navigation rail, window controls and split panes. */
export function studioLayout(width: number, height: number) {
  // Unfolded foldables (~760–1040 × 535–685 dp window, leaving ~620–960 × 470–630 dp
  // beside the left rail and system insets) share the desktop wide workspace. Portrait
  // phones / folded cover screens (< 620 dp wide) and landscape phones (< 460 dp tall)
  // keep the compact three-tab mobile layout.
  const wide = width >= 620 && height >= 460;
  const side = !wide
    ? 0
    : width >= 1536
      ? 448
      : width >= 912
        ? Math.max(308, Math.round(width * 0.29))
        : width >= 720
          ? Math.max(256, Math.round(width * 0.30))
          : Math.max(224, Math.round(width * 0.34));
  const boardRows = height >= 744 ? 2 : 1;
  return { wide, side, boardRows };
}

export function studioGroupName(id: string | null, names: ReadonlyMap<string, string>, ungrouped: string) {
  return id && id !== 'grp-unassigned' ? names.get(id)?.trim() || ungrouped : ungrouped;
}

// Recent activity groups people by the paths between them. The same lane
// can contain members of several departments, even if their names match.
export function studioLaneTitle(
  nodes: readonly Pick<StudioCanvasNode, 'groupId'>[],
  names: ReadonlyMap<string, string>, mixed: string, ungrouped: string,
) {
  const ids = new Set(nodes.map(node => node.groupId || null));
  const labels = [...ids].map(id => studioGroupName(id, names, ungrouped));
  if (ids.size <= 1) return labels[0] || ungrouped;
  if (labels.length !== 2 || labels[0] === labels[1]) return mixed;
  return `${mixed} · ${labels.join(' / ')}`;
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

// Keep pagination and the stage stable even on the last, partially filled page.
export function studioBoardShelf(rows: number, selected: boolean, preview = false) {
  const card = preview ? 86 : 54;
  const header = 1 + 12 + 30 + 6; // divider, padding, toolbar and gap
  return { card, height: header + rows * card + (rows - 1) * 8 + (selected ? 58 + 6 : 0) };
}

// Size a docked team board by its unfiltered contents. A filter or a search
// must not move the map underneath the pointer while the user types.
export function studioTeamBoard(width: number, rows: number, total: number) {
  const { columns } = studioBoardPage(width, 1, total, 0);
  return { rows: total <= columns ? 1 : rows, inline: total === 1 && width >= 580 };
}

// 12px insets and 8px gaps. Floor fractional widths so Windows display scaling
// cannot push the last column onto an invisible third row.
export function studioBoardPage(width: number, rows: number, length: number, anchor: number, teamCardCount?: number, preview = false) {
  const content = Math.max(1, width - 24);
  // A small team can use the whole strip. Keep the unfiltered column count while searching.
  // The panorama opens with room for two lines of text. The user can switch
  // to the dense two-row grid; the anchor always identifies the same task.
  const stride = preview ? 254 : 157;
  const columns = Math.max(1, Math.min(5, teamCardCount ?? 5, Math.floor((content + 8) / stride)));
  const cardWidth = Math.floor((content - (columns - 1) * 8) / columns);
  const perPage = columns * rows;
  const pages = Math.max(1, Math.ceil(length / perPage));
  const current = Math.min(Math.max(0, Math.floor(anchor / perPage)), pages - 1);
  return { columns, cardWidth, perPage, pages, current };
}
