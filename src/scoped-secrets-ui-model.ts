// #5675 PR-2 / PR-3 —— 节点「密钥」页表单解耦与热生效状态映射纯逻辑。
//
// 原则：读取「已有名称列表」不能锁住输入框和保存按钮；超过 8 秒没结果就停止转圈并
// 明确告知「节点正在忙，名称列表暂时读不到；仍可直接保存新密钥」。
// 仅在真正提交写入（writing）或 Hub/节点明确返回能力不支持/无权限（hardBlock）时禁用保存。
import { SECRET_SHADOWED_COPY } from './chat-secret-auto-apply';
import type { SecretActivation } from './scoped-secrets';

export const SECRET_LIST_SOFT_TIMEOUT_MS = 8000;

export type SecretListState = 'idle' | 'loading' | 'ready' | 'timed_out' | 'error';
export type SecretHardBlock = null | 'unsupported' | 'forbidden';

export type SecretWriteOutcome = {
  kind: SecretActivation;
  shouldOfferRestart: boolean;
  tone: 'running' | 'blocked' | 'muted';
  /** 明确要求固定中文文案时直出（如 shadowed）；否则走 i18nKey。 */
  text?: string;
  i18nKey?: string;
};

export function secretFormEditable(state: { writing: boolean; hardBlock: SecretHardBlock }): boolean {
  return !state.writing && state.hardBlock === null;
}

export function secretSaveDisabled(state: { writing: boolean; hardBlock: SecretHardBlock }): boolean {
  return state.writing || state.hardBlock !== null;
}

export type SecretForbiddenCopyKeys = {
  titleKey: 'scopedSecrets.forbiddenTitle';
  bodyKey: 'scopedSecrets.forbiddenNode' | 'scopedSecrets.forbiddenMachine';
};

/** #7044 —— 无权限时按节点 / 机器区分文案，明确说明节点主人与部门节点编辑管理员权限。 */
export function secretForbiddenCopyKeys(isNode: boolean): SecretForbiddenCopyKeys {
  return {
    titleKey: 'scopedSecrets.forbiddenTitle',
    bodyKey: isNode ? 'scopedSecrets.forbiddenNode' : 'scopedSecrets.forbiddenMachine',
  };
}

/** #7044 —— 明确无权限（forbidden）时隐藏不可用的手动写入表单，避免干扰顶部权限提示。 */
export function shouldShowManualSecretForm(hardBlock: SecretHardBlock): boolean {
  return hardBlock !== 'forbidden';
}

export function secretListStatusText(listState: SecretListState): string {
  switch (listState) {
    case 'loading':
      return '读取中…';
    case 'timed_out':
      return '节点正在忙，名称列表暂时读不到；仍可直接保存新密钥';
    default:
      return '';
  }
}

/**
 * #5675 PR-3 —— 根据节点回执中的 activation 决定密钥页文案与是否弹重启闭环。
 * - shadowed: 外层启动环境/配置覆盖，重启也没用，不弹重启，明确提示去节点配置删掉那一项；
 * - hot_applied: 已热生效，无需重启；
 * - hot_pending_idle: 节点忙，空闲后自动热生效，无需重启；
 * - next_start（或旧节点缺省）: 保持原重启倒计时/手动命令闭环。
 */
export function secretWriteOutcome(
  activation: SecretActivation | undefined | null,
  action: 'put' | 'delete',
  independent: boolean,
): SecretWriteOutcome {
  if (activation === 'shadowed') {
    return {
      kind: 'shadowed',
      shouldOfferRestart: false,
      tone: 'blocked',
      text: SECRET_SHADOWED_COPY,
    };
  }
  if (activation === 'hot_applied') {
    return {
      kind: 'hot_applied',
      shouldOfferRestart: false,
      tone: 'running',
      i18nKey: action === 'put' ? 'scopedSecrets.hotApplied' : 'scopedSecrets.hotDeleted',
    };
  }
  if (activation === 'hot_pending_idle') {
    return {
      kind: 'hot_pending_idle',
      shouldOfferRestart: false,
      tone: 'blocked',
      i18nKey: action === 'put' ? 'scopedSecrets.hotPendingIdle' : 'scopedSecrets.hotDeletePendingIdle',
    };
  }
  return {
    kind: 'next_start',
    shouldOfferRestart: true,
    tone: 'muted',
    i18nKey: independent
      ? action === 'put' ? 'scopedSecrets.nodeSaved' : 'scopedSecrets.nodeDeleted'
      : action === 'put' ? 'scopedSecrets.saved' : 'scopedSecrets.deleted',
  };
}

// ── #6178 PR 2 —— 密钥库目录状态机、防串网作用域与能力提示纯逻辑 ──

export type VaultCatalogState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; count: number }
  | { status: 'forbidden'; message: string }
  | { status: 'unsupported'; message: string }
  | { status: 'error'; message: string };

export type VaultCatalogResponseLike =
  | { ok: true; keys: readonly { key: string }[]; groupSupported?: boolean }
  | { ok: false; forbidden?: boolean; unsupported?: boolean; error?: string };

export type VaultGrantsUnsupportedReason = 'external_secret_server' | 'not_capable';

export type VaultGrantsCapabilityNotice = {
  unsupported: true;
  reason: VaultGrantsUnsupportedReason;
  titleKey: string;
  bodyKey: string;
  title: string;
  body: string;
};

export type ReadonlyTargetGrantLike = {
  grant_id: string;
  vault_key: string;
  target_type: 'node' | 'daemon';
  target_id: string;
  target_env_name?: string | null;
  usage_scope?: string | null;
  status: string;
  sync_state?: string | null;
  synced_version?: number | null;
  vault_version?: number | null;
  last_error?: string | null;
};

/**
 * 构造网络密钥库目录请求的隔离作用域键（Hub 地址 + 鉴权令牌 + 网络 ID）。
 * 只要任一项变化（包括 networkId 晚到或切换网络），旧请求的回包必须被丢弃，防止跨网污染。
 */
export function vaultCatalogScopeKey(cfg: {
  serverUrl?: string | null;
  token?: string | null;
  networkId?: string | null;
}): string {
  const server = typeof cfg.serverUrl === 'string' ? cfg.serverUrl.trim() : '';
  const token = typeof cfg.token === 'string' ? cfg.token : '';
  const network = typeof cfg.networkId === 'string' ? cfg.networkId.trim() : '';
  return `${server}\u0000${token}\u0000${network}`;
}

/**
 * 校验密钥库目录异步回包是否仍属于当前作用域且为最新一次请求序列，防止过期回包覆盖新结果。
 */
export function isVaultCatalogResponseFresh(
  expectedScope: string,
  activeScope: string,
  requestSeq: number,
  latestSeq: number,
): boolean {
  return expectedScope.length > 0 && expectedScope === activeScope && requestSeq === latestSeq;
}

/**
 * 将 Hub 密钥库目录请求结果映射为显式 UI 状态：
 * - 严格区分 RBAC 403（无权限）、老 Hub 404/501（不支持）与可重试的网络/服务异常；
 * - 绝不把失败悄悄当成空列表吞掉。
 */
export function classifyVaultCatalogResult(
  res: VaultCatalogResponseLike | null | undefined,
  validCount = 0,
): VaultCatalogState {
  if (!res) {
    return { status: 'error', message: '暂时无法读取网络密钥库，请点击重试。' };
  }
  if (res.ok) {
    return { status: 'ready', count: Math.max(0, validCount) };
  }
  if (res.forbidden) {
    return {
      status: 'forbidden',
      message: res.error?.trim() || '当前账号没有查看此网络密钥库的权限（需要网络所有者或管理员账号）。',
    };
  }
  if (res.unsupported) {
    return {
      status: 'unsupported',
      message: res.error?.trim() || '当前 Hub 版本暂不支持网络密钥库目录，请升级 Hub 后使用。',
    };
  }
  const detail = res.error?.trim();
  return {
    status: 'error',
    message: detail ? `暂时无法读取网络密钥库（${detail}），请点击重试。` : '暂时无法读取网络密钥库，请点击重试。',
  };
}

/**
 * #6262 — 判断目标节点/机器是否允许展示可交互的「从密钥库选择授权」勾选与确认/重试入口：
 * - `externalSecretServer === true`（共享 OpenCode V2 / 外部服务）或 `secretGrantsCapable === false`（旧版 agent-node）一律前置门控（false）；
 * - `secretGrantsCapable === true` 或旧 Hub 缺省未下发（undefined）且非共享服务时保持允许（true），零误伤。
 */
export function canUseVaultGrantPicker(opts: {
  secretGrantsCapable?: boolean;
  externalSecretServer?: boolean;
}): boolean {
  if (opts.externalSecretServer === true) return false;
  if (opts.secretGrantsCapable === false) return false;
  return true;
}

/**
 * #6262 — 当目标节点/机器不支持从 Hub 密钥库自动下发时返回区分原因的人话说明与 i18n key：
 * - `externalSecretServer === true` 优先归类为共享/外部服务受限（引导全局 Provider / 独占节点 / 手动私有保存）；
 * - `secretGrantsCapable === false` 归类为节点版本未支持（引导升级 agent-node 并重启后刷新）；
 * - 正常支持（`true`）或旧 Hub 缺省上报（`undefined`）返回 `null`，避免误报。
 */
export function vaultGrantsCapabilityNotice(
  secretGrantsCapable: boolean | undefined,
  isNode: boolean,
  externalSecretServer?: boolean,
): VaultGrantsCapabilityNotice | null {
  if (externalSecretServer === true) {
    return {
      unsupported: true,
      reason: 'external_secret_server',
      titleKey: 'scopedSecrets.vaultSharedUnsupportedTitle',
      bodyKey: 'scopedSecrets.vaultSharedUnsupportedBody',
      title: '共享服务节点不支持从密钥库自动授权',
      body: '当前节点连接共享或外部服务（如共享 OpenCode V2），多节点共用同一进程环境，为防止跨节点串密暂不支持自动下发环境变量。如需模型与 API Key，请前往「全局 Provider」统一配置；如需自动下发保险库密钥，请改用独占模式节点，或在下方手动保存节点私有配置。',
    };
  }
  if (secretGrantsCapable !== false) return null;
  const target = isNode ? '此节点' : '这台机器';
  return {
    unsupported: true,
    reason: 'not_capable',
    titleKey: isNode ? 'scopedSecrets.vaultNodeNotCapableTitle' : 'scopedSecrets.vaultMachineNotCapableTitle',
    bodyKey: isNode ? 'scopedSecrets.vaultNodeNotCapableBody' : 'scopedSecrets.vaultMachineNotCapableBody',
    title: `${target}当前未开启密钥库授权`,
    body: isNode
      ? '此节点未声明支持从 Hub 密钥库自动下发环境变量，请检查 agent-node 版本或运行方式（如是否连接共享服务），升级或切换后重启并刷新；仍可在下方手动输入并保存节点私有密钥。'
      : '这台机器未声明支持从 Hub 密钥库自动下发环境变量，请检查 agent-node 版本或运行方式，升级并重启后再点刷新启用；仍可在下方手动输入并保存密钥。',
  };
}

/**
 * #6262 — 筛选当前节点/机器上此前已存在的非 broker 存量授权记录，用于在能力受限页做纯只读展示。
 */
export function filterReadonlyTargetGrants<T extends ReadonlyTargetGrantLike>(
  grants: readonly T[],
  target: { nodeId?: string | null; daemonId?: string | null },
  brokerUsageScope = 'broker_deploy_vercel',
): T[] {
  const targetType: 'node' | 'daemon' | null = target.nodeId ? 'node' : target.daemonId ? 'daemon' : null;
  const targetId = target.nodeId || target.daemonId || null;
  if (!targetType || !targetId) return [];
  return grants
    .filter(
      g => g.target_type === targetType
        && g.target_id === targetId
        && g.status === 'active'
        && g.usage_scope !== brokerUsageScope,
    )
    .sort((a, b) => a.vault_key.localeCompare(b.vault_key));
}

/**
 * 决定「从密钥库选择授权」区域是否可见：只要表单可编辑且当前已绑定网络，
 * 无论目录处于加载中、拉取失败、403、空库、能力受限或已有密钥，都显式呈现状态，绝不静默消失。
 */
export function shouldShowVaultCatalogCard(state: {
  formEditable: boolean;
  networkId?: string | null;
  vaultCatalogState: VaultCatalogState;
  vaultRowsCount: number;
  hasCapabilityNotice: boolean;
}): boolean {
  if (!state.formEditable) return false;
  if (!state.networkId?.trim()) return false;
  return state.vaultRowsCount > 0
    || state.hasCapabilityNotice
    || state.vaultCatalogState.status !== 'idle';
}
