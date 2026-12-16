import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Ionicons } from './icons';
import { Text, TextInput } from './ui-text';
import { AppSwitch } from './AppSwitch';
import { colors, radius, onThemeChange } from './theme';
import { withBasePadding } from './modal-safe-area';
import { useModalSafePadding } from './safe-area-runtime';
import ModalKeyboardAvoider from './ModalKeyboardAvoider';
import { useTranslation } from './i18n-react';
import { t } from './i18n';
import './i18n-decision-plugin';
import type { HubConfig } from './api';
import { engines, scenes, type Settings, type Engine, type Scene } from './decision-plugin';
import { manageDecisions } from './decision-plugin-api';
import { providerHttpWarning } from './daemon-provider-management-api';

export function failureText(error: unknown) {
  const code = error instanceof Error ? error.message : '';
  const key = 'dec.error.' + code;
  return t(key) === key ? t('dec.error.failed') : t(key);
}

export function PluginSheet({ title, children, footer, revealEnd, close }: {
  title: string; children: ReactNode; footer?: ReactNode; revealEnd?: boolean; close: () => void;
}) {
  const scroll = useRef<ScrollView>(null);
  const narrow = useWindowDimensions().width < 620;
  const safe = useModalSafePadding(narrow ? 'fullScreen' : 'overlay');
  const { t } = useTranslation();
  return <Modal transparent visible animationType={narrow ? 'slide' : 'fade'} onRequestClose={close}>
    <ModalKeyboardAvoider scrim="rgba(0,0,0,0.4)">
      <View style={[{ flex: 1, alignItems: 'center', justifyContent: narrow ? 'flex-end' : 'center' }, !narrow && withBasePadding(safe, 18)]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel={t('dec.close')} />
        <View testID="decision-sheet" accessibilityViewIsModal style={{ width: '100%', maxWidth: 556, maxHeight: '94%',
          backgroundColor: colors.card, borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, borderBottomLeftRadius: narrow ? undefined : radius.sheet,
          borderBottomRightRadius: narrow ? undefined : radius.sheet, paddingBottom: narrow ? safe.paddingBottom : 0, overflow: 'hidden' }}>
          <View style={[s.row, { paddingHorizontal: 18, paddingVertical: 13, borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth }]}>
            <View style={{ backgroundColor: colors.tonalBg, borderRadius: radius.control, padding: 9 }}><Ionicons name="git-network-outline" size={21} color={colors.accent} /></View>
            <Text style={{ fontSize: 18, fontWeight: '600', color: colors.text, flexShrink: 1 }}>{title}</Text>
            <Text style={{ fontSize: 11, fontWeight: '600', color: colors.accent, paddingHorizontal: 7, paddingVertical: 3, backgroundColor: colors.tonalBg, borderRadius: radius.item }}>{t('dec.experimental')}</Text>
            <View style={{ flex: 1 }} />
            <Pressable testID="decision-close" accessibilityRole="button" accessibilityLabel={t('dec.close')} onPress={close} hitSlop={10}><Ionicons name="close" size={23} color={colors.textSecondary} /></Pressable>
          </View>
          <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, flexShrink: 1 }}
            onContentSizeChange={() => { if (revealEnd) scroll.current?.scrollToEnd({ animated: false }); }}
            contentContainerStyle={{ padding: narrow ? 16 : 22, gap: 14 }}>{children}</ScrollView>
          {footer ? <View testID="decision-footer" style={{ flexShrink: 0, paddingHorizontal: narrow ? 16 : 22, paddingVertical: 12,
            borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, gap: 9 }}>{footer}</View> : null}
        </View>
      </View>
    </ModalKeyboardAvoider>
  </Modal>;
}

export function PluginButton({ label, action, id, disabled, kind = 'primary' }: {
  label: string; action: () => void; id: string; disabled?: boolean; kind?: 'primary' | 'secondary' | 'danger';
}) {
  const primary = kind === 'primary';
  return <Pressable testID={id} accessibilityRole="button" accessibilityState={{ disabled: !!disabled }}
    disabled={disabled} onPress={action} style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: 14, justifyContent: 'center',
      alignItems: 'center', borderRadius: radius.control, backgroundColor: primary ? colors.accent : colors.subtleFill,
      opacity: disabled ? 0.48 : pressed ? 0.72 : 1 })}>
    <Text style={{ color: primary ? colors.onAccent : kind === 'danger' ? colors.failed : colors.text, fontSize: 14, fontWeight: '600' }}>{label}</Text>
  </Pressable>;
}

export function Hint({ children, error }: { children: ReactNode; error?: boolean }) {
  return <Text accessibilityLiveRegion={error ? 'polite' : undefined} style={{ fontSize: 13, lineHeight: 19, color: error ? colors.failed : colors.textSecondary }}>{children}</Text>;
}
export function PluginInput({ label, id, value, change, multiline, secret, placeholder, disabled }: {
  label: string; id: string; value: string; change: (v: string) => void; multiline?: boolean; secret?: boolean; placeholder?: string; disabled?: boolean;
}) {
  return <View style={{ gap: 6 }}>
    <Text style={{ color: colors.text, fontWeight: '500', fontSize: 13 }}>{label}</Text>
    <TextInput accessibilityLabel={label} testID={id} editable={!disabled} value={value} onChangeText={change} secureTextEntry={secret}
      autoCapitalize="none" autoCorrect={false} autoComplete="off" multiline={multiline} maxLength={multiline ? 1200 : secret ? 8192 : 30}
      placeholder={placeholder} placeholderTextColor={colors.textMuted} style={{ backgroundColor: colors.inputBg, color: colors.text, borderRadius: radius.control,
        minHeight: multiline ? 80 : 44, maxHeight: 138, textAlignVertical: multiline ? 'top' : 'center', fontSize: 15, paddingHorizontal: 12, paddingVertical: 10 }} />
  </View>;
}

const icons = { assignment: 'person-add-outline', group: 'chatbubbles-outline', skill: 'flash-outline', review: 'checkmark-done-outline' } as const;
function Configuration({ cfg, revision, close }: { cfg: HubConfig; revision: string | null; close: () => void }) {
  const { t } = useTranslation();
  const [row, setRow] = useState<Settings | null>(null);
  const [engine, choose] = useState<Engine>('local');
  const [credential, setSecret] = useState('');
  const [project, setProject] = useState('');
  const [busy, setBusy] = useState(true);
  const [remove, confirmRemove] = useState(false);
  const [example, setExample] = useState<Scene | null>(null);
  const [problem, report] = useState('');
  const ref = useRef<AbortController | null>(null);
  const [, theme] = useState(0);
  useEffect(() => onThemeChange(() => theme(x => x + 1)), []);
  const run = async (action?: string, data?: object) => {
    if (ref.current && !ref.current.signal.aborted) return;
    const request = new AbortController();
    ref.current = request;
    setBusy(true); report('');
    try {
      const result = await manageDecisions(cfg, action ? { action, revision: row?.revision ?? null, ...data } : undefined, request.signal);
      if (request.signal.aborted) return;
      setRow(result);
      confirmRemove(false);
      if (action !== 'toggle') {
        choose(result.engine); setSecret(''); setProject(result.project);
      }
    } catch (err) {
      if (!request.signal.aborted) { report(failureText(err)); setSecret(''); }
    } finally {
      if (ref.current === request) { ref.current = null; if (!request.signal.aborted) setBusy(false); }
    }
  };
  useEffect(() => { void run(); return () => ref.current?.abort(); }, []);
  // The network may also be managed from another device. Do not leave a
  // visually enabled control or stale credential form after a remote change.
  useEffect(() => {
    if (!busy && row && row.revision !== revision && !problem) void run();
  }, [revision, row, busy, problem]);
  const title = (text: string) => <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>{text}</Text>;
  const toggle = (value: boolean, scene?: typeof scenes[number]) => <AppSwitch testID={'decision-switch-' + (scene || 'master')}
    accessibilityLabel={t(scene ? 'dec.' + scene : 'dec.master')} disabled={busy} value={value}
    onValueChange={enabled => void run('toggle', { enabled, scene })} />;
  const changed = !!row && (engine !== row.engine || !!credential || (engine === 'gemini' && row.project !== project));
  const footer = problem ? <>
    <Hint error>{problem}</Hint>
    <PluginButton kind="secondary" label={t('dec.retry')} action={() => void run()} id="decision-reload" disabled={busy} />
  </> : !row ? null : !row.installed ? (
    <PluginButton label={t('dec.install')} action={() => void run('install')} disabled={busy} id="decision-install" />
  ) : remove ? <>
    <Hint>{t('dec.removeNote')}</Hint>
    <PluginButton kind="danger" id="decision-confirm-remove" label={t('dec.removeConfirm')} disabled={busy} action={() => void run('uninstall')} />
    <PluginButton kind="secondary" id="decision-cancel" label={t('dec.cancel')} action={() => confirmRemove(false)} />
  </> : changed ? (
    <PluginButton id="decision-save" label={t('dec.save')} disabled={busy}
      action={() => void run('configure', { engine, project: engine === 'gemini' ? project.trim() : undefined, credential: credential.trim() || undefined })} />
  ) : null;
  return <PluginSheet title={t('dec.name')} close={close} footer={footer}>
    {!row && busy ? <ActivityIndicator color={colors.accent} /> : null}
    {row && !row.installed ? <>
      <Hint>{t('dec.description')}</Hint>
      {scenes.map(k => <View key={k} style={s.row}>
        <Ionicons name={icons[k]} size={18} color={colors.accent} />
        <View style={{ flex: 1 }}>{title(t('dec.' + k))}<Hint>{t('dec.' + k + '.hint')}</Hint></View>
      </View>)}
      <Hint>{t('dec.before')}</Hint>
    </> : row ? <>
      <View style={[s.row, { borderRadius: radius.surface, padding: 14, backgroundColor: row.enabled ? colors.tonalBg : colors.subtleFill }]}>
        <View style={{ flex: 1, gap: 3 }}>{title(t('dec.master'))}
          <Hint>{t(scenes.some(k => row.features[k])
            ? row.enabled ? 'dec.on' : 'dec.paused'
            : row.enabled ? 'dec.chooseScene' : 'dec.off')}</Hint>
        </View>
        {toggle(row.enabled)}
      </View>
      <View style={{ gap: 3 }}>
        <View style={[s.row, { flexWrap: 'wrap', justifyContent: 'space-between' }]}>
          {title(t('dec.uses'))}<Hint>{t('dec.examples')}</Hint>
        </View>
        {scenes.map((k, i) => <View key={k} style={{ borderTopWidth: i ? StyleSheet.hairlineWidth : 0, borderTopColor: colors.border }}>
          <View style={s.row}>
            <Pressable accessibilityRole="button" testID={'decision-example-' + k} accessibilityState={{ expanded: example === k }}
              accessibilityLabel={t('dec.showExample', { scene: t('dec.' + k) })}
              style={({ pressed }) => [s.row, { flex: 1, paddingVertical: 11, opacity: pressed ? 0.7 : 1 }]}
              onPress={() => setExample(example === k ? null : k)}>
              <Ionicons name={icons[k]} size={19} color={row.features[k] && row.enabled ? colors.accent : colors.textMuted} />
              <View style={{ flex: 1, gap: 3 }}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 5 }}>
                  {title(t('dec.' + k))}
                  <Ionicons name={example === k ? 'chevron-up' : 'chevron-down'} size={13} color={colors.textMuted} />
                </View>
                <Hint>{t('dec.' + k + '.hint')}</Hint>
              </View>
            </Pressable>
            {toggle(row.features[k], k)}
          </View>
          {example === k ? <View testID="decision-example-body" style={{ gap: 7, marginBottom: 12, padding: 12, backgroundColor: colors.subtleFill, borderRadius: radius.control }}>
            {row.enabled && row.features[k] ? null : <Hint>{t('dec.try.off')}</Hint>}
            <Text style={{ fontSize: 14, lineHeight: 21, color: colors.text }}>{t('dec.example.' + k)}</Text>
            <Hint>{t(changed ? 'dec.try.unsaved' : row.engine === 'local' ? 'dec.try.local' : 'dec.try.remote',
              { provider: t('dec.' + row.engine) })}</Hint>
          </View> : null}
        </View>)}
      </View>
      <View style={{ gap: 9 }}>
        {title(t('dec.source') + ' · ' + t('dec.' + row.engine))}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {engines.map(k => <Pressable key={k} testID={'decision-engine-' + k} accessibilityRole="button" accessibilityState={{ selected: k === engine }}
            style={{ minHeight: 39, alignItems: 'center', justifyContent: 'center', flexGrow: 1, borderRadius: radius.control, paddingHorizontal: 9,
              backgroundColor: k === engine ? colors.tonalBg : colors.subtleFill }} disabled={busy} onPress={() => { choose(k); setSecret(''); }}>
            <Text style={{ fontSize: 13, fontWeight: '600', color: k === engine ? colors.accent : colors.textSecondary }}>{t('dec.' + k)}</Text>
          </Pressable>)}
        </View>
        <Hint>{t('dec.' + engine + '.note')}</Hint>
        {engine !== 'local' ? <>
          {providerHttpWarning(cfg.serverUrl) ? <Hint error>{t('providerManagement.httpWarning')}</Hint> : null}
          <Hint>{t('dec.remote')}</Hint>
          {engine === 'gemini' ? <PluginInput id="decision-project" label={t('dec.project')} value={project} change={setProject} disabled={busy} /> : null}
          <PluginInput id="decision-credential" label={t(engine === 'jev' ? 'dec.key' : 'dec.token')} value={credential} change={setSecret}
            secret placeholder={row.configured[engine] ? t('dec.savedKey') : undefined} disabled={busy} />
        </> : null}
      </View>
      {remove ? null : <Pressable testID="decision-remove" accessibilityRole="button" style={{ alignSelf: 'center', padding: 10 }} onPress={() => confirmRemove(true)} disabled={busy}>
          <Text style={{ color: colors.failed, fontSize: 13 }}>{t('dec.remove')}</Text></Pressable>}
    </> : null}
  </PluginSheet>;
}

export default function DecisionPluginPanel({ cfg, revision }: { cfg: HubConfig; revision: string | null }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { width } = useWindowDimensions();
  const compact = width < 350 || (width < 500 && t('dec.plugin').length > 8);
  return <>
    <Pressable accessibilityRole="button" testID="decision-manage" accessibilityLabel={t('dec.plugin')} onPress={() => setOpen(true)}
      style={({ pressed }) => [s.row, { minHeight: 44, minWidth: 44, justifyContent: 'center', paddingHorizontal: 10, gap: 6,
        borderRadius: radius.control, backgroundColor: colors.tonalBg, opacity: pressed ? 0.65 : 1 }]}>
      <Ionicons name="extension-puzzle-outline" size={compact ? 19 : 17} color={colors.accent} />
      {compact ? null : <Text style={{ fontSize: 13, fontWeight: '600', color: colors.accent }}>{t('dec.plugin')}</Text>}
    </Pressable>
    {open ? <Configuration cfg={cfg} revision={revision} close={() => setOpen(false)} /> : null}
  </>;
}
const s = StyleSheet.create({ row: { flexDirection: 'row', alignItems: 'center', gap: 11 } });
