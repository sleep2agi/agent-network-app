// 居中弹窗的唯一骨架 —— 标题栏 · 可滚动的正文 · 钉住的底部按钮行(2026-09-30 Vincent「新建用户的确认键呢」:
// 26 个网络的选项把「创建」挤到了屏幕外,弹窗又不能滚)。
//
// 规则(全 app 的弹窗都照这个,modal-footer-rule.test.ts 守着):
//   1. 卡片的高度有界:maxHeight = 背景减掉安全区 / 边距后的 100%;
//   2. 会变长的内容在一个**能收缩**的 ScrollView 里(flexGrow:0 + flexShrink:1,且是卡片的直接子节点);
//   3. 按钮行是卡片里 ScrollView 后面的兄弟节点 —— 内容再长,按钮也在卡片底上,永远可见;
//   4. 有输入框的弹窗包一层 ModalKeyboardAvoider,键盘弹起时整张卡片跟着收。
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors, onThemeChange, radius, spacing } from './theme';
import { useChatTheme } from './chat-theme';
import { uiScale } from './ui-scale';
import { elevated } from './elevation';
import { useModalSafePadding } from './safe-area-runtime';
import { withBasePadding } from './modal-safe-area';
import ModalKeyboardAvoider from './ModalKeyboardAvoider';

export const DIALOG_MAX_WIDTH = 460;
/** 遮罩画在 ModalKeyboardAvoider 上(铺满窗口),backdrop 只管居中。 */
const SCRIM = 'rgba(0,0,0,0.55)';

const WEB_FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[role="button"]:not([aria-disabled="true"])',
  '[tabindex]:not([tabindex="-1"]):not([aria-disabled="true"])',
].join(', ');

function middleTruncateForWidth(text: string, widthPx: number, fontSize = 13): string {
  if (!text || widthPx <= 0) return text;
  // Estimate visual width (CJK ~ 1em, ASCII ~ 0.58em) so short names are never touched
  // while long node names truncate in the middle on Web (native uses ellipsizeMode="middle").
  const charUnits = (ch: string) => (/[\u2e80-\u9fff\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef]/.test(ch) ? 1.02 : 0.6);
  const chars = Array.from(text);
  const totalPx = chars.reduce((sum, ch) => sum + charUnits(ch) * fontSize, 0);
  if (totalPx <= widthPx) return text;
  const budget = Math.max(fontSize * 3, widthPx - fontSize * 0.9);
  const half = budget / 2;
  let head = '';
  let headPx = 0;
  for (let i = 0; i < chars.length; i++) {
    const w = charUnits(chars[i]) * fontSize;
    if (headPx + w > half && head.length >= 2) break;
    head += chars[i];
    headPx += w;
  }
  let tail = '';
  let tailPx = 0;
  for (let i = chars.length - 1; i >= head.length; i--) {
    const w = charUnits(chars[i]) * fontSize;
    if (tailPx + w > half && tail.length >= 2) break;
    tail = chars[i] + tail;
    tailPx += w;
  }
  if (!tail || head.length + tail.length >= chars.length) return text;
  return `${head}…${tail}`;
}

/** 正文里的控件展开(比如下拉清单)后,让骨架把正文滚到底,展开的部分整段露出来。scroll={false} 时是空操作。 */
const RevealContext = createContext<() => void>(() => {});
export const useDialogReveal = () => useContext(RevealContext);

export default function DialogFrame({
  title,
  heading,
  bottomSheet = false,
  subtitle,
  subtitleLayout = 'inline',
  titleLines = 1,
  closeLabel,
  onClose,
  footer,
  children,
  scroll = true,
  maxWidth = DIALOG_MAX_WIDTH,
  height,
  sectioned = false,
  compact = false,
  cardPadding,
  trapFocus = false,
  palette,
  testID,
}: {
  title: string;
  /** Optional identity and status in the fixed heading. The frame still owns close and focus. */
  heading?: ReactNode;
  bottomSheet?: boolean;
  /** 标题后面的小灰字(成员弹窗:用户名)或换行次级标题(stacked 模式:节点名)。 */
  subtitle?: string;
  /** 局部可选：inline（默认全局行为）或 stacked（标题 17/22 与次行 13/18 分行，长名中截）。 */
  subtitleLayout?: 'inline' | 'stacked';
  /** A short confirmation may wrap on small screens without a subtitle. */
  titleLines?: 1 | 2;
  closeLabel: string;
  onClose: () => void;
  /** 钉在卡片底部的按钮行(取消 / 确认)。 */
  footer?: ReactNode;
  children: ReactNode;
  /**
   * 正文要不要由骨架来滚。正文自己有一个会长的列表(ScrollView / FlatList)时传 false:
   * 正文变成一个能收缩的 View,列表自己滚,别在 ScrollView 里再套一个同向的 ScrollView。
   */
  scroll?: boolean;
  maxWidth?: number;
  /** 想要的卡片高度(仍受窗口约束):正文里的列表要撑满剩下的高度时给(成员弹窗)。不给 = 按内容高。 */
  height?: number;
  /**
   * 分区样式:标题栏 / 底部按钮行贴边、各带一条分隔线,正文不留卡片内边距(双栏弹窗自己排栏)。
   * 骨架(有界卡片 · 能收缩的正文 · 正文后面的按钮行)不变。
   */
  sectioned?: boolean;
  /** 局部可选：紧凑短对话框模式（实底 floatingBg、安全区内最高 75%、44×44 关闭热区、按内容收高）。 */
  compact?: boolean;
  /** 局部可选：覆盖卡片内边距（如 390 手机 16 / 1280 桌面 20），不影响其他弹窗默认。 */
  cardPadding?: number;
  /** 局部可选：Web 端启用焦点圈禁（Tab 不逃出弹窗）、Esc 关闭并回焦触发入口。 */
  trapFocus?: boolean;
  /** Keep dialogs inside a themed workspace consistent with their parent. */
  palette?: FramePalette;
  testID: string;
}) {
  const chat = useChatTheme();
  const surface = palette ?? (chat.colors !== colors ? chat.colors : undefined);
  const customStyles = useMemo(() => surface && makeStyles(surface), [surface]);
  const styles = customStyles ?? defaultStyles;
  const safe = useModalSafePadding('fullScreen');
  const scrollRef = useRef<ScrollView>(null);
  const cardRef = useRef<View>(null);
  const closeBtnRef = useRef<View>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [closeFocused, setCloseFocused] = useState(false);
  const [subtitleWidth, setSubtitleWidth] = useState(0);

  // Web keyboard focus trap, Escape close, and focus restoration back to trigger on unmount.
  useEffect(() => {
    if (Platform.OS !== 'web' || !trapFocus || typeof document === 'undefined') return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const getCardNode = () => (cardRef.current as unknown as HTMLElement | null);
    const getFocusables = (root: HTMLElement): HTMLElement[] =>
      Array.from(root.querySelectorAll<HTMLElement>(WEB_FOCUSABLE_SELECTOR)).filter(el => {
        if (el.getAttribute('aria-disabled') === 'true' || (el as HTMLButtonElement).disabled) return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });

    const rafId = typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(() => {
          const card = getCardNode();
          if (!card || card.contains(document.activeElement)) return;
          card.focus({ preventScroll: true });
        })
      : 0;

    const handleKeyDown = (event: KeyboardEvent) => {
      const card = getCardNode();
      if (!card) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key === 'Tab') {
        const items = getFocusables(card);
        if (items.length === 0) {
          event.preventDefault();
          card.focus();
          return;
        }
        const active = document.activeElement as HTMLElement | null;
        const idx = active ? items.indexOf(active) : -1;
        if (event.shiftKey) {
          if (idx <= 0) {
            event.preventDefault();
            items[items.length - 1].focus();
          }
        } else if (idx === -1 || idx >= items.length - 1) {
          event.preventDefault();
          items[0].focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
      document.removeEventListener('keydown', handleKeyDown, true);
      if (previousFocus && previousFocus.isConnected) {
        setTimeout(() => {
          if (previousFocus.isConnected) previousFocus.focus();
        }, 0);
      }
    };
  }, [trapFocus]);

  // Explicit focus ring listeners on Web for the 44x44 close button so focus ring >= 3:1 in all themes.
  useEffect(() => {
    if (Platform.OS !== 'web' || !(compact || trapFocus)) return;
    const node = closeBtnRef.current as unknown as HTMLElement | null;
    if (!node || typeof node.addEventListener !== 'function') return;
    const onFocus = () => setCloseFocused(true);
    const onBlur = () => setCloseFocused(false);
    node.addEventListener('focus', onFocus);
    node.addEventListener('blur', onBlur);
    return () => {
      node.removeEventListener('focus', onFocus);
      node.removeEventListener('blur', onBlur);
    };
  }, [compact, trapFocus]);

  // 等展开的内容排完版再滚(下一帧)。
  const reveal = () => { setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50); };
  const stackedHeader = subtitleLayout === 'stacked';
  const renderedSubtitle = stackedHeader && subtitle && Platform.OS === 'web'
    ? middleTruncateForWidth(subtitle, subtitleWidth, 13 * uiScale().fontMultiplier)
    : subtitle;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <ModalKeyboardAvoider scrim={SCRIM}>
        <View style={[styles.backdrop, bottomSheet ? { ...safe, paddingBottom: 0, justifyContent: 'flex-end' } : withBasePadding(safe, spacing.lg)]}
          testID={`${testID}-backdrop`}>
          {bottomSheet ? (
            <Pressable accessible={false} focusable={false} style={StyleSheet.absoluteFill} onPress={onClose}
              testID={`${testID}-scrim`} />
          ) : null}
          <View
            ref={cardRef}
            style={[
              styles.card,
              { maxWidth },
              compact && styles.cardCompact,
              cardPadding !== undefined && !sectioned
                ? { padding: cardPadding, paddingBottom: cardPadding >= 20 ? cardPadding - 1 : cardPadding }
                : null,
              sectioned && styles.cardSectioned,
              bottomSheet
                ? { maxHeight: '90%', borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet,
                    paddingBottom: safe.paddingBottom + spacing.sm }
                : { borderRadius: radius.surface },
              height ? { height: '100%', maxHeight: height } : null,
              Platform.OS === 'web' && (compact || trapFocus) ? ({ outlineStyle: 'none' } as object) : null,
            ]}
            accessibilityViewIsModal
            {...(Platform.OS === 'web' && (compact || trapFocus)
              ? ({ role: 'dialog', 'aria-modal': true, ...(heading ? { 'aria-label': title } : {}), tabIndex: -1 } as object)
              : null)}
            testID={testID}
          >
            <View style={[styles.header, stackedHeader && styles.headerStacked, sectioned && styles.headerSectioned]}>
              {heading ?? (stackedHeader ? (
                <View style={styles.titleStack}>
                  <Text style={styles.titleStacked} numberOfLines={2} testID={`${testID}-title`}>
                    {title}
                  </Text>
                  {subtitle ? (
                    <Text
                      style={styles.subtitleStacked}
                      numberOfLines={1}
                      ellipsizeMode="middle"
                      accessibilityLabel={subtitle}
                      onLayout={e => setSubtitleWidth(e.nativeEvent.layout.width)}
                      testID={`${testID}-subtitle`}
                    >
                      {renderedSubtitle}
                    </Text>
                  ) : null}
                </View>
              ) : (
                <Text style={styles.title} numberOfLines={titleLines} testID={`${testID}-title`}>
                  {title}
                  {subtitle ? <Text style={styles.subtitle}>{`  ${subtitle}`}</Text> : null}
                </Text>
              ))}
              <Pressable
                ref={closeBtnRef}
                accessibilityRole="button"
                accessibilityLabel={closeLabel}
                onPress={onClose}
                hitSlop={compact || stackedHeader ? undefined : 8}
                style={({ pressed }) => [
                  compact || stackedHeader ? styles.closeBtnAccessible : styles.closeBtn,
                  pressed && { opacity: 0.7 },
                  Platform.OS === 'web' && (compact || trapFocus)
                    ? ({
                        outlineStyle: closeFocused ? 'solid' : 'none',
                        outlineWidth: closeFocused ? 2 : 0,
                        outlineColor: surface?.accent ?? colors.accent,
                        outlineOffset: 2,
                      } as object)
                    : null,
                ]}
                testID={`${testID}-close`}
              >
                <Ionicons name="close" size={18} color={surface?.textSecondary ?? colors.textSecondary} />
              </Pressable>
            </View>
            {scroll ? (
              <RevealContext.Provider value={reveal}>
                <ScrollView
                  ref={scrollRef}
                  style={styles.body}
                  contentContainerStyle={[styles.bodyContent, compact && styles.bodyContentCompact]}
                  keyboardShouldPersistTaps="handled"
                  testID={`${testID}-body`}
                >
                  {children}
                </ScrollView>
              </RevealContext.Provider>
            ) : (
              <View style={[styles.body, styles.bodyContent, sectioned && styles.bodySectioned]} testID={`${testID}-body`}>{children}</View>
            )}
            {footer ? <View style={[styles.footer, compact && styles.footerCompact, sectioned && styles.footerSectioned]} testID={`${testID}-footer`}>{footer}</View> : null}
          </View>
        </View>
      </ModalKeyboardAvoider>
    </Modal>
  );
}

type FramePalette = Pick<typeof colors, 'card' | 'floatingBg' | 'text' | 'textMuted' | 'textSecondary' | 'accent' | 'border'>;

const makeStyles = (colors: FramePalette) => StyleSheet.create({
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: { width: '100%', maxHeight: '100%', flexShrink: 1, backgroundColor: colors.card, padding: spacing.lg, gap: spacing.md, ...elevated('floating') },
  cardCompact: { backgroundColor: colors.floatingBg, maxHeight: '75%', gap: spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  headerStacked: { alignItems: 'flex-start', gap: spacing.sm },
  titleStack: { flex: 1, minWidth: 0, gap: spacing.xs },
  title: { flex: 1, color: colors.text, fontSize: 17, fontWeight: '600' },
  titleStacked: { color: colors.text, fontSize: 17, lineHeight: 22, fontWeight: '600' },
  subtitle: { color: colors.textMuted, fontSize: 12, fontWeight: '400' },
  subtitleStacked: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, fontWeight: '400' },
  cardSectioned: { padding: 0, gap: 0, overflow: 'hidden' },
  headerSectioned: { paddingHorizontal: spacing.lg + spacing.xs, paddingVertical: spacing.lg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  bodySectioned: { gap: 0, flexGrow: 1 },
  footerSectioned: { paddingHorizontal: spacing.lg + spacing.xs, paddingVertical: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  closeBtn: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  closeBtnAccessible: { width: 44, height: 44, marginTop: -2, marginRight: -10, borderRadius: radius.item, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  body: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  bodyContent: { gap: spacing.md },
  bodyContentCompact: { gap: spacing.md },
  footer: { flexShrink: 0 },
  footerCompact: { paddingTop: spacing.xs },
});

let defaultStyles = makeStyles(colors);
onThemeChange(() => { defaultStyles = makeStyles(colors); });
