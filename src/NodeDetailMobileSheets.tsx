/**
 * #6186 — 手机端「节点信息 / 节点详情」底部 Sheet 组件：
 *  1) NodeSectionPickerSheet：替代窄屏（<640）横排截断 Tab，按语义分组展示全部分区全称，
 *     顶角 20、安全区内最高 85%、固定标题与 44×44 关闭键、内容纵滚、危险操作独立末组；
 *  2) NodeDetailMoreSheet：收纳头部右侧单一 44×44「…」按钮下的复制别名、复制节点诊断与发消息。
 *
 * 无障碍与门禁：
 *  - 使用 useModalSafePadding('fullScreen') 满足 safe-area-rule；
 *  - 真实 onRequestClose 满足 chat-overlay-back；
 *  - Web 端循环 Tab/Shift+Tab 锁焦（backdrop tabIndex=-1）、Esc 捕获吞配对 keyup 防止穿透底层弹窗并可靠回焦触发器；
 *  - 全部态采用不透明实底配色（resolveNodeDetailSurfaceColors），零整层降 opacity。
 */
import { Fragment, useEffect, useRef, useState } from 'react';
import {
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
import { useModalSafePadding } from './safe-area-runtime';
import { colors, onThemeChange, radius, spacing, themeMode, type as typeScale, weight } from './theme';
import { pickAccessibleColor } from './codex-quota-model';
import {
  groupNodeSections,
  resolveNodeDetailSurfaceColors,
  type NodeSection,
  type NodeSectionKey,
} from './node-page-model';

const WEB_PRESSABLE_RESET = Platform.OS === 'web'
  ? ({ outlineStyle: 'none', WebkitTapHighlightColor: 'transparent' } as any)
  : null;

function isKeyboardFocusEvent(e: any): boolean {
  if (Platform.OS !== 'web') return true;
  const el = e?.currentTarget ?? e?.target ?? e?.nativeEvent?.target;
  return typeof el?.matches === 'function' ? el.matches(':focus-visible') : true;
}

/** 共用 Web 弹窗焦点锁 + Esc 吞配对 keyup + 关闭回焦触发器。 */
function useSheetFocusTrap(opts: {
  open: boolean;
  rootRef: React.RefObject<any>;
  fallbackTestId: string;
  returnFocusSelector: string;
  onClose: () => void;
}) {
  const onCloseRef = useRef(opts.onClose);
  onCloseRef.current = opts.onClose;
  const returnSelRef = useRef(opts.returnFocusSelector);
  if (opts.open) returnSelRef.current = opts.returnFocusSelector;
  const prevFocusRef = useRef<any>(null);

  useEffect(() => {
    if (!opts.open || Platform.OS !== 'web') return;
    const doc = (globalThis as any).document;
    if (!doc) return;
    const activeAtOpen = doc.activeElement;
    prevFocusRef.current = activeAtOpen && activeAtOpen !== doc.body && activeAtOpen !== doc.documentElement
      ? activeAtOpen
      : null;

    const resolveRoot = (): any => {
      const node = opts.rootRef.current;
      if (node && typeof node.querySelectorAll === 'function') return node;
      return doc.querySelector(`[data-testid="${opts.fallbackTestId}"]`);
    };

    const focusTimer = setTimeout(() => {
      const root = resolveRoot();
      if (root && typeof root.querySelector === 'function') {
        const first = root.querySelector('button:not([disabled]), [role="button"]:not([aria-disabled="true"]), [tabindex]:not([tabindex="-1"])');
        if (first && typeof first.focus === 'function') {
          try { first.focus(); } catch {}
        }
      }
    }, 20);

    let keyupCleanup: (() => void) | null = null;
    const armEscapeKeyupSwallow = () => {
      keyupCleanup?.();
      const swallow = (ev: KeyboardEvent) => {
        if (ev.key !== 'Escape') return;
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation?.();
        cleanup();
      };
      const timer = setTimeout(() => cleanup(), 400);
      const cleanup = () => {
        clearTimeout(timer);
        doc.removeEventListener('keyup', swallow, true);
        if (keyupCleanup === cleanup) keyupCleanup = null;
      };
      keyupCleanup = cleanup;
      doc.addEventListener('keyup', swallow, true);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation?.();
        armEscapeKeyupSwallow();
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab') {
        const root = resolveRoot();
        if (!root || typeof root.querySelectorAll !== 'function') return;
        const focusables = Array.from(
          root.querySelectorAll('button:not([disabled]), [role="button"]:not([aria-disabled="true"]), a[href], [tabindex]:not([tabindex="-1"])'),
        ).filter((el: any) => el && typeof el.focus === 'function' && el.offsetParent !== null) as HTMLElement[];
        if (focusables.length === 0) return;
        e.preventDefault();
        const active = doc.activeElement as HTMLElement | null;
        const idx = active ? focusables.indexOf(active) : -1;
        const nextIdx = e.shiftKey
          ? (idx <= 0 ? focusables.length - 1 : idx - 1)
          : (idx < 0 || idx >= focusables.length - 1 ? 0 : idx + 1);
        focusables[nextIdx].focus();
      }
    };

    doc.addEventListener('keydown', onKeyDown, true);
    return () => {
      clearTimeout(focusTimer);
      doc.removeEventListener('keydown', onKeyDown, true);
      const prev = prevFocusRef.current;
      const sel = returnSelRef.current;
      const restore = () => {
        const tryFocus = (el: any): boolean => {
          if (!el || typeof el.focus !== 'function' || !doc.contains(el)) return false;
          try {
            el.focus();
            return doc.activeElement === el;
          } catch {
            return false;
          }
        };
        if (sel && tryFocus(doc.querySelector(sel))) return;
        tryFocus(prev);
      };
      queueMicrotask(restore);
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(restore);
    };
  }, [opts.open, opts.fallbackTestId, opts.rootRef]);
}

export function NodeSectionPickerSheet({
  open,
  visibleSections,
  sectionLabel,
  activeSection,
  onSelect,
  onClose,
}: {
  open: boolean;
  visibleSections: readonly NodeSectionKey[];
  sectionLabel: (item: NodeSection) => string;
  activeSection: NodeSectionKey;
  onSelect: (section: NodeSectionKey) => void;
  onClose: () => void;
}) {
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);
  const { height: windowHeight } = useWindowDimensions();
  const safe = useModalSafePadding('fullScreen');
  const rootRef = useRef<any>(null);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);

  useSheetFocusTrap({
    open,
    rootRef,
    fallbackTestId: 'node-section-sheet',
    returnFocusSelector: '[data-testid="node-section-picker-trigger"]',
    onClose,
  });

  if (!open) return null;

  const groups = groupNodeSections(visibleSections);
  const currentMode = themeMode();
  const availH = Math.max(240, windowHeight - safe.paddingTop - safe.paddingBottom);
  const maxSheetHeight = Math.floor(availH * 0.85);
  const bottomPad = Math.max(safe.paddingBottom, spacing.lg);
  const focusRingColor = pickAccessibleColor(colors.accent, colors.card, 3, colors.text);
  const focusStyle = (key: string) => (
    focusedKey === key && Platform.OS === 'web'
      ? ({ boxShadow: `inset 0 0 0 2px ${focusRingColor}` } as any)
      : null
  );
  const dialogA11yProps = Platform.OS === 'web'
    ? ({ role: 'dialog', 'aria-modal': true, 'aria-label': '全部分区', dataSet: { presentation: 'sheet' } } as any)
    : {};

  return (
    <Modal visible={open} transparent statusBarTranslucent animationType="fade" onRequestClose={onClose}>
      <View style={[sheetStyles.backdrop, { paddingTop: safe.paddingTop }]}>
        <Pressable
          testID="node-section-sheet-backdrop"
          accessible={false}
          focusable={false}
          {...(Platform.OS === 'web' ? ({ tabIndex: -1 } as any) : {})}
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <View
          ref={rootRef}
          testID="node-section-sheet"
          {...dialogA11yProps}
          style={[
            sheetStyles.surface,
            {
              maxHeight: maxSheetHeight,
              backgroundColor: colors.card,
              borderColor: colors.border,
              paddingBottom: bottomPad,
            },
          ]}
        >
          <View style={sheetStyles.grabberWrap} accessible={false}>
            <View style={[sheetStyles.grabber, { backgroundColor: colors.border }]} />
          </View>
          <View style={[sheetStyles.headerRow, { borderBottomColor: colors.border }]}>
            <Text testID="node-section-sheet-title" style={[sheetStyles.title, { color: colors.text }]}>
              全部分区
            </Text>
            <Pressable
              testID="node-section-sheet-close"
              accessibilityRole="button"
              accessibilityLabel="关闭分区菜单"
              onPress={onClose}
              onFocus={(e: any) => isKeyboardFocusEvent(e) && setFocusedKey('close')}
              onBlur={() => setFocusedKey(null)}
              style={({ pressed, hovered }: any) => {
                const c = resolveNodeDetailSurfaceColors(colors, currentMode, {
                  kind: 'iconOnCard',
                  state: pressed ? 'pressed' : hovered ? 'hovered' : 'default',
                });
                return [
                  sheetStyles.closeHit,
                  WEB_PRESSABLE_RESET,
                  { backgroundColor: c.bg },
                  focusStyle('close'),
                ];
              }}
            >
              {({ pressed, hovered }: any) => {
                const c = resolveNodeDetailSurfaceColors(colors, currentMode, {
                  kind: 'iconOnCard',
                  state: pressed ? 'pressed' : hovered ? 'hovered' : 'default',
                });
                return <Ionicons name="close" size={20} color={c.fg} />;
              }}
            </Pressable>
          </View>

          <ScrollView
            testID="node-section-sheet-list"
            style={sheetStyles.scroll}
            contentContainerStyle={sheetStyles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            {groups.map((rows, gi) => (
              <Fragment key={rows[0].key}>
                {gi > 0 ? (
                  <View
                    testID={`node-section-sheet-divider-${gi}`}
                    style={[sheetStyles.groupDivider, { backgroundColor: colors.border }]}
                  />
                ) : null}
                <View testID={`node-section-sheet-group-${gi}`} style={sheetStyles.groupBlock}>
                  {rows.map(item => {
                    const label = sectionLabel(item);
                    const isActive = item.key === activeSection;
                    const isDanger = item.key === 'danger';
                    const fk = `sec:${item.key}`;
                    return (
                      <Pressable
                        key={item.key}
                        testID={`node-section-option-${item.key}`}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isActive }}
                        accessibilityLabel={isActive ? `${label}，当前分区` : label}
                        onPress={() => {
                          onClose();
                          if (item.key !== activeSection) onSelect(item.key);
                        }}
                        onFocus={(e: any) => isKeyboardFocusEvent(e) && setFocusedKey(fk)}
                        onBlur={() => setFocusedKey(null)}
                        style={({ pressed, hovered }: any) => {
                          const c = resolveNodeDetailSurfaceColors(colors, currentMode, {
                            kind: isDanger ? 'dangerRow' : 'cardRow',
                            state: pressed ? 'pressed' : hovered ? 'hovered' : 'default',
                          });
                          return [
                            sheetStyles.optionRow,
                            WEB_PRESSABLE_RESET,
                            { backgroundColor: c.bg },
                            focusStyle(fk),
                          ];
                        }}
                      >
                        {({ pressed, hovered }: any) => {
                          const c = resolveNodeDetailSurfaceColors(colors, currentMode, {
                            kind: isDanger ? 'dangerRow' : 'cardRow',
                            state: pressed ? 'pressed' : hovered ? 'hovered' : 'default',
                          });
                          const iconCol = isDanger
                            ? c.fg
                            : isActive
                              ? pickAccessibleColor(colors.accent, c.bg, 3, colors.text)
                              : pickAccessibleColor(colors.textSecondary, c.bg, 3, colors.text);
                          const checkCol = pickAccessibleColor(colors.accent, c.bg, 3, colors.text);
                          return (
                            <>
                              <Ionicons name={item.icon as any} size={18} color={iconCol} />
                              <Text
                                style={[
                                  sheetStyles.optionLabel,
                                  { color: c.fg, fontWeight: isActive ? weight.strong : weight.regular },
                                ]}
                                numberOfLines={1}
                              >
                                {label}
                              </Text>
                              {isActive ? (
                                <Ionicons
                                  name="checkmark"
                                  size={18}
                                  color={isDanger ? c.fg : checkCol}
                                  testID={`node-section-check-${item.key}`}
                                />
                              ) : null}
                            </>
                          );
                        }}
                      </Pressable>
                    );
                  })}
                </View>
              </Fragment>
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

export function NodeDetailMoreSheet({
  open,
  canOpenChat,
  openChatLabel,
  onCopyAlias,
  onCopyDiagnostics,
  onOpenChat,
  onClose,
}: {
  open: boolean;
  canOpenChat: boolean;
  openChatLabel: string;
  onCopyAlias: () => void;
  onCopyDiagnostics: () => void;
  onOpenChat?: () => void;
  onClose: () => void;
}) {
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);
  const safe = useModalSafePadding('fullScreen');
  const rootRef = useRef<any>(null);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);

  useSheetFocusTrap({
    open,
    rootRef,
    fallbackTestId: 'node-more-sheet',
    returnFocusSelector: '[data-testid="node-header-more"]',
    onClose,
  });

  if (!open) return null;

  const currentMode = themeMode();
  const bottomPad = Math.max(safe.paddingBottom, spacing.lg);
  const focusRingColor = pickAccessibleColor(colors.accent, colors.card, 3, colors.text);
  const focusStyle = (key: string) => (
    focusedKey === key && Platform.OS === 'web'
      ? ({ boxShadow: `inset 0 0 0 2px ${focusRingColor}` } as any)
      : null
  );
  const dialogA11yProps = Platform.OS === 'web'
    ? ({ role: 'dialog', 'aria-modal': true, 'aria-label': '更多操作', dataSet: { presentation: 'sheet' } } as any)
    : {};

  const actions: Array<{
    key: string;
    testID: string;
    label: string;
    icon: string;
    onPress: () => void;
  }> = [
    {
      key: 'alias',
      testID: 'node-detail-copy-alias',
      label: '复制别名',
      icon: 'copy-outline',
      onPress: () => { onClose(); onCopyAlias(); },
    },
    {
      key: 'diag',
      testID: 'node-detail-copy-diagnostics',
      label: '复制节点诊断',
      icon: 'information-circle-outline',
      onPress: () => { onClose(); onCopyDiagnostics(); },
    },
    ...(canOpenChat && onOpenChat
      ? [{
          key: 'chat',
          testID: 'node-detail-open-chat',
          label: openChatLabel,
          icon: 'chatbubble-ellipses-outline',
          onPress: () => { onClose(); onOpenChat(); },
        }]
      : []),
  ];

  return (
    <Modal visible={open} transparent statusBarTranslucent animationType="fade" onRequestClose={onClose}>
      <View style={[sheetStyles.backdrop, { paddingTop: safe.paddingTop }]}>
        <Pressable
          testID="node-more-sheet-backdrop"
          accessible={false}
          focusable={false}
          {...(Platform.OS === 'web' ? ({ tabIndex: -1 } as any) : {})}
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <View
          ref={rootRef}
          testID="node-more-sheet"
          {...dialogA11yProps}
          style={[
            sheetStyles.surface,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              paddingBottom: bottomPad,
            },
          ]}
        >
          <View style={sheetStyles.grabberWrap} accessible={false}>
            <View style={[sheetStyles.grabber, { backgroundColor: colors.border }]} />
          </View>
          <View style={[sheetStyles.headerRow, { borderBottomColor: colors.border }]}>
            <Text style={[sheetStyles.title, { color: colors.text }]}>更多操作</Text>
            <Pressable
              testID="node-more-sheet-close"
              accessibilityRole="button"
              accessibilityLabel="关闭更多操作"
              onPress={onClose}
              onFocus={(e: any) => isKeyboardFocusEvent(e) && setFocusedKey('close')}
              onBlur={() => setFocusedKey(null)}
              style={({ pressed, hovered }: any) => {
                const c = resolveNodeDetailSurfaceColors(colors, currentMode, {
                  kind: 'iconOnCard',
                  state: pressed ? 'pressed' : hovered ? 'hovered' : 'default',
                });
                return [
                  sheetStyles.closeHit,
                  WEB_PRESSABLE_RESET,
                  { backgroundColor: c.bg },
                  focusStyle('close'),
                ];
              }}
            >
              {({ pressed, hovered }: any) => {
                const c = resolveNodeDetailSurfaceColors(colors, currentMode, {
                  kind: 'iconOnCard',
                  state: pressed ? 'pressed' : hovered ? 'hovered' : 'default',
                });
                return <Ionicons name="close" size={20} color={c.fg} />;
              }}
            </Pressable>
          </View>
          <View style={sheetStyles.actionList}>
            {actions.map((act, idx) => (
              <Fragment key={act.key}>
                {idx > 0 ? <View style={[sheetStyles.rowHairline, { backgroundColor: colors.border }]} /> : null}
                <Pressable
                  testID={act.testID}
                  accessibilityRole="button"
                  accessibilityLabel={act.label}
                  onPress={act.onPress}
                  onFocus={(e: any) => isKeyboardFocusEvent(e) && setFocusedKey(act.key)}
                  onBlur={() => setFocusedKey(null)}
                  style={({ pressed, hovered }: any) => {
                    const c = resolveNodeDetailSurfaceColors(colors, currentMode, {
                      kind: 'cardRow',
                      state: pressed ? 'pressed' : hovered ? 'hovered' : 'default',
                    });
                    return [
                      sheetStyles.optionRow,
                      WEB_PRESSABLE_RESET,
                      { backgroundColor: c.bg },
                      focusStyle(act.key),
                    ];
                  }}
                >
                  {({ pressed, hovered }: any) => {
                    const c = resolveNodeDetailSurfaceColors(colors, currentMode, {
                      kind: 'cardRow',
                      state: pressed ? 'pressed' : hovered ? 'hovered' : 'default',
                    });
                    const iconCol = pickAccessibleColor(colors.textSecondary, c.bg, 3, colors.text);
                    return (
                      <>
                        <Ionicons name={act.icon as any} size={18} color={iconCol} />
                        <Text style={[sheetStyles.optionLabel, { color: c.fg }]}>{act.label}</Text>
                      </>
                    );
                  }}
                </Pressable>
              </Fragment>
            ))}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const makeSheetStyles = () => StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'flex-end',
  },
  surface: {
    width: '100%',
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    borderTopWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  grabberWrap: {
    alignItems: 'center',
    paddingTop: spacing.sm,
    paddingBottom: 2,
  },
  grabber: {
    width: 36,
    height: 4,
    borderRadius: radius.pill,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: spacing.lg,
    paddingRight: spacing.xs,
    paddingVertical: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    minHeight: 48,
  },
  title: {
    fontSize: typeScale.title,
    fontWeight: weight.strong,
  },
  closeHit: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  scrollContent: {
    paddingVertical: spacing.xs,
  },
  groupBlock: {
    paddingHorizontal: spacing.sm,
  },
  groupDivider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: spacing.lg,
    marginVertical: spacing.xs,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 48,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.item,
  },
  optionLabel: {
    flex: 1,
    minWidth: 0,
    fontSize: 15,
    lineHeight: 20,
  },
  actionList: {
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.xs,
  },
  rowHairline: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: spacing.md,
  },
});
let sheetStyles = makeSheetStyles();
onThemeChange(() => { sheetStyles = makeSheetStyles(); });
