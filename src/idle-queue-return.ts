import type { HubTask, Session } from './api';
import { isMineInChat, type MyMessage, type MyTaskScope } from './chat-my-tasks';
import { parseHubTimestampMs } from './chat-waiting-stage';
import type { ObservedExecution } from './execution-counts';
import { queueDisplay, readQueueReceipt } from './task-queue-receipt';

export type IdleNode = { alias: string; network: string; nodeId: string; until: number };
export type ReturnPage = { receipts: Map<string, string>; until: number };
export type ReturnTarget = { taskId: string; receipt: string; until: number };

// One normal 30s status poll plus a grace period. Do not infer idle from a
// missing session, an empty task list, a name collision or the local clock.
export function idleNode(rows: readonly Session[], network: string | undefined, alias: string, now: number): IdleNode | null {
  if (!network || !alias) return null;
  const matches = rows.filter(s => s.network_id === network && s.alias === alias);
  const node = matches[0];
  if (matches.length !== 1 || node.status !== 'idle' || !node.node_id || node.degraded?.length) return null;
  return { alias, network, nodeId: node.node_id, until: now + 45_000 };
}

// The conversation cache keeps older pages. Only a successful incoming task
// read may vouch for a receipt, never a cached bubble or an SSE count alone.
export function returnPage(rows: readonly HubTask[], now: number): ReturnPage | null {
  const receipts = new Map<string, string>();
  for (const row of rows) {
    if (!row.task_id || row.status !== 'failed' || row.queue?.phase !== 'not_started') continue;
    const q = readQueueReceipt(row);
    const revision = q && queueDisplay(q, now).replacement;
    if (revision) receipts.set(row.task_id, revision);
  }
  return receipts.size ? { receipts, until: now + 45_000 } : null;
}

export function idleReturns(
  messages: readonly MyMessage[], scope: MyTaskScope, node: IdleNode, page: ReturnPage,
  counts: ObservedExecution | null, now: number,
): ReturnTarget[] {
  if (scope.network !== node.network || scope.alias !== node.alias || (scope.nodeId && node.nodeId !== scope.nodeId)
    || now >= node.until || now >= page.until) return [];
  if (counts && (counts.network_id !== node.network || counts.target !== node.alias ||
    counts.partial || counts.executing || counts.queued || counts.waiting)) return [];

  const targets: ReturnTarget[] = [];
  for (const m of messages) {
    if (!m.task_id || !page.receipts.has(m.task_id) || m.to_node_id !== node.nodeId ||
      m.status !== 'failed' || !m.content?.trim() || !isMineInChat(m, scope)) continue;
    const q = readQueueReceipt(m);
    const receipt = q && queueDisplay(q, now).replacement;
    const expires = parseHubTimestampMs(m.expires_at);
    if (!receipt || receipt !== page.receipts.get(m.task_id) || !expires || expires - now <= 1000) continue;
    targets.push({ taskId: m.task_id, receipt, until: Math.min(node.until, page.until, expires - 1000) });
  }
  return targets;
}
