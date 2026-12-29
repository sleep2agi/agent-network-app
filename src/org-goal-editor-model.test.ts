// #6989 PR1 — Unit & wiring tests for the full-height dual-pane Markdown Org Goal editor.
// Run: bun src/org-goal-editor-model.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyOrgGoalMarkdownAction,
  hasUnsavedOrgGoalChanges,
  isOrgGoalSaveShortcut,
  ORG_GOAL_SPLIT_MIN_WIDTH,
  resolveOrgGoalEditorMode,
} from './org-goal-editor-model';

let pass = 0;
let total = 0;
const ck = (name: string, ok: boolean, extra = '') => {
  total++;
  if (ok) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    console.log(`  ✗ ${name}${extra ? ` (${extra})` : ''}`);
  }
};

const ROOT = join(import.meta.dir, '..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n?/g, '\n');

console.log('# 1 Editor mode & Markdown quick-insert helpers');
ck('Wide viewport (>= 760) supports split mode; narrow viewport (390) collapses split to edit',
  ORG_GOAL_SPLIT_MIN_WIDTH === 760
  && resolveOrgGoalEditorMode('split', 1080) === 'split'
  && resolveOrgGoalEditorMode('split', 760) === 'split'
  && resolveOrgGoalEditorMode('split', 390) === 'edit'
  && resolveOrgGoalEditorMode('preview', 390) === 'preview'
  && resolveOrgGoalEditorMode('edit', 1080) === 'edit');

ck('H2 on empty doc inserts "## " prefix cleanly', applyOrgGoalMarkdownAction('', null, 'h2', '重点').text === '## ');
ck('H3 after non-empty line inserts newline + "### "', applyOrgGoalMarkdownAction('第一段', { start: 3, end: 3 }, 'h3', '重点').text === '第一段\n### ');
ck('List prefixes every selected line with "- "', applyOrgGoalMarkdownAction('条目一\n条目二', { start: 0, end: 7 }, 'list', '重点').text === '- 条目一\n- 条目二');
ck('Bold wraps selected range with **...**', applyOrgGoalMarkdownAction('交付大窗口', { start: 2, end: 5 }, 'bold', '重点').text === '交付**大窗口**');
const boldEmpty = applyOrgGoalMarkdownAction('前缀 ', { start: 3, end: 3 }, 'bold', '重点');
ck('Bold with empty selection inserts placeholder and selects it', boldEmpty.text === '前缀 **重点**' && boldEmpty.selection.start === 5 && boldEmpty.selection.end === 7);
ck('HR inserts horizontal rule cleanly', applyOrgGoalMarkdownAction('第一段', { start: 3, end: 3 }, 'hr', '重点').text === '第一段\n\n---\n\n');

ck('Cmd+S and Ctrl+S trigger save; plain s or Alt+S do not',
  isOrgGoalSaveShortcut({ key: 's', metaKey: true })
  && isOrgGoalSaveShortcut({ key: 'S', ctrlKey: true })
  && !isOrgGoalSaveShortcut({ key: 's' })
  && !isOrgGoalSaveShortcut({ key: 's', metaKey: true, altKey: true })
  && !isOrgGoalSaveShortcut({ key: 'k', metaKey: true }));

ck('Unsaved change detector checks both touched flag and actual diff',
  !hasUnsavedOrgGoalChanges({ goal: 'A', doc: 'B' }, { goal: 'A', doc: 'B' }, { goal: true, doc: true })
  && !hasUnsavedOrgGoalChanges({ goal: 'A', doc: 'B' }, { goal: 'A2', doc: 'B' }, { goal: false, doc: false })
  && hasUnsavedOrgGoalChanges({ goal: 'A', doc: 'B' }, { goal: 'A2', doc: 'B' }, { goal: true, doc: false })
  && hasUnsavedOrgGoalChanges({ goal: 'A', doc: 'B' }, { goal: 'A', doc: 'B2' }, { goal: false, doc: true }));

console.log('# 2 UI & wiring contracts (#6989 PR1)');
const paneSrc = read('src/OrgGoalEditorPane.tsx');
const cardSrc = read('src/OrgGoalCard.tsx');

ck('OrgGoalEditorPane removes black focus outline, provides 3 modes (edit/split/preview), toolbar, Cmd/Ctrl+S, and unsaved confirm',
  paneSrc.includes("outlineStyle: 'none'")
  && paneSrc.includes('org-goal-mode-${m.key}')
  && paneSrc.includes("key: 'edit'")
  && paneSrc.includes("key: 'split'")
  && paneSrc.includes("key: 'preview'")
  && paneSrc.includes('org-goal-md-${act.key}')
  && paneSrc.includes("key: 'h2'")
  && paneSrc.includes("key: 'bold'")
  && paneSrc.includes('org-goal-discard-confirm')
  && paneSrc.includes('isOrgGoalSaveShortcut')
  && !paneSrc.includes('<Modal'));

ck('OrgGoalCard replaces cramped maxWidth={560} dialog with spacious full-height DialogFrame + OrgGoalEditorPane',
  !cardSrc.includes('maxWidth={560}')
  && cardSrc.includes('<OrgGoalEditorPane')
  && cardSrc.includes('maxWidth={1160}')
  && cardSrc.includes('scroll={false}')
  && cardSrc.includes('sectioned'));

for (const f of ['src/org-goal-editor-model.ts', 'src/OrgGoalEditorPane.tsx']) {
  ck(`${f} has zero console.* logs`, !/\bconsole\.(log|info|warn|error|debug)\s*\(/.test(read(f)));
}

console.log(`\norg-goal-editor-model: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
