// #6054 / #6149 — Chat header context ring button & lightweight Apple/WeChat popover:
//   - ChatContextRingButton: static solid ring + percentage text ONLY when a credible context ratio exists
//     (never renders an empty dashed placeholder circle or lets 7d/AGY telemetry impersonate context)
//   - ChatContextPopover: top turn-context reading (solid ring when valid, clean text when missing/unsupported),
//     on-demand 24h smooth curve & 30d GitHub heatmap, and clean brick-free bottom stats strip
import { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import { elevated } from './elevation';
import { ds } from './ui-scale';
import { useModalSafePadding } from './safe-area-runtime';
import { useTranslation } from './i18n-react';
import './i18n-chat';
import type { AgyQuotaSnapshot, HubConfig } from './api';
import { formatTokenCount, type NodeTokenUsageSummary, type OpencodeUsageSnapshot } from './token-usage-model';
import { useNodeTokenUsageSeries } from './token-usage-store';
import { computeContextRingState, resolveContextReadingStatus, shouldShowContextRing } from './token-usage-viz-model';
import { ContextRingSvg, TokenUsageVizPanel } from './TokenUsageCharts';

export function ChatContextRingButton({
  opencodeUsage,
  tokenUsage,
  agyQuota,
  runtime,
  onPress,
  testID = 'chat-header-context-ring',
}: {
  opencodeUsage?: OpencodeUsageSnapshot | null;
  tokenUsage?: NodeTokenUsageSummary | null;
  agyQuota?: AgyQuotaSnapshot | null;
  runtime?: string | null;
  onPress: () => void;
  testID?: string;
}) {
  const { t } = useTranslation();
  const [, setTick] = useState(0);
  useEffect(() => onThemeChange(() => setTick(v => v + 1)), []);

  if (!shouldShowContextRing({ opencodeUsage, tokenUsage, agyQuota, runtime })) return null;
  const ring = computeContextRingState(opencodeUsage);
  if (!ring.hasData) return null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${t('token.context.button')} · ${ring.pctText} · ${ring.compactText}`}
      onPress={onPress}
      hitSlop={6}
      testID={testID}
      style={({ pressed, hovered, focused }: any) => [
        styles.ringBtn,
        {
          backgroundColor: pressed ? colors.rowActive : hovered ? colors.rowHover : 'transparent',
          borderColor: focused ? colors.accent : 'transparent',
        },
      ]}
    >
      <ContextRingSvg state={ring} size={18} strokeWidth={2.2} testID={`${testID}-svg`} />
      <Text
        selectable={false}
        numberOfLines={1}
        testID={`${testID}-pct`}
        style={[styles.ringBtnText, { color: colors.textSecondary }]}
      >
        {ring.pctText}
      </Text>
    </Pressable>
  );
}

export default function ChatContextPopover({
  visible,
  cfg,
  nodeId,
  networkId,
  alias,
  opencodeUsage,
  tokenUsage,
  agyQuota,
  runtime,
  headerHeight = 56,
  desktop = false,
  onClose,
  onDismiss,
  testID = 'chat-context-popover',
}: {
  visible: boolean;
  cfg: HubConfig;
  nodeId: string | null;
  networkId: string | null;
  alias: string;
  opencodeUsage?: OpencodeUsageSnapshot | null;
  tokenUsage?: NodeTokenUsageSummary | null;
  agyQuota?: AgyQuotaSnapshot | null;
  runtime?: string | null;
  headerHeight?: number;
  desktop?: boolean;
  onClose: () => void;
  onDismiss?: () => void;
  testID?: string;
}) {
  const { t } = useTranslation();
  const safe = useModalSafePadding('fullScreen');
  const [, setTick] = useState(0);
  useEffect(() => onThemeChange(() => setTick(v => v + 1)), []);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!visible) return;
    const doc = (globalThis as any).document;
    if (!doc?.addEventListener) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation?.();
        onCloseRef.current();
      }
    };
    doc.addEventListener('keydown', onKey, true);
    return () => doc.removeEventListener('keydown', onKey, true);
  }, [visible]);

  const series = useNodeTokenUsageSeries(cfg, nodeId, networkId, visible, alias);
  const contextStatus = resolveContextReadingStatus({ opencodeUsage, agyQuota, runtime });
  const win = series?.h24 ?? tokenUsage?.h24 ?? series?.d7 ?? tokenUsage?.d7 ?? null;

  const stats = win
    ? [
        { key: 'total', label: t('token.viz.total'), value: formatTokenCount(win.total_tokens), secondary: false },
        { key: 'input', label: t('token.viz.input'), value: formatTokenCount(win.input_tokens), secondary: false },
        { key: 'output', label: t('token.viz.output'), value: formatTokenCount(win.output_tokens), secondary: false },
        { key: 'cache', label: t('token.viz.cache'), value: formatTokenCount(win.cache_read_tokens), secondary: true },
      ]
    : [];

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} onDismiss={onDismiss}>
      <View
        style={[
          styles.backdrop,
          {
            paddingTop: safe.paddingTop + Math.max(44, headerHeight) + 6,
            paddingBottom: safe.paddingBottom + spacing.lg,
            paddingLeft: safe.paddingLeft + spacing.md,
            paddingRight: safe.paddingRight + spacing.md,
            alignItems: desktop ? 'flex-end' : 'center',
          },
        ]}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={t('token.context.close')}
          testID={`${testID}-scrim`}
        />
        <View
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
          testID={testID}
        >
          <View style={styles.cardHeader}>
            <Text style={[styles.cardTitle, { color: colors.text }]} numberOfLines={1}>
              {t('token.context.popoverTitle')}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('token.context.close')}
              onPress={onClose}
              hitSlop={8}
              testID={`${testID}-close`}
              style={({ pressed, focused }: any) => [
                styles.closeBtn,
                focused && { borderWidth: 1.5, borderColor: colors.accent },
                pressed && { opacity: 0.6 },
              ]}
            >
              <Ionicons name="close" size={16} color={colors.textMuted} />
            </Pressable>
          </View>

          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            {/* Top block: Turn context reading (solid ring when credible; clean copy with no dashed spinner when absent/unsupported) */}
            <View style={styles.contextSection} testID={`${testID}-context`}>
              {contextStatus.kind === 'ready' ? (
                <ContextRingSvg state={contextStatus.ring} size={52} strokeWidth={4.5} showCenterText testID={`${testID}-ring`} />
              ) : null}
              <View style={styles.contextCopy}>
                <Text style={[styles.sectionLabel, { color: colors.textSecondary }]} numberOfLines={1}>
                  {t('token.context.title')}
                </Text>
                {contextStatus.kind === 'ready' ? (
                  <Text style={[styles.contextMetric, { color: colors.text }]} numberOfLines={1} testID={`${testID}-context-value`}>
                    {contextStatus.ring.compactText}
                  </Text>
                ) : (
                  <Text style={[styles.contextUnreported, { color: colors.textMuted }]} testID={`${testID}-context-unreported`}>
                    {t(contextStatus.kind === 'unsupported' ? 'token.context.unsupportedShort' : 'token.context.noReading')}
                  </Text>
                )}
              </View>
            </View>

            {/* Middle block: On-demand 24h smooth curve & 30d GitHub heatmap (auto-hidden on legacy Hub) */}
            <TokenUsageVizPanel series={series} testID={`${testID}-viz`} />

            {/* Bottom block: Brick-free hairline stats strip */}
            {stats.length > 0 ? (
              <View style={[styles.statsWrap, { borderTopColor: colors.border }]} testID={`${testID}-stats`}>
                {stats.map((item, idx) => (
                  <View key={item.key} style={styles.statSlot}>
                    {idx > 0 ? <View style={[styles.statDivider, { backgroundColor: colors.border }]} /> : null}
                    <View style={[styles.statCol, idx > 0 && styles.statColIndented]}>
                      <Text style={[styles.statLabel, { color: colors.textMuted }]} numberOfLines={1}>
                        {item.label}
                      </Text>
                      <Text
                        style={[styles.statValue, { color: item.secondary ? colors.textSecondary : colors.text }]}
                        numberOfLines={1}
                      >
                        {item.value}
                      </Text>
                    </View>
                  </View>
                ))}
              </View>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = () => StyleSheet.create({
  ringBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minWidth: ds(32),
    height: ds(32),
    paddingHorizontal: spacing.xs + 2,
    borderRadius: radius.item,
    borderWidth: 1.5,
    flexShrink: 0,
  },
  ringBtnText: {
    fontSize: typeScale.caption,
    fontWeight: weight.strong,
    fontVariant: ['tabular-nums'],
  },
  backdrop: {
    flex: 1,
    justifyContent: 'flex-start',
  },
  card: {
    width: '100%',
    maxWidth: 340,
    maxHeight: '82%',
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    ...elevated('floating'),
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md + 2,
    paddingTop: spacing.sm + 4,
    paddingBottom: spacing.xs + 2,
  },
  cardTitle: {
    fontSize: typeScale.body,
    fontWeight: weight.strong,
    flexShrink: 1,
  },
  closeBtn: {
    width: 24,
    height: 24,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  scrollContent: {
    paddingHorizontal: spacing.md + 2,
    paddingTop: spacing.xs,
    paddingBottom: spacing.md,
    gap: spacing.md,
  },
  contextSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  contextCopy: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: weight.medium,
  },
  contextMetric: {
    fontSize: 15,
    fontWeight: weight.strong,
    fontVariant: ['tabular-nums'],
  },
  contextUnreported: {
    fontSize: 11.5,
    lineHeight: 16,
  },
  statsWrap: {
    flexDirection: 'row',
    alignItems: 'stretch',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: spacing.sm + 2,
  },
  statSlot: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  statDivider: {
    width: StyleSheet.hairlineWidth,
    marginVertical: 2,
    opacity: 0.75,
  },
  statCol: {
    flex: 1,
    minWidth: 0,
    paddingRight: 6,
    gap: 2,
  },
  statColIndented: {
    paddingLeft: 8,
  },
  statLabel: {
    fontSize: 10.5,
    lineHeight: 14,
  },
  statValue: {
    fontSize: 13.5,
    lineHeight: 17,
    fontWeight: weight.strong,
    fontVariant: ['tabular-nums'],
  },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
