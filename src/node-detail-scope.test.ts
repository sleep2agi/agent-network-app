// #6112 —— NodeDetailScreen 密钥页与部门栏兜底 session.node_id / session.network_id 回归测试。
import { readFileSync } from 'node:fs';
import { resolveNodeDetailScope } from './node-detail-scope';
import { nodeSecretsNeedsUpgrade } from './scoped-secrets';
import type { HubConfig } from './api';

let pass = 0;
let total = 0;
const ck = (name: string, ok: boolean, detail = '') => {
  total++;
  if (ok) {
    pass++;
    console.log(`✓ ${name}`);
  } else {
    console.log(`✗ ${name}${detail ? ` (${detail})` : ''}`);
  }
};

const baseCfg: HubConfig = { serverUrl: 'https://hub.example.test', token: 'utok_test' };

// 1. Reproduce admin's exact Windows scenario: profile lacks cfg.networkId, fetchHubNodes missed node,
//    session carries node_id='n_438fb0e7', network_id='net_399bdf86f528', version='v2.5.2'.
{
  const scope = resolveNodeDetailScope({
    cfg: baseCfg,
    node: null,
    session: {
      node_id: 'n_438fb0e7',
      network_id: 'net_399bdf86f528',
      node_secrets_capable: true,
      secrets_hot_capable: true,
    },
  });
  ck('缺 cfg.networkId 且 node=null 时兜底 session.network_id 与 session.node_id',
    scope.networkId === 'net_399bdf86f528'
    && scope.cfg.networkId === 'net_399bdf86f528'
    && scope.nodeId === 'n_438fb0e7'
    && scope.daemonId === undefined);
  ck('secrets_hot_capable 与 node_secrets_capable 正确透传',
    scope.nodeSecretsCapable === true && scope.secretsHotCapable === true);
}

// 2. When only secrets_hot_capable=true is reported (older projection omits node_secrets_capable),
//    nodeSecretsCapable still resolves true so v2.5.2+ nodes are never falsely blocked.
{
  const scope = resolveNodeDetailScope({
    cfg: baseCfg,
    node: null,
    session: {
      node_id: 'n_438fb0e7',
      network_id: 'net_399bdf86f528',
      secrets_hot_capable: true,
    },
  });
  ck('仅上报 secrets_hot_capable=true 时自动视为具备 nodeSecretsCapable',
    scope.nodeSecretsCapable === true && scope.secretsHotCapable === true);
}

// 3. #7031: Multi-network user (personal default cfg.networkId !== team session.network_id)
//    MUST prefer the target node's own session.network_id and derive a new effectiveCfg,
//    while still preferring authoritative node.node_id / lifecycle_daemon_node_id.
{
  const scopedCfg: HubConfig = { ...baseCfg, networkId: 'net_f930a82e2c01' };
  const scope = resolveNodeDetailScope({
    cfg: scopedCfg,
    node: { node_id: 'n_auth', lifecycle_daemon_node_id: 'node_daemon_1' },
    session: { node_id: 'n_sess', network_id: 'net_19e8da72cef5', node_secrets_capable: true },
  });
  ck('#7031 多网络用户 cfg.networkId !== session.network_id 时优先用 session.network_id 并派生新 effectiveCfg',
    scope.networkId === 'net_19e8da72cef5'
    && scope.cfg !== scopedCfg
    && scope.cfg.networkId === 'net_19e8da72cef5'
    && scope.nodeId === 'n_auth'
    && scope.daemonId === 'node_daemon_1'
    && scope.nodeSecretsCapable === true);
}

// 3b. #7031: Missing/empty session.network_id falls back to node.network_id, then cfg.networkId (reusing cfg ref).
{
  const scopedCfg: HubConfig = { ...baseCfg, networkId: 'net_cfg' };
  const fromNode = resolveNodeDetailScope({
    cfg: scopedCfg,
    node: { node_id: 'n_auth', lifecycle_daemon_node_id: null, network_id: 'net_node' },
    session: { node_id: 'n_sess', network_id: '   ' },
  });
  ck('#7031 session.network_id 为空时优先回退 node.network_id 并派生新 effectiveCfg',
    fromNode.networkId === 'net_node'
    && fromNode.cfg !== scopedCfg
    && fromNode.cfg.networkId === 'net_node');

  const fromCfg = resolveNodeDetailScope({
    cfg: scopedCfg,
    node: { node_id: 'n_auth', lifecycle_daemon_node_id: 'node_daemon_1' },
    session: { node_id: 'n_sess', network_id: null, node_secrets_capable: false },
  });
  ck('#7031 session.network_id 缺失时回退 cfg.networkId 且复用原 cfg 引用',
    fromCfg.networkId === 'net_cfg'
    && fromCfg.cfg === scopedCfg
    && fromCfg.nodeId === 'n_auth'
    && fromCfg.daemonId === 'node_daemon_1'
    && fromCfg.nodeSecretsCapable === false);
}

// 3c. #7031: When cfg.networkId matches session.network_id, reuse the original cfg reference.
{
  const scopedCfg: HubConfig = { ...baseCfg, networkId: 'net_same' };
  const scope = resolveNodeDetailScope({
    cfg: scopedCfg,
    node: { node_id: 'n_auth', lifecycle_daemon_node_id: null },
    session: { node_id: 'n_auth', network_id: ' net_same ' },
  });
  ck('#7031 cfg.networkId 与 session.network_id 相同时复用原 cfg 引用',
    scope.networkId === 'net_same' && scope.cfg === scopedCfg);
}

// 4. Whitespace-only networkId in cfg falls back to session.network_id.
{
  const scope = resolveNodeDetailScope({
    cfg: { ...baseCfg, networkId: '   ' },
    node: null,
    session: { node_id: ' n_438fb0e7 ', network_id: ' net_399bdf86f528 ' },
  });
  ck('空白 networkId 自动回退到去空白后的 session.network_id / session.node_id',
    scope.networkId === 'net_399bdf86f528' && scope.nodeId === 'n_438fb0e7');
}

// 5. v-prefixed version strings in nodeSecretsNeedsUpgrade (e.g. v2.5.2 vs v2.4.9).
ck('nodeSecretsNeedsUpgrade 兼容带 v 前缀版本（v2.5.2 不误判需升级，v2.4.9 判需升级）',
  nodeSecretsNeedsUpgrade('v2.5.2') === false
  && nodeSecretsNeedsUpgrade('2.5.2') === false
  && nodeSecretsNeedsUpgrade('v2.4.9') === true
  && nodeSecretsNeedsUpgrade('v2.5.0-preview.100') === true
  && nodeSecretsNeedsUpgrade('v2.5.0-preview.137') === false);

// 6. Source contracts on NodeDetailScreen.tsx & ScopedSecretsSection.tsx
const detailSrc = readFileSync(new URL('./NodeDetailScreen.tsx', import.meta.url), 'utf8');
const secretsSrc = readFileSync(new URL('./ScopedSecretsSection.tsx', import.meta.url), 'utf8');

ck('NodeDetailScreen 引入并调用 resolveNodeDetailScope',
  detailSrc.includes('resolveNodeDetailScope'));
ck('NodeDetailScreen 节点补拉使用 effectiveCfg（拿到 session.network_id 后补拉单节点详情）',
  /fetchHubNodes?\(effectiveCfg\b/.test(detailSrc));
ck('NodeDetailScreen fetchOrg 使用 effectiveCfg 与 effectiveNetworkId',
  /fetchOrg\(effectiveCfg,\s*effectiveNetworkId\s*\?\?\s*''\)/.test(detailSrc));
ck('NodeDetailScreen ScopedSecretsSection 传入 effectiveCfg、effectiveNodeId 与解析后的能力标记',
  /<ScopedSecretsSection[\s\S]*?cfg=\{effectiveCfg\}[\s\S]*?nodeId=\{effectiveNodeId\}[\s\S]*?nodeSecretsCapable=\{resolvedScope\.nodeSecretsCapable\}[\s\S]*?secretsHotCapable=\{s\.secrets_hot_capable === true\}/.test(detailSrc));
ck('NodeDetailScreen NodeDepartmentPicker 传入 effectiveCfg、effectiveNetworkId 与 effectiveNodeId',
  /<NodeDepartmentPicker[\s\S]*?cfg=\{effectiveCfg\}[\s\S]*?networkId=\{effectiveNetworkId\s*\?\?\s*''\}[\s\S]*?nodeId=\{effectiveNodeId\s*\?\?\s*null\}/.test(detailSrc));
ck('#7031 NodeDetailScreen 同页节点作用域子区块统一传入 effectiveCfg（不误传默认网络 cfg）',
  detailSrc.includes('<NodeRulesSection cfg={effectiveCfg}')
  && detailSrc.includes('<NodeSkillsSection cfg={effectiveCfg}')
  && detailSrc.includes('<NodeFilesSection cfg={effectiveCfg}')
  && detailSrc.includes('<NodePermissionSection cfg={effectiveCfg}')
  && detailSrc.includes('<NodeModelSection cfg={effectiveCfg}')
  && detailSrc.includes('<NodeDaemonProviderSection cfg={effectiveCfg}')
  && detailSrc.includes('<NodeCodexExecutionSection cfg={effectiveCfg}')
  && detailSrc.includes('<NodeCodexReasoningSection cfg={effectiveCfg}')
  && detailSrc.includes('<NodeDescriptionCard key={node.node_id} cfg={effectiveCfg}')
  && detailSrc.includes('<AvatarEditSection cfg={effectiveCfg}')
  && detailSrc.includes('<NodeLogsSection cfg={effectiveCfg} alias={alias} node={rulesTarget}')
  && /<NodeSchedulesSection\s+cfg=\{effectiveCfg\}/.test(detailSrc)
  && /<OpenCodeV2ProviderPanel\s+cfg=\{effectiveCfg\}/.test(detailSrc)
  && (detailSrc.match(/<NodeAdoptionControls\b[^>]*cfg=\{effectiveCfg\}/g) ?? []).length === 2);
ck('ScopedSecretsSection 当 nodeRuntimeVersion 为空时不向模板传 undefined 文本',
  /nodeRuntimeVersion\s*\?\s*<Text[^>]*>\{t\('scopedSecrets\.nodeRuntimeVersion'/.test(secretsSrc));

console.log(`\n${pass}/${total} passed`);
if (pass !== total) process.exit(1);
