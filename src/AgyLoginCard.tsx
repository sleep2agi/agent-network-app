// 登录只在节点声明 agy_login_capable 时可用。授权码经 Hub 转发给这台节点一次，不经过对话模型、不落日志。
import { useChatTheme, chatStyles } from './chat-theme';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Text, TextInput } from './ui-text';
import { fetchAgyLoginResult, startAgyLogin, submitAgyLoginCode, type HubConfig } from './api';
import { AGY_TERMINAL_LOGIN, agyLoginConfirmed, agyLoginProblem, agyLoginRecovery, agyLoginSession, currentAgyLoginTarget, type AgyLoginIssue, type AgyLoginSession, type AgyLoginTarget } from './agy-login-model';
import type { AgyLoginDisplayState } from './chat-info-model';
import { maskAgyAccount } from './agy-quota-model';
import { useTranslation } from './i18n-react';
import './i18n-chat';
import { colors as appColors, onThemeChange, radius, spacing } from './theme';
import { elevated } from './elevation';
import { Ionicons } from './icons';
import RuntimeLogo from './RuntimeLogo';
import { openExternal } from './open-external';
import { useModalSafePadding } from './safe-area-runtime';
import ModalKeyboardAvoider from './ModalKeyboardAvoider';

const POLL_MS = 1500;
type ToolResponse = Awaited<ReturnType<typeof fetchAgyLoginResult>>;
const value = (r: ToolResponse) => r.kind === 'payload' ? r.payload : r;
type Problem = AgyLoginIssue | 'agy.login.openFailed' | 'agy.login.pasteFailed';

function HubLoginHelp({ upgrade, onClose }: {
  upgrade: boolean;
  onClose: () => void;
}) {
  const { colors } = useChatTheme();
  const s = useStyles(appStyles);
  const { t } = useTranslation();
  const [copied, setCopied] = useState<'command' | 'help' | 'failed' | null>(null);
  const issue = upgrade ? 'agy.login.upgrade' : 'agy.login.unavailable';
  const hint = t(upgrade ? 'agy.login.upgradeHint' : 'agy.login.unavailableHint');
  const copy = async (which: 'command' | 'help') => {
    // Only fixed instructions. Never include a node identifier, raw error, URL or code.
    const text = which === 'command' ? AGY_TERMINAL_LOGIN : [t('agy.login.title'), t(issue), hint].join('\n');
    const ok = await Clipboard.setStringAsync(text).catch(() => false);
    setCopied(ok ? which : 'failed');
  };

  return (
    <>
      <ScrollView style={s.body} contentContainerStyle={s.content}>
        <View style={s.explanation} testID="agy-login-error" accessibilityRole="alert">
          <Text selectable style={s.explanationTitle}>{t(issue)}</Text>
          <Text selectable style={s.detail}>{hint}</Text>
        </View>
        <View style={s.explanation}>
          <View style={s.row}>
            <Ionicons name="terminal-outline" size={17} color={colors.textSecondary} />
            <Text style={s.label}>{t('agy.login.terminal')}</Text>
          </View>
          <Text style={s.detail}>{t('agy.login.terminalHint')}</Text>
          <View style={s.command}>
            <Text style={s.commandText} selectable>{AGY_TERMINAL_LOGIN}</Text>
            <Pressable testID="agy-login-copy-command" accessibilityRole="button"
              accessibilityLabel={t(copied === 'command' ? 'agy.login.copied' : 'agy.login.copyCommand')}
              onPress={() => void copy('command')} style={({ pressed }) => [s.clip, pressed && s.pressed]}>
              <Ionicons name={copied === 'command' ? 'checkmark' : 'copy-outline'} size={17} color={colors.textSecondary} />
            </Pressable>
          </View>
        </View>
        {copied === 'failed' ? <Text accessibilityRole="alert" style={s.detail}>{t('agy.login.copyFailed')}</Text> : null}
      </ScrollView>
      <View style={s.actions}>
        <Pressable testID="agy-login-copy-help" accessibilityRole="button" onPress={() => void copy('help')}
          style={({ pressed }) => [s.secondary, pressed && s.pressed]}>
          <Ionicons name={copied === 'help' ? 'checkmark' : 'copy-outline'} size={16} color={colors.textSecondary} />
          <Text accessibilityLiveRegion="polite" style={s.actionText}>{t(copied === 'help' ? 'agy.login.copied' : 'agy.login.copyHelp')}</Text>
        </Pressable>
        <Pressable testID="agy-login-dismiss" accessibilityRole="button" onPress={onClose}
          style={({ pressed }) => [s.dismiss, pressed && s.pressed]}>
          <Text style={s.dismissText}>{t('agy.login.cancel')}</Text>
        </Pressable>
      </View>
    </>
  );
}

// Gate entry on the live capability, then keep the already-open dialog tied to
// its original node. Neither the code nor the authorization URL leaves the card.
export function useAgyLoginDialog(cfg: HubConfig, alias: string, nodeId?: string | null) {
  const scope = useMemo(() => ({}), [cfg.serverUrl, cfg.profileId, cfg.username, cfg.token, cfg.networkId, alias]);
  const [target, setTarget] = useState<AgyLoginTarget | null>(null);
  const current = currentAgyLoginTarget(target, scope, nodeId);
  const close = useCallback(() => setTarget(null), []);
  useEffect(() => {
    if (target && !current) setTarget(null);
  }, [target, current]);
  return {
    open: !!current,
    nodeId: current?.nodeId ?? undefined,
    show: () => setTarget({ scope, nodeId: nodeId ?? null }),
    close,
  };
}

export default function AgyLoginCard({
  cfg, alias, nodeId, loginState, account, hideTrigger, open: controlledOpen, onClose, onDone,
}: {
  cfg: HubConfig;
  alias: string;
  nodeId?: string;
  loginState?: AgyLoginDisplayState | null;
  account?: string | null;
  hideTrigger?: boolean;
  open?: boolean;
  onClose?: () => void;
  onDone?: () => void;
}) {
  const { colors } = useChatTheme();
  const s = useStyles(appStyles);
  const { t } = useTranslation();
  const safe = useModalSafePadding('fullScreen');
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const isSwitch = loginState === 'logged_in';
  const currentAccount = isSwitch ? maskAgyAccount(account) : null;
  const [stage, setStage] = useState<'start' | 'idle' | 'submit' | 'complete'>('idle');
  const complete = stage === 'complete';
  const [session, setSession] = useState<AgyLoginSession | null>(null);
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [focused, setFocused] = useState(false);
  const run = useRef(0);
  const busy = useRef(false);
  // Node detail can rebuild its config on every status refresh. Only restart on a real target change.
  const { serverUrl, token, networkId, profileId } = cfg;
  const hub = useMemo(() => ({ serverUrl, token, networkId, profileId }), [serverUrl, token, networkId, profileId]);

  const reset = useCallback(() => {
    run.current++;
    busy.current = false;
    setSession(null); setCode(''); setProblem(null); setStage('idle'); setFocused(false);
  }, []);
  const closeModal = useCallback(() => {
    reset();
    if (controlledOpen === undefined) setInternalOpen(false);
    onClose?.();
  }, [controlledOpen, onClose, reset]);

  // The node can confirm while the user is still in their browser. Only
  // dismiss once the desktop window has been visible and focused for 3s.
  useEffect(() => {
    if (!open || !complete || Platform.OS !== 'web') return;
    const seq = run.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const foreground = () => !document.hidden && document.hasFocus();
    const cancel = () => clearTimeout(timer);
    const schedule = () => {
      cancel();
      if (foreground()) timer = setTimeout(() => {
        if (seq === run.current && foreground()) closeModal();
      }, 3000);
    };
    window.addEventListener('focus', schedule);
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', schedule);
    schedule();
    return () => {
      cancel();
      window.removeEventListener('focus', schedule);
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [open, complete, closeModal]);

  const waitResult = useCallback(async (id: string, seq: number) => {
    const end = Date.now() + 60_000;
    while (run.current === seq) {
      const reply = await fetchAgyLoginResult(hub, id);
      if (run.current !== seq) return null;
      const result = value(reply);
      if (!(reply.kind === 'error' && reply.transient) &&
          (result?.error || (result?.status && !['pending', 'in_progress'].includes(result.status)))) return result;
      // A suspended webview can resume after the deadline. Read the result
      // of the original request before declaring a timeout. Never resubmit.
      const remaining = end - Date.now();
      if (remaining <= 0) break;
      await new Promise(resolve => setTimeout(resolve, Math.min(POLL_MS, remaining)));
    }
    return { error: 'timeout' };
  }, [hub]);

  const begin = useCallback(async () => {
    if (busy.current) return;
    reset();
    const seq = run.current;
    busy.current = true;
    setStage('start');
    try {
      const start = value(await startAgyLogin(hub, nodeId, nodeId ? undefined : alias));
      if (seq !== run.current) return;
      const id = start?.request_id;
      const result = id ? await waitResult(id, seq) : start;
      if (seq !== run.current) return;
      const next = id && result?.status === 'done' && agyLoginSession(id, result.content ?? result.result_content);
      if (next) setSession(next);
      else setProblem(agyLoginProblem(result?.error, 'start'));
    } catch {
      if (seq === run.current) setProblem('agy.login.startFailed');
    } finally {
      if (seq === run.current) { busy.current = false; setStage('idle'); }
    }
  }, [alias, hub, nodeId, reset, waitResult]);

  useEffect(() => {
    if (open) void begin();
    else reset();
    return () => { run.current++; busy.current = false; };
  }, [open, begin, reset]);

  const expire = useCallback(() => {
    reset(); setProblem('agy.login.expired');
  }, [reset]);
  useEffect(() => {
    if (!session?.expiresAt || stage !== 'idle') return;
    const seq = run.current;
    const timer = setTimeout(() => {
      if (seq === run.current && !busy.current) expire();
    }, Math.max(0, session.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [session, stage, expire]);

  const visit = async () => {
    if (!session || busy.current) return;
    const { url } = session;
    const seq = run.current;
    setProblem(null);
    const opened = await openExternal(url).catch(() => false);
    if (!opened && seq === run.current) setProblem('agy.login.openFailed');
  };

  const paste = async () => {
    if (!session || busy.current) return;
    const seq = run.current;
    const text = await Clipboard.getStringAsync().catch(() => '');
    if (seq !== run.current) return;
    if (!text.trim()) { setProblem('agy.login.pasteFailed'); return; }
    setCode(text.trim()); setProblem(null);
  };

  const submit = async () => {
    if (busy.current || !session || !code.trim()) return;
    if (session.expiresAt && session.expiresAt <= Date.now()) { expire(); return; }
    const seq = ++run.current;
    busy.current = true;
    setStage('submit'); setProblem(null); setCode('');
    try {
      const sent = value(await submitAgyLoginCode(hub, session.requestId, session.loginId, code.trim()));
      if (run.current !== seq) return;
      const result = sent?.request_id ? await waitResult(sent.request_id, seq) : sent;
      if (run.current !== seq) return;
      if (agyLoginConfirmed(sent?.request_id, result)) {
        if (Platform.OS === 'web') {
          reset();
          setStage('complete');
        } else closeModal();
        onDone?.();
        return;
      }
      setProblem(agyLoginProblem(result?.error, sent?.request_id ? 'confirm' : 'submit'));
    } catch {
      if (seq === run.current) setProblem('agy.login.submitFailed');
    } finally {
      // The CLI consumes a login on submission. Never replay a code or offer a spent link.
      if (seq === run.current) { busy.current = false; setStage('idle'); setSession(null); }
    }
  };

  const ready = !!session && stage === 'idle';
  const canSubmit = ready && !!code.trim();
  const stopped = !session && stage === 'idle' && !!problem;
  const recovery = stopped && problem !== 'agy.login.openFailed' && problem !== 'agy.login.pasteFailed'
    ? agyLoginRecovery(problem) : null;
  const retry = recovery === 'renew' || recovery === 'retry';
  const dismiss = recovery === 'check' || recovery === 'permission';
  const disabled = !dismiss && !retry && !canSubmit;
  const actionLabel = dismiss ? 'agy.login.cancel' : recovery === 'renew' ? 'agy.login.retry'
    : retry ? 'agy.login.tryAgain' : stage === 'submit' ? 'agy.login.verifying'
    : isSwitch ? 'agy.login.switchSubmit' : 'agy.login.submit';
  return (
    <>
      {hideTrigger ? null : (
        <Pressable testID="agy-login-open" accessibilityRole="button" onPress={() => setInternalOpen(true)}
          style={({ pressed }) => [s.btn, pressed && s.pressed]}>
          <Text style={s.btnText}>{t(isSwitch ? 'agy.login.switchOpen' : 'agy.login.open')}</Text>
        </Pressable>
      )}
      {/* On web a fading modal defers its focus trap until the chat panel has reclaimed focus. */}
      <Modal visible={open} transparent animationType={Platform.OS === 'web' ? 'none' : 'fade'} onRequestClose={closeModal}>
        <ModalKeyboardAvoider scrim="rgba(0,0,0,0.40)" style={{
          justifyContent: 'center', paddingTop: (safe.paddingTop ?? 0) + spacing.md,
          paddingBottom: (safe.paddingBottom ?? 0) + spacing.md,
          paddingLeft: (safe.paddingLeft ?? 0) + spacing.md, paddingRight: (safe.paddingRight ?? 0) + spacing.md,
        }}>
          <View style={s.sheet} testID="agy-login-sheet" accessibilityViewIsModal>
            <View style={s.header}>
              <RuntimeLogo brand="antigravity" size={36} />
              <View style={s.copy}>
                <Text style={s.title} accessibilityRole="header">{t(complete ? 'agy.login.success' : isSwitch ? 'agy.login.switchTitle' : 'agy.login.title')}</Text>
                <Text style={s.subtitle} numberOfLines={1} ellipsizeMode="middle">{t('agy.login.target', { alias })}</Text>
                {!complete && currentAccount ? (
                  <Text testID="agy-login-current" style={s.subtitle} numberOfLines={2}>
                    {t('agy.login.current', { account: currentAccount })}
                  </Text>
                ) : null}
              </View>
              <Pressable testID="agy-login-cancel" accessibilityRole="button" accessibilityLabel={t('agy.login.cancel')}
                onPress={closeModal} hitSlop={5} style={({ pressed }) => [s.close, pressed && s.pressed]}>
                <Ionicons name="close" size={20} color={colors.textSecondary} />
              </Pressable>
            </View>
            {complete ? (
              <View style={s.footer} testID="agy-login-complete">
                <View style={s.row}>
                  <Ionicons name="checkmark-circle" size={22} color={colors.running} />
                  <Text accessibilityLiveRegion="polite" style={s.label}>{t('agy.login.confirmed')}</Text>
                </View>
                <Pressable testID="agy-login-finish" accessibilityRole="button" onPress={closeModal}
                  style={({ pressed }) => [s.primary, pressed && s.pressed]}>
                  <Text style={s.primaryText}>{t('agy.login.finish')}</Text>
                </Pressable>
              </View>
            ) : recovery === 'hub' ? (
              <HubLoginHelp upgrade={problem === 'agy.login.upgrade'} onClose={closeModal} />
            ) : (
              <>
                <ScrollView style={s.body} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
                  {stopped ? null : (
                    <>
                      <View style={s.group}>
                        <View style={s.row}>
                          <Text style={s.step}>1</Text>
                          <Text style={s.label}>{t(isSwitch ? 'agy.login.switchHint' : 'agy.login.hint')}</Text>
                        </View>
                        <Pressable testID="agy-login-url" accessibilityRole="link" disabled={!ready} onPress={visit}
                          style={({ pressed }) => [s.google, pressed && s.pressed]}>
                          {stage === 'start' ? <ActivityIndicator size="small" color={colors.textSecondary} /> :
                            <Ionicons name="logo-google" size={18} color={colors.text} />}
                          <Text style={s.googleLabel}>{t(stage === 'start' ? 'agy.login.loading' : 'agy.login.openUrl')}</Text>
                          {stage === 'start' ? null : <Ionicons name="open-outline" size={16} color={colors.textSecondary} />}
                        </Pressable>
                      </View>
                      <View style={s.group}>
                        <View style={s.row}>
                          <Text style={s.step}>2</Text>
                          <Text style={s.label}>{t('agy.login.code')}</Text>
                          {ready ? (
                            <Pressable accessibilityRole="button" testID="agy-login-renew" hitSlop={6}
                              onPress={begin} style={({ pressed }) => pressed && s.pressed}>
                              <Text style={s.renew}>{t('agy.login.retry')}</Text>
                            </Pressable>
                          ) : null}
                        </View>
                        <View style={[s.field, focused && s.active]}>
                          <TextInput testID="agy-login-code" editable={ready} value={code} secureTextEntry
                            autoCapitalize="none" autoCorrect={false} autoComplete="off" textContentType="none" spellCheck={false}
                            onChangeText={v => { setCode(v); setProblem(null); }} onSubmitEditing={submit} returnKeyType="done"
                            placeholder={t('agy.login.codePlaceholder')} placeholderTextColor={colors.textMuted}
                            accessibilityLabel={t('agy.login.code')} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
                            style={s.input} />
                          <Pressable testID="agy-login-clipboard" accessibilityRole="button" disabled={!ready}
                            accessibilityLabel={t(code ? 'agy.login.clear' : 'agy.login.paste')} onPress={code ? () => setCode('') : paste}
                            style={({ pressed }) => [s.clip, pressed && s.pressed]}>
                            <Ionicons name={code ? 'close-circle' : 'clipboard-outline'} size={18} color={colors.textSecondary} />
                          </Pressable>
                        </View>
                      </View>
                    </>
                  )}
                  {problem ? (
                    <View style={s.notice} testID="agy-login-error" accessibilityRole="alert">
                      <Ionicons name={dismiss ? 'information-circle-outline' : 'alert-circle-outline'} size={18} color={dismiss ? colors.textSecondary : colors.failed} />
                      <Text style={s.error}>{t(problem)}</Text>
                    </View>
                  ) : null}
                </ScrollView>
                <View style={s.footer}>
                  <Pressable testID={dismiss ? 'agy-login-dismiss' : retry ? 'agy-login-retry' : 'agy-login-submit'} accessibilityRole="button"
                    accessibilityState={{ disabled, busy: stage === 'submit' }}
                    disabled={disabled} onPress={dismiss ? closeModal : retry ? begin : submit}
                    style={({ pressed }) => [s.primary, dismiss && s.dismiss, disabled && s.disabled, pressed && s.pressed]}>
                    {stage === 'submit' ? <ActivityIndicator size="small" color={colors.textSecondary} /> : null}
                    <Text style={[s.primaryText, dismiss && s.dismissText, disabled && s.muted]}>
                      {t(actionLabel)}
                    </Text>
                  </Pressable>
                  {stopped ? null : (
                    <View style={s.privacy}>
                      <Ionicons name="lock-closed-outline" size={13} color={colors.textMuted} />
                      <Text style={s.privacyText}>{t('agy.login.privacy')}</Text>
                    </View>
                  )}
                </View>
              </>
            )}
          </View>
        </ModalKeyboardAvoider>
      </Modal>
    </>
  );
}

const makeStyles = (colors = appColors) => StyleSheet.create({
  btn: { marginTop: spacing.sm, alignSelf: 'flex-start', paddingHorizontal: spacing.md, paddingVertical: 8, borderRadius: radius.control, backgroundColor: colors.subtleFill },
  btnText: { color: colors.text, fontSize: 13, fontWeight: '600' },
  pressed: { opacity: 0.68 },
  sheet: { width: '100%', maxWidth: 424, maxHeight: '100%', alignSelf: 'center', borderRadius: radius.sheet, backgroundColor: colors.card, ...elevated('floating') },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 20, borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth },
  copy: { flex: 1, minWidth: 0, gap: 3 },
  title: { color: colors.text, fontSize: 18, lineHeight: 24, fontWeight: '600' },
  subtitle: { color: colors.textSecondary, fontSize: 13, lineHeight: 18 },
  close: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill, backgroundColor: colors.subtleFill },
  body: { flexGrow: 0, flexShrink: 1 },
  content: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 4, gap: 20 },
  group: { gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  step: { fontSize: 12, lineHeight: 21, minWidth: 21, textAlign: 'center', fontWeight: '600', color: colors.accent, backgroundColor: colors.tonalBg, borderRadius: radius.pill, overflow: 'hidden' },
  label: { flex: 1, color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  renew: { color: colors.accent, fontSize: 12, lineHeight: 20, fontWeight: '500' },
  google: { minHeight: 46, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, borderColor: colors.border, borderWidth: 1, borderRadius: radius.control },
  googleLabel: { color: colors.text, fontSize: 14, fontWeight: '500', flexShrink: 1 },
  field: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.border, borderRadius: radius.control, backgroundColor: colors.inputBg },
  active: { borderColor: colors.accent },
  input: { flex: 1, minWidth: 0, paddingLeft: 13, paddingVertical: 10, fontSize: 14, color: colors.text },
  clip: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  explanation: { gap: 6 },
  explanationTitle: { color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '600' },
  detail: { color: colors.textSecondary, fontSize: 14, lineHeight: 21 },
  command: { marginTop: 4, paddingLeft: 12, flexDirection: 'row', alignItems: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, backgroundColor: colors.inputBg, borderRadius: radius.control },
  commandText: { flex: 1, minWidth: 0, color: colors.text, fontSize: 13, lineHeight: 19, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8, padding: 20 },
  secondary: { flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, minHeight: 44, borderRadius: radius.control, borderColor: colors.border, borderWidth: 1, flexShrink: 1 },
  actionText: { color: colors.text, fontSize: 14, fontWeight: '500', flexShrink: 1 },
  dismiss: { minWidth: 76, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 15, borderRadius: radius.control, backgroundColor: colors.text },
  dismissText: { color: colors.card, fontSize: 14, fontWeight: '600' },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  error: { flex: 1, fontSize: 14, lineHeight: 20, color: colors.text },
  footer: { padding: 20, paddingBottom: 16, gap: 12 },
  primary: { minHeight: 46, borderRadius: radius.control, backgroundColor: colors.accent, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  primaryText: { color: colors.onAccent, fontSize: 15, fontWeight: '600' },
  disabled: { backgroundColor: colors.subtleFill },
  muted: { color: colors.textMuted },
  privacy: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 },
  privacyText: { flexShrink: 1, fontSize: 12, lineHeight: 17, color: colors.textSecondary },
});
const useStyles = chatStyles(({ colors }) => makeStyles(colors));
let appStyles = makeStyles();
onThemeChange(() => { appStyles = makeStyles(); });
