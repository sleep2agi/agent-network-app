import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import type { HubConfig } from './api';
import DialogFrame from './DialogFrame';
import { SettingsGroup, SettingsRow } from './settings-kit';
import { colors, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import { useTranslation } from './i18n-react';
import { t } from './i18n';
import './i18n-member-goals';
import {
  fetchMemberGoal,
  fetchNetworkMemberGoals,
  getCachedMemberGoal,
  getCachedNetworkMemberGoals,
  hasMemberGoalContent,
  MEMBER_GOAL_OKR_TEXT_MAX,
  MEMBER_GOAL_OKRS_MAX,
  MEMBER_GOAL_PERIOD_MAX,
  MEMBER_GOAL_TEXT_MAX,
  MemberGoalRequestError,
  putMemberGoal,
  resolveMemberGoalsNetworkId,
  subscribeMemberGoals,
  validateMemberGoalInput,
  type MemberGoalDetail,
  type MemberGoalItem,
  type MemberGoalsListResult,
} from './member-goals';

interface DraftOkrRow {
  key: string;
  id?: string;
  text: string;
  progress: string;
}

let draftRowSeq = 1;
const nextDraftKey = () => `okr_row_${draftRowSeq++}`;

function toDraftRows(item: Pick<MemberGoalItem, 'okrs'> | null | undefined): DraftOkrRow[] {
  const list = item?.okrs ?? [];
  if (!list.length) return [{ key: nextDraftKey(), text: '', progress: '' }];
  return list.slice(0, MEMBER_GOAL_OKRS_MAX).map(o => ({
    key: nextDraftKey(),
    id: o.id,
    text: o.text,
    progress: o.progress === null ? '' : String(o.progress),
  }));
}

export function memberGoalRowValue(item: Pick<MemberGoalItem, 'period' | 'goal' | 'okrs'> | null | undefined): string | undefined {
  if (!item) return undefined;
  const rawPeriod = item.period?.trim() ?? '';
  const periodChars = Array.from(rawPeriod);
  const period = periodChars.length > 14 ? `${periodChars.slice(0, 12).join('')}…` : rawPeriod;
  const count = item.okrs?.length ?? 0;
  if (period && count > 0) return t('memberGoals.periodWithCount', { period, n: count });
  if (count > 0) return t('memberGoals.krCount', { n: count });
  if (period) return period;
  if (item.goal?.trim()) return t('memberGoals.goalSet');
  return undefined;
}

/**
 * 读取并订阅本网络的人类成员目标与 OKR（按 [serverUrl, profileId, token, networkId] 隔离）。
 * 老 Hub 返回 404/405/非 JSON 时静默回 supported=false。
 */
export function useNetworkMemberGoals(cfg: HubConfig, networkId: string): {
  supported: boolean;
  selfUserId: string | null;
  selfCanEdit: boolean;
  items: Record<string, MemberGoalItem>;
  refresh: () => void;
} {
  const [state, setState] = useState<MemberGoalsListResult>(() => {
    const hit = networkId ? getCachedNetworkMemberGoals(cfg, networkId) : undefined;
    return hit ?? { supported: false, networkId, selfUserId: null, selfCanEdit: false, items: {} };
  });
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let active = true;
    const initial = networkId ? getCachedNetworkMemberGoals(cfg, networkId) : undefined;
    setState(initial ?? { supported: false, networkId, selfUserId: null, selfCanEdit: false, items: {} });
    if (!networkId) return () => { active = false; };

    const unsub = subscribeMemberGoals(cfg, networkId, () => {
      if (!active) return;
      const latest = getCachedNetworkMemberGoals(cfg, networkId);
      if (latest) setState(latest);
    });

    void fetchNetworkMemberGoals(cfg, networkId)
      .then(res => { if (active) setState(res); })
      .catch(() => {
        if (active && !initial) {
          setState({ supported: false, networkId, selfUserId: null, selfCanEdit: false, items: {} });
        }
      });

    return () => {
      active = false;
      unsub();
    };
  }, [cfg.serverUrl, cfg.profileId, cfg.token, networkId, reloadTick]);

  return {
    supported: state.supported,
    selfUserId: state.selfUserId,
    selfCanEdit: state.selfCanEdit,
    items: state.items,
    refresh: () => setReloadTick(n => n + 1),
  };
}

/** 组织成员详情/面板顶部的目标与 OKR 只读展示块。 */
export function MemberGoalDetailBody({
  item,
  loading,
  testID = 'member-goal-detail-body',
}: {
  item: Pick<MemberGoalItem, 'period' | 'goal' | 'okrs'> | null | undefined;
  loading?: boolean;
  testID?: string;
}) {
  useTranslation();
  if (loading && !hasMemberGoalContent(item)) {
    return (
      <View style={styles.loadingRow} testID={`${testID}-loading`}>
        <ActivityIndicator size="small" color={colors.textMuted} />
        <Text style={styles.loadingText}>{t('memberGoals.loading')}</Text>
      </View>
    );
  }
  if (!hasMemberGoalContent(item)) {
    return (
      <View style={styles.detailEmptyBox} testID={`${testID}-empty`}>
        <Text style={styles.detailEmptyText}>{t('memberGoals.memberDetailEmpty')}</Text>
      </View>
    );
  }
  const period = item?.period?.trim() ?? '';
  const goal = item?.goal?.trim() ?? '';
  const okrs = item?.okrs ?? [];
  return (
    <View style={styles.detailCard} testID={testID}>
      <View style={styles.detailHeaderRow}>
        <View style={styles.detailTitleRow}>
          <Ionicons name="flag-outline" size={14} color={colors.accent} />
          <Text style={styles.detailHeading}>{t('memberGoals.memberGoalHeading')}</Text>
        </View>
        {period ? (
          <View style={styles.periodBadge} testID={`${testID}-period`}>
            <Text style={styles.periodBadgeText}>{period}</Text>
          </View>
        ) : null}
      </View>
      {goal ? <Text style={styles.detailGoalText} testID={`${testID}-goal`}>{goal}</Text> : null}
      {okrs.length ? (
        <View style={styles.detailKrBlock}>
          <Text style={styles.detailKrHeading}>{t('memberGoals.memberKrHeading', { n: okrs.length })}</Text>
          {okrs.map((kr, idx) => (
            <View key={kr.id || idx} style={styles.detailKrRow} testID={`${testID}-kr-${idx + 1}`}>
              <View style={styles.okrIndexPill}>
                <Text style={styles.okrIndexText}>{idx + 1}</Text>
              </View>
              <Text style={styles.detailKrText}>{kr.text}</Text>
              {kr.progress !== null ? (
                <View style={styles.progressBadge}>
                  <Text style={styles.progressBadgeText}>{t('memberGoals.progressValue', { n: kr.progress })}</Text>
                </View>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/**
 * 「设置 → 账号」页单行入口（紧邻 UserAvatarEditor 下方）。
 * 严格按 [serverUrl, profileId, token, networkId] 重挂隔离；老 Hub 404 时返回 null 不渲染空壳。
 */
export default function UserGoalOkrEditor({ cfg, networkId }: { cfg: HubConfig; networkId?: string }) {
  const resolvedKey = JSON.stringify([cfg.serverUrl, cfg.profileId ?? '', cfg.token, networkId ?? cfg.networkId ?? '']);
  return <AccountGoalRow key={resolvedKey} cfg={cfg} explicitNetworkId={networkId} />;
}

function AccountGoalRow({ cfg, explicitNetworkId }: { cfg: HubConfig; explicitNetworkId?: string }) {
  useTranslation();
  const live = useRef(true);
  const [netId, setNetId] = useState((explicitNetworkId ?? cfg.networkId ?? '').trim());
  const [supported, setSupported] = useState<boolean | null>(() => {
    const initialNet = (explicitNetworkId ?? cfg.networkId ?? '').trim();
    if (!initialNet) return null;
    const hit = getCachedMemberGoal(cfg, initialNet, 'me');
    return hit ? hit.supported : null;
  });
  const [detail, setDetail] = useState<MemberGoalDetail | null>(() => {
    const initialNet = (explicitNetworkId ?? cfg.networkId ?? '').trim();
    if (!initialNet) return null;
    const hit = getCachedMemberGoal(cfg, initialNet, 'me');
    return hit?.supported ? hit.detail : null;
  });
  const [open, setOpen] = useState(false);

  useEffect(() => {
    live.current = true;
    let unsub: (() => void) | undefined;
    const load = async () => {
      const resolvedNet = await resolveMemberGoalsNetworkId(cfg, explicitNetworkId);
      if (!live.current) return;
      if (!resolvedNet) {
        setSupported(false);
        return;
      }
      setNetId(resolvedNet);
      unsub = subscribeMemberGoals(cfg, resolvedNet, () => {
        if (!live.current) return;
        const cached = getCachedMemberGoal(cfg, resolvedNet, 'me');
        if (cached?.supported) {
          setSupported(true);
          setDetail(cached.detail);
        }
      });
      try {
        const res = await fetchMemberGoal(cfg, resolvedNet, 'me');
        if (!live.current) return;
        setSupported(res.supported);
        setDetail(res.supported ? res.detail : null);
      } catch {
        // 读取异常时静默不打扰账号页主流程
        if (live.current && supported === null) setSupported(false);
      }
    };
    void load();
    return () => {
      live.current = false;
      unsub?.();
    };
  }, [cfg.serverUrl, cfg.profileId, cfg.token, cfg.networkId, explicitNetworkId]);

  if (supported !== true || !netId) return null;

  const filled = hasMemberGoalContent(detail);
  const subtitle = detail?.goal?.trim() ? detail.goal.trim() : t('memberGoals.emptyHint');
  const value = filled ? memberGoalRowValue(detail) : undefined;

  return (
    <>
      <SettingsGroup testID="user-goal-okr-editor">
        <SettingsRow
          label={t('memberGoals.title')}
          icon="flag-outline"
          subtitle={subtitle}
          value={value}
          onPress={() => setOpen(true)}
          testID="user-goal-okr-row"
        />
      </SettingsGroup>
      {open ? (
        <MemberGoalOkrDialog
          cfg={cfg}
          networkId={netId}
          userId="me"
          initial={detail}
          onSaved={saved => {
            setDetail(saved);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

/**
 * 复用型目标与 OKR 编辑弹窗（基于 DialogFrame，自动包含键盘避让、可滚动正文与固定底栏）。
 * 被「设置 → 账号」与「组织 → 成员」两处入口共用。
 */
export function MemberGoalOkrDialog({
  cfg,
  networkId,
  userId,
  memberName,
  initial,
  onSaved,
  onClose,
}: {
  cfg: HubConfig;
  networkId: string;
  userId: string;
  memberName?: string;
  initial?: Pick<MemberGoalItem, 'period' | 'goal' | 'okrs'> | null;
  onSaved: (detail: MemberGoalDetail) => void;
  onClose: () => void;
}) {
  useTranslation();
  const live = useRef(true);
  const [period, setPeriod] = useState(initial?.period ?? '');
  const [goal, setGoal] = useState(initial?.goal ?? '');
  const [rows, setRows] = useState<DraftOkrRow[]>(() => toDraftRows(initial));
  const [clearedDraft, setClearedDraft] = useState(false);
  const [loading, setLoading] = useState(!initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    live.current = true;
    if (initial) return () => { live.current = false; };
    const run = async () => {
      setLoading(true);
      setError('');
      try {
        const res = await fetchMemberGoal(cfg, networkId, userId);
        if (!live.current) return;
        if (res.supported) {
          setPeriod(res.detail.period ?? '');
          setGoal(res.detail.goal ?? '');
          setRows(toDraftRows(res.detail));
        }
      } catch {
        if (live.current) setError(t('memberGoals.error.loadFailed'));
      } finally {
        if (live.current) setLoading(false);
      }
    };
    void run();
    return () => { live.current = false; };
  }, [cfg.serverUrl, cfg.profileId, cfg.token, networkId, userId]);

  const title = memberName ? t('memberGoals.dialogTitleFor', { name: memberName }) : t('memberGoals.dialogTitle');
  const hasAnyContent = Boolean(period.trim() || goal.trim() || rows.some(r => r.text.trim()));
  const canAddOkr = rows.length < MEMBER_GOAL_OKRS_MAX;

  const updateRow = (key: string, patch: Partial<Pick<DraftOkrRow, 'text' | 'progress'>>) => {
    setError('');
    setClearedDraft(false);
    setRows(list => list.map(r => (r.key === key ? { ...r, ...patch } : r)));
  };

  const removeRow = (key: string) => {
    setError('');
    setClearedDraft(false);
    setRows(list => {
      const next = list.filter(r => r.key !== key);
      return next.length ? next : [{ key: nextDraftKey(), text: '', progress: '' }];
    });
  };

  const addRow = () => {
    if (!canAddOkr) return;
    setError('');
    setClearedDraft(false);
    setRows(list => [...list, { key: nextDraftKey(), text: '', progress: '' }]);
  };

  const submitPayload = async (payload: { period: string | null; goal: string | null; okrs: Array<{ id?: string; text: string; progress?: string | number | null }> }) => {
    if (busy) return;
    const checked = validateMemberGoalInput(payload);
    if (!checked.ok) {
      setError(t(checked.errorKey, checked.params));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const saved = await putMemberGoal(cfg, networkId, userId, checked.body);
      if (live.current) onSaved(saved);
    } catch (e) {
      if (!live.current) return;
      if (e instanceof MemberGoalRequestError && e.status === 403) {
        setError(t('memberGoals.error.forbidden'));
      } else {
        setError(t('memberGoals.error.saveFailed'));
      }
    } finally {
      if (live.current) setBusy(false);
    }
  };

  const handleSave = () => {
    void submitPayload({
      period,
      goal,
      okrs: rows.map(r => ({ id: r.id, text: r.text, progress: r.progress })),
    });
  };

  // #6769 P1-1：「清空」只清空本地表单草稿，不直接写服务端；取消/关闭零写入，显式点「保存」才提交一次 PUT。
  const handleClear = () => {
    if (busy || loading) return;
    setPeriod('');
    setGoal('');
    setRows([{ key: nextDraftKey(), text: '', progress: '' }]);
    setError('');
    setClearedDraft(true);
  };

  const footer = (
    <View style={styles.footerRow}>
      {hasAnyContent ? (
        <Pressable
          testID="member-goal-clear"
          accessibilityRole="button"
          accessibilityLabel={t('memberGoals.clear')}
          disabled={busy || loading}
          onPress={handleClear}
          style={({ pressed, hovered }: any) => [
            styles.ghostBtn,
            (busy || loading) && styles.dim,
            (pressed || hovered) && !busy && styles.btnHover,
          ]}
        >
          <Text style={styles.clearBtnText}>{t('memberGoals.clear')}</Text>
        </Pressable>
      ) : <View />}
      <View style={styles.footerRight}>
        <Pressable
          testID="member-goal-cancel"
          accessibilityRole="button"
          accessibilityLabel={t('memberGoals.cancel')}
          disabled={busy}
          onPress={onClose}
          style={({ pressed, hovered }: any) => [
            styles.cancelBtn,
            busy && styles.dim,
            (pressed || hovered) && !busy && styles.btnHover,
          ]}
        >
          <Text style={styles.cancelBtnText}>{t('memberGoals.cancel')}</Text>
        </Pressable>
        <Pressable
          testID="member-goal-save"
          accessibilityRole="button"
          accessibilityLabel={t('memberGoals.save')}
          disabled={busy || loading}
          onPress={handleSave}
          style={({ pressed, hovered }: any) => [
            styles.saveBtn,
            (busy || loading) && styles.dim,
            (pressed || hovered) && !busy && { opacity: 0.88 },
          ]}
        >
          <Text style={styles.saveBtnText}>{busy ? t('memberGoals.saving') : t('memberGoals.save')}</Text>
        </Pressable>
      </View>
    </View>
  );

  return (
    <DialogFrame
      title={title}
      closeLabel={t('memberGoals.close')}
      onClose={onClose}
      footer={footer}
      maxWidth={540}
      testID="member-goal-okr-dialog"
    >
      {loading ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator size="small" color={colors.textMuted} />
          <Text style={styles.loadingText}>{t('memberGoals.loading')}</Text>
        </View>
      ) : (
        <>
          <View style={styles.fieldBlock}>
            <View style={styles.labelRow}>
              <Text style={styles.fieldLabel}>{t('memberGoals.periodLabel')}</Text>
              <Text style={styles.charCount}>
                {t('memberGoals.charCount', { n: Array.from(period.trim()).length, max: MEMBER_GOAL_PERIOD_MAX })}
              </Text>
            </View>
            <TextInput
              testID="member-goal-period-input"
              accessibilityLabel={t('memberGoals.periodLabel')}
              value={period}
              onChangeText={v => { setError(''); setClearedDraft(false); setPeriod(v); }}
              placeholder={t('memberGoals.periodPlaceholder')}
              placeholderTextColor={colors.textMuted}
              maxLength={MEMBER_GOAL_PERIOD_MAX}
              editable={!busy}
              style={styles.singleInput}
            />
          </View>

          <View style={styles.fieldBlock}>
            <View style={styles.labelRow}>
              <Text style={styles.fieldLabel}>{t('memberGoals.goalLabel')}</Text>
              <Text style={styles.charCount}>
                {t('memberGoals.charCount', { n: Array.from(goal.trim()).length, max: MEMBER_GOAL_TEXT_MAX })}
              </Text>
            </View>
            <TextInput
              testID="member-goal-objective-input"
              accessibilityLabel={t('memberGoals.goalLabel')}
              value={goal}
              onChangeText={v => { setError(''); setClearedDraft(false); setGoal(v); }}
              placeholder={t('memberGoals.goalPlaceholder')}
              placeholderTextColor={colors.textMuted}
              maxLength={MEMBER_GOAL_TEXT_MAX}
              multiline
              editable={!busy}
              style={styles.multiInput}
            />
          </View>

          <View style={styles.fieldBlock}>
            <View style={styles.labelRow}>
              <Text style={styles.fieldLabel}>{t('memberGoals.okrsLabel', { max: MEMBER_GOAL_OKRS_MAX })}</Text>
              {canAddOkr ? (
                <Pressable
                  testID="member-goal-add-okr"
                  accessibilityRole="button"
                  accessibilityLabel={t('memberGoals.addOkr')}
                  disabled={busy}
                  onPress={addRow}
                  style={({ pressed, hovered }: any) => [
                    styles.addBtn,
                    busy && styles.dim,
                    (pressed || hovered) && !busy && styles.btnHover,
                  ]}
                >
                  <Ionicons name="add" size={14} color={colors.accent} />
                  <Text style={styles.addBtnText}>{t('memberGoals.addOkr')}</Text>
                </Pressable>
              ) : null}
            </View>

            <View style={styles.okrList}>
              {rows.map((row, idx) => (
                <View key={row.key} style={styles.okrRow} testID={`member-goal-okr-row-${idx + 1}`}>
                  <View style={styles.okrIndexPill}>
                    <Text style={styles.okrIndexText}>{idx + 1}</Text>
                  </View>
                  <TextInput
                    testID={`member-goal-okr-text-${idx + 1}`}
                    accessibilityLabel={t('memberGoals.okrPlaceholder', { n: idx + 1 })}
                    value={row.text}
                    onChangeText={v => updateRow(row.key, { text: v })}
                    placeholder={t('memberGoals.okrPlaceholder', { n: idx + 1 })}
                    placeholderTextColor={colors.textMuted}
                    maxLength={MEMBER_GOAL_OKR_TEXT_MAX}
                    editable={!busy}
                    style={styles.okrTextInput}
                  />
                  <TextInput
                    testID={`member-goal-okr-progress-${idx + 1}`}
                    accessibilityLabel={t('memberGoals.progressLabel')}
                    value={row.progress}
                    onChangeText={v => updateRow(row.key, { progress: v })}
                    placeholder={t('memberGoals.progressPlaceholder')}
                    placeholderTextColor={colors.textMuted}
                    keyboardType="number-pad"
                    maxLength={4}
                    editable={!busy}
                    style={styles.progressInput}
                  />
                  <Pressable
                    testID={`member-goal-okr-remove-${idx + 1}`}
                    accessibilityRole="button"
                    accessibilityLabel={t('memberGoals.removeOkr', { n: idx + 1 })}
                    disabled={busy}
                    onPress={() => removeRow(row.key)}
                    style={({ pressed, hovered }: any) => [
                      styles.removeBtn,
                      busy && styles.dim,
                      (pressed || hovered) && !busy && styles.btnHover,
                    ]}
                  >
                    <Ionicons name="trash-outline" size={16} color={colors.textMuted} />
                  </Pressable>
                </View>
              ))}
            </View>
          </View>

          {clearedDraft && !error ? (
            <View style={styles.clearHintBanner} testID="member-goal-clear-hint">
              <Text style={styles.clearHintText} accessibilityLiveRegion="polite">{t('memberGoals.draftClearedHint')}</Text>
            </View>
          ) : null}

          {error ? (
            <View style={styles.errorBanner} testID="member-goal-error">
              <Text style={styles.errorText} accessibilityRole="alert">{error}</Text>
            </View>
          ) : null}
        </>
      )}
    </DialogFrame>
  );
}

const makeStyles = () => StyleSheet.create({
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.md,
  },
  loadingText: {
    color: colors.textSecondary,
    fontSize: typeScale.small,
  },
  fieldBlock: {
    gap: spacing.xs + 2,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  fieldLabel: {
    color: colors.textSecondary,
    fontSize: typeScale.small,
    fontWeight: weight.medium,
  },
  charCount: {
    color: colors.textMuted,
    fontSize: 11,
  },
  singleInput: {
    height: 38,
    paddingHorizontal: spacing.md,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.inputBg,
    color: colors.text,
    fontSize: typeScale.body,
  },
  multiInput: {
    minHeight: 72,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.inputBg,
    color: colors.text,
    fontSize: typeScale.body,
    textAlignVertical: 'top',
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm,
    minWidth: 44,
    minHeight: 36,
    borderRadius: radius.control,
  },
  addBtnText: {
    color: colors.accent,
    fontSize: typeScale.small,
    fontWeight: weight.medium,
  },
  okrList: {
    gap: spacing.sm,
  },
  okrRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minWidth: 0,
  },
  okrIndexPill: {
    width: 22,
    height: 22,
    borderRadius: radius.pill,
    backgroundColor: colors.subtleFill,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  okrIndexText: {
    color: colors.textSecondary,
    fontSize: 11,
    fontWeight: weight.medium,
  },
  okrTextInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 40,
    paddingHorizontal: spacing.sm + 2,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.inputBg,
    color: colors.text,
    fontSize: typeScale.small,
  },
  progressInput: {
    width: 60,
    minHeight: 40,
    paddingHorizontal: spacing.xs + 2,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.inputBg,
    color: colors.text,
    fontSize: typeScale.small,
    textAlign: 'center',
    flexShrink: 0,
  },
  removeBtn: {
    width: 44,
    height: 44,
    minWidth: 44,
    minHeight: 44,
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  clearHintBanner: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.item,
    backgroundColor: colors.tonalBg,
  },
  clearHintText: {
    color: colors.accent,
    fontSize: typeScale.small,
    lineHeight: 18,
  },
  errorBanner: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.item,
    backgroundColor: colors.subtleFill,
  },
  errorText: {
    color: colors.failed,
    fontSize: typeScale.small,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  footerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  ghostBtn: {
    minWidth: 44,
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearBtnText: {
    color: colors.failed,
    fontSize: typeScale.small,
    fontWeight: weight.medium,
  },
  cancelBtn: {
    minWidth: 44,
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.groupedRow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: {
    color: colors.textSecondary,
    fontSize: typeScale.small,
    fontWeight: weight.medium,
  },
  saveBtn: {
    minWidth: 44,
    minHeight: 44,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.control,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnText: {
    color: colors.onAccent,
    fontSize: typeScale.small,
    fontWeight: weight.strong,
  },
  btnHover: {
    backgroundColor: colors.rowHover,
  },
  dim: {
    opacity: 0.48,
  },
  detailCard: {
    width: '100%',
    maxWidth: '100%',
    minWidth: 0,
    overflow: 'hidden',
    padding: spacing.md,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.subtleFill,
    gap: spacing.sm,
  },
  detailHeaderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.xs + 2,
    width: '100%',
    minWidth: 0,
  },
  detailTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  detailHeading: {
    color: colors.textSecondary,
    fontSize: typeScale.small,
    fontWeight: weight.medium,
  },
  periodBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    minHeight: 20,
    maxWidth: '100%',
    minWidth: 0,
    flexShrink: 1,
    alignSelf: 'flex-start',
    borderRadius: radius.item,
    backgroundColor: colors.tonalBg,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  periodBadgeText: {
    color: colors.accent,
    fontSize: 11,
    lineHeight: 16,
    fontWeight: weight.medium,
    flexShrink: 1,
    maxWidth: '100%',
    ...(Platform.OS === 'web' ? ({ overflowWrap: 'anywhere', wordBreak: 'break-word' } as object) : null),
  },
  detailGoalText: {
    color: colors.text,
    fontSize: typeScale.body,
    lineHeight: 20,
    minWidth: 0,
    flexShrink: 1,
    ...(Platform.OS === 'web' ? ({ overflowWrap: 'anywhere', wordBreak: 'break-word' } as object) : null),
  },
  detailKrBlock: {
    gap: spacing.xs + 2,
    paddingTop: spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    minWidth: 0,
  },
  detailKrHeading: {
    color: colors.textMuted,
    fontSize: 11,
    fontWeight: weight.medium,
  },
  detailKrRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    minWidth: 0,
  },
  detailKrText: {
    flex: 1,
    minWidth: 0,
    flexShrink: 1,
    color: colors.text,
    fontSize: typeScale.small,
    lineHeight: 18,
    ...(Platform.OS === 'web' ? ({ overflowWrap: 'anywhere', wordBreak: 'break-word' } as object) : null),
  },
  progressBadge: {
    paddingHorizontal: 6,
    height: 18,
    borderRadius: radius.pill,
    backgroundColor: colors.tonalBg,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  progressBadgeText: {
    color: colors.accent,
    fontSize: 11,
    fontWeight: weight.medium,
  },
  detailEmptyBox: {
    padding: spacing.md,
    borderRadius: radius.control,
    backgroundColor: colors.subtleFill,
  },
  detailEmptyText: {
    color: colors.textMuted,
    fontSize: typeScale.small,
  },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
