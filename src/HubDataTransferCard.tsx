// #7003 — Server page entry & two-step modal for Hub data export and safe import.
import './i18n-hub-transfer';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { AppSwitch } from './AppSwitch';
import DialogFrame from './DialogFrame';
import { a11yChecked } from './a11y-checked';
import { buttonStyle, buttonTextStyle } from './elevation';
import { chooseSavePath, displayDownloadPath, isTauriDesktop, revealInFolder, saveBrowserDownload, saveToDownloads } from './desktop-download';
import { bytesToBase64 } from './voice-wav';
import { colors, mixHex, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import { useTranslation } from './i18n-react';
import type { HubConfig } from './api';
import { fetchAuthMe } from './user-admin-api';
import { pickDefaultNetworkId, type AuthMe } from './user-admin';
import {
  canUseHubTransfer,
  exportHubBundle,
  formatShortSha256,
  formatTransferBytes,
  HUB_TRANSFER_MAX_BYTES,
  importHubBundle,
  type HubExportResult,
  type HubImportApplyResult,
  type HubImportMode,
  type HubImportOutcome,
  type HubImportPreview,
} from './hub-transfer';

const authCache = new Map<string, AuthMe>();

function useHubTransferAccess(cfg: HubConfig): { allowed: boolean; networkId: string | undefined } {
  const scopeKey = `${cfg.serverUrl}|${cfg.token}|${cfg.networkId ?? ''}`;
  const [me, setMe] = useState<AuthMe | null>(() => authCache.get(scopeKey) ?? null);
  useEffect(() => {
    let alive = true;
    const cached = authCache.get(scopeKey);
    if (cached) { setMe(cached); return; }
    setMe(null);
    void fetchAuthMe(cfg).then(res => {
      if (!alive) return;
      authCache.set(scopeKey, res);
      setMe(res);
    }).catch(() => { if (alive) setMe(null); });
    return () => { alive = false; };
  }, [cfg, scopeKey]);
  const networkId = cfg.networkId || pickDefaultNetworkId(me);
  return { allowed: canUseHubTransfer(me, networkId), networkId };
}

type EntryProps = { cfg: HubConfig; placement: 'nav' | 'server' };

export function HubDataTransferEntry({ cfg, placement }: EntryProps) {
  useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);
  const { allowed, networkId } = useHubTransferAccess(cfg);
  const [open, setOpen] = useState(false);
  if (!allowed) return null;
  const nav = placement === 'nav';
  return (
    <>
      <TransferLauncherButton placement={placement} nav={nav} onPress={() => setOpen(true)} />
      {open ? <HubDataTransferModal cfg={cfg} networkId={networkId} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function TransferLauncherButton({ placement, nav, onPress }: { placement: 'nav' | 'server'; nav: boolean; onPress: () => void }) {
  const { t } = useTranslation();
  return (
    <Pressable
      testID={`${placement}-hub-transfer-entry`}
      accessibilityRole="button"
      accessibilityLabel={t('hubTransfer.title')}
      onPress={onPress}
      style={({ pressed }) => [nav ? styles.navBtn : styles.serverEntry, pressed && styles.pressed]}
    >
      <View style={nav ? styles.navMark : styles.serverMark}>
        <Ionicons name="archive-outline" size={nav ? 18 : 20} color={nav ? colors.textSecondary : colors.accent} />
      </View>
      <View style={styles.grow}>
        <Text style={nav ? styles.navText : styles.entryTitle} numberOfLines={1}>{t('hubTransfer.title')}</Text>
        {!nav ? <Text style={styles.entrySub} numberOfLines={1}>{t('hubTransfer.subtitle')}</Text> : null}
      </View>
      {!nav ? <Ionicons name="chevron-forward" size={16} color={colors.textMuted} /> : null}
    </Pressable>
  );
}

type PickedBundle = { name: string; bytes: Uint8Array; size: number };

async function pickBundleFile(): Promise<PickedBundle | { error: 'too_large' | 'empty' } | null> {
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    return await new Promise(resolve => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.gz,.json,.anet-hub.json.gz,application/gzip,application/json';
      let settled = false;
      const done = (v: PickedBundle | { error: 'too_large' | 'empty' } | null) => {
        if (!settled) { settled = true; input.remove(); resolve(v); }
      };
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) { done(null); return; }
        if (file.size <= 0) { done({ error: 'empty' }); return; }
        if (file.size > HUB_TRANSFER_MAX_BYTES) { done({ error: 'too_large' }); return; }
        const bytes = new Uint8Array(await file.arrayBuffer());
        done({ name: file.name, bytes, size: bytes.byteLength });
      };
      input.oncancel = () => done(null);
      input.click();
    });
  }
  const res = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true, base64: false });
  if (res.canceled || !res.assets?.length) return null;
  const asset = res.assets[0];
  if (typeof asset.size === 'number' && asset.size <= 0) return { error: 'empty' };
  if (typeof asset.size === 'number' && asset.size > HUB_TRANSFER_MAX_BYTES) return { error: 'too_large' };
  const raw = await fetch(asset.uri);
  const bytes = new Uint8Array(await raw.arrayBuffer());
  if (bytes.byteLength <= 0) return { error: 'empty' };
  if (bytes.byteLength > HUB_TRANSFER_MAX_BYTES) return { error: 'too_large' };
  return { name: asset.name || 'backup.anet-hub.json.gz', bytes, size: bytes.byteLength };
}

const formatCountMap = (counts: Record<string, number>, emptyLabel: string): string => {
  const entries = Object.entries(counts).filter(([, v]) => v > 0);
  return entries.length ? entries.map(([k, v]) => `${k}: ${v}`).join(' · ') : emptyLabel;
};

function HubDataTransferModal({ cfg, networkId, onClose }: { cfg: HubConfig; networkId?: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [includeTasks, setIncludeTasks] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportInfo, setExportInfo] = useState<{ filename: string; sha256: string; size: number; savedPath?: string } | null>(null);
  const [unsupported, setUnsupported] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const [mode, setMode] = useState<HubImportMode>('merge');
  const [picked, setPicked] = useState<PickedBundle | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<HubImportPreview | null>(null);
  const [replaceConfirmed, setReplaceConfirmed] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState<HubImportApplyResult | null>(null);

  const showApiError = (res: Extract<HubExportResult | HubImportOutcome, { ok: false }>) => {
    if (res.code === 'unsupported') { setUnsupported(true); setErrMsg(null); return; }
    if (res.code === 'too_large') { setErrMsg(t('hubTransfer.err.tooLarge')); return; }
    if (res.code === 'empty') { setErrMsg(t('hubTransfer.err.empty')); return; }
    if (res.code === 'forbidden') { setErrMsg(t('hubTransfer.err.forbidden')); return; }
    if (res.code === 'invalid_bundle') { setErrMsg(t('hubTransfer.err.invalid', { detail: res.message || '' })); return; }
    if (res.code === 'network') { setErrMsg(t('hubTransfer.err.network')); return; }
    setErrMsg(res.message || t('hubTransfer.err.generic'));
  };

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    setErrMsg(null);
    setUnsupported(false);
    try {
      const res = await exportHubBundle(cfg, { networkId, includeTasks, gzip: true });
      if (!res.ok) { showApiError(res); return; }
      let savedPath: string | undefined;
      if (isTauriDesktop()) {
        const chosen = await chooseSavePath(res.filename).catch(() => undefined);
        if (chosen === null) return;
        savedPath = await saveToDownloads(res.filename, res.bytes, chosen ?? null);
      } else if (Platform.OS === 'web') {
        saveBrowserDownload(res.bytes, res.filename, 'application/gzip');
      } else {
        const FileSystem = await import('expo-file-system/legacy');
        const Sharing = await import('expo-sharing');
        if (FileSystem.cacheDirectory) {
          const uri = `${FileSystem.cacheDirectory}${res.filename}`;
          await FileSystem.writeAsStringAsync(uri, bytesToBase64(res.bytes), { encoding: FileSystem.EncodingType.Base64 });
          await Sharing.shareAsync(uri, { mimeType: 'application/gzip', dialogTitle: res.filename });
        }
      }
      setExportInfo({ filename: res.filename, sha256: res.sha256, size: res.size, savedPath });
    } catch {
      setErrMsg(t('hubTransfer.err.generic'));
    } finally {
      setExporting(false);
    }
  };

  const runDryRun = async (bundle: PickedBundle, nextMode: HubImportMode) => {
    setPreviewing(true);
    setPreview(null);
    setApplied(null);
    setErrMsg(null);
    setUnsupported(false);
    try {
      const res = await importHubBundle(cfg, { bytes: bundle.bytes, filename: bundle.name, dryRun: true, mode: nextMode, networkId });
      if (!res.ok) { showApiError(res); return; }
      if (res.dryRun) setPreview(res);
    } finally {
      setPreviewing(false);
    }
  };

  const handlePickFile = async () => {
    setErrMsg(null);
    const res = await pickBundleFile().catch(() => null);
    if (!res) return;
    if ('error' in res) {
      setErrMsg(t(res.error === 'too_large' ? 'hubTransfer.err.tooLarge' : 'hubTransfer.err.empty'));
      return;
    }
    setPicked(res);
    setReplaceConfirmed(false);
    await runDryRun(res, mode);
  };

  const handleSelectMode = (nextMode: HubImportMode) => {
    if (nextMode === mode) return;
    setMode(nextMode);
    setReplaceConfirmed(false);
    if (picked) void runDryRun(picked, nextMode);
  };

  const handleApply = async () => {
    if (!picked || !preview || applying || (mode === 'replace' && !replaceConfirmed)) return;
    setApplying(true);
    setErrMsg(null);
    try {
      const res = await importHubBundle(cfg, { bytes: picked.bytes, filename: picked.name, dryRun: false, mode, networkId });
      if (!res.ok) { showApiError(res); return; }
      if (!res.dryRun) setApplied(res);
    } finally {
      setApplying(false);
    }
  };

  const canApply = !!picked && !!preview && !previewing && !applying && (mode === 'merge' || replaceConfirmed);

  return (
    <DialogFrame
      testID="hub-transfer-dialog"
      title={t('hubTransfer.title')}
      closeLabel={t('hubTransfer.close')}
      onClose={onClose}
      maxWidth={600}
      trapFocus
    >
      <View style={styles.body}>
        {unsupported ? (
          <View style={styles.warnBox} testID="hub-transfer-unsupported">
            <Ionicons name="information-circle-outline" size={18} color={colors.blocked} />
            <Text style={styles.warnText}>{t('hubTransfer.err.unsupported')}</Text>
          </View>
        ) : null}
        {errMsg ? (
          <View style={styles.errBox} testID="hub-transfer-error">
            <Ionicons name="alert-circle-outline" size={18} color={colors.failed} />
            <Text style={styles.errText}>{errMsg}</Text>
          </View>
        ) : null}

        {/* Section 1: Export */}
        <View style={styles.card} testID="hub-transfer-export-section">
          <Text style={styles.sectionTitle}>{t('hubTransfer.exportHeading')}</Text>
          <View style={styles.switchRow}>
            <Text style={styles.rowLabel}>{t('hubTransfer.includeTasks')}</Text>
            <AppSwitch value={includeTasks} onValueChange={setIncludeTasks} accessibilityLabel={t('hubTransfer.includeTasks')} />
          </View>
          <Text style={styles.hint}>{t('hubTransfer.securityNote')}</Text>
          <Pressable
            testID="hub-transfer-export-btn"
            accessibilityRole="button"
            disabled={exporting}
            onPress={() => { void handleExport(); }}
            style={({ pressed }) => [styles.primaryBtn, (pressed || exporting) && styles.pressed]}
          >
            {exporting ? <ActivityIndicator size="small" color={colors.onAccent} /> : <Ionicons name="download-outline" size={16} color={colors.onAccent} />}
            <Text style={styles.primaryBtnText}>{t(exporting ? 'hubTransfer.exporting' : 'hubTransfer.exportAction')}</Text>
          </Pressable>
          {exportInfo ? (
            <View style={styles.infoBox} testID="hub-transfer-export-result">
              <Text style={styles.infoTitle}>{t('hubTransfer.exportedOk', { name: exportInfo.filename, size: formatTransferBytes(exportInfo.size) })}</Text>
              <Text style={styles.mono}>{t('hubTransfer.shaLabel', { sha: formatShortSha256(exportInfo.sha256) })}</Text>
              {exportInfo.savedPath ? (
                <View style={styles.savedRow}>
                  <Text style={styles.hint} numberOfLines={1}>{t('hubTransfer.exportedSaved', { path: displayDownloadPath(exportInfo.savedPath) })}</Text>
                  <Pressable accessibilityRole="button" onPress={() => { void revealInFolder(exportInfo.savedPath!).catch(() => {}); }} style={styles.inlineLink}>
                    <Text style={styles.inlineLinkText}>{t('hubTransfer.revealFile')}</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>

        {/* Section 2: Two-step Import */}
        <View style={styles.card} testID="hub-transfer-import-section">
          <Text style={styles.sectionTitle}>{t('hubTransfer.importHeading')}</Text>
          <View style={styles.modeRow}>
            {(['merge', 'replace'] as const).map(m => {
              const selected = mode === m;
              return (
                <Pressable
                  key={m}
                  testID={`hub-transfer-mode-${m}`}
                  accessibilityRole="radio"
                  {...a11yChecked(selected)}
                  onPress={() => handleSelectMode(m)}
                  style={({ pressed }) => [styles.modeChip, selected && styles.modeChipOn, pressed && styles.pressed]}
                >
                  <Text style={[styles.modeChipText, selected && styles.modeChipTextOn]}>
                    {t(m === 'merge' ? 'hubTransfer.modeMerge' : 'hubTransfer.modeReplace')}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Pressable
            testID="hub-transfer-pick-file"
            accessibilityRole="button"
            disabled={previewing || applying}
            onPress={() => { void handlePickFile(); }}
            style={({ pressed }) => [styles.secondaryBtn, (pressed || previewing) && styles.pressed]}
          >
            <Ionicons name="folder-open-outline" size={16} color={colors.accent} />
            <Text style={styles.secondaryBtnText}>{t(picked ? 'hubTransfer.repickFile' : 'hubTransfer.pickFile')}</Text>
          </Pressable>
          {picked ? <Text style={styles.hint} numberOfLines={1}>{t('hubTransfer.selectedFile', { name: picked.name, size: formatTransferBytes(picked.size) })}</Text> : null}
          {previewing ? (
            <View style={styles.loadingRow}>
              <ActivityIndicator size="small" color={colors.accent} />
              <Text style={styles.hint}>{t('hubTransfer.previewing')}</Text>
            </View>
          ) : null}

          {preview ? (
            <View style={styles.infoBox} testID="hub-transfer-preview">
              <Text style={styles.infoTitle}>{t('hubTransfer.previewTitle')}</Text>
              <Text style={styles.hint}>{formatCountMap(preview.summary, t('hubTransfer.noneCount'))}</Text>
              {Object.keys(preview.plan).length ? <Text style={styles.mono}>{formatCountMap(preview.plan, '')}</Text> : null}
              {preview.conflicts.length ? (
                <View style={styles.listBlock}>
                  <Text style={styles.errText}>{t('hubTransfer.conflictsTitle', { count: preview.conflicts.length })}</Text>
                  {preview.conflicts.map((c, i) => <Text key={i} style={styles.hint}>{`· ${c}`}</Text>)}
                </View>
              ) : null}
              {preview.warnings.length ? (
                <View style={styles.listBlock}>
                  <Text style={styles.warnText}>{t('hubTransfer.warningsTitle', { count: preview.warnings.length })}</Text>
                  {preview.warnings.map((w, i) => <Text key={i} style={styles.hint}>{`· ${w}`}</Text>)}
                </View>
              ) : null}
              {preview.secretKeysToRefill.length ? (
                <View style={styles.listBlock} testID="hub-transfer-secrets-list">
                  <Text style={styles.warnText}>{t('hubTransfer.secretsTitle', { count: preview.secretKeysToRefill.length })}</Text>
                  {preview.secretKeysToRefill.map(k => <Text key={k} style={styles.mono}>{`· ${k}`}</Text>)}
                </View>
              ) : null}
            </View>
          ) : null}

          {preview && mode === 'replace' ? (
            <View style={styles.errBox}>
              <View style={styles.grow}>
                <Text style={styles.errText}>{t('hubTransfer.replaceWarn')}</Text>
                <Pressable
                  testID="hub-transfer-replace-confirm"
                  accessibilityRole="checkbox"
                  {...a11yChecked(replaceConfirmed)}
                  onPress={() => setReplaceConfirmed(v => !v)}
                  style={styles.checkRow}
                >
                  <Ionicons name={replaceConfirmed ? 'checkbox' : 'square-outline'} size={20} color={replaceConfirmed ? colors.failed : colors.textSecondary} />
                  <Text style={styles.checkLabel}>{t('hubTransfer.replaceConfirm')}</Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          {preview ? (
            <Pressable
              testID="hub-transfer-apply-btn"
              accessibilityRole="button"
              disabled={!canApply}
              onPress={() => { void handleApply(); }}
              style={({ pressed }) => [styles.primaryBtn, mode === 'replace' && { backgroundColor: colors.failed }, (!canApply || pressed) && styles.pressed]}
            >
              {applying ? <ActivityIndicator size="small" color={colors.onSolid} /> : <Ionicons name="cloud-upload-outline" size={16} color={colors.onSolid} />}
              <Text style={styles.primaryBtnText}>{t(applying ? 'hubTransfer.applying' : 'hubTransfer.applyAction')}</Text>
            </Pressable>
          ) : null}

          {applied ? (
            <View style={styles.okBox} testID="hub-transfer-apply-result">
              <Text style={styles.okTitle}>{t('hubTransfer.appliedTitle')}</Text>
              <Text style={styles.hint}>{t('hubTransfer.importedSummary', { summary: formatCountMap(applied.imported, t('hubTransfer.noneCount')) })}</Text>
              <Text style={styles.hint}>{t('hubTransfer.skippedSummary', { summary: formatCountMap(applied.skipped, t('hubTransfer.noneCount')) })}</Text>
              {applied.secretKeysToRefill.length ? (
                <View style={styles.listBlock}>
                  <Text style={styles.warnText}>{t('hubTransfer.secretsTitle', { count: applied.secretKeysToRefill.length })}</Text>
                  {applied.secretKeysToRefill.map(k => <Text key={k} style={styles.mono}>{`· ${k}`}</Text>)}
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    </DialogFrame>
  );
}

const makeStyles = () => StyleSheet.create({
  body: { gap: spacing.md },
  grow: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.65 },
  navBtn: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 38, paddingHorizontal: spacing.sm, borderRadius: radius.item },
  navMark: { width: 24, alignItems: 'center', justifyContent: 'center' },
  navText: { color: colors.text, fontSize: typeScale.small, fontWeight: weight.medium },
  serverEntry: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 56, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.surface, backgroundColor: colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  serverMark: { width: 38, height: 38, borderRadius: radius.control, backgroundColor: colors.tonalBg, alignItems: 'center', justifyContent: 'center' },
  entryTitle: { color: colors.text, fontSize: typeScale.body, fontWeight: weight.strong },
  entrySub: { color: colors.textSecondary, fontSize: typeScale.caption, marginTop: 2 },
  card: { gap: spacing.sm, padding: spacing.md, borderRadius: radius.surface, backgroundColor: colors.subtleFill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  sectionTitle: { color: colors.text, fontSize: typeScale.body, fontWeight: weight.strong },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, minHeight: 44 },
  rowLabel: { flex: 1, color: colors.text, fontSize: typeScale.small },
  hint: { color: colors.textSecondary, fontSize: typeScale.caption, lineHeight: 18 },
  mono: { color: colors.textSecondary, fontSize: typeScale.caption, fontVariant: ['tabular-nums'], lineHeight: 18 },
  primaryBtn: { ...buttonStyle('primary'), minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, borderRadius: radius.control },
  primaryBtnText: { ...buttonTextStyle('primary'), fontSize: typeScale.small },
  secondaryBtn: { ...buttonStyle('secondary'), minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, borderRadius: radius.control },
  secondaryBtnText: { ...buttonTextStyle('secondary'), fontSize: typeScale.small },
  modeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  modeChip: { minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
  modeChipOn: { borderColor: colors.accent, backgroundColor: colors.tonalBg },
  modeChipText: { color: colors.textSecondary, fontSize: typeScale.small, fontWeight: weight.medium },
  modeChipTextOn: { color: colors.accent, fontWeight: weight.strong },
  infoBox: { gap: 4, padding: spacing.sm, borderRadius: radius.control, backgroundColor: colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  infoTitle: { color: colors.text, fontSize: typeScale.small, fontWeight: weight.strong },
  savedRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, flexWrap: 'wrap' },
  inlineLink: { minHeight: 32, justifyContent: 'center' },
  inlineLinkText: { color: colors.accent, fontSize: typeScale.caption, fontWeight: weight.strong },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  listBlock: { gap: 2, marginTop: 4 },
  warnBox: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, padding: spacing.sm, borderRadius: radius.control, backgroundColor: mixHex(colors.card, colors.blocked, 0.14) },
  warnText: { flex: 1, color: colors.blocked, fontSize: typeScale.caption, fontWeight: weight.strong, lineHeight: 18 },
  errBox: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, padding: spacing.sm, borderRadius: radius.control, backgroundColor: mixHex(colors.card, colors.failed, 0.12) },
  errText: { flex: 1, color: colors.failed, fontSize: typeScale.caption, fontWeight: weight.strong, lineHeight: 18 },
  okBox: { gap: 4, padding: spacing.sm, borderRadius: radius.control, backgroundColor: mixHex(colors.card, colors.running, 0.12) },
  okTitle: { color: colors.running, fontSize: typeScale.small, fontWeight: weight.strong },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 44, marginTop: 4 },
  checkLabel: { flex: 1, color: colors.text, fontSize: typeScale.caption, fontWeight: weight.medium },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
