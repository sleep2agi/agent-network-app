// #7016 (parent #7014, PR2/3): 切账号按 profileId 记住并恢复上次会话 + 修复跨 Hub pinCarry 横幅与 UUID 暴露
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ACCOUNT_LAST_CHAT_KEY,
  MAX_LAST_CHAT_ENTRIES,
  __resetAccountLastChatsForTest,
  forgetAccountLastChat,
  onAccountLastChatStorageChange,
  recallAccountLastChatScreen,
  rememberAccountLastChat,
} from './account-last-chat';
import { loadPinnedChats, sameHubOtherProfilePins, savePinnedChats } from './desktop-chat-menu';
import { disambiguatedAccountTag } from './account-mru';
import { maskedHubHost } from './mask-hub-address';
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

// ── 1. 按 profileId 持久化记录与恢复上次会话（chat / dm / group + networkId）──
{
  const mem = installMockLocalStorage();
  __resetAccountLastChatsForTest();

  const cfgA = { profileId: 'prof-a', serverUrl: 'https://hub-a.example.org', networkId: 'net-a' };
  const cfgB = { profileId: 'prof-b', serverUrl: 'https://hub-b.example.org', networkId: 'net-b' };
  const cfgC = { profileId: 'prof-c', serverUrl: 'https://hub-c.example.org', networkId: 'net-c' };

  rememberAccountLastChat('prof-a', cfgA, { name: 'chat', alias: '通信鸽', networkId: 'net-a-sub', daemonMgmt: true }, 1000);
  rememberAccountLastChat('prof-b', cfgB, { name: 'dm', alias: 'bob', userId: 'u-bob', displayName: 'Bob', avatarUrl: 'https://img/b.png' }, 2000);

  // Switch A -> B -> A: each account restores its own exact conversation
  const restoredA = recallAccountLastChatScreen('prof-a', cfgA);
  const restoredB = recallAccountLastChatScreen('prof-b', cfgB);
  const restoredC = recallAccountLastChatScreen('prof-c', cfgC);
  ck('chat screen with networkId & daemonMgmt restores cleanly for profile A',
    restoredA?.name === 'chat'
    && restoredA.alias === '通信鸽'
    && restoredA.networkId === 'net-a-sub'
    && restoredA.daemonMgmt === true);

  ck('dm screen restores cleanly for profile B without leaking into A or C',
    restoredB?.name === 'dm'
    && restoredB.alias === 'bob'
    && restoredB.userId === 'u-bob'
    && restoredB.displayName === 'Bob'
    && restoredB.avatarUrl === 'https://img/b.png'
    && restoredC === null);

  // Group chat record & restore
  rememberAccountLastChat('prof-b', cfgB, { name: 'group', alias: 'grp-1', groupName: '研发群' }, 3000);
  const restoredGroup = recallAccountLastChatScreen('prof-b', cfgB);
  ck('group screen updates and restores cleanly for profile B',
    restoredGroup?.name === 'group' && restoredGroup.alias === 'grp-1' && restoredGroup.groupName === '研发群');

  // Non-conversation screens do NOT overwrite remembered chat
  rememberAccountLastChat('prof-a', cfgA, { name: 'agents' } as any, 4000);
  rememberAccountLastChat('prof-a', cfgA, { name: 'settings' } as any, 4001);
  const stillA = recallAccountLastChatScreen('prof-a', cfgA);
  ck('non-conversation screens (agents/settings) preserve previously remembered chat',
    stillA?.name === 'chat' && stillA.alias === '通信鸽');

  // Safe fallback on missing networkId for dm/group, mismatched networkId, or hub URL change
  ck('dm/group safely falls back to null when target cfg lacks networkId or networkId differs',
    recallAccountLastChatScreen('prof-b', { ...cfgB, networkId: undefined }) === null
    && recallAccountLastChatScreen('prof-b', { ...cfgB, networkId: 'net-other' }) === null);

  ck('hub URL mismatch safely falls back to null instead of opening wrong-hub conversation',
    recallAccountLastChatScreen('prof-a', { ...cfgA, serverUrl: 'https://different.example.org' }) === null);

  // Trailing slash / case difference on same Hub still restores
  ck('canonical serverUrl normalization tolerates trailing slash and casing',
    recallAccountLastChatScreen('prof-a', { ...cfgA, serverUrl: 'HTTPS://HUB-A.EXAMPLE.ORG/' })?.alias === '通信鸽');

  // Corrupted storage payload degrades safely to null
  mem.set(ACCOUNT_LAST_CHAT_KEY, JSON.stringify({
    'prof-bad-1': { name: 'chat', alias: '   ', updatedAt: 10 },
    'prof-bad-2': { name: 'dm', alias: 'bob', userId: '', updatedAt: 10 },
    'prof-bad-3': { name: 'unknown', alias: 'x', updatedAt: 10 },
    'prof-ok': { name: 'chat', alias: 'ok-bot', hubKey: 'hub-a.example.org', updatedAt: 20 },
  }));
  ck('cross-window storage sync reloads valid entries and drops invalid/corrupted ones',
    !onAccountLastChatStorageChange('unrelated_key')
    && onAccountLastChatStorageChange(ACCOUNT_LAST_CHAT_KEY)
    && recallAccountLastChatScreen('prof-bad-1', cfgA) === null
    && recallAccountLastChatScreen('prof-bad-2', cfgB) === null
    && recallAccountLastChatScreen('prof-bad-3', cfgA) === null
    && recallAccountLastChatScreen('prof-ok', cfgA)?.alias === 'ok-bot');

  // Forget removes only target profile
  forgetAccountLastChat('prof-ok');
  ck('forgetAccountLastChat removes only the deleted profile entry',
    recallAccountLastChatScreen('prof-ok', cfgA) === null);

  // Bounded capacity eviction
  __resetAccountLastChatsForTest();
  mem.clear();
  for (let i = 0; i < MAX_LAST_CHAT_ENTRIES + 10; i++) {
    rememberAccountLastChat(`p-${i}`, { serverUrl: 'https://hub.example.org', networkId: 'n1' }, { name: 'chat', alias: `a-${i}` }, 1000 + i);
  }
  const parsed = JSON.parse(mem.get(ACCOUNT_LAST_CHAT_KEY) ?? '{}');
  ck('capacity limit evicts oldest profiles and keeps newest MAX_LAST_CHAT_ENTRIES',
    Object.keys(parsed).length === MAX_LAST_CHAT_ENTRIES
    && parsed['p-0'] === undefined
    && parsed[`p-${MAX_LAST_CHAT_ENTRIES + 9}`]?.alias === `a-${MAX_LAST_CHAT_ENTRIES + 9}`);

  // Storage failure degrades gracefully
  (globalThis as any).localStorage = {
    getItem: () => { throw new Error('denied'); },
    setItem: () => { throw new Error('denied'); },
  };
  __resetAccountLastChatsForTest();
  let noCrash = true;
  try {
    rememberAccountLastChat('p-mem', cfgA, { name: 'chat', alias: 'mem-bot' }, 5000);
  } catch { noCrash = false; }
  ck('last-chat store degrades gracefully in memory on storage error',
    noCrash && recallAccountLastChatScreen('p-mem', cfgA)?.alias === 'mem-bot');

  delete (globalThis as any).localStorage;
  __resetAccountLastChatsForTest();
}

// ── 2. pinCarry 仅限同 Hub 触发 + 展示可读账号名（绝不暴露原始 UUID）──
{
  const mem = installMockLocalStorage();
  const uuidA = 'prof_8f2c1a9d-4412-4b01-9e1a-111111111111';
  const uuidB = 'prof_9c3d2b0e-5523-4c12-8f2b-222222222222';
  const uuidC = 'prof_7a1b0c8f-6634-4d23-7e3c-333333333333';
  const uuidOrphan = 'prof_deadbeef-0000-0000-0000-999999999999';

  const profiles = [
    { profileId: uuidA, serverUrl: 'https://hub1.example.org', username: 'alice', displayName: 'Alice' },
    { profileId: uuidB, serverUrl: 'https://hub1.example.org/', username: 'bob', displayName: 'Bob' },
    { profileId: uuidC, serverUrl: 'https://hub2.example.org', username: 'carol', displayName: 'Carol' },
  ];

  // Put pins on hub1 (uuidA) and an orphaned unknown UUID
  savePinnedChats(['通信鸽', '运维牛'], uuidA);
  savePinnedChats(['ghost-bot'], uuidOrphan);
  ck('pins saved under hub1 profile', loadPinnedChats(uuidA).length === 2);

  // Cross-Hub: hub2 (uuidC) has 0 pins, hub1 (uuidA) has 2 pins -> MUST return null!
  const crossHub = sameHubOtherProfilePins({ profileId: uuidC, serverUrl: 'https://hub2.example.org' }, profiles);
  ck('cross-Hub switch never suggests carrying pins from another Hub', crossHub === null, crossHub);

  // Same-Hub: hub1 (uuidB) has 0 pins, hub1 (uuidA) has 2 pins -> returns uuidA with sourceProfile!
  const sameHub = sameHubOtherProfilePins({ profileId: uuidB, serverUrl: 'https://hub1.example.org/' }, profiles);
  const tag = sameHub ? disambiguatedAccountTag(sameHub.sourceProfile, profiles) : '';
  const readableLabel = sameHub
    ? `${sameHub.sourceProfile.username} @ ${maskedHubHost(sameHub.sourceProfile.serverUrl)}${tag ? ` ${tag}` : ''}`
    : '';
  ck('same-Hub switch returns sourceProfile with readable masked label and zero raw UUID',
    sameHub !== null
    && sameHub.profileId === uuidA
    && sameHub.aliases.length === 2
    && readableLabel.includes('alice @ h.e****.org')
    && !readableLabel.includes(uuidA)
    && !readableLabel.includes('prof_'));

  // Dismissed same-Hub source is skipped
  const dismissed = sameHubOtherProfilePins(
    { profileId: uuidB, serverUrl: 'https://hub1.example.org/' },
    profiles,
    id => id === uuidA,
  );
  ck('dismissed same-Hub pinCarry source is skipped', dismissed === null);

  // Orphaned UUID key in localStorage is never surfaced even if no other profile has pins
  mem.clear();
  savePinnedChats(['ghost-bot'], uuidOrphan);
  const orphanCheck = sameHubOtherProfilePins({ profileId: uuidB, serverUrl: 'https://hub1.example.org' }, profiles);
  ck('orphaned localStorage pin key with unknown UUID never triggers pinCarry', orphanCheck === null);

  delete (globalThis as any).localStorage;
}

// ── 3. 文案 i18n 与 App.tsx 接线守卫 ──
{
  setLanguagePreference('zh');
  const zhPrompt = t('accounts.pinCarryPrompt', { name: 'alice @ h.e****.org', count: '2' });
  const zhAccept = t('accounts.pinCarryAccept');
  const zhDismiss = t('accounts.pinCarryDismiss');
  setLanguagePreference('en');
  const enPrompt = t('accounts.pinCarryPrompt', { name: 'alice @ h.e****.org', count: '2' });
  const enAccept = t('accounts.pinCarryAccept');
  const enDismiss = t('accounts.pinCarryDismiss');
  setLanguagePreference('zh');

  ck('pinCarry i18n strings exist in zh and en without stray braces',
    zhPrompt.includes('alice @ h.e****.org') && zhPrompt.includes('2') && zhAccept === '沿用' && zhDismiss === '忽略'
    && enPrompt.includes('alice @ h.e****.org') && enPrompt.includes('2') && !/\p{Script=Han}/u.test(enPrompt)
    && enAccept !== 'accounts.pinCarryAccept' && enDismiss !== 'accounts.pinCarryDismiss');

  const app = read('App.tsx');
  const lastChatSrc = read('src/account-last-chat.ts');

  ck('App wires per-account last-chat hydrate, remember, restore in activateProfile, and forget on remove',
    app.includes('hydrateAccountLastChats()')
    && app.includes('rememberAccountLastChat(')
    && app.includes('recallAccountLastChatScreen(')
    && app.includes('forgetAccountLastChat('));

  ck('App uses sameHubOtherProfilePins and accountLabel for pinCarry banner, never raw pinCarry.profileId in UI text',
    app.includes('sameHubOtherProfilePins(')
    && app.includes('accountLabel(pinCarry.sourceProfile, accountProfiles)')
    && !app.includes("pinCarry.profileId ?? '另一个账号'")
    && app.includes("t('accounts.pinCarryPrompt'"));

  ck('zero console.* in src/account-last-chat.ts',
    !/\bconsole\.(log|info|warn|error|debug)\s*\(/.test(lastChatSrc));
}

console.log(`\naccount-switch-continuity (#7016): ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
