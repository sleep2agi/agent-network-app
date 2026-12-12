// #6152 — Cross-platform Node Adoption / Hosting Controls (standalone detail card & embedded Fork flow).
//
// Design invariants (per spec #87853):
//   - Zero hardcoded colors: dynamically rebuilt on `onThemeChange` across all 5 appearance themes × light/dark.
//   - Progressive state disclosure: never renders directory input or greyed-out submit button while
//     checking, failed, or when no eligible same-host hosting service is available.
//   - Clear button hierarchy: solid accent/onAccent primary, soft subtleFill/text secondary, ≥ 44×44 touch targets,
//     keyboard focus ring, live-region status updates for screen readers.
//   - Embedded mode (`embedded={true}`): borderless inline step inside Fork modal — no repeated title,
//     no repeated entry button, no inner cancel button (single close button lives in modal header).
//   - Standalone mode: calm `colors.card` + hairline `colors.border` + `radius.surface`, collapsed entry replaced
//     in-place on expand with a single secondary "Collapse" action.
//   - Request lock & reopen isolation: parent keys by Hub/account/network/node; closing never cancels an
//     in-flight request; reopening resumes polling existing `pending`/`request_id`; timeout/missing receipt
//     shows uncertain status without treating as success or auto-retrying.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './ui-text';
import {
  adoptKnownNode,
  fetchHostSupervisors,
  fetchNodeLifecycleRequest,
  runNodeLifecycleAction,
  type HostSupervisorDaemon,
  type HubConfig,
  type HubNode,
  type NodeLifecycleRequest,
} from './api';
import {
  adoptDaemonList,
  adoptEmptyMessage,
  adoptionError,
  adoptionOutcome,
  adoptionSupported,
  isAdopted,
  reconcileSelectedDaemon,
  resolveAdoptSetupView,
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
  const targetHostname = hostname ?? node.hostname ?? null;
  const [dialog, setDialog] = useState<'adopt' | 'start' | 'stop' | null>(initialDialog ?? (embedded ? 'adopt' : null));
  const [list, setList] = useState<AdoptDaemonList>({ kind: 'loading' });
  const [listAttempt, setListAttempt] = useState(0);
  const daemons: HostSupervisorDaemon[] = list.kind === 'ready' ? list.daemons : [];
  const [daemon, setDaemon] = useState('');
  const [path, setPath] = useState(initialPath ?? '');
  const pathTouched = useRef(false);
  const [pathFocused, setPathFocused] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: 'neutral' | 'error' | 'uncertain' } | null>(null);

  useEffect(() => {
    if (!pathTouched.current && initialPath && !path) {
      setPath(initialPath);
    }
  }, [initialPath, path]);

  useEffect(() => {
    const next = reconcileSelectedDaemon(daemon, list);
    if (next !== daemon) setDaemon(next);
  }, [list, daemon]);

  const [pending, setPending] = useState<{ kind: NodeLifecycleRequest['kind']; id: string } | null>(
    node.adoption?.status === 'pending' ? { kind: 'adopt', id: node.adoption.request_id } : null,
  );
  useEffect(() => {
    if (node.adoption?.status === 'pending' && node.adoption.request_id) {
      setPending(cur => cur ?? { kind: 'adopt', id: node.adoption!.request_id });
    }
  }, [node.adoption?.status, node.adoption?.request_id]);

  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const alive = useRef(true);
  const refresh = useRef(onRefresh);
  refresh.current = onRefresh;
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const adoptExpanded = embedded || dialog === 'adopt';
  useEffect(() => {
    if (!adoptExpanded || isAdopted(node) || pending) return;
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
  }, [adoptExpanded, listAttempt, cfg.serverUrl, cfg.token, cfg.networkId, targetHostname, node.managed, node.adoption?.status, !!pending]);

  useEffect(() => {
    if (!pending) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const deadline = Date.now() + 120000;
    const poll = async () => {
      try {
        const r = await fetchNodeLifecycleRequest(cfg, pending.kind, pending.id);
        if (cancelled) return;
        if (!r || r.node_id !== node.node_id) throw new Error('unconfirmed');
        const outcome = adoptionOutcome(pending.kind, r.status);
        if (outcome !== 'pending') {
          setNotice(
            outcome === 'success'
              ? { text: t(pending.kind === 'adopt' ? 'adopt.adoptSuccess' : 'adopt.success'), tone: 'neutral' }
              : { text: adoptionError(r.error), tone: 'error' },
          );
          setPending(null);
          lock.current = false;
          refresh.current();
          return;
        }
        if (Date.now() >= deadline) throw new Error('timeout');
        timer = setTimeout(poll, 1500);
      } catch {
        if (!cancelled) {
          setNotice({ text: t('adopt.uncertain'), tone: 'uncertain' });
          setPending(null);
          lock.current = false;
        }
      }
    };
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pending, cfg.serverUrl, cfg.token, cfg.networkId, node.node_id, t]);

  if (!adoptionSupported(node) || node.managed === 'created' || !cfg.networkId) return null;

  const adopted = isAdopted(node);
  const disabled = busy || !!pending;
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
    if (!kind || lock.current || pending) return;
    if (kind === 'adopt' && (!daemon || !path.trim())) return;
    lock.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const r = kind === 'adopt'
        ? await adoptKnownNode(cfg, node.node_id, daemon, path.trim())
        : await runNodeLifecycleAction(cfg, kind === 'start' ? 'start_node' : 'stop_node', node);
      if (!alive.current) return;
      if (!r.ok) {
        setNotice({ text: adoptionError(r.error), tone: 'error' });
        lock.current = false;
        return;
      }
      if (!embedded) setDialog(null);
      if (!r.request_id) {
        setNotice({ text: t('adopt.uncertain'), tone: 'uncertain' });
        lock.current = false;
        return;
      }
      setPending({ kind, id: r.request_id });
    } catch {
      if (alive.current) {
        setNotice({ text: t('adopt.uncertain'), tone: 'uncertain' });
        lock.current = false;
      }
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const view = resolveAdoptSetupView({
    embedded,
    expanded: dialog === 'adopt',
    hasPending: !!pending,
    list,
    selectedDaemonId: daemon,
    path,
    busy,
  });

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
          {(dialog === 'start' || dialog === 'stop') ? (
            <View testID="adopt-confirm-panel" accessibilityRole="alert" style={s.confirmPanel}>
              <Text style={s.bodyText}>{t(dialog === 'stop' ? 'adopt.confirmStop' : 'adopt.confirmStart')}</Text>
              <View style={s.actionsRow}>
                {button('adopt-confirm', busy ? t('adopt.submittingAction') : t(`adopt.${dialog}`), () => void submit(), busy, 'primary')}
                {button('adopt-cancel', t('adopt.cancel'), () => setDialog(null), busy, 'secondary')}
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
                  {button('adopt-cancel', t('adopt.collapse'), () => setDialog(null), busy, 'secondary')}
                </View>
              ) : null}
            </View>
          ) : null}

          {view.phase === 'failed' && list.kind === 'failed' ? (
            <View testID="adopt-confirm-panel" style={s.confirmPanel}>
              <Text testID="adopt-daemons-failed" style={s.bodyText}>{t('adopt.listFailed', { error: list.error })}</Text>
              <View style={s.actionsRow}>
                {button('adopt-daemons-retry', t('adopt.retry'), () => setListAttempt(n => n + 1), busy, 'secondary')}
                {view.showCollapseButton ? button('adopt-cancel', t('adopt.collapse'), () => setDialog(null), busy, 'secondary') : null}
              </View>
            </View>
          ) : null}

          {view.phase === 'empty' && list.kind === 'ready' ? (
            <View testID="adopt-confirm-panel" style={s.confirmPanel}>
              <Text testID="adopt-daemons-empty" style={s.bodyText}>{adoptEmptyMessage(list)}</Text>
              <View style={s.actionsRow}>
                {button('adopt-daemons-retry', t('adopt.retry'), () => setListAttempt(n => n + 1), busy, 'secondary')}
                {view.showCollapseButton ? button('adopt-cancel', t('adopt.collapse'), () => setDialog(null), busy, 'secondary') : null}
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
                        busy,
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
                    editable={!busy}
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
                {view.showCollapseButton ? button('adopt-cancel', t('adopt.collapse'), () => setDialog(null), busy, 'secondary') : null}
              </View>
            </View>
          ) : null}
        </>
      )}

      {(pending || notice) ? (
        <View style={s.statusBox} accessibilityLiveRegion="polite">
          <View style={s.statusRow}>
            {pending ? <ActivityIndicator size="small" color={colors.accent} /> : null}
            <Text
              testID="adopt-message"
              style={[s.statusText, !pending && notice?.tone === 'error' && s.statusErrorText]}
            >
              {pending ? t('adopt.pending') : notice?.text}
            </Text>
          </View>
          {!pending && notice?.tone === 'uncertain' ? (
            <View style={s.actionsRow}>
              {button('adopt-refresh-status', t('adopt.refreshStatus'), () => refresh.current(), busy, 'secondary')}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
