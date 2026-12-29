// #6997 — App-level global voice call host context + cross-chat switch confirmation dialog.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import DialogFrame from './DialogFrame';
import { colors, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import { useTranslation } from './i18n-react';
import './i18n-call';
import type { HubConfig } from './api';
import { detectCallSwitchConflict, shouldShowFloatingCallPill, type GlobalCallSnapshot, type GlobalCallSwitchRequest } from './global-call-model';
import FloatingCallPill from './FloatingCallPill';
import * as callStore from './useAgentCall';

export interface GlobalCallContextValue {
  activeCall: GlobalCallSnapshot | null;
  getConflict: (cfg: HubConfig, alias: string, nodeId?: string | null) => { currentAlias: string; currentNodeId: string } | null;
  requestSwitchCall: (req: GlobalCallSwitchRequest) => void;
  endCall: () => void;
  toggleMute: () => void;
  setMinimized: (minimized: boolean) => void;
  returnToCall: () => void;
}

const DEFAULT_CTX: GlobalCallContextValue = {
  activeCall: null,
  getConflict: () => null,
  requestSwitchCall: req => { req.onConfirm(); },
  endCall: () => { callStore.endGlobalCall?.(); },
  toggleMute: () => { callStore.toggleGlobalCallMute?.(); },
  setMinimized: m => { callStore.setGlobalCallMinimized?.(m); },
  returnToCall: () => {},
};

const GlobalCallContext = createContext<GlobalCallContextValue>(DEFAULT_CTX);
export const useGlobalCall = (): GlobalCallContextValue => useContext(GlobalCallContext);

const subscribeSafe = (cb: () => void) => callStore.subscribeGlobalCall?.(cb) ?? (() => {});
const snapshotSafe = (): GlobalCallSnapshot | null => callStore.getGlobalCallSnapshot?.() ?? null;

export function GlobalCallProvider({
  cfg,
  enabled = true,
  currentRoute = { screen: 'other', alias: null },
  topInset = 0,
  onOpenCallChat,
  children,
}: {
  cfg: HubConfig | null;
  enabled?: boolean;
  currentRoute?: { screen: string; alias?: string | null };
  topInset?: number;
  onOpenCallChat: (alias: string, networkId?: string | null) => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const activeCall = useSyncExternalStore(subscribeSafe, snapshotSafe, snapshotSafe);
  const [pendingSwitch, setPendingSwitch] = useState<GlobalCallSwitchRequest | null>(null);
  const onOpenRef = useRef(onOpenCallChat);
  onOpenRef.current = onOpenCallChat;

  useEffect(() => {
    if (!enabled) return;
    callStore.setGlobalCallHostEnabled?.(true);
    return () => { callStore.setGlobalCallHostEnabled?.(false); };
  }, [enabled]);

  useEffect(() => {
    callStore.endGlobalCallForAccountChange?.(cfg);
    setPendingSwitch(null);
  }, [cfg?.serverUrl, cfg?.profileId, cfg?.username, cfg?.networkId, cfg?.token]);

  const getConflict = useCallback(
    (callCfg: HubConfig, alias: string, nodeId?: string | null) =>
      detectCallSwitchConflict(snapshotSafe(), callCfg, alias, nodeId),
    [],
  );
  const requestSwitchCall = useCallback((req: GlobalCallSwitchRequest) => setPendingSwitch(req), []);
  const returnToCall = useCallback(() => {
    const snap = snapshotSafe();
    if (!snap) return;
    callStore.setGlobalCallMinimized?.(false);
    onOpenRef.current(snap.target.alias, snap.target.networkId ?? snap.target.cfg.networkId);
  }, []);

  const cancelSwitch = () => {
    const cur = pendingSwitch;
    setPendingSwitch(null);
    cur?.onCancel?.();
  };
  const confirmSwitch = () => {
    const cur = pendingSwitch;
    setPendingSwitch(null);
    if (!cur) return;
    callStore.endGlobalCall?.();
    // Defer one microtask so Web Locks API releases the audio lock before mounting the next call.
    void Promise.resolve().then(() => cur.onConfirm());
  };

  const value = useMemo<GlobalCallContextValue>(() => ({
    activeCall,
    getConflict,
    requestSwitchCall,
    endCall: () => callStore.endGlobalCall?.(),
    toggleMute: () => callStore.toggleGlobalCallMute?.(),
    setMinimized: m => callStore.setGlobalCallMinimized?.(m),
    returnToCall,
  }), [activeCall, getConflict, requestSwitchCall, returnToCall]);

  const showFloatingPill = enabled && !!activeCall && shouldShowFloatingCallPill(activeCall, currentRoute);

  return (
    <GlobalCallContext.Provider value={value}>
      {children}
      {showFloatingPill && activeCall ? (
        <FloatingCallPill
          call={activeCall}
          topInset={topInset}
          onReturn={returnToCall}
          onToggleMute={value.toggleMute}
          onEnd={value.endCall}
        />
      ) : null}
      {pendingSwitch ? (
        <DialogFrame
          testID="global-call-switch-dialog"
          title={t('call.switch.title')}
          closeLabel={t('call.switch.keep')}
          onClose={cancelSwitch}
          compact
          trapFocus
          footer={(
            <View style={styles.footerRow}>
              <Pressable testID="global-call-switch-cancel" accessibilityRole="button" onPress={cancelSwitch}
                style={({ pressed }) => [styles.secondaryBtn, { borderColor: colors.border, opacity: pressed ? 0.72 : 1 }]}>
                <Text style={[styles.secondaryBtnText, { color: colors.text }]}>{t('call.switch.keep')}</Text>
              </Pressable>
              <Pressable testID="global-call-switch-confirm" accessibilityRole="button" onPress={confirmSwitch}
                style={({ pressed }) => [styles.primaryBtn, { backgroundColor: colors.accent, opacity: pressed ? 0.78 : 1 }]}>
                <Text style={[styles.primaryBtnText, { color: colors.onAccent }]}>{t('call.switch.confirm')}</Text>
              </Pressable>
            </View>
          )}
        >
          <Text testID="global-call-switch-body" style={[styles.bodyText, { color: colors.textSecondary }]}>
            {t('call.switch.body', { current: pendingSwitch.currentAlias, target: pendingSwitch.targetAlias })}
          </Text>
        </DialogFrame>
      ) : null}
    </GlobalCallContext.Provider>
  );
}

const makeStyles = () => StyleSheet.create({
  bodyText: { fontSize: typeScale.body, lineHeight: 22 },
  footerRow: { flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: spacing.sm },
  secondaryBtn: { minHeight: 44, minWidth: 44, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.control, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  secondaryBtnText: { fontSize: typeScale.small, fontWeight: weight.medium },
  primaryBtn: { minHeight: 44, minWidth: 44, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  primaryBtnText: { fontSize: typeScale.small, fontWeight: weight.strong },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
