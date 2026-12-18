import React from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import './i18n-node-mcp';
import { useTranslation } from './i18n-react';
import { colors, mixHex, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import { pickAccessibleColor } from './codex-quota-model';
import {
  formatMcpCheckedAtShort,
  type NodeMcpOverallStatus,
  type NodeMcpPanelView,
  type NodeMcpServerRow,
} from './node-mcp-health-model';

export interface NodeMcpHealthCardProps {
  view: NodeMcpPanelView;
  compact: boolean;
  canRestart: boolean;
  restartDisabledReason?: string;
  onRestart?: () => void;
  onRefresh?: () => void;
  onOpenPermissions?: () => void;
  refreshing?: boolean;
  readOnly?: boolean;
  testID?: string;
}

const monoFont = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });

function statusTone(status: NodeMcpOverallStatus): {
  bg: string;
  border: string;
  dot: string;
  text: string;
  labelKey: string;
} {
  if (status === 'healthy') {
    const bg = mixHex(colors.card, colors.running, 0.14);
    return {
      bg,
      border: mixHex(colors.border, colors.running, 0.35),
      dot: colors.running,
      text: pickAccessibleColor(colors.running, bg, 4.5, colors.text),
      labelKey: 'nodeMcp.status.healthy',
    };
  }
  if (status === 'missing' || status === 'degraded') {
    const bg = mixHex(colors.card, colors.failed, 0.14);
    return {
      bg,
      border: colors.failed,
      dot: colors.failed,
      text: pickAccessibleColor(colors.failed, bg, 4.5, colors.text),
      labelKey: status === 'missing' ? 'nodeMcp.status.missing' : 'nodeMcp.status.degraded',
    };
  }
  if (status === 'unknown') {
    const bg = mixHex(colors.card, colors.blocked, 0.14);
    return {
      bg,
      border: mixHex(colors.border, colors.blocked, 0.35),
      dot: colors.blocked,
      text: pickAccessibleColor(colors.blocked, bg, 4.5, colors.text),
      labelKey: 'nodeMcp.status.unknown',
    };
  }
  return {
    bg: colors.subtleFill,
    border: colors.border,
    dot: colors.textMuted,
    text: pickAccessibleColor(colors.textSecondary, colors.subtleFill, 4.5, colors.text),
    labelKey: 'nodeMcp.status.unreported',
  };
}

function permLabelKey(raw: NodeMcpPanelView['permissionMode']['raw']): string {
  if (raw === 'normal') return 'nodeMcp.perm.normal';
  if (raw === 'readonly') return 'nodeMcp.perm.readonly';
  if (raw === 'restricted') return 'nodeMcp.perm.restricted';
  return 'nodeMcp.perm.unknown';
}

function ServerRow({ row }: { row: NodeMcpServerRow }) {
  const { t } = useTranslation();
  const tone = statusTone(row.status);
  const bad = row.status === 'missing' || row.status === 'degraded' || row.hasSendTask === false;
  const failedSoft = mixHex(colors.card, colors.failed, 0.12);
  const runningSoft = mixHex(colors.card, colors.running, 0.12);
  const reasonText = row.reasonKey ? t(row.reasonKey) : row.reasonCode;
  const connText = row.connected === true
    ? t('nodeMcp.serverConnected')
    : row.connected === false
      ? t('nodeMcp.serverDisconnected')
      : t('nodeMcp.serverConnUnknown');
  const toolText = row.toolCount !== null
    ? t('nodeMcp.toolCount', { count: row.toolCount })
    : t('nodeMcp.toolCountUnknown');

  return (
    <View
      testID={`node-mcp-server-${row.name}`}
      style={[
        staticStyles.serverRow,
        {
          backgroundColor: bad ? failedSoft : colors.subtleFill,
          borderColor: bad ? colors.failed : colors.border,
        },
      ]}
    >
      <View style={staticStyles.serverRowMain}>
        <View style={staticStyles.serverNameWrap}>
          <View style={[staticStyles.dot, { backgroundColor: bad ? colors.failed : tone.dot }]} />
          <Text
            style={{
              color: colors.text,
              fontSize: typeScale.body,
              fontWeight: weight.strong,
              fontFamily: monoFont,
            }}
            numberOfLines={1}
          >
            {row.name}
          </Text>
          {row.transport !== 'unknown' ? (
            <View style={[staticStyles.miniTag, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Text style={{ color: colors.textSecondary, fontSize: 11, fontWeight: weight.medium }}>
                {row.transport.toUpperCase()}
              </Text>
            </View>
          ) : null}
        </View>
        <View style={staticStyles.serverMetaPills}>
          <View style={[staticStyles.miniTag, { backgroundColor: colors.card, borderColor: bad ? colors.failed : colors.border }]}>
            <Text style={{ color: bad ? colors.failed : colors.textSecondary, fontSize: 11, fontWeight: weight.medium }}>
              {connText}
            </Text>
          </View>
          <View style={[staticStyles.miniTag, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={{ color: colors.text, fontSize: 11, fontWeight: weight.strong }}>
              {toolText}
            </Text>
          </View>
          {row.isCommhub && row.hasSendTask !== null ? (
            <View
              testID={row.hasSendTask ? 'node-mcp-send-task-ok' : 'node-mcp-send-task-missing'}
              style={[
                staticStyles.miniTag,
                {
                  backgroundColor: row.hasSendTask ? runningSoft : failedSoft,
                  borderColor: row.hasSendTask ? mixHex(colors.border, colors.running, 0.35) : colors.failed,
                },
              ]}
            >
              <Text
                style={{
                  color: row.hasSendTask
                    ? pickAccessibleColor(colors.running, runningSoft, 4.5, colors.text)
                    : pickAccessibleColor(colors.failed, failedSoft, 4.5, colors.text),
                  fontSize: 11,
                  fontWeight: weight.strong,
                }}
              >
                {row.hasSendTask ? t('nodeMcp.sendTaskOk') : t('nodeMcp.sendTaskMissing')}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
      {reasonText || row.error ? (
        <Text
          testID={`node-mcp-server-error-${row.name}`}
          style={{ color: pickAccessibleColor(colors.failed, bad ? failedSoft : colors.subtleFill, 4.5, colors.text), fontSize: typeScale.small, lineHeight: 17 }}
          numberOfLines={3}
        >
          {[reasonText, row.error].filter(Boolean).join(' · ')}
        </Text>
      ) : null}
    </View>
  );
}

export function NodeMcpHealthCard({
  view,
  compact,
  canRestart,
  restartDisabledReason,
  onRestart,
  onRefresh,
  onOpenPermissions,
  refreshing = false,
  readOnly = false,
  testID = 'node-mcp-health-card',
}: NodeMcpHealthCardProps) {
  const { t } = useTranslation();
  const tone = statusTone(view.mcp.status);
  const checkedShort = formatMcpCheckedAtShort(view.mcp.checkedAt);
  const phaseLabel = view.mcp.phase === 'session_init'
    ? t('nodeMcp.phase.session_init')
    : view.mcp.phase === 'session_reuse'
      ? t('nodeMcp.phase.session_reuse')
      : null;

  const alertHeadline = view.mcp.status === 'missing'
    ? t('nodeMcp.alertTitle.missing')
    : t('nodeMcp.alertTitle.degraded');
  const alertReasonText = view.mcp.alertReasonKey
    ? t(view.mcp.alertReasonKey)
    : view.mcp.alertReasonCode;

  const failedSoft = mixHex(colors.card, colors.failed, 0.12);
  const blockedSoft = mixHex(colors.card, colors.blocked, 0.13);
  const accentText = pickAccessibleColor(colors.accent, colors.card, 4.5, colors.text);
  const dangerTextOnSoft = pickAccessibleColor(colors.failed, failedSoft, 4.5, colors.text);
  const warnTextOnSoft = pickAccessibleColor(colors.blocked, blockedSoft, 4.5, colors.text);
  const secondaryText = pickAccessibleColor(colors.textSecondary, colors.card, 4.5, colors.text);
  const halfWidthStyle = compact ? staticStyles.cellFull : staticStyles.cellHalf;

  return (
    <View
      testID={testID}
      style={[
        staticStyles.card,
        {
          backgroundColor: colors.card,
          borderColor: view.mcp.isAlert ? colors.failed : colors.border,
        },
      ]}
    >
      {/* Header row: MCP overall status + read-only tag + refresh button */}
      <View style={staticStyles.headerRow}>
        <View style={staticStyles.headerLeft}>
          <View
            testID="node-mcp-status-pill"
            style={[
              staticStyles.statusPill,
              {
                backgroundColor: tone.bg,
                borderColor: tone.border,
              },
            ]}
          >
            <View style={[staticStyles.dot, { backgroundColor: tone.dot }]} />
            <Text style={{ color: tone.text, fontSize: typeScale.small, fontWeight: weight.strong }}>
              {t(tone.labelKey)}
            </Text>
          </View>
          {view.mcp.totalTools !== null ? (
            <Text testID="node-mcp-total-tools" style={{ color: colors.text, fontSize: typeScale.small, fontWeight: weight.medium }}>
              {t('nodeMcp.toolCount', { count: view.mcp.totalTools })}
            </Text>
          ) : null}
          <View style={[staticStyles.miniTag, { backgroundColor: colors.subtleFill, borderColor: colors.border }]}>
            <Text style={{ color: secondaryText, fontSize: 11, fontWeight: weight.medium }}>
              {t('nodeMcp.readOnlyTag')}
            </Text>
          </View>
        </View>
        {onRefresh ? (
          <Pressable
            testID="node-mcp-refresh-btn"
            accessibilityRole="button"
            accessibilityLabel={t('nodeMcp.refreshA11y')}
            disabled={refreshing}
            onPress={onRefresh}
            style={({ pressed }) => [
              staticStyles.refreshBtn,
              {
                borderColor: colors.border,
                backgroundColor: pressed ? colors.rowActive : colors.subtleFill,
                opacity: refreshing ? 0.55 : 1,
              },
            ]}
          >
            <Ionicons name="refresh-outline" size={13} color={colors.textSecondary} />
            <Text style={{ color: colors.textSecondary, fontSize: typeScale.small, fontWeight: weight.medium }}>
              {t('nodeMcp.refresh')}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {/* Red alert + one-click recovery banner when MCP is missing or degraded */}
      {view.mcp.isAlert ? (
        <View
          testID="node-mcp-alert-banner"
          style={[
            staticStyles.alertBanner,
            {
              backgroundColor: failedSoft,
              borderColor: colors.failed,
            },
          ]}
        >
          <View style={staticStyles.alertTopRow}>
            <Ionicons name="alert-circle" size={17} color={colors.failed} style={{ marginTop: 1 }} />
            <View style={staticStyles.alertTextCol}>
              <Text style={{ color: dangerTextOnSoft, fontSize: typeScale.body, fontWeight: weight.strong, lineHeight: 20 }}>
                {alertHeadline}
              </Text>
              {alertReasonText || view.mcp.alertError ? (
                <Text
                  testID="node-mcp-alert-reason"
                  style={{ color: dangerTextOnSoft, fontSize: typeScale.small, lineHeight: 18 }}
                >
                  {[alertReasonText, view.mcp.alertError].filter(Boolean).join(' · ')}
                </Text>
              ) : null}
              <Text style={{ color: colors.textSecondary, fontSize: typeScale.small, lineHeight: 18 }}>
                {t('nodeMcp.alertHint')}
              </Text>
            </View>
          </View>
          {onRestart ? (
            <View style={staticStyles.alertActionRow}>
              <Pressable
                testID="node-mcp-rebuild-restart-btn"
                accessibilityRole="button"
                disabled={!canRestart}
                onPress={onRestart}
                style={({ pressed }) => [
                  staticStyles.dangerActionBtn,
                  {
                    backgroundColor: canRestart ? colors.failed : colors.subtleFill,
                    borderColor: canRestart ? colors.failed : colors.border,
                    opacity: !canRestart ? 0.65 : pressed ? 0.82 : 1,
                  },
                ]}
              >
                <Ionicons name="refresh-circle-outline" size={15} color={canRestart ? '#FFFFFF' : colors.textMuted} />
                <Text
                  style={{
                    color: canRestart ? '#FFFFFF' : colors.textMuted,
                    fontSize: typeScale.small,
                    fontWeight: weight.strong,
                  }}
                >
                  {t('nodeMcp.rebuildRestartBtn')}
                </Text>
              </Pressable>
              {!canRestart && restartDisabledReason ? (
                <Text
                  testID="node-mcp-restart-disabled-reason"
                  style={{ color: colors.textSecondary, fontSize: typeScale.small, lineHeight: 17, flexShrink: 1 }}
                >
                  {restartDisabledReason}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}

      {/* MCP server mount rows or honest unreported note */}
      <View style={staticStyles.sectionBlock}>
        <View style={staticStyles.subHeaderRow}>
          <Text style={{ color: secondaryText, fontSize: typeScale.small, fontWeight: weight.strong }}>
            {t('nodeMcp.serversTitle')}
          </Text>
          {checkedShort || phaseLabel ? (
            <Text testID="node-mcp-checked-meta" style={{ color: colors.textMuted, fontSize: 11 }}>
              {[phaseLabel, checkedShort ? t('nodeMcp.checkedAt', { time: checkedShort }) : null].filter(Boolean).join(' · ')}
            </Text>
          ) : null}
        </View>
        {view.mcp.servers.length > 0 ? (
          <View style={staticStyles.serverList}>
            {view.mcp.servers.map(row => (
              <ServerRow key={row.name} row={row} />
            ))}
          </View>
        ) : (
          <View style={[staticStyles.emptyBox, { backgroundColor: colors.subtleFill, borderColor: colors.border }]}>
            <Text testID="node-mcp-servers-unreported" style={{ color: colors.textSecondary, fontSize: typeScale.small, lineHeight: 18 }}>
              {t('nodeMcp.serversUnreported')}
            </Text>
          </View>
        )}
      </View>

      {/* Divider */}
      <View style={[staticStyles.divider, { backgroundColor: colors.border }]} />

      {/* Read-only active config fields: channels, permission_mode, peer_allowlist, uploadAllowlist, flags */}
      <View style={staticStyles.grid}>
        {/* 1. Permission mode */}
        <View testID="node-mcp-field-permission-mode" style={[staticStyles.cell, halfWidthStyle]}>
          <View style={staticStyles.fieldLabelRow}>
            <Text style={{ color: secondaryText, fontSize: typeScale.small, fontWeight: weight.medium }}>
              {t('nodeMcp.field.permissionMode')}
            </Text>
            {!readOnly && onOpenPermissions ? (
              <Pressable testID="node-mcp-manage-permissions" onPress={onOpenPermissions} accessibilityRole="button">
                <Text style={{ color: accentText, fontSize: 11, fontWeight: weight.strong }}>
                  {t('nodeMcp.perm.manageLink')}
                </Text>
              </Pressable>
            ) : null}
          </View>
          <View style={staticStyles.chipWrap}>
            <View
              style={[
                staticStyles.valueChip,
                {
                  backgroundColor: view.permissionMode.isRestricted ? blockedSoft : colors.subtleFill,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text
                style={{
                  color: view.permissionMode.isRestricted ? warnTextOnSoft : colors.text,
                  fontSize: typeScale.small,
                  fontWeight: weight.strong,
                }}
              >
                {t(permLabelKey(view.permissionMode.raw))}
              </Text>
            </View>
          </View>
        </View>

        {/* 2. Channels */}
        <View testID="node-mcp-field-channels" style={[staticStyles.cell, halfWidthStyle]}>
          <Text style={{ color: secondaryText, fontSize: typeScale.small, fontWeight: weight.medium }}>
            {t('nodeMcp.field.channels')}
          </Text>
          {view.channels.state === 'reported' ? (
            <View style={staticStyles.chipWrap}>
              {view.channels.items.map(ch => (
                <View
                  key={ch}
                  testID={`node-mcp-channel-${ch}`}
                  style={[staticStyles.valueChip, { backgroundColor: colors.subtleFill, borderColor: colors.border }]}
                >
                  <Text style={{ color: colors.text, fontSize: typeScale.small, fontFamily: monoFont }}>
                    {ch}
                  </Text>
                </View>
              ))}
            </View>
          ) : (
            <Text style={{ color: colors.textMuted, fontSize: typeScale.small, lineHeight: 18 }}>
              {view.channels.state === 'empty' ? t('nodeMcp.channels.empty') : t('nodeMcp.channels.unknown')}
            </Text>
          )}
        </View>

        {/* 3. Peer allowlist */}
        <View testID="node-mcp-field-peer-allowlist" style={[staticStyles.cell, halfWidthStyle]}>
          <Text style={{ color: secondaryText, fontSize: typeScale.small, fontWeight: weight.medium }}>
            {t('nodeMcp.field.peerAllowlist')}
          </Text>
          {view.peerAllowlist.mode === 'restricted' && view.peerAllowlist.peers.length > 0 ? (
            <View style={staticStyles.chipWrap}>
              {view.peerAllowlist.peers.map(peer => (
                <View
                  key={peer}
                  testID={`node-mcp-peer-${peer}`}
                  style={[staticStyles.valueChip, { backgroundColor: colors.subtleFill, borderColor: colors.border }]}
                >
                  <Text style={{ color: colors.text, fontSize: typeScale.small }}>{peer}</Text>
                </View>
              ))}
            </View>
          ) : (
            <Text style={{ color: colors.textSecondary, fontSize: typeScale.small, lineHeight: 18 }}>
              {view.peerAllowlist.mode === 'unrestricted'
                ? t('nodeMcp.peer.unrestricted')
                : view.peerAllowlist.mode === 'restricted'
                  ? t('nodeMcp.peer.empty')
                  : t('nodeMcp.peer.unknown')}
            </Text>
          )}
        </View>

        {/* 4. Controlled upload allowlist (flags.uploadAllowlist) */}
        <View testID="node-mcp-field-upload-allowlist" style={[staticStyles.cell, halfWidthStyle]}>
          <Text style={{ color: secondaryText, fontSize: typeScale.small, fontWeight: weight.medium }}>
            {t('nodeMcp.field.uploadAllowlist')}
          </Text>
          {view.uploadAllowlist.state === 'configured' ? (
            <View style={staticStyles.chipWrap}>
              {view.uploadAllowlist.entries.map(dir => (
                <View
                  key={dir}
                  testID={`node-mcp-upload-dir-${dir}`}
                  style={[staticStyles.valueChip, { backgroundColor: colors.subtleFill, borderColor: colors.border }]}
                >
                  <Ionicons name="folder-outline" size={12} color={colors.textSecondary} />
                  <Text style={{ color: colors.text, fontSize: typeScale.small, fontFamily: monoFont }} numberOfLines={1}>
                    {dir}
                  </Text>
                </View>
              ))}
            </View>
          ) : (
            <Text style={{ color: colors.textMuted, fontSize: typeScale.small, lineHeight: 18 }}>
              {view.uploadAllowlist.state === 'loading'
                ? t('nodeMcp.upload.loading')
                : view.uploadAllowlist.state === 'unavailable'
                  ? t('nodeMcp.upload.unavailable')
                  : t('nodeMcp.upload.defaultOnly')}
            </Text>
          )}
        </View>

        {/* 5. Runtime flags (full-width row) */}
        <View testID="node-mcp-field-flags" style={[staticStyles.cell, staticStyles.cellFull]}>
          <Text style={{ color: secondaryText, fontSize: typeScale.small, fontWeight: weight.medium }}>
            {t('nodeMcp.field.flags')}
          </Text>
          {view.flags.state === 'reported' && view.flags.items.length > 0 ? (
            <View style={staticStyles.chipWrap}>
              {view.flags.items.map(flag => (
                <View
                  key={flag.key}
                  testID={`node-mcp-flag-${flag.key}`}
                  style={[
                    staticStyles.valueChip,
                    {
                      backgroundColor: flag.sensitive ? blockedSoft : colors.subtleFill,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Text style={{ color: colors.textSecondary, fontSize: 11, fontFamily: monoFont }}>
                    {flag.key}=
                  </Text>
                  <Text
                    style={{
                      color: flag.sensitive ? warnTextOnSoft : colors.text,
                      fontSize: 11,
                      fontWeight: weight.strong,
                      fontFamily: monoFont,
                    }}
                  >
                    {flag.valueLabel}
                  </Text>
                  {flag.sensitive ? (
                    <Text style={{ color: warnTextOnSoft, fontSize: 10, fontWeight: weight.medium }}>
                      · {t('nodeMcp.flags.sensitive')}
                    </Text>
                  ) : null}
                </View>
              ))}
            </View>
          ) : (
            <Text style={{ color: colors.textMuted, fontSize: typeScale.small, lineHeight: 18 }}>
              {view.flags.state === 'loading'
                ? t('nodeMcp.flags.loading')
                : view.flags.state === 'unavailable'
                  ? t('nodeMcp.flags.unavailable')
                  : t('nodeMcp.flags.empty')}
            </Text>
          )}
        </View>
      </View>

      {/* Footer note */}
      <Text testID="node-mcp-footer-note" style={{ color: colors.textMuted, fontSize: 11, lineHeight: 16 }}>
        {view.configRevision !== null
          ? t('nodeMcp.footerNote', { rev: view.configRevision })
          : t('nodeMcp.footerNoteNoRev')}
      </Text>
    </View>
  );
}

const makeStaticStyles = () => StyleSheet.create({
  card: {
    borderRadius: radius.surface,
    borderWidth: 1,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexWrap: 'wrap',
    minWidth: 0,
    flexShrink: 1,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: radius.pill,
  },
  miniTag: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.mark,
    borderWidth: 1,
  },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.control,
    borderWidth: 1,
  },
  alertBanner: {
    borderRadius: radius.item,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
  },
  alertTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  alertTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  alertActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  dangerActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.control,
    borderWidth: 1,
  },
  sectionBlock: {
    gap: spacing.xs,
  },
  subHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  serverList: {
    gap: spacing.xs,
  },
  serverRow: {
    borderRadius: radius.item,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: 4,
  },
  serverRowMain: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  serverNameWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
    flexShrink: 1,
  },
  serverMetaPills: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 5,
  },
  emptyBox: {
    borderRadius: radius.item,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  divider: {
    height: 1,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: spacing.md,
    columnGap: spacing.lg,
  },
  cell: {
    gap: 5,
    minWidth: 0,
  },
  cellHalf: {
    width: '47%',
    flexGrow: 1,
    minWidth: 220,
  },
  cellFull: {
    width: '100%',
  },
  fieldLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  valueChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.mark,
    borderWidth: 1,
    maxWidth: '100%',
  },
});

let staticStyles = makeStaticStyles();
onThemeChange(() => {
  staticStyles = makeStaticStyles();
});
