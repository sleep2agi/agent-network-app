import React, { useState } from 'react';
import { Platform, Pressable, View, useWindowDimensions } from 'react-native';
import DialogFrame from './DialogFrame';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors, mixHex, radius, spacing, themeMode, type } from './theme';
import { pickAccessibleColor } from './codex-quota-model';
import { registerTranslations } from './i18n';
import { useTranslation } from './i18n-react';
import { uiScale } from './ui-scale';

registerTranslations({
  'rulesLeave.title': ['放弃未保存的修改？', 'Discard unsaved changes?'],
  'rulesLeave.body': ['离开后，你对规则文件的修改将丢失。', 'If you leave, your changes to the rules file will be lost.'],
  'rulesLeave.keep': ['继续编辑', 'Keep editing'],
  'rulesLeave.discard': ['放弃修改', 'Discard'],
  'rulesLeave.close': ['关闭并继续编辑', 'Close and keep editing'],
});

function Choice({ discard = false, stacked, onPress }: { discard?: boolean; stacked: boolean; onPress: () => void }) {
  const { t } = useTranslation();
  const label = t(discard ? 'rulesLeave.discard' : 'rulesLeave.keep');
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const id = discard ? 'rules-leave-discard' : 'rules-leave-keep';
  const surface = (pressed: boolean) => {
    const bg = discard
      ? mixHex(colors.card, colors.failed, pressed ? 0.14 : hovered ? 0.1 : 0.05)
      : mixHex(colors.text, colors.card, pressed ? 0.16 : hovered ? 0.08 : 0);
    const danger = themeMode() === 'dark' ? '#FCA5A5' : '#B91C1C';
    const fg = discard ? pickAccessibleColor(danger, bg, 4.5, colors.text) : colors.card;
    return { bg, fg };
  };
  return (
    <Pressable
      testID={id}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => ({
        minHeight: 44, minWidth: 0, flex: stacked ? undefined : 1,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
        paddingVertical: spacing.sm, paddingHorizontal: spacing.sm, gap: spacing.xs,
        borderWidth: 1, borderRadius: radius.control,
        borderColor: discard ? mixHex(colors.card, colors.failed, 0.22) : surface(pressed).bg,
        backgroundColor: surface(pressed).bg,
        ...(Platform.OS === 'web' && focused ? {
          outlineWidth: 2, outlineOffset: 2, outlineStyle: 'solid',
          outlineColor: pickAccessibleColor(colors.accent, colors.card, 3, colors.text),
        } : {}),
      })}
    >
      {({ pressed }) => <>
        {!discard && <Ionicons name="create-outline" size={16} color={surface(pressed).fg} />}
        <Text testID={id + '-label'} style={{ color: surface(pressed).fg, fontSize: type.body, fontWeight: '600', textAlign: 'center', flexShrink: 1 }}>{label}</Text>
      </>}
    </Pressable>
  );
}

export default function RulesDiscardDialog({ onKeep, onDiscard }: { onKeep: () => void; onDiscard: () => void }) {
  const { t } = useTranslation();
  const { width, height } = useWindowDimensions();
  const stacked = height > 380 && Math.min(400, width - 32) < 280 * uiScale().fontMultiplier;
  return (
    <DialogFrame
      testID="rules-leave"
      title={t('rulesLeave.title')}
      titleLines={2}
      closeLabel={t('rulesLeave.close')}
      onClose={onKeep}
      trapFocus
      maxWidth={400}
      cardPadding={width < 360 ? spacing.lg : spacing.lg + spacing.xs}
      footer={
        <View style={{ flexDirection: stacked ? 'column' : 'row', gap: spacing.md, marginTop: spacing.sm }}>
          <Choice stacked={stacked} onPress={onKeep} />
          <Choice stacked={stacked} discard onPress={onDiscard} />
        </View>
      }
    >
      <Text testID="rules-leave-description" style={{ fontSize: type.body, lineHeight: 21, color: colors.textSecondary }}>
        {t('rulesLeave.body')}
      </Text>
    </DialogFrame>
  );
}
