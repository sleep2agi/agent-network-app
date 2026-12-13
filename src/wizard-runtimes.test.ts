// 新建节点向导的 runtime 表:哪些 runtime 必须带模型。
// OpenCode 共存 runtime 要求显式 provider/model(agent-node requireOpenCodeCopresenceModel),
// 向导若给空 models 就会在 daemon 那边以「requires an explicit provider/model」失败(2026-09-07 Mac mini 真跑)。
import { readFileSync } from 'node:fs';

let passed = 0, total = 0;
const check = (name: string, ok: boolean) => { total++; if (ok) { passed++; console.log('✅', name); } else { console.error('❌', name); } };
const src = readFileSync(new URL('./CreateNodeWizardScreen.tsx', import.meta.url), 'utf8');
const table = src.slice(src.indexOf('const RUNTIMES'), src.indexOf('const PERMISSION_MODES'));
const entry = (id: string) => table.split('\n').find(l => l.includes(`id: '${id}'`)) ?? '';
check('opencode-cli offers at least one provider/model (never an empty list)', /models: \['opencode\/[^']+'/.test(entry('opencode-cli')));
check('opencode-cli default model is an OpenCode free model (no key needed)', entry('opencode-cli').includes("'opencode/mimo-v2.6-flash-free'"));
check('opencode-cli no longer offers the withdrawn mimo-v2.5-free (HTTP 500 on OpenCode Zen)', !entry('opencode-cli').includes('mimo-v2.5-free'));
for (const id of ['claude-code-cli', 'codex-app-server', 'codex-sdk', 'grok-build-cli']) {
  check(`${id} has empty default models (follows account/host login or optional manual entry)`, entry(id).includes('models: []'));
}
check('codex-sdk no longer hardcodes stale gpt-5.5', !entry('codex-sdk').includes('gpt-5.5'));
// Evaluate the actual summary expression, not an obsolete exact JSX string.
// Managed profiles precede the legacy selection; all legacy fallbacks remain required.
const summaryExpression = src.match(/<SummaryRow k="模型" v=\{([^}]+)\}/)?.[1];
check('model summary expression is present', !!summaryExpression);
if (summaryExpression) {
  const summary = new Function('managedSelection', 'model', 'runtime', `return (${summaryExpression});`);
  check('summary uses the managed profile model before legacy selection', summary({ model: 'managed-model' }, 'legacy-model', { models: ['first-model'] }) === 'managed-model');
  check('summary keeps the explicit legacy model', summary(null, 'legacy-model', { models: ['first-model'] }) === 'legacy-model');
  check('summary falls back to the first model of the runtime', summary(null, '', { models: ['first-model'] }) === 'first-model');
  check('summary follows host login when no model is available', summary(null, '', { models: [] }) === '跟随宿主登录');
}
// owner 2026-09-25:Grok 默认 = ACP;共存(grok-build-cli)降为实验性,收进 Grok 行的「高级」折叠。
// (原先这里钉的是 09-23 方案 A 的「预览」标签和「指向 build-acp」的 note —— 方向相同,措辞升级。)
check('Grok shows as ONE plain choice that creates ACP (label "Grok", id grok-build-acp, not advanced)',
  /id: 'grok-build-acp', label: 'Grok', /.test(entry('grok-build-acp')) && !entry('grok-build-acp').includes('advancedOf'));
check('grok-build-cli is labelled 共存模式（实验性）', entry('grok-build-cli').includes("label: '共存模式（实验性）'"));
check('grok-build-cli sits inside the Grok 「高级」 disclosure', entry('grok-build-cli').includes("advancedOf: 'grok-build-acp'"));
for (const k of ['实验性', '打字', '钉', 'macOS', '不加载 .agents/skills 技能', 'ACP']) {
  check(`grok-build-cli warning mentions ${k}`, /note: '[^']*'/.test(entry('grok-build-cli')) && (entry('grok-build-cli').match(/note: '([^']*)'/)?.[1] ?? '').includes(k));
}
check('ACP row comes before the co-presence row in the table', table.indexOf("id: 'grok-build-acp'") < table.indexOf("id: 'grok-build-cli'"));
// #6162: Codex 入口收敛 — codex-app-server 扶正为主推荐入口，旧 codex-sdk 收拢至其「高级」折叠项并说明限制
check('codex-app-server is primary recommended Codex entry (not advanced)',
  /id: 'codex-app-server', label: 'Codex（推荐）'/.test(entry('codex-app-server'))
  && !entry('codex-app-server').includes('advancedOf'));
for (const k of ['流式过程', '停止', '插话', '登录管理']) {
  check(`codex-app-server note mentions ${k}`, (entry('codex-app-server').match(/note: '([^']*)'/)?.[1] ?? '').includes(k));
}
check('codex-sdk sits inside codex-app-server 「高级」 disclosure as 兼容模式',
  entry('codex-sdk').includes("label: 'Codex SDK（兼容模式）'")
  && entry('codex-sdk').includes("advancedOf: 'codex-app-server'"));
for (const k of ['无停止', '无本机实时流', '留空']) {
  check(`codex-sdk warning mentions ${k}`, (entry('codex-sdk').match(/note: '([^']*)'/)?.[1] ?? '').includes(k));
}
check('codex-app-server row comes before codex-sdk in the table', table.indexOf("id: 'codex-app-server'") < table.indexOf("id: 'codex-sdk'"));
check('codex-sdk keeps its runtime id (existing nodes unaffected) and offers optional manual model input',
  entry('codex-sdk').includes("id: 'codex-sdk'") && src.includes('testID="codex-sdk-optional-model"'));
check('exactly two entries use advancedOf (Grok co-presence and Codex SDK legacy mode)', (table.match(/advancedOf:/g) ?? []).length === 2);
check('step 1 renders the primary list, not the raw table', src.includes('{primaryRuntimes(RUNTIMES).map(r => {') && !src.includes('{RUNTIMES.map(r => {'));
check('the disclosure is labelled 高级 and renders its rows when open',
  src.includes('<Text style={styles.advancedToggleText}>高级</Text>') && src.includes('{open ? kids.map(k => renderRuntimeRow(k, true)) : null}'));
// #623:runtime 与 model 的初值都来自 initialRuntime(daemon);它先查主列表、再查折叠项(可用的和退回的两条路都是)。
check('the initial runtime prefers the primary list over advanced rows',
  src.includes('primaryRuntimes(RUNTIMES).find(usable) ?? RUNTIMES.find(usable)') &&
  /primaryRuntimes\(RUNTIMES\)\.find\(r => supported!\.includes\(r\.id\)\) \?\? RUNTIMES\.find/.test(src) &&
  src.includes('useState(() => initialRuntime(daemon).id)') && src.includes('useState(() => initialRuntime(daemon).models[0] || \'\')'));
// 选中才显示 note(主列表);折叠里的实验性行展开即显示(选之前就看到代价)。
check('runtime notes: shown when selected, or always inside an open disclosure', src.includes('const showNote = !!r.note && allowed && (selected || nested);'));
check('grok-build-cli keeps its runtime id (existing nodes unaffected)', entry('grok-build-cli').includes("id: 'grok-build-cli'"));
console.log(`wizard runtimes: ${passed}/${total} checks passed`);
if (passed !== total) process.exit(1);
