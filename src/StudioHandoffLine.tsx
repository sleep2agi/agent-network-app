import { memo } from 'react';
import { View } from 'react-native';
import { StudioMiniPortrait } from './StudioPersonMark';
import { studioRailFont, studioReadingFont } from './studio-typography';
import { useStudioPalette } from './studio-appearance';
import { STUDIO_DAY } from './studio-palette';
import type { StudioHandoffEntry } from './studio-hud-board-model';
import type { StudioMember } from './studio-model';
import { Text } from './ui-text';
import { radius } from './theme';

// Both rails receive the normalized endpoints of a handoff, including reversed replies.
export const StudioHandoffLine = memo(function StudioHandoffLine({
  event: ev, phase, source, recipient, from, to, roomy = false, compact = false, expanded = false, timeline = false, narrowRail = false,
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
  narrowRail?: boolean;
}) {
  const P = useStudioPalette();
  const day = timeline && P.mode === 'light';
  const ink = day ? STUDIO_DAY : P;
  const W = ink.workspace;
  const tint = ev.phase === 'delivery' ? W.attention : ev.phase === 'failed' ? P.rose
    : ev.phase === 'reply' ? W.success : ev.phase === 'other' ? W.secondary : W.accent;
  const font = timeline && !day ? studioRailFont : studioReadingFont;
  const portraitSize = roomy ? 24 : narrowRail ? 19 : 21;
  const nameStyle = { ...font, color: timeline ? ink.text : P.textBright, fontSize: roomy ? 15 : timeline && !narrowRail ? 14 : 13, lineHeight: timeline ? 21 : 19, fontWeight: '500', flexShrink: 1 } as const;
  const padding = timeline ? (roomy ? 10 : 8) : 0;
  const lines = timeline && !expanded ? 1 : 2;
  const time = !!ev.timeLabel && (
    <Text dense testID="studio-flow-time" style={{ ...font, color: P.textMuted, fontVariant: ['tabular-nums'],
      fontSize: timeline ? 12 : 11, lineHeight: portraitSize, fontWeight: '400' }}>{ev.timeLabel}</Text>
  );
  // Keep both identities on one line. On narrow rails the time belongs
  // with the activity below so it cannot crowd out either name.
  return (
    <View style={{ gap: timeline ? 4 : 5, paddingVertical: padding }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: roomy ? 7 : narrowRail ? 3 : 4 }}>
        <StudioMiniPortrait member={source} label={from} size={portraitSize} />
        <Text testID="studio-flow-sender" style={nameStyle} numberOfLines={lines}>{from}</Text>
        <Text style={{ ...font, color: day ? ink.cyan : P.textMuted, fontSize: 15 }}> → </Text>
        {(!ev.sourceId || ev.sourceId !== ev.targetId) && (
          <StudioMiniPortrait member={recipient} label={to} size={portraitSize} />
        )}
        <Text testID="studio-flow-recipient" style={nameStyle} numberOfLines={lines}>{to}</Text>
        {!narrowRail && time && <><View style={{ flexGrow: 1 }} />{time}</>}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: timeline ? (roomy ? 41 : 37) : undefined }}>
          {timeline && <View style={{ width: 5, height: 5, borderRadius: radius.pill, backgroundColor: tint }} />}
          <Text testID={`studio-flow-${ev.phase}`} dense style={{
            ...font, color: timeline && !day && ev.phase !== 'failed' ? P.textMuted : tint,
            fontSize: 12, lineHeight: timeline ? 21 : 19, fontWeight: timeline ? '400' : '500',
          }}>{phase}</Text>
        </View>
        {!!ev.summary && (
          <Text dense style={{ ...font, color: timeline ? ink.textSecondary : W.secondary,
            fontSize: compact || narrowRail ? 12 : roomy ? 14 : 13, fontWeight: '400', flex: 1, lineHeight: timeline ? 21 : 19 }}
            numberOfLines={expanded ? 3 : narrowRail ? 2 : lines}>
            {ev.summary}
          </Text>
        )}
        {narrowRail && time}
      </View>
    </View>
  );
});
