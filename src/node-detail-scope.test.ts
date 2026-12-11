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

// 3. Authoritative HubNode & cfg.networkId take precedence and keep cfg reference stable.
{
  const scopedCfg: HubConfig = { ...baseCfg, networkId: 'net_cfg' };
  const scope = resolveNodeDetailScope({
    cfg: scopedCfg,
    node: { node_id: 'n_auth', lifecycle_daemon_node_id: 'node_daemon_1' },
    session: { node_id: 'n_sess', network_id: 'net_sess', node_secrets_capable: false },
  });
  ck('cfg.networkId 与 node.node_id 优先，且 cfg 引用不变',
    scope.networkId === 'net_cfg'
    && scope.cfg === scopedCfg
    && scope.nodeId === 'n_auth'
    && scope.daemonId === 'node_daemon_1'
    && scope.nodeSecretsCapable === false);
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
ck('NodeDetailScreen fetchHubNodes 使用 effectiveCfg（拿到 session.network_id 后补拉节点列表）',
  /fetchHubNodes\(effectiveCfg\)/.test(detailSrc));
ck('NodeDetailScreen fetchOrg 使用 effectiveCfg 与 effectiveNetworkId',
  /fetchOrg\(effectiveCfg,\s*effectiveNetworkId\s*\?\?\s*''\)/.test(detailSrc));
ck('NodeDetailScreen ScopedSecretsSection 传入 effectiveCfg、effectiveNodeId 与解析后的能力标记',
  /<ScopedSecretsSection[\s\S]*?cfg=\{effectiveCfg\}[\s\S]*?nodeId=\{effectiveNodeId\}[\s\S]*?nodeSecretsCapable=\{resolvedScope\.nodeSecretsCapable\}[\s\S]*?secretsHotCapable=\{s\.secrets_hot_capable === true\}/.test(detailSrc));
ck('NodeDetailScreen NodeDepartmentPicker 传入 effectiveCfg、effectiveNetworkId 与 effectiveNodeId',
  /<NodeDepartmentPicker[\s\S]*?cfg=\{effectiveCfg\}[\s\S]*?networkId=\{effectiveNetworkId\s*\?\?\s*''\}[\s\S]*?nodeId=\{effectiveNodeId\s*\?\?\s*null\}/.test(detailSrc));
ck('ScopedSecretsSection 当 nodeRuntimeVersion 为空时不向模板传 undefined 文本',
  /nodeRuntimeVersion\s*\?\s*<Text[^>]*>\{t\('scopedSecrets\.nodeRuntimeVersion'/.test(secretsSrc));

console.log(`\n${pass}/${total} passed`);
if (pass !== total) process.exit(1);
