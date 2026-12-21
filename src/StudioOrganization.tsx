import { useStudioPalette, useStudioStyles } from './studio-appearance';
import type { StudioPalette } from './studio-palette';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Text } from './ui-text';
import { radius } from './theme';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import type { OrgData } from './org-model';
import { parseStudioGradeRank, type StudioMember } from './studio-model';
import { studioOrganization, teamPath, type StudioTeam } from './studio-organization';

interface Props {
  org: OrgData | null;
  members: readonly StudioMember[];
  expanded?: string | null;
  selected: string | null;
  onExpand: (id: string | null) => void;
  onEmployee: (id: string | null) => void;
  onEnter: (id: string) => void;
}
const groupKey = (g: StudioTeam) => g.id === null ? 'ungrouped' : 'team-' + g.id;

// One mark per visible employee. Use a single vector path for each state instead of 500 views.
function PeopleMarks({ team, width, color }: { team: StudioTeam; width: number; color: string }) {
  const P = useStudioPalette();
  const cols = Math.max(1, Math.floor(width / 7));
  const paths = new Map<string, string>();
  team.people.forEach((m, i) => {
    const tint = m.status === 'working' ? P.emerald : m.status === 'online' ? color : (P.mode === 'light' ? '#A6B8CF' : '#374155');
    paths.set(tint, (paths.get(tint) ?? '') + `M${i % cols * 7} ${Math.floor(i / cols) * 7}h4v4h-4Z`);
  });
  return <Svg width={width} height={Math.min(47, Math.max(7, Math.ceil(team.people.length / cols) * 7))}
    viewBox={`0 0 ${width} ${Math.max(7, Math.ceil(team.people.length / cols) * 7)}`} preserveAspectRatio="none">
    {[...paths].map(([tint, d]) => <Path key={tint} d={d} fill={tint} opacity={tint === P.emerald ? 1 : .76} />)}
  </Svg>;
}

function Trunk({ cols, width, active, color }: { cols: number; width: number; active: number; color: string }) {
  const P = useStudioPalette();
  const slot = (width + 12) / cols, first = slot / 2 - 6;
  const center = width / 2;
  return <Svg width={width} height={35} pointerEvents="none">
    <Path d={`M${center} 0V16 M${first} 16H${width - first}`} stroke={P.borderBright} fill="none" />
    {Array.from({ length: cols }, (_, i) => <Path key={i} d={`M${first + slot * i} 16V35`} stroke={P.borderBright} />)}
    {active >= 0 && active < cols && <Path d={`M${center} 0V16H${first + slot * active}V35`}
      stroke={color} strokeWidth={1.5} fill="none" strokeLinejoin="round" />}
  </Svg>;
}

export default function StudioOrganization({ org, members, expanded, selected, onExpand, onEmployee, onEnter }: Props) {
  const P = useStudioPalette();
  const s = useStudioStyles(makeStyles);
  const tones = [P.blue, P.cyan, P.purple, P.amber];
  const toneOf = (t: StudioTeam, i: number) => t.id ? tones[i % tones.length] : P.textSecondary;
  const status = (m: StudioMember) => m.status === 'working' ? P.emerald : m.status === 'online' ? P.blue : P.textMuted;
  const { t } = useTranslation();
  const [width, setWidth] = useState(0);
  const [filterWorking, setWorkOnly] = useState(false);
  const highlight = useRef<View>(null);
  const heading = useRef<View>(null);
  const [short, setShort] = useState(false);
  const [page, setPage] = useState(0);
  const ungrouped = t('studio.panoramaUngrouped');
  const tree = useMemo(() => studioOrganization(org, members, ungrouped), [org, members, ungrouped]);
  const { roots, placements } = tree;
  const chosen = selected ? placements.get(selected) : undefined;
  const team = chosen ?? (expanded === null && tree.other.people.length ? tree.other : tree.teams.get(expanded ?? ''))
    ?? roots.find(r => r.children.length) ?? roots[0];
  // A search may land outside the current filter or page. Temporarily show
  // the match, keeping the previous list intact when the inspector closes.
  const workOnly = filterWorking && (!chosen || chosen.direct.some(m => m.nodeId === selected && m.status === 'working'));
  useEffect(() => {
    // Keep the initial overview. A team change should not inherit the
    // previous branch's scroll offset, especially in short desktop windows.
    if (!width || (!selected && expanded === undefined)) return;
    const frame = requestAnimationFrame(() => {
      const target = selected ? highlight : heading;
      const element = target.current as (View & { scrollIntoView?: (options: ScrollIntoViewOptions) => void }) | null;
      element?.scrollIntoView?.({ block: !selected && short ? 'start' : 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [selected, expanded, width, short, team?.id, workOnly]);
  if (!team) return null;
  const path = teamPath(team);
  const leadIndex = roots.indexOf(path[0]);
  const color = toneOf(path[0], leadIndex);
  const gutter = width < 760 ? 12 : 24;
  const inner = Math.max(1, width - gutter * 2);
  const cols = Math.max(1, Math.min(roots.length, Math.floor((inner + 12) / 188)));
  const cell = Math.floor((inner + 12) / cols - 12);
  const gridCols = Math.max(1, Math.floor((inner + 10) / (width < 560 ? 154 : 191)));
  const gridWidth = Math.floor((inner + 10) / gridCols - 10);
  const showMembers = team.children.length <= 8 && team.children.every(c => c.people.length <= 5 && !c.children.length);
  const maxColumns = Math.min(gridCols, showMembers ? 4 : 6);
  const columns = Math.ceil(team.children.length / Math.ceil(team.children.length / maxColumns)) || 1;
  const cellWidth = Math.floor((inner + 10) / columns - 10);
  const roster = team.children.length && !workOnly ? team.direct : team.people.filter(m => !workOnly || m.status === 'working');
  const pageSize = gridCols * 5;
  const pageMax = Math.max(0, Math.ceil(roster.length / pageSize) - 1);
  const index = selected ? roster.findIndex(m => m.nodeId === selected) : -1;
  const current = index < 0 ? Math.min(pageMax, page) : Math.floor(index / pageSize);
  const people = roster.slice(current * pageSize, (current + 1) * pageSize);
  const working = roots.reduce((a, b) => a + b.working, 0);
  const choose = (next: StudioTeam, nextPage = 0, onlyWorking = false) => {
    onExpand(next.id);
    setPage(nextPage);
    setWorkOnly(onlyWorking);
    onEmployee(null);
  };
  return (
    <ScrollView testID="studio-organization" style={{ flex: 1, backgroundColor: P.canvasBg }}
      onLayout={e => {
        setWidth(Math.floor(e.nativeEvent.layout.width));
        setShort(e.nativeEvent.layout.height < 500);
      }}
      contentContainerStyle={{ paddingHorizontal: gutter, paddingTop: 20, paddingBottom: 42 }}>
      <View testID="studio-org-count" style={[s.row, s.root]}>
        <Ionicons name="git-network-outline" color={P.cyan} size={19} />
        <Text style={[s.name, { fontSize: 16 }]}>{t('studio.orgVisible', { n: placements.size })}</Text>
        <View style={s.split} />
        <Text style={s.muted}>{t('studio.orgTeams', { n: tree.teams.size })}</Text>
        <Text style={[s.muted, { color: P.emerald }]}>{t('studio.liveTeamStatus', { count: working })}</Text>
      </View>
      <Trunk cols={cols} width={inner} active={leadIndex} color={color} />
      <View style={[s.grid, { gap: 12 }]}>
        {roots.map((item, i) => {
          const tone = toneOf(item, i);
          const active = item === path[0];
          return (
            <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} key={groupKey(item)}
              testID={'studio-root-' + groupKey(item)} onPress={() => choose(item)}
              style={({ pressed }) => [s.tile, { width: cell, backgroundColor: active || pressed ? P.cardElevatedBg : P.cardBg,
                borderColor: active ? tone : P.border, borderStyle: item.id ? 'solid' : 'dashed' }]}>
              <View style={s.row}>
                <View style={{ width: 4, height: 15, backgroundColor: tone, borderRadius: radius.inline }} />
                <Text numberOfLines={1} style={[s.name, s.fill]}>{item.name}</Text>
                <Text style={s.count}>{item.people.length}</Text>
              </View>
              <View style={s.row}>
                <Text style={s.muted}>{t('studio.orgOnline', { n: item.online })}</Text>
                {item.working > 0 && <Text style={[s.muted, { color: P.emerald }]}>{t('studio.liveTeamStatus', { count: item.working })}</Text>}
              </View>
              <PeopleMarks team={item} width={Math.max(1, cell - 30)} color={tone} />
            </Pressable>
          );
        })}
      </View>
      <View ref={heading} style={[s.row, { marginTop: 18, flexWrap: 'wrap', minHeight: 36 }]}>
        <View style={[s.row, { flex: 1, minWidth: Math.min(inner, 238), flexWrap: 'wrap' }]}>
          {path.map((item, i) => <Pressable testID={'studio-breadcrumb-' + groupKey(item)} key={groupKey(item)}
            accessibilityRole="button" onPress={() => choose(item)} style={s.row}>
            <Ionicons name={i ? 'chevron-forward' : 'git-branch-outline'} size={14} color={color} />
            <Text style={[s.name, item !== team && { color: P.textSecondary }]}>{item.name}</Text>
          </Pressable>)}
          <Text style={s.muted}>{team.people.length}</Text>
        </View>
        {(workOnly || team.working > 0) && <Pressable accessibilityRole="button" accessibilityState={{ selected: workOnly }}
          onPress={() => choose(team, 0, !workOnly)} testID="studio-org-working"
          style={[s.btn, workOnly && { backgroundColor: P.emeraldSoft }]}>
          <View style={[s.dot, { backgroundColor: P.emerald }]} />
          <Text style={[s.muted, { color: P.emerald }]}>{t(workOnly ? 'studio.panoramaFilterAll' : 'studio.orgOnlyWorking')}</Text>
        </Pressable>}
        {team.id && team.people.length > 0 && <Pressable testID="studio-org-open" accessibilityRole="button"
          style={[s.btn, { backgroundColor: P.blueSoft }]} onPress={() => onEnter(team.id!)}>
          <Text style={[s.muted, { color: P.textBright }]}>{t('studio.orgCollaboration')}</Text>
          <Ionicons name="arrow-forward" size={14} color={P.blue} />
        </Pressable>}
      </View>
      {!workOnly && team.children.length > 0 && <>
        <Text style={s.heading}>{t('studio.orgBranches', { n: team.children.length })}</Text>
        <View style={s.grid}>
          {team.children.map(child => (
            <View key={groupKey(child)} style={[s.branch, { width: cellWidth }]}>
            <Pressable accessibilityRole="button" testID={'studio-child-' + groupKey(child)}
              onPress={() => choose(child)} style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [s.branchHead,
                (pressed || hovered) && { backgroundColor: P.cardElevatedBg }]}>
              <View style={s.row}>
                <Ionicons name="people-outline" color={color} size={16} />
                <Text numberOfLines={1} style={[s.label, s.fill]}>{child.name}</Text>
                <Text style={[s.name, { fontSize: 13 }]}>{child.people.length}</Text>
              </View>
              <View style={s.row}>
                <Text style={[s.muted, s.fill, child.working > 0 && { color: P.emerald }]} numberOfLines={1}>
                  {child.working ? t('studio.liveTeamStatus', { count: child.working }) :
                    child.children.length ? t('studio.orgBranches', { n: child.children.length }) : t('studio.orgOnline', { n: child.online })}
                </Text>
                <Ionicons name="chevron-forward" color={P.textSecondary} size={13} />
              </View>
            </Pressable>
            {showMembers && child.people.length > 0 && <View style={s.roster}>
              {child.people.map(m => {
                const grade = parseStudioGradeRank(m.grade);
                return <Pressable accessibilityRole="button" key={m.nodeId} testID={'studio-branch-person-' + m.nodeId}
                  onPress={() => onEmployee(m.nodeId)} style={({ pressed }) => [s.row, s.line, pressed && { backgroundColor: P.blueSoft }]}>
                  <View style={[s.dot, { backgroundColor: status(m) }]} />
                  <Text style={[s.fill, { color: P.text, fontSize: 12 }]} numberOfLines={1}>{m.displayName}</Text>
                  {m.status === 'working' ? <Text style={[s.muted, { color: P.emerald }]}>{t('studio.nodeWorkingLive')}</Text>
                    : grade ? <Text style={s.muted}>D{grade}</Text> : null}
                </Pressable>;
              })}
            </View>}
            </View>
          ))}
        </View>
      </>}
      {(roster.length > 0 || !team.children.length || workOnly) && <>
        <View style={s.row}>
          <Text style={[s.heading, s.fill]}>{t(workOnly ? 'studio.nodeWorkingLive' : team.children.length ? 'studio.orgDirect' : 'studio.teamMembers')} · {roster.length}</Text>
          {pageMax > 0 && <>
            <Pressable accessibilityRole="button" disabled={!current} accessibilityLabel={t('studio.previous')} testID="studio-org-prev"
              style={s.btn} onPress={() => choose(team, current - 1, workOnly)}>
              <Ionicons name="chevron-back" size={16} color={current ? P.text : P.textMuted} />
            </Pressable>
            <Text style={s.muted}>{current + 1} / {pageMax + 1}</Text>
            <Pressable accessibilityRole="button" disabled={current === pageMax} accessibilityLabel={t('studio.next')} testID="studio-org-next"
              style={s.btn} onPress={() => choose(team, current + 1, workOnly)}>
              <Ionicons name="chevron-forward" size={16} color={current < pageMax ? P.text : P.textMuted} />
            </Pressable>
          </>}
        </View>
        <View style={s.grid}>
          {people.map(person => {
            const rank = parseStudioGradeRank(person.grade);
            const doing = person.status === 'working';
            const subtitle = doing ? person.statusDetail || t('studio.nodeWorkingLive')
              : person.status === 'offline' ? t('studio.nodeFaulted')
              : person.status === 'idle' ? t('studio.nodeStatusIdle') : t('studio.teamReady');
            return (
              <Pressable key={person.nodeId} testID={'studio-employee-' + person.nodeId} accessibilityRole="button"
                ref={selected === person.nodeId ? highlight : undefined}
                accessibilityState={{ selected: selected === person.nodeId }} onPress={() => onEmployee(person.nodeId)}
                style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [s.row, s.person, { width: gridWidth },
                  (pressed || hovered) && { backgroundColor: P.cardElevatedBg },
                  selected === person.nodeId && { backgroundColor: P.blueSoft, borderColor: P.cyan }]}>
                <View style={[s.avatar, { backgroundColor: doing ? P.emeraldSoft : P.blueSoft }]}>
                  <Text style={{ color: doing ? P.emerald : color, fontWeight: '600' }}>{Array.from(person.displayName)[0]}</Text>
                  <View style={[s.dot, { position: 'absolute', bottom: 1, right: 1, backgroundColor: status(person) }]} />
                </View>
                <View style={[s.fill, { gap: 4 }]}>
                  <Text numberOfLines={1} style={s.label}>{person.displayName}</Text>
                  <Text numberOfLines={1} style={[s.muted, doing && { color: P.emerald }]}>{rank ? 'D' + rank + ' · ' : ''}{subtitle}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      </>}
    </ScrollView>
  );
}

function makeStyles(P: StudioPalette) {
  return StyleSheet.create({
    fill: { flex: 1, minWidth: 0 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    root: { alignSelf: 'center', justifyContent: 'center', paddingVertical: 12, paddingHorizontal: 17, gap: 12,
      borderRadius: radius.surface, borderWidth: 1, borderColor: P.blueBorder, backgroundColor: P.cardElevatedBg, flexWrap: 'wrap' },
    split: { height: 14, width: 1, backgroundColor: P.borderBright },
    dot: { width: 7, height: 7, borderRadius: radius.pill },
    tile: { gap: 9, padding: 14, borderRadius: radius.control, borderWidth: 1 },
    branch: { overflow: 'hidden', borderRadius: radius.item, borderWidth: 1, backgroundColor: P.topbarBg, borderColor: P.border },
    branchHead: { backgroundColor: P.cardBg, paddingHorizontal: 12, paddingVertical: 10, gap: 6 },
    roster: { paddingVertical: 4, borderTopWidth: 1, borderTopColor: P.border },
    line: { paddingHorizontal: 12, minHeight: 29 },
    person: { paddingHorizontal: 9, paddingVertical: 8, borderWidth: 1, borderColor: 'transparent', borderRadius: radius.item, backgroundColor: P.topbarBg },
    avatar: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: radius.control },
    btn: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 34, paddingHorizontal: 12, borderRadius: radius.item },
    name: { fontSize: 15, color: P.textBright, fontWeight: '600' },
    label: { fontSize: 13, color: P.text, fontWeight: '600' },
    count: { fontSize: 20, fontWeight: '600', fontVariant: ['tabular-nums'], color: P.textBright },
    heading: { color: P.textSecondary, fontSize: 12, fontWeight: '600', marginTop: 16, marginBottom: 10 },
    muted: { color: P.textSecondary, fontSize: 12, fontVariant: ['tabular-nums'] },
  });
}
