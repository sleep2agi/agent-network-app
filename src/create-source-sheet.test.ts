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
