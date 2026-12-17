import { useMemo, useState, type Ref } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, View } from 'react-native';
import DialogFrame from './DialogFrame';
import { useTranslation } from './i18n-react';
import { Ionicons } from './icons';
import { confusableSecretGroups, confusableSecretName, normalizeSecretName } from './secret-name-hints';
import { colors, radius } from './theme';
import { Text, TextInput } from './ui-text';

type Props = {
  names: readonly string[] | null;
  value?: string;
  open: boolean;
  busy: boolean;
  refreshing: boolean;
  warnColor: string;
  triggerRef: Ref<View>;
  onChoose: (name: string) => void;
  onOpen: () => void;
  onClose: () => void;
  onRefresh: () => void;
};

// Keep the original identifier intact. Normalization is for discovery only.
export default function HubProviderSecretPicker(props: Props) {
  const { t } = useTranslation();
  const { value, names, open, busy, warnColor } = props;
  const [focused, setFocused] = useState(false);
  const missing = value && names !== null && !names.includes(value);
  const similar = value && names && !missing ? confusableSecretName(value, names) : null;
  return (
    <View style={{ gap: 6 }}>
      <Pressable testID="hub-provider-choose-secret" ref={props.triggerRef} accessibilityRole="button"
        accessibilityLabel={value ? t('hubProvider.changeKey') + ' · ' + value : t('hubProvider.pickSecret')}
        accessibilityState={{ disabled: busy, expanded: open }} disabled={busy}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onPress={props.onOpen}
        style={({ pressed }) => ({
          minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 12, paddingVertical: 9,
          backgroundColor: pressed ? colors.rowActive : colors.inputBg, borderRadius: radius.control,
          borderWidth: 1, borderColor: focused ? colors.accent : colors.border,
        })}>
        <Ionicons name="key-outline" size={17} color={colors.accent} />
        <Text style={{ flex: 1, fontSize: 14, fontWeight: '500', lineHeight: 20, color: colors.text }}>
          {value || t('hubProvider.pickSecret')}
        </Text>
        {value ? <Text style={{ color: colors.accent, fontSize: 13 }}>{t('hubProvider.changeKey')}</Text> : null}
        <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
      </Pressable>
      {missing || similar ? (
        <View testID="hub-provider-secret-selection-hint" style={{ flexDirection: 'row', gap: 6 }}>
          <Ionicons name="alert-circle-outline" size={16} color={warnColor} />
          <Text style={{ flex: 1, color: warnColor, fontSize: 12, lineHeight: 17 }}>
            {missing ? t('hubProvider.keyUnavailable') : t('hubProvider.similarSelection', { name: similar! })}
          </Text>
        </View>
      ) : null}
      {open ? <NamePicker {...props} /> : null}
    </View>
  );
}

function NamePicker({ names, value, busy, refreshing, warnColor, onClose, onRefresh, onChoose }: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [focus, setFocus] = useState<string | null>(null);
  const similar = useMemo(() => new Set(confusableSecretGroups(names ?? []).flat()), [names]);
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const normalized = normalizeSecretName(q);
    return (names ?? []).filter(name => name.toLowerCase().includes(q)
      || (normalized && normalizeSecretName(name).includes(normalized)));
  }, [names, query]);
  const locked = busy || refreshing;
  return (
    <DialogFrame title={t('hubProvider.pickSecret')} closeLabel={t('hubProvider.pickSecretClose')}
      onClose={onClose} scroll={false} trapFocus compact maxWidth={460} testID="hub-provider-key-dialog">
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <View style={{ flex: 1, flexDirection: 'row', gap: 7, alignItems: 'center', borderWidth: 1,
          borderColor: focus === 'search' ? colors.accent : colors.border, backgroundColor: colors.inputBg,
          ...(Platform.OS === 'web' && focus === 'search'
            ? { outlineStyle: 'solid', outlineWidth: 2, outlineOffset: 1, outlineColor: colors.accent } as object : {}),
          borderRadius: radius.control, paddingLeft: 11 }}>
          <Ionicons name="search-outline" size={17} color={colors.textSecondary} />
          <TextInput testID="hub-provider-secret-search" value={query} onChangeText={setQuery}
            onFocus={() => setFocus('search')} onBlur={() => setFocus(null)}
            accessibilityLabel={t('hubProvider.secretSearch')} placeholder={t('hubProvider.secretSearch')}
            placeholderTextColor={colors.textMuted} autoCorrect={false} autoCapitalize="none"
            autoComplete="off" returnKeyType="search"
            style={{ minHeight: 44, flex: 1, minWidth: 0, fontSize: 14, color: colors.text,
              ...(Platform.OS === 'web' ? { outlineStyle: 'none' } as object : {}) }} />
          {query ? (
            <Pressable onPress={() => setQuery('')} accessibilityRole="button" testID="hub-provider-secret-clear"
              accessibilityLabel={t('hubProvider.secretClear')} style={{ padding: 13 }}>
              <Ionicons name="close-circle" size={18} color={colors.textSecondary} />
            </Pressable>
          ) : null}
        </View>
        <Pressable testID="hub-provider-refresh-secrets" accessibilityRole="button"
          accessibilityLabel={t('hubProvider.refreshSecrets')} accessibilityState={{ disabled: locked, busy: refreshing }}
          disabled={locked} onPress={onRefresh}
          style={({ pressed }) => ({ width: 44, height: 44, alignItems: 'center', justifyContent: 'center',
            backgroundColor: pressed ? colors.rowActive : colors.tonalBg, borderRadius: radius.control })}>
          {refreshing ? <ActivityIndicator color={colors.accent} /> : <Ionicons name="refresh" size={18} color={colors.accent} />}
        </Pressable>
      </View>
      <ScrollView style={{ flexShrink: 1, maxHeight: 358 }} keyboardShouldPersistTaps="handled"
        testID="hub-provider-key-results">
        {results.some(name => similar.has(name)) ? (
          <View testID="hub-provider-secret-confusable" style={{ flexDirection: 'row', gap: 6, paddingBottom: 9 }}>
            <Ionicons name="alert-circle-outline" size={16} color={warnColor} />
            <Text style={{ flex: 1, fontSize: 12, lineHeight: 17, color: warnColor }}>{t('hubProvider.similarNames')}</Text>
          </View>
        ) : null}
        {results.length === 0 ? (
          <Text testID="hub-provider-no-matching-secret" style={{ color: colors.textSecondary, paddingVertical: 15,
            fontSize: 14, lineHeight: 20, textAlign: 'center' }}>
            {t(refreshing ? 'hubProvider.loading' : !names ? 'hubProvider.secretListError' : names.length ? 'hubProvider.secretNoMatch' : 'hubProvider.noSavedKeys')}
          </Text>
        ) : null}
        {results.map(name => {
          const selected = value === name;
          const flagged = similar.has(name);
          return (
            <Pressable key={name} testID={`hub-provider-secret-${name}`} accessibilityRole="button"
              accessibilityLabel={flagged ? name + ' · ' + t('hubProvider.similarName') : name}
              accessibilityState={{ selected, disabled: locked }} disabled={locked}
              onFocus={() => setFocus(name)} onBlur={() => setFocus(null)} onPress={() => onChoose(name)}
              style={({ pressed }) => ({
                flexDirection: 'row', gap: 9, paddingHorizontal: 9, paddingVertical: 9, minHeight: 48,
                alignItems: 'center', borderRadius: radius.control, borderWidth: 1,
                borderColor: focus === name ? colors.accent : 'transparent',
                backgroundColor: pressed ? colors.rowActive : selected ? colors.tonalBg : 'transparent',
              })}>
              <Ionicons name="key-outline" size={16}
                color={flagged ? warnColor : selected ? colors.accent : colors.textSecondary} />
              <Text style={{ flex: 1, minWidth: 0, fontSize: 14, lineHeight: 20,
                fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', color: selected ? colors.accent : colors.text }}>
                {name}
              </Text>
              {flagged && !selected ? <Ionicons name="alert-circle-outline" size={16} color={warnColor} /> : null}
              {selected ? <Ionicons name="checkmark" size={19} color={colors.accent} /> : null}
            </Pressable>
          );
        })}
      </ScrollView>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ flex: 1, fontSize: 12, lineHeight: 17, color: colors.textSecondary }}>{t('hubProvider.referenceHint')}</Text>
        {names ? <Text accessibilityLiveRegion="polite" style={{ color: colors.textSecondary, fontSize: 12 }}>
          {t('hubProvider.keyNamesCount', { count: results.length })}
        </Text> : null}
      </View>
    </DialogFrame>
  );
}
