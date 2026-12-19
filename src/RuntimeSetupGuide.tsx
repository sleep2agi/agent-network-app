import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import type { HostSupervisorDaemon } from './api';
import type { LoginView } from './daemon-provider-login';
import DialogFrame from './DialogFrame';
import { Ionicons } from './icons';
import { openExternal } from './open-external';
import RuntimeLogo from './RuntimeLogo';
import { isInstallBusyPhase, phaseDisplayLabel, type RuntimeInstallEntry } from './runtime-install-model';
import { guidePlan, guideSummary, guideTargets, guideTool, type GuideId } from './runtime-setup-guide';
import { colors, onThemeChange, radius } from './theme';
import { Text } from './ui-text';

type Props = {
  host: HostSupervisorDaemon;
  selected?: string;
  supported: (id: GuideId) => boolean;
  allowed: (id: GuideId) => boolean;
  onChoose: (id: GuideId) => void;
  install: RuntimeInstallEntry;
  onInstall?: () => void;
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
  onRecheck: () => Promise<void>;
  disabled: boolean;
  children: ReactNode;
};

// A guide is a preview. Opening it or switching tools must never change the
// underlying runtime/model, start a login or send a create request.
export default function RuntimeSetupGuide(props: Props) {
  const [target, setTarget] = useState<GuideId | null>(null);
  const [checked, setChecked] = useState<GuideId | null>(null);
  const choices = guideTargets(props.host, props.supported);
  if (!choices.length) return <>{props.children}</>;
  const label = choices.length === 2 ? 'Codex / AGY 指引' : guideTool(choices[0]).name + ' 指引';
  return (
    <View style={s.header}>
      {props.children}
      <Pressable accessibilityRole="button" testID="runtime-guide-open" disabled={props.disabled}
        accessibilityLabel={choices.map(id => guideTool(id).name).join(' 和 ') + ' 新手指引'}
        onPress={() => {
          setChecked(null);
          setTarget(choices.find(id => id === props.selected) ?? choices[0]);
        }}
        style={({ pressed }) => [s.trigger, pressed && s.pressed]}>
        <Ionicons name="book-outline" size={15} color={colors.accent} />
        <Text style={[s.link, { color: colors.accent }]}>{label}</Text>
      </Pressable>
      {target && choices.includes(target) && (
        <DialogFrame title="接入 AI" subtitle={'运行主机 · ' + (props.host.hostname || props.host.alias)}
          subtitleLayout="stacked" testID="runtime-guide" closeLabel="关闭接入指引"
          onClose={() => setTarget(null)} trapFocus maxWidth={478}
          footer={<GuideActions {...props} target={target} onRecheck={async () => {
            setChecked(target);
            await props.onRecheck();
          }} onChoose={id => {
            props.onChoose(id);
            setTarget(null);
          }} />}>
          <View style={s.tabs}>
            {choices.map(id => (
              <Pressable key={id} accessibilityRole="tab" accessibilityState={{ selected: target === id }}
                testID={'runtime-guide-tab-' + id} onPress={() => setTarget(id)}
                style={({ pressed }) => [s.tab, { backgroundColor: target === id ? colors.tonalBg : colors.inputBg },
                  pressed && s.pressed]}>
                <RuntimeLogo brand={guideTool(id).brand} size={18} />
                <Text style={[s.tabTitle, { color: target === id ? colors.accent : colors.textSecondary }]}>{guideTool(id).name}</Text>
              </Pressable>
            ))}
          </View>
          <GuideBody key={target} {...props} target={target} checked={checked === target} />
        </DialogFrame>
      )}
    </View>
  );
}

function GuideActions(p: Props & { target: GuideId }) {
  const { target, install, checking, login } = p;
  const plan = guidePlan(p.host, target, install);
  const codex = target === 'codex-app-server';
  const disabled = p.disabled || checking || (codex && (isInstallBusyPhase(install.phase) || login?.busy));
  const canChoose = plan.canSelect && p.allowed(target);
  const primary = canChoose ? { label: '选用 ' + plan.name, action: () => p.onChoose(target) }
    : plan.status === 'pending' ? { label: install.phase === 'unconfirmed' ? '刷新安装状态' : phaseDisplayLabel(install), action: p.onRefreshInstall }
    : codex && plan.status === 'missing_cli' && p.onInstall ? { label: '安装 Codex', action: p.onInstall }
    : codex && plan.status === 'not_logged_in' && login ? { label: login.started ? '查看登录结果' : '登录 Codex', action: login.onPress }
    : null;
  return (
    <View style={s.footer}>
      {plan.status !== 'pending' && (
        <Action primary={!primary} label={checking ? '检测中…' : '重新检测'} disabled={!!disabled}
          testID="runtime-guide-recheck" onPress={() => { void p.onRecheck(); }} />
      )}
      {primary && <Action primary label={codex && login?.busy ? '请稍候…' : primary.label}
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

function GuideBody(p: Props & { target: GuideId; checked: boolean }) {
  const { target, host, install } = p;
  const plan = guidePlan(host, target, install);
  const { status, cli, name, account, command, agentPrompt } = plan;
  const [openFailed, setOpenFailed] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const ready = status === 'ready';
  const codex = target === 'codex-app-server';
  const login = status === 'not_logged_in' && codex ? p.login : undefined;
  const challenge = login?.view?.status === 'awaiting_user' ? login.view.challenge : undefined;
  const hasDirectAction = (status === 'missing_cli' && codex && p.onInstall) || login;
  const intro = status === 'pending'
    ? '请等主机回报结果。关闭指引不会取消安装，请勿重复安装。'
    : status === 'no_network'
    ? '请在运行节点的电脑上检查网络。手机能上网，不代表这台电脑能连到 AI 服务。'
    : status === 'missing_cli'
    ? (codex && p.onInstall ? '点下方「安装 Codex」，安装完成后用 ChatGPT 账号登录。'
      : '把说明发给目标电脑上的 AI 助手，或请管理员在那台电脑上安装。')
    : status === 'not_logged_in'
    ? (login ? '在下方发起登录，按提示在浏览器中授权。授权后回来查看登录结果。'
      : '请让目标电脑上的 AI 助手打开登录页，再由你本人授权。也可以在那台电脑的终端执行下方命令。')
    : ready
    ? (codex ? '默认沿用这台电脑的 Codex 登录。使用已有账号时，无需另填 API Key。'
      : '沿用这台电脑的 Google 登录。第一次创建可以先用默认的 Gemini 模型。')
    : `请先在目标电脑确认已安装 ${cli} 并登录，再重新检测。旧版主机可能不返回登录状态。`;
  return (
    <View style={s.body}>
      <View accessibilityLiveRegion="polite" testID="runtime-guide-status" style={s.status}>
        <Text style={[s.heading, { color: colors.text }]}>{guideSummary(plan)}</Text>
        <Text style={s.bodyText}>{intro}</Text>
      </View>
      {p.checked && !p.checking && (p.feedback || !ready) && (
        <Text accessibilityLiveRegion="polite" style={s.bodyText}>
          {p.feedback || `还没确认 ${name} 可用。如果刚完成操作，请稍后再试。`}
        </Text>
      )}
      {status === 'missing_cli' && codex && install.phase === 'failed' && (
        <Text style={[s.bodyText, { color: colors.failed }]}>安装失败，请重试或交给这台电脑上的 AI 助手处理。</Text>
      )}
      {challenge && (
        <View style={[s.challenge, { backgroundColor: colors.inputBg }]}>
          <Text style={s.bodyText}>只在官方授权页输入此码，请勿转发。</Text>
          <Text selectable style={[s.heading, { color: colors.text }]}>{challenge.userCode}</Text>
          <Pressable accessibilityRole="link" testID="runtime-guide-verify" style={s.trigger}
            onPress={async () => setOpenFailed(!(await openExternal(challenge.verificationUrl)))}>
            <Text style={[s.link, { color: colors.accent }]}>打开授权页</Text>
            <Ionicons name="open-outline" color={colors.accent} size={15} />
          </Pressable>
          {openFailed && <Text selectable style={[s.bodyText, { color: colors.text }]}>{challenge.verificationUrl}</Text>}
        </View>
      )}
      {login?.note && <Text accessibilityLiveRegion="polite" style={s.bodyText}>{login.note}</Text>}
      {hasDirectAction && !login?.started && (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: advanced }}
          testID="runtime-guide-other" style={s.trigger} onPress={() => setAdvanced(v => !v)}>
          <Ionicons name={advanced ? 'chevron-up' : 'chevron-down'} size={14} color={colors.accent} />
          <Text style={[s.link, { color: colors.accent }]}>{login ? '其他登录方式' : '其他安装方式'}</Text>
        </Pressable>
      )}
      {(!hasDirectAction || advanced || !!login?.note) && !login?.started && (
        <>
          {agentPrompt && <CopyLine key={status} label="复制说明给 AI 助手" text={agentPrompt} />}
          {command && (
            <View style={s.command}>
              {hasDirectAction || status === 'missing_cli' ? <Text style={s.bodyText}>也可在目标电脑的终端执行</Text> : null}
              <CopyLine key={command} label="复制命令" text={command} showText />
            </View>
          )}
        </>
      )}
      {plan.warning && <Text style={s.bodyText}>{plan.warning}</Text>}
      <View style={[s.steps, { borderColor: colors.border }]}>
        <Step number={1} title={`在目标电脑安装 ${cli}`} done={ready || status === 'not_logged_in' || !!plan.detected} />
        <Step number={2} title={`登录 ${account} 账号，回到这里重新检测`} done={ready} />
        <Step number={3} title={`选用 ${name}，确认目录并创建节点`} />
      </View>
      <Text style={s.bodyText}>上线后试发「只回复已连接，不要修改文件」。</Text>
    </View>
  );
}

function CopyLine({ label, text, showText }: { label: string; text: string; showText?: boolean }) {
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
        {result === 'ok' ? (showText ? '命令已复制' : '已复制，发给目标电脑上的 AI 助手') : '复制失败，请手动复制下方内容。\n' + text}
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
  tab: { flexGrow: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, paddingHorizontal: 8, borderRadius: radius.control },
  tabTitle: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  body: { gap: 10, marginTop: 11 },
  status: { gap: 5 },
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
  action: { minHeight: 44, paddingHorizontal: 10, paddingVertical: 8, flexGrow: 1, alignItems: 'center', justifyContent: 'center', borderRadius: radius.control },
  actionText: { fontSize: 14, fontWeight: '600', lineHeight: 20, textAlign: 'center' },
});
let s = makeStyles();
onThemeChange(() => { s = makeStyles(); });
