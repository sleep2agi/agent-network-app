import { useStudioPalette, useStudioStyles } from './studio-appearance';
import type { StudioPalette } from './studio-palette';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { radius } from './theme';
import { Ionicons } from './icons';
import { StudioPersonMark, StudioPortrait } from './StudioPersonMark';
import { STUDIO_CALL_TOUCH_TARGET } from './studio-layout';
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
  summarizeStudioOrganization,
  teamPath,
  type StudioRosterGroupKey,
  type StudioTeam,
} from './studio-organization';

interface Props {
  org: OrgData | null;
  members: readonly StudioMember[];
  expanded?: string | null;
  selected: string | null;
  onExpand: (id: string | null) => void;
  onEmployee: (id: string | null) => void;
  onEnter: (id: string) => void;
  canCallNode?: (nodeId: string) => boolean;
  activeCallNodeId?: string | null;
  onCallNode?: (nodeId: string) => void;
}
const groupKey = (g: StudioTeam) => g.id === null ? 'ungrouped' : 'team-' + g.id;

export default function StudioOrganization({ org, members, expanded, selected, onExpand, onEmployee, onEnter, canCallNode, activeCallNodeId, onCallNode }: Props) {
  const P = useStudioPalette();
  const s = useStudioStyles(makeStyles);
  const statusColor = (m: StudioMember) => m.status === 'working' ? P.emerald : m.status === 'online' ? P.blue : m.status === 'idle' ? P.cyan : P.textMuted;
  const { t } = useTranslation();
  const orgCallBtn = (person: StudioMember) => {
    if (!onCallNode || !canCallNode?.(person.nodeId)) return null;
    const isCalling = activeCallNodeId === person.nodeId;
    return (
      <Pressable
        testID={'studio-org-call-' + person.nodeId}
        accessibilityRole="button"
        accessibilityLabel={t('studio.call.callNode', { name: person.displayName })}
        accessibilityState={{ selected: isCalling }}
        onPress={e => { e?.stopPropagation?.(); onCallNode(person.nodeId); }}
        style={{
          width: STUDIO_CALL_TOUCH_TARGET,
          height: STUDIO_CALL_TOUCH_TARGET,
          minWidth: STUDIO_CALL_TOUCH_TARGET,
          minHeight: STUDIO_CALL_TOUCH_TARGET,
          flexShrink: 0,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: radius.pill,
        }}
      >
        {({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => (
          <View
            style={{
              width: 34,
              height: 34,
              borderRadius: radius.pill,
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: 1,
              borderColor: isCalling ? P.emeraldBorder : P.cyanBorder,
              backgroundColor: pressed || hovered ? P.cardHoverBg : isCalling ? P.emeraldSoft : P.cyanSoft,
            }}
          >
            <Ionicons name={isCalling ? 'call' : 'call-outline'} size={15} color={isCalling ? P.emerald : P.cyan} />
          </View>
        )}
      </Pressable>
    );
  };
  const [width, setWidth] = useState(0);
  const [filterWorking, setWorkOnly] = useState(false);
  const highlight = useRef<View>(null);
  const heading = useRef<View>(null);
  const [height, setHeight] = useState(0);
  const short = height < 500;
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
  const { rail, inset, rosterWidth, mainWidth, branchesWidth, gridCols, gridWidth } =
    studioDirectoryLayout(width, !workOnly && team.children.length > 0 && team.direct.length > 0);
  const orderedChildren = orderStudioTeamsForReadability(team.children);
  const showMembers = orderedChildren.length <= 8 && orderedChildren.every(c => c.people.length <= 5 && !c.children.length);
  const compact = !showMembers && rail > 0 && height < 670;
  const gap = compact ? 10 : 14;
  const columnLimit = orderedChildren.length > 15 || showMembers ? 4 : 3;
  const minColumn = compact ? 210 : showMembers ? 234 : 246;
  const maxColumns = Math.max(1, Math.min(columnLimit, Math.floor((branchesWidth + gap) / minColumn)));
  const columns = orderedChildren.length
    ? Math.ceil(orderedChildren.length / Math.ceil(orderedChildren.length / maxColumns))
    : 1;
  const cellWidth = Math.floor((branchesWidth + gap) / columns - gap);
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
      <View style={[s.grid, { gap }]}>
        {orderedChildren.map(child => {
          const meta = describeTeamHierarchyMeta(child);
          const worker = meta.activeMember;
          const empty = meta.total === 0;
          const orderedChildMembers = showMembers ? orderStudioRosterByStatus(child.people) : [];
          const preview = showMembers || worker ? [] : child.people.slice(0, cellWidth < 236 ? 2 : 3);
          const detail = [
            meta.subteamCount ? t('studio.orgSubteamsShort', { n: meta.subteamCount }) : null,
            meta.subteamCount && meta.directCount ? t('studio.orgDirectShort', { n: meta.directCount }) : null,
          ].filter(Boolean).join(' · ');
          const status = [
            meta.ready ? t('studio.orgSummaryReady', { n: meta.ready }) : null,
            meta.offline ? t('studio.orgSummaryOffline', { n: meta.offline }) : null,
          ].filter(Boolean).join(' · ');
          return (
            <View key={groupKey(child)} style={[s.branch, { width: cellWidth },
              worker && { borderColor: P.emeraldBorder }, empty && s.vacant]}>
              <Pressable
                accessibilityRole="button"
                testID={'studio-child-' + groupKey(child)}
                onPress={() => choose(child)}
                style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                  s.branchHead, !showMembers && !worker && s.stretch, compact && s.compactBranch,
                  (pressed || hovered) && { backgroundColor: P.cardHoverBg },
                ]}
              >
                <View style={s.row}>
                  <Text numberOfLines={1} style={[s.teamName, s.fill, compact && { fontSize: 14 }, empty && { color: P.textSecondary }]}>{child.name}</Text>
                  <Text dense style={s.count}>{t(meta.total === 1 ? 'studio.orgOnePerson' : 'studio.orgPeople', { n: meta.total })}</Text>
                  <Ionicons name="chevron-forward" color={P.textMuted} size={14} />
                </View>
                {!compact && worker ? (
                  <View style={s.row}>
                    <View style={[s.dot, { backgroundColor: P.emerald }]} />
                    <Text dense style={s.live}>{t('studio.liveTeamStatus', { count: meta.working })}</Text>
                    {detail ? <Text dense style={[s.fill, s.muted]} numberOfLines={1}>{detail}</Text> : null}
                  </View>
                ) : !compact || empty ? (
                  <Text dense style={s.muted} numberOfLines={1}>
                    {detail || (empty ? t('studio.orgEmptyTeam') : status)}
                  </Text>
                ) : null}
                {preview.length > 0 && (
                  <View style={[s.row, s.preview, compact && { paddingTop: 0 }]}>
                    <View style={s.portraits} aria-hidden>
                      {preview.map((m, i) => (
                        <View key={m.nodeId} style={[s.portrait, i > 0 && { marginLeft: -8 }]}>
                          <StudioPortrait alias={m.alias} avatarUrl={m.avatarUrl} size={26} />
                        </View>
                      ))}
                    </View>
                    {(compact || detail) ? (
                      <Text dense style={[s.muted, s.shrink]} numberOfLines={1}>
                        {compact && detail ? t('studio.orgSubteamsShort', { n: meta.subteamCount }) : status}
                      </Text>
                    ) : null}
                  </View>
                )}
              </Pressable>
              {!showMembers && worker && (
                <Pressable accessibilityRole="button" testID={'studio-org-active-' + worker.nodeId}
                  onPress={() => onEmployee(worker.nodeId)}
                  style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                    s.row, s.worker, compact && { paddingHorizontal: 12, minHeight: 44 },
                    (pressed || hovered) && { backgroundColor: P.cardHoverBg },
                  ]}>
                  <StudioPersonMark alias={worker.alias} avatarUrl={worker.avatarUrl} size={30} working />
                  <View style={[s.fill, { gap: 2 }]}>
                    <View style={s.row}>
                      <Text style={[s.workerName, s.fill]} numberOfLines={1}>{worker.displayName}</Text>
                      {compact && <Text dense style={s.live}>{t('studio.liveTeamStatus', { count: meta.working })}</Text>}
                    </View>
                    <Text dense style={s.muted} numberOfLines={1}>
                      {meta.activeTaskPreview || t(meta.scheduled ? 'studio.orgScheduled' : 'studio.nodeWorkingLive')}
                    </Text>
                  </View>
                </Pressable>
              )}
              {showMembers && orderedChildMembers.length > 0 && (
                <View style={s.roster}>
                  {orderedChildMembers.map(m => {
                    const grade = parseStudioGradeRank(m.grade);
                    const doing = m.status === 'working';
                    return (
                      <Pressable accessibilityRole="button" key={m.nodeId} testID={'studio-branch-person-' + m.nodeId}
                        onPress={() => onEmployee(m.nodeId)} style={({ pressed }) => [s.row, s.line, pressed && { backgroundColor: P.blueSoft }]}>
                        <StudioPersonMark alias={m.alias} avatarUrl={m.avatarUrl} size={26} statusColor={statusColor(m)} />
                        <Text style={[s.fill, { color: P.text, fontSize: 13 }]} numberOfLines={1}>{m.displayName}</Text>
                        {doing ? (
                          <Text style={[s.micro, { color: P.emerald, fontWeight: '600' }]}>{t('studio.nodeWorkingLive')}</Text>
                        ) : grade ? (
                          <Text style={[s.micro, { color: P.textMuted }]}>D{grade}</Text>
                        ) : null}
                        {orgCallBtn(m)}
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
                    {orgCallBtn(person)}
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
        setHeight(Math.floor(e.nativeEvent.layout.height));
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
    branch: { overflow: 'hidden', borderRadius: radius.control, borderWidth: 1, backgroundColor: P.cardBg, borderColor: P.border },
    vacant: { backgroundColor: P.panelBg, borderStyle: 'dashed' },
    branchHead: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 11, gap: 6 },
    compactBranch: { paddingTop: 7, paddingBottom: 7, paddingHorizontal: 12, gap: 6 },
    stretch: { flexGrow: 1 },
    shrink: { flexShrink: 1 },
    teamName: { color: P.textBright, fontSize: 16, fontWeight: '600', lineHeight: 22 },
    live: { fontWeight: '500', color: P.emerald, fontSize: 12 },
    worker: { paddingHorizontal: 16, minHeight: 52, gap: 10, backgroundColor: P.emeraldSoft },
    workerName: { fontWeight: '500', fontSize: 13, color: P.textBright },
    preview: { marginTop: 'auto', paddingTop: 5, justifyContent: 'space-between' },
    portraits: { flexDirection: 'row' },
    portrait: { borderWidth: 2, borderRadius: radius.pill, borderColor: P.cardBg },
    roster: { paddingVertical: 3, borderTopWidth: 1, borderTopColor: P.border },
    line: { paddingHorizontal: 14, minHeight: 48 },
    rosterList: { backgroundColor: P.panelBg, borderRadius: radius.control, padding: 4 },
    person: { gap: 12, paddingHorizontal: 12, paddingVertical: 8, minHeight: 48, borderWidth: 1, borderColor: 'transparent', borderRadius: radius.item },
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
