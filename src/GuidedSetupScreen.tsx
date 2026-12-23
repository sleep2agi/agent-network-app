import { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';
import { Ionicons } from './icons';
import { Text } from './ui-text';
import { colors, radius } from './theme';
import { t } from './i18n';
import ModelInfoHidden from './ModelInfoHidden';
import { useShowModelInfo } from './model-display-prefs';
import { createDashboardRequestId, type HubConfig } from './api';
import type { Requirement } from './requirements-model';
import { taskScopeKey, updateTaskItems } from './task-board-store';
import { Action, Choice, Field, Heading, Note, Panel } from './GuidedSetupControls';
import HubProviderManagementScreen from './HubProviderManagementScreen';
import HubTokenManagementScreen from './HubTokenManagementScreen';
import { useSetupDirectory, type SetupTool } from './use-setup-directory';
import { generateSetup } from './setup-provider-api';
import { createPlan } from './guided-setup-api';
import { containsCredential, normalizeModel, parsePlan, recipes, templatePlan, validPlan,
  type Plan, type Recipe, type SetupModel } from './guided-setup';
import SetupModelFields from './SetupModelFields';
import { initialSetupModel, needsKey } from './setup-providers';
import SetupResult from './SetupResult';
import { useSetupJob } from './use-setup-job';

const icons = { publish: 'videocam-outline', dev: 'code-slash-outline', research: 'search-outline', organize: 'list-outline' } as const;
const phases = ['source', 'goal', 'review'];
export const column = { width: '100%', maxWidth: 630, alignSelf: 'center', paddingHorizontal: 20 } as const;

export type GuideProps = {
  cfg: HubConfig;
  preferTemplates?: boolean;
  onClose: () => void;
  onOpenTask: (id: string) => void;
  onChat: (alias: string, networkId: string) => void;
};

export default function GuidedSetupScreen(props: GuideProps) {
  const { serverUrl, profileId, token, username, networkId } = props.cfg;
  const session = useMemo(() => createDashboardRequestId(), [serverUrl, profileId, token, username, networkId]);
  return <GuidedSetupFlow key={session} {...props} />;
}

function GuidedSetupFlow(props: GuideProps) {
  const showModelInfo = useShowModelInfo();
  const { cfg, onClose } = props;
  const scope = useMemo(() => ({ ...cfg }), [cfg.serverUrl, cfg.networkId, cfg.profileId, cfg.token, cfg.username]);
  const [choice, setModel] = useState<SetupModel | null | undefined>(props.preferTemplates ? null : undefined);
  const [tool, setTool] = useState<SetupTool | null>(null);
  const catalog = useSetupDirectory(scope, tool);
  const model = choice === undefined ? initialSetupModel(catalog.directory, scope.networkId ?? '') : choice;
  const [step, setStep] = useState(0);
  const [showTools, setShowTools] = useState(false);
  // Planning from a template needs no provider. Keep saved providers selectable without management or retry notices.
  const showProviderTools = !!model || showTools;
  const [goal, setGoal] = useState('');
  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [ai, setAi] = useState(false);
  const [created, setCreated] = useState<Requirement | null>(null);
  const [requestId, setRequestId] = useState('');
  const { busy, error, setError, run, cancel } = useSetupJob();
  const scroll = useRef<ScrollView>(null);
  const normalized = model && normalizeModel(model);
  const templateOnly = !showModelInfo && (!normalized || needsKey(normalized));
  const locked = !!busy || !!requestId;

  function go(to: number) {
    setError('');
    setStep(to);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }
  function openTool(destination: SetupTool) {
    // Leaving the form clears the temporary key. Reload the catalog on return.
    if (model) setModel(model.saved || !choice ? undefined : { ...model, key: '' });
    setError('');
    setTool(destination);
  }
  function back() {
    if (tool) { setTool(null); return; }
    if (busy === 'plan') { cancel(); return; }
    if (!busy) step && !requestId ? go(step - 1) : onClose();
  }
  useEffect(() => {
    if (created) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { back(); return true; });
    return () => sub.remove();
  }, [busy, step, requestId, created, onClose, tool]);

  if (tool === 'providers') return <HubProviderManagementScreen cfg={scope} onBack={back} />;
  if (tool === 'keys') return <HubTokenManagementScreen cfg={scope} onBack={back} />;

  if (created && plan) {
    return <SetupResult {...props} cfg={scope} row={created} plan={plan} model={ai ? normalized : null} />;
  }

  function chooseTemplate() {
    if (containsCredential(goal, model?.key ?? '')) { setError('setup.err.goal'); return; }
    const selected = recipe || 'organize';
    const prepared = templatePlan(selected, goal.trim() === t('setup.' + selected + '.goal') ? '' : goal);
    if (!validPlan(prepared, model?.key ?? '')) { setError('setup.err.goal'); return; }
    setPlan(prepared);
    setAi(false);
    go(2);
  }

  function next() {
    if (busy) return;
    if (!step) {
      if (templateOnly) { setModel(null); go(1); return; }
      if (model && !normalized) { setError('setup.invalid'); return; }
      if (normalized && needsKey(normalized)) { setError('setup.keyRequired'); return; }
      if (model) setModel(normalized);
      go(1);
    } else if (step === 1) {
      if (!goal.trim() || containsCredential(goal, model?.key ?? '')) { setError('setup.err.goal'); return; }
      if (!normalized) { chooseTemplate(); return; }
      void run('plan', async signal => {
        const result = await generateSetup(scope, normalized, { goal: goal.trim() }, signal);
        const proposal = parsePlan(result, goal.trim(), normalized.key);
        if (!proposal) throw new Error('bad_response');
        return proposal;
      }, proposal => { setPlan(proposal); setAi(true); go(2); });
    } else if (plan) {
      if (!scope.networkId) { setError('setup.err.network'); return; }
      const clean = { title: plan.title.trim(), goal: plan.goal.trim(), steps: plan.steps.map(s => s.trim()) };
      if (!validPlan(clean, model?.key ?? '')) { setError('setup.err.invalid'); return; }
      const id = requestId || createDashboardRequestId();
      setRequestId(id);
      setPlan(clean);
      void run('create', () => createPlan(scope, clean, id), row => {
        updateTaskItems(taskScopeKey(scope), rows => [row, ...rows.filter(item => item.id !== row.id)]);
        if (!ai) setModel(null);
        setCreated(row);
      });
    }
  }

  const primary = busy === 'plan' ? 'progress' : busy === 'create' ? 'writing'
    : !step ? 'next' : step === 1 ? model ? 'generate' : 'template' : requestId ? 'retryCreate' : 'create';
  return (
    <KeyboardAvoidingView testID="guided-setup" behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={[column, { paddingVertical: 10, gap: 6 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Pressable testID="setup-back" accessibilityRole="button" accessibilityLabel={t(step && !requestId ? 'setup.back' : 'setup.close')}
            disabled={!!busy} onPress={back} style={{ width: 44, height: 44, justifyContent: 'center', opacity: busy ? 0.4 : 1 }}>
            <Ionicons size={23} name={step && !requestId ? 'chevron-back' : 'close'} color={colors.text} />
          </Pressable>
          <Text style={{ fontWeight: '600', fontSize: 16, color: colors.text }}>{t('setup.entry')}</Text>
          <Text style={{ fontSize: 13, width: 44, textAlign: 'right', color: colors.textSecondary }}>{step + 1} / 3</Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }} accessibilityLiveRegion="polite">
          {phases.map((name, i) => <View key={name} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1, flexGrow: i < 2 ? 1 : 0 }}>
            <View style={{ width: 24, height: 24, borderRadius: radius.pill, justifyContent: 'center', alignItems: 'center',
              backgroundColor: i === step ? colors.accent : i < step ? colors.tonalBg : colors.inputBg }}>
              {i < step ? <Ionicons name="checkmark" color={colors.accent} size={16} />
                : <Text style={{ color: i === step ? colors.onAccent : colors.textSecondary, fontSize: 13, fontWeight: '600' }}>{i + 1}</Text>}
            </View>
            <Text style={{ flexShrink: 1, fontSize: 13, fontWeight: i === step ? '600' : '400', color: i === step ? colors.accent : colors.textSecondary }}>{t('setup.' + name)}</Text>
            {i < 2 && <View style={{ flex: 1, height: 1, backgroundColor: i < step ? colors.accent : colors.border }} />}
          </View>)}
        </View>
      </View>
      <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets={false}>
        <View style={[column, { gap: 13, paddingVertical: 12, paddingBottom: 24 }]}>
          {step === 0 && !showModelInfo ? <>
            <Heading>{t(templateOnly ? 'setup.none' : 'settings.modelDisplay.ready')}</Heading>
            <ModelInfoHidden />
            {templateOnly ? <Note>{t('setup.noKey')}</Note> :
              <Action id="skip" label={t('setup.none')} onPress={() => { setModel(null); go(1); }} />}
          </> : step === 0 ? <>
            <SetupModelFields model={model} reload={catalog.reload} manager={showProviderTools ? catalog.manager : null}
              directory={showProviderTools ? catalog.directory : catalog.directory ?? undefined}
              networkId={scope.networkId ?? ''} onManage={openTool} onChange={value => { setModel(value); setError(''); }}
              onSkip={() => { setModel(null); go(1); }} />
            {!model && catalog.manager && <Pressable testID="setup-tools" accessibilityRole="button" accessibilityState={{ expanded: showTools }}
              onPress={() => setShowTools(v => !v)} style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Ionicons name={showTools ? 'chevron-up' : 'chevron-down'} color={colors.textSecondary} size={15} />
              <Text style={{ flexShrink: 1, color: colors.textSecondary, fontSize: 14 }}>{t('setup.tools')}</Text>
            </Pressable>}
          </> : step === 1 ? <>
            <Heading>{t('setup.goalTitle')}</Heading>
            <Field id="goal" title={t('setup.goalHint')} placeholder={t('setup.prompt')} multiline maxLength={800}
              value={goal} editable={!busy} onChangeText={value => { setGoal(value); setError(''); }} />
            <Note>{t('setup.examples')}</Note>
            <View style={{ gap: 9 }} pointerEvents={busy ? 'none' : 'auto'}>
              {recipes.map(r => <Choice key={r} id={r} label={t('setup.' + r)} icon={icons[r]}
                detail={t('setup.' + r + '.goal')} selected={recipe === r}
                onPress={() => { if (!busy) { setRecipe(r); setGoal(t('setup.' + r + '.goal')); setError(''); } }} />)}
            </View>
            {normalized && <Note>{t(normalized.saved?.viaHub ? 'setup.viaHub' : 'setup.toHost', {
              host: showModelInfo ? new URL(normalized.baseUrl).host : t('settings.modelDisplay.service'),
            })}</Note>}
          </> : plan && <>
            <Heading>{t('setup.reviewTitle')}</Heading>
            <Panel>
              <Text style={{ fontSize: 13, fontWeight: '600', color: colors.accent }}>{ai ? [t('setup.ai'), showModelInfo && normalized?.model].filter(Boolean).join(' · ') : t('setup.manual')}</Text>
              <Note>{plan.goal}</Note>
            </Panel>
            <Field id="title" title={t('setup.title')} value={plan.title} maxLength={80} editable={!locked}
              onChangeText={title => { setPlan({ ...plan, title }); setError(''); }} />
            <Note>{t('setup.order')}</Note>
            {plan.steps.map((s, i) => <View key={i} style={{ flexDirection: 'row', gap: 11, alignItems: 'flex-start' }}>
              <View style={{ width: 27, height: 27, borderRadius: radius.pill, backgroundColor: colors.tonalBg, marginTop: 9, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontSize: 14, fontWeight: '600', color: colors.accent }}>{i + 1}</Text>
              </View>
              <View style={{ flex: 1 }}>
              <Field hideLabel id={'step-' + i} title={(i + 1) + '  ·  ' + t('setup.order')} value={s} multiline
              maxLength={240} editable={!locked} onChangeText={value => {
                setPlan({ ...plan, steps: plan.steps.map((prev, j) => i === j ? value : prev) });
                setError('');
              }} />
              </View>
            </View>)}
            <Note>{t('setup.preview')}</Note>
          </>}
        </View>
      </ScrollView>
      <View style={{ backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.border }}>
        <View style={[column, { paddingVertical: 12, gap: 8 }]}>
          {!!error && <Note error>{t(error.includes('.') ? error : 'setup.err.' + error)}</Note>}
          {step === 1 && normalized && !!error && !!goal.trim() && !containsCredential(goal, normalized.key)
            && <Action id="fallback" label={t('setup.template')} onPress={chooseTemplate} />}
          {busy === 'plan' && <Action id="cancel" label={t('setup.cancel')} onPress={cancel} />}
          <Action primary id="next" onPress={next} busy={!!busy} label={t(!step && (templateOnly || !model) ? 'setup.pickExample' : 'setup.' + primary)} />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}
