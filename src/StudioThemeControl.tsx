import { useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useTranslation } from './i18n-react';
import { Ionicons } from './icons';
import { useModalSafePadding } from './safe-area-runtime';
import { chooseStudioTheme, useStudioChoice, useStudioPalette } from './studio-appearance';
import { resolveStudioPalette, STUDIO_CHOICES } from './studio-client-theme';
import { radius, themeMode, themeStyle } from './theme';
import ThemeWhitePointEditor from './ThemeWhitePointEditor';
import { Text } from './ui-text';

// Keep the one-tap sun/moon shortcut. The adjacent menu also exposes the
// original blue map even when the rest of the client uses a light theme.
export function StudioThemeControl({ onToggle, showName }: { onToggle: () => void; showName: boolean }) {
  const { t } = useTranslation();
  const P = useStudioPalette();
  const selected = useStudioChoice();
  const ref = useRef<View>(null);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const safe = useModalSafePadding('overlay');
  const { width, height } = useWindowDimensions();
  const close = () => setAnchor(null);
  const label = t('studio.appearance.' + selected);
  const title = t('studio.appearance') + ' · ' + label;
  const shortcut = t(P.mode === 'dark' ? 'studio.dayMode' : 'studio.nightMode');
  const top = Math.max(safe.paddingTop + 8, Math.min(anchor?.y ?? 0, height - safe.paddingBottom - 390));
  const menuWidth = Math.min(284, width - safe.paddingLeft - safe.paddingRight - 16);
  const button = ({ pressed, hovered, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => ({
    backgroundColor: pressed || hovered || focused ? P.workspace.activeBg : 'transparent',
    justifyContent: 'center' as const, alignItems: 'center' as const,
    height: Platform.OS === 'web' ? 32 : 40, borderRadius: radius.item,
  });
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', borderRadius: radius.item, backgroundColor: P.insetBg }}>
      <Pressable testID="studio-appearance" accessibilityRole="button" accessibilityLabel={shortcut}
        {...(Platform.OS === 'web' ? { title: shortcut } : {})} onPress={onToggle}
        style={state => [button(state), { width: Platform.OS === 'web' ? 32 : 40 }]}>
        <Ionicons name={P.mode === 'dark' ? 'sunny-outline' : 'moon-outline'} size={17} color={P.text} />
      </Pressable>
      <Pressable ref={ref} testID="studio-theme-menu" accessibilityRole="button"
        accessibilityLabel={title} aria-expanded={!!anchor} accessibilityState={{ expanded: !!anchor }}
        {...(Platform.OS === 'web' ? { title } : {})}
        onPress={() => ref.current?.measureInWindow((x, y, w, h) => setAnchor({ x: x + w, y: y + h + 6 }))}
        style={state => [button(state), { flexDirection: 'row', gap: 4, paddingHorizontal: showName ? 8 : 7, minWidth: Platform.OS === 'web' ? 30 : 38 }]}>
        {showName && <Text dense style={{ fontSize: 13, color: P.text }}>{label}</Text>}
        <Ionicons name="chevron-down" size={14} color={P.textSecondary} />
      </Pressable>
      {anchor && <Modal transparent visible onRequestClose={close}>
        <View style={{ flex: 1 }}>
          <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={close} />
          <View testID="studio-theme-options" accessibilityViewIsModal style={{
            position: 'absolute', top, width: menuWidth, maxHeight: height - top - safe.paddingBottom - 8,
            left: Math.max(8 + safe.paddingLeft, Math.min(anchor.x, width - safe.paddingRight - 8) - menuWidth),
            backgroundColor: P.dropdownBg, padding: 6, borderRadius: radius.control, borderWidth: 1, borderColor: P.border,
            boxShadow: '0 8px 24px rgba(0,0,0,0.16)',
          }}>
            <ScrollView keyboardShouldPersistTaps="handled">
              <Text accessibilityRole="header" style={{ padding: 10, color: P.textSecondary, fontSize: 12 }}>{t('studio.appearance')}</Text>
              {STUDIO_CHOICES.map(key => {
                const sample = resolveStudioPalette(key, themeMode(), themeStyle());
                const active = selected === key;
                return <Pressable key={key} testID={'studio-theme-' + key} accessibilityRole="radio"
                  accessibilityState={{ checked: active }} aria-checked={active}
                  onPress={() => { chooseStudioTheme(key); close(); }}
                  style={state => [button(state), { flexDirection: 'row', minHeight: 44, gap: 10, paddingHorizontal: 10 },
                    active && { backgroundColor: P.workspace.activeBg }]}>
                  <View style={{ width: 24, height: 20, borderRadius: radius.mark, backgroundColor: sample.cardBg, borderWidth: 1,
                    borderColor: P.borderBright, justifyContent: 'center', padding: 4 }}>
                    <View style={{ height: 3, width: 10, borderRadius: radius.inline, backgroundColor: sample.cyan }} />
                  </View>
                  <Text style={{ flex: 1, fontSize: 14, color: P.text }}>{t('studio.appearance.' + key)}</Text>
                  {active && <Ionicons name="checkmark" size={17} color={P.cyan} />}
                </Pressable>;
              })}
              <View style={{ height: 1, backgroundColor: P.borderSubtle, marginVertical: 6, marginHorizontal: 6 }} />
              <ThemeWhitePointEditor
                compact
                studioChoice={selected}
                surface={{
                  card: P.cardBg,
                  inputBg: P.inputBg,
                  border: P.borderBright,
                  text: P.text,
                  textMuted: P.textSecondary,
                  accent: P.cyan,
                  tonalBg: P.workspace.activeBg,
                  failed: P.roseStrong,
                }}
              />
            </ScrollView>
          </View>
        </View>
      </Modal>}
    </View>
  );
}
