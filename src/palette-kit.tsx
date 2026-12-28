// 命令面板（palette）的共用外观 —— 与 #4130 模型选择器同一套设计语言：
//   卡片(浮层) · 顶部搜索条 · 分组标题 + 计数 · 行(当前项浅灰底 + ✓) · 空态 / 真实错误 / 确认区。
//
// 只画，不做判断：过滤/分组/当前项/禁用原因都在纯逻辑模块里（node-source-palette.ts / node-source-launcher-model.ts）。
// 尺寸与交互口径（#6151 / #87850）：
//   - 桌面（width >= 560）：居中命令面板，宽约 560，最高可用区 80%，保留 ↑↓ / Enter / Esc。
//   - 手机（width < 560）：底部 Sheet，底边贴安全区，顶角 radius.surface，内边距 16，最高可用区 85%；
//     顶部把手可下拉关闭（仅从把手拖、列表滚动绝不误关），打开时底层不可点/不可聚焦，手机不自动弹键盘，
//     关闭回焦触发入口（由调用方覆盖如「返回直接新建」回焦名称）；减弱动效直接呈现最终位置。
//   - 主题：neutral / warm-glow / mist / sage / dusk 浅深 10 组均用当前 palette：
//     面板 floatingBg、边界 floatingBorder/border、主次文字 text/textSecondary、搜索底 subtleFill、
//     错误框 card（保证 failed 文字对比度 ≥ 4.56:1）、主按钮 accent/onAccent。
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  BackHandler,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import { isHarmonyShell, registerHarmonyBackHandler } from './harmony-bridge';
import { colors as appColors, onThemeChange, radius, spacing } from './theme';
import { useChatTheme } from './chat-theme';
import { ds } from './ui-scale';

export const PALETTE_MAX_WIDTH = 560;
const SHEET_DISMISS_DY = 56;
const SHEET_DISMISS_VY = 0.6;

/** 每次都重新读 colors（主题是原地 mutate 的），兼容 5 套主题 × 浅深色。 */
export const makePaletteStyles = (colors = appColors) => {
  const cardBorder = colors.floatingBorder && colors.floatingBorder !== 'transparent'
    ? colors.floatingBorder
    : colors.border;
  return {
    overlay: {
      // Web focus may scroll the underlying page. Keep the palette attached to
      // the viewport so an error/name input cannot push its header off screen.
      position: (Platform.OS === 'web' ? 'fixed' : 'absolute') as 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      zIndex: 9999,
      elevation: 24,
      alignItems: 'center' as const,
    },
    scrim: { position: 'absolute' as const, top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.35)' },
    centerWrap: { flex: 1, width: '100%' as const, alignItems: 'center' as const, justifyContent: 'center' as const, padding: spacing.lg },
    topWrap: { flex: 1, width: '100%' as const, alignItems: 'center' as const, justifyContent: 'flex-start' as const, paddingHorizontal: spacing.md, paddingTop: 8 },
    // 手机端底部 Sheet（#6151）：贴安全区底部、顶角 radius.surface、内边距 16、最高 85%。
    // 桌面端仍走 centerWrap（居中命令面板），复用方（模型选择器/会话 fork）零变化。
    sheetWrap: { flex: 1, width: '100%' as const, alignItems: 'stretch' as const, justifyContent: 'flex-end' as const },
    sheet: {
      maxWidth: '100%' as const,
      borderTopLeftRadius: radius.surface,
      borderTopRightRadius: radius.surface,
      padding: 16,
    },
    sheetHandleArea: {
      alignSelf: 'stretch' as const,
      alignItems: 'center' as const,
      justifyContent: 'center' as const,
      minHeight: 28,
      paddingVertical: 6,
      marginTop: -6,
      marginBottom: 4,
    },
    sheetHandle: { alignSelf: 'center' as const, width: 36, height: 4, borderRadius: radius.pill, backgroundColor: colors.textSecondary, opacity: 0.45 },
    card: {
      width: '100%' as const,
      maxWidth: PALETTE_MAX_WIDTH,
      padding: 8,
      borderRadius: radius.surface,
      backgroundColor: colors.floatingBg,
      borderWidth: 1,
      borderColor: cardBorder,
      elevation: 12,
      shadowColor: '#000',
      shadowOpacity: 0.16,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 6 },
    },
    header: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, paddingHorizontal: 6, paddingTop: 2, paddingBottom: 6 },
    headerTitle: { flex: 1, fontSize: ds(14), color: colors.text, fontWeight: '600' as const },
    headerSub: { fontSize: ds(12), color: colors.textSecondary, paddingHorizontal: 6, paddingBottom: 6, lineHeight: 18 },
    searchBar: {
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      gap: 8,
      minHeight: 40,
      paddingHorizontal: 10,
      borderRadius: radius.control,
      backgroundColor: colors.subtleFill,
    },
    searchInput: { flex: 1, fontSize: ds(13), color: colors.text, paddingVertical: 0 },
    searchClearBtn: { minWidth: 32, minHeight: 32, alignItems: 'center' as const, justifyContent: 'center' as const },
    sectionLabel: { fontSize: ds(11), color: colors.textSecondary, paddingHorizontal: 10, paddingTop: 10, paddingBottom: 2, letterSpacing: 0.4 },
    group: { paddingTop: 6 },
    groupHeader: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, paddingHorizontal: 10, paddingVertical: 6 },
    groupName: { fontSize: ds(12), color: colors.textSecondary, flexShrink: 1 },
    groupCount: { fontSize: ds(12), color: colors.textSecondary },
    groupPath: { fontSize: ds(11), color: colors.textSecondary, paddingHorizontal: 10, paddingBottom: 2 },
    row: {
      minHeight: 44,
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      justifyContent: 'space-between' as const,
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: radius.item,
    },
    rowCurrent: { backgroundColor: colors.subtleFill },
    rowDisabled: { opacity: 0.55 },
    rowActive: { borderWidth: 1, borderColor: colors.accent },
    rowMain: { flex: 1, minWidth: 0 },
    rowLabel: { fontSize: ds(14), color: colors.text, flexShrink: 1 },
    rowDetail: { fontSize: ds(11), color: colors.textSecondary, lineHeight: 16 },
    statusRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, padding: 12 },
    statusText: { fontSize: ds(12), color: colors.textSecondary },
    emptyBox: { paddingHorizontal: 12, paddingVertical: 16, gap: 8 },
    emptyTitle: { fontSize: ds(14), fontWeight: '600' as const, color: colors.text, lineHeight: 20 },
    emptyHint: { fontSize: ds(13), color: colors.textSecondary, lineHeight: 19 },
    errorBox: {
      marginTop: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: radius.control,
      backgroundColor: colors.card,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      gap: 6,
    },
    errorText: { fontSize: ds(12), color: colors.failed, lineHeight: 18 },
    errorDetail: { fontSize: ds(11), color: colors.textSecondary, lineHeight: 16 },
    notice: { fontSize: ds(11), color: colors.running, paddingHorizontal: 10, paddingTop: 6 },
    source: { fontSize: ds(11), color: colors.textSecondary, paddingHorizontal: 10, paddingTop: 8, paddingBottom: 2 },
    confirm: {
      marginTop: 6,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      paddingTop: 8,
      paddingHorizontal: 4,
      gap: 6,
    },
    confirmHead: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, paddingHorizontal: 6 },
    confirmMode: { flex: 1, fontSize: ds(11), color: colors.textSecondary },
    confirmSelection: { fontSize: ds(12), color: colors.text, paddingHorizontal: 6 },
    confirmRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8 },
    confirmInput: {
      flex: 1,
      minWidth: 0,
      height: 40,
      borderRadius: radius.control,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.subtleFill,
      color: colors.text,
      paddingHorizontal: 10,
      fontSize: ds(13),
    },
    primaryBtn: {
      minHeight: 44,
      minWidth: 44,
      paddingHorizontal: spacing.lg,
      paddingVertical: 10,
      borderRadius: radius.control,
      alignItems: 'center' as const,
      justifyContent: 'center' as const,
      backgroundColor: colors.accent,
    },
    primaryBtnText: { color: colors.onAccent, fontSize: ds(13), fontWeight: '600' as const },
    secondaryBtn: {
      minHeight: 44,
      minWidth: 44,
      paddingHorizontal: spacing.md + 2,
      paddingVertical: 10,
      borderRadius: radius.control,
      alignItems: 'center' as const,
      justifyContent: 'center' as const,
      backgroundColor: colors.subtleFill,
    },
    secondaryBtnText: { color: colors.text, fontSize: ds(13), fontWeight: '500' as const },
    ghostBtn: { minHeight: 44, minWidth: 44, paddingHorizontal: 10, alignItems: 'center' as const, justifyContent: 'center' as const },
    ghostBtnText: { color: colors.textSecondary, fontSize: ds(12) },
    closeBtn: { minWidth: 44, minHeight: 44, alignItems: 'center' as const, justifyContent: 'center' as const },
    actionsRow: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, alignItems: 'center' as const, gap: 8, paddingTop: 4 },
    chipRow: { flexDirection: 'row' as const, alignItems: 'center' as const, flexWrap: 'wrap' as const, gap: 6, paddingHorizontal: 6 },
    chip: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border },
    chipOn: { borderColor: colors.accent },
    chipText: { fontSize: ds(11), color: colors.text },
    divider: { height: 1, backgroundColor: colors.border, marginTop: 8 },
  };
};

function usePaletteStyles() {
  const [rev, setRev] = useState(0);
  useEffect(() => onThemeChange(() => setRev(n => n + 1)), []);
  const { colors } = useChatTheme();
  return useMemo(() => makePaletteStyles(colors), [rev, colors]);
}

function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(() => {
    if (Platform.OS !== 'web') return false;
    try {
      const mm = (globalThis as { matchMedia?: (q: string) => { matches: boolean } }).matchMedia;
      return !!mm && mm('(prefers-reduced-motion: reduce)').matches;
    } catch { return false; }
  });
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled?.().then(v => { if (alive) setReduce(!!v); }).catch(() => {});
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', v => { if (alive) setReduce(!!v); });
    return () => { alive = false; sub?.remove?.(); };
  }, []);
  return reduce;
}

export type PaletteKey = 'up' | 'down' | 'enter' | 'escape';

/**
 * 浮层骨架：遮罩 + 卡片。
 * - 桌面（>= 560）：居中命令面板，最高可用区 80%。
 * - 手机（< 560）：底部 Sheet，底边贴安全区，最高可用区 85%，顶部把手可下拉关闭（仅从把手拖）。
 * - 打开时拦截背景交互与焦点，关闭后默认回焦原触发入口（skipRestoreFocus 可由调用方改为回焦名称输入框）。
 */
export function PaletteOverlay({
  children,
  onClose,
  onKey,
  testID,
  skipRestoreFocus = false,
}: {
  children: ReactNode;
  onClose: () => void;
  onKey?: (key: PaletteKey) => void;
  testID: string;
  /** 关闭时是否跳过自动回焦原触发元素（例如「返回直接新建」主动聚焦名称输入框时设为 true）。 */
  skipRestoreFocus?: boolean;
}) {
  const styles = usePaletteStyles();
  const { width, height } = useWindowDimensions();
  const insets = useContext(SafeAreaInsetsContext) ?? { bottom: 0 };
  const reduceMotion = useReduceMotion();
  const phone = width < 560;
  const usableHeight = Math.max(240, (height || 800) - insets.bottom);
  const maxCardHeight = Math.round(usableHeight * (phone ? 0.85 : 0.8));

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const skipRestoreRef = useRef(skipRestoreFocus);
  skipRestoreRef.current = skipRestoreFocus;
  const [dragY, setDragY] = useState(0);

  // 仅从顶部把手开始的下拉手势可关闭底部 Sheet；中段列表滚动绝不触发关闭。
  const handlePan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => phone,
    onMoveShouldSetPanResponder: (_, g) => phone && g.dy > 4 && Math.abs(g.dy) > Math.abs(g.dx),
    onPanResponderMove: (_, g) => {
      if (!phone) return;
      const next = Math.max(0, Math.round(g.dy));
      setDragY(reduceMotion ? 0 : next);
    },
    onPanResponderRelease: (_, g) => {
      setDragY(0);
      if (g.dy >= SHEET_DISMISS_DY || (g.vy >= SHEET_DISMISS_VY && g.dy > 20)) {
        onCloseRef.current();
      }
    },
    onPanResponderTerminate: () => setDragY(0),
  }), [phone, reduceMotion]);

  // 系统返回键（Android / HarmonyOS）：关闭浮层而不是退出外层页面。
  useEffect(() => {
    if (Platform.OS === 'android') {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        onCloseRef.current();
        return true;
      });
      return () => sub.remove();
    }
    if (isHarmonyShell()) {
      return registerHarmonyBackHandler(() => {
        onCloseRef.current();
        return true;
      });
    }
    return undefined;
  }, []);

  // Web 焦点隔离 + 关闭回焦：打开时记住触发入口，Tab 焦点限制在卡片内，底层表单不可抢焦。
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const doc = (globalThis as { document?: Document }).document;
    if (!doc) return;
    const prevFocused = doc.activeElement as { focus?: () => void } | null;
    const onTab = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const dialog = doc.querySelector(`[data-testid="${testID}"]`) as HTMLElement | null;
      if (!dialog) return;
      const focusables = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter(el => el.getAttribute('aria-disabled') !== 'true' && el.offsetParent !== null);
      if (focusables.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = doc.activeElement as HTMLElement | null;
      if (!active || !dialog.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    doc.addEventListener('keydown', onTab, true);
    return () => {
      doc.removeEventListener('keydown', onTab, true);
      if (!skipRestoreRef.current && prevFocused && typeof prevFocused.focus === 'function') {
        try { prevFocused.focus(); } catch { /* detached */ }
      }
    };
  }, [testID]);

  // 键盘：只在 web 上挂 document 监听（原生由系统输入法处理）。Escape/↑/↓/Enter 都走同一入口。
  useEffect(() => {
    if (Platform.OS !== 'web' || !onKey) return;
    const doc = (globalThis as { document?: Document }).document;
    if (!doc) return;
    const handler = (event: KeyboardEvent) => {
      const key = event.key;
      // 名字输入框里的 ↑/↓ 是光标移动，不抢；搜索框里 ↑/↓ 走列表。Enter/Escape 两种输入框都照常。
      const target = event.target as { tagName?: string; getAttribute?: (name: string) => string | null } | null;
      const targetTestId = target?.getAttribute?.('data-testid') ?? null;
      const inNameInput = targetTestId === 'source-fork-child-name' || targetTestId === 'project-create-child-name' || targetTestId === 'clone-node-name';
      if (key === 'Escape') { onKey('escape'); return; }
      if (key === 'ArrowDown' && !inNameInput) { event.preventDefault(); onKey('down'); return; }
      if (key === 'ArrowUp' && !inNameInput) { event.preventDefault(); onKey('up'); return; }
      if (key === 'Enter') { onKey('enter'); }
    };
    // capture：不让输入框/外层组件把 Escape、方向键吞掉。
    doc.addEventListener('keydown', handler, true);
    return () => doc.removeEventListener('keydown', handler, true);
  }, [onKey]);

  const webDialogProps = Platform.OS === 'web'
    ? ({ role: 'dialog', 'aria-modal': true } as object)
    : {};

  return (
    <View style={styles.overlay} testID={`${testID}-backdrop`}>
      <Pressable style={styles.scrim} onPress={onClose} accessibilityRole="button" accessibilityLabel="close" testID={`${testID}-scrim`} />
      <View style={phone ? styles.sheetWrap : styles.centerWrap}>
        <View
          {...webDialogProps}
          style={[
            styles.card,
            phone ? [styles.sheet, { paddingBottom: Math.max(16, insets.bottom) }] : null,
            { maxHeight: maxCardHeight },
            phone && dragY > 0 && !reduceMotion ? { transform: [{ translateY: dragY }] } : null,
          ]}
          testID={testID}
          accessibilityViewIsModal
        >
          {phone ? (
            <View
              {...handlePan.panHandlers}
              style={styles.sheetHandleArea}
              testID={`${testID}-handle`}
              accessibilityRole="adjustable"
              accessibilityLabel="下拉关闭"
            >
              <View style={styles.sheetHandle} />
            </View>
          ) : null}
          {children}
        </View>
      </View>
    </View>
  );
}

/** 列表只在浮层内滚；高度按窗口留出搜索条 + 确认区的位置，不撑破输入区。 */
export function PaletteList({ children, testID }: { children: ReactNode; testID: string }) {
  const { height } = useWindowDimensions();
  const listMax = Math.max(140, Math.min(430, Math.round((height || 800) - 380)));
  return (
    <ScrollView
      style={{ maxHeight: listMax, flexGrow: 0, flexShrink: 1, minHeight: 0 }}
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
      showsVerticalScrollIndicator
      testID={testID}
    >
      {children}
    </ScrollView>
  );
}

export function PaletteSearch({ value, onChangeText, placeholder, accessibilityLabel, testID, autoFocus }: {
  value: string;
  onChangeText: (next: string) => void;
  placeholder: string;
  accessibilityLabel: string;
  testID: string;
  autoFocus?: boolean;
}) {
  const styles = usePaletteStyles();
  const { colors } = useChatTheme();
  const { width } = useWindowDimensions();
  // #6151 D：手机端（< 560）不自动弹键盘；桌面保留原有自动聚焦。
  const effectiveAutoFocus = !!autoFocus && width >= 560;
  return (
    <View style={styles.searchBar}>
      <Ionicons name="search-outline" size={16} color={colors.textSecondary} />
      <TextInput
        testID={testID}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.textSecondary}
        accessibilityLabel={accessibilityLabel}
        style={[styles.searchInput, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus={effectiveAutoFocus}
      />
      {value.length > 0 ? (
        <Pressable
          testID={`${testID}-clear`}
          accessibilityRole="button"
          accessibilityLabel="清空搜索"
          onPress={() => onChangeText('')}
          hitSlop={6}
          style={styles.searchClearBtn}
        >
          <Ionicons name="close-circle" size={16} color={colors.textSecondary} />
        </Pressable>
      ) : null}
    </View>
  );
}

export function PaletteSectionLabel({ title, testID }: { title: string; testID?: string }) {
  const styles = usePaletteStyles();
  return <Text style={styles.sectionLabel} numberOfLines={1} testID={testID}>{title}</Text>;
}

export function PaletteGroupHeader({ title, count, path, testID }: { title: string; count: number; path?: string | null; testID: string }) {
  const styles = usePaletteStyles();
  return (
    <>
      <View style={styles.groupHeader}>
        <Text style={styles.groupName} numberOfLines={1} testID={`${testID}-name`}>{title}</Text>
        <Text style={styles.groupCount} testID={`${testID}-count`}>{count}</Text>
      </View>
      {path ? <Text style={styles.groupPath} numberOfLines={1} testID={`${testID}-path`}>{path}</Text> : null}
    </>
  );
}

export function PaletteRow({ testID, label, detail, current, active, disabled, onPress, accessibilityLabel }: {
  testID: string;
  label: string;
  detail?: string | null;
  current: boolean;
  /** 键盘 ↓/↑ 移动到的行：给一个可见轮廓，抬手前就能看出 Enter 会选哪一行。 */
  active?: boolean;
  disabled?: boolean;
  onPress: () => void;
  accessibilityLabel: string;
}) {
  const styles = usePaletteStyles();
  const { colors } = useChatTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: current, disabled: !!disabled }}
      aria-selected={current}
      aria-disabled={!!disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.row, current && styles.rowCurrent, !!active && styles.rowActive, !!disabled && styles.rowDisabled, pressed && !disabled && { opacity: 0.7 }]}
    >
      <View style={styles.rowMain}>
        <Text style={styles.rowLabel} numberOfLines={1}>{label}</Text>
        {detail ? <Text style={styles.rowDetail} numberOfLines={1}>{detail}</Text> : null}
      </View>
      {current ? <Ionicons name="checkmark" size={18} color={colors.textSecondary} testID={`${testID}-check`} /> : null}
    </Pressable>
  );
}

export function PaletteLoading({ text, testID }: { text: string; testID: string }) {
  const { colors } = useChatTheme();
  const styles = usePaletteStyles();
  return (
    <View style={styles.statusRow} testID={testID}>
      <ActivityIndicator size="small" color={colors.textSecondary} />
      <Text style={styles.statusText}>{text}</Text>
    </View>
  );
}

export function PaletteError({ text, testID, detail, textTestID, actions }: {
  text: string;
  testID: string;
  detail?: string | null;
  textTestID?: string;
  actions?: ReactNode;
}) {
  const styles = usePaletteStyles();
  return (
    <View style={styles.errorBox} testID={testID}>
      <Text style={styles.errorText} testID={textTestID}>{text}</Text>
      {detail ? <Text style={styles.errorDetail}>{detail}</Text> : null}
      {actions ? <View style={styles.actionsRow}>{actions}</View> : null}
    </View>
  );
}

export function PaletteEmpty({ title, hint, testID, actions }: {
  title: string;
  hint?: string | null;
  testID: string;
  actions?: ReactNode;
}) {
  const styles = usePaletteStyles();
  return (
    <View style={styles.emptyBox} testID={testID}>
      <Text style={styles.emptyTitle}>{title}</Text>
      {hint ? <Text style={styles.emptyHint}>{hint}</Text> : null}
      {actions ? <View style={styles.actionsRow}>{actions}</View> : null}
    </View>
  );
}
