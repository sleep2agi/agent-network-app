import { planAvatarFile } from './lib/avatar-resolve';

const empty = { nodeAliases: new Set<string>(), map: {} };

// A Studio snapshot can arrive before the contacts view or contain two
// employees with the same display name. Resolve against its own alias + URL,
// without overwriting the app-wide contacts cache. Sessions without a node
// row use AliasAvatar (including its local avatar) in StudioPortrait.
export function studioPortraitPlan(alias: string, avatarUrl: string | null) {
  const fallback = planAvatarFile(alias, empty);
  const url = avatarUrl?.trim();
  if (!url) return { source: fallback, fallback };
  // Preserve inline photos supplied by existing team adapters.
  const plan = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(url)
    ? 'remote:' + url
    : planAvatarFile(alias, { nodeAliases: new Set([alias]), map: { [alias]: url } });
  return { source: plan === 'none' ? fallback : plan, fallback };
}
