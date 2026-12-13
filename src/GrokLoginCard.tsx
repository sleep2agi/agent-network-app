/**
 * #6175 (PR 3B) — Grok 脱敏账号卡（GrokLoginCard）与三入口共用 Device Code 登录弹窗（GrokLoginModal）。
 *
 * 严格对齐 R0 规格 #88254：
 * - 三入口（ChatScreen 横幅、ChatInfoPanel 资料卡行、NodeDetailScreen 含只读 nodeInfo 视图）共用一套弹窗与作用域隔离缓存；
 * - 已登录点入先展示当前脱敏账号与「切换账号」，不自动覆盖现有登录态；
 * - starting 防连点重复；重开复用未过期有效请求；仅显式点击「取消」才发送 cancel；
 * - 点击「打开验证页」时严格经 sanitizeGrokVerificationUrl 二次校验（仅放行 accounts.x.ai/oauth2/device），过期或非法时禁用且 0 外开；
 * - 查询超时保留有效确认码，提示「尚未确认 · 刷新状态」；切域立即撤旧码并忽略迟到回包；
 * - Web 端弹窗内 Tab 焦环锁定、Esc 关闭恢复原焦点；全部色对经 pickAccessibleColor 满足 10 套主题浅深对比度门禁。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useModalSafePadding } from './safe-area-runtime';
import * as Clipboard from 'expo-clipboard';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { openExternal } from './open-external';
import { colors, onThemeChange, radius, spacing, themeMode, type as typeScale, weight } from './theme';
import { useTranslation } from './i18n-react';
import './i18n-grok-login';
import type { HubConfig } from './api';
import { pickAccessibleColor } from './codex-quota-model';
import {
  resolveGrokPrimaryButtonColors,
  resolveGrokSecondaryButtonColors,
} from './grok-model-palette';
import { registerClearMemoryCacheHook } from './swr-cache';
import {
  cancelGrokLoginBestEffort,
  formatGrokCountdown,
  GROK_LOGIN_POLL_INTERVAL_MS,
  readGrokLoginStatus,
  resolveRenderableGrokChallenge,
  runGrokLoginCommand,
  sanitizeGrokAccount,
  sanitizeGrokVerificationUrl,
  type GrokDeviceLoginChallenge,
  type GrokLoginProjection,
  type GrokLoginState,
} from './grok-login-api';

const WEB_PRESSABLE_RESET = Platform.OS === 'web'
  ? ({ outlineStyle: 'none', WebkitTapHighlightColor: 'transparent' } as any)
  : null;

interface ActiveGrokChallengeEntry {
  loginId: string;
  challenge: GrokDeviceLoginChallenge;
}

const activeGrokChallenges = new Map<string, ActiveGrokChallengeEntry>();

function grokLoginScopeKey(cfg: Pick<HubConfig, 'profileId' | 'serverUrl' | 'networkId'>, nodeId: string): string {
  return `${cfg.profileId ?? ''}|${cfg.serverUrl.trim().replace(/\/+$/, '')}|${cfg.networkId ?? ''}|${nodeId.trim()}`;
}

export function __clearGrokLoginActiveCacheForTest(): void {
  activeGrokChallenges.clear();
}

registerClearMemoryCacheHook(() => {
  activeGrokChallenges.clear();
});

type ModalPhase =
  | { kind: 'confirm_switch'; currentAccount: string | null }
  | { kind: 'starting' }
  | { kind: 'awaiting'; scopeKey: string; loginId: string; challenge: GrokDeviceLoginChallenge; unconfirmed?: boolean; refreshing?: boolean }
  | { kind: 'authenticated'; account: string | null }
  | { kind: 'expired' }
  | { kind: 'unsupported' }
  | { kind: 'forbidden' }
  | { kind: 'invalid_challenge' }
  | { kind: 'failed'; reason: string };

export { resolveRenderableGrokChallenge };

function isKeyboardFocusEvent(e: any): boolean {
  if (Platform.OS !== 'web') return true;
  const el = e?.currentTarget ?? e?.target ?? e?.nativeEvent?.target;
  return typeof el?.matches === 'function' ? el.matches(':focus-visible') : true;
}

function stateTone(state: GrokLoginState | null): { fg: string; bg: string } {
  const dark = themeMode() === 'dark';
  if (state === 'logged_in') {
    const bg = dark ? 'rgba(91,191,152,0.16)' : 'rgba(32,122,88,0.12)';
    return {
      fg: pickAccessibleColor(dark ? '#5FD0A4' : '#1E7052', colors.card, 4.5, colors.text),
      bg,
    };
  }
  if (state === 'expired') {
    const bg = dark ? 'rgba(224,164,75,0.18)' : 'rgba(184,115,18,0.12)';
    return {
      fg: pickAccessibleColor(dark ? '#E8B15A' : '#8F5608', colors.card, 4.5, colors.text),
      bg,
    };
  }
  if (state === 'needs_login') {
    const bg = dark ? 'rgba(227,107,107,0.18)' : 'rgba(198,54,54,0.12)';
    return {
      fg: pickAccessibleColor(dark ? '#F08080' : '#B52B2B', colors.card, 4.5, colors.text),
      bg,
    };
  }
  // unknown: neutral tone — never infer expired
  return {
    fg: pickAccessibleColor(colors.textSecondary, colors.subtleFill, 4.5, colors.text),
    bg: colors.subtleFill,
  };
}

export function GrokLoginCard({
  projection,
  canTriggerLogin,
  onOpenLogin,
  highlighted = false,
  testID = 'grok-login-card',
}: {
  projection: GrokLoginProjection;
  canTriggerLogin: boolean;
  onOpenLogin?: () => void;
  highlighted?: boolean;
  testID?: string;
}) {
  const { t } = useTranslation();
  const [, setThemeTick] = useState(0);
  const [actionFocused, setActionFocused] = useState(false);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  if (!projection.isGrok) return null;
  if (!projection.capable && !projection.state && !projection.account) return null;

  const tone = projection.state ? stateTone(projection.state) : null;
  const safeAccount = projection.state === 'needs_login' ? null : sanitizeGrokAccount(projection.account);
  const actionLabel = projection.state === 'logged_in'
    ? t('grok.action.switch')
    : projection.state === 'expired'
      ? t('grok.action.relogin')
      : t('grok.action.login');
  const showAction = projection.capable && canTriggerLogin && typeof onOpenLogin === 'function';
  const showUpgradeHint = !projection.capable && (projection.state === 'expired' || projection.state === 'needs_login');
  const secondaryText = pickAccessibleColor(colors.textSecondary, colors.card, 4.5, colors.text);
  const iconColor = pickAccessibleColor(safeAccount ? colors.textSecondary : colors.textMuted, colors.card, 3, colors.text);
  const focusRingColor = pickAccessibleColor(colors.accent, colors.card, 3, colors.text);
  const currentMode = themeMode();

  const hintKey = projection.state === 'expired'
    ? 'grok.account.expiredHint'
    : projection.state === 'unknown'
      ? 'grok.account.unknownHint'
      : 'grok.account.none';

  return (
    <View
      testID={testID}
      style={[
        styles.card,
        {
          backgroundColor: colors.card,
          borderColor: highlighted ? colors.accent : colors.border,
          borderWidth: highlighted ? 1.5 : StyleSheet.hairlineWidth,
        },
      ]}
    >
      <View style={styles.headerRow}>
        <View style={styles.titleGroup}>
          <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
            {t('grok.card.title')}
          </Text>
          {projection.state && tone ? (
            <View
              testID={`${testID}-state`}
              style={[styles.statePill, { backgroundColor: tone.bg }]}
            >
              <Text style={[styles.statePillText, { color: tone.fg }]} numberOfLines={1}>
                {t(`grok.state.${projection.state}`)}
              </Text>
            </View>
          ) : null}
        </View>
        {showAction ? (
          <Pressable
            testID={`${testID}-action`}
            accessibilityRole="button"
            accessibilityLabel={actionLabel}
            onPress={onOpenLogin}
            onFocus={(e: any) => setActionFocused(isKeyboardFocusEvent(e))}
            onBlur={() => setActionFocused(false)}
            style={[
              styles.actionHit,
              WEB_PRESSABLE_RESET,
              actionFocused && Platform.OS === 'web' && ({ boxShadow: `0 0 0 2px ${focusRingColor}` } as any),
            ]}
          >
            {({ pressed, hovered }: any) => {
              const btnState = pressed ? 'pressed' : hovered ? 'hovered' : 'default';
              const btn = projection.state === 'logged_in'
                ? resolveGrokSecondaryButtonColors(colors, btnState, 'subtle')
                : resolveGrokPrimaryButtonColors(colors, currentMode, btnState);
              return (
                <View style={[styles.actionBtn, { backgroundColor: btn.bg }]}>
                  <Text style={[styles.actionBtnText, { color: btn.fg }]} numberOfLines={1}>
                    {actionLabel}
                  </Text>
                </View>
              );
            }}
          </Pressable>
        ) : null}
      </View>

      <View style={styles.accountRow}>
        <Ionicons
          name={safeAccount ? 'person-circle-outline' : 'key-outline'}
          size={16}
          color={iconColor}
        />
        {safeAccount ? (
          <Text
            testID={`${testID}-account`}
            selectable
            numberOfLines={1}
            ellipsizeMode="middle"
            style={[styles.accountText, { color: colors.text }]}
          >
            {safeAccount}
          </Text>
        ) : (
          <Text
            testID={`${testID}-hint`}
            numberOfLines={2}
            style={[styles.hintText, { color: secondaryText }]}
          >
            {t(hintKey)}
          </Text>
        )}
      </View>

      {showUpgradeHint ? (
        <Text
          testID={`${testID}-upgrade-hint`}
          style={[styles.upgradeHint, { color: secondaryText }]}
        >
          {t('grok.account.upgradeHint')}
        </Text>
      ) : null}
    </View>
  );
}

export function GrokLoginModal({
  cfg,
  nodeId,
  alias,
  loginState,
  account,
  open,
  desktop,
  returnFocusSelector,
  successFocusSelector,
  onClose,
  onDone,
}: {
  cfg: HubConfig;
  nodeId: string;
  alias?: string;
  loginState?: GrokLoginState | null;
  account?: string | null;
  open: boolean;
  desktop?: boolean;
  /** 关闭（未完成登录）时优先回焦的目标选择器（如账号行、横幅按钮、节点登录按钮）。 */
  returnFocusSelector?: string;
  /** 登录成功关闭后（若原触发条已被移除）回焦的目标选择器（如聊天标题）。 */
  successFocusSelector?: string;
  onClose: () => void;
  onDone?: () => void;
}) {
  const { t } = useTranslation();
  const { width: winWidth } = useWindowDimensions();
  const modalSafe = useModalSafePadding('fullScreen');
  const isMobileSheet = !desktop && winWidth < 768;
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const scopeKey = grokLoginScopeKey(cfg, nodeId);

  const [phase, setPhase] = useState<ModalPhase>({ kind: 'starting' });
  const [attempt, setAttempt] = useState(0);
  const [switchConfirmed, setSwitchConfirmed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [focusedKey, setFocusedKey] = useState<string | null>(null);

  const modalCardRef = useRef<any>(null);
  const prevFocusRef = useRef<any>(null);
  const activeLoginIdRef = useRef<string | null>(null);
  const openGenRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const manualAbortRef = useRef<AbortController | null>(null);
  const autoCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startingInFlightRef = useRef(false);
  const doneNotifiedRef = useRef(false);
  const scopeKeyRef = useRef(scopeKey);
  scopeKeyRef.current = scopeKey;
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;
  const nodeIdRef = useRef(nodeId);
  nodeIdRef.current = nodeId;
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const returnFocusSelectorRef = useRef(returnFocusSelector);
  const successFocusSelectorRef = useRef(successFocusSelector);
  if (open) {
    returnFocusSelectorRef.current = returnFocusSelector;
    successFocusSelectorRef.current = successFocusSelector;
  }

  const stopPollingOnly = useCallback(() => {
    openGenRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    manualAbortRef.current?.abort();
    manualAbortRef.current = null;
    if (autoCloseTimerRef.current) {
      clearTimeout(autoCloseTimerRef.current);
      autoCloseTimerRef.current = null;
    }
    startingInFlightRef.current = false;
  }, []);

  const explicitCancelActive = useCallback(() => {
    stopPollingOnly();
    const key = scopeKeyRef.current;
    const cached = activeGrokChallenges.get(key);
    const loginId = activeLoginIdRef.current ?? cached?.loginId ?? null;
    activeLoginIdRef.current = null;
    activeGrokChallenges.delete(key);
    setPhase({ kind: 'starting' });
    if (loginId && nodeIdRef.current) {
      void cancelGrokLoginBestEffort(cfgRef.current, nodeIdRef.current, loginId);
    }
  }, [stopPollingOnly]);

  // Scope change immediately withdraws old display phase & stops stale polling (does not cancel other scopes).
  const prevScopeRef = useRef(scopeKey);
  useEffect(() => {
    if (prevScopeRef.current !== scopeKey) {
      prevScopeRef.current = scopeKey;
      stopPollingOnly();
      activeLoginIdRef.current = null;
      setSwitchConfirmed(false);
      setCopied(false);
      setPhase({ kind: 'starting' });
    }
  }, [scopeKey, stopPollingOnly]);

  // #88329 阻断 1：普通关闭与取消关闭均撤除展示态 phase（合法缓存保留在 activeGrokChallenges 供同域有效重开复用），
  // 杜绝关闭期间切域或过期重开时首帧闪现旧确认码。
  useEffect(() => {
    if (!open) {
      stopPollingOnly();
      activeLoginIdRef.current = null;
      setSwitchConfirmed(false);
      setCopied(false);
      setPhase({ kind: 'starting' });
    }
  }, [open, stopPollingOnly]);

  // Abort polling on unmount (do not send cancel unless user explicitly cancels).
  useEffect(() => () => { stopPollingOnly(); }, [stopPollingOnly]);

  // Web keyboard focus trap (Tab / Shift+Tab stays in modal/sheet) + Esc closes & restores exact trigger focus.
  useEffect(() => {
    if (!open || Platform.OS !== 'web') return;
    const doc = (globalThis as any).document;
    if (!doc) return;
    const activeAtOpen = doc.activeElement;
    prevFocusRef.current = activeAtOpen && activeAtOpen !== doc.body && activeAtOpen !== doc.documentElement
      ? activeAtOpen
      : null;

    const resolveModalRoot = (): any => {
      const node = modalCardRef.current;
      if (node && typeof node.querySelectorAll === 'function') return node;
      return doc.querySelector('[data-testid="grok-login-modal"]');
    };

    const focusTimer = setTimeout(() => {
      const root = resolveModalRoot();
      if (root && typeof root.querySelector === 'function') {
        const first = root.querySelector('button:not([disabled]), [role="button"]:not([aria-disabled="true"]), [tabindex]:not([tabindex="-1"])');
        if (first && typeof first.focus === 'function') {
          try { first.focus(); } catch {}
        }
      }
    }, 20);

    let escapeKeyupCleanup: (() => void) | null = null;
    const armEscapeKeyupSwallow = () => {
      escapeKeyupCleanup?.();
      const swallowKeyup = (ev: KeyboardEvent) => {
        if (ev.key !== 'Escape') return;
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation?.();
        cleanup();
      };
      const timer = setTimeout(() => cleanup(), 400);
      const cleanup = () => {
        clearTimeout(timer);
        doc.removeEventListener('keyup', swallowKeyup, true);
        if (escapeKeyupCleanup === cleanup) escapeKeyupCleanup = null;
      };
      escapeKeyupCleanup = cleanup;
      doc.addEventListener('keyup', swallowKeyup, true);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation?.();
        // React Native Web Modal closes on document 'keyup' (bubble); swallow the paired
        // Escape keyup so an underlying RNW Modal (e.g. mobile ChatInfoPanel) stays mounted.
        armEscapeKeyupSwallow();
        stopPollingOnly();
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab') {
        const root = resolveModalRoot();
        if (!root || typeof root.querySelectorAll !== 'function') return;
        const focusables = Array.from(
          root.querySelectorAll('button:not([disabled]), [role="button"]:not([aria-disabled="true"]), a[href], [tabindex]:not([tabindex="-1"])'),
        ).filter((el: any) => el && typeof el.focus === 'function' && el.offsetParent !== null) as HTMLElement[];
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = doc.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!active || active === first || !root.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (!active || active === last || !root.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    doc.addEventListener('keydown', onKeyDown, true);
    return () => {
      clearTimeout(focusTimer);
      doc.removeEventListener('keydown', onKeyDown, true);
      const prev = prevFocusRef.current;
      const didSucceed = doneNotifiedRef.current;
      const retSel = returnFocusSelectorRef.current;
      const okSel = successFocusSelectorRef.current;
      const restore = () => {
        const focusEl = (el: any): boolean => {
          if (!el || typeof el.focus !== 'function' || !doc.contains(el)) return false;
          try {
            if (!el.hasAttribute?.('tabindex') && el.tagName !== 'BUTTON' && el.tagName !== 'A' && el.tagName !== 'INPUT') {
              el.setAttribute?.('tabindex', '-1');
            }
            el.focus();
            return doc.activeElement === el;
          } catch {
            return false;
          }
        };
        if (didSucceed && okSel) {
          // 优先恢复原入口（如仍挂载在 DOM 中的资料卡账号行 / 节点卡按钮），若横幅已撤除则落到指定成功目标（如聊天标题）。
          if (retSel && focusEl(doc.querySelector(retSel))) return;
          if (focusEl(prev)) return;
          if (focusEl(doc.querySelector(okSel))) return;
        } else {
          if (retSel && focusEl(doc.querySelector(retSel))) return;
          if (focusEl(prev)) return;
        }
        focusEl(doc.querySelector('[data-testid="chat-header-identity"], [data-testid="chat-header-title"]'));
      };
      queueMicrotask(restore);
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(restore);
      }
    };
  }, [open, stopPollingOnly]);

  // Countdown tick while awaiting user authorization.
  useEffect(() => {
    if (!open || phase.kind !== 'awaiting') return;
    const expectedLoginId = phase.loginId;
    setNowMs(Date.now());
    const id = setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      if (phase.challenge.expiresAt <= now) {
        stopPollingOnly();
        if (activeLoginIdRef.current === expectedLoginId) {
          activeLoginIdRef.current = null;
        }
        const curCached = activeGrokChallenges.get(scopeKeyRef.current);
        if (curCached?.loginId === expectedLoginId) {
          activeGrokChallenges.delete(scopeKeyRef.current);
        }
        setPhase({ kind: 'expired' });
      }
    }, 1_000);
    return () => clearInterval(id);
  }, [open, phase, stopPollingOnly]);

  // Main start / reuse + poll lifecycle while modal is open.
  useEffect(() => {
    if (!open) return;

    const currentScope = scopeKey;
    const cached = activeGrokChallenges.get(currentScope);
    const hasFreshCached = !!(
      cached
      && cached.challenge.expiresAt > Date.now()
      && sanitizeGrokVerificationUrl(cached.challenge.verificationUrl, cached.challenge.userCode)
    );
    if (cached && !hasFreshCached) {
      activeGrokChallenges.delete(currentScope);
    }

    // Logged-in entry shows current masked account + 「切换账号」 first; never auto-replaces session.
    if (loginState === 'logged_in' && !switchConfirmed && !hasFreshCached) {
      setPhase({ kind: 'confirm_switch', currentAccount: sanitizeGrokAccount(account) });
      return;
    }

    if (startingInFlightRef.current) return;

    let alive = true;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    const myGen = openGenRef.current + 1;
    openGenRef.current = myGen;
    if (autoCloseTimerRef.current) {
      clearTimeout(autoCloseTimerRef.current);
      autoCloseTimerRef.current = null;
    }
    doneNotifiedRef.current = false;
    setCopied(false);

    const ctrl = new AbortController();
    abortRef.current = ctrl;

    const isStillCurrent = (expectedLoginId?: string | null) =>
      alive
      && !ctrl.signal.aborted
      && openGenRef.current === myGen
      && scopeKeyRef.current === currentScope
      && (expectedLoginId === undefined || activeLoginIdRef.current === expectedLoginId);

    const handleViewResult = (
      res: Awaited<ReturnType<typeof runGrokLoginCommand>>,
      scheduleNextPoll: (loginId: string) => void,
      fromPoll: boolean,
      expectedLoginId?: string,
    ) => {
      if (!isStillCurrent(fromPoll ? expectedLoginId : undefined)) return;
      startingInFlightRef.current = false;

      if (res.kind === 'unsupported') {
        activeLoginIdRef.current = null;
        activeGrokChallenges.delete(currentScope);
        setPhase({ kind: 'unsupported' });
        return;
      }
      if (res.kind === 'forbidden') {
        activeLoginIdRef.current = null;
        activeGrokChallenges.delete(currentScope);
        setPhase({ kind: 'forbidden' });
        return;
      }
      if (res.kind === 'cancelled') {
        activeLoginIdRef.current = null;
        activeGrokChallenges.delete(currentScope);
        return;
      }
      if (res.kind === 'error') {
        if (res.error === 'aborted') return;
        if (res.error === 'timeout' && fromPoll) {
          // Query timeout keeps valid code & offers 「尚未确认 · 刷新状态」
          setPhase(prev => (prev.kind === 'awaiting' ? { ...prev, unconfirmed: true, refreshing: false } : { kind: 'failed', reason: res.error }));
          return;
        }
        activeLoginIdRef.current = null;
        activeGrokChallenges.delete(currentScope);
        if (res.error === 'invalid_challenge') {
          setPhase({ kind: 'invalid_challenge' });
        } else if (res.error === 'expired') {
          setPhase({ kind: 'expired' });
        } else {
          setPhase({ kind: 'failed', reason: res.error });
        }
        return;
      }

      const { view } = res;
      if (view.status === 'authenticated') {
        activeLoginIdRef.current = null;
        activeGrokChallenges.delete(currentScope);
        setPhase({ kind: 'authenticated', account: sanitizeGrokAccount(view.account) });
        if (!doneNotifiedRef.current) {
          doneNotifiedRef.current = true;
          onDoneRef.current?.();
        }
        if (autoCloseTimerRef.current) clearTimeout(autoCloseTimerRef.current);
        autoCloseTimerRef.current = setTimeout(() => {
          autoCloseTimerRef.current = null;
          if (isStillCurrent()) onCloseRef.current();
        }, 900);
        return;
      }
      if (view.status === 'expired') {
        activeLoginIdRef.current = null;
        activeGrokChallenges.delete(currentScope);
        setPhase({ kind: 'expired' });
        return;
      }
      if (view.status === 'failed' || view.status === 'cancelled') {
        activeLoginIdRef.current = null;
        activeGrokChallenges.delete(currentScope);
        setPhase({ kind: 'failed', reason: view.error ?? view.status });
        return;
      }
      if (view.status === 'awaiting_user') {
        const challenge = view.challenge;
        const safeUrl = challenge ? sanitizeGrokVerificationUrl(challenge.verificationUrl, challenge.userCode) : null;
        if (!challenge || !safeUrl) {
          activeLoginIdRef.current = null;
          activeGrokChallenges.delete(currentScope);
          setPhase({ kind: 'invalid_challenge' });
          return;
        }
        const safeChallenge: GrokDeviceLoginChallenge = { ...challenge, verificationUrl: safeUrl };
        if (safeChallenge.expiresAt <= Date.now()) {
          activeLoginIdRef.current = null;
          activeGrokChallenges.delete(currentScope);
          setPhase({ kind: 'expired' });
          return;
        }
        const lid = view.loginId ?? safeChallenge.loginId;
        activeLoginIdRef.current = lid;
        activeGrokChallenges.set(currentScope, { loginId: lid, challenge: safeChallenge });
        setPhase({ kind: 'awaiting', scopeKey: currentScope, loginId: lid, challenge: safeChallenge, unconfirmed: false, refreshing: false });
        scheduleNextPoll(lid);
        return;
      }

      if (view.loginId) {
        activeLoginIdRef.current = view.loginId;
        scheduleNextPoll(view.loginId);
      } else {
        activeLoginIdRef.current = null;
        activeGrokChallenges.delete(currentScope);
        setPhase({ kind: 'failed', reason: view.error ?? view.status });
      }
    };

    const schedulePoll = (loginId: string) => {
      if (!isStillCurrent(loginId)) return;
      pollTimer = setTimeout(() => {
        if (!isStillCurrent(loginId)) return;
        void readGrokLoginStatus(cfgRef.current, nodeIdRef.current, loginId, {
          signal: ctrl.signal,
        })
          .then(res => handleViewResult(res, schedulePoll, true, loginId))
          .catch(() => {
            if (!isStillCurrent(loginId)) return;
            setPhase(prev => (prev.kind === 'awaiting' ? { ...prev, unconfirmed: true, refreshing: false } : { kind: 'failed', reason: 'network_error' }));
          });
      }, GROK_LOGIN_POLL_INTERVAL_MS);
    };

    if (hasFreshCached && cached) {
      activeLoginIdRef.current = cached.loginId;
      setPhase({ kind: 'awaiting', scopeKey: currentScope, loginId: cached.loginId, challenge: cached.challenge, unconfirmed: false, refreshing: false });
      schedulePoll(cached.loginId);
    } else {
      startingInFlightRef.current = true;
      setPhase({ kind: 'starting' });
      void runGrokLoginCommand(cfgRef.current, nodeIdRef.current, 'start', {
        signal: ctrl.signal,
      })
        .then(res => handleViewResult(res, schedulePoll, false))
        .catch(() => {
          startingInFlightRef.current = false;
          if (!isStillCurrent()) return;
          activeLoginIdRef.current = null;
          activeGrokChallenges.delete(currentScope);
          setPhase({ kind: 'failed', reason: 'network_error' });
        });
    }

    return () => {
      alive = false;
      startingInFlightRef.current = false;
      if (pollTimer) clearTimeout(pollTimer);
      if (autoCloseTimerRef.current) {
        clearTimeout(autoCloseTimerRef.current);
        autoCloseTimerRef.current = null;
      }
      ctrl.abort();
      if (abortRef.current === ctrl) abortRef.current = null;
    };
  }, [open, attempt, scopeKey, loginState, account, switchConfirmed]);

  if (!open) return null;

  const handleDismiss = () => {
    stopPollingOnly();
    onClose();
  };

  const handleExplicitCancel = () => {
    explicitCancelActive();
    onClose();
  };

  const handleRetry = () => {
    if (startingInFlightRef.current) return;
    stopPollingOnly();
    activeGrokChallenges.delete(scopeKey);
    activeLoginIdRef.current = null;
    setAttempt(v => v + 1);
  };

  const handleManualRefreshStatus = () => {
    if (phase.kind !== 'awaiting' || phase.refreshing) return;
    const currentScope = scopeKey;
    const lid = phase.loginId;
    const myGen = openGenRef.current;
    const manualCtrl = new AbortController();
    manualAbortRef.current?.abort();
    manualAbortRef.current = manualCtrl;

    const isManualStillCurrent = () =>
      !manualCtrl.signal.aborted
      && openGenRef.current === myGen
      && activeLoginIdRef.current === lid
      && scopeKeyRef.current === currentScope;

    setPhase(prev => (prev.kind === 'awaiting' && prev.loginId === lid ? { ...prev, refreshing: true } : prev));
    void readGrokLoginStatus(cfgRef.current, nodeIdRef.current, lid, { signal: manualCtrl.signal })
      .then(res => {
        if (!isManualStillCurrent()) return;
        if (res.kind === 'ok' && res.view.status === 'authenticated') {
          activeLoginIdRef.current = null;
          if (activeGrokChallenges.get(currentScope)?.loginId === lid) {
            activeGrokChallenges.delete(currentScope);
          }
          setPhase({ kind: 'authenticated', account: sanitizeGrokAccount(res.view.account) });
          if (!doneNotifiedRef.current) {
            doneNotifiedRef.current = true;
            onDoneRef.current?.();
          }
          if (autoCloseTimerRef.current) clearTimeout(autoCloseTimerRef.current);
          autoCloseTimerRef.current = setTimeout(() => {
            autoCloseTimerRef.current = null;
            if (openGenRef.current === myGen && scopeKeyRef.current === currentScope) {
              onCloseRef.current();
            }
          }, 900);
          return;
        }
        if (res.kind === 'ok' && res.view.status === 'expired') {
          activeLoginIdRef.current = null;
          if (activeGrokChallenges.get(currentScope)?.loginId === lid) {
            activeGrokChallenges.delete(currentScope);
          }
          setPhase({ kind: 'expired' });
          return;
        }
        if (res.kind === 'ok' && (res.view.status === 'failed' || res.view.status === 'cancelled')) {
          activeLoginIdRef.current = null;
          if (activeGrokChallenges.get(currentScope)?.loginId === lid) {
            activeGrokChallenges.delete(currentScope);
          }
          setPhase({ kind: 'failed', reason: res.view.error ?? res.view.status });
          return;
        }
        setPhase(prev => (prev.kind === 'awaiting' && prev.loginId === lid ? { ...prev, unconfirmed: true, refreshing: false } : prev));
      })
      .catch(() => {
        if (!isManualStillCurrent()) return;
        setPhase(prev => (prev.kind === 'awaiting' && prev.loginId === lid ? { ...prev, unconfirmed: true, refreshing: false } : prev));
      });
  };

  const handleCopyCode = async (targetScope: string, loginId: string, challenge: GrokDeviceLoginChallenge) => {
    const curScope = scopeKeyRef.current;
    const cached = activeGrokChallenges.get(curScope);
    if (curScope !== targetScope || !cached || cached.loginId !== loginId) return;
    if (challenge.expiresAt <= Date.now() || cached.challenge.expiresAt <= Date.now()) return;
    try {
      await Clipboard.setStringAsync(challenge.userCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1_800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleOpenUrl = (targetScope: string, loginId: string, challenge: GrokDeviceLoginChallenge) => {
    const curScope = scopeKeyRef.current;
    const cached = activeGrokChallenges.get(curScope);
    if (curScope !== targetScope || !cached || cached.loginId !== loginId) return;
    const now = Date.now();
    if (challenge.expiresAt <= now || cached.challenge.expiresAt <= now) return;
    // Third-layer allowlist validation right at user click time.
    const safeUrl = sanitizeGrokVerificationUrl(challenge.verificationUrl, challenge.userCode);
    if (!safeUrl) return;
    void openExternal(safeUrl).catch(() => {});
  };

  const liveNowMs = Date.now();
  const renderableAwaiting = resolveRenderableGrokChallenge(
    phase,
    scopeKey,
    activeGrokChallenges.get(scopeKey) ?? null,
    liveNowMs,
  );
  const isInProgress = phase.kind === 'starting' || !!renderableAwaiting || phase.kind === 'awaiting';
  const canRetry = phase.kind === 'expired' || phase.kind === 'failed' || phase.kind === 'invalid_challenge';
  const title = t(loginState === 'logged_in' ? 'grok.modal.switchTitle' : 'grok.modal.title');
  const closeLabel = t('grok.modal.close');
  const cancelLabel = t('grok.modal.cancel');

  const currentMode = themeMode();
  const secondaryColor = pickAccessibleColor(colors.textSecondary, colors.card, 4.5, colors.text);
  const accentOnCard = pickAccessibleColor(colors.accent, colors.card, 3, colors.text);
  const focusRing = (key: string) => (
    focusedKey === key && Platform.OS === 'web'
      ? ({ boxShadow: `0 0 0 2px ${accentOnCard}` } as any)
      : null
  );

  const modalBody = (
    <View style={styles.modalBody} testID="grok-login-modal-content">
      {phase.kind === 'confirm_switch' ? (
        <View style={styles.section} testID="grok-login-confirm-switch-panel">
          <Text style={[styles.accountLine, { color: colors.text }]} numberOfLines={1} ellipsizeMode="middle" testID="grok-login-current-account">
            {phase.currentAccount
              ? t('grok.modal.currentAccount', { account: phase.currentAccount })
              : t('grok.modal.currentAccountUnknown')}
          </Text>
          <Text style={[styles.instruction, { color: secondaryColor }]}>
            {t('grok.modal.switchPrompt')}
          </Text>
          <Pressable
            testID="grok-login-confirm-switch"
            accessibilityRole="button"
            accessibilityLabel={t('grok.action.switch')}
            onPress={() => setSwitchConfirmed(true)}
            onFocus={(e: any) => isKeyboardFocusEvent(e) && setFocusedKey('confirmSwitch')}
            onBlur={() => setFocusedKey(null)}
            style={({ pressed, hovered }: any) => {
              const btn = resolveGrokPrimaryButtonColors(
                colors,
                currentMode,
                pressed ? 'pressed' : hovered ? 'hovered' : 'default',
              );
              return [
                styles.openUrlBtn,
                WEB_PRESSABLE_RESET,
                { backgroundColor: btn.bg },
                focusRing('confirmSwitch'),
              ];
            }}
          >
            {({ pressed, hovered }: any) => {
              const btn = resolveGrokPrimaryButtonColors(
                colors,
                currentMode,
                pressed ? 'pressed' : hovered ? 'hovered' : 'default',
              );
              return (
                <Text style={[styles.openUrlBtnText, { color: btn.fg }]}>
                  {t('grok.action.switch')}
                </Text>
              );
            }}
          </Pressable>
        </View>
      ) : null}

      {phase.kind === 'starting' || (phase.kind === 'awaiting' && !renderableAwaiting) ? (
        <View style={styles.centerBlock} testID="grok-login-starting">
          <ActivityIndicator size="small" color={accentOnCard} />
          <Text style={[styles.statusText, { color: secondaryColor }]}>
            {t('grok.modal.starting')}
          </Text>
        </View>
      ) : null}

      {renderableAwaiting ? (() => {
        const activeChallenge = renderableAwaiting.challenge;
        const activeLoginId = renderableAwaiting.loginId;
        const canOpenUrl = !!renderableAwaiting.safeUrl && activeChallenge.expiresAt > Math.max(nowMs, liveNowMs);
        return (
          <View style={styles.section} testID="grok-login-awaiting">
            <Text style={[styles.instruction, { color: secondaryColor }]}>
              {t('grok.modal.instruction')}
            </Text>

            <View
              style={[
                styles.codeRow,
                {
                  backgroundColor: colors.subtleFill,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text
                selectable
                testID="grok-login-code"
                style={[styles.codeText, { color: colors.text }]}
              >
                {activeChallenge.userCode}
              </Text>
              <Pressable
                testID="grok-login-copy"
                accessibilityRole="button"
                accessibilityLabel={t(copied ? 'grok.modal.copied' : 'grok.modal.copyCode')}
                onPress={() => { void handleCopyCode(scopeKey, activeLoginId, activeChallenge); }}
                onFocus={(e: any) => isKeyboardFocusEvent(e) && setFocusedKey('copy')}
                onBlur={() => setFocusedKey(null)}
                style={({ pressed, hovered }: any) => {
                  const btn = resolveGrokSecondaryButtonColors(
                    colors,
                    pressed ? 'pressed' : hovered ? 'hovered' : 'default',
                    'card',
                  );
                  return [
                    styles.copyInlineBtn,
                    WEB_PRESSABLE_RESET,
                    { backgroundColor: btn.bg, borderColor: colors.border },
                    focusRing('copy'),
                  ];
                }}
              >
                {({ pressed, hovered }: any) => {
                  const btn = resolveGrokSecondaryButtonColors(
                    colors,
                    pressed ? 'pressed' : hovered ? 'hovered' : 'default',
                    'card',
                  );
                  return (
                    <>
                      <Ionicons name={copied ? 'checkmark' : 'copy-outline'} size={15} color={btn.fg} />
                      <Text style={[styles.copyInlineText, { color: btn.fg }]}>
                        {t(copied ? 'grok.modal.copied' : 'grok.modal.copyCode')}
                      </Text>
                    </>
                  );
                }}
              </Pressable>
            </View>

            <Pressable
              testID="grok-login-open-url"
              accessibilityRole="button"
              accessibilityLabel={t('grok.modal.openUrl')}
              accessibilityState={{ disabled: !canOpenUrl }}
              disabled={!canOpenUrl}
              onPress={() => handleOpenUrl(scopeKey, activeLoginId, activeChallenge)}
              onFocus={(e: any) => isKeyboardFocusEvent(e) && setFocusedKey('openUrl')}
              onBlur={() => setFocusedKey(null)}
              style={({ pressed, hovered }: any) => {
                const btn = canOpenUrl
                  ? resolveGrokPrimaryButtonColors(colors, currentMode, pressed ? 'pressed' : hovered ? 'hovered' : 'default')
                  : resolveGrokSecondaryButtonColors(colors, 'default', 'subtle');
                return [
                  styles.openUrlBtn,
                  WEB_PRESSABLE_RESET,
                  { backgroundColor: btn.bg },
                  focusRing('openUrl'),
                ];
              }}
            >
              {({ pressed, hovered }: any) => {
                const btn = canOpenUrl
                  ? resolveGrokPrimaryButtonColors(colors, currentMode, pressed ? 'pressed' : hovered ? 'hovered' : 'default')
                  : resolveGrokSecondaryButtonColors(colors, 'default', 'subtle');
                return (
                  <>
                    <Ionicons name="open-outline" size={16} color={btn.fg} />
                    <Text style={[styles.openUrlBtnText, { color: btn.fg }]}>
                      {t('grok.modal.openUrl')}
                    </Text>
                  </>
                );
              }}
            </Pressable>

            <View style={styles.waitingRow}>
              {renderableAwaiting.unconfirmed ? (
                <View style={styles.unconfirmedRow} testID="grok-login-unconfirmed">
                  <Text style={[styles.waitingText, { color: secondaryColor }]}>
                    {t('grok.modal.unconfirmed')}
                  </Text>
                  <Pressable
                    testID="grok-login-refresh-status"
                    accessibilityRole="button"
                    accessibilityLabel={t('grok.modal.refreshStatus')}
                    disabled={renderableAwaiting.refreshing}
                    onPress={handleManualRefreshStatus}
                    onFocus={(e: any) => isKeyboardFocusEvent(e) && setFocusedKey('refresh')}
                    onBlur={() => setFocusedKey(null)}
                    style={({ pressed, hovered }: any) => {
                      const btn = resolveGrokSecondaryButtonColors(
                        colors,
                        pressed ? 'pressed' : hovered ? 'hovered' : 'default',
                        'subtle',
                      );
                      return [
                        styles.refreshBtn,
                        WEB_PRESSABLE_RESET,
                        { backgroundColor: btn.bg },
                        focusRing('refresh'),
                      ];
                    }}
                  >
                    {({ pressed, hovered }: any) => {
                      const btn = resolveGrokSecondaryButtonColors(
                        colors,
                        pressed ? 'pressed' : hovered ? 'hovered' : 'default',
                        'subtle',
                      );
                      return (
                        <Text style={[styles.refreshBtnText, { color: btn.fg }]}>
                          {t('grok.modal.refreshStatus')}
                        </Text>
                      );
                    }}
                  </Pressable>
                </View>
              ) : (
                <View style={styles.waitingInner}>
                  <ActivityIndicator size="small" color={accentOnCard} />
                  <Text style={[styles.waitingText, { color: secondaryColor }]}>
                    {t('grok.modal.waiting')}
                  </Text>
                </View>
              )}
              <Text testID="grok-login-countdown" style={[styles.countdownText, { color: secondaryColor }]}>
                {t('grok.modal.expiresIn', { time: formatGrokCountdown(activeChallenge.expiresAt, Math.max(nowMs, liveNowMs)) })}
              </Text>
            </View>
          </View>
        );
      })() : null}

      {phase.kind === 'authenticated' ? (
        <View style={styles.centerBlock} testID="grok-login-success">
          <Ionicons name="checkmark-circle" size={32} color={stateTone('logged_in').fg} />
          <Text style={[styles.successTitle, { color: colors.text }]}>
            {phase.account ? t('grok.modal.successAccount', { account: phase.account }) : t('grok.modal.success')}
          </Text>
        </View>
      ) : null}

      {phase.kind === 'expired' ? (
        <View style={styles.centerBlock} testID="grok-login-expired">
          <Ionicons name="time-outline" size={28} color={stateTone('expired').fg} />
          <Text style={[styles.errorText, { color: colors.text }]}>
            {t('grok.error.expired')}
          </Text>
        </View>
      ) : null}

      {phase.kind === 'invalid_challenge' ? (
        <View style={styles.centerBlock} testID="grok-login-invalid">
          <Ionicons name="shield-outline" size={28} color={stateTone('needs_login').fg} />
          <Text style={[styles.errorText, { color: colors.text }]}>
            {t('grok.error.invalidChallenge')}
          </Text>
        </View>
      ) : null}

      {phase.kind === 'forbidden' ? (
        <View style={styles.centerBlock} testID="grok-login-forbidden">
          <Ionicons name="lock-closed-outline" size={28} color={stateTone('needs_login').fg} />
          <Text style={[styles.errorText, { color: colors.text }]}>
            {t('grok.error.forbidden')}
          </Text>
        </View>
      ) : null}

      {phase.kind === 'unsupported' ? (
        <View style={styles.centerBlock} testID="grok-login-unsupported">
          <Ionicons name="information-circle-outline" size={28} color={secondaryColor} />
          <Text style={[styles.errorText, { color: secondaryColor }]}>
            {t('grok.error.unsupported')}
          </Text>
        </View>
      ) : null}

      {phase.kind === 'failed' ? (
        <View style={styles.centerBlock} testID="grok-login-failed">
          <Ionicons name="alert-circle-outline" size={28} color={stateTone('needs_login').fg} />
          <Text style={[styles.errorText, { color: colors.text }]}>
            {t('grok.error.failed', { reason: phase.reason })}
          </Text>
        </View>
      ) : null}
    </View>
  );

  const modalFooter = (
    <View style={styles.footerRow} testID="grok-login-modal-footer">
      {canRetry ? (
        <Pressable
          testID="grok-login-retry"
          accessibilityRole="button"
          accessibilityLabel={t('grok.modal.retry')}
          onPress={handleRetry}
          onFocus={(e: any) => isKeyboardFocusEvent(e) && setFocusedKey('retry')}
          onBlur={() => setFocusedKey(null)}
          style={({ pressed, hovered }: any) => {
            const btn = resolveGrokPrimaryButtonColors(
              colors,
              currentMode,
              pressed ? 'pressed' : hovered ? 'hovered' : 'default',
            );
            return [
              styles.footerPrimaryBtn,
              WEB_PRESSABLE_RESET,
              { backgroundColor: btn.bg },
              focusRing('retry'),
            ];
          }}
        >
          {({ pressed, hovered }: any) => {
            const btn = resolveGrokPrimaryButtonColors(
              colors,
              currentMode,
              pressed ? 'pressed' : hovered ? 'hovered' : 'default',
            );
            return (
              <Text style={[styles.footerPrimaryText, { color: btn.fg }]}>
                {t('grok.modal.retry')}
              </Text>
            );
          }}
        </Pressable>
      ) : null}
      {isInProgress ? (
        <Pressable
          testID="grok-login-cancel"
          accessibilityRole="button"
          accessibilityLabel={cancelLabel}
          onPress={handleExplicitCancel}
          onFocus={(e: any) => isKeyboardFocusEvent(e) && setFocusedKey('cancel')}
          onBlur={() => setFocusedKey(null)}
          style={({ pressed, hovered }: any) => {
            const btn = resolveGrokSecondaryButtonColors(
              colors,
              pressed ? 'pressed' : hovered ? 'hovered' : 'default',
              'subtle',
            );
            return [
              styles.footerSecondaryBtn,
              WEB_PRESSABLE_RESET,
              { backgroundColor: btn.bg },
              focusRing('cancel'),
            ];
          }}
        >
          {({ pressed, hovered }: any) => {
            const btn = resolveGrokSecondaryButtonColors(
              colors,
              pressed ? 'pressed' : hovered ? 'hovered' : 'default',
              'subtle',
            );
            return (
              <Text style={[styles.footerSecondaryText, { color: btn.fg }]}>
                {cancelLabel}
              </Text>
            );
          }}
        </Pressable>
      ) : (
        <Pressable
          testID="grok-login-close"
          accessibilityRole="button"
          accessibilityLabel={closeLabel}
          onPress={handleDismiss}
          onFocus={(e: any) => isKeyboardFocusEvent(e) && setFocusedKey('close')}
          onBlur={() => setFocusedKey(null)}
          style={({ pressed, hovered }: any) => {
            const btn = resolveGrokSecondaryButtonColors(
              colors,
              pressed ? 'pressed' : hovered ? 'hovered' : 'default',
              'subtle',
            );
            return [
              styles.footerSecondaryBtn,
              WEB_PRESSABLE_RESET,
              { backgroundColor: btn.bg },
              focusRing('close'),
            ];
          }}
        >
          {({ pressed, hovered }: any) => {
            const btn = resolveGrokSecondaryButtonColors(
              colors,
              pressed ? 'pressed' : hovered ? 'hovered' : 'default',
              'subtle',
            );
            return (
              <Text style={[styles.footerSecondaryText, { color: btn.fg }]}>
                {closeLabel}
              </Text>
            );
          }}
        </Pressable>
      )}
    </View>
  );

  const sheetBottomPad = Math.max(modalSafe.paddingBottom, spacing.lg);
  const dialogA11yProps = Platform.OS === 'web'
    ? ({ role: 'dialog', 'aria-modal': true, 'aria-label': title, dataSet: { presentation: isMobileSheet ? 'sheet' : 'dialog' } } as any)
    : {};

  return (
    <Modal
      visible={open}
      transparent
      statusBarTranslucent
      animationType="fade"
      onRequestClose={handleDismiss}
    >
      <View
        style={[
          styles.modalBackdrop,
          isMobileSheet
            ? [styles.sheetBackdrop, { paddingTop: modalSafe.paddingTop }]
            : [styles.desktopBackdrop, { paddingTop: Math.max(modalSafe.paddingTop, spacing.lg), paddingBottom: Math.max(modalSafe.paddingBottom, spacing.lg) }],
        ]}
      >
        <Pressable
          testID="grok-login-backdrop"
          accessible={false}
          onPress={handleDismiss}
          style={StyleSheet.absoluteFill}
        />
        <View
          ref={modalCardRef}
          testID="grok-login-modal"
          {...dialogA11yProps}
          style={[
            isMobileSheet ? styles.sheetSurface : styles.desktopSurface,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
            },
            isMobileSheet && { paddingBottom: sheetBottomPad },
          ]}
        >
          {isMobileSheet ? (
            <View style={styles.sheetGrabberWrap} accessible={false}>
              <View style={[styles.sheetGrabber, { backgroundColor: colors.border }]} />
            </View>
          ) : null}
          <View style={styles.modalHeaderRow}>
            <View style={styles.modalHeaderTextWrap}>
              <Text style={[styles.modalTitle, { color: colors.text }]} numberOfLines={1} testID="grok-login-title">
                {title}
              </Text>
              {alias ? (
                <Text style={[styles.modalSubtitle, { color: secondaryColor }]} numberOfLines={1}>
                  {alias}
                </Text>
              ) : null}
            </View>
            <Pressable
              testID="grok-login-header-close"
              accessibilityRole="button"
              accessibilityLabel={closeLabel}
              onPress={handleDismiss}
              onFocus={(e: any) => isKeyboardFocusEvent(e) && setFocusedKey('header-close')}
              onBlur={() => setFocusedKey(null)}
              style={({ pressed, hovered }: any) => [
                styles.headerCloseHit,
                WEB_PRESSABLE_RESET,
                hovered && { backgroundColor: colors.rowHover },
                pressed && { backgroundColor: colors.groupedRowPressed },
                focusRing('header-close'),
              ]}
            >
              {({ pressed, hovered }: any) => {
                const closeBg = pressed ? colors.groupedRowPressed : hovered ? colors.rowHover : colors.card;
                const iconCol = pickAccessibleColor(colors.textSecondary, closeBg, 3, colors.text);
                return <Ionicons name="close" size={20} color={iconCol} />;
              }}
            </Pressable>
          </View>
          <ScrollView
            style={styles.modalScroll}
            contentContainerStyle={styles.modalScrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {modalBody}
          </ScrollView>
          {modalFooter}
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = () => StyleSheet.create({
  card: {
    borderRadius: radius.surface,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  titleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: typeScale.body,
    fontWeight: weight.strong,
  },
  statePill: {
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  statePillText: {
    fontSize: 12,
    fontWeight: weight.medium,
  },
  actionHit: {
    minHeight: 44,
    minWidth: 44,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: radius.pill,
  },
  actionBtn: {
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    minHeight: 32,
    justifyContent: 'center',
  },
  actionBtnText: {
    fontSize: 13,
    fontWeight: weight.medium,
  },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  accountText: {
    flex: 1,
    fontSize: 13,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : Platform.OS === 'android' ? 'monospace' : 'ui-monospace, SFMono-Regular, Menlo, monospace',
  },
  hintText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  upgradeHint: {
    fontSize: 12,
    lineHeight: 16,
  },
  modalBody: {
    gap: spacing.md,
  },
  section: {
    gap: spacing.md,
  },
  accountLine: {
    fontSize: 14,
    fontWeight: weight.medium,
  },
  instruction: {
    fontSize: 14,
    lineHeight: 20,
  },
  codeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  codeText: {
    flex: 1,
    fontSize: 22,
    lineHeight: 28,
    fontWeight: weight.strong,
    letterSpacing: 1.5,
    fontVariant: ['tabular-nums'],
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : Platform.OS === 'android' ? 'monospace' : 'ui-monospace, SFMono-Regular, Menlo, monospace',
  },
  copyInlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 44,
    minWidth: 72,
    paddingHorizontal: spacing.md,
    borderRadius: radius.item,
    borderWidth: StyleSheet.hairlineWidth,
  },
  copyInlineText: {
    fontSize: 13,
    fontWeight: weight.medium,
  },
  openUrlBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs + 2,
    minHeight: 44,
    borderRadius: radius.item,
    paddingHorizontal: spacing.lg,
  },
  openUrlBtnText: {
    fontSize: 14,
    fontWeight: weight.strong,
  },
  waitingRow: {
    gap: spacing.xs + 2,
  },
  waitingInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  unconfirmedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  waitingText: {
    fontSize: 13,
    lineHeight: 18,
  },
  refreshBtn: {
    minHeight: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    justifyContent: 'center',
  },
  refreshBtnText: {
    fontSize: 13,
    fontWeight: weight.medium,
  },
  countdownText: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  centerBlock: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.lg,
  },
  statusText: {
    fontSize: 14,
    textAlign: 'center',
  },
  successTitle: {
    fontSize: 15,
    fontWeight: weight.strong,
    textAlign: 'center',
  },
  errorText: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
  },
  footerPrimaryBtn: {
    borderRadius: radius.item,
    paddingHorizontal: spacing.lg,
    minHeight: 44,
    minWidth: 80,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerPrimaryText: {
    fontSize: 14,
    fontWeight: weight.strong,
  },
  footerSecondaryBtn: {
    borderRadius: radius.item,
    paddingHorizontal: spacing.lg,
    minHeight: 44,
    minWidth: 72,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerSecondaryText: {
    fontSize: 14,
    fontWeight: weight.medium,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
  },
  desktopBackdrop: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  sheetBackdrop: {
    justifyContent: 'flex-end',
  },
  desktopSurface: {
    width: '100%',
    maxWidth: 400,
    maxHeight: '88%',
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 20,
    gap: spacing.md,
  },
  sheetSurface: {
    width: '100%',
    maxHeight: '88%',
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    gap: spacing.md,
  },
  sheetGrabberWrap: {
    alignItems: 'center',
    marginTop: -spacing.xs,
  },
  sheetGrabber: {
    width: 36,
    height: 4,
    borderRadius: radius.pill,
  },
  modalHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  modalHeaderTextWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  modalTitle: {
    fontSize: typeScale.title,
    fontWeight: weight.strong,
  },
  modalSubtitle: {
    fontSize: 13,
  },
  headerCloseHit: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: -spacing.xs,
  },
  modalScroll: {
    flexShrink: 1,
  },
  modalScrollContent: {
    flexGrow: 0,
  },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });

export default GrokLoginCard;
