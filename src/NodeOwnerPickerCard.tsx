// #7047 —— 节点详情「权限」分区的「人类负责人」展示与指派卡片。
// 仅在 Hub 宣告 `node_owner_assign` 能力且当前登录人为网络 owner/admin 时展示编辑入口；
// 支持选择同网非只读成员（owner / admin / member）、搜索与清除负责人（null）。
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import HumanAvatar from './HumanAvatar';
import { putNodeOwner, type HubConfig } from './api';
import type { Human } from './human-dm';
import type { NetworkMember } from './user-admin';
import {
  NODE_OWNER_SEARCH_THRESHOLD,
  assignableOwnerMembers,
  filterOwnerChoices,
  isAssignableOwnerRole,
  ownerAssignErrorText,
  resolveCurrentOwnerDisplay,
  type OwnerMemberChoice,
} from './node-owner-model';
import { useTranslation } from './i18n-react';
import './i18n-node-permissions';
import { nodePermissionColors } from './node-permission-colors';
import { radius, spacing, type as typeScale, weight } from './theme';

export default function NodeOwnerPickerCard({
  cfg,
  nodeId,
  ownerUserId,
  humans,
  members,
  membersLoading,
  membersFailed,
  onRetryMembers,
  canEdit,
  compact,
  onOwnerChanged,
}: {
  cfg: HubConfig;
  nodeId: string;
  ownerUserId: string | null | undefined;
  humans: readonly Human[];
  members: readonly NetworkMember[];
  membersLoading: boolean;
  membersFailed: boolean;
  onRetryMembers?: () => void;
  canEdit: boolean;
  compact: boolean;
  onOwnerChanged: (nextOwnerUserId: string | null) => void;
}) {
  const colors = nodePermissionColors();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setOpen(false);
    setQuery('');
    setError('');
    setSaved(false);
  }, [nodeId]);

  useEffect(() => {
    if (!canEdit && open) setOpen(false);
  }, [canEdit, open]);

  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), 2200);
    return () => clearTimeout(timer);
  }, [saved]);

  const currentOwner = useMemo(
    () => resolveCurrentOwnerDisplay(ownerUserId, humans, members),
    [ownerUserId, humans, members],
  );
  const choices = useMemo(
    () => assignableOwnerMembers(members, humans),
    [members, humans],
  );
  const filtered = useMemo(
    () => filterOwnerChoices(choices, query),
    [choices, query],
  );

  const roleLabel = (role?: string): string => {
    if (!isAssignableOwnerRole(role)) return '';
    return t(`nodePerm.owner.role.${role}`);
  };

  const submitOwner = async (nextOwnerId: string | null) => {
    if (busy || !canEdit) return;
    const normalizedCurrent = (ownerUserId ?? '').trim() || null;
    if (nextOwnerId === normalizedCurrent) {
      setOpen(false);
      return;
    }
    setBusy(true);
    setError('');
    setSaved(false);
    const res = await putNodeOwner(cfg, nodeId, nextOwnerId);
    setBusy(false);
    if (!res.ok) {
      setError(ownerAssignErrorText(res));
      return;
    }
    onOwnerChanged(res.owner_user_id);
    setOpen(false);
    setQuery('');
    setSaved(true);
  };

  const displayName = currentOwner ? (currentOwner.display_name?.trim() || currentOwner.username) : '';
  const showHandle = Boolean(currentOwner && currentOwner.display_name?.trim() && currentOwner.display_name.trim() !== currentOwner.username);
  const currentRole = currentOwner?.role ? roleLabel(currentOwner.role) : '';

  return (
    <View
      testID="node-owner-card"
      style={{
        backgroundColor: colors.card,
        borderRadius: radius.surface,
        padding: spacing.lg,
        gap: spacing.sm,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1, minWidth: 0 }}>
          <Text testID="node-owner-title" style={{ color: colors.text, fontSize: typeScale.body, fontWeight: weight.strong }}>
            {t('nodePerm.owner.title')}
          </Text>
          {saved ? (
            <Text accessibilityLiveRegion="polite" testID="node-owner-saved" style={{ color: colors.running, fontSize: typeScale.small }}>
              {t('nodePerm.simple.saved')}
            </Text>
          ) : null}
        </View>
        {canEdit ? (
          <Pressable
            testID="node-owner-edit-toggle"
            accessibilityRole="button"
            accessibilityState={{ expanded: open, disabled: busy }}
            disabled={busy}
            onPress={() => { setError(''); setOpen(v => !v); }}
            style={({ pressed, hovered }: any) => ({
              minHeight: compact ? 44 : 30,
              paddingHorizontal: spacing.md,
              borderRadius: radius.pill,
              borderWidth: 1,
              borderColor: open ? colors.accent : colors.border,
              backgroundColor: pressed || hovered ? colors.rowHover : 'transparent',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              opacity: busy ? 0.5 : 1,
            })}
          >
            <Text style={{ color: colors.accent, fontSize: typeScale.small, fontWeight: weight.strong }}>
              {open ? t('nodePerm.owner.close') : currentOwner ? t('nodePerm.owner.change') : t('nodePerm.owner.assign')}
            </Text>
            <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={13} color={colors.accent} />
          </Pressable>
        ) : null}
      </View>

      <View testID="node-owner-current" style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minWidth: 0 }}>
        {currentOwner ? (
          <>
            <HumanAvatar hubUrl={cfg.serverUrl} token={cfg.token} person={currentOwner} size={28} />
            <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 6, rowGap: 2 }}>
              <Text numberOfLines={1} style={{ color: colors.text, fontSize: typeScale.body, fontWeight: weight.strong, flexShrink: 1 }}>
                {displayName}
              </Text>
              {showHandle ? (
                <Text numberOfLines={1} style={{ color: colors.textMuted, fontSize: typeScale.small }}>
                  @{currentOwner.username}
                </Text>
              ) : null}
              {currentRole ? (
                <View style={{ paddingHorizontal: 6, paddingVertical: 1, borderRadius: radius.pill, backgroundColor: colors.subtleFill }}>
                  <Text style={{ color: colors.textSecondary, fontSize: 11 }}>{currentRole}</Text>
                </View>
              ) : null}
            </View>
          </>
        ) : (
          <>
            <View style={{ width: 28, height: 28, borderRadius: radius.pill, backgroundColor: colors.subtleFill, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="person-outline" size={15} color={colors.textMuted} />
            </View>
            <Text style={{ color: colors.textMuted, fontSize: typeScale.body }}>
              {t('nodePerm.owner.unassigned')}
            </Text>
          </>
        )}
      </View>

      <Text testID="node-owner-hint" style={{ color: colors.textSecondary, fontSize: typeScale.small, lineHeight: 18 }}>
        {t('nodePerm.owner.hint')}
      </Text>

      {canEdit && open ? (
        <View
          testID="node-owner-picker"
          style={{
            marginTop: spacing.xs,
            paddingTop: spacing.sm,
            borderTopWidth: 1,
            borderTopColor: colors.border,
            gap: spacing.sm,
          }}
        >
          {choices.length >= NODE_OWNER_SEARCH_THRESHOLD ? (
            <TextInput
              testID="node-owner-search"
              value={query}
              onChangeText={setQuery}
              placeholder={t('nodePerm.owner.searchPlaceholder')}
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={{
                color: colors.text,
                fontSize: typeScale.small,
                backgroundColor: colors.inputBg,
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: radius.control,
                paddingHorizontal: spacing.sm,
                paddingVertical: compact ? 8 : 6,
                minHeight: compact ? 40 : 34,
              }}
            />
          ) : null}

          {membersLoading && choices.length === 0 ? (
            <ActivityIndicator size="small" color={colors.accent} style={{ alignSelf: 'flex-start' }} />
          ) : membersFailed && choices.length === 0 ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' }}>
              <Text style={{ color: colors.failed, fontSize: typeScale.small }}>{t('nodePerm.owner.loadFailed')}</Text>
              {onRetryMembers ? (
                <Pressable accessibilityRole="button" testID="node-owner-retry-members" onPress={onRetryMembers}>
                  <Text style={{ color: colors.accent, fontSize: typeScale.small, fontWeight: weight.strong }}>{t('nodePerm.owner.retry')}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : filtered.length === 0 ? (
            <Text style={{ color: colors.textMuted, fontSize: typeScale.small }}>
              {choices.length === 0 ? t('nodePerm.owner.empty') : t('nodePerm.owner.noMatch')}
            </Text>
          ) : (
            <ScrollView style={{ maxHeight: 240 }} nestedScrollEnabled contentContainerStyle={{ gap: 6 }}>
              {filtered.map((m: OwnerMemberChoice) => {
                const selected = currentOwner?.user_id === m.user_id;
                const name = m.display_name?.trim() || m.username;
                const sub = m.display_name?.trim() && m.display_name.trim() !== m.username ? `@${m.username}` : '';
                return (
                  <Pressable
                    key={m.user_id}
                    testID={`node-owner-option-${m.user_id}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected, disabled: busy }}
                    disabled={busy}
                    onPress={() => void submitOwner(m.user_id)}
                    style={({ pressed, hovered }: any) => ({
                      minHeight: compact ? 46 : 40,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: spacing.sm,
                      paddingHorizontal: spacing.sm,
                      paddingVertical: 6,
                      borderRadius: radius.control,
                      borderWidth: 1,
                      borderColor: selected ? colors.accent : colors.border,
                      backgroundColor: selected ? colors.tonalBg : (pressed || hovered) ? colors.rowHover : 'transparent',
                      opacity: busy ? 0.6 : 1,
                    })}
                  >
                    <HumanAvatar hubUrl={cfg.serverUrl} token={cfg.token} person={m} size={24} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={{ color: colors.text, fontSize: typeScale.small, fontWeight: selected ? weight.strong : weight.regular }}>
                        {name}
                      </Text>
                      {sub ? (
                        <Text numberOfLines={1} style={{ color: colors.textMuted, fontSize: 11 }}>{sub}</Text>
                      ) : null}
                    </View>
                    <View style={{ paddingHorizontal: 6, paddingVertical: 1, borderRadius: radius.pill, backgroundColor: colors.subtleFill }}>
                      <Text style={{ color: colors.textSecondary, fontSize: 11 }}>{roleLabel(m.role)}</Text>
                    </View>
                    {selected ? <Ionicons name="checkmark" size={16} color={colors.accent} /> : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          )}

          {currentOwner ? (
            <Pressable
              testID="node-owner-clear"
              accessibilityRole="button"
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={() => void submitOwner(null)}
              style={({ pressed, hovered }: any) => ({
                alignSelf: 'flex-start',
                minHeight: compact ? 44 : 32,
                paddingHorizontal: spacing.sm,
                borderRadius: radius.control,
                justifyContent: 'center',
                backgroundColor: pressed || hovered ? colors.rowHover : 'transparent',
                opacity: busy ? 0.5 : 1,
              })}
            >
              <Text style={{ color: colors.failed, fontSize: typeScale.small }}>
                {t('nodePerm.owner.clear')}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {busy ? <ActivityIndicator size="small" color={colors.accent} style={{ alignSelf: 'flex-start' }} /> : null}
      {error ? (
        <Text testID="node-owner-error" style={{ color: colors.failed, fontSize: typeScale.small, lineHeight: 18 }}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}
