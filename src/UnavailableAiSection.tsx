/**
 * #6197 — 新建节点 Step 2「尚未启用 · M」直出分区与 Codex 一键安装原行交互。
 *
 * 严格遵循 R0 `#88437`：
 * - 手机端使用单张 `radius.surface`（16）卡片，桌面端直接落在现有向导卡底，内缩 16 发丝分隔线，零套卡、零警告框、零整行降透明；
 * - 行高 ≥64，左侧 16/22 中粗名称 + 1 行 13/18 人话原因，右侧轻底 accent「一键安装」（≥88×44）或「如何启用」（≥44×44）；
 * - `installing` → `verifying` → `rechecking` 原行右槽等宽/等高（行高 0px 跳动，不编造百分比）；
 * - 全部交互热区 ≥44×44 且非重叠，10 主题（5 风格 × 浅深）通过 `pickAccessibleColor` 保证文字 ≥4.5:1、图标/进度/2px 聚焦框 ≥3:1；
 * - 320px 窄屏与 17px 大字自动换行，零横向溢出。
 */
import { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import type { HostSupervisorDaemon } from './api';
import { pickAccessibleColor } from './codex-quota-model';
import { colors, mixHex, onThemeChange, radius, spacing } from './theme';
import { unavailableAiCommand } from './unavailable-ai-reason';
import {
  isInstallBusyPhase,
  phaseDisplayLabel,
  type RuntimeInstallEntry,
  type UnavailableRuntimeItem,
} from './runtime-install-model';

export interface UnavailableAiSectionProps {
  items: UnavailableRuntimeItem[];
  daemon: HostSupervisorDaemon;
  desktop: boolean;
  installEntry: RuntimeInstallEntry;
  recheckBusy: boolean;
  recheckNote: string | null;
  onStartCodexInstall: () => void;
  onRefreshCodexInstall: () => void;
  onRecheck: () => void;
  onCodexInstallControlFocusChange?: (focused: boolean) => void;
}

function webFocusStyle(focused: boolean, ringColor: string): any {
  if (!focused || Platform.OS !== 'web') return null;
  return {
    outlineWidth: 2,
    outlineStyle: 'solid',
    outlineColor: ringColor,
    outlineOffset: 2,
  };
}

function tonalColors(pressed: boolean, hovered: boolean, surfaceBg: string) {
  const bg = pressed
    ? mixHex(colors.tonalBg, colors.accent, 0.16)
    : hovered
      ? colors.railActiveBg
      : colors.tonalBg;
  const fg = pickAccessibleColor(colors.accent, bg, 4.5, colors.text);
  const ring = pickAccessibleColor(colors.accent, surfaceBg, 3.0, colors.text);
  return { bg, fg, ring };
}

function ghostColors(pressed: boolean, hovered: boolean, surfaceBg: string, accentText: boolean) {
  const bg = pressed
    ? colors.groupedRowPressed
    : hovered
      ? colors.rowHover
      : surfaceBg;
  const preferred = accentText ? colors.accent : colors.textSecondary;
  const fg = pickAccessibleColor(preferred, bg, 4.5, colors.text);
  const icon = pickAccessibleColor(preferred, bg, 3.0, colors.text);
  const ring = pickAccessibleColor(colors.accent, surfaceBg, 3.0, colors.text);
  return { bg, fg, icon, ring };
}

export function UnavailableAiSection({
  items,
  daemon,
  desktop,
  installEntry,
  recheckBusy,
  recheckNote,
  onStartCodexInstall,
  onRefreshCodexInstall,
  onRecheck,
  onCodexInstallControlFocusChange,
}: UnavailableAiSectionProps) {
  const [expandedHelp, setExpandedHelp] = useState<Record<string, boolean>>({});
  const [manualOpen, setManualOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [rowWidth, setRowWidth] = useState<number>(400);

  if (items.length === 0) return null;

  const surfaceBg = colors.card;
  const headerSurfaceBg = desktop ? colors.card : colors.bg;
  const compactNarrow = rowWidth > 0 && rowWidth < 316;
  const nameColor = pickAccessibleColor(colors.text, surfaceBg, 4.5, colors.text);
  const reasonColor = pickAccessibleColor(colors.textSecondary, surfaceBg, 4.5, colors.text);
  const headerTitleColor = pickAccessibleColor(colors.textSecondary, headerSurfaceBg, 4.5, colors.text);
  const errorColor = pickAccessibleColor(colors.failed, surfaceBg, 4.5, colors.text);
  const spinnerColor = pickAccessibleColor(colors.accent, surfaceBg, 3.0, colors.text);
  const progressTextColor = pickAccessibleColor(colors.textSecondary, surfaceBg, 4.5, colors.text);
  const cmdBg = colors.subtleFill;
  const cmdTextColor = pickAccessibleColor(colors.text, cmdBg, 4.5, colors.text);

  const copyCommand = async (key: string, command: string) => {
    try {
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(command);
      } else {
        await Clipboard.setStringAsync(command);
      }
      setCopiedKey(key);
    } catch {
      try {
        await Clipboard.setStringAsync(command);
        setCopiedKey(key);
      } catch {
        setCopiedKey(`${key}:err`);
      }
    }
  };

  const toggleHelp = (id: string) => {
    setExpandedHelp(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const codexBusy = isInstallBusyPhase(installEntry.phase);
  const codexManualCmd = unavailableAiCommand('codex-app-server', 'missing_cli') ?? 'npm i -g @openai/codex';

  return (
    <View
      testID="create-runtime-unavailable-group"
      style={styles.groupWrap}
      onLayout={e => {
        const w = e.nativeEvent.layout.width;
        if (w > 0 && Math.abs(w - rowWidth) >= 2) setRowWidth(w);
      }}
    >
      <View testID="create-runtime-unavailable-header" style={styles.groupHeader}>
        <Text
          testID="create-runtime-group-unavailable"
          style={[styles.groupTitle, { color: headerTitleColor }]}
          numberOfLines={1}
        >
          {`尚未启用 · ${items.length}`}
        </Text>
        <Pressable
          testID="create-runtime-recheck"
          accessibilityRole="button"
          accessibilityLabel="重新检测可用 AI"
          disabled={recheckBusy}
          onPress={onRecheck}
          onFocus={() => setFocusedId('recheck')}
          onBlur={() => setFocusedId(cur => (cur === 'recheck' ? null : cur))}
          style={({ pressed, hovered }: any) => {
            const c = ghostColors(pressed, hovered, headerSurfaceBg, true);
            return [
              styles.headerActionBtn,
              { backgroundColor: c.bg },
              webFocusStyle(focusedId === 'recheck', c.ring),
            ];
          }}
        >
          {({ pressed, hovered }: any) => {
            const c = ghostColors(pressed, hovered, headerSurfaceBg, true);
            return (
              <View style={styles.inlineRow}>
                {recheckBusy ? (
                  <ActivityIndicator size="small" color={c.icon} />
                ) : (
                  <Ionicons testID="create-runtime-recheck-icon" name="refresh-outline" size={15} color={c.icon} />
                )}
                <Text style={[styles.headerActionText, { color: c.fg }]}>
                  {recheckBusy ? '检测中…' : '重新检测'}
                </Text>
              </View>
            );
          }}
        </Pressable>
      </View>

      {recheckNote ? (
        <Text
          testID="create-runtime-recheck-note"
          style={[styles.recheckNote, { color: headerTitleColor }]}
        >
          {recheckNote}
        </Text>
      ) : null}

      <View
        testID="create-runtime-unavailable-card"
        style={[
          styles.listSurface,
          desktop ? styles.listSurfaceDesktop : styles.listSurfacePhone,
        ]}
      >
        {items.map((item, idx) => {
          const id = item.runtime.id;
          const isCodexInstallable = item.canOneClickInstall;
          const helpOpen = !!expandedHelp[id];
          const isFailed = isCodexInstallable && installEntry.phase === 'failed';
          const isUnconfirmed = isCodexInstallable && installEntry.phase === 'unconfirmed';
          const copyState = copiedKey === id ? '已复制' : copiedKey === `${id}:err` ? '复制失败' : '复制';
          const manualCopyState = copiedKey === 'codex-manual' ? '已复制' : copiedKey === 'codex-manual:err' ? '复制失败' : '复制';

          return (
            <View key={id} testID={`unavailable-row-${id}`}>
              {idx > 0 ? <View style={styles.hairlineDivider} /> : null}
              <View style={[styles.rowOuter, compactNarrow && styles.rowOuterCompact]}>
                <View style={[styles.rowTop, compactNarrow && styles.rowTopCompact]}>
                  <View style={styles.rowTextCol}>
                    <Text
                      testID={`unavailable-name-${id}`}
                      style={[styles.rowName, { color: nameColor }]}
                    >
                      {item.runtime.label}
                    </Text>
                    <Text
                      testID={`unavailable-reason-${id}`}
                      style={[styles.rowReason, { color: reasonColor }]}
                      numberOfLines={compactNarrow ? 2 : 1}
                    >
                      {item.shortReason}
                    </Text>
                  </View>

                  <View style={[styles.rowActionSlot, compactNarrow && styles.rowActionSlotCompact]}>
                    {isCodexInstallable ? (
                      codexBusy ? (
                        <View
                          testID="codex-install-progress"
                          accessible
                          accessibilityRole="text"
                          accessibilityLabel={phaseDisplayLabel(installEntry)}
                          style={styles.progressSlot}
                        >
                          <ActivityIndicator
                            testID="codex-install-spinner"
                            size="small"
                            color={spinnerColor}
                          />
                          <Text
                            testID="codex-install-progress-text"
                            style={[styles.progressText, { color: progressTextColor }]}
                            numberOfLines={1}
                          >
                            {phaseDisplayLabel(installEntry)}
                          </Text>
                        </View>
                      ) : isUnconfirmed ? (
                        <Pressable
                          testID="codex-install-refresh"
                          accessibilityRole="button"
                          accessibilityLabel={`刷新 ${daemon.alias} 的 Codex CLI 安装状态`}
                          onPress={() => {
                            onCodexInstallControlFocusChange?.(true);
                            onRefreshCodexInstall();
                          }}
                          onFocus={() => {
                            setFocusedId('codex-refresh');
                            onCodexInstallControlFocusChange?.(true);
                          }}
                          onBlur={(e: any) => {
                            setFocusedId(cur => (cur === 'codex-refresh' ? null : cur));
                            if (Platform.OS !== 'web' || e?.nativeEvent?.relatedTarget) {
                              onCodexInstallControlFocusChange?.(false);
                            }
                          }}
                          style={({ pressed, hovered }: any) => {
                            const c = tonalColors(pressed, hovered, surfaceBg);
                            return [
                              styles.installBtn,
                              { backgroundColor: c.bg },
                              webFocusStyle(focusedId === 'codex-refresh', c.ring),
                            ];
                          }}
                        >
                          {({ pressed, hovered }: any) => {
                            const c = tonalColors(pressed, hovered, surfaceBg);
                            return (
                              <Text style={[styles.installBtnText, { color: c.fg }]}>
                                结果待确认 · 刷新状态
                              </Text>
                            );
                          }}
                        </Pressable>
                      ) : isFailed ? (
                        <Pressable
                          testID="codex-install-retry"
                          accessibilityRole="button"
                          accessibilityLabel={`在${daemon.alias}一键安装 Codex CLI`}
                          onPress={() => {
                            onCodexInstallControlFocusChange?.(true);
                            onStartCodexInstall();
                          }}
                          onFocus={() => {
                            setFocusedId('codex-retry');
                            onCodexInstallControlFocusChange?.(true);
                          }}
                          onBlur={(e: any) => {
                            setFocusedId(cur => (cur === 'codex-retry' ? null : cur));
                            if (Platform.OS !== 'web' || e?.nativeEvent?.relatedTarget) {
                              onCodexInstallControlFocusChange?.(false);
                            }
                          }}
                          style={({ pressed, hovered }: any) => {
                            const c = tonalColors(pressed, hovered, surfaceBg);
                            return [
                              styles.installBtn,
                              { backgroundColor: c.bg },
                              webFocusStyle(focusedId === 'codex-retry', c.ring),
                            ];
                          }}
                        >
                          {({ pressed, hovered }: any) => {
                            const c = tonalColors(pressed, hovered, surfaceBg);
                            return (
                              <Text style={[styles.installBtnText, { color: c.fg }]}>
                                重试
                              </Text>
                            );
                          }}
                        </Pressable>
                      ) : (
                        <Pressable
                          testID="codex-install-btn"
                          accessibilityRole="button"
                          accessibilityLabel={`在${daemon.alias}一键安装 Codex CLI`}
                          onPress={() => {
                            onCodexInstallControlFocusChange?.(true);
                            onStartCodexInstall();
                          }}
                          onFocus={() => {
                            setFocusedId('codex-install');
                            onCodexInstallControlFocusChange?.(true);
                          }}
                          onBlur={(e: any) => {
                            setFocusedId(cur => (cur === 'codex-install' ? null : cur));
                            if (Platform.OS !== 'web' || e?.nativeEvent?.relatedTarget) {
                              onCodexInstallControlFocusChange?.(false);
                            }
                          }}
                          style={({ pressed, hovered }: any) => {
                            const c = tonalColors(pressed, hovered, surfaceBg);
                            return [
                              styles.installBtn,
                              { backgroundColor: c.bg },
                              webFocusStyle(focusedId === 'codex-install', c.ring),
                            ];
                          }}
                        >
                          {({ pressed, hovered }: any) => {
                            const c = tonalColors(pressed, hovered, surfaceBg);
                            return (
                              <Text style={[styles.installBtnText, { color: c.fg }]}>
                                一键安装
                              </Text>
                            );
                          }}
                        </Pressable>
                      )
                    ) : (
                      <Pressable
                        testID={`unavailable-help-toggle-${id}`}
                        accessibilityRole="button"
                        accessibilityLabel={`查看如何启用 ${item.runtime.label}`}
                        accessibilityState={{ expanded: helpOpen }}
                        aria-expanded={helpOpen}
                        onPress={() => toggleHelp(id)}
                        onFocus={() => setFocusedId(`help-${id}`)}
                        onBlur={() => setFocusedId(cur => (cur === `help-${id}` ? null : cur))}
                        style={({ pressed, hovered }: any) => {
                          const c = ghostColors(pressed, hovered, surfaceBg, false);
                          return [
                            styles.helpToggleBtn,
                            { backgroundColor: c.bg },
                            webFocusStyle(focusedId === `help-${id}`, c.ring),
                          ];
                        }}
                      >
                        {({ pressed, hovered }: any) => {
                          const c = ghostColors(pressed, hovered, surfaceBg, false);
                          return (
                            <View style={styles.inlineRow}>
                              <Text style={[styles.helpToggleText, { color: c.fg }]}>如何启用</Text>
                              <Ionicons
                                testID={`unavailable-help-icon-${id}`}
                                name={helpOpen ? 'chevron-down' : 'chevron-forward'}
                                size={14}
                                color={c.icon}
                              />
                            </View>
                          );
                        }}
                      </Pressable>
                    )}
                  </View>
                </View>

                {isFailed ? (
                  <View testID="codex-install-failed-block" style={styles.detailBlock}>
                    <Text testID="codex-install-error" style={[styles.errorLine, { color: errorColor }]}>
                      {installEntry.errorMessage || '安装失败，请重试或手动安装'}
                    </Text>
                    <Pressable
                      testID="codex-manual-install-toggle"
                      accessibilityRole="button"
                      accessibilityLabel="手动安装命令"
                      accessibilityState={{ expanded: manualOpen }}
                      aria-expanded={manualOpen}
                      onPress={() => setManualOpen(o => !o)}
                      onFocus={() => setFocusedId('codex-manual-toggle')}
                      onBlur={() => setFocusedId(cur => (cur === 'codex-manual-toggle' ? null : cur))}
                      style={({ pressed, hovered }: any) => {
                        const c = ghostColors(pressed, hovered, surfaceBg, false);
                        return [
                          styles.disclosureBtn,
                          { backgroundColor: c.bg },
                          webFocusStyle(focusedId === 'codex-manual-toggle', c.ring),
                        ];
                      }}
                    >
                      {({ pressed, hovered }: any) => {
                        const c = ghostColors(pressed, hovered, surfaceBg, false);
                        return (
                          <View style={styles.inlineRow}>
                            <Text style={[styles.disclosureText, { color: c.fg }]}>
                              {manualOpen ? '手动安装 ⌄' : '手动安装 ›'}
                            </Text>
                          </View>
                        );
                      }}
                    </Pressable>
                    {manualOpen ? (
                      <View testID="codex-manual-install-panel" style={styles.manualPanel}>
                        <Text style={[styles.guidanceText, { color: reasonColor }]}>
                          {`在目标主机（${daemon.alias}）终端执行，并确保主机服务能找到该命令：`}
                        </Text>
                        <View style={[styles.commandBox, { backgroundColor: cmdBg }]}>
                          <Text
                            selectable
                            testID="codex-manual-install-cmd"
                            style={[styles.commandText, { color: cmdTextColor }]}
                          >
                            {codexManualCmd}
                          </Text>
                        </View>
                        <View style={styles.detailActions}>
                          <Pressable
                            testID="codex-manual-install-copy"
                            accessibilityRole="button"
                            accessibilityLabel="复制手动安装命令"
                            onPress={() => void copyCommand('codex-manual', codexManualCmd)}
                            onFocus={() => setFocusedId('codex-manual-copy')}
                            onBlur={() => setFocusedId(cur => (cur === 'codex-manual-copy' ? null : cur))}
                            style={({ pressed, hovered }: any) => {
                              const c = tonalColors(pressed, hovered, surfaceBg);
                              return [
                                styles.smallActionBtn,
                                { backgroundColor: c.bg },
                                webFocusStyle(focusedId === 'codex-manual-copy', c.ring),
                              ];
                            }}
                          >
                            {({ pressed, hovered }: any) => {
                              const c = tonalColors(pressed, hovered, surfaceBg);
                              return <Text style={[styles.smallActionText, { color: c.fg }]}>{manualCopyState}</Text>;
                            }}
                          </Pressable>
                          <Pressable
                            testID="codex-manual-install-recheck"
                            accessibilityRole="button"
                            accessibilityLabel="手动安装后重新检测"
                            disabled={recheckBusy}
                            onPress={onRecheck}
                            onFocus={() => setFocusedId('codex-manual-recheck')}
                            onBlur={() => setFocusedId(cur => (cur === 'codex-manual-recheck' ? null : cur))}
                            style={({ pressed, hovered }: any) => {
                              const c = ghostColors(pressed, hovered, surfaceBg, true);
                              return [
                                styles.smallActionBtn,
                                { backgroundColor: c.bg },
                                webFocusStyle(focusedId === 'codex-manual-recheck', c.ring),
                              ];
                            }}
                          >
                            {({ pressed, hovered }: any) => {
                              const c = ghostColors(pressed, hovered, surfaceBg, true);
                              return <Text style={[styles.smallActionText, { color: c.fg }]}>重新检测</Text>;
                            }}
                          </Pressable>
                        </View>
                      </View>
                    ) : null}
                  </View>
                ) : null}

                {!isCodexInstallable && helpOpen ? (
                  <View testID={`unavailable-help-panel-${id}`} style={styles.detailBlock}>
                    <Text
                      testID={`unavailable-help-text-${id}`}
                      style={[styles.guidanceText, { color: reasonColor }]}
                    >
                      {item.guidance.text}
                    </Text>
                    {item.guidance.command ? (
                      <View style={styles.commandRow}>
                        <View style={[styles.commandBox, { backgroundColor: cmdBg, flex: 1 }]}>
                          <Text
                            selectable
                            testID={`unavailable-help-cmd-${id}`}
                            style={[styles.commandText, { color: cmdTextColor }]}
                          >
                            {item.guidance.command}
                          </Text>
                        </View>
                        <Pressable
                          testID={`unavailable-help-copy-${id}`}
                          accessibilityRole="button"
                          accessibilityLabel={`复制 ${item.runtime.label} 启用命令`}
                          onPress={() => void copyCommand(id, item.guidance.command!)}
                          onFocus={() => setFocusedId(`help-copy-${id}`)}
                          onBlur={() => setFocusedId(cur => (cur === `help-copy-${id}` ? null : cur))}
                          style={({ pressed, hovered }: any) => {
                            const c = tonalColors(pressed, hovered, surfaceBg);
                            return [
                              styles.smallActionBtn,
                              { backgroundColor: c.bg },
                              webFocusStyle(focusedId === `help-copy-${id}`, c.ring),
                            ];
                          }}
                        >
                          {({ pressed, hovered }: any) => {
                            const c = tonalColors(pressed, hovered, surfaceBg);
                            return <Text style={[styles.smallActionText, { color: c.fg }]}>{copyState}</Text>;
                          }}
                        </Pressable>
                      </View>
                    ) : null}
                    {item.guidance.extraHint ? (
                      <Text style={[styles.extraHintText, { color: reasonColor }]}>
                        {item.guidance.extraHint}
                      </Text>
                    ) : null}
                  </View>
                ) : null}
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  groupWrap: {
    width: '100%',
    marginTop: spacing.lg,
    gap: spacing.xs,
  },
  groupHeader: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  groupTitle: {
    fontSize: 12,
    fontWeight: '500',
    letterSpacing: 0.4,
    flexShrink: 1,
  },
  headerActionBtn: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerActionText: {
    fontSize: 13,
    fontWeight: '500',
  },
  recheckNote: {
    fontSize: 12,
    lineHeight: 18,
    marginBottom: spacing.xs,
  },
  listSurface: {
    width: '100%',
    overflow: 'hidden',
  },
  listSurfacePhone: {
    backgroundColor: colors.card,
    borderRadius: radius.surface,
  },
  listSurfaceDesktop: {
    backgroundColor: 'transparent',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  hairlineDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.border,
    marginLeft: spacing.lg,
  },
  rowOuter: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm + 2,
    minHeight: 64,
    justifyContent: 'center',
    gap: spacing.sm,
  },
  rowOuterCompact: {
    paddingHorizontal: spacing.md,
  },
  rowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    minHeight: 44,
  },
  rowTopCompact: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: spacing.sm,
  },
  rowTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowName: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
  },
  rowReason: {
    fontSize: 13,
    lineHeight: 18,
  },
  rowActionSlot: {
    flexShrink: 0,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  rowActionSlotCompact: {
    alignItems: 'flex-start',
  },
  installBtn: {
    minWidth: 88,
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  installBtnText: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
  },
  progressSlot: {
    minWidth: 108,
    minHeight: 44,
    paddingHorizontal: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  progressText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
  helpToggleBtn: {
    minWidth: 44,
    minHeight: 44,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  helpToggleText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  detailBlock: {
    gap: spacing.sm,
    paddingTop: spacing.xs,
  },
  errorLine: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
  disclosureBtn: {
    minHeight: 44,
    minWidth: 44,
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.sm,
    marginLeft: -spacing.sm,
    borderRadius: radius.control,
    justifyContent: 'center',
  },
  disclosureText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
  manualPanel: {
    gap: spacing.sm,
  },
  guidanceText: {
    fontSize: 13,
    lineHeight: 18,
  },
  extraHintText: {
    fontSize: 12,
    lineHeight: 18,
  },
  commandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  commandBox: {
    borderRadius: radius.item,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minWidth: 0,
  },
  commandText: {
    fontSize: 12,
    lineHeight: 18,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  detailActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
  },
  smallActionBtn: {
    minHeight: 44,
    minWidth: 64,
    paddingHorizontal: spacing.md,
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallActionText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
