import { memo } from 'react';
import { View } from 'react-native';
import { StudioMiniPortrait } from './StudioPersonMark';
import { useStudioPalette } from './studio-appearance';
import type { StudioHandoffEntry } from './studio-hud-board-model';
import type { StudioMember } from './studio-model';
import { Text } from './ui-text';

// Both rails receive the normalized endpoints of a handoff, including reversed replies.
export const StudioHandoffLine = memo(function StudioHandoffLine({
  event: ev, phase, source, recipient, from, to, roomy = false, compact = false, expanded = false,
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
}) {
  const P = useStudioPalette();
  const W = P.workspace;
  const tint = ev.phase === 'delivery' ? W.attention : ev.phase === 'failed' ? P.rose
    : ev.phase === 'reply' ? W.success : ev.phase === 'other' ? W.secondary : W.accent;
  const portraitSize = roomy ? 25 : 21;
  const nameStyle = { color: P.textBright, fontSize: roomy ? 14 : 13, lineHeight: 18, fontWeight: '600', flexShrink: 1 } as const;
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: roomy ? 7 : 5 }}>
        <StudioMiniPortrait member={source} label={from} size={portraitSize} />
        <Text testID="studio-flow-sender" style={nameStyle} numberOfLines={2}>{from}</Text>
        <Text style={{ color: P.textMuted, fontSize: 14 }}> → </Text>
        {(!ev.sourceId || ev.sourceId !== ev.targetId) && (
          <StudioMiniPortrait member={recipient} label={to} size={portraitSize} />
        )}
        <Text testID="studio-flow-recipient" style={nameStyle} numberOfLines={2}>{to}</Text>
        <View style={{ flex: 1 }} />
        {!!ev.timeLabel && <Text dense style={{ color: P.textMuted, fontVariant: ['tabular-nums'], fontSize: 11 }}>{ev.timeLabel}</Text>}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
        <Text testID={`studio-flow-${ev.phase}`} dense style={{ color: tint, fontSize: 12, lineHeight: 19, fontWeight: '600' }}>
          {phase}
        </Text>
        {!!ev.summary && <Text style={{ color: W.secondary, fontSize: compact ? 12 : 13, flex: 1, lineHeight: 19 }} numberOfLines={expanded ? 3 : 2}>
          {ev.summary}
        </Text>}
      </View>
    </View>
  );
});
