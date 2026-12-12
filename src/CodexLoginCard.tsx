/**
 * #6138 (Parent #6131 PR 3) — Neutral Apple-minimalist Codex masked account card
 * and single-node Device Code login modal (DialogFrame).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import DialogFrame from './DialogFrame';
import { openExternal } from './open-external';
import { colors, onThemeChange, radius, spacing, themeMode, type as typeScale, weight } from './theme';
import { useTranslation } from './i18n-react';
import './i18n-codex-login';
import type { HubConfig } from './api';
import {
  cancelCodexLoginBestEffort,
  CODEX_DEVICE_VERIFICATION_URL,
  CODEX_LOGIN_POLL_INTERVAL_MS,
  formatCodexCountdown,
  isAllowedCodexVerificationUrl,
  runCodexLoginCommand,
  type CodexDeviceLoginChallenge,
  type CodexLoginProjection,
  type CodexLoginState,
} from './codex-login-api';

type ModalPhase =
  | { kind: 'starting' }
  | { kind: 'awaiting'; loginId: string; challenge: CodexDeviceLoginChallenge }
  | { kind: 'authenticated'; account: string | null }
  | { kind: 'expired' }
  | { kind: 'unsupported' }
  | { kind: 'forbidden' }
  | { kind: 'invalid_challenge' }
  | { kind: 'failed'; reason: string };

function stateTone(state: CodexLoginState | null): { fg: string; bg: string } {
  const dark = themeMode() === 'dark';
  if (state === 'logged_in') {
    return {
      fg: dark ? '#5BBF98' : '#2D8A67',
      bg: dark ? 'rgba(91,191,152,0.14)' : 'rgba(45,138,103,0.10)',
    };
  }
  if (state === 'expired') {
    return {
      fg: dark ? '#E0A44B' : '#B87312',
      bg: dark ? 'rgba(224,164,75,0.16)' : 'rgba(212,138,31,0.12)',
    };
  }
  return {
    fg: dark ? '#E36B6B' : '#C93D3D',
    bg: dark ? 'rgba(227,107,107,0.16)' : 'rgba(217,75,75,0.11)',
  };
}

export function CodexLoginCard({
  projection,
  canTriggerLogin,
  onOpenLogin,
  highlighted = false,
  testID = 'codex-login-card',
}: {
  projection: CodexLoginProjection;
  canTriggerLogin: boolean;
  onOpenLogin?: () => void;
  highlighted?: boolean;
  testID?: string;
}) {
  const { t } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  // Zero noise on non-Codex or legacy nodes with no Codex projection data.
  if (!projection.isCodex) return null;
  if (!projection.capable && !projection.state && !projection.account) return null;

  const tone = projection.state ? stateTone(projection.state) : null;
  const actionLabel = projection.state === 'logged_in'
    ? t('codex.action.switch')
    : projection.state === 'expired'
      ? t('codex.action.relogin')
      : t('codex.action.login');
  const showAction = projection.capable && canTriggerLogin && typeof onOpenLogin === 'function';
  const showUpgradeHint = !projection.capable && (projection.state === 'expired' || projection.state === 'needs_login');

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
            {t('codex.card.title')}
          </Text>
          {projection.state && tone ? (
            <View
              testID={`${testID}-state`}
              style={[styles.statePill, { backgroundColor: tone.bg }]}
            >
              <Text style={[styles.statePillText, { color: tone.fg }]} numberOfLines={1}>
                {t(`codex.state.${projection.state}`)}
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
            hitSlop={6}
            style={({ pressed, hovered }: any) => [
              styles.actionBtn,
              {
                backgroundColor: projection.state === 'logged_in' ? colors.subtleFill : colors.accent,
              },
              hovered && { opacity: 0.88 },
              pressed && { opacity: 0.72 },
            ]}
          >
            <Text
              style={[
                styles.actionBtnText,
                { color: projection.state === 'logged_in' ? colors.text : colors.onAccent },
              ]}
              numberOfLines={1}
            >
              {actionLabel}
            </Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.accountRow}>
        <Ionicons
          name={projection.account ? 'person-circle-outline' : 'key-outline'}
          size={15}
          color={projection.account ? colors.textSecondary : colors.textMuted}
        />
        {projection.account ? (
          <Text
            testID={`${testID}-account`}
            selectable
            numberOfLines={1}
            ellipsizeMode="middle"
            style={[styles.accountText, { color: colors.text }]}
          >
            {projection.account}
          </Text>
        ) : (
          <Text
            testID={`${testID}-hint`}
            numberOfLines={2}
            style={[styles.hintText, { color: colors.textMuted }]}
          >
            {t(projection.state === 'expired' ? 'codex.account.expiredHint' : 'codex.account.none')}
          </Text>
        )}
      </View>

      {showUpgradeHint ? (
        <Text
          testID={`${testID}-upgrade-hint`}
          style={[styles.upgradeHint, { color: colors.textMuted }]}
        >
          {t('codex.account.upgradeHint')}
        </Text>
      ) : null}
    </View>
  );
}

export function CodexLoginModal({
  cfg,
  nodeId,
  alias,
  loginState,
  open,
  onClose,
  onDone,
}: {
  cfg: HubConfig;
  nodeId: string;
  alias?: string;
  loginState?: CodexLoginState | null;
  open: boolean;
  onClose: () => void;
  onDone?: () => void;
}) {
  const { t } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const [phase, setPhase] = useState<ModalPhase>({ kind: 'starting' });
  const [attempt, setAttempt] = useState(0);
  const [copied, setCopied] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const activeLoginIdRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const doneNotifiedRef = useRef(false);
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;
  const nodeIdRef = useRef(nodeId);
  nodeIdRef.current = nodeId;
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const cleanupActiveLogin = useCallback((sendCancel: boolean) => {
    abortRef.current?.abort();
    abortRef.current = null;
    const loginId = activeLoginIdRef.current;
    activeLoginIdRef.current = null;
    if (sendCancel && loginId && nodeIdRef.current) {
      void cancelCodexLoginBestEffort(cfgRef.current, nodeIdRef.current, loginId);
    }
  }, []);

  // Ensure unmount always aborts polling and fires best-effort cancel.
  useEffect(() => {
    return () => {
      cleanupActiveLogin(true);
    };
  }, [cleanupActiveLogin]);

  // Countdown tick while awaiting user authorization.
  useEffect(() => {
    if (!open || phase.kind !== 'awaiting') return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => clearInterval(id);
  }, [open, phase.kind]);

  // Main start + poll lifecycle while modal is open.
  useEffect(() => {
    if (!open) {
      cleanupActiveLogin(true);
      setCopied(false);
      return;
    }

    let alive = true;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let autoCloseTimer: ReturnType<typeof setTimeout> | null = null;
    doneNotifiedRef.current = false;
    setCopied(false);
    setPhase({ kind: 'starting' });

    const ctrl = new AbortController();
    abortRef.current = ctrl;

    const handleViewResult = (
      res: Awaited<ReturnType<typeof runCodexLoginCommand>>,
      scheduleNextPoll: (loginId: string) => void,
    ) => {
      if (!alive || ctrl.signal.aborted) return;
      if (res.kind === 'unsupported') {
        activeLoginIdRef.current = null;
        setPhase({ kind: 'unsupported' });
        return;
      }
      if (res.kind === 'forbidden') {
        activeLoginIdRef.current = null;
        setPhase({ kind: 'forbidden' });
        return;
      }
      if (res.kind === 'cancelled') {
        activeLoginIdRef.current = null;
        return;
      }
      if (res.kind === 'error') {
        activeLoginIdRef.current = null;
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
        setPhase({ kind: 'authenticated', account: view.account ?? null });
        if (!doneNotifiedRef.current) {
          doneNotifiedRef.current = true;
          onDoneRef.current?.();
        }
        autoCloseTimer = setTimeout(() => {
          if (alive) onCloseRef.current();
        }, 900);
        return;
      }
      if (view.status === 'expired') {
        activeLoginIdRef.current = null;
        setPhase({ kind: 'expired' });
        return;
      }
      if (view.status === 'failed' || view.status === 'cancelled') {
        activeLoginIdRef.current = null;
        setPhase({ kind: 'failed', reason: view.error ?? view.status });
        return;
      }
      if (view.status === 'awaiting_user') {
        const challenge = view.challenge;
        if (!challenge || !isAllowedCodexVerificationUrl(challenge.verificationUrl)) {
          activeLoginIdRef.current = null;
          setPhase({ kind: 'invalid_challenge' });
          return;
        }
        const lid = view.loginId ?? challenge.loginId;
        activeLoginIdRef.current = lid;
        setPhase({ kind: 'awaiting', loginId: lid, challenge });
        scheduleNextPoll(lid);
        return;
      }

      // starting / idle — continue polling if we have a loginId
      if (view.loginId) {
        activeLoginIdRef.current = view.loginId;
        scheduleNextPoll(view.loginId);
      } else {
        activeLoginIdRef.current = null;
        setPhase({ kind: 'failed', reason: view.error ?? view.status });
      }
    };

    const schedulePoll = (loginId: string) => {
      if (!alive || ctrl.signal.aborted) return;
      pollTimer = setTimeout(() => {
        if (!alive || ctrl.signal.aborted) return;
        void runCodexLoginCommand(cfgRef.current, nodeIdRef.current, 'read', {
          loginId,
          signal: ctrl.signal,
        })
          .then(res => handleViewResult(res, schedulePoll))
          .catch(() => {
            if (!alive || ctrl.signal.aborted) return;
            activeLoginIdRef.current = null;
            setPhase({ kind: 'failed', reason: 'network_error' });
          });
      }, CODEX_LOGIN_POLL_INTERVAL_MS);
    };

    void runCodexLoginCommand(cfgRef.current, nodeIdRef.current, 'start', {
      signal: ctrl.signal,
    })
      .then(res => handleViewResult(res, schedulePoll))
      .catch(() => {
        if (!alive || ctrl.signal.aborted) return;
        activeLoginIdRef.current = null;
        setPhase({ kind: 'failed', reason: 'network_error' });
      });

    return () => {
      alive = false;
      if (pollTimer) clearTimeout(pollTimer);
      if (autoCloseTimer) clearTimeout(autoCloseTimer);
      cleanupActiveLogin(true);
    };
  }, [open, attempt, nodeId, cleanupActiveLogin]);

  if (!open) return null;

  const handleClose = () => {
    cleanupActiveLogin(true);
    onClose();
  };

  const handleRetry = () => {
    cleanupActiveLogin(true);
    setAttempt(v => v + 1);
  };

  const handleCopyCode = async (userCode: string) => {
    try {
      await Clipboard.setStringAsync(userCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1_800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleOpenUrl = () => {
    // Strictly pass the allowlisted OpenAI Device Code URL constant.
    void openExternal(CODEX_DEVICE_VERIFICATION_URL).catch(() => {});
  };

  const canRetry = phase.kind === 'expired' || phase.kind === 'failed';
  const title = t(loginState === 'logged_in' ? 'codex.modal.switchTitle' : 'codex.modal.title');
  const closeLabel = t(phase.kind === 'awaiting' || phase.kind === 'starting' ? 'codex.modal.cancel' : 'codex.modal.close');

  const footer = (
    <View style={styles.footerRow}>
      {canRetry ? (
        <Pressable
          testID="codex-login-retry"
          accessibilityRole="button"
          onPress={handleRetry}
          style={({ pressed }) => [
            styles.footerPrimaryBtn,
            { backgroundColor: colors.accent },
            pressed && { opacity: 0.78 },
          ]}
        >
          <Text style={[styles.footerPrimaryText, { color: colors.onAccent }]}>
            {t('codex.modal.retry')}
          </Text>
        </Pressable>
      ) : null}
      <Pressable
        testID="codex-login-cancel"
        accessibilityRole="button"
        onPress={handleClose}
        style={({ pressed }) => [
          styles.footerSecondaryBtn,
          { backgroundColor: colors.subtleFill },
          pressed && { opacity: 0.75 },
        ]}
      >
        <Text style={[styles.footerSecondaryText, { color: colors.text }]}>
          {closeLabel}
        </Text>
      </Pressable>
    </View>
  );

  return (
    <DialogFrame
      title={title}
      subtitle={alias}
      closeLabel={closeLabel}
      onClose={handleClose}
      footer={footer}
      testID="codex-login-modal"
    >
      {phase.kind === 'starting' ? (
        <View style={styles.centerBlock} testID="codex-login-starting">
          <ActivityIndicator size="small" color={colors.accent} />
          <Text style={[styles.bodyText, { color: colors.textSecondary }]}>
            {t('codex.modal.starting')}
          </Text>
        </View>
      ) : null}

      {phase.kind === 'awaiting' ? (
        <View style={styles.awaitingBlock} testID="codex-login-awaiting">
          <Text style={[styles.bodyText, { color: colors.textSecondary }]}>
            {t('codex.modal.instruction')}
          </Text>

          <View
            style={[
              styles.codeBox,
              { backgroundColor: colors.subtleFill, borderColor: colors.border },
            ]}
          >
            <Text
              testID="codex-login-user-code"
              selectable
              style={[styles.codeText, { color: colors.text }]}
            >
              {phase.challenge.userCode}
            </Text>
            <Pressable
              testID="codex-login-copy-code"
              accessibilityRole="button"
              onPress={() => { void handleCopyCode(phase.challenge.userCode); }}
              style={({ pressed }) => [
                styles.copyBtn,
                { backgroundColor: colors.card, borderColor: colors.border },
                pressed && { opacity: 0.75 },
              ]}
            >
              <Ionicons
                name={copied ? 'checkmark-outline' : 'copy-outline'}
                size={14}
                color={copied ? colors.running : colors.textSecondary}
              />
              <Text
                style={[
                  styles.copyBtnText,
                  { color: copied ? colors.running : colors.text },
                ]}
              >
                {t(copied ? 'codex.modal.copied' : 'codex.modal.copyCode')}
              </Text>
            </Pressable>
          </View>

          <Pressable
            testID="codex-login-open-url"
            accessibilityRole="link"
            onPress={handleOpenUrl}
            style={({ pressed }) => [
              styles.openUrlBtn,
              { backgroundColor: colors.accent },
              pressed && { opacity: 0.8 },
            ]}
          >
            <Ionicons name="open-outline" size={15} color={colors.onAccent} />
            <Text style={[styles.openUrlBtnText, { color: colors.onAccent }]}>
              {t('codex.modal.openUrl')}
            </Text>
          </Pressable>

          <Text style={[styles.urlHint, { color: colors.textMuted }]} numberOfLines={1} ellipsizeMode="middle">
            {CODEX_DEVICE_VERIFICATION_URL}
          </Text>

          <View style={styles.pollStatusRow}>
            <ActivityIndicator size="small" color={colors.textMuted} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.pollText, { color: colors.textSecondary }]}>
                {t('codex.modal.waiting')}
              </Text>
              <Text
                testID="codex-login-countdown"
                style={[styles.countdownText, { color: colors.textMuted }]}
              >
                {t('codex.modal.expiresIn', {
                  time: formatCodexCountdown(phase.challenge.expiresAt, nowMs),
                })}
              </Text>
            </View>
          </View>
        </View>
      ) : null}

      {phase.kind === 'authenticated' ? (
        <View style={styles.centerBlock} testID="codex-login-success">
          <Ionicons name="checkmark-circle" size={28} color={colors.running} />
          <Text style={[styles.successText, { color: colors.text }]}>
            {phase.account
              ? t('codex.modal.successAccount', { account: phase.account })
              : t('codex.modal.success')}
          </Text>
        </View>
      ) : null}

      {phase.kind === 'expired' || phase.kind === 'unsupported' || phase.kind === 'forbidden' || phase.kind === 'invalid_challenge' || phase.kind === 'failed' ? (
        <View style={styles.errorBlock} testID={`codex-login-error-${phase.kind}`}>
          <Ionicons
            name="alert-circle-outline"
            size={20}
            color={phase.kind === 'unsupported' ? colors.textMuted : colors.failed}
          />
          <Text style={[styles.errorText, { color: colors.text }]}>
            {phase.kind === 'expired'
              ? t('codex.error.expired')
              : phase.kind === 'unsupported'
                ? t('codex.error.unsupported')
                : phase.kind === 'forbidden'
                  ? t('codex.error.forbidden')
                  : phase.kind === 'invalid_challenge'
                    ? t('codex.error.invalidChallenge')
                    : t('codex.error.failed', { reason: phase.reason })}
          </Text>
        </View>
      ) : null}
    </DialogFrame>
  );
}

export default CodexLoginCard;

const monoFont = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });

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
    gap: spacing.sm,
    flexShrink: 1,
    minWidth: 0,
  },
  title: {
    fontSize: typeScale.body,
    fontWeight: weight.strong,
    flexShrink: 1,
  },
  statePill: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  statePillText: {
    fontSize: typeScale.caption,
    fontWeight: weight.strong,
  },
  actionBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.control,
    flexShrink: 0,
  },
  actionBtnText: {
    fontSize: typeScale.small,
    fontWeight: weight.strong,
  },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minWidth: 0,
  },
  accountText: {
    fontSize: typeScale.small,
    fontWeight: weight.medium,
    flexShrink: 1,
  },
  hintText: {
    fontSize: typeScale.small,
    lineHeight: 18,
    flex: 1,
  },
  upgradeHint: {
    fontSize: typeScale.caption,
    lineHeight: 16,
  },
  centerBlock: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.xl,
    gap: spacing.md,
  },
  awaitingBlock: {
    gap: spacing.md,
  },
  bodyText: {
    fontSize: typeScale.small,
    lineHeight: 20,
  },
  codeBox: {
    borderRadius: radius.control,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.lg,
    alignItems: 'center',
    gap: spacing.md,
  },
  codeText: {
    fontFamily: monoFont,
    fontSize: 26,
    fontWeight: weight.strong,
    letterSpacing: 3,
    textAlign: 'center',
  },
  copyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  copyBtnText: {
    fontSize: typeScale.small,
    fontWeight: weight.medium,
  },
  openUrlBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.control,
  },
  openUrlBtnText: {
    fontSize: typeScale.body,
    fontWeight: weight.strong,
  },
  urlHint: {
    fontSize: typeScale.caption,
    textAlign: 'center',
  },
  pollStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingTop: spacing.xs,
  },
  pollText: {
    fontSize: typeScale.small,
  },
  countdownText: {
    fontSize: typeScale.caption,
  },
  successText: {
    fontSize: typeScale.body,
    fontWeight: weight.strong,
    textAlign: 'center',
  },
  errorBlock: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingVertical: spacing.md,
  },
  errorText: {
    flex: 1,
    fontSize: typeScale.small,
    lineHeight: 20,
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: spacing.sm,
  },
  footerPrimaryBtn: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.control,
  },
  footerPrimaryText: {
    fontSize: typeScale.small,
    fontWeight: weight.strong,
  },
  footerSecondaryBtn: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.control,
  },
  footerSecondaryText: {
    fontSize: typeScale.small,
    fontWeight: weight.medium,
  },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
