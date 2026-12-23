import { memo } from 'react';
import { Platform, Pressable, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { StudioPersonMark, StudioPortrait } from './StudioPersonMark';
import { useStudioPalette } from './studio-appearance';
import { headlineScale, type FeaturedExchange, type exchangePosition, type exchangeLabels } from './studio-exchange';
import { FLOW_LABELS } from './studio-hud-board-model';
import { Text } from './ui-text';
import { radius } from './theme';

export const StudioExchange = memo(function StudioExchange({ exchange: { item, from, to }, position, labels, selected, headline, reviewing, onOpen }: {
  exchange: FeaturedExchange;
  position: NonNullable<ReturnType<typeof exchangePosition>>;
  selected: boolean;
  reviewing?: boolean;
  headline?: boolean;
  labels: ReturnType<typeof exchangeLabels>;
  onOpen: (a: string, b: string) => void;
}) {
  const P = useStudioPalette();
  const { t } = useTranslation();
  const { width, height } = position;
  const compact = width < 530 || height < 51;
  const singleLine = height < 40;
  const phase = (reviewing ? t('studio.pairReview') + ' · ' : '') + t(FLOW_LABELS[item.phase]);
  const actionIcon = reviewing ? 'return-up-back' : selected ? 'close' : 'chevron-forward';
  const color = item.phase === 'delivery' ? P.amber : item.phase === 'failed' ? P.rose : item.phase === 'reply' ? P.emerald : P.cyan;
  const ink = item.phase === 'failed' ? P.workspace.accent : color;
  const fontSize = compact ? 12 : 14;
  const names = [from, to];
  const open = () => onOpen(from.nodeId, to.nodeId);
  // A pair gets one set of portraits: map endpoints, headline or open detail.
  const short = height < 44;
  const showPortraits = !selected && !labels.length && (!short || width >= 360);
  // The route already identifies both people on the map. Give the outcome
  // the largest type here, keeping the byline inside the empty strip above it.
  const scale = headline ? headlineScale(width, height, item.summary) : undefined;
  const allowTwoLines = scale?.wrap ?? height >= 72;
  const size = scale?.portrait ?? (height < 50 || width < 360 ? 19 : height < 62 || allowTwoLines ? 22 : 24);
  const titleSize = scale?.size ?? (short ? 14 : width < 320 ? 15 : height < 50 ? 16 : width < 390 || allowTwoLines ? 17 : height < 62 ? 18 : 21);
  const arrowWidth = width < 360 ? 16 : 24;
  return <>
    {!selected && labels.map(({ left, top, width: w, x, y, end, name, segments, iconOnly }, i) => {
      const lineLeft = Math.min(x, end) - 2;
      const lineTop = Math.min(y, top + 14) - 2;
      const point = (f: number) => `${x - lineLeft + f * (end - x)} ${y - lineTop + f * (top + 14 - y)}`;
      return (
        <View key={i} pointerEvents="box-none" style={{ position: 'absolute', left, top, width: w, height: 28 }}>
          <Svg pointerEvents="none" width={Math.abs(x - end) + 4} height={Math.abs(y - top - 14) + 4}
            style={{ position: 'absolute', left: lineLeft - left, top: lineTop - top }}>
            {segments.length > 0 && <Path d={segments.map(s => `M ${point(s.start)} L ${point(s.stop)}`).join(' ')}
              stroke={ink} strokeWidth={1.2} strokeOpacity={.7} />}
          </Svg>
          <Pressable testID={`panorama-exchange-${i}`} accessibilityRole="button" accessibilityLabel={name} onPress={open}
            style={{ flex: 1, gap: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
              borderRadius: radius.pill, backgroundColor: P.cardBg, borderColor: ink + '8C', borderWidth: 1, paddingHorizontal: iconOnly ? 1 : 5 }}>
            <StudioPortrait alias={names[i].alias} avatarUrl={names[i].avatarUrl} size={iconOnly ? 24 : 21} />
            {!iconOnly && <Text fixedSize numberOfLines={1} style={{ fontSize: 13, color: P.textBright, flexShrink: 1, fontWeight: '600' }}>{name}</Text>}
          </Pressable>
        </View>
      );
    })}
    <Pressable testID="panorama-exchange" accessibilityRole="button"
      accessibilityState={{ expanded: selected }} aria-expanded={selected}
      accessibilityLabel={reviewing ? t('studio.pairLatest') : selected ? t('studio.pairClose') : `${from.displayName} → ${to.displayName} · ${phase} · ${item.summary}`}
      onPress={open}
      style={({ hovered, focused, pressed }: { hovered?: boolean; focused?: boolean; pressed: boolean }) => ({
        position: 'absolute', ...position, borderRadius: radius.surface, overflow: 'hidden',
        ...(headline ? {
          justifyContent: 'center' as const, gap: scale ? 4 : short ? Math.min(3, height - 34) : height < 50 ? 1 : height < 62 || allowTwoLines ? 3 : 6,
          paddingHorizontal: 6, alignItems: 'center' as const,
          backgroundColor: hovered || focused || pressed ? P.floatingPillBg : 'transparent',
          borderWidth: 1, borderColor: focused ? P.workspace.activeBorder : 'transparent',
        } : {
          backgroundColor: P.cardBg, flexDirection: 'row' as const,
          paddingHorizontal: compact ? 11 : 16, alignItems: 'center' as const, gap: compact ? 8 : 12,
          borderWidth: 1, borderColor: hovered || focused || pressed ? color : P.borderBright,
        }),
      })}>
      {headline ? <>
        <View pointerEvents="none" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
          width: '100%', gap: width < 360 ? 4 : 8 }}>
          {names.map((n, i) => (
            <View key={n.nodeId} style={{ flexDirection: 'row', minWidth: 0, flexShrink: 1, alignItems: 'center', gap: width < 360 ? 4 : 6 }}>
              {i === 1 && (
                <Svg width={arrowWidth} height={short ? 14 : 18} viewBox={`0 0 ${arrowWidth} 18`}>
                  <Path d={`M1 9 H${arrowWidth - 2} m-5 -4 l5 4 -5 4`} stroke={ink}
                    strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" fill="none" />
                </Svg>
              )}
              {showPortraits && <StudioPortrait alias={n.alias} avatarUrl={n.avatarUrl} size={short ? 14 : size} />}
              <Text fixedSize numberOfLines={1} style={{ flexShrink: 1, color: P.textSecondary, fontSize: scale?.name ?? (short || width < 360 ? 12 : 13),
                lineHeight: scale ? scale.name + 4 : short ? 14 : 18, fontWeight: '500' }}>
                {n.displayName}
              </Text>
            </View>
          ))}
          <Text fixedSize numberOfLines={1} style={{ color, maxWidth: '42%', fontSize: scale ? scale.name - 1 : 12, lineHeight: scale ? scale.name + 3 : short ? 14 : 16, fontWeight: '600' }}>
            {phase} · {item.timeLabel}
          </Text>
          <Ionicons name={actionIcon} size={scale?.name ?? 13} color={P.textSecondary} />
        </View>
        <Text fixedSize testID="panorama-exchange-outcome" numberOfLines={allowTwoLines ? 2 : 1} textBreakStrategy="balanced"
          style={{ width: '100%', textAlign: 'center', color: P.textBright, fontSize: titleSize,
            lineHeight: short ? 18 : titleSize + (scale?.leading ?? 5), fontWeight: '600', ...(allowTwoLines && Platform.OS === 'web' ? { textWrap: 'balance' } : {}) }}>
          {item.summary}
        </Text>
      </> : <>
        <View pointerEvents="none" style={{ flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '49%' }}>
          {names.map((n, i) => (
            <View key={n.nodeId} style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 1, gap: compact ? 4 : 7 }}>
              {i === 1 && <Ionicons name="arrow-forward" color={color} size={compact ? 14 : 19} />}
              {!compact && showPortraits && <StudioPersonMark alias={n.alias} avatarUrl={n.avatarUrl} working={n.visualStatus === 'working'}
                offline={n.visualStatus === 'offline' || n.visualStatus === 'fault'} size={32} />}
              <Text fixedSize numberOfLines={1} style={{ flexShrink: 1, color: P.textBright, fontSize, fontWeight: '600' }}>{n.displayName}</Text>
            </View>
          ))}
        </View>
        <View pointerEvents="none" style={{ width: 1, height: '56%', backgroundColor: P.borderBright }} />
        <View pointerEvents="none" style={{ flex: 1, gap: compact ? 0 : 2 }}>
          {!singleLine && (
            <Text fixedSize numberOfLines={1} style={{ fontSize: compact ? 10.5 : 12, color, fontWeight: '600' }}>
              {phase} · {item.timeLabel}
            </Text>
          )}
          <Text fixedSize testID="panorama-exchange-outcome" numberOfLines={1} style={{ color: P.textBright, fontSize, fontWeight: '500' }}>
            {singleLine && <Text fixedSize style={{ color, fontSize, fontWeight: '600' }}>{phase} · </Text>}
            {item.summary}
          </Text>
        </View>
        <Ionicons name={actionIcon} size={15} color={P.textSecondary} />
      </>}
    </Pressable>
  </>;
});
