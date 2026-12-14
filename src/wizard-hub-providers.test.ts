// #6105 (parent #6097) — Unit & integration tests for Create Node Wizard verified Global Provider
// quick picker (runtime visibility, sorting, compatibility, Codex hub_bind -> buildCreateNodeSpec,
// post-create apply_hub_provider for OpenCode V2 & claude-agent-sdk, legacy Hub degradation & wiring).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HubConfig } from './api';
import { buildCreateNodeSpec } from './create-node-request';
import type { ProviderSnapshot } from './daemon-provider-management';
import {
  applyWizardHubProviderToCreatedNode,
  defaultWizardModelForProvider,
  ensureCodexWizardHubProviderBinding,
  findBoundCodexHubProviderReference,
  parseWizardHubProviders,
  rankWizardHubProviders,
  shouldShowWizardHubProviders,
  wizardHubProviderApplyMode,
  type WizardHubProviderItem,
} from './wizard-hub-providers';
import { opencodeCreateError } from './opencode-create-options';
import { setLanguagePreference, t } from './i18n';
import './i18n-provider';

let passed = 0;
let total = 0;
const ck = (name: string, ok: boolean, detail = '') => {
  total += 1;
  assert.ok(ok, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
  console.log(`PASS: ${name}`);
};

const baseRow = (patch: Record<string, unknown> = {}) => ({
  id: 'openai',
  label: 'OpenAI',
  enabled: true,
  protocol: 'openai-responses',
  baseUrl: 'https://api.openai.com/v1',
  models: ['gpt-5.4', 'gpt-4.1'],
  revision: 2,
  updated_at: 1700000000000,
  source: 'hub',
  credential_present: true,
  verification: 'verified',
  verification_latency_ms: 180,
  compatible_runtimes: ['codex-tui'],
  ...patch,
});

const HUB_CFG: HubConfig = {
  serverUrl: 'https://hub.example.test',
  token: 'tok-test',
  networkId: 'net-a',
};

const BOUND_DAEMON_PROVIDER_ID = 'hub_0123456789abcdef01234567';
const TEST_DPS_REQUEST_ID = 'dps_11111111-2222-3333-4444-555555555555';

function makeDaemonSnapshot(revision: number, providers: ProviderSnapshot['providers']): ProviderSnapshot {
  return {
    network_id: 'net-a',
    daemon_node_id: 'daemon-1',
    revision,
    source: 'daemon',
    providers,
  };
}

// ── 1. Backward-compatible parser (new Hub + legacy Hub without verification field) ──
{
  const parsed = parseWizardHubProviders(
    {
      ok: true,
      network_id: 'net-a',
      source: 'hub',
      providers: [
        baseRow({ id: 'openai', verification: 'verified', verification_latency_ms: 145 }),
        baseRow({ id: 'legacy-ds', label: 'Legacy DeepSeek', protocol: 'openai-chat-completions', models: ['deepseek-chat'], verification: undefined, verification_latency_ms: undefined, compatible_runtimes: [] }),
        baseRow({ id: 'broken', label: 'Broken', verification: 'failed', verification_message: 'HTTP 401' }),
      ],
    },
    'net-a',
  );
  ck(
    'parseWizardHubProviders parses verified, legacy-missing-verification, and failed providers cleanly',
    parsed !== null
      && parsed.length === 3
      && parsed[0]?.verification === 'verified' && parsed[0]?.verification_latency_ms === 145 && parsed[0]?.hasVerificationField === true
      && parsed[1]?.verification === 'not_checked' && parsed[1]?.hasVerificationField === false
      && parsed[2]?.verification === 'failed' && parsed[2]?.verification_message === 'HTTP 401',
    JSON.stringify(parsed),
  );
  ck(
    'parseWizardHubProviders rejects foreign network_id',
    parseWizardHubProviders({ ok: true, network_id: 'net-other', providers: [baseRow()] }, 'net-a') === null,
  );
}

// ── 2. Ranking & runtime compatibility matrix (codex-app-server / OpenCode V2 / claude-agent-sdk) ──
{
  const items: WizardHubProviderItem[] = [
    {
      id: 'openai-failed', label: 'A Failed OpenAI', enabled: true, protocol: 'openai-responses',
      baseUrl: 'https://api.openai.com/v1', models: ['gpt-4.1'], revision: 1, credential_present: true,
      verification: 'failed', verification_latency_ms: null, verification_message: '401', compatible_runtimes: ['codex-tui'], hasVerificationField: true,
    },
    {
      id: 'openai-untested', label: 'B Untested OpenAI', enabled: true, protocol: 'openai-responses',
      baseUrl: 'https://api.openai.com/v1', models: ['gpt-4.1-mini'], revision: 1, credential_present: true,
      verification: 'not_checked', verification_latency_ms: null, verification_message: null, compatible_runtimes: ['codex-tui'], hasVerificationField: false,
    },
    {
      id: 'openai-verified', label: 'Z Verified OpenAI', enabled: true, protocol: 'openai-responses',
      baseUrl: 'https://api.openai.com/v1', models: ['gpt-5.4'], revision: 2, credential_present: true,
      verification: 'verified', verification_latency_ms: 120, verification_message: null, compatible_runtimes: ['codex-tui'], hasVerificationField: true,
    },
    {
      id: 'anthropic-verified', label: 'Anthropic Verified', enabled: true, protocol: 'anthropic-messages',
      baseUrl: 'https://api.anthropic.com', models: ['claude-sonnet-4-5'], revision: 2, credential_present: true,
      verification: 'verified', verification_latency_ms: 210, verification_message: null, compatible_runtimes: [], hasVerificationField: true,
    },
    {
      id: 'openrouter-verified', label: 'OpenRouter Verified', enabled: true, protocol: 'openai-chat-completions',
      baseUrl: 'https://openrouter.ai/api/v1', models: ['anthropic/claude-sonnet-4-5'], revision: 1, credential_present: true,
      verification: 'verified', verification_latency_ms: 230, verification_message: null, compatible_runtimes: [], hasVerificationField: true,
    },
    {
      id: 'disabled-openai', label: 'Disabled OpenAI', enabled: false, protocol: 'openai-responses',
      baseUrl: 'https://api.openai.com/v1', models: ['gpt-4.1'], revision: 1, credential_present: true,
      verification: 'verified', verification_latency_ms: 100, verification_message: null, compatible_runtimes: ['codex-tui'], hasVerificationField: true,
    },
  ];

  // Codex (codex-app-server): only enabled+credential openai-responses with plain model are compatible, verified pinned first!
  const codex = rankWizardHubProviders(items, 'codex-app-server', 'v1');
  ck(
    'Codex pins compatible+verified first, then untested, then failed, then incompatible protocols/disabled',
    codex[0]?.id === 'openai-verified' && codex[0]?.compatible === true
      && codex[1]?.id === 'openai-untested' && codex[1]?.compatible === true
      && codex[2]?.id === 'openai-failed' && codex[2]?.compatible === true
      && codex.find(x => x.id === 'anthropic-verified')?.compatible === false
      && codex.find(x => x.id === 'anthropic-verified')?.compatibilityReason === 'protocol_mismatch'
      && codex.find(x => x.id === 'disabled-openai')?.compatible === false
      && codex.find(x => x.id === 'disabled-openai')?.compatibilityReason === 'disabled',
    JSON.stringify(codex.map(x => [x.id, x.compatible, x.compatibilityReason, x.verification])),
  );

  // OpenCode V2: ALL 3 enabled+credential protocols are compatible, verified pinned first!
  const ocV2 = rankWizardHubProviders(items, 'opencode-cli', 'v2');
  const ocCompatibleIds = ocV2.filter(x => x.compatible).map(x => x.id);
  ck(
    'OpenCode V2 accepts all 3 protocols and ranks all 3 verified providers ahead of untested/failed',
    ocCompatibleIds.length === 5
      && ocV2.slice(0, 3).every(x => x.compatible && x.verification === 'verified')
      && ocV2[3]?.id === 'openai-untested'
      && ocV2[4]?.id === 'openai-failed'
      && ocV2[5]?.id === 'disabled-openai' && ocV2[5]?.compatible === false,
    JSON.stringify(ocV2.map(x => [x.id, x.compatible, x.verification])),
  );

  // Claude main runtime (claude-agent-sdk): only enabled+credential anthropic-messages is compatible
  const claude = rankWizardHubProviders(items, 'claude-agent-sdk', 'v1');
  ck(
    'claude-agent-sdk marks anthropic-messages compatible & verified first, openai-* protocol_mismatch',
    claude[0]?.id === 'anthropic-verified' && claude[0]?.compatible === true
      && claude.find(x => x.id === 'openai-verified')?.compatible === false
      && claude.find(x => x.id === 'openai-verified')?.compatibilityReason === 'protocol_mismatch',
  );

  // TUI co-presence claude-code-cli is NOT managed by Hub Providers
  const claudeTui = rankWizardHubProviders(items, 'claude-code-cli', 'v1');
  ck(
    'claude-code-cli marks providers runtime_unmanaged (never exposed as compatible)',
    claudeTui.filter(x => x.enabled && x.credential_present).every(x => !x.compatible && x.compatibilityReason === 'runtime_unmanaged'),
  );

  // Exact visibility & apply-mode matrix
  ck(
    'shouldShowWizardHubProviders & wizardHubProviderApplyMode expose only backed runtimes (codex-app-server, opencode-cli v2, claude-agent-sdk)',
    shouldShowWizardHubProviders('codex-app-server', 'v1') === true
      && wizardHubProviderApplyMode('codex-app-server', 'v1') === 'codex_daemon_bind'
      && shouldShowWizardHubProviders('opencode-cli', 'v2') === true
      && wizardHubProviderApplyMode('opencode-cli', 'v2') === 'post_create_apply_hub_provider'
      && shouldShowWizardHubProviders('claude-agent-sdk', 'v1') === true
      && wizardHubProviderApplyMode('claude-agent-sdk', 'v1') === 'post_create_apply_hub_provider'
      && shouldShowWizardHubProviders('claude-code-cli', 'v1') === false
      && shouldShowWizardHubProviders('codex-sdk', 'v1') === false
      && shouldShowWizardHubProviders('opencode-cli', 'v1') === false
      && shouldShowWizardHubProviders('grok-build-acp', 'v1') === false,
  );
}

// ── 3. Default model projection satisfies OpenCode V2 & Codex validators ──
{
  const deepseekModel = defaultWizardModelForProvider({ id: 'deepseek', models: ['deepseek-chat', 'deepseek-reasoner'] }, 'opencode-cli', 'v2');
  const openrouterModel = defaultWizardModelForProvider({ id: 'openrouter', models: ['anthropic/claude-sonnet-4-5'] }, 'opencode-cli', 'v2');
  const codexModel = defaultWizardModelForProvider({ id: 'openai', models: ['org/not-plain', 'gpt-5.4'] }, 'codex-app-server', 'v1');
  const claudeModel = defaultWizardModelForProvider({ id: 'anthropic', models: ['claude-sonnet-4-5'] }, 'claude-agent-sdk', 'v1');
  ck(
    'defaultWizardModelForProvider produces valid provider/model for OpenCode V2 and plain model ID for Codex/Claude',
    deepseekModel === 'deepseek/deepseek-chat'
      && opencodeCreateError({ runtimeId: 'opencode-cli', opencodeGeneration: 'v2', opencodeUnsafeTools: true, model: deepseekModel }) === null
      && openrouterModel === 'anthropic/claude-sonnet-4-5'
      && opencodeCreateError({ runtimeId: 'opencode-cli', opencodeGeneration: 'v2', opencodeUnsafeTools: true, model: openrouterModel }) === null
      && codexModel === 'gpt-5.4'
      && claudeModel === 'claude-sonnet-4-5',
    JSON.stringify({ deepseekModel, openrouterModel, codexModel, claudeModel }),
  );
}

// ── 4. Integration test: Codex Hub Provider binding -> buildCreateNodeSpec flags.daemonProvider ──
{
  const openaiProvider: WizardHubProviderItem = {
    id: 'openai',
    label: 'OpenAI',
    enabled: true,
    protocol: 'openai-responses',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-5.4', 'gpt-4.1'],
    revision: 3,
    credential_present: true,
    verification: 'verified',
    verification_latency_ms: 110,
    verification_message: null,
    compatible_runtimes: ['codex-tui'],
    hasVerificationField: true,
  };

  // 4a. Already bound on daemon snapshot -> reuses without calling hub_bind and produces valid node_spec.flags.daemonProvider
  const alreadyBoundSnap = makeDaemonSnapshot(7, [{
    id: BOUND_DAEMON_PROVIDER_ID,
    label: 'Hub · OpenAI',
    enabled: true,
    runtimes: [{
      runtime: 'codex-tui',
      auth: [{
        id: 'hub_key',
        kind: 'api_key',
        credential_present: true,
        baseUrl: 'https://api.openai.com/v1',
        models: ['gpt-5.4', 'gpt-4.1'],
        verification: 'not_checked',
        application: 'not_applied',
      }],
    }],
  }]);
  let rpcCalls = 0;
  const reused = await ensureCodexWizardHubProviderBinding(
    HUB_CFG,
    'daemon-1',
    openaiProvider,
    'gpt-5.4',
    new AbortController().signal,
    {
      readManagedProviders: async () => ({ kind: 'ready', snapshot: alreadyBoundSnap }),
      rpc: async () => { rpcCalls += 1; return { kind: 'error' as const }; },
    },
  );
  ck(
    'Codex reuses already-bound Hub Provider on daemon snapshot with 0 hub_bind calls',
    reused.ok === true
      && reused.boundNow === false
      && rpcCalls === 0
      && reused.daemonProvider.provider_id === BOUND_DAEMON_PROVIDER_ID
      && reused.daemonProvider.auth_id === 'hub_key'
      && reused.daemonProvider.revision === 7
      && reused.daemonProvider.model === 'gpt-5.4',
    JSON.stringify(reused),
  );
  if (reused.ok) {
    const spec = buildCreateNodeSpec({
      name: 'codex-hub-node',
      runtimeId: 'codex-app-server',
      model: 'gpt-5.4',
      runtimeModels: [],
      permissionMode: 'default',
      maxTurns: '',
      budget: '',
      workdirField: {},
      daemonProvider: reused.daemonProvider,
    });
    ck(
      'buildCreateNodeSpec carries bound Codex daemonProvider into node_spec.flags.daemonProvider',
      spec.model === 'gpt-5.4'
        && (spec.flags as any)?.daemonProvider?.provider_id === BOUND_DAEMON_PROVIDER_ID
        && (spec.flags as any)?.daemonProvider?.auth_id === 'hub_key'
        && (spec.flags as any)?.daemonProvider?.revision === 7,
      JSON.stringify(spec),
    );
  }

  // 4b. Not yet bound on daemon -> executes hub_bind, verifies rev+1 receipt, and feeds buildCreateNodeSpec
  const emptySnap = makeDaemonSnapshot(4, []);
  const seenRpcArgs: Array<Record<string, unknown>> = [];
  const boundResult = await ensureCodexWizardHubProviderBinding(
    HUB_CFG,
    'daemon-1',
    openaiProvider,
    'gpt-5.4',
    new AbortController().signal,
    {
      readManagedProviders: async () => ({ kind: 'ready', snapshot: emptySnap }),
      rpc: async (_cfg, _name, args) => {
        seenRpcArgs.push(args);
        if (args.action === 'hub_bind') {
          return {
            kind: 'payload' as const,
            value: {
              ok: true,
              status: 'pending',
              request_id: TEST_DPS_REQUEST_ID,
              daemon_node_id: 'daemon-1',
              provider_reference: {
                network_id: 'net-a',
                id: 'openai',
                revision: 3,
                daemon_provider_id: BOUND_DAEMON_PROVIDER_ID,
              },
            },
          };
        }
        return {
          kind: 'payload' as const,
          value: {
            ok: true,
            status: 'succeeded',
            request_id: TEST_DPS_REQUEST_ID,
            daemon_node_id: 'daemon-1',
            observed_at: 1700000000000,
            snapshot: {
              network_id: 'net-a',
              daemon_node_id: 'daemon-1',
              revision: 5,
              source: 'daemon',
              providers: [{
                id: BOUND_DAEMON_PROVIDER_ID,
                label: 'Hub · OpenAI',
                enabled: true,
                runtimes: [{
                  runtime: 'codex-tui',
                  auth: [{
                    id: 'hub_key',
                    kind: 'api_key',
                    credential_present: true,
                    baseUrl: 'https://api.openai.com/v1',
                    models: ['gpt-5.4', 'gpt-4.1'],
                    verification: 'not_checked',
                    application: 'not_applied',
                  }],
                }],
              }],
            },
          },
        };
      },
    },
  );
  const bindArg = seenRpcArgs.find(a => a.action === 'hub_bind');
  ck(
    'Codex executes hub_bind when unbound and returns verified rev+1 CreateProviderReference',
    boundResult.ok === true
      && boundResult.boundNow === true
      && bindArg?.id === 'openai'
      && bindArg?.revision === 3
      && (bindArg?.provider as any)?.daemon_node_id === 'daemon-1'
      && (bindArg?.provider as any)?.daemon_revision === 4
      && (bindArg?.provider as any)?.confirm === true
      && boundResult.daemonProvider.revision === 5
      && boundResult.daemonProvider.provider_id === BOUND_DAEMON_PROVIDER_ID
      && boundResult.daemonProvider.auth_id === 'hub_key',
    JSON.stringify({ boundResult, seenRpcArgs }),
  );
  if (boundResult.ok) {
    const spec = buildCreateNodeSpec({
      name: 'codex-fresh-bind',
      runtimeId: 'codex-app-server',
      model: 'gpt-5.4',
      runtimeModels: [],
      permissionMode: 'default',
      maxTurns: '',
      budget: '',
      workdirField: {},
      daemonProvider: boundResult.daemonProvider,
    });
    ck(
      'Freshly bound Codex provider builds valid create_node flags.daemonProvider',
      (spec.flags as any)?.daemonProvider?.provider_id === BOUND_DAEMON_PROVIDER_ID
        && (spec.flags as any)?.daemonProvider?.revision === 5,
      JSON.stringify(spec),
    );
  }

  // 4c. Fails closed when daemon snapshot is unavailable
  const failedBind = await ensureCodexWizardHubProviderBinding(
    HUB_CFG,
    'daemon-1',
    openaiProvider,
    'gpt-5.4',
    new AbortController().signal,
    {
      readManagedProviders: async () => ({ kind: 'error' }),
    },
  );
  ck(
    'Codex hub_bind fails closed when daemon snapshot is unavailable (never silently drops provider)',
    failedBind.ok === false && failedBind.error === 'daemon_snapshot_unavailable',
    JSON.stringify(failedBind),
  );

  // 4d. Helper directly rejects non-matching snapshot
  ck(
    'findBoundCodexHubProviderReference returns null when provider is not yet bound',
    findBoundCodexHubProviderReference(emptySnap, openaiProvider, 'gpt-5.4') === null,
  );
}

// ── 5. Integration test: post-create apply_hub_provider for OpenCode V2 & claude-agent-sdk ──
{
  const applyCalls: Array<{ nodeId: string; hubProviderId: string }> = [];
  const okApply = await applyWizardHubProviderToCreatedNode(
    HUB_CFG,
    'n_claude_new_1',
    { id: 'anthropic' },
    new AbortController().signal,
    {
      applyHubProvider: async (_cfg, nodeId, params) => {
        applyCalls.push({ nodeId, hubProviderId: params.hubProviderId });
        return {
          ok: true,
          request_id: 'req-apply-1',
          status: 'succeeded',
          result: { applied: true, providerID: 'anthropic' } as any,
        };
      },
    },
  );
  ck(
    'Post-create applyWizardHubProviderToCreatedNode sends apply_hub_provider to exact child_node_id',
    okApply.ok === true
      && applyCalls.length === 1
      && applyCalls[0]?.nodeId === 'n_claude_new_1'
      && applyCalls[0]?.hubProviderId === 'anthropic',
    JSON.stringify({ okApply, applyCalls }),
  );

  const failApply = await applyWizardHubProviderToCreatedNode(
    HUB_CFG,
    'n_v2_old_node',
    { id: 'deepseek' },
    new AbortController().signal,
    {
      applyHubProvider: async () => ({
        ok: false,
        error: 'agent_node_too_old',
        message: 'Node requires agent-node >= 2.5.2',
      }),
    },
  );
  ck(
    'Post-create applyWizardHubProviderToCreatedNode surfaces explicit error on failure without faking success',
    failApply.ok === false && failApply.error.includes('2.5.2'),
    JSON.stringify(failApply),
  );
}

// ── 6. Bilingual i18n keys exist for wizard quick picker & apply lifecycle ──
{
  for (const key of [
    'wizardHubProvider.title',
    'wizardHubProvider.subtitle',
    'wizardHubProvider.verified',
    'wizardHubProvider.verifiedLatency',
    'wizardHubProvider.unverified',
    'wizardHubProvider.failed',
    'wizardHubProvider.compatible',
    'wizardHubProvider.incompatibleProtocol',
    'wizardHubProvider.empty',
    'wizardHubProvider.openGlobal',
    'wizardHubProvider.summaryLabel',
    'wizardHubProvider.summaryCodex',
    'wizardHubProvider.summaryPostCreate',
    'wizardHubProvider.bindingCodex',
    'wizardHubProvider.bindCodexFailed',
    'wizardHubProvider.applyingAfterCreate',
    'wizardHubProvider.appliedAfterCreate',
    'wizardHubProvider.applyAfterCreateFailed',
  ]) {
    setLanguagePreference('zh');
    const zh = t(key, { ms: 120, model: 'gpt-5.4', label: 'Anthropic', error: 'timeout' });
    setLanguagePreference('en');
    const en = t(key, { ms: 120, model: 'gpt-5.4', label: 'Anthropic', error: 'timeout' });
    ck(`i18n key ${key} has distinct zh and en copy`, zh !== key && en !== key && zh !== en);
  }
  setLanguagePreference('zh');
}

// ── 7. Wizard & App end-to-end wiring guards ──
{
  const root = join(import.meta.dir, '..');
  const wizSrc = readFileSync(join(root, 'src/CreateNodeWizardScreen.tsx'), 'utf8');
  const appSrc = readFileSync(join(root, 'App.tsx'), 'utf8');
  ck(
    'CreateNodeWizardScreen wires picker, Codex ensureCodexWizardHubProviderBinding -> buildCreateNodeSpec, and post-create applyWizardHubProviderToCreatedNode',
    wizSrc.includes('WizardHubProviderPicker')
      && wizSrc.includes('onOpenHubProviders')
      && wizSrc.includes('ensureCodexWizardHubProviderBinding')
      && wizSrc.includes('effectiveDaemonProvider')
      && wizSrc.includes('applyWizardHubProviderToCreatedNode')
      && wizSrc.includes('latest.child_node_id')
      && appSrc.includes("onOpenHubProviders={() => setScreen({ name: 'hubProviders' })}"),
  );
}

// ── 8. #6258: Dual-protocol providers (DeepSeek / MiniMax / secondary openai-responses) work across runtimes ──
{
  const parsedDual = parseWizardHubProviders(
    {
      ok: true,
      network_id: 'net-a',
      providers: [
        baseRow({
          id: 'deepseek-dual',
          label: 'DeepSeek',
          protocol: 'openai-chat-completions',
          baseUrl: 'https://api.deepseek.com/v1',
          endpoints: {
            'openai-chat-completions': 'https://api.deepseek.com/v1',
            'anthropic-messages': 'https://api.deepseek.com/anthropic',
          },
          models: ['deepseek-chat', 'deepseek-reasoner'],
          verification: 'verified',
        }),
        baseRow({
          id: 'openrouter-single',
          label: 'OpenRouter',
          protocol: 'openai-chat-completions',
          baseUrl: 'https://openrouter.ai/api/v1',
          models: ['openai/gpt-4.1'],
          verification: 'verified',
        }),
        baseRow({
          id: 'dual-codex-bind',
          label: 'Dual Responses',
          protocol: 'anthropic-messages',
          baseUrl: 'https://api.dual.test/anthropic',
          endpoints: {
            'anthropic-messages': 'https://api.dual.test/anthropic',
            'openai-responses': 'https://api.dual.test/v1',
          },
          models: ['dual-model-1'],
          verification: 'verified',
        }),
      ],
    },
    'net-a',
  );
  ck(
    '#6258: parseWizardHubProviders retains optional dual-protocol endpoints and omits them on single-protocol rows',
    parsedDual !== null
      && parsedDual.length === 3
      && parsedDual[0]?.endpoints?.['anthropic-messages'] === 'https://api.deepseek.com/anthropic'
      && parsedDual[1]?.endpoints === undefined
      && parsedDual[2]?.endpoints?.['openai-responses'] === 'https://api.dual.test/v1',
    JSON.stringify(parsedDual),
  );

  if (parsedDual) {
    const claudeRanked = rankWizardHubProviders(parsedDual, 'claude-agent-sdk', 'v1');
    const dsClaude = claudeRanked.find(p => p.id === 'deepseek-dual');
    const orClaude = claudeRanked.find(p => p.id === 'openrouter-single');
    ck(
      '#6258: claude-agent-sdk accepts dual-protocol DeepSeek while keeping single-protocol OpenAI incompatible',
      dsClaude?.compatible === true
        && dsClaude.compatibilityReason === 'ok'
        && orClaude?.compatible === false
        && orClaude.compatibilityReason === 'protocol_mismatch',
      JSON.stringify(claudeRanked.map(p => [p.id, p.compatible, p.compatibilityReason])),
    );

    const codexRanked = rankWizardHubProviders(parsedDual, 'codex-app-server', 'v1');
    const dualCodex = codexRanked.find(p => p.id === 'dual-codex-bind');
    ck(
      '#6258: codex-app-server accepts provider with secondary openai-responses endpoint',
      dualCodex?.compatible === true && dualCodex.compatibilityReason === 'ok',
      JSON.stringify(codexRanked.map(p => [p.id, p.compatible, p.compatibilityReason])),
    );

    const boundSnap = makeDaemonSnapshot(9, [{
      id: BOUND_DAEMON_PROVIDER_ID,
      label: 'Hub · Dual Responses',
      enabled: true,
      runtimes: [{
        runtime: 'codex-tui',
        auth: [{
          id: 'hub_key',
          kind: 'api_key',
          credential_present: true,
          baseUrl: 'https://api.dual.test/v1',
          models: ['dual-model-1'],
          verification: 'not_checked',
          application: 'not_applied',
        }],
      }],
    }]);
    const ref = findBoundCodexHubProviderReference(boundSnap, parsedDual[2]!, 'dual-model-1');
    ck(
      '#6258: findBoundCodexHubProviderReference matches secondary openai-responses baseUrl',
      ref !== null && ref.provider_id === BOUND_DAEMON_PROVIDER_ID && ref.revision === 9,
      JSON.stringify(ref),
    );
  }
}

console.log(`\n${passed}/${total} passed`);
if (passed !== total) process.exit(1);
