// #6938 (parent #6927 / #6925) — First-run beginner two-choice & Official ANet Cloud 1-step sign-up UI.
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import { EntryFrame } from './EntryGuide';
import MobilePairModal from './MobilePairModal';
import PreloginUpdateCheck from './PreloginUpdateCheck';
import { useTranslation } from './i18n-react';
import './i18n-onboarding-cloud';
import { colors, mixHex, onThemeChange, radius, themeMode } from './theme';
import { buttonStyle, buttonTextStyle } from './elevation';
import { layoutOs } from './safe-area-runtime';
import { rootDirectContentInsets } from './modal-safe-area';
import {
  clampPasswordSelection, measurePasswordWrapWidth, passwordInputPlatformStyle,
  passwordInputPointerEvents, passwordInputWidthStyle, passwordRevealInputProps, type PasswordRevealSelection,
} from './password-input-props';
import { appFetch } from './app-fetch';
import { fetchNetworkId, login, type HubConfig } from './api';
import { clientLabelForLogin } from './login-sessions';
import { tauriShellPlatform } from './window-shell';
import { APP_VERSION } from './version';
import { weakPasswordFlags } from './weak-password-flag';
import { loginFailureCopy, type LoginFailureKind } from './login-flow';
import { maskUrlsInText } from './mask-hub-address';
import {
  CLOUD_HUB_URL, createInitialOnboardingState, describeOnboardingError, onboardingOptionsFor,
  probeCloudCapabilities, reduceOnboardingChoice, submitCloudRegister,
  type HubCapabilities, type OnboardingErrorCode, type OnboardingPlatform,
} from './onboarding-hub-choice';

export interface CloudQuickEntryProps {
  platform: OnboardingPlatform;
  localBusy?: boolean;
  localStage?: 'preparing' | 'starting' | 'migrating' | 'daemon' | null;
  localError?: string | null;
  onStartLocal?: () => Promise<void>;
  onMobileScan?: () => void;
  onCloudLogin: (cfg: HubConfig) => Promise<void>;
  onOpenCustomLogin: () => void;
}

const AlertBanner = ({ testID, icon = 'alert-circle-outline', title, guidance }: { testID?: string; icon?: 'alert-circle-outline' | 'information-circle-outline'; title: string; guidance?: string }) => (
  <View testID={testID} accessibilityRole="alert" style={styles.errorBox}>
    <Ionicons name={icon} size={18} color={themeMode() === 'light' ? '#b91c1c' : '#f87171'} />
    <View style={styles.errorCopy}>
      <Text style={styles.errorTitle}>{title}</Text>
      {guidance ? <Text style={styles.errorNext}>{guidance}</Text> : null}
    </View>
  </View>
);

export function CloudQuickEntry({
  platform, localBusy = false, localStage = null, localError = null,
  onStartLocal, onMobileScan, onCloudLogin, onOpenCustomLogin,
}: CloudQuickEntryProps) {
  const { t, language } = useTranslation();
  const lang: 'zh' | 'en' = language === 'en' ? 'en' : 'zh';
  const [state, setState] = useState(() => createInitialOnboardingState(platform));
  const [pairModalOpen, setPairModalOpen] = useState(false);
  const [capabilities, setCapabilities] = useState<HubCapabilities | null>(null);
  const [username, setUsername] = useState(''), [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false), [focused, setFocused] = useState<'username' | 'password'>();
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [passwordWrapWidth, setPasswordWrapWidth] = useState(0), [passwordResetEpoch, setPasswordResetEpoch] = useState(0);
  const [errorMeta, setErrorMeta] = useState<{ validationKey?: string; loginKind?: LoginFailureKind } | null>(null);
  const wasBusyRef = useRef(false), restorePasswordFocusRef = useRef(false);
  const passwordSelectionRef = useRef<PasswordRevealSelection | null>(null), passwordInputRef = useRef<TextInput>(null);
  const safeInsets = rootDirectContentInsets(layoutOs(), useSafeAreaInsets());
  const clientLabel = clientLabelForLogin({ os: Platform.OS, shell: tauriShellPlatform(Platform.OS), version: APP_VERSION });
  const { inputKey: pwKey, ...pwProps } = passwordRevealInputProps(Platform.OS, passwordVisible, 'cloud-password', passwordResetEpoch);

  useEffect(() => { if (Platform.OS === 'android' && wasBusyRef.current && !busy) setPasswordResetEpoch(e => e + 1); wasBusyRef.current = busy; }, [busy]);
  useEffect(() => {
    if (Platform.OS !== 'android' || !restorePasswordFocusRef.current) return;
    restorePasswordFocusRef.current = false;
    const target = clampPasswordSelection(passwordSelectionRef.current, password.length);
    const frame = requestAnimationFrame(() => {
      const input = passwordInputRef.current; if (!input) return;
      input.focus(); setFocused('password'); input.setSelection?.(target.start, target.end);
    });
    return () => cancelAnimationFrame(frame);
  }, [passwordVisible]);
  useEffect(() => {
    if (state.step !== 'cloud_auth') return;
    let alive = true;
    void probeCloudCapabilities(CLOUD_HUB_URL, appFetch).then(cap => { if (alive && cap) setCapabilities(cap); });
    return () => { alive = false; };
  }, [state.step]);

  const clearAuthError = () => { setErrorMeta(null); if (state.errorCode) setState(s => reduceOnboardingChoice(s, { type: 'clear_error' })); };
  const registering = state.cloudMode === 'register';
  const registrationClosed = registering && capabilities?.self_register === false;
  const ready = !!username.trim() && !!password && !busy && !registrationClosed;
  const localStatusText = t(localStage === 'migrating' ? 'onboarding.cloud.stageMigrating'
    : localStage === 'starting' ? 'onboarding.cloud.stageStarting'
      : localStage === 'daemon' ? 'onboarding.cloud.stageDaemon' : 'onboarding.cloud.stagePreparing');

  const handleSubmitCloud = async () => {
    if (!ready) return;
    clearAuthError(); setBusy(true);
    try {
      if (registering) {
        const res = await submitCloudRegister({ username, password, clientLabel, fetcher: appFetch, resolveNetworkId: fetchNetworkId });
        if (res.ok) await onCloudLogin(res.cfg);
        else { setErrorMeta({ validationKey: res.validationKey }); setState(s => reduceOnboardingChoice(s, { type: 'set_error', code: res.code, retryAfterMs: res.retryAfterMs })); }
      } else {
        const res = await login(CLOUD_HUB_URL, username.trim(), password, clientLabel);
        if (res.ok) { await weakPasswordFlags.recordLogin(res.cfg, res.mustChangePassword).catch(() => {}); await onCloudLogin(res.cfg); }
        else {
          const code: OnboardingErrorCode = res.kind === 'unreachable' ? 'network_unreachable'
            : res.kind === 'rate-limited' || res.kind === 'login-locked' ? 'rate_limited' : 'unknown';
          setErrorMeta({ loginKind: res.kind });
          setState(s => reduceOnboardingChoice(s, { type: 'set_error', code, retryAfterMs: res.retryAfterMs }));
        }
      }
    } catch { setState(s => reduceOnboardingChoice(s, { type: 'set_error', code: 'unknown' })); } finally { setBusy(false); }
  };

  const errorDisplay = errorMeta?.validationKey ? { title: t(errorMeta.validationKey), guidance: '' }
    : errorMeta?.loginKind ? (() => { const c = loginFailureCopy(errorMeta.loginKind, lang === 'en', state.retryAfterMs); return { title: c.what, guidance: c.next }; })()
      : state.errorCode ? describeOnboardingError(state.errorCode, lang, { retryAfterMs: state.retryAfterMs }) : null;

  const backButton = state.step !== 'choose' ? (
    <Pressable testID="cloud-entry-back" accessibilityRole="button" accessibilityLabel={t('onboarding.cloud.back')} disabled={busy}
      style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
      onPress={() => { clearAuthError(); setState(s => reduceOnboardingChoice(s, { type: 'back' })); }}>
      <Ionicons name="arrow-back" size={16} color={colors.textSecondary} />
      <Text style={styles.backText}>{t('onboarding.cloud.back')}</Text>
    </Pressable>
  ) : undefined;

  return (
    <KeyboardAvoidingView
      style={[styles.root, { paddingLeft: 16 + safeInsets.paddingLeft, paddingRight: 16 + safeInsets.paddingRight, paddingBottom: (layoutOs() === 'android' ? 24 : 0) + safeInsets.paddingBottom }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      testID={state.step === 'choose' ? 'first-run-local-hub' : 'cloud-quick-entry'}>
      <ScrollView style={styles.scrollView} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <EntryFrame page={state.step === 'cloud_auth' ? (registering ? 'register' : 'login') : 'welcome'} busy={busy || localBusy} back={backButton}>
          {state.step === 'choose' ? (
            <View style={styles.section} testID="cloud-quick-entry">
              <View style={styles.heading}>
                <Text style={styles.title}>{t('onboarding.cloud.title')}</Text>
                <Text style={styles.subtitle}>{t('onboarding.cloud.subtitle')}</Text>
              </View>
              {localError ? <AlertBanner title={maskUrlsInText(localError)} /> : null}
              {onboardingOptionsFor(platform).map(opt => {
                const isCloud = opt.choice === 'cloud', isDesktopLocal = opt.actionKind === 'start_local_hub';
                const disabled = localBusy || (isDesktopLocal && !onStartLocal);
                return (
                  <View key={opt.choice} testID={isCloud ? 'onboarding-option-cloud-wrap' : 'onboarding-option-local'}>
                  <Pressable testID={isCloud ? 'onboarding-option-cloud' : 'entry-local'}
                    accessibilityRole="button" disabled={disabled}
                    style={({ pressed }) => [styles.optionCard, isCloud ? styles.optionPrimary : styles.optionSecondary, pressed && styles.pressed, disabled && !localBusy && styles.disabled]}
                    onPress={() => {
                      if (isCloud) { setState(s => reduceOnboardingChoice(s, { type: 'select', choice: 'cloud' })); return; }
                      if (isDesktopLocal) { void onStartLocal?.(); return; }
                      if (onMobileScan) { onMobileScan(); return; }
                      setPairModalOpen(true);
                    }}>
                    {isDesktopLocal && localBusy ? (
                      <View style={styles.busyRow} testID={`local-hub-stage-${localStage ?? 'preparing'}`} accessibilityLiveRegion="polite">
                        <ActivityIndicator color={colors.accent} /><Text style={styles.optionTitle}>{localStatusText}</Text>
                      </View>
                    ) : (
                      <>
                        <View style={[styles.optionIcon, isCloud ? styles.iconPrimary : styles.iconSecondary]}>
                          <Ionicons name={isCloud ? 'cloud-outline' : isDesktopLocal ? 'laptop-outline' : 'qr-code-outline'} size={20} color={isCloud ? colors.onAccent : colors.accent} />
                        </View>
                        <View style={styles.optionCopy}>
                          <View style={styles.optionTitleRow}>
                            <Text style={styles.optionTitle}>{t(isCloud ? 'onboarding.cloud.optionCloudTitle' : isDesktopLocal ? 'onboarding.cloud.optionLocalDesktopTitle' : 'onboarding.cloud.optionLocalMobileTitle')}</Text>
                            {opt.recommended ? <View style={styles.badge}><Text style={styles.badgeText}>{t('onboarding.cloud.recommended')}</Text></View> : null}
                          </View>
                          <Text style={styles.optionDetail}>{t(isCloud ? 'onboarding.cloud.optionCloudDetail' : isDesktopLocal ? 'onboarding.cloud.optionLocalDesktopDetail' : 'onboarding.cloud.optionLocalMobileDetail')}</Text>
                        </View>
                        <Ionicons name="arrow-forward" size={18} color={isCloud ? colors.accent : colors.textSecondary} />
                      </>
                    )}
                  </Pressable>
                  </View>
                );
              })}
              {localStage === 'daemon' ? <Text testID="local-hub-daemon-note" style={styles.subtitle}>{t('onboarding.cloud.daemonNote')}</Text> : null}
              <View testID="onboarding-advanced-toggle">
                <Pressable testID="entry-remote" accessibilityRole="button" accessibilityState={{ expanded: state.advancedExpanded }}
                  disabled={localBusy} style={({ pressed }) => [styles.advancedBtn, pressed && styles.pressed]}
                  onPress={() => { setState(s => reduceOnboardingChoice(s, { type: 'select', choice: 'custom' })); onOpenCustomLogin(); }}>
                  <Text style={styles.advancedText}>{t('onboarding.cloud.advancedToggle')}</Text>
                  <View style={styles.advancedTag}><Text style={styles.advancedTagText}>{t('onboarding.cloud.advancedTag')}</Text></View>
                  <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
                </Pressable>
              </View>
              <PreloginUpdateCheck />
            </View>
          ) : state.step === 'cloud_auth' ? (
            <View style={styles.section} testID="cloud-auth-form">
              <View style={styles.heading}>
                <View style={styles.cloudBadge} testID="cloud-locked-badge">
                  <Ionicons name="shield-checkmark-outline" size={15} color={colors.accent} />
                  <Text style={styles.cloudBadgeText}>{t('onboarding.cloud.lockedCloudBadge')}</Text>
                </View>
                <Text style={styles.title}>{t(registering ? 'onboarding.cloud.registerTitle' : 'onboarding.cloud.loginTitle')}</Text>
                <Text style={styles.subtitle}>{t(registering ? 'onboarding.cloud.registerSubtitle' : 'onboarding.cloud.loginSubtitle')}</Text>
              </View>
              {registrationClosed ? <AlertBanner testID="cloud-registration-closed" icon="information-circle-outline" title={t('onboarding.cloud.registrationPaused')} /> : null}
              <View style={styles.field}>
                <Text style={styles.label}>{t('onboarding.cloud.usernameLabel')}</Text>
                <View testID="cloud-entry-username" style={[styles.inputShell, focused === 'username' && styles.focused]}>
                  <Ionicons name="person-outline" size={18} color={colors.textMuted} />
                  <TextInput style={styles.input} value={username} editable={!busy} autoCapitalize="none" autoCorrect={false}
                    placeholder={t(registering ? 'onboarding.cloud.usernamePlaceholder' : 'onboarding.cloud.usernameLoginPlaceholder')}
                    placeholderTextColor={colors.textMuted} accessibilityLabel={t('onboarding.cloud.usernameLabel')}
                    returnKeyType="next" onSubmitEditing={() => passwordInputRef.current?.focus()}
                    onFocus={() => setFocused('username')} onBlur={() => setFocused(undefined)}
                    onChangeText={v => { clearAuthError(); setUsername(v); }} />
                </View>
              </View>
              <View style={styles.field}>
                <Text style={styles.label}>{t('onboarding.cloud.passwordLabel')}</Text>
                <View testID="cloud-entry-password" style={[styles.inputShell, focused === 'password' && styles.focused]} pointerEvents={passwordInputPointerEvents(busy)}>
                  <Ionicons name="lock-closed-outline" size={18} color={colors.textMuted} />
                  <View style={styles.inputWrap} onLayout={e => { const w = measurePasswordWrapWidth(e.nativeEvent.layout.width); if (w > 0) setPasswordWrapWidth(p => (p === w ? p : w)); }}>
                    <TextInput ref={passwordInputRef} key={pwKey} style={[styles.passwordInput, passwordInputWidthStyle(passwordWrapWidth)]}
                      value={password} secureTextEntry={!passwordVisible} placeholderTextColor={colors.textMuted}
                      placeholder={t(registering ? 'onboarding.cloud.passwordPlaceholder' : 'onboarding.cloud.passwordLoginPlaceholder')}
                      accessibilityLabel={t('onboarding.cloud.passwordLabel')} {...pwProps}
                      onFocus={() => setFocused('password')} onBlur={() => { if (!restorePasswordFocusRef.current) setFocused(undefined); }}
                      onSelectionChange={e => { passwordSelectionRef.current = e.nativeEvent.selection; }}
                      onChangeText={v => { if (busy) return; clearAuthError(); setPassword(v); }} />
                  </View>
                  <Pressable testID="cloud-password-toggle" accessibilityRole="button" disabled={busy} style={styles.eyeButton}
                    accessibilityLabel={t(passwordVisible ? 'onboarding.cloud.hidePassword' : 'onboarding.cloud.showPassword')}
                    onPress={() => { if (Platform.OS === 'android' && focused === 'password') restorePasswordFocusRef.current = true; setPasswordVisible(v => !v); }}>
                    <Ionicons name={passwordVisible ? 'eye-off-outline' : 'eye-outline'} size={19} color={colors.textSecondary} />
                  </Pressable>
                </View>
              </View>
              {errorDisplay ? <AlertBanner testID={`cloud-auth-error-${state.errorCode ?? 'unknown'}`} title={errorDisplay.title} guidance={errorDisplay.guidance} /> : null}
              <Pressable testID="cloud-auth-submit" accessibilityRole="button" disabled={!ready}
                style={({ pressed }) => [styles.primaryBtn, !ready && styles.inactiveBtn, pressed && styles.pressed]}
                onPress={() => { void handleSubmitCloud(); }}>
                {busy ? <View style={styles.busyRow} testID="cloud-auth-busy"><ActivityIndicator color={colors.onAccent} /><Text style={styles.primaryText}>{t('onboarding.cloud.connecting')}</Text></View>
                  : <Text style={[styles.primaryText, !ready && styles.primaryTextDisabled]}>{t(registering ? 'onboarding.cloud.registerSubmit' : 'onboarding.cloud.loginSubmit')}</Text>}
              </Pressable>
              <Pressable testID="cloud-auth-mode-toggle" accessibilityRole="button" disabled={busy}
                style={({ pressed }) => [styles.modeToggle, pressed && styles.pressed]}
                onPress={() => { clearAuthError(); setState(s => reduceOnboardingChoice(s, { type: 'set_cloud_mode', mode: registering ? 'login' : 'register' })); }}>
                <Text style={styles.linkText}>{t(registering ? 'onboarding.cloud.switchToLogin' : 'onboarding.cloud.switchToRegister')}</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.section} testID="mobile-scan-fallback">
              <View style={styles.heading}>
                <Text style={styles.title}>{t('onboarding.cloud.mobileScanTitle')}</Text>
                <Text style={styles.subtitle}>{t('onboarding.cloud.mobileScanDetail')}</Text>
              </View>
              <Pressable testID="mobile-scan-manual-entry" accessibilityRole="button" style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]} onPress={onOpenCustomLogin}>
                <Text style={styles.primaryText}>{t('onboarding.cloud.mobileScanManual')}</Text>
              </Pressable>
            </View>
          )}
        </EntryFrame>
      </ScrollView>
      <MobilePairModal
        visible={pairModalOpen}
        onClose={() => setPairModalOpen(false)}
        onPaired={onCloudLogin}
        onOpenManualLogin={() => { setPairModalOpen(false); onOpenCustomLogin(); }}
      />
    </KeyboardAvoidingView>
  );
}

const makeStyles = () => StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' },
  scrollView: { width: '100%' },
  scrollContent: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 18, paddingHorizontal: 4 },
  section: { gap: 14, width: '100%' }, heading: { gap: 6 }, field: { gap: 5 },
  title: { color: colors.text, fontSize: 24, lineHeight: 32, fontWeight: '600', letterSpacing: -0.4 },
  subtitle: { color: colors.textSecondary, fontSize: 14, lineHeight: 21 },
  optionCard: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 76, padding: 14, borderRadius: radius.control, borderWidth: 1 },
  optionPrimary: { backgroundColor: colors.tonalBg, borderColor: mixHex(colors.card, colors.accent, 0.5) },
  optionSecondary: { backgroundColor: colors.card, borderColor: colors.border },
  optionIcon: { width: 40, height: 40, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  iconPrimary: { backgroundColor: colors.accent }, iconSecondary: { backgroundColor: colors.tonalBg },
  optionCopy: { flex: 1, minWidth: 0, gap: 4 }, optionTitleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  optionTitle: { color: colors.text, fontSize: 15, lineHeight: 21, fontWeight: '600', flexShrink: 1 },
  optionDetail: { color: colors.textSecondary, fontSize: 13, lineHeight: 19 },
  badge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: colors.card, borderWidth: 1, borderColor: mixHex(colors.card, colors.accent, 0.35) },
  badgeText: { color: colors.accent, fontSize: 11, fontWeight: '600' },
  advancedBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, paddingHorizontal: 12, borderRadius: radius.control },
  advancedText: { color: colors.textSecondary, fontSize: 13, fontWeight: '500' },
  advancedTag: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: radius.pill, backgroundColor: colors.subtleFill },
  advancedTagText: { color: colors.textSecondary, fontSize: 11, fontWeight: '600' },
  backBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 44, paddingRight: 8 },
  backText: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
  cloudBadge: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill, backgroundColor: colors.tonalBg },
  cloudBadgeText: { color: colors.accent, fontSize: 12, fontWeight: '600' },
  label: { color: colors.textSecondary, fontSize: 12, fontWeight: '600', marginLeft: 2 },
  inputShell: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, borderRadius: radius.control, backgroundColor: colors.inputBg, borderWidth: 1, borderColor: colors.border },
  focused: { borderColor: colors.accent }, inputWrap: { flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0, overflow: 'hidden' },
  input: { flex: 1, minWidth: 0, color: colors.text, fontSize: 14, paddingVertical: Platform.OS === 'android' ? 8 : 10, ...(Platform.OS === 'web' ? { outlineWidth: 0 } : {}) },
  passwordInput: { minWidth: 0, color: colors.text, fontSize: 14, paddingVertical: Platform.OS === 'android' ? 8 : 10, ...passwordInputPlatformStyle(Platform.OS), ...(Platform.OS === 'web' ? { outlineWidth: 0 } : {}) },
  eyeButton: { minWidth: 44, minHeight: 44, marginRight: -10, flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
  primaryBtn: { ...buttonStyle('primary'), minHeight: 44 }, inactiveBtn: { backgroundColor: colors.border },
  primaryText: { ...buttonTextStyle('primary') }, primaryTextDisabled: { color: colors.textMuted },
  modeToggle: { alignSelf: 'center', justifyContent: 'center', minHeight: 44, paddingHorizontal: 12 },
  linkText: { color: colors.accent, fontSize: 13, fontWeight: '600' }, busyRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  errorBox: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, padding: 11, borderRadius: radius.control, backgroundColor: themeMode() === 'light' ? '#fff1f2' : '#291417', borderWidth: 1, borderColor: themeMode() === 'light' ? '#fecdd3' : '#552329' },
  errorCopy: { flex: 1, minWidth: 0 },
  errorTitle: { color: themeMode() === 'light' ? '#b91c1c' : '#f87171', fontSize: 13, lineHeight: 18, fontWeight: '600' },
  errorNext: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, marginTop: 2 },
  pressed: { opacity: 0.85 }, disabled: { opacity: 0.6 },
});
let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });

export default CloudQuickEntry;
