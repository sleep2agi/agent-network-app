// 节点权限「两个问题」(admin 2026-11-16「还是没有一个简单易用明了的权限方案」「交互体验要好」)。
// 换算规则见 node-permission-preset.ts;原来的细项卡片收进「高级」(NodePermissionSection)。
//
// 交互:点一下就生效(没有保存按钮),组标题旁短暂显示「已保存」;收窄「谁能找它」或覆盖自定义设置前,
// 先在原地说清后果再确认;选不了的项灰掉并写明原因;选「部门管理」时就地挑部门。
import { Fragment, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { uiScale } from './ui-scale';
import './i18n-node-permissions';
import { fetchNodeGrants, putNodeGrants, putNodeInboxAllowlist, putNodePermissionMode, type HubConfig, type HubNode, type NodeGrant } from './api';
import type { Human } from './human-dm';
import type { DeptChoice } from './node-allowlist-model';
import { allowlistErrorText } from './node-allowlist-model';
import { saveErrorText, type NodePermissionMode } from './node-permission-model';
import { deriveReach, deriveRole, reachInbox, reachNarrows, roleSettings, type NodeReach, type NodeRole } from './node-permission-preset';
import { useTranslation } from './i18n-react';
import { nodePermissionColors } from './node-permission-colors';
import { radius, spacing, type as typeScale, weight } from './theme';

type Pending = { kind: 'role'; role: Exclude<NodeRole, 'custom'>; deptId?: string; message: string } | { kind: 'reach'; reach: Exclude<NodeReach, 'custom'>; message: string };

export default function NodePermissionSimple({ cfg, node, mode, inbox, humans, depts, grantsSupported, grantsRefreshKey = 0, onEditInbox, editingList, revealPrompt, onModeSaved, onInboxSaved, onGrantsSaved }: {
  cfg: HubConfig;
  node: HubNode;
  mode: NodePermissionMode;
  inbox: string[] | null;
  humans: readonly Human[];
  depts: readonly DeptChoice[];
  grantsSupported: boolean;
  grantsRefreshKey?: number;
  onEditInbox: () => void;
  editingList: boolean;
  revealPrompt: (target: View | null) => void;
  onModeSaved: (mode: NodePermissionMode) => void;
  onInboxSaved: (list: string[] | null) => void;
  onGrantsSaved: () => void;
}) {
  const colors = nodePermissionColors();
  const { t } = useTranslation();
  const [grants, setGrants] = useState<NodeGrant[] | null>(null);
  const [offered, setOffered] = useState<string[] | undefined>(undefined);
  const [saving, setSaving] = useState<'role' | 'reach' | null>(null);
  const busy = !!saving || editingList;
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<'role' | 'reach' | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [deptPick, setDeptPick] = useState(false);

  useEffect(() => {
    setPending(null);
    setDeptPick(false);
    setLoadFailed(false);
    setGrants(null);
    if (!grantsSupported) { setGrants([]); return; }
    let alive = true;
    void fetchNodeGrants(cfg, node.node_id).then(r => {
      if (!alive) return;
      if (r.ok) { setGrants(r.grants); setOffered(r.capabilities); } else setLoadFailed(true);
    });
    return () => { alive = false; };
  }, [cfg, node.node_id, grantsSupported, grantsRefreshKey, attempt]);
  useEffect(() => {
    if (!saved) return;
    const id = setTimeout(() => setSaved(null), 2200);
    return () => clearTimeout(id);
  }, [saved]);

  const ownerHuman = humans.find(h => h.user_id === node.owner_user_id) ?? null;
  const owner = node.owner_user_id ? { user_id: node.owner_user_id, username: ownerHuman?.username ?? null } : null;
  const ownerName = ownerHuman?.display_name || ownerHuman?.username || '';
  const nodeDept = node.department_id ?? null;
  const caps = offered ?? ['schedules', 'board', 'rules'];
  const roleState = grants === null ? null : deriveRole(mode, grants, caps);
  const reach = deriveReach(inbox, nodeDept, owner);
  const deptName = (id?: string) => depts.find(d => d.id === id)?.path ?? id ?? '';

  useEffect(() => { setPending(null); }, [inbox, mode, nodeDept, node.owner_user_id]);

  const applyRole = async (role: Exclude<NodeRole, 'custom'>, deptId?: string) => {
    const next = roleSettings(role, deptId, caps);
    setSaving('role'); setError('');
    if (next.mode !== mode) {
      const r = await putNodePermissionMode(cfg, node.node_id, next.mode);
      if (!r.ok) { setSaving(null); setError(saveErrorText(r)); return; }
      onModeSaved(next.mode);
    }
    if (grantsSupported) {
      const g = await putNodeGrants(cfg, node.node_id, next.grants);
      if (!g.ok) { setSaving(null); setError(g.message || g.error); return; }
      setGrants(g.grants);
      onGrantsSaved();
    }
    setSaving(null); setSaved('role'); setDeptPick(false);
  };
  const applyReach = async (target: Exclude<NodeReach, 'custom'>) => {
    setSaving('reach'); setError('');
    const r = await putNodeInboxAllowlist(cfg, node.node_id, reachInbox(target, nodeDept, owner));
    setSaving(null);
    if (!r.ok) { setError(allowlistErrorText(r)); return; }
    onInboxSaved('senders' in r ? r.senders : null);
    setSaved('reach');
  };

  const resetPrompt = () => { setPending(null); setError(''); setSaved(null); };
  const chooseRole = (role: Exclude<NodeRole, 'custom'>, deptId?: string) => {
    if (busy || !roleState) return;
    resetPrompt();
    if (role === 'dept' && !deptId) { setDeptPick(v => !v); return; }
    setDeptPick(false);
    if (role === roleState.role && (role !== 'dept' || deptId === roleState.deptId)) return;
    if (roleState.role === 'custom') {
      setPending({ kind: 'role', role, deptId, message: t('nodePerm.simple.overwriteConfirm', { to: t(`nodePerm.simple.role.${role}`) }) });
      return;
    }
    void applyRole(role, deptId);
  };
  const chooseReach = (target: Exclude<NodeReach, 'custom'>) => {
    if (busy) return;
    resetPrompt();
    setDeptPick(false);
    if (target === reach) return;
    if (reachNarrows(reach, target) || reach === 'custom') {
      const to = t(`nodePerm.simple.reach.${target}`);
      setPending({ kind: 'reach', reach: target, message: reach === 'custom' ? t('nodePerm.simple.overwriteReach', { to }) : t('nodePerm.simple.narrowConfirm', { to }) });
      return;
    }
    void applyReach(target);
  };
  const confirmPending = () => {
    const p = pending;
    setPending(null);
    if (!p || busy) return;
    if (p.kind === 'role') void applyRole(p.role, p.deptId);
    else void applyReach(p.reach);
  };

  // Wrap by the width of this pane, not the app window (sidebar, split view and large type).
  const panel = {
    flexBasis: 348 * uiScale().fontMultiplier, flexGrow: 1, flexShrink: 1, minWidth: 0,
    padding: spacing.md, backgroundColor: colors.card, borderRadius: radius.surface,
  } as const;
  const roleDisabled = (role: NodeRole): string | null =>
    (role === 'dept' || role === 'network') && !grantsSupported ? t('nodePerm.simple.noGrants')
      : role === 'dept' && depts.length === 0 ? t('nodePerm.simple.noDeptChoice') : null;
  const reachDisabled = (r: NodeReach): string | null =>
    r === 'dept' && !nodeDept ? t('nodePerm.simple.noDept')
      : (r === 'dept' || r === 'owner') && !owner ? t('nodePerm.simple.ownerUnavailable') : null;

  const reachDescription = (r: NodeReach, why: string | null) => {
    if (!owner && nodeDept) {
      if (r === 'owner') return t('nodePerm.simple.noOwner');
      if (r === 'dept') return t('nodePerm.simple.reach.dept.desc');
    }
    return why ?? t(`nodePerm.simple.reach.${r}.desc`, { owner: ownerName || t('nodePerm.simple.reach.ownerFallback') });
  };

  const heading = (kind: 'role' | 'reach') => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.sm, paddingTop: 4, paddingBottom: spacing.md }}>
      <Ionicons name={kind === 'role' ? 'shield-checkmark-outline' : 'chatbubbles-outline'} size={18} color={colors.textSecondary} />
      <Text accessibilityRole="header" testID={`node-perm-simple-${kind}-title`}
        style={{ flex: 1, color: colors.text, fontSize: typeScale.title, lineHeight: 22, fontWeight: weight.strong }}>
        {t(`nodePerm.simple.${kind}Title`)}
      </Text>
      {saving === kind ? <ActivityIndicator size="small" color={colors.accent} /> : null}
      {saved === kind ? <Text accessibilityLiveRegion="polite" testID={`node-perm-simple-${kind}-title-saved`}
        style={{ color: colors.running, fontSize: typeScale.small }}>{t('nodePerm.simple.saved')}</Text> : null}
    </View>
  );
  const confirm = pending ? (
    <View key={pending.message} testID="node-perm-simple-confirm" tabIndex={-1} ref={revealPrompt} collapsable={false}
      accessibilityLabel={pending.message} style={{ padding: spacing.md, borderRadius: radius.control, backgroundColor: colors.subtleFill, gap: spacing.sm }}>
      <Text accessibilityLiveRegion="polite" style={{ color: colors.text, fontSize: typeScale.body, lineHeight: 20 }}>{pending.message}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, justifyContent: 'flex-end' }}>
        <Pressable accessibilityRole="button" testID="node-perm-simple-confirm-cancel" onPress={() => setPending(null)}
          style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.md }}>
          <Text style={{ color: colors.textSecondary, fontSize: typeScale.body }}>{t('nodePerm.simple.cancel')}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" testID="node-perm-simple-confirm-ok" disabled={busy} onPress={confirmPending}
          style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.lg, borderRadius: radius.control, backgroundColor: colors.accent }}>
          <Text style={{ color: colors.onAccent, fontSize: typeScale.body, fontWeight: weight.strong }}>{t('nodePerm.simple.confirm')}</Text>
        </Pressable>
      </View>
    </View>
  ) : null;

  return (
    <View testID="node-perm-simple" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md }}>
      <View style={panel} testID="node-perm-role-panel">
        {heading('role')}
        {loadFailed ? (
          <View style={{ alignItems: 'center', padding: spacing.lg }}>
            <Text accessibilityRole="alert" style={{ fontSize: typeScale.body, color: colors.textSecondary }}>{t('nodePerm.simple.loadFailed')}</Text>
            <Pressable accessibilityRole="button" testID="node-perm-grants-retry" onPress={() => setAttempt(n => n + 1)}
              style={{ minHeight: 44, paddingHorizontal: spacing.lg, justifyContent: 'center' }}>
              <Text style={{ color: colors.accent, fontSize: typeScale.body, fontWeight: weight.strong }}>{t('nodePerm.simple.retry')}</Text>
            </Pressable>
          </View>
        ) : roleState === null ? <ActivityIndicator size="small" color={colors.accent} /> : (
          <View accessibilityRole="radiogroup" accessibilityLabel={t('nodePerm.simple.roleTitle')}>
            {(['readonly', 'member', 'dept', 'network'] as const).map(role => {
              const on = roleState.role === role;
              const why = roleDisabled(role);
              return (
                <Fragment key={role}>
                  <Choice testID={`node-perm-role-${role}`} on={on} busy={busy} reason={why}
                    title={role === 'dept' && on && roleState.deptId ? `${t('nodePerm.simple.role.dept')} · ${deptName(roleState.deptId)}` : t(`nodePerm.simple.role.${role}`)}
                    desc={why ?? t(`nodePerm.simple.role.${role}.desc`)}
                    expanded={role === 'dept' && !why ? deptPick : undefined} onPress={() => chooseRole(role)} />
                  {role === 'dept' && deptPick && !why ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, padding: spacing.sm }} testID="node-perm-role-dept-picker"
                      accessibilityRole="radiogroup" accessibilityLabel={t('nodePerm.simple.pickDept')}>
                      {depts.map(d => {
                        const sel = on && roleState.deptId === d.id;
                        return (
                          <Pressable key={d.id} accessibilityRole="radio" accessibilityState={{ checked: sel, disabled: busy }} aria-checked={sel} disabled={busy}
                            testID={`node-perm-role-dept-${d.id}`} onPress={() => chooseRole('dept', d.id)}
                            style={{ minHeight: 44, maxWidth: '100%', justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.control,
                              borderWidth: 1, borderColor: sel ? colors.accent : colors.border, backgroundColor: sel ? colors.tonalBg : 'transparent' }}>
                            <Text style={{ color: sel ? colors.accent : colors.text, fontSize: typeScale.body }}>{d.path}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  ) : null}
                </Fragment>
              );
            })}
            {roleState.role === 'custom' ? <Choice testID="node-perm-role-custom" on busy title={t('nodePerm.simple.role.custom')} desc={t('nodePerm.simple.role.custom.desc')} /> : null}
          </View>
        )}
        {pending?.kind === 'role' ? confirm : null}
      </View>
      <View style={panel} testID="node-perm-reach-panel">
        {heading('reach')}
        <View accessibilityRole="radiogroup" accessibilityLabel={t('nodePerm.simple.reachTitle')}>
          {(['all', 'dept', 'owner'] as const).map(r => {
            const why = reachDisabled(r);
            return (
              <Choice key={r} testID={`node-perm-reach-${r}`} on={reach === r} busy={busy} reason={why}
                title={t(`nodePerm.simple.reach.${r}`)}
                desc={reachDescription(r, why)}
                onPress={() => chooseReach(r)} />
            );
          })}
        </View>
        {pending?.kind === 'reach' ? confirm : null}
        <Choice testID="node-perm-reach-custom" action on={reach === 'custom'} busy={busy}
          title={t('nodePerm.simple.reach.custom')} desc={t('nodePerm.simple.reach.custom.desc')}
          onPress={() => { resetPrompt(); setDeptPick(false); onEditInbox(); }} />
      </View>
      {error ? <Text accessibilityRole="alert" testID="node-perm-simple-error"
        style={{ width: '100%', color: colors.failed, fontSize: typeScale.body, lineHeight: 20 }}>{error}</Text> : null}
    </View>
  );
}

function Choice({ testID, on, busy, reason, expanded, title, desc, onPress, action }: {
  testID: string; on: boolean; busy: boolean; reason?: string | null; expanded?: boolean;
  title: string; desc: string; onPress?: () => void; action?: boolean;
}) {
  const colors = nodePermissionColors();
  const disabled = !!reason || busy;
  return (
    <Pressable testID={testID} accessibilityRole={action ? 'button' : 'radio'}
      accessibilityState={action ? { selected: on, disabled } : { checked: on, disabled, expanded }}
      accessibilityLabel={title + ', ' + desc} accessibilityHint={reason && reason !== desc ? reason : undefined}
      aria-checked={action ? undefined : on} disabled={disabled} onPress={onPress}
      style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => ({
        flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 52,
        paddingHorizontal: spacing.md, paddingVertical: 6, borderRadius: radius.control,
        backgroundColor: on ? colors.tonalBg : (hovered || pressed) && !disabled ? colors.rowHover : 'transparent',
      })}>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={{ flexShrink: 1, minWidth: 0, color: on ? colors.accent : reason ? colors.textMuted : colors.text, fontSize: typeScale.body, lineHeight: 20, fontWeight: weight.strong }}>{title}</Text>
          {expanded !== undefined ? <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={14} color={colors.textMuted} /> : null}
        </View>
        <Text style={{ color: reason ? colors.textMuted : colors.textSecondary, fontSize: typeScale.small, lineHeight: 18 }}>{desc}</Text>
      </View>
      {on ? <Ionicons name="checkmark-circle" size={20} color={colors.accent} />
        : reason ? <Ionicons name="lock-closed-outline" size={16} color={colors.textMuted} />
          : action ? null : <View style={{ width: 16, height: 16, marginHorizontal: 2, borderRadius: radius.pill, borderWidth: 1.5, borderColor: colors.switchTrackOff }} />}
      {action ? <Ionicons name="chevron-forward" size={16} color={colors.textMuted} /> : null}
    </Pressable>
  );
}
