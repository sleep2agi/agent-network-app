import { registerTranslations, t } from './i18n';
import type { StudioRequirementItem } from './studio-model';

registerTranslations({
  'studio.backToBoard': ['返回看板 · {code}', 'Back to board · {code}'],
});

export function boardReturnLabel(item: Pick<StudioRequirementItem, 'seq' | 'code' | 'id'>) {
  const code = typeof item.seq === 'number' ? `#${item.seq}` : item.code || item.id.slice(0, 6).toUpperCase();
  return t('studio.backToBoard', { code });
}

// A remounted strip first measures the small, pre-pagination chips. Wait for
// the requested offset to fit; a clamped scroll event is not an acknowledgement.
export function filterRestoreReady(target: number, viewport: number, content: number) {
  return viewport > 0 && content - viewport >= target - 1;
}

export function filterOffsetReached(target: number, actual: number) {
  return Math.abs(actual - target) <= 1;
}

// Leave half a chip in view when five full labels won't fit. Use a minimum
// rather than a hard width so large counts and scaled text can grow.
export function boardFilterMinWidth(viewport: number, gap: number) {
  const stride = 96 + gap;
  if (!viewport || viewport >= 5 * stride - gap) return 44;
  const whole = Math.max(1, Math.floor(viewport / stride - 0.5));
  return Math.max(96, Math.floor(viewport / (whole + 0.5)) - gap);
}
