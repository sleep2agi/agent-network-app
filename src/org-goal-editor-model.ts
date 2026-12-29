// #6989 — Pure model for the full-height split Markdown Org Goal editor (zero RN/Tauri imports).

export type OrgGoalEditorMode = 'edit' | 'split' | 'preview';
export type OrgGoalMarkdownAction = 'h2' | 'h3' | 'list' | 'bold' | 'hr';
export type TextSelectionRange = { start: number; end: number };

export const ORG_GOAL_SPLIT_MIN_WIDTH = 760;

export function resolveOrgGoalEditorMode(requested: OrgGoalEditorMode, width: number): OrgGoalEditorMode {
  if (requested === 'split' && width > 0 && width < ORG_GOAL_SPLIT_MIN_WIDTH) return 'edit';
  return requested;
}

export function isOrgGoalSaveShortcut(e: { key?: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean }): boolean {
  if (!e || e.altKey) return false;
  if (!e.metaKey && !e.ctrlKey) return false;
  return e.key === 's' || e.key === 'S';
}

export function hasUnsavedOrgGoalChanges(
  initial: { goal: string; doc: string },
  current: { goal: string; doc: string },
  touched: { goal: boolean; doc: boolean },
): boolean {
  return (touched.goal && current.goal !== initial.goal) || (touched.doc && current.doc !== initial.doc);
}

export function applyOrgGoalMarkdownAction(
  doc: string,
  selection: TextSelectionRange | null,
  action: OrgGoalMarkdownAction,
  boldPlaceholder = 'key point',
): { text: string; selection: TextSelectionRange } {
  const len = doc.length;
  const start = selection ? Math.max(0, Math.min(len, selection.start)) : len;
  const end = selection ? Math.max(start, Math.min(len, selection.end)) : len;
  const before = doc.slice(0, start);
  const selected = doc.slice(start, end);
  const after = doc.slice(end);
  const needsLeadingNewline = before.length > 0 && !before.endsWith('\n');

  if (action === 'bold') {
    const inner = selected || boldPlaceholder;
    const text = `${before}**${inner}**${after}`;
    const selStart = before.length + 2;
    return { text, selection: { start: selStart, end: selStart + inner.length } };
  }

  if (action === 'hr') {
    const prefix = before.length === 0 ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    const suffix = after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
    const insert = `${prefix}---${suffix}`;
    const caret = before.length + insert.length;
    return { text: `${before}${insert}${after}`, selection: { start: caret, end: caret } };
  }

  if (action === 'list') {
    const block = selected
      ? selected.split('\n').map(line => (line.startsWith('- ') ? line : `- ${line}`)).join('\n')
      : '- ';
    const lead = needsLeadingNewline ? '\n' : '';
    const insert = `${lead}${block}`;
    const caret = before.length + insert.length;
    return { text: `${before}${insert}${after}`, selection: { start: caret, end: caret } };
  }

  const heading = action === 'h2' ? '## ' : '### ';
  const lead = needsLeadingNewline ? '\n' : '';
  const insert = `${lead}${heading}${selected}`;
  const caret = before.length + insert.length;
  return { text: `${before}${insert}${after}`, selection: { start: caret, end: caret } };
}
