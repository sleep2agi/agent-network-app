import type { HubNode } from './api';

type Recipient = Pick<HubNode, 'node_id' | 'alias'> & { network_id?: string | null };

// Chat sends by alias. Resolve against the entire scoped roster before a team
// filter hides duplicates. Status-only and external employees are display only.
export function studioChatDirectory(
  roster: readonly Recipient[], networkId: string | null,
): ReadonlyMap<string, string> {
  const targets = new Map<string, string>();
  if (!networkId?.trim()) return targets;
  const aliases = new Map<string, string>();
  for (const { node_id: id, alias, network_id: scope } of roster) {
    if (!id?.trim() || !alias?.trim() || (scope && scope !== networkId)) continue;
    aliases.set(alias, aliases.has(alias) ? '' : id);
    targets.set(id, targets.has(id) ? '' : alias);
  }
  for (const [id, alias] of targets) if (aliases.get(alias) !== id) targets.delete(id);
  return targets;
}
