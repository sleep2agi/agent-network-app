import { useState } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors, radius } from './theme';
import { uiScale } from './ui-scale';
import { t } from './i18n';
import { HUB_PROVIDER_PROTOCOLS } from './hub-provider-management';
import { detectHubProviderPresetId } from './hub-provider-presets';
import ProviderMark from './ProviderMark';
import { protocolLabels, type SetupModel } from './guided-setup';
import { Action, Choice, Field, Heading, Note } from './GuidedSetupControls';
import { defaultModel, freshSetupModel, moreSources, primarySources, selectSavedProvider, setupPreset,
  type SetupDirectory, type SetupSource } from './setup-providers';
import type { SetupTool } from './use-setup-directory';

type Props = {
  model: SetupModel | null; onChange: (next: SetupModel | null) => void; onSkip: () => void;
  networkId: string; directory?: SetupDirectory | null; reload: () => void;
  manager: boolean | null; onManage: (tool: SetupTool) => void;
};
const row = { flexDirection: 'row', flexWrap: 'wrap', gap: 8 } as const;
const box = () => ({ minHeight: 46, paddingHorizontal: 12, paddingVertical: 9, flexDirection: 'row', alignItems: 'center',
  gap: 8, backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: radius.control } as const);

function Line({ id, title, value, open, onPress }: {
  id: string; title: string; value: string; open: boolean; onPress: () => void;
}) {
  return <Pressable testID={'setup-' + id} accessibilityRole="button" accessibilityState={{ expanded: open }}
    onPress={onPress} style={box()}>
    <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{title}</Text>
    <Text numberOfLines={1} style={{ flex: 1, textAlign: 'right', color: colors.text, fontWeight: '500', fontSize: 14 }}>{value}</Text>
    <Ionicons name={open ? 'chevron-up' : 'chevron-down'} color={colors.textSecondary} size={16} />
  </Pressable>;
}

function Presets({ source, choose }: { source: SetupSource; choose: (id: SetupSource) => void }) {
  const [more, setMore] = useState(moreSources.includes(source));
  return <View style={{ gap: 4 }}>
    <View style={row}>
      {[...primarySources, ...(more || moreSources.includes(source) ? moreSources : [])].map(id => {
        const p = setupPreset(id)!;
        const active = id === source;
        return <Pressable key={id} testID={'setup-' + id} accessibilityRole="radio" accessibilityState={{ checked: active }} aria-checked={active}
          onPress={() => choose(id)} style={({ pressed }) => [box(), { flexBasis: '45%', flexGrow: 1,
            borderColor: active ? colors.accent : colors.border, backgroundColor: active ? colors.tonalBg : pressed ? colors.rowHover : colors.card }]}>
          <ProviderMark id={p.presetId} size={20} />
          <Text style={{ flex: 1, fontSize: 14, fontWeight: active ? '600' : '500', color: active ? colors.accent : colors.text }}>{t(p.nameKey)}</Text>
          {active && <Ionicons name="checkmark" size={16} color={colors.accent} />}
        </Pressable>;
      })}
    </View>
    <View style={{ ...row, justifyContent: 'space-between' }}>
      {(['more', 'local', 'custom'] as const).map(id => {
        if (id === 'more' && moreSources.includes(source)) return null;
        const active = id === source;
        return <Pressable key={id} testID={'setup-' + id} accessibilityRole="button"
          accessibilityState={id === 'more' ? { expanded: more } : { selected: active }}
          onPress={() => id === 'more' ? setMore(!more) : choose(id)}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 40, paddingHorizontal: 3 }}>
          <Ionicons name={id === 'more' ? more ? 'chevron-up' : 'chevron-down' : id === 'local' ? 'desktop-outline' : 'options-outline'}
            color={active ? colors.accent : colors.textSecondary} size={15} />
          <Text style={{ fontSize: 13, color: active ? colors.accent : colors.textSecondary, fontWeight: active ? '600' : '500' }}>
            {t('setup.' + (id === 'more' && more ? 'less' : id))}
          </Text>
        </Pressable>;
      })}
    </View>
  </View>;
}

function ModelInput({ model, models, onChange }: { model: SetupModel; models: readonly string[]; onChange: Props['onChange'] }) {
  const [list, setList] = useState<'models' | 'protocol' | null>(null);
  const [details, setDetails] = useState(false);
  const preset = model.source && setupPreset(model.source);
  const manual = !preset && !model.saved;
  const showFields = manual || details;
  const key = <Field id="key" title={t('setup.key')} value={model.key} secureTextEntry maxLength={8192} onFocus={() => onChange(model)}
    placeholder={manual ? t('setup.keyHint') : t('setup.pasteKey')} onChangeText={value => onChange({ ...model, key: value })} />;
  return <>
    {!manual && <>
      <Line id="choose-model" title={t('setup.chooseModel')} value={model.model} open={list === 'models'}
        onPress={() => { onChange(model); setList(list === 'models' ? null : 'models'); }} />
      {list === 'models' && <View style={{ gap: 5 }}>{models.map((m, i) => <Choice key={m} id={'model-' + i}
        selected={m === model.model} label={m} onPress={() => { onChange({ ...model, model: m }); setList(null); }} />)}</View>}
    </>}
    {model.saved ? <>
      <Note>{t(model.saved.viaHub ? 'setup.hubKey' : 'setup.hubOwnKey', { host: new URL(model.baseUrl).host })}</Note>
      {!model.saved.viaHub && key}
    </> : <>
      {!manual && <>
        {key}
        <Line id="advanced" title={t('setup.advanced')} value={new URL(preset!.baseUrl).host} open={details}
          onPress={() => { onChange(model); setDetails(!details); setList(null); }} />
      </>}
      {showFields && <>
        <Field id="base" title={t('setup.address')} value={model.baseUrl} keyboardType="url" maxLength={2048}
          placeholder="https://api.example.com/v1" onChangeText={baseUrl => onChange({ ...model, baseUrl, source: 'custom', key: '' })} />
        {manual && key}
        <Field id="model" title={t('setup.model')} value={model.model} maxLength={100}
          placeholder={t('setup.modelHint')} onChangeText={value => onChange({ ...model, model: value })} />
        <Line id="protocol" title={t('setup.protocol')} value={protocolLabels[model.protocol]} open={list === 'protocol'}
          onPress={() => setList(list === 'protocol' ? null : 'protocol')} />
        {list === 'protocol' && <View style={{ gap: 6 }} accessibilityLabel={t('setup.protocol')}>
          {HUB_PROVIDER_PROTOCOLS.map(protocol => <Choice key={protocol} id={protocol}
            selected={protocol === model.protocol} label={protocolLabels[protocol]}
            onPress={() => { if (protocol !== model.protocol) onChange({ ...model, protocol, source: 'custom', key: '' }); setList(null); }} />)}
        </View>}
      </>}
      <Note>{/^http:/i.test(model.baseUrl.trim()) ? t('setup.warning') : t('setup.keyTip')}</Note>
    </>}
  </>;
}

function SetupManagement({ onManage }: Pick<Props, 'onManage'>) {
  const { width, height } = useWindowDimensions();
  const scale = uiScale().fontMultiplier;
  const compact = width < 380 || height < 760 || scale > 1.12;
  return <View style={{ ...row, gap: 1, backgroundColor: colors.border, borderRadius: radius.control, overflow: 'hidden' }}>
    {(['providers', 'keys'] as const).map(tool => (
      <Pressable key={tool} testID={'setup-manage-' + tool}
        accessibilityRole="button" accessibilityLabel={t('setup.manage.' + tool)}
        accessibilityHint={t('setup.manage.' + tool + 'Hint')} onPress={() => onManage(tool)}
        style={({ pressed }) => ({ flexGrow: 1, flexBasis: Math.ceil(130 * scale), minHeight: compact ? 44 : 54,
          flexDirection: 'row', justifyContent: 'center', gap: 6, padding: compact ? 6 : 10, alignItems: 'center',
          backgroundColor: pressed ? colors.tonalBg : colors.card })}>
        <Ionicons name={tool === 'providers' ? 'cube-outline' : 'key-outline'} size={compact ? 16 : 18} color={colors.accent} />
        <View style={compact ? { flexShrink: 1 } : { flex: 1, gap: 3 }}>
          <Text style={{ fontSize: compact ? 13 : 14, color: colors.text, fontWeight: '600' }}>{t('setup.manage.' + tool)}</Text>
          {!compact && <Text style={{ fontSize: 12, color: colors.textSecondary }}>{t('setup.manage.' + tool + 'Hint')}</Text>}
        </View>
        {!compact && <Ionicons name="chevron-forward" color={colors.textSecondary} size={14} />}
      </Pressable>
    ))}
  </View>;
}

export default function SetupModelFields({ model, directory, manager, networkId, onChange, onSkip, onManage, reload }: Props) {
  const saved = model?.saved;
  const source = model?.source ?? 'custom';
  const active = directory?.providers.find(p => p.id === saved?.id);
  const [picker, setPicker] = useState(false);
  const hasSaved = !!directory?.providers.length;
  const tab = !model ? 'none' : saved ? 'savedTab' : 'api';
  return <>
    <Heading>{t('setup.modelTitle')}</Heading>
    <View accessibilityRole="tablist" accessibilityLabel={t('setup.modelTitle')}
      style={{ flexDirection: 'row', backgroundColor: colors.border, padding: 3, borderRadius: radius.control }}>
      {[...(hasSaved ? ['savedTab'] : []), 'api', 'none'].map(id =>
        <Pressable key={id} testID={'setup-' + id} accessibilityRole="tab" accessibilityState={{ selected: tab === id }} aria-selected={tab === id}
          style={{ minHeight: 44, flex: 1, paddingHorizontal: 3, justifyContent: 'center', alignItems: 'center',
            borderRadius: radius.item, backgroundColor: tab === id ? colors.card : 'transparent' }}
          onPress={() => {
            if (id === tab) { onChange(model); return; }
            setPicker(false);
            onChange(id === 'none' ? null : id === 'api' ? defaultModel : selectSavedProvider(directory!, networkId));
          }}>
          <Text style={{ fontSize: 14, fontWeight: tab === id ? '600' : '500', color: tab === id ? colors.accent : colors.textSecondary }}>
            {t('setup.' + id, { count: directory?.providers.length ?? 0 })}
          </Text>
        </Pressable>)}
    </View>
    {manager && <SetupManagement onManage={onManage} />}
    {manager === false && <Note>{t('setup.askOwner')}</Note>}
    {!model ? <Note>{t('setup.noKey')}</Note> : <>
      {saved && active ? <>
        <Line id="choose-saved" title={t('setup.chooseProvider')} value={active.label || active.id} open={picker}
          onPress={() => setPicker(!picker)} />
        {picker && <View style={{ gap: 6 }}>{directory!.providers.map(p => (
          <Pressable key={p.id} testID={'setup-saved-' + p.id} accessibilityRole="radio" accessibilityState={{ checked: saved.id === p.id }} aria-checked={saved.id === p.id}
            style={box()} onPress={() => {
              if (saved.id !== p.id) onChange(selectSavedProvider(directory!, networkId, p.id));
              setPicker(false);
            }}>
            <ProviderMark id={detectHubProviderPresetId(p) ?? 'custom'} size={20} />
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={{ color: colors.text, fontWeight: '600' }}>{p.label || p.id}</Text>
              <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{new URL(p.baseUrl).host} · {p.id}</Text>
            </View>
            {saved.id === p.id && <Ionicons name="checkmark" size={17} color={colors.accent} />}
          </Pressable>))}</View>}
      </> : <Presets source={source} choose={id => onChange(id === source ? model : freshSetupModel(id))} />}
      <ModelInput key={saved?.id ?? 'personal'} model={model} models={active?.models ?? setupPreset(source)?.models ?? []} onChange={onChange} />
    </>}
    {directory === null && <Action id="reload" onPress={reload} icon="refresh" label={t('setup.retryList')} />}
    {model && !model.saved?.viaHub && <Action id="skip" label={t('setup.skip')} onPress={onSkip} />}
  </>;
}
