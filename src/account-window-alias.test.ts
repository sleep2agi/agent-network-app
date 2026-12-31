// #7017 (parent #7014, PR3/3): 桌面端「新窗口打开账号」+ 多 Hub 本地备注名与桌面窗口标题标识单测
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isIndependentSwitcherControl } from './account-mru';
import {
  ACCOUNT_NICKNAMES_KEY,
  ACCOUNT_NICKNAME_MAX_LEN,
  __resetAccountNicknamesForTest,
  accountNicknameFor,
  accountNicknamesSnapshot,
  canOpenAccountInNewWindow,
  forgetAccountNickname,
  formatAccountDisplayName,
  onAccountNicknamesStorageChange,
  sanitizeAccountNickname,
  setAccountNickname,
  subscribeAccountNicknames,
} from './account-nicknames';
import {
  formatPinCarrySourceLabel,
  workspaceWindowLabel,
  workspaceWindowTitle,
  workspaceWindowUrl,
} from './desktop-chat-menu';
import { setLanguagePreference, t } from './i18n';
import './i18n-accounts';

let pass = 0;
let total = 0;
const ck = (name: string, ok: boolean, detail?: unknown) => {
  total++;
  if (ok) {
    pass++;
    console.log(`PASS: ${name}`);
  } else {
    console.error(`FAIL: ${name}`, detail ?? '');
  }
};

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n?/g, '\n');

function installMockLocalStorage() {
  const mem = new Map<string, string>();
  const store: Storage = {
    get length() { return mem.size; },
    clear: () => { mem.clear(); },
    getItem: (k: string) => mem.get(k) ?? null,
    key: (i: number) => [...mem.keys()][i] ?? null,
    removeItem: (k: string) => { mem.delete(k); },
    setItem: (k: string, v: string) => { mem.set(k, v); },
  };
  (globalThis as any).localStorage = store;
  return mem;
}

// ── 1. 本地备注名：清洗脱敏、长度上限、持久化、清空、跨窗同步 ──
{
  const mem = installMockLocalStorage();
  __resetAccountNicknamesForTest();
  let notified = 0;
  const off = subscribeAccountNicknames(() => { notified++; });

  // Sanitization: strips control/bidi chars, collapses whitespace, masks URLs, caps at 24 codepoints
  ck('sanitizeAccountNickname strips control/bidi chars, collapses whitespace, masks URLs, and caps at 24 chars',
    sanitizeAccountNickname('  公司\t主网\n\u0007\u202e  ') === '公司 主网'
    && sanitizeAccountNickname('https://secret.internal.corp/path') !== 'https://secret.internal.corp/path'
    && !sanitizeAccountNickname('https://secret.internal.corp/path').includes('secret.internal')
    && [...sanitizeAccountNickname('一二三四五六七八九十一二三四五六七八九十一二三四五六七八')].length === ACCOUNT_NICKNAME_MAX_LEN
    && sanitizeAccountNickname('   ') === '');

  // Set, read, overwrite, clear, local-workspace guard
  setAccountNickname('p1', '公司主网');
  setAccountNickname('p2', '盐数云Hub');
  setAccountNickname('local', '不应该生效');
  ck('setAccountNickname persists per profileId, ignores local workspace, and notifies subscribers',
    accountNicknameFor('p1') === '公司主网'
    && accountNicknameFor('p2') === '盐数云Hub'
    && accountNicknameFor('local') === ''
    && notified === 2
    && mem.has(ACCOUNT_NICKNAMES_KEY));

  // Clear via empty string
  setAccountNickname('p2', '   ');
  ck('setting empty/whitespace nickname clears stored entry cleanly',
    accountNicknameFor('p2') === '' && !('p2' in accountNicknamesSnapshot()));

  // Forget on account removal
  forgetAccountNickname('p1');
  ck('forgetAccountNickname removes deleted profile nickname', accountNicknameFor('p1') === '');

  // Cross-window storage sync
  mem.set(ACCOUNT_NICKNAMES_KEY, JSON.stringify({ p1: '研发内网', p_bad: '   ' }));
  ck('onAccountNicknamesStorageChange refreshes cache on matching key and ignores unrelated keys',
    !onAccountNicknamesStorageChange('other_key')
    && onAccountNicknamesStorageChange(ACCOUNT_NICKNAMES_KEY)
    && accountNicknameFor('p1') === '研发内网'
    && accountNicknameFor('p_bad') === '');
  off();

  // Storage error degrades gracefully in memory
  (globalThis as any).localStorage = {
    getItem: () => { throw new Error('denied'); },
    setItem: () => { throw new Error('denied'); },
  };
  __resetAccountNicknamesForTest();
  let safe = true;
  try { setAccountNickname('p_mem', '内存备注'); } catch { safe = false; }
  ck('nickname store degrades gracefully on storage error', safe && accountNicknameFor('p_mem') === '内存备注');

  delete (globalThis as any).localStorage;
  __resetAccountNicknamesForTest();
}

// ── 2. 备注名展示优先级：accountLabel / tooltip / toast / pinCarry / 桌面窗口标题 ──
{
  installMockLocalStorage();
  __resetAccountNicknamesForTest();

  const p1 = { profileId: 'p1', serverUrl: 'https://a.h.anet.sh', username: 'alice', displayName: 'Alice' };
  const p2 = { profileId: 'p2', serverUrl: 'https://b.h.anet.sh', username: 'alice', displayName: 'Alice' };
  const all = [p1, p2];

  // Without nickname: keeps existing username @ disambiguatedMaskedHost
  const defaultLabel1 = formatAccountDisplayName(p1, all);
  const defaultLabel2 = formatAccountDisplayName(p2, all);
  ck('without nickname, display label keeps existing username @ disambiguatedMaskedHost',
    defaultLabel1.startsWith('alice @ a.h****.sh')
    && defaultLabel2.startsWith('alice @ b.h****.sh')
    && defaultLabel1 !== defaultLabel2);

  // With nickname: prioritizes nickname across display label, pinCarry, and workspaceWindowTitle
  setAccountNickname('p1', '公司主网');
  setAccountNickname('p2', '盐数云Hub');
  const nickLabel1 = formatAccountDisplayName(p1, all);
  const nickLabel2 = formatAccountDisplayName(p2, all);
  const title1 = workspaceWindowTitle(p1, all);
  const title2 = workspaceWindowTitle(p2, all);
  const pinLabel1 = formatPinCarrySourceLabel(p1, all);

  ck('with nickname, account label prioritizes local nickname without mutating server username',
    nickLabel1.startsWith('公司主网') && nickLabel1.includes('alice') && p1.username === 'alice'
    && nickLabel2.startsWith('盐数云Hub') && nickLabel2.includes('alice'));

  ck('workspaceWindowTitle prioritizes local nickname + masked host + ANet suffix',
    title1.startsWith('公司主网 · a.h****.sh') && title1.endsWith('· ANet')
    && title2.startsWith('盐数云Hub · b.h****.sh') && title2.endsWith('· ANet'));

  // Colliding masked hosts (hub1.h.anet.sh vs hub2.h.anet.sh -> both h.h****.sh) stay distinguishable
  const c1 = { profileId: 'c1', serverUrl: 'https://hub1.h.anet.sh', username: 'alice' };
  const c2 = { profileId: 'c2', serverUrl: 'https://hub2.h.anet.sh', username: 'alice' };
  setAccountNickname('c1', '生产主网');
  setAccountNickname('c2', '测试环境');
  const cTitle1 = workspaceWindowTitle(c1, [c1, c2]);
  const cTitle2 = workspaceWindowTitle(c2, [c1, c2]);
  const cPin1 = formatPinCarrySourceLabel(c1, [c1, c2]);
  ck('colliding cloud Hubs distinguish cleanly via nickname + masked host in title and pinCarry',
    cTitle1.startsWith('生产主网 · h.h****.sh #')
    && cTitle2.startsWith('测试环境 · h.h****.sh #')
    && cPin1.startsWith('生产主网 @ h.h****.sh #')
    && pinLabel1.startsWith('公司主网 @ a.h****.sh'));

  // Long 24-char nickname in pinCarry is safely truncated while preserving @ host #tag
  setAccountNickname('c1', '超长备注名称用于验证八百六十窄屏不裁切尾部标识');
  const longPin = formatPinCarrySourceLabel(c1, [c1, c2]);
  ck('long nickname in pinCarry truncates only the leading name while keeping @ host #tag',
    longPin.includes('…') && longPin.includes('@ h.h****.sh #'));

  delete (globalThis as any).localStorage;
  __resetAccountNicknamesForTest();
}

// ── 3. 桌面端「新窗口打开」可见性条件与独立窗参数 ──
{
  const okProfile = { profileId: 'p1', requiresReauth: false };
  const expiredProfile = { profileId: 'p2', requiresReauth: true };
  const localProfile = { profileId: 'local', requiresReauth: false };

  ck('new-window button shown only in Tauri desktop dialog for valid (non-reauth) profiles',
    canOpenAccountInNewWindow(okProfile, { isDesktopDialog: true, canOpenWindow: true }) === true
    && canOpenAccountInNewWindow(localProfile, { isDesktopDialog: true, canOpenWindow: true }) === true
    && canOpenAccountInNewWindow(expiredProfile, { isDesktopDialog: true, canOpenWindow: true }) === false
    && canOpenAccountInNewWindow(okProfile, { isDesktopDialog: false, canOpenWindow: true }) === false
    && canOpenAccountInNewWindow(okProfile, { isDesktopDialog: true, canOpenWindow: false }) === false);

  ck('workspace window launch URL and label are deterministic per profileId',
    workspaceWindowUrl('p1') === '/?workspace=p1'
    && /^workspace-[0-9a-f]+$/.test(workspaceWindowLabel('p1'))
    && workspaceWindowLabel('p1') !== workspaceWindowLabel('p2'));
}

// ── 4. i18n 文案与 UI/App 接线守卫 ──
{
  const keys = [
    'accounts.openWindow',
    'accounts.openWindowLabel',
    'accounts.nicknameAction',
    'accounts.nicknameEditLabel',
    'accounts.nicknamePlaceholder',
    'accounts.nicknameInputLabel',
    'accounts.nicknameHint',
  ];
  setLanguagePreference('zh');
  const zh = keys.map(k => t(k, { name: 'alice' }));
  setLanguagePreference('en');
  const en = keys.map(k => t(k, { name: 'alice' }));
  setLanguagePreference('zh');
  ck('all new #7017 i18n keys exist in zh and en without stray braces',
    zh.every((v, i) => v !== keys[i] && !v.includes('{') && /\p{Script=Han}/u.test(v))
    && en.every((v, i) => v !== keys[i] && !v.includes('{') && !/\p{Script=Han}/u.test(v)));

  const switcher = read('src/AccountSwitcher.tsx');
  const app = read('App.tsx');
  const settings = read('src/SettingsScreen.tsx');
  const agents = read('src/AgentsScreen.tsx');
  const nickSrc = read('src/account-nicknames.ts');

  ck('AccountSwitcher mounts desktop new-window button (44x44 sibling), explicit tooltip, keyboard passthrough, secondary username row, and inline nickname editor',
    switcher.includes('canOpenAccountInNewWindow(')
    && switcher.includes('isIndependentSwitcherControl(')
    && switcher.includes('fullTextTitleRef(')
    && switcher.includes('account-switch-open-window-')
    && switcher.includes('account-switch-open-window-tooltip-')
    && switcher.includes('account-switch-username-')
    && switcher.includes('account-switch-edit-nick-')
    && switcher.includes('account-switch-nick-input')
    && switcher.includes('account-switch-nick-save')
    && switcher.includes('account-switch-nick-cancel')
    && switcher.includes('setAccountNickname('));

  // P1: isIndependentSwitcherControl lets action buttons handle their own Enter/Space activation
  ck('P1: isIndependentSwitcherControl yields Enter to independent action buttons and preserves Enter on list rows',
    isIndependentSwitcherControl('account-switch-open-window-p2') === true
    && isIndependentSwitcherControl('account-switch-manage') === true
    && isIndependentSwitcherControl('account-switch-close') === true
    && isIndependentSwitcherControl('account-switch-add') === true
    && isIndependentSwitcherControl('account-switch-edit-nick-p2') === true
    && isIndependentSwitcherControl('account-switch-remove-p2') === true
    && isIndependentSwitcherControl('account-switch-nick-save') === true
    && isIndependentSwitcherControl('account-switch-pick-p2') === false
    && isIndependentSwitcherControl('account-switch-row-p2') === false
    && isIndependentSwitcherControl(null) === false);

  ck('App & Settings wire openWorkspaceWindow only when tauriDesktop, hydrate nicknames, and sync desktop window title',
    app.includes('hydrateAccountNicknames()')
    && app.includes('subscribeAccountNicknames')
    && app.includes('openWorkspaceWindow(')
    && app.includes('workspaceWindowTitle(')
    && app.includes('setTitle(')
    && app.includes('forgetAccountNickname(')
    && settings.includes('onOpenWindow={tauriDesktop ?'));

  ck('Settings cleans up removed non-current account nicknames and passes profiles to every openWorkspaceWindow call; AccountSwitcher routes Android back via onEscape and passes nicknames explicitly',
    settings.includes('forgetAccountNickname(target.profileId)')
    && !settings.includes('openWorkspaceWindow(profile).')
    && (settings.match(/openWorkspaceWindow\(profile, profiles\)/g) ?? []).length >= 3
    && switcher.includes('onRequestClose={onEscape}')
    && switcher.includes('accountLabel(profile, ordered, nicknames)'));

  ck('AgentsScreen subscribes to nicknames for mobile account button display',
    agents.includes('subscribeAccountNicknames'));

  ck('zero console.* in src/account-nicknames.ts and src/AccountSwitcher.tsx',
    !/\bconsole\.(log|info|warn|error|debug)\s*\(/.test(nickSrc)
    && !/\bconsole\.(log|info|warn|error|debug)\s*\(/.test(switcher));
}

console.log(`\naccount-window-alias (#7017): ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
