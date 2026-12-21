import { memo, useId } from 'react';
import { Pressable, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { StudioPersonMark } from './StudioPersonMark';
import { useStudioPalette } from './studio-appearance';
import type { FeaturedExchange, exchangePosition, exchangeLabels } from './studio-exchange';
import { FLOW_LABELS } from './studio-hud-board-model';
import { Text } from './ui-text';
import { radius } from './theme';

export const StudioExchange = memo(function StudioExchange({ exchange: { item, from, to }, position, labels, selected, onOpen }: {
  exchange: FeaturedExchange;
  position: NonNullable<ReturnType<typeof exchangePosition>>;
  selected: boolean;
  labels: ReturnType<typeof exchangeLabels>;
  onOpen: (a: string, b: string) => void;
}) {
  const P = useStudioPalette();
  const { t } = useTranslation();
  const id = useId().replace(/\W/g, '');
  const { width, height } = position;
  const light = P.mode === 'light';
  const compact = width < 530 || height < 51;
  const singleLine = height < 40;
  const phase = t(FLOW_LABELS[item.phase]);
  const color = item.phase === 'delivery' ? P.amber : item.phase === 'failed' ? P.rose : item.phase === 'reply' ? P.emerald : P.cyan;
  const fontSize = compact ? 12 : 14;
  const names = [from, to];
  const open = () => onOpen(from.nodeId, to.nodeId);
  return <>
    {labels.map(({ left, top, width: w, x, y, end, name }, i) => {
      const lineLeft = Math.min(x, end) - 2;
      const lineTop = Math.min(y, top + 14) - 2;
      return (
        <View key={i} pointerEvents="box-none" style={{ position: 'absolute', left, top, width: w, height: 28 }}>
          <Svg pointerEvents="none" width={Math.abs(x - end) + 4} height={Math.abs(y - top - 14) + 4}
            style={{ position: 'absolute', left: lineLeft - left, top: lineTop - top }}>
            <Path d={`M ${x - lineLeft} ${y - lineTop} L ${end - lineLeft} ${top + 14 - lineTop}`} stroke={color} strokeWidth={1.2} strokeOpacity={.7} />
          </Svg>
          <Pressable testID={`panorama-exchange-${i}`} accessibilityRole="button" onPress={open}
            style={{ flex: 1, gap: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
              borderRadius: radius.pill, backgroundColor: P.cardBg, borderColor: color + 'A6', borderWidth: 1, paddingHorizontal: 5 }}>
            <View style={{ width: 5, height: 5, borderRadius: radius.pill, backgroundColor: color }} />
            <Text fixedSize numberOfLines={1} style={{ fontSize: 13, color: P.textBright, flexShrink: 1, fontWeight: '600' }}>{name}</Text>
          </Pressable>
        </View>
      );
    })}
    <Pressable testID="panorama-exchange" accessibilityRole="button"
      accessibilityState={{ expanded: selected }}
      accessibilityLabel={selected ? t('studio.pairClose') : `${from.displayName} → ${to.displayName} · ${phase} · ${item.summary}`}
      onPress={open}
      style={({ hovered, focused, pressed }: { hovered?: boolean; focused?: boolean; pressed: boolean }) => ({
        position: 'absolute', ...position, borderRadius: radius.surface, overflow: 'hidden',
        backgroundColor: light ? '#FFFFFF' : '#0D1D34', flexDirection: 'row',
        paddingHorizontal: compact ? 11 : 16, alignItems: 'center', gap: compact ? 8 : 12,
        borderWidth: 1, borderColor: hovered || focused || pressed ? color : light ? '#C4D8F3' : '#264361',
      })}>
      <Svg pointerEvents="none" width={width} height={height} style={{ position: 'absolute', left: 0, top: 0 }}>
        <Defs>
          <LinearGradient id={id} x1="0%" y1="0%" x2="100%" y2="0%">
            <Stop offset="0%" stopColor={color} stopOpacity={light ? .12 : .17} />
            <Stop offset="42%" stopColor={color} stopOpacity={0} />
            <Stop offset="100%" stopColor={P.blue} stopOpacity={.09} />
          </LinearGradient>
        </Defs>
        <Rect width={width} height={height} fill={`url(#${id})`} />
        <Path d={`M 18 1 H ${width * .29}`} stroke={color} strokeOpacity={.67} strokeWidth={1.5} />
      </Svg>
      <View pointerEvents="none" style={{ flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '49%' }}>
        {names.map((n, i) => (
          <View key={n.nodeId} style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 1, gap: compact ? 4 : 7 }}>
            {i === 1 && <Ionicons name="arrow-forward" color={color} size={compact ? 14 : 19} />}
            {!compact && <StudioPersonMark alias={n.alias} avatarUrl={n.avatarUrl} working={n.visualStatus === 'working'}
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
        <Text fixedSize numberOfLines={1} style={{ color: P.textBright, fontSize, fontWeight: '500' }}>
          {singleLine && <Text fixedSize style={{ color, fontSize, fontWeight: '600' }}>{phase} · </Text>}
          {item.summary}
        </Text>
      </View>
      <Ionicons name={selected ? 'close' : 'chevron-forward'} size={15} color={P.textSecondary} />
    </Pressable>
  </>;
});
