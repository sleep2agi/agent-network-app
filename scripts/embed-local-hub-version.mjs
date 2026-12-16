// Both the original IIFE and resolveServerVersion read this hook before the
// package.json fallback (unavailable in a compiled sidecar). Replace only
// the hook in the temporary source copy, preserving the Hub's diagnostics.
export function embedLocalHubVersion(source, version) {
  const hook = 'process.env.ANET_EMBEDDED_COMMHUB_VERSION';
  const legacy = /^\s*const embedded = process\.env\.ANET_EMBEDDED_COMMHUB_VERSION\?\.trim\(\)/m;
  const resolved = /^const RESOLVED_VERSION = resolveServerVersion\(process\.env\.ANET_EMBEDDED_COMMHUB_VERSION,/m;
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version) ||
      source.split(hook).length !== 2 ||
      !(legacy.test(source) && source.includes('const SERVER_VERSION = (() => {') ||
        resolved.test(source) && source.includes('const SERVER_VERSION = RESOLVED_VERSION.version;'))) {
    throw new Error('CommHub version hook changed; refusing an unversioned sidecar build');
  }
  return source.replace(hook, JSON.stringify(version));
}
