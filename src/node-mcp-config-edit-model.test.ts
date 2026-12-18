import { setLanguagePreference, t as translate } from './i18n';
import './i18n-node-mcp';
import {
  MAX_NODE_CHANNELS,
  MAX_UPLOAD_ALLOWLIST_ENTRY_LEN,
  MAX_UPLOAD_ALLOWLIST_ITEMS,
  SAFE_PERMISSION_MODES,
  buildNodeMcpEditDraft,
  buildNodeMcpEditPlan,
  executeNodeMcpConfigSave,
  formatNodeMcpSaveError,
  resolveNodeMcpEditAvailability,
  validateChannelEntry,
  validatePeerEntry,
  validateSafeFlagsDraft,
  validateUploadAllowlistEntry,
  type NodeMcpConfigEditDraft,
  type NodeMcpSaveHandlers,
} from './node-mcp-config-edit-model';
import { updateNodeConfig, type HubConfig, type HubNode, type NodeConfigRead } from './api';

let p = 0;
let f = 0;
const ck = (name: string, ok: boolean, detail?: unknown) => {
  if (ok) {
    p++;
    console.log(`PASS: ${name}`);
  } else {
    f++;
    console.log(`FAIL: ${name}${detail !== undefined ? ` -> ${JSON.stringify(detail)}` : ''}`);
  }
};

// 1. Edit availability & graceful degradation matrix
{
  const writableNode: HubNode = {
    node_id: 'n_1',
    alias: 'pigeon-3',
    permission_mode: 'normal',
    peer_allowlist: null,
    viewer_can: { permission_mode: true },
  };
  const loadedCfg: NodeConfigRead = {
    node_id: 'n_1',
    config_revision: 5,
    model: 'gemini-3-pro',
    config_update_capable: true,
    channels: ['server:commhub'],
    flags: { timeout: 60000, uploadAllowlist: ['artifacts/out'] },
  };

  const ro = resolveNodeMcpEditAvailability({ readOnly: true, node: writableNode, nodeConfig: loadedCfg, configState: 'loaded' });
  ck('readOnly disables all editing', !ro.canEditAny && !ro.canEditPermissions && !ro.canEditRemoteConfig && ro.disabledReasonKey === 'nodeMcp.edit.disabled.readOnly', ro);

  const noPerm = resolveNodeMcpEditAvailability({
    readOnly: false,
    node: { ...writableNode, viewer_can: { permission_mode: false } },
    nodeConfig: loadedCfg,
    configState: 'loaded',
  });
  ck('viewer_can.permission_mode=false disables all editing with noPermission reason', !noPerm.canEditAny && noPerm.disabledReasonKey === 'nodeMcp.edit.disabled.noPermission', noPerm);

  const unknownPerm = resolveNodeMcpEditAvailability({
    readOnly: false,
    node: { ...writableNode, viewer_can: undefined },
    nodeConfig: loadedCfg,
    configState: 'loaded',
  });
  ck('missing viewer_can fails closed (no editing)', !unknownPerm.canEditAny && unknownPerm.disabledReasonKey === 'nodeMcp.edit.disabled.noPermission', unknownPerm);

  const legacyHub = resolveNodeMcpEditAvailability({ readOnly: false, node: writableNode, nodeConfig: null, configState: 'unavailable' });
  ck('legacy Hub allows permission editing while degrading remote config gracefully', legacyHub.canEditAny && legacyHub.canEditPermissions && !legacyHub.canEditRemoteConfig && legacyHub.remoteDisabledReasonKey === 'nodeMcp.edit.disabled.legacyHub', legacyHub);

  const unmanaged = resolveNodeMcpEditAvailability({
    readOnly: false,
    node: writableNode,
    nodeConfig: { ...loadedCfg, config_update_capable: false },
    configState: 'loaded',
  });
  ck('unmanaged node allows permission editing while degrading remote config with unmanaged reason', unmanaged.canEditAny && unmanaged.canEditPermissions && !unmanaged.canEditRemoteConfig && unmanaged.remoteDisabledReasonKey === 'nodeMcp.edit.disabled.unmanaged', unmanaged);

  const full = resolveNodeMcpEditAvailability({ readOnly: false, node: writableNode, nodeConfig: loadedCfg, configState: 'loaded' });
  ck('writable managed node unlocks full editing', full.canEditAny && full.canEditPermissions && full.canEditRemoteConfig, full);
}

// 2. Channels validation (server:* / plugin:* prefix, max 16, dedupe, bad chars)
{
  ck('accepts server:commhub', validateChannelEntry('server:commhub', []).ok === true);
  ck('accepts plugin:feishu-bot_1.0', validateChannelEntry('plugin:feishu-bot_1.0', []).ok === true);
  ck('rejects missing prefix', validateChannelEntry('commhub', []).ok === false);
  ck('rejects unknown prefix', validateChannelEntry('http:commhub', []).ok === false);
  ck('rejects empty suffix', validateChannelEntry('server:', []).ok === false);
  ck('rejects whitespace in channel', validateChannelEntry('server:comm hub', []).ok === false);
  ck('rejects duplicate channel', validateChannelEntry('server:commhub', ['server:commhub']).ok === false);
  const full16 = Array.from({ length: MAX_NODE_CHANNELS }, (_, i) => `plugin:ch-${i}`);
  ck('rejects 17th channel', validateChannelEntry('plugin:extra', full16).ok === false);
}

// 3. Peer allowlist validation
{
  ck('accepts peer alias & node_id', validatePeerEntry('通信鸽', []).ok === true && validatePeerEntry('n_abc123', []).ok === true);
  ck('rejects empty peer', validatePeerEntry('   ', []).ok === false);
  ck('rejects whitespace inside peer', validatePeerEntry('foo bar', []).ok === false);
  ck('rejects duplicate peer', validatePeerEntry('通信鸽', ['通信鸽']).ok === false);
}

// 4. Controlled uploadAllowlist validation (aligned with #6391 & #6388)
{
  ck('accepts safe relative dir', validateUploadAllowlistEntry('artifacts/reports', []).ok === true);
  ck('accepts safe absolute dir', validateUploadAllowlistEntry('/data/workspace/exports', []).ok === true);
  for (const bad of [
    '',
    '/',
    '\\',
    'C:\\',
    'C:/',
    '~',
    '~/docs',
    '$HOME',
    '$HOME/out',
    '${HOME}/out',
    '%USERPROFILE%\\out',
    '.',
    '..',
    'artifacts/../secret',
    'work/.git',
    'work/.git/hooks',
    '.anet/cache',
    '/home/user/.ssh',
    'dir/.gnupg',
    'dir/.aws',
    'dir/.codex',
    'dir/.claude',
    'dir/.grok',
    'dir/codex-home',
    '.env',
    'app/.env.local',
    'app/prod.env',
    'app/.envrc',
    'bad\npath',
    'a'.repeat(MAX_UPLOAD_ALLOWLIST_ENTRY_LEN + 1),
  ]) {
    const r = validateUploadAllowlistEntry(bad, []);
    ck(`rejects unsafe upload path: ${JSON.stringify(bad)}`, r.ok === false, r);
  }
  ck('rejects duplicate upload dir', validateUploadAllowlistEntry('artifacts/out', ['artifacts/out']).ok === false);
  const full16 = Array.from({ length: MAX_UPLOAD_ALLOWLIST_ITEMS }, (_, i) => `exports/dir-${i}`);
  ck('rejects 17th upload dir', validateUploadAllowlistEntry('exports/dir-17', full16).ok === false);
}

// 5. Safe flags validation & security boundary (never exposes or mutates secret/yolo keys)
{
  const valid = validateSafeFlagsDraft({
    timeout: '120000',
    maxTurns: '40',
    budget: '5.5',
    permissionMode: 'acceptEdits',
    skipGitRepoCheck: 'true',
  });
  ck('accepts valid safe flags', valid.ok === true && valid.values.timeout === 120000 && valid.values.maxTurns === 40 && valid.values.budget === 5.5 && valid.values.permissionMode === 'acceptEdits' && valid.values.skipGitRepoCheck === true, valid);

  const emptyCleared = validateSafeFlagsDraft({
    timeout: '',
    maxTurns: '',
    budget: '',
    permissionMode: '',
    skipGitRepoCheck: 'unset',
  });
  ck('blank safe flags resolve to null (clear)', emptyCleared.ok === true && emptyCleared.values.timeout === null && emptyCleared.values.maxTurns === null && emptyCleared.values.budget === null && emptyCleared.values.permissionMode === null && emptyCleared.values.skipGitRepoCheck === null, emptyCleared);

  ck('rejects out-of-range timeout', validateSafeFlagsDraft({ timeout: '50', maxTurns: '', budget: '', permissionMode: '', skipGitRepoCheck: 'unset' }).ok === false);
  ck('rejects non-integer maxTurns', validateSafeFlagsDraft({ timeout: '', maxTurns: '3.5', budget: '', permissionMode: '', skipGitRepoCheck: 'unset' }).ok === false);
  ck('rejects negative budget', validateSafeFlagsDraft({ timeout: '', maxTurns: '', budget: '-1', permissionMode: '', skipGitRepoCheck: 'unset' }).ok === false);
  ck('rejects unsafe permissionMode like bypassPermissions', validateSafeFlagsDraft({ timeout: '', maxTurns: '', budget: '', permissionMode: 'bypassPermissions', skipGitRepoCheck: 'unset' }).ok === false);
  ck('SAFE_PERMISSION_MODES excludes bypassPermissions', !(SAFE_PERMISSION_MODES as readonly string[]).includes('bypassPermissions'));
}

// 6. Diff plan builder: minimal diff, null clear for uploadAllowlist, restricted peer guard, no secret leakage
{
  const node: HubNode = {
    node_id: 'n_edit',
    alias: 'pigeon-3',
    permission_mode: 'normal',
    peer_allowlist: null,
    channels: ['server:commhub'],
    viewer_can: { permission_mode: true },
  };
  const cfg: NodeConfigRead = {
    node_id: 'n_edit',
    config_revision: 9,
    model: 'gemini-3-pro',
    config_update_capable: true,
    channels: ['server:commhub'],
    flags: {
      timeout: 60000,
      uploadAllowlist: ['artifacts/out'],
      dangerouslySkipPermissions: true,
      apiKey: 'sk_live_secret',
    },
  };
  const initial = buildNodeMcpEditDraft({ node, nodeConfig: cfg });
  const noopPlan = buildNodeMcpEditPlan(initial, initial, { canEditPermissions: true, canEditRemoteConfig: true });
  ck('unchanged draft produces hasChanges=false', noopPlan.ok && !noopPlan.plan.hasChanges, noopPlan);

  // Restricted peer allowlist with empty peers must fail validation (Hub rejects [])
  const badPeers: NodeMcpConfigEditDraft = { ...initial, peerMode: 'restricted', peers: [] };
  const badPeersPlan = buildNodeMcpEditPlan(initial, badPeers, { canEditPermissions: true, canEditRemoteConfig: true });
  ck('restricted peer mode with 0 peers blocked before submit', !badPeersPlan.ok && badPeersPlan.field === 'peerAllowlist', badPeersPlan);

  // Valid multi-field edit: clear uploadAllowlist -> null, add plugin channel, update timeout, restrict peers
  const edited: NodeMcpConfigEditDraft = {
    ...initial,
    permissionMode: 'restricted',
    peerMode: 'restricted',
    peers: ['通信鸽'],
    channels: ['server:commhub', 'plugin:discord'],
    uploadAllowlist: [],
    flags: { ...initial.flags, timeout: '90000' },
  };
  const planRes = buildNodeMcpEditPlan(initial, edited, { canEditPermissions: true, canEditRemoteConfig: true });
  ck('valid multi-field plan succeeds', planRes.ok && planRes.plan.hasChanges, planRes);
  if (planRes.ok) {
    const plan = planRes.plan;
    ck('permissionMode patch present', plan.permissionModePatch === 'restricted');
    ck('peerAllowlist patch present', plan.peerAllowlistPatch?.changed === true && plan.peerAllowlistPatch.peers?.[0] === '通信鸽');
    ck('channels patch present', plan.configPatch?.channels?.join('|') === 'server:commhub|plugin:discord');
    ck('clearing uploadAllowlist emits null', plan.configPatch?.flags?.uploadAllowlist === null);
    ck('timeout updated to 90000 without touching secret or yolo keys',
      plan.configPatch?.flags?.timeout === 90000
      && !('apiKey' in (plan.configPatch?.flags ?? {}))
      && !('dangerouslySkipPermissions' in (plan.configPatch?.flags ?? {})),
      plan.configPatch?.flags);
    ck('requiresRestart=true and touchesUploadAllowlist=true', plan.requiresRestart && plan.touchesUploadAllowlist);
  }
}

// 7. Submit orchestration & error handling (success, insufficient_role_for_security_flag, 409 conflict, uncertain)
async function runAsyncTests() {
  const initial: NodeMcpConfigEditDraft = {
    permissionMode: 'normal',
    peerMode: 'unrestricted',
    peers: [],
    channels: ['server:commhub'],
    uploadAllowlist: ['artifacts/out'],
    flags: { timeout: '60000', maxTurns: '', budget: '', permissionMode: '', skipGitRepoCheck: 'unset' },
  };
  const edited: NodeMcpConfigEditDraft = {
    ...initial,
    permissionMode: 'readonly',
    peerMode: 'restricted',
    peers: ['通信鸽'],
    channels: ['server:commhub', 'plugin:slack'],
    uploadAllowlist: ['artifacts/out', 'dist/shots'],
    flags: { ...initial.flags, maxTurns: '25' },
  };
  const built = buildNodeMcpEditPlan(initial, edited, { canEditPermissions: true, canEditRemoteConfig: true });
  ck('async test plan valid', built.ok);
  if (!built.ok) return;

  // 7a. Full success
  const calls: string[] = [];
  const okHandlers: NodeMcpSaveHandlers = {
    putPermissionMode: async (m) => { calls.push(`perm:${m}`); return { ok: true, permission_mode: m }; },
    putPeerAllowlist: async (peers) => { calls.push(`peers:${JSON.stringify(peers)}`); return { ok: true, peers }; },
    updateConfig: async (patch) => { calls.push(`cfg:${Object.keys(patch).sort().join(',')}`); return { ok: true, apply_mode: 'restart', update_id: 'upd_1' }; },
  };
  const okRes = await executeNodeMcpConfigSave(built.plan, okHandlers);
  ck('orchestrator submits all 3 mutations on success', okRes.ok && okRes.applyMode === 'restart' && calls.length === 3, { okRes, calls });

  // 7b. Non-admin rejected on uploadAllowlist (insufficient_role_for_security_flag) -> reports partial save + clear admin error
  const adminDeniedRes = await executeNodeMcpConfigSave(built.plan, {
    putPermissionMode: async (m) => ({ ok: true, permission_mode: m }),
    putPeerAllowlist: async (peers) => ({ ok: true, peers }),
    updateConfig: async () => ({ ok: false, error: 'insufficient_role_for_security_flag: flags.uploadAllowlist' }),
  });
  ck('non-admin uploadAllowlist rejection reports partialApplied + adminOnly kind',
    !adminDeniedRes.ok && adminDeniedRes.errorKind === 'admin_only' && adminDeniedRes.partialApplied.length === 2,
    adminDeniedRes);

  // 7c. 409 revision conflict
  const conflictRes = await executeNodeMcpConfigSave(built.plan, {
    putPermissionMode: async (m) => ({ ok: true, permission_mode: m }),
    putPeerAllowlist: async (peers) => ({ ok: true, peers }),
    updateConfig: async () => ({ ok: false, conflict: true, status: 409, error: 'revision conflict' }),
  });
  ck('409 conflict classified cleanly', !conflictRes.ok && conflictRes.errorKind === 'conflict', conflictRes);

  // 7d. Uncertain transport error (502/timeout)
  const uncertainRes = await executeNodeMcpConfigSave(built.plan, {
    putPermissionMode: async (m) => ({ ok: true, permission_mode: m }),
    putPeerAllowlist: async (peers) => ({ ok: true, peers }),
    updateConfig: async () => ({ ok: false, uncertain: true, status: 502, error: 'HTTP 502' }),
  });
  ck('502 uncertain error classified cleanly', !uncertainRes.ok && uncertainRes.errorKind === 'uncertain', uncertainRes);

  // 7e. Error message sanitization & bilingual coverage
  setLanguagePreference('zh');
  const zhAdmin = formatNodeMcpSaveError('admin_only', 'insufficient_role_for_security_flag');
  const zhRaw = formatNodeMcpSaveError('error', 'Bearer ntok_secret123 failed at https://hub.internal/x');
  ck('zh admin_only message clear & sanitized fallback redacts tokens/urls',
    zhAdmin.includes('管理员') && !zhRaw.includes('ntok_secret123') && !zhRaw.includes('hub.internal'),
    { zhAdmin, zhRaw });
  setLanguagePreference('en');
  const enAdmin = formatNodeMcpSaveError('admin_only', 'insufficient_role_for_security_flag');
  ck('en admin_only message translated', enAdmin.toLowerCase().includes('admin'), enAdmin);
  setLanguagePreference('zh');

  // 8. Verify api.ts updateNodeConfig forwards channels + flags.uploadAllowlist cleanly
  let sentBody: any = null;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: any, init: any) => {
    sentBody = JSON.parse(String(init?.body ?? '{}'));
    return new Response(
      JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, apply_mode: 'restart', update_id: 'upd_2' }) }] } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as unknown as typeof fetch;
  try {
    const cfg: HubConfig = { serverUrl: 'http://hub.test', token: 'utok_test', username: 'admin', networkId: 'net_1' };
    const apiRes = await updateNodeConfig(cfg, {
      nodeId: 'n_1',
      baseRevision: 12,
      patch: { channels: ['server:commhub', 'plugin:discord'], flags: { uploadAllowlist: ['artifacts/out'], timeout: 90000 } },
    });
    const sentPatch = sentBody?.params?.arguments?.patch;
    ck('updateNodeConfig forwards channels and flags in MCP tools/call patch',
      apiRes.ok
      && Array.isArray(sentPatch?.channels)
      && sentPatch.channels.join('|') === 'server:commhub|plugin:discord'
      && sentPatch?.flags?.uploadAllowlist?.[0] === 'artifacts/out'
      && sentPatch?.flags?.timeout === 90000,
      { apiRes, sentPatch });
  } finally {
    globalThis.fetch = realFetch;
  }

  console.log(`\n${p}/${p + f} passed`);
  if (f > 0) process.exit(1);
}

void runAsyncTests();
