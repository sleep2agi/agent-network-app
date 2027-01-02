import assert from 'node:assert/strict';
import { resolvePalette, THEME_STYLE_IDS } from './theme';
import { wcagContrastRatio } from './codex-quota-model';
import { taskBadgeInk } from './task-badge-ink';
import { desktopBubbleCap, replyOuterWidth } from './bubble-layout';

assert.equal(replyOuterWidth(2560, 0, 76), 640);
assert.equal(replyOuterWidth(2560, 0, 76), desktopBubbleCap(true, 2560)?.maxWidth);
assert.equal(replyOuterWidth(320, 1024, 76), 244);
assert.equal(replyOuterWidth(0, 390, 76), 314);

let checks = 0;
for (const style of THEME_STYLE_IDS) {
  for (const mode of ['light', 'dark'] as const) {
    for (const wp of [undefined, { r: 255, g: 218, b: 180 }, { r: 180, g: 180, b: 180 }]) {
      const p = resolvePalette(mode, style, wp);
      const card = mode === 'dark' ? p.rowActive : p.card;
      const pairs = [
        [p.text, card], [p.textSecondary, card], [p.textSecondary, p.bg],
        [p.textSecondary, p.card], [p.text, p.subtleFill], [p.textSecondary, p.subtleFill],
        [p.text, p.railActiveBg], [p.textSecondary, p.railBg], [p.accent, p.railBg],
      ];
      for (const { color, backgroundColor } of Object.values(taskBadgeInk(p, card))) {
        pairs.push([color, backgroundColor]);
      }
      for (const [fg, bg] of pairs) {
        assert.ok(wcagContrastRatio(fg, bg) >= 4.5, `${style} ${mode} ${fg} on ${bg}`);
        checks++;
      }
    }
  }
}
console.log(`Passed ${checks} workspace contrast checks and message width cases`);
