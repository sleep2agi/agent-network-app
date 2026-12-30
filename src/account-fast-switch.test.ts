// #7015 (parent #7014, PR1/3): 高频切换账号体验优化 — MRU 排序、键盘导航、快捷键与双端一键入口单测
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ACCOUNT_MRU_KEY,
  __resetAccountMruForTest,
  accountMruSnapshot,
  accountSwitcherKeyAction,
  onAccountMruStorageChange,
  orderProfilesByMru,
  pickQuickSwitchTarget,
  recordAccountUsed,
  subscribeAccountMru,
} from './account-mru';
import * as SM from './shortcuts-model';
import { setLanguagePreference, t } from './i18n';
import './i18n-accounts';
import { settingsText } from './i18n-settings';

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

// ── 1. MRU 持久化、单调递增与跨窗 storage 同步 ──
{
  const mem = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, v); },
    removeItem: (k: string) => { mem.delete(k); },
  };
  __resetAccountMruForTest();
  let notified = 0;
  const off = subscribeAccountMru(() => { notified++; });

  const s1 = recordAccountUsed('p_a', 1000);
  const s2 = recordAccountUsed('p_b', 1000); // same ms still strictly monotonic
  const s3 = recordAccountUsed('p_c', 2000);
  ck('MRU recordAccountUsed persists monotonically even within same ms',
    s1.p_a === 1000 && s2.p_b > s2.p_a && s3.p_c === 2000 && notified === 3 && mem.has(ACCOUNT_MRU_KEY));

  // Cross-window storage sync
  mem.set(ACCOUNT_MRU_KEY, JSON.stringify({ p_a: 9000, p_b: 8000 }));
  ck('onAccountMruStorageChange refreshes cache on key match and ignores other keys',
    !onAccountMruStorageChange('other_key')
    && onAccountMruStorageChange(ACCOUNT_MRU_KEY)
    && accountMruSnapshot().p_a === 9000
    && accountMruSnapshot().p_b === 8000);
  off();

  // Storage failure degrades gracefully
  (globalThis as any).localStorage = {
    getItem: () => { throw new Error('denied'); },
    setItem: () => { throw new Error('denied'); },
  };
  __resetAccountMruForTest();
  let safe = true;
  try { recordAccountUsed('p_safe', 500); } catch { safe = false; }
  ck('MRU store survives storage errors without crashing', safe && accountMruSnapshot().p_safe === 500);
  delete (globalThis as any).localStorage;
  __resetAccountMruForTest();
}

// ── 2. MRU 排序与 ⌘⇧] 秒切目标选择 ──
{
  const profiles = [
    { profileId: 'p_a', serverUrl: 'https://a.hub', username: 'alice', updatedAt: 100 },
    { profileId: 'p_b', serverUrl: 'https://b.hub', username: 'bob', updatedAt: 200 },
    { profileId: 'p_c', serverUrl: 'https://c.hub', username: 'carol', updatedAt: 300 },
    { profileId: 'p_expired', serverUrl: 'https://d.hub', username: 'dave', updatedAt: 400, requiresReauth: true },
  ];

  // Current = p_c, previous MRU = p_a (5000), then p_b (3000)
  const mru = { p_c: 6000, p_a: 5000, p_b: 3000, p_expired: 5500 };
  const ordered = orderProfilesByMru(profiles, 'p_c', mru);
  ck('orderProfilesByMru places current #1, then most recently used descending',
    JSON.stringify(ordered.map(p => p.profileId)) === JSON.stringify(['p_c', 'p_expired', 'p_a', 'p_b']));

  // Ping-pong A <-> B: switch to p_a -> now p_a is #1, p_c is #2
  const mru2 = { ...mru, p_a: 7000 };
  const ordered2 = orderProfilesByMru(profiles, 'p_a', mru2);
  ck('orderProfilesByMru supports rapid two-hub ping-pong (current #1, previous #2)',
    ordered2[0].profileId === 'p_a' && ordered2[1].profileId === 'p_c');

  // Quick-switch skips current AND skips requiresReauth accounts!
  const target = pickQuickSwitchTarget(profiles, 'p_c', mru);
  ck('pickQuickSwitchTarget selects most recently used valid account and skips requiresReauth',
    target?.profileId === 'p_a');

  // Single valid account -> returns null (no-op)
  const singleValid = [
    { profileId: 'p_only', serverUrl: 'https://a.hub', username: 'only', updatedAt: 100 },
    { profileId: 'p_bad', serverUrl: 'https://b.hub', username: 'bad', updatedAt: 200, requiresReauth: true },
  ];
  ck('pickQuickSwitchTarget returns null when fewer than 2 valid switchable accounts exist',
    pickQuickSwitchTarget(singleValid, 'p_only', { p_only: 2, p_bad: 1 }) === null
    && pickQuickSwitchTarget([singleValid[0]], 'p_only', { p_only: 2 }) === null);
}

// ── 3. AccountSwitcher 弹层键盘导航（↑/↓、Enter、1-9、IME/修饰键/管理态防护）──
{
  ck('ArrowDown / ArrowUp wrap cleanly across list',
    JSON.stringify(accountSwitcherKeyAction({ key: 'ArrowDown' }, 4, 0, false)) === '{"kind":"move","index":1}'
    && JSON.stringify(accountSwitcherKeyAction({ key: 'ArrowDown' }, 4, 3, false)) === '{"kind":"move","index":0}'
    && JSON.stringify(accountSwitcherKeyAction({ key: 'ArrowUp' }, 4, 0, false)) === '{"kind":"move","index":3}');

  ck('Enter picks active row',
    JSON.stringify(accountSwitcherKeyAction({ key: 'Enter' }, 4, 2, false)) === '{"kind":"pick","index":2}');

  ck('Digits 1-9 pick corresponding row; out-of-range digits ignored',
    JSON.stringify(accountSwitcherKeyAction({ key: '1', code: 'Digit1' }, 4, 0, false)) === '{"kind":"pick","index":0}'
    && JSON.stringify(accountSwitcherKeyAction({ key: '4', code: 'Numpad4' }, 4, 0, false)) === '{"kind":"pick","index":3}'
    && accountSwitcherKeyAction({ key: '5', code: 'Digit5' }, 4, 0, false) === null
    && accountSwitcherKeyAction({ key: '0', code: 'Digit0' }, 4, 0, false) === null);

  ck('IME composing, modifiers (⌘/Ctrl/Alt), and managing mode are ignored',
    accountSwitcherKeyAction({ key: '2', isComposing: true }, 4, 0, false) === null
    && accountSwitcherKeyAction({ key: '2', metaKey: true }, 4, 0, false) === null
    && accountSwitcherKeyAction({ key: '2', ctrlKey: true }, 4, 0, false) === null
    && accountSwitcherKeyAction({ key: '2', altKey: true }, 4, 0, false) === null
    && accountSwitcherKeyAction({ key: 'ArrowDown' }, 4, 0, true) === null
    && accountSwitcherKeyAction({ key: 'Enter' }, 4, 1, true) === null);
}

// ── 4. 快捷键模型与帮助清单（⌘⇧A & ⌘⇧]）──
{
  const defs = SM.defaultBindings();
  ck('nav.switchAccount defaults to Mod+Shift+A and maps to accountSwitcher action',
    defs['nav.switchAccount'] === 'Mod+Shift+A'
    && SM.shortcutAction('nav.switchAccount').kind === 'accountSwitcher'
    && SM.comboFromEvent({ key: 'a', code: 'KeyA', metaKey: true, shiftKey: true }, true) === 'Mod+Shift+A'
    && SM.comboFromEvent({ key: 'a', code: 'KeyA', ctrlKey: true, shiftKey: true }, false) === 'Mod+Shift+A');

  ck('nav.quickSwitchAccount defaults to Mod+Shift+] and maps to quickSwitchAccount action',
    defs['nav.quickSwitchAccount'] === 'Mod+Shift+]'
    && SM.shortcutAction('nav.quickSwitchAccount').kind === 'quickSwitchAccount'
    && SM.comboFromEvent({ key: '}', code: 'BracketRight', metaKey: true, shiftKey: true }, true) === 'Mod+Shift+]'
    && SM.comboFromEvent({ key: '}', code: 'BracketRight', ctrlKey: true, shiftKey: true }, false) === 'Mod+Shift+]');

  setLanguagePreference('en');
  const enSwitch = settingsText('切换账号');
  const enQuick = settingsText('切回上个账号');
  setLanguagePreference('zh');
  ck('shortcut labels have English translations in i18n-settings',
    enSwitch === 'Switch account' && enQuick !== '切回上个账号' && !/\p{Script=Han}/u.test(enQuick));

  setLanguagePreference('zh');
  const zhToast = t('accounts.switchedToast', { name: 'admin @ hub.a' });
  const zhTip = t('accounts.switchTooltip', { name: 'admin @ hub.a', shortcut: '⌘⇧A' });
  setLanguagePreference('en');
  const enToast = t('accounts.switchedToast', { name: 'admin @ hub.a' });
  const enTip = t('accounts.switchTooltip', { name: 'admin @ hub.a', shortcut: '⌘⇧A' });
  setLanguagePreference('zh');
  ck('new account switch toast & tooltip i18n exist in zh and en',
    zhToast.includes('已切换至') && zhTip.includes('⌘⇧A')
    && enToast.includes('Switched') && enTip.includes('⌘⇧A'));
}

// ── 5. 桌面端与移动端接线守卫 + 零 console.* ──
{
  const app = read('App.tsx');
  const agents = read('src/AgentsScreen.tsx');
  const switcher = read('src/AccountSwitcher.tsx');
  const mruSrc = read('src/account-mru.ts');

  ck('desktop-rail mounts persistent current-account avatar button using accountAvatarTone & tooltip',
    app.includes('testID="desktop-rail-account"')
    && app.includes('accountAvatarTone(')
    && app.includes('accounts.switchTooltip'));

  ck('DesktopWorkspace dispatches accountSwitcher & quickSwitchAccount shortcuts and displays persistent toast',
    app.includes("action.kind === 'accountSwitcher'")
    && app.includes("action.kind === 'quickSwitchAccount'")
    && app.includes('pickQuickSwitchTarget(')
    && app.includes('accounts.switchedToast'));

  ck('App records MRU on account activation and mounts global AccountSwitcher',
    app.includes('recordAccountUsed(')
    && app.includes('<AccountSwitcher'));

  ck('mobile AgentsScreen header mounts compact current-account avatar trigger without clipping',
    agents.includes('testID="mobile-account-switcher-btn"')
    && agents.includes('onOpenAccountSwitcher')
    && app.includes('onOpenAccountSwitcher={'));

  ck('AccountSwitcher orders by MRU, wires keyboard navigation, and shows 1-9 keycap hints on dialog',
    switcher.includes('orderProfilesByMru(')
    && switcher.includes('accountSwitcherKeyAction(')
    && switcher.includes('account-switch-kbd-'));

  ck('zero console.* in src/account-mru.ts and src/AccountSwitcher.tsx',
    !/\bconsole\.(log|info|warn|error|debug)\s*\(/.test(mruSrc)
    && !/\bconsole\.(log|info|warn|error|debug)\s*\(/.test(switcher));
}

console.log(`\naccount-fast-switch (#7015): ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
