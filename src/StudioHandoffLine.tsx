import { memo } from 'react';
import { View } from 'react-native';
import { StudioMiniPortrait } from './StudioPersonMark';
import { studioReadingFont } from './studio-typography';
import { useStudioPalette } from './studio-appearance';
import type { StudioHandoffEntry } from './studio-hud-board-model';
import type { StudioMember } from './studio-model';
import { Text } from './ui-text';
import { radius } from './theme';

// Both rails receive the normalized endpoints of a handoff, including reversed replies.
export const StudioHandoffLine = memo(function StudioHandoffLine({
  event: ev, phase, source, recipient, from, to, roomy = false, compact = false, expanded = false, timeline = false,
  first = false, last = false,
}: {
  event: StudioHandoffEntry;
  phase: string;
  source?: StudioMember;
  recipient?: StudioMember;
  from: string;
  to: string;
  roomy?: boolean;
  compact?: boolean;
  expanded?: boolean;
  timeline?: boolean;
  first?: boolean;
  last?: boolean;
}) {
  const P = useStudioPalette();
  const W = P.workspace;
  const tint = ev.phase === 'delivery' ? W.attention : ev.phase === 'failed' ? P.rose
    : ev.phase === 'reply' ? W.success : ev.phase === 'other' ? W.secondary : W.accent;
  const portraitSize = roomy ? 24 : 21;
  const nameStyle = { ...studioReadingFont, color: P.textBright, fontSize: roomy ? 14 : 13, lineHeight: 19, fontWeight: '500', flexShrink: 1 } as const;
  const padding = timeline ? (roomy ? 10 : 8) : 0;
  const center = padding + portraitSize / 2;
  const lines = timeline && !expanded ? 1 : 2;
  const time = !!ev.timeLabel && (
    <Text dense style={{ ...studioReadingFont, color: P.textMuted, fontVariant: ['tabular-nums'],
      fontSize: timeline ? 12 : 11, lineHeight: portraitSize }}>{ev.timeLabel}</Text>
  );
  const action = (
    <Text testID={`studio-flow-${ev.phase}`} dense
      style={{ ...studioReadingFont, color: tint, fontSize: 12, lineHeight: 19, fontWeight: '500' }}>
      {phase}
    </Text>
  );
  return (
    <View style={{ flexDirection: 'row', gap: roomy ? 10 : 7 }}>
      {timeline && (
        <>
          <View style={{ width: roomy ? 40 : 37, gap: 5, paddingVertical: padding, alignItems: 'flex-start' }}>
            {time}
            {action}
          </View>
          <View pointerEvents="none" style={{ width: 8, alignItems: 'center' }}>
            <View style={{ height: center - 4, width: 1, backgroundColor: first ? 'transparent' : W.line }} />
            <View style={{ width: 8, height: 8, borderRadius: radius.mark, borderWidth: 2, borderColor: P.railBg,
              backgroundColor: first ? W.accent : P.textMuted }} />
            {!last && <View style={{ flex: 1, width: 1, backgroundColor: W.line }} />}
          </View>
        </>
      )}
      <View style={{ flex: 1, minWidth: 0, gap: 5, paddingVertical: padding }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: roomy ? 6 : 4 }}>
          <StudioMiniPortrait member={source} label={from} size={portraitSize} />
          <Text testID="studio-flow-sender" style={nameStyle} numberOfLines={lines}>{from}</Text>
          <Text style={{ color: P.textMuted, fontSize: 14 }}> → </Text>
          {(!ev.sourceId || ev.sourceId !== ev.targetId) && (
            <StudioMiniPortrait member={recipient} label={to} size={portraitSize} />
          )}
          <Text testID="studio-flow-recipient" style={nameStyle} numberOfLines={lines}>{to}</Text>
          {!timeline && <><View style={{ flexGrow: 1 }} />{time}</>}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
          {!timeline && action}
          {!!ev.summary && (
            <Text dense style={{ ...studioReadingFont, color: W.secondary, fontSize: compact ? 12 : 13, flex: 1, lineHeight: 19 }}
              numberOfLines={expanded ? 3 : lines}>
              {ev.summary}
            </Text>
          )}
        </View>
      </View>
    </View>
  );
});
