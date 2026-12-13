import { registerTranslations } from './i18n';

registerTranslations({
  'vaultBroker.sectionTitle': [
    '共享 OpenCode V2 · 仅部署命令授权（Vercel）',
    'Shared OpenCode V2 · Deploy-only access (Vercel)',
  ],
  'vaultBroker.sectionDesc': [
    '仅在指定节点执行 Vercel 部署命令时按需加密租用，绝不写入共享服务进程环境或本地磁盘；仅支持按单节点授予，不支持整台机器继承。',
    'Encrypted and leased on demand only while the selected node runs a Vercel deploy command. Never written to shared server env or disk; node-only (no machine inheritance).',
  ],
  'vaultBroker.scopeBadge': ['仅部署命令（Vercel）', 'Deploy-only (Vercel)'],
  'vaultBroker.nodeBadge': ['支持 Vercel 部署租用', 'Vercel deploy lease capable'],
  'vaultBroker.grantBtn': ['按节点授权（仅部署命令）', 'Grant to selected nodes (deploy-only)'],
  'vaultBroker.grantBtnCount': ['按节点授权 · 仅部署命令（{count}）', 'Grant deploy-only ({count})'],
  'vaultBroker.grantSelectHint': ['请先勾选支持部署命令授权的共享节点', 'Select shared nodes eligible for deploy-only access'],
  'vaultBroker.nonAllowlistedHint': [
    '此密钥不在 Vercel 部署白名单（VERCEL_TOKEN / VERCEL_ORG_ID / VERCEL_PROJECT_ID）内，共享服务节点不会开启通用环境变量注入。',
    'This key is outside the Vercel deploy allowlist (VERCEL_TOKEN / VERCEL_ORG_ID / VERCEL_PROJECT_ID); shared server nodes remain blocked from general env injection.',
  ],
  'vaultBroker.grantCreatedNotice': [
    '已为 {count} 个共享节点创建「仅部署命令」授权，当前为待节点自检验证，验证通过后才会转为已验证可用。',
    'Created deploy-only grants for {count} shared node(s). Status stays pending verification until node self-check passes.',
  ],
  'vaultBroker.legacyHubFallback': [
    '当前 Hub 版本较旧，暂不支持按节点仅部署命令授权；共享服务节点仍保持禁用通用环境注入。',
    'This Hub version does not support deploy-only grants yet; shared server nodes remain blocked from general env injection.',
  ],
  'vaultBroker.unsupportedSharedHeading': [
    '以下 {count} 个共享服务节点暂不可授权（需先通过部署能力自检）：',
    '{count} shared server node(s) are not yet eligible (self-check required):',
  ],
  'vaultBroker.scopedBannerTitle': [
    '仅部署命令授权（Vercel）',
    'Deploy-only grants (Vercel)',
  ],
  'vaultBroker.scopedBannerHint': [
    '以下密钥仅在此节点执行 Vercel 部署命令时按需加密租用，不会注入通用环境变量。',
    'These keys are leased on demand only when this node runs a Vercel deploy command, never injected into general env.',
  ],
  'vaultBroker.sync.pendingVerification': ['待节点自检验证', 'Pending node verification'],
  'vaultBroker.sync.brokerReady': ['已验证可用 v{version}（仅部署命令）', 'Verified ready v{version} (deploy-only)'],
  'vaultBroker.sync.brokerDegraded': ['验证降级 · 暂不可用', 'Verification degraded · unavailable'],
  'vaultBroker.sync.brokerDegradedWithReason': [
    '验证降级 · 暂不可用（{reason}）',
    'Verification degraded · unavailable ({reason})',
  ],
  'vaultBroker.sync.unsupportedWithReason': ['此节点暂不支持（{reason}）', 'Unsupported on this node ({reason})'],
  'vaultBroker.audit.lease': ['部署命令实时租用', 'Deploy command lease'],
  'vaultBroker.audit.verifyAck': ['部署能力自检确认', 'Deploy capability verify ACK'],
  'vaultBroker.audit.leaseDenied': ['部署租用拦截', 'Deploy lease denied'],
  'vaultBroker.reason.external_secret_server_unsupported': [
    '共享/外置服务不支持通用环境注入',
    'Shared/external server blocks general env injection',
  ],
  'vaultBroker.reason.secret_broker_not_capable': [
    '节点尚未启用或通过部署代理自检',
    'Node has not passed deploy-broker self-check',
  ],
  'vaultBroker.reason.unverified_opencode_v2_version': [
    '共享 OpenCode V2 版本未在安全校验白名单内',
    'Shared OpenCode V2 version is outside the verified allowlist',
  ],
  'vaultBroker.reason.sse_event_stream_unavailable': [
    '共享服务事件流不可用，无法核验调用来源',
    'Shared server event stream unavailable for caller verification',
  ],
  'vaultBroker.reason.deploy_broker_mcp_not_connected': [
    '节点专用部署工具尚未连接就绪',
    'Node deploy broker MCP tool is not connected',
  ],
  'vaultBroker.reason.vercel_binary_not_found': [
    '宿主机未找到可信的 vercel 可执行文件',
    'No trusted vercel binary found on host',
  ],
  'vaultBroker.reason.untrusted_vercel_binary': [
    'vercel 可执行文件路径或权限不符合安全要求',
    'vercel binary path or permissions failed trust checks',
  ],
  'vaultBroker.reason.session_not_bound': [
    '节点尚未绑定共享会话',
    'Node has not bound a shared session yet',
  ],
  'vaultBroker.reason.borrowed_v1_unsupported': [
    '借用模式 OpenCode V1 不支持部署命令授权',
    'Borrowed OpenCode V1 does not support deploy-only grants',
  ],
  'vaultBroker.reason.external_codex_unsupported': [
    '外置 Codex 服务不支持此部署命令授权',
    'External Codex server does not support deploy-only grants',
  ],
  'vaultBroker.reason.not_shared_v2_server': [
    '仅适用于共享 OpenCode V2 节点',
    'Only applies to shared OpenCode V2 nodes',
  ],
  'vaultBroker.reason.deploy_broker_server_stopped': [
    '本地部署代理服务未运行',
    'Local deploy broker service is stopped',
  ],
  'vaultBroker.reason.broker_identity_incomplete': [
    '节点身份或所属网络尚未就绪',
    'Node identity or network binding is incomplete',
  ],
  'vaultBroker.reason.broker_key_not_supported_by_node': [
    '该节点未声明支持此部署密钥',
    'This node did not advertise support for this deploy key',
  ],
  'vaultBroker.reason.unknown': [
    '未通过安全校验（请升级节点或检查共享服务状态）',
    'Failed security verification (upgrade node or check shared server)',
  ],
  'vaultBroker.err.nodeOnly': [
    '仅部署命令授权只能按单个节点授予，不支持整台机器继承',
    'Deploy-only access can only be granted to individual nodes, not inherited from a machine',
  ],
  'vaultBroker.err.keyNotAllowed': [
    '仅部署命令授权只支持白名单密钥（VERCEL_TOKEN / VERCEL_ORG_ID / VERCEL_PROJECT_ID）',
    'Deploy-only access only allows allowlisted keys (VERCEL_TOKEN / VERCEL_ORG_ID / VERCEL_PROJECT_ID)',
  ],
  'vaultBroker.err.memoryOnlyRequired': [
    '仅部署命令授权仅支持纯内存实时租用，不支持本地文件保存',
    'Deploy-only access requires memory-only live leases and cannot write to disk',
  ],
  'vaultBroker.err.invalidUsageScope': [
    '当前 Hub 不支持该授权用途范围，请升级 Hub 后重试',
    'This Hub does not support this grant usage scope; upgrade Hub and retry',
  ],
  'vaultBroker.err.keyNotDeliverable': [
    '该节点暂不支持接收此密钥',
    'This node does not support receiving this secret key',
  ],
});
