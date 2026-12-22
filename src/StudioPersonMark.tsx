import { memo, useEffect, useMemo, useState } from 'react';
import { Image, View } from 'react-native';
import AliasAvatar, { aliasInitial } from './AliasAvatar';
import { sourceForFile } from './lib/avatars';
import type { StudioMember } from './studio-model';
import { studioPortraitPlan } from './studio-portrait';
import { useStudioPalette } from './studio-appearance';
import { radius } from './theme';
import { Text } from './ui-text';

type Portrait = { alias: string; avatarUrl?: string | null; size: number };

export const StudioPortrait = memo(function StudioPortrait({ alias, avatarUrl, size }: Portrait) {
  const P = useStudioPalette();
  const { source, fallback } = useMemo(() => studioPortraitPlan(alias, avatarUrl ?? null), [alias, avatarUrl]);
  const [failed, setFailed] = useState<string>();
  useEffect(() => { setFailed(undefined); }, [source]);
  const plan = failed === source ? fallback : source;
  const image = useMemo(() => plan.startsWith('remote:') ? { uri: plan.slice(7) }
    : plan.startsWith('file:') ? sourceForFile(plan.slice(5)) : null, [plan]);
  return (
    <View testID="studio-portrait" pointerEvents="none" style={{
      width: size, height: size, borderRadius: radius.pill, overflow: 'hidden', backgroundColor: P.insetBg,
    }}>
      {avatarUrl === undefined || !image ? <AliasAvatar alias={alias} size={size} fixedSize borderless />
        : <Image source={image} accessible={false} resizeMode="cover" style={{ width: size, height: size }}
            onError={plan === fallback ? undefined : () => setFailed(source)} />}
    </View>
  );
});

// A person outside the roster can have the same display name as an employee.
// Don't resolve an unknown sender's name against another employee's photo.
export function StudioMiniPortrait({ member, label, size }: {
  member?: StudioMember; label: string; size: number;
}) {
  const P = useStudioPalette();
  return (
    <View pointerEvents="none" aria-hidden style={{
      width: size, height: size, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center',
      backgroundColor: P.workspace.activeBg, overflow: 'hidden',
    }}>
      {member ? <StudioPortrait alias={member.alias} avatarUrl={member.avatarUrl} size={size} /> : (
        <Text fixedSize style={{ fontWeight: '600', fontSize: Math.round(size * .5), color: P.workspace.accent }}>
          {aliasInitial(label)}
        </Text>
      )}
      <View style={{ position: 'absolute', inset: 0, borderRadius: radius.pill, borderWidth: 1, borderColor: P.borderSubtle }} />
    </View>
  );
}

export function StudioPersonMark({ alias, avatarUrl, working, offline, size = 28, highlighted, statusColor }: Omit<Portrait, 'size'> & {
  working?: boolean; offline?: boolean; size?: number; highlighted?: boolean; statusColor?: string;
}) {
  const P = useStudioPalette();
  const dot = Math.max(7, Math.round(size * .31));
  return (
    <View pointerEvents="none" style={{ width: size, height: size, opacity: offline ? .72 : 1 }}>
      <StudioPortrait alias={alias} avatarUrl={avatarUrl} size={size} />
      <View style={{ position: 'absolute', inset: highlighted ? -2 : 0, borderRadius: radius.pill,
        borderWidth: highlighted ? 1.5 : 1, borderColor: highlighted ? P.amber : P.borderSubtle }} />
      <View style={{ position: 'absolute', bottom: -1, right: -1, width: dot, height: dot, borderRadius: radius.pill,
        backgroundColor: statusColor ?? (offline ? P.fault : working ? P.emerald : P.blue), borderColor: P.cardBg, borderWidth: 1.5 }} />
    </View>
  );
}
