// #6991 — Unit & contract tests for the standalone Tauri desktop Organization window.
// Run: bun src/org-workspace-window.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { closeWebviewWindowForcefully } from './org-goal-window';
import {
  canOpenOrgWorkspaceWindow,
  ORG_WORKSPACE_WINDOW_MIN,
  ORG_WORKSPACE_WINDOW_SIZE,
  orgWorkspaceWindowLabel,
  orgWorkspaceWindowUrl,
  openOrgWorkspaceWindow,
  readOrgWorkspaceWindow,
  sameOrgWorkspaceCfg,
} from './org-workspace-window';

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
    networkName: '主网',
  };

  const label = orgWorkspaceWindowLabel(scope);
  ck('Window label uses org-workspace-<hex> and isolates profile/server/network',
    /^org-workspace-[0-9a-f]+$/.test(label)
    && label === orgWorkspaceWindowLabel(scope)
    && label === orgWorkspaceWindowLabel({ ...scope, serverUrl: 'https://hub.example.com/' })
    && label !== orgWorkspaceWindowLabel({ ...scope, networkId: 'net_beta' })
    && label !== orgWorkspaceWindowLabel({ ...scope, profileId: 'prof_2' }));

  const url = orgWorkspaceWindowUrl(scope);
  ck('Window URL round-trips through readOrgWorkspaceWindow and carries zero credentials',
    url.startsWith('/?orgWindow=1&')
    && !/token|utok_|secret|password/i.test(url)
    && JSON.stringify(readOrgWorkspaceWindow(url.slice(1))) === JSON.stringify(scope));

  ck('readOrgWorkspaceWindow rejects missing network or non-http server URLs',
    readOrgWorkspaceWindow('?orgWindow=1&server=javascript:alert(1)&network=net_1') === null
    && readOrgWorkspaceWindow('?orgWindow=1&server=https://hub.example.com') === null
    && readOrgWorkspaceWindow('?orgGoal=root&server=https://hub.example.com&network=net_1') === null
    && readOrgWorkspaceWindow('?settings=1') === null);

  ck('Window dimensions are roomy for org chart + member panel (1220x820, min 820x580)',
    ORG_WORKSPACE_WINDOW_SIZE.width === 1220
    && ORG_WORKSPACE_WINDOW_SIZE.height === 820
    && ORG_WORKSPACE_WINDOW_MIN.width === 820
    && ORG_WORKSPACE_WINDOW_MIN.height === 580);

  ck('Outside Tauri (Web / Mobile), canOpenOrgWorkspaceWindow and openOrgWorkspaceWindow return false',
    !canOpenOrgWorkspaceWindow() && (await openOrgWorkspaceWindow(scope)) === false);

  ck('sameOrgWorkspaceCfg detects unchanged vs changed session snapshots cleanly',
    sameOrgWorkspaceCfg(
      { profileId: 'p1', serverUrl: 'https://hub.example.com', token: 'utok_1', networkId: 'net_a', username: 'admin' },
      { profileId: 'p1', serverUrl: 'https://hub.example.com', token: 'utok_1', networkId: 'net_a', username: 'admin' },
    ) === true
    && sameOrgWorkspaceCfg(
      { profileId: 'p1', serverUrl: 'https://hub.example.com', token: 'utok_1', networkId: 'net_a', username: 'admin' },
      { profileId: 'p1', serverUrl: 'https://hub.example.com', token: 'utok_2', networkId: 'net_a', username: 'admin' },
    ) === false
    && sameOrgWorkspaceCfg(null, { serverUrl: 'https://hub.example.com', token: 'utok_1' }) === false);

  // Forced close contract (app#2564): destroy preferred, fallback to close
  const calls: string[] = [];
  await closeWebviewWindowForcefully({
    destroy: async () => { calls.push('destroy'); },
    close: async () => { calls.push('close'); },
  });
  ck('closeWebviewWindowForcefully prefers destroy() on Org window close', JSON.stringify(calls) === JSON.stringify(['destroy']));

  // Capabilities & wiring checks
  const caps = JSON.parse(read('src-tauri/capabilities/default.json')) as { windows: string[]; permissions: unknown[] };
  const perms = caps.permissions.map(x => (typeof x === 'string' ? x : (x as { identifier?: string }).identifier ?? ''));
  ck('Tauri capabilities cover org-workspace-* and allow destroy + close',
    caps.windows.includes('org-workspace-*')
    && perms.includes('core:window:allow-destroy')
    && perms.includes('core:window:allow-close'));

  const winHelper = read('src/org-workspace-window.ts');
  const winComp = read('src/OrgWorkspaceWindow.tsx');
  const orgWs = read('src/OrgWorkspace.tsx');
  const orgScreen = read('src/AgentOrgScreen.tsx');
  const app = read('App.tsx');

  ck('org-workspace-window.ts delegates closing to closeWebviewWindowForcefully and has zero console.*',
    winHelper.includes('closeWebviewWindowForcefully') && !/console\./.test(winHelper));

  ck('OrgWorkspaceWindow handles native close, shortcut close, explicit close button, theme & session sync, and zero console.*',
    winComp.includes('onCloseRequested')
    && winComp.includes('closeOrgWorkspaceWindow')
    && winComp.includes('org-workspace-window-close')
    && winComp.includes('SETTINGS_SESSION_EVENT')
    && winComp.includes('followThemeInSettingsTitleBar')
    && winComp.includes('onDesktopThemeStorageChange')
    && winComp.includes('<OrgWorkspace')
    && winComp.includes('<ProfileCardHost')
    && !/console\./.test(winComp));

  ck('OrgWorkspace wires desktop-only Pop-out via canOpenOrgWorkspaceWindow and never exposes it on phone',
    orgWs.includes('canOpenOrgWorkspaceWindow()')
    && orgWs.includes('openOrgWorkspaceWindow')
    && orgScreen.includes('agent-org-popout-window'));

  ck('App.tsx routes ?orgWindow=1 inside Tauri to OrgWorkspaceWindow',
    app.includes('readOrgWorkspaceWindow()') && app.includes('<OrgWorkspaceWindow />'));

  console.log(`\norg-workspace-window: ${pass}/${total} passed`);
  if (pass !== total) process.exit(1);
};

await run();
