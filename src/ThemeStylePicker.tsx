/**
 * #6142 — Multi-theme appearance preset swatch picker shared by desktop & mobile
 * Settings → Appearance. Zero-flicker instant switch, persisted via saveThemeStyle.
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import {
  THEME_STYLES,
  colors,
  onThemeChange,
  onThemePreferenceChange,
  radius,
  setThemeStyle,
  spacing,
  themeMode,
  themeStyle,
  type as typeScale,
  weight,
  type ThemeStylePreset,
} from './theme';
import { saveThemeStyle } from './storage';
import ThemeWhitePointEditor from './ThemeWhitePointEditor';
import { useTranslation } from './i18n-react';
import { isTauriShell } from './window-shell';
import './i18n-theme-styles';

function ThemeSwatchPreview({
  preset,
  dark,
}: {
  preset: ThemeStylePreset;
  dark: boolean;
}) {
  const sw = dark ? preset.swatch.dark : preset.swatch.light;
  const lineTint = dark ? 'rgba(255,255,255,0.22)' : 'rgba(15,23,42,0.16)';
  const subtleLineTint = dark ? 'rgba(255,255,255,0.11)' : 'rgba(15,23,42,0.08)';
  return (
    <View
      style={[
        styles.previewFrame,
        {
          backgroundColor: sw.bg,
          borderColor: colors.border,
        },
      ]}
      testID={`settings-theme-style-preview-${preset.id}`}
    >
      {sw.glow ? (
        <>
          <View
            pointerEvents="none"
            style={[
              styles.glowTopLeft,
              {
                backgroundColor: sw.glow,
                opacity: dark ? 0.24 : 0.62,
              },
            ]}
          />
          <View
            pointerEvents="none"
            style={[
              styles.glowBottomRight,
              {
                backgroundColor: sw.glow,
                opacity: dark ? 0.16 : 0.45,
              },
            ]}
          />
        </>
      ) : null}
      <View style={styles.previewBody}>
        <View
          style={[
            styles.previewCard,
            {
              backgroundColor: sw.card,
              borderColor: dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)',
            },
          ]}
        >
          <View style={[styles.previewLineLong, { backgroundColor: lineTint }]} />
          <View style={[styles.previewLineShort, { backgroundColor: subtleLineTint }]} />
        </View>
        <View style={[styles.previewAccentDot, { backgroundColor: sw.accent }]} />
      </View>
    </View>
  );
}

export default function ThemeStylePicker({
  compact = false,
}: {
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const [, setTick] = useState(0);
  useEffect(() => {
    const off1 = onThemeChange(() => setTick(v => v + 1));
    const off2 = onThemePreferenceChange(() => setTick(v => v + 1));
    return () => { off1(); off2(); };
  }, []);

  const currentStyle = themeStyle();
  const dark = themeMode() === 'dark';
  const desktop = !compact && isTauriShell();
  const active = THEME_STYLES.find(preset => preset.id === currentStyle);

  return (
    <View
      style={styles.wrap}
      accessibilityRole="radiogroup"
      accessibilityLabel={t('themeStyle.title')}
      testID="settings-theme-style-picker"
    >
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.text }]}>
          {t('themeStyle.title')}
        </Text>
        <Text style={[styles.subtitle, { color: colors.textMuted }]}>
          {desktop && active ? t(active.descKey) : t('themeStyle.subtitle')}
        </Text>
      </View>

      <View style={[styles.grid, compact && styles.gridCompact]}>
        {THEME_STYLES.map(preset => {
          const selected = currentStyle === preset.id;
          const label = t(preset.nameKey);
          return (
            <Pressable
              key={preset.id}
              testID={`settings-theme-style-${preset.id}`}
              accessibilityRole="radio"
              accessibilityState={{ selected, checked: selected }}
              aria-checked={selected}
              accessibilityHint={t(preset.descKey)}
              accessibilityLabel={label}
              onPress={() => {
                if (selected) return;
                setThemeStyle(preset.id);
                void saveThemeStyle(preset.id);
              }}
              style={({ pressed, hovered }: any) => [
                styles.tile,
                desktop ? styles.tileDesktop : compact ? styles.tileCompact : styles.tileWide,
                {
                  backgroundColor: selected ? colors.tonalBg : colors.card,
                  borderColor: selected ? colors.accent : colors.border,
                  borderWidth: desktop ? 1 : selected ? 1.5 : StyleSheet.hairlineWidth,
                },
                hovered && !selected && { backgroundColor: colors.rowHover },
                pressed && { opacity: 0.78 },
              ]}
            >
              <ThemeSwatchPreview preset={preset} dark={dark} />
              <View style={styles.tileHead}>
                <Text
                  style={[
                    styles.tileName,
                    { color: selected ? colors.accent : colors.text },
                  ]}
                  numberOfLines={1}
                >
                  {label}
                </Text>
                {selected ? (
                  <Ionicons name="checkmark-circle" size={15} color={colors.accent} />
                ) : null}
              </View>
              {!desktop && <Text
                style={[styles.tileDesc, { color: colors.textMuted }]}
                numberOfLines={2}
              >
                {t(preset.descKey)}
              </Text>}
            </Pressable>
          );
        })}
      </View>

      <ThemeWhitePointEditor compact={compact} />
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  wrap: {
    gap: spacing.md,
  },
  header: {
    gap: 2,
  },
  title: {
    fontSize: typeScale.body,
    fontWeight: weight.strong,
  },
  subtitle: {
    fontSize: typeScale.caption,
    lineHeight: 16,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  gridCompact: {
    gap: spacing.sm,
  },
  tile: {
    borderRadius: radius.control,
    padding: spacing.sm,
    gap: spacing.xs,
    minWidth: 0,
  },
  tileDesktop: {
    flexGrow: 1,
    flexBasis: 108,
    padding: 6,
  },
  tileWide: {
    width: '31.5%',
    minWidth: 132,
    flexGrow: 1,
  },
  tileCompact: {
    width: '48%',
    flexGrow: 1,
  },
  previewFrame: {
    height: 44,
    borderRadius: radius.item,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  glowTopLeft: {
    position: 'absolute',
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    top: -16,
    left: -12,
  },
  glowBottomRight: {
    position: 'absolute',
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    bottom: -16,
    right: -10,
  },
  previewBody: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
  },
  previewCard: {
    flex: 1,
    height: 24,
    borderRadius: radius.mark,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 6,
    justifyContent: 'center',
    gap: 4,
  },
  previewLineLong: {
    height: 3,
    width: '72%',
    borderRadius: radius.inline,
  },
  previewLineShort: {
    height: 3,
    width: '44%',
    borderRadius: radius.inline,
  },
  previewAccentDot: {
    width: 12,
    height: 12,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  tileHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
  },
  tileName: {
    fontSize: typeScale.small,
    fontWeight: weight.strong,
    flexShrink: 1,
  },
  tileDesc: {
    fontSize: typeScale.caption,
    lineHeight: 15,
  },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
