import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import type { HubConfig } from './api';
import { colors, onThemeChange, radius, spacing, themeMode, type as typeScale, weight } from './theme';
import { shadowOnly } from './elevation';
import { ds, uiScale } from './ui-scale';
import { t } from './i18n';
import { useTranslation } from './i18n-react';
import './i18n-session-control';
import { pointerUi } from './pointer-ui';
import { canBackgroundSession, sessionControlLine, type SessionControlTarget } from './node-session-control';
import {
  executeSessionControl,
  getSessionControlRecord,
  sessionControlScopeKey,
  subscribeSessionControl,
} from './node-session-control-store';

const PANEL_ROW_MIN = Math.max(48, ds(48));

const WEB_PRESSABLE_RESET = Platform.OS === 'web'
  ? ({ outlineStyle: 'none', WebkitTapHighlightColor: 'transparent' } as any)
  : null;

const webFocusRing = (focused: boolean) => (
  focused && Platform.OS === 'web'
    ? ({ boxShadow: `inset 0 0 0 2px ${colors.accent}` } as any)
    : null
);

function isKeyboardFocusEvent(e: any): boolean {
  if (Platform.OS !== 'web') return true;
  const el = e?.currentTarget ?? e?.target ?? e?.nativeEvent?.target;
  return typeof el?.matches === 'function' ? el.matches(':focus-visible') : true;
}

function estimateInlineTextPx(text: string, fontSize: number): number {
  let w = 0;
  for (const ch of text) {
    if (/[\u3000-\u9fff\uff00-\uffef]/.test(ch)) w += fontSize;
    else if (/[ilI1.,:·|!'\s]/.test(ch)) w += fontSize * 0.36;
    else if (/[A-Z0-9%]/.test(ch)) w += fontSize * 0.62;
    else w += fontSize * 0.54;
  }
  return Math.ceil(w);
}

function shouldStackSessionHeader(opts: {
  panelWidth?: number;
  title: string;
  status: string | null;
  busy: boolean;
}): boolean {
  if (!opts.status && !opts.busy) return false;
  const fm = uiScale().fontMultiplier;
  const effectiveW = opts.panelWidth && opts.panelWidth > 0 ? opts.panelWidth : 360;
  const cardInner = effectiveW - spacing.lg * 2 - 2 - (spacing.md + 2) * 2;
  const avail = cardInner - 30 - spacing.md;
  const titlePx = estimateInlineTextPx(opts.title, typeScale.body * fm);
  const statusPx = opts.status ? estimateInlineTextPx(opts.status, 13 * fm) : 0;
  const spinnerPx = opts.busy ? 22 : 0;
  return titlePx + spacing.sm + spinnerPx + statusPx > avail;
}

// Parents key by Hub/token/network/node/session AND state/locks live in node-session-control-store.ts
// under the same 5-tuple scope key so closing and reopening ChatInfoPanel can NEVER bypass
// an in-flight request or an unknown-outcome lock, nor bleed across sessions.
//
// `variant`:
//   - 'panel' (#6149 / #6165): Inset rounded card inside ChatInfoPanel (pixel-aligned with groupCard).
//   - 'strip': Single-row compact strip used on NodeDetailScreen / fixture screen.
export default function NodeSessionControl({
  cfg,
  target,
  variant = 'strip',
  panelWidth,
}: {
  cfg: HubConfig;
  target: SessionControlTarget;
  variant?: 'strip' | 'panel';
  panelWidth?: number;
}) {
  useTranslation();
  const scopeKey = sessionControlScopeKey(cfg, target);
  const [, setThemeTick] = useState(0);
  const [record, setRecord] = useState(() => getSessionControlRecord(scopeKey));
  const [now, setNow] = useState(() => Date.now());
  const [kbFocusedBtn, setKbFocusedBtn] = useState<'refresh' | 'background' | null>(null);

  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);
  useEffect(() => {
    setRecord(getSessionControlRecord(scopeKey));
    return subscribeSessionControl(scopeKey, () => {
      setRecord(getSessionControlRecord(scopeKey));
      setNow(Date.now());
    });
  }, [scopeKey]);

  // Only tick the 1s freshness clock while a state snapshot is actually cached.
  useEffect(() => {
    if (!record.readAt) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [record.readAt]);

  const { state, readAt, busy, notice, unknown } = record;

  const run = (mutation: boolean) => {
    void executeSessionControl(cfg, target, mutation, { translate: t });
  };

  const enabled = !busy && !unknown && canBackgroundSession(state, readAt, now);
  const touch = !pointerUi();
  const stale = !!state && now - readAt >= 30_000;
  const unread = !state && !busy && !unknown;
  const idle = !!state && state.supported && !state.active && !stale;

  const line = sessionControlLine({
    notice,
    unknown,
    unsupported: !!state && !state.supported,
    stale,
    ...(variant === 'panel' ? { unread, idle } : {}),
    labels: {
      unknown: t('sessionControl.error.unknown'),
      unsupported: t('sessionControl.error.unsupported'),
      stale: t('sessionControl.stale'),
      ...(variant === 'panel'
        ? {
            unread: t('sessionControl.unreadHint'),
            idle: t('sessionControl.idleDisabledHint'),
          }
        : {}),
    },
  });

  if (variant === 'panel') {
    const titleText = touch ? t('sessionControl.titleShort') : t('sessionControl.title');
    const statusText = state ? t(state.active ? 'sessionControl.running' : 'sessionControl.idle') : null;
    const stackHeader = shouldStackSessionHeader({
      panelWidth,
      title: titleText,
      status: statusText,
      busy: !!busy,
    });
    const readLabel = t(readAt ? 'sessionControl.refresh' : 'sessionControl.read');
    // 桌面保留原 Ctrl+B 终端提示（仅文案，绝不注册成全局快捷键）；手机用「转后台」。
    const bgLabel = touch ? t('sessionControl.backgroundShort') : t('sessionControl.background');
    return (
      <View
        testID="node-session-control"
        style={[
          styles.panelCard,
          { backgroundColor: colors.card, borderColor: colors.border },
        ]}
      >
        <View style={styles.panelHeader} testID="session-control-header">
          <View
            style={styles.panelIconSlot}
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            pointerEvents="none"
          >
            <View
              style={[styles.panelIconBadge, { backgroundColor: colors.subtleFill }]}
              testID="session-control-icon-badge"
            >
              <Ionicons name="options-outline" size={16} color={colors.textSecondary} />
            </View>
          </View>
          <View style={[styles.panelHeaderMain, stackHeader && styles.panelHeaderMainStacked]}>
            <Text
              testID="session-control-title"
              numberOfLines={stackHeader ? 2 : 1}
              style={[styles.panelTitle, stackHeader && styles.panelTitleStacked, { color: colors.text }]}
            >
              {titleText}
            </Text>
            {busy || statusText ? (
              <View style={[styles.panelStatusWrap, stackHeader && styles.panelStatusWrapStacked]}>
                {busy ? <ActivityIndicator size="small" color={colors.accent} /> : null}
                {statusText ? (
                  <Text
                    testID="session-control-status"
                    numberOfLines={stackHeader ? 2 : 1}
                    style={[styles.panelStatus, { color: state?.active ? colors.accent : colors.textSecondary }]}
                  >
                    {statusText}
                  </Text>
                ) : null}
              </View>
            ) : null}
          </View>
        </View>
        <View
          style={[styles.panelInsetSep, { backgroundColor: colors.border }]}
          testID="session-control-panel-sep"
        />
        <View style={styles.panelBody} testID="session-control-panel-body">
          <View style={styles.panelActions}>
            <Pressable
              testID="session-control-refresh"
              accessibilityRole="button"
              accessibilityLabel={readLabel}
              accessibilityState={{ disabled: !!busy }}
              disabled={!!busy}
              onPress={() => run(false)}
              onFocus={(e: any) => setKbFocusedBtn(isKeyboardFocusEvent(e) ? 'refresh' : null)}
              onBlur={() => setKbFocusedBtn(prev => (prev === 'refresh' ? null : prev))}
              style={({ pressed, hovered }: any) => {
                const showFocus = kbFocusedBtn === 'refresh';
                return [
                  styles.panelBtn,
                  WEB_PRESSABLE_RESET,
                  {
                    backgroundColor: busy
                      ? colors.subtleFill
                      : hovered ? colors.rowHover : colors.tonalBg,
                    borderColor: showFocus ? colors.accent : 'transparent',
                    opacity: busy ? 0.55 : pressed ? 0.72 : 1,
                  },
                  webFocusRing(showFocus),
                ];
              }}
            >
              <Text numberOfLines={1} style={[styles.panelBtnText, { color: busy ? colors.textMuted : colors.accent }]}>
                {readLabel}
              </Text>
            </Pressable>
            <Pressable
              testID="session-control-background"
              accessibilityRole="button"
              accessibilityLabel={bgLabel}
              accessibilityState={{ disabled: !enabled }}
              disabled={!enabled}
              onPress={() => run(true)}
              onFocus={(e: any) => setKbFocusedBtn(isKeyboardFocusEvent(e) ? 'background' : null)}
              onBlur={() => setKbFocusedBtn(prev => (prev === 'background' ? null : prev))}
              style={({ pressed, hovered }: any) => {
                const showFocus = kbFocusedBtn === 'background';
                return [
                  styles.panelBtn,
                  WEB_PRESSABLE_RESET,
                  {
                    backgroundColor: !enabled
                      ? colors.subtleFill
                      : hovered ? colors.rowHover : colors.tonalBg,
                    borderColor: showFocus ? colors.accent : colors.border,
                    opacity: !enabled ? 0.55 : pressed ? 0.72 : 1,
                  },
                  webFocusRing(showFocus),
                ];
              }}
            >
              <Text numberOfLines={1} style={[styles.panelBtnText, { color: !enabled ? colors.textMuted : colors.accent }]}>
                {bgLabel}
              </Text>
            </Pressable>
          </View>
          {line ? (
            <View style={styles.panelNoticeRow}>
              {unknown ? (
                <Ionicons
                  name="alert-circle"
                  size={14}
                  color={colors.blocked}
                  style={styles.noticeIcon}
                  testID="session-control-unknown-icon"
                />
              ) : null}
              <Text
                testID="session-control-notice"
                accessibilityLiveRegion="polite"
                style={[
                  styles.panelNotice,
                  { color: unknown ? colors.text : colors.textSecondary },
                  unknown && styles.noticeUnknown,
                ]}
              >
                {line}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    );
  }

  const action = (label: string, run_: () => void, disabled: boolean, id: string) => (
    <Pressable
      testID={id}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={run_}
      hitSlop={6}
      style={({ pressed, focused }: any) => [
        styles.stripBtn,
        {
          borderColor: focused ? colors.accent : colors.border,
          opacity: disabled ? 0.45 : pressed ? 0.6 : 1,
        },
      ]}
    >
      <Text style={{ color: disabled ? colors.textMuted : colors.accent, fontSize: 12 }}>{label}</Text>
    </Pressable>
  );

  return (
    <View
      testID="node-session-control"
      style={[
        styles.stripWrap,
        {
          backgroundColor: touch ? colors.card : 'transparent',
          borderBottomColor: colors.border,
        },
      ]}
    >
      <View style={styles.stripRow}>
        <Text numberOfLines={1} style={[styles.stripTitle, { color: colors.textMuted }]}>
          {touch ? t('sessionControl.titleShort') : t('sessionControl.title')}
        </Text>
        {state ? (
          <Text testID="session-control-status" style={{ color: state.active ? colors.accent : colors.textMuted, fontSize: 12 }}>
            {t(state.active ? 'sessionControl.running' : 'sessionControl.idle')}
          </Text>
        ) : null}
        {busy ? <ActivityIndicator size="small" color={colors.accent} /> : null}
        <View style={{ flex: 1 }} />
        {action(touch ? t('sessionControl.readShort') : t(readAt ? 'sessionControl.refresh' : 'sessionControl.read'), () => run(false), !!busy, 'session-control-refresh')}
        {action(touch ? t('sessionControl.backgroundShort') : t('sessionControl.background'), () => run(true), !enabled, 'session-control-background')}
      </View>
      {line ? (
        <View style={styles.stripNoticeRow}>
          {unknown ? (
            <Ionicons
              name="alert-circle"
              size={13}
              color={colors.blocked}
              style={styles.noticeIcon}
              testID="session-control-unknown-icon"
            />
          ) : null}
          <Text
            testID="session-control-notice"
            accessibilityLiveRegion="polite"
            style={[
              styles.stripNotice,
              { color: unknown ? colors.text : colors.textMuted },
              unknown && styles.noticeUnknown,
            ]}
          >
            {line}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  // #6149 / #6165 — Inset rounded card matching ChatInfoPanel.styles.groupCard / AgyQuotaCard.panelGroup pixel-for-pixel.
  panelCard: {
    marginTop: spacing.md,
    marginHorizontal: spacing.lg,
    backgroundColor: colors.card,
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    overflow: 'hidden',
    ...(themeMode() === 'light' ? shadowOnly('raised') : null),
  },
  panelHeader: {
    minHeight: PANEL_ROW_MIN,
    paddingHorizontal: spacing.md + 2,
    paddingVertical: spacing.sm + 2,
    flexDirection: 'row',
    alignItems: 'center',
  },
  panelIconSlot: {
    width: 30,
    height: 30,
    marginRight: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  panelIconBadge: {
    width: 28,
    height: 28,
    borderRadius: radius.item,
    alignItems: 'center',
    justifyContent: 'center',
  },
  panelHeaderMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  panelHeaderMainStacked: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    justifyContent: 'center',
    gap: 2,
  },
  panelTitle: {
    fontSize: typeScale.body,
    fontWeight: weight.medium,
    flexShrink: 0,
  },
  panelTitleStacked: {
    flexShrink: 1,
  },
  panelStatusWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  panelStatusWrapStacked: {
    justifyContent: 'flex-start',
    alignSelf: 'stretch',
  },
  panelStatus: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: weight.medium,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  panelInsetSep: {
    height: StyleSheet.hairlineWidth,
    marginLeft: spacing.md + 2 + 30 + spacing.md,
    marginRight: spacing.md + 2,
  },
  panelBody: {
    paddingHorizontal: spacing.md + 2,
    paddingVertical: 12,
    gap: 8,
  },
  panelActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  panelBtn: {
    minHeight: Math.max(44, ds(44)),
    minWidth: Math.max(44, ds(44)),
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.control,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  panelBtnText: {
    fontSize: typeScale.small,
    fontWeight: weight.strong,
  },
  panelNoticeRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  stripNoticeRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 5,
  },
  noticeIcon: {
    marginTop: 1,
    flexShrink: 0,
  },
  noticeUnknown: {
    fontWeight: weight.medium,
  },
  panelNotice: {
    flex: 1,
    minWidth: 0,
    fontSize: typeScale.caption,
    lineHeight: 16,
  },
  stripWrap: {
    flexDirection: 'column',
    gap: 4,
    paddingHorizontal: spacing.lg,
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
  stripRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  stripTitle: {
    fontSize: 12,
    flexShrink: 0,
  },
  stripBtn: {
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
    borderRadius: radius.control,
    borderWidth: 1,
  },
  stripNotice: {
    flex: 1,
    minWidth: 0,
    fontSize: 11,
    lineHeight: 15,
  },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
