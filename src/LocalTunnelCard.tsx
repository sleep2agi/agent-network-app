// #6945 (parent #6926 / #6925) — Desktop Local Hub one-click remote tunnel & 120s offline QR pairing card.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-local-tunnel';
import { a11yChecked } from './a11y-checked';
import { colors, onThemeChange, radius, themeMode } from './theme';
import { buttonStyle, buttonTextStyle } from './elevation';
import { qrToSvgData } from './qr-svg';
import type { HubConfig } from './api';
import {
  createLocalTunnelPairCode, describeTunnelStatusError, disableLocalTunnel, enableLocalTunnel,
  fetchLocalTunnelStatus, formatCountdown, isDesktopLoopbackEligible, isPairCodeExpired,
  localTunnelBadgeColors, remainingPairSeconds, rotateLocalTunnelSlug, shouldPollTunnelStatus,
  startTunnelStatusPolling, type LocalTunnelPairCode, type LocalTunnelStatus,
} from './local-tunnel-api';

export function LocalTunnelCard({ cfg }: { cfg: HubConfig }) {
  const { t, language } = useTranslation();
  const lang: 'zh' | 'en' = language === 'en' ? 'en' : 'zh';
  const eligible = isDesktopLoopbackEligible(cfg.serverUrl, Platform.OS === 'web');
  const [status, setStatus] = useState<LocalTunnelStatus | null>(null);
  const [busy, setBusy] = useState<'toggle' | 'pair' | 'rotate' | 'refresh' | null>(null);
  const [pairCode, setPairCode] = useState<LocalTunnelPairCode | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<{ target: 'short' | 'public'; ok: boolean } | null>(null);
  const busyRef = useRef(false), copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!eligible) { setStatus(null); return; }
    let alive = true;
    setStatus(null); setPairCode(null); setConfirmRotate(false); setErrorMsg(null);
    void fetchLocalTunnelStatus(cfg).then(s => { if (alive) setStatus(s); }).catch(() => { if (alive) setStatus({ supported: false }); });
    return () => { alive = false; };
  }, [eligible, cfg.serverUrl, cfg.token]);

  const needsPoll = shouldPollTunnelStatus(status);

  useEffect(() => {
    if (!eligible || !needsPoll) return;
    return startTunnelStatusPolling({
      poll: signal => fetchLocalTunnelStatus(cfg, undefined, signal),
      onStatus: next => setStatus(next),
      intervalMs: 2_000,
      maxTicks: 30,
    });
  }, [eligible, cfg.serverUrl, cfg.token, needsPoll]);

  useEffect(() => {
    if (!pairCode) return;
    setNowMs(Date.now());
    const id = setInterval(() => {
      const now = Date.now(); setNowMs(now);
      if (isPairCodeExpired(pairCode.expires_at_ms, now)) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  }, [pairCode]);
  useEffect(() => () => { if (copyTimerRef.current) clearTimeout(copyTimerRef.current); }, []);

  const qr = useMemo(() => {
    if (!pairCode) return null;
    try { return qrToSvgData(pairCode.qr_uri, { quietZone: 4, fg: '#000000', bg: '#ffffff' }); } catch { return null; }
  }, [pairCode]);

  if (!eligible || !status || !status.supported) return null;

  const remaining = pairCode ? remainingPairSeconds(pairCode.expires_at_ms, nowMs) : 0;
  const expired = Boolean(pairCode && remaining <= 0);
  const badge = localTunnelBadgeColors(status.state, themeMode(), { fg: colors.textSecondary, bg: colors.subtleFill });
  const publicUrl = status.public_url || pairCode?.public_url || '';
  const serverError = describeTunnelStatusError(status, lang);

  const runGuarded = async (kind: 'toggle' | 'pair' | 'rotate' | 'refresh', fn: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(kind); setErrorMsg(null);
    try { await fn(); } catch { setErrorMsg(t('localTunnel.actionFailed')); } finally { busyRef.current = false; setBusy(null); }
  };

  const handleToggle = () => void runGuarded('toggle', async () => {
    const next = status.enabled ? await disableLocalTunnel(cfg) : await enableLocalTunnel(cfg);
    setStatus(next);
    if (!next.supported || !next.enabled) { setPairCode(null); setConfirmRotate(false); }
  });
  const handleRefresh = () => void runGuarded('refresh', async () => {
    setStatus(await fetchLocalTunnelStatus(cfg));
  });
  const handleGeneratePair = () => void runGuarded('pair', async () => {
    const issued = await createLocalTunnelPairCode(cfg);
    setPairCode(issued); setNowMs(Date.now()); setConfirmRotate(false);
  });
  const handleConfirmRotate = () => void runGuarded('rotate', async () => {
    const next = await rotateLocalTunnelSlug(cfg);
    setStatus(next); setPairCode(null); setConfirmRotate(false);
  });
  const handleCopy = async (target: 'short' | 'public', text: string) => {
    if (!text) return;
    let ok = false;
    try { const res = await Clipboard.setStringAsync(text); ok = res !== false; } catch { ok = false; }
    setCopyFeedback({ target, ok });
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopyFeedback(null), 2400);
  };

  return (
    <View testID="local-tunnel-card" style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.headerCopy}>
          <View style={styles.titleRow}>
            <Ionicons name="phone-portrait-outline" size={17} color={colors.accent} />
            <Text style={styles.title}>{t('localTunnel.switchLabel')}</Text>
            <View testID="local-tunnel-state-badge" style={[styles.badge, { backgroundColor: badge.bg }]}>
              <Text style={[styles.badgeText, { color: badge.fg }]}>{t(`localTunnel.state.${status.state}`)}</Text>
            </View>
          </View>
          <Text style={styles.hint}>{t('localTunnel.switchHint')}</Text>
        </View>
        <Pressable testID="local-tunnel-toggle" accessibilityRole="switch" accessibilityLabel={t('localTunnel.switchLabel')}
          {...a11yChecked(status.enabled, { disabled: busy !== null })} disabled={busy !== null} onPress={handleToggle}
          style={({ pressed }) => [styles.switchHit, pressed && styles.pressed, busy !== null && styles.disabled]}>
          <View style={[styles.switchTrack, status.enabled && styles.switchTrackOn]}>
            <View style={styles.switchKnob} />
          </View>
        </Pressable>
      </View>

      {errorMsg || serverError ? (
        <View testID="local-tunnel-error" accessibilityRole="alert" style={styles.alertBox}>
          <Ionicons name="alert-circle-outline" size={16} color={themeMode() === 'light' ? '#b91c1c' : '#f87171'} />
          <Text style={styles.alertText}>{errorMsg ?? serverError}</Text>
        </View>
      ) : null}

      {status.enabled || status.state === 'error' || needsPoll ? (
        <View style={styles.body}>
          {publicUrl ? (
            <View style={styles.urlRow} testID="local-tunnel-public-url">
              <Text style={styles.urlLabel}>{t('localTunnel.publicUrlLabel')}</Text>
              <Text style={styles.urlValue} selectable numberOfLines={1}>{publicUrl}</Text>
            </View>
          ) : null}
          <View style={styles.actionsRow}>
            {status.enabled ? (
              <Pressable testID="local-tunnel-generate-pair" accessibilityRole="button" disabled={busy !== null} onPress={handleGeneratePair}
                style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed, busy !== null && styles.disabled]}>
                {busy === 'pair' ? <ActivityIndicator size="small" color={colors.onAccent} /> : <Ionicons name="qr-code-outline" size={16} color={colors.onAccent} />}
                <Text style={styles.primaryText}>{t(busy === 'pair' ? 'localTunnel.generating' : pairCode ? 'localTunnel.regeneratePair' : 'localTunnel.generatePair')}</Text>
              </Pressable>
            ) : null}
            <Pressable testID="local-tunnel-refresh" accessibilityRole="button" disabled={busy !== null} onPress={handleRefresh}
              style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed, busy !== null && styles.disabled]}>
              {busy === 'refresh' ? <ActivityIndicator size="small" color={colors.accent} /> : <Ionicons name="sync-outline" size={16} color={colors.accent} />}
              <Text style={styles.secondaryText}>{t(busy === 'refresh' ? 'localTunnel.refreshing' : 'localTunnel.refreshBtn')}</Text>
            </Pressable>
            {status.enabled ? (
              <Pressable testID="local-tunnel-rotate-open" accessibilityRole="button" disabled={busy !== null} onPress={() => setConfirmRotate(v => !v)}
                style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed, busy !== null && styles.disabled]}>
                <Ionicons name="refresh-outline" size={16} color={colors.accent} />
                <Text style={styles.secondaryText}>{t('localTunnel.rotateBtn')}</Text>
              </Pressable>
            ) : null}
          </View>
          {confirmRotate ? (
            <View testID="local-tunnel-rotate-confirm-box" style={styles.confirmBox}>
              <Text style={styles.confirmTitle}>{t('localTunnel.rotateTitle')}</Text>
              <Text style={styles.hint}>{t('localTunnel.rotateWarn')}</Text>
              <View style={styles.actionsRow}>
                <Pressable testID="local-tunnel-rotate-confirm" accessibilityRole="button" disabled={busy !== null} onPress={handleConfirmRotate}
                  style={({ pressed }) => [styles.dangerBtn, pressed && styles.pressed, busy !== null && styles.disabled]}>
                  <Text style={styles.dangerBtnText}>{t(busy === 'rotate' ? 'localTunnel.rotating' : 'localTunnel.rotateConfirm')}</Text>
                </Pressable>
                <Pressable testID="local-tunnel-rotate-cancel" accessibilityRole="button" disabled={busy !== null} onPress={() => setConfirmRotate(false)}
                  style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}>
                  <Text style={styles.secondaryText}>{t('localTunnel.cancel')}</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
          {pairCode && qr ? (
            <View testID="local-tunnel-qr-panel" style={styles.qrPanel}>
              <View style={[styles.qrFrame, expired && styles.qrExpired]} testID="local-tunnel-qr-box">
                <svg viewBox={`0 0 ${qr.viewBoxSize} ${qr.viewBoxSize}`} width={196} height={196} shapeRendering="crispEdges" role="img" aria-label={t('localTunnel.title')}>
                  <rect width="100%" height="100%" fill="#ffffff" />
                  <path d={qr.path} fill="#000000" />
                </svg>
              </View>
              <Text style={styles.hint}>{t('localTunnel.pairHint')}</Text>
              {expired ? (
                <View testID="local-tunnel-pair-expired" style={styles.alertBox}>
                  <Ionicons name="time-outline" size={16} color={themeMode() === 'light' ? '#b91c1c' : '#f87171'} />
                  <Text style={styles.alertText}>{t('localTunnel.expired')}</Text>
                </View>
              ) : (
                <Text testID="local-tunnel-pair-countdown" style={styles.countdownText}>{t('localTunnel.countdown', { time: formatCountdown(remaining) })}</Text>
              )}
              <View style={styles.actionsRow}>
                {pairCode.short_url ? (
                  <Pressable testID="local-tunnel-copy-short" accessibilityRole="button" onPress={() => { void handleCopy('short', pairCode.short_url); }}
                    style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}>
                    <Ionicons name="link-outline" size={15} color={colors.accent} />
                    <Text style={styles.secondaryText}>{t(copyFeedback?.target === 'short' ? (copyFeedback.ok ? 'localTunnel.copied' : 'localTunnel.copyFailed') : 'localTunnel.copyShort')}</Text>
                  </Pressable>
                ) : null}
                {publicUrl ? (
                  <Pressable testID="local-tunnel-copy-public" accessibilityRole="button" onPress={() => { void handleCopy('public', publicUrl); }}
                    style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}>
                    <Ionicons name="copy-outline" size={15} color={colors.accent} />
                    <Text style={styles.secondaryText}>{t(copyFeedback?.target === 'public' ? (copyFeedback.ok ? 'localTunnel.copied' : 'localTunnel.copyFailed') : 'localTunnel.copyPublic')}</Text>
                  </Pressable>
                ) : null}
                <Pressable testID="local-tunnel-qr-close" accessibilityRole="button" onPress={() => setPairCode(null)}
                  style={({ pressed }) => [styles.ghostBtn, pressed && styles.pressed]}>
                  <Text style={styles.ghostText}>{t('localTunnel.closeQr')}</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: radius.surface, borderWidth: 1, borderColor: colors.border, padding: 16, gap: 12, marginBottom: 14 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  headerCopy: { flex: 1, minWidth: 0, gap: 4 },
  titleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  title: { color: colors.text, fontSize: 15, lineHeight: 21, fontWeight: '600' },
  hint: { color: colors.textSecondary, fontSize: 13, lineHeight: 19 },
  badge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill },
  badgeText: { fontSize: 11, fontWeight: '600' },
  switchHit: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  switchTrack: { width: 44, height: 24, borderRadius: radius.pill, padding: 3, backgroundColor: colors.switchTrackOff, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start' },
  switchTrackOn: { backgroundColor: colors.accent, justifyContent: 'flex-end' },
  switchKnob: { width: 18, height: 18, borderRadius: radius.pill, backgroundColor: '#ffffff' },
  body: { gap: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border },
  urlRow: { gap: 2 }, urlLabel: { color: colors.textSecondary, fontSize: 12, fontWeight: '600' }, urlValue: { color: colors.text, fontSize: 13 },
  actionsRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  primaryBtn: { ...buttonStyle('primary'), minHeight: 44, flexDirection: 'row', gap: 6 },
  primaryText: { ...buttonTextStyle('primary') },
  secondaryBtn: { ...buttonStyle('secondary'), minHeight: 44, flexDirection: 'row', gap: 6 },
  secondaryText: { ...buttonTextStyle('secondary') },
  ghostBtn: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center', alignItems: 'center', borderRadius: radius.control },
  ghostText: { color: colors.textSecondary, fontSize: 13, fontWeight: '500' },
  dangerBtn: { minHeight: 44, paddingHorizontal: 14, borderRadius: radius.control, backgroundColor: themeMode() === 'light' ? '#b91c1c' : '#dc2626', justifyContent: 'center', alignItems: 'center' },
  dangerBtnText: { color: '#ffffff', fontSize: 13, fontWeight: '600' },
  confirmBox: { padding: 12, borderRadius: radius.control, backgroundColor: colors.subtleFill, borderWidth: 1, borderColor: colors.border, gap: 8 },
  confirmTitle: { color: colors.text, fontSize: 14, fontWeight: '600' },
  qrPanel: { alignItems: 'center', gap: 10, padding: 14, borderRadius: radius.control, backgroundColor: colors.subtleFill, borderWidth: 1, borderColor: colors.border },
  qrFrame: { padding: 10, borderRadius: radius.control, backgroundColor: '#ffffff', borderWidth: 1, borderColor: colors.border },
  qrExpired: { opacity: 0.32 },
  countdownText: { color: colors.accent, fontSize: 13, fontWeight: '600' },
  alertBox: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: radius.control, backgroundColor: themeMode() === 'light' ? '#fff1f2' : '#291417', borderWidth: 1, borderColor: themeMode() === 'light' ? '#fecdd3' : '#552329' },
  alertText: { flex: 1, color: themeMode() === 'light' ? '#b91c1c' : '#f87171', fontSize: 12, lineHeight: 18, fontWeight: '600' },
  pressed: { opacity: 0.85 }, disabled: { opacity: 0.55 },
});
let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });

export default LocalTunnelCard;
