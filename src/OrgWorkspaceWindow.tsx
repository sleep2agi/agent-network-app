// #6991 — Standalone desktop native window hosting the full Organization workspace.
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors, onThemeChange, parseStoredThemePreference, radius, setThemePreference, spacing, themeMode, type as typeScale, weight } from './theme';
import { useTranslation } from './i18n-react';
import './i18n-agent-org';
import type { HubConfig } from './api';
import { loadConfig, loadHubProfile, onDesktopThemeStorageChange } from './storage';
import { sameServer } from './image-window-model';
import { applyWindowBackground } from './window-background';
import { followThemeInSettingsTitleBar, openSettingsWindow, SETTINGS_SESSION_EVENT } from './desktop-settings-window';
import { openRememberedChatWindow } from './desktop-chat-windows';
import { maskedHubHost } from './mask-hub-address';
import { LOCAL_HUB_PROFILE_ID } from './local-hub';
import MacTitleStrip from './mac-title-strip';
import OrgWorkspace from './OrgWorkspace';
import ProfileCardHost from './ProfileCardHost';
import { closeOrgWorkspaceWindow, readOrgWorkspaceWindow, sameOrgWorkspaceCfg } from './org-workspace-window';

export default function OrgWorkspaceWindow() {
  const { t } = useTranslation();
  const [scope] = useState(() => readOrgWorkspaceWindow());
  const [cfg, setCfg] = useState<HubConfig | null>(null);
  const [accountErr, setAccountErr] = useState('');
  const [sessionRev, setSessionRev] = useState(0);
  const [theme, setTheme] = useState(themeMode());

  useEffect(() => {
    void applyWindowBackground(themeMode());
    const offTitle = followThemeInSettingsTitleBar();
    const offStorage = onDesktopThemeStorageChange(mode => setThemePreference(parseStoredThemePreference(mode)));
    const offTheme = onThemeChange(mode => { setTheme(mode); void applyWindowBackground(mode); });
    return () => { offTitle(); offTheme(); offStorage(); };
  }, []);

  useEffect(() => {
    let alive = true;
    const unsubs: Array<() => void> = [];
    void Promise.all([import('@tauri-apps/api/webviewWindow'), import('@tauri-apps/api/event')]).then(async ([{ getCurrentWebviewWindow }, { listen }]) => {
      const offClose = await getCurrentWebviewWindow().onCloseRequested(ev => {
        ev.preventDefault();
        void closeOrgWorkspaceWindow();
      });
      const offSession = await listen(SETTINGS_SESSION_EVENT, () => setSessionRev(n => n + 1));
      if (alive) unsubs.push(offClose, offSession);
      else { offClose(); offSession(); }
    }).catch(() => {});
    return () => { alive = false; for (const off of unsubs) off(); };
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const doc = (globalThis as { document?: { addEventListener: Function; removeEventListener: Function } }).document;
    if (!doc) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'w') {
        ev.preventDefault();
        void closeOrgWorkspaceWindow();
      }
    };
    doc.addEventListener('keydown', onKeyDown);
    return () => { doc.removeEventListener('keydown', onKeyDown); };
  }, []);

  useEffect(() => {
    let alive = true;
    if (!scope) { setAccountErr(t('agentOrg.windowAccountMissing')); return; }
    const loader = scope.profileId ? loadHubProfile(scope.profileId) : loadConfig();
    void loader.then(stored => {
      if (!alive) return;
      if (!stored || !sameServer(stored.serverUrl, scope.serverUrl) || (scope.profileId && stored.profileId !== scope.profileId)) {
        setCfg(null);
        setAccountErr(t('agentOrg.windowAccountMissing'));
        return;
      }
      setAccountErr('');
      const nextCfg: HubConfig = { ...stored, networkId: scope.networkId };
      setCfg(prev => (sameOrgWorkspaceCfg(prev, nextCfg) ? prev : nextCfg));
    }).catch(() => {
      if (!alive) return;
      setCfg(null);
      setAccountErr(t('agentOrg.windowAccountMissing'));
    });
    return () => { alive = false; };
  }, [scope, sessionRev, t]);

  const openAgentChat = (alias: string) => {
    if (!cfg) return;
    void openRememberedChatWindow(alias, cfg.profileId, cfg.username || maskedHubHost(cfg.serverUrl));
  };

  const titleText = scope?.networkName
    ? `${t('nav.org')} · ${scope.networkName}`
    : t('nav.org');

  return (
    <View key={theme} testID="org-workspace-window" style={[styles.root, { backgroundColor: colors.bg }]}>
      <MacTitleStrip />
      <View style={[styles.header, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
        <Ionicons name="git-network-outline" size={16} color={colors.accent} />
        <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>{titleText}</Text>
        <Pressable
          testID="org-workspace-window-close"
          accessibilityRole="button"
          accessibilityLabel={t('agentOrg.windowClose')}
          onPress={() => { void closeOrgWorkspaceWindow(); }}
          style={({ pressed }) => [styles.closeBtn, { opacity: pressed ? 0.65 : 1 }]}
        >
          <Ionicons name="close" size={18} color={colors.textSecondary} />
        </Pressable>
      </View>
      {cfg && scope ? (
        <View style={styles.body}>
          <OrgWorkspace
            cfg={cfg}
            phone={false}
            onChangePassword={cfg.profileId === LOCAL_HUB_PROFILE_ID ? undefined : () => { void openSettingsWindow('account', 'changePassword'); }}
            onOpenAgentChat={target => openAgentChat(target.alias)}
          />
          <ProfileCardHost cfg={cfg} onMessage={openAgentChat} />
        </View>
      ) : (
        <View style={styles.center}>
          {accountErr ? (
            <>
              <Text testID="org-workspace-window-error" style={{ color: colors.failed, textAlign: 'center' }}>{accountErr}</Text>
              <Pressable accessibilityRole="button" onPress={() => { void closeOrgWorkspaceWindow(); }} style={styles.errCloseBtn}>
                <Text style={{ color: colors.accent }}>{t('agentOrg.windowClose')}</Text>
              </Pressable>
            </>
          ) : <ActivityIndicator color={colors.accent} />}
        </View>
      )}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  root: { flex: 1, minHeight: 0 },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.xs, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { flex: 1, fontSize: typeScale.body, fontWeight: weight.strong },
  closeBtn: { width: 32, height: 32, borderRadius: radius.item, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, minHeight: 0 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: spacing.md, padding: spacing.xl },
  errCloseBtn: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
