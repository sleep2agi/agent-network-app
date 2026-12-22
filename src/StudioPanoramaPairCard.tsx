// Activity is historical. The access tab always shows the independent Hub check.
import { memo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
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

function ExchangeRow({ pair, event, last }: { pair: Pair; event: PanoramaPairEventItem; last: boolean }) {
  const P = useStudioPalette();
  const W = P.workspace;
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [from, to] = people(pair, event.direction);
  const { phase } = event;
  const tint = phase === 'failed' ? P.rose : phase === 'delivery' ? W.attention
    : phase === 'reply' ? W.success : W.accent;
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
      accessibilityState={{ expanded: open }}
      accessibilityLabel={`${time}  ${from.displayName} → ${to.displayName}  ${phaseLabel}  ${event.preview}`}
      onPress={() => setOpen(value => !value)}
      style={({ hovered, pressed, focused }: Interaction) => ({
        flexDirection: 'row', gap: 12, paddingHorizontal: 8, borderRadius: radius.item,
        backgroundColor: hovered || pressed || focused ? P.cardHoverBg : 'transparent',
      })}>
      <View pointerEvents="none" style={{ width: 38, alignItems: 'center' }}>
        <Text fixedSize style={{ fontSize: 12, fontVariant: ['tabular-nums'], lineHeight: 20, marginTop: 12, color: W.secondary }}>
          {time}
        </Text>
      </View>
      <View pointerEvents="none" style={{ width: 7, alignItems: 'center', marginTop: 18.5 }}>
        <View style={{ width: 7, height: 7, borderRadius: radius.pill, backgroundColor: tint }} />
        {!last && <View style={{ width: 1, flex: 1, backgroundColor: W.line, marginTop: 5, marginBottom: -13 }} />}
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
            <Text numberOfLines={open ? undefined : 1} style={{ flex: 1, fontSize: 12, color: W.accent }}>{fileLabel}</Text>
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

function PairDetails({ summary, docked, permissionState, onSwap, onClose }: StudioPanoramaPairCardProps) {
  const P = useStudioPalette();
  const W = P.workspace;
  const { t } = useTranslation();
  const { nodeA, nodeB, events, files } = summary;
  const total = summary.forwardCount + summary.reverseCount;
  const [tab, setTab] = useState<Tab>('events');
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
        <Text style={{ flex: 1, fontSize: 15, color: P.textBright, fontWeight: '600' }}>{t('studio.pairTitle')}</Text>
        <Pressable testID="panorama-pair-close" accessibilityRole="button" accessibilityLabel={t('studio.pairClose')}
          onPress={onClose} style={control}>
          <Ionicons name="close" size={19} color={W.secondary} />
        </Pressable>
      </View>
      <ScrollView style={docked ? { flex: 1 } : { flexShrink: 1 }} contentContainerStyle={{ paddingBottom: 16 }}>
        <View testID="panorama-pair-title" style={{ flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 12, paddingTop: 4, paddingBottom: 12 }}>
          <View pointerEvents="none" style={{ position: 'absolute', top: 26, left: '32%', right: '32%', height: 1, backgroundColor: W.line }} />
          <PairPerson person={nodeA} />
          <View style={{ alignItems: 'center', marginTop: 5, paddingHorizontal: 7, backgroundColor: P.topbarBg }}>
            <Pressable testID="panorama-pair-swap" accessibilityRole="button" accessibilityLabel={t('studio.pairSwap')}
              onPress={onSwap} hitSlop={4} style={s => [control(s), { borderWidth: 1, borderColor: W.line }]}>
              <Ionicons name="swap-horizontal" size={18} color={W.accent} />
            </Pressable>
          </View>
          <PairPerson person={nodeB} />
        </View>
        <View accessibilityRole="tablist" style={{ flexDirection: 'row', alignItems: 'center', borderBottomColor: W.line, borderBottomWidth: 1 }}>
          {tabs.map(([id, label, count]) => (
            <Pressable key={id} testID={`panorama-pair-tab-${id}`} accessibilityRole="tab" accessibilityState={{ selected: tab === id }}
              onPress={() => setTab(id)}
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
            {events.map((event, i) => <ExchangeRow key={event.id} pair={summary} event={event} last={i + 1 === events.length} />)}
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
                  <View style={{ flex: 1, gap: 5 }}>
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
