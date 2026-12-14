// #6077 (parent #6072 PR5) — Unit tests for OpenCode V2 Custom Provider CRUD,
// Hub Provider one-click apply (all 3 protocols), ApplyHint & error handling,
// and full client entrypoint wiring / backward-compatibility guards.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyHubProviderToOpenCodeV2,
  classifyOpenCodeV2ProviderResponse,
  deleteOpenCodeV2CustomProvider,
  listOpenCodeV2CustomProviders,
  OPENCODE_V2_CUSTOM_PROVIDER_PACKAGES,
  upsertOpenCodeV2CustomProvider,
  type OpenCodeV2CustomProviderSummary,
} from './opencode-v2-provider-api';
import {
  buildUpsertCustomProviderPayload,
  CUSTOM_PROVIDER_PROTOCOLS,
  customPackageShortLabel,
  customProviderProtocol,
  customProviderRoute,
  createEmptyCustomProviderDraft,
  customProviderDraftFromSummary,
  filterOpenCodeV2Nodes,
  formatApplyHintMessage,
  formatOpenCodeV2ProviderError,
  isHubProviderApplicableToOpenCodeV2,
  isValidCustomProviderBaseUrl,
  isValidCustomProviderId,
  parseVariantsCsv,
} from './opencode-v2-provider-model';
import { parseHubProvider } from './hub-provider-management';

let passed = 0;
let total = 0;
const ck = (name: string, cond: boolean, detail?: unknown) => {
  total++;
  if (cond) {
    passed++;
    console.log(`PASS: ${name}`);
  } else {
    console.error(`FAIL: ${name}`, detail ?? '');
  }
};

const CFG = { serverUrl: 'https://hub.example', token: 'utok_test', networkId: 'net_1' };

// ── 1. All 4 new controlled RPC ops & apply_hub_provider strict payload + error codes ──
{
  const sent: Record<string, unknown>[] = [];
  const mockFetch = async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}'));
    sent.push(body);
    return new Response(JSON.stringify({
      ok: true,
      request_id: 'req_custom_1',
      status: 'succeeded',
      result: {
        providers: [],
        provider: { id: 'gw', name: 'GW', headerKeys: [], envNames: [], credentialPresent: true, models: [] },
        created: true,
        deleted: true,
        removedEnvNames: [],
        hubProviderId: 'hp_1',
        apply: {
          strategy: 'controlled_restart',
          requiresRestart: true,
          reason: 'opencode_inline_config_and_env_loaded_at_start',
          refreshAction: 'refresh_catalog_after_restart',
        },
      },
    }), { status: 200 });
  };

  await listOpenCodeV2CustomProviders(CFG, 'n_v2', { fetchImpl: mockFetch });
  await upsertOpenCodeV2CustomProvider(CFG, 'n_v2', {
    id: 'my-gw',
    name: 'My GW',
    package: '@opencode/ai/providers/openai-compatible',
    settings: { baseURL: 'https://gw.example.com/v1', timeout: false, transport: 'sse' },
    apiKey: 'sk-custom-123',
    headers: { 'X-Org': 'acme' },
    env: ['MY_GW_KEY'],
    models: [{
      modelID: 'gpt-5.4',
      name: 'GPT 5.4',
      variants: { low: {}, high: {} },
      capabilities: { reasoning: true, toolcall: true, input: { image: true } },
      limit: { context: 128000, input: 100000, output: 16384 },
    }],
  }, { fetchImpl: mockFetch });
  await upsertOpenCodeV2CustomProvider(CFG, 'n_v2', {
    id: 'vault-gw',
    package: '@opencode/ai/providers/anthropic',
    settings: { baseURL: 'https://anth.example.com/v1' },
    secretKeyRef: 'ANTHROPIC_GW_KEY',
  }, { fetchImpl: mockFetch });
  await deleteOpenCodeV2CustomProvider(CFG, 'n_v2', { providerID: 'my-gw' }, { fetchImpl: mockFetch });
  const applyRes = await applyHubProviderToOpenCodeV2(CFG, 'n_v2', { hubProviderId: 'hp_anthropic' }, { fetchImpl: mockFetch });

  const applyBody = sent[4]!;
  ck('4 new controlled ops serialize exact contract payloads & apply_hub_provider sends only hubProviderId',
    sent.length === 5
    && sent[0]?.op === 'list_custom_providers'
    && sent[1]?.op === 'upsert_custom_provider'
    && sent[1]?.apiKey === 'sk-custom-123'
    && !('secretKeyRef' in sent[1]!)
    && Array.isArray(sent[1]?.env) && JSON.stringify(sent[1]?.env) === JSON.stringify(['MY_GW_KEY'])
    && (sent[1]?.settings as any)?.timeout === false
    && sent[2]?.op === 'upsert_custom_provider' && sent[2]?.secretKeyRef === 'ANTHROPIC_GW_KEY' && !('apiKey' in sent[2]!)
    && sent[3]?.op === 'delete_custom_provider' && sent[3]?.providerID === 'my-gw'
    && applyBody.op === 'apply_hub_provider'
    && applyBody.hubProviderId === 'hp_anthropic'
    && Object.keys(applyBody).length === 2
    && !('apiKey' in applyBody) && !('secretKeyRef' in applyBody) && !('hubProvider' in applyBody)
    && applyRes.ok && applyRes.result.apply.requiresRestart === true);
}

// ── 2. Error classification for apply_hub_provider 409 / 404 / 403 & ApplyHint copy ──
{
  const e409 = classifyOpenCodeV2ProviderResponse(409, JSON.stringify({ ok: false, error: 'hub_provider_disabled' }));
  const e404a = classifyOpenCodeV2ProviderResponse(404, JSON.stringify({ ok: false, error: 'hub_provider_not_found' }));
  const e404b = classifyOpenCodeV2ProviderResponse(404, JSON.stringify({ ok: false, error: 'provider_key_missing' }));
  const e403 = classifyOpenCodeV2ProviderResponse(403, JSON.stringify({ ok: false, error: 'vault_admin_required' }));

  const hintRestart = formatApplyHintMessage({
    strategy: 'controlled_restart',
    requiresRestart: true,
    reason: 'opencode_inline_config_and_env_loaded_at_start',
    refreshAction: 'refresh_catalog_after_restart',
  });
  ck('apply_hub_provider domain errors classify as error (not unsupported) with clear user-facing copy & ApplyHint',
    e409.kind === 'error' && e409.error === 'hub_provider_disabled'
    && e404a.kind === 'error' && e404a.error === 'hub_provider_not_found'
    && e404b.kind === 'error' && e404b.error === 'provider_key_missing'
    && e403.kind === 'error' && e403.error === 'vault_admin_required'
    && formatOpenCodeV2ProviderError('hub_provider_disabled').includes('停用')
    && formatOpenCodeV2ProviderError('vault_admin_required').includes('权限')
    && hintRestart.includes('0600') && hintRestart.includes('重启'));
}

// #6281 — select a protocol first, keep the concrete adapter when editing.
{
  const [chat, responses, messages] = CUSTOM_PROVIDER_PROTOCOLS;
  ck('Three distinct protocols with tested defaults for Chat, Responses and Messages',
    CUSTOM_PROVIDER_PROTOCOLS.length === 3
    && chat.adapter === '@opencode/ai/providers/openai-compatible'
    && responses.adapter === '@opencode/ai/providers/openai/responses'
    && messages.adapter === '@opencode/ai/providers/anthropic'
    && customPackageShortLabel(chat.adapter) === 'OpenAI Chat Completions'
    && customPackageShortLabel(responses.adapter) === 'OpenAI Responses'
    && customPackageShortLabel(messages.adapter) === 'Anthropic Messages');
  ck('All six saved adapters resolve to their actual wire protocol',
    OPENCODE_V2_CUSTOM_PROVIDER_PACKAGES.length === 6
    && customProviderProtocol('@opencode/ai/providers/openai/chat') === chat
    && customProviderProtocol('@opencode/ai/providers/openai-compatible/responses') === responses
    && customProviderProtocol('@opencode/ai/providers/openai') === responses
    && CUSTOM_PROVIDER_PROTOCOLS.every(p => customProviderProtocol(p.adapter) === p));
  ck('Preview does not echo invalid URLs or expose embedded credentials and queries',
    ['', 'http://example.test', 'https://user:pass@example.test', 'https://example.test/?query',
      'https://example.test/#fragment', '/v1', 'https://example.test/a b'].every(url => customProviderRoute(url, chat.adapter) === null));
  ck('Preview preserves base prefixes and uses exactly one separator',
    customProviderRoute('http://127.0.0.1:7111/v1/', chat.adapter)?.route === '/v1/chat/completions'
    && customProviderRoute('https://example.test/path/v1', responses.adapter)?.route === '/path/v1/responses'
    && customProviderRoute('https://example.test/anthropic/v1/', messages.adapter)?.route === '/anthropic/v1/messages'
    && customProviderRoute('https://example.test/anthropic/v1/', messages.adapter)?.suggestion === null);
  const version = customProviderRoute('https://example.test/anthropic/', messages.adapter);
  ck('Non-standard Messages gateway only offers /v1, other protocols do not',
    version?.route === '/anthropic/messages' && version.hint === 'version'
    && version.suggestion === 'https://example.test/anthropic/v1'
    && customProviderRoute('https://example.test', chat.adapter)?.suggestion === null);
  ck('A pasted endpoint is previewed as-is with an explicit base URL suggestion',
    CUSTOM_PROVIDER_PROTOCOLS.every(p => {
      const base = 'https://example.test/prefix/v1';
      const result = customProviderRoute(base + p.suffix + '/', p.adapter);
      return result?.hint === 'endpoint' && result.route === '/prefix/v1' + p.suffix + p.suffix && result.suggestion === base;
    }));
}

// ── 3. Custom Provider ID, baseURL, package, variants, headers, timeouts & key/Vault mutual exclusion ──
{
  ck('isValidCustomProviderId enforces ^[a-z0-9][a-z0-9_-]{0,63}$',
    isValidCustomProviderId('my-gateway_01')
    && !isValidCustomProviderId('MyGateway')
    && !isValidCustomProviderId('-leading-dash')
    && !isValidCustomProviderId('has space')
    && !isValidCustomProviderId('a'.repeat(65)));

  ck('isValidCustomProviderBaseUrl allows https:// and loopback http:// only',
    isValidCustomProviderBaseUrl('https://api.example.com/v1')
    && isValidCustomProviderBaseUrl('http://localhost:11434/v1')
    && isValidCustomProviderBaseUrl('http://127.0.0.1:8080/v1')
    && isValidCustomProviderBaseUrl('http://[::1]:8000/v1')
    && !isValidCustomProviderBaseUrl('http://api.example.com/v1')
    && !isValidCustomProviderBaseUrl('ftp://api.example.com/v1')
    && !isValidCustomProviderBaseUrl('https://user:pass@api.example.com/v1')
    && !isValidCustomProviderBaseUrl('https://api.example.com/v1?key=1'));

  ck('parseVariantsCsv parses comma/Chinese-comma/space separated variants and deduplicates',
    JSON.stringify(parseVariantsCsv('low, medium，high, low')) === JSON.stringify(['low', 'medium', 'high']));

  const draft = createEmptyCustomProviderDraft();
  draft.id = 'corp-gw';
  draft.name = 'Corp Gateway';
  draft.package = '@opencode/ai/providers/openai-compatible/responses';
  draft.baseURL = 'https://gw.corp.example/v1';
  draft.credentialSource = 'manual';
  draft.apiKey = 'sk-corp-secret';
  draft.secretKeyRef = 'SHOULD_NOT_LEAK';
  draft.timeout = '30000';
  draft.headerTimeout = '5000';
  draft.chunkTimeout = '15000';
  draft.headers = [{ key: 'X-Tenant-Id', value: 'team-a' }];
  draft.env = ['CORP_GW_KEY'];
  draft.models = [{
    modelID: 'gpt-5.4',
    name: 'GPT 5.4',
    variantsCsv: 'low, medium, high',
    contextLimit: '128000',
    inputLimit: '100000',
    outputLimit: '16384',
    reasoning: true,
    imageInput: true,
    toolcall: true,
    disabled: false,
  }];

  const builtManual = buildUpsertCustomProviderPayload(draft);
  const builtVault = buildUpsertCustomProviderPayload({
    ...draft,
    credentialSource: 'vault',
    apiKey: 'SHOULD_NOT_LEAK',
    secretKeyRef: 'CORP_GW_KEY',
  });
  const badUrl = buildUpsertCustomProviderPayload({ ...draft, baseURL: 'http://remote.example.com/v1' });
  const badHeader = buildUpsertCustomProviderPayload({ ...draft, headers: [{ key: 'Bad Header!', value: 'x' }] });
  const badTimeout = buildUpsertCustomProviderPayload({ ...draft, timeout: '-5' });
  const badPkg = buildUpsertCustomProviderPayload({ ...draft, package: '@evil/pkg' as any });
  const loopbackNoKey = buildUpsertCustomProviderPayload({
    ...createEmptyCustomProviderDraft(),
    id: 'local-ollama',
    package: '@opencode/ai/providers/openai-compatible',
    baseURL: 'http://127.0.0.1:11434/v1',
    models: [{ ...createEmptyCustomProviderDraft().models[0]!, modelID: 'qwen3:32b' }],
  });

  const CAP_WHITELIST = new Set(['temperature', 'reasoning', 'attachment', 'toolcall', 'input', 'output']);
  const firstModel = builtManual.ok && Array.isArray(builtManual.payload.models) ? builtManual.payload.models[0] : undefined;
  const firstCaps = firstModel?.capabilities as Record<string, unknown> | undefined;
  ck('buildUpsertCustomProviderPayload emits exact backend whitelist capabilities, variant map, env array & strict key/Vault exclusion',
    OPENCODE_V2_CUSTOM_PROVIDER_PACKAGES.length === 6
    && builtManual.ok
    && builtManual.payload.apiKey === 'sk-corp-secret'
    && !('secretKeyRef' in builtManual.payload)
    && Array.isArray(builtManual.payload.env) && JSON.stringify(builtManual.payload.env) === JSON.stringify(['CORP_GW_KEY'])
    && builtManual.payload.settings.timeout === 30000
    && builtManual.payload.settings.headerTimeout === 5000
    && builtManual.payload.settings.chunkTimeout === 15000
    && builtManual.payload.headers?.['X-Tenant-Id'] === 'team-a'
    && firstModel !== undefined
    && !Array.isArray(firstModel.variants)
    && JSON.stringify(firstModel.variants) === JSON.stringify({ low: {}, medium: {}, high: {} })
    && firstModel.limit?.context === 128000
    && firstModel.limit?.input === 100000
    && firstModel.limit?.output === 16384
    && firstCaps !== undefined
    && Object.keys(firstCaps).every(k => CAP_WHITELIST.has(k))
    && !('vision' in firstCaps) && !('toolCall' in firstCaps)
    && firstCaps.reasoning === true
    && firstCaps.toolcall === true
    && (firstCaps.input as any)?.image === true
    && builtVault.ok
    && builtVault.payload.secretKeyRef === 'CORP_GW_KEY'
    && !('apiKey' in builtVault.payload)
    && !badUrl.ok
    && !badHeader.ok
    && !badTimeout.ok
    && !badPkg.ok
    && loopbackNoKey.ok && !('apiKey' in loopbackNoKey.payload));

  // Edit mode round-trip preserves timeout: false, transport, env[], limit.input, cost, disabled & extra capabilities without field loss
  const summary: OpenCodeV2CustomProviderSummary = {
    id: 'corp-gw',
    name: 'Corp Gateway',
    package: '@opencode/ai/providers/anthropic',
    settings: { baseURL: 'https://anth.corp.example/v1', timeout: false, transport: 'websocket' },
    headerKeys: ['X-Tenant-Id'],
    envNames: ['CORP_ANTH_KEY', 'EXTRA_ENV'],
    credentialPresent: true,
    models: [{
      modelID: 'claude-sonnet-4',
      name: 'Claude Sonnet 4',
      disabled: true,
      variants: ['low', 'high'],
      capabilities: {
        temperature: true,
        reasoning: true,
        attachment: true,
        toolcall: false,
        input: { text: true, image: true, pdf: true },
        output: { text: true, audio: false },
      },
      limit: { context: 200000, input: 180000, output: 16384 },
      cost: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
    }],
  };
  ck('Editing an existing gateway never silently changes an adapter or appends /v1',
    OPENCODE_V2_CUSTOM_PROVIDER_PACKAGES.every(pkg => {
      const settings = { baseURL: 'https://example.test/custom' };
      const saved = buildUpsertCustomProviderPayload(customProviderDraftFromSummary({ ...summary, package: pkg, settings }));
      return saved.ok && saved.payload.package === pkg && saved.payload.settings.baseURL === settings.baseURL;
    }));
  const editDraft = customProviderDraftFromSummary(summary);
  const editBuilt = buildUpsertCustomProviderPayload(editDraft);
  const rtModel = editBuilt.ok && Array.isArray(editBuilt.payload.models) ? editBuilt.payload.models[0] : undefined;
  ck('customProviderDraftFromSummary round-trips timeout:false, transport, env[], capabilities, limit.input, cost & disabled with zero loss',
    editDraft.editing === true
    && editDraft.id === 'corp-gw'
    && editDraft.apiKey === ''
    && editDraft.headers.length === 0
    && editDraft.timeout === 'false'
    && editDraft.existingCredentialPresent === true
    && JSON.stringify(editDraft.existingHeaderKeys) === JSON.stringify(['X-Tenant-Id'])
    && editDraft.models[0]?.variantsCsv === 'low, high'
    && editDraft.models[0]?.toolcall === false
    && editDraft.models[0]?.imageInput === true
    && editBuilt.ok
    && !('apiKey' in editBuilt.payload) && !('secretKeyRef' in editBuilt.payload)
    && editBuilt.payload.settings.timeout === false
    && editBuilt.payload.settings.transport === 'websocket'
    && JSON.stringify(editBuilt.payload.env) === JSON.stringify(['CORP_ANTH_KEY', 'EXTRA_ENV'])
    && rtModel !== undefined
    && rtModel.disabled === true
    && JSON.stringify(rtModel.variants) === JSON.stringify({ low: {}, high: {} })
    && rtModel.capabilities?.temperature === true
    && rtModel.capabilities?.reasoning === true
    && rtModel.capabilities?.attachment === true
    && rtModel.capabilities?.toolcall === false
    && rtModel.capabilities?.input?.text === true
    && rtModel.capabilities?.input?.image === true
    && rtModel.capabilities?.input?.pdf === true
    && rtModel.capabilities?.output?.text === true
    && rtModel.capabilities?.output?.audio === false
    && !('vision' in (rtModel.capabilities as Record<string, unknown>))
    && !('toolCall' in (rtModel.capabilities as Record<string, unknown>))
    && rtModel.limit?.context === 200000
    && rtModel.limit?.input === 180000
    && rtModel.limit?.output === 16384
    && rtModel.cost?.cacheRead === 0.3
    && rtModel.cost?.cacheWrite === 3.75);
}

// ── 4. Hub Provider 3-protocol support, node filter & parseHubProvider backward compatibility ──
{
  const baseHub = {
    id: 'hp1',
    label: 'Shared',
    enabled: true,
    baseUrl: 'https://api.example.test/v1',
    models: ['m1'],
    revision: 1,
    updated_at: 100,
    source: 'hub' as const,
    credential_present: true,
    verification: 'not_checked' as const,
  };
  ck('isHubProviderApplicableToOpenCodeV2 supports all 3 protocols and blocks disabled/keyless providers',
    isHubProviderApplicableToOpenCodeV2({ ...baseHub, protocol: 'openai-responses' })
    && isHubProviderApplicableToOpenCodeV2({ ...baseHub, protocol: 'openai-chat-completions' })
    && isHubProviderApplicableToOpenCodeV2({ ...baseHub, protocol: 'anthropic-messages' })
    && !isHubProviderApplicableToOpenCodeV2({ ...baseHub, protocol: 'anthropic-messages', enabled: false })
    && !isHubProviderApplicableToOpenCodeV2({ ...baseHub, protocol: 'openai-responses', credential_present: false }));

  ck('parseHubProvider keeps strict legacy compatible_runtimes compatibility intact',
    parseHubProvider({ ...baseHub, protocol: 'openai-responses', compatible_runtimes: ['codex-tui'] }) !== null
    && parseHubProvider({ ...baseHub, protocol: 'anthropic-messages', compatible_runtimes: [] }) !== null
    && parseHubProvider({ ...baseHub, protocol: 'openai-responses', compatible_runtimes: ['opencode-v2'] }) === null);

  const nodes = [
    { node_id: 'n_codex', alias: 'codex-1', runtime: 'codex-app-server', lifecycle_state: 'online', lifecycle_daemon_node_id: 'd_1' },
    { node_id: 'n_v1', alias: 'v1-old', runtime: 'opencode-cli', opencode_generation: 'v1' as const, lifecycle_state: 'online', lifecycle_daemon_node_id: 'd_1' },
    { node_id: 'n_v2_off', alias: 'v2-alpha', runtime: 'opencode-cli', opencode_generation: 'v2' as const, lifecycle_state: 'offline', lifecycle_daemon_node_id: 'd_1' },
    { node_id: 'n_v2_on', alias: 'v2-beta', runtime: 'opencode-cli', opencode_generation: 'v2' as const, lifecycle_state: 'online', lifecycle_daemon_node_id: 'd_1' },
    { node_id: 'n_v2_d2', alias: 'v2-other', runtime: 'opencode-cli', opencode_generation: 'v2' as const, lifecycle_state: 'online', lifecycle_daemon_node_id: 'd_2' },
  ];
  const allV2 = filterOpenCodeV2Nodes(nodes);
  const d1V2 = filterOpenCodeV2Nodes(nodes, 'd_1');
  ck('filterOpenCodeV2Nodes filters V2 nodes (excluding v1/codex) by daemon and sorts online nodes first',
    allV2.length === 3
    && d1V2.length === 2
    && d1V2[0]?.node_id === 'n_v2_on'
    && d1V2[1]?.node_id === 'n_v2_off');
}

// ── 5. Full client entrypoint & security wiring guards ──
{
  const root = join(import.meta.dir, '..');
  const panelSrc = readFileSync(join(root, 'src/OpenCodeV2ProviderPanel.tsx'), 'utf8');
  const customSrc = readFileSync(join(root, 'src/OpenCodeV2CustomProviderSection.tsx'), 'utf8');
  const hubScreenSrc = readFileSync(join(root, 'src/HubProviderManagementScreen.tsx'), 'utf8');
  const daemonPaneSrc = readFileSync(join(root, 'src/DaemonProvidersPane.tsx'), 'utf8');
  const noteSrc = readFileSync(join(root, 'src/OpenCodeProviderNote.tsx'), 'utf8');
  const wizSrc = readFileSync(join(root, 'src/CreateNodeWizardScreen.tsx'), 'utf8');

  ck('OpenCodeV2ProviderPanel & OpenCodeV2CustomProviderSection wire custom CRUD, Hub apply, ApplyHint & secret clearing',
    panelSrc.includes('opencode-v2-tab-custom')
    && panelSrc.includes('OpenCodeV2CustomProviderSection')
    && customSrc.includes('opencode-v2-apply-hint-banner')
    && customSrc.includes('opencode-v2-hub-apply-section')
    && customSrc.includes('opencode-v2-custom-form')
    && customSrc.includes("apiKey: ''")
    && customSrc.includes("runNodeLifecycleAction(cfg, 'restart_node', node)"));

  ck('HubProviderManagementScreen wires all-3-protocol OpenCode V2 one-click apply',
    hubScreenSrc.includes('hub-provider-opencode-v2-apply')
    && hubScreenSrc.includes('applyHubProviderToOpenCodeV2')
    && hubScreenSrc.includes('isHubProviderApplicableToOpenCodeV2'));

  ck('DaemonProvidersPane embeds OpenCodeV2ProviderPanel for host V2 nodes without list_providers violation',
    daemonPaneSrc.includes('daemon-opencode-v2-providers')
    && daemonPaneSrc.includes('<OpenCodeV2ProviderPanel')
    && !daemonPaneSrc.includes('list_providers'));

  ck('OpenCodeProviderNote & CreateNodeWizardScreen wire live V2 host configuration while preserving V2 consent gate',
    noteSrc.includes('OpenCodeV2ProviderModal')
    && wizSrc.includes('<OpenCodeProviderNote')
    && wizSrc.includes('opencode-v2-consent')
    && wizSrc.includes('opencodeUnsafeTools'));

  // ── 6. #6077 macOS P1 regression guards: Vault loading effect & embedded natural height ──
  const extractVaultEffectDeps = (src: string): string => {
    const idx = src.indexOf('fetchHubSecrets(');
    if (idx < 0) return '';
    const tail = src.slice(idx, idx + 650);
    const m = tail.match(/\}\s*,\s*\[([^\]]*)\]\s*\)/);
    return m ? m[1]! : '';
  };
  const panelVaultDeps = extractVaultEffectDeps(panelSrc);
  const customVaultDeps = extractVaultEffectDeps(customSrc);
  ck('Vault lazy-load useEffect in both components excludes vaultLoading from deps so 200 response clears loading and renders secrets',
    panelVaultDeps.length > 0
    && !panelVaultDeps.includes('vaultLoading')
    && !/\bcfg\b/.test(panelVaultDeps)
    && panelVaultDeps.includes('vaultScope')
    && customVaultDeps.length > 0
    && !customVaultDeps.includes('vaultLoading')
    && !/\bcfg\b/.test(customVaultDeps)
    && customVaultDeps.includes('vaultScope'));

  // Verify embedded mode never inherits flex: 1 / flexBasis: 0% from root style (prevents 0px height collapse in outer ScrollView)
  const panelRootBaseBlock = panelSrc.slice(panelSrc.indexOf('rootBase:'), panelSrc.indexOf('rootModal:'));
  const customRootBaseBlock = customSrc.slice(customSrc.indexOf('rootBase:'), customSrc.indexOf('rootModal:'));
  const panelRootEmbeddedBlock = panelSrc.slice(panelSrc.indexOf('rootEmbedded:'), panelSrc.indexOf('rootEmbedded:') + 160);
  const customRootEmbeddedBlock = customSrc.slice(customSrc.indexOf('rootEmbedded:'), customSrc.indexOf('rootEmbedded:') + 160);
  ck('embedded OpenCodeV2ProviderPanel & OpenCodeV2CustomProviderSection isolate flex:1 to modal-only and avoid flex:0 / flexBasis:0 collapse',
    !panelSrc.includes('[styles.root, embedded && styles.rootEmbedded]')
    && !customSrc.includes('[styles.root, embedded && styles.rootEmbedded]')
    && panelSrc.includes('embedded ? styles.rootEmbedded : styles.rootModal')
    && customSrc.includes('embedded ? styles.rootEmbedded : styles.rootModal')
    && !panelRootBaseBlock.includes('flex:')
    && !customRootBaseBlock.includes('flex:')
    && panelRootEmbeddedBlock.includes('flexGrow: 0')
    && panelRootEmbeddedBlock.includes('flexShrink: 0')
    && customRootEmbeddedBlock.includes('flexGrow: 0')
    && customRootEmbeddedBlock.includes('flexShrink: 0')
    && !panelRootEmbeddedBlock.includes('flex: 0')
    && !customRootEmbeddedBlock.includes('flex: 0')
    && !panelRootEmbeddedBlock.includes('flexBasis: 0')
    && !customRootEmbeddedBlock.includes('flexBasis: 0'));
}

console.log(`\n${passed}/${total} passed`);
if (passed !== total) process.exit(1);
