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
  ['搜索框按完整列表 ≥5 决定', /sources\.length \?\? 0\) >= 5/.test(launcher)],
  ['搜索框不按过滤后的数量决定', !/filtered\.length >= 5/.test(launcher)],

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
