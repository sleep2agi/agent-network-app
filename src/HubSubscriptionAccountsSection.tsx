// #6353 (parent #6351 PR 2) — Unified Hub subscription accounts & quotas overview section.
//
// Mounted inside HubProviderManagementScreen ("Hub -> 模型服务商") below/alongside API Key shared configs.
// Strict theme-token styling (ZERO hardcoded hex literals), responsive desktop & mobile layout,
// graceful silent hide when connected to an older Hub returning 404.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import RuntimeLogo from './RuntimeLogo';
import DialogFrame from './DialogFrame';
import type { HubConfig } from './api';
import type { AuthMe } from './user-admin';
import type { RuntimeBrand } from './runtime-brand';
import { providerWriteTransportAllowed } from './daemon-provider-management-api';
import {
  SUBSCRIPTION_PROVIDERS,
  canDeleteSubscriptionAccount,
  filterSubscriptionAccounts,
  formatSubscriptionResetCountdown,
  formatSubscriptionUsd,
  removeSubscriptionAccountFromResponse,
  resolveSubscriptionAgyGroups,
  resolveSubscriptionQuotaBars,
  subscriptionAccountTone,
  type HubSubscriptionAccountItem,
  type HubSubscriptionAccountsResponse,
  type SubscriptionProvider,
  type SubscriptionProviderFilter,
} from './hub-subscription-accounts';
import {
  deleteHubSubscriptionAccount,
  readHubSubscriptionAccounts,
  type HubSubscriptionAccountsOutcome,
} from './hub-subscription-accounts-api';
import { buttonStyle, buttonTextStyle, shadowOnly } from './elevation';
import { useTranslation } from './i18n-react';
import './i18n-hub-provider-management';
import { colors, mixHex, onThemeChange, radius, spacing, themeMode, type as typeScale } from './theme';

const PROVIDER_BRAND: Record<SubscriptionProvider, RuntimeBrand> = {
  openai: 'codex',
  grok: 'grok',
  antigravity: 'antigravity',
};

const FILTER_OPTIONS: readonly SubscriptionProviderFilter[] = ['all', ...SUBSCRIPTION_PROVIDERS];

function providerNameKey(provider: SubscriptionProvider): string {
  return `hubSub.provider.${provider}`;
}

export default function HubSubscriptionAccountsSection({
  cfg,
  authMe,
  wide,
  refreshNonce = 0,
}: {
  cfg: HubConfig;
  authMe: AuthMe | null;
  wide: boolean;
  refreshNonce?: number;
}) {
  const { t, language } = useTranslation();
  const lang: 'zh' | 'en' = language === 'en' ? 'en' : 'zh';
  const [themeTick, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const palette = useMemo(() => {
    void themeTick;
    const isLight = themeMode() === 'light';
    return {
      okText: isLight ? mixHex(colors.running, colors.text, 0.16) : colors.running,
      okFill: colors.running,
      okSurface: mixHex(colors.card, colors.running, isLight ? 0.09 : 0.16),
      warnText: isLight ? mixHex(colors.blocked, colors.text, 0.34) : colors.blocked,
      warnFill: colors.blocked,
      warnSurface: mixHex(colors.card, colors.blocked, isLight ? 0.1 : 0.18),
      errorText: mixHex(colors.failed, colors.text, isLight ? 0.18 : 0.08),
      errorFill: colors.failed,
      errorSurface: mixHex(colors.card, colors.failed, isLight ? 0.08 : 0.16),
      mutedSurface: colors.subtleFill,
      cardSubtle: colors.inputBg,
      trackBg: colors.subtleFill,
      activeChipBg: colors.tonalBg,
      activeChipBorder: mixHex(colors.accent, colors.border, 0.45),
      dangerBorder: mixHex(colors.failed, colors.border, 0.45),
      brandTint: colors.text,
      agyTint: colors.accent,
    };
  }, [themeTick]);

  const [filter, setFilter] = useState<SubscriptionProviderFilter>('all');
  const [loading, setLoading] = useState(true);
  const [outcome, setOutcome] = useState<HubSubscriptionAccountsOutcome | null>(null);
  const [expandedNodes, setExpandedNodes] = useState<Record<string, boolean>>({});
  const [pendingDelete, setPendingDelete] = useState<HubSubscriptionAccountItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const readCtrlRef = useRef<AbortController | null>(null);
  const deleteCtrlRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  const fetchAccounts = useCallback(async () => {
    readCtrlRef.current?.abort();
    const ctrl = new AbortController();
    readCtrlRef.current = ctrl;
    setLoading(true);
    const res = await readHubSubscriptionAccounts(cfg, { signal: ctrl.signal });
    if (ctrl.signal.aborted || !mountedRef.current) return;
    setOutcome(res);
    setLoading(false);
  }, [cfg]);

  useEffect(() => {
    mountedRef.current = true;
    void fetchAccounts();
    return () => {
      mountedRef.current = false;
      readCtrlRef.current?.abort();
      deleteCtrlRef.current?.abort();
    };
  }, [fetchAccounts, refreshNonce]);

  const canDelete = useMemo(
    () => canDeleteSubscriptionAccount(authMe, cfg.networkId) && providerWriteTransportAllowed(cfg.serverUrl),
    [authMe, cfg.networkId, cfg.serverUrl],
  );

  const data: HubSubscriptionAccountsResponse | null = outcome?.kind === 'ok' ? outcome.data : null;
  const filteredAccounts = useMemo(
    () => (data ? filterSubscriptionAccounts(data.accounts, filter) : []),
    [data, filter],
  );

  // Legacy Hub 404 / 405 / 501: silently hide without disturbing existing API Key shared config.
  if (outcome?.kind === 'unsupported') {
    return null;
  }

  const toggleNodesExpanded = (accountId: string) => {
    setExpandedNodes(prev => ({ ...prev, [accountId]: !prev[accountId] }));
  };

  const openDeleteConfirm = (account: HubSubscriptionAccountItem) => {
    setDeleteError(null);
    setPendingDelete(account);
  };

  const closeDeleteConfirm = () => {
    if (deleting) return;
    setPendingDelete(null);
    setDeleteError(null);
  };

  const confirmDelete = async () => {
    if (!pendingDelete || deleting) return;
    deleteCtrlRef.current?.abort();
    const ctrl = new AbortController();
    deleteCtrlRef.current = ctrl;
    setDeleting(true);
    setDeleteError(null);
    const targetId = pendingDelete.id;
    const res = await deleteHubSubscriptionAccount(cfg, targetId, { signal: ctrl.signal });
    if (ctrl.signal.aborted || !mountedRef.current) return;
    setDeleting(false);
    if (res.kind === 'ok' || res.kind === 'not_found') {
      setOutcome(prev => (
        prev?.kind === 'ok'
          ? { kind: 'ok', data: removeSubscriptionAccountFromResponse(prev.data, targetId) }
          : prev
      ));
      setPendingDelete(null);
      return;
    }
    if (res.kind === 'forbidden') {
      setDeleteError(t('hubSub.deleteForbidden'));
      return;
    }
    setDeleteError(t('hubSub.deleteError'));
  };

  const surfaceCardStyle = {
    backgroundColor: colors.card,
    borderRadius: radius.surface,
    padding: spacing.lg,
    gap: spacing.md,
    borderWidth: themeMode() === 'dark' ? 1 : 0.5,
    borderColor: colors.border,
    ...shadowOnly('raised'),
  };

  const countForFilter = (f: SubscriptionProviderFilter): number => {
    if (!data) return 0;
    return f === 'all' ? data.summary.total_accounts : data.summary.by_provider[f];
  };

  const accountDisplayLabel = (acc: HubSubscriptionAccountItem): string => (
    acc.account_label || (acc.is_anonymous_fallback ? t('hubSub.anonymousFallback') : acc.account_key)
  );

  const toneBadgeColors = (tone: ReturnType<typeof subscriptionAccountTone>) => {
    if (tone === 'exhausted' || tone === 'error') {
      return { bg: palette.errorSurface, text: palette.errorText };
    }
    if (tone === 'low') {
      return { bg: palette.warnSurface, text: palette.warnText };
    }
    if (tone === 'ok') {
      return { bg: palette.okSurface, text: palette.okText };
    }
    return { bg: palette.mutedSurface, text: colors.textSecondary };
  };

  const barFillColor = (barTone: 'ok' | 'low' | 'exhausted') => {
    if (barTone === 'exhausted') return palette.errorFill;
    if (barTone === 'low') return palette.warnFill;
    return palette.okFill;
  };

  const barTextColor = (barTone: 'ok' | 'low' | 'exhausted') => {
    if (barTone === 'exhausted') return palette.errorText;
    if (barTone === 'low') return palette.warnText;
    return colors.text;
  };

  const renderAccountCard = (acc: HubSubscriptionAccountItem) => {
    const tone = subscriptionAccountTone(acc);
    const badge = toneBadgeColors(tone);
    const bars = resolveSubscriptionQuotaBars(acc);
    const agyGroups = resolveSubscriptionAgyGroups(acc);
    const expanded = Boolean(expandedNodes[acc.id]);
    const labelText = accountDisplayLabel(acc);
    const remUsd = formatSubscriptionUsd(acc.quota.remaining_usd);
    const limUsd = formatSubscriptionUsd(acc.quota.limit_usd);
    const logoColor = acc.provider === 'antigravity' ? palette.agyTint : palette.brandTint;

    return (
      <View
        key={acc.id}
        testID={`hub-sub-account-card-${acc.id}`}
        style={{
          flexBasis: wide ? '48.8%' : '100%',
          flexGrow: 1,
          minWidth: wide ? 320 : 0,
          backgroundColor: palette.cardSubtle,
          borderRadius: radius.control,
          padding: spacing.md,
          gap: spacing.sm,
          borderWidth: 1,
          borderColor: tone === 'exhausted'
            ? palette.dangerBorder
            : tone === 'low'
              ? mixHex(colors.blocked, colors.border, 0.45)
              : colors.border,
        }}
      >
        {/* Top row: provider mark + masked account label + plan + status pill */}
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1, minWidth: 0 }}>
            <View
              style={{
                width: 30,
                height: 30,
                borderRadius: radius.item,
                backgroundColor: colors.card,
                borderWidth: 0.5,
                borderColor: colors.border,
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <RuntimeLogo brand={PROVIDER_BRAND[acc.provider]} size={16} color={logoColor} />
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                <Text style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>
                  {t(providerNameKey(acc.provider))}
                </Text>
                {acc.plan_type ? (
                  <View
                    style={{
                      paddingHorizontal: 6,
                      paddingVertical: 1,
                      borderRadius: radius.pill,
                      backgroundColor: colors.tonalBg,
                    }}
                  >
                    <Text style={{ color: colors.accent, fontSize: 11, fontWeight: '600' }}>
                      {acc.plan_type}
                    </Text>
                  </View>
                ) : null}
                {acc.is_anonymous_fallback ? (
                  <View
                    style={{
                      paddingHorizontal: 6,
                      paddingVertical: 1,
                      borderRadius: radius.pill,
                      backgroundColor: palette.mutedSurface,
                    }}
                  >
                    <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
                      {t('hubSub.anonymousBadge')}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text
                style={{ color: colors.textSecondary, fontSize: 12 }}
                numberOfLines={1}
                ellipsizeMode="middle"
              >
                {labelText}
              </Text>
            </View>
          </View>

          <View
            testID={`hub-sub-status-${acc.id}`}
            style={{
              paddingHorizontal: 8,
              paddingVertical: 3,
              borderRadius: radius.pill,
              backgroundColor: badge.bg,
              flexShrink: 0,
            }}
          >
            <Text style={{ color: badge.text, fontSize: 11, fontWeight: '600' }}>
              {t(`hubSub.status.${tone}`)}
            </Text>
          </View>
        </View>

        {/* Quota progress bars (5h / weekly / monthly / cycle) */}
        {bars.length > 0 ? (
          <View style={{ gap: 8, paddingTop: 2 }}>
            {bars.map(bar => {
              const countdown = formatSubscriptionResetCountdown(bar.resetAt, nowMs, lang);
              return (
                <View key={bar.id} style={{ gap: 4 }} testID={`hub-sub-bar-${acc.id}-${bar.id}`}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs }}>
                    <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                      {t(bar.labelKey)}
                    </Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
                      {countdown ? (
                        <Text style={{ color: colors.textMuted, fontSize: 11 }} numberOfLines={1}>
                          {countdown}
                        </Text>
                      ) : null}
                      <Text
                        style={{
                          color: barTextColor(bar.tone),
                          fontSize: 12,
                          fontWeight: '600',
                          fontVariant: ['tabular-nums'],
                        }}
                      >
                        {t('hubSub.remainingPct', { pct: bar.remainingPct })}
                      </Text>
                    </View>
                  </View>
                  <View
                    style={{
                      height: 6,
                      borderRadius: radius.pill,
                      backgroundColor: palette.trackBg,
                      overflow: 'hidden',
                    }}
                  >
                    <View
                      style={{
                        width: `${bar.remainingPct}%`,
                        height: '100%',
                        borderRadius: radius.pill,
                        backgroundColor: barFillColor(bar.tone),
                      }}
                    />
                  </View>
                </View>
              );
            })}
          </View>
        ) : (
          <Text style={{ color: colors.textMuted, fontSize: 12 }}>
            {acc.quota.balance_exhausted ? t('hubSub.grok.exhaustedHint') : t('hubSub.noQuotaSnapshot')}
          </Text>
        )}

        {/* Grok billing cycle & USD balance details */}
        {acc.provider === 'grok' && (acc.quota.billing_cycle || remUsd !== null || acc.quota.balance_exhausted) ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            {acc.quota.billing_cycle ? (
              <View style={{ paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: colors.card }}>
                <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
                  {acc.quota.billing_cycle === 'weekly' ? t('hubSub.grok.cycleWeekly') : t('hubSub.grok.cycleMonthly')}
                </Text>
              </View>
            ) : null}
            {remUsd !== null ? (
              <View style={{ paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: colors.card }}>
                <Text style={{ color: colors.text, fontSize: 11, fontVariant: ['tabular-nums'] }}>
                  {limUsd !== null
                    ? t('hubSub.grok.balanceWithLimit', { remaining: remUsd, limit: limUsd })
                    : t('hubSub.grok.balanceOnly', { remaining: remUsd })}
                </Text>
              </View>
            ) : null}
            {acc.quota.balance_exhausted ? (
              <Text style={{ color: palette.errorText, fontSize: 11, fontWeight: '600' }}>
                {t('hubSub.grok.exhaustedHint')}
              </Text>
            ) : null}
          </View>
        ) : null}

        {/* OpenAI optional credits / rate-limit details */}
        {acc.provider === 'openai' && (acc.quota.credits || acc.quota.rate_limit_reached_type) ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            {acc.quota.credits?.unlimited ? (
              <View style={{ paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: colors.card }}>
                <Text style={{ color: colors.textSecondary, fontSize: 11 }}>{t('hubSub.openai.creditsUnlimited')}</Text>
              </View>
            ) : acc.quota.credits?.balance ? (
              <View style={{ paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: colors.card }}>
                <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
                  {t('hubSub.openai.creditsBalance', { balance: acc.quota.credits.balance })}
                </Text>
              </View>
            ) : null}
            {acc.quota.rate_limit_reached_type ? (
              <Text style={{ color: palette.warnText, fontSize: 11 }}>
                {t('hubSub.openai.rateLimit', { kind: acc.quota.rate_limit_reached_type })}
              </Text>
            ) : null}
          </View>
        ) : null}

        {/* Antigravity model groups detail */}
        {agyGroups.length > 0 ? (
          <View
            testID={`hub-sub-agy-groups-${acc.id}`}
            style={{
              gap: 4,
              paddingTop: 4,
              borderTopWidth: 0.5,
              borderTopColor: colors.border,
            }}
          >
            <Text style={{ color: colors.textMuted, fontSize: 11, fontWeight: '600' }}>
              {t('hubSub.agy.groupsTitle')}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {agyGroups.map(group => {
                const isLow = group.lowestPct !== null && group.lowestPct <= 20;
                return (
                  <View
                    key={group.name}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 5,
                      paddingHorizontal: 7,
                      paddingVertical: 3,
                      borderRadius: radius.item,
                      backgroundColor: group.active ? colors.tonalBg : colors.card,
                      borderWidth: 0.5,
                      borderColor: group.active ? palette.activeChipBorder : colors.border,
                    }}
                  >
                    <Text
                      style={{
                        color: group.active ? colors.accent : colors.text,
                        fontSize: 11,
                        fontWeight: group.active ? '600' : '500',
                      }}
                    >
                      {group.name}
                    </Text>
                    {group.active ? (
                      <Text style={{ color: colors.accent, fontSize: 10 }}>
                        · {t('hubSub.agy.activeGroup')}
                      </Text>
                    ) : null}
                    {group.weeklyPct !== null ? (
                      <Text
                        style={{
                          color: isLow ? palette.warnText : colors.textSecondary,
                          fontSize: 11,
                          fontVariant: ['tabular-nums'],
                        }}
                      >
                        {t('hubSub.agy.weeklyShort', { pct: group.weeklyPct })}
                      </Text>
                    ) : null}
                    {group.fiveHourPct !== null ? (
                      <Text
                        style={{
                          color: isLow ? palette.warnText : colors.textSecondary,
                          fontSize: 11,
                          fontVariant: ['tabular-nums'],
                        }}
                      >
                        {t('hubSub.agy.fiveHourShort', { pct: group.fiveHourPct })}
                      </Text>
                    ) : null}
                  </View>
                );
              })}
            </View>
          </View>
        ) : null}

        {/* Footer: expandable bound nodes pill + owner/admin remove button */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.sm,
            paddingTop: 4,
            borderTopWidth: 0.5,
            borderTopColor: colors.border,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            testID={`hub-sub-nodes-toggle-${acc.id}`}
            onPress={() => toggleNodesExpanded(acc.id)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
              paddingVertical: 4,
              paddingHorizontal: 6,
              marginLeft: -6,
              borderRadius: radius.item,
              opacity: pressed ? 0.72 : 1,
            })}
          >
            <Ionicons
              name={expanded ? 'chevron-down' : 'chevron-forward'}
              size={14}
              color={colors.textSecondary}
            />
            <View
              style={{
                width: 7,
                height: 7,
                borderRadius: radius.pill,
                backgroundColor: acc.online_node_count > 0 ? palette.okFill : colors.textMuted,
              }}
            />
            <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
              {t('hubSub.nodesSummary', { online: acc.online_node_count, total: acc.total_node_count })}
            </Text>
          </Pressable>

          {canDelete ? (
            <Pressable
              accessibilityRole="button"
              testID={`hub-sub-delete-btn-${acc.id}`}
              onPress={() => openDeleteConfirm(acc)}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: radius.item,
                backgroundColor: pressed ? palette.errorSurface : 'transparent',
              })}
            >
              <Ionicons name="trash-outline" size={13} color={palette.errorText} />
              <Text style={{ color: palette.errorText, fontSize: 12, fontWeight: '500' }}>
                {t('hubSub.deleteAction')}
              </Text>
            </Pressable>
          ) : null}
        </View>

        {/* Expanded mounted nodes list */}
        {expanded ? (
          <View
            testID={`hub-sub-nodes-list-${acc.id}`}
            style={{
              gap: 6,
              padding: spacing.sm,
              borderRadius: radius.item,
              backgroundColor: colors.card,
              borderWidth: 0.5,
              borderColor: colors.border,
            }}
          >
            {acc.nodes.length === 0 ? (
              <Text style={{ color: colors.textMuted, fontSize: 12 }}>{t('hubSub.nodesEmpty')}</Text>
            ) : (
              acc.nodes.map(node => (
                <View
                  key={node.node_id}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: spacing.sm,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
                    <View
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: radius.pill,
                        backgroundColor: node.online ? palette.okFill : colors.textMuted,
                        flexShrink: 0,
                      }}
                    />
                    <Text style={{ color: colors.text, fontSize: 12, fontWeight: '500', flexShrink: 1 }} numberOfLines={1}>
                      {node.alias}
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    <Text style={{ color: node.online ? palette.okText : colors.textMuted, fontSize: 11 }}>
                      {node.online ? t('hubSub.nodeOnline') : t('hubSub.nodeOffline')}
                    </Text>
                    <Text style={{ color: colors.textMuted, fontSize: 11 }}>·</Text>
                    <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
                      {t(`hubSub.loginState.${node.login_state}`)}
                    </Text>
                  </View>
                </View>
              ))
            )}
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <View style={surfaceCardStyle} testID="hub-subscription-accounts-section">
      {/* Header + summary counts + refresh */}
      <View style={{ flexDirection: wide ? 'row' : 'column', alignItems: wide ? 'flex-start' : 'stretch', justifyContent: 'space-between', gap: spacing.sm }}>
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm }}>
            <Text style={{ color: colors.text, fontSize: typeScale.heading, fontWeight: '600' }}>
              {t('hubSub.title')}
            </Text>
            {data ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                <View style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: palette.mutedSurface }}>
                  <Text testID="hub-sub-summary-total" style={{ color: colors.textSecondary, fontSize: 11, fontWeight: '600' }}>
                    {t('hubSub.summary.total', { count: data.summary.total_accounts })}
                  </Text>
                </View>
                {data.summary.low_quota_count > 0 ? (
                  <View style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: palette.warnSurface }}>
                    <Text testID="hub-sub-summary-low" style={{ color: palette.warnText, fontSize: 11, fontWeight: '600' }}>
                      {t('hubSub.summary.lowQuota', { count: data.summary.low_quota_count })}
                    </Text>
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
          <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>
            {t('hubSub.subtitle')}
          </Text>
        </View>

        <Pressable
          accessibilityRole="button"
          testID="hub-sub-refresh-btn"
          disabled={loading}
          onPress={() => void fetchAccounts()}
          style={({ pressed }) => [
            buttonStyle('secondary'),
            {
              alignSelf: wide ? 'flex-start' : 'flex-end',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              paddingHorizontal: 12,
              paddingVertical: 7,
              opacity: loading ? 0.6 : pressed ? 0.85 : 1,
            },
          ]}
        >
          <Ionicons name="refresh-outline" size={14} color={colors.accent} />
          <Text style={[buttonTextStyle('secondary'), { fontSize: 12 }]}>{t('hubSub.refresh')}</Text>
        </Pressable>
      </View>

      {/* Provider filter pills */}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} testID="hub-sub-filter-bar">
        {FILTER_OPTIONS.map(option => {
          const active = filter === option;
          const label = option === 'all' ? t('hubSub.filter.all') : t(providerNameKey(option));
          const count = countForFilter(option);
          return (
            <Pressable
              key={option}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              testID={`hub-sub-filter-${option}`}
              onPress={() => setFilter(option)}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: radius.pill,
                backgroundColor: active ? palette.activeChipBg : palette.cardSubtle,
                borderWidth: 1,
                borderColor: active ? palette.activeChipBorder : colors.border,
                opacity: pressed ? 0.82 : 1,
                ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null),
              })}
            >
              {option !== 'all' ? (
                <RuntimeLogo
                  brand={PROVIDER_BRAND[option]}
                  size={13}
                  color={active ? colors.accent : option === 'antigravity' ? palette.agyTint : palette.brandTint}
                />
              ) : null}
              <Text style={{ color: active ? colors.accent : colors.text, fontSize: 12, fontWeight: active ? '600' : '500' }}>
                {label}
              </Text>
              {data ? (
                <Text style={{ color: active ? colors.accent : colors.textMuted, fontSize: 11, fontVariant: ['tabular-nums'] }}>
                  {count}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
      </View>

      {/* Content states */}
      {loading && !data ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.md }}>
          <ActivityIndicator size="small" color={colors.accent} />
          <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{t('hubSub.loading')}</Text>
        </View>
      ) : outcome?.kind === 'forbidden' ? (
        <Text testID="hub-sub-forbidden" style={{ color: colors.textSecondary, fontSize: 12 }}>
          {t('hubSub.forbidden')}
        </Text>
      ) : outcome?.kind === 'error' ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, padding: spacing.sm, borderRadius: radius.item, backgroundColor: palette.cardSubtle }}>
          <Text testID="hub-sub-error" style={{ color: colors.textSecondary, fontSize: 12, flex: 1 }}>
            {t('hubSub.error')}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void fetchAccounts()}
            style={({ pressed }) => [buttonStyle('secondary'), { paddingHorizontal: 10, paddingVertical: 5, opacity: pressed ? 0.8 : 1 }]}
          >
            <Text style={[buttonTextStyle('secondary'), { fontSize: 12 }]}>{t('hubSub.retry')}</Text>
          </Pressable>
        </View>
      ) : filteredAccounts.length === 0 ? (
        <View style={{ padding: spacing.md, borderRadius: radius.control, backgroundColor: palette.cardSubtle }}>
          <Text testID="hub-sub-empty" style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 18 }}>
            {data && data.accounts.length > 0 ? t('hubSub.emptyFiltered') : t('hubSub.empty')}
          </Text>
        </View>
      ) : (
        <View style={{ flexDirection: wide ? 'row' : 'column', flexWrap: wide ? 'wrap' : 'nowrap', gap: spacing.md }}>
          {filteredAccounts.map(renderAccountCard)}
        </View>
      )}

      {/* Owner/admin secondary confirmation dialog before DELETE */}
      {pendingDelete ? (
        <DialogFrame
          testID="hub-sub-delete-dialog"
          title={t('hubSub.deleteModalTitle')}
          closeLabel={t('hubSub.deleteModalClose')}
          onClose={closeDeleteConfirm}
          compact
          trapFocus
          footer={
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm }}>
              <Pressable
                accessibilityRole="button"
                testID="hub-sub-delete-cancel"
                disabled={deleting}
                onPress={closeDeleteConfirm}
                style={({ pressed }) => [
                  buttonStyle('secondary'),
                  { paddingHorizontal: 14, paddingVertical: 8, opacity: deleting ? 0.5 : pressed ? 0.8 : 1 },
                ]}
              >
                <Text style={buttonTextStyle('secondary')}>{t('hubSub.deleteCancel')}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                testID="hub-sub-delete-confirm"
                disabled={deleting}
                onPress={() => void confirmDelete()}
                style={({ pressed }) => ({
                  paddingHorizontal: 14,
                  paddingVertical: 8,
                  borderRadius: radius.control,
                  backgroundColor: mixHex(palette.errorFill, colors.bg, themeMode() === 'dark' ? 0.14 : 0),
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: deleting ? 0.6 : pressed ? 0.85 : 1,
                })}
              >
                <Text style={{ color: colors.onSolid, fontSize: 13, fontWeight: '600' }}>
                  {deleting ? t('hubSub.deleting') : t('hubSub.deleteConfirm')}
                </Text>
              </Pressable>
            </View>
          }
        >
          <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 20 }}>
            {t('hubSub.deleteModalBody', {
              provider: t(providerNameKey(pendingDelete.provider)),
              account: accountDisplayLabel(pendingDelete),
            })}
          </Text>
          {deleteError ? (
            <Text testID="hub-sub-delete-error" style={{ color: palette.errorText, fontSize: 12, lineHeight: 17 }}>
              {deleteError}
            </Text>
          ) : null}
        </DialogFrame>
      ) : null}
    </View>
  );
}
