// #5675 PR-2 / PR-3 & #6178 PR 2 —— 节点密钥页表单解耦、8 秒超时降级、热生效四态映射、
// 密钥库目录防串网刷新、403/失败重试状态机与 secretGrantsCapable=false 提示单测及接线守卫。
import { readFileSync } from 'node:fs';
import {
  SECRET_LIST_SOFT_TIMEOUT_MS,
  classifyVaultCatalogResult,
  isVaultCatalogResponseFresh,
  secretForbiddenCopyKeys,
  secretFormEditable,
  secretListStatusText,
  secretSaveDisabled,
  secretWriteOutcome,
  shouldShowManualSecretForm,
  shouldShowVaultCatalogCard,
  vaultCatalogScopeKey,
  vaultGrantsCapabilityNotice,
} from './scoped-secrets-ui-model';
import { SECRET_SHADOWED_COPY } from './chat-secret-auto-apply';

let p = 0, t = 0;
const ck = (name: string, ok: boolean, extra?: unknown) => {
  t++;
  if (ok) { p++; console.log('✅', name); } else console.log('❌', name, extra === undefined ? '' : JSON.stringify(extra));
};

ck('名称列表软超时为 8000ms', SECRET_LIST_SOFT_TIMEOUT_MS === 8000);
ck('名称列表读取中 / 超时：表单仍可编辑、保存按钮不禁用',
  secretFormEditable({ writing: false, hardBlock: null }) && !secretSaveDisabled({ writing: false, hardBlock: null }));
ck('正在保存写入时：禁止重复编辑与点击保存',
  !secretFormEditable({ writing: true, hardBlock: null }) && secretSaveDisabled({ writing: true, hardBlock: null }));
ck('明确 unsupported / forbidden 时：禁用保存',
  secretSaveDisabled({ writing: false, hardBlock: 'unsupported' })
  && secretSaveDisabled({ writing: false, hardBlock: 'forbidden' })
  && !secretFormEditable({ writing: false, hardBlock: 'unsupported' }));
ck('读取中文案简洁为「读取中…」', secretListStatusText('loading') === '读取中…');
ck('8 秒超时文案符合规范', secretListStatusText('timed_out') === '节点正在忙，名称列表暂时读不到；仍可直接保存新密钥');
ck('ready / idle 无多余提示', secretListStatusText('ready') === '' && secretListStatusText('idle') === '');

const section = readFileSync(new URL('./ScopedSecretsSection.tsx', import.meta.url), 'utf8');
ck('ScopedSecretsSection 接入 SECRET_LIST_SOFT_TIMEOUT_MS 与独立 listState',
  section.includes('SECRET_LIST_SOFT_TIMEOUT_MS') && section.includes('secretListStatusText') && section.includes('secretSaveDisabled'));
ck('输入框和保存按钮不再绑定 listLoading / !snapshot 锁死',
  !section.includes('disabled={busy||!snapshot}') && section.includes('editable={formEditable}') && section.includes('disabled={saveDisabled}'));
ck('无 snapshot 时点保存会即时拉取 revision 再 put（不猜 0）',
  section.includes('resolveRevisionForWrite'));

// #5675 PR-3: activation 四态映射
const hotPut = secretWriteOutcome('hot_applied', 'put', true);
ck('hot_applied 不弹重启且用 running 色', hotPut.kind === 'hot_applied' && !hotPut.shouldOfferRestart && hotPut.tone === 'running' && hotPut.i18nKey === 'scopedSecrets.hotApplied');
const hotDel = secretWriteOutcome('hot_applied', 'delete', false);
ck('hot_applied 删除用 hotDeleted 文案且不弹重启', !hotDel.shouldOfferRestart && hotDel.i18nKey === 'scopedSecrets.hotDeleted');
const pendingPut = secretWriteOutcome('hot_pending_idle', 'put', true);
ck('hot_pending_idle 不弹重启且提示空闲后热生效', pendingPut.kind === 'hot_pending_idle' && !pendingPut.shouldOfferRestart && pendingPut.tone === 'blocked' && pendingPut.i18nKey === 'scopedSecrets.hotPendingIdle');
const shadowed = secretWriteOutcome('shadowed', 'put', true);
ck('shadowed 不弹重启、用 blocked 色且直出精确规范文案',
  shadowed.kind === 'shadowed' && !shadowed.shouldOfferRestart && shadowed.tone === 'blocked'
  && shadowed.text === SECRET_SHADOWED_COPY
  && shadowed.text === '这个 Key 被节点启动环境里的同名设置覆盖了，在这里改不会生效；请到节点配置里删掉那一项');
const nextStart = secretWriteOutcome('next_start', 'put', false);
ck('next_start 保持原重启闭环与文案', nextStart.kind === 'next_start' && nextStart.shouldOfferRestart && nextStart.i18nKey === 'scopedSecrets.saved');
const legacy = secretWriteOutcome(undefined, 'delete', true);
ck('旧节点缺省 activation 退回 next_start 重启闭环', legacy.kind === 'next_start' && legacy.shouldOfferRestart && legacy.i18nKey === 'scopedSecrets.nodeDeleted');

// #5675 PR-3 源码接线守卫
ck('ScopedSecretsSection 接入 secretsHotCapable、secretWriteOutcome 与 node_secret reload',
  section.includes('secretsHotCapable') && section.includes('secretWriteOutcome') && section.includes("action: 'reload'"));
const detail = readFileSync(new URL('./NodeDetailScreen.tsx', import.meta.url), 'utf8');
ck('NodeDetailScreen 把 secrets_hot_capable 透传给 ScopedSecretsSection',
  detail.includes('secretsHotCapable={s.secrets_hot_capable === true}'));
const chatCard = readFileSync(new URL('./ChatSecretCard.tsx', import.meta.url), 'utf8');
ck('ChatSecretCard 透传 activation 到 runChatSecretAutoApply 且处理 shadowed 配色',
  chatCard.includes('activation,') && chatCard.includes("applyState === 'shadowed'") && chatCard.includes("action: 'reload'"));

// ── #6178 PR 2: 密钥库目录防串网作用域、序列号保鲜、403/失败分类、能力提示与接线守卫 ──
{
  const scopeNoNet = vaultCatalogScopeKey({ serverUrl: 'https://hub.example', token: 'tok_a', networkId: undefined });
  const scopeNetA = vaultCatalogScopeKey({ serverUrl: 'https://hub.example', token: 'tok_a', networkId: 'net_a' });
  const scopeNetB = vaultCatalogScopeKey({ serverUrl: 'https://hub.example', token: 'tok_a', networkId: 'net_b' });
  const scopeTokB = vaultCatalogScopeKey({ serverUrl: 'https://hub.example', token: 'tok_b', networkId: 'net_a' });
  ck('vaultCatalogScopeKey 随 networkId 晚到、切网、换账号严格变化',
    scopeNoNet !== scopeNetA && scopeNetA !== scopeNetB && scopeNetA !== scopeTokB);

  ck('isVaultCatalogResponseFresh 拦截跨网迟到回包与旧序列号覆盖',
    isVaultCatalogResponseFresh(scopeNetA, scopeNetA, 2, 2)
    && !isVaultCatalogResponseFresh(scopeNetA, scopeNetB, 2, 2)
    && !isVaultCatalogResponseFresh(scopeNetA, scopeNetA, 1, 2)
    && !isVaultCatalogResponseFresh('', scopeNetA, 1, 1));

  const ready3 = classifyVaultCatalogResult({ ok: true, keys: [{ key: 'A' }, { key: 'B' }, { key: 'C' }] }, 3);
  const ready0 = classifyVaultCatalogResult({ ok: true, keys: [] }, 0);
  const forbidden = classifyVaultCatalogResult({ ok: false, forbidden: true, error: '没有权限查看这个网络的密钥' }, 0);
  const unsupported = classifyVaultCatalogResult({ ok: false, unsupported: true, error: '当前 Hub 版本还没有密钥目录接口，请先升级 Hub' }, 0);
  const errTimeout = classifyVaultCatalogResult({ ok: false, error: '连接超时' }, 0);
  const errNull = classifyVaultCatalogResult(null, 0);
  ck('classifyVaultCatalogResult 严格区分 ready / 403 forbidden / unsupported / 可重试 error',
    ready3.status === 'ready' && ready3.count === 3
    && ready0.status === 'ready' && ready0.count === 0
    && forbidden.status === 'forbidden' && forbidden.message.includes('权限')
    && unsupported.status === 'unsupported' && unsupported.message.includes('升级 Hub')
    && errTimeout.status === 'error' && errTimeout.message.includes('连接超时') && errTimeout.message.includes('重试')
    && errNull.status === 'error' && errNull.message.includes('重试'),
    { ready3, ready0, forbidden, unsupported, errTimeout, errNull });

  const nodeCapFalse = vaultGrantsCapabilityNotice(false, true);
  const machineCapFalse = vaultGrantsCapabilityNotice(false, false);
  const capTrue = vaultGrantsCapabilityNotice(true, true);
  const capUndef = vaultGrantsCapabilityNotice(undefined, true);
  ck('vaultGrantsCapabilityNotice 仅在 secretGrantsCapable === false 时输出人话提示且不含 Daemon 或裸路径',
    Boolean(nodeCapFalse?.unsupported)
    && nodeCapFalse!.title.includes('此节点')
    && nodeCapFalse!.body.includes('agent-node')
    && !/Daemon|\/api\/|演示/i.test(`${nodeCapFalse!.title} ${nodeCapFalse!.body}`)
    && Boolean(machineCapFalse?.unsupported)
    && machineCapFalse!.title.includes('这台机器')
    && !/Daemon|\/api\/|演示/i.test(`${machineCapFalse!.title} ${machineCapFalse!.body}`)
    && capTrue === null
    && capUndef === null,
    { nodeCapFalse, machineCapFalse, capTrue, capUndef });

  ck('shouldShowVaultCatalogCard 失败/403/加载中/空库/能力受限均显式展示，绝不因 vaultRows=0 静默隐藏',
    shouldShowVaultCatalogCard({ formEditable: true, networkId: 'net_a', vaultCatalogState: errTimeout, vaultRowsCount: 0, hasCapabilityNotice: false })
    && shouldShowVaultCatalogCard({ formEditable: true, networkId: 'net_a', vaultCatalogState: forbidden, vaultRowsCount: 0, hasCapabilityNotice: false })
    && shouldShowVaultCatalogCard({ formEditable: true, networkId: 'net_a', vaultCatalogState: { status: 'loading' }, vaultRowsCount: 0, hasCapabilityNotice: false })
    && shouldShowVaultCatalogCard({ formEditable: true, networkId: 'net_a', vaultCatalogState: ready0, vaultRowsCount: 0, hasCapabilityNotice: false })
    && shouldShowVaultCatalogCard({ formEditable: true, networkId: 'net_a', vaultCatalogState: { status: 'idle' }, vaultRowsCount: 0, hasCapabilityNotice: true })
    && !shouldShowVaultCatalogCard({ formEditable: false, networkId: 'net_a', vaultCatalogState: errTimeout, vaultRowsCount: 0, hasCapabilityNotice: true })
    && !shouldShowVaultCatalogCard({ formEditable: true, networkId: '', vaultCatalogState: errTimeout, vaultRowsCount: 0, hasCapabilityNotice: true }));

  // ScopedSecretsSection #6178 PR 2 源码接线守卫
  ck('ScopedSecretsSection 随 vaultScope 变化自动重拉密钥库并带序列号/作用域防串网保护',
    section.includes('vaultCatalogScopeKey(cfg)')
    && section.includes('isVaultCatalogResponseFresh(')
    && section.includes('vaultCatalogSeqRef')
    && /useEffect\(\(\)\s*=>\s*\{[\s\S]*refreshVaultCatalog\(\)[\s\S]*\},\s*\[vaultScope,\s*refreshVaultCatalog\]\)/.test(section));
  ck('ScopedSecretsSection 点击刷新按钮同步刷新节点密钥列表与 Hub 密钥库',
    section.includes('handleRefreshAll')
    && /const handleRefreshAll[\s\S]*void loadList\(\)[\s\S]*refreshVaultCatalog\(\)/.test(section)
    && section.includes('testID="scoped-secret-refresh"') && section.includes('press={handleRefreshAll}'));
  ck('ScopedSecretsSection 显式渲染 403/失败重试/能力受限区块，不再用 vaultRows.length > 0 静默隐藏',
    !section.includes('{vaultRows.length > 0 && formEditable ? (')
    && section.includes('scoped-secret-vault-error')
    && section.includes('scoped-secret-vault-forbidden')
    && section.includes('scoped-secret-vault-catalog-retry')
    && section.includes('scoped-secret-vault-capability-notice'));
}

// ── #7044: 无权限提示升级为顶部醒目卡片 + 区分节点/机器文案 + 隐藏不可用手动写入表单 ──
{
  const nodeCopy = secretForbiddenCopyKeys(true);
  const machineCopy = secretForbiddenCopyKeys(false);
  ck('#7044 secretForbiddenCopyKeys 区分节点与机器文案 key',
    nodeCopy.titleKey === 'scopedSecrets.forbiddenTitle'
    && nodeCopy.bodyKey === 'scopedSecrets.forbiddenNode'
    && machineCopy.titleKey === 'scopedSecrets.forbiddenTitle'
    && machineCopy.bodyKey === 'scopedSecrets.forbiddenMachine',
    { nodeCopy, machineCopy });

  ck('#7044 shouldShowManualSecretForm 在 forbidden 时隐藏表单，其余态保留',
    shouldShowManualSecretForm('forbidden') === false
    && shouldShowManualSecretForm(null) === true
    && shouldShowManualSecretForm('unsupported') === true);

  const i18nSrc = readFileSync(new URL('./i18n-scoped-secrets.ts', import.meta.url), 'utf8');
  ck('#7044 i18n 定义中英文 forbiddenTitle / forbiddenNode / forbiddenMachine 且包含节点主人与部门管理员说明',
    i18nSrc.includes("'scopedSecrets.forbiddenTitle'")
    && i18nSrc.includes('暂无密钥管理权限')
    && i18nSrc.includes("'scopedSecrets.forbiddenNode'")
    && i18nSrc.includes('节点主人')
    && i18nSrc.includes('部门节点编辑管理员')
    && i18nSrc.includes("'scopedSecrets.forbiddenMachine'")
    && i18nSrc.includes('机器默认密钥仅限网络 owner / admin 管理'));

  const bannerIdx = section.indexOf('testID="scoped-secret-forbidden-banner"');
  const manualIdx = section.indexOf('testID="scoped-secret-manual"');
  ck('#7044 ScopedSecretsSection 顶部渲染醒目无权限卡片（含 lock-closed-outline 与 scoped-secret-notice）且位于表单之前',
    bannerIdx > 0
    && manualIdx > bannerIdx
    && section.includes("mixHex(colors.card, colors.blocked, 0.10)")
    && section.includes("mixHex(colors.border, colors.blocked, 0.45)")
    && section.includes('name="lock-closed-outline"')
    && section.includes('testID="scoped-secret-forbidden-title"')
    && section.includes('shouldShowManualSecretForm(hardBlock)')
    && section.includes("notice && hardBlock !== 'forbidden'"));
}

console.log(`scoped-secrets-ui-model: ${p}/${t} passed`);
process.exit(p === t ? 0 : 1);
