// #6262 — Node Secrets Tab capability pre-gating tests:
// 1. Three capability states (shared OpenCode V2 external_secret_server, legacy secret_grants_capable=false, normal/old-Hub supported)
// 2. Bilingual zh/en i18n coverage without Daemon jargon or raw paths
// 3. Read-only existing grants filtering (excludes broker_deploy_vercel, revoked, and other targets)
// 4. Permanent grant_target_unsupported never enters retryable batch cells (no dead-end retry button)
// 5. Static wiring guards on ScopedSecretsSection.tsx, NodeDetailScreen.tsx, and DaemonManagementScreen.tsx
import { readFileSync } from 'node:fs';
import {
  canUseVaultGrantPicker,
  filterReadonlyTargetGrants,
  shouldShowVaultCatalogCard,
  vaultGrantsCapabilityNotice,
  type ReadonlyTargetGrantLike,
} from './scoped-secrets-ui-model';
import { batchCellOutcomeLabel, extractRetryableBatchCells } from './secret-group-batch';
import { setLanguagePreference, t as translate } from './i18n';
import './i18n-scoped-secrets';

let p = 0;
let t = 0;
const ck = (name: string, ok: boolean, extra?: unknown) => {
  t++;
  if (ok) {
    p++;
    console.log('✅', name);
  } else {
    console.log('❌', name, extra === undefined ? '' : JSON.stringify(extra));
  }
};

// ── 1. Capability pre-gating across all node states ────────────────────────────────────────────
{
  // State A: Shared OpenCode V2 / external secret server (fail-closed regardless of secretGrantsCapable)
  ck('shared OpenCode V2 (externalSecretServer=true) blocks interactive vault picker regardless of secretGrantsCapable',
    !canUseVaultGrantPicker({ externalSecretServer: true, secretGrantsCapable: false })
    && !canUseVaultGrantPicker({ externalSecretServer: true, secretGrantsCapable: undefined })
    && !canUseVaultGrantPicker({ externalSecretServer: true, secretGrantsCapable: true }));

  const sharedNotice = vaultGrantsCapabilityNotice(false, true, true);
  const sharedNoticeEvenIfCapTrue = vaultGrantsCapabilityNotice(true, true, true);
  ck('shared OpenCode V2 emits external_secret_server notice with Global Provider / isolated-node guidance and zero Daemon jargon',
    sharedNotice !== null
    && sharedNotice.unsupported === true
    && sharedNotice.reason === 'external_secret_server'
    && sharedNotice.titleKey === 'scopedSecrets.vaultSharedUnsupportedTitle'
    && sharedNotice.bodyKey === 'scopedSecrets.vaultSharedUnsupportedBody'
    && sharedNotice.body.includes('全局 Provider')
    && sharedNotice.body.includes('独占')
    && !/Daemon|\/api\//i.test(`${sharedNotice.title} ${sharedNotice.body}`)
    && sharedNoticeEvenIfCapTrue?.reason === 'external_secret_server',
    sharedNotice);

  // State B: Legacy / incapable node (secretGrantsCapable=false, non-shared)
  ck('legacy node (secretGrantsCapable=false, non-shared) blocks interactive vault picker',
    !canUseVaultGrantPicker({ externalSecretServer: false, secretGrantsCapable: false })
    && !canUseVaultGrantPicker({ secretGrantsCapable: false }));

  const legacyNode = vaultGrantsCapabilityNotice(false, true, false);
  const legacyMachine = vaultGrantsCapabilityNotice(false, false, false);
  ck('legacy node/machine emits not_capable notice guiding agent-node upgrade without Daemon jargon',
    legacyNode !== null
    && legacyNode.reason === 'not_capable'
    && legacyNode.titleKey === 'scopedSecrets.vaultNodeNotCapableTitle'
    && legacyNode.bodyKey === 'scopedSecrets.vaultNodeNotCapableBody'
    && legacyNode.title.includes('未开启密钥库授权')
    && legacyNode.body.includes('agent-node')
    && !/Daemon|\/api\//i.test(`${legacyNode.title} ${legacyNode.body}`)
    && legacyMachine !== null
    && legacyMachine.reason === 'not_capable'
    && legacyMachine.titleKey === 'scopedSecrets.vaultMachineNotCapableTitle'
    && legacyMachine.bodyKey === 'scopedSecrets.vaultMachineNotCapableBody'
    && legacyMachine.title.includes('这台机器')
    && !/Daemon|\/api\//i.test(`${legacyMachine.title} ${legacyMachine.body}`),
    { legacyNode, legacyMachine });

  // State C: Normal supported node & backward-compatible legacy Hub (undefined)
  ck('normal capable node and legacy Hub (undefined) keep vault picker enabled with null notice',
    canUseVaultGrantPicker({ secretGrantsCapable: true, externalSecretServer: false })
    && canUseVaultGrantPicker({ secretGrantsCapable: true })
    && canUseVaultGrantPicker({ secretGrantsCapable: undefined, externalSecretServer: false })
    && canUseVaultGrantPicker({})
    && vaultGrantsCapabilityNotice(true, true, false) === null
    && vaultGrantsCapabilityNotice(undefined, true, false) === null
    && vaultGrantsCapabilityNotice(undefined, false, undefined) === null);

  // Capability-gated card still renders when formEditable + networkId are present even with 0 fetched vault rows
  ck('capability-gated card remains visible when vault catalog fetch is skipped (vaultRows=0, status=idle)',
    shouldShowVaultCatalogCard({
      formEditable: true,
      networkId: 'net_1',
      vaultCatalogState: { status: 'idle' },
      vaultRowsCount: 0,
      hasCapabilityNotice: true,
    }));
}

// ── 2. Bilingual zh / en i18n coverage ─────────────────────────────────────────────────────────
{
  const keys = [
    'scopedSecrets.vaultSharedUnsupportedTitle',
    'scopedSecrets.vaultSharedUnsupportedBody',
    'scopedSecrets.vaultNodeNotCapableTitle',
    'scopedSecrets.vaultNodeNotCapableBody',
    'scopedSecrets.vaultMachineNotCapableTitle',
    'scopedSecrets.vaultMachineNotCapableBody',
    'scopedSecrets.vaultReadonlyGrantsTitle',
    'scopedSecrets.vaultReadonlyGrantsHint',
  ];
  const pairs = keys.map(k => {
    setLanguagePreference('zh');
    const zh = translate(k);
    setLanguagePreference('en');
    const en = translate(k);
    return { k, zh, en };
  });
  setLanguagePreference('system');
  const allValid = pairs.every(
    x => x.zh.length > 0 && x.en.length > 0 && x.zh !== x.k && x.en !== x.k && x.zh !== x.en
      && !/\bdaemon\b/i.test(x.zh) && !/\bdaemon\b/i.test(x.en),
  );
  ck('all #6262 i18n keys provide distinct zh/en copy and zero Daemon jargon', allValid, pairs);
}

// ── 3. Read-only existing grants filter ────────────────────────────────────────────────────────
{
  const grants: ReadonlyTargetGrantLike[] = [
    { grant_id: 'g_b', vault_key: 'FEISHU_APP_SECRET', target_type: 'node', target_id: 'n_shared', usage_scope: 'runtime_env', status: 'active', sync_state: 'unsupported' },
    { grant_id: 'g_a', vault_key: 'FEISHU_APP_ID', target_type: 'node', target_id: 'n_shared', target_env_name: 'FEISHU_ID', usage_scope: 'runtime_env', status: 'active', sync_state: 'unsupported' },
    { grant_id: 'g_broker', vault_key: 'VERCEL_TOKEN', target_type: 'node', target_id: 'n_shared', usage_scope: 'broker_deploy_vercel', status: 'active', sync_state: 'broker_ready' },
    { grant_id: 'g_revoked', vault_key: 'OLD_KEY', target_type: 'node', target_id: 'n_shared', usage_scope: 'runtime_env', status: 'revoked', sync_state: 'revoked' },
    { grant_id: 'g_other', vault_key: 'OTHER_NODE_KEY', target_type: 'node', target_id: 'n_other', usage_scope: 'runtime_env', status: 'active', sync_state: 'synced' },
    { grant_id: 'g_daemon', vault_key: 'MACHINE_KEY', target_type: 'daemon', target_id: 'd_1', usage_scope: 'runtime_env', status: 'active', sync_state: 'synced' },
  ];
  const nodeReadonly = filterReadonlyTargetGrants(grants, { nodeId: 'n_shared', daemonId: 'd_1' });
  const daemonReadonly = filterReadonlyTargetGrants(grants, { nodeId: null, daemonId: 'd_1' });
  const noneReadonly = filterReadonlyTargetGrants(grants, { nodeId: null, daemonId: null });
  ck('filterReadonlyTargetGrants returns only active non-broker grants for current target sorted by key',
    nodeReadonly.map(g => g.vault_key).join(',') === 'FEISHU_APP_ID,FEISHU_APP_SECRET'
    && daemonReadonly.map(g => g.vault_key).join(',') === 'MACHINE_KEY'
    && noneReadonly.length === 0,
    { nodeReadonly, daemonReadonly, noneReadonly });
}

// ── 4. extractRetryableBatchCells excludes permanent grant_target_unsupported ───────────────────
{
  const unsupportedOnly = extractRetryableBatchCells([
    {
      vault_key: 'FEISHU_APP_ID',
      target_type: 'node',
      target_id: 'n_shared',
      ok: false,
      created: false,
      unchanged: false,
      error: 'grant_target_unsupported',
      reason: 'external_secret_server_unsupported',
    },
    {
      vault_key: 'FEISHU_APP_SECRET',
      target_type: 'node',
      target_id: 'n_shared',
      ok: false,
      created: false,
      unchanged: false,
      error: 'grant_target_unsupported',
      reason: 'secret_grants_not_capable',
    },
  ]);
  const mixed = extractRetryableBatchCells([
    {
      vault_key: 'FEISHU_APP_ID',
      target_type: 'node',
      target_id: 'n_shared',
      ok: false,
      created: false,
      unchanged: false,
      error: 'grant_target_unsupported',
      reason: 'external_secret_server_unsupported',
    },
    {
      vault_key: 'FEISHU_APP_SECRET',
      target_type: 'node',
      target_id: 'n_ok',
      ok: false,
      created: false,
      unchanged: false,
      error: 'batch_failed',
    },
  ]);
  ck('extractRetryableBatchCells never offers dead-end retry for grant_target_unsupported while preserving transient retries',
    unsupportedOnly.count === 0
    && unsupportedOnly.vaultKeys.length === 0
    && mixed.count === 1
    && mixed.vaultKeys.join(',') === 'FEISHU_APP_SECRET'
    && mixed.targets.length === 1
    && mixed.targets[0].target_id === 'n_ok',
    { unsupportedOnly, mixed });

  // #5867 / comment #88306: deterministic permanent errors never show dead-end retry;
  // missing capability wording clearly cites both node version and runtime mode, while known shared services stay explicit.
  const deterministicPermanentErrors = [
    'grant_target_unsupported',
    'vault_key_missing',
    'target_node_not_found',
    'broker_scope_node_only',
    'broker_key_not_allowed',
    'broker_scope_requires_memory_only',
    'invalid_usage_scope',
    'grant_key_not_deliverable',
    'secret_admin_required',
    'user_token_required',
    'invalid_secret_input',
    'invalid_secret_key',
  ];
  const permanentOnly = extractRetryableBatchCells(
    deterministicPermanentErrors.map((err, i) => ({
      vault_key: `K_${i}`,
      target_type: 'node' as const,
      target_id: `n_${i}`,
      ok: false,
      created: false,
      unchanged: false,
      error: err,
    })),
  );
  const labelMissingCap = batchCellOutcomeLabel({
    vault_key: 'VERCEL_TOKEN', target_type: 'node', target_id: 'n_old', ok: false, created: false, unchanged: false,
    error: 'grant_target_unsupported', reason: 'secret_grants_not_capable',
  });
  const labelNoReason = batchCellOutcomeLabel({
    vault_key: 'VERCEL_TOKEN', target_type: 'node', target_id: 'n_old', ok: false, created: false, unchanged: false,
    error: 'grant_target_unsupported',
  });
  const labelShared = batchCellOutcomeLabel({
    vault_key: 'VERCEL_TOKEN', target_type: 'node', target_id: 'n_shared', ok: false, created: false, unchanged: false,
    error: 'grant_target_unsupported', reason: 'external_secret_server_unsupported',
  });
  const labelBorrowedV1 = batchCellOutcomeLabel({
    vault_key: 'VERCEL_TOKEN', target_type: 'node', target_id: 'n_v1', ok: false, created: false, unchanged: false,
    error: 'grant_target_unsupported', reason: 'borrowed_v1_unsupported',
  });
  const labelExtCodex = batchCellOutcomeLabel({
    vault_key: 'VERCEL_TOKEN', target_type: 'node', target_id: 'n_cx', ok: false, created: false, unchanged: false,
    error: 'grant_target_unsupported', reason: 'external_codex_unsupported',
  });
  ck('#5867/#88306 excludes all deterministic non-retryable batch errors and distinguishes missing capability vs shared/external service',
    permanentOnly.count === 0
    && labelMissingCap === '失败：节点未声明支持自动下发，请检查节点版本或运行方式'
    && labelNoReason === '失败：节点未声明支持自动下发，请检查节点版本或运行方式'
    && labelShared.includes('外部或共享服务')
    && labelBorrowedV1.includes('OpenCode V1')
    && labelExtCodex.includes('外置 Codex'),
    { permanentOnlyCount: permanentOnly.count, labelMissingCap, labelNoReason, labelShared, labelBorrowedV1, labelExtCodex });
}

// ── 5. Static wiring guards on ScopedSecretsSection, NodeDetailScreen, DaemonManagementScreen ──
{
  const scoped = readFileSync(new URL('./ScopedSecretsSection.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  const detail = readFileSync(new URL('./NodeDetailScreen.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  const daemon = readFileSync(new URL('./DaemonManagementScreen.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');

  ck('NodeDetailScreen & DaemonManagementScreen forward externalSecretServer (top-level + config_snapshot) to ScopedSecretsSection',
    detail.includes('externalSecretServer={node?.external_secret_server === true || node?.config_snapshot?.external_secret_server === true}')
    && daemon.includes('externalSecretServer={daemon?.external_secret_server === true || daemon?.config_snapshot?.external_secret_server === true}'));

  ck('ScopedSecretsSection pre-gates vault picker, write handlers, catalog fetch, and renders localized notice + read-only grants',
    scoped.includes('const vaultPickerAllowed = canUseVaultGrantPicker({ secretGrantsCapable, externalSecretServer });')
    && scoped.includes('if (!vaultPickerAllowed) {')
    && scoped.includes('if (!vaultPickerAllowed || !currentVaultTarget || vaultBatchBusy || writing) return;')
    && scoped.includes('if (!vaultPickerAllowed || !currentVaultTarget || vaultBatchBusy || activeVaultSession?.hasUncertain) return;')
    && scoped.includes('vaultGrantsCapabilityNotice(secretGrantsCapable, Boolean(nodeId), externalSecretServer)')
    && scoped.includes('{t(capabilityNotice.titleKey)}')
    && scoped.includes('{t(capabilityNotice.bodyKey)}')
    && scoped.includes('testID="scoped-secret-vault-readonly-grants"')
    && scoped.includes(') : vaultRows.length === 0 ? ('));
}

console.log(`\nnode-secrets-capability-gate-6262: ${p}/${t} passed`);
process.exit(p === t ? 0 : 1);
