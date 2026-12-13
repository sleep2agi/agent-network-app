// @ts-nocheck -- repository test scripts run directly under Bun.
// #6165 — ChatInfoPanel 抽屉中段四张内缩卡对齐苹果圆角卡片与 28×28 图标徽章（通信设计师规格 #88089）
// 覆盖全部 4 条 DoD 的可单测部分：
//   1. 容器、边距、圆角、行内距与左 30px 槽 / 28×28 徽章同基线对齐（不重复套卡、展开 inset hairline、收起无残线）
//   2. 四卡全状态（额度 normal/needs_login/unavailable、Token 缺失隐藏、上下文 0%/empty/unsupported、会话控制）、窄栏 <340px 与大字不挤压
//   3. neutral / warm-glow / mist / sage / dusk × 浅深色 10 组真实合成色对 WCAG 对比度实测（文 ≥4.5:1、图/点/箭头/焦点环 ≥3:1；AgyQuotaCard 不直用 blocked 作浅底小字）
//   4. 操作热区 ≥44×44、键盘焦点环与 aria-expanded、NodeDetailScreen 两种 card 与 strip 零回归
// run: bun src/chat-info-panel-6165.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolvePalette, radius, spacing, THEME_STYLE_IDS } from './theme';

let pass = 0;
let total = 0;
const ck = (name: string, cond: boolean, detail?: unknown) => {
  total++;
  if (cond) {
    pass++;
    console.log(`✅ ${name}`);
  } else {
    console.error(`❌ ${name}`, detail ?? '');
  }
};

function parseHex(hex: string): [number, number, number] {
  const c = hex.replace('#', '').slice(0, 6);
  return [
    parseInt(c.slice(0, 2), 16),
    parseInt(c.slice(2, 4), 16),
    parseInt(c.slice(4, 6), 16),
  ];
}
function lum(hex: string): number {
  const [r, g, b] = parseHex(hex).map(v => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const la = lum(a);
  const lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const dir = import.meta.dir;
const read = (f: string) => readFileSync(join(dir, f), 'utf8').replace(/\r\n?/g, '\n');

const infoSrc = read('ChatInfoPanel.tsx');
const agySrc = read('AgyQuotaCard.tsx');
const tokenSrc = read('TokenUsageCard.tsx');
const sessionSrc = read('NodeSessionControl.tsx');
const nodeDetailSrc = read('NodeDetailScreen.tsx');

// ── 1. 容器、左列 30px 槽 / 28×28 徽章、摘要 13/18 与展开分隔线（DoD #1） ──
{
  // Shared title left offset formula: paddingHorizontal (spacing.md + 2) + iconSlot (30) + gap (spacing.md)
  const expectedSepMargin = 'marginLeft: spacing.md + 2 + 30 + spacing.md';
  const expectedTitleOffset = (spacing.md + 2) + 30 + spacing.md;
  ck('基础密度下标题左起点公式严格等于 spacing.md+2 + 30 + spacing.md (=56px)',
    expectedTitleOffset === 56 && radius.surface === 16 && radius.item === 8,
    { expectedTitleOffset, radius });

  const extractBlock = (src: string, key: string) =>
    src.match(new RegExp(`${key}:\\s*\\{[\\s\\S]*?\\n  \\},`))?.[0] ?? '';

  for (const [label, src, cardKey, rowKey] of [
    ['ChatInfoPanel.groupCard', infoSrc, 'groupCard', 'row'],
    ['ChatInfoPanel.insetCard', infoSrc, 'insetCard', 'insetRow'],
    ['AgyQuotaCard.panelGroup', agySrc, 'panelGroup', 'panelRow'],
    ['TokenUsageCard.panelGroup', tokenSrc, 'panelGroup', 'panelRow'],
    ['NodeSessionControl.panelCard', sessionSrc, 'panelCard', 'panelHeader'],
  ] as const) {
    const cardBlock = extractBlock(src, cardKey);
    const rowBlock = extractBlock(src, rowKey);
    ck(`${label} 共用完全一致的苹果圆角卡片壳（marginHorizontal: spacing.lg, radius.surface, hairline border, overflow hidden, raised shadow）`,
      cardBlock.includes('marginHorizontal: spacing.lg')
      && cardBlock.includes('backgroundColor: colors.card')
      && cardBlock.includes('borderRadius: radius.surface')
      && cardBlock.includes('borderWidth: StyleSheet.hairlineWidth')
      && cardBlock.includes('borderColor: colors.border')
      && cardBlock.includes("overflow: 'hidden'")
      && cardBlock.includes("shadowOnly('raised')")
      && (cardKey === 'groupCard' || cardBlock.includes('marginTop: spacing.md'))
      && !cardBlock.includes('paddingHorizontal:'),
      { label, cardBlock });

    ck(`${label} 头部行共用 ROW_MIN、spacing.md+2 水平内距与 spacing.sm+2 垂直内距`,
      (rowBlock.includes('minHeight: ROW_MIN') || rowBlock.includes('minHeight: PANEL_ROW_MIN'))
      && rowBlock.includes('paddingHorizontal: spacing.md + 2')
      && rowBlock.includes('paddingVertical: spacing.sm + 2'),
      { label, rowBlock });
  }

  // Left 30px slot + centered 28x28 radius.item badge + exact icons & tones, non-focusable
  const badgeSpecs: Array<[string, string, string, string, string]> = [
    ['AgyQuotaCard', agySrc, 'speedometer-outline', 'colors.accent', 'colors.tonalBg'],
    ['TokenUsageCard', tokenSrc, 'bar-chart-outline', 'colors.accent', 'colors.tonalBg'],
    ['ChatInfoPanel(context)', infoSrc, 'layers-outline', 'colors.textSecondary', 'iconBadgeNeutral'],
    ['NodeSessionControl', sessionSrc, 'options-outline', 'colors.textSecondary', 'colors.subtleFill'],
  ];
  for (const [label, src, icon, iconColor, bgToken] of badgeSpecs) {
    const slotBlock = extractBlock(src, 'panelIconSlot');
    const badgeBlock = extractBlock(src, 'panelIconBadge');
    ck(`${label} 使用 30px 槽居中 28×28 radius.item 徽章 + 16px ${icon}（${iconColor} / ${bgToken}），不可单独获焦`,
      slotBlock.includes('width: 30')
      && slotBlock.includes('height: 30')
      && slotBlock.includes('marginRight: spacing.md')
      && badgeBlock.includes('width: 28')
      && badgeBlock.includes('height: 28')
      && badgeBlock.includes('borderRadius: radius.item')
      && src.includes(`name="${icon}"`)
      && src.includes(`size={16}`)
      && src.includes(iconColor)
      && src.includes(bgToken)
      && src.includes('accessible={false}')
      && src.includes('importantForAccessibility="no-hide-descendants"'),
      { label, slotBlock, badgeBlock });
  }

  // Summary typography 13/18 + tabular-nums across all 4 panel rows
  ck('四卡摘要/状态字号统一 13/18 且开启 tabular-nums',
    agySrc.includes("panelSummary: {\n    fontSize: 13,\n    lineHeight: 18,\n    fontVariant: ['tabular-nums'],")
    && tokenSrc.includes("panelSummary: {\n    fontSize: 13,\n    lineHeight: 18,\n    fontVariant: ['tabular-nums'],")
    && infoSrc.includes("insetValue: {\n    color: colors.textSecondary,\n    fontSize: 13,\n    lineHeight: 18,")
    && infoSrc.includes("insetMuted: {\n    color: colors.textSecondary,\n    fontSize: 13,\n    lineHeight: 18,")
    && sessionSrc.includes("panelStatus: {\n    fontSize: 13,\n    lineHeight: 18,"));

  // Expanded inset hairline separator + 12px vertical padding + 8px gap
  for (const [label, src] of [
    ['AgyQuotaCard', agySrc],
    ['TokenUsageCard', tokenSrc],
    ['NodeSessionControl', sessionSrc],
  ] as const) {
    const sepBlock = extractBlock(src, 'panelInsetSep');
    const bodyBlock = extractBlock(src, 'panelBody');
    ck(`${label} 展开分隔线左端齐标题、右端齐行内缘，正文上下 12、左右同行内距、块间 8`,
      sepBlock.includes('height: StyleSheet.hairlineWidth')
      && sepBlock.includes(expectedSepMargin)
      && sepBlock.includes('marginRight: spacing.md + 2')
      && bodyBlock.includes('paddingHorizontal: spacing.md + 2')
      && bodyBlock.includes('paddingVertical: 12')
      && bodyBlock.includes('gap: 8'),
      { label, sepBlock, bodyBlock });
  }

  // Drawer ScrollView hides native scrollbar gutter on web so expand never shifts cards horizontally
  ck('ChatInfoPanel ScrollView 在 web 抽屉与推页均隐藏原生滚动条（展开不横移）',
    infoSrc.includes("Platform.OS === 'web' ? ({ scrollbarWidth: 'none' } as any) : null"));

  // No double-wrapping: ChatInfoPanel mounts AgyQuotaCard, TokenUsageCard, NodeSessionControl directly without extra insetCard wrapper
  const sectionBlock = infoSrc.slice(
    infoSrc.indexOf('const telemetryAndSessionSection = ('),
    infoSrc.indexOf('// 抽屉:Esc 关'),
  );
  const insetCardCount = (sectionBlock.match(/styles\.insetCard/g) ?? []).length;
  ck('ChatInfoPanel 中段不重复套卡（仅上下文详情自带 1 层 insetCard，其余三组件各自保留 1 层卡片）',
    insetCardCount === 1
    && sectionBlock.includes('<AgyQuotaCard')
    && sectionBlock.includes('<TokenUsageCard')
    && sectionBlock.includes('<NodeSessionControl'),
    { insetCardCount });
}

// ── 2. 登录/不可用分支、窄栏 <340px 与大字兜底（DoD #2） ──
{
  // AgyQuotaCard panel login & unavailable branches reuse panelLeftIcon and do NOT use colors.blocked for small text
  const panelBranch = agySrc.slice(
    agySrc.indexOf("if (variant === 'panel') {"),
    agySrc.indexOf('return (\n    <View\n      testID={testID}\n      style={[\n        styles.card,'),
  );
  ck('AgyQuotaCard panel 的 needs_login / unavailable / ok 三态复用同一左列徽章，登录可操作才画前进箭头，不可用静态，且绝不直用 colors.blocked 作小字',
    (panelBranch.match(/\{panelLeftIcon\}/g) ?? []).length === 3
    && panelBranch.includes('const loginTextColor = colors.text;')
    && !panelBranch.includes('{ color: colors.blocked }')
    && panelBranch.includes('loginAction ? (\n            <Ionicons\n              name="chevron-forward"')
    && panelBranch.includes('testID={`${testID}-unavailable`}')
    && !panelBranch.slice(panelBranch.indexOf("parsed.status === 'unavailable'"), panelBranch.indexOf('const panelSummary =')).includes('chevron-forward'));

  ck('四组件均实现窄栏(<340px)先 compactSummary 再换行到标题下的兜底逻辑',
    infoSrc.includes('const effectivePanelWidth = drawer ? chatInfoDrawerWidth(paneWidth) : paneWidth;')
    && infoSrc.includes('const compactPanelSummary = effectivePanelWidth > 0 && effectivePanelWidth < 340;')
    && infoSrc.includes('shouldStackContextSummary')
    && agySrc.includes('shouldStackPanelSummary')
    && tokenSrc.includes('shouldStackPanelSummary')
    && sessionSrc.includes('shouldStackSessionHeader'));
}

// ── 3. 五主题 × 浅深色 10 组真实合成色对 WCAG 对比度验证（DoD #3） ──
{
  const failures: string[] = [];
  const tableLines: string[] = [];
  for (const style of THEME_STYLE_IDS) {
    for (const mode of ['light', 'dark'] as const) {
      const p = resolvePalette(mode, style);
      const dark = mode === 'dark';
      const healthyDot = dark ? '#5BBF98' : '#3E9E7A';
      const tokenDot = dark ? '#63B3A1' : '#3E9E7A';
      const warnText = dark ? p.blocked : p.text;
      const loginText = p.text;

      const checks: Array<[string, string, string, number]> = [
        // Text pairs (≥ 4.5:1)
        ['primaryText(text/card)', p.text, p.card, 4.5],
        ['secondarySummary(textSecondary/card)', p.textSecondary, p.card, 4.5],
        ['loginText(text/card)', loginText, p.card, 4.5],
        ['warningText(panelQuotaText/card)', warnText, p.card, 4.5],
        ['criticalText(failed/card)', p.failed, p.card, 4.5],
        ['sessionActiveStatus(accent/card)', p.accent, p.card, 4.5],
        ['sessionBtnText(accent/tonalBg)', p.accent, p.tonalBg, 4.5],
        ['unknownNotice(text/card)', p.text, p.card, 4.5],
        // Non-text graphics, icons, chevrons, dots, focus rings (≥ 3.0:1)
        ['accentBadgeIcon(accent/tonalBg)', p.accent, p.tonalBg, 3.0],
        ['neutralBadgeIcon(textSecondary/subtleFill)', p.textSecondary, p.subtleFill, 3.0],
        ['chevron(textMuted/card)', p.textMuted, p.card, 3.0],
        ['healthyDot/card', healthyDot, p.card, 3.0],
        ['tokenDot/card', tokenDot, p.card, 3.0],
        ['warningAndLoginDot(blocked/card)', p.blocked, p.card, 3.0],
        ['criticalDot(failed/card)', p.failed, p.card, 3.0],
        ['focusRingOnCard(accent/card)', p.accent, p.card, 3.0],
        ['focusRingOnTonal(accent/tonalBg)', p.accent, p.tonalBg, 3.0],
      ];

      const minText = Math.min(...checks.filter(([, , , f]) => f === 4.5).map(([, a, b]) => contrast(a, b)));
      const minUi = Math.min(...checks.filter(([, , , f]) => f === 3.0).map(([, a, b]) => contrast(a, b)));
      tableLines.push(
        `${style}/${mode}: card=${p.card} text=${p.text}(${contrast(p.text, p.card).toFixed(2)}) `
        + `sec=${p.textSecondary}(${contrast(p.textSecondary, p.card).toFixed(2)}) `
        + `warnTxt=${warnText}(${contrast(warnText, p.card).toFixed(2)}) `
        + `crit=${p.failed}(${contrast(p.failed, p.card).toFixed(2)}) `
        + `acc/tonal=${p.accent}/${p.tonalBg}(${contrast(p.accent, p.tonalBg).toFixed(2)}) `
        + `sec/subtle=${p.textSecondary}/${p.subtleFill}(${contrast(p.textSecondary, p.subtleFill).toFixed(2)}) `
        + `blkDot=${p.blocked}(${contrast(p.blocked, p.card).toFixed(2)}) `
        + `hlthDot=${healthyDot}(${contrast(healthyDot, p.card).toFixed(2)}) `
        + `[minText=${minText.toFixed(2)}, minUI=${minUi.toFixed(2)}]`,
      );

      for (const [label, fg, bg, floor] of checks) {
        const ratio = contrast(fg, bg);
        if (ratio < floor) {
          failures.push(`${style}/${mode} ${label}(${fg}/${bg})=${ratio.toFixed(2)}<${floor}`);
        }
      }
    }
  }
  console.log('#6165 五主题 × 浅深色（10 组）真实合成色对对比度实测:\n  ' + tableLines.join('\n  '));
  ck('五主题 × 浅深色 10 组全部满足文本/登录/警示 ≥4.5:1，徽章图标/箭头/状态点/焦点环 ≥3.0:1',
    failures.length === 0 && tableLines.length === 10, failures.join('; '));
}

// ── 4. 热区 ≥44×44、键盘焦点环、aria-expanded 与 NodeDetailScreen 零回归（DoD #4） ──
{
  ck('四卡全部 panel 交互控件热区下限 ≥44×44 且具备可见 colors.accent 焦点环',
    agySrc.includes('const PANEL_ROW_MIN = Math.max(48, ds(48));')
    && agySrc.includes('secondaryRowPanel: {\n    minHeight: 44,')
    && agySrc.includes('reloginBtnPanel: {\n    minHeight: 44,\n    minWidth: 44,')
    && agySrc.includes('webFocusRing(')
    && agySrc.includes('aria-expanded={panelExpanded}')
    && agySrc.includes('accessibilityState={{ expanded: panelExpanded }}')
    && tokenSrc.includes('const PANEL_ROW_MIN = Math.max(48, ds(48));')
    && tokenSrc.includes('segBtnPanel: {\n    minHeight: 44,\n    minWidth: 44,')
    && tokenSrc.includes('webFocusRing(')
    && tokenSrc.includes('aria-expanded={panelExpanded}')
    && tokenSrc.includes('accessibilityState={{ expanded: panelExpanded }}')
    && infoSrc.includes('inset 0 0 0 2px ${colors.accent}')
    && sessionSrc.includes('minHeight: Math.max(44, ds(44))')
    && sessionSrc.includes('minWidth: Math.max(44, ds(44))')
    && sessionSrc.includes('webFocusRing('));

  // NodeDetailScreen regression guards: card variants & strip variant untouched
  const agyCardSection = agySrc.slice(agySrc.indexOf('styles.cardStandalone'), agySrc.indexOf('const makeStyles ='));
  const tokenCardSection = tokenSrc.slice(tokenSrc.indexOf('styles.cardStandalone'), tokenSrc.indexOf('const makeStyles ='));
  const sessionStripSection = sessionSrc.slice(sessionSrc.indexOf('styles.stripWrap'), sessionSrc.indexOf('const makeStyles ='));
  ck('NodeDetailScreen 两种 card 与会话 strip 样式隔离、未受 panel 改动影响',
    nodeDetailSrc.includes('testID="node-overview-agy-quota"')
    && nodeDetailSrc.includes('testID="node-overview-token-usage"')
    && nodeDetailSrc.includes('<NodeSessionControl')
    && !agyCardSection.includes('panelIconSlot')
    && !agyCardSection.includes('panelInsetSep')
    && !tokenCardSection.includes('panelIconSlot')
    && !tokenCardSection.includes('panelInsetSep')
    && !sessionStripSection.includes('panelIconSlot')
    && !sessionStripSection.includes('panelInsetSep'));
}

console.log(`\nSUMMARY: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
