/**
 * #4987 — 节点详情页「收件箱待处理」极简卡片组件。
 *
 * 设计与安全边界：
 * - 首屏可先展示 `session.inbox_pending` 轻量计数徽标，挂载/切节点/点开/刷新时拉取 `GET /api/inbox`；
 * - 严格区分三类结果态：
 *   1) `ok`：`pending === 0` 明确显示「0 条待处理消息」；`pending > 0` 支持展开查看每条消息（发送方、时间、任务/知会标签、≤200 字摘要、短 ID），存在知会时附一行 `send_message` vs `send_task` 语义说明；
 *   2) `forbidden`（HTTP 403 / `inbox_identity_mismatch`）：明确提示无权查看，绝不伪装成 0 条、不展示无效重试按钮；
 *   3) `error`：展示可读错误与手动刷新入口；
 * - 切节点立即中止上一在途请求并推进序号门禁，杜绝串台。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import type { HubConfig } from './api';
import { colors, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import { t } from './i18n';
import { useTranslation } from './i18n-react';
import { formatTime } from './time';
import './i18n-node-inbox';
import {
  canRetryInboxResult,
  createNodeInboxRequestGuard,
  fetchNodeInbox,
  hasNoticeMessages,
  nodeInboxScopeKey,
  shortInboxMessageId,
  type NodeInboxMessage,
  type NodeInboxResult,
} from './node-inbox';

function InboxMessageRow({
  item,
  isFirst,
  s,
}: {
  item: NodeInboxMessage;
  isFirst: boolean;
  s: ReturnType<typeof makeStyles>;
}) {
  const when = formatTime(item.at) || item.at;
  const sender = item.from || t('nodeInbox.unknownSender');
  const shortId = shortInboxMessageId(item.id);
  const typeLabel = item.is_task ? t('nodeInbox.type.task') : t('nodeInbox.type.notice');

  return (
    <View
      testID={`node-inbox-row-${item.id || 'item'}`}
      style={[
        s.row,
        !isFirst && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
      ]}
    >
      <View style={s.rowMeta}>
        <Text style={s.sender} numberOfLines={1}>
          {sender}
        </Text>
        <View
          style={[
            s.typePill,
            { backgroundColor: item.is_task ? colors.subtleFill : colors.bg },
            { borderColor: item.is_task ? colors.accent : colors.border },
          ]}
        >
          <Text
            style={[
              s.typePillText,
              { color: item.is_task ? colors.accent : colors.textSecondary },
            ]}
          >
            {typeLabel}
          </Text>
        </View>
        {when ? (
          <Text style={s.metaMuted} numberOfLines={1}>
            {when}
          </Text>
        ) : null}
        {shortId ? (
          <Text style={s.idText} numberOfLines={1} selectable>
            #{shortId}
          </Text>
        ) : null}
      </View>
      <Text style={s.preview} selectable>
        {item.preview || t('nodeInbox.emptyPreview')}
      </Text>
    </View>
  );
}

export default function NodeInboxSection({
  cfg,
  alias,
  initialPending = null,
  defaultExpanded = false,
  testID = 'node-inbox-section',
}: {
  cfg: HubConfig;
  alias: string;
  /** 可选：来自 `/api/status` 的 `session.inbox_pending`，仅用于首屏即时徽标与归零同步触发。 */
  initialPending?: number | null;
  defaultExpanded?: boolean;
  testID?: string;
}) {
  useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(n => n + 1)), []);
  const s = makeStyles();

  const scopeKey = nodeInboxScopeKey(cfg.serverUrl, cfg.token, alias, cfg.networkId);
  const guardRef = useRef(createNodeInboxRequestGuard(alias));
  const abortRef = useRef<AbortController | null>(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [result, setResult] = useState<NodeInboxResult | null>(null);
  const [expanded, setExpanded] = useState(defaultExpanded);

  const loadInbox = useCallback(async (opts?: { manual?: boolean }) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const reqToken = guardRef.current.begin(alias);
    if (opts?.manual) setRefreshing(true);
    else setLoading(prev => prev || !result);

    const res = await fetchNodeInbox(cfg.serverUrl, cfg.token, alias, {
      networkId: cfg.networkId,
      signal: ctrl.signal,
    });
    if (!guardRef.current.isCurrent(reqToken)) return;
    setResult(res);
    setLoading(false);
    setRefreshing(false);
  }, [cfg.serverUrl, cfg.token, cfg.networkId, alias]); // eslint-disable-line react-hooks/exhaustive-deps

  // 切换节点或账号范围时立即清空旧结果并重拉，避免任何串台。
  useEffect(() => {
    abortRef.current?.abort();
    guardRef.current.invalidate(alias);
    setResult(null);
    setLoading(true);
    setRefreshing(false);
    setExpanded(defaultExpanded);
    void loadInbox();
    return () => {
      abortRef.current?.abort();
      guardRef.current.invalidate();
    };
  }, [scopeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // 当 `/api/status` 轮询同步到 `inbox_pending` 变化（如从 >0 归零或新增待处理）时静默刷新。
  const prevPendingHintRef = useRef<number | null>(initialPending);
  useEffect(() => {
    if (prevPendingHintRef.current === initialPending) return;
    prevPendingHintRef.current = initialPending;
    if (result?.kind === 'forbidden' || result?.kind === 'unsupported') return;
    void loadInbox({ manual: true });
  }, [initialPending]); // eslint-disable-line react-hooks/exhaustive-deps

  const isForbidden = result?.kind === 'forbidden';
  const isUnsupported = result?.kind === 'unsupported';
  const isError = result?.kind === 'error';
  const okData = result?.kind === 'ok' ? result.data : null;

  // 权限被拒时绝不借用 initialPending 伪装成 0 条。
  const visiblePending = okData ? okData.pending : (!result && initialPending !== null ? initialPending : null);
  const canExpand = !!okData && okData.pending > 0;
  const showRefresh = !isForbidden && !isUnsupported;

  const summaryText = isForbidden
    ? t('nodeInbox.forbidden')
    : isUnsupported
      ? t('nodeInbox.unsupported')
      : isError
        ? (result.error && result.error !== 'network_error' && result.error !== 'timeout'
            ? t('nodeInbox.loadFailedDetail', { detail: result.error })
            : t('nodeInbox.loadFailed'))
        : visiblePending === null
          ? t('nodeInbox.loading')
          : visiblePending === 0
            ? t('nodeInbox.empty')
            : t('nodeInbox.countBadge', { count: visiblePending });

  return (
    <View testID={testID} style={s.card}>
      <View style={s.headerRow}>
        <Pressable
          testID={`${testID}-toggle`}
          disabled={!canExpand}
          accessibilityRole={canExpand ? 'button' : 'text'}
          accessibilityState={canExpand ? { expanded } : undefined}
          accessibilityLabel={t('nodeInbox.a11yToggle', { summary: summaryText })}
          onPress={canExpand ? () => setExpanded(v => !v) : undefined}
          style={({ pressed }) => [
            s.headerMain,
            canExpand && pressed && { opacity: 0.72 },
          ]}
        >
          <Ionicons
            name={isForbidden ? 'lock-closed-outline' : 'mail-unread-outline'}
            size={16}
            color={isForbidden ? colors.textMuted : visiblePending && visiblePending > 0 ? colors.accent : colors.textSecondary}
          />
          <Text testID={`${testID}-title`} style={s.title} numberOfLines={1}>
            {t('nodeInbox.title')}
          </Text>
          {okData && okData.pending > 0 ? (
            <View testID={`${testID}-badge`} style={s.countPill}>
              <Text style={s.countPillText}>
                {t('nodeInbox.countBadge', { count: okData.pending })}
              </Text>
            </View>
          ) : !result && initialPending !== null && initialPending > 0 ? (
            <View testID={`${testID}-badge`} style={s.countPill}>
              <Text style={s.countPillText}>
                {t('nodeInbox.countBadge', { count: initialPending })}
              </Text>
            </View>
          ) : null}
          {okData?.scope === 'delegated' ? (
            <Text style={s.delegatedTag}>{t('nodeInbox.delegatedTag')}</Text>
          ) : null}
          {canExpand ? (
            <View style={s.expandTrigger}>
              <Text style={s.expandText}>
                {expanded ? t('nodeInbox.collapse') : t('nodeInbox.expand')}
              </Text>
              <Ionicons
                name={expanded ? 'chevron-up' : 'chevron-down'}
                size={14}
                color={colors.accent}
              />
            </View>
          ) : null}
        </Pressable>

        {showRefresh ? (
          <Pressable
            testID={`${testID}-refresh`}
            accessibilityRole="button"
            accessibilityLabel={t('nodeInbox.refresh')}
            disabled={loading || refreshing}
            hitSlop={8}
            onPress={() => void loadInbox({ manual: true })}
            style={({ pressed }) => [s.refreshBtn, pressed && { opacity: 0.65 }]}
          >
            {loading || refreshing ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Ionicons name="refresh-outline" size={16} color={colors.textSecondary} />
            )}
          </Pressable>
        ) : null}
      </View>

      {isForbidden ? (
        <Text testID={`${testID}-forbidden`} style={s.statusText}>
          {t('nodeInbox.forbidden')}
        </Text>
      ) : isUnsupported ? (
        <Text testID={`${testID}-unsupported`} style={s.statusText}>
          {t('nodeInbox.unsupported')}
        </Text>
      ) : isError ? (
        <View style={s.errorRow}>
          <Text testID={`${testID}-error`} style={s.errorText}>
            {summaryText}
          </Text>
          {canRetryInboxResult(result) ? (
            <Pressable
              testID={`${testID}-retry`}
              accessibilityRole="button"
              accessibilityLabel={t('nodeInbox.refresh')}
              onPress={() => void loadInbox({ manual: true })}
              hitSlop={6}
              style={({ pressed }) => [s.retryLink, pressed && { opacity: 0.7 }]}
            >
              <Text style={s.retryLinkText}>{t('nodeInbox.refresh')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : okData && okData.pending === 0 ? (
        <Text testID={`${testID}-empty`} style={s.statusText}>
          {t('nodeInbox.empty')}
        </Text>
      ) : !okData && loading ? (
        <Text testID={`${testID}-loading`} style={s.statusText}>
          {t('nodeInbox.loading')}
        </Text>
      ) : null}

      {okData && okData.pending > 0 && expanded ? (
        <View testID={`${testID}-list`} style={s.listContainer}>
          {okData.messages.map((item, idx) => (
            <InboxMessageRow key={item.id || `${item.at}-${idx}`} item={item} isFirst={idx === 0} s={s} />
          ))}
          {okData.pending > okData.returned ? (
            <Text testID={`${testID}-truncated`} style={s.footnote}>
              {t('nodeInbox.truncated', { returned: okData.returned, pending: okData.pending })}
            </Text>
          ) : null}
          {hasNoticeMessages(okData.messages) ? (
            <Text testID={`${testID}-notice-hint`} style={s.noticeHint}>
              {t('nodeInbox.noticeHint')}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  headerMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  title: {
    color: colors.text,
    fontSize: typeScale.body,
    fontWeight: weight.strong,
  },
  countPill: {
    backgroundColor: colors.subtleFill,
    borderRadius: radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  countPillText: {
    color: colors.accent,
    fontSize: typeScale.caption,
    fontWeight: weight.strong,
    fontVariant: ['tabular-nums'],
  },
  delegatedTag: {
    color: colors.textMuted,
    fontSize: typeScale.caption,
  },
  expandTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    marginLeft: spacing.xs,
  },
  expandText: {
    color: colors.accent,
    fontSize: typeScale.small,
    fontWeight: weight.medium,
  },
  refreshBtn: {
    minWidth: 28,
    minHeight: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusText: {
    color: colors.textMuted,
    fontSize: typeScale.small,
    lineHeight: 19,
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  errorText: {
    flex: 1,
    color: colors.failed,
    fontSize: typeScale.small,
    lineHeight: 19,
  },
  retryLink: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  retryLinkText: {
    color: colors.accent,
    fontSize: typeScale.small,
    fontWeight: weight.strong,
  },
  listContainer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    paddingTop: spacing.xs,
    gap: spacing.xs,
  },
  row: {
    paddingVertical: spacing.sm,
    gap: 4,
  },
  rowMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  sender: {
    color: colors.text,
    fontSize: typeScale.small,
    fontWeight: weight.strong,
    maxWidth: 180,
  },
  typePill: {
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  typePillText: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: weight.medium,
  },
  metaMuted: {
    color: colors.textMuted,
    fontSize: typeScale.caption,
  },
  idText: {
    color: colors.textMuted,
    fontSize: typeScale.caption,
    fontVariant: ['tabular-nums'],
  },
  preview: {
    color: colors.textSecondary,
    fontSize: typeScale.body,
    lineHeight: 20,
  },
  footnote: {
    color: colors.textMuted,
    fontSize: typeScale.caption,
    paddingTop: 2,
  },
  noticeHint: {
    color: colors.textMuted,
    fontSize: typeScale.caption,
    lineHeight: 17,
    paddingTop: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
});
