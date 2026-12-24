import { memo } from 'react';
import { View } from 'react-native';
import { StudioMiniPortrait } from './StudioPersonMark';
import { studioRailFont, studioReadingFont } from './studio-typography';
import { useStudioPalette } from './studio-appearance';
import type { StudioHandoffEntry } from './studio-hud-board-model';
import type { StudioMember } from './studio-model';
import { Text } from './ui-text';
import { radius } from './theme';

// Both rails receive the normalized endpoints of a handoff, including reversed replies.
export const StudioHandoffLine = memo(function StudioHandoffLine({
  event: ev, phase, source, recipient, from, to, roomy = false, compact = false, expanded = false, timeline = false,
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
}) {
  const P = useStudioPalette();
  const W = P.workspace;
  const tint = ev.phase === 'delivery' ? W.attention : ev.phase === 'failed' ? P.rose
    : ev.phase === 'reply' ? W.success : ev.phase === 'other' ? W.secondary : W.accent;
  const font = timeline ? studioRailFont : studioReadingFont;
  const portraitSize = roomy ? 24 : 21;
  const nameStyle = { ...font, color: timeline ? P.text : P.textBright, fontSize: roomy ? 15 : timeline ? 14 : 13, lineHeight: timeline ? 21 : 19, fontWeight: '500', flexShrink: 1 } as const;
  const padding = timeline ? (roomy ? 10 : 8) : 0;
  const lines = timeline && !expanded ? 1 : 2;
  const time = !!ev.timeLabel && (
    <Text dense testID="studio-flow-time" style={{ ...font, color: P.textMuted, fontVariant: ['tabular-nums'],
      fontSize: timeline ? 12 : 11, lineHeight: portraitSize, fontWeight: '400' }}>{ev.timeLabel}</Text>
  );
  // Match the roster above: people and time on the first baseline,
  // the action and content below. Keep the failure label prominent.
  return (
    <View style={{ gap: timeline ? 4 : 5, paddingVertical: padding }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: roomy ? 7 : 4 }}>
        <StudioMiniPortrait member={source} label={from} size={portraitSize} />
        <Text testID="studio-flow-sender" style={nameStyle} numberOfLines={lines}>{from}</Text>
        <Text style={{ ...font, color: P.textMuted, fontSize: 15 }}> → </Text>
        {(!ev.sourceId || ev.sourceId !== ev.targetId) && (
          <StudioMiniPortrait member={recipient} label={to} size={portraitSize} />
        )}
        <Text testID="studio-flow-recipient" style={nameStyle} numberOfLines={lines}>{to}</Text>
        {time && <><View style={{ flexGrow: 1 }} />{time}</>}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: timeline ? (roomy ? 41 : 37) : undefined }}>
          {timeline && <View style={{ width: 5, height: 5, borderRadius: radius.pill, backgroundColor: tint }} />}
          <Text testID={`studio-flow-${ev.phase}`} dense style={{
            ...font, color: timeline && ev.phase !== 'failed' ? P.textMuted : tint,
            fontSize: 12, lineHeight: timeline ? 21 : 19, fontWeight: timeline ? '400' : '500',
          }}>{phase}</Text>
        </View>
        {!!ev.summary && (
          <Text dense style={{ ...font, color: timeline ? P.textSecondary : W.secondary,
            fontSize: compact ? 12 : roomy ? 14 : 13, fontWeight: '400', flex: 1, lineHeight: timeline ? 21 : 19 }}
            numberOfLines={expanded ? 3 : lines}>
            {ev.summary}
          </Text>
        )}
      </View>
    </View>
  );
});
