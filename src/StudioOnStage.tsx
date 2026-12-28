import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { StudioPersonMark } from './StudioPersonMark';
import { useStudioPalette } from './studio-appearance';
import type { StudioMember } from './studio-model';
import { radius } from './theme';
import { Text } from './ui-text';

// Keep the main canvas mounted, including its camera and live subscription.
// The strip is a window on current work, not a carousel of recorded actions.
export function StudioOnStage({ members, width, online, total, onLocate }: {
  members: readonly StudioMember[];
  width: number;
  online: number;
  total: number;
  onLocate: (id: string) => void;
}) {
  const { t } = useTranslation();
  const P = useStudioPalette();
  const W = P.workspace;
  const working = members.filter(m => m.status === 'working');
  const [offset, setOffset] = useState(0);
  const spacious = width >= 900;
  const count = Math.min(4, Math.max(1, Math.floor((width - 260) / 304)));
  const index = offset >= working.length ? 0 : Math.floor(offset / count) * count;
  const more = working.length > count;
  const next = index + count;
  return (
    <View testID="studio-on-stage" style={{ flexDirection: 'row', alignItems: 'center', gap: 12,
      paddingHorizontal: 22, height: 82, borderTopColor: W.line, borderTopWidth: 1, backgroundColor: P.topbarBg }}>
      <View style={{ gap: 2, minWidth: 144, marginRight: 4, borderRightWidth: 1, borderRightColor: W.line, paddingRight: spacious ? 24 : 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 7 }}>
          <Text fixedSize style={{ color: P.textBright, fontSize: spacious ? 31 : 23, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{total}</Text>
          <Text numberOfLines={1} style={{ color: P.text, fontSize: spacious ? 15 : 13, fontWeight: '500' }}>{t('studio.teamMembers')}</Text>
        </View>
        <Text numberOfLines={1} style={{ color: W.secondary, fontSize: 13, fontVariant: ['tabular-nums'] }}>
          {t('studio.orgOnline', { n: online })} · {t('studio.liveTeamStatus', { count: working.length })}
        </Text>
      </View>
      {working.slice(index, next).map(m => (
        <Pressable key={m.nodeId} testID={`studio-stage-worker-${m.nodeId}`} accessibilityRole="button" onPress={() => onLocate(m.nodeId)}
          style={({ hovered, focused, pressed }: { hovered?: boolean; focused?: boolean; pressed: boolean }) => ({
            flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 44, minHeight: 44, gap: 12,
            borderRadius: radius.control, paddingHorizontal: 12, paddingVertical: 8,
            backgroundColor: hovered || pressed || focused ? P.cardHoverBg : 'transparent',
          })}>
          <StudioPersonMark alias={m.alias} avatarUrl={m.avatarUrl} size={43} working />
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text numberOfLines={1} style={{ color: P.textBright, fontSize: 15, fontWeight: '600' }}>{m.displayName}</Text>
            <Text numberOfLines={1} style={{ color: W.secondary, fontSize: 14 }}>
              {m.statusDetail?.trim() || t(m.scheduled ? 'studio.orgScheduled' : 'studio.workNoTask')}
            </Text>
          </View>
        </Pressable>
      ))}
      {more && (
        <Pressable accessibilityRole="button" testID="studio-stage-next" accessibilityLabel={t('studio.stageNext')}
          onPress={() => setOffset(next < working.length ? next : 0)}
          style={{ minWidth: 62, height: 44, justifyContent: 'center' }}>
          {({ pressed }) => (
            <View pointerEvents="none" style={{ minHeight: 34, flexDirection: 'row', gap: 4, paddingHorizontal: 8,
              alignItems: 'center', justifyContent: 'center', borderRadius: radius.control, backgroundColor: pressed ? P.cardHoverBg : W.activeBg }}>
              <Text style={{ color: P.textBright, fontSize: 13, fontVariant: ['tabular-nums'] }}>{1 + index / count} / {Math.ceil(working.length / count)}</Text>
              <Ionicons name="chevron-forward" size={14} color={P.textBright} />
            </View>
          )}
        </Pressable>
      )}
    </View>
  );
}
