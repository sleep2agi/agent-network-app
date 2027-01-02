import { mixHex, type colors } from './theme';
import { wcagContrastRatio } from './codex-quota-model';

// Resolve once per stylesheet. A semantic red that passes on white can fail on
// a tinted badge, particularly on a dark card or with a custom white point.
export function taskBadgeInk(palette: typeof colors, surface: string) {
  const tint = (tone: string) => {
    const backgroundColor = mixHex(surface, tone, 0.10);
    for (let step = 0; step < 10; step++) {
      const color = step ? mixHex(tone, palette.text, step / 10) : tone;
      if (wcagContrastRatio(color, backgroundColor) >= 4.5) return { color, backgroundColor };
    }
    return { color: palette.text, backgroundColor };
  };
  return { urgent: tint(palette.failed), soon: tint(palette.blocked) };
}
