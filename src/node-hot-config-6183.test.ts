// #6183 — 节点信息「模型与运行时」子页统一热配置能力判据（对齐聊天底栏 codex/grok 热切）单测。
// @ts-expect-error app tsconfig 不带 node 类型；运行时由 bun 提供。
import { readFileSync } from 'node:fs';
import { formatHotEffortLabel, resolveNodeHotConfig } from './node-hot-config';
import { afterPollReasoning } from './node-codex-reasoning';
import { modelControlAvailability } from './node-model-change';

let passed = 0;
let total = 0;
const failures: string[] = [];
function ck(name: string, ok: boolean, detail?: string) {
  total++;
  if (ok) passed++;
  else failures.push(`${name}${detail ? ` (${detail})` : ''}`);
}

const NINE_CODEX_MODELS = [
  'gpt-5.4',
  'gpt-5.4-mini',
  'gpt-5.3-codex',
  'gpt-5.3-codex-spark',
  'gpt-5.2-codex',
  'gpt-5.2',
  'gpt-5.1-codex-max',
  'gpt-5.1-codex',
  'gpt-5.1-codex-mini',
];

// 1. 手动启动的 codex-app-server-sdk（通信牛实机场景：config_update_capable=false, codex_hot_config_capable=true）
{
  const node = {
    runtime: 'codex-app-server-sdk',
    model: 'gpt-5.4',
    codex_hot_config_capable: true,
    codex_models: NINE_CODEX_MODELS,
    codex_model_efforts: ['gpt-5.4=low,medium,high,xhigh'],
  };
  const view = {
    runtime: 'codex-app-server-sdk',
    config_revision: 4,
    model: 'gpt-5.4',
    model_effective: 'gpt-5.4',
    config_update_capable: false,
    codex_hot_config_capable: true,
    flags: { modelReasoningEffort: 'high' },
  };
  const hot = resolveNodeHotConfig({ node, view, v2: false });
  const avail = modelControlAvailability(view, { hotModel: hot.hotModel });

  ck('hand-started codex-app-server-sdk with codex_hot_config_capable=true unlocks hot model switch',
    hot.isCodex
    && hot.codexHotCapable
    && hot.hotModel
    && hot.hotApplyKind === 'codex'
    && avail.enabled
    && !avail.hint.includes('不是由 anet 启动器托管'));

  ck('codex-app-server-sdk surfaces all 9 reported live Codex models and per-model efforts',
    hot.reportedModels.length === 9
    && hot.reportedModels[0] === 'gpt-5.4'
    && hot.effortChannel === 'codex'
    && hot.effortHotCapable
    && hot.currentEffort === 'high'
    && JSON.stringify(hot.effortOptions) === JSON.stringify(['low', 'medium', 'high', 'xhigh']));

  ck('codex-app-server-sdk hints explicitly state 支持热切换（不重启）',
    hot.modelActionHint.includes('支持热切换（不重启）')
    && !!hot.catalogNote && hot.catalogNote.includes('9 个') && hot.catalogNote.includes('支持热切换（不重启）')
    && hot.sectionHint(true).includes('支持热切换（不重启）')
    && hot.sectionHint(false).includes('支持热切换（不重启）'));
}

// 2. codex_hot_config_capable 仅在 node.config_snapshot 或 codex-app-server 上报时同样识别
{
  const hotSnap = resolveNodeHotConfig({
    node: {
      runtime: 'codex-app-server',
      model: 'gpt-5.3-codex',
      config_snapshot: { codex_hot_config_capable: true, flags: { modelReasoningEffort: 'xhigh' } },
    },
    view: { config_revision: 1, model: 'gpt-5.3-codex', config_update_capable: false },
  });
  ck('codex-app-server recognizes codex_hot_config_capable from config_snapshot even when config_update_capable=false',
    hotSnap.codexHotCapable
    && hotSnap.hotModel
    && hotSnap.effortChannel === 'codex'
    && hotSnap.currentEffort === 'xhigh'
    && modelControlAvailability({ config_revision: 1, model: 'gpt-5.3-codex', config_update_capable: false }, { hotModel: hotSnap.hotModel }).enabled);
}

// 3. 手动启动的 grok-sdk & grok-build-acp（config_update_capable=false, grok_hot_config_capable=true）
{
  for (const rt of ['grok-sdk', 'grok-build-acp'] as const) {
    const node = {
      runtime: rt,
      model: 'grok-4.6',
      grok_hot_config_capable: true,
      grok_models: ['grok-4.6', 'grok-4.5', 'grok-4.7-build-fast'],
      grok_model_efforts: ['grok-4.6=low,medium,high,xhigh'],
    };
    const view = {
      runtime: rt,
      config_revision: 2,
      model: 'grok-4.6',
      model_effective: 'grok-4.6',
      config_update_capable: false,
      grok_hot_config_capable: true,
      flags: { modelReasoningEffort: 'medium' },
    };
    const hot = resolveNodeHotConfig({ node, view });
    const avail = modelControlAvailability(view, { hotModel: hot.hotModel });
    ck(`hand-started ${rt} with grok_hot_config_capable=true unlocks hot model & effort`,
      hot.isGrok
      && hot.grokHotConfigCapable
      && hot.grokHotModelCapable
      && hot.hotModel
      && hot.hotApplyKind === 'grok'
      && avail.enabled
      && JSON.stringify(hot.reportedModels) === JSON.stringify(['grok-4.6', 'grok-4.5', 'grok-4.7-build-fast'])
      && hot.effortChannel === 'grok'
      && hot.effortHotCapable
      && hot.currentEffort === 'medium'
      && JSON.stringify(hot.effortOptions) === JSON.stringify(['low', 'medium', 'high', 'xhigh'])
      && hot.modelActionHint.includes('支持热切换（不重启）')
      && !!hot.catalogNote && hot.catalogNote.includes('Grok'));
  }

  // grok-build-cli（共存 CLI）不误放开热切
  const cliHot = resolveNodeHotConfig({
    node: { runtime: 'grok-build-cli', model: 'grok-4.6', grok_hot_config_capable: true },
    view: { runtime: 'grok-build-cli', config_revision: 1, model: 'grok-4.6', config_update_capable: false },
  });
  ck('grok-build-cli stays fail-closed (not ACP hot-capable)',
    cliHot.isGrok && !cliHot.hotModel && cliHot.effortChannel === 'unsupported');
}

// 4. 不支持热切且非托管的老节点保持原降级提示；OpenCode V2 保持原契约
{
  const legacyCodex = resolveNodeHotConfig({
    node: { runtime: 'codex-app-server-sdk', model: 'gpt-5.2' },
    view: { runtime: 'codex-app-server-sdk', config_revision: 1, model: 'gpt-5.2', config_update_capable: false, codex_hot_config_capable: false },
  });
  const legacyAvail = modelControlAvailability(
    { config_revision: 1, model: 'gpt-5.2', config_update_capable: false },
    { hotModel: legacyCodex.hotModel },
  );
  ck('legacy non-hot non-managed codex-app-server-sdk keeps original disabled hint',
    !legacyCodex.hotModel
    && !legacyAvail.enabled
    && legacyAvail.hint.includes('不是由 anet 启动器托管')
    && legacyCodex.effortChannel === 'unsupported'
    && !legacyCodex.modelActionHint.includes('支持热切换'));

  const legacyGrok = resolveNodeHotConfig({
    node: { runtime: 'grok-sdk', model: 'grok-4.6' },
    view: { runtime: 'grok-sdk', config_revision: 1, model: 'grok-4.6', config_update_capable: false, grok_hot_config_capable: false },
  });
  ck('legacy non-hot non-managed grok-sdk keeps original disabled gate',
    !legacyGrok.hotModel && legacyGrok.effortChannel === 'unsupported');

  const legacyClaude = resolveNodeHotConfig({
    node: { runtime: 'claude-code-cli', model: 'claude-sonnet-4-6' },
    view: { runtime: 'claude-code-cli', config_revision: 1, model: 'claude-sonnet-4-6', config_update_capable: true },
  });
  ck('managed claude-code-cli keeps restart apply hint and unsupported effort channel',
    !legacyClaude.hotModel && legacyClaude.hotApplyKind === 'restart' && legacyClaude.effortChannel === 'unsupported'
    && legacyClaude.modelActionHint.includes('重启一次'));

  const ocV2 = resolveNodeHotConfig({
    node: { runtime: 'opencode-sdk', model: 'opencode/mimo-v2.6-flash-free' },
    view: { runtime: 'opencode-sdk', config_revision: 2, model: 'opencode/mimo-v2.6-flash-free', config_update_capable: false },
    v2: true,
  });
  ck('OpenCode V2 keeps hotModel=true and opencode effort channel (modelVariant)',
    ocV2.hotModel && ocV2.hotApplyKind === 'opencode-v2' && ocV2.effortChannel === 'opencode');
}

// 5. 档位标签格式化
ck('formatHotEffortLabel maps known tiers to Chinese labels and preserves unknown values',
  formatHotEffortLabel('low') === '低'
  && formatHotEffortLabel('xhigh') === '极高'
  && formatHotEffortLabel('custom-tier') === 'custom-tier');

// 6. 源码接线护栏（Windows CRLF 兼容）
{
  const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  const modelSrc = read('./NodeModelSection.tsx');
  const detailSrc = read('./NodeDetailScreen.tsx');
  const reasoningSrc = read('./NodeCodexReasoningSection.tsx');
  const selectorSrc = read('./CodexEffortSelector.tsx');
  const executionSrc = read('./NodeCodexExecutionSection.tsx');

  ck('NodeModelSection consumes resolveNodeHotConfig, unlocks hotModel, and renders >=44x44 effort chips without opacity drop',
    modelSrc.includes('resolveNodeHotConfig(')
    && modelSrc.includes('{ hotModel: hotCfg.hotModel }')
    && modelSrc.includes('testID={`node-effort-chip-${effort}`}')
    && modelSrc.includes('minHeight: 44,')
    && modelSrc.includes('minWidth: 44,')
    && modelSrc.includes('testID="node-effort-hot-badge"')
    && modelSrc.includes('testID="node-model-apply-hint"')
    && modelSrc.includes('testID="node-model-reported-catalog-note"'));

  ck('NodeDetailScreen mounts Codex execution/reasoning sections for codex-app-server-sdk and keeps exact NodeModelSection signature',
    detailSrc.includes("node.runtime === 'codex-app-server' || node.runtime === 'codex-app-server-sdk' || node.runtime === 'codex-sdk'")
    && detailSrc.includes('{node && !daemonProviderNodeRuntime(node.runtime) ? <NodeModelSection cfg={effectiveCfg} node={node} runtimeVersion={s.version} />')
    && detailSrc.includes('.sectionHint(readOnly)'));

  ck('NodeCodexReasoningSection recognizes config_snapshot codex_hot_config_capable, hot polling, >=44x44 hit boxes, and AA contrast',
    reasoningSrc.includes('codex_hot_config_capable === true')
    && reasoningSrc.includes('下一轮对话生效，正在执行的任务不变')
    && reasoningSrc.includes("res.apply_mode === 'hot' : codexHotCapable")
    && reasoningSrc.includes('afterSubmit(effort, view.config_revision, res, current, { hot })')
    && reasoningSrc.includes('<CodexEffortSelector')
    && reasoningSrc.includes('hot={codexHotCapable}')
    && selectorSrc.includes('minHeight: 44,')
    && selectorSrc.includes('minWidth: 44,')
    && selectorSrc.includes('pickAccessibleColor(colors.accent, colors.tonalBg, 4.5,'));

  ck('NodeCodexExecutionSection avoids false 无法远程改模型 hint on codex_hot_config_capable non-managed nodes',
    executionSrc.includes('codex_hot_config_capable === true')
    && executionSrc.includes('仅支持模型与思考档位热切换；执行权限需在节点所在机器配置'));

  // 7. Codex 思考程度热切轮询（无需 revision 抬高也能在读回匹配时 applied；非热切仍需 revision 抬高）
  const hotPhase = { kind: 'restarting' as const, requested: 'xhigh', baseRevision: 4, polls: 0, hot: true };
  ck('afterPollReasoning(hot) applies when readback flag matches even without revision bump',
    afterPollReasoning(hotPhase, {
      config_revision: 4,
      model: 'gpt-5.4',
      flags: { modelReasoningEffort: 'xhigh' },
      config_update_capable: false,
    }).kind === 'applied');
  const nonHotPhase = { kind: 'restarting' as const, requested: 'xhigh', baseRevision: 4, polls: 0 };
  ck('afterPollReasoning(non-hot) still waits for revision bump',
    afterPollReasoning(nonHotPhase, {
      config_revision: 4,
      model: 'gpt-5.4',
      flags: { modelReasoningEffort: 'xhigh' },
      config_update_capable: true,
    }).kind === 'restarting');
}

if (failures.length) {
  for (const f of failures) console.error(`FAIL: ${f}`);
  console.log(`\n${passed}/${total} passed`);
  process.exit(1);
}
console.log(`node-hot-config-6183: ${passed}/${total} passed`);
