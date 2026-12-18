import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import './i18n-node-mcp';
import { useTranslation } from './i18n-react';
import { colors, mixHex, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import { pickAccessibleColor } from './codex-quota-model';
import {
  MAX_NODE_CHANNELS,
  MAX_UPLOAD_ALLOWLIST_ITEMS,
  SAFE_PERMISSION_MODES,
  buildNodeMcpEditPlan,
  formatNodeMcpSaveError,
  validateChannelEntry,
  validatePeerEntry,
  validateUploadAllowlistEntry,
  type NodeMcpConfigEditDraft,
  type NodeMcpEditAvailability,
  type NodeMcpEditPlan,
  type NodeMcpSaveErrorKind,
  type NodeMcpSaveOutcome,
  type TriBoolState,
} from './node-mcp-config-edit-model';
import type { NodePermissionMode } from './node-permission-model';

export interface NodeMcpConfigEditorProps {
  initialDraft: NodeMcpConfigEditDraft;
  availability: NodeMcpEditAvailability;
  compact: boolean;
  peerSuggestions?: readonly string[];
  onSave: (plan: NodeMcpEditPlan) => Promise<NodeMcpSaveOutcome>;
  onCancel: () => void;
  onReload?: () => void;
}

const monoFont = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });
const PERM_OPTIONS: readonly NodePermissionMode[] = ['normal', 'readonly', 'restricted'];
const TRI_OPTIONS: readonly TriBoolState[] = ['unset', 'true', 'false'];

export function NodeMcpConfigEditor({
  initialDraft,
  availability,
  compact,
  peerSuggestions = [],
  onSave,
  onCancel,
  onReload,
}: NodeMcpConfigEditorProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<NodeMcpConfigEditDraft>(initialDraft);
  const [peerInput, setPeerInput] = useState('');
  const [peerErr, setPeerErr] = useState('');
  const [channelInput, setChannelInput] = useState('');
  const [channelErr, setChannelErr] = useState('');
  const [uploadInput, setUploadInput] = useState('');
  const [uploadErr, setUploadErr] = useState('');
  const [formErr, setFormErr] = useState('');
  const [confirmPlan, setConfirmPlan] = useState<NodeMcpEditPlan | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState<{ kind: NodeMcpSaveErrorKind; text: string } | null>(null);

  const blockedSoft = mixHex(colors.card, colors.blocked, 0.13);
  const failedSoft = mixHex(colors.card, colors.failed, 0.12);
  const accentSoft = mixHex(colors.card, colors.accent, 0.14);
  const accentTextOnSoft = pickAccessibleColor(colors.accent, accentSoft, 4.5, colors.text);
  const accentTextOnCard = pickAccessibleColor(colors.accent, colors.card, 4.5, colors.text);
  const onAccentText = pickAccessibleColor('#FFFFFF', colors.accent, 4.5, '#111827');
  const warnTextOnSoft = pickAccessibleColor(colors.blocked, blockedSoft, 4.5, colors.text);
  const dangerTextOnSoft = pickAccessibleColor(colors.failed, failedSoft, 4.5, colors.text);
  const dangerTextOnCard = pickAccessibleColor(colors.failed, colors.card, 4.5, colors.text);
  const secondaryText = pickAccessibleColor(colors.textSecondary, colors.card, 4.5, colors.text);

  const livePlan = useMemo(
    () => buildNodeMcpEditPlan(initialDraft, draft, {
      canEditPermissions: availability.canEditPermissions,
      canEditRemoteConfig: availability.canEditRemoteConfig,
    }),
    [initialDraft, draft, availability.canEditPermissions, availability.canEditRemoteConfig],
  );

  const hasChanges = livePlan.ok ? livePlan.plan.hasChanges : true;

  const availablePeerSuggestions = useMemo(
    () => peerSuggestions.filter(name => name && !draft.peers.includes(name)).slice(0, 6),
    [peerSuggestions, draft.peers],
  );

  const clearConfirm = () => {
    setConfirmPlan(null);
    setFormErr('');
    setSaveErr(null);
  };

  const addPeer = (rawVal?: string) => {
    const raw = rawVal ?? peerInput;
    const res = validatePeerEntry(raw, draft.peers);
    if (!res.ok) {
      setPeerErr(t(res.errorKey, res.errorParams));
      return;
    }
    setPeerErr('');
    if (rawVal === undefined) setPeerInput('');
    clearConfirm();
    setDraft(prev => ({ ...prev, peerMode: 'restricted', peers: [...prev.peers, res.value] }));
  };

  const removePeer = (peer: string) => {
    clearConfirm();
    setPeerErr('');
    setDraft(prev => ({ ...prev, peers: prev.peers.filter(p => p !== peer) }));
  };

  const addChannel = () => {
    const res = validateChannelEntry(channelInput, draft.channels);
    if (!res.ok) {
      setChannelErr(t(res.errorKey, res.errorParams));
      return;
    }
    setChannelErr('');
    setChannelInput('');
    clearConfirm();
    setDraft(prev => ({ ...prev, channels: [...prev.channels, res.value] }));
  };

  const removeChannel = (ch: string) => {
    clearConfirm();
    setChannelErr('');
    setDraft(prev => ({ ...prev, channels: prev.channels.filter(c => c !== ch) }));
  };

  const addUploadDir = () => {
    const res = validateUploadAllowlistEntry(uploadInput, draft.uploadAllowlist);
    if (!res.ok) {
      setUploadErr(t(res.errorKey, res.errorParams));
      return;
    }
    setUploadErr('');
    setUploadInput('');
    clearConfirm();
    setDraft(prev => ({ ...prev, uploadAllowlist: [...prev.uploadAllowlist, res.value] }));
  };

  const removeUploadDir = (dir: string) => {
    clearConfirm();
    setUploadErr('');
    setDraft(prev => ({ ...prev, uploadAllowlist: prev.uploadAllowlist.filter(d => d !== dir) }));
  };

  const handleRequestSave = () => {
    setSaveErr(null);
    if (!livePlan.ok) {
      setFormErr(t(livePlan.errorKey, livePlan.errorParams));
      return;
    }
    if (!livePlan.plan.hasChanges) return;
    setFormErr('');
    setConfirmPlan(livePlan.plan);
  };

  const handleConfirmSave = async () => {
    if (!confirmPlan || saving) return;
    setSaving(true);
    setSaveErr(null);
    try {
      const outcome = await onSave(confirmPlan);
      if (!outcome.ok) {
        setSaveErr({
          kind: outcome.errorKind,
          text: formatNodeMcpSaveError(outcome.errorKind, outcome.rawError, outcome.partialApplied),
        });
        setConfirmPlan(null);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setSaveErr({ kind: 'error', text: formatNodeMcpSaveError('error', msg) });
      setConfirmPlan(null);
    } finally {
      setSaving(false);
    }
  };

  const triLabel = (v: TriBoolState) =>
    v === 'true' ? t('nodeMcp.edit.flags.triOn') : v === 'false' ? t('nodeMcp.edit.flags.triOff') : t('nodeMcp.edit.flags.triUnset');

  return (
    <View testID="node-mcp-editor" style={[styles.root, { borderColor: colors.border, backgroundColor: colors.subtleFill }]}>
      {/* 1. Cross-node permissions: permission_mode + peer_allowlist */}
      <View testID="node-mcp-edit-permissions" style={[styles.section, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Text style={{ color: colors.text, fontSize: typeScale.body, fontWeight: weight.strong }}>
          {t('nodeMcp.edit.section.permissions')}
        </Text>

        {/* Permission mode segmented pills */}
        <View style={styles.subGroup}>
          <Text style={{ color: secondaryText, fontSize: typeScale.small, fontWeight: weight.medium }}>
            {t('nodeMcp.field.permissionMode')}
          </Text>
          <View style={styles.pillRow}>
            {PERM_OPTIONS.map(mode => {
              const active = draft.permissionMode === mode;
              return (
                <Pressable
                  key={mode}
                  testID={`node-mcp-edit-perm-${mode}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  disabled={saving}
                  onPress={() => {
                    clearConfirm();
                    setDraft(prev => ({ ...prev, permissionMode: mode }));
                  }}
                  style={[
                    styles.choicePill,
                    {
                      backgroundColor: active ? accentSoft : colors.subtleFill,
                      borderColor: active ? colors.accent : colors.border,
                    },
                  ]}
                >
                  <Text
                    style={{
                      color: active ? accentTextOnSoft : colors.text,
                      fontSize: typeScale.small,
                      fontWeight: active ? weight.strong : weight.medium,
                    }}
                  >
                    {t(`nodeMcp.edit.perm.${mode}`)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Peer allowlist mode + chips + add */}
        <View style={styles.subGroup}>
          <Text style={{ color: secondaryText, fontSize: typeScale.small, fontWeight: weight.medium }}>
            {t('nodeMcp.field.peerAllowlist')}
          </Text>
          <View style={styles.pillRow}>
            {(['unrestricted', 'restricted'] as const).map(pm => {
              const active = draft.peerMode === pm;
              return (
                <Pressable
                  key={pm}
                  testID={`node-mcp-edit-peer-mode-${pm}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  disabled={saving}
                  onPress={() => {
                    clearConfirm();
                    setPeerErr('');
                    setDraft(prev => ({ ...prev, peerMode: pm }));
                  }}
                  style={[
                    styles.choicePill,
                    {
                      backgroundColor: active ? accentSoft : colors.subtleFill,
                      borderColor: active ? colors.accent : colors.border,
                    },
                  ]}
                >
                  <Text
                    style={{
                      color: active ? accentTextOnSoft : colors.text,
                      fontSize: typeScale.small,
                      fontWeight: active ? weight.strong : weight.medium,
                    }}
                  >
                    {pm === 'unrestricted'
                      ? t('nodeMcp.edit.peer.unrestrictedBtn')
                      : t('nodeMcp.edit.peer.restrictedBtn')}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {draft.peerMode === 'restricted' ? (
            <View style={styles.subGroup}>
              {draft.peers.length > 0 ? (
                <View style={styles.chipWrap}>
                  {draft.peers.map(peer => (
                    <View
                      key={peer}
                      testID={`node-mcp-edit-peer-chip-${peer}`}
                      style={[styles.editChip, { backgroundColor: colors.subtleFill, borderColor: colors.border }]}
                    >
                      <Text style={{ color: colors.text, fontSize: typeScale.small }}>{peer}</Text>
                      <Pressable
                        testID={`node-mcp-edit-peer-remove-${peer}`}
                        accessibilityRole="button"
                        accessibilityLabel={t('nodeMcp.edit.removeA11y', { item: peer })}
                        disabled={saving}
                        onPress={() => removePeer(peer)}
                        hitSlop={6}
                      >
                        <Ionicons name="close-circle" size={14} color={colors.textMuted} />
                      </Pressable>
                    </View>
                  ))}
                </View>
              ) : (
                <Text style={{ color: warnTextOnSoft, backgroundColor: blockedSoft, paddingHorizontal: spacing.sm, paddingVertical: 5, borderRadius: radius.mark, fontSize: typeScale.small, lineHeight: 17 }}>
                  {t('nodeMcp.edit.peer.emptyHint')}
                </Text>
              )}

              <View style={styles.inputRow}>
                <TextInput
                  testID="node-mcp-edit-peer-input"
                  value={peerInput}
                  onChangeText={v => { setPeerInput(v); if (peerErr) setPeerErr(''); }}
                  onSubmitEditing={() => addPeer()}
                  placeholder={t('nodeMcp.edit.peer.placeholder')}
                  placeholderTextColor={colors.textMuted}
                  editable={!saving}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[styles.textInput, { color: colors.text, borderColor: colors.border, backgroundColor: colors.subtleFill }]}
                />
                <Pressable
                  testID="node-mcp-edit-peer-add"
                  accessibilityRole="button"
                  disabled={saving}
                  onPress={() => addPeer()}
                  style={[styles.addBtn, { borderColor: colors.border, backgroundColor: colors.subtleFill }]}
                >
                  <Text style={{ color: accentTextOnCard, fontSize: typeScale.small, fontWeight: weight.strong }}>
                    {t('nodeMcp.edit.addBtn')}
                  </Text>
                </Pressable>
              </View>

              {availablePeerSuggestions.length > 0 ? (
                <View style={styles.chipWrap}>
                  <Text style={{ color: colors.textMuted, fontSize: 11, alignSelf: 'center' }}>
                    {t('nodeMcp.edit.peer.quickPick')}
                  </Text>
                  {availablePeerSuggestions.map(name => (
                    <Pressable
                      key={name}
                      testID={`node-mcp-edit-peer-suggest-${name}`}
                      accessibilityRole="button"
                      disabled={saving}
                      onPress={() => addPeer(name)}
                      style={[styles.suggestPill, { borderColor: colors.border, backgroundColor: colors.subtleFill }]}
                    >
                      <Text style={{ color: colors.textSecondary, fontSize: 11 }}>+ {name}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}

              {peerErr ? (
                <Text testID="node-mcp-edit-peer-error" style={{ color: dangerTextOnCard, fontSize: typeScale.small, lineHeight: 17 }}>
                  {peerErr}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>

      {/* Remote config sections: graceful degradation if legacy Hub or unmanaged node */}
      {!availability.canEditRemoteConfig ? (
        <View
          testID="node-mcp-edit-remote-disabled"
          style={[styles.noticeBox, { backgroundColor: blockedSoft, borderColor: mixHex(colors.border, colors.blocked, 0.35) }]}
        >
          <Ionicons name="information-circle-outline" size={16} color={colors.blocked} />
          <Text style={{ color: warnTextOnSoft, fontSize: typeScale.small, lineHeight: 18, flex: 1 }}>
            {t(availability.remoteDisabledReasonKey ?? 'nodeMcp.edit.disabled.legacyHub')}
          </Text>
        </View>
      ) : (
        <>
          {/* 2. Channels */}
          <View testID="node-mcp-edit-channels" style={[styles.section, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={styles.sectionHeader}>
              <Text style={{ color: colors.text, fontSize: typeScale.body, fontWeight: weight.strong }}>
                {t('nodeMcp.edit.section.channels')}
              </Text>
              <Text style={{ color: colors.textMuted, fontSize: 11, fontFamily: monoFont }}>
                {draft.channels.length}/{MAX_NODE_CHANNELS}
              </Text>
            </View>

            {draft.channels.length > 0 ? (
              <View style={styles.chipWrap}>
                {draft.channels.map(ch => (
                  <View
                    key={ch}
                    testID={`node-mcp-edit-channel-chip-${ch}`}
                    style={[styles.editChip, { backgroundColor: colors.subtleFill, borderColor: colors.border }]}
                  >
                    <Text style={{ color: colors.text, fontSize: typeScale.small, fontFamily: monoFont }}>{ch}</Text>
                    <Pressable
                      testID={`node-mcp-edit-channel-remove-${ch}`}
                      accessibilityRole="button"
                      accessibilityLabel={t('nodeMcp.edit.removeA11y', { item: ch })}
                      disabled={saving}
                      onPress={() => removeChannel(ch)}
                      hitSlop={6}
                    >
                      <Ionicons name="close-circle" size={14} color={colors.textMuted} />
                    </Pressable>
                  </View>
                ))}
              </View>
            ) : null}

            <View style={styles.inputRow}>
              <TextInput
                testID="node-mcp-edit-channel-input"
                value={channelInput}
                onChangeText={v => { setChannelInput(v); if (channelErr) setChannelErr(''); }}
                onSubmitEditing={addChannel}
                placeholder={t('nodeMcp.edit.channels.placeholder')}
                placeholderTextColor={colors.textMuted}
                editable={!saving && draft.channels.length < MAX_NODE_CHANNELS}
                autoCapitalize="none"
                autoCorrect={false}
                style={[styles.textInput, { color: colors.text, borderColor: colors.border, backgroundColor: colors.subtleFill, fontFamily: monoFont }]}
              />
              <Pressable
                testID="node-mcp-edit-channel-add"
                accessibilityRole="button"
                disabled={saving || draft.channels.length >= MAX_NODE_CHANNELS}
                onPress={addChannel}
                style={[styles.addBtn, { borderColor: colors.border, backgroundColor: colors.subtleFill, opacity: draft.channels.length >= MAX_NODE_CHANNELS ? 0.5 : 1 }]}
              >
                <Text style={{ color: accentTextOnCard, fontSize: typeScale.small, fontWeight: weight.strong }}>
                  {t('nodeMcp.edit.addBtn')}
                </Text>
              </Pressable>
            </View>
            <Text style={{ color: colors.textMuted, fontSize: 11, lineHeight: 16 }}>
              {t('nodeMcp.edit.channels.hint', { max: MAX_NODE_CHANNELS })}
            </Text>
            {channelErr ? (
              <Text testID="node-mcp-edit-channel-error" style={{ color: dangerTextOnCard, fontSize: typeScale.small, lineHeight: 17 }}>
                {channelErr}
              </Text>
            ) : null}
          </View>

          {/* 3. Controlled upload allowlist (flags.uploadAllowlist) */}
          <View testID="node-mcp-edit-upload-allowlist" style={[styles.section, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={styles.sectionHeader}>
              <View style={styles.sectionHeaderLeft}>
                <Text style={{ color: colors.text, fontSize: typeScale.body, fontWeight: weight.strong }}>
                  {t('nodeMcp.edit.section.uploadAllowlist')}
                </Text>
                <View style={[styles.badge, { backgroundColor: blockedSoft, borderColor: mixHex(colors.border, colors.blocked, 0.35) }]}>
                  <Text style={{ color: warnTextOnSoft, fontSize: 10.5, fontWeight: weight.strong }}>
                    {t('nodeMcp.edit.upload.adminBadge')}
                  </Text>
                </View>
              </View>
              <Text testID="node-mcp-edit-upload-count" style={{ color: colors.textMuted, fontSize: 11, fontFamily: monoFont }}>
                {draft.uploadAllowlist.length}/{MAX_UPLOAD_ALLOWLIST_ITEMS}
              </Text>
            </View>

            {draft.uploadAllowlist.length > 0 ? (
              <View style={styles.chipWrap}>
                {draft.uploadAllowlist.map((dir, idx) => (
                  <View
                    key={dir}
                    testID={`node-mcp-edit-upload-chip-${idx}`}
                    style={[styles.editChip, { backgroundColor: colors.subtleFill, borderColor: colors.border }]}
                  >
                    <Ionicons name="folder-outline" size={12} color={colors.textSecondary} />
                    <Text style={{ color: colors.text, fontSize: typeScale.small, fontFamily: monoFont, flexShrink: 1 }} numberOfLines={1}>
                      {dir}
                    </Text>
                    <Pressable
                      testID={`node-mcp-edit-upload-remove-${idx}`}
                      accessibilityRole="button"
                      accessibilityLabel={t('nodeMcp.edit.removeA11y', { item: dir })}
                      disabled={saving}
                      onPress={() => removeUploadDir(dir)}
                      hitSlop={6}
                    >
                      <Ionicons name="close-circle" size={14} color={colors.textMuted} />
                    </Pressable>
                  </View>
                ))}
              </View>
            ) : null}

            <View style={styles.inputRow}>
              <TextInput
                testID="node-mcp-edit-upload-input"
                value={uploadInput}
                onChangeText={v => { setUploadInput(v); if (uploadErr) setUploadErr(''); }}
                onSubmitEditing={addUploadDir}
                placeholder={t('nodeMcp.edit.upload.placeholder')}
                placeholderTextColor={colors.textMuted}
                editable={!saving && draft.uploadAllowlist.length < MAX_UPLOAD_ALLOWLIST_ITEMS}
                autoCapitalize="none"
                autoCorrect={false}
                style={[styles.textInput, { color: colors.text, borderColor: colors.border, backgroundColor: colors.subtleFill, fontFamily: monoFont }]}
              />
              <Pressable
                testID="node-mcp-edit-upload-add"
                accessibilityRole="button"
                disabled={saving || draft.uploadAllowlist.length >= MAX_UPLOAD_ALLOWLIST_ITEMS}
                onPress={addUploadDir}
                style={[styles.addBtn, { borderColor: colors.border, backgroundColor: colors.subtleFill, opacity: draft.uploadAllowlist.length >= MAX_UPLOAD_ALLOWLIST_ITEMS ? 0.5 : 1 }]}
              >
                <Text style={{ color: accentTextOnCard, fontSize: typeScale.small, fontWeight: weight.strong }}>
                  {t('nodeMcp.edit.addBtn')}
                </Text>
              </Pressable>
            </View>
            <Text style={{ color: colors.textMuted, fontSize: 11, lineHeight: 16 }}>
              {t('nodeMcp.edit.upload.hint', { max: MAX_UPLOAD_ALLOWLIST_ITEMS })}
            </Text>
            {uploadErr ? (
              <Text testID="node-mcp-edit-upload-error" style={{ color: dangerTextOnCard, fontSize: typeScale.small, lineHeight: 17 }}>
                {uploadErr}
              </Text>
            ) : null}
          </View>

          {/* 4. Safe editable runtime flags */}
          <View testID="node-mcp-edit-flags" style={[styles.section, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={{ color: colors.text, fontSize: typeScale.body, fontWeight: weight.strong }}>
              {t('nodeMcp.edit.section.flags')}
            </Text>
            <Text style={{ color: colors.textMuted, fontSize: 11, lineHeight: 16 }}>
              {t('nodeMcp.edit.flags.safeHint')}
            </Text>

            <View style={[styles.flagGrid, compact && styles.flagGridCompact]}>
              <View style={[styles.flagCell, compact ? styles.cellFull : styles.cellThird]}>
                <Text style={{ color: secondaryText, fontSize: 11, fontWeight: weight.medium }}>
                  {t('nodeMcp.edit.flags.timeoutLabel')}
                </Text>
                <TextInput
                  testID="node-mcp-edit-flag-timeout"
                  value={draft.flags.timeout}
                  onChangeText={v => { clearConfirm(); setDraft(prev => ({ ...prev, flags: { ...prev.flags, timeout: v } })); }}
                  placeholder={t('nodeMcp.edit.flags.timeoutPlaceholder')}
                  placeholderTextColor={colors.textMuted}
                  keyboardType="numeric"
                  editable={!saving}
                  style={[styles.textInput, { color: colors.text, borderColor: colors.border, backgroundColor: colors.subtleFill, fontFamily: monoFont }]}
                />
              </View>

              <View style={[styles.flagCell, compact ? styles.cellFull : styles.cellThird]}>
                <Text style={{ color: secondaryText, fontSize: 11, fontWeight: weight.medium }}>
                  {t('nodeMcp.edit.flags.maxTurnsLabel')}
                </Text>
                <TextInput
                  testID="node-mcp-edit-flag-maxTurns"
                  value={draft.flags.maxTurns}
                  onChangeText={v => { clearConfirm(); setDraft(prev => ({ ...prev, flags: { ...prev.flags, maxTurns: v } })); }}
                  placeholder={t('nodeMcp.edit.flags.maxTurnsPlaceholder')}
                  placeholderTextColor={colors.textMuted}
                  keyboardType="numeric"
                  editable={!saving}
                  style={[styles.textInput, { color: colors.text, borderColor: colors.border, backgroundColor: colors.subtleFill, fontFamily: monoFont }]}
                />
              </View>

              <View style={[styles.flagCell, compact ? styles.cellFull : styles.cellThird]}>
                <Text style={{ color: secondaryText, fontSize: 11, fontWeight: weight.medium }}>
                  {t('nodeMcp.edit.flags.budgetLabel')}
                </Text>
                <TextInput
                  testID="node-mcp-edit-flag-budget"
                  value={draft.flags.budget}
                  onChangeText={v => { clearConfirm(); setDraft(prev => ({ ...prev, flags: { ...prev.flags, budget: v } })); }}
                  placeholder={t('nodeMcp.edit.flags.budgetPlaceholder')}
                  placeholderTextColor={colors.textMuted}
                  keyboardType="decimal-pad"
                  editable={!saving}
                  style={[styles.textInput, { color: colors.text, borderColor: colors.border, backgroundColor: colors.subtleFill, fontFamily: monoFont }]}
                />
              </View>
            </View>

            <View style={styles.subGroup}>
              <Text style={{ color: secondaryText, fontSize: 11, fontWeight: weight.medium }}>
                {t('nodeMcp.edit.flags.permissionModeLabel')}
              </Text>
              <View style={styles.pillRow}>
                {(['', ...SAFE_PERMISSION_MODES] as const).map(pm => {
                  const active = draft.flags.permissionMode === pm;
                  return (
                    <Pressable
                      key={pm || 'unset'}
                      testID={`node-mcp-edit-flag-perm-${pm || 'unset'}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      disabled={saving}
                      onPress={() => {
                        clearConfirm();
                        setDraft(prev => ({ ...prev, flags: { ...prev.flags, permissionMode: pm } }));
                      }}
                      style={[
                        styles.choicePill,
                        {
                          backgroundColor: active ? accentSoft : colors.subtleFill,
                          borderColor: active ? colors.accent : colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          color: active ? accentTextOnSoft : colors.text,
                          fontSize: 11,
                          fontWeight: active ? weight.strong : weight.medium,
                          fontFamily: pm ? monoFont : undefined,
                        }}
                      >
                        {pm || t('nodeMcp.edit.flags.permissionModeUnset')}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.subGroup}>
              <Text style={{ color: secondaryText, fontSize: 11, fontWeight: weight.medium }}>
                {t('nodeMcp.edit.flags.skipGitLabel')}
              </Text>
              <View style={styles.pillRow}>
                {TRI_OPTIONS.map(v => {
                  const active = draft.flags.skipGitRepoCheck === v;
                  return (
                    <Pressable
                      key={v}
                      testID={`node-mcp-edit-flag-skipgit-${v}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      disabled={saving}
                      onPress={() => {
                        clearConfirm();
                        setDraft(prev => ({ ...prev, flags: { ...prev.flags, skipGitRepoCheck: v } }));
                      }}
                      style={[
                        styles.choicePill,
                        {
                          backgroundColor: active ? accentSoft : colors.subtleFill,
                          borderColor: active ? colors.accent : colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          color: active ? accentTextOnSoft : colors.text,
                          fontSize: 11,
                          fontWeight: active ? weight.strong : weight.medium,
                        }}
                      >
                        {triLabel(v)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </View>
        </>
      )}

      {/* Form validation error */}
      {formErr ? (
        <View testID="node-mcp-edit-form-error" style={[styles.noticeBox, { backgroundColor: failedSoft, borderColor: colors.failed }]}>
          <Ionicons name="alert-circle-outline" size={15} color={colors.failed} />
          <Text style={{ color: dangerTextOnSoft, fontSize: typeScale.small, lineHeight: 17, flex: 1 }}>
            {formErr}
          </Text>
        </View>
      ) : null}

      {/* Save error banner */}
      {saveErr ? (
        <View testID="node-mcp-edit-save-error" style={[styles.noticeBox, { backgroundColor: failedSoft, borderColor: colors.failed }]}>
          <Ionicons name="warning-outline" size={15} color={colors.failed} />
          <View style={{ flex: 1, gap: 6 }}>
            <Text style={{ color: dangerTextOnSoft, fontSize: typeScale.small, lineHeight: 17 }}>
              {saveErr.text}
            </Text>
            {(saveErr.kind === 'conflict' || saveErr.kind === 'uncertain') && onReload ? (
              <Pressable
                testID="node-mcp-edit-reload-btn"
                accessibilityRole="button"
                onPress={onReload}
                style={[styles.smallSecondaryBtn, { borderColor: colors.failed, backgroundColor: colors.card, alignSelf: 'flex-start' }]}
              >
                <Text style={{ color: dangerTextOnCard, fontSize: 11, fontWeight: weight.strong }}>
                  {t('nodeMcp.edit.reloadBtn')}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* Risk confirmation box OR standard Save/Cancel row */}
      {confirmPlan ? (
        <View
          testID="node-mcp-confirm-box"
          style={[styles.confirmBox, { backgroundColor: blockedSoft, borderColor: colors.blocked }]}
        >
          <View style={styles.confirmHeader}>
            <Ionicons name="shield-checkmark-outline" size={16} color={colors.blocked} />
            <Text style={{ color: warnTextOnSoft, fontSize: typeScale.body, fontWeight: weight.strong, flex: 1 }}>
              {t('nodeMcp.edit.confirmTitle')}
            </Text>
          </View>

          <View style={{ gap: 3 }}>
            {confirmPlan.summaryItems.map(item => (
              <Text key={item.key} style={{ color: colors.text, fontSize: typeScale.small, lineHeight: 18 }}>
                • {t(item.labelKey, item.params)}
              </Text>
            ))}
          </View>

          {confirmPlan.requiresRestart ? (
            <Text testID="node-mcp-confirm-restart-warn" style={{ color: warnTextOnSoft, fontSize: typeScale.small, lineHeight: 17 }}>
              {t('nodeMcp.edit.confirmRestartWarn')}
            </Text>
          ) : null}

          {confirmPlan.touchesUploadAllowlist ? (
            <Text testID="node-mcp-confirm-admin-warn" style={{ color: warnTextOnSoft, fontSize: typeScale.small, lineHeight: 17 }}>
              {t('nodeMcp.edit.confirmAdminWarn')}
            </Text>
          ) : null}

          <View style={styles.actionRow}>
            <Pressable
              testID="node-mcp-confirm-back-btn"
              accessibilityRole="button"
              disabled={saving}
              onPress={() => setConfirmPlan(null)}
              style={[styles.secondaryBtn, { borderColor: colors.border, backgroundColor: colors.card, opacity: saving ? 0.55 : 1 }]}
            >
              <Text style={{ color: colors.textSecondary, fontSize: typeScale.small, fontWeight: weight.medium }}>
                {t('nodeMcp.edit.confirmBackBtn')}
              </Text>
            </Pressable>
            <Pressable
              testID="node-mcp-confirm-submit-btn"
              accessibilityRole="button"
              disabled={saving}
              onPress={() => void handleConfirmSave()}
              style={[styles.primaryBtn, { backgroundColor: colors.accent, borderColor: colors.accent, opacity: saving ? 0.7 : 1 }]}
            >
              {saving ? <ActivityIndicator size="small" color={onAccentText} /> : null}
              <Text style={{ color: onAccentText, fontSize: typeScale.small, fontWeight: weight.strong }}>
                {saving ? t('nodeMcp.edit.saving') : t('nodeMcp.edit.confirmSubmitBtn')}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={styles.actionRow}>
          <Pressable
            testID="node-mcp-edit-cancel-btn"
            accessibilityRole="button"
            disabled={saving}
            onPress={onCancel}
            style={[styles.secondaryBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
          >
            <Text style={{ color: colors.textSecondary, fontSize: typeScale.small, fontWeight: weight.medium }}>
              {t('nodeMcp.edit.cancelBtn')}
            </Text>
          </Pressable>
          <Pressable
            testID="node-mcp-edit-save-btn"
            accessibilityRole="button"
            disabled={saving || !hasChanges}
            onPress={handleRequestSave}
            style={[
              styles.primaryBtn,
              {
                backgroundColor: hasChanges ? colors.accent : colors.card,
                borderColor: hasChanges ? colors.accent : colors.border,
                opacity: !hasChanges || saving ? 0.55 : 1,
              },
            ]}
          >
            <Text style={{ color: hasChanges ? onAccentText : colors.textMuted, fontSize: typeScale.small, fontWeight: weight.strong }}>
              {t('nodeMcp.edit.saveBtn')}
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  root: {
    borderRadius: radius.item,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.md,
  },
  section: {
    borderRadius: radius.item,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
    flexWrap: 'wrap',
  },
  sectionHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flexWrap: 'wrap',
    flexShrink: 1,
  },
  badge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.mark,
    borderWidth: 1,
  },
  subGroup: {
    gap: 6,
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  choicePill: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
    borderRadius: radius.control,
    borderWidth: 1,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  editChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.mark,
    borderWidth: 1,
    maxWidth: '100%',
  },
  suggestPill: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  textInput: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderRadius: radius.control,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    fontSize: typeScale.small,
  },
  addBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.control,
    borderWidth: 1,
  },
  flagGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  flagGridCompact: {
    flexDirection: 'column',
  },
  flagCell: {
    gap: 4,
    minWidth: 0,
  },
  cellThird: {
    flexGrow: 1,
    flexBasis: '28%',
    minWidth: 140,
  },
  cellFull: {
    width: '100%',
  },
  noticeBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.item,
    borderWidth: 1,
  },
  confirmBox: {
    borderRadius: radius.item,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
  },
  confirmHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  secondaryBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.control,
    borderWidth: 1,
  },
  smallSecondaryBtn: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.control,
    borderWidth: 1,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.control,
    borderWidth: 1,
  },
});

let styles = makeStyles();
onThemeChange(() => {
  styles = makeStyles();
});
