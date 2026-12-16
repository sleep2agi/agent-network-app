import { useId, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import Svg, { Circle, Defs, G, Path, Pattern, Polygon, RadialGradient, Rect, Stop } from 'react-native-svg';
import { StudioOpenArcAvatar } from './StudioTopologyCanvas';
import { useTranslation } from './i18n-react';
import { studioOverview } from './studio-layout';
import type { StudioTopologyLayout } from './studio-canvas-model';
import { STUDIO_PALETTE as P } from './studio-palette';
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
  const portrait = width < 520;
  const compact = height < 360;
  const dense = compact || portrait;
  const yInset = dense ? 12 : 22;
  const tileWidth = Math.min(184, Math.floor(width * (portrait ? 0.31 : 0.25)));
  const peerSize = Math.max(32, Math.floor(Math.min(76, height * (dense ? 0.135 : 0.144), width * 0.15)));
  const mainSize = Math.min(112, Math.round(peerSize * 1.45));
  const groups = useMemo(() => new Map(topology.groups.map(g => [g.id, g.name])), [topology.groups]);
  const central = visible[0];
  const spokes = useMemo(() => links.filter(l => l.fromNodeId === central?.nodeId ||
    l.toNodeId === central?.nodeId), [central, links]);
  const tileOffsets = useMemo(() => {
    // Keep the center fixed as panels change. Each spoke meets the rim of
    // a portrait, leaving the name and the entire status line below clear.
    const incoming = new Set(spokes.filter(l => l.toNodeId === central?.nodeId).map(l => l.fromNodeId));
    const sorted = visible.slice(1).sort((a, b) => Number(incoming.has(b.nodeId)) - Number(incoming.has(a.nodeId)));
    const split = Math.ceil(sorted.length / 2);
    const positions = new Map<string, { x: number; y: number; size: number }>();
    if (central) positions.set(central.nodeId, { x: width / 2, y: height / 2 - yInset, size: mainSize });
    for (const [side, nodes] of [sorted.slice(0, split), sorted.slice(split)].entries()) {
      nodes.forEach((n, i) => {
        const fraction = (i + 0.5) / nodes.length;
        const x = Math.max(tileWidth / 2 + 8, width * (0.139 + Math.abs(0.5 - fraction) * 0.215));
        const y = Math.min(height * 0.19, peerSize / 2 + 32);
        const rowH = peerSize + (dense ? 32 : 54);
        const offsetY = Math.max(peerSize / 2 + 10, Math.min(height - rowH + peerSize / 2 - 6, height * fraction - yInset));
        positions.set(n.nodeId, portrait
          ? { x: width * fraction, y: side === 0 ? y : height - y - 20, size: peerSize }
          : { x: side === 0 ? x : width - x, y: offsetY, size: peerSize });
      });
    }
    return positions;
  }, [spokes, central, visible, width, height, portrait, tileWidth, mainSize, peerSize, dense, yInset]);
  // Use the unused space above and below the focus node for at most two
  // handoffs. Keep their direction, and never infer activity from the org tree.
  const callouts = useMemo(() => {
    if (height < 404 || width < 708 || !central) return [];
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
    action === 'merge' ? P.emerald : P.blue;

  return (
    <Pressable testID="studio-overview" style={{ flex: 1, minHeight: 0, backgroundColor: P.canvasBg, overflow: 'hidden' }}
      onLayout={e => {
        const { width: w, height: h } = e.nativeEvent.layout;
        if (w > 0 && h > 0 && (w !== width || h !== height)) setSize({ width: w, height: h });
      }} onPress={onClear} accessible={false}>
      {width > 0 && height > 0 ? <>
        <Svg width={width} height={height} pointerEvents="none" style={{ position: 'absolute' }}>
          <Defs>
            <Pattern id={dots} patternUnits="userSpaceOnUse" x="0" y="0" width={22} height={22}>
              <Circle cx={1} cy={1} r={0.87} fill={P.gridDot} />
            </Pattern>
            <RadialGradient id={dots + 'field'} cx="50%" cy="50%" r="50%">
              <Stop offset={0} stopColor={P.blue} stopOpacity={0.155} />
              <Stop offset={0.65} stopColor={P.blue} stopOpacity={0.045} />
              <Stop offset={1} stopColor={P.blue} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect width={width} height={height} fill={`url(#${dots}field)`} />
          <Rect width={width} height={height} fill={`url(#${dots})`} />
          {central && [0.67, 0.82, 1.46].map((r, i) => (
            <Circle key={r} cx={width / 2} cy={height / 2 - yInset} r={mainSize * r}
              stroke={P.cyan} strokeWidth={1} strokeOpacity={i ? 0.09 : 0.18}
              strokeDasharray={i === 2 ? '2,6' : undefined} fill="none" />
          ))}
          {spokes.map(link => {
            const from = tileOffsets.get(link.fromNodeId)!;
            const to = tileOffsets.get(link.toNodeId)!;
            const color = lineColor(link.action);
            const lit = !hoveredId || link.fromNodeId === hoveredId || link.toNodeId === hoveredId;
            const lane = direction.has(JSON.stringify([link.toNodeId, link.fromNodeId])) ? 9 : 0;
            const sign = portrait ? Math.sign(to.y - from.y) : Math.sign(to.x - from.x);
            const port = (end: typeof from, other: typeof from, outward: number) => {
              const radius = end.size / 2 + 4;
              const axis = portrait ? other.x - end.x : other.y - end.y;
              const slope = Math.max(-1, Math.min(1, axis / (portrait ? width : height) * 3));
              const shift = (end === tileOffsets.get(visible[0].nodeId) ? slope * radius * 0.57 : 0) + sign * lane;
              const length = Math.sqrt(Math.max(0, radius * radius - shift * shift));
              return { x: end.x + (portrait ? shift : length * outward), y: end.y + (portrait ? length * outward : shift) };
            };
            const { x: startX, y: startY } = port(from, to, sign);
            const { x: endX, y: endY } = port(to, from, -sign);
            const mx = (startX + endX) / 2, my = (startY + endY) / 2;
            const cx1 = portrait ? startX : mx, cy1 = portrait ? my : startY;
            const cx2 = portrait ? endX : mx, cy2 = portrait ? my : endY;
            const angle = Math.atan2(endY + cy2 - startY - cy1, endX + cx2 - startX - cx1) * 180 / Math.PI;
            const d = `M ${startX} ${startY} C ${cx1} ${cy1} ${cx2} ${cy2} ${endX} ${endY}`;
            return (
              <G key={link.id} opacity={lit ? 1 : 0.19}>
                <Path d={d} fill="none" stroke={color} strokeOpacity={0.105} strokeWidth={Math.min(9, link.glowWidth + 2)} />
                <Path testID={`studio-spoke-${link.id}`} d={d} fill="none" stroke={color}
                  strokeOpacity={0.85} strokeWidth={Math.min(3, 1.25 + link.weight * 0.2)} />
                <Circle cx={startX} cy={startY} r={2} fill={color} />
                <Circle cx={endX} cy={endY} r={3.25} fill={color} />
                <Circle cx={endX} cy={endY} r={1.6} fill={P.textBright} />
                <G transform={`translate(${mx},${my}) rotate(${angle})`}>
                  <Polygon points="-4,-5 5,0 -4,5 -2,0" fill={color} />
                </G>
              </G>
            );
          })}
        </Svg>
        {callouts.map(({ link, peer, from, to }, index) => {
          const w = Math.min(266, width * 0.296);
          const color = lineColor(link.action);
          return (
            <Pressable key={link.id} testID={`studio-overview-event-${index}`} accessibilityRole="button"
              accessibilityLabel={from + ' → ' + to + ' · ' + link.label}
              onPress={() => onSelect(peer)} style={({ pressed }) => ({
                position: 'absolute', width: w, left: (width - w) / 2,
                ...(index === 0 ? { top: 14 } : { bottom: 16 }),
                borderColor: P.borderBright, borderWidth: 1,
                borderRadius: radius.item, paddingHorizontal: 12, paddingVertical: 9, gap: 5,
                backgroundColor: pressed ? P.cardHoverBg : P.calloutCardBg,
              })}>
              <Text fixedSize numberOfLines={1} style={{ color, fontSize: 11 }}>{from} → {to}</Text>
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
          const team = node.groupId ? groups.get(node.groupId) : node.member.role;
          const hue = node.isFaulted ? P.fault : working ? P.cyan : P.emerald;
          const boxWidth = focus ? Math.min(190, width * (portrait ? 0.58 : 0.26)) : tileWidth;
          const showMeta = focus || !dense;
          return (
            <Pressable key={node.nodeId} testID={`studio-overview-node-${node.nodeId}`}
              accessibilityRole="button" accessibilityState={{ selected }}
              accessibilityLabel={[node.displayName, team, status, node.progressPct + '%'].filter(Boolean).join(' · ')}
              onPress={() => onSelect(node.nodeId)}
              onHoverIn={() => setHoveredId(node.nodeId)} onHoverOut={() => setHoveredId(null)}
              style={({ pressed }) => ({
                position: 'absolute', left: pos.x - boxWidth / 2, top: pos.y - pos.size / 2,
                width: boxWidth, alignItems: 'center', opacity: pressed ? 0.72 : 1,
              })}>
              <View style={{ borderRadius: radius.pill, backgroundColor: P.canvasBg }}>
                <StudioOpenArcAvatar alias={node.alias} size={pos.size} strokeWidth={focus ? 4 : 3}
                  progressPct={node.progressPct} tone={node.tone} isFaulted={node.isFaulted}
                  isSelected={selected || hovered} testIDPrefix={`studio-focus-arc-${node.nodeId}`} />
              </View>
              <Text fixedSize numberOfLines={1} style={{ color: hovered ? P.cyan : P.textBright, maxWidth: '100%',
                fontWeight: '600', fontSize: focus ? 17 : dense ? 12 : 14, lineHeight: focus ? 24 : dense ? 18 : 21,
                marginTop: focus ? 6 : dense ? 1 : 3 }}>{node.displayName}</Text>
              {showMeta && (
                <View style={{ flexDirection: 'row', marginTop: 3, alignItems: 'center', gap: 5, maxWidth: '100%' }}>
                  <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: hue }} />
                  <Text fixedSize numberOfLines={1} style={{ color: P.textSecondary, fontSize: 12, lineHeight: 17, flexShrink: 1 }}>
                    {team && team !== node.displayName ? team + ' · ' : ''}{status}
                  </Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </> : null}
    </Pressable>
  );
}
