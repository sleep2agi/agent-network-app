import { useLayoutEffect, useRef, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-scoped-secrets';
import { colors, mixHex, radius, spacing, type } from './theme';
import type { MergedSecretKey } from './scoped-secrets';

const PREVIEW_SIZE = 8;
const mono = Platform.OS === 'ios' ? 'Menlo' : 'monospace';

type Props = {
  items: MergedSecretKey[];
  node: boolean;
  compact: boolean;
  disabled: boolean;
  deleting: string | null;
  onRequestDelete: (key: string | null) => void;
  onConfirmDelete: (item: MergedSecretKey) => void;
};

/** Only names and their source reach this list. Inherited keys have no delete action. */
export default function ScopedSecretList({ items, node, compact, disabled, deleting, onRequestDelete, onConfirmDelete }: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [focused, setFocused] = useState(false);
  const cancelButton = useRef<View>(null);
  const restoreFocus = useRef<string | null>(null);
  // The initiating button unmounts during review. A second Enter must never confirm deletion.
  useLayoutEffect(() => {
    if (deleting && Platform.OS === 'web') cancelButton.current?.focus();
  }, [deleting]);
  const cancelDelete = () => {
    if (Platform.OS === 'web') restoreFocus.current = deleting;
    onRequestDelete(null);
  };
  const searchable = items.length > PREVIEW_SIZE;
  useLayoutEffect(() => {
    if (!searchable) {
      setQuery('');
      setExpanded(false);
    }
  }, [searchable]);
  const filter = searchable ? query.trim().toUpperCase() : '';
  const matches = filter ? items.filter(item => item.key.includes(filter)) : items;
  const visible = expanded ? matches : matches.slice(0, PREVIEW_SIZE);
  const label = { color: colors.textSecondary, fontWeight: '500', fontSize: type.small } as const;
  const source = { width: 156, alignItems: 'flex-start' } as const;
  const action = { width: 84, alignItems: 'flex-end' } as const;
  const inset = compact ? spacing.md : spacing.lg;
  const updateQuery = (next: string) => {
    onRequestDelete(null);
    setQuery(next);
    setExpanded(false);
  };

  return (
    <View testID="scoped-secret-list" style={{ borderWidth: 1, borderColor: colors.border, borderRadius: radius.control, backgroundColor: colors.card, overflow: 'hidden' }}>
      {searchable ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: inset,
          borderBottomWidth: 1, borderColor: focused ? colors.accent : colors.border }}>
          <Ionicons name="search-outline" size={16} color={colors.textSecondary} />
          <TextInput testID="scoped-secret-search" accessibilityLabel={t('scopedSecrets.search')}
            onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
            value={query} onChangeText={updateQuery} autoCorrect={false} autoCapitalize="none"
            onKeyPress={e => { if (e.nativeEvent.key === 'Escape') updateQuery(''); }}
            placeholder={t('scopedSecrets.search')} placeholderTextColor={colors.textMuted}
            style={{ flex: 1, minWidth: 0, minHeight: 44, fontSize: type.body, color: colors.text }} />
          {query ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t('scopedSecrets.clearSearch')} hitSlop={8}
              onPress={() => updateQuery('')} style={{ padding: spacing.xs }}>
              <Ionicons name="close-circle" size={18} color={colors.textMuted} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {!visible.length ? (
        <Text style={{ fontSize: type.body, color: colors.textSecondary, padding: spacing.lg }}>
          {t(filter ? 'scopedSecrets.noMatch' : 'scopedSecrets.empty')}
        </Text>
      ) : !compact ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: inset, paddingVertical: spacing.sm, backgroundColor: colors.subtleFill }}>
          <Text style={[label, { flex: 1 }]}>{t('scopedSecrets.keyName')}</Text>
          <View style={source}><Text style={label}>{t('scopedSecrets.origin')}</Text></View>
          <View style={action}><Text style={[label, { paddingRight: spacing.sm }]}>{t('scopedSecrets.action')}</Text></View>
        </View>
      ) : null}
      {visible.map((item, index) => {
        const own = item.source === (node ? 'node' : 'daemon');
        const confirming = own && deleting === item.key;
        const sourceLabel = t(item.source === 'node' ? 'scopedSecrets.sourceNode' : node ? 'scopedSecrets.sourceDaemon' : 'scopedSecrets.sourceOwnDaemon');
        return (
          <View key={item.key} testID={`scoped-secret-row-${item.key}`}
            style={{ paddingHorizontal: inset, borderTopWidth: index === 0 ? 0 : 1, borderColor: colors.border,
              backgroundColor: confirming ? mixHex(colors.card, colors.failed, 0.06) : undefined }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: compact ? 60 : 44, gap: spacing.sm }}>
              <View style={{ flex: 1, minWidth: 0, paddingVertical: spacing.sm, gap: 2 }}>
                <Text selectable style={{ color: colors.text, fontFamily: mono, fontSize: 13, lineHeight: 19 }}>{item.key}</Text>
                {compact ? <Text style={{ color: colors.textSecondary, fontSize: type.small }}>{sourceLabel}</Text> : null}
              </View>
              {!compact ? (
                <View style={source}>
                  <View style={{ flexDirection: 'row', gap: 5, alignItems: 'center', maxWidth: '100%' }}>
                    <Ionicons name={item.source === 'node' ? 'cube-outline' : 'desktop-outline'} size={14} color={colors.textSecondary} />
                    <Text style={{ flexShrink: 1, color: colors.textSecondary, fontSize: type.small }}>{sourceLabel}</Text>
                  </View>
                </View>
              ) : null}
              <View style={compact ? { width: 44, alignItems: 'center' } : action}>
                {!own ? (
                  <Text style={[label, !compact && { paddingRight: spacing.sm }]}>{t('scopedSecrets.readOnly')}</Text>
                ) : confirming ? null : (
                  <Pressable testID={`scoped-secret-delete-${item.key}`} accessibilityRole="button"
                    ref={button => {
                      if (button && restoreFocus.current === item.key) {
                        restoreFocus.current = null;
                        button.focus();
                      }
                    }}
                    accessibilityLabel={t('scopedSecrets.deleteName', { name: item.key })} disabled={disabled}
                    onPress={() => onRequestDelete(item.key)}
                    style={({ pressed, hovered }: any) => ({
                      flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs,
                      minHeight: compact ? 44 : 32, minWidth: 44, paddingHorizontal: spacing.sm, borderRadius: radius.item,
                      backgroundColor: hovered || pressed ? mixHex(colors.card, colors.failed, 0.09) : undefined,
                      opacity: disabled ? 0.45 : 1,
                    })}>
                    {({ pressed, hovered }: any) => {
                      const color = pressed || hovered ? colors.failed : colors.textSecondary;
                      return <>
                        <Ionicons name="trash-outline" size={compact ? 17 : 14} color={color} />
                        {!compact ? <Text style={{ fontSize: type.small, color }}>{t('scopedSecrets.remove')}</Text> : null}
                      </>;
                    }}
                  </Pressable>
                )}
              </View>
            </View>
            {confirming ? (
              <View testID="scoped-secret-confirm-row"
                {...(Platform.OS === 'web' ? {
                  onKeyDown: (event: KeyboardEvent) => {
                    if (event.key !== 'Escape') return;
                    event.preventDefault();
                    event.stopPropagation();
                    cancelDelete();
                  },
                } : {})}
                style={{ flexDirection: compact ? 'column' : 'row', alignItems: compact ? 'stretch' : 'center',
                paddingBottom: spacing.md, gap: spacing.sm }}>
                <Text accessibilityLiveRegion="polite" style={{ flexGrow: 1, flexShrink: 1, color: colors.text, fontSize: type.body }}>
                  {t(node ? 'scopedSecrets.deleteNodePrompt' : 'scopedSecrets.deleteMachinePrompt')}
                </Text>
                <View style={{ flexDirection: 'row', gap: spacing.sm, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                  <Pressable ref={cancelButton} testID="scoped-secret-cancel-delete" accessibilityRole="button" onPress={cancelDelete}
                    style={{ paddingHorizontal: spacing.md, minHeight: compact ? 44 : 34, justifyContent: 'center' }}>
                    <Text style={{ color: colors.textSecondary, fontSize: type.body }}>{t('scopedSecrets.cancel')}</Text>
                  </Pressable>
                  <Pressable testID="scoped-secret-confirm-delete" accessibilityRole="button" disabled={disabled}
                    accessibilityLabel={t('scopedSecrets.confirmDelete') + ' ' + item.key}
                    onPress={() => onConfirmDelete(item)}
                    style={({ pressed }) => ({ paddingHorizontal: spacing.md, minHeight: compact ? 44 : 34, justifyContent: 'center',
                      borderRadius: radius.item, borderWidth: 1, borderColor: colors.failed, backgroundColor: colors.card, opacity: disabled ? 0.45 : pressed ? 0.7 : 1 })}>
                    <Text style={{ color: colors.failed, fontSize: type.body, fontWeight: '600' }}>{t('scopedSecrets.confirmDelete')}</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}
          </View>
        );
      })}
      {matches.length > PREVIEW_SIZE ? (
        <Pressable testID="scoped-secret-show-all" accessibilityRole="button" accessibilityState={{ expanded }} aria-expanded={expanded}
          onPress={() => { onRequestDelete(null); setExpanded(v => !v); }}
          style={{ minHeight: 44, borderTopWidth: 1, borderColor: colors.border, flexDirection: 'row', gap: spacing.xs, justifyContent: 'center', alignItems: 'center' }}>
          <Text style={{ fontSize: type.body, color: colors.accent }}>{t(expanded ? 'scopedSecrets.showLess' : 'scopedSecrets.showMore', { count: matches.length })}</Text>
          <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={14} color={colors.accent} />
        </Pressable>
      ) : null}
    </View>
  );
}
