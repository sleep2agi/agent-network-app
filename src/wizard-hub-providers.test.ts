// #6105 (parent #6097) — Unit tests for Create Node Wizard verified Global Provider quick picker
// (sorting, runtime compatibility, OpenCode V2 model formatting, legacy Hub degradation & wiring).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  defaultWizardModelForProvider,
  parseWizardHubProviders,
  rankWizardHubProviders,
  shouldShowWizardHubProviders,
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

// ── 2. Ranking & runtime compatibility matrix (Codex / OpenCode V2 / Claude) ──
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

  // Codex: only enabled+credential openai-responses are compatible, verified pinned first!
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

  // Claude: only enabled+credential anthropic-messages is compatible
  const claude = rankWizardHubProviders(items, 'claude-code-cli', 'v1');
  ck(
    'Claude marks anthropic-messages compatible & verified first, openai-* protocol_mismatch',
    claude[0]?.id === 'anthropic-verified' && claude[0]?.compatible === true
      && claude.find(x => x.id === 'openai-verified')?.compatible === false
      && claude.find(x => x.id === 'openai-verified')?.compatibilityReason === 'protocol_mismatch',
  );

  // Visibility helper
  ck(
    'shouldShowWizardHubProviders enables Codex, OpenCode V2 and Claude, and hides unsupported runtimes',
    shouldShowWizardHubProviders('codex-app-server', 'v1') === true
      && shouldShowWizardHubProviders('codex-sdk', 'v1') === true
      && shouldShowWizardHubProviders('opencode-cli', 'v2') === true
      && shouldShowWizardHubProviders('claude-code-cli', 'v1') === true
      && shouldShowWizardHubProviders('opencode-cli', 'v1') === false
      && shouldShowWizardHubProviders('grok-build-acp', 'v1') === false,
  );
}

// ── 3. Default model projection satisfies OpenCode V2 validator ──
{
  const deepseekModel = defaultWizardModelForProvider({ id: 'deepseek', models: ['deepseek-chat', 'deepseek-reasoner'] }, 'opencode-cli', 'v2');
  const openrouterModel = defaultWizardModelForProvider({ id: 'openrouter', models: ['anthropic/claude-sonnet-4-5'] }, 'opencode-cli', 'v2');
  const codexModel = defaultWizardModelForProvider({ id: 'openai', models: ['gpt-5.4'] }, 'codex-app-server', 'v1');
  const claudeModel = defaultWizardModelForProvider({ id: 'anthropic', models: ['claude-sonnet-4-5'] }, 'claude-code-cli', 'v1');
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

// ── 4. Bilingual i18n keys exist for wizard quick picker ──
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
  ]) {
    setLanguagePreference('zh');
    const zh = t(key, { ms: 120, model: 'gpt-5.4' });
    setLanguagePreference('en');
    const en = t(key, { ms: 120, model: 'gpt-5.4' });
    ck(`i18n key ${key} has distinct zh and en copy`, zh !== key && en !== key && zh !== en);
  }
  setLanguagePreference('zh');
}

// ── 5. Wizard & App wiring guards ──
{
  const root = join(import.meta.dir, '..');
  const wizSrc = readFileSync(join(root, 'src/CreateNodeWizardScreen.tsx'), 'utf8');
  const appSrc = readFileSync(join(root, 'App.tsx'), 'utf8');
  ck(
    'CreateNodeWizardScreen wires WizardHubProviderPicker and App passes onOpenHubProviders',
    wizSrc.includes('WizardHubProviderPicker')
      && wizSrc.includes('onOpenHubProviders')
      && appSrc.includes("onOpenHubProviders={() => setScreen({ name: 'hubProviders' })}"),
  );
}

console.log(`\n${passed}/${total} passed`);
if (passed !== total) process.exit(1);
