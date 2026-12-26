import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { fetchHostSupervisors, type HostSupervisorDaemon, type HubConfig } from './api';
import { randomHex6 } from './create-node-workdir';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { useShowModelInfo } from './model-display-prefs';
import { adoptScopeKey, getAdoptOp, subscribeAdoptOp } from './node-adoption';
import {
  canCloneLocally, forkHosts, forkWorkdir, localCloneCommand, manualForkModelValid, manualForkName, suggestManualForkName,
  type ManualForkSource,
} from './manual-node-fork';
import {
  checkManualFork, clearManualFork, manualForkOperation, submitManualFork, subscribeManualFork,
} from './manual-fork-operation';
import { readinessFor } from './runtime-readiness';
import RuntimeLogo from './RuntimeLogo';
import { colors, onThemeChange, radius, spacing, themeVisualKey, type as size, weight } from './theme';
import { Text, TextInput } from './ui-text';
import './i18n-node-source';

interface Props {
  cfg: HubConfig;
  source: ManualForkSource;
  aliases: string[];
  hostname: string | null;
  projectDir: string | null;
  onChat?: (target: { alias: string; networkId: string }) => void;
  onClose: () => void;
  children: ReactNode;
}

type Mode = 'template' | 'local' | 'host';
export default function ManualNodeFork({ cfg, source, aliases, hostname, projectDir, onChat, onClose, children }: Props) {
  const { t } = useTranslation();
  const showModelInfo = useShowModelInfo();
  useSyncExternalStore(onThemeChange, themeVisualKey);
  const key = adoptScopeKey(cfg, source.nodeId);
  const op = useSyncExternalStore(subscribeManualFork, () => manualForkOperation(key));
  const adopting = useSyncExternalStore(fn => subscribeAdoptOp(key, fn), () => !!getAdoptOp(key));
  const v2 = source.runtime === 'opencode-cli';
  const runtime = v2 ? 'OpenCode V2' : 'Antigravity';
  const [mode, setMode] = useState<Mode>(adopting ? 'host' : 'template');
  const [suffix] = useState(() => randomHex6());
  const [draft, setDraft] = useState(() => suggestManualForkName(source.alias, aliases));
  const [copied, setCopied] = useState<'copied' | 'copyFailed' | null>(null);
  const [revision, refresh] = useState(0);
  const [hosts, setHosts] = useState<HostSupervisorDaemon[] | 'failed' | null>(null);
  const [host, select] = useState<HostSupervisorDaemon | null>(null);
  const [all, showAll] = useState(false);
  const [allowTools, consent] = useState(false);
  const [slow, setSlow] = useState(false);
  const [retry, recheck] = useState(0);
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; clearManualFork(key); };
  }, [key]);

  useEffect(() => {
    if (mode !== 'template' || op || adopting) return;
    let ignore = false;
    setHosts(null);
    select(null);
    consent(false);
    showAll(false);
    void fetchHostSupervisors(cfg).then(result => {
      if (ignore) return;
      if (!result.ok) { setHosts('failed'); return; }
      const rank = (d: HostSupervisorDaemon) => Number(!!d.hostname && d.hostname === hostname) * 2
        + Number(readinessFor(d, source.runtime).state === 'ready');
      setHosts(forkHosts(result.daemons, source.runtime).sort((a, b) => rank(b) - rank(a)));
    }).catch(() => { if (!ignore) setHosts('failed'); });
    return () => { ignore = true; };
  }, [cfg, source.runtime, hostname, mode, revision, op, adopting]);

  useEffect(() => {
    if (op?.phase !== 'waiting') return;
    let ignore = false;
    let timer: ReturnType<typeof setTimeout>;
    const start = Date.now();
    setSlow(false);
    const poll = async () => {
      await checkManualFork(cfg, source.nodeId).catch(() => {});
      if (ignore || manualForkOperation(key) !== op) return;
      if (Date.now() - start >= 45_000) setSlow(true);
      else timer = setTimeout(poll, 2_000);
    };
    void poll();
    return () => { ignore = true; clearTimeout(timer); };
  }, [cfg, source.nodeId, op, key, retry]);

  const row = { flexDirection: 'row', alignItems: 'center', gap: spacing.sm } as const;
  const label = { fontSize: size.body, fontWeight: weight.strong } as const;
  const active = { minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.control } as const;
  const detail = { fontSize: size.small, lineHeight: 18, color: colors.textSecondary };
  const title = { ...label, color: colors.text };
  const line = { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radius.control };
  const stack = { gap: spacing.md, paddingHorizontal: spacing.lg, paddingTop: spacing.xs, paddingBottom: spacing.lg };
  const primary = (id: string, text: string, onPress: () => void, disabled = false) => (
    <Pressable accessibilityRole="button" testID={id} onPress={onPress} disabled={disabled} accessibilityState={{ disabled }}
      style={({ pressed }) => [active, { backgroundColor: disabled ? colors.subtleFill : colors.accent, opacity: pressed ? 0.8 : 1 }]}>
      <Text style={[label, { color: disabled ? colors.textSecondary : colors.onAccent }]}>{text}</Text>
    </Pressable>
  );

  if (op) {
    const done = op.phase === 'done';
    const error = op.phase === 'failed';
    const paused = op.phase === 'waiting' && slow;
    const message = error ? op.reason : paused ? 'slow' : op.phase;
    return <View style={stack} testID={`manual-fork-${op.phase}`}>
      <View style={[row, { paddingVertical: spacing.md }]}>
        {done || error || paused || op.phase === 'unknown'
          ? <Ionicons name={done ? 'checkmark-circle' : 'information-circle-outline'} size={28} color={error ? colors.failed : colors.accent} />
          : <ActivityIndicator color={colors.accent} />}
        <View style={{ flex: 1, gap: spacing.xs }} accessibilityLiveRegion="polite">
          <Text style={title}>{t(`manualFork.${message}`, { name: op.name })}</Text>
          <Text style={detail}>{op.name} · {op.host}</Text>
          {error && op.detail ? <Text selectable style={detail}>{op.detail}</Text> : null}
        </View>
      </View>
      {paused && primary('manual-fork-recheck', t('manualFork.recheck'), () => recheck(n => n + 1))}
      {done && primary('manual-fork-open', onChat ? t('manualFork.chat') : t('sourcePalette.close'), () => {
        clearManualFork(key);
        onClose();
        onChat?.({ alias: op.name, networkId: source.networkId });
      })}
      {(error || op.phase === 'unknown') && primary('manual-fork-back', t(error ? 'manualFork.back' : 'manualFork.ack'), () => clearManualFork(key, true))}
    </View>;
  }

  const checked = manualForkName(draft, aliases);
  const modelValid = manualForkModelValid(source);
  const workdir = host && checked.name ? forkWorkdir(host, checked.name, suffix) : undefined;
  const command = checked.name && localCloneCommand(source, checked.name);
  const modes: Mode[] = canCloneLocally(source)
    ? ['template', 'local', 'host'] : ['template', 'host'];
  const pane = adopting ? 'host' : mode;
  const more = Array.isArray(hosts) && hosts.length > 3;
  const visibleHosts = Array.isArray(hosts) ? (all ? hosts : hosts.slice(0, 3)) : [];
  if (!all && host && !visibleHosts.includes(host)) visibleHosts[2] = host;
  return <View style={stack}>
    <View style={row}>
      <View style={[active, { width: 44, backgroundColor: colors.subtleFill }]}>
        <RuntimeLogo brand={v2 ? 'opencode' : 'antigravity'} size={24} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={title} numberOfLines={1}>{source.alias}</Text>
        <Text style={detail} numberOfLines={2} selectable>{showModelInfo ? `${runtime} · ${source.model || t('manualFork.runtimeDefault')}` : runtime}</Text>
      </View>
    </View>
    {!adopting && <View style={[row, { gap: 2, backgroundColor: colors.subtleFill, padding: 3, borderRadius: radius.control }]}>
      {modes.map(id => <Pressable key={id} testID={`manual-fork-${id}`} accessibilityRole="tab"
        accessibilityState={{ selected: pane === id }} onPress={() => { setMode(id); setCopied(null); }}
        style={[active, { flex: 1, borderRadius: radius.item }, pane === id && { backgroundColor: colors.card }]}>
        <Text style={[label, { fontSize: 13, textAlign: 'center', color: pane === id ? colors.text : colors.textSecondary }]}>{t(`manualFork.${id}`)}</Text>
      </Pressable>)}
    </View>}
    {pane === 'host' ? children : <>
      {pane === 'template' && <Text style={detail}>{t('manualFork.summary')}</Text>}
      <View style={{ gap: spacing.xs }}>
        <Text style={title}>{t('sourcePalette.forkName')}</Text>
        <TextInput testID="manual-fork-name" accessibilityLabel={t('sourcePalette.forkName')}
          autoCapitalize="none" autoCorrect={false} value={draft} onChangeText={text => { setDraft(text); setCopied(null); }}
          style={[line, { minHeight: 44, paddingHorizontal: spacing.md, backgroundColor: colors.inputBg, fontSize: size.body, color: colors.text }]} />
        {checked.error && <Text style={[detail, { color: colors.failed }]}>{t(`manualFork.${checked.error}`)}</Text>}
      </View>
      {pane === 'local' ? <>
        <Text style={title}>{t('manualFork.cliTitle')}</Text>
        <Text style={detail}>{t('manualFork.cliHow', { host: hostname || t('manualFork.original') })}</Text>
        {!!projectDir && <Text style={detail} selectable>{projectDir}</Text>}
        {!!command && <Text testID="manual-fork-command" selectable style={{ color: colors.text, backgroundColor: colors.subtleFill, padding: spacing.md, borderRadius: radius.item }}>{command}</Text>}
        <Text style={detail}>{t('manualFork.cliScope')}</Text>
        {copied === 'copyFailed' && <Text style={detail}>{t('manualFork.copyFailed')}</Text>}
        {primary('manual-fork-copy', t(copied === 'copied' ? 'manualFork.copied' : 'manualFork.copy'), async () => {
          if (command) setCopied(await Clipboard.setStringAsync(command).catch(() => false) ? 'copied' : 'copyFailed');
        }, !command)}
      </> : <>
        <View style={{ gap: spacing.xs }} testID="manual-fork-target">
          <View style={row}>
            <Text style={[title, { flex: 1 }]}>{t('manualFork.targetLabel')}</Text>
            <Pressable accessibilityRole="button" testID="manual-fork-refresh" onPress={() => refresh(n => n + 1)}
              style={[row, { minHeight: 44, gap: 4 }]}>
              <Ionicons name="refresh-outline" color={colors.accent} size={16} />
              <Text style={{ color: colors.accent, fontSize: size.small }}>{t('manualFork.refresh')}</Text>
            </Pressable>
          </View>
          {!hosts || hosts === 'failed' || hosts.length === 0
            ? <Text style={detail} accessibilityLiveRegion="polite" testID="manual-fork-host-state">
              {t(!hosts ? 'manualFork.checkingHosts' : hosts === 'failed' ? 'manualFork.load' : 'manualFork.empty', { runtime })}
            </Text>
            : <View style={[line, { overflow: 'hidden' }]} accessibilityRole="radiogroup">
              {visibleHosts.map((d, i) => {
                const picked = d === host;
                const ready = readinessFor(d, source.runtime).state === 'ready';
                return <Pressable key={d.daemon_node_id} accessibilityRole="radio" accessibilityState={{ checked: picked }} aria-checked={picked}
                  testID={`manual-fork-machine-${d.daemon_node_id}`} onPress={() => { if (!picked) consent(false); select(d); }}
                  style={({ pressed }) => [row, { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, minHeight: 50,
                    borderTopWidth: i ? StyleSheet.hairlineWidth : 0, borderColor: colors.border,
                    backgroundColor: picked ? colors.tonalBg : pressed ? colors.subtleFill : colors.card }]}>
                  <Ionicons name={picked ? 'radio-button-on' : 'radio-button-off'} size={18} color={picked ? colors.accent : colors.textSecondary} />
                  <View style={{ flex: 1 }}>
                    <Text style={title} numberOfLines={1}>{d.alias}</Text>
                    {!!d.hostname && <Text style={detail} numberOfLines={1}>{d.hostname === hostname ? t('manualFork.sourceHost', { host: d.hostname }) : d.hostname}</Text>}
                  </View>
                  <Text style={detail}>{t(ready ? 'manualFork.ready' : 'manualFork.unverified')}</Text>
                </Pressable>;
              })}
              {more && <Pressable style={active} accessibilityRole="button" accessibilityState={{ expanded: all }} onPress={() => {
                showAll(!all);
              }}>
                <Text style={{ color: colors.accent, fontSize: size.small }}>{t(all ? 'manualFork.less' : 'manualFork.more', { count: hosts.length })}</Text>
              </Pressable>}
            </View>}
        </View>
        {host && checked.name && <Text selectable style={detail} testID="manual-fork-workdir">
          {workdir ? t('manualFork.workdir', { path: workdir }) : t('manualFork.shared')}
        </Text>}
        {!modelValid && <Text style={[detail, { color: colors.failed }]}>{t('manualFork.model')}</Text>}
        {v2 && host && modelValid && <View style={{ gap: spacing.xs }}>
          <Text style={detail}>{t('manualFork.v2')}</Text>
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: allowTools }} aria-checked={allowTools} testID="manual-fork-consent"
            style={[row, { minHeight: 44 }]} onPress={() => consent(v => !v)}>
            <Ionicons name={allowTools ? 'checkbox' : 'square-outline'} size={20} color={colors.accent} />
            <Text style={[detail, { flex: 1, color: colors.text }]}>{t('manualFork.consent')}</Text>
          </Pressable>
        </View>}
        {Array.isArray(hosts) && hosts.length > 0 && primary('manual-fork-create', t(host && !workdir ? 'manualFork.createShared' : 'manualFork.create'), () => {
          if (host && checked.name) void submitManualFork(cfg, { source, host, name: checked.name, allowTools, suffix }, () => live.current);
        }, !host || !!checked.error || !modelValid || (v2 && !allowTools))}
      </>}
    </>}
  </View>;
}
