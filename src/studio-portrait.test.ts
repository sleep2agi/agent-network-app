import assert from 'node:assert/strict';
import { planAvatarFile } from './lib/avatar-resolve';
import { studioPortraitPlan } from './studio-portrait';

const alias = 'MES·排产';
const hub = { nodeAliases: new Set([alias]), map: {} };
const fallback = planAvatarFile(alias, hub);
assert.deepEqual(studioPortraitPlan(alias, null), { source: fallback, fallback });
assert.equal(studioPortraitPlan('通信N站马', null).source, 'file:intern_avatar.png');
for (const url of ['/avatars/avatar-12.webp', 'https://example.invalid/custom.png']) {
  const source = planAvatarFile(alias, { ...hub, map: { [alias]: url } });
  assert.deepEqual(studioPortraitPlan(alias, url), { source, fallback });
}
assert.equal(studioPortraitPlan(alias, 'data:image/png;base64,AAAA').source, 'remote:data:image/png;base64,AAAA');
assert.equal(studioPortraitPlan(alias, '/unavailable.webp').source, fallback);
assert.equal(studioPortraitPlan(alias, 'file:///private/avatar.png').source, fallback);
console.log('PASS Studio portraits follow the chat alias, selected picture and default fallback');
