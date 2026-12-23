import { useEffect, useState } from 'react';
import { ActivityIndicator, BackHandler, Platform, Pressable, ScrollView, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors } from './theme';
import DialogFrame from './DialogFrame';
import { t } from './i18n';
import ModelInfoHidden from './ModelInfoHidden';
import { useShowModelInfo } from './model-display-prefs';
import { createDashboardRequestId, type HostSupervisorDaemon } from './api';
import { fetchAuthMe } from './user-admin-api';
import { currentNetworkRow, firstAgentActions } from './user-admin';
import type { Requirement } from './requirements-model';
import type { GuideProps } from './GuidedSetupScreen';
import { Action, Choice, Field, Heading, Note, Panel } from './GuidedSetupControls';
import { generateSetup } from './setup-provider-api';
import { addSetupProvider, canSaveModel, listTargets, matchesPlan, sendPlan } from './guided-setup-api';
import { handoff, type Plan, type SetupModel, type Target } from './guided-setup';
import { useSetupJob } from './use-setup-job';
import HostSupervisorPickerScreen from './HostSupervisorPickerScreen';
import CreateNodeWizardScreen from './CreateNodeWizardScreen';

type Destination = 'task' | 'chat' | 'close';

function SavedSteps({ steps, expanded }: { steps: string[]; expanded: boolean }) {
  const [open, setOpen] = useState(expanded);
  const caption = t('setup.stepCount', { n: steps.length });
  return <View>
    <Pressable testID="setup-checklist" accessibilityRole="button" accessibilityLabel={caption}
      accessibilityState={{ expanded: open }} onPress={() => setOpen(value => !value)}
      style={{ flexDirection: 'row', gap: 8, alignItems: 'center', minHeight: 44 }}>
      <Ionicons name="list-outline" size={18} color={colors.textSecondary} />
      <Text style={{ flex: 1, color: colors.textSecondary, fontSize: 14, fontWeight: '600' }}>{caption}</Text>
      <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textSecondary} />
    </Pressable>
    {open && <View style={{ gap: 10 }}>{steps.map((step, i) =>
      <View key={i} testID={'setup-saved-step-' + i} style={{ flexDirection: 'row', gap: 9 }}>
        <Text style={{ minWidth: 17, color: colors.accent, lineHeight: 22, fontWeight: '600' }}>{i + 1}.</Text>
        <Text selectable style={{ flex: 1, color: colors.text, fontSize: 15, lineHeight: 22 }}>{step}</Text>
      </View>
    )}</View>}
  </View>;
}

type Props = GuideProps & { row: Requirement; plan: Plan; model: SetupModel | null };

export default function SetupResult({ cfg, row, plan, model, onOpenTask, onClose, onChat }: Props) {
  const showModelInfo = useShowModelInfo();
  const [targets, setTargets] = useState<Target[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState<Target | null>(null);
  const [sent, setSent] = useState<'sent' | 'queued' | null>(null);
  const [picker, setPicker] = useState<'pick' | HostSupervisorDaemon | null>(null);
  const [showSave, setShowSave] = useState(false);
  const [canSave, setCanSave] = useState(false);
  const [canCreateAgent, setCanCreateAgent] = useState(false);
  const [saved, setSaved] = useState(false);
  const [results, setResults] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  const [destination, setDestination] = useState<Destination | null>(null);
  const [ids] = useState(() => ({ provider: 'guide-' + createDashboardRequestId(), send: createDashboardRequestId() }));
  const { busy, error, setError, run, cancel } = useSetupJob();
  const verified = matchesPlan(row, plan);
  const message = handoff(plan, row.seq ?? undefined);
  const shown = (targets ?? []).filter(r => r.alias.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 6);

  useEffect(() => {
    if (!verified) return;
    let alive = true;
    void fetchAuthMe(cfg).then(me => {
      if (!alive) return;
      setCanCreateAgent(firstAgentActions(me, cfg.networkId).create);
      setCanSave(!!model && canSaveModel(cfg, model)
        && (me.user?.role === 'admin' || currentNetworkRow(me, cfg.networkId)?.member_role === 'owner'));
    }).catch(() => {});
    return () => { alive = false; };
  }, [cfg, verified, model]);

  useEffect(() => {
    if (!verified || sent || picker) return;
    let alive = true;
    setLoadError(false);
    setTargets(null);
    setTarget(null);
    void listTargets(cfg).then(rows => { if (alive) setTargets(rows); }).catch(() => { if (alive) setLoadError(true); });
    return () => { alive = false; };
  }, [cfg, refresh, picker, sent, verified]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (picker) setPicker(picker === 'pick' ? null : 'pick');
      else if (busy === 'draft') cancel();
      else if (destination) stay();
      else if (!busy) leave('close');
      return true;
    });
    return () => sub.remove();
  }, [picker, busy, onClose, destination, copied, results.length]);

  if (picker === 'pick') return <HostSupervisorPickerScreen cfg={cfg} onBack={() => setPicker(null)} onPicked={setPicker} />;
  if (picker) return <CreateNodeWizardScreen cfg={cfg} daemon={picker} onBack={() => setPicker('pick')}
    onExit={() => setPicker(null)} suggestedName={'agent-' + (row.seq || row.id.slice(-6))} />;

  function draft() {
    if (!model) return;
    void run('draft', async signal => {
      const completed = [...results];
      for (let i = completed.length; i < plan.steps.length; i++) {
        const answer = await generateSetup(cfg, model, { plan, previous: completed }, signal);
        if (signal.aborted) return;
        completed.push(answer);
        setResults([...completed]);
        setCopied(false);
      }
    }, () => {});
  }

  function navigate(to: Destination) {
    if (to === 'task') onOpenTask(row.id);
    else if (to === 'chat' && target) onChat(target.alias, cfg.networkId!);
    else onClose();
  }

  function leave(to: Destination) {
    if (results.length && !copied) setDestination(to);
    else navigate(to);
  }

  function stay() {
    if (busy === 'copy') cancel();
    setDestination(null);
  }

  function copyDrafts(to?: Destination) {
    const text = results.map((s, i) => plan.steps[i] + '\n' + s).join('\n\n');
    void run('copy', async () => {
      if (Platform.OS !== 'web') return Clipboard.setStringAsync(text);
      // A rejected clipboard request can fall through to execCommand() in
      // Expo Web. It reports success even when the browser returns false.
      await navigator.clipboard.writeText(text);
      return true;
    }, ok => {
      if (!ok) { setError('copy'); return; }
      setCopied(true);
      if (to) navigate(to);
    });
  }

  function save() {
    if (!model || !canSave || saved) return;
    void run('save', signal => addSetupProvider(cfg, model, ids.provider, signal), provider => {
      if (provider) setSaved(true);
      else setError('save');
    });
  }

  const sendError = error === 'send' || error === 'target_changed';
  const number = row.seq ? '#' + row.seq + '  ' : '';
  return (
    <ScrollView testID="setup-result" style={{ flex: 1, backgroundColor: colors.bg }} keyboardShouldPersistTaps="handled">
      <View style={{ width: '100%', maxWidth: 630, alignSelf: 'center', padding: 20, paddingBottom: 52, gap: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Ionicons name="checkmark-circle" size={26} color={colors.running} />
          <View style={{ flex: 1 }}><Heading>{t('setup.ready')}</Heading></View>
          <Pressable testID="setup-close" accessibilityRole="button" accessibilityLabel={t('setup.close')} disabled={!!busy} onPress={() => leave('close')}
            style={{ padding: 12, opacity: busy ? 0.4 : 1 }}>
            <Ionicons name="close" size={21} color={colors.text} />
          </Pressable>
        </View>
        <Panel>
          <Text style={{ fontSize: 17, fontWeight: '600', color: colors.text }}>{number + row.name}</Text>
          {verified ? <SavedSteps steps={plan.steps} expanded={!model} /> : <Note error>{t('setup.partial')}</Note>}
          <Action primary id="open" label={t('setup.open')} disabled={!!busy} icon="open-outline" onPress={() => leave('task')} />
        </Panel>
        {verified && <>
          <Note>{t('setup.start')}</Note>
          {model && <Panel>
            {showModelInfo ? <Text style={{ fontSize: 17, fontWeight: '600', color: colors.text }}>{model.model}</Text> : <ModelInfoHidden />}
            {results.map((answer, i) => <View key={i} style={{ gap: 6 }} testID={'setup-draft-' + i}>
              <Text style={{ fontWeight: '600', fontSize: 14, color: colors.accent }}>{i + 1}. {plan.steps[i]}</Text>
              <Text selectable style={{ fontSize: 15, lineHeight: 23, color: colors.text }}>{answer}</Text>
            </View>)}
            {results.length > 0 && <Action id="copy" label={t(copied ? 'setup.copied' : 'setup.copy')} icon="copy-outline"
              busy={busy === 'copy'} disabled={!!busy} onPress={() => copyDrafts()} />}
            {!!error && !sendError && error !== 'save' && <Note error>{t('setup.err.' + error)}</Note>}
            {results.length < plan.steps.length && <>
              <Note>{t('setup.runHint', { host: showModelInfo ? new URL(model.baseUrl).host : t('settings.modelDisplay.service'), n: plan.steps.length - results.length })}</Note>
              <Action id="run" icon="play-outline" disabled={!!busy} busy={busy === 'draft'} onPress={draft}
                label={t(busy === 'draft' ? 'setup.progress' : results.length ? 'setup.resume' : 'setup.run', { n: results.length + 1 })} />
              {busy === 'draft' && <Action id="cancel" label={t('setup.cancel')} onPress={cancel} />}
            </>}
            {showModelInfo && canSave && (saved ? <Note>{t('setup.saved', { model: model.model })}</Note> : <>
              {showSave && <Note>{t('setup.saveHint', { hub: new URL(cfg.serverUrl).host })}</Note>}
              {error === 'save' && <Note error>{t('setup.err.save')}</Note>}
              <Action id="save" label={t(showSave ? 'setup.saveConfirm' : 'setup.save')} icon="cloud-upload-outline"
                busy={busy === 'save'} disabled={!!busy} onPress={showSave ? save : () => setShowSave(true)} />
            </>)}
          </Panel>}
          <Panel>
            <Text style={{ fontSize: 17, fontWeight: '600', color: colors.text }}>{t('setup.sendTo')}</Text>
            {sent && target ? <>
              <Note>{t('setup.' + sent, { agent: target.alias })}</Note>
              <Action id="chat" label={t('setup.chat')} disabled={!!busy} onPress={() => leave('chat')} />
            </> : <>
              {loadError ? <Note error>{t('setup.loadError')}</Note> : !targets ? <ActivityIndicator /> : !targets.length
                ? <Note>{t(canCreateAgent ? 'setup.empty' : 'setup.noAgentHint')}</Note> : <>
                  <Note>{t('setup.sendHint')}</Note>
                  {targets.length > 6 && <Field id="search" title={t('setup.search')} value={query} editable={!busy}
                    onChangeText={v => { setQuery(v); setTarget(null); setError(''); }} />}
                  {!shown.length && <Note>{t('setup.noMatches')}</Note>}
                  {shown.map(r => <Choice id={'target-' + r.id} key={r.id} selected={target?.id === r.id}
                    label={r.alias} detail={r.runtime || undefined} onPress={() => { if (!busy) { setTarget(r); setError(''); } }} />)}
                  {target && <>
                    <Text style={{ color: colors.text, fontSize: 14, fontWeight: '600' }}>{t('setup.message')}</Text>
                    <Note>{message}</Note>
                    {sendError && <Note error>{t('setup.err.' + error)}</Note>}
                    <Action primary id="send" busy={busy === 'send'} disabled={!!busy} label={t('setup.send', { agent: target.alias })}
                      onPress={() => { void run('send', signal => sendPlan(cfg, target, message, ids.send, signal),
                        receipt => setSent(receipt.queued ? 'queued' : 'sent')); }} />
                  </>}
                </>}
              <View style={{ flexDirection: 'row', justifyContent: 'space-around', flexWrap: 'wrap' }}>
                <Action id="refresh" label={t('setup.refresh')} icon="refresh-outline" disabled={!!busy} onPress={() => { setRefresh(v => v + 1); setError(''); }} />
                {canCreateAgent && <Action id="new" label={t('setup.newNode')} icon="add" disabled={!!busy} onPress={() => setPicker('pick')} />}
              </View>
            </>}
          </Panel>
        </>}
      </View>
      {destination && <DialogFrame testID="setup-leave" title={t('setup.leaveTitle')} closeLabel={t('setup.keep')}
        trapFocus compact maxWidth={420} onClose={stay}>
        <View style={{ gap: 10 }}>
          <Note>{t('setup.leaveHint')}</Note>
          {error === 'copy' && <Note error>{t('setup.err.copy')}</Note>}
          <Action primary id="copy-leave" icon="copy-outline" label={t('setup.copyLeave')}
            busy={busy === 'copy'} onPress={() => copyDrafts(destination)} />
          <Action id="stay" label={t('setup.keep')} onPress={stay} />
          <Action id="discard" disabled={!!busy} label={t('setup.discard')} onPress={() => navigate(destination)} />
        </View>
      </DialogFrame>}
    </ScrollView>
  );
}
