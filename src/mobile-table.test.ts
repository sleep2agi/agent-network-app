// #6181 — Mobile & desktop real Markdown table layout, column width budgeting,
// scroll hints, WCAG contrast across all 5 themes × light/dark, and static guards.
import fs from 'node:fs';
import path from 'node:path';
import {
  cellA11yLabel,
  computeScrollHintState,
  estimateCellTextWidth,
  fallbackTableContentWidth,
  isNumericCellText,
  isNumericColumn,
  normalizeTableRows,
  planTableLayout,
  reportTableLayout,
  tableLayoutFor,
} from './table-layout';
import { markdownLayout, replyOuterWidth } from './bubble-layout';
import { THEME_STYLE_IDS, resolvePalette } from './theme';

let p = 0;
let t = 0;
const ck = (n: string, c: boolean, detail = '') => {
  t++;
  if (c) {
    p++;
    console.log('✅', n);
  } else {
    console.log('❌', n, detail);
  }
};

// 1. Never falls back to stacked Key-Value mode on any platform/column count/width
for (const cols of [1, 2, 3, 4, 5, 6]) {
  for (const native of [true, false]) {
    const mode = tableLayoutFor(cols, native);
    ck(`tableLayoutFor(${cols}, native=${native}) never stacked`, mode === 'grid-flex' || mode === 'grid-scroll', `got ${mode}`);
  }
}
ck('reportTableLayout never returns stacked at narrow width', reportTableLayout(3, 280, false, true) === 'grid-flex');
ck('reportTableLayout enters grid-scroll for 6 columns at 300', reportTableLayout(6, 300, false, true) === 'grid-scroll');

for (const estimate of [320, 390, 592, 864, NaN]) {
  const content = Math.max(1, replyOuterWidth(0, estimate, 68) - 32);
  ck(`unmeasured reply content budget at ${estimate}`, Number.isFinite(content) && content > 0);
}

// 2. Row normalization (widest row determines column count, missing cells padded)
const ragged = normalizeTableRows([['类型', '待审'], ['需求', '3', '待拍板'], ['PR']]);
ck('ragged rows normalized to widest row (3 cols)', ragged.columns === 3 && ragged.header.length === 3 && ragged.body[0].length === 3 && ragged.body[1].length === 3);
ck('missing trailing cells padded with empty string', ragged.header[2] === '' && ragged.body[1][1] === '' && ragged.body[1][2] === '');
ck('empty table normalizes cleanly', normalizeTableRows([]).columns === 0);

// 3. Numeric column detection
ck('numeric cell detection recognizes integers, decimals, percents, units, ratios',
  isNumericCellText('0') && isNumericCellText('12') && isNumericCellText('94.5%')
  && isNumericCellText('128ms') && isNumericCellText('12/20') && isNumericCellText('3 条')
  && !isNumericCellText('PASS') && !isNumericCellText('待拍板') && !isNumericCellText('v0.2.700'));
ck('numeric column ignores empty/placeholder cells', isNumericColumn(['3', '12', '0', '—', '']) === true);
ck('mixed text+number column stays left-aligned', isNumericColumn(['3', '待审']) === false);

// 4. 11823 repro: 3 columns × 3 short rows at W=300 on 390px phone -> fits directly without horizontal scroll
const table11823 = [
  ['类型', '待审', '操作'],
  ['需求', '3', '待拍板'],
  ['PR', '12', '审合'],
  ['缺陷', '0', '—'],
];
const plan11823 = planTableLayout(table11823, { contentWidth: 300, compact: true, fontScale: 1, borderWidth: 1 });
ck('11823 3-col short table fits directly in W=300 (grid-flex, 0 horizontal scroll)', plan11823.mode === 'grid-flex', JSON.stringify(plan11823));
ck('11823 phone metrics: 14/20 font, padX=10, padY=8', plan11823.fontSize === 14 && plan11823.lineHeight === 20 && plan11823.padX === 10 && plan11823.padY === 8);
ck('11823 column widths sum exactly to inner budget (298px)', plan11823.totalWidth === 298 && plan11823.columnPlans.reduce((s, c) => s + c.width, 0) === 298, `total=${plan11823.totalWidth}`);
ck('11823 numeric column is right-aligned & compact; action column receives most leftover width',
  plan11823.columnPlans[1].align === 'right'
  && plan11823.columnPlans[1].numeric === true
  && plan11823.columnPlans[0].align === 'left'
  && plan11823.columnPlans[1].width >= 52 && plan11823.columnPlans[1].width <= 76
  && plan11823.columnPlans[0].width >= 60 && plan11823.columnPlans[0].width <= 104
  && plan11823.columnPlans[2].width > plan11823.columnPlans[0].width
  && plan11823.columnPlans[2].width > plan11823.columnPlans[1].width,
  JSON.stringify(plan11823.columnPlans.map(c => c.width)));

// 5. 2-col and 4-col short tables adapt directly at W=300
const table2 = [
  ['项', '说明'],
  ['连接复用', '同一条长连接承载所有节点的推送，断线后自动重连'],
  ['状态', '在线'],
];
const plan2 = planTableLayout(table2, { contentWidth: 300, compact: true, fontScale: 1, borderWidth: 1 });
ck('2-col short table fits directly at W=300 with description getting wider share',
  plan2.mode === 'grid-flex' && plan2.columnPlans[1].width > plan2.columnPlans[0].width,
  JSON.stringify(plan2.columnPlans.map(c => c.width)));

const table4 = [
  ['端', '版本', '通过', '备注'],
  ['iOS', '0.2.7', '18', '正常'],
  ['Win', '0.2.7', '22', '待测'],
];
const plan4 = planTableLayout(table4, { contentWidth: 300, compact: true, fontScale: 1, borderWidth: 1 });
ck('4-col short table fits directly at W=300 (grid-flex)', plan4.mode === 'grid-flex' && plan4.totalWidth === 298, JSON.stringify(plan4.columnPlans.map(c => c.width)));

// 6. 5-col wide table: scrolls horizontally on 390px phone (W=300), flattens directly on 1280px desktop (W=608)
const table5 = [
  ['模块', '负责人', '状态', '耗时', '核心说明'],
  ['认证网关', '通信鸽4号', '已通过', '128ms', '核验跨网隔离与 token 续期链路'],
  ['消息同步', '通信鸽2号', '待复测', '42ms', '详见 [迁移记录](https://example.org/very/long/path/report?run=6181)'],
  ['桌面渲染', '通信鸽3号', '已通过', '18ms', '零横溢出，`scrollLeft` 平滑变化'],
];
const plan5Phone = planTableLayout(table5, { contentWidth: 300, compact: true, fontScale: 1, borderWidth: 1 });
ck('5-col wide table enters grid-scroll at W=300 without hardcoding 150px per col',
  plan5Phone.mode === 'grid-scroll'
  && plan5Phone.totalWidth > 300
  && !plan5Phone.columnPlans.every(c => c.width === 150)
  && plan5Phone.columnPlans[3].numeric === true
  && plan5Phone.columnPlans[3].align === 'right'
  && plan5Phone.columnPlans[4].width > plan5Phone.columnPlans[3].width,
  JSON.stringify({ mode: plan5Phone.mode, total: plan5Phone.totalWidth, widths: plan5Phone.columnPlans.map(c => c.width) }));

const plan5Desktop = planTableLayout(table5, { contentWidth: 608, compact: false, fontScale: 1, borderWidth: 1 });
ck('5-col wide table flattens directly at W=608 desktop (grid-flex, padX=12, 14/21)',
  plan5Desktop.mode === 'grid-flex'
  && plan5Desktop.padX === 12
  && plan5Desktop.lineHeight === 21
  && plan5Desktop.totalWidth === 606,
  JSON.stringify({ mode: plan5Desktop.mode, total: plan5Desktop.totalWidth, widths: plan5Desktop.columnPlans.map(c => c.width) }));

// 7. Inline markdown links measure visible text, not raw URL length
const linkW = estimateCellTextWidth('[记录](https://example.org/a/very/long/url/that/should/not/bloat/columns)', 14, 10);
const plainW = estimateCellTextWidth('记录', 14, 10);
ck('markdown link width tracks visible label, not hidden URL', linkW === plainW, `linkW=${linkW} plainW=${plainW}`);

// 8. 320px narrow phone & 17px large font scale cleanly without crashing or negative widths
const plan320 = planTableLayout(table11823, { contentWidth: 224, compact: true, fontScale: 1.25, borderWidth: 1 });
ck('320px + large font keeps positive readable columns',
  plan320.columnPlans.every(c => c.width >= 50) && (plan320.mode === 'grid-flex' || plan320.totalWidth > 224),
  JSON.stringify({ mode: plan320.mode, widths: plan320.columnPlans.map(c => c.width) }));
ck('fallbackTableContentWidth stays sane across phone/desktop',
  fallbackTableContentWidth(320, true) >= 180 && fallbackTableContentWidth(390, true) >= 240 && fallbackTableContentWidth(1280, false) >= 500);

// 9. Scroll hint state transitions (start -> middle -> end) & non-overflow
ck('non-overflow table hides both fade hints', (() => {
  const s = computeScrollHintState(0, 298, 298);
  return !s.overflow && !s.canScrollLeft && !s.canScrollRight;
})());
ck('overflow start: right hint only', (() => {
  const s = computeScrollHintState(0, 560, 298);
  return s.overflow && !s.canScrollLeft && s.canScrollRight;
})());
ck('overflow middle: both hints visible', (() => {
  const s = computeScrollHintState(120, 560, 298);
  return s.overflow && s.canScrollLeft && s.canScrollRight;
})());
ck('overflow end: left hint only, right disappears', (() => {
  const s = computeScrollHintState(262, 560, 298);
  return s.overflow && s.canScrollLeft && !s.canScrollRight;
})());

// 10. Screen reader association label
ck('cellA11yLabel pairs header with plain text value',
  cellA11yLabel('待审', '**12**', 1) === '待审: 12'
  && cellA11yLabel('操作', '', 2) === '操作: 空'
  && cellA11yLabel('', '值', 3) === '第 4 列: 值');

// 11. DoD #5: WCAG contrast across all 5 themes × light/dark (text/header/link ≥ 4.5:1; focus ring ≥ 3:1)
const lum = (hex: string) => {
  const v = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map(i => {
    const s = Number.parseInt(v.slice(i, i + 2), 16) / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
for (const style of THEME_STYLE_IDS) {
  for (const mode of ['light', 'dark'] as const) {
    const pal = resolvePalette(mode, style);
    const bodyText = contrast(pal.text, pal.card);
    const headText = contrast(pal.text, pal.subtleFill);
    const bodyLink = contrast(pal.accent, pal.card);
    const headLink = contrast(pal.accent, pal.subtleFill);
    const codeText = contrast(pal.text, pal.inputBg);
    const focusRingOnCard = contrast(pal.accent, pal.card);
    const focusRingOnBg = contrast(pal.accent, pal.bg);
    const focusRingOnMine = contrast(pal.accent, pal.bubbleMine);
    const ok = bodyText >= 4.5 && headText >= 4.5 && bodyLink >= 4.5 && headLink >= 4.5 && codeText >= 4.5
      && focusRingOnCard >= 3.0 && focusRingOnBg >= 3.0 && focusRingOnMine >= 3.0;
    ck(`WCAG ${style}/${mode} table surfaces & focus ring`, ok,
      `body=${bodyText.toFixed(2)} head=${headText.toFixed(2)} link=${bodyLink.toFixed(2)}/${headLink.toFixed(2)} focus=${focusRingOnMine.toFixed(2)}`);
  }
}

// 12. Static wiring guards on MarkdownMessage.tsx
const src = fs.readFileSync(path.join(__dirname, 'MarkdownMessage.tsx'), 'utf8').replace(/\r\n?/g, '\n');
ck('table block delegates to TableBlock', /if \(block\.kind === 'table'\) return <TableBlock key=\{index\} rows=\{block\.rows\}[^>]*\/>;/.test(src));
ck('stacked KV mode completely removed from MarkdownMessage.tsx', !src.includes('report-table-stacked') && !src.includes('{cell.label}：'));
ck('TableBlock uses planTableLayout, MineBubble surface reset, radius.md, subtleFill & card',
  src.includes('planTableLayout(')
  && src.includes('<MineBubble value={false}>')
  && src.includes('borderRadius: radius.md')
  && src.includes('backgroundColor: colors.subtleFill')
  && src.includes('backgroundColor: colors.card'));
ck('wide table ScrollView locks native height (flexGrow: 0) and enables nested/directional scroll',
  src.includes('nestedScrollEnabled')
  && src.includes('directionalLockEnabled')
  && src.includes('flexGrow: 0, flexShrink: 0')
  && src.includes('pointerEvents="none"'));
ck('table layout fragments avoid flexBasis 0 / flex: n',
  !('flex' in markdownLayout().tableCellFlex) && !('flexBasis' in markdownLayout().tableCellFlex));

console.log(`\n${p}/${t} passed`);
process.exit(p === t ? 0 : 1);
