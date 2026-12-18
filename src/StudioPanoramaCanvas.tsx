// #6413 (parent #6412, design #6410) — Standalone 500+ node deep-blue concentric-ring
// Studio Panorama canvas component (team hover linkage + minimalist search & status filter).
// Not wired into StudioScreen yet (entry wiring & drill-down reserved for #6414).
import { memo, useId, useMemo, useState } from 'react';
import { Platform, Pressable, View, useWindowDimensions } from 'react-native';
import Svg, {
  Circle, Defs, Ellipse, G, Line, LinearGradient, Path, Polygon, RadialGradient, Rect, Stop, Text as SvgText,
} from 'react-native-svg';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-studio';
import type { OrgLiveFlowEdge, OrgLiveFlowEvent } from './org-live-flow';
import type { OrgData } from './org-model';
import type { StudioMember } from './studio-model';
import {
  PANORAMA_PALETTE, buildStudioPanoramaLayout, computePanoramaFocus,
  type PanoramaStarStatus, type PanoramaStatusFilter, type PanoramaTeamDisc,
} from './studio-panorama-model';
import { radius } from './theme';
import { Text, TextInput } from './ui-text';

const C = PANORAMA_PALETTE;

export interface StudioPanoramaCanvasProps {
  members: readonly StudioMember[];
  orgData?: OrgData | null;
  liveFlowEvents?: readonly OrgLiveFlowEvent[];
  liveFlowEdges?: readonly OrgLiveFlowEdge[];
  width?: number;
  height?: number;
  windowLabel?: string;
  initialHoveredTeamId?: string | null;
  initialStatusFilter?: PanoramaStatusFilter;
  initialSearchQuery?: string;
  onSelectTeam?: (team: PanoramaTeamDisc) => void;
}

const starFill = (s: PanoramaStarStatus) =>
  s === 'working' ? C.starWorking : s === 'idle' ? C.starIdle : s === 'fault' ? C.starFault : s === 'offline' ? C.bgMid : C.starOnline;

function discStyle(tm: PanoramaTeamDisc, active: boolean, dimmed: boolean) {
  if (tm.tier === 'ungrouped') {
    return { fill: C.discUngroupedFill, stroke: active ? C.starFocusRing : C.discUngroupedStroke, sw: active ? 1.4 : 1, text: active ? C.textPrimary : C.textMuted, op: dimmed ? 0.34 : active ? 0.96 : 0.78 };
  }
  if (tm.tier === 'micro') {
    return { fill: C.discMicroFill, stroke: active ? C.starFocusRing : C.discMicroStroke, sw: active ? 1.4 : 1, text: active ? C.textPrimary : C.textSecondary, op: dimmed ? 0.34 : active ? 1 : 0.86 };
  }
  const prim = tm.tier === 'primary';
  return {
    fill: prim ? C.discPrimaryFill : C.discSecondaryFill,
    stroke: active ? C.starFocusRing : prim ? C.discPrimaryStroke : C.discSecondaryStroke,
    sw: active ? 1.9 : tm.rank === 0 ? 1.6 : prim ? 1.25 : 1.05,
    text: C.textPrimary, op: dimmed ? 0.32 : 1,
  };
}

const StudioPanoramaCanvas = memo(function StudioPanoramaCanvas({
  members, orgData, liveFlowEvents, liveFlowEdges, width: propW, height: propH, windowLabel,
  initialHoveredTeamId = null, initialStatusFilter = 'all', initialSearchQuery = '', onSelectTeam,
}: StudioPanoramaCanvasProps) {
  const { t } = useTranslation();
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const win = useWindowDimensions();
  const [measured, setMeasured] = useState({ width: propW ?? win.width, height: propH ?? Math.max(460, win.height - 80) });
  const [hoveredTeamId, setHoveredTeamId] = useState<string | null>(initialHoveredTeamId);
  const [statusFilter, setStatusFilter] = useState<PanoramaStatusFilter>(initialStatusFilter);
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery);

  const width = propW ?? measured.width, height = propH ?? measured.height;
  const ungroupedLabel = t('studio.panoramaUngrouped');
  const layout = useMemo(
    () => buildStudioPanoramaLayout({ members, orgData, liveFlowEvents, liveFlowEdges, width, height, ungroupedLabel }),
    [members, orgData, liveFlowEvents, liveFlowEdges, width, height, ungroupedLabel],
  );
  const focus = useMemo(() => computePanoramaFocus(layout, { hoveredTeamId, statusFilter, searchQuery }), [layout, hoveredTeamId, statusFilter, searchQuery]);
  const hoveredTeam = useMemo(() => (hoveredTeamId ? layout.teams.find(tm => tm.id === hoveredTeamId) ?? null : null), [layout.teams, hoveredTeamId]);
  const calloutStars = useMemo(() => {
    if (!focus.calloutNodeIds.length) return [];
    const byId = new Map(layout.stars.map(s => [s.nodeId, s]));
    return focus.calloutNodeIds.map(id => byId.get(id)).filter((s): s is NonNullable<typeof s> => Boolean(s));
  }, [focus.calloutNodeIds, layout.stars]);

  const filters: ReadonlyArray<{ id: PanoramaStatusFilter; label: string; dot?: string }> = [
    { id: 'all', label: t('studio.panoramaFilterAll') },
    { id: 'working', label: t('studio.panoramaFilterWorking'), dot: C.starWorking },
    { id: 'fault', label: t('studio.panoramaFilterFault'), dot: C.starFault },
  ];
  const compactBar = width < 820;
  const hasSearchOrFilter = searchQuery.trim().length > 0 || statusFilter !== 'all';
  const { hub } = layout;

  return (
    <View
      testID="studio-panorama-canvas"
      style={{ position: 'relative', width: propW ?? '100%', height: propH ?? '100%', minHeight: 360, backgroundColor: C.bgEdge, overflow: 'hidden' }}
      onLayout={e => {
        if (propW !== undefined && propH !== undefined) return;
        const { width: w, height: h } = e.nativeEvent.layout;
        if (w > 0 && h > 0 && (Math.abs(w - measured.width) > 1 || Math.abs(h - measured.height) > 1)) setMeasured({ width: w, height: h });
      }}
    >
      <Svg width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`}>
        <Defs>
          <RadialGradient id={`bg-${uid}`} cx="50%" cy="54%" r="62%">
            <Stop offset="0%" stopColor={C.bgCenter} stopOpacity="1" />
            <Stop offset="52%" stopColor={C.bgMid} stopOpacity="1" />
            <Stop offset="100%" stopColor={C.bgEdge} stopOpacity="1" />
          </RadialGradient>
          <RadialGradient id={`hg-${uid}`} cx="50%" cy="50%" r="50%">
            <Stop offset="0%" stopColor="#3B7BF7" stopOpacity="0.46" />
            <Stop offset="60%" stopColor="#1D4ED8" stopOpacity="0.16" />
            <Stop offset="100%" stopColor="#071636" stopOpacity="0" />
          </RadialGradient>
          <LinearGradient id={`an-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor="#66A6FF" />
            <Stop offset="100%" stopColor="#2EE5C4" />
          </LinearGradient>
        </Defs>

        <Rect x={0} y={0} width={layout.width} height={layout.height} fill={`url(#bg-${uid})`} />
        <Path d={layout.stage.pathD} fill={C.stageFill} stroke={C.stageOuterRim} strokeWidth={1.2} />
        <Ellipse cx={layout.stage.cx} cy={layout.stage.cy} rx={layout.stage.rx * 0.94} ry={layout.stage.ry * 0.92} fill="none" stroke={C.stageInnerRim} strokeWidth={0.9} />
        {layout.rings.map(r => <Path key={`r-${r.ringIndex}`} d={r.pathD} fill="none" stroke={C.orbitStroke} strokeWidth={0.85} />)}

        {layout.teams.map(tm => {
          const hot = focus.active && focus.highlightedTeamIds.has(tm.id);
          return (
            <Line key={`t-${tm.id}`} x1={hub.x} y1={hub.y + hub.r * 0.72} x2={tm.x} y2={tm.y - tm.ry * 0.65}
              stroke={hot ? C.starFocusRing : tm.tier === 'primary' ? C.tetherPrimary : C.tetherMuted}
              strokeWidth={hot ? 1.1 : 0.75} strokeDasharray={tm.dashed ? '3 4' : undefined} opacity={focus.active && !hot ? 0.25 : 1} />
          );
        })}

        {layout.flows.map(f => {
          const stroke = f.kind === 'delivery' ? C.flowDelivery : C.flowDispatch;
          const d = `M${f.x1.toFixed(1)},${f.y1.toFixed(1)} Q${f.cx.toFixed(1)},${f.cy.toFixed(1)} ${f.x2.toFixed(1)},${f.y2.toFixed(1)}`;
          const dim = focus.active && !focus.highlightedNodeIds.has(f.fromNodeId) && !focus.highlightedNodeIds.has(f.toNodeId);
          return (
            <G key={`f-${f.id}`} opacity={dim ? 0.14 : 0.92}>
              <Path d={d} fill="none" stroke={stroke} strokeWidth={3.2} opacity={0.18} />
              <Path d={d} fill="none" stroke={stroke} strokeWidth={1.15} opacity={0.84} />
              <G transform={`translate(${f.headX.toFixed(1)}, ${f.headY.toFixed(1)}) rotate(${f.headAngle.toFixed(1)})`}>
                {f.kind === 'delivery'
                  ? (<><Circle cx={0} cy={0} r={7} fill={C.flowDelivery} opacity={0.26} /><Polygon points="0,-4.8 4.8,0 0,4.8 -4.8,0" fill="#FFE699" stroke={C.flowDelivery} strokeWidth={0.9} /></>)
                  : (<><Circle cx={0} cy={0} r={6.5} fill={C.flowDispatch} opacity={0.28} /><Polygon points="7,0 -4.5,-2.6 -2.2,0 -4.5,2.6" fill="#E6F7FF" /></>)}
              </G>
            </G>
          );
        })}

        {layout.teams.map(tm => {
          const hot = hoveredTeamId === tm.id || (focus.active && focus.highlightedTeamIds.has(tm.id));
          const st = discStyle(tm, hot, focus.active && !hot);
          const fs = tm.tier === 'primary' ? (tm.rank === 0 ? Math.max(11, Math.min(15, tm.rx * 0.23)) : Math.max(10.5, Math.min(13.5, tm.rx * 0.22)))
            : tm.tier === 'micro' ? Math.max(9.5, Math.min(11.5, tm.rx * 0.22)) : Math.max(10, Math.min(12.5, tm.rx * 0.22));
          const label = tm.name.length > 9 ? `${tm.name.slice(0, 8)}…` : tm.name;
          return (
            <G key={`tm-${tm.id}`} opacity={st.op}>
              {tm.tier === 'primary' && <Ellipse cx={tm.x} cy={tm.y} rx={tm.rx + 4} ry={tm.ry + 3} fill="none" stroke={st.stroke} strokeWidth={hot ? 2.4 : 1.1} opacity={hot ? 0.34 : 0.14} />}
              <Ellipse cx={tm.x} cy={tm.y} rx={tm.rx} ry={tm.ry} fill={st.fill} stroke={st.stroke} strokeWidth={st.sw} strokeDasharray={tm.dashed ? '4 4' : undefined} />
              <SvgText x={tm.x} y={tm.y + fs * 0.34} textAnchor="middle" fontSize={fs} fontWeight={tm.tier === 'primary' ? '600' : '400'} fill={st.text}>
                {`${label}  ${tm.count}`}
              </SvgText>
            </G>
          );
        })}

        {layout.people.map(p => (
          <G key={`p-${p.userId}`} opacity={focus.active ? 0.35 : 0.88}>
            <Circle cx={p.x} cy={p.y} r={p.r} fill="#10254D" stroke="rgba(162, 198, 248, 0.52)" strokeWidth={1.1} />
            <Circle cx={p.x} cy={p.y - p.r * 0.2} r={p.r * 0.28} fill="#C8DCF8" />
            <Path d={`M${(p.x - p.r * 0.44).toFixed(1)},${(p.y + p.r * 0.56).toFixed(1)} C${(p.x - p.r * 0.34).toFixed(1)},${(p.y + p.r * 0.14).toFixed(1)} ${(p.x + p.r * 0.34).toFixed(1)},${(p.y + p.r * 0.14).toFixed(1)} ${(p.x + p.r * 0.44).toFixed(1)},${(p.y + p.r * 0.56).toFixed(1)}`} fill="#C8DCF8" />
          </G>
        ))}

        {layout.stars.map(s => {
          const hot = focus.active && focus.highlightedNodeIds.has(s.nodeId);
          const dim = focus.active && !hot;
          const drawR = hot ? s.r * 1.18 : s.r, offline = s.visualStatus === 'offline';
          return (
            <G key={s.nodeId} opacity={dim ? 0.15 : 1}>
              {!dim && (s.visualStatus === 'working' || s.visualStatus === 'fault') && (
                <Circle cx={s.x} cy={s.y} r={drawR * 1.95} fill={s.visualStatus === 'working' ? C.starWorkingGlow : C.starFaultGlow} opacity={hot ? 0.68 : 0.42} />
              )}
              {hot && <Circle cx={s.x} cy={s.y} r={drawR + 1.9} fill="none" stroke={C.starFocusRing} strokeWidth={0.95} opacity={0.9} />}
              <Circle cx={s.x} cy={s.y} r={drawR} fill={starFill(s.visualStatus)} stroke={offline ? C.starOfflineStroke : hot ? C.textPrimary : 'none'} strokeWidth={offline ? 1.05 : hot ? 0.7 : 0} />
            </G>
          );
        })}

        {calloutStars.map(s => {
          const right = s.x >= layout.stage.cx;
          const lx = Math.max(54, Math.min(layout.width - 54, s.x + (right ? 10 : -10)));
          const ly = Math.max(48, Math.min(layout.height - 14, s.y - 8));
          return (
            <G key={`co-${s.nodeId}`}>
              <Line x1={s.x} y1={s.y} x2={lx} y2={ly} stroke={C.starFocusRing} strokeWidth={0.9} opacity={0.8} />
              <SvgText x={lx + (right ? 4 : -4)} y={ly + 3} textAnchor={right ? 'start' : 'end'} fontSize={10.5} fontWeight="600" fill={C.textPrimary}>
                {s.displayName.length > 12 ? `${s.displayName.slice(0, 11)}…` : s.displayName}
              </SvgText>
            </G>
          );
        })}

        <G>
          <Circle cx={hub.x} cy={hub.y} r={hub.r * 1.85} fill={`url(#hg-${uid})`} />
          <Circle cx={hub.x} cy={hub.y} r={hub.r} fill={C.hubFill} stroke={C.hubOuterRing} strokeWidth={1.6} />
          <Circle cx={hub.x} cy={hub.y} r={hub.r * 0.86} fill="none" stroke="rgba(130, 178, 255, 0.34)" strokeWidth={1} />
          <Path d={`M${(hub.x - hub.r * 0.88).toFixed(1)},${(hub.y - hub.r * 0.36).toFixed(1)} A${hub.r.toFixed(1)},${hub.r.toFixed(1)} 0 0,1 ${(hub.x + hub.r * 0.25).toFixed(1)},${(hub.y - hub.r * 0.96).toFixed(1)}`} fill="none" stroke={C.hubGoldArc} strokeWidth={1.8} strokeLinecap="round" />
          <Path d={`M${(hub.x - hub.r * 0.34).toFixed(1)},${(hub.y + hub.r * 0.14).toFixed(1)} L${(hub.x - hub.r * 0.16).toFixed(1)},${(hub.y - hub.r * 0.34).toFixed(1)} L${(hub.x + hub.r * 0.02).toFixed(1)},${(hub.y + hub.r * 0.14).toFixed(1)} M${(hub.x + hub.r * 0.08).toFixed(1)},${(hub.y + hub.r * 0.14).toFixed(1)} L${(hub.x + hub.r * 0.08).toFixed(1)},${(hub.y - hub.r * 0.34).toFixed(1)} L${(hub.x + hub.r * 0.32).toFixed(1)},${(hub.y + hub.r * 0.14).toFixed(1)} L${(hub.x + hub.r * 0.32).toFixed(1)},${(hub.y - hub.r * 0.34).toFixed(1)}`} fill="none" stroke={`url(#an-${uid})`} strokeWidth={Math.max(2, hub.r * 0.078)} strokeLinecap="round" strokeLinejoin="round" />
          <SvgText x={hub.x} y={hub.y + hub.r * 0.54} textAnchor="middle" fontSize={Math.max(6.8, Math.min(9.5, hub.r * 0.195))} fontWeight="500" fill={C.textPrimary}>
            {t('studio.panoramaHubSubtitle', { count: hub.totalCount })}
          </SvgText>
        </G>
      </Svg>

      <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, top: 0, width: layout.width, height: layout.height }}>
        {layout.teams.map(tm => (
          <Pressable key={`hit-${tm.id}`} testID={`panorama-team-disc-${tm.id}`} accessibilityRole="button"
            accessibilityLabel={t('studio.panoramaTeamHoverHint', { name: tm.name, count: tm.count })}
            onHoverIn={() => setHoveredTeamId(tm.id)}
            onHoverOut={() => setHoveredTeamId(cur => (cur === tm.id ? null : cur))}
            onPress={() => { if (onSelectTeam) onSelectTeam(tm); else setHoveredTeamId(cur => (cur === tm.id ? null : tm.id)); }}
            style={{ position: 'absolute', left: tm.x - tm.rx, top: tm.y - tm.ry, width: tm.rx * 2, height: tm.ry * 2, borderRadius: radius.pill, ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as object) : null) }}
          />
        ))}
      </View>

      <View testID="panorama-topbar" pointerEvents="box-none" style={{ position: 'absolute', top: 14, left: 16, right: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, height: 32, borderRadius: radius.pill, backgroundColor: C.barBg, borderWidth: 1, borderColor: searchQuery.trim() ? C.pillActiveBorder : C.barBorder, width: compactBar ? 156 : 196 }}>
          <Ionicons name="search-outline" size={14} color={C.textSecondary} />
          <TextInput testID="panorama-search-input" value={searchQuery} onChangeText={setSearchQuery} placeholder={t('studio.panoramaSearchPlaceholder')} placeholderTextColor={C.textMuted}
            style={{ flex: 1, color: C.textPrimary, fontSize: 12, paddingVertical: 0, outlineStyle: 'none' } as object} />
          {searchQuery.length > 0 && (
            <Pressable testID="panorama-search-clear" accessibilityRole="button" onPress={() => setSearchQuery('')}>
              <Ionicons name="close-circle" size={14} color={C.textSecondary} />
            </Pressable>
          )}
        </View>

        <View testID="panorama-status-filters" style={{ flexDirection: 'row', alignItems: 'center', gap: 2, padding: 3, height: 32, borderRadius: radius.pill, backgroundColor: C.barBg, borderWidth: 1, borderColor: C.barBorder }}>
          {filters.map(f => {
            const active = statusFilter === f.id;
            return (
              <Pressable key={f.id} testID={`panorama-filter-${f.id}`} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={() => setStatusFilter(f.id)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 5, height: 24, paddingHorizontal: 9, borderRadius: radius.pill, backgroundColor: active ? C.pillActiveBg : 'transparent', borderWidth: active ? 1 : 0, borderColor: active ? C.pillActiveBorder : 'transparent' }}>
                {f.dot && <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: f.dot }} />}
                <Text style={{ fontSize: 11.5, fontWeight: active ? '600' : '500', color: active ? C.textPrimary : C.textSecondary }}>{f.label}</Text>
              </Pressable>
            );
          })}
        </View>

        {!compactBar && (
          <View testID="panorama-scope-pill" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 32, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: C.barBg, borderWidth: 1, borderColor: C.barBorder }}>
            <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: C.hubGoldArc }} />
            <Text style={{ fontSize: 12, fontWeight: '600', color: C.textPrimary }}>{t('studio.orgAll')}</Text>
            <Text style={{ fontSize: 11, color: C.textMuted }}>|</Text>
            <Text style={{ fontSize: 11.5, color: C.textSecondary }}>{windowLabel || t('studio.panoramaWindowLabel')}</Text>
          </View>
        )}
      </View>

      {(hoveredTeam || hasSearchOrFilter) && (
        <View testID="panorama-focus-pill" pointerEvents="none" style={{ position: 'absolute', left: 16, bottom: 14, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, height: 26, borderRadius: radius.pill, backgroundColor: C.barBg, borderWidth: 1, borderColor: C.pillActiveBorder }}>
          <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: C.starFocusRing }} />
          <Text style={{ fontSize: 11.5, color: C.textPrimary }}>
            {hoveredTeam && !hasSearchOrFilter
              ? t('studio.panoramaTeamHoverHint', { name: hoveredTeam.name, count: hoveredTeam.count })
              : focus.matchedCount > 0 ? t('studio.panoramaMatches', { count: focus.matchedCount }) : t('studio.panoramaNoMatches')}
          </Text>
        </View>
      )}

      {layout.stars.length === 0 && (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
          <Text testID="panorama-empty" style={{ fontSize: 13, color: C.textSecondary }}>{t('studio.panoramaEmpty')}</Text>
        </View>
      )}
    </View>
  );
});

export default StudioPanoramaCanvas;
