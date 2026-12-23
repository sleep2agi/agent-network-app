import { memo } from 'react';
import { Platform, Pressable, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { StudioPersonMark, StudioPortrait } from './StudioPersonMark';
import { useStudioPalette } from './studio-appearance';
import { compactHeadlineScale, headlineScale, type FeaturedExchange, type exchangePosition, type exchangeLabels } from './studio-exchange';
import { FLOW_LABELS } from './studio-hud-board-model';
import { Text } from './ui-text';
import { radius } from './theme';

// Use local UI faces for both scripts. On desktop, a missing semibold CJK
// weight otherwise often resolves to bold beside much lighter Latin text.
const headlineFont = Platform.OS === 'web' ? {
  fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif',
  fontSynthesis: 'none',
} : undefined;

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
  const scale = headlineScale(width, height, item.summary) ?? compactHeadlineScale(width, height);
  const arrowWidth = width < 360 ? 14 : 19;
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
          justifyContent: 'center' as const, gap: scale.gap,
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
                  <Path d={`M1 9 H${arrowWidth - 2} m-4 -3.5 l4 3.5 -4 3.5`} stroke={P.textMuted}
                    strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" fill="none" />
                </Svg>
              )}
              {showPortraits && <StudioPortrait alias={n.alias} avatarUrl={n.avatarUrl} size={scale.portrait} />}
              <Text fixedSize numberOfLines={1} style={{ ...headlineFont, flexShrink: 1, color: P.workspace.label, fontSize: scale.name,
                lineHeight: short ? 14 : scale.name + 4, fontWeight: '500' }}>
                {n.displayName}
              </Text>
            </View>
          ))}
          <Text fixedSize numberOfLines={1} style={{ ...headlineFont, color, maxWidth: '42%', fontSize: Math.max(12, scale.name - 1),
            lineHeight: short ? 14 : scale.name + 3, fontWeight: '500' }}>
            {phase}
            {!!item.timeLabel && <Text fixedSize style={{ color: P.textMuted, fontWeight: '400', fontVariant: ['tabular-nums'] }}> · {item.timeLabel}</Text>}
          </Text>
          <Ionicons name={actionIcon} size={scale.name} color={P.textMuted} />
        </View>
        <Text fixedSize testID="panorama-exchange-outcome" numberOfLines={scale.wrap ? 2 : 1} textBreakStrategy="balanced"
          style={{ ...headlineFont, width: '100%', textAlign: 'center', color: P.text, fontSize: scale.size,
            lineHeight: scale.size + scale.leading, fontWeight: scale.weight,
            ...(scale.wrap && Platform.OS === 'web' ? { textWrap: 'balance' } : {}) }}>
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
