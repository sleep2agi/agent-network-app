// RFC-044 PR5 (#41) — Bilingual zh/en copy for Cross-Hub Federation management UI & origin badges.
import { registerTranslations } from './i18n';

registerTranslations({
  // Entry & modal chrome
  'federation.title': ['跨 Hub 联邦', 'Cross-Hub Federation'],
  'federation.subtitle': ['与外部 Hub 建链配对并管理节点白名单', 'Pair with external Hubs and manage node whitelists'],
  'federation.close': ['关闭', 'Close'],
  'federation.refresh': ['刷新', 'Refresh'],
  'federation.loading': ['正在加载联邦状态…', 'Loading federation status…'],
  'federation.retry': ['重新检查', 'Retry'],
  'federation.copied': ['已复制', 'Copied'],
  'federation.back': ['返回列表', 'Back to list'],

  // Graceful degradation (old Hub / disabled)
  'federation.disabledTitle': ['当前 Hub 尚未启用跨 Hub 联邦', 'Cross-Hub Federation is not enabled'],
  'federation.disabledBody': [
    '当前 Hub 版本过旧或未开启联邦功能。请升级 Hub 并配置联邦密钥与公网地址后，再回到这里配对外部 Hub。',
    'This Hub either runs an older version or has federation disabled. Upgrade Hub and configure federation keys and a public URL to pair with external Hubs.',
  ],
  'federation.publicUrlRequired': [
    'Hub 尚未配置公网访问地址（ANET_PUBLIC_URL），暂无法生成或接受跨 Hub 连接码。',
    'This Hub has no public URL configured (ANET_PUBLIC_URL) and cannot create or accept connection codes yet.',
  ],

  // This Hub identity card
  'federation.selfHeading': ['本 Hub 身份', 'This Hub Identity'],
  'federation.selfHint': [
    '将本 Hub 指纹通过独立可信渠道（如当面、聊天软件或邮件）发给对方管理员，即可在 30 秒内完成互信建链。',
    'Share this Hub fingerprint with the remote admin over a trusted channel to complete mutual pairing in 30 seconds.',
  ],
  'federation.hubIdLabel': ['Hub ID', 'Hub ID'],
  'federation.fingerprintLabel': ['公钥指纹（SHA-256）', 'Public key fingerprint (SHA-256)'],
  'federation.copyFingerprint': ['复制指纹', 'Copy fingerprint'],
  'federation.copyHubId': ['复制 Hub ID', 'Copy Hub ID'],
  'federation.selfCompactFingerprint': ['本 Hub 指纹 {fp}', 'This Hub {fp}'],
  'federation.expand': ['展开', 'Details'],
  'federation.collapse': ['收起', 'Hide'],

  // 30-second pairing wizard
  'federation.wizardHeading': ['30 秒配对向导', '30-Second Pairing Wizard'],
  'federation.tabInvite': ['发起连接', 'Start Pairing'],
  'federation.tabAccept': ['加入对方', 'Join Remote Hub'],
  'federation.inviteDesc': [
    '输入对方的 Hub 指纹，生成一个 15 分钟内有效的一次性连接码发给对方。',
    'Enter the remote Hub fingerprint to generate a one-time connection code valid for 15 minutes.',
  ],
  'federation.acceptDesc': [
    '粘贴对方发来的连接码，并核对独立渠道获取的对方指纹，给对方起一个简短别名即可完成建链。',
    'Paste the connection code, verify the out-of-band fingerprint, and assign a short alias to finish pairing.',
  ],
  'federation.remoteFingerprintLabel': ['对方 Hub 指纹（64 位十六进制）', 'Remote Hub fingerprint (64 hex chars)'],
  'federation.remoteFingerprintPlaceholder': ['粘贴 64 位小写或大写十六进制指纹', 'Paste 64-character hex fingerprint'],
  'federation.optionalAliasLabel': ['对方简称（可选，用于识别，如 partner）', 'Remote alias (optional, e.g. partner)'],
  'federation.aliasLabel': ['对方简称（如 partner，用于 node@partner）', 'Remote alias (e.g. partner for node@partner)'],
  'federation.aliasPlaceholder': ['支持字母、数字、-、_，大写自动转小写（最多 48 位）', 'Letters, digits, - or _ (uppercase auto-lowercased, max 48)'],
  'federation.aliasFormatHint': ['支持字母、数字、-、_，输入大写将自动转为小写', 'Supports letters, digits, - and _; uppercase is automatically lowercased.'],
  'federation.codeLabel': ['一次性连接码', 'One-time connection code'],
  'federation.codePlaceholder': ['粘贴对方发来的连接码', 'Paste the connection code from the remote Hub'],
  'federation.codeOrBundleLabel': ['配对口令或一次性连接码', 'Pairing bundle or connection code'],
  'federation.codeOrBundlePlaceholder': [
    '粘贴单条配对口令（自动拆分）或纯连接码',
    'Paste a 1-copy pairing bundle (auto-fills) or a raw connection code',
  ],
  'federation.generateCodeAction': ['生成 15 分钟连接码', 'Generate 15-min code'],
  'federation.generating': ['正在生成连接码…', 'Generating code…'],
  'federation.joinAction': ['确认建链', 'Connect Hub'],
  'federation.joining': ['正在校验并建链…', 'Verifying and connecting…'],
  'federation.inviteReadyTitle': ['连接码已生成（一次性有效）', 'Connection code ready (one-time use)'],
  'federation.inviteExpires': ['有效期至 {time}', 'Expires at {time}'],
  'federation.inviteRemaining': ['剩余约 {minutes} 分钟', '~{minutes} min left'],
  'federation.inviteShareTip': [
    '请把此连接码发给对方管理员，并确认对方已通过独立渠道拿到本 Hub 指纹。',
    'Send this code to the remote admin and make sure they received your Hub fingerprint out of band.',
  ],
  'federation.inviteBundleTip': [
    '配对口令已打包连接码、本 Hub 指纹与域名；对方粘贴 1 次即可自动填好并核对指纹。',
    'The pairing bundle packs the code, this Hub fingerprint, and domain so the remote admin can paste once and verify.',
  ],
  'federation.copyBundle': ['一键复制配对口令', 'Copy pairing bundle'],
  'federation.copyCode': ['复制连接码', 'Copy code'],
  'federation.copyCodeOnly': ['仅复制连接码', 'Copy code only'],
  'federation.clearPending': ['清除', 'Clear'],
  'federation.oneTapFill': ['一键填入', 'Auto-fill'],
  'federation.pendingInviteDetected': [
    '检测到你刚在 {host} 生成的配对口令，剩余 {minutes} 分钟',
    'Detected a pairing bundle created on {host} ({minutes} min left)',
  ],
  'federation.copiedFpDetected': [
    '检测到你刚在 {host} 复制的指纹（{fp}，剩余 {minutes} 分钟）',
    'Detected fingerprint copied from {host} ({fp}, {minutes} min left)',
  ],
  'federation.bundleParsedHint': [
    '已解析来自 {host} 的配对口令，请核对对方指纹：{fp}',
    'Parsed pairing bundle from {host}. Verify remote fingerprint: {fp}',
  ],
  'federation.joinSuccess': [
    '已成功与 {name} 建链！建链默认不暴露任何节点，请在下方列表中点击「配置白名单」勾选需要互通的节点。',
    'Paired with {name}! No nodes are exposed by default. Click "Whitelist" below to choose which nodes can communicate.',
  ],

  // Validation errors
  'federation.val.fingerprintRequired': ['请先填写对方的 64 位 Hub 指纹', 'Enter the 64-character remote Hub fingerprint.'],
  'federation.val.fingerprintInvalid': ['指纹格式无效：需要正好 64 位十六进制字符（0-9, a-f）', 'Invalid fingerprint: must be exactly 64 hex characters (0-9, a-f).'],
  'federation.val.peerNameRequired': ['请给对方 Hub 起一个简短别名（如 partner）', 'Enter a short alias for the remote Hub (e.g. partner).'],
  'federation.val.peerNameInvalid': ['别名需以字母或数字开头，仅含字母、数字、-、_（大写自动转小写），且不超过 48 位', 'Alias must start with a letter or digit, contain only letters, digits, - or _ (auto-lowercased), and be at most 48 characters.'],
  'federation.val.codeRequired': ['请先粘贴对方发来的一次性连接码', 'Paste the one-time connection code first.'],
  'federation.val.networkRequired': ['当前未选定所属网络，请刷新页面或切换账号后重试', 'No active network selected. Refresh or switch account and try again.'],
  'federation.val.bundleMalformed': ['配对口令格式损坏或不完整，请重新复制完整的配对口令或纯连接码', 'Pairing bundle is malformed or incomplete. Copy the full bundle or raw code again.'],
  'federation.val.bundleInvalidFp': ['配对口令中的对方指纹格式无效（需 64 位十六进制），已拒绝自动填入', 'Pairing bundle contains an invalid 64-hex fingerprint and was rejected.'],
  'federation.val.bundleExpired': ['该配对口令已过期（超过 15 分钟），请回到发起方 Hub 重新生成', 'This pairing bundle has expired (15-min limit). Generate a new code on the initiating Hub.'],

  // Quick-fetch remote Hub fingerprint (PR2 #7069)
  'federation.lookupHeading': ['快捷获取对方指纹', 'Quick-fetch remote fingerprint'],
  'federation.savedHubsLabel': ['已保存的其他 Hub（点选即拉取）', 'Saved remote Hubs (tap to fetch)'],
  'federation.remoteDomainPlaceholder': ['输入对方 Hub 域名（如 adev.hub.anet.sh）', 'Remote Hub domain (e.g. adev.hub.anet.sh)'],
  'federation.fetchFingerprintAction': ['获取指纹', 'Fetch'],
  'federation.fetchingFingerprint': ['拉取中…', 'Fetching…'],
  'federation.lookupFetchingTarget': ['正在拉取 {target} 的指纹…', 'Fetching fingerprint from {target}…'],
  'federation.lookupVerifiedHint': [
    '已从 {host} 拉取对方身份（Hub ID：{hubId}），请核对下方 64 位指纹后生成连接码',
    'Fetched remote identity from {host} (Hub ID: {hubId}). Verify the 64-hex fingerprint below before generating a code.',
  ],
  'federation.lookupErr.invalidUrl': ['请输入有效的对方 Hub 域名或地址（如 adev.hub.anet.sh）', 'Enter a valid remote Hub domain or URL (e.g. adev.hub.anet.sh).'],
  'federation.lookupErr.selfHub': ['{target} 正是当前本机 Hub，请选择或输入另一个外部 Hub', '{target} is this same Hub. Choose or enter a different remote Hub.'],
  'federation.lookupErr.disabled': ['{target} 未开启跨 Hub 联邦或版本过旧（404/503）', '{target} has Cross-Hub Federation disabled or runs an older version (404/503).'],
  'federation.lookupErr.invalidResponse': ['{target} 返回的联邦身份格式无效或指纹不合法，未修改当前表单', '{target} returned an invalid federation identity or fingerprint. Form values were kept.'],
  'federation.lookupErr.timeout': ['连接 {target} 超时，请确认对方 Hub 公网可达后点击「获取指纹」重试', 'Timed out reaching {target}. Confirm the remote Hub is reachable and tap Fetch to retry.'],
  'federation.lookupErr.network': ['无法连接 {target}（网络或 TLS 证书异常），请检查域名后点击「获取指纹」重试', 'Could not reach {target} (network or TLS error). Check the domain and tap Fetch to retry.'],

  // Paired Hubs list
  'federation.peersHeading': ['已建联 Hub（{count}）', 'Paired Hubs ({count})'],
  'federation.peersEmpty': [
    '尚未建联任何外部 Hub。使用上方配对向导，30 秒即可建立安全连接。',
    'No external Hubs paired yet. Use the wizard above to connect in 30 seconds.',
  ],
  'federation.status.active': ['已启用', 'Active'],
  'federation.status.suspended': ['已暂停', 'Paused'],
  'federation.status.revoked': ['已吊销', 'Revoked'],
  'federation.peerFingerprintShort': ['指纹：{fp}', 'Fingerprint: {fp}'],
  'federation.peerRoutesSummary': ['对外开放 {exposed} 个节点 · 允许外发 {outbound} 个节点', 'Exposed: {exposed} nodes · Outbound: {outbound} nodes'],
  'federation.actionWhitelist': ['配置白名单', 'Whitelist'],
  'federation.actionPause': ['暂停', 'Pause'],
  'federation.actionResume': ['恢复', 'Resume'],
  'federation.actionRevoke': ['吊销', 'Revoke'],
  'federation.actionDelete': ['删除', 'Delete'],
  'federation.revokeConfirmText': [
    '确定要吊销与 {name} 的连接吗？吊销不可撤销，将立即清空所有节点白名单并阻断后续通信。',
    'Revoke pairing with {name}? This cannot be undone and immediately clears all node whitelists and blocks future traffic.',
  ],
  'federation.revokeConfirmBtn': ['确认吊销', 'Confirm revoke'],
  'federation.deleteConfirmText': [
    '确定要删除 {name} 的联邦记录吗？删除后如需重新通信需要重新配对。',
    'Delete federation record for {name}? You will need to pair again to reconnect.',
  ],
  'federation.deleteConfirmBtn': ['确认删除', 'Confirm delete'],
  'federation.cancel': ['取消', 'Cancel'],

  // Node whitelist editor
  'federation.whitelistTitle': ['节点白名单 · {name}', 'Node Whitelist · {name}'],
  'federation.zeroExposureNote': [
    '安全默认：建链默认不暴露任何节点，只有显式勾选的节点才允许跨 Hub 互通。',
    'Zero-exposure default: no nodes are shared on pairing. Only explicitly checked nodes can communicate across Hubs.',
  ],
  'federation.inboundHeading': ['对外开放的本网节点（允许对方发任务）', 'Exposed local nodes (remote Hub can send tasks to these)'],
  'federation.inboundCount': ['已勾选 {count} 个', '{count} selected'],
  'federation.outboundHeading': ['允许外发的本网节点（可向对方发任务）', 'Outbound senders (these local nodes can message remote Hub)'],
  'federation.outboundCount': ['已勾选 {count} 个', '{count} selected'],
  'federation.nodesLoading': ['正在读取本网节点列表…', 'Loading local nodes…'],
  'federation.nodesEmpty': ['当前网络暂无可勾选的节点', 'No eligible nodes in this network'],
  'federation.saveWhitelist': ['保存白名单', 'Save whitelist'],
  'federation.savingWhitelist': ['正在保存…', 'Saving…'],
  'federation.whitelistSaved': ['已更新 {name} 的节点白名单', 'Updated node whitelist for {name}'],

  // API errors
  'federation.err.forbidden': ['仅 Hub 管理员或当前网络 Owner/Admin 可管理跨 Hub 联邦', 'Only a Hub admin or network owner/admin can manage Cross-Hub Federation.'],
  'federation.err.peerConflict': ['该外部 Hub 或别名已存在，请更换别名或检查已有建联列表', 'This remote Hub or alias is already paired. Choose a different alias or check the list below.'],
  'federation.err.inviteUnavailable': ['连接码无效、已使用或已过期（15 分钟），请让对方重新生成', 'Connection code is invalid, already used, or expired (15 min). Ask the remote admin for a new code.'],
  'federation.err.peerRevoked': ['该连接已吊销，无法再恢复或修改白名单；如需重连请删除后重新配对', 'This pairing is revoked and cannot be resumed or edited. Delete it and pair again to reconnect.'],
  'federation.err.notFound': ['未找到对应的联邦连接记录，请刷新列表', 'Federation peer not found. Refresh the list and try again.'],
  'federation.err.invalid': ['参数校验未通过：{detail}', 'Invalid input: {detail}'],
  'federation.err.network': ['网络请求失败，请检查与 Hub 的连接后重试', 'Network request failed. Check your connection to the Hub and retry.'],
  'federation.err.generic': ['操作失败，请稍后重试', 'Operation failed. Please try again.'],

  // Cross-Hub origin badge (Chat & Inbox)
  'federation.originBadge': ['外部 Hub · {source}', 'External Hub · {source}'],
  'federation.originBadgeShort': ['外部 Hub', 'External Hub'],
});
