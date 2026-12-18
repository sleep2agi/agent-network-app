import { setLanguagePreference, t as translate } from './i18n';
import './i18n-node-mcp';
import {
  buildNodeMcpPanelView,
  extractDisplayRuntimeFlags,
  extractNodeMcpHealth,
  extractUploadAllowlist,
  formatMcpCheckedAtShort,
  parseNodeChannels,
  sanitizeMcpErrorText,
} from './node-mcp-health-model';
import type { HubNode, NodeConfigRead, Session } from './api';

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

// 1. Healthy Antigravity ACP MCP health snapshot with multiple servers
{
  const node: HubNode = {
    node_id: 'n_agy_1',
    alias: 'pigeon-3',
    permission_mode: 'normal',
    peer_allowlist: null,
    channels: 'server:commhub,plugin:discord',
    config_revision: 12,
    config_snapshot: {
      mcp_health: {
        status: 'healthy',
        checked_at: '2026-12-18T08:15:30.000Z',
        phase: 'session_reuse',
        reused_warm: true,
        session_id_prefix: 'ses_abc123',
        commhub: {
          name: 'commhub',
          transport: 'http',
          status: 'healthy',
          connected: true,
          tool_count: 59,
          has_send_task: true,
        },
        servers: [
          {
            name: 'commhub_upload',
            transport: 'stdio',
            status: 'healthy',
            connected: true,
            tool_count: 1,
            has_send_task: null,
          },
          {
            name: 'commhub',
            transport: 'http',
            status: 'healthy',
            connected: true,
            tool_count: 59,
            has_send_task: true,
          },
        ],
      },
    },
  };
  const cfg: NodeConfigRead = {
    node_id: 'n_agy_1',
    config_revision: 12,
    model: 'gemini-3-pro',
    config_update_capable: true,
    flags: {
      uploadAllowlist: ['artifacts/reports', 'dist/screenshots'],
      timeout: 120000,
      maxTurns: 40,
      dangerouslySkipPermissions: true,
      apiKey: 'sk_should_never_show',
      hubToken: 'ntok_secret_value',
    },
  };
  const view = buildNodeMcpPanelView({ node, session: null, nodeConfig: cfg, configState: 'loaded' });

  ck('healthy status & no alert', view.mcp.status === 'healthy' && view.mcp.isAlert === false, view.mcp);
  ck('commhub sorted first & deduplicated', view.mcp.servers.length === 2 && view.mcp.servers[0]?.name === 'commhub' && view.mcp.servers[1]?.name === 'commhub_upload', view.mcp.servers);
  ck('total tool count summed across servers', view.mcp.totalTools === 60, view.mcp.totalTools);
  ck('channels preserve server: and plugin: prefixes', view.channels.state === 'reported' && view.channels.items.join('|') === 'server:commhub|plugin:discord', view.channels);
  ck('permission_mode normal not restricted', view.permissionMode.raw === 'normal' && view.permissionMode.isRestricted === false, view.permissionMode);
  ck('peer_allowlist null maps to unrestricted', view.peerAllowlist.mode === 'unrestricted', view.peerAllowlist);
  ck('uploadAllowlist extracted & excluded from general flags', view.uploadAllowlist.state === 'configured' && view.uploadAllowlist.entries.length === 2 && !view.flags.items.some(i => i.key === 'uploadAllowlist'), { upload: view.uploadAllowlist, flags: view.flags });
  ck('secret keys stripped from runtime flags', !view.flags.items.some(i => /key|token/i.test(i.key)), view.flags.items);
  ck('sensitive flags marked & timeout formatted cleanly', view.flags.items.some(i => i.key === 'dangerouslySkipPermissions' && i.sensitive) && view.flags.items.some(i => i.key === 'timeout' && i.valueLabel === '120s'), view.flags.items);
  ck('configRevision propagated', view.configRevision === 12, view.configRevision);
}

// 2. Missing / Degraded MCP -> alert triggered + error redacted
{
  const node: HubNode = {
    node_id: 'n_agy_2',
    alias: 'pigeon-bad',
    permission_mode: 'restricted',
    peer_allowlist: ['通信鸽', '通信欧'],
    channels: ['server:commhub'],
    mcp_health: {
      status: 'missing',
      checked_at: '2026-12-18T08:20:00.000Z',
      phase: 'session_init',
      reused_warm: false,
      commhub: {
        name: 'commhub',
        transport: 'http',
        status: 'missing',
        connected: false,
        tool_count: 0,
        has_send_task: false,
        reason: 'session_missing_commhub_mcp',
        error: 'failed calling https://hub.example.com/mcp Bearer ntok_abcd1234 at /home/ubuntu/secret.json',
      },
    },
  };
  const view = buildNodeMcpPanelView({ node, session: null, nodeConfig: null, configState: 'unavailable' });

  ck('missing MCP triggers alert', view.mcp.status === 'missing' && view.mcp.isAlert === true, view.mcp);
  ck('known failure reason mapped to i18n key', view.mcp.alertReasonKey === 'nodeMcp.reason.session_missing_commhub_mcp', view.mcp.alertReasonKey);
  ck('error redacts URL, Bearer token, and local path', !!view.mcp.alertError && !view.mcp.alertError.includes('ntok_abcd1234') && !view.mcp.alertError.includes('hub.example.com') && !view.mcp.alertError.includes('/home/ubuntu'), view.mcp.alertError);
  ck('restricted permission mode & explicit peer allowlist', view.permissionMode.raw === 'restricted' && view.permissionMode.isRestricted && view.peerAllowlist.mode === 'restricted' && view.peerAllowlist.peers.length === 2, { perm: view.permissionMode, peer: view.peerAllowlist });
  ck('unavailable config state handled honestly', view.uploadAllowlist.state === 'unavailable' && view.flags.state === 'unavailable', { upload: view.uploadAllowlist, flags: view.flags });
}

// 3. Degraded when overall status says healthy but commhub.has_send_task === false
{
  const session: Session = {
    alias: 'pigeon-partial',
    status: 'idle',
    health: {
      mcp_health: {
        status: 'healthy',
        commhub: {
          name: 'commhub',
          transport: 'http',
          status: 'healthy',
          connected: true,
          tool_count: 12,
          has_send_task: false,
        },
      },
    },
  };
  const view = buildNodeMcpPanelView({ node: null, session, nodeConfig: null, configState: 'loading' });
  ck('missing send_task raises alert even if status=healthy', view.mcp.isAlert === true && view.mcp.alertReasonCode === 'commhub_mcp_missing_send_task', view.mcp);
  ck('loading config state reflected on uploadAllowlist and flags', view.uploadAllowlist.state === 'loading' && view.flags.state === 'loading', { upload: view.uploadAllowlist, flags: view.flags });
}

// 4. Legacy Hub / non-ACP node: unreported MCP NEVER fakes healthy
{
  const node: HubNode = {
    node_id: 'n_legacy',
    alias: 'legacy-node',
    channels: null,
  };
  const cfg: NodeConfigRead = {
    node_id: 'n_legacy',
    config_revision: 3,
    model: 'claude-sonnet-4-5',
    config_update_capable: true,
    flags: {},
  };
  const view = buildNodeMcpPanelView({ node, session: { alias: 'legacy-node', status: 'idle' }, nodeConfig: cfg, configState: 'loaded' });
  ck('legacy node reports unreported (not healthy)', view.mcp.status === 'unreported' && view.mcp.isAlert === false && view.mcp.servers.length === 0, view.mcp);
  ck('null channels reported as empty (not unknown)', view.channels.state === 'empty', view.channels);
  ck('empty flags shows default_only uploadAllowlist & empty flags list', view.uploadAllowlist.state === 'default_only' && view.flags.state === 'reported' && view.flags.items.length === 0, { upload: view.uploadAllowlist, flags: view.flags });
}

// 5. Parser edge cases: JSON string channels, priority order, uploadAllowlist cap, sanitizer, checkedAt
{
  const ch = parseNodeChannels({ node: { node_id: 'n', alias: 'a', channels: '["server:commhub","server:commhub","telegram"]' } });
  ck('JSON array channels parsed & deduplicated', ch.state === 'reported' && ch.items.join(',') === 'server:commhub,telegram', ch);

  const manyDirs = Array.from({ length: 24 }, (_, i) => `out/dir-${i}`);
  const up = extractUploadAllowlist({
    nodeConfig: { node_id: 'n', config_revision: 1, model: null, config_update_capable: true, flags: { uploadAllowlist: manyDirs } },
    configState: 'loaded',
  });
  ck('uploadAllowlist capped at 16 entries', up.state === 'configured' && up.entries.length === 16, up.entries.length);

  const cfgWins = extractNodeMcpHealth({
    nodeConfig: { node_id: 'n', config_revision: 2, model: null, config_update_capable: true, mcp_health: { status: 'degraded' } },
    node: { node_id: 'n', alias: 'a', mcp_health: { status: 'healthy' } },
  });
  ck('nodeConfig.mcp_health takes priority over node.mcp_health', cfgWins?.status === 'degraded', cfgWins);

  const flags = extractDisplayRuntimeFlags({
    nodeConfig: {
      node_id: 'n',
      config_revision: 1,
      model: null,
      config_update_capable: true,
      flags: {
        grokAcpTimeoutMs: 45000,
        copresenceFullAccess: true,
        customFlag: 'alpha',
        passwordHash: 'nope',
      },
    },
    configState: 'loaded',
  });
  ck('grokAcpTimeoutMs formatted & prioritized before customFlag', flags.items[0]?.key === 'copresenceFullAccess' && flags.items[1]?.key === 'grokAcpTimeoutMs' && flags.items[1]?.valueLabel === '45s' && !flags.items.some(i => i.key === 'passwordHash'), flags.items);

  const sanitized = sanitizeMcpErrorText('Authorization: Bearer secret_token_123 token=abc https://x.y/z /Users/me/.ssh/id_rsa');
  ck('sanitizeMcpErrorText strips all sensitive patterns', !sanitized.includes('secret_token_123') && !sanitized.includes('=abc') && !sanitized.includes('https://') && !sanitized.includes('/Users/me'), sanitized);

  ck('formatMcpCheckedAtShort returns HH:MM:SS or null', /^\d{2}:\d{2}:\d{2}$/.test(formatMcpCheckedAtShort('2026-12-18T08:15:30.000Z') ?? '') && formatMcpCheckedAtShort('not-a-date') === null);
}

// 6. Bilingual i18n smoke check (zh & en)
{
  setLanguagePreference('zh');
  const zhTitle = translate('nodeMcp.title');
  const zhTools = translate('nodeMcp.toolCount', { count: 59 });
  setLanguagePreference('en');
  const enTitle = translate('nodeMcp.title');
  const enTools = translate('nodeMcp.toolCount', { count: 59 });
  setLanguagePreference('system');
  ck('bilingual zh/en translations & interpolation', zhTitle === 'MCP 健康与通信权限' && zhTools === '59 工具' && enTitle === 'MCP health & permissions' && enTools === '59 tools', { zhTitle, zhTools, enTitle, enTools });
}

console.log(`\n${p}/${p + f} passed`);
if (f > 0) process.exit(1);
