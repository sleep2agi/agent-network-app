import type { StudioMember, StudioRequirementItem } from './studio-model';

type Person = Pick<StudioMember, 'nodeId' | 'alias' | 'displayName' | 'code'>;
type Assignment = Pick<StudioRequirementItem, 'ownerNodeId' | 'ownerLabel' | 'ownerIsHuman'>;

// A roster can be scoped to one team. Never substitute a local namesake for
// a known person who is outside that scope. Older cards may only carry a name.
export function studioOwnerLookup<T extends Person>(people: readonly T[]) {
  const ids = new Map<string, T>();
  const names = new Map<string, T | null>();
  for (const person of people) {
    ids.set(person.nodeId, person);
    for (const raw of [person.alias, person.displayName, person.code]) {
      const key = raw?.trim().toLowerCase();
      if (!key) continue;
      const previous = names.get(key);
      names.set(key, previous === undefined || previous?.nodeId === person.nodeId ? person : null);
    }
  }
  return ({ ownerNodeId, ownerLabel, ownerIsHuman }: Assignment): T | undefined => {
    if (ownerIsHuman) return undefined;
    if (ownerNodeId) return ids.get(ownerNodeId);
    const label = ownerLabel.trim();
    return ids.get(label) ?? names.get(label.toLowerCase()) ?? undefined;
  };
}
