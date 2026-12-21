import { View } from 'react-native';
import { useStudioPalette } from './studio-appearance';
import { radius } from './theme';
import { Text } from './ui-text';

// Use the personal part of a display name when the team prefix is shared.
// Keep the complete name beside the mark and in the button's accessible label.
function monogram(name: string) {
  const personal = name.trim().split(/[·/]/).at(-1)?.trim() || name;
  return personal.match(/\d{1,2}$/)?.[0] ?? Array.from(personal)[0]?.toUpperCase();
}

export function StudioPersonMark({ name, working, offline, size = 28, highlighted }: {
  name: string; working?: boolean; offline?: boolean; size?: number; highlighted?: boolean;
}) {
  const P = useStudioPalette();
  const tone = offline ? 'fault' : working ? 'emerald' : 'blue';
  const live = working && !offline;
  const color = live ? P.emerald : offline ? P.textMuted : P.workspace.accent;
  const dot = Math.round(size * .31);
  return (
    <View pointerEvents="none" style={{
      width: size, height: size, borderRadius: radius.pill, justifyContent: 'center', alignItems: 'center',
      backgroundColor: live ? P.emeraldSoft : P.cardBg, borderWidth: 1,
      borderColor: highlighted ? P.amber : live ? P.emeraldBorder : P.border,
      shadowColor: live ? P.emeraldStrong : P.blue, shadowOffset: { width: 0, height: live ? 0 : 2 },
      shadowOpacity: live ? .33 : .09, shadowRadius: live ? 9 : 4,
    }}>
      <Text fixedSize style={{ color, fontSize: Math.round(size * .42), fontWeight: '600' }}>{monogram(name)}</Text>
      <View style={{ position: 'absolute', bottom: -1, right: -1, width: dot, height: dot, borderRadius: radius.pill,
        backgroundColor: P[tone], borderColor: P.cardBg, borderWidth: 1.5 }} />
    </View>
  );
}
