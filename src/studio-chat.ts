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

type Contact = { nodeId: string; alias: string; displayName: string };

// The card normally names its lead. A single exact name in the search box
// selects that employee in this team, with their actual alias on the button.
export function studioCardContact(
  directory: ReadonlyMap<string, string> | undefined, lead: Contact | null | undefined,
  query: string, matches: readonly Contact[] = [],
) {
  const name = query.trim().toLowerCase();
  // Search also matches substrings, team names and employee codes. Only
  // exact personal names can replace the lead. Never guess between namesakes.
  let exact: Contact | undefined;
  if (name) {
    for (const m of matches) {
      if (m.alias.toLowerCase() !== name && m.displayName.toLowerCase() !== name) continue;
      if (exact) return null;
      exact = m;
    }
  }
  const target = exact ?? lead;
  return target && directory?.get(target.nodeId) === target.alias ? target : null;
}
