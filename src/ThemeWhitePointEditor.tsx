/**
 * #6745 / #6747 — 共享「手动输入白点 RGB」控件（客户端「设置 → 外观」与作战室顶栏主题菜单共用）。
 *
 * - R / G / B 三通道数值输入（安全范围 180–255），实时预览白点色块与 #RRGGBB / rgb(R, G, B)；
 * - 输入校验复用 #6746 的 validateWhitePointInputs：非法/空/越界时展示内联提示，不破坏当前生效白点与存储；
 * - 合法三元组即时调用 setThemeWhitePoint + saveThemeWhitePoint，外部变更同步回填但不打断用户编辑；
 * - 一键「恢复默认」复位 255, 255, 255、清除错误态并持久化。
 */
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './ui-text';
import {
  DEFAULT_WHITE_POINT,
  WHITE_POINT_MAX,
  WHITE_POINT_MIN,
  colors,
  isDefaultWhitePoint,
  onThemeChange,
  radius,
  resetThemeWhitePoint,
  setThemeWhitePoint,
  spacing,
  themeWhitePoint,
  type as typeScale,
  validateWhitePointInputs,
  weight,
  whitePointToHex,
  type WhitePointChannel,
  type WhitePointChannelError,
  type WhitePointRgb,
} from './theme';
import { saveThemeWhitePoint } from './storage';
import type { StudioChoice } from './studio-client-theme';
import { useTranslation } from './i18n-react';
import './i18n-theme-styles';

export type WhitePointDraft = Record<WhitePointChannel, string>;

export interface WhitePointSurfaceColors {
  card: string;
  inputBg: string;
  border: string;
  text: string;
  textMuted: string;
  accent: string;
  tonalBg: string;
  failed: string;
}

const CHANNELS: readonly WhitePointChannel[] = ['r', 'g', 'b'];
const ERROR_PRIORITY: readonly WhitePointChannelError[] = [
  'not_integer',
  'out_of_rgb_range',
  'below_min',
  'empty',
];

export const whitePointToDraft = (wp: WhitePointRgb): WhitePointDraft => ({
  r: String(wp.r),
  g: String(wp.g),
  b: String(wp.b),
});

export const isWhitePointEqual = (a: WhitePointRgb, b: WhitePointRgb): boolean =>
  a.r === b.r && a.g === b.g && a.b === b.b;

export function primaryWhitePointError(
  errors: Partial<Record<WhitePointChannel, WhitePointChannelError>>,
): WhitePointChannelError | null {
  const values = Object.values(errors);
  if (values.length === 0) return null;
  for (const kind of ERROR_PRIORITY) {
    if (values.includes(kind)) return kind;
  }
  return values[0] ?? null;
}

export interface WhitePointEditOutcome {
  draft: WhitePointDraft;
  errors: Partial<Record<WhitePointChannel, WhitePointChannelError>>;
  errorCode: WhitePointChannelError | null;
  applied: WhitePointRgb | null;
}

/** 纯状态迁移：编辑单通道输入后返回新草稿、错误映射与合法待生效白点（非法时 applied 为 null）。 */
export function applyWhitePointChannelEdit(
  currentDraft: WhitePointDraft,
  channel: WhitePointChannel,
  raw: string,
): WhitePointEditOutcome {
  const draft: WhitePointDraft = { ...currentDraft, [channel]: raw };
  const result = validateWhitePointInputs(draft.r, draft.g, draft.b);
  if (result.ok) {
    return { draft, errors: {}, errorCode: null, applied: result.value };
  }
  return {
    draft,
    errors: result.errors,
    errorCode: primaryWhitePointError(result.errors),
    applied: null,
  };
}

/** 仅当外部生效白点真实变化时同步草稿，避免打断用户当前输入（如切换明暗模式或正在输入中途）。 */
export function syncDraftFromExternalWhitePoint(
  currentDraft: WhitePointDraft,
  lastObserved: WhitePointRgb,
  latest: WhitePointRgb,
): { draft: WhitePointDraft; lastObserved: WhitePointRgb; synced: boolean } {
  if (isWhitePointEqual(lastObserved, latest)) {
    return { draft: currentDraft, lastObserved, synced: false };
  }
  return {
    draft: whitePointToDraft(latest),
    lastObserved: { ...latest },
    synced: true,
  };
}

export const isResetWhitePointDisabled = (active: WhitePointRgb, draft: WhitePointDraft): boolean =>
  isDefaultWhitePoint(active)
  && draft.r.trim() === String(DEFAULT_WHITE_POINT.r)
  && draft.g.trim() === String(DEFAULT_WHITE_POINT.g)
  && draft.b.trim() === String(DEFAULT_WHITE_POINT.b);

export default function ThemeWhitePointEditor({
  compact = false,
  studioChoice,
  surface,
}: {
  compact?: boolean;
  studioChoice?: StudioChoice;
  surface?: WhitePointSurfaceColors;
}) {
  const { t } = useTranslation();
  const [activeWp, setActiveWp] = useState<WhitePointRgb>(() => themeWhitePoint());
  const [draft, setDraft] = useState<WhitePointDraft>(() => whitePointToDraft(themeWhitePoint()));
  const lastObservedRef = useRef<WhitePointRgb>(themeWhitePoint());

  useEffect(() => onThemeChange(() => {
    const latest = themeWhitePoint();
    setActiveWp(latest);
    const next = syncDraftFromExternalWhitePoint(draftRef.current, lastObservedRef.current, latest);
    if (next.synced) {
      lastObservedRef.current = next.lastObserved;
      setDraft(next.draft);
    }
  }), []);

  const draftRef = useRef(draft);
  draftRef.current = draft;

  const validation = validateWhitePointInputs(draft.r, draft.g, draft.b);
  const errorCode = validation.ok ? null : primaryWhitePointError(validation.errors);
  const resetDisabled = isResetWhitePointDisabled(activeWp, draft);
  const hex = whitePointToHex(activeWp).toUpperCase();
  const rgbText = `rgb(${activeWp.r}, ${activeWp.g}, ${activeWp.b})`;

  const pal: WhitePointSurfaceColors = surface ?? {
    card: colors.card,
    inputBg: colors.inputBg,
    border: colors.border,
    text: colors.text,
    textMuted: colors.textMuted,
    accent: colors.accent,
    tonalBg: colors.tonalBg,
    failed: colors.failed,
  };

  const handleChannelChange = (channel: WhitePointChannel, raw: string) => {
    const outcome = applyWhitePointChannelEdit(draft, channel, raw);
    setDraft(outcome.draft);
    if (outcome.applied) {
      lastObservedRef.current = outcome.applied;
      setActiveWp(outcome.applied);
      setThemeWhitePoint(outcome.applied);
      void saveThemeWhitePoint(outcome.applied);
    }
  };

  const handleReset = () => {
    const def = { ...DEFAULT_WHITE_POINT };
    lastObservedRef.current = def;
    setActiveWp(def);
    setDraft(whitePointToDraft(def));
    resetThemeWhitePoint();
    void saveThemeWhitePoint(def);
  };

  return (
    <View
      testID="white-point-editor"
      style={[
        styles.container,
        compact ? styles.containerCompact : styles.containerCard,
        !compact && { backgroundColor: pal.card, borderColor: pal.border },
      ]}
    >
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <Text style={[styles.title, compact && styles.titleCompact, { color: pal.text }]}>
            {t('themeWhitePoint.title')}
          </Text>
          <Text style={[styles.rangeTag, { color: pal.textMuted }]}>
            {t('themeWhitePoint.range')}
          </Text>
        </View>
        <View style={styles.actionsRow}>
          <View
            testID="white-point-swatch"
            accessibilityLabel={`${hex} ${rgbText}`}
            style={[styles.swatchPill, { backgroundColor: pal.inputBg, borderColor: pal.border }]}
          >
            <View
              style={[
                styles.swatchDot,
                { backgroundColor: whitePointToHex(activeWp), borderColor: pal.border },
              ]}
            />
            <Text dense style={[styles.hexText, { color: pal.text }]}>
              {hex}
            </Text>
          </View>
          <Pressable
            testID="white-point-reset"
            accessibilityRole="button"
            accessibilityLabel={t('themeWhitePoint.reset')}
            accessibilityState={{ disabled: resetDisabled }}
            disabled={resetDisabled}
            onPress={handleReset}
            style={({ pressed }) => [
              styles.resetBtn,
              {
                backgroundColor: resetDisabled ? 'transparent' : pal.tonalBg,
                borderColor: resetDisabled ? pal.border : 'transparent',
                opacity: resetDisabled ? 0.52 : pressed ? 0.75 : 1,
              },
            ]}
          >
            <Text dense style={[styles.resetText, { color: resetDisabled ? pal.textMuted : pal.accent }]}>
              {t('themeWhitePoint.reset')}
            </Text>
          </Pressable>
        </View>
      </View>

      {!compact ? (
        <Text style={[styles.subtitle, { color: pal.textMuted }]}>
          {t('themeWhitePoint.subtitle')}
        </Text>
      ) : null}

      <View style={styles.channelsRow}>
        {CHANNELS.map(ch => {
          const upper = ch.toUpperCase();
          const hasErr = Boolean(validation.errors[ch]);
          return (
            <View
              key={ch}
              style={[
                styles.channelBox,
                compact && styles.channelBoxCompact,
                {
                  backgroundColor: pal.inputBg,
                  borderColor: hasErr ? pal.failed : pal.border,
                },
              ]}
            >
              <Text dense style={[styles.channelPrefix, { color: hasErr ? pal.failed : pal.textMuted }]}>
                {upper}
              </Text>
              <TextInput
                testID={`white-point-${ch}`}
                value={draft[ch]}
                onChangeText={val => handleChannelChange(ch, val)}
                keyboardType="number-pad"
                inputMode="numeric"
                maxLength={6}
                selectTextOnFocus
                placeholder={String(WHITE_POINT_MAX)}
                placeholderTextColor={pal.textMuted}
                accessibilityLabel={t('themeWhitePoint.channelLabel', { channel: upper })}
                style={[styles.channelInput, compact && styles.channelInputCompact, { color: pal.text }]}
              />
            </View>
          );
        })}
      </View>

      {errorCode ? (
        <Text
          testID="white-point-error"
          accessibilityRole="alert"
          style={[styles.feedbackText, { color: pal.failed }]}
        >
          {t(`themeWhitePoint.error.${errorCode}`)}
        </Text>
      ) : (
        <Text style={[styles.metaText, { color: pal.textMuted }]}>
          {`${rgbText} · ${WHITE_POINT_MIN}–${WHITE_POINT_MAX}`}
        </Text>
      )}

      {studioChoice === 'classic' ? (
        <Text
          testID="white-point-classic-hint"
          style={[styles.classicHint, { color: pal.textMuted }]}
        >
          {t('studio.appearance.whitePointClassicHint')}
        </Text>
      ) : null}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  container: { gap: spacing.xs },
  containerCard: { borderRadius: radius.control, borderWidth: StyleSheet.hairlineWidth, padding: spacing.md, gap: spacing.sm },
  containerCompact: { paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, gap: spacing.xs },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.xs },
  titleRow: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.xs },
  title: { fontSize: typeScale.small, fontWeight: weight.strong },
  titleCompact: { fontSize: typeScale.caption },
  rangeTag: { fontSize: typeScale.caption },
  actionsRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  swatchPill: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 7, paddingVertical: 3, borderRadius: radius.item, borderWidth: StyleSheet.hairlineWidth },
  swatchDot: { width: 12, height: 12, borderRadius: radius.mark, borderWidth: StyleSheet.hairlineWidth },
  hexText: { fontSize: typeScale.caption, fontWeight: weight.medium },
  resetBtn: { paddingHorizontal: spacing.sm, paddingVertical: 4, borderRadius: radius.item, borderWidth: StyleSheet.hairlineWidth },
  resetText: { fontSize: typeScale.caption, fontWeight: weight.medium },
  subtitle: { fontSize: typeScale.caption, lineHeight: 16 },
  channelsRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  channelBox: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: spacing.sm, height: 34, borderRadius: radius.item, borderWidth: 1 },
  channelBoxCompact: { height: 30, paddingHorizontal: 6 },
  channelPrefix: { fontSize: typeScale.caption, fontWeight: weight.strong },
  channelInput: { flex: 1, minWidth: 0, fontSize: typeScale.small, fontWeight: weight.medium, paddingVertical: 0 },
  channelInputCompact: { fontSize: typeScale.caption },
  feedbackText: { fontSize: typeScale.caption, lineHeight: 16 },
  metaText: { fontSize: typeScale.caption, lineHeight: 15 },
  classicHint: { fontSize: typeScale.caption, lineHeight: 15 },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
