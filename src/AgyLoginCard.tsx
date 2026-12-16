// 登录只在节点声明 agy_login_capable 时可用。授权码经 Hub 转发给这台节点一次，不经过对话模型、不落日志。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Text, TextInput } from './ui-text';
import { fetchAgyLoginResult, startAgyLogin, submitAgyLoginCode, type HubConfig } from './api';
import { agyLoginProblem, agyLoginSession, type AgyLoginSession } from './agy-login-model';
import type { AgyLoginDisplayState } from './chat-info-model';
import { useTranslation } from './i18n-react';
import './i18n-chat';
import { colors, onThemeChange, radius, spacing } from './theme';
import { elevated } from './elevation';
import { Ionicons } from './icons';
import RuntimeLogo from './RuntimeLogo';
import { openExternal } from './open-external';
import { useModalSafePadding } from './safe-area-runtime';
import ModalKeyboardAvoider from './ModalKeyboardAvoider';

const POLL_MS = 1500;
type ToolResponse = Awaited<ReturnType<typeof fetchAgyLoginResult>>;
const value = (r: ToolResponse) => r.kind === 'payload' ? r.payload : r;
type Problem = ReturnType<typeof agyLoginProblem> | 'agy.login.openFailed' | 'agy.login.pasteFailed';

export default function AgyLoginCard({
  cfg, alias, nodeId, loginState, hideTrigger, open: controlledOpen, onClose, onDone,
}: {
  cfg: HubConfig;
  alias: string;
  nodeId?: string;
  loginState?: AgyLoginDisplayState | null;
  hideTrigger?: boolean;
  open?: boolean;
  onClose?: () => void;
  onDone?: () => void;
}) {
  const { t } = useTranslation();
  const safe = useModalSafePadding('fullScreen');
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const isSwitch = loginState === 'logged_in';
  const [stage, setStage] = useState<'start' | 'idle' | 'submit'>('idle');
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

  const waitResult = useCallback(async (id: string, seq: number) => {
    const end = Date.now() + 60_000;
    while (run.current === seq && Date.now() < end) {
      const reply = await fetchAgyLoginResult(hub, id);
      if (run.current !== seq) return null;
      const result = value(reply);
      if (!(reply.kind === 'error' && reply.transient) &&
          (result?.error || (result?.status && !['pending', 'in_progress'].includes(result.status)))) return result;
      await new Promise(resolve => setTimeout(resolve, POLL_MS));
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
      if (sent?.request_id && result?.status === 'done') {
        closeModal(); onDone?.();
        return;
      }
      setProblem(agyLoginProblem(result?.error, 'submit'));
    } catch {
      if (seq === run.current) setProblem('agy.login.submitFailed');
    } finally {
      // The CLI consumes a login on submission. Never replay a code or offer a spent link.
      if (seq === run.current) { busy.current = false; setStage('idle'); setSession(null); }
    }
  };

  const ready = !!session && stage === 'idle';
  const canSubmit = ready && !!code.trim();
  const retry = !session && stage === 'idle' && !!problem;
  return (
    <>
      {hideTrigger ? null : (
        <Pressable testID="agy-login-open" accessibilityRole="button" onPress={() => setInternalOpen(true)}
          style={({ pressed }) => [s.btn, pressed && s.pressed]}>
          <Text style={s.btnText}>{t(isSwitch ? 'agy.login.switchOpen' : 'agy.login.open')}</Text>
        </Pressable>
      )}
      <Modal visible={open} transparent animationType="fade" onRequestClose={closeModal}>
        <ModalKeyboardAvoider scrim="rgba(0,0,0,0.40)" style={{
          justifyContent: 'center', paddingTop: (safe.paddingTop ?? 0) + spacing.md,
          paddingBottom: (safe.paddingBottom ?? 0) + spacing.md,
          paddingLeft: (safe.paddingLeft ?? 0) + spacing.md, paddingRight: (safe.paddingRight ?? 0) + spacing.md,
        }}>
          <View style={s.sheet} testID="agy-login-sheet" accessibilityViewIsModal>
            <View style={s.header}>
              <RuntimeLogo brand="antigravity" size={36} />
              <View style={s.copy}>
                <Text style={s.title} accessibilityRole="header">{t(isSwitch ? 'agy.login.switchTitle' : 'agy.login.title')}</Text>
                <Text style={s.subtitle} numberOfLines={1} ellipsizeMode="middle">{t('agy.login.target', { alias })}</Text>
              </View>
              <Pressable testID="agy-login-cancel" accessibilityRole="button" accessibilityLabel={t('agy.login.cancel')}
                onPress={closeModal} hitSlop={5} style={({ pressed }) => [s.close, pressed && s.pressed]}>
                <Ionicons name="close" size={20} color={colors.textSecondary} />
              </Pressable>
            </View>
            <ScrollView style={s.body} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
              {retry ? null : (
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
                  <Ionicons name="alert-circle-outline" size={18} color={colors.failed} />
                  <Text style={s.error}>{t(problem)}</Text>
                </View>
              ) : null}
            </ScrollView>
            <View style={s.footer}>
              <Pressable testID={retry ? 'agy-login-retry' : 'agy-login-submit'} accessibilityRole="button"
                accessibilityState={{ disabled: !retry && !canSubmit, busy: stage === 'submit' }}
                disabled={!retry && !canSubmit} onPress={retry ? begin : submit}
                style={({ pressed }) => [s.primary, !retry && !canSubmit && s.disabled, pressed && s.pressed]}>
                {stage === 'submit' ? <ActivityIndicator size="small" color={colors.textSecondary} /> : null}
                <Text style={[s.primaryText, !retry && !canSubmit && s.muted]}>
                  {t(retry ? 'agy.login.retry' : stage === 'submit' ? 'agy.login.verifying' : isSwitch ? 'agy.login.switchSubmit' : 'agy.login.submit')}
                </Text>
              </Pressable>
              <View style={s.privacy}>
                <Ionicons name="lock-closed-outline" size={13} color={colors.textMuted} />
                <Text style={s.privacyText}>{t('agy.login.privacy')}</Text>
              </View>
            </View>
          </View>
        </ModalKeyboardAvoider>
      </Modal>
    </>
  );
}

const makeStyles = () => StyleSheet.create({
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
let s = makeStyles();
onThemeChange(() => { s = makeStyles(); });
