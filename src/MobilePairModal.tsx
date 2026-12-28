// #6946 (parent #6926 / #6925) — Mobile QR camera scanner & short-link pair-code redemption modal.
import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import DialogFrame from './DialogFrame';
import { useTranslation } from './i18n-react';
import './i18n-onboarding-cloud';
import { colors, onThemeChange, radius, themeMode } from './theme';
import { buttonStyle, buttonTextStyle } from './elevation';
import { appFetch } from './app-fetch';
import { fetchNetworkId, type HubConfig } from './api';
import { clientLabelForLogin } from './login-sessions';
import { tauriShellPlatform } from './window-shell';
import { APP_VERSION } from './version';
import { createScanDedupeGuard, describePairRedeemError, redeemPairUri } from './mobile-pair-redeem';

type CameraPermissionState = { granted: boolean; canAskAgain?: boolean } | null;
type ExpoCameraModule = {
  CameraView: ComponentType<{
    style?: unknown;
    facing?: 'back' | 'front';
    barcodeScannerSettings?: { barcodeTypes: string[] };
    onBarcodeScanned?: (event: { data?: string }) => void;
  }>;
  useCameraPermissions: () => [CameraPermissionState, () => Promise<unknown>];
};

function loadExpoCamera(): ExpoCameraModule | null {
  if (Platform.OS === 'web') return null;
  try {
    const mod = require('expo-camera') as Partial<ExpoCameraModule> | null;
    return mod && mod.CameraView && typeof mod.useCameraPermissions === 'function' ? (mod as ExpoCameraModule) : null;
  } catch {
    return null;
  }
}

function NativeQrScanner({
  cameraMod, busy, onScanned,
}: {
  cameraMod: ExpoCameraModule;
  busy: boolean;
  onScanned: (raw: string) => void;
}) {
  const { t } = useTranslation();
  const [perm, requestPerm] = cameraMod.useCameraPermissions();
  const CameraView = cameraMod.CameraView;

  if (!perm) {
    return <View style={styles.cameraFallback}><ActivityIndicator color={colors.accent} /></View>;
  }
  if (!perm.granted) {
    const blocked = perm.canAskAgain === false;
    return (
      <View testID="mobile-pair-permission-box" style={styles.cameraFallback}>
        <Ionicons name="camera-outline" size={28} color={colors.accent} />
        <Text style={styles.hint}>{t(blocked ? 'onboarding.pair.permissionDenied' : 'onboarding.pair.permissionNeeded')}</Text>
        <Pressable testID="mobile-pair-request-camera" accessibilityRole="button"
          style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
          onPress={() => { if (blocked) void Linking.openSettings().catch(() => {}); else void requestPerm().catch(() => {}); }}>
          <Text style={styles.secondaryText}>{t(blocked ? 'onboarding.pair.openSettings' : 'onboarding.pair.grantCamera')}</Text>
        </Pressable>
      </View>
    );
  }
  return (
    <View testID="mobile-pair-camera-view" style={styles.cameraBox}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={busy ? undefined : (event: { data?: string }) => { if (typeof event?.data === 'string' && event.data) onScanned(event.data); }}
      />
      <View style={styles.reticleWrap} pointerEvents="none">
        <View style={styles.reticle} />
      </View>
    </View>
  );
}

export interface MobilePairModalProps {
  visible: boolean;
  onClose: () => void;
  onPaired: (cfg: HubConfig) => Promise<void>;
  onOpenManualLogin: () => void;
}

export function MobilePairModal({ visible, onClose, onPaired, onOpenManualLogin }: MobilePairModalProps) {
  const { t, language } = useTranslation();
  const lang: 'zh' | 'en' = language === 'en' ? 'en' : 'zh';
  const cameraMod = useMemo(() => (visible ? loadExpoCamera() : null), [visible]);
  const [uriInput, setUriInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ title: string; guidance: string } | null>(null);
  const scanGuardRef = useRef(createScanDedupeGuard());
  const clientLabel = clientLabelForLogin({ os: Platform.OS, shell: tauriShellPlatform(Platform.OS), version: APP_VERSION });
  const clientKind = Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web';

  useEffect(() => {
    if (visible) { scanGuardRef.current.release(); setErr(null); setBusy(false); }
  }, [visible]);

  if (!visible) return null;

  const redeem = async (raw: string) => {
    if (!scanGuardRef.current.tryAcquire(raw)) return;
    setErr(null); setBusy(true);
    try {
      const res = await redeemPairUri(raw, { clientLabel, clientKind, fetcher: appFetch, resolveNetworkId: fetchNetworkId });
      if (res.ok) {
        await onPaired({
          serverUrl: res.hub_url,
          token: res.token,
          username: res.user.username,
          ...(res.user.display_name ? { displayName: res.user.display_name } : {}),
          ...(res.network_id ? { networkId: res.network_id } : {}),
        });
        onClose();
      } else {
        setErr(describePairRedeemError(res, lang));
        scanGuardRef.current.release();
      }
    } catch {
      setErr(describePairRedeemError({ ok: false, code: 'network_error', status: 0 }, lang));
      scanGuardRef.current.release();
    } finally {
      setBusy(false);
    }
  };

  const handlePaste = async () => {
    try {
      const clip = await Clipboard.getStringAsync();
      if (clip && clip.trim()) { setErr(null); setUriInput(clip.trim()); }
    } catch { /* ignore clipboard unavailability */ }
  };

  const ready = !!uriInput.trim() && !busy;

  return (
    <DialogFrame
      title={t('onboarding.pair.title')}
      closeLabel={t('onboarding.pair.close')}
      onClose={onClose}
      bottomSheet={Platform.OS !== 'web'}
      compact
      trapFocus
      testID="mobile-pair-modal"
      footer={(
        <View style={styles.footerCol}>
          <Pressable testID="mobile-pair-submit" accessibilityRole="button" disabled={!ready}
            style={({ pressed }) => [styles.primaryBtn, !ready && styles.inactiveBtn, pressed && styles.pressed]}
            onPress={() => { void redeem(uriInput); }}>
            {busy ? (
              <View style={styles.busyRow} testID="mobile-pair-busy">
                <ActivityIndicator color={colors.onAccent} />
                <Text style={styles.primaryText}>{t('onboarding.pair.connecting')}</Text>
              </View>
            ) : (
              <Text style={[styles.primaryText, !ready && styles.primaryTextDisabled]}>{t('onboarding.pair.connectSubmit')}</Text>
            )}
          </Pressable>
          <Pressable testID="mobile-pair-manual-hub" accessibilityRole="button" disabled={busy}
            style={({ pressed }) => [styles.ghostBtn, pressed && styles.pressed]} onPress={onOpenManualLogin}>
            <Text style={styles.ghostText}>{t('onboarding.pair.manualHub')}</Text>
          </Pressable>
        </View>
      )}
    >
      {cameraMod ? (
        <>
          <NativeQrScanner cameraMod={cameraMod} busy={busy} onScanned={raw => { setUriInput(raw); void redeem(raw); }} />
          <Text style={styles.hint}>{t('onboarding.pair.scanHint')}</Text>
        </>
      ) : (
        <View testID="mobile-pair-camera-unavailable" style={styles.cameraFallback}>
          <Ionicons name="qr-code-outline" size={28} color={colors.accent} />
          <Text style={styles.hint}>{t('onboarding.pair.cameraUnavailable')}</Text>
        </View>
      )}

      {err ? (
        <View testID="mobile-pair-error" accessibilityRole="alert" style={styles.errorBox}>
          <Ionicons name="alert-circle-outline" size={18} color={themeMode() === 'light' ? '#b91c1c' : '#f87171'} />
          <View style={styles.errorCopy}>
            <Text style={styles.errorTitle}>{err.title}</Text>
            <Text style={styles.errorNext}>{err.guidance}</Text>
          </View>
        </View>
      ) : null}

      <View style={styles.field}>
        <View style={styles.labelRow}>
          <Text style={styles.label}>{t('onboarding.pair.pasteLabel')}</Text>
          <Pressable testID="mobile-pair-paste" accessibilityRole="button" disabled={busy}
            style={({ pressed }) => [styles.inlineBtn, pressed && styles.pressed]} onPress={() => { void handlePaste(); }}>
            <Ionicons name="clipboard-outline" size={15} color={colors.accent} />
            <Text style={styles.linkText}>{t('onboarding.pair.pasteBtn')}</Text>
          </Pressable>
        </View>
        <View style={styles.inputShell}>
          <Ionicons name="link-outline" size={18} color={colors.textMuted} />
          <TextInput testID="mobile-pair-uri-input" style={styles.input} value={uriInput} editable={!busy}
            autoCapitalize="none" autoCorrect={false} placeholder={t('onboarding.pair.pastePlaceholder')}
            placeholderTextColor={colors.textMuted} accessibilityLabel={t('onboarding.pair.pasteLabel')}
            onChangeText={v => { setErr(null); setUriInput(v); }} />
        </View>
      </View>
    </DialogFrame>
  );
}

const makeStyles = () => StyleSheet.create({
  cameraBox: { height: 220, borderRadius: radius.surface, overflow: 'hidden', backgroundColor: '#000000', position: 'relative' },
  reticleWrap: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  reticle: { width: 168, height: 168, borderRadius: radius.control, borderWidth: 2, borderColor: '#ffffff' },
  cameraFallback: { padding: 16, borderRadius: radius.surface, backgroundColor: colors.subtleFill, borderWidth: 1, borderColor: colors.border, alignItems: 'center', gap: 10 },
  hint: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, textAlign: 'center' },
  field: { gap: 6 },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { color: colors.textSecondary, fontSize: 12, fontWeight: '600' },
  inlineBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, paddingHorizontal: 8 },
  linkText: { color: colors.accent, fontSize: 13, fontWeight: '600' },
  inputShell: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, borderRadius: radius.control, backgroundColor: colors.inputBg, borderWidth: 1, borderColor: colors.border },
  input: { flex: 1, minWidth: 0, color: colors.text, fontSize: 14, paddingVertical: Platform.OS === 'android' ? 8 : 10, ...(Platform.OS === 'web' ? { outlineWidth: 0 } : {}) },
  footerCol: { gap: 6 },
  primaryBtn: { ...buttonStyle('primary'), minHeight: 44 },
  inactiveBtn: { backgroundColor: colors.border },
  primaryText: { ...buttonTextStyle('primary') },
  primaryTextDisabled: { color: colors.textMuted },
  secondaryBtn: { ...buttonStyle('secondary'), minHeight: 44 },
  secondaryText: { ...buttonTextStyle('secondary') },
  ghostBtn: { minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  ghostText: { color: colors.textSecondary, fontSize: 13, fontWeight: '500' },
  busyRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  errorBox: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, padding: 11, borderRadius: radius.control, backgroundColor: themeMode() === 'light' ? '#fff1f2' : '#291417', borderWidth: 1, borderColor: themeMode() === 'light' ? '#fecdd3' : '#552329' },
  errorCopy: { flex: 1, minWidth: 0 },
  errorTitle: { color: themeMode() === 'light' ? '#b91c1c' : '#f87171', fontSize: 13, lineHeight: 18, fontWeight: '600' },
  errorNext: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, marginTop: 2 },
  pressed: { opacity: 0.85 },
});
let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });

export default MobilePairModal;
