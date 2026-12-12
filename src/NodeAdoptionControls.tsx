// #6152 — Cross-platform Node Adoption / Hosting Controls (standalone detail card & embedded Fork flow).
//
// Design invariants (per spec #87853 & review #87874):
//   - Zero hardcoded colors: dynamically rebuilt on `onThemeChange` across all 5 appearance themes × light/dark.
//   - Progressive state disclosure: never renders directory input or greyed-out submit button while
//     checking, failed, empty, host_unknown, submitting, pending, or uncertain.
//   - Fail-closed host isolation: unknown/blank hostname never lists or auto-selects foreign-host services.
//   - Scoped persistent operation lock store (`adoptScopeKey` by serverUrl/token/networkId/nodeId):
//     submitting, pending, and uncertain states survive modal close & reopen; uncertain locks all
//     submissions and exposes only status refresh until Hub confirms the actual state.
//   - Clear button hierarchy: solid accent/onAccent primary, soft subtleFill/text secondary, ≥ 44×44 touch targets,
//     keyboard focus ring, live-region status updates for screen readers, WCAG AA ≥ 4.5:1 text & ≥ 3:1 icon contrast.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './ui-text';
import {
  fetchHostSupervisors,
  fetchNodeLifecycleRequest,
  type HostSupervisorDaemon,
  type HubConfig,
  type HubNode,
} from './api';
import {
  adoptDaemonList,
  adoptEmptyMessage,
  adoptScopeKey,
  adoptionError,
  adoptionOutcome,
  adoptionSupported,
  clearAdoptOp,
  clearLastAdoptOutcome,
  getAdoptOp,
  getLastAdoptOutcome,
  isAdopted,
  markAdoptOpUncertain,
  recheckUncertainAdoptOp,
  reconcileSelectedDaemon,
  resolveAdoptSetupView,
  submitAdoptOperation,
  subscribeAdoptOp,
  syncAdoptOpFromNode,
  type AdoptDaemonList,
} from './node-adoption';
import { useTranslation } from './i18n-react';
import { colors, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import { nodeIsDown } from './node-danger-actions';

type ButtonVariant = 'primary' | 'secondary' | 'choice';

const makeAdoptStyles = () => StyleSheet.create({
  standaloneCard: {
    padding: spacing.lg,
    gap: spacing.sm + 2,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radius.surface,
    backgroundColor: colors.card,
  },
  embeddedWrap: {
    gap: spacing.sm + 2,
    backgroundColor: 'transparent',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  title: {
    color: colors.text,
    fontSize: typeScale.title,
    lineHeight: 22,
    fontWeight: weight.strong,
    flexShrink: 1,
  },
  badge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.tonalBg,
  },
  badgeText: {
    color: colors.accent,
    fontSize: typeScale.caption,
    fontWeight: weight.strong,
  },
  bodyText: {
    color: colors.text,
    fontSize: typeScale.body,
    lineHeight: 20,
  },
  secondaryText: {
    color: colors.textSecondary,
    fontSize: typeScale.small,
    lineHeight: 18,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 32,
  },
  fieldBlock: {
    gap: 6,
  },
  fieldLabel: {
    color: colors.textSecondary,
    fontSize: typeScale.small,
    fontWeight: weight.medium,
  },
  readonlyServiceBox: {
    minHeight: 40,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.control,
    backgroundColor: colors.subtleFill,
    justifyContent: 'center',
  },
  readonlyServiceText: {
    color: colors.text,
    fontSize: typeScale.body,
    fontWeight: weight.medium,
  },
  input: {
    color: colors.text,
    backgroundColor: colors.inputBg,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.control,
    minHeight: 44,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: typeScale.body,
  },
  inputFocused: {
    borderColor: colors.accent,
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
  },
  choiceList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  btnBase: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: spacing.md + 2,
    paddingVertical: 10,
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
    borderWidth: 1.5,
    borderColor: 'transparent',
    maxWidth: '100%',
  },
  btnPrimary: {
    backgroundColor: colors.accent,
  },
  btnPrimaryText: {
    color: colors.onAccent,
    fontSize: typeScale.body,
    fontWeight: weight.strong,
  },
  btnSecondary: {
    backgroundColor: colors.subtleFill,
  },
  btnSecondaryText: {
    color: colors.text,
    fontSize: typeScale.body,
    fontWeight: weight.medium,
  },
  btnChoice: {
    backgroundColor: colors.subtleFill,
    borderWidth: 1,
    borderColor: colors.border,
  },
  btnChoiceOn: {
    backgroundColor: colors.tonalBg,
    borderWidth: 1.5,
    borderColor: colors.accent,
  },
  btnChoiceText: {
    color: colors.text,
    fontSize: typeScale.body,
    fontWeight: weight.medium,
    flexShrink: 1,
  },
  btnChoiceTextOn: {
    color: colors.accent,
    fontWeight: weight.strong,
  },
  btnDisabled: {
    opacity: 0.45,
  },
  btnPressed: {
    opacity: 0.85,
  },
  focusRing: {
    borderColor: colors.accent,
  },
  confirmPanel: {
    gap: spacing.sm + 2,
  },
  statusBox: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.control,
    backgroundColor: colors.subtleFill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  statusBoxError: {
    backgroundColor: colors.card,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  statusText: {
    color: colors.text,
    fontSize: typeScale.small,
    lineHeight: 19,
    flex: 1,
  },
  statusErrorText: {
    color: colors.failed,
  },
});

function useAdoptStyles() {
  const [v, setV] = useState(0);
  useEffect(() => onThemeChange(() => setV(n => n + 1)), []);
  return useMemo(makeAdoptStyles, [v]);
}

function a11yButtonState(st: { disabled?: boolean; selected?: boolean }) {
  return {
    accessibilityState: st,
    ...(st.disabled !== undefined ? { 'aria-disabled': st.disabled } : {}),
    ...(st.selected !== undefined ? { 'aria-selected': st.selected } : {}),
  };
}

/** Parent keys this component by Hub/account/network/node, isolating late results. */
/** initialDialog: 从「概览」或「Fork 当前节点」进来时直接展开托管步骤，不重复挂入口按钮。 */
export default function NodeAdoptionControls({
  cfg,
  node,
  online,
  onRefresh,
  initialDialog,
  initialPath,
  hostname,
  embedded = false,
}: {
  cfg: HubConfig;
  node: HubNode;
  online: boolean;
  onRefresh: () => void;
  initialDialog?: 'adopt';
  /** 节点自报的工作目录：有就预填，缺失留空让用户填。 */
  initialPath?: string | null;
  /** 节点所在主机名（node.hostname ?? session.hostname）：只列同机在线托管服务。 */
  hostname?: string | null;
  /** 内嵌在外部弹窗（如 Fork 弹窗）时去掉外框、重复标题与重复取消按钮。 */
  embedded?: boolean;
}) {
  const { t } = useTranslation();
  const s = useAdoptStyles();
  const scopeKey = adoptScopeKey(cfg, node.node_id);
  const targetHostname = hostname ?? node.hostname ?? null;

  const [, setOpRev] = useState(0);
  useEffect(() => subscribeAdoptOp(scopeKey, () => setOpRev(n => n + 1)), [scopeKey]);
  useEffect(() => {
    syncAdoptOpFromNode(scopeKey, node);
  }, [scopeKey, node.managed, node.adoption?.status, node.adoption?.request_id, node.adoption?.error]);

  const op = getAdoptOp(scopeKey);
  const lastOutcome = getLastAdoptOutcome(scopeKey);

  const [dialog, setDialog] = useState<'adopt' | 'start' | 'stop' | null>(initialDialog ?? (embedded ? 'adopt' : null));
  const [list, setList] = useState<AdoptDaemonList>({ kind: 'loading' });
  const [listAttempt, setListAttempt] = useState(0);
  const daemons: HostSupervisorDaemon[] = list.kind === 'ready' ? list.daemons : [];
  const [daemon, setDaemon] = useState('');
  const [path, setPath] = useState(initialPath ?? '');
  const pathTouched = useRef(false);
  const [pathFocused, setPathFocused] = useState(false);
  const [rechecking, setRechecking] = useState(false);

  useEffect(() => {
    if (!pathTouched.current && initialPath && !path) {
      setPath(initialPath);
    }
  }, [initialPath, path]);

  useEffect(() => {
    const next = reconcileSelectedDaemon(daemon, list);
    if (next !== daemon) setDaemon(next);
  }, [list, daemon]);

  const alive = useRef(true);
  const refresh = useRef(onRefresh);
  refresh.current = onRefresh;
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const adoptExpanded = embedded || dialog === 'adopt';
  useEffect(() => {
    if (!adoptExpanded || isAdopted(node) || op) return;
    let cancelled = false;
    setList({ kind: 'loading' });
    void fetchHostSupervisors(cfg)
      .then(r => {
        if (!cancelled) setList(adoptDaemonList(r, targetHostname));
      })
      .catch((e: unknown) => {
        if (!cancelled) setList({ kind: 'failed', error: e instanceof Error ? e.message : String(e) });
      });
    return () => { cancelled = true; };
  }, [adoptExpanded, listAttempt, cfg.serverUrl, cfg.token, cfg.networkId, targetHostname, node.managed, node.adoption?.status, !!op]);

  // Poll Hub lifecycle request while the scoped operation is in `pending` phase.
  const pendingOpId = op?.phase === 'pending' ? op.opId : null;
  const pendingKind = op?.phase === 'pending' ? op.kind : null;
  const pendingReqId = op?.phase === 'pending' ? op.requestId : null;
  useEffect(() => {
    if (!pendingOpId || !pendingKind || !pendingReqId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const deadline = Date.now() + 120000;
    const poll = async () => {
      try {
        const r = await fetchNodeLifecycleRequest(cfg, pendingKind, pendingReqId);
        if (cancelled) return;
        if (!r || r.node_id !== node.node_id) throw new Error('unconfirmed');
        const outcome = adoptionOutcome(pendingKind, r.status);
        if (outcome !== 'pending') {
          clearAdoptOp(scopeKey, pendingOpId, {
            kind: pendingKind,
            status: outcome,
            message: outcome === 'success'
              ? t(pendingKind === 'adopt' ? 'adopt.adoptSuccess' : 'adopt.success')
              : adoptionError(r.error),
            at: Date.now(),
          });
          refresh.current();
          return;
        }
        if (Date.now() >= deadline) throw new Error('timeout');
        timer = setTimeout(poll, 1500);
      } catch {
        if (!cancelled) {
          // Keep lock held in `uncertain` phase until explicit status refresh confirms outcome.
          markAdoptOpUncertain(scopeKey, pendingOpId, pendingReqId);
        }
      }
    };
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [scopeKey, pendingOpId, pendingKind, pendingReqId, cfg.serverUrl, cfg.token, cfg.networkId, node.node_id, t]);

  if (!adoptionSupported(node) || node.managed === 'created' || !cfg.networkId) return null;

  const adopted = isAdopted(node);
  const opLocked = !!op;
  const busy = op?.phase === 'submitting' || rechecking;
  const disabled = opLocked || rechecking;
  const down = nodeIsDown(online, node.lifecycle_state);

  const button = (
    id: string,
    label: string,
    press: () => void,
    off = false,
    variant: ButtonVariant = 'secondary',
    selected = false,
  ) => (
    <Pressable
      key={id}
      testID={id}
      accessibilityRole="button"
      {...a11yButtonState({ disabled: off, ...(variant === 'choice' ? { selected } : {}) })}
      disabled={off}
      onPress={press}
      style={({ pressed, focused }: any) => [
        s.btnBase,
        variant === 'primary'
          ? s.btnPrimary
          : variant === 'choice'
            ? (selected ? s.btnChoiceOn : s.btnChoice)
            : s.btnSecondary,
        focused && s.focusRing,
        pressed && !off && s.btnPressed,
        off && s.btnDisabled,
      ]}
    >
      <Text
        numberOfLines={1}
        ellipsizeMode="middle"
        style={
          variant === 'primary'
            ? s.btnPrimaryText
            : variant === 'choice'
              ? [s.btnChoiceText, selected && s.btnChoiceTextOn]
              : s.btnSecondaryText
        }
      >
        {label}
      </Text>
    </Pressable>
  );

  const submit = async () => {
    const kind = dialog ?? (embedded ? 'adopt' : null);
    if (!kind || opLocked || rechecking) return;
    clearLastAdoptOutcome(scopeKey);
    const res = await submitAdoptOperation(
      cfg,
      node,
      kind === 'adopt' ? { kind: 'adopt', daemonNodeId: daemon, workdir: path } : { kind },
    );
    if (!alive.current) return;
    if (res.status === 'pending' || res.status === 'uncertain') {
      if (!embedded) setDialog(null);
    }
  };

  const handleRecheckUncertain = async () => {
    if (rechecking) return;
    setRechecking(true);
    try {
      const res = await recheckUncertainAdoptOp(cfg, node.node_id);
      if (!alive.current) return;
      if (res.status === 'success' || res.status === 'failed' || res.status === 'cleared') {
        refresh.current();
      }
    } finally {
      if (alive.current) setRechecking(false);
    }
  };

  const handleRecheckHosts = () => {
    if (list.kind === 'ready' && list.emptyReason === 'host_unknown') {
      refresh.current();
    }
    setListAttempt(n => n + 1);
  };

  const view = resolveAdoptSetupView({
    embedded,
    expanded: dialog === 'adopt',
    opPhase: op?.phase ?? null,
    list,
    selectedDaemonId: daemon,
    path,
    busy,
  });

  const showStatusBox = !!op || !!lastOutcome;
  const statusIsError = !op && lastOutcome?.status === 'failed';
  const statusText = op
    ? (op.phase === 'submitting'
      ? t(op.kind === 'adopt' ? 'adopt.submitting' : 'adopt.submittingAction')
      : op.phase === 'pending'
        ? t('adopt.pending')
        : t('adopt.uncertain'))
    : (lastOutcome?.message ?? '');

  return (
    <View testID="node-adoption-controls" style={embedded ? s.embeddedWrap : s.standaloneCard}>
      {!embedded ? (
        <View style={s.headerRow}>
          <Text style={s.title}>{t('adopt.title')}</Text>
          {adopted ? (
            <View style={s.badge} testID="adopt-managed-badge">
              <Text style={s.badgeText}>{t('adopt.managedBadge')}</Text>
            </View>
          ) : null}
        </View>
      ) : null}

      {adopted ? (
        <>
          <View style={s.actionsRow}>
            {button('adopt-start', t('adopt.start'), () => setDialog('start'), disabled || !down, 'primary')}
            {button('adopt-stop', t('adopt.stop'), () => setDialog('stop'), disabled || down, 'secondary')}
            {button('adopt-restart', t('adopt.restart'), () => {}, true, 'secondary')}
          </View>
          <Text style={s.secondaryText}>{t('adopt.restartHint')}</Text>
          {(dialog === 'start' || dialog === 'stop') && !opLocked ? (
            <View testID="adopt-confirm-panel" accessibilityRole="alert" style={s.confirmPanel}>
              <Text style={s.bodyText}>{t(dialog === 'stop' ? 'adopt.confirmStop' : 'adopt.confirmStart')}</Text>
              <View style={s.actionsRow}>
                {button('adopt-confirm', busy ? t('adopt.submittingAction') : t(`adopt.${dialog}`), () => void submit(), disabled, 'primary')}
                {button('adopt-cancel', t('adopt.cancel'), () => setDialog(null), disabled, 'secondary')}
              </View>
            </View>
          ) : null}
        </>
      ) : (
        <>
          {view.showEntryButton ? (
            <View style={s.actionsRow}>
              {button('adopt-open', t('adopt.entry'), () => setDialog('adopt'), disabled, 'secondary')}
            </View>
          ) : null}

          {view.phase === 'checking' ? (
            <View testID="adopt-confirm-panel" style={s.confirmPanel}>
              <View style={s.loadingRow}>
                <ActivityIndicator size="small" color={colors.accent} />
                <Text testID="adopt-daemons-loading" style={s.secondaryText}>{t('adopt.loadingDaemons')}</Text>
              </View>
              {view.showCollapseButton ? (
                <View style={s.actionsRow}>
                  {button('adopt-cancel', t('adopt.collapse'), () => setDialog(null), disabled, 'secondary')}
                </View>
              ) : null}
            </View>
          ) : null}

          {view.phase === 'failed' && list.kind === 'failed' ? (
            <View testID="adopt-confirm-panel" style={s.confirmPanel}>
              <Text testID="adopt-daemons-failed" style={s.bodyText}>{t('adopt.listFailed', { error: list.error })}</Text>
              <View style={s.actionsRow}>
                {button('adopt-daemons-retry', t('adopt.retry'), handleRecheckHosts, disabled, 'secondary')}
                {view.showCollapseButton ? button('adopt-cancel', t('adopt.collapse'), () => setDialog(null), disabled, 'secondary') : null}
              </View>
            </View>
          ) : null}

          {view.phase === 'empty' && list.kind === 'ready' ? (
            <View testID="adopt-confirm-panel" style={s.confirmPanel}>
              <Text testID="adopt-daemons-empty" style={s.bodyText}>{adoptEmptyMessage(list)}</Text>
              <View style={s.actionsRow}>
                {button(
                  'adopt-daemons-retry',
                  list.emptyReason === 'host_unknown' ? t('adopt.refreshStatus') : t('adopt.retry'),
                  handleRecheckHosts,
                  disabled,
                  'secondary',
                )}
                {view.showCollapseButton ? button('adopt-cancel', t('adopt.collapse'), () => setDialog(null), disabled, 'secondary') : null}
              </View>
            </View>
          ) : null}

          {view.phase === 'ready' ? (
            <View testID="adopt-confirm-panel" style={s.confirmPanel}>
              {view.showReadonlyService && daemons[0] ? (
                <View style={s.fieldBlock}>
                  <Text style={s.fieldLabel}>{t('adopt.serviceLabel')}</Text>
                  <View style={s.readonlyServiceBox} testID="adopt-daemon-readonly">
                    <Text
                      testID={`adopt-daemon-${daemons[0].daemon_node_id}`}
                      style={s.readonlyServiceText}
                      numberOfLines={1}
                      ellipsizeMode="middle"
                    >
                      {daemons[0].alias}
                    </Text>
                  </View>
                </View>
              ) : null}

              {view.showServicePicker ? (
                <View style={s.fieldBlock}>
                  <Text style={s.fieldLabel}>{t('adopt.chooseService')}</Text>
                  <View style={s.choiceList}>
                    {daemons.map(d =>
                      button(
                        `adopt-daemon-${d.daemon_node_id}`,
                        d.alias,
                        () => setDaemon(d.daemon_node_id),
                        disabled,
                        'choice',
                        daemon === d.daemon_node_id,
                      ),
                    )}
                  </View>
                </View>
              ) : null}

              {view.showPathInput ? (
                <View style={s.fieldBlock}>
                  <Text style={s.fieldLabel}>{t('adopt.path')}</Text>
                  <TextInput
                    testID="adopt-workdir"
                    accessibilityLabel={t('adopt.path')}
                    placeholder={t('adopt.pathPlaceholder')}
                    placeholderTextColor={colors.textMuted}
                    value={path}
                    onChangeText={next => { pathTouched.current = true; setPath(next); }}
                    onFocus={() => setPathFocused(true)}
                    onBlur={() => setPathFocused(false)}
                    editable={!disabled}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[s.input, pathFocused && s.inputFocused]}
                  />
                </View>
              ) : null}

              <Text style={s.secondaryText} testID="adopt-no-restart-note">{t('adopt.explain')}</Text>

              <View style={s.actionsRow}>
                {button(
                  'adopt-confirm',
                  busy ? t('adopt.submitting') : t('adopt.confirm'),
                  () => void submit(),
                  !view.canSubmit,
                  'primary',
                )}
                {view.showCollapseButton ? button('adopt-cancel', t('adopt.collapse'), () => setDialog(null), disabled, 'secondary') : null}
              </View>
            </View>
          ) : null}
        </>
      )}

      {showStatusBox ? (
        <View style={[s.statusBox, statusIsError && s.statusBoxError]} accessibilityLiveRegion="polite">
          <View style={s.statusRow}>
            {(op?.phase === 'submitting' || op?.phase === 'pending' || rechecking) ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : null}
            <Text
              testID="adopt-message"
              style={[s.statusText, statusIsError && s.statusErrorText]}
            >
              {statusText}
            </Text>
          </View>
          {op?.phase === 'uncertain' ? (
            <View style={s.actionsRow}>
              {button('adopt-refresh-status', t('adopt.refreshStatus'), () => void handleRecheckUncertain(), rechecking, 'secondary')}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
