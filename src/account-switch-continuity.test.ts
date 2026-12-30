// #7016 (parent #7014, PR2/3): 切账号按 profileId 记住并恢复上次会话 + 修复跨 Hub pinCarry 横幅与 UUID 暴露
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ACCOUNT_LAST_CHAT_KEY,
  MAX_LAST_CHAT_ENTRIES,
  __resetAccountLastChatsForTest,
  forgetAccountLastChat,
  isAccountChatTargetAccessible,
  isSameAccountChatScreen,
  onAccountLastChatStorageChange,
  recallAccountLastChatEntry,
  recallAccountLastChatScreen,
  rememberAccountLastChat,
} from './account-last-chat';
import { formatPinCarrySourceLabel, loadPinnedChats, sameHubOtherProfilePins, savePinnedChats } from './desktop-chat-menu';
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

  // Put pins on hub1 (uuidA), hub2 (uuidD - 3rd account on Hub2), and an orphaned unknown UUID
  const uuidD = 'prof_5e4d3c2b-7745-4e34-6d4d-444444444444';
  const profilesWithC = [
    ...profiles,
    { profileId: uuidD, serverUrl: 'https://hub2.example.org', username: 'dave', displayName: 'Dave' },
  ];
  savePinnedChats(['通信鸽', '运维牛'], uuidA);
  savePinnedChats(['hub2-bot-1', 'hub2-bot-2'], uuidD);
  savePinnedChats(['ghost-bot'], uuidOrphan);
  ck('pins saved under hub1 profile', loadPinnedChats(uuidA).length === 2);

  // P1-1: A@Hub1 (pinned) -> C@Hub2 (0 pins), even though D@Hub2 has 2 pins -> MUST stay silent!
  const crossHubWithThird = sameHubOtherProfilePins(
    { profileId: uuidC, serverUrl: 'https://hub2.example.org' },
    profilesWithC,
    undefined,
    { fromProfileId: uuidA, fromServerUrl: 'https://hub1.example.org', toProfileId: uuidC, toServerUrl: 'https://hub2.example.org' },
  );
  ck('P1-1: cross-Hub A@Hub1->C@Hub2 stays silent even when 3rd account D@Hub2 has pins', crossHubWithThird === null, crossHubWithThird);

  // P1-1: D@Hub2 (pinned) -> C@Hub2 (0 pins) -> prompts D!
  const sameHubFromD = sameHubOtherProfilePins(
    { profileId: uuidC, serverUrl: 'https://hub2.example.org' },
    profilesWithC,
    undefined,
    { fromProfileId: uuidD, fromServerUrl: 'https://hub2.example.org', toProfileId: uuidC, toServerUrl: 'https://hub2.example.org' },
  );
  ck('P1-1: same-Hub D@Hub2->C@Hub2 prompts source D specifically',
    sameHubFromD !== null && sameHubFromD.profileId === uuidD && sameHubFromD.aliases.length === 2);

  // Same-Hub: hub1 (uuidA) -> hub1 (uuidB) with trailing slash difference -> prompts A with readable label & zero raw UUID!
  const sameHub = sameHubOtherProfilePins(
    { profileId: uuidB, serverUrl: 'https://hub1.example.org/' },
    profiles,
    undefined,
    { fromProfileId: uuidA, fromServerUrl: 'https://hub1.example.org', toProfileId: uuidB, toServerUrl: 'https://hub1.example.org/' },
  );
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
    { fromProfileId: uuidA, fromServerUrl: 'https://hub1.example.org', toProfileId: uuidB, toServerUrl: 'https://hub1.example.org/' },
  );
  ck('dismissed same-Hub pinCarry source is skipped', dismissed === null);

  // No switch origin (cold start) or orphaned UUID -> never triggers pinCarry
  const noOrigin = sameHubOtherProfilePins({ profileId: uuidB, serverUrl: 'https://hub1.example.org' }, profiles, undefined, null);
  mem.clear();
  savePinnedChats(['ghost-bot'], uuidOrphan);
  const orphanCheck = sameHubOtherProfilePins(
    { profileId: uuidB, serverUrl: 'https://hub1.example.org' },
    profiles,
    undefined,
    { fromProfileId: uuidOrphan, fromServerUrl: 'https://hub1.example.org', toProfileId: uuidB, toServerUrl: 'https://hub1.example.org' },
  );
  ck('cold start (no origin) and orphaned UUID key never trigger pinCarry', noOrigin === null && orphanCheck === null);

  // P2-2: Long username truncation keeps @ maskedHost and collision #tag intact
  const longProfile1 = { profileId: 'p_l1', serverUrl: 'https://hub1.example.org', username: 'international.design.operations' };
  const longProfile2 = { profileId: 'p_l2', serverUrl: 'https://hub2.example.org', username: 'international.design.operations' };
  const longTag = disambiguatedAccountTag(longProfile1, [longProfile1, longProfile2]);
  const compactSource = formatPinCarrySourceLabel(longProfile1, [longProfile1, longProfile2]);
  const shortSource = formatPinCarrySourceLabel(profiles[0], profiles);
  ck('P2-2: long username is truncated cleanly while preserving masked host and #tag; short username stays intact',
    compactSource.includes('…')
    && compactSource.includes('@ h.e****.org')
    && compactSource.endsWith(longTag)
    && compactSource.length <= 42
    && shortSource.startsWith('alice @ h.e****.org'));

  delete (globalThis as any).localStorage;
}

// ── 2b. P1-2: 恢复目标可访问性校验（合法子网保留 / 不可访问旧网回退 / 已删目标回退）──
{
  installMockLocalStorage();
  __resetAccountLastChatsForTest();

  const cfgA = { profileId: 'prof-a', serverUrl: 'https://hub-a.example.org', networkId: 'net9' };
  rememberAccountLastChat('prof-a', cfgA, { name: 'chat', alias: 'sub-bot', networkId: 'net0' }, 1000);

  // Fixture 1: Valid accessible sub-network (account default is net9, but net0 is still accessible & sub-bot exists in net0)
  const validSubNet = recallAccountLastChatScreen('prof-a', cfgA, {
    accessibleNetworkIds: ['net9', 'net0'],
    chatTargets: [{ alias: 'sub-bot', networkId: 'net0' }, { alias: 'main-bot', networkId: 'net9' }],
  });
  ck('P1-2 fixture 1: valid accessible sub-network chat (net0) is preserved even when default network is net9',
    validSubNet?.name === 'chat' && validSubNet.alias === 'sub-bot' && validSubNet.networkId === 'net0');

  // Fixture 2: Inaccessible old network (net0 removed from accessibleNetworkIds -> falls back to null / agents)
  const revokedNet = recallAccountLastChatScreen('prof-a', cfgA, {
    accessibleNetworkIds: ['net9'],
    chatTargets: [{ alias: 'main-bot', networkId: 'net9' }],
  });
  ck('P1-2 fixture 2: inaccessible old network (net0 not in accessibleNetworkIds) falls back to agents',
    revokedNet === null);

  // Fixture 3: Deleted / revoked target (net0 still accessible, but sub-bot no longer in chatTargets -> falls back to agents)
  const deletedChat = recallAccountLastChatScreen('prof-a', cfgA, {
    accessibleNetworkIds: ['net9', 'net0'],
    chatTargets: [{ alias: 'other-bot', networkId: 'net0' }],
  });
  ck('P1-2 fixture 3: deleted chat target falls back to agents', deletedChat === null);

  // DM and Group deleted-target checks
  ck('P1-2: deleted dm peer or group target returns false from isAccountChatTargetAccessible',
    !isAccountChatTargetAccessible({ name: 'dm', alias: 'bob', userId: 'u-deleted' }, cfgA, { accessibleNetworkIds: ['net9'], dmUserIds: ['u-alive'] })
    && isAccountChatTargetAccessible({ name: 'dm', alias: 'alice', userId: 'u-alive' }, cfgA, { accessibleNetworkIds: ['net9'], dmUserIds: ['u-alive'] })
    && !isAccountChatTargetAccessible({ name: 'group', alias: 'grp-gone' }, cfgA, { accessibleNetworkIds: ['net9'], groupIds: ['grp-alive'] })
    && isAccountChatTargetAccessible({ name: 'group', alias: 'grp-alive' }, cfgA, { accessibleNetworkIds: ['net9'], groupIds: ['grp-alive'] }));

  ck('isSameAccountChatScreen accurately matches restored screens for safe async fallback',
    isSameAccountChatScreen({ name: 'chat', alias: 'sub-bot', networkId: 'net0' }, { name: 'chat', alias: 'sub-bot', networkId: 'net0' })
    && !isSameAccountChatScreen({ name: 'chat', alias: 'other-bot', networkId: 'net0' }, { name: 'chat', alias: 'sub-bot', networkId: 'net0' })
    && !isSameAccountChatScreen({ name: 'agents' }, { name: 'chat', alias: 'sub-bot', networkId: 'net0' }));

  // P1-2 Race 2 (Compare-and-Delete): restore old -> user manually picks fresh -> late check for old MUST NOT wipe fresh!
  __resetAccountLastChatsForTest();
  rememberAccountLastChat('prof-a', cfgA, { name: 'chat', alias: 'old-bot', networkId: 'net0' }, 2000);
  const restoredEntry = recallAccountLastChatEntry('prof-a', cfgA);
  // Idempotent re-remember of same restored screen (from useEffect([cfg, screen])) preserves version
  rememberAccountLastChat('prof-a', cfgA, { name: 'chat', alias: 'old-bot', networkId: 'net0' }, 2050);
  const afterIdempotent = recallAccountLastChatEntry('prof-a', cfgA);
  ck('P1-2 Race 2: idempotent rememberAccountLastChat preserves stored version for restored screen',
    restoredEntry !== null && afterIdempotent !== null && afterIdempotent.updatedAt === restoredEntry.updatedAt);

  // User manually switches to fresh while async verification of old-bot is still in flight
  rememberAccountLastChat('prof-a', cfgA, { name: 'chat', alias: 'fresh-bot', networkId: 'net9' }, 2050);
  const deletedFresh = forgetAccountLastChat('prof-a', restoredEntry!.screen, restoredEntry!.updatedAt);
  const recalledAfterLateOld = recallAccountLastChatScreen('prof-a', cfgA);
  ck('P1-2 Race 2: late invalidation of old does NOT delete manually selected fresh; A->B->A restores fresh',
    deletedFresh === false
    && recalledAfterLateOld?.name === 'chat'
    && recalledAfterLateOld.alias === 'fresh-bot'
    && recalledAfterLateOld.networkId === 'net9');

  // If user re-opens old-bot later (new version), stale earlier version still does NOT delete it
  rememberAccountLastChat('prof-a', cfgA, { name: 'chat', alias: 'old-bot', networkId: 'net0' }, 2050);
  const staleVersionDel = forgetAccountLastChat('prof-a', restoredEntry!.screen, restoredEntry!.updatedAt);
  const latestOldEntry = recallAccountLastChatEntry('prof-a', cfgA);
  const exactVersionDel = latestOldEntry ? forgetAccountLastChat('prof-a', latestOldEntry.screen, latestOldEntry.updatedAt) : false;
  ck('P1-2 Race 2: stale version cannot delete newer same-target record, while exact identity+version deletes cleanly',
    staleVersionDel === false
    && latestOldEntry !== null
    && latestOldEntry.updatedAt > restoredEntry!.updatedAt
    && exactVersionDel === true
    && recallAccountLastChatScreen('prof-a', cfgA) === null);

  delete (globalThis as any).localStorage;
  __resetAccountLastChatsForTest();
}

// ── 3. 文案 i18n（含单复数 P2-1）与 App.tsx 接线守卫（含 P2-3 44×44 热区）──
{
  setLanguagePreference('zh');
  const zhOne = t('accounts.pinCarryPromptOne', { name: 'alice @ h.e****.org' });
  const zhMany = t('accounts.pinCarryPrompt', { name: 'alice @ h.e****.org', count: '2' });
  const zhAccept = t('accounts.pinCarryAccept');
  const zhDismiss = t('accounts.pinCarryDismiss');
  setLanguagePreference('en');
  const enOne = t('accounts.pinCarryPromptOne', { name: 'alice @ h.e****.org' });
  const enMany = t('accounts.pinCarryPrompt', { name: 'alice @ h.e****.org', count: '2' });
  const enAccept = t('accounts.pinCarryAccept');
  const enDismiss = t('accounts.pinCarryDismiss');
  setLanguagePreference('zh');

  ck('P2-1: pinCarry i18n handles singular (1 pinned chat) and plural (2 pinned chats) cleanly in zh and en',
    zhOne.includes('1') && zhMany.includes('2') && zhAccept === '沿用' && zhDismiss === '忽略'
    && enOne === 'Carry over 1 pinned chat from alice @ h.e****.org?'
    && enMany === 'Carry over 2 pinned chats from alice @ h.e****.org?'
    && !/\p{Script=Han}/u.test(enOne)
    && enAccept !== 'accounts.pinCarryAccept' && enDismiss !== 'accounts.pinCarryDismiss');

  const app = read('App.tsx');
  const lastChatSrc = read('src/account-last-chat.ts');

  ck('App wires per-account last-chat hydrate, remember, restore + async target validation with generation guard, and compare-and-delete',
    app.includes('hydrateAccountLastChats()')
    && app.includes('rememberAccountLastChat(')
    && app.includes('recallAccountLastChatEntry(')
    && app.includes('isAccountChatTargetAccessible(')
    && app.includes('accountRestoreGenRef')
    && app.includes('if (!forgetAccountLastChat(targetProfileId, restored, restoredEntry.updatedAt)) return;')
    && app.includes('forgetAccountLastChat(sessionIdOf(cfg))'));

  // P1-2 Race 1 wiring: hydrateProfileLocalState checks generation before binding local state,
  // and activateProfile / reloadMainSession check generation before committing lastAccountSwitch, setCfg, and setScreen
  const hydrateSlice = app.slice(app.indexOf('const hydrateProfileLocalState = async'), app.indexOf('const removeActiveProfile = async'));
  const activateSlice = app.slice(app.indexOf('const activateProfile = async'), app.indexOf('const reloadEditedProfile ='));
  const reloadSlice = app.slice(app.indexOf('reloadMainSession.current = async'), app.indexOf('useEffect(() => {\n    if (!trayWindow && !settingsWindow)'));
  ck('P1-2 Race 1: hydrateProfileLocalState guards local-state bindings with generation check',
    hydrateSlice.includes('accountRestoreGenRef.current !== startGen')
    && hydrateSlice.indexOf('accountRestoreGenRef.current !== startGen') < hydrateSlice.indexOf('initLocalAvatars(')
    && hydrateSlice.indexOf('accountRestoreGenRef.current !== startGen') < hydrateSlice.indexOf('bindUnreadProfile('));
  ck('P1-2 Race 1: activateProfile and reloadMainSession abort stale switch before committing local state, lastAccountSwitch, setCfg, or setScreen',
    activateSlice.includes('if (accountRestoreGenRef.current !== gen) return;')
    && activateSlice.includes('!(await hydrateProfileLocalState(next, gen))')
    && activateSlice.indexOf('!(await hydrateProfileLocalState(next, gen))') < activateSlice.indexOf('setLastAccountSwitch(')
    && activateSlice.indexOf('!(await hydrateProfileLocalState(next, gen))') < activateSlice.indexOf('setCfg(next)')
    && reloadSlice.includes('!(await hydrateProfileLocalState(next, gen))')
    && reloadSlice.indexOf('!(await hydrateProfileLocalState(next, gen))') < reloadSlice.indexOf('setCfg(next)'));

  ck('App binds pinCarry to lastAccountSwitch, uses compact source label & singular/plural prompt & >=44x44 buttons, never raw UUID',
    app.includes('sameHubOtherProfilePins(')
    && app.includes('lastAccountSwitch')
    && app.includes('formatPinCarrySourceLabel(')
    && app.includes('accounts.pinCarryPromptOne')
    && app.includes('minWidth: 44')
    && app.includes('minHeight: 44')
    && !app.includes("pinCarry.profileId ?? '另一个账号'"));

  ck('zero console.* in src/account-last-chat.ts',
    !/\bconsole\.(log|info|warn|error|debug)\s*\(/.test(lastChatSrc));
}

console.log(`\naccount-switch-continuity (#7016): ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
