import { useStudioPalette } from './studio-appearance';
import type { StudioPalette } from './studio-palette';
import { memo, useCallback, useId, useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import type { StudioTopologyCanvasProps } from './StudioTopologyCanvas';
import type { StudioCanvasNode } from './studio-canvas-model';
import { StudioPersonMark, StudioPortrait } from './StudioPersonMark';
import { StudioTransferLights } from './StudioTransferLights';
import { teamMapFocus, teamMapLayout } from './studio-team-map';
import { FLOW_LABELS } from './studio-hud-board-model';
import { useStudioZoom } from './use-studio-zoom';
import { useTranslation } from './i18n-react';
import { radius } from './theme';
import { Ionicons } from './icons';
import { Text } from './ui-text';

const status = (n: StudioCanvasNode) => n.isFaulted ? 'studio.nodeFaulted'
  : n.isWorkingLive ? 'studio.nodeWorkingLive' : 'studio.nodeStatusOnline';
const ink = (n: StudioCanvasNode, P: StudioPalette) => n.isFaulted ? P.textMuted : n.isWorkingLive ? (P.mode === 'light' ? P.emerald : '#63F3CD') : (P.mode === 'light' ? P.blue : '#A4CEFA');

export default function StudioTeamMap({
  topology, liveFlowEvents = [], groupTargets, onEnterGroup, onSelectMember, selectedMemberId,
  boardHighlightedNodeId, boardHighlightedGroupId, onClearCanvasSelection,
}: StudioTopologyCanvasProps) {
  const P = useStudioPalette();
  const W = P.workspace;
  const { t } = useTranslation();
  const id = useId().replace(/\W/g, '') + 'team';
  const [view, setView] = useState({ width: 0, height: 0 });
  const [hovered, setHovered] = useState<string | null>(null);
  const selected = selectedMemberId ?? boardHighlightedNodeId;
  const map = useMemo(() => teamMapLayout(topology.groups, view.width - 16, view.height - 54),
    [topology.groups, view.width, view.height]);
  const zoom = useStudioZoom(view, map, 1, 8, 1);
  const { width, height, positions, band, center } = map;
  const { scale } = zoom;
  const { handoff, from, to, focus, roster } = useMemo(() => teamMapFocus(topology, liveFlowEvents, selected),
    [topology, liveFlowEvents, selected]);
  const point = hovered ? roster.get(hovered) : undefined;
  const locate = (n?: StudioCanvasNode) => n && positions.find(p => p.group.id === n.groupId)?.people.find(m => m.node === n);
  const pin = locate(point);
  const lead = topology.hub?.node;
  const arrow = Math.min(206, width * .18);
  const mx = width / 2;
  const x1 = mx - arrow / 2, x2 = mx + arrow / 2;
  const y = center - 2;
  const signal = handoff?.phase === 'delivery' ? (P.mode === 'light' ? P.amber : '#F1BF7F') : handoff?.phase === 'failed' ? P.rose : P.cyan;
  const pathD = `M ${x1} ${y} C ${mx} ${y}, ${mx} ${y}, ${x2} ${y}`;
  const routes = useMemo(() => handoff && from && to ? [
    { fromNodeId: from.nodeId, toNodeId: to.nodeId, action: handoff.action, pathD },
  ] : [], [handoff, from, to, pathD]);
  const pick = useCallback((person: StudioCanvasNode) => selectedMemberId === person.nodeId
    ? onClearCanvasSelection?.() : onSelectMember(person.nodeId), [onClearCanvasSelection, onSelectMember, selectedMemberId]);
  const name = (n: StudioCanvasNode) => (
    <Pressable testID={`studio-team-focus-${n.nodeId}`} accessibilityRole="button" onPress={() => pick(n)}
      style={({ pressed, hovered: over, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => ({
        maxWidth: (width - arrow) / 2 - 20, padding: 6, borderRadius: radius.item,
        flexDirection: 'row', gap: 8, alignItems: 'center',
        backgroundColor: pressed || over || focused ? W.activeBg : 'transparent',
      })}>
      {width >= 610 && <StudioPortrait alias={n.member.alias} avatarUrl={n.member.avatarUrl} size={width >= 980 ? 32 : 26} />}
      <Text fixedSize numberOfLines={1} style={{ flexShrink: 1, fontSize: width >= 980 ? 21 : 17, color: P.textBright, fontWeight: '600' }}>{n.displayName}</Text>
    </Pressable>
  );
  return (
    <View ref={zoom.surface} {...zoom.native} testID="studio-team-map" style={{ flex: 1, backgroundColor: P.canvasBg }}
      onLayout={e => {
        const { width, height } = e.nativeEvent.layout;
        setView({ width: Math.floor(width), height: Math.floor(height) });
      }}>
      <ScrollView ref={zoom.vertical} style={{ flex: 1 }} scrollEventThrottle={16}
        onScroll={e => { zoom.offset.current.y = e.nativeEvent.contentOffset.y; }}>
        <ScrollView ref={zoom.horizontal} horizontal scrollEventThrottle={16}
          onScroll={e => { zoom.offset.current.x = e.nativeEvent.contentOffset.x; }}
          contentContainerStyle={{ paddingHorizontal: 8, paddingTop: 10 }}>
          <View style={{ width: width * scale, height: height * scale, overflow: 'hidden' }}>
            <View style={{ width, height, transform: [{ scale }], transformOrigin: 'top left' }}>
              <Pressable testID="studio-team-background" onPress={onClearCanvasSelection}
                style={{ position: 'absolute', width, height }} />
              <Svg pointerEvents="none" width={width} height={height} style={{ position: 'absolute' }}>
                <Defs>
                  <RadialGradient id={id} cx="50%" cy="50%" rx="60%" ry="58%">
                    <Stop offset="0" stopColor={P.mode === 'light' ? '#BDD5FF' : '#153968'} stopOpacity={.7} />
                    <Stop offset=".48" stopColor={P.mode === 'light' ? '#E9F2FF' : '#102749'} stopOpacity={.62} />
                    <Stop offset="1" stopColor={P.canvasBg} stopOpacity={0} />
                  </RadialGradient>
                  <RadialGradient id={id + 'light'}>
                    <Stop offset="0" stopColor="#5FAEFF" stopOpacity={.32} />
                    <Stop offset="1" stopColor="#3570C8" stopOpacity={0} />
                  </RadialGradient>
                  <LinearGradient id={id + 'edge'} x1="0%" x2="100%" y1="0%" y2="0%">
                    <Stop offset="0" stopColor={P.blue} stopOpacity={0} />
                    <Stop offset=".5" stopColor={P.blue} stopOpacity={.36} />
                    <Stop offset="1" stopColor={P.blue} stopOpacity={0} />
                  </LinearGradient>
                </Defs>
                <Rect width={width} height={height} fill={`url(#${id})`} />
                {[-1, 1].map(dir => (
                  <Path key={dir} d={`M 0 ${center + dir * band * .23} Q ${mx} ${center + dir * band * .8} ${width} ${center + dir * band * .23}`}
                    stroke={`url(#${id}edge)`} strokeWidth={1} fill="none" />
                ))}
                {positions.map(p => (
                  <Circle key={p.group.id} cx={p.x} cy={p.cy} r={Math.min(92, p.width * .6)}
                    fill={`url(#${id}light)`} opacity={p.group.nodes.some(n => n.isWorkingLive) ? 1 : .45} />
                ))}
                {from && to && <>
                  {[from, to].map((n, i) => {
                    const star = locate(n);
                    if (!star) return null;
                    const x = i ? x2 : x1;
                    const dy = Math.sign(star.y - y) * band;
                    return <Path key={n.nodeId} d={`M ${star.x} ${star.y} Q ${star.x} ${y + dy * .27} ${x} ${y}`}
                      stroke={signal} strokeOpacity={.29} strokeWidth={1} fill="none" />;
                  })}
                  <Path d={pathD} stroke={signal} strokeWidth={6} strokeOpacity={.09} />
                  <Path d={pathD} stroke={signal} strokeWidth={1.4} strokeOpacity={.86} />
                  <Path d={`M ${x2 - 8} ${y - 5} L ${x2} ${y} L ${x2 - 8} ${y + 5}`}
                    stroke={signal} strokeWidth={1.8} fill="none" />
                  <Circle cx={x1} cy={y} r={3.5} fill={signal} />
                </>}
                <StudioTransferLights routes={routes} events={liveFlowEvents} />
              </Svg>
              {positions.map(p => {
                const group = p.group;
                const target = groupTargets?.get(group.id);
                const active = group.nodes.some(n => n.isWorkingLive);
                const hot = point?.groupId === group.id || boardHighlightedGroupId === group.id
                  || group.nodes.some(n => n.nodeId === selected);
                return <View key={group.id} pointerEvents="box-none" style={{ position: 'absolute', width, height }}>
                  <Pressable testID={target ? `studio-open-group-${target}` : undefined} accessibilityRole={target ? 'button' : 'text'}
                    disabled={!target} accessibilityLabel={target ? t('studio.enterGroup', { group: group.name }) : group.name}
                    onPress={() => target && onEnterGroup?.(target)}
                    style={({ pressed, hovered: over, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => ({
                      position: 'absolute', top: p.y, left: p.x - p.width / 2, width: p.width, height: 28, gap: p.width < 125 ? 2 : 5,
                      flexDirection: 'row', alignItems: 'center', justifyContent: 'center', borderRadius: radius.item,
                      backgroundColor: pressed || over || focused ? W.activeBg : 'transparent',
                    })}>
                    <Text fixedSize testID={`studio-team-label-${group.id}`} numberOfLines={2}
                      style={{ fontSize: width >= 1100 ? 14 : 12, lineHeight: 14, textAlign: 'center', color: hot ? P.textBright : active ? (P.mode === 'light' ? P.emerald : '#73E8CC') : W.label, fontWeight: '600', flexShrink: 1 }}>
                      {group.name}
                    </Text>
                    <Text fixedSize style={{ color: W.secondary, fontSize: 11 }}>{group.nodes.length}</Text>
                    {target && p.width >= 125 && <Ionicons name="chevron-forward" color={hot ? W.accent : P.textMuted} size={11} />}
                  </Pressable>
                  {p.people.map(({ node, x, y, size, nameWidth, nameHeight }, index) => (
                    <Mark key={node.nodeId} node={node} x={x} y={y} size={size} nameWidth={nameWidth} nameHeight={nameHeight}
                      active={node.nodeId === selected || node.nodeId === hovered}
                      primary={index === 0} lit={node === from || node === to} onPoint={setHovered} onPick={pick} />
                  ))}
                </View>;
              })}
              <View testID="studio-team-story" pointerEvents="box-none"
                style={{ position: 'absolute', top: center - 52, width, height: 100, alignItems: 'center', justifyContent: 'center' }}>
                {handoff && from && to ? <>
                  <Text fixedSize numberOfLines={1} style={{ color: signal, fontSize: 12, fontWeight: '600' }}>
                    {t(FLOW_LABELS[handoff.phase])} · {handoff.timeLabel}
                  </Text>
                  <View pointerEvents="box-none" style={{ flexDirection: 'row', alignItems: 'center', height: 46 }}>
                    <View pointerEvents="box-none" style={{ flex: 1, alignItems: 'flex-end' }}>{name(from)}</View>
                    <View style={{ width: arrow + 16 }} pointerEvents="none" />
                    <View pointerEvents="box-none" style={{ flex: 1, alignItems: 'flex-start' }}>{name(to)}</View>
                  </View>
                  <Text fixedSize numberOfLines={1} style={{ fontSize: 13, color: W.label, maxWidth: '76%' }}>{handoff.summary}</Text>
                </> : focus ? <>
                  <Text fixedSize style={{ color: ink(focus, P), fontSize: 12 }}>{t(status(focus))}</Text>
                  {name(focus)}
                  <Text fixedSize numberOfLines={1} style={{ fontSize: 13, color: W.label, maxWidth: '76%' }}>
                    {focus.isWorkingLive ? focus.member.statusDetail || t('studio.workNoTask') : t('studio.hudStreamEmpty')}
                  </Text>
                </> : null}
              </View>
              {point && pin && (!pin.nameWidth || point.displayName.length * 13 > pin.nameWidth - 15) && <View pointerEvents="none" style={{ position: 'absolute', width: 220, alignItems: 'center',
                left: Math.max(0, Math.min(width - 220, pin.x - 110)), top: pin.y < 48 ? pin.y + 12 : pin.y - 45 }}>
                <View style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.item, backgroundColor: (P.mode === 'light' ? P.cardBg : '#121E32'),
                  borderWidth: 1, borderColor: (P.mode === 'light' ? P.borderBright : '#37506E') }}>
                  <Text testID="studio-team-hover" fixedSize numberOfLines={1} style={{ fontSize: 12, color: P.textBright }}>
                    {point.displayName}  <Text style={{ color: ink(point, P) }}>{t(status(point))}</Text>
                  </Text>
                </View>
              </View>}
            </View>
          </View>
        </ScrollView>
      </ScrollView>
      <View style={{ height: 44, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, gap: 10 }}>
        {lead && <Pressable testID="studio-hub-card" accessibilityRole="button" onPress={() => pick(lead)}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 34, maxWidth: '34%' }}>
          <StudioPortrait alias={lead.member.alias} avatarUrl={lead.member.avatarUrl} size={24} />
          <Text numberOfLines={1} style={{ color: W.secondary, fontSize: 12, flexShrink: 1 }}>
            {t('studio.v4.commander')}  <Text style={{ color: P.text }}>{lead.displayName}</Text>
          </Text>
        </Pressable>}
        <View style={{ flex: 1, flexDirection: 'row', gap: 16, justifyContent: 'center' }}>
          {width > 640 && (['studio.nodeWorkingLive', 'studio.nodeStatusOnline', 'studio.nodeFaulted'] as const).map((k, i) => (
            <View key={k} style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
              <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: [(P.mode === 'light' ? P.emerald : '#63F3CD'), (P.mode === 'light' ? P.blue : '#A4CEFA'), P.textMuted][i] }} />
              <Text style={{ color: W.secondary, fontSize: 11 }}>{t(k)}</Text>
            </View>
          ))}
        </View>
        <Pressable testID="studio-zoom-out" accessibilityRole="button" accessibilityLabel={t('studio.canvasZoomOut')} disabled={scale <= 1}
          style={{ padding: 6 }} onPress={() => zoom.step(1 / 1.2)}><Ionicons name="remove-outline" size={16} color={scale <= 1 ? P.textMuted : W.label} /></Pressable>
        <Pressable testID="studio-zoom-fit" accessibilityRole="button" accessibilityLabel={t('studio.canvasZoomFit')}
          style={{ paddingVertical: 8 }} onPress={zoom.fit}><Text fixedSize style={{ color: W.label, fontSize: 12 }}>{Math.round(scale * 100)}%</Text></Pressable>
        <Pressable testID="studio-zoom-in" accessibilityRole="button" accessibilityLabel={t('studio.canvasZoomIn')} disabled={scale >= zoom.max}
          style={{ padding: 6 }} onPress={() => zoom.step(1.2)}><Ionicons name="add-outline" size={16} color={W.label} /></Pressable>
      </View>
    </View>
  );
}

const Mark = memo(function Mark({ node, x, y, size, nameWidth, nameHeight, active, lit, primary, onPoint, onPick }: {
  node: StudioCanvasNode; x: number; y: number; size: number; nameWidth: number; nameHeight: number;
  active: boolean; lit: boolean; primary: boolean;
  onPoint: (id: string | null) => void; onPick: (n: StudioCanvasNode) => void;
}) {
  const P = useStudioPalette();
  const W = P.workspace;
  const { t } = useTranslation();
  const color = ink(node, P);
  const named = nameWidth > 0;
  const stacked = nameHeight >= 53;
  const r = Math.min(size * .7, active ? 10 : node.isWorkingLive ? 8 : primary ? 6 : 4.5);
  const shine = (primary || active || node.isWorkingLive) && !node.isFaulted;
  return (
    <Pressable testID={`studio-node-${node.nodeId}`} accessibilityRole="button" accessibilityLabel={node.displayName + ' · ' + t(status(node))}
      onPress={() => onPick(node)} onHoverIn={() => onPoint(node.nodeId)} onHoverOut={() => onPoint(null)}
      onFocus={() => onPoint(node.nodeId)} onBlur={() => onPoint(null)}
      style={named ? {
        position: 'absolute', left: x - nameWidth / 2, top: y - nameHeight / 2, width: nameWidth, height: nameHeight,
        flexDirection: stacked ? 'column' : 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
        borderRadius: radius.item, backgroundColor: active ? W.activeBg : 'transparent',
      } : { position: 'absolute', left: x - size / 2, top: y - size / 2, width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      {!named && shine && <View pointerEvents="none" style={{ position: 'absolute', justifyContent: 'center', alignItems: 'center' }}>
        <View style={{ position: 'absolute', width: r * 3.1, height: 1, backgroundColor: color, opacity: .52 }} />
        <View style={{ position: 'absolute', width: 1, height: r * 2.5, backgroundColor: color, opacity: .52 }} />
      </View>}
      {stacked || (named && nameWidth >= 84 && nameHeight >= 28) ? <StudioPersonMark
        alias={node.member.alias} avatarUrl={node.member.avatarUrl} working={node.isWorkingLive} offline={node.isFaulted}
        highlighted={lit || active} size={stacked ? (nameHeight >= 64 ? 34 : 28) : 22} /> : (
        <View style={{ borderWidth: lit || active ? 1 : 0, borderColor: active ? P.textBright : W.attention, padding: lit || active ? 2 : 0, borderRadius: radius.pill }}>
          <View style={{ width: r, height: r, borderRadius: radius.pill, backgroundColor: shine && !node.isWorkingLive ? P.textBright : color, shadowColor: color,
            shadowOpacity: node.isFaulted ? 0 : 1, shadowRadius: node.isWorkingLive ? 8 : shine ? 6 : 3, shadowOffset: { width: 0, height: 0 } }} />
        </View>
      )}
      {named && <Text fixedSize numberOfLines={1} style={{
        fontSize: nameWidth > 104 ? 13 : 12, flexShrink: 1, fontWeight: node.isWorkingLive || active ? '600' : '500',
        color: active ? P.textBright : node.isWorkingLive ? P.emerald : node.isFaulted ? W.secondary : W.label,
      }}>{node.displayName}</Text>}
    </Pressable>
  );
});
