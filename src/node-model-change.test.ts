import { readFileSync } from 'node:fs';
import { afterPoll, afterSubmit, modelChangeDiag, recheckAfterTimeout, modelControlAvailability, phaseText, validateModelId, RESTART_MAX_POLLS, RESTART_POLL_MS, modelChips, catalogHint, modelNotOnMachineNote, filterModels, groupCountLabel, providerGroupSummary,
  orderGroupsByCurrent,
  groupCountLabelFor,
} from './node-model-change';
import { RUNTIME_MODEL_SUGGESTIONS, suggestedModels } from './runtime-catalog';

let passed = 0, total = 0;
const check = (name: string, ok: boolean) => { total++; if (ok) { passed++; console.log('✅', name); } else { console.error('❌', name); } };

// validator
check('empty / whitespace-only model id rejected', !validateModelId('').ok && !validateModelId('   ').ok);
check('inner whitespace rejected', !validateModelId('opencode/mimo v2').ok);
check('provider/model form accepted and trimmed', (() => { const v = validateModelId('  opencode/mimo-v2.6-flash-free '); return v.ok && v.model === 'opencode/mimo-v2.6-flash-free'; })());

// availability (three states)
check('no config endpoint (null) disables with upgrade hint', !modelControlAvailability(null).enabled && modelControlAvailability(null).hint.includes('升级'));
check('capable=false disables and points at anet node edit', (() => { const a = modelControlAvailability({ config_revision: 0, model: 'x', config_update_capable: false }); return !a.enabled && a.hint.includes('anet node edit'); })());
check('capable=true enables', modelControlAvailability({ config_revision: 0, model: 'x', config_update_capable: true }).enabled);

// submit outcomes
check('ok submit → restarting from base revision', (() => { const p = afterSubmit('m2', 3, { ok: true }); return p.kind === 'restarting' && p.baseRevision === 3 && p.polls === 0; })());
check('409 → conflict', afterSubmit('m2', 3, { ok: false, conflict: true, error: 'revision' }).kind === 'conflict');
check('other failure → error with message', (() => { const p = afterSubmit('m2', 3, { ok: false, error: 'boom' }); return p.kind === 'error' && p.message === 'boom'; })());

// polling
const restarting = { kind: 'restarting' as const, requested: 'm2', baseRevision: 3, polls: 0 };
check('revision bumped + model matches → applied', afterPoll(restarting, { config_revision: 4, model: 'm2', model_effective: 'm2', config_update_capable: true } as any).kind === 'applied');
check('revision bumped but model differs → still restarting', afterPoll(restarting, { config_revision: 4, model: 'm1', model_effective: 'm1', config_update_capable: true } as any).kind === 'restarting');
check('same revision with requested model → still restarting (hub not yet finalized)', afterPoll(restarting, { config_revision: 3, model: 'm2', model_effective: 'm2', config_update_capable: true } as any).kind === 'restarting');
// 2026-11-05 通信欧2号:热变更(v2 纯 model)Hub 已 applied、客户端却等到 90s 超时(假超时)。
check('hot: revision unchanged but model already target → applied (no false 90s timeout)',
  afterPoll(restarting, { config_revision: 3, model: 'm2', model_effective: 'm2', config_update_capable: true } as any, undefined, { hot: true }).kind === 'applied');
check('hot: still not applied while the node reports the old model',
  afterPoll(restarting, { config_revision: 3, model: 'm1', model_effective: 'm1', config_update_capable: true } as any, undefined, { hot: true }).kind === 'restarting');
check('non-hot keeps requiring a bumped revision even if model matches',
  afterPoll(restarting, { config_revision: 3, model: 'm2', model_effective: 'm2', config_update_capable: true } as any).kind === 'restarting');
check('hot phase text says "等节点确认新模型", not "重启"(it does not restart)',
  phaseText({ kind: 'restarting', requested: 'm2', baseRevision: 3, polls: 2, hot: true }).includes('确认新模型')
  && !phaseText({ kind: 'restarting', requested: 'm2', baseRevision: 3, polls: 2, hot: true }).includes('重启'));
check('afterSubmit carries the hot flag into the restarting phase',
  (() => { const p = afterSubmit('m2', 3, { ok: true }, 'm1', { hot: true }); return p.kind === 'restarting' && p.hot === true; })());

check('read failure counts as a poll, never as applied', (() => { const p = afterPoll(restarting, null); return p.kind === 'restarting' && p.polls === 1; })());
check(`timeout after ${RESTART_MAX_POLLS} polls`, (() => {
  let p = restarting as ReturnType<typeof afterPoll>;
  for (let i = 0; i < RESTART_MAX_POLLS; i++) { if (p.kind !== 'restarting') break; p = afterPoll(p, null); }
  return p.kind === 'timeout';
})());
// 超时后的「再检查一次」按钮(0.2.474):界面必须同时给「再检查一次」和「再下发一次」。
check('section 的 timeout 态同时给「再检查一次」与「再下发一次」',
  (() => {
    const src = readFileSync(new URL('./NodeModelSection.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
    return src.includes('testID="node-model-recheck"') && src.includes('testID="node-model-retry-timeout"')
      && src.includes('recheckAfterTimeout(before, v)');
  })());

// 超时后的「再检查一次」(0.2.474):读一次配置就能定论,不该逼用户重选。
check('recheck: node already on the requested model → applied (no re-submit)',
  recheckAfterTimeout({ kind: 'timeout', requested: 'm2', previous: 'm1', hot: true }, { config_revision: 3, model: 'm2', config_update_capable: true }).kind === 'applied');
check('recheck: still on the old model → back to restarting with a fresh window',
  (() => { const p = recheckAfterTimeout({ kind: 'timeout', requested: 'm2', hot: true }, { config_revision: 7, model: 'm1', config_update_capable: true }); return p.kind === 'restarting' && p.polls === 0 && p.baseRevision === 7 && p.hot === true; })());
check('recheck: unreadable config keeps the timeout state (never fakes success)',
  recheckAfterTimeout({ kind: 'timeout', requested: 'm2' }, null).kind === 'timeout');
check('timeout keeps previous/hot so a recheck can still show them',
  (() => { const p = afterPoll({ kind: 'restarting', requested: 'm2', baseRevision: 3, polls: RESTART_MAX_POLLS - 1, previous: 'm1', hot: true }, null); return p.kind === 'timeout' && p.previous === 'm1' && p.hot === true; })());

check('timeout text tells the user to check the node, not that it succeeded', phaseText({ kind: 'timeout', requested: 'm2' }).includes('没有以新模型回来'));
check('applied text names the model', phaseText({ kind: 'applied', model: 'm2' }).includes('m2'));

// runtime catalog == wizard table (single source enforced by test, not by import:
// the wizard's literal is itself pinned by wizard-runtimes.test.ts)
const wiz = readFileSync(new URL('./CreateNodeWizardScreen.tsx', import.meta.url), 'utf8');
const table = wiz.slice(wiz.indexOf('const RUNTIMES'), wiz.indexOf('const PERMISSION_MODES'));
for (const [id, models] of Object.entries(RUNTIME_MODEL_SUGGESTIONS)) {
  const line = table.split('\n').find((l: string) => l.includes(`id: '${id}'`)) ?? '';
  const m = line.match(/models: \[([^\]]*)\]/);
  const wizModels = m ? m[1].split(',').map((s: string) => s.trim().replace(/^'|'$/g, '')).filter(Boolean) : null;
  check(`catalog for ${id} equals wizard table`, wizModels !== null && JSON.stringify(wizModels) === JSON.stringify(models));
}
check('unknown runtime suggests nothing (custom id still allowed)', suggestedModels('nope').length === 0 && suggestedModels(null).length === 0);

// wiring contracts
const api = readFileSync(new URL('./api.ts', import.meta.url), 'utf8');
check('api reads GET /api/nodes/:id/config and treats 404 as no endpoint', api.includes('/api/nodes/${encodeURIComponent(nodeId)}/config') && api.includes('if (res.status === 404 || res.status === 501) return null;'));
check('api calls update_node_config with base_revision and patch fields', api.includes("name: 'update_node_config'") && api.includes('base_revision: req.baseRevision') && api.includes('req.patch.model') && api.includes('req.patch.flags'));
check('api maps HTTP 409 to conflict', api.includes('if (res.status === 409) return { ok: false, conflict: true'));
const section = readFileSync(new URL('./NodeModelSection.tsx', import.meta.url), 'utf8');
check('section polls fetchNodeConfig while restarting and applies afterPoll', section.includes('fetchNodeConfig(cfg, node.node_id)') && section.includes('afterPoll('));
check('section disables the control from modelControlAvailability and shows its hint', section.includes('modelControlAvailability(') && section.includes('availability.hint'));
check('section offers suggested models plus a custom id input', section.includes('suggestedModels(') && section.includes('TextInput'));
const detail = readFileSync(new URL('./NodeDetailScreen.tsx', import.meta.url), 'utf8');
check('known node mounts daemon Provider control for co-presence and legacy model control for other runtimes',
  detail.includes('{node && !daemonProviderNodeRuntime(node.runtime) ? <NodeModelSection cfg={effectiveCfg} node={node} runtimeVersion={s.version} />')
  && detail.includes('{showModelInfo && node && daemonProviderNodeRuntime(node.runtime) ? (')
  && detail.includes('<NodeDaemonProviderSection cfg={effectiveCfg} node={node}'));

// stale-catalog resilience (2026-09-23: mimo-v2.5-free withdrawn from OpenCode Zen while still listed)
check('catalog no longer lists the withdrawn opencode/mimo-v2.5-free', !Object.values(RUNTIME_MODEL_SUGGESTIONS).flat().includes('opencode/mimo-v2.5-free'));
check('catalog lists the live-verified opencode/mimo-v2.6-flash-free first for opencode-cli', suggestedModels('opencode-cli')[0] === 'opencode/mimo-v2.6-flash-free');
check('a current model absent from the catalog is still rendered (prepended)', JSON.stringify(modelChips(['a/b', 'c/d'], 'x/y')) === JSON.stringify(['x/y', 'a/b', 'c/d']));
check('a current model present in the catalog is not duplicated', JSON.stringify(modelChips(['a/b', 'c/d'], 'c/d')) === JSON.stringify(['a/b', 'c/d']));
check('no current model → chips are exactly the catalog', JSON.stringify(modelChips(['a/b'], null)) === JSON.stringify(['a/b']) && JSON.stringify(modelChips(['a/b'], '  ')) === JSON.stringify(['a/b']));
check('empty catalog with a current model still shows that model', JSON.stringify(modelChips([], 'p/m')) === JSON.stringify(['p/m']));
check('opencode-cli gets the lagging-catalog hint; others get none', catalogHint('opencode-cli') !== null && catalogHint('opencode-cli')!.includes('OpenCode Zen') && catalogHint('claude-agent-sdk') === null && catalogHint(null) === null);
check('section renders chips via modelChips and shows the catalog hint', section.includes('modelChips(') && section.includes('catalogHint('));
check('a model the machine does not report gets a warning', (modelNotOnMachineNote('grok-4.7', ['grok-4.6', 'grok-4.5']) || '').includes('grok-4.7'));
check('a model the machine reports gets no warning', modelNotOnMachineNote('grok-4.6', ['grok-4.6', 'grok-4.5']) === null);
check('no catalog or no model → no warning', modelNotOnMachineNote('grok-4.7', []) === null && modelNotOnMachineNote(null, ['a/b']) === null && modelNotOnMachineNote('   ', ['a/b']) === null);
check('section shows the not-on-machine warning', section.includes('modelNotOnMachineNote('));
// 模型筛选(admin 2026-10-31:几十个模型一屏放不下,要能敲几个字找)
const catalogBig = ['opencode/go-a', 'opencode/go-b', 'anthropic/claude-x', 'openai/gpt-y'];
check('空查询返回全部模型', JSON.stringify(filterModels(catalogBig, '')) === JSON.stringify(catalogBig));
check('只有空格也当空查询', filterModels(catalogBig, '   ').length === 4);
check('按模型名子串筛选,大小写不敏感', JSON.stringify(filterModels(catalogBig, 'CLAUDE')) === JSON.stringify(['anthropic/claude-x']));
check('按 provider 名也能筛选', JSON.stringify(filterModels(catalogBig, 'opencode/')) === JSON.stringify(['opencode/go-a', 'opencode/go-b']));
check('没有匹配时返回空数组(界面给提示)', filterModels(catalogBig, 'zzz').length === 0);
check('筛选结果保持原顺序', JSON.stringify(filterModels(catalogBig, 'o')) === JSON.stringify(['opencode/go-a', 'opencode/go-b', 'anthropic/claude-x', 'openai/gpt-y']));
check('section 用 filterModels 渲染而不是直接摊开 chips', section.includes('filterModels(chips, filter)'));
check('section 有清除按钮与空结果提示', section.includes('node-model-filter-clear') && section.includes('node-model-filter-empty'));
// 分组计数与总览(2026-10-31:开了筛选之后「有几个」看不出来)
check('分组标题带数量', groupCountLabel({ provider: 'opencode', models: ['opencode/a', 'opencode/b'] }) === 'opencode · 2');
check('总览给出模型数与 Provider 数', providerGroupSummary([{ provider: 'a', models: ['a/1'] }, { provider: 'b', models: ['b/1', 'b/2'] }]) === '共 3 个模型 · 2 个 Provider');
check('没有模型时不出总览', providerGroupSummary([]) === null);
check('section 用 groupCountLabelFor 与总览渲染', section.includes('groupCountLabelFor(g, currentModel)') && section.includes('node-model-group-summary'));
// 2026-11-01 admin 截图:机器没上报模型清单时「建议」只剩「当前」一个 chip,点下去输入框还是空的
check('V2 目录为空时退回兄弟/内置候选(而不是只剩当前模型)', section.includes('v2 && v2Catalog.length > 0') && section.includes('suggestedModels(node.runtime)'));
check('退回内置候选时给出说明', section.includes('这台机器还没上报模型清单'));
check('点选 chip 后输入框显示所选模型', section.includes('value={custom.trim() ? custom : picked}'));
check('手输会清掉 chip 选中态', section.includes('setCustom(text); if (picked) setPicked(\'\')'));
check('opencode-cli 的内置候选不是空列表', suggestedModels('opencode-cli').length > 0);
// 读不到的目录要能手动再敲一次(2026-11-01:admin 那台机器目录一直没上报,只能退出重进)
check('退回内置候选时给「重新读取模型列表」入口', section.includes('node-model-catalog-retry') && section.includes('重新读取模型列表'));
check('重试入口是可点的按钮样式（不是一行小字）', section.includes('<Pressable testID="node-model-catalog-retry"') && section.includes('borderColor: colors.accent'));
check('重新读取靠计数触发 effect', section.includes('setCatalogAttempt((n) => n + 1)') && /catalogAttempt\b[,\]]/.test(section));
// 2026-11-01:本机没上报时,用同 runtime 兄弟节点的候选,而不是只有内置两个
check('复制诊断带上模型清单状态（reported/missing）', (() => { const d = readFileSync(new URL('./NodeDetailScreen.tsx', import.meta.url), 'utf8'); return d.includes('catalog=reported(') && d.includes("'catalog=missing'"); })());
check('复制诊断带上当前模型', (() => { const d = readFileSync(new URL('./NodeDetailScreen.tsx', import.meta.url), 'utf8'); return d.includes('model=${node.model}'); })());
check('复制诊断带上 agent-node 版本（.160 门槛这类判断要用）', (() => { const d = readFileSync(new URL('./NodeDetailScreen.tsx', import.meta.url), 'utf8'); return d.includes('agent=${s.version}'); })());
check('section 用 peerCatalogSources 兜底并记住台数', section.includes('peerCatalogSources(') && section.includes('setPeerNodes('));
check('提示里写明有几台节点报了候选', section.includes('其他 ${peers.nodes} 台节点报过的模型'));
check('兄弟候选要提示「本机未必装了同一个 Provider」', section.includes('本机未必装了同一个 Provider'));
check('退回兄弟候选时提示来源', section.includes('同 runtime 其他节点'));
check('有兄弟候选时不再显示内置候选说明', section.includes('usingPeerFallback'));
// RN 的 Text 不解析 markdown:提示文案里带 ** 会原样显示成星号(0.384 手滑过一次)
const uiStrings = section.split('\n').filter((l) => l.includes("setV2Note(\`") || l.includes('>{hint}<'));
check('面向用户的提示里没有 markdown 星号', !uiStrings.some((l) => l.includes('**')));
// 「已检查 N 次」用户读不出意义 → 改成等了几秒 / 最长几秒
check('重启中的提示是秒数而不是轮询计数', (() => { const t = phaseText({ kind: 'restarting', requested: 'a/b', baseRevision: 1, polls: 5 }); const waited = Math.round(5 * RESTART_POLL_MS / 1000); const limit = Math.round(RESTART_MAX_POLLS * RESTART_POLL_MS / 1000); return t.includes(`已等 ${waited}s`) && t.includes(`最长 ${limit}s`) && !t.includes('次)'); })());
// 一行说清「本机报没报模型清单」
check('读不到清单时自动再试一次（仅一次，20 秒）', section.includes('autoRetried.current') && section.includes('20000') && section.includes('setCatalogAttempt((n) => n + 1)'));
check('切节点时重置自动重试标记（否则新节点永不自动重试）', section.includes('autoRetried.current = false') && section.includes('}, [node.node_id])'));
check('卸载时清掉自动重试定时器', section.includes('if (retryTimer) clearTimeout(retryTimer)'));
check('当前 Provider 的分组标题带「当前」标记', (() => {
  const g = { provider: 'deepseek', models: ['deepseek/a', 'deepseek/b'] };
  return groupCountLabelFor(g, 'deepseek/a') === 'deepseek · 2 · 当前'
    && groupCountLabelFor(g, 'openai/gpt') === 'deepseek · 2'
    && groupCountLabelFor(g, 'no-slash') === 'deepseek · 2';
})());
check('模型区给诊断字段说明（gen/mode/catalog/agent/net/client）', section.includes('node-model-diag-legend') && section.includes('gen=代际') && section.includes('mode=共存/单飞') && section.includes('net=网络'));
check('opencode 系但代际未声明时给出提示（统一走 generationOf）', section.includes('node-model-gen-unset') && section.includes('generationUnset') && section.includes('generationOf(node)'));
check('选中但尚未生效的 chip 有可见标记 + a11y selected', section.includes("active ? ' ✓' : ''") && section.includes('accessibilityState={{ selected: active }}'));
check('点「当前」复制后给可见反馈（不然不知道复制没复制）',
  section.includes('setCurrentCopied(true)') && section.includes("currentCopied ? '（已复制）' : ''")
  && section.includes('setTimeout(() => setCurrentCopied(false), 1600)'));
check('生效后记住上一模型并给「切回」入口', (() => {
  const submitted = afterSubmit('deepseek/next', 5, { ok: true }, 'deepseek/old');
  if (submitted.kind !== 'restarting') return false;
  const applied = afterPoll(submitted, { config_revision: 6, model: 'deepseek/next', model_effective: 'deepseek/next' } as any);
  return applied.kind === 'applied' && applied.previous === 'deepseek/old' && section.includes('node-model-revert');
})());
check('切换生效后清空筛选（避免下次进来看不到新模型）',
  // 2026-11-08: V2 也走同一条观测窗口。提交后不再单次读回即判死，而是 afterSubmit
  // 进入 restarting，由 afterPoll 在 90s 内要求 model_effective === 目标才算 applied；
  // 生效那次仍然清空筛选。
  section.includes('afterSubmit(model, view.config_revision, res, currentModel, { hot: true })')
    && section.includes("if (next.kind === 'applied') setFilter('')"));
check('失败时给「再试一次」且先校验候选', section.includes('node-model-retry-error') && section.includes('validateModelId(candidate).ok') && section.includes('void submit()'));
check('超时后给出「再下发一次」且复用 applyModel', section.includes('node-model-retry-timeout') && section.includes('applyModel(phase.requested)') && section.includes('const applyModel = async'));
check('斜杠两侧的空白被吃掉（粘贴场景）', (() => {
  const a = validateModelId('deepseek / chat');
  const b = validateModelId(' deepseek/ chat ');
  const c = validateModelId('deep seek/chat');
  return a.ok && a.model === 'deepseek/chat' && b.ok && b.model === 'deepseek/chat' && !c.ok;
})());
check('当前模型所在 Provider 组排最前', (() => {
  const gs = [
    { provider: 'anthropic', models: ['anthropic/a'] },
    { provider: 'deepseek', models: ['deepseek/chat', 'deepseek/reasoner'] },
    { provider: 'openai', models: ['openai/gpt'] },
  ];
  const out = orderGroupsByCurrent(gs, 'deepseek/chat');
  return out.map(g => g.provider).join(',') === 'deepseek,anthropic,openai' && out[0].models.length === 2;
})());
check('当前模型没有 provider 前缀时分组顺序不变', (() => {
  const gs = [{ provider: 'a', models: [] }, { provider: 'b', models: [] }];
  return orderGroupsByCurrent(gs, 'plain-model').map(g => g.provider).join(',') === 'a,b'
    && orderGroupsByCurrent(gs, null).map(g => g.provider).join(',') === 'a,b';
})());
check('退回内置候选时手输框 placeholder 带当前 Provider', section.includes('inputPlaceholder') && section.includes('如 ${providerPrefix}/<模型名>'));
check('退回内置候选时提示当前 Provider 前缀', section.includes('node-model-provider-hint') && section.includes('可在下面手输'));
check('非 V2 节点说明「不上报清单，由本机配置决定」', section.includes('node-model-catalog-na') && section.includes('不上报模型清单'));
check('未上报时状态行指路「下方按钮可重试」', section.includes('下方按钮可立刻重试'));
check('section 显示模型清单状态行', section.includes('node-model-catalog-status') && section.includes('catalogStatusLine(v2Catalog.length, runtimeVersion)'));
check('点状态行会复制（含 node_id/runtime）', section.includes('setStringAsync(line)') && section.includes('node_id=${node.node_id}'));
// 0.486 诊断行
{
  const ctx = { nodeId: 'n_abc', runtime: 'opencode-cli', current: 'openai/gpt', target: 'anthropic/claude' };
  const timeout = modelChangeDiag({ kind: 'timeout', requested: 'anthropic/claude', hot: true }, ctx) ?? '';
  check('超时会给出诊断行', timeout.startsWith('model-change timeout'));
  check('诊断行带 node_id / runtime / from / target',
    timeout.includes('node_id=n_abc') && timeout.includes('runtime=opencode-cli')
    && timeout.includes('from=openai/gpt') && timeout.includes('target=anthropic/claude'));
  check('超时写明等了多久与热模式', timeout.includes('waited=') && timeout.includes('mode=hot'));
  const err = modelChangeDiag({ kind: 'error', message: 'boom\nsecond line' }, ctx) ?? '';
  check('错误把换行压成一行', err.startsWith('model-change error') && !err.includes('\n'));
  check('错误带 error= 段', err.includes('error=boom second line'));
  check('冲突也给诊断行', (modelChangeDiag({ kind: 'conflict' }, ctx) ?? '').startsWith('model-change conflict'));
  check('成功不需要诊断行', modelChangeDiag({ kind: 'applied', model: 'x' }, ctx) === null);
  check('进行中不需要诊断行', modelChangeDiag({ kind: 'restarting', requested: 'x', baseRevision: 1, polls: 0 }, ctx) === null);
  check('缺字段用 ? 占位而不是空段', (modelChangeDiag({ kind: 'conflict' }, {}) ?? '').includes('node_id=?'));
  check('诊断行不夹带 token/密钥字样', !/token|secret|password/i.test(err + timeout));
}

check('section 渲染可复制的诊断行（0.486）', section.includes('node-model-diag-copy') && section.includes('modelChangeDiag(phase'));
console.log(`node model change: ${passed}/${total} checks passed`);
if (passed !== total) process.exit(1);

// 2026-11-08 回归：V2 共存节点改模型是 apply_mode=restart（节点以新模型重启，
// 实测 5–45s）。组件曾在提交后只 reload 一次就判失败，于是必然报
// 「已接受，但生效模型未确认」—— 用户截图里那个 red。观测必须跨多次轮询，
// 中途读回旧值不算失败，只有真的读到目标 model_effective 才 applied。
{
  let p = afterSubmit('openai/gpt-6.1-terra', 7, { ok: true, update_id: 'cu_x' }, 'deepseek/deepseek-flash', { hot: true });
  check('V2 accepted change enters the observation window, never an immediate failure', p.kind === 'restarting');
  const oldView = { config_revision: 7, model: 'deepseek/deepseek-flash', model_effective: 'deepseek/deepseek-flash', config_update_capable: true } as any;
  let sawError = false;
  for (let i = 0; i < 5 && p.kind === 'restarting'; i++) {
    p = afterPoll(p as any, oldView);
    if (p.kind === 'error') sawError = true;
  }
  check('five polls of the old effective model are still in flight, not an error', !sawError && p.kind === 'restarting');
  const newView = { config_revision: 8, model: 'openai/gpt-6.1-terra', model_effective: 'openai/gpt-6.1-terra', config_update_capable: true } as any;
  p = afterPoll(p as any, newView);
  check('the restart lands and the read-back confirms it', p.kind === 'applied' && (p as any).model === 'openai/gpt-6.1-terra');
}
{
  // 读不回就永远不冒充成功：窗口耗尽仍是 timeout。
  let p = afterSubmit('x/y', 1, { ok: true }, 'a/b', { hot: true }) as any;
  for (let i = 0; i < RESTART_MAX_POLLS; i++) p = afterPoll(p, { config_revision: 1, model: 'a/b', model_effective: 'a/b', config_update_capable: true } as any);
  check('no read-back inside the window stays a timeout, never applied', p.kind === 'timeout');
}
