// Activity is historical. The access tab always shows the independent Hub check.
import { memo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-studio';
import { StudioPortrait } from './StudioPersonMark';
import { useStudioPalette } from './studio-appearance';
import {
  permissionReasonI18nKey,
  type PanoramaPairEventItem,
  type PanoramaPairSummary,
  type PanoramaPermissionUiState,
  type StudioDispatchVerdict,
} from './studio-panorama-interaction';
import { FLOW_LABELS, formatShortTime } from './studio-hud-board-model';
import { radius } from './theme';
import { Text } from './ui-text';

export interface StudioPanoramaPairCardProps {
  summary: PanoramaPairSummary;
  docked?: boolean;
  permissionState: PanoramaPermissionUiState;
  recordId: string | null;
  onReview: (taskId: string | null) => void;
  onSwap: () => void;
  onClose: () => void;
}

type Tab = 'events' | 'files' | 'permissions';
type Interaction = { pressed: boolean; focused?: boolean; hovered?: boolean };
type Pair = Pick<PanoramaPairSummary, 'nodeA' | 'nodeB'>;

function people({ nodeA, nodeB }: Pair, way: 'forward' | 'reverse') {
  return way === 'forward' ? [nodeA, nodeB] : [nodeB, nodeA];
}

function PairPerson({ person }: { person: Pair['nodeA'] }) {
  const P = useStudioPalette();
  return (
    <View style={{ flex: 1, minWidth: 0, alignItems: 'center' }}>
      <StudioPortrait alias={person.alias} avatarUrl={person.avatarUrl} size={44} />
      <Text numberOfLines={2} style={{ textAlign: 'center', color: P.textBright, fontSize: 15, lineHeight: 21, fontWeight: '600', marginTop: 7 }}>
        {person.displayName}
      </Text>
      {person.teamName && person.teamName !== person.displayName ? (
        <Text numberOfLines={1} style={{ fontSize: 12, color: P.workspace.secondary, lineHeight: 18 }}>{person.teamName}</Text>
      ) : null}
    </View>
  );
}

function eventColor(P: ReturnType<typeof useStudioPalette>, phase: PanoramaPairEventItem['phase']) {
  return phase === 'failed' ? P.rose : phase === 'delivery' ? P.workspace.attention
    : phase === 'reply' ? P.workspace.success : P.workspace.accent;
}

function ExchangeDirection({ pair, event }: { pair: Pair; event: PanoramaPairEventItem }) {
  const P = useStudioPalette();
  const { t } = useTranslation();
  const phase = t(FLOW_LABELS[event.phase]);
  const time = formatShortTime(event.at);
  const tint = eventColor(P, event.phase);
  const [from, to] = people(pair, event.direction);
  const stopped = event.phase === 'failed';
  return (
    <View accessible accessibilityLabel={`${from.displayName} → ${to.displayName} · ${phase} · ${time}`}
      testID={`panorama-route-${event.direction}`} style={{ width: 82, alignItems: 'center', gap: 2 }}>
      <Text fixedSize style={{ color: tint, fontSize: 12, lineHeight: 16, fontWeight: '600' }}>{phase}</Text>
      <Svg width={78} height={12} viewBox="0 0 78 12">
        <Path d="M3 6 H74" stroke={tint} strokeWidth={1.4} strokeLinecap="round"
          strokeDasharray={stopped ? '3 5' : undefined} />
        <Path d={event.direction === 'forward' ? 'M69 1 L75 6 L69 11' : 'M9 1 L3 6 L9 11'}
          fill="none" stroke={tint} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
      <Text fixedSize style={{ color: P.workspace.secondary, fontSize: 12, lineHeight: 16 }}>{time}</Text>
    </View>
  );
}

function ExchangeRow({ pair, event, first, last, open, onReview }: {
  pair: Pair; event: PanoramaPairEventItem; first: boolean; last: boolean; open: boolean;
  onReview: StudioPanoramaPairCardProps['onReview'];
}) {
  const P = useStudioPalette();
  const W = P.workspace;
  const { t } = useTranslation();
  const [from, to] = people(pair, event.direction);
  const { phase } = event;
  const tint = eventColor(P, phase);
  const phaseLabel = t(FLOW_LABELS[phase]);
  const time = formatShortTime(event.at);
  const returned = phase === 'delivery' || phase === 'reply';
  const actor = returned ? t('studio.pairFrom', { name: from.displayName }) : t('studio.pairTo', { name: to.displayName });
  const ref = event.deliverables[0];
  const fileLabel = (ref?.name || ref?.label || '').trim();
  const hasRequest = !!event.request && event.request !== event.preview;
  return (
    <Pressable
      testID={`panorama-record-${event.id}`} accessibilityRole="button"
      accessibilityState={{ expanded: open }} aria-expanded={open}
      accessibilityLabel={`${time}  ${from.displayName} → ${to.displayName}  ${phaseLabel}  ${event.preview}`}
      onPress={() => onReview(open ? null : event.id)}
      style={({ hovered, pressed, focused }: Interaction) => ({
        flexDirection: 'row', gap: 12, paddingHorizontal: 8, borderRadius: radius.item,
        backgroundColor: open ? W.activeBg : hovered || pressed || focused ? P.cardHoverBg : 'transparent',
      })}>
      <View pointerEvents="none" style={{ width: 38, alignItems: 'center' }}>
        <Text fixedSize style={{ fontSize: 12, fontVariant: ['tabular-nums'], lineHeight: 20, marginTop: 12, color: W.secondary }}>
          {time}
        </Text>
      </View>
      <View pointerEvents="none" style={{ width: 7, alignItems: 'center' }}>
        {!first && <View style={{ position: 'absolute', top: 0, height: 14, width: 1, backgroundColor: W.line }} />}
        <View style={{ width: 7, height: 7, marginTop: 18.5, borderRadius: radius.pill, backgroundColor: tint }} />
        {!last && <View style={{ width: 1, flex: 1, backgroundColor: W.line, marginTop: 5 }} />}
      </View>
      <View style={{ flex: 1, minWidth: 0, paddingVertical: 12, gap: 5 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
          <Text style={{ color: tint, fontSize: 13, lineHeight: 20, fontWeight: '600' }}>{phaseLabel}</Text>
          <Text numberOfLines={1} style={{ flex: 1, color: W.secondary, fontSize: 12 }}>
            {open ? `${from.displayName} → ${to.displayName}` : actor}
          </Text>
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={14} color={W.secondary} />
        </View>
        <Text selectable={open} numberOfLines={open ? undefined : 2} style={{ fontSize: 14, lineHeight: 21, color: P.textBright }}>
          {event.preview || t('studio.pairEmptyText')}
        </Text>
        {!!fileLabel && !event.preview.includes(fileLabel) && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 1 }}>
            <Ionicons name={ref.kind === 'file' ? 'attach-outline' : ref.kind === 'pr' ? 'git-pull-request-outline' : 'list-outline'}
              size={14} color={W.accent} />
            <Text numberOfLines={open ? undefined : 1} style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 18, color: W.accent }}>{fileLabel}</Text>
          </View>
        )}
        {open && hasRequest && (
          <View testID="panorama-record-request" style={{ borderLeftColor: W.bar, borderLeftWidth: 2, paddingLeft: 10, marginTop: 4, gap: 3 }}>
            <Text style={{ color: W.secondary, fontSize: 12, fontWeight: '600' }}>{t('studio.pairRequest')}</Text>
            <Text selectable style={{ color: W.label, fontSize: 13, lineHeight: 20 }}>{event.request}</Text>
          </View>
        )}
      </View>
    </Pressable>
  );
}

function PairAccess({ state, pair }: { state: PanoramaPermissionUiState; pair: Pair }) {
  const P = useStudioPalette();
  const W = P.workspace;
  const { t } = useTranslation();
  const row = (way: 'forward' | 'reverse', verdict: StudioDispatchVerdict) => {
    const [from, to] = people(pair, way);
    const color = verdict.status === 'allowed' ? W.success : verdict.status === 'restricted' ? P.rose : W.secondary;
    return (
      <View testID={`panorama-perm-${way}`} style={{ gap: 7, paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: W.line }}>
        <Text style={{ color: P.textBright, fontWeight: '600', fontSize: 14 }}>{from.displayName} → {to.displayName}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: color }} />
          <Text style={{ flex: 1, color, fontSize: 13 }}>{t(permissionReasonI18nKey(verdict))}</Text>
        </View>
      </View>
    );
  };
  if (state.phase === 'loading') {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 16 }}>
        <ActivityIndicator size="small" color={W.accent} />
        <Text style={{ flex: 1, color: W.secondary, fontSize: 13 }}>{t('studio.pairPermLoading')}</Text>
      </View>
    );
  }
  const result = state.phase === 'ready' ? state.outcome : null;
  if (result?.kind !== 'ok') {
    return (
      <Text testID="panorama-perm-fallback" style={{ paddingVertical: 18, color: W.secondary, fontSize: 13 }}>
        {t(result?.kind === 'inaccessible' ? 'studio.pairPermInaccessible' : result?.kind === 'error' ? 'studio.pairPermError' : 'studio.pairPermUnsupported')}
      </Text>
    );
  }
  return <>
    {row('forward', result.forward)}
    {row('reverse', result.reverse)}
    <Text style={{ fontSize: 12, lineHeight: 19, color: W.secondary, marginTop: 14 }}>{t('studio.pairPermNote')}</Text>
  </>;
}

function PairDetails({ summary, docked, permissionState, onSwap, onClose, recordId, onReview }: StudioPanoramaPairCardProps) {
  const P = useStudioPalette();
  const W = P.workspace;
  const { t } = useTranslation();
  const { nodeA, nodeB, events, files } = summary;
  const total = summary.forwardCount + summary.reverseCount;
  const [tab, setTab] = useState<Tab>('events');
  // The Hub's counts follow the original request. Only the actual event
  // knows who returned the result. Never infer permissions from that arrow.
  const route = tab === 'events' ? (recordId ? events.find(e => e.id === recordId) : events[0]) : undefined;
  const tabs = [
    ['events', t('studio.pairTimeline'), total],
    ['files', t('studio.pairOutput'), files.length],
    ['permissions', t('studio.pairAccess'), undefined],
  ] as const;
  const control = ({ pressed, hovered, focused }: Interaction) => ({
    alignItems: 'center' as const, justifyContent: 'center' as const, width: 34, height: 34,
    borderRadius: radius.pill, backgroundColor: pressed || hovered || focused ? W.activeBg : 'transparent',
  });
  return (
    <View testID="panorama-pair-card" style={docked ? {
      flex: 1, minHeight: 0, backgroundColor: P.topbarBg, borderLeftWidth: 1, borderLeftColor: W.line,
    } : {
      position: 'absolute', top: 56, right: 16, maxHeight: '76%', width: 350, maxWidth: '88%',
      borderRadius: radius.control, backgroundColor: P.topbarBg, borderWidth: 1, borderColor: W.line, overflow: 'hidden',
    }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 18, paddingRight: 10, paddingTop: 6 }}>
        <Text numberOfLines={1} style={{ flex: 1, fontSize: 15, color: P.textBright, fontWeight: '600' }}>{t('studio.pairTitle')}</Text>
        {recordId && (
          <Pressable testID="panorama-pair-latest" accessibilityRole="button" accessibilityLabel={t('studio.pairLatest')}
            onPress={() => onReview(null)}
            style={s => [control(s), { flexDirection: 'row', width: 'auto', paddingHorizontal: 9, gap: 5, borderRadius: radius.control }]}>
            <Ionicons name="return-up-back" size={15} color={W.accent} />
            <Text fixedSize style={{ fontSize: 13, color: W.accent, fontWeight: '500' }}>{t('studio.pairLatest')}</Text>
          </Pressable>
        )}
        <Pressable testID="panorama-pair-swap" accessibilityRole="button" accessibilityLabel={t('studio.pairSwap')}
          onPress={onSwap} style={control}>
          <Ionicons name="swap-horizontal" size={18} color={W.secondary} />
        </Pressable>
        <Pressable testID="panorama-pair-close" accessibilityRole="button" accessibilityLabel={t('studio.pairClose')}
          onPress={onClose} style={control}>
          <Ionicons name="close" size={19} color={W.secondary} />
        </Pressable>
      </View>
      <ScrollView style={docked ? { flex: 1 } : { flexShrink: 1 }} contentContainerStyle={{ paddingBottom: 16 }}>
        <View testID="panorama-pair-title" style={{ flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 12, paddingTop: 4, paddingBottom: 12 }}>
          <PairPerson person={nodeA} />
          {route ? <ExchangeDirection pair={summary} event={route} />
            : <View style={{ width: 82, height: 1, marginTop: 22, backgroundColor: W.line }} />}
          <PairPerson person={nodeB} />
        </View>
        <View accessibilityRole="tablist" style={{ flexDirection: 'row', alignItems: 'center', borderBottomColor: W.line, borderBottomWidth: 1 }}>
          {tabs.map(([id, label, count]) => (
            <Pressable key={id} testID={`panorama-pair-tab-${id}`} accessibilityRole="tab" accessibilityState={{ selected: tab === id }}
              onPress={() => { if (id !== tab) { onReview(null); setTab(id); } }}
              style={({ hovered, focused, pressed }: Interaction) => ({
                flex: 1, minWidth: 0, minHeight: 40, alignItems: 'center',
                backgroundColor: hovered || focused || pressed ? P.cardHoverBg : 'transparent',
              })}>
              <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 5, borderBottomWidth: 2,
                borderBottomColor: tab === id ? W.accent : 'transparent', marginBottom: -1 }}>
                <Text style={{ color: tab === id ? W.accent : W.secondary, fontWeight: tab === id ? '600' : '500', fontSize: 13 }}>{label}</Text>
                {count !== undefined && <Text style={{ color: W.secondary, fontSize: 12 }}>{count}</Text>}
              </View>
            </Pressable>
          ))}
        </View>
        <View testID={`panorama-pair-${tab}`} style={{ paddingHorizontal: tab === 'events' ? 9 : 18, paddingTop: 5 }}>
          {tab === 'events' ? <>
            {!events.length ? <Text style={{ padding: 10, color: W.secondary, fontSize: 13 }}>{t('studio.pairEventsEmpty')}</Text> : null}
            {events.map((event, i) => (
              <ExchangeRow key={event.id} pair={summary} event={event} first={i === 0} last={i + 1 === events.length}
                open={event.id === recordId} onReview={onReview} />
            ))}
            {events.length > 0 && total > events.length && (
              <Text style={{ padding: 8, textAlign: 'center', color: W.secondary, fontSize: 12 }}>
                {t('studio.pairRecent', { shown: events.length, total })}
              </Text>
            )}
          </> : tab === 'files' ? <>
            {!files.length && <Text style={{ paddingVertical: 12, color: W.secondary, fontSize: 13 }}>{t('studio.pairFilesEmpty')}</Text>}
            {files.map(file => {
              const [from, to] = people(summary, file.direction);
              const kind = file.kind === 'file' ? 'studio.pairFileKind' : file.kind === 'pr' ? 'studio.pairPRKind' : 'studio.pairTaskKind';
              return (
                <View key={file.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: W.line }}>
                  <Ionicons name={file.kind === 'file' ? 'document-text-outline' : file.kind === 'pr' ? 'git-pull-request-outline' : 'list-outline'}
                    size={20} color={W.accent} />
                  <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
                    <Text selectable style={{ fontSize: 14, fontWeight: '600', color: P.textBright }}>{file.label}</Text>
                    <Text style={{ color: W.secondary, fontSize: 12, lineHeight: 17 }}>{t(kind)} · {from.displayName} → {to.displayName}</Text>
                  </View>
                  <Text style={{ color: W.secondary, fontSize: 12 }}>{formatShortTime(file.at)}</Text>
                </View>
              );
            })}
          </> : <PairAccess state={permissionState} pair={summary} />}
        </View>
      </ScrollView>
    </View>
  );
}

export default memo(function StudioPanoramaPairCard(props: StudioPanoramaPairCardProps) {
  // Keep the selected tab on direction swaps, reset it when inspecting a different pair.
  const { nodeA, nodeB } = props.summary;
  return <PairDetails key={JSON.stringify([nodeA.nodeId, nodeB.nodeId].sort())} {...props} />;
});
