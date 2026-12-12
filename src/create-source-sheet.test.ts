// #6151 回归：新建节点「从已有项目或会话创建」的容器、搜索阈值、焦点/无障碍与 5 主题 × 浅深 10 组对比度（DoD 3/4/5）。
import fs from 'node:fs';
import { ACCENT } from './theme';
import { THEME_STYLE_IDS, THEME_STYLE_OVERRIDES } from './theme-styles';
import { contrastRatio } from './task-dashboard-model';
import { sourceEntryState, shouldShowPaletteSearch } from './node-source-launcher-model';

const read = (rel: string) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
const launcher = read('./NodeSourceLauncher.tsx');
const palette = read('./NodeSourcePalette.tsx');
const kit = read('./palette-kit.tsx');
const wizard = read('./CreateNodeWizardScreen.tsx');

const checks: Array<[string, boolean]> = [
  // DoD 3: 搜索框按过滤前可选项数决定（0-4 隐藏，>=5 显示），无假筛选图标
  ['来源切换器搜索框接入 >=5 阈值（非硬编码常显）', launcher.includes('shouldShowPaletteSearch(') && launcher.includes('testID="create-source-search"')],
  ['项目/会话浮层搜索框接入 >=5 阈值与一键清空', palette.includes('shouldShowPaletteSearch(') && palette.includes('testID="source-palette-clear-search"')],
  ['PaletteSearch 不再画假筛选图标（options-outline）且提供输入清空键', !kit.includes('options-outline') && kit.includes('testID={`${testID}-clear`}')],
  ['搜索阈值边界：1/4 隐藏，5 显示，输入中不撤框', !shouldShowPaletteSearch(1, '') && !shouldShowPaletteSearch(4, '') && shouldShowPaletteSearch(5, '') && shouldShowPaletteSearch(0, 'x')],

  // DoD 4: 手机底部 Sheet、把手下拉关闭、底层隔离、手机不自动弹键盘、热区 >= 44x44、减动效
  ['手机端用底部 Sheet（width < 560），桌面保持居中命令面板', /phone \? styles\.sheetWrap : styles\.centerWrap/.test(kit) && kit.includes('centerWrap')],
  ['Sheet 顶角用 radius.surface，最高可用区 85%，桌面最高 80%', kit.includes('borderTopLeftRadius: radius.surface') && /phone \? 0\.85 : 0\.8/.test(kit)],
  ['Sheet 底部贴安全区并支持仅从把手下拉关闭（PanResponder 挂在 handle 上而非列表）', kit.includes('SafeAreaInsetsContext') && kit.includes('handlePan.panHandlers') && kit.includes('sheetHandleArea')],
  ['打开时拦截背景焦点与系统返回键，关闭自动回焦（支持 skipRestoreFocus 覆盖）', kit.includes('accessibilityViewIsModal') && kit.includes("BackHandler.addEventListener('hardwareBackPress'") && kit.includes('prevFocused.focus()') && kit.includes('skipRestoreFocus')],
  ['手机端不自动弹键盘（autoFocus 仅桌面生效）', kit.includes('const effectiveAutoFocus = !!autoFocus && width >= 560')],
  ['关闭键与主动作按钮热区 >= 44×44', /closeBtn:\s*\{\s*minWidth:\s*44,\s*minHeight:\s*44/.test(kit) && /primaryBtn:\s*\{\s*minHeight:\s*44,\s*minWidth:\s*44/.test(kit)],
  ['减弱动效（prefers-reduced-motion / isReduceMotionEnabled）跳过位移', kit.includes('prefers-reduced-motion: reduce') && kit.includes('isReduceMotionEnabled') && kit.includes('!reduceMotion')],

  // DoD 5: 主题 token（floatingBg / floatingBorder / textSecondary / subtleFill / card 错误底）动态订阅
  ['Palette 面板使用 floatingBg / floatingBorder / subtleFill / textSecondary 与动态 onThemeChange',
    kit.includes('backgroundColor: colors.floatingBg')
    && kit.includes('colors.floatingBorder')
    && kit.includes('backgroundColor: colors.subtleFill')
    && kit.includes('onThemeChange(')],

  // DoD 1/2: Wizard 入口共用状态、失败真实重试、返回直接新建回焦名称输入框且不提交创建
  ['入口副标题走 sourceEntryState 且有 testID', wizard.includes('sourceEntryState(') && wizard.includes('testID="create-source-subtitle"')],
  ['入口失败态点击执行真实重试（loadSourceProbe force:true）而非空开面板', wizard.includes("if (currentSourceEntryState === 'failed')") && wizard.includes('loadSourceProbe(cfg, daemon.daemon_node_id, { force: true })')],
  ['切机器丢弃旧响应（live 守卫 + 共享 store requestSeq）', /let live = true;[\s\S]{0,200}?if \(!live\) return/.test(wizard)],
  ['返回直接新建关闭浮层并回焦名称输入框', wizard.includes('testID="create-name-input"') && wizard.includes('nameInputRef.current?.focus?.()') && launcher.includes('testID="create-source-direct-create"')],
];

let failed = 0;
for (const [name, ok] of checks) {
  if (ok) console.log(`PASS: ${name}`);
  else { failed++; console.log(`FAIL: ${name}`); }
}

// 入口五态纯函数回归
const states: Array<[string, ReturnType<typeof sourceEntryState>, Parameters<typeof sourceEntryState>[0]]> = [
  ['读取失败优先于检查中', 'failed', { loading: true, failed: true, sources: [] }],
  ['检查中', 'checking', { loading: true, failed: false, sources: [] }],
  ['有可用源', 'available', { loading: false, failed: false, sources: [{ active: false }, { active: true }] }],
  ['全部停止', 'allStopped', { loading: false, failed: false, sources: [{ active: false }, { active: false }] }],
  ['没有兼容源', 'none', { loading: false, failed: false, sources: [] }],
];
for (const [name, expect, input] of states) {
  const got = sourceEntryState(input);
  if (got === expect) console.log(`PASS: 入口五态/${name}`);
  else { failed++; console.log(`FAIL: 入口五态/${name} got=${got}`); }
}

// DoD 5: 5 套外观主题（neutral / warm-glow / mist / sage / dusk）× 浅/深（10 组）WCAG 2.1 对比度自动化断言
const BASE = {
  light: {
    floatingBg: '#ffffff', card: '#ffffff', subtleFill: '#f0f1f3',
    text: '#1d2026', textSecondary: '#5d6470', failed: '#dc2626',
    accent: ACCENT.light.accent, onAccent: ACCENT.light.onAccent,
  },
  dark: {
    floatingBg: '#1c1c20', card: '#18181b', subtleFill: '#1e1e22',
    text: '#ededef', textSecondary: '#a1a1aa', failed: '#ef4444',
    accent: ACCENT.dark.accent, onAccent: ACCENT.dark.onAccent,
  },
};

for (const styleId of THEME_STYLE_IDS) {
  for (const mode of ['light', 'dark'] as const) {
    const pal = styleId === 'neutral' ? BASE[mode] : { ...BASE[mode], ...THEME_STYLE_OVERRIDES[styleId][mode] };
    const bodyOnPanel = contrastRatio(pal.text, pal.floatingBg);
    const secOnPanel = contrastRatio(pal.textSecondary, pal.floatingBg);
    const textOnSearch = contrastRatio(pal.text, pal.subtleFill);
    const secOnSearch = contrastRatio(pal.textSecondary, pal.subtleFill);
    const priBtn = contrastRatio(pal.onAccent, pal.accent);
    const errOnCard = contrastRatio(pal.failed, pal.card);
    const iconOnPanel = contrastRatio(pal.textSecondary, pal.floatingBg);
    const accentIcon = contrastRatio(pal.accent, pal.floatingBg);
    const ok = bodyOnPanel >= 4.5 && secOnPanel >= 4.5 && textOnSearch >= 4.5 && secOnSearch >= 4.5
      && priBtn >= 4.5 && errOnCard >= 4.5 && iconOnPanel >= 3.0 && accentIcon >= 3.0;
    const summary = `body=${bodyOnPanel.toFixed(2)} sec=${secOnPanel.toFixed(2)} search=${textOnSearch.toFixed(2)}/${secOnSearch.toFixed(2)} btn=${priBtn.toFixed(2)} err=${errOnCard.toFixed(2)} icon=${iconOnPanel.toFixed(2)} accent=${accentIcon.toFixed(2)}`;
    if (ok) console.log(`PASS: DoD5 WCAG ${styleId}/${mode} (${summary})`);
    else { failed++; console.log(`FAIL: DoD5 WCAG ${styleId}/${mode} (${summary})`); }
  }
}

const total = checks.length + states.length + THEME_STYLE_IDS.length * 2;
console.log(`\ncreate source sheet & #6151: ${total - failed}/${total} passed`);
if (failed) process.exit(1);
