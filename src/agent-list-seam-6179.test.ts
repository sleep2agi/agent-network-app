/**
 * #6179 — Agent 列表顶栏分段器、「需要你」入口与分组列表交界处视觉重做单测。
 *
 * 覆盖 R0 五条 DoD 的纯逻辑、排版几何、源码契约与 10 套真实主题对比度矩阵：
 * - DoD 1: 连续画布与单层顶级卡片首尾圆角（折叠四角圆角、展开首顶尾底、子部门同卡内缩进无卡套卡）+ 外缘边距一致；
 * - DoD 2: 「需要你」入口 4+44+8=56px 间距、0 条/不支持 8px 收敛、单层 card、折叠零残留分割线；
 * - DoD 3: 两套分组头分支统一去除实心未读红/蓝胶囊与 opacity 降暗，覆盖 0 / 18 / 99+ / 长分组名 / 320px 窄栏 / 17px 大字号折行；
 * - DoD 4: 44×44 触控热区、aria-selected/aria-expanded、onFocus/onBlur 键盘焦框与 Tab/折叠状态隔离；
 * - DoD 5: 5 套主题（neutral / warm-glow / mist / sage / dusk）× 浅/深色 10 组合真实合成对比度（文字 ≥ 4.5:1，图标/焦框 ≥ 3.0:1）。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AGENT_LIST_SEAM_METRICS,
  UNREAD_BADGE_ACCESSIBLE_RED,
  agentListOuterInset,
  computeGroupCardCaps,
  formatGroupHeaderMeta,
  groupCardHorizontalMargin,
  pickAccessibleOnSurfaces,
  resolveUnreadBadgeColors,
  shouldWrapGroupHeaderMeta,
} from './agent-list-seam';
import { wcagContrastRatio } from './codex-quota-model';
import {
  DEFAULT_THEME_STYLE,
  THEME_STYLE_IDS,
  colors,
  setThemeMode,
  setThemeStyle,
} from './theme';

let pass = 0;
let fail = 0;
function ck(name: string, ok: boolean, detail = '') {
  if (ok) {
    pass += 1;
    console.log(`  ✓ ${name}`);
  } else {
    fail += 1;
    console.error(`  ✗ ${name}${detail ? ` (${detail})` : ''}`);
  }
}

console.log('agent-list-seam-6179 (DoD 1–5 几何、排版、源码契约与 10 套主题对比度)');

// ── 1. 外侧水平对齐与单层卡片首尾圆角（DoD 1） ───────────────────────────
{
  const phoneInset = agentListOuterInset({ compact: false, isNarrow: false, spacingMd: 12, spacingLg: 16, narrowInset: 10 });
  const deskInset = agentListOuterInset({ compact: true, isNarrow: false, spacingMd: 12, spacingLg: 16, narrowInset: 10 });
  const narrowInset = agentListOuterInset({ compact: false, isNarrow: true, spacingMd: 12, spacingLg: 16, narrowInset: 10 });
  ck('外侧边距：手机 16px（390px 视口卡片宽 358px）、桌面侧栏 12px、超窄态 10px',
    phoneInset === 16 && (390 - phoneInset * 2) === 358 && deskInset === 12 && narrowInset === 10);

  const phoneCardMargin = groupCardHorizontalMargin({ compact: false, outerInset: phoneInset, compactListPadX: 8 });
  const deskCardMargin = groupCardHorizontalMargin({ compact: true, outerInset: deskInset, compactListPadX: 8 });
  ck('分组卡片与搜索栏/分段器/NeedsYouBar 外缘误差 0px（手机 16px，桌面 8+4=12px）',
    phoneCardMargin === 16 && (8 + deskCardMargin) === 12);

  // 折叠顶级组 + 展开顶级组含子部门 + 末尾折叠顶级组
  const caps = computeGroupCardCaps([
    { dataLength: 0, depth: 0 }, // 0: 折叠态顶级组 → 四角圆角
    { dataLength: 2, depth: 0 }, // 1: 展开父部门 → 仅顶圆角（下面还有子部门）
    { dataLength: 1, depth: 1 }, // 2: 子部门 → 同卡内衔接，无顶圆角、末行底圆角
    { dataLength: 3, depth: 0 }, // 3: 展开独立顶级组 → 顶圆角 + 末行底圆角 + 8px 顶距
  ]);
  ck('折叠顶级组四角圆角、无组间空隙',
    caps[0].isCardStart && caps[0].headerRoundTop && caps[0].headerRoundBottom && !caps[0].lastRowRoundBottom && !caps[0].hasTopGap);
  ck('展开父部门下接子部门：父部门仅顶圆角，子部门不另起卡片（杜绝卡套卡）并由子部门末行收底圆角',
    caps[1].isCardStart && caps[1].headerRoundTop && !caps[1].headerRoundBottom && !caps[1].lastRowRoundBottom && caps[1].hasTopGap
    && !caps[2].isCardStart && !caps[2].headerRoundTop && !caps[2].headerRoundBottom && caps[2].lastRowRoundBottom && !caps[2].hasTopGap && caps[2].isSubInParentCard);
  ck('独立展开顶级组：8px 组间空隙 + 头部顶圆角 + 末行底圆角',
    caps[3].isCardStart && caps[3].headerRoundTop && !caps[3].headerRoundBottom && caps[3].lastRowRoundBottom && caps[3].hasTopGap);

  const subCollapsedCaps = computeGroupCardCaps([
    { dataLength: 0, depth: 0 },
    { dataLength: 0, depth: 1 },
  ]);
  ck('父部门直属 0 行 + 折叠子部门：子部门头部承接卡片底圆角，不出现断层直角',
    !subCollapsedCaps[0].headerRoundBottom && !subCollapsedCaps[1].headerRoundTop && subCollapsedCaps[1].headerRoundBottom && subCollapsedCaps[1].isSubInParentCard);
}

// ── 2. 「需要你」间距与高度常数（DoD 2） ───────────────────────────────────
{
  const totalWithNeedsYou =
    AGENT_LIST_SEAM_METRICS.needsYouTopGapBelowTabs
    + AGENT_LIST_SEAM_METRICS.needsYouCollapsedHeight
    + AGENT_LIST_SEAM_METRICS.needsYouBottomGap;
  ck('分段器热区底部到首组顶部 = 4 + 44 + 8 = 56px，0 条/不支持收敛为 8px',
    AGENT_LIST_SEAM_METRICS.tabsTrackHeight === 36
    && AGENT_LIST_SEAM_METRICS.tabsTouchHeight === 44
    && AGENT_LIST_SEAM_METRICS.needsYouCollapsedHeight === 44
    && totalWithNeedsYou === 56
    && AGENT_LIST_SEAM_METRICS.firstGroupGapWithoutNeedsYou === 8);
}

// ── 3. 分组头未读与人数排版 + 窄栏/大字号折行（DoD 3） ─────────────────────
{
  const fullUnread = formatGroupHeaderMeta({ groupBy: 'department', online: 4, total: 4, unread: 18, compactWidth: false });
  ck('全宽部门分组头：18 条未读 + 4/4 在线（完整读屏摘要）',
    fullUnread.unreadText === '18 条未读'
    && fullUnread.countText === '4/4 在线'
    && fullUnread.a11ySummary === '18 条未读，4/4 在线');

  const narrowUnread = formatGroupHeaderMeta({ groupBy: 'department', online: 4, total: 4, unread: 18, compactWidth: true });
  ck('320px 窄侧栏收缩：未读 18 + 4/4，读屏仍保留完整「18 条未读，4/4 在线」',
    narrowUnread.unreadText === '未读 18'
    && narrowUnread.countText === '4/4'
    && narrowUnread.a11ySummary === '18 条未读，4/4 在线');

  const zeroUnread = formatGroupHeaderMeta({ groupBy: 'department', online: 2, total: 5, unread: 0, compactWidth: false });
  ck('0 未读完全省略未读提示，读屏不读未读',
    zeroUnread.unreadText === null
    && zeroUnread.countText === '2/5 在线'
    && zeroUnread.a11ySummary === '2/5 在线'
    && !zeroUnread.a11ySummary.includes('未读'));

  const cap99Plus = formatGroupHeaderMeta({ groupBy: 'department', online: 5, total: 5, unread: 123, compactWidth: false });
  const cap99PlusNarrow = formatGroupHeaderMeta({ groupBy: 'department', online: 5, total: 5, unread: 123, compactWidth: true });
  ck('99+ 上限仅用于视觉，双端读屏均保留真实计数（123 条未读，5/5 在线）',
    cap99Plus.unreadText === '99+ 条未读'
    && cap99PlusNarrow.unreadText === '未读 99+'
    && cap99Plus.a11ySummary === '123 条未读，5/5 在线'
    && cap99PlusNarrow.a11ySummary === '123 条未读，5/5 在线'
    && !cap99Plus.a11ySummary.includes('99+')
    && !cap99PlusNarrow.a11ySummary.includes('99+'),
    JSON.stringify({ cap99Plus, cap99PlusNarrow }));

  const statusGroup = formatGroupHeaderMeta({ groupBy: 'status', online: 0, total: 7, unread: 3, compactWidth: false });
  const runtimeGroup = formatGroupHeaderMeta({ groupBy: 'runtime', online: 2, total: 4, unread: 0, compactWidth: false });
  ck('按状态 / 运行时分组仅显示总数（不写 0/7 在线）',
    statusGroup.countText === '7' && statusGroup.a11ySummary === '3 条未读，7 个'
    && runtimeGroup.countText === '4' && runtimeGroup.a11ySummary === '4 个');

  ck('折行判定：390px 标准字号单行；320px 窄栏有未读或 ≥17px 大字号自动切两行防裁切',
    !shouldWrapGroupHeaderMeta({ containerWidth: 390, titleFontSizePx: 14, hasUnread: true })
    && shouldWrapGroupHeaderMeta({ containerWidth: 320, titleFontSizePx: 14, hasUnread: true })
    && !shouldWrapGroupHeaderMeta({ containerWidth: 320, titleFontSizePx: 14, hasUnread: false })
    && shouldWrapGroupHeaderMeta({ containerWidth: 390, titleFontSizePx: 17, hasUnread: false }));
}

// ── 4. 源码契约（DoD 1–4 防回退） ──────────────────────────────────────────
{
  const agentsSrc = readFileSync(join(import.meta.dir, 'AgentsScreen.tsx'), 'utf8');
  const needsYouSrc = readFileSync(join(import.meta.dir, 'NeedsYouBar.tsx'), 'utf8');
  const appStylesSrc = readFileSync(join(import.meta.dir, 'app-styles.ts'), 'utf8');

  ck('AgentsScreen 移除两套分支的实心未读胶囊（deptUnreadPill / backgroundColor: colors.accent）',
    !agentsSrc.includes('deptUnreadPill')
    && !/agent-group-unread-[\s\S]{0,160}backgroundColor:\s*colors\.accent/.test(agentsSrc));

  ck('AgentsScreen 搜索框到列表共用连续画布 colors.bg（移除首组全宽顶边硬横线与 listBg 断层）',
    agentsSrc.includes("const listChromeBg = glass || mobileGlowActive() ? 'transparent' : colors.bg;")
    && !agentsSrc.includes('isFirstSection && {\n                  borderTopWidth: StyleSheet.hairlineWidth,'));

  ck('AgentsScreen 分段器、窄屏重置入口与两套分组头接入 ≥44×44 热区、onFocus/onBlur 焦框、aria-expanded 与单层圆角卡片',
    agentsSrc.includes('testID={`agent-group-card-${section.title}`}')
    && agentsSrc.includes('rowStyles.cardCapTop')
    && agentsSrc.includes('rowStyles.cardCapBottom')
    && agentsSrc.includes('style={rowStyles.narrowTabResetTouch}')
    && agentsSrc.includes('narrowTabResetTouch: { minHeight: AGENT_LIST_SEAM_METRICS.tabsTouchHeight, minWidth: AGENT_LIST_SEAM_METRICS.tabsTouchHeight')
    && agentsSrc.includes("onFocus={() => setFocusedGroup(section.title)}")
    && agentsSrc.includes("onFocus={() => setFocusedTab(k)}")
    && agentsSrc.includes("aria-expanded"));

  ck('app-styles 会话行红色未读徽标经 resolveUnreadBadgeColors 解析以保证十组深浅 ≥ 4.5:1',
    appStylesSrc.includes('resolveUnreadBadgeColors(colors.failed)')
    && appStylesSrc.includes('backgroundColor: unreadBadgePalette.bg')
    && appStylesSrc.includes('color: unreadBadgePalette.text'));

  ck('NeedsYouBar 使用单层内嵌 card（radius.control、44px 折叠高、展开态同卡内细分割线、折叠零残留线）',
    needsYouSrc.includes('testID="needs-you-card"')
    && needsYouSrc.includes('testID="needs-you-sep"')
    && needsYouSrc.includes('borderRadius: radius.control')
    && needsYouSrc.includes('minHeight: 44')
    && needsYouSrc.includes('colors.groupedRowPressed')
    && needsYouSrc.includes('onVisibilityChange'));
}

// ── 5. 5 套主题 × 浅/深色 = 10 组合真实对比度（DoD 5） ────────────────────
{
  ck('THEME_STYLE_IDS 完整覆盖 5 套主题',
    THEME_STYLE_IDS.length === 5
    && ['neutral', 'warm-glow', 'mist', 'sage', 'dusk'].every(id => (THEME_STYLE_IDS as readonly string[]).includes(id)));

  for (const style of THEME_STYLE_IDS) {
    for (const mode of ['light', 'dark'] as const) {
      setThemeStyle(style);
      setThemeMode(mode);
      const tag = `${style}/${mode}`;
      const activeTabBg = mode === 'dark' ? colors.rowActive : colors.card;

      // 1) 主标题与选中分段文字 ≥ 4.5:1
      const titleOnCard = wcagContrastRatio(colors.text, colors.card);
      const activeTabText = pickAccessibleOnSurfaces(colors.text, [activeTabBg], 4.5, colors.text);
      const activeTabRatio = wcagContrastRatio(activeTabText, activeTabBg);
      ck(`${tag} 标题/选中分段文字 ≥ 4.5:1`, titleOnCard >= 4.5 && activeTabRatio >= 4.5,
        `title=${titleOnCard.toFixed(2)}, tab=${activeTabRatio.toFixed(2)}`);

      // 2) 未选中分段文字（含未读数）在 subtleFill / rowHover / groupedRowPressed 上均 ≥ 4.5:1
      const inactiveTabColor = pickAccessibleOnSurfaces(
        colors.textSecondary,
        [colors.subtleFill, colors.rowHover, colors.groupedRowPressed],
        4.5,
        colors.text,
      );
      const minInactiveRatio = Math.min(
        wcagContrastRatio(inactiveTabColor, colors.subtleFill),
        wcagContrastRatio(inactiveTabColor, colors.rowHover),
        wcagContrastRatio(inactiveTabColor, colors.groupedRowPressed),
      );
      ck(`${tag} 未选中分段文字在轨道/hover/press 上 ≥ 4.5:1`, minInactiveRatio >= 4.5,
        `min=${minInactiveRatio.toFixed(2)}, color=${inactiveTabColor}`);

      // 3) 分组头与 NeedsYouBar 计数/副文案在 card / rowHover / groupedRowPressed 上均 ≥ 4.5:1
      const metaColor = pickAccessibleOnSurfaces(
        colors.textSecondary,
        [colors.card, colors.rowHover, colors.groupedRowPressed],
        4.5,
        colors.text,
      );
      const minMetaRatio = Math.min(
        wcagContrastRatio(metaColor, colors.card),
        wcagContrastRatio(metaColor, colors.rowHover),
        wcagContrastRatio(metaColor, colors.groupedRowPressed),
      );
      ck(`${tag} 分组头/NeedsYou 计数文字在 card/hover/press 上 ≥ 4.5:1`, minMetaRatio >= 4.5,
        `min=${minMetaRatio.toFixed(2)}, color=${metaColor}`);

      // 4) chevron 与 2px focus ring ≥ 3.0:1
      const chevronColor = pickAccessibleOnSurfaces(
        colors.textSecondary,
        [colors.card, colors.rowHover, colors.groupedRowPressed],
        3.0,
        colors.text,
      );
      const minChevronRatio = Math.min(
        wcagContrastRatio(chevronColor, colors.card),
        wcagContrastRatio(chevronColor, colors.rowHover),
        wcagContrastRatio(chevronColor, colors.groupedRowPressed),
      );
      const focusRingColor = pickAccessibleOnSurfaces(
        colors.accent,
        [colors.card, colors.rowHover],
        3.0,
        colors.text,
      );
      const minFocusRatio = Math.min(
        wcagContrastRatio(focusRingColor, colors.card),
        wcagContrastRatio(focusRingColor, colors.rowHover),
      );
      const tabFocusRingColor = pickAccessibleOnSurfaces(
        colors.accent,
        [activeTabBg, colors.subtleFill],
        3.0,
        colors.text,
      );
      const minTabFocusRatio = Math.min(
        wcagContrastRatio(tabFocusRingColor, activeTabBg),
        wcagContrastRatio(tabFocusRingColor, colors.subtleFill),
      );
      ck(`${tag} chevron 与 2px focus ring ≥ 3.0:1`,
        minChevronRatio >= 3.0 && minFocusRatio >= 3.0 && minTabFocusRatio >= 3.0,
        `chev=${minChevronRatio.toFixed(2)}, focus=${minFocusRatio.toFixed(2)}, tabFocus=${minTabFocusRatio.toFixed(2)}`);

      // 5) 会话行红色未读数字徽标：数字对实底 ≥ 4.5:1，红徽标对 card/hover/active ≥ 3.0:1（#88308）
      const badgePalette = resolveUnreadBadgeColors(colors.failed);
      const badgeTextRatio = wcagContrastRatio(badgePalette.text, badgePalette.bg);
      const badgeSurfaceMin = Math.min(
        wcagContrastRatio(badgePalette.bg, colors.card),
        wcagContrastRatio(badgePalette.bg, colors.rowHover),
        wcagContrastRatio(badgePalette.bg, colors.rowActive),
      );
      ck(`${tag} 会话行红底未读数字 ≥ 4.5:1 且徽标对卡面 ≥ 3.0:1`,
        badgePalette.bg === UNREAD_BADGE_ACCESSIBLE_RED
        && badgeTextRatio >= 4.5
        && badgeSurfaceMin >= 3.0,
        `bg=${badgePalette.bg}, fg=${badgePalette.text}, text=${badgeTextRatio.toFixed(2)}, surfMin=${badgeSurfaceMin.toFixed(2)}`);
    }
  }
  // 对比度不足时回退 colors.text 的负例校验
  const fallbackHit = pickAccessibleOnSurfaces('#cccccc', ['#ffffff', '#f1f3f5'], 4.5, '#111111');
  ck('低对比前景色自动回退 colors.text', fallbackHit === '#111111');

  setThemeStyle(DEFAULT_THEME_STYLE);
  setThemeMode('dark');
}

console.log(`${pass}/${pass + fail} passed`);
process.exit(fail === 0 ? 0 : 1);
