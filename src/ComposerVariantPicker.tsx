// #6159 —— 独立轻量「思考档位」选择器（手机底部 Action Sheet / 桌面贴触发器 Popover）。
//
// 严格遵循设计规格 #88021：
//  - 0 模型行、0 搜索框、0 额外清除键、0 Agent/Provider 堆叠；
//  - 打开不聚焦任何输入框、不唤起软键盘；关闭将焦点交回原触发按钮；
//  - 手机：顶角 20（radius.sheet）、内距 16、安全区上方收尾、最大可用高 75%、单列行高 ≥48；
//  - 桌面：贴触发器上方 8、宽 256、圆角 12（radius.control）、行高 ≥44、距视口边缘 ≥12；
//  - 选项带 selected 语义、唯一勾选、桌面 ↑↓ / Enter / Esc 键盘导航、2px 焦点环、减动效即时收起。
import { useChatTheme } from './chat-theme';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { t } from './i18n';
import { colors as appColors, radius } from './theme';
import { elevated } from './elevation';
import { useModalSafePadding } from './safe-area-runtime';
import { composerVariantOptionMeta, composerVariantValueLabel } from './composer-model-label';
import {
  buildVariantPickerOptions,
  pickAccessibleAccent,
  type VariantWriteState,
} from './composer-variant-state';
import type { VariantChoices } from './node-variant-patch';

export interface ComposerVariantPickerProps {
  visible: boolean;
  desktop: boolean;
  /** 手机底部安全区高度（由 ChatScreen 传入，保证在安全区上方收尾）。 */
  safeBottom?: number;
  /** 桌面触发器左边距（相对视口/锚点容器）与底部偏移，使浮层贴触发器上方 8px 且避视口边 12px。 */
  desktopLeft?: number | null;
  desktopBottom?: number | null;
  /** 当前确认档位（undefined=未获取，null=明确默认，string=具体档位）。 */
  currentVariant: string | null | undefined;
  /** 当前模型实报可选档位列表。 */
  choices: VariantChoices;
  /** 是否正在补拉当前模型可选档位。 */
  loadingOptions: boolean;
  /** 当前是否可写（已授权唯一目标 + variantWritable.ok）。 */
  writable: boolean;
  /** 是否明确无授权或未绑定节点。 */
  unauthorized: boolean;
  /** 是否已有同节点其他配置写入在途或未确认（模型/档位互斥）。 */
  writeLocked: boolean;
  /** 同节点当前是否处于未确认态（不论来自档位还是模型），弹窗内只读展示「尚未确认 · 刷新状态」。 */
  unconfirmedLocked?: boolean;
  /** 聊天层维护的档位写入确认状态（浮层卸载不打断）。 */
  writeState: VariantWriteState;
  /** 当前读值是否处于「上次读取（stale）」或「未获取」状态。 */
  stale: boolean;
  /** 选择新档位（null=默认，'none'=无，其余字符串为原值）。 */
  onSelect: (value: string | null) => void;
  /** 只读刷新当前节点配置（绝不重发写入）。 */
  onRefresh: () => void;
  onClose: () => void;
}

const DESKTOP_WIDTH = 256;
const VIEWPORT_MARGIN = 12;

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
    }
    return false;
  });
  useEffect(() => {
    let alive = true;
    if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      const onChange = () => { if (alive) setReduced(mq.matches); };
      onChange();
      mq.addEventListener?.('change', onChange);
      return () => { alive = false; mq.removeEventListener?.('change', onChange); };
    }
    AccessibilityInfo.isReduceMotionEnabled?.().then(val => {
      if (alive) setReduced(!!val);
    }).catch(() => {});
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', val => {
      if (alive) setReduced(!!val);
    });
    return () => {
      alive = false;
      sub?.remove?.();
    };
  }, []);
  return reduced;
}

export default function ComposerVariantPicker({
  visible,
  desktop,
  safeBottom = 0,
  desktopLeft = null,
  desktopBottom = null,
  currentVariant,
  choices,
  loadingOptions,
  writable,
  unauthorized,
  writeLocked,
  unconfirmedLocked = false,
  writeState,
  stale,
  onSelect,
  onRefresh,
  onClose,
}: ComposerVariantPickerProps) {
  const { colors } = useChatTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const safe = useModalSafePadding('fullScreen');
  const reducedMotion = usePrefersReducedMotion();
  const styles = makeStyles(colors);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [closeFocused, setCloseFocused] = useState(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;

  const displayedVariant = writeState.kind === 'pending' ? writeState.requestedVariant : currentVariant;
  const canShowWritableOptions = writable && !unauthorized && choices.kind === 'list';
  const showUnconfirmedBanner = writeState.kind === 'unconfirmed' || unconfirmedLocked;
  const optionsDisabled = writeLocked || writeState.kind === 'pending' || showUnconfirmedBanner;

  const options = useMemo(
    () => (canShowWritableOptions
      ? buildVariantPickerOptions({
          choices,
          currentVariant: displayedVariant,
          allowDefaultReset: true,
        })
      : []),
    [canShowWritableOptions, choices, displayedVariant],
  );

  // 打开时不聚焦任何输入框、不唤起软键盘；桌面端键盘 Esc 关闭。
  useEffect(() => {
    if (!visible) {
      setFocusedKey(null);
      setCloseFocused(false);
      return;
    }
    if (Platform.OS !== 'web') {
      Keyboard.dismiss();
      return;
    }
    if (typeof document !== 'undefined') {
      const active = document.activeElement as HTMLElement | null;
      const tag = active?.tagName?.toUpperCase() ?? '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || active?.isContentEditable) {
        try { active?.blur(); } catch {}
      }
    }
  }, [visible]);

  useEffect(() => {
    if (!visible || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (!options.length || optionsDisabled) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        event.stopPropagation();
        const currentIdx = focusedKey
          ? options.findIndex(o => o.key === focusedKey)
          : options.findIndex(o => o.selected);
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        const startIdx = currentIdx >= 0 ? currentIdx : (delta > 0 ? -1 : 0);
        const nextIdx = (startIdx + delta + options.length) % options.length;
        const nextOpt = options[nextIdx];
        if (!nextOpt) return;
        setFocusedKey(nextOpt.key);
        const testId = nextOpt.value === null
          ? 'variant-picker-option-default'
          : `variant-picker-option-${nextOpt.value}`;
        const el = document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
        el?.focus();
        el?.scrollIntoView?.({ block: 'nearest' });
        return;
      }
      if (event.key === 'Enter') {
        const targetOpt = focusedKey ? options.find(o => o.key === focusedKey) : null;
        if (targetOpt) {
          event.preventDefault();
          event.stopPropagation();
          selectRef.current(targetOpt.value);
        }
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [visible, options, optionsDisabled, focusedKey]);

  if (!visible) return null;

  const checkColor = pickAccessibleAccent(colors.accent, colors.railActiveBg, colors.text, 3.0);
  const focusRingOnFloating = pickAccessibleAccent(colors.accent, colors.floatingBg, colors.text, 3.0);
  const focusRingOnSelected = pickAccessibleAccent(colors.accent, colors.railActiveBg, colors.text, 3.0);

  const readOnlyReason = (() => {
    if (unauthorized) return t('chat.variantPicker.unauthorizedHint');
    if (currentVariant === undefined && !loadingOptions) return t('chat.variantPicker.unfetchedHint');
    if (!writable) return t('chat.variantPicker.readOnlyHint');
    if (choices.kind === 'none') return t('chat.variantPicker.noOptionsHint');
    if (choices.kind === 'unknown') return t('chat.variantPicker.optionsUnknownHint');
    return null;
  })();

  const content = (
    <>
      <View style={styles.header}>
        <Text style={styles.title} testID="variant-picker-title">
          {t('chat.variantPicker.title')}
        </Text>
        <Pressable
          testID="variant-picker-close"
          accessibilityRole="button"
          accessibilityLabel={t('chat.modelPicker.close')}
          onPress={() => closeRef.current()}
          onFocus={() => setCloseFocused(true)}
          onBlur={() => setCloseFocused(false)}
          style={({ pressed, hovered }: any) => [
            styles.closeButton,
            hovered && { backgroundColor: colors.rowHover },
            closeFocused && { borderWidth: 2, borderColor: focusRingOnFloating },
            pressed && { opacity: 0.7 },
          ]}
        >
          <Ionicons name="close" size={20} color={colors.textSecondary} />
        </Pressable>
      </View>

      {writeState.kind === 'pending' ? (
        <View
          style={styles.statusBanner}
          testID="variant-picker-pending"
          accessibilityLiveRegion="polite"
          {...(Platform.OS === 'web' ? { 'aria-live': 'polite' } as object : {})}
        >
          <ActivityIndicator size="small" color={focusRingOnFloating} />
          <Text style={styles.statusBannerText}>{t('chat.variantPicker.pendingHint')}</Text>
        </View>
      ) : null}

      {showUnconfirmedBanner ? (
        <View
          style={styles.statusBanner}
          testID="variant-picker-unconfirmed"
          accessibilityLiveRegion="polite"
          {...(Platform.OS === 'web' ? { 'aria-live': 'polite' } as object : {})}
        >
          <Text style={[styles.statusBannerText, { flex: 1 }]}>
            {t('chat.variantStatus.unconfirmedShort')}
          </Text>
          <Pressable
            testID="variant-picker-refresh"
            accessibilityRole="button"
            accessibilityLabel={t('chat.variantStatus.refresh')}
            onPress={onRefresh}
            style={({ pressed, hovered }: any) => [
              styles.inlineActionBtn,
              hovered && { backgroundColor: colors.rowHover },
              pressed && { opacity: 0.7 },
            ]}
          >
            <Text style={[styles.inlineActionText, { color: focusRingOnFloating }]}>
              {t('chat.variantStatus.refresh')}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {loadingOptions && !options.length ? (
        <View style={styles.loadingRow} testID="variant-picker-loading">
          <ActivityIndicator size="small" color={colors.textSecondary} />
          <Text style={styles.hintText}>{t('chat.variantPicker.loadingOptions')}</Text>
        </View>
      ) : canShowWritableOptions && options.length > 0 ? (
        <ScrollView
          style={desktop ? styles.listDesktop : { maxHeight: Math.max(180, Math.round(windowHeight * 0.75) - 96 - safeBottom) }}
          showsVerticalScrollIndicator
          keyboardShouldPersistTaps="handled"
          testID="variant-picker-list"
          {...(Platform.OS === 'web' ? { role: 'listbox', 'aria-label': t('chat.variantPicker.title') } as object : {})}
        >
          {options.map(opt => {
            const meta = composerVariantOptionMeta(opt.value);
            const isFocused = focusedKey === opt.key;
            const testId = opt.value === null
              ? 'variant-picker-option-default'
              : `variant-picker-option-${opt.value}`;
            const checkTestId = opt.value === null
              ? 'variant-picker-check-default'
              : `variant-picker-check-${opt.value}`;
            const a11yLabel = meta.secondary ? `${meta.primary} (${meta.secondary})` : meta.primary;
            return (
              <Pressable
                key={opt.key}
                testID={testId}
                accessibilityRole="button"
                accessibilityLabel={a11yLabel}
                accessibilityState={{ selected: opt.selected, disabled: optionsDisabled }}
                disabled={optionsDisabled}
                onFocus={() => setFocusedKey(opt.key)}
                onBlur={() => setFocusedKey(cur => (cur === opt.key ? null : cur))}
                onPress={() => onSelect(opt.value)}
                {...(Platform.OS === 'web' ? {
                  role: 'option',
                  'aria-selected': opt.selected,
                  'aria-disabled': optionsDisabled,
                } as object : {})}
                style={({ pressed, hovered }: any) => [
                  desktop ? styles.optionRowDesktop : styles.optionRowMobile,
                  opt.selected && styles.optionRowSelected,
                  !opt.selected && hovered && styles.optionRowHovered,
                  isFocused && {
                    borderWidth: 2,
                    borderColor: opt.selected ? focusRingOnSelected : focusRingOnFloating,
                  },
                  optionsDisabled && { opacity: 0.6 },
                  pressed && !optionsDisabled && { opacity: 0.75 },
                ]}
              >
                <View style={styles.optionTextCol}>
                  <Text style={styles.optionPrimary} numberOfLines={1}>
                    {meta.primary}
                  </Text>
                  {meta.secondary ? (
                    <Text style={styles.optionSecondary} numberOfLines={1}>
                      {meta.secondary}
                    </Text>
                  ) : null}
                </View>
                {opt.selected ? (
                  <Ionicons
                    name="checkmark"
                    size={18}
                    color={checkColor}
                    testID={checkTestId}
                  />
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>
      ) : (
        <View style={styles.readOnlyBox} testID="variant-picker-readonly">
          {currentVariant !== undefined ? (
            <View style={styles.readOnlyCurrentRow}>
              <Text style={styles.optionPrimary}>
                {composerVariantValueLabel(currentVariant)}
              </Text>
              <Text style={styles.readOnlyTag}>
                {t('chat.variantStatus.readOnlyTag')}
              </Text>
            </View>
          ) : null}
          {readOnlyReason ? (
            <Text style={styles.hintText} testID="variant-picker-readonly-reason">
              {readOnlyReason}
            </Text>
          ) : null}
          {!unauthorized && (currentVariant === undefined || stale) ? (
            <Pressable
              testID="variant-picker-reload"
              accessibilityRole="button"
              accessibilityLabel={t('chat.modelPicker.variantRecheck')}
              onPress={onRefresh}
              style={({ pressed, hovered }: any) => [
                styles.reloadButton,
                hovered && { backgroundColor: colors.rowHover },
                pressed && { opacity: 0.7 },
              ]}
            >
              <Text style={[styles.inlineActionText, { color: focusRingOnFloating }]}>
                {t('chat.modelPicker.variantRecheck')}
              </Text>
            </Pressable>
          ) : null}
        </View>
      )}
    </>
  );

  // 桌面端：贴触发器上方 8px、宽 256、圆角 12、避开视口边缘 12px。
  if (desktop) {
    const minLeft = Math.max(VIEWPORT_MARGIN, safe.paddingLeft + VIEWPORT_MARGIN);
    const maxLeft = Math.max(minLeft, (windowWidth || 1280) - DESKTOP_WIDTH - Math.max(VIEWPORT_MARGIN, safe.paddingRight + VIEWPORT_MARGIN));
    const clampedLeft = desktopLeft !== null
      ? Math.max(minLeft, Math.min(maxLeft, desktopLeft))
      : minLeft;
    const bottomOffset = Math.max(VIEWPORT_MARGIN, safe.paddingBottom + VIEWPORT_MARGIN, (desktopBottom ?? 72) + 8);
    return (
      <Modal
        visible
        transparent
        animationType="none"
        onRequestClose={() => closeRef.current()}
      >
        <View style={styles.desktopModalRoot} pointerEvents="box-none">
          <Pressable
            testID="variant-picker-backdrop"
            accessibilityRole="button"
            accessibilityLabel={t('chat.modelPicker.close')}
            style={StyleSheet.absoluteFill}
            onPress={() => closeRef.current()}
          />
          <View
            testID="composer-variant-picker"
            style={[
              styles.desktopPopover,
              {
                left: clampedLeft,
                bottom: bottomOffset,
                maxHeight: Math.max(180, Math.min(400, (windowHeight || 900) - bottomOffset - safe.paddingTop - VIEWPORT_MARGIN)),
              },
            ]}
            {...(Platform.OS === 'web' ? {
              role: 'dialog',
              'aria-label': t('chat.variantPicker.title'),
              dataSet: { reducedMotion: reducedMotion ? '1' : '0' },
            } as object : {})}
          >
            {content}
          </View>
        </View>
      </Modal>
    );
  }

  // 手机端：底部 Action Sheet，顶角 20（radius.sheet），内距 16，安全区上方收尾，最大可用高 75%。
  return (
    <Modal
      visible
      transparent
      statusBarTranslucent
      animationType="none"
      onRequestClose={() => closeRef.current()}
    >
      <View style={styles.mobileModalRoot}>
        <Pressable
          testID="variant-picker-backdrop"
          accessibilityRole="button"
          accessibilityLabel={t('chat.modelPicker.close')}
          style={styles.mobileBackdrop}
          onPress={() => closeRef.current()}
        />
        <View
          testID="composer-variant-picker"
          style={[
            styles.mobileSheet,
            {
              maxHeight: Math.max(220, Math.round(((windowHeight || 844) - safe.paddingTop) * 0.75)),
              paddingBottom: 16 + Math.max(0, safeBottom, safe.paddingBottom),
            },
          ]}
          {...(Platform.OS === 'web' ? {
            role: 'dialog',
            'aria-modal': true,
            'aria-label': t('chat.variantPicker.title'),
            dataSet: { reducedMotion: reducedMotion ? '1' : '0' },
          } as object : {})}
        >
          {content}
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = (colors = appColors) => ({
  desktopModalRoot: {
    flex: 1,
    position: 'relative' as const,
  },
  desktopPopover: {
    position: 'absolute' as const,
    width: DESKTOP_WIDTH,
    borderRadius: radius.control,
    backgroundColor: colors.floatingBg,
    borderWidth: 1,
    borderColor: colors.floatingBorder === 'transparent' ? colors.border : colors.floatingBorder,
    padding: 8,
    ...elevated('floating'),
  },
  mobileModalRoot: {
    flex: 1,
    justifyContent: 'flex-end' as const,
  },
  mobileBackdrop: {
    position: 'absolute' as const,
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.36)',
  },
  mobileSheet: {
    width: '100%' as const,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    backgroundColor: colors.floatingBg,
    borderTopWidth: 1,
    borderColor: colors.floatingBorder === 'transparent' ? colors.border : colors.floatingBorder,
    paddingHorizontal: 16,
    paddingTop: 16,
    ...elevated('floating'),
  },
  header: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    minHeight: 44,
    marginBottom: 4,
    paddingLeft: 4,
  },
  title: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600' as const,
    color: colors.text,
  },
  closeButton: {
    width: 44,
    height: 44,
    borderRadius: radius.item,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  listDesktop: {
    maxHeight: 320,
  },
  optionRowMobile: {
    minHeight: 48,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.item,
    borderWidth: 2,
    borderColor: 'transparent',
    marginBottom: 2,
  },
  optionRowDesktop: {
    minHeight: 44,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.item,
    borderWidth: 2,
    borderColor: 'transparent',
    marginBottom: 2,
  },
  optionRowSelected: {
    backgroundColor: colors.railActiveBg,
  },
  optionRowHovered: {
    backgroundColor: colors.rowHover,
  },
  optionTextCol: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row' as const,
    alignItems: 'baseline' as const,
    gap: 8,
    paddingRight: 8,
  },
  optionPrimary: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '500' as const,
    color: colors.text,
    flexShrink: 0,
  },
  optionSecondary: {
    fontSize: 13,
    lineHeight: 18,
    color: colors.textSecondary,
    flexShrink: 1,
  },
  statusBanner: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 6,
    borderRadius: radius.item,
    backgroundColor: colors.subtleFill,
  },
  statusBannerText: {
    fontSize: 13,
    lineHeight: 18,
    color: colors.textSecondary,
  },
  loadingRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 8,
  },
  readOnlyBox: {
    paddingHorizontal: 8,
    paddingVertical: 8,
    gap: 8,
  },
  readOnlyCurrentRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 8,
  },
  readOnlyTag: {
    fontSize: 12,
    lineHeight: 16,
    color: colors.textSecondary,
    backgroundColor: colors.subtleFill,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  hintText: {
    fontSize: 13,
    lineHeight: 18,
    color: colors.textSecondary,
  },
  inlineActionBtn: {
    minHeight: 44,
    paddingHorizontal: 10,
    borderRadius: radius.item,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  reloadButton: {
    alignSelf: 'flex-start' as const,
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: radius.control,
    backgroundColor: colors.subtleFill,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  inlineActionText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600' as const,
  },
});
