// #7052 —— 「聊天信息」首屏「人类负责人」弹窗选择器（复用 DialogFrame 与 #7047 node-owner-model / putNodeOwner）。
// 列出当前网络中的全部非只读成员（owner / admin / member），支持 ≥6 人搜索与「清除负责人（null）」。
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, View } from 'react-native';
import DialogFrame from './DialogFrame';
import HumanAvatar from './HumanAvatar';
import { Ionicons } from './icons';
import { Text, TextInput } from './ui-text';
import { putNodeOwner, type HubConfig } from './api';
import { fetchNetworkMembers } from './user-admin-api';
import type { Human } from './human-dm';
import type { NetworkMember } from './user-admin';
import {
  NODE_OWNER_SEARCH_THRESHOLD,
  assignableOwnerMembers,
  filterOwnerChoices,
  isAssignableOwnerRole,
  ownerAssignErrorText,
  type OwnerMemberChoice,
} from './node-owner-model';
import { useTranslation } from './i18n-react';
import './i18n-node-permissions';
import { colors, radius, spacing, type as typeScale, weight } from './theme';

export default function NodeOwnerPickerModal({
  cfg,
  networkId,
  nodeId,
  ownerUserId,
  humans,
  onClose,
  onSaved,
}: {
  cfg: HubConfig;
  networkId: string;
  nodeId: string;
  ownerUserId: string | null | undefined;
  humans: readonly Human[];
  onClose: () => void;
  onSaved: (nextOwnerUserId: string | null, displayLabel: string) => void;
}) {
  const { t } = useTranslation();
  const [members, setMembers] = useState<NetworkMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!networkId) {
      setMembers([]);
      setLoading(false);
      setLoadFailed(true);
      return;
    }
    let alive = true;
    setLoading(true);
    setLoadFailed(false);
    void fetchNetworkMembers(cfg, networkId)
      .then(list => { if (alive) { setMembers(list); setLoading(false); } })
      .catch(() => { if (alive) { setMembers([]); setLoading(false); setLoadFailed(true); } });
    return () => { alive = false; };
  }, [cfg, networkId, retryTick]);

  const choices = useMemo(
    () => assignableOwnerMembers(members, humans),
    [members, humans],
  );
  const filtered = useMemo(
    () => filterOwnerChoices(choices, query),
    [choices, query],
  );

  const normalizedCurrent = (ownerUserId ?? '').trim() || null;

  const roleLabel = (role?: string): string => {
    if (!isAssignableOwnerRole(role)) return '';
    return t(`nodePerm.owner.role.${role}`);
  };

  const submitOwner = async (nextOwnerId: string | null, chosen?: OwnerMemberChoice) => {
    if (busy) return;
    if (nextOwnerId === normalizedCurrent) {
      onClose();
      return;
    }
    setBusy(true);
    setError('');
    const scopedCfg = networkId && networkId !== cfg.networkId ? { ...cfg, networkId } : cfg;
    const res = await putNodeOwner(scopedCfg, nodeId, nextOwnerId);
    setBusy(false);
    if (!res.ok) {
      setError(ownerAssignErrorText(res));
      return;
    }
    const nextLabel = res.owner_user_id
      ? (chosen?.display_name?.trim() || chosen?.username || res.owner_user_id)
      : t('nodePerm.owner.unassigned');
    onSaved(res.owner_user_id, nextLabel);
  };

  const footer = normalizedCurrent ? (
    <Pressable
      testID="node-owner-modal-clear"
      accessibilityRole="button"
      accessibilityState={{ disabled: busy }}
      disabled={busy}
      onPress={() => void submitOwner(null)}
      style={({ pressed, hovered }: any) => ({
        minHeight: 40,
        paddingHorizontal: spacing.md,
        borderRadius: radius.control,
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: pressed || hovered ? colors.rowHover : 'transparent',
        opacity: busy ? 0.5 : 1,
      })}
    >
      <Text style={{ color: colors.failed, fontSize: typeScale.body, fontWeight: weight.strong }}>
        {t('nodePerm.owner.clear')}
      </Text>
    </Pressable>
  ) : undefined;

  return (
    <DialogFrame
      title={t('nodePerm.owner.title')}
      subtitle={t('nodePerm.owner.hint')}
      closeLabel={t('nodePerm.owner.close')}
      onClose={onClose}
      footer={footer}
      scroll={false}
      maxWidth={460}
      testID="node-owner-picker-modal"
    >
      {choices.length >= NODE_OWNER_SEARCH_THRESHOLD ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: radius.control,
            backgroundColor: colors.inputBg,
            paddingHorizontal: spacing.sm,
            marginBottom: spacing.sm,
          }}
        >
          <Ionicons name="search-outline" size={16} color={colors.textMuted} />
          <TextInput
            testID="node-owner-modal-search"
            value={query}
            onChangeText={setQuery}
            placeholder={t('nodePerm.owner.searchPlaceholder')}
            accessibilityLabel={t('nodePerm.owner.searchPlaceholder')}
            placeholderTextColor={colors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            style={{
              flex: 1,
              minHeight: 38,
              color: colors.text,
              fontSize: typeScale.small,
              paddingVertical: 6,
            }}
          />
        </View>
      ) : null}

      {loading && choices.length === 0 ? (
        <View style={{ paddingVertical: spacing.xl, alignItems: 'center' }}>
          <ActivityIndicator size="small" color={colors.accent} />
        </View>
      ) : loadFailed && choices.length === 0 ? (
        <View style={{ paddingVertical: spacing.lg, gap: spacing.sm, alignItems: 'flex-start' }}>
          <Text style={{ color: colors.failed, fontSize: typeScale.small }}>{t('nodePerm.owner.loadFailed')}</Text>
          <Pressable
            accessibilityRole="button"
            testID="node-owner-modal-retry"
            onPress={() => setRetryTick(v => v + 1)}
          >
            <Text style={{ color: colors.accent, fontSize: typeScale.small, fontWeight: weight.strong }}>
              {t('nodePerm.owner.retry')}
            </Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={item => item.user_id}
          style={{ flexGrow: 0, flexShrink: 1, maxHeight: 340 }}
          contentContainerStyle={{ gap: 6 }}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => {
            const selected = normalizedCurrent === item.user_id;
            const name = item.display_name?.trim() || item.username;
            const sub = item.display_name?.trim() && item.display_name.trim() !== item.username ? `@${item.username}` : '';
            return (
              <Pressable
                testID={`node-owner-modal-option-${item.user_id}`}
                accessibilityRole="button"
                accessibilityState={{ selected, disabled: busy }}
                disabled={busy}
                onPress={() => void submitOwner(item.user_id, item)}
                style={({ pressed, hovered }: any) => ({
                  minHeight: 46,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: spacing.sm,
                  paddingHorizontal: spacing.md,
                  paddingVertical: 8,
                  borderRadius: radius.control,
                  borderWidth: 1,
                  borderColor: selected ? colors.accent : colors.border,
                  backgroundColor: selected ? colors.tonalBg : (pressed || hovered) ? colors.rowHover : 'transparent',
                  opacity: busy ? 0.6 : 1,
                })}
              >
                <HumanAvatar hubUrl={cfg.serverUrl} token={cfg.token} person={item} size={28} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text numberOfLines={1} style={{ color: colors.text, fontSize: typeScale.body, fontWeight: selected ? weight.strong : weight.regular }}>
                    {name}
                  </Text>
                  {sub ? (
                    <Text numberOfLines={1} style={{ color: colors.textMuted, fontSize: typeScale.small }}>{sub}</Text>
                  ) : null}
                </View>
                <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: colors.subtleFill }}>
                  <Text style={{ color: colors.textSecondary, fontSize: 11 }}>{roleLabel(item.role)}</Text>
                </View>
                {selected ? <Ionicons name="checkmark" size={16} color={colors.accent} /> : null}
              </Pressable>
            );
          }}
          ListEmptyComponent={(
            <Text style={{ color: colors.textMuted, fontSize: typeScale.small, paddingVertical: spacing.lg }}>
              {choices.length === 0 ? t('nodePerm.owner.empty') : t('nodePerm.owner.noMatch')}
            </Text>
          )}
        />
      )}

      {busy ? <ActivityIndicator size="small" color={colors.accent} style={{ marginTop: spacing.sm, alignSelf: 'flex-start' }} /> : null}
      {error ? (
        <Text testID="node-owner-modal-error" style={{ color: colors.failed, fontSize: typeScale.small, lineHeight: 18, marginTop: spacing.sm }}>
          {error}
        </Text>
      ) : null}
    </DialogFrame>
  );
}
