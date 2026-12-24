import { useImperativeHandle, useState, type ReactNode, type Ref } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import type { HostSupervisorDaemon, HubConfig } from './api';
import { useLocalCodexService, type LocalServiceAction } from './use-local-codex-service';
import type { LoginView } from './daemon-provider-login';
import DialogFrame from './DialogFrame';
import { Ionicons } from './icons';
import { openExternal } from './open-external';
import RuntimeLogo from './RuntimeLogo';
import { isInstallBusyPhase, phaseDisplayLabel, type RuntimeInstallEntry } from './runtime-install-model';
import { guidePlan, guideTargets, guideTool, type GuideId } from './runtime-setup-guide';
import { readinessFor } from './runtime-readiness';
import { detectOpenCodeV2Only } from './local-quick-create';
import { unavailableAiCommand } from './unavailable-ai-reason';
import { useTranslation } from './i18n-react';
import './i18n-guided-setup';
import { colors, onThemeChange, radius } from './theme';
import { Text } from './ui-text';

const claude = 'claude-code-cli';
type Target = GuideId | typeof claude;
type Choice = Target | 'opencode-cli';
const tool = (id: Target) => id === claude
  ? { name: 'Claude Code', brand: 'claude', cli: 'Claude Code', account: 'Claude' } as const : guideTool(id);

// Claude Code uses the host CLI, never the Codex sign-in or install callbacks.
function preparation({ host, install }: Props, id: Target) {
  if (id !== claude) return guidePlan(host, id, install);
  const view = readinessFor(host, id);
  return { ...tool(id), status: view.state ?? 'unknown', canSelect: view.selectable, detected: view.cliDetected,
    command: unavailableAiCommand(id, view.state), agentPrompt: null, warning: view.sharedLoginWarning };
}

type Props = {
  host: HostSupervisorDaemon;
  selected?: string;
  supported: (id: Choice) => boolean;
  allowed: (id: Choice) => boolean;
  onChoose: (id: Choice) => void;
  install: RuntimeInstallEntry;
  openCodexRef?: Ref<() => void>;
  canManageInstall?: boolean;
  onInstall?: () => void;
  localWorkspace?: HubConfig;
  onRefreshInstall: () => void;
  login?: {
    busy: boolean;
    started: boolean;
    view: LoginView | null;
    note: string | null;
    onPress: () => void;
  };
  checking: boolean;
  feedback?: string | null;
  onRecheck: (opts?: { afterLocalRestart: AbortSignal }) => Promise<void>;
  disabled: boolean;
  children: ReactNode;
};

// A guide is a preview. Opening it or switching tools must never change the
// underlying runtime/model, start a login or send a create request.
export default function RuntimeSetupGuide(props: Props) {
  const { t } = useTranslation();
  const [page, setPage] = useState<Target | 'codex-only' | null>(null);
  const direct = page === 'codex-only';
  const target = page === 'codex-only' ? 'codex-app-server' : page;
  const [checked, setChecked] = useState<Target | null>(null);
  const service = useLocalCodexService(
    target === 'codex-app-server' && props.canManageInstall && !props.onInstall && !props.disabled
      ? props.localWorkspace : undefined, props.host, props.onRecheck);
  const choices: Target[] = guideTargets(props.host, props.supported);
  // The unavailable row opens the same host-scoped guide. Installation
  // still requires its explicit, permission-checked confirmation button.
  useImperativeHandle(props.openCodexRef, () => () => {
    if (props.disabled || !choices.includes('codex-app-server')) return;
    setChecked(null);
    setPage('codex-only');
  });
  if (props.supported(claude) && props.host.runtime_readiness?.[claude]?.state !== 'unsupported_version'
    && (choices.length || readinessFor(props.host, claude).state !== 'ready')) choices.push(claude);
  if (!choices.length) return <>{props.children}</>;
  const ready = choices.filter(id => preparation(props, id).status === 'ready').length;
  // Both pickers default to the bundled model on switching to OpenCode V1. Never reset a user's current model.
  const openCodeSelected = props.selected === 'opencode-cli';
  const preset = props.supported('opencode-cli') && props.allowed('opencode-cli')
    && readinessFor(props.host, 'opencode-cli').state === 'ready' && !detectOpenCodeV2Only(props.host);
  const label = t(preset ? 'setup.cli.choices' : 'setup.cli.guide', { ready, count: choices.length });
  return (
    <View style={s.header}>
      {props.children}
      <Pressable accessibilityRole="button" testID="runtime-guide-open" disabled={props.disabled}
        accessibilityLabel={label + ' · ' + choices.map(id => tool(id).name).join(', ')}
        onPress={() => {
          setChecked(null);
          setPage(choices.find(id => id === props.selected) ?? choices[0]);
        }}
        style={({ pressed }) => [s.trigger, pressed && s.pressed]}>
        <Ionicons name="help-circle-outline" size={17} color={colors.accent} />
        <Text style={[s.link, { color: colors.accent }]}>{label}</Text>
      </Pressable>
      {target && choices.includes(target) && (
        <DialogFrame title={direct ? 'Codex' : t('setup.cli.title')} subtitle={props.host.hostname || props.host.alias}
          subtitleLayout="stacked" testID="runtime-guide" closeLabel={t('setup.close')}
          onClose={() => setPage(null)} trapFocus maxWidth={478}
          footer={<GuideActions {...props} service={service} target={target} onRecheck={async () => {
            setChecked(target);
            await props.onRecheck();
          }} onChoose={id => {
            props.onChoose(id);
            setPage(null);
          }} />}>
          {!direct && preset && <Pressable testID="runtime-guide-preset" accessibilityRole="button"
            accessibilityState={{ selected: openCodeSelected, disabled: props.disabled || openCodeSelected }}
            disabled={props.disabled || openCodeSelected} onPress={() => { props.onChoose('opencode-cli'); setPage(null); }}
            style={({ pressed }) => [s.copy, { marginBottom: 12, paddingVertical: 8, gap: 8, backgroundColor: colors.tonalBg }, pressed && s.pressed]}>
            <RuntimeLogo brand="opencode" size={19} />
            <Text style={[s.link, { flex: 1, color: colors.accent }]}>{t(openCodeSelected ? 'setup.cli.selected' : 'setup.cli.preset')}</Text>
            <Ionicons name={openCodeSelected ? 'checkmark-circle' : 'arrow-forward'} size={17} color={colors.accent} />
          </Pressable>}
          {!direct && <View accessibilityRole="tablist" style={s.tabs}>
            {choices.map(id => {
              const status = preparation(props, id).status;
              return <Pressable key={id} accessibilityRole="tab" accessibilityState={{ selected: target === id }}
                testID={'runtime-guide-tab-' + id} onPress={() => setPage(id)}
                style={({ pressed }) => [s.tab, { borderWidth: 1, borderColor: target === id ? colors.accent : colors.border,
                  backgroundColor: target === id ? colors.tonalBg : colors.card },
                  pressed && s.pressed]}>
                <RuntimeLogo brand={tool(id).brand} size={20} />
                <Text style={[s.tabTitle, { color: target === id ? colors.accent : colors.text }]}>{id === 'antigravity-acp' ? 'AGY' : tool(id).name}</Text>
                <Text style={{ fontSize: 12, textAlign: 'center', color: status === 'ready' ? colors.running : colors.textSecondary }}>
                  {t('setup.cli.' + status)}
                </Text>
              </Pressable>;
            })}
          </View>}
          <GuideBody key={target} service={service} {...props} target={target} checked={checked === target} />
        </DialogFrame>
      )}
    </View>
  );
}

function GuideActions(p: Props & { target: Target; service: LocalServiceAction }) {
  const { language, t } = useTranslation();
  const { target, install, checking, login } = p;
  const plan = preparation(p, target);
  const codex = target === 'codex-app-server';
  const service = codex && plan.status === 'missing_cli' ? p.service : undefined;
  const disabled = service?.busy || p.disabled || checking || (codex && (isInstallBusyPhase(install.phase) || login?.busy));
  const canChoose = plan.canSelect && p.allowed(target);
  const primary = canChoose ? { label: t('setup.cli.choose', { name: plan.name }), action: () => p.onChoose(target) }
    : plan.status === 'pending' ? { label: install.phase === 'unconfirmed' ? t('setup.cli.refresh')
      : language === 'en' ? 'Checking installation…' : phaseDisplayLabel(install), action: p.onRefreshInstall }
    : codex && plan.status === 'missing_cli' && p.onInstall ? { label: t('setup.cli.install'), action: p.onInstall }
    : codex && plan.status === 'not_logged_in' && login ? { label: t(login.started ? 'setup.cli.result' : 'setup.cli.signIn'), action: login.onPress }
    : null;
  return (
    <View style={s.footer}>
      {service?.cancel ? (
        <Action primary={false} label={t('setup.service.cancel')} testID="local-service-cancel"
          disabled={!!disabled} onPress={service.cancel} />
      ) : plan.status !== 'pending' && (
        <Action primary={!primary && !service?.action && !service?.busy} label={t(checking ? 'setup.cli.checking' : 'setup.cli.retry')} disabled={!!disabled}
          testID="runtime-guide-recheck" onPress={() => { void p.onRecheck(); }} />
      )}
      {service?.action && <Action primary label={t('setup.service.' + service.action)}
        disabled={!!disabled} testID={'local-service-' + service.action} onPress={service.run} />}
      {primary && <Action primary label={codex && login?.busy ? t('setup.cli.checking') : primary.label}
        disabled={!!disabled} testID="runtime-guide-primary" onPress={primary.action} />}
    </View>
  );
}

function Action({ label, primary, onPress, disabled, testID }: {
  label: string; primary: boolean; onPress: () => void; disabled: boolean; testID: string;
}) {
  return (
    <Pressable accessibilityRole="button" testID={testID} disabled={disabled} accessibilityState={{ disabled }}
      onPress={onPress} style={({ pressed }) => [s.action, { backgroundColor: primary ? colors.solidBrand : colors.inputBg },
        (pressed || disabled) && s.pressed]}>
      <Text style={[s.actionText, { color: primary ? colors.onSolid : colors.text }]}>{label}</Text>
    </Pressable>
  );
}

function GuideBody(p: Props & { target: Target; checked: boolean; service: LocalServiceAction }) {
  const { language, t } = useTranslation();
  const { target, host, install } = p;
  const plan = preparation(p, target);
  const { status, cli, name, account, command, agentPrompt } = plan;
  const [openFailed, setOpenFailed] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const ready = status === 'ready';
  const codex = target === 'codex-app-server';
  const login = status === 'not_logged_in' && codex ? p.login : undefined;
  const challenge = login?.view?.status === 'awaiting_user' ? login.view.challenge : undefined;
  const service = codex && status === 'missing_cli' ? p.service : undefined;
  const hasDirectAction = service || (status === 'missing_cli' && codex && p.onInstall) || login;
  const en = language === 'en';
  const values = { cli, name, account };
  const hint = hasDirectAction ? status + '.direct'
    : codex && status === 'missing_cli' && p.canManageInstall !== undefined
      ? (p.canManageInstall ? 'missing_cli.host' : 'missing_cli.permission')
      : status;
  const prompt = en && agentPrompt
    ? `Check ${cli} on this computer for the ANet service user. Ask before installing. ${status === 'not_logged_in' ? 'Start sign-in with ' + command + '. ' : ''}Let me sign in to ${account} myself. Do not access secrets, codes or change existing agents. Remind me to recheck in ANet.`
    : agentPrompt;
  return (
    <View style={s.body}>
      <View accessibilityLiveRegion="polite" testID="runtime-guide-status" style={s.status}>
        <Text style={[s.heading, { color: colors.text }]}>{service ? t('setup.service.title')
          : t('setup.cli.title.' + (status === 'unknown' && plan.detected ? 'detected' : status), values)}</Text>
        <Text style={s.bodyText}>{service ? t('setup.service.' + service.stage) : t('setup.cli.hint.' + hint, values)}</Text>
      </View>
      {p.checked && !p.checking && (p.feedback || !ready) && (
        <Text accessibilityLiveRegion="polite" style={s.bodyText}>
          {(!en && p.feedback) || t(ready ? 'setup.cli.ready' : 'setup.cli.unconfirmed', values)}
        </Text>
      )}
      {status === 'missing_cli' && codex && install.phase === 'failed' && (
        <Text style={[s.bodyText, { color: colors.failed }]}>{t('setup.cli.failed')}</Text>
      )}
      {challenge && (
        <View style={[s.challenge, { backgroundColor: colors.inputBg }]}>
          <Text style={s.bodyText}>{t('setup.cli.private')}</Text>
          <Text selectable style={[s.heading, { color: colors.text }]}>{challenge.userCode}</Text>
          <Pressable accessibilityRole="link" testID="runtime-guide-verify" style={s.trigger}
            onPress={async () => setOpenFailed(!(await openExternal(challenge.verificationUrl)))}>
            <Text style={[s.link, { color: colors.accent }]}>{t('setup.cli.verify')}</Text>
            <Ionicons name="open-outline" color={colors.accent} size={15} />
          </Pressable>
          {openFailed && <Text selectable style={[s.bodyText, { color: colors.text }]}>{challenge.verificationUrl}</Text>}
        </View>
      )}
      {login?.note && <Text accessibilityLiveRegion="polite" style={s.bodyText}>
        {en ? login.view?.status === 'authenticated' ? 'Authorized. Checking this computer…'
          : 'Sign-in is unavailable. Ask an admin for access or sign in on the host, then recheck.' : login.note}
      </Text>}
      {hasDirectAction && !login?.started && (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: advanced }}
          testID="runtime-guide-other" style={s.trigger} onPress={() => setAdvanced(v => !v)}>
          <Ionicons name={advanced ? 'chevron-up' : 'chevron-down'} size={14} color={colors.accent} />
          <Text style={[s.link, { color: colors.accent }]}>{t(login ? 'setup.cli.altLogin' : 'setup.cli.altInstall')}</Text>
        </Pressable>
      )}
      {(!hasDirectAction || advanced || !!login?.note) && !login?.started && (
        <>
          {prompt && <CopyLine key={status} label={t('setup.cli.prompt')} text={prompt} />}
          {command && (
            <View style={s.command}>
              {!!prompt && <Text style={s.bodyText}>{t('setup.cli.terminal')}</Text>}
              <CopyLine key={command} label={t('setup.cli.copy')} text={command} showText />
            </View>
          )}
        </>
      )}
      {plan.warning && <Text style={s.bodyText}>{en ? 'This sign-in is shared by ' + Math.floor(host.runtime_readiness?.[target]?.shared_login_count ?? 0) + ' agents.' : plan.warning}</Text>}
      <View style={[s.steps, { borderColor: colors.border }]}>
        <Step number={1} title={t('setup.cli.step.0', values)} done={ready || status === 'not_logged_in' || !!plan.detected} />
        <Step number={2} title={t('setup.cli.step.1', values)} done={ready} />
        <Step number={3} title={t('setup.cli.step.2', values)} />
      </View>
    </View>
  );
}

function CopyLine({ label, text, showText }: { label: string; text: string; showText?: boolean }) {
  const { t } = useTranslation();
  const [result, setResult] = useState<'ok' | 'error'>();
  const copy = async () => {
    try { setResult(await Clipboard.setStringAsync(text) ? 'ok' : 'error'); }
    catch { setResult('error'); }
  };
  return (
    <View>
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={copy}
        testID={showText ? 'runtime-guide-command' : 'runtime-guide-prompt'}
        style={({ pressed }) => [s.copy, { backgroundColor: colors.inputBg }, pressed && s.pressed]}>
        <Text selectable={false} style={[s.code, { color: colors.text }]}>{showText ? text : label}</Text>
        <Ionicons name={result === 'ok' ? 'checkmark' : 'copy-outline'} size={16} color={colors.accent} />
      </Pressable>
      {result && <Text accessibilityLiveRegion="polite" selectable style={[s.caption, { color: colors.textSecondary }]}>
        {result === 'ok' ? t(showText ? 'setup.cli.copied' : 'setup.cli.promptCopied') : t('setup.cli.copyFailed') + '\n' + text}
      </Text>}
    </View>
  );
}

function Step({ number, title, done }: { number: number; title: string; done?: boolean }) {
  return (
    <View style={s.step}>
      {done ? <Ionicons name="checkmark-circle" size={20} color={colors.running} /> :
        <Text style={[s.number, { color: colors.textSecondary, backgroundColor: colors.inputBg }]}>{number}</Text>}
      <Text style={[s.stepText, { color: done ? colors.textSecondary : colors.text }]}>{title}</Text>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 6 },
  trigger: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 44, paddingHorizontal: 3 },
  link: { fontWeight: '600', fontSize: 13, lineHeight: 18 },
  pressed: { opacity: 0.65 },
  tabs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: 10, paddingHorizontal: 3, borderRadius: radius.control },
  tabTitle: { fontSize: 13, textAlign: 'center', lineHeight: 18, fontWeight: '600' },
  body: { gap: 10, marginTop: 11 },
  status: { marginTop: 7, gap: 5 },
  heading: { fontSize: 18, lineHeight: 25, fontWeight: '600' },
  bodyText: { fontSize: 14, lineHeight: 21, color: colors.textSecondary },
  command: { gap: 6 },
  challenge: { gap: 4, borderRadius: radius.control, padding: 12, alignItems: 'center' },
  copy: { minHeight: 44, paddingHorizontal: 12, borderRadius: radius.item, flexDirection: 'row', alignItems: 'center', gap: 10 },
  code: { flex: 1, fontSize: 13, lineHeight: 19, fontWeight: '500' },
  caption: { fontSize: 13, lineHeight: 19, marginTop: 4 },
  steps: { borderTopWidth: StyleSheet.hairlineWidth, gap: 10, paddingTop: 14, marginTop: 2 },
  step: { flexDirection: 'row', gap: 9, alignItems: 'flex-start' },
  number: { width: 20, textAlign: 'center', lineHeight: 20, fontSize: 12, fontWeight: '600', borderRadius: radius.control, overflow: 'hidden' },
  stepText: { flex: 1, fontSize: 13, lineHeight: 20 },
  footer: { flexDirection: 'row', alignItems: 'stretch', flexWrap: 'wrap', gap: 8 },
  action: { maxWidth: '100%', minHeight: 44, paddingHorizontal: 10, paddingVertical: 8, flexGrow: 1, alignItems: 'center', justifyContent: 'center', borderRadius: radius.control },
  actionText: { fontSize: 14, fontWeight: '600', lineHeight: 20, textAlign: 'center' },
});
let s = makeStyles();
onThemeChange(() => { s = makeStyles(); });
