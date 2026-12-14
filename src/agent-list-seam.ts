/**
 * #6179 — Agent 列表顶栏分段器、「需要你」入口与分组列表交界处视觉重做纯逻辑模块。
 *
 * 零 React Native 依赖，可直接由 `bun test` 单元测试与渲染层共用：
 * 1. 统一外侧边距（390px 手机 16px，桌面侧栏 12px，超窄态 10px），确保搜索栏、筛选工具行与
 *    分组卡片外缘误差 ≤ 1px。#6236 手机端将「需要你」放在筛选行右侧。
 * 2. 单层顶级分组卡片首尾圆角判定（折叠态四角圆角，展开态仅头部顶圆角 + 组内最后一行底圆角，
 *    子部门保留缩进并在同一张卡片表面内延续，杜绝卡套卡）；
 * 3. 分组头未读与在线统计排版（全宽 `18 条未读` + `4/4 在线`，窄侧栏 `≤ 320px` 收缩为 `未读 18` + `4/4`，
 *    无实心红/蓝胶囊，同时保留完整无障碍读屏文案）；
 * 4. WCAG 对比度安全前景色解析（文字 ≥ 4.5:1，图标/chevron/2px focus ring ≥ 3:1，不足时回退 `colors.text`）。
 */
import type { GroupBy } from './agent-list-grouping';
import { groupCountLabel } from './agent-list-grouping';
import { pickAccessibleColor, wcagContrastRatio } from './codex-quota-model';
import { formatUnreadBadge } from './unread-ledger';

export const AGENT_LIST_SEAM_METRICS = {
  /** 手机端左右统一外边距（390px 视口卡片宽 358px）。 */
  phoneOuterInset: 16,
  /** 桌面侧栏左右统一外边距。 */
  compactOuterInset: 12,
  /** 分段器视觉轨道高度。 */
  tabsTrackHeight: 36,
  /** 分段器整行触控热区高度。 */
  tabsTouchHeight: 44,
  /** 独立显示时，「需要你」距分段器热区底部间距（4px）+ 自身折叠高（44px）+ 距首组间距（8px）= 56px。 */
  needsYouTopGapBelowTabs: 4,
  needsYouCollapsedHeight: 44,
  needsYouBottomGap: 8,
  needsYouHeaderPadX: 12,
  /** 无「需要你」条（0 条或不支持）时分段器到首组距离。 */
  firstGroupGapWithoutNeedsYou: 8,
  /** 一级分组卡片之间间距。 */
  groupCardGap: 8,
  /** 分组头最小热区高度与左右内边距。 */
  groupHeaderMinHeight: 44,
  groupHeaderPadX: 12,
  /** 窄侧栏收缩阈值（<= 320px）。 */
  narrowHeaderThresholdPx: 320,
  /** 大字号换行阈值（>= 17px）。 */
  largeFontWrapThresholdPx: 17,
} as const;

export interface OuterInsetInput {
  compact: boolean;
  isNarrow: boolean;
  spacingMd: number;
  spacingLg: number;
  narrowInset: number;
}

/** 搜索栏 / 分段器 / NeedsYouBar / 分组卡片共用的外侧水平边距。 */
export function agentListOuterInset(input: OuterInsetInput): number {
  if (input.isNarrow) return input.narrowInset;
  return input.compact ? input.spacingMd : input.spacingLg;
}

/**
 * 桌面 `SectionList` 已有 `contentContainerStyle.paddingHorizontal = spacing.sm`（8px），
 * 分组卡片在其内部只需补足差值即可与上方搜索栏 / 分段器 / NeedsYouBar 外缘 0px 误差对齐。
 */
export function groupCardHorizontalMargin(input: {
  compact: boolean;
  outerInset: number;
  compactListPadX: number;
}): number {
  if (!input.compact) return input.outerInset;
  return Math.max(0, input.outerInset - input.compactListPadX);
}

export interface GroupCardCaps {
  /** 是否开启一张新的一级分组卡片（depth === 0 或列表首个分区）。 */
  isCardStart: boolean;
  /** 本分区头部是否位于卡片最上方（应用顶圆角 radius.surface）。 */
  headerRoundTop: boolean;
  /** 本分区头部是否同时是整张卡片最底端（如折叠态空分区：四角圆角）。 */
  headerRoundBottom: boolean;
  /** 本分区末尾行是否是整张一级卡片的最后一行（应用底圆角 radius.surface）。 */
  lastRowRoundBottom: boolean;
  /** 本分区头部上方是否需要 8px 组间画布空隙（仅非首个一级卡片）。 */
  hasTopGap: boolean;
  /** 子部门在父卡片内衔接时的顶部分割线（无嵌套卡片）。 */
  isSubInParentCard: boolean;
}

/**
 * 计算每个可见分区在一级单层分组卡片中的首尾圆角与衔接关系。
 * 子部门（depth > 0）不另起卡片，而是缩进承接在父级同一张 `colors.card` 表面内。
 */
export function computeGroupCardCaps(
  sections: ReadonlyArray<{ dataLength: number; depth: number }>,
): GroupCardCaps[] {
  const out: GroupCardCaps[] = [];
  for (let i = 0; i < sections.length; i += 1) {
    const cur = sections[i];
    const next = sections[i + 1];
    const isCardStart = i === 0 || cur.depth === 0;
    const isCardEndSection = !next || next.depth === 0;
    const hasRows = cur.dataLength > 0;
    out.push({
      isCardStart,
      headerRoundTop: isCardStart,
      headerRoundBottom: isCardEndSection && !hasRows,
      lastRowRoundBottom: isCardEndSection && hasRows,
      hasTopGap: i > 0 && isCardStart,
      isSubInParentCard: i > 0 && !isCardStart,
    });
  }
  return out;
}

export interface GroupHeaderMetaInput {
  groupBy: GroupBy;
  online: number;
  total: number;
  unread: number;
  /** 是否处于窄侧栏（<= 320px）或紧凑侧栏形态。 */
  compactWidth: boolean;
}

export interface GroupHeaderMeta {
  /** 未读提示纯文字（0 时为 null；禁止实心胶囊）。 */
  unreadText: string | null;
  /** 右侧人数 / 在线比例纯文字。 */
  countText: string;
  /** 读屏使用的完整未读与人数摘要。 */
  a11ySummary: string;
}

/** 格式化分组头未读与右侧统计文案，保证两套分支与读屏口径一致。 */
export function formatGroupHeaderMeta(input: GroupHeaderMetaInput): GroupHeaderMeta {
  const badge = formatUnreadBadge(input.unread);
  const exactUnread = badge ? Math.floor(input.unread) : 0;
  const unreadText = badge
    ? (input.compactWidth ? `未读 ${badge.text}` : `${badge.text} 条未读`)
    : null;
  // 仅视觉保留 99+ 上限；读屏保留真实未读整数（0 条时不读未读）。
  const unreadA11y = badge ? `${exactUnread} 条未读` : '';

  const baseCount = groupCountLabel(input.groupBy, input.online, input.total);
  const countText = input.groupBy === 'department'
    ? (input.compactWidth ? baseCount.text : `${baseCount.text} 在线`)
    : baseCount.text;
  const countA11y = input.groupBy === 'department'
    ? `${input.online}/${input.total} 在线`
    : baseCount.a11y;

  const a11ySummary = unreadA11y ? `${unreadA11y}，${countA11y}` : countA11y;
  return { unreadText, countText, a11ySummary };
}

/**
 * 判定分组头是否需要切到两行折行排布（标题独占首行，未读与统计在次行清晰排布），
 * 防止窄侧栏（<= 320px）或大字号（>= 17px）下数字被裁切或与标题重叠。
 */
export function shouldWrapGroupHeaderMeta(input: {
  containerWidth: number;
  titleFontSizePx: number;
  hasUnread: boolean;
}): boolean {
  if (input.titleFontSizePx >= AGENT_LIST_SEAM_METRICS.largeFontWrapThresholdPx) {
    return true;
  }
  if (
    input.containerWidth > 0
    && input.containerWidth <= AGENT_LIST_SEAM_METRICS.narrowHeaderThresholdPx
    && input.hasUnread
  ) {
    return true;
  }
  return false;
}

/**
 * 在一个或多个实际合成底色上解析满足最小对比度（文字 4.5 / 图标与焦框 3.0）的安全前景色，
 * 任一底色不达标时回退至 `fallback`（通常为 `colors.text`）。
 */
export function pickAccessibleOnSurfaces(
  preferred: string,
  surfaces: ReadonlyArray<string>,
  minRatio: number,
  fallback: string,
): string {
  for (const bg of surfaces) {
    if (pickAccessibleColor(preferred, bg, minRatio, fallback) !== preferred) {
      return fallback;
    }
  }
  return preferred;
}

/** 满足纯白前景 ≥ 4.5:1（4.83:1）且在五套浅/深色卡片上均 ≥ 3.0:1 的红色未读徽标实底。 */
export const UNREAD_BADGE_ACCESSIBLE_RED = '#dc2626';

/**
 * 解析会话行红色未读数字徽标的实底与前景（#6179 R1 #88308）：
 * 保留红色标记；若当前主题 `colors.failed` 对纯白已达 WCAG AA ≥ 4.5:1（浅色 `#dc2626` = 4.83:1）则沿用，
 * 否则（深色 `#ef4444` 仅 3.76:1）局部切至 `#dc2626`（纯白字 4.83:1，深色卡面 3.55–3.67:1），确保 10 组全达标。
 */
export function resolveUnreadBadgeColors(preferredBg: string): { bg: string; text: string } {
  if (wcagContrastRatio('#ffffff', preferredBg) >= 4.5) {
    return { bg: preferredBg, text: '#ffffff' };
  }
  return { bg: UNREAD_BADGE_ACCESSIBLE_RED, text: '#ffffff' };
}
