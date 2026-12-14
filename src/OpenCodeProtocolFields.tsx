import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { HUB_PROTOCOL_LABELS } from './hub-provider-management';
import { useTranslation } from './i18n-react';
import './i18n-hub-provider-management';
import { Ionicons } from './icons';
import type { OpenCodeV2CustomProviderPackage } from './opencode-v2-provider-api';
import {
  CUSTOM_PROVIDER_PROTOCOLS, customProviderProtocol, customProviderRoute, OPENCODE_V2_CUSTOM_PACKAGE_OPTIONS,
} from './opencode-v2-provider-model';
import ProviderMark from './ProviderMark';
import { colors, radius, type, weight } from './theme';
import { Text, TextInput } from './ui-text';

export default function OpenCodeProtocolFields({ adapter, baseURL, saving, onAdapter, onUrl }: {
  adapter: OpenCodeV2CustomProviderPackage;
  baseURL: string;
  saving: boolean;
  onAdapter: (pkg: OpenCodeV2CustomProviderPackage) => void;
  onUrl: (url: string) => void;
}) {
  const { t } = useTranslation();
  const s = useMemo(makeStyles, []);
  const [advanced, setAdvanced] = useState(false);
  const protocol = customProviderProtocol(adapter);
  const route = customProviderRoute(baseURL, adapter);
  const legacy = adapter === '@opencode/ai/providers/openai-compatible/responses';
  const actionColor = colors.accent;
  return (
    <View style={s.fields}>
      <View style={s.head}>
        <Text style={[s.label, { color: colors.text }]}>{t('hubProvider.ocProtocol')}</Text>
        <Pressable accessibilityRole="button" aria-expanded={advanced} accessibilityState={{ expanded: advanced }}
          testID="opencode-v2-custom-adapters" onPress={() => setAdvanced(v => !v)} style={s.link}>
          <Text style={[s.linkText, { color: actionColor }]}>{t('hubProvider.ocAdapters')}</Text>
          <Ionicons name={advanced ? 'chevron-up' : 'chevron-down'} color={actionColor} size={14} />
        </Pressable>
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel={t('hubProvider.ocProtocol')}
        testID="opencode-v2-custom-protocols" style={[s.options, { borderColor: colors.border }]}>
        {CUSTOM_PROVIDER_PROTOCOLS.map(({ id, adapter: recommended }, idx) => {
          const active = id === protocol.id;
          return (
            <Pressable key={id} testID={`opencode-v2-custom-protocol-${id}`}
              accessibilityRole="radio" accessibilityLabel={HUB_PROTOCOL_LABELS[id]}
              aria-checked={active} accessibilityState={{ checked: active, disabled: saving }} disabled={saving}
              onPress={() => { if (!active) onAdapter(recommended); }}
              style={({ pressed }) => [s.option, {
                backgroundColor: pressed ? colors.rowActive : active ? colors.tonalBg : colors.card,
                borderTopColor: colors.border, borderTopWidth: idx ? StyleSheet.hairlineWidth : 0,
              }]}>
              <ProviderMark id={id === 'anthropic-messages' ? 'anthropic' : 'openai'} size={19} />
              <Text style={[s.optionName, { color: colors.text, fontWeight: active ? weight.strong : weight.regular }]}>
                {HUB_PROTOCOL_LABELS[id]}
              </Text>
              <Ionicons name={active ? 'checkmark-circle' : 'ellipse-outline'} size={19} color={active ? actionColor : colors.textMuted} />
            </Pressable>
          );
        })}
      </View>
      {advanced ? (
        <View accessibilityRole="radiogroup" accessibilityLabel={t('hubProvider.ocAdapters')}
          style={[s.options, s.below, { borderColor: colors.border }]} testID="opencode-v2-custom-package-chips">
          {OPENCODE_V2_CUSTOM_PACKAGE_OPTIONS.filter(opt => customProviderProtocol(opt.value).id === protocol.id).map(opt => (
            <Pressable key={opt.value} accessibilityRole="radio"
              testID={`opencode-v2-custom-pkg-${opt.value}`}
              aria-checked={adapter === opt.value} accessibilityState={{ checked: adapter === opt.value, disabled: saving }} disabled={saving}
              onPress={() => onAdapter(opt.value)}
              style={[s.option, { backgroundColor: adapter === opt.value ? colors.tonalBg : colors.card }]}>
              <Text style={[s.code, { color: colors.text }]}>{opt.label}</Text>
              {opt.value === protocol.adapter ? (
                <Text style={[s.small, { color: colors.textSecondary }]}>{t('hubProvider.ocRecommended')}</Text>
              ) : null}
              {adapter === opt.value ? <Ionicons name="checkmark" size={16} color={actionColor} /> : null}
            </Pressable>
          ))}
        </View>
      ) : null}
      {legacy ? (
        <View style={s.below} testID="opencode-v2-custom-legacy">
          <Text style={[s.small, { color: colors.textSecondary }]}>{t('hubProvider.ocLegacy')}</Text>
          <Pressable accessibilityRole="button" testID="opencode-v2-custom-recommended" disabled={saving}
            style={s.link} onPress={() => onAdapter(protocol.adapter)}>
            <Text style={[s.linkText, { color: actionColor }]}>{t('hubProvider.ocUseRecommended')}</Text>
          </Pressable>
        </View>
      ) : null}

      <Text style={[s.label, s.below, { color: colors.text }]}>{t('hubProvider.ocBase')}</Text>
      <TextInput testID="opencode-v2-custom-baseurl" value={baseURL} onChangeText={onUrl}
        accessibilityLabel={t('hubProvider.ocBase')} editable={!saving}
        autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="https://api.example.com/v1"
        style={[s.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.inputBg }]}
        placeholderTextColor={colors.textMuted} />
      {route ? (
        <View style={s.preview} testID="opencode-v2-custom-route">
          <View style={s.line}>
            <Text style={[s.small, { color: colors.textSecondary }]}>{t('hubProvider.ocPath')}</Text>
            <Text style={[s.code, { color: colors.text }]} numberOfLines={2} ellipsizeMode="middle">{route.route}</Text>
          </View>
          {route.suggestion ? (
            <>
              <Text style={[s.small, { color: colors.textSecondary }]}>
                {t(route.hint === 'version' ? 'hubProvider.ocNoV1' : 'hubProvider.ocPathDuplicate')}
              </Text>
              <Pressable testID="opencode-v2-custom-use-suggestion" accessibilityRole="button" style={s.link}
                disabled={saving} onPress={() => { if (route.suggestion) onUrl(route.suggestion); }}>
                <Ionicons name="create-outline" color={actionColor} size={16} />
                <Text style={[s.linkText, { color: actionColor }]}>
                  {t(route.hint === 'version' ? 'hubProvider.ocAddV1' : 'hubProvider.ocTrim')}
                </Text>
              </Pressable>
            </>
          ) : null}
        </View>
      ) : (
        <Text style={[s.small, { color: colors.textSecondary, marginTop: 6 }]}>{t('hubProvider.ocBaseHint')}</Text>
      )}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  fields: { minWidth: 0 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  label: { fontSize: type.body, fontWeight: weight.medium },
  linkText: { fontSize: 13, fontWeight: weight.medium, flexShrink: 1 },
  link: { flexDirection: 'row', gap: 5, alignItems: 'center', minHeight: 44, alignSelf: 'flex-start' },
  options: { borderWidth: 1, borderRadius: radius.control, overflow: 'hidden' },
  option: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8, minHeight: 46 },
  optionName: { flex: 1, minWidth: 0, fontSize: type.body },
  below: { marginTop: 12 },
  input: { borderWidth: 1, borderRadius: radius.control, paddingHorizontal: 11, paddingVertical: 9, fontSize: type.body, marginTop: 6, minHeight: 44 },
  preview: { marginTop: 6, gap: 5 },
  code: { flex: 1, minWidth: 0, fontSize: 13, fontWeight: weight.medium },
  small: { fontSize: type.small, lineHeight: 18 },
});
