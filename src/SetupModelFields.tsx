import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors, radius } from './theme';
import { t } from './i18n';
import { HUB_PROVIDER_PROTOCOLS } from './hub-provider-management';
import { HUB_PROVIDER_PRESETS } from './hub-provider-presets';
import { protocolLabels, type SetupModel } from './guided-setup';
import { Action, Choice, Field, Heading, Note } from './GuidedSetupControls';

const presets = HUB_PROVIDER_PRESETS.filter(p => p.id === 'openai' || p.id === 'anthropic');
const blank: SetupModel = { protocol: 'openai-chat-completions', baseUrl: '', model: '', key: '' };
export const defaultModel: SetupModel = { ...blank, protocol: 'openai-responses', baseUrl: presets[0].baseUrl, model: presets[0].models[0] };
export function needsKey(model: SetupModel) {
  return !model.key.trim() && presets.some(p => new URL(p.baseUrl).hostname === new URL(model.baseUrl).hostname);
}
const local = 'http://127.0.0.1:11434/v1';
const row = { flexDirection: 'row', flexWrap: 'wrap', gap: 8 } as const;

export default function SetupModelFields({ model, onChange, onSkip }: {
  model: SetupModel | null; onChange: (next: SetupModel | null) => void; onSkip: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const known = presets.some(p => p.baseUrl === model?.baseUrl);
  return <>
    <Heading>{t('setup.modelTitle')}</Heading>
    <View style={row}>
      <Choice id="api" pill label={t('setup.api')} selected={!!model} onPress={() => !model && onChange(defaultModel)} />
      <Choice id="none" pill label={t('setup.none')} selected={!model} onPress={() => onChange(null)} />
    </View>
    {!model ? <Note>{t('setup.noKey')}</Note> : <>
      <Note>{t('setup.modelTip')}</Note>
      <View style={row}>
        {presets.map(p => <Choice id={p.id} key={p.id} pill label={p.defaultLabel} selected={model.baseUrl === p.baseUrl}
          onPress={() => onChange({ protocol: p.protocol, baseUrl: p.baseUrl, model: p.models[0], key: '' })} />)}
        <Choice id="local" pill label={t('setup.local')} selected={model.baseUrl === local} onPress={() => onChange({ ...blank, baseUrl: local })} />
        <Choice id="custom" pill label={t('setup.custom')} selected={!known && model.baseUrl !== local} onPress={() => onChange(blank)} />
      </View>
      <Field id="base" title={t('setup.address')} value={model.baseUrl} keyboardType="url" maxLength={2048}
        placeholder="https://api.example.com/v1" onChangeText={baseUrl => onChange({ ...model, baseUrl, key: '' })} />
      <Field id="key" title={t('setup.key')} value={model.key} secureTextEntry maxLength={8192}
        placeholder={known ? t('setup.key') : t('setup.keyHint')} onChangeText={key => onChange({ ...model, key })} />
      <Field id="model" title={t('setup.model')} value={model.model} maxLength={100}
        placeholder={t('setup.modelHint')} onChangeText={value => onChange({ ...model, model: value })} />
      <Pressable testID="setup-protocol" accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(v => !v)}
        style={{ minHeight: 46, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, justifyContent: 'space-between',
          paddingVertical: 9, paddingHorizontal: 12, backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: radius.control }}>
        <Text style={{ fontSize: 13, fontWeight: '600', color: colors.textSecondary }}>{t('setup.protocol')}</Text>
        <Text style={{ flexShrink: 1, fontSize: 14, color: colors.text }}>{protocolLabels[model.protocol]}</Text>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} color={colors.accent} size={17} />
      </Pressable>
      {expanded && <View style={{ gap: 6 }} accessibilityLabel={t('setup.protocol')}>
        {HUB_PROVIDER_PROTOCOLS.map(protocol => <Choice key={protocol} id={protocol}
          selected={protocol === model.protocol} label={protocolLabels[protocol]}
          onPress={() => { if (protocol !== model.protocol) onChange({ ...model, protocol, key: '' }); setExpanded(false); }} />)}
      </View>}
      <Note>{/^http:/i.test(model.baseUrl.trim()) ? t('setup.warning') : t('setup.keyTip')}</Note>
      <Action id="skip" label={t('setup.skip')} onPress={onSkip} />
    </>}
  </>;
}
