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

type Contact = { nodeId: string; alias: string; displayName: string; avatarUrl?: string | null };

// A search can match a team, employee code or substring. Only an exact
// personal name replaces the lead. Count matches before filtering by access:
// an unavailable namesake must never make a different person the default.
export function studioCardContacts(
  directory: ReadonlyMap<string, string> | undefined, lead: Contact | null | undefined,
  query: string, members: readonly Contact[] = [],
): { direct: Contact | null; choices: Contact[] } {
  const name = query.trim().toLowerCase();
  const exact = name ? members.filter(m =>
    m.alias.toLowerCase() === name || m.displayName.toLowerCase() === name) : [];
  const reachable = (m: Contact) => directory?.get(m.nodeId) === m.alias;
  if (exact.length > 1) return { direct: null, choices: exact.filter(reachable) };
  const target = exact[0] ?? lead;
  return { direct: target && reachable(target) ? target : null, choices: [] };
}
