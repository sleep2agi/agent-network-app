// 小 ⓘ 按钮 + 展开的说明卡。把「分区说明」这类一次读懂就不必常驻的文字收起来,给内容让位。
// 键盘可达:Tab 聚焦后 Enter/Space 展开;展开时 Esc 收起;点遮罩或再按一次也收起。
// #5985: 展开时通过 measureInWindow 获取触发按钮窗口坐标,改由透明 Modal(animationType="none")承载并做视口四边夹紧,
// 避免 1200px 窗口右侧日志抽屉及窄屏横向 ScrollView 中说明卡右侧超出视口或被 overflow 截断。
import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from './ui-text';
import { listenEscapeClose } from './escape-close';
import { useModalSafePadding } from './safe-area-runtime';

import { colors, spacing, radius } from './theme';
import { elevated } from './elevation';

export type InfoTipAnchor = { x: number; y: number; w: number; h: number };
export type InfoTipViewport = { width: number; height: number };
export type InfoTipSafeInsets = {
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
};
export type InfoTipFrame = {
  left: number;
  width: number;
  maxHeight: number;
  placement: 'below' | 'above';
  top?: number;
  bottom?: number;
};

const BUTTON_SIZE = 22;
const MAX_POPOVER_WIDTH = 300;
const MIN_POPOVER_WIDTH = 120;
const VIEWPORT_MARGIN = 12;
const ANCHOR_GAP = 6;
const MIN_BELOW_SPACE = 160;
const MAX_POPOVER_HEIGHT = 360;
const MIN_POPOVER_HEIGHT = 80;

export function clampInfoTipFrame(
  anchor: InfoTipAnchor,
  viewport: InfoTipViewport,
  safe?: InfoTipSafeInsets,
): InfoTipFrame {
  const winWidth = Number.isFinite(viewport.width) && viewport.width > 0 ? viewport.width : 360;
  const winHeight = Number.isFinite(viewport.height) && viewport.height > 0 ? viewport.height : 640;
  const x = Number.isFinite(anchor.x) ? anchor.x : VIEWPORT_MARGIN;
  const y = Number.isFinite(anchor.y) ? anchor.y : 64;
  const btnW = Number.isFinite(anchor.w) && anchor.w > 0 ? anchor.w : BUTTON_SIZE;
  const btnH = Number.isFinite(anchor.h) && anchor.h > 0 ? anchor.h : BUTTON_SIZE;

  const padLeft = Number.isFinite(safe?.paddingLeft) ? Math.max(0, safe!.paddingLeft!) : 0;
  const padRight = Number.isFinite(safe?.paddingRight) ? Math.max(0, safe!.paddingRight!) : 0;
  const padTop = Number.isFinite(safe?.paddingTop) ? Math.max(0, safe!.paddingTop!) : 0;
  const padBottom = Number.isFinite(safe?.paddingBottom) ? Math.max(0, safe!.paddingBottom!) : 0;

  const minLeft = VIEWPORT_MARGIN + padLeft;
  const rightInset = VIEWPORT_MARGIN + padRight;
  const width = Math.max(
    MIN_POPOVER_WIDTH,
    Math.min(MAX_POPOVER_WIDTH, winWidth - minLeft - rightInset),
  );
  const maxLeft = Math.max(minLeft, winWidth - width - rightInset);
  const left = Math.max(minLeft, Math.min(x + btnW - width, maxLeft));

  const minTop = VIEWPORT_MARGIN + padTop;
  const bottomInset = VIEWPORT_MARGIN + padBottom;
  const rawBelowTop = Math.max(minTop, y + btnH + ANCHOR_GAP);
  const belowSpace = winHeight - rawBelowTop - bottomInset;
  const aboveSpace = y - ANCHOR_GAP - minTop;

  if (belowSpace < MIN_BELOW_SPACE && aboveSpace > belowSpace) {
    const bottom = Math.max(bottomInset, winHeight - y + ANCHOR_GAP);
    const maxHeight = Math.max(
      MIN_POPOVER_HEIGHT,
      Math.min(MAX_POPOVER_HEIGHT, winHeight - bottom - minTop),
    );
    return { left, width, maxHeight, placement: 'above', bottom };
  }

  const top = Math.max(
    minTop,
    Math.min(rawBelowTop, Math.max(minTop, winHeight - bottomInset - MIN_POPOVER_HEIGHT)),
  );
  const maxHeight = Math.max(
    MIN_POPOVER_HEIGHT,
    Math.min(MAX_POPOVER_HEIGHT, winHeight - top - bottomInset),
  );
  return { left, width, maxHeight, placement: 'below', top };
}

export default function InfoTip({ label, text, hitSlop }: { label: string; text: string; /** 手机上扩大触控区(圆本身 22px)。 */ hitSlop?: number }) {
  const btnRef = useRef<any>(null);
  const [anchor, setAnchor] = useState<InfoTipAnchor | null>(null);
  const open = anchor !== null;
  const win = useWindowDimensions();
  const safe = useModalSafePadding('fullScreen');
  const pos = anchor ? clampInfoTipFrame(anchor, { width: win.width, height: win.height }, safe) : null;

  const measureAnchor = useCallback(() => {
    const el = btnRef.current;
    if (el?.measureInWindow) {
      el.measureInWindow((x: number, y: number, w: number, h: number) => {
        setAnchor({
          x: Number.isFinite(x) ? x : VIEWPORT_MARGIN,
          y: Number.isFinite(y) ? y : 64,
          w: Number.isFinite(w) && w > 0 ? w : BUTTON_SIZE,
          h: Number.isFinite(h) && h > 0 ? h : BUTTON_SIZE,
        });
      });
    } else {
      setAnchor({ x: VIEWPORT_MARGIN, y: 64, w: BUTTON_SIZE, h: BUTTON_SIZE });
    }
  }, []);

  const close = useCallback((refocus: boolean) => {
    setAnchor(null);
    if (refocus) setTimeout(() => btnRef.current?.focus?.(), 0);
  }, []);

  useEffect(() => {
    if (!open) return;
    return listenEscapeClose(() => close(true));
  }, [open, close]);

  useEffect(() => {
    if (!open) return;
    measureAnchor();
  }, [open, win.width, win.height, measureAnchor]);

  return (
    <>
      <Pressable
        ref={btnRef}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: open }}
        onPress={() => {
          if (open) close(false);
          else measureAnchor();
        }}
        hitSlop={hitSlop}
        style={(state: any) => [
          { width: BUTTON_SIZE, height: BUTTON_SIZE, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
          state.focused ? { outlineStyle: 'solid', outlineWidth: 2, outlineColor: colors.accent, outlineOffset: 1 } as any : null,
          state.hovered || open ? { backgroundColor: colors.rowHover } : null,
        ]}
      >
        <Text style={{ color: colors.textMuted, fontSize: 12, fontWeight: '600', lineHeight: 14 }}>i</Text>
      </Pressable>
      {pos ? (
        <Modal visible transparent animationType="none" onRequestClose={() => close(true)}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => close(false)} accessibilityLabel="关闭" testID="info-tip-scrim" />
          <View
            accessibilityRole={'note' as any}
            accessibilityLabel={label}
            testID="info-tip-card"
            {...({ dataSet: { glassOpaque: 'true' } } as any)}
            style={[
              {
                position: 'absolute',
                left: pos.left,
                width: pos.width,
                maxHeight: pos.maxHeight,
                backgroundColor: colors.card,
                borderRadius: radius.control,
                padding: spacing.md,
                ...elevated('floating'),
              },
              pos.placement === 'above' ? { bottom: pos.bottom } : { top: pos.top },
            ]}
          >
            <ScrollView style={{ flexGrow: 0 }}>
              <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 18 }}>{text}</Text>
            </ScrollView>
          </View>
        </Modal>
      ) : null}
    </>
  );
}
