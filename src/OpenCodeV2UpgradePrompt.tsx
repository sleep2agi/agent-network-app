// #6180 — Shared Apple-minimalist OpenCode V2 node upgrade prompt content,
// primary re-check button, Hub list compact summary, and network/node-scoped re-check controller.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from './ui-text';
import { fetchNodeStatus, type HubConfig } from './api';
import { useTranslation } from './i18n-react';
import './i18n-hub-provider-management';
import { checkOpenCodeV2NodeVersion, type OpenCodeV2VersionGateResult } from './opencode-v2-version-gate';
import {
  evaluateVersionRecheckResult,
  extractFreshScopedNodeVersion,
  resolveVersionRecheckStatusView,
  shouldStackVersionComparison,
  versionRecheckScopeKey,
  type ScopedStatusSessionRow,
  type VersionRecheckFeedbackKind,
  type VersionRecheckOutcome,
} from './opencode-v2-version-recheck';
import { colors, onThemeChange, radius, spacing, weight } from './theme';
import { uiScale } from './ui-scale';

const MONO_FONT = Platform.OS === 'ios' ? 'Menlo' : Platform.OS === 'web' ? 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace' : 'monospace';

export interface OpenCodeV2VersionNodeRef {
  node_id: string;
  alias: string;
  version?: string | null;
}

export interface OpenCodeV2VersionGateController {
  resolvedVersion: string | null;
  versionGate: OpenCodeV2VersionGateResult;
  rechecking: boolean;
  feedback: VersionRecheckFeedbackKind | null;
  feedbackSeq: number;
  recheckVersion: () => Promise<VersionRecheckOutcome | null>;
  applyInitialStatusSessions: (sessions: readonly ScopedStatusSessionRow[] | null | undefined) => string | null;
}

/**
 * Shared single-flight, non-cached, `(networkId, node_id)`-scoped version gate controller.
 * Rejects late responses from another node, network, or superseded re-check attempt.
 */
export function useOpenCodeV2VersionGate(
  cfg: HubConfig,
  node: OpenCodeV2VersionNodeRef | null,
  onUpgraded?: () => void,
): OpenCodeV2VersionGateController {
  const nodeId = node?.node_id ?? '';
  const nodeAlias = node?.alias?.trim() || undefined;
  const propVersion = node?.version ?? null;
  const scopeKey = node ? versionRecheckScopeKey(cfg, node.node_id) : '';

  const [resolvedVersion, setResolvedVersion] = useState<string | null>(() => propVersion);
  const [rechecking, setRechecking] = useState(false);
  const [feedback, setFeedback] = useState<VersionRecheckFeedbackKind | null>(null);
  const [feedbackSeq, setFeedbackSeq] = useState(0);

  const mountedRef = useRef(true);
  const scopeRef = useRef(scopeKey);
  const lockRef = useRef(false);
  const seqRef = useRef(0);
  const onUpgradedRef = useRef(onUpgraded);
  onUpgradedRef.current = onUpgraded;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      seqRef.current += 1;
      lockRef.current = false;
    };
  }, []);

  useEffect(() => {
    scopeRef.current = scopeKey;
    seqRef.current += 1;
    lockRef.current = false;
    setResolvedVersion(propVersion);
    setRechecking(false);
    setFeedback(null);
    setFeedbackSeq(0);
  }, [scopeKey, propVersion]);

  const versionGate = useMemo(
    () => checkOpenCodeV2NodeVersion(resolvedVersion),
    [resolvedVersion],
  );

  const applyInitialStatusSessions = useCallback(
    (sessions: readonly ScopedStatusSessionRow[] | null | undefined): string | null => {
      if (!nodeId) return null;
      const fresh = extractFreshScopedNodeVersion(sessions, nodeId, cfg.networkId);
      const next = fresh ?? (propVersion?.trim() || null);
      if (mountedRef.current && scopeRef.current === scopeKey) {
        setResolvedVersion(next);
      }
      return next;
    },
    [nodeId, cfg.networkId, propVersion, scopeKey],
  );

  const recheckVersion = useCallback(async (): Promise<VersionRecheckOutcome | null> => {
    if (!nodeId || lockRef.current) return null;
    lockRef.current = true;
    const mySeq = ++seqRef.current;
    const myScope = scopeKey;
    setRechecking(true);
    setFeedback(null);
    try {
      // #6180 (#88342): must use full (non-light) single-node `/api/status?network_id=...&alias=...`
      // (~1.8 KB on Hub 0.9.6). `?light=1` omits both `node_id` and `version`, and `/api/nodes` has no `version` column.
      const statusRes = await Promise.resolve()
        .then(() => fetchNodeStatus(cfg, nodeAlias))
        .catch(() => null);
      if (!mountedRef.current || scopeRef.current !== myScope || seqRef.current !== mySeq) {
        return null;
      }
      const sessions = (statusRes?.sessions ?? null) as readonly ScopedStatusSessionRow[] | null;
      const outcome = evaluateVersionRecheckResult(sessions, nodeId, cfg.networkId);
      if (outcome.kind === 'still_outdated') {
        setResolvedVersion(outcome.version);
        setFeedback('still_outdated');
        setFeedbackSeq(n => n + 1);
      } else if (outcome.kind === 'failed') {
        setFeedback('failed');
        setFeedbackSeq(n => n + 1);
      } else {
        setResolvedVersion(outcome.version);
        setFeedback(null);
        setFeedbackSeq(n => n + 1);
        onUpgradedRef.current?.();
      }
      return outcome;
    } finally {
      if (scopeRef.current === myScope && seqRef.current === mySeq) {
        lockRef.current = false;
        if (mountedRef.current) setRechecking(false);
      }
    }
  }, [cfg.serverUrl, cfg.token, cfg.networkId, nodeId, nodeAlias, scopeKey]);

  return {
    resolvedVersion,
    versionGate,
    rechecking,
    feedback,
    feedbackSeq,
    recheckVersion,
    applyInitialStatusSessions,
  };
}

function VersionComparisonBox({
  displayVersion,
  requiredVersion,
  surface = 'subtle',
  testID,
}: {
  displayVersion: string;
  requiredVersion: string;
  surface?: 'subtle' | 'card';
  testID?: string;
}) {
  const { t } = useTranslation();
  const { width: winWidth } = useWindowDimensions();
  const [boxWidth, setBoxWidth] = useState(0);
  const fontScale = uiScale().fontMultiplier;
  // Frame-0 fallback inner width estimate so narrow 320px / large-font never flashes overflow.
  const fallbackInner = Math.max(180, Math.min(winWidth - 64, 358) - 56);
  const innerWidth = boxWidth > 0 ? Math.max(0, boxWidth - spacing.md * 2) : fallbackInner;
  const stacked = shouldStackVersionComparison(innerWidth, displayVersion, requiredVersion, fontScale);
  const requiredLabel = `≥ ${requiredVersion}`;

  return (
    <View
      testID={testID}
      onLayout={e => {
        const w = Math.round(e.nativeEvent.layout.width);
        if (w > 0 && w !== boxWidth) setBoxWidth(w);
      }}
      style={[styles.versionBox, surface === 'card' && styles.versionBoxCard]}
    >
      {stacked ? (
        <View style={styles.versionStacked} testID={testID ? `${testID}-stacked` : undefined}>
          <View style={styles.versionKvRow}>
            <Text style={styles.versionColLabel} testID={testID ? `${testID}-current-label` : undefined}>
              {t('hubProvider.opencodeV2VersionCurrentLabel')}
            </Text>
            <Text
              style={[styles.versionMono, Platform.OS === 'web' && ({ overflowWrap: 'anywhere' } as object)]}
              selectable
              testID={testID ? `${testID}-current` : undefined}
            >
              {displayVersion}
            </Text>
          </View>
          <View style={styles.versionKvRow}>
            <Text style={styles.versionColLabel} testID={testID ? `${testID}-required-label` : undefined}>
              {t('hubProvider.opencodeV2VersionRequiredLabel')}
            </Text>
            <Text
              style={styles.versionMono}
              selectable
              testID={testID ? `${testID}-required` : undefined}
            >
              {requiredLabel}
            </Text>
          </View>
        </View>
      ) : (
        <View style={styles.versionColumns} testID={testID ? `${testID}-columns` : undefined}>
          <View style={styles.versionColCurrent}>
            <Text style={styles.versionColLabel} testID={testID ? `${testID}-current-label` : undefined}>
              {t('hubProvider.opencodeV2VersionCurrentLabel')}
            </Text>
            <Text
              style={styles.versionMono}
              selectable
              testID={testID ? `${testID}-current` : undefined}
            >
              {displayVersion}
            </Text>
          </View>
          <View
            style={styles.versionArrowWrap}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            {...(Platform.OS === 'web' ? ({ 'aria-hidden': true } as object) : null)}
          >
            <Text style={styles.versionArrow}>→</Text>
          </View>
          <View style={styles.versionColRequired}>
            <Text style={styles.versionColLabel} testID={testID ? `${testID}-required-label` : undefined}>
              {t('hubProvider.opencodeV2VersionRequiredLabel')}
            </Text>
            <Text
              style={styles.versionMono}
              selectable
              testID={testID ? `${testID}-required` : undefined}
            >
              {requiredLabel}
            </Text>
          </View>
        </View>
      )}
    </View>
  );
}

/**
 * Shared prompt body: calm 1–2 line guidance + single subtleFill version box + accessible live feedback.
 * Host controls outer card chrome, header, and close affordance.
 */
export function OpenCodeV2UpgradePromptBody({
  displayVersion,
  requiredVersion,
  checking,
  feedback,
  hasCompletedCheck = false,
  testID = 'opencode-v2-version-gate',
}: {
  displayVersion: string;
  requiredVersion: string;
  checking: boolean;
  feedback: VersionRecheckFeedbackKind | null;
  hasCompletedCheck?: boolean;
  testID?: string;
}) {
  const { t } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const statusView = resolveVersionRecheckStatusView({
    checking,
    feedback,
    hasCompletedCheck,
    labels: {
      checking: t('hubProvider.opencodeV2VersionChecking'),
      stillOutdated: t('hubProvider.opencodeV2VersionStillOutdated'),
      failed: t('hubProvider.opencodeV2VersionCheckFailed'),
    },
  });

  return (
    <View style={styles.bodyWrap} testID={testID}>
      <Text style={styles.bodyCopy} testID={`${testID}-hint`}>
        {t('hubProvider.opencodeV2VersionHint')}
      </Text>
      <VersionComparisonBox
        displayVersion={displayVersion}
        requiredVersion={requiredVersion}
        testID={`${testID}-versions`}
      />
      {/* Single persistently mounted polite live region: transitions "" -> "检测中…" -> result -> "检测中…" -> result
          with 0px jump on idle -> checking and 0px jump on repeat checks, never showing stale results or dimmed opacity. */}
      <View
        accessibilityLiveRegion="polite"
        {...(Platform.OS === 'web'
          // RNW createDOMProps maps `aria-atomic` to `ariaActiveDescendant` by bug; `accessibilityAtomic` emits real `aria-atomic="true"`.
          ? ({ role: 'status', 'aria-live': 'polite', accessibilityAtomic: true } as object)
          : null)}
        style={
          statusView.visible
            ? styles.statusSlot
            : [
                styles.srOnlyLive,
                Platform.OS === 'web'
                  ? ({ clipPath: 'inset(50%)', whiteSpace: 'nowrap' } as object)
                  : styles.srOnlyNativeHide,
              ]
        }
        testID={`${testID}-feedback`}
      >
        <Text
          style={statusView.visible ? styles.feedbackText : styles.srOnlyText}
          testID={`${testID}-feedback-text`}
        >
          {statusView.liveText}
        </Text>
      </View>
    </View>
  );
}

/**
 * Single solid primary action button («重新检测» / «检测中…»), height 46, full-width on phone, right-aligned on desktop.
 * Includes explicit 2px accent focus ring (>= 3:1 contrast across all 10 theme pairs) and Enter/Space keyboard activation.
 */
export function OpenCodeV2UpgradeActionButton({
  checking,
  onRecheck,
  fullWidth,
  compactHeight = false,
  testID = 'opencode-v2-version-recheck',
}: {
  checking: boolean;
  onRecheck: () => void;
  fullWidth: boolean;
  compactHeight?: boolean;
  testID?: string;
}) {
  const { t } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const btnRef = useRef<View>(null);
  const [focused, setFocused] = useState(false);
  const label = checking
    ? t('hubProvider.opencodeV2VersionChecking')
    : t('hubProvider.opencodeV2VersionRecheck');

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const node = btnRef.current as unknown as HTMLElement | null;
    if (!node || typeof node.addEventListener !== 'function') return;
    const onFocus = () => setFocused(true);
    const onBlur = () => setFocused(false);
    node.addEventListener('focus', onFocus);
    node.addEventListener('blur', onBlur);
    return () => {
      node.removeEventListener('focus', onFocus);
      node.removeEventListener('blur', onBlur);
    };
  }, []);

  const handlePress = useCallback(() => {
    if (checking) return;
    onRecheck();
  }, [checking, onRecheck]);

  return (
    <Pressable
      ref={btnRef}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: checking, busy: checking }}
      disabled={checking}
      onPress={handlePress}
      style={({ pressed }) => [
        styles.primaryBtn,
        compactHeight && styles.primaryBtnCompact,
        fullWidth ? styles.primaryBtnFull : styles.primaryBtnAligned,
        pressed && !checking && styles.primaryBtnPressed,
        Platform.OS === 'web'
          ? ({
              outlineStyle: focused ? 'solid' : 'none',
              outlineWidth: focused ? 2 : 0,
              outlineColor: colors.accent,
              outlineOffset: 2,
            } as object)
          : null,
      ]}
    >
      {checking ? <ActivityIndicator size="small" color={colors.onAccent} testID={`${testID}-spinner`} /> : null}
      <Text style={styles.primaryBtnText} testID={`${testID}-label`}>{label}</Text>
    </Pressable>
  );
}

/**
 * Compact version summary + real re-check entry for HubProviderManagementScreen node rows.
 * Replaces the legacy orange border box and verbose engineer copy while keeping Apply disabled.
 */
export function OpenCodeV2UpgradeCompactSummary({
  displayVersion,
  requiredVersion,
  checking,
  feedback,
  hasCompletedCheck = false,
  onRecheck,
  testID,
  recheckTestID,
}: {
  displayVersion: string;
  requiredVersion: string;
  checking: boolean;
  feedback: VersionRecheckFeedbackKind | null;
  hasCompletedCheck?: boolean;
  onRecheck: () => void;
  testID: string;
  recheckTestID: string;
}) {
  const { t } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const statusView = resolveVersionRecheckStatusView({
    checking,
    feedback,
    hasCompletedCheck,
    labels: {
      checking: t('hubProvider.opencodeV2VersionChecking'),
      stillOutdated: t('hubProvider.opencodeV2VersionStillOutdated'),
      failed: t('hubProvider.opencodeV2VersionCheckFailed'),
    },
  });

  return (
    <View testID={testID} style={styles.hubSummaryWrap}>
      <VersionComparisonBox
        displayVersion={displayVersion}
        requiredVersion={requiredVersion}
        surface="card"
        testID={`${testID}-versions`}
      />
      <Text style={styles.hubSummaryHint}>
        {t('hubProvider.opencodeV2VersionHint')}
      </Text>
      <View style={styles.hubSummaryFooter}>
        <View
          style={styles.hubSummaryStatus}
          accessibilityLiveRegion="polite"
          {...(Platform.OS === 'web'
            ? ({ role: 'status', 'aria-live': 'polite', accessibilityAtomic: true } as object)
            : null)}
          testID={`${testID}-feedback`}
        >
          <Text
            style={
              statusView.visible
                ? styles.feedbackText
                : [
                    styles.srOnlyLive,
                    styles.srOnlyText,
                    Platform.OS === 'web'
                      ? ({ clipPath: 'inset(50%)', whiteSpace: 'nowrap' } as object)
                      : styles.srOnlyNativeHide,
                  ]
            }
            testID={`${testID}-feedback-text`}
          >
            {statusView.liveText}
          </Text>
        </View>
        <OpenCodeV2UpgradeActionButton
          checking={checking}
          onRecheck={onRecheck}
          fullWidth={false}
          compactHeight
          testID={recheckTestID}
        />
      </View>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  bodyWrap: {
    gap: spacing.md,
  },
  bodyCopy: {
    fontSize: 15,
    lineHeight: 22,
    fontWeight: weight.regular,
    color: colors.text,
  },
  versionBox: {
    backgroundColor: colors.subtleFill,
    borderRadius: radius.control,
    padding: spacing.md,
  },
  versionBoxCard: {
    backgroundColor: colors.card,
  },
  versionColumns: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.md,
  },
  versionColCurrent: {
    flexShrink: 1,
    minWidth: 0,
    gap: spacing.xs,
  },
  versionColRequired: {
    flexShrink: 0,
    gap: spacing.xs,
  },
  versionArrowWrap: {
    height: 20,
    justifyContent: 'center',
    alignItems: 'center',
  },
  versionArrow: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.textSecondary,
    fontWeight: weight.regular,
  },
  versionStacked: {
    gap: spacing.sm,
  },
  versionKvRow: {
    gap: 2,
  },
  versionColLabel: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: weight.regular,
    color: colors.textSecondary,
  },
  versionMono: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: weight.regular,
    color: colors.text,
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  statusSlot: {
    minHeight: 18,
    justifyContent: 'center',
  },
  feedbackText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: weight.regular,
    color: colors.textSecondary,
  },
  srOnlyLive: {
    position: 'absolute',
    width: 1,
    height: 1,
    overflow: 'hidden',
  },
  srOnlyNativeHide: {
    opacity: 0,
  },
  srOnlyText: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  primaryBtn: {
    minHeight: 46,
    borderRadius: radius.control,
    backgroundColor: colors.accent,
    paddingVertical: 12,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  primaryBtnCompact: {
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  primaryBtnFull: {
    width: '100%',
    alignSelf: 'stretch',
  },
  primaryBtnAligned: {
    alignSelf: 'flex-end',
    minWidth: 112,
  },
  primaryBtnPressed: {
    opacity: 0.86,
  },
  primaryBtnText: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: weight.strong,
    color: colors.onAccent,
  },
  hubSummaryWrap: {
    gap: spacing.sm,
    paddingTop: spacing.xs,
  },
  hubSummaryHint: {
    fontSize: 13,
    lineHeight: 19,
    fontWeight: weight.regular,
    color: colors.textSecondary,
  },
  hubSummaryFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  hubSummaryStatus: {
    flex: 1,
    minWidth: 0,
    minHeight: 18,
    justifyContent: 'center',
  },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
