// #6230 — 聊天内极简密钥卡（单层回复气泡 + 标题优先轻排 + 保险库同名一步 / 异名全目录搜索一键映射授权）。
//
// 值的边界（与节点密钥页同源）：
//   · 手填明文只短暂存在于输入框状态与 onSave 参数里，提交后立刻清空，切到保险库也立刻清空（回切不恢复）；
//   · 保险库路径客户端零明文读写，仅展示合法原名与安全用途元数据；
//   · 绝不写日志、不进消息正文/引用/复制/持久化/读屏文案。
import type { ReactNode } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Platform, Pressable, useWindowDimensions, View } from 'react-native';
import { Ionicons } from './icons';
import { Text, TextInput } from './ui-text';
import { colors, mixHex, onThemeChange, radius, spacing, weight } from './theme';
import { uiScale } from './ui-scale';
import { pickAccessibleColor } from './codex-quota-model';
import type { SecretRequest } from './secret-request';
import {
  filterVaultCatalogEntries,
  secretCardHeading,
  validateManualSecretDraft,
  type VaultCatalogEntry,
} from './chat-secret-request';

export type SecretRequestPhase = 'idle' | 'saving' | 'saved' | 'error' | 'unconfirmed';
export type SecretVaultCatalogStatus = 'loading' | 'ready' | 'forbidden' | 'unsupported' | 'error';
export type SecretInputSourceMode = 'manual' | 'vault';

export interface SecretCardVaultOptions {
  /** 目录读取状态（loading 时绝不假报空；403/404/501/网络失败分态展示）。 */
  catalogStatus?: SecretVaultCatalogStatus;
  /** 全量已排序、按原名去重的合法保险库目录（同名 → 相近 → 其余，绝不截断为 3 条）。 */
  allEntries?: readonly VaultCatalogEntry[];
  /** ANet Hub 保险库中与 request.key 精确同名的 key（支持默认首屏一击授权）。 */
  exactKey?: string | null;
  /** 兼容旧调用方的相近候选 key。 */
  suggestedKeys?: readonly string[];
  /** 兼容旧调用方的用途描述元数据（永不含明文）。 */
  vaultDescriptions?: Readonly<Record<string, string>>;
  /** 网络失败或源消失时原位重试/刷新目录。 */
  onRetryCatalog?: () => void;
  /** 确认授权某保险库原名（点列表行仅选中，仅在点击主按钮时调用）。 */
  onAuthorizeFromVault: (vaultKey: string) => void;
  /** 手填模式下可选「同时存入 Hub 保险库」（仅在允许入库且目录已确认无同名时展示）。 */
  canSaveToVault?: boolean;
  saveToVaultChecked?: boolean;
  onToggleSaveToVault?: () => void;
  onResetSaveToVault?: () => void;
  /** 外部作用域/目录刷新代次，变化时立即撤掉失效选中态。 */
  catalogScopeKey?: string;
  /** 上一次尝试授权因源消失被拒的 key，立即清除选中。 */
  invalidatedVaultKey?: string | null;
}

const MONO = Platform.OS === 'ios'
  ? 'Menlo'
  : Platform.OS === 'web'
    ? 'ui-monospace, SFMono-Regular, Menlo, monospace'
    : 'monospace';

const WEB_PRESSABLE_RESET = Platform.OS === 'web'
  ? ({ outlineStyle: 'none', cursor: 'pointer', userSelect: 'none' } as object)
  : null;

const VAULT_INITIAL_VISIBLE = 4;
const VAULT_PAGE_STEP = 8;

function isKeyboardFocus(e: any): boolean {
  if (Platform.OS !== 'web') return true;
  try {
    const target = e?.nativeEvent?.target ?? e?.target ?? e?.currentTarget;
    if (target && typeof target.matches === 'function') {
      return target.matches(':focus-visible');
    }
  } catch { /* ignore */ }
  return true;
}

export default function SecretRequestCard({
  request,
  phase,
  error,
  onSave,
  savedStatusText,
  savedStatusTone = 'success',
  savedNoteText,
  savedFooter,
  vaultOptions,
  nodeAlias,
  readOnly = false,
  readOnlyReason,
  manualSaveDisabled = false,
  desktop: desktopProp,
  availableWidth,
  savingAction = 'manual',
  scopeKey,
  testID = 'secret-request-card',
  bare = false,
}: {
  request: SecretRequest;
  phase: SecretRequestPhase;
  error?: string;
  /** 只在用户点保存时调用；值作为参数传出，不落到卡片以外的地方。 */
  onSave: (value: string) => void;
  /** 已保存后的单条权威状态文案（例如「已生效」「已保存，节点空闲后生效」「已保存，但同名启动配置覆盖了它」）。 */
  savedStatusText?: string;
  /** 已保存状态语义色（success / warning / neutral）。 */
  savedStatusTone?: 'success' | 'warning' | 'neutral';
  /** 可选轻提示（例如「已保存到节点，未存入保险库」）。 */
  savedNoteText?: string | null;
  /** 兼容旧调用方的已保存扩展区。 */
  savedFooter?: ReactNode;
  /** 可选：ANet Hub 保险库全量目录与一键映射授权入口（永不触碰明文）。 */
  vaultOptions?: SecretCardVaultOptions;
  /** 可信节点展示名（仅来自宿主会话/节点上下文，绝不取自 hint 文本）。 */
  nodeAlias?: string;
  /** 明确无节点写权时展示只读提示并禁止全部写入入口。 */
  readOnly?: boolean;
  readOnlyReason?: string;
  /** Temporarily block submission while another write is active, keeping the local draft. */
  manualSaveDisabled?: boolean;
  desktop?: boolean;
  /** 宿主气泡可用净宽（桌面按 min(440, availableWidth)，手机填满 replyCap 扣内距）。 */
  availableWidth?: number;
  /** 当前保存中动作类型，用于决定按钮文案「保存中」vs「授权中」。 */
  savingAction?: 'manual' | 'vault';
  /** 完整作用域键（Hub/账号/网络/节点/卡/目标 ID），任一维变化时同步清空输入与状态。 */
  scopeKey?: string;
  testID?: string;
  /** 放在聊天回复气泡里时不再画第二层边框/阴影/底板（气泡本身即容器）。 */
  bare?: boolean;
}) {
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const { width: winWidth } = useWindowDimensions();
  const isDesktop = desktopProp ?? winWidth >= 768;
  const fontMult = uiScale().fontMultiplier;
  const effectiveNetWidth = useMemo(() => {
    if (typeof availableWidth === 'number' && Number.isFinite(availableWidth) && availableWidth > 0) {
      return isDesktop ? Math.min(440, availableWidth) : availableWidth;
    }
    return isDesktop ? Math.min(440, Math.max(260, winWidth - 120)) : Math.max(220, winWidth - 96);
  }, [availableWidth, isDesktop, winWidth]);

  const compactSegmentLabels = effectiveNetWidth < 330 || fontMult >= 1.15;
  const stackManualRow = !isDesktop || effectiveNetWidth < 320 || fontMult >= 1.15;

  // Normalize vault entries from new `allEntries` or legacy `exactKey`/`suggestedKeys`.
  const allVaultEntries = useMemo<readonly VaultCatalogEntry[]>(() => {
    if (!vaultOptions) return [];
    if (vaultOptions.allEntries) return vaultOptions.allEntries;
    const list: VaultCatalogEntry[] = [];
    const seen = new Set<string>();
    if (vaultOptions.exactKey) {
      seen.add(vaultOptions.exactKey);
      list.push({
        key: vaultOptions.exactKey,
        ...(vaultOptions.vaultDescriptions?.[vaultOptions.exactKey]
          ? { description: vaultOptions.vaultDescriptions[vaultOptions.exactKey] }
          : {}),
        tier: 'exact',
      });
    }
    for (const k of vaultOptions.suggestedKeys ?? []) {
      if (!k || seen.has(k)) continue;
      seen.add(k);
      list.push({
        key: k,
        ...(vaultOptions.vaultDescriptions?.[k]
          ? { description: vaultOptions.vaultDescriptions[k] }
          : {}),
        tier: 'suggested',
      });
    }
    return list;
  }, [vaultOptions]);

  const catalogStatus: SecretVaultCatalogStatus = vaultOptions
    ? (vaultOptions.catalogStatus ?? 'ready')
    : 'unsupported';
  const exactVaultKey = useMemo(() => {
    if (!vaultOptions || catalogStatus !== 'ready') return null;
    if (vaultOptions.exactKey && allVaultEntries.some(e => e.key === vaultOptions.exactKey)) {
      return vaultOptions.exactKey;
    }
    return allVaultEntries.find(e => e.tier === 'exact')?.key ?? null;
  }, [vaultOptions, catalogStatus, allVaultEntries]);

  const [sourceMode, setSourceMode] = useState<SecretInputSourceMode>(() => (
    exactVaultKey ? 'vault' : 'manual'
  ));
  const userInteractedRef = useRef(false);
  const [browsingFullVault, setBrowsingFullVault] = useState(false);
  const [vaultQuery, setVaultQuery] = useState('');
  const [vaultVisibleCount, setVaultVisibleCount] = useState(VAULT_INITIAL_VISIBLE);
  const [selectedVaultKey, setSelectedVaultKey] = useState<string | null>(() => exactVaultKey ?? null);

  const [value, setValue] = useState('');
  const [shown, setShown] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [hintExpanded, setHintExpanded] = useState(false);
  const [focusedControl, setFocusedControl] = useState<string | null>(null);

  const cardContainerRef = useRef<any>(null);
  const inputRef = useRef<any>(null);
  const vaultRowRefs = useRef<Record<string, any>>({});
  const segManualRef = useRef<any>(null);
  const segVaultRef = useRef<any>(null);

  // Sync default to vault on exact match ONLY if user has NOT interacted yet (late catalog arrival never overrides user typing/focus/switch).
  useEffect(() => {
    if (catalogStatus === 'ready' && exactVaultKey && !userInteractedRef.current) {
      setSourceMode('vault');
      setSelectedVaultKey(exactVaultKey);
      setBrowsingFullVault(false);
    }
  }, [catalogStatus, exactVaultKey]);

  // #6230 R1 DoD 2: 换 Hub/账号/网络/节点/卡/变量时同步清空全部输入与本地交互态，杜绝旧明文残留。
  const fullScopeResetKey = `${scopeKey ?? vaultOptions?.catalogScopeKey ?? ''}|${request.key}`;
  const prevScopeResetRef = useRef(fullScopeResetKey);
  useEffect(() => {
    if (prevScopeResetRef.current === fullScopeResetKey) return;
    prevScopeResetRef.current = fullScopeResetKey;
    userInteractedRef.current = false;
    setValue('');
    setShown(false);
    setLocalError(null);
    setHintExpanded(false);
    setFocusedControl(null);
    setSelectedVaultKey(exactVaultKey ?? null);
    setVaultQuery('');
    setVaultVisibleCount(VAULT_INITIAL_VISIBLE);
    setBrowsingFullVault(false);
    setSourceMode(exactVaultKey ? 'vault' : 'manual');
    vaultOptions?.onResetSaveToVault?.();
  }, [fullScopeResetKey]);

  useEffect(() => {
    if (catalogStatus !== 'ready') {
      setSelectedVaultKey(null);
      return;
    }
    if (selectedVaultKey && !allVaultEntries.some(e => e.key === selectedVaultKey)) {
      setSelectedVaultKey(null);
    }
  }, [catalogStatus, allVaultEntries, selectedVaultKey]);

  useEffect(() => {
    if (vaultOptions?.invalidatedVaultKey && selectedVaultKey === vaultOptions.invalidatedVaultKey) {
      setSelectedVaultKey(null);
    }
  }, [vaultOptions?.invalidatedVaultKey, selectedVaultKey]);

  // Clear plaintext immediately once saved or read-only.
  useEffect(() => {
    if (phase === 'saved' || readOnly) {
      setValue('');
      setShown(false);
      setLocalError(null);
    }
  }, [phase, readOnly]);

  // Re-mask automatically whenever app/tab goes to background.
  useEffect(() => {
    const appSub = AppState.addEventListener?.('change', state => {
      if (state !== 'active') setShown(false);
    });
    const doc = Platform.OS === 'web' && typeof document !== 'undefined' ? document : null;
    const onVis = () => {
      if (doc?.visibilityState === 'hidden') setShown(false);
    };
    doc?.addEventListener?.('visibilitychange', onVis);
    return () => {
      appSub?.remove?.();
      doc?.removeEventListener?.('visibilitychange', onVis);
    };
  }, []);

  const filteredVaultEntries = useMemo(
    () => (catalogStatus === 'ready' ? filterVaultCatalogEntries(allVaultEntries, vaultQuery) : []),
    [catalogStatus, allVaultEntries, vaultQuery],
  );

  // Immediately clear selection if search filters it out!
  useEffect(() => {
    if (selectedVaultKey && catalogStatus === 'ready' && !filteredVaultEntries.some(e => e.key === selectedVaultKey)) {
      setSelectedVaultKey(null);
    }
  }, [filteredVaultEntries, selectedVaultKey, catalogStatus]);

  const saved = phase === 'saved';
  const saving = phase === 'saving';
  const unconfirmed = phase === 'unconfirmed';
  const heading = secretCardHeading(request);
  const cleanAlias = (nodeAlias ?? '').trim();
  const targetAuthorizeLabel = cleanAlias ? `授权给${cleanAlias}` : '授权使用';
  const hasVaultEntry = Boolean(vaultOptions) && !readOnly;
  const showSaveToVaultCheckbox = Boolean(
    sourceMode === 'manual'
    && !readOnly
    && vaultOptions?.onToggleSaveToVault
    && vaultOptions?.canSaveToVault === true
    && catalogStatus === 'ready'
    && !exactVaultKey,
  );

  // Accessible theme palette computed against actual surfaces (all 10 themes >= 4.5:1 text / >= 3:1 icon & ring).
  const surfaceBg = colors.card;
  const insetBg = colors.subtleFill;
  const inputBg = colors.inputBg;
  const tonalBg = colors.tonalBg;
  const textPrimary = pickAccessibleColor(colors.text, surfaceBg, 4.5, colors.text);
  const textSecondary = pickAccessibleColor(colors.textSecondary, surfaceBg, 4.5, colors.text);
  const insetTextSecondary = pickAccessibleColor(colors.textSecondary, insetBg, 4.5, colors.text);
  const insetTextPrimary = pickAccessibleColor(colors.text, insetBg, 4.5, colors.text);
  const tonalTextPrimary = pickAccessibleColor(colors.text, tonalBg, 4.5, colors.text);
  const tonalTextSecondary = pickAccessibleColor(colors.textSecondary, tonalBg, 4.5, colors.text);
  const accentText = pickAccessibleColor(colors.accent, surfaceBg, 4.5, colors.text);
  const accentIcon = pickAccessibleColor(colors.accent, surfaceBg, 3.0, colors.text);
  const tonalAccentIcon = pickAccessibleColor(colors.accent, tonalBg, 3.0, colors.text);
  const onAccentText = pickAccessibleColor(colors.onAccent, colors.accent, 4.5, colors.onAccent);
  const accentPressedBg = mixHex(colors.accent, colors.onAccent.toLowerCase() === '#ffffff' ? '#000000' : '#ffffff', 0.14);
  const disabledBtnText = pickAccessibleColor(colors.textSecondary, surfaceBg, 4.5, colors.text);
  const errorTextOnCard = pickAccessibleColor(colors.failed, surfaceBg, 4.5, colors.text);
  const errorIconOnCard = pickAccessibleColor(colors.failed, surfaceBg, 3.0, colors.text);
  const successTextOnCard = pickAccessibleColor(colors.running, surfaceBg, 4.5, colors.text);
  const successIconOnCard = pickAccessibleColor(colors.running, surfaceBg, 3.0, colors.text);
  const warningTextOnCard = pickAccessibleColor(colors.blocked, surfaceBg, 4.5, colors.text);
  const warningIconOnCard = pickAccessibleColor(colors.blocked, surfaceBg, 3.0, colors.text);
  const mutedIconOnCard = pickAccessibleColor(colors.textSecondary, surfaceBg, 3.0, colors.text);
  const mutedIconOnInput = pickAccessibleColor(colors.textSecondary, inputBg, 3.0, colors.text);
  const focusRingCard = pickAccessibleColor(colors.accent, surfaceBg, 3.0, colors.text);
  const focusRingInput = pickAccessibleColor(colors.accent, inputBg, 3.0, colors.text);
  const focusRingInset = pickAccessibleColor(colors.accent, insetBg, 3.0, colors.text);
  const focusRingTonal = pickAccessibleColor(colors.accent, tonalBg, 3.0, colors.text);

  const webFocusRing = (ringColor: string) =>
    Platform.OS === 'web'
      ? ({ boxShadow: `inset 0 0 0 2px ${ringColor}` } as object)
      : ({ borderColor: ringColor, borderWidth: 2 } as object);

  // #6230 R1 DoD 4: 实色主键使用 2px 卡片底分隔 + 2px 高对比外环（无原生双环），相邻两层对比度在全 10 主题均 >= 5.71:1（远超 3:1）。
  const webSolidPrimaryFocusRing = (gapColor: string, ringColor: string) =>
    Platform.OS === 'web'
      ? ({
          outlineStyle: 'none',
          outlineWidth: 0,
          boxShadow: `0 0 0 2px ${gapColor}, 0 0 0 4px ${ringColor}`,
        } as object)
      : ({ borderColor: gapColor, borderWidth: 2 } as object);

  const handleSwitchMode = (next: SecretInputSourceMode) => {
    if (saving || saved || readOnly) return;
    userInteractedRef.current = true;
    setLocalError(null);
    if (next === 'vault') {
      // #6230 C: switching to vault immediately wipes manual plaintext, reveal toggle & save-to-vault checkbox.
      setValue('');
      setShown(false);
      vaultOptions?.onResetSaveToVault?.();
      if (exactVaultKey && !browsingFullVault) {
        setSelectedVaultKey(exactVaultKey);
      }
    }
    setSourceMode(next);
  };

  const handleManualSubmit = () => {
    if (saving || saved || readOnly || manualSaveDisabled) return;
    const check = validateManualSecretDraft(request.key, value);
    if (!check.ok) {
      setLocalError(check.reason);
      try { inputRef.current?.focus?.(); } catch {}
      return;
    }
    setLocalError(null);
    const toSubmit = value;
    // #6230 R1 DoD 2: 有效提交取单次参数后立即清空输入框与显隐态（在途/拒绝/普通错误/未确认均不保留旧值，失败重填）。
    setValue('');
    setShown(false);
    onSave(toSubmit);
  };

  const handleVaultSubmit = () => {
    if (saving || saved || readOnly || !vaultOptions) return;
    if (!selectedVaultKey || catalogStatus !== 'ready') return;
    if (!allVaultEntries.some(e => e.key === selectedVaultKey)) {
      setSelectedVaultKey(null);
      return;
    }
    setLocalError(null);
    vaultOptions.onAuthorizeFromVault(selectedVaultKey);
  };

  const canSubmitManual = !saved && !saving && !readOnly && !manualSaveDisabled && value.trim().length > 0;
  const canSubmitVault = !saved && !saving && !readOnly && catalogStatus === 'ready' && !!selectedVaultKey;
  const activeError = localError || (phase === 'error' ? error : undefined);
  const errorId = `${testID}-error`;
  const inputHeight = isDesktop ? 46 : 48;
  const hintLong = Boolean(request.hint && request.hint.length > 72);

  // Saved status color & icon
  const savedColor = savedStatusTone === 'warning'
    ? warningTextOnCard
    : savedStatusTone === 'neutral'
      ? textSecondary
      : successTextOnCard;
  const savedIconColor = savedStatusTone === 'warning'
    ? warningIconOnCard
    : savedStatusTone === 'neutral'
      ? mutedIconOnCard
      : successIconOnCard;
  const savedIconName: keyof typeof Ionicons.glyphMap = savedStatusTone === 'warning'
    ? 'alert-circle-outline'
    : 'checkmark-circle';

  // Exact match fast-path vs full directory browse view
  const showExactFastPath = Boolean(
    sourceMode === 'vault'
    && catalogStatus === 'ready'
    && exactVaultKey
    && !browsingFullVault,
  );

  const visibleVaultRows = useMemo(
    () => (vaultQuery.trim() ? filteredVaultEntries : filteredVaultEntries.slice(0, vaultVisibleCount)),
    [filteredVaultEntries, vaultQuery, vaultVisibleCount],
  );
  const remainingVaultRows = vaultQuery.trim()
    ? 0
    : Math.max(0, filteredVaultEntries.length - visibleVaultRows.length);

  const containerStyle = bare
    ? {
        width: isDesktop ? effectiveNetWidth : ('100%' as const),
        maxWidth: isDesktop ? Math.min(440, effectiveNetWidth) : ('100%' as const),
        minWidth: 0,
        gap: 12,
      }
    : {
        width: '100%' as const,
        maxWidth: 440,
        minWidth: 0,
        gap: 12,
        padding: 16,
        borderRadius: radius.surface,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: surfaceBg,
      };

  const handleCardBlur = (e: any) => {
    setFocusedControl(prev => (prev === 'manual-input' ? null : prev));
    if (Platform.OS === 'web') {
      const nextTarget = e?.nativeEvent?.relatedTarget ?? e?.relatedTarget;
      const root = cardContainerRef.current;
      if (!nextTarget || (root && typeof root.contains === 'function' && !root.contains(nextTarget))) {
        setShown(false);
      }
    } else {
      setShown(false);
    }
  };

  const moveVaultRowFocus = (currentIdx: number, delta: number) => {
    const nextIdx = Math.max(0, Math.min(visibleVaultRows.length - 1, currentIdx + delta));
    const targetKey = visibleVaultRows[nextIdx]?.key;
    if (targetKey) {
      try { vaultRowRefs.current[targetKey]?.focus?.(); } catch {}
    }
  };

  return (
    <View
      ref={cardContainerRef}
      testID={testID}
      style={containerStyle}
    >
      {/* A. 标题优先轻排：去重标题 → 可信节点 · 等宽变量名（无底无徽章）→ 可选 hint */}
      <View style={{ gap: 4, minWidth: 0 }}>
        <Text
          testID={`${testID}-heading`}
          style={{
            color: textPrimary,
            fontSize: 16,
            lineHeight: 22,
            fontWeight: weight.strong,
          }}
        >
          {heading}
        </Text>
        <Text
          testID={`${testID}-key`}
          selectable
          style={{
            color: textSecondary,
            fontFamily: MONO,
            fontSize: 12.5,
            lineHeight: 18,
            fontWeight: weight.regular,
            flexShrink: 1,
          }}
        >
          {cleanAlias ? `${cleanAlias} · ${request.key}` : request.key}
        </Text>
        {request.hint && !saved ? (
          <View style={{ gap: 4, marginTop: 2 }}>
            <Text
              testID={`${testID}-hint`}
              numberOfLines={hintLong && !hintExpanded ? 2 : undefined}
              style={{
                color: textSecondary,
                fontSize: 13,
                lineHeight: 19,
              }}
            >
              {request.hint}
            </Text>
            {hintLong ? (
              <Pressable
                testID={`${testID}-hint-toggle`}
                accessibilityRole="button"
                accessibilityState={{ expanded: hintExpanded }}
                accessibilityLabel={hintExpanded ? '收起说明' : '展开全文'}
                onPress={() => setHintExpanded(v => !v)}
                onFocus={e => setFocusedControl(isKeyboardFocus(e) ? 'hint-toggle' : null)}
                onBlur={() => setFocusedControl(prev => (prev === 'hint-toggle' ? null : prev))}
                style={({ pressed }) => [
                  {
                    alignSelf: 'flex-start',
                    minHeight: 44,
                    minWidth: 44,
                    justifyContent: 'center',
                    paddingHorizontal: 4,
                    borderRadius: radius.item,
                    backgroundColor: pressed ? colors.groupedRowPressed : 'transparent',
                  },
                  WEB_PRESSABLE_RESET,
                  focusedControl === 'hint-toggle' ? webFocusRing(focusRingCard) : null,
                ]}
              >
                <Text style={{ color: accentText, fontSize: 12.5, fontWeight: weight.medium }}>
                  {hintExpanded ? '收起' : '展开全文'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>

      {/* 已保存态：移除输入与动作，仅保留标题/变量名与一条清晰状态 */}
      {saved ? (
        <View style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}>
            <Ionicons
              name={savedIconName}
              size={16}
              color={savedIconColor}
              testID={`${testID}-saved-icon`}
              style={{ marginTop: 2 }}
            />
            <Text
              testID={`${testID}-saved`}
              style={{
                flex: 1,
                color: savedColor,
                fontSize: 13.5,
                lineHeight: 20,
                fontWeight: weight.medium,
              }}
            >
              {savedStatusText || `${request.key} 已保存。`}
            </Text>
          </View>
          {savedNoteText ? (
            <Text
              testID={`${testID}-saved-note`}
              style={{ color: textSecondary, fontSize: 12.5, lineHeight: 18 }}
            >
              {savedNoteText}
            </Text>
          ) : null}
          {savedFooter ?? null}
        </View>
      ) : readOnly ? (
        /* 明确无节点写权：只读提示，0 写入口 */
        <View style={{ gap: 8 }}>
          <View
            testID={`${testID}-readonly`}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 12,
              paddingVertical: 10,
              borderRadius: radius.control,
              backgroundColor: insetBg,
            }}
          >
            <Ionicons name="lock-closed-outline" size={16} color={mutedIconOnCard} testID={`${testID}-readonly-icon`} />
            <Text testID={`${testID}-readonly-text`} style={{ flex: 1, color: insetTextPrimary, fontSize: 13, lineHeight: 19 }}>
              {readOnlyReason || '无权修改该节点密钥，请联系管理员。'}
            </Text>
          </View>
        </View>
      ) : (
        <>
          {/* 等宽分段：「粘贴新密钥｜从保险库选」（窄屏/大字「新密钥｜保险库」），视觉 36 / 实际热区 ≥44 */}
          {hasVaultEntry ? (
            <View
              testID={`${testID}-segment`}
              {...(Platform.OS === 'web' ? ({ role: 'tablist', 'aria-label': '密钥来源' } as object) : {})}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                backgroundColor: insetBg,
                borderRadius: radius.control,
                paddingHorizontal: 4,
              }}
            >
              {([
                { mode: 'manual' as const, label: compactSegmentLabels ? '新密钥' : '粘贴新密钥', ref: segManualRef },
                { mode: 'vault' as const, label: compactSegmentLabels ? '保险库' : '从保险库选', ref: segVaultRef },
              ]).map((seg, idx) => {
                const active = sourceMode === seg.mode;
                const segFocusKey = `seg-${seg.mode}`;
                const ring = active ? focusRingCard : focusRingInset;
                return (
                  <Pressable
                    key={seg.mode}
                    ref={seg.ref}
                    testID={`${testID}-tab-${seg.mode}`}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active, disabled: saving }}
                    accessibilityLabel={seg.label}
                    disabled={saving}
                    onPress={() => handleSwitchMode(seg.mode)}
                    onFocus={e => setFocusedControl(isKeyboardFocus(e) ? segFocusKey : null)}
                    onBlur={() => setFocusedControl(prev => (prev === segFocusKey ? null : prev))}
                    {...(Platform.OS === 'web'
                      ? ({
                          'aria-selected': active,
                          onKeyDown: (e: any) => {
                            const key = e?.key ?? e?.nativeEvent?.key;
                            if (key === 'ArrowRight' || key === 'ArrowLeft') {
                              e.preventDefault?.();
                              const nextIdx = idx === 0 ? 1 : 0;
                              const nextMode = nextIdx === 0 ? 'manual' : 'vault';
                              handleSwitchMode(nextMode);
                              try { (nextIdx === 0 ? segManualRef : segVaultRef).current?.focus?.(); } catch {}
                            }
                          },
                        } as object)
                      : {})}
                    style={({ pressed }) => [
                      {
                        flex: 1,
                        minHeight: 44,
                        justifyContent: 'center',
                        paddingVertical: 4,
                        borderRadius: radius.item,
                      },
                      WEB_PRESSABLE_RESET,
                      focusedControl === segFocusKey ? webFocusRing(ring) : null,
                    ]}
                  >
                    {({ pressed }) => (
                      <View
                        style={{
                          height: 36,
                          borderRadius: radius.item,
                          alignItems: 'center',
                          justifyContent: 'center',
                          paddingHorizontal: 8,
                          backgroundColor: active
                            ? (pressed ? colors.groupedRowPressed : surfaceBg)
                            : (pressed ? colors.rowHover : 'transparent'),
                          borderWidth: active ? 1 : 0,
                          borderColor: active ? colors.border : 'transparent',
                        }}
                      >
                        <Text
                          testID={`${testID}-tab-${seg.mode}-text`}
                          numberOfLines={1}
                          style={{
                            color: active ? textPrimary : insetTextSecondary,
                            fontSize: 13.5,
                            lineHeight: 18,
                            fontWeight: active ? weight.strong : weight.regular,
                          }}
                        >
                          {seg.label}
                        </Text>
                      </View>
                    )}
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {/* B. 手填模式 */}
          {sourceMode === 'manual' ? (
            <View style={{ gap: 8, minWidth: 0 }}>
              <View
                style={{
                  flexDirection: stackManualRow ? 'column' : 'row',
                  alignItems: stackManualRow ? 'stretch' : 'center',
                  gap: 8,
                  minWidth: 0,
                }}
              >
                <View
                  testID={`${testID}-input-shell`}
                  style={[
                    {
                      flex: stackManualRow ? undefined : 1,
                      minWidth: 0,
                      height: inputHeight,
                      flexDirection: 'row',
                      alignItems: 'center',
                      paddingLeft: 12,
                      paddingRight: 2,
                      borderRadius: radius.control,
                      borderWidth: 1,
                      borderColor: activeError ? colors.failed : colors.border,
                      backgroundColor: inputBg,
                    },
                    focusedControl === 'manual-input' ? webFocusRing(focusRingInput) : null,
                  ]}
                >
                  <TextInput
                    ref={inputRef}
                    testID={`${testID}-input`}
                    value={value}
                    onChangeText={next => {
                      userInteractedRef.current = true;
                      setValue(next);
                      if (localError) setLocalError(null);
                    }}
                    onFocus={() => {
                      userInteractedRef.current = true;
                      setFocusedControl('manual-input');
                    }}
                    onBlur={handleCardBlur}
                    placeholder="粘贴密钥"
                    placeholderTextColor={textSecondary}
                    secureTextEntry={!shown}
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!saving}
                    accessibilityLabel={`${heading}，${request.key} 输入框`}
                    onSubmitEditing={handleManualSubmit}
                    {...(Platform.OS === 'web'
                      ? ({
                          'aria-invalid': Boolean(activeError),
                          ...(activeError ? { 'aria-describedby': errorId } : {}),
                          autoComplete: 'off',
                          spellCheck: false,
                        } as object)
                      : {})}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      height: inputHeight - 2,
                      paddingVertical: 0,
                      color: textPrimary,
                      fontSize: isDesktop ? 15 : 16,
                      outlineStyle: 'none',
                    } as object}
                  />
                  {/* 独立 44×44 眼睛热区，不靠 hitSlop 侵入输入区；点击保留光标不失焦 */}
                  <Pressable
                    testID={`${testID}-reveal`}
                    accessibilityRole="button"
                    accessibilityLabel={shown ? '隐藏密钥' : '显示密钥'}
                    accessibilityState={{ selected: shown, disabled: saving }}
                    disabled={saving}
                    onPress={() => {
                      userInteractedRef.current = true;
                      setShown(s => !s);
                    }}
                    onFocus={e => setFocusedControl(isKeyboardFocus(e) ? 'reveal' : null)}
                    onBlur={() => setFocusedControl(prev => (prev === 'reveal' ? null : prev))}
                    {...(Platform.OS === 'web'
                      ? ({
                          'aria-pressed': shown,
                          onMouseDown: (e: any) => { e.preventDefault?.(); },
                        } as object)
                      : {})}
                    style={({ pressed }) => [
                      {
                        width: 44,
                        height: 44,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: radius.item,
                        backgroundColor: pressed ? colors.groupedRowPressed : 'transparent',
                      },
                      WEB_PRESSABLE_RESET,
                      focusedControl === 'reveal' ? webFocusRing(focusRingInput) : null,
                    ]}
                  >
                    <Ionicons
                      name={shown ? 'eye-off-outline' : 'eye-outline'}
                      size={18}
                      color={mutedIconOnInput}
                      testID={`${testID}-reveal-icon`}
                    />
                  </Pressable>
                </View>

                {/* 纵排时勾选框位于输入框与通栏主键之间 */}
                {stackManualRow && showSaveToVaultCheckbox ? (
                  <Pressable
                    testID={`${testID}-save-to-vault`}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: !!vaultOptions?.saveToVaultChecked, disabled: saving }} aria-checked={!!vaultOptions?.saveToVaultChecked}
                    accessibilityLabel="同时存入 Hub 保险库"
                    disabled={saving}
                    onPress={() => {
                      userInteractedRef.current = true;
                      vaultOptions?.onToggleSaveToVault?.();
                    }}
                    onFocus={e => setFocusedControl(isKeyboardFocus(e) ? 'save-to-vault' : null)}
                    onBlur={() => setFocusedControl(prev => (prev === 'save-to-vault' ? null : prev))}
                    style={({ pressed }) => [
                      {
                        minHeight: 44,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 8,
                        paddingHorizontal: 4,
                        borderRadius: radius.item,
                        backgroundColor: pressed ? colors.groupedRowPressed : 'transparent',
                      },
                      WEB_PRESSABLE_RESET,
                      focusedControl === 'save-to-vault' ? webFocusRing(focusRingCard) : null,
                    ]}
                  >
                    <Ionicons
                      name={vaultOptions?.saveToVaultChecked ? 'checkbox' : 'square-outline'}
                      size={18}
                      color={vaultOptions?.saveToVaultChecked ? accentIcon : mutedIconOnCard}
                      testID={`${testID}-save-to-vault-icon`}
                    />
                    <Text
                      testID={`${testID}-save-to-vault-text`}
                      style={{ color: textSecondary, fontSize: 13.5, lineHeight: 19, flexShrink: 1 }}
                    >
                      同时存入 Hub 保险库
                    </Text>
                  </Pressable>
                ) : null}

                {/* 唯一主键：空态透明底次色禁用，有值实色保存，保存中原位进度+文案不跳尺寸 */}
                <Pressable
                  testID={`${testID}-submit`}
                  accessibilityRole="button"
                  accessibilityLabel={`保存 ${request.key}`}
                  accessibilityState={{ disabled: !canSubmitManual, busy: saving && savingAction === 'manual' }}
                  disabled={!canSubmitManual}
                  onPress={handleManualSubmit}
                  onFocus={e => setFocusedControl(isKeyboardFocus(e) ? 'manual-submit' : null)}
                  onBlur={() => setFocusedControl(prev => (prev === 'manual-submit' ? null : prev))}
                  style={({ pressed }) => [
                    {
                      height: inputHeight,
                      ...(stackManualRow ? {} : { width: 112, minWidth: 112, flexShrink: 0 }),
                      paddingHorizontal: 12,
                      borderRadius: radius.control,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 6,
                      backgroundColor: saving
                        ? colors.accent
                        : canSubmitManual
                          ? (pressed ? accentPressedBg : colors.accent)
                          : 'transparent',
                      borderWidth: !canSubmitManual && !saving ? 1 : 0,
                      borderColor: colors.border,
                    },
                    WEB_PRESSABLE_RESET,
                    focusedControl === 'manual-submit'
                      ? (canSubmitManual || saving
                          ? webSolidPrimaryFocusRing(surfaceBg, focusRingCard)
                          : webFocusRing(focusRingCard))
                      : null,
                  ]}
                >
                  {saving ? (
                    <>
                      <ActivityIndicator size="small" color={onAccentText} testID={`${testID}-saving-spinner`} />
                      <Text
                        testID={`${testID}-submit-text`}
                        style={{ color: onAccentText, fontSize: 14, fontWeight: weight.strong }}
                      >
                        保存中
                      </Text>
                    </>
                  ) : (
                    <Text
                      testID={`${testID}-submit-text`}
                      style={{
                        color: canSubmitManual ? onAccentText : disabledBtnText,
                        fontSize: 14,
                        fontWeight: weight.strong,
                      }}
                    >
                      保存
                    </Text>
                  )}
                </Pressable>
              </View>

              {/* 横排时勾选框位于输入行下方 */}
              {!stackManualRow && showSaveToVaultCheckbox ? (
                <Pressable
                  testID={`${testID}-save-to-vault`}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: !!vaultOptions?.saveToVaultChecked, disabled: saving }} aria-checked={!!vaultOptions?.saveToVaultChecked}
                  accessibilityLabel="同时存入 Hub 保险库"
                  disabled={saving}
                  onPress={() => {
                    userInteractedRef.current = true;
                    vaultOptions?.onToggleSaveToVault?.();
                  }}
                  onFocus={e => setFocusedControl(isKeyboardFocus(e) ? 'save-to-vault' : null)}
                  onBlur={() => setFocusedControl(prev => (prev === 'save-to-vault' ? null : prev))}
                  style={({ pressed }) => [
                    {
                      minHeight: 44,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 8,
                      paddingHorizontal: 4,
                      borderRadius: radius.item,
                      backgroundColor: pressed ? colors.groupedRowPressed : 'transparent',
                    },
                    WEB_PRESSABLE_RESET,
                    focusedControl === 'save-to-vault' ? webFocusRing(focusRingCard) : null,
                  ]}
                >
                  <Ionicons
                    name={vaultOptions?.saveToVaultChecked ? 'checkbox' : 'square-outline'}
                    size={18}
                    color={vaultOptions?.saveToVaultChecked ? accentIcon : mutedIconOnCard}
                    testID={`${testID}-save-to-vault-icon`}
                  />
                  <Text
                    testID={`${testID}-save-to-vault-text`}
                    style={{ color: textSecondary, fontSize: 13.5, lineHeight: 19, flexShrink: 1 }}
                  >
                    同时存入 Hub 保险库
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : (
            /* C. 保险库选密模式：同名首屏一步授权 / 异名全量本地搜索 + 预览 + 一次授权 */
            <View style={{ gap: 8, minWidth: 0 }} testID={`${testID}-vault-panel`}>
              {catalogStatus === 'loading' ? (
                <View
                  testID={`${testID}-vault-loading`}
                  style={{
                    minHeight: 48,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    paddingHorizontal: 12,
                    borderRadius: radius.control,
                    backgroundColor: insetBg,
                  }}
                >
                  <ActivityIndicator size="small" color={accentIcon} testID={`${testID}-vault-loading-spinner`} />
                  <Text style={{ color: insetTextSecondary, fontSize: 13.5 }}>正在读取保险库目录…</Text>
                </View>
              ) : catalogStatus === 'forbidden' ? (
                <View testID={`${testID}-vault-forbidden`} style={{ gap: 8 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 10, borderRadius: radius.control, backgroundColor: insetBg }}>
                    <Ionicons name="lock-closed-outline" size={16} color={mutedIconOnCard} />
                    <Text style={{ flex: 1, color: insetTextPrimary, fontSize: 13.5, lineHeight: 19 }}>
                      无权查看保险库
                    </Text>
                  </View>
                  <Pressable
                    testID={`${testID}-vault-fallback-manual`}
                    accessibilityRole="button"
                    onPress={() => handleSwitchMode('manual')}
                    style={({ pressed }) => [
                      {
                        minHeight: 44,
                        alignSelf: 'flex-start',
                        justifyContent: 'center',
                        paddingHorizontal: 10,
                        borderRadius: radius.item,
                        backgroundColor: pressed ? colors.groupedRowPressed : 'transparent',
                      },
                      WEB_PRESSABLE_RESET,
                    ]}
                  >
                    <Text style={{ color: accentText, fontSize: 13.5, fontWeight: weight.medium }}>改用粘贴新密钥</Text>
                  </Pressable>
                </View>
              ) : catalogStatus === 'unsupported' ? (
                <View testID={`${testID}-vault-unsupported`} style={{ gap: 8 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 10, borderRadius: radius.control, backgroundColor: insetBg }}>
                    <Ionicons name="information-circle-outline" size={16} color={mutedIconOnCard} />
                    <Text style={{ flex: 1, color: insetTextPrimary, fontSize: 13.5, lineHeight: 19 }}>
                      升级 Hub 后可从保险库选择
                    </Text>
                  </View>
                  <Pressable
                    testID={`${testID}-vault-fallback-manual`}
                    accessibilityRole="button"
                    onPress={() => handleSwitchMode('manual')}
                    style={({ pressed }) => [
                      {
                        minHeight: 44,
                        alignSelf: 'flex-start',
                        justifyContent: 'center',
                        paddingHorizontal: 10,
                        borderRadius: radius.item,
                        backgroundColor: pressed ? colors.groupedRowPressed : 'transparent',
                      },
                      WEB_PRESSABLE_RESET,
                    ]}
                  >
                    <Text style={{ color: accentText, fontSize: 13.5, fontWeight: weight.medium }}>改用粘贴新密钥</Text>
                  </Pressable>
                </View>
              ) : catalogStatus === 'error' ? (
                <View testID={`${testID}-vault-error`} style={{ gap: 8 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 10, borderRadius: radius.control, backgroundColor: insetBg }}>
                    <Ionicons name="alert-circle-outline" size={16} color={errorIconOnCard} />
                    <Text style={{ flex: 1, color: insetTextPrimary, fontSize: 13.5, lineHeight: 19 }}>
                      读取保险库目录失败
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {vaultOptions?.onRetryCatalog ? (
                      <Pressable
                        testID={`${testID}-vault-retry`}
                        accessibilityRole="button"
                        onPress={() => vaultOptions.onRetryCatalog?.()}
                        onFocus={e => setFocusedControl(isKeyboardFocus(e) ? 'vault-retry' : null)}
                        onBlur={() => setFocusedControl(prev => (prev === 'vault-retry' ? null : prev))}
                        style={({ pressed }) => [
                          {
                            minHeight: 44,
                            minWidth: 72,
                            alignItems: 'center',
                            justifyContent: 'center',
                            paddingHorizontal: 14,
                            borderRadius: radius.control,
                            borderWidth: 1,
                            borderColor: colors.border,
                            backgroundColor: pressed ? colors.groupedRowPressed : surfaceBg,
                          },
                          WEB_PRESSABLE_RESET,
                          focusedControl === 'vault-retry' ? webFocusRing(focusRingCard) : null,
                        ]}
                      >
                        <Text style={{ color: accentText, fontSize: 13.5, fontWeight: weight.strong }}>重试</Text>
                      </Pressable>
                    ) : null}
                    <Pressable
                      testID={`${testID}-vault-fallback-manual`}
                      accessibilityRole="button"
                      onPress={() => handleSwitchMode('manual')}
                      style={({ pressed }) => [
                        {
                          minHeight: 44,
                          justifyContent: 'center',
                          paddingHorizontal: 10,
                          borderRadius: radius.item,
                          backgroundColor: pressed ? colors.groupedRowPressed : 'transparent',
                        },
                        WEB_PRESSABLE_RESET,
                      ]}
                    >
                      <Text style={{ color: textSecondary, fontSize: 13.5 }}>改用粘贴新密钥</Text>
                    </Pressable>
                  </View>
                </View>
              ) : allVaultEntries.length === 0 ? (
                /* 空库态 */
                <Pressable
                  testID={`${testID}-vault-empty`}
                  accessibilityRole="button"
                  onPress={() => handleSwitchMode('manual')}
                  onFocus={e => setFocusedControl(isKeyboardFocus(e) ? 'vault-empty' : null)}
                  onBlur={() => setFocusedControl(prev => (prev === 'vault-empty' ? null : prev))}
                  style={({ pressed }) => [
                    {
                      minHeight: 48,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                      borderRadius: radius.control,
                      backgroundColor: pressed ? colors.groupedRowPressed : insetBg,
                      justifyContent: 'center',
                    },
                    WEB_PRESSABLE_RESET,
                    focusedControl === 'vault-empty' ? webFocusRing(focusRingInset) : null,
                  ]}
                >
                  <Text testID={`${testID}-vault-empty-text`} style={{ color: insetTextPrimary, fontSize: 13.5, lineHeight: 19 }}>
                    还没有密钥 · <Text style={{ color: accentText, fontWeight: weight.strong }}>粘贴新密钥</Text>
                  </Text>
                </Pressable>
              ) : showExactFastPath && exactVaultKey ? (
                /* 精确同名默认首屏：一步授权 + 可展开选其他 */
                <View style={{ gap: 8 }} testID={`${testID}-vault-exact-panel`}>
                  <View
                    style={{
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                      borderRadius: radius.control,
                      backgroundColor: tonalBg,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text
                        testID={`${testID}-vault-exact-name`}
                        style={{ color: tonalTextPrimary, fontFamily: MONO, fontSize: 13, lineHeight: 18, fontWeight: weight.strong }}
                      >
                        {exactVaultKey}
                      </Text>
                      {allVaultEntries.find(e => e.key === exactVaultKey)?.description ? (
                        <Text numberOfLines={1} style={{ color: tonalTextSecondary, fontSize: 12, lineHeight: 17 }}>
                          {allVaultEntries.find(e => e.key === exactVaultKey)!.description}
                        </Text>
                      ) : null}
                    </View>
                    <Ionicons name="checkmark" size={18} color={tonalAccentIcon} testID={`${testID}-vault-exact-check`} />
                  </View>

                  <Pressable
                    testID={`${testID}-vault-authorize`}
                    accessibilityRole="button"
                    accessibilityLabel={`${targetAuthorizeLabel} ${exactVaultKey}`}
                    accessibilityState={{ disabled: saving, busy: saving && savingAction === 'vault' }}
                    disabled={saving}
                    onPress={handleVaultSubmit}
                    onFocus={e => setFocusedControl(isKeyboardFocus(e) ? 'vault-auth' : null)}
                    onBlur={() => setFocusedControl(prev => (prev === 'vault-auth' ? null : prev))}
                    style={({ pressed }) => [
                      {
                        height: inputHeight,
                        paddingHorizontal: 16,
                        borderRadius: radius.control,
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 6,
                        backgroundColor: pressed && !saving ? accentPressedBg : colors.accent,
                      },
                      WEB_PRESSABLE_RESET,
                      focusedControl === 'vault-auth' ? webSolidPrimaryFocusRing(surfaceBg, focusRingCard) : null,
                    ]}
                  >
                    {saving ? (
                      <>
                        <ActivityIndicator size="small" color={onAccentText} testID={`${testID}-saving-spinner`} />
                        <Text testID={`${testID}-vault-authorize-text`} style={{ color: onAccentText, fontSize: 14, fontWeight: weight.strong }}>
                          授权中
                        </Text>
                      </>
                    ) : (
                      <Text testID={`${testID}-vault-authorize-text`} style={{ color: onAccentText, fontSize: 14, fontWeight: weight.strong }}>
                        {targetAuthorizeLabel}
                      </Text>
                    )}
                  </Pressable>

                  {allVaultEntries.length > 1 ? (
                    <Pressable
                      testID={`${testID}-vault-browse-all`}
                      accessibilityRole="button"
                      disabled={saving}
                      onPress={() => {
                        userInteractedRef.current = true;
                        setBrowsingFullVault(true);
                      }}
                      onFocus={e => setFocusedControl(isKeyboardFocus(e) ? 'vault-browse' : null)}
                      onBlur={() => setFocusedControl(prev => (prev === 'vault-browse' ? null : prev))}
                      style={({ pressed }) => [
                        {
                          alignSelf: 'flex-start',
                          minHeight: 44,
                          justifyContent: 'center',
                          paddingHorizontal: 4,
                          borderRadius: radius.item,
                          backgroundColor: pressed ? colors.groupedRowPressed : 'transparent',
                        },
                        WEB_PRESSABLE_RESET,
                        focusedControl === 'vault-browse' ? webFocusRing(focusRingCard) : null,
                      ]}
                    >
                      <Text style={{ color: textSecondary, fontSize: 13 }}>
                        选择其他保险库密钥（共 {allVaultEntries.length} 个）
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : (
                /* 全量本地搜索 + 排序目录（首批 4 行分页）+ 映射预览 + 唯一主授权按钮 */
                <View style={{ gap: 8, minWidth: 0 }} testID={`${testID}-vault-directory`}>
                  {/* 本地搜索框（回车不授权） */}
                  <View
                    style={[
                      {
                        minHeight: 44,
                        flexDirection: 'row',
                        alignItems: 'center',
                        paddingLeft: 12,
                        paddingRight: 2,
                        borderRadius: radius.control,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: inputBg,
                        gap: 6,
                      },
                      focusedControl === 'vault-search' ? webFocusRing(focusRingInput) : null,
                    ]}
                  >
                    <Ionicons name="search-outline" size={16} color={mutedIconOnInput} testID={`${testID}-vault-search-icon`} />
                    <TextInput
                      testID={`${testID}-vault-search`}
                      value={vaultQuery}
                      onChangeText={q => {
                        userInteractedRef.current = true;
                        setVaultQuery(q);
                      }}
                      onFocus={() => {
                        userInteractedRef.current = true;
                        setFocusedControl('vault-search');
                      }}
                      onBlur={() => setFocusedControl(prev => (prev === 'vault-search' ? null : prev))}
                      placeholder="搜索密钥名称"
                      placeholderTextColor={textSecondary}
                      autoCapitalize="none"
                      autoCorrect={false}
                      editable={!saving}
                      accessibilityLabel="搜索保险库密钥名称"
                      onSubmitEditing={() => {
                        // #6230 C: Enter inside search box NEVER triggers authorization!
                      }}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        height: 42,
                        paddingVertical: 0,
                        color: textPrimary,
                        fontSize: isDesktop ? 14 : 15,
                        outlineStyle: 'none',
                      } as object}
                    />
                    {vaultQuery ? (
                      <Pressable
                        testID={`${testID}-vault-search-clear`}
                        accessibilityRole="button"
                        accessibilityLabel="清除搜索"
                        onPress={() => setVaultQuery('')}
                        style={({ pressed }) => [
                          {
                            width: 44,
                            height: 44,
                            alignItems: 'center',
                            justifyContent: 'center',
                            borderRadius: radius.item,
                            backgroundColor: pressed ? colors.groupedRowPressed : 'transparent',
                          },
                          WEB_PRESSABLE_RESET,
                        ]}
                      >
                        <Ionicons name="close-circle" size={16} color={mutedIconOnInput} />
                      </Pressable>
                    ) : null}
                  </View>

                  {filteredVaultEntries.length === 0 ? (
                    <Pressable
                      testID={`${testID}-vault-no-match`}
                      accessibilityRole="button"
                      onPress={() => setVaultQuery('')}
                      onFocus={e => setFocusedControl(isKeyboardFocus(e) ? 'vault-nomatch' : null)}
                      onBlur={() => setFocusedControl(prev => (prev === 'vault-nomatch' ? null : prev))}
                      style={({ pressed }) => [
                        {
                          minHeight: 48,
                          paddingHorizontal: 12,
                          paddingVertical: 10,
                          borderRadius: radius.control,
                          backgroundColor: pressed ? colors.groupedRowPressed : insetBg,
                          justifyContent: 'center',
                        },
                        WEB_PRESSABLE_RESET,
                        focusedControl === 'vault-nomatch' ? webFocusRing(focusRingInset) : null,
                      ]}
                    >
                      <Text testID={`${testID}-vault-no-match-text`} style={{ color: insetTextPrimary, fontSize: 13.5, lineHeight: 19 }}>
                        未找到 · <Text style={{ color: accentText, fontWeight: weight.strong }}>清除搜索</Text>
                      </Text>
                    </Pressable>
                  ) : (
                    <View
                      {...(Platform.OS === 'web' ? ({ role: 'radiogroup', 'aria-label': '保险库密钥列表' } as object) : {})}
                      style={{
                        borderRadius: radius.control,
                        borderWidth: 1,
                        borderColor: colors.border,
                        overflow: 'hidden',
                        backgroundColor: surfaceBg,
                      }}
                    >
                      {visibleVaultRows.map((entry, idx) => {
                        const selected = selectedVaultKey === entry.key;
                        const rowFocusKey = `vrow-${entry.key}`;
                        const ring = selected ? focusRingTonal : focusRingCard;
                        const hasConfusable = Boolean(entry.confusableWith && entry.confusableWith.length > 0);
                        return (
                          <Pressable
                            key={entry.key}
                            ref={el => { vaultRowRefs.current[entry.key] = el; }}
                            testID={`${testID}-vault-row-${entry.key}`}
                            accessibilityRole="radio"
                            accessibilityState={{ checked: selected, disabled: saving }}
                            accessibilityLabel={[
                              entry.key,
                              entry.description ?? '',
                              hasConfusable ? `易混名 ${entry.confusableWith!.join('、')}` : '',
                              selected ? '已选中' : '',
                            ].filter(Boolean).join('，')}
                            disabled={saving}
                            onPress={() => {
                              userInteractedRef.current = true;
                              setLocalError(null);
                              setSelectedVaultKey(entry.key);
                            }}
                            onFocus={e => setFocusedControl(isKeyboardFocus(e) ? rowFocusKey : null)}
                            onBlur={() => setFocusedControl(prev => (prev === rowFocusKey ? null : prev))}
                            {...(Platform.OS === 'web'
                              ? ({
                                  'aria-checked': selected,
                                  onKeyDown: (e: any) => {
                                    const key = e?.key ?? e?.nativeEvent?.key;
                                    if (key === 'ArrowDown') {
                                      e.preventDefault?.();
                                      moveVaultRowFocus(idx, 1);
                                    } else if (key === 'ArrowUp') {
                                      e.preventDefault?.();
                                      moveVaultRowFocus(idx, -1);
                                    } else if (e?.key === ' ' || e?.key === 'Spacebar' || e?.key === 'Enter') {
                                      e.preventDefault?.();
                                      userInteractedRef.current = true;
                                      setLocalError(null);
                                      setSelectedVaultKey(entry.key);
                                    }
                                  },
                                } as object)
                              : {})}
                            style={({ pressed, hovered }: any) => [
                              {
                                minHeight: 48,
                                paddingHorizontal: 12,
                                paddingVertical: 8,
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 8,
                                borderTopWidth: idx === 0 ? 0 : 1,
                                borderTopColor: colors.border,
                                backgroundColor: pressed
                                  ? colors.groupedRowPressed
                                  : selected
                                    ? tonalBg
                                    : hovered
                                      ? colors.rowHover
                                      : surfaceBg,
                              },
                              WEB_PRESSABLE_RESET,
                              focusedControl === rowFocusKey ? webFocusRing(ring) : null,
                            ]}
                          >
                            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <Text
                                  testID={`${testID}-vault-row-${entry.key}-name`}
                                  style={{
                                    color: selected ? tonalTextPrimary : textPrimary,
                                    fontFamily: MONO,
                                    fontSize: 13,
                                    lineHeight: 18,
                                    fontWeight: selected ? weight.strong : weight.medium,
                                    flexShrink: 1,
                                  }}
                                >
                                  {entry.key}
                                </Text>
                                {hasConfusable ? (
                                  <Text
                                    testID={`${testID}-vault-row-${entry.key}-confusable`}
                                    style={{
                                      color: warningTextOnCard,
                                      fontSize: 11.5,
                                      lineHeight: 16,
                                      fontWeight: weight.medium,
                                    }}
                                  >
                                    易混名 · 请核对原名
                                  </Text>
                                ) : null}
                              </View>
                              {entry.description ? (
                                <Text
                                  numberOfLines={1}
                                  style={{
                                    color: selected ? tonalTextSecondary : textSecondary,
                                    fontSize: 12,
                                    lineHeight: 17,
                                  }}
                                >
                                  {entry.description}
                                </Text>
                              ) : null}
                            </View>
                            {selected ? (
                              <Ionicons
                                name="checkmark"
                                size={18}
                                color={tonalAccentIcon}
                                testID={`${testID}-vault-row-${entry.key}-check`}
                              />
                            ) : null}
                          </Pressable>
                        );
                      })}
                    </View>
                  )}

                  {remainingVaultRows > 0 ? (
                    <Pressable
                      testID={`${testID}-vault-more`}
                      accessibilityRole="button"
                      disabled={saving}
                      onPress={() => setVaultVisibleCount(c => c + VAULT_PAGE_STEP)}
                      onFocus={e => setFocusedControl(isKeyboardFocus(e) ? 'vault-more' : null)}
                      onBlur={() => setFocusedControl(prev => (prev === 'vault-more' ? null : prev))}
                      style={({ pressed }) => [
                        {
                          minHeight: 44,
                          alignSelf: 'flex-start',
                          justifyContent: 'center',
                          paddingHorizontal: 8,
                          borderRadius: radius.item,
                          backgroundColor: pressed ? colors.groupedRowPressed : 'transparent',
                        },
                        WEB_PRESSABLE_RESET,
                        focusedControl === 'vault-more' ? webFocusRing(focusRingCard) : null,
                      ]}
                    >
                      <Text style={{ color: accentText, fontSize: 13, fontWeight: weight.medium }}>
                        显示更多（剩余 {remainingVaultRows} 个）
                      </Text>
                    </Pressable>
                  ) : null}

                  {/* 选中预览：源名 → 目标变量 · 节点名（完整可核对） */}
                  {selectedVaultKey ? (
                    <View
                      testID={`${testID}-vault-preview`}
                      style={{
                        paddingHorizontal: 12,
                        paddingVertical: 8,
                        borderRadius: radius.control,
                        backgroundColor: insetBg,
                      }}
                    >
                      <Text
                        testID={`${testID}-vault-preview-text`}
                        style={{
                          color: insetTextPrimary,
                          fontFamily: MONO,
                          fontSize: 12.5,
                          lineHeight: 18,
                          fontWeight: weight.medium,
                        }}
                      >
                        {selectedVaultKey === request.key
                          ? (cleanAlias ? `${selectedVaultKey} · ${cleanAlias}` : selectedVaultKey)
                          : (cleanAlias
                              ? `${selectedVaultKey} → ${request.key} · ${cleanAlias}`
                              : `${selectedVaultKey} → ${request.key}`)}
                      </Text>
                    </View>
                  ) : null}

                  {/* 唯一主授权按钮（无二次弹窗） */}
                  <Pressable
                    testID={`${testID}-vault-authorize`}
                    accessibilityRole="button"
                    accessibilityLabel={selectedVaultKey ? `${targetAuthorizeLabel} ${selectedVaultKey}` : targetAuthorizeLabel}
                    accessibilityState={{ disabled: !canSubmitVault, busy: saving && savingAction === 'vault' }}
                    disabled={!canSubmitVault}
                    onPress={handleVaultSubmit}
                    onFocus={e => setFocusedControl(isKeyboardFocus(e) ? 'vault-auth' : null)}
                    onBlur={() => setFocusedControl(prev => (prev === 'vault-auth' ? null : prev))}
                    style={({ pressed }) => [
                      {
                        height: inputHeight,
                        paddingHorizontal: 16,
                        borderRadius: radius.control,
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 6,
                        backgroundColor: saving
                          ? colors.accent
                          : canSubmitVault
                            ? (pressed ? accentPressedBg : colors.accent)
                            : 'transparent',
                        borderWidth: !canSubmitVault && !saving ? 1 : 0,
                        borderColor: colors.border,
                      },
                      WEB_PRESSABLE_RESET,
                      focusedControl === 'vault-auth'
                        ? (canSubmitVault || saving
                            ? webSolidPrimaryFocusRing(surfaceBg, focusRingCard)
                            : webFocusRing(focusRingCard))
                        : null,
                    ]}
                  >
                    {saving ? (
                      <>
                        <ActivityIndicator size="small" color={onAccentText} testID={`${testID}-saving-spinner`} />
                        <Text testID={`${testID}-vault-authorize-text`} style={{ color: onAccentText, fontSize: 14, fontWeight: weight.strong }}>
                          授权中
                        </Text>
                      </>
                    ) : (
                      <Text
                        testID={`${testID}-vault-authorize-text`}
                        style={{
                          color: canSubmitVault ? onAccentText : disabledBtnText,
                          fontSize: 14,
                          fontWeight: weight.strong,
                        }}
                      >
                        {targetAuthorizeLabel}
                      </Text>
                    )}
                  </Pressable>
                </View>
              )}
            </View>
          )}

          {/* 未确认独立提示（绝不自动重写） */}
          {unconfirmed ? (
            <View
              testID={`${testID}-unconfirmed`}
              {...(Platform.OS === 'web' ? ({ role: 'status', 'aria-live': 'polite' } as object) : {})}
              style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}
            >
              <Ionicons name="alert-circle-outline" size={16} color={warningIconOnCard} testID={`${testID}-unconfirmed-icon`} style={{ marginTop: 2 }} />
              <Text testID={`${testID}-unconfirmed-text`} style={{ flex: 1, color: warningTextOnCard, fontSize: 13, lineHeight: 19, fontWeight: weight.medium }}>
                {error || '保存结果待确认，请核对节点状态后再决定是否重试。'}
              </Text>
            </View>
          ) : null}

          {/* 就近错误提示（直接落于气泡底面，全 10 主题 ≥ 4.5:1） */}
          {activeError && !unconfirmed ? (
            <View
              {...(Platform.OS === 'web' ? ({ role: 'alert', 'aria-live': 'assertive' } as object) : {})}
              style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}
            >
              <Ionicons name="alert-circle-outline" size={16} color={errorIconOnCard} testID={`${testID}-error-icon`} style={{ marginTop: 2 }} />
              <Text
                nativeID={errorId}
                testID={errorId}
                style={{ flex: 1, color: errorTextOnCard, fontSize: 13, lineHeight: 19 }}
              >
                {activeError}
              </Text>
            </View>
          ) : null}

          {/* 底部轻底注（无硬分割线）：13px 小锁 + 精简诚实文案 */}
          <View
            testID={`${testID}-footer`}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}
          >
            <Ionicons name="lock-closed-outline" size={13} color={mutedIconOnCard} testID={`${testID}-footer-icon`} />
            <Text testID={`${testID}-footer-text`} style={{ flex: 1, color: textSecondary, fontSize: 12, lineHeight: 17 }}>
              {sourceMode === 'vault'
                ? (cleanAlias ? `仅授权给${cleanAlias}，不显示密钥值` : '仅授权给此节点，不显示密钥值')
                : '密钥值不会发到聊天里'}
            </Text>
          </View>
        </>
      )}
    </View>
  );
}
