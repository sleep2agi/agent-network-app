// #5996 PR-B — 聊天页统一「过程」组件（DeepSeek 克制风：本机 IPC + 远程 task_stage 共用）。
//
// 交互口径：
// - 运行中：回复气泡上方一行 `正在思考… · 3 个步骤 · 12s` + 轻柔脉冲动效，默认展开最多露出最近 3 步，其余自动折叠；
// - 完成后：自动收起为一行灰字 `已思考 18 秒 · 5 个步骤 ›`，点击可展开复盘；重启缺失时显示「过程记录未保留」；
// - 展开内容：思考文字弱色；工具调用每个占一行（名称、状态、耗时，点击展开参数与精简输出）；stdout 默认末尾 6 行 +「展开全部」；
// - 零内部词：所有展示文案均经过 `chat-process.ts` 人话化；支持本机打断/停止及人话降级提示。

import { useChatTheme, chatStyles } from './chat-theme';
import { memo, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { t } from './i18n';
import './i18n-chat';
import {
  formatCompletedSummary,
  formatDurationSeconds,
  formatRunningSummary,
  formatStepDuration,
  processActivityRows,
  processQuietTime,
  processStepOffset,
  sliceStdoutTail,
  type ChatProcessStep,
  type ChatProcessTurn,
} from './chat-process';
import { colors as appColors, onThemeChange, radius, spacing, weight } from './theme';
import { stopButtonPresentation, type InterruptState } from './turn-interrupt';
import { ds } from './ui-scale';

export interface ChatProcessPanelProps {
  turn: ChatProcessTurn;
  /** 外部时钟（仅运行中每秒推进，用于实时秒数展示）。 */
  nowMs?: number;
  /** 可选：提供行内停止入口（本机走 local IPC，远程与输入栏共用同一 Hub interrupt）。 */
  onInterrupt?: () => void;
  interrupting?: boolean;
  /** 远程节点与输入栏 ComposerStopButton 共享的停止状态（统一图标/语义色/禁用态）。 */
  stopState?: InterruptState;
  stopEnabled?: boolean;
  /** 控制降级人话提示（如 `not_supported` / `no_active_turn` / `rate_limited`）。 */
  controlHint?: string | null;
}

function ChatProcessPanelInner({
  turn,
  nowMs = Date.now(),
  onInterrupt,
  interrupting = false,
  stopState,
  stopEnabled = true,
  controlHint = null,
}: ChatProcessPanelProps) {
  const { colors, mode: chatMode } = useChatTheme();
  const styles = useStyles(appStyles);
  const isRunning = turn.status === 'running';
  // 运行中默认展开；完成后自动收起为一行灰字
  const [expanded, setExpanded] = useState<boolean>(isRunning);
  const [showEarlier, setShowEarlier] = useState<boolean>(false);
  const [openToolIds, setOpenToolIds] = useState<Record<string, boolean>>({});
  const [openStdoutIds, setOpenStdoutIds] = useState<Record<string, boolean>>({});
  const prevRunningRef = useRef<boolean>(isRunning);
  const pulseAnim = useRef(new Animated.Value(0.95)).current;

  // 运行中 → 完成：自动收起为一行灰字
  useEffect(() => {
    const wasRunning = prevRunningRef.current;
    prevRunningRef.current = isRunning;
    if (wasRunning && !isRunning) {
      setExpanded(false);
      setShowEarlier(false);
    } else if (!wasRunning && isRunning) {
      setExpanded(true);
    }
  }, [isRunning]);

  // 运行中轻柔呼吸脉冲动效（非运行态零动画开销）
  useEffect(() => {
    if (!isRunning) {
      pulseAnim.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 0.35, duration: 850, useNativeDriver: false }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 850, useNativeDriver: false }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [isRunning, pulseAnim]);

  const toggleTool = (id: string) => {
    setOpenToolIds(prev => ({ ...prev, [id]: !prev[id] }));
  };
  const toggleStdout = (id: string) => {
    setOpenStdoutIds(prev => ({ ...prev, [id]: !prev[id] }));
  };

  // 重启后仅留任务索引、过程记录缺失时：克制一行灰字「过程记录未保留」，不留空白
  if (turn.historyMissing) {
    return (
      <View style={styles.missingRow} testID="chat-process-missing">
        <Text style={styles.missingText}>{formatCompletedSummary(turn)}</Text>
      </View>
    );
  }

  const summaryText = isRunning
    ? formatRunningSummary(turn, nowMs)
    : formatCompletedSummary(turn);

  const { visible, lastTool, total, canToggle } = processActivityRows(turn, showEarlier);
  const quietTime = processQuietTime(turn, nowMs);
  const remote = turn.source === 'remote_stage';
  const latest = !expanded && isRunning && remote && lastTool?.actionLabel ? lastTool : null;

  const renderStep = (step: ChatProcessStep, repeats: number) => {
    if (step.kind === 'thinking') {
      return (
        <View key={step.id} style={styles.thinkingRow} testID={`chat-process-thinking-${step.id}`}>
          <Text style={styles.thinkingText} selectable>
            {step.detail || step.label}
          </Text>
        </View>
      );
    }

    if (step.kind === 'tool') {
      const hasDetails = Boolean(step.argsSummary || step.outputSummary);
      const isOpen = Boolean(openToolIds[step.id]);
      const dur = formatStepDuration(step.durationMs);
      // Only time a running command when we actually saw its start. A missing
      // timestamp falls back to the turn origin in older Hub snapshots.
      const activeDuration = isRunning && remote && step.status === 'running'
        && step.startedAtMs === turn.lastStageAtMs && step.startedAtMs > turn.startedAtMs
        && nowMs - step.startedAtMs >= 1000
        ? formatDurationSeconds(nowMs - step.startedAtMs) : null;
      const offset = remote && showEarlier ? processStepOffset(step, turn.startedAtMs) : null;
      const repeated = repeats > 1;
      const repeatLabel = t('chat.progress.times', { count: repeats });
      const clickable = repeated || hasDetails;
      const hasStructuredTarget = Boolean(step.actionLabel && step.targetLabel);
      return (
        <View key={step.id} style={styles.toolBlock} testID={`chat-process-tool-${step.id}`}>
          <Pressable
            accessibilityRole={clickable ? 'button' : 'text'}
            accessibilityLabel={[step.label, repeated && repeatLabel, dur].filter(Boolean).join(' · ')}
            disabled={!clickable}
            onPress={() => { if (repeated) setShowEarlier(true); else if (hasDetails) toggleTool(step.id); }}
            style={({ pressed }) => [
              styles.toolRow,
              clickable && pressed && { opacity: 0.72 },
            ]}
          >
            {offset && <Text style={styles.stepDuration} testID="chat-process-offset">+{offset}</Text>}
            <View
              style={styles.toolStatusSlot}
              testID={`chat-process-tool-status-${step.status}-${step.id}`}
            >
              {step.status === 'running' ? (
                <ActivityIndicator size={11} color={colors.textMuted} />
              ) : step.status === 'error' ? (
                <Ionicons name="alert-circle-outline" size={13} color={colors.failed} />
              ) : (
                <Ionicons name="checkmark" size={13} color={colors.running} />
              )}
            </View>
            {hasStructuredTarget ? (
              <View style={styles.toolLabelPair}>
                <Text
                  style={[styles.toolAction, step.status === 'error' && styles.toolTextError]}
                  numberOfLines={1}
                >
                  {step.actionLabel}
                </Text>
                <Text
                  style={[styles.toolTarget, step.status === 'error' && styles.toolTextError]}
                  numberOfLines={1}
                  ellipsizeMode="middle"
                  testID={`chat-process-tool-target-${step.id}`}
                >
                  {step.targetLabel}
                </Text>
              </View>
            ) : (
              <Text
                style={[styles.toolLabel, step.status === 'error' && styles.toolTextError]}
                numberOfLines={1}
              >
                {step.label}
              </Text>
            )}
            {repeated && <Text style={styles.repeatCount} testID="chat-process-count">{repeatLabel}</Text>}
            {step.status === 'error' && <Text style={styles.errorFlag}>{t('chat.progress.error')}</Text>}
            {activeDuration && <Text style={styles.stepDuration} testID="chat-process-active-time">
              {t('chat.progress.elapsed', { time: activeDuration })}
            </Text>}
            {dur ? <Text style={styles.stepDuration}>{repeated ? t('chat.progress.lastTime', { time: dur }) : dur}</Text> : null}
            {repeated && <Ionicons name="chevron-forward" size={12} color={colors.textMuted} />}
            {hasDetails ? (
              <Ionicons
                name={isOpen ? 'chevron-down' : 'chevron-forward'}
                size={12}
                color={colors.textMuted}
              />
            ) : null}
          </Pressable>
          {hasDetails && isOpen ? (
            <View style={styles.toolDetailBox} testID={`chat-process-tool-detail-${step.id}`}>
              {step.argsSummary ? (
                <View style={styles.toolDetailSection}>
                  <Text style={styles.toolDetailHeading}>参数</Text>
                  <Text style={styles.codeText} selectable>{step.argsSummary}</Text>
                </View>
              ) : null}
              {step.outputSummary ? (
                <View style={styles.toolDetailSection}>
                  <Text style={styles.toolDetailHeading}>输出</Text>
                  <Text style={styles.codeText} selectable>{step.outputSummary}</Text>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      );
    }

    if (step.kind === 'stdout') {
      const isExpandedOut = Boolean(openStdoutIds[step.id]);
      const sliced = sliceStdoutTail(step.detail ?? '', isExpandedOut);
      if (!sliced.text) return null;
      return (
        <View key={step.id} style={styles.stdoutBlock} testID={`chat-process-stdout-${step.id}`}>
          <View style={styles.stdoutHeader}>
            <Text style={styles.stdoutLabel}>{step.label}</Text>
            {sliced.truncated || isExpandedOut ? (
              <Pressable
                testID={`chat-process-stdout-toggle-${step.id}`}
                accessibilityRole="button"
                onPress={() => toggleStdout(step.id)}
                style={({ pressed }) => [styles.inlineLinkBtn, pressed && { opacity: 0.7 }]}
              >
                <Text style={styles.inlineLinkText}>
                  {isExpandedOut ? '收起输出' : `展开全部（共 ${sliced.totalLines} 行）`}
                </Text>
              </Pressable>
            ) : null}
          </View>
          <View style={styles.stdoutBox}>
            <Text style={styles.codeText} selectable>{sliced.text}</Text>
          </View>
        </View>
      );
    }

    // stage / notice
    const dur = formatStepDuration(step.durationMs);
    const isActiveStage = step.status === 'running';
    return (
      <View
        key={step.id}
        style={styles.stageRow}
        testID={step.ephemeral ? 'chat-process-next-thinking' : `chat-process-step-${step.id}`}
      >
        {isActiveStage ? (
          <Animated.View style={[styles.stageDot, styles.stageDotRunning, { opacity: pulseAnim }]} />
        ) : (
          <View
            style={[
              styles.stageDot,
              step.status === 'error'
                ? styles.stageDotError
                : styles.stageDotDone,
            ]}
          />
        )}
        <Text
          style={[styles.stageText, step.ephemeral && styles.stageTextActive]}
          numberOfLines={2}
        >
          {step.label}
        </Text>
        {dur ? <Text style={styles.stepDuration}>{dur}</Text> : null}
      </View>
    );
  };

  return (
    <View style={styles.wrap} testID="chat-process-panel">
      {/* 顶部克制一行摘要（运行中带轻柔呼吸动效，完成后自动收起为一行灰字） */}
      <View style={styles.headerRow}>
        <Pressable
          testID={isRunning ? 'chat-process-header-running' : 'chat-process-header-completed'}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded(v => !v)}
          style={({ pressed }) => [styles.headerToggle, pressed && { opacity: 0.72 }]}
        >
          {isRunning ? (
            <Animated.View style={[styles.pulseDot, { opacity: pulseAnim }]} />
          ) : null}
          <Text
            style={[styles.summaryText, isRunning ? styles.summaryRunning : styles.summaryDone]}
            numberOfLines={isRunning ? 2 : 1}
            testID="chat-process-summary"
          >
            {summaryText}
          </Text>
          <Ionicons
            name={expanded ? 'chevron-down' : 'chevron-forward'}
            size={13}
            color={colors.textMuted}
          />
        </Pressable>

        {isRunning && onInterrupt ? (() => {
          const effectiveStopState: InterruptState = stopState ?? {
            phase: interrupting ? 'sending' : 'idle',
            detail: null,
          };
          const stopBusy = effectiveStopState.phase === 'sending' || effectiveStopState.phase === 'waiting';
          const stopView = stopButtonPresentation(effectiveStopState.phase);
          const stopLabel = t(stopView.labelKey);
          const stopActionable = stopEnabled && !stopBusy && effectiveStopState.phase !== 'interrupted';
          const isDark = chatMode === 'dark';
          const stopAccent = stopView.tone === 'success'
            ? colors.running
            : stopView.tone === 'muted'
              ? colors.textMuted
              : colors.failed;
          const stopBg = stopView.tone === 'muted'
            ? colors.subtleFill
            : `${stopAccent}${isDark ? '22' : '14'}`;
          const stopBorder = stopView.tone === 'muted'
            ? colors.border
            : `${stopAccent}${isDark ? '52' : '38'}`;

          return (
            <Pressable
              testID="chat-process-interrupt"
              accessibilityRole="button"
              accessibilityLabel={stopLabel}
              accessibilityHint={stopEnabled ? t('chat.interrupt.a11y') : t('chat.interrupt.idleHint')}
              disabled={!stopActionable}
              onPress={onInterrupt}
              hitSlop={{ top: 6, bottom: 6 }}
              style={({ pressed }) => [
                styles.stopChip,
                { backgroundColor: stopBg, borderColor: stopBorder },
                !stopActionable && !stopBusy && stopView.tone !== 'success' && { opacity: 0.5 },
                pressed && stopActionable && { opacity: 0.72 },
              ]}
            >
              {stopView.kind === 'spinner' ? (
                <ActivityIndicator size="small" color={stopAccent} style={{ transform: [{ scale: 0.68 }] }} />
              ) : stopView.kind === 'check' ? (
                <Ionicons name="checkmark" size={12} color={stopAccent} />
              ) : stopView.kind === 'retry' ? (
                <Ionicons name="refresh" size={11} color={stopAccent} />
              ) : (
                <Ionicons name="stop" size={10} color={stopAccent} />
              )}
              <Text style={[styles.stopChipText, { color: stopAccent }]} numberOfLines={1}>
                {stopLabel}
              </Text>
            </Pressable>
          );
        })() : null}
      </View>

      {latest && (
        <Text style={[styles.lastActivity, latest.status === 'error' && styles.toolTextError]}
          testID="chat-process-latest" numberOfLines={1}>
          {t(latest.status === 'error' ? 'chat.progress.lastError' : 'chat.progress.last', { label: latest.label })}
        </Text>
      )}
      {quietTime && (
        <Text style={styles.lastActivity} testID="chat-process-quiet">
          {t('chat.progress.quiet', { time: quietTime })}
        </Text>
      )}
      {isRunning && turn.slowStartHint ? (
        <Text style={styles.slowHint} testID="chat-process-slow-hint">
          {t('chat.waiting.slowHint')}
        </Text>
      ) : null}

      {controlHint ? (
        <Text style={styles.controlHint} testID="chat-process-control-hint">
          {controlHint}
        </Text>
      ) : null}

      {/* 展开区：DeepSeek 风格左侧细竖线，层次安静清晰 */}
      {expanded && visible.length > 0 ? (
        <View style={styles.body} testID="chat-process-body">
          {canToggle ? (
            <Pressable
              testID="chat-process-show-earlier"
              accessibilityRole="button"
              accessibilityState={{ expanded: showEarlier }}
              onPress={() => setShowEarlier(open => !open)}
              style={({ pressed }) => [styles.earlierBtn, pressed && { opacity: 0.7 }]}
            >
              <Ionicons name={showEarlier ? 'chevron-up' : 'list-outline'} size={13} color={colors.textSecondary} />
              <Text style={styles.earlierText}>{showEarlier
                ? t('chat.progress.collapse')
                : t((turn.reportedStepCount ?? 0) > total ? 'chat.progress.recent' : 'chat.progress.expand', { count: total })}</Text>
            </Pressable>
          ) : null}
          {visible.map(({ step, repeats }) => renderStep(step, repeats))}
        </View>
      ) : null}
    </View>
  );
}

const ChatProcessPanel = memo(ChatProcessPanelInner);
export default ChatProcessPanel;

const makeStyles = (colors = appColors) => StyleSheet.create({
  wrap: {
    marginBottom: spacing.xs + 2,
    gap: 5,
    maxWidth: '100%',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  headerToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 2,
    maxWidth: '100%',
    flexShrink: 1,
  },
  pulseDot: {
    width: 7,
    height: 7,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  summaryText: {
    fontSize: 12,
    lineHeight: 17,
    flexShrink: 1,
  },
  summaryRunning: {
    color: colors.textSecondary,
    fontWeight: '500',
  },
  summaryDone: {
    color: colors.textMuted,
    fontWeight: '400',
  },
  stopChip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: ds(4),
    height: ds(24),
    paddingHorizontal: spacing.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.subtleFill,
  },
  stopChipText: {
    color: colors.failed,
    fontSize: 11,
    fontWeight: weight.strong,
  },
  slowHint: {
    color: colors.textMuted,
    fontSize: 11,
    lineHeight: 16,
  },
  controlHint: {
    color: colors.textSecondary,
    fontSize: 11,
    lineHeight: 16,
  },
  missingRow: {
    marginBottom: 4,
    paddingVertical: 1,
  },
  missingText: {
    color: colors.textMuted,
    fontSize: 12,
    lineHeight: 17,
  },
  body: {
    borderLeftWidth: 2,
    borderLeftColor: colors.border,
    paddingLeft: spacing.md,
    paddingVertical: 2,
    gap: 6,
  },
  earlierBtn: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 4,
  },
  earlierText: {
    color: colors.textSecondary,
    fontSize: 11,
  },
  lastActivity: {
    fontSize: 12,
    lineHeight: 17,
    color: colors.textMuted,
    marginLeft: 13,
  },
  repeatCount: {
    color: colors.textSecondary,
    fontSize: 11,
    fontWeight: weight.strong,
    fontVariant: ['tabular-nums'],
  },
  errorFlag: {
    color: colors.failed,
    fontSize: 11,
  },
  thinkingRow: {
    paddingVertical: 1,
  },
  thinkingText: {
    color: colors.textMuted,
    fontSize: 12,
    lineHeight: 18,
  },
  stageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minWidth: 0,
  },
  stageDot: {
    width: 5,
    height: 5,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  stageDotRunning: {
    backgroundColor: colors.accent,
  },
  stageDotDone: {
    backgroundColor: colors.textMuted,
  },
  stageDotError: {
    backgroundColor: colors.failed,
  },
  stageText: {
    color: colors.textMuted,
    fontSize: 12,
    lineHeight: 17,
    flexShrink: 1,
    minWidth: 0,
  },
  stageTextActive: {
    color: colors.textSecondary,
    fontWeight: '400',
  },
  toolBlock: {
    gap: 4,
    minWidth: 0,
  },
  toolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: radius.item,
    backgroundColor: colors.subtleFill,
    minWidth: 0,
  },
  toolStatusSlot: {
    width: 14,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  toolLabelPair: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  toolAction: {
    color: colors.textMuted,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '400',
    flexShrink: 1,
  },
  toolTarget: {
    color: colors.text,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '500',
    flex: 1,
    minWidth: 0,
  },
  toolLabel: {
    color: colors.textSecondary,
    fontSize: 12,
    lineHeight: 17,
    flex: 1,
    minWidth: 0,
  },
  toolTextError: {
    color: colors.failed,
  },
  stepDuration: {
    color: colors.textMuted,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  toolDetailBox: {
    marginLeft: 8,
    padding: spacing.sm,
    borderRadius: radius.item,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bg,
    gap: 6,
  },
  toolDetailSection: {
    gap: 2,
  },
  toolDetailHeading: {
    color: colors.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  stdoutBlock: {
    gap: 4,
  },
  stdoutHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  stdoutLabel: {
    color: colors.textMuted,
    fontSize: 11,
    fontWeight: '500',
  },
  stdoutBox: {
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.xs + 2,
    borderRadius: radius.item,
    backgroundColor: colors.subtleFill,
  },
  codeText: {
    color: colors.textSecondary,
    fontSize: 11,
    lineHeight: 16,
    fontFamily: 'monospace',
  },
  inlineLinkBtn: {
    paddingVertical: 1,
  },
  inlineLinkText: {
    color: colors.accent,
    fontSize: 11,
    fontWeight: '500',
  },
});

const useStyles = chatStyles(({ colors }) => makeStyles(colors));
let appStyles = makeStyles();
onThemeChange(() => { appStyles = makeStyles(); });
