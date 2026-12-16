import { useId, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import Svg, { Circle, Defs, G, Path, Pattern, Polygon, Rect } from 'react-native-svg';
import AliasAvatar from './AliasAvatar';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { studioOverview } from './studio-layout';
import type { StudioTopologyLayout } from './studio-canvas-model';
import { colors, mixHex, radius } from './theme';
import { Text } from './ui-text';

export default function StudioOverview({ topology, selectedId, onSelect, onClear }: {
  topology: StudioTopologyLayout;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onClear: () => void;
}) {
  const { t } = useTranslation();
  const dots = useId().replace(/[^a-zA-Z0-9]/g, '') + 'studioDots';
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const { visible, links } = useMemo(() => studioOverview(topology, selectedId), [topology, selectedId]);
  const direction = useMemo(() => new Set(links.map(l => JSON.stringify([l.fromNodeId, l.toNodeId]))), [links]);
  const portrait = width < 530;
  const compact = height < 262;
  const center = { x: width / 2, y: height / 2 };
  const tileWidth = portrait ? Math.min(114, Math.floor((width - 32) / 3)) : Math.min(188, Math.floor(width * 0.26));
  const tileH = compact ? 44 : 64;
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
  const focusRadius = compact ? 27 : 39;
  const lineColor = (action: string) => action === 'ack' ? colors.running : action === 'push_branch' ? colors.broadcast :
    action === 'merge' ? colors.blocked : colors.accent;
  const bg = mixHex(colors.card, colors.bg, 0.48);

  return (
    <Pressable testID="studio-overview" style={{ flex: 1, minHeight: 0, backgroundColor: bg, overflow: 'hidden' }}
      onLayout={e => {
        const { width: w, height: h } = e.nativeEvent.layout;
        if (w > 0 && h > 0 && (w !== width || h !== height)) setSize({ width: w, height: h });
      }} onPress={onClear} accessible={false}>
      {width > 0 && height > 0 ? <>
        <Svg width={width} height={height} pointerEvents="none" style={{ position: 'absolute' }}>
          <Defs>
            <Pattern id={dots} patternUnits="userSpaceOnUse" x="0" y="0" width={20} height={20}>
              <Circle cx={10} cy={10} r={0.9} fill={colors.border} />
            </Pattern>
          </Defs>
          <Rect width={width} height={height} fill={`url(#${dots})`} />
          <Circle cx={center.x} cy={center.y} r={focusRadius + 21} stroke={colors.accent} strokeOpacity={0.15} fill="none" strokeDasharray="3 6" />
          <Circle cx={center.x} cy={center.y} r={focusRadius + 9} fill={colors.tonalBg} />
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
            return (
              <G key={link.id} opacity={isSpoke ? 1 : 0.4}>
                <Path d={`M ${from.x} ${from.y} C ${ax} ${ay} ${bx} ${by} ${to.x} ${to.y}`}
                  fill="none" stroke={color} strokeOpacity={0.6} strokeWidth={Math.min(3, 1.4 + link.weight * 0.26)} />
                {isSpoke && <Polygon points="-4,-4 5,0 -4,4" fill={color} transform={`translate(${mid.x},${mid.y}) rotate(${angle})`} />}
              </G>
            );
          })}
        </Svg>
        {visible.map(node => {
          const focus = node === central;
          const pos = tileOffsets.get(node.nodeId)!;
          const selected = selectedId === node.nodeId;
          const working = node.isWorkingLive || node.member.status === 'working';
          const status = node.isFaulted || node.member.status === 'offline' ? t('studio.nodeFaulted') :
            working ? t('studio.nodeWorkingLive') : t('studio.nodeStatusOnline');
          const color = node.isFaulted || node.member.status === 'offline' ? colors.textMuted : working ? colors.running : colors.accent;
          const avatar = focus ? focusRadius * 2 - 8 : portrait || compact ? 26 : 36;
          const boxW = focus ? Math.min(166, width * (portrait ? 0.8 : 0.31)) : tileWidth;
          const bodyH = portrait ? (compact ? 50 : 82) : tileH;
          return (
            <Pressable key={node.nodeId} testID={`studio-overview-node-${node.nodeId}`} accessibilityRole="button"
              accessibilityLabel={node.displayName + ' · ' + status} accessibilityState={{ selected }}
              onPress={e => { e.stopPropagation(); if (selected) onClear(); else onSelect(node.nodeId); }}
              style={({ pressed }) => ({
                position: 'absolute', left: pos.x - boxW / 2, top: pos.y - (focus ? focusRadius : bodyH / 2),
                width: boxW, alignItems: 'center', justifyContent: 'center', gap: focus ? 8 : portrait ? 4 : 10,
                flexDirection: focus || portrait ? 'column' : 'row', opacity: pressed ? 0.7 : 1,
                ...(focus ? {} : { height: bodyH, borderRadius: radius.control, backgroundColor: colors.card,
                  borderWidth: 1, borderColor: colors.border, paddingHorizontal: portrait ? 5 : 12 }),
              })}>
              <View style={focus ? { padding: 2, borderWidth: 2, borderColor: selected ? colors.accent : color, backgroundColor: colors.card, borderRadius: radius.pill } : undefined}>
                <AliasAvatar alias={node.alias} size={avatar} fixedSize borderless />
                {!focus && <View style={{ position: 'absolute', right: -1, bottom: -1, width: 11, height: 11,
                  borderRadius: radius.pill, borderWidth: 2, borderColor: colors.card, backgroundColor: color }} />}
              </View>
              <View style={{ gap: 3, alignItems: focus || portrait ? 'center' : 'flex-start',
                ...(focus ? { maxWidth: '100%', backgroundColor: bg, paddingHorizontal: 8, borderRadius: radius.item } :
                  portrait ? { maxWidth: '100%' } : { flex: 1, minWidth: 0 }) }}>
                <Text numberOfLines={1} style={{ fontWeight: '600', fontSize: focus ? 15 : portrait ? 12 : 13, color: colors.text }}>
                  {node.displayName}
                </Text>
                {(!compact || focus) && <Text numberOfLines={1} style={{ fontSize: 11, color: colors.textSecondary }}>
                  {status}
                </Text>}
              </View>
            </Pressable>
          );
        })}
        {!!selectedId && (
          <Pressable testID="studio-clear-focus" accessibilityLabel={t('studio.clearFocus')} accessibilityRole="button"
            onPress={onClear} style={{ position: 'absolute', top: 6, right: 6, padding: 7, borderRadius: radius.pill, backgroundColor: colors.subtleFill }}>
            <Ionicons name="close" size={15} color={colors.textSecondary} />
          </Pressable>
        )}
      </> : null}
    </Pressable>
  );
}
