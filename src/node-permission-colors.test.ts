import { wcagContrastRatio } from './codex-quota-model';
import { nodePermissionColors } from './node-permission-colors';
import {
  colors, setThemeMode, setThemePreference, setThemeStyle, setThemeWhitePoint, THEME_STYLE_IDS,
  themeMode, themePreference, themeStyle, themeWhitePoint,
} from './theme';

const initial = { pref: themePreference(), style: themeStyle(), white: themeWhitePoint() };
let count = 0;
try {
  for (const white of [undefined, { r: 180, g: 180, b: 180 }]) {
    setThemeWhitePoint(white);
    for (const id of THEME_STYLE_IDS) for (const mode of ['light', 'dark'] as const) {
      setThemeStyle(id);
      setThemeMode(mode);
      const before = JSON.stringify(colors);
      const p = nodePermissionColors();
      if (before !== JSON.stringify(colors) || themeStyle() !== id || themeMode() !== mode) throw Error('global theme changed');
      if (id === 'warm-glow') {
        if (p.accent === colors.accent) throw Error('selection still shares the warm chrome accent');
      } else if (p.accent !== colors.accent || p.card !== colors.card) throw Error('lost selected theme');
      const check = (fg: keyof typeof p, bg: keyof typeof p, min = 4.5) => {
        const ratio = wcagContrastRatio(p[fg], p[bg]);
        if (ratio < min) throw Error(`${id}/${mode} ${fg} on ${bg}: ${ratio} < ${min}`);
        count++;
      };
      check('accent', 'tonalBg');
      check('textSecondary', 'tonalBg');
      check('textMuted', 'subtleFill');
      check('textMuted', 'bg');
      check('textMuted', 'tonalBg');
      check('onAccent', 'accent');
      check('accent', 'subtleFill', 3);
      for (const track of ['switchTrackOff', 'switchTrackOn', 'switchTrackRisk'] as const) {
        check(track, 'card', 3);
        check('onSolid', track, 3);
      }
      if (mode === 'dark') check('onSolid', 'card', 3);
      check('failed', 'riskBg');
      check('onAccent', 'failed');
    }
  }
} finally {
  setThemeWhitePoint(initial.white);
  setThemeStyle(initial.style);
  setThemePreference(initial.pref);
}
console.log(`node permission contrast: ${count} passed`);
