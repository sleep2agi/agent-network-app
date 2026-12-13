// #6188 PR 4 — 共享 OpenCode V2 仅部署命令（Vercel）授权入口、能力过滤、诚实四态与老 Hub 兼容单测
// run: bun src/vault-deploy-broker.test.ts
import { readFileSync } from 'node:fs';
import {
  createSecretGrantsApi,
  createSecretGrantsBatchApi,
  fetchSecretGrants,
  type HubConfig,
  type HubNode,
} from './api';
import { setLanguagePreference } from './i18n';
import { batchCellOutcomeLabel } from './secret-group-batch';
import {
  auditActionLabel,
  BROKER_DEPLOY_VERCEL_ALLOWED_KEYS,
  BROKER_DEPLOY_VERCEL_SCOPE,
  brokerDeployVercelTargetsFromHubNodes,
  brokerReasonLabel,
  brokerUnsupportedSharedNodes,
  grantSyncStateLabel,
  isBrokerDeployVercelCapableNode,
  isBrokerDeployVercelKey,
  isVaultGrantUnsupportedNode,
  nodeBrokerCapability,
  usageScopeBadgeLabel,
  vaultTargetsFromHubNodes,
} from './vault-distribution';

let pass = 0;
let total = 0;
const ck = (name: string, cond: boolean, extra?: unknown) => {
  total++;
  if (cond) {
    pass++;
    console.log('✅', name);
  } else {
    console.log('❌', name, extra === undefined ? '' : JSON.stringify(extra));
  }
};

const cfg: HubConfig = {
  serverUrl: 'https://hub.example.invalid',
  token: 'utok_test',
  networkId: 'net_anet',
} as HubConfig;

// ── 1. 白名单键名校验（只允许 3 个 Vercel 部署键） ──
{
  ck('BROKER_DEPLOY_VERCEL_SCOPE 常量准确', BROKER_DEPLOY_VERCEL_SCOPE === 'broker_deploy_vercel');
  ck('白名单精确包含 3 个 Vercel 部署键',
    BROKER_DEPLOY_VERCEL_ALLOWED_KEYS.join(',') === 'VERCEL_TOKEN,VERCEL_ORG_ID,VERCEL_PROJECT_ID');
  ck('白名单放行 VERCEL_TOKEN / VERCEL_ORG_ID / VERCEL_PROJECT_ID（含去空白）',
    isBrokerDeployVercelKey('VERCEL_TOKEN')
    && isBrokerDeployVercelKey('VERCEL_ORG_ID')
    && isBrokerDeployVercelKey(' VERCEL_PROJECT_ID '));
  ck('白名单拒绝所有非白名单密钥（通用 API Key / GitHub PAT / 未知 Vercel 键）',
    !isBrokerDeployVercelKey('OPENAI_API_KEY')
    && !isBrokerDeployVercelKey('S2AGI_GITHUB_PAT')
    && !isBrokerDeployVercelKey('GITHUB_TOKEN')
    && !isBrokerDeployVercelKey('VERCEL_SECRET_OTHER')
    && !isBrokerDeployVercelKey(''));
}

// ── 2. 节点能力投影、按单节点筛选、禁止宿主机继承、老 Hub 降级与 #5867 隔离 ──
{
  const daemonNode: HubNode = {
    node_id: 'd_host',
    alias: 'prod-host',
    role: 'host_supervisor',
    // 即使后端或异常数据误标了 broker 字段，客户端仍硬性禁止宿主机继承
    secret_broker_capable: true,
    secret_broker_scopes: ['broker_deploy_vercel'],
    secret_broker_keys: ['VERCEL_TOKEN', 'VERCEL_ORG_ID', 'VERCEL_PROJECT_ID'],
  } as HubNode;

  const sharedV2Capable: HubNode = {
    node_id: 'n_shared_ok',
    alias: 'fe-shared-a',
    role: 'agent',
    runtime: 'opencode-sdk',
    lifecycle_daemon_node_id: 'd_host',
    external_secret_server: true,
    secret_grants_capable: false,
    secret_broker_capable: true,
    secret_broker_scopes: ['broker_deploy_vercel'],
    secret_broker_keys: ['VERCEL_TOKEN', 'VERCEL_ORG_ID', 'VERCEL_PROJECT_ID'],
  } as HubNode;

  const sharedV2SnapshotSubset: HubNode = {
    node_id: 'n_shared_snap',
    alias: 'fe-shared-b',
    role: 'agent',
    runtime: 'opencode-sdk',
    config_snapshot: {
      external_secret_server: true,
      secret_broker: {
        capable: true,
        scopes: ['broker_deploy_vercel'],
        keys: ['VERCEL_TOKEN'],
      },
    },
  } as HubNode;

  const sharedV2Unverified: HubNode = {
    node_id: 'n_shared_bad_ver',
    alias: 'fe-shared-old-ver',
    role: 'agent',
    runtime: 'opencode-sdk',
    external_secret_server: true,
    secret_grants_capable: false,
    secret_broker_capable: false,
    secret_broker_scopes: [],
    secret_broker_unsupported_reason: 'unverified_opencode_v2_version',
  } as HubNode;

  const sharedLegacyHub: HubNode = {
    node_id: 'n_shared_legacy',
    alias: 'fe-shared-legacy-hub',
    role: 'agent',
    runtime: 'opencode-sdk',
    external_secret_server: true,
    secret_grants_capable: false,
  } as HubNode;

  const privateNode: HubNode = {
    node_id: 'n_priv',
    alias: 'worker-private',
    role: 'agent',
    runtime: 'claude-sdk',
    secret_grants_capable: true,
  } as HubNode;

  const allNodes = [daemonNode, sharedV2Capable, sharedV2SnapshotSubset, sharedV2Unverified, sharedLegacyHub, privateNode];

  ck('宿主机 host_supervisor 严禁被解析为 broker 可授权目标（禁止整台机器继承）',
    !nodeBrokerCapability(daemonNode).capable
    && !isBrokerDeployVercelCapableNode(daemonNode)
    && !isBrokerDeployVercelCapableNode(daemonNode, 'VERCEL_TOKEN'));

  ck('#5867 硬边界不变：所有共享服务节点仍被普通 runtime_env 目标列表排除',
    isVaultGrantUnsupportedNode(sharedV2Capable)
    && isVaultGrantUnsupportedNode(sharedV2SnapshotSubset)
    && isVaultGrantUnsupportedNode(sharedV2Unverified)
    && isVaultGrantUnsupportedNode(sharedLegacyHub)
    && vaultTargetsFromHubNodes(allNodes).map(t => t.id).join(',') === 'daemon:d_host,node:n_priv');

  const vercelTokenTargets = brokerDeployVercelTargetsFromHubNodes(allNodes, 'VERCEL_TOKEN');
  ck('VERCEL_TOKEN 仅列出通过自检的共享节点（含 config_snapshot 回退与宿主别名解析，且绝不含宿主机与未通过节点）',
    vercelTokenTargets.map(t => t.id).join(',') === 'node:n_shared_ok,node:n_shared_snap'
    && vercelTokenTargets.every(t => t.kind === 'node' && t.usageScope === 'broker_deploy_vercel')
    && vercelTokenTargets[0].daemonAlias === 'prod-host',
    vercelTokenTargets);

  const vercelOrgTargets = brokerDeployVercelTargetsFromHubNodes(allNodes, 'VERCEL_ORG_ID');
  ck('尊重节点级 secret_broker_keys 子集过滤（只声明 VERCEL_TOKEN 的节点不出现在 VERCEL_ORG_ID 候选）',
    vercelOrgTargets.map(t => t.id).join(',') === 'node:n_shared_ok',
    vercelOrgTargets);

  ck('非白名单密钥（如 OPENAI_API_KEY）的 broker 目标列表恒为空',
    brokerDeployVercelTargetsFromHubNodes(allNodes, 'OPENAI_API_KEY').length === 0);

  const unsupportedForOrg = brokerUnsupportedSharedNodes(allNodes, 'VERCEL_ORG_ID');
  ck('brokerUnsupportedSharedNodes 准确列出不可授权共享节点及原因（含子集键不匹配、版本未校验、老 Hub 缺字段回退；不含普通私有节点）',
    unsupportedForOrg.length === 3
    && unsupportedForOrg.some(u => u.nodeId === 'n_shared_snap' && u.reason === 'broker_key_not_supported_by_node')
    && unsupportedForOrg.some(u => u.nodeId === 'n_shared_bad_ver' && u.reason === 'unverified_opencode_v2_version')
    && unsupportedForOrg.some(u => u.nodeId === 'n_shared_legacy' && u.reason === 'external_secret_server_unsupported')
    && !unsupportedForOrg.some(u => u.nodeId === 'n_priv' || u.nodeId === 'd_host'),
    unsupportedForOrg);
}

// ── 3. 诚实四态与双语文案（ZH / EN）：严禁提前展示「已下发 / 已同步 / Synced」 ──
try {
  setLanguagePreference('zh');
  const zhPending = grantSyncStateLabel('pending_verification', 0, 1);
  ck('ZH pending_verification 诚实显示「待节点自检验证」且绝不含已同步/已下发/可用',
    zhPending === '待节点自检验证' && !/已同步|已下发|已验证|Synced|Delivered|Ready/i.test(zhPending), zhPending);

  const zhReady = grantSyncStateLabel('broker_ready', 3, 3);
  ck('ZH broker_ready 展示版本号与仅部署命令标识',
    zhReady === '已验证可用 v3（仅部署命令）', zhReady);

  const zhDegPlain = grantSyncStateLabel('broker_degraded', 1, 1);
  const zhDegReason = grantSyncStateLabel('broker_degraded', 1, 1, { lastError: 'vercel_binary_not_found' });
  ck('ZH broker_degraded 展示降级不可用及可读失败原因',
    zhDegPlain === '验证降级 · 暂不可用'
    && zhDegReason.includes('验证降级 · 暂不可用')
    && zhDegReason.includes('vercel'), { zhDegPlain, zhDegReason });

  const zhUnsupPlain = grantSyncStateLabel('unsupported', 0, 1);
  const zhUnsupReason = grantSyncStateLabel('unsupported', 0, 1, { unsupportedReason: 'unverified_opencode_v2_version' });
  ck('ZH unsupported 无原因时保持 #5867 精确文案，有原因时附带原因说明',
    zhUnsupPlain === '此节点暂不支持'
    && zhUnsupReason.includes('此节点暂不支持')
    && zhUnsupReason.includes('OpenCode V2'), { zhUnsupPlain, zhUnsupReason });

  ck('ZH usageScopeBadgeLabel 仅对 broker_deploy_vercel 显示徽章',
    usageScopeBadgeLabel('broker_deploy_vercel') === '仅部署命令（Vercel）'
    && usageScopeBadgeLabel('runtime_env') === null
    && usageScopeBadgeLabel(undefined) === null);

  ck('ZH auditActionLabel 覆盖 broker 三类审计动作',
    auditActionLabel('broker_deploy_lease') === '部署命令实时租用'
    && auditActionLabel('broker_verify_ack') === '部署能力自检确认'
    && auditActionLabel('broker_lease_denied') === '部署租用拦截');

  ck('ZH brokerReasonLabel 覆盖未知原因码安全回退',
    brokerReasonLabel('borrowed_v1_unsupported').includes('OpenCode V1')
    && brokerReasonLabel('external_codex_unsupported').includes('Codex')
    && brokerReasonLabel('some_future_reason_code').includes('未通过安全校验'));

  setLanguagePreference('en');
  const enPending = grantSyncStateLabel('pending_verification', 0, 1);
  const enReady = grantSyncStateLabel('broker_ready', 2, 2);
  const enDeg = grantSyncStateLabel('broker_degraded', 1, 1, { lastError: 'sse_event_stream_unavailable' });
  const enUnsupReason = grantSyncStateLabel('unsupported', 0, 1, { unsupportedReason: 'unverified_opencode_v2_version' });
  ck('EN 四态与徽章文案完整且 pending_verification 绝不出现 Synced/Ready/Delivered',
    enPending === 'Pending node verification'
    && !/Synced|Ready|Delivered/i.test(enPending)
    && enReady === 'Verified ready v2 (deploy-only)'
    && enDeg.includes('Verification degraded')
    && enDeg.includes('event stream')
    && enUnsupReason.includes('Unsupported on this node')
    && enUnsupReason.includes('OpenCode V2')
    && usageScopeBadgeLabel('broker_deploy_vercel') === 'Deploy-only (Vercel)',
    { enPending, enReady, enDeg, enUnsupReason });
} finally {
  setLanguagePreference('zh');
}

// ── 4. Hub API 协议（usage_scope / delivery_mode / 细化拒绝码映射） ──
{
  const origFetch = globalThis.fetch;
  try {
    const seenUrls: string[] = [];
    const seenBodies: any[] = [];

    (globalThis as any).fetch = async (url: any, init: any) => {
      seenUrls.push(String(url));
      if (init?.body) seenBodies.push(JSON.parse(String(init.body)));
      if (String(url).includes('/api/secrets/grants/batch')) {
        return new Response(JSON.stringify({ ok: true, results: [], notified_count: 0, legacy_targets: [] }), { status: 200 });
      }
      if (init?.method === 'POST') {
        return new Response(JSON.stringify({
          ok: true,
          grants: [{
            grant_id: 'gr_broker_1',
            network_id: 'net_anet',
            vault_key: 'VERCEL_TOKEN',
            target_type: 'node',
            target_id: 'n_shared_ok',
            target_alias: 'fe-shared-a',
            target_env_name: 'VERCEL_TOKEN',
            delivery_mode: 'memory_only',
            usage_scope: 'broker_deploy_vercel',
            status: 'active',
            vault_version: 1,
            vault_fingerprint: 'fp_1',
            synced_version: 0,
            sync_state: 'pending_verification',
            last_synced_at: null,
            last_error: null,
            expires_at: null,
            created_by: 'admin',
            created_at: 1700000000000,
            revoked_at: null,
            revoked_by: null,
          }],
          notified_count: 1,
          legacy_targets: [],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, grants: [] }), { status: 200 });
    };

    const gList = await fetchSecretGrants(cfg, { key: 'VERCEL_TOKEN', usageScope: 'broker_deploy_vercel' });
    ck('fetchSecretGrants 正确拼接 usage_scope=broker_deploy_vercel 查询参数',
      gList.ok && seenUrls[0].includes('usage_scope=broker_deploy_vercel') && seenUrls[0].includes('key=VERCEL_TOKEN'),
      seenUrls[0]);

    const gCreate = await createSecretGrantsApi(cfg, {
      vault_key: 'VERCEL_TOKEN',
      usage_scope: 'broker_deploy_vercel',
      delivery_mode: 'memory_only',
      targets: [{ target_type: 'node', target_id: 'n_shared_ok' }],
    });
    ck('createSecretGrantsApi 发送窄用途 + memory_only + node-only 负载并返回 pending_verification（无明文）',
      gCreate.ok
      && seenBodies[0]?.usage_scope === 'broker_deploy_vercel'
      && seenBodies[0]?.delivery_mode === 'memory_only'
      && seenBodies[0]?.targets?.[0]?.target_type === 'node'
      && !Object.hasOwn(seenBodies[0], 'value')
      && gCreate.grants[0]?.usage_scope === 'broker_deploy_vercel'
      && gCreate.grants[0]?.sync_state === 'pending_verification',
      { body: seenBodies[0], res: gCreate });

    await createSecretGrantsBatchApi(cfg, {
      vault_keys: ['VERCEL_TOKEN'],
      targets: [{ target_type: 'node', target_id: 'n_shared_ok' }],
      usage_scope: 'broker_deploy_vercel',
      delivery_mode: 'memory_only',
    });
    await createSecretGrantsBatchApi(cfg, {
      vault_keys: ['OPENAI_API_KEY'],
      targets: [{ target_type: 'node', target_id: 'n_priv' }],
    });
    ck('createSecretGrantsBatchApi 按需透传 usage_scope（未传时不污染默认 runtime_env 负载）',
      seenBodies[1]?.usage_scope === 'broker_deploy_vercel'
      && !Object.hasOwn(seenBodies[2] ?? {}, 'usage_scope'),
      { withScope: seenBodies[1], defaultBody: seenBodies[2] });

    const errorCases: Array<{ code: string; reason?: string; alias?: string; expectSub: string }> = [
      { code: 'broker_scope_node_only', expectSub: '单个节点' },
      { code: 'broker_key_not_allowed', expectSub: 'VERCEL_TOKEN' },
      { code: 'broker_scope_requires_memory_only', expectSub: '纯内存' },
      { code: 'invalid_usage_scope', expectSub: '升级 Hub' },
      { code: 'grant_key_not_deliverable', expectSub: '暂不支持接收此密钥' },
      { code: 'grant_target_unsupported', reason: 'unverified_opencode_v2_version', alias: 'fe-shared', expectSub: 'OpenCode V2 版本' },
      { code: 'grant_target_unsupported', reason: 'external_secret_server_unsupported', alias: 'codex-ext', expectSub: '外部或共享服务' },
    ];
    for (const tc of errorCases) {
      (globalThis as any).fetch = async () => new Response(JSON.stringify({
        ok: false,
        error: tc.code,
        ...(tc.reason ? { reason: tc.reason } : {}),
        ...(tc.alias ? { alias: tc.alias } : {}),
      }), { status: 400 });
      const res = await createSecretGrantsApi(cfg, {
        vault_key: 'VERCEL_TOKEN',
        usage_scope: 'broker_deploy_vercel',
        delivery_mode: 'memory_only',
        targets: [{ target_type: 'node', target_id: 'n_x' }],
      });
      ck(`createSecretGrantsApi 错误映射 ${tc.code}${tc.reason ? `/${tc.reason}` : ''}`,
        !res.ok && res.code === tc.code && res.error.includes(tc.expectSub),
        res);
    }
  } finally {
    globalThis.fetch = origFetch;
  }

  ck('batchCellOutcomeLabel 精准映射 4 个 broker 拒绝码',
    batchCellOutcomeLabel({ vault_key: 'VERCEL_TOKEN', target_type: 'daemon', target_id: 'd_1', ok: false, error: 'broker_scope_node_only' }).includes('单个节点')
    && batchCellOutcomeLabel({ vault_key: 'OPENAI_API_KEY', target_type: 'node', target_id: 'n_1', ok: false, error: 'broker_key_not_allowed' }).includes('白名单')
    && batchCellOutcomeLabel({ vault_key: 'VERCEL_TOKEN', target_type: 'node', target_id: 'n_1', ok: false, error: 'broker_scope_requires_memory_only' }).includes('纯内存')
    && batchCellOutcomeLabel({ vault_key: 'VERCEL_TOKEN', target_type: 'node', target_id: 'n_1', ok: false, error: 'invalid_usage_scope' }).includes('授权用途范围'));
}

// ── 5. CRLF 安全的源码契约与视觉/诚实性守卫 ──
{
  const hubPane = readFileSync('src/HubSecretsPane.tsx', 'utf8').replace(/\r\n/g, '\n');
  const scopedSection = readFileSync('src/ScopedSecretsSection.tsx', 'utf8').replace(/\r\n/g, '\n');
  const i18nBroker = readFileSync('src/i18n-vault-broker.ts', 'utf8').replace(/\r\n/g, '\n');

  ck('HubSecretsPane 仅通过 broker_deploy_vercel + memory_only + target_type: node 发起窄用途授权',
    hubPane.includes('usage_scope: BROKER_DEPLOY_VERCEL_SCOPE')
    && hubPane.includes("delivery_mode: 'memory_only'")
    && hubPane.includes("target_type: 'node' as const"));

  ck('HubSecretsPane 具备窄用途入口、非白名单提示、老 Hub 回退与不可授权共享节点原因区块',
    hubPane.includes('hub-secret-broker-section-${row.key}')
    && hubPane.includes('hub-secret-broker-non-allowlisted-${row.key}')
    && hubPane.includes('hub-secret-broker-target-${bt.nodeId}')
    && hubPane.includes('hub-secret-broker-confirm-${row.key}')
    && hubPane.includes('hub-secret-broker-legacy-${row.key}')
    && hubPane.includes('hub-secret-broker-unsupported-${row.key}'));

  ck('HubSecretsPane 诚实状态色：仅 synced 与 broker_ready 用 colors.running，pending_verification 不染绿',
    hubPane.includes("g.sync_state === 'synced' || g.sync_state === 'broker_ready'")
    && hubPane.includes("g.sync_state === 'broker_degraded'")
    && hubPane.includes('grantSyncStateLabel(g.sync_state, g.synced_version, g.vault_version, { lastError: g.last_error })'));

  ck('ScopedSecretsSection 展示节点级仅部署命令授权只读状态卡且不引入 Daemon 术语',
    scopedSection.includes('testID="scoped-secret-broker-grants"')
    && scopedSection.includes('g.usage_scope === BROKER_DEPLOY_VERCEL_SCOPE')
    && scopedSection.includes('grantSyncStateLabel(g.sync_state, g.synced_version, g.vault_version, { lastError: g.last_error })'));

  ck('i18n-vault-broker 无双花括号占位符且无内部实现术语泄露',
    !i18nBroker.includes('{{')
    && !/\bDaemon\b|config\.json|_envRef|claude-code-cli/.test(i18nBroker));
}

console.log(`\nvault-deploy-broker: ${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
