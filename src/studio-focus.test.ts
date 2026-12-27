import assert from 'node:assert/strict';
import { focusEscapeLayer, studioEscape } from './studio-focus';
import { setLanguagePreference, t } from './i18n';
import './i18n-studio';

const layers = { modal: true, menu: true, results: true, chat: true, inspector: true, panorama: true };
for (const layer of ['modal', 'menu', 'results', 'chat', 'inspector', 'panorama'] as const) {
  assert.equal(focusEscapeLayer(layers), layer);
  layers[layer] = false;
}
assert.equal(focusEscapeLayer(layers), 'focus');

for (const event of [
  { key: 'F11' }, { key: 'f', ctrlKey: true, metaKey: true },
  { key: 'Escape', defaultPrevented: true }, { key: 'Escape', repeat: true },
  { key: 'Escape', isComposing: true }, { key: 'Escape', shiftKey: true },
]) assert.equal(studioEscape(event as KeyboardEvent), false);

for (const language of ['zh', 'en'] as const) {
  setLanguagePreference(language);
  assert.match(t('studio.present'), /专注视图|Focus view/);
  assert.match(t('studio.focusExitHint'), /Esc/);
  for (const shortcut of ['F11', 'F11 / ⌃⌘F']) {
    for (const key of ['studio.windowEnter', 'studio.windowExit']) {
      assert(t(key, { shortcut }).includes(shortcut));
      assert(!t(key, { shortcut }).includes('Esc'));
    }
  }
}
console.log('studio-focus: passed');
