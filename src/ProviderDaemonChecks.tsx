import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import type { HostSupervisorDaemon, HubConfig } from './api';
import { HUB_PROTOCOL_LABELS, listHubProviderSupportedProtocols, resolveHubProviderEndpointForProtocol, type HubProvider } from './hub-provider-management';
import { testProviderDaemonNetwork, type DaemonNetworkResult } from './hub-provider-management-api';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { colors, radius, spacing } from './theme';
import { Text } from './ui-text';

type Entry = DaemonNetworkResult | { kind: 'testing' | 'waiting' };
type Props = {
  cfg: HubConfig;
  provider: HubProvider;
  hosts: HostSupervisorDaemon[] | null | undefined;
  disabled: boolean;
  denied: boolean;
  warnText: string;
};

function availability(d: HostSupervisorDaemon) {
  if (d.online !== true) return 'offline';
  return d.provider_reachability === 'provider_reachability_v1' ? 'ready' : 'upgrade';
}

// The parent keys this panel by server, network, provider and saved revision.
// Only explicit user actions initiate checks. Refreshing and switching protocols
// cancel the queue and ignore any late reply.
export default function ProviderDaemonChecks({ cfg, provider, hosts, disabled, denied, warnText }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [protocol, setProtocol] = useState(provider.protocol);
  const [results, setResults] = useState<Map<string, Entry>>(new Map());
  const [running, setRunning] = useState(false);
  const active = useRef<AbortController | null>(null);
  const id = `provider-daemons-${provider.id}`;
  const protocols = listHubProviderSupportedProtocols(provider);
  const ready = (hosts ?? []).filter(d => availability(d) === 'ready');
  const responded = ready.filter(d => results.get(d.daemon_node_id)?.kind === 'http').length;
  let hostname = '';
  try { hostname = new URL(resolveHubProviderEndpointForProtocol(provider, protocol) ?? '').hostname; } catch {}
  useEffect(() => {
    setResults(new Map());
    setRunning(false);
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [cfg.token, hosts, protocol, denied]);

  const stop = () => {
    active.current?.abort();
    active.current = null;
    setRunning(false);
    setResults(old => new Map([...old].filter(([, r]) => r.kind !== 'waiting' && r.kind !== 'testing')));
  };

  const run = async (targets: HostSupervisorDaemon[]) => {
    if (disabled || denied || active.current || !targets.length) return;
    const ctrl = new AbortController();
    active.current = ctrl;
    setRunning(true);
    setResults(old => {
      const next = new Map(old);
      for (const d of targets) next.set(d.daemon_node_id, { kind: 'waiting' });
      return next;
    });
    let index = 0;
    const worker = async () => {
      while (!ctrl.signal.aborted && index < targets.length) {
        const key = targets[index++].daemon_node_id;
        setResults(old => new Map(old).set(key, { kind: 'testing' }));
        const value = await testProviderDaemonNetwork(cfg, provider, key, protocol, ctrl.signal);
        if (ctrl.signal.aborted || active.current !== ctrl) return;
        setResults(old => new Map(old).set(key, value));
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, targets.length) }, worker));
    if (active.current === ctrl) {
      active.current = null;
      setRunning(false);
    }
  };

  const caption = denied ? 'denied' : hosts === undefined ? 'loading' : !hosts ? 'listError' : hosts.length === 0 ? 'empty' : null;
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: colors.border }}>
      <Pressable testID={id} accessibilityRole="button" accessibilityState={{ expanded: open }}
        onPress={() => setOpen(value => !value)}
        style={({ pressed }) => ({
          minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, opacity: pressed ? 0.65 : 1,
        })}>
        <Ionicons name="git-network-outline" size={16} color={colors.accent} />
        <Text style={{ flex: 1, minWidth: 0, color: colors.accent, fontSize: 13, fontWeight: '600' }}>{t('hubProvider.network.action')}</Text>
        {running ? <ActivityIndicator size="small" color={colors.accent} /> : null}
        {!caption && ready.length ? (
          <Text style={{ color: colors.textSecondary, fontSize: 12, flexShrink: 1 }}>
            {results.size ? t('hubProvider.network.summary', { done: responded, total: results.size })
              : t('hubProvider.network.count', { count: ready.length })}
          </Text>
        ) : null}
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={15} color={colors.textMuted} />
      </Pressable>
      {open && (caption ? (
        <Text style={{ fontSize: 12, color: colors.textSecondary }}>{t(caption === 'loading' ? 'hubProvider.loadingHosts' : 'hubProvider.network.' + caption)}</Text>
      ) : (
        <View testID={id + '-panel'} style={{ backgroundColor: colors.card, borderRadius: radius.control, padding: spacing.sm, gap: 6 }}>
          <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 18 }}>{t('hubProvider.network.detail')}</Text>
          {protocols.length > 1 && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
              {protocols.map(item => (
                <Pressable key={item} accessibilityRole="button" testID={id + '-' + item}
                  accessibilityState={{ selected: item === protocol }}
                  onPress={() => { if (protocol !== item) { stop(); setResults(new Map()); setProtocol(item); } }}
                  style={({ pressed }) => ({
                    minHeight: 44, paddingHorizontal: 8, justifyContent: 'center', borderRadius: radius.control,
                    backgroundColor: pressed ? colors.rowActive : protocol === item ? colors.tonalBg : colors.card,
                  })}>
                  <Text style={{ color: protocol === item ? colors.accent : colors.textSecondary, fontSize: 12 }}>
                    {HUB_PROTOCOL_LABELS[item]}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 8, rowGap: 4, alignItems: 'center', minHeight: 32 }}>
            <Text numberOfLines={1} ellipsizeMode="middle" style={{ flexGrow: 1, flexShrink: 1, flexBasis: 168, minWidth: 0, color: colors.text, fontWeight: '500', fontSize: 12 }}>{hostname}</Text>
            {(ready.length > 1 || running) && (
              <Pressable testID={id + '-all'} accessibilityRole="button" disabled={disabled && !running}
                onPress={() => running ? stop() : void run(ready)}
                style={({ pressed }) => ({
                  minHeight: 44, paddingHorizontal: 10, justifyContent: 'center', borderRadius: radius.control,
                  backgroundColor: pressed ? colors.rowActive : colors.tonalBg, opacity: disabled && !running ? 0.5 : 1,
                })}>
                <Text style={{ fontSize: 13, color: colors.accent, fontWeight: '600' }}>
                  {t(running ? 'hubProvider.network.stop' : 'hubProvider.network.all')}
                </Text>
              </Pressable>
            )}
          </View>
          {hosts?.map(d => {
            const key = d.daemon_node_id;
            const state = availability(d);
            const result = state === 'ready' ? results.get(key) : undefined;
            const pending = result?.kind === 'testing' || result?.kind === 'waiting';
            const name = d.alias || d.hostname || key;
            const label = result?.kind === 'http'
              ? t('hubProvider.network.http', { code: result.code, ms: result.ms })
              : t('hubProvider.network.' + (result?.kind ?? state));
            return (
              <View key={key} testID={id + '-row-' + key}
                style={{ minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: 1, borderTopColor: colors.border }}>
                <View style={{ flex: 1, minWidth: 0, paddingVertical: 7, gap: 3 }}>
                  <Text numberOfLines={2} style={{ color: colors.text, fontSize: 13, fontWeight: '500' }}>{name}</Text>
                  <Text accessibilityLiveRegion="polite" style={{ fontSize: 12, lineHeight: 17,
                    color: result?.kind === 'http' ? colors.text : pending ? colors.accent : result ? warnText : colors.textSecondary }}>
                    {label}
                  </Text>
                </View>
                {state === 'ready' && (
                  <Pressable testID={id + '-test-' + key} accessibilityRole="button"
                    accessibilityLabel={t('hubProvider.network.testNamed', { name })}
                    accessibilityState={{ disabled: disabled || running, busy: pending }}
                    disabled={disabled || running} onPress={() => void run([d])}
                    style={({ pressed }) => ({ minWidth: 48, minHeight: 44, justifyContent: 'center', alignItems: 'center',
                      opacity: pressed || ((disabled || running) && !pending) ? 0.55 : 1 })}>
                    {pending ? <ActivityIndicator color={colors.accent} size="small" /> :
                      <Text style={{ color: colors.accent, fontSize: 13 }}>{t(result ? 'hubProvider.network.retry' : 'hubProvider.network.one')}</Text>}
                  </Pressable>
                )}
              </View>
            );
          })}
          <Text style={{ fontSize: 12, color: colors.textSecondary, lineHeight: 18 }}>{t('hubProvider.network.note')}</Text>
        </View>
      ))}
    </View>
  );
}
