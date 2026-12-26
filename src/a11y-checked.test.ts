// @ts-nocheck -- repository test scripts run directly under Bun.
// #547 — react-native-web 0.21 does not map `accessibilityState.checked` to DOM `aria-checked`.
// 1) Real react-native-web DOM regression proof (renderToStaticMarkup)
// 2) Repo-wide static guard ensuring every `accessibilityState` containing `checked`
//    is accompanied by `aria-checked` / `ariaChecked` / `a11yChecked`.
// run: bun src/a11y-checked.test.ts
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Pressable, View } from 'react-native-web';
import { a11yChecked } from './a11y-checked';

let pass = 0;
let total = 0;
const ck = (name: string, cond: boolean, detail?: unknown) => {
  total++;
  if (cond) {
    pass++;
    console.log('✅', name);
  } else {
    console.error('❌', name, detail ?? '');
  }
};

/** Strip JS/TS comments while preserving line count and string contents so comments never false-positive. */
function stripComments(src: string): string {
  return src.replace(
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (m) => {
      if (m.startsWith('//') || m.startsWith('/*')) return m.replace(/[^\n]/g, ' ');
      return m;
    },
  );
}

/** Find JSX elements with `accessibilityState` containing `checked` that lack `aria-checked` / `ariaChecked` / `a11yChecked`. */
function findMissingAriaChecked(source: string): Array<{ line: number; snippet: string }> {
  const clean = stripComments(source);
  const violations: Array<{ line: number; snippet: string }> = [];
  const re = /accessibilityState\s*=\s*\{(?:\{[^}]*\}|[^{}]*\{[^}]*\}[^{}]*)\}/gs;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean)) !== null) {
    if (!/\bchecked\b/.test(m[0])) continue;
    const tagStart = clean.lastIndexOf('<', m.index);
    if (tagStart < 0) continue;
    let depth = 0;
    let tagEnd = m.index + m[0].length;
    for (let i = m.index + m[0].length; i < clean.length; i++) {
      const ch = clean[i];
      if (ch === '{') depth++;
      else if (ch === '}') depth = Math.max(0, depth - 1);
      else if (ch === '>' && depth === 0) {
        tagEnd = i + 1;
        break;
      }
    }
    const tag = clean.slice(tagStart, tagEnd);
    if (/\baria-checked\s*=|\bariaChecked\s*=|\ba11yChecked\s*\(|['"]aria-checked['"]\s*:/.test(tag)) continue;
    const line = source.slice(0, m.index).split('\n').length;
    violations.push({ line, snippet: m[0].replace(/\s+/g, ' ').trim() });
  }
  return violations;
}

function collectSourceFiles(rootDir: string): string[] {
  const out: string[] = [];
  const appTsx = join(rootDir, 'App.tsx');
  out.push(appTsx);
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      const st = statSync(full);
      if (st.isDirectory()) {
        if (name === 'node_modules') continue;
        walk(full);
      } else if ((name.endsWith('.ts') || name.endsWith('.tsx')) && !name.endsWith('.test.ts') && !name.endsWith('.test.tsx')) {
        out.push(full);
      }
    }
  };
  walk(join(rootDir, 'src'));
  return out.sort();
}

// 1. Real react-native-web DOM behavior proof (#547)
{
  const bareCheckedHtml = renderToStaticMarkup(
    React.createElement(Pressable, { accessibilityRole: 'radio', accessibilityState: { checked: true } }),
  );
  ck('RN-web 0.21 基线复现：仅传 accessibilityState.checked 不产出 aria-checked',
    bareCheckedHtml.includes('role="radio"') && !bareCheckedHtml.includes('aria-checked'));

  const helperTrue = renderToStaticMarkup(
    React.createElement(Pressable, { accessibilityRole: 'radio', ...a11yChecked(true, { selected: true }) }),
  );
  const helperFalse = renderToStaticMarkup(
    React.createElement(Pressable, { accessibilityRole: 'checkbox', ...a11yChecked(false, { disabled: true }) }),
  );
  const helperMixed = renderToStaticMarkup(
    React.createElement(View, { accessibilityRole: 'checkbox', ...a11yChecked('mixed') }),
  );
  ck('a11yChecked 在真实 RN-web DOM 上精确输出 aria-checked="true" / "false" / "mixed"',
    helperTrue.includes('aria-checked="true"')
    && helperFalse.includes('aria-checked="false"')
    && helperMixed.includes('aria-checked="mixed"'));

  const props = a11yChecked(true, { selected: true, disabled: false });
  ck('a11yChecked 同时保留原生 accessibilityState（iOS/Android 无回归）',
    props['aria-checked'] === true
    && props.accessibilityState.checked === true
    && props.accessibilityState.selected === true
    && props.accessibilityState.disabled === false);
}

// 2. Static guard self-test (positive + negative probes)
{
  const bad1 = `<Pressable accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={fn} />`;
  const bad2 = `<Pressable accessibilityRole="checkbox" accessibilityState={selecting ? { checked: on } : undefined} />`;
  const bad3 = `<Pressable\n  accessibilityRole="switch"\n  accessibilityState={{\n    checked: enabled,\n    disabled,\n  }}\n/>`;
  const good1 = `<Pressable accessibilityRole="radio" accessibilityState={{ checked: on }} aria-checked={on} />`;
  const good2 = `<RowShell accessibilityRole="radio" accessibilityState={{ checked: selected }} ariaChecked={selected} />`;
  const good3 = `<Pressable accessibilityRole="checkbox" {...a11yChecked(on)} />`;
  const good4 = `<Pressable accessibilityRole="radio" accessibilityState={{ checked: on }} {...({ 'aria-checked': on })} />`;
  const ignore1 = `<Pressable accessibilityRole="button" accessibilityState={{ expanded: open, disabled: busy }} />`;
  const ignore2 = `// <Pressable accessibilityState={{ checked: true }} />\nconst x = 1;`;

  ck('判据自检：能捕获单行、三元条件及多行缺失 aria-checked，且放行合规写法与非 checked/注释',
    findMissingAriaChecked(bad1).length === 1
    && findMissingAriaChecked(bad2).length === 1
    && findMissingAriaChecked(bad3).length === 1
    && findMissingAriaChecked(good1).length === 0
    && findMissingAriaChecked(good2).length === 0
    && findMissingAriaChecked(good3).length === 0
    && findMissingAriaChecked(good4).length === 0
    && findMissingAriaChecked(ignore1).length === 0
    && findMissingAriaChecked(ignore2).length === 0);
}

// 3. settings-kit RowShell fallback guard
{
  const kitSrc = readFileSync(join(import.meta.dir, 'settings-kit.tsx'), 'utf8');
  ck('settings-kit RowShell 自动兜底映射 accessibilityState?.checked -> aria-checked，SettingsChoiceRow 显式透传',
    kitSrc.includes('accessibilityState?.checked')
    && kitSrc.includes("'aria-checked':")
    && /SettingsChoiceRow[\s\S]{0,600}ariaChecked=\{selected\}/.test(kitSrc));
}

// 4. Full repo scan (App.tsx + src/**/*.{ts,tsx})
{
  const rootDir = join(import.meta.dir, '..');
  const files = collectSourceFiles(rootDir);
  const allViolations: string[] = [];
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    if (!src.includes('accessibilityState')) continue;
    const hits = findMissingAriaChecked(src);
    for (const h of hits) {
      allViolations.push(`${relative(rootDir, file).replace(/\\/g, '/')}:${h.line} (${h.snippet})`);
    }
  }
  ck(`全仓扫描（${files.length} 个源文件）：所有含 accessibilityState.checked 的控件均已补齐 aria-checked`,
    files.length >= 100 && allViolations.length === 0,
    allViolations.length ? `\n  ${allViolations.slice(0, 15).join('\n  ')}${allViolations.length > 15 ? `\n  ... +${allViolations.length - 15} more` : ''}` : '');
}

console.log(`\nSUMMARY: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
