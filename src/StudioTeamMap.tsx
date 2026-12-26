import { useStudioPalette } from './studio-appearance';
import type { StudioPalette } from './studio-palette';
import { memo, useCallback, useId, useMemo, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import type { StudioTopologyCanvasProps } from './StudioTopologyCanvas';
import type { StudioCanvasNode } from './studio-canvas-model';
import { StudioPortrait } from './StudioPersonMark';
import { StudioTransferLights } from './StudioTransferLights';
import { shouldSeparateCanvasCallAction } from './studio-layout';
import { teamMapFocus, teamMapLayout } from './studio-team-map';
import { FLOW_LABELS } from './studio-hud-board-model';
import { useStudioZoom } from './use-studio-zoom';
import { useTranslation } from './i18n-react';
import { radius } from './theme';
import { Ionicons } from './icons';
import { Text } from './ui-text';

const status = (n: StudioCanvasNode) => n.isFaulted ? 'studio.nodeFaulted'
  : n.isWorkingLive ? 'studio.nodeWorkingLive' : 'studio.nodeStatusOnline';
const ink = (n: StudioCanvasNode, P: StudioPalette) => n.isFaulted ? P.textMuted : n.isWorkingLive ? P.emerald : P.blue;

export default function StudioTeamMap({
  topology, liveFlowEvents = [], groupTargets, onEnterGroup, onSelectMember, selectedMemberId,
  boardHighlightedNodeId, boardHighlightedGroupId, onClearCanvasSelection,
  canCallNode, activeCallNodeId, onCallNode, separateCanvasCall,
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
  const roomy = width >= 980 && band >= 126;
  const featured = (n: StudioCanvasNode) => handoff ? n === from || n === to : n === focus;
  const signal = !handoff && focus ? ink(focus, P)
    : handoff?.phase === 'delivery' ? P.amber : handoff?.phase === 'failed' ? P.rose : P.cyan;
  const pathD = `M ${x1} ${y} C ${x1 + arrow * .3} ${y - 9}, ${x2 - arrow * .3} ${y - 9}, ${x2} ${y}`;
  const routes = useMemo(() => handoff && from && to ? [
    { fromNodeId: from.nodeId, toNodeId: to.nodeId, action: handoff.action, pathD },
  ] : [], [handoff, from, to, pathD]);
  const pick = useCallback((person: StudioCanvasNode) => selectedMemberId === person.nodeId
    ? onClearCanvasSelection?.() : onSelectMember(person.nodeId), [onClearCanvasSelection, onSelectMember, selectedMemberId]);
  const hideCanvasCall = separateCanvasCall ?? shouldSeparateCanvasCallAction(view.width, view.height);
  const teamCallBtn = (n: StudioCanvasNode, compact = false) => {
    if (hideCanvasCall || !onCallNode || !canCallNode?.(n.nodeId)) return null;
    const isCalling = activeCallNodeId === n.nodeId;
    const dim = compact ? 22 : 26;
    return (
      <Pressable testID={`studio-team-call-${n.nodeId}`} accessibilityRole="button"
        accessibilityLabel={t('studio.call.callNode', { name: n.displayName })}
        accessibilityState={{ selected: isCalling }} hitSlop={4}
        onPress={e => { e?.stopPropagation?.(); onCallNode(n.nodeId); }}
        style={({ pressed }) => ({
          width: dim, height: dim, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center',
          borderWidth: 1, borderColor: isCalling ? P.emeraldBorder : P.cyanBorder,
          backgroundColor: pressed ? P.cardHoverBg : isCalling ? P.emeraldSoft : P.cyanSoft,
        })}>
        <Ionicons name={isCalling ? 'call' : 'call-outline'} size={compact ? 11 : 12} color={isCalling ? P.emerald : P.cyan} />
      </Pressable>
    );
  };
  const name = (n: StudioCanvasNode) => {
    const team = n === lead ? t('studio.v4.commander') : positions.find(p => p.group.id === n.groupId)?.group.name;
    return <Pressable testID={`studio-team-focus-${n.nodeId}`} accessibilityRole="button" onPress={() => pick(n)}
      style={({ pressed, hovered: over, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => ({
        maxWidth: (width - arrow) / 2 - 20, padding: 6, borderRadius: radius.item,
        flexDirection: 'row', gap: 8, alignItems: 'center',
        backgroundColor: pressed || over || focused ? W.activeBg : 'transparent',
      })}>
      {width >= 610 && <StudioPortrait alias={n.member.alias} avatarUrl={n.member.avatarUrl} size={roomy ? 42 : 32} />}
      <View style={{ flexShrink: 1 }}>
        <Text fixedSize numberOfLines={1} style={{ fontSize: roomy ? 20 : 16, lineHeight: roomy ? 25 : 20, color: P.textBright, fontWeight: '600' }}>{n.displayName}</Text>
        {team && width >= 610 && <Text fixedSize numberOfLines={1} style={{ fontSize: roomy ? 12 : 11, lineHeight: 15, color: W.secondary }}>{team}</Text>}
      </View>
      {teamCallBtn(n)}
    </Pressable>;
  };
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
                  <RadialGradient id={id + 'focus'} cx="50%" cy="50%" rx="50%" ry="50%">
                    <Stop offset="0" stopColor={W.accent} stopOpacity={P.mode === 'light' ? .08 : .12} />
                    <Stop offset="1" stopColor={W.accent} stopOpacity={0} />
                  </RadialGradient>
                  <LinearGradient id={id + 'edge'} x1="0%" x2="100%" y1="0%" y2="0%">
                    <Stop offset="0" stopColor={W.secondary} stopOpacity={0} />
                    <Stop offset=".5" stopColor={W.secondary} stopOpacity={.26} />
                    <Stop offset="1" stopColor={W.secondary} stopOpacity={0} />
                  </LinearGradient>
                </Defs>
                <Rect width={width} height={band * 2} y={center - band} fill={`url(#${id}focus)`} />
                {[-1, 1].map(dir => (
                  <Path key={dir} d={`M 0 ${center + dir * band * .43} H ${width}`}
                    stroke={`url(#${id}edge)`} strokeWidth={1} fill="none" />
                ))}
                {from && to && <>
                  {[from, to].map((n, i) => {
                    const star = locate(n);
                    // Named rows already identify the two parties. Keep strokes off the labels.
                    if (!star || star.nameWidth) return null;
                    const x = i ? x2 : x1;
                    const dy = Math.sign(star.y - y) * band;
                    return <Path key={n.nodeId} d={`M ${star.x} ${star.y} Q ${star.x} ${y + dy * .42} ${x} ${y + dy * .26}`}
                      stroke={signal} strokeOpacity={.24} strokeWidth={1} fill="none" />;
                  })}
                  <Path d={pathD} stroke={signal} strokeWidth={6} strokeOpacity={.1} fill="none" />
                  <Path d={pathD} stroke={signal} strokeWidth={1.8} strokeOpacity={.96} fill="none" />
                  <Path d={`M ${x2 - 7} ${y - 6} L ${x2} ${y} L ${x2 - 9} ${y + 3}`}
                    stroke={signal} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" fill="none" />
                  <Circle cx={x1} cy={y} r={3.5} fill={signal} />
                </>}
                <StudioTransferLights routes={routes} events={liveFlowEvents} />
              </Svg>
              {positions.map(p => {
                const group = p.group;
                const target = groupTargets?.get(group.id);
                const active = group.nodes.some(n => n.isWorkingLive);
                const labeled = p.people.some(n => n.nameWidth > 0);
                const onRoute = group.nodes.some(featured);
                const hot = onRoute || point?.groupId === group.id || boardHighlightedGroupId === group.id
                  || group.nodes.some(n => n.nodeId === selected);
                return <View key={group.id} pointerEvents="box-none" style={{ position: 'absolute', width, height }}>
                  {labeled && <View pointerEvents="none" style={{
                    position: 'absolute', top: p.y + 31, left: p.x - p.width / 2 + 6, width: p.width - 12,
                    height: 1, backgroundColor: onRoute ? signal : W.line, opacity: onRoute ? .56 : .8,
                  }} />}
                  <Pressable testID={target ? `studio-open-group-${target}` : undefined} accessibilityRole={target ? 'button' : 'text'}
                    disabled={!target} accessibilityLabel={target ? t('studio.enterGroup', { group: group.name }) : group.name}
                    onPress={() => target && onEnterGroup?.(target)}
                    style={({ pressed, hovered: over, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => ({
                      position: 'absolute', top: p.y, left: p.x - p.width / 2, width: p.width, height: 28, gap: p.width < 125 ? 2 : 5,
                      flexDirection: 'row', alignItems: 'center', justifyContent: 'center', borderRadius: radius.item,
                      backgroundColor: pressed || over || focused ? W.activeBg : 'transparent',
                    })}>
                    <Text fixedSize testID={`studio-team-label-${group.id}`} numberOfLines={2}
                      style={{ fontSize: width >= 1100 ? 14 : 12, lineHeight: 14, textAlign: 'center', color: onRoute ? signal : hot || active ? P.textBright : W.label, fontWeight: '600', flexShrink: 1 }}>
                      {group.name}
                    </Text>
                    <Text fixedSize style={{ color: W.secondary, fontSize: 11 }}>{group.nodes.length}</Text>
                    {target && p.width >= 125 && <Ionicons name="chevron-forward" color={hot ? W.accent : P.textMuted} size={11} />}
                  </Pressable>
                  {p.people.map(({ node, x, y, size, nameWidth, nameHeight }, index) => (
                    <Mark key={node.nodeId} node={node} x={x} y={y} size={size} nameWidth={nameWidth} nameHeight={nameHeight}
                      active={node.nodeId === selected || node.nodeId === hovered}
                      primary={index === 0} lit={featured(node)} tone={signal} onPoint={setHovered} onPick={pick}
                      callBtn={nameWidth >= 96 ? teamCallBtn(node, true) : null} />
                  ))}
                </View>;
              })}
              <View testID="studio-team-story" pointerEvents="box-none"
                style={{ position: 'absolute', top: center - band / 2, width, height: band, gap: roomy ? 7 : 1, alignItems: 'center', justifyContent: 'center' }}>
                {handoff && from && to ? <>
                  <Text fixedSize numberOfLines={1} style={{ color: signal, fontSize: 12, fontWeight: '600' }}>
                    {t(FLOW_LABELS[handoff.phase])} · {handoff.timeLabel}
                  </Text>
                  <View pointerEvents="box-none" style={{ flexDirection: 'row', alignItems: 'center', height: 50 }}>
                    <View pointerEvents="box-none" style={{ flex: 1, alignItems: 'flex-end' }}>{name(from)}</View>
                    <View style={{ width: arrow + 16 }} pointerEvents="none" />
                    <View pointerEvents="box-none" style={{ flex: 1, alignItems: 'flex-start' }}>{name(to)}</View>
                  </View>
                  <Text fixedSize numberOfLines={1} style={{ fontSize: roomy ? 20 : 14, fontWeight: '600', color: P.textBright, maxWidth: '85%' }}>{handoff.summary}</Text>
                </> : focus ? <>
                  <Text fixedSize style={{ color: ink(focus, P), fontSize: 12 }}>{t(status(focus))}</Text>
                  {name(focus)}
                  <Text fixedSize numberOfLines={1} style={{ fontSize: 13, color: W.label, maxWidth: '76%' }}>
                    {focus.isWorkingLive ? focus.member.statusDetail || t('studio.workNoTask') : t('studio.hudStreamEmpty')}
                  </Text>
                </> : null}
              </View>
              {point && pin && (!pin.nameWidth || point.displayName.length * 14 > pin.nameWidth - 15) && <View pointerEvents="none" style={{ position: 'absolute', width: 220, alignItems: 'center',
                left: Math.max(0, Math.min(width - 220, pin.x - 110)), top: pin.y < 48 ? pin.y + 12 : pin.y - 45 }}>
                <View testID="studio-team-hover" style={{ maxWidth: '100%', paddingHorizontal: 9, paddingVertical: 4, borderRadius: radius.item,
                  backgroundColor: P.cardBg, borderWidth: 1, borderColor: P.borderBright, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  {!featured(point) && <StudioPortrait alias={point.member.alias} avatarUrl={point.member.avatarUrl} size={24} />}
                  <Text fixedSize numberOfLines={1} style={{ fontSize: 12, color: P.textBright, flexShrink: 1 }}>
                    {point.displayName}
                  </Text>
                  <Text fixedSize style={{ fontSize: 11, color: ink(point, P) }}>{t(status(point))}</Text>
                </View>
              </View>}
            </View>
          </View>
        </ScrollView>
      </ScrollView>
      <View style={{ height: 44, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, gap: 10 }}>
        {lead && <Pressable testID="studio-hub-card" accessibilityRole="button" onPress={() => pick(lead)}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 34, maxWidth: '34%' }}>
          {!featured(lead) && <StudioPortrait alias={lead.member.alias} avatarUrl={lead.member.avatarUrl} size={22} />}
          <Text numberOfLines={1} style={{ color: W.secondary, fontSize: 12, flexShrink: 1 }}>
            {t('studio.v4.commander')}  <Text style={{ color: P.text }}>{lead.displayName}</Text>
          </Text>
          {!featured(lead) && teamCallBtn(lead, true)}
        </Pressable>}
        <View style={{ flex: 1, flexDirection: 'row', gap: 16, justifyContent: 'center' }}>
          {width > 640 && (['studio.nodeWorkingLive', 'studio.nodeStatusOnline', 'studio.nodeFaulted'] as const).map((k, i) => (
            <View key={k} style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
              <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: [P.emerald, P.blue, P.textMuted][i] }} />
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

const Mark = memo(function Mark({ node, x, y, size, nameWidth, nameHeight, active, lit, tone, primary, onPoint, onPick, callBtn }: {
  node: StudioCanvasNode; x: number; y: number; size: number; nameWidth: number; nameHeight: number;
  active: boolean; lit: boolean; tone: string; primary: boolean;
  onPoint: (id: string | null) => void; onPick: (n: StudioCanvasNode) => void;
  callBtn?: ReactNode;
}) {
  const P = useStudioPalette();
  const W = P.workspace;
  const { t } = useTranslation();
  const color = ink(node, P);
  const named = nameWidth > 0;
  const r = Math.min(size * .7, active ? 10 : node.isWorkingLive ? 8 : primary ? 6 : 4.5);
  const shine = (lit || active) && !node.isFaulted;
  return (
    <Pressable testID={`studio-node-${node.nodeId}`} accessibilityRole="button" accessibilityLabel={node.displayName + ' · ' + t(status(node))}
      onPress={() => onPick(node)} onHoverIn={() => onPoint(node.nodeId)} onHoverOut={() => onPoint(null)}
      onFocus={() => onPoint(node.nodeId)} onBlur={() => onPoint(null)}
      style={named ? {
        position: 'absolute', left: x - nameWidth / 2, top: y - nameHeight / 2, width: nameWidth, height: nameHeight,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
        borderRadius: radius.item, backgroundColor: active ? W.activeBg : 'transparent',
      } : { position: 'absolute', left: x - size / 2, top: y - size / 2, width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      {!named && shine && <View pointerEvents="none" style={{ position: 'absolute', justifyContent: 'center', alignItems: 'center' }}>
        <View style={{ position: 'absolute', width: r * 3.1, height: 1, backgroundColor: color, opacity: .52 }} />
        <View style={{ position: 'absolute', width: 1, height: r * 2.5, backgroundColor: color, opacity: .52 }} />
      </View>}
      {named ? (
        <View style={{ width: lit ? 8 : 6, height: lit ? 8 : 6, borderRadius: radius.pill,
          backgroundColor: lit ? tone : color,
          opacity: lit || active || node.isWorkingLive ? 1 : .65 }} />
      ) : (
        <View style={{ borderWidth: lit || active ? 1 : 0, borderColor: active ? P.textBright : W.attention, padding: lit || active ? 2 : 0, borderRadius: radius.pill }}>
          <View style={{ width: r, height: r, borderRadius: radius.pill, backgroundColor: shine && !node.isWorkingLive ? P.textBright : color, shadowColor: color,
            shadowOpacity: shine ? .68 : 0, shadowRadius: shine ? 5 : 0, shadowOffset: { width: 0, height: 0 } }} />
        </View>
      )}
      {named && <Text fixedSize numberOfLines={1} style={{
        fontSize: nameWidth > 104 && nameHeight >= 40 ? 14 : nameWidth > 94 ? 13 : 12, flexShrink: 1, fontWeight: node.isWorkingLive || active || lit ? '600' : '500',
        color: lit ? tone : active || node.isWorkingLive ? P.textBright : node.isFaulted ? W.secondary : W.label,
      }}>{node.displayName}</Text>}
      {named && callBtn}
    </Pressable>
  );
});
