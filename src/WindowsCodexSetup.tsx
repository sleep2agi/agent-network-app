import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { fetchHubNodes, fetchScopedStatus, type HubConfig } from './api';
import { Ionicons } from './icons';
import { registerTranslations } from './i18n';
import { useTranslation } from './i18n-react';
import { resolveQuickCreateContrastPalette } from './local-quick-create';
import { openExternal } from './open-external';
import RuntimeLogo from './RuntimeLogo';
import { colors, onThemeChange, radius } from './theme';
import { Text } from './ui-text';

const GUIDE = 'https://www.anet.sh/guide/codex-copresence#windows';
const COPY = 'windows-codex-setup';

// Static copy only. No profile, token, server address, path or draft is passed to an Agent.
registerTranslations({
  'winCodex.title': ['用已有的 Codex 订阅', 'Use your Codex subscription'],
  'winCodex.intro': ['在 Windows 上通过独立版 ANet CLI 接入', 'Connect with the standalone ANet CLI for Windows'],
  'winCodex.account': ['准备可登录的 Hub 账号。独立 CLI 与桌面本地工作区的登录状态分开。', 'Use a Hub account you can sign in to. The standalone CLI does not inherit your desktop workspace login.'],
  'winCodex.connect': ['把配置任务交给本机 Agent，自己登录 Codex。共存模式有完整访问权限，可改文件、执行命令和联网。', 'Give the setup task to a local agent and sign in to Codex yourself. Co-presence allows full file, command and network access.'],
  'winCodex.verify': ['接入后在同一 Hub 查找节点，发一句「请只回复已连接」并核对回信。', 'Find the node on the same Hub. Send “Reply with just Connected” and check the reply.'],
  'winCodex.find': ['查找本机节点', 'Find local nodes'],
  'winCodex.searching': ['正在查找…', 'Searching…'],
  'winCodex.empty': ['没找到本机 Codex 节点。确认节点已启动，且两端使用同一个 Hub 和网络。', 'No local Codex node found. Check that it is running and uses the same Hub and network.'],
  'winCodex.unavailable': ['暂时无法核对本机节点。可以在节点列表中搜索名称。', 'Unable to check this computer. Search the node list by name.'],
  'winCodex.open': ['打开对话', 'Open chat'],
  'winCodex.copy': ['复制配置任务', 'Copy setup task'],
  'winCodex.copied': ['已复制，粘贴给本机 Agent', 'Copied for your local agent'],
  'winCodex.guide': ['分步指南', 'Step-by-step guide'],
  'winCodex.manual': ['无法自动复制，请选中以下任务复制。', 'Select and copy the task below.'],
  'winCodex.link': ['浏览器未打开，请复制此链接。', 'Copy this link into your browser.'],
  'winCodex.task': [
    '请帮我在原生 Windows 上用自己的 Codex 订阅接入 ANet。先只读检查独立版 ANet CLI、Codex、可信 Hub 及同名节点。我会亲自登录，请勿读取、输出或复制登录文件、密钥或口令。若只有桌面本地工作区，请先与我确认可登录的 Hub 和网络，不要另建服务、切换账号或购买云资源。按 ' + GUIDE + ' 确认版本、工作目录和节点名称。说明共存模式的完整访问权限，等我明确同意后再创建。引导我在同一 Hub 验证第一条回复并说明如何停止。',
    'Help me connect my Codex subscription to ANet on native Windows. First check the standalone ANet CLI, Codex, trusted Hub and existing node names without changes. I will sign in. Do not read, print or copy credentials or login files. If there is only a desktop workspace, confirm a usable Hub and network with me first. Do not provision services, switch accounts or purchase cloud resources. Follow ' + GUIDE + ' to confirm versions, directory and name. Explain full access and wait for my explicit approval before creating a co-presence node. Help me verify a first reply on the same Hub and show me how to stop the node.',
  ],
});

export default function WindowsCodexSetup({ copy, copiedKey, cfg, hostname, onOpen, busy, expanded, toggle }: {
  copy: (key: string, value: string) => Promise<void>;
  copiedKey: string | null;
  cfg: HubConfig;
  hostname?: string | null;
  onOpen: (alias: string, networkId?: string) => void;
  busy: boolean;
  expanded: boolean;
  toggle: () => void;
}) {
  const { t } = useTranslation();
  const [manualLink, setManualLink] = useState(false);
  const [matches, setMatches] = useState<string[] | 'searching' | 'unavailable' | null>(null);
  const p = resolveQuickCreateContrastPalette(colors);
  const copied = copiedKey === COPY;
  // A light session knows the runtime, a light node knows the host. A match
  // only offers navigation. A successful first reply is verified in chat.
  const findLocal = async () => {
    const host = hostname?.trim().toLowerCase();
    if (!host || !cfg.networkId) return setMatches('unavailable');
    setMatches('searching');
    try {
      const [{ sessions }, { nodes }] = await Promise.all([fetchScopedStatus(cfg), fetchHubNodes(cfg, { light: true })]);
      const local = new Set(nodes.filter(n => n.hostname?.trim().toLowerCase() === host
        && n.lifecycle_state === 'active' && n.role !== 'host_supervisor').map(n => n.alias));
      const aliases = sessions.filter(s => s.network_id === cfg.networkId && local.has(s.alias)
        && s.runtime === 'codex-app-server' && (s.status === 'idle' || s.status === 'working')).map(s => s.alias);
      setMatches([...new Set(aliases)]);
    } catch {
      setMatches('unavailable');
    }
  };
  return (
    <View style={s.box}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
        testID="win-codex-setup" onPress={toggle} disabled={busy && !expanded}
        style={({ pressed }) => [s.row, pressed && { backgroundColor: colors.subtleFill }]}>
        <RuntimeLogo brand="codex" size={22} />
        <View style={s.flex}>
          <Text style={[s.title, { color: p.text }]}>{t('winCodex.title')}</Text>
          <Text style={[s.body, { color: p.textSecondary }]}>{t('winCodex.intro')}</Text>
        </View>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={17} color={p.icon} />
      </Pressable>
      {expanded ? <View testID="win-codex-details" style={s.details}>
        {['account', 'connect', 'verify'].map((step, i) => (
          <View key={step} style={s.step}>
            <Text style={[s.number, { color: p.text, backgroundColor: colors.subtleFill }]}>{i + 1}</Text>
            <Text style={[s.body, s.flex, { color: p.text }]}>{t('winCodex.' + step)}</Text>
          </View>
        ))}
        <View style={s.actions}>
          <Pressable accessibilityRole="button" testID="win-codex-copy"
            onPress={() => void copy(COPY, t('winCodex.task'))}
            style={[s.action, { backgroundColor: colors.accent }]}>
            <Ionicons name={copied ? 'checkmark' : 'copy-outline'} size={16} color={p.onAccent} />
            <Text accessibilityLiveRegion="polite" style={[s.label, { color: p.onAccent }]}>{t(copied ? 'winCodex.copied' : 'winCodex.copy')}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" testID="win-codex-find" disabled={busy || matches === 'searching'}
            onPress={() => void findLocal()} style={[s.action, { backgroundColor: colors.subtleFill }]}>
            <Ionicons name="search-outline" size={16} color={p.text} />
            <Text accessibilityLiveRegion="polite" style={[s.label, { color: p.text }]}>{t(matches === 'searching' ? 'winCodex.searching' : 'winCodex.find')}</Text>
          </Pressable>
          <Pressable accessibilityRole="link" testID="win-codex-guide"
            onPress={async () => setManualLink(!await openExternal(GUIDE).catch(() => false))}
            style={s.action}>
            <Text style={[s.label, { color: p.link }]}>{t('winCodex.guide')}</Text>
            <Ionicons name="open-outline" size={15} color={p.link} />
          </Pressable>
        </View>
        {matches === 'unavailable' || (Array.isArray(matches) && !matches.length) ? (
          <Text testID="win-codex-notice" accessibilityLiveRegion="polite" style={[s.body, { color: p.textSecondary }]}>
            {t(matches === 'unavailable' ? 'winCodex.unavailable' : 'winCodex.empty')}
          </Text>
        ) : null}
        {Array.isArray(matches) && matches.map(alias => (
          <Pressable key={alias} accessibilityRole="button" testID="win-codex-open" disabled={busy}
            onPress={() => onOpen(alias, cfg.networkId)} style={[s.action, { borderTopColor: colors.border, borderTopWidth: 1 }]}>
            <Text numberOfLines={1} style={[s.flex, s.label, { color: p.text }]}>{alias}</Text>
            <Text style={[s.label, { color: p.link }]}>{t('winCodex.open')}</Text>
            <Ionicons name="chevron-forward" size={16} color={p.link} />
          </Pressable>
        ))}
        {copiedKey === COPY + ':err' ? (
          <Text selectable accessibilityLiveRegion="polite" style={[s.body, { color: p.text }]}>{t('winCodex.manual')}{'\n'}{t('winCodex.task')}</Text>
        ) : null}
        {manualLink ? (
          <Text selectable accessibilityLiveRegion="polite" style={[s.body, { color: p.text }]}>{t('winCodex.link')}{'\n'}{GUIDE}</Text>
        ) : null}
      </View> : null}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  box: { borderWidth: 1, borderRadius: radius.control, backgroundColor: colors.card, borderColor: colors.border },
  flex: { flex: 1, minWidth: 0, gap: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12, borderRadius: radius.control },
  title: { fontSize: 15, lineHeight: 22, fontWeight: '600' },
  body: { fontSize: 13, lineHeight: 20 },
  details: { paddingTop: 14, paddingBottom: 10, borderTopWidth: 1, borderColor: colors.border, marginHorizontal: 14, gap: 12 },
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  number: { width: 21, height: 21, lineHeight: 21, borderRadius: radius.pill, overflow: 'hidden', fontSize: 12, fontWeight: '600', textAlign: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  action: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, minHeight: 44, maxWidth: '100%', gap: 6, borderRadius: radius.control },
  label: { flexShrink: 1, fontSize: 13, lineHeight: 19, fontWeight: '600' },
});
let s = makeStyles();
onThemeChange(() => { s = makeStyles(); });
