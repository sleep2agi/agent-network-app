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
  const tones = [P.blue, P.cyan, P.purple, P.amber];
  const toneOf = (t: StudioTeam, i: number) => t.id ? tones[i % tones.length] : P.textSecondary;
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
  const leadIndex = roots.indexOf(path[0]);
  const color = toneOf(path[0], leadIndex);
  const narrow = width > 0 && width < 600;
  const gutter = width < 760 ? 12 : 20;
  const inner = Math.max(1, width - gutter * 2);
  const rootGap = 10;
  const cols = Math.max(1, Math.min(roots.length, Math.floor((inner + rootGap) / (narrow ? 168 : 210))));
  const cell = Math.floor((inner + rootGap) / cols - rootGap);
  const gridCols = Math.max(1, Math.floor((inner + 10) / (narrow ? 156 : 196)));
  const gridWidth = Math.floor((inner + 10) / gridCols - 10);
  const orderedChildren = orderStudioTeamsForReadability(team.children);
  const showMembers = orderedChildren.length <= 8 && orderedChildren.every(c => c.people.length <= 5 && !c.children.length);
  const maxColumns = Math.min(gridCols, showMembers ? 4 : 5);
  const columns = orderedChildren.length
    ? Math.max(1, Math.min(maxColumns, Math.ceil(orderedChildren.length / Math.ceil(orderedChildren.length / maxColumns))))
    : 1;
  const cellWidth = Math.floor((inner + 10) / columns - 10);
  const rawRoster = team.children.length && !workOnly
    ? team.direct
    : team.people.filter(m => !workOnly || m.status === 'working');
  const roster = orderStudioRosterByStatus(rawRoster);
  const pageSize = gridCols * 6;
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

  return (
    <ScrollView testID="studio-organization" style={{ flex: 1, backgroundColor: P.canvasBg }}
      onLayout={e => {
        setWidth(Math.floor(e.nativeEvent.layout.width));
        setShort(e.nativeEvent.layout.height < 500);
      }}
      contentContainerStyle={{ paddingHorizontal: gutter, paddingTop: 14, paddingBottom: 36 }}>
      {/* Single-source top KPI strip (zero duplicated counts across global vs root header) */}
      <View testID="studio-org-count" style={[s.summaryBar, narrow && s.summaryBarNarrow]}>
        <View style={[s.row, { flexWrap: 'wrap', gap: 10 }]}>
          <Ionicons name="git-network-outline" color={P.cyan} size={17} />
          <Text style={[s.name, { fontSize: 15 }]}>{t('studio.orgVisible', { n: summary.total })}</Text>
          <View style={s.split} />
          <Text style={s.muted}>{t('studio.orgTeams', { n: summary.teamCount })}</Text>
        </View>
        <View style={[s.row, { flexWrap: 'wrap', gap: 6 }]}>
          <View style={[s.statPill, { backgroundColor: P.emeraldSoft, borderColor: P.emeraldBorder }]}>
            <View style={[s.dot, { backgroundColor: P.emerald }]} />
            <Text style={[s.statPillText, { color: P.emerald }]}>{t('studio.liveTeamStatus', { count: summary.working })}</Text>
          </View>
          <View style={[s.statPill, { backgroundColor: P.blueSoft, borderColor: P.blueBorder }]}>
            <View style={[s.dot, { backgroundColor: P.blue }]} />
            <Text style={[s.statPillText, { color: P.blue }]}>{t('studio.orgSummaryReady', { n: summary.ready })}</Text>
          </View>
          <View style={[s.statPill, { backgroundColor: P.faultSoft, borderColor: P.border }]}>
            <View style={[s.dot, { backgroundColor: P.textMuted }]} />
            <Text style={[s.statPillText, { color: P.textSecondary }]}>{t('studio.orgSummaryOffline', { n: summary.offline })}</Text>
          </View>
          {summary.ungroupedCount > 0 && (
            <Pressable
              accessibilityRole="button"
              testID="studio-org-summary-ungrouped"
              onPress={() => choose(tree.other)}
              style={({ pressed }) => [
                s.statPill,
                { borderStyle: 'dashed', borderColor: P.borderBright, backgroundColor: pressed ? P.cardHoverBg : 'transparent' },
              ]}
            >
              <Text style={[s.statPillText, { color: P.textSecondary }]}>{t('studio.orgSummaryUngrouped', { n: summary.ungroupedCount })}</Text>
            </Pressable>
          )}
        </View>
      </View>

      {/* Compact root team selector with bounded density bars (no 500-dot SVG bloat) */}
      <View style={[s.grid, { gap: rootGap, marginTop: 10 }]}>
        {roots.map((item, i) => {
          const tone = toneOf(item, i);
          const active = item === path[0];
          const density = studioTeamDensity(item);
          const meta = describeTeamHierarchyMeta(item);
          return (
            <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} key={groupKey(item)}
              testID={'studio-root-' + groupKey(item)} onPress={() => choose(item)}
              style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                s.tile,
                {
                  width: cell,
                  backgroundColor: active || pressed || hovered ? P.cardElevatedBg : P.cardBg,
                  borderColor: active ? tone : density.tier === 'busy' ? P.emeraldBorder : P.border,
                  borderStyle: item.id ? 'solid' : 'dashed',
                },
                density.tier === 'empty' && !active && { opacity: 0.72 },
              ]}>
              <View style={s.row}>
                <View style={{ width: 3, height: 14, backgroundColor: density.tier === 'busy' ? P.emerald : tone, borderRadius: radius.inline }} />
                <Text numberOfLines={1} style={[s.name, s.fill, { fontSize: 14 }]}>{item.name}</Text>
                <Text style={s.count}>{meta.total}</Text>
              </View>
              <ActivityBar density={density} accent={tone} height={5} />
              <View style={[s.row, { justifyContent: 'space-between', gap: 6 }]}>
                <View style={[s.row, { gap: 8, flexShrink: 1, minWidth: 0 }]}>
                  {meta.working > 0 ? (
                    <Text numberOfLines={1} style={[s.micro, { color: P.emerald, fontWeight: '600' }]}>
                      {t('studio.liveTeamStatus', { count: meta.working })}
                    </Text>
                  ) : null}
                  {meta.ready > 0 ? (
                    <Text numberOfLines={1} style={s.micro}>{t('studio.orgSummaryReady', { n: meta.ready })}</Text>
                  ) : meta.total === 0 ? (
                    <Text numberOfLines={1} style={[s.micro, { color: P.textMuted }]}>{t('studio.orgEmptyTeam')}</Text>
                  ) : meta.working === 0 ? (
                    <Text numberOfLines={1} style={[s.micro, { color: P.textMuted }]}>{t('studio.orgSummaryOffline', { n: meta.offline })}</Text>
                  ) : null}
                </View>
                {meta.subteamCount > 0 ? (
                  <Text numberOfLines={1} style={[s.micro, { color: P.textMuted }]}>{t('studio.orgSubteamsShort', { n: meta.subteamCount })}</Text>
                ) : null}
              </View>
            </Pressable>
          );
        })}
      </View>

      {/* Focused team breadcrumb + working filter + open team collaboration */}
      <View ref={heading} style={[s.row, s.sectionHeader, { marginTop: 14 }]}>
        <View style={[s.row, { flex: 1, minWidth: Math.min(inner, 220), flexWrap: 'wrap', gap: 6 }]}>
          {path.map((item, i) => (
            <Pressable testID={'studio-breadcrumb-' + groupKey(item)} key={groupKey(item)}
              accessibilityRole="button" onPress={() => choose(item)} style={[s.row, { gap: 4 }]}>
              <Ionicons name={i ? 'chevron-forward' : 'git-branch-outline'} size={13} color={color} />
              <Text style={[s.name, { fontSize: 14 }, item !== team && { color: P.textSecondary, fontWeight: '500' }]}>{item.name}</Text>
            </Pressable>
          ))}
          <Text style={[s.micro, { color: P.textSecondary }]}>{t('studio.orgScopeTotal', { n: team.people.length })}</Text>
          {team.children.length > 0 && team.direct.length > 0 && (
            <Text style={[s.micro, { color: P.textMuted }]}>· {t('studio.orgDirectShort', { n: team.direct.length })}</Text>
          )}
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
              style={[s.btn, { backgroundColor: P.blueSoft, borderWidth: 1, borderColor: P.blueBorder }]} onPress={() => onEnter(team.id!)}>
              <Text style={[s.muted, { color: P.textBright, fontWeight: '600' }]}>{t('studio.orgCollaboration')}</Text>
              <Ionicons name="arrow-forward" size={14} color={P.blue} />
            </Pressable>
          )}
        </View>
      </View>

      {/* Differentiated subteam cards ranked by busyness & hierarchy */}
      {!workOnly && orderedChildren.length > 0 && (
        <>
          <Text style={s.heading}>{t('studio.orgBranches', { n: orderedChildren.length })}</Text>
          <View style={s.grid}>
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
        </>
      )}

      {/* Status-grouped employee roster (working -> ready -> offline) with pagination & search jump */}
      {(roster.length > 0 || !orderedChildren.length || workOnly) && (
        <>
          <View style={[s.row, { marginTop: 14, marginBottom: 8 }]}>
            <Text style={[s.heading, s.fill, { marginTop: 0, marginBottom: 0 }]}>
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
                <View style={s.grid}>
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
                        ref={selected === person.nodeId ? highlight : undefined}
                        accessibilityState={{ selected: selected === person.nodeId }}
                        onPress={() => onEmployee(person.nodeId)}
                        style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                          s.row,
                          s.person,
                          {
                            width: gridWidth,
                            borderColor: doing ? P.emeraldBorder : P.borderSubtle,
                            backgroundColor: doing ? P.cardBg : P.topbarBg,
                          },
                          offline && { opacity: 0.78 },
                          (pressed || hovered) && { backgroundColor: P.cardElevatedBg },
                          selected === person.nodeId && { backgroundColor: P.blueSoft, borderColor: P.cyan, opacity: 1 },
                        ]}
                      >
                        <StudioPersonMark alias={person.alias} avatarUrl={person.avatarUrl} size={30} statusColor={statusColor(person)} />
                        <View style={[s.fill, { gap: 3 }]}>
                          <View style={[s.row, { gap: 5 }]}>
                            <Text numberOfLines={1} style={[s.label, s.fill]}>{person.displayName}</Text>
                            {rank ? <Text style={[s.micro, { color: P.textMuted }]}>D{rank}</Text> : null}
                          </View>
                          <Text numberOfLines={1} style={[s.micro, doing ? { color: P.emerald } : { color: P.textSecondary }]}>
                            {subtitle}
                          </Text>
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ))}
          </View>
        </>
      )}
    </ScrollView>
  );
}

function makeStyles(P: StudioPalette) {
  return StyleSheet.create({
    fill: { flex: 1, minWidth: 0 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    summaryBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 10,
      paddingVertical: 10,
      paddingHorizontal: 14,
      borderRadius: radius.control,
      borderWidth: 1,
      borderColor: P.borderBright,
      backgroundColor: P.cardElevatedBg,
    },
    summaryBarNarrow: {
      paddingVertical: 9,
      paddingHorizontal: 11,
      gap: 8,
    },
    statPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: radius.pill,
      borderWidth: 1,
    },
    statPillText: {
      fontSize: 11,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    split: { height: 13, width: 1, backgroundColor: P.borderBright },
    dot: { width: 6, height: 6, borderRadius: radius.pill },
    tile: { gap: 7, paddingHorizontal: 12, paddingVertical: 10, borderRadius: radius.control, borderWidth: 1 },
    sectionHeader: {
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      minHeight: 34,
      paddingBottom: 6,
      borderBottomWidth: 1,
      borderBottomColor: P.borderSubtle,
    },
    branch: { overflow: 'hidden', borderRadius: radius.item, borderWidth: 1, backgroundColor: P.topbarBg, borderColor: P.border },
    branchHead: { paddingHorizontal: 11, paddingVertical: 9, gap: 6 },
    branchCount: { fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] },
    roster: { paddingVertical: 3, borderTopWidth: 1, borderTopColor: P.border },
    line: { paddingHorizontal: 11, minHeight: 28 },
    person: { paddingHorizontal: 9, paddingVertical: 7, borderWidth: 1, borderRadius: radius.item },
    btn: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 30, paddingHorizontal: 10, borderRadius: radius.item },
    pageBtn: { alignItems: 'center', justifyContent: 'center', width: 28, height: 28, borderRadius: radius.item, borderWidth: 1, borderColor: P.border, backgroundColor: P.cardBg },
    name: { fontSize: 15, color: P.textBright, fontWeight: '600' },
    label: { fontSize: 13, color: P.text, fontWeight: '600' },
    count: { fontSize: 18, fontWeight: '600', fontVariant: ['tabular-nums'], color: P.textBright },
    heading: { color: P.textSecondary, fontSize: 12, fontWeight: '600', marginTop: 12, marginBottom: 8 },
    groupHeading: { color: P.textSecondary, fontSize: 11, fontWeight: '600', fontVariant: ['tabular-nums'] },
    muted: { color: P.textSecondary, fontSize: 12, fontVariant: ['tabular-nums'] },
    micro: { color: P.textSecondary, fontSize: 11, fontVariant: ['tabular-nums'] },
  });
}
