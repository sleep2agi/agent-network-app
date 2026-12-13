// #6186 — 节点详情页移动端重设计 + 职责介绍收敛 + 10 主题对比度纯模型与源码护栏单测。
// @ts-expect-error app tsconfig 不带 node 类型；运行时由 bun 提供。
import { readFileSync } from 'node:fs';
import { formatNodeIdentitySubline, formatRuntimeBrandLabel } from './runtime-brand';
import {
  NODE_SECTIONS,
  desktopHeaderShowsInlineQuota,
  formatNodeStatusLabel,
  groupNodeSections,
  resolveDegradedHeaderColors,
  resolveNodeDetailSurfaceColors,
  resolveNodeRailItemColors,
  visibleNodeSections,
} from './node-page-model';
import { wcagContrastRatio as contrastRatio } from './codex-quota-model';
import {
  THEME_STYLES,
  colors,
  setThemeMode,
  setThemeStyle,
  themeMode,
  themeStyle,
} from './theme';

let passed = 0;
let total = 0;
const failures: string[] = [];
function ck(name: string, ok: boolean, detail?: string) {
  total++;
  if (ok) {
    passed++;
  } else {
    failures.push(`${name}${detail ? ` (${detail})` : ''}`);
  }
}

// 1. 品牌文字格式化与两行身份头第二行（无 🚫 感孤立图标、无悬挂分隔点）
ck('grok-sdk / grok-build-acp / grok-build-cli -> Grok',
  formatRuntimeBrandLabel('grok-sdk') === 'Grok'
  && formatRuntimeBrandLabel('grok-build-acp') === 'Grok'
  && formatRuntimeBrandLabel('grok-build-cli') === 'Grok');

ck('known runtime families map to clean brand names',
  formatRuntimeBrandLabel('antigravity-acp') === 'Antigravity'
  && formatRuntimeBrandLabel('claude-code-cli') === 'Claude'
  && formatRuntimeBrandLabel('codex-app-server') === 'Codex'
  && formatRuntimeBrandLabel('opencode-sdk · v2') === 'OpenCode');

ck('unknown runtime preserves trimmed raw string; empty -> null',
  formatRuntimeBrandLabel('  custom-runner-v9  ') === 'custom-runner-v9'
  && formatRuntimeBrandLabel('') === null
  && formatRuntimeBrandLabel('   ') === null
  && formatRuntimeBrandLabel(null) === null);

ck('identity subline joins brand and model without dangling dots',
  JSON.stringify(formatNodeIdentitySubline({ runtime: 'grok-sdk', model: 'grok-4.20' })) === JSON.stringify({ brand: 'Grok', model: 'grok-4.20', text: 'Grok · grok-4.20' })
  && JSON.stringify(formatNodeIdentitySubline({ runtime: 'custom-v1', model: 'm-1' })) === JSON.stringify({ brand: 'custom-v1', model: 'm-1', text: 'custom-v1 · m-1' })
  && JSON.stringify(formatNodeIdentitySubline({ runtime: '', model: 'gpt-5.5' })) === JSON.stringify({ brand: null, model: 'gpt-5.5', text: 'gpt-5.5' })
  && JSON.stringify(formatNodeIdentitySubline({ runtime: 'grok-sdk', model: '' })) === JSON.stringify({ brand: 'Grok', model: null, text: 'Grok' })
  && JSON.stringify(formatNodeIdentitySubline({ runtime: null, model: null })) === JSON.stringify({ brand: null, model: null, text: '' }));

ck('status label maps working/idle/offline/error/blocked cleanly',
  formatNodeStatusLabel('working', true) === '工作中'
  && formatNodeStatusLabel('idle', true) === '在线'
  && formatNodeStatusLabel('online', true) === '在线'
  && formatNodeStatusLabel('working', false) === '离线'
  && formatNodeStatusLabel('offline', false) === '离线'
  && formatNodeStatusLabel('error', true) === '异常'
  && formatNodeStatusLabel('blocked', true) === '阻塞');

// 2. 分区语义分组：全量 11 分区、只读去危险操作、缺能力无空组
{
  const full = visibleNodeSections({ readOnly: false, hasRulesTarget: true, skillsCapable: true, secretsCapable: true, permissionsAllowed: true });
  const groups = groupNodeSections(full);
  ck('full 11 sections group into 5 non-empty groups with danger standalone last',
    full.length === 11
    && groups.length === 5
    && groups[0].map(s => s.key).join(',') === 'overview'
    && groups[1].map(s => s.key).join(',') === 'model,secrets,rules,skills,files'
    && groups[2].map(s => s.key).join(',') === 'tasks,schedules,logs'
    && groups[3].map(s => s.key).join(',') === 'permissions'
    && groups[4].map(s => s.key).join(',') === 'danger');

  const allLabels = groups.flat().map(s => s.label);
  ck('sheet preserves full section names (项目文件夹 / 定时任务 / 运行日志 / 危险操作)',
    allLabels.includes('项目文件夹') && allLabels.includes('定时任务') && allLabels.includes('运行日志') && allLabels.includes('危险操作')
    && allLabels.length === NODE_SECTIONS.length);

  const ro = visibleNodeSections({ readOnly: true, hasRulesTarget: true, skillsCapable: true, secretsCapable: true, permissionsAllowed: true });
  const roGroups = groupNodeSections(ro);
  ck('readOnly omits danger group cleanly without trailing empty group',
    roGroups.length === 4 && !roGroups.flat().some(s => s.key === 'danger'));

  const minimal = visibleNodeSections({ readOnly: true, hasRulesTarget: false, skillsCapable: false, secretsCapable: false, permissionsAllowed: false });
  const minGroups = groupNodeSections(minimal);
  ck('missing optional capabilities emit zero empty groups',
    minGroups.every(g => g.length > 0)
    && minGroups.length === 3
    && minGroups[1].map(s => s.key).join(',') === 'model,files');
}

// 3. 桌面端同行额度阈值
ck('desktopHeaderShowsInlineQuota switches cleanly at 920px',
  desktopHeaderShowsInlineQuota(1280) === true
  && desktopHeaderShowsInlineQuota(920) === true
  && desktopHeaderShowsInlineQuota(919) === false
  && desktopHeaderShowsInlineQuota(390) === false);

// 4. 5 主题 × 深浅 2 模式（10 组合）× 5 控件类型 × 3 交互态实色对比度矩阵
{
  const prevStyle = themeStyle();
  const prevMode = themeMode();
  const kinds = ['primary', 'cardRow', 'iconOnBg', 'iconOnCard', 'dangerRow'] as const;
  const states = ['default', 'hovered', 'pressed'] as const;
  let worstText = Infinity;
  let worstFocus = Infinity;
  const badCases: string[] = [];

  for (const style of THEME_STYLES) {
    for (const mode of ['light', 'dark'] as const) {
      setThemeStyle(style);
      setThemeMode(mode);
      for (const kind of kinds) {
        for (const state of states) {
          const res = resolveNodeDetailSurfaceColors(colors, mode, { kind, state });
          const fgCr = contrastRatio(res.fg, res.bg);
          const subCr = contrastRatio(res.subFg, res.bg);
          const ringBg = kind === 'iconOnBg' ? colors.bg : colors.card;
          const ringCr = contrastRatio(res.focusRing, ringBg);
          if (fgCr < worstText) worstText = fgCr;
          if (subCr < worstText) worstText = subCr;
          if (ringCr < worstFocus) worstFocus = ringCr;
          if (fgCr < 4.5 || subCr < 4.5 || ringCr < 3) {
            badCases.push(`${style}/${mode}/${kind}/${state}: fg=${fgCr.toFixed(2)} sub=${subCr.toFixed(2)} ring=${ringCr.toFixed(2)}`);
          }
        }
      }
    }
  }
  setThemeStyle(prevStyle);
  setThemeMode(prevMode);

  ck('10 themes × 5 kinds × 3 states pass WCAG AA (text ≥ 4.5, focus ring ≥ 3.0)',
    badCases.length === 0,
    badCases.length ? badCases.slice(0, 4).join('; ') : `worstText=${worstText.toFixed(2)} worstFocus=${worstFocus.toFixed(2)}`);

  // 4b. R1 — 10 主题 × 详情头部降级徽标（默认/按压）+ 桌面侧栏分区项（含危险操作 默认/悬停/选中/按压）
  const badDegraded: string[] = [];
  const badRail: string[] = [];
  let worstDegraded = Infinity;
  let worstRailDanger = Infinity;
  for (const style of THEME_STYLES) {
    for (const mode of ['light', 'dark'] as const) {
      setThemeStyle(style);
      setThemeMode(mode);
      for (const pressed of [false, true]) {
        const d = resolveDegradedHeaderColors(colors, mode, { pressed });
        const fgCr = contrastRatio(d.fg, d.bg);
        const borderCr = contrastRatio(d.border, colors.bg);
        const ringCr = contrastRatio(d.focusRing, colors.bg);
        if (fgCr < worstDegraded) worstDegraded = fgCr;
        if (fgCr < 4.5 || borderCr < 3 || ringCr < 3) {
          badDegraded.push(`${style}/${mode}/pressed=${pressed}: fg=${fgCr.toFixed(2)} border=${borderCr.toFixed(2)} ring=${ringCr.toFixed(2)}`);
        }
      }
      for (const danger of [false, true]) {
        for (const active of [false, true]) {
          for (const state of states) {
            const r = resolveNodeRailItemColors(colors, mode, { danger, active, state });
            const fgCr = contrastRatio(r.fg, r.bg);
            const iconCr = contrastRatio(r.iconFg, r.bg);
            const ringCr = contrastRatio(r.focusRing, r.bg);
            if (danger && fgCr < worstRailDanger) worstRailDanger = fgCr;
            if (fgCr < 4.5 || iconCr < 3 || ringCr < 3) {
              badRail.push(`${style}/${mode}/danger=${danger}/active=${active}/${state}: fg=${fgCr.toFixed(2)} icon=${iconCr.toFixed(2)} ring=${ringCr.toFixed(2)}`);
            }
          }
        }
      }
    }
  }
  setThemeStyle(prevStyle);
  setThemeMode(prevMode);

  ck('R1: 10 themes × header DegradedBadge (default/pressed) pass WCAG AA (text ≥ 4.5, border & ring ≥ 3.0)',
    badDegraded.length === 0,
    badDegraded.length ? badDegraded.slice(0, 4).join('; ') : `worstDegraded=${worstDegraded.toFixed(2)}`);
  ck('R1: 10 themes × desktop rail items (incl. 危险操作 default/hovered/active/pressed) pass WCAG AA (text ≥ 4.5, icon & ring ≥ 3.0)',
    badRail.length === 0,
    badRail.length ? badRail.slice(0, 4).join('; ') : `worstRailDanger=${worstRailDanger.toFixed(2)}`);
}

// 5. 源码护栏
{
  const detailSrc = readFileSync(new URL('./NodeDetailScreen.tsx', import.meta.url), 'utf8');
  const sheetsSrc = readFileSync(new URL('./NodeDetailMobileSheets.tsx', import.meta.url), 'utf8');
  const descSrc = readFileSync(new URL('./NodeDescriptionCard.tsx', import.meta.url), 'utf8');
  const degradedSrc = readFileSync(new URL('./DegradedBadge.tsx', import.meta.url), 'utf8');
  const tokenSrc = readFileSync(new URL('./TokenUsageCard.tsx', import.meta.url), 'utf8');

  ck('R1: DegradedBadge header hit ≥44×44 + resolveDegradedHeaderColors; TokenUsageCard card 24h/7d hit ≥44×44 + focusRing; desktop rail minHeight ≥44 + resolveNodeRailItemColors',
    degradedSrc.includes('resolveDegradedHeaderColors(')
    && degradedSrc.includes('minHeight: 44,')
    && degradedSrc.includes('minWidth: 44,')
    && tokenSrc.includes('segBtnCardHit: {')
    && tokenSrc.includes('minHeight: 44,')
    && tokenSrc.includes('webFocusRing(focusedTab === k)')
    && detailSrc.includes('resolveNodeRailItemColors(')
    && detailSrc.includes('minHeight: Math.max(44, ds(44)),'));

  ck('NodeDetailScreen removes isolated RuntimeLogo pill and wires #6186 sheets & single-row picker',
    detailSrc.includes('formatNodeIdentitySubline(')
    && detailSrc.includes('testID="node-section-picker-trigger"')
    && detailSrc.includes('testID="node-header-more"')
    && detailSrc.includes('<NodeSectionPickerSheet')
    && detailSrc.includes('<NodeDetailMoreSheet')
    && !detailSrc.includes('node-detail-runtime-logo-')
    && !detailSrc.includes('<RuntimeLogo'));

  ck('NodeDetailMobileSheets enforces keyboard focus trap, Esc keyup swallow, non-focusable backdrop, and zero pressed opacity drop',
    sheetsSrc.includes("e.key === 'Tab'")
    && sheetsSrc.includes("e.key === 'Escape'")
    && sheetsSrc.includes("doc.addEventListener('keyup'")
    && sheetsSrc.includes('tabIndex: -1')
    && sheetsSrc.includes('focusable={false}')
    && !/pressed\s*&&\s*\{\s*opacity/.test(sheetsSrc));

  ck('NodeDescriptionCard enforces 52px single-row empty state, single editHint in edit mode, and zero pressed opacity drop',
    descSrc.includes('minHeight: 52')
    && descSrc.includes("t('nodeDesc.editHint')")
    && descSrc.includes('testID="node-description-edit"')
    && descSrc.includes('testID="node-description-empty"')
    && descSrc.includes('testID="node-description-expand"')
    && !/pressed\s*&&\s*\{\s*opacity/.test(descSrc));
}

if (failures.length) {
  for (const f of failures) console.error(`FAIL: ${f}`);
  console.log(`\n${passed}/${total} passed`);
  process.exit(1);
}
console.log(`node-detail-6186: ${passed}/${total} passed`);
