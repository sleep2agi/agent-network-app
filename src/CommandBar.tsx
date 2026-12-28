import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Platform, Pressable, useWindowDimensions, View } from 'react-native';
import DialogFrame from './DialogFrame';
import { TaskTreeDrawer } from './TaskTreeDrawer';
import { createDashboardRequestId, type HubConfig } from './api';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import { onThemeChange, radius, resolvePalette, themeMode, themeStyle, themeVisualKey, type ThemeMode } from './theme';
import { useTranslation } from './i18n-react';
import { listProjects } from './requirements-hub';
import { useVoiceInput } from './useVoiceInput';
import { CommanderPicker } from './CommanderPicker';
import { commandBody, commanderPath, commandFetch, readCommand, type Choice, type Command, type Reply } from './command-entry';

const hit = { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' } as const;
const row = { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 } as const;
type Props = { cfg: HubConfig; network?: string; mode?: ThemeMode };

export function CommandBar({ cfg, network, mode }: Props) {
  const [opened, open] = useState<HubConfig>();
  useSyncExternalStore(onThemeChange, themeVisualKey, themeVisualKey);
  const p = resolvePalette(mode ?? themeMode(), themeStyle());
  const label = useTranslation().language === 'zh' ? '下达指令' : 'Give command';
  const active = opened && opened.networkId === network && opened.serverUrl === cfg.serverUrl && opened.token === cfg.token;
  useEffect(() => { if (!active) open(undefined); }, [active]);
  if (!network) return null;
  return <>
    <Pressable testID="command-open" accessibilityLabel={label} accessibilityRole="button" style={hit}
      onPress={() => open({ ...cfg, networkId: network })}>
      <Ionicons name="megaphone-outline" color={p.text} size={19} />
    </Pressable>
    {active && <Editor cfg={opened} p={p} title={label} close={() => open(undefined)} />}
  </>;
}

function Editor({ cfg, p, title, close }: { cfg: HubConfig; p: ReturnType<typeof resolvePalette>; title: string; close: () => void }) {
  const net = cfg.networkId!;
  const phone = useWindowDimensions().width < 640;
  const zh = useTranslation().language === 'zh';
  const [text, write] = useState('');
  const [team, setTeam] = useState<Choice>();
  const [project, setProject] = useState<Choice>();
  const [menu, show] = useState<'team' | 'project'>();
  const [choices, list] = useState<Choice[]>();
  const [commander, name] = useState('');
  const [reply, set] = useState<Reply>();
  const [hint, tell] = useState('');
  const [busy, wait] = useState(false);
  const lock = useRef(false);
  const gate = reply?.kind === 'confirm' ? reply : undefined;
  const receipt = reply && 'id' in reply ? reply : undefined;
  const draft = useMemo<Command>(() => ({ network_id: net, text: text.trim(), client_request_id: createDashboardRequestId(),
    scope: { team_id: team?.id, project_id: project?.id } }), [net, text, team, project]);
  const voice = useVoiceInput({ cfg, suspended: busy || !!gate || !!receipt, onNotice: tell,
    onInsert: value => { write(old => old + value); set(undefined); }, sendOnRelease: () => false });
  const [seconds, tick] = useState(0);
  const submitted = useRef(false);
  useEffect(() => {
    let live = true;
    void commandFetch(cfg, commanderPath(net)).then(({ data, status }) => {
      if (!live || submitted.current) return;
      if (data?.network_id === net && typeof data.commander?.alias === 'string') name(data.commander.alias);
      if (readCommand({ data, status }).kind === 'legacy') set({ kind: 'legacy' });
    }).catch(() => {});
    return () => { live = false; };
  }, [cfg, net]);
  useEffect(() => {
    if (!menu) return;
    let live = true;
    const fetchList = menu === 'project' ? listProjects(cfg) : commandFetch(cfg, `/api/networks/${encodeURIComponent(net)}/agent-teams`)
      .then(({ data }) => data?.network_id === net && data.ok ? data.teams : null);
    void fetchList.then(items => {
      if (live) list(Array.isArray(items) ? items.filter(i => i?.id && i.name && !i.archived) : []);
    }).catch(() => live && list([]));
    return () => { live = false; };
  }, [cfg, net, menu]);
  useEffect(() => {
    if (!gate) return;
    const update = () => {
      const left = Math.ceil((gate.until - Date.now()) / 1000);
      if (left <= 0) { set(undefined); tell(zh ? '确认已过期，请重新发送' : 'Confirmation expired. Send again.'); }
      tick(left);
    };
    update(); const timer = setInterval(update, 500);
    return () => clearInterval(timer);
  }, [gate, zh]);

  async function submit() {
    const body = commandBody(draft, gate);
    if (!body || lock.current || receipt || voice.state.phase !== 'idle') return;
    submitted.current = true; lock.current = true; wait(true); tell(''); set(undefined);
    try { set(readCommand(await commandFetch(cfg, '/api/command', body))); }
    catch { set({ kind: 'offline' }); }
    finally { wait(false); lock.current = false; }
  }
  const ink = { color: p.text };
  const btn = (id: string, label: string, press: () => void, primary = false) =>
    <Pressable key={id} testID={`command-${id}`} accessibilityRole="button" disabled={busy} onPress={press}
      style={[hit, { maxWidth: '100%', paddingHorizontal: 12, borderRadius: radius.control, backgroundColor: primary ? p.text : p.subtleFill }]}>
      <Text style={{ color: primary ? p.card : p.text, fontWeight: '600' }}>{label}</Text></Pressable>;
  const message = { legacy: zh ? '请升级 Hub 后使用指令' : 'Upgrade Hub to use commands',
    denied: zh ? '没有操作权限' : 'Permission denied', absent: zh ? '网络或目标不存在' : 'Network or target not found',
    conflict: zh ? '请求冲突，请核对原任务' : 'Request conflict. Check the original task.',
    invalid: zh ? '指令未获确认，请检查内容' : 'Command not acknowledged. Check input.',
    offline: zh ? '回执未知，请先核实。重试沿用原请求。' : 'Receipt unknown. Check first. Retry uses the same request.',
    missing: zh ? '尚未设置总控' : 'No commander configured', queued: zh ? '已排队' : 'Queued', sent: zh ? '已下达' : 'Sent', confirm: '' };
  const risk: Record<string, string> = { npm_publish: '发布或撤包', production_change: '生产变更', node_destructive_or_mass_upgrade: '删除或批量升级节点',
    destructive_db_or_git: '数据库或代码破坏性操作', billing_or_secret_mutation: '付费或密钥变更' };
  const scope = [net, team && `@${team.name} (${team.id})`, project && `@${project.name} (${project.id}, ${zh ? '仅上下文' : 'context only'})`].filter(Boolean).join(' · ');
  const cancel = () => { set(undefined); tell(''); };
  return <DialogFrame testID="command-panel" title={title} compact trapFocus bottomSheet={phone} maxWidth={580}
    palette={p} closeLabel={zh ? '关闭' : 'Close'} onClose={() => { if (!busy) close(); }}>
      <View style={{ gap: 10 }}>
        <Text style={{ color: p.textSecondary }}>{scope} · {gate?.commander || commander || (zh ? '按范围解析总控' : 'Resolve by scope')}</Text>
        {reply && !gate && <Text testID="command-result" style={ink}>{message[reply.kind]} {receipt?.id}</Text>}
        {receipt && <TaskTreeDrawer cfg={cfg} taskId={receipt.id} status={receipt.kind} palette={p} />}
        {!!hint && <Text style={ink}>{hint}</Text>}
        {gate ? <>
          <Text style={{ ...ink, fontWeight: '600' }}>{gate.reasons.map(r => zh ? risk[r] ?? r : r.replace(/_/g, ' ')).join(' · ')}</Text>
          <Text style={ink}>{draft.text}</Text>
          <View style={row}>{btn('cancel', zh ? '取消 / 编辑' : 'Cancel / edit', cancel)}
            {btn('confirm', `${zh ? '确认执行' : 'Confirm execution'} · ${seconds}s`, submit, true)}</View>
        </> : !receipt && reply?.kind !== 'legacy' && <>
          <TextInput testID="command-text" multiline editable={!busy} value={text} onChangeText={v => { cancel(); write(v); }}
            placeholder={zh ? '希望全网协作完成什么？' : 'What should the network accomplish?'} placeholderTextColor={p.textSecondary}
            style={{ ...ink, backgroundColor: p.inputBg, borderRadius: radius.item, padding: 12, minHeight: 78, maxHeight: 156 }} />
          <View style={row}>
            {btn('team', zh ? '@部门' : '@Team', () => { list(undefined); show('team'); })}
            {btn('project', zh ? '@项目 · 仅上下文' : '@Project · context only', () => { list(undefined); show('project'); })}
          </View>
          {menu && <View>{!choices?.length && <Text style={ink}>{choices ? (zh ? '暂无可选项' : 'No choices') : '…'}</Text>}
            {[undefined, ...(choices ?? [])].map(c => btn(c ? `choice-${c.id}` : 'clear', c ? `${c.name} · ${c.id}` : (zh ? '不限' : 'Clear'), () => {
              (menu === 'team' ? setTeam : setProject)(c); show(undefined); cancel();
            }))}</View>}
          {reply?.kind === 'missing' && <CommanderPicker cfg={cfg} palette={p} saved={alias => {
            name(alias); cancel(); tell(zh ? '已保存，请手动发送' : 'Saved. Send when ready.');
          }} />}
          <View style={[row, { justifyContent: 'flex-end' }]}>
            {voice.available && <View {...voice.micHandlers} testID="command-mic" style={[hit, { paddingHorizontal: 8 }]}>
              <Text style={ink}>{voice.interim || (zh ? (Platform.OS === 'web' ? '长按转写' : '按住转写') : 'Hold to dictate')}</Text></View>}
            {!menu && !!text.trim() && !busy && voice.state.phase === 'idle' && btn('send', zh ? '发送' : 'Send', submit, true)}
            {busy && <Text style={ink}>…</Text>}
          </View>
        </>}
      </View>
  </DialogFrame>;
}
