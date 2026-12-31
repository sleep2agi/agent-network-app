// 切换账号的入口与「退出登录」语义(Vincent 2026-09-29)。ck 风格,自执行,失败 exit 1。
// 行为层(存储:退出保留账号、移除当前账号后切到其他账号)在 session-registry.test.ts D 段;
// 这里钉 UI 接线:行在哪、手机 / 宽屏各用什么、App 退出后去哪。几何在 tests/test-account-switch/drive.mjs 实测。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { t as translate, setLanguagePreference } from './i18n';
import './i18n-accounts';
import { SETTINGS_CATEGORIES, filterSettings } from './settings-model';

let p = 0, t = 0;
const ck = (name: string, ok: boolean, extra = '') => { t++; if (ok) p++; console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${extra ? ` (${extra})` : ''}`); };
const root = join(import.meta.dir, '..');
const read = (f: string) => readFileSync(join(root, f), 'utf8').replace(/\r\n?/g, '\n');
const settings = read('src/SettingsScreen.tsx');
const phone = read('src/SettingsPhonePages.tsx');
const app = read('App.tsx');
const storage = read('src/storage.ts');
const switcher = read('src/AccountSwitcher.tsx');
const tauriLib = read('src-tauri/src/lib.rs');

// ── model ──
const account = SETTINGS_CATEGORIES.find(c => c.key === 'account')!;
const keys = account.rows.map(r => r.key);
ck('S1 the account category has 切换账号 directly above 退出账号 and 移除当前账号', keys.indexOf('switchAccount') >= 0 && keys.indexOf('signOut') === keys.indexOf('switchAccount') + 1 && keys.indexOf('logout') === keys.indexOf('signOut') + 1, keys.join(','));
ck('S2 searching 服务器 / switch finds it (account and server are one entry)', ['服务器', 'switch', '切换账号'].every(q => filterSettings(q).some(c => c.key === 'account' && c.rows.some(r => r.key === 'switchAccount'))));
ck('S2b searching 退出账号 / sign out / 登出 finds signOut', ['退出账号', '退出登录', '登出', 'sign out'].every(q => filterSettings(q).some(c => c.key === 'account' && c.rows.some(r => r.key === 'signOut'))));
ck('S3 it exists on every platform (phone and desktop)', ['android', 'ios', 'desktop', 'web'].every(pl => filterSettings('', {}, undefined, pl as any).some(c => c.rows.some(r => r.key === 'switchAccount') && c.rows.some(r => r.key === 'signOut'))));

// ── phone list: its own block right above 退出登录, same block style ──
const phoneSwitch = settings.indexOf('testID="settings-switch-account-block"');
const phoneLogout = settings.indexOf('testID="settings-logout-block"');
ck('S4 phone: 切换账号 block is rendered right before the 退出登录 block', phoneSwitch > 0 && phoneLogout > phoneSwitch && !settings.slice(phoneSwitch, phoneLogout).includes('testID="settings-row-'));
// #427 v2:两块都是设置积木的整宽按钮(同一个 SettingsButton variant),边距 / 高度天然一致。
// #4093 v3:两块整宽按钮合成最下面一组两行(切换 = 主色、退出 = 红色,都居中),仍是切换在上、退出在下。
ck('S5 phone: 切换账号 / 退出登录 are one bottom group, accent + danger rows', settings.includes(`<SettingsRow centered tone="accent" label={tr('accounts.switch')} onPress={() => setSwitcherOpen(true)} testID="settings-switch-account-block" />`) && settings.includes(`<SettingsRow centered tone="danger" label={tr('settings.copy.6')} onPress={() => requestExit('signOut')} testID="settings-logout-block" />`) && settings.includes('<SettingsGroup testID="settings-group-session">') && phoneSwitch < phoneLogout);
ck('S6 phone: 切换账号 remains available in local workspace', !settings.slice(settings.lastIndexOf('\n', phoneSwitch - 200), phoneSwitch).includes('canLogout ?'));
ck('S6b sign out and remove have separate callbacks and confirmations',
  settings.includes("onSignOut: onSignOut ? () => requestExit('signOut') : undefined")
  && settings.includes("onRemoveCurrent: canLogout ? () => requestExit('remove') : undefined")
  && phone.includes('onPress={signOut} testID="settings-sign-out-row"')
  && phone.includes('onPress={ctx.onRemoveCurrent} testID="settings-logout-row"')
  && settings.includes("onPress={() => requestExit('remove')} testID=\"settings-logout-row\"")
  && !settings.includes('onPress={onLogout}'));
ck('S6c searching for sign out never offers account removal',
  ['退出', '登出', 'logout', 'sign out'].every(q => !filterSettings(q).some(c => c.key === 'account' && c.rows.some(r => r.key === 'logout'))));
ck('S6d both dialogs bind the active profile and display its nickname',
  (settings.match(/exitRequest\.profileId === currentId/g) ?? []).length === 2
  && (settings.match(/exitAccountLabel\(\)/g) ?? []).length === 2
  && settings.includes('accountNicknameFor(currentId)'));
// ── wide: 切换账号 → 退出账号 inside security group, before 移除当前账号 ──
const wideSwitch = settings.indexOf('testID="settings-switch-account-row"');
const wideSignOut = settings.indexOf('testID="settings-sign-out-row"');
const wideLogout = settings.indexOf("show('account', 'logout') && canLogout ?");
ck('S7 wide/desktop: 切换账号 row sits directly before 退出账号, both before 移除当前账号', wideSwitch > 0 && wideSignOut > wideSwitch && wideLogout > wideSignOut && !settings.slice(wideSwitch, wideSignOut).includes('</SettingsGroup>'));
ck('S7b wide/desktop: 退出账号 opens confirm dialog and clears chat process & local IPC before calling onSignOut', settings.includes('testID="settings-sign-out-dialog"') && settings.includes('testID="settings-sign-out-confirm"') && /testID="settings-sign-out-confirm"[\s\S]*?clearAllChatProcessHistory\(\)[\s\S]*?activateLocalIpcScope\(null\)[\s\S]*?onSignOut/.test(settings));
// ── the switcher ──
ck('S8 phone gets the bottom sheet, wide/desktop gets the dialog (not a phone sheet)', settings.includes("variant={compact ? 'sheet' : 'dialog'}"));
ck('S9 sheet slides from the bottom, dialog fades in the centre', switcher.includes("animationType={dialog ? 'fade' : 'slide'}") && switcher.includes("dialog ? styles.rootCenter : styles.rootBottom"));
ck('S10 screen readers retain 「账号 @ 打码服务器」', switcher.includes('`${p.username || p.displayName || \'?\'} @ ${maskedHubHost(p.serverUrl)}`'));
ck('S11 tapping another account switches with its saved token (no password step)', settings.includes('onPick={pickProfile}') && /const pickProfile = [\s\S]*?onSwitchProfile\(profile\.profileId\)/.test(settings));
ck('S12 「添加账号」 returns to its own entry without signing out', settings.includes('onAdd={onAddAccount}')
  && app.includes('onCancelAdd={cfg && !reauthProfile ? () => setScreen(')
  && /screen\.fromQuickCreate\s*\? \{ name: 'quickCreate', draft: screen\.fromQuickCreate \}\s*: \{ name: 'settings' \}/.test(app));
ck('S13 移除 in the switcher goes through the existing confirm (local only)', settings.includes('onRemove={profile => setRemoveTarget('));
ck('S14 the current account is resolved for migrated sessions too (no profileId on cfg)', settings.includes('const currentId = sessionIdOf(cfg);') && storage.includes('cfg.profileId ?? (isTauriDesktop() ? undefined : LEGACY_SESSION_ID)'));
// ── 退出登录 ──
const logout = app.slice(app.indexOf('const removeActiveProfile = async'), app.indexOf('const finishLocalDataDeletion'));
ck('S15 移除当前账号 removes only the current account', logout.includes('await removeHubProfile(cfg.profileId)') && logout.includes('await clearConfig()'));
ck('S15b keep nickname and recent chat if the account could not be removed',
  ['forgetAccountNickname(sessionIdOf(cfg))', 'forgetAccountLastChat(sessionIdOf(cfg))'].every(cleanup =>
    logout.indexOf(cleanup) > logout.indexOf('await removeHubProfile(cfg.profileId)')
    && logout.indexOf(cleanup) > logout.indexOf('await clearConfig()')));
ck('S16 …then continues with the remaining account, or the login page when none is left', logout.includes('const next = await loadConfig();') && logout.includes("setScreen(next ? { name: 'agents' } : { name: 'login' });"));
ck('S17 phone clearConfig removes the active account only (not every saved one)', /export const clearConfig = async[\s\S]*?const index = await mobileSessions\.loadIndex\(\);\s*if \(index\.active\) await removeHubProfile\(index\.active\);/.test(storage));

// ── 退出账号（保留本地数据与账号记录，区别于移除当前账号） ──
const signOut = app.slice(app.indexOf('const signOutActiveProfile = async'), app.indexOf('const removeActiveProfile = async'));
ck('S17b 退出账号 calls signOutHubProfile, preserves nicknames/lastChat, returns to login, and closes settings window',
  signOut.includes('await signOutHubProfile(curId)')
  && !signOut.includes('removeHubProfile')
  && !signOut.includes('forgetAccountNickname')
  && !signOut.includes('forgetAccountLastChat')
  && signOut.includes('setCfg(null);')
  && signOut.includes("setScreen({ name: 'login' });")
  && signOut.includes('await closeSettingsWindow()'));
ck('S17c Rust desktop registers sign_out_desktop_profile without deleting profile directory',
  tauriLib.includes('fn sign_out_desktop_profile(')
  && tauriLib.includes('sign_out_desktop_profile,')
  && !tauriLib.slice(tauriLib.indexOf('fn sign_out_desktop_profile_unlocked'), tauriLib.indexOf('fn mark_desktop_profile_requires_reauth')).includes('remove_dir_all'));

// ── strings ──
const ids = ['accounts.switch', 'accounts.signOut', 'accounts.signOutHint', 'accounts.signOutConfirmTitle', 'accounts.signOutConfirmBody', 'accounts.signOutLocalConfirmBody', 'accounts.add', 'accounts.manage', 'accounts.manageTitle', 'accounts.done', 'accounts.removeHint', 'accounts.relogin', 'accounts.remove', 'accounts.current', 'accounts.addTitle', 'accounts.cancelAdd'];
setLanguagePreference('zh');
const zh = ids.map(id => translate(id));
setLanguagePreference('en');
const en = ids.map(id => translate(id));
ck('S18 strings exist in zh and en', zh.every((v, i) => v !== ids[i] && /\p{Script=Han}/u.test(v)) && en.every((v, i) => v !== ids[i] && !/\p{Script=Han}/u.test(v)), `${zh.join('/')} | ${en.join('/')}`);

console.log(`\n${p}/${t} passed`);
if (p !== t) process.exit(1);
