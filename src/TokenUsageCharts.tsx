// #6054 — Reusable Apple/GitHub-inspired SVG micro-visualizations for Token Usage & Context:
//   - ContextRingSvg: crisp circular progress ring (or muted dashed ring "—" when unreported)
//   - HourlyUsageCurve: Apple Battery-style 56px smooth area curve (`hourly_24h`)
//   - DailyHeatmapGrid: GitHub Contribution 5-level low-saturation mint grid (`daily_30d`)
//   - TokenUsageVizPanel: `24h | 30d` switcher that silently returns null on legacy Hubs
import { useEffect, useId, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient as SvgLinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { Text } from './ui-text';
import { colors, onThemeChange, radius, spacing, themeMode, weight } from './theme';
import { useTranslation } from './i18n-react';
import './i18n-chat';
import { formatTokenCount, type ContextUsageTone } from './token-usage-model';
import {
  buildDailyHeatmap,
  buildHourlyAreaChart,
  contextRingArc,
  hasRenderableUsageSeries,
  heatmapCellColor,
  resolveVizActiveTab,
  type ContextRingState,
  type HeatmapLevel,
  type NodeTokenUsageSeries,
  type TokenUsageDailyPoint,
  type TokenUsageHourlyPoint,
  type TokenUsageVizTab,
} from './token-usage-viz-model';

export function contextRingToneColor(tone: ContextUsageTone | 'empty'): string {
  const dark = themeMode() === 'dark';
  if (tone === 'critical') return dark ? '#E36B6B' : '#D94B4B';
  if (tone === 'warning') return dark ? '#E0A44B' : '#D48A1F';
  if (tone === 'healthy') return dark ? '#5BBF98' : '#3E9E7A';
  return dark ? 'rgba(255,255,255,0.28)' : 'rgba(15,23,42,0.24)';
}

function ringTrackColor(): string {
  return themeMode() === 'dark' ? 'rgba(255,255,255,0.11)' : 'rgba(15,23,42,0.09)';
}

function curveAccentColor(): string {
  return themeMode() === 'dark' ? '#5BBF98' : '#3E9E7A';
}

export function ContextRingSvg({
  state,
  size = 24,
  strokeWidth = 2.2,
  showCenterText = false,
  testID,
}: {
  state: ContextRingState;
  size?: number;
  strokeWidth?: number;
  showCenterText?: boolean;
  testID?: string;
}) {
  const [, setTick] = useState(0);
  useEffect(() => onThemeChange(() => setTick(v => v + 1)), []);

  const arc = contextRingArc(size, strokeWidth, state.hasData ? state.ratio : null);
  const stroke = contextRingToneColor(state.tone);
  const dashPattern = size >= 40 ? '4 3.5' : '2.8 2.4';

  return (
    <View style={[styles.ringWrap, { width: size, height: size }]} testID={testID}>
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        {state.hasData ? (
          <>
            <Circle
              cx={arc.cx}
              cy={arc.cy}
              r={arc.r}
              stroke={ringTrackColor()}
              strokeWidth={strokeWidth}
              fill="none"
            />
            <Circle
              cx={arc.cx}
              cy={arc.cy}
              r={arc.r}
              stroke={stroke}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeDasharray={`${arc.circumference} ${arc.circumference}`}
              strokeDashoffset={arc.dashOffset}
              fill="none"
              transform={`rotate(-90 ${arc.cx} ${arc.cy})`}
            />
          </>
        ) : (
          <Circle
            cx={arc.cx}
            cy={arc.cy}
            r={arc.r}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeDasharray={dashPattern}
            fill="none"
          />
        )}
      </Svg>
      {showCenterText ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <View style={styles.ringCenter}>
            <Text
              selectable={false}
              numberOfLines={1}
              style={[
                size >= 40 ? styles.ringCenterTextLg : styles.ringCenterTextSm,
                { color: state.hasData ? colors.text : colors.textMuted },
              ]}
            >
              {state.pctText}
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

export function HourlyUsageCurve({
  hourly,
  height = 56,
  testID = 'token-usage-curve-24h',
}: {
  hourly: readonly TokenUsageHourlyPoint[];
  height?: number;
  testID?: string;
}) {
  const { t } = useTranslation();
  const [, setTick] = useState(0);
  const [width, setWidth] = useState(260);
  const gradId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  useEffect(() => onThemeChange(() => setTick(v => v + 1)), []);

  const chart = useMemo(
    () => buildHourlyAreaChart(hourly, { width: Math.max(120, width), height, padX: 3, padTop: 6, padBottom: 3 }),
    [hourly, width, height],
  );
  const accent = curveAccentColor();

  return (
    <View
      style={styles.chartBlock}
      onLayout={e => {
        const w = Math.round(e.nativeEvent.layout.width);
        if (w > 40 && Math.abs(w - width) > 2) setWidth(w);
      }}
      testID={testID}
    >
      <View style={{ height }}>
        <Svg width={chart.width} height={chart.height} viewBox={`0 0 ${chart.width} ${chart.height}`}>
          <Defs>
            <SvgLinearGradient id={`usageArea_${gradId}`} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0%" stopColor={accent} stopOpacity={themeMode() === 'dark' ? '0.28' : '0.22'} />
              <Stop offset="100%" stopColor={accent} stopOpacity="0.01" />
            </SvgLinearGradient>
          </Defs>
          {chart.hasAnyUsage ? (
            <Path d={chart.areaPath} fill={`url(#usageArea_${gradId})`} />
          ) : null}
          {chart.linePath ? (
            <Path
              d={chart.linePath}
              fill="none"
              stroke={chart.hasAnyUsage ? accent : ringTrackColor()}
              strokeWidth={chart.hasAnyUsage ? 1.75 : 1.25}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}
        </Svg>
      </View>
      <View style={styles.axisRow}>
        <Text style={[styles.axisText, { color: colors.textMuted }]} numberOfLines={1}>
          {t('token.viz.tick24hAgo')}
        </Text>
        <Text style={[styles.axisText, { color: colors.textMuted }]} numberOfLines={1}>
          {chart.hasAnyUsage ? t('token.viz.peak', { value: formatTokenCount(chart.maxTokens) }) : t('token.viz.tick12hAgo')}
        </Text>
        <Text style={[styles.axisText, { color: colors.textMuted }]} numberOfLines={1}>
          {t('token.viz.tickNow')}
        </Text>
      </View>
    </View>
  );
}

const HEATMAP_LEVELS: readonly HeatmapLevel[] = [0, 1, 2, 3, 4];

export function DailyHeatmapGrid({
  daily,
  testID = 'token-usage-heatmap-30d',
}: {
  daily: readonly TokenUsageDailyPoint[];
  testID?: string;
}) {
  const { t } = useTranslation();
  const [, setTick] = useState(0);
  const [width, setWidth] = useState(260);
  useEffect(() => onThemeChange(() => setTick(v => v + 1)), []);

  const hm = useMemo(() => buildDailyHeatmap(daily), [daily]);
  const mode = themeMode();

  // Compact 10 columns × 3 rows for 30 days (scales cleanly on both narrow phones & wide panels).
  const cols = Math.min(10, Math.max(7, Math.ceil(hm.cells.length / 3)));
  const rows = Math.max(1, Math.ceil(hm.cells.length / cols));
  const gap = 4;
  const maxCell = 18;
  const cellSize = Math.max(9, Math.min(maxCell, Math.floor((Math.max(120, width) - gap * (cols - 1)) / cols)));
  const svgW = cols * cellSize + gap * (cols - 1);
  const svgH = rows * cellSize + gap * (rows - 1);

  return (
    <View
      style={styles.chartBlock}
      onLayout={e => {
        const w = Math.round(e.nativeEvent.layout.width);
        if (w > 40 && Math.abs(w - width) > 2) setWidth(w);
      }}
      testID={testID}
    >
      <View style={styles.heatmapSvgWrap}>
        <Svg width={svgW} height={svgH} viewBox={`0 0 ${svgW} ${svgH}`}>
          {hm.cells.map((cell, idx) => {
            const r = Math.floor(idx / cols);
            const c = idx % cols;
            return (
              <Rect
                key={`${cell.date}-${idx}`}
                x={c * (cellSize + gap)}
                y={r * (cellSize + gap)}
                width={cellSize}
                height={cellSize}
                rx={2.5}
                ry={2.5}
                fill={heatmapCellColor(cell.level, mode)}
              />
            );
          })}
        </Svg>
      </View>
      <View style={styles.axisRow}>
        <Text style={[styles.axisText, { color: colors.textMuted }]} numberOfLines={1}>
          {t('token.viz.activeDays', { days: hm.activeDays })}
        </Text>
        <View style={styles.legendRow}>
          <Text style={[styles.axisText, { color: colors.textMuted }]}>{t('token.viz.less')}</Text>
          {HEATMAP_LEVELS.map(lv => (
            <View
              key={lv}
              style={[styles.legendSwatch, { backgroundColor: heatmapCellColor(lv, mode) }]}
            />
          ))}
          <Text style={[styles.axisText, { color: colors.textMuted }]}>{t('token.viz.more')}</Text>
        </View>
      </View>
    </View>
  );
}

/**
 * Reusable `24h | 30d` micro-chart switcher.
 * Silently returns null on legacy Hubs that don't return `hourly_24h` / `daily_30d`.
 */
export function TokenUsageVizPanel({
  series,
  testID = 'token-usage-viz',
}: {
  series: NodeTokenUsageSeries | null | undefined;
  testID?: string;
}) {
  const { t } = useTranslation();
  const has24h = (series?.hourly_24h?.length ?? 0) > 0;
  const has30d = (series?.daily_30d?.length ?? 0) > 0;
  // Keep user intent as `null` until manually clicked so an initial `series === null`
  // frame never latches the panel onto `'30d'` once both `24h` and `30d` arrive.
  const [preferredTab, setPreferredTab] = useState<TokenUsageVizTab | null>(null);

  if (!hasRenderableUsageSeries(series)) return null;

  const activeTab = resolveVizActiveTab(preferredTab, series);

  return (
    <View style={styles.vizWrap} testID={testID}>
      {has24h && has30d ? (
        <View style={styles.vizTabRow}>
          <View style={[styles.vizSegWrap, { backgroundColor: colors.subtleFill }]} testID={`${testID}-tabs`}>
            {(['24h', '30d'] as const).map(k => {
              const on = activeTab === k;
              return (
                <Pressable
                  key={k}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  onPress={() => setPreferredTab(k)}
                  testID={`${testID}-tab-${k}`}
                  style={[
                    styles.vizSegBtn,
                    on && [styles.vizSegBtnOn, { backgroundColor: colors.card, borderColor: colors.border }],
                  ]}
                >
                  <Text
                    selectable={false}
                    numberOfLines={1}
                    style={[
                      styles.vizSegText,
                      { color: on ? colors.text : colors.textMuted },
                      on && styles.vizSegTextOn,
                    ]}
                  >
                    {k === '24h' ? t('token.viz.tab24h') : t('token.viz.tab30d')}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}

      {activeTab === '24h' && series?.hourly_24h ? (
        <HourlyUsageCurve hourly={series.hourly_24h} testID={`${testID}-curve-24h`} />
      ) : activeTab === '30d' && series?.daily_30d ? (
        <DailyHeatmapGrid daily={series.daily_30d} testID={`${testID}-heatmap-30d`} />
      ) : null}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  ringWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringCenterTextLg: {
    fontSize: 12,
    fontWeight: weight.strong,
    fontVariant: ['tabular-nums'],
  },
  ringCenterTextSm: {
    fontSize: 8.5,
    fontWeight: weight.strong,
    fontVariant: ['tabular-nums'],
  },
  vizWrap: {
    gap: spacing.xs + 2,
  },
  vizTabRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  vizSegWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 2,
    borderRadius: radius.pill,
    gap: 2,
  },
  vizSegBtn: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
  },
  vizSegBtnOn: {
    borderWidth: StyleSheet.hairlineWidth,
  },
  vizSegText: {
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
  },
  vizSegTextOn: {
    fontWeight: weight.strong,
  },
  chartBlock: {
    gap: 4,
  },
  heatmapSvgWrap: {
    alignItems: 'flex-start',
  },
  axisRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
  },
  axisText: {
    fontSize: 10,
    lineHeight: 13,
    fontVariant: ['tabular-nums'],
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  legendSwatch: {
    width: 8,
    height: 8,
    borderRadius: radius.inline,
  },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
