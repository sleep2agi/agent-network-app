import { dueMarker, dueSettled, type DueAt } from './due-marker';
import { markdownToPlainText } from './markdown-plain-text';
import { usableEvent } from './requirement-last-event';
import { parseEvents } from './task-activity-model';
import { cardComments } from './task-comments-model';
import { REQ_PRIORITIES, type Requirement } from './requirements-model';

export const reasons = ['waiting', 'overdue', 'unassigned'] as const;
export type AttentionReason = typeof reasons[number];

// Use only the already visible, filtered rows. Each count is independent;
// an overdue card may also have an explicit request for this account.
export function attentionGroups(rows: readonly Requirement[], username: string, meId: string | null, at: DueAt) {
  const groups: Record<AttentionReason, Requirement[]> = { waiting: [], overdue: [], unassigned: [] };
  const tag = meId && username.trim() ? '待' + username.trim() : null;
  for (const row of rows) {
    if (dueSettled(row)) continue;
    if (tag && row.tags?.includes(tag)) groups.waiting.push(row);
    if (row.due && dueMarker(row, at).kind === 'overdue') groups.overdue.push(row);
    // A legacy free-text assignment counts. A Hub that omitted both fields
    // supplied no evidence that the card needs an owner.
    if ((row.owner !== undefined || row.agentOwner !== undefined) &&
      !row.owner && !row.agentOwner && !row.assignee.trim()) groups.unassigned.push(row);
  }
  const mine = (row: Requirement) => row.owner?.kind === 'user' && row.owner.id === meId;
  for (const reason of reasons) {
    groups[reason].sort((a, b) =>
      Number(mine(b)) - Number(mine(a)) ||
      REQ_PRIORITIES.indexOf(a.priority) - REQ_PRIORITIES.indexOf(b.priority) ||
      (a.due || '~').localeCompare(b.due || '~'));
  }
  return groups;
}

export function firstOpenStep(row: Requirement) {
  return row.checklist?.find(step => !step.done && step.text.trim())?.text.trim().replace(/\s+/g, ' ');
}

// Comments can supersede an unchecked step without changing updatedAt.
// Use the same freshness rule as the card, never an older discussion.
export function attentionComment(row: Requirement | undefined) {
  const ev = row && usableEvent(row)?.ev;
  if (ev?.type !== 'comment' || !ev.summary) return;
  return markdownToPlainText(ev.summary).replace(/\s+/g, ' ').trim() || undefined;
}

// An edit to tags can hide the answer immediately preceding it. Preview
// only this card's last two replies when explicitly requested.
export function recentReplies(raw: unknown, id: string) {
  return cardComments(parseEvents(raw).events.filter(ev => ev.requirementId === id))
    .slice(-2).reverse().map(reply => ({
      ...reply, text: markdownToPlainText(reply.text.slice(0, 400)).replace(/\s+/g, ' ').trim(),
    }));
}
