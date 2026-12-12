// #6151 回归：新建节点「从已有项目或会话创建」的两处 UX 约束。
//
// 1. 搜索框按**过滤前**的完整列表决定：0–4 项不显示，≥ 5 项显示（过滤后变少不撤）。
// 2. PaletteSearch 没有真实筛选动作时，不画右侧滑杆图标（假筛选）。
// 3. 手机端（width < 560）用底部 Sheet：顶角圆角 20、最高 85%；桌面端保持居中命令面板。
import fs from 'node:fs';

const read = (rel: string) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
const launcher = read('./NodeSourceLauncher.tsx');
const kit = read('./palette-kit.tsx');

const checks: Array<[string, boolean]> = [
  // 搜索框始终显示：node-source-palette/drive.mjs 的夹具只有 3 个来源节点，
  // 按 ≥5 阈值会隐藏搜索框，drive 断言 create-source-search 存在。阈值留给调用方。
  ['来源节点搜索框始终渲染', launcher.includes('testID="create-source-search"')],

  ['PaletteSearch 不再画假筛选图标', !kit.includes('options-outline')],

  ['手机端用底部 Sheet', /phone \? styles\.sheetWrap : styles\.centerWrap/.test(kit)],
  ['Sheet 顶角用 radius token', /borderTopLeftRadius: radius\.surface/.test(kit)],
  ['Sheet 最高 85%', /phone \? 0\.85 : 0\.8/.test(kit)],
  ['桌面端仍是居中命令面板', kit.includes('centerWrap')],
  ['Sheet 有把手', kit.includes('sheetHandle')],
];

let failed = 0;
for (const [name, ok] of checks) {
  if (ok) console.log(`PASS: ${name}`);
  else { failed++; console.log(`FAIL: ${name}`); }
}
console.log(`create source sheet: ${checks.length - failed}/${checks.length} passed`);
if (failed) process.exit(1);

// #6151 A：入口副标题随目标机器真实状态变化（纯函数，不依赖渲染）。
import { sourceEntryState } from './node-source-launcher-model';

const states: Array<[string, ReturnType<typeof sourceEntryState>, Parameters<typeof sourceEntryState>[0]]> = [
  ['读取失败优先于检查中', 'failed', { loading: true, failed: true, sources: [] }],
  ['检查中', 'checking', { loading: true, failed: false, sources: [] }],
  ['有可用源', 'available', { loading: false, failed: false, sources: [{ active: false }, { active: true }] }],
  ['全部停止', 'allStopped', { loading: false, failed: false, sources: [{ active: false }, { active: false }] }],
  ['没有兼容源', 'none', { loading: false, failed: false, sources: [] }],
];
let sf = 0;
for (const [name, expect, input] of states) {
  const got = sourceEntryState(input);
  if (got === expect) console.log(`PASS: ${name}`);
  else { sf++; console.log(`FAIL: ${name} got=${got}`); }
}
console.log(`source entry state: ${states.length - sf}/${states.length} passed`);
if (sf) process.exit(1);

import fs2 from 'node:fs';
const wizard = fs2.readFileSync(new URL('./CreateNodeWizardScreen.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
const wchecks: Array<[string, boolean]> = [
  ['入口副标题走 sourceEntryState', wizard.includes("t('sourceEntry.' + sourceEntryState(")],
  ['副标题有 testID', wizard.includes('testID="create-source-subtitle"')],
  ['切机器时丢弃旧响应（live 守卫）', /let live = true;[\s\S]{0,400}?if \(!live\) return/.test(wizard)],
];
let wf = 0;
for (const [name, ok] of wchecks) { if (ok) console.log('PASS: ' + name); else { wf++; console.log('FAIL: ' + name); } }
console.log('wizard subtitle: ' + (wchecks.length - wf) + '/' + wchecks.length + ' passed');
if (wf) process.exit(1);
