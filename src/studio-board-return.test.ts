import assert from 'node:assert/strict';
import { setLanguagePreference } from './i18n';
import { boardFilterMinWidth, boardReturnLabel, filterOffsetReached, filterRestoreReady } from './studio-board-return';
import { studioBoardPage, studioBoardShelf } from './studio-layout';

for (const [viewport, gap] of [[188, 5], [272, 2], [366, 2], [450, 5]]) {
  const chip = boardFilterMinWidth(viewport, gap);
  const visible = Math.floor(viewport / (chip + gap));
  const peek = viewport - visible * (chip + gap);
  assert(visible >= 1 && visible < 5);
  assert(peek >= chip * 0.4 && peek <= chip * 0.6);
}
assert.equal(boardFilterMinWidth(720, 5), 44);

for (const lang of ['zh', 'en'] as const) {
  setLanguagePreference(lang);
  const back = lang === 'zh' ? '返回看板' : 'Back to board';
  assert.equal(boardReturnLabel({ id: 'internal', seq: 6879, code: '#6879' }), `${back} · #6879`);
  assert.equal(boardReturnLabel({ id: 'external', code: 'UI-27' }), `${back} · UI-27`);
  assert.equal(boardReturnLabel({ id: 'abcdef1234' }), `${back} · ABCDEF`);
}

for (const width of [584, 1022]) {
  const page = studioBoardPage(width, 1, 30, 0, undefined, true);
  const selected = studioBoardPage(width, 1, 30, page.perPage + 1, undefined, true);
  assert.equal(selected.current, 1);
  const shelf = studioBoardShelf(1, false, true);
  assert(shelf.height >= 44 + shelf.card);
}
assert(!filterRestoreReady(537, 0, 777));
assert(!filterRestoreReady(537, 240, 752));
assert(!filterOffsetReached(537, 512));
assert(filterRestoreReady(537, 240, 777));
assert(filterOffsetReached(537, 536.5));
assert(filterRestoreReady(268, 240, 752));
assert(filterOffsetReached(268, 268));
console.log('studio-board-return: passed');
