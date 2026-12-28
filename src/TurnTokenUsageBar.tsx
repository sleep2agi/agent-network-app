/**
 * #6721 / #6775 — 聊天单轮低干扰 Token/三态费用弱色摘要条 & 当前会话累计条 + DialogFrame 拆分明细弹窗。
 * 严格遵守：
 * - 无数据 / has_turn_usage=false 返回 null（零空白占位）；
 * - output_tokens 已包含 reasoning_tokens，绝不双计；
 * - 实付 / API 估算 / 订阅 API 等效分列，pricing_status='unknown' 显示「价格未知」绝不充 $0.00；
 * - 仅用 ./ui-text、./icons、theme.ts radius token 与 DialogFrame（零裸 Modal）。
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import DialogFrame from './DialogFrame';
import { formatTokenCount } from './token-usage-model';
import { colors, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import { useTranslation } from './i18n-react';
import './i18n-turn-token-usage';
import {
  formatCompactTokenCount,
  formatOutputWithReasoning,
  formatTurnUsageParts,
  chargeValue,
  formatCharge,
  turnAmounts,
  resolveTurnCostDisplay,
  type SessionTurnTokenUsage,
  type TaskTurnTokenUsage,
  type TurnTokenUsageSummary,
} from './turn-token-usage';

function DetailRow({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <View style={styles.detailRow}>
      <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>{label}</Text>
      <Text style={[styles.detailValue, { color: muted ? colors.textMuted : colors.text }]}>{value}</Text>
    </View>
  );
}

function TurnTokenUsageDetailDialog({
  title,
  subtitle,
  usage,
  onClose,
}: {
  title: string;
  subtitle?: string;
  usage: TurnTokenUsageSummary;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <DialogFrame
      testID="turn-token-usage-detail-dialog"
      title={title}
      subtitle={subtitle}
      closeLabel={t('turnUsage.detailClose')}
      onClose={onClose}
      compact
    >
      <TurnTokenUsageDetails usage={usage} />
    </DialogFrame>
  );
}

function TurnTokenUsageDetails({ usage }: { usage: TurnTokenUsageSummary }) {
  const { t } = useTranslation();
  const cost = resolveTurnCostDisplay(usage);
  const pricingLabel = usage.pricing_status === 'known'
    ? t('turnUsage.pricing.known')
    : usage.pricing_status === 'partial'
      ? t('turnUsage.pricing.partial', { priced: usage.priced_turn_count, unpriced: usage.unpriced_turn_count })
      : t('turnUsage.pricing.unknown');

  return (
    <>
      <View style={[styles.sectionCard, { backgroundColor: colors.inputBg, borderColor: colors.border }]}>
        <DetailRow label={t('turnUsage.row.totalWithCache')} value={formatCompactTokenCount(usage.total_tokens_with_cache)} />
        <DetailRow label={t('turnUsage.row.uncachedInput')} value={formatCompactTokenCount(usage.uncached_input_tokens)} />
        <DetailRow label={t('turnUsage.row.cacheRead')} value={formatCompactTokenCount(usage.cache_read_tokens)} />
        <DetailRow label={t('turnUsage.row.totalInput')} value={formatCompactTokenCount(usage.total_input_tokens)} />
        {usage.cache_hit_ratio !== null ? (
          <DetailRow label={t('turnUsage.row.cacheHit')} value={`${Math.round(usage.cache_hit_ratio * 100)}%`} />
        ) : null}
        <DetailRow
          label={t('turnUsage.row.output')}
          value={formatOutputWithReasoning(usage.output_tokens, usage.reasoning_tokens, t)}
        />
        {usage.reasoning_tokens > 0 ? (
          <Text style={[styles.footnote, { color: colors.textMuted }]}>{t('turnUsage.reasoningNote')}</Text>
        ) : null}
      </View>

      <View style={[styles.sectionCard, { backgroundColor: colors.inputBg, borderColor: colors.border }]}>
        <Text style={[styles.sectionTitle, { color: colors.text }]}>{t('turnUsage.costSection')}</Text>
        {turnAmounts(usage).map(({ kind, formatted, currency }) => (
          <DetailRow key={kind + currency}
            label={t(kind === 'actual' ? 'turnUsage.row.actualCost' : kind === 'estimated'
              ? 'turnUsage.row.estimatedCost' : 'turnUsage.row.apiEquivalent')}
            value={chargeValue(kind, formatted)} />
        ))}
        <DetailRow
          label={t('turnUsage.row.pricingStatus')}
          value={pricingLabel}
          muted={cost.kind === 'unknown'}
        />
      </View>

      {usage.by_model.length > 0 ? (
        <View style={[styles.sectionCard, { backgroundColor: colors.inputBg, borderColor: colors.border }]}>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>{t('turnUsage.byModelTitle')}</Text>
          {usage.by_model.map((m, idx) => {
            const mCostText = turnAmounts(m).map(row => formatCharge(row.kind, row.formatted, t)).join(' · ')
              || t('turnUsage.cost.unknown');
            return (
              <View key={`${m.model}-${m.billing_mode}-${idx}`} style={[styles.modelRow, idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: spacing.xs }]}>
                <Text style={[styles.modelName, { color: colors.text }]} numberOfLines={1}>
                  {`${m.model} · ${t(`turnUsage.billing.${m.billing_mode}`)}`}
                </Text>
                <Text style={[styles.modelMeta, { color: colors.textMuted }]}>
                  {`${formatCompactTokenCount(m.total_tokens_with_cache)} tokens · ${t('turnUsage.row.output')} ${formatOutputWithReasoning(m.output_tokens, m.reasoning_tokens, t)} · ${mCostText}`}
                </Text>
              </View>
            );
          })}
        </View>
      ) : null}
    </>
  );
}

/** 单轮回复摘要，窄屏按金额整组换行（无数据时返回 null，零占位）。 */
export function TurnTokenUsageChip({
  taskId,
  usage,
  compact = false,
}: {
  taskId: string;
  compact?: boolean;
  usage: TaskTurnTokenUsage | null | undefined;
}) {
  const { t } = useTranslation();
  const [, setTick] = useState(0);
  const [open, setOpen] = useState(false);
  useEffect(() => onThemeChange(() => setTick(v => v + 1)), []);

  if (!usage || !usage.has_turn_usage) return null;
  const { tokens, fee } = formatTurnUsageParts(usage, t);

  return (
    <View style={styles.chipWrap}>
      <Pressable
        testID={`turn-token-usage-${taskId}`}
        accessibilityRole="button"
        accessibilityLabel={t('turnUsage.openDetailsA11y')}
        onPress={() => setOpen(true)}
        style={({ hovered, pressed }: any) => [
          styles.chipBtn,
          compact && styles.mobileTarget,
          (hovered || pressed) && { backgroundColor: colors.rowHover },
        ]}
      >
        <Text dense style={[styles.chipText, { color: colors.textMuted }]}>{tokens}</Text>
        <View style={styles.chipAmount}>
          <Text dense style={[styles.chipText, { color: colors.textSecondary }]}>{fee}</Text>
          <Ionicons name="chevron-forward" size={11} color={colors.textMuted} />
        </View>
      </Pressable>
      {open ? (
        <TurnTokenUsageDetailDialog
          title={t('turnUsage.detailTaskTitle')}
          subtitle={usage.turn_count > 1 ? t('turnUsage.turnsMeta', { turns: usage.turn_count }) : undefined}
          usage={usage}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </View>
  );
}

/** 当前会话顶部极轻低干扰累计条（无数据时返回 null，零占位）。 */
export function SessionTokenUsageStrip({
  usage,
  compact = false,
  embedded = false,
}: {
  usage: SessionTurnTokenUsage | null | undefined;
  embedded?: boolean;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const [, setTick] = useState(0);
  const [open, setOpen] = useState(false);
  useEffect(() => onThemeChange(() => setTick(v => v + 1)), []);

  if (!usage || !usage.has_turn_usage) return null;
  const prefix = usage.task_count > 0
    ? t('turnUsage.sessionPrefix', { tasks: usage.task_count })
    : t('turnUsage.sessionPrefixNoCount');
  const { tokens, fee } = formatTurnUsageParts(usage, t);

  // Keep details inline inside the desktop popover: two modal focus traps would
  // compete for Escape and return focus. The phone strip retains its own dialog.
  if (embedded) {
    const total = usage.total_tokens_with_cache > 0
      ? t('turnUsage.inclCache', { count: formatTokenCount(usage.total_tokens_with_cache) })
      : t('turnUsage.tokens', { count: formatTokenCount(usage.total_tokens) });
    const summary = usage.cache_hit_ratio === null ? total
      : `${total} · ${t('turnUsage.cacheHit', { pct: Math.round(usage.cache_hit_ratio * 100) })}`;
    return (
      <View style={styles.embedded}>
        <Pressable
          testID="session-token-usage-bar"
          accessibilityRole="button"
          accessibilityLabel={[prefix, tokens, fee].join(' · ')}
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(value => !value)}
          style={({ hovered, pressed }: any) => [styles.embeddedButton, (hovered || pressed) && { backgroundColor: colors.rowHover }]}
        >
          <View style={styles.compactSummary}>
            <View style={styles.compactMeta}>
              <Text style={[styles.embeddedText, { color: colors.text, fontWeight: weight.medium }]}>{prefix}</Text>
              <Text style={[styles.embeddedText, { color: colors.textSecondary }]}>{fee}</Text>
            </View>
            <Text style={[styles.embeddedText, { color: colors.textSecondary }]}>{summary}</Text>
          </View>
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={14} color={colors.textMuted} />
        </Pressable>
        {open ? (
          <View style={styles.embedded} testID="session-token-usage-details">
            <Text style={[styles.embeddedText, { color: colors.textSecondary }]}>
              {t('turnUsage.turnsMeta', { turns: usage.turn_count })}
            </Text>
            <TurnTokenUsageDetails usage={usage} />
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <View style={[styles.stripWrap, { borderBottomColor: colors.border }]}>
      <Pressable
        testID="session-token-usage-bar"
        accessibilityRole="button"
        accessibilityLabel={t('turnUsage.openSessionDetailsA11y')}
        onPress={() => setOpen(true)}
        style={({ hovered, pressed }: any) => [
          styles.stripBtn,
          compact && styles.stripBtnCompact,
          compact && styles.mobileTarget,
          (hovered || pressed) && { backgroundColor: colors.rowHover },
        ]}
      >
        <Ionicons name="analytics-outline" size={12} color={colors.textMuted} />
        {compact ? (
          <View style={styles.compactSummary}>
            <View style={styles.compactMeta}>
              <Text dense style={[styles.stripText, { color: colors.textSecondary }]}>{prefix}</Text>
              <Text dense style={[styles.stripText, styles.fee, { color: colors.text }]}>{fee}</Text>
            </View>
            <Text dense style={[styles.stripText, { color: colors.textMuted }]}>{tokens}</Text>
          </View>
        ) : (
          <Text dense numberOfLines={1} style={[styles.stripText, { color: colors.textMuted }]}>
            {`${prefix} · ${tokens} · ${fee}`}
          </Text>
        )}
        <Ionicons name="chevron-forward" size={11} color={colors.textMuted} />
      </Pressable>
      {open ? (
        <TurnTokenUsageDetailDialog
          title={t('turnUsage.detailSessionTitle')}
          subtitle={usage.task_count > 0
            ? t('turnUsage.tasksTurnsMeta', { tasks: usage.task_count, turns: usage.turn_count })
            : t('turnUsage.turnsMeta', { turns: usage.turn_count })}
          usage={usage}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  mobileTarget: { minWidth: 44, minHeight: 44, alignContent: 'center' },
  chipWrap: { alignSelf: 'flex-start', maxWidth: '100%', marginTop: 2 },
  chipAmount: { flexDirection: 'row', alignItems: 'center', gap: 3, maxWidth: '100%' },
  chipBtn: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 8, paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.item },
  chipText: { flexShrink: 1, fontSize: typeScale.caption, lineHeight: 15 },
  embedded: { gap: spacing.sm },
  embeddedButton: {
    minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6,
    marginHorizontal: -8, paddingHorizontal: 8, borderRadius: radius.item,
  },
  embeddedText: { flexShrink: 1, fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'] },
  stripWrap: { borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing.md, paddingVertical: 3 },
  stripBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start', maxWidth: '100%', paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.item },
  stripBtnCompact: { paddingHorizontal: 4, alignSelf: 'stretch' },
  compactSummary: { flex: 1, minWidth: 0, gap: 1 },
  compactMeta: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 8, justifyContent: 'space-between' },
  fee: { fontWeight: weight.medium, fontVariant: ['tabular-nums'] },
  stripText: { fontSize: typeScale.caption, lineHeight: 16, flexShrink: 1 },
  sectionCard: { borderRadius: radius.control, borderWidth: StyleSheet.hairlineWidth, padding: spacing.md, gap: spacing.xs },
  sectionTitle: { fontSize: typeScale.small, fontWeight: weight.strong, marginBottom: 2 },
  detailRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  detailLabel: { flexShrink: 1, fontSize: typeScale.small },
  detailValue: { flexShrink: 1, textAlign: 'right', fontSize: typeScale.small, fontWeight: weight.medium },
  footnote: { fontSize: typeScale.caption, lineHeight: 16, marginTop: 2 },
  modelRow: { gap: 2 },
  modelName: { fontSize: typeScale.small, fontWeight: weight.medium },
  modelMeta: { fontSize: typeScale.caption, lineHeight: 16 },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
