import assert from 'node:assert/strict';
import { chatTheme } from './chat-theme';
import { colors, resolvePalette, setThemeMode, setThemePreference, themeMode, themePreference, themeStyle } from './theme';
import { contrastRatio } from './composer-variant-state';

const original = themePreference();
try {
  for (const app of ['light', 'dark'] as const) {
    setThemeMode(app);
    const before = { ...colors };
    for (const studio of ['dark', 'light'] as const) {
      const dock = chatTheme(studio);
      assert.equal(dock.mode, studio);
      const expected = resolvePalette(studio, themeStyle());
      for (const token of ['bg', 'card', 'inputBg', 'subtleFill', 'bubbleMine', 'text'] as const) {
        assert.equal(dock.colors[token], expected[token]);
      }
      for (const bg of [expected.card, expected.bg, expected.subtleFill, expected.inputBg]) {
        assert(contrastRatio(dock.colors.textMuted, bg) >= 4.5, `${studio} folded row on ${bg}`);
      }
      assert.equal(chatTheme().colors, colors);
      assert.deepEqual(colors, before);
      assert.equal(themeMode(), app);
      assert.equal(themePreference(), app);
    }
  }
} finally {
  setThemePreference(original);
}
console.log('chat-theme: 4 combinations passed');
