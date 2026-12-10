// #6076 (parent #6072 PR4) — Unit tests for OpenCode V2 Provider API client,
// 332+ search & popular ranking, dynamic Form.Fields validation, API Key / Vault
// mutual exclusion & secret clearing, OAuth/Command state machine, multi-account
// projection & dual-entry UI wiring guards.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  activateOpenCodeV2Credential,
  callOpenCodeV2Provider,
  cancelOpenCodeV2Command,
  cancelOpenCodeV2OAuth,
  classifyOpenCodeV2ProviderResponse,
  completeOpenCodeV2OAuth,
  connectOpenCodeV2Key,
  deleteOpenCodeV2Credential,
  getOpenCodeV2Integration,
  listOpenCodeV2Credentials,
  listOpenCodeV2Integrations,
  pollOpenCodeV2CommandStatus,
  pollOpenCodeV2OAuthStatus,
  renameOpenCodeV2Credential,
  startOpenCodeV2Command,
  startOpenCodeV2OAuth,
  type OpenCodeV2IntegrationSummary,
} from './opencode-v2-provider-api';
import {
  authFlowFromAttempt,
  buildConnectKeyPayload,
  catalogSnapshotFromProviderResult,
  connectedIntegrationsWithCredentials,
  extractMethodFormFields,
  filterAndSortIntegrations,
  formatCountdown,
  formatDegradedNotice,
  initialFormValues,
  validateAndBuildFormAnswer,
} from './opencode-v2-provider-model';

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

// ── 1. REST API client: POST + pending/in_progress/pulled long-poll continuation + 404 graceful degrade ──
{
  const calls: { url: string; method: string; body?: string }[] = [];
  let getCount = 0;
  const mockFetch = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? init.body : undefined });
    if ((init?.method ?? 'GET') === 'POST') {
      return new Response(JSON.stringify({ ok: true, request_id: 'req_lp_1', status: 'pending' }), { status: 200 });
    }
    getCount++;
    if (getCount === 1) {
      return new Response(JSON.stringify({ ok: true, request_id: 'req_lp_1', status: 'in_progress' }), { status: 200 });
    }
    if (getCount === 2) {
      return new Response(JSON.stringify({ ok: true, request_id: 'req_lp_1', status: 'pulled' }), { status: 200 });
    }
    return new Response(JSON.stringify({
      ok: true,
      request_id: 'req_lp_1',
      status: 'succeeded',
      executor_node_id: 'n_v2',
      result: { integrations: [{ id: 'deepseek', name: 'DeepSeek', methods: [{ type: 'key' }] }] },
    }), { status: 200 });
  };

  const res = await listOpenCodeV2Integrations(CFG, 'n_v2', {
    fetchImpl: mockFetch,
    sleep: async () => {},
  });
  ck('POST pending/in_progress/pulled auto-continues GET long-poll until succeeded',
    res.ok
    && res.status === 'succeeded'
    && res.result.integrations.length === 1
    && calls.length === 4
    && calls[0]!.url.includes('/api/nodes/n_v2/opencode-v2/provider?')
    && calls[0]!.url.includes('wait_ms=10000')
    && calls[0]!.url.includes('network_id=net_1')
    && calls[1]!.url.includes('/api/nodes/n_v2/opencode-v2/provider/req_lp_1?')
    && calls[2]!.url.includes('/api/nodes/n_v2/opencode-v2/provider/req_lp_1?'));
}

{
  const legacy404 = classifyOpenCodeV2ProviderResponse(404, 'Cannot POST /api/nodes/n_1/opencode-v2/provider');
  const legacyHtml = classifyOpenCodeV2ProviderResponse(200, '<!doctype html><html></html>');
  const bareOk = classifyOpenCodeV2ProviderResponse(200, JSON.stringify({ ok: true }));
  const validFail = classifyOpenCodeV2ProviderResponse(200, JSON.stringify({ ok: true, request_id: 'r1', status: 'failed', error: 'invalid_key', message: 'Invalid API key' }));
  ck('classifyOpenCodeV2ProviderResponse detects legacy Hub 404/HTML/bare {ok:true} cleanly',
    legacy404.kind === 'unsupported'
    && legacyHtml.kind === 'unsupported'
    && bareOk.kind === 'unsupported'
    && validFail.kind === 'rpc' && validFail.payload.status === 'failed');

  const res404 = await callOpenCodeV2Provider(CFG, 'n_old', { op: 'list_integrations' }, {
    fetchImpl: async () => new Response('Not Found', { status: 404 }),
  });
  ck('callOpenCodeV2Provider returns unsupported=true on legacy Hub 404 without throwing',
    !res404.ok && res404.unsupported === true && res404.error.length > 0);
}

// Verify all 14 op helpers build exact controlled payloads
{
  const sentOps: Record<string, unknown>[] = [];
  const okFetch = async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}'));
    sentOps.push(body);
    return new Response(JSON.stringify({ ok: true, request_id: 'r_ok', status: 'succeeded', result: {} }), { status: 200 });
  };
  await listOpenCodeV2Integrations(CFG, 'n1', { fetchImpl: okFetch });
  await getOpenCodeV2Integration(CFG, 'n1', 'openai', { fetchImpl: okFetch });
  await connectOpenCodeV2Key(CFG, 'n1', { integrationID: 'deepseek', key: 'sk-test-123', label: 'Work' }, { fetchImpl: okFetch });
  await connectOpenCodeV2Key(CFG, 'n1', { integrationID: 'deepseek', secretKeyRef: 'DEEPSEEK_API_KEY', label: 'Vault' }, { fetchImpl: okFetch });
  await startOpenCodeV2OAuth(CFG, 'n1', { integrationID: 'openai', methodID: 'chatgpt' }, { fetchImpl: okFetch });
  await pollOpenCodeV2OAuthStatus(CFG, 'n1', { integrationID: 'openai', attemptID: 'att_1' }, { fetchImpl: okFetch });
  await completeOpenCodeV2OAuth(CFG, 'n1', { integrationID: 'openai', attemptID: 'att_1', code: '123456' }, { fetchImpl: okFetch });
  await cancelOpenCodeV2OAuth(CFG, 'n1', { integrationID: 'openai', attemptID: 'att_1' }, { fetchImpl: okFetch });
  await startOpenCodeV2Command(CFG, 'n1', { integrationID: 'xai', methodID: 'cli' }, { fetchImpl: okFetch });
  await pollOpenCodeV2CommandStatus(CFG, 'n1', { integrationID: 'xai', attemptID: 'cmd_1' }, { fetchImpl: okFetch });
  await cancelOpenCodeV2Command(CFG, 'n1', { integrationID: 'xai', attemptID: 'cmd_1' }, { fetchImpl: okFetch });
  await listOpenCodeV2Credentials(CFG, 'n1', { fetchImpl: okFetch });
  await renameOpenCodeV2Credential(CFG, 'n1', { credentialID: 'c1', label: 'Primary' }, { fetchImpl: okFetch });
  await activateOpenCodeV2Credential(CFG, 'n1', { credentialID: 'c1' }, { fetchImpl: okFetch });
  await deleteOpenCodeV2Credential(CFG, 'n1', { credentialID: 'c1' }, { fetchImpl: okFetch });

  const ops = sentOps.map(x => x.op);
  ck('all 14 controlled provider ops serialize exact contract op names and fields',
    ops.length === 15
    && ops.includes('list_integrations')
    && ops.includes('get_integration')
    && ops.includes('connect_key')
    && ops.includes('oauth_start')
    && ops.includes('oauth_status')
    && ops.includes('oauth_complete')
    && ops.includes('oauth_cancel')
    && ops.includes('command_start')
    && ops.includes('command_status')
    && ops.includes('command_cancel')
    && ops.includes('list_credentials')
    && ops.includes('rename_credential')
    && ops.includes('activate_credential')
    && ops.includes('delete_credential')
    && sentOps[2]?.key === 'sk-test-123' && !('secretKeyRef' in sentOps[2]!)
    && sentOps[3]?.secretKeyRef === 'DEEPSEEK_API_KEY' && !('key' in sentOps[3]!));
}

// ── 2. 332+ Provider search & popular-first ranking ──
{
  const many: OpenCodeV2IntegrationSummary[] = [
    ...Array.from({ length: 330 }, (_, i) => ({
      id: `zzz-provider-${String(i).padStart(3, '0')}`,
      name: `ZProvider ${i}`,
      methods: [{ type: 'key' as const }],
    })),
    { id: 'alibaba-cn', name: 'Alibaba Cloud DashScope', methods: [{ type: 'key' }] },
    { id: 'openai', name: 'OpenAI', methods: [{ type: 'key' }, { type: 'oauth', id: 'chatgpt', label: 'ChatGPT Plus/Pro' }] },
    { id: 'deepseek', name: 'DeepSeek', methods: [{ type: 'key' }] },
    { id: 'moonshotai', name: 'Kimi (Moonshot)', methods: [{ type: 'key' }] },
  ];
  const allSorted = filterAndSortIntegrations(many, '');
  const zhSearch = filterAndSortIntegrations(many, '阿里云');
  const kimiSearch = filterAndSortIntegrations(many, 'kimi');
  ck('332+ catalog pins popular providers (DeepSeek/OpenAI/Alibaba/Kimi) at top and supports Chinese alias search',
    allSorted.length === 334
    && allSorted[0]?.id === 'deepseek'
    && allSorted[1]?.id === 'openai'
    && zhSearch.some(p => p.id === 'alibaba-cn')
    && kimiSearch.some(p => p.id === 'moonshotai'));
}

// ── 3. Dynamic Form.Fields (OpenCodeV2FormSpec) validation + OpenCodeV2AnswerMap scalar check + Key/Vault mutual exclusion ──
{
  const fields = extractMethodFormFields({
    type: 'key',
    form: {
      fields: [
        { name: 'resourceName', label: 'Resource Name', type: 'string', required: true, placeholder: 'my-azure', defaultValue: 'default-azure' },
        { name: 'timeoutSec', label: 'Timeout', type: 'integer', defaultValue: 30 },
        { name: 'temperature', label: 'Scale', type: 'number', defaultValue: 1.5 },
        { name: 'useGov', label: 'Gov Cloud', type: 'boolean', defaultValue: true },
        { name: 'region', label: 'Region', type: 'select', required: true, options: [{ value: 'us-east', label: 'US East' }, { value: 'eu-west', label: 'EU West' }] },
        { name: 'scopes', label: 'Scopes', type: 'multiselect', required: true, defaultValue: 'chat', options: [{ value: 'chat', label: 'Chat' }, { value: 'embed', label: 'Embed' }] },
        { key: 'legacySecret', title: 'Legacy Secret', secret: true, default: 'seed' } as any,
      ],
    },
  });
  const initVals = initialFormValues(fields);
  ck('OpenCodeV2FormSpec object wrapper extracts fields, normalizes key/title aliases, secret flag & backfills defaultValue',
    fields.length === 7
    && initVals.resourceName === 'default-azure'
    && initVals.timeoutSec === '30'
    && initVals.temperature === '1.5'
    && initVals.useGov === true
    && JSON.stringify(initVals.scopes) === JSON.stringify(['chat'])
    && fields[6]!.name === 'legacySecret'
    && fields[6]!.label === 'Legacy Secret'
    && fields[6]!.secret === true
    && initVals.legacySecret === 'seed');

  const bad = validateAndBuildFormAnswer(fields, { ...initVals, resourceName: '', scopes: [] });
  const good = validateAndBuildFormAnswer(fields, {
    ...initVals,
    resourceName: 'acme-openai',
    timeoutSec: '45',
    temperature: '1.25',
    useGov: true,
    region: 'us-east',
    scopes: ['chat', 'embed'],
  });
  const badInt = validateAndBuildFormAnswer(fields, {
    ...initVals,
    resourceName: 'acme-openai',
    timeoutSec: '45.5',
    region: 'us-east',
    scopes: ['chat'],
  });
  const allScalars = good.ok
    && Object.values(good.answer).every(v => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean');
  ck('dynamic Form.Fields validates all types and serializes multiselect to scalar string matching OpenCodeV2AnswerMap',
    !bad.ok && Boolean(bad.errors.resourceName) && Boolean(bad.errors.region) && Boolean(bad.errors.scopes)
    && !badInt.ok && Boolean(badInt.errors.timeoutSec)
    && good.ok
    && allScalars
    && good.answer.resourceName === 'acme-openai'
    && good.answer.timeoutSec === 45
    && good.answer.temperature === 1.25
    && good.answer.useGov === true
    && good.answer.region === 'us-east'
    && good.answer.scopes === 'chat,embed');

  const manualPayload = buildConnectKeyPayload({
    integrationID: 'azure',
    source: 'manual',
    apiKey: 'sk-live-secret',
    secretKeyRef: 'SHOULD_BE_IGNORED',
    label: 'Prod Azure',
    fields: [{ name: 'resourceName', type: 'string', required: true }],
    formValues: { resourceName: 'acme' },
  });
  const vaultPayload = buildConnectKeyPayload({
    integrationID: 'azure',
    source: 'vault',
    apiKey: 'SHOULD_BE_IGNORED',
    secretKeyRef: 'AZURE_OPENAI_KEY',
    label: 'Vault Azure',
    fields: [{ name: 'resourceName', type: 'string', required: true }],
    formValues: { resourceName: 'acme' },
  });
  ck('buildConnectKeyPayload enforces strict mutual exclusion between manual key and Hub Vault secretKeyRef',
    manualPayload.ok && manualPayload.payload.key === 'sk-live-secret' && !('secretKeyRef' in manualPayload.payload)
    && vaultPayload.ok && vaultPayload.payload.secretKeyRef === 'AZURE_OPENAI_KEY' && !('key' in vaultPayload.payload));
}

// ── 4. OAuth / Command state machine & countdown ──
{
  const now = 1_700_000_000_000;
  const pendingCode = authFlowFromAttempt({
    attemptID: 'a1',
    status: 'pending',
    url: 'https://auth.example/device',
    instructions: 'Enter code ABCD-1234',
    mode: 'code',
    expiresAt: new Date(now + 125_000).toISOString(),
  }, now);
  const expired = authFlowFromAttempt({
    attemptID: 'a2',
    status: 'pending',
    expiresAt: new Date(now - 5_000).toISOString(),
  }, now);
  const done = authFlowFromAttempt({ attemptID: 'a3', status: 'completed' }, now);
  ck('OAuth/Command state machine computes needsCodeInput, polling, countdown & expiry cleanly',
    pendingCode.phase === 'pending' && pendingCode.needsCodeInput === true && pendingCode.shouldPoll === true && pendingCode.remainingSec === 125 && formatCountdown(125) === '02:05'
    && expired.phase === 'expired' && expired.shouldPoll === false
    && done.phase === 'completed' && done.isTerminal === true && done.shouldPoll === false);
}

// ── 5. Multi-account projection & catalog refresh helper ──
{
  const groups = connectedIntegrationsWithCredentials(
    [{ id: 'deepseek', name: 'DeepSeek', methods: [{ type: 'key' }], connections: [{ id: 'c1', label: 'Personal', method: 'key', active: true }] }],
    [
      { id: 'c1', integrationID: 'deepseek', label: 'Personal', methodType: 'key', active: true, secret: 'LEAK_MUST_STRIP' } as any,
      { id: 'c2', integrationID: 'deepseek', label: 'Company', methodType: 'key', active: false },
    ],
  );
  const snap = catalogSnapshotFromProviderResult({
    models: [{ providerId: 'deepseek', id: 'deepseek-reasoner' }],
  });
  ck('multi-account grouping exposes only safe credential metadata (zero secret leak) & parses catalog snapshot',
    groups.length === 1
    && groups[0]!.credentials.length === 2
    && !('secret' in (groups[0]!.credentials[0] as Record<string, unknown>))
    && snap !== null && snap.models?.length === 1);

  const degArr = formatDegradedNotice(['provider', 'model']);
  const degEmpty = formatDegradedNotice([]);
  const degBool = formatDegradedNotice(true);
  const degFalse = formatDegradedNotice(false);
  ck('formatDegradedNotice renders specific degraded scopes for non-empty array and supports legacy boolean',
    degArr !== null && degArr.includes('Provider 目录') && degArr.includes('模型目录')
    && degEmpty === null
    && degBool !== null
    && degFalse === null);
}

// ── 6. Dual-entry UI & security wiring guards ──
{
  const root = join(import.meta.dir, '..');
  const paletteSrc = readFileSync(join(root, 'src/ComposerModelPalette.tsx'), 'utf8');
  const chatSrc = readFileSync(join(root, 'src/ChatScreen.tsx'), 'utf8');
  const detailSrc = readFileSync(join(root, 'src/NodeDetailScreen.tsx'), 'utf8');
  const daemonSecSrc = readFileSync(join(root, 'src/NodeDaemonProviderSection.tsx'), 'utf8');
  const panelSrc = readFileSync(join(root, 'src/OpenCodeV2ProviderPanel.tsx'), 'utf8');

  ck('ComposerModelPalette renders OpenCode V2 provider shortcut & mounts OpenCodeV2ProviderModal',
    paletteSrc.includes('model-palette-opencode-provider')
    && paletteSrc.includes('OpenCodeV2ProviderModal')
    && chatSrc.includes('onProviderChanged'));

  ck('NodeDetailScreen & NodeDaemonProviderSection embed OpenCodeV2ProviderPanel for OpenCode V2 nodes',
    detailSrc.includes('OpenCodeV2ProviderPanel')
    && detailSrc.includes('isOpenCodeV2Node(node)')
    && daemonSecSrc.includes('OpenCodeV2ProviderPanel'));

  ck('OpenCodeV2ProviderPanel clears API key input after submit, uses secureTextEntry & DialogFrame',
    panelSrc.includes('secureTextEntry')
    && panelSrc.includes("setApiKey('')")
    && panelSrc.includes('<DialogFrame')
    && panelSrc.includes('fetchHubSecrets')
    && panelSrc.includes('activateOpenCodeV2Credential')
    && panelSrc.includes('renameOpenCodeV2Credential')
    && panelSrc.includes('deleteOpenCodeV2Credential'));
}

console.log(`\n${passed}/${total} passed`);
if (passed !== total) process.exit(1);
