// #6989 PR2 — Unit & contract tests for the standalone Tauri desktop Org Goal window & cross-window save sync.
// Run: bun src/org-goal-window.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyFetchedOrgGoalDetailToDraft,
  hasUnsavedOrgGoalChanges,
  sameOrgGoalEditorCfg,
} from './org-goal-editor-model';
import {
  canOpenOrgGoalWindow,
  closeWebviewWindowForcefully,
  isMatchingOrgGoalSavedEvent,
  ORG_GOAL_WINDOW_MIN,
  ORG_GOAL_WINDOW_SIZE,
  orgGoalWindowLabel,
  orgGoalWindowUrl,
  openOrgGoalWindow,
  parseOrgGoalSavedEvent,
  readOrgGoalWindow,
} from './org-goal-window';

let pass = 0;
let total = 0;
const ck = (name: string, ok: boolean, extra = '') => {
  total++;
  if (ok) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    console.log(`  ✗ ${name}${extra ? ` (${extra})` : ''}`);
  }
};

const ROOT = join(import.meta.dir, '..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n?/g, '\n');

const run = async () => {
  const scope = {
    profileId: 'prof_1',
    serverUrl: 'https://hub.example.com',
    networkId: 'net_alpha',
    scopeId: 'dept_client',
    scopeName: '客户端团队',
  };
  const label = orgGoalWindowLabel(scope);
  ck('Window label uses org-goal-<hex> within Tauri charset and distinguishes scopes/accounts',
    /^org-goal-[0-9a-f]+$/.test(label)
    && label === orgGoalWindowLabel(scope)
    && label !== orgGoalWindowLabel({ ...scope, scopeId: 'root' })
    && label !== orgGoalWindowLabel({ ...scope, profileId: 'prof_2' }));

  const url = orgGoalWindowUrl(scope);
  ck('Window URL round-trips through readOrgGoalWindow and carries zero credentials',
    url.startsWith('/?orgGoal=')
    && !/token|utok_|secret|password/i.test(url)
    && JSON.stringify(readOrgGoalWindow(url.slice(1))) === JSON.stringify(scope));

  ck('readOrgGoalWindow rejects missing network/scope or non-http server URLs',
    readOrgGoalWindow('?orgGoal=root&server=javascript:alert(1)&network=net_1') === null
    && readOrgGoalWindow('?orgGoal=root&server=https://hub.example.com') === null
    && readOrgGoalWindow('?settings=1') === null);

  ck('Window default & minimum dimensions match spec (1080x760, min 760x540)',
    ORG_GOAL_WINDOW_SIZE.width === 1080
    && ORG_GOAL_WINDOW_SIZE.height === 760
    && ORG_GOAL_WINDOW_MIN.width === 760
    && ORG_GOAL_WINDOW_MIN.height === 540);

  ck('Outside Tauri (Web / Mobile), canOpenOrgGoalWindow and openOrgGoalWindow return false cleanly',
    !canOpenOrgGoalWindow() && (await openOrgGoalWindow(scope)) === false);

  // Regression (#6989): closeOrgGoalWindow prefers destroy() so force-close bypasses onCloseRequested,
  // and falls back to close() when destroy() is unavailable or throws.
  const calls1: string[] = [];
  await closeWebviewWindowForcefully({
    destroy: async () => { calls1.push('destroy'); },
    close: async () => { calls1.push('close'); },
  });
  const calls2: string[] = [];
  await closeWebviewWindowForcefully({
    close: async () => { calls2.push('close'); },
  });
  const calls3: string[] = [];
  await closeWebviewWindowForcefully({
    destroy: async () => { calls3.push('destroy-err'); throw new Error('acl denied'); },
    close: async () => { calls3.push('close'); },
  });
  ck('closeWebviewWindowForcefully prefers destroy() and falls back to close() when unavailable or rejected',
    JSON.stringify(calls1) === JSON.stringify(['destroy'])
    && JSON.stringify(calls2) === JSON.stringify(['close'])
    && JSON.stringify(calls3) === JSON.stringify(['destroy-err', 'close']));

  const parsedEv = parseOrgGoalSavedEvent({
    profileId: 'prof_1',
    serverUrl: 'https://hub.example.com/',
    networkId: 'net_alpha',
    scopeId: 'dept_client',
    from: 'org-goal-1234',
    detail: {
      network_id: 'net_alpha',
      scope_id: 'dept_client',
      goal: '新目标',
      doc: '## 重点',
      has_doc: true,
      updated_at: '2026-12-29T01:00:00Z',
      ancestors: [],
    },
  });
  ck('Cross-window saved event enforces profileId + server + network isolation while ignoring self',
    parsedEv !== null
    && isMatchingOrgGoalSavedEvent(parsedEv, { profileId: 'prof_1', serverUrl: 'https://hub.example.com', networkId: 'net_alpha', myLabel: 'main' }) === true
    && isMatchingOrgGoalSavedEvent(parsedEv, { profileId: 'prof_2', serverUrl: 'https://hub.example.com', networkId: 'net_alpha', myLabel: 'main' }) === false
    && isMatchingOrgGoalSavedEvent(parsedEv, { profileId: 'prof_1', serverUrl: 'https://hub.example.com', networkId: 'net_alpha', myLabel: 'org-goal-1234' }) === false
    && isMatchingOrgGoalSavedEvent(parsedEv, { profileId: 'prof_1', serverUrl: 'https://other.example.com', networkId: 'net_alpha', myLabel: 'main' }) === false
    && isMatchingOrgGoalSavedEvent(parsedEv, { profileId: 'prof_1', serverUrl: 'https://hub.example.com', networkId: 'net_beta', myLabel: 'main' }) === false);

  const winSrc = read('src/OrgGoalEditorWindow.tsx');
  const cardSrc = read('src/OrgGoalCard.tsx');
  const openerSrc = read('src/org-goal-window.ts');
  const appSrc = read('App.tsx');

  ck('OrgGoalCard wires openOrgGoalWindow and subscribeOrgGoalWindowSaved with spacious fallback',
    cardSrc.includes('openOrgGoalWindow')
    && cardSrc.includes('subscribeOrgGoalWindowSaved')
    && cardSrc.includes('maxWidth={1160}'));

  ck('OrgGoalEditorWindow mounts MacTitleStrip, theme sync, session guard, strict profileId match, and native close guard',
    winSrc.includes('<MacTitleStrip />')
    && winSrc.includes('followThemeInSettingsTitleBar')
    && winSrc.includes('onDesktopThemeStorageChange')
    && winSrc.includes('SETTINGS_SESSION_EVENT')
    && winSrc.includes('stored.profileId !== scope.profileId')
    && winSrc.includes('onCloseRequested')
    && winSrc.includes('emitOrgGoalWindowSaved'));

  // Regression (#2554 review): SETTINGS_SESSION_EVENT must not reset cfg or wipe dirty doc draft
  const cfg1 = { profileId: 'prof_1', serverUrl: 'https://hub.example.com', token: 'utok_a', networkId: 'net_alpha' };
  const cfg1Clone = { ...cfg1 };
  const cfgNewToken = { ...cfg1, token: 'utok_b' };
  const cfgNewNet = { ...cfg1, networkId: 'net_beta' };
  const cfgNewProf = { ...cfg1, profileId: 'prof_2' };
  ck('sameOrgGoalEditorCfg keeps identical session untouched across SETTINGS_SESSION_EVENT and detects real changes',
    sameOrgGoalEditorCfg(cfg1, cfg1Clone) === true
    && sameOrgGoalEditorCfg(null, cfg1) === false
    && sameOrgGoalEditorCfg(cfg1, cfgNewToken) === false
    && sameOrgGoalEditorCfg(cfg1, cfgNewNet) === false
    && sameOrgGoalEditorCfg(cfg1, cfgNewProf) === false);

  const dirtyMerge = applyFetchedOrgGoalDetailToDraft({
    currentGoal: '旧目标',
    currentDoc: '## 未保存的重点草稿\n- 绝不能被 session 重载覆盖',
    fetchedGoal: '远端目标',
    fetchedDoc: '## 远端旧正文',
    touched: { goal: false, doc: true },
  });
  ck('applyFetchedOrgGoalDetailToDraft preserves dirty docDraft and keeps dirty=true when detail arrives',
    dirtyMerge.nextDoc === '## 未保存的重点草稿\n- 绝不能被 session 重载覆盖'
    && dirtyMerge.nextGoal === '远端目标'
    && dirtyMerge.nextTouched.doc === true
    && dirtyMerge.nextTouched.goal === false
    && hasUnsavedOrgGoalChanges(dirtyMerge.initial, { goal: dirtyMerge.nextGoal, doc: dirtyMerge.nextDoc }, dirtyMerge.nextTouched) === true);

  const cleanMerge = applyFetchedOrgGoalDetailToDraft({
    currentGoal: '',
    currentDoc: '',
    fetchedGoal: '初始目标',
    fetchedDoc: '## 初始正文',
    touched: { goal: false, doc: false },
  });
  ck('applyFetchedOrgGoalDetailToDraft populates untouched fields cleanly on initial load',
    cleanMerge.nextGoal === '初始目标'
    && cleanMerge.nextDoc === '## 初始正文'
    && !hasUnsavedOrgGoalChanges(cleanMerge.initial, { goal: cleanMerge.nextGoal, doc: cleanMerge.nextDoc }, cleanMerge.nextTouched));

  ck('OrgGoalEditorWindow gates setCfg with sameOrgGoalEditorCfg and merges fetched detail without wiping dirty docDraft',
    winSrc.includes('sameOrgGoalEditorCfg(')
    && winSrc.includes('applyFetchedOrgGoalDetailToDraft(')
    && !winSrc.includes('touchedRef.current.doc = false;'));

  ck('org-goal-window.ts never touches tokens and App.tsx routes readOrgGoalWindow() to OrgGoalEditorWindow',
    !/token/i.test(openerSrc.replace(/\/\/.*$/gm, ''))
    && appSrc.includes('readOrgGoalWindow()')
    && appSrc.includes('<OrgGoalEditorWindow />'));

  for (const f of ['src/org-goal-window.ts', 'src/OrgGoalEditorWindow.tsx']) {
    ck(`${f} has zero console.* logs`, !/\bconsole\.(log|info|warn|error|debug)\s*\(/.test(read(f)));
  }

  console.log(`\norg-goal-window: ${pass}/${total} passed`);
  if (pass !== total) process.exit(1);
};

void run();
