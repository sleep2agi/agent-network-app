import { useStudioPalette, useStudioStyles } from './studio-appearance';
import type { StudioPalette } from './studio-palette';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { radius } from './theme';
import { Ionicons } from './icons';
import { StudioPersonMark } from './StudioPersonMark';
import { useTranslation } from './i18n-react';
import type { OrgData } from './org-model';
import { parseStudioGradeRank, type StudioMember } from './studio-model';
import {
  describeTeamHierarchyMeta,
  studioDirectoryLayout,
  groupStudioRosterByStatus,
  orderStudioRosterByStatus,
  orderStudioTeamsForReadability,
  studioOrganization,
  studioTeamDensity,
  summarizeStudioOrganization,
  teamPath,
  type StudioRosterGroupKey,
  type StudioTeam,
  type StudioTeamDensityBar,
} from './studio-organization';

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

/** Compact proportional stacked bar (working / ready / offline) replacing sparse 500-dot matrices. */
function ActivityBar({ density, height = 5, accent }: { density: StudioTeamDensityBar; height?: number; accent: string }) {
  const P = useStudioPalette();
  return (
    <View style={{ flexDirection: 'row', height, borderRadius: radius.pill, overflow: 'hidden', backgroundColor: P.trackBg }}>
      {density.workingPct > 0 && (
        <View style={{ width: `${density.workingPct}%`, backgroundColor: P.emerald }} />
      )}
      {density.readyPct > 0 && (
        <View style={{ width: `${density.readyPct}%`, backgroundColor: accent, opacity: P.mode === 'light' ? 0.68 : 0.72 }} />
      )}
      {density.offlinePct > 0 && (
        <View style={{ width: `${density.offlinePct}%`, backgroundColor: P.fault, opacity: P.mode === 'light' ? 0.25 : 0.34 }} />
      )}
    </View>
  );
}

export default function StudioOrganization({ org, members, expanded, selected, onExpand, onEmployee, onEnter }: Props) {
  const P = useStudioPalette();
  const s = useStudioStyles(makeStyles);
  const statusColor = (m: StudioMember) => m.status === 'working' ? P.emerald : m.status === 'online' ? P.blue : m.status === 'idle' ? P.cyan : P.textMuted;
  const { t } = useTranslation();
  const [width, setWidth] = useState(0);
  const [filterWorking, setWorkOnly] = useState(false);
  const highlight = useRef<View>(null);
  const heading = useRef<View>(null);
  const [short, setShort] = useState(false);
  const [page, setPage] = useState(0);
  const ungrouped = t('studio.panoramaUngrouped');
  const tree = useMemo(() => studioOrganization(org, members, ungrouped), [org, members, ungrouped]);
  const summary = useMemo(() => summarizeStudioOrganization(tree), [tree]);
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
  const color = P.workspace.accent;
  const { rail, inset, rosterWidth, mainWidth, branchesWidth, gridCols, gridWidth } =
    studioDirectoryLayout(width, !workOnly && team.children.length > 0 && team.direct.length > 0);
  const orderedChildren = orderStudioTeamsForReadability(team.children);
  const showMembers = orderedChildren.length <= 8 && orderedChildren.every(c => c.people.length <= 5 && !c.children.length);
  const maxColumns = Math.max(1, Math.min(4, Math.floor((branchesWidth + 14) / (showMembers ? 234 : 264))));
  const columns = orderedChildren.length
    ? Math.ceil(orderedChildren.length / Math.ceil(orderedChildren.length / maxColumns))
    : 1;
  const cellWidth = Math.floor((branchesWidth + 14) / columns - 14);
  const rawRoster = team.children.length && !workOnly
    ? team.direct
    : team.people.filter(m => !workOnly || m.status === 'working');
  const roster = orderStudioRosterByStatus(rawRoster);
  const pageSize = rosterWidth ? 16 : gridCols * 6;
  const pageMax = Math.max(0, Math.ceil(roster.length / pageSize) - 1);
  const index = selected ? roster.findIndex(m => m.nodeId === selected) : -1;
  const current = index < 0 ? Math.min(pageMax, page) : Math.floor(index / pageSize);
  const people = roster.slice(current * pageSize, (current + 1) * pageSize);
  const rosterGroups = groupStudioRosterByStatus(people);
  const choose = (next: StudioTeam, nextPage = 0, onlyWorking = false) => {
    onExpand(next.id);
    setPage(nextPage);
    setWorkOnly(onlyWorking);
    onEmployee(null);
  };
  const groupTitle = (key: StudioRosterGroupKey, count: number) =>
    key === 'working' ? t('studio.orgGroupWorking', { n: count })
      : key === 'ready' ? t('studio.orgGroupReady', { n: count })
        : t('studio.orgGroupOffline', { n: count });
  const groupDotColor = (key: StudioRosterGroupKey) =>
    key === 'working' ? P.emerald : key === 'ready' ? P.blue : P.textMuted;

  const directory = (
    <View testID="studio-org-directory" style={rail ? s.rail : { marginBottom: 14, gap: 12 }}>
      <View testID="studio-org-count" style={rail ? s.overview : [s.row, s.wrap]}>
        <View style={[s.row, s.wrap]}>
          <Text style={s.name}>{t('studio.orgVisible', { n: summary.total })}</Text>
          <Text style={s.muted}>{t('studio.orgTeams', { n: summary.teamCount })}</Text>
        </View>
        <View style={[s.row, s.wrap, { columnGap: 14 }]}>
          {([
            [t('studio.nodeWorkingLive'), summary.working, P.emerald],
            [t('studio.orgReady'), summary.ready, P.blue],
            [t('studio.orgOffline'), summary.offline, P.textMuted],
          ] as const).map(([label, value, dot]) => (
            <View key={label} style={rail ? s.stat : [s.row, { gap: 5 }]}>
              <View style={[s.row, { gap: 5 }]}>
                <View style={[s.dot, { backgroundColor: dot }]} />
                <Text dense style={s.muted}>{label}</Text>
              </View>
              <Text dense style={rail ? s.number : s.count}>{value}</Text>
            </View>
          ))}
        </View>
      </View>
      {rail > 0 && <Text style={s.navTitle}>{t('studio.orgAll')}</Text>}
      <View style={rail ? { gap: 4 } : [s.row, s.wrap]}>
        {roots.map(item => {
          const active = item === path[0];
          return (
            <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} key={groupKey(item)}
              testID={'studio-root-' + groupKey(item)} onPress={() => choose(item)}
              style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                s.navItem, !rail && s.navChip,
                (pressed || hovered) && { backgroundColor: P.cardHoverBg },
                active && { backgroundColor: P.workspace.activeBg },
              ]}>
              <View testID={item.id === null ? 'studio-org-summary-ungrouped' : undefined} style={[s.row, rail > 0 ? s.fill : { flexShrink: 1 }]}>
                {rail > 0 && <Ionicons name={item.id ? 'folder-outline' : 'people-outline'}
                  size={18} color={active ? P.workspace.accent : P.textMuted} />}
                <Text numberOfLines={1} style={[s.navName, rail > 0 && s.fill, active && s.activeText]}>{item.name}</Text>
                {item.working > 0 && <View style={[s.dot, { backgroundColor: P.emerald }]} />}
                <Text dense style={[s.count, active && s.activeText]}>{item.people.length}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );

  const header = (
    <View ref={heading} style={[s.row, s.sectionHeader]}>
      <View style={[s.row, { flex: 1, minWidth: Math.min(mainWidth, 205), flexWrap: 'wrap', gap: 6 }]}>
        {path.map((item, i) => (
          <Pressable testID={'studio-breadcrumb-' + groupKey(item)} key={groupKey(item)}
            accessibilityRole="button" onPress={() => choose(item)} style={[s.row, { gap: 6, maxWidth: '100%', minHeight: 36 }]}>
            {i > 0 && <Ionicons name="chevron-forward" size={15} color={P.textMuted} />}
            <Text numberOfLines={1} style={[s.title, !rail && { fontSize: 19 }, item !== team && s.ancestor]}>{item.name}</Text>
          </Pressable>
        ))}
        <Text style={s.muted}>{t('studio.orgScopeTotal', { n: team.people.length })}</Text>
      </View>
      <View style={[s.row, { gap: 6, flexWrap: 'wrap' }]}>
        {(workOnly || team.working > 0) && (
          <Pressable accessibilityRole="button" accessibilityState={{ selected: workOnly }}
            onPress={() => choose(team, 0, !workOnly)} testID="studio-org-working"
            style={[s.btn, { borderWidth: 1, borderColor: workOnly ? P.emeraldBorder : P.border, backgroundColor: workOnly ? P.emeraldSoft : P.cardBg }]}>
            <View style={[s.dot, { backgroundColor: P.emerald }]} />
            <Text style={[s.muted, { color: P.emerald, fontWeight: '600' }]}>{t(workOnly ? 'studio.panoramaFilterAll' : 'studio.orgOnlyWorking')}</Text>
          </Pressable>
        )}
        {team.id && team.people.length > 0 && (
          <Pressable testID="studio-org-open" accessibilityRole="button"
            style={[s.btn, { backgroundColor: P.workspace.activeBg }]} onPress={() => onEnter(team.id!)}>
            <Text style={[s.muted, { color: P.workspace.accent, fontWeight: '600' }]}>{t('studio.orgCollaboration')}</Text>
            <Ionicons name="arrow-forward" size={14} color={P.blue} />
          </Pressable>
        )}
      </View>
    </View>
  );

  const branches = !workOnly && orderedChildren.length > 0 && (
    <View style={{ width: branchesWidth }}>
      <Text style={[s.heading, { marginBottom: 6 }]}>{t('studio.orgBranches', { n: orderedChildren.length })}</Text>
      <View style={[s.grid, { gap: 14 }]}>
        {orderedChildren.map(child => {
          const density = studioTeamDensity(child);
          const meta = describeTeamHierarchyMeta(child);
          const busy = density.tier === 'busy';
          const ready = density.tier === 'ready';
          const accent = busy ? P.emerald : ready ? color : P.textMuted;
          const orderedChildMembers = showMembers ? orderStudioRosterByStatus(child.people) : [];
          return (
            <View
              key={groupKey(child)}
              style={[
                s.branch,
                {
                  width: cellWidth,
                  borderColor: busy ? P.emeraldBorder : ready ? P.borderBright : P.border,
                  opacity: density.tier === 'empty' ? 0.68 : 1,
                },
              ]}
            >
              <Pressable
                accessibilityRole="button"
                testID={'studio-child-' + groupKey(child)}
                onPress={() => choose(child)}
                style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                  s.branchHead,
                  {
                    borderLeftWidth: 3,
                    borderLeftColor: accent,
                    backgroundColor: pressed || hovered ? P.cardElevatedBg : busy ? P.cardElevatedBg : P.cardBg,
                  },
                ]}
              >
                <View style={s.row}>
                  <Ionicons name={meta.subteamCount > 0 ? 'layers-outline' : 'people-outline'} color={accent} size={15} />
                  <Text numberOfLines={1} style={[s.label, s.fill]}>{child.name}</Text>
                  <Text style={[s.branchCount, { color: busy ? P.emerald : P.textBright }]}>{meta.total}</Text>
                  <Ionicons name="chevron-forward" color={P.textMuted} size={13} />
                </View>
                <ActivityBar density={density} accent={color} height={4} />
                <View style={[s.row, { justifyContent: 'space-between', gap: 6 }]}>
                  <Text
                    style={[s.micro, s.fill, busy && { color: P.emerald, fontWeight: '600' }, !busy && !ready && { color: P.textMuted }]}
                    numberOfLines={1}
                  >
                    {busy
                      ? t('studio.liveTeamStatus', { count: meta.working })
                      : ready
                        ? t('studio.orgSummaryReady', { n: meta.ready })
                        : meta.total === 0
                          ? t('studio.orgEmptyTeam')
                          : t('studio.orgSummaryOffline', { n: meta.offline })}
                  </Text>
                  {meta.subteamCount > 0 ? (
                    <Text numberOfLines={1} style={[s.micro, { color: P.textSecondary }]}>
                      {meta.directCount > 0
                        ? `${t('studio.orgSubteamsShort', { n: meta.subteamCount })} · ${t('studio.orgDirectShort', { n: meta.directCount })}`
                        : t('studio.orgSubteamsShort', { n: meta.subteamCount })}
                    </Text>
                  ) : meta.offline > 0 && (busy || ready) ? (
                    <Text numberOfLines={1} style={[s.micro, { color: P.textMuted }]}>
                      {t('studio.orgSummaryOffline', { n: meta.offline })}
                    </Text>
                  ) : null}
                </View>
                {busy && !showMembers && meta.activeTaskPreview ? (
                  <Text numberOfLines={1} style={[s.micro, { color: P.textSecondary }]}>
                    {meta.leadName ? `${meta.leadName} · ${meta.activeTaskPreview}` : meta.activeTaskPreview}
                  </Text>
                ) : null}
              </Pressable>
              {showMembers && orderedChildMembers.length > 0 && (
                <View style={s.roster}>
                  {orderedChildMembers.map(m => {
                    const grade = parseStudioGradeRank(m.grade);
                    const doing = m.status === 'working';
                    return (
                      <Pressable accessibilityRole="button" key={m.nodeId} testID={'studio-branch-person-' + m.nodeId}
                        onPress={() => onEmployee(m.nodeId)} style={({ pressed }) => [s.row, s.line, pressed && { backgroundColor: P.blueSoft }]}>
                        <StudioPersonMark alias={m.alias} avatarUrl={m.avatarUrl} size={22} statusColor={statusColor(m)} />
                        <Text style={[s.fill, { color: P.text, fontSize: 12 }]} numberOfLines={1}>{m.displayName}</Text>
                        {doing ? (
                          <Text style={[s.micro, { color: P.emerald, fontWeight: '600' }]}>{t('studio.nodeWorkingLive')}</Text>
                        ) : grade ? (
                          <Text style={[s.micro, { color: P.textMuted }]}>D{grade}</Text>
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </View>
          );
        })}
      </View>
    </View>
  );

  const employees = (roster.length > 0 || !orderedChildren.length || workOnly) && (
    <View testID="studio-org-roster" style={{ width: rosterWidth || mainWidth }}>
      <View style={[s.row, { minHeight: 40, marginBottom: 6 }]}>
        <Text style={[s.heading, s.fill]}>
          {t(workOnly ? 'studio.nodeWorkingLive' : orderedChildren.length ? 'studio.orgDirect' : 'studio.teamMembers')} · {roster.length}
        </Text>
        {pageMax > 0 && (
          <View style={[s.row, { gap: 6 }]}>
            <Pressable accessibilityRole="button" disabled={!current} accessibilityLabel={t('studio.previous')} testID="studio-org-prev"
              style={[s.pageBtn, !current && { opacity: 0.45 }]} onPress={() => choose(team, current - 1, workOnly)}>
              <Ionicons name="chevron-back" size={15} color={current ? P.text : P.textMuted} />
            </Pressable>
            <Text style={s.muted}>{t('studio.orgPageInfo', { current: current + 1, total: pageMax + 1 })}</Text>
            <Pressable accessibilityRole="button" disabled={current === pageMax} accessibilityLabel={t('studio.next')} testID="studio-org-next"
              style={[s.pageBtn, current === pageMax && { opacity: 0.45 }]} onPress={() => choose(team, current + 1, workOnly)}>
              <Ionicons name="chevron-forward" size={15} color={current < pageMax ? P.text : P.textMuted} />
            </Pressable>
          </View>
        )}
      </View>
      <View style={{ gap: 12 }}>
        {rosterGroups.map(group => (
          <View key={group.key} testID={'studio-org-group-' + group.key} style={{ gap: 7 }}>
            {rosterGroups.length > 1 && (
              <View style={[s.row, { gap: 6 }]}>
                <View style={[s.dot, { backgroundColor: groupDotColor(group.key) }]} />
                <Text style={[s.groupHeading, group.key === 'working' && { color: P.emerald }]}>
                  {groupTitle(group.key, group.members.length)}
                </Text>
              </View>
            )}
            <View style={rosterWidth ? s.rosterList : s.grid}>
              {group.members.map(person => {
                const rank = parseStudioGradeRank(person.grade);
                const doing = person.status === 'working';
                const offline = person.status === 'offline';
                const subtitle = doing
                  ? person.statusDetail || t('studio.nodeWorkingLive')
                  : offline
                    ? t('studio.nodeFaulted')
                    : person.status === 'idle'
                      ? t('studio.nodeStatusIdle')
                      : t('studio.teamReady');
                return (
                  <Pressable
                    key={person.nodeId}
                    testID={'studio-employee-' + person.nodeId}
                    accessibilityRole="button"
                    accessibilityLabel={[person.displayName, rank && 'D' + rank, subtitle].filter(Boolean).join(', ')}
                    ref={selected === person.nodeId ? highlight : undefined}
                    accessibilityState={{ selected: selected === person.nodeId }}
                    onPress={() => onEmployee(person.nodeId)}
                    style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                      s.row,
                      s.person,
                      rosterWidth > 0 && { paddingVertical: 6 },
                      {
                        width: rosterWidth ? '100%' : gridWidth,
                        backgroundColor: doing ? P.emeraldSoft : 'transparent',
                      },
                      offline && { opacity: 0.78 },
                      (pressed || hovered) && { backgroundColor: P.cardElevatedBg },
                      selected === person.nodeId && { backgroundColor: P.blueSoft, borderColor: P.cyan, opacity: 1 },
                    ]}
                  >
                    <StudioPersonMark alias={person.alias} avatarUrl={person.avatarUrl} size={rosterWidth ? 30 : 36} statusColor={statusColor(person)} />
                    <View style={[s.fill, { gap: 3 }]}>
                      <View style={[s.row, { gap: 5 }]}>
                        <Text numberOfLines={1} style={[s.label, s.fill]}>{person.displayName}</Text>
                        {rank ? <Text style={[s.micro, { color: P.textMuted }]}>D{rank}</Text> : null}
                      </View>
                      {(!rosterWidth || doing || offline) && (
                        <Text numberOfLines={1} style={[s.micro, doing && { color: P.emerald }]}>{subtitle}</Text>
                      )}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))}
      </View>
    </View>
  );

  return (
    <View testID="studio-organization" style={[s.fill, s.split]}
      onLayout={e => {
        setWidth(Math.floor(e.nativeEvent.layout.width));
        setShort(e.nativeEvent.layout.height < 500);
      }}>
      {rail > 0 && <ScrollView style={[s.railSurface, { width: rail }]}>{directory}</ScrollView>}
      <ScrollView style={s.fill} contentContainerStyle={{ padding: inset, paddingBottom: 32 }}>
        {!rail && directory}
        {header}
        <View style={rosterWidth ? s.columns : { gap: 16 }}>
          {branches}
          {employees}
        </View>
      </ScrollView>
    </View>
  );
}

function makeStyles(P: StudioPalette) {
  return StyleSheet.create({
    fill: { flex: 1, minWidth: 0 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    split: { flexDirection: 'row', backgroundColor: P.canvasBg },
    columns: { flexDirection: 'row', alignItems: 'flex-start', gap: 24 },
    wrap: { flexWrap: 'wrap' },
    railSurface: { flexGrow: 0, flexShrink: 0, backgroundColor: P.railBg, borderRightColor: P.border, borderRightWidth: 1 },
    rail: { paddingHorizontal: 14, paddingTop: 24, paddingBottom: 28 },
    overview: { paddingHorizontal: 8, gap: 14, paddingBottom: 22, borderBottomColor: P.border, borderBottomWidth: 1 },
    stat: { gap: 5, flexGrow: 1 },
    number: { color: P.textBright, fontSize: 20, fontWeight: '500', fontVariant: ['tabular-nums'] },
    navTitle: { marginLeft: 10, marginBottom: 10, marginTop: 24, fontSize: 13, fontWeight: '500', color: P.textMuted },
    navItem: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, minHeight: 46, borderRadius: radius.item },
    navChip: { maxWidth: '100%', flexShrink: 1, paddingHorizontal: 10, minHeight: 40, backgroundColor: P.cardBg },
    navName: { flexShrink: 1, fontSize: 15, fontWeight: '500', color: P.text },
    activeText: { color: P.workspace.accent, fontWeight: '600' },
    dot: { width: 6, height: 6, borderRadius: radius.pill },
    title: { fontSize: 24, color: P.textBright, fontWeight: '600', flexShrink: 1 },
    ancestor: { color: P.textSecondary, fontWeight: '500', fontSize: 15 },
    sectionHeader: { flexWrap: 'wrap', justifyContent: 'space-between', paddingBottom: 13, borderBottomWidth: 1, borderBottomColor: P.border, marginBottom: 10 },
    branch: { overflow: 'hidden', borderRadius: radius.item, borderWidth: 1, backgroundColor: P.topbarBg, borderColor: P.border },
    branchHead: { paddingHorizontal: 11, paddingVertical: 9, gap: 6 },
    branchCount: { fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] },
    roster: { paddingVertical: 3, borderTopWidth: 1, borderTopColor: P.border },
    line: { paddingHorizontal: 11, minHeight: 28 },
    rosterList: { backgroundColor: P.panelBg, borderRadius: radius.control, padding: 4 },
    person: { gap: 12, paddingHorizontal: 12, paddingVertical: 9, borderWidth: 1, borderColor: 'transparent', borderRadius: radius.item },
    btn: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 38, paddingHorizontal: 13, borderRadius: radius.item },
    pageBtn: { alignItems: 'center', justifyContent: 'center', width: 36, height: 36, borderRadius: radius.item, borderWidth: 1, borderColor: P.border, backgroundColor: P.cardBg },
    name: { fontSize: 15, color: P.textBright, fontWeight: '600' },
    label: { fontSize: 14, color: P.text, fontWeight: '600' },
    count: { fontSize: 14, fontWeight: '500', fontVariant: ['tabular-nums'], color: P.textSecondary },
    heading: { color: P.text, fontSize: 15, fontWeight: '600', lineHeight: 22, paddingVertical: 9 },
    groupHeading: { color: P.textSecondary, fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
    muted: { color: P.textSecondary, fontSize: 12, fontVariant: ['tabular-nums'] },
    micro: { color: P.textSecondary, fontSize: 12, fontVariant: ['tabular-nums'] },
  });
}
