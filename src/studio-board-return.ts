import { registerTranslations, t } from './i18n';
import type { StudioRequirementItem } from './studio-model';

registerTranslations({
  'studio.backToBoard': ['返回看板 · {code}', 'Back to board · {code}'],
});

export function boardReturnLabel(item: Pick<StudioRequirementItem, 'seq' | 'code' | 'id'>) {
  const code = typeof item.seq === 'number' ? `#${item.seq}` : item.code || item.id.slice(0, 6).toUpperCase();
  return t('studio.backToBoard', { code });
}

// Leave half a chip in view when five full labels won't fit. Use a minimum
// rather than a hard width so large counts and scaled text can grow.
export function boardFilterMinWidth(viewport: number, gap: number) {
  const stride = 96 + gap;
  if (!viewport || viewport >= 5 * stride - gap) return 44;
  const whole = Math.max(1, Math.floor(viewport / stride - 0.5));
  return Math.max(96, Math.floor(viewport / (whole + 0.5)) - gap);
}
