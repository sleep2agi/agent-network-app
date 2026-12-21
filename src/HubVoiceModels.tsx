import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import type { HubConfig } from './api';
import { Hint, PluginButton, PluginInput, PluginSheet } from './DecisionPluginPanel';
import { providerHttpWarning } from './daemon-provider-management-api';
import { voicePanel, type SpeechBinding, type SpeechSource, type VoicePanel } from './hub-speech-api';
import { getHubVoiceSnapshot, speechForAccount, subscribeHubVoice, type SpeechChannel } from './hub-voice';
import {
  DEFAULT_DOUBAO_TTS_VOICE, DOUBAO_TTS_PRESETS, defaultVoiceForSource, doubaoModelLabelKey, speechSourceChoices,
} from './doubao-tts';
import { SpeechPlayback } from './SpeechPlayback';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { t } from './i18n';
import { GROK_HOST, GROK_MODEL, isGrokModel } from './grok-voice';
import './i18n-hub-voice';
import { colors, radius } from './theme';
import { Text } from './ui-text';

function choices(panel: VoicePanel, channel: SpeechChannel): SpeechSource[] {
  if (channel === 'grok') return panel.grok_voice_v1 === true ? (panel.grok_sources ?? [])
    .filter(s => s?.host === GROK_HOST && s.id?.startsWith('provider:') && s.revision && Array.isArray(s.models))
    .map(s => ({ ...s, models: s.models.filter(isGrokModel) })).filter(s => s.models.length) : [];
  return speechSourceChoices(panel.sources, channel);
}

function suggestedModel(source: SpeechSource | undefined, channel: SpeechChannel) {
  if (channel === 'grok' && source) return source.models.includes(GROK_MODEL) ? GROK_MODEL : source.models[0];
  return source?.id === 'doubao' ? 'bigmodel' : '';
}

function emptyForm(panel: VoicePanel, channel: SpeechChannel) {
  const old = panel[channel];
  const options = choices(panel, channel);
  const source = options.find(s => s.id === old?.source) ?? (old ? undefined : options[0]);
  return {
    source, model: old && source?.models.includes(old.model) ? old.model : suggestedModel(source, channel),
    voice: channel === 'grok' ? '' : defaultVoiceForSource(source?.id, channel, old?.voice), secret: '', rotate: false, audience: old?.audience ?? 'admins', ids: old?.user_ids ?? [],
  };
}

function Option({ title, note, selected, choose, id, multi }: {
  title: string; note?: string; selected: boolean; choose: () => void; id: string; multi?: boolean;
}) {
  return <Pressable testID={id} accessibilityRole={multi ? 'checkbox' : 'radio'} accessibilityState={{ checked: selected }}
    onPress={choose} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 46,
      backgroundColor: selected ? colors.tonalBg : pressed ? colors.subtleFill : 'transparent', borderRadius: radius.control,
      paddingHorizontal: 12, paddingVertical: 9 })}>
    <View style={{ flex: 1, gap: 2 }}>
      <Text style={{ fontSize: 14, fontWeight: '500', color: colors.text }}>{title}</Text>
      {!!note && <Text numberOfLines={1} style={{ color: colors.textSecondary, fontSize: 12 }}>{note}</Text>}
    </View>
    <Ionicons name={multi ? selected ? 'checkbox' : 'square-outline' : selected ? 'checkmark-circle' : 'ellipse-outline'}
      size={19} color={selected ? colors.accent : colors.textMuted} />
  </Pressable>;
}

function Picker({ label, value, id, toggle, expanded }: {
  label: string; value: string; id: string; toggle: () => void; expanded: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ expanded }} testID={id} onPress={toggle}
    style={{ minHeight: 46, flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: 9,
      paddingHorizontal: 12, borderRadius: radius.control, backgroundColor: colors.subtleFill }}>
    <Text style={{ fontSize: 14, color: colors.textSecondary }}>{label}</Text>
    <Text numberOfLines={2} style={{ fontSize: 14, fontWeight: '600', flex: 1, textAlign: 'right', color: colors.text }}>{value}</Text>
    <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} color={colors.textSecondary} size={15}/>
  </Pressable>;
}

function Editor({ cfg, close, setupGrok }: { cfg: HubConfig; close: () => void; setupGrok?: () => void }) {
  const { t } = useTranslation();
  const [panel, setPanel] = useState<VoicePanel | null>(null);
  const [channel, select] = useState<SpeechChannel>('asr');
  const [form, setForm] = useState<ReturnType<typeof emptyForm> | null>(null);
  const [picker, setPicker] = useState<'source' | 'model' | null>(null);
  const [query, search] = useState('');
  const [problem, report] = useState('');
  const [dirty, mark] = useState(false);
  const [switching, askSwitch] = useState<SpeechChannel | null>(null);
  const [saved, confirm] = useState(false);
  const [busy, setBusy] = useState(true);
  const inFlight = useRef<AbortController | null>(null);

  function reset(p: VoicePanel, ch: SpeechChannel) {
    select(ch); setForm(emptyForm(p, ch)); setPicker(null); search('');
    mark(false); report(''); confirm(false); askSwitch(null);
  }
  function edit(changes: Partial<ReturnType<typeof emptyForm>>) {
    if (form && !busy) { setForm({ ...form, ...changes }); mark(true); confirm(false); report(''); askSwitch(null); }
  }
  async function run(change?: object) {
    if (inFlight.current && !inFlight.current.signal.aborted) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setBusy(true); report(''); confirm(false);
    try {
      const state = await voicePanel(cfg, change, controller.signal);
      if (controller.signal.aborted) return;
      setPanel(state); reset(state, channel); confirm(!!change);
    } catch (error) {
      if (!controller.signal.aborted) {
        const key = 'speech.' + (error instanceof Error ? error.message : '');
        report(t(key) === key ? t('speech.failed') : t(key));
        setForm(old => old && { ...old, secret: '' });
      }
    } finally {
      if (inFlight.current === controller) { inFlight.current = null; if (!controller.signal.aborted) setBusy(false); }
    }
  }
  useEffect(() => {
    void run();
    return () => inFlight.current?.abort();
  }, []);

  const row = panel?.[channel];
  const source = form?.source;
  const asr = channel === 'asr';
  const grok = channel === 'grok';
  const tabs: SpeechChannel[] = panel?.grok_voice_v1 === true ? ['asr', 'tts', 'grok'] : ['asr', 'tts'];
  const needsKey = source?.id === 'doubao' && (!source.revision || !!form?.rotate);
  const canSave = !!source && !!form?.model && (channel !== 'tts' || !!form.voice.trim()) && (!needsKey || !!form.secret.trim()) &&
    (form.audience !== 'selected' || !!form.ids.length) && (dirty || !row?.enabled || !row.ready);
  const options = panel ? choices(panel, channel) : [];
  const matches = (s: string) => s.toLowerCase().includes(query.trim().toLowerCase());
  const models = source?.models.filter(matches) ?? [];
  const members = panel?.members.filter(m => matches(m.username + ' ' + (m.display_name ?? ''))) ?? [];
  function save() {
    if (!canSave || !form || !source) return;
    void run({ action: 'enable', channel, revision: row?.revision ?? null, source: source.id,
      source_revision: source.revision, audience: form.audience, user_ids: form.audience === 'selected' ? form.ids : [],
      model: form.model, ...(grok ? {} : { voice: asr ? '' : form.voice.trim() }), ...(needsKey ? { api_key: form.secret.trim(), replace_doubao_revision: panel?.doubao_revision } : {}) });
  }
  const footer = <>
    {!!problem && <Hint error>{problem}</Hint>}
    {switching && panel && <View style={{ gap: 6 }}>
      <Hint>{t('speech.discard')}</Hint>
      <PluginButton kind="secondary" label={t('speech.discardButton')} id="speech-discard" action={() => reset(panel, switching)} />
    </View>}
    {saved && <Hint>{row?.enabled ? t('speech.saved') : t('speech.paused')}</Hint>}
    {busy ? <ActivityIndicator color={colors.accent} /> : problem ? (
      <PluginButton id="speech-reload" kind="secondary" label={t('speech.retry')} action={() => void run()} />
    ) : panel && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      {row?.enabled && <PluginButton id="speech-pause" label={t('speech.pause')} kind="danger"
        action={() => void run({ action: 'pause', channel, revision: row.revision })} />}
      <View style={{ flex: 1 }}>
        <PluginButton id="speech-save" label={t(row?.enabled && row.ready ? 'speech.save' : 'speech.enable')}
          disabled={!canSave} action={save} />
      </View>
    </View>}
  </>;
  return <PluginSheet title={t('speech.title')} close={close} footer={footer}>
    {busy && !panel && <Hint>{t('speech.load')}</Hint>}
    {panel && form && <View pointerEvents={busy ? 'none' : 'auto'} style={{ gap: 13 }} testID="speech-editor">
      <View style={{ flexDirection: 'row', gap: 3, padding: 3, backgroundColor: colors.subtleFill, borderRadius: radius.control }}>
        {tabs.map(ch => <Pressable key={ch} accessibilityRole="tab" accessibilityState={{ selected: channel === ch }}
          testID={'speech-tab-' + ch} onPress={() => {
            if (ch === channel) return;
            if (dirty) { askSwitch(ch); return; }
            reset(panel, ch);
          }} style={{ flex: 1, minHeight: 42, flexDirection: 'row', gap: 6, justifyContent: 'center', alignItems: 'center',
            backgroundColor: ch === channel ? colors.card : 'transparent', borderRadius: radius.control }}>
          {tabs.length === 2 && <Ionicons name={ch === 'asr' ? 'mic-outline' : 'volume-high-outline'} color={ch === channel ? colors.accent : colors.textSecondary} size={17}/>}
          <Text style={{ color: ch === channel ? colors.accent : colors.textSecondary, fontSize: 14, fontWeight: '600' }}>{t('speech.' + ch)}</Text>
        </Pressable>)}
      </View>
      {grok ? <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start', paddingVertical: 3 }}>
        <Ionicons name="call-outline" size={19} color={colors.accent}/>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={{ color: colors.text, fontWeight: '600', fontSize: 15 }}>Grok Voice</Text>
          <Hint>{t('speech.grokIntro')}</Hint>
        </View>
      </View> : <Hint>{t(asr ? 'speech.asrIntro' : 'speech.ttsIntro')}</Hint>}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <Text style={{ fontWeight: '600', color: colors.text, fontSize: 15 }}>{t('speech.source')}</Text>
        <Text testID="speech-status" style={{ color: row?.enabled && row.ready ? colors.accent : colors.textSecondary, fontSize: 13 }}>
          {t(!row ? 'speech.unset' : row.enabled && row.ready ? 'speech.active' : 'speech.paused')}
        </Text>
      </View>
      {providerHttpWarning(cfg.serverUrl) && <Hint>{t('speech.http')}</Hint>}
      {!!row && !row.ready && <Hint error>{t('speech.stale')}</Hint>}
      {asr && panel.direct && <Hint error>{t('speech.legacy')}</Hint>}
      {!options.length ? grok ? <View style={{ gap: 9 }} testID="speech-grok-empty">
        <Hint>{t(setupGrok ? 'speech.grokNew' : 'speech.grokSetup')}</Hint>
        {!!setupGrok && <PluginButton id="speech-grok-prepare" kind="secondary" label={t('speech.grokPrepare')}
          action={() => { close(); setupGrok(); }} />}
      </View> : <Hint>{t('speech.noSource')}</Hint> : <>
        <Picker id="speech-source" expanded={picker === 'source'} label="Provider"
          value={source ? source.id === 'doubao' ? t(asr ? 'speech.doubao' : 'speech.doubaoTts') : source.label : t('speech.source')}
          toggle={() => { search(''); setPicker(picker === 'source' ? null : 'source'); }} />
        {picker === 'source' && <View style={{ gap: 3 }}>
          {options.map((s, index) => <Option key={s.id} title={s.id === 'doubao' ? t(asr ? 'speech.doubao' : 'speech.doubaoTts') : s.label}
            note={s.host} selected={source?.id === s.id} id={'speech-service-' + index} choose={() => {
              if (s.id !== source?.id) edit({
                source: s, model: suggestedModel(s, channel), secret: '',
                voice: !asr && s.id === 'doubao' ? DEFAULT_DOUBAO_TTS_VOICE : '', rotate: false,
              });
              setPicker(null);
            }} />)}
        </View>}
        {source?.id === 'doubao' && !!source.revision && <Pressable testID="speech-rotate" accessibilityRole="button"
          style={{ minHeight: 36, alignSelf: 'flex-start', justifyContent: 'center' }}
          onPress={() => edit({ rotate: !form.rotate, secret: '' })}>
          <Text style={{ color: colors.accent, fontWeight: '500', fontSize: 13 }}>{t(form.rotate ? 'speech.hide' : 'speech.rotate')}</Text>
        </Pressable>}
        {needsKey && <>
          <PluginInput id="speech-key" label={t('speech.key')} value={form.secret} secret change={secret => edit({ secret })} />
          <Hint>{t(panel.doubao_configured ? 'speech.replace' : asr ? 'speech.new' : 'speech.doubaoNewTts')}</Hint>
        </>}
        {source && (source.id !== 'doubao' || !asr) && <>
          <Picker id="speech-model" label={t('speech.model')}
            value={form.model ? (source.id === 'doubao' && doubaoModelLabelKey(form.model) ? t(doubaoModelLabelKey(form.model)!) : form.model) : t('speech.pick')}
            expanded={picker === 'model'}
            toggle={() => { search(''); setPicker(picker === 'model' ? null : 'model'); }} />
          {picker === 'model' && <View style={{ gap: 3 }}>
            {source.models.length > 6 && <PluginInput id="speech-search-model" label={t('speech.search')} value={query} change={search} />}
            {!models.length && <Hint>{t('speech.empty')}</Hint>}
            {models.map((model, i) => {
              const key = source.id === 'doubao' ? doubaoModelLabelKey(model) : null;
              return <Option key={model} id={'speech-model-' + i} title={key ? t(key) : model} note={key ? model : undefined}
                selected={form.model === model} choose={() => { edit({ model }); setPicker(null); search(''); }} />;
            })}
          </View>}
          {!grok && source.id !== 'doubao' && <Hint>{t('speech.compat', { api: asr ? '/audio/transcriptions' : '/audio/speech' })}</Hint>}
        </>}
        {!asr && source?.id === 'doubao' && <View style={{ gap: 4 }} testID="speech-doubao-presets">
          <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>{t('speech.doubaoPresets')}</Text>
          {DOUBAO_TTS_PRESETS.map((preset, i) => (
            <Option key={preset.id} id={'speech-doubao-voice-' + i} title={t(preset.nameKey)} note={t(preset.noteKey)}
              selected={form.voice.trim() === preset.id} choose={() => edit({ voice: preset.id })} />
          ))}
        </View>}
        {channel === 'tts' && <PluginInput id="speech-voice" label={t('speech.voice')} value={form.voice} placeholder={t('speech.voiceHint')} change={voice => edit({ voice })} />}
        {channel === 'tts' && row?.enabled && row.ready && !dirty && <SpeechPlayback cfg={cfg} text={t('speech.sample')} />}
        <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>{t('speech.audience')}</Text>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {(['admins', 'selected', 'members'] as SpeechBinding['audience'][]).map(audience =>
            <Pressable key={audience} testID={'speech-audience-' + audience} accessibilityRole="radio"
              accessibilityState={{ checked: audience === form.audience }} onPress={() => { edit({ audience }); search(''); setPicker(null); }}
              style={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', borderRadius: radius.control,
                backgroundColor: form.audience === audience ? colors.tonalBg : colors.subtleFill, minHeight: 44, paddingHorizontal: 9 }}>
              <Text style={{ color: form.audience === audience ? colors.accent : colors.textSecondary, fontSize: 13, fontWeight: '600' }}>{t('speech.' + audience)}</Text>
            </Pressable>)}
        </View>
        {form.audience === 'selected' && <View style={{ gap: 3 }}>
          {panel.members.length > 5 && <PluginInput id="speech-member-search" value={query} label={t('speech.memberSearch')} change={search} />}
          <Hint>{panel.members.length ? form.ids.length ? t('speech.people', { count: form.ids.length }) : t('speech.choose') : t('speech.none')}</Hint>
          {members.map((m, i) => <Option multi id={'speech-member-' + i} key={m.user_id} title={m.display_name || m.username}
            note={m.display_name && m.username !== m.display_name ? '@' + m.username : undefined} selected={form.ids.includes(m.user_id)}
            choose={() => edit({ ids: form.ids.includes(m.user_id) ? form.ids.filter(id => id !== m.user_id) : [...form.ids, m.user_id] })} />)}
        </View>}
        <Hint>{t('speech.memberHint')}</Hint>
      </>}
    </View>}
  </PluginSheet>;
}

export function HubVoiceModels({ cfg, inSettings = false, setupGrok }: {
  cfg: HubConfig; inSettings?: boolean; setupGrok?: () => void;
}) {
  useTranslation();
  const [open, show] = useState<HubConfig | null>(null);
  const hub = useSyncExternalStore(subscribeHubVoice, getHubVoiceSnapshot, getHubVoiceSnapshot);
  useEffect(() => { show(null); }, [cfg.serverUrl, cfg.token, cfg.networkId, cfg.profileId]);
  if (!hub.canManage || !hub.speech || !speechForAccount(cfg)) return null;
  const networkId = cfg.networkId ?? hub.speech.networkId;
  if (networkId !== hub.speech.networkId) return null;
  return <>
    <Pressable accessibilityRole="button" testID="speech-manage" onPress={() => show({ ...cfg, networkId })}
      style={({ pressed }) => ({ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8,
        borderRadius: radius.control, paddingHorizontal: 12, opacity: pressed ? 0.65 : 1, backgroundColor: colors.tonalBg })}>
      <Ionicons name="mic-outline" size={17} color={colors.accent} />
      <Text style={{ flexShrink: 1, color: colors.accent, fontSize: 14, fontWeight: '600' }}>{t('speech.title')}</Text>
      {inSettings && <Text numberOfLines={1} style={{ flex: 1, fontSize: 13, textAlign: 'right', color: colors.textSecondary }}>{t('speech.provider')}</Text>}
      <Ionicons name="chevron-forward" size={14} color={colors.accent} />
    </Pressable>
    {open && <Editor cfg={open} setupGrok={setupGrok} close={() => show(null)} />}
  </>;
}
