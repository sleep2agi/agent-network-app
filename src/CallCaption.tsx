import { useState } from 'react';
import { Pressable, type StyleProp, type TextStyle } from 'react-native';
import DialogFrame from './DialogFrame';
import type { LiveView } from './call-session';
import { useTranslation } from './i18n-react';
import { Ionicons } from './icons';
import { colors } from './theme';
import { Text } from './ui-text';
import './i18n-call';

export function canTalkNow(live: Pick<LiveView, 'output' | 'muted' | 'input'>) {
  return live.output !== 'idle' && !live.muted && live.input === 'listening';
}

export function CallCaption({ text, testID = 'call-caption', style, lines = 2, fill, leading, ink = colors.text }: {
  text?: string; testID?: string; style?: StyleProp<TextStyle>; lines?: number; fill?: boolean; leading?: boolean;
  ink?: string;
}) {
  const { t } = useTranslation();
  // Keep the sentence being checked stable while live speech continues underneath.
  const [snapshot, setSnapshot] = useState<string | null>(null);
  const close = () => setSnapshot(null);
  return <>
    {!!text && <Pressable testID={testID} accessibilityRole="button" accessibilityLiveRegion="polite"
      accessibilityLabel={`${t('call.expandCaption')}: ${text}`} accessibilityState={{ expanded: snapshot !== null }}
      onPress={() => setSnapshot(text)} style={({ pressed }) => ({
        minHeight: 44, minWidth: 44, maxWidth: '100%', flex: fill ? 1 : undefined, flexShrink: 1,
        flexDirection: 'row', alignItems: 'center', justifyContent: leading ? 'flex-start' : 'center', gap: 5, opacity: pressed ? 0.7 : 1,
      })}>
      <Text numberOfLines={lines} style={[style, { flexShrink: 1 }]}>{text}</Text>
      <Ionicons name="expand-outline" size={15} color={ink} />
    </Pressable>}
    {snapshot !== null && <DialogFrame compact trapFocus testID="call-caption-dialog"
      title={t('call.captionTitle')} closeLabel={t('call.collapseCaption')} onClose={close}>
      <Text testID="call-caption-full" selectable style={{ color: colors.text, fontSize: 16, lineHeight: 25 }}>{snapshot}</Text>
    </DialogFrame>}
  </>;
}
