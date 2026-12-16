import { useId, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import Svg, { Circle, Defs, G, Path, Pattern, Polygon, Rect } from 'react-native-svg';
import { StudioOpenArcAvatar } from './StudioTopologyCanvas';
import { useTranslation } from './i18n-react';
import { studioOverview } from './studio-layout';
import type { StudioTopologyLayout } from './studio-canvas-model';
import { pickStudioGroupAccent, STUDIO_PALETTE as P } from './studio-palette';
import { radius } from './theme';
import { Text } from './ui-text';

export default function StudioOverview({ topology, selectedId, onSelect, onClear }: {
  topology: StudioTopologyLayout;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onClear: () => void;
}) {
  const { t } = useTranslation();
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const dots = useId().replace(/[^a-zA-Z0-9]/g, '') + 'studioDots';
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const { visible, links } = useMemo(() => studioOverview(topology, selectedId), [topology, selectedId]);
  const direction = useMemo(() => new Set(links.map(l => JSON.stringify([l.fromNodeId, l.toNodeId]))), [links]);
  const portrait = width < 530;
  const compact = height < 338;
  const tileWidth = Math.floor(Math.min(238, width * (portrait ? 0.3 : 0.266)));
  const groups = useMemo(() => new Map(topology.groups.map((group, index) =>
    [group.id, { name: group.name, accent: pickStudioGroupAccent(index) }])), [topology.groups]);
  const central = visible[0];
  const tileOffsets = useMemo(() => {
    // Incoming and outgoing neighbors flank the most connected participant.
    const incoming = new Set(links.filter(l => l.toNodeId === central?.nodeId).map(l => l.fromNodeId));
    const sorted = visible.slice(1).sort((a, b) => Number(incoming.has(b.nodeId)) - Number(incoming.has(a.nodeId)));
    const split = Math.ceil(sorted.length / 2);
    const positions = new Map<string, { x: number; y: number }>();
    if (central) positions.set(central.nodeId, { x: width / 2, y: height / 2 });
    for (const [side, nodes] of [sorted.slice(0, split), sorted.slice(split)].entries()) {
      nodes.forEach((n, i) => {
        const fraction = (i + 0.5) / nodes.length;
        const inset = portrait ? Math.min(70, height * 0.17) : tileWidth / 2 + width * 0.05;
        positions.set(n.nodeId, portrait
          ? { x: width * fraction, y: side === 0 ? inset : height - inset }
          : { x: side === 0 ? inset : width - inset, y: height * fraction });
      });
    }
    return positions;
  }, [links, central, visible, width, height, portrait, tileWidth]);
  // Use the unused space above and below the focus node for at most two
  // handoffs. Keep their direction, and never infer activity from the org tree.
  const callouts = useMemo(() => {
    if (height < 430 || width < 760 || !central) return [];
    const seen = new Set<string>();
    const names = new Map(visible.map(n => [n.nodeId, n.displayName]));
    return links.flatMap(link => {
      if (!link.label || (link.fromNodeId !== central.nodeId && link.toNodeId !== central.nodeId)) return [];
      const peer = link.fromNodeId === central.nodeId ? link.toNodeId : link.fromNodeId;
      if (seen.size >= 2 || seen.has(peer)) return [];
      seen.add(peer);
      return [{ link, peer, from: names.get(link.fromNodeId), to: names.get(link.toNodeId) }];
    });
  }, [central, height, links, visible, width]);
  const lineColor = (action: string) => action === 'ack' ? P.emerald : action === 'push_branch' ? P.purple :
    action === 'merge' ? P.amber : P.blue;

  return (
    <Pressable testID="studio-overview" style={{ flex: 1, minHeight: 0, backgroundColor: P.canvasBg, overflow: 'hidden' }}
      onLayout={e => {
        const { width: w, height: h } = e.nativeEvent.layout;
        if (w > 0 && h > 0 && (w !== width || h !== height)) setSize({ width: w, height: h });
      }} onPress={onClear} accessible={false}>
      {width > 0 && height > 0 ? <>
        <Svg width={width} height={height} pointerEvents="none" style={{ position: 'absolute' }}>
          <Defs>
            <Pattern id={dots} patternUnits="userSpaceOnUse" x="0" y="0" width={28} height={28}>
              <Path d="M0 28 V0 H28" fill="none" stroke={P.gridLine} strokeWidth={1} />
              <Circle cx={0} cy={0} r={2} fill={P.gridDot} />
            </Pattern>
          </Defs>
          <Rect width={width} height={height} fill={`url(#${dots})`} />
          {links.map(link => {
            const from = tileOffsets.get(link.fromNodeId)!;
            const to = tileOffsets.get(link.toNodeId)!;
            const isSpoke = link.fromNodeId === central?.nodeId || link.toNodeId === central?.nodeId;
            const dx = to.x - from.x, dy = to.y - from.y;
            const color = lineColor(link.action);
            const bend = isSpoke ? 0.54 : 0;
            // Opposite directions need their own lane to keep the arrowheads legible.
            const lane = direction.has(JSON.stringify([link.toNodeId, link.fromNodeId])) ? 10 : 0;
            const length = Math.hypot(dx, dy) || 1;
            const sx = -dy / length * lane, sy = dx / length * lane;
            const ax = (portrait ? from.x : from.x + dx * bend) + sx;
            const ay = (portrait ? from.y + dy * bend : from.y) + sy;
            const bx = (portrait ? to.x : to.x - dx * bend) + sx;
            const by = (portrait ? to.y - dy * bend : to.y) + sy;
            const mid = { x: (from.x + to.x) / 2 + sx * 0.75, y: (from.y + to.y) / 2 + sy * 0.75 };
            const angle = Math.atan2(dy + by - ay, dx + bx - ax) * 180 / Math.PI;
            const d = `M ${from.x} ${from.y} C ${ax} ${ay} ${bx} ${by} ${to.x} ${to.y}`;
            return (
              <G key={link.id} opacity={isSpoke ? 1 : 0.4}>
                <Path d={d} fill="none" stroke={color} strokeOpacity={0.2} strokeWidth={Math.min(12, link.glowWidth)} />
                <Path d={d} fill="none" stroke={color} strokeWidth={Math.min(3, 1.4 + link.weight * 0.26)} />
                {isSpoke && (
                  <G transform={`translate(${mid.x},${mid.y}) rotate(${angle})`}>
                    <Circle r={8} fill={color} />
                    <Polygon points="-2.5,-4 4,0 -2.5,4" fill={P.textBright} />
                  </G>
                )}
              </G>
            );
          })}
        </Svg>
        {callouts.map(({ link, peer, from, to }, index) => {
          const w = Math.min(298, width * 0.31);
          const color = lineColor(link.action);
          return (
            <Pressable key={link.id} testID={`studio-overview-event-${index}`} accessibilityRole="button"
              onPress={() => onSelect(peer)} style={({ pressed }) => ({
                position: 'absolute', width: w, left: (width - w) / 2,
                ...(index === 0 ? { top: 18 } : { bottom: 18 }),
                borderColor: P.borderBright, borderWidth: 1, borderLeftColor: color, borderLeftWidth: 3,
                borderRadius: radius.item, paddingHorizontal: 10, paddingVertical: 8, gap: 5,
                backgroundColor: pressed ? P.cardHoverBg : P.calloutCardBg,
              })}>
              <Text fixedSize numberOfLines={1} style={{ color: P.textSecondary, fontSize: 11 }}>{from} → {to}</Text>
              <Text fixedSize numberOfLines={1} style={{ color: P.text, fontSize: 12, fontWeight: '500' }}>{link.label}</Text>
            </Pressable>
          );
        })}
        {visible.length === 1 && height >= 330 && (
          <Text style={{ position: 'absolute', bottom: 24, width: '100%', textAlign: 'center', color: P.textSecondary, fontSize: 12 }}>
            {t('studio.inspectorChainEmpty')}
          </Text>
        )}
        {visible.map(node => {
          const focus = node === central;
          const pos = tileOffsets.get(node.nodeId)!;
          const selected = selectedId === node.nodeId;
          const hovered = hoveredId === node.nodeId;
          const working = node.isWorkingLive || node.member.status === 'working';
          const status = node.isFaulted || node.member.status === 'offline' ? t('studio.nodeFaulted') :
            working ? t('studio.nodeWorkingLive') : t('studio.nodeStatusOnline');
          const group = node.groupId ? groups.get(node.groupId) : undefined;
          const accent = focus ? pickStudioGroupAccent(4) : group?.accent ?? pickStudioGroupAccent(0);
          const color = node.isFaulted || node.member.status === 'offline' ? P.textSecondary : working ? P.cyan : P.emerald;
          const boxWidth = focus ? Math.min(188, width * (portrait ? 0.6 : 0.24)) : tileWidth;
          const boxHeight = focus ? Math.min(200, height * (portrait ? 0.32 : 0.52)) : Math.min(124, height * 0.276);
          const vertical = focus || portrait;
          const showTeam = !portrait && !compact;
          const avatar = focus ? Math.min(82, boxHeight * 0.45) : compact ? 38 : 52;
          return (
            <Pressable key={node.nodeId} testID={`studio-overview-node-${node.nodeId}`}
              accessibilityRole="button" accessibilityState={{ selected }}
              accessibilityLabel={`${node.displayName} · ${status} · ${node.progressPct}%`}
              onPress={() => onSelect(node.nodeId)}
              onHoverIn={() => setHoveredId(node.nodeId)} onHoverOut={() => setHoveredId(null)}
              style={({ pressed }) => ({
                position: 'absolute', left: pos.x - boxWidth / 2, top: pos.y - boxHeight / 2,
                width: boxWidth, height: boxHeight, overflow: 'hidden',
                borderRadius: radius.control, borderWidth: 1,
                borderColor: selected || hovered ? accent.stroke : focus ? P.amberBorder : P.borderBright,
                backgroundColor: pressed || hovered ? P.cardHoverBg : focus ? P.cardBg : P.panelBg,
              })}>
              {showTeam && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10,
                  height: 26, backgroundColor: accent.glow, borderBottomWidth: 1, borderBottomColor: accent.border }}>
                  <View style={{ width: 3, height: 11, borderRadius: radius.mark, backgroundColor: accent.bar }} />
                  <Text numberOfLines={1} style={{ color: P.text, fontSize: 11, fontWeight: '600', flex: 1 }}>
                    {group?.name || node.member.role || (focus ? t('studio.focusNode') : node.code)}
                  </Text>
                  <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: color }} />
                </View>
              )}
              <View style={{ flex: 1, flexDirection: vertical ? 'column' : 'row', paddingHorizontal: vertical ? 4 : 10,
                alignItems: 'center', justifyContent: 'center', gap: vertical ? 5 : 10 }}>
                <StudioOpenArcAvatar alias={node.alias} size={avatar} strokeWidth={focus ? 4 : 3}
                  progressPct={node.progressPct} tone={node.tone} isFaulted={node.isFaulted}
                  isSelected={selected} testIDPrefix={`studio-focus-arc-${node.nodeId}`} />
                <View style={{ ...(vertical ? { width: '100%' } : { flex: 1 }), minWidth: 0, gap: 4 }}>
                  <Text fixedSize numberOfLines={1} style={{ color: P.textBright, fontWeight: '600', fontSize: focus ? 15 : 13,
                    textAlign: vertical ? 'center' : 'left' }}>{node.displayName}</Text>
                  {!portrait && (
                    <Text fixedSize numberOfLines={1} style={{ color, fontSize: 11, textAlign: vertical ? 'center' : 'left' }}>{status}</Text>
                  )}
                </View>
              </View>
            </Pressable>
          );
        })}
      </> : null}
    </Pressable>
  );
}
